//! Cada escenario, ejecutado de verdad: código de salida y secuencia de eventos.

#![allow(clippy::unwrap_used)]

use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Output, Stdio};

use af_core::agent::AgentEvent;

fn fake() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_fake-agent"));
    command.stdin(Stdio::null());
    command
}

fn run(scenario: &str) -> Output {
    fake()
        .args(["--scenario", scenario])
        .output()
        .expect("lanza fake-agent")
}

fn kinds(output: &Output) -> Vec<String> {
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| serde_json::from_str::<AgentEvent>(line).ok())
        .map(|event| {
            serde_json::to_value(event).unwrap()["type"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect()
}

#[test]
fn success_is_the_default_and_ends_with_zero() {
    let output = fake().output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        kinds(&output),
        ["session_started", "message", "usage", "turn_completed"]
    );
}

#[test]
fn the_scenario_can_come_from_the_environment_and_unknown_ones_exit_with_two() {
    let output = fake().env("FAKE_AGENT_SCENARIO", "crash").output().unwrap();
    assert_eq!(output.status.code(), Some(3));
    let output = run("otro");
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("ticker"));
}

#[test]
fn streaming_comes_in_chunks() {
    let output = run("streaming");
    assert_eq!(output.status.code(), Some(0));
    let kinds = kinds(&output);
    assert!(kinds.iter().filter(|k| *k == "text_delta").count() >= 5);
    assert_eq!(kinds.last().map(String::as_str), Some("turn_completed"));
}

#[test]
fn slow_waits_for_its_delay() {
    let output = fake()
        .args(["--scenario", "slow"])
        .env("FAKE_AGENT_DELAY_MS", "10")
        .output()
        .unwrap();
    assert_eq!(
        kinds(&output),
        ["session_started", "message", "turn_completed"]
    );
}

#[test]
fn crash_and_panic_end_without_completing_the_turn() {
    let output = run("crash");
    assert_eq!(output.status.code(), Some(3));
    assert!(!kinds(&output).contains(&"turn_completed".to_owned()));
    let output = run("panic");
    assert_eq!(output.status.code(), Some(101));
    assert_eq!(kinds(&output), ["session_started", "text_delta"]);
}

#[test]
fn garbage_keeps_the_valid_events_and_depends_on_the_seed() {
    let seeded = |seed: &str| {
        fake()
            .args(["--scenario", "garbage-json", "--seed", seed])
            .output()
            .unwrap()
    };
    let output = seeded("1");
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        kinds(&output),
        ["session_started", "text_delta", "turn_completed"]
    );
    assert_eq!(output.stdout, seeded("1").stdout);
    assert_ne!(output.stdout, seeded("2").stdout);
}

#[test]
fn huge_line_is_one_valid_event() {
    let output = run("huge-line");
    assert!(output.stdout.len() > 20 * 1024 * 1024);
    assert_eq!(
        kinds(&output),
        ["session_started", "text_delta", "turn_completed"]
    );
}

#[test]
fn huge_output_writes_the_requested_lines() {
    let output = fake()
        .args(["--scenario", "huge-output"])
        .env("FAKE_AGENT_LINES", "500")
        .output()
        .unwrap();
    assert_eq!(kinds(&output).len(), 502);
}

#[test]
fn stderr_noise_never_mixes_with_stdout() {
    let output = run("stderr-noise");
    assert_eq!(output.status.code(), Some(0));
    assert!(output.stderr.len() > 1024 * 1024);
    assert_eq!(kinds(&output).len(), 12);
}

#[test]
fn env_dump_shows_names_unless_asked_for_values() {
    let dump = |values: bool| {
        let mut command = fake();
        command
            .args(["--scenario", "env-dump"])
            .env("AF_TEST_SECRET", "s3cret");
        if values {
            command.env("FAKE_AGENT_ENV_VALUES", "1");
        }
        String::from_utf8_lossy(&command.output().unwrap().stdout).into_owned()
    };
    assert!(dump(false).contains("AF_TEST_SECRET") && !dump(false).contains("s3cret"));
    assert!(dump(true).contains("s3cret"));
}

#[test]
fn multi_turn_answers_each_line_until_stdin_closes() {
    let mut child = fake()
        .args(["--scenario", "multi-turn-stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(child.stdin.as_mut().unwrap(), "uno\n\ndos").unwrap();
    drop(child.stdin.take());
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let text = String::from_utf8_lossy(&output.stdout);
    assert!(text.contains("echo: uno") && text.contains("echo: dos"));
    assert_eq!(kinds(&output).len(), 5);
}

#[test]
fn spawn_grandchild_says_the_pid_of_a_process_that_outlives_its_read() {
    let mut child = fake()
        .args(["--scenario", "spawn-grandchild"])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut pid = None;
    for line in BufReader::new(child.stdout.take().unwrap()).lines() {
        let line = line.unwrap();
        if let Some(found) = line.split("pid=").nth(1) {
            pid = Some(found.trim_end_matches("\"}").to_owned());
            break;
        }
    }
    let pid = pid.expect("dice el pid del nieto");
    assert!(pid.parse::<u32>().is_ok());
    let _ = Command::new("taskkill")
        .args(["/F", "/T", "/PID", &child.id().to_string()])
        .output();
    let _ = Command::new("taskkill").args(["/F", "/PID", &pid]).output();
    let _ = child.wait();
}

/// Lee hasta la primera línea que contenga `text`.
fn until(lines: &mut impl Iterator<Item = std::io::Result<String>>, text: &str) {
    let line = lines.find(|line| line.as_ref().unwrap().contains(text));
    line.expect("llega la línea").unwrap();
}

#[test]
fn ticker_counts_echoes_and_ends_when_stdin_closes() {
    let mut child = fake()
        .args(["--scenario", "ticker"])
        .env("FAKE_AGENT_TICK_MS", "20")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    until(&mut lines, "tick 3");
    writeln!(stdin, "hola").unwrap();
    until(&mut lines, "echo: hola");
    until(&mut lines, "tick");
    drop(stdin);
    until(&mut lines, "turn_completed");
    assert_eq!(child.wait().unwrap().code(), Some(0));
}

#[test]
fn record_keeps_the_argv_and_only_the_names_of_the_environment() {
    let dir = std::env::temp_dir().join(format!("af-fake-record-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("record.jsonl");
    let output = fake()
        .args(["-p", "--model", "x"])
        .env("FAKE_AGENT_RECORD", &path)
        .env("AF_TEST_SECRET", "s3cret")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains(r#"["-p","--model","x"]"#));
    assert!(text.contains("AF_TEST_SECRET") && !text.contains("s3cret"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_pty_probe_is_available() {
    let output = fake().args(["pty", "otro"]).output().unwrap();
    assert_eq!(output.status.code(), Some(2));
}
