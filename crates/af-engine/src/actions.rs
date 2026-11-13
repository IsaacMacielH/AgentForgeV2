//! Las acciones de cada proyecto (OC-10): un nombre y un comando de shell que se lanza en una terminal del
//! espacio. Se guardan en el propio `Espacio`.

use std::collections::HashSet;

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{AccionProyecto, EspacioId};

use crate::{Actor, internal};

const MAX_ACTIONS: usize = 20;
const MAX_NAME_CHARS: usize = 40;
const MAX_COMMAND_CHARS: usize = 2000;

/// Si la lista vale para guardarla. El error dice por qué no, para mostrarlo tal cual.
fn validate(acciones: &[AccionProyecto]) -> Result<(), String> {
    if acciones.len() > MAX_ACTIONS {
        return Err(format!("no caben más de {MAX_ACTIONS} acciones"));
    }
    let mut ids = HashSet::new();
    for accion in acciones {
        let nombre = accion.nombre.trim();
        if nombre.is_empty() {
            return Err("una acción no tiene nombre".to_owned());
        }
        if nombre.chars().count() > MAX_NAME_CHARS {
            return Err(format!(
                "el nombre {nombre} pasa de {MAX_NAME_CHARS} caracteres"
            ));
        }
        let comando = accion.comando.trim();
        if comando.is_empty() {
            return Err(format!("la acción {nombre} no tiene comando"));
        }
        if comando.chars().count() > MAX_COMMAND_CHARS {
            return Err(format!(
                "el comando de {nombre} pasa de {MAX_COMMAND_CHARS} caracteres"
            ));
        }
        if accion.comando.contains(['\n', '\r']) {
            return Err(format!(
                "el comando de {nombre} tiene un salto de línea: escribe uno solo"
            ));
        }
        if !accion.id.is_empty() && !ids.insert(accion.id.as_str()) {
            return Err(format!("dos acciones comparten el id {}", accion.id));
        }
    }
    Ok(())
}

fn not_found(message: &str) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::NotFound,
        message: message.to_owned(),
    }
}

impl Actor {
    /// Sustituye las acciones de un proyecto. Las que llegan sin id reciben uno.
    pub(crate) fn set_project_actions(
        &mut self,
        espacio: &EspacioId,
        mut acciones: Vec<AccionProyecto>,
    ) -> CommandResult {
        let mut known = match self.storage.espacios() {
            Ok(list) => match list.into_iter().find(|known| known.id == *espacio) {
                Some(known) => known,
                None => return not_found("ese espacio no existe"),
            },
            Err(error) => return internal(&error.to_string()),
        };
        if let Err(message) = validate(&acciones) {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message,
            };
        }
        for accion in &mut acciones {
            if accion.id.is_empty() {
                accion.id = self.next_id("a");
            }
        }
        known.acciones = acciones;
        if let Err(error) = self.storage.save_espacio(&known) {
            return internal(&error.to_string());
        }
        self.emit(CoreEvent::EspacioChanged { espacio: known });
        CommandResult::Done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn accion(id: &str, nombre: &str, comando: &str) -> AccionProyecto {
        AccionProyecto {
            id: id.to_owned(),
            nombre: nombre.to_owned(),
            comando: comando.to_owned(),
            abrir_url: false,
        }
    }

    #[test]
    fn an_empty_list_is_valid() {
        assert_eq!(validate(&[]), Ok(()));
    }

    #[test]
    fn actions_without_ids_are_valid() {
        let list = [
            accion("", "Servidor", "npm run dev"),
            accion("", "Tests", "cargo test"),
        ];
        assert_eq!(validate(&list), Ok(()));
    }

    #[test]
    fn an_empty_name_fails() {
        assert!(validate(&[accion("", "   ", "npm run dev")]).is_err());
        assert!(validate(&[accion("", &"n".repeat(MAX_NAME_CHARS + 1), "npm run dev")]).is_err());
    }

    #[test]
    fn a_command_with_a_line_break_fails() {
        assert!(validate(&[accion("", "Dos", "npm install\nnpm run dev")]).is_err());
        assert!(validate(&[accion("", "Dos", "npm install\r")]).is_err());
        assert!(validate(&[accion("", "Vacío", "  ")]).is_err());
        assert!(validate(&[accion("", "Largo", &"x".repeat(MAX_COMMAND_CHARS + 1))]).is_err());
    }

    #[test]
    fn more_than_the_maximum_fails() {
        let list: Vec<AccionProyecto> = (0..=MAX_ACTIONS)
            .map(|n| accion("", &format!("Acción {n}"), "echo hola"))
            .collect();
        assert_eq!(list.len(), 21);
        assert!(validate(&list).is_err());
        assert_eq!(validate(&list[..MAX_ACTIONS]), Ok(()));
    }

    #[test]
    fn repeated_ids_fail() {
        let list = [
            accion("a-1", "Servidor", "npm run dev"),
            accion("a-1", "Tests", "cargo test"),
        ];
        assert!(validate(&list).is_err());
    }
}
