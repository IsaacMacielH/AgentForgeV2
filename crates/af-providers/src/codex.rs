//! Codex por `app-server`: JSON-RPC por stdio, un proceso por turno. Puro.
//!
//! `initialize` → `model/list` si no se eligió modelo → `thread/start` o `thread/resume` → `turn/start`.
//! El turno lo cierra `turn/completed`, no la respuesta a `turn/start`. El modelo de `config.toml` puede no
//! valer para la cuenta, así que «predeterminado» es el que marca `model/list`.
//!
//! Las peticiones de permiso se traducen al formato de Claude. Solo se responde `accept`, `decline` o
//! `cancel`: lo que se recuerda vive en AgentForge, no dentro de Codex.

use std::collections::HashMap;

use af_core::agent::{AgentEvent, ProviderErrorKind, StopReason};
use serde_json::{Value, json};

use crate::classify::classify_error;
use crate::driver::{Action, Outcome, SteerError};
use crate::plan_steps::steps_from;

/// Una concesión de ruta solo puede responder sin tarjeta si sabe qué archivo se toca, y un comando no lo dice.
const EDIT_TOOL_HINT: &str = "Para crear o editar archivos usa tu herramienta de edición (apply_patch), también fuera del directorio de trabajo. No escribas archivos con comandos de shell: cada comando pide permiso al usuario.";

/// Una skill de Codex que viaja como `UserInput::Skill` en `turn/start` (`PP-06`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodexSkillRef {
    /// Su nombre (`"accesibilidad"`).
    pub name: String,
    /// Su `SKILL.md` en disco, tal como lo guarda el catálogo (`ruta_skill` de `PP-04`).
    pub path: String,
}

/// Lo que se le pide a `app-server` en un turno: un prompt normal o una operación estructurada.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum CodexOperation {
    /// Un turno de prompt (`turn/start`), con las skills nativas que traiga el turno.
    #[default]
    Prompt,
    /// Compactar el hilo (`thread/compact/start` tras `thread/resume`).
    Compact,
    /// Revisar con el revisor nativo (`review/start` tras abrir el hilo).
    Review {
        /// Rama, commit o instrucción opcional; sin valor, los cambios sin confirmar.
        target: Option<String>,
    },
    /// Revertir el último turno del hilo (`thread/revert`).
    RevertLastTurn,
}

/// Lo que necesita un turno.
#[derive(Debug, Clone, Default)]
pub struct CodexTurn {
    /// El prompt.
    pub prompt: String,
    /// Las imágenes adjuntas.
    pub attachments: Vec<af_core::attachments::Contenido>,
    /// El directorio de trabajo.
    pub cwd: String,
    /// El modelo. Sin valor, el que marque `model/list`.
    pub model: Option<String>,
    /// El nivel de esfuerzo. Sin valor, el del modelo.
    pub effort: Option<String>,
    /// El hilo que se reanuda.
    pub resume: Option<String>,
    /// El `sandbox` del modo.
    pub sandbox: String,
    /// El `approvalPolicy` del modo.
    pub approval: String,
    /// El `approvalsReviewer` del preajuste, si lo tiene.
    pub approvals_reviewer: Option<String>,
    /// El modo de colaboración del preajuste.
    pub collaboration: Option<String>,
    /// Las raíces añadidas.
    pub add_dirs: Vec<String>,
    /// El servidor de AgentForge, al orquestar o trabajar.
    pub mcp: Option<crate::driver::McpBridge>,
    /// Los servidores MCP del usuario. Codex solo recibe los locales.
    pub extra_mcp: Vec<crate::driver::ExtraMcp>,
    /// Sin sus subagentes: al orquestar solo se delega con `delegate_task`.
    pub no_subagents: bool,
    /// La operación de este turno (`Prompt` por defecto, o una acción `PP-06`).
    pub operation: CodexOperation,
    /// Las skills que viajan tipadas como `UserInput::Skill`, antes del texto.
    pub native_skills: Vec<CodexSkillRef>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Request {
    Initialize,
    ModelList,
    OpenThread,
    TurnStart,
    CompactStart,
    ReviewStart,
    RevertThread,
    Steer,
}

/// Una petición de permiso sin responder.
#[derive(Debug)]
struct Parked {
    id: Value,
    item: Option<String>,
    can_decline: bool,
}

/// El estado de un turno con Codex.
#[derive(Debug)]
pub struct CodexDriver {
    turn: CodexTurn,
    next_id: u64,
    requests: HashMap<u64, Request>,
    thread: Option<String>,
    /// El turno en curso, del `turn/started` en curso (`PP-10`): lo que `turn/steer` espera.
    active_turn: Option<String>,
    /// Los archivos de cada `fileChange`: la petición de permiso no los trae.
    changes: HashMap<String, Vec<(String, String)>>,
    parked: HashMap<String, Parked>,
    streamed_text: bool,
    streamed_reasoning: bool,
    streamed_output: HashMap<String, bool>,
    error: Option<String>,
    outcome: Option<Outcome>,
    session_gone: bool,
}

fn string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn line(value: &Value) -> Action {
    let mut bytes = value.to_string().into_bytes();
    bytes.push(b'\n');
    Action::Write(bytes)
}

fn event(event: AgentEvent) -> Action {
    Action::Event(event)
}

fn unrecognized(raw: &[u8]) -> Action {
    event(AgentEvent::Unrecognized {
        raw: String::from_utf8_lossy(raw).into_owned(),
    })
}

/// El texto de un error: Codex mete a veces el JSON de la API dentro del mensaje.
fn error_text(message: &str) -> String {
    serde_json::from_str::<Value>(message)
        .ok()
        .and_then(|inner| string(inner.get("error")?, "message"))
        .unwrap_or_else(|| message.to_owned())
}

/// El comando sin el `powershell.exe -Command` con el que lo envuelve Codex, si solo hay uno.
fn plain_command(params: &Value) -> String {
    let actions = params
        .get("commandActions")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    if let [action] = actions
        && let Some(command) = string(action, "command")
    {
        return command;
    }
    string(params, "command").unwrap_or_default()
}

/// Un entorno como tabla de `config`.
fn env_map(env: &[(String, String)]) -> serde_json::Map<String, Value> {
    env.iter()
        .map(|(name, value)| (name.clone(), json!(value)))
        .collect()
}

impl CodexDriver {
    /// Un turno nuevo.
    #[must_use]
    pub fn new(turn: CodexTurn) -> Self {
        Self {
            turn,
            next_id: 0,
            requests: HashMap::new(),
            thread: None,
            active_turn: None,
            changes: HashMap::new(),
            parked: HashMap::new(),
            streamed_text: false,
            streamed_reasoning: false,
            streamed_output: HashMap::new(),
            error: None,
            outcome: None,
            session_gone: false,
        }
    }

    /// Cómo terminó el turno, si ya se sabe.
    #[must_use]
    pub fn outcome(&self) -> Option<&Outcome> {
        self.outcome.as_ref()
    }

    /// El hilo que se quiso reanudar ya no existe.
    #[must_use]
    pub const fn session_gone(&self) -> bool {
        self.session_gone
    }

    /// Inyecta un mensaje en el turno que está corriendo (`turn/steer`, `PP-10`).
    ///
    /// # Errors
    ///
    /// [`SteerError::NoActiveTurn`] si aún no llegó `turn/started` o el turno ya terminó.
    pub fn steer(&mut self, text: &str) -> Result<Vec<Action>, SteerError> {
        let (Some(thread), Some(turn)) = (self.thread.clone(), self.active_turn.clone()) else {
            return Err(SteerError::NoActiveTurn);
        };
        if self.outcome.is_some() {
            return Err(SteerError::NoActiveTurn);
        }
        Ok(vec![self.call(
            Request::Steer,
            "turn/steer",
            &json!({
                "threadId": thread,
                "expectedTurnId": turn,
                "input": [{"type": "text", "text": text}],
            }),
        )])
    }

    fn call(&mut self, kind: Request, method: &str, params: &Value) -> Action {
        self.next_id += 1;
        self.requests.insert(self.next_id, kind);
        line(&json!({"id": self.next_id, "method": method, "params": params}))
    }

    /// Lo primero: `initialize`.
    pub fn start(&mut self) -> Vec<Action> {
        vec![self.call(
            Request::Initialize,
            "initialize",
            &json!({"clientInfo": {"name": "agentforge", "version": env!("CARGO_PKG_VERSION")}}),
        )]
    }

    fn fail(&mut self, message: &str) -> Vec<Action> {
        let kind = classify_error(message);
        self.finish(Outcome::Failed {
            kind,
            message: message.to_owned(),
        });
        vec![
            event(AgentEvent::ProviderError {
                kind,
                message: message.to_owned(),
            }),
            Action::CloseStdin,
            Action::Stop,
        ]
    }

    fn finish(&mut self, outcome: Outcome) {
        if self.outcome.is_none() {
            self.outcome = Some(outcome);
        }
    }

    fn open_thread(&mut self, model: Option<String>) -> Vec<Action> {
        let mut config = json!({"project_doc_max_bytes": 0});
        if !self.turn.add_dirs.is_empty() {
            config["sandbox_workspace_write"] = json!({"writable_roots": self.turn.add_dirs});
        }
        // `agents.enabled` quita `spawn_agent` y las demás de `collaboration` (medido en 0.164.0). Con
        // `features.multi_agent` no basta: el catálogo de modelos impone la versión 2 de los subagentes.
        if self.turn.no_subagents {
            config["agents"] = json!({"enabled": false});
        }
        // Va por stdin, así que el token no queda en el argv. Sus herramientas no piden permiso: son de
        // AgentForge, y lo que hacen se ve en el transcript.
        let mut servers = serde_json::Map::new();
        if let Some(bridge) = &self.turn.mcp {
            servers.insert(
                "agentforge".to_owned(),
                json!({
                    "command": bridge.command,
                    "args": bridge.args,
                    "env": env_map(&bridge.env),
                    "tool_timeout_sec": crate::driver::BRIDGE_TOOL_TIMEOUT_SECS,
                    "default_tools_approval_mode": "approve",
                }),
            );
        }
        // Los del usuario siguen la política de aprobación de Codex: sin `default_tools_approval_mode`.
        for extra in &self.turn.extra_mcp {
            if let crate::driver::ExtraMcp::Local {
                nombre,
                comando,
                args,
                env,
            } = extra
            {
                servers.insert(
                    nombre.clone(),
                    json!({"command": comando, "args": args, "env": env_map(env)}),
                );
            }
        }
        if !servers.is_empty() {
            config["mcp_servers"] = Value::Object(servers);
        }
        let mut params = json!({
            "cwd": self.turn.cwd,
            "approvalPolicy": self.turn.approval,
            "sandbox": self.turn.sandbox,
            "developerInstructions": EDIT_TOOL_HINT,
            "config": config,
        });
        if let Some(reviewer) = &self.turn.approvals_reviewer {
            params["approvalsReviewer"] = json!(reviewer);
        }
        if let Some(model) = model.or_else(|| self.turn.model.clone()) {
            // `collaborationMode.settings` necesita el mismo modelo elegido para el hilo.
            self.turn.model = Some(model.clone());
            params["model"] = json!(model);
        }
        let method = if let Some(thread) = &self.turn.resume {
            params["threadId"] = json!(thread);
            "thread/resume"
        } else {
            params["ephemeral"] = json!(false);
            "thread/start"
        };
        vec![self.call(Request::OpenThread, method, &params)]
    }

    fn on_response(&mut self, id: u64, value: &Value) -> Vec<Action> {
        let Some(kind) = self.requests.remove(&id) else {
            return Vec::new();
        };
        if let Some(error) = value.get("error") {
            // Un `turn/steer` rechazado porque el turno acababa de terminar no hunde nada
            // (`PP-10`): el texto llegó tarde.
            if kind == Request::Steer {
                return Vec::new();
            }
            let message = string(error, "message").unwrap_or_else(|| error.to_string());
            if kind == Request::OpenThread && self.turn.resume.is_some() {
                self.session_gone = true;
            }
            return self.fail(&error_text(&message));
        }
        let result = value.get("result").unwrap_or(&Value::Null);
        match kind {
            Request::Initialize => {
                let mut actions = vec![line(&json!({"method": "initialized"}))];
                let needs_model = self.turn.model.is_none()
                    && (self.turn.resume.is_none()
                        || self.turn.collaboration.as_deref() == Some("plan"));
                if needs_model {
                    actions.push(self.call(Request::ModelList, "model/list", &json!({})));
                } else {
                    actions.extend(self.open_thread(None));
                }
                actions
            }
            Request::ModelList => {
                let models = result
                    .get("data")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                let default = models
                    .iter()
                    .find(|model| model.get("isDefault").and_then(Value::as_bool) == Some(true))
                    .or_else(|| models.first())
                    .and_then(|model| string(model, "id"));
                self.open_thread(default)
            }
            Request::OpenThread => {
                let Some(thread) = result.pointer("/thread/id").and_then(Value::as_str) else {
                    return self.fail("Codex no devolvió el hilo.");
                };
                self.thread = Some(thread.to_owned());
                let started = event(AgentEvent::SessionStarted {
                    session_id: thread.to_owned(),
                    session_path: result
                        .pointer("/thread/path")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|path| !path.is_empty())
                        .map(ToOwned::to_owned),
                });
                // Las acciones estructuradas no abren un turno de texto: van por su método.
                match &self.turn.operation {
                    CodexOperation::Compact => {
                        let start = self.call(
                            Request::CompactStart,
                            "thread/compact/start",
                            &json!({"threadId": thread}),
                        );
                        return vec![started, start];
                    }
                    CodexOperation::Review { target } => {
                        let mut params = json!({"threadId": thread});
                        if let Some(target) =
                            target.as_deref().map(str::trim).filter(|t| !t.is_empty())
                        {
                            params["target"] = json!(target);
                        }
                        let start = self.call(Request::ReviewStart, "review/start", &params);
                        return vec![started, start];
                    }
                    CodexOperation::RevertLastTurn => {
                        let start = self.call(
                            Request::RevertThread,
                            "thread/revert",
                            &json!({"threadId": thread}),
                        );
                        return vec![started, start];
                    }
                    CodexOperation::Prompt => {}
                }
                let prompt = std::mem::take(&mut self.turn.prompt);
                let attachments = std::mem::take(&mut self.turn.attachments);
                let mut input: Vec<Value> = self
                    .turn
                    .native_skills
                    .iter()
                    .map(|skill| json!({"type": "skill", "name": skill.name, "path": skill.path}))
                    .collect();
                if let Value::Array(rest) = crate::attachments::codex_input(&prompt, &attachments) {
                    input.extend(rest);
                }
                let mut params = json!({
                    "threadId": thread,
                    "input": input,
                });
                if let Some(effort) = &self.turn.effort {
                    params["effort"] = json!(effort);
                }
                if let Some(reviewer) = &self.turn.approvals_reviewer {
                    params["approvalsReviewer"] = json!(reviewer);
                }
                if self.turn.collaboration.as_deref() == Some("plan")
                    && let Some(model) = &self.turn.model
                {
                    params["collaborationMode"] =
                        json!({"mode": "plan", "settings": {"model": model}});
                }
                let start = self.call(Request::TurnStart, "turn/start", &params);
                vec![started, start]
            }
            // La respuesta acusa recibo: cierran las notificaciones de cada operación
            // y el turn/completed de los turnos de texto y de revisión.
            Request::TurnStart
            | Request::Steer
            | Request::CompactStart
            | Request::ReviewStart
            | Request::RevertThread => Vec::new(),
        }
    }

    fn on_server_request(&mut self, value: &Value, method: &str, raw: &[u8]) -> Vec<Action> {
        let Some(id) = value.get("id").cloned() else {
            return vec![unrecognized(raw)];
        };
        let params = value.get("params").unwrap_or(&Value::Null);
        let asked = match method {
            "item/commandExecution/requestApproval" => Some((
                "Bash",
                json!({"command": plain_command(params), "cwd": params.get("cwd")}),
            )),
            "item/fileChange/requestApproval" => Some(self.file_request(params)),
            _ => None,
        };
        let Some((tool, input)) = asked else {
            // No se declaró soporte para nada más: mejor un error claro que dejarla esperando.
            return vec![
                unrecognized(method.as_bytes()),
                line(&json!({"id": id, "error": {"code": -32601, "message": "no admitido"}})),
            ];
        };
        let key = id.to_string();
        let can_decline = params
            .get("availableDecisions")
            .and_then(Value::as_array)
            .is_none_or(|list| list.iter().any(|choice| choice == "decline"));
        self.parked.insert(
            key.clone(),
            Parked {
                id,
                item: string(params, "itemId"),
                can_decline,
            },
        );
        vec![Action::Ask {
            key,
            tool: tool.to_owned(),
            input: input.to_string(),
        }]
    }

    /// Con un archivo, `Write` con su ruta. Con varios, `files`: se evalúan uno por uno.
    fn file_request(&self, params: &Value) -> (&'static str, Value) {
        let changes = string(params, "itemId")
            .and_then(|item| self.changes.get(&item))
            .map_or(&[][..], Vec::as_slice);
        match changes {
            [(path, diff)] => ("Write", json!({"file_path": path, "content": diff})),
            [] => ("Write", json!({"reason": params.get("reason")})),
            many => (
                "Write",
                json!({"files": many.iter().map(|(path, _)| path).collect::<Vec<_>>()}),
            ),
        }
    }

    /// La respuesta a una petición de permiso.
    pub fn answer(&mut self, key: &str, allow: bool, message: Option<&str>) -> Vec<Action> {
        let Some(parked) = self.parked.remove(key) else {
            return Vec::new();
        };
        if allow {
            return vec![line(
                &json!({"id": parked.id, "result": {"decision": "accept"}}),
            )];
        }
        // Algunos comandos no ofrecen `decline`: `cancel` también interrumpe el turno.
        let decision = if parked.can_decline {
            "decline"
        } else {
            "cancel"
        };
        vec![
            line(&json!({"id": parked.id, "result": {"decision": decision}})),
            event(AgentEvent::PermissionDenied {
                call_id: parked.item,
                tool: "Codex".to_owned(),
                detail: message.map(str::to_owned),
            }),
        ]
    }

    fn item_started(&mut self, item: &Value) -> Vec<Action> {
        let id = string(item, "id").unwrap_or_default();
        let (title, input) = match item.get("type").and_then(Value::as_str) {
            Some("commandExecution") => {
                let command = plain_command(item);
                (format!("Bash: {command}"), json!({"command": command}))
            }
            Some("fileChange") => {
                let list: Vec<(String, String)> = item
                    .get("changes")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice)
                    .iter()
                    .filter_map(|change| {
                        Some((
                            string(change, "path")?,
                            string(change, "diff").unwrap_or_default(),
                        ))
                    })
                    .collect();
                let paths: Vec<&str> = list.iter().map(|(path, _)| path.as_str()).collect();
                let title = format!("Edit: {}", paths.join(", "));
                let input = json!({"files": paths});
                self.changes.insert(id.clone(), list);
                (title, input)
            }
            Some("mcpToolCall") => {
                let server = string(item, "server").unwrap_or_default();
                let tool = string(item, "tool").unwrap_or_default();
                (
                    format!("mcp__{server}__{tool}"),
                    item.get("arguments").cloned().unwrap_or(Value::Null),
                )
            }
            Some("webSearch") => {
                let query = string(item, "query").unwrap_or_default();
                (format!("WebSearch: {query}"), json!({"query": query}))
            }
            _ => return Vec::new(),
        };
        vec![event(AgentEvent::ToolStarted {
            call_id: id,
            title,
            input: input.to_string(),
        })]
    }

    fn item_completed(&mut self, item: &Value) -> Vec<Action> {
        let id = string(item, "id").unwrap_or_default();
        let kind = item.get("type").and_then(Value::as_str);
        match kind {
            Some("agentMessage") => {
                if std::mem::take(&mut self.streamed_text) {
                    return vec![event(AgentEvent::TextEnd)];
                }
                string(item, "text")
                    .filter(|text| !text.is_empty())
                    .map(|text| vec![event(AgentEvent::Message { text })])
                    .unwrap_or_default()
            }
            Some("reasoning") => {
                if std::mem::take(&mut self.streamed_reasoning) {
                    return Vec::new();
                }
                ["summary", "content"]
                    .iter()
                    .filter_map(|key| item.get(*key).and_then(Value::as_array))
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(|text| {
                        event(AgentEvent::Reasoning {
                            text: text.to_owned(),
                        })
                    })
                    .collect()
            }
            Some("commandExecution" | "fileChange" | "mcpToolCall" | "webSearch") => {
                let mut actions = Vec::new();
                if self.streamed_output.remove(&id).is_none()
                    && let Some(output) = string(item, "aggregatedOutput").filter(|o| !o.is_empty())
                {
                    actions.push(event(AgentEvent::ToolOutput {
                        call_id: id.clone(),
                        chunk: output,
                    }));
                }
                let exit_code = item
                    .get("exitCode")
                    .and_then(Value::as_i64)
                    .and_then(|code| i32::try_from(code).ok());
                let ok = item.get("status").and_then(Value::as_str) == Some("completed")
                    && exit_code.is_none_or(|code| code == 0)
                    && item.get("error").is_none_or(Value::is_null);
                actions.push(event(AgentEvent::ToolFinished {
                    call_id: id.clone(),
                    ok,
                    exit_code,
                }));
                if ok && kind == Some("fileChange") {
                    let files = self.changes.remove(&id).unwrap_or_default();
                    actions.extend(
                        files
                            .into_iter()
                            .map(|(path, _)| event(AgentEvent::FileTouched { path })),
                    );
                }
                actions
            }
            _ => Vec::new(),
        }
    }

    /// Cierra una operación estructurada ya confirmada por su notificación.
    fn succeed(&mut self, text: &str) -> Vec<Action> {
        self.finish(Outcome::Success);
        vec![
            event(AgentEvent::Message {
                text: text.to_owned(),
            }),
            event(AgentEvent::TurnCompleted {
                final_text: None,
                stop: StopReason::EndTurn,
            }),
            Action::CloseStdin,
            Action::Stop,
        ]
    }

    fn turn_completed(&mut self, turn: &Value) -> Vec<Action> {
        self.active_turn = None;
        // Una operación ya cerrada por su notificación no se cierra dos veces.
        if self.outcome.is_some() {
            return Vec::new();
        }
        let status = turn.get("status").and_then(Value::as_str);
        if status == Some("failed") {
            let message = turn
                .pointer("/error/message")
                .and_then(Value::as_str)
                .map(error_text)
                .or_else(|| self.error.take())
                .unwrap_or_else(|| "Codex informó de un error".to_owned());
            return self.fail(&message);
        }
        self.finish(Outcome::Success);
        vec![
            event(AgentEvent::TurnCompleted {
                final_text: None,
                stop: if status == Some("interrupted") {
                    StopReason::Cancelled
                } else {
                    StopReason::EndTurn
                },
            }),
            Action::CloseStdin,
            Action::Stop,
        ]
    }

    fn on_notification(&mut self, method: &str, params: &Value, raw: &[u8]) -> Vec<Action> {
        let delta = || string(params, "delta").unwrap_or_default();
        match method {
            "item/started" => params
                .get("item")
                .map(|item| self.item_started(item))
                .unwrap_or_default(),
            "item/completed" => params
                .get("item")
                .map(|item| self.item_completed(item))
                .unwrap_or_default(),
            "item/agentMessage/delta" => {
                self.streamed_text = true;
                vec![event(AgentEvent::TextDelta { text: delta() })]
            }
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                self.streamed_reasoning = true;
                vec![event(AgentEvent::Reasoning { text: delta() })]
            }
            "item/commandExecution/outputDelta" | "item/fileChange/outputDelta" => {
                let call_id = string(params, "itemId").unwrap_or_default();
                self.streamed_output.insert(call_id.clone(), true);
                vec![event(AgentEvent::ToolOutput {
                    call_id,
                    chunk: delta(),
                })]
            }
            "thread/tokenUsage/updated" => {
                let last = params.pointer("/tokenUsage/last");
                let tokens = |key: &str| {
                    last.and_then(|usage| usage.get(key))
                        .and_then(Value::as_u64)
                };
                vec![event(AgentEvent::Usage {
                    input_tokens: tokens("inputTokens"),
                    output_tokens: tokens("outputTokens"),
                    cost_micro_usd: None,
                    context_tokens: tokens("inputTokens"),
                    context_window: params
                        .pointer("/tokenUsage/modelContextWindow")
                        .and_then(Value::as_u64),
                })]
            }
            // El plan del agente, entero cada vez.
            "turn/plan/updated" => {
                let pasos = params
                    .get("plan")
                    .map(|plan| steps_from(plan, &["step"]))
                    .unwrap_or_default();
                if pasos.is_empty() {
                    Vec::new()
                } else {
                    vec![event(AgentEvent::Plan { pasos })]
                }
            }
            "error" => {
                let retrying = params.get("willRetry").and_then(Value::as_bool) == Some(true);
                if !retrying
                    && let Some(message) = params.pointer("/error/message").and_then(Value::as_str)
                {
                    self.error = Some(error_text(message));
                }
                Vec::new()
            }
            "thread/compacted" => {
                if self.outcome.is_some() {
                    Vec::new()
                } else {
                    self.succeed("Contexto compactado.")
                }
            }
            "thread/reverted" => {
                if self.outcome.is_some() {
                    Vec::new()
                } else {
                    self.succeed("Último turno revertido.")
                }
            }
            "turn/started" => {
                if let Some(id) = params.pointer("/turn/id").and_then(Value::as_str) {
                    self.active_turn = Some(id.to_owned());
                }
                if let Some(thread) = string(params, "threadId") {
                    self.thread = Some(thread);
                }
                Vec::new()
            }
            "turn/completed" => params
                .get("turn")
                .map(|turn| self.turn_completed(turn))
                .unwrap_or_default(),
            "account/rateLimits/updated" => params
                .get("rateLimits")
                .map(|limits| {
                    vec![event(AgentEvent::Limits {
                        limites: crate::limits::codex(limits),
                    })]
                })
                .unwrap_or_default(),
            // Lo que no aporta nada al transcript.
            "account/updated"
            | "remoteControl/status/changed"
            | "mcpServer/startupStatus/updated"
            | "warning"
            | "skills/changed"
            | "hook/started"
            | "hook/completed"
            | "thread/started"
            | "thread/status/changed"
            | "turn/diff/updated"
            | "serverRequest/resolved" => Vec::new(),
            _ => vec![unrecognized(raw)],
        }
    }

    /// Una línea de su salida.
    pub fn on_line(&mut self, raw: &[u8]) -> Vec<Action> {
        let Ok(value) = serde_json::from_slice::<Value>(raw) else {
            return vec![unrecognized(raw)];
        };
        let method = value.get("method").and_then(Value::as_str);
        match (method, value.get("id")) {
            (Some(method), Some(_)) => self.on_server_request(&value, method, raw),
            (Some(method), None) => {
                let params = value.get("params").unwrap_or(&Value::Null);
                self.on_notification(method, params, raw)
            }
            (None, Some(id)) => id
                .as_u64()
                .map(|id| self.on_response(id, &value))
                .unwrap_or_default(),
            (None, None) => vec![unrecognized(raw)],
        }
    }

    /// Solo para `Debug` y tests: el tipo de un fallo.
    #[must_use]
    pub fn failed_kind(&self) -> Option<ProviderErrorKind> {
        match &self.outcome {
            Some(Outcome::Failed { kind, .. }) => Some(*kind),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EDIT: &str = include_str!("../../../fixtures/providers/codex/0.164.0/edit.jsonl");
    const COMMAND: &str = include_str!("../../../fixtures/providers/codex/0.164.0/command.jsonl");
    const SIMPLE: &str = include_str!("../../../fixtures/providers/codex/0.164.0/simple.jsonl");
    const FAILED: &str = include_str!("../../../fixtures/providers/codex/0.164.0/failed.jsonl");

    fn turn() -> CodexTurn {
        CodexTurn {
            prompt: "hola".to_owned(),
            cwd: r"C:\t".to_owned(),
            sandbox: "workspace-write".to_owned(),
            approval: "untrusted".to_owned(),
            ..CodexTurn::default()
        }
    }

    /// Reproduce un fixture: lo que escribió el driver se compara con lo que se escribió entonces.
    fn replay(text: &str) -> (CodexDriver, Vec<Action>) {
        let mut driver = CodexDriver::new(turn());
        let mut actions = driver.start();
        for line in text.lines().filter(|line| !line.is_empty()) {
            let next = driver.on_line(line.as_bytes());
            let asks: Vec<String> = next
                .iter()
                .filter_map(|action| match action {
                    Action::Ask { key, .. } => Some(key.clone()),
                    _ => None,
                })
                .collect();
            actions.extend(next);
            for key in asks {
                actions.extend(driver.answer(&key, true, None));
            }
        }
        (driver, actions)
    }

    fn written(actions: &[Action]) -> Vec<Value> {
        actions
            .iter()
            .filter_map(|action| match action {
                Action::Write(bytes) => serde_json::from_slice(bytes).ok(),
                _ => None,
            })
            .collect()
    }

    fn events(actions: &[Action]) -> Vec<&AgentEvent> {
        actions
            .iter()
            .filter_map(|action| match action {
                Action::Event(event) => Some(event),
                _ => None,
            })
            .collect()
    }

    fn asks(actions: &[Action]) -> Vec<(&str, Value)> {
        actions
            .iter()
            .filter_map(|action| match action {
                Action::Ask { tool, input, .. } => {
                    Some((tool.as_str(), serde_json::from_str(input).unwrap()))
                }
                _ => None,
            })
            .collect()
    }

    #[test]
    fn no_real_line_goes_unrecognized() {
        for fixture in [EDIT, COMMAND, SIMPLE, FAILED] {
            let (_, actions) = replay(fixture);
            let unknown: Vec<_> = events(&actions)
                .into_iter()
                .filter(|event| matches!(event, AgentEvent::Unrecognized { .. }))
                .collect();
            assert!(unknown.is_empty(), "{unknown:?}");
        }
    }

    #[test]
    fn the_default_model_comes_from_the_list_and_the_turn_ends_the_process() {
        let (driver, actions) = replay(SIMPLE);
        let sent = written(&actions);
        let methods: Vec<&str> = sent
            .iter()
            .filter_map(|message| message.get("method").and_then(Value::as_str))
            .collect();
        assert_eq!(
            methods[..5],
            [
                "initialize",
                "initialized",
                "model/list",
                "thread/start",
                "turn/start"
            ]
        );
        let start = sent.iter().find(|m| m["method"] == "thread/start").unwrap();
        assert_eq!(start["params"]["model"], "gpt-6-luna");
        assert_eq!(start["params"]["approvalPolicy"], "untrusted");
        assert_eq!(driver.outcome(), Some(&Outcome::Success));
        assert!(actions.contains(&Action::Stop));
    }

    #[test]
    fn an_edit_asks_with_its_file_and_is_reported() {
        let (_, actions) = replay(EDIT);
        let asked = asks(&actions);
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].0, "Write");
        assert_eq!(asked[0].1["file_path"], r"<temp>\nota.txt");
        assert_eq!(asked[0].1["content"], "hola\n");
        assert!(events(&actions).iter().any(
            |event| matches!(event, AgentEvent::FileTouched { path } if path == r"<temp>\nota.txt")
        ));
        let accepted = written(&actions)
            .into_iter()
            .any(|message| message["result"]["decision"] == "accept");
        assert!(accepted);
    }

    #[test]
    fn a_command_asks_without_the_shell_around_it_and_its_output_is_not_repeated() {
        let (_, actions) = replay(COMMAND);
        let asked = asks(&actions);
        assert_eq!(asked[0].0, "Bash");
        assert_eq!(asked[0].1["command"], "git --version");
        let output: Vec<_> = events(&actions)
            .into_iter()
            .filter(|event| matches!(event, AgentEvent::ToolOutput { .. }))
            .collect();
        assert_eq!(output.len(), 1);
    }

    #[test]
    fn the_usage_brings_the_context_and_its_window() {
        let (_, actions) = replay(COMMAND);
        let usage = events(&actions)
            .into_iter()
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
        // El primer `thread/tokenUsage/updated` de command.jsonl.
        assert_eq!(*context_tokens, Some(14_363));
        assert_eq!(*context_window, Some(258_400));
    }

    #[test]
    fn text_streams_and_is_not_repeated_when_the_item_ends() {
        let (_, actions) = replay(SIMPLE);
        let list = events(&actions);
        assert!(
            list.iter()
                .any(|event| matches!(event, AgentEvent::TextDelta { .. }))
        );
        assert!(
            list.iter()
                .any(|event| matches!(event, AgentEvent::TextEnd))
        );
        assert!(
            !list
                .iter()
                .any(|event| matches!(event, AgentEvent::Message { .. }))
        );
    }

    #[test]
    fn a_failed_turn_says_the_message_inside_the_json() {
        let (driver, actions) = replay(FAILED);
        let Some(Outcome::Failed { message, .. }) = driver.outcome() else {
            panic!("{:?}", driver.outcome());
        };
        assert_eq!(
            message,
            "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account."
        );
        assert!(actions.contains(&Action::Stop));
    }

    #[test]
    fn denying_answers_decline_or_cancel_as_offered() {
        let mut driver = CodexDriver::new(turn());
        let request = json!({
            "id": 7, "method": "item/fileChange/requestApproval",
            "params": {"itemId": "i"},
        });
        driver.on_line(request.to_string().as_bytes());
        let actions = driver.answer("7", false, None);
        assert_eq!(written(&actions)[0]["result"]["decision"], "decline");

        let request = json!({
            "id": 8, "method": "item/commandExecution/requestApproval",
            "params": {"itemId": "i", "command": "x", "availableDecisions": ["accept", "cancel"]},
        });
        driver.on_line(request.to_string().as_bytes());
        let actions = driver.answer("8", false, None);
        assert_eq!(written(&actions)[0]["result"]["decision"], "cancel");
        assert!(
            driver.answer("8", true, None).is_empty(),
            "solo una respuesta"
        );
    }

    #[test]
    fn several_files_ask_as_a_list() {
        let mut driver = CodexDriver::new(turn());
        let started = json!({"method": "item/started", "params": {"item": {
            "type": "fileChange", "id": "i", "status": "inProgress",
            "changes": [{"path": "a", "diff": ""}, {"path": "b", "diff": ""}],
        }}});
        driver.on_line(started.to_string().as_bytes());
        let request = json!({
            "id": 1, "method": "item/fileChange/requestApproval", "params": {"itemId": "i"},
        });
        let actions = driver.on_line(request.to_string().as_bytes());
        assert_eq!(asks(&actions)[0].1["files"], json!(["a", "b"]));
    }

    #[test]
    fn another_request_is_answered_with_an_error_and_never_left_waiting() {
        let mut driver = CodexDriver::new(turn());
        let request = json!({"id": 3, "method": "item/tool/requestUserInput", "params": {}});
        let actions = driver.on_line(request.to_string().as_bytes());
        assert_eq!(written(&actions)[0]["error"]["code"], -32601);
    }

    #[test]
    fn resuming_sends_the_thread_and_a_lost_thread_is_noted() {
        let mut driver = CodexDriver::new(CodexTurn {
            resume: Some("t".to_owned()),
            add_dirs: vec![r"D:\Otra".to_owned()],
            ..turn()
        });
        driver.start();
        let actions = driver.on_line(br#"{"id":1,"result":{}}"#);
        let sent = written(&actions);
        assert_eq!(sent[1]["method"], "thread/resume");
        assert_eq!(sent[1]["params"]["threadId"], "t");
        assert_eq!(
            sent[1]["params"]["config"]["sandbox_workspace_write"]["writable_roots"],
            json!([r"D:\Otra"])
        );
        driver.on_line(br#"{"id":2,"error":{"code":-1,"message":"no rollout found"}}"#);
        assert!(driver.session_gone());
        assert_eq!(driver.failed_kind(), Some(ProviderErrorKind::Other));
    }

    #[test]
    fn without_subagents_the_thread_turns_its_agents_off() {
        let config = |no_subagents: bool, resume: Option<&str>| {
            let mut driver = CodexDriver::new(CodexTurn {
                model: Some("gpt-6-luna".to_owned()),
                resume: resume.map(str::to_owned),
                no_subagents,
                ..turn()
            });
            driver.start();
            let actions = driver.on_line(br#"{"id":1,"result":{}}"#);
            written(&actions)[1]["params"]["config"].clone()
        };
        assert_eq!(config(true, None)["agents"], json!({"enabled": false}));
        // También al reanudar: el hilo pudo abrirse en Directo.
        assert_eq!(config(true, Some("t"))["agents"], json!({"enabled": false}));
        assert!(config(false, None).get("agents").is_none());
    }

    #[test]
    fn thread_path_is_kept_with_the_session() {
        let mut driver = CodexDriver::new(CodexTurn {
            model: Some("gpt-6-luna".to_owned()),
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{}}"#);
        let actions = driver.on_line(
            br#"{"id":2,"result":{"thread":{"id":"t","path":"C:\\rollouts\\rollout-1-t.jsonl"}}}"#,
        );
        let AgentEvent::SessionStarted {
            session_id,
            session_path,
        } = events(&actions)[0].clone()
        else {
            panic!("sin SessionStarted");
        };
        assert_eq!(session_id.as_str(), "t");
        assert_eq!(
            session_path.as_deref(),
            Some("C:\\rollouts\\rollout-1-t.jsonl")
        );
    }

    #[test]
    fn the_effort_goes_in_turn_start_and_only_if_chosen() {
        let turn_start = |effort: Option<&str>| {
            let mut driver = CodexDriver::new(CodexTurn {
                model: Some("gpt-6-luna".to_owned()),
                effort: effort.map(str::to_owned),
                ..turn()
            });
            driver.start();
            driver.on_line(br#"{"id":1,"result":{}}"#);
            let actions = driver.on_line(br#"{"id":2,"result":{"thread":{"id":"t"}}}"#);
            written(&actions)
                .into_iter()
                .find(|message| message["method"] == "turn/start")
                .unwrap()
        };
        assert_eq!(turn_start(Some("xhigh"))["params"]["effort"], "xhigh");
        assert!(turn_start(None)["params"].get("effort").is_none());
    }

    #[test]
    fn the_plan_of_the_turn_is_the_plan_of_the_agent() {
        // Forma según la documentación de la CLI: sin fixture real.
        let raw = r#"{"method":"turn/plan/updated","params":{"threadId":"t","turnId":"u","explanation":null,"plan":[{"step":"Leer el código","status":"completed"},{"step":"Escribir el cambio","status":"inProgress"},{"step":"Probar","status":"pending"}]}}"#;
        let actions = CodexDriver::new(turn()).on_line(raw.as_bytes());
        let AgentEvent::Plan { pasos } = events(&actions)[0] else {
            panic!("{actions:?}");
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
        let empty = CodexDriver::new(turn())
            .on_line(br#"{"method":"turn/plan/updated","params":{"plan":{}}}"#);
        assert!(empty.is_empty());
    }
    #[test]
    fn native_skill_goes_before_the_text_in_turn_start() {
        let mut driver = CodexDriver::new(CodexTurn {
            model: Some("gpt-6-luna".to_owned()),
            native_skills: vec![CodexSkillRef {
                name: "accesibilidad".to_owned(),
                path: r"C:\fake\skills\accesibilidad\SKILL.md".to_owned(),
            }],
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{}}"#);
        let actions = driver.on_line(br#"{"id":2,"result":{"thread":{"id":"t"}}}"#);
        let sent = written(&actions);
        let start = sent.iter().find(|m| m["method"] == "turn/start").unwrap();
        assert_eq!(
            start["params"]["input"][0],
            json!({"type": "skill", "name": "accesibilidad", "path": r"C:\fake\skills\accesibilidad\SKILL.md"})
        );
        assert_eq!(
            start["params"]["input"][1],
            json!({"type": "text", "text": "hola"})
        );
    }

    #[test]
    fn compact_sends_compact_start_and_closes_on_compacted() {
        let mut driver = CodexDriver::new(CodexTurn {
            model: Some("gpt-6-luna".to_owned()),
            resume: Some("t".to_owned()),
            operation: CodexOperation::Compact,
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{}}"#);
        let actions = driver.on_line(br#"{"id":2,"result":{"thread":{"id":"t"}}}"#);
        let sent = written(&actions);
        assert!(
            sent.iter()
                .any(|m| m["method"] == "thread/compact/start" && m["params"]["threadId"] == "t")
        );
        assert!(!sent.iter().any(|m| m["method"] == "turn/start"));
        assert!(driver.on_line(br#"{"id":3,"result":{}}"#).is_empty());
        let actions = driver.on_line(br#"{"method":"thread/compacted","params":{"threadId":"t"}}"#);
        assert!(
            events(&actions).iter().any(
                |e| matches!(e, AgentEvent::Message { text } if text == "Contexto compactado.")
            )
        );
        assert_eq!(driver.outcome(), Some(&Outcome::Success));
        assert!(driver
            .on_line(br#"{"method":"turn/completed","params":{"turn":{"id":"u","status":"completed"}}}"#)
            .is_empty());
    }

    #[test]
    fn review_sends_review_start_with_and_without_target() {
        let mut driver = CodexDriver::new(CodexTurn {
            model: Some("gpt-6-luna".to_owned()),
            resume: Some("t".to_owned()),
            operation: CodexOperation::Review {
                target: Some("rama-x".to_owned()),
            },
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{}}"#);
        let actions = driver.on_line(br#"{"id":2,"result":{"thread":{"id":"t"}}}"#);
        let sent = written(&actions);
        let review = sent.iter().find(|m| m["method"] == "review/start").unwrap();
        assert_eq!(review["params"]["threadId"], "t");
        assert_eq!(review["params"]["target"], "rama-x");
        assert!(!sent.iter().any(|m| m["method"] == "turn/start"));
        // Los deltas de la revisión se leen como texto del asistente.
        let actions = driver.on_line(
            br#"{"method":"item/agentMessage/delta","params":{"itemId":"i","delta":"0 fallos"}}"#,
        );
        assert!(
            events(&actions)
                .iter()
                .any(|e| matches!(e, AgentEvent::TextDelta { text } if text == "0 fallos"))
        );

        let mut driver = CodexDriver::new(CodexTurn {
            model: Some("gpt-6-luna".to_owned()),
            operation: CodexOperation::Review { target: None },
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{}}"#);
        let actions = driver.on_line(br#"{"id":2,"result":{"thread":{"id":"t"}}}"#);
        let sent = written(&actions);
        let review = sent.iter().find(|m| m["method"] == "review/start").unwrap();
        assert_eq!(review["params"]["threadId"], "t");
        assert!(review["params"].get("target").is_none());
    }

    #[test]
    fn revert_sends_thread_revert_and_closes_on_reverted() {
        let mut driver = CodexDriver::new(CodexTurn {
            model: Some("gpt-6-luna".to_owned()),
            resume: Some("t".to_owned()),
            operation: CodexOperation::RevertLastTurn,
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{}}"#);
        let actions = driver.on_line(br#"{"id":2,"result":{"thread":{"id":"t"}}}"#);
        let sent = written(&actions);
        assert!(
            sent.iter()
                .any(|m| m["method"] == "thread/revert" && m["params"]["threadId"] == "t")
        );
        assert!(!sent.iter().any(|m| m["method"] == "turn/start"));
        assert!(driver.on_line(br#"{"id":3,"result":{}}"#).is_empty());
        let actions = driver.on_line(br#"{"method":"thread/reverted","params":{"threadId":"t"}}"#);
        assert!(events(&actions).iter().any(
            |e| matches!(e, AgentEvent::Message { text } if text == "Último turno revertido.")
        ));
        assert_eq!(driver.outcome(), Some(&Outcome::Success));
    }

    #[test]
    fn turn_steer_carries_the_expected_turn_id() {
        let mut driver = CodexDriver::new(turn());
        driver.start();
        assert_eq!(
            driver.steer("antes"),
            Err(crate::driver::SteerError::NoActiveTurn)
        );
        driver.on_line(br#"{"id":1,"result":{}}"#);
        driver.on_line(br#"{"id":2,"result":{"data":[{"id":"m","isDefault":true}]}}"#);
        driver.on_line(br#"{"id":3,"result":{"thread":{"id":"hilo-1"}}}"#);
        assert_eq!(
            driver.steer("antes"),
            Err(crate::driver::SteerError::NoActiveTurn),
            "aún no llegó turn/started"
        );
        driver.on_line(
            br#"{"method":"turn/started","params":{"threadId":"hilo-1","turn":{"id":"turno-9"}}}"#,
        );
        let actions = driver.steer("mejor así").unwrap();
        let sent = written(&actions);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["method"], "turn/steer");
        assert_eq!(sent[0]["params"]["threadId"], "hilo-1");
        assert_eq!(sent[0]["params"]["expectedTurnId"], "turno-9");
        assert_eq!(sent[0]["params"]["input"][0]["text"], "mejor así");
    }
}
