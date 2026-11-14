//! Lo que la interfaz necesita de un archivo antes de adjuntarlo: su tipo, para avisar en cuanto se añade, y
//! los bytes de una imagen, para su miniatura. También guarda las imágenes pegadas, que no tienen archivo.
//! El núcleo vuelve a leerlo y comprobarlo todo al enviar.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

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

/// Las imágenes pegadas duran un día: el núcleo las lee al enviar y el historial solo guarda su nombre.
const PASTED_LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);

fn extension(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "png",
    }
}

/// `captura-2026-11-04-120530` con `prefix` igual a `captura`, con la hora local.
pub(crate) fn pasted_stem(prefix: &str) -> String {
    // SAFETY: GetLocalTime solo escribe la estructura que devuelve.
    let now = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    format!(
        "{prefix}-{:04}-{:02}-{:02}-{:02}{:02}{:02}",
        now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond
    )
}

fn forget_old_pastes(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .is_ok_and(|modified| modified.elapsed().is_ok_and(|age| age > PASTED_LIFETIME));
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Guarda en un archivo nuevo, sin pisar otro de la misma hora.
pub(crate) fn save_new(
    dir: &Path,
    stem: &str,
    extension: &str,
    datos: &[u8],
) -> std::io::Result<PathBuf> {
    for n in 1.. {
        let name = if n == 1 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{n}.{extension}")
        };
        let path = dir.join(name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => return file.write_all(datos).map(|()| path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    unreachable!("siempre hay un nombre libre")
}

/// Una imagen pegada en el chat (Ctrl + V): llega en el cuerpo de la petición, se guarda en la carpeta de
/// pegados y se adjunta como cualquier archivo.
#[tauri::command]
pub async fn attachment_paste(request: tauri::ipc::Request<'_>) -> Result<Adjuntable, String> {
    let tauri::ipc::InvokeBody::Raw(datos) = request.body() else {
        return Err("No llegó la imagen pegada.".to_owned());
    };
    let datos = datos.clone();
    let dir = crate::bridge::data_dir()?.join(af_core::paths::PASTED_DIR_NAME);
    tauri::async_runtime::spawn_blocking(move || {
        if datos.len() as u64 > attachments::MAX_BYTES {
            return Err(AdjuntoError::Grande("La imagen pegada".to_owned()).to_string());
        }
        let Some(mime) = attachments::mime_imagen(&datos) else {
            return Err("Lo pegado no es una imagen PNG, JPEG, GIF ni WEBP.".to_owned());
        };
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        forget_old_pastes(&dir);
        let path = save_new(&dir, &pasted_stem("captura"), extension(mime), &datos)
            .map_err(|error| format!("No se pudo guardar la imagen pegada: {error}"))?;
        Ok(Adjuntable {
            nombre: attachments::nombre(&path.to_string_lossy()),
            tipo: TipoAdjunto::Imagen,
            ruta: path.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|error| error.to_string())?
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
