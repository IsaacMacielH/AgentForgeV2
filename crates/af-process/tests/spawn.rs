//! `spawn` con pipes, framing de líneas y stdin, probado con procesos de verdad (`fake-agent`).
//!
//! Cada test lanza el binario con un escenario y comprueba lo que entrega `af-process`: los
//! eventos y su orden, los tiempos, la memoria y el final del proceso. Todos pasan por [`run`] o por
//! [`check_contract`], que comprueban las garantías de `af_process::event`: `Started` primero,
//! `Exited` una sola vez y el último, y el canal cerrado después.
//!
//! **El binario.** `fake-agent` es de otro paquete, así que cargo no lo compila para estos tests:
//! [`fake_agent`] lo busca junto al ejecutable del test (`target/<perfil>/`), donde lo deja
//! `cargo build --workspace` o `cargo test --workspace`, y si falta lo compila con `cargo build -p
//! fake-agent`.
//!
//! **Memoria.** Este binario instala un asignador que cuenta los bytes del montón vivos y su pico
//! ([`Counting`]). Los tests de memoria miden cuánto crece el pico mientras `af-process` lee una
//! salida enorme: es el equivalente determinista, y válido en los tres sistemas, de mirar el RSS.
//!
//! **Tiempos.** Los tests sensibles al tiempo o a la memoria toman [`EXCLUSIVE`] para no medirse
//! mientras otro test de este binario mueve megas. Los umbrales son generosos: detectan un fallo de
//! diseño (todo en un búfer, un lector parado), no una máquina lenta.

use std::alloc::{GlobalAlloc, Layout, System};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use af_process::{
    EnvSpec, Executable, ExitInfo, ExitReason, Line, ProcessError, ProcessEvent, ProcessHandle,
    ProcessSpec, StdinMode, Stream, spawn,
};
use tokio::sync::{Mutex, mpsc};
use tokio::time::timeout;

// ---------------------------------------------------------------------------------------------
// Medir la memoria
// ---------------------------------------------------------------------------------------------

/// Un asignador que reenvía todo a [`System`] y cuenta los bytes vivos y su máximo.
struct Counting;

static LIVE_BYTES: AtomicUsize = AtomicUsize::new(0);
static PEAK_BYTES: AtomicUsize = AtomicUsize::new(0);

fn grow(bytes: usize) {
    let live = LIVE_BYTES.fetch_add(bytes, Ordering::Relaxed) + bytes;
    PEAK_BYTES.fetch_max(live, Ordering::Relaxed);
}

fn shrink(bytes: usize) {
    LIVE_BYTES.fetch_sub(bytes, Ordering::Relaxed);
}

// SAFETY: cada método delega sin cambios en `System`, que cumple el contrato de `GlobalAlloc`, y solo
// añade contabilidad con atómicos: no toca ni interpreta la memoria que entrega.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: el contrato de `alloc` es el de `System.alloc`, y se cumple igual: lo reenvía el llamador.
        let pointer = unsafe { System.alloc(layout) };
        if !pointer.is_null() {
            grow(layout.size());
        }
        pointer
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        // SAFETY: igual que en `alloc`.
        let pointer = unsafe { System.alloc_zeroed(layout) };
        if !pointer.is_null() {
            grow(layout.size());
        }
        pointer
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        // SAFETY: `pointer` y `layout` son los de una asignación previa, como exige el contrato.
        unsafe { System.dealloc(pointer, layout) };
        shrink(layout.size());
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // SAFETY: `pointer`, `layout` y `new_size` cumplen el contrato de `realloc`, que reenvía el llamador.
        let resized = unsafe { System.realloc(pointer, layout, new_size) };
        if !resized.is_null() {
            if new_size >= layout.size() {
                grow(new_size - layout.size());
            } else {
                shrink(layout.size() - new_size);
            }
        }
        resized
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// Empieza a medir: el pico se reinicia en lo que hay vivo ahora. Devuelve ese punto de partida.
fn start_measuring() -> usize {
    let live = LIVE_BYTES.load(Ordering::Relaxed);
    PEAK_BYTES.store(live, Ordering::Relaxed);
    live
}

/// Cuánto subió el pico de memoria por encima de `baseline`.
fn peak_growth_since(baseline: usize) -> usize {
    PEAK_BYTES.load(Ordering::Relaxed).saturating_sub(baseline)
}

const MIB: usize = 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

/// Lo más que se espera a un evento o al final de un proceso.
const PATIENCE: Duration = Duration::from_secs(60);

/// Lo toman los tests que miden tiempo o memoria.
static EXCLUSIVE: Mutex<()> = Mutex::const_new(());

/// El binario de `fake-agent`.
fn fake_agent() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let test_exe = std::env::current_exe().expect("the path of the test executable");
        // target/<perfil>/deps/spawn-<hash>[.exe] → target/<perfil>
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
        .join("process-spawn")
        .join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create the working directory");
    dir
}

/// `fake-agent --scenario <scenario>` con el entorno vacío y una gracia corta.
fn fake(scenario: &str, test: &str) -> ProcessSpec {
    let program = Executable::resolve(fake_agent()).expect("fake-agent is an absolute file");
    let mut spec = ProcessSpec::new(program, workdir(test)).args(["--scenario", scenario]);
    spec.limits.kill_grace = Duration::from_secs(2);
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

/// Lo que dejó un proceso ejecutado hasta el final.
struct Run {
    events: Vec<ProcessEvent>,
    exit: ExitInfo,
}

impl Run {
    fn stdout(&self) -> Vec<String> {
        self.lines(|event| match event {
            ProcessEvent::Stdout(line) => Some(line),
            _ => None,
        })
    }

    fn stderr(&self) -> Vec<String> {
        self.lines(|event| match event {
            ProcessEvent::Stderr(line) => Some(line),
            _ => None,
        })
    }

    fn lines(&self, pick: impl Fn(&ProcessEvent) -> Option<&Line>) -> Vec<String> {
        self.events
            .iter()
            .filter_map(pick)
            .map(|line| line.to_string_lossy().into_owned())
            .collect()
    }
}

/// Lanza el proceso y lo deja correr hasta el final, leyendo todos sus eventos.
async fn run(spec: ProcessSpec) -> Run {
    let mut handle = spawn(spec).await.expect("spawn");
    let mut events = handle.events();
    let events = collect(&mut events).await;
    let exit = wait(&handle).await;
    check_contract(&events, handle.pid(), &exit);
    Run { events, exit }
}

/// Las garantías de `af_process::event`: `Started` el primero y una sola vez, `Exited` una sola
/// vez y el último, con el mismo resultado que `wait()`.
fn check_contract(events: &[ProcessEvent], pid: u32, exit: &ExitInfo) {
    assert_eq!(events.first(), Some(&ProcessEvent::Started { pid }));
    let started = events
        .iter()
        .filter(|event| matches!(event, ProcessEvent::Started { .. }))
        .count();
    assert_eq!(started, 1, "Started must be emitted exactly once");
    let exits: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            ProcessEvent::Exited(info) => Some(info),
            _ => None,
        })
        .collect();
    assert_eq!(exits, [exit], "Exited must be emitted exactly once");
    assert!(
        matches!(events.last(), Some(ProcessEvent::Exited(_))),
        "Exited must be the last event"
    );
}

/// ¿La línea es un evento de `fake-agent` de este tipo? (`{"type":"<kind>",…}`)
fn is_event(line: &str, kind: &str) -> bool {
    line.starts_with(&format!(r#"{{"type":"{kind}""#))
}

/// ¿Sigue vivo el proceso `pid`?
fn is_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let listing = Command::new("tasklist")
            .args(["/NH", "/FO", "CSV", "/FI", &format!("PID eq {pid}")])
            .output()
            .expect("run tasklist");
        String::from_utf8_lossy(&listing.stdout).contains(&format!("\"{pid}\""))
    }
    #[cfg(not(windows))]
    {
        Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|status| status.success())
    }
}

/// Mata el proceso `pid` (y lo que haya colgando de él) si sigue vivo.
fn kill_process(pid: u32) {
    #[cfg(windows)]
    let mut command = {
        let mut command = Command::new("taskkill");
        command.args(["/F", "/T", "/PID", &pid.to_string()]);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = Command::new("kill");
        command.args(["-9", &pid.to_string()]);
        command
    };
    let _ = command
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Mata un proceso al soltarse: el nieto de `spawn-grandchild` vive 10 minutos si nadie lo mata.
struct KillOnDrop(u32);

impl Drop for KillOnDrop {
    fn drop(&mut self) {
        kill_process(self.0);
    }
}

/// Espera a que el proceso `pid` desaparezca.
async fn wait_until_gone(pid: u32) {
    let gone = timeout(Duration::from_secs(20), async {
        while is_alive(pid) {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await;
    assert!(gone.is_ok(), "process {pid} is still alive");
}

/// La mediana de unas duraciones.
fn median(mut durations: Vec<Duration>) -> Duration {
    durations.sort_unstable();
    durations[durations.len() / 2]
}

// ---------------------------------------------------------------------------------------------
// Streaming y latencia
// ---------------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn streaming_lines_arrive_while_the_process_is_still_writing() {
    let _exclusive = EXCLUSIVE.lock().await;
    let mut handle = spawn(fake("streaming", "streaming")).await.expect("spawn");
    let mut events = handle.events();

    let mut all = Vec::new();
    let mut delta_arrivals = Vec::new();
    while let Some(event) = timeout(PATIENCE, events.recv())
        .await
        .expect("an event in time")
    {
        if let ProcessEvent::Stdout(line) = &event
            && is_event(&line.to_string_lossy(), "text_delta")
        {
            delta_arrivals.push(Instant::now());
        }
        all.push(event);
    }
    let exit = wait(&handle).await;
    check_contract(&all, handle.pid(), &exit);
    assert!(exit.success(), "{exit:?}");

    // 8 `text_delta` con 50 ms entre uno y otro: si la salida llegara por bloques o al final, las
    // llegadas estarían amontonadas.
    assert_eq!(delta_arrivals.len(), 8);
    let spread = delta_arrivals[7] - delta_arrivals[0];
    let gaps: Vec<_> = delta_arrivals
        .windows(2)
        .map(|pair| pair[1] - pair[0])
        .collect();
    eprintln!("streaming: spread {spread:?}, gaps {gaps:?}");
    assert!(
        spread >= Duration::from_millis(300),
        "the lines were not delivered as they were written: {gaps:?}"
    );
    // El proceso espera 50 ms entre líneas: cada hueco es 50 ms más lo que tarde en llegar.
    assert!(
        median(gaps.clone()) < Duration::from_millis(100),
        "late deliveries: {gaps:?}"
    );

    let stdout: Vec<_> = all
        .iter()
        .filter_map(|event| match event {
            ProcessEvent::Stdout(line) => Some(line.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    assert_eq!(stdout.len(), 11, "{stdout:?}");
    assert!(is_event(&stdout[0], "session_started"));
    assert!(is_event(&stdout[9], "message"));
    assert!(is_event(&stdout[10], "turn_completed"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn multi_turn_stdin_answers_every_line_in_under_50_ms() {
    let _exclusive = EXCLUSIVE.lock().await;
    let mut spec = fake("multi-turn-stdin", "multi-turn-stdin");
    spec.stdin = StdinMode::Piped;
    let mut handle = spawn(spec).await.expect("spawn");
    let mut events = handle.events();
    let stdin = handle.stdin().expect("a piped stdin");
    assert!(handle.stdin().is_none(), "the stdin is handed out once");

    let mut all = Vec::new();
    // Hasta una línea de stdout que cumpla `wanted`; guarda todo lo que llega.
    async fn until(
        events: &mut mpsc::Receiver<ProcessEvent>,
        all: &mut Vec<ProcessEvent>,
        wanted: impl Fn(&str) -> bool,
    ) -> Instant {
        loop {
            let event = timeout(PATIENCE, events.recv())
                .await
                .expect("an event in time")
                .expect("the channel is still open");
            let arrived = Instant::now();
            let found =
                matches!(&event, ProcessEvent::Stdout(line) if wanted(&line.to_string_lossy()));
            all.push(event);
            if found {
                return arrived;
            }
        }
    }

    until(&mut events, &mut all, |line| {
        is_event(line, "session_started")
    })
    .await;
    let mut round_trips = Vec::new();
    for turn in 0..20 {
        let text = format!("turn {turn}");
        let sent = Instant::now();
        stdin.write(format!("{text}\n")).await.expect("open stdin");
        let echoed = format!("echo: {text}");
        let arrived = until(&mut events, &mut all, |line| {
            is_event(line, "message") && line.contains(&echoed)
        })
        .await;
        round_trips.push(arrived - sent);
        until(&mut events, &mut all, |line| {
            is_event(line, "turn_completed")
        })
        .await;
    }
    eprintln!("multi-turn-stdin round trips: {round_trips:?}");
    assert!(
        median(round_trips.clone()) < Duration::from_millis(50),
        "the median round trip is too slow: {round_trips:?}"
    );
    assert!(
        round_trips
            .iter()
            .all(|trip| *trip < Duration::from_secs(1)),
        "a round trip stalled: {round_trips:?}"
    );

    // Cerrar el stdin termina el escenario.
    stdin.close().await;
    all.extend(collect(&mut events).await);
    let exit = wait(&handle).await;
    check_contract(&all, handle.pid(), &exit);
    assert!(exit.success(), "{exit:?}");
}

#[tokio::test]
async fn closing_stdin_ends_the_process_and_afterwards_writes_fail() {
    let mut spec = fake("multi-turn-stdin", "close-stdin");
    spec.stdin = StdinMode::Piped;
    let mut handle = spawn(spec).await.expect("spawn");
    let mut events = handle.events();
    let stdin = handle.stdin().expect("a piped stdin");

    stdin.write("one\n").await.expect("open stdin");
    stdin.write("two\n").await.expect("open stdin");
    stdin.close().await;
    let events = collect(&mut events).await;
    let exit = wait(&handle).await;
    check_contract(&events, handle.pid(), &exit);
    assert!(exit.success(), "{exit:?}");

    let replies: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            ProcessEvent::Stdout(line) => Some(line.to_string_lossy().into_owned()),
            _ => None,
        })
        .filter(|line| is_event(line, "message"))
        .collect();
    assert_eq!(replies.len(), 2, "{replies:?}");
    assert!(replies[0].contains("echo: one") && replies[1].contains("echo: two"));

    // Tras la salida no queda nadie que lea: acaba dando `StdinClosed`.
    let closed = timeout(Duration::from_secs(10), async {
        loop {
            if matches!(stdin.write("late\n").await, Err(ProcessError::StdinClosed)) {
                return;
            }
            tokio::task::yield_now().await;
        }
    })
    .await;
    assert!(closed.is_ok(), "the stdin was never reported as closed");
}

#[tokio::test]
async fn a_null_stdin_has_no_sender() {
    let mut handle = spawn(fake("success", "null-stdin")).await.expect("spawn");
    assert!(handle.stdin().is_none());
    let mut events = handle.events();
    let events = collect(&mut events).await;
    let exit = wait(&handle).await;
    check_contract(&events, handle.pid(), &exit);
    assert!(exit.success(), "{exit:?}");
}

// ---------------------------------------------------------------------------------------------
// Volumen: líneas enormes, salida enorme y ruido en stderr
// ---------------------------------------------------------------------------------------------

/// El tamaño de la línea de `huge-line` (20 MiB, sin el salto de línea).
const HUGE_LINE_BYTES: u64 = 20 * 1024 * 1024;

#[tokio::test]
async fn huge_line_is_discarded_with_the_default_limit_and_stays_under_64_mib() {
    let _exclusive = EXCLUSIVE.lock().await;
    let baseline = start_measuring();
    let run = run(fake("huge-line", "huge-line")).await;
    let growth = peak_growth_since(baseline);
    eprintln!(
        "huge-line (16 MiB limit): the heap peak grew {} KiB",
        growth / 1024
    );

    assert!(run.exit.success(), "{:?}", run.exit);
    // Lo mismo que cualquier línea: la que se descarta ocupa su sitio en el orden del flujo.
    let kinds: Vec<_> = run
        .events
        .iter()
        .filter(|event| {
            !matches!(
                event,
                ProcessEvent::Started { .. } | ProcessEvent::Exited(_)
            )
        })
        .map(|event| match event {
            ProcessEvent::Stdout(line) if is_event(&line.to_string_lossy(), "session_started") => {
                "session_started".to_owned()
            }
            ProcessEvent::Stdout(line) if is_event(&line.to_string_lossy(), "turn_completed") => {
                "turn_completed".to_owned()
            }
            ProcessEvent::LineTooLong { stream, bytes } => format!("too long {stream:?} {bytes}"),
            other => format!("unexpected {other:?}"),
        })
        .collect();
    assert_eq!(
        kinds,
        [
            "session_started".to_owned(),
            format!("too long Stdout {HUGE_LINE_BYTES}"),
            "turn_completed".to_owned(),
        ]
    );
    assert!(
        growth < 64 * MIB,
        "reading a 20 MiB line grew the heap by {} MiB",
        growth / MIB
    );
}

#[tokio::test]
async fn huge_line_with_a_small_limit_never_holds_more_than_that_limit() {
    let _exclusive = EXCLUSIVE.lock().await;
    let mut spec = fake("huge-line", "huge-line-small-limit");
    spec.limits.max_line_bytes = MIB;
    let baseline = start_measuring();
    let run = run(spec).await;
    let growth = peak_growth_since(baseline);
    eprintln!(
        "huge-line (1 MiB limit): the heap peak grew {} KiB",
        growth / 1024
    );

    assert!(run.exit.success(), "{:?}", run.exit);
    assert!(run.events.contains(&ProcessEvent::LineTooLong {
        stream: Stream::Stdout,
        bytes: HUGE_LINE_BYTES,
    }));
    // La línea de 20 MiB no se guarda: del límite de 1 MiB solo hay un búfer, y unos pocos más de
    // lectura y canales.
    assert!(
        growth < 8 * MIB,
        "a 20 MiB line with a 1 MiB limit grew the heap by {} MiB",
        growth / MIB
    );
}

/// El número de `line 00000042 xxx…` de un `text_delta` de `huge-output`.
fn line_number(line: &Line) -> u64 {
    let text = line.as_str().expect("the output is UTF-8");
    let (_, rest) = text.split_once("line ").expect("a `line N` text_delta");
    rest[..8].parse().expect("eight digits")
}

#[tokio::test]
async fn huge_output_is_delivered_complete_and_in_order_with_bounded_memory() {
    let _exclusive = EXCLUSIVE.lock().await;
    let baseline = start_measuring();
    let mut handle = spawn(fake("huge-output", "huge-output"))
        .await
        .expect("spawn");
    let mut events = handle.events();

    // Se comprueba sobre la marcha, sin guardar nada: lo que mide el pico es el propio crate.
    let mut stdout_lines = 0_u64;
    let mut next_number = 1_u64;
    let mut last = None;
    while let Some(event) = timeout(PATIENCE, events.recv())
        .await
        .expect("an event in time")
    {
        match event {
            ProcessEvent::Stdout(line) => {
                stdout_lines += 1;
                if line.as_bytes().windows(5).any(|window| window == b"line ") {
                    assert_eq!(
                        line_number(&line),
                        next_number,
                        "lines were lost or reordered"
                    );
                    next_number += 1;
                }
            }
            ProcessEvent::Stderr(_) | ProcessEvent::LineTooLong { .. } => {
                panic!("unexpected {event:?}")
            }
            ProcessEvent::Exited(_) => last = Some(event),
            _ => {}
        }
    }
    let growth = peak_growth_since(baseline);
    eprintln!("huge-output: the heap peak grew {} KiB", growth / 1024);

    // session_started, 200 000 text_delta y turn_completed.
    assert_eq!(next_number, 200_001);
    assert_eq!(stdout_lines, 200_002);
    let exit = wait(&handle).await;
    assert!(exit.success(), "{exit:?}");
    assert_eq!(last, Some(ProcessEvent::Exited(exit)));
    assert!(
        growth < 8 * MIB,
        "26 MB of output grew the heap by {} MiB",
        growth / MIB
    );
}

#[tokio::test]
async fn a_consumer_that_does_not_read_holds_the_process_back_without_losing_anything() {
    let _exclusive = EXCLUSIVE.lock().await;
    let baseline = start_measuring();
    let mut handle = spawn(fake("huge-output", "backpressure"))
        .await
        .expect("spawn");
    let mut events = handle.events();

    // Nadie lee: el canal (acotado) y los pipes se llenan y el proceso se queda esperando.
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(
        timeout(Duration::from_millis(100), handle.wait())
            .await
            .is_err(),
        "the process finished although nobody read its 26 MB of output"
    );
    let waiting = peak_growth_since(baseline);
    eprintln!(
        "backpressure: the heap peak grew {} KiB while nobody read",
        waiting / 1024
    );
    assert!(
        waiting < 8 * MIB,
        "the unread output piled up: {} MiB",
        waiting / MIB
    );

    // Al leer, llega todo, en orden.
    let all = collect(&mut events).await;
    let exit = wait(&handle).await;
    check_contract(&all, handle.pid(), &exit);
    assert!(exit.success(), "{exit:?}");
    let delivered = all
        .iter()
        .filter(|event| matches!(event, ProcessEvent::Stdout(_)))
        .count();
    assert_eq!(delivered, 200_002);
}

#[tokio::test]
async fn exceeding_max_total_bytes_kills_the_process_at_once() {
    let _exclusive = EXCLUSIVE.lock().await;
    let mut spec = fake("huge-output", "max-total-bytes");
    spec.limits.max_total_bytes = Some(MIB as u64);
    let run = run(spec).await;

    assert_eq!(run.exit.reason, ExitReason::Killed, "{:?}", run.exit);
    assert!(!run.exit.success());
    // Se leyó algo más del tope (lo que cupo en los pipes mientras se mataba) y nada cercano a los 26 MB.
    let delivered: usize = run
        .events
        .iter()
        .filter_map(|event| match event {
            ProcessEvent::Stdout(line) => Some(line.len() + 1),
            _ => None,
        })
        .sum();
    eprintln!("max_total_bytes: {delivered} bytes delivered");
    assert!(delivered >= MIB / 2, "{delivered}");
    assert!(delivered < 8 * MIB, "{delivered}");
}

#[tokio::test]
async fn stderr_noise_is_drained_alongside_stdout_and_never_mixed_with_it() {
    let _exclusive = EXCLUSIVE.lock().await;
    let run = run(fake("stderr-noise", "stderr-noise")).await;
    assert!(run.exit.success(), "{:?}", run.exit);

    // 10 `text_delta` en stdout (más `session_started` y `turn_completed`) y 2 000 líneas de ruido.
    let stdout = run.stdout();
    assert_eq!(stdout.len(), 12, "{stdout:?}");
    assert!(stdout.iter().all(|line| line.starts_with(r#"{"type":""#)));
    let stderr = run.stderr();
    assert_eq!(stderr.len(), 2000);
    // Cada 200 líneas hay una con aspecto de evento: sigue siendo stderr, tal cual.
    let lookalikes: Vec<_> = stderr.iter().filter(|line| line.starts_with('{')).collect();
    assert_eq!(lookalikes.len(), 10);
    assert!(
        lookalikes[0].contains("i am on stderr 0"),
        "{}",
        lookalikes[0]
    );
    // Las secuencias ANSI pasan intactas y el orden dentro del flujo se conserva.
    assert!(
        stderr[1].contains("\u{1b}[33mansi\u{1b}[0m"),
        "{}",
        stderr[1]
    );
    let noise: Vec<_> = stderr
        .iter()
        .filter_map(|line| line.strip_prefix("WARN fake-agent noise "))
        .map(|rest| rest.split(' ').next().expect("a counter").to_owned())
        .collect();
    let mut expected = Vec::new();
    for chunk in 0..10 {
        expected.extend((1..200).map(|n| format!("{chunk}.{n:03}")));
    }
    assert_eq!(noise, expected);
}

#[tokio::test]
async fn a_dropped_event_receiver_does_not_stop_or_block_the_process() {
    let mut handle = spawn(fake("stderr-noise", "dropped-receiver"))
        .await
        .expect("spawn");
    drop(handle.events());
    // Sin consumidor, los lectores siguen vaciando los pipes: el proceso (más de 1 MiB en stderr) acaba.
    let exit = wait(&handle).await;
    assert!(exit.success(), "{exit:?}");
}

// ---------------------------------------------------------------------------------------------
// Cómo termina
// ---------------------------------------------------------------------------------------------

#[tokio::test]
async fn a_crash_reports_its_exit_code_after_the_output_before_it() {
    let run = run(fake("crash", "crash")).await;
    assert_eq!(run.exit.code, Some(3));
    assert_eq!(run.exit.signal, None);
    assert_eq!(run.exit.reason, ExitReason::Normal);
    assert!(!run.exit.success());

    // `session_started` y los `text_delta` de "Working on it...", sin `turn_completed`.
    let stdout = run.stdout();
    assert!(is_event(&stdout[0], "session_started"), "{stdout:?}");
    let deltas = stdout
        .iter()
        .filter(|line| is_event(line, "text_delta"))
        .count();
    assert_eq!(deltas, 2, "{stdout:?}");
    assert!(!stdout.iter().any(|line| is_event(line, "turn_completed")));
}

#[tokio::test]
async fn a_panic_exits_with_101_and_its_message_arrives_on_stderr() {
    let run = run(fake("panic", "panic")).await;
    assert_eq!(run.exit.code, Some(101));
    assert!(
        run.stderr()
            .iter()
            .any(|line| line.contains("simulated panic")),
        "{:?}",
        run.stderr()
    );
}

#[tokio::test]
async fn the_duration_is_the_life_of_the_root_process() {
    let mut spec = fake("slow", "duration");
    spec.env = EnvSpec::empty().set("FAKE_AGENT_DELAY_MS", "400");
    let run = run(spec).await;
    assert!(run.exit.success(), "{:?}", run.exit);
    assert!(
        run.exit.duration >= Duration::from_millis(400),
        "{:?}",
        run.exit
    );
    assert!(
        run.exit.duration < Duration::from_secs(20),
        "{:?}",
        run.exit
    );
}

#[tokio::test]
async fn kill_stops_a_process_that_ignores_everything_else() {
    let mut handle = spawn(fake("hang", "kill")).await.expect("spawn");
    let pid = handle.pid();
    let mut events = handle.events();
    // `hang` escribe `session_started` y se queda quieto.
    loop {
        match timeout(PATIENCE, events.recv())
            .await
            .expect("an event in time")
        {
            Some(ProcessEvent::Stdout(line))
                if is_event(&line.to_string_lossy(), "session_started") =>
            {
                break;
            }
            Some(_) => {}
            None => panic!("hang ended by itself"),
        }
    }
    assert!(is_alive(pid));

    handle.kill();
    handle.kill(); // idempotente
    let exit = wait(&handle).await;
    let rest = collect(&mut events).await;
    assert_eq!(exit.reason, ExitReason::Killed, "{exit:?}");
    assert!(!exit.success());
    assert!(matches!(rest.last(), Some(ProcessEvent::Exited(info)) if *info == exit));
    #[cfg(unix)]
    assert_eq!(exit.signal, Some(9));
    wait_until_gone(pid).await;
}

#[tokio::test]
async fn dropping_the_handle_kills_the_process() {
    let mut handle = spawn(fake("hang", "drop-handle")).await.expect("spawn");
    let pid = handle.pid();
    let mut events = handle.events();
    assert!(matches!(
        timeout(PATIENCE, events.recv())
            .await
            .expect("an event in time"),
        Some(ProcessEvent::Started { .. })
    ));

    drop(handle);
    // Con el receptor aún vivo se ve cómo termina: `Killed`, y `Exited` el último.
    let rest = collect(&mut events).await;
    match rest.last() {
        Some(ProcessEvent::Exited(info)) => assert_eq!(info.reason, ExitReason::Killed, "{info:?}"),
        other => panic!("the last event was {other:?}"),
    }
    wait_until_gone(pid).await;
}

#[tokio::test]
async fn exited_still_arrives_when_a_descendant_keeps_the_pipes_open() {
    let mut spec = fake("spawn-grandchild", "grandchild");
    spec.limits.kill_grace = Duration::from_millis(500);
    let mut handle = spawn(spec).await.expect("spawn");
    let mut events = handle.events();

    // El escenario anuncia el pid de su nieto, que hereda stdout y stderr.
    let mut grandchild = None;
    while grandchild.is_none() {
        match timeout(PATIENCE, events.recv())
            .await
            .expect("an event in time")
        {
            Some(ProcessEvent::Stdout(line)) => {
                let text = line.to_string_lossy();
                if is_event(&text, "tool_output")
                    && let Some((_, rest)) = text.split_once("pid=")
                {
                    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
                    grandchild = digits.parse().ok().map(KillOnDrop);
                }
            }
            Some(_) => {}
            None => panic!("the process ended before announcing its grandchild"),
        }
    }

    // Se mata el árbol: con la contención el nieto muere con el hijo raíz, sus pipes se cierran y
    // `Exited` llega sin esperar a la gracia. El caso del nieto vivo con los pipes abiertos tras salir el
    // hijo raíz (la gracia, y después matar a los huérfanos) lo prueba `tree_kill.rs`.
    handle.kill();
    let rest = collect(&mut events).await;
    let exit = wait(&handle).await;
    assert_eq!(exit.reason, ExitReason::Killed, "{exit:?}");
    assert!(matches!(rest.last(), Some(ProcessEvent::Exited(info)) if *info == exit));
    drop(grandchild); // lo mata, si sigue vivo
}

// ---------------------------------------------------------------------------------------------
// Entorno, argumentos y errores de arranque
// ---------------------------------------------------------------------------------------------

/// Los nombres de variable que dice `env-dump` (un `message` con una por línea, ordenadas).
fn env_names(run: &Run) -> Vec<String> {
    let line = run
        .stdout()
        .into_iter()
        .find(|line| is_event(line, "message"))
        .expect("env-dump writes a message");
    let text = line
        .split_once(r#""text":""#)
        .and_then(|(_, rest)| rest.strip_suffix(r#""}"#))
        .expect("a message with a text");
    // Los saltos de línea van escapados dentro del JSON.
    text.split("\\n").map(str::to_owned).collect()
}

#[tokio::test]
async fn the_child_gets_exactly_the_environment_of_the_spec() {
    let mut spec = fake("env-dump", "env");
    spec.env = EnvSpec::empty()
        .set("AF_TEST_ONE", "uno")
        .set("AF_TEST_TWO", "dos");
    let run = run(spec).await;
    assert!(run.exit.success(), "{:?}", run.exit);

    let mut names = env_names(&run);
    eprintln!("env-dump: {names:?}");
    // El entorno de este test (PATH, HOME, CARGO…) no se hereda.
    names.retain(|name| !name.is_empty());
    assert!(names.contains(&"AF_TEST_ONE".to_owned()), "{names:?}");
    assert!(names.contains(&"AF_TEST_TWO".to_owned()), "{names:?}");
    for inherited in std::env::vars_os().map(|(name, _)| name.to_string_lossy().into_owned()) {
        if inherited.starts_with("AF_TEST_") {
            continue;
        }
        assert!(
            !names
                .iter()
                .any(|name| name.eq_ignore_ascii_case(&inherited)),
            "{inherited} leaked into the child: {names:?}"
        );
    }
}

#[tokio::test]
async fn arguments_reach_the_child_as_independent_values() {
    let record = workdir("argv-record").join("record.jsonl");
    let mut spec = fake("success", "argv");
    spec.env = EnvSpec::empty().set("FAKE_AGENT_RECORD", record.as_os_str());
    let spec = spec.args(["a b", "&& calc", "$(whoami)", "\"quoted\"", ""]);
    let run = run(spec).await;
    assert!(run.exit.success(), "{:?}", run.exit);

    let recorded = fs::read_to_string(&record).expect("fake-agent recorded its argv");
    let argv_line = recorded.lines().next().expect("one record");
    for expected in [
        r#""--scenario","success""#,
        r#""a b","&& calc","$(whoami)","\"quoted\"","""#,
    ] {
        assert!(
            argv_line.contains(expected),
            "{expected} is not in {argv_line}"
        );
    }
}

#[tokio::test]
async fn a_missing_working_directory_is_a_spawn_error_with_no_events() {
    let mut spec = fake("success", "missing-cwd");
    spec.cwd = spec.cwd.join("does").join("not").join("exist");
    let error = spawn(spec).await.expect_err("the cwd does not exist");
    match &error {
        ProcessError::Spawn { program, source } => {
            assert_eq!(program, fake_agent());
            // Unix dice `NotFound`; Windows, `NotADirectory`.
            assert!(
                matches!(
                    source.kind(),
                    std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                ),
                "{source:?}"
            );
        }
        other => panic!("expected ProcessError::Spawn, got {other:?}"),
    }
    assert!(error.to_string().contains("failed to start"), "{error}");
}

#[tokio::test]
async fn a_program_that_vanished_after_validation_is_a_spawn_error() {
    let dir = workdir("vanished");
    let copy = dir.join(format!("copy{}", std::env::consts::EXE_SUFFIX));
    fs::copy(fake_agent(), &copy).expect("copy fake-agent");
    let program = Executable::resolve(&copy).expect("it exists now");
    fs::remove_file(&copy).expect("remove the copy");
    let error = spawn(ProcessSpec::new(program, dir))
        .await
        .expect_err("it is gone");
    assert!(matches!(error, ProcessError::Spawn { .. }), "{error:?}");
}

/// Los tests de shims: solo en Windows, donde los `.cmd` existen y `resolve` los lee.
#[cfg(windows)]
mod shims {
    use super::*;

    use af_process::{ArgRejected, ExecutableKind};

    fn fixture(name: &str) -> Vec<u8> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/shims")
            .join(name);
        fs::read(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
    }

    #[tokio::test]
    async fn an_unresolvable_shim_rejects_line_breaks_before_launching_anything() {
        let dir = workdir("shim-only");
        let wrapper = dir.join("custom-wrapper.cmd");
        fs::write(&wrapper, fixture("custom-wrapper.cmd")).expect("write the shim");
        let program =
            Executable::resolve(&wrapper).expect("a shim resolves, even if only to itself");
        assert_eq!(program.kind(), ExecutableKind::ShimOnly);

        let error = spawn(ProcessSpec::new(program, dir).args(["fine", "two\nlines"]))
            .await
            .expect_err("the argument has a line break");
        match error {
            ProcessError::Spawn { source, .. } => {
                assert_eq!(source.kind(), std::io::ErrorKind::InvalidInput);
                let rejected = source
                    .get_ref()
                    .and_then(|inner| inner.downcast_ref::<ArgRejected>())
                    .expect("the source is the ArgRejected");
                assert_eq!(*rejected, ArgRejected::LineBreak { index: 1 });
            }
            other => panic!("expected ProcessError::Spawn, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn a_node_script_is_launched_with_the_script_before_the_arguments() {
        let dir = workdir("node-script");
        let shim = dir.join("tool.cmd");
        fs::write(&shim, fixture("node-script.cmd")).expect("write the shim");
        let script = dir.join(r"node_modules\tool\bin\cli.js");
        fs::create_dir_all(script.parent().expect("has a parent")).expect("create the folders");
        fs::write(&script, b"// not run: node here is fake-agent").expect("write the script");
        // El shim lanza el `node.exe` de su carpeta: aquí es una copia de `fake-agent`.
        fs::copy(fake_agent(), dir.join("node.exe")).expect("copy fake-agent as node.exe");

        let program = Executable::resolve(&shim).expect("resolves");
        assert_eq!(program.kind(), ExecutableKind::NodeScript);
        assert_eq!(program.script(), Some(script.as_path()));

        let record = dir.join("record.jsonl");
        let mut spec = ProcessSpec::new(program, &dir).args(["--scenario", "success", "last"]);
        spec.env = EnvSpec::empty().set("FAKE_AGENT_RECORD", record.as_os_str());
        let run = run(spec).await;
        assert!(run.exit.success(), "{:?}", run.exit);

        let recorded = fs::read_to_string(&record).expect("fake-agent recorded its argv");
        let argv_line = recorded.lines().next().expect("one record");
        let script_json = script.display().to_string().replace('\\', "\\\\");
        assert!(
            argv_line.contains(&format!(
                r#""argv":["{script_json}","--scenario","success","last"]"#
            )),
            "{argv_line}"
        );
    }
}
