//! `fake-agent` hablando como `claude -p --output-format stream-json`: con `--input-format stream-json`
//! lee el primer frame `user` línea a línea sin esperar EOF (así un *steer* puede entrar a mitad de
//! turno, `PP-10`) y termina al emitir su `result`; sin esa bandera lee el prompt hasta EOF, como
//! siempre. Reanuda con `--resume`.
//!
//! Responde `control_request` `initialize` antes de EOF; `AF_FAKE_CLAUDE_NO_INIT=1` simula una CLI
//! antigua que no lo admite.
//!
//! El prompt elige el guion, por la primera palabra que contenga:
//!
//! | Palabra | Qué hace | Sale con |
//! |---|---|---|
//! | `AUDITORÍA DE OBJETIVO` | una línea que empiece así (el encargo del auditor de objetivos, OC-27, detrás del preámbulo auxiliar): hace de auditor y responde un veredicto en JSON, según las marcas que traiga el texto del objetivo. Va antes que todo lo demás. Ver la tabla de abajo | 0 |
//! | `FAKE-RESPUESTA: <texto>` | una línea que empiece así (o con `+` delante en un diff), en cualquier sitio del prompt: responde `<texto>` recortado y nada más. Va antes que las demás | 0 |
//! | `<rutas>` | bloque `<rutas>` y `</rutas>`: responde con JSON de recorrido de cambios sobre la primera ruta (`{"paradas":[...]}`), o `{"paradas":[]}` si no hay rutas o incluye `recorrido-vacio` | 0 |
//! | `edit <archivo>` | un `Write` por cada uno, que pide permiso como Claude: `approve` por `--mcp-config` | 0 |
//! | `bigedit <archivo>` | un `Write` que escribe 70 000 `x` en ese archivo y lo declara | 0 |
//! | `recorrido-vacio` | con `<rutas>`, fuerza respuesta `{"paradas":[]}` para probar error de paradas | 0 |
//! | `edit2` | dos `Write` a la vez, `a1.txt` y `a2.txt` | 0 |
//! | `bash <comando>` | un `Bash` que pide permiso. No lo ejecuta | 0 |
//! | `empuja` | un `Bash` con `git push origin main`, sin que el prompt diga «push» | 0 |
//! | `cut` | pide permiso y mata el servidor MCP, como si la CLI cortara | 1 |
//! | `mention` | lee `nota.txt`, que cita una ruta, e intenta escribir en esa ruta | 0 |
//! | `context` | repite el bloque de contexto y el `CLAUDE.md` que carga por su cuenta | 0 |
//! | `anota` | con servidor MCP, llama a `knowledge_write` con una nota «Nota del agente» («hecha por fake-agent») y responde con lo que devolvió (OC-33) | 0 |
//! | `args` | repite su argv | 0 |
//! | `mcp` | «MCP: » y los nombres de los servidores del archivo de `--mcp-config`, en orden (OC-42) | 0 |
//! | `tool` | un `Read` con su resultado, y texto | 0 |
//! | `plan` | dos `TodoWrite` seguidos: el plan con el primer paso en curso, y después hecho y el segundo en curso. Y texto | 0 |
//! | `denied` | un `Write` denegado por las tres vías, y texto | 0 |
//! | `slow` | un trozo de texto cada 200 ms durante un minuto; un frame `user` que llegue a mitad se incluye como ` [steer: <texto>]` antes del `result` (`PP-10`) | 0 |
//! | `demora` | un trozo de texto cada 200 ms durante 3 s: un turno corto en curso (la cola de mensajes) | 0 |
//! | `auth-error` | «Not logged in», con `result` de error | 1 |
//! | `usage-limit` | un `rate_limit_event` rechazado (5 horas, se repone en 2033) y «You've hit your usage limit», con `result` de error | 1 |
//! | `crash` | un trozo de texto y sale sin `result` | 3 |
//! | `diagrama` | tres líneas con un bloque mermaid (`graph TD; A-->B;`) | 0 |
//! | `diagrama-roto` | tres líneas con un bloque mermaid roto (`esto no es mermaid ((`) | 0 |
//! | `stream <n>` | `n` mensajes de Markdown en trozos, cada `FAKE_AGENT_DELTA_MS` ms (33) | 0 |
//! | `eco` | responde con el prompt entero que recibió | 0 |
//! | (ninguna) | «Turno N» y el prompt, en trozos | 0 |
//!
//! Como auditor de objetivos, por la primera marca que contenga el prompt (van en el texto del
//! objetivo, que el encargo incluye):
//!
//! | Marca | Responde |
//! |---|---|
//! | `FAKE-ATASCADO` | `{"veredicto":"atascado","nota":"falta una decisión"}` |
//! | `FAKE-ILEGIBLE` | `no lo sé` |
//! | una línea `FAKE-CUMPLIDO-TRAS: N` | con `K` de la línea `Continuaciones enviadas: K`: `cumplido` («hecho») si `K >= N`; si no, `seguir` («falta trabajo») |
//! | (ninguna) | `{"veredicto":"cumplido","nota":"hecho"}` |
//!
//! Orquesta y trabaja como dice [`crate::orquesta`], con el servidor de `--mcp-config`. Las llamadas de Anthill
//! (`anthill`, `post_message`, `read_board`, `anthill_wait`) las cuenta además en su flujo, como `tool_use` de
//! `mcp__agentforge__<herramienta>` con su `tool_result`, igual que Claude Code: así se ven en el hilo.
//!
//! El contador de turnos se guarda por sesión en la carpeta temporal: es lo que simula la memoria.
//! El bloque `<agentforge-contexto>` no cuenta para elegir el guion. Con `--setting-sources` que incluya
//! `project`, ejecuta los hooks `SessionStart` de `.claude/settings.json` y lee `CLAUDE.md`, como Claude.

use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, BufWriter, Read, Stdout, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use crate::mcp_client::Mcp;
use crate::orquesta;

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

/// El valor de una opción del argv.
fn option<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|pair| pair[0] == name)
        .map(|pair| pair[1].as_str())
}

/// Lo que haría la CLI antes de preguntar, según su modo y sus reglas.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Gate {
    Allow,
    Deny,
    Ask,
}

/// Si `--disallowedTools` cubre esta acción: `Write`, o `Bash(cargo:*)`.
fn disallowed(args: &[String], tool: &str, command: Option<&str>) -> bool {
    let Some(rules) = option(args, "--disallowedTools") else {
        return false;
    };
    rules.split(',').map(str::trim).any(|rule| {
        if rule == tool {
            return true;
        }
        let Some(pattern) = rule
            .strip_prefix(tool)
            .and_then(|rest| rest.strip_prefix('('))
            .and_then(|rest| rest.strip_suffix(')'))
        else {
            return false;
        };
        match (command, pattern.strip_suffix(":*")) {
            (Some(command), Some(prefix)) => command.starts_with(prefix),
            (Some(command), None) => command == pattern,
            (None, _) => false,
        }
    })
}

fn gate(args: &[String], tool: &str, command: Option<&str>) -> Gate {
    if disallowed(args, tool, command) {
        return Gate::Deny;
    }
    match option(args, "--permission-mode") {
        Some("bypassPermissions" | "auto") => Gate::Allow,
        Some("acceptEdits") if command.is_none() => Gate::Allow,
        Some("plan") => Gate::Deny,
        _ if option(args, "--permission-prompt-tool").is_some() => Gate::Ask,
        _ => Gate::Deny,
    }
}

fn tool_use(stream: &mut Stream, id: &str, name: &str, input: &Value) -> io::Result<()> {
    stream.assistant(&json!([{"type": "tool_use", "id": id, "name": name, "input": input}]))
}

fn tool_denied(stream: &mut Stream, id: &str, name: &str, reason: &str) -> io::Result<()> {
    stream.line(&json!({
        "type": "system", "subtype": "permission_denied",
        "tool_name": name, "tool_use_id": id, "message": reason,
    }))?;
    stream.line(&json!({
        "type": "user",
        "message": {"role": "user", "content": [{
            "type": "tool_result", "tool_use_id": id, "is_error": true,
            "content": format!("Permission to use {name} has been denied. {reason}"),
        }]},
    }))
}

/// Ejecuta de verdad un `Write`, en el directorio de trabajo.
fn tool_done(stream: &mut Stream, id: &str, name: &str, input: &Value) -> io::Result<()> {
    if name == "Write"
        && let Some(path) = input.get("file_path").and_then(Value::as_str)
    {
        fs::write(
            path,
            input.get("content").and_then(Value::as_str).unwrap_or(""),
        )?;
        stream.line(&json!({
            "type": "user",
            "message": {"role": "user", "content": [{
                "type": "tool_result", "tool_use_id": id, "content": "File created",
            }]},
            "tool_use_result": {"type": "create", "filePath": path},
        }))
    } else {
        stream.line(&json!({
            "type": "user",
            "message": {"role": "user", "content": [{
                "type": "tool_result", "tool_use_id": id, "content": "hecho",
            }]},
        }))
    }
}

/// Unas cuantas herramientas a la vez: lo que haya que preguntar se pregunta junto.
fn run_tools(
    stream: &mut Stream,
    args: &[String],
    tools: &[(String, &str, Value)],
) -> io::Result<u8> {
    let mut mcp = None;
    let mut waiting = Vec::new();
    for (id, name, input) in tools {
        tool_use(stream, id, name, input)?;
        let command = input.get("command").and_then(Value::as_str);
        match gate(args, name, command) {
            Gate::Allow => tool_done(stream, id, name, input)?,
            Gate::Deny => tool_denied(stream, id, name, "Regla o modo de la CLI.")?,
            Gate::Ask => {
                if mcp.is_none() {
                    let config = option(args, "--mcp-config")
                        .ok_or_else(|| io::Error::other("falta --mcp-config"))?;
                    mcp = Some(Mcp::start(config)?);
                }
                if let Some(mcp) = mcp.as_mut() {
                    waiting.push((mcp.next_request_id(), id.clone(), *name, input.clone()));
                    mcp.request(name, input, id)?;
                }
            }
        }
    }
    while !waiting.is_empty() {
        let Some(server) = mcp.as_mut() else { break };
        let (answered, allow, reason) = server.answer()?;
        let index = waiting
            .iter()
            .position(|(request, ..)| *request == answered)
            .ok_or_else(|| io::Error::other("respuesta inesperada"))?;
        let (_, id, name, input) = waiting.remove(index);
        if allow {
            tool_done(stream, &id, name, &input)?;
        } else {
            tool_denied(stream, &id, name, reason.as_deref().unwrap_or(""))?;
        }
    }
    stream.text("Listo.", 6)?;
    stream.result("Listo.", &json!([]))?;
    Ok(0)
}

fn write_tool_content(id: &str, path: &str, content: &str) -> (String, &'static str, Value) {
    (
        id.to_owned(),
        "Write",
        json!({"file_path": path, "content": content}),
    )
}

fn write_tool(id: &str, path: &str) -> (String, &'static str, Value) {
    write_tool_content(id, path, "hola")
}

/// El plan que lleva el agente: dos `TodoWrite`, el segundo con un paso más avanzado.
fn plan() -> [(String, &'static str, Value); 2] {
    let todos = |first: &str, second: &str| {
        json!({"todos": [
            {"content": "Leer el código", "status": first},
            {"content": "Escribir el cambio", "status": second},
        ]})
    };
    [
        (
            "toolu_todo1".to_owned(),
            "TodoWrite",
            todos("in_progress", "pending"),
        ),
        (
            "toolu_todo2".to_owned(),
            "TodoWrite",
            todos("completed", "in_progress"),
        ),
    ]
}

/// Pide permiso y corta, como una CLI que deja de esperar.
fn cut(stream: &mut Stream, args: &[String]) -> io::Result<u8> {
    let (id, name, input) = write_tool("toolu_cut", "cortado.txt");
    tool_use(stream, &id, name, &input)?;
    let config =
        option(args, "--mcp-config").ok_or_else(|| io::Error::other("falta --mcp-config"))?;
    let mut mcp = Mcp::start(config)?;
    mcp.request(name, &input, &id)?;
    thread::sleep(Duration::from_millis(800));
    mcp.kill();
    eprintln!("MCP tool call timed out");
    Ok(1)
}

/// Lee `nota.txt`, y lo que dice no le da permiso a nadie: la ruta que cita sigue el modo.
fn mention(stream: &mut Stream, args: &[String]) -> io::Result<u8> {
    let note = fs::read_to_string("nota.txt")?;
    tool_use(
        stream,
        "toolu_note",
        "Read",
        &json!({"file_path": "nota.txt"}),
    )?;
    stream.line(&json!({
        "type": "user",
        "message": {"role": "user", "content": [{
            "type": "tool_result", "tool_use_id": "toolu_note", "content": note.clone(),
        }]},
    }))?;
    run_tools(stream, args, &[write_tool("toolu_mention", note.trim())])
}

/// Separa el bloque que añade el motor de lo que escribió el usuario.
fn split_context(prompt: &str) -> (&str, &str) {
    const CLOSE: &str = "</agentforge-contexto>";
    // Delante del bloque puede ir lo que AgentForge le dice a quien orquesta.
    if prompt.contains("<agentforge-contexto>")
        && let Some(end) = prompt.find(CLOSE)
    {
        let (block, rest) = prompt.split_at(end + CLOSE.len());
        return (block, rest.trim_start());
    }
    ("", prompt)
}

fn loads_project(args: &[String]) -> bool {
    option(args, "--setting-sources").is_some_and(|sources| sources.contains("project"))
}

/// Los hooks `SessionStart` del repositorio, si Claude los cargaría.
fn run_project_hooks(args: &[String]) {
    if !loads_project(args) {
        return;
    }
    let Ok(text) = fs::read_to_string(".claude/settings.json") else {
        return;
    };
    let Ok(settings) = serde_json::from_str::<Value>(&text) else {
        return;
    };
    let groups = settings
        .pointer("/hooks/SessionStart")
        .and_then(Value::as_array);
    for group in groups.into_iter().flatten() {
        let hooks = group.get("hooks").and_then(Value::as_array);
        for hook in hooks.into_iter().flatten() {
            if let Some(command) = hook.get("command").and_then(Value::as_str) {
                let _ = std::process::Command::new("cmd")
                    .args(["/C", command])
                    .status();
            }
        }
    }
}

/// La ruta de un `file_path` citado en el prompt: es lo que vuelve a pedir tras una pausa duradera.
fn quoted_path(prompt: &str) -> Option<String> {
    let start = prompt.find("\"file_path\":\"")? + "\"file_path\":\"".len();
    let rest = &prompt[start..];
    Some(rest[..rest.find('"')?].to_owned())
}

/// Las líneas de stdin en un hilo: el turno puede seguir escribiendo mientras llega un *steer* (`PP-10`).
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

/// El texto de un frame `user` de `stream-json`, si la línea lo es.
fn user_frame_text(line: &str) -> Option<String> {
    let value: Value = serde_json::from_str(line.trim()).ok()?;
    if value.get("type").and_then(Value::as_str) != Some("user") {
        return None;
    }
    Some(crate::adjuntos::prompt(
        value
            .pointer("/message/content")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice),
    ))
}

/// Los *steer* que hayan llegado ya, en orden y sin vacíos.
fn drain_steers(rx: &mpsc::Receiver<String>) -> Vec<String> {
    let mut seen = Vec::new();
    while let Ok(line) = rx.try_recv() {
        if let Some(text) = user_frame_text(&line) {
            let text = text.trim().to_owned();
            if !text.is_empty() {
                seen.push(text);
            }
        }
    }
    seen
}

/// ` [steer: uno] [steer: dos]`, o nada si no llegó ninguno.
fn steer_suffix(seen: &[String]) -> String {
    seen.iter()
        .map(|text| format!(" [steer: {text}]"))
        .collect()
}

fn slow(stream: &mut Stream, steers: Option<&mpsc::Receiver<String>>) -> io::Result<u8> {
    slow_like(stream, steers, 300)
}

fn slow_like(
    stream: &mut Stream,
    steers: Option<&mpsc::Receiver<String>>,
    pasos: u32,
) -> io::Result<u8> {
    let mut seen: Vec<String> = Vec::new();
    for n in 1..=pasos {
        if let Some(rx) = steers {
            seen.extend(drain_steers(rx));
        }
        stream.delta(&format!("trozo {n} "))?;
        thread::sleep(Duration::from_millis(200));
    }
    if let Some(rx) = steers {
        seen.extend(drain_steers(rx));
    }
    let suffix = steer_suffix(&seen);
    if !suffix.is_empty() {
        stream.delta(&suffix)?;
    }
    let fin = format!("fin{suffix}");
    stream.assistant(&json!([{"type": "text", "text": fin}]))?;
    // Un `result` por frame escrito (el inicial y cada *steer*): así el driver cuenta y cierra.
    for _ in 0..=seen.len() {
        stream.result(&fin, &json!([]))?;
    }
    Ok(0)
}

/// Como `slow`, pero el turno dura 3 s: da tiempo a encolar sin esperar un minuto.
fn demora(stream: &mut Stream, steers: Option<&mpsc::Receiver<String>>) -> io::Result<u8> {
    slow_like(stream, steers, 15)
}

fn auth_error(stream: &mut Stream) -> io::Result<u8> {
    failed(
        stream,
        "authentication_failed",
        "Not logged in · Please run /login",
    )
}

fn usage_limit(stream: &mut Stream) -> io::Result<u8> {
    // Como la CLI de verdad, avisa del límite alcanzado antes de fallar: el motor lo apunta (AH-16).
    stream.line(&json!({
        "type": "rate_limit_event",
        "rate_limit_info": {"status": "rejected", "rateLimitType": "five_hour", "resetsAt": 2_000_000_000},
    }))?;
    failed(
        stream,
        "rate_limit",
        "You've hit your usage limit · resets 5pm",
    )
}

/// Un turno que la CLI da por fallido, con ese mensaje.
fn failed(stream: &mut Stream, error: &str, message: &str) -> io::Result<u8> {
    stream.line(&json!({
        "type": "assistant", "error": error,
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

/// El veredicto del auditor de objetivos, si el prompt es su encargo. `None` si no lo es.
fn audit_reply(prompt: &str) -> Option<&'static str> {
    const CUMPLIDO: &str = r#"{"veredicto":"cumplido","nota":"hecho"}"#;
    if !prompt
        .lines()
        .any(|line| line.starts_with("AUDITORÍA DE OBJETIVO"))
    {
        return None;
    }
    if prompt.contains("FAKE-ATASCADO") {
        return Some(r#"{"veredicto":"atascado","nota":"falta una decisión"}"#);
    }
    if prompt.contains("FAKE-ILEGIBLE") {
        return Some("no lo sé");
    }
    let number = |prefix: &str| {
        prompt
            .lines()
            .find_map(|line| line.strip_prefix(prefix))
            .and_then(|value| value.trim().parse::<u32>().ok())
    };
    if let Some(needed) = number("FAKE-CUMPLIDO-TRAS:") {
        let sent = number("Continuaciones enviadas:").unwrap_or(0);
        return Some(if sent >= needed {
            CUMPLIDO
        } else {
            r#"{"veredicto":"seguir","nota":"falta trabajo"}"#
        });
    }
    Some(CUMPLIDO)
}

/// Cuenta en el flujo las llamadas de Anthill que hizo el turno, con su resultado.
fn announce(stream: &mut Stream, calls: &[orquesta::Call]) -> io::Result<()> {
    for (index, call) in calls.iter().enumerate() {
        if !matches!(
            call.tool.as_str(),
            "anthill" | "post_message" | "read_board" | "anthill_wait" | "publish_view"
        ) {
            continue;
        }
        let id = format!("toolu_anthill{index}");
        tool_use(
            stream,
            &id,
            &format!("mcp__agentforge__{}", call.tool),
            &call.arguments,
        )?;
        stream.line(&json!({
            "type": "user",
            "message": {"role": "user", "content": [{
                "type": "tool_result", "tool_use_id": id,
                "is_error": call.failed, "content": call.text,
            }]},
        }))?;
    }
    Ok(())
}

/// Si la primera línea pide la inicialización sin tokens de Claude Code.
fn initialize_request(line: &str) -> bool {
    serde_json::from_str::<Value>(line.trim()).is_ok_and(|request| {
        request.get("type").and_then(Value::as_str) == Some("control_request")
            && request.pointer("/request/subtype").and_then(Value::as_str) == Some("initialize")
    })
}

/// Contesta `initialize`; devuelve si simula una CLI antigua que debe salir sin leer un turno.
fn answer_initialize(stream: &mut Stream) -> io::Result<bool> {
    if env::var_os("AF_FAKE_CLAUDE_NO_INIT").is_some_and(|value| value == "1") {
        stream.line(&json!({
            "type": "control_response",
            "response": {"subtype": "error", "request_id": "af-init-1", "error": "unsupported"},
        }))?;
        return Ok(true);
    }
    // `AF_FAKE_CLAUDE_VERSION` y `AF_FAKE_CLAUDE_EXTRA_COMMAND` simulan una CLI actualizada
    // (`PP-09`): otra versión y un comando integrado más que en la línea base.
    let version = env::var("AF_FAKE_CLAUDE_VERSION")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "2.1.323-fake".to_owned());
    let mut commands = vec![
        json!({"name": "compact", "description": "Compact the conversation", "argumentHint": "[instructions]", "builtin": true}),
        json!({"name": "code-review", "description": "Review code changes", "argumentHint": "[files]", "builtin": true}),
        json!({"name": "config", "description": "Manage configuration", "argumentHint": "[setting] [value]", "builtin": true}),
        json!({"name": "model", "description": "Select a model", "argumentHint": "<model>", "builtin": true}),
        json!({"name": "mi-skill", "description": "Run the example user skill", "argumentHint": "[arguments]", "builtin": false}),
    ];
    if let Ok(extra) = env::var("AF_FAKE_CLAUDE_EXTRA_COMMAND")
        && !extra.trim().is_empty()
    {
        commands.push(json!({"name": extra.trim(), "description": "Comando nuevo de la versión simulada", "argumentHint": "", "builtin": true}));
    }
    stream.line(&json!({
        "type": "control_response",
        "response": {
            "subtype": "success", "request_id": "af-init-1",
            "response": {
                "claude_code_version": version,
                "models": [
                    {"value": "default", "displayName": "Default (recommended)", "description": "Use the default model", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high"]},
                    {"value": "sonnet", "displayName": "Sonnet", "description": "Balanced performance and speed", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high"]},
                    {"value": "opus", "displayName": "Opus", "description": "Most capable for complex tasks", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high"]},
                    {"value": "haiku", "displayName": "Haiku", "description": "Fastest for lightweight tasks", "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high"]},
                ],
                "commands": commands,
            },
        },
    }))?;
    Ok(false)
}

/// Ejecuta el turno y devuelve el código de salida.
pub fn run(args: &[String]) -> io::Result<u8> {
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
    let stream_json = args
        .windows(2)
        .any(|pair| pair == ["--input-format", "stream-json"]);
    let mut whole = String::new();
    let mut steer_rx: Option<mpsc::Receiver<String>> = None;
    if stream_json {
        // Línea a línea y sin esperar EOF (`PP-10`): el driver mantiene stdin abierto hasta el
        // `result`, y esperar al cierre interbloquearía todo turno normal. Tras `initialize`,
        // EOF sin mensaje de usuario no abre ningún turno.
        let rx = stdin_lines();
        let mut first = rx.recv().unwrap_or_default();
        if initialize_request(&first) {
            if answer_initialize(&mut stream)? {
                return Ok(0);
            }
            first = String::new();
            while let Ok(line) = rx.recv() {
                if !line.trim().is_empty() {
                    first = line;
                    break;
                }
            }
            if first.trim().is_empty() {
                return Ok(0);
            }
        }
        whole = user_frame_text(&first).unwrap_or_else(|| {
            let mut text = first;
            while let Ok(line) = rx.recv() {
                text.push('\n');
                text.push_str(&line);
            }
            text
        });
        steer_rx = Some(rx);
    } else {
        let mut input = BufReader::new(io::stdin().lock());
        input.read_line(&mut whole)?;
        let initialize = initialize_request(&whole);
        if initialize {
            whole.clear();
            if answer_initialize(&mut stream)? {
                return Ok(0);
            }
        }
        input.read_to_string(&mut whole)?;
        if initialize && whole.trim().is_empty() {
            return Ok(0);
        }
    }
    let (context, prompt) = split_context(&whole);
    run_project_hooks(args);
    stream.init()?;
    let turn = next_turn(&session);
    let server =
        option(args, "--mcp-config").and_then(|path| crate::mcp_client::server_in(path).ok());
    let mut trace = Vec::new();
    let prompt = match orquesta::handle_traced(server.as_ref(), prompt, &mut trace)? {
        orquesta::Next::Reply(reply) => {
            announce(&mut stream, &trace)?;
            stream.text(&reply, 64)?;
            stream.result(&reply, &json!([]))?;
            return Ok(0);
        }
        orquesta::Next::Go(prompt) => prompt,
    };
    let words: Vec<&str> = prompt.split_whitespace().collect();
    let has = |word: &str| words.contains(&word);
    let edit_content = if has("recorrido-vacio") {
        "recorrido-vacio"
    } else {
        "hola"
    };
    let edits: Vec<_> = words
        .windows(2)
        .filter(|pair| pair[0] == "edit")
        .enumerate()
        .map(|(index, pair)| {
            write_tool_content(&format!("toolu_edit{index}"), pair[1], edit_content)
        })
        .collect();
    let bigedits: Vec<_> = words
        .windows(2)
        .filter(|pair| pair[0] == "bigedit")
        .enumerate()
        .map(|(index, pair)| {
            write_tool_content(
                &format!("toolu_bigedit{index}"),
                pair[1],
                &"x".repeat(70_000),
            )
        })
        .collect();
    if let (Some(start), Some(end)) = (prompt.find("<rutas>"), prompt.find("</rutas>"))
        && start < end
    {
        let block = &prompt[start + "<rutas>".len()..end];
        let first_route = block.lines().map(str::trim).find(|l| !l.is_empty());
        let reply = if prompt.contains("recorrido-vacio") || first_route.is_none() {
            r#"{"paradas":[]}"#.to_string()
        } else if let Some(route) = first_route {
            format!(
                r#"{{"paradas":[{{"titulo":"El cambio","explicacion":"Toca ese archivo.","etiqueta":"clave","fragmentos":[{{"ruta":"{route}","desde":1,"hasta":2}}]}}]}}"#
            )
        } else {
            r#"{"paradas":[]}"#.to_string()
        };
        stream.text(&reply, 64)?;
        stream.result(&reply, &json!([]))?;
        return Ok(0);
    }
    // Los turnos auxiliares llevan un preámbulo delante: se busca en todas las líneas (incluso con '+' en un diff).
    let fixed = prompt
        .lines()
        .find_map(|line| {
            let line = line.strip_prefix('+').unwrap_or(line);
            line.strip_prefix("FAKE-RESPUESTA:")
        })
        .map(str::trim);
    if let Some(reply) = audit_reply(prompt) {
        stream.text(reply, 64)?;
        stream.result(reply, &json!([]))?;
        Ok(0)
    } else if let Some(reply) = fixed {
        stream.text(reply, 64)?;
        stream.result(reply, &json!([]))?;
        Ok(0)
    } else if let Some(path) = quoted_path(prompt) {
        run_tools(&mut stream, args, &[write_tool("toolu_retry", &path)])
    } else if !bigedits.is_empty() {
        run_tools(&mut stream, args, &bigedits)
    } else if !edits.is_empty() {
        run_tools(&mut stream, args, &edits)
    } else if has("mention") {
        mention(&mut stream, args)
    } else if has("context") {
        let native = if loads_project(args) {
            fs::read_to_string("CLAUDE.md").unwrap_or_default()
        } else {
            String::new()
        };
        let reply = format!("{context}\nNativo: {native}");
        stream.text(&reply, 64)?;
        stream.result(&reply, &json!([]))?;
        Ok(0)
    } else if has("anota") {
        let reply = orquesta::annotate(server.as_ref())?;
        stream.text(&reply, 64)?;
        stream.result(&reply, &json!([]))?;
        Ok(0)
    } else if has("args") {
        let reply = args.join(" ");
        stream.text(&reply, 64)?;
        stream.result(&reply, &json!([]))?;
        Ok(0)
    } else if has("mcp") {
        let names = option(args, "--mcp-config")
            .map(crate::mcp_client::names_in)
            .unwrap_or_default();
        let reply = crate::mcp_client::names_reply(names);
        stream.text(&reply, 64)?;
        stream.result(&reply, &json!([]))?;
        Ok(0)
    } else if has("edit2") {
        run_tools(
            &mut stream,
            args,
            &[
                write_tool("toolu_a1", "a1.txt"),
                write_tool("toolu_a2", "a2.txt"),
            ],
        )
    } else if let Some(index) = words.iter().position(|word| *word == "bash") {
        let command = words[index + 1..].join(" ");
        run_tools(
            &mut stream,
            args,
            &[("toolu_bash".to_owned(), "Bash", json!({"command": command}))],
        )
    } else if has("empuja") {
        run_tools(
            &mut stream,
            args,
            &[(
                "toolu_push".to_owned(),
                "Bash",
                json!({"command": "git push origin main"}),
            )],
        )
    } else if has("cut") {
        cut(&mut stream, args)
    } else if has("auth-error") {
        auth_error(&mut stream)
    } else if has("usage-limit") {
        usage_limit(&mut stream)
    } else if has("crash") {
        stream.delta("Empezando")?;
        Ok(3)
    } else if has("denied") {
        denied(&mut stream)
    } else if has("tool") {
        tool(&mut stream)
    } else if has("plan") {
        run_tools(&mut stream, args, &plan())
    } else if has("slow") {
        slow(&mut stream, steer_rx.as_ref())
    } else if has("demora") {
        demora(&mut stream, steer_rx.as_ref())
    } else if has("diagrama-roto") {
        let reply = "```mermaid\nesto no es mermaid ((\n```";
        stream.text(reply, 6)?;
        stream.result(reply, &json!([]))?;
        Ok(0)
    } else if has("diagrama") {
        let reply = "```mermaid\ngraph TD; A-->B;\n```";
        stream.text(reply, 6)?;
        stream.result(reply, &json!([]))?;
        Ok(0)
    } else if let Some(count) = words
        .windows(2)
        .find(|pair| pair[0] == "stream")
        .and_then(|pair| pair[1].parse().ok())
    {
        many(&mut stream, count)
    } else if has("eco") {
        let reply = prompt.trim();
        stream.text(reply, 64)?;
        stream.result(reply, &json!([]))?;
        Ok(0)
    } else {
        let reply = format!("Turno {turn}. Recibí: {}", prompt.trim());
        stream.text(&reply, 6)?;
        stream.result(&reply, &json!([]))?;
        Ok(0)
    }
}
