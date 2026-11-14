//! La búsqueda en mensajes: un índice de texto completo con lo que escribió el usuario y lo que
//! respondió el agente.
//!
//! Se indexa al enviar el mensaje del usuario y al cerrar el turno, no en cada guardado del
//! streaming. Lo que ya existía se indexa por tandas tras arrancar, con mensajes al propio actor
//! para dejar pasar otras órdenes entre medias. Los hilos de worker no se indexan.

use af_core::ipc::CommandResult;
use af_core::model::{Autor, ConversacionId, Mensaje};

use super::{Actor, Message, internal};

/// Cuántos mensajes indexa cada tanda del relleno inicial.
const BACKFILL_CHUNK: usize = 200;

/// El máximo de resultados de una búsqueda.
const MAX_HITS: u32 = 50;

impl Actor {
    /// Indexa un mensaje si su conversación no es el hilo de un worker.
    pub(crate) fn index_message(&mut self, id: &ConversacionId, message: &Mensaje) {
        let Some(state) = self.conversations.get(id) else {
            return;
        };
        if state.info.conversacion.tarea.is_some() {
            return;
        }
        let texto = af_storage::indexable_text(message);
        if let Err(error) = self.storage.index_message(
            id,
            &message.id,
            message.autor == Autor::Usuario,
            &texto,
        ) {
            tracing::warn!(%error, "no se pudo indexar el mensaje");
        }
    }

    /// `Command::SearchMessages`.
    pub(crate) fn search_messages(&mut self, query: &str, limit: u32) -> CommandResult {
        self.flush();
        let limit = limit.clamp(1, MAX_HITS) as usize;
        match self.storage.search_messages(query, limit) {
            Ok(hits) => CommandResult::MessageHits {
                hits: hits
                    .into_iter()
                    .filter(|hit| self.conversations.contains_key(&hit.conversation))
                    .collect(),
            },
            Err(error) => internal(&error.to_string()),
        }
    }

    /// Una tanda del relleno inicial; si queda más, se vuelve a pedir a sí mismo.
    pub(crate) fn backfill_step(&mut self) {
        match self.storage.backfill_index(BACKFILL_CHUNK) {
            Ok(true) => {}
            Ok(false) => {
                let messages = self.messages.clone();
                tokio::spawn(async move {
                    let _ = messages.send(Message::IndexBackfill).await;
                });
            }
            Err(error) => tracing::warn!(%error, "no se pudo rellenar el índice de mensajes"),
        }
    }
}
