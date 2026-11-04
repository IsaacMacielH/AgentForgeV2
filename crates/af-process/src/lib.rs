//! Supervisión genérica de procesos (`af-process`): spawn, framing, timeouts y contención del árbol.
//!
//! El crate lanza cualquier CLI con un argv estructurado, entrega su stdout y stderr línea a línea en
//! tiempo real, deja escribir en su stdin y permite cancelarlo con escalado, sin huérfanos, sin ventanas
//! y sin fugas de entorno. No conoce el dominio (proveedores, tareas): eso es de quien lo usa
//!.
//!
//! Traído de V1 y revisado. También ofrece `IoMode::Pty`: bytes del master sin framing y
//! `ProcessHandle::resize_pty`, sobre ConPTY en Windows.
//!
//! # Cómo se usa
//!
//! 1. Se construye un [`ProcessSpec`] con un [`Executable`] ya validado ([`Executable::resolve`]), el
//!    directorio de trabajo, el [`EnvSpec`] y los [`ProcessLimits`] ([`spec`]).
//! 2. [`spawn()`] lo lanza y devuelve un [`ProcessHandle`] ([`handle`]).
//! 3. [`ProcessHandle::events`] entrega los [`ProcessEvent`]s ([`event`]); [`ProcessHandle::stdin`] el
//!    [`StdinSender`]; [`ProcessHandle::cancel`] y [`ProcessHandle::kill`] detienen el proceso, y
//!    [`ProcessHandle::wait`] devuelve su [`ExitInfo`].
//!
//! ```no_run
//! use std::time::Duration;
//! use af_process::{Executable, ExitReason, ProcessEvent, ProcessSpec, spawn};
//!
//! # async fn demo(program: Executable) -> af_process::Result<()> {
//! let mut spec = ProcessSpec::new(program, "C:/work/repo").arg("--version");
//! spec.limits.wall_timeout = Some(Duration::from_secs(5));
//!
//! let mut handle = spawn(spec).await?;
//! let mut events = handle.events();
//! while let Some(event) = events.recv().await {
//!     match event {
//!         ProcessEvent::Started { pid } => println!("pid {pid}"),
//!         ProcessEvent::Stdout(line) => println!("{}", line.to_string_lossy()),
//!         ProcessEvent::Stderr(line) => eprintln!("{}", line.to_string_lossy()),
//!         ProcessEvent::LineTooLong { stream, bytes } => eprintln!("{stream:?}: línea de {bytes} bytes"),
//!         // `Exited` es siempre el último evento: el canal se cierra tras él.
//!         ProcessEvent::Exited(exit) => assert_ne!(exit.reason, ExitReason::Killed),
//!         _ => {} // `ProcessEvent` es `#[non_exhaustive]`
//!     }
//! }
//! # Ok(())
//! # }
//! ```
//!
//! # Garantías
//!
//! - **Orden por flujo y `Exited` siempre el último evento**: están en la [documentación de `event`](event#garantías),
//!   junto con la contrapresión.
//! - **Sin huérfanos**: el árbol de procesos queda contenido ([`containment`]) y [`ProcessHandle::kill`] o
//!   soltar el handle lo matan entero. Si AgentForge muere de golpe, en Windows lo mata el Job Object; en
//!   Unix no hay equivalente y lo recoge `Recovery` al arrancar, con lo que guarda
//!   [`ProcessHandle::containment`].
//! - **Se puede detener, con gracia**: [`ProcessHandle::cancel`] cierra el stdin, pide al grupo que termine
//!   (Unix), espera la gracia y mata el árbol; `wall_timeout` e `idle_timeout` lo hacen solos al vencer. La
//!   causa queda en [`ExitReason`]: el código de salida de un proceso matado (el 1 de Windows) no es un fallo.
//! - **Apagado ordenado**: [`Supervisor`] lanza procesos como [`spawn()`] y los registra; su
//!   [`shutdown_all`](Supervisor::shutdown_all) los detiene a todos en paralelo, soltarlo los mata y un
//!   [`ProcessObserver`] permite persistir el registro para `Recovery` ([`supervisor`]).
//! - **Sin ventanas**: pipes usa `CREATE_NO_WINDOW`; PTY se conecta a ConPTY
//!   sin consola visible.
//! - **Sin fugas de entorno**: el hijo recibe solo las variables de su [`EnvSpec`], que se compone con la
//!   allowlist y las adiciones explícitas ([`env`]): lo que no está en ellas, no llega.
//! - **Sin shell**: el argv es estructurado y [`Executable`] solo se crea validado: con ruta absoluta
//!   y, si es un shim de npm, resuelto al `.exe` que lanza ([`executable`]). Los valores que van a
//!   argv (modelo, ids, slugs) pasan por [`argval::safe_value`]. Un CLI instalado en una distro de
//!   WSL se lanza con `wsl.exe --exec`, también sin shell ([`wsl`]).
//! - **Sin datos sensibles en los logs**: los `Debug` de [`ProcessSpec`], [`EnvSpec`] y [`Line`] no
//!   muestran argumentos, valores de entorno ni contenido de líneas.

pub mod argval;
mod cancel;
pub mod containment;
pub mod env;
pub mod error;
pub mod event;
pub mod executable;
mod framing;
pub mod handle;
mod pty;
mod spawn;
pub mod spec;
mod stdin;
pub mod supervisor;
mod timeouts;
pub mod wsl;

pub use containment::{ContainmentInfo, contain_this_process};
#[cfg(windows)]
pub use containment::windowless_job;
pub use env::{EnvAdditions, EnvPolicy, TargetOs};
pub use error::{ProcessError, Result};
pub use event::{ExitInfo, ExitReason, Line, ProcessEvent, PtyChunk, Stream, TimeoutKind};
pub use executable::{ArgRejected, ExecutableRejected};
pub use handle::{ProcessHandle, StdinSender, spawn};
pub use spec::{
    EnvSpec, Executable, ExecutableKind, IoMode, ProcessLimits, ProcessSpec, StdinMode,
};
pub use supervisor::{Labels, ProcessInfo, ProcessObserver, Supervisor, SupervisorError};
pub use wsl::{WslRejected, WslTarget, wsl_exe};

/// Fuente del ConPTY que usa el PTY: `bundled` si se cargó el paquete
/// `conpty\conpty.dll` junto al ejecutable, `system` si se usan las funciones del Windows en uso y
/// `none` fuera de Windows.
///
/// La resolución ocurre una sola vez por proceso; sin paquete válido o con
/// `AF_CONPTY=system` devuelve `system`.
#[must_use]
pub fn conpty_source() -> &'static str {
    #[cfg(windows)]
    return pty::conpty_source();
    #[cfg(not(windows))]
    "none"
}
