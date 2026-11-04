//! Lo que la interfaz necesita de un archivo antes de adjuntarlo: su tipo, para avisar en cuanto se añade, y
//! los bytes de una imagen, para su miniatura. El núcleo vuelve a leerlo y comprobarlo todo al enviar.

use af_core::attachments::{self, AdjuntoError, TipoAdjunto};
use serde::Serialize;

/// Un archivo que se puede adjuntar.
#[derive(Debug, Serialize)]
pub struct Adjuntable {
    ruta: String,
    nombre: String,
    tipo: TipoAdjunto,
}

fn read_checked(ruta: &str) -> Result<Vec<u8>, AdjuntoError> {
    let nombre = attachments::nombre(ruta);
    let metadata = std::fs::metadata(ruta).map_err(|_| AdjuntoError::Ilegible(nombre.clone()))?;
    if metadata.is_dir() {
        return Err(AdjuntoError::Carpeta(nombre));
    }
    if metadata.len() > attachments::MAX_BYTES {
        return Err(AdjuntoError::Grande(nombre));
    }
    std::fs::read(ruta).map_err(|_| AdjuntoError::Ilegible(nombre))
}

/// Archivos elegidos en el diálogo. En las pruebas, `AF_E2E_FILES` (rutas separadas por `|`) lo sustituye,
/// porque Playwright no puede pulsar un diálogo nativo.
#[tauri::command]
pub async fn pick_files(window: tauri::Window) -> Vec<String> {
    #[cfg(feature = "e2e")]
    if let Ok(files) = std::env::var("AF_E2E_FILES") {
        return files.split('|').map(str::to_owned).collect();
    }
    rfd::AsyncFileDialog::new()
        .set_title("Añadir archivos a este mensaje")
        .set_parent(&window)
        .pick_files()
        .await
        .unwrap_or_default()
        .iter()
        .map(|file| file.path().to_string_lossy().into_owned())
        .collect()
}

/// El tipo de un archivo, o por qué no se puede adjuntar.
#[tauri::command]
pub async fn attachment_inspect(path: String) -> Result<Adjuntable, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let datos = read_checked(&path)?;
        let adjunto = attachments::contenido(&path, datos)?;
        Ok(Adjuntable {
            nombre: adjunto.nombre,
            tipo: adjunto.tipo,
            ruta: path,
        })
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error: AdjuntoError| error.to_string())
}

/// Los bytes de una imagen, para verla. Solo imágenes.
#[tauri::command]
pub async fn attachment_image(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let datos = read_checked(&path).map_err(|error| error.to_string())?;
        if attachments::mime_imagen(&datos).is_none() {
            return Err(format!("{} no es una imagen.", attachments::nombre(&path)));
        }
        Ok(tauri::ipc::Response::new(datos))
    })
    .await
    .map_err(|error| error.to_string())?
}
