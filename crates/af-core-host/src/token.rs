//! El token por instalación. El archivo hereda los permisos de `%LOCALAPPDATA%`: solo el usuario.

use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::Path;

use subtle::ConstantTimeEq;

const TOKEN_BYTES: usize = 32;

/// Lee el token, o lo crea si no existe.
pub fn load_or_create(path: &Path) -> io::Result<String> {
    match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => {
            let mut bytes = [0_u8; TOKEN_BYTES];
            getrandom::fill(&mut bytes).map_err(io::Error::other)?;
            let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
            file.write_all(token.as_bytes())?;
            Ok(token)
        }
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
            Ok(fs::read_to_string(path)?.trim().to_owned())
        }
        Err(error) => Err(error),
    }
}

/// Compara en tiempo constante.
pub fn matches(expected: &str, given: &str) -> bool {
    expected.as_bytes().ct_eq(given.as_bytes()).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_token_is_created_once_and_has_full_entropy_length() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ipc-token");
        let token = load_or_create(&path).unwrap();
        assert_eq!(token.len(), TOKEN_BYTES * 2);
        assert_eq!(load_or_create(&path).unwrap(), token);
    }

    #[test]
    fn comparison_needs_the_whole_token() {
        assert!(matches("abc", "abc"));
        assert!(!matches("abc", "abd"));
        assert!(!matches("abc", "ab"));
        assert!(!matches("abc", ""));
    }
}
