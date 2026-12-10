//! El motor: un actor único que posee las sesiones y el almacenamiento.
//!
//! Numera cada cambio con un `seq` creciente y lo publica por un `broadcast`. Los eventos de salida se
//! guardan por lotes. Las conversaciones hablan con una CLI, un proceso por turno. Las sesiones de
//! prueba de `fake-agent` siguen aquí porque cubren la supervisión.

mod actions;
mod anthill;
mod approvals;
mod assist;
mod attachments;
mod attention;
mod auxiliary;
mod browser;
mod context;
mod dev_servers;
pub(crate) mod fallback;
mod fork;
mod git_panel;
pub(crate) mod github;
mod goals;
mod knowledge;
mod message_queue;
mod message_search;
mod multirun;
mod orchestration;
mod organize;
mod preset_modes;
mod provider_actions;
mod provider_commands;
mod providers;
mod results;
mod review;
mod roles;
mod roots;
mod saved_texts;
mod scheduled;
mod session_files;
pub(crate) mod skills;
mod terminals;
mod titles;
mod transcript;
mod tui_sync;
mod user_mcp;
mod viewer;
pub(crate) mod walkthrough;
mod worktrees;
mod writers;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use af_core::agent::{AgentEvent, ProviderErrorKind};
use af_core::grants::{Decision, normalize_path};
use af_core::ipc::{
    ApprovalDecision, CloseBehavior, Command, CommandResult, ConversationInfo, CoreEvent,
    ErrorCode, OutputLine, OutputStream, PendingApproval, SessionInfo, SessionSnapshot,
    SessionState, Snapshot, TurnState,
};
use af_core::model::{
    Acceso, Alcance, Ambito, Aprobacion, AprobacionId, Autor, Concesion, ConcesionId, Conversacion,
    ConversacionId, Efecto, EquipoAnthill, Espacio, EspacioId, EstadoConfig, EstadoProveedor,
    FormaTrabajo, HormigueroId, Mensaje, MensajeId, ModoPermisos, OrigenComando, OrigenRaiz, Parte,
    Raiz, RaizId, ServidorMcp, SessionId, Sujeto, TextoGuardado, UsoConversacion, UsoTurno,
};
use af_process::{
    EnvAdditions, EnvSpec, Executable, ExitInfo, IoMode, Labels, ProcessEvent, ProcessHandle,
    ProcessSpec, StdinMode, StdinSender, Stream, Supervisor, TargetOs,
};
use af_providers::{
    Action, Driver, ExtraMcp, Familia, Manifest, McpBridge, Outcome, Registry, TurnSpec,
    classify_error,
};
use af_storage::{Storage, StorageError};
use preset_modes::{manifest_modes, resolve_preset};
use tokio::sync::{OnceCell, broadcast, mpsc, oneshot, watch};
use transcript::Change;

/// El tic por defecto del monitor de Anthill: 180 s, `docs/plan/anthill/00-guia-comun.md`.
pub use anthill::MONITOR_EVERY;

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
/// Dónde se busca la parte de una petición antigua.
const RECENT_MESSAGES: usize = 50;
/// Cada cuánto se comprueba si una CLI dejó de esperar una tarjeta.
const BRIDGE_CHECK_EVERY: Duration = Duration::from_secs(1);
/// Cada cuánto se miran las esperas de las herramientas de orquestación.
const WAIT_CHECK_EVERY: Duration = Duration::from_millis(250);
/// Cada cuánto se mira el plazo de los turnos auxiliares.
const AUX_CHECK_EVERY: Duration = Duration::from_secs(1);

/// Dónde vive lo que necesita el motor.
#[derive(Debug, Clone)]
pub struct EngineConfig {
    /// La base de datos.
    pub database: PathBuf,
    /// La carpeta de datos de la app: índices de los snapshots y hooks vacíos.
    pub data_dir: PathBuf,
    /// El binario de `fake-agent`.
    pub fake_agent: PathBuf,
    /// El directorio de trabajo de las sesiones.
    pub work_dir: PathBuf,
    /// El modelo de Claude si la conversación no elige otro. Sin valor, el predeterminado de la CLI.
    pub claude_model: Option<String>,
    /// Tope de gasto por turno, en dólares.
    pub claude_max_budget_usd: Option<String>,
    /// El puente de permisos. Sin él, lo que necesite permiso se deniega.
    pub bridge: Option<BridgeConfig>,
    /// Una carpeta con más manifiestos. Sin valor, solo los incluidos.
    pub providers_dir: Option<PathBuf>,
    /// Si se sondean las CLIs al arrancar y al pedirlo.
    pub discover: bool,
    /// El intérprete de las terminales. Sin valor, PowerShell.
    pub shell: Option<(PathBuf, Vec<String>)>,
    /// A dónde van los avisos de escritorio.
    pub notices: Option<mpsc::UnboundedSender<af_core::ipc::Aviso>>,
    /// Cada cuánto se miran las tareas programadas.
    pub schedule_tick: Duration,
    /// Cada cuánto mira el monitor de Anthill si un enjambre se atascó. Por defecto,
    /// [`MONITOR_EVERY`].
    pub anthill_tick: Duration,
    /// Los minutos que el reloj local lleva de adelanto sobre UTC, ahora.
    pub local_offset_min: fn() -> i32,
    /// Cómo se cifran las claves de API. `af-core-host` usa DPAPI, del usuario de Windows (H10-24).
    pub secretos: Secretos,
}

/// Cifra y descifra los secretos que se guardan, como las claves de API. El motor nunca guarda uno en
/// claro: lo cifra antes de escribirlo en la base de datos.
#[derive(Debug, Clone, Copy)]
pub struct Secretos {
    /// Cifra.
    pub cifrar: fn(&[u8]) -> Result<Vec<u8>, String>,
    /// Descifra lo que cifró `cifrar`.
    pub descifrar: fn(&[u8]) -> Result<Vec<u8>, String>,
}

impl Secretos {
    /// Solo para pruebas: un cifrado de juguete que tampoco deja el texto en claro.
    #[must_use]
    pub const fn solo_pruebas() -> Self {
        fn xor(bytes: &[u8]) -> Result<Vec<u8>, String> {
            Ok(bytes.iter().map(|byte| byte ^ 0x5a).collect())
        }
        Self {
            cifrar: xor,
            descifrar: xor,
        }
    }
}

/// Cómo lanza una CLI el puente de permisos.
#[derive(Debug, Clone)]
pub struct BridgeConfig {
    /// El binario de `af-mcp`.
    pub exe: PathBuf,
    /// El pipe del núcleo.
    pub pipe: String,
    /// Dónde se escribe el `mcp.json` de cada turno.
    pub turn_dir: PathBuf,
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
        let grants = storage.grants()?;
        // Una petición que sobrevive a un reinicio ya no tiene quién espere: es duradera.
        let mut pending = HashMap::new();
        for (mut info, input) in storage.approvals()? {
            info.durable = true;
            pending.insert(
                info.id.clone(),
                PendingEntry {
                    info,
                    input,
                    reply: None,
                },
            );
        }
        let seq = storage.last_seq()?;
        let mut conversations = HashMap::new();
        for (info, provider_session) in storage.conversations()? {
            let id = info.conversacion.id.clone();
            let (last, _) = storage.messages_page(&id, None, 1, usize::MAX)?;
            let last_message = last.into_iter().next().map(|message| message.id);
            let pending_history = if info.conversacion.bifurcada_de.is_some()
                && provider_session.is_none()
                && let Some(ref last_id) = last_message
            {
                let messages = storage.messages_until(&id, last_id)?;
                Some(fork::history_block(&messages))
            } else {
                None
            };
            conversations.insert(
                id,
                ConversationState {
                    info,
                    provider_session,
                    last_message,
                    retry: None,
                    fallback_used: false,
                    pending_history,
                },
            );
        }
        let registry = Registry::load(config.providers_dir.as_deref());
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
            grants,
            approvals: pending,
            one_shots: Vec::new(),
            turn_tokens: HashMap::new(),
            resume_prompts: HashMap::new(),
            instructions_sent: HashMap::new(),
            session_place: HashMap::new(),
            writers: Vec::new(),
            queue: VecDeque::new(),
            registry: Arc::new(registry),
            located: HashMap::new(),
            providers: providers::Providers::default(),
            roles: roles::Roles::default(),
            saved_texts: Vec::new(),
            user_mcp: Vec::new(),
            terminals: terminals::Terminals::new(),
            syncing_tui: HashMap::new(),
            sync_counter: 0,
            session_paths: HashMap::new(),
            attention: attention::Attention::default(),
            tasks: HashMap::new(),
            anthills: HashMap::new(),
            post_times: HashMap::new(),
            anthill_waited: std::collections::HashSet::new(),
            anthill_memory: HashMap::new(),
            anthill_stopped: std::collections::HashSet::new(),
            anthill_worktrees_pending: std::collections::HashSet::new(),
            anthill_forks_pending: HashMap::new(),
            waiters: Vec::new(),
            waking: HashMap::new(),
            browser: browser::Jobs::default(),
            auxiliary: auxiliary::Auxiliary::default(),
            multiruns: Vec::new(),
            fallback: None,
            scheduled: Vec::new(),
            assist: false,
            supervisor: Supervisor::new(),
            events: events.clone(),
            messages: messages.clone(),
            github_jobs: github::Jobs::default(),
            publishing: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            project_commands_cache: HashMap::new(),
            project_commands_probing: std::collections::HashSet::new(),
        };
        actor.load_providers();
        actor.load_roles();
        actor.load_multiruns();
        actor.load_auxiliary();
        actor.load_assist();
        actor.load_fallback();
        actor.pause_goals_at_start();
        actor.load_saved_texts();
        actor.load_user_mcp();
        actor.load_scheduled();
        actor.load_attention();
        actor.note_interrupted(&interrupted_turns);
        actor.restore_waiting();
        actor.load_tasks();
        actor.load_anthills();
        actor.load_queue();
        let ids: Vec<ConversacionId> = actor.conversations.keys().cloned().collect();
        for id in ids {
            actor.refresh_config(&id);
        }
        actor.resume_tasks();
        actor.start_discovery(false);
        let _ = actor.messages.try_send(Message::IndexBackfill);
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
        watches: Vec<writers::Watch>,
    },
    TurnWatched {
        conversation: ConversacionId,
        state: TurnState,
        watched: Vec<(RaizId, results::Watched)>,
    },
    TurnLine {
        conversation: ConversacionId,
        line: Vec<u8>,
    },
    TerminalChunk {
        id: af_core::ipc::TerminalId,
        bytes: Vec<u8>,
    },
    TerminalExited {
        id: af_core::ipc::TerminalId,
        code: Option<i32>,
    },
    TuiLocated {
        conversation: ConversacionId,
        executable: Result<Executable, String>,
        cols: u16,
        rows: u16,
        initial_command: Option<String>,
        reply: oneshot::Sender<CommandResult>,
    },
    /// Volvió la relectura de una TUI cerrada (PP-08): los turnos importados, o None si no hubo nada.
    TuiSynced {
        /// La conversación.
        conversation: ConversacionId,
        /// El proveedor de la TUI, para el aviso si no hubo nada que importar.
        provider: String,
        /// Los turnos leídos del JSONL, si los hubo.
        turns: Option<Vec<tui_sync::ImportedTurn>>,
        /// La generación de esta sincronización: la de un cierre anterior no desbloquea el siguiente.
        generation: u64,
    },
    /// Pasaron los 3 s de gracia de una sincronización: se desbloquea la conversación (PP-08).
    TuiSyncReleased {
        /// La conversación.
        conversation: ConversacionId,
        /// La generación de aquella sincronización.
        generation: u64,
    },
    /// Lo que se averiguó de un proveedor.
    ProviderProbed {
        id: String,
        probe: af_providers::discover::Probe,
    },
    /// Terminó el sondeo.
    DiscoveryDone,
    /// Llegó el sondeo de comandos de la primera raíz de una conversación (`PP-04`).
    ProjectCommandsReady {
        /// La conversación que lo pidió.
        conversation: ConversacionId,
        /// La clave con la que se pidió: al llegar puede que ya no valga.
        key: provider_commands::ProjectKey,
        /// Los comandos de proyecto.
        comandos: Vec<af_core::model::ComandoProveedor>,
    },
    /// Las distros de WSL que hay.
    WslDistros(Vec<String>),
    /// La respuesta a una petición que llegó por el protocolo de la CLI.
    ProtocolAnswer {
        conversation: ConversacionId,
        key: String,
        allow: bool,
        message: Option<String>,
    },
    TurnStderr {
        conversation: ConversacionId,
        text: String,
    },
    TurnExited {
        conversation: ConversacionId,
        exit: ExitInfo,
    },
    /// La tarjeta del dominio de una petición del navegador se respondió.
    BrowserDecided {
        job: u64,
        allow: bool,
        message: Option<String>,
    },
    /// Se creó, o no, el worktree de una tarea.
    WorktreeReady {
        task: af_core::model::TareaId,
        result: Result<String, String>,
    },
    /// Se creó, o no, el worktree propio de un worker de un hormiguero.
    AnthillWorktreeReady {
        hormiguero: HormigueroId,
        nombre: String,
        result: Result<String, String>,
    },
    /// Se limpió, o no, el worktree de un worker eliminado de un hormiguero (AH-24). `quien` es
    /// quien lo eliminó.
    AnthillWorktreeCleaned {
        hormiguero: HormigueroId,
        nombre: String,
        quien: String,
        result: Result<crate::writers::Limpieza, String>,
    },
    /// Se crearon, o no, los worktrees de un carril: cada par es una raíz y la ruta de su worktree.
    LaneReady {
        grupo: af_core::model::GrupoId,
        conversation: ConversacionId,
        result: Result<Vec<(RaizId, String)>, String>,
    },
    /// Toca entregar el primero de la cola de una conversación.
    DeliverQueued {
        conversation: ConversacionId,
    },
    /// Se localizó, o no, la CLI de un turno auxiliar.
    AuxReady {
        job: u64,
        executable: Result<Executable, String>,
    },
    /// Una línea de la salida de un turno auxiliar.
    AuxLine {
        job: u64,
        line: Vec<u8>,
    },
    /// Terminó el proceso de un turno auxiliar.
    AuxExited {
        job: u64,
    },
    /// Toca otra tanda del relleno inicial del índice de mensajes.
    IndexBackfill,
    WalkthroughDiff {
        conversation: ConversacionId,
        root: RaizId,
        generate: bool,
        diff: Box<Result<CommandResult, String>>,
        reply: oneshot::Sender<CommandResult>,
    },
    /// Terminó el clon superficial de un catálogo de skills.
    SkillCatalogReady {
        id: String,
        clone_dir: PathBuf,
        url: String,
        result: Result<(), String>,
        reply: oneshot::Sender<CommandResult>,
    },
    /// Terminó una lectura o listado de GitHub.
    GithubDone {
        job: github::GithubJob,
        result: Result<github::GithubPayload, (ErrorCode, String)>,
        reply: oneshot::Sender<CommandResult>,
    },
    /// Progreso o resultado de Git sobre una conversación.
    GitProgress {
        conversation: String,
        texto: String,
    },
    /// Terminó una operación de publicar, traer o crear PR en Git.
    GitPublished {
        reply: oneshot::Sender<CommandResult>,
        result: Box<CommandResult>,
    },
}

pub(crate) struct ConversationState {
    pub(crate) info: ConversationInfo,
    pub(crate) provider_session: Option<String>,
    pub(crate) last_message: Option<MensajeId>,
    pub(crate) retry: Option<fallback::RetryTurn>,
    pub(crate) fallback_used: bool,
    pub(crate) pending_history: Option<String>,
}

/// Un turno en curso. Soltar el `handle` mata su árbol de procesos.
struct LiveTurn {
    message: Mensaje,
    /// Falta hasta que se prepara el proceso.
    driver: Option<Driver>,
    /// Lo que se escribe en el proceso, en orden.
    stdin: Option<mpsc::UnboundedSender<StdinOp>>,
    handle: Option<ProcessHandle>,
    wsl_distro: Option<String>,
    cancelling: bool,
    text_open: bool,
    dirty: bool,
    stderr: String,
    prompt: String,
    /// Las imágenes y los PDF del mensaje, hasta que empieza el turno.
    attachments: Vec<af_core::attachments::Contenido>,
    /// Las raíces vigiladas por Git.
    watches: Vec<writers::Watch>,
    /// Lo que el agente dice haber escrito.
    declared: Vec<String>,
    /// El proceso terminó y falta el último snapshot.
    closing: bool,
    /// Lo que ocupa el contexto según el último `Usage` que lo dijo: tokens y ventana.
    context: (Option<u64>, Option<u64>),
    /// La operación de Codex de este turno (`PP-06`).
    operation: af_providers::codex::CodexOperation,
    /// Las skills nativas de Codex de este turno (`PP-06`).
    native_skills: Vec<af_providers::codex::CodexSkillRef>,
}

pub(crate) enum StdinOp {
    Write(Vec<u8>),
    Close,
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
    pub(crate) conversations: HashMap<ConversacionId, ConversationState>,
    turns: HashMap<ConversacionId, LiveTurn>,
    grants: Vec<Concesion>,
    approvals: HashMap<AprobacionId, PendingEntry>,
    one_shots: Vec<OneShot>,
    turn_tokens: HashMap<String, ConversacionId>,
    resume_prompts: HashMap<ConversacionId, Vec<String>>,
    /// La huella de las instrucciones que ya recibió cada conversación.
    pub(crate) instructions_sent: HashMap<ConversacionId, u64>,
    /// Dónde se usó por última vez la sesión de Claude de cada conversación.
    pub(crate) session_place: HashMap<ConversacionId, String>,
    /// Quién escribe en cada carpeta, con su ruta canónica (Q18).
    writers: Vec<(String, ConversacionId)>,
    queue: VecDeque<writers::QueuedTurn>,
    registry: Arc<Registry>,
    /// Lo localizado de cada proveedor.
    located: HashMap<String, Arc<OnceCell<Executable>>>,
    providers: providers::Providers,
    /// Los roles de worker.
    roles: roles::Roles,
    /// Los comandos y los snippets.
    saved_texts: Vec<TextoGuardado>,
    /// Los servidores MCP del usuario.
    user_mcp: Vec<ServidorMcp>,
    terminals: terminals::Terminals,
    /// Conversaciones cuya TUI se cerró y se está reimportando, con la generación de ese cierre
    /// (PP-08, precisión 3): un temporizador viejo no puede desbloquear un cierre nuevo.
    pub(crate) syncing_tui: HashMap<ConversacionId, u64>,
    /// La última generación de sincronización repartida.
    pub(crate) sync_counter: u64,
    /// La ruta del rollout de cada hilo de Codex que la anunció al abrirse, por id de hilo (PP-08).
    pub(crate) session_paths: HashMap<String, PathBuf>,
    attention: attention::Attention,
    /// Las tareas delegadas.
    tasks: orchestration::Tasks,
    /// Los hormigueros vivos, por identificador.
    anthills: anthill::Anthills,
    /// Cuándo publicó cada miembro, para el límite de mensajes por minuto.
    post_times: anthill::PostTimes,
    /// Las conversaciones cuyo miembro está esperando en el tablero (lo usa AH-07).
    anthill_waited: std::collections::HashSet<ConversacionId>,
    /// Lo que recuerda el monitor de cada hormiguero entre tics. No se guarda en disco.
    anthill_memory: HashMap<HormigueroId, anthill::monitor::Memoria>,
    /// Las conversaciones de los hormigueros que no se han movido desde el último arranque.
    anthill_stopped: std::collections::HashSet<ConversacionId>,
    /// Los workers cuyo worktree se está creando: (hormiguero, nombre). Su primer turno espera a
    /// tenerlo.
    anthill_worktrees_pending: std::collections::HashSet<(HormigueroId, String)>,
    /// Los workers bifurcados cuyo worktree se está creando (AH-18), y de qué miembro nacen. Su
    /// primer turno espera a tenerlo, y la historia copiada se le entrega entonces.
    anthill_forks_pending: HashMap<(HormigueroId, String), anthill::ForkPending>,
    /// Las herramientas que esperan a que pase algo.
    waiters: Vec<orchestration::Waiter>,
    /// Lo que recibe cada orquestador en su turno de despertar, hasta que ese turno acaba.
    waking: HashMap<ConversacionId, Vec<af_core::model::TareaId>>,
    /// Lo que los agentes piden al navegador, hasta que responde la ventana.
    browser: browser::Jobs,
    /// Los turnos auxiliares y con qué se hacen.
    auxiliary: auxiliary::Auxiliary,
    /// Los multi-runs vivos.
    multiruns: Vec<af_core::model::GrupoParalelo>,
    /// A qué pasar cuando una CLI llega a su límite de uso.
    pub(crate) fallback: Option<af_core::model::ModeloReserva>,
    /// Las tareas programadas.
    scheduled: Vec<af_core::model::TareaProgramada>,
    /// Si el resumen y la sugerencia tras el turno están activos.
    pub(crate) assist: bool,
    supervisor: Supervisor,
    events: broadcast::Sender<SeqEvent>,
    messages: mpsc::Sender<Message>,
    pub(crate) github_jobs: github::Jobs,
    /// Solo una publicación de Git a la vez en toda la aplicación.
    pub(crate) publishing: Arc<std::sync::atomic::AtomicBool>,
    /// El catálogo de comandos de proyecto ya sondeado, por `(proveedor, primera raíz, estado)`.
    pub(crate) project_commands_cache:
        HashMap<provider_commands::ProjectKey, Vec<af_core::model::ComandoProveedor>>,
    /// Los sondeos de proyecto en marcha, para no lanzarlos dos veces.
    pub(crate) project_commands_probing: std::collections::HashSet<provider_commands::ProjectKey>,
}

impl Actor {
    async fn run(mut self, mut inbox: mpsc::Receiver<Message>, stopped: watch::Sender<bool>) {
        let mut flush = tokio::time::interval(FLUSH_EVERY);
        let mut bridges = tokio::time::interval(BRIDGE_CHECK_EVERY);
        let mut waits = tokio::time::interval(WAIT_CHECK_EVERY);
        let mut aux_deadlines = tokio::time::interval(AUX_CHECK_EVERY);
        let mut schedules = tokio::time::interval(self.config.schedule_tick);
        // El primer tic del monitor no es inmediato: se mira cada `anthill_tick`, y un enjambre recién
        // creado tiene su primer turno en marcha, no un atasco.
        let mut anthill = tokio::time::interval_at(
            tokio::time::Instant::now() + self.config.anthill_tick,
            self.config.anthill_tick,
        );
        // Un tic perdido mientras no había hormigueros no se recupera de golpe: el monitor mira, no
        // persigue.
        anthill.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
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
                        Message::Command(
                            Command::Approve { token, tool_name, input, .. },
                            reply,
                        ) => self.on_approve(&token, &tool_name, input, reply),
                        Message::Command(
                            Command::Orchestrate { token, tool, arguments },
                            reply,
                        ) => self.on_orchestrate(&token, &tool, &arguments, reply).await,
                        Message::Command(Command::AskAuxiliary { prompt }, reply) => {
                            // `reply` se mueve dentro del encargo: hay que saber antes si se lanzará.
                            if self.aux_available() {
                                self.request_aux(auxiliary::AuxPurpose::Ask { reply }, prompt);
                            } else {
                                let _ = reply.send(CommandResult::Error {
                                    code: ErrorCode::ProviderMissing,
                                    message: "No hay modelo auxiliar: elígelo en Ajustes → Proveedores."
                                        .to_owned(),
                                });
                            }
                        }
                        Message::Command(
                            Command::SuggestCommitMessage { conversation, root },
                            reply,
                        ) => self.suggest_commit(conversation, root, reply).await,
                        Message::Command(
                            Command::OpenTui {
                                conversation,
                                cols,
                                rows,
                                initial_command,
                            },
                            reply,
                        ) => self.open_tui(conversation, cols, rows, initial_command, reply),
                        Message::Command(
                            Command::GenerateWalkthrough { conversation, root },
                            reply,
                        ) => self.walkthrough_request(&conversation, &root, true, reply),
                        Message::Command(
                            Command::GetWalkthrough { conversation, root },
                            reply,
                        ) => self.walkthrough_request(&conversation, &root, false, reply),
                        Message::Command(
                            Command::PreviewSkillCatalog { url },
                            reply,
                        ) => self.preview_skill_catalog(&url, reply),
                        Message::Command(
                            Command::ListGithub { espacio, pulls },
                            reply,
                        ) => self.github_request(&espacio, pulls, None, reply),
                        Message::Command(
                            Command::ReadGithub { espacio, pulls, numero },
                            reply,
                        ) => self.github_request(&espacio, pulls, Some(numero), reply),
                        Message::Command(
                            Command::PullGit { conversation, root },
                            reply,
                        ) => self.pull_git(&conversation, &root, reply),
                        Message::Command(
                            Command::PushGit { conversation, root },
                            reply,
                        ) => self.push_git(&conversation, &root, reply),
                        Message::Command(
                            Command::CreatePullRequest {
                                conversation,
                                root,
                                titulo,
                                cuerpo,
                                base,
                                borrador,
                            },
                            reply,
                        ) => self.create_pull_request(
                            &conversation,
                            &root,
                            titulo,
                            cuerpo,
                            base,
                            borrador,
                            reply,
                        ),
                        Message::GitProgress { conversation, texto } => {
                            self.emit(af_core::ipc::CoreEvent::GitProgress {
                                conversation,
                                texto,
                            });
                        }
                        Message::GitPublished { reply, result } => {
                            self.publishing
                                .store(false, std::sync::atomic::Ordering::SeqCst);
                            let _ = reply.send(*result);
                        }
                        Message::GithubDone { job, result, reply } => {
                            self.on_github_done(job, result, reply);
                        }
                        Message::SkillCatalogReady {
                            id,
                            clone_dir,
                            url,
                            result,
                            reply,
                        } => self.on_skill_catalog_ready(&id, &clone_dir, &url, result, reply),
                        Message::WalkthroughDiff {
                            conversation,
                            root,
                            generate,
                            diff,
                            reply,
                        } => self.on_walkthrough_diff(&conversation, &root, generate, *diff, reply),
                        Message::TuiLocated { conversation, executable, cols, rows, initial_command, reply } => {
                            let result = self.tui_located(conversation, executable, cols, rows, initial_command).await;
                            let _ = reply.send(result);
                        }
                        Message::TuiSynced { conversation, provider, turns, generation } => {
                            self.on_tui_synced(&conversation, &provider, turns, generation);
                        }
                        Message::TuiSyncReleased { conversation, generation } => {
                            if self.syncing_tui.get(&conversation) == Some(&generation) {
                                self.syncing_tui.remove(&conversation);
                            }
                        }
                        Message::TerminalChunk { id, bytes } => self.on_terminal_chunk(&id, &bytes),
                        Message::TerminalExited { id, code } => self.on_terminal_exited(&id, code),
                        Message::Command(command, reply) => {
                            let result = self.handle(command).await;
                            let _ = reply.send(result);
                        }
                        Message::Line { session, stream, text } => {
                            self.on_line(session, stream, text);
                        }
                        Message::Exited { session, exit } => self.on_exit(&session, &exit),
                        Message::TurnReady { conversation, executable, watches } => {
                            self.start_turn(conversation, executable, watches).await;
                        }
                        Message::TurnWatched { conversation, state, watched } => {
                            self.complete_turn(&conversation, state, &watched);
                        }
                        Message::TurnLine { conversation, line } => {
                            self.on_turn_line(&conversation, &line);
                        }
                        Message::ProviderProbed { id, probe } => self.on_probed(&id, probe),
                        Message::DiscoveryDone => self.discovery_done(),
                        Message::ProjectCommandsReady {
                            conversation,
                            key,
                            comandos,
                        } => self.on_project_commands_ready(conversation, key, comandos),
                        Message::WslDistros(distros) => self.on_distros(distros),
                        Message::ProtocolAnswer { conversation, key, allow, message } => {
                            self.on_protocol_answer(&conversation, &key, allow, message.as_deref());
                        }
                        Message::TurnStderr { conversation, text } => {
                            self.on_turn_stderr(&conversation, &text);
                        }
                        Message::TurnExited { conversation, exit } => {
                            self.finish_turn(&conversation, Some(&exit));
                        }
                        Message::WorktreeReady { task, result } => {
                            self.worktree_ready(&task, result);
                        }
                        Message::AnthillWorktreeReady {
                            hormiguero,
                            nombre,
                            result,
                        } => self.anthill_worktree_ready(&hormiguero, &nombre, result),
                        Message::AnthillWorktreeCleaned {
                            hormiguero,
                            nombre,
                            quien,
                            result,
                        } => self.anthill_worktree_cleaned(&hormiguero, &nombre, &quien, result),
                        Message::LaneReady { grupo, conversation, result } => {
                            self.lane_ready(grupo, conversation, result).await;
                        }
                        Message::BrowserDecided { job, allow, message } => {
                            self.browser_decided(job, allow, message);
                        }
                        Message::DeliverQueued { conversation } => {
                            self.deliver_queued(conversation, false).await;
                        }
                        Message::AuxReady { job, executable } => {
                            self.on_aux_ready(job, executable).await;
                        }
                        Message::AuxLine { job, line } => self.on_aux_line(job, &line),
                        Message::AuxExited { job } => self.on_aux_exited(job),
                        Message::IndexBackfill => self.backfill_step(),
                    }
                }
                // En reposo no hay nada que guardar: el temporizador no debe despertar al núcleo.
                _ = flush.tick(), if self.has_unsaved() => self.flush(),
                _ = bridges.tick(), if self.has_waiting_bridge() => self.check_bridges(),
                _ = waits.tick(), if self.has_waiters() || self.has_browser_jobs() => {
                    self.check_waiters();
                    self.check_browser_jobs();
                }
                _ = aux_deadlines.tick(), if self.has_aux_jobs() => self.check_aux_deadlines(),
                _ = schedules.tick(), if self.has_schedules() => self.check_schedules().await,
                _ = anthill.tick(), if self.has_live_anthills() => self.check_anthills(),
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

    fn has_waiting_bridge(&self) -> bool {
        self.approvals.values().any(|entry| entry.reply.is_some())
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
                let queued: Vec<_> = self.queue.iter().map(|q| q.id.clone()).collect();
                for id in queued {
                    self.cancel_queued(&id);
                }
                let turns: Vec<_> = self.turns.keys().cloned().collect();
                for id in turns {
                    self.cancel_turn(&id);
                }
                CommandResult::Done
            }
            Command::SetCloseBehavior { behavior } => self.set_close_behavior(behavior),
            Command::SetAuxiliaryModel { auxiliar } => self.set_auxiliary_model(auxiliar),
            Command::CreateConversation { folder } => self.create_conversation(&folder).await,
            Command::CreateChat => self.create_chat(),
            Command::SendMessage {
                conversation,
                text,
                attachments,
                command_source,
            } => {
                self.send_message(conversation, text, attachments, command_source)
                    .await
            }
            Command::QueueMessage {
                conversation,
                text,
                attachments,
                command_source,
            } => {
                self.queue_message(conversation, text, attachments, command_source)
                    .await
            }
            Command::SteerMessage { conversation, text } => self.steer_message(conversation, text),
            Command::RunProviderAction {
                conversation,
                action,
            } => self.run_provider_action(conversation, action).await,
            Command::RemoveQueued { conversation, id } => self.remove_queued(&conversation, &id),
            Command::DeliverQueued { conversation } => self.deliver_queued_now(conversation).await,
            Command::AddRoot {
                conversation,
                folder,
            } => self.add_root_from_dialog(&conversation, &folder).await,
            Command::RemoveRoot { conversation, root } => self.remove_root(&conversation, &root),
            Command::SetRepoConfig { conversation, load } => {
                self.set_repo_config(&conversation, load)
            }
            Command::GitInit { conversation, root } => self.git_init(&conversation, &root).await,
            Command::UseWorktree { conversation } => self.use_worktree(&conversation).await,
            Command::CancelTurn { conversation } => self.cancel_turn(&conversation),
            Command::SetWorkMode {
                conversation,
                forma,
                equipo,
                anthill,
            } => self.set_work_mode(&conversation, forma, equipo, anthill),
            // El tablero de un hormiguero, de `af-storage`.
            Command::GetBoard {
                hormiguero,
                since,
                limit,
            } => self.get_board(&hormiguero, since, limit),
            Command::SaveRole { rol } => self.save_role(rol),
            Command::RemoveRole { rol } => self.remove_role(&rol),
            Command::SetOrchestratorInstructions { instrucciones } => {
                self.set_orchestrator_instructions(instrucciones)
            }
            Command::SaveSavedText { texto } => self.save_saved_text(texto),
            Command::RemoveSavedText { id } => self.remove_saved_text(&id),
            Command::SaveMcpServer { servidor } => self.save_mcp_server(servidor),
            Command::RemoveMcpServer { id } => self.remove_mcp_server(&id),
            Command::CancelTask { task } => self.cancel_task(&task),
            Command::BrowserReply { id, reply } => self.browser_reply(id, reply),
            Command::GetMessages {
                conversation,
                before,
                limit,
            } => self.get_messages(&conversation, before.as_ref(), limit),
            Command::ResolveApproval {
                approvals,
                decision,
            } => self.resolve_approvals(&approvals, &decision),
            Command::SetMode {
                conversation,
                mode,
                confirmed,
                preset,
                session_agent,
            } => self.set_mode_with_preset(&conversation, mode, confirmed, preset, session_agent),
            Command::SetAgent {
                conversation,
                agent,
                model,
                effort,
            } => self.set_agent(&conversation, agent, model, effort),
            Command::SavePreset {
                nombre,
                proveedor,
                modelo,
            } => self.save_preset(nombre, proveedor, modelo),
            Command::RemovePreset { preset } => self.remove_preset(&preset),
            Command::SetFavorite {
                proveedor,
                modelo,
                favorito,
            } => self.set_favorite(&proveedor, &modelo, favorito),
            Command::RefreshProviders => {
                self.start_discovery(true);
                CommandResult::Done
            }
            Command::SetProviderPlace { provider, donde } => self.set_place(&provider, donde),
            Command::SetProviderKey { provider, clave } => self.set_key(&provider, clave),
            Command::DismissProviderNews { provider } => self.dismiss_provider_news(&provider),
            Command::SetProviderArgs {
                proveedor,
                espacio,
                argumentos,
            } => self.set_provider_args(&proveedor, espacio, argumentos),
            Command::AddGrant {
                efecto,
                sujeto,
                ambito,
            } => self.add_grant(efecto, sujeto, ambito),
            Command::RemoveGrant { grant } => self.remove_grant(&grant),
            Command::SetFocus {
                client,
                conversation,
                focused,
            } => self.set_focus(client, conversation, focused),
            Command::ClientGone { client } => self.client_gone(client),
            Command::MarkSeen { conversation } => self.mark_seen(&conversation),
            Command::MarkUnseen { conversation } => self.mark_unseen(&conversation),
            Command::RenameConversation {
                conversation,
                title,
            } => self.rename_conversation(&conversation, &title),
            Command::RegenerateTitle { conversation } => self.regenerate_title(&conversation),
            Command::SetPinned {
                conversation,
                pinned,
            } => self.set_pinned(&conversation, pinned),
            Command::SetArchived {
                conversation,
                archived,
            } => self.set_archived(&conversation, archived),
            Command::DeleteConversation { conversation } => self.delete_conversation(&conversation),
            Command::Reveal { conversation } => self.reveal(conversation),
            Command::SetNotices { avisos } => self.set_notices(avisos),
            Command::OpenTerminal {
                espacio,
                cwd,
                cols,
                rows,
            } => self.open_terminal(espacio, cwd, cols, rows).await,
            Command::ResizeTerminal {
                terminal,
                cols,
                rows,
            } => self.resize_terminal(&terminal, cols, rows).await,
            command @ (Command::TerminalInput { .. }
            | Command::CloseTerminal { .. }
            | Command::GetTerminalOutput { .. }) => self.terminal_command(command),
            Command::SetLayout { espacio, diseno } => self.set_layout(&espacio, diseno),
            Command::SetProjectActions { espacio, acciones } => {
                self.set_project_actions(&espacio, acciones)
            }
            Command::RunProjectAction {
                espacio,
                accion,
                cwd,
                cols,
                rows,
            } => {
                self.run_project_action(espacio, &accion, cwd, cols, rows)
                    .await
            }
            Command::ListDevServers { conversation } => match self.dev_servers_job(&conversation) {
                Ok(job) => dev_servers::scan(job).await,
                Err(result) => *result,
            },
            Command::GetDiff { conversation, root } => match self.diff_job(&conversation, &root) {
                Ok(job) => viewer::run_diff(job).await,
                Err(result) => *result,
            },
            Command::ListDir {
                conversation,
                root,
                path,
            } => self.list_dir(&conversation, &root, &path),
            Command::ReadFile {
                conversation,
                root,
                path,
            } => self.read_file(&conversation, &root, &path),
            Command::SearchMessages { query, limit } => self.search_messages(&query, limit),
            Command::SetGoal {
                conversation,
                texto,
                presupuesto_tokens,
            } => self.set_goal(&conversation, texto, presupuesto_tokens),
            Command::PauseGoal { conversation } => self.pause_goal(&conversation),
            Command::ResumeGoal { conversation } => self.resume_goal(&conversation),
            Command::ClearGoal { conversation } => self.clear_goal(&conversation),
            Command::StartMultiRun {
                conversation,
                text,
                carriles,
                aislar,
            } => {
                self.start_multirun(&conversation, text, carriles, aislar)
                    .await
            }
            Command::KeepLane {
                grupo,
                conversation,
            } => self.keep_lane(&grupo, &conversation),
            Command::DiscardMultiRun { grupo } => self.discard_multirun(&grupo),
            Command::FuseMultiRun {
                grupo,
                agente,
                modelo,
            } => self.fuse_multirun(&grupo, agente, modelo).await,
            Command::ListKnowledge { espacio } => self.list_knowledge(&espacio),
            Command::SaveKnowledge {
                entrada,
                esperado_ms,
            } => match self.save_knowledge(entrada, esperado_ms, None) {
                Ok(entrada) => CommandResult::KnowledgeSaved { entrada },
                Err((code, message)) => CommandResult::Error { code, message },
            },
            Command::RemoveKnowledge { id } => match self.remove_knowledge(&id) {
                Ok(_) => CommandResult::Done,
                Err((code, message)) => CommandResult::Error { code, message },
            },
            Command::SetKnowledgeTool { activa } => self.set_knowledge_tool(activa),
            Command::ListBranches { espacio } => self.list_branches(&espacio).await,
            Command::SetWorktreeSetup { espacio, comandos } => {
                self.set_worktree_setup(&espacio, comandos)
            }
            Command::CreateWorktree {
                espacio,
                rama,
                nueva,
                base,
                cols,
                rows,
            } => {
                self.create_worktree_for(&espacio, rama, nueva, base, cols, rows)
                    .await
            }
            Command::RemoveWorktree { espacio, forzar } => {
                self.remove_worktree(&espacio, forzar).await
            }
            Command::WorktreeStatus { espacio } => self.worktree_status(&espacio).await,
            Command::IntegrateWorktree { espacio } => self.integrate_worktree(&espacio).await,
            Command::SetFallbackModel { reserva } => self.set_fallback_model(reserva),
            Command::SaveScheduledTask { tarea } => self.save_scheduled_task(tarea),
            Command::RemoveScheduledTask { id } => self.remove_scheduled_task(&id),
            Command::RunScheduledTask { id } => self.run_scheduled_task(&id).await,
            Command::Git {
                conversation,
                root,
                op,
            } => match self.git_job(&conversation, &root, op) {
                Ok(job) => git_panel::run_git(job).await,
                Err(result) => *result,
            },
            Command::SetSessionAssist { activa } => self.set_session_assist(activa),
            Command::SetInWork {
                conversation,
                en_curso,
            } => self.set_in_work(&conversation, en_curso),
            Command::SaveConversationFolder {
                espacio,
                id,
                nombre,
            } => self.save_conversation_folder(&espacio, &id, &nombre),
            Command::RemoveConversationFolder { espacio, id } => {
                self.remove_conversation_folder(&espacio, &id)
            }
            Command::MoveConversation {
                conversation,
                carpeta,
            } => self.move_conversation(&conversation, carpeta.as_deref()),
            Command::StartReview {
                conversation,
                agente,
                modelo,
            } => self.start_review(&conversation, agente, modelo).await,
            Command::SendReviewBack { conversation } => self.send_review_back(&conversation).await,
            Command::DismissReview { conversation } => self.dismiss_review(&conversation),
            Command::ForkConversation {
                conversation,
                message,
                agente,
                modelo,
            } => self.fork_conversation(&conversation, &message, agente, modelo),
            Command::ListSkills { espacio } => self.list_skills(espacio.as_ref()),
            Command::ReadSkill {
                espacio,
                nombre,
                ambito,
            } => self.read_skill(espacio.as_ref(), &nombre, ambito),
            Command::SaveSkill { espacio, skill } => self.save_skill(espacio.as_ref(), skill),
            Command::DeleteSkill {
                espacio,
                nombre,
                ambito,
            } => self.delete_skill(espacio.as_ref(), &nombre, ambito),
            Command::InstallSkills {
                carpeta,
                nombres,
                sobrescribir,
            } => self.install_skills(&carpeta, &nombres, sobrescribir),
            Command::OpenTui { .. }
            | Command::Hello { .. }
            | Command::Approve { .. }
            | Command::Orchestrate { .. }
            | Command::AskAuxiliary { .. }
            | Command::SuggestCommitMessage { .. }
            | Command::GenerateWalkthrough { .. }
            | Command::GetWalkthrough { .. }
            | Command::PreviewSkillCatalog { .. }
            | Command::ListGithub { .. }
            | Command::ReadGithub { .. }
            | Command::PullGit { .. }
            | Command::PushGit { .. }
            | Command::CreatePullRequest { .. }
            | Command::Shutdown => CommandResult::Error {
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
                grants: self.grants.clone(),
                approvals: {
                    let mut approvals: Vec<_> = self
                        .approvals
                        .values()
                        .map(|entry| entry.info.clone())
                        .collect();
                    approvals.sort_by(|a, b| a.id.cmp(&b.id));
                    approvals
                },
                close_behavior,
                providers: self.provider_infos(),
                presets: self.providers.presets.clone(),
                roles: self.roles.list.clone(),
                instrucciones_orquestador: self.roles.orchestrator.clone(),
                textos: self.saved_texts.clone(),
                favorites: self.providers.favorites.clone(),
                terminals: self.terminal_infos(),
                avisos: self.attention.avisos,
                tareas: self.task_list(),
                distros_wsl: self.providers.distros.clone(),
                auxiliar: self.auxiliary.modelo.clone(),
                grupos: self.multiruns.clone(),
                herramienta_conocimiento: self.knowledge_tool_on(),
                servidores_mcp: self.user_mcp.clone(),
                reserva: self.fallback.clone(),
                programadas: self.scheduled.clone(),
                asistencia: self.assist,
                hormigueros: self.anthill_list(),
                argumentos_proveedor: self.providers.provider_args.clone(),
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
        // Los turnos auxiliares se sueltan: sus procesos ya murieron y nadie recibe respuesta.
        let modelo = std::mem::take(&mut self.auxiliary).modelo;
        self.auxiliary.modelo = modelo;
        for queued in std::mem::take(&mut self.queue) {
            self.set_turn(&queued.id, TurnState::Cancelled);
        }
        let turns: Vec<_> = self.turns.keys().cloned().collect();
        for id in turns {
            self.push_part(
                &id,
                Parte::Notice {
                    texto: "Cancelado".to_owned(),
                },
            );
            // Al apagar no se espera a Git: este turno queda sin resultado verificado.
            self.complete_turn(&id, TurnState::Cancelled, &[]);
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

/// Una petición sin responder. `reply` falta si la CLI ya no espera.
struct PendingEntry {
    info: PendingApproval,
    input: String,
    reply: Option<oneshot::Sender<CommandResult>>,
}

/// Un permiso de una sola vez para repetir, tras una pausa duradera, la llamada que se aprobó.
struct OneShot {
    conversation: ConversacionId,
    tool: String,
    input: String,
}

fn answer(allow: bool, message: Option<String>) -> CommandResult {
    CommandResult::ApprovalAnswer { allow, message }
}

fn new_token() -> Option<String> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

impl Actor {
    fn on_approve(
        &mut self,
        token: &str,
        tool: &str,
        input: String,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let Some(id) = self.turn_tokens.get(token).cloned() else {
            let _ = reply.send(CommandResult::Error {
                code: ErrorCode::Unauthorized,
                message: "este turno ya terminó".to_owned(),
            });
            return;
        };
        self.ask_permission(&id, tool, input, reply);
    }

    /// Una petición de permiso, venga del puente o del protocolo de la CLI.
    fn ask_permission(
        &mut self,
        id: &ConversacionId,
        tool: &str,
        input: String,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let id = id.clone();
        // Las herramientas de AgentForge son del propio motor: lo que hacen se ve en el transcript, y el
        // núcleo comprueba el papel en cada llamada.
        if tool.starts_with("mcp__agentforge__") && !tool.ends_with("__approve") {
            let _ = reply.send(answer(true, None));
            return;
        }
        let Some((mode, root, agent)) = self.conversations.get(&id).and_then(|state| {
            let root = state.info.conversacion.raices.first()?.ruta.clone();
            Some((
                state.info.conversacion.modo_permisos,
                root,
                state.info.conversacion.agente.clone(),
            ))
        }) else {
            let _ = reply.send(answer(false, Some("La conversación no existe.".to_owned())));
            return;
        };
        if let Some(index) = self
            .one_shots
            .iter()
            .position(|shot| shot.conversation == id && shot.tool == tool && shot.input == input)
        {
            self.one_shots.remove(index);
            let _ = reply.send(answer(true, None));
            return;
        }
        let name = self.agent_name(&agent);
        let roots: Vec<String> = self
            .conversations
            .get(&id)
            .map(|state| {
                state
                    .info
                    .conversacion
                    .raices
                    .iter()
                    .map(|root| af_workspace::paths::real_path(&root.ruta))
                    .collect()
            })
            .unwrap_or_default();
        // Una concesión sobre un servidor del usuario que cambió o ya no está no aplica.
        let grants = approvals::current_grants(&self.grants, &self.user_servers_of(&id));
        // Con varios archivos, cada uno cuenta: sin tarjeta solo si todos lo permiten.
        if let Some(files) = approvals::files_of(&input) {
            let decisions: Vec<Decision> = files
                .iter()
                .map(|file| {
                    let single = serde_json::json!({"file_path": file}).to_string();
                    let mut facts = approvals::describe(tool, &single, &root, &name);
                    facts.path = facts.path.as_deref().map(af_workspace::paths::real_path);
                    approvals::evaluate(&grants, mode, &facts, &id, &agent, &roots)
                })
                .collect();
            if decisions.contains(&Decision::Deny) {
                let _ = reply.send(answer(
                    false,
                    Some("Una regla o el modo lo impide.".to_owned()),
                ));
                return;
            }
            if decisions
                .iter()
                .all(|decision| *decision == Decision::Allow)
            {
                let _ = reply.send(answer(true, None));
                return;
            }
        }
        let mut facts = approvals::describe(tool, &input, &root, &name);
        // Un enlace dentro de una raíz que apunta fuera no entra por la concesión de esa raíz.
        facts.path = facts.path.as_deref().map(af_workspace::paths::real_path);
        match approvals::evaluate(&grants, mode, &facts, &id, &agent, &roots) {
            Decision::Allow => {
                let _ = reply.send(answer(true, None));
            }
            Decision::Deny => {
                let _ = reply.send(answer(
                    false,
                    Some("Una regla o el modo lo impide.".to_owned()),
                ));
            }
            Decision::Ask => {
                let info = PendingApproval {
                    id: AprobacionId(self.next_id("a")),
                    conversation: id.clone(),
                    tool: tool.to_owned(),
                    summary: facts.summary.clone(),
                    reason: approvals::reason(mode).to_owned(),
                    preview: facts.preview,
                    remember_subject: facts.blocked.is_none().then_some(facts.subject_label),
                    remember_blocked: facts.blocked,
                    durable: false,
                    created_at_ms: now_ms(),
                };
                if let Err(error) = self.storage.save_approval(&info, &input) {
                    tracing::error!(%error, "no se pudo guardar la petición");
                }
                self.push_part(
                    &id,
                    Parte::Approval {
                        peticion: info.id.clone(),
                        texto: approvals::audit_text(&info.summary, &info.preview),
                        estado: Aprobacion::Pendiente,
                    },
                );
                self.emit(CoreEvent::ApprovalChanged {
                    approval: info.clone(),
                });
                self.notify(&id, "peticion", info.summary.clone());
                self.approvals.insert(
                    info.id.clone(),
                    PendingEntry {
                        info,
                        input,
                        reply: Some(reply),
                    },
                );
            }
        }
    }

    /// Una CLI que corta deja la petición guardada: responder reanudará la conversación.
    fn check_bridges(&mut self) {
        let gone: Vec<AprobacionId> = self
            .approvals
            .iter()
            .filter(|(_, entry)| entry.reply.as_ref().is_some_and(oneshot::Sender::is_closed))
            .map(|(id, _)| id.clone())
            .collect();
        for id in gone {
            self.make_durable(&id);
        }
    }

    fn make_durable(&mut self, id: &AprobacionId) {
        let Some(entry) = self.approvals.get_mut(id) else {
            return;
        };
        entry.reply = None;
        entry.info.durable = true;
        let info = entry.info.clone();
        let input = entry.input.clone();
        if let Err(error) = self.storage.save_approval(&info, &input) {
            tracing::error!(%error, "no se pudo guardar la petición");
        }
        self.emit(CoreEvent::ApprovalChanged { approval: info });
    }

    fn pending_of(&self, id: &ConversacionId) -> Vec<AprobacionId> {
        let mut pending: Vec<_> = self
            .approvals
            .values()
            .filter(|entry| entry.info.conversation == *id)
            .map(|entry| entry.info.id.clone())
            .collect();
        pending.sort();
        pending
    }

    /// Cambia el estado de la parte de una petición, en el turno vivo o en lo guardado.
    fn update_approval_part(
        &mut self,
        conversation: &ConversacionId,
        id: &AprobacionId,
        state: Aprobacion,
    ) {
        let matches_part = |part: &mut Parte| {
            if let Parte::Approval {
                peticion, estado, ..
            } = part
                && peticion == id
            {
                *estado = state;
                return true;
            }
            false
        };
        if let Some(turn) = self.turns.get_mut(conversation)
            && turn.message.partes.iter_mut().any(matches_part)
        {
            let message = turn.message.clone();
            self.save_message(conversation, &message);
            self.emit(CoreEvent::MessageChanged {
                conversation: conversation.clone(),
                message,
            });
            return;
        }
        let Ok((page, _)) =
            self.storage
                .messages_page(conversation, None, RECENT_MESSAGES, usize::MAX)
        else {
            return;
        };
        for mut message in page.into_iter().rev() {
            if message.partes.iter_mut().any(matches_part) {
                self.save_message(conversation, &message);
                self.emit(CoreEvent::MessageChanged {
                    conversation: conversation.clone(),
                    message,
                });
                return;
            }
        }
    }

    fn resolve_approvals(
        &mut self,
        ids: &[AprobacionId],
        decision: &ApprovalDecision,
    ) -> CommandResult {
        if ids.iter().any(|id| !self.approvals.contains_key(id)) {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "esa petición ya no está pendiente".to_owned(),
            };
        }
        let mut grants_changed = false;
        let mut resumed: Vec<ConversacionId> = Vec::new();
        for id in ids {
            let Some(entry) = self.approvals.remove(id) else {
                continue;
            };
            if let Err(error) = self.storage.remove_approval(id) {
                tracing::error!(%error, "no se pudo quitar la petición");
            }
            let conversation = entry.info.conversation.clone();
            let (allow, message) = match decision {
                ApprovalDecision::Allow { remember } => {
                    if let Some(scope) = remember {
                        grants_changed |= self.remember(&entry, *scope);
                    }
                    (true, None)
                }
                ApprovalDecision::Deny { message } => (false, message.clone()),
            };
            self.emit(CoreEvent::ApprovalResolved { id: id.clone() });
            self.update_approval_part(
                &conversation,
                id,
                if allow {
                    Aprobacion::Permitida
                } else {
                    Aprobacion::Rechazada
                },
            );
            match entry.reply {
                Some(reply) if !reply.is_closed() => {
                    let _ = reply.send(answer(allow, message));
                }
                _ => {
                    self.note_durable_answer(&conversation, &entry, allow, message.as_deref());
                    if !resumed.contains(&conversation) {
                        resumed.push(conversation);
                    }
                }
            }
        }
        if grants_changed {
            self.emit(CoreEvent::GrantsChanged {
                grants: self.grants.clone(),
            });
        }
        for conversation in resumed {
            self.resume_if_answered(conversation);
        }
        CommandResult::Done
    }

    fn remember(&mut self, entry: &PendingEntry, scope: Alcance) -> bool {
        if entry.info.remember_subject.is_none() || scope == Alcance::UnaVez {
            return false;
        }
        let root = self
            .conversations
            .get(&entry.info.conversation)
            .and_then(|state| state.info.conversacion.raices.first())
            .map_or_else(String::new, |root| root.ruta.clone());
        let agent = self
            .conversations
            .get(&entry.info.conversation)
            .map_or_else(String::new, |state| state.info.conversacion.agente.clone());
        let facts = approvals::describe(&entry.info.tool, &entry.input, &root, "");
        // «Siempre» sobre una herramienta de un servidor del usuario: vale mientras ese servidor no cambie.
        let huella_mcp = user_mcp::server_of_tool(&entry.info.tool)
            .filter(|_| scope == Alcance::Siempre)
            .and_then(|server| {
                self.user_servers_of(&entry.info.conversation)
                    .iter()
                    .find(|servidor| servidor.nombre == server)
                    .map(user_mcp::fingerprint)
            });
        let grant = Concesion {
            id: ConcesionId(self.next_id("g")),
            efecto: Efecto::Allow,
            sujeto: facts.subject,
            alcance: scope,
            ambito: Ambito::Cli { proveedor: agent },
            conversacion: (scope == Alcance::Conversacion).then(|| entry.info.conversation.clone()),
            huella_mcp,
        };
        if let Err(error) = self.storage.save_grant(&grant) {
            tracing::error!(%error, "no se pudo guardar la concesión");
            return false;
        }
        self.grants.push(grant);
        true
    }

    /// Lo que se le dirá a la CLI al reanudar, cuando ya no quede nada por responder.
    fn note_durable_answer(
        &mut self,
        conversation: &ConversacionId,
        entry: &PendingEntry,
        allow: bool,
        message: Option<&str>,
    ) {
        let tool = &entry.info.tool;
        let input = &entry.input;
        let text = if allow {
            self.one_shots.push(OneShot {
                conversation: conversation.clone(),
                tool: tool.clone(),
                input: input.clone(),
            });
            format!(
                "El usuario permitió tu petición pendiente de usar {tool}. Vuelve a ejecutar exactamente esa acción: {input}"
            )
        } else {
            let extra = message.map_or_else(String::new, |message| format!(" Dice: {message}"));
            format!(
                "El usuario rechazó tu petición pendiente de usar {tool} con {input}. No lo hagas.{extra} Continúa sin ello."
            )
        };
        self.resume_prompts
            .entry(conversation.clone())
            .or_default()
            .push(text);
    }

    /// Con todo respondido y sin turno vivo, un turno nuevo le dice a la CLI qué se decidió.
    fn resume_if_answered(&mut self, id: ConversacionId) {
        let busy = self
            .conversations
            .get(&id)
            .is_some_and(|state| state.info.turn.is_busy());
        if !self.pending_of(&id).is_empty() || self.turns.contains_key(&id) || busy {
            return;
        }
        let Some(prompts) = self.resume_prompts.remove(&id) else {
            return;
        };
        let prompt = prompts.join("\n");
        if let CommandResult::Error { message, .. } = self.request_turn(id, Vec::new(), prompt) {
            tracing::error!(%message, "no se pudo reanudar el turno");
        }
    }

    /// Cancelar, o escribir un mensaje nuevo, rechaza lo pendiente.
    fn drop_pending(&mut self, id: &ConversacionId, message: &str) {
        for approval in self.pending_of(id) {
            if let Some(entry) = self.approvals.remove(&approval) {
                if let Err(error) = self.storage.remove_approval(&approval) {
                    tracing::error!(%error, "no se pudo quitar la petición");
                }
                self.emit(CoreEvent::ApprovalResolved {
                    id: approval.clone(),
                });
                self.update_approval_part(id, &approval, Aprobacion::Rechazada);
                if let Some(reply) = entry.reply {
                    let _ = reply.send(answer(false, Some(message.to_owned())));
                }
            }
        }
        self.resume_prompts.remove(id);
    }

    fn set_mode(
        &mut self,
        id: &ConversacionId,
        mode: ModoPermisos,
        confirmed: bool,
    ) -> CommandResult {
        self.set_mode_with_preset(id, mode, confirmed, None, None)
    }

    fn set_mode_with_preset(
        &mut self,
        id: &ConversacionId,
        mode: ModoPermisos,
        confirmed: bool,
        preset: Option<String>,
        session_agent: Option<String>,
    ) -> CommandResult {
        if mode == ModoPermisos::AccesoTotal && !confirmed {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "Acceso total exige confirmarlo en esta conversación".to_owned(),
            };
        }
        let chosen = if let Some(manifest) = self.manifest_of(id) {
            let mut modes = manifest_modes(&manifest);
            modes.extend(self.discovered_profiles(&manifest.id));
            let selected = match preset.as_deref() {
                Some(id) => modes.iter().find(|entry| entry.id == id),
                None => modes.iter().find(|entry| entry.modo == mode),
            };
            let Some(selected) = selected else {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: match preset.as_deref() {
                        Some(id) => format!("{} no tiene el preajuste {id}", manifest.nombre),
                        None => format!("{} no tiene ese modo", manifest.nombre),
                    },
                };
            };
            if selected.pide_confirmacion && !confirmed {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: format!(
                        "{} exige confirmarlo en esta conversación",
                        selected.etiqueta
                    ),
                };
            }
            Some(resolve_preset(&modes, mode, preset.as_deref(), confirmed))
        } else {
            None
        };
        if let Some(agent) = session_agent.as_deref()
            && !matches!(agent, "build" | "plan")
            && !confirmed
        {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: format!(
                    "El agente de sesión {agent} exige confirmarlo en esta conversación"
                ),
            };
        }
        let Some(state) = self.conversations.get_mut(id) else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        };
        let conversation = &mut state.info.conversacion;
        if let Some(chosen) = chosen {
            conversation.modo_permisos = chosen.modo;
            conversation.preajuste_permisos = Some(chosen.id);
        } else {
            conversation.modo_permisos = mode;
            conversation.preajuste_permisos = preset;
        }
        conversation.agente_sesion = session_agent;
        let info = state.info.clone();
        self.save_conversation(id);
        self.emit(CoreEvent::ConversationChanged { info });
        CommandResult::Done
    }

    /// Otra CLI no ve lo anterior, así que no se reutiliza su sesión y el transcript lo dice. El preajuste
    /// se resuelve sin trasladar confirmaciones y desciende de forma monótona. Un nivel de esfuerzo que el
    /// modelo no ofrece se rechaza.
    fn set_agent(
        &mut self,
        id: &ConversacionId,
        agent: String,
        model: Option<String>,
        effort: Option<String>,
    ) -> CommandResult {
        let Some(manifest) = self.registry.get(&agent).cloned() else {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {agent} no existe"),
            };
        };
        if let Some(effort) = &effort
            && !self
                .effort_levels(&agent, model.as_deref())
                .contains(effort)
        {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: format!(
                    "{} no ofrece el nivel de esfuerzo {effort}",
                    model.as_deref().unwrap_or("el modelo predeterminado")
                ),
            };
        }
        let Some(state) = self.conversations.get_mut(id) else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        };
        if state.info.turn.is_busy() {
            return CommandResult::Error {
                code: ErrorCode::TurnInProgress,
                message: "el proveedor se cambia entre turnos".to_owned(),
            };
        }
        let conversation = &mut state.info.conversacion;
        let changed = conversation.agente != agent;
        let previous_mode = conversation.modo_permisos;
        let resolved =
            changed.then(|| resolve_preset(&manifest_modes(&manifest), previous_mode, None, false));
        let chosen = (agent.clone(), model.clone(), effort.clone());
        conversation.agente = agent;
        conversation.modelo = model;
        conversation.esfuerzo = effort;
        let mut notes = Vec::new();
        if changed {
            let started = state.last_message.is_some();
            state.provider_session = None;
            // El contexto era de la otra CLI. Los totales se quedan.
            conversation.uso.contexto_tokens = None;
            conversation.uso.contexto_ventana = None;
            if started {
                notes.push(format!(
                    "Ahora con {}. Empieza sin el historial de esta conversación.",
                    manifest.nombre
                ));
            }
            if let Some(resolved) = resolved {
                let descended = resolved.modo != previous_mode;
                conversation.modo_permisos = resolved.modo;
                conversation.preajuste_permisos = Some(resolved.id);
                conversation.agente_sesion = None;
                if descended {
                    let notice = if previous_mode == ModoPermisos::AccesoTotal {
                        format!(
                            "Acceso total se confirma para cada CLI: la conversación pasa a {}.",
                            resolved.etiqueta
                        )
                    } else {
                        format!(
                            "{} no tiene ese modo: la conversación pasa a {}.",
                            manifest.nombre, resolved.etiqueta
                        )
                    };
                    notes.push(notice);
                }
            }
        }
        let info = state.info.clone();
        self.instructions_sent.remove(id);
        self.session_place.remove(id);
        self.save_conversation(id);
        self.emit(CoreEvent::ConversationChanged { info });
        if changed {
            // Los comandos de proyecto eran del proveedor anterior: fuera, y a sondear los suyos.
            self.clear_project_commands(id);
        }
        self.sync_project_commands(id);
        self.remember_choice(&chosen.0, chosen.1.as_deref(), chosen.2.as_deref());
        for texto in notes {
            self.add_notice(id, &manifest.id, texto);
        }
        CommandResult::Done
    }

    fn set_layout(&mut self, id: &EspacioId, diseno: Option<String>) -> CommandResult {
        let mut espacio = match self.storage.espacios() {
            Ok(list) => match list.into_iter().find(|espacio| espacio.id == *id) {
                Some(espacio) => espacio,
                None => {
                    return CommandResult::Error {
                        code: ErrorCode::NotFound,
                        message: "ese espacio no existe".to_owned(),
                    };
                }
            },
            Err(error) => return internal(&error.to_string()),
        };
        espacio.diseno_paneles = diseno;
        if let Err(error) = self.storage.save_espacio(&espacio) {
            return internal(&error.to_string());
        }
        self.emit(CoreEvent::EspacioChanged { espacio });
        CommandResult::Done
    }

    /// Una línea en el transcript, fuera de cualquier turno.
    fn add_notice(&mut self, id: &ConversacionId, provider: &str, texto: String) {
        let message = Mensaje {
            id: MensajeId(self.next_id("m")),
            parent_id: self
                .conversations
                .get(id)
                .and_then(|state| state.last_message.clone()),
            autor: Autor::Agente {
                proveedor: provider.to_owned(),
                modelo: String::new(),
            },
            partes: vec![Parte::Notice { texto }],
            creado_ms: now_ms(),
            uso: None,
        };
        self.save_message(id, &message);
        if let Some(state) = self.conversations.get_mut(id) {
            state.last_message = Some(message.id.clone());
        }
        self.emit(CoreEvent::MessageChanged {
            conversation: id.clone(),
            message,
        });
    }

    fn add_grant(&mut self, efecto: Efecto, sujeto: Sujeto, ambito: Ambito) -> CommandResult {
        let empty = match &sujeto {
            Sujeto::Herramienta { patron } | Sujeto::Comando { patron } => patron.trim().is_empty(),
            Sujeto::Ruta { ruta, .. } => normalize_path(ruta).is_none(),
        };
        if empty {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "la regla está vacía o la ruta no es absoluta".to_owned(),
            };
        }
        let grant = Concesion {
            id: ConcesionId(self.next_id("g")),
            efecto,
            sujeto,
            alcance: Alcance::Siempre,
            ambito,
            conversacion: None,
            huella_mcp: None,
        };
        if let Err(error) = self.storage.save_grant(&grant) {
            return internal(&error.to_string());
        }
        self.grants.push(grant);
        self.emit(CoreEvent::GrantsChanged {
            grants: self.grants.clone(),
        });
        CommandResult::Done
    }

    fn remove_grant(&mut self, id: &ConcesionId) -> CommandResult {
        if let Err(error) = self.storage.remove_grant(id) {
            return internal(&error.to_string());
        }
        self.grants.retain(|grant| grant.id != *id);
        self.emit(CoreEvent::GrantsChanged {
            grants: self.grants.clone(),
        });
        CommandResult::Done
    }

    /// El servidor de AgentForge de un turno, con su token. Claude lo necesita siempre, para preguntar; las
    /// demás, al orquestar o trabajar, con el navegador abierto o con las notas del proyecto encendidas.
    /// Sin puente configurado, no hay. A Claude, los servidores del usuario le llegan en el mismo `mcp.json`.
    fn prepare_bridge(
        &mut self,
        id: &ConversacionId,
        executable: &Executable,
        manifest: &Manifest,
        state_dir: &Path,
        extra: &[ExtraMcp],
    ) -> Result<Option<McpBridge>, String> {
        let Some(bridge) = self.config.bridge.clone() else {
            return Ok(None);
        };
        let is_claude = manifest.familia == Familia::ClaudeStreamJson;
        let role = self.role_of(id);
        // El navegador que tienes abierto en este espacio, para cualquier papel.
        let browser = self.has_browser_panel(id);
        // Las notas, todos y planes del proyecto, para cualquier papel y cualquier CLI (OC-33).
        let knowledge = self.knowledge_tool_on();
        if !is_claude && role == orchestration::Role::Direct && !browser && !knowledge {
            return Ok(None);
        }
        let token = new_token().ok_or_else(|| "no se pudo generar el token".to_owned())?;
        let mut tools: Vec<&str> = Vec::new();
        if is_claude {
            tools.push("approve");
        }
        if !role.tools().is_empty() {
            tools.push(role.tools());
        }
        if browser {
            tools.push("navegador");
        }
        if knowledge {
            tools.push("conocimiento");
        }
        let has_tools = role != orchestration::Role::Direct || browser || knowledge;
        let tools = tools.join(",");
        let mut env = vec![
            ("AF_BRIDGE_TOKEN".to_owned(), token.clone()),
            ("AF_BRIDGE_TOOLS".to_owned(), tools),
        ];
        let file = bridge.turn_dir.join(format!("{}.json", id.0));
        let (command, config_path) = match executable.wsl() {
            Some(target) => {
                env.push((
                    "WSLENV".to_owned(),
                    "AF_BRIDGE_TOKEN:AF_BRIDGE_TOOLS".to_owned(),
                ));
                (
                    target
                        .linux_path(&bridge.exe)
                        .map_err(|error| error.to_string())?
                        .to_string_lossy()
                        .into_owned(),
                    target
                        .linux_path(&file)
                        .map_err(|error| error.to_string())?
                        .to_string_lossy()
                        .into_owned(),
                )
            }
            None => (
                bridge.exe.to_string_lossy().into_owned(),
                file.to_string_lossy().into_owned(),
            ),
        };
        let mut server = McpBridge {
            command,
            args: vec!["--pipe".to_owned(), bridge.pipe.clone()],
            env,
            config_file: None,
            tools: has_tools,
        };
        if is_claude {
            let env: serde_json::Map<String, serde_json::Value> = server
                .env
                .iter()
                .map(|(name, value)| (name.clone(), serde_json::json!(value)))
                .collect();
            let mut servers = serde_json::Map::new();
            servers.insert(
                "agentforge".to_owned(),
                serde_json::json!({
                    "type": "stdio",
                    "command": server.command,
                    "args": server.args,
                    "env": env,
                    // Una tarjeta puede esperar lo que haga falta.
                    "timeout": 2_147_483_647_u64,
                }),
            );
            // Los del usuario, tal cual: en WSL su comando es responsabilidad del usuario.
            let pairs = |list: &[(String, String)]| -> serde_json::Map<String, serde_json::Value> {
                list.iter()
                    .map(|(name, value)| (name.clone(), serde_json::json!(value)))
                    .collect()
            };
            for extra in extra {
                let (nombre, entry) = match extra {
                    ExtraMcp::Local {
                        nombre,
                        comando,
                        args,
                        env,
                    } => (
                        nombre,
                        serde_json::json!({
                            "type": "stdio",
                            "command": comando,
                            "args": args,
                            "env": pairs(env),
                        }),
                    ),
                    ExtraMcp::Remoto {
                        nombre,
                        url,
                        cabeceras,
                    } => (
                        nombre,
                        serde_json::json!({
                            "type": "http",
                            "url": url,
                            "headers": pairs(cabeceras),
                        }),
                    ),
                };
                servers.insert(nombre.clone(), entry);
            }
            let config = serde_json::json!({ "mcpServers": servers });
            std::fs::create_dir_all(&bridge.turn_dir).map_err(|error| error.to_string())?;
            std::fs::write(&file, config.to_string()).map_err(|error| error.to_string())?;
            server.config_file = Some(config_path);
        }
        af_providers::install_profile_mcp(manifest, state_dir, &server).map_err(|error| {
            format!("no se pudo preparar el MCP de {}: {error}", manifest.nombre)
        })?;
        self.turn_tokens.insert(token, id.clone());
        Ok(Some(server))
    }

    /// Revoca el token del turno y borra su `mcp.json`.
    fn release_bridge(&mut self, id: &ConversacionId) {
        self.turn_tokens
            .retain(|_, conversation| conversation != id);
        if let Some(bridge) = &self.config.bridge {
            let _ = std::fs::remove_file(bridge.turn_dir.join(format!("{}.json", id.0)));
        }
    }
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
    /// El manifiesto de una conversación.
    fn manifest_of(&self, id: &ConversacionId) -> Option<Manifest> {
        let agent = &self.conversations.get(id)?.info.conversacion.agente;
        self.registry.get(agent).cloned()
    }

    /// Un worker hereda la categoría, no la confirmación de otra CLI. Solo puede reutilizar el ID
    /// cuando es de la misma CLI y sigue siendo el preajuste válido que el coordinador confirmó.
    pub(crate) fn worker_preset(
        &self,
        parent: &Conversacion,
        worker: &Manifest,
        category: ModoPermisos,
    ) -> af_core::ipc::ModoInfo {
        let confirmed = (parent.agente == worker.id)
            .then_some(parent.preajuste_permisos.as_deref())
            .flatten()
            .and_then(|id| self.registry.get(&parent.agente)?.preset(id))
            .filter(|preset| preset.modo == parent.modo_permisos);
        let requested_id = confirmed.map(|preset| preset.id.as_str());
        resolve_preset(
            &manifest_modes(worker),
            category,
            requested_id,
            requested_id.is_some(),
        )
    }

    /// Dónde guarda su estado una CLI. Un perfil privado es uno solo: sus diálogos de la primera vez, entre
    /// ellos los términos de servicio, los contesta el usuario una vez y no en cada conversación.
    fn state_dir_of(&self, manifest: &Manifest, id: &ConversacionId) -> PathBuf {
        let base = self.config.data_dir.join("proveedores").join(&manifest.id);
        if manifest.headless.perfil_privado {
            base.join("perfil")
        } else {
            base.join(&id.0)
        }
    }

    /// Cómo se llama una CLI. Si ya no hay manifiesto, su identificador.
    pub(crate) fn agent_name(&self, agent: &str) -> String {
        self.registry
            .get(agent)
            .map_or_else(|| agent.to_owned(), |manifest| manifest.nombre.clone())
    }

    pub(crate) fn next_id(&mut self, prefix: &str) -> String {
        self.counter += 1;
        format!("{prefix}-{}-{}", now_ms(), self.counter)
    }

    pub(crate) fn save_conversation(&self, id: &ConversacionId) {
        if let Some(state) = self.conversations.get(id)
            && let Err(error) = self
                .storage
                .save_conversation(&state.info, state.provider_session.as_deref())
        {
            tracing::error!(%error, "no se pudo guardar la conversación");
        }
    }

    pub(crate) fn save_message(&self, id: &ConversacionId, message: &Mensaje) {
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

    async fn create_conversation(&mut self, folder: &str) -> CommandResult {
        let invalid = |message: String| CommandResult::Error {
            code: ErrorCode::InvalidFolder,
            message,
        };
        let canonical = match std::fs::canonicalize(folder) {
            Ok(path) if path.is_dir() => path,
            Ok(_) => return invalid(format!("{folder} no es una carpeta")),
            Err(error) => return invalid(format!("no se puede abrir {folder}: {error}")),
        };
        let ruta = af_workspace::paths::plain_path(&canonical);
        let es_git = roots::folder_is_git(self.git_at(&ruta)).await;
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
                    equipo: None,
                    acciones: Vec::new(),
                    chats: false,
                    worktree_de: None,
                    rama: None,
                    retirado: false,
                    preparacion: Vec::new(),
                    carpetas: Vec::new(),
                    anthill: EquipoAnthill::default(),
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
        self.new_conversation_in(espacio, ruta, es_git)
    }

    /// Crea un chat: una conversación sin proyecto, en una carpeta vacía propia,
    /// `<datos>/chats/<AAAA-MM-DD>/<id>`, dentro del espacio de los chats.
    pub(crate) fn create_chat(&mut self) -> CommandResult {
        let espacios = match self.storage.espacios() {
            Ok(espacios) => espacios,
            Err(error) => return internal(&error.to_string()),
        };
        let espacio = if let Some(espacio) = espacios.into_iter().find(|espacio| espacio.chats) {
            espacio
        } else {
            let espacio = Espacio {
                id: EspacioId(self.next_id("e")),
                nombre: "Chats".to_owned(),
                carpeta_identidad: None,
                diseno_paneles: None,
                equipo: None,
                acciones: Vec::new(),
                chats: true,
                worktree_de: None,
                rama: None,
                retirado: false,
                preparacion: Vec::new(),
                carpetas: Vec::new(),
                anthill: EquipoAnthill::default(),
            };
            if let Err(error) = self.storage.save_espacio(&espacio) {
                return internal(&error.to_string());
            }
            self.emit(CoreEvent::EspacioChanged {
                espacio: espacio.clone(),
            });
            espacio
        };
        let carpeta = self
            .config
            .data_dir
            .join(CHATS_DIR_NAME)
            .join(utc_date(now_ms()))
            .join(self.next_id("chat"));
        if let Err(error) = std::fs::create_dir_all(&carpeta) {
            return internal(&format!(
                "no se pudo crear la carpeta del chat {}: {error}",
                carpeta.display()
            ));
        }
        let ruta = match std::fs::canonicalize(&carpeta) {
            Ok(canonical) => af_workspace::paths::plain_path(&canonical),
            Err(error) => {
                return internal(&format!(
                    "no se puede abrir la carpeta del chat {}: {error}",
                    carpeta.display()
                ));
            }
        };
        self.new_conversation_in(espacio, ruta, false)
    }

    /// Crea la conversación en ese espacio con esa primera carpeta.
    fn new_conversation_in(
        &mut self,
        espacio: Espacio,
        ruta: String,
        es_git: bool,
    ) -> CommandResult {
        // Lo último que elegiste, si sigue existiendo. No obliga a decidir nada antes de escribir.
        let choice = self
            .providers
            .last_choice
            .as_ref()
            .filter(|choice| self.registry.get(&choice.agent).is_some())
            .map_or_else(
                || ("claude".to_owned(), None, None),
                |choice| {
                    (
                        choice.agent.clone(),
                        choice.model.clone(),
                        choice.effort.clone(),
                    )
                },
            );
        // El último equipo que se eligió en este proyecto.
        let equipo = espacio.equipo.clone().unwrap_or_default();
        // Y los últimos modelos de worker que se eligieron para Anthill.
        let anthill = espacio.anthill.clone();
        let info = ConversationInfo {
            conversacion: Conversacion {
                id: ConversacionId(self.next_id("c")),
                espacio: espacio.id,
                titulo: "Nueva conversación".to_owned(),
                titulo_manual: false,
                raices: vec![Raiz {
                    id: RaizId(self.next_id("r")),
                    es_git,
                    ruta,
                    acceso: Acceso::LecturaEscritura,
                    origen: OrigenRaiz::Dialogo,
                    estado_config: EstadoConfig::SinConfiguracion,
                    elementos_config: Vec::new(),
                }],
                forma_trabajo: FormaTrabajo::default(),
                modo_permisos: ModoPermisos::default(),
                preajuste_permisos: None,
                agente_sesion: None,
                agente: choice.0,
                modelo: choice.1,
                esfuerzo: choice.2,
                sin_ver: false,
                fijada: false,
                archivada: false,
                tarea: None,
                equipo,
                trabajadores: Vec::new(),
                uso: UsoConversacion::default(),
                objetivo: None,
                grupo: None,
                resumen: None,
                sugerencia: None,
                en_curso: false,
                carpeta: None,
                revision: None,
                revisa_a: None,
                bifurcada_de: None,
                anthill,
                hormiga: None,
            },
            turn: TurnState::Idle,
            updated_at_ms: now_ms(),
            en_cola: Vec::new(),
            comandos_proyecto: Vec::new(),
        };
        let id = info.conversacion.id.clone();
        self.conversations.insert(
            id.clone(),
            ConversationState {
                info: info.clone(),
                provider_session: None,
                last_message: None,
                retry: None,
                fallback_used: false,
                pending_history: None,
            },
        );
        self.save_conversation(&id);
        self.emit(CoreEvent::ConversationChanged { info });
        self.refresh_config(&id);
        match self.conversations.get(&id) {
            Some(state) => CommandResult::Conversation {
                info: state.info.clone(),
            },
            None => internal("la conversación desapareció"),
        }
    }

    pub(crate) async fn send_message(
        &mut self,
        id: ConversacionId,
        text: String,
        attachments: Vec<String>,
        command_source: Option<OrigenComando>,
    ) -> CommandResult {
        if text.trim().is_empty() && attachments.is_empty() {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "el mensaje está vacío".to_owned(),
            };
        }
        if self.tui_of(&id).is_some() {
            return CommandResult::Error {
                code: ErrorCode::TurnInProgress,
                message: "su terminal está abierta: ciérrala para seguir aquí".to_owned(),
            };
        }
        if self.syncing_tui.contains_key(&id) {
            return CommandResult::Error {
                code: ErrorCode::TurnInProgress,
                message: "su terminal se cerró y se está sincronizando: espera un momento"
                    .to_owned(),
            };
        }
        // El hilo de un worker de un hormiguero es de solo lectura, como el de Orquestar.
        if self
            .conversations
            .get(&id)
            .is_some_and(|state| state.info.conversacion.hormiga.is_some())
        {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "el hilo de un worker es de solo lectura".to_owned(),
            };
        }
        // `/anthill <tarea>` enciende el enjambre antes de nada, y el mensaje va sin el prefijo.
        // Es el paso 1 de `D1`: gana siempre, venga el origen que venga.
        let text = match self.slash_anthill(&id, &text) {
            Ok(text) => text,
            Err(result) => return *result,
        };
        let provider_knows = self.provider_knows_slash(&id, &text);
        let new_id = MensajeId(self.next_id("m"));
        let Some(state) = self.conversations.get_mut(&id) else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        };
        if state.info.turn.is_busy() {
            return CommandResult::Error {
                code: ErrorCode::TurnInProgress,
                message: "ya hay un turno en curso en esta conversación".to_owned(),
            };
        }
        let pending_history = state.pending_history.take();
        let espacio = state.info.conversacion.espacio.clone();
        let read = match self.registry.get(&state.info.conversacion.agente) {
            Some(manifest) if !attachments.is_empty() => {
                attachments::read(&attachments, manifest.familia, &manifest.nombre)
            }
            _ => Ok(Vec::new()),
        };
        let read = match read {
            Ok(read) => read,
            Err(message) => {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message,
                };
            }
        };
        let mut ask_title = false;
        if state.last_message.is_none() && !state.info.conversacion.titulo_manual {
            state.info.conversacion.titulo = match read.first() {
                Some(first) if text.trim().is_empty() => title_from(&first.nombre),
                _ => title_from(&text),
            };
            // El modelo auxiliar lo sustituye cuando responda, tras lanzar el turno.
            ask_title = !text.trim().is_empty();
        }
        let mut partes = Vec::new();
        if !text.trim().is_empty() {
            partes.push(Parte::Text {
                texto: text.clone(),
            });
        }
        partes.extend(read.iter().map(|adjunto| Parte::Adjunto {
            nombre: adjunto.nombre.clone(),
            tipo_adjunto: adjunto.tipo,
        }));
        let user = Mensaje {
            id: new_id.clone(),
            parent_id: state.last_message.clone(),
            autor: Autor::Usuario,
            partes,
            creado_ms: now_ms(),
            uso: None,
        };
        state.last_message = Some(new_id);
        state.fallback_used = false;
        state.info.conversacion.resumen = None;
        state.info.conversacion.sugerencia = None;
        if state.info.conversacion.tarea.is_none() {
            state.info.conversacion.en_curso = true;
        }
        self.announce(&id);
        // Escribir algo nuevo deja sin efecto lo que quedó pendiente.
        self.drop_pending(&id, "El usuario siguió con otra cosa.");
        self.seen_by_writing(&id);
        self.flush();
        self.save_message(&id, &user);
        self.index_message(&id, &user);
        self.emit(CoreEvent::MessageChanged {
            conversation: id.clone(),
            message: user,
        });
        // Un comando `/nombre` llega a la CLI según su origen (`D1`); el transcript y el título
        // guardan lo escrito.
        let mut sent = provider_commands::resolve_send_text(
            &text,
            command_source,
            &self.saved_texts,
            &espacio,
            provider_knows,
        );
        // `/skill` en Codex (`PP-06`, precisión 2): viaja tipada y el token sale del texto que
        // recibe el proveedor. Con origen AgentForge explícito no se toca nada (`D1`).
        let is_codex = self
            .manifest_of(&id)
            .is_some_and(|manifest| manifest.familia == Familia::CodexAppServer);
        let mut native_skills: Vec<af_providers::codex::CodexSkillRef> = Vec::new();
        if is_codex
            && command_source != Some(OrigenComando::AgentForge)
            && let Some(slash) = provider_commands::slash_name(&text)
            && let Some(stripped) = provider_commands::strip_slash_token(&sent, &slash)
            && let Some(skill_ref) = self.codex_skill_ref(&id, &espacio, &slash)
        {
            sent = stripped;
            native_skills.push(skill_ref);
        }
        let parts = self.add_mentioned_roots(&id, &sent, &attachments).await;
        let mut prompt = sent + &af_core::attachments::texto_para_prompt(&read);
        if let Some(history) = pending_history {
            prompt = format!("{history}{prompt}");
        }
        let skill_names = skills::named_skills(&text);
        let mut found_skills = Vec::new();
        for name in &skill_names {
            if let Some(skill_pair) = self.find_skill_for_message(Some(&espacio), name) {
                found_skills.push(skill_pair);
            }
        }
        // `$skill` en Codex (`PP-06`): la que tenga `ruta_skill` viaja tipada y no se duplica
        // en el bloque (`attachable_skills` ya excluye la global del proveedor); la de proyecto
        // de AgentForge con el mismo nombre gana y se queda en el bloque (precisión 3).
        if is_codex {
            for name in &skill_names {
                if native_skills.iter().any(|skill| &skill.name == name) {
                    continue;
                }
                if let Some(skill_ref) = self.codex_skill_ref(&id, &espacio, name) {
                    native_skills.push(skill_ref);
                }
            }
        }
        // Sin duplicar (`D1`, paso 5): si el proveedor ya trae esa skill, su cuerpo no se
        // inyecta otra vez -- salvo la de proyecto de AgentForge, que gana (precisión 7).
        let used_skills = skills::attachable_skills(
            found_skills,
            &self.provider_command_names(&id),
            provider_commands::slash_name(&text).as_deref(),
        );
        if let Some(block) = skills::skills_block(&used_skills) {
            prompt = format!("{prompt}\n\n{block}");
        }
        let binaries = read
            .into_iter()
            .filter(|adjunto| adjunto.tipo != af_core::attachments::TipoAdjunto::Texto)
            .collect();
        let result = self.request_turn_operation(
            id.clone(),
            parts,
            prompt,
            binaries,
            af_providers::codex::CodexOperation::Prompt,
            native_skills,
        );
        if ask_title {
            self.request_title(&id, &text);
        }
        result
    }

    /// Con sus carpetas reservadas: crea el mensaje del agente y prepara el proceso del turno.
    fn begin_turn(
        &mut self,
        id: ConversacionId,
        parts: Vec<Parte>,
        text: String,
        attachments: Vec<af_core::attachments::Contenido>,
        operation: af_providers::codex::CodexOperation,
        native_skills: Vec<af_providers::codex::CodexSkillRef>,
    ) {
        // Un preajuste estático puede desaparecer al cambiar el manifiesto. Los perfiles dinámicos
        // no están en esa lista: se conservan y su driver ya los evalúa de forma cerrada.
        let repair = self.conversations.get(&id).and_then(|state| {
            let saved = state.info.conversacion.preajuste_permisos.as_deref()?;
            if saved.starts_with("profile:") {
                return None;
            }
            let manifest = self.manifest_of(&id)?;
            let modes = manifest_modes(&manifest);
            if modes.iter().any(|entry| entry.id == saved) {
                return None;
            }
            let chosen = resolve_preset(&modes, ModoPermisos::Preguntar, None, false);
            Some((saved.to_owned(), manifest.nombre.clone(), chosen))
        });
        let mut parts = parts;
        if let Some((removed, provider, chosen)) = repair {
            let notice = format!(
                "El preajuste {removed} ya no existe en {provider}: la conversación pasa a {}.",
                chosen.etiqueta
            );
            let Some(state) = self.conversations.get_mut(&id) else {
                return;
            };
            state.info.conversacion.modo_permisos = chosen.modo;
            state.info.conversacion.preajuste_permisos = Some(chosen.id);
            let info = state.info.clone();
            self.save_conversation(&id);
            self.emit(CoreEvent::ConversationChanged { info });
            parts.push(Parte::Notice { texto: notice });
        }
        let agent_id = MensajeId(self.next_id("m"));
        let Some(state) = self.conversations.get_mut(&id) else {
            return;
        };
        // Una operación estructurada no se repite como prompt si choca con un límite (`PP-06`).
        state.retry = (self.fallback.is_some()
            && operation == af_providers::codex::CodexOperation::Prompt)
            .then(|| fallback::RetryTurn {
                prompt: text.clone(),
                attachments: attachments.clone(),
            });
        let parent = state.last_message.replace(agent_id.clone());
        let watched_roots = if state.info.conversacion.modo_permisos == ModoPermisos::SoloLectura {
            Vec::new()
        } else {
            state.info.conversacion.raices.clone()
        };
        let turn_key = agent_id.0.clone();
        let provider = state.info.conversacion.agente.clone();
        let model = state
            .info
            .conversacion
            .modelo
            .clone()
            .or_else(|| (provider == "claude").then(|| self.config.claude_model.clone())?);
        let agent = Mensaje {
            id: agent_id,
            parent_id: parent,
            autor: Autor::Agente {
                proveedor: provider.clone(),
                modelo: model.unwrap_or_default(),
            },
            partes: parts,
            creado_ms: now_ms(),
            uso: None,
        };
        self.save_message(&id, &agent);
        self.emit(CoreEvent::MessageChanged {
            conversation: id.clone(),
            message: agent.clone(),
        });
        self.set_turn(&id, TurnState::Running);
        self.turns.insert(
            id.clone(),
            LiveTurn {
                message: agent,
                driver: None,
                stdin: None,
                handle: None,
                wsl_distro: None,
                cancelling: false,
                text_open: false,
                dirty: false,
                stderr: String::new(),
                prompt: text,
                attachments,
                watches: Vec::new(),
                declared: Vec::new(),
                closing: false,
                context: (None, None),
                operation,
                native_skills,
            },
        );
        self.task_started(&id);
        self.anthill_turn_started(&id);
        // Localizar una CLI, sobre todo en WSL, puede tardar: no debe parar al actor.
        let located = Arc::clone(self.located.entry(provider.clone()).or_default());
        let donde = self.place_of(&provider);
        let registry = Arc::clone(&self.registry);
        let messages = self.messages.clone();
        let data_dir = self.config.data_dir.clone();
        tokio::spawn(async move {
            let watches = writers::watch_before(watched_roots, data_dir, turn_key).await;
            let result = match registry.get(&provider) {
                Some(manifest) => located
                    .get_or_try_init(|| af_providers::locate::locate(manifest, &donde))
                    .await
                    .cloned()
                    .map_err(|error| error.to_string()),
                None => Err(format!("El proveedor {provider} ya no está disponible.")),
            };
            let _ = messages
                .send(Message::TurnReady {
                    conversation: id,
                    executable: result,
                    watches,
                })
                .await;
        });
    }

    /// Con la CLI localizada, lanza el proceso del turno.
    async fn start_turn(
        &mut self,
        id: ConversacionId,
        executable: Result<Executable, String>,
        watches: Vec<writers::Watch>,
    ) {
        if let Some(turn) = self.turns.get_mut(&id) {
            turn.watches = watches;
        }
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
        // Lo más tarde posible: lo que se cargue es lo que hay en el disco ahora.
        self.refresh_config(&id);
        let Some(manifest) = self.manifest_of(&id) else {
            self.fail_turn(
                &id,
                ProviderErrorKind::Other,
                "la conversación no tiene un agente elegido".to_owned(),
            );
            return;
        };
        let is_claude = manifest.familia == Familia::ClaudeStreamJson;
        let Some(state) = self.conversations.get(&id) else {
            return;
        };
        let Some(root) = state.info.conversacion.raices.first() else {
            self.fail_turn(
                &id,
                ProviderErrorKind::Other,
                "la conversación no tiene ninguna carpeta".to_owned(),
            );
            return;
        };
        let cwd = root.ruta.clone();
        let repo_settings = matches!(
            root.estado_config,
            EstadoConfig::SinConfiguracion | EstadoConfig::Cargada
        );
        let repo_mcp = root.estado_config == EstadoConfig::Cargada
            && root.elementos_config.iter().any(|item| item == ".mcp.json");
        let visible = |path: &str| match executable.wsl() {
            Some(target) => target.linux_path(Path::new(path)).map_or_else(
                |_| path.to_owned(),
                |linux| linux.to_string_lossy().into_owned(),
            ),
            None => path.to_owned(),
        };
        let manifest_roots: Vec<context::ManifestRoot> = state
            .info
            .conversacion
            .raices
            .iter()
            .map(|root| context::ManifestRoot {
                id: root.id.0.clone(),
                path: visible(&root.ruta),
                access: root.acceso,
            })
            .collect();
        let add_dirs: Vec<String> = manifest_roots
            .iter()
            .skip(1)
            .map(|root| root.path.clone())
            .collect();
        let mode = state.info.conversacion.modo_permisos;
        let preset = state.info.conversacion.preajuste_permisos.clone();
        let session_agent = state.info.conversacion.agente_sesion.clone();
        let espacio = state.info.conversacion.espacio.clone();
        let resume = state.provider_session.clone();
        // Solo Claude las carga por su cuenta: a las demás les llegan siempre por el prompt.
        let selected = context::select(
            af_workspace::config::instructions(Path::new(&cwd)),
            repo_settings && is_claude,
        );
        // Quien orquesta solo delega con `delegate_task` y el coordinador de un hormiguero reparte con las
        // herramientas de Anthill: se les dice en cada turno y, donde la CLI lo permite, se les quitan sus
        // subagentes. En Directo y en un worker no cambia nada.
        let role = self.role_of(&id);
        let rule = match role {
            orchestration::Role::Orchestrator => Some(context::ORCHESTRATOR_RULE),
            orchestration::Role::AnthillCoordinator => {
                Some(crate::anthill::texts::COORDINATOR_RULE)
            }
            _ => None,
        };
        let no_subagents = matches!(
            role,
            orchestration::Role::Orchestrator | orchestration::Role::AnthillCoordinator
        );
        // Lo que pediste en Ajustes para orquestar va con las instrucciones: se repite si cambia.
        let note = self.orchestrator_note(&id);
        let mut printed = selected.clone();
        if let Some(note) = &note {
            printed.push(("orquestador", note.clone()));
        }
        let print = context::fingerprint(&printed);
        // En una sesión reanudada, Claude ya las recibió si no han cambiado.
        let send_instructions = resume.is_none() || self.instructions_sent.get(&id) != Some(&print);
        self.instructions_sent.insert(id.clone(), print);
        let (instructions, note) = if send_instructions {
            (selected, note)
        } else {
            (Vec::new(), None)
        };
        let model = state
            .info
            .conversacion
            .modelo
            .clone()
            .or_else(|| is_claude.then(|| self.config.claude_model.clone())?);
        // La lista de modelos puede haber cambiado desde que se eligió: lo que ya no ofrece no se pasa.
        let chosen_effort = state.info.conversacion.esfuerzo.clone();
        let effort = chosen_effort.clone().filter(|effort| {
            self.effort_levels(&manifest.id, model.as_deref())
                .contains(effort)
        });
        let budget = self
            .config
            .claude_max_budget_usd
            .clone()
            .filter(|_| is_claude);
        let (disallowed, denials, untranslated) = approvals::rules_for(
            manifest.familia,
            &self.grants,
            &id,
            &manifest.id,
            executable.wsl().is_some(),
            manifest.acp.config_env.is_some(),
        );
        let state_dir = self.state_dir_of(&manifest, &id);
        // En Solo lectura no va ninguno: un servidor MCP puede escribir fuera del control de la CLI.
        let user_servers = if mode == ModoPermisos::SoloLectura {
            Vec::new()
        } else {
            user_mcp::servers_for(&self.user_mcp, &espacio)
        };
        let (extra_mcp, left_out) = user_mcp::extras_for(&user_servers, manifest.familia);
        let bridge = match self.prepare_bridge(&id, &executable, &manifest, &state_dir, &extra_mcp)
        {
            Ok(bridge) => bridge,
            Err(message) => {
                self.fail_turn(&id, ProviderErrorKind::Other, message);
                return;
            }
        };
        if untranslated > 0 {
            self.push_part(
                &id,
                Parte::Notice {
                    texto: format!(
                        "{untranslated} regla(s) de rechazo no se pudieron pasar a {}: {}.",
                        manifest.nombre,
                        if manifest.tarjetas {
                            "solo se aplican cuando pregunta"
                        } else {
                            "no se aplican, porque no pregunta"
                        }
                    ),
                },
            );
        }
        if !left_out.is_empty() {
            let texto = if manifest.familia == Familia::HeadlessNdjson {
                format!(
                    "{} no recibe los servidores MCP de AgentForge.",
                    manifest.nombre
                )
            } else {
                format!(
                    "{} no recibe servidores MCP remotos: se omiten {}.",
                    manifest.nombre,
                    left_out.join(", ")
                )
            };
            self.push_part(&id, Parte::Notice { texto });
        }
        if let (Some(chosen), None) = (&chosen_effort, &effort) {
            self.push_part(
                &id,
                Parte::Notice {
                    texto: format!(
                        "Este modelo ya no ofrece el esfuerzo {chosen}: el turno usa el predeterminado."
                    ),
                },
            );
        }
        let (text, attachments, operation, native_skills) = self
            .turns
            .get_mut(&id)
            .map(|turn| {
                (
                    std::mem::take(&mut turn.prompt),
                    std::mem::take(&mut turn.attachments),
                    std::mem::take(&mut turn.operation),
                    std::mem::take(&mut turn.native_skills),
                )
            })
            .unwrap_or_default();
        if !is_claude && let Err(error) = std::fs::create_dir_all(&state_dir) {
            self.fail_turn(&id, ProviderErrorKind::Other, error.to_string());
            return;
        }
        let visible_cwd = visible(&cwd);
        let api_key = self.api_key(&manifest.id);
        // Los argumentos extra locales (PP-12) se vuelven a validar al lanzar: si lo guardado ya no vale,
        // el turno falla aquí con el motivo, en vez de lanzar una CLI con flags que no gobierna.
        let extra_args = match self.extra_args_for(&manifest, &espacio) {
            Ok(args) => args,
            Err(message) => {
                self.fail_turn(&id, ProviderErrorKind::Other, message);
                return;
            }
        };
        let plan = af_providers::plan_turn(TurnSpec {
            manifest: &manifest,
            mode,
            preset: preset.as_deref(),
            session_agent: session_agent.as_deref(),
            model: model.as_deref(),
            effort: effort.as_deref(),
            resume: resume.as_deref(),
            prompt: context::prompt(&manifest_roots, &instructions, rule, note.as_deref(), &text),
            attachments,
            cwd: &visible_cwd,
            add_dirs: &add_dirs,
            bridge: bridge.as_ref(),
            extra_mcp: &extra_mcp,
            disallowed: &disallowed,
            denials: &denials,
            no_subagents,
            max_budget_usd: budget.as_deref(),
            repo_settings,
            repo_mcp,
            operation,
            native_skills,
            state_dir: &state_dir,
            api_key: api_key.as_deref(),
            extra_args: &extra_args,
        });
        let plan = match plan {
            Ok(plan) => plan,
            Err(error) => {
                self.fail_turn(&id, ProviderErrorKind::Protocol, error.to_string());
                return;
            }
        };
        // La sesión de Claude no vive en el otro sitio: al cambiar de sitio, se lleva antes de que la CLI
        // la busque. Si no cambió, la que hay ya es la buena.
        if is_claude {
            let place = session_files::place_key(&executable);
            if self
                .session_place
                .get(&id)
                .is_none_or(|known| known != &place)
            {
                let synced = if let Some(session) = resume.as_deref() {
                    let distros = if executable.wsl().is_none() {
                        if self.providers.distros.is_empty() {
                            af_providers::wsl::distros().await
                        } else {
                            self.providers.distros.clone()
                        }
                    } else {
                        Vec::new()
                    };
                    session_files::sync_claude_session(&executable, &visible_cwd, session, &distros)
                        .await
                } else {
                    true
                };
                if synced {
                    self.session_place.insert(id.clone(), place);
                }
            }
        }
        let wsl_distro = executable.wsl().map(|target| target.distro().to_owned());
        let mut spec = ProcessSpec::new(executable, cwd).args(plan.args);
        spec.env = EnvSpec::allowlist(TargetOs::current())
            .plus(plan.env)
            .build();
        spec.stdin = StdinMode::Piped;
        let labels = Labels::new().with("conversation", id.0.clone());
        let mut handle = match self.supervisor.spawn(spec, labels).await {
            Ok(handle) => handle,
            Err(error) => {
                self.fail_turn(
                    &id,
                    ProviderErrorKind::Other,
                    format!("no se pudo lanzar {}: {error}", manifest.nombre),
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
        turn.stdin = stdin.map(stdin_writer);
        let mut driver = plan.driver;
        let actions = driver.start();
        turn.driver = Some(driver);
        self.apply_actions(&id, actions);
    }

    /// El error con lo que hay que hacer, con el nombre y el login de la CLI de esa conversación.
    fn advise(&self, id: &ConversacionId, kind: ProviderErrorKind, message: String) -> String {
        let manifest = self.manifest_of(id);
        let name = manifest
            .as_ref()
            .map_or("La CLI", |manifest| manifest.nombre.as_str());
        let login = manifest
            .as_ref()
            .and_then(|manifest| manifest.login.as_deref());
        let distro = self
            .turns
            .get(id)
            .and_then(|turn| turn.wsl_distro.as_deref());
        explain(kind, &message, name, login, distro)
    }

    /// Un fallo antes de que el proceso diga nada.
    fn fail_turn(&mut self, id: &ConversacionId, kind: ProviderErrorKind, message: String) {
        let message = self.advise(id, kind, message);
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
        let Some(driver) = self.turns.get_mut(id).and_then(|turn| turn.driver.as_mut()) else {
            return;
        };
        let actions = driver.on_line(line);
        self.apply_actions(id, actions);
    }

    fn on_protocol_answer(
        &mut self,
        id: &ConversacionId,
        key: &str,
        allow: bool,
        message: Option<&str>,
    ) {
        let Some(turn) = self.turns.get_mut(id) else {
            return;
        };
        // Cancelando, el proceso ya va a morir: no debe seguir por un rechazo.
        if turn.cancelling {
            return;
        }
        let Some(driver) = turn.driver.as_mut() else {
            return;
        };
        let actions = driver.answer(key, allow, message);
        self.apply_actions(id, actions);
    }

    /// Hace lo que pide el driver, en orden.
    fn apply_actions(&mut self, id: &ConversacionId, actions: Vec<Action>) {
        let mut events = Vec::new();
        for action in actions {
            if let Action::Event(event) = action {
                events.push(event);
                continue;
            }
            self.apply_events(id, std::mem::take(&mut events));
            match action {
                Action::Write(bytes) => self.write_stdin(id, StdinOp::Write(bytes)),
                Action::CloseStdin => self.write_stdin(id, StdinOp::Close),
                Action::Stop => {
                    if let Some(handle) = self.turns.get(id).and_then(|turn| turn.handle.as_ref()) {
                        handle.cancel(STOP_GRACE);
                    }
                }
                Action::Ask { key, tool, input } => self.ask_by_protocol(id, key, &tool, input),
                Action::Event(_) => {}
            }
        }
        self.apply_events(id, events);
    }

    fn write_stdin(&self, id: &ConversacionId, op: StdinOp) {
        if let Some(stdin) = self.turns.get(id).and_then(|turn| turn.stdin.as_ref()) {
            let _ = stdin.send(op);
        }
    }

    /// La CLI se queda esperando: la respuesta vuelve al actor cuando la haya.
    fn ask_by_protocol(&mut self, id: &ConversacionId, key: String, tool: &str, input: String) {
        let (reply, answered) = oneshot::channel();
        self.ask_permission(id, tool, input, reply);
        let messages = self.messages.clone();
        let conversation = id.clone();
        tokio::spawn(async move {
            let Ok(result) = answered.await else {
                return;
            };
            let (allow, message) = match result {
                CommandResult::ApprovalAnswer { allow, message } => (allow, message),
                _ => (false, None),
            };
            let _ = messages
                .send(Message::ProtocolAnswer {
                    conversation,
                    key,
                    allow,
                    message,
                })
                .await;
        });
    }

    fn apply_events(&mut self, id: &ConversacionId, events: Vec<AgentEvent>) {
        if events.is_empty() {
            return;
        }
        let Some(roots) = self
            .conversations
            .get(id)
            .map(|state| state.info.conversacion.raices.clone())
        else {
            return;
        };
        let Some(root) = roots.first().map(|root| root.id.clone()) else {
            return;
        };
        let Some(turn) = self.turns.get_mut(id) else {
            return;
        };
        let mut changes = Vec::new();
        let mut session = None;
        let mut session_path: Option<(String, String)> = None;
        let mut limits = None;
        let mut available_commands = None;
        for event in events {
            match &event {
                AgentEvent::SessionStarted {
                    session_id,
                    session_path: announced_path,
                } => {
                    session = Some(session_id.clone());
                    if let Some(path) = announced_path {
                        session_path = Some((session_id.clone(), path.clone()));
                    }
                }
                AgentEvent::Usage {
                    input_tokens,
                    output_tokens,
                    cost_micro_usd,
                    context_tokens,
                    context_window,
                } => {
                    tracing::info!(cost_micro_usd, "consumo del turno");
                    // Codex informa una vez por llamada al modelo: el turno suma todas.
                    let uso = turn.message.uso.get_or_insert_with(UsoTurno::default);
                    let add = |total: &mut Option<u64>, value: &Option<u64>| {
                        if let Some(value) = value {
                            *total = Some(total.unwrap_or(0) + value);
                        }
                    };
                    add(&mut uso.tokens_entrada, input_tokens);
                    add(&mut uso.tokens_salida, output_tokens);
                    add(&mut uso.coste_micro_usd, cost_micro_usd);
                    if context_tokens.is_some() {
                        turn.context.0 = *context_tokens;
                    }
                    if context_window.is_some() {
                        turn.context.1 = *context_window;
                    }
                }
                AgentEvent::Limits { limites } => limits = Some(limites.clone()),
                AgentEvent::AvailableCommands { commands } => {
                    available_commands = Some(commands.clone());
                }
                AgentEvent::Unrecognized { raw } => {
                    // Sin el contenido: puede llevar datos del usuario.
                    tracing::info!(bytes = raw.len(), "línea sin reconocer de la CLI");
                }
                _ => {}
            }
            if let AgentEvent::FileTouched { path } = &event {
                // Cada archivo a su raíz. Fuera de todas, queda con su ruta entera y sin atribuir.
                let (raiz, ruta) = results::attribute(&roots, path).map_or_else(
                    || (root.clone(), path.clone()),
                    |(owner, relative)| (owner.id.clone(), relative),
                );
                turn.declared.push(path.clone());
                turn.message.partes.push(Parte::FileChange { raiz, ruta });
                changes.push(Change::Message);
                continue;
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
        if let Some((thread_id, path)) = session_path {
            // thread.path de Codex (PP-08, precisión 1): queda guardada en memoria con la sesión.
            self.session_paths.insert(thread_id, PathBuf::from(path));
        }
        if let Some(session) = session
            && let Some(state) = self.conversations.get_mut(id)
        {
            state.provider_session = Some(session);
            self.save_conversation(id);
        }
        if let Some(limits) = limits
            && let Some(agent) = self
                .conversations
                .get(id)
                .map(|state| state.info.conversacion.agente.clone())
        {
            self.note_limits(&agent, limits);
        }
        if let Some(commands) = available_commands
            && let Some(agent) = self
                .conversations
                .get(id)
                .map(|state| state.info.conversacion.agente.clone())
        {
            self.note_commands(&agent, commands);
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
        let outcome = turn.driver.as_ref().and_then(Driver::outcome).cloned();
        let unattended_steers: Vec<String> = turn
            .driver
            .as_ref()
            .map_or_else(Vec::new, Driver::unattended_steers);
        let session_gone = turn.driver.as_ref().is_some_and(Driver::session_gone);
        let cancelling = turn.cancelling;
        let stderr = turn.stderr.trim().to_owned();
        let manifest = self.manifest_of(id);
        let agent = manifest.as_ref().map(|manifest| manifest.id.clone());
        let name = manifest
            .as_ref()
            .map_or_else(|| "La CLI".to_owned(), |manifest| manifest.nombre.clone());
        // Un *steer* que llegó tarde no se pierde: vuelve a la cola con su aviso (`PP-10`, precisión 2).
        if !unattended_steers.is_empty() {
            self.requeue_unattended_steers(id, &unattended_steers);
        }
        if session_gone && let Some(state) = self.conversations.get_mut(id) {
            state.provider_session = None;
            // Sin la sesión, su contexto ya no existe. Los totales se quedan.
            state.info.conversacion.uso.contexto_tokens = None;
            state.info.conversacion.uso.contexto_ventana = None;
        }
        match outcome {
            Some(Outcome::Success) if !cancelling => {
                if let Some(agent) = agent {
                    self.note_state(&agent, EstadoProveedor::Disponible, None);
                }
                self.close_turn(id, TurnState::Idle);
            }
            Some(Outcome::Failed { kind, message }) if !cancelling => {
                if kind == ProviderErrorKind::Auth
                    && let Some(agent) = agent
                {
                    self.note_state(&agent, EstadoProveedor::SinSesion, None);
                }
                let message = self.advise(id, kind, message);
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
                    state.info.conversacion.uso.contexto_tokens = None;
                    state.info.conversacion.uso.contexto_ventana = None;
                }
                let detail = if stderr.is_empty() {
                    format!("{name} terminó sin responder (código {code:?}).")
                } else {
                    format!("{name} terminó sin responder (código {code:?}): {stderr}")
                };
                let kind = classify_error(&stderr);
                if kind == ProviderErrorKind::Auth
                    && let Some(agent) = agent
                {
                    self.note_state(&agent, EstadoProveedor::SinSesion, None);
                }
                self.fail_turn(id, kind, detail);
            }
        }
    }

    fn cancel_turn(&mut self, id: &ConversacionId) -> CommandResult {
        // Detener gana siempre al bucle del objetivo.
        self.pause_goal_with(id, "Pausado al detener el turno.");
        self.drop_pending(id, "El usuario canceló el turno.");
        if self.cancel_queued(id) {
            return CommandResult::Done;
        }
        let Some(turn) = self.turns.get_mut(id) else {
            let waiting = self
                .conversations
                .get(id)
                .is_some_and(|state| state.info.turn == TurnState::WaitingDecision);
            if waiting {
                self.set_turn(id, TurnState::Cancelled);
                self.after_turn(id, &TurnState::Cancelled, None);
                return CommandResult::Done;
            }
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

    /// Las conversaciones con peticiones guardadas siguen esperando la decisión.
    fn restore_waiting(&mut self) {
        let waiting: Vec<ConversacionId> = self
            .approvals
            .values()
            .map(|entry| entry.info.conversation.clone())
            .collect();
        for id in waiting {
            if let Some(state) = self.conversations.get_mut(&id) {
                state.info.turn = TurnState::WaitingDecision;
            }
            self.save_conversation(&id);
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
                    proveedor: self
                        .conversations
                        .get(id)
                        .map_or_else(String::new, |state| state.info.conversacion.agente.clone()),
                    modelo: String::new(),
                },
                partes: vec![Parte::Notice {
                    texto: "Interrumpido al cerrarse el núcleo".to_owned(),
                }],
                creado_ms: now_ms(),
                uso: None,
            };
            self.save_message(id, &notice);
            if let Some(state) = self.conversations.get_mut(id) {
                state.last_message = Some(notice.id);
            }
        }
    }
}

/// Añade al error lo que el usuario debe hacer, sea cual sea el fallo (H10-05). El login nunca lo hace
/// la app: solo dice qué ejecutar.
fn explain(
    kind: ProviderErrorKind,
    message: &str,
    name: &str,
    login: Option<&str>,
    distro: Option<&str>,
) -> String {
    let advice = match kind {
        ProviderErrorKind::Auth => match (login, distro) {
            (Some(login), Some(distro)) => {
                format!("Inicia sesión en una terminal con: wsl -d {distro} bash -lic '{login}'")
            }
            (Some(login), None) => format!("Inicia sesión en una terminal con: {login}"),
            (None, _) => {
                format!("Inicia sesión en {name} desde una terminal y vuelve a enviar el mensaje.")
            }
        },
        ProviderErrorKind::RateLimit => format!(
            "Espera a que se reinicie el límite de uso de {name} (lo ves en Ajustes, en Proveedores) o elige otro agente."
        ),
        ProviderErrorKind::Overloaded => format!(
            "El servicio de {name} está saturado: vuelve a intentarlo en unos minutos o elige otro agente."
        ),
        ProviderErrorKind::Network => {
            "Comprueba tu conexión a internet y vuelve a intentarlo.".to_owned()
        }
        ProviderErrorKind::Protocol => format!(
            "AgentForge no entendió la respuesta de {name}; puede que su versión haya cambiado. Vuelve a intentarlo y, si se repite, actualiza {name} o elige otro agente."
        ),
        ProviderErrorKind::Other => format!(
            "Vuelve a intentarlo. Si se repite, abre la conversación en la terminal para ver qué dice {name}."
        ),
    };
    format!("{}. {advice}", message.trim_end().trim_end_matches('.'))
}

/// Escribe en el proceso en orden, sin que el actor tenga que esperar.
fn stdin_writer(stdin: StdinSender) -> mpsc::UnboundedSender<StdinOp> {
    let (sender, mut ops) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        while let Some(op) = ops.recv().await {
            match op {
                StdinOp::Write(bytes) => {
                    if stdin.write(bytes).await.is_err() {
                        return;
                    }
                }
                StdinOp::Close => {
                    stdin.close().await;
                    return;
                }
            }
        }
    });
    sender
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

pub(crate) fn internal(message: &str) -> CommandResult {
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

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

/// Dentro de la carpeta de datos, donde viven las carpetas de los chats.
pub(crate) const CHATS_DIR_NAME: &str = "chats";

/// La fecha en UTC, `AAAA-MM-DD`, de un instante en milisegundos desde 1970. Calendario gregoriano
/// proléptico, a partir del número de días (algoritmo `civil_from_days` de Howard Hinnant).
fn utc_date(ms: u64) -> String {
    let days = ms / 86_400_000;
    // Días desde el 1 de marzo del año 0: así el día bisiesto queda al final del año.
    let z = days + 719_468;
    let era = z / 146_097;
    let day_of_era = z % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_from_march = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    let month = if month_from_march < 10 {
        month_from_march + 3
    } else {
        month_from_march - 9
    };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// OC-23: la carpeta de cada chat lleva la fecha UTC del día en que se creó.
    #[test]
    fn utc_date_turns_milliseconds_into_a_day() {
        assert_eq!(utc_date(1_700_000_000_000), "2023-11-14");
        assert_eq!(utc_date(0), "1970-01-01");
        assert_eq!(utc_date(951_782_400_000), "2000-02-29");
        assert_eq!(utc_date(951_868_799_999), "2000-02-29");
        assert_eq!(utc_date(1_735_689_599_999), "2024-12-31");
        assert_eq!(utc_date(1_735_689_600_000), "2025-01-01");
    }

    /// H10-05: ningún fallo de un turno se queda sin decir qué hacer.
    #[test]
    fn every_turn_failure_says_what_to_do() {
        let kinds = [
            ProviderErrorKind::Auth,
            ProviderErrorKind::RateLimit,
            ProviderErrorKind::Overloaded,
            ProviderErrorKind::Network,
            ProviderErrorKind::Protocol,
            ProviderErrorKind::Other,
        ];
        for kind in kinds {
            // El `match` de `explain` es exhaustivo: un tipo nuevo no compila sin su consejo.
            let text = explain(kind, "falló.", "Claude", None, None);
            let (cause, advice) = text.split_once(". ").expect("causa y consejo");
            assert_eq!(cause, "falló", "{kind:?}: sin punto doble");
            assert!(advice.len() > 20, "{kind:?}: {advice}");
        }
        assert_eq!(
            explain(
                ProviderErrorKind::Auth,
                "sin sesión",
                "Codex",
                Some("codex login"),
                None
            ),
            "sin sesión. Inicia sesión en una terminal con: codex login"
        );
        assert!(
            explain(
                ProviderErrorKind::Auth,
                "x",
                "Claude",
                Some("claude"),
                Some("Ubuntu")
            )
            .ends_with("wsl -d Ubuntu bash -lic 'claude'")
        );
    }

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
            data_dir: dir.clone(),
            fake_agent: dir.join("no-existe.exe"),
            work_dir: dir.clone(),
            claude_model: None,
            claude_max_budget_usd: None,
            bridge: None,
            providers_dir: None,
            discover: false,
            shell: None,
            notices: None,
            schedule_tick: Duration::from_secs(30),
            anthill_tick: MONITOR_EVERY,
            local_offset_min: || 0,
            secretos: Secretos::solo_pruebas(),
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
