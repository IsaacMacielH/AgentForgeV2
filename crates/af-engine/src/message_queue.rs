//! La cola de mensajes de cada conversación.
//!
//! Un mensaje que llega con un turno en curso se guarda aquí, sobrevive a reiniciar el núcleo y se
//! entrega en orden cuando el turno termina bien.

use af_core::ipc::{CommandResult, ErrorCode, TurnState};
use af_core::model::{ConversacionId, MensajeEnCola, OrigenComando};

use super::{Actor, Message, internal, now_ms};

/// Cuántos mensajes caben en la cola de una conversación.
const MAX_QUEUED: usize = 20;

fn error(code: ErrorCode, message: &str) -> CommandResult {
    CommandResult::Error {
        code,
        message: message.to_owned(),
    }
}

impl Actor {
    /// Al arrancar: lee las colas guardadas y las pone en cada `ConversationInfo`.
    pub(crate) fn load_queue(&mut self) {
        let queued = match self.storage.queued() {
            Ok(queued) => queued,
            Err(error) => {
                tracing::error!(%error, "no se pudieron leer las colas de mensajes");
                return;
            }
        };
        for (id, item) in queued {
            if let Some(state) = self.conversations.get_mut(&id) {
                state.info.en_cola.push(item);
            }
        }
    }

    /// `Command::QueueMessage`.
    pub(crate) async fn queue_message(
        &mut self,
        id: ConversacionId,
        text: String,
        attachments: Vec<String>,
        command_source: Option<OrigenComando>,
    ) -> CommandResult {
        if text.trim().is_empty() && attachments.is_empty() {
            return error(ErrorCode::BadRequest, "el mensaje está vacío");
        }
        let Some((turn, is_worker, queued_len)) = self.conversations.get(&id).map(|state| {
            (
                state.info.turn.clone(),
                state.info.conversacion.tarea.is_some()
                    || state.info.conversacion.hormiga.is_some(),
                state.info.en_cola.len(),
            )
        }) else {
            return error(ErrorCode::NotFound, "la conversación no existe");
        };
        if is_worker {
            return error(
                ErrorCode::BadRequest,
                "el hilo de un worker es de solo lectura",
            );
        }
        if self.tui_of(&id).is_some() {
            return error(
                ErrorCode::TurnInProgress,
                "su terminal está abierta: ciérrala para seguir aquí",
            );
        }
        // Libre: no hay carrera entre la interfaz y el final del turno.
        if !turn.is_busy() && turn != TurnState::WaitingDecision {
            return self
                .send_message(id, text, attachments, command_source)
                .await;
        }
        if queued_len >= MAX_QUEUED {
            return error(ErrorCode::BadRequest, "la cola está llena");
        }
        let item = MensajeEnCola {
            id: self.next_id("q"),
            texto: text,
            adjuntos: attachments,
            creado_ms: now_ms(),
            error: None,
            origen_comando: command_source,
        };
        if let Err(error) = self.storage.save_queued(&id, &item) {
            return internal(&error.to_string());
        }
        if let Some(state) = self.conversations.get_mut(&id) {
            state.info.en_cola.push(item);
        }
        self.announce(&id);
        CommandResult::Done
    }

    /// `Command::RemoveQueued`.
    pub(crate) fn remove_queued(&mut self, id: &ConversacionId, item: &str) -> CommandResult {
        let Some(state) = self.conversations.get_mut(id) else {
            return error(ErrorCode::NotFound, "la conversación no existe");
        };
        let Some(position) = state
            .info
            .en_cola
            .iter()
            .position(|queued| queued.id == item)
        else {
            return error(ErrorCode::NotFound, "ese mensaje no está en la cola");
        };
        state.info.en_cola.remove(position);
        if let Err(error) = self.storage.remove_queued(item) {
            return internal(&error.to_string());
        }
        self.announce(id);
        CommandResult::Done
    }

    /// `Command::DeliverQueued`.
    pub(crate) async fn deliver_queued_now(&mut self, id: ConversacionId) -> CommandResult {
        if !self.conversations.contains_key(&id) {
            return error(ErrorCode::NotFound, "la conversación no existe");
        }
        self.deliver_queued(id, true).await;
        CommandResult::Done
    }

    /// Tras un turno: si terminó bien y hay cola, pide la entrega con un mensaje al propio actor.
    pub(crate) fn schedule_delivery(&mut self, id: &ConversacionId, state: &TurnState) {
        if *state != TurnState::Idle {
            return;
        }
        let Some(has_queued) = self
            .conversations
            .get(id)
            .map(|state| !state.info.en_cola.is_empty())
        else {
            return;
        };
        if !has_queued {
            return;
        }
        let _ = self.messages.try_send(Message::DeliverQueued {
            conversation: id.clone(),
        });
    }

    /// Atiende `Message::DeliverQueued`: entrega el primero si la conversación está libre.
    pub(crate) async fn deliver_queued(&mut self, id: ConversacionId, forced: bool) {
        let Some((turn, first)) = self
            .conversations
            .get(&id)
            .map(|state| (state.info.turn.clone(), state.info.en_cola.first().cloned()))
        else {
            return;
        };
        let Some(item) = first else {
            return;
        };
        if turn.is_busy() || turn == TurnState::WaitingDecision || self.tui_of(&id).is_some() {
            return;
        }
        if !forced && turn != TurnState::Idle {
            return;
        }
        if let Some(state) = self.conversations.get_mut(&id)
            && !state.info.en_cola.is_empty()
        {
            state.info.en_cola.remove(0);
        }
        self.announce(&id);
        let conversation = id.clone();
        let mut failed = item.clone();
        // La fila se borra de la base cuando el envío sale bien. Si falla, `save_queued` sobre el
        // mismo id solo cambia `data`: el mensaje sigue el primero, también tras reiniciar.
        match self
            .send_message(conversation, item.texto, item.adjuntos, item.origen_comando)
            .await
        {
            CommandResult::Error { message, .. } => {
                failed.error = Some(message);
                if let Err(error) = self.storage.save_queued(&id, &failed) {
                    tracing::error!(%error, "no se pudo devolver a la cola el mensaje");
                }
                if let Some(state) = self.conversations.get_mut(&id) {
                    state.info.en_cola.insert(0, failed);
                }
                self.announce(&id);
            }
            _ => {
                if let Err(error) = self.storage.remove_queued(&failed.id) {
                    tracing::error!(%error, "no se pudo quitar de la cola el mensaje entregado");
                }
            }
        }
    }
}
