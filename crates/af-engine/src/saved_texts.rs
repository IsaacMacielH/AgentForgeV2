//! Los textos guardados: comandos (`/nombre`) y snippets (`#nombre`), globales o de un proyecto (OC-05).
//! Se guardan como un ajuste global. Un comando se expande aquí, al enviar; un snippet, en la interfaz.

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{TextoGuardado, TextoGuardadoId};

use crate::{Actor, internal};

const SAVED_TEXTS_KEY: &str = "textos_guardados";
const MAX_SAVED_TEXTS: usize = 200;
const MAX_TEXT_CHARS: usize = 20_000;

/// Si `name` vale como nombre: de 1 a 32 caracteres, solo `a-z`, `0-9` y `-`, y no empieza por `-`.
pub(crate) fn valid_name(name: &str) -> bool {
    (1..=32).contains(&name.len())
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn bad_request(message: &str) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message: message.to_owned(),
    }
}

impl Actor {
    /// Lee los textos guardados. Sin ninguno guardado, la lista queda vacía.
    pub(crate) fn load_saved_texts(&mut self) {
        self.saved_texts = self.read_json(SAVED_TEXTS_KEY).unwrap_or_default();
    }

    fn emit_saved_texts(&mut self) {
        let textos = self.saved_texts.clone();
        self.emit(CoreEvent::SavedTextsChanged { textos });
    }

    /// Crea uno, con el id vacío, o sustituye el que tiene ese id.
    pub(crate) fn save_saved_text(&mut self, mut texto: TextoGuardado) -> CommandResult {
        if !valid_name(&texto.nombre) {
            return bad_request(
                "el nombre lleva de 1 a 32 minúsculas, cifras o guiones, y no empieza por guion",
            );
        }
        if texto.texto.trim().is_empty() {
            return bad_request("el texto está vacío");
        }
        if texto.texto.chars().count() > MAX_TEXT_CHARS {
            return bad_request(&format!("el texto pasa de {MAX_TEXT_CHARS} caracteres"));
        }
        if let Some(espacio) = &texto.espacio {
            match self.storage.espacios() {
                Ok(list) if list.iter().any(|known| known.id == *espacio) => {}
                Ok(_) => return bad_request("ese proyecto no existe"),
                Err(error) => return internal(&error.to_string()),
            }
        }
        if self.saved_texts.iter().any(|other| {
            other.id != texto.id
                && other.tipo == texto.tipo
                && other.nombre == texto.nombre
                && other.espacio == texto.espacio
        }) {
            return bad_request(&format!("ya hay uno que se llama {}", texto.nombre));
        }
        if texto.id.0.is_empty() {
            if self.saved_texts.len() >= MAX_SAVED_TEXTS {
                return bad_request(&format!(
                    "no caben más de {MAX_SAVED_TEXTS} comandos y snippets"
                ));
            }
            texto.id = TextoGuardadoId(self.next_id("x"));
            self.saved_texts.push(texto);
        } else if let Some(known) = self
            .saved_texts
            .iter_mut()
            .find(|known| known.id == texto.id)
        {
            *known = texto;
        } else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "ese texto guardado no existe".to_owned(),
            };
        }
        if let Err(error) = self.write_json(SAVED_TEXTS_KEY, &self.saved_texts) {
            return internal(&error);
        }
        self.emit_saved_texts();
        CommandResult::Done
    }

    /// Lo borra.
    pub(crate) fn remove_saved_text(&mut self, id: &TextoGuardadoId) -> CommandResult {
        self.saved_texts.retain(|texto| texto.id != *id);
        if let Err(error) = self.write_json(SAVED_TEXTS_KEY, &self.saved_texts) {
            return internal(&error);
        }
        self.emit_saved_texts();
        CommandResult::Done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_name_takes_lowercase_digits_and_dashes() {
        assert!(valid_name("revisar"));
        assert!(valid_name("a1"));
        assert!(valid_name("mi-comando"));
        assert!(!valid_name(""));
        assert!(!valid_name("-x"));
        assert!(!valid_name("Mayus"));
        assert!(!valid_name("con espacio"));
        assert!(!valid_name(&"a".repeat(33)));
        assert!(valid_name(&"a".repeat(32)));
    }
}
