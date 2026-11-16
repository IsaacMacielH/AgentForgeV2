//! Anthill: un coordinador, sus workers y un tablero compartido (`docs/plan/anthill/`).
//!
//! Empieza por las reglas puras del tablero (`board`) y los textos que ven los agentes (`texts`). Las
//! fases posteriores añaden el alta y la baja de miembros, los avisos y el monitor.

pub(crate) mod board;
pub(crate) mod texts;

use std::time::Duration;

use af_core::ipc::CommandResult;
use af_core::model::{ConversacionId, ModeloWorker};
use serde_json::{Value, json};

use crate::Actor;
use crate::orchestration::{Role, text_arg, tool_error, tool_result};

/// Las herramientas del grupo `anthill`, que reciben el coordinador y los workers de un hormiguero.
pub(crate) const TOOLS: [&str; 4] = ["anthill", "post_message", "read_board", "anthill_wait"];

/// Workers vivos por hormiguero.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) const MAX_WORKERS: usize = 8;

/// Tamaño máximo de un mensaje, en bytes.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const MAX_POST_BYTES: usize = 16 * 1024;

/// Longitud máxima de un nombre, en caracteres.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) const MAX_NAME_CHARS: usize = 24;

/// Mensajes por miembro y minuto.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const MAX_POSTS_PER_MINUTE: usize = 30;

/// Mensajes que devuelve `read_board` por defecto.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const READ_LIMIT_DEFAULT: usize = 20;

/// Mensajes que devuelve `read_board` como mucho.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const READ_LIMIT_MAX: usize = 200;

/// Tic del monitor. Se lee de `config.anthill_tick`, como `config.schedule_tick`, para acortarlo en
/// los tests.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-08"))]
pub(crate) const MONITOR_EVERY: Duration = Duration::from_secs(180);

impl Actor {
    /// Una llamada a una herramienta de Anthill.
    pub(crate) fn anthill_tool(
        &mut self,
        id: &ConversacionId,
        role: Role,
        tool: &str,
        arguments: &Value,
    ) -> CommandResult {
        if !matches!(role, Role::AnthillCoordinator | Role::AnthillWorker) {
            return tool_error(texts::E01);
        }
        // De las cuatro, solo `anthill` responde: las demás son de las fases 5 y 6.
        if tool != "anthill" {
            return tool_error("Aún no disponible.");
        }
        let Some(action) = text_arg(arguments, "action") else {
            return tool_error(texts::E02);
        };
        match action {
            "models" => {
                let modelos = self.anthill_models(id);
                let keys: Vec<String> = modelos.iter().map(board::model_key).collect();
                let default = keys.first().cloned();
                tool_result(
                    json!({
                        "models": keys,
                        "default": default,
                        "note": "Solo estos modelos. Sin model, add usa default.",
                    })
                    .to_string(),
                )
            }
            "status" | "add" | "model" | "kill" | "title" => tool_error("Aún no disponible."),
            other => tool_error(&texts::e03(other)),
        }
    }

    /// Los modelos de worker que puede dar el coordinador: si la conversación es un worker, los de la
    /// conversación de su coordinador (`hormiguero.0` es su id).
    fn anthill_models(&self, id: &ConversacionId) -> Vec<ModeloWorker> {
        let Some(state) = self.conversations.get(id) else {
            return Vec::new();
        };
        let conversacion = &state.info.conversacion;
        match &conversacion.hormiga {
            Some(hormiga) => self
                .conversations
                .get(&ConversacionId(hormiga.hormiguero.0.clone()))
                .map(|state| state.info.conversacion.anthill.modelos.clone())
                .unwrap_or_default(),
            None => conversacion.anthill.modelos.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{
        MAX_NAME_CHARS, MAX_POST_BYTES, MAX_POSTS_PER_MINUTE, MAX_WORKERS, MONITOR_EVERY,
        READ_LIMIT_DEFAULT, READ_LIMIT_MAX,
    };

    #[test]
    fn the_limits_are_the_ones_in_the_guide() {
        assert_eq!(MAX_WORKERS, 8);
        assert_eq!(MAX_POST_BYTES, 16 * 1024);
        assert_eq!(MAX_NAME_CHARS, 24);
        assert_eq!(MAX_POSTS_PER_MINUTE, 30);
        assert_eq!(READ_LIMIT_DEFAULT, 20);
        assert_eq!(READ_LIMIT_MAX, 200);
        assert_eq!(MONITOR_EVERY, Duration::from_secs(180));
    }
}
