//! Los modelos de Claude: no tiene comando para listarlos, así que se leen de `/model` en su TUI, en un PTY.
//!
//! Nunca se elige nada: `Enter` dentro del selector lo guardaría como predeterminado. Una pantalla de login,
//! tema o términos aborta sin pulsar nada. La confianza de la carpeta solo se acepta en la carpeta de sondeo.

use std::collections::HashSet;
use std::path::Path;
use std::time::Duration;

use af_core::model::ModeloInfo;
use af_process::{
    EnvAdditions, EnvSpec, Executable, IoMode, ProcessEvent, ProcessHandle, ProcessSpec, StdinMode,
    StdinSender, TargetOs,
};
use tokio::sync::mpsc;
use tokio::time::{Instant, timeout};

const COLS: u16 = 120;
const ROWS: u16 = 40;
const TOTAL: Duration = Duration::from_secs(60);
const STEP: Duration = Duration::from_secs(25);
const QUIET: Duration = Duration::from_millis(400);
const MAX_PRESSES: usize = 16;

/// Lo que nunca se contesta: la sesión la prepara el usuario.
const FORBIDDEN: [&str; 8] = [
    "Yes, I accept",
    "Make auto mode",
    "❯ Yes",
    "Choose the text style",
    "Let's get started.",
    "Select login method",
    "Claude account with subscription",
    "Anthropic Console account",
];
const TRUST: &str = "Quick safety check";
const READY: &str = "Claude Code v";
const SUGGESTION: &str = "Set the AI model";
const LIST_START: &str = "Select model";
const LIST_END: &str = "Enter to set as default";

fn contains(rows: &[String], anchor: &str) -> bool {
    rows.iter().any(|row| row.contains(anchor))
}

/// Las filas entre la última con `start` y la primera con `end` que le sigue, sin las vacías.
fn between(rows: &[String], start: &str, end: &str) -> Option<Vec<String>> {
    let first = rows.iter().rposition(|row| row.contains(start))?;
    let last = rows[first + 1..]
        .iter()
        .position(|row| row.contains(end))
        .map(|offset| first + 1 + offset)?;
    Some(
        rows[first + 1..last]
            .iter()
            .filter(|row| !row.trim().is_empty())
            .cloned()
            .collect(),
    )
}

/// «… +3 models»: hay filas fuera de la ventana.
fn has_hidden_rows(rows: &[String]) -> bool {
    rows.iter().any(|row| {
        row.trim()
            .strip_prefix('…')
            .is_some_and(|rest| rest.trim_start().starts_with('+') && rest.contains("model"))
    })
}

fn without_cursor(row: &str) -> &str {
    row.trim_start_matches(|c: char| c.is_whitespace() || "›❯>↑↓".contains(c))
}

/// `❯ 2.  Opus 5.5 ✔   For complex work…`. «Default» es un alias y no se devuelve. El id se deduce del nombre
/// (`Opus 5.5` → `claude-opus-5-5`): un nombre que no se pueda traducir así no se ofrece.
fn parse_row(row: &str) -> Option<ModeloInfo> {
    let row = without_cursor(row);
    let digits = row.bytes().take_while(u8::is_ascii_digit).count();
    if digits == 0 || digits > 3 {
        return None;
    }
    let rest = row[digits..].strip_prefix('.')?;
    if !rest.starts_with(char::is_whitespace) {
        return None;
    }
    let rest = rest.trim_start();
    let (label, description) = rest.find("  ").map_or((rest, ""), |at| rest.split_at(at));
    let label = label.trim().trim_end_matches('✔').trim();
    let valid = |text: &str| {
        text.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '.')
    };
    if label.is_empty() || !valid(label) || label.starts_with("Default") {
        return None;
    }
    // Las versiones recientes de la TUI listan alias (`Opus`, `Sonnet`…) y ponen la versión en la descripción
    // (`Opus 5.5 · …`). `claude-opus` no existe: el id sale del nombre con versión, y si no lo trae no se ofrece.
    let name = if label.bytes().any(|b| b.is_ascii_digit()) {
        label
    } else {
        let versioned = description.split('·').next().unwrap_or("").trim();
        let same_family = versioned
            .split_whitespace()
            .next()
            .is_some_and(|word| word.eq_ignore_ascii_case(label));
        if !same_family || !valid(versioned) || !versioned.bytes().any(|b| b.is_ascii_digit()) {
            return None;
        }
        versioned
    };
    let slug: String = name
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c == ' ' || c == '.' { '-' } else { c })
        .collect();
    // Sus niveles de esfuerzo los pone el manifiesto: la TUI no los lista.
    Some(ModeloInfo {
        id: format!("claude-{slug}"),
        nombre: name.to_owned(),
        esfuerzos: Vec::new(),
        esfuerzo_predeterminado: None,
        esfuerzos_leidos: false,
    })
}

fn parse_rows(rows: &[String]) -> Vec<ModeloInfo> {
    let mut seen = HashSet::new();
    rows.iter()
        .filter_map(|row| parse_row(row))
        .filter(|model| seen.insert(model.id.clone()))
        .collect()
}

/// Un alias que una versión anterior guardó como id (`claude-opus`): no existe, y la CLI lo rechaza. Devuelve el
/// alias que sí acepta (`opus`).
pub fn legacy_alias(id: &str) -> Option<&'static str> {
    ["opus", "sonnet", "haiku", "fable"]
        .into_iter()
        .find(|alias| id.strip_prefix("claude-") == Some(alias))
}

/// Las respuestas a lo que pregunta la TUI: algunas no pintan hasta recibirlas.
fn replies(bytes: &[u8], parser: &vt100::Parser) -> Vec<u8> {
    let mut out = Vec::new();
    let has = |needle: &[u8]| bytes.windows(needle.len()).any(|window| window == needle);
    if has(b"\x1b[6n") {
        let (row, col) = parser.screen().cursor_position();
        out.extend(format!("\x1b[{};{}R", row + 1, col + 1).into_bytes());
    }
    if has(b"\x1b[c") {
        out.extend_from_slice(b"\x1b[?1;2c");
    }
    out
}

struct Session {
    handle: ProcessHandle,
    events: mpsc::Receiver<ProcessEvent>,
    stdin: StdinSender,
    parser: vt100::Parser,
    last_change: Instant,
    exited: bool,
    deadline: Instant,
}

impl Session {
    fn rows(&self) -> Vec<String> {
        self.parser.screen().rows(0, COLS).collect()
    }

    /// Sigue leyendo hasta que `done` se cumpla. `None` si se acaba el plazo, sale o pide algo prohibido.
    async fn until(
        &mut self,
        limit: Duration,
        mut done: impl FnMut(&[String], Duration) -> bool,
    ) -> Option<Vec<String>> {
        let step = Instant::now() + limit;
        loop {
            let rows = self.rows();
            if FORBIDDEN.iter().any(|anchor| contains(&rows, anchor)) {
                return None;
            }
            if done(&rows, self.last_change.elapsed()) {
                return Some(rows);
            }
            if self.exited || Instant::now() >= self.deadline.min(step) {
                return None;
            }
            match timeout(Duration::from_millis(50), self.events.recv()).await {
                Ok(Some(ProcessEvent::PtyOutput(chunk))) => {
                    let bytes = chunk.into_bytes();
                    self.parser.process(&bytes);
                    self.last_change = Instant::now();
                    let answer = replies(&bytes, &self.parser);
                    if !answer.is_empty() && self.stdin.write(answer).await.is_err() {
                        return None;
                    }
                }
                Ok(Some(ProcessEvent::Exited(_)) | None) => self.exited = true,
                Ok(Some(_)) | Err(_) => {}
            }
        }
    }

    /// Con la pantalla quieta.
    async fn send(&mut self, keys: &[u8]) -> Option<()> {
        self.until(STEP, |_, quiet| quiet >= QUIET).await?;
        self.stdin.write(keys.to_vec()).await.ok()?;
        self.last_change = Instant::now();
        Some(())
    }

    async fn capture(&mut self) -> Option<Vec<String>> {
        let rows = self
            .until(STEP, |rows, quiet| {
                quiet >= QUIET && between(rows, LIST_START, LIST_END).is_some()
            })
            .await?;
        between(&rows, LIST_START, LIST_END)
    }

    async fn read(&mut self, may_trust: bool) -> Option<Vec<ModeloInfo>> {
        let rows = self
            .until(STEP, |rows, _| {
                contains(rows, TRUST) || contains(rows, READY)
            })
            .await?;
        if contains(&rows, TRUST) {
            if !may_trust {
                return None;
            }
            self.send(b"j\r").await?;
        }
        self.until(STEP, |rows, _| contains(rows, READY)).await?;
        self.send(b"/model").await?;
        self.until(Duration::from_secs(10), |rows, _| {
            contains(rows, SUGGESTION)
        })
        .await?;
        self.send(b"\r").await?;
        let mut latest = self.capture().await?;
        let mut merged = latest.clone();
        for _ in 0..MAX_PRESSES {
            if !has_hidden_rows(&latest) {
                break;
            }
            self.send(b"j").await?;
            latest = self.capture().await?;
            merged.extend(latest.iter().cloned());
        }
        Some(parse_rows(&merged))
    }
}

/// Lee los modelos. `work` debe llamarse `model-probe`: solo ahí se acepta la confianza de la carpeta.
pub async fn read_models(
    executable: Executable,
    work: &Path,
    env: EnvAdditions,
) -> Option<Vec<ModeloInfo>> {
    let mut spec = ProcessSpec::new(executable, work).args([
        "--strict-mcp-config",
        // Sin los ajustes del usuario no corren sus hooks ni salen avisos sobre su modo predeterminado,
        // y su sesión sigue valiendo.
        "--setting-sources",
        "local",
        "--permission-mode",
        "manual",
    ]);
    spec.env = EnvSpec::allowlist(TargetOs::current())
        .plus(env.set("TERM", "xterm-256color").set("NO_COLOR", "1"))
        .build();
    spec.io = IoMode::Pty {
        cols: COLS,
        rows: ROWS,
    };
    spec.stdin = StdinMode::Piped;
    spec.limits.wall_timeout = Some(TOTAL);
    let mut handle = af_process::spawn(spec).await.ok()?;
    let stdin = handle.stdin()?;
    let events = handle.events();
    let mut session = Session {
        handle,
        events,
        stdin,
        parser: vt100::Parser::new(ROWS, COLS, 0),
        last_change: Instant::now(),
        exited: false,
        deadline: Instant::now() + TOTAL,
    };
    let may_trust = work.file_name().is_some_and(|name| name == "model-probe");
    let models = session.read(may_trust).await;
    // Sin confirmar nada: se corta el árbol de procesos.
    session.handle.kill();
    models.filter(|models| !models.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(list: &[&str]) -> Vec<String> {
        list.iter().map(|line| (*line).to_owned()).collect()
    }

    #[test]
    fn a_row_gives_its_name_and_id() {
        let model = parse_row("  ❯ 2.  Opus 5.5 ✔   For complex work").unwrap();
        assert_eq!(model.id, "claude-opus-5-5");
        assert_eq!(model.nombre, "Opus 5.5");
    }

    #[test]
    fn an_alias_row_takes_its_id_from_the_version_in_its_description() {
        let rows = lines(&[
            "     1. Default (recommended)  Opus 5.5 · Best for everyday, complex tasks",
            "   ❯ 2. Opus                   Opus 5.5 · Best for everyday, complex tasks · ~2× usage vs Sonnet",
            "     3. Fable                  Fable 5.1 · Most capable for your hardest tasks",
            "     4. Sonnet ✔               Sonnet 5.5 · Efficient for routine tasks",
            "     5. Haiku                  Haiku 5.5 · Fastest for quick answers",
        ]);
        let found = parse_rows(&rows);
        let ids: Vec<&str> = found.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "claude-opus-5-5",
                "claude-fable-5-1",
                "claude-sonnet-5-5",
                "claude-haiku-5-5"
            ]
        );
        assert_eq!(found[0].nombre, "Opus 5.5");
    }

    #[test]
    fn ids_saved_by_an_older_version_map_back_to_their_alias() {
        assert_eq!(legacy_alias("claude-opus"), Some("opus"));
        assert_eq!(legacy_alias("claude-fable"), Some("fable"));
        assert_eq!(legacy_alias("claude-opus-5-5"), None);
        assert_eq!(legacy_alias("opus"), None);
    }

    #[test]
    fn an_alias_without_a_version_is_not_offered() {
        for row in [
            "  2. Opus                   Best for everyday tasks",
            "  2. Opus",
            "  2. Opus                   Sonnet 5.5 · otra familia",
        ] {
            assert_eq!(parse_row(row), None, "{row}");
        }
    }

    #[test]
    fn what_is_not_a_model_is_left_out() {
        for row in [
            "  1. Default (recommended)   Sonnet 5.5",
            "Otra cosa",
            "12 sin punto",
            "3.pegado",
            "  4. Sonnet 5.5 (1M context)   Más contexto",
        ] {
            assert_eq!(parse_row(row), None, "{row}");
        }
    }

    #[test]
    fn the_list_is_between_its_anchors_and_repeats_only_once() {
        let rows = lines(&[
            "Select model",
            "  1. Default (recommended)  x",
            "",
            "❯ 2. Opus 5.5  x",
            "  3. Haiku 5.5  x",
            "  … +1 model",
            "Enter to set as default",
            "resto",
        ]);
        let list = between(&rows, LIST_START, LIST_END).unwrap();
        assert!(has_hidden_rows(&list));
        let mut merged = list.clone();
        merged.extend(lines(&["  3. Haiku 5.5  x", "❯ 4. Fable 5.1  x"]));
        let ids: Vec<String> = parse_rows(&merged).into_iter().map(|m| m.id).collect();
        assert_eq!(
            ids,
            ["claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-1"]
        );
    }

    #[test]
    fn the_terminal_questions_are_answered() {
        let mut parser = vt100::Parser::new(10, 10, 0);
        parser.process(b"ab");
        assert_eq!(replies(b"x\x1b[6ny", &parser), b"\x1b[1;3R");
        assert!(replies(b"nada", &parser).is_empty());
    }
}
