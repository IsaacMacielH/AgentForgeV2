//! El formato normalizado que escribe `fake-agent`, una línea JSON por evento.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::model::{ComandoProveedor, LimiteUso, PasoPlan};

/// Por qué terminó un turno.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum StopReason {
    /// El agente terminó por su cuenta.
    EndTurn,
    /// Se canceló.
    Cancelled,
}

/// Qué tipo de fallo informó el proveedor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ProviderErrorKind {
    /// Falta iniciar sesión o la credencial no vale.
    Auth,
    /// Se alcanzó un límite de uso.
    RateLimit,
    /// El servicio está sobrecargado.
    Overloaded,
    /// Fallo de red.
    Network,
    /// La CLI no habló como se esperaba.
    Protocol,
    /// Cualquier otro.
    Other,
}

/// Un evento del agente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum AgentEvent {
    /// La sesión empezó.
    SessionStarted {
        /// Identificador que da el agente.
        session_id: String,
        /// Ruta en disco de la sesión, si el protocolo la anuncia (Codex: `thread.path`, PP-08).
        #[serde(default)]
        session_path: Option<String>,
    },
    /// Un trozo de texto.
    TextDelta {
        /// El texto.
        text: String,
    },
    /// Terminó el texto en trozos: lo siguiente es otro bloque.
    TextEnd,
    /// Un mensaje completo.
    Message {
        /// El texto.
        text: String,
    },
    /// Un trozo de razonamiento.
    Reasoning {
        /// El texto.
        text: String,
    },
    /// Una herramienta empezó.
    ToolStarted {
        /// Identificador de la llamada.
        call_id: String,
        /// Título.
        title: String,
        /// Entrada, en JSON. Vacía si no se conoce.
        #[serde(default)]
        input: String,
    },
    /// Salida de una herramienta.
    ToolOutput {
        /// Identificador de la llamada.
        call_id: String,
        /// El trozo de salida.
        chunk: String,
    },
    /// Una herramienta terminó.
    ToolFinished {
        /// Identificador de la llamada.
        call_id: String,
        /// Si fue bien.
        ok: bool,
        /// Código de salida.
        exit_code: Option<i32>,
    },
    /// Un archivo cambiado.
    FileTouched {
        /// Ruta que informó el agente.
        path: String,
    },
    /// La CLI denegó una herramienta.
    PermissionDenied {
        /// Identificador de la llamada, si lo trae.
        call_id: Option<String>,
        /// Herramienta.
        tool: String,
        /// Detalle.
        detail: Option<String>,
    },
    /// Consumo del turno.
    Usage {
        /// Tokens de entrada.
        #[ts(type = "number | null")]
        input_tokens: Option<u64>,
        /// Tokens de salida.
        #[ts(type = "number | null")]
        output_tokens: Option<u64>,
        /// Coste, en milésimas de céntimo de dólar. Se guarda entero para que el evento sea `Eq`.
        #[serde(default)]
        #[ts(type = "number | null")]
        cost_micro_usd: Option<u64>,
        /// Tokens que ocupaba la ventana de contexto en la última llamada al modelo.
        #[serde(default)]
        #[ts(type = "number | null")]
        context_tokens: Option<u64>,
        /// Tamaño de la ventana de contexto del modelo.
        #[serde(default)]
        #[ts(type = "number | null")]
        context_window: Option<u64>,
    },
    /// Lo que dijo la CLI de sus límites de uso.
    Limits {
        /// Los límites.
        limites: Vec<LimiteUso>,
    },
    /// El plan que lleva el agente, entero: sustituye al anterior.
    Plan {
        /// Los pasos.
        pasos: Vec<PasoPlan>,
    },
    /// El turno terminó.
    TurnCompleted {
        /// El texto final, si lo hay.
        final_text: Option<String>,
        /// Por qué terminó.
        stop: StopReason,
    },
    /// Un error del agente.
    Error {
        /// La descripción.
        message: String,
    },
    /// Un error clasificado del proveedor.
    ProviderError {
        /// Tipo.
        kind: ProviderErrorKind,
        /// Descripción.
        message: String,
    },
    /// El catálogo de comandos y skills que anuncia el proveedor (`PP-04`): sustituye al anterior.
    AvailableCommands {
        /// Los comandos.
        commands: Vec<ComandoProveedor>,
    },
    /// Una línea que el decoder no reconoce. Nunca se pierde en silencio.
    Unrecognized {
        /// La línea.
        raw: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_event_is_tagged_by_type() {
        let event = AgentEvent::TextDelta {
            text: "Hola".into(),
        };
        let json = serde_json::to_string(&event).unwrap();
        assert_eq!(json, r#"{"type":"text_delta","text":"Hola"}"#);
        assert_eq!(serde_json::from_str::<AgentEvent>(&json).unwrap(), event);
    }

    #[test]
    fn an_unknown_type_is_rejected() {
        assert!(serde_json::from_str::<AgentEvent>(r#"{"type":"futuro"}"#).is_err());
    }
}
