//! Ordenar la barra lateral: renombrar, fijar, archivar, dejar sin ver y eliminar conversaciones.

use af_core::grants::path_within;
use af_core::ipc::{CommandResult, CoreEvent, ErrorCode, TurnState};
use af_core::model::{ConversacionId, EspacioId};

use crate::orchestration::finished;
use crate::{Actor, CHATS_DIR_NAME, internal};

/// El título más largo que se acepta.
const MAX_TITLE: usize = 200;

fn error(code: ErrorCode, message: &str) -> CommandResult {
    CommandResult::Error {
        code,
        message: message.to_owned(),
    }
}

fn not_found() -> CommandResult {
    error(ErrorCode::NotFound, "la conversación no existe")
}

impl Actor {
    /// Las conversaciones de los workers que delegó un orquestador.
    fn worker_threads_of(&self, id: &ConversacionId) -> Vec<ConversacionId> {
        self.conversations
            .iter()
            .filter(|(_, state)| {
                state
                    .info
                    .conversacion
                    .tarea
                    .as_ref()
                    .and_then(|task| self.tasks.get(task))
                    .is_some_and(|task| &task.orquestador == id)
            })
            .map(|(worker, _)| worker.clone())
            .collect()
    }

    /// La conversación y sus workers: lo que se archiva o se elimina junto.
    fn family_of(&self, id: &ConversacionId) -> Vec<ConversacionId> {
        let mut family = vec![id.clone()];
        family.extend(self.worker_threads_of(id));
        family
    }

    /// Por qué no se puede archivar ni eliminar ahora, si hay motivo.
    fn activity_blocking(&self, id: &ConversacionId) -> Option<&'static str> {
        let state = self.conversations.get(id)?;
        if state.info.turn.is_busy() || matches!(state.info.turn, TurnState::WaitingDecision) {
            Some("tiene un turno en curso")
        } else if self
            .approvals
            .values()
            .any(|entry| &entry.info.conversation == id)
        {
            Some("tiene permisos sin responder")
        } else if self.tui_of(id).is_some() {
            Some("tiene su terminal abierta")
        } else if self
            .tasks
            .values()
            .any(|task| &task.orquestador == id && !finished(task.estado))
        {
            Some("tiene tareas delegadas en marcha")
        } else {
            None
        }
    }

    /// Si algo de la familia impide tocarla, dice qué.
    fn family_blocked(&self, family: &[ConversacionId]) -> Option<CommandResult> {
        family.iter().find_map(|member| {
            self.activity_blocking(member).map(|why| {
                let title = self
                    .conversations
                    .get(member)
                    .map_or("La conversación", |state| {
                        state.info.conversacion.titulo.as_str()
                    });
                error(
                    ErrorCode::TurnInProgress,
                    &format!("«{title}» {why}: espera a que termine o detenla antes"),
                )
            })
        })
    }

    pub(crate) fn announce(&mut self, id: &ConversacionId) {
        self.save_conversation(id);
        if let Some(state) = self.conversations.get(id) {
            let info = state.info.clone();
            self.emit(CoreEvent::ConversationChanged { info });
        }
    }

    pub(crate) fn rename_conversation(
        &mut self,
        id: &ConversacionId,
        title: &str,
    ) -> CommandResult {
        let title = title.trim();
        if title.is_empty() {
            return error(ErrorCode::BadRequest, "el título no puede quedar vacío");
        }
        if title.chars().count() > MAX_TITLE {
            return error(
                ErrorCode::BadRequest,
                &format!("el título admite {MAX_TITLE} caracteres como máximo"),
            );
        }
        let Some(state) = self.conversations.get_mut(id) else {
            return not_found();
        };
        if state.info.conversacion.titulo == title && state.info.conversacion.titulo_manual {
            return CommandResult::Done;
        }
        title.clone_into(&mut state.info.conversacion.titulo);
        state.info.conversacion.titulo_manual = true;
        self.announce(id);
        CommandResult::Done
    }

    pub(crate) fn set_pinned(&mut self, id: &ConversacionId, pinned: bool) -> CommandResult {
        let Some(state) = self.conversations.get_mut(id) else {
            return not_found();
        };
        let conversation = &mut state.info.conversacion;
        if conversation.tarea.is_some() {
            return error(
                ErrorCode::BadRequest,
                "un worker no se fija: va debajo de su orquestador",
            );
        }
        if conversation.archivada && pinned {
            return error(
                ErrorCode::BadRequest,
                "restaura la conversación antes de fijarla",
            );
        }
        if conversation.fijada == pinned {
            return CommandResult::Done;
        }
        conversation.fijada = pinned;
        self.announce(id);
        CommandResult::Done
    }

    pub(crate) fn set_archived(&mut self, id: &ConversacionId, archived: bool) -> CommandResult {
        let Some(state) = self.conversations.get(id) else {
            return not_found();
        };
        if state.info.conversacion.tarea.is_some() {
            return error(
                ErrorCode::BadRequest,
                "un worker se archiva con su orquestador",
            );
        }
        let family = self.family_of(id);
        if archived && let Some(blocked) = self.family_blocked(&family) {
            return blocked;
        }
        for member in family {
            let Some(state) = self.conversations.get_mut(&member) else {
                continue;
            };
            let conversation = &mut state.info.conversacion;
            if conversation.archivada == archived {
                continue;
            }
            conversation.archivada = archived;
            // Al archivar se suelta la fijación: al restaurar vuelve como una más.
            if archived {
                conversation.fijada = false;
            }
            self.announce(&member);
        }
        CommandResult::Done
    }

    pub(crate) fn mark_unseen(&mut self, id: &ConversacionId) -> CommandResult {
        if !self.conversations.contains_key(id) {
            return not_found();
        }
        self.set_unseen(id, true);
        CommandResult::Done
    }

    pub(crate) fn delete_conversation(&mut self, id: &ConversacionId) -> CommandResult {
        let Some(state) = self.conversations.get(id) else {
            return not_found();
        };
        if state.info.conversacion.tarea.is_some() {
            return error(
                ErrorCode::BadRequest,
                "un worker se elimina con su orquestador",
            );
        }
        let espacio = state.info.conversacion.espacio.clone();
        let first_root = state
            .info
            .conversacion
            .raices
            .first()
            .map(|raiz| raiz.ruta.clone());
        let family = self.family_of(id);
        if let Some(blocked) = self.family_blocked(&family) {
            return blocked;
        }
        // Las tareas de esta familia: las que delegó el orquestador o las que llevan sus hilos.
        let tasks: Vec<_> = self
            .tasks
            .values()
            .filter(|task| {
                family.contains(&task.orquestador) || family.contains(&task.conversacion)
            })
            .map(|task| task.id.clone())
            .collect();
        for member in &family {
            if let Err(error) = self.storage.delete_conversation(member) {
                return internal(&error.to_string());
            }
        }
        for task in &tasks {
            if let Err(error) = self.storage.remove_task(task) {
                tracing::error!(%error, "no se pudo eliminar la tarea");
            }
            self.tasks.remove(task);
        }
        for member in family {
            self.forget_conversation(&member);
            self.emit(CoreEvent::ConversationRemoved {
                conversation: member,
            });
        }
        if let Some(root) = first_root {
            self.remove_chat_folder(&espacio, &root);
        }
        CommandResult::Done
    }

    /// Si la conversación eliminada era un chat, borra su carpeta. Solo si está dentro de
    /// `<datos>/chats`, comparando rutas canónicas: nunca borra nada fuera. Un fallo solo se registra.
    fn remove_chat_folder(&self, espacio: &EspacioId, root: &str) {
        let is_chat = match self.storage.espacios() {
            Ok(espacios) => espacios
                .iter()
                .any(|candidate| candidate.id == *espacio && candidate.chats),
            Err(error) => {
                tracing::warn!(%error, "no se pudo leer el espacio de la conversación eliminada");
                return;
            }
        };
        if !is_chat {
            return;
        }
        let (Ok(chats), Ok(folder)) = (
            std::fs::canonicalize(self.config.data_dir.join(CHATS_DIR_NAME)),
            std::fs::canonicalize(root),
        ) else {
            return;
        };
        let chats = af_workspace::paths::plain_path(&chats);
        let plain = af_workspace::paths::plain_path(&folder);
        // Dentro y no la propia carpeta de los chats: esa guarda las de todos.
        if !path_within(&chats, &plain) || path_within(&plain, &chats) {
            return;
        }
        if let Err(error) = std::fs::remove_dir_all(&folder) {
            tracing::warn!(%error, carpeta = %plain, "no se pudo borrar la carpeta del chat");
        }
    }

    /// Suelta lo que el núcleo guarda en memoria de una conversación eliminada.
    fn forget_conversation(&mut self, id: &ConversacionId) {
        if let Err(error) = self.storage.unindex_conversation(id) {
            tracing::warn!(%error, "no se pudo quitar la conversación del índice de mensajes");
        }
        self.conversations.remove(id);
        self.turns.remove(id);
        self.resume_prompts.remove(id);
        self.instructions_sent.remove(id);
        self.session_place.remove(id);
        self.release_writers(id);
        self.turn_tokens.retain(|_, owner| owner != id);
        self.forget_lane(id);
    }

    pub(crate) fn set_in_work(&mut self, _id: &ConversacionId, _en_curso: bool) -> CommandResult {
        CommandResult::Done
    }

    pub(crate) fn save_conversation_folder(
        &mut self,
        _espacio: &EspacioId,
        _id: &str,
        _nombre: &str,
    ) -> CommandResult {
        CommandResult::Done
    }

    pub(crate) fn remove_conversation_folder(
        &mut self,
        _espacio: &EspacioId,
        _id: &str,
    ) -> CommandResult {
        CommandResult::Done
    }

    pub(crate) fn move_conversation(
        &mut self,
        _id: &ConversacionId,
        _carpeta: Option<&str>,
    ) -> CommandResult {
        CommandResult::Done
    }
}
