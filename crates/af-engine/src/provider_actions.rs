//! Acciones estructuradas del proveedor (`PP-06`): el despacho de `RunProviderAction`.
//!
//! Codex las ejecuta por métodos JSON-RPC tipados de `app-server` (`thread/compact/start`,
//! `review/start`, `thread/revert`, `D1`); Claude y OpenCode las reciben como texto `/comando`
//! porque así las acepta su protocolo. `/undo` fuera de Codex no tiene equivalente: se remite
//! a la snapshot propia de AgentForge. `/fork` no pasa por aquí: es la bifurcación local.

use af_core::ipc::{AccionProveedor, CommandResult, CoreEvent, ErrorCode, TurnState};
use af_core::model::{Autor, ConversacionId, Mensaje, MensajeId, OrigenComando, Parte};
use af_providers::manifest::Familia;

use crate::{Actor, now_ms, title_from};

fn error(code: ErrorCode, message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        code,
        message: message.into(),
    }
}

/// El argumento de la acción, sin espacios sobrantes; vacío cuenta como ausencia.
fn trimmed(arg: &Option<String>) -> Option<String> {
    arg.as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// `/comando` con su argumento detrás, si lo trae.
fn command_text(command: &str, arg: &Option<String>) -> String {
    match trimmed(arg) {
        Some(arg) => format!("{command} {arg}"),
        None => command.to_owned(),
    }
}

/// El rechazo de `/undo` fuera de Codex: no hay método del proveedor, y la snapshot sí revierte.
fn undo_refused() -> CommandResult {
    error(
        ErrorCode::BadRequest,
        "Para revertir el último turno, usa Deshacer o Restaurar snapshot de AgentForge.",
    )
}

impl Actor {
    /// `Command::RunProviderAction`: una operación sobre la sesión del proveedor activo.
    pub(crate) async fn run_provider_action(
        &mut self,
        id: ConversacionId,
        action: AccionProveedor,
    ) -> CommandResult {
        let Some((turn, hormiga, provider_session)) = self.conversations.get(&id).map(|state| {
            (
                state.info.turn.clone(),
                state.info.conversacion.hormiga.is_some(),
                state.provider_session.clone(),
            )
        }) else {
            return error(ErrorCode::NotFound, "la conversación no existe");
        };
        if self.tui_of(&id).is_some() {
            return error(
                ErrorCode::TurnInProgress,
                "su terminal está abierta: ciérrala para seguir aquí",
            );
        }
        if hormiga {
            return error(
                ErrorCode::BadRequest,
                "el hilo de un worker es de solo lectura",
            );
        }
        if turn.is_busy() || turn == TurnState::WaitingDecision || self.turns.contains_key(&id) {
            return error(
                ErrorCode::TurnInProgress,
                "ya hay un turno en curso en esta conversación",
            );
        }
        let Some(manifest) = self.manifest_of(&id) else {
            return error(
                ErrorCode::ProviderMissing,
                "la conversación no tiene un agente elegido",
            );
        };
        match manifest.familia {
            Familia::CodexAppServer => self.run_codex_action(id, action, provider_session),
            _ if matches!(action, AccionProveedor::UndoTurn) => undo_refused(),
            Familia::ClaudeStreamJson => match action {
                AccionProveedor::Compact { instructions } => {
                    self.send_provider_text(id, command_text("/compact", &instructions))
                        .await
                }
                AccionProveedor::Review { target } => {
                    // Precisión 5: sin `/code-review` en el catálogo descubierto no se envía a ciegas.
                    if !self
                        .provider_command_names(&id)
                        .iter()
                        .any(|name| name == "code-review")
                    {
                        return error(
                            ErrorCode::BadRequest,
                            "El catálogo de Claude no incluye /code-review: \
                             no se puede revisar desde aquí.",
                        );
                    }
                    self.send_provider_text(id, command_text("/code-review", &target))
                        .await
                }
                AccionProveedor::UndoTurn => undo_refused(),
            },
            Familia::Acp => match action {
                AccionProveedor::Compact { instructions } => {
                    self.send_provider_text(id, command_text("/compact", &instructions))
                        .await
                }
                AccionProveedor::Review { target } => {
                    self.send_provider_text(id, command_text("/review", &target))
                        .await
                }
                AccionProveedor::UndoTurn => undo_refused(),
            },
            Familia::HeadlessNdjson => error(
                ErrorCode::BadRequest,
                format!(
                    "{} no admite esta acción desde AgentForge.",
                    manifest.nombre
                ),
            ),
        }
    }

    /// El turno de texto de Claude y OpenCode, con el origen del proveedor (`PP-06`).
    async fn send_provider_text(&mut self, id: ConversacionId, text: String) -> CommandResult {
        self.send_message(id, text, Vec::new(), Some(OrigenComando::Proveedor))
            .await
    }

    /// La acción en Codex: un turno especial con su operación RPC, sin texto `/comando` al modelo.
    fn run_codex_action(
        &mut self,
        id: ConversacionId,
        action: AccionProveedor,
        provider_session: Option<String>,
    ) -> CommandResult {
        let (display, operation) = match &action {
            AccionProveedor::Compact { instructions } => {
                if provider_session.is_none() {
                    return error(
                        ErrorCode::BadRequest,
                        "Aún no hay ningún turno en esta conversación.",
                    );
                }
                (
                    command_text("/compact", instructions),
                    af_providers::codex::CodexOperation::Compact,
                )
            }
            AccionProveedor::Review { target } => (
                command_text("/review", target),
                af_providers::codex::CodexOperation::Review {
                    target: trimmed(target),
                },
            ),
            AccionProveedor::UndoTurn => {
                if provider_session.is_none() {
                    return error(
                        ErrorCode::BadRequest,
                        "Aún no hay ningún turno en esta conversación.",
                    );
                }
                (
                    "/undo".to_owned(),
                    af_providers::codex::CodexOperation::RevertLastTurn,
                )
            }
        };
        // El mensaje del usuario deja constancia de la acción, como un `/comando` enviado.
        let new_id = MensajeId(self.next_id("m"));
        let Some(state) = self.conversations.get_mut(&id) else {
            return error(ErrorCode::NotFound, "la conversación no existe");
        };
        let mut ask_title = false;
        if state.last_message.is_none() && !state.info.conversacion.titulo_manual {
            state.info.conversacion.titulo = title_from(&display);
            ask_title = true;
        }
        let user = Mensaje {
            id: new_id.clone(),
            parent_id: state.last_message.clone(),
            autor: Autor::Usuario,
            partes: vec![Parte::Text {
                texto: display.clone(),
            }],
            creado_ms: now_ms(),
            uso: None,
        };
        state.last_message = Some(new_id);
        state.fallback_used = false;
        state.info.conversacion.resumen = None;
        state.info.conversacion.sugerencia = None;
        if state.info.conversacion.tarea.is_none() {
            state.info.conversacion.en_curso = true;
        }
        self.announce(&id);
        self.drop_pending(&id, "El usuario siguió con otra cosa.");
        self.seen_by_writing(&id);
        self.flush();
        self.save_message(&id, &user);
        self.index_message(&id, &user);
        self.emit(CoreEvent::MessageChanged {
            conversation: id.clone(),
            message: user,
        });
        let result = self.request_turn_operation(
            id.clone(),
            Vec::new(),
            display.clone(),
            Vec::new(),
            operation,
            Vec::new(),
        );
        if ask_title {
            self.request_title(&id, &display);
        }
        result
    }
}
