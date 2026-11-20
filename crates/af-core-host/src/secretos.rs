//! Los secretos del núcleo, como las claves de API, cifrados con DPAPI para el usuario actual de Windows
//! (H10-24). Solo ese usuario, en este equipo, puede descifrarlos: otra cuenta o una copia de la base de
//! datos en otro equipo no puede.

/// Lo que se mezcla con el cifrado: una clave de AgentForge no se descifra como si fuera de otra app.
#[cfg(windows)]
const ENTROPIA: &[u8] = b"AgentForge V2: clave de API";

/// Las funciones que recibe el motor.
pub const SECRETOS: af_engine::Secretos = af_engine::Secretos { cifrar, descifrar };

/// Cifra para el usuario actual.
///
/// # Errors
///
/// Si DPAPI falla.
pub fn cifrar(data: &[u8]) -> Result<Vec<u8>, String> {
    dpapi(data, true)
}

/// Descifra lo que cifró [`cifrar`].
///
/// # Errors
///
/// Si no es de este usuario o está dañado.
pub fn descifrar(data: &[u8]) -> Result<Vec<u8>, String> {
    dpapi(data, false)
}

#[cfg(windows)]
fn dpapi(data: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };
    use windows::core::PCWSTR;

    let blob = |bytes: &[u8]| -> Result<CRYPT_INTEGER_BLOB, String> {
        Ok(CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(bytes.len()).map_err(|_| "el secreto es demasiado grande")?,
            pbData: bytes.as_ptr().cast_mut(),
        })
    };
    let input = blob(data)?;
    let entropy = blob(ENTROPIA)?;
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: `input` y `entropy` apuntan a memoria viva durante la llamada, que DPAPI solo lee; `output`
    // es una estructura propia donde DPAPI escribe un búfer que reserva con LocalAlloc.
    let result = unsafe {
        if protect {
            CryptProtectData(
                &raw const input,
                PCWSTR::null(),
                Some(&raw const entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &raw mut output,
            )
        } else {
            CryptUnprotectData(
                &raw const input,
                None,
                Some(&raw const entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &raw mut output,
            )
        }
    };
    result.map_err(|error| error.to_string())?;
    let length = usize::try_from(output.cbData).map_err(|error| error.to_string())?;
    // SAFETY: tras una llamada correcta, `pbData` apunta a `cbData` bytes que reservó DPAPI.
    let bytes = unsafe { std::slice::from_raw_parts(output.pbData, length) }.to_vec();
    // SAFETY: ese búfer se reservó con LocalAlloc y nadie más lo usa: se libera una sola vez.
    unsafe {
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
    }
    Ok(bytes)
}

#[cfg(not(windows))]
fn dpapi(_data: &[u8], _protect: bool) -> Result<Vec<u8>, String> {
    Err("guardar claves cifradas solo funciona en Windows".to_owned())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_secret_goes_and_comes_back_and_is_not_stored_in_clear() {
        let secret = b"sk-de-prueba-123";
        let sealed = cifrar(secret).expect("cifra");
        assert!(
            !sealed.windows(secret.len()).any(|window| window == secret),
            "el texto no debe verse dentro"
        );
        assert_eq!(descifrar(&sealed).expect("descifra"), secret);
    }

    #[test]
    fn something_that_was_not_sealed_here_does_not_open() {
        assert!(descifrar(b"no es de DPAPI").is_err());
        let mut sealed = cifrar(b"x").expect("cifra");
        let last = sealed.len() - 1;
        sealed[last] ^= 0xff;
        assert!(descifrar(&sealed).is_err());
    }
}
