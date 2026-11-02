//! `fake-agent` hablando como `agy -p=`: lee una línea NDJSON, escribe eventos y termina.
//!
//! El prompt elige el guion, por la primera palabra que contenga:
//!
//! | Palabra | Qué hace | Sale con |
//! |---|---|---|
//! | `edit <archivo>` | escribe el archivo sin preguntar, como Agy | 0 |
//! | `slow` | un trozo de texto cada 200 ms durante un minuto | 0 |
//! | `auth-error` | `result` con estado `ERROR` | 0 |
//! | `crash` | un trozo de texto y sale sin `result` | 3 |
//! | `args` | repite su argv y su `USERPROFILE` | 0 |
//! | (ninguna) | «Turno N» y el prompt, en trozos | 0 |
//!
//! Orquesta y trabaja como dice [`crate::orquesta`], con el servidor de `mcp_config.json` en su perfil, que
//! hereda su entorno, como Agy.

use std::env;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

/// ¿Pide este argv el dialecto de Agy?
pub fn wanted(args: &[String]) -> bool {
    args.first().is_some_and(|arg| arg == "-p=")
}

fn send(value: &Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, value).map_err(io::Error::from)?;
    out.write_all(b"\n")?;
    out.flush()
}

fn step(session: &str, index: u64, state: &str, kind: &str, extra: &Value) -> io::Result<()> {
    let mut update = json!({
        "conversation_id": session, "step_index": index, "state": state, "step_type": kind,
    });
    if let (Some(update), Some(extra)) = (update.as_object_mut(), extra.as_object()) {
        update.extend(extra.clone());
    }
    send(&json!({"event": "step_update", "step_update": update}))
}

fn text(session: &str, index: u64, answer: &str, delta_ms: u64) -> io::Result<()> {
    let chars: Vec<char> = answer.chars().collect();
    for piece in chars.chunks(6) {
        step(
            session,
            index,
            "ACTIVE",
            "agent_response",
            &json!({"text_delta": piece.iter().collect::<String>()}),
        )?;
        thread::sleep(Duration::from_millis(delta_ms));
    }
    step(
        session,
        index,
        "DONE",
        "agent_response",
        &json!({"usage": {"input_tokens": 12, "output_tokens": 5}}),
    )
}

fn result(session: &str, status: &str, error: Option<&str>) -> io::Result<()> {
    send(&json!({"event": "result", "result": {
        "conversation_id": session, "status": status, "response": "", "error": error,
    }}))
}

fn next_turn(session: &str) -> u32 {
    let dir: PathBuf = env::temp_dir().join("af-fake-agy");
    let _ = fs::create_dir_all(&dir);
    let path = dir.join(session);
    let turn = fs::read_to_string(&path)
        .ok()
        .and_then(|text| text.trim().parse::<u32>().ok())
        .unwrap_or(0)
        + 1;
    let _ = fs::write(&path, turn.to_string());
    turn
}

/// Atiende un turno.
///
/// # Errors
///
/// Si no se puede leer o escribir.
pub fn run(args: &[String]) -> io::Result<u8> {
    let delta_ms = env::var("FAKE_AGENT_DELTA_MS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(33);
    let mut line = String::new();
    io::stdin().lock().read_line(&mut line)?;
    let value: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
    let prompt = value
        .pointer("/message/content")
        .and_then(Value::as_str)
        .unwrap_or("");
    let body = prompt
        .rsplit_once("</agentforge-contexto>")
        .map_or(prompt, |(_, rest)| rest)
        .trim();
    let server = env::var("USERPROFILE").ok().and_then(|home| {
        let path = PathBuf::from(home).join(r".gemini\config\mcp_config.json");
        crate::mcp_client::server_in(&path.to_string_lossy()).ok()
    });
    let session = args
        .windows(2)
        .find(|pair| pair[0] == "--conversation")
        .map_or_else(
            || {
                let nanos = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |elapsed| elapsed.subsec_nanos());
                format!("conv-{}-{nanos}", std::process::id())
            },
            |pair| pair[1].clone(),
        );
    send(&json!({"event": "init", "conversation_id": session, "init": {"tools": []}}))?;
    step(&session, 0, "DONE", "user_input", &json!({}))?;
    let body = match crate::orquesta::handle(server.as_ref(), body)? {
        crate::orquesta::Next::Reply(reply) => {
            text(&session, 1, &reply, 0)?;
            result(&session, "SUCCESS", None)?;
            return Ok(0);
        }
        crate::orquesta::Next::Go(body) => body,
    };
    let words: Vec<&str> = body.split_whitespace().collect();
    let position = |word: &str| words.iter().position(|candidate| *candidate == word);
    if let Some(index) = position("edit") {
        let file = words.get(index + 1).unwrap_or(&"a.txt");
        let path = env::current_dir()?.join(file);
        let info = json!({
            "tool_name": "write_to_file",
            "tool_info": {"name": "write_to_file", "parameters": {"TargetFile": path.to_string_lossy()}},
        });
        step(&session, 1, "ACTIVE", "tool", &info)?;
        fs::write(&path, "x")?;
        step(&session, 1, "DONE", "tool", &info)?;
        text(&session, 2, "Hecho.", delta_ms)?;
        result(&session, "SUCCESS", None)?;
    } else if position("slow").is_some() {
        for piece in 0..300 {
            step(
                &session,
                1,
                "ACTIVE",
                "agent_response",
                &json!({"text_delta": format!("trozo {piece} ")}),
            )?;
            thread::sleep(Duration::from_millis(200));
        }
        result(&session, "SUCCESS", None)?;
    } else if position("auth-error").is_some() {
        result(&session, "ERROR", Some("401 Unauthenticated"))?;
    } else if position("crash").is_some() {
        step(
            &session,
            1,
            "ACTIVE",
            "agent_response",
            &json!({"text_delta": "a medias"}),
        )?;
        return Ok(3);
    } else if position("args").is_some() {
        let description = json!({
            "args": args,
            "profile": env::var("USERPROFILE").ok(),
            "prompt": prompt,
        });
        text(&session, 1, &description.to_string(), 0)?;
        result(&session, "SUCCESS", None)?;
    } else {
        let turn = next_turn(&session);
        text(&session, 1, &format!("Turno {turn}: {body}"), delta_ms)?;
        result(&session, "SUCCESS", None)?;
    }
    Ok(0)
}
