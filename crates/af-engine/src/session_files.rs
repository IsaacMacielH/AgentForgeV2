//! Las sesiones de Claude viven en `~/.claude/projects` de cada sitio. Al cambiar entre Windows y WSL, la
//! transcripción no está en el otro lado y `--resume` falla con «No conversation found». Antes de
//! reanudarla, se copia al sitio actual la transcripción más reciente, venga de donde venga.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use af_process::wsl::{WslTarget, wsl_exe};
use af_process::{EnvSpec, Executable, ProcessEvent, ProcessSpec, StdinMode, TargetOs, spawn};

/// Claude nombra la carpeta de un proyecto cambiando todo lo que no sea alfanumérico por `-`.
fn project_folder(cwd: &str) -> String {
    cwd.chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
        .collect()
}

/// Lo que Claude acepta como id de sesión: el UUID de siempre, sin rutas ni opciones.
fn valid_session(session: &str) -> bool {
    !session.is_empty()
        && !session.starts_with('-')
        && session.len() <= 128
        && session
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
}

/// Dónde corre la CLI, como clave: `windows` o `wsl:<distro>`.
pub(crate) fn place_key(executable: &Executable) -> String {
    executable.wsl().map_or_else(
        || "windows".to_owned(),
        |target| format!("wsl:{}", target.distro()),
    )
}

/// La carpeta de proyectos de Claude en Windows.
fn windows_projects() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").filter(|home| !home.is_empty())?;
    Some(Path::new(&home).join(".claude").join("projects"))
}

/// La transcripción más reciente de esa sesión, en cualquier proyecto de esa carpeta.
fn newest_session(projects: &Path, session: &str) -> Option<PathBuf> {
    let file = format!("{session}.jsonl");
    let mut newest: Option<(SystemTime, PathBuf)> = None;
    for entry in std::fs::read_dir(projects).ok()?.flatten() {
        let path = entry.path().join(&file);
        let Ok(metadata) = std::fs::metadata(&path) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        if newest.as_ref().is_none_or(|(at, _)| modified > *at) {
            newest = Some((modified, path));
        }
    }
    newest.map(|(_, path)| path)
}

/// Copia a `$HOME` la transcripción de Windows `$3`, o la que ya haya en esa distro, si es más nueva.
const TO_WSL: &str = r#"dest="$HOME/.claude/projects/$1/$2.jsonl"
win="$3"
[ -z "$win" ] || win=$(wslpath -u "$win" 2>/dev/null || true)
native=$(ls -t "$HOME"/.claude/projects/*/"$2".jsonl 2>/dev/null | head -n 1 || true)
found=
for src in "$native" "$win"; do
  [ -n "$src" ] && [ -f "$src" ] || continue
  found=1
  if [ ! -e "$dest" ] || [ "$src" -nt "$dest" ]; then
    mkdir -p "$HOME/.claude/projects/$1" || exit 1
    cp -p "$src" "$dest" || exit 1
  fi
done
[ -z "$found" ] || echo __af_found__
"#;

/// Copia a `$2` (una ruta de Windows) la transcripción más nueva de esa distro.
const TO_WINDOWS: &str = r#"src=$(ls -t "$HOME"/.claude/projects/*/"$1".jsonl 2>/dev/null | head -n 1 || true)
[ -n "$src" ] || exit 0
dest=$(wslpath -u "$2" 2>/dev/null) || exit 1
if [ -e "$dest" ] && [ "$dest" -nt "$src" ]; then echo __af_found__; exit 0; fi
mkdir -p "$(dirname "$dest")" || exit 1
cp -p "$src" "$dest" || exit 1
echo __af_found__
"#;

/// Ejecuta un guion dentro de una distro. Los valores van por argv, no dentro del guion.
///
/// Devuelve si encontró una transcripción que llevar.
async fn run_wsl(distro: &str, script: &str, args: &[&str]) -> Result<bool, String> {
    let exe = wsl_exe()
        .and_then(|path| Executable::resolve(&path).ok())
        .ok_or_else(|| "no se encontró wsl.exe".to_owned())?;
    let mut argv: Vec<OsString> = ["-d", distro, "--exec", "bash", "-c", script, "_"]
        .into_iter()
        .map(OsString::from)
        .collect();
    argv.extend(args.iter().map(OsString::from));
    let mut spec = ProcessSpec::new(exe, std::env::temp_dir()).args(argv);
    spec.env = EnvSpec::allowlist(TargetOs::current()).build();
    spec.stdin = StdinMode::Null;
    // Una distro atascada no puede dejar el turno esperando para siempre.
    spec.limits.wall_timeout = Some(Duration::from_secs(15));
    spec.limits.kill_grace = Duration::from_millis(200);
    let mut handle = spawn(spec).await.map_err(|error| error.to_string())?;
    let mut events = handle.events();
    let mut stdout = String::new();
    let mut stderr = String::new();
    while let Some(event) = events.recv().await {
        match event {
            ProcessEvent::Exited(exit) => {
                return if exit.success() {
                    Ok(stdout.contains("__af_found__"))
                } else {
                    Err(format!("wsl.exe terminó sin éxito: {}", stderr.trim()))
                };
            }
            ProcessEvent::Stdout(line) => {
                stdout.push_str(&line.to_string_lossy());
                stdout.push('\n');
            }
            ProcessEvent::Stderr(line) => {
                stderr.push_str(&line.to_string_lossy());
                stderr.push('\n');
            }
            _ => {}
        }
    }
    Err("wsl.exe no terminó".to_owned())
}

/// La copia de Windows de la sesión de Claude: primero la ruta del proyecto de esa carpeta
/// visible, y si no está ahí, la más reciente con ese nombre en cualquier proyecto.
pub(crate) fn claude_windows_session_path(visible_cwd: &str, session: &str) -> Option<PathBuf> {
    if !valid_session(session) {
        return None;
    }
    let projects = windows_projects()?;
    let by_folder = projects
        .join(project_folder(visible_cwd))
        .join(format!("{session}.jsonl"));
    if by_folder.is_file() {
        return Some(by_folder);
    }
    newest_session(&projects, session)
}

/// Trae a Windows la copia de la sesión de Claude que vive en una distro (PP-08): tras cerrar una
/// TUI de WSL, lo añadido está allí y el desplazamiento se anota y se lee sobre la copia de aquí.
pub(crate) async fn bring_claude_session_to_windows(
    distro: &str,
    visible_cwd: &str,
    session: &str,
) -> bool {
    if !valid_session(session) {
        return false;
    }
    let Some(dest) = claude_windows_session_path(visible_cwd, session).or_else(|| {
        windows_projects().map(|projects| {
            projects
                .join(project_folder(visible_cwd))
                .join(format!("{session}.jsonl"))
        })
    }) else {
        return false;
    };
    let dest = dest.to_string_lossy().into_owned();
    match run_wsl(distro, TO_WINDOWS, &[session, &dest]).await {
        Ok(found) => found,
        Err(error) => {
            tracing::warn!(%error, %distro, "no se pudo traer la sesión de Claude desde WSL para sincronizar la TUI");
            false
        }
    }
}

/// Deja la sesión de Claude en el sitio donde va a correr la CLI: Windows o una distro de WSL.
///
/// Nunca falla el turno: si no se puede, se registra y la CLI dirá lo que sepa. Devuelve si conviene
/// darlo por hecho: un fallo se reintenta en el turno siguiente.
pub(crate) async fn sync_claude_session(
    executable: &Executable,
    visible_cwd: &str,
    session: &str,
    distros: &[String],
) -> bool {
    if !valid_session(session) {
        tracing::warn!(%session, "id de sesión de Claude no válido; no se sincroniza");
        return true;
    }
    let folder = project_folder(visible_cwd);
    if folder.len() > 200 {
        tracing::warn!("la ruta es demasiado larga para la carpeta de sesiones de Claude");
        return true;
    }
    if let Some(distro) = executable.wsl() {
        let source = windows_projects()
            .and_then(|projects| newest_session(&projects, session))
            .map_or_else(String::new, |path| path.to_string_lossy().into_owned());
        return match run_wsl(distro.distro(), TO_WSL, &[&folder, session, &source]).await {
            Ok(_) => true,
            Err(error) => {
                tracing::warn!(
                    %error,
                    distro = distro.distro(),
                    "no se pudo llevar la sesión de Claude a WSL"
                );
                false
            }
        };
    }
    let Some(dest) =
        windows_projects().map(|projects| projects.join(&folder).join(format!("{session}.jsonl")))
    else {
        return true;
    };
    let dest = dest.to_string_lossy().into_owned();
    let mut found = false;
    let mut failed = false;
    for distro in distros {
        // Solo valida el nombre; la ruta la traduce `wslpath` dentro de la distro.
        if WslTarget::new(distro, "/bin/bash", None).is_err() {
            continue;
        }
        match run_wsl(distro, TO_WINDOWS, &[session, &dest]).await {
            Ok(any) => found |= any,
            Err(error) => {
                tracing::warn!(%error, %distro, "no se pudo traer la sesión de Claude desde WSL");
                failed = true;
            }
        }
    }
    // Si alguna distro la tenía, ya está. Si ninguna falló, no había nada que traer.
    found || !failed
}

#[cfg(test)]
mod tests {
    use std::fs::{self, File};
    use std::io::Write as _;
    use std::time::{Duration, UNIX_EPOCH};

    use super::*;

    #[test]
    fn claude_folders_are_the_path_without_punctuation() {
        assert_eq!(
            project_folder(r"D:\Documentos\Proyectos\AgentForgeV2"),
            "D--Documentos-Proyectos-AgentForgeV2"
        );
        assert_eq!(
            project_folder("/mnt/d/Documentos/Proyectos/AgentForgeV2"),
            "-mnt-d-Documentos-Proyectos-AgentForgeV2"
        );
        assert_eq!(
            project_folder("/home/ana/mi repo.v2"),
            "-home-ana-mi-repo-v2"
        );
    }

    #[test]
    fn only_a_plain_session_id_is_accepted() {
        assert!(valid_session("c394623c-49a2-4046-a48a-4b6449189a72"));
        for bad in ["", "../x", "a/b", "a b", "a\nb", "--resume"] {
            assert!(!valid_session(bad), "{bad:?}");
        }
    }

    #[test]
    fn the_newest_copy_of_the_session_wins() {
        let root = tempfile::tempdir().expect("temp");
        let old = root.path().join("viejo");
        let new = root.path().join("nuevo");
        fs::create_dir_all(&old).expect("old");
        fs::create_dir_all(&new).expect("new");
        let name = "c394623c-49a2-4046-a48a-4b6449189a72.jsonl";
        for (dir, at) in [(&old, 1_000), (&new, 2_000)] {
            let path = dir.join(name);
            let mut file = File::create(&path).expect("file");
            file.write_all(b"{}").expect("write");
            file.set_modified(UNIX_EPOCH + Duration::from_secs(at))
                .expect("mtime");
        }
        assert_eq!(
            newest_session(root.path(), "c394623c-49a2-4046-a48a-4b6449189a72"),
            Some(new.join(name))
        );
        assert_eq!(newest_session(root.path(), "otra"), None);
    }
}
