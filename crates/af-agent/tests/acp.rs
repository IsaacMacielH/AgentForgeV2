//! `af-agent` de verdad, hablando ACP, contra un servidor local que imita la API de Openference.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

const KEY: &str = "sk-prueba-buena";
const PATIENCE: Duration = Duration::from_secs(30);

/// Lo que recibió el servidor: ruta, cabecera de autorización y cuerpo.
#[derive(Debug, Clone)]
struct Seen {
    path: String,
    auth: String,
    body: Value,
}

/// Un servidor que imita la API: `/v1/models` y `/v1/chat/completions` con respuestas en cola.
struct Server {
    port: u16,
    seen: Arc<Mutex<Vec<Seen>>>,
}

fn models() -> Value {
    json!({"data": [
        {"id": "GLM-5.2", "context_length": 262_144, "reasoning": {"supported": true, "supported_efforts": ["high", "low"]}},
        {"id": "Kimi K3", "context_length": 1_048_576, "reasoning": {"supported": true, "supported_efforts": ["max", "high", "low"]}},
        {"id": "GPT Image 2.6 Flare", "context_length": 4096},
    ]})
}

/// Un stream SSE con estos trozos.
fn sse(chunks: &[Value]) -> String {
    let mut body = String::new();
    for chunk in chunks {
        body.push_str(&format!("data: {chunk}\n\n"));
    }
    body.push_str("data: [DONE]\n\n");
    body
}

fn text_reply(text: &str) -> String {
    sse(&[
        json!({"choices": [{"index": 0, "delta": {"role": "assistant", "content": text}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 20, "completion_tokens": 5}}),
    ])
}

fn tool_reply(name: &str, arguments: &Value) -> String {
    let arguments = arguments.to_string();
    let (first, second) = arguments.split_at(arguments.len() / 2);
    sse(&[
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "id": "call_1", "type": "function", "function": {"name": name, "arguments": first}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "function": {"arguments": second}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 3}}),
    ])
}

fn read_request(stream: &mut TcpStream) -> Option<(String, String, String)> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    let path = first.split_whitespace().nth(1)?.to_owned();
    let mut length = 0;
    let mut auth = String::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        match name.to_ascii_lowercase().as_str() {
            "content-length" => length = value.trim().parse().unwrap_or(0),
            "authorization" => value.trim().clone_into(&mut auth),
            _ => {}
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some((path, auth, String::from_utf8_lossy(&body).into_owned()))
}

impl Server {
    fn start(replies: Vec<String>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("puerto");
        let port = listener.local_addr().expect("dirección").port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&seen);
        let replies = Arc::new(Mutex::new(VecDeque::from(replies)));
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let Some((path, auth, body)) = read_request(&mut stream) else {
                    continue;
                };
                log.lock().expect("registro").push(Seen {
                    path: path.clone(),
                    auth: auth.clone(),
                    body: serde_json::from_str(&body).unwrap_or(Value::Null),
                });
                let response = if auth != format!("Bearer {KEY}") {
                    let body =
                        r#"{"error":{"message":"Invalid API key","type":"authentication_error"}}"#;
                    format!(
                        "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                } else if path.ends_with("/models") {
                    let body = models().to_string();
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                } else {
                    let body = replies
                        .lock()
                        .expect("respuestas")
                        .pop_front()
                        .unwrap_or_else(|| text_reply("(sin guion)"));
                    // Una respuesta sin streaming es un JSON; las demás, un stream SSE.
                    if body.starts_with('{') {
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                    } else {
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n{body}"
                        )
                    }
                };
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
        });
        Self { port, seen }
    }

    fn chats(&self) -> Vec<Seen> {
        self.seen
            .lock()
            .expect("registro")
            .iter()
            .filter(|seen| seen.path.ends_with("/chat/completions"))
            .cloned()
            .collect()
    }
}

/// El agente, hablando ACP.
struct Agent {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<Value>,
    next_id: u64,
    /// Lo que llegó y no era lo que se esperaba en ese momento.
    seen: Vec<Value>,
}

impl Agent {
    fn start(server: &Server, key: Option<&str>, state: &Path, permission: &Value) -> Self {
        let mut command = Command::new(env!("CARGO_BIN_EXE_af-agent"));
        command
            .env_remove("AF_AGENT_KEY")
            .env(
                "AF_AGENT_CONFIG",
                json!({
                    "base_url": format!("http://127.0.0.1:{}/v1", server.port),
                    "proveedor": "Prueba",
                    "modelo": "GLM-5.2",
                    "permission": permission,
                })
                .to_string(),
            )
            .env("AF_AGENT_STATE", state)
            .env("AF_AGENT_NO_REPO_CONFIG", "1")
            // Cada test con su caché de modelos: la clave y el puerto cambian.
            .env("TEMP", state)
            .env("TMP", state)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if let Some(key) = key {
            command.env("AF_AGENT_KEY", key);
        }
        let mut child = command.spawn().expect("lanza af-agent");
        let stdin = child.stdin.take().expect("stdin");
        let stdout = child.stdout.take().expect("stdout");
        let (sender, lines) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if let Ok(value) = serde_json::from_str::<Value>(&line)
                    && sender.send(value).is_err()
                {
                    break;
                }
            }
        });
        let mut agent = Self {
            child,
            stdin,
            lines,
            next_id: 0,
            seen: Vec::new(),
        };
        let init = agent.call(
            "initialize",
            &json!({"protocolVersion": 1, "clientCapabilities": {}}),
        );
        assert_eq!(init["result"]["protocolVersion"], 1);
        assert_eq!(init["result"]["agentCapabilities"]["loadSession"], true);
        agent
    }

    fn write(&mut self, value: &Value) {
        writeln!(self.stdin, "{value}").expect("escribe");
        self.stdin.flush().expect("flush");
    }

    fn next(&mut self) -> Value {
        self.lines
            .recv_timeout(PATIENCE)
            .expect("el agente no respondió a tiempo")
    }

    /// Una petición y su respuesta; lo de entre medias queda en `seen`.
    fn call(&mut self, method: &str, params: &Value) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        self.write(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        loop {
            let message = self.next();
            if message.get("method").is_none()
                && message.get("id").and_then(Value::as_u64) == Some(id)
            {
                return message;
            }
            self.seen.push(message);
        }
    }

    /// Envía un prompt y responde a cada permiso con `allow`. Devuelve la respuesta del prompt.
    fn prompt(&mut self, session: &str, text: &str, allow: bool) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        self.write(
            &json!({"jsonrpc": "2.0", "id": id, "method": "session/prompt", "params": {
                "sessionId": session, "prompt": [{"type": "text", "text": text}],
            }}),
        );
        loop {
            let message = self.next();
            if message.get("method").and_then(Value::as_str) == Some("session/request_permission") {
                let option = if allow { "once" } else { "reject" };
                let answer = json!({"jsonrpc": "2.0", "id": message["id"], "result": {
                    "outcome": {"outcome": "selected", "optionId": option},
                }});
                self.seen.push(message);
                self.write(&answer);
                continue;
            }
            if message.get("method").is_none()
                && message.get("id").and_then(Value::as_u64) == Some(id)
            {
                return message;
            }
            self.seen.push(message);
        }
    }

    fn updates(&self, kind: &str) -> Vec<&Value> {
        self.seen
            .iter()
            .filter_map(|message| message.pointer("/params/update"))
            .filter(|update| update.get("sessionUpdate").and_then(Value::as_str) == Some(kind))
            .collect()
    }
}

impl Drop for Agent {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn ask_everything() -> Value {
    json!({"edit": "ask", "bash": "ask", "external_directory": "ask"})
}

#[test]
fn a_turn_writes_a_file_after_asking_and_sends_the_real_model_and_effort() {
    let server = Server::start(vec![
        tool_reply(
            "write_file",
            &json!({"path": "nota.txt", "content": "hola"}),
        ),
        text_reply("Listo: escribí nota.txt."),
    ]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());

    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    let options = &opened["result"]["configOptions"];
    let model = options
        .as_array()
        .expect("opciones")
        .iter()
        .find(|option| option["id"] == "model")
        .expect("modelo");
    assert_eq!(model["currentValue"], "glm-5.2");
    let values: Vec<&str> = model["options"]
        .as_array()
        .expect("lista")
        .iter()
        .filter_map(|option| option["value"].as_str())
        .collect();
    assert_eq!(
        values,
        ["glm-5.2", "kimi-k3"],
        "sin el de imagen y sin espacios"
    );

    let chosen = agent.call(
        "session/set_config_option",
        &json!({"sessionId": session, "configId": "model", "value": "kimi-k3"}),
    );
    let effort = chosen["result"]["configOptions"]
        .as_array()
        .expect("opciones")
        .iter()
        .find(|option| option["id"] == "effort")
        .expect("esfuerzo")
        .clone();
    let levels: Vec<&str> = effort["options"]
        .as_array()
        .expect("niveles")
        .iter()
        .filter_map(|option| option["value"].as_str())
        .collect();
    assert_eq!(levels, ["low", "high", "max", "default"]);
    let set = agent.call(
        "session/set_config_option",
        &json!({"sessionId": session, "configId": "effort", "value": "max"}),
    );
    assert!(set.get("error").is_none(), "{set}");

    let done = agent.prompt(&session, "escribe una nota", true);
    assert_eq!(done["result"]["stopReason"], "end_turn", "{done}");
    assert_eq!(done["result"]["usage"]["inputTokens"], 30);
    assert_eq!(
        std::fs::read_to_string(work.path().join("nota.txt")).expect("nota"),
        "hola"
    );

    let asked: Vec<&Value> = agent
        .seen
        .iter()
        .filter(|message| message["method"] == "session/request_permission")
        .collect();
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0]["params"]["toolCall"]["kind"], "edit");
    assert_eq!(
        asked[0]["params"]["toolCall"]["content"][0]["newText"],
        "hola"
    );
    let finished = agent
        .updates("tool_call_update")
        .into_iter()
        .filter(|update| update["status"] == "completed")
        .count();
    assert_eq!(finished, 1);
    let text: String = agent
        .updates("agent_message_chunk")
        .iter()
        .filter_map(|update| update.pointer("/content/text").and_then(Value::as_str))
        .collect();
    assert_eq!(text, "Listo: escribí nota.txt.");
    assert!(!agent.updates("usage_update").is_empty());

    let chats = server.chats();
    assert_eq!(chats.len(), 2);
    assert_eq!(chats[0].auth, format!("Bearer {KEY}"));
    assert_eq!(
        chats[0].body["model"], "Kimi K3",
        "el id real, con su espacio"
    );
    assert_eq!(chats[0].body["reasoning_effort"], "max");
    assert_eq!(chats[0].body["stream"], true);
    let second = chats[1].body["messages"].as_array().expect("mensajes");
    let roles: Vec<&str> = second
        .iter()
        .filter_map(|message| message["role"].as_str())
        .collect();
    assert_eq!(roles, ["system", "user", "assistant", "tool"]);
    assert_eq!(second[3]["tool_call_id"], "call_1");
}

#[test]
fn a_rejected_tool_ends_the_turn_as_cancelled_and_writes_nothing() {
    let server = Server::start(vec![tool_reply(
        "write_file",
        &json!({"path": "no.txt", "content": "x"}),
    )]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());
    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    let done = agent.prompt(&session, "escribe", false);
    assert_eq!(done["result"]["stopReason"], "cancelled");
    assert!(!work.path().join("no.txt").exists());
    let failed: Vec<&Value> = agent
        .updates("tool_call_update")
        .into_iter()
        .filter(|update| update["status"] == "failed")
        .collect();
    assert_eq!(failed.len(), 1);
}

#[test]
fn rules_allow_without_asking_and_deny_without_running() {
    let server = Server::start(vec![
        tool_reply("write_file", &json!({"path": "si.txt", "content": "1"})),
        tool_reply("run_command", &json!({"command": "git push origin main"})),
        text_reply("Hecho."),
    ]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let permission = json!({"edit": "allow", "bash": {"*": "ask", "git push*": "deny"}, "external_directory": "ask"});
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &permission);
    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    let done = agent.prompt(&session, "haz cosas", true);
    assert_eq!(done["result"]["stopReason"], "end_turn");
    assert!(work.path().join("si.txt").exists());
    assert!(
        !agent
            .seen
            .iter()
            .any(|message| message["method"] == "session/request_permission")
    );
    let third = &server.chats()[2].body["messages"];
    let denied = third.as_array().expect("mensajes").last().expect("último");
    assert!(
        denied["content"]
            .as_str()
            .expect("texto")
            .contains("reglas"),
        "{denied}"
    );
}

#[test]
fn plan_mode_does_not_offer_or_run_writes() {
    let server = Server::start(vec![
        tool_reply("write_file", &json!({"path": "plan.txt", "content": "x"})),
        text_reply("Este es el plan."),
    ]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &json!({"edit": "allow"}));
    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    agent.call(
        "session/set_config_option",
        &json!({"sessionId": session, "configId": "mode", "value": "plan"}),
    );
    let done = agent.prompt(&session, "planea", true);
    assert_eq!(done["result"]["stopReason"], "end_turn");
    assert!(!work.path().join("plan.txt").exists());
    let chats = server.chats();
    let tools: Vec<&str> = chats[0].body["tools"]
        .as_array()
        .expect("herramientas")
        .iter()
        .filter_map(|tool| tool.pointer("/function/name").and_then(Value::as_str))
        .collect();
    assert!(
        !tools.contains(&"write_file") && !tools.contains(&"edit_file"),
        "{tools:?}"
    );
}

/// Sin tope de pasos: un turno de más de 100 no se corta a media labor (H10-25).
#[test]
fn a_turn_longer_than_a_hundred_steps_ends_by_itself() {
    let steps = 130;
    let mut replies = vec![tool_reply("list_directory", &json!({})); steps];
    replies.push(text_reply("Terminé."));
    let server = Server::start(replies);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());
    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    let done = agent.prompt(&session, "da vueltas", true);
    assert_eq!(done["result"]["stopReason"], "end_turn", "{done}");
    assert_eq!(server.chats().len(), steps + 1);
}

/// Un stream que acaba bien pero con los argumentos a medias se repite sin streaming, y vale la llamada
/// entera; el stream roto queda en `crudo.jsonl` (H10-27).
#[test]
fn a_call_missing_pieces_is_asked_again_without_streaming() {
    let broken = sse(&[
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "id": "chatcmpl-tool-1", "type": "function",
             "function": {"name": "write_file", "arguments": "{\"path\": \"no"}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 40}}),
    ]);
    let whole = json!({
        "choices": [{"index": 0, "finish_reason": "tool_calls", "message": {
            "role": "assistant", "content": "", "tool_calls": [
                {"id": "chatcmpl-tool-2", "type": "function", "function": {
                    "name": "write_file",
                    "arguments": json!({"path": "nota.txt", "content": "hola"}).to_string(),
                }},
            ]}}],
        "usage": {"prompt_tokens": 10, "completion_tokens": 12},
    })
    .to_string();
    let server = Server::start(vec![broken, whole, text_reply("Listo.")]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());
    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    let done = agent.prompt(&session, "escribe una nota", true);
    assert_eq!(done["result"]["stopReason"], "end_turn", "{done}");
    assert_eq!(
        std::fs::read_to_string(work.path().join("nota.txt")).expect("nota"),
        "hola"
    );
    let chats = server.chats();
    assert_eq!(chats.len(), 3);
    assert_eq!(chats[0].body["stream"], true);
    assert_eq!(chats[1].body["stream"], false);
    assert!(chats[1].body.get("stream_options").is_none());
    assert_eq!(chats[1].body["messages"], chats[0].body["messages"]);
    assert_eq!(done["result"]["usage"]["outputTokens"], 40 + 12 + 5);

    let folder = state.path().join("sesiones");
    let raw = std::fs::read_to_string(folder.join(format!("{session}.crudo.jsonl")))
        .expect("stream crudo");
    let raw: Value =
        serde_json::from_str(raw.lines().next().expect("una respuesta")).expect("json");
    assert_eq!(raw["paso"], 1);
    assert!(
        raw["lineas"][0]
            .as_str()
            .expect("línea")
            .contains("\\\"path\\\": \\\"no")
    );
    let steps =
        std::fs::read_to_string(folder.join(format!("{session}.pasos.jsonl"))).expect("pasos");
    let first: Value = serde_json::from_str(steps.lines().next().expect("paso")).expect("json");
    assert_eq!(first["reintento_sin_stream"], "valió");
}

/// Una respuesta cortada por longitud a media llamada no se ejecuta: el turno acaba con `max_tokens`,
/// lo dice y deja apuntado el motivo (H10-26).
#[test]
fn a_call_cut_by_length_is_not_run_and_ends_the_turn() {
    let cut = sse(&[
        json!({"choices": [{"index": 0, "delta": {"content": "Escribo la nota."}}]}),
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [
            {"index": 0, "id": "call_1", "type": "function",
             "function": {"name": "write_file", "arguments": "{\"path\": \"nota.txt\", \"content\": \"ho"}}
        ]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "length"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 262_000, "completion_tokens": 100}}),
    ]);
    let server = Server::start(vec![cut, text_reply("no debería pedirse")]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());
    let opened = agent.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    let session = opened["result"]["sessionId"]
        .as_str()
        .expect("sesión")
        .to_owned();
    let done = agent.prompt(&session, "escribe una nota", true);
    assert_eq!(done["result"]["stopReason"], "max_tokens", "{done}");
    assert_eq!(server.chats().len(), 1, "no reintenta con la llamada rota");
    assert!(!work.path().join("nota.txt").exists());
    assert!(agent.updates("tool_call").is_empty());
    let text: String = agent
        .updates("agent_message_chunk")
        .iter()
        .filter_map(|update| update.pointer("/content/text").and_then(Value::as_str))
        .collect();
    assert!(text.contains("se cortó por longitud"), "{text}");
    assert!(text.contains("262100 de 262144"), "{text}");

    let saved: Value = serde_json::from_str(
        &std::fs::read_to_string(
            state
                .path()
                .join("sesiones")
                .join(format!("{session}.json")),
        )
        .expect("sesión guardada"),
    )
    .expect("json");
    let messages = saved["messages"].as_array().expect("mensajes");
    assert!(
        messages
            .iter()
            .all(|message| message.get("tool_calls").is_none()),
        "la llamada rota no pasa al historial: {saved}"
    );
    let log = std::fs::read_to_string(
        state
            .path()
            .join("sesiones")
            .join(format!("{session}.pasos.jsonl")),
    )
    .expect("registro de pasos");
    let step: Value = serde_json::from_str(log.lines().next().expect("un paso")).expect("json");
    assert_eq!(step["finish_reason"], "length");
    assert_eq!(step["usage"], json!([262_000, 100]));
    assert_eq!(step["llamadas"][0]["nombre"], "write_file");
}

#[test]
fn a_session_resumes_with_its_history() {
    let server = Server::start(vec![text_reply("Uno."), text_reply("Dos.")]);
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let session = {
        let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());
        let opened = agent.call(
            "session/new",
            &json!({"cwd": work.path(), "mcpServers": []}),
        );
        let session = opened["result"]["sessionId"]
            .as_str()
            .expect("sesión")
            .to_owned();
        assert_eq!(
            agent.prompt(&session, "primero", true)["result"]["stopReason"],
            "end_turn"
        );
        session
    };
    let mut agent = Agent::start(&server, Some(KEY), state.path(), &ask_everything());
    let loaded = agent.call(
        "session/load",
        &json!({"sessionId": session, "cwd": work.path(), "mcpServers": []}),
    );
    assert!(loaded.get("error").is_none(), "{loaded}");
    assert_eq!(
        agent.prompt(&session, "segundo", true)["result"]["stopReason"],
        "end_turn"
    );
    let messages = server.chats()[1].body["messages"].clone();
    let contents: Vec<&str> = messages
        .as_array()
        .expect("mensajes")
        .iter()
        .filter_map(|message| message["content"].as_str())
        .collect();
    assert_eq!(&contents[1..], ["primero", "Uno.", "segundo"]);
    let gone = agent.call(
        "session/load",
        &json!({"sessionId": "ses-no-existe", "cwd": work.path(), "mcpServers": []}),
    );
    assert!(gone.get("error").is_some());
}

#[test]
fn without_a_key_or_with_a_bad_one_there_is_no_session() {
    let server = Server::start(Vec::new());
    let work = tempfile::tempdir().expect("carpeta");
    let state = tempfile::tempdir().expect("estado");
    let mut missing = Agent::start(&server, None, state.path(), &ask_everything());
    let answer = missing.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    assert_eq!(answer["error"]["code"], -32000);
    assert!(
        answer["error"]["message"]
            .as_str()
            .expect("mensaje")
            .contains("Ajustes")
    );
    let mut bad = Agent::start(&server, Some("sk-mala"), state.path(), &ask_everything());
    let answer = bad.call(
        "session/new",
        &json!({"cwd": work.path(), "mcpServers": []}),
    );
    assert_eq!(answer["error"]["code"], -32000);
    assert!(
        answer["error"]["message"]
            .as_str()
            .expect("mensaje")
            .contains("Invalid API key")
    );
}
