//! `fake-agent` hablando como `codex app-server`: JSON-RPC por stdio, sin salir hasta que se cierre stdin.
//!
//! El prompt elige el guion, por la primera palabra que contenga:
//!
//! | Palabra | Qué hace |
//! |---|---|
//! | `edit <archivo>...` | un `fileChange` que pide permiso, y escribe el archivo si se acepta |
//! | `edit-free <archivo>` | escribe sin preguntar, como `on-request` en Windows |
//! | `bash <comando>` | un `commandExecution` que pide permiso, sin ejecutarlo |
//! | `slow` | un trozo de texto cada 200 ms durante un minuto; un `turn/steer` a mitad se incluye como ` [steer: <texto>]` antes de cerrar (`PP-10`) |
//! | `auth-error` | un turno `failed` con el 401 real |
//! | `crash` | sale sin `turn/completed` |
//! | `args` | repite el `thread/start` o `thread/resume`, con el `effort` de `turn/start` como `turnEffort` y el `input` de `turn/start` como `turnInput` (con las entradas `skill` de `PP-06`) |
//! | `mcp` | «MCP: » y los nombres de `config.mcp_servers`, en orden (OC-42) |
//!
//! Las operaciones estructuradas de `PP-06` no eligen guion por el prompt: `thread/compact/start`
//! emite `thread/compacted` y cierra, `review/start` responde «Revisión simulada: 0 fallos» y
//! cierra, y `thread/revert` emite `thread/reverted`.
//! | (ninguna) | «Turno N» y el prompt, en trozos |
//!
//! Orquesta y trabaja como dice [`crate::orquesta`], con el servidor de `config.mcp_servers`.

use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::BufReader;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

/// ¿Pide este argv el dialecto de Codex?
pub fn wanted(args: &[String]) -> bool {
    // Los `-c` extra van antes del subcomando (`PP-12`): manda encontrar `app-server`, no ser el primero.
    args.iter().any(|arg| arg == "app-server")
}

/// Las líneas de stdin en un hilo: un turno `slow` puede recibir un *steer* a mitad (`PP-10`).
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

/// El texto de un `turn/steer` si la línea lo es; su `id` viaja aparte para responderle.
fn steer_of(line: &str) -> Option<(Value, String)> {
    let value: Value = serde_json::from_str(line).ok()?;
    if value.get("method").and_then(Value::as_str) != Some("turn/steer") {
        return None;
    }
    let text = crate::adjuntos::prompt(
        value
            .pointer("/params/input")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice),
    );
    Some((
        value.get("id").cloned().unwrap_or(Value::Null),
        text.trim().to_owned(),
    ))
}

/// Los *steer* que hayan llegado ya: cada uno se responde y su texto se junta en orden.
fn drain_steers(rx: &mpsc::Receiver<String>) -> io::Result<Vec<String>> {
    let mut seen = Vec::new();
    while let Ok(line) = rx.try_recv() {
        if let Some((id, text)) = steer_of(&line) {
            send(&json!({"id": id, "result": {}}))?;
            if !text.is_empty() {
                seen.push(text);
            }
        }
    }
    Ok(seen)
}

fn send(value: &Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, value).map_err(io::Error::from)?;
    out.write_all(b"\n")?;
    out.flush()
}

fn notify(method: &str, params: Value) -> io::Result<()> {
    send(&json!({"method": method, "params": params}))
}

fn next_turn(thread: &str) -> u32 {
    let dir: PathBuf = env::temp_dir().join("af-fake-codex");
    let _ = fs::create_dir_all(&dir);
    let path = dir.join(thread);
    let turn = fs::read_to_string(&path)
        .ok()
        .and_then(|text| text.trim().parse::<u32>().ok())
        .unwrap_or(0)
        + 1;
    let _ = fs::write(&path, turn.to_string());
    turn
}

fn message(item: &str, text: &str, delta_ms: u64) -> io::Result<()> {
    let chars: Vec<char> = text.chars().collect();
    for chunk in chars.chunks(6) {
        notify(
            "item/agentMessage/delta",
            json!({"itemId": item, "delta": chunk.iter().collect::<String>()}),
        )?;
        thread::sleep(Duration::from_millis(delta_ms));
    }
    notify(
        "item/completed",
        json!({"item": {"type": "agentMessage", "id": item, "text": text}}),
    )
}

fn completed(status: &str, error: Value) -> io::Result<()> {
    notify(
        "turn/completed",
        json!({"turn": {"id": "turno", "status": status, "error": error}}),
    )
}

/// Lee hasta recibir la respuesta a la petición `id`, y devuelve su decisión.
fn wait_decision(id: u64, rx: &mpsc::Receiver<String>) -> io::Result<String> {
    while let Ok(line) = rx.recv() {
        let value: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
        if value.get("id").and_then(Value::as_u64) == Some(id) && value.get("method").is_none() {
            let decision = value.pointer("/result/decision").and_then(Value::as_str);
            return Ok(decision.unwrap_or("").to_owned());
        }
    }
    Ok("eof".to_owned())
}

fn edit(
    files: &[&str],
    cwd: &str,
    ask: bool,
    policy: &str,
    rx: &mpsc::Receiver<String>,
) -> io::Result<()> {
    let changes: Vec<Value> = files
        .iter()
        .map(|file| {
            json!({
                "path": PathBuf::from(cwd).join(file).to_string_lossy(),
                "kind": {"type": "add"}, "diff": "x\n",
            })
        })
        .collect();
    let item =
        json!({"type": "fileChange", "id": "cambio", "changes": changes, "status": "inProgress"});
    notify("item/started", json!({"item": item}))?;
    let denied_by_sandbox = policy == "read-only";
    let accepted = if denied_by_sandbox {
        false
    } else if ask {
        send(&json!({
            "id": 900, "method": "item/fileChange/requestApproval",
            "params": {"itemId": "cambio", "reason": null, "grantRoot": null},
        }))?;
        wait_decision(900, rx)? == "accept"
    } else {
        true
    };
    if accepted {
        for file in files {
            let _ = fs::write(PathBuf::from(cwd).join(file), "x\n");
        }
    }
    notify(
        "item/completed",
        json!({"item": {
            "type": "fileChange", "id": "cambio", "changes": changes,
            "status": if accepted { "completed" } else { "declined" },
        }}),
    )?;
    message(
        "msg",
        if accepted {
            "Hecho."
        } else {
            "No pude escribir."
        },
        1,
    )?;
    completed("completed", Value::Null)
}

fn bash(command: &str, rx: &mpsc::Receiver<String>) -> io::Result<()> {
    let wrapped = format!("powershell.exe -Command '{command}'");
    let actions = json!([{"type": "unknown", "command": command}]);
    notify(
        "item/started",
        json!({"item": {
            "type": "commandExecution", "id": "orden", "command": wrapped,
            "commandActions": actions, "status": "inProgress",
        }}),
    )?;
    send(&json!({
        "id": 901, "method": "item/commandExecution/requestApproval",
        "params": {
            "itemId": "orden", "command": wrapped, "commandActions": actions,
            "availableDecisions": ["accept", "decline", "cancel"],
        },
    }))?;
    let accepted = wait_decision(901, rx)? == "accept";
    if accepted {
        notify(
            "item/commandExecution/outputDelta",
            json!({"itemId": "orden", "delta": "salida\n"}),
        )?;
    }
    notify(
        "item/completed",
        json!({"item": {
            "type": "commandExecution", "id": "orden", "command": wrapped,
            "commandActions": actions, "aggregatedOutput": "salida\n",
            "exitCode": if accepted { 0 } else { 1 },
            "status": if accepted { "completed" } else { "declined" },
        }}),
    )?;
    message("msg", "Hecho.", 1)?;
    completed("completed", Value::Null)
}

/// Lo que escribió el usuario, sin el bloque de contexto del motor.
fn user_text(prompt: &str) -> &str {
    prompt
        .rsplit_once("</agentforge-contexto>")
        .map_or(prompt, |(_, rest)| rest)
        .trim()
}

fn run_turn(
    prompt: &str,
    thread: &str,
    open: &Value,
    turn: &Value,
    delta_ms: u64,
    rx: &mpsc::Receiver<String>,
) -> io::Result<u8> {
    let server = open.pointer("/config/mcp_servers/agentforge");
    let text = match crate::orquesta::handle(server, user_text(prompt))? {
        crate::orquesta::Next::Reply(reply) => {
            notify("turn/started", json!({"turn": {"id": "turno"}}))?;
            message("msg", &reply, 1)?;
            completed("completed", Value::Null)?;
            return Ok(0);
        }
        crate::orquesta::Next::Go(text) => text,
    };
    let words: Vec<&str> = text.split_whitespace().collect();
    let cwd = open.get("cwd").and_then(Value::as_str).unwrap_or(".");
    let policy = open
        .get("approvalPolicy")
        .and_then(Value::as_str)
        .unwrap_or("");
    let sandbox = open.get("sandbox").and_then(Value::as_str).unwrap_or("");
    notify("turn/started", json!({"turn": {"id": "turno"}}))?;
    let position = |word: &str| words.iter().position(|candidate| *candidate == word);
    if let Some(index) = position("edit-free") {
        edit(&words[index + 1..], cwd, false, sandbox, rx)?;
    } else if let Some(index) = position("edit") {
        edit(&words[index + 1..], cwd, policy == "untrusted", sandbox, rx)?;
    } else if let Some(index) = position("bash") {
        bash(&words[index + 1..].join(" "), rx)?;
    } else if position("slow").is_some() || position("demora").is_some() {
        let mut seen: Vec<String> = Vec::new();
        let steps = if position("demora").is_some() {
            15
        } else {
            300
        };
        for step in 0..steps {
            seen.extend(drain_steers(rx)?);
            notify(
                "item/agentMessage/delta",
                json!({"itemId": "msg", "delta": format!("trozo {step} ")}),
            )?;
            thread::sleep(Duration::from_millis(200));
        }
        seen.extend(drain_steers(rx)?);
        let suffix: String = seen
            .iter()
            .map(|text| format!(" [steer: {text}]"))
            .collect();
        if !suffix.is_empty() {
            notify(
                "item/agentMessage/delta",
                json!({"itemId": "msg", "delta": suffix}),
            )?;
        }
        completed("completed", Value::Null)?;
    } else if position("auth-error").is_some() {
        notify(
            "error",
            json!({"error": {"message": "401 Unauthorized"}, "willRetry": false}),
        )?;
        completed("failed", json!({"message": "401 Unauthorized"}))?;
    } else if position("crash").is_some() {
        notify(
            "item/agentMessage/delta",
            json!({"itemId": "msg", "delta": "a medias"}),
        )?;
        return Ok(3);
    } else if position("args").is_some() {
        let mut args = open.clone();
        if let Some(fields) = args.as_object_mut() {
            for key in ["approvalsReviewer", "collaborationMode"] {
                if let Some(value) = turn.get(key) {
                    fields.insert(key.to_owned(), value.clone());
                }
            }
            if let Some(input) = turn.get("input") {
                fields.insert("turnInput".to_owned(), input.clone());
            }
        }
        message("msg", &args.to_string(), 1)?;
        completed("completed", Value::Null)?;
    } else if position("mcp").is_some() {
        let names = open
            .pointer("/config/mcp_servers")
            .and_then(Value::as_object)
            .map(|servers| servers.keys().cloned().collect::<Vec<_>>())
            .unwrap_or_default();
        message("msg", &crate::mcp_client::names_reply(names), 1)?;
        completed("completed", Value::Null)?;
    } else {
        let turn = next_turn(thread);
        message("msg", &format!("Turno {turn}: {text}"), delta_ms)?;
        notify(
            "thread/tokenUsage/updated",
            json!({"tokenUsage": {"last": {"inputTokens": 12, "outputTokens": 5}}}),
        )?;
        notify(
            "account/rateLimits/updated",
            json!({"rateLimits": {
                "primary": {"usedPercent": 40, "windowDurationMins": 300, "resetsAt": 2_000_000_000},
                "secondary": null, "rateLimitReachedType": null,
            }}),
        )?;
        completed("completed", Value::Null)?;
    }
    Ok(0)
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
    let mut opened = HashMap::new();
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
        match value.get("method").and_then(Value::as_str) {
            Some("initialize") => send(&json!({"id": id, "result": {"userAgent": "fake"}}))?,
            Some("model/list") => send(&json!({"id": id, "result": {"data": [
                {"id": "otro-falso", "displayName": "Otro falso"},
                {"id": "modelo-falso", "displayName": "Modelo falso", "isDefault": true,
                 "supportedReasoningEfforts": [
                    {"reasoningEffort": "low", "description": "Rápido"},
                    {"reasoningEffort": "medium", "description": "Normal"},
                    {"reasoningEffort": "high", "description": "Profundo"},
                 ], "defaultReasoningEffort": "medium"},
                {"id": "oculto", "displayName": "Oculto", "hidden": true},
            ]}}))?,
            Some("skills/list") => {
                let mut skills = vec![json!({
                    "name": "accesibilidad",
                    "description": "Audita la accesibilidad",
                    "path": "C:\\fake\\.agents\\skills\\accesibilidad\\SKILL.md",
                    "scope": "user",
                    "enabled": true,
                })];
                if let Some(cwd) = params.pointer("/cwds/0").and_then(Value::as_str) {
                    let base = PathBuf::from(cwd).join(".agents").join("skills");
                    if let Ok(entries) = fs::read_dir(&base) {
                        for entry in entries.flatten() {
                            let skill_md = entry.path().join("SKILL.md");
                            if skill_md.is_file() {
                                skills.push(json!({
                                    "name": entry.file_name().to_string_lossy().into_owned(),
                                    "description": "Skill del proyecto",
                                    "path": skill_md.to_string_lossy().into_owned(),
                                    "scope": "project",
                                    "enabled": true,
                                }));
                            }
                        }
                    }
                }
                send(&json!({"id": id, "result": {"data": skills}}))?;
            }
            Some("permissionProfile/list") => {
                let mut profiles = vec![
                    json!({"id": ":read-only", "allowed": true}),
                    json!({"id": ":workspace", "allowed": true}),
                    json!({"id": ":danger-full-access", "allowed": true}),
                ];
                if env::var("AF_FAKE_CODEX_CUSTOM_PROFILE").as_deref() == Ok("1") {
                    profiles.push(json!({
                        "id": "equipo-custom",
                        "description": "Permisos del equipo.",
                        "allowed": true,
                    }));
                }
                send(&json!({"id": id, "result": {"data": profiles, "nextCursor": null}}))?;
            }
            Some("account/read") => {
                let account = if env::var_os("FAKE_AGENT_LOGGED_OUT").is_some() {
                    Value::Null
                } else {
                    json!({"type": "chatgpt", "planType": "free"})
                };
                send(
                    &json!({"id": id, "result": {"account": account, "requiresOpenaiAuth": true}}),
                )?;
            }
            Some("account/rateLimits/read") => send(&json!({"id": id, "result": {"rateLimits": {
                "primary": {"usedPercent": 25, "windowDurationMins": 300, "resetsAt": 2_000_000_000},
                "secondary": null, "rateLimitReachedType": null,
            }}}))?,
            Some("thread/start") => {
                let nanos = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |elapsed| elapsed.subsec_nanos());
                let thread = format!("hilo-{}-{nanos}", std::process::id());
                let dir = env::temp_dir().join("af-fake-codex");
                let _ = fs::create_dir_all(&dir);
                let _ = fs::write(dir.join(&thread), "0");
                opened.insert(thread.clone(), params);
                send(&json!({"id": id, "result": {"thread": {"id": thread}}}))?;
            }
            Some("thread/resume") => {
                let thread = params.get("threadId").and_then(Value::as_str).unwrap_or("");
                let known = env::temp_dir().join("af-fake-codex").join(thread).is_file();
                if known {
                    let thread = thread.to_owned();
                    opened.insert(thread.clone(), params);
                    send(&json!({"id": id, "result": {"thread": {"id": thread}}}))?;
                } else {
                    send(
                        &json!({"id": id, "error": {"code": -32600, "message": "no rollout found"}}),
                    )?;
                }
            }
            Some("thread/compact/start") => {
                let thread = params
                    .get("threadId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                send(&json!({"id": id, "result": {"threadId": thread.clone()}}))?;
                notify("thread/compacted", json!({"threadId": thread}))?;
                completed("completed", Value::Null)?;
            }
            Some("review/start") => {
                send(&json!({"id": id, "result": {}}))?;
                message("msg", "Revisión simulada: 0 fallos", 1)?;
                completed("completed", Value::Null)?;
            }
            Some("thread/revert") => {
                let thread = params
                    .get("threadId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                send(&json!({"id": id, "result": {"threadId": thread.clone()}}))?;
                notify("thread/reverted", json!({"threadId": thread}))?;
            }
            Some("turn/start") => {
                let thread = params
                    .get("threadId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                let prompt = crate::adjuntos::prompt(
                    params
                        .get("input")
                        .and_then(Value::as_array)
                        .map_or(&[][..], Vec::as_slice),
                );
                send(
                    &json!({"id": id, "result": {"turn": {"id": "turno", "status": "inProgress"}}}),
                )?;
                let mut open = opened.get(&thread).cloned().unwrap_or(Value::Null);
                if let (Some(effort), Some(fields)) = (params.get("effort"), open.as_object_mut()) {
                    fields.insert("turnEffort".to_owned(), effort.clone());
                }
                let code = run_turn(&prompt, &thread, &open, &params, delta_ms, &rx)?;
                if code != 0 {
                    return Ok(code);
                }
            }
            _ => {}
        }
    }
}
