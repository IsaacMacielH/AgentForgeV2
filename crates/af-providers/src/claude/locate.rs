//! Dónde está Claude Code: `AF_CLAUDE`, después WSL y después el `PATH` de Windows.
//!
//! Un shell de login interactivo resuelve el binario en cada distro, porque `~/.local/bin` y `nvm` se
//! añaden al `PATH` en `.profile` y `.bashrc`. Una ruta `/mnt/` es la CLI de Windows vista desde
//! Linux, sin sesión propia en la distro, y se descarta.

use std::env;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::time::Duration;

use af_process::argval::{Charset, safe_value};
use af_process::{EnvSpec, Executable, ProcessEvent, ProcessSpec, TargetOs, spawn, wsl_exe};
use thiserror::Error;

const MARKER: &str = "__af_located__";
const LOCATE_TIMEOUT: Duration = Duration::from_secs(30);
const SCRIPT: &str = "p=$(command -v claude) || exit 3; case $p in /*) ;; *) exit 4;; esac; \
     printf '%s\\n%s\\n%s\\n%s\\n' __af_located__ \"$p\" \"$PATH\" \"$(wslpath -u 'C:' 2>/dev/null)\"";

/// Claude Code no está disponible.
#[derive(Debug, Error)]
pub enum LocateError {
    /// `AF_CLAUDE` no apunta a un ejecutable.
    #[error("AF_CLAUDE no es un ejecutable válido: {0}")]
    Override(String),
    /// No se encontró en ningún sitio.
    #[error(
        "No se encontró Claude Code. Instálalo en Windows o en WSL y comprueba que `claude --version` funciona."
    )]
    NotFound,
}

/// Localiza Claude Code.
///
/// # Errors
///
/// [`LocateError`] si no se encuentra.
pub async fn locate() -> Result<Executable, LocateError> {
    if let Some(path) = env::var_os("AF_CLAUDE").filter(|path| !path.is_empty()) {
        return Executable::resolve(Path::new(&path))
            .map_err(|error| LocateError::Override(error.to_string()));
    }
    if let Some(found) = locate_wsl().await {
        return Ok(found);
    }
    locate_windows(env::var_os("PATH").as_deref()).ok_or(LocateError::NotFound)
}

async fn locate_wsl() -> Option<Executable> {
    let wsl = Executable::resolve(&wsl_exe()?).ok()?;
    let listing = run(&wsl, ["-l", "-q"]).await?;
    for distro in parse_distros(&listing) {
        let args = ["-d", distro.as_str(), "--exec", "bash", "-lic", SCRIPT];
        let Some(output) = run(&wsl, args).await else {
            continue;
        };
        let Some(found) = parse_located(&output) else {
            continue;
        };
        if let Ok(executable) =
            Executable::resolve_wsl(&distro, &found.program, Some(&found.path_env))
        {
            return Some(executable.with_wsl_mount(&found.c_drive));
        }
    }
    None
}

fn locate_windows(path: Option<&OsStr>) -> Option<Executable> {
    let dirs: Vec<PathBuf> = env::split_paths(path?).collect();
    for dir in dirs {
        for name in ["claude.exe", "claude.cmd"] {
            let candidate = dir.join(name);
            if candidate.is_file()
                && let Ok(executable) = Executable::resolve(&candidate)
            {
                return Some(executable);
            }
        }
    }
    None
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
    spec.limits.wall_timeout = Some(LOCATE_TIMEOUT);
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

/// Lo que imprimió [`SCRIPT`]. Lo anterior a la marca es ruido del shell.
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
    fn a_path_without_claude_finds_nothing() {
        let dir = std::env::temp_dir();
        assert!(locate_windows(Some(dir.as_os_str())).is_none());
        assert!(locate_windows(None).is_none());
    }
}
