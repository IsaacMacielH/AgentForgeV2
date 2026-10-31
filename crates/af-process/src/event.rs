//! Los eventos que emite un proceso supervisado y la forma en que termina.
//!
//! # Garantías
//!
//! Las garantías por líneas siguientes describen Pipes. Las de PTY se detallan abajo.
//!
//! Son parte del contrato: quien consume [`ProcessEvent`]s puede apoyarse en ellas y quien implementa
//! `spawn` debe cumplirlas.
//!
//! 1. **Arranque.** Si [`spawn`](crate::spawn()) devuelve `Ok`, el primer evento es
//!    [`ProcessEvent::Started`], una sola vez. Si falla, devuelve `Err` y no hay eventos.
//! 2. **Orden por flujo.** Las líneas de un mismo flujo llegan en el orden en que el proceso las escribió:
//!    [`Stdout`](ProcessEvent::Stdout) con [`Stdout`](ProcessEvent::Stdout) y
//!    [`Stderr`](ProcessEvent::Stderr) con [`Stderr`](ProcessEvent::Stderr). Un
//!    [`LineTooLong`](ProcessEvent::LineTooLong) ocupa el lugar de la línea que descartó. **Entre
//!    flujos no hay orden**: dos tareas independientes los leen, así que una línea de stderr puede
//!    llegar antes o después de una de stdout que el proceso escribió antes.
//! 3. **`Exited` es siempre el último.** Se emite exactamente una vez y nada llega después: tras él el
//!    canal se cierra. Vale también cuando algo falla por el camino: un lector que da error, un timeout, una
//!    cancelación, un `kill` o un proceso que sale por sí solo.
//! 4. **Nada se pierde antes de `Exited`.** Las líneas que el proceso escribió antes de salir se
//!    entregan antes de `Exited`: tras salir el hijo raíz se vacían los dos pipes. Si un descendiente
//!    los mantiene abiertos más allá de [`kill_grace`](crate::ProcessLimits::kill_grace), se mata el
//!    árbol y entonces se emite `Exited`.
//! 5. **Contrapresión.** El canal es acotado: un consumidor lento frena la lectura de los pipes (y con
//!    ella al proceso) en lugar de acumular memoria. Si el consumidor suelta el receptor, los eventos
//!    se descartan, pero el proceso sigue supervisado: sus límites se aplican y
//!    [`wait`](crate::ProcessHandle::wait) y [`kill`](crate::ProcessHandle::kill) siguen funcionando.
//!
//! Las líneas son bytes ([`Line`]): el crate no interpreta la salida del proceso. Quien la consume decide
//! si la decodifica con pérdida (el log crudo) o de forma estricta (un evento JSON).

//! En PTY, `Started` primero y `Exited` último conservan su orden, pero la salida es
//! `PtyOutput`: bytes del master combinados, sin framing ni decodificación. ConPTY
//! emula la consola y produce UTF-8/VT; no promete conservar bytes inválidos escritos
//! por el programa antes de esa emulación. El transporte sí conserva sus bytes.
//! Tras salir el raíz se drena durante `kill_grace` (o la gracia de detención, menor).
//! Al vencer se mata el árbol y se descarta solo salida que no quepa mientras se
//! cierra el terminal; esto permite terminar con el consumidor parado. `wait` se
//! publica tras recoger recursos/hilos del backend y antes de encolar `Exited`.
//!
use std::borrow::Cow;
use std::fmt;
use std::str::Utf8Error;
use std::time::Duration;

/// Uno de los dos flujos de salida de un proceso.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Stream {
    /// La salida estándar.
    Stdout,
    /// La salida de error.
    Stderr,
}

/// Una línea de la salida de un proceso, **sin su terminador**: se quitan el `\n` y el `\r` que lo
/// precede, si lo hay (los CLIs de Windows escriben `\r\n`). Una línea vacía es una `Line` vacía.
///
/// Guarda los bytes tal cual: no tiene por qué ser UTF-8. Se decodifica con
/// [`to_string_lossy`](Self::to_string_lossy) para mostrarla y con [`as_str`](Self::as_str) cuando se
/// necesita una decodificación estricta.
///
/// Su `Debug` solo muestra la longitud: la salida de un agente puede contener prompts y respuestas, que
/// no deben acabar en un log por un `{:?}` descuidado.
#[derive(Clone, Default, PartialEq, Eq, Hash)]
pub struct Line(Vec<u8>);

impl Line {
    /// Crea una línea a partir de sus bytes (sin terminador).
    #[must_use]
    pub fn new(bytes: impl Into<Vec<u8>>) -> Self {
        Self(bytes.into())
    }

    /// Los bytes de la línea.
    #[must_use]
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    /// Consume la línea y devuelve sus bytes.
    #[must_use]
    pub fn into_bytes(self) -> Vec<u8> {
        self.0
    }

    /// Cuántos bytes tiene.
    #[must_use]
    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// `true` si es una línea vacía.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// La línea como texto, si es UTF-8 válido. Es la decodificación estricta que necesita un parser
    /// JSON.
    ///
    /// # Errors
    ///
    /// [`Utf8Error`] si los bytes no son UTF-8 válido.
    pub fn as_str(&self) -> Result<&str, Utf8Error> {
        std::str::from_utf8(&self.0)
    }

    /// La línea como texto, sustituyendo los bytes inválidos por `U+FFFD`. Es la decodificación del
    /// log crudo.
    #[must_use]
    pub fn to_string_lossy(&self) -> Cow<'_, str> {
        String::from_utf8_lossy(&self.0)
    }
}

impl fmt::Debug for Line {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Line(<{} bytes>)", self.0.len())
    }
}

/// Algo que ocurrió en un proceso supervisado. Las garantías de orden están en la
/// [documentación del módulo](self#garantías).
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum ProcessEvent {
    /// El proceso arrancó. Es siempre el primer evento y llega una sola vez.
    Started {
        /// El pid del hijo raíz.
        pid: u32,
    },
    /// Una línea de stdout.
    Stdout(Line),
    /// Bytes intactos del terminal; combina stdout y stderr sin delimitar líneas.
    PtyOutput(PtyChunk),
    /// Una línea de stderr.
    Stderr(Line),
    /// Una línea superó [`max_line_bytes`](crate::ProcessLimits::max_line_bytes) y se descartó entera
    /// (hasta su `\n`) sin guardarla en memoria. Se emite cuando termina la línea descartada, o al
    /// final del flujo si este se cierra sin `\n`, y ocupa su lugar en el orden del flujo.
    LineTooLong {
        /// En qué flujo ocurrió.
        stream: Stream,
        /// Cuántos bytes tenía la línea descartada, sin contar el terminador.
        bytes: u64,
    },
    /// El proceso terminó. Es siempre el último evento: ver la garantía 3 en la
    /// [documentación del módulo](self#garantías).
    Exited(ExitInfo),
}

/// Qué timeout agotó un proceso. Son los de [`ProcessLimits`](crate::ProcessLimits).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum TimeoutKind {
    /// El tiempo total desde el arranque ([`wall_timeout`](crate::ProcessLimits::wall_timeout)).
    Wall,
    /// Demasiado tiempo sin ningún byte de salida ([`idle_timeout`](crate::ProcessLimits::idle_timeout)).
    Idle,
}

/// Por qué terminó un proceso.
///
/// Distingue la causa de la salida, que el código de salida no puede dar: en Windows, matar el árbol
/// hace que el hijo raíz salga con el código 1, y eso **no** es un fallo del agente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ExitReason {
    /// Terminó por sí solo, con éxito o con error: el código de salida lo dice.
    Normal,
    /// Lo detuvo un timeout, que se resuelve con la cancelación escalonada (haya o no hecho falta
    /// matarlo al final).
    Timeout(TimeoutKind),
    /// Se canceló con [`cancel`](crate::ProcessHandle::cancel) y salió dentro de la gracia.
    Cancelled,
    /// Hubo que matarlo: por [`kill`](crate::ProcessHandle::kill), porque la gracia de una cancelación
    /// se agotó, porque superó [`max_total_bytes`](crate::ProcessLimits::max_total_bytes) o porque se
    /// soltó su [`ProcessHandle`](crate::ProcessHandle).
    Killed,
}

/// Cómo terminó un proceso: es lo que lleva [`ProcessEvent::Exited`] y lo que devuelve
/// [`ProcessHandle::wait`](crate::ProcessHandle::wait).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ExitInfo {
    /// El código de salida del hijo raíz, si salió con uno. Es `None` si lo mató una señal (Unix).
    /// Tras una cancelación o un `kill` no sirve para juzgar el resultado: mira
    /// [`reason`](Self::reason).
    pub code: Option<i32>,
    /// La señal que mató al hijo raíz (solo Unix), si lo mató una.
    pub signal: Option<i32>,
    /// La causa de la salida.
    pub reason: ExitReason,
    /// Cuánto duró el proceso: desde el arranque hasta la salida del hijo raíz.
    pub duration: Duration,
}

impl ExitInfo {
    /// `true` si terminó por sí solo ([`ExitReason::Normal`]) con el código 0.
    #[must_use]
    pub fn success(&self) -> bool {
        self.reason == ExitReason::Normal && self.code == Some(0)
    }
}

/// Bytes de terminal intactos, sin decodificación ni eliminación de CR/LF.
/// Su Debug omite contenido, como el de Line.
#[derive(Clone, Default, PartialEq, Eq, Hash)]
pub struct PtyChunk(Vec<u8>);

impl PtyChunk {
    /// Construye un chunk de bytes sin interpretarlos.
    #[must_use]
    pub fn new(bytes: impl Into<Vec<u8>>) -> Self {
        Self(bytes.into())
    }
    /// Bytes exactos del terminal.
    #[must_use]
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
    /// Consume el chunk y entrega sus bytes.
    #[must_use]
    pub fn into_bytes(self) -> Vec<u8> {
        self.0
    }
}

impl fmt::Debug for PtyChunk {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "PtyChunk(<{} bytes>)", self.0.len())
    }
}
