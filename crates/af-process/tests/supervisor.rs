//! El registro central de procesos (`Supervisor`) y su apagado ordenado, probados con procesos de
//! verdad (`fake-agent`) y en tiempo real, con márgenes.
//!
//! Qué comprueban:
//!
//! - **El criterio de aceptación**: con 10 `fake-agent` en `hang`, `shutdown_all` deja 0 procesos en ≤ gracia
//!   + 2 s (mirando la tabla de procesos del sistema, no solo el registro).
//! - **El registro**: `list()` con las etiquetas y la identidad de cada proceso, y que un proceso que acaba se
//!   retira solo, también si quien lo lanzó soltó el handle.
//! - **Los avisos**: `on_registered` antes que `on_exited`, con lo que `Recovery` necesita, y que `shutdown_all`
//!   no vuelve hasta que todos los `on_exited` se han llamado.
//! - **El cierre**: el techo de un apagado aunque un proceso tuviera ya una cancelación con otra gracia, que
//!   un `spawn` posterior (o simultáneo) al apagado no deja nada vivo y que soltar el supervisor lo mata todo.
//! - **Lo que falla**: un `spawn` que falla no registra nada, y un observador que entra en pánico no deja una
//!   entrada huérfana que bloquee el apagado.
//!
//! **El binario.** Como en `spawn.rs`, `cancel.rs` y `tree_kill.rs`, `fake-agent` se busca junto al ejecutable
//! del test y, si falta, se compila con `cargo build -p fake-agent`.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use af_process::{
    ContainmentInfo, Executable, ExitInfo, ExitReason, Labels, ProcessError, ProcessEvent,
    ProcessHandle, ProcessObserver, ProcessSpec, StdinMode, Supervisor, SupervisorError,
};
use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System, UpdateKind};
use tokio::sync::mpsc;
use tokio::time::{sleep, timeout};

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

/// Lo más que se espera a un evento, al final de un proceso o a que el registro se vacíe.
const PATIENCE: Duration = Duration::from_secs(60);

/// Lo más que se espera a que el sistema operativo retire un proceso que ya se mató.
const GONE_PATIENCE: Duration = Duration::from_secs(10);

/// Lo que `hang` tarda en instalar su manejador de señales tras decir que ha arrancado (en Unix, un `SIGTERM`
/// que llegara antes lo mataría: en Windows no hay nada que instalar).
const HANDLER_SETTLE: Duration = Duration::from_millis(300);

/// El margen del criterio de aceptación: `shutdown_all` deja 0 procesos en ≤ gracia + 2 s.
const ACCEPTANCE_MARGIN: Duration = Duration::from_secs(2);

/// El binario de `fake-agent`.
fn fake_agent() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let test_exe = std::env::current_exe().expect("the path of the test executable");
        // target/<perfil>/deps/supervisor-<hash>[.exe] → target/<perfil>
        let profile_dir = test_exe
            .parent()
            .and_then(Path::parent)
            .expect("the test executable lives in target/<profile>/deps");
        let exe = profile_dir.join(format!("fake-agent{}", std::env::consts::EXE_SUFFIX));
        if !exe.is_file() {
            build_fake_agent(profile_dir);
        }
        assert!(
            exe.is_file(),
            "fake-agent was not found at {}",
            exe.display()
        );
        exe
    })
}

/// Compila `fake-agent` en el mismo directorio de destino y perfil que este test.
fn build_fake_agent(profile_dir: &Path) {
    let target_dir = profile_dir.parent().expect("target/<profile> has a parent");
    let mut cargo = Command::new(std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into()));
    cargo
        .args(["build", "--quiet", "--package", "fake-agent"])
        .arg("--target-dir")
        .arg(target_dir)
        .current_dir(env!("CARGO_MANIFEST_DIR"));
    match profile_dir.file_name().and_then(|name| name.to_str()) {
        Some("debug") => {}
        Some("release") => {
            cargo.arg("--release");
        }
        other => panic!("do not know how to build fake-agent for the profile {other:?}"),
    }
    let status = cargo.status().expect("run cargo to build fake-agent");
    assert!(status.success(), "cargo build -p fake-agent failed");
}

/// Un directorio de trabajo vacío y propio de un test.
fn workdir(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("process-supervisor")
        .join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create the working directory");
    dir
}

/// `fake-agent --scenario <scenario>` con el entorno vacío, sin límites y con la gracia por defecto.
fn fake(scenario: &str, test: &str) -> ProcessSpec {
    let program = Executable::resolve(fake_agent()).expect("fake-agent is an absolute file");
    ProcessSpec::new(program, workdir(test)).args(["--scenario", scenario])
}

/// Un proceso lanzado con el supervisor y su canal de eventos.
struct Running {
    handle: ProcessHandle,
    events: mpsc::Receiver<ProcessEvent>,
}

/// Lanza `spec` con el supervisor y se queda con el handle.
async fn start(supervisor: &Supervisor, spec: ProcessSpec, labels: Labels) -> Running {
    let mut handle = supervisor.spawn(spec, labels).await.expect("spawn");
    let events = handle.events();
    Running { handle, events }
}

impl Running {
    /// Espera a la primera línea de stdout: el proceso ya está en marcha.
    async fn until_first_line(&mut self) {
        loop {
            match timeout(PATIENCE, self.events.recv())
                .await
                .expect("an event in time")
            {
                Some(ProcessEvent::Stdout(_)) => return,
                Some(_) => {}
                None => panic!("the process ended before writing anything"),
            }
        }
    }

    /// Espera el resultado del proceso.
    async fn exit(&self) -> ExitInfo {
        timeout(PATIENCE, self.handle.wait())
            .await
            .expect("the process finishes in time")
    }
}

/// Lanza `count` procesos `hang` y espera a que todos estén en marcha y con su manejador instalado.
async fn start_hangs(supervisor: &Supervisor, count: usize, test: &str) -> Vec<Running> {
    let mut hangs = Vec::new();
    for index in 0..count {
        let labels = Labels::new()
            .with("test", test)
            .with("n", index.to_string());
        hangs.push(start(supervisor, fake("hang", &format!("{test}-{index}")), labels).await);
    }
    for hang in &mut hangs {
        hang.until_first_line().await;
    }
    sleep(HANDLER_SETTLE).await;
    hangs
}

/// Espera a que el registro del supervisor quede vacío.
async fn registry_empties(supervisor: &Supervisor) {
    let waited = timeout(PATIENCE, async {
        while !supervisor.list().is_empty() {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    assert!(
        waited.is_ok(),
        "the registry still holds {:?}",
        supervisor.list()
    );
}

// ---------------------------------------------------------------------------------------------
// Observadores
// ---------------------------------------------------------------------------------------------

/// Lo que vio un observador, en orden.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Seen {
    Registered {
        info: ContainmentInfo,
        labels: Labels,
    },
    Exited {
        pid: u32,
        exit: ExitInfo,
    },
}

/// Un observador que lo anota todo.
#[derive(Default)]
struct Recorder {
    seen: Mutex<Vec<Seen>>,
}

impl Recorder {
    fn seen(&self) -> MutexGuard<'_, Vec<Seen>> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn exited(&self) -> Vec<(u32, ExitInfo)> {
        self.seen()
            .iter()
            .filter_map(|seen| match seen {
                Seen::Exited { pid, exit } => Some((*pid, exit.clone())),
                Seen::Registered { .. } => None,
            })
            .collect()
    }
}

impl ProcessObserver for Recorder {
    fn on_registered(&self, info: &ContainmentInfo, labels: &Labels) {
        self.seen().push(Seen::Registered {
            info: info.clone(),
            labels: labels.clone(),
        });
    }

    fn on_exited(&self, pid: u32, exit: &ExitInfo) {
        self.seen().push(Seen::Exited {
            pid,
            exit: exit.clone(),
        });
    }
}

/// Un observador cuyo `on_registered` entra en pánico, tras anotar la identidad del proceso (para poder
/// comprobar después que murió).
#[derive(Default)]
struct Panicking {
    recorder: Recorder,
    identity: Mutex<Option<Identity>>,
}

impl ProcessObserver for Panicking {
    fn on_registered(&self, info: &ContainmentInfo, labels: &Labels) {
        *self.identity.lock().unwrap_or_else(PoisonError::into_inner) = identity_of(info.pid);
        self.recorder.on_registered(info, labels);
        panic!("the observer fails on purpose");
    }

    fn on_exited(&self, pid: u32, exit: &ExitInfo) {
        self.recorder.on_exited(pid, exit);
    }
}

// ---------------------------------------------------------------------------------------------
// Mirar el sistema con `sysinfo`
// ---------------------------------------------------------------------------------------------

/// Un proceso tal y como lo ve `sysinfo`: el mismo pid no basta, se reutilizan.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Identity {
    pid: u32,
    start_time: u64,
    name: String,
}

/// La identidad de `pid`, si existe.
fn identity_of(pid: u32) -> Option<Identity> {
    let id = Pid::from_u32(pid);
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::Some(&[id]), true);
    let process = system.process(id)?;
    Some(Identity {
        pid,
        start_time: process.start_time(),
        name: process.name().to_string_lossy().to_ascii_lowercase(),
    })
}

/// ¿Sigue vivo ese proceso (mismo pid, mismo inicio y mismo nombre)?
fn is_alive(identity: &Identity) -> bool {
    identity_of(identity.pid).is_some_and(|now| now == *identity)
}

/// Espera a que `identity` ya no exista; `false` si sigue pasado el plazo.
async fn gone_within(identity: &Identity) -> bool {
    let deadline = Instant::now() + GONE_PATIENCE;
    while is_alive(identity) {
        if Instant::now() >= deadline {
            return false;
        }
        sleep(Duration::from_millis(50)).await;
    }
    true
}

/// Los procesos vivos (que no sean zombis) con este argumento exacto en su línea de comandos.
fn running_with_arg(marker: &str) -> Vec<u32> {
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always),
    );
    system
        .processes()
        .values()
        .filter(|process| process.status() != ProcessStatus::Zombie)
        .filter(|process| process.cmd().iter().any(|arg| arg == marker))
        .map(|process| process.pid().as_u32())
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Criterio de aceptación y apagado
// ---------------------------------------------------------------------------------------------

/// El criterio de aceptación: con 10 `fake-agent` en `hang` (que ignoran el stdin y las señales),
/// `shutdown_all` deja 0 procesos en ≤ gracia + 2 s. Se mira la tabla de procesos del sistema, no solo el registro,
/// y que ningún `on_exited` falte cuando `shutdown_all` vuelve.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ten_hung_agents_are_gone_within_the_grace_plus_two_seconds() {
    let grace = Duration::from_secs(2);
    let recorder = Arc::new(Recorder::default());
    let supervisor = Supervisor::with_observer(recorder.clone());
    let hangs = start_hangs(&supervisor, 10, "ten-hangs").await;
    assert_eq!(supervisor.list().len(), 10);
    let identities: Vec<Identity> = hangs
        .iter()
        .map(|hang| identity_of(hang.handle.pid()).expect("the process is alive"))
        .collect();

    let started = Instant::now();
    supervisor.shutdown_all(grace).await;
    let shutdown_took = started.elapsed();
    for identity in &identities {
        assert!(gone_within(identity).await, "{identity:?} survived");
    }
    let took = started.elapsed();

    assert!(
        supervisor.list().is_empty(),
        "the registry is not empty after the shutdown"
    );
    assert!(
        shutdown_took >= grace.mul_f64(0.9),
        "shutdown_all returned after {shutdown_took:?}, before the grace of {grace:?}: the grace was not given"
    );
    assert!(
        took <= grace + ACCEPTANCE_MARGIN,
        "it took {took:?} to leave 0 processes, more than the grace {grace:?} plus {ACCEPTANCE_MARGIN:?}"
    );
    // `hang` no obedece: a todos hubo que matarlos, y todos recibieron su `on_exited` antes de que `shutdown_all` volviera.
    for hang in &hangs {
        assert_eq!(hang.exit().await.reason, ExitReason::Killed);
    }
    let mut exited: Vec<u32> = recorder.exited().iter().map(|(pid, _)| *pid).collect();
    let mut expected: Vec<u32> = hangs.iter().map(|hang| hang.handle.pid()).collect();
    exited.sort_unstable();
    expected.sort_unstable();
    assert_eq!(exited, expected);
}

/// Un proceso al que ya se le pidió una cancelación con una gracia enorme conserva esa gracia (la primera petición
/// es la que vale), pero un apagado tiene un techo: pasados `grace` + el margen se mata lo que quede.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_earlier_cancel_with_a_longer_grace_does_not_delay_the_shutdown() {
    let grace = Duration::from_secs(1);
    let supervisor = Supervisor::new();
    let hangs = start_hangs(&supervisor, 1, "earlier-cancel").await;
    let hang = &hangs[0];
    let identity = identity_of(hang.handle.pid()).expect("the process is alive");
    hang.handle.cancel(Duration::from_secs(60));

    let started = Instant::now();
    supervisor.shutdown_all(grace).await;
    let took = started.elapsed();

    assert!(
        took <= grace + ACCEPTANCE_MARGIN,
        "it took {took:?}, more than the grace {grace:?} plus {ACCEPTANCE_MARGIN:?}"
    );
    assert!(gone_within(&identity).await, "the process survived");
    assert_eq!(hang.exit().await.reason, ExitReason::Killed);
    assert!(supervisor.list().is_empty());
}

/// Tras el apagado el supervisor no admite más procesos, y apagar uno vacío o apagarlo dos veces no cuelga.
#[tokio::test]
async fn after_the_shutdown_the_supervisor_accepts_no_more_processes() {
    let recorder = Arc::new(Recorder::default());
    let supervisor = Supervisor::with_observer(recorder.clone());
    supervisor.shutdown_all(Duration::from_secs(5)).await;
    supervisor.shutdown_all(Duration::from_secs(5)).await;

    let refused = supervisor
        .spawn(fake("hang", "after-shutdown"), Labels::new())
        .await;
    assert!(
        matches!(refused, Err(SupervisorError::ShuttingDown)),
        "{refused:?}"
    );
    assert!(supervisor.list().is_empty());
    assert!(recorder.seen().is_empty(), "nothing should be announced");
}

/// El control del test siguiente: el rastreo por argumento ve a un proceso vivo y deja de verlo cuando muere. Sin
/// esto, un rastreo que siempre devolviera una lista vacía haría pasar el test de la carrera sin comprobar nada.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_scan_by_argument_sees_a_live_process_and_only_while_it_lives() {
    let marker = format!("--marker=supervisor-scan-{}", std::process::id());
    let supervisor = Supervisor::new();
    let mut running = start(
        &supervisor,
        fake("hang", "scan-control").arg(&marker),
        Labels::new(),
    )
    .await;
    running.until_first_line().await;
    assert_eq!(running_with_arg(&marker), [running.handle.pid()]);

    supervisor.shutdown_all(Duration::from_secs(1)).await;
    let gone = timeout(GONE_PATIENCE, async {
        while !running_with_arg(&marker).is_empty() {
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await;
    assert!(gone.is_ok(), "{:?}", running_with_arg(&marker));
}

/// Un `spawn` que llega mientras se apaga (el proceso ya está lanzado cuando se cierra el registro) no deja nada
/// vivo: se rechaza y se mata. `join!` sondea primero a `spawn`, que se queda esperando a que se lea la identidad
/// del proceso, y después a `shutdown_all`, que cierra el registro: el orden es siempre el mismo.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_spawn_racing_with_the_shutdown_leaves_nothing_alive() {
    let marker = format!("--marker=supervisor-race-{}", std::process::id());
    let recorder = Arc::new(Recorder::default());
    let supervisor = Supervisor::with_observer(recorder.clone());
    let spec = fake("hang", "racing-spawn").arg(&marker);

    let (spawned, ()) = tokio::join!(
        supervisor.spawn(spec, Labels::new()),
        supervisor.shutdown_all(Duration::from_secs(1))
    );

    assert!(
        matches!(spawned, Err(SupervisorError::ShuttingDown)),
        "{spawned:?}"
    );
    let gone = timeout(GONE_PATIENCE, async {
        while !running_with_arg(&marker).is_empty() {
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await;
    assert!(
        gone.is_ok(),
        "the rejected process is still running: {:?}",
        running_with_arg(&marker)
    );
    assert!(supervisor.list().is_empty());
    assert!(recorder.seen().is_empty(), "nothing should be announced");
}

/// Soltar el supervisor mata el árbol de todos los procesos registrados, aunque sus handles sigan en manos de
/// quien los lanzó.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dropping_the_supervisor_kills_every_process() {
    let supervisor = Supervisor::new();
    let hangs = start_hangs(&supervisor, 3, "drop-supervisor").await;
    let identities: Vec<Identity> = hangs
        .iter()
        .map(|hang| identity_of(hang.handle.pid()).expect("the process is alive"))
        .collect();

    drop(supervisor);

    for hang in &hangs {
        assert_eq!(hang.exit().await.reason, ExitReason::Killed);
    }
    for identity in &identities {
        assert!(gone_within(identity).await, "{identity:?} survived");
    }
}

// ---------------------------------------------------------------------------------------------
// El registro
// ---------------------------------------------------------------------------------------------

/// `list()` da, por orden de registro, el pid, las etiquetas y la identidad de cada proceso vivo, y un proceso que
/// acaba por sí solo se retira sin que nadie lo recoja.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn list_shows_each_live_process_with_its_labels_and_identity() {
    let supervisor = Supervisor::new();
    let mut first = {
        let mut spec = fake("multi-turn-stdin", "list-first");
        spec.stdin = StdinMode::Piped;
        start(&supervisor, spec, Labels::new().with("task", "T-1")).await
    };
    let mut second = {
        let mut spec = fake("multi-turn-stdin", "list-second");
        spec.stdin = StdinMode::Piped;
        start(
            &supervisor,
            spec,
            Labels::new().with("task", "T-2").with("role", "reviewer"),
        )
        .await
    };

    let listed = supervisor.list();
    assert_eq!(listed.len(), 2, "{listed:?}");
    assert_eq!(listed[0].pid, first.handle.pid());
    assert_eq!(listed[0].labels.get("task"), Some("T-1"));
    assert_eq!(&listed[0].containment, first.handle.containment());
    assert_eq!(listed[1].pid, second.handle.pid());
    assert_eq!(listed[1].labels.get("task"), Some("T-2"));
    assert_eq!(listed[1].labels.get("role"), Some("reviewer"));
    assert_eq!(&listed[1].containment, second.handle.containment());
    assert!(listed[0].running_for < PATIENCE);

    // El primero acaba al cerrarse su stdin; el segundo sigue ahí.
    first.handle.stdin().expect("piped stdin").close().await;
    assert!(first.exit().await.success());
    let remaining = timeout(PATIENCE, async {
        loop {
            let now = supervisor.list();
            if now.len() == 1 {
                return now;
            }
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the registry drops the process that ended");
    assert_eq!(remaining[0].pid, second.handle.pid());

    second.handle.stdin().expect("piped stdin").close().await;
    assert!(second.exit().await.success());
    registry_empties(&supervisor).await;
}

/// `on_registered` llega con la identidad y las etiquetas del proceso, `on_exited` después y con el mismo resultado
/// que `wait()`, y el registro queda vacío. Un proceso cuyo lanzador no mira los eventos ni suelta nada se
/// registra y se retira igual.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_observer_hears_the_registration_before_the_exit() {
    let recorder = Arc::new(Recorder::default());
    let supervisor = Supervisor::with_observer(recorder.clone());
    let labels = Labels::new().with("task", "T-9").with("session", "S-3");
    let mut running = start(
        &supervisor,
        fake("success", "observer-order"),
        labels.clone(),
    )
    .await;
    // `on_registered` ya se llamó cuando `spawn` devolvió el handle (se escribe antes de seguir).
    assert_eq!(
        *recorder.seen(),
        [Seen::Registered {
            info: running.handle.containment().clone(),
            labels: labels.clone()
        }]
    );

    while running.events.recv().await.is_some() {}
    let exit = running.exit().await;
    assert!(exit.success(), "{exit:?}");
    registry_empties(&supervisor).await;

    assert_eq!(
        *recorder.seen(),
        [
            Seen::Registered {
                info: running.handle.containment().clone(),
                labels
            },
            Seen::Exited {
                pid: running.handle.pid(),
                exit
            },
        ]
    );
}

/// Soltar el handle sigue matando el árbol aunque el proceso esté registrado, y el registro se entera.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dropping_the_handle_of_a_registered_process_kills_it_and_unregisters_it() {
    let recorder = Arc::new(Recorder::default());
    let supervisor = Supervisor::with_observer(recorder.clone());
    let hangs = start_hangs(&supervisor, 1, "drop-handle").await;
    let pid = hangs[0].handle.pid();
    let identity = identity_of(pid).expect("the process is alive");

    drop(hangs);

    assert!(gone_within(&identity).await, "the process survived");
    registry_empties(&supervisor).await;
    let exited = recorder.exited();
    assert_eq!(exited.len(), 1, "{exited:?}");
    assert_eq!(exited[0].0, pid);
    assert_eq!(exited[0].1.reason, ExitReason::Killed);
}

// ---------------------------------------------------------------------------------------------
// Lo que falla
// ---------------------------------------------------------------------------------------------

/// Un `spawn` que falla no registra nada ni avisa a nadie, y el supervisor sigue sirviendo.
#[tokio::test]
async fn a_failed_spawn_registers_nothing() {
    let recorder = Arc::new(Recorder::default());
    let supervisor = Supervisor::with_observer(recorder.clone());
    let mut spec = fake("success", "failed-spawn");
    spec.cwd = spec.cwd.join("does-not-exist");

    let failed = supervisor.spawn(spec, Labels::new()).await;

    assert!(
        matches!(
            failed,
            Err(SupervisorError::Process(ProcessError::Spawn { .. }))
        ),
        "{failed:?}"
    );
    assert!(supervisor.list().is_empty());
    assert!(recorder.seen().is_empty());

    // Y sigue admitiendo procesos.
    let mut running = start(
        &supervisor,
        fake("success", "failed-spawn-after"),
        Labels::new(),
    )
    .await;
    while running.events.recv().await.is_some() {}
    assert!(running.exit().await.success());
}

/// Un observador que entra en pánico en `on_registered` no deja una entrada huérfana (que bloquearía el apagado
/// para siempre): el pánico llega a quien llamó a `spawn`, el proceso muere con su handle y el registro se vacía.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_panicking_observer_leaves_no_stale_entry_and_no_live_process() {
    let observer = Arc::new(Panicking::default());
    let supervisor = Arc::new(Supervisor::with_observer(observer.clone()));
    let spec = fake("hang", "panicking-observer");

    let spawning = {
        let supervisor = Arc::clone(&supervisor);
        tokio::spawn(async move { supervisor.spawn(spec, Labels::new()).await.map(|_| ()) })
    };
    let joined = spawning.await;

    assert!(
        joined.as_ref().is_err_and(tokio::task::JoinError::is_panic),
        "{joined:?}"
    );
    let identity = observer
        .identity
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
        .expect("the observer saw the process alive");
    assert!(gone_within(&identity).await, "the process survived");
    registry_empties(&supervisor).await;
    // No se avisa de la salida de un proceso cuyo registro no llegó a completarse.
    assert!(observer.recorder.exited().is_empty());
    // Y el apagado no se queda esperando.
    timeout(PATIENCE, supervisor.shutdown_all(Duration::from_secs(1)))
        .await
        .expect("the shutdown does not hang");
}
