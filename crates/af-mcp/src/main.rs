//! `af-mcp`: servidor MCP por stdio con una sola herramienta, `approve`.
//!
//! ```text
//! af-mcp --pipe <nombre>
//! ```
//!
//! El token del turno llega en `AF_BRIDGE_TOKEN`. Cada llamada abre el pipe del núcleo y espera su
//! decisión sin plazo, porque una tarjeta puede esperar lo que haga falta. Si el núcleo no está o la
//! petición no es válida, deniega: nunca se concede por un fallo.

use std::env;
use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, BufReader, Write};
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use af_core::ipc::{
    ClientMessage, Command, CommandResult, ServerMessage, decode_line, encode_line,
};
use serde_json::{Value, json};

/// Tamaño máximo de una petición, con la entrada de la herramienta.
const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_NAME_BYTES: usize = 128;
const PROTOCOL: &str = "2024-11-05";
const TOOL: &str = "approve";
/// Todas las instancias del pipe están ocupadas. Pasa al llegar varias peticiones a la vez.
const ERROR_PIPE_BUSY: i32 = 231;
const BUSY_PATIENCE: Duration = Duration::from_secs(10);
const BUSY_PAUSE: Duration = Duration::from_millis(5);

const DENY_INVALID: &str = "AgentForge rechazó una petición de permiso no válida.";
const DENY_UNREACHABLE: &str = "AgentForge no pudo consultar la decisión: se deniega.";

/// La petición, ya validada.
#[derive(Debug, PartialEq, Eq)]
struct Approval {
    tool_name: String,
    input: Value,
    tool_use_id: Option<String>,
}

/// Valida la entrada de `approve`. La herramienta nunca se aprueba a sí misma.
fn parse_approval(arguments: &Value) -> Option<Approval> {
    if serde_json::to_vec(arguments).ok()?.len() > MAX_REQUEST_BYTES {
        return None;
    }
    let tool_name = arguments.get("tool_name")?.as_str()?;
    let input = arguments.get("input")?;
    if tool_name.is_empty()
        || tool_name.len() > MAX_NAME_BYTES
        || tool_name.ends_with("__approve")
        || !input.is_object()
    {
        return None;
    }
    let tool_use_id = match arguments.get("tool_use_id") {
        None | Some(Value::Null) => None,
        Some(Value::String(id)) if !id.is_empty() && id.len() <= MAX_NAME_BYTES => Some(id.clone()),
        Some(_) => return None,
    };
    Some(Approval {
        tool_name: tool_name.to_owned(),
        input: input.clone(),
        tool_use_id,
    })
}

/// Abre el pipe. El núcleo atiende una conexión cada vez: si está ocupado, se reintenta, porque denegar
/// aquí rechazaría sin motivo una de varias herramientas pedidas a la vez.
fn open_pipe(pipe: &str) -> Option<File> {
    let end = Instant::now() + BUSY_PATIENCE;
    loop {
        match OpenOptions::new().read(true).write(true).open(pipe) {
            Ok(file) => return Some(file),
            Err(error) if error.raw_os_error() == Some(ERROR_PIPE_BUSY) && Instant::now() < end => {
                thread::sleep(BUSY_PAUSE);
            }
            Err(_) => return None,
        }
    }
}

/// Pregunta al núcleo. `None` si no se puede obtener una respuesta.
fn ask_core(pipe: &str, token: &str, approval: &Approval) -> Option<(bool, Option<String>)> {
    let mut connection = open_pipe(pipe)?;
    let line = encode_line(&ClientMessage {
        id: 1,
        command: Command::Approve {
            token: token.to_owned(),
            tool_name: approval.tool_name.clone(),
            input: approval.input.to_string(),
            tool_use_id: approval.tool_use_id.clone(),
        },
    })
    .ok()?;
    connection.write_all(&line).ok()?;
    connection.flush().ok()?;
    let mut answer = Vec::new();
    BufReader::new(connection)
        .read_until(b'\n', &mut answer)
        .ok()?;
    match decode_line::<ServerMessage>(&answer).ok()? {
        ServerMessage::Response {
            result: CommandResult::ApprovalAnswer { allow, message },
            ..
        } => Some((allow, message)),
        _ => None,
    }
}

/// El texto que espera la CLI en el primer bloque del resultado.
fn permission_result(arguments: &Value, pipe: &str, token: &str) -> Value {
    let Some(approval) = parse_approval(arguments) else {
        return json!({"behavior": "deny", "message": DENY_INVALID});
    };
    match ask_core(pipe, token, &approval) {
        Some((true, _)) => json!({"behavior": "allow", "updatedInput": approval.input}),
        Some((false, message)) => json!({
            "behavior": "deny",
            "message": message.unwrap_or_else(|| "El usuario lo rechazó.".to_owned()),
        }),
        None => json!({"behavior": "deny", "message": DENY_UNREACHABLE}),
    }
}

fn tool_definition() -> Value {
    json!({
        "name": TOOL,
        "description": "Pide permiso al usuario de AgentForge para una herramienta.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "tool_name": {"type": "string"},
                "input": {"type": "object"},
                "tool_use_id": {"type": "string"},
            },
            "required": ["tool_name", "input"],
        },
        // Sin estos campos, Claude 2.1.293 y posteriores ocultan la herramienta (medido en V1).
        "ttlMs": 0,
        "cacheScope": "private",
    })
}

fn reply(out: &Mutex<io::Stdout>, id: &Value, result: Value) {
    let message = json!({"jsonrpc": "2.0", "id": id, "result": result});
    if let Ok(mut out) = out.lock() {
        // Si la CLI cerró, ya no hay a quién responder.
        let _ = writeln!(out, "{message}");
        let _ = out.flush();
    }
}

fn reply_error(out: &Mutex<io::Stdout>, id: &Value, code: i64, message: &str) {
    let answer = json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}});
    if let Ok(mut out) = out.lock() {
        let _ = writeln!(out, "{answer}");
        let _ = out.flush();
    }
}

fn run(pipe: &str, token: &str) {
    let out = Arc::new(Mutex::new(io::stdout()));
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { return };
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        // Sin `id` es una notificación: no se responde.
        let Some(id) = message.get("id").cloned() else {
            continue;
        };
        match message.get("method").and_then(Value::as_str) {
            Some("initialize") => reply(
                &out,
                &id,
                json!({
                    "protocolVersion": message
                        .pointer("/params/protocolVersion")
                        .cloned()
                        .unwrap_or_else(|| json!(PROTOCOL)),
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "agentforge", "version": env!("CARGO_PKG_VERSION")},
                }),
            ),
            Some("ping") => reply(&out, &id, json!({})),
            Some("tools/list") => reply(&out, &id, json!({"tools": [tool_definition()]})),
            Some("tools/call")
                if message.pointer("/params/name").and_then(Value::as_str) == Some(TOOL) =>
            {
                // En su propio hilo: una tarjeta no debe bloquear las demás peticiones.
                let out = Arc::clone(&out);
                let arguments = message
                    .pointer("/params/arguments")
                    .cloned()
                    .unwrap_or(Value::Null);
                let (pipe, token) = (pipe.to_owned(), token.to_owned());
                thread::spawn(move || {
                    let result = permission_result(&arguments, &pipe, &token);
                    reply(
                        &out,
                        &id,
                        json!({"content": [{"type": "text", "text": result.to_string()}]}),
                    );
                });
            }
            Some("tools/call") => reply_error(&out, &id, -32602, "herramienta desconocida"),
            _ => reply_error(&out, &id, -32601, "método desconocido"),
        }
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let pipe = args
        .windows(2)
        .find(|pair| pair[0] == "--pipe")
        .map(|pair| pair[1].clone());
    let Some(pipe) = pipe else {
        eprintln!("af-mcp: falta --pipe");
        return ExitCode::from(2);
    };
    let Ok(token) = env::var("AF_BRIDGE_TOKEN") else {
        eprintln!("af-mcp: falta AF_BRIDGE_TOKEN");
        return ExitCode::from(2);
    };
    run(&pipe, &token);
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_valid_request_is_accepted() {
        let approval = parse_approval(&json!({
            "tool_name": "Write", "input": {"file_path": "a"}, "tool_use_id": "t1"
        }))
        .unwrap();
        assert_eq!(approval.tool_name, "Write");
        assert_eq!(approval.tool_use_id.as_deref(), Some("t1"));
    }

    #[test]
    fn a_malformed_request_or_recursion_is_rejected() {
        for bad in [
            json!(null),
            json!({"tool_name": "Write"}),
            json!({"tool_name": "", "input": {}}),
            json!({"tool_name": 1, "input": {}}),
            json!({"tool_name": "Write", "input": "x"}),
            json!({"tool_name": "Write", "input": {}, "tool_use_id": 1}),
            json!({"tool_name": "mcp__agentforge__approve", "input": {}}),
            json!({"tool_name": "x".repeat(MAX_NAME_BYTES + 1), "input": {}}),
            json!({"tool_name": "Write", "input": {"c": "x".repeat(MAX_REQUEST_BYTES)}}),
        ] {
            assert_eq!(parse_approval(&bad), None, "{bad}");
        }
    }

    #[test]
    fn without_a_core_it_denies() {
        let result = permission_result(
            &json!({"tool_name": "Write", "input": {}}),
            r"\\.\pipe\af-no-existe-este-pipe",
            "t",
        );
        assert_eq!(result["behavior"], "deny");
        assert_eq!(result["message"], DENY_UNREACHABLE);
    }

    #[test]
    fn the_tool_declares_what_claude_requires() {
        let tool = tool_definition();
        assert_eq!(tool["ttlMs"], 0);
        assert_eq!(tool["cacheScope"], "private");
    }
}
