//! Orquestar y trabajar, igual en los cuatro dialectos: cada uno solo dice dónde está su servidor MCP.
//!
//! | En el prompt | Qué hace |
//! |---|---|
//! | `orquesta [<json>]` | una lista de llamadas `{"tool": …, "arguments": …}` a AgentForge, en orden. `"$N"` es el `task_id` que devolvió la llamada `N`, empezando en 1. Responde con lo que devolvió cada una |
//! | el prompt de un worker | entrega `submit_result` y sigue con el encargo como si fuera el prompt |
//! | `<agentforge-tareas>` al principio | «Despertado.» y el prompt: los resultados nunca se leen como guion. Si dicen `espera-despertar`, tarda 4 s |
//! | `Eres @<nombre>` al principio | primer turno de un worker de un hormiguero. Publica `@coordinator listo: <encargo>` con `post_message` y responde «Publicado.» |
//! | `<agentforge-anthill>` al principio | «Despertado.»: el aviso del motor nunca se lee como guion |
//! | `Eres el narrador` al principio | primer turno del narrador de un hormiguero (AH-20): lee el tablero y publica la vista fija. En el título del enjambre: `calla` (no publica nada: «Sin publicar.»), `vista-mala` (publica un JSON roto), `espera <ms>` (tarda antes). Responde «Vista publicada.» |
//! | `<agentforge-anthill>` con el grupo «narrador» | el narrador despierto (AH-20): lee el tablero, publica la vista fija y responde «Despertado.» |
//!
//! En el encargo de un worker:
//!
//! | Palabra | Qué hace |
//! |---|---|
//! | `no-entrega` | no llama a `submit_result` |
//! | `falla` | entrega con `status: failed` |
//! | `delega` | intenta antes `delegate_task` por su CLI |
//! | `delega-directo` | lee su token y pide `delegate_task` al núcleo por el pipe, como un agente que se salta su CLI |
//! | `espera <ms>` | espera antes de entregar |
//!
//! En el encargo de un worker de un hormiguero:
//!
//! | Palabra | Qué hace |
//! |---|---|
//! | `calla` | no publica nada |
//! | `usage-limit` | no publica: su turno falla por límite de uso, como el escenario de la CLI |
//! | `espera <ms>` | espera antes de publicar |
//! | `guion [<json>]` | ejecuta esas llamadas en lugar de publicar, como `orquesta` |
//! | `publica-vista` | pide `publish_view` al núcleo por el pipe, como un agente que se salta su CLI: el motor se lo niega (E38, AH-20) |

use std::fs::OpenOptions;
use std::io::{self, BufRead, BufReader, Write};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

use crate::mcp_client::{Mcp, env_of};

const WORKER: &str = "Eres un worker de AgentForge";
const BRIEF: &str = "Encargo:\n";

/// Qué pide el prompt.
enum Turn<'a> {
    /// Lo de siempre.
    Plain(&'a str),
    /// Llamadas a AgentForge, en JSON.
    Orchestrate(&'a str),
    /// El encargo de un worker.
    Worker(&'a str),
    /// El primer turno de un worker de un hormiguero, con su encargo.
    AnthillWorker(&'a str),
    /// El primer turno del narrador de un hormiguero, con el título del enjambre en el aviso (AH-20).
    AnthillNarrator(&'a str),
}

/// Lo que sigue tras mirar el prompt.
pub enum Next<'a> {
    /// Responder esto y terminar el turno.
    Reply(String),
    /// Seguir con este texto, como siempre.
    Go(&'a str),
}

/// Una llamada a AgentForge que hizo el turno, con lo que respondió: la que enseña un dialecto que cuenta sus
/// herramientas en su flujo (el de Claude Code).
pub struct Call {
    /// El nombre de la herramienta, sin prefijo.
    pub tool: String,
    /// Sus argumentos.
    pub arguments: Value,
    /// Lo que respondió.
    pub text: String,
    /// Si respondió con un error.
    pub failed: bool,
}

/// Orquesta, trabaja o despierta. Lo demás sigue su guion de siempre.
pub fn handle<'a>(server: Option<&Value>, text: &'a str) -> io::Result<Next<'a>> {
    handle_traced(server, text, &mut Vec::new())
}

/// Como [`handle`], y apunta en `trace` cada llamada que hizo a AgentForge.
pub fn handle_traced<'a>(
    server: Option<&Value>,
    text: &'a str,
    trace: &mut Vec<Call>,
) -> io::Result<Next<'a>> {
    // Los resultados y los avisos del motor son datos: nunca se leen como un guion.
    if text.trim_start().starts_with("<agentforge-tareas>") {
        if text.contains("espera-despertar") {
            thread::sleep(Duration::from_secs(4));
        }
        return Ok(Next::Reply(format!("Despertado. {text}")));
    }
    if text.trim_start().starts_with("<agentforge-anthill>") {
        // El narrador despierta como los demás, pero su turno lee el tablero y publica la vista
        // fija (AH-20): su servidor solo trae el grupo «narrador», y el aviso no lleva el título
        // con sus palabras.
        if narrador_server(server) {
            anthill_narrator_turn(server, VISTA_FIJA, trace)?;
        }
        return Ok(Next::Reply("Despertado.".to_owned()));
    }
    Ok(match classify(text) {
        Turn::Orchestrate(calls) => Next::Reply(orchestrate(server, calls, trace)?),
        Turn::Worker(brief) => {
            work(server, brief)?;
            Next::Go(brief)
        }
        // Un encargo con `usage-limit` sigue como un prompt cualquiera: el escenario de la CLI hace fallar el turno.
        Turn::AnthillWorker(brief)
            if brief.split_whitespace().any(|word| word == "usage-limit") =>
        {
            Next::Go(brief)
        }
        Turn::AnthillWorker(brief) => Next::Reply(anthill_worker(server, brief, trace)?),
        Turn::AnthillNarrator(text) => Next::Reply(anthill_narrator(server, text, trace)?),
        Turn::Plain(text) => Next::Go(text),
    })
}

/// Lo que pide un prompt, ya sin el bloque de contexto.
fn classify(text: &str) -> Turn<'_> {
    // El primer prompt del narrador empieza con sus reglas: «Eres el narrador de…» (AH-20).
    if text.trim_start().starts_with("Eres el narrador") {
        return Turn::AnthillNarrator(text);
    }
    // El primer prompt de un worker de un hormiguero empieza con sus reglas: «Eres @parser, …».
    if let Some(brief) = anthill_brief(text) {
        return Turn::AnthillWorker(brief);
    }
    if text.contains(WORKER)
        && let Some((_, brief)) = text.split_once(BRIEF)
    {
        return Turn::Worker(brief.trim());
    }
    if let Some(calls) = calls_after(text, "orquesta [") {
        return Turn::Orchestrate(calls);
    }
    Turn::Plain(text)
}

/// Las llamadas de `<marca> [<json>]`, desde el corchete.
fn calls_after<'a>(text: &'a str, marker: &str) -> Option<&'a str> {
    let (_, rest) = text.split_once(marker)?;
    Some(text[text.len() - rest.len() - 1..].trim())
}

/// El encargo de un worker de un hormiguero, si el prompt es su primer turno: lo que hay entre la
/// línea que acaba en `):` y `</agentforge-anthill>`.
fn anthill_brief(text: &str) -> Option<&str> {
    if !text.trim_start().starts_with("Eres @") {
        return None;
    }
    let body = match text.find("</agentforge-anthill>") {
        Some(end) => &text[..end],
        None => text,
    };
    let mut offset = 0;
    for line in body.split_inclusive('\n') {
        if line.trim_end().ends_with("):") {
            return Some(body[offset + line.len()..].trim());
        }
        offset += line.len();
    }
    Some(body.trim())
}

/// Sustituye `"$N"` por el `task_id` de la llamada `N`.
fn resolve(value: &Value, ids: &[String]) -> Value {
    match value {
        Value::String(text) => text
            .strip_prefix('$')
            .and_then(|n| n.parse::<usize>().ok())
            .and_then(|n| ids.get(n.checked_sub(1)?))
            .map_or_else(|| value.clone(), |id| json!(id)),
        Value::Array(list) => Value::Array(list.iter().map(|item| resolve(item, ids)).collect()),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(key, item)| (key.clone(), resolve(item, ids)))
                .collect(),
        ),
        _ => value.clone(),
    }
}

/// Hace las llamadas, las apunta en `trace` y devuelve lo que respondió cada una, una por línea.
fn orchestrate(server: Option<&Value>, calls: &str, trace: &mut Vec<Call>) -> io::Result<String> {
    let Some(server) = server.filter(|server| !server.is_null()) else {
        return Ok("Sin el servidor agentforge.".to_owned());
    };
    let calls: Vec<Value> = serde_json::from_str(calls).map_err(io::Error::other)?;
    let mut mcp = Mcp::spawn(server)?;
    let mut ids = Vec::new();
    let mut lines = Vec::new();
    for call in &calls {
        let tool = call.get("tool").and_then(Value::as_str).unwrap_or_default();
        let arguments = resolve(call.get("arguments").unwrap_or(&json!({})), &ids);
        let (text, failed) = mcp.call(tool, &arguments)?;
        let id = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| value.get("task_id")?.as_str().map(str::to_owned))
            .unwrap_or_default();
        ids.push(id);
        lines.push(format!(
            "{tool}{}: {text}",
            if failed { " (error)" } else { "" }
        ));
        trace.push(Call {
            tool: tool.to_owned(),
            arguments,
            text,
            failed,
        });
    }
    Ok(lines.join("\n"))
}

/// Pide `delegate_task` al núcleo con el token del servidor, sin pasar por `af-mcp`.
fn delegate_directly(server: &Value) -> io::Result<String> {
    let token = env_of(server, "AF_BRIDGE_TOKEN").unwrap_or_default();
    let pipe = server
        .pointer("/args/1")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mut connection = OpenOptions::new().read(true).write(true).open(pipe)?;
    let request = json!({"id": 1, "command": {
        "type": "orchestrate", "token": token, "tool": "delegate_task",
        "arguments": json!({"prompt": "una tarea de un worker"}).to_string(),
    }});
    writeln!(connection, "{request}")?;
    connection.flush()?;
    let mut answer = String::new();
    BufReader::new(connection).read_line(&mut answer)?;
    let answer: Value = serde_json::from_str(&answer).map_err(io::Error::other)?;
    Ok(answer
        .pointer("/result/texto")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned())
}

/// Pide `publish_view` al núcleo con el token del servidor, sin pasar por `af-mcp`: como
/// `delegate_directly`, para comprobar que el motor se la niega a quien no es el narrador (E38,
/// AH-20).
fn publish_view_directly(server: &Value) -> io::Result<String> {
    let token = env_of(server, "AF_BRIDGE_TOKEN").unwrap_or_default();
    let pipe = server
        .pointer("/args/1")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mut connection = OpenOptions::new().read(true).write(true).open(pipe)?;
    let request = json!({"id": 1, "command": {
        "type": "orchestrate", "token": token, "tool": "publish_view",
        "arguments": json!({"view": "{}"}).to_string(),
    }});
    writeln!(connection, "{request}")?;
    connection.flush()?;
    let mut answer = String::new();
    BufReader::new(connection).read_line(&mut answer)?;
    let answer: Value = serde_json::from_str(&answer).map_err(io::Error::other)?;
    Ok(answer
        .pointer("/result/texto")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned())
}

/// Escribe una nota en el proyecto con `knowledge_write` (OC-33) y devuelve lo que respondió.
pub fn annotate(server: Option<&Value>) -> io::Result<String> {
    let Some(server) = server.filter(|server| !server.is_null()) else {
        return Ok("Sin el servidor agentforge.".to_owned());
    };
    let mut mcp = Mcp::spawn(server)?;
    let (text, failed) = mcp.call(
        "knowledge_write",
        &json!({"type": "note", "title": "Nota del agente", "text": "hecha por fake-agent"}),
    )?;
    Ok(format!(
        "knowledge_write{}: {text}",
        if failed { " (error)" } else { "" }
    ))
}

/// Lo que hace un worker de un hormiguero en su primer turno: publica su resultado en el tablero.
fn anthill_worker(
    server: Option<&Value>,
    brief: &str,
    trace: &mut Vec<Call>,
) -> io::Result<String> {
    let words: Vec<&str> = brief.split_whitespace().collect();
    let has = |word: &str| words.contains(&word);
    if let Some(ms) = words
        .windows(2)
        .find(|pair| pair[0] == "espera")
        .and_then(|pair| pair[1].parse().ok())
    {
        thread::sleep(Duration::from_millis(ms));
    }
    if let Some(calls) = calls_after(brief, "guion [") {
        return orchestrate(server, calls, trace);
    }
    if has("calla") {
        return Ok("Sin publicar.".to_owned());
    }
    // AH-20: como `delega-directo`, se salta `af-mcp` y pide `publish_view` al núcleo por el
    // pipe: el motor se lo niega, porque no es el narrador (E38).
    if has("publica-vista") {
        let Some(server) = server.filter(|server| !server.is_null()) else {
            return Ok("Sin el servidor agentforge.".to_owned());
        };
        return Ok(format!("Publicar vista: {}", publish_view_directly(server)?));
    }
    let Some(server) = server.filter(|server| !server.is_null()) else {
        return Ok("Sin el servidor agentforge.".to_owned());
    };
    let mut mcp = Mcp::spawn(server)?;
    let (text, failed) = mcp.call(
        "post_message",
        &json!({"text": format!("@coordinator listo: {brief}")}),
    )?;
    Ok(if failed {
        format!("No publicado: {text}")
    } else {
        "Publicado.".to_owned()
    })
}

/// La vista fija que publica el narrador de `fake-agent` (AH-20), tal cual la espera la ficha.
const VISTA_FIJA: &str = r#"{"objetivo":{"titulo":"Prueba","linea":"lo que pidió el usuario"},"resumen":"Vista de prueba: un hilo con su tramo, una atención, un hito y un riesgo.","hilos":[{"id":"hilo-1","titulo":"Primer hilo","objetivo":"hacer la prueba","ahora":"espera","estado":"activo","tramos":["tramo-1"]}],"tramos":[{"id":"tramo-1","titulo":"Tramo de prueba","responsables":["parser"],"estado":"activo","nota":"publicó su encargo","refs":[{"seq":1}]}],"atencion":[{"id":"at-1","tipo":"aviso","gravedad":"baja","titulo":"Aviso de prueba","por_que":"para verlo pintado","refs":[{"miembro":"coordinator"}]}],"hitos":[{"id":"hito-1","texto":"Hito de prueba","refs":[{"seq":1}]}],"riesgos":[{"id":"riesgo-1","texto":"Riesgo de prueba","refs":[{"miembro":"coordinator"}]}]}"#;

/// Si el servidor del turno es el del narrador: su grupo de herramientas es «narrador» (AH-20).
fn narrador_server(server: Option<&Value>) -> bool {
    server.is_some_and(|server| {
        env_of(server, "AF_BRIDGE_TOOLS").is_some_and(|tools| {
            tools
                .split(',')
                .any(|tool| tool.trim() == "narrador")
        })
    })
}

/// Una palabra del texto, pelada de la puntuación que la rodea: el título del enjambre llega en el
/// aviso T7f entre comillas «…» y con su punto (AH-20).
fn pelada(word: &str) -> &str {
    word.trim_matches(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

/// Lo que hace el narrador en su primer turno (AH-20): lee el tablero entero y publica la vista
/// que le toca. Las palabras que lo guían van en el título del enjambre, que T7f le copia en el
/// prompt, así que se buscan en el texto entero.
fn anthill_narrator(
    server: Option<&Value>,
    text: &str,
    trace: &mut Vec<Call>,
) -> io::Result<String> {
    let words: Vec<&str> = text.split_whitespace().collect();
    let has = |word: &str| words.iter().any(|w| pelada(w) == word);
    if let Some(ms) = words
        .windows(2)
        .find(|pair| pelada(pair[0]) == "espera")
        .and_then(|pair| pelada(pair[1]).parse().ok())
    {
        thread::sleep(Duration::from_millis(ms));
    }
    if has("calla") {
        return Ok("Sin publicar.".to_owned());
    }
    // Con `vista-mala`, un JSON roto: el error lo pone el motor (E40), y responde igual.
    let view = if has("vista-mala") {
        r#"{"objetivo":"#
    } else {
        VISTA_FIJA
    };
    anthill_narrator_turn(server, view, trace)?;
    Ok("Vista publicada.".to_owned())
}

/// Lee el tablero entero y publica una vista: lo que hace el narrador en cualquiera de sus turnos
/// (AH-20). Lo que responde lo decide quien llama: «Vista publicada.» al empezar, «Despertado.»
/// cuando lo despierta un mensaje.
fn anthill_narrator_turn(
    server: Option<&Value>,
    view: &str,
    trace: &mut Vec<Call>,
) -> io::Result<()> {
    let Some(server) = server.filter(|server| !server.is_null()) else {
        return Ok(());
    };
    let mut mcp = Mcp::spawn(server)?;
    let (text, failed) = mcp.call("read_board", &json!({"since": 0, "limit": 200}))?;
    trace.push(Call {
        tool: "read_board".to_owned(),
        arguments: json!({"since": 0, "limit": 200}),
        text,
        failed,
    });
    let (text, failed) = mcp.call("publish_view", &json!({"view": view}))?;
    trace.push(Call {
        tool: "publish_view".to_owned(),
        arguments: json!({"view": view}),
        text,
        failed,
    });
    Ok(())
}

/// Lo que hace un worker antes de su encargo. Devuelve lo que anota.
fn work(server: Option<&Value>, brief: &str) -> io::Result<String> {
    let Some(server) = server.filter(|server| !server.is_null()) else {
        return Ok("Sin el servidor agentforge.".to_owned());
    };
    let words: Vec<&str> = brief.split_whitespace().collect();
    let has = |word: &str| words.contains(&word);
    let mut notes = Vec::new();
    if has("delega-directo") {
        notes.push(format!("delegar directo: {}", delegate_directly(server)?));
    }
    let mut mcp = Mcp::spawn(server)?;
    if has("delega") {
        let (text, failed) = mcp.call("delegate_task", &json!({"prompt": "otra tarea"}))?;
        notes.push(format!("delegar: {text} (error: {failed})"));
    }
    if let Some(ms) = words
        .windows(2)
        .find(|pair| pair[0] == "espera")
        .and_then(|pair| pair[1].parse().ok())
    {
        thread::sleep(Duration::from_millis(ms));
    }
    if !has("no-entrega") {
        let status = if has("falla") { "failed" } else { "completed" };
        let summary = format!("Hecho: {brief}. {}", notes.join(" "));
        let (text, _) = mcp.call(
            "submit_result",
            &json!({"summary": summary.trim(), "status": status}),
        )?;
        notes.push(format!("entrega: {text}"));
    }
    Ok(notes.join("\n"))
}
