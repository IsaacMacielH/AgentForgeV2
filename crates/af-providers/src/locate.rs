//! Dónde está una CLI: la variable del manifiesto y, después, donde eligió el usuario (H10-10). En
//! Windows, las rutas que declara el manifiesto y el `PATH`; en WSL, su comando en esa distro.
//!
//! Claude tiene su propio camino, porque en «Automático» mira primero dentro de WSL.

use std::env;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use af_core::model::DondeEjecutar;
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
    /// No está donde eligió el usuario.
    #[error(
        "No se encontró {0} en {1}. Instálalo allí, o elige otro sitio en Ajustes, en Proveedores."
    )]
    NotThere(String, String),
    /// No se puede ejecutar en WSL.
    #[error("{0} solo se puede ejecutar en Windows. Elige Windows en Ajustes, en Proveedores.")]
    NoWsl(String),
}

/// Dónde se ejecuta, para mostrarlo: «Windows» o «WSL · Ubuntu».
#[must_use]
pub fn place_of(executable: &Executable) -> String {
    executable.wsl().map_or_else(
        || "Windows".to_owned(),
        |target| format!("WSL · {}", target.distro()),
    )
}

/// Localiza la CLI de un manifiesto donde se eligió.
///
/// # Errors
///
/// [`LocateError`] si no se encuentra.
pub async fn locate(manifest: &Manifest, donde: &DondeEjecutar) -> Result<Executable, LocateError> {
    if manifest.familia == Familia::ClaudeStreamJson {
        return claude::locate(donde).await.map_err(|error| match error {
            claude::LocateError::Override(message) => {
                LocateError::Override("AF_CLAUDE".to_owned(), message)
            }
            claude::LocateError::NotFound => not_found(manifest),
            claude::LocateError::NotThere(place) => {
                LocateError::NotThere(manifest.nombre.clone(), place)
            }
        });
    }
    if let Some(name) = &manifest.localizar.env
        && let Some(path) = env::var_os(name).filter(|path| !path.is_empty())
    {
        return Executable::resolve(Path::new(&path))
            .map_err(|error| LocateError::Override(name.clone(), error.to_string()));
    }
    if let DondeEjecutar::Wsl { distro } = donde {
        let Some(command) = &manifest.localizar.wsl else {
            return Err(LocateError::NoWsl(manifest.nombre.clone()));
        };
        return crate::wsl::locate_in(distro, command).await.ok_or_else(|| {
            LocateError::NotThere(manifest.nombre.clone(), format!("WSL ({distro})"))
        });
    }
    let beside = env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    candidates(
        manifest,
        beside.as_deref(),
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

/// Por orden: lo que viaja con AgentForge (junto al núcleo), las rutas que declara el manifiesto y,
/// después, sus nombres en el `PATH`.
fn candidates(
    manifest: &Manifest,
    beside: Option<&Path>,
    path: Option<&OsStr>,
    local_app_data: Option<&OsStr>,
    app_data: Option<&OsStr>,
) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = beside
        .map(|dir| {
            manifest
                .localizar
                .junto
                .iter()
                .map(|name| dir.join(name))
                .collect()
        })
        .unwrap_or_default();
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
            None,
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

    #[test]
    fn what_travels_with_agentforge_goes_first() {
        let mut manifest = manifest();
        manifest.localizar.junto = vec!["af-agent.exe".to_owned()];
        let list = candidates(
            &manifest,
            Some(Path::new(r"C:\app")),
            Some(OsStr::new(r"C:\uno")),
            None,
            None,
        );
        assert_eq!(list[0], Path::new(r"C:\app").join("af-agent.exe"));
        assert_eq!(list.len(), 3);
    }

    #[tokio::test]
    async fn a_missing_cli_says_how_to_install_it() {
        let mut manifest = manifest();
        manifest.localizar = crate::manifest::Localizar::default();
        manifest.instalar = Some("Instálala así.".to_owned());
        let error = locate(&manifest, &DondeEjecutar::Windows)
            .await
            .unwrap_err()
            .to_string();
        assert_eq!(error, "No se encontró Prueba. Instálala así.");
    }

    #[tokio::test]
    async fn a_cli_without_a_linux_command_cannot_run_in_wsl() {
        let wsl = DondeEjecutar::Wsl {
            distro: "Ubuntu".to_owned(),
        };
        let error = locate(&manifest(), &wsl).await.unwrap_err().to_string();
        assert_eq!(
            error,
            "Prueba solo se puede ejecutar en Windows. Elige Windows en Ajustes, en Proveedores."
        );
    }
}
