//! Agent Client Protocol: JSON-RPC por stdio, un proceso por turno. Puro.
//!
//! `initialize` → `session/new` o `session/load` → `session/set_config_option` → `session/prompt`.
//! El driver no sabe de qué agente se trata: lo que cambia entre uno y otro viene del manifiesto. Las
//! peticiones de permiso se traducen al formato de Claude y solo se elige «una vez» o «rechazar»: lo que
//! se recuerda vive en AgentForge.

use std::collections::{BTreeMap, HashMap};

use af_core::agent::{AgentEvent, ProviderErrorKind, StopReason};
use serde_json::{Value, json};

use crate::classify::classify_error;
use crate::driver::{Action, Outcome, SteerError};
use crate::plan_steps::steps_from;

const PROTOCOL_VERSION: u64 = 1;
const AUTH_REQUIRED: i64 = -32000;

/// Lo que necesita un turno.
#[derive(Debug, Clone, Default)]
pub struct AcpTurn {
    /// El prompt.
    pub prompt: String,
    /// Las imágenes adjuntas.
    pub attachments: Vec<af_core::attachments::Contenido>,
    /// El directorio de trabajo.
    pub cwd: String,
    /// El modelo. Sin valor, el del agente.
    pub model: Option<String>,
    /// El nivel de esfuerzo. Sin valor, el del agente.
    pub effort: Option<String>,
    /// La sesión que se reanuda.
    pub resume: Option<String>,
    /// La opción `mode` de la sesión.
    pub session_mode: Option<String>,
    /// El servidor de AgentForge, al orquestar o trabajar.
    pub mcp: Option<crate::driver::McpBridge>,
    /// Los servidores MCP del usuario. Por ACP solo llegan los locales.
    pub extra_mcp: Vec<crate::driver::ExtraMcp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Request {
    Initialize,
    Open,
    Config,
    Prompt,
}

/// Una herramienta en curso: su ruta y su comando llegan en actualizaciones.
#[derive(Debug, Default)]
struct Tool {
    kind: String,
    name: String,
    started: bool,
    finished: bool,
    path: Option<String>,
    output: String,
}

/// Una petición de permiso sin responder.
#[derive(Debug)]
struct Parked {
    id: Value,
    call: Option<String>,
    tool: String,
    allow: Option<String>,
    reject: Option<String>,
}

/// El estado de un turno ACP.
#[derive(Debug)]
pub struct AcpDriver {
    turn: AcpTurn,
    next_id: u64,
    requests: HashMap<u64, Request>,
    session: Option<String>,
    /// Lo que quedó por configurar antes del prompt.
    config: Vec<(String, String)>,
    /// La opción que se está fijando, para leer lo que devuelve el agente.
    config_in_flight: Option<String>,
    replaying: bool,
    text_open: bool,
    message: Option<String>,
    tools: BTreeMap<String, Tool>,
    parked: HashMap<String, Parked>,
    denied: bool,
    outcome: Option<Outcome>,
    session_gone: bool,
    /// `used` del último `usage_update`: los tokens que ocupa el contexto.
    context_used: Option<u64>,
    /// `size` del último `usage_update`: el tamaño de la ventana de contexto.
    context_size: Option<u64>,
    /// Prompts en vuelo: el inicial y, si llegó un *steer*, su segundo `session/prompt` (`PP-10`).
    prompts_in_flight: usize,
    /// Lo que el `initialize` anunció en `_meta.steering.supported` (`PP-10`).
    steering_supported: bool,
}

fn string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// El modelo que dice tener la sesión en una respuesta, si lo dice.
pub(crate) fn current_model(result: &Value) -> Option<&str> {
    result
        .get("configOptions")?
        .as_array()?
        .iter()
        .find(|option| option.get("id").and_then(Value::as_str) == Some("model"))?
        .get("currentValue")?
        .as_str()
}

/// Los niveles de esfuerzo que devuelve el agente al fijar una opción. Sin `configOptions` no se sabe y
/// devuelve `None`; con ellos pero sin la opción, `Some` vacío.
fn offered_efforts(result: &Value) -> Option<Vec<String>> {
    let options = result.get("configOptions")?.as_array()?;
    let levels = options
        .iter()
        .find(|option| option.get("id").and_then(Value::as_str) == Some("effort"))
        .and_then(|option| option.get("options"))
        .and_then(Value::as_array);
    Some(
        levels
            .into_iter()
            .flatten()
            .filter_map(|level| level.get("value")?.as_str())
            .map(str::to_owned)
            .collect(),
    )
}

fn line(mut value: Value) -> Action {
    value["jsonrpc"] = json!("2.0");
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

/// La ruta de una herramienta: su entrada, su contenido o sus `locations`.
fn path_of(call: &Value) -> Option<String> {
    let input = call.get("rawInput");
    ["path", "filePath", "file_path"]
        .iter()
        .find_map(|key| input.and_then(|input| string(input, key)))
        .or_else(|| {
            call.get("content")?
                .as_array()?
                .iter()
                .find_map(|item| string(item, "path"))
        })
        .or_else(|| {
            call.get("locations")?
                .as_array()?
                .first()
                .and_then(|location| string(location, "path"))
        })
}

fn command_of(call: &Value) -> Option<String> {
    call.get("rawInput")
        .and_then(|input| string(input, "command"))
}

/// El nombre que usa el transcript, y el detalle que lo acompaña.
fn title_of(kind: &str, name: &str, call: &Value) -> (String, String) {
    let path = path_of(call).unwrap_or_default();
    match kind {
        "execute" => (
            "Bash".to_owned(),
            command_of(call)
                .or_else(|| string(call, "title"))
                .unwrap_or_default(),
        ),
        "edit" | "delete" | "move" => ("Edit".to_owned(), path),
        "read" => ("Read".to_owned(), path),
        "search" => ("Grep".to_owned(), string(call, "title").unwrap_or_default()),
        "fetch" => (
            "WebFetch".to_owned(),
            string(call, "title").unwrap_or_default(),
        ),
        _ if name.is_empty() => (
            "Herramienta".to_owned(),
            string(call, "title").unwrap_or_default(),
        ),
        _ => (name.to_owned(), String::new()),
    }
}

impl AcpDriver {
    /// Un turno nuevo.
    #[must_use]
    pub fn new(turn: AcpTurn) -> Self {
        Self {
            turn,
            next_id: 0,
            requests: HashMap::new(),
            session: None,
            config: Vec::new(),
            config_in_flight: None,
            replaying: false,
            text_open: false,
            message: None,
            tools: BTreeMap::new(),
            parked: HashMap::new(),
            denied: false,
            outcome: None,
            session_gone: false,
            context_used: None,
            context_size: None,
            prompts_in_flight: 0,
            steering_supported: false,
        }
    }

    /// Cómo terminó el turno, si ya se sabe.
    #[must_use]
    pub fn outcome(&self) -> Option<&Outcome> {
        self.outcome.as_ref()
    }

    /// La sesión que se quiso reanudar ya no existe.
    #[must_use]
    pub const fn session_gone(&self) -> bool {
        self.session_gone
    }

    /// Inyecta un mensaje con un segundo `session/prompt` sobre la sesión viva (`PP-10`).
    ///
    /// # Errors
    ///
    /// [`SteerError::NotSupported`] si el agente no anunció `steering.supported`, o
    /// [`SteerError::NoActiveTurn`] si no hay prompt en vuelo.
    pub fn steer(&mut self, text: &str) -> Result<Vec<Action>, SteerError> {
        if !self.steering_supported {
            return Err(SteerError::NotSupported);
        }
        let Some(session) = self.session.clone() else {
            return Err(SteerError::NoActiveTurn);
        };
        if self.prompts_in_flight == 0 || self.outcome.is_some() {
            return Err(SteerError::NoActiveTurn);
        }
        self.prompts_in_flight += 1;
        Ok(vec![self.call(
            Request::Prompt,
            "session/prompt",
            json!({"sessionId": session, "prompt": [{"type": "text", "text": text}]}),
        )])
    }

    /// Si el agente anunció que admite inyectar en caliente (`PP-10`).
    #[must_use]
    pub const fn steering_supported(&self) -> bool {
        self.steering_supported
    }

    fn call(&mut self, kind: Request, method: &str, params: Value) -> Action {
        self.next_id += 1;
        self.requests.insert(self.next_id, kind);
        line(json!({"id": self.next_id, "method": method, "params": params}))
    }

    /// Lo primero: `initialize`.
    pub fn start(&mut self) -> Vec<Action> {
        vec![self.call(
            Request::Initialize,
            "initialize",
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "clientCapabilities": {},
                "clientInfo": {"name": "agentforge", "version": env!("CARGO_PKG_VERSION")},
            }),
        )]
    }

    fn fail(&mut self, kind: ProviderErrorKind, message: &str) -> Vec<Action> {
        if self.outcome.is_none() {
            self.outcome = Some(Outcome::Failed {
                kind,
                message: message.to_owned(),
            });
        }
        vec![
            event(AgentEvent::ProviderError {
                kind,
                message: message.to_owned(),
            }),
            Action::CloseStdin,
            Action::Stop,
        ]
    }

    /// Los `mcpServers` de la sesión. Viajan por stdin: el token no queda en el argv.
    fn mcp_servers(&self) -> Value {
        let env_list = |env: &[(String, String)]| -> Vec<Value> {
            env.iter()
                .map(|(name, value)| json!({"name": name, "value": value}))
                .collect()
        };
        let mut servers = Vec::new();
        if let Some(bridge) = &self.turn.mcp {
            servers.push(json!({
                "name": "agentforge",
                "command": bridge.command,
                "args": bridge.args,
                "env": env_list(&bridge.env),
            }));
        }
        for extra in &self.turn.extra_mcp {
            if let crate::driver::ExtraMcp::Local {
                nombre,
                comando,
                args,
                env,
            } = extra
            {
                servers.push(json!({
                    "name": nombre,
                    "command": comando,
                    "args": args,
                    "env": env_list(env),
                }));
            }
        }
        Value::Array(servers)
    }

    fn on_initialized(&mut self, result: &Value) -> Vec<Action> {
        self.steering_supported = crate::discover::acp_steering_supported(result);
        if result.get("protocolVersion").and_then(Value::as_u64) != Some(PROTOCOL_VERSION) {
            return self.fail(
                ProviderErrorKind::Protocol,
                "El agente habla otra versión de ACP.",
            );
        }
        if let Some(session) = self.turn.resume.clone() {
            let can_load = result
                .pointer("/agentCapabilities/loadSession")
                .and_then(Value::as_bool)
                == Some(true);
            if !can_load {
                self.session_gone = true;
                return self.fail(
                    ProviderErrorKind::Other,
                    "Este agente no puede reanudar sesiones.",
                );
            }
            self.replaying = true;
            return vec![self.call(
                Request::Open,
                "session/load",
                json!({"sessionId": session, "cwd": self.turn.cwd, "mcpServers": self.mcp_servers()}),
            )];
        }
        vec![self.call(
            Request::Open,
            "session/new",
            json!({"cwd": self.turn.cwd, "mcpServers": self.mcp_servers()}),
        )]
    }

    fn on_opened(&mut self, result: &Value) -> Vec<Action> {
        self.replaying = false;
        let session = self
            .turn
            .resume
            .clone()
            .or_else(|| string(result, "sessionId"));
        let Some(session) = session else {
            return self.fail(
                ProviderErrorKind::Protocol,
                "El agente no devolvió la sesión.",
            );
        };
        self.session = Some(session.clone());
        // Solo se configura lo que el agente ofrece. `session/load` no siempre lo dice.
        let offered: Option<Vec<String>> = result
            .get("configOptions")
            .and_then(Value::as_array)
            .map(|options| {
                options
                    .iter()
                    .filter_map(|option| string(option, "id"))
                    .collect()
            });
        let wanted = [
            ("mode", self.turn.session_mode.clone()),
            ("model", self.turn.model.clone()),
            ("effort", self.turn.effort.clone()),
        ];
        for (id, value) in wanted {
            let Some(value) = value else {
                continue;
            };
            match &offered {
                Some(offered) if !offered.iter().any(|known| known == id) => {
                    if id == "model" {
                        return self.fail(
                            ProviderErrorKind::Other,
                            "Este agente no permite elegir modelo.",
                        );
                    }
                }
                _ => self.config.push((id.to_owned(), value)),
            }
        }
        let mut actions = vec![event(AgentEvent::SessionStarted {
            session_id: session,
            session_path: None,
        })];
        actions.extend(self.next_step());
        actions
    }

    /// La siguiente opción por configurar o, si no queda ninguna, el prompt.
    fn next_step(&mut self) -> Vec<Action> {
        let Some(session) = self.session.clone() else {
            return Vec::new();
        };
        if !self.config.is_empty() {
            let (id, value) = self.config.remove(0);
            self.config_in_flight = Some(id.clone());
            return vec![self.call(
                Request::Config,
                "session/set_config_option",
                json!({"sessionId": session, "configId": id, "value": value}),
            )];
        }
        let prompt = std::mem::take(&mut self.turn.prompt);
        let attachments = std::mem::take(&mut self.turn.attachments);
        self.prompts_in_flight += 1;
        vec![self.call(
            Request::Prompt,
            "session/prompt",
            json!({
                "sessionId": session,
                "prompt": crate::attachments::acp_prompt(&prompt, &attachments),
            }),
        )]
    }

    fn on_prompt_done(&mut self, result: &Value) -> Vec<Action> {
        self.prompts_in_flight = self.prompts_in_flight.saturating_sub(1);
        let mut actions = Vec::new();
        if std::mem::take(&mut self.text_open) {
            actions.push(event(AgentEvent::TextEnd));
        }
        let context_tokens = self.context_used.take();
        let context_window = self.context_size.take();
        if let Some(usage) = result.get("usage") {
            let tokens = |key: &str| usage.get(key).and_then(Value::as_u64);
            actions.push(event(AgentEvent::Usage {
                input_tokens: tokens("inputTokens"),
                output_tokens: tokens("outputTokens"),
                cost_micro_usd: None,
                context_tokens,
                context_window,
            }));
        } else if context_tokens.is_some() || context_window.is_some() {
            actions.push(event(AgentEvent::Usage {
                input_tokens: None,
                output_tokens: None,
                cost_micro_usd: None,
                context_tokens,
                context_window,
            }));
        }
        let stop = result.get("stopReason").and_then(Value::as_str);
        let failure = match stop {
            Some("end_turn") => None,
            // Rechazar un permiso cierra el turno así, y es lo que el usuario pidió.
            Some("cancelled") if self.denied => None,
            Some("cancelled") => Some("El agente canceló el turno.".to_owned()),
            Some("max_tokens") => Some("El agente alcanzó su límite de tokens.".to_owned()),
            Some("max_turn_requests") => Some("El agente alcanzó su límite de pasos.".to_owned()),
            Some("refusal") => Some("El agente se negó a responder.".to_owned()),
            other => Some(format!(
                "El agente terminó con un motivo desconocido: {other:?}."
            )),
        };
        // Con otro prompt en vuelo (el *steer*, `PP-10` precisión 3), este no cierra el turno:
        // un `cancelled` suyo es el prompt sustituido, no un fallo, y el cierre sale solo al llegar a 0.
        if self.prompts_in_flight > 0 && matches!(stop, Some("cancelled" | "end_turn")) {
            return actions;
        }
        if let Some(message) = failure {
            actions.extend(self.fail(ProviderErrorKind::Other, &message));
            return actions;
        }
        self.outcome = Some(Outcome::Success);
        actions.extend([
            event(AgentEvent::TurnCompleted {
                final_text: None,
                stop: StopReason::EndTurn,
            }),
            Action::CloseStdin,
            Action::Stop,
        ]);
        actions
    }

    fn on_response(&mut self, id: u64, value: &Value) -> Vec<Action> {
        let Some(kind) = self.requests.remove(&id) else {
            return Vec::new();
        };
        if let Some(error) = value.get("error") {
            let code = error.get("code").and_then(Value::as_i64);
            let message = string(error, "message").unwrap_or_else(|| error.to_string());
            if kind == Request::Open && self.turn.resume.is_some() {
                self.session_gone = true;
            }
            if kind == Request::Prompt {
                self.prompts_in_flight = self.prompts_in_flight.saturating_sub(1);
            }
            // Un nivel que el agente ya no admite no hunde el turno: se sigue sin él.
            let configured = self.config_in_flight.take();
            if kind == Request::Config && configured.as_deref() == Some("effort") {
                return self.next_step();
            }
            let class = if code == Some(AUTH_REQUIRED) {
                ProviderErrorKind::Auth
            } else {
                classify_error(&message)
            };
            return self.fail(class, &message);
        }
        let result = value.get("result").unwrap_or(&Value::Null);
        match kind {
            Request::Initialize => self.on_initialized(result),
            Request::Open => self.on_opened(result),
            Request::Config => self.on_configured(result),
            Request::Prompt => self.on_prompt_done(result),
        }
    }

    /// Tras fijar una opción. Si era el modelo y el nivel de esfuerzo ya no está entre los que ofrece,
    /// se descarta en vez de mandar una orden que el agente rechazaría. OpenCode 2.3.0 a veces responde
    /// con el modelo anterior: entonces sus niveles no son los de este, y el nivel se manda igual (si
    /// lo rechaza, el turno sigue sin él).
    fn on_configured(&mut self, result: &Value) -> Vec<Action> {
        let in_flight = self.config_in_flight.take();
        let for_this_model =
            current_model(result).is_none_or(|current| Some(current) == self.turn.model.as_deref());
        if in_flight.as_deref() == Some("model")
            && for_this_model
            && let Some(index) = self.config.iter().position(|(id, _)| id == "effort")
            && let Some(levels) = offered_efforts(result)
            && !levels.contains(&self.config[index].1)
        {
            self.config.remove(index);
        }
        self.next_step()
    }

    fn on_permission(&mut self, id: Value, params: &Value) -> Vec<Action> {
        let call = params.get("toolCall").unwrap_or(&Value::Null);
        let kind = string(call, "kind").unwrap_or_default();
        let name = string(call, "name").unwrap_or_default();
        let (tool, input) = match kind.as_str() {
            "execute" => (
                "Bash".to_owned(),
                json!({"command": command_of(call).or_else(|| string(call, "title"))}),
            ),
            "edit" | "delete" | "move" => {
                let content = call
                    .get("rawInput")
                    .and_then(|input| string(input, "content"))
                    .or_else(|| {
                        call.get("content")?
                            .as_array()?
                            .iter()
                            .find_map(|item| string(item, "newText"))
                    });
                (
                    "Write".to_owned(),
                    json!({"file_path": path_of(call), "content": content}),
                )
            }
            "read" => ("Read".to_owned(), json!({"file_path": path_of(call)})),
            _ => (
                if name.is_empty() {
                    "Herramienta".to_owned()
                } else {
                    name
                },
                call.get("rawInput").cloned().unwrap_or(Value::Null),
            ),
        };
        let options = params
            .get("options")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        let option = |wanted: &str| {
            options
                .iter()
                .find(|option| option.get("kind").and_then(Value::as_str) == Some(wanted))
                .and_then(|option| string(option, "optionId"))
        };
        let key = id.to_string();
        self.parked.insert(
            key.clone(),
            Parked {
                id,
                call: string(call, "toolCallId"),
                tool: tool.clone(),
                allow: option("allow_once"),
                reject: option("reject_once"),
            },
        );
        vec![Action::Ask {
            key,
            tool,
            input: input.to_string(),
        }]
    }

    /// La respuesta a una petición de permiso.
    pub fn answer(&mut self, key: &str, allow: bool, message: Option<&str>) -> Vec<Action> {
        let Some(parked) = self.parked.remove(key) else {
            return Vec::new();
        };
        let chosen = if allow { parked.allow } else { parked.reject };
        let outcome = match chosen {
            Some(option) => json!({"outcome": "selected", "optionId": option}),
            None => json!({"outcome": "cancelled"}),
        };
        let mut actions = vec![line(
            json!({"id": parked.id, "result": {"outcome": outcome}}),
        )];
        if !allow {
            self.denied = true;
            actions.push(event(AgentEvent::PermissionDenied {
                call_id: parked.call,
                tool: parked.tool,
                detail: message.map(str::to_owned),
            }));
        }
        actions
    }

    fn on_tool(&mut self, update: &Value) -> Vec<Action> {
        let Some(id) = string(update, "toolCallId") else {
            return Vec::new();
        };
        let tool = self.tools.entry(id.clone()).or_default();
        if let Some(kind) = string(update, "kind") {
            tool.kind = kind;
        }
        if let Some(name) = string(update, "name") {
            tool.name = name;
        }
        if let Some(path) = path_of(update) {
            tool.path = Some(path);
        }
        let status = update.get("status").and_then(Value::as_str);
        let mut actions = Vec::new();
        // El primer aviso llega sin entrada: la herramienta se muestra cuando ya se sabe qué hace.
        let has_input = update
            .get("rawInput")
            .and_then(Value::as_object)
            .is_some_and(|input| !input.is_empty());
        if !tool.started && (has_input || matches!(status, Some("completed" | "failed"))) {
            tool.started = true;
            let (name, detail) = title_of(&tool.kind, &tool.name, update);
            let title = if detail.is_empty() {
                name
            } else {
                format!("{name}: {detail}")
            };
            actions.push(event(AgentEvent::ToolStarted {
                call_id: id.clone(),
                title,
                input: update
                    .get("rawInput")
                    .map(ToString::to_string)
                    .unwrap_or_default(),
            }));
        }
        let text: String = update
            .get("content")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter_map(|item| item.pointer("/content/text").and_then(Value::as_str))
            .collect();
        if !text.is_empty() {
            tool.output = text;
        }
        let ok = match status {
            Some("completed") => true,
            Some("failed") => false,
            _ => return actions,
        };
        if tool.finished {
            return actions;
        }
        tool.finished = true;
        if !tool.output.is_empty() {
            actions.push(event(AgentEvent::ToolOutput {
                call_id: id.clone(),
                chunk: std::mem::take(&mut tool.output),
            }));
        }
        let exit_code = update
            .pointer("/rawOutput/metadata/exit")
            .and_then(Value::as_i64)
            .and_then(|code| i32::try_from(code).ok());
        actions.push(event(AgentEvent::ToolFinished {
            call_id: id,
            ok,
            exit_code,
        }));
        if ok
            && matches!(tool.kind.as_str(), "edit" | "delete" | "move")
            && let Some(path) = tool.path.clone()
        {
            actions.push(event(AgentEvent::FileTouched { path }));
        }
        actions
    }

    fn on_update(&mut self, update: &Value, raw: &[u8]) -> Vec<Action> {
        let kind = update.get("sessionUpdate").and_then(Value::as_str);
        // Lo que reenvía al cargar una sesión no es de este turno.
        if self.replaying {
            return Vec::new();
        }
        match kind {
            Some("agent_message_chunk") => {
                let mut actions = Vec::new();
                let message = string(update, "messageId");
                if self.text_open && message.is_some() && message != self.message {
                    actions.push(event(AgentEvent::TextEnd));
                }
                self.message = message;
                if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) {
                    self.text_open = true;
                    actions.push(event(AgentEvent::TextDelta {
                        text: text.to_owned(),
                    }));
                }
                actions
            }
            Some("agent_thought_chunk") => update
                .pointer("/content/text")
                .and_then(Value::as_str)
                .map(|text| {
                    vec![event(AgentEvent::Reasoning {
                        text: text.to_owned(),
                    })]
                })
                .unwrap_or_default(),
            Some("tool_call" | "tool_call_update") => {
                let mut actions = Vec::new();
                if std::mem::take(&mut self.text_open) {
                    actions.push(event(AgentEvent::TextEnd));
                }
                actions.extend(self.on_tool(update));
                actions
            }
            // Lo que ocupa el contexto: se informa con el `Usage` del final del prompt.
            Some("usage_update") => {
                if let Some(used) = update.get("used").and_then(Value::as_u64) {
                    self.context_used = Some(used);
                }
                if let Some(size) = update.get("size").and_then(Value::as_u64) {
                    self.context_size = Some(size);
                }
                Vec::new()
            }
            // El plan del agente, entero cada vez.
            Some("plan") => {
                let pasos = update
                    .get("entries")
                    .map(|entries| steps_from(entries, &["content"]))
                    .unwrap_or_default();
                if pasos.is_empty() {
                    Vec::new()
                } else {
                    vec![event(AgentEvent::Plan { pasos })]
                }
            }
            // El catálogo que anuncia el proveedor: el motor lo guarda en caché (`PP-04`).
            Some("available_commands_update") => {
                let commands = crate::commands::acp_commands(update);
                if commands.is_empty() {
                    Vec::new()
                } else {
                    vec![event(AgentEvent::AvailableCommands { commands })]
                }
            }
            // Lo que no aporta nada al transcript.
            Some(
                "user_message_chunk"
                | "current_mode_update"
                | "config_option_update"
                | "session_info_update",
            ) => Vec::new(),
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
            (Some("session/request_permission"), Some(id)) => {
                let params = value.get("params").unwrap_or(&Value::Null);
                self.on_permission(id.clone(), params)
            }
            // Ni `fs` ni `terminal` se declaran: toda otra petición se rechaza.
            (Some(_), Some(id)) => vec![
                unrecognized(raw),
                line(json!({"id": id, "error": {"code": -32601, "message": "no admitido"}})),
            ],
            (Some("session/update"), None) => value
                .pointer("/params/update")
                .map(|update| self.on_update(update, raw))
                .unwrap_or_default(),
            (Some(_), None) => vec![unrecognized(raw)],
            (None, Some(id)) => id
                .as_u64()
                .map(|id| self.on_response(id, &value))
                .unwrap_or_default(),
            (None, None) => vec![unrecognized(raw)],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EDIT: &str = include_str!("../../../fixtures/providers/opencode/2.2.1/edit.jsonl");
    const REJECT: &str = include_str!("../../../fixtures/providers/opencode/2.2.1/reject.jsonl");
    const COMMAND: &str = include_str!("../../../fixtures/providers/opencode/2.2.1/command.jsonl");
    const SIMPLE: &str = include_str!("../../../fixtures/providers/opencode/2.2.1/simple.jsonl");

    fn turn() -> AcpTurn {
        AcpTurn {
            prompt: "hola".to_owned(),
            cwd: r"C:\t".to_owned(),
            session_mode: Some("build".to_owned()),
            ..AcpTurn::default()
        }
    }

    #[test]
    fn available_commands_update_produces_an_event() {
        let mut driver = AcpDriver::new(turn());
        let mut actions = driver.start();
        actions
            .extend(driver.on_line(br#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}"#));
        let line = r#"{"method":"session/update","params":{"update":{"sessionUpdate":"available_commands_update","availableCommands":[{"name":"compact","description":"Resume","input":{"hint":"[notas]"}},{"name":"clear"}]}}}"#;
        let actions = driver.on_line(line.as_bytes());
        assert!(actions.iter().any(|action| matches!(
            action,
            Action::Event(AgentEvent::AvailableCommands { commands })
                if commands.iter().any(|c| c.nombre == "compact" && c.pista_argumentos == "[notas]")
                    && commands.iter().any(|c| c.nombre == "clear" && c.accion == af_core::model::AccionComando::ControlLocal)
        )));
    }

    /// Responde a las peticiones de permiso como se hizo en la captura.
    fn replay(text: &str, allow: bool) -> (AcpDriver, Vec<Action>) {
        let mut driver = AcpDriver::new(turn());
        let mut actions = driver.start();
        for line in text.lines().filter(|line| !line.is_empty()) {
            let next = driver.on_line(line.as_bytes());
            let keys: Vec<String> = next
                .iter()
                .filter_map(|action| match action {
                    Action::Ask { key, .. } => Some(key.clone()),
                    _ => None,
                })
                .collect();
            actions.extend(next);
            for key in keys {
                actions.extend(driver.answer(&key, allow, None));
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

    fn asked(actions: &[Action]) -> Vec<(&str, Value)> {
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
        for fixture in [EDIT, COMMAND, SIMPLE, REJECT] {
            let (_, actions) = replay(fixture, true);
            let unknown: Vec<_> = events(&actions)
                .into_iter()
                .filter(|event| matches!(event, AgentEvent::Unrecognized { .. }))
                .collect();
            assert!(unknown.is_empty(), "{unknown:?}");
        }
    }

    #[test]
    fn the_usage_brings_the_context_of_the_last_usage_update() {
        let (_, actions) = replay(SIMPLE, true);
        let usages: Vec<_> = events(&actions)
            .into_iter()
            .filter_map(|event| match event {
                AgentEvent::Usage {
                    context_tokens,
                    context_window,
                    ..
                } => Some((*context_tokens, *context_window)),
                _ => None,
            })
            .collect();
        assert!(!usages.is_empty());
        for (tokens, window) in usages {
            assert!(tokens.is_some());
            assert_eq!(window, Some(200_000));
        }
    }

    #[test]
    fn a_usage_update_without_usage_in_the_result_still_reports_the_context() {
        let mut driver = AcpDriver::new(turn());
        driver.on_update(
            &json!({"sessionUpdate": "usage_update", "used": 9000, "size": 200_000}),
            b"",
        );
        let actions = driver.on_prompt_done(&json!({"stopReason": "end_turn"}));
        assert!(events(&actions).contains(&&AgentEvent::Usage {
            input_tokens: None,
            output_tokens: None,
            cost_micro_usd: None,
            context_tokens: Some(9000),
            context_window: Some(200_000),
        }));
    }

    #[test]
    fn the_session_is_configured_before_the_prompt() {
        let (driver, actions) = replay(SIMPLE, true);
        let sent = written(&actions);
        let methods: Vec<&str> = sent
            .iter()
            .filter_map(|message| message.get("method").and_then(Value::as_str))
            .collect();
        assert_eq!(
            methods,
            [
                "initialize",
                "session/new",
                "session/set_config_option",
                "session/prompt"
            ]
        );
        assert_eq!(sent[2]["params"]["configId"], "mode");
        assert_eq!(sent[2]["params"]["value"], "build");
        assert_eq!(driver.outcome(), Some(&Outcome::Success));
        assert!(actions.contains(&Action::Stop));
    }

    #[test]
    fn the_effort_is_configured_after_the_model() {
        let mut driver = AcpDriver::new(AcpTurn {
            model: Some("falso/dos".to_owned()),
            effort: Some("high".to_owned()),
            ..turn()
        });
        let mut actions = driver.start();
        for line in [
            r#"{"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true}}}"#,
            r#"{"id":2,"result":{"sessionId":"s","configOptions":[
                {"id":"mode"},
                {"id":"model","options":[{"value":"falso/dos"}]},
                {"id":"effort","options":[{"value":"low"},{"value":"high"}]}
            ]}}"#,
            r#"{"id":3,"result":{}}"#,
            r#"{"id":4,"result":{"configOptions":[
                {"id":"effort","options":[{"value":"low"},{"value":"high"}]}
            ]}}"#,
            r#"{"id":5,"result":{}}"#,
        ] {
            actions.extend(driver.on_line(line.as_bytes()));
        }
        let sent = written(&actions);
        let configured: Vec<(&str, &str)> = sent
            .iter()
            .filter(|message| {
                message.get("method").and_then(Value::as_str) == Some("session/set_config_option")
            })
            .map(|message| {
                (
                    message["params"]["configId"].as_str().unwrap(),
                    message["params"]["value"].as_str().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            configured,
            [
                ("mode", "build"),
                ("model", "falso/dos"),
                ("effort", "high")
            ]
        );
        assert_eq!(sent.last().unwrap()["method"], "session/prompt");
    }

    #[test]
    fn an_effort_the_model_no_longer_offers_is_not_sent() {
        let mut driver = AcpDriver::new(AcpTurn {
            model: Some("falso/dos".to_owned()),
            effort: Some("high".to_owned()),
            ..turn()
        });
        let mut actions = driver.start();
        for line in [
            r#"{"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true}}}"#,
            r#"{"id":2,"result":{"sessionId":"s","configOptions":[
                {"id":"mode"},
                {"id":"model","options":[{"value":"falso/dos"}]},
                {"id":"effort","options":[{"value":"low"},{"value":"high"}]}
            ]}}"#,
            r#"{"id":3,"result":{}}"#,
            r#"{"id":4,"result":{"configOptions":[
                {"id":"effort","options":[{"value":"low"}]}
            ]}}"#,
        ] {
            actions.extend(driver.on_line(line.as_bytes()));
        }
        let sent = written(&actions);
        let configs: Vec<&str> = sent
            .iter()
            .filter(|message| {
                message.get("method").and_then(Value::as_str) == Some("session/set_config_option")
            })
            .filter_map(|message| message["params"]["configId"].as_str())
            .collect();
        assert_eq!(configs, ["mode", "model"]);
        assert_eq!(sent.last().unwrap()["method"], "session/prompt");
    }

    #[test]
    fn an_answer_for_the_previous_model_does_not_drop_the_effort() {
        let mut driver = AcpDriver::new(AcpTurn {
            model: Some("falso/dos".to_owned()),
            effort: Some("max".to_owned()),
            ..turn()
        });
        let mut actions = driver.start();
        for line in [
            r#"{"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true}}}"#,
            r#"{"id":2,"result":{"sessionId":"s","configOptions":[
                {"id":"mode"},
                {"id":"model","currentValue":"falso/uno","options":[{"value":"falso/dos"}]},
                {"id":"effort","options":[{"value":"low"}]}
            ]}}"#,
            r#"{"id":3,"result":{}}"#,
            r#"{"id":4,"result":{"configOptions":[
                {"id":"model","currentValue":"falso/uno"},
                {"id":"effort","options":[{"value":"low"}]}
            ]}}"#,
        ] {
            actions.extend(driver.on_line(line.as_bytes()));
        }
        let sent = written(&actions);
        let configs: Vec<&str> = sent
            .iter()
            .filter(|message| {
                message.get("method").and_then(Value::as_str) == Some("session/set_config_option")
            })
            .filter_map(|message| message["params"]["configId"].as_str())
            .collect();
        assert_eq!(configs, ["mode", "model", "effort"]);
    }

    #[test]
    fn an_effort_the_agent_rejects_does_not_fail_the_turn() {
        let mut driver = AcpDriver::new(AcpTurn {
            model: Some("falso/dos".to_owned()),
            effort: Some("high".to_owned()),
            ..turn()
        });
        let mut actions = driver.start();
        for line in [
            r#"{"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true}}}"#,
            r#"{"id":2,"result":{"sessionId":"s","configOptions":[
                {"id":"mode"},
                {"id":"model","options":[{"value":"falso/dos"}]},
                {"id":"effort","options":[{"value":"low"},{"value":"high"}]}
            ]}}"#,
            r#"{"id":3,"result":{}}"#,
            r#"{"id":4,"result":{}}"#,
            r#"{"id":5,"error":{"code":-32602,"message":"nivel no válido"}}"#,
        ] {
            actions.extend(driver.on_line(line.as_bytes()));
        }
        let sent = written(&actions);
        assert_eq!(sent.last().unwrap()["method"], "session/prompt");
        assert_eq!(driver.outcome(), None);
    }

    #[test]
    fn an_edit_asks_with_its_file_and_is_reported() {
        let (_, actions) = replay(EDIT, true);
        let list = asked(&actions);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].0, "Write");
        assert_eq!(list[0].1["file_path"], r"<temp>\nota.txt");
        assert_eq!(list[0].1["content"], "hola");
        assert_eq!(
            written(&actions).last().unwrap()["result"]["outcome"]["optionId"],
            "once"
        );
        let all = events(&actions);
        assert!(all.iter().any(
            |event| matches!(event, AgentEvent::ToolStarted { title, .. } if title == r"Edit: <temp>\nota.txt")
        ));
        assert!(all.iter().any(
            |event| matches!(event, AgentEvent::FileTouched { path } if path == r"<temp>\nota.txt")
        ));
    }

    #[test]
    fn rejecting_ends_the_turn_without_it_being_a_failure() {
        let (driver, actions) = replay(REJECT, false);
        assert_eq!(driver.outcome(), Some(&Outcome::Success));
        assert_eq!(
            written(&actions).last().unwrap()["result"]["outcome"]["optionId"],
            "reject"
        );
        let all = events(&actions);
        assert!(
            all.iter()
                .any(|event| matches!(event, AgentEvent::PermissionDenied { .. }))
        );
        assert!(
            !all.iter()
                .any(|event| matches!(event, AgentEvent::FileTouched { .. }))
        );
    }

    #[test]
    fn a_command_asks_with_the_command_and_shows_its_output_once() {
        let (_, actions) = replay(COMMAND, true);
        let list = asked(&actions);
        assert_eq!(list[0].0, "Bash");
        assert_eq!(list[0].1["command"], "git --version");
        let all = events(&actions);
        assert_eq!(
            all.iter()
                .filter(|event| matches!(event, AgentEvent::ToolStarted { .. }))
                .count(),
            1
        );
        assert_eq!(
            all.iter()
                .filter(|event| matches!(event, AgentEvent::ToolOutput { .. }))
                .count(),
            1
        );
        assert!(
            all.iter()
                .any(|event| matches!(event, AgentEvent::Reasoning { .. }))
        );
    }

    #[test]
    fn it_never_chooses_always() {
        let mut driver = AcpDriver::new(turn());
        let request = json!({"jsonrpc": "2.0", "id": 9, "method": "session/request_permission", "params": {
            "toolCall": {"toolCallId": "t", "kind": "edit", "rawInput": {"path": "a"}},
            "options": [
                {"optionId": "x", "kind": "allow_always"},
                {"optionId": "y", "kind": "reject_always"},
            ],
        }});
        driver.on_line(request.to_string().as_bytes());
        let actions = driver.answer("9", true, None);
        assert_eq!(
            written(&actions)[0]["result"]["outcome"]["outcome"],
            "cancelled"
        );
    }

    #[test]
    fn another_version_stops_before_the_prompt() {
        let mut driver = AcpDriver::new(turn());
        driver.start();
        let actions = driver.on_line(br#"{"id":1,"result":{"protocolVersion":2}}"#);
        assert!(written(&actions).is_empty());
        assert!(matches!(
            driver.outcome(),
            Some(Outcome::Failed {
                kind: ProviderErrorKind::Protocol,
                ..
            })
        ));
    }

    #[test]
    fn resuming_loads_ignores_the_replay_and_needs_the_capability() {
        let mut driver = AcpDriver::new(AcpTurn {
            resume: Some("ses".to_owned()),
            session_mode: None,
            ..turn()
        });
        driver.start();
        let actions = driver.on_line(
            br#"{"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true}}}"#,
        );
        assert_eq!(written(&actions)[0]["method"], "session/load");
        let replay = driver.on_line(
            br#"{"method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"viejo"}}}}"#,
        );
        assert!(replay.is_empty());
        let actions = driver.on_line(br#"{"id":2,"result":null}"#);
        assert_eq!(written(&actions)[0]["method"], "session/prompt");

        let mut driver = AcpDriver::new(AcpTurn {
            resume: Some("ses".to_owned()),
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{"protocolVersion":1}}"#);
        assert!(driver.session_gone());
    }

    #[test]
    fn a_model_the_agent_does_not_offer_is_not_ignored() {
        let mut driver = AcpDriver::new(AcpTurn {
            model: Some("otro".to_owned()),
            ..turn()
        });
        driver.start();
        driver.on_line(br#"{"id":1,"result":{"protocolVersion":1}}"#);
        driver.on_line(br#"{"id":2,"result":{"sessionId":"s","configOptions":[{"id":"mode"}]}}"#);
        assert!(matches!(driver.outcome(), Some(Outcome::Failed { .. })));
    }

    #[test]
    fn auth_required_is_an_auth_failure() {
        let mut driver = AcpDriver::new(turn());
        driver.start();
        driver.on_line(br#"{"id":1,"error":{"code":-32000,"message":"Authentication required"}}"#);
        assert!(matches!(
            driver.outcome(),
            Some(Outcome::Failed {
                kind: ProviderErrorKind::Auth,
                ..
            })
        ));
    }

    #[test]
    fn another_request_gets_an_error_and_never_waits() {
        let mut driver = AcpDriver::new(turn());
        let actions = driver.on_line(br#"{"id":4,"method":"fs/read_text_file","params":{}}"#);
        assert_eq!(written(&actions)[0]["error"]["code"], -32601);
    }

    #[test]
    fn a_plan_update_is_the_plan_of_the_agent() {
        // Forma según la documentación de la CLI: sin fixture real.
        let raw = r#"{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"ses","update":{"sessionUpdate":"plan","entries":[{"content":"Leer el código","priority":"high","status":"completed"},{"content":"Escribir el cambio","priority":"medium","status":"in_progress"},{"content":"Probar","priority":"low","status":"pending"}]}}}"#;
        let actions = AcpDriver::new(turn()).on_line(raw.as_bytes());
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
        let empty = AcpDriver::new(turn()).on_line(
            br#"{"method":"session/update","params":{"update":{"sessionUpdate":"plan","entries":[]}}}"#,
        );
        assert!(empty.is_empty());
    }
    #[test]
    fn an_acp_steer_does_not_end_the_running_turn() {
        let mut driver = AcpDriver::new(turn());
        driver.start();
        assert_eq!(
            driver.steer("antes"),
            Err(crate::driver::SteerError::NotSupported),
            "sin initialize no hay steering anunciado"
        );
        driver.on_line(
            br#"{"id":1,"result":{"protocolVersion":1,"_meta":{"steering":{"supported":true}}}}"#,
        );
        driver.on_line(br#"{"id":2,"result":{"sessionId":"s1","configOptions":[{"id":"mode","options":[{"value":"build"}]}]}}"#);
        driver.on_line(br#"{"id":3,"result":{}}"#);
        // id 4 es el prompt inicial en vuelo; el *steer* manda otro `session/prompt` (id 5).
        let actions = driver.steer("mejor así").unwrap();
        let sent = written(&actions);
        assert_eq!(sent.last().unwrap()["method"], "session/prompt");
        assert_eq!(sent.last().unwrap()["params"]["sessionId"], "s1");
        assert_eq!(
            sent.last().unwrap()["params"]["prompt"][0]["text"],
            "mejor así"
        );
        // El prompt sustituido responde `cancelled`: ni fallo ni cierre (precisión 3).
        let cancelled = driver.on_line(br#"{"id":4,"result":{"stopReason":"cancelled"}}"#);
        assert_eq!(driver.outcome(), None);
        assert!(!cancelled.contains(&Action::CloseStdin));
        assert!(!cancelled.contains(&Action::Stop));
        assert!(
            !events(&cancelled)
                .iter()
                .any(|e| matches!(e, AgentEvent::TurnCompleted { .. }))
        );
        let done = driver.on_line(br#"{"id":5,"result":{"stopReason":"end_turn"}}"#);
        assert_eq!(driver.outcome(), Some(&Outcome::Success));
        assert!(
            events(&done)
                .iter()
                .any(|e| matches!(e, AgentEvent::TurnCompleted { .. }))
        );
        assert!(done.contains(&Action::CloseStdin) && done.contains(&Action::Stop));
    }
}
