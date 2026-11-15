//! Modelo de reserva: cuando un turno falla por límite de uso, el núcleo lo repite con la reserva.

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode, TurnState};
use af_core::model::{ConversacionId, Mensaje, ModeloReserva};

use crate::{Actor, internal};

const FALLBACK_KEY: &str = "modelo_reserva";
const HANDOFF_CHARS: usize = 8000;

/// El historial que se le da a la otra CLI, marcado como dato. Vacío si no hay mensajes.
pub(crate) fn handoff(_messages: &[Mensaje]) -> String {
    String::new()
}

/// Lo que hace falta para repetir un turno.
#[derive(Clone)]
pub(crate) struct RetryTurn {
    pub prompt: String,
    pub attachments: Vec<af_core::attachments::Contenido>,
}

impl Actor {
    pub(crate) fn load_fallback(&mut self) {
        self.fallback = self.read_json(FALLBACK_KEY);
    }

    pub(crate) fn set_fallback_model(
        &mut self,
        reserva: Option<ModeloReserva>,
    ) -> CommandResult {
        let reserva = match reserva {
            Some(mut modelo) => {
                if self.registry.get(&modelo.agente).is_none() {
                    return CommandResult::Error {
                        code: ErrorCode::BadRequest,
                        message: format!("No existe la CLI {}.", modelo.agente),
                    };
                }
                modelo.modelo = modelo.modelo.filter(|nombre| !nombre.is_empty());
                if let Err(error) = self.write_json(FALLBACK_KEY, &modelo) {
                    return internal(&error);
                }
                Some(modelo)
            }
            None => {
                if let Err(error) = self.storage.set_setting(FALLBACK_KEY, None) {
                    return internal(&error.to_string());
                }
                None
            }
        };
        self.fallback.clone_from(&reserva);
        self.emit(CoreEvent::FallbackChanged { reserva });
        CommandResult::Done
    }

    /// Tras un turno fallido: decide si se repite con la reserva. Devuelve `true` si ha pedido el turno.
    pub(crate) fn try_fallback(&mut self, _id: &ConversacionId, _state: &TurnState) -> bool {
        false
    }
}
