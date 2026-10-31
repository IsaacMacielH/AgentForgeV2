//! La batería de procesos. Recorre **todos los escenarios de `fake-agent`** por el `Supervisor` (el
//! `ProcessManager` del motor) y comprueba, de cada uno, lo que debe verse desde fuera.
//!
//! Cada fila de la tabla es un [`Case`]: un escenario con su entorno, sus límites y, si hace falta, algo que
//! hacerle (cancelarlo, matarlo, mantener una conversación por stdin). Y se comprueban dos cosas:
//!
//! - **Lo de siempre, en todas las filas** ([`execute`]): `Started` primero y una sola vez, `Exited` una sola
//!   vez, el último y con el mismo resultado que `wait()`, ninguna línea por encima de `max_line_bytes`, el
//!   proceso en `list()` mientras vive y fuera de ella al acabar, y **ni el hijo raíz ni nadie de su árbol vivo
//!   después** (se mira la tabla de procesos del sistema con `sysinfo`, no lo que cree tener `af-process`).
//! - **Lo propio de cada escenario** (`Case::check`): el código de salida, la causa (`ExitReason`), las líneas
//!   que salen por cada flujo y en qué orden, los plazos, los archivos que deja...
//!
//! [`every_builtin_scenario_has_a_row`] pregunta a `fake-agent` cuáles son sus escenarios integrados y falla si
//! alguno no tiene fila: añadir un escenario sin añadirlo aquí rompe la batería.
//!
//! **Qué cubre y qué no.** Es la tabla de conjunto: una fila por escenario, a la vista. El detalle (latencias,
//! memoria, repeticiones, carreras) está en `spawn.rs`, `cancel.rs`, `tree_kill.rs`, `env.rs` y `supervisor.rs`.
//!
//! **Tiempo real, con márgenes.** Los plazos son de reloj de pared y los márgenes generosos, para que una
//! máquina cargada (la CI con tres sistemas operativos) no vuelva inestable la batería.
//!
//! **El binario.** Como en `spawn.rs`, `fake-agent` se busca junto al ejecutable del test y, si falta, se
//! compila con `cargo build -p fake-agent`.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use af_process::{
    EnvAdditions, EnvSpec, Executable, ExitInfo, ExitReason, Labels, ProcessEvent, ProcessLimits,
    ProcessSpec, StdinMode, Stream, Supervisor, TargetOs, TimeoutKind,
};
use sysinfo::{Pid, ProcessStatus, ProcessesToUpdate, System};
use tokio::time::{sleep, timeout};

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

/// Lo más que se espera a un evento, al final de un proceso o a que el registro se vacíe.
const PATIENCE: Duration = Duration::from_secs(60);

/// Lo más que se espera a que el sistema operativo retire un árbol que ya se mató.
const GONE_PATIENCE: Duration = Duration::from_secs(10);

/// Lo que `hang` tarda en instalar su manejador de señales tras decir que ha arrancado (en Unix, un `SIGTERM`
/// que llegara antes lo mataría; en Windows no hay nada que instalar).
const HANDLER_SETTLE: Duration = Duration::from_millis(300);

/// Lo que se concede, sobre la gracia, a un proceso detenido que no sale. El criterio de aceptación
/// (como mucho la gracia más 1 s) lo comprueban `cancel.rs` y `af-cli exec`; la batería lanza decenas de
/// procesos a la vez y deja el doble, para no depender de una máquina descargada.
const KILL_MARGIN: Duration = Duration::from_secs(2);

/// El binario de `fake-agent`.
fn fake_agent() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let test_exe = std::env::current_exe().expect("the path of the test executable");
        // target/<perfil>/deps/matrix-<hash>[.exe] → target/<perfil>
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

/// Un directorio de trabajo vacío y propio de una fila.
fn workdir(row: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("process-matrix")
        .join(row);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create the working directory");
    dir
}

/// Un archivo de `fixtures/scenarios`.
fn yaml_scenario(name: &str) -> String {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/scenarios")
        .join(name)
        .to_str()
        .expect("the repository path is UTF-8")
        .to_owned()
}

// ---------------------------------------------------------------------------------------------
// Leer lo que escribe `fake-agent`
// ---------------------------------------------------------------------------------------------

/// El `type` de un evento de `fake-agent` (`{"type":"<kind>",…}`), si la línea lo es.
fn kind_of(line: &str) -> Option<&str> {
    line.strip_prefix(r#"{"type":""#)?.split('"').next()
}

/// El texto (`"text":"…"`) de un evento, tal como va escrito en el JSON (con los saltos de línea escapados).
fn raw_text(line: &str) -> Option<&str> {
    let (_, rest) = line.split_once(r#""text":""#)?;
    rest.strip_suffix(r#""}"#)
}

/// El número de una línea de `huge-output` (`line 00000042 xxxx…`).
fn line_number(line: &str) -> Option<u64> {
    line.strip_prefix(r#"{"type":"text_delta","text":"line "#)?
        .get(..8)?
        .parse()
        .ok()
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

/// Todos los procesos vivos del sistema (sin los zombis, que no ejecutan nada).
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

/// `root` y todos sus descendientes por la relación padre-hijo (sin los enlaces imposibles: un hijo no nace
/// antes que su padre, que es un pid reutilizado).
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

/// Los procesos de `members` que siguen vivos: mismo pid, mismo inicio y mismo nombre, para no confundirlos
/// con otro que reutilizó el pid.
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
async fn survivors_after(members: &[Proc]) -> Vec<Proc> {
    let deadline = Instant::now() + GONE_PATIENCE;
    loop {
        let still_alive = alive(members);
        if still_alive.is_empty() || Instant::now() >= deadline {
            return still_alive;
        }
        sleep(Duration::from_millis(50)).await;
    }
}

/// Mata al soltarse lo que siga vivo de `members`: el nieto de `spawn-grandchild` vive 10 minutos si nadie
/// lo mata, y una fila que falla no puede dejarlo.
struct KillSurvivors(Vec<Proc>);

impl Drop for KillSurvivors {
    fn drop(&mut self) {
        let mut system = System::new();
        system.refresh_processes(ProcessesToUpdate::All, true);
        for member in alive(&self.0) {
            if let Some(process) = system.process(Pid::from_u32(member.pid)) {
                process.kill();
            }
        }
    }
}

/// El pid del nieto que anuncia `spawn-grandchild`: `{"type":"tool_output",…,"chunk":"pid=<n>"}`.
fn announced_pid(line: &str) -> Option<u32> {
    if kind_of(line) != Some("tool_output") {
        return None;
    }
    let (_, rest) = line.split_once("pid=")?;
    rest.chars()
        .take_while(char::is_ascii_digit)
        .collect::<String>()
        .parse()
        .ok()
}

/// Espera a que `sysinfo` vea al nieto colgando del hijo raíz y devuelve el árbol entero.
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

// ---------------------------------------------------------------------------------------------
// Las filas
// ---------------------------------------------------------------------------------------------

/// Qué se le hace al proceso mientras corre.
#[derive(Clone, Copy)]
enum Drive {
    /// Nada: se le deja acabar (o que lo detenga un límite del spec).
    ToEnd,
    /// Cancelarlo con esta gracia en cuanto está en marcha.
    Cancel(Duration),
    /// Matarlo en cuanto está en marcha.
    Kill,
    /// Mantener una conversación por stdin: mandar cada línea cuando ha llegado la respuesta a la anterior y
    /// cerrar el stdin tras la última.
    Converse(&'static [&'static str]),
}

/// Una fila de la tabla: un escenario, cómo se lanza y qué se espera de él.
struct Case {
    /// El nombre de la fila (y del directorio de trabajo).
    row: &'static str,
    /// El escenario de `fake-agent`: uno integrado o la ruta de un `.yaml`.
    scenario: String,
    env: EnvSpec,
    limits: ProcessLimits,
    drive: Drive,
    /// Esperar a ver el árbol de `spawn-grandchild` entero antes de actuar, y comprobar al final que no queda.
    tree: bool,
    /// Lo propio del escenario.
    check: fn(&Outcome),
}

impl Case {
    /// El escenario `scenario`, con el entorno vacío, 2 s de gracia y sin nada que comprobar todavía.
    fn new(row: &'static str, scenario: &str) -> Self {
        Self {
            row,
            scenario: scenario.to_owned(),
            env: EnvSpec::empty(),
            limits: ProcessLimits {
                kill_grace: Duration::from_secs(2),
                ..ProcessLimits::default()
            },
            drive: Drive::ToEnd,
            tree: false,
            check: |_| {},
        }
    }

    /// Variables de entorno para el escenario (`FAKE_AGENT_*`...). El entorno es solo ese.
    fn env(mut self, vars: &[(&str, &str)]) -> Self {
        self.env = vars.iter().fold(EnvSpec::empty(), |env, (name, value)| {
            env.set(*name, *value)
        });
        self
    }

    fn env_spec(mut self, env: EnvSpec) -> Self {
        self.env = env;
        self
    }

    fn limits(mut self, change: impl FnOnce(&mut ProcessLimits)) -> Self {
        change(&mut self.limits);
        self
    }

    fn drive(mut self, drive: Drive) -> Self {
        self.drive = drive;
        self
    }

    fn tree(mut self) -> Self {
        self.tree = true;
        self
    }

    fn check(mut self, check: fn(&Outcome)) -> Self {
        self.check = check;
        self
    }

    /// ¿Es un escenario integrado (y no un archivo YAML)?
    fn is_builtin(&self) -> bool {
        !self.scenario.ends_with(".yaml")
    }

    fn spec(&self) -> ProcessSpec {
        let program = Executable::resolve(fake_agent()).expect("fake-agent is an absolute file");
        let mut spec = ProcessSpec::new(program, workdir(self.row))
            .args(["--scenario", self.scenario.as_str()]);
        spec.env = self.env.clone();
        spec.limits = self.limits;
        if matches!(self.drive, Drive::Converse(_)) {
            spec.stdin = StdinMode::Piped;
        }
        spec
    }
}

/// Lo que dejó una fila al ejecutarse.
struct Outcome {
    workdir: PathBuf,
    events: Vec<ProcessEvent>,
    exit: ExitInfo,
    /// Desde el lanzamiento hasta el `Exited`.
    elapsed: Duration,
    /// Cuándo se le hizo `cancel` o `kill`, desde el lanzamiento.
    acted_at: Option<Duration>,
    /// Los nombres de variable que se le dieron al proceso, normalizados.
    env_names: BTreeSet<String>,
}

impl Outcome {
    fn stdout(&self) -> Vec<String> {
        self.events
            .iter()
            .filter_map(|event| match event {
                ProcessEvent::Stdout(line) => Some(line.to_string_lossy().into_owned()),
                _ => None,
            })
            .collect()
    }

    fn stderr(&self) -> Vec<String> {
        self.events
            .iter()
            .filter_map(|event| match event {
                ProcessEvent::Stderr(line) => Some(line.to_string_lossy().into_owned()),
                _ => None,
            })
            .collect()
    }

    /// El tipo de cada línea de stdout (`?` si no es un evento de `fake-agent`).
    fn kinds(&self) -> Vec<String> {
        self.stdout()
            .iter()
            .map(|line| kind_of(line).unwrap_or("?").to_owned())
            .collect()
    }

    /// Los textos de los eventos del tipo `kind`, en orden.
    fn texts(&self, kind: &str) -> Vec<String> {
        self.stdout()
            .iter()
            .filter(|line| kind_of(line) == Some(kind))
            .filter_map(|line| raw_text(line).map(str::to_owned))
            .collect()
    }

    /// Lo que tardó en salir desde que se le hizo `cancel` o `kill`.
    fn time_to_die(&self) -> Duration {
        self.elapsed
            .saturating_sub(self.acted_at.expect("the row cancels or kills the process"))
    }
}

/// Ejecuta una fila por el `Supervisor`: las comprobaciones de todas, y después las suyas.
async fn run(case: Case) {
    let outcome = execute(&case).await;
    (case.check)(&outcome);
}

/// Lanza el proceso, lo conduce según `case.drive`, recoge todos sus eventos y comprueba lo que vale para todos
/// los escenarios.
async fn execute(case: &Case) -> Outcome {
    let row = case.row;
    let supervisor = Supervisor::new();
    let spec = case.spec();
    let workdir = spec.cwd.clone();
    let max_line_bytes = spec.limits.max_line_bytes;
    let env_names = spec
        .env
        .effective_names()
        .iter()
        .map(|name| normalize_env_name(&name.to_string_lossy()))
        .collect();

    let started = Instant::now();
    let mut handle = supervisor
        .spawn(spec, Labels::new().with("row", row))
        .await
        .unwrap_or_else(|e| panic!("[{row}] spawn: {e}"));
    let pid = handle.pid();
    let mut events = handle.events();
    let stdin = handle.stdin();

    // El registro lo conoce desde que `spawn` vuelve (salvo que sea un proceso tan corto que ya haya salido y
    // se haya retirado): solo este proceso, con las etiquetas con las que se lanzó.
    let listed = supervisor.list();
    assert!(listed.len() <= 1, "[{row}] the registry: {listed:?}");
    if let Some(info) = listed.first() {
        assert_eq!(info.pid, pid, "[{row}]");
        assert_eq!(info.labels.get("row"), Some(row), "[{row}]");
    }

    // Quién es el hijo raíz para el sistema (si ya acabó, no hay nada que mirar después).
    let root: Vec<Proc> = snapshot().into_iter().filter(|p| p.pid == pid).collect();
    let _kill_root = KillSurvivors(root.clone());

    let mut seen = Vec::new();
    let mut tree: Vec<Proc> = Vec::new();
    let mut acted_at = None;
    let mut sent = 0_usize;
    loop {
        let event = match timeout(PATIENCE, events.recv()).await {
            Ok(Some(event)) => event,
            Ok(None) => break,
            Err(_) => panic!(
                "[{row}] no event for {PATIENCE:?} after {} events",
                seen.len()
            ),
        };

        if let ProcessEvent::Stdout(line) = &event {
            let text = line.to_string_lossy();
            let first_line = !seen
                .iter()
                .any(|event| matches!(event, ProcessEvent::Stdout(_)));

            // En marcha: la primera línea, o (con `tree`) cuando el sistema ve el árbol entero.
            let running = if case.tree {
                match announced_pid(&text) {
                    Some(grandchild) => {
                        tree = wait_for_tree(pid, grandchild).await;
                        // El detector ve el árbol vivo: si no lo viera, que no quede nadie después no
                        // probaría nada.
                        assert_eq!(
                            alive(&tree).len(),
                            tree.len(),
                            "[{row}] the process table must show the live tree: {tree:?}"
                        );
                        true
                    }
                    None => false,
                }
            } else {
                first_line
            };
            if running && acted_at.is_none() {
                match case.drive {
                    Drive::Cancel(grace) => {
                        sleep(HANDLER_SETTLE).await;
                        acted_at = Some(started.elapsed());
                        handle.cancel(grace);
                    }
                    Drive::Kill => {
                        acted_at = Some(started.elapsed());
                        handle.kill();
                    }
                    Drive::ToEnd | Drive::Converse(_) => {}
                }
            }

            if let (Drive::Converse(lines), Some(stdin)) = (case.drive, &stdin) {
                // La primera línea (`session_started`) abre la conversación; cada respuesta, la siguiente.
                let answered = sent > 0
                    && raw_text(&text) == Some(format!("echo: {}", lines[sent - 1]).as_str());
                if first_line || answered {
                    if sent < lines.len() {
                        stdin
                            .write(format!("{}\n", lines[sent]))
                            .await
                            .unwrap_or_else(|e| panic!("[{row}] stdin: {e}"));
                        sent += 1;
                    } else {
                        stdin.close().await;
                    }
                }
            }
        }
        seen.push(event);
    }
    let elapsed = started.elapsed();

    let exit = timeout(PATIENCE, handle.wait())
        .await
        .unwrap_or_else(|_| panic!("[{row}] the process finishes in time"));

    // --- Lo que vale para todos ---
    // `Started` el primero y una sola vez; `Exited` una sola vez, el último y el mismo que `wait()`.
    assert_eq!(
        seen.first(),
        Some(&ProcessEvent::Started { pid }),
        "[{row}]"
    );
    let starts = seen
        .iter()
        .filter(|e| matches!(e, ProcessEvent::Started { .. }))
        .count();
    assert_eq!(starts, 1, "[{row}] Started exactly once");
    let exits: Vec<&ExitInfo> = seen
        .iter()
        .filter_map(|e| match e {
            ProcessEvent::Exited(info) => Some(info),
            _ => None,
        })
        .collect();
    assert_eq!(
        exits,
        [&exit],
        "[{row}] Exited exactly once, equal to wait()"
    );
    assert!(
        matches!(seen.last(), Some(ProcessEvent::Exited(_))),
        "[{row}] Exited must be the last event"
    );
    // Ninguna línea entrega más de `max_line_bytes`: las largas se descartan con `LineTooLong`.
    for event in &seen {
        if let ProcessEvent::Stdout(line) | ProcessEvent::Stderr(line) = event {
            assert!(
                line.len() <= max_line_bytes,
                "[{row}] a line of {} bytes",
                line.len()
            );
        }
    }
    // La duración es la del hijo raíz: no puede pasar de lo que tardó el test en verla.
    assert!(
        exit.duration <= elapsed + Duration::from_millis(50),
        "[{row}] {exit:?} vs {elapsed:?}"
    );

    // El registro retira el proceso al acabar.
    let emptied = timeout(PATIENCE, async {
        while !supervisor.list().is_empty() {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    assert!(
        emptied.is_ok(),
        "[{row}] the registry still holds {:?}",
        supervisor.list()
    );

    // Ni el hijo raíz ni nadie de su árbol sigue vivo.
    if case.tree {
        assert_eq!(
            tree.iter().filter(|p| p.name == "fake-agent").count(),
            2,
            "[{row}] the root and its grandchild: {tree:?}"
        );
    }
    let _kill_tree = KillSurvivors(tree.clone());
    let members: Vec<Proc> = root.iter().chain(&tree).cloned().collect();
    let survivors = survivors_after(&members).await;
    assert!(survivors.is_empty(), "[{row}] left alive: {survivors:?}");

    supervisor.shutdown_all(Duration::from_secs(1)).await;

    Outcome {
        workdir,
        events: seen,
        exit,
        elapsed,
        acted_at,
        env_names,
    }
}

/// Un nombre de variable tal como se compara en este sistema operativo (en Windows, sin mayúsculas).
fn normalize_env_name(name: &str) -> String {
    if cfg!(windows) {
        name.to_ascii_uppercase()
    } else {
        name.to_owned()
    }
}

// ---------------------------------------------------------------------------------------------
// La tabla
// ---------------------------------------------------------------------------------------------

/// El entorno de la app con unos secretos de mentira, compuesto con la política
fn env_with_secrets() -> EnvSpec {
    let mut host: Vec<(OsString, OsString)> = std::env::vars_os().collect();
    host.extend([
        ("SECRET_X".into(), "valor-secreto-x".into()),
        ("OPENAI_API_KEY".into(), "clave-de-otro-proveedor".into()),
    ]);
    EnvSpec::allowlist_from(TargetOs::current(), host)
        .plus(EnvAdditions::new().set("NO_COLOR", "1"))
        .build()
}

mod rows {
    use super::*;

    pub fn success() -> Case {
        Case::new("success", "success").check(|o| {
            assert!(o.exit.success(), "{:?}", o.exit);
            assert_eq!(
                o.kinds(),
                ["session_started", "message", "usage", "turn_completed"]
            );
            assert!(o.stderr().is_empty(), "{:?}", o.stderr());
        })
    }

    pub fn streaming() -> Case {
        Case::new("streaming", "streaming").check(|o| {
            assert!(o.exit.success(), "{:?}", o.exit);
            let mut kinds = vec!["session_started"];
            kinds.extend(["text_delta"; 8]);
            kinds.extend(["message", "turn_completed"]);
            assert_eq!(o.kinds(), kinds);
            // El texto llega entero y en orden...
            assert_eq!(
                o.texts("text_delta").concat(),
                "Streaming from fake-agent: one chunk at a time."
            );
            // ...y a su ritmo: 7 pausas de 50 ms entre los 8 trozos. Se mide con lo que vivió el proceso (lo
            // mide el supervisor), no con la hora a la que este test leyó cada línea: un test al que la carga
            // descuelga lee juntas líneas que llegaron separadas. Que llegan en tiempo real lo prueba `spawn.rs`.
            assert!(
                o.exit.duration >= Duration::from_millis(300),
                "{:?}",
                o.exit
            );
        })
    }

    pub fn slow() -> Case {
        // Con un `idle_timeout` mayor que el silencio no mata.
        Case::new("slow", "slow")
            .env(&[("FAKE_AGENT_DELAY_MS", "400")])
            .limits(|limits| limits.idle_timeout = Some(Duration::from_secs(10)))
            .check(|o| {
                assert!(o.exit.success(), "{:?}", o.exit);
                assert_eq!(o.kinds(), ["session_started", "message", "turn_completed"]);
                // El silencio de 400 ms es parte de la vida del proceso.
                assert!(
                    o.exit.duration >= Duration::from_millis(350),
                    "{:?}",
                    o.exit
                );
            })
    }

    pub fn slow_idle_timeout() -> Case {
        // Con uno menor, lo detiene el plazo de inactividad.
        Case::new("slow-idle-timeout", "slow")
            .env(&[("FAKE_AGENT_DELAY_MS", "30000")])
            .limits(|limits| {
                limits.idle_timeout = Some(Duration::from_millis(300));
                limits.kill_grace = Duration::from_millis(300);
            })
            .check(|o| {
                assert_eq!(
                    o.exit.reason,
                    ExitReason::Timeout(TimeoutKind::Idle),
                    "{:?}",
                    o.exit
                );
                assert_eq!(o.kinds(), ["session_started"]);
                assert!(o.exit.duration < Duration::from_secs(5), "{:?}", o.exit);
            })
    }

    pub fn hang_wall_timeout() -> Case {
        Case::new("hang-wall-timeout", "hang")
            .limits(|limits| {
                limits.wall_timeout = Some(Duration::from_millis(500));
                limits.kill_grace = Duration::from_millis(500);
            })
            .check(|o| {
                assert_eq!(
                    o.exit.reason,
                    ExitReason::Timeout(TimeoutKind::Wall),
                    "{:?}",
                    o.exit
                );
                assert_eq!(o.kinds(), ["session_started"]);
                // El plazo y, después, la gracia + 1 s.
                let most = Duration::from_millis(500 + 500) + KILL_MARGIN;
                assert!(
                    o.exit.duration >= Duration::from_millis(500),
                    "{:?}",
                    o.exit
                );
                assert!(o.exit.duration <= most, "hang lived {:?}", o.exit.duration);
            })
    }

    pub fn hang_cancel() -> Case {
        let grace = Duration::from_millis(500);
        Case::new("hang-cancel", "hang")
            .drive(Drive::Cancel(grace))
            .check(|o| {
                // `hang` ignora la cancelación: hay que matarlo, y en ≤ gracia + 1 s.
                assert_eq!(o.exit.reason, ExitReason::Killed, "{:?}", o.exit);
                let took = o.time_to_die();
                assert!(
                    took <= Duration::from_millis(500) + KILL_MARGIN,
                    "it took {took:?} to die after the cancel"
                );
            })
    }

    pub fn hang_kill() -> Case {
        Case::new("hang-kill", "hang")
            .drive(Drive::Kill)
            .check(|o| {
                assert_eq!(o.exit.reason, ExitReason::Killed, "{:?}", o.exit);
                let took = o.time_to_die();
                assert!(
                    took <= KILL_MARGIN,
                    "it took {took:?} to die after the kill"
                );
            })
    }

    pub fn crash() -> Case {
        Case::new("crash", "crash").check(|o| {
            // Sale a mitad de stream con el 3: lo que escribió llega, y `turn_completed` no.
            assert_eq!(o.exit.code, Some(3), "{:?}", o.exit);
            assert_eq!(o.exit.reason, ExitReason::Normal);
            assert!(!o.exit.success());
            assert_eq!(o.kinds(), ["session_started", "text_delta", "text_delta"]);
            assert_eq!(o.texts("text_delta").concat(), "Working on it...");
        })
    }

    pub fn panic() -> Case {
        Case::new("panic", "panic").check(|o| {
            assert_eq!(o.exit.code, Some(101), "{:?}", o.exit);
            assert_eq!(o.exit.reason, ExitReason::Normal);
            assert_eq!(o.kinds(), ["session_started", "text_delta"]);
            // El mensaje del pánico llega por stderr, no por stdout.
            let stderr = o.stderr().join("\n");
            assert!(stderr.contains("simulated panic"), "{stderr}");
        })
    }

    pub fn garbage_json() -> Case {
        Case::new("garbage-json", "garbage-json").check(|o| {
            assert!(o.exit.success(), "{:?}", o.exit);
            // Ni una línea perdida ni dos pegadas, con el JSON cortado y la línea vacía en medio.
            // 3 eventos válidos y 12 líneas que no lo son (11 fijas y una de ruido).
            let lines = o.stdout();
            assert_eq!(lines.len(), 15, "{lines:?}");
            assert_eq!(kind_of(&lines[0]), Some("session_started"));
            assert_eq!(lines[1], "this is not json at all");
            assert_eq!(
                lines[2],
                r#"{"type":"text_delta","text":"cut off in the mi"#
            );
            assert_eq!(kind_of(&lines[3]), Some("text_delta"));
            assert!(
                lines.iter().any(String::is_empty),
                "the empty line is delivered: {lines:?}"
            );
            assert_eq!(kind_of(&lines[14]), Some("turn_completed"));
        })
    }

    pub fn huge_line_over_the_limit() -> Case {
        Case::new("huge-line-over-the-limit", "huge-line")
            .limits(|limits| limits.max_line_bytes = 1024 * 1024)
            .check(|o| {
                assert!(o.exit.success(), "{:?}", o.exit);
                // La línea de 20 MiB se descarta entera, sin guardarla, y ocupa su lugar en el orden.
                assert_eq!(o.kinds(), ["session_started", "turn_completed"]);
                let too_long: Vec<_> = o
                    .events
                    .iter()
                    .enumerate()
                    .filter_map(|(index, event)| match event {
                        ProcessEvent::LineTooLong { stream, bytes } => {
                            Some((index, *stream, *bytes))
                        }
                        _ => None,
                    })
                    .collect();
                assert_eq!(too_long.len(), 1, "{too_long:?}");
                assert_eq!(
                    (too_long[0].1, too_long[0].2),
                    (Stream::Stdout, 20 * 1024 * 1024)
                );
                // Entre `session_started` (evento 1, tras `Started`) y `turn_completed`.
                assert_eq!(too_long[0].0, 2, "{:?}", o.events.len());
            })
    }

    pub fn huge_line_that_fits() -> Case {
        Case::new("huge-line-that-fits", "huge-line")
            .limits(|limits| limits.max_line_bytes = 32 * 1024 * 1024)
            .check(|o| {
                assert!(o.exit.success(), "{:?}", o.exit);
                assert!(
                    !o.events
                        .iter()
                        .any(|e| matches!(e, ProcessEvent::LineTooLong { .. })),
                    "nothing to discard"
                );
                // Una sola línea de 20 MiB, entera.
                let sizes: Vec<usize> = o
                    .events
                    .iter()
                    .filter_map(|event| match event {
                        ProcessEvent::Stdout(line) => Some(line.len()),
                        _ => None,
                    })
                    .collect();
                assert_eq!(sizes.len(), 3, "{sizes:?}");
                assert_eq!(sizes[1], 20 * 1024 * 1024);
            })
    }

    pub fn huge_output() -> Case {
        Case::new("huge-output", "huge-output")
            .env(&[("FAKE_AGENT_LINES", "30000")])
            .check(|o| {
                assert!(o.exit.success(), "{:?}", o.exit);
                // Completa y en orden: session_started, las 30 000 líneas numeradas y turn_completed.
                let lines = o.stdout();
                assert_eq!(lines.len(), 30_002);
                assert_eq!(kind_of(&lines[0]), Some("session_started"));
                for (index, line) in lines[1..30_001].iter().enumerate() {
                    assert_eq!(line_number(line), Some(index as u64 + 1), "line {index}");
                }
                assert_eq!(kind_of(&lines[30_001]), Some("turn_completed"));
            })
    }

    pub fn huge_output_capped() -> Case {
        // 200 000 líneas por defecto (26 MB), con un tope de 512 KiB: se mata de inmediato, sin gracia.
        Case::new("huge-output-capped", "huge-output")
            .limits(|limits| limits.max_total_bytes = Some(512 * 1024))
            .check(|o| {
                assert_eq!(o.exit.reason, ExitReason::Killed, "{:?}", o.exit);
                let lines = o.stdout();
                assert!(lines.len() < 200_002, "{} lines", lines.len());
                assert!(!lines.iter().any(|l| kind_of(l) == Some("turn_completed")));
            })
    }

    pub fn stderr_noise() -> Case {
        Case::new("stderr-noise", "stderr-noise").check(|o| {
            // Sin bloquearse con 1 MiB en stderr, cada flujo con lo suyo.
            assert!(o.exit.success(), "{:?}", o.exit);
            let mut kinds = vec!["session_started"];
            kinds.extend(["text_delta"; 10]);
            kinds.push("turn_completed");
            assert_eq!(o.kinds(), kinds);
            let stderr = o.stderr();
            assert_eq!(stderr.len(), 2_000);
            // Un stderr con aspecto de evento sigue siendo stderr.
            let lookalike = r#"{"type":"text_delta","text":"i am on stderr 0"}"#;
            assert!(stderr.iter().any(|line| line == lookalike));
            assert!(!o.stdout().iter().any(|line| line == lookalike));
            assert!(!o.stdout().iter().any(|line| line.starts_with("WARN")));
        })
    }

    pub fn spawn_grandchild_wall_timeout() -> Case {
        // El hito 1 de la Fase 2: al vencer el plazo no queda ningún descendiente (lo mira `execute`).
        Case::new("spawn-grandchild-wall-timeout", "spawn-grandchild")
            .tree()
            .limits(|limits| {
                limits.wall_timeout = Some(Duration::from_secs(2));
                limits.kill_grace = Duration::from_millis(500);
            })
            .check(|o| {
                assert_eq!(
                    o.exit.reason,
                    ExitReason::Timeout(TimeoutKind::Wall),
                    "{:?}",
                    o.exit
                );
                let kinds = o.kinds();
                assert_eq!(
                    &kinds[..2],
                    ["session_started", "tool_started"],
                    "{kinds:?}"
                );
                assert!(!kinds.contains(&"turn_completed".to_owned()), "{kinds:?}");
            })
    }

    pub fn spawn_grandchild_cancel() -> Case {
        Case::new("spawn-grandchild-cancel", "spawn-grandchild")
            .tree()
            .drive(Drive::Cancel(Duration::from_millis(500)))
            .check(|o| {
                // En Windows hay que terminar el Job (`Killed`); en Unix `SIGTERM` basta (`Cancelled`).
                assert!(
                    matches!(o.exit.reason, ExitReason::Cancelled | ExitReason::Killed),
                    "{:?}",
                    o.exit
                );
                let took = o.time_to_die();
                assert!(
                    took <= Duration::from_millis(500) + HANDLER_SETTLE + KILL_MARGIN,
                    "it took {took:?} to die after the cancel"
                );
            })
    }

    pub fn spawn_grandchild_kill() -> Case {
        Case::new("spawn-grandchild-kill", "spawn-grandchild")
            .tree()
            .drive(Drive::Kill)
            .check(|o| {
                assert_eq!(o.exit.reason, ExitReason::Killed, "{:?}", o.exit);
                let took = o.time_to_die();
                assert!(
                    took <= KILL_MARGIN,
                    "it took {took:?} to die after the kill"
                );
            })
    }

    pub fn env_dump() -> Case {
        // El hito 4: solo llegan las variables de la allowlist y las que se pidieron; `SECRET_X`, no.
        Case::new("env-dump", "env-dump")
            .env_spec(env_with_secrets())
            .check(|o| {
                assert!(o.exit.success(), "{:?}", o.exit);
                let texts = o.texts("message");
                assert_eq!(texts.len(), 1, "{texts:?}");
                let seen: BTreeSet<String> = texts[0]
                    .split("\\n")
                    .filter(|name| !name.is_empty())
                    .map(normalize_env_name)
                    .collect();
                // Exactamente lo que se le dio al proceso (lo que `effective_names()` anuncia)...
                assert_eq!(seen, o.env_names);
                // ...que es la base más lo pedido, y nada de lo demás.
                for wanted in ["PATH", "NO_COLOR"] {
                    assert!(seen.contains(wanted), "{wanted} is missing: {seen:?}");
                }
                for leaked in ["SECRET_X", "OPENAI_API_KEY"] {
                    assert!(!seen.contains(leaked), "{leaked} leaked: {seen:?}");
                }
                assert!(
                    !seen.iter().any(|name| name.starts_with("CARGO_")),
                    "{seen:?}"
                );
            })
    }

    pub fn write_files() -> Case {
        Case::new("write-files", "write-files").check(|o| {
            assert!(o.exit.success(), "{:?}", o.exit);
            let kinds = o.kinds();
            assert_eq!(
                kinds.iter().filter(|k| *k == "file_touched").count(),
                2,
                "{kinds:?}"
            );
            // Los archivos están en el directorio de trabajo del proceso.
            let read = |path: &str| fs::read_to_string(o.workdir.join(path)).expect(path);
            assert_eq!(read("hello.txt"), "hola\n");
            assert_eq!(read("fake-agent-output/nested/deep.txt"), "deep\n");
        })
    }

    pub fn multi_turn_stdin() -> Case {
        Case::new("multi-turn-stdin", "multi-turn-stdin")
            .drive(Drive::Converse(&["uno", "dos", "tres"]))
            .check(|o| {
                // Cada línea manda su respuesta, y al cerrarse el stdin el proceso termina bien.
                assert!(o.exit.success(), "{:?}", o.exit);
                assert_eq!(o.texts("message"), ["echo: uno", "echo: dos", "echo: tres"]);
                assert_eq!(
                    o.kinds().iter().filter(|k| *k == "turn_completed").count(),
                    3
                );
            })
    }

    pub fn yaml_basic() -> Case {
        Case::new("yaml-basic", &yaml_scenario("yaml-basic.yaml")).check(|o| {
            assert!(o.exit.success(), "{:?}", o.exit);
            let mut kinds = vec!["session_started"];
            kinds.extend(["text_delta"; 3]);
            kinds.extend(["message", "usage", "turn_completed"]);
            assert_eq!(o.kinds(), kinds);
            assert_eq!(o.texts("text_delta").concat(), "Planning the work...");
        })
    }

    pub fn yaml_sleep_and_exit() -> Case {
        Case::new(
            "yaml-sleep-and-exit",
            &yaml_scenario("yaml-sleep-and-exit.yaml"),
        )
        .check(|o| {
            assert_eq!(o.exit.code, Some(4), "{:?}", o.exit);
            assert_eq!(o.exit.reason, ExitReason::Normal);
            assert_eq!(o.kinds(), ["session_started", "provider_error"]);
            // El `sleep_ms: 300` del escenario es parte de la vida del proceso.
            assert!(
                o.exit.duration >= Duration::from_millis(250),
                "{:?}",
                o.exit
            );
        })
    }
}

/// Un `#[tokio::test]` por fila, y `all_rows()` con todas ellas: la misma lista alimenta las dos cosas.
macro_rules! matrix {
    ($($row:ident),+ $(,)?) => {
        $(
            #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
            async fn $row() {
                run(rows::$row()).await;
            }
        )+

        /// Todas las filas, para las comprobaciones sobre la tabla entera.
        fn all_rows() -> Vec<Case> {
            vec![$(rows::$row()),+]
        }
    };
}

matrix! {
    success,
    streaming,
    slow,
    slow_idle_timeout,
    hang_wall_timeout,
    hang_cancel,
    hang_kill,
    crash,
    panic,
    garbage_json,
    huge_line_over_the_limit,
    huge_line_that_fits,
    huge_output,
    huge_output_capped,
    stderr_noise,
    spawn_grandchild_wall_timeout,
    spawn_grandchild_cancel,
    spawn_grandchild_kill,
    env_dump,
    write_files,
    multi_turn_stdin,
    yaml_basic,
    yaml_sleep_and_exit,
}

// ---------------------------------------------------------------------------------------------
// La tabla cubre a `fake-agent`
// ---------------------------------------------------------------------------------------------

/// Los escenarios integrados de `fake-agent`: los que dice su propio mensaje de error ante uno desconocido
/// («unknown scenario `x`: the built-in ones are a, b, c; or pass the path of a .yaml file»).
fn builtin_scenarios() -> BTreeSet<String> {
    let output = Command::new(fake_agent())
        .args(["--scenario", "no-such-scenario"])
        .env_remove("FAKE_AGENT_RECORD")
        .output()
        .expect("run fake-agent");
    assert_eq!(
        output.status.code(),
        Some(2),
        "an unknown scenario is a usage error"
    );
    let stderr = String::from_utf8_lossy(&output.stderr);
    let (_, rest) = stderr
        .split_once("the built-in ones are ")
        .unwrap_or_else(|| panic!("fake-agent no longer lists its scenarios: {stderr}"));
    let (list, _) = rest
        .split_once(';')
        .unwrap_or_else(|| panic!("fake-agent no longer lists its scenarios: {stderr}"));
    list.split(',').map(|name| name.trim().to_owned()).collect()
}

#[test]
fn every_builtin_scenario_has_a_row() {
    let in_fake_agent = builtin_scenarios();
    assert!(in_fake_agent.len() >= 14, "{in_fake_agent:?}");

    let rows = all_rows();
    let in_the_table: BTreeSet<String> = rows
        .iter()
        .filter(|case| case.is_builtin())
        .map(|case| case.scenario.clone())
        .collect();

    let missing: Vec<_> = in_fake_agent.difference(&in_the_table).collect();
    assert!(
        missing.is_empty(),
        "fake-agent has scenarios the matrix does not run: {missing:?}. Add a row for each."
    );
    let unknown: Vec<_> = in_the_table.difference(&in_fake_agent).collect();
    assert!(
        unknown.is_empty(),
        "the matrix runs scenarios fake-agent does not have: {unknown:?}"
    );
    // Los nombres de fila no se repiten (son directorios de trabajo).
    let names: BTreeSet<_> = rows.iter().map(|case| case.row).collect();
    assert_eq!(names.len(), rows.len(), "two rows share a name");
}
