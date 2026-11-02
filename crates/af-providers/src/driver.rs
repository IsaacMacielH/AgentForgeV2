//! El contrato con las CLIs: un plan por turno y un driver sans-IO que convierte líneas en acciones.

use std::ffi::OsString;
use std::path::Path;

use af_core::agent::{AgentEvent, ProviderErrorKind};
use af_core::model::ModoPermisos;
use af_process::EnvAdditions;
use af_process::argval::{Charset, ValueRejected, safe_value};
use serde_json::{Map, Value, json};

use crate::acp::{AcpDriver, AcpTurn};
use crate::claude;
use crate::codex::{CodexDriver, CodexTurn};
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

/// Lo que varía de un turno a otro.
#[derive(Debug, Clone)]
pub struct TurnSpec<'a> {
    /// El proveedor.
    pub manifest: &'a Manifest,
    /// El modo de permisos.
    pub mode: ModoPermisos,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub model: Option<&'a str>,
    /// La sesión que se reanuda.
    pub resume: Option<&'a str>,
    /// El prompt. Nunca va en el argv.
    pub prompt: String,
    /// El directorio de trabajo, como lo ve la CLI.
    pub cwd: &'a str,
    /// Las raíces añadidas, como las ve la CLI.
    pub add_dirs: &'a [String],
    /// El `mcp.json` con el puente de permisos, como lo ve la CLI.
    pub mcp_config: Option<&'a str>,
    /// Reglas `deny` en el formato de esta CLI.
    pub disallowed: &'a [String],
    /// Reglas `deny` para las CLIs que las aceptan en su configuración.
    pub denials: &'a Denials,
    /// Tope de gasto del turno, en dólares.
    pub max_budget_usd: Option<&'a str>,
    /// Si se carga la configuración del repositorio (Q23).
    pub repo_settings: bool,
    /// Si se cargan también los MCP del repositorio.
    pub repo_mcp: bool,
    /// Una carpeta propia de esta conversación y esta CLI.
    pub state_dir: &'a Path,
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

/// Claude: el prompt por stdin, y `stream-json` por stdout.
#[derive(Debug)]
pub struct ClaudeDriver {
    prompt: Vec<u8>,
    decoder: claude::Decoder,
}

fn events(list: Vec<AgentEvent>) -> Vec<Action> {
    list.into_iter().map(Action::Event).collect()
}

impl Driver {
    /// Lo primero que hay que hacer con el proceso recién lanzado.
    pub fn start(&mut self) -> Vec<Action> {
        match self {
            Self::Claude(driver) => vec![
                Action::Write(std::mem::take(&mut driver.prompt)),
                Action::CloseStdin,
            ],
            Self::Codex(driver) => driver.start(),
            Self::Acp(driver) => driver.start(),
            Self::Ndjson(driver) => driver.start(),
        }
    }

    /// Una línea de su salida.
    pub fn on_line(&mut self, line: &[u8]) -> Vec<Action> {
        match self {
            Self::Claude(driver) => events(driver.decoder.on_line(line)),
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

fn plan_ndjson(spec: TurnSpec<'_>, env: EnvAdditions) -> Result<TurnPlan, ValueRejected> {
    let mut args: Vec<OsString> = spec
        .manifest
        .argumentos
        .iter()
        .map(OsString::from)
        .collect();
    let entry = spec.manifest.mode(spec.mode);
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
    let entry = spec.manifest.mode(spec.mode)?;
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
    Some(Value::Object(permission))
}

/// Prepara un turno.
///
/// # Errors
///
/// [`ValueRejected`] si un valor no es seguro para el argv.
pub fn plan_turn(spec: TurnSpec<'_>) -> Result<TurnPlan, ValueRejected> {
    let env = base_env(spec.manifest);
    match spec.manifest.familia {
        Familia::ClaudeStreamJson => {
            let args = claude::args(&claude::TurnRequest {
                mode: spec.mode,
                mcp_config: spec.mcp_config,
                disallowed: spec.disallowed,
                resume: spec.resume,
                model: spec.model,
                max_budget_usd: spec.max_budget_usd,
                add_dirs: spec.add_dirs,
                repo_settings: spec.repo_settings,
                repo_mcp: spec.repo_mcp,
            })?;
            Ok(TurnPlan {
                args,
                env,
                driver: Driver::Claude(ClaudeDriver {
                    prompt: spec.prompt.into_bytes(),
                    decoder: claude::Decoder::new(),
                }),
            })
        }
        Familia::CodexAppServer => {
            let entry = spec.manifest.mode(spec.mode);
            let setting = |pick: fn(&crate::manifest::ModoCli) -> &Option<String>| {
                entry
                    .and_then(|entry| pick(entry).clone())
                    .unwrap_or_default()
            };
            if let Some(model) = spec.model {
                safe_value(model, Charset::Id)?;
            }
            if let Some(resume) = spec.resume {
                safe_value(resume, Charset::Id)?;
            }
            Ok(TurnPlan {
                args: spec
                    .manifest
                    .argumentos
                    .iter()
                    .map(OsString::from)
                    .collect(),
                env,
                driver: Driver::Codex(CodexDriver::new(CodexTurn {
                    prompt: spec.prompt,
                    cwd: spec.cwd.to_owned(),
                    model: spec.model.map(str::to_owned),
                    resume: spec.resume.map(str::to_owned),
                    sandbox: setting(|entry| &entry.sandbox),
                    approval: setting(|entry| &entry.aprobacion),
                    add_dirs: spec.add_dirs.to_vec(),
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
            if let (Some(name), Some(permission)) = (&ajustes.config_env, acp_permissions(&spec)) {
                env = env.set(name, json!({"permission": permission}).to_string());
            }
            if let Some(name) = &ajustes.estado_env {
                env = env.set(name, spec.state_dir);
            }
            if !spec.repo_settings {
                for (name, value) in &ajustes.sin_config_repo {
                    env = env.set(name, value);
                }
            }
            let session_mode = spec
                .manifest
                .mode(spec.mode)
                .and_then(|entry| entry.modo_sesion.clone());
            Ok(TurnPlan {
                args: spec
                    .manifest
                    .argumentos
                    .iter()
                    .map(OsString::from)
                    .collect(),
                env,
                driver: Driver::Acp(AcpDriver::new(AcpTurn {
                    prompt: spec.prompt,
                    cwd: spec.cwd.to_owned(),
                    model: spec.model.map(str::to_owned),
                    resume: spec.resume.map(str::to_owned),
                    session_mode,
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

    const HOST: [&str; 7] = [
        "PATH",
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
                ][..],
            ),
            (
                "codex",
                &["OPENAI_API_KEY"][..],
                &["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "OPENCODE_API_KEY"][..],
            ),
            (
                "opencode",
                &["OPENCODE_API_KEY"][..],
                &["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"][..],
            ),
            (
                "agy",
                &["GEMINI_API_KEY"][..],
                &["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENCODE_API_KEY"][..],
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
