//! La cancelación escalonada y los timeouts, probados con procesos de verdad (`fake-agent`) y en
//! tiempo real, con márgenes. La lógica de los relojes (`tokio::time::pause`) se prueba aparte, en los tests
//! unitarios de `timeouts.rs` y `cancel.rs`.
//!
//! Qué comprueban:
//!
//! - **La causa**: `Cancelled` si el proceso sale dentro de la gracia, `Killed` si hubo que matarlo, `Timeout`
//!   con el timeout que venció (y no `Killed` aunque hiciera falta matarlo), y que cuenta la primera petición.
//! - **Los plazos**: `hang` se cancela en ≤ gracia + 1 s, y un `idle_timeout` mayor que el silencio de `slow`
//!   no mata.
//! - **El árbol**: tras cancelar no queda ningún descendiente, y los huérfanos de un hijo raíz que salió
//!   dentro de la gracia no esperan a `kill_grace`.
//!
//! **Qué es un fallo del agente y qué no.** En Windows, matar el árbol hace salir al hijo raíz con el código
//! 1 (`TerminateJobObject`): por eso estos tests miran `ExitInfo::reason` y no el código, salvo para
//! comprobar que el código no se ha tocado.
//!
//! **El binario.** Como en `spawn.rs` y `tree_kill.rs`, `fake-agent` se busca junto al ejecutable del test y,
//! si falta, se compila con `cargo build -p fake-agent`.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use af_process::{
    EnvSpec, Executable, ExitInfo, ExitReason, ProcessError, ProcessEvent, ProcessHandle,
    ProcessSpec, StdinMode, TimeoutKind, spawn,
};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tokio::sync::mpsc;
use tokio::time::{sleep, timeout};

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

/// Lo más que se espera a un evento o al final de un proceso.
const PATIENCE: Duration = Duration::from_secs(60);

/// Lo más que se espera a que el sistema operativo retire un árbol que ya se mató.
const GONE_PATIENCE: Duration = Duration::from_secs(10);

/// Lo que `hang` tarda en instalar su manejador de señales tras decir que ha arrancado (en Unix, un `SIGTERM`
/// que llegara antes lo mataría: en Windows no hay nada que instalar).
const HANDLER_SETTLE: Duration = Duration::from_millis(300);

/// El margen del criterio de aceptación: `hang` termina en ≤ gracia + 1 s.
const ACCEPTANCE_MARGIN: Duration = Duration::from_secs(1);

/// El binario de `fake-agent`.
fn fake_agent() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let test_exe = std::env::current_exe().expect("the path of the test executable");
        // target/<perfil>/deps/cancel-<hash>[.exe] → target/<perfil>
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
        .join("process-cancel")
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

/// Un proceso en marcha y su canal de eventos.
struct Running {
    handle: ProcessHandle,
    events: mpsc::Receiver<ProcessEvent>,
}

/// Lanza `spec` y no lo suelta.
async fn start(spec: ProcessSpec) -> Running {
    let mut handle = spawn(spec).await.expect("spawn");
    let events = handle.events();
    Running { handle, events }
}

impl Running {
    /// Espera a la primera línea de stdout (el proceso ya está en marcha) y recoge los eventos hasta entonces.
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

    /// Espera a que el proceso diga que arrancó (en `hang`, también a que haya instalado su manejador).
    async fn settled(mut self) -> Self {
        self.until_first_line().await;
        sleep(HANDLER_SETTLE).await;
        self
    }

    /// Recoge todos los eventos hasta que el canal se cierra.
    async fn collect(&mut self) -> Vec<ProcessEvent> {
        let mut all = Vec::new();
        loop {
            match timeout(PATIENCE, self.events.recv()).await {
                Ok(Some(event)) => all.push(event),
                Ok(None) => return all,
                Err(_) => panic!("no event for {PATIENCE:?} after {} events", all.len()),
            }
        }
    }

    /// Espera al resultado, recoge los eventos que quedan y comprueba la garantía de siempre: `Exited` es el
    /// último evento y es lo mismo que devuelve `wait()`.
    async fn finish(&mut self) -> ExitInfo {
        let exit = timeout(PATIENCE, self.handle.wait())
            .await
            .expect("the process finishes in time");
        let events = self.collect().await;
        assert!(
            matches!(events.last(), Some(ProcessEvent::Exited(info)) if *info == exit),
            "Exited must be the last event and match wait(): {events:?}"
        );
        exit
    }
}

/// Espera a que el escenario anuncie el pid de su nieto (`tool_output` con `pid=<n>`).
async fn announced_grandchild(events: &mut mpsc::Receiver<ProcessEvent>) -> u32 {
    loop {
        match timeout(PATIENCE, events.recv())
            .await
            .expect("an event in time")
        {
            Some(ProcessEvent::Stdout(line)) => {
                let text = line.to_string_lossy();
                if text.starts_with(r#"{"type":"tool_output""#)
                    && let Some((_, rest)) = text.split_once("pid=")
                {
                    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
                    return digits.parse().expect("the grandchild pid is a number");
                }
            }
            Some(_) => {}
            None => panic!("the process ended before announcing its grandchild"),
        }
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

/// Mata solo el proceso `pid`, sin tocar a sus descendientes, como lo haría un proceso ajeno. Si ya no existe
/// no hace nada.
fn kill_only(pid: u32) {
    let id = Pid::from_u32(pid);
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::Some(&[id]), true);
    if let Some(process) = system.process(id) {
        process.kill();
    }
}

// ---------------------------------------------------------------------------------------------
// Cancelar
// ---------------------------------------------------------------------------------------------

/// El criterio de aceptación: con `hang` (que ignora el stdin y las señales), la cancelación termina
/// en ≤ gracia + 1 s. Y como no salió dentro de la gracia, la causa es `Killed`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cancelling_hang_ends_within_the_grace_plus_one_second() {
    let grace = Duration::from_secs(2);
    let mut spec = fake("hang", "hang-cancel");
    spec.stdin = StdinMode::Piped;
    let mut hang = start(spec).await.settled().await;

    let cancelled_at = Instant::now();
    hang.handle.cancel(grace);
    let exit = hang.finish().await;
    let took = cancelled_at.elapsed();

    assert_eq!(exit.reason, ExitReason::Killed, "{exit:?}");
    assert!(
        took >= grace.mul_f64(0.9),
        "it ended in {took:?}, before the grace of {grace:?}: the grace was not given"
    );
    assert!(
        took <= grace + ACCEPTANCE_MARGIN,
        "it took {took:?}, more than the grace {grace:?} plus {ACCEPTANCE_MARGIN:?}"
    );
    // TerminateJobObject hace salir al hijo raíz con el código 1; en Unix lo mata un SIGKILL. Ni lo uno ni lo
    // otro es un fallo del agente: lo dice `reason`.
    #[cfg(windows)]
    assert_eq!(exit.code, Some(1), "{exit:?}");
    #[cfg(unix)]
    assert_eq!(exit.signal, Some(9), "{exit:?}");
}

/// Un proceso que obedece al cierre del stdin sale dentro de la gracia: la causa es `Cancelled`, con su
/// código de salida (el suyo, no el de matarlo), y mucho antes de que se agote la gracia.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_process_that_leaves_when_its_stdin_closes_is_cancelled_not_killed() {
    let grace = Duration::from_secs(30);
    let mut spec = fake("multi-turn-stdin", "cancel-stdin");
    spec.stdin = StdinMode::Piped;
    let mut running = start(spec).await;
    let stdin = running.handle.stdin().expect("piped stdin");

    // Está vivo y respondiendo: cada línea es un turno.
    stdin.write("one\n").await.expect("write a line");
    loop {
        match timeout(PATIENCE, running.events.recv())
            .await
            .expect("an event in time")
        {
            Some(ProcessEvent::Stdout(line)) if line.to_string_lossy().contains("echo: one") => {
                break;
            }
            Some(_) => {}
            None => panic!("the process ended before answering"),
        }
    }

    let cancelled_at = Instant::now();
    running.handle.cancel(grace);
    let exit = running.finish().await;

    assert_eq!(exit.reason, ExitReason::Cancelled, "{exit:?}");
    // Salió por su propio pie al ver el fin de su stdin: su código, no el de matarlo.
    assert_eq!(exit.code, Some(0), "{exit:?}");
    assert!(
        cancelled_at.elapsed() < Duration::from_secs(10),
        "it took {:?}: it waited for the grace",
        cancelled_at.elapsed()
    );
    // Y el stdin ya no admite más (la tarea que escribe se detiene en cuanto la ve el runtime, no en el acto).
    let closed = timeout(Duration::from_secs(5), async {
        while !matches!(stdin.write("late\n").await, Err(ProcessError::StdinClosed)) {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    assert!(closed.is_ok(), "the stdin still accepts writes");
}

/// Cancelar un árbol (`spawn-grandchild`) no deja a ningún descendiente. En Windows nadie obedece y se agota
/// la gracia (`Killed`); en Unix el `SIGTERM` al grupo mata al raíz y al nieto dentro de la gracia
/// (`Cancelled`, señal 15).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cancelling_a_tree_leaves_no_descendant_alive() {
    let mut spec = fake("spawn-grandchild", "cancel-tree");
    spec.stdin = StdinMode::Piped;
    let mut tree = start(spec).await;
    let grandchild_pid = announced_grandchild(&mut tree.events).await;
    let grandchild = identity_of(grandchild_pid).expect("the grandchild is alive");
    let root = identity_of(tree.handle.pid()).expect("the root is alive");

    tree.handle.cancel(Duration::from_secs(1));
    let exit = tree.finish().await;

    #[cfg(windows)]
    assert_eq!(exit.reason, ExitReason::Killed, "{exit:?}");
    #[cfg(unix)]
    {
        assert_eq!(exit.reason, ExitReason::Cancelled, "{exit:?}");
        assert_eq!(exit.signal, Some(15), "{exit:?}");
    }
    assert!(gone_within(&root).await, "the root survived the cancel");
    assert!(
        gone_within(&grandchild).await,
        "the grandchild survived the cancel"
    );
}

/// `cancel` y después `kill`: el `kill` adelanta el final (no se espera a los 60 s de la gracia) y, como hubo
/// que matarlo, es un `Killed`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_kill_after_a_cancel_ends_at_once_and_counts_as_killed() {
    let mut hang = start(fake("hang", "cancel-then-kill"))
        .await
        .settled()
        .await;

    let started = Instant::now();
    hang.handle.cancel(Duration::from_secs(60));
    hang.handle.kill();
    let exit = hang.finish().await;

    assert_eq!(exit.reason, ExitReason::Killed, "{exit:?}");
    assert!(
        started.elapsed() < Duration::from_secs(10),
        "it took {:?}: it waited for the grace of the cancel",
        started.elapsed()
    );
}

/// Cuenta la primera petición: una segunda `cancel` con una gracia mucho más larga no alarga la primera.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_second_cancel_does_not_extend_the_grace_of_the_first() {
    let grace = Duration::from_secs(1);
    let mut hang = start(fake("hang", "cancel-twice")).await.settled().await;

    let started = Instant::now();
    hang.handle.cancel(grace);
    hang.handle.cancel(Duration::from_secs(60));
    let exit = hang.finish().await;

    assert_eq!(exit.reason, ExitReason::Killed, "{exit:?}");
    assert!(
        started.elapsed() <= grace + ACCEPTANCE_MARGIN,
        "it took {:?}: the second cancel won",
        started.elapsed()
    );
}

/// Cancelar un proceso que ya terminó no hace nada: el resultado es el de siempre.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cancelling_a_process_that_already_exited_changes_nothing() {
    let mut done = start(fake("success", "cancel-late")).await;
    let exit = done.finish().await;
    assert!(exit.success(), "{exit:?}");

    done.handle.cancel(Duration::from_millis(100));
    done.handle.kill();
    assert_eq!(done.handle.wait().await, exit);
}

// ---------------------------------------------------------------------------------------------
// El `wall_timeout`
// ---------------------------------------------------------------------------------------------

/// Con `hang` (que no obedece a nada) vence el plazo, se espera la gracia y se mata. La causa es
/// `Timeout(Wall)`, no `Killed`: el código 1 de Windows no la cambia.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_wall_timeout_stops_a_hanging_process_and_says_so() {
    let wall = Duration::from_secs(1);
    let grace = Duration::from_secs(1);
    let mut spec = fake("hang", "wall-hang");
    spec.limits.wall_timeout = Some(wall);
    spec.limits.kill_grace = grace;
    let mut hang = start(spec).await;

    let exit = hang.finish().await;

    assert_eq!(
        exit.reason,
        ExitReason::Timeout(TimeoutKind::Wall),
        "{exit:?}"
    );
    // Duró el plazo más la gracia (nadie lo obedeció), y no más: el plazo y la gracia, con el margen de
    // aceptación.
    assert!(
        exit.duration >= (wall + grace).mul_f64(0.9),
        "it lasted {:?}, less than the timeout {wall:?} plus the grace {grace:?}",
        exit.duration
    );
    assert!(
        exit.duration <= wall + grace + ACCEPTANCE_MARGIN,
        "it lasted {:?}",
        exit.duration
    );
    #[cfg(windows)]
    assert_eq!(exit.code, Some(1), "{exit:?}");
}

/// Un proceso que sale al cerrarse su stdin sale dentro de la gracia del timeout: sigue siendo un
/// `Timeout(Wall)` (la causa es el plazo), con su código de salida.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_wall_timeout_is_a_timeout_even_when_the_process_obeys() {
    let mut spec = fake("multi-turn-stdin", "wall-obeys");
    spec.stdin = StdinMode::Piped;
    spec.limits.wall_timeout = Some(Duration::from_millis(500));
    spec.limits.kill_grace = Duration::from_secs(30);
    let mut running = start(spec).await;

    let exit = running.finish().await;

    assert_eq!(
        exit.reason,
        ExitReason::Timeout(TimeoutKind::Wall),
        "{exit:?}"
    );
    assert_eq!(exit.code, Some(0), "{exit:?}");
    assert!(
        exit.duration < Duration::from_secs(10),
        "it waited for the grace: {:?}",
        exit.duration
    );
}

/// Con el timeout ya vencido y el proceso en su gracia, un `kill()` lo mata al momento pero la causa sigue
/// siendo la primera: `Timeout(Wall)`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_kill_during_the_grace_of_a_timeout_keeps_the_timeout_as_the_cause() {
    let mut spec = fake("hang", "wall-then-kill");
    spec.limits.wall_timeout = Some(Duration::from_millis(500));
    spec.limits.kill_grace = Duration::from_secs(60);
    let mut hang = start(spec).await;

    // El plazo vence a los 500 ms y la gracia (60 s) está corriendo.
    sleep(Duration::from_millis(1_500)).await;
    let killed_at = Instant::now();
    hang.handle.kill();
    let exit = hang.finish().await;

    assert_eq!(
        exit.reason,
        ExitReason::Timeout(TimeoutKind::Wall),
        "{exit:?}"
    );
    assert!(
        killed_at.elapsed() < Duration::from_secs(10),
        "it took {:?}: it waited for the grace",
        killed_at.elapsed()
    );
}

// ---------------------------------------------------------------------------------------------
// El `idle_timeout`
// ---------------------------------------------------------------------------------------------

/// `slow` calla `delay_ms` milisegundos entre su primera línea y la segunda.
fn slow(test: &str, delay_ms: u64) -> ProcessSpec {
    let mut spec = fake("slow", test);
    spec.env = EnvSpec::empty().set("FAKE_AGENT_DELAY_MS", delay_ms.to_string());
    spec
}

/// El criterio de aceptación: con `slow`, un `idle_timeout` mayor que el silencio no mata.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_idle_timeout_longer_than_the_silence_does_not_kill() {
    let silence = Duration::from_millis(1_000);
    let mut spec = slow("idle-longer", 1_000);
    spec.limits.idle_timeout = Some(Duration::from_secs(5));
    let mut slow = start(spec).await;

    let exit = slow.finish().await;

    assert!(exit.success(), "{exit:?}");
    assert!(
        exit.duration >= silence.mul_f64(0.9),
        "it ended in {:?}: the silence did not happen",
        exit.duration
    );
}

/// Un `idle_timeout` menor que el silencio sí lo detiene, y se cuenta desde el último byte: lo detiene mucho
/// antes de que acabe su silencio de 20 s.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_idle_timeout_shorter_than_the_silence_stops_the_process() {
    let idle = Duration::from_secs(1);
    let grace = Duration::from_millis(500);
    let mut spec = slow("idle-shorter", 20_000);
    spec.limits.idle_timeout = Some(idle);
    spec.limits.kill_grace = grace;
    let mut slow = start(spec).await;

    let exit = slow.finish().await;

    assert_eq!(
        exit.reason,
        ExitReason::Timeout(TimeoutKind::Idle),
        "{exit:?}"
    );
    assert!(
        exit.duration >= idle.mul_f64(0.9),
        "it was stopped after {:?}, before the idle timeout {idle:?}",
        exit.duration
    );
    assert!(
        exit.duration <= idle + grace + Duration::from_secs(5),
        "it was stopped after {:?}: the silence of 20 s decided, not the timeout",
        exit.duration
    );
}

// ---------------------------------------------------------------------------------------------
// Los huérfanos
// ---------------------------------------------------------------------------------------------

/// Si el hijo raíz sale solo dentro de la gracia de una cancelación y deja a un nieto con los pipes abiertos,
/// el nieto muere a más tardar cuando se agota **esa gracia**, no a los `kill_grace` (60 s aquí) de la salida
/// del raíz. La causa es `Cancelled`: el raíz salió dentro de la gracia.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_orphans_of_a_cancelled_process_die_with_the_grace_of_the_cancel() {
    let grace = Duration::from_secs(3);
    let mut spec = fake("spawn-grandchild", "cancel-orphans");
    spec.limits.kill_grace = Duration::from_secs(60);
    let mut tree = start(spec).await;
    let grandchild_pid = announced_grandchild(&mut tree.events).await;
    let grandchild = identity_of(grandchild_pid).expect("the grandchild is alive");
    let root = tree.handle.pid();

    let cancelled_at = Instant::now();
    tree.handle.cancel(grace);
    // Se deja que el supervisor atienda la cancelación antes de que salga el raíz: si saliera antes, no habría
    // nada que cancelar (la causa sería `Normal`).
    sleep(Duration::from_millis(300)).await;
    // El hijo raíz sale por su cuenta, dentro de la gracia. El nieto queda huérfano con stdout y stderr
    // abiertos. (En Unix el `SIGTERM` ya los habrá matado a los dos, y entonces no hay huérfano.)
    kill_only(root);
    let exit = tree.finish().await;
    let took = cancelled_at.elapsed();

    assert_eq!(exit.reason, ExitReason::Cancelled, "{exit:?}");
    assert!(
        took < Duration::from_secs(20),
        "it took {took:?}: it waited for the 60 s of kill_grace"
    );
    // En Windows nadie más mata al nieto: espera a que se agote la gracia de la cancelación.
    #[cfg(windows)]
    assert!(
        took >= grace.mul_f64(0.8),
        "it ended in {took:?}, before the grace {grace:?} of the cancel ran out"
    );
    assert!(
        gone_within(&grandchild).await,
        "the grandchild survived the cancel"
    );
}
