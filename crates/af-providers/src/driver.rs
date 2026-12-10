//! El contrato con las CLIs: un plan por turno y un driver sans-IO que convierte líneas en acciones.

use std::ffi::OsString;
use std::path::Path;

use af_core::agent::{AgentEvent, ProviderErrorKind};
use af_core::attachments::Contenido;
use af_core::model::ModoPermisos;
use af_process::EnvAdditions;
use af_process::argval::{Charset, ValueRejected, safe_value};
use serde_json::{Map, Value, json};

use crate::acp::{AcpDriver, AcpTurn};
use crate::claude;
use crate::codex::{CodexDriver, CodexOperation, CodexSkillRef, CodexTurn};
use crate::manifest::{Familia, Manifest};
use crate::ndjson::NdjsonDriver;

/// Cómo terminó un turno, según lo que dijo la CLI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Terminó bien.
    Success,
    /// Falló.
    Failed {
        /// Tipo.
        kind: ProviderErrorKind,
        /// Descripción.
        message: String,
    },
}

/// Lo que el motor debe hacer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Escribir en la entrada del proceso.
    Write(Vec<u8>),
    /// Cerrar la entrada del proceso.
    CloseStdin,
    /// Pasó algo.
    Event(AgentEvent),
    /// La CLI pide permiso y espera. Se responde con [`Driver::answer`].
    Ask {
        /// Su clave, para responder.
        key: String,
        /// La herramienta, en el formato de Claude.
        tool: String,
        /// Su entrada, en JSON y en el formato de Claude.
        input: String,
    },
    /// El turno terminó y esta CLI no sale sola.
    Stop,
}

/// El servidor MCP de AgentForge en un turno, como lo ve la CLI. El token nunca va en el argv.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct McpBridge {
    /// El binario de `af-mcp`.
    pub command: String,
    /// Sus argumentos: el pipe del núcleo.
    pub args: Vec<String>,
    /// Su entorno: el token del turno, sus herramientas y, en WSL, `WSLENV`.
    pub env: Vec<(String, String)>,
    /// El `mcp.json` del turno, para las CLIs que lo leen de un archivo.
    pub config_file: Option<String>,
    /// Si el turno recibe herramientas de orquestación, además de `approve`.
    pub tools: bool,
}

/// Un servidor MCP del usuario, tal como hay que pasárselo a una CLI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExtraMcp {
    /// Un proceso local.
    Local {
        /// El nombre con que lo ve la CLI.
        nombre: String,
        /// El ejecutable.
        comando: String,
        /// Sus argumentos.
        args: Vec<String>,
        /// Sus variables de entorno. Sus valores nunca van en el argv.
        env: Vec<(String, String)>,
    },
    /// Un servidor remoto.
    Remoto {
        /// El nombre con que lo ve la CLI.
        nombre: String,
        /// Su dirección.
        url: String,
        /// Las cabeceras de cada petición.
        cabeceras: Vec<(String, String)>,
    },
}

/// El plazo de una llamada a AgentForge: una espera dura 120 s como mucho, y crear un worktree es rápido.
pub const BRIDGE_TOOL_TIMEOUT_SECS: u64 = 600;

/// Lo que varía de un turno a otro.
#[derive(Debug, Clone)]
pub struct TurnSpec<'a> {
    /// El proveedor.
    pub manifest: &'a Manifest,
    /// El modo de permisos.
    pub mode: ModoPermisos,
    /// El preajuste nativo elegido. Si ya no existe, se usa el modo canónico.
    pub preset: Option<&'a str>,
    /// El agente primario de sesión elegido en un proveedor ACP.
    pub session_agent: Option<&'a str>,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub model: Option<&'a str>,
    /// El nivel de esfuerzo. Sin valor, el predeterminado. Las CLIs que no lo admiten no lo reciben.
    pub effort: Option<&'a str>,
    /// La sesión que se reanuda.
    pub resume: Option<&'a str>,
    /// El prompt. Nunca va en el argv.
    pub prompt: String,
    /// Las imágenes y los PDF adjuntos. El motor ya comprobó que esta CLI los admite.
    pub attachments: Vec<Contenido>,
    /// El directorio de trabajo, como lo ve la CLI.
    pub cwd: &'a str,
    /// Las raíces añadidas, como las ve la CLI.
    pub add_dirs: &'a [String],
    /// El servidor MCP de AgentForge. Sin él, la CLI no lo recibe.
    pub bridge: Option<&'a McpBridge>,
    /// Los servidores MCP del usuario que esta CLI puede recibir.
    pub extra_mcp: &'a [ExtraMcp],
    /// Reglas `deny` en el formato de esta CLI.
    pub disallowed: &'a [String],
    /// Reglas `deny` para las CLIs que las aceptan en su configuración.
    pub denials: &'a Denials,
    /// Sin sus formas propias de delegar: en Orquestar solo se delega con `delegate_task`. Cada familia
    /// lo impide como puede; `headless-ndjson` no puede, y ahí solo se le pide en el prompt.
    pub no_subagents: bool,
    /// Tope de gasto del turno, en dólares.
    pub max_budget_usd: Option<&'a str>,
    /// Si se carga la configuración del repositorio (Q23).
    pub repo_settings: bool,
    /// Si se cargan también los MCP del repositorio.
    pub repo_mcp: bool,
    /// La operación de Codex de este turno (`Prompt` en un turno normal; el resto, `PP-06`).
    /// Las demás familias la ignoran.
    pub operation: CodexOperation,
    /// Las skills que Codex recibe tipadas como `UserInput::Skill` (`PP-06`).
    pub native_skills: Vec<CodexSkillRef>,
    /// Una carpeta propia de esta conversación y esta CLI.
    pub state_dir: &'a Path,
    /// La clave de API guardada, si el proveedor la pide. Solo va en el entorno de este proceso.
    pub api_key: Option<&'a str>,
    /// Argumentos extra locales del usuario (`PP-12`), ya validados con [`crate::extra_args::validate_extra_args`]:
    /// el motor los garantiza antes de llamar aquí. Van al final del `argv`, salvo en Codex, donde solo
    /// caben los `-c` y van antes del subcomando `app-server`. La TUI y `agy` nunca los reciben.
    pub extra_args: &'a [String],
}

/// Lo que no se debe permitir, para las CLIs donde cabe en su configuración.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Denials {
    /// Patrones de comando.
    pub commands: Vec<String>,
    /// Carpetas que no se pueden escribir, con barras normales.
    pub write_paths: Vec<String>,
    /// Carpetas que tampoco se pueden leer, con barras normales.
    pub read_paths: Vec<String>,
}

/// Con qué se lanza un turno.
#[derive(Debug)]
pub struct TurnPlan {
    /// Argumentos.
    pub args: Vec<OsString>,
    /// Lo que añade a la lista blanca del entorno.
    pub env: EnvAdditions,
    /// Quién entiende al proceso.
    pub driver: Driver,
}

/// El estado de un turno con una CLI.
#[derive(Debug)]
pub enum Driver {
    /// Claude Code.
    Claude(ClaudeDriver),
    /// Codex.
    Codex(CodexDriver),
    /// Un agente ACP.
    Acp(AcpDriver),
    /// Agy.
    Ndjson(NdjsonDriver),
}

/// Por qué no se pudo inyectar un mensaje en el turno en curso (`PP-10`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SteerError {
    /// Esta CLI no admite enviar ahora durante el turno.
    NotSupported,
    /// No hay ningún turno en curso al que enviar ahora.
    NoActiveTurn,
}

impl std::fmt::Display for SteerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotSupported => write!(f, "esta CLI no admite enviar ahora durante el turno"),
            Self::NoActiveTurn => write!(f, "no hay ningún turno en curso al que enviar ahora"),
        }
    }
}

impl std::error::Error for SteerError {}

/// Claude: el prompt por stdin, y `stream-json` por stdout. La entrada queda abierta mientras dura
/// el turno (`PP-10`): se cierra cuando cada frame `user` escrito tiene su `result`, ni antes.
#[derive(Debug)]
pub struct ClaudeDriver {
    prompt: Vec<u8>,
    decoder: claude::Decoder,
    /// Frames `user` escritos (el inicial es el 1).
    frames_written: u64,
    /// `result` recibidos.
    results_received: u64,
    /// Los `steer` escritos que aún no tienen su `result`, con el ordinal de su frame.
    pending_steers: std::collections::VecDeque<(u64, String)>,
    stdin_closed: bool,
}

impl ClaudeDriver {
    fn steer(&mut self, text: &str) -> Result<Vec<Action>, SteerError> {
        if self.stdin_closed || self.frames_written == 0 || self.decoder.outcome().is_some() {
            return Err(SteerError::NoActiveTurn);
        }
        self.frames_written += 1;
        self.pending_steers
            .push_back((self.frames_written, text.to_owned()));
        Ok(vec![Action::Write(crate::attachments::claude_message(
            text,
            &[],
        ))])
    }

    /// Los `steer` que escribió el motor y ningún `result` atendió: llegaron tarde y el proceso cerró.
    #[must_use]
    pub fn unattended_steers(&self) -> Vec<String> {
        self.pending_steers
            .iter()
            .map(|(_, text)| text.clone())
            .collect()
    }
}

fn is_claude_result(line: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(line)
        .is_ok_and(|value| value.get("type").and_then(serde_json::Value::as_str) == Some("result"))
}

fn events(list: Vec<AgentEvent>) -> Vec<Action> {
    list.into_iter().map(Action::Event).collect()
}

impl Driver {
    /// Lo primero que hay que hacer con el proceso recién lanzado.
    pub fn start(&mut self) -> Vec<Action> {
        match self {
            Self::Claude(driver) => {
                driver.frames_written = 1;
                vec![Action::Write(std::mem::take(&mut driver.prompt))]
            }
            Self::Codex(driver) => driver.start(),
            Self::Acp(driver) => driver.start(),
            Self::Ndjson(driver) => driver.start(),
        }
    }

    /// Una línea de su salida.
    pub fn on_line(&mut self, line: &[u8]) -> Vec<Action> {
        match self {
            Self::Claude(driver) => {
                let mut actions = events(driver.decoder.on_line(line));
                if is_claude_result(line) {
                    driver.results_received += 1;
                    while driver
                        .pending_steers
                        .front()
                        .is_some_and(|(ordinal, _)| *ordinal <= driver.results_received)
                    {
                        driver.pending_steers.pop_front();
                    }
                    if !driver.stdin_closed
                        && driver.frames_written > 0
                        && driver.results_received >= driver.frames_written
                    {
                        driver.stdin_closed = true;
                        actions.push(Action::CloseStdin);
                    }
                }
                actions
            }
            Self::Codex(driver) => driver.on_line(line),
            Self::Acp(driver) => driver.on_line(line),
            Self::Ndjson(driver) => driver.on_line(line),
        }
    }

    /// La respuesta a una petición de permiso.
    pub fn answer(&mut self, key: &str, allow: bool, message: Option<&str>) -> Vec<Action> {
        match self {
            // Claude pregunta por el puente, y Agy no pregunta.
            Self::Claude(_) | Self::Ndjson(_) => Vec::new(),
            Self::Codex(driver) => driver.answer(key, allow, message),
            Self::Acp(driver) => driver.answer(key, allow, message),
        }
    }

    /// Cómo terminó el turno, si ya se sabe.
    #[must_use]
    pub fn outcome(&self) -> Option<&Outcome> {
        match self {
            Self::Claude(driver) => driver.decoder.outcome(),
            Self::Codex(driver) => driver.outcome(),
            Self::Acp(driver) => driver.outcome(),
            Self::Ndjson(driver) => driver.outcome(),
        }
    }

    /// Inyecta un mensaje de usuario en el turno que está corriendo ahora mismo (`PP-10`).
    ///
    /// # Errors
    ///
    /// [`SteerError::NotSupported`] si la CLI no lo admite, o [`SteerError::NoActiveTurn`] si no hay turno en curso.
    pub fn steer(&mut self, text: &str) -> Result<Vec<Action>, SteerError> {
        match self {
            Self::Claude(driver) => driver.steer(text),
            Self::Codex(driver) => driver.steer(text),
            Self::Acp(driver) => driver.steer(text),
            Self::Ndjson(_) => Err(SteerError::NotSupported),
        }
    }

    /// Los `steer` escritos que ningún `result` atendió (solo Claude los cuenta, `PP-10` precisión 2).
    #[must_use]
    pub fn unattended_steers(&self) -> Vec<String> {
        match self {
            Self::Claude(driver) => driver.unattended_steers(),
            Self::Codex(_) | Self::Acp(_) | Self::Ndjson(_) => Vec::new(),
        }
    }

    /// La sesión que se quiso reanudar ya no existe: el siguiente turno empieza una nueva.
    #[must_use]
    pub const fn session_gone(&self) -> bool {
        match self {
            Self::Claude(_) | Self::Ndjson(_) => false,
            Self::Codex(driver) => driver.session_gone(),
            Self::Acp(driver) => driver.session_gone(),
        }
    }
}

pub(crate) fn base_env(manifest: &Manifest) -> EnvAdditions {
    let mut env = EnvAdditions::network().inherit_prefix("FAKE_AGENT_");
    for name in &manifest.entorno.heredar {
        env = env.inherit(name);
    }
    for prefix in &manifest.entorno.prefijos {
        env = env.inherit_prefix(prefix);
    }
    for (name, value) in &manifest.entorno.fijar {
        env = env.set(name, value);
    }
    env
}

/// El preajuste nativo del turno. Los perfiles dinámicos de Codex no tienen transporte verificado:
/// se evalúan siempre como el preajuste canónico de `Preguntar`.
fn selected_mode<'a>(spec: &TurnSpec<'a>) -> Option<&'a crate::manifest::ModoCli> {
    match spec.preset {
        Some(id) if id.starts_with("profile:") => spec.manifest.mode(ModoPermisos::Preguntar),
        Some(id) => spec
            .manifest
            .preset(id)
            .or_else(|| spec.manifest.mode(spec.mode)),
        None => spec.manifest.mode(spec.mode),
    }
}

fn plan_ndjson(spec: TurnSpec<'_>, env: EnvAdditions) -> Result<TurnPlan, ValueRejected> {
    let mut args: Vec<OsString> = spec
        .manifest
        .argumentos
        .iter()
        .map(OsString::from)
        .collect();
    let entry = selected_mode(&spec);
    if let Some(entry) = entry {
        args.extend(entry.argumentos.iter().map(OsString::from));
    }
    let ajustes = &spec.manifest.headless;
    if let (Some(flag), Some(model)) = (&ajustes.modelo, spec.model) {
        safe_value(model, Charset::Model)?;
        args.push(flag.into());
        args.push(model.into());
    }
    if let (Some(flag), Some(resume)) = (&ajustes.sesion, spec.resume) {
        safe_value(resume, Charset::Id)?;
        args.push(flag.into());
        args.push(resume.into());
    }
    let mut env = env;
    if ajustes.perfil_privado {
        env = private_profile(env, spec.state_dir);
    }
    // Su configuración MCP está en el perfil, que es de todas las conversaciones: el token llega por el
    // entorno de la CLI, que hereda el servidor. Sin token, el servidor no ofrece nada.
    if let Some(bridge) = spec.bridge.filter(|_| ajustes.mcp.is_some()) {
        for (name, value) in &bridge.env {
            env = env.set(name, value);
        }
    }
    let prompt = match entry.and_then(|entry| entry.prompt.as_deref()) {
        Some(extra) => format!("{extra}\n\n{}", spec.prompt),
        None => spec.prompt,
    };
    Ok(TurnPlan {
        args,
        env,
        driver: Driver::Ndjson(NdjsonDriver::new(&prompt)),
    })
}

/// Escribe el servidor de AgentForge en la configuración MCP del perfil privado, sin el token y sin tocar
/// los demás servidores. No hace nada si la CLI no la tiene ahí.
///
/// # Errors
///
/// Si no se puede leer o escribir el archivo.
pub fn install_profile_mcp(
    manifest: &Manifest,
    profile: &Path,
    bridge: &McpBridge,
) -> std::io::Result<()> {
    let Some(mcp) = &manifest.headless.mcp else {
        return Ok(());
    };
    let path = profile.join(&mcp.config);
    let mut config = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    let mut server = json!({"command": bridge.command, "args": bridge.args});
    if let Some(key) = &mcp.plazo {
        server[key] = json!(BRIDGE_TOOL_TIMEOUT_SECS);
    }
    if !config.get("mcpServers").is_some_and(Value::is_object) {
        config["mcpServers"] = json!({});
    }
    config["mcpServers"]["agentforge"] = server;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&path, serde_json::to_vec_pretty(&config)?)
}

/// El perfil vive en `~`, y `~` sale de `USERPROFILE`. La sesión del usuario no está ahí (V1).
pub(crate) fn private_profile(env: EnvAdditions, home: &Path) -> EnvAdditions {
    let text = home.to_string_lossy();
    let (drive, path) = match text.as_bytes() {
        [letter, b':', ..] if letter.is_ascii_alphabetic() => text.split_at(2),
        _ => ("", &*text),
    };
    env.set("USERPROFILE", home)
        .set("HOME", home)
        .set("APPDATA", home)
        .set("LOCALAPPDATA", home)
        .set("HOMEDRIVE", drive)
        .set("HOMEPATH", path)
}

/// Añade `patron: efecto` a una clave de `permission`, sea un valor o ya un mapa.
fn add_rule(permission: &mut Map<String, Value>, key: &str, pattern: &str, effect: &str) {
    let current = permission
        .remove(key)
        .unwrap_or_else(|| Value::String("ask".to_owned()));
    let mut map = match current {
        Value::Object(map) => map,
        other => {
            let mut map = Map::new();
            map.insert("*".to_owned(), other);
            map
        }
    };
    map.insert(pattern.to_owned(), json!(effect));
    permission.insert(key.to_owned(), Value::Object(map));
}

/// La sección `permission` del modo, con el patrón de cada raíz añadida y las reglas `deny`.
fn acp_permissions(spec: &TurnSpec<'_>) -> Option<Value> {
    let entry = selected_mode(spec)?;
    let mut permission = entry.permisos.clone()?.as_object()?.clone();
    if let Some(key) = &spec.manifest.acp.raices_en {
        for root in spec.add_dirs {
            let pattern = format!("{}/**", root.replace('\\', "/").trim_end_matches('/'));
            add_rule(&mut permission, key, &pattern, "allow");
        }
    }
    for command in &spec.denials.commands {
        add_rule(&mut permission, "bash", command, "deny");
    }
    for path in &spec.denials.write_paths {
        let pattern = format!("{path}/**");
        add_rule(&mut permission, "edit", &pattern, "deny");
        if let Some(key) = &spec.manifest.acp.raices_en {
            add_rule(&mut permission, key, &pattern, "deny");
        }
    }
    for path in &spec.denials.read_paths {
        add_rule(&mut permission, "read", &format!("{path}/**"), "deny");
    }
    // Con `deny`, la CLI ni siquiera ofrece la herramienta al modelo (medido en OpenCode 2.3.0).
    if let (true, Some(key)) = (spec.no_subagents, &spec.manifest.acp.subagentes_en) {
        permission.insert(key.clone(), json!("deny"));
    }
    Some(Value::Object(permission))
}

/// Lo que va en la variable de configuración ACP: la fija del manifiesto y, si los hay, los permisos
/// del turno. Sin nada que decir, no va la variable.
pub(crate) fn acp_config(manifest: &Manifest, permission: Option<Value>) -> Option<String> {
    let mut config = match &manifest.acp.config {
        Some(Value::Object(map)) => map.clone(),
        _ => Map::new(),
    };
    if let Some(permission) = permission {
        config.insert("permission".to_owned(), permission);
    }
    (!config.is_empty()).then(|| Value::Object(config).to_string())
}

/// Prepara un turno.
///
/// # Errors
///
/// [`ValueRejected`] si un valor no es seguro para el argv.
pub fn plan_turn(spec: TurnSpec<'_>) -> Result<TurnPlan, ValueRejected> {
    let mut env = base_env(spec.manifest);
    if let (Some(clave), Some(key)) = (&spec.manifest.clave, spec.api_key) {
        env = env.set(&clave.variable, key);
    }
    match spec.manifest.familia {
        Familia::ClaudeStreamJson => {
            let mut args = claude::args(&claude::TurnRequest {
                mode: spec.mode,
                mcp_config: spec.bridge.and_then(|bridge| bridge.config_file.as_deref()),
                bridge_tools: spec.bridge.is_some_and(|bridge| bridge.tools),
                disallowed: spec.disallowed,
                no_subagents: spec.no_subagents,
                resume: spec.resume,
                model: spec.model,
                effort: spec.effort,
                max_budget_usd: spec.max_budget_usd,
                add_dirs: spec.add_dirs,
                repo_settings: spec.repo_settings,
                repo_mcp: spec.repo_mcp,
            })?;
            // Siempre como mensaje `stream-json` y con stdin abierto hasta el `result` (`PP-10`):
            // solo así un segundo frame `user` puede entrar en el turno en curso.
            args.extend(["--input-format", "stream-json"].map(OsString::from));
            args.extend(spec.extra_args.iter().map(OsString::from));
            let prompt = crate::attachments::claude_message(&spec.prompt, &spec.attachments);
            Ok(TurnPlan {
                args,
                env,
                driver: Driver::Claude(ClaudeDriver {
                    prompt,
                    decoder: claude::Decoder::new(),
                    frames_written: 0,
                    results_received: 0,
                    pending_steers: std::collections::VecDeque::new(),
                    stdin_closed: false,
                }),
            })
        }
        Familia::CodexAppServer => {
            let entry = selected_mode(&spec);
            let setting = |pick: fn(&crate::manifest::ModoCli) -> &Option<String>| {
                entry
                    .and_then(|entry| pick(entry).clone())
                    .unwrap_or_default()
            };
            for value in [spec.model, spec.effort, spec.resume].into_iter().flatten() {
                safe_value(value, Charset::Id)?;
            }
            // Los únicos extra que Codex admite son `-c`/`--config`, y van antes del subcomando
            // `app-server`, como las opciones globales de su CLI (`PP-12`).
            let posicion = spec
                .manifest
                .argumentos
                .iter()
                .position(|argumento| argumento == "app-server")
                .unwrap_or(0);
            let mut argumentos: Vec<OsString> = spec.manifest.argumentos[..posicion]
                .iter()
                .map(OsString::from)
                .collect();
            argumentos.extend(spec.extra_args.iter().map(OsString::from));
            argumentos.extend(
                spec.manifest.argumentos[posicion..]
                    .iter()
                    .map(OsString::from),
            );
            Ok(TurnPlan {
                args: argumentos,
                env,
                driver: Driver::Codex(CodexDriver::new(CodexTurn {
                    prompt: spec.prompt,
                    attachments: spec.attachments,
                    cwd: spec.cwd.to_owned(),
                    model: spec.model.map(str::to_owned),
                    effort: spec.effort.map(str::to_owned),
                    resume: spec.resume.map(str::to_owned),
                    sandbox: setting(|entry| &entry.sandbox),
                    approval: setting(|entry| &entry.aprobacion),
                    approvals_reviewer: entry.and_then(|entry| entry.revisor.clone()),
                    collaboration: entry.and_then(|entry| entry.colaboracion.clone()),
                    add_dirs: spec.add_dirs.to_vec(),
                    // Codex pregunta por su protocolo: el servidor solo hace falta para orquestar.
                    mcp: spec.bridge.filter(|bridge| bridge.tools).cloned(),
                    extra_mcp: spec.extra_mcp.to_vec(),
                    no_subagents: spec.no_subagents,
                    operation: spec.operation,
                    native_skills: spec.native_skills,
                })),
            })
        }
        Familia::Acp => {
            if let Some(model) = spec.model {
                safe_value(model, Charset::Model)?;
            }
            if let Some(resume) = spec.resume {
                safe_value(resume, Charset::Id)?;
            }
            let ajustes = &spec.manifest.acp;
            let mut env = env;
            if let (Some(name), Some(config)) = (
                &ajustes.config_env,
                acp_config(spec.manifest, acp_permissions(&spec)),
            ) {
                env = env.set(name, config);
            }
            if let Some(name) = &ajustes.estado_env {
                env = env.set(name, spec.state_dir);
            }
            if !spec.repo_settings {
                for (name, value) in &ajustes.sin_config_repo {
                    env = env.set(name, value);
                }
            }
            let session_mode = selected_mode(&spec).and_then(|entry| entry.modo_sesion.clone());
            let session_mode = if spec.mode == ModoPermisos::SoloLectura {
                session_mode
            } else {
                spec.session_agent.map(str::to_owned).or(session_mode)
            };
            let mut argumentos: Vec<OsString> = spec
                .manifest
                .argumentos
                .iter()
                .map(OsString::from)
                .collect();
            argumentos.extend(spec.extra_args.iter().map(OsString::from));
            Ok(TurnPlan {
                args: argumentos,
                env,
                driver: Driver::Acp(AcpDriver::new(AcpTurn {
                    prompt: spec.prompt,
                    attachments: spec.attachments,
                    cwd: spec.cwd.to_owned(),
                    model: spec.model.map(str::to_owned),
                    effort: spec.effort.map(str::to_owned),
                    resume: spec.resume.map(str::to_owned),
                    session_mode,
                    mcp: spec.bridge.filter(|bridge| bridge.tools).cloned(),
                    extra_mcp: spec.extra_mcp.to_vec(),
                })),
            })
        }
        Familia::HeadlessNdjson => plan_ndjson(spec, env),
    }
}

#[cfg(test)]
mod env_tests {
    use af_process::{EnvSpec, TargetOs};

    use super::*;
    use crate::manifest::Registry;

    const HOST: [&str; 8] = [
        "PATH",
        "OPENFERENCE_API_KEY",
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "GEMINI_API_KEY",
        "OPENCODE_API_KEY",
        "AWS_SECRET_ACCESS_KEY",
        "GITHUB_TOKEN",
    ];

    fn names_for(id: &str) -> Vec<String> {
        let registry = Registry::load(None);
        let host = HOST.map(|name| (OsString::from(name), OsString::from("x")));
        EnvSpec::allowlist_from(TargetOs::Windows, host)
            .plus(base_env(registry.get(id).unwrap()))
            .effective_names()
            .into_iter()
            .map(|name| name.to_string_lossy().to_uppercase())
            .collect()
    }

    #[test]
    fn no_cli_receives_the_credentials_of_another() {
        for (id, own, others) in [
            (
                "claude",
                &[][..],
                &[
                    "ANTHROPIC_API_KEY",
                    "OPENAI_API_KEY",
                    "GEMINI_API_KEY",
                    "OPENCODE_API_KEY",
                    "OPENFERENCE_API_KEY",
                ][..],
            ),
            (
                "codex",
                &["OPENAI_API_KEY"][..],
                &[
                    "ANTHROPIC_API_KEY",
                    "GEMINI_API_KEY",
                    "OPENCODE_API_KEY",
                    "OPENFERENCE_API_KEY",
                ][..],
            ),
            (
                "opencode",
                &["OPENCODE_API_KEY"][..],
                &[
                    "ANTHROPIC_API_KEY",
                    "OPENAI_API_KEY",
                    "GEMINI_API_KEY",
                    "OPENFERENCE_API_KEY",
                ][..],
            ),
            (
                "agy",
                &["GEMINI_API_KEY"][..],
                &[
                    "ANTHROPIC_API_KEY",
                    "OPENAI_API_KEY",
                    "OPENCODE_API_KEY",
                    "OPENFERENCE_API_KEY",
                ][..],
            ),
            (
                "openference",
                &[][..],
                &[
                    "ANTHROPIC_API_KEY",
                    "OPENAI_API_KEY",
                    "GEMINI_API_KEY",
                    "OPENCODE_API_KEY",
                    "OPENFERENCE_API_KEY",
                ][..],
            ),
        ] {
            let names = names_for(id);
            for name in own {
                assert!(
                    names.iter().any(|known| known == name),
                    "{id} debe recibir {name}"
                );
            }
            for name in others {
                assert!(
                    !names.iter().any(|known| known == name),
                    "{id} no debe recibir {name}"
                );
            }
            for name in ["AWS_SECRET_ACCESS_KEY", "GITHUB_TOKEN"] {
                assert!(
                    !names.iter().any(|known| known == name),
                    "{id} no debe recibir {name}"
                );
            }
        }
    }
}

#[cfg(test)]
mod bridge_tests {
    use af_process::{EnvSpec, TargetOs};

    use super::*;
    use crate::manifest::Registry;

    const TOKEN: &str = "token-secreto-del-turno";

    fn bridge() -> McpBridge {
        McpBridge {
            command: r"C:\app\af-mcp.exe".to_owned(),
            args: vec!["--pipe".to_owned(), r"\\.\pipe\agentforge-x".to_owned()],
            env: vec![
                ("AF_BRIDGE_TOKEN".to_owned(), TOKEN.to_owned()),
                ("AF_BRIDGE_TOOLS".to_owned(), "approve,orquestar".to_owned()),
            ],
            config_file: Some(r"C:\turnos\c.json".to_owned()),
            tools: true,
        }
    }

    fn plan(id: &str, bridge: &McpBridge, state_dir: &Path) -> TurnPlan {
        plan_with(id, Some(bridge), &[], state_dir)
    }

    fn plan_with(
        id: &str,
        bridge: Option<&McpBridge>,
        extra_mcp: &[ExtraMcp],
        state_dir: &Path,
    ) -> TurnPlan {
        let registry = Registry::load(None);
        plan_turn(TurnSpec {
            manifest: registry.get(id).unwrap(),
            mode: ModoPermisos::Preguntar,
            preset: None,
            session_agent: None,
            model: Some("m"),
            effort: None,
            resume: None,
            prompt: "hola".to_owned(),
            attachments: Vec::new(),
            cwd: r"D:\p",
            add_dirs: &[],
            bridge,
            extra_mcp,
            disallowed: &[],
            denials: &Denials::default(),
            no_subagents: false,
            max_budget_usd: None,
            repo_settings: false,
            repo_mcp: false,
            operation: CodexOperation::Prompt,
            native_skills: Vec::new(),
            state_dir,
            api_key: Some("sk-del-turno"),
            extra_args: &[],
        })
        .unwrap()
    }

    fn plan_extra(id: &str, extra_args: &[String], state_dir: &Path) -> TurnPlan {
        let registry = Registry::load(None);
        plan_turn(TurnSpec {
            manifest: registry.get(id).unwrap(),
            mode: ModoPermisos::Preguntar,
            preset: None,
            session_agent: None,
            model: Some("m"),
            effort: None,
            resume: None,
            prompt: "hola".to_owned(),
            attachments: Vec::new(),
            cwd: r"D:\p",
            add_dirs: &[],
            bridge: None,
            extra_mcp: &[],
            disallowed: &[],
            denials: &Denials::default(),
            no_subagents: false,
            max_budget_usd: None,
            repo_settings: false,
            repo_mcp: false,
            operation: CodexOperation::Prompt,
            native_skills: Vec::new(),
            state_dir,
            api_key: None,
            extra_args,
        })
        .unwrap()
    }

    #[test]
    fn extra_args_are_appended_except_codex_config_before_app_server() {
        let dir = std::env::temp_dir();
        let claude = plan_extra(
            "claude",
            &["--fallback-model".to_owned(), "haiku".to_owned()],
            &dir,
        );
        assert!(
            argv(&claude).ends_with("--fallback-model haiku"),
            "{}",
            argv(&claude)
        );
        let codex = plan_extra(
            "codex",
            &["-c".to_owned(), "personality=pragmatic".to_owned()],
            &dir,
        );
        let textos: Vec<String> = codex
            .args
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        let posicion_c = textos.iter().position(|arg| arg == "-c").unwrap();
        let posicion_server = textos.iter().position(|arg| arg == "app-server").unwrap();
        assert!(posicion_c < posicion_server, "{textos:?}");
        let opencode = plan_extra(
            "opencode",
            &["--log-level".to_owned(), "debug".to_owned()],
            &dir,
        );
        assert_eq!(argv(&opencode), "acp --log-level debug");
        // Agy no admite argumentos extra (Q11): aunque llegaran, aquí no se añaden.
        let agy = plan_extra("agy", &["--fallback-model".to_owned()], &dir);
        assert!(!argv(&agy).contains("--fallback-model"), "{}", argv(&agy));
    }
    /// Todo lo que escribe el driver por stdin hasta abrir la sesión.
    fn stdin_of(driver: &mut Driver, replies: &[&[u8]]) -> String {
        let mut written = String::new();
        let mut collect = |actions: Vec<Action>| {
            for action in actions {
                if let Action::Write(bytes) = action {
                    written.push_str(&String::from_utf8_lossy(&bytes));
                }
            }
        };
        collect(driver.start());
        for reply in replies {
            collect(driver.on_line(reply));
        }
        written
    }

    fn argv(plan: &TurnPlan) -> String {
        plan.args
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn orchestrating_takes_from_each_cli_its_own_way_to_delegate() {
        let registry = Registry::load(None);
        let dir = std::env::temp_dir();
        let denials = Denials::default();
        let spec = |id: &str, mode: ModoPermisos, no_subagents: bool| TurnSpec {
            manifest: registry.get(id).unwrap(),
            mode,
            preset: None,
            session_agent: None,
            model: Some("m"),
            effort: None,
            resume: None,
            prompt: "hola".to_owned(),
            attachments: Vec::new(),
            cwd: r"D:\p",
            add_dirs: &[],
            bridge: None,
            extra_mcp: &[],
            disallowed: &[],
            denials: &denials,
            no_subagents,
            max_budget_usd: None,
            repo_settings: false,
            repo_mcp: false,
            operation: CodexOperation::Prompt,
            native_skills: Vec::new(),
            state_dir: &dir,
            api_key: None,
            extra_args: &[],
        };
        let ask = ModoPermisos::Preguntar;

        // Claude: la CLI deja de ofrecérselas al modelo.
        let claude = plan_turn(spec("claude", ask, true)).unwrap();
        assert!(
            argv(&claude)
                .contains("--disallowedTools Agent,Task,SendMessage,ListAgents,RemoteTrigger")
        );
        let direct = plan_turn(spec("claude", ask, false)).unwrap();
        assert!(!argv(&direct).contains("--disallowedTools"));

        // Codex: sus agentes, apagados en la configuración del hilo.
        let thread_config = |no_subagents: bool| {
            let mut codex = plan_turn(spec("codex", ask, no_subagents)).unwrap();
            let sent = stdin_of(&mut codex.driver, &[br#"{"id":1,"result":{}}"#]);
            let thread: Value = serde_json::from_str(sent.lines().nth(2).unwrap()).unwrap();
            assert_eq!(thread["method"], "thread/start");
            thread["params"]["config"].clone()
        };
        assert_eq!(thread_config(true)["agents"], json!({"enabled": false}));
        assert!(thread_config(false).get("agents").is_none());

        // OpenCode: su herramienta de subagentes en `deny`, también en Acceso total.
        let task = |mode: ModoPermisos, no_subagents: bool| {
            acp_permissions(&spec("opencode", mode, no_subagents)).unwrap()["task"].clone()
        };
        assert_eq!(task(ask, true), "deny");
        assert_eq!(task(ModoPermisos::AccesoTotal, true), "deny");
        assert_eq!(task(ask, false), "ask");
        assert_eq!(task(ModoPermisos::AccesoTotal, false), "allow");

        // Agy no tiene con qué impedirlo: se lanza igual, y solo se le pide en el prompt.
        assert_eq!(
            argv(&plan_turn(spec("agy", ask, true)).unwrap()),
            argv(&plan_turn(spec("agy", ask, false)).unwrap())
        );
    }

    #[test]
    fn each_family_gets_the_server_and_the_token_never_goes_in_the_argv() {
        let dir = std::env::temp_dir();
        let bridge = bridge();

        let claude = plan("claude", &bridge, &dir);
        assert!(argv(&claude).contains(r"--mcp-config C:\turnos\c.json"));
        assert!(argv(&claude).contains("--allowedTools mcp__agentforge"));

        let mut codex = plan("codex", &bridge, &dir);
        let sent = stdin_of(&mut codex.driver, &[br#"{"id":1,"result":{}}"#]);
        let thread: Value = serde_json::from_str(sent.lines().nth(2).unwrap()).unwrap();
        assert_eq!(thread["method"], "thread/start");
        let server = &thread["params"]["config"]["mcp_servers"]["agentforge"];
        assert_eq!(server["command"], r"C:\app\af-mcp.exe");
        assert_eq!(server["env"]["AF_BRIDGE_TOKEN"], TOKEN);
        assert_eq!(server["default_tools_approval_mode"], "approve");

        let mut opencode = plan("opencode", &bridge, &dir);
        let sent = stdin_of(
            &mut opencode.driver,
            &[br#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}"#],
        );
        let session: Value = serde_json::from_str(sent.lines().nth(1).unwrap()).unwrap();
        assert_eq!(session["method"], "session/new");
        let server = &session["params"]["mcpServers"][0];
        assert_eq!(server["name"], "agentforge");
        assert_eq!(server["args"][1], r"\\.\pipe\agentforge-x");
        assert_eq!(
            server["env"][0],
            json!({"name": "AF_BRIDGE_TOKEN", "value": TOKEN})
        );

        let agy = plan("agy", &bridge, &dir);
        let names: Vec<String> =
            EnvSpec::allowlist_from(TargetOs::Windows, Vec::<(OsString, OsString)>::new())
                .plus(agy.env)
                .effective_names()
                .into_iter()
                .map(|name| name.to_string_lossy().into_owned())
                .collect();
        assert!(names.iter().any(|name| name == "AF_BRIDGE_TOKEN"));
        assert!(names.iter().any(|name| name == "AF_BRIDGE_TOOLS"));

        for plan in [claude, codex, opencode] {
            assert!(!argv(&plan).contains(TOKEN));
        }
    }

    /// El valor de una variable que recibe la CLI.
    fn env_value(plan: TurnPlan, name: &str) -> Option<String> {
        EnvSpec::allowlist_from(TargetOs::Windows, Vec::<(OsString, OsString)>::new())
            .plus(plan.env)
            .build()
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.to_string_lossy().into_owned())
    }

    #[test]
    fn openference_gets_its_key_its_api_and_the_permissions_of_the_turn() {
        let dir = std::env::temp_dir();
        let plan = plan_with("openference", None, &[], &dir);
        let launched = argv(&plan);
        let value = |name: &str| {
            EnvSpec::allowlist_from(TargetOs::Windows, Vec::<(OsString, OsString)>::new())
                .plus(plan.env.clone())
                .build()
                .iter()
                .find(|(key, _)| key.eq_ignore_ascii_case(name))
                .map(|(_, value)| value.to_string_lossy().into_owned())
        };
        assert_eq!(value("AF_AGENT_KEY").as_deref(), Some("sk-del-turno"));
        let config: Value = serde_json::from_str(&value("AF_AGENT_CONFIG").unwrap()).unwrap();
        assert_eq!(config["base_url"], "https://api.openference.com/v1");
        assert_eq!(config["permission"]["edit"], "ask");
        assert_eq!(config["permission"]["bash"], "ask");
        // La clave nunca va en el argv ni en la configuración.
        assert!(!launched.contains("sk-del-turno"));
        assert!(!config.to_string().contains("sk-del-turno"));

        // Una CLI no recibe la clave aunque se la pasen: no la pide.
        let opencode = plan_with("opencode", None, &[], &dir);
        assert_eq!(env_value(opencode, "AF_AGENT_KEY"), None);
    }

    #[test]
    fn without_orchestration_codex_and_acp_get_no_server() {
        let dir = std::env::temp_dir();
        let direct = McpBridge {
            tools: false,
            ..bridge()
        };
        let mut codex = plan("codex", &direct, &dir);
        let sent = stdin_of(&mut codex.driver, &[br#"{"id":1,"result":{}}"#]);
        assert!(!sent.contains("mcp_servers"));
        let mut opencode = plan("opencode", &direct, &dir);
        let sent = stdin_of(
            &mut opencode.driver,
            &[br#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}"#],
        );
        assert!(sent.contains(r#""mcpServers":[]"#));
    }

    const SECRET: &str = "valor-secreto-de-notas";

    fn notas() -> Vec<ExtraMcp> {
        vec![ExtraMcp::Local {
            nombre: "notas".to_owned(),
            comando: r"C:\herramientas\notas.exe".to_owned(),
            args: vec!["--serve".to_owned()],
            env: vec![("NOTAS_TOKEN".to_owned(), SECRET.to_owned())],
        }]
    }

    /// Los `mcp_servers` que Codex recibe en `thread/start`.
    fn codex_servers(bridge: Option<&McpBridge>) -> Value {
        let dir = std::env::temp_dir();
        let mut codex = plan_with("codex", bridge, &notas(), &dir);
        let sent = stdin_of(&mut codex.driver, &[br#"{"id":1,"result":{}}"#]);
        assert!(!argv(&codex).contains(SECRET));
        let thread: Value = serde_json::from_str(sent.lines().nth(2).unwrap()).unwrap();
        assert_eq!(thread["method"], "thread/start");
        thread["params"]["config"]["mcp_servers"].clone()
    }

    /// Los `mcpServers` que OpenCode recibe en `session/new`.
    fn acp_servers(bridge: Option<&McpBridge>) -> Value {
        let dir = std::env::temp_dir();
        let mut opencode = plan_with("opencode", bridge, &notas(), &dir);
        let sent = stdin_of(
            &mut opencode.driver,
            &[br#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}"#],
        );
        assert!(!argv(&opencode).contains(SECRET));
        let session: Value = serde_json::from_str(sent.lines().nth(1).unwrap()).unwrap();
        assert_eq!(session["method"], "session/new");
        session["params"]["mcpServers"].clone()
    }

    #[test]
    fn codex_gets_a_user_server_without_auto_approval_with_and_without_bridge() {
        let with_bridge = codex_servers(Some(&bridge()));
        assert_eq!(with_bridge["agentforge"]["command"], r"C:\app\af-mcp.exe");
        assert_eq!(
            with_bridge["agentforge"]["default_tools_approval_mode"],
            "approve"
        );
        let direct = McpBridge {
            tools: false,
            ..bridge()
        };
        for servers in [
            with_bridge,
            codex_servers(Some(&direct)),
            codex_servers(None),
        ] {
            let notas = &servers["notas"];
            assert_eq!(notas["command"], r"C:\herramientas\notas.exe");
            assert_eq!(notas["args"], json!(["--serve"]));
            assert_eq!(notas["env"]["NOTAS_TOKEN"], SECRET);
            assert!(notas.get("default_tools_approval_mode").is_none());
        }
        let direct = codex_servers(Some(&direct));
        assert!(direct.get("agentforge").is_none());
    }

    #[test]
    fn acp_gets_a_user_server_in_session_new_with_and_without_bridge() {
        let with_bridge = acp_servers(Some(&bridge()));
        assert_eq!(with_bridge.as_array().unwrap().len(), 2);
        assert_eq!(with_bridge[0]["name"], "agentforge");
        let direct = McpBridge {
            tools: false,
            ..bridge()
        };
        let without = acp_servers(Some(&direct));
        assert_eq!(without.as_array().unwrap().len(), 1);
        assert_eq!(acp_servers(None), without);
        for servers in [with_bridge, without] {
            let notas = servers
                .as_array()
                .unwrap()
                .iter()
                .find(|server| server["name"] == "notas")
                .unwrap()
                .clone();
            assert_eq!(notas["command"], r"C:\herramientas\notas.exe");
            assert_eq!(notas["args"], json!(["--serve"]));
            assert_eq!(
                notas["env"],
                json!([{"name": "NOTAS_TOKEN", "value": SECRET}])
            );
        }
    }

    fn native_plan(
        id: &str,
        mode: ModoPermisos,
        preset: Option<&str>,
        session_agent: Option<&str>,
    ) -> TurnPlan {
        let registry = Registry::load(None);
        let state_dir = std::env::temp_dir();
        plan_turn(TurnSpec {
            manifest: registry.get(id).unwrap(),
            mode,
            preset,
            session_agent,
            model: (id == "codex").then_some("gpt-6-luna"),
            effort: None,
            resume: None,
            prompt: "hola".to_owned(),
            attachments: Vec::new(),
            cwd: r"D:\p",
            add_dirs: &[],
            bridge: None,
            extra_mcp: &[],
            disallowed: &[],
            denials: &Denials::default(),
            no_subagents: false,
            max_budget_usd: None,
            repo_settings: false,
            repo_mcp: false,
            operation: CodexOperation::Prompt,
            native_skills: Vec::new(),
            state_dir: &state_dir,
            api_key: None,
            extra_args: &[],
        })
        .unwrap()
    }

    fn codex_native_start(mode: ModoPermisos, preset: &str) -> (Value, Value, String) {
        let mut plan = native_plan("codex", mode, Some(preset), None);
        let sent = stdin_of(
            &mut plan.driver,
            &[
                br#"{"id":1,"result":{}}"#,
                br#"{"id":2,"result":{"thread":{"id":"t"}}}"#,
            ],
        );
        let messages: Vec<Value> = sent
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let thread = messages
            .iter()
            .find(|message| message["method"] == "thread/start")
            .unwrap()
            .clone();
        let turn = messages
            .iter()
            .find(|message| message["method"] == "turn/start")
            .unwrap()
            .clone();
        (thread, turn, sent)
    }

    #[test]
    fn native_codex_presets_send_their_reviewer_and_plan_collaboration() {
        let (thread, turn, _) = codex_native_start(ModoPermisos::Automatico, "approve_for_me");
        assert_eq!(thread["params"]["sandbox"], "workspace-write");
        assert_eq!(thread["params"]["approvalPolicy"], "on-request");
        assert_eq!(thread["params"]["approvalsReviewer"], "auto_review");
        assert_eq!(turn["params"]["approvalsReviewer"], "auto_review");
        assert!(turn["params"].get("collaborationMode").is_none());

        let (thread, turn, sent) = codex_native_start(ModoPermisos::SoloLectura, "plan");
        assert_eq!(thread["params"]["sandbox"], "read-only");
        assert_eq!(thread["params"]["approvalPolicy"], "on-request");
        assert_eq!(
            turn["params"]["collaborationMode"],
            json!({"mode": "plan", "settings": {"model": "gpt-6-luna"}})
        );
        assert!(!sent.contains("permissionProfile"));
    }

    #[test]
    fn dynamic_or_unknown_presets_use_the_safe_canonical_mode_without_a_profile_field() {
        let (thread, turn, sent) =
            codex_native_start(ModoPermisos::Automatico, "profile:equipo-custom");
        assert_eq!(thread["params"]["sandbox"], "workspace-write");
        assert_eq!(thread["params"]["approvalPolicy"], "untrusted");
        assert_eq!(thread["params"]["approvalsReviewer"], "user");
        assert_eq!(turn["params"]["approvalsReviewer"], "user");
        assert!(!sent.contains("permissionProfile"));

        let (thread, turn, _) = codex_native_start(ModoPermisos::AccesoTotal, "ya-no-existe");
        assert_eq!(thread["params"]["sandbox"], "danger-full-access");
        assert_eq!(thread["params"]["approvalPolicy"], "never");
        assert!(thread["params"].get("approvalsReviewer").is_none());
        assert!(turn["params"].get("approvalsReviewer").is_none());
    }

    fn acp_native_mode(mode: ModoPermisos, preset: &str, session_agent: &str) -> (Value, Value) {
        let mut plan = native_plan("opencode", mode, Some(preset), Some(session_agent));
        let config = EnvSpec::allowlist_from(TargetOs::Windows, Vec::<(OsString, OsString)>::new())
            .plus(plan.env.clone())
            .build()
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case("OPENCODE_CONFIG_CONTENT"))
            .map(|(_, value)| serde_json::from_str(&value.to_string_lossy()).unwrap())
            .unwrap();
        let sent = stdin_of(
            &mut plan.driver,
            &[
                br#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}"#,
                br#"{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s","configOptions":[{"id":"mode"}]}}"#,
            ],
        );
        let mode = sent
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .find(|message| message["method"] == "session/set_config_option")
            .unwrap();
        (mode, config)
    }

    #[test]
    fn acp_session_agent_overrides_only_the_mode_outside_read_only() {
        let (mode, config) =
            acp_native_mode(ModoPermisos::AceptarEdiciones, "allow_edits", "revisor");
        assert_eq!(mode["params"]["configId"], "mode");
        assert_eq!(mode["params"]["value"], "revisor");
        assert_eq!(config["permission"]["edit"], "allow");
        assert_eq!(config["permission"]["bash"], "ask");
        assert_eq!(config["permission"]["external_directory"], "ask");

        let (mode, config) = acp_native_mode(ModoPermisos::SoloLectura, "plan", "revisor");
        assert_eq!(mode["params"]["value"], "plan");
        assert_eq!(config["permission"]["edit"], "ask");
        assert_eq!(config["permission"]["bash"], "ask");
    }

    #[test]
    fn a_user_server_secret_never_goes_in_the_argv() {
        let dir = std::env::temp_dir();
        let remoto = ExtraMcp::Remoto {
            nombre: "web".to_owned(),
            url: "https://mcp.example.com".to_owned(),
            cabeceras: vec![("Authorization".to_owned(), SECRET.to_owned())],
        };
        let mut extra = notas();
        extra.push(remoto);
        for id in ["claude", "codex", "opencode", "agy"] {
            let plan = plan_with(id, Some(&bridge()), &extra, &dir);
            assert!(!argv(&plan).contains(SECRET), "{id}");
            assert!(!format!("{:?}", plan.env).contains(SECRET), "{id}");
        }
    }

    #[test]
    fn the_profile_keeps_other_servers_and_never_the_token() {
        let profile = std::env::temp_dir().join(format!("af-perfil-mcp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&profile);
        let registry = Registry::load(None);
        let agy = registry.get("agy").unwrap();
        let file = profile.join(&agy.headless.mcp.as_ref().unwrap().config);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, r#"{"mcpServers":{"otro":{"command":"x"}}}"#).unwrap();
        install_profile_mcp(agy, &profile, &bridge()).unwrap();
        install_profile_mcp(agy, &profile, &bridge()).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        let config: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(config["mcpServers"]["otro"]["command"], "x");
        assert_eq!(config["mcpServers"]["agentforge"]["args"][0], "--pipe");
        assert_eq!(
            config["mcpServers"]["agentforge"]["timeoutSeconds"],
            BRIDGE_TOOL_TIMEOUT_SECS
        );
        assert!(!text.contains(TOKEN));
        // Las que no lo leen del perfil no escriben nada.
        install_profile_mcp(registry.get("codex").unwrap(), &profile, &bridge()).unwrap();
        let _ = std::fs::remove_dir_all(&profile);
    }
}

/// H10-07: lo que la cobertura de cada manifiesto dice que se lanza, se lanza. Ajustes y el selector la
/// muestran tal cual, así que si un driver cambia y el manifiesto no, este test lo dice.
#[cfg(test)]
mod coverage_tests {
    use super::*;
    use crate::manifest::Registry;

    /// Los términos técnicos de una cobertura: flags (`--mode`) y valores con guion o en camelCase
    /// (`read-only`, `bypassPermissions`). Las palabras sueltas en minúscula pueden ser español: no cuentan.
    fn technical(cobertura: &str) -> Vec<&str> {
        cobertura
            .split(|c: char| c == ',' || c == ':' || c.is_whitespace())
            .filter(|word| {
                word.starts_with("--")
                    || (!word.is_empty()
                        && word.chars().all(|c| c.is_ascii_alphabetic() || c == '-')
                        && (word.contains('-')
                            || word.chars().skip(1).any(|c| c.is_ascii_uppercase())))
            })
            .collect()
    }

    #[test]
    fn the_coverage_shown_is_what_is_launched() {
        let registry = Registry::load(None);
        let state_dir = std::env::temp_dir();
        let mut checked = 0;
        for manifest in registry.all() {
            for entry in &manifest.modos {
                let plan = plan_turn(TurnSpec {
                    manifest,
                    mode: entry.modo,
                    preset: Some(&entry.id),
                    session_agent: None,
                    model: None,
                    effort: None,
                    resume: None,
                    prompt: "hola".to_owned(),
                    attachments: Vec::new(),
                    cwd: r"D:\p",
                    add_dirs: &[],
                    bridge: None,
                    extra_mcp: &[],
                    disallowed: &[],
                    denials: &Denials::default(),
                    no_subagents: false,
                    max_budget_usd: None,
                    repo_settings: false,
                    repo_mcp: false,
                    operation: CodexOperation::Prompt,
                    native_skills: Vec::new(),
                    state_dir: &state_dir,
                    api_key: None,
                    extra_args: &[],
                })
                .unwrap();
                let launched = format!("{plan:?}");
                for word in technical(&entry.cobertura) {
                    assert!(
                        launched.contains(word),
                        "{} en {:?}: la cobertura dice «{word}», pero no está en {launched}",
                        manifest.id,
                        entry.modo
                    );
                    checked += 1;
                }
            }
        }
        assert!(checked >= 8, "solo se comprobaron {checked} términos");
    }
}

#[cfg(test)]
mod steer_tests {
    use super::*;
    use crate::manifest::Registry;

    fn claude_plan() -> TurnPlan {
        let registry = Registry::load(None);
        let dir = std::env::temp_dir();
        plan_turn(TurnSpec {
            manifest: registry.get("claude").unwrap(),
            mode: ModoPermisos::Preguntar,
            preset: None,
            session_agent: None,
            model: None,
            effort: None,
            resume: None,
            prompt: "hola".to_owned(),
            attachments: Vec::new(),
            cwd: r"D:\p",
            add_dirs: &[],
            bridge: None,
            extra_mcp: &[],
            disallowed: &[],
            denials: &Denials::default(),
            no_subagents: false,
            max_budget_usd: None,
            repo_settings: false,
            repo_mcp: false,
            operation: CodexOperation::Prompt,
            native_skills: Vec::new(),
            state_dir: &dir,
            api_key: None,
            extra_args: &[],
        })
        .unwrap()
    }

    const RESULT: &[u8] = br#"{"type":"result","subtype":"success","is_error":false,"result":"fin","session_id":"s","usage":{"input_tokens":1,"output_tokens":1}}"#;

    #[test]
    fn a_claude_turn_always_uses_stream_json_input_and_closes_stdin_at_result() {
        let mut plan = claude_plan();
        let argv: Vec<String> = plan
            .args
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(
            argv.windows(2)
                .any(|w| w == ["--input-format", "stream-json"]),
            "{argv:?}"
        );
        let started = plan.driver.start();
        assert_eq!(
            started.len(),
            1,
            "al arrancar no se cierra stdin: {started:?}"
        );
        let written = match &started[0] {
            Action::Write(bytes) => String::from_utf8_lossy(bytes).into_owned(),
            other => panic!("{other:?}"),
        };
        assert!(written.contains("\"type\":\"user\""), "{written}");
        let at_result = plan.driver.on_line(RESULT);
        assert!(at_result.contains(&Action::CloseStdin), "{at_result:?}");
        assert!(plan.driver.unattended_steers().is_empty());
    }

    #[test]
    fn a_claude_steer_waits_for_its_own_result_before_stdin_closes() {
        let mut plan = claude_plan();
        plan.driver.start();
        let steered = plan.driver.steer("mejor así").unwrap();
        let written = match &steered[0] {
            Action::Write(bytes) => String::from_utf8_lossy(bytes).into_owned(),
            other => panic!("{other:?}"),
        };
        assert!(written.contains("mejor así"), "{written}");
        assert_eq!(plan.driver.unattended_steers(), ["mejor así"]);
        let first = plan.driver.on_line(RESULT);
        assert!(
            !first.contains(&Action::CloseStdin),
            "queda el frame del *steer*: {first:?}"
        );
        assert_eq!(plan.driver.unattended_steers(), ["mejor así"]);
        let second = plan.driver.on_line(RESULT);
        assert!(second.contains(&Action::CloseStdin), "{second:?}");
        assert!(plan.driver.unattended_steers().is_empty());
        assert_eq!(plan.driver.steer("tarde"), Err(SteerError::NoActiveTurn));
    }
}
