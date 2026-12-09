//! Decoder tolerante del flujo `stream-json` de Claude Code. Sin IO ni reloj.

use std::collections::HashSet;

use af_core::agent::{AgentEvent, StopReason};
use serde_json::Value;

use crate::classify::classify_error;
use crate::driver::Outcome;
use crate::plan_steps::steps_from;

/// El estado de un turno.
#[derive(Debug, Default)]
pub struct Decoder {
    session_id: Option<String>,
    /// Hay texto o razonamiento en trozos que el `assistant` siguiente repetirá entero.
    streamed_text: bool,
    streamed_thinking: bool,
    denied: HashSet<String>,
    outcome: Option<Outcome>,
    assistant_error: Option<String>,
    /// Tokens que ocupaba el contexto en el último `assistant`: su entrada y las dos de caché.
    context_tokens: Option<u64>,
}

fn string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn unrecognized(line: &[u8]) -> AgentEvent {
    AgentEvent::Unrecognized {
        raw: String::from_utf8_lossy(line).into_owned(),
    }
}

impl Decoder {
    /// Un decoder para un turno nuevo.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// El id de sesión, si ya llegó.
    #[must_use]
    pub fn session_id(&self) -> Option<&str> {
        self.session_id.as_deref()
    }

    /// Cómo terminó el turno, si ya llegó su `result`.
    #[must_use]
    pub fn outcome(&self) -> Option<&Outcome> {
        self.outcome.as_ref()
    }

    /// Decodifica una línea de stdout.
    pub fn on_line(&mut self, line: &[u8]) -> Vec<AgentEvent> {
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            return vec![unrecognized(line)];
        };
        match value.get("type").and_then(Value::as_str) {
            Some("system") => self.system(&value, line),
            Some("stream_event") => self.stream_event(&value),
            Some("assistant") => self.assistant(&value),
            Some("user") => self.user(&value),
            Some("result") => self.result(&value),
            Some("rate_limit_event") => value
                .get("rate_limit_info")
                .map(|info| {
                    vec![AgentEvent::Limits {
                        limites: crate::limits::claude(info),
                    }]
                })
                .unwrap_or_default(),
            _ => vec![unrecognized(line)],
        }
    }

    fn system(&mut self, value: &Value, line: &[u8]) -> Vec<AgentEvent> {
        match value.get("subtype").and_then(Value::as_str) {
            Some("init") => {
                let Some(id) = string(value, "session_id") else {
                    return vec![unrecognized(line)];
                };
                self.session_id = Some(id.clone());
                vec![AgentEvent::SessionStarted {
                    session_id: id,
                    session_path: None,
                }]
            }
            // Avisos de la CLI que no aportan nada al transcript.
            Some(
                "status" | "thinking_tokens" | "hook_started" | "hook_response" | "notification",
            ) => Vec::new(),
            Some("permission_denied") => self.denied(
                string(value, "tool_use_id"),
                string(value, "tool_name").unwrap_or_else(|| "unknown".to_owned()),
                string(value, "message"),
            ),
            _ => vec![unrecognized(line)],
        }
    }

    /// Una denegación puede llegar hasta tres veces: solo cuenta la primera de cada llamada.
    fn denied(
        &mut self,
        call_id: Option<String>,
        tool: String,
        detail: Option<String>,
    ) -> Vec<AgentEvent> {
        if let Some(id) = &call_id
            && !self.denied.insert(id.clone())
        {
            return Vec::new();
        }
        vec![AgentEvent::PermissionDenied {
            call_id,
            tool,
            detail,
        }]
    }

    fn stream_event(&mut self, value: &Value) -> Vec<AgentEvent> {
        let delta = value.pointer("/event/delta");
        let kind = delta.and_then(|d| d.get("type")).and_then(Value::as_str);
        match kind {
            Some("text_delta") => {
                let Some(text) = delta.and_then(|d| string(d, "text")) else {
                    return Vec::new();
                };
                self.streamed_text = true;
                vec![AgentEvent::TextDelta { text }]
            }
            Some("thinking_delta") => {
                let Some(text) = delta.and_then(|d| string(d, "thinking")) else {
                    return Vec::new();
                };
                self.streamed_thinking = true;
                vec![AgentEvent::Reasoning { text }]
            }
            // Los marcos del mensaje y la entrada de la herramienta: el `assistant` la trae entera.
            _ => Vec::new(),
        }
    }

    fn assistant(&mut self, value: &Value) -> Vec<AgentEvent> {
        let mut events = Vec::new();
        if let Some(error) = string(value, "error") {
            self.assistant_error = Some(error);
        }
        if let Some(usage) = value.pointer("/message/usage") {
            let tokens: Vec<u64> = [
                "input_tokens",
                "cache_creation_input_tokens",
                "cache_read_input_tokens",
            ]
            .iter()
            .filter_map(|key| usage.get(key).and_then(Value::as_u64))
            .collect();
            if !tokens.is_empty() {
                self.context_tokens = Some(tokens.iter().sum());
            }
        }
        let blocks = value
            .pointer("/message/content")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        for block in blocks {
            match block.get("type").and_then(Value::as_str) {
                Some("text") => {
                    if self.streamed_text {
                        self.streamed_text = false;
                        events.push(AgentEvent::TextEnd);
                    } else if let Some(text) = string(block, "text") {
                        events.push(AgentEvent::Message { text });
                    }
                }
                Some("thinking") => {
                    if self.streamed_thinking {
                        self.streamed_thinking = false;
                    } else if let Some(text) =
                        string(block, "thinking").filter(|text| !text.is_empty())
                    {
                        events.push(AgentEvent::Reasoning { text });
                    }
                }
                Some("tool_use") => {
                    let name = string(block, "name").unwrap_or_default();
                    events.push(AgentEvent::ToolStarted {
                        call_id: string(block, "id").unwrap_or_default(),
                        title: tool_title(&name, block.get("input")),
                        input: block
                            .get("input")
                            .map(ToString::to_string)
                            .unwrap_or_default(),
                    });
                    // La lista de todos es el plan del agente. La llamada se sigue viendo.
                    if name == "TodoWrite"
                        && let Some(todos) = block.pointer("/input/todos")
                    {
                        let pasos = steps_from(todos, &["content"]);
                        if !pasos.is_empty() {
                            events.push(AgentEvent::Plan { pasos });
                        }
                    }
                }
                _ => {}
            }
        }
        events
    }

    fn user(&mut self, value: &Value) -> Vec<AgentEvent> {
        if value.get("isReplay").and_then(Value::as_bool) == Some(true) {
            return Vec::new();
        }
        let mut events = Vec::new();
        let blocks = value
            .pointer("/message/content")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        for block in blocks {
            if block.get("type").and_then(Value::as_str) != Some("tool_result") {
                continue;
            }
            let call_id = string(block, "tool_use_id").unwrap_or_default();
            let is_error = block.get("is_error").and_then(Value::as_bool) == Some(true);
            let content = content_text(block.get("content"));
            if !content.is_empty() {
                events.push(AgentEvent::ToolOutput {
                    call_id: call_id.clone(),
                    chunk: content.clone(),
                });
            }
            events.push(AgentEvent::ToolFinished {
                call_id: call_id.clone(),
                ok: !is_error,
                exit_code: None,
            });
            // Un `is_error` no es por sí solo una denegación: una herramienta puede rechazar sus
            // argumentos.
            if is_error && is_permission_denial(&content) {
                events.extend(self.denied(Some(call_id), "unknown".to_owned(), Some(content)));
            }
        }
        if let Some(path) = value
            .pointer("/tool_use_result/filePath")
            .and_then(Value::as_str)
        {
            let kind = value
                .pointer("/tool_use_result/type")
                .and_then(Value::as_str);
            if matches!(kind, Some("create" | "edit" | "modify" | "delete")) {
                events.push(AgentEvent::FileTouched {
                    path: path.to_owned(),
                });
            }
        }
        events
    }

    fn result(&mut self, value: &Value) -> Vec<AgentEvent> {
        // Un `result` repetido no debe contar dos veces el mismo turno.
        if self.outcome.is_some() {
            return Vec::new();
        }
        let mut events = Vec::new();
        for denial in value
            .get("permission_denials")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            events.extend(self.denied(
                string(denial, "tool_use_id"),
                string(denial, "tool_name").unwrap_or_else(|| "unknown".to_owned()),
                denial.get("tool_input").map(ToString::to_string),
            ));
        }
        let input_tokens = value.pointer("/usage/input_tokens").and_then(Value::as_u64);
        let output_tokens = value
            .pointer("/usage/output_tokens")
            .and_then(Value::as_u64);
        let cost = value.get("total_cost_usd").and_then(Value::as_f64);
        if input_tokens.is_some() || output_tokens.is_some() || cost.is_some() {
            events.push(AgentEvent::Usage {
                input_tokens,
                output_tokens,
                cost_micro_usd: cost.map(|usd| (usd * 1_000_000.0).round() as u64),
                context_tokens: self.context_tokens,
                context_window: value.get("modelUsage").and_then(Value::as_object).and_then(
                    |models| {
                        models
                            .values()
                            .filter_map(|model| model.get("contextWindow").and_then(Value::as_u64))
                            .max()
                    },
                ),
            });
        }
        let final_text = string(value, "result");
        if value.get("is_error").and_then(Value::as_bool) == Some(true) {
            let message = self
                .assistant_error
                .take()
                .filter(|_| final_text.is_none())
                .or_else(|| final_text.clone())
                .or_else(|| string(value, "subtype"))
                .unwrap_or_else(|| "Claude informó de un error".to_owned());
            let kind = classify_error(&message);
            self.outcome = Some(Outcome::Failed {
                kind,
                message: message.clone(),
            });
            events.push(AgentEvent::ProviderError { kind, message });
        } else {
            self.outcome = Some(Outcome::Success);
            events.push(AgentEvent::TurnCompleted {
                final_text,
                stop: StopReason::EndTurn,
            });
        }
        events
    }
}

/// «Permission for this tool use was denied…», «Permission to use Edit has been denied…».
fn is_permission_denial(content: &str) -> bool {
    let text = content.to_ascii_lowercase();
    text.contains("permission") && (text.contains("denied") || text.contains("requires approval"))
}

fn tool_title(name: &str, input: Option<&Value>) -> String {
    let detail = input.and_then(|input| {
        ["file_path", "filePath", "command", "pattern", "url"]
            .iter()
            .find_map(|key| input.get(*key).and_then(Value::as_str))
    });
    match detail {
        Some(detail) => format!("{name}: {detail}"),
        None => name.to_owned(),
    }
}

fn content_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|item| item.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use af_core::agent::ProviderErrorKind;

    use super::*;

    const SIMPLE: &str = include_str!("../../../../fixtures/providers/claude/2.1.286/simple.jsonl");
    const EDIT: &str = include_str!("../../../../fixtures/providers/claude/2.1.286/edit.jsonl");
    const PARTIAL: &str =
        include_str!("../../../../fixtures/providers/claude/2.1.286/partial-messages.jsonl");
    const AUTH: &str =
        include_str!("../../../../fixtures/providers/claude/2.1.286/auth-error.jsonl");
    const RESUME: &str = include_str!("../../../../fixtures/providers/claude/2.1.286/resume.jsonl");

    fn decode(text: &str) -> (Decoder, Vec<AgentEvent>) {
        let mut decoder = Decoder::new();
        let events = text
            .lines()
            .flat_map(|line| decoder.on_line(line.as_bytes()))
            .collect();
        (decoder, events)
    }

    fn kind(event: &AgentEvent) -> String {
        serde_json::to_value(event).unwrap()["type"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    fn line(value: Value) -> Vec<u8> {
        serde_json::to_vec(&value).unwrap()
    }

    #[test]
    fn no_real_fixture_leaves_an_unrecognized_line() {
        for fixture in [SIMPLE, EDIT, PARTIAL, AUTH, RESUME] {
            let (decoder, events) = decode(fixture);
            let unknown: Vec<_> = events
                .iter()
                .filter(|event| matches!(event, AgentEvent::Unrecognized { .. }))
                .collect();
            assert!(unknown.is_empty(), "{unknown:?}");
            assert!(decoder.outcome().is_some());
            assert!(decoder.session_id().is_some());
        }
    }

    #[test]
    fn a_simple_turn_succeeds_with_its_text_and_usage() {
        let (decoder, events) = decode(SIMPLE);
        assert_eq!(decoder.outcome(), Some(&Outcome::Success));
        let kinds: Vec<_> = events.iter().map(kind).collect();
        assert_eq!(kinds[0], "session_started");
        assert!(kinds.contains(&"message".to_owned()));
        assert!(kinds.contains(&"usage".to_owned()));
        assert_eq!(kinds.last().map(String::as_str), Some("turn_completed"));
    }

    #[test]
    fn the_usage_brings_the_context_of_the_last_assistant_and_the_largest_window() {
        let (_, events) = decode(SIMPLE);
        let usage = events
            .iter()
            .find(|event| matches!(event, AgentEvent::Usage { .. }))
            .unwrap();
        let AgentEvent::Usage {
            context_tokens,
            context_window,
            ..
        } = usage
        else {
            unreachable!()
        };
        // El último `assistant` de simple.jsonl: 2 de entrada, 12745 de caché creada y 0 leída.
        assert_eq!(*context_tokens, Some(2 + 12_745));
        assert_eq!(*context_window, Some(1_000_000));
    }

    #[test]
    fn a_tool_shows_title_output_and_result() {
        let (_, events) = decode(EDIT);
        let started = events
            .iter()
            .find(|event| matches!(event, AgentEvent::ToolStarted { .. }))
            .unwrap();
        let AgentEvent::ToolStarted { title, input, .. } = started else {
            unreachable!()
        };
        assert!(title.starts_with("Write: "), "{title}");
        assert!(input.contains("file_path"));
        assert!(
            events
                .iter()
                .any(|e| matches!(e, AgentEvent::ToolOutput { .. }))
        );
        assert!(
            events
                .iter()
                .any(|e| matches!(e, AgentEvent::ToolFinished { ok: true, .. }))
        );
    }

    #[test]
    fn streamed_text_is_not_repeated_by_the_full_message() {
        let (_, events) = decode(PARTIAL);
        assert!(
            events
                .iter()
                .any(|e| matches!(e, AgentEvent::TextDelta { .. }))
        );
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::Message { .. }))
        );
    }

    #[test]
    fn an_auth_error_is_classified_for_the_user() {
        let (decoder, _) = decode(AUTH);
        let Some(Outcome::Failed { kind, .. }) = decoder.outcome() else {
            panic!("{:?}", decoder.outcome());
        };
        assert_eq!(*kind, ProviderErrorKind::Auth);
    }

    #[test]
    fn a_denial_counts_once_however_many_times_it_arrives() {
        let mut decoder = Decoder::new();
        let mut events = decoder.on_line(&line(serde_json::json!({
            "type": "system", "subtype": "permission_denied",
            "tool_name": "Write", "tool_use_id": "t1", "message": "no"
        })));
        events.extend(decoder.on_line(&line(serde_json::json!({
            "type": "user",
            "message": {"content": [{
                "type": "tool_result", "tool_use_id": "t1", "is_error": true,
                "content": "Permission to use Write has been denied"
            }]}
        }))));
        events.extend(decoder.on_line(&line(serde_json::json!({
            "type": "result", "is_error": false, "result": "x",
            "permission_denials": [{"tool_name": "Write", "tool_use_id": "t1", "tool_input": {}}]
        }))));
        let denials = events
            .iter()
            .filter(|e| matches!(e, AgentEvent::PermissionDenied { .. }))
            .count();
        assert_eq!(denials, 1, "{events:?}");
    }

    #[test]
    fn a_tool_error_that_is_not_a_denial_stays_a_tool_error() {
        let mut decoder = Decoder::new();
        let events = decoder.on_line(&line(serde_json::json!({
            "type": "user",
            "message": {"content": [{
                "type": "tool_result", "tool_use_id": "t1", "is_error": true,
                "content": "File not found"
            }]}
        })));
        assert!(
            events
                .iter()
                .any(|e| matches!(e, AgentEvent::ToolFinished { ok: false, .. }))
        );
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::PermissionDenied { .. }))
        );
    }

    #[test]
    fn garbage_is_kept_and_does_not_panic() {
        let mut decoder = Decoder::new();
        for raw in [
            &b"no json"[..],
            b"null",
            b"{\"type\":\"futuro\"}",
            b"\xff\xfe",
        ] {
            assert!(matches!(
                decoder.on_line(raw)[..],
                [AgentEvent::Unrecognized { .. }]
            ));
        }
        assert_eq!(decoder.outcome(), None);
    }

    #[test]
    fn the_notices_measured_in_2_1_296_are_silent() {
        let mut decoder = Decoder::new();
        for subtype in [
            "status",
            "thinking_tokens",
            "hook_started",
            "hook_response",
            "notification",
        ] {
            let events = decoder.on_line(&line(
                serde_json::json!({"type": "system", "subtype": subtype}),
            ));
            assert!(events.is_empty(), "{subtype}: {events:?}");
        }
        let unknown = decoder.on_line(&line(
            serde_json::json!({"type": "system", "subtype": "futuro"}),
        ));
        assert!(matches!(unknown[..], [AgentEvent::Unrecognized { .. }]));
    }

    #[test]
    fn a_repeated_result_is_ignored() {
        let mut decoder = Decoder::new();
        let result = line(serde_json::json!({"type": "result", "is_error": false, "result": "x"}));
        assert!(!decoder.on_line(&result).is_empty());
        assert!(decoder.on_line(&result).is_empty());
    }

    #[test]
    fn a_todo_write_is_a_tool_and_the_plan_of_the_agent() {
        // Forma según la documentación de la CLI: sin fixture real.
        let raw = r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"toolu_1","name":"TodoWrite","input":{"todos":[{"content":"Leer el código","status":"completed","activeForm":"Leyendo el código"},{"content":"Escribir el cambio","status":"in_progress","activeForm":"Escribiendo el cambio"},{"content":"Probar","status":"pending","activeForm":"Probando"}]}}]}}"#;
        let events = Decoder::new().on_line(raw.as_bytes());
        assert!(matches!(
            &events[0],
            AgentEvent::ToolStarted { call_id, .. } if call_id == "toolu_1"
        ));
        let AgentEvent::Plan { pasos } = &events[1] else {
            panic!("{events:?}");
        };
        assert_eq!(
            pasos
                .iter()
                .map(|paso| (paso.texto.as_str(), paso.estado))
                .collect::<Vec<_>>(),
            [
                ("Leer el código", af_core::model::EstadoPaso::Hecho),
                ("Escribir el cambio", af_core::model::EstadoPaso::EnCurso),
                ("Probar", af_core::model::EstadoPaso::Pendiente),
            ]
        );
    }

    #[test]
    fn a_todo_write_without_steps_is_only_a_tool() {
        let raw = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t","name":"TodoWrite","input":{"todos":"nada"}}]}}"#;
        let events = Decoder::new().on_line(raw.as_bytes());
        assert!(matches!(events[..], [AgentEvent::ToolStarted { .. }]));
    }
}
