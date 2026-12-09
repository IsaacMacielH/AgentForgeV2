//! `agy -p=`: una línea NDJSON por stdin y eventos NDJSON por stdout. Puro.
//!
//! `init` trae la conversación, cada `step_update` actualiza un paso y `result` cierra el turno. El uso del
//! `result` es acumulado, así que se cuenta paso a paso. El código de salida no clasifica nada: `SUCCESS`
//! puede venir vacío.

use std::collections::HashSet;

use af_core::agent::{AgentEvent, StopReason};
use serde_json::{Value, json};

use crate::classify::classify_error;
use crate::driver::{Action, Outcome};

/// El estado de un turno.
#[derive(Debug)]
pub struct NdjsonDriver {
    prompt: Vec<u8>,
    session: Option<String>,
    started: HashSet<u64>,
    finished: HashSet<u64>,
    counted: HashSet<u64>,
    text_open: bool,
    outcome: Option<Outcome>,
}

fn event(event: AgentEvent) -> Action {
    Action::Event(event)
}

fn unrecognized(raw: &[u8]) -> Action {
    event(AgentEvent::Unrecognized {
        raw: String::from_utf8_lossy(raw).into_owned(),
    })
}

fn first<'a>(params: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| params.get(*key)?.as_str())
}

/// El nombre que usa el transcript, y el detalle que lo acompaña.
fn title_of(name: &str, params: &Value) -> String {
    let path = || first(params, &["TargetFile", "AbsolutePath", "DirectoryPath"]);
    let (tool, detail) = match name {
        "run_command" => ("Bash".to_owned(), first(params, &["CommandLine"])),
        "view_file" | "list_dir" => ("Read".to_owned(), path()),
        "write_to_file"
        | "replace_file_content"
        | "multi_replace_file_content"
        | "sed_file"
        | "notebook_edit" => ("Edit".to_owned(), path()),
        "grep_search" | "find_by_name" => ("Grep".to_owned(), first(params, &["Query"])),
        "read_url_content" | "search_web" => ("WebFetch".to_owned(), first(params, &["Query"])),
        "call_mcp_tool" => (
            format!(
                "mcp__{}__{}",
                first(params, &["ServerName"]).unwrap_or("?"),
                first(params, &["ToolName"]).unwrap_or("?")
            ),
            None,
        ),
        other => (other.to_owned(), None),
    };
    match detail {
        Some(detail) => format!("{tool}: {detail}"),
        None => tool,
    }
}

impl NdjsonDriver {
    /// Un turno nuevo. El prompt viaja por stdin, nunca por el argv.
    #[must_use]
    pub fn new(prompt: &str) -> Self {
        let mut line = json!({"event": "user", "message": {"content": prompt}}).to_string();
        line.push('\n');
        Self {
            prompt: line.into_bytes(),
            session: None,
            started: HashSet::new(),
            finished: HashSet::new(),
            counted: HashSet::new(),
            text_open: false,
            outcome: None,
        }
    }

    /// Cómo terminó el turno, si ya se sabe.
    #[must_use]
    pub fn outcome(&self) -> Option<&Outcome> {
        self.outcome.as_ref()
    }

    /// Lo primero: el prompt, y cerrar stdin.
    pub fn start(&mut self) -> Vec<Action> {
        vec![
            Action::Write(std::mem::take(&mut self.prompt)),
            Action::CloseStdin,
        ]
    }

    fn session_id(&mut self, value: &Value) -> Vec<Action> {
        let Some(id) = value.get("conversation_id").and_then(Value::as_str) else {
            return Vec::new();
        };
        if self.session.as_deref() == Some(id) || id.is_empty() {
            return Vec::new();
        }
        self.session = Some(id.to_owned());
        vec![event(AgentEvent::SessionStarted {
            session_id: id.to_owned(),
            session_path: None,
        })]
    }

    fn response_step(&mut self, update: &Value, index: u64, state: &str) -> Vec<Action> {
        let mut actions = Vec::new();
        if let Some(text) = update
            .get("text_delta")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
        {
            self.text_open = true;
            actions.push(event(AgentEvent::TextDelta {
                text: text.to_owned(),
            }));
        }
        if state != "DONE" {
            return actions;
        }
        if std::mem::take(&mut self.text_open) {
            actions.push(event(AgentEvent::TextEnd));
        }
        if let Some(usage) = update.get("usage").filter(|_| self.counted.insert(index)) {
            let tokens = |key: &str| usage.get(key).and_then(Value::as_u64);
            actions.push(event(AgentEvent::Usage {
                input_tokens: tokens("input_tokens"),
                output_tokens: tokens("output_tokens"),
                cost_micro_usd: None,
                context_tokens: None,
                context_window: None,
            }));
        }
        actions
    }

    fn tool_step(&mut self, update: &Value, index: u64, state: &str) -> Vec<Action> {
        let info = update.get("tool_info").unwrap_or(&Value::Null);
        let name = update
            .get("tool_name")
            .and_then(Value::as_str)
            .or_else(|| info.get("name").and_then(Value::as_str))
            .unwrap_or("herramienta");
        let params = info.get("parameters").unwrap_or(&Value::Null);
        let id = format!("step-{index}");
        let mut actions = Vec::new();
        if self.started.insert(index) {
            actions.push(event(AgentEvent::ToolStarted {
                call_id: id.clone(),
                title: title_of(name, params),
                input: params.to_string(),
            }));
        }
        if !matches!(state, "DONE" | "ERROR") || !self.finished.insert(index) {
            return actions;
        }
        let error = info.pointer("/error/message").and_then(Value::as_str);
        if let Some(output) = info
            .get("output")
            .and_then(Value::as_str)
            .or(error)
            .filter(|output| !output.is_empty())
        {
            actions.push(event(AgentEvent::ToolOutput {
                call_id: id.clone(),
                chunk: output.to_owned(),
            }));
        }
        let ok = state == "DONE";
        actions.push(event(AgentEvent::ToolFinished {
            call_id: id,
            ok,
            exit_code: None,
        }));
        let edits = matches!(
            name,
            "write_to_file" | "replace_file_content" | "multi_replace_file_content" | "sed_file"
        );
        if ok
            && edits
            && let Some(path) = first(params, &["TargetFile"])
        {
            actions.push(event(AgentEvent::FileTouched {
                path: path.to_owned(),
            }));
        }
        actions
    }

    fn on_step(&mut self, update: &Value, raw: &[u8]) -> Vec<Action> {
        let mut actions = self.session_id(update);
        let index = update.get("step_index").and_then(Value::as_u64);
        let state = update.get("state").and_then(Value::as_str);
        let kind = update.get("step_type").and_then(Value::as_str);
        let (Some(index), Some(state), Some(kind)) = (index, state, kind) else {
            actions.push(unrecognized(raw));
            return actions;
        };
        match kind {
            "agent_response" => actions.extend(self.response_step(update, index, state)),
            "tool" => actions.extend(self.tool_step(update, index, state)),
            // Pasos internos que no aportan nada al transcript.
            "user_input" | "unknown" | "system_message" => {}
            _ => actions.push(unrecognized(raw)),
        }
        actions
    }

    fn on_result(&mut self, result: &Value) -> Vec<Action> {
        let mut actions = self.session_id(result);
        if std::mem::take(&mut self.text_open) {
            actions.push(event(AgentEvent::TextEnd));
        }
        for action in result
            .get("denied_actions")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            actions.push(event(AgentEvent::PermissionDenied {
                call_id: None,
                tool: first(action, &["display_name", "action"])
                    .unwrap_or("una acción")
                    .to_owned(),
                detail: None,
            }));
        }
        if result.get("status").and_then(Value::as_str) == Some("SUCCESS") {
            self.outcome = Some(Outcome::Success);
            actions.push(event(AgentEvent::TurnCompleted {
                final_text: None,
                stop: StopReason::EndTurn,
            }));
            return actions;
        }
        let message = first(result, &["error"])
            .filter(|message| !message.is_empty())
            .unwrap_or("Agy informó de un error")
            .to_owned();
        let kind = classify_error(&message);
        self.outcome = Some(Outcome::Failed {
            kind,
            message: message.clone(),
        });
        actions.push(event(AgentEvent::ProviderError { kind, message }));
        actions
    }

    /// Una línea de su salida.
    pub fn on_line(&mut self, raw: &[u8]) -> Vec<Action> {
        let Ok(value) = serde_json::from_slice::<Value>(raw) else {
            return vec![unrecognized(raw)];
        };
        match value.get("event").and_then(Value::as_str) {
            Some("init") => self.session_id(&value),
            Some("step_update") => value
                .get("step_update")
                .map(|update| self.on_step(update, raw))
                .unwrap_or_default(),
            Some("result") => value
                .get("result")
                .map(|result| self.on_result(result))
                .unwrap_or_default(),
            _ => vec![unrecognized(raw)],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIMPLE: &str = include_str!("../../../fixtures/providers/agy/1.2.14/simple.jsonl");
    const EDIT: &str = include_str!("../../../fixtures/providers/agy/1.2.14/edit.jsonl");
    const RESUME: &str = include_str!("../../../fixtures/providers/agy/1.2.14/resume.jsonl");

    fn replay(text: &str) -> (NdjsonDriver, Vec<AgentEvent>) {
        let mut driver = NdjsonDriver::new("hola");
        let mut events = Vec::new();
        for line in text.lines().filter(|line| !line.is_empty()) {
            for action in driver.on_line(line.as_bytes()) {
                if let Action::Event(event) = action {
                    events.push(event);
                }
            }
        }
        (driver, events)
    }

    #[test]
    fn no_real_line_goes_unrecognized() {
        for fixture in [SIMPLE, EDIT, RESUME] {
            let (driver, events) = replay(fixture);
            assert_eq!(driver.outcome(), Some(&Outcome::Success));
            let unknown: Vec<_> = events
                .iter()
                .filter(|event| matches!(event, AgentEvent::Unrecognized { .. }))
                .collect();
            assert!(unknown.is_empty(), "{unknown:?}");
        }
    }

    #[test]
    fn the_prompt_is_one_line_and_never_an_argument() {
        let mut driver = NdjsonDriver::new("varias\nlíneas");
        let actions = driver.start();
        let Action::Write(bytes) = &actions[0] else {
            panic!("{actions:?}");
        };
        assert_eq!(bytes.iter().filter(|byte| **byte == b'\n').count(), 1);
        let value: Value = serde_json::from_slice(bytes).unwrap();
        assert_eq!(value["message"]["content"], "varias\nlíneas");
        assert_eq!(actions[1], Action::CloseStdin);
    }

    #[test]
    fn an_edit_is_a_tool_and_a_file() {
        let (_, events) = replay(EDIT);
        assert!(events.iter().any(
            |event| matches!(event, AgentEvent::ToolStarted { title, .. } if title == "Edit: <workspace-or-home>/a.txt")
        ));
        assert!(events.iter().any(|event| matches!(
            event,
            AgentEvent::FileTouched { path } if path == "<workspace-or-home>/a.txt"
        )));
    }

    #[test]
    fn text_streams_and_closes_and_usage_counts_each_step_once() {
        let (_, events) = replay(EDIT);
        assert!(
            events
                .iter()
                .any(|event| matches!(event, AgentEvent::TextDelta { .. }))
        );
        assert!(
            events
                .iter()
                .any(|event| matches!(event, AgentEvent::TextEnd))
        );
        let usage = events
            .iter()
            .filter(|event| matches!(event, AgentEvent::Usage { .. }))
            .count();
        assert_eq!(usage, 2, "dos pasos con uso, no el acumulado del result");
    }

    #[test]
    fn the_conversation_comes_once() {
        let (_, events) = replay(RESUME);
        let sessions = events
            .iter()
            .filter(|event| matches!(event, AgentEvent::SessionStarted { .. }))
            .count();
        assert_eq!(sessions, 1);
    }

    #[test]
    fn an_error_status_fails_even_with_exit_zero() {
        let mut driver = NdjsonDriver::new("hola");
        driver.on_line(
            br#"{"event":"result","result":{"status":"ERROR","error":"API_KEY_INVALID"}}"#,
        );
        assert!(matches!(
            driver.outcome(),
            Some(Outcome::Failed {
                kind: af_core::agent::ProviderErrorKind::Auth,
                ..
            })
        ));
    }

    #[test]
    fn denied_actions_are_told() {
        let mut driver = NdjsonDriver::new("hola");
        let actions = driver.on_line(
            br#"{"event":"result","result":{"status":"SUCCESS","response":"","denied_actions":[{"action":"command","display_name":"RunCommand"}]}}"#,
        );
        assert!(actions.iter().any(|action| matches!(
            action,
            Action::Event(AgentEvent::PermissionDenied { tool, .. }) if tool == "RunCommand"
        )));
    }
}
