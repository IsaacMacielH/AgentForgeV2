//! El motor: un actor único que posee las sesiones y el almacenamiento.
//!
//! Numera cada cambio con un `seq` creciente y lo publica por un `broadcast`. Los eventos de salida se
//! guardan por lotes. En H1 las sesiones son de `fake-agent`; los drivers reales llegan en H2.

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use af_core::ipc::{
    CloseBehavior, Command, CommandResult, CoreEvent, ErrorCode, OutputLine, OutputStream,
    SessionInfo, SessionSnapshot, SessionState, Snapshot,
};
use af_core::model::SessionId;
use af_process::{
    EnvAdditions, EnvSpec, Executable, ExitInfo, IoMode, Labels, ProcessEvent, ProcessHandle,
    ProcessSpec, StdinMode, StdinSender, Stream, Supervisor, TargetOs,
};
use af_storage::{Storage, StorageError};
use tokio::sync::{broadcast, mpsc, oneshot, watch};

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

/// Dónde vive lo que necesita el motor.
#[derive(Debug, Clone)]
pub struct EngineConfig {
    /// La base de datos.
    pub database: PathBuf,
    /// El binario de `fake-agent`.
    pub fake_agent: PathBuf,
    /// El directorio de trabajo de las sesiones.
    pub work_dir: PathBuf,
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
        let seq = storage.last_seq()?;
        let (messages, inbox) = mpsc::channel(1024);
        let (events, _) = broadcast::channel(EVENT_BUFFER);
        let (stop_tx, stopped) = watch::channel(false);
        let actor = Actor {
            config,
            storage,
            seq,
            counter: 0,
            pending: Vec::new(),
            live: HashMap::new(),
            supervisor: Supervisor::new(),
            events: events.clone(),
            messages: messages.clone(),
        };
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
                    }
                }
                _ = flush.tick() => self.flush(),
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

    fn flush(&mut self) {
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
                CommandResult::Done
            }
            Command::SetCloseBehavior { behavior } => self.set_close_behavior(behavior),
            Command::CreateConversation { .. }
            | Command::SendMessage { .. }
            | Command::CancelTurn { .. }
            | Command::GetMessages { .. } => internal("aún no implementado"),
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
            let close_behavior = self
                .storage
                .setting(CLOSE_BEHAVIOR_KEY)?
                .map(|value| serde_json::from_str(&value))
                .transpose()
                .map_err(StorageError::from)?;
            Ok(Snapshot {
                seq: self.seq,
                sessions,
                espacios: Vec::new(),
                conversations: Vec::new(),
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
