//! Los worktrees que pide el usuario (OC-36): cada uno es un proyecto hijo del principal, con su rama, su
//! conversación y los comandos de preparación del proyecto. También se listan y se quitan. La rama nunca se
//! borra.

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{Espacio, EspacioId};

use crate::{Actor, internal, roots};

const MAX_SETUP_COMMANDS: usize = 10;
const MAX_SETUP_CHARS: usize = 500;

/// El nombre de carpeta para una rama: minúsculas; lo que no sea letra ASCII, cifra, `-`, `_` o `.` pasa a `-`; sin guiones repetidos ni en los extremos; como mucho 60 caracteres; `worktree` si queda vacío.
pub(crate) fn folder_slug(branch: &str) -> String {
    let mut slug = String::new();
    for c in branch.chars() {
        let c = if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
            c.to_ascii_lowercase()
        } else {
            '-'
        };
        if c == '-' && slug.ends_with('-') {
            continue;
        }
        slug.push(c);
    }
    // Todo es ASCII: cortar por bytes no parte ningún carácter.
    let slug = slug.trim_matches('-');
    let slug = slug[..slug.len().min(60)].trim_end_matches('-');
    if slug.is_empty() {
        "worktree".to_owned()
    } else {
        slug.to_owned()
    }
}

/// Los comandos recortados, si valen para guardarlos. El error dice por qué no, para mostrarlo tal cual.
fn validate_setup(comandos: &[String]) -> Result<Vec<String>, String> {
    if comandos.len() > MAX_SETUP_COMMANDS {
        return Err(format!(
            "no caben más de {MAX_SETUP_COMMANDS} comandos de preparación"
        ));
    }
    comandos
        .iter()
        .map(|comando| {
            let comando = comando.trim();
            if comando.is_empty() {
                return Err("un comando de preparación está vacío".to_owned());
            }
            if comando.chars().count() > MAX_SETUP_CHARS {
                return Err(format!(
                    "un comando de preparación pasa de {MAX_SETUP_CHARS} caracteres"
                ));
            }
            if comando.contains(['\n', '\r']) {
                return Err(
                    "un comando de preparación tiene un salto de línea: escribe uno solo"
                        .to_owned(),
                );
            }
            Ok(comando.to_owned())
        })
        .collect()
}

fn bad_request(message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message: message.into(),
    }
}

fn no_git() -> CommandResult {
    bad_request("Este proyecto no tiene Git.")
}

impl Actor {
    /// El espacio guardado con ese id.
    fn stored_espacio(&self, espacio: &EspacioId) -> Result<Espacio, Box<CommandResult>> {
        match self.storage.espacios() {
            Ok(list) => list
                .into_iter()
                .find(|known| known.id == *espacio)
                .ok_or_else(|| {
                    Box::new(CommandResult::Error {
                        code: ErrorCode::NotFound,
                        message: "ese espacio no existe".to_owned(),
                    })
                }),
            Err(error) => Err(Box::new(internal(&error.to_string()))),
        }
    }

    /// Guarda el espacio y avisa.
    fn store_espacio(&mut self, espacio: Espacio) -> CommandResult {
        if let Err(error) = self.storage.save_espacio(&espacio) {
            return internal(&error.to_string());
        }
        self.emit(CoreEvent::EspacioChanged { espacio });
        CommandResult::Done
    }

    /// Las ramas y los worktrees del repositorio de un proyecto.
    pub(crate) async fn list_branches(&mut self, espacio: &EspacioId) -> CommandResult {
        let known = match self.stored_espacio(espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        let Some(carpeta) = known.carpeta_identidad else {
            return no_git();
        };
        if !roots::folder_is_git(self.git_at(&carpeta)).await {
            return no_git();
        }
        let git = match self.git_at(&carpeta) {
            Ok(git) => git,
            Err(error) => return internal(&error.to_string()),
        };
        let ramas = match git.branches().await {
            Ok(ramas) => ramas,
            Err(error) => return internal(&error.to_string()),
        };
        match git.worktrees().await {
            Ok(worktrees) => CommandResult::Branches { ramas, worktrees },
            Err(error) => internal(&error.to_string()),
        }
    }

    /// Sustituye los comandos de preparación de un proyecto principal.
    pub(crate) fn set_worktree_setup(
        &mut self,
        espacio: &EspacioId,
        comandos: Vec<String>,
    ) -> CommandResult {
        let mut known = match self.stored_espacio(espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        if known.worktree_de.is_some() {
            return bad_request(
                "Un worktree usa los comandos de preparación de su proyecto principal.",
            );
        }
        let comandos = match validate_setup(&comandos) {
            Ok(comandos) => comandos,
            Err(message) => return bad_request(message),
        };
        if known.preparacion == comandos {
            return CommandResult::Done;
        }
        known.preparacion = comandos;
        self.store_espacio(known)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_slug_lowercases_and_replaces_what_is_not_allowed() {
        assert_eq!(folder_slug("fix/Login Timeout"), "fix-login-timeout");
        assert_eq!(folder_slug("Tarea/uno"), "tarea-uno");
        assert_eq!(folder_slug("v1.2_rc"), "v1.2_rc");
        assert_eq!(folder_slug("año//nuevo"), "a-o-nuevo");
        assert_eq!(folder_slug("-x-"), "x");
    }

    #[test]
    fn folder_slug_is_worktree_when_nothing_is_left() {
        assert_eq!(folder_slug("---"), "worktree");
        assert_eq!(folder_slug(""), "worktree");
        assert_eq!(folder_slug("ñ/ñ"), "worktree");
    }

    #[test]
    fn folder_slug_is_cut_to_sixty_characters() {
        assert_eq!(folder_slug(&"a".repeat(100)), "a".repeat(60));
        // Si el corte deja un guion al final, se quita.
        let long = format!("{}/{}", "a".repeat(59), "b".repeat(40));
        assert_eq!(folder_slug(&long), "a".repeat(59));
    }

    #[test]
    fn setup_commands_are_trimmed_and_validated() {
        assert_eq!(
            validate_setup(&["  npm ci ".to_owned(), "cargo build".to_owned()]),
            Ok(vec!["npm ci".to_owned(), "cargo build".to_owned()])
        );
        assert_eq!(validate_setup(&[]), Ok(Vec::new()));
        assert!(validate_setup(&["   ".to_owned()]).is_err());
        assert!(validate_setup(&["npm ci\nnpm test".to_owned()]).is_err());
        assert!(validate_setup(&["npm ci\r\nnpm test".to_owned()]).is_err());
        // Lo que se recorta no cuenta como salto de línea.
        assert_eq!(
            validate_setup(&["npm ci\r\n".to_owned()]),
            Ok(vec!["npm ci".to_owned()])
        );
        assert!(validate_setup(&["x".repeat(MAX_SETUP_CHARS + 1)]).is_err());
        assert!(validate_setup(&["x".repeat(MAX_SETUP_CHARS)]).is_ok());
        let many = vec!["echo".to_owned(); MAX_SETUP_COMMANDS + 1];
        assert!(validate_setup(&many).is_err());
        assert!(validate_setup(&many[..MAX_SETUP_COMMANDS]).is_ok());
    }
}
