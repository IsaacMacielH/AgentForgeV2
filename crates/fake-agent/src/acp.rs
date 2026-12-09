//! `fake-agent` hablando ACP: JSON-RPC por stdio, sin salir hasta que se cierre stdin.
//!
//! El prompt elige el guion, por la primera palabra que contenga:
//!
//! | Palabra | Qué hace |
//! |---|---|
//! | `edit <archivo>` | una herramienta `edit` que pide permiso según `permission.edit` |
//! | `outside <ruta>` | escribe esa ruta, y pide permiso según `permission.external_directory` |
//! | `bash <comando>` | una herramienta `execute` que pide permiso según `permission.bash` |
//! | `slow` | un trozo de texto cada 200 ms durante un minuto; un segundo `session/prompt` a mitad cancela el primero y se incluye como ` [steer: <texto>]` (`PP-10`) |
//! | `auth-error` | el error `-32000` de ACP |
//! | `crash` | sale sin responder al prompt |
//! | `args` | repite su configuración |
//! | `mcp` | «MCP: » y los nombres de los `mcpServers` de la sesión, en orden (OC-42) |
//! | (ninguna) | «Turno N» y el prompt, en trozos |
//!
//! Sin `OPENCODE_CONFIG_CONTENT`, todo pregunta: es un agente ACP cualquiera.

use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

/// ¿Pide este argv el dialecto ACP?
pub fn wanted(args: &[String]) -> bool {
    args.first().is_some_and(|arg| arg == "acp")
}

const MODELS: [(&str, &str); 2] = [("falso/uno", "falso/Uno"), ("falso/dos", "falso/Dos")];

/// Los niveles de esfuerzo que da cada modelo. `falso/dos` no tiene el intermedio, como los reales.
fn efforts_of(model: &str) -> &'static [&'static str] {
    if model == "falso/dos" {
        &["low", "max"]
    } else {
        &["low", "medium", "high"]
    }
}

/// Lo que devuelve `session/new` y cada cambio de modelo, con el esfuerzo que admite ese modelo.
fn config_options(model: &str) -> Value {
    let models: Vec<Value> = MODELS
        .iter()
        .map(|(value, name)| json!({"value": value, "name": name}))
        .collect();
    let mut efforts: Vec<Value> = efforts_of(model)
        .iter()
        .map(|value| json!({"value": value, "name": value}))
        .collect();
    efforts.push(json!({"value": "default", "name": "Default"}));
    let mut modes = vec![
        json!({"value": "build", "name": "Build"}),
        json!({"value": "plan", "name": "Plan"}),
    ];
    if env::var("AF_FAKE_ACP_CUSTOM_AGENT").as_deref() == Ok("1") {
        modes.push(json!({"value": "revisor", "name": "Revisor"}));
    }
    json!([
        {"id": "mode", "currentValue": "build", "options": modes},
        {"id": "model", "currentValue": model, "options": models},
        {"id": "effort", "name": "Effort", "category": "thought_level",
         "currentValue": "default", "options": efforts},
    ])
}

/// Las líneas de stdin en un hilo: un turno `slow` puede recibir un segundo `session/prompt` a mitad (`PP-10`).
fn stdin_lines() -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let reader = BufReader::new(io::stdin().lock());
        for line in reader.lines() {
            let Ok(line) = line else { break };
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    rx
}

/// Los `session/prompt` que hayan llegado ya durante el turno, con su `id` y su texto.
fn drain_steer_prompts(rx: &mpsc::Receiver<String>) -> Vec<(Value, String)> {
    let mut seen = Vec::new();
    while let Ok(line) = rx.try_recv() {
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if value.get("method").and_then(Value::as_str) != Some("session/prompt") {
            continue;
        }
        let text = crate::adjuntos::prompt(
            value
                .pointer("/params/prompt")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
        );
        seen.push((
            value.get("id").cloned().unwrap_or(Value::Null),
            text.trim().to_owned(),
        ));
    }
    seen
}

/// Incorpora los *steer* llegados: el prompt anterior se responde `cancelled` y el turno sigue con el nuevo (`PP-10`, precisión 3).
fn collect_steers(
    rx: &mpsc::Receiver<String>,
    pending: &mut Vec<Value>,
    seen: &mut Vec<String>,
) -> io::Result<()> {
    for (steer_id, text) in drain_steer_prompts(rx) {
        if !pending.is_empty() {
            let old = pending.remove(0);
            send(json!({"id": old, "result": {"stopReason": "cancelled"}}))?;
        }
        pending.push(steer_id);
        if !text.is_empty() {
            seen.push(text);
        }
    }
    Ok(())
}

fn send(mut value: Value) -> io::Result<()> {
    value["jsonrpc"] = json!("2.0");
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &value).map_err(io::Error::from)?;
    out.write_all(b"\n")?;
    out.flush()
}

fn update(session: &str, update: Value) -> io::Result<()> {
    send(json!({"method": "session/update", "params": {"sessionId": session, "update": update}}))
}

fn chunk(session: &str, text: &str) -> io::Result<()> {
    update(
        session,
        json!({
            "sessionUpdate": "agent_message_chunk", "messageId": "msg",
            "content": {"type": "text", "text": text},
        }),
    )
}

fn sessions_dir() -> PathBuf {
    env::temp_dir().join("af-fake-acp")
}

fn next_turn(session: &str) -> u32 {
    let path = sessions_dir().join(session);
    let turn = fs::read_to_string(&path)
        .ok()
        .and_then(|text| text.trim().parse::<u32>().ok())
        .unwrap_or(0)
        + 1;
    let _ = fs::write(&path, turn.to_string());
    turn
}

/// `allow`, `ask` o `deny`, con el patrón más largo que encaje. Como OpenCode, gana el último.
fn rule(config: &Value, key: &str, target: Option<&str>) -> String {
    let Some(entry) = config.pointer(&format!("/permission/{key}")) else {
        return "ask".to_owned();
    };
    if let Some(text) = entry.as_str() {
        return text.to_owned();
    }
    let Some(map) = entry.as_object() else {
        return "ask".to_owned();
    };
    let target = target.unwrap_or("").replace('\\', "/");
    let mut outcome = "ask".to_owned();
    for (pattern, value) in map {
        let matches = pattern == "*"
            || pattern
                .strip_suffix("/**")
                .is_some_and(|prefix| target.starts_with(prefix))
            || pattern
                .strip_suffix('*')
                .is_some_and(|prefix| target.starts_with(prefix))
            || *pattern == target;
        if matches && let Some(value) = value.as_str() {
            outcome = value.to_owned();
        }
    }
    outcome
}

/// Pide permiso y lee la respuesta. Devuelve si se eligió una opción de permitir.
fn ask(session: &str, call: &Value, rx: &mpsc::Receiver<String>) -> io::Result<bool> {
    send(json!({
        "id": 900, "method": "session/request_permission",
        "params": {
            "sessionId": session, "toolCall": call,
            "options": [
                {"optionId": "once", "kind": "allow_once", "name": "Una vez"},
                {"optionId": "always", "kind": "allow_always", "name": "Siempre"},
                {"optionId": "reject", "kind": "reject_once", "name": "Rechazar"},
            ],
        },
    }))?;
    while let Ok(line) = rx.recv() {
        let value: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
        if value.get("id").and_then(Value::as_u64) == Some(900) && value.get("method").is_none() {
            return Ok(value
                .pointer("/result/outcome/optionId")
                .and_then(Value::as_str)
                == Some("once"));
        }
    }
    Ok(false)
}

/// Lo que escribió el usuario, sin el bloque de contexto del motor.
fn user_text(prompt: &str) -> &str {
    prompt
        .rsplit_once("</agentforge-contexto>")
        .map_or(prompt, |(_, rest)| rest)
        .trim()
}

/// `Ok(None)` si el turno sigue su camino; `Ok(Some(code))` si el proceso debe salir.
#[allow(clippy::too_many_arguments)]
fn prompt_turn(
    session: &str,
    prompt: &str,
    cwd: &str,
    config: &Value,
    mode: Option<&str>,
    effort: Option<&str>,
    server: Option<&Value>,
    mcp_names: &[String],
    id: &Value,
    delta_ms: u64,
    rx: &mpsc::Receiver<String>,
) -> io::Result<Option<u8>> {
    let text = match crate::orquesta::handle(server, user_text(prompt))? {
        crate::orquesta::Next::Reply(reply) => {
            chunk(session, &reply)?;
            send(json!({"id": id, "result": {"stopReason": "end_turn"}}))?;
            return Ok(None);
        }
        crate::orquesta::Next::Go(text) => text,
    };
    let words: Vec<&str> = text.split_whitespace().collect();
    let position = |word: &str| words.iter().position(|candidate| *candidate == word);
    let done = |stop: &str| {
        send(json!({
            "id": id,
            "result": {"stopReason": stop, "usage": {"inputTokens": 12, "outputTokens": 5}},
        }))
    };
    let write_tool = |target: &Path, key: &str, gate: Option<&str>| -> io::Result<()> {
        let path = target.to_string_lossy().into_owned();
        let call = json!({
            "toolCallId": "herramienta", "name": "write", "title": path, "kind": "edit",
            "status": "pending", "locations": [{"path": path}],
            "rawInput": {"path": path, "content": "x"},
        });
        update(
            session,
            json!({
                "sessionUpdate": "tool_call", "toolCallId": "herramienta", "name": "write",
                "title": "write", "kind": "edit", "status": "pending", "rawInput": {},
            }),
        )?;
        let decision = rule(config, key, gate);
        let allowed = mode != Some("plan")
            && match decision.as_str() {
                "allow" => true,
                "deny" => false,
                _ => ask(session, &call, rx)?,
            };
        if allowed {
            let _ = fs::write(target, "x");
        }
        update(
            session,
            json!({
                "sessionUpdate": "tool_call_update", "toolCallId": "herramienta",
                "status": if allowed { "completed" } else { "failed" },
                "rawInput": {"path": path},
            }),
        )?;
        if allowed {
            chunk(session, "Hecho.")?;
            done("end_turn")
        } else if decision == "deny" || mode == Some("plan") {
            done("end_turn")
        } else {
            done("cancelled")
        }
    };
    if let Some(index) = position("edit") {
        let file = words.get(index + 1).unwrap_or(&"a.txt");
        write_tool(&Path::new(cwd).join(file), "edit", Some(file))?;
    } else if let Some(index) = position("outside") {
        let file = words.get(index + 1).unwrap_or(&"a.txt");
        write_tool(Path::new(file), "external_directory", Some(file))?;
    } else if let Some(index) = position("bash") {
        let command = words[index + 1..].join(" ");
        let call = json!({
            "toolCallId": "orden", "name": "shell", "title": command, "kind": "execute",
            "status": "pending", "rawInput": {"command": command},
        });
        update(
            session,
            json!({
                "sessionUpdate": "tool_call", "toolCallId": "orden", "name": "shell",
                "title": "shell", "kind": "execute", "status": "pending",
                "rawInput": {"command": command},
            }),
        )?;
        let decision = rule(config, "bash", Some(&command));
        let allowed = match decision.as_str() {
            "allow" => true,
            "deny" => false,
            _ => ask(session, &call, rx)?,
        };
        update(
            session,
            json!({
                "sessionUpdate": "tool_call_update", "toolCallId": "orden",
                "status": if allowed { "completed" } else { "failed" },
                "content": [{"type": "content", "content": {"type": "text", "text": "salida\n"}}],
                "rawOutput": {"metadata": {"exit": 0}},
            }),
        )?;
        // Un `deny` de su configuración no corta el turno, como midió H4. Rechazar una petición, sí.
        done(if allowed || decision == "deny" {
            "end_turn"
        } else {
            "cancelled"
        })?;
    } else if position("slow").is_some() || position("demora").is_some() {
        let mut pending: Vec<Value> = vec![id.clone()];
        let mut seen: Vec<String> = Vec::new();
        let steps = if position("demora").is_some() {
            15
        } else {
            300
        };
        for step in 0..steps {
            collect_steers(rx, &mut pending, &mut seen)?;
            chunk(session, &format!("trozo {step} "))?;
            thread::sleep(Duration::from_millis(200));
        }
        collect_steers(rx, &mut pending, &mut seen)?;
        let suffix: String = seen
            .iter()
            .map(|text| format!(" [steer: {text}]"))
            .collect();
        if !suffix.is_empty() {
            chunk(session, &suffix)?;
        }
        let last = pending.last().cloned().unwrap_or_else(|| id.clone());
        send(
            json!({"id": last, "result": {"stopReason": "end_turn", "usage": {"inputTokens": 12, "outputTokens": 5}}}),
        )?;
    } else if position("auth-error").is_some() {
        send(json!({"id": id, "error": {"code": -32000, "message": "Authentication required"}}))?;
    } else if position("crash").is_some() {
        chunk(session, "a medias")?;
        return Ok(Some(3));
    } else if position("args").is_some() {
        let description = json!({
            "cwd": cwd, "mode": mode, "effort": effort, "config": config,
            "project_config_disabled": env::var_os("OPENCODE_DISABLE_PROJECT_CONFIG").is_some(),
            "state": env::var("XDG_STATE_HOME").ok(),
        });
        chunk(session, &description.to_string())?;
        done("end_turn")?;
    } else if position("mcp").is_some() {
        chunk(
            session,
            &crate::mcp_client::names_reply(mcp_names.iter().cloned()),
        )?;
        done("end_turn")?;
    } else {
        let turn = next_turn(session);
        let answer = format!("Turno {turn}: {text}");
        let chars: Vec<char> = answer.chars().collect();
        for piece in chars.chunks(6) {
            chunk(session, &piece.iter().collect::<String>())?;
            thread::sleep(Duration::from_millis(delta_ms));
        }
        done("end_turn")?;
    }
    Ok(None)
}

/// Atiende peticiones hasta que se cierre stdin.
///
/// # Errors
///
/// Si no se puede leer o escribir.
pub fn run() -> io::Result<u8> {
    let delta_ms = env::var("FAKE_AGENT_DELTA_MS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(33);
    let config: Value = env::var("OPENCODE_CONFIG_CONTENT")
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null);
    let mut cwd = String::from(".");
    let mut mode: Option<String> = None;
    let mut effort: Option<String> = None;
    // El servidor de AgentForge que trajo `session/new` o `session/load`.
    let mut server: Option<Value> = None;
    // Los nombres de todos los `mcpServers` de la sesión, para la palabra `mcp`.
    let mut mcp_names: Vec<String> = Vec::new();
    // El de AgentForge va por su nombre: sin puente, el primero puede ser uno del usuario.
    let open = |params: &Value| -> (Option<Value>, Vec<String>) {
        let list = params
            .get("mcpServers")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let names = list
            .iter()
            .filter_map(|server| server.get("name").and_then(Value::as_str))
            .map(str::to_owned)
            .collect();
        let bridge = list
            .into_iter()
            .find(|server| server.get("name").and_then(Value::as_str) == Some("agentforge"));
        (bridge, names)
    };
    let _ = fs::create_dir_all(sessions_dir());
    let rx = stdin_lines();
    loop {
        let Ok(line) = rx.recv() else {
            return Ok(0);
        };
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let id = value.get("id").cloned().unwrap_or(Value::Null);
        let params = value.get("params").cloned().unwrap_or(Value::Null);
        let text = |key: &str| {
            params
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned()
        };
        match value.get("method").and_then(Value::as_str) {
            Some("initialize") => send(json!({"id": id, "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": true},
                "authMethods": [],
                // Como OpenCode 2.3.0; AF_FAKE_ACP_NO_STEERING=1 simula un agente sin steer (PP-10).
                "_meta": {"steering": {"supported": env::var_os("AF_FAKE_ACP_NO_STEERING").is_none()}},
            }}))?,
            Some("session/new") => {
                if env::var_os("FAKE_AGENT_LOGGED_OUT").is_some() {
                    send(
                        json!({"id": id, "error": {"code": -32000, "message": "Authentication required"}}),
                    )?;
                    continue;
                }
                cwd = text("cwd");
                (server, mcp_names) = open(&params);
                let nanos = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |elapsed| elapsed.subsec_nanos());
                let session = format!("ses-{}-{nanos}", std::process::id());
                let _ = fs::write(sessions_dir().join(&session), "0");
                send(json!({"id": id, "result": {
                    "sessionId": session.clone(),
                    "configOptions": config_options("falso/uno"),
                }}))?;
                update(
                    &session,
                    json!({"sessionUpdate": "available_commands_update", "availableCommands": [
                        {"name": "compact", "description": "Compacta el historial", "input": {"hint": "[instrucciones]"}},
                        {"name": "review", "description": "Revisa los cambios"},
                        {"name": "init", "description": "Inicializa el proyecto"},
                    ]}),
                )?;
            }
            Some("session/load") => {
                cwd = text("cwd");
                (server, mcp_names) = open(&params);
                let session = text("sessionId");
                if sessions_dir().join(&session).is_file() {
                    chunk(&session, "historial que no es de este turno")?;
                    send(json!({"id": id, "result": null}))?;
                } else {
                    send(
                        json!({"id": id, "error": {"code": -32602, "message": "Session not found"}}),
                    )?;
                }
            }
            Some("session/set_config_option") => {
                let value = text("value");
                match text("configId").as_str() {
                    "mode" => {
                        mode = Some(value);
                        send(json!({"id": id, "result": {}}))?;
                    }
                    // Como OpenCode: el esfuerzo que admite el modelo cambia con el modelo.
                    "model" => {
                        send(json!({"id": id, "result": {
                            "configOptions": config_options(&value),
                        }}))?;
                    }
                    "effort" => {
                        effort = Some(value);
                        send(json!({"id": id, "result": {}}))?;
                    }
                    _ => send(json!({"id": id, "result": {}}))?,
                }
            }
            Some("session/prompt") => {
                let session = text("sessionId");
                let prompt = crate::adjuntos::prompt(
                    params
                        .get("prompt")
                        .and_then(Value::as_array)
                        .map_or(&[][..], Vec::as_slice),
                );
                if let Some(code) = prompt_turn(
                    &session,
                    &prompt,
                    &cwd,
                    &config,
                    mode.as_deref(),
                    effort.as_deref(),
                    server.as_ref(),
                    &mcp_names,
                    &id,
                    delta_ms,
                    &rx,
                )? {
                    return Ok(code);
                }
            }
            _ => {}
        }
    }
}
