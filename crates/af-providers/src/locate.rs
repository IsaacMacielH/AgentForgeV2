//! Dónde está una CLI: la variable del manifiesto, las rutas que declara y el `PATH`.
//!
//! Claude tiene su propio camino, porque además mira dentro de WSL.

use std::env;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use af_process::Executable;
use thiserror::Error;

use crate::claude;
use crate::manifest::{Familia, Manifest};

/// La CLI no está disponible.
#[derive(Debug, Error)]
pub enum LocateError {
    /// Su variable no apunta a un ejecutable.
    #[error("{0} no es un ejecutable válido: {1}")]
    Override(String, String),
    /// No se encontró en ningún sitio.
    #[error("No se encontró {0}. {1}")]
    NotFound(String, String),
}

/// Localiza la CLI de un manifiesto.
///
/// # Errors
///
/// [`LocateError`] si no se encuentra.
pub async fn locate(manifest: &Manifest) -> Result<Executable, LocateError> {
    if manifest.familia == Familia::ClaudeStreamJson {
        return claude::locate().await.map_err(|error| match error {
            claude::LocateError::Override(message) => {
                LocateError::Override("AF_CLAUDE".to_owned(), message)
            }
            claude::LocateError::NotFound => not_found(manifest),
        });
    }
    if let Some(name) = &manifest.localizar.env
        && let Some(path) = env::var_os(name).filter(|path| !path.is_empty())
    {
        return Executable::resolve(Path::new(&path))
            .map_err(|error| LocateError::Override(name.clone(), error.to_string()));
    }
    candidates(
        manifest,
        env::var_os("PATH").as_deref(),
        env::var_os("LOCALAPPDATA").as_deref(),
        env::var_os("APPDATA").as_deref(),
    )
    .into_iter()
    .filter(|path| path.is_file())
    .find_map(|path| Executable::resolve(&path).ok())
    .ok_or_else(|| not_found(manifest))
}

fn not_found(manifest: &Manifest) -> LocateError {
    LocateError::NotFound(
        manifest.nombre.clone(),
        manifest.instalar.clone().unwrap_or_default(),
    )
}

/// Por orden: las rutas que declara el manifiesto y, después, sus nombres en el `PATH`.
fn candidates(
    manifest: &Manifest,
    path: Option<&OsStr>,
    local_app_data: Option<&OsStr>,
    app_data: Option<&OsStr>,
) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut under = |base: Option<&OsStr>, relatives: &[String]| {
        if let Some(base) = base {
            found.extend(
                relatives
                    .iter()
                    .map(|relative| Path::new(base).join(relative)),
            );
        }
    };
    under(local_app_data, &manifest.localizar.local_app_data);
    under(app_data, &manifest.localizar.app_data);
    if let Some(path) = path {
        for dir in env::split_paths(path) {
            found.extend(
                manifest
                    .localizar
                    .programas
                    .iter()
                    .map(|name| dir.join(name)),
            );
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest() -> Manifest {
        Manifest::parse(
            r##"
            id = "prueba"
            nombre = "Prueba"
            letra = "P"
            color = "#123456"
            familia = "acp"
            tarjetas = true
            [localizar]
            programas = ["prueba.exe", "prueba.cmd"]
            local_app_data = ['prueba\bin\prueba.exe']
            [[modos]]
            modo = "preguntar"
            cobertura = "ask"
            descripcion = "Pregunta."
            barrera = true
            "##,
        )
        .unwrap()
    }

    #[test]
    fn the_declared_paths_go_before_the_path() {
        let list = candidates(
            &manifest(),
            Some(OsStr::new(r"C:\uno")),
            Some(OsStr::new(r"C:\local")),
            None,
        );
        assert_eq!(
            list,
            [
                Path::new(r"C:\local").join(r"prueba\bin\prueba.exe"),
                Path::new(r"C:\uno").join("prueba.exe"),
                Path::new(r"C:\uno").join("prueba.cmd"),
            ]
        );
    }

    #[tokio::test]
    async fn a_missing_cli_says_how_to_install_it() {
        let mut manifest = manifest();
        manifest.localizar = crate::manifest::Localizar::default();
        manifest.instalar = Some("Instálala así.".to_owned());
        let error = locate(&manifest).await.unwrap_err().to_string();
        assert_eq!(error, "No se encontró Prueba. Instálala así.");
    }
}
