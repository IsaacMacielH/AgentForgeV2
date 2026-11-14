//! Objetivos de sesión: una conversación guarda el estado final que el agente debe alcanzar, con su
//! presupuesto de tokens y sus contadores. Aquí se fija, se pausa, se reanuda y se quita; el bucle
//! que audita y continúa solo es de OC-27.

use af_core::ipc::{CommandResult, ErrorCode};
use af_core::model::{ConversacionId, EstadoObjetivo, Objetivo};

use crate::{Actor, now_ms};

/// Tope de continuaciones de un objetivo nuevo.
pub(crate) const MAX_CONTINUATIONS: u32 = 25;
const MAX_GOAL_CHARS: usize = 5000;

fn error(code: ErrorCode, message: &str) -> CommandResult {
    CommandResult::Error {
        code,
        message: message.to_owned(),
    }
}

fn not_found() -> CommandResult {
    error(ErrorCode::NotFound, "la conversación no existe")
}

fn no_goal() -> CommandResult {
    error(ErrorCode::BadRequest, "la conversación no tiene objetivo")
}

fn no_auxiliary() -> CommandResult {
    error(
        ErrorCode::ProviderMissing,
        "Los objetivos necesitan un modelo auxiliar: elígelo en Ajustes → Proveedores.",
    )
}

impl Actor {
    /// `Command::SetGoal`: fija el objetivo de la conversación y sustituye al que hubiera.
    pub(crate) fn set_goal(
        &mut self,
        id: &ConversacionId,
        texto: String,
        presupuesto: Option<u64>,
    ) -> CommandResult {
        let Some(state) = self.conversations.get(id) else {
            return not_found();
        };
        if state.info.conversacion.tarea.is_some() {
            return error(
                ErrorCode::BadRequest,
                "un worker no tiene objetivo: lo lleva su orquestador",
            );
        }
        let trimmed = texto.trim();
        if trimmed.is_empty() {
            return error(ErrorCode::BadRequest, "el objetivo no puede quedar vacío");
        }
        if trimmed.chars().count() > MAX_GOAL_CHARS {
            return error(
                ErrorCode::BadRequest,
                &format!("el objetivo admite {MAX_GOAL_CHARS} caracteres como máximo"),
            );
        }
        if presupuesto == Some(0) {
            return error(
                ErrorCode::BadRequest,
                "el presupuesto de tokens debe ser mayor que 0",
            );
        }
        if !self.aux_available() {
            return no_auxiliary();
        }
        let objetivo = Objetivo {
            texto,
            estado: EstadoObjetivo::Activo,
            presupuesto_tokens: presupuesto,
            tokens_usados: 0,
            continuaciones: 0,
            max_continuaciones: MAX_CONTINUATIONS,
            atascos: 0,
            fallos_auditoria: 0,
            auditando: false,
            nota: None,
            creado_ms: now_ms(),
        };
        if let Some(state) = self.conversations.get_mut(id) {
            state.info.conversacion.objetivo = Some(objetivo);
        }
        self.announce(id);
        CommandResult::Done
    }

    /// `Command::PauseGoal`: pausa el objetivo y detiene el turno en curso o en cola.
    pub(crate) fn pause_goal(&mut self, id: &ConversacionId) -> CommandResult {
        let Some(state) = self.conversations.get(id) else {
            return not_found();
        };
        let Some(objetivo) = &state.info.conversacion.objetivo else {
            return no_goal();
        };
        if objetivo.estado != EstadoObjetivo::Activo {
            return error(ErrorCode::BadRequest, "el objetivo no está activo");
        }
        let busy = state.info.turn.is_busy();
        // Primero se pausa: así `cancel_turn` ya lo encuentra parado y no vuelve a hacerlo.
        self.update_goal(id, |objetivo| {
            objetivo.estado = EstadoObjetivo::Pausado;
            objetivo.auditando = false;
            objetivo.nota = Some("Pausado por ti.".to_owned());
        });
        if busy {
            let _ = self.cancel_turn(id);
        }
        CommandResult::Done
    }

    /// `Command::ResumeGoal`: reanuda un objetivo pausado, bloqueado o sin presupuesto.
    pub(crate) fn resume_goal(&mut self, id: &ConversacionId) -> CommandResult {
        let Some(state) = self.conversations.get(id) else {
            return not_found();
        };
        let Some(objetivo) = &state.info.conversacion.objetivo else {
            return no_goal();
        };
        match objetivo.estado {
            EstadoObjetivo::Activo => {
                return error(ErrorCode::BadRequest, "el objetivo ya está activo");
            }
            EstadoObjetivo::Cumplido => {
                return error(ErrorCode::BadRequest, "el objetivo ya está cumplido");
            }
            EstadoObjetivo::Pausado
            | EstadoObjetivo::Bloqueado
            | EstadoObjetivo::SinPresupuesto => {}
        }
        if !self.aux_available() {
            return no_auxiliary();
        }
        if objetivo.estado == EstadoObjetivo::SinPresupuesto
            && objetivo
                .presupuesto_tokens
                .is_some_and(|presupuesto| objetivo.tokens_usados >= presupuesto)
        {
            return error(
                ErrorCode::BadRequest,
                "Sube el presupuesto antes de reanudar.",
            );
        }
        let at_cap = objetivo.estado == EstadoObjetivo::Bloqueado
            && objetivo.continuaciones >= objetivo.max_continuaciones;
        self.update_goal(id, |objetivo| {
            objetivo.estado = EstadoObjetivo::Activo;
            objetivo.atascos = 0;
            objetivo.fallos_auditoria = 0;
            objetivo.nota = None;
            if at_cap {
                objetivo.max_continuaciones += MAX_CONTINUATIONS;
            }
        });
        CommandResult::Done
    }

    /// `Command::ClearGoal`: quita el objetivo. No detiene el turno en curso.
    pub(crate) fn clear_goal(&mut self, id: &ConversacionId) -> CommandResult {
        let Some(state) = self.conversations.get_mut(id) else {
            return not_found();
        };
        if state.info.conversacion.objetivo.take().is_none() {
            return no_goal();
        }
        self.announce(id);
        CommandResult::Done
    }

    /// Cambia el objetivo con `change`, guarda y anuncia. No hace nada si no hay objetivo.
    pub(crate) fn update_goal(&mut self, id: &ConversacionId, change: impl FnOnce(&mut Objetivo)) {
        let Some(objetivo) = self
            .conversations
            .get_mut(id)
            .and_then(|state| state.info.conversacion.objetivo.as_mut())
        else {
            return;
        };
        change(objetivo);
        self.announce(id);
    }

    /// Pone el objetivo en `Pausado` con esa nota, si estaba `Activo`.
    pub(crate) fn pause_goal_with(&mut self, id: &ConversacionId, nota: &str) {
        let active = self
            .conversations
            .get(id)
            .and_then(|state| state.info.conversacion.objetivo.as_ref())
            .is_some_and(|objetivo| objetivo.estado == EstadoObjetivo::Activo);
        if !active {
            return;
        }
        self.update_goal(id, |objetivo| {
            objetivo.estado = EstadoObjetivo::Pausado;
            objetivo.auditando = false;
            objetivo.nota = Some(nota.to_owned());
        });
    }

    /// Al arrancar: todo objetivo `Activo` pasa a `Pausado`.
    pub(crate) fn pause_goals_at_start(&mut self) {
        let mut paused = Vec::new();
        for (id, state) in &mut self.conversations {
            if let Some(objetivo) = state.info.conversacion.objetivo.as_mut()
                && objetivo.estado == EstadoObjetivo::Activo
            {
                objetivo.estado = EstadoObjetivo::Pausado;
                objetivo.auditando = false;
                objetivo.nota =
                    Some("AgentForge se reinició: reanúdalo cuando quieras.".to_owned());
                paused.push(id.clone());
            }
        }
        for id in paused {
            self.save_conversation(&id);
        }
    }
}
