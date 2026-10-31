//! Los errores de `af-process`.

use std::io;
use std::path::PathBuf;

use thiserror::Error;

/// Un resultado cuyo error es, por defecto, un [`ProcessError`].
pub type Result<T, E = ProcessError> = std::result::Result<T, E>;

/// Por qué falló una operación del crate.
///
/// Cubre solo lo que ocurre **antes** de que el proceso exista ([`spawn`](crate::spawn())) y el uso
/// de un stdin que ya se cerró y operaciones de control PTY. Lo que pasa después —que el proceso salga con error, agote un timeout o
/// se cancele— no es un `ProcessError`: llega como [`ProcessEvent::Exited`](crate::ProcessEvent::Exited)
/// con su [`ExitInfo`](crate::ExitInfo).
///
/// Los mensajes no incluyen argumentos ni variables de entorno: pueden llevar prompts o secretos.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum ProcessError {
    /// El sistema operativo no pudo arrancar el proceso: el ejecutable ya no existe, no se puede
    /// ejecutar o el directorio de trabajo no existe. No se emitió ningún evento.
    #[error("failed to start `{}`: {source}", .program.display())]
    Spawn {
        /// El ejecutable que se intentó lanzar.
        program: PathBuf,
        /// El error del sistema operativo.
        #[source]
        source: io::Error,
    },
    /// No se pudo crear la contención del árbol de procesos (el Job Object de Windows o el grupo de
    /// procesos de Unix). El proceso no llegó a ejecutarse: sin contención no se arranca nada.
    #[error("failed to set up the process tree containment: {0}")]
    Containment(#[source] io::Error),
    /// El stdin ya está cerrado: se llamó a [`StdinSender::close`](crate::StdinSender::close), el
    /// proceso cerró su extremo o terminó.
    #[error("the process stdin is closed")]
    StdinClosed,
    /// Tamaño fuera de 1..=32767; ConPTY usa coordenadas i16.
    #[error("PTY dimensions must be in 1..=32767")]
    InvalidPtySize,
    /// Se pidió resize de un proceso con pipes.
    #[error("the process does not have a PTY")]
    NotPty,
    /// El terminal ya terminó o su controlador se cerró.
    #[error("the PTY is closed")]
    PtyClosed,
    /// Fallo de IO del backend, sin incluir argumentos ni contenido.
    #[error("PTY backend I/O failed: {0}")]
    Pty(#[source] io::Error),
}
