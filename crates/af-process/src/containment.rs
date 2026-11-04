//! La contención del árbol de procesos: lo que hace que cancelar una tarea
//! mate también a los nietos y que no queden huérfanos.
//!
//! Se apoya en `process-wrap` 10 (variante tokio) y cambia según el sistema operativo:
//!
//! | | Windows | macOS y Linux |
//! |---|---|---|
//! | Contención | **Job Object** con `KILL_ON_JOB_CLOSE` | **grupo de procesos** propio (`setpgid`) |
//! | Pedir que termine | nada: sin consola no hay a quién mandar Ctrl+Break | `killpg(SIGTERM)` |
//! | Matar el árbol | `TerminateJobObject` (el hijo raíz sale con código 1) | `killpg(SIGKILL)` |
//! | Soltar `Contained` | cierra el handle del Job y el kernel mata el árbol, **también si AgentForge muere de golpe** | mata el grupo, pero solo si el destructor llega a ejecutarse: tras un crash, lo recoge `Recovery` |
//! | Ventanas | `CREATE_NO_WINDOW` (los nietos heredan la consola oculta) | — |
//!
//! `process-wrap` solo activa `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` si ve el wrapper `KillOnDrop`; sin él, el
//! Job existe pero no mata a nadie al cerrarse. Por eso `Contained::launch` lo registra siempre, y por eso
//! `tests/tree_kill.rs` conserva un test guardián que falla si `process-wrap` deja de comportarse así.
//!
//! # Lo que no se hace
//!
//! - **`into_inner()`**: deja el handle del Job abierto y el árbol sin dueño. `Contained` conserva el
//!   `ChildWrapper` entero hasta que se suelta.
//! - **`wait()` del wrapper**: en Windows espera a que el Job **quede vacío**, no solo a que salga el hijo
//!   raíz, y un nieto vivo lo bloquea para siempre. `Contained::wait_root` espera solo al hijo raíz y es el
//!   supervisor quien decide cuándo matar a los huérfanos (`Contained::kill_tree`).
//! - **`PR_SET_PDEATHSIG`** (Linux): el plan lo menciona para el hijo directo, pero la señal va atada al
//!   *hilo* que hizo el `fork`, no al proceso, y en un runtime multihilo mataría al agente cuando el hilo
//!   terminara. No se usa: tras un crash en Unix, `Recovery` es la red de seguridad.

use std::io;
use std::process::ExitStatus;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(unix)]
use process_wrap::tokio::ProcessGroup;
use process_wrap::tokio::{ChildWrapper, CommandWrap, CommandWrapper, KillOnDrop};
#[cfg(windows)]
use process_wrap::tokio::{CreationFlags, JobObject};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tokio::process::{ChildStderr, ChildStdin, ChildStdout, Command};
#[cfg(windows)]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

/// Mete el proceso en su propio Job y sin ventana.
///
/// Las dos cosas van juntas a propósito: el `JobObject` de `process-wrap` reescribe los flags de creación
/// con los de los wrappers, así que un `CREATE_NO_WINDOW` puesto a mano en el `Command` se pierde. Desde
/// el núcleo, que no tiene consola, cada proceso así abría una ventana (H9.5-05).
#[cfg(windows)]
pub fn windowless_job(wrap: &mut CommandWrap) {
    wrap.wrap(CreationFlags(CREATE_NO_WINDOW));
    wrap.wrap(JobObject);
}

/// Cómo se reconoce, más tarde, el proceso raíz de un árbol contenido.
///
/// Es lo que el registro de `Recovery` guarda al arrancar cada proceso. Si AgentForge muere de golpe,
/// al volver a arrancar `Recovery` mata los grupos que sigan vivos **solo si coinciden el PID, la hora de
/// inicio y el nombre**: los sistemas operativos reutilizan los PID, así que el PID solo no basta.
/// La hora y el nombre son los que da `sysinfo`, que es también con lo que `Recovery` los comparará.
///
/// Se obtiene con [`ProcessHandle::containment`](crate::ProcessHandle::containment).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContainmentInfo {
    /// El pid del hijo raíz (el mismo que [`ProcessHandle::pid`](crate::ProcessHandle::pid)).
    pub pid: u32,
    /// El nombre del proceso raíz tal y como lo da `sysinfo` (`fake-agent.exe` en Windows; en Linux, los
    /// primeros 15 caracteres). `None` si no se pudo leer, que es lo que pasa cuando el proceso ya había
    /// terminado al preguntar.
    pub name: Option<String>,
    /// En Unix, el id del grupo de procesos que contiene el árbol: el del hijo raíz, que es su líder. En
    /// Windows, `None`: el Job Object no tiene un identificador que sirva fuera del proceso que lo creó, y es
    /// el kernel quien lo cierra (y mata el árbol) cuando ese proceso muere.
    pub job_or_pgid: Option<u32>,
    /// Cuándo arrancó el proceso raíz según el sistema operativo, en segundos desde la época de Unix: la
    /// resolución de `sysinfo` (1 s). `None` en las mismas condiciones que [`name`](Self::name).
    pub os_start_time: Option<u64>,
}

impl ContainmentInfo {
    /// Lo que se sabe de `pid`, con la identidad que le dé el sistema operativo (`identity`, si pudo leerse).
    fn new(pid: u32, identity: Option<(String, u64)>) -> Self {
        let (name, os_start_time) = match identity {
            Some((name, start_time)) => (Some(name), Some(start_time)),
            None => (None, None),
        };
        Self {
            pid,
            name,
            // El grupo de procesos de un hijo lanzado como líder lleva su pid.
            job_or_pgid: cfg!(unix).then_some(pid),
            os_start_time,
        }
    }
}

/// Por qué no se pudo lanzar un proceso contenido.
#[derive(Debug)]
pub(crate) enum LaunchError {
    /// El sistema operativo no pudo arrancar el proceso.
    Spawn(io::Error),
    /// El proceso llegó a crearse, pero no se pudo meter en su Job o su grupo. Se terminó sin ejecutar nada.
    Containment(io::Error),
}

/// Un proceso lanzado dentro de su contención. Es dueño del `ChildWrapper` de `process-wrap`.
///
/// **Soltarlo mata el árbol**: en Windows lo hace además el kernel al cerrarse el handle del Job; en Unix,
/// el destructor, con un `killpg`. Por eso el supervisor lo conserva mientras la tarea viva.
pub(crate) struct Contained {
    child: Box<dyn ChildWrapper>,
}

impl Contained {
    /// Lanza `command` dentro de su contención. El comando debe llevar ya los argumentos, el entorno, el
    /// directorio de trabajo y los pipes; aquí solo se añade lo que tiene que ver con el árbol.
    pub(crate) fn launch(command: Command) -> Result<Self, LaunchError> {
        let process_started = Arc::new(AtomicBool::new(false));
        let mut wrap = CommandWrap::from(command);
        // El primero: sus `wrap_child` corren en el orden de registro, así que el de `Started` se ejecuta
        // antes que el de la contención y distingue «no arrancó» de «arrancó pero no se pudo contener».
        wrap.wrap(Started(Arc::clone(&process_started)));
        #[cfg(windows)]
        windowless_job(&mut wrap);
        #[cfg(unix)]
        wrap.wrap(ProcessGroup::leader());
        // Sin este wrapper el Job no lleva `KILL_ON_JOB_CLOSE`. También mata al hijo raíz al
        // soltarse el `Child` de tokio.
        wrap.wrap(KillOnDrop);

        let child = wrap.spawn().map_err(|error| {
            if process_started.load(Ordering::Relaxed) {
                LaunchError::Containment(error)
            } else {
                LaunchError::Spawn(error)
            }
        })?;
        Ok(Self { child })
    }

    /// El pid del hijo raíz.
    pub(crate) fn pid(&self) -> Option<u32> {
        self.child.id()
    }

    /// El extremo de escritura del stdin del hijo, si se pidió pipe. Solo se entrega una vez.
    pub(crate) fn take_stdin(&mut self) -> Option<ChildStdin> {
        self.child.stdin().take()
    }

    /// El pipe de stdout del hijo. Solo se entrega una vez.
    pub(crate) fn take_stdout(&mut self) -> Option<ChildStdout> {
        self.child.stdout().take()
    }

    /// El pipe de stderr del hijo. Solo se entrega una vez.
    pub(crate) fn take_stderr(&mut self) -> Option<ChildStderr> {
        self.child.stderr().take()
    }

    /// Espera a que salga el **hijo raíz**, sin esperar al resto del árbol (véase la documentación del
    /// módulo). Se puede cancelar sin perder nada.
    pub(crate) async fn wait_root(&mut self) -> io::Result<ExitStatus> {
        self.child.inner_mut().wait().await
    }

    /// Mata el árbol entero, también a los descendientes cuyo padre ya murió, y vuelve sin esperar. Es
    /// idempotente: con el árbol ya muerto da un error que no importa.
    pub(crate) fn kill_tree(&mut self) -> io::Result<()> {
        self.child.start_kill()
    }

    /// Pide al árbol que termine por las buenas, sin esperar: `SIGTERM` al grupo de procesos entero en Unix
    /// (el segundo paso de la cancelación escalonada, [`cancel`](crate::cancel)). En Windows no hace nada: sin
    /// consola (`CREATE_NO_WINDOW`) no hay a quién mandar un Ctrl+Break y un proceso puede ignorarlo, así que
    /// ahí la cancelación es cerrar el stdin, esperar la gracia y terminar el Job.
    pub(crate) fn terminate_tree(&mut self) -> io::Result<()> {
        #[cfg(unix)]
        {
            self.child.signal(SIGTERM)
        }
        #[cfg(not(unix))]
        {
            Ok(())
        }
    }
}

/// `SIGTERM`, igual en Linux y en macOS.
#[cfg(unix)]
const SIGTERM: i32 = 15;

impl Drop for Contained {
    fn drop(&mut self) {
        // En Windows el kernel ya mata el árbol al cerrar el handle del Job; en Unix esto es lo único que lo
        // hace. Con el árbol muerto el error (no hay nadie a quien matar) no importa.
        if let Err(error) = self.child.start_kill() {
            tracing::trace!(%error, "dropping the process tree: nothing left to kill");
        }
    }
}

/// Anota que el sistema operativo ya arrancó el proceso: lo que falle a partir de ahí es de la contención.
#[derive(Debug)]
struct Started(Arc<AtomicBool>);

impl CommandWrapper for Started {
    fn wrap_child(
        &mut self,
        child: Box<dyn ChildWrapper>,
        _core: &CommandWrap,
    ) -> io::Result<Box<dyn ChildWrapper>> {
        self.0.store(true, Ordering::Relaxed);
        Ok(child)
    }
}

/// La identidad de `pid` para el registro de `Recovery`. Nunca falla: lo que el sistema no deje leer
/// queda en `None`.
pub(crate) async fn identify(pid: u32) -> ContainmentInfo {
    // `sysinfo` recorre la tabla de procesos del sistema: unos milisegundos que no deben ocupar a un hilo del runtime.
    let identity = match tokio::task::spawn_blocking(move || os_identity(pid)).await {
        Ok(identity) => identity,
        Err(error) => {
            tracing::debug!(%error, "reading the identity of the process failed");
            None
        }
    };
    ContainmentInfo::new(pid, identity)
}

/// Mete este proceso en un Job propio con `KILL_ON_JOB_CLOSE`: si muere, de golpe o no, el kernel mata
/// todo lo que creó y siga vivo.
///
/// Cubre el hueco de `process-wrap`: crea cada hijo suspendido, lo mete en su Job y después lo reanuda.
/// Si este proceso muere entre una cosa y otra, el hijo queda suspendido para siempre y fuera de todo Job,
/// con los handles que heredó abiertos (H9.5-02). Dentro de este Job, sus hijos lo están desde que nacen.
///
/// Se llama una vez, al arrancar el núcleo. El handle no se cierra nunca: cerrarlo mataría este proceso.
/// En macOS y Linux no hace nada.
///
/// # Errors
///
/// Si el sistema no deja crear el Job o meter el proceso en él.
#[cfg(windows)]
pub fn contain_this_process() -> io::Result<()> {
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_BREAKAWAY_OK,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JobObjectExtendedLimitInformation, SetInformationJobObject,
    };
    use windows::Win32::System::Threading::GetCurrentProcess;
    use windows::core::PCWSTR;

    // SAFETY: el Job es nuestro y la estructura es del tamaño que se declara. El handle se deja abierto a
    // propósito hasta que el proceso termine.
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null()).map_err(io::Error::other)?;
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        // `BREAKAWAY_OK`: quien lance un proceso con `CREATE_BREAKAWAY_FROM_JOB` sigue pudiendo sacarlo.
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            u32::try_from(std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>())
                .unwrap_or(u32::MAX),
        )
        .map_err(io::Error::other)?;
        AssignProcessToJobObject(job, GetCurrentProcess()).map_err(io::Error::other)?;
    }
    Ok(())
}

/// En macOS y Linux no hace nada: allí la red tras un crash es `Recovery`.
///
/// # Errors
///
/// Nunca.
#[cfg(not(windows))]
pub fn contain_this_process() -> io::Result<()> {
    Ok(())
}

/// El nombre y la hora de inicio que el sistema operativo da de `pid`, o `None` si no existe (ya terminó).
pub(crate) fn os_identity(pid: u32) -> Option<(String, u64)> {
    let pid = Pid::from_u32(pid);
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing(),
    );
    let process = system.process(pid)?;
    Some((
        process.name().to_string_lossy().into_owned(),
        process.start_time(),
    ))
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn now_secs() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("the clock is after the epoch")
            .as_secs()
    }

    #[tokio::test]
    async fn the_identity_of_a_live_process_has_its_name_and_start_time() {
        let info = identify(std::process::id()).await;
        assert_eq!(info.pid, std::process::id());
        let name = info.name.expect("this process has a name");
        assert!(!name.is_empty());
        let start = info.os_start_time.expect("this process has a start time");
        assert!(start > 1_600_000_000, "start time {start}");
        assert!(
            start <= now_secs() + 1,
            "start time {start} is in the future"
        );
    }

    #[tokio::test]
    async fn the_identity_of_a_process_that_does_not_exist_is_unknown() {
        // Ningún sistema operativo llega a este pid.
        let info = identify(u32::MAX - 1).await;
        assert_eq!(info.pid, u32::MAX - 1);
        assert_eq!(info.name, None);
        assert_eq!(info.os_start_time, None);
    }

    #[test]
    fn only_unix_has_a_process_group_id_and_it_is_the_one_of_the_root() {
        let info = ContainmentInfo::new(4242, Some(("agent".to_owned(), 1_700_000_000)));
        if cfg!(unix) {
            assert_eq!(info.job_or_pgid, Some(4242));
        } else {
            assert_eq!(info.job_or_pgid, None);
        }
        assert_eq!(info.pid, 4242);
        assert_eq!(info.name.as_deref(), Some("agent"));
        assert_eq!(info.os_start_time, Some(1_700_000_000));
    }

    #[tokio::test]
    async fn a_program_that_does_not_exist_is_a_spawn_failure_not_a_containment_one() {
        let command = Command::new(std::env::temp_dir().join("af-p2-4").join("not-a-program"));
        match Contained::launch(command) {
            Err(LaunchError::Spawn(error)) => assert_eq!(error.kind(), io::ErrorKind::NotFound),
            Err(LaunchError::Containment(error)) => panic!("not a containment failure: {error}"),
            Ok(_) => panic!("there is nothing to run"),
        }
    }
}
