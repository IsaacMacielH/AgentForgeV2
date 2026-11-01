//! El motor: un actor único que posee las sesiones y el almacenamiento.
//!
//! Numera cada cambio con un `seq` creciente y lo publica por un `broadcast`. Los eventos de salida se
//! guardan por lotes. Las conversaciones hablan con Claude Code, un proceso por turno. Las sesiones de
//! prueba de `fake-agent` siguen aquí porque cubren la supervisión.

mod transcript;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use af_core::agent::{AgentEvent, ProviderErrorKind};
use af_core::ipc::{
    CloseBehavior, Command, CommandResult, ConversationInfo, CoreEvent, ErrorCode, OutputLine,
    OutputStream, SessionInfo, SessionSnapshot, SessionState, Snapshot, TurnState,
};
use af_core::model::{
    Acceso, Autor, Conversacion, ConversacionId, Espacio, EspacioId, EstadoConfig, FormaTrabajo,
    Mensaje, MensajeId, ModoPermisos, OrigenRaiz, Parte, Raiz, RaizId, SessionId,
};
use af_process::{
    EnvAdditions, EnvSpec, Executable, ExitInfo, IoMode, Labels, ProcessEvent, ProcessHandle,
    ProcessSpec, StdinMode, StdinSender, Stream, Supervisor, TargetOs,
};
use af_providers::claude::{self, Decoder, Outcome};
use af_storage::{Storage, StorageError};
use tokio::sync::{OnceCell, broadcast, mpsc, oneshot, watch};
use transcript::Change;

/// Cuánto puede atrasarse un cliente antes de recibir `Resync`.
const EVENT_BUFFER: usize = 4096;
const FLUSH_EVERY: Duration = Duration::from_millis(100);
const STOP_GRACE: Duration = Duration::from_secs(2);
const SNAPSHOT_LINES: usize = 1000;
/// Una instantánea debe caber en una línea del protocolo.
const SNAPSHOT_SESSIONS_WITH_LINES: usize = 10;
const SNAPSHOT_BYTES_PER_SESSION: usize = 256 * 1024;
const MAX_LINE_CHARS: usize = 64 * 1024;
const MAX_PROCESS_LINE_BYTES: usize = 1024 * 1024;
const CLOSE_BEHAVIOR_KEY: &str = "close_behavior";
const TITLE_CHARS: usize = 60;
const MAX_STDERR_BYTES: usize = 4 * 1024;
const MAX_PAGE_MESSAGES: usize = 200;
/// Una página debe caber en una línea del protocolo, con margen para el escape de JSON.
const MAX_PAGE_BYTES: usize = 1024 * 1024;
/// Lo que dice Claude al reanudar una sesión que ya no existe.
const NO_CONVERSATION: &str = "No conversation found";

/// Dónde vive lo que necesita el motor.
#[derive(Debug, Clone)]
pub struct EngineConfig {
    /// La base de datos.
    pub database: PathBuf,
    /// El binario de `fake-agent`.
    pub fake_agent: PathBuf,
    /// El directorio de trabajo de las sesiones.
    pub work_dir: PathBuf,
    /// El modelo de Claude. Sin valor, el predeterminado de la CLI.
    pub claude_model: Option<String>,
    /// Tope de gasto por turno, en dólares.
    pub claude_max_budget_usd: Option<String>,
}

/// Un evento con su `seq`.
pub type SeqEvent = (u64, CoreEvent);

/// Acceso al actor. Se puede clonar.
#[derive(Debug, Clone)]
pub struct Engine {
    messages: mpsc::Sender<Message>,
    events: broadcast::Sender<SeqEvent>,
    stopped: watch::Receiver<bool>,
}

impl Engine {
    /// Abre el almacenamiento, marca como interrumpidas las sesiones que quedaron activas y arranca
    /// el actor. Debe llamarse dentro de un runtime de tokio.
    ///
    /// # Errors
    ///
    /// Si no se puede abrir el almacenamiento.
    pub fn start(config: EngineConfig) -> Result<Self, StorageError> {
        let storage = Storage::open(&config.database)?;
        // Con el núcleo anterior muerto, su Job Object ya mató esos procesos.
        let interrupted = storage.mark_running_as_interrupted(now_ms())?;
        if interrupted > 0 {
            tracing::warn!(interrupted, "sesiones interrumpidas por el núcleo anterior");
        }
        let interrupted_turns = storage.interrupt_running_turns(now_ms())?;
        let seq = storage.last_seq()?;
        let mut conversations = HashMap::new();
        for (info, provider_session) in storage.conversations()? {
            let id = info.conversacion.id.clone();
            let (last, _) = storage.messages_page(&id, None, 1, usize::MAX)?;
            conversations.insert(
                id,
                ConversationState {
                    info,
                    provider_session,
                    last_message: last.into_iter().next().map(|message| message.id),
                },
            );
        }
        let (messages, inbox) = mpsc::channel(1024);
        let (events, _) = broadcast::channel(EVENT_BUFFER);
        let (stop_tx, stopped) = watch::channel(false);
        let mut actor = Actor {
            config,
            storage,
            seq,
            counter: 0,
            pending: Vec::new(),
            live: HashMap::new(),
            conversations,
            turns: HashMap::new(),
            claude: Arc::new(OnceCell::new()),
            supervisor: Supervisor::new(),
            events: events.clone(),
            messages: messages.clone(),
        };
        actor.note_interrupted(&interrupted_turns);
        tokio::spawn(actor.run(inbox, stop_tx));
        Ok(Self {
            messages,
            events,
            stopped,
        })
    }

    /// Ejecuta una orden.
    pub async fn call(&self, command: Command) -> CommandResult {
        let (reply, answer) = oneshot::channel();
        if self
            .messages
            .send(Message::Command(command, reply))
            .await
            .is_err()
        {
            return internal("el motor ya se detuvo");
        }
        answer
            .await
            .unwrap_or_else(|_| internal("el motor ya se detuvo"))
    }

    /// Se suscribe a los eventos.
    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<SeqEvent> {
        self.events.subscribe()
    }

    /// Espera a que se apague el motor.
    pub async fn wait_stopped(&self) {
        let mut stopped = self.stopped.clone();
        let _ = stopped.wait_for(|stopped| *stopped).await;
    }
}

enum Message {
    Command(Command, oneshot::Sender<CommandResult>),
    Line {
        session: SessionId,
        stream: OutputStream,
        text: String,
    },
    Exited {
        session: SessionId,
        exit: ExitInfo,
    },
    TurnReady {
        conversation: ConversacionId,
        executable: Result<Executable, String>,
    },
    TurnLine {
        conversation: ConversacionId,
        line: Vec<u8>,
    },
    TurnStderr {
        conversation: ConversacionId,
        text: String,
    },
    TurnExited {
        conversation: ConversacionId,
        exit: ExitInfo,
    },
}

struct ConversationState {
    info: ConversationInfo,
    provider_session: Option<String>,
    last_message: Option<MensajeId>,
}

/// Un turno en curso. Soltar el `handle` mata su árbol de procesos.
struct LiveTurn {
    message: Mensaje,
    decoder: Decoder,
    handle: Option<ProcessHandle>,
    wsl_distro: Option<String>,
    cancelling: bool,
    text_open: bool,
    dirty: bool,
    stderr: String,
    prompt: String,
}

/// Una sesión activa. Soltar el `handle` mata su árbol de procesos.
struct Live {
    info: SessionInfo,
    handle: ProcessHandle,
    stdin: Option<StdinSender>,
    stopping: bool,
}

struct Actor {
    config: EngineConfig,
    storage: Storage,
    seq: u64,
    counter: u64,
    pending: Vec<(SessionId, OutputLine)>,
    live: HashMap<SessionId, Live>,
    conversations: HashMap<ConversacionId, ConversationState>,
    turns: HashMap<ConversacionId, LiveTurn>,
    claude: Arc<OnceCell<Executable>>,
    supervisor: Supervisor,
    events: broadcast::Sender<SeqEvent>,
    messages: mpsc::Sender<Message>,
}

impl Actor {
    async fn run(mut self, mut inbox: mpsc::Receiver<Message>, stopped: watch::Sender<bool>) {
        let mut flush = tokio::time::interval(FLUSH_EVERY);
        loop {
            tokio::select! {
                message = inbox.recv() => {
                    let Some(message) = message else { break };
                    match message {
                        Message::Command(Command::Shutdown, reply) => {
                            self.shutdown().await;
                            let _ = reply.send(CommandResult::Done);
                            break;
                        }
                        Message::Command(command, reply) => {
                            let result = self.handle(command).await;
                            let _ = reply.send(result);
                        }
                        Message::Line { session, stream, text } => {
                            self.on_line(session, stream, text);
                        }
                        Message::Exited { session, exit } => self.on_exit(&session, &exit),
                        Message::TurnReady { conversation, executable } => {
                            self.start_turn(conversation, executable).await;
                        }
                        Message::TurnLine { conversation, line } => {
                            self.on_turn_line(&conversation, &line);
                        }
                        Message::TurnStderr { conversation, text } => {
                            self.on_turn_stderr(&conversation, &text);
                        }
                        Message::TurnExited { conversation, exit } => {
                            self.finish_turn(&conversation, Some(&exit));
                        }
                    }
                }
                // En reposo no hay nada que guardar: el temporizador no debe despertar al núcleo.
                _ = flush.tick(), if self.has_unsaved() => self.flush(),
            }
        }
        let _ = stopped.send(true);
    }

    fn emit(&mut self, event: CoreEvent) -> u64 {
        self.seq += 1;
        // Sin suscriptores, `send` devuelve un error que no importa.
        let _ = self.events.send((self.seq, event));
        self.seq
    }

    fn has_unsaved(&self) -> bool {
        !self.pending.is_empty() || self.turns.values().any(|turn| turn.dirty)
    }

    fn flush(&mut self) {
        let dirty: Vec<ConversacionId> = self
            .turns
            .iter()
            .filter(|(_, turn)| turn.dirty)
            .map(|(id, _)| id.clone())
            .collect();
        for id in dirty {
            self.flush_turn(&id);
        }
        if self.pending.is_empty() {
            return;
        }
        if let Err(error) = self.storage.append_lines(&self.pending) {
            tracing::error!(%error, lines = self.pending.len(), "no se pudieron guardar las líneas");
        }
        self.pending.clear();
    }

    fn save(&self, info: &SessionInfo) {
        if let Err(error) = self.storage.save_session(info) {
            tracing::error!(%error, session = %info.id.0, "no se pudo guardar la sesión");
        }
    }

    async fn handle(&mut self, command: Command) -> CommandResult {
        match command {
            Command::GetSnapshot => self.snapshot(),
            Command::StartSession { scenario } => self.start_session(scenario).await,
            Command::SendInput { session, text } => self.send_input(&session, text).await,
            Command::StopSession { session } => self.stop_session(&session),
            Command::StopAll => {
                for live in self.live.values_mut() {
                    live.stopping = true;
                    live.handle.cancel(STOP_GRACE);
                }
                let turns: Vec<_> = self.turns.keys().cloned().collect();
                for id in turns {
                    self.cancel_turn(&id);
                }
                CommandResult::Done
            }
            Command::SetCloseBehavior { behavior } => self.set_close_behavior(behavior),
            Command::CreateConversation { folder } => self.create_conversation(&folder),
            Command::SendMessage { conversation, text } => self.send_message(conversation, text),
            Command::CancelTurn { conversation } => self.cancel_turn(&conversation),
            Command::GetMessages {
                conversation,
                before,
                limit,
            } => self.get_messages(&conversation, before.as_ref(), limit),
            Command::Approve { .. }
            | Command::ResolveApproval { .. }
            | Command::SetMode { .. }
            | Command::AddGrant { .. }
            | Command::RemoveGrant { .. } => internal("aún no implementado"),
            Command::Hello { .. } | Command::Shutdown => CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "esta orden no llega al motor por aquí".to_owned(),
            },
        }
    }

    fn snapshot(&mut self) -> CommandResult {
        self.flush();
        let read = || -> Result<Snapshot, StorageError> {
            let mut sessions = Vec::new();
            for (index, info) in self.storage.sessions()?.into_iter().enumerate() {
                let lines = if index < SNAPSHOT_SESSIONS_WITH_LINES {
                    newest_within_budget(self.storage.last_lines(&info.id, SNAPSHOT_LINES)?)
                } else {
                    Vec::new()
                };
                sessions.push(SessionSnapshot { info, lines });
            }
            let mut conversations: Vec<ConversationInfo> = self
                .conversations
                .values()
                .map(|state| state.info.clone())
                .collect();
            conversations.sort_by_key(|info| std::cmp::Reverse(info.updated_at_ms));
            let close_behavior = self
                .storage
                .setting(CLOSE_BEHAVIOR_KEY)?
                .map(|value| serde_json::from_str(&value))
                .transpose()
                .map_err(StorageError::from)?;
            Ok(Snapshot {
                seq: self.seq,
                sessions,
                espacios: self.storage.espacios()?,
                conversations,
                grants: Vec::new(),
                approvals: Vec::new(),
                close_behavior,
            })
        };
        match read() {
            Ok(snapshot) => CommandResult::Snapshot { snapshot },
            Err(error) => internal(&error.to_string()),
        }
    }

    async fn start_session(&mut self, scenario: String) -> CommandResult {
        let spawn_error = |message: String| CommandResult::Error {
            code: ErrorCode::SpawnFailed,
            message,
        };
        let program = match Executable::resolve(&self.config.fake_agent) {
            Ok(program) => program,
            Err(error) => return spawn_error(format!("no se encontró fake-agent: {error}")),
        };
        let mut spec = ProcessSpec::new(program, &self.config.work_dir)
            .args(["--scenario", scenario.as_str()]);
        spec.env = EnvSpec::allowlist(TargetOs::current())
            .plus(EnvAdditions::new().inherit_prefix("FAKE_AGENT_"))
            .build();
        spec.stdin = StdinMode::Piped;
        spec.io = IoMode::default();
        spec.limits.max_line_bytes = MAX_PROCESS_LINE_BYTES;

        self.counter += 1;
        let started_at_ms = now_ms();
        let id = SessionId(format!("s-{started_at_ms}-{}", self.counter));
        let labels = Labels::new().with("session", id.0.clone());
        let mut handle = match self.supervisor.spawn(spec, labels).await {
            Ok(handle) => handle,
            Err(error) => return spawn_error(format!("no se pudo lanzar fake-agent: {error}")),
        };
        let info = SessionInfo {
            id: id.clone(),
            scenario,
            state: SessionState::Running,
            pid: Some(handle.pid()),
            started_at_ms,
            ended_at_ms: None,
        };
        self.save(&info);
        self.emit(CoreEvent::SessionChanged { info: info.clone() });
        tokio::spawn(pump(id.clone(), handle.events(), self.messages.clone()));
        let stdin = handle.stdin();
        self.live.insert(
            id,
            Live {
                info: info.clone(),
                handle,
                stdin,
                stopping: false,
            },
        );
        CommandResult::SessionStarted { info }
    }

    async fn send_input(&mut self, session: &SessionId, text: String) -> CommandResult {
        let Some(live) = self.live.get(session) else {
            return not_running(session);
        };
        let Some(stdin) = &live.stdin else {
            return not_running(session);
        };
        let mut bytes = text.into_bytes();
        bytes.push(b'\n');
        match stdin.write(bytes).await {
            Ok(()) => CommandResult::Done,
            Err(_) => not_running(session),
        }
    }

    fn stop_session(&mut self, session: &SessionId) -> CommandResult {
        let Some(live) = self.live.get_mut(session) else {
            return not_running(session);
        };
        live.stopping = true;
        live.handle.cancel(STOP_GRACE);
        CommandResult::Done
    }

    fn set_close_behavior(&mut self, behavior: Option<CloseBehavior>) -> CommandResult {
        let value = behavior.map(|b| serde_json::to_string(&b)).transpose();
        let saved = match value {
            Ok(value) => self
                .storage
                .set_setting(CLOSE_BEHAVIOR_KEY, value.as_deref()),
            Err(error) => Err(StorageError::from(error)),
        };
        match saved {
            Ok(()) => {
                self.emit(CoreEvent::CloseBehaviorChanged { behavior });
                CommandResult::Done
            }
            Err(error) => internal(&error.to_string()),
        }
    }

    fn on_line(&mut self, session: SessionId, stream: OutputStream, text: String) {
        let seq = self.seq + 1;
        let line = OutputLine { seq, stream, text };
        self.emit(CoreEvent::SessionOutput {
            session: session.clone(),
            line: line.clone(),
        });
        self.pending.push((session, line));
    }

    fn on_exit(&mut self, session: &SessionId, exit: &ExitInfo) {
        let Some(mut live) = self.live.remove(session) else {
            return;
        };
        self.flush();
        live.info.state = if live.stopping {
            SessionState::Stopped
        } else if exit.success() {
            SessionState::Finished
        } else {
            SessionState::Failed {
                exit_code: exit.code,
            }
        };
        live.info.pid = None;
        live.info.ended_at_ms = Some(now_ms());
        self.save(&live.info);
        self.emit(CoreEvent::SessionChanged { info: live.info });
    }

    async fn shutdown(&mut self) {
        self.supervisor.shutdown_all(STOP_GRACE).await;
        let turns: Vec<_> = self.turns.keys().cloned().collect();
        for id in turns {
            self.push_part(
                &id,
                Parte::Notice {
                    texto: "Cancelado".to_owned(),
                },
            );
            self.close_turn(&id, TurnState::Cancelled);
        }
        self.flush();
        for (_, mut live) in std::mem::take(&mut self.live) {
            live.info.state = SessionState::Stopped;
            live.info.pid = None;
            live.info.ended_at_ms = Some(now_ms());
            self.save(&live.info);
        }
        self.emit(CoreEvent::ShuttingDown);
    }
}

/// Quita el prefijo `\\?\` que añade `canonicalize`: `wsl.exe --cd` y las personas no lo entienden.
fn plain_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
}

/// Los primeros caracteres del primer mensaje, en una línea.
fn title_from(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match line.char_indices().nth(TITLE_CHARS) {
        Some((end, _)) => format!("{}…", &line[..end]),
        None => line,
    }
}

impl Actor {
    fn next_id(&mut self, prefix: &str) -> String {
        self.counter += 1;
        format!("{prefix}-{}-{}", now_ms(), self.counter)
    }

    fn save_conversation(&self, id: &ConversacionId) {
        if let Some(state) = self.conversations.get(id)
            && let Err(error) = self
                .storage
                .save_conversation(&state.info, state.provider_session.as_deref())
        {
            tracing::error!(%error, "no se pudo guardar la conversación");
        }
    }

    fn save_message(&self, id: &ConversacionId, message: &Mensaje) {
        if let Err(error) = self.storage.save_message(id, message) {
            tracing::error!(%error, "no se pudo guardar el mensaje");
        }
    }

    /// Cambia el turno, guarda la conversación y avisa.
    fn set_turn(&mut self, id: &ConversacionId, turn: TurnState) {
        let Some(state) = self.conversations.get_mut(id) else {
            return;
        };
        state.info.turn = turn;
        state.info.updated_at_ms = now_ms();
        let info = state.info.clone();
        self.save_conversation(id);
        self.emit(CoreEvent::ConversationChanged { info });
    }

    fn create_conversation(&mut self, folder: &str) -> CommandResult {
        let invalid = |message: String| CommandResult::Error {
            code: ErrorCode::InvalidFolder,
            message,
        };
        let canonical = match std::fs::canonicalize(folder) {
            Ok(path) if path.is_dir() => path,
            Ok(_) => return invalid(format!("{folder} no es una carpeta")),
            Err(error) => return invalid(format!("no se puede abrir {folder}: {error}")),
        };
        let ruta = plain_path(&canonical);
        let espacio = match self.storage.espacio_for_folder(&ruta) {
            Ok(Some(espacio)) => espacio,
            Ok(None) => {
                let nombre = canonical
                    .file_name()
                    .map_or_else(|| ruta.clone(), |name| name.to_string_lossy().into_owned());
                let espacio = Espacio {
                    id: EspacioId(self.next_id("e")),
                    nombre,
                    carpeta_identidad: Some(ruta.clone()),
                    diseno_paneles: None,
                };
                if let Err(error) = self.storage.save_espacio(&espacio) {
                    return internal(&error.to_string());
                }
                self.emit(CoreEvent::EspacioChanged {
                    espacio: espacio.clone(),
                });
                espacio
            }
            Err(error) => return internal(&error.to_string()),
        };
        let info = ConversationInfo {
            conversacion: Conversacion {
                id: ConversacionId(self.next_id("c")),
                espacio: espacio.id,
                titulo: "Nueva conversación".to_owned(),
                raices: vec![Raiz {
                    id: RaizId(self.next_id("r")),
                    es_git: canonical.join(".git").exists(),
                    ruta,
                    acceso: Acceso::LecturaEscritura,
                    origen: OrigenRaiz::Dialogo,
                    estado_config: EstadoConfig::SinConfiguracion,
                }],
                forma_trabajo: FormaTrabajo::default(),
                modo_permisos: ModoPermisos::default(),
                agente: "claude".to_owned(),
            },
            turn: TurnState::Idle,
            updated_at_ms: now_ms(),
        };
        let id = info.conversacion.id.clone();
        self.conversations.insert(
            id.clone(),
            ConversationState {
                info: info.clone(),
                provider_session: None,
                last_message: None,
            },
        );
        self.save_conversation(&id);
        self.emit(CoreEvent::ConversationChanged { info: info.clone() });
        CommandResult::Conversation { info }
    }

    fn send_message(&mut self, id: ConversacionId, text: String) -> CommandResult {
        if text.trim().is_empty() {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "el mensaje está vacío".to_owned(),
            };
        }
        let new_id = MensajeId(self.next_id("m"));
        let agent_id = MensajeId(self.next_id("m"));
        let Some(state) = self.conversations.get_mut(&id) else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        };
        if state.info.turn.is_running() {
            return CommandResult::Error {
                code: ErrorCode::TurnInProgress,
                message: "ya hay un turno en curso en esta conversación".to_owned(),
            };
        }
        if state.last_message.is_none() {
            state.info.conversacion.titulo = title_from(&text);
        }
        let user = Mensaje {
            id: new_id.clone(),
            parent_id: state.last_message.clone(),
            autor: Autor::Usuario,
            partes: vec![Parte::Text {
                texto: text.clone(),
            }],
            creado_ms: now_ms(),
        };
        state.last_message = Some(agent_id.clone());
        let agent = Mensaje {
            id: agent_id,
            parent_id: Some(new_id),
            autor: Autor::Agente {
                proveedor: "claude".to_owned(),
                modelo: self.config.claude_model.clone().unwrap_or_default(),
            },
            partes: Vec::new(),
            creado_ms: now_ms(),
        };
        self.flush();
        self.save_message(&id, &user);
        self.save_message(&id, &agent);
        self.emit(CoreEvent::MessageChanged {
            conversation: id.clone(),
            message: user,
        });
        self.emit(CoreEvent::MessageChanged {
            conversation: id.clone(),
            message: agent.clone(),
        });
        self.set_turn(&id, TurnState::Running);
        self.turns.insert(
            id.clone(),
            LiveTurn {
                message: agent,
                decoder: Decoder::new(),
                handle: None,
                wsl_distro: None,
                cancelling: false,
                text_open: false,
                dirty: false,
                stderr: String::new(),
                prompt: text,
            },
        );
        // Localizar Claude en WSL puede tardar: no debe parar al actor.
        let located = Arc::clone(&self.claude);
        let messages = self.messages.clone();
        tokio::spawn(async move {
            let result = located
                .get_or_try_init(claude::locate)
                .await
                .cloned()
                .map_err(|error| error.to_string());
            let _ = messages
                .send(Message::TurnReady {
                    conversation: id,
                    executable: result,
                })
                .await;
        });
        CommandResult::Done
    }

    /// Con Claude localizado, lanza el proceso del turno.
    async fn start_turn(&mut self, id: ConversacionId, executable: Result<Executable, String>) {
        let cancelled = self.turns.get(&id).is_none_or(|turn| turn.cancelling);
        if cancelled {
            self.finish_turn(&id, None);
            return;
        }
        let executable = match executable {
            Ok(executable) => executable,
            Err(message) => {
                self.fail_turn(&id, ProviderErrorKind::Other, message);
                return;
            }
        };
        let Some(state) = self.conversations.get(&id) else {
            return;
        };
        let Some(root) = state.info.conversacion.raices.first() else {
            self.fail_turn(&id, ProviderErrorKind::Other, "sin carpeta".to_owned());
            return;
        };
        let cwd = root.ruta.clone();
        let request = claude::TurnRequest {
            resume: state.provider_session.as_deref(),
            model: self.config.claude_model.as_deref(),
            max_budget_usd: self.config.claude_max_budget_usd.as_deref(),
        };
        let args = match claude::args(&request) {
            Ok(args) => args,
            Err(error) => {
                self.fail_turn(&id, ProviderErrorKind::Protocol, error.to_string());
                return;
            }
        };
        let wsl_distro = executable.wsl().map(|target| target.distro().to_owned());
        let mut spec = ProcessSpec::new(executable, cwd).args(args);
        spec.env = EnvSpec::allowlist(TargetOs::current())
            .plus(EnvAdditions::network().inherit_prefix("FAKE_AGENT_"))
            .build();
        spec.stdin = StdinMode::Piped;
        let labels = Labels::new().with("conversation", id.0.clone());
        let mut handle = match self.supervisor.spawn(spec, labels).await {
            Ok(handle) => handle,
            Err(error) => {
                self.fail_turn(
                    &id,
                    ProviderErrorKind::Other,
                    format!("no se pudo lanzar Claude: {error}"),
                );
                return;
            }
        };
        tokio::spawn(turn_pump(
            id.clone(),
            handle.events(),
            self.messages.clone(),
        ));
        let stdin = handle.stdin();
        let Some(turn) = self.turns.get_mut(&id) else {
            return;
        };
        turn.handle = Some(handle);
        turn.wsl_distro = wsl_distro;
        if let Some(stdin) = stdin {
            let prompt = std::mem::take(&mut turn.prompt).into_bytes();
            tokio::spawn(async move {
                let _ = stdin.write(prompt).await;
                stdin.close().await;
            });
        }
    }

    /// Un fallo antes de que el proceso diga nada.
    fn fail_turn(&mut self, id: &ConversacionId, kind: ProviderErrorKind, message: String) {
        self.push_part(
            id,
            Parte::Error {
                texto: message.clone(),
            },
        );
        self.close_turn(id, TurnState::Failed { kind, message });
    }

    fn push_part(&mut self, id: &ConversacionId, part: Parte) {
        if let Some(turn) = self.turns.get_mut(id) {
            turn.message.partes.push(part);
            let message = turn.message.clone();
            self.save_message(id, &message);
            self.emit(CoreEvent::MessageChanged {
                conversation: id.clone(),
                message,
            });
        }
    }

    fn close_turn(&mut self, id: &ConversacionId, state: TurnState) {
        self.flush_turn(id);
        self.turns.remove(id);
        self.set_turn(id, state);
    }

    fn flush_turn(&mut self, id: &ConversacionId) {
        if let Some(turn) = self.turns.get_mut(id)
            && turn.dirty
        {
            turn.dirty = false;
            let message = turn.message.clone();
            self.save_message(id, &message);
        }
    }

    fn on_turn_line(&mut self, id: &ConversacionId, line: &[u8]) {
        let Some(root) = self
            .conversations
            .get(id)
            .and_then(|state| state.info.conversacion.raices.first())
            .map(|root| root.id.clone())
        else {
            return;
        };
        let Some(turn) = self.turns.get_mut(id) else {
            return;
        };
        let events = turn.decoder.on_line(line);
        let mut changes = Vec::new();
        let mut session = None;
        for event in events {
            match &event {
                AgentEvent::SessionStarted { session_id } => session = Some(session_id.clone()),
                AgentEvent::Usage { cost_micro_usd, .. } => {
                    tracing::info!(cost_micro_usd, "consumo del turno");
                }
                AgentEvent::Unrecognized { raw } => {
                    // Sin el contenido: puede llevar datos del usuario.
                    tracing::info!(bytes = raw.len(), "línea sin reconocer de Claude");
                }
                _ => {}
            }
            changes.push(transcript::apply(
                &mut turn.message,
                &root,
                &mut turn.text_open,
                event,
            ));
        }
        turn.dirty = true;
        let message_id = turn.message.id.clone();
        let whole = changes
            .iter()
            .any(|change| matches!(change, Change::Message))
            .then(|| turn.message.clone());
        if let Some(session) = session
            && let Some(state) = self.conversations.get_mut(id)
        {
            state.provider_session = Some(session);
            self.save_conversation(id);
        }
        // Un cambio entero ya incluye los trozos de esta misma línea.
        if let Some(message) = whole {
            self.emit(CoreEvent::MessageChanged {
                conversation: id.clone(),
                message,
            });
            return;
        }
        for change in changes {
            if let Change::Delta { part, text } = change {
                self.emit(CoreEvent::PartDelta {
                    conversation: id.clone(),
                    message: message_id.clone(),
                    part,
                    text,
                });
            }
        }
    }

    fn on_turn_stderr(&mut self, id: &ConversacionId, text: &str) {
        if let Some(turn) = self.turns.get_mut(id) {
            turn.stderr.push_str(text);
            turn.stderr.push('\n');
            if turn.stderr.len() > MAX_STDERR_BYTES {
                let mut cut = turn.stderr.len() - MAX_STDERR_BYTES;
                while !turn.stderr.is_char_boundary(cut) {
                    cut += 1;
                }
                turn.stderr.drain(..cut);
            }
        }
    }

    /// El proceso terminó, o no llegó a lanzarse porque se canceló antes.
    fn finish_turn(&mut self, id: &ConversacionId, exit: Option<&ExitInfo>) {
        let Some(turn) = self.turns.get(id) else {
            return;
        };
        let outcome = turn.decoder.outcome().cloned();
        let cancelling = turn.cancelling;
        let stderr = turn.stderr.trim().to_owned();
        let distro = turn.wsl_distro.clone();
        match outcome {
            Some(Outcome::Success) => self.close_turn(id, TurnState::Idle),
            Some(Outcome::Failed { kind, message }) if !cancelling => {
                let message = explain(kind, message, distro.as_deref());
                self.close_turn(id, TurnState::Failed { kind, message });
            }
            _ if cancelling => {
                self.push_part(
                    id,
                    Parte::Notice {
                        texto: "Cancelado".to_owned(),
                    },
                );
                self.close_turn(id, TurnState::Cancelled);
            }
            _ => {
                let code = exit.and_then(|exit| exit.code);
                if stderr.contains(NO_CONVERSATION)
                    && let Some(state) = self.conversations.get_mut(id)
                {
                    // Sin esa sesión, el siguiente turno empieza una nueva en vez de fallar siempre.
                    state.provider_session = None;
                }
                let detail = if stderr.is_empty() {
                    format!("Claude terminó sin responder (código {code:?}).")
                } else {
                    format!("Claude terminó sin responder (código {code:?}): {stderr}")
                };
                let kind = claude::classify_error(&stderr);
                let message = explain(kind, detail, distro.as_deref());
                self.fail_turn(id, kind, message);
            }
        }
    }

    fn cancel_turn(&mut self, id: &ConversacionId) -> CommandResult {
        let Some(turn) = self.turns.get_mut(id) else {
            return CommandResult::Error {
                code: ErrorCode::NotRunning,
                message: "no hay ningún turno en curso".to_owned(),
            };
        };
        turn.cancelling = true;
        if let Some(handle) = &turn.handle {
            handle.cancel(STOP_GRACE);
        }
        CommandResult::Done
    }

    fn get_messages(
        &mut self,
        id: &ConversacionId,
        before: Option<&MensajeId>,
        limit: u32,
    ) -> CommandResult {
        // Lo que aún no se guardó de un turno en curso también debe verse.
        self.flush_turn(id);
        let limit = (limit as usize).clamp(1, MAX_PAGE_MESSAGES);
        match self
            .storage
            .messages_page(id, before, limit, MAX_PAGE_BYTES)
        {
            Ok((messages, has_more)) => CommandResult::Messages { messages, has_more },
            Err(error) => internal(&error.to_string()),
        }
    }

    /// Avisa, en cada conversación que quedó con un turno a medias, de que el núcleo se cerró.
    fn note_interrupted(&mut self, ids: &[ConversacionId]) {
        for id in ids {
            let notice = Mensaje {
                id: MensajeId(self.next_id("m")),
                parent_id: self
                    .conversations
                    .get(id)
                    .and_then(|state| state.last_message.clone()),
                autor: Autor::Agente {
                    proveedor: "claude".to_owned(),
                    modelo: String::new(),
                },
                partes: vec![Parte::Notice {
                    texto: "Interrumpido al cerrarse el núcleo".to_owned(),
                }],
                creado_ms: now_ms(),
            };
            self.save_message(id, &notice);
            if let Some(state) = self.conversations.get_mut(id) {
                state.last_message = Some(notice.id);
            }
        }
    }
}

/// Añade al error lo que el usuario debe hacer. El login nunca lo hace la app.
fn explain(kind: ProviderErrorKind, message: String, distro: Option<&str>) -> String {
    if kind != ProviderErrorKind::Auth {
        return message;
    }
    match distro {
        Some(distro) => format!(
            "{message}. Inicia sesión en una terminal con: wsl -d {distro} bash -lic 'claude auth login'"
        ),
        None => format!("{message}. Inicia sesión en una terminal con: claude auth login"),
    }
}

/// Reenvía el proceso de un turno al actor. Si el canal se llena, frena al proceso.
async fn turn_pump(
    conversation: ConversacionId,
    mut events: mpsc::Receiver<ProcessEvent>,
    messages: mpsc::Sender<Message>,
) {
    while let Some(event) = events.recv().await {
        let message = match event {
            ProcessEvent::Stdout(line) => Message::TurnLine {
                conversation: conversation.clone(),
                line: line.into_bytes(),
            },
            ProcessEvent::Stderr(line) => Message::TurnStderr {
                conversation: conversation.clone(),
                text: line.to_string_lossy().into_owned(),
            },
            ProcessEvent::Exited(exit) => Message::TurnExited {
                conversation: conversation.clone(),
                exit,
            },
            _ => continue,
        };
        if messages.send(message).await.is_err() {
            return;
        }
    }
}

/// Reenvía los eventos de un proceso al actor. Si el canal se llena, frena al proceso.
async fn pump(
    session: SessionId,
    mut events: mpsc::Receiver<ProcessEvent>,
    messages: mpsc::Sender<Message>,
) {
    while let Some(event) = events.recv().await {
        let message = match event {
            ProcessEvent::Stdout(line) => Message::Line {
                session: session.clone(),
                stream: OutputStream::Stdout,
                text: shorten(&line.to_string_lossy()),
            },
            ProcessEvent::Stderr(line) => Message::Line {
                session: session.clone(),
                stream: OutputStream::Stderr,
                text: shorten(&line.to_string_lossy()),
            },
            ProcessEvent::LineTooLong { stream, bytes } => Message::Line {
                session: session.clone(),
                stream: if stream == Stream::Stderr {
                    OutputStream::Stderr
                } else {
                    OutputStream::Stdout
                },
                text: format!("[línea descartada: {bytes} bytes]"),
            },
            ProcessEvent::Exited(exit) => Message::Exited {
                session: session.clone(),
                exit,
            },
            _ => continue,
        };
        if messages.send(message).await.is_err() {
            return;
        }
    }
}

/// Recorta una línea al máximo que se guarda y se envía.
fn shorten(text: &str) -> String {
    match text.char_indices().nth(MAX_LINE_CHARS) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

/// Conserva las líneas más recientes que quepan en el presupuesto de una sesión.
fn newest_within_budget(mut lines: Vec<OutputLine>) -> Vec<OutputLine> {
    let mut bytes = 0;
    let keep = lines
        .iter()
        .rev()
        .take_while(|line| {
            bytes += line.text.len();
            bytes <= SNAPSHOT_BYTES_PER_SESSION
        })
        .count();
    lines.drain(..lines.len() - keep);
    lines
}

fn internal(message: &str) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::Internal,
        message: message.to_owned(),
    }
}

fn not_running(session: &SessionId) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::NotRunning,
        message: format!("la sesión {} no está activa", session.0),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(seq: u64, text: &str) -> OutputLine {
        OutputLine {
            seq,
            stream: OutputStream::Stdout,
            text: text.to_owned(),
        }
    }

    #[test]
    fn a_long_line_is_cut_on_a_character_boundary() {
        let text = "á".repeat(MAX_LINE_CHARS + 5);
        let short = shorten(&text);
        assert_eq!(short.chars().count(), MAX_LINE_CHARS + 1);
        assert!(short.ends_with('…'));
        assert_eq!(shorten("corta"), "corta");
    }

    #[test]
    fn the_snapshot_keeps_the_newest_lines_that_fit() {
        let big = "x".repeat(SNAPSHOT_BYTES_PER_SESSION / 2 + 1);
        let kept = newest_within_budget(vec![line(1, &big), line(2, &big), line(3, "y")]);
        let seqs: Vec<_> = kept.iter().map(|line| line.seq).collect();
        assert_eq!(seqs, [2, 3]);
    }

    #[tokio::test]
    async fn orders_about_an_unknown_session_fail_clearly() {
        let dir = std::env::temp_dir().join(format!("af-engine-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let engine = Engine::start(EngineConfig {
            database: dir.join("af.db"),
            fake_agent: dir.join("no-existe.exe"),
            work_dir: dir.clone(),
            claude_model: None,
            claude_max_budget_usd: None,
        })
        .unwrap();
        let session = SessionId("no".into());
        assert!(matches!(
            engine.call(Command::StopSession { session }).await,
            CommandResult::Error {
                code: ErrorCode::NotRunning,
                ..
            }
        ));
        assert!(matches!(
            engine
                .call(Command::StartSession {
                    scenario: "success".into()
                })
                .await,
            CommandResult::Error {
                code: ErrorCode::SpawnFailed,
                ..
            }
        ));
        assert!(matches!(
            engine.call(Command::Shutdown).await,
            CommandResult::Done
        ));
        engine.wait_stopped().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}
