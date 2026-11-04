//! Dónde guarda V2 sus datos. Lo usan el núcleo, la ventana y el navegador: un solo sitio.

use std::ffi::OsString;
use std::path::PathBuf;

/// La carpeta de datos de V2 dentro de `%LOCALAPPDATA%`. No es `AgentForge`: esa es la de V1, con un
/// `agentforge.db` del mismo nombre, y V1 debe seguir pudiéndose abrir para consultarlo (Q13).
pub const DATA_DIR_NAME: &str = "AgentForgeV2";

/// Dentro de la carpeta de datos, donde la ventana guarda las imágenes pegadas en el chat. No es una carpeta
/// que el usuario indicara: al adjuntarlas, no entra en la conversación (Q22 solo cubre las suyas).
pub const PASTED_DIR_NAME: &str = "pegados";

/// La carpeta de datos: `AF_DATA_DIR` si viene y no está vacía; si no, [`DATA_DIR_NAME`] dentro de
/// `LOCALAPPDATA`. Recibe los valores de las dos variables para no leer el entorno aquí.
///
/// # Errors
///
/// Si no viene `AF_DATA_DIR` y tampoco está definida `LOCALAPPDATA`.
pub fn data_dir(
    af_data_dir: Option<OsString>,
    local_app_data: Option<OsString>,
) -> Result<PathBuf, String> {
    if let Some(dir) = af_data_dir.filter(|dir| !dir.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    local_app_data
        .filter(|dir| !dir.is_empty())
        .map(|dir| PathBuf::from(dir).join(DATA_DIR_NAME))
        .ok_or_else(|| "no está definida LOCALAPPDATA".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_folder_is_not_the_one_of_v1() {
        let dir = data_dir(None, Some(r"C:\Users\u\AppData\Local".into())).expect("folder");
        assert_eq!(
            dir,
            PathBuf::from(r"C:\Users\u\AppData\Local").join("AgentForgeV2")
        );
        assert_ne!(
            dir.file_name().and_then(|name| name.to_str()),
            Some("AgentForge")
        );
    }

    #[test]
    fn af_data_dir_wins_unless_it_is_empty() {
        let local = Some(OsString::from(r"C:\L"));
        assert_eq!(
            data_dir(Some(r"D:\datos".into()), local.clone()),
            Ok(PathBuf::from(r"D:\datos"))
        );
        assert_eq!(
            data_dir(Some(OsString::new()), local),
            Ok(PathBuf::from(r"C:\L").join(DATA_DIR_NAME))
        );
    }

    #[test]
    fn without_local_app_data_it_says_so() {
        assert!(data_dir(None, None).is_err());
        assert!(data_dir(None, Some(OsString::new())).is_err());
    }
}
