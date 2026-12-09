//! Los escenarios integrados.
//!
//! | Escenario | Qué hace | Termina con |
//! |---|---|---|
//! | `success` | `session_started`, `message`, `usage`, `turn_completed` | 0 |
//! | `streaming` | texto en trozos con 50 ms entre ellos, `message` y `turn_completed` | 0 |
//! | `slow` | silencio de `FAKE_AGENT_DELAY_MS` ms (3000), `message` y `turn_completed` | 0 |
//! | `hang` | `session_started` y se queda quieto, ignorando stdin y Ctrl+C | (nunca) |
//! | `crash` | sale a mitad de stream, sin `turn_completed` | 3 |
//! | `panic` | un `text_delta` y un `panic!` | 101 |
//! | `garbage-json` | eventos válidos mezclados con líneas que no lo son | 0 |
//! | `huge-line` | una línea de 20 MiB, que es un `text_delta` válido | 0 |
//! | `huge-output` | `FAKE_AGENT_LINES` líneas `text_delta` (200 000) | 0 |
//! | `stderr-noise` | 10 `text_delta` y 2000 líneas de ruido en stderr | 0 |
//! | `spawn-grandchild` | arranca un nieto que vive hasta que lo maten y lo espera | 0 |
//! | `env-dump` | un `message` con las variables de entorno, solo nombres salvo `FAKE_AGENT_ENV_VALUES` | 0 |
//! | `multi-turn-stdin` | por cada línea de stdin, `echo: <línea>` y `turn_completed` | 0 |
//! | `ticker` | `tick <n>` cada `FAKE_AGENT_TICK_MS` ms (500) y responde a stdin | 0 al cerrar stdin |
//!
//! `hang`, `ticker` y el nieto se paran solos a los 10 minutos, como tope de seguridad para no dejar
//! procesos vivos si un test se interrumpe.

use std::collections::BTreeMap;
use std::io::{self, BufRead, BufWriter, Stdout, Write};
use std::process::{Command, ExitCode, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use af_core::agent::{AgentEvent, StopReason};

/// La variable que convierte al proceso en el nieto de `spawn-grandchild`.
const ROLE_ENV: &str = "FAKE_AGENT_ROLE";
const GRANDCHILD_ROLE: &str = "grandchild";
const SAFETY_TTL: Duration = Duration::from_secs(10 * 60);
const HUGE_LINE_BYTES: usize = 20 * 1024 * 1024;
const STREAMING_TEXT: &str = "Streaming from fake-agent: one chunk at a time.";
const SESSION_ID: &str = "fake-session-1";

/// Las líneas de `garbage-json` que no son eventos, en orden. Falta la de ruido, que sale de `--seed`.
const GARBAGE_LINES: [&str; 11] = [
    "this is not json at all",
    r#"{"type":"text_delta","text":"cut off in the mi"#,
    r#"{"type":"future_event_from_the_year_3000","payload":{"x":[1,2,3]}}"#,
    "[1,2,3]",
    "null",
    "42",
    r#""just a string""#,
    r#"{"text":"no type field"}"#,
    r#"{"type":"text_delta"}"#,
    r#"{"type":"text_delta","text":42}"#,
    "",
];

/// Un escenario integrado.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scenario {
    Success,
    Streaming,
    Slow,
    Hang,
    Crash,
    Panic,
    GarbageJson,
    HugeLine,
    HugeOutput,
    StderrNoise,
    SpawnGrandchild,
    EnvDump,
    MultiTurnStdin,
    Ticker,
}

impl Scenario {
    /// Todos los escenarios.
    pub const ALL: [Self; 14] = [
        Self::Success,
        Self::Streaming,
        Self::Slow,
        Self::Hang,
        Self::Crash,
        Self::Panic,
        Self::GarbageJson,
        Self::HugeLine,
        Self::HugeOutput,
        Self::StderrNoise,
        Self::SpawnGrandchild,
        Self::EnvDump,
        Self::MultiTurnStdin,
        Self::Ticker,
    ];

    /// El nombre con el que se pide.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Streaming => "streaming",
            Self::Slow => "slow",
            Self::Hang => "hang",
            Self::Crash => "crash",
            Self::Panic => "panic",
            Self::GarbageJson => "garbage-json",
            Self::HugeLine => "huge-line",
            Self::HugeOutput => "huge-output",
            Self::StderrNoise => "stderr-noise",
            Self::SpawnGrandchild => "spawn-grandchild",
            Self::EnvDump => "env-dump",
            Self::MultiTurnStdin => "multi-turn-stdin",
            Self::Ticker => "ticker",
        }
    }

    /// El escenario con ese nombre.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.name() == name)
    }

    /// Ejecuta el escenario y devuelve su código de salida.
    pub fn run(self, params: &Params, seed: u64) -> io::Result<u8> {
        let mut out = Out::new();
        match self {
            Self::Success => success(&mut out),
            Self::Streaming => streaming(&mut out),
            Self::Slow => slow(&mut out, params.delay_ms),
            Self::Hang => hang(&mut out),
            Self::Crash => crash(&mut out),
            Self::Panic => panic_after_output(&mut out),
            Self::GarbageJson => garbage_json(&mut out, seed),
            Self::HugeLine => huge_line(&mut out),
            Self::HugeOutput => huge_output(&mut out, params.lines),
            Self::StderrNoise => stderr_noise(&mut out),
            Self::SpawnGrandchild => spawn_grandchild(&mut out),
            Self::EnvDump => env_dump(&mut out, params.env_values),
            Self::MultiTurnStdin => multi_turn_stdin(&mut out),
            Self::Ticker => ticker(&mut out, params.tick_ms),
        }
    }
}

/// Los parámetros de los escenarios, por variable de entorno.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Params {
    delay_ms: u64,
    lines: u64,
    tick_ms: u64,
    env_values: bool,
}

impl Params {
    /// Lee los parámetros con `get`, que devuelve el valor de una variable si existe.
    pub fn from_vars(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let number = |name: &str, default: u64| match get(name).filter(|v| !v.is_empty()) {
            None => Ok(default),
            Some(value) => value
                .parse::<u64>()
                .map_err(|_| format!("{name} must be a non-negative integer, not `{value}`")),
        };
        Ok(Self {
            delay_ms: number("FAKE_AGENT_DELAY_MS", 3_000)?,
            lines: number("FAKE_AGENT_LINES", 200_000)?,
            tick_ms: number("FAKE_AGENT_TICK_MS", 500)?,
            env_values: get("FAKE_AGENT_ENV_VALUES").is_some_and(|v| !v.is_empty()),
        })
    }
}

/// Stdout con búfer. Cada evento se vacía, salvo los de `emit_buffered`.
struct Out(BufWriter<Stdout>);

impl Out {
    fn new() -> Self {
        Self(BufWriter::new(io::stdout()))
    }

    fn emit_buffered(&mut self, event: &AgentEvent) -> io::Result<()> {
        serde_json::to_writer(&mut self.0, event).map_err(io::Error::from)?;
        self.0.write_all(b"\n")
    }

    fn emit(&mut self, event: &AgentEvent) -> io::Result<()> {
        self.emit_buffered(event)?;
        self.0.flush()
    }

    fn raw_line(&mut self, line: &[u8]) -> io::Result<()> {
        self.0.write_all(line)?;
        self.0.write_all(b"\n")?;
        self.0.flush()
    }

    fn start(&mut self) -> io::Result<()> {
        self.emit(&AgentEvent::SessionStarted {
            session_id: SESSION_ID.to_owned(),
            session_path: None,
        })
    }

    fn finish(&mut self, final_text: Option<&str>) -> io::Result<()> {
        self.emit(&AgentEvent::TurnCompleted {
            final_text: final_text.map(str::to_owned),
            stop: StopReason::EndTurn,
        })
    }

    fn message(&mut self, text: &str) -> io::Result<()> {
        self.emit(&AgentEvent::Message {
            text: text.to_owned(),
        })
    }

    fn delta(&mut self, text: &str) -> io::Result<()> {
        self.emit(&AgentEvent::TextDelta {
            text: text.to_owned(),
        })
    }
}

fn success(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    out.message("Hello from fake-agent.")?;
    out.emit(&AgentEvent::Usage {
        input_tokens: Some(12),
        output_tokens: Some(5),
        cost_micro_usd: None,
        context_tokens: None,
        context_window: None,
    })?;
    out.finish(Some("Hello from fake-agent."))?;
    Ok(0)
}

/// Escribe `text` en trozos de `chunk_chars` caracteres, con `chunk_ms` entre ellos.
fn stream_text(out: &mut Out, text: &str, chunk_ms: u64, chunk_chars: usize) -> io::Result<()> {
    let chars: Vec<char> = text.chars().collect();
    for chunk in chars.chunks(chunk_chars) {
        out.delta(&chunk.iter().collect::<String>())?;
        thread::sleep(Duration::from_millis(chunk_ms));
    }
    Ok(())
}

fn streaming(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    stream_text(out, STREAMING_TEXT, 50, 6)?;
    out.message(STREAMING_TEXT)?;
    out.finish(Some(STREAMING_TEXT))?;
    Ok(0)
}

fn slow(out: &mut Out, delay_ms: u64) -> io::Result<u8> {
    out.start()?;
    thread::sleep(Duration::from_millis(delay_ms));
    out.message("Finally done.")?;
    out.finish(Some("Finally done."))?;
    Ok(0)
}

fn crash(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    stream_text(out, "Working on it...", 20, 8)?;
    Ok(3)
}

fn hang(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    ctrlc::set_handler(|| {
        // Un `eprintln!` entra en pánico si stderr está cerrado, y aquí no debe morir nada.
        let _ = writeln!(
            io::stderr(),
            "fake-agent: hang ignores the termination signal"
        );
    })
    .map_err(io::Error::other)?;
    sleep_for(SAFETY_TTL);
    let _ = writeln!(
        io::stderr(),
        "fake-agent: hang gave up after its safety limit"
    );
    Ok(0)
}

/// Duerme `ttl` en tramos cortos.
fn sleep_for(ttl: Duration) {
    let end = Instant::now() + ttl;
    while Instant::now() < end {
        thread::sleep(Duration::from_millis(250));
    }
}

fn panic_after_output(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    out.delta("About to panic")?;
    panic!("fake-agent: simulated panic");
}

/// Eventos válidos, 11 líneas fijas que no lo son y una más de ruido que depende de `--seed`.
fn garbage_json(out: &mut Out, seed: u64) -> io::Result<u8> {
    out.start()?;
    let (before, after) = GARBAGE_LINES.split_at(2);
    for line in before {
        out.raw_line(line.as_bytes())?;
    }
    out.delta("valid after garbage")?;
    for line in after {
        out.raw_line(line.as_bytes())?;
    }
    out.raw_line(noise_line(seed).as_bytes())?;
    out.finish(Some("survived the garbage"))?;
    Ok(0)
}

/// 48 caracteres imprimibles pseudoaleatorios (xorshift64*), siempre los mismos para una semilla. El
/// alfabeto no tiene comillas, llaves ni corchetes, y lleva letras: nunca es JSON válido.
fn noise_line(seed: u64) -> String {
    const ALPHABET: &[u8] =
        b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$%&*+-./:;<=>?@^_~";
    let mut state = (seed ^ 0x9E37_79B9_7F4A_7C15).max(1);
    let mut next = move || {
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        state.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33
    };
    (0..4).for_each(|_| {
        next();
    });
    (0..48)
        .map(|_| char::from(ALPHABET[(next() % ALPHABET.len() as u64) as usize]))
        .collect()
}

fn huge_line(out: &mut Out) -> io::Result<u8> {
    const HEAD: &[u8] = br#"{"type":"text_delta","text":""#;
    const TAIL: &[u8] = br#""}"#;
    out.start()?;
    out.0.write_all(HEAD)?;
    let chunk = [b'x'; 64 * 1024];
    let mut remaining = HUGE_LINE_BYTES - HEAD.len() - TAIL.len();
    while remaining > 0 {
        let n = remaining.min(chunk.len());
        out.0.write_all(&chunk[..n])?;
        remaining -= n;
    }
    out.0.write_all(TAIL)?;
    out.raw_line(b"")?;
    out.finish(Some("huge line done"))?;
    Ok(0)
}

fn huge_output(out: &mut Out, lines: u64) -> io::Result<u8> {
    out.start()?;
    let padding = "x".repeat(80);
    for n in 1..=lines {
        out.emit_buffered(&AgentEvent::TextDelta {
            text: format!("line {n:08} {padding}"),
        })?;
    }
    out.0.flush()?;
    out.finish(Some("huge output done"))?;
    Ok(0)
}

/// Más de 1 MiB en stderr, más que cualquier pipe: quien no lo vacíe a la vez se bloquea.
fn stderr_noise(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    let padding = "n".repeat(485);
    let mut stderr = io::stderr().lock();
    for chunk in 0..10 {
        for n in 0..200 {
            let line = if n == 0 {
                // Una línea de stderr con aspecto de evento: nadie debe decodificarla.
                format!(r#"{{"type":"text_delta","text":"i am on stderr {chunk}"}}"#)
            } else {
                format!("WARN fake-agent noise {chunk}.{n:03} \x1b[33mansi\x1b[0m {padding}")
            };
            writeln!(stderr, "{line}")?;
        }
        out.delta(&format!("chunk {chunk}"))?;
    }
    out.finish(Some("noise done"))?;
    Ok(0)
}

/// El nieto hereda stdout y stderr, así que si matan solo al padre sigue vivo con el pipe abierto.
/// Su pid sale en `{"type":"tool_output","call_id":"grandchild","chunk":"pid=<n>"}`.
fn spawn_grandchild(out: &mut Out) -> io::Result<u8> {
    const CALL_ID: &str = "grandchild";
    out.start()?;
    let mut child = Command::new(std::env::current_exe()?)
        .env(ROLE_ENV, GRANDCHILD_ROLE)
        .env_remove("FAKE_AGENT_RECORD")
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .spawn()?;
    out.emit(&AgentEvent::ToolStarted {
        call_id: CALL_ID.to_owned(),
        title: "spawn grandchild".to_owned(),
        input: String::new(),
    })?;
    out.emit(&AgentEvent::ToolOutput {
        call_id: CALL_ID.to_owned(),
        chunk: format!("pid={}", child.id()),
    })?;
    let status = child.wait()?;
    out.emit(&AgentEvent::ToolFinished {
        call_id: CALL_ID.to_owned(),
        ok: status.success(),
        exit_code: status.code(),
    })?;
    out.finish(Some("grandchild gone"))?;
    Ok(0)
}

/// ¿Es este proceso el nieto de `spawn-grandchild`?
pub fn is_grandchild() -> bool {
    std::env::var_os(ROLE_ENV).is_some_and(|role| role == GRANDCHILD_ROLE)
}

/// Lo que hace el nieto: vivir hasta que lo maten o hasta el tope de seguridad.
pub fn run_grandchild() -> ExitCode {
    sleep_for(SAFETY_TTL);
    ExitCode::SUCCESS
}

fn env_dump(out: &mut Out, with_values: bool) -> io::Result<u8> {
    let vars: BTreeMap<String, String> = std::env::vars_os()
        .map(|(name, value)| {
            (
                name.to_string_lossy().into_owned(),
                value.to_string_lossy().into_owned(),
            )
        })
        .collect();
    let text = vars
        .iter()
        .map(|(name, value)| {
            if with_values {
                format!("{name}={value}")
            } else {
                name.clone()
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    out.start()?;
    out.message(&text)?;
    out.finish(None)?;
    Ok(0)
}

fn multi_turn_stdin(out: &mut Out) -> io::Result<u8> {
    out.start()?;
    for line in io::stdin().lock().lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let reply = format!("echo: {line}");
        out.message(&reply)?;
        out.finish(Some(&reply))?;
    }
    Ok(0)
}

/// La sesión larga: un contador y eco de stdin, hasta que se cierre stdin o venza el tope.
fn ticker(out: &mut Out, tick_ms: u64) -> io::Result<u8> {
    out.start()?;
    let (lines, input) = mpsc::channel();
    thread::spawn(move || {
        for line in io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if lines.send(line).is_err() {
                break;
            }
        }
    });
    let end = Instant::now() + SAFETY_TTL;
    let period = Duration::from_millis(tick_ms);
    let mut next_tick = Instant::now();
    let mut tick = 0_u64;
    while Instant::now() < end {
        let now = Instant::now();
        if now >= next_tick {
            tick += 1;
            out.message(&format!("tick {tick}"))?;
            next_tick = now + period;
            continue;
        }
        match input.recv_timeout(next_tick - now) {
            Ok(line) => out.message(&format!("echo: {line}"))?,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                out.finish(None)?;
                return Ok(0);
            }
        }
    }
    Ok(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_unique_and_round_trip() {
        for scenario in Scenario::ALL {
            assert_eq!(Scenario::from_name(scenario.name()), Some(scenario));
        }
        assert_eq!(Scenario::from_name("otro"), None);
    }

    #[test]
    fn params_read_the_environment_and_reject_garbage() {
        let params =
            Params::from_vars(|name| (name == "FAKE_AGENT_TICK_MS").then(|| "20".to_owned()))
                .unwrap();
        assert_eq!(params.tick_ms, 20);
        assert_eq!(params.delay_ms, 3_000);
        assert!(Params::from_vars(|_| Some("x".to_owned())).is_err());
    }

    #[test]
    fn the_noise_line_is_deterministic_per_seed_and_never_json() {
        assert_eq!(noise_line(1), noise_line(1));
        assert_ne!(noise_line(1), noise_line(2));
        assert!(serde_json::from_str::<serde_json::Value>(&noise_line(1)).is_err());
    }
}
