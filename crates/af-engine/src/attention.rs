//! A qué hay que atender: qué conversaciones están sin ver, quién mira y cuándo avisar.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use af_core::ipc::{Aviso, Avisos, CommandResult, CoreEvent, ErrorCode, TurnState};
use af_core::model::ConversacionId;

use crate::{Actor, internal};

const NOTICES_KEY: &str = "avisos";
/// Un mismo aviso de una conversación, como mucho una vez en este tiempo.
const REPEAT_AFTER: Duration = Duration::from_secs(3);

/// Lo que dice cada ventana.
#[derive(Debug, Default)]
pub(crate) struct Attention {
    clients: HashMap<u64, (Option<ConversacionId>, bool)>,
    last_notice: HashMap<(ConversacionId, &'static str), Instant>,
    pub avisos: Avisos,
}

impl Actor {
    pub(crate) fn load_attention(&mut self) {
        if let Some(avisos) = self
            .storage
            .setting(NOTICES_KEY)
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str(&text).ok())
        {
            self.attention.avisos = avisos;
        }
    }

    /// Si alguna ventana tiene el foco.
    fn window_focused(&self) -> bool {
        self.attention.clients.values().any(|(_, focused)| *focused)
    }

    /// Si la estás mirando: seleccionada, en una ventana con foco.
    pub(crate) fn being_watched(&self, id: &ConversacionId) -> bool {
        self.attention
            .clients
            .values()
            .any(|(selected, focused)| *focused && selected.as_ref() == Some(id))
    }

    pub(crate) fn set_focus(
        &mut self,
        client: u64,
        conversation: Option<ConversacionId>,
        focused: bool,
    ) -> CommandResult {
        self.attention
            .clients
            .insert(client, (conversation, focused));
        CommandResult::Done
    }

    pub(crate) fn client_gone(&mut self, client: u64) -> CommandResult {
        self.attention.clients.remove(&client);
        CommandResult::Done
    }

    pub(crate) fn set_unseen(&mut self, id: &ConversacionId, unseen: bool) {
        let Some(state) = self.conversations.get_mut(id) else {
            return;
        };
        if state.info.conversacion.sin_ver == unseen {
            return;
        }
        state.info.conversacion.sin_ver = unseen;
        let info = state.info.clone();
        self.save_conversation(id);
        self.emit(CoreEvent::ConversationChanged { info });
    }

    pub(crate) fn mark_seen(&mut self, id: &ConversacionId) -> CommandResult {
        if !self.conversations.contains_key(id) {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        }
        self.set_unseen(id, false);
        CommandResult::Done
    }

    /// Si hay alguna ventana conectada.
    pub(crate) fn has_window(&self) -> bool {
        !self.attention.clients.is_empty()
    }

    /// Escribir algo nuevo es haberla visto.
    pub(crate) fn seen_by_writing(&mut self, id: &ConversacionId) {
        self.set_unseen(id, false);
    }

    /// Un enlace pide esta conversación. Si hay una ventana, se lo dice; si no, la abrirá quien pregunta.
    pub(crate) fn reveal(&mut self, id: ConversacionId) -> CommandResult {
        let handled = !self.attention.clients.is_empty() && self.conversations.contains_key(&id);
        if handled {
            self.emit(CoreEvent::RevealRequested { conversation: id });
        }
        CommandResult::Revealed { handled }
    }

    pub(crate) fn set_notices(&mut self, avisos: Avisos) -> CommandResult {
        let text = match serde_json::to_string(&avisos) {
            Ok(text) => text,
            Err(error) => return internal(&error.to_string()),
        };
        if let Err(error) = self.storage.set_setting(NOTICES_KEY, Some(&text)) {
            return internal(&error.to_string());
        }
        self.attention.avisos = avisos;
        self.emit(CoreEvent::NoticesChanged { avisos });
        CommandResult::Done
    }

    /// Un turno terminó: si no la estabas mirando, queda sin ver y se avisa. El de un worker no: su
    /// resultado lo recibe el orquestador, y es ese turno el que te avisa. Tampoco el que termina bien
    /// con un objetivo activo: el aviso lo da el objetivo al asentarse. Y tampoco el del narrador de
    /// un hormiguero (AH-20): publica la vista, que se ve en la pestaña Resumen, y despierta a cada
    /// mensaje, así que marcarlo sería llamar al usuario a cada turno.
    pub(crate) fn note_turn_end(&mut self, id: &ConversacionId, state: &TurnState) {
        if matches!(
            self.role_of(id),
            crate::orchestration::Role::Worker | crate::orchestration::Role::AnthillNarrator
        ) {
            return;
        }
        let (kind, body) = match state {
            // Con un objetivo activo, avisa el objetivo al asentarse, no cada turno.
            TurnState::Idle if self.goal_active(id) => return,
            TurnState::Idle => ("terminado", "Terminó su turno."),
            TurnState::Failed { .. } => ("fallo", "Su turno falló."),
            _ => return,
        };
        if !self.being_watched(id) {
            self.set_unseen(id, true);
        }
        self.notify(id, kind, body.to_owned());
    }

    /// Avisa por el escritorio si ninguna ventana tiene el foco.
    pub(crate) fn notify(&mut self, id: &ConversacionId, kind: &'static str, cuerpo: String) {
        let avisos = self.attention.avisos;
        if !avisos.escritorio || self.window_focused() || !kind_enabled(&avisos, kind) {
            return;
        }
        let Some(sender) = self.config.notices.clone() else {
            return;
        };
        let Some(titulo) = self
            .conversations
            .get(id)
            .map(|state| state.info.conversacion.titulo.clone())
        else {
            return;
        };
        let key = (id.clone(), kind);
        let now = Instant::now();
        if self
            .attention
            .last_notice
            .get(&key)
            .is_some_and(|last| now.duration_since(*last) < REPEAT_AFTER)
        {
            return;
        }
        self.attention.last_notice.insert(key, now);
        let _ = sender.send(Aviso {
            conversation: id.clone(),
            titulo,
            cuerpo,
            sonido: avisos.sonido,
        });
    }
}

/// Si ese tipo de aviso está encendido. Un tipo desconocido siempre avisa.
pub(crate) fn kind_enabled(avisos: &Avisos, kind: &str) -> bool {
    match kind {
        "terminado" => avisos.al_terminar,
        "fallo" => avisos.al_fallar,
        "peticion" => avisos.al_pedir_permiso,
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_filter_respects_settings() {
        let mut avisos = Avisos {
            escritorio: true,
            sonido: false,
            al_terminar: true,
            al_fallar: true,
            al_pedir_permiso: true,
        };

        // Todos encendidos
        assert!(kind_enabled(&avisos, "terminado"));
        assert!(kind_enabled(&avisos, "fallo"));
        assert!(kind_enabled(&avisos, "peticion"));
        assert!(kind_enabled(&avisos, "desconocido"));
        assert!(kind_enabled(&avisos, "objetivo"));

        // Al terminar
        avisos.al_terminar = false;
        assert!(!kind_enabled(&avisos, "terminado"));
        assert!(kind_enabled(&avisos, "fallo"));
        assert!(kind_enabled(&avisos, "peticion"));

        // Al fallar
        avisos.al_terminar = true;
        avisos.al_fallar = false;
        assert!(kind_enabled(&avisos, "terminado"));
        assert!(!kind_enabled(&avisos, "fallo"));
        assert!(kind_enabled(&avisos, "peticion"));

        // Al pedir permiso
        avisos.al_fallar = true;
        avisos.al_pedir_permiso = false;
        assert!(kind_enabled(&avisos, "terminado"));
        assert!(kind_enabled(&avisos, "fallo"));
        assert!(!kind_enabled(&avisos, "peticion"));

        // Tipo desconocido siempre avisa aunque todo esté apagado
        avisos.al_terminar = false;
        avisos.al_fallar = false;
        avisos.al_pedir_permiso = false;
        assert!(kind_enabled(&avisos, "desconocido"));
        assert!(kind_enabled(&avisos, "objetivo"));
        assert!(kind_enabled(&avisos, "cualquier_otro"));
    }
}
