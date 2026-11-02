//! El contrato con las CLIs: un plan por turno y un driver sans-IO que convierte líneas en acciones.

use std::ffi::OsString;
use std::path::Path;

use af_core::agent::{AgentEvent, ProviderErrorKind};
use af_core::model::ModoPermisos;
use af_process::EnvAdditions;
use af_process::argval::{Charset, ValueRejected, safe_value};

use crate::claude;
use crate::codex::{CodexDriver, CodexTurn};
use crate::manifest::{Familia, Manifest};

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
    /// Tope de gasto del turno, en dólares.
    pub max_budget_usd: Option<&'a str>,
    /// Si se carga la configuración del repositorio (Q23).
    pub repo_settings: bool,
    /// Si se cargan también los MCP del repositorio.
    pub repo_mcp: bool,
    /// Una carpeta propia de esta conversación y esta CLI.
    pub state_dir: &'a Path,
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
        }
    }

    /// Una línea de su salida.
    pub fn on_line(&mut self, line: &[u8]) -> Vec<Action> {
        match self {
            Self::Claude(driver) => events(driver.decoder.on_line(line)),
            Self::Codex(driver) => driver.on_line(line),
        }
    }

    /// La respuesta a una petición de permiso.
    pub fn answer(&mut self, key: &str, allow: bool, message: Option<&str>) -> Vec<Action> {
        match self {
            // Claude pregunta por el puente, que responde por su cuenta.
            Self::Claude(_) => Vec::new(),
            Self::Codex(driver) => driver.answer(key, allow, message),
        }
    }

    /// Cómo terminó el turno, si ya se sabe.
    #[must_use]
    pub fn outcome(&self) -> Option<&Outcome> {
        match self {
            Self::Claude(driver) => driver.decoder.outcome(),
            Self::Codex(driver) => driver.outcome(),
        }
    }

    /// La sesión que se quiso reanudar ya no existe: el siguiente turno empieza una nueva.
    #[must_use]
    pub const fn session_gone(&self) -> bool {
        match self {
            Self::Claude(_) => false,
            Self::Codex(driver) => driver.session_gone(),
        }
    }
}

fn base_env(manifest: &Manifest) -> EnvAdditions {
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
        Familia::Acp | Familia::HeadlessNdjson => {
            unreachable!("sus drivers llegan en las fichas siguientes")
        }
    }
}
