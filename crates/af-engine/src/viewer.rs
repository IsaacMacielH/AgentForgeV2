//! Diff y archivos, de solo lectura y solo dentro de las raíces de la conversación.

use std::path::{Component, Path, PathBuf};

use af_core::ipc::{CommandResult, DirEntry, ErrorCode};
use af_core::model::{ConversacionId, MensajeId, Parte, Raiz, RaizId};
use af_workspace::git::Git;
use af_workspace::paths::real_path;
use af_workspace::snapshot::Snapshots;

use crate::{Actor, internal};

const MAX_FILE_BYTES: u64 = 1024 * 1024;
const MAX_DIFF_BYTES: usize = 1024 * 1024;
const MAX_ENTRIES: usize = 2000;
const RECENT_MESSAGES: usize = 50;

fn denied(message: &str) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message: message.to_owned(),
    }
}

/// La ruta dentro de una raíz, con los enlaces ya resueltos. `None` si sale de ella.
pub(crate) fn inside_root(root: &str, relative: &str) -> Option<PathBuf> {
    let relative = Path::new(relative);
    let plain = relative
        .components()
        .all(|part| matches!(part, Component::Normal(_) | Component::CurDir));
    if !plain {
        return None;
    }
    let joined = Path::new(root).join(relative);
    let root_real = real_path(root);
    let real = real_path(&joined.to_string_lossy());
    af_core::grants::path_within(&root_real, &real).then_some(joined)
}

fn cut_text(bytes: &[u8], limit: usize) -> (String, bool) {
    if bytes.len() <= limit {
        return (String::from_utf8_lossy(bytes).into_owned(), false);
    }
    let mut end = limit;
    while end > 0 && (bytes[end] & 0xC0) == 0x80 {
        end -= 1;
    }
    (String::from_utf8_lossy(&bytes[..end]).into_owned(), true)
}

impl Actor {
    pub(crate) fn root_of(&self, id: &ConversacionId, root: &RaizId) -> Option<Raiz> {
        self.conversations
            .get(id)?
            .info
            .conversacion
            .raices
            .iter()
            .find(|candidate| candidate.id == *root)
            .cloned()
    }

    pub(crate) fn list_dir(&self, id: &ConversacionId, root: &RaizId, path: &str) -> CommandResult {
        let Some(raiz) = self.root_of(id, root) else {
            return denied("esa carpeta no es de esta conversación");
        };
        let Some(folder) = inside_root(&raiz.ruta, path) else {
            return denied("esa ruta está fuera de la carpeta");
        };
        let read = match std::fs::read_dir(&folder) {
            Ok(read) => read,
            Err(error) => return denied(&format!("no se puede leer: {error}")),
        };
        let mut entries: Vec<DirEntry> = read
            .flatten()
            .filter(|entry| entry.file_name() != ".git")
            .map(|entry| {
                let is_dir = entry.file_type().is_ok_and(|kind| kind.is_dir());
                DirEntry {
                    nombre: entry.file_name().to_string_lossy().into_owned(),
                    carpeta: is_dir,
                    bytes: entry.metadata().map_or(0, |meta| meta.len()),
                }
            })
            .collect();
        entries.sort_by(|a, b| {
            b.carpeta
                .cmp(&a.carpeta)
                .then_with(|| a.nombre.to_lowercase().cmp(&b.nombre.to_lowercase()))
        });
        let cut = entries.len() > MAX_ENTRIES;
        entries.truncate(MAX_ENTRIES);
        CommandResult::Entries {
            entries,
            recortado: cut,
        }
    }

    pub(crate) fn read_file(
        &self,
        id: &ConversacionId,
        root: &RaizId,
        path: &str,
    ) -> CommandResult {
        let Some(raiz) = self.root_of(id, root) else {
            return denied("esa carpeta no es de esta conversación");
        };
        let Some(file) = inside_root(&raiz.ruta, path) else {
            return denied("esa ruta está fuera de la carpeta");
        };
        let meta = match std::fs::metadata(&file) {
            Ok(meta) => meta,
            Err(error) => return denied(&format!("no se puede leer: {error}")),
        };
        if meta.len() > MAX_FILE_BYTES {
            return denied("Este archivo pesa más de 1 MB: no se muestra.");
        }
        match std::fs::read(&file).map(String::from_utf8) {
            Ok(Ok(texto)) => CommandResult::FileText { texto },
            Ok(Err(_)) => denied("Este archivo no es texto UTF-8: no se muestra."),
            Err(error) => denied(&format!("no se puede leer: {error}")),
        }
    }

    /// El último turno con resultado de esa raíz: su identificador es el del snapshot.
    fn last_turn_with_result(&self, id: &ConversacionId, root: &RaizId) -> Option<MensajeId> {
        let (page, _) = self
            .storage
            .messages_page(id, None, RECENT_MESSAGES, usize::MAX)
            .ok()?;
        page.into_iter().rev().find_map(|message| {
            message
                .partes
                .iter()
                .any(|part| {
                    matches!(part, Parte::TurnResult { raices, .. }
                        if raices.iter().any(|entry| entry.raiz == *root && entry.verificado))
                })
                .then_some(message.id)
        })
    }

    /// Lo que hace falta para pedir el diff a Git, sin retener el actor.
    pub(crate) fn diff_job(
        &self,
        id: &ConversacionId,
        root: &RaizId,
    ) -> Result<DiffJob, Box<CommandResult>> {
        let Some(raiz) = self.root_of(id, root) else {
            return Err(Box::new(denied("esa carpeta no es de esta conversación")));
        };
        if !raiz.es_git {
            return Err(Box::new(CommandResult::Diff {
                texto: String::new(),
                origen: "Sin Git: no hay diff verificado.".to_owned(),
                recortado: false,
            }));
        }
        let git = self
            .git_at(&raiz.ruta)
            .map_err(|error| Box::new(internal(&error.to_string())))?;
        Ok(DiffJob {
            git,
            store: Snapshots::new(&self.config.data_dir),
            turn: self.last_turn_with_result(id, root),
        })
    }
}

/// Un diff por pedir.
pub(crate) struct DiffJob {
    git: Git,
    store: Snapshots,
    turn: Option<MensajeId>,
}

pub(crate) async fn run_diff(job: DiffJob) -> CommandResult {
    let (origen, patch) = match &job.turn {
        Some(turn) => (
            "Último turno",
            job.store.turn_patch(&job.git, &turn.0).await,
        ),
        None => (
            "Sin confirmar, contra HEAD",
            job.store.head_patch(&job.git).await,
        ),
    };
    match patch {
        Ok(bytes) => {
            let (texto, recortado) = cut_text(&bytes, MAX_DIFF_BYTES);
            CommandResult::Diff {
                texto,
                origen: origen.to_owned(),
                recortado,
            }
        }
        Err(error) => denied(&error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_leaves_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        std::fs::write(dir.path().join("a.txt"), "x").unwrap();
        assert!(inside_root(&root, "a.txt").is_some());
        assert!(inside_root(&root, "").is_some());
        assert!(inside_root(&root, r"..\fuera.txt").is_none());
        assert!(inside_root(&root, "sub/../../fuera.txt").is_none());
        assert!(inside_root(&root, r"C:\Windows\win.ini").is_none());
    }

    #[test]
    fn a_long_text_is_cut_on_a_character_boundary() {
        let (text, cut) = cut_text("ááá".as_bytes(), 3);
        assert_eq!(text, "á");
        assert!(cut);
        assert_eq!(cut_text(b"abc", 3), ("abc".to_owned(), false));
    }
}
