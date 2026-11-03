//! PTY real con fake-agent offline.
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

use af_process::{
    EnvSpec, Executable, ExitInfo, ExitReason, IoMode, Labels, ProcessError, ProcessEvent,
    ProcessHandle, ProcessSpec, StdinMode, Supervisor, TimeoutKind, spawn,
};
use sysinfo::{Pid, ProcessStatus, ProcessesToUpdate, System};
use tokio::sync::mpsc;
use tokio::time::{sleep, timeout};

const PATIENCE: Duration = Duration::from_secs(30);
// ConPTY translates Enter (CR) to the console's cooked line input. LF alone is
// not an Enter key there; Unix canonical terminals accept LF as the delimiter.
fn entered(line: &str) -> String {
    format!("{line}{}", if cfg!(windows) { "\r" } else { "\n" })
}
fn fake_agent() -> &'static Path {
    static BINARY: OnceLock<PathBuf> = OnceLock::new();
    BINARY.get_or_init(|| {
        if let Some(path) = std::env::var_os("AF_PTY_FAKE_BINARY") {
            return PathBuf::from(path);
        }
        let current = std::env::current_exe().expect("test executable");
        let profile = current.parent().expect("deps").parent().expect("profile");
        let binary = profile.join(format!("fake-agent{}", std::env::consts::EXE_SUFFIX));
        // Refrescar siempre la sonda del worktree en que corre el checkpoint; no usar binario antiguo.
        let mut cargo = Command::new(env!("CARGO"));
        cargo
            .args(["build", "--quiet", "-p", "fake-agent", "--target-dir"])
            .arg(profile.parent().expect("target"))
            .current_dir(env!("CARGO_MANIFEST_DIR"));
        if profile.file_name().is_some_and(|name| name == "release") {
            cargo.arg("--release");
        }
        assert!(cargo.status().expect("build fake-agent").success());
        binary
    })
}
fn directory(name: &str) -> PathBuf {
    let directory = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("pty tests")
        .join(name);
    fs::create_dir_all(&directory).expect("test cwd");
    directory
}
fn spec(scenario: &str, name: &str) -> ProcessSpec {
    let mut spec = ProcessSpec::new(
        Executable::resolve(fake_agent()).expect("absolute executable"),
        directory(name),
    )
    .args(["pty", scenario]);
    spec.io = IoMode::Pty { cols: 80, rows: 24 };
    spec.stdin = StdinMode::Piped;
    spec.limits.kill_grace = Duration::from_millis(250);
    spec.limits.wall_timeout = Some(Duration::from_secs(15));
    spec
}
async fn next(events: &mut mpsc::Receiver<ProcessEvent>) -> Option<ProcessEvent> {
    timeout(PATIENCE, events.recv())
        .await
        .expect("PTY event within deadline")
}
async fn wait(handle: &ProcessHandle) -> ExitInfo {
    timeout(PATIENCE, handle.wait())
        .await
        .expect("PTY exit within deadline")
}
async fn marker(events: &mut mpsc::Receiver<ProcessEvent>, wanted: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    while let Some(event) = next(events).await {
        match event {
            ProcessEvent::Started { .. } => {}
            ProcessEvent::PtyOutput(chunk) => {
                assert!(chunk.as_bytes().len() <= 65536);
                bytes.extend(chunk.into_bytes());
                if bytes.windows(wanted.len()).any(|part| part == wanted) {
                    return bytes;
                }
                assert!(
                    bytes.len() < 2 * 1024 * 1024,
                    "marker missing in excessive output"
                );
            }
            other => panic!("unexpected event before marker: {other:?}"),
        }
    }
    panic!("PTY closed before marker");
}
async fn collect(events: &mut mpsc::Receiver<ProcessEvent>) -> (Vec<u8>, ExitInfo) {
    let mut bytes = Vec::new();
    let mut exited = None;
    while let Some(event) = next(events).await {
        assert!(exited.is_none(), "nothing after Exited");
        match event {
            ProcessEvent::PtyOutput(chunk) => {
                assert!(chunk.as_bytes().len() <= 65536);
                bytes.extend(chunk.into_bytes());
            }
            ProcessEvent::Exited(info) => exited = Some(info),
            other => panic!("unexpected PTY event: {other:?}"),
        }
    }
    (bytes, exited.expect("Exited once"))
}

#[tokio::test]
async fn echo_without_newline_initial_size_and_resize_confirmed_by_child() {
    let mut handle = spawn(spec("echo", "echo")).await.expect("PTY spawn");
    let mut events = handle.events();
    assert!(
        matches!(next(&mut events).await, Some(ProcessEvent::Started { pid }) if pid == handle.pid())
    );
    let bytes = marker(&mut events, b"<ready>").await;
    assert!(bytes.windows(12).any(|part| part == b"<size:80x24>"));
    let stdin = handle.stdin().expect("Piped sender");
    stdin.write(entered("hello á中")).await.expect("input");
    marker(&mut events, "<echo:hello á中>".as_bytes()).await;
    timeout(PATIENCE, handle.resize_pty(101, 37))
        .await
        .expect("resize deadline")
        .expect("resize applied");
    stdin.write(entered("size")).await.expect("size command");
    marker(&mut events, b"<size:101x37>").await;
    stdin.write(entered("exit")).await.expect("exit input");
    let (bytes, exited) = collect(&mut events).await;
    assert!(bytes.windows(7).any(|part| part == b"<final>"));
    assert_eq!(exited, wait(&handle).await);
    assert!(exited.success());
    assert!(matches!(
        handle.resize_pty(80, 24).await,
        Err(ProcessError::PtyClosed)
    ));
    assert!(matches!(
        stdin.write("late").await,
        Err(ProcessError::StdinClosed)
    ));
}

#[tokio::test]
async fn invalid_dimensions_and_resize_on_pipes_fail_without_spawn_or_panic() {
    for (cols, rows) in [(0, 24), (80, 0), (32768, 24), (80, 65535)] {
        let mut invalid = spec("hang", "invalid");
        invalid.io = IoMode::Pty { cols, rows };
        assert!(matches!(
            spawn(invalid).await,
            Err(ProcessError::InvalidPtySize)
        ));
    }
    let mut pipes = spec("hang", "pipes");
    pipes.io = IoMode::Pipes;
    let mut handle = spawn(pipes).await.expect("pipes spawn");
    drop(handle.events());
    assert!(matches!(
        handle.resize_pty(80, 24).await,
        Err(ProcessError::NotPty)
    ));
    handle.kill();
    wait(&handle).await;
    let mut terminal = spawn(spec("hang", "invalid resize"))
        .await
        .expect("PTY spawn");
    drop(terminal.events());
    assert!(matches!(
        terminal.resize_pty(0, 24).await,
        Err(ProcessError::InvalidPtySize)
    ));
    terminal.kill();
    wait(&terminal).await;
}

#[tokio::test]
async fn raw_master_bytes_ansi_unicode_combined_stderr_and_final_order() {
    let mut raw = spec("raw", "raw");
    raw.limits.max_line_bytes = 0; // no framing ni límite por líneas en PTY.
    let mut handle = spawn(raw).await.expect("PTY spawn");
    let mut events = handle.events();
    assert!(matches!(
        next(&mut events).await,
        Some(ProcessEvent::Started { .. })
    ));
    let (bytes, exited) = collect(&mut events).await;
    assert_eq!(exited, wait(&handle).await);
    assert!(exited.success());
    for wanted in [b"<raw>".as_slice(), "á中<end>".as_bytes(), b"<stderr>"] {
        assert!(
            bytes.windows(wanted.len()).any(|part| part == wanted),
            "missing marker"
        );
    }
    assert!(bytes.contains(&0x1b), "ANSI from terminal master");
    #[cfg(unix)]
    {
        assert!(bytes.windows(2).any(|part| part == [0xff, 0xfe]));
        assert!(bytes.contains(&b'\r') && bytes.contains(&b'\n'));
    }
}

#[tokio::test]
async fn null_close_and_dropped_senders_do_not_cancel_or_inject_eof() {
    let mut null = spec("echo", "null");
    null.stdin = StdinMode::Null;
    let mut handle = spawn(null).await.expect("Null terminal");
    let mut events = handle.events();
    assert!(handle.stdin().is_none());
    marker(&mut events, b"<ready>").await;
    assert!(
        timeout(Duration::from_millis(100), handle.wait())
            .await
            .is_err()
    );
    handle.kill();
    let _ = collect(&mut events).await;
    for close in [true, false] {
        let mut handle = spawn(spec("echo", if close { "close" } else { "drop senders" }))
            .await
            .expect("PTY spawn");
        let mut events = handle.events();
        marker(&mut events, b"<ready>").await;
        let sender = handle.stdin().expect("sender");
        let clone = sender.clone();
        if close {
            sender.close().await;
            sender.close().await;
        }
        drop(sender);
        drop(clone);
        assert!(
            timeout(Duration::from_millis(100), handle.wait())
                .await
                .is_err(),
            "no synthesized EOF"
        );
        handle.kill();
        let _ = collect(&mut events).await;
    }
}

#[tokio::test]
async fn blocked_input_and_full_output_cannot_block_cancel_or_wait() {
    let mut handle = spawn(spec("no-read", "blocked writer"))
        .await
        .expect("PTY spawn");
    let mut events = handle.events();
    marker(&mut events, b"<ready>").await;
    let sender = handle.stdin().expect("sender");
    sender
        .write(vec![b'a'; 1024 * 1024])
        .await
        .expect("queued large input");
    sleep(Duration::from_millis(100)).await;
    let grace = Duration::from_millis(100);
    let start = std::time::Instant::now();
    handle.cancel(grace);
    let exit = wait(&handle).await;
    assert_eq!(exit.reason, ExitReason::Killed);
    assert!(start.elapsed() < grace + Duration::from_secs(2));
    assert!(matches!(
        sender.write("late").await,
        Err(ProcessError::StdinClosed)
    ));
    let _ = collect(&mut events).await;

    let mut flood = spec("flood", "full output");
    flood.limits.idle_timeout = Some(Duration::from_millis(500));
    flood.limits.wall_timeout = Some(Duration::from_secs(4));
    let mut handle = spawn(flood).await.expect("flood PTY");
    let mut events = handle.events();
    assert!(matches!(
        next(&mut events).await,
        Some(ProcessEvent::Started { .. })
    ));
    sleep(Duration::from_secs(2)).await; // llena canal, idle no debe matar por contrapresión.
    assert!(
        timeout(Duration::from_millis(50), handle.wait())
            .await
            .is_err()
    );
    handle.kill();
    assert_eq!(wait(&handle).await.reason, ExitReason::Killed); // wait antes de drenar.
    let (bytes, exit) = collect(&mut events).await;
    assert!(
        bytes.len() <= 65 * 65536,
        "queue must retain bounded output after a stopped consumer"
    );
    assert_eq!(exit.reason, ExitReason::Killed);
}

#[tokio::test]
async fn timeouts_budget_and_first_cause_remain_typed() {
    for kind in [TimeoutKind::Wall, TimeoutKind::Idle] {
        let mut limited = spec(
            "hang",
            if kind == TimeoutKind::Wall {
                "wall"
            } else {
                "idle"
            },
        );
        // Los plazos cuentan el arranque: con 300 ms, a veces vencían antes del `<ready>`.
        match kind {
            TimeoutKind::Wall => limited.limits.wall_timeout = Some(Duration::from_secs(1)),
            TimeoutKind::Idle => limited.limits.idle_timeout = Some(Duration::from_secs(1)),
            _ => unreachable!("known timeout"),
        }
        let mut handle = spawn(limited).await.expect("PTY spawn");
        let mut events = handle.events();
        marker(&mut events, b"<ready>").await;
        assert_eq!(wait(&handle).await.reason, ExitReason::Timeout(kind));
        let _ = collect(&mut events).await;
    }
    let mut limited = spec("flood", "budget");
    limited.limits.max_total_bytes = Some(65536);
    let mut handle = spawn(limited).await.expect("PTY spawn");
    let mut events = handle.events();
    assert!(matches!(
        next(&mut events).await,
        Some(ProcessEvent::Started { .. })
    ));
    let (_, exited) = collect(&mut events).await;
    assert_eq!(exited.reason, ExitReason::Killed);
    assert_eq!(exited, wait(&handle).await);
    let mut handle = spawn(spec("hang", "first cause")).await.expect("PTY spawn");
    let mut events = handle.events();
    marker(&mut events, b"<ready>").await;
    handle.cancel(Duration::from_secs(2));
    handle.cancel(Duration::from_secs(20));
    handle.kill();
    assert_eq!(wait(&handle).await.reason, ExitReason::Killed);
    let _ = collect(&mut events).await;
}

fn alive(pid: u32, start: Option<u64>) -> bool {
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true);
    system.process(Pid::from_u32(pid)).is_some_and(|process| {
        process.status() != ProcessStatus::Zombie
            && start.is_none_or(|start| start == process.start_time())
    })
}
async fn gone(pid: u32, start: Option<u64>) {
    timeout(PATIENCE, async {
        while alive(pid, start) {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("process tree member disappears");
}
async fn child_pid(events: &mut mpsc::Receiver<ProcessEvent>) -> u32 {
    let mut bytes = marker(events, b"<child:").await;
    loop {
        if let Some(start) = bytes.windows(7).position(|part| part == b"<child:")
            && bytes[start + 7..].contains(&b'>')
        {
            break;
        }
        match next(events).await {
            Some(ProcessEvent::PtyOutput(chunk)) => bytes.extend(chunk.into_bytes()),
            other => panic!("child pid incomplete: {other:?}"),
        }
    }
    let text = String::from_utf8_lossy(&bytes);
    text.split("<child:")
        .nth(1)
        .expect("child marker")
        .split('>')
        .next()
        .expect("child pid")
        .parse()
        .expect("numeric pid")
}

#[tokio::test]
async fn kill_drop_and_root_exit_collect_grandchildren_and_keep_recovery_identity() {
    for action in ["kill", "drop", "orphan"] {
        let scenario = if action == "orphan" { "orphan" } else { "tree" };
        let mut handle = spawn(spec(scenario, action)).await.expect("tree PTY");
        let identity = handle.containment().clone();
        assert_eq!(identity.pid, handle.pid());
        #[cfg(unix)]
        assert_eq!(identity.job_or_pgid, Some(handle.pid()));
        #[cfg(windows)]
        assert_eq!(identity.job_or_pgid, None);
        let mut events = handle.events();
        let child = child_pid(&mut events).await;
        if action == "drop" {
            drop(handle);
        } else {
            if action == "kill" {
                handle.kill();
            }
            let _ = wait(&handle).await;
        }
        let _ = collect(&mut events).await;
        gone(identity.pid, identity.os_start_time).await;
        gone(child, None).await;
    }
}

#[tokio::test]
async fn supervisor_shutdown_works_with_pty_receiver_dropped() {
    let supervisor = Supervisor::new();
    let mut handle = supervisor
        .spawn(spec("tree", "shutdown"), Labels::default())
        .await
        .expect("supervised PTY");
    let mut events = handle.events();
    let child = child_pid(&mut events).await;
    drop(events);
    timeout(
        PATIENCE,
        supervisor.shutdown_all(Duration::from_millis(100)),
    )
    .await
    .expect("shutdown deadline");
    let _ = wait(&handle).await;
    assert!(supervisor.list().is_empty());
    gone(child, None).await;
}

#[test]
fn dropping_runtime_kills_pty_even_when_handle_survives_runtime() {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .enable_all()
        .build()
        .expect("runtime");
    let (handle, child) = runtime.block_on(async {
        let mut handle = spawn(spec("tree", "runtime")).await.expect("PTY spawn");
        let mut events = handle.events();
        let child = child_pid(&mut events).await;
        drop(events);
        (handle, child)
    });
    let pid = handle.pid();
    runtime.shutdown_timeout(Duration::from_secs(1));
    let start = std::time::Instant::now();
    while alive(pid, None) || alive(child, None) {
        assert!(start.elapsed() < PATIENCE, "runtime left PTY tree alive");
        std::thread::sleep(Duration::from_millis(20));
    }
    drop(handle);
}

#[tokio::test]
async fn argv_cwd_and_environment_are_exact_with_no_shell() {
    let directory = directory("cwd with spaces & symbols");
    let record = directory.join("invocation.json");
    let mut checked = spec("exit", "argv");
    checked.cwd = directory.clone();
    checked
        .args
        .extend(["a b", "quote\"value", "$(fake) & ;", "trailing\\"].map(Into::into));
    checked.env = EnvSpec::empty()
        .set("FAKE_AGENT_RECORD", record.as_os_str())
        .set("PTY_EXPLICIT", "kept");
    let mut handle = spawn(checked).await.expect("structured PTY spawn");
    let mut events = handle.events();
    assert!(matches!(
        next(&mut events).await,
        Some(ProcessEvent::Started { .. })
    ));
    let _ = collect(&mut events).await;
    assert!(wait(&handle).await.success());
    let text = fs::read_to_string(record).expect("record");
    let record: serde_json::Value =
        serde_json::from_str(text.lines().last().expect("record line")).expect("JSON");
    assert_eq!(
        record["argv"],
        serde_json::json!([
            "pty",
            "exit",
            "a b",
            "quote\"value",
            "$(fake) & ;",
            "trailing\\"
        ])
    );
    assert_eq!(
        Path::new(record["cwd"].as_str().expect("cwd path")),
        directory
    );
    assert_eq!(
        record["env_names"],
        serde_json::json!(["FAKE_AGENT_RECORD", "PTY_EXPLICIT"])
    );
}

#[tokio::test]
async fn continuous_bytes_without_newline_reset_idle_until_wall_timeout() {
    let mut busy = spec("flood", "byte activity");
    // El idle cuenta también el arranque: con la máquina cargada, el primer byte llegó a tardar 176 ms.
    // Con 1 s hay margen, y el muro deja tres plazos de idle seguidos con bytes.
    busy.limits.wall_timeout = Some(Duration::from_secs(3));
    busy.limits.idle_timeout = Some(Duration::from_secs(1));
    busy.limits.kill_grace = Duration::from_millis(50);
    let mut handle = spawn(busy).await.expect("busy PTY");
    let mut events = handle.events();
    assert!(matches!(
        next(&mut events).await,
        Some(ProcessEvent::Started { .. })
    ));
    let (bytes, exited) = collect(&mut events).await;
    assert!(!bytes.is_empty());
    assert_eq!(exited.reason, ExitReason::Timeout(TimeoutKind::Wall));
    assert_eq!(exited, wait(&handle).await);
}

#[tokio::test]
async fn resize_while_output_is_full_does_not_prevent_kill_and_cleanup() {
    let mut handle = spawn(spec("flood", "resize under backpressure"))
        .await
        .expect("flood PTY");
    let mut events = handle.events();
    assert!(matches!(
        next(&mut events).await,
        Some(ProcessEvent::Started { .. })
    ));
    sleep(Duration::from_secs(1)).await;
    let handle = std::sync::Arc::new(handle);
    let resizing = {
        let handle = handle.clone();
        tokio::spawn(async move { handle.resize_pty(90, 30).await })
    };
    sleep(Duration::from_millis(100)).await;
    handle.kill();
    assert_eq!(wait(&handle).await.reason, ExitReason::Killed);
    let result = timeout(PATIENCE, resizing)
        .await
        .expect("resize task stops")
        .expect("resize task does not panic");
    assert!(
        result.is_ok() || matches!(result, Err(ProcessError::PtyClosed | ProcessError::Pty(_)))
    );
    let _ = collect(&mut events).await;
}

#[tokio::test]
async fn stdin_writes_from_clones_are_ordered_and_close_rejects_later_writes() {
    let mut handle = spawn(spec("echo", "input ordering"))
        .await
        .expect("PTY spawn");
    let mut events = handle.events();
    marker(&mut events, b"<ready>").await;
    let stdin = handle.stdin().expect("stdin once");
    assert!(handle.stdin().is_none());
    stdin.write(entered("one")).await.expect("first");
    stdin.clone().write(entered("two")).await.expect("second");
    let bytes = marker(&mut events, b"<echo:two>").await;
    let first = bytes
        .windows(10)
        .position(|part| part == b"<echo:one>")
        .expect("first echo");
    let second = bytes
        .windows(10)
        .position(|part| part == b"<echo:two>")
        .expect("second echo");
    assert!(first < second);
    stdin.close().await;
    assert!(matches!(
        stdin.write("late").await,
        Err(ProcessError::StdinClosed)
    ));
    handle.kill();
    let _ = collect(&mut events).await;
}

#[cfg(windows)]
#[test]
fn pty_owner_host() {
    let Some(path) = std::env::var_os("AF_PTY_OWNER_RECORD") else {
        return;
    };
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("owner runtime");
    runtime.block_on(async {
        let mut handle = spawn(spec("tree", "owner")).await.expect("owner PTY");
        let mut events = handle.events();
        let child = child_pid(&mut events).await;
        let mut system = System::new_all();
        system.refresh_processes(ProcessesToUpdate::All, true);
        let owner = std::process::id();
        let mut members = vec![owner];
        loop {
            let mut additions = Vec::new();
            for (pid, process) in system.processes() {
                if !members.contains(&pid.as_u32())
                    && process
                        .parent()
                        .is_some_and(|parent| members.contains(&parent.as_u32()))
                {
                    additions.push(pid.as_u32());
                }
            }
            if additions.is_empty() {
                break;
            }
            members.extend(additions);
        }
        assert!(members.contains(&handle.pid()) && members.contains(&child));
        assert_no_visible_windows(&members);
        let record: Vec<_> = members
            .into_iter()
            .filter(|pid| *pid != owner)
            .map(|pid| {
                let start = system
                    .process(Pid::from_u32(pid))
                    .map(|process| process.start_time());
                (pid, start)
            })
            .collect();
        let path = PathBuf::from(path);
        let temporary = path.with_extension("tmp");
        fs::write(
            &temporary,
            serde_json::to_vec(&record).expect("identity JSON"),
        )
        .expect("owner handshake");
        fs::rename(temporary, path).expect("publish complete handshake");
        // Parent mata este dueño con TerminateProcess: sin destructores ni cierre ordenado.
        let _ = collect(&mut events).await;
        let _ = wait(&handle).await;
    });
}

#[cfg(windows)]
fn assert_no_visible_windows(pids: &[u32]) {
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, IsWindowVisible,
    };
    use windows::core::BOOL;
    struct Scan<'a> {
        pids: &'a [u32],
        visible: bool,
    }
    unsafe extern "system" fn visit(window: HWND, context: LPARAM) -> BOOL {
        // SAFETY: context apunta a Scan prestado durante EnumWindows síncrono.
        let scan = unsafe { &mut *(context.0 as *mut Scan<'_>) };
        let mut pid = 0;
        // SAFETY: HWND entregado por enumerador y salida de pid local válida.
        unsafe {
            GetWindowThreadProcessId(window, Some(&mut pid));
        }
        // SAFETY: HWND válido durante callback; solo consulta visibilidad.
        if scan.pids.contains(&pid) && unsafe { IsWindowVisible(window) }.as_bool() {
            scan.visible = true;
        }
        BOOL(1)
    }
    let mut scan = Scan {
        pids,
        visible: false,
    };
    // SAFETY: callback no retiene contexto, que vive hasta retornar EnumWindows.
    unsafe { EnumWindows(Some(visit), LPARAM((&mut scan as *mut Scan<'_>) as isize)) }
        .expect("enumerate windows");
    assert!(!scan.visible, "PTY tree opened visible console window");
}

#[cfg(windows)]
#[tokio::test]
async fn crashing_owner_kills_job_descendants_without_destructors_or_visible_windows() {
    use std::os::windows::process::CommandExt;
    let record = directory("crash owner").join("members.json");
    let _ = fs::remove_file(&record);
    struct Owner(std::process::Child);
    impl Drop for Owner {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut owner = Owner(
        Command::new(std::env::current_exe().expect("test executable"))
            .args(["--exact", "pty_owner_host", "--nocapture"])
            .env("AF_PTY_OWNER_RECORD", &record)
            .env("AF_PTY_FAKE_BINARY", fake_agent())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(0x08000000) // Host redirigido/oculto; hijo debe conectar a ConPTY.
            .spawn()
            .expect("owner process"),
    );
    timeout(PATIENCE, async {
        while !record.exists() {
            assert!(
                owner.0.try_wait().expect("owner status").is_none(),
                "owner failed before handshake"
            );
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("owner handshake deadline");
    let members: Vec<(u32, Option<u64>)> =
        serde_json::from_slice(&fs::read(record).expect("members file"))
            .expect("member identity JSON");
    owner.0.kill().expect("crash owner with TerminateProcess");
    owner.0.wait().expect("reap owner");
    for (pid, start) in members {
        gone(pid, start).await;
    }
}

#[cfg(windows)]
#[tokio::test]
async fn resolved_node_script_is_prepended_and_unresolved_shim_is_rejected() {
    let root = directory("resolved node script");
    // El resolver usa node.exe junto al shim; la sonda registra argv, no ejecuta JavaScript.
    fs::copy(fake_agent(), root.join("node.exe")).expect("test node executable");
    fs::create_dir_all(root.join("node_modules/tool")).expect("script directory");
    let script = root.join("node_modules/tool/cli.js");
    fs::write(&script, "// fake script").expect("script");
    let shim = root.join("tool.cmd");
    fs::write(
        &shim,
        "@echo off\r\n\"%~dp0node.exe\" \"%~dp0node_modules\\tool\\cli.js\" %*\r\n",
    )
    .expect("shim");
    let program = Executable::resolve(&shim).expect("resolve shim");
    assert_eq!(program.kind(), af_process::ExecutableKind::NodeScript);
    let record = root.join("node-argv.json");
    let mut checked = ProcessSpec::new(program, &root).arg("--version");
    checked.io = IoMode::Pty { cols: 80, rows: 24 };
    checked.env = EnvSpec::empty().set("FAKE_AGENT_RECORD", record.as_os_str());
    checked.limits.kill_grace = Duration::from_millis(100);
    let mut handle = spawn(checked).await.expect("NodeScript PTY");
    drop(handle.events());
    assert!(wait(&handle).await.success());
    let record: serde_json::Value = serde_json::from_str(
        fs::read_to_string(record)
            .expect("record")
            .lines()
            .last()
            .expect("line"),
    )
    .expect("JSON");
    assert_eq!(
        Path::new(record["argv"][0].as_str().expect("script path")),
        script
    );
    assert_eq!(record["argv"][1], "--version");
    let shim = root.join("unresolved.cmd");
    fs::write(&shim, "@echo unknown\r\n").expect("unresolved shim");
    let program = Executable::resolve(&shim).expect("resolve unsupported shim");
    assert_eq!(program.kind(), af_process::ExecutableKind::ShimOnly);
    let mut rejected = ProcessSpec::new(program, &root);
    rejected.io = IoMode::Pty { cols: 80, rows: 24 };
    assert!(matches!(spawn(rejected).await, Err(ProcessError::Pty(_))));
}

#[cfg(windows)]
#[test]
fn conpty_source_without_bundle_is_system() {
    // El binario de pruebas no vive junto a una carpeta `conpty`: sin paquete se usa el del sistema.
    assert_eq!(af_process::conpty_source(), "system");
}
