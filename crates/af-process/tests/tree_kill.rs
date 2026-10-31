//! La contención del árbol de procesos, probada con procesos de verdad (`fake-agent`).
//!
//! El escenario `spawn-grandchild` arranca un **nieto** que sigue vivo hasta que lo maten. Cada test
//! lanza ese árbol con `af_process::spawn`, lo mira con `sysinfo` (que enumera los procesos del
//! sistema, no los que cree tener `af-process`) y comprueba que, al terminar, no sobrevive nadie:
//! ni el hijo raíz, ni el nieto, ni, en Windows, el `conhost.exe` oculto que trae `CREATE_NO_WINDOW`.
//!
//! **Quién cuenta como superviviente.** Un proceso se identifica por `(pid, hora de inicio, nombre)`, no
//! solo por el pid: los sistemas operativos reutilizan los pid. Los zombis de Unix (muertos
//! pero sin recoger) no cuentan: no ejecutan nada.
//!
//! **El binario.** Como en `spawn.rs`, `fake-agent` se busca junto al ejecutable del test y, si falta, se
//! compila con `cargo build -p fake-agent`.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use af_process::{
    Executable, ExitInfo, ExitReason, ProcessEvent, ProcessHandle, ProcessSpec, spawn,
};
use sysinfo::{Pid, ProcessStatus, ProcessesToUpdate, System};
use tokio::sync::mpsc;
use tokio::time::{sleep, timeout};

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

/// Lo más que se espera a un evento o al final de un proceso.
const PATIENCE: Duration = Duration::from_secs(60);

/// Lo más que se espera a que el sistema operativo termine de retirar un árbol que ya se mató. La muerte es
/// inmediata, pero un proceso terminado sigue en la tabla unos milisegundos.
const GONE_PATIENCE: Duration = Duration::from_secs(10);

/// Cuántas veces se repite la comprobación de aceptación.
const REPETITIONS: usize = 20;

/// El binario de `fake-agent`.
fn fake_agent() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let test_exe = std::env::current_exe().expect("the path of the test executable");
        // target/<perfil>/deps/tree_kill-<hash>[.exe] → target/<perfil>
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
        .join("process-tree-kill")
        .join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create the working directory");
    dir
}

/// `fake-agent --scenario <scenario>` con el entorno vacío y la gracia indicada.
fn fake(scenario: &str, test: &str, kill_grace: Duration) -> ProcessSpec {
    let program = Executable::resolve(fake_agent()).expect("fake-agent is an absolute file");
    let mut spec = ProcessSpec::new(program, workdir(test)).args(["--scenario", scenario]);
    spec.limits.kill_grace = kill_grace;
    spec
}

/// Recoge todos los eventos hasta que el canal se cierra.
async fn collect(events: &mut mpsc::Receiver<ProcessEvent>) -> Vec<ProcessEvent> {
    let mut all = Vec::new();
    loop {
        match timeout(PATIENCE, events.recv()).await {
            Ok(Some(event)) => all.push(event),
            Ok(None) => return all,
            Err(_) => panic!("no event for {PATIENCE:?} after {} events", all.len()),
        }
    }
}

/// Espera al resultado de `handle`.
async fn wait(handle: &ProcessHandle) -> ExitInfo {
    timeout(PATIENCE, handle.wait())
        .await
        .expect("the process finishes in time")
}

/// Comprueba que el último evento es el `Exited` que devuelve `wait()`: la garantía de siempre, que la
/// contención no puede romper.
fn assert_exited_last(events: &[ProcessEvent], exit: &ExitInfo) {
    assert!(
        matches!(events.last(), Some(ProcessEvent::Exited(info)) if info == exit),
        "Exited must be the last event and match wait(): {events:?}"
    );
}

// ---------------------------------------------------------------------------------------------
// Mirar el sistema con `sysinfo`
// ---------------------------------------------------------------------------------------------

/// Un proceso del sistema, tal y como lo ve `sysinfo`.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Proc {
    pid: u32,
    /// Segundos desde la época: la resolución de `sysinfo`.
    start_time: u64,
    /// En minúsculas y sin `.exe`.
    name: String,
    parent: Option<u32>,
}

fn normalize(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    lower.strip_suffix(".exe").unwrap_or(&lower).to_owned()
}

/// Todos los procesos vivos del sistema (sin los zombis).
fn snapshot() -> Vec<Proc> {
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::All, true);
    system
        .processes()
        .iter()
        .filter(|(_, process)| {
            !matches!(
                process.status(),
                ProcessStatus::Zombie | ProcessStatus::Dead
            )
        })
        .map(|(pid, process)| Proc {
            pid: pid.as_u32(),
            start_time: process.start_time(),
            name: normalize(&process.name().to_string_lossy()),
            parent: process.parent().map(Pid::as_u32),
        })
        .collect()
}

/// `root` y todos sus descendientes por la relación padre-hijo. Se descartan los enlaces imposibles (un hijo
/// no nace antes que su padre: un pid reutilizado).
fn tree_of(root: u32, all: &[Proc]) -> Vec<Proc> {
    let mut tree: Vec<Proc> = all.iter().filter(|p| p.pid == root).cloned().collect();
    let mut frontier = vec![root];
    while let Some(parent_pid) = frontier.pop() {
        let parent_start = all
            .iter()
            .find(|p| p.pid == parent_pid)
            .map_or(0, |p| p.start_time);
        for process in all {
            let linked = process.parent == Some(parent_pid) && process.pid != parent_pid;
            if linked
                && process.start_time >= parent_start
                && !tree.iter().any(|seen| seen.pid == process.pid)
            {
                tree.push(process.clone());
                frontier.push(process.pid);
            }
        }
    }
    tree
}

/// Los procesos de `members` que siguen vivos (mismo pid, mismo inicio y mismo nombre).
fn alive(members: &[Proc]) -> Vec<Proc> {
    let now = snapshot();
    members
        .iter()
        .filter(|member| {
            now.iter().any(|p| {
                p.pid == member.pid && p.start_time == member.start_time && p.name == member.name
            })
        })
        .cloned()
        .collect()
}

/// Sondea hasta que no quede ninguno de `members` o venza el plazo. Devuelve los que sigan vivos.
async fn wait_until_gone(members: &[Proc]) -> Vec<Proc> {
    let deadline = Instant::now() + GONE_PATIENCE;
    loop {
        let still_alive = alive(members);
        if still_alive.is_empty() || Instant::now() >= deadline {
            return still_alive;
        }
        sleep(Duration::from_millis(50)).await;
    }
}

/// Mata solo el proceso `pid` (sin tocar a sus descendientes), como lo haría un proceso ajeno.
fn kill_only(pid: u32) {
    let pid = Pid::from_u32(pid);
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
    let process = system.process(pid).expect("the process to kill exists");
    assert!(process.kill(), "could not kill the process {pid}");
}

// ---------------------------------------------------------------------------------------------
// El árbol de prueba
// ---------------------------------------------------------------------------------------------

/// Un `spawn-grandchild` en marcha: el hijo raíz, su nieto y lo que `sysinfo` vio de ellos.
struct Tree {
    handle: ProcessHandle,
    events: mpsc::Receiver<ProcessEvent>,
    /// El pid del nieto.
    grandchild: u32,
    /// El hijo raíz y todos sus descendientes, observados con el árbol ya completo.
    members: Vec<Proc>,
}

/// Lanza `spawn-grandchild` y espera a tener el árbol entero en la tabla de procesos.
async fn start_tree(test: &str, kill_grace: Duration) -> Tree {
    let mut handle = spawn(fake("spawn-grandchild", test, kill_grace))
        .await
        .expect("spawn");
    let mut events = handle.events();
    let grandchild = announced_grandchild(&mut events).await;
    let members = wait_for_tree(handle.pid(), grandchild).await;
    Tree {
        handle,
        events,
        grandchild,
        members,
    }
}

/// Lee los eventos hasta que el escenario anuncia el pid de su nieto (`tool_output` con `pid=<n>`).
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

/// Espera a que `sysinfo` vea al nieto colgando del hijo raíz y devuelve el árbol.
async fn wait_for_tree(root: u32, grandchild: u32) -> Vec<Proc> {
    let deadline = Instant::now() + GONE_PATIENCE;
    loop {
        let tree = tree_of(root, &snapshot());
        if tree.iter().any(|p| p.pid == grandchild) {
            return tree;
        }
        assert!(
            Instant::now() < deadline,
            "the grandchild {grandchild} never showed up under {root}: {tree:?}"
        );
        sleep(Duration::from_millis(25)).await;
    }
}

impl Tree {
    /// Cuántos procesos de `members` se llaman `name`.
    fn count(&self, name: &str) -> usize {
        self.members.iter().filter(|p| p.name == name).count()
    }

    /// Comprueba la forma del árbol: el hijo raíz y el nieto, y en Windows el `conhost.exe` oculto que trae
    /// `CREATE_NO_WINDOW`, que es hijo del raíz y miembro del Job.
    fn assert_shape(&self) {
        let root = self.handle.pid();
        let shape = format!("{:?}", self.members);
        assert_eq!(self.count("fake-agent"), 2, "root and grandchild: {shape}");
        let grandchild = self.members.iter().find(|p| p.pid == self.grandchild);
        assert_eq!(
            grandchild.and_then(|p| p.parent),
            Some(root),
            "the grandchild hangs from the root: {shape}"
        );
        let hidden_consoles = if cfg!(windows) { 1 } else { 0 };
        assert_eq!(
            self.count("conhost"),
            hidden_consoles,
            "the hidden console of CREATE_NO_WINDOW: {shape}"
        );
        assert_eq!(self.members.len(), 2 + hidden_consoles, "{shape}");
    }

    /// Espera a que nadie del árbol siga vivo.
    async fn assert_all_gone(&self, context: &str) {
        let survivors = wait_until_gone(&self.members).await;
        assert!(
            survivors.is_empty(),
            "{context}: the tree left survivors: {survivors:?}"
        );
    }
}

// ---------------------------------------------------------------------------------------------
// Matar el árbol
// ---------------------------------------------------------------------------------------------

/// El criterio de aceptación: con `spawn-grandchild`, tras `kill()` no queda ningún descendiente
/// vivo, en 20 repeticiones.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn kill_leaves_no_descendant_alive_in_20_repetitions() {
    // La gracia es larga a propósito: si el árbol muere por `kill()` y no por la gracia, `Exited` llega
    // mucho antes.
    let grace = Duration::from_secs(30);
    for round in 1..=REPETITIONS {
        let mut tree = start_tree(&format!("kill-{round}"), grace).await;
        tree.assert_shape();

        let killed_at = Instant::now();
        tree.handle.kill();
        let exit = wait(&tree.handle).await;
        let events = collect(&mut tree.events).await;

        assert_eq!(exit.reason, ExitReason::Killed, "round {round}: {exit:?}");
        assert!(
            killed_at.elapsed() < Duration::from_secs(10),
            "round {round}: kill() took {:?}, as if it waited for the grace",
            killed_at.elapsed()
        );
        // TerminateJobObject hace salir al hijo raíz con código 1. En Unix es la señal 9.
        #[cfg(windows)]
        assert_eq!(exit.code, Some(1), "round {round}: {exit:?}");
        #[cfg(unix)]
        assert_eq!(exit.signal, Some(9), "round {round}: {exit:?}");
        assert_exited_last(&events, &exit);
        tree.assert_all_gone(&format!("round {round}")).await;
    }
}

/// Soltar el handle mata el árbol entero, como `kill()`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn dropping_the_handle_kills_the_whole_tree() {
    let Tree {
        handle,
        mut events,
        members,
        ..
    } = start_tree("drop-handle", Duration::from_secs(30)).await;

    drop(handle);
    // Con el receptor aún vivo se ve cómo termina: `Killed`, y `Exited` el último.
    let rest = collect(&mut events).await;
    match rest.last() {
        Some(ProcessEvent::Exited(info)) => assert_eq!(info.reason, ExitReason::Killed, "{info:?}"),
        other => panic!("the last event was {other:?}"),
    }
    let survivors = wait_until_gone(&members).await;
    assert!(survivors.is_empty(), "{survivors:?}");
}

/// Si el runtime se apaga con el proceso en marcha, la tarea supervisora se descarta sin llegar a atender
/// ninguna petición: el árbol muere igualmente, porque soltar la contención lo mata (en Windows lo hace el
/// kernel al cerrar el handle del Job; en Unix, el destructor).
#[test]
fn dropping_the_runtime_kills_the_whole_tree() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("build a runtime");
    let (handle, members) = runtime.block_on(async {
        let tree = start_tree("drop-runtime", Duration::from_secs(30)).await;
        (tree.handle, tree.members)
    });

    // El handle sigue vivo: no hay ninguna petición de `kill`. Se descarta solo el runtime y, con él, la
    // tarea que era dueña del árbol.
    drop(runtime);

    let verifier = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("build a runtime");
    let survivors = verifier.block_on(wait_until_gone(&members));
    drop(handle);
    assert!(survivors.is_empty(), "{survivors:?}");
}

/// Si el hijo raíz muere solo y deja descendientes con los pipes abiertos, `Exited` espera `kill_grace` y,
/// pasada la gracia, el supervisor mata lo que quedaba (el criterio que se pide a la gracia).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn descendants_of_a_root_that_exited_alone_are_killed_after_the_grace() {
    let grace = Duration::from_millis(1_500);
    let mut tree = start_tree("orphans-grace", grace).await;
    let root = tree.handle.pid();

    // Solo el hijo raíz: el nieto queda huérfano, con stdout y stderr abiertos.
    let root_died_at = Instant::now();
    kill_only(root);
    let events = collect(&mut tree.events).await;
    let exit = wait(&tree.handle).await;
    let waited = root_died_at.elapsed();

    assert_exited_last(&events, &exit);
    // No fue `kill()` ni el tope de bytes: el hijo raíz salió solo, y esa causa no cambia.
    assert_ne!(exit.reason, ExitReason::Killed, "{exit:?}");
    assert!(
        waited >= grace.mul_f64(0.8),
        "Exited arrived after {waited:?}, before the grace {grace:?} ran out"
    );
    assert!(waited < grace + GONE_PATIENCE, "Exited took {waited:?}");
    tree.assert_all_gone("after the grace").await;
}

/// `kill()` con el hijo raíz ya fuera mata a los huérfanos de inmediato, sin esperar a la gracia.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn kill_after_the_root_exited_reaps_the_orphans_without_waiting_for_the_grace() {
    let grace = Duration::from_secs(60);
    let mut tree = start_tree("orphans-kill", grace).await;
    let root = tree.handle.pid();

    kill_only(root);
    // Con el nieto vivo y sus pipes abiertos, el supervisor sigue esperando a la gracia.
    assert!(
        timeout(Duration::from_millis(700), tree.handle.wait())
            .await
            .is_err(),
        "wait() returned while a descendant was alive and the grace was running"
    );

    let killed_at = Instant::now();
    tree.handle.kill();
    let exit = wait(&tree.handle).await;
    let events = collect(&mut tree.events).await;
    assert_exited_last(&events, &exit);
    assert!(
        killed_at.elapsed() < Duration::from_secs(10),
        "kill() took {:?}: it waited for the grace",
        killed_at.elapsed()
    );
    // La causa la fijó la salida del hijo raíz, anterior al `kill()`.
    assert_ne!(exit.reason, ExitReason::Killed, "{exit:?}");
    tree.assert_all_gone("after kill()").await;
}

// ---------------------------------------------------------------------------------------------
// La identidad para `Recovery`
// ---------------------------------------------------------------------------------------------

/// `ProcessHandle::containment()` da lo que el sistema operativo dice del hijo raíz.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_containment_info_identifies_the_root_the_way_the_system_does() {
    let mut handle = spawn(fake("hang", "identity", Duration::from_secs(5)))
        .await
        .expect("spawn");
    let mut events = handle.events();
    let info = handle.containment().clone();

    assert_eq!(info.pid, handle.pid());
    let seen = snapshot()
        .into_iter()
        .find(|p| p.pid == info.pid)
        .expect("the root is in the process table");
    assert_eq!(
        info.name.as_deref().map(normalize).as_deref(),
        Some(seen.name.as_str())
    );
    assert_eq!(info.os_start_time, Some(seen.start_time));
    // Unix: el hijo raíz es el líder de su propio grupo.
    assert_eq!(info.job_or_pgid, cfg!(unix).then_some(info.pid));
    #[cfg(unix)]
    assert_eq!(process_group_of(info.pid), info.pid);

    handle.kill();
    let _ = collect(&mut events).await;
    let _ = wait(&handle).await;
}

/// El grupo de procesos de `pid`, según `ps`.
#[cfg(unix)]
fn process_group_of(pid: u32) -> u32 {
    let output = Command::new("ps")
        .args(["-o", "pgid=", "-p", &pid.to_string()])
        .output()
        .expect("run ps");
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse()
        .expect("ps prints the process group")
}

// ---------------------------------------------------------------------------------------------
// La muerte del dueño del Job (solo Windows)
// ---------------------------------------------------------------------------------------------
//
// Que AgentForge muera de golpe, sin destructores, es el caso que solo el kernel puede resolver: en Windows
// lo hace el Job Object con `KILL_ON_JOB_CLOSE` al cerrarse su último handle. En Unix no hay equivalente
// (ahí es `Recovery` quien recoge los grupos huérfanos), así que estos tests son de Windows.
//
// El «dueño» es este mismo ejecutable de tests lanzado de nuevo con `--exact holder_entry` y una variable de
// entorno que lo convierte en el proceso que crea el árbol y se queda esperando. Va **sin consola**
// (`DETACHED_PROCESS`), como la GUI de AgentForge: es el caso en el que un hijo sin `CREATE_NO_WINDOW`
// abriría una ventana. El test lo mata con `TerminateProcess`.

/// El proceso dueño del árbol: no es un test. Sin la variable de entorno que lo activa, no hace nada.
#[cfg(windows)]
#[test]
fn holder_entry() {
    let Ok(mode) = std::env::var(owner_death::HOLDER_MODE) else {
        return;
    };
    let program = PathBuf::from(
        std::env::var_os(owner_death::HOLDER_PROGRAM).expect("the program to run in the tree"),
    );
    let dir = PathBuf::from(
        std::env::var_os(owner_death::HOLDER_DIR).expect("the working directory of the tree"),
    );
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("build a runtime");
    runtime.block_on(async {
        match mode.as_str() {
            owner_death::PRODUCTION => owner_death::hold_production(&program, &dir).await,
            owner_death::NO_KILL_FLAG => owner_death::hold_without_kill_flag(&program).await,
            other => panic!("unknown holder mode {other:?}"),
        }
    });
}

#[cfg(windows)]
mod owner_death {
    use std::fs::File;
    use std::future::Future;
    use std::io::{BufRead, BufReader};
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::{Child, Stdio};

    use process_wrap::tokio::{CommandWrap, CreationFlags, JobObject};
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::System::Threading::CREATE_NO_WINDOW;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible,
    };
    use windows::core::BOOL;

    use super::*;

    pub(super) const HOLDER_MODE: &str = "AF_TEST_HOLDER_MODE";
    pub(super) const HOLDER_PROGRAM: &str = "AF_TEST_HOLDER_PROGRAM";
    pub(super) const HOLDER_DIR: &str = "AF_TEST_HOLDER_DIR";
    /// El árbol lo crea `af_process::spawn`: la configuración de producción.
    pub(super) const PRODUCTION: &str = "production";
    /// El árbol lo crea `process-wrap` con un Job **sin** `KillOnDrop`: el control negativo.
    pub(super) const NO_KILL_FLAG: &str = "no-kill-flag";
    /// Lo que imprime el dueño cuando el árbol está lanzado, seguido del pid del hijo raíz.
    const READY: &str = "HOLDER-READY root=";
    /// `DETACHED_PROCESS`: el proceso no hereda ni crea consola.
    const DETACHED_PROCESS: u32 = 0x0000_0008;

    fn announce(root: u32) {
        println!("{READY}{root}");
    }

    /// El dueño de producción: lanza `spawn-grandchild` con `af_process::spawn` y se queda esperando.
    pub(super) async fn hold_production(program: &Path, dir: &Path) {
        let program = Executable::resolve(program).expect("fake-agent is an absolute file");
        let spec = ProcessSpec::new(program, dir).args(["--scenario", "spawn-grandchild"]);
        let mut handle = spawn(spec).await.expect("spawn");
        let mut events = handle.events();
        announce(handle.pid());
        // Nada cierra el Job salvo la muerte de este proceso.
        while events.recv().await.is_some() {}
        std::future::pending::<()>().await;
        drop(handle);
    }

    /// El control negativo: el mismo árbol, con un Job de `process-wrap` al que **no** se le registra
    /// `KillOnDrop`. Sin ese wrapper el Job no lleva `KILL_ON_JOB_CLOSE`.
    pub(super) async fn hold_without_kill_flag(program: &Path) {
        let mut wrap = CommandWrap::with_new(program, |command| {
            command
                .args(["--scenario", "spawn-grandchild"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
        });
        wrap.wrap(CreationFlags(CREATE_NO_WINDOW));
        wrap.wrap(JobObject);
        let child = wrap
            .spawn()
            .expect("spawn inside a job without KILL_ON_JOB_CLOSE");
        announce(child.id().expect("the process id"));
        std::future::pending::<()>().await;
        drop(child);
    }

    /// El dueño ya lanzado, visto desde el test.
    struct Holder {
        process: Child,
        /// El hijo raíz y todos sus descendientes, observados con el árbol ya completo.
        members: Vec<Proc>,
    }

    impl Drop for Holder {
        /// Que un test que falla no deje procesos: el nieto vive 10 minutos si nadie lo mata.
        fn drop(&mut self) {
            let _ = self.process.kill();
            let _ = self.process.wait();
            let mut system = System::new();
            system.refresh_processes(ProcessesToUpdate::All, true);
            for member in &self.members {
                if let Some(process) = system.process(Pid::from_u32(member.pid))
                    && process.start_time() == member.start_time
                    && normalize(&process.name().to_string_lossy()) == member.name
                {
                    process.kill();
                }
            }
        }
    }

    /// Ejecuta un futuro hasta el final en un runtime propio (estos tests no son `async`).
    fn block_on<F: Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("build a runtime")
            .block_on(future)
    }

    /// Lanza el dueño en el modo `mode`, espera a que anuncie su hijo raíz y a que el árbol esté entero.
    fn start_holder(mode: &str, test: &str) -> Holder {
        let dir = workdir(test);
        let log = File::create(dir.join("holder.log")).expect("create the holder log");
        let mut process = Command::new(std::env::current_exe().expect("this test executable"))
            .args(["--exact", "holder_entry", "--nocapture", "--test-threads=1"])
            .env(HOLDER_MODE, mode)
            .env(HOLDER_PROGRAM, fake_agent())
            .env(HOLDER_DIR, &dir)
            .creation_flags(DETACHED_PROCESS)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::from(log))
            .spawn()
            .expect("launch the holder");
        let stdout = process.stdout.take().expect("the holder stdout");
        // Desde aquí, `Holder::drop` limpia aunque algo falle.
        let mut holder = Holder {
            process,
            members: Vec::new(),
        };
        // Un hilo lee las líneas del dueño para poder ponerle plazo: un dueño que se cuelga sin anunciarse
        // no debe colgar el test. El hilo termina solo cuando el dueño muere y se cierra el pipe.
        let (lines_tx, lines) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if lines_tx.send(line).is_err() {
                    break;
                }
            }
        });
        let root = loop {
            let line = lines.recv_timeout(PATIENCE).unwrap_or_else(|error| {
                panic!(
                    "the holder did not announce its tree ({error}):\n{}",
                    fs::read_to_string(dir.join("holder.log")).unwrap_or_default()
                )
            });
            // El arnés escribe `test holder_entry ... ` sin salto de línea y el anuncio sigue en la misma línea.
            if let Some((_, root)) = line.split_once(READY) {
                break root.trim().parse::<u32>().expect("the root pid");
            }
        };
        holder.members = block_on(async {
            let deadline = Instant::now() + GONE_PATIENCE;
            loop {
                let tree = tree_of(root, &snapshot());
                let agents = tree.iter().filter(|p| p.name == "fake-agent").count();
                let consoles = tree.iter().filter(|p| p.name == "conhost").count();
                // Con la contención de producción, además, el `conhost.exe` oculto del raíz.
                if agents >= 2 && (mode != PRODUCTION || consoles >= 1) {
                    return tree;
                }
                assert!(
                    Instant::now() < deadline,
                    "the tree never completed under {root}: {tree:?}"
                );
                sleep(Duration::from_millis(25)).await;
            }
        });
        holder
    }

    /// Las ventanas visibles de nivel superior que pertenecen a alguno de `pids`, como `(pid, clase)`.
    fn visible_windows_of(pids: &[u32]) -> Vec<(u32, String)> {
        struct Search<'a> {
            pids: &'a [u32],
            found: Vec<(u32, String)>,
        }

        unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
            // SAFETY: `lparam` es el puntero al `Search` que `visible_windows_of` pasa a `EnumWindows`; vive
            // hasta que `EnumWindows` vuelve y solo se usa desde este hilo.
            let search = unsafe { &mut *(lparam.0 as *mut Search<'_>) };
            let mut pid = 0u32;
            // SAFETY: `hwnd` lo entrega `EnumWindows` y `pid` es un `u32` válido y mutable.
            unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            // SAFETY: `hwnd` es válido durante la llamada de enumeración.
            if search.pids.contains(&pid) && unsafe { IsWindowVisible(hwnd) }.as_bool() {
                let mut class = [0u16; 128];
                // SAFETY: `class` es un búfer propio de 128 `u16`; la API devuelve cuántos escribió.
                let written = unsafe { GetClassNameW(hwnd, &mut class) };
                let written = usize::try_from(written).unwrap_or(0).min(class.len());
                search
                    .found
                    .push((pid, String::from_utf16_lossy(&class[..written])));
            }
            BOOL(1)
        }

        let mut search = Search {
            pids,
            found: Vec::new(),
        };
        // SAFETY: `visit` cumple la firma `WNDENUMPROC` y el puntero a `search` es válido y exclusivo durante
        // toda la llamada, que es síncrona.
        let _ =
            unsafe { EnumWindows(Some(visit), LPARAM(&mut search as *mut Search<'_> as isize)) };
        search.found
    }

    /// Con la configuración de producción, el árbol muere con su dueño y no abre ninguna ventana.
    #[test]
    fn the_tree_dies_with_its_owner_and_never_shows_a_window() {
        let mut holder = start_holder(PRODUCTION, "owner-dies");

        // `CREATE_NO_WINDOW`: ningún proceso del árbol (el hijo raíz, el nieto y el `conhost.exe` oculto)
        // tiene una ventana a la vista. El dueño no tiene consola, que es cuando un hijo la abriría.
        let pids: Vec<u32> = holder.members.iter().map(|p| p.pid).collect();
        let windows = visible_windows_of(&pids);
        assert!(
            windows.is_empty(),
            "the tree opened visible windows: {windows:?}"
        );

        // Muere el dueño de golpe: sin destructores, sin cierre ordenado. Solo el kernel puede cerrar su
        // handle del Job.
        holder.process.kill().expect("kill the holder");
        holder.process.wait().expect("reap the holder");
        let survivors = block_on(wait_until_gone(&holder.members));
        assert!(
            survivors.is_empty(),
            "the tree outlived its owner: {survivors:?}"
        );
    }

    /// **Test guardián**. Sin el wrapper `KillOnDrop`, el Job de `process-wrap` no lleva
    /// `KILL_ON_JOB_CLOSE` y el árbol sobrevive a la muerte de su dueño. Es el control negativo del test de
    /// arriba: demuestra que ese test detecta el fallo y vigila que `process-wrap` no cambie. Si empezara a
    /// fallar (el árbol muere sin `KillOnDrop`), `process-wrap` ha cambiado su comportamiento y hay que
    /// revisar el y `Contained::launch`.
    #[test]
    fn job_without_kill_on_drop_leaks_tree_when_owner_dies() {
        let mut holder = start_holder(NO_KILL_FLAG, "owner-dies-leaks");

        holder.process.kill().expect("kill the holder");
        holder.process.wait().expect("reap the holder");
        // Se da tiempo de sobra a que el sistema operativo matara el árbol, si fuera a hacerlo.
        std::thread::sleep(Duration::from_secs(2));
        let survivors = alive(&holder.members);
        assert!(
            survivors.iter().filter(|p| p.name == "fake-agent").count() >= 2,
            "without KillOnDrop the Job must not kill the tree, but the survivors are {survivors:?}"
        );
        // `Holder::drop` mata a los supervivientes.
    }
}
