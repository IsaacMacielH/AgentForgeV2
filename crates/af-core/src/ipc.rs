//! Protocolo entre la ventana y el núcleo: JSON por líneas sobre un named pipe.
//!
//! El cliente manda [`ClientMessage`] y el núcleo responde con [`ServerMessage`]. Al conectar, el
//! primer mensaje debe ser [`Command::Hello`]. El estado llega por instantánea y eventos: cada evento
//! lleva un `seq` creciente, y el cliente descarta los que no superen el `seq` de su instantánea.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use ts_rs::TS;

use crate::agent::ProviderErrorKind;
use crate::model::{
    AccionProyecto, Alcance, Ambito, AmbitoSkill, AprobacionId, ArgumentosProveedor, CarrilPedido,
    ComandoProveedor, CommitGit, Concesion, ConcesionId, Conocimiento, ConocimientoId,
    Conversacion, ConversacionId, DetalleGitHub, DondeEjecutar, Efecto, Equipo, EquipoAnthill,
    Espacio, EspacioId, EstadoGit, EstadoProveedor, FormaTrabajo, GrupoId, GrupoParalelo,
    Hormiguero, HormigueroId, ItemGitHub, LimiteUso, Mensaje, MensajeEnCola, MensajeId,
    ModeloAuxiliar, ModeloInfo, ModeloReserva, ModoPermisos, OrigenComando, OrigenModelos,
    PostTablero, Preset, PresetId, ProgramadaId, RaizId, RamaGit, Recorrido, RepositorioGitHub,
    Rol, RolId, ServidorMcp, ServidorMcpId, SessionId, Skill, SkillCatalogItem, SkillDraft,
    StashGit, Sujeto, Tarea, TareaId, TareaProgramada, TextoGuardado, TextoGuardadoId, WorktreeGit,
};

/// Versión del protocolo. El núcleo rechaza a un cliente con otra.
pub const PROTOCOL_VERSION: u32 = 60;

/// Tamaño máximo de una línea del protocolo.
pub const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;

/// El nombre del pipe de un usuario, sin caracteres que no valgan en un pipe.
#[must_use]
pub fn default_pipe_name(user: &str) -> String {
    let user: String = user
        .chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    format!(r"\\.\pipe\agentforge-{user}")
}

/// Un mensaje del cliente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClientMessage {
    /// Se devuelve en la respuesta.
    #[ts(type = "number")]
    pub id: u64,
    /// La orden.
    pub command: Command,
}

/// Una operación estructurada sobre la sesión del proveedor activo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum AccionProveedor {
    /// Compactar el contexto de la sesión (`/compact`).
    Compact {
        /// Instrucciones opcionales de resumen.
        #[serde(default)]
        instructions: Option<String>,
    },
    /// Revisar cambios con el revisor nativo del proveedor (`/review`).
    Review {
        /// Rama, commit o instrucción opcional; vacío revisa cambios sin confirmar.
        #[serde(default)]
        target: Option<String>,
    },
    /// Revertir el último turno en el proveedor (`/undo` en Codex).
    UndoTurn,
}

/// Una orden al núcleo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum Command {
    /// Autenticación. Debe ser lo primero.
    Hello {
        /// Token de la instalación.
        token: String,
        /// Versión del protocolo del cliente.
        protocol_version: u32,
    },
    /// Pide la instantánea.
    GetSnapshot,
    /// Inicia una sesión de `fake-agent`. Los drivers reales llegan en H2.
    StartSession {
        /// Escenario.
        scenario: String,
    },
    /// Escribe una línea en la entrada de la sesión.
    SendInput {
        /// La sesión.
        session: SessionId,
        /// El texto.
        text: String,
    },
    /// Detiene una sesión.
    StopSession {
        /// La sesión.
        session: SessionId,
    },
    /// Crea una conversación en una carpeta.
    CreateConversation {
        /// Ruta de la carpeta.
        folder: String,
    },
    /// Crea un chat: una conversación sin proyecto, en una carpeta vacía propia dentro de los datos del
    /// núcleo.
    CreateChat,
    /// Envía un mensaje del usuario y empieza un turno.
    SendMessage {
        /// La conversación.
        conversation: ConversacionId,
        /// El texto.
        text: String,
        /// Rutas de los archivos adjuntos. El núcleo los lee al enviar: sus bytes no pasan por aquí.
        #[serde(default)]
        attachments: Vec<String>,
        /// De dónde salió la orden de «/» elegida, si la hubo (`PP-04`).
        #[serde(default)]
        command_source: Option<OrigenComando>,
    },
    /// Deja un mensaje en la cola de una conversación. Si no hay turno en curso, lo envía ya.
    QueueMessage {
        /// La conversación.
        conversation: ConversacionId,
        /// El texto.
        text: String,
        /// Rutas de los archivos adjuntos. Se leen al entregar, no al encolar.
        #[serde(default)]
        attachments: Vec<String>,
        /// De dónde salió la orden de «/» elegida, si la hubo (`PP-04`).
        #[serde(default)]
        command_source: Option<OrigenComando>,
    },
    /// Inyecta un mensaje de usuario en el turno que está corriendo ahora mismo (`PP-10`).
    SteerMessage {
        /// La conversación.
        conversation: ConversacionId,
        /// El texto que se inyecta.
        text: String,
    },
    /// Ejecuta una acción nativa del proveedor sobre la conversación (`compact`, `review`, `undo`).
    RunProviderAction {
        /// La conversación.
        conversation: ConversacionId,
        /// Qué acción ejecutar.
        action: AccionProveedor,
    },
    /// Quita un mensaje de la cola.
    RemoveQueued {
        /// La conversación.
        conversation: ConversacionId,
        /// El mensaje de la cola.
        id: String,
    },
    /// Entrega ya el primero de la cola. Sirve cuando el turno anterior falló o se canceló.
    DeliverQueued {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Cambia el título de una conversación.
    RenameConversation {
        /// La conversación.
        conversation: ConversacionId,
        /// El título nuevo. Sin espacios sobrantes y sin quedar vacío.
        title: String,
    },
    /// Pide otra vez al modelo auxiliar el título de una conversación, aunque se hubiera puesto a mano.
    RegenerateTitle {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Fija una conversación arriba de su grupo, o la suelta.
    SetPinned {
        /// La conversación.
        conversation: ConversacionId,
        /// Si queda fijada.
        pinned: bool,
    },
    /// Archiva una conversación, o la restaura. Los workers de un orquestador van con él.
    SetArchived {
        /// La conversación.
        conversation: ConversacionId,
        /// Si queda archivada.
        archived: bool,
    },
    /// Deja una conversación como sin ver.
    MarkUnseen {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Elimina una conversación con sus mensajes. Los workers de un orquestador van con él.
    DeleteConversation {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Cancela el turno en curso.
    CancelTurn {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Pide una página de mensajes, los más recientes antes de `before`.
    GetMessages {
        /// La conversación.
        conversation: ConversacionId,
        /// Sin valor, desde el final.
        before: Option<MensajeId>,
        /// Cuántos, como máximo.
        limit: u32,
    },
    /// Petición de permiso desde `af-mcp`. Se autentica con el token del turno, sin `Hello`.
    Approve {
        /// El token del turno.
        token: String,
        /// La herramienta.
        tool_name: String,
        /// Su entrada, en JSON.
        input: String,
        /// El identificador de la llamada.
        tool_use_id: Option<String>,
    },
    /// Una herramienta de orquestación desde `af-mcp`. Se autentica con el token del turno, sin `Hello`.
    Orchestrate {
        /// El token del turno.
        token: String,
        /// La herramienta.
        tool: String,
        /// Sus argumentos, en JSON.
        arguments: String,
    },
    /// Directo u Orquestar, con su equipo. Entre turnos. El equipo queda también como el de su espacio.
    SetWorkMode {
        /// La conversación.
        conversation: ConversacionId,
        /// La forma de trabajo.
        forma: FormaTrabajo,
        /// Quién puede trabajar.
        equipo: Equipo,
        /// En Anthill, los modelos que puede usar para los workers.
        #[serde(default)]
        anthill: EquipoAnthill,
    },
    /// Crea un rol, con el id vacío, o cambia uno que existe.
    SaveRole {
        /// El rol.
        rol: Rol,
    },
    /// Borra un rol.
    RemoveRole {
        /// El rol.
        rol: RolId,
    },
    /// Lo que se le dice a todo orquestador. Vacío: nada.
    SetOrchestratorInstructions {
        /// El texto.
        instrucciones: String,
    },
    /// Crea un comando o un snippet, con el id vacío, o cambia uno que existe.
    SaveSavedText {
        /// El comando o el snippet.
        texto: TextoGuardado,
    },
    /// Borra un comando o un snippet.
    RemoveSavedText {
        /// El texto guardado.
        id: TextoGuardadoId,
    },
    /// Crea un servidor MCP del usuario, con el id vacío, o cambia uno que existe.
    SaveMcpServer {
        /// El servidor.
        servidor: ServidorMcp,
    },
    /// Borra un servidor MCP del usuario.
    RemoveMcpServer {
        /// El servidor.
        id: ServidorMcpId,
    },
    /// Cancela una tarea delegada: si corre, se detiene, y si espera, no empieza.
    CancelTask {
        /// La tarea.
        task: TareaId,
    },
    /// La ventana responde a una petición del navegador.
    BrowserReply {
        /// El `id` de la petición.
        #[ts(type = "number")]
        id: u64,
        /// Lo que pasó.
        reply: BrowserReply,
    },
    /// Responde a peticiones de permiso, una o un lote.
    ResolveApproval {
        /// Las peticiones.
        approvals: Vec<AprobacionId>,
        /// La decisión.
        decision: ApprovalDecision,
    },
    /// Cambia el modo de permisos de una conversación.
    SetMode {
        /// La conversación.
        conversation: ConversacionId,
        /// El modo.
        mode: ModoPermisos,
        /// Acceso total exige confirmarlo por conversación.
        confirmed: bool,
        /// El preajuste nativo elegido. Sin valor, el canónico de la categoría.
        #[serde(default)]
        preset: Option<String>,
        /// El agente primario de sesión elegido en un proveedor ACP.
        #[serde(default)]
        session_agent: Option<String>,
    },
    /// Elige proveedor y modelo. Entre turnos.
    SetAgent {
        /// La conversación.
        conversation: ConversacionId,
        /// El identificador de su manifiesto.
        agent: String,
        /// El modelo. Sin valor, el predeterminado de la CLI.
        model: Option<String>,
        /// Su nivel de esfuerzo. Sin valor, el predeterminado de la CLI.
        #[serde(default)]
        effort: Option<String>,
    },
    /// Guarda un preset. Con un nombre que ya existe, lo sustituye.
    SavePreset {
        /// Su nombre.
        nombre: String,
        /// El proveedor.
        proveedor: String,
        /// El modelo.
        modelo: Option<String>,
    },
    /// Borra un preset.
    RemovePreset {
        /// El preset.
        preset: PresetId,
    },
    /// Marca o desmarca un modelo como favorito.
    SetFavorite {
        /// El proveedor.
        proveedor: String,
        /// El modelo.
        modelo: String,
        /// Si lo es.
        favorito: bool,
    },
    /// Vuelve a comprobar los proveedores.
    RefreshProviders,
    /// Guarda cifrada la clave de API de un proveedor que la pide, o la quita con `None`, y lo vuelve a
    /// comprobar. La clave nunca vuelve a la ventana.
    SetProviderKey {
        /// El identificador de su manifiesto.
        provider: String,
        /// La clave. Sin valor, se quita.
        #[ts(type = "string | null")]
        clave: Option<Secreto>,
    },
    /// Elige dónde se ejecuta una CLI, y la vuelve a comprobar.
    SetProviderPlace {
        /// El identificador de su manifiesto.
        provider: String,
        /// Dónde.
        donde: DondeEjecutar,
    },
    /// Descarta el aviso de novedades de una CLI actualizada (`PP-09`).
    DismissProviderNews {
        /// El identificador de su manifiesto.
        provider: String,
    },
    /// Guarda (o borra, si la lista va vacía) los argumentos extra locales de un proveedor, globales o de un proyecto (`PP-12`).
    SetProviderArgs {
        /// El identificador de su manifiesto.
        proveedor: String,
        /// El proyecto al que aplica. Sin valor, son los globales de ese proveedor.
        #[serde(default)]
        espacio: Option<EspacioId>,
        /// Tokens tal como van a `argv`, ya validados por el núcleo al guardar.
        argumentos: Vec<String>,
    },
    /// Abre una terminal normal en una carpeta del espacio.
    OpenTerminal {
        /// El espacio.
        espacio: EspacioId,
        /// La carpeta.
        cwd: String,
        /// Columnas.
        cols: u16,
        /// Filas.
        rows: u16,
    },
    /// Abre la TUI de una conversación (Q15).
    OpenTui {
        /// La conversación.
        conversation: ConversacionId,
        /// Columnas.
        cols: u16,
        /// Filas.
        rows: u16,
        /// Orden sugerida para dejar lista en la cabecera del panel (ej. `"/config"`), nunca ejecutada a ciegas.
        #[serde(default)]
        initial_command: Option<String>,
    },
    /// Escribe en una terminal.
    TerminalInput {
        /// La terminal.
        terminal: TerminalId,
        /// Lo escrito.
        data: String,
    },
    /// Cambia el tamaño de una terminal.
    ResizeTerminal {
        /// La terminal.
        terminal: TerminalId,
        /// Columnas.
        cols: u16,
        /// Filas.
        rows: u16,
    },
    /// Cierra una terminal, y mata lo que corra en ella.
    CloseTerminal {
        /// La terminal.
        terminal: TerminalId,
    },
    /// La salida guardada de una terminal.
    GetTerminalOutput {
        /// La terminal.
        terminal: TerminalId,
    },
    /// Guarda el diseño de paneles de un espacio.
    SetLayout {
        /// El espacio.
        espacio: EspacioId,
        /// El diseño, en JSON. Lo interpreta la interfaz.
        diseno: Option<String>,
    },
    /// Sustituye las acciones de un proyecto.
    SetProjectActions {
        /// El espacio.
        espacio: EspacioId,
        /// Las acciones, en orden. Las que llegan con `id` vacío reciben uno nuevo.
        acciones: Vec<AccionProyecto>,
    },
    /// Lanza una acción en una terminal. Si ya está en marcha, devuelve esa terminal.
    RunProjectAction {
        /// El espacio.
        espacio: EspacioId,
        /// El id de la acción.
        accion: String,
        /// La carpeta.
        cwd: String,
        /// Columnas.
        cols: u16,
        /// Filas.
        rows: u16,
    },
    /// Los puertos locales en escucha, marcando los de las carpetas de la conversación.
    ListDevServers {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// El diff del último turno de una raíz.
    GetDiff {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz.
        root: RaizId,
    },
    /// Lista una carpeta dentro de una raíz.
    ListDir {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz.
        root: RaizId,
        /// Relativa a la raíz.
        path: String,
    },
    /// Lee un archivo de texto dentro de una raíz.
    ReadFile {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz.
        root: RaizId,
        /// Relativa a la raíz.
        path: String,
    },
    /// Qué mira esta ventana. El núcleo pone `client`: lo que mande la ventana no cuenta.
    SetFocus {
        /// La conexión.
        #[serde(default)]
        #[ts(type = "number")]
        client: u64,
        /// La conversación seleccionada.
        conversation: Option<ConversacionId>,
        /// Si la ventana tiene el foco.
        focused: bool,
    },
    /// Una ventana se fue. Lo manda el núcleo al cerrarse su conexión.
    ClientGone {
        /// La conexión.
        #[ts(type = "number")]
        client: u64,
    },
    /// Marca una conversación como vista.
    MarkSeen {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Un enlace pide esta conversación.
    Reveal {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Cambia los avisos.
    SetNotices {
        /// Los avisos.
        avisos: Avisos,
    },
    /// Añade una concesión a mano.
    AddGrant {
        /// Efecto.
        efecto: Efecto,
        /// Sujeto.
        sujeto: Sujeto,
        /// Ámbito.
        ambito: Ambito,
    },
    /// Quita una concesión.
    RemoveGrant {
        /// La concesión.
        grant: ConcesionId,
    },
    /// Añade una carpeta a la conversación, desde un diálogo. Entre turnos.
    AddRoot {
        /// La conversación.
        conversation: ConversacionId,
        /// La carpeta.
        folder: String,
    },
    /// Quita una carpeta añadida. Entre turnos. La primera no se quita.
    RemoveRoot {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz.
        root: RaizId,
    },
    /// Responde al aviso de configuración del repositorio. Se recuerda para esa carpeta (Q23).
    SetRepoConfig {
        /// La conversación.
        conversation: ConversacionId,
        /// Si se carga.
        load: bool,
    },
    /// `git init` en una raíz sin Git (Q12).
    GitInit {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz.
        root: RaizId,
    },
    /// Sustituye por un worktree las raíces ocupadas de un turno en cola.
    UseWorktree {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Detiene todas las sesiones y el núcleo sigue activo.
    StopAll,
    /// Detiene todas las sesiones y apaga el núcleo.
    Shutdown,
    /// Guarda o borra la elección de qué hacer al cerrar la ventana.
    SetCloseBehavior {
        /// La elección. Sin valor, se vuelve a preguntar.
        behavior: Option<CloseBehavior>,
    },
    /// Elige con qué CLI y qué modelo se hacen los turnos auxiliares.
    SetAuxiliaryModel {
        /// La elección. Sin valor, no se lanza ningún turno auxiliar.
        auxiliar: Option<ModeloAuxiliar>,
    },
    /// Pide un turno auxiliar y devuelve solo su texto.
    AskAuxiliary {
        /// El encargo.
        prompt: String,
    },
    /// Busca un texto en los mensajes del usuario y en las respuestas de los agentes.
    SearchMessages {
        /// Lo que se busca, como frase literal.
        query: String,
        /// Cuántos resultados como mucho. Se acota entre 1 y 50.
        limit: u32,
    },
    /// Fija el objetivo de una conversación. Sustituye al que hubiera.
    SetGoal {
        /// La conversación.
        conversation: ConversacionId,
        /// El estado final que el agente debe alcanzar.
        texto: String,
        /// Tope de tokens (entrada más salida). Sin valor, no hay tope.
        #[ts(type = "number | null")]
        presupuesto_tokens: Option<u64>,
    },
    /// Pausa el objetivo y detiene el turno en curso.
    PauseGoal {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Reanuda un objetivo pausado, bloqueado o sin presupuesto.
    ResumeGoal {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Quita el objetivo.
    ClearGoal {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Lanza un mismo encargo a varios agentes, cada uno en su conversación: un carril.
    StartMultiRun {
        /// La conversación de origen: da el proyecto, las carpetas y el modo de permisos.
        conversation: ConversacionId,
        /// El encargo.
        text: String,
        /// Los carriles, en orden.
        carriles: Vec<CarrilPedido>,
        /// Si cada carril trabaja en su worktree.
        aislar: bool,
    },
    /// Conserva un carril: archiva los demás y disuelve el grupo.
    KeepLane {
        /// El grupo.
        grupo: GrupoId,
        /// La conversación del carril que se conserva.
        conversation: ConversacionId,
    },
    /// Descarta un multi-run: archiva todos sus carriles y disuelve el grupo.
    DiscardMultiRun {
        /// El grupo.
        grupo: GrupoId,
    },
    /// Lanza una conversación de fusión que combina lo mejor de cada carril de un multi-run.
    FuseMultiRun {
        /// El grupo cuyos carriles se fusionan.
        grupo: GrupoId,
        /// El agente que lidera la conversación de fusión.
        agente: String,
        /// El modelo elegido para el agente, o el predeterminado si es `None`.
        modelo: Option<String>,
    },
    /// Las notas, todos y planes de un proyecto.
    ListKnowledge {
        /// El proyecto.
        espacio: EspacioId,
    },
    /// Crea o cambia una entrada. Con `esperado_ms`, falla si la guardada tiene otra fecha de cambio.
    SaveKnowledge {
        /// La entrada. Con el id vacío, se crea.
        entrada: Conocimiento,
        /// El `actualizado_ms` que tenía la entrada cuando se leyó.
        #[serde(default)]
        #[ts(type = "number | null")]
        esperado_ms: Option<u64>,
    },
    /// Borra una entrada.
    RemoveKnowledge {
        /// La entrada.
        id: ConocimientoId,
    },
    /// Enciende o apaga las herramientas de las notas, todos y planes para los agentes.
    SetKnowledgeTool {
        /// Si los agentes las reciben.
        activa: bool,
    },
    /// Las ramas y los worktrees del repositorio de un proyecto.
    ListBranches {
        /// El proyecto.
        espacio: EspacioId,
    },
    /// Crea un worktree del proyecto y una conversación en él.
    CreateWorktree {
        /// El proyecto principal.
        espacio: EspacioId,
        /// La rama del worktree.
        rama: String,
        /// Si la rama se crea ahora; si no, ya existe.
        nueva: bool,
        /// Desde dónde sale la rama nueva. Sin valor, desde `HEAD`.
        base: Option<String>,
        /// Columnas de la terminal de preparación.
        cols: u16,
        /// Filas de la terminal de preparación.
        rows: u16,
    },
    /// Quita un worktree. Sin `forzar`, falla si tiene cambios sin confirmar.
    RemoveWorktree {
        /// El espacio del worktree.
        espacio: EspacioId,
        /// Si se quita aunque tenga cambios sin confirmar.
        forzar: bool,
    },
    /// Los comandos de preparación de un proyecto.
    SetWorktreeSetup {
        /// El proyecto principal.
        espacio: EspacioId,
        /// Los comandos, en orden.
        comandos: Vec<String>,
    },
    /// Cómo está un worktree respecto a su proyecto principal.
    WorktreeStatus {
        /// El espacio del worktree.
        espacio: EspacioId,
    },
    /// Trae los commits del worktree a la rama en la que está el proyecto principal.
    IntegrateWorktree {
        /// El espacio del worktree.
        espacio: EspacioId,
    },
    /// Elige con qué CLI y qué modelo se repite un turno que falló por límite de uso.
    SetFallbackModel {
        /// La elección. Sin valor, no se repite ningún turno.
        reserva: Option<ModeloReserva>,
    },
    /// Guarda o actualiza una tarea programada.
    SaveScheduledTask {
        /// La tarea.
        tarea: TareaProgramada,
    },
    /// Borra una tarea programada.
    RemoveScheduledTask {
        /// Su identificador.
        id: ProgramadaId,
    },
    /// Ejecuta una tarea programada ahora mismo.
    RunScheduledTask {
        /// Su identificador.
        id: ProgramadaId,
    },
    /// Una operación de Git sobre una carpeta de una conversación.
    Git {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz sobre la que se opera.
        root: RaizId,
        /// La operación.
        op: GitOp,
    },
    /// Pide al modelo auxiliar una sugerencia de mensaje de commit para lo preparado.
    SuggestCommitMessage {
        /// La conversación.
        conversation: ConversacionId,
        /// La raíz sobre la que se opera.
        root: RaizId,
    },
    /// Enciende o apaga el resumen y la sugerencia tras el turno.
    SetSessionAssist {
        /// Si la asistencia tras el turno está activa.
        activa: bool,
    },
    /// Marca una conversación como en curso, o como hecha.
    SetInWork {
        /// La conversación.
        conversation: ConversacionId,
        /// Si queda en curso (`true`) o hecha (`false`).
        en_curso: bool,
    },
    /// Crea una carpeta (con `id` vacío) o le cambia el nombre.
    SaveConversationFolder {
        /// El espacio del proyecto.
        espacio: EspacioId,
        /// El identificador de la carpeta, o vacío para crear una nueva.
        id: String,
        /// El nombre de la carpeta.
        nombre: String,
    },
    /// Borra una carpeta. Sus conversaciones vuelven al proyecto.
    RemoveConversationFolder {
        /// El espacio del proyecto.
        espacio: EspacioId,
        /// El identificador de la carpeta a borrar.
        id: String,
    },
    /// Mueve una conversación a una carpeta de su proyecto, o la saca (`None`).
    MoveConversation {
        /// La conversación.
        conversation: ConversacionId,
        /// La carpeta de destino, o `None` para sacarla a la raíz del proyecto.
        carpeta: Option<String>,
    },
    /// Abre una conversación que revisa los cambios del último turno de esta.
    StartReview {
        /// La conversación cuyos cambios se revisan.
        conversation: ConversacionId,
        /// Agente que hará la revisión.
        agente: String,
        /// Modelo para el revisor. Sin valor, el predeterminado de la CLI.
        modelo: Option<String>,
    },
    /// Le manda al agente de esta conversación lo que dijo su revisor.
    SendReviewBack {
        /// La conversación revisada.
        conversation: ConversacionId,
    },
    /// Olvida la revisión de esta conversación.
    DismissReview {
        /// La conversación cuya revisión se olvida.
        conversation: ConversacionId,
    },
    /// Bifurca una conversación a partir de un mensaje.
    ForkConversation {
        /// La conversación original.
        conversation: ConversacionId,
        /// El mensaje desde el que se bifurca, en la original.
        message: MensajeId,
        /// Agente que llevará la conversación bifurcada. Si no se indica, usa el de la original.
        agente: Option<String>,
        /// Modelo para el agente. Si no se indica, usa el de la original.
        modelo: Option<String>,
    },
    /// Genera el recorrido del diff del último turno de una raíz, con el modelo auxiliar.
    GenerateWalkthrough {
        /// La conversación cuyos cambios se recorren.
        conversation: ConversacionId,
        /// La raíz cuyos cambios se recorren.
        root: RaizId,
    },
    /// Devuelve el recorrido guardado de esa raíz, si lo hay.
    GetWalkthrough {
        /// La conversación cuyos cambios se recorren.
        conversation: ConversacionId,
        /// La raíz cuyos cambios se recorren.
        root: RaizId,
    },
    /// Las skills visibles: las globales y, con un espacio, también las suyas.
    ListSkills {
        /// El espacio del proyecto, si lo hay.
        espacio: Option<EspacioId>,
    },
    /// Las instrucciones de una skill.
    ReadSkill {
        /// El espacio del proyecto, si lo hay.
        espacio: Option<EspacioId>,
        /// El nombre de la skill.
        nombre: String,
        /// Global o de un proyecto.
        ambito: AmbitoSkill,
    },
    /// Crea o reemplaza una skill.
    SaveSkill {
        /// El espacio del proyecto, si lo hay.
        espacio: Option<EspacioId>,
        /// Los datos de la skill a guardar.
        skill: SkillDraft,
    },
    /// Borra una skill.
    DeleteSkill {
        /// El espacio del proyecto, si lo hay.
        espacio: Option<EspacioId>,
        /// El nombre de la skill.
        nombre: String,
        /// Global o de un proyecto.
        ambito: AmbitoSkill,
    },
    /// Clona un repositorio en una carpeta temporal y lista sus skills.
    PreviewSkillCatalog {
        /// La dirección del repositorio.
        url: String,
    },
    /// Copia a la biblioteca global las skills elegidas de un catálogo ya clonado.
    InstallSkills {
        /// La carpeta temporal dentro de skills-catalogo.
        carpeta: String,
        /// Los nombres de las skills a instalar.
        nombres: Vec<String>,
        /// Si se deben sobrescribir las que ya existan.
        sobrescribir: bool,
    },
    /// Lista los issues (`pulls: false`) o las pull requests (`pulls: true`) de un proyecto.
    ListGithub {
        /// El espacio del proyecto.
        espacio: EspacioId,
        /// Si busca pull requests en lugar de issues.
        pulls: bool,
    },
    /// Lee un issue o una pull request de un proyecto.
    ReadGithub {
        /// El espacio del proyecto.
        espacio: EspacioId,
        /// Si lee una pull request en lugar de un issue.
        pulls: bool,
        /// El número del issue o pull request.
        #[ts(type = "number")]
        numero: u64,
    },
    /// Trae la rama actual sin fusionar.
    PullGit {
        /// La conversación donde se pide.
        conversation: ConversacionId,
        /// La raíz sobre la que se opera.
        root: RaizId,
    },
    /// Publica la rama actual en origin.
    PushGit {
        /// La conversación donde se pide.
        conversation: ConversacionId,
        /// La raíz sobre la que se opera.
        root: RaizId,
    },
    /// Abre una pull request desde la rama publicada.
    CreatePullRequest {
        /// La conversación donde se pide.
        conversation: ConversacionId,
        /// La raíz sobre la que se opera.
        root: RaizId,
        /// El título de la pull request.
        titulo: String,
        /// El cuerpo de la pull request.
        cuerpo: String,
        /// La rama base de destino.
        base: String,
        /// Si se abre como borrador.
        borrador: bool,
    },
    /// Los mensajes del tablero posteriores a since, de más antiguo a más nuevo.
    GetBoard {
        /// El hormiguero.
        hormiguero: HormigueroId,
        /// Solo los mensajes posteriores a este `seq`. 0: desde el principio.
        #[ts(type = "number")]
        since: u64,
        /// Cuántos, como máximo.
        limit: u32,
    },
}

/// Qué se le pide a Git.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "op", rename_all = "snake_case")]
#[ts(export)]
pub enum GitOp {
    /// El estado del repositorio.
    Status,
    /// Las ramas.
    Branches,
    /// Prepara esos archivos.
    Stage {
        /// Las rutas relativas a preparar.
        rutas: Vec<String>,
    },
    /// Los quita de lo preparado.
    Unstage {
        /// Las rutas relativas a desmarcar.
        rutas: Vec<String>,
    },
    /// Confirma lo preparado.
    Commit {
        /// El mensaje del commit.
        mensaje: String,
    },
    /// El diff de un archivo.
    FileDiff {
        /// La ruta relativa del archivo.
        ruta: String,
        /// Si se pide el diff de lo preparado (`true`) o de los cambios de trabajo (`false`).
        preparado: bool,
    },
    /// El historial.
    Log {
        /// Cuántos commits traer como máximo.
        limite: u32,
        /// Cuántos commits saltarse.
        saltar: u32,
    },
    /// Cambia de rama.
    Switch {
        /// La rama a la que cambiar.
        rama: String,
    },
    /// Crea una rama y cambia a ella.
    CreateBranch {
        /// El nombre de la rama nueva.
        nombre: String,
    },
    /// Los stashes.
    Stashes,
    /// Guarda un stash.
    StashPush {
        /// El mensaje descriptivo del stash.
        mensaje: String,
    },
    /// Recupera un stash.
    StashPop {
        /// El índice del stash a recuperar.
        indice: u32,
    },
}

/// Un mensaje del núcleo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum ServerMessage {
    /// Respuesta a una orden.
    Response {
        /// El `id` de la orden.
        #[ts(type = "number")]
        id: u64,
        /// El resultado.
        result: CommandResult,
    },
    /// Un cambio de estado.
    Event {
        /// Número de secuencia. `Resync` lleva 0.
        #[ts(type = "number")]
        seq: u64,
        /// El evento.
        event: CoreEvent,
    },
}

/// Resultado de una orden.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
#[allow(clippy::large_enum_variant)]
pub enum CommandResult {
    /// Autenticado.
    Welcome {
        /// Proceso del núcleo.
        core_pid: u32,
        /// La versión del núcleo, para Ajustes.
        core_version: String,
    },
    /// La instantánea.
    Snapshot {
        /// La instantánea.
        snapshot: Snapshot,
    },
    /// Sesión iniciada.
    SessionStarted {
        /// La sesión.
        info: SessionInfo,
    },
    /// Conversación creada.
    Conversation {
        /// La conversación.
        info: ConversationInfo,
    },
    /// Una página de mensajes, del más antiguo al más reciente.
    Messages {
        /// Los mensajes.
        messages: Vec<Mensaje>,
        /// Si hay anteriores.
        has_more: bool,
    },
    /// Si había una ventana para mostrar la conversación.
    Revealed {
        /// Si la hay.
        handled: bool,
    },
    /// Una terminal.
    Terminal {
        /// La terminal.
        info: TerminalInfo,
    },
    /// La salida guardada de una terminal, en base64.
    TerminalOutput {
        /// Los bytes.
        data: String,
    },
    /// Un diff.
    Diff {
        /// El parche.
        texto: String,
        /// De dónde sale.
        origen: String,
        /// Si se recortó.
        recortado: bool,
    },
    /// Los puertos locales en escucha: primero los del proyecto, cada grupo por puerto.
    DevServers {
        /// Los servidores.
        servidores: Vec<ServidorLocal>,
    },
    /// El contenido de una carpeta.
    Entries {
        /// Las entradas: carpetas primero.
        entries: Vec<DirEntry>,
        /// Si hay más.
        recortado: bool,
    },
    /// El contenido de un archivo de texto.
    FileText {
        /// El texto.
        texto: String,
    },
    /// La respuesta a `Orchestrate`, para la CLI.
    ToolResult {
        /// El texto, casi siempre JSON.
        texto: String,
        /// Si la herramienta falló.
        error: bool,
        /// Una imagen JPEG en base64, si la hay.
        #[serde(default)]
        imagen: Option<String>,
    },
    /// La respuesta a `Approve`.
    ApprovalAnswer {
        /// Si se permite.
        allow: bool,
        /// Por qué no, para la CLI.
        message: Option<String>,
    },
    /// El texto de un turno auxiliar.
    AuxiliaryReply {
        /// Lo que respondió el modelo.
        texto: String,
    },
    /// Los mensajes que contienen lo buscado.
    MessageHits {
        /// Los resultados, del más relevante al menos.
        hits: Vec<MessageHit>,
    },
    /// El multi-run lanzado.
    MultiRun {
        /// El grupo, con sus carriles.
        grupo: GrupoParalelo,
    },
    /// Las notas, todos y planes de un proyecto.
    Knowledge {
        /// Las entradas: notas, todos y planes, en ese orden.
        entradas: Vec<Conocimiento>,
    },
    /// La entrada guardada.
    KnowledgeSaved {
        /// Como quedó guardada.
        entrada: Conocimiento,
    },
    /// Las ramas y los worktrees de un repositorio.
    Branches {
        /// Las ramas: locales primero y por nombre.
        ramas: Vec<RamaGit>,
        /// Los worktrees: el primero es el principal.
        worktrees: Vec<WorktreeGit>,
    },
    /// El estado de un worktree.
    WorktreeState {
        /// Su rama.
        rama: Option<String>,
        /// La rama en la que está el proyecto principal: ahí irían los commits.
        destino: Option<String>,
        /// Tiene cambios sin confirmar.
        sucio: bool,
        /// Los commits que lleva de ventaja sobre `destino`.
        commits: Vec<CommitGit>,
        /// Por qué no se puede integrar ahora, si no se puede.
        impedimento: Option<String>,
    },
    /// Hecho.
    Done,
    /// Lo que respondió Git.
    GitResult {
        /// El resultado de la operación.
        resultado: GitAnswer,
    },
    /// El recorrido de los cambios de una raíz, si existe.
    Walkthrough {
        /// El recorrido generado o guardado, si lo hay.
        recorrido: Option<Recorrido>,
    },
    /// Las skills visibles.
    Skills {
        /// Las skills globales y, con un espacio, también las de ese proyecto.
        skills: Vec<Skill>,
    },
    /// El texto con las instrucciones de la skill.
    SkillText {
        /// Las instrucciones guardadas en el SKILL.md.
        texto: String,
    },
    /// Las skills encontradas en un catálogo Git.
    SkillCatalog {
        /// La carpeta del clon dentro de skills-catalogo.
        carpeta: String,
        /// Las skills que se pueden instalar.
        skills: Vec<SkillCatalogItem>,
    },
    /// La lista de GitHub de un proyecto.
    GithubList {
        /// El repositorio, si se pudo leer.
        repositorio: Option<RepositorioGitHub>,
        /// Los issues o las pull requests.
        items: Vec<ItemGitHub>,
    },
    /// Un issue o una pull request con su cuerpo.
    GithubDetail {
        /// El detalle.
        detalle: DetalleGitHub,
    },
    /// Una pull request creada.
    PullRequest {
        /// La dirección web de la pull request.
        url: String,
    },
    /// Los mensajes de un tablero y su cabeza.
    Board {
        /// Los mensajes, de más antiguo a más nuevo.
        posts: Vec<PostTablero>,
        /// El `seq` del último mensaje del tablero.
        #[ts(type = "number")]
        cabeza: u64,
    },
    /// Falló.
    Error {
        /// Tipo de error.
        code: ErrorCode,
        /// Descripción para mostrar.
        message: String,
    },
}

/// La respuesta a una `GitOp`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum GitAnswer {
    /// El estado del repositorio.
    Status {
        /// El estado.
        estado: EstadoGit,
    },
    /// Las ramas.
    Branches {
        /// Las ramas.
        ramas: Vec<RamaGit>,
    },
    /// Hash del commit creado.
    Committed {
        /// El hash.
        hash: String,
    },
    /// El diff de un archivo.
    FileDiff {
        /// El texto del parche.
        texto: String,
        /// Si se recortó al llegar al tope de 1 MB.
        recortado: bool,
    },
    /// El historial.
    Log {
        /// Los commits.
        commits: Vec<CommitGit>,
    },
    /// Los stashes.
    Stashes {
        /// Los stashes.
        stashes: Vec<StashGit>,
    },
    /// Hecho, sin nada que devolver.
    Done,
}

/// Tipos de error del protocolo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ErrorCode {
    /// Falta `Hello`, o el token no vale.
    Unauthorized,
    /// La versión del protocolo no coincide.
    VersionMismatch,
    /// La línea no se pudo leer.
    BadRequest,
    /// La sesión no existe.
    NotFound,
    /// La sesión ya terminó.
    NotRunning,
    /// No se pudo lanzar el proceso.
    SpawnFailed,
    /// Ya hay un turno en curso en esa conversación.
    TurnInProgress,
    /// La carpeta no existe o no se puede usar.
    InvalidFolder,
    /// No se encontró la CLI.
    ProviderMissing,
    /// Fallo interno del núcleo.
    Internal,
}

/// Qué hacer con las sesiones al cerrar la ventana (Q9).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseBehavior {
    /// El núcleo sigue en segundo plano.
    KeepRunning,
    /// Se detiene todo.
    StopAll,
}

/// El estado completo que necesita un cliente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Snapshot {
    /// Último `seq` incluido.
    #[ts(type = "number")]
    pub seq: u64,
    /// Sesiones, de la más reciente a la más antigua.
    pub sessions: Vec<SessionSnapshot>,
    /// Espacios.
    pub espacios: Vec<Espacio>,
    /// Conversaciones, sin sus mensajes, de la más reciente a la más antigua.
    pub conversations: Vec<ConversationInfo>,
    /// Concesiones guardadas.
    pub grants: Vec<Concesion>,
    /// Peticiones de permiso sin responder.
    pub approvals: Vec<PendingApproval>,
    /// Elección guardada al cerrar la ventana.
    pub close_behavior: Option<CloseBehavior>,
    /// Los proveedores.
    pub providers: Vec<ProviderInfo>,
    /// Los presets.
    pub presets: Vec<Preset>,
    /// Los roles de worker.
    pub roles: Vec<Rol>,
    /// Lo que se le dice a todo orquestador.
    pub instrucciones_orquestador: String,
    /// Los comandos y los snippets.
    pub textos: Vec<TextoGuardado>,
    /// Los modelos favoritos, como `proveedor/modelo`.
    pub favorites: Vec<String>,
    /// Las terminales abiertas.
    pub terminals: Vec<TerminalInfo>,
    /// Cómo se quieren los avisos.
    pub avisos: Avisos,
    /// Las tareas delegadas, de la más antigua a la más reciente.
    pub tareas: Vec<Tarea>,
    /// Las distros de WSL que hay, para elegir dónde se ejecuta una CLI.
    pub distros_wsl: Vec<String>,
    /// Con qué se hacen los turnos auxiliares. Sin valor, no se lanza ninguno.
    pub auxiliar: Option<ModeloAuxiliar>,
    /// Los multi-runs vivos.
    pub grupos: Vec<GrupoParalelo>,
    /// Si los agentes reciben las herramientas de las notas, todos y planes del proyecto.
    pub herramienta_conocimiento: bool,
    /// Los servidores MCP del usuario, globales y de proyecto.
    pub servidores_mcp: Vec<ServidorMcp>,
    /// A qué pasar cuando una CLI llega a su límite de uso. Sin valor, el turno falla.
    pub reserva: Option<ModeloReserva>,
    /// Las tareas programadas.
    pub programadas: Vec<TareaProgramada>,
    /// Si el resumen y la sugerencia tras el turno están activos.
    pub asistencia: bool,
    /// Los hormigueros vivos.
    pub hormigueros: Vec<Hormiguero>,
    /// Los argumentos extra locales por proveedor, globales y de proyecto (`PP-12`).
    #[serde(default)]
    pub argumentos_proveedor: Vec<ArgumentosProveedor>,
}

fn si() -> bool {
    true
}

/// Cómo se quieren los avisos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Avisos {
    /// De escritorio, con la ventana sin foco.
    pub escritorio: bool,
    /// Con sonido.
    pub sonido: bool,
    /// Avisar cuando un turno termina bien.
    #[serde(default = "si")]
    pub al_terminar: bool,
    /// Avisar cuando un turno falla.
    #[serde(default = "si")]
    pub al_fallar: bool,
    /// Avisar cuando hace falta un permiso.
    #[serde(default = "si")]
    pub al_pedir_permiso: bool,
}

impl Default for Avisos {
    fn default() -> Self {
        Self {
            escritorio: true,
            sonido: false,
            al_terminar: true,
            al_fallar: true,
            al_pedir_permiso: true,
        }
    }
}

/// Un aviso de escritorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Aviso {
    /// La conversación a la que lleva.
    pub conversation: ConversacionId,
    /// Su título.
    pub titulo: String,
    /// Qué pasa.
    pub cuerpo: String,
    /// Si suena.
    pub sonido: bool,
}

/// Identificador de una terminal.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TerminalId(pub String);

/// Qué corre en una terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum TerminalKind {
    /// Un intérprete de comandos.
    Shell,
    /// La TUI de una conversación.
    Tui {
        /// La conversación.
        conversation: ConversacionId,
        /// La CLI.
        provider: String,
        /// Si reanudó su sesión.
        resumed: bool,
    },
}

/// Cómo está una terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "estado", rename_all = "snake_case")]
#[ts(export)]
pub enum TerminalState {
    /// Corriendo.
    Running,
    /// Terminó.
    Exited {
        /// Su código de salida.
        code: Option<i32>,
    },
}

/// Una terminal, para mostrarla.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TerminalInfo {
    /// Identificador.
    pub id: TerminalId,
    /// Su espacio.
    pub espacio: EspacioId,
    /// Título.
    pub titulo: String,
    /// Qué corre en ella.
    pub kind: TerminalKind,
    /// Cómo está.
    pub state: TerminalState,
    /// Lo que hay que saber al abrirla.
    pub aviso: Option<String>,
    /// El id de la acción del proyecto que corre en ella, si es una.
    #[serde(default)]
    pub accion: Option<String>,
    /// La orden preparada para escribir en esta TUI a petición del usuario, sin ejecutar (PP-08).
    #[serde(default)]
    pub orden_sugerida: Option<String>,
}

/// Una entrada de una carpeta.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DirEntry {
    /// Su nombre.
    pub nombre: String,
    /// Si es una carpeta.
    pub carpeta: bool,
    /// Su tamaño.
    #[ts(type = "number")]
    pub bytes: u64,
}

/// Un mensaje que contiene lo buscado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MessageHit {
    /// La conversación.
    pub conversation: ConversacionId,
    /// El mensaje.
    pub message: MensajeId,
    /// Si lo escribió el usuario.
    pub del_usuario: bool,
    /// Un trozo del texto alrededor de la coincidencia.
    pub fragmento: String,
}

/// Un puerto local en escucha.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServidorLocal {
    /// El puerto.
    pub puerto: u16,
    /// El proceso que escucha.
    pub pid: u32,
    /// El nombre de su ejecutable.
    pub proceso: String,
    /// Su carpeta de trabajo, si se pudo leer.
    pub carpeta: Option<String>,
    /// Si esa carpeta está dentro de una carpeta de la conversación.
    pub del_proyecto: bool,
}

/// Un agente primario de sesión que anuncia un proveedor ACP (por ejemplo `build` o `plan` en OpenCode).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AgenteSesionInfo {
    /// Identificador que recibe el protocolo (`"build"`, `"plan"`, `"revisor"`).
    pub id: String,
    /// Nombre visible (`"Build"`, `"Plan"`).
    pub nombre: String,
    /// Descripción corta anunciada por la CLI.
    #[serde(default)]
    pub descripcion: String,
}

/// Un modo de permisos en una CLI: lo que hace de verdad.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModoInfo {
    /// Identificador estable del preajuste dentro del proveedor (`"manual"`, `"approve_for_me"`).
    #[serde(default)]
    pub id: String,
    /// Etiqueta nativa visible en el selector (`"Manual"`, `"Approve for me"`).
    #[serde(default)]
    pub etiqueta: String,
    /// El modo.
    pub modo: ModoPermisos,
    /// Qué lo implementa, en pocas palabras.
    pub cobertura: String,
    /// Lo que hace, en una frase.
    pub descripcion: String,
    /// Si la CLI lo hace cumplir.
    pub barrera: bool,
    /// Si elegirlo exige confirmación por conversación y prohíbe guardarlo como predeterminado.
    #[serde(default)]
    pub pide_confirmacion: bool,
}

/// Un texto secreto, como una clave de API. `Debug` no lo muestra: no llega a ningún registro.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secreto(pub String);

impl std::fmt::Debug for Secreto {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secreto(«oculto»)")
    }
}

/// La clave de API de un proveedor que la pide. La clave no viaja: solo si hay una guardada.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClaveApi {
    /// Qué es y dónde se consigue.
    pub ayuda: String,
    /// Si hay una guardada.
    pub guardada: bool,
}

/// Lo nuevo detectado al actualizarse la CLI de un proveedor (excluido `agy` por Q11).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NovedadProveedor {
    /// Versión anterior conocida (`"2.1.320"`).
    pub version_anterior: String,
    /// Versión nueva detectada (`"2.1.323"`).
    pub version_nueva: String,
    /// Nombres de comandos `/` integrados nuevos.
    pub comandos_nuevos: Vec<String>,
    /// Identificadores o etiquetas de modos/agentes nuevos.
    pub modos_nuevos: Vec<String>,
}

/// Un proveedor, para mostrarlo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProviderInfo {
    /// Identificador.
    pub id: String,
    /// Nombre.
    pub nombre: String,
    /// La letra de su icono.
    pub letra: String,
    /// El color de su icono.
    pub color: String,
    /// Si se puede usar.
    pub estado: EstadoProveedor,
    /// Lo que no dice el estado.
    pub detalle: Option<String>,
    /// El comando para iniciar sesión.
    pub login: Option<String>,
    /// Un aviso que se muestra siempre.
    pub aviso: Option<String>,
    /// Si puede preguntar antes de actuar.
    pub tarjetas: bool,
    /// Si informa de sus límites de uso.
    pub informa_limites: bool,
    /// Sus modelos.
    pub modelos: Vec<ModeloInfo>,
    /// Los niveles de esfuerzo del modelo predeterminado, el que se usa sin elegir modelo.
    pub esfuerzos_predeterminado: Vec<String>,
    /// De dónde salió esa lista.
    pub origen_modelos: OrigenModelos,
    /// Sus modos.
    pub modos: Vec<ModoInfo>,
    /// Sus agentes primarios de sesión, si el protocolo los anuncia.
    #[serde(default)]
    pub agentes_sesion: Vec<AgenteSesionInfo>,
    /// Sus límites de uso, si los hay.
    pub limites: Vec<LimiteUso>,
    /// Cuándo se leyeron, en milisegundos desde 1970.
    #[ts(type = "number | null")]
    pub limites_ms: Option<u64>,
    /// Dónde eligió el usuario que se ejecute.
    pub donde: DondeEjecutar,
    /// Dónde se encontró, como «Windows» o «WSL · Ubuntu». Sin valor, aún sin localizar.
    pub ejecuta_en: Option<String>,
    /// Si se puede ejecutar en WSL.
    pub admite_wsl: bool,
    /// Si admite inyectar un mensaje en el turno en curso, en caliente (`PP-10`).
    #[serde(default)]
    pub admite_steer: bool,
    /// Su clave de API, si es un proveedor de API (H10-24).
    #[serde(default)]
    pub clave: Option<ClaveApi>,
    /// La versión que la CLI dice ser, si la dijo sin gastar tokens (`PP-04`).
    #[serde(default)]
    pub version_cli: Option<String>,
    /// Los comandos y skills globales anunciados por la CLI, guardados en caché.
    #[serde(default)]
    pub comandos: Vec<ComandoProveedor>,
    /// Lo nuevo que trajo la última actualización de la CLI, hasta descartarlo (`PP-09`).
    #[serde(default)]
    pub novedad: Option<NovedadProveedor>,
}

/// Una conversación y el estado de su turno.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConversationInfo {
    /// La conversación.
    pub conversacion: Conversacion,
    /// Su turno.
    pub turn: TurnState,
    /// Última actividad, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub updated_at_ms: u64,
    /// La cola de esta conversación, en orden de entrega.
    #[serde(default)]
    pub en_cola: Vec<MensajeEnCola>,
    /// Los comandos/skills de la primera raíz, solo si su configuración está aceptada (`Q23`, `PP-04`).
    /// Se calcula en memoria: no se guarda dentro de la fila de `espacios`.
    #[serde(default)]
    pub comandos_proyecto: Vec<ComandoProveedor>,
}

/// La decisión sobre una petición de permiso.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ApprovalDecision {
    /// Se permite. Con `remember`, se crea una concesión.
    Allow {
        /// Conversación o siempre. Sin valor, solo esta vez.
        remember: Option<Alcance>,
    },
    /// Se rechaza.
    Deny {
        /// Lo que el usuario quiere que haga en su lugar, si la CLI lo admite.
        message: Option<String>,
    },
}

/// Una petición de permiso sin responder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PendingApproval {
    /// Identificador.
    pub id: AprobacionId,
    /// La conversación.
    pub conversation: ConversacionId,
    /// La herramienta.
    pub tool: String,
    /// Una frase con la acción.
    pub summary: String,
    /// Por qué se pregunta.
    pub reason: String,
    /// Lo que se va a hacer: comando, ruta o entrada.
    pub preview: ApprovalPreview,
    /// Qué se recordaría al elegir «recordar». Sin valor, no se puede.
    pub remember_subject: Option<String>,
    /// Por qué no se puede recordar.
    pub remember_blocked: Option<String>,
    /// La CLI ya no espera: responder reanuda la conversación.
    pub durable: bool,
    /// Creación, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub created_at_ms: u64,
}

/// Previsualización tipada de una petición.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ApprovalPreview {
    /// Un comando.
    Command {
        /// El comando.
        command: String,
    },
    /// Una ruta, con el contenido nuevo si se conoce.
    File {
        /// La ruta.
        path: String,
        /// Lo que se escribe.
        content: Option<String>,
    },
    /// La entrada en bruto.
    Raw {
        /// JSON.
        input: String,
    },
}

/// Estado del turno de una conversación.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(export)]
pub enum TurnState {
    /// Sin turno en curso, y el último fue bien.
    Idle,
    /// Hay un turno en curso.
    Running,
    /// El turno espera a que se libere una carpeta.
    Queued {
        /// Por qué espera.
        reason: String,
        /// Si se puede seguir en un worktree.
        can_use_worktree: bool,
    },
    /// El último turno falló.
    Failed {
        /// Tipo de fallo.
        kind: ProviderErrorKind,
        /// Descripción para mostrar.
        message: String,
    },
    /// El último turno se canceló.
    Cancelled,
    /// El núcleo se cerró durante el último turno.
    Interrupted,
    /// La CLI ya no espera y hay una petición sin responder. Responder reanuda la conversación.
    WaitingDecision,
}

impl TurnState {
    /// Si hay un turno en curso.
    #[must_use]
    pub const fn is_running(&self) -> bool {
        matches!(self, Self::Running)
    }

    /// Si no se puede empezar otro turno: hay uno en curso o en cola.
    #[must_use]
    pub const fn is_busy(&self) -> bool {
        matches!(self, Self::Running | Self::Queued { .. })
    }
}

/// Una sesión y sus últimas líneas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionSnapshot {
    /// La sesión.
    pub info: SessionInfo,
    /// Sus últimas líneas, de la más antigua a la más reciente.
    pub lines: Vec<OutputLine>,
}

/// Una sesión.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionInfo {
    /// Identificador.
    pub id: SessionId,
    /// Escenario de `fake-agent`.
    pub scenario: String,
    /// Estado.
    pub state: SessionState,
    /// Proceso, mientras está activa.
    pub pid: Option<u32>,
    /// Inicio, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub started_at_ms: u64,
    /// Fin, en milisegundos desde 1970.
    #[ts(type = "number | null")]
    pub ended_at_ms: Option<u64>,
}

/// Estado de una sesión.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(export)]
pub enum SessionState {
    /// Activa.
    Running,
    /// Terminó sola, con código 0.
    Finished,
    /// Terminó sola, con otro código o sin él.
    Failed {
        /// El código de salida.
        exit_code: Option<i32>,
    },
    /// La detuvo el usuario.
    Stopped,
    /// El núcleo murió mientras estaba activa.
    Interrupted,
}

impl SessionState {
    /// Si sigue activa.
    #[must_use]
    pub const fn is_running(self) -> bool {
        matches!(self, Self::Running)
    }
}

/// De qué flujo salió una línea.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OutputStream {
    /// Salida estándar.
    Stdout,
    /// Salida de errores.
    Stderr,
}

/// Una línea de salida de una sesión.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OutputLine {
    /// El `seq` del evento que la trajo.
    #[ts(type = "number")]
    pub seq: u64,
    /// Flujo.
    pub stream: OutputStream,
    /// Texto.
    pub text: String,
}

/// Un cambio de estado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
#[allow(clippy::large_enum_variant)]
pub enum CoreEvent {
    /// Un enlace pide mostrar esta conversación.
    RevealRequested {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Cambiaron los avisos.
    NoticesChanged {
        /// Los avisos.
        avisos: Avisos,
    },
    /// Salió algo por una terminal, en base64.
    TerminalOutput {
        /// La terminal.
        terminal: TerminalId,
        /// Los bytes.
        data: String,
    },
    /// Se abrió una terminal o cambió de estado.
    TerminalChanged {
        /// La terminal.
        info: TerminalInfo,
    },
    /// Se cerró una terminal.
    TerminalRemoved {
        /// La terminal.
        id: TerminalId,
    },
    /// Cambió lo que se sabe de los proveedores.
    ProvidersChanged {
        /// Todos.
        providers: Vec<ProviderInfo>,
        /// Las distros de WSL que hay.
        distros_wsl: Vec<String>,
    },
    /// Cambiaron los argumentos extra locales de los proveedores (`PP-12`).
    ProviderArgsChanged {
        /// Todos, globales y de proyecto.
        argumentos: Vec<ArgumentosProveedor>,
    },
    /// Cambiaron los presets o los favoritos.
    ChoicesChanged {
        /// Los presets.
        presets: Vec<Preset>,
        /// Los favoritos.
        favorites: Vec<String>,
    },
    /// Cambiaron los roles o las instrucciones del orquestador.
    RolesChanged {
        /// Los roles.
        roles: Vec<Rol>,
        /// Lo que se le dice a todo orquestador.
        instrucciones_orquestador: String,
    },
    /// Cambiaron los comandos o los snippets.
    SavedTextsChanged {
        /// Todos, globales y de proyecto.
        textos: Vec<TextoGuardado>,
    },
    /// Cambiaron los servidores MCP del usuario.
    McpServersChanged {
        /// Todos, globales y de proyecto.
        servidores: Vec<ServidorMcp>,
    },
    /// Una sesión nueva, o una que cambió de estado.
    SessionChanged {
        /// La sesión.
        info: SessionInfo,
    },
    /// Una línea de salida.
    SessionOutput {
        /// La sesión.
        session: SessionId,
        /// La línea.
        line: OutputLine,
    },
    /// Un espacio nuevo o cambiado.
    EspacioChanged {
        /// El espacio.
        espacio: Espacio,
    },
    /// Una conversación nueva o cambiada.
    ConversationChanged {
        /// La conversación.
        info: ConversationInfo,
    },
    /// Se eliminó una conversación, con sus mensajes y tareas.
    ConversationRemoved {
        /// La conversación.
        conversation: ConversacionId,
    },
    /// Un mensaje nuevo o cambiado, entero.
    MessageChanged {
        /// La conversación.
        conversation: ConversacionId,
        /// El mensaje.
        message: Mensaje,
    },
    /// Texto que se añade a una parte de un mensaje.
    PartDelta {
        /// La conversación.
        conversation: ConversacionId,
        /// El mensaje.
        message: MensajeId,
        /// El índice de la parte.
        part: u32,
        /// El texto.
        text: String,
    },
    /// Una petición de permiso nueva, o que pasó a duradera.
    ApprovalChanged {
        /// La petición.
        approval: PendingApproval,
    },
    /// Una petición ya resuelta.
    ApprovalResolved {
        /// La petición.
        id: AprobacionId,
    },
    /// Un agente pide algo al navegador. Responde la ventana, con `BrowserReply`.
    BrowserRequest {
        /// Para la respuesta.
        #[ts(type = "number")]
        id: u64,
        /// Qué hacer.
        action: BrowserAction,
    },
    /// Una tarea nueva o cambiada.
    TaskChanged {
        /// La tarea.
        tarea: Tarea,
    },
    /// Cambiaron las concesiones.
    GrantsChanged {
        /// Todas.
        grants: Vec<Concesion>,
    },
    /// Cambió la elección al cerrar.
    CloseBehaviorChanged {
        /// La elección.
        behavior: Option<CloseBehavior>,
    },
    /// Cambió el modelo auxiliar.
    AuxiliaryChanged {
        /// La elección.
        auxiliar: Option<ModeloAuxiliar>,
    },
    /// Cambiaron los multi-runs.
    MultiRunsChanged {
        /// Todos.
        grupos: Vec<GrupoParalelo>,
    },
    /// Cambiaron las notas, todos o planes de un proyecto: quien los necesite vuelve a pedirlos.
    KnowledgeChanged {
        /// El proyecto.
        espacio: EspacioId,
    },
    /// Se encendieron o apagaron las herramientas de las notas para los agentes.
    KnowledgeToolChanged {
        /// Si los agentes las reciben.
        activa: bool,
    },
    /// Cambió el modelo de reserva.
    FallbackChanged {
        /// La elección. Sin valor, no se repite ningún turno.
        reserva: Option<ModeloReserva>,
    },
    /// Cambiaron las tareas programadas.
    ScheduledTasksChanged {
        /// Todas.
        tareas: Vec<TareaProgramada>,
    },
    /// Se encendió o apagó el resumen y la sugerencia tras el turno.
    SessionAssistChanged {
        /// Si la asistencia tras el turno está activa.
        activa: bool,
    },
    /// Cambió un hormiguero: su título, sus miembros o su estado.
    AnthillChanged {
        /// El hormiguero, entero.
        hormiguero: Hormiguero,
    },
    /// Un mensaje nuevo en un tablero.
    BoardPosted {
        /// El hormiguero.
        hormiguero: HormigueroId,
        /// El mensaje.
        post: PostTablero,
    },
    /// Progreso o resultado de una operación de Git en una conversación.
    GitProgress {
        /// La conversación.
        conversation: String,
        /// La salida o mensaje de progreso de Git.
        texto: String,
    },
    /// El cliente se atrasó: debe pedir otra instantánea.
    Resync,
    /// El núcleo se apaga de forma ordenada.
    ShuttingDown,
}

/// Lo que un agente pide al navegador, en la pestaña que se ve.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "accion", rename_all = "snake_case")]
#[ts(export)]
pub enum BrowserAction {
    /// Qué dirección tiene: el núcleo comprueba su dominio antes de actuar.
    Where,
    /// Abrir una dirección.
    Navigate {
        /// La dirección.
        url: String,
    },
    /// Leer el texto y los elementos.
    Read,
    /// Pulsar un elemento.
    Click {
        /// Cuál.
        target: BrowserTarget,
    },
    /// Escribir en un elemento.
    Type {
        /// Cuál.
        target: BrowserTarget,
        /// El texto.
        text: String,
    },
    /// Capturar lo que se ve.
    Screenshot,
}

/// Un elemento de la página: por su número de `browser_read`, un selector CSS o su texto.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BrowserTarget {
    /// El número que dio `browser_read`.
    pub element: Option<u32>,
    /// Un selector CSS.
    pub selector: Option<String>,
    /// Su texto visible.
    pub text: Option<String>,
}

/// Lo que hizo el navegador.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BrowserReply {
    /// Si salió bien.
    pub ok: bool,
    /// La dirección de la pestaña al terminar.
    pub url: Option<String>,
    /// El resultado en JSON, o por qué falló.
    pub texto: String,
    /// Una captura JPEG en base64.
    pub imagen: Option<String>,
}

/// Lo que la ventana entrega a la interfaz.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
#[allow(clippy::large_enum_variant)]
pub enum BridgeEvent {
    /// Un mensaje del núcleo.
    Server {
        /// El mensaje.
        message: ServerMessage,
    },
    /// Se perdió el núcleo.
    CoreLost {
        /// El motivo.
        reason: String,
    },
    /// El usuario pidió cerrar la ventana.
    CloseRequested,
}

/// Una línea del protocolo no se pudo leer o escribir.
#[derive(Debug, Error)]
pub enum LineError {
    /// Supera [`MAX_LINE_BYTES`].
    #[error("la línea tiene {0} bytes y el máximo es {MAX_LINE_BYTES}")]
    TooLong(usize),
    /// No es JSON válido para este mensaje.
    #[error("línea no válida: {0}")]
    Invalid(#[from] serde_json::Error),
}

/// Serializa un mensaje como una línea terminada en `\n`.
///
/// # Errors
///
/// [`LineError`] si no se puede serializar o supera el tamaño máximo.
pub fn encode_line<T: Serialize>(message: &T) -> Result<Vec<u8>, LineError> {
    let mut line = serde_json::to_vec(message)?;
    if line.len() >= MAX_LINE_BYTES {
        return Err(LineError::TooLong(line.len()));
    }
    line.push(b'\n');
    Ok(line)
}

/// Lee un mensaje de una línea, con o sin su terminador.
///
/// # Errors
///
/// [`LineError`] si supera el tamaño máximo o no es válida.
pub fn decode_line<T: DeserializeOwned>(line: &[u8]) -> Result<T, LineError> {
    if line.len() > MAX_LINE_BYTES {
        return Err(LineError::TooLong(line.len()));
    }
    Ok(serde_json::from_slice(line)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info() -> SessionInfo {
        SessionInfo {
            id: SessionId("s1".into()),
            scenario: "ticker".into(),
            state: SessionState::Failed { exit_code: Some(3) },
            pid: None,
            started_at_ms: 1,
            ended_at_ms: Some(2),
        }
    }

    #[test]
    fn legacy_mode_payloads_fill_native_preset_defaults() {
        let mode: ModoInfo = serde_json::from_value(serde_json::json!({
            "modo": "preguntar",
            "cobertura": "ask",
            "descripcion": "Pregunta antes de actuar.",
            "barrera": true
        }))
        .unwrap();

        assert_eq!(mode.id, "");
        assert_eq!(mode.etiqueta, "");
        assert!(!mode.pide_confirmacion);
    }

    #[test]
    fn session_agent_info_round_trips() {
        let agent = AgenteSesionInfo {
            id: "revisor".into(),
            nombre: "Revisor".into(),
            descripcion: "Revisa cambios".into(),
        };
        let json = serde_json::to_string(&agent).unwrap();

        assert_eq!(
            serde_json::from_str::<AgenteSesionInfo>(&json).unwrap(),
            agent
        );
    }

    #[test]
    fn every_command_round_trips() {
        let commands = [
            Command::Hello {
                token: "t".into(),
                protocol_version: PROTOCOL_VERSION,
            },
            Command::GetSnapshot,
            Command::StartSession {
                scenario: "ticker".into(),
            },
            Command::SendInput {
                session: SessionId("s".into()),
                text: "hola".into(),
            },
            Command::StopSession {
                session: SessionId("s".into()),
            },
            Command::CreateConversation {
                folder: "D:\\Apps".into(),
            },
            Command::CreateChat,
            Command::SendMessage {
                conversation: ConversacionId("c".into()),
                text: "hola".into(),
                attachments: Vec::new(),
                command_source: Some(crate::model::OrigenComando::Proveedor),
            },
            Command::QueueMessage {
                conversation: ConversacionId("c".into()),
                text: "hola".into(),
                attachments: Vec::new(),
                command_source: None,
            },
            Command::RunProviderAction {
                conversation: ConversacionId("c".into()),
                action: AccionProveedor::Compact {
                    instructions: Some("solo lo último".into()),
                },
            },
            Command::RunProviderAction {
                conversation: ConversacionId("c".into()),
                action: AccionProveedor::Compact { instructions: None },
            },
            Command::RunProviderAction {
                conversation: ConversacionId("c".into()),
                action: AccionProveedor::Review {
                    target: Some("main".into()),
                },
            },
            Command::RunProviderAction {
                conversation: ConversacionId("c".into()),
                action: AccionProveedor::Review { target: None },
            },
            Command::RunProviderAction {
                conversation: ConversacionId("c".into()),
                action: AccionProveedor::UndoTurn,
            },
            Command::RemoveQueued {
                conversation: ConversacionId("c".into()),
                id: "q-1".into(),
            },
            Command::DeliverQueued {
                conversation: ConversacionId("c".into()),
            },
            Command::CancelTurn {
                conversation: ConversacionId("c".into()),
            },
            Command::GetMessages {
                conversation: ConversacionId("c".into()),
                before: Some(MensajeId("m".into())),
                limit: 50,
            },
            Command::Approve {
                token: "t".into(),
                tool_name: "Write".into(),
                input: "{}".into(),
                tool_use_id: None,
            },
            Command::Orchestrate {
                token: "t".into(),
                tool: "delegate_task".into(),
                arguments: "{}".into(),
            },
            Command::SetWorkMode {
                conversation: ConversacionId("c".into()),
                forma: FormaTrabajo::Orquestar,
                equipo: Equipo {
                    apagados: vec![RolId("r".into())],
                    modelos: vec![crate::model::ModelosRol {
                        rol: RolId("q".into()),
                        modelos: vec!["haiku".into()],
                    }],
                },
                anthill: EquipoAnthill::default(),
            },
            Command::SetWorkMode {
                conversation: ConversacionId("c".into()),
                forma: FormaTrabajo::Anthill,
                equipo: Equipo::default(),
                anthill: EquipoAnthill {
                    modelos: vec![crate::model::ModeloWorker {
                        agente: "claude".into(),
                        modelo: Some("sonnet".into()),
                        esfuerzo: None,
                    }],
                    narrador: Some(crate::model::ModeloWorker {
                        agente: "claude".into(),
                        modelo: None,
                        esfuerzo: None,
                    }),
                },
            },
            Command::SaveRole {
                rol: Rol {
                    id: RolId(String::new()),
                    nombre: "QA".into(),
                    descripcion: "Prueba".into(),
                    instrucciones: "No cambies código".into(),
                    agente: "claude".into(),
                    modelos: vec!["haiku".into()],
                    permisos: Some(ModoPermisos::SoloLectura),
                },
            },
            Command::RemoveRole {
                rol: RolId("r".into()),
            },
            Command::SetOrchestratorInstructions {
                instrucciones: "Reparte".into(),
            },
            Command::SaveSavedText {
                texto: TextoGuardado {
                    id: TextoGuardadoId(String::new()),
                    tipo: crate::model::TipoTexto::Comando,
                    nombre: "revisar".into(),
                    descripcion: "Revisa el cambio".into(),
                    texto: "Revisa $ARGUMENTS".into(),
                    espacio: Some(EspacioId("e".into())),
                },
            },
            Command::RemoveSavedText {
                id: TextoGuardadoId("x".into()),
            },
            Command::SaveMcpServer {
                servidor: ServidorMcp {
                    id: ServidorMcpId(String::new()),
                    nombre: "docs".into(),
                    transporte: crate::model::TransporteMcp::Local {
                        comando: "npx".into(),
                        args: vec!["-y".into(), "servidor".into()],
                        env: [("CLAVE".to_owned(), "valor".to_owned())].into(),
                    },
                    activo: true,
                    espacio: Some(EspacioId("e".into())),
                },
            },
            Command::SaveMcpServer {
                servidor: ServidorMcp {
                    id: ServidorMcpId("s1".into()),
                    nombre: "remoto".into(),
                    transporte: crate::model::TransporteMcp::Remoto {
                        url: "https://example.com/mcp".into(),
                        cabeceras: [("Authorization".to_owned(), "Bearer x".to_owned())].into(),
                    },
                    activo: false,
                    espacio: None,
                },
            },
            Command::RemoveMcpServer {
                id: ServidorMcpId("s1".into()),
            },
            Command::CancelTask {
                task: TareaId("t".into()),
            },
            Command::ResolveApproval {
                approvals: vec![AprobacionId("a".into())],
                decision: ApprovalDecision::Allow {
                    remember: Some(Alcance::Siempre),
                },
            },
            Command::SetMode {
                conversation: ConversacionId("c".into()),
                mode: ModoPermisos::AccesoTotal,
                confirmed: true,
                preset: Some("bypass_permissions".into()),
                session_agent: Some("revisor".into()),
            },
            Command::AddGrant {
                efecto: Efecto::Deny,
                sujeto: Sujeto::Comando {
                    patron: "rm *".into(),
                },
                ambito: Ambito::Todas,
            },
            Command::RemoveGrant {
                grant: ConcesionId("g".into()),
            },
            Command::AddRoot {
                conversation: ConversacionId("c".into()),
                folder: "D:\\Apps".into(),
            },
            Command::RemoveRoot {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
            },
            Command::SetRepoConfig {
                conversation: ConversacionId("c".into()),
                load: true,
            },
            Command::GitInit {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
            },
            Command::UseWorktree {
                conversation: ConversacionId("c".into()),
            },
            Command::StopAll,
            Command::Shutdown,
            Command::SetCloseBehavior {
                behavior: Some(CloseBehavior::KeepRunning),
            },
            Command::SetProjectActions {
                espacio: EspacioId("e".into()),
                acciones: vec![AccionProyecto {
                    id: String::new(),
                    nombre: "Servidor".into(),
                    comando: "npm run dev".into(),
                    abrir_url: true,
                }],
            },
            Command::RunProjectAction {
                espacio: EspacioId("e".into()),
                accion: "a-1".into(),
                cwd: "D:\\Apps".into(),
                cols: 80,
                rows: 24,
            },
            Command::OpenTui {
                conversation: ConversacionId("c".into()),
                cols: 80,
                rows: 24,
                initial_command: Some("/config".into()),
            },
            Command::ListDevServers {
                conversation: ConversacionId("c".into()),
            },
            Command::SetAuxiliaryModel {
                auxiliar: Some(ModeloAuxiliar {
                    agente: "claude".into(),
                    modelo: Some("haiku".into()),
                }),
            },
            Command::SetAuxiliaryModel { auxiliar: None },
            Command::AskAuxiliary {
                prompt: "Pon un título".into(),
            },
            Command::RegenerateTitle {
                conversation: ConversacionId("c".into()),
            },
            Command::SearchMessages {
                query: "zanahoria".into(),
                limit: 20,
            },
            Command::SetGoal {
                conversation: ConversacionId("c".into()),
                texto: "Los tests pasan".into(),
                presupuesto_tokens: Some(100_000),
            },
            Command::SetGoal {
                conversation: ConversacionId("c".into()),
                texto: "Sin tope".into(),
                presupuesto_tokens: None,
            },
            Command::PauseGoal {
                conversation: ConversacionId("c".into()),
            },
            Command::ResumeGoal {
                conversation: ConversacionId("c".into()),
            },
            Command::ClearGoal {
                conversation: ConversacionId("c".into()),
            },
            Command::StartMultiRun {
                conversation: ConversacionId("c".into()),
                text: "Arregla el test".into(),
                carriles: vec![
                    CarrilPedido {
                        agente: "claude".into(),
                        modelo: Some("sonnet".into()),
                        esfuerzo: None,
                    },
                    CarrilPedido {
                        agente: "codex".into(),
                        modelo: None,
                        esfuerzo: Some("high".into()),
                    },
                ],
                aislar: true,
            },
            Command::KeepLane {
                grupo: GrupoId("g".into()),
                conversation: ConversacionId("c".into()),
            },
            Command::DiscardMultiRun {
                grupo: GrupoId("g".into()),
            },
            Command::FuseMultiRun {
                grupo: GrupoId("g".into()),
                agente: "claude".into(),
                modelo: Some("sonnet".into()),
            },
            Command::ListKnowledge {
                espacio: EspacioId("e".into()),
            },
            Command::SaveKnowledge {
                entrada: Conocimiento {
                    id: ConocimientoId(String::new()),
                    espacio: EspacioId("e".into()),
                    tipo: crate::model::TipoConocimiento::Plan,
                    titulo: "Migrar".into(),
                    texto: "## Steps
- [ ] Uno"
                        .into(),
                    hecho: false,
                    agente: None,
                    creado_ms: 0,
                    actualizado_ms: 0,
                },
                esperado_ms: Some(5),
            },
            Command::RemoveKnowledge {
                id: ConocimientoId("k".into()),
            },
            Command::SetKnowledgeTool { activa: false },
            Command::ListBranches {
                espacio: EspacioId("e".into()),
            },
            Command::CreateWorktree {
                espacio: EspacioId("e".into()),
                rama: "tarea/uno".into(),
                nueva: true,
                base: Some("main".into()),
                cols: 80,
                rows: 24,
            },
            Command::RemoveWorktree {
                espacio: EspacioId("e".into()),
                forzar: false,
            },
            Command::SetWorktreeSetup {
                espacio: EspacioId("e".into()),
                comandos: vec!["npm ci".into()],
            },
            Command::WorktreeStatus {
                espacio: EspacioId("e".into()),
            },
            Command::IntegrateWorktree {
                espacio: EspacioId("e".into()),
            },
            Command::SetFallbackModel {
                reserva: Some(ModeloReserva {
                    agente: "codex".into(),
                    modelo: Some("gpt-4".into()),
                }),
            },
            Command::SetFallbackModel { reserva: None },
            Command::SaveScheduledTask {
                tarea: TareaProgramada {
                    id: ProgramadaId("p1".into()),
                    nombre: "Revisión diaria".into(),
                    espacio: EspacioId("e".into()),
                    texto: "npm test".into(),
                    agente: "claude".into(),
                    modelo: None,
                    modo: ModoPermisos::Preguntar,
                    horario: crate::schedule::Horario::Una { cuando_ms: 50000 },
                    activa: true,
                    proxima_ms: Some(100),
                    ultima: None,
                },
            },
            Command::RemoveScheduledTask {
                id: ProgramadaId("p1".into()),
            },
            Command::RunScheduledTask {
                id: ProgramadaId("p1".into()),
            },
            Command::Git {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
                op: GitOp::Status,
            },
            Command::Git {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
                op: GitOp::Commit {
                    mensaje: "feat: algo".into(),
                },
            },
            Command::Git {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
                op: GitOp::StashPop { indice: 0 },
            },
            Command::SuggestCommitMessage {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
            },
            Command::SetSessionAssist { activa: true },
            Command::SetInWork {
                conversation: ConversacionId("c".into()),
                en_curso: true,
            },
            Command::SaveConversationFolder {
                espacio: EspacioId("e".into()),
                id: "f1".into(),
                nombre: "Revisión".into(),
            },
            Command::RemoveConversationFolder {
                espacio: EspacioId("e".into()),
                id: "f1".into(),
            },
            Command::MoveConversation {
                conversation: ConversacionId("c".into()),
                carpeta: Some("f1".into()),
            },
            Command::StartReview {
                conversation: ConversacionId("c".into()),
                agente: "codex".into(),
                modelo: Some("m".into()),
            },
            Command::SendReviewBack {
                conversation: ConversacionId("c".into()),
            },
            Command::DismissReview {
                conversation: ConversacionId("c".into()),
            },
            Command::ForkConversation {
                conversation: ConversacionId("c".into()),
                message: MensajeId("m".into()),
                agente: Some("codex".into()),
                modelo: None,
            },
            Command::GenerateWalkthrough {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
            },
            Command::GetWalkthrough {
                conversation: ConversacionId("c".into()),
                root: RaizId("r".into()),
            },
            Command::ListSkills { espacio: None },
            Command::ReadSkill {
                espacio: None,
                nombre: "revision".into(),
                ambito: AmbitoSkill::Global,
            },
            Command::SaveSkill {
                espacio: None,
                skill: SkillDraft {
                    nombre: "revision".into(),
                    descripcion: "Revisa cambios".into(),
                    instrucciones: "Mira...".into(),
                    ambito: AmbitoSkill::Global,
                },
            },
            Command::DeleteSkill {
                espacio: None,
                nombre: "revision".into(),
                ambito: AmbitoSkill::Global,
            },
            Command::PreviewSkillCatalog {
                url: "https://github.com/usuario/skills".into(),
            },
            Command::InstallSkills {
                carpeta: "cat-1".into(),
                nombres: vec!["uno".into()],
                sobrescribir: true,
            },
            Command::ListGithub {
                espacio: EspacioId("esp-1".into()),
                pulls: false,
            },
            Command::ReadGithub {
                espacio: EspacioId("esp-1".into()),
                pulls: true,
                numero: 42,
            },
            Command::PullGit {
                conversation: ConversacionId("c-1".into()),
                root: RaizId("r-1".into()),
            },
            Command::PushGit {
                conversation: ConversacionId("c-1".into()),
                root: RaizId("r-1".into()),
            },
            Command::CreatePullRequest {
                conversation: ConversacionId("c-1".into()),
                root: RaizId("r-1".into()),
                titulo: "Título PR".into(),
                cuerpo: "Cuerpo PR".into(),
                base: "main".into(),
                borrador: false,
            },
            Command::GetBoard {
                hormiguero: HormigueroId("c".into()),
                since: 12,
                limit: 20,
            },
            Command::DismissProviderNews {
                provider: "claude".into(),
            },
            Command::SetProviderArgs {
                proveedor: "claude".into(),
                espacio: Some(EspacioId("e".into())),
                argumentos: vec!["--fallback-model".into(), "haiku".into()],
            },
            Command::SetProviderArgs {
                proveedor: "codex".into(),
                espacio: None,
                argumentos: vec!["-c".into(), "personality=pragmatic".into()],
            },
            Command::SteerMessage {
                conversation: ConversacionId("c".into()),
                text: "mejor así".into(),
            },
        ];
        for (id, command) in commands.into_iter().enumerate() {
            let message = ClientMessage {
                id: id as u64,
                command,
            };
            let line = encode_line(&message).unwrap();
            assert_eq!(line.last(), Some(&b'\n'));
            assert_eq!(line.iter().filter(|b| **b == b'\n').count(), 1);
            assert_eq!(decode_line::<ClientMessage>(&line).unwrap(), message);
        }
    }

    #[test]
    fn server_messages_round_trip() {
        let messages = [
            ServerMessage::Response {
                id: 7,
                result: CommandResult::Snapshot {
                    snapshot: Snapshot {
                        providers: vec![],
                        presets: vec![],
                        roles: vec![],
                        instrucciones_orquestador: String::new(),
                        textos: vec![],
                        favorites: vec![],
                        terminals: vec![],
                        avisos: Avisos::default(),
                        tareas: vec![],
                        distros_wsl: vec![],
                        auxiliar: None,
                        grupos: vec![],
                        herramienta_conocimiento: true,
                        servidores_mcp: vec![],
                        reserva: None,
                        programadas: vec![],
                        asistencia: false,
                        hormigueros: vec![],
                        argumentos_proveedor: vec![],
                        seq: 9,
                        sessions: vec![SessionSnapshot {
                            info: info(),
                            lines: vec![OutputLine {
                                seq: 9,
                                stream: OutputStream::Stderr,
                                text: "uno\ndos".into(),
                            }],
                        }],
                        espacios: vec![],
                        conversations: vec![],
                        grants: vec![],
                        approvals: vec![],
                        close_behavior: Some(CloseBehavior::StopAll),
                    },
                },
            },
            ServerMessage::Response {
                id: 8,
                result: CommandResult::Error {
                    code: ErrorCode::Unauthorized,
                    message: "no".into(),
                },
            },
            ServerMessage::Response {
                id: 9,
                result: CommandResult::Walkthrough { recorrido: None },
            },
            ServerMessage::Response {
                id: 10,
                result: CommandResult::Skills {
                    skills: vec![Skill {
                        nombre: "revision".into(),
                        descripcion: "Revisa cambios".into(),
                        ambito: AmbitoSkill::Global,
                    }],
                },
            },
            ServerMessage::Response {
                id: 11,
                result: CommandResult::SkillText {
                    texto: "instrucciones".into(),
                },
            },
            ServerMessage::Response {
                id: 12,
                result: CommandResult::SkillCatalog {
                    carpeta: "cat-1".into(),
                    skills: vec![SkillCatalogItem {
                        nombre: "uno".into(),
                        descripcion: "desc".into(),
                        carpeta: "skills/uno".into(),
                    }],
                },
            },
            ServerMessage::Response {
                id: 13,
                result: CommandResult::GithubList {
                    repositorio: Some(RepositorioGitHub {
                        nombre: "acme/repo".into(),
                        url: "https://github.com/acme/repo".into(),
                    }),
                    items: vec![ItemGitHub {
                        numero: 1,
                        titulo: "Issue 1".into(),
                        estado: "OPEN".into(),
                        autor: "alice".into(),
                        actualizado: "2026-11-15T12:00:00Z".into(),
                        url: "https://github.com/acme/repo/issues/1".into(),
                        borrador: false,
                        rama: None,
                        base: None,
                    }],
                },
            },
            ServerMessage::Response {
                id: 14,
                result: CommandResult::GithubDetail {
                    detalle: DetalleGitHub {
                        numero: 1,
                        titulo: "Issue 1".into(),
                        cuerpo: "Hola".into(),
                        estado: "OPEN".into(),
                        autor: "alice".into(),
                        url: "https://github.com/acme/repo/issues/1".into(),
                        comentarios: 3,
                        rama: None,
                        base: None,
                    },
                },
            },
            ServerMessage::Response {
                id: 15,
                result: CommandResult::PullRequest {
                    url: "https://github.com/acme/repo/pull/1".into(),
                },
            },
            ServerMessage::Event {
                seq: 0,
                event: CoreEvent::Resync,
            },
            ServerMessage::Event {
                seq: 1,
                event: CoreEvent::GitProgress {
                    conversation: "c".into(),
                    texto: "progreso".into(),
                },
            },
            ServerMessage::Event {
                seq: 10,
                event: CoreEvent::SessionChanged { info: info() },
            },
            ServerMessage::Event {
                seq: 11,
                event: CoreEvent::PartDelta {
                    conversation: ConversacionId("c".into()),
                    message: MensajeId("m".into()),
                    part: 0,
                    text: "hola".into(),
                },
            },
            ServerMessage::Event {
                seq: 12,
                event: CoreEvent::FallbackChanged {
                    reserva: Some(ModeloReserva {
                        agente: "codex".into(),
                        modelo: None,
                    }),
                },
            },
            ServerMessage::Event {
                seq: 13,
                event: CoreEvent::ScheduledTasksChanged { tareas: vec![] },
            },
            ServerMessage::Response {
                id: 16,
                result: CommandResult::Board {
                    posts: vec![PostTablero {
                        seq: 1,
                        autor: "coordinator".into(),
                        texto: "@parser hola".into(),
                        ms: 1,
                        tipo: crate::model::TipoPost::Encargo,
                        menciones: vec!["parser".into()],
                        todos: false,
                        canal: None,
                    }],
                    cabeza: 1,
                },
            },
            ServerMessage::Event {
                seq: 14,
                event: CoreEvent::AnthillChanged {
                    hormiguero: Hormiguero {
                        id: HormigueroId("c".into()),
                        coordinador: ConversacionId("c".into()),
                        titulo: "Prueba".into(),
                        miembros: vec![],
                        canales: Vec::new(),
                        cabeza: 1,
                        terminado: false,
                        vista: None,
                        creado_ms: 1,
                    },
                },
            },
            ServerMessage::Event {
                seq: 15,
                event: CoreEvent::BoardPosted {
                    hormiguero: HormigueroId("c".into()),
                    post: PostTablero {
                        seq: 1,
                        autor: "coordinator".into(),
                        texto: "hola".into(),
                        ms: 2,
                        tipo: crate::model::TipoPost::Normal,
                        menciones: vec![],
                        todos: true,
                        canal: Some("ui".into()),
                    },
                },
            },
        ];
        for message in messages {
            let line = encode_line(&message).unwrap();
            assert_eq!(decode_line::<ServerMessage>(&line).unwrap(), message);
        }
    }

    #[test]
    fn a_line_over_the_limit_is_rejected_both_ways() {
        let huge = Command::StartSession {
            scenario: "x".repeat(MAX_LINE_BYTES),
        };
        assert!(matches!(encode_line(&huge), Err(LineError::TooLong(_))));
        let line = vec![b' '; MAX_LINE_BYTES + 1];
        assert!(matches!(
            decode_line::<ClientMessage>(&line),
            Err(LineError::TooLong(_))
        ));
    }

    #[test]
    fn a_broken_line_is_an_error_and_not_a_panic() {
        for line in [
            &b"{\"id\":1,\"command\":"[..],
            b"null",
            b"\xff\xfe",
            br#"{"id":1,"command":{"type":"futuro"}}"#,
        ] {
            assert!(matches!(
                decode_line::<ClientMessage>(line),
                Err(LineError::Invalid(_))
            ));
        }
    }

    #[test]
    fn a_failed_turn_round_trips_and_is_not_running() {
        let state = TurnState::Failed {
            kind: ProviderErrorKind::Auth,
            message: "sin sesión".into(),
        };
        let json = serde_json::to_string(&state).unwrap();
        assert!(json.contains(r#""state":"failed""#), "{json}");
        assert_eq!(serde_json::from_str::<TurnState>(&json).unwrap(), state);
        assert!(!state.is_running());
        assert!(TurnState::Running.is_running());
    }

    #[test]
    fn only_running_is_running() {
        assert!(SessionState::Running.is_running());
        assert!(!SessionState::Interrupted.is_running());
    }

    #[test]
    fn an_old_notices_json_reads_with_all_kinds_enabled() {
        let json = r#"{"escritorio":true,"sonido":false}"#;
        let avisos: Avisos = serde_json::from_str(json).unwrap();
        assert_eq!(
            avisos,
            Avisos {
                escritorio: true,
                sonido: false,
                al_terminar: true,
                al_fallar: true,
                al_pedir_permiso: true,
            }
        );
    }
}
