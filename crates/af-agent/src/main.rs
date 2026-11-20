//! `af-agent`: el agente propio de AgentForge para los proveedores de API, como Openference.
//!
//! Habla ACP por stdio con el núcleo, igual que OpenCode, así que le sirven el driver, las tarjetas de
//! permiso, los modos y el selector de modelo. Por dentro llama a una API compatible con OpenAI
//! (`/models` y `/chat/completions` en streaming) y ejecuta sus propias herramientas.
//!
//! **Entorno:** `AF_AGENT_KEY` (la clave; solo la recibe este proceso), `AF_AGENT_CONFIG` (JSON con
//! `base_url`, `proveedor`, `modelo` y `permission`, como lo genera el núcleo), `AF_AGENT_STATE` (la
//! carpeta de sus sesiones) y `AF_AGENT_NO_REPO_CONFIG` (no leer `AGENTS.md` del repositorio, Q23).

mod agent;
mod api;
mod mcp;
mod out;
mod permission;
mod state;
mod tools;

use std::collections::HashMap;
use std::env;
use std::io::{self, BufRead};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::thread;

use serde_json::{Value, json};

use crate::api::{Api, ApiError};
use crate::out::Out;
use crate::state::{Model, Session};

/// La variable con la clave. Solo la lee este proceso: no se pasa a los comandos ni a los servidores MCP.
pub(crate) const KEY_ENV: &str = "AF_AGENT_KEY";

/// El error de ACP que el núcleo entiende como «sin sesión».
const AUTH_REQUIRED: i64 = -32000;
const INVALID_PARAMS: i64 = -32602;
const INTERNAL: i64 = -32603;

/// Lo que llega por el entorno.
pub(crate) struct Setup {
    pub(crate) key: Option<String>,
    pub(crate) base_url: String,
    /// El nombre del proveedor, para los mensajes.
    pub(crate) provider: String,
    /// El modelo que se usa sin elegir otro.
    pub(crate) default_model: Option<String>,
    pub(crate) config: Value,
    pub(crate) state_dir: PathBuf,
    pub(crate) repo_config: bool,
}

impl Setup {
    fn read() -> Self {
        let config: Value = env::var("AF_AGENT_CONFIG")
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or(Value::Null);
        let text = |key: &str| config.get(key).and_then(Value::as_str).map(str::to_owned);
        Self {
            key: env::var(KEY_ENV)
                .ok()
                .map(|key| key.trim().to_owned())
                .filter(|key| !key.is_empty()),
            base_url: text("base_url")
                .unwrap_or_else(|| "https://api.openference.com/v1".to_owned()),
            provider: text("proveedor").unwrap_or_else(|| "la API".to_owned()),
            default_model: text("modelo"),
            state_dir: env::var_os("AF_AGENT_STATE")
                .filter(|dir| !dir.is_empty())
                .map_or_else(
                    || env::temp_dir().join("af-agent").join("estado"),
                    PathBuf::from,
                ),
            repo_config: env::var_os("AF_AGENT_NO_REPO_CONFIG").is_none(),
            config,
        }
    }
}

/// El agente: sus sesiones y lo que necesita para atenderlas.
pub(crate) struct Agent {
    pub(crate) setup: Setup,
    pub(crate) out: Arc<Out>,
    pub(crate) cancelled: Arc<AtomicBool>,
    pub(crate) sessions: HashMap<String, Session>,
    /// Los `mcpServers` de cada sesión, como llegaron.
    pub(crate) mcp_specs: HashMap<String, Vec<Value>>,
    pub(crate) models: Vec<Model>,
    pub(crate) api: Option<Api>,
    /// El id de la siguiente petición del agente al núcleo (permisos).
    pub(crate) next_request: u64,
}

impl Agent {
    fn text(params: &Value, key: &str) -> String {
        params
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    }

    /// La API y sus modelos, la primera vez que hacen falta. El error ya va en formato ACP.
    fn connect(&mut self) -> Result<(), (i64, String)> {
        if self.api.is_some() && !self.models.is_empty() {
            return Ok(());
        }
        let Some(key) = self.setup.key.clone() else {
            return Err((
                AUTH_REQUIRED,
                format!(
                    "Falta la clave de API de {}: ponla en Ajustes → Proveedores.",
                    self.setup.provider
                ),
            ));
        };
        let failed = |error: ApiError| {
            let code = if error.is_auth() {
                AUTH_REQUIRED
            } else {
                INTERNAL
            };
            (code, error.message)
        };
        let api = Api::new(&self.setup.base_url, &key).map_err(failed)?;
        let models = state::catalog(&api, &self.setup.base_url, &key).map_err(failed)?;
        if models.is_empty() {
            return Err((
                INTERNAL,
                format!(
                    "{} no ofrece ningún modelo de texto a esta clave.",
                    self.setup.provider
                ),
            ));
        }
        self.models = models;
        self.api = Some(api);
        Ok(())
    }

    fn default_model(&self) -> String {
        self.setup
            .default_model
            .as_ref()
            .filter(|wanted| self.models.iter().any(|model| &model.api.id == *wanted))
            .cloned()
            .or_else(|| self.models.first().map(|model| model.api.id.clone()))
            .unwrap_or_default()
    }

    fn options(&self, session: &str) -> Value {
        self.sessions.get(session).map_or(Value::Null, |session| {
            state::config_options(&self.models, session)
        })
    }

    fn open(&mut self, id: &Value, params: &Value, load: bool) {
        if let Err((code, message)) = self.connect() {
            self.out.error(id, code, &message);
            return;
        }
        let cwd = Self::text(params, "cwd");
        let session = if load {
            let wanted = Self::text(params, "sessionId");
            let Some(mut session) = Session::load(&self.setup.state_dir, &wanted) else {
                self.out.error(id, INVALID_PARAMS, "Session not found");
                return;
            };
            if !cwd.is_empty() {
                session.cwd = cwd;
            }
            session
        } else {
            Session {
                id: Session::new_id(),
                cwd,
                model: self.default_model(),
                effort: None,
                mode: "build".to_owned(),
                messages: Vec::new(),
            }
        };
        if let Err(error) = session.save(&self.setup.state_dir) {
            self.out.error(
                id,
                INTERNAL,
                &format!("no se pudo guardar la sesión: {error}"),
            );
            return;
        }
        let specs = params
            .get("mcpServers")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let session_id = session.id.clone();
        self.mcp_specs.insert(session_id.clone(), specs);
        self.sessions.insert(session_id.clone(), session);
        let options = self.options(&session_id);
        if load {
            self.out.result(id, json!({"configOptions": options}));
        } else {
            self.out.result(
                id,
                json!({"sessionId": session_id, "configOptions": options}),
            );
        }
    }

    fn set_option(&mut self, id: &Value, params: &Value) {
        let session_id = Self::text(params, "sessionId");
        let value = Self::text(params, "value");
        let config = Self::text(params, "configId");
        let models = self.models.clone();
        let Some(session) = self.sessions.get_mut(&session_id) else {
            self.out.error(id, INVALID_PARAMS, "Session not found");
            return;
        };
        match config.as_str() {
            "mode" if value == "build" || value == "plan" => session.mode = value,
            "model" => {
                let Some(model) = models
                    .iter()
                    .find(|model| model.slug == value || model.api.id == value)
                else {
                    self.out
                        .error(id, INVALID_PARAMS, &format!("modelo desconocido: {value}"));
                    return;
                };
                if session
                    .effort
                    .as_ref()
                    .is_some_and(|effort| !model.api.efforts.contains(effort))
                {
                    session.effort = None;
                }
                session.model.clone_from(&model.api.id);
            }
            "effort" => {
                let offered = models
                    .iter()
                    .find(|model| model.api.id == session.model)
                    .is_some_and(|model| model.api.efforts.contains(&value));
                if value == "default" {
                    session.effort = None;
                } else if offered {
                    session.effort = Some(value);
                } else {
                    self.out.error(
                        id,
                        INVALID_PARAMS,
                        &format!("el modelo {} no admite el esfuerzo {value}", session.model),
                    );
                    return;
                }
            }
            _ => {
                self.out
                    .error(id, INVALID_PARAMS, &format!("opción desconocida: {config}"));
                return;
            }
        }
        let _ = session.save(&self.setup.state_dir);
        let options = self.options(&session_id);
        self.out.result(id, json!({"configOptions": options}));
    }

    fn handle(&mut self, message: &Value, inbox: &Receiver<Value>) {
        let id = message.get("id").cloned().unwrap_or(Value::Null);
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        let Some(method) = message.get("method").and_then(Value::as_str) else {
            return;
        };
        match method {
            "initialize" => self.out.result(
                &id,
                json!({
                    "protocolVersion": 1,
                    "agentCapabilities": {
                        "loadSession": true,
                        "promptCapabilities": {"image": true, "embeddedContext": false},
                    },
                    "authMethods": [],
                    "agentInfo": {"name": "af-agent", "version": env!("CARGO_PKG_VERSION")},
                }),
            ),
            "session/new" => self.open(&id, &params, false),
            "session/load" => self.open(&id, &params, true),
            "session/set_config_option" => self.set_option(&id, &params),
            "session/prompt" => {
                self.cancelled.store(false, Ordering::SeqCst);
                self.prompt(&id, &params, inbox);
            }
            // Ya lo marcó el lector; sin un turno en curso no hay nada que parar.
            "session/cancel" => {}
            _ if !id.is_null() => self.out.error(&id, -32601, "no admitido"),
            _ => {}
        }
    }
}

/// Lee stdin en otro hilo: así un `session/cancel` llega aunque el bucle esté esperando a la API.
fn reader(cancelled: Arc<AtomicBool>) -> Receiver<Value> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        for line in io::stdin().lock().lines() {
            let Ok(line) = line else {
                break;
            };
            let Ok(value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if value.get("method").and_then(Value::as_str) == Some("session/cancel") {
                cancelled.store(true, Ordering::SeqCst);
            }
            if sender.send(value).is_err() {
                break;
            }
        }
    });
    receiver
}

fn main() -> ExitCode {
    let cancelled = Arc::new(AtomicBool::new(false));
    let inbox = reader(Arc::clone(&cancelled));
    let mut agent = Agent {
        setup: Setup::read(),
        out: Arc::new(Out::new()),
        cancelled,
        sessions: HashMap::new(),
        mcp_specs: HashMap::new(),
        models: Vec::new(),
        api: None,
        next_request: 0,
    };
    while let Ok(message) = inbox.recv() {
        agent.handle(&message, &inbox);
    }
    ExitCode::SUCCESS
}
