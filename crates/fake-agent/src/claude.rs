//! `fake-agent` hablando como `claude -p --output-format stream-json`: lee el prompt de stdin hasta
//! EOF, escribe el flujo medido y termina. Reanuda con `--resume`.
//!
//! El prompt elige el guion, por la primera palabra que contenga:
//!
//! | Palabra | Qué hace | Sale con |
//! |---|---|---|
//! | `tool` | un `Read` con su resultado, y texto | 0 |
//! | `denied` | un `Write` denegado por las tres vías, y texto | 0 |
//! | `slow` | un trozo de texto cada 200 ms durante un minuto | 0 |
//! | `auth-error` | «Not logged in», con `result` de error | 1 |
//! | `crash` | un trozo de texto y sale sin `result` | 3 |
//! | `stream <n>` | `n` mensajes de Markdown en trozos, cada `FAKE_AGENT_DELTA_MS` ms (33) | 0 |
//! | (ninguna) | «Turno N» y el prompt, en trozos | 0 |
//!
//! El contador de turnos se guarda por sesión en la carpeta temporal: es lo que simula la memoria.

use std::env;
use std::fs;
use std::io::{self, BufWriter, Read, Stdout, Write};
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

/// ¿Pide este argv el formato de Claude?
pub fn wanted(args: &[String]) -> bool {
    args.windows(2)
        .any(|pair| pair[0] == "--output-format" && pair[1] == "stream-json")
}

struct Stream {
    out: BufWriter<Stdout>,
    session: String,
    delta_ms: u64,
}

impl Stream {
    fn line(&mut self, value: &Value) -> io::Result<()> {
        serde_json::to_writer(&mut self.out, value).map_err(io::Error::from)?;
        self.out.write_all(b"\n")?;
        self.out.flush()
    }

    fn init(&mut self) -> io::Result<()> {
        let session = self.session.clone();
        self.line(&json!({
            "type": "system", "subtype": "init", "session_id": session,
            "model": "fake-model", "permissionMode": "default",
            "tools": ["Read", "Write", "Bash"],
        }))?;
        self.line(&json!({"type": "system", "subtype": "status", "status": "requesting"}))
    }

    fn delta(&mut self, text: &str) -> io::Result<()> {
        self.line(&json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta", "index": 0,
                "delta": {"type": "text_delta", "text": text},
            },
        }))
    }

    fn assistant(&mut self, content: &Value) -> io::Result<()> {
        self.line(&json!({
            "type": "assistant",
            "message": {"role": "assistant", "content": content},
        }))
    }

    /// El texto en trozos de `size` caracteres, y después el mensaje completo.
    fn text(&mut self, text: &str, size: usize) -> io::Result<()> {
        let chars: Vec<char> = text.chars().collect();
        for chunk in chars.chunks(size) {
            self.delta(&chunk.iter().collect::<String>())?;
            thread::sleep(Duration::from_millis(self.delta_ms));
        }
        self.assistant(&json!([{"type": "text", "text": text}]))
    }

    fn result(&mut self, final_text: &str, denials: &Value) -> io::Result<()> {
        let session = self.session.clone();
        self.line(&json!({
            "type": "result", "subtype": "success", "is_error": false,
            "result": final_text, "session_id": session,
            "usage": {"input_tokens": 12, "output_tokens": 5},
            "total_cost_usd": 0.0001,
            "permission_denials": denials,
        }))
    }
}

/// El turno de esta sesión, contándolo.
fn next_turn(session: &str) -> u32 {
    let dir: PathBuf = env::temp_dir().join("af-fake-claude");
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

fn session_id(args: &[String]) -> String {
    let resumed = args
        .windows(2)
        .find(|pair| pair[0] == "--resume" || pair[0] == "-r")
        .map(|pair| pair[1].clone());
    resumed.unwrap_or_else(|| {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.subsec_nanos());
        format!(
            "00000000-0000-4000-8000-{:06x}{:06x}",
            std::process::id(),
            nanos & 0xff_ffff
        )
    })
}

fn tool(stream: &mut Stream) -> io::Result<u8> {
    stream.assistant(&json!([{
        "type": "tool_use", "id": "toolu_read", "name": "Read",
        "input": {"file_path": "notas.md"},
    }]))?;
    stream.line(&json!({
        "type": "user",
        "message": {"role": "user", "content": [{
            "type": "tool_result", "tool_use_id": "toolu_read", "content": "contenido de notas",
        }]},
    }))?;
    stream.text("He leído notas.md.", 6)?;
    stream.result("He leído notas.md.", &json!([]))?;
    Ok(0)
}

fn denied(stream: &mut Stream) -> io::Result<u8> {
    stream.assistant(&json!([{
        "type": "tool_use", "id": "toolu_write", "name": "Write",
        "input": {"file_path": "a.txt", "content": "x"},
    }]))?;
    stream.line(&json!({
        "type": "system", "subtype": "permission_denied",
        "tool_name": "Write", "tool_use_id": "toolu_write", "message": "denied",
    }))?;
    stream.line(&json!({
        "type": "user",
        "message": {"role": "user", "content": [{
            "type": "tool_result", "tool_use_id": "toolu_write", "is_error": true,
            "content": "Permission to use Write has been denied",
        }]},
    }))?;
    stream.text("No tengo permiso para escribir.", 6)?;
    stream.result(
        "No tengo permiso para escribir.",
        &json!([{"tool_name": "Write", "tool_use_id": "toolu_write", "tool_input": {}}]),
    )?;
    Ok(0)
}

fn slow(stream: &mut Stream) -> io::Result<u8> {
    for n in 1..=300 {
        stream.delta(&format!("trozo {n} "))?;
        thread::sleep(Duration::from_millis(200));
    }
    stream.assistant(&json!([{"type": "text", "text": "fin"}]))?;
    stream.result("fin", &json!([]))?;
    Ok(0)
}

fn auth_error(stream: &mut Stream) -> io::Result<u8> {
    let message = "Not logged in · Please run /login";
    stream.line(&json!({
        "type": "assistant", "error": "authentication_failed",
        "message": {"role": "assistant", "content": [{"type": "text", "text": message}]},
    }))?;
    let session = stream.session.clone();
    stream.line(&json!({
        "type": "result", "subtype": "success", "is_error": true,
        "result": message, "session_id": session, "total_cost_usd": 0,
    }))?;
    Ok(1)
}

/// Un mensaje de Markdown, siempre el mismo para cada número, de un tamaño parecido al real.
fn markdown(n: usize) -> String {
    let mut text = format!(
        "## Paso {n}\n\nEl archivo `src/modulo_{n}.rs` tiene **tres** funciones. Esta es la \
         primera:\n\n```rust\nfn calcula_{n}(entrada: &str) -> usize {{\n    entrada.trim().len() + {n}\n}}\n```\n\n"
    );
    for item in 1..=6 {
        text.push_str(&format!(
            "- Punto {item} del paso {n}: se comprueba con un test y se anota el resultado.\n"
        ));
    }
    text
}

fn many(stream: &mut Stream, count: usize) -> io::Result<u8> {
    for n in 1..=count {
        stream.text(&markdown(n), 64)?;
    }
    stream.result("listo", &json!([]))?;
    Ok(0)
}

/// Ejecuta el turno y devuelve el código de salida.
pub fn run(args: &[String]) -> io::Result<u8> {
    let mut prompt = String::new();
    io::stdin().lock().read_to_string(&mut prompt)?;
    let delta_ms = env::var("FAKE_AGENT_DELTA_MS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(33);
    let session = session_id(args);
    let mut stream = Stream {
        out: BufWriter::new(io::stdout()),
        session: session.clone(),
        delta_ms,
    };
    stream.init()?;
    let turn = next_turn(&session);
    let words: Vec<&str> = prompt.split_whitespace().collect();
    let has = |word: &str| words.contains(&word);
    if has("auth-error") {
        auth_error(&mut stream)
    } else if has("crash") {
        stream.delta("Empezando")?;
        Ok(3)
    } else if has("denied") {
        denied(&mut stream)
    } else if has("tool") {
        tool(&mut stream)
    } else if has("slow") {
        slow(&mut stream)
    } else if let Some(count) = words
        .windows(2)
        .find(|pair| pair[0] == "stream")
        .and_then(|pair| pair[1].parse().ok())
    {
        many(&mut stream, count)
    } else {
        let reply = format!("Turno {turn}. Recibí: {}", prompt.trim());
        stream.text(&reply, 6)?;
        stream.result(&reply, &json!([]))?;
        Ok(0)
    }
}
