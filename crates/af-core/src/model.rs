//! Modelo de datos del plan (`docs/v2/04-plan.md` §1 y §3).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

macro_rules! id {
    ($(#[$doc:meta] $name:ident),+ $(,)?) => {$(
        #[$doc]
        #[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
        #[serde(transparent)]
        #[ts(export)]
        pub struct $name(pub String);
    )+};
}

id!(
    /// Identificador de un espacio.
    EspacioId,
    /// Identificador de una conversación.
    ConversacionId,
    /// Identificador de una raíz.
    RaizId,
    /// Identificador de un mensaje.
    MensajeId,
    /// Identificador de una tarea.
    TareaId,
    /// Identificador de una concesión.
    ConcesionId,
    /// Identificador de una sesión de agente.
    SessionId,
    /// Identificador de una petición de permiso.
    AprobacionId,
    /// Identificador de un rol de worker.
    RolId,
    /// Identificador de un texto guardado.
    TextoGuardadoId,
);

/// Una carpeta para agrupar conversaciones dentro de un proyecto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CarpetaConversaciones {
    /// Su identificador.
    pub id: String,
    /// Su nombre.
    pub nombre: String,
}

/// Lugar de trabajo. Sin confianza ni autorización.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Espacio {
    /// Identificador.
    pub id: EspacioId,
    /// Nombre visible.
    pub nombre: String,
    /// Carpeta que le da identidad, si la hay.
    pub carpeta_identidad: Option<String>,
    /// Diseño de paneles, en JSON.
    pub diseno_paneles: Option<String>,
    /// El último equipo que se eligió al orquestar aquí: con él empiezan las conversaciones nuevas. Sin
    /// valor, todos los roles con sus modelos por defecto.
    #[serde(default)]
    pub equipo: Option<Equipo>,
    /// Los comandos guardados del proyecto, que se lanzan con un clic.
    #[serde(default)]
    pub acciones: Vec<AccionProyecto>,
    /// Si es el espacio de los chats: conversaciones sin proyecto, cada una en su carpeta propia dentro
    /// de los datos del núcleo. Solo hay uno.
    #[serde(default)]
    pub chats: bool,
    /// Si es un worktree: el proyecto principal del que cuelga.
    #[serde(default)]
    pub worktree_de: Option<EspacioId>,
    /// Si es un worktree: su rama al crearlo.
    #[serde(default)]
    pub rama: Option<String>,
    /// Si es un worktree: ya se quitó su carpeta.
    #[serde(default)]
    pub retirado: bool,
    /// En un proyecto principal: comandos que se ejecutan en cada worktree nuevo.
    #[serde(default)]
    pub preparacion: Vec<String>,
    /// Carpetas para agrupar conversaciones dentro de este proyecto.
    #[serde(default)]
    pub carpetas: Vec<CarpetaConversaciones>,
    /// Los modelos de worker que se eligieron la última vez en este proyecto.
    #[serde(default)]
    pub anthill: EquipoAnthill,
}

/// Un comando guardado de un proyecto, que se lanza con un clic.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AccionProyecto {
    /// Vacío al crearla: lo pone el núcleo.
    pub id: String,
    /// Cómo se llama: «Servidor», «Tests»…
    pub nombre: String,
    /// Lo que se escribe en la terminal.
    pub comando: String,
    /// Si la interfaz debe abrir en el navegador la primera dirección local que imprima.
    #[serde(default)]
    pub abrir_url: bool,
}

/// Un rol de worker: cuándo llamarlo, con qué CLI y modelos, y qué se le dice (H10-19). Son globales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Rol {
    /// Identificador. Vacío al crearlo: lo pone el núcleo.
    pub id: RolId,
    /// Su nombre, como «Frontend».
    pub nombre: String,
    /// Cuándo conviene llamarlo. Lo lee el orquestador.
    #[serde(default)]
    pub descripcion: String,
    /// Lo que se le dice a cada worker de este rol, delante del encargo.
    #[serde(default)]
    pub instrucciones: String,
    /// La CLI: el identificador de su manifiesto.
    pub agente: String,
    /// Los modelos que puede usar si el equipo no dice otros. Vacío: cualquiera.
    #[serde(default)]
    pub modelos: Vec<String>,
    /// Lo más que puede hacer. Sin valor, lo que permita la conversación; nunca más que ella.
    #[serde(default)]
    pub permisos: Option<ModoPermisos>,
}

/// Qué es un texto guardado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TipoTexto {
    /// Se invoca con `/nombre` al principio del mensaje y se expande en el núcleo.
    Comando,
    /// Se inserta con `#nombre` y se expande en la interfaz.
    Snippet,
}

/// De dónde sale una orden de «/».
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OrigenComando {
    /// De la CLI o protocolo del proveedor activo.
    Proveedor,
    /// Guardada por el usuario en AgentForge.
    AgentForge,
}

/// Cómo ejecuta AgentForge un comando del proveedor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AccionComando {
    /// Se envía tal cual en el texto del turno.
    #[default]
    EnviarTexto,
    /// Abre un selector o acción local de la ventana (`model`, `permissions`, `effort`, `clear`, `rename`, `fork`).
    ControlLocal,
    /// Invoca una orden estructurada del núcleo (`RunProviderAction`: `compact`, `review`, `undo`).
    RpcProveedor,
    /// Solo existe en modo interactivo: ofrece abrir la TUI de la conversación (`Q15`).
    AbrirTui,
}

/// Un comando o skill anunciado por un proveedor para el selector «/».
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ComandoProveedor {
    /// Nombre sin la barra inicial (`"compact"`, `"review"`).
    pub nombre: String,
    /// Descripción corta.
    #[serde(default)]
    pub descripcion: String,
    /// Pista de argumentos (`"[instrucciones]"`).
    #[serde(default)]
    pub pista_argumentos: String,
    /// Si es integrado de la CLI (`true`) o skill/comando de usuario o proyecto (`false`).
    #[serde(default)]
    pub integrado: bool,
    /// Cómo se despacha al elegirlo.
    #[serde(default)]
    pub accion: AccionComando,
    /// Si es una skill con archivo en disco (Codex `skills/list`), su `SKILL.md`: hace falta para `UserInput::Skill`.
    #[serde(default)]
    pub ruta_skill: Option<String>,
}

/// Un comando o un snippet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TextoGuardado {
    /// Vacío al crearlo: lo pone el núcleo.
    pub id: TextoGuardadoId,
    /// Comando o snippet.
    pub tipo: TipoTexto,
    /// Lo que se escribe tras `/` o `#`. Minúsculas, cifras y guiones; de 1 a 32 caracteres.
    pub nombre: String,
    /// Para qué sirve. Se ve en el selector.
    pub descripcion: String,
    /// El texto. En un comando, `$ARGUMENTS` se sustituye por lo escrito detrás del nombre.
    pub texto: String,
    /// El proyecto al que pertenece. Sin valor, vale en todos.
    #[serde(default)]
    pub espacio: Option<EspacioId>,
}

/// Los modelos que puede usar un rol en un equipo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModelosRol {
    /// El rol.
    pub rol: RolId,
    /// Sus modelos. Vacío: cualquiera.
    pub modelos: Vec<String>,
}

/// Quién puede trabajar para un orquestador. Se guarda lo que difiere de los roles: un rol nuevo entra
/// encendido.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Equipo {
    /// Los roles que no trabajan aquí.
    #[serde(default)]
    pub apagados: Vec<RolId>,
    /// Los roles con otros modelos que los suyos por defecto.
    #[serde(default)]
    pub modelos: Vec<ModelosRol>,
}

impl Equipo {
    /// Los modelos de un rol en este equipo. Vacío: cualquiera.
    #[must_use]
    pub fn modelos_de<'a>(&'a self, rol: &'a Rol) -> &'a [String] {
        self.modelos
            .iter()
            .find(|entry| entry.rol == rol.id)
            .map_or(rol.modelos.as_slice(), |entry| entry.modelos.as_slice())
    }

    /// Si el rol trabaja aquí.
    #[must_use]
    pub fn activo(&self, rol: &RolId) -> bool {
        !self.apagados.contains(rol)
    }
}

id!(
    /// Identificador de un hormiguero: el de la conversación de su coordinador.
    HormigueroId,
);

/// Un modelo que el coordinador puede dar a un worker de su hormiguero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModeloWorker {
    /// La CLI: el identificador de su manifiesto.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
    /// Su nivel de esfuerzo. Sin valor, el predeterminado de la CLI.
    pub esfuerzo: Option<String>,
}

/// En Anthill, los modelos que el coordinador puede dar a los workers. Vacío: no se puede pasar a Anthill.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EquipoAnthill {
    /// Los modelos, en orden. Sin `modelo`, su CLI con el modelo predeterminado.
    #[serde(default)]
    pub modelos: Vec<ModeloWorker>,
    /// El modelo del narrador del resumen, de la lista. Sin valor, no hay narrador.
    #[serde(default)]
    pub narrador: Option<ModeloWorker>,
}

/// Si una conversación es el hilo de un worker de un hormiguero, cuál y con qué nombre.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Hormiga {
    /// El hormiguero al que pertenece.
    pub hormiguero: HormigueroId,
    /// El nombre corto que le puso el coordinador.
    pub nombre: String,
}

/// Qué papel tiene un miembro de un hormiguero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PapelMiembro {
    /// El coordinador. En el tablero se llama `coordinator`.
    Coordinador,
    /// Un worker, con su conversación propia.
    Worker,
    /// El monitor. No tiene conversación: lo mueve el motor.
    Monitor,
    /// El narrador. Lo añade el motor cuando el usuario enciende el resumen; mantiene la vista para
    /// el usuario.
    Narrador,
}

/// Con qué se despierta a un miembro.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Despertar {
    /// Solo con los mensajes que lo mencionan a él o a `@todos`.
    Menciones,
    /// Con cualquier mensaje nuevo.
    Cualquiera,
}

/// En qué punto está un miembro de un hormiguero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoMiembro {
    /// Aparcado: no está en un turno y no gasta nada.
    Esperando,
    /// En un turno.
    Trabajando,
    /// Su turno espera a que se libere una carpeta.
    EnCola,
    /// Detenido, a la espera de que se le despierte.
    Detenido,
    /// Se eliminó. Su nombre no se reutiliza.
    Eliminado,
}

/// Un miembro de un hormiguero: el coordinador, un worker o el monitor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Miembro {
    /// Su nombre corto, el que se usa en el tablero.
    pub nombre: String,
    /// Su papel.
    pub papel: PapelMiembro,
    /// Su conversación. Sin valor, solo en el monitor.
    pub conversacion: Option<ConversacionId>,
    /// La CLI con la que trabaja: el identificador de su manifiesto.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
    /// En qué punto está.
    pub estado: EstadoMiembro,
    /// Con qué se le despierta.
    pub despertar: Despertar,
    /// El `since` de su última espera.
    #[ts(type = "number")]
    pub espera_desde: u64,
    /// Su cursor de lectura: hasta qué `seq` ha leído.
    #[ts(type = "number")]
    pub leido_hasta: u64,
    /// El último `seq` por el que se le despertó.
    #[ts(type = "number")]
    pub avisado_hasta: u64,
    /// La última cabeza por la que no se le dejó aparcar.
    #[ts(type = "number")]
    pub guardia_hasta: u64,
    /// El `seq` de su último mensaje, si publicó alguno.
    #[ts(type = "number | null")]
    pub ultimo_post: Option<u64>,
    /// Cuándo publicó su último mensaje, en milisegundos desde 1970.
    #[ts(type = "number | null")]
    pub ultimo_post_ms: Option<u64>,
    /// El nombre del miembro que lo añadió.
    pub anadido_por: String,
    /// El `seq` de su encargo, si se le añadió con uno.
    #[ts(type = "number | null")]
    pub encargo: Option<u64>,
    /// Su worktree, si trabaja en uno.
    pub worktree: Option<String>,
    /// La rama de su worktree (AH-23). Se apunta al darlo de alta; el worktree, cuando está listo.
    #[serde(default)]
    pub rama: Option<String>,
    /// Sus canales, en orden de apuntado (AH-19). El primero es su canal por defecto; vacío,
    /// publica en `main`.
    #[serde(default)]
    pub canales: Vec<String>,
    /// Si se eliminó. Es definitivo: su nombre no se reutiliza.
    pub eliminado: bool,
}

/// Un canal del tablero de un hormiguero: un área de trabajo. `main` no está en la lista: es el
/// tablero entero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Canal {
    /// Su nombre, como se escribe en el tablero: `ui`.
    pub nombre: String,
    /// Una línea de qué es esta área. Puede estar vacía.
    pub tema: String,
    /// El nombre del miembro que lo creó.
    pub creado_por: String,
    /// Archivado: se sigue leyendo, pero no se publica.
    #[serde(default)]
    pub archivado: bool,
}

/// Un hormiguero: un coordinador, sus workers y su tablero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Hormiguero {
    /// Su identificador: el de la conversación de su coordinador.
    pub id: HormigueroId,
    /// La conversación del coordinador.
    pub coordinador: ConversacionId,
    /// Su título.
    pub titulo: String,
    /// Sus miembros, en orden de alta: el coordinador primero.
    pub miembros: Vec<Miembro>,
    /// Sus canales, en orden de creación (AH-19).
    #[serde(default)]
    pub canales: Vec<Canal>,
    /// El `seq` del último mensaje del tablero.
    #[ts(type = "number")]
    pub cabeza: u64,
    /// El coordinador publicó `[done]`: el hormiguero terminó.
    pub terminado: bool,
    /// El resumen que mantiene el narrador, si lo hay (AH-20).
    #[serde(default)]
    pub vista: Option<Vista>,
    /// Cuándo se creó, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub creado_ms: u64,
}

/// Qué es un mensaje del tablero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TipoPost {
    /// Un mensaje normal.
    Normal,
    /// El encargo con el que el coordinador añadió a un worker.
    Encargo,
    /// Un aviso del motor.
    Sistema,
}

/// Un mensaje del tablero de un hormiguero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PostTablero {
    /// Su número en el tablero. Empieza en 1 y no se repite ni se salta.
    #[ts(type = "number")]
    pub seq: u64,
    /// El nombre del miembro que lo publicó.
    pub autor: String,
    /// El texto, tal cual se publicó.
    pub texto: String,
    /// Cuándo se publicó, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub ms: u64,
    /// Qué es.
    pub tipo: TipoPost,
    /// Los nombres a los que menciona con `@`.
    pub menciones: Vec<String>,
    /// Lleva `@todos`.
    pub todos: bool,
    /// Su canal (AH-19). Sin valor, `main`; los nombres van sin `#`.
    #[serde(default)]
    #[ts(type = "string | null")]
    pub canal: Option<String>,
}

/// En qué punto está un hilo o un tramo del resumen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoTramo {
    /// Sin dato de su miembro: nadie dijo que empezara.
    EnCola,
    /// Su miembro está con ello.
    Activo,
    /// Algo lo detiene.
    Bloqueado,
    /// Espera a que alguien lo revise o lo acepte.
    Revision,
    /// Su miembro lo dio por terminado.
    Hecho,
    /// Falló.
    Fallido,
}

/// Qué pide la atención de un elemento del resumen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TipoAtencion {
    /// Hay que decidir algo.
    Decision,
    /// Algo salió mal.
    Fallo,
    /// Algo espera revisión.
    Revision,
    /// Algo no se mueve.
    Atasco,
    /// Alguien se quedó sin cuota.
    Cuota,
    /// Un error del motor o de una CLI.
    Error,
    /// Lo demás: lo que conviene saber.
    Aviso,
}

/// Cuánto importa un elemento que pide atención.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Gravedad {
    /// Ahora mismo.
    Alta,
    /// Pronto.
    Media,
    /// Cuando se pueda.
    Baja,
}

/// A qué apunta una referencia de la vista: un mensaje del tablero o un miembro.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum ApuntaVista {
    /// Un mensaje del tablero, por su número.
    Seq {
        /// Su `seq`.
        #[ts(type = "number")]
        seq: u64,
    },
    /// Un miembro del enjambre, por su nombre.
    Miembro {
        /// Su nombre en el tablero.
        miembro: String,
    },
}

/// Una referencia de la vista. `sin_verificar` lo pone el motor, no el narrador. Su `apunta` va
/// plano: una referencia es `{"seq":N}` o `{"miembro":"…"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RefVista {
    /// A qué apunta.
    #[serde(flatten)]
    pub apunta: ApuntaVista,
    /// No apunta a un mensaje del tablero ni a un miembro vivo: la interfaz lo pinta atenuado.
    #[serde(default)]
    pub sin_verificar: bool,
}

/// El objetivo del enjambre, tal como lo cuenta el narrador.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ObjetivoVista {
    /// Un título corto.
    pub titulo: String,
    /// Una línea de a dónde va el trabajo.
    pub linea: String,
}

/// Un hilo de trabajo del resumen: sus tramos, por id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HiloVista {
    /// Su id.
    pub id: String,
    /// Su título.
    pub titulo: String,
    /// A qué va.
    pub objetivo: String,
    /// Qué está pasando ahora.
    pub ahora: String,
    /// En qué punto está.
    pub estado: EstadoTramo,
    /// Los ids de sus tramos, en orden.
    pub tramos: Vec<String>,
}

/// Un tramo de trabajo, con sus responsables y sus referencias.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TramoVista {
    /// Su id.
    pub id: String,
    /// Su título.
    pub titulo: String,
    /// Los miembros que lo llevan, por su nombre.
    pub responsables: Vec<String>,
    /// En qué punto está.
    pub estado: EstadoTramo,
    /// Una línea de cómo va.
    pub nota: String,
    /// De dónde salen sus datos.
    pub refs: Vec<RefVista>,
}

/// Lo que pide la atención del usuario.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AtencionVista {
    /// Su id.
    pub id: String,
    /// Qué pide.
    pub tipo: TipoAtencion,
    /// Cuánto importa.
    pub gravedad: Gravedad,
    /// Su título.
    pub titulo: String,
    /// Por qué pide atención.
    pub por_que: String,
    /// De dónde salen sus datos.
    pub refs: Vec<RefVista>,
}

/// Un hito cumplido o un riesgo, con sus referencias.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotaVista {
    /// Su id.
    pub id: String,
    /// El hito o el riesgo, en una línea.
    pub texto: String,
    /// De dónde salen sus datos.
    pub refs: Vec<RefVista>,
}

/// El resumen del enjambre que mantiene el narrador. Sus campos son los del esquema de la
/// ficha 20: copiados tal cual.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Vista {
    /// Hasta qué mensaje del tablero leyó el narrador al publicarla. Lo fija el motor, y el
    /// narrador no lo manda.
    #[serde(default)]
    #[ts(type = "number")]
    pub hasta_seq: u64,
    /// Cuándo se publicó, en milisegundos desde 1970. Lo fija el motor, y el narrador no lo manda.
    #[serde(default)]
    #[ts(type = "number")]
    pub actualizado_ms: u64,
    /// El objetivo del enjambre.
    pub objetivo: ObjetivoVista,
    /// Lo que cuenta el narrador.
    pub resumen: String,
    /// Sus hilos de trabajo.
    pub hilos: Vec<HiloVista>,
    /// Sus tramos de trabajo.
    pub tramos: Vec<TramoVista>,
    /// Lo que pide atención.
    pub atencion: Vec<AtencionVista>,
    /// Los hitos cumplidos.
    pub hitos: Vec<NotaVista>,
    /// Los riesgos.
    pub riesgos: Vec<NotaVista>,
}

/// Permisos de la conversación (Q7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ModoPermisos {
    /// Solo lectura.
    SoloLectura,
    /// Preguntar. Es el predeterminado.
    #[default]
    Preguntar,
    /// Aceptar ediciones.
    AceptarEdiciones,
    /// Automático, si la CLI lo tiene.
    Automatico,
    /// Acceso total: exige confirmación y nunca se guarda como predeterminado.
    AccesoTotal,
}

/// Forma de trabajo de la conversación (Q7).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum FormaTrabajo {
    /// Directo.
    #[default]
    Directo,
    /// Orquestar.
    Orquestar,
    /// Anthill.
    Anthill,
}

/// Lo que consumió un turno, según su CLI.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsoTurno {
    /// Tokens de entrada.
    #[ts(type = "number | null")]
    pub tokens_entrada: Option<u64>,
    /// Tokens de salida.
    #[ts(type = "number | null")]
    pub tokens_salida: Option<u64>,
    /// Coste en millonésimas de dólar.
    #[ts(type = "number | null")]
    pub coste_micro_usd: Option<u64>,
}

/// El consumo acumulado de una conversación y cuánto ocupa su contexto.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsoConversacion {
    /// Tokens de entrada de todos sus turnos.
    #[ts(type = "number")]
    pub tokens_entrada: u64,
    /// Tokens de salida de todos sus turnos.
    #[ts(type = "number")]
    pub tokens_salida: u64,
    /// Coste de todos sus turnos, en millonésimas de dólar.
    #[ts(type = "number")]
    pub coste_micro_usd: u64,
    /// Turnos que informaron de su consumo.
    pub turnos: u32,
    /// Tokens que ocupa ahora la ventana de contexto, si la CLI lo dice.
    #[ts(type = "number | null")]
    pub contexto_tokens: Option<u64>,
    /// Tamaño de la ventana de contexto, si la CLI lo dice.
    #[ts(type = "number | null")]
    pub contexto_ventana: Option<u64>,
}

/// En qué punto está el objetivo de una conversación.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoObjetivo {
    /// El agente sigue trabajando hacia él.
    Activo,
    /// Parado por el usuario, por un fallo o por un reinicio. Se puede reanudar.
    Pausado,
    /// El auditor dijo tres veces seguidas que está atascado, o se llegó al tope de continuaciones.
    Bloqueado,
    /// Se gastó el presupuesto de tokens.
    SinPresupuesto,
    /// El auditor lo dio por cumplido.
    Cumplido,
}

/// El objetivo de una conversación: el estado final que el agente debe alcanzar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Objetivo {
    /// El texto, tal como lo escribió el usuario.
    pub texto: String,
    /// En qué punto está.
    pub estado: EstadoObjetivo,
    /// Tope de tokens (entrada más salida). Sin valor, no hay tope.
    #[ts(type = "number | null")]
    pub presupuesto_tokens: Option<u64>,
    /// Tokens gastados desde que se fijó.
    #[ts(type = "number")]
    pub tokens_usados: u64,
    /// Continuaciones automáticas enviadas.
    pub continuaciones: u32,
    /// Tope de continuaciones automáticas.
    pub max_continuaciones: u32,
    /// Veces seguidas que el auditor lo vio atascado.
    pub atascos: u32,
    /// Veces seguidas que la auditoría no se pudo hacer o no se entendió.
    pub fallos_auditoria: u32,
    /// Se está esperando el veredicto del auditor.
    pub auditando: bool,
    /// Lo último que dijo el auditor, o por qué se paró.
    pub nota: Option<String>,
    /// Cuándo se fijó. Distingue un objetivo de otro posterior.
    #[ts(type = "number")]
    pub creado_ms: u64,
}

/// Una conversación.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Conversacion {
    /// Identificador.
    pub id: ConversacionId,
    /// Espacio al que pertenece.
    pub espacio: EspacioId,
    /// Título.
    pub titulo: String,
    /// El usuario puso el título a mano: el modelo auxiliar no lo sustituye.
    #[serde(default)]
    pub titulo_manual: bool,
    /// Raíces. La primera es el directorio de trabajo.
    pub raices: Vec<Raiz>,
    /// Forma de trabajo.
    pub forma_trabajo: FormaTrabajo,
    /// Modo de permisos.
    pub modo_permisos: ModoPermisos,
    /// El preajuste nativo elegido dentro del proveedor.
    #[serde(default)]
    pub preajuste_permisos: Option<String>,
    /// El agente primario de sesión elegido en un proveedor ACP.
    #[serde(default)]
    pub agente_sesion: Option<String>,
    /// Agente: el identificador de su manifiesto.
    pub agente: String,
    /// Modelo. Sin valor, el predeterminado de la CLI.
    #[serde(default)]
    pub modelo: Option<String>,
    /// Nivel de esfuerzo del modelo. Sin valor, el predeterminado de la CLI.
    #[serde(default)]
    pub esfuerzo: Option<String>,
    /// Terminó o falló sin que la estuvieras mirando.
    #[serde(default)]
    pub sin_ver: bool,
    /// Fijada: va arriba de su grupo en la barra lateral.
    #[serde(default)]
    pub fijada: bool,
    /// Archivada: no sale en la lista salvo que se pidan las archivadas.
    #[serde(default)]
    pub archivada: bool,
    /// Si es el hilo de un worker, su tarea. Su orquestador es quien la delegó.
    #[serde(default)]
    pub tarea: Option<TareaId>,
    /// En Orquestar, quién puede trabajar.
    #[serde(default)]
    pub equipo: Equipo,
    /// Lo que se guardaba antes de los roles: las CLIs que podían trabajar. Solo se lee, para pasarlo al
    /// equipo al arrancar.
    #[serde(default, skip_serializing)]
    #[ts(skip)]
    pub trabajadores: Vec<String>,
    /// Lo que lleva consumido y cuánto ocupa su contexto.
    #[serde(default)]
    pub uso: UsoConversacion,
    /// El objetivo de la conversación, si tiene uno.
    #[serde(default)]
    pub objetivo: Option<Objetivo>,
    /// Si es un carril de un multi-run, su grupo.
    #[serde(default)]
    pub grupo: Option<GrupoId>,
    /// Resumen de lo que se hizo en el último turno, escrito por el modelo auxiliar.
    #[serde(default)]
    pub resumen: Option<String>,
    /// Sugerencia del siguiente mensaje para el usuario, escrita por el modelo auxiliar.
    #[serde(default)]
    pub sugerencia: Option<String>,
    /// Si la conversación está en curso, o ya se dio por hecha.
    #[serde(default)]
    pub en_curso: bool,
    /// El identificador de la carpeta del proyecto a la que pertenece, si está en alguna.
    #[serde(default)]
    pub carpeta: Option<String>,
    /// La revisión que otra conversación ha hecho, o está haciendo, de esta.
    #[serde(default)]
    pub revision: Option<Revision>,
    /// Si esta conversación es una revisión, cuál es la revisada.
    #[serde(default)]
    pub revisa_a: Option<ConversacionId>,
    /// De dónde salió la conversación si se creó bifurcando otra.
    #[serde(default)]
    pub bifurcada_de: Option<Bifurcacion>,
    /// En Anthill, los modelos que el coordinador puede dar a los workers.
    #[serde(default)]
    pub anthill: EquipoAnthill,
    /// Si es el hilo de un worker de un hormiguero, cuál y con qué nombre.
    #[serde(default)]
    pub hormiga: Option<Hormiga>,
}

/// En qué punto está la revisión de una conversación.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoRevision {
    /// La revisión está en curso.
    EnCurso,
    /// La revisión está lista.
    Lista,
    /// La revisión ha fallado.
    Fallida,
}

/// La revisión que otra conversación ha hecho, o está haciendo, de esta.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Revision {
    /// La conversación del revisor.
    pub conversacion: ConversacionId,
    /// En qué punto está.
    pub estado: EstadoRevision,
    /// Lo que dijo el revisor, cuando termina.
    pub texto: Option<String>,
    /// Ya se le devolvió al agente.
    pub enviada: bool,
}

/// De dónde salió una conversación bifurcada.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Bifurcacion {
    /// La conversación original.
    pub conversacion: ConversacionId,
    /// El mensaje desde el que se bifurcó, en la original.
    pub mensaje: MensajeId,
}

id!(
    /// Identificador de un grupo de carriles.
    GrupoId,
);

/// Un carril de un multi-run: una conversación con su agente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Carril {
    /// Su conversación.
    pub conversacion: ConversacionId,
    /// La CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
    /// Por qué no llegó a empezar, si falló al prepararse.
    #[serde(default)]
    pub error: Option<String>,
}

/// Un mismo encargo lanzado a varios agentes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GrupoParalelo {
    /// Su identificador.
    pub id: GrupoId,
    /// El proyecto.
    pub espacio: EspacioId,
    /// El título, sacado del encargo.
    pub titulo: String,
    /// El encargo, tal como se escribió.
    pub encargo: String,
    /// Los carriles, en el orden en que se pidieron.
    pub carriles: Vec<Carril>,
    /// Si cada carril trabaja en su worktree.
    pub aislado: bool,
    /// Cuándo se lanzó.
    #[ts(type = "number")]
    pub creado_ms: u64,
}

/// Lo que se pide para un carril.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CarrilPedido {
    /// La CLI.
    pub agente: String,
    /// El modelo.
    pub modelo: Option<String>,
    /// El esfuerzo.
    pub esfuerzo: Option<String>,
}

/// Un límite de uso, tal como lo informa la CLI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LimiteUso {
    /// La ventana, para mostrarla.
    pub etiqueta: String,
    /// Lo usado, de 0 a 100.
    pub usado_pct: Option<u8>,
    /// Cuándo se reinicia, en milisegundos desde 1970.
    #[ts(type = "number | null")]
    pub reinicia_ms: Option<u64>,
    /// Si ya se alcanzó.
    pub alcanzado: bool,
    /// Cuánto dura la ventana, en milisegundos, si se sabe.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub ventana_ms: Option<u64>,
}

/// Dónde se ejecuta una CLI, según lo que eligió el usuario (H10-10).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum DondeEjecutar {
    /// Lo decide AgentForge: Claude, en WSL si está allí; las demás, en Windows.
    #[default]
    Automatico,
    /// En Windows.
    Windows,
    /// En una distro de WSL.
    Wsl {
        /// La distro, como la nombra `wsl -l`.
        distro: String,
    },
}

/// Si se puede usar un proveedor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoProveedor {
    /// Funciona.
    Disponible,
    /// No se sabe todavía.
    SinComprobar,
    /// Falta iniciar sesión.
    SinSesion,
    /// No se encontró.
    SinInstalar,
}

/// Un modelo de un proveedor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModeloInfo {
    /// Lo que se pasa a la CLI.
    pub id: String,
    /// Lo que se muestra.
    pub nombre: String,
    /// Sus niveles de esfuerzo, como los recibe la CLI. Vacío, no se elige.
    #[serde(default)]
    pub esfuerzos: Vec<String>,
    /// El nivel que usa si no se elige otro, si la CLI lo dice.
    #[serde(default)]
    pub esfuerzo_predeterminado: Option<String>,
    /// Si `esfuerzos` es lo que dijo la CLI. Entonces una lista vacía es un dato —no admite esfuerzo— y el
    /// manifiesto no la rellena. Es contabilidad del sondeo: no viaja a la interfaz.
    #[serde(default)]
    #[ts(skip)]
    pub esfuerzos_leidos: bool,
}

/// De dónde salió una lista de modelos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OrigenModelos {
    /// La acaba de dar la CLI.
    Cli,
    /// La última que dio.
    Ultima,
    /// La del manifiesto.
    Manifiesto,
}

/// Identificador de un preset.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PresetId(pub String);

/// Una elección con nombre.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Preset {
    /// Identificador.
    pub id: PresetId,
    /// Su nombre.
    pub nombre: String,
    /// El proveedor.
    pub proveedor: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
}

/// Argumentos adicionales definidos localmente por el usuario para un proveedor (nunca leídos del repositorio).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ArgumentosProveedor {
    /// Proveedor (`"claude"`, `"codex"`, `"opencode"`; `agy` y Openference no admiten argumentos extra).
    pub proveedor: String,
    /// Proyecto al que aplica; `None` significa global para ese proveedor.
    #[serde(default)]
    pub espacio: Option<EspacioId>,
    /// Lista de tokens tal como van a `argv` (sin pasar por un shell).
    #[serde(default)]
    pub argumentos: Vec<String>,
}

/// Con qué CLI y qué modelo se hacen los turnos auxiliares.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModeloAuxiliar {
    /// El identificador de la CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
}

/// Acceso a una ruta.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Acceso {
    /// Lectura.
    Lectura,
    /// Lectura y escritura.
    LecturaEscritura,
}

/// De dónde salió una raíz.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OrigenRaiz {
    /// Del mensaje del usuario.
    Mensaje,
    /// De un diálogo.
    Dialogo,
    /// De una concesión.
    Concesion,
}

/// Estado de la configuración ejecutable de una raíz (Q23).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoConfig {
    /// No tiene configuración ejecutable.
    SinConfiguracion,
    /// La tiene y no se ha cargado.
    SinCargar,
    /// La tiene y el usuario aceptó cargarla.
    Cargada,
    /// La tiene y el usuario prefirió no cargarla.
    Rechazada,
}

/// Una carpeta de una conversación.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Raiz {
    /// Identificador.
    pub id: RaizId,
    /// Ruta canónica.
    pub ruta: String,
    /// Si es un repositorio Git.
    pub es_git: bool,
    /// Acceso.
    pub acceso: Acceso,
    /// Origen.
    pub origen: OrigenRaiz,
    /// Estado de su configuración.
    pub estado_config: EstadoConfig,
    /// Qué configuración ejecutable tiene, en palabras para el aviso.
    #[serde(default)]
    pub elementos_config: Vec<String>,
}

/// Quién escribió un mensaje.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum Autor {
    /// El usuario.
    Usuario,
    /// Un agente.
    Agente {
        /// Proveedor.
        proveedor: String,
        /// Modelo.
        modelo: String,
    },
}

/// Un mensaje. Con `parent_id`, la conversación es un árbol (Q19).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Mensaje {
    /// Identificador.
    pub id: MensajeId,
    /// Mensaje padre.
    pub parent_id: Option<MensajeId>,
    /// Autor.
    pub autor: Autor,
    /// Partes.
    pub partes: Vec<Parte>,
    /// Creación, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub creado_ms: u64,
    /// Lo que consumió su turno, si es de un agente y su CLI lo dijo.
    #[serde(default)]
    pub uso: Option<UsoTurno>,
}

/// Un mensaje del usuario que espera a que termine el turno en curso.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MensajeEnCola {
    /// Su identificador dentro de la cola.
    pub id: String,
    /// El texto, tal como se escribió.
    pub texto: String,
    /// Rutas de los adjuntos. Se leen al entregar, no al encolar.
    pub adjuntos: Vec<String>,
    /// Cuándo se encoló.
    #[ts(type = "number")]
    pub creado_ms: u64,
    /// Por qué no se pudo entregar la última vez, si falló.
    #[serde(default)]
    pub error: Option<String>,
    /// De dónde salió el comando elegido en «/», si lo hubo: la cola lo conserva (`PP-04`).
    #[serde(default)]
    pub origen_comando: Option<OrigenComando>,
}

/// Qué le pasó a un archivo en un turno.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CambioArchivo {
    /// Archivo nuevo, verificado.
    Anadido,
    /// Archivo modificado, verificado.
    Modificado,
    /// Archivo borrado, verificado.
    Eliminado,
    /// Lo dice el agente. Sin Git no se puede verificar.
    Declarado,
}

/// Un archivo del resultado de un turno.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ArchivoCambiado {
    /// Ruta relativa a la raíz.
    pub ruta: String,
    /// Qué le pasó.
    pub cambio: CambioArchivo,
}

/// Lo que cambió un turno en una raíz.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ResultadoRaiz {
    /// La raíz.
    pub raiz: RaizId,
    /// Su ruta en ese momento.
    pub ruta: String,
    /// Si lo verificó Git.
    pub verificado: bool,
    /// Los archivos.
    pub archivos: Vec<ArchivoCambiado>,
    /// Lo que limita este resultado.
    pub nota: Option<String>,
}

/// Estado de la aprobación de una herramienta.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Aprobacion {
    /// No hizo falta.
    NoRequerida,
    /// Espera una decisión.
    Pendiente,
    /// Permitida.
    Permitida,
    /// Rechazada.
    Rechazada,
}

/// Una parte tipada de un mensaje.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum Parte {
    /// Texto.
    Text {
        /// El texto.
        texto: String,
    },
    /// Razonamiento.
    Thinking {
        /// El texto.
        texto: String,
    },
    /// Llamada a una herramienta.
    ToolCall {
        /// Identificador de la llamada.
        id: String,
        /// Nombre de la herramienta.
        herramienta: String,
        /// Resumen para mostrar.
        titulo: String,
        /// Entrada, en JSON.
        entrada: String,
        /// Salida, si ya la hay.
        salida: Option<String>,
        /// Su aprobación.
        aprobacion: Aprobacion,
        /// Si terminó bien. Sin valor, sigue en marcha.
        ok: Option<bool>,
    },
    /// Un archivo cambiado.
    FileChange {
        /// Raíz.
        raiz: RaizId,
        /// Ruta relativa a la raíz.
        ruta: String,
    },
    /// Una tarea delegada.
    Delegation {
        /// La tarea.
        tarea: TareaId,
    },
    /// Una pregunta al usuario.
    Question {
        /// El texto.
        texto: String,
    },
    /// Una petición de permiso resuelta o pendiente.
    Approval {
        /// La petición.
        peticion: AprobacionId,
        /// Una frase con la acción.
        texto: String,
        /// Su estado.
        estado: Aprobacion,
    },
    /// Una carpeta que se añadió a la conversación por el mensaje del usuario.
    RootAdded {
        /// La raíz.
        raiz: RaizId,
        /// Su ruta.
        ruta: String,
    },
    /// Lo que cambió el turno, por raíz.
    TurnResult {
        /// Una entrada por raíz con cambios.
        raices: Vec<ResultadoRaiz>,
        /// Lo que el agente dice haber escrito fuera de las raíces. No se atribuye.
        fuera: Vec<String>,
    },
    /// Un aviso.
    Notice {
        /// El texto.
        texto: String,
    },
    /// Un archivo que el usuario adjuntó a su mensaje. Solo su nombre: el contenido no se guarda.
    Adjunto {
        /// Nombre del archivo.
        nombre: String,
        /// Su tipo.
        tipo_adjunto: crate::attachments::TipoAdjunto,
    },
    /// Un error.
    Error {
        /// El texto.
        texto: String,
    },
    /// El plan que lleva el agente. Como mucho una por mensaje: cada plan nuevo sustituye al anterior.
    Plan {
        /// Los pasos.
        pasos: Vec<PasoPlan>,
    },
}

/// En qué punto está un paso del plan de un agente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoPaso {
    /// Aún no empezó.
    Pendiente,
    /// En marcha.
    EnCurso,
    /// Terminado.
    Hecho,
}

/// Un paso del plan de un agente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasoPlan {
    /// Qué hay que hacer.
    pub texto: String,
    /// En qué punto está.
    pub estado: EstadoPaso,
}

/// Estado de una tarea.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoTarea {
    /// Espera a las tareas de las que depende.
    Esperando,
    /// En cola.
    EnCola,
    /// En marcha.
    EnCurso,
    /// Terminada.
    Terminada,
    /// Falló.
    Fallida,
    /// Cancelada.
    Cancelada,
}

/// Una tarea delegada.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Tarea {
    /// Identificador.
    pub id: TareaId,
    /// Conversación.
    pub conversacion: ConversacionId,
    /// Tarea padre.
    pub padre: Option<TareaId>,
    /// Profundidad en el árbol.
    pub profundidad: u32,
    /// Agente.
    pub agente: String,
    /// Raíces a las que accede.
    pub raices: Vec<RaizId>,
    /// Estado.
    pub estado: EstadoTarea,
    /// Encargo.
    pub encargo: String,
    /// Resultado, al terminar.
    pub resultado: Option<Resultado>,
    /// La conversación que la delegó.
    pub orquestador: ConversacionId,
    /// Las tareas que deben terminar bien antes de empezar.
    #[serde(default)]
    pub depende_de: Vec<TareaId>,
    /// El worktree que se creó para ella.
    #[serde(default)]
    pub worktree: Option<String>,
    /// La carpeta de la que se está creando su worktree. Mientras tanto, no empieza.
    #[serde(default)]
    pub worktree_pendiente: Option<String>,
    /// Lo que entregó el worker con `submit_result`.
    #[serde(default)]
    pub entregado: Option<String>,
    /// Si su orquestador ya recibió el resultado.
    #[serde(default)]
    pub notificada: bool,
    /// Por qué está así, si no es lo normal.
    #[serde(default)]
    pub nota: Option<String>,
    /// Si el usuario pidió push en su mensaje al orquestador (Q24).
    #[serde(default)]
    pub push_permitido: bool,
    /// El nombre de su rol.
    #[serde(default)]
    pub rol: Option<String>,
    /// Las instrucciones de su rol al delegarla: si se reanuda, se le dicen las mismas.
    #[serde(default)]
    pub instrucciones_rol: Option<String>,
    /// Creación, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub creada_ms: u64,
}

/// Resultado de una tarea: lo verificado, separado de lo que dice el agente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Resultado {
    /// Lo que verificó el motor.
    pub hechos: Vec<String>,
    /// Lo que dice el agente.
    pub declarado: String,
}

/// Efecto de una concesión. Evaluación: `deny` → `ask` → `allow` → valor del modo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Efecto {
    /// Permitir.
    Allow,
    /// Preguntar.
    Ask,
    /// Rechazar. Siempre gana.
    Deny,
}

/// A qué se aplica una concesión.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum Sujeto {
    /// Una herramienta, como `Edit` o `mcp:servidor:*`.
    Herramienta {
        /// Nombre o patrón.
        patron: String,
    },
    /// Un comando.
    Comando {
        /// Comando exacto o prefijo.
        patron: String,
    },
    /// Una ruta.
    Ruta {
        /// Ruta canónica.
        ruta: String,
        /// Acceso.
        acceso: Acceso,
    },
}

/// Cuánto dura una concesión.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum Alcance {
    /// Una vez.
    UnaVez,
    /// Esta conversación.
    Conversacion,
    /// Siempre.
    Siempre,
}

/// A qué CLIs se aplica una concesión.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum Ambito {
    /// Todas.
    Todas,
    /// Una en concreto.
    Cli {
        /// Identificador del proveedor.
        proveedor: String,
    },
}

/// El único concepto de permiso (§3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Concesion {
    /// Identificador.
    pub id: ConcesionId,
    /// Efecto.
    pub efecto: Efecto,
    /// Sujeto.
    pub sujeto: Sujeto,
    /// Alcance.
    pub alcance: Alcance,
    /// Ámbito.
    pub ambito: Ambito,
    /// Con alcance de conversación, cuál.
    pub conversacion: Option<ConversacionId>,
    /// Huella de un MCP: si el servidor cambia, se vuelve a preguntar.
    pub huella_mcp: Option<String>,
}

id!(
    /// Identificador de una nota, un todo o un plan.
    ConocimientoId,
);

/// Qué es una entrada del conocimiento de un proyecto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TipoConocimiento {
    /// Una nota en Markdown.
    Nota,
    /// Un todo: un título y si está hecho.
    Todo,
    /// Un plan en Markdown.
    Plan,
}

/// Una nota, un todo o un plan de un proyecto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Conocimiento {
    /// Vacío al crearla: lo pone el núcleo.
    pub id: ConocimientoId,
    /// El proyecto.
    pub espacio: EspacioId,
    /// Nota, todo o plan.
    pub tipo: TipoConocimiento,
    /// El título. En un todo, es el propio todo.
    pub titulo: String,
    /// El texto, en Markdown. Vacío en un todo.
    pub texto: String,
    /// Solo en un todo: si está hecho.
    #[serde(default)]
    pub hecho: bool,
    /// La CLI que la escribió. Sin valor, la escribió el usuario.
    #[serde(default)]
    pub agente: Option<String>,
    /// Cuándo se creó.
    #[ts(type = "number")]
    pub creado_ms: u64,
    /// Cuándo se cambió por última vez. Sirve para detectar que otro la cambió mientras se editaba.
    #[ts(type = "number")]
    pub actualizado_ms: u64,
}

/// Una rama de un repositorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RamaGit {
    /// El nombre corto: `main`, `origin/main`.
    pub nombre: String,
    /// Es la rama en la que está la carpeta.
    pub actual: bool,
    /// Es de un remoto.
    pub remota: bool,
}

/// Un worktree de un repositorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorktreeGit {
    /// Su carpeta.
    pub ruta: String,
    /// Su rama. Sin valor si está en un commit suelto.
    pub rama: Option<String>,
    /// Es la carpeta principal del repositorio.
    pub principal: bool,
}

/// Un commit, lo justo para listarlo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CommitGit {
    /// El hash completo.
    pub hash: String,
    /// La primera línea del mensaje.
    pub asunto: String,
    /// El autor.
    pub autor: String,
    /// Cuándo, en milisegundos.
    #[ts(type = "number")]
    pub fecha_ms: u64,
}

/// Qué le pasa a un archivo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CambioGit {
    /// Archivo nuevo añadido.
    Anadido,
    /// Archivo con contenido o tipo modificado.
    Modificado,
    /// Archivo eliminado.
    Eliminado,
    /// Archivo que cambió de nombre o ruta.
    Renombrado,
    /// Archivo que todavía no está en el índice.
    SinSeguir,
}

/// Un archivo con cambios.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ArchivoGit {
    /// Su ruta dentro del repositorio, con `/`.
    pub ruta: String,
    /// La ruta anterior, si se renombró.
    pub ruta_anterior: Option<String>,
    /// Su cambio ya preparado para el commit.
    pub preparado: Option<CambioGit>,
    /// Su cambio aún sin preparar.
    pub sin_preparar: Option<CambioGit>,
    /// Está en conflicto.
    pub conflicto: bool,
}

/// El estado de un repositorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EstadoGit {
    /// La rama. Sin valor en un commit suelto.
    pub rama: Option<String>,
    /// Commits que lleva de ventaja sobre su rama remota, si la tiene.
    pub por_delante: u32,
    /// Commits que lleva de retraso.
    pub por_detras: u32,
    /// Los archivos con cambios, por ruta.
    pub archivos: Vec<ArchivoGit>,
}

/// Un stash guardado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StashGit {
    /// Su posición: 0 es el más reciente.
    pub indice: u32,
    /// Su mensaje.
    pub mensaje: String,
}

id!(
    /// Identificador de un servidor MCP del usuario.
    ServidorMcpId,
);

/// Cómo se llega a un servidor MCP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum TransporteMcp {
    /// Un proceso que la CLI lanza en esta máquina.
    Local {
        /// El programa.
        comando: String,
        /// Sus argumentos.
        args: Vec<String>,
        /// Variables de entorno, por nombre.
        env: std::collections::BTreeMap<String, String>,
    },
    /// Un servidor al que la CLI se conecta por HTTP.
    Remoto {
        /// La dirección, `http://` o `https://`.
        url: String,
        /// Cabeceras, por nombre.
        cabeceras: std::collections::BTreeMap<String, String>,
    },
}

/// Un servidor MCP que el usuario da a sus agentes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServidorMcp {
    /// Vacío al crearlo: lo pone el núcleo.
    pub id: ServidorMcpId,
    /// El nombre con el que lo ve la CLI. Minúsculas, cifras, `-` y `_`; de 1 a 32 caracteres.
    pub nombre: String,
    /// Cómo se llega a él.
    pub transporte: TransporteMcp,
    /// Si se inyecta. Apagado se conserva, pero no llega a ninguna CLI.
    pub activo: bool,
    /// El proyecto al que pertenece. Sin valor, vale en todos.
    #[serde(default)]
    pub espacio: Option<EspacioId>,
}

/// A qué pasar cuando una CLI llega a su límite de uso.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModeloReserva {
    /// La CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
}

id!(
    /// Identificador de una tarea programada.
    ProgramadaId,
);

/// Lo que pasó la última vez que se ejecutó una tarea programada.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EjecucionProgramada {
    /// Cuándo.
    #[ts(type = "number")]
    pub cuando_ms: u64,
    /// La conversación que abrió, si llegó a abrirla.
    pub conversacion: Option<ConversacionId>,
    /// Por qué no se pudo lanzar, si falló.
    pub error: Option<String>,
}

/// Un encargo que se ejecuta solo, según un horario.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TareaProgramada {
    /// Vacío al crearla: lo pone el núcleo.
    pub id: ProgramadaId,
    /// Su nombre.
    pub nombre: String,
    /// El proyecto en cuya carpeta se ejecuta.
    pub espacio: EspacioId,
    /// El encargo.
    pub texto: String,
    /// La CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado.
    pub modelo: Option<String>,
    /// El modo de permisos de la conversación que abre. Nunca Acceso total.
    pub modo: ModoPermisos,
    /// Cuándo.
    pub horario: crate::schedule::Horario,
    /// Si está encendida.
    pub activa: bool,
    /// La próxima ejecución. La calcula el núcleo.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub proxima_ms: Option<u64>,
    /// La última ejecución.
    #[serde(default)]
    pub ultima: Option<EjecucionProgramada>,
}

/// Si una parada es lo que hay que entender primero o solo contexto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EtiquetaParada {
    /// Lo que hay que entender primero.
    Clave,
    /// Solo contexto.
    Contexto,
}

/// El trozo de un archivo que enseña una parada. Las líneas son del archivo de después.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FragmentoParada {
    /// Relativa a la raíz, con `/`.
    pub ruta: String,
    /// Primera línea, desde 1.
    pub desde: u32,
    /// Última línea, incluida.
    pub hasta: u32,
}

/// Un paso del recorrido.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Parada {
    /// Título corto.
    pub titulo: String,
    /// Qué pasa en este paso.
    pub explicacion: String,
    /// Clave o contexto.
    pub etiqueta: EtiquetaParada,
    /// Los fragmentos que enseña.
    pub fragmentos: Vec<FragmentoParada>,
}

/// La explicación ordenada de un diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Recorrido {
    /// Las paradas, en el orden en que se leen.
    pub paradas: Vec<Parada>,
    /// Archivos del diff que ninguna parada cubre. Los calcula el núcleo, no el modelo.
    pub sin_cubrir: Vec<String>,
    /// El diff ha cambiado desde que se generó. Lo pone la fase OC-71.
    #[serde(default)]
    pub desactualizado: bool,
}

/// Dónde vive una skill.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AmbitoSkill {
    /// Global para toda la aplicación.
    Global,
    /// Del proyecto en el que está abierta la conversación.
    Proyecto,
}

/// Una skill instalada, sin su cuerpo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Skill {
    /// El nombre, que es también el de su carpeta.
    pub nombre: String,
    /// Una línea que dice para qué sirve.
    pub descripcion: String,
    /// Global o de un proyecto.
    pub ambito: AmbitoSkill,
}

/// Lo que se guarda al crear o editar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkillDraft {
    /// El nombre.
    pub nombre: String,
    /// La descripción.
    pub descripcion: String,
    /// Las instrucciones, tal cual.
    pub instrucciones: String,
    /// Dónde vive.
    pub ambito: AmbitoSkill,
}

/// Una skill que se puede instalar desde un catálogo Git.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkillCatalogItem {
    /// El nombre que tendrá.
    pub nombre: String,
    /// Su descripción.
    pub descripcion: String,
    /// Su carpeta dentro del catálogo, relativa: `skills/revision`.
    pub carpeta: String,
}

/// Un repositorio de GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RepositorioGitHub {
    /// `propietario/nombre`.
    pub nombre: String,
    /// Su dirección.
    pub url: String,
}

/// Un issue o una pull request, lo justo para una lista.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ItemGitHub {
    /// El número.
    #[ts(type = "number")]
    pub numero: u64,
    /// El título.
    pub titulo: String,
    /// `OPEN`, `CLOSED` o `MERGED`, tal como lo da `gh`.
    pub estado: String,
    /// El usuario que lo abrió.
    pub autor: String,
    /// La fecha ISO 8601, tal cual.
    pub actualizado: String,
    /// Su dirección.
    pub url: String,
    /// Solo en pull requests.
    pub borrador: bool,
    /// Solo en pull requests: la rama de la que sale.
    pub rama: Option<String>,
    /// Solo en pull requests: la rama a la que va.
    pub base: Option<String>,
}

/// Un issue o una pull request con su cuerpo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DetalleGitHub {
    /// El número.
    #[ts(type = "number")]
    pub numero: u64,
    /// El título.
    pub titulo: String,
    /// El cuerpo en Markdown. Vacío si no tiene.
    pub cuerpo: String,
    /// `OPEN`, `CLOSED` o `MERGED`.
    pub estado: String,
    /// Quién lo abrió.
    pub autor: String,
    /// Su dirección.
    pub url: String,
    /// Cuántos comentarios tiene.
    pub comentarios: u32,
    /// Solo en pull requests: la rama de la que sale.
    pub rama: Option<String>,
    /// Solo en pull requests: la rama a la que va.
    pub base: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ida_y_vuelta<T>(valor: &T) -> serde_json::Value
    where
        T: Serialize + serde::de::DeserializeOwned + PartialEq + std::fmt::Debug,
    {
        let json = serde_json::to_string(valor).unwrap();
        assert_eq!(&serde_json::from_str::<T>(&json).unwrap(), valor);
        serde_json::from_str(&json).unwrap()
    }

    fn conversacion() -> Conversacion {
        Conversacion {
            id: ConversacionId("c".into()),
            espacio: EspacioId("e".into()),
            titulo: "t".into(),
            titulo_manual: false,
            raices: vec![Raiz {
                id: RaizId("r".into()),
                ruta: "D:\\Apps".into(),
                es_git: false,
                acceso: Acceso::LecturaEscritura,
                origen: OrigenRaiz::Mensaje,
                estado_config: EstadoConfig::SinConfiguracion,
                elementos_config: vec![],
            }],
            forma_trabajo: FormaTrabajo::default(),
            modo_permisos: ModoPermisos::default(),
            agente: "claude".into(),
            modelo: None,
            esfuerzo: None,
            sin_ver: false,
            fijada: false,
            archivada: false,
            tarea: None,
            equipo: Equipo::default(),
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
            anthill: EquipoAnthill::default(),
            hormiga: None,
            preajuste_permisos: None,
            agente_sesion: None,
        }
    }

    #[test]
    fn legacy_conversations_without_native_preset_fields_load() {
        let mut value = serde_json::to_value(conversacion()).unwrap();
        value.as_object_mut().unwrap().remove("preajuste_permisos");
        value.as_object_mut().unwrap().remove("agente_sesion");

        let loaded: Conversacion = serde_json::from_value(value).unwrap();

        assert_eq!(loaded.preajuste_permisos, None);
        assert_eq!(loaded.agente_sesion, None);
    }

    #[test]
    fn a_message_tree_round_trips_with_all_its_parts() {
        let mensaje = Mensaje {
            id: MensajeId("m2".into()),
            parent_id: Some(MensajeId("m1".into())),
            autor: Autor::Agente {
                proveedor: "claude".into(),
                modelo: "haiku".into(),
            },
            partes: vec![
                Parte::Text { texto: "a".into() },
                Parte::Thinking { texto: "b".into() },
                Parte::ToolCall {
                    id: "t1".into(),
                    herramienta: "Edit".into(),
                    titulo: "Editar a.rs".into(),
                    entrada: "{}".into(),
                    salida: None,
                    aprobacion: Aprobacion::Pendiente,
                    ok: None,
                },
                Parte::FileChange {
                    raiz: RaizId("r".into()),
                    ruta: "a.rs".into(),
                },
                Parte::Delegation {
                    tarea: TareaId("t".into()),
                },
                Parte::Question { texto: "c".into() },
                Parte::RootAdded {
                    raiz: RaizId("r".into()),
                    ruta: "D:\\Apps".into(),
                },
                Parte::TurnResult {
                    raices: vec![ResultadoRaiz {
                        raiz: RaizId("r".into()),
                        ruta: "D:\\Apps".into(),
                        verificado: false,
                        archivos: vec![ArchivoCambiado {
                            ruta: "a.rs".into(),
                            cambio: CambioArchivo::Declarado,
                        }],
                        nota: Some("sin Git".into()),
                    }],
                    fuera: vec!["E:\\b.txt".into()],
                },
                Parte::Notice { texto: "d".into() },
                Parte::Adjunto {
                    nombre: "a.png".into(),
                    tipo_adjunto: crate::attachments::TipoAdjunto::Imagen,
                },
                Parte::Error { texto: "e".into() },
                Parte::Plan {
                    pasos: vec![PasoPlan {
                        texto: "Leer".into(),
                        estado: EstadoPaso::EnCurso,
                    }],
                },
            ],
            creado_ms: 1,
            uso: None,
        };
        let json = ida_y_vuelta(&mensaje);
        assert_eq!(json["parent_id"], "m1");
        assert_eq!(json["partes"][2]["tipo"], "tool_call");
        assert_eq!(json["partes"][11]["pasos"][0]["estado"], "en_curso");
    }

    #[test]
    fn a_conversation_defaults_to_ask_and_direct() {
        assert_eq!(ModoPermisos::default(), ModoPermisos::Preguntar);
        assert_eq!(FormaTrabajo::default(), FormaTrabajo::Directo);
        let conversacion = conversacion();
        let json = ida_y_vuelta(&conversacion);
        assert_eq!(json["modo_permisos"], "preguntar");
        assert!(json.get("trabajadores").is_none());
        // Una guardada antes de los roles se lee con sus CLIs, para pasarlas al equipo.
        let mut antigua = json;
        antigua.as_object_mut().unwrap().remove("equipo");
        antigua["trabajadores"] = serde_json::json!(["codex"]);
        let antigua: Conversacion = serde_json::from_value(antigua).unwrap();
        assert_eq!(antigua.trabajadores, ["codex"]);
        assert_eq!(antigua.equipo, Equipo::default());
    }

    #[test]
    fn anthill_is_the_third_work_mode() {
        assert_eq!(
            serde_json::to_string(&FormaTrabajo::Anthill).unwrap(),
            "\"anthill\""
        );
        // Una guardada antes de Anthill se lee con su equipo de workers vacío y sin hormiga.
        let mut json = serde_json::to_value(conversacion()).unwrap();
        let object = json.as_object_mut().unwrap();
        object.remove("anthill");
        object.remove("hormiga");
        let antigua: Conversacion = serde_json::from_value(json).unwrap();
        assert_eq!(antigua.anthill, EquipoAnthill::default());
        assert_eq!(antigua.hormiga, None);
    }

    #[test]
    fn a_grant_and_a_task_round_trip() {
        let concesion = Concesion {
            id: ConcesionId("g".into()),
            efecto: Efecto::Deny,
            sujeto: Sujeto::Ruta {
                ruta: "D:\\Apps".into(),
                acceso: Acceso::Lectura,
            },
            alcance: Alcance::Conversacion,
            ambito: Ambito::Cli {
                proveedor: "codex".into(),
            },
            conversacion: None,
            huella_mcp: None,
        };
        assert_eq!(ida_y_vuelta(&concesion)["sujeto"]["tipo"], "ruta");

        let tarea = Tarea {
            id: TareaId("t".into()),
            conversacion: ConversacionId("c".into()),
            padre: None,
            profundidad: 0,
            agente: "claude".into(),
            raices: vec![],
            estado: EstadoTarea::Terminada,
            encargo: "x".into(),
            resultado: Some(Resultado {
                hechos: vec!["1 archivo cambiado".into()],
                declarado: "listo".into(),
            }),
            orquestador: ConversacionId("o".into()),
            depende_de: vec![TareaId("t0".into())],
            worktree: None,
            worktree_pendiente: None,
            entregado: None,
            notificada: false,
            nota: None,
            push_permitido: false,
            rol: Some("QA".into()),
            instrucciones_rol: None,
            creada_ms: 1,
        };
        assert_eq!(ida_y_vuelta(&tarea)["resultado"]["declarado"], "listo");
    }

    #[test]
    fn a_fallback_model_round_trips() {
        let reserva = ModeloReserva {
            agente: "codex".into(),
            modelo: Some("gpt-4".into()),
        };
        let json = ida_y_vuelta(&reserva);
        assert_eq!(json["agente"], "codex");
        assert_eq!(json["modelo"], "gpt-4");
    }

    #[test]
    fn a_scheduled_task_round_trips() {
        let tarea = TareaProgramada {
            id: ProgramadaId("p1".into()),
            nombre: "Revisar".into(),
            espacio: EspacioId("e1".into()),
            texto: "Revisa los logs".into(),
            agente: "codex".into(),
            modelo: None,
            modo: ModoPermisos::Preguntar,
            horario: crate::schedule::Horario::Una { cuando_ms: 50000 },
            activa: true,
            proxima_ms: Some(12345),
            ultima: Some(EjecucionProgramada {
                cuando_ms: 10000,
                conversacion: Some(ConversacionId("c1".into())),
                error: None,
            }),
        };
        let json = ida_y_vuelta(&tarea);
        assert_eq!(json["nombre"], "Revisar");
        assert_eq!(json["activa"], true);
    }

    #[test]
    fn a_fork_reference_round_trips() {
        let bifurcacion = Bifurcacion {
            conversacion: ConversacionId("c1".into()),
            mensaje: MensajeId("m1".into()),
        };
        let json = ida_y_vuelta(&bifurcacion);
        assert_eq!(json["conversacion"], "c1");
        assert_eq!(json["mensaje"], "m1");
    }

    #[test]
    fn a_walkthrough_round_trips() {
        let recorrido = Recorrido {
            paradas: vec![Parada {
                titulo: "Inicio".into(),
                explicacion: "Punto de entrada".into(),
                etiqueta: EtiquetaParada::Clave,
                fragmentos: vec![FragmentoParada {
                    ruta: "src/main.rs".into(),
                    desde: 1,
                    hasta: 10,
                }],
            }],
            sin_cubrir: vec!["README.md".into()],
            desactualizado: false,
        };
        let json = ida_y_vuelta(&recorrido);
        assert_eq!(json["paradas"][0]["titulo"], "Inicio");
        assert_eq!(json["paradas"][0]["etiqueta"], "clave");
        assert_eq!(json["sin_cubrir"][0], "README.md");
    }

    #[test]
    fn skills_round_trip() {
        let skill = Skill {
            nombre: "revision".into(),
            descripcion: "Revisa cambios".into(),
            ambito: AmbitoSkill::Global,
        };
        let json = ida_y_vuelta(&skill);
        assert_eq!(json["nombre"], "revision");
        assert_eq!(json["ambito"], "global");

        let draft = SkillDraft {
            nombre: "test".into(),
            descripcion: "Desc".into(),
            instrucciones: "Inst".into(),
            ambito: AmbitoSkill::Proyecto,
        };
        let json_draft = ida_y_vuelta(&draft);
        assert_eq!(json_draft["nombre"], "test");
        assert_eq!(json_draft["ambito"], "proyecto");

        let item = SkillCatalogItem {
            nombre: "catalog-skill".into(),
            descripcion: "Desc catálogo".into(),
            carpeta: "skills/catalog-skill".into(),
        };
        let json_item = ida_y_vuelta(&item);
        assert_eq!(json_item["nombre"], "catalog-skill");
        assert_eq!(json_item["carpeta"], "skills/catalog-skill");
    }

    #[test]
    fn github_items_round_trip() {
        let repo = RepositorioGitHub {
            nombre: "owner/repo".into(),
            url: "https://github.com/owner/repo".into(),
        };
        let json_repo = ida_y_vuelta(&repo);
        assert_eq!(json_repo["nombre"], "owner/repo");

        let item = ItemGitHub {
            numero: 42,
            titulo: "Un bug".into(),
            estado: "OPEN".into(),
            autor: "alice".into(),
            actualizado: "2026-11-15T12:00:00Z".into(),
            url: "https://github.com/owner/repo/issues/42".into(),
            borrador: false,
            rama: None,
            base: None,
        };
        let json_item = ida_y_vuelta(&item);
        assert_eq!(json_item["numero"], 42);

        let detalle = DetalleGitHub {
            numero: 42,
            titulo: "Un bug".into(),
            cuerpo: "Descripción del bug".into(),
            estado: "OPEN".into(),
            autor: "alice".into(),
            url: "https://github.com/owner/repo/issues/42".into(),
            comentarios: 3,
            rama: None,
            base: None,
        };
        let json_detalle = ida_y_vuelta(&detalle);
        assert_eq!(json_detalle["cuerpo"], "Descripción del bug");
        assert_eq!(json_detalle["comentarios"], 3);
    }

    #[test]
    fn the_anthill_view_round_trips_with_all_its_parts() {
        let vista = Vista {
            hasta_seq: 3,
            actualizado_ms: 5,
            objetivo: ObjetivoVista {
                titulo: "Prueba".into(),
                linea: "lo que pidió el usuario".into(),
            },
            resumen: "Vista de prueba: un hilo con su tramo, una atención, un hito y un riesgo."
                .into(),
            hilos: vec![HiloVista {
                id: "hilo-1".into(),
                titulo: "Primer hilo".into(),
                objetivo: "hacer la prueba".into(),
                ahora: "espera".into(),
                estado: EstadoTramo::Activo,
                tramos: vec!["tramo-1".into()],
            }],
            tramos: vec![TramoVista {
                id: "tramo-1".into(),
                titulo: "Tramo de prueba".into(),
                responsables: vec!["parser".into()],
                estado: EstadoTramo::Activo,
                nota: "publicó su encargo".into(),
                refs: vec![RefVista {
                    apunta: ApuntaVista::Seq { seq: 1 },
                    sin_verificar: false,
                }],
            }],
            atencion: vec![AtencionVista {
                id: "at-1".into(),
                tipo: TipoAtencion::Aviso,
                gravedad: Gravedad::Baja,
                titulo: "Aviso de prueba".into(),
                por_que: "para verlo pintado".into(),
                refs: vec![RefVista {
                    apunta: ApuntaVista::Miembro {
                        miembro: "coordinator".into(),
                    },
                    sin_verificar: false,
                }],
            }],
            hitos: vec![NotaVista {
                id: "hito-1".into(),
                texto: "Hito de prueba".into(),
                refs: vec![RefVista {
                    apunta: ApuntaVista::Seq { seq: 1 },
                    sin_verificar: true,
                }],
            }],
            riesgos: vec![NotaVista {
                id: "riesgo-1".into(),
                texto: "Riesgo de prueba".into(),
                refs: vec![RefVista {
                    apunta: ApuntaVista::Miembro {
                        miembro: "nadie".into(),
                    },
                    sin_verificar: true,
                }],
            }],
        };
        let json = ida_y_vuelta(&vista);
        assert_eq!(json["objetivo"]["titulo"], "Prueba");
        assert_eq!(json["hilos"][0]["estado"], "activo");
        assert_eq!(json["tramos"][0]["responsables"][0], "parser");
        // Las referencias van planas: una es {"seq":N} y otra {"miembro":"…"}.
        assert_eq!(json["tramos"][0]["refs"][0]["seq"], 1);
        assert_eq!(json["atencion"][0]["tipo"], "aviso");
        assert_eq!(json["atencion"][0]["refs"][0]["miembro"], "coordinator");
        assert_eq!(json["hitos"][0]["refs"][0]["sin_verificar"], true);
        assert_eq!(json["riesgos"][0]["refs"][0]["miembro"], "nadie");

        // La vista viaja dentro del hormiguero, y uno guardado antes de la 20a se lee sin ella.
        let hormiguero = Hormiguero {
            id: HormigueroId("h".into()),
            coordinador: ConversacionId("c".into()),
            titulo: "prueba".into(),
            miembros: Vec::new(),
            canales: Vec::new(),
            cabeza: 3,
            terminado: false,
            vista: Some(vista),
            creado_ms: 1,
        };
        let json = ida_y_vuelta(&hormiguero);
        assert_eq!(json["vista"]["hasta_seq"], 3);
        let mut viejo = json;
        viejo.as_object_mut().unwrap().remove("vista");
        let viejo: Hormiguero = serde_json::from_value(viejo).unwrap();
        assert_eq!(viejo.vista, None);

        // El papel del narrador, y el modelo del narrador del equipo.
        assert_eq!(
            serde_json::to_string(&PapelMiembro::Narrador).unwrap(),
            "\"narrador\""
        );
        let equipo = EquipoAnthill {
            modelos: Vec::new(),
            narrador: Some(ModeloWorker {
                agente: "claude".into(),
                modelo: None,
                esfuerzo: None,
            }),
        };
        assert_eq!(ida_y_vuelta(&equipo)["narrador"]["agente"], "claude");
        let sin_narrador: EquipoAnthill = serde_json::from_value(serde_json::json!({
            "modelos": []
        }))
        .unwrap();
        assert_eq!(sin_narrador.narrador, None);
    }
}
