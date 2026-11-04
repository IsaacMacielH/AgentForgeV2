//! Las CLIs dentro de WSL: qué distros hay y dónde está un comando en una de ellas.
//!
//! Un shell de login interactivo resuelve el binario en cada distro, porque `~/.local/bin` y `nvm` se
//! añaden al `PATH` en `.profile` y `.bashrc`. Una ruta `/mnt/` es la CLI de Windows vista desde
//! Linux, sin sesión propia en la distro, y se descarta.

use std::env;
use std::ffi::OsString;
use std::time::Duration;

use af_process::argval::{Charset, safe_value};
use af_process::{EnvSpec, Executable, ProcessEvent, ProcessSpec, TargetOs, spawn, wsl_exe};

const MARKER: &str = "__af_located__";
const TIMEOUT: Duration = Duration::from_secs(30);

/// Las distros instaladas, sin las de Docker. Sin WSL, ninguna.
pub async fn distros() -> Vec<String> {
    let Some(wsl) = wsl_exe().and_then(|path| Executable::resolve(&path).ok()) else {
        return Vec::new();
    };
    run(&wsl, ["-l", "-q"])
        .await
        .map(|listing| parse_distros(&listing))
        .unwrap_or_default()
}

/// Dónde está `command` en `distro`, o `None` si no está, si es la CLI de Windows vista desde Linux o
/// si el nombre no es seguro.
pub async fn locate_in(distro: &str, command: &str) -> Option<Executable> {
    safe_value(distro, Charset::Id).ok()?;
    safe_value(command, Charset::Id).ok()?;
    let wsl = Executable::resolve(&wsl_exe()?).ok()?;
    let script = script(command);
    let output = run(
        &wsl,
        ["-d", distro, "--exec", "bash", "-lic", script.as_str()],
    )
    .await?;
    let found = parse_located(&output)?;
    Executable::resolve_wsl(distro, &found.program, Some(&found.path_env))
        .ok()
        .map(|executable| executable.with_wsl_mount(&found.c_drive))
}

/// Lo que se ejecuta en la distro: la ruta del comando, el `PATH` y dónde monta `C:`.
fn script(command: &str) -> String {
    format!(
        "p=$(command -v {command}) || exit 3; case $p in /*) ;; *) exit 4;; esac; \
         printf '%s\\n%s\\n%s\\n%s\\n' {MARKER} \"$p\" \"$PATH\" \"$(wslpath -u 'C:' 2>/dev/null)\""
    )
}

/// Ejecuta `wsl.exe` y devuelve su stdout, o `None` si falla o tarda demasiado.
async fn run<I, A>(wsl: &Executable, args: I) -> Option<Vec<u8>>
where
    I: IntoIterator<Item = A>,
    A: Into<OsString>,
{
    let mut spec = ProcessSpec::new(wsl.clone(), env::temp_dir()).args(args);
    spec.env = EnvSpec::allowlist(TargetOs::current())
        .build()
        .set("WSL_UTF8", "1");
    spec.limits.wall_timeout = Some(TIMEOUT);
    spec.limits.kill_grace = Duration::from_millis(100);
    spec.limits.max_line_bytes = 1024 * 1024;
    let mut handle = spawn(spec).await.ok()?;
    let mut events = handle.events();
    let mut stdout = Vec::new();
    let mut ok = false;
    while let Some(event) = events.recv().await {
        match event {
            ProcessEvent::Stdout(line) => {
                stdout.extend_from_slice(line.as_bytes());
                stdout.push(b'\n');
            }
            ProcessEvent::Exited(exit) => ok = exit.success(),
            _ => {}
        }
    }
    ok.then_some(stdout)
}

/// La salida de `wsl.exe`, sin NUL (UTF-16 con nombres ASCII) ni BOM.
fn clean(bytes: &[u8]) -> String {
    let bytes: Vec<u8> = bytes.iter().copied().filter(|byte| *byte != 0).collect();
    String::from_utf8_lossy(&bytes)
        .chars()
        .filter(|ch| !matches!(ch, '\u{feff}' | '\u{fffd}'))
        .collect()
}

fn parse_distros(listing: &[u8]) -> Vec<String> {
    let mut distros: Vec<String> = Vec::new();
    for line in clean(listing).lines() {
        let name = line.trim();
        if !name.is_empty()
            && !name.starts_with("docker-desktop")
            && safe_value(name, Charset::Id).is_ok()
            && !distros.iter().any(|known| known == name)
        {
            distros.push(name.to_owned());
        }
    }
    distros
}

#[derive(Debug, PartialEq, Eq)]
struct Found {
    program: String,
    path_env: String,
    c_drive: String,
}

/// Lo que imprimió [`script`]. Lo anterior a la marca es ruido del shell.
fn parse_located(output: &[u8]) -> Option<Found> {
    let text = clean(output);
    let mut lines = text.lines().map(|line| line.trim_end_matches('\r'));
    lines.find(|line| *line == MARKER)?;
    let program = lines.next()?.to_owned();
    let path_env = lines.next()?.to_owned();
    let c_drive = lines.next().unwrap_or("/mnt/c").to_owned();
    let usable = program.starts_with('/') && !program.starts_with("/mnt/");
    usable.then_some(Found {
        program,
        path_env,
        c_drive,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(text: &str) -> Vec<u8> {
        let mut bytes = vec![0xff, 0xfe];
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        bytes
    }

    #[test]
    fn distros_come_in_utf16_without_docker_or_repeats() {
        let listing =
            utf16("Ubuntu\r\ndocker-desktop\r\ndocker-desktop-data\r\nUbuntu\r\nmal nombre\r\n");
        assert_eq!(parse_distros(&listing), ["Ubuntu"]);
    }

    #[test]
    fn shell_noise_before_the_marker_is_skipped() {
        let output = b"bash: no job control\n__af_located__\n/home/a/.local/bin/claude\n/usr/bin:/bin\n/mnt/c\n";
        assert_eq!(
            parse_located(output),
            Some(Found {
                program: "/home/a/.local/bin/claude".into(),
                path_env: "/usr/bin:/bin".into(),
                c_drive: "/mnt/c".into(),
            })
        );
    }

    #[test]
    fn the_windows_cli_seen_from_linux_is_discarded() {
        let output = b"__af_located__\n/mnt/c/npm/claude\n/usr/bin\n/mnt/c\n";
        assert_eq!(parse_located(output), None);
        assert_eq!(parse_located(b"sin marca\n"), None);
    }

    #[test]
    fn the_script_looks_for_that_command() {
        assert!(script("codex").starts_with("p=$(command -v codex) ||"));
    }

    #[tokio::test]
    async fn an_unsafe_name_is_not_run() {
        assert!(locate_in("Ubuntu", "codex; rm -rf ~").await.is_none());
        assert!(locate_in("mal nombre", "codex").await.is_none());
    }
}
