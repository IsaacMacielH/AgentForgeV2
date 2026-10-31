//! Un CLI de WSL con el supervisor real.
//!
//! Necesitan WSL con una distro, así que son `#[ignore]` (regla 6 del roadmap):
//! `cargo nextest run -p af-process --test wsl --run-ignored only`. La distro es la de
//! `AF_TEST_WSL_DISTRO` (por defecto, `Ubuntu`).
#![allow(clippy::unwrap_used)]

use std::time::Duration;

use af_process::{
    EnvSpec, Executable, ExitInfo, ProcessEvent, ProcessSpec, StdinMode, TargetOs, spawn,
};

fn distro() -> String {
    std::env::var("AF_TEST_WSL_DISTRO").unwrap_or_else(|_| "Ubuntu".into())
}

fn linux(program: &str) -> Executable {
    Executable::resolve_wsl(&distro(), program, None).expect("WSL instalado y distro válida")
}

fn spec(program: &str) -> ProcessSpec {
    let mut spec = ProcessSpec::new(linux(program), std::env::temp_dir());
    spec.env = EnvSpec::allowlist(TargetOs::current()).build();
    spec.limits.wall_timeout = Some(Duration::from_secs(60));
    spec
}

/// Lanza `spec` y devuelve las líneas de stdout y la salida.
async fn run(spec: ProcessSpec) -> (Vec<String>, ExitInfo) {
    let mut handle = spawn(spec).await.expect("spawn");
    let mut events = handle.events();
    let mut lines = Vec::new();
    while let Some(event) = events.recv().await {
        if let ProcessEvent::Stdout(line) = event {
            lines.push(line.to_string_lossy().into_owned());
        }
    }
    (lines, handle.wait().await)
}

#[tokio::test]
#[ignore = "necesita WSL con una distro"]
async fn arguments_arrive_as_values_with_no_shell_in_between() {
    let spec = spec("/usr/bin/printf").args([
        "[%s]\\n", "a b", "c\"d", "$HOME", "&& calc", "e\\f", "ñ ü", "",
    ]);
    let (lines, exit) = run(spec).await;
    assert!(exit.success(), "{exit:?}");
    assert_eq!(
        lines,
        [
            "[a b]",
            "[c\"d]",
            "[$HOME]",
            "[&& calc]",
            "[e\\f]",
            "[ñ ü]",
            "[]"
        ]
    );
}

#[tokio::test]
#[ignore = "necesita WSL con una distro"]
async fn the_windows_cwd_becomes_the_workspace_inside_the_distro() {
    let (lines, exit) = run(spec("/usr/bin/pwd")).await;
    assert!(exit.success(), "{exit:?}");
    // `C:\Users\…\Temp` se monta en `/mnt/c/Users/…/Temp`.
    assert!(lines[0].starts_with("/mnt/"), "{lines:?}");
    assert!(
        lines[0].ends_with("/Temp") || lines[0].ends_with("/tmp"),
        "{lines:?}"
    );
}

#[tokio::test]
#[ignore = "necesita WSL con una distro"]
async fn only_non_windows_variables_reach_linux_and_by_wslenv() {
    let mut spec = spec("/usr/bin/env");
    spec.env = spec.env.set("AF_TEST_VALUE", "x y").set("ANOTHER_ONE", "1");
    let (lines, exit) = run(spec).await;
    assert!(exit.success(), "{exit:?}");
    assert!(
        lines.iter().any(|line| line == "AF_TEST_VALUE=x y"),
        "{lines:?}"
    );
    assert!(
        lines.iter().any(|line| line == "ANOTHER_ONE=1"),
        "{lines:?}"
    );
    // Las de la base de Windows son de `wsl.exe`, no de Linux.
    for host in ["USERPROFILE=", "SystemRoot=", "APPDATA=", "LOCALAPPDATA="] {
        assert!(!lines.iter().any(|line| line.starts_with(host)), "{host}");
    }
}

#[tokio::test]
#[ignore = "necesita WSL con una distro"]
async fn the_prompt_travels_by_stdin() {
    let mut spec = spec("/usr/bin/cat");
    spec.stdin = StdinMode::Piped;
    let mut handle = spawn(spec).await.expect("spawn");
    let stdin = handle.stdin().expect("a piped stdin");
    stdin.write(b"hola desde Windows\n".to_vec()).await.unwrap();
    stdin.close().await;
    let mut events = handle.events();
    let mut lines = Vec::new();
    while let Some(event) = events.recv().await {
        if let ProcessEvent::Stdout(line) = event {
            lines.push(line.to_string_lossy().into_owned());
        }
    }
    assert_eq!(lines, ["hola desde Windows"]);
    assert!(handle.wait().await.success());
}

#[tokio::test]
#[ignore = "necesita WSL con una distro"]
async fn killing_the_handle_also_kills_the_linux_process() {
    const MARK: &str = "424242424";
    let mut handle = spawn(spec("/usr/bin/sleep").arg(MARK))
        .await
        .expect("spawn");
    let mut events = handle.events();
    assert!(matches!(
        events.recv().await,
        Some(ProcessEvent::Started { .. })
    ));
    // Dar tiempo a que `sleep` exista dentro de la distro.
    let alive = |expected: bool| async move {
        for _ in 0..20 {
            let pgrep = spec("/usr/bin/pgrep").args(["-f".to_owned(), format!("sleep {MARK}")]);
            let (_, exit) = run(pgrep).await;
            if exit.success() == expected {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        false
    };
    assert!(alive(true).await, "sleep no llegó a arrancar en la distro");
    handle.kill();
    handle.wait().await;
    assert!(
        alive(false).await,
        "el proceso de Linux sigue vivo tras matar wsl.exe"
    );
}
