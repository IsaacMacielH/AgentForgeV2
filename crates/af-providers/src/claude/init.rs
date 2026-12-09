//! El sondeo de Claude por `control_request` `initialize`: versión, modelos con sus niveles de esfuerzo y
//! comandos, en ~1 s y sin gastar tokens.
//!
//! La CLI recibe la petición por `stdin` sobre `stream-json` y contesta un `control_response`. El raspado de
//! `/model` en un PTY (`models.rs`) queda solo de respaldo para una versión que no entienda `initialize`.

use std::path::Path;
use std::time::Duration;

use af_core::model::ModeloInfo;
use af_process::{
    EnvAdditions, EnvSpec, Executable, ExitReason, ProcessEvent, ProcessSpec, StdinMode, TargetOs,
};
use serde_json::Value;
use thiserror::Error;
use tokio::time::{Instant, timeout};

/// El `request_id` de la petición: la respuesta a otra petición no es la del sondeo.
const REQUEST_ID: &str = "af-init-1";
/// La petición completa, lista para `stdin`.
const REQUEST: &str =
    r#"{"type":"control_request","request_id":"af-init-1","request":{"subtype":"initialize"}}"#;
/// Windows arranca sin la capa de WSL; WSL paga el arranque de la distro.
const WINDOWS_LIMIT: Duration = Duration::from_secs(5);
const WSL_LIMIT: Duration = Duration::from_secs(10);
/// El tope de modelos del resto de sondeos (Codex, ACP y tabulados).
const MAX_MODELS: usize = 500;
/// El tope del catálogo de comandos que anuncia la CLI.
const MAX_COMMANDS: usize = 250;
const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;

/// Lo que devuelve `control_request` `initialize` de Claude Code sin gastar tokens.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ClaudeInit {
    /// Versión reportada (`"2.1.323"`).
    pub version: Option<String>,
    /// Modelos con sus niveles de esfuerzo reales.
    pub models: Vec<ModeloInfo>,
    /// Comandos y skills anunciados (`name`, `description`, `argumentHint`, `builtin`).
    pub commands: Vec<RawClaudeCommand>,
}

/// Un comando o una skill como los anuncia `initialize`, sin interpretar.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RawClaudeCommand {
    /// El nombre con el que se invoca, sin la barra.
    pub name: String,
    /// Lo que hace.
    pub description: String,
    /// Lo que espera detrás, si espera algo.
    pub argument_hint: String,
    /// Si viene con la CLI (integrado) o es una skill del usuario.
    pub builtin: bool,
}

/// Por qué el sondeo no dio lo que debía. La diferencia importa: solo una CLI que no conoce `initialize`
/// justifica el respaldo por PTY; un plazo vencido, nunca.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum InitError {
    /// La CLI contestó con un error: no entiende `initialize`.
    #[error("la CLI no entiende `initialize`: {0}")]
    Unsupported(String),
    /// No contestó dentro del plazo.
    #[error("la CLI no contestó a `initialize` en el plazo")]
    Timeout,
    /// No se pudo lanzar o no se pudo escribir por su `stdin`.
    #[error("no se pudo sondear `initialize`: {0}")]
    Failed(String),
}

/// Lee una línea del flujo de la CLI. `Ok(None)` para lo que no es la respuesta a nuestro `initialize`;
/// `Err(Unsupported)` cuando la CLI dice que no lo entiende.
fn parse_init_response(line: &str) -> Result<Option<ClaudeInit>, InitError> {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        // Un aviso en texto por stdout no es una respuesta: el plazo decide.
        return Ok(None);
    };
    if value.get("type").and_then(Value::as_str) != Some("control_response") {
        // `hook_started`, `hook_response`, `status`… no son la respuesta.
        return Ok(None);
    }
    let Some(response) = value.get("response") else {
        return Ok(None);
    };
    match response.get("subtype").and_then(Value::as_str) {
        Some("error") => Err(InitError::Unsupported(
            response
                .get("error")
                .map_or_else(|| "error".to_owned(), message_of),
        )),
        Some("success")
            if response.get("request_id").and_then(Value::as_str) == Some(REQUEST_ID) =>
        {
            Ok(Some(init_of(response.get("response"))))
        }
        _ => Ok(None),
    }
}

/// El mensaje de un error del protocolo, que puede venir como texto o como objeto.
fn message_of(error: &Value) -> String {
    error
        .as_str()
        .map_or_else(|| error.to_string(), str::to_owned)
}

fn init_of(payload: Option<&Value>) -> ClaudeInit {
    let Some(payload) = payload else {
        return ClaudeInit::default();
    };
    ClaudeInit {
        version: payload
            .get("claude_code_version")
            .and_then(Value::as_str)
            .map(str::to_owned),
        models: init_models(payload.get("models")),
        commands: init_commands(payload.get("commands")),
    }
}

/// Los modelos, sin la fila `default`: el selector ya tiene «Predeterminado de la CLI».
fn init_models(models: Option<&Value>) -> Vec<ModeloInfo> {
    let Some(entries) = models.and_then(Value::as_array) else {
        return Vec::new();
    };
    entries
        .iter()
        .filter(|entry| entry.get("value").and_then(Value::as_str) != Some("default"))
        .filter_map(init_model)
        .take(MAX_MODELS)
        .collect()
}

fn init_model(entry: &Value) -> Option<ModeloInfo> {
    let id = entry
        .get("value")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())?;
    // `supportsEffort: false` es un dato: esa lista vacía no la rellena el manifiesto.
    let esfuerzos = if entry
        .get("supportsEffort")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        entry
            .get("supportedEffortLevels")
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |levels| {
                levels
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
    } else {
        Vec::new()
    };
    Some(ModeloInfo {
        id: id.to_owned(),
        nombre: entry
            .get("displayName")
            .and_then(Value::as_str)
            .unwrap_or(id)
            .to_owned(),
        esfuerzos,
        esfuerzo_predeterminado: None,
        esfuerzos_leidos: true,
    })
}

/// Los comandos, sin los internos (`__…`) ni los que no tienen nombre.
fn init_commands(commands: Option<&Value>) -> Vec<RawClaudeCommand> {
    let Some(entries) = commands.and_then(Value::as_array) else {
        return Vec::new();
    };
    entries
        .iter()
        .filter_map(init_command)
        .take(MAX_COMMANDS)
        .collect()
}

fn init_command(entry: &Value) -> Option<RawClaudeCommand> {
    let name = entry
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.is_empty() && !name.starts_with("__"))?;
    Some(RawClaudeCommand {
        name: name.to_owned(),
        description: text_of(entry.get("description")),
        argument_hint: text_of(entry.get("argumentHint")),
        builtin: entry
            .get("builtin")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

fn text_of(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).unwrap_or_default().to_owned()
}

/// Pregunta `initialize` y devuelve lo que conteste. `work` debería ser una carpeta vacía: el sondeo no
/// mira el proyecto. Con `repo_settings`/`repo_mcp` (primera raíz aceptada, `Q23`) se sondea en la
/// propia raíz y sin las banderas de aislamiento.
///
/// # Errors
///
/// [`InitError::Unsupported`] si la CLI no conoce `initialize` (versión antigua), [`InitError::Timeout`] si
/// no contesta en 5 s (Windows) o 10 s (WSL), y [`InitError::Failed`] si no se puede lanzar o hablar con ella.
pub async fn read_init(
    executable: Executable,
    work: &Path,
    env: EnvAdditions,
    repo_settings: bool,
    repo_mcp: bool,
) -> Result<ClaudeInit, InitError> {
    let limit = if executable.wsl().is_none() {
        WINDOWS_LIMIT
    } else {
        WSL_LIMIT
    };
    let mut argv: Vec<std::ffi::OsString> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
    ]
    .into_iter()
    .map(Into::into)
    .collect();
    // Sin los ajustes ni los servidores MCP del proyecto, el sondeo no depende de la carpeta.
    // Con la primera raíz aceptada (`Q23`, precisión 2 de `PP-04`) se quitan las dos banderas.
    if !repo_settings {
        argv.push("--setting-sources".into());
        argv.push("user".into());
    }
    if !repo_mcp {
        argv.push("--strict-mcp-config".into());
    }
    let mut spec = ProcessSpec::new(executable, work).args(argv);
    spec.env = EnvSpec::allowlist(TargetOs::current()).plus(env).build();
    spec.stdin = StdinMode::Piped;
    spec.limits.wall_timeout = Some(limit);
    spec.limits.max_line_bytes = MAX_LINE_BYTES;
    let mut handle = af_process::spawn(spec)
        .await
        .map_err(|error| InitError::Failed(error.to_string()))?;
    let Some(stdin) = handle.stdin() else {
        return Err(InitError::Failed("la CLI no aceptó stdin".to_owned()));
    };
    let mut events = handle.events();
    if stdin.write(format!("{REQUEST}\n")).await.is_err() {
        handle.kill();
        return Err(InitError::Failed(
            "no se pudo escribir la petición".to_owned(),
        ));
    }
    let deadline = Instant::now() + limit;
    let outcome = loop {
        let Some(left) = deadline
            .checked_duration_since(Instant::now())
            .filter(|left| !left.is_zero())
        else {
            break Err(InitError::Timeout);
        };
        match timeout(left, events.recv()).await {
            Ok(Some(ProcessEvent::Stdout(line))) => {
                match parse_init_response(&line.to_string_lossy()) {
                    Ok(Some(init)) => break Ok(init),
                    Err(error) => break Err(error),
                    Ok(None) => {}
                }
            }
            Ok(Some(ProcessEvent::Exited(exit))) => {
                // El plazo del proceso y el de aquí vencen juntos: venza el que venza, es un plazo.
                break Err(if matches!(exit.reason, ExitReason::Timeout(_)) {
                    InitError::Timeout
                } else {
                    InitError::Failed("la CLI terminó sin contestar a `initialize`".to_owned())
                });
            }
            Ok(None) => {
                break Err(InitError::Failed(
                    "la CLI cerró su salida sin contestar a `initialize`".to_owned(),
                ));
            }
            Ok(Some(_)) => {}
            Err(_) => break Err(InitError::Timeout),
        }
    };
    // Con la respuesta no hace falta la sesión: se cierra su stdin y se corta el árbol.
    stdin.close().await;
    handle.kill();
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Recortado del `initialize` medido en `PP-00` con Claude Code `2.1.323`: los cinco niveles de `haiku`,
    /// `code-review` entre los integrados y un comando interno que no se ofrece.
    const REAL: &str = r#"{"type":"control_response","response":{"subtype":"success","request_id":"af-init-1","response":{"claude_code_version":"2.1.323","current_permission_mode":"default","models":[{"value":"default","resolvedModel":"claude-sonnet-5-5","displayName":"Default (recommended)","description":"Sonnet 5.5 · Best for everyday, complex tasks","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]},{"value":"sonnet","resolvedModel":"claude-sonnet-5-5","displayName":"Sonnet","description":"Sonnet 5.5 · Efficient for routine tasks","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]},{"value":"opus","resolvedModel":"claude-opus-5-5","displayName":"Opus","description":"Opus 5.5 · For complex work","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]},{"value":"haiku","resolvedModel":"claude-haiku-5-5","displayName":"Haiku","description":"Haiku 5.5 · Fastest for quick answers","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]}],"commands":[{"name":"code-review","description":"Review the changes in the working tree","argumentHint":"[ruta]","builtin":true},{"name":"compact","description":"Compact the conversation","argumentHint":"","builtin":true},{"name":"mi-skill","description":"Una skill del usuario","argumentHint":"<texto>","builtin":false},{"name":"__remote-workflow","description":"Interno","argumentHint":"","builtin":true}]}}}"#;

    #[test]
    fn parses_real_2_1_323_init_payload_skipping_default_and_dunder_commands() {
        let init = parse_init_response(REAL).unwrap().unwrap();
        assert_eq!(init.version.as_deref(), Some("2.1.323"));
        let ids: Vec<&str> = init.models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["sonnet", "opus", "haiku"]);
        let haiku = init
            .models
            .iter()
            .find(|model| model.id == "haiku")
            .unwrap();
        assert_eq!(haiku.nombre, "Haiku");
        assert_eq!(haiku.esfuerzos, ["low", "medium", "high", "xhigh", "max"]);
        assert!(haiku.esfuerzos_leidos);
        let names: Vec<&str> = init
            .commands
            .iter()
            .map(|command| command.name.as_str())
            .collect();
        assert_eq!(names, ["code-review", "compact", "mi-skill"]);
        assert!(init.commands[0].builtin);
        assert_eq!(init.commands[0].argument_hint, "[ruta]");
        assert!(!init.commands[2].builtin);
        assert_eq!(init.commands[2].argument_hint, "<texto>");
    }

    #[test]
    fn error_control_response_is_classified_as_unsupported() {
        let line = r#"{"type":"control_response","response":{"subtype":"error","request_id":"af-init-1","error":"unsupported"}}"#;
        assert_eq!(
            parse_init_response(line),
            Err(InitError::Unsupported("unsupported".to_owned()))
        );
    }

    #[test]
    fn what_is_not_the_answer_is_left_alone() {
        for line in [
            r#"{"type":"system","subtype":"hook_started","hook_name":"SessionStart"}"#,
            r#"{"type":"system","subtype":"hook_response","hook_name":"SessionStart"}"#,
            r#"{"type":"control_response","response":{"subtype":"success","request_id":"otra","response":{}}}"#,
            "no es JSON",
        ] {
            assert_eq!(parse_init_response(line), Ok(None), "{line}");
        }
    }
}
