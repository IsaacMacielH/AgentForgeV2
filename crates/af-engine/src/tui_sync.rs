//! Sincronización al cerrar una TUI reanudada de Claude o Codex (PP-08): lo hablado en la terminal
//! se reimporta al transcript desde el JSONL de la sesión, solo desde el desplazamiento anotado al
//! abrirla. Nunca se escribe nada en la pseudoterminal por este camino.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde_json::Value;

/// Tope de lectura al sincronizar, en bytes.
pub(crate) const MAX_SYNC_BYTES: u64 = 2 * 1024 * 1024;
/// Tope de turnos importados por cierre.
pub(crate) const MAX_SYNC_TURNS: usize = 50;

/// Un turno de texto recuperado de la sesión en terminal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ImportedTurn {
    /// Lo que dijo la persona en la TUI, si dijo algo en lo leído.
    pub user_text: String,
    /// Lo que respondió el asistente, en un solo texto por turno humano.
    pub assistant_text: String,
}

/// De qué familia es el JSONL que se lee.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SyncSource {
    /// Claude guarda su sesión en ~/.claude/projects.
    Claude,
    /// Codex guarda el rollout del hilo bajo $CODEX_HOME/sessions.
    Codex,
}

/// Lo que hay que releer al cerrar una TUI concreta.
#[derive(Debug, Clone)]
pub(crate) struct TuiSyncState {
    /// La familia del JSONL.
    pub source: SyncSource,
    /// El archivo JSONL, ya en este lado (Windows).
    pub path: PathBuf,
    /// Desplazamiento en bytes anotado antes de abrir la TUI.
    pub offset: u64,
    /// Si Claude corría en WSL, la distro de la que traer la copia antes de leer.
    pub claude_distro: Option<String>,
    /// La carpeta visible de WSL, para nombrar el proyecto de Claude al traer la copia.
    pub claude_visible_cwd: String,
    /// El id de la sesión de Claude, al traer la copia desde WSL.
    pub claude_session: String,
}

impl TuiSyncState {
    /// Lee lo añadido desde el desplazamiento. Sin líneas nuevas, truncado o con otro formato
    /// devuelve None: quien llama emite entonces el aviso honesto de siempre.
    pub(crate) async fn load_turns(&self) -> Option<Vec<ImportedTurn>> {
        if let Some(distro) = &self.claude_distro {
            crate::session_files::bring_claude_session_to_windows(
                distro,
                &self.claude_visible_cwd,
                &self.claude_session,
            )
            .await;
        }
        let chunk = read_appended(&self.path, self.offset).await?;
        let turns = extract_appended_turns(self.source, &chunk);
        if turns.is_empty() { None } else { Some(turns) }
    }
}

/// Sanea la orden preparada: fuera todo carácter de control (cubren < 0x20, 0x7F y los C1) y
/// recortada. Sin nada que valga, None. Jamás lleva CR ni LF: no ejecuta nada a ciegas.
pub(crate) fn sanitize_suggested_command(raw: &str) -> Option<String> {
    let cleaned: String = raw.chars().filter(|c| !c.is_control()).collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_owned())
    }
}

/// El tamaño actual de un archivo, si existe: el desplazamiento a anotar al abrir la TUI.
pub(crate) fn offset_of(path: &Path) -> Option<u64> {
    let metadata = std::fs::metadata(path).ok()?;
    metadata.is_file().then_some(metadata.len())
}

#[cfg(test)]
/// Lo añadido a `file` desde `offset`, con el tope de lectura. None si el archivo es más corto
/// que el desplazamiento o el byte anterior no es LF (la sesión se reescribió: compact en la TUI),
/// que es la señal de caer al aviso honesto sin importar nada.
pub(crate) fn appended_slice(file: &[u8], offset: u64) -> Option<&[u8]> {
    let offset = usize::try_from(offset).ok()?;
    if file.len() < offset {
        return None;
    }
    if offset > 0 && file[offset - 1] != b'\n' {
        return None;
    }
    let end = offset
        .saturating_add(usize::try_from(MAX_SYNC_BYTES).ok()?)
        .min(file.len());
    Some(&file[offset..end])
}

/// Lee de disco lo mismo que decide appended_slice, sin cargar el archivo entero.
async fn read_appended(path: &Path, offset: u64) -> Option<Vec<u8>> {
    let len = offset_of(path)?;
    if len < offset {
        return None;
    }
    let mut file = File::open(path).ok()?;
    if offset > 0 {
        file.seek(SeekFrom::Start(offset - 1)).ok()?;
        let mut previous = [0_u8; 1];
        file.read_exact(&mut previous).ok()?;
        if previous[0] != b'\n' {
            return None;
        }
    }
    file.seek(SeekFrom::Start(offset)).ok()?;
    let want = MAX_SYNC_BYTES.min(len - offset);
    let mut chunk = vec![0_u8; usize::try_from(want).ok()?];
    file.read_exact(&mut chunk).ok()?;
    Some(chunk)
}

/// $CODEX_HOME, o ~/.codex en su defecto.
fn codex_home() -> Option<PathBuf> {
    if let Some(home) = std::env::var_os("CODEX_HOME").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(home));
    }
    for var in ["USERPROFILE", "HOME"] {
        if let Some(home) = std::env::var_os(var).filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(home).join(".codex"));
        }
    }
    None
}

/// Un id de hilo sirve para buscar su rollout solo si no puede ser una ruta.
fn plausible_thread_id(thread_id: &str) -> bool {
    !thread_id.is_empty()
        && thread_id.len() <= 128
        && thread_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Busca bajo `sessions` el rollout cuyo nombre contiene el id del hilo; si hay varios, el más
/// reciente. Es el respaldo de la precisión 1 cuando thread.path no llegó guardado en memoria.
pub(crate) fn find_codex_rollout_in(sessions: &Path, thread_id: &str) -> Option<PathBuf> {
    if !plausible_thread_id(thread_id) {
        return None;
    }
    let mut newest: Option<(SystemTime, PathBuf)> = None;
    let mut stack = vec![sessions.to_path_buf()];
    let mut visited = 0_usize;
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > 20_000 {
                break;
            }
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|ext| ext == "jsonl")
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.contains(thread_id))
            {
                let modified = std::fs::metadata(&path)
                    .and_then(|m| m.modified())
                    .unwrap_or(SystemTime::UNIX_EPOCH);
                if newest.as_ref().is_none_or(|(at, _)| modified > *at) {
                    newest = Some((modified, path));
                }
            }
        }
    }
    newest.map(|(_, path)| path)
}

/// El rollout de un hilo: primero la ruta que trajo thread.path (precisión 1, guardada con la
/// sesión en memoria), y si no, la búsqueda bajo $CODEX_HOME/sessions.
pub(crate) fn find_codex_rollout(thread_id: &str, captured: Option<&Path>) -> Option<PathBuf> {
    if let Some(path) = captured
        && path.is_file()
    {
        return Some(path.to_path_buf());
    }
    let home = codex_home()?;
    find_codex_rollout_in(&home.join("sessions"), thread_id)
}

/// Lo que una línea del JSONL aporta a un turno importado.
enum Parsed {
    User(String),
    Assistant(String),
    Ignore,
}

/// Turnos de texto de lo añadido, hasta el tope. Las líneas que no se entiendan se ignoran.
pub(crate) fn extract_appended_turns(source: SyncSource, appended: &[u8]) -> Vec<ImportedTurn> {
    let text = String::from_utf8_lossy(appended);
    let values: Vec<Value> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|value| value.is_object())
        .collect();
    let parsed: Vec<Parsed> = match source {
        SyncSource::Claude => values.iter().map(claude_line).collect(),
        SyncSource::Codex => codex_lines(&values),
    };
    let mut turns = build_turns(parsed);
    turns.truncate(MAX_SYNC_TURNS);
    turns
}

/// Une lo parseado: cada texto del usuario abre turno y los del asistente seguidos se juntan en
/// uno solo, por turno humano.
fn build_turns(parsed: Vec<Parsed>) -> Vec<ImportedTurn> {
    fn finish(current: &mut Option<ImportedTurn>, turns: &mut Vec<ImportedTurn>) {
        if let Some(turn) = current.take()
            && (!turn.user_text.is_empty() || !turn.assistant_text.is_empty())
        {
            turns.push(turn);
        }
    }
    let mut turns = Vec::new();
    let mut current: Option<ImportedTurn> = None;
    for line in parsed {
        match line {
            Parsed::Ignore => {}
            Parsed::User(text) => {
                let text = text.trim();
                if text.is_empty() {
                    continue;
                }
                finish(&mut current, &mut turns);
                current = Some(ImportedTurn {
                    user_text: text.to_owned(),
                    assistant_text: String::new(),
                });
            }
            Parsed::Assistant(text) => {
                let text = text.trim();
                if text.is_empty() {
                    continue;
                }
                let turn = current.get_or_insert_with(|| ImportedTurn {
                    user_text: String::new(),
                    assistant_text: String::new(),
                });
                if turn.assistant_text.is_empty() {
                    turn.assistant_text.push_str(text);
                } else {
                    turn.assistant_text.push('\n');
                    turn.assistant_text.push_str(text);
                }
            }
        }
    }
    finish(&mut current, &mut turns);
    turns
}

/// Los bloques de texto de un contenido de mensaje: un string tal cual o los bloques text de un
/// array, unidos con salto. Lo demás (pensamiento, herramientas) no es conversación.
fn text_blocks(content: Option<&Value>) -> Option<String> {
    match content {
        Some(Value::String(text)) => Some(text.clone()),
        Some(Value::Array(blocks)) => {
            let texts: Vec<&str> = blocks
                .iter()
                .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect();
            if texts.is_empty() {
                None
            } else {
                Some(texts.join("\n"))
            }
        }
        _ => None,
    }
}

fn claude_line(value: &Value) -> Parsed {
    match value.get("type").and_then(Value::as_str) {
        Some("user") => {
            if value.get("isMeta").and_then(Value::as_bool) == Some(true) {
                return Parsed::Ignore;
            }
            let content = value.pointer("/message/content");
            if let Some(Value::Array(blocks)) = content
                && blocks
                    .iter()
                    .any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result"))
            {
                return Parsed::Ignore;
            }
            text_blocks(content).map_or(Parsed::Ignore, Parsed::User)
        }
        Some("assistant") => {
            text_blocks(value.pointer("/message/content")).map_or(Parsed::Ignore, Parsed::Assistant)
        }
        _ => Parsed::Ignore,
    }
}

fn codex_event_line(value: &Value) -> Parsed {
    if value.get("type").and_then(Value::as_str) != Some("event_msg") {
        return Parsed::Ignore;
    }
    let payload = value.get("payload");
    let text = payload
        .and_then(|p| p.get("message"))
        .and_then(Value::as_str);
    match payload.and_then(|p| p.get("type")).and_then(Value::as_str) {
        Some("user_message") => text.map_or(Parsed::Ignore, |t| Parsed::User(t.to_owned())),
        Some("agent_message") => text.map_or(Parsed::Ignore, |t| Parsed::Assistant(t.to_owned())),
        _ => Parsed::Ignore,
    }
}

fn codex_response_line(value: &Value) -> Parsed {
    if value.get("type").and_then(Value::as_str) != Some("response_item") {
        return Parsed::Ignore;
    }
    let payload = value.get("payload");
    if payload.and_then(|p| p.get("type")).and_then(Value::as_str) != Some("message") {
        return Parsed::Ignore;
    }
    let role = payload.and_then(|p| p.get("role")).and_then(Value::as_str);
    let content = payload.and_then(|p| p.get("content"));
    let text = match content {
        Some(Value::String(text)) => Some(text.clone()),
        Some(Value::Array(blocks)) => {
            let wanted: &[&str] = match role {
                Some("assistant") => &["output_text", "text"],
                _ => &["input_text", "text"],
            };
            let texts: Vec<&str> = blocks
                .iter()
                .filter(|block| {
                    wanted.contains(&block.get("type").and_then(Value::as_str).unwrap_or(""))
                })
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect();
            if texts.is_empty() {
                None
            } else {
                Some(texts.join("\n"))
            }
        }
        _ => None,
    };
    match (role, text) {
        (Some("user"), Some(text)) => Parsed::User(text),
        (Some("assistant"), Some(text)) => Parsed::Assistant(text),
        _ => Parsed::Ignore,
    }
}

fn codex_lines(values: &[Value]) -> Vec<Parsed> {
    // El rollout trae cada mensaje dos veces: como event_msg legible y como response_item.
    // Si hay eventos legibles, esos mandan y lo demás no duplica.
    let events: Vec<Parsed> = values.iter().map(codex_event_line).collect();
    if events.iter().any(|line| !matches!(line, Parsed::Ignore)) {
        return events;
    }
    values.iter().map(codex_response_line).collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn chunk(lines: &[Value]) -> Vec<u8> {
        let mut text = String::new();
        for line in lines {
            text.push_str(&line.to_string());
            text.push('\n');
        }
        text.into_bytes()
    }

    fn turn(user: &str, assistant: &str) -> ImportedTurn {
        ImportedTurn {
            user_text: user.to_owned(),
            assistant_text: assistant.to_owned(),
        }
    }

    #[test]
    fn extracts_appended_claude_and_codex_jsonl_turns_from_byte_offset() {
        let claude_before =
            chunk(&[json!({"type": "user", "message": {"role": "user", "content": "antes"}})]);
        let offset = claude_before.len() as u64;
        let mut file = claude_before;
        file.extend(chunk(&[
            json!({"type": "user", "message": {"role": "user", "content": [
                {"type": "text", "text": "hola en terminal"}
            ]}}),
            json!({"type": "assistant", "message": {"role": "assistant", "content": [
                {"type": "thinking", "thinking": "pensando"},
                {"type": "text", "text": "respuesta "},
                {"type": "tool_use", "id": "t1", "name": "Read", "input": {}}
            ]}}),
            json!({"type": "assistant", "message": {"role": "assistant", "content": [
                {"type": "text", "text": "segunda parte"}
            ]}}),
            json!({"type": "user", "message": {"role": "user", "content": "gracias"}}),
            json!({"type": "assistant", "message": {"role": "assistant", "content": [
                {"type": "text", "text": "de nada"}
            ]}}),
        ]));
        let appended = appended_slice(&file, offset).expect("desplazamiento válido");
        assert_eq!(
            extract_appended_turns(SyncSource::Claude, appended),
            vec![
                turn("hola en terminal", "respuesta\nsegunda parte"),
                turn("gracias", "de nada"),
            ]
        );

        let codex = chunk(&[
            json!({"type": "session_meta", "payload": {"id": "hilo-1"}}),
            json!({"type": "event_msg", "payload": {"type": "user_message", "message": "pregunta codex"}}),
            json!({"type": "event_msg", "payload": {"type": "agent_message", "message": "respuesta codex"}}),
            json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": "duplicada que no debe salir"}
            ]}}),
        ]);
        assert_eq!(
            extract_appended_turns(SyncSource::Codex, &codex),
            vec![turn("pregunta codex", "respuesta codex")]
        );
    }

    #[test]
    fn malformed_or_unknown_jsonl_lines_are_ignored_safely() {
        let mut text = String::from("no es json\n[]\n{\"type\":\"system\"}\n");
        text.push_str(&String::from_utf8_lossy(&chunk(&[
            json!({"type": "user"}),
            json!({"type": "future_line", "message": {"content": "ruido"}}),
            json!({"type": "user", "message": {"role": "user", "content": "vale"}}),
            json!({"type": "assistant", "message": {"role": "assistant", "content": [
                {"type": "text", "text": "entendido"}
            ]}}),
        ])));
        assert_eq!(
            extract_appended_turns(SyncSource::Claude, text.as_bytes()),
            vec![turn("vale", "entendido")]
        );
    }

    #[test]
    fn initial_command_strips_newlines_and_control_chars() {
        assert_eq!(
            sanitize_suggested_command("/config\r\n\u{7f}\u{1} privada\t"),
            Some("/config privada".to_owned())
        );
        assert_eq!(
            sanitize_suggested_command("/config\u{85}"),
            Some("/config".to_owned())
        );
        assert_eq!(sanitize_suggested_command(" \r\n\t "), None);
        assert_eq!(sanitize_suggested_command(""), None);
    }

    #[test]
    fn a_truncated_jsonl_falls_back_to_the_notice() {
        // Archivo más corto que el desplazamiento, o desplazamiento a mitad de línea:
        // la señal None es la que el motor convierte en el aviso honesto de siempre.
        assert_eq!(appended_slice(b"abc", 10), None);
        assert_eq!(appended_slice(b"abc", 2), None);
        assert_eq!(appended_slice(b"a\nb\n", 2), Some(&b"b\n"[..]));
        assert_eq!(appended_slice(b"", 0), Some(&b""[..]));
    }

    #[test]
    fn tool_results_are_not_imported_as_user_messages() {
        let data = chunk(&[
            json!({"type": "user", "message": {"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": "t1", "content": "salida de herramienta"}
            ]}}),
            json!({"type": "user", "isMeta": true, "message": {"role": "user", "content": "recordatorio interno"}}),
            json!({"type": "user", "message": {"role": "user", "content": [
                {"type": "text", "text": "texto real"}
            ]}}),
            json!({"type": "assistant", "message": {"role": "assistant", "content": [
                {"type": "text", "text": "vale"}
            ]}}),
        ]);
        assert_eq!(
            extract_appended_turns(SyncSource::Claude, &data),
            vec![turn("texto real", "vale")]
        );
    }

    #[test]
    fn codex_response_items_are_used_when_no_event_messages() {
        let data = chunk(&[
            json!({"type": "response_item", "payload": {"type": "message", "role": "developer", "content": [
                {"type": "input_text", "text": "instrucciones internas"}
            ]}}),
            json!({"type": "response_item", "payload": {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": "pregunta"}
            ]}}),
            json!({"type": "response_item", "payload": {"type": "message", "role": "assistant", "content": [
                {"type": "output_text", "text": "respuesta"}
            ]}}),
        ]);
        assert_eq!(
            extract_appended_turns(SyncSource::Codex, &data),
            vec![turn("pregunta", "respuesta")]
        );
    }
}
