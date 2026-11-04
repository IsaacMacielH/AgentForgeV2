//! Dónde está Claude Code: `AF_CLAUDE`; después, lo que eligió el usuario (H10-10). En «Automático»,
//! primero WSL y después el `PATH` de Windows.

use std::env;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use af_core::model::DondeEjecutar;
use af_process::Executable;
use thiserror::Error;

use crate::wsl;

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
    /// No está donde eligió el usuario.
    #[error(
        "No se encontró Claude Code en {0}. Instálalo allí, o elige otro sitio en Ajustes, en Proveedores."
    )]
    NotThere(String),
}

/// Localiza Claude Code donde se eligió.
///
/// # Errors
///
/// [`LocateError`] si no se encuentra.
pub async fn locate(donde: &DondeEjecutar) -> Result<Executable, LocateError> {
    if let Some(path) = env::var_os("AF_CLAUDE").filter(|path| !path.is_empty()) {
        return Executable::resolve(Path::new(&path))
            .map_err(|error| LocateError::Override(error.to_string()));
    }
    match donde {
        DondeEjecutar::Automatico => {
            for distro in wsl::distros().await {
                if let Some(found) = wsl::locate_in(&distro, "claude").await {
                    return Ok(found);
                }
            }
            locate_windows(env::var_os("PATH").as_deref()).ok_or(LocateError::NotFound)
        }
        DondeEjecutar::Windows => locate_windows(env::var_os("PATH").as_deref())
            .ok_or_else(|| LocateError::NotThere("Windows".to_owned())),
        DondeEjecutar::Wsl { distro } => wsl::locate_in(distro, "claude")
            .await
            .ok_or_else(|| LocateError::NotThere(format!("WSL ({distro})"))),
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_without_claude_finds_nothing() {
        let dir = std::env::temp_dir();
        assert!(locate_windows(Some(dir.as_os_str())).is_none());
        assert!(locate_windows(None).is_none());
    }
}
