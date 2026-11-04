//! Lee los adjuntos de un mensaje al enviarlo y comprueba que la CLI de la conversación los recibe.

use af_core::attachments::{self, AdjuntoError, Contenido, TipoAdjunto};
use af_providers::Familia;
use af_providers::attachments::admite;

fn tipo_texto(tipo: TipoAdjunto) -> &'static str {
    match tipo {
        TipoAdjunto::Imagen => "imágenes",
        TipoAdjunto::Pdf => "PDF",
        TipoAdjunto::Texto => "texto",
    }
}

/// Los adjuntos leídos, en orden, o el primer motivo para no enviarlos, listo para mostrar.
pub(crate) fn read(
    paths: &[String],
    familia: Familia,
    agent: &str,
) -> Result<Vec<Contenido>, String> {
    let mut sizes = Vec::with_capacity(paths.len());
    for path in paths {
        let name = attachments::nombre(path);
        let metadata = std::fs::metadata(path)
            .map_err(|_| AdjuntoError::Ilegible(name.clone()).to_string())?;
        if metadata.is_dir() {
            return Err(AdjuntoError::Carpeta(name).to_string());
        }
        sizes.push((name, metadata.len()));
    }
    attachments::comprobar_tamanos(&sizes).map_err(|error| error.to_string())?;
    let mut read = Vec::with_capacity(paths.len());
    for (path, (name, _)) in paths.iter().zip(sizes) {
        let datos = std::fs::read(path).map_err(|_| AdjuntoError::Ilegible(name).to_string())?;
        let adjunto = attachments::contenido(path, datos).map_err(|error| error.to_string())?;
        if !admite(familia, adjunto.tipo) {
            return Err(format!(
                "{agent} no recibe {}: quita {} o elige otra CLI.",
                tipo_texto(adjunto.tipo),
                adjunto.nombre
            ));
        }
        // Lo que se envía tiene que seguir dentro del límite aunque el archivo creciera.
        if adjunto.datos.len() as u64 > attachments::MAX_BYTES {
            return Err(AdjuntoError::Grande(adjunto.nombre).to_string());
        }
        read.push(adjunto);
    }
    Ok(read)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(dir: &std::path::Path, name: &str, data: &[u8]) -> String {
        let path = dir.join(name);
        std::fs::write(&path, data).expect("escribir");
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn agy_does_not_receive_images_and_says_which_one() {
        let dir = tempfile::tempdir().expect("tmp");
        let png = file(dir.path(), "captura.png", b"\x89PNG\r\n\x1a\n");
        assert_eq!(
            read(std::slice::from_ref(&png), Familia::HeadlessNdjson, "Agy"),
            Err("Agy no recibe imágenes: quita captura.png o elige otra CLI.".to_owned())
        );
        let read = read(&[png], Familia::ClaudeStreamJson, "Claude Code").expect("vale");
        assert_eq!(read[0].mime, "image/png");
    }

    #[test]
    fn folders_and_missing_files_are_refused() {
        let dir = tempfile::tempdir().expect("tmp");
        let folder = dir.path().to_string_lossy().into_owned();
        assert!(
            read(&[folder], Familia::Acp, "OpenCode")
                .is_err_and(|error| error.contains("es una carpeta"))
        );
        let missing = dir.path().join("no.txt").to_string_lossy().into_owned();
        assert_eq!(
            read(&[missing], Familia::Acp, "OpenCode"),
            Err("No se puede leer no.txt.".to_owned())
        );
    }
}
