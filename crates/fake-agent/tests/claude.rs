//! Los guiones de Claude, leídos con el decoder real.

#![allow(clippy::unwrap_used)]

use std::io::Write;
use std::process::{Command, Stdio};

use af_core::agent::{AgentEvent, ProviderErrorKind};
use af_providers::Outcome;
use af_providers::claude::Decoder;

fn turn(prompt: &str, extra: &[&str]) -> (Decoder, Vec<AgentEvent>, Option<i32>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_fake-agent"))
        .args(["-p", "--output-format", "stream-json", "--verbose"])
        .args(extra)
        .env("FAKE_AGENT_DELTA_MS", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(prompt.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    let mut decoder = Decoder::new();
    let events: Vec<AgentEvent> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .flat_map(|line| decoder.on_line(line.as_bytes()))
        .collect();
    let unknown: Vec<_> = events
        .iter()
        .filter(|event| matches!(event, AgentEvent::Unrecognized { .. }))
        .collect();
    assert!(unknown.is_empty(), "{unknown:?}");
    (decoder, events, output.status.code())
}

fn text_of(events: &[AgentEvent]) -> String {
    events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::TextDelta { text } => Some(text.as_str()),
            _ => None,
        })
        .collect()
}

#[test]
fn turns_stream_and_resuming_keeps_the_session_and_its_memory() {
    let (first, events, code) = turn("hola", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(first.outcome(), Some(&Outcome::Success));
    assert!(text_of(&events).starts_with("Turno 1. Recibí: hola"));
    assert!(
        !events
            .iter()
            .any(|e| matches!(e, AgentEvent::Message { .. }))
    );

    let session = first.session_id().unwrap().to_owned();
    let (second, events, _) = turn("otra vez", &["--resume", &session]);
    assert_eq!(second.session_id(), Some(session.as_str()));
    assert!(text_of(&events).starts_with("Turno 2. "));
}

#[test]
fn a_fixed_reply_on_any_line_is_all_it_says() {
    let (decoder, events, code) = turn(
        "Responde solo con el texto.\n\nFAKE-RESPUESTA:  listo  \nedit nada.txt",
        &[],
    );
    assert_eq!(code, Some(0));
    assert_eq!(decoder.outcome(), Some(&Outcome::Success));
    assert_eq!(text_of(&events), "listo");
    assert!(
        events.iter().any(|e| matches!(
            e,
            AgentEvent::TurnCompleted { final_text: Some(text), .. } if text == "listo"
        )),
        "{events:?}"
    );
    assert!(
        !events
            .iter()
            .any(|e| matches!(e, AgentEvent::ToolStarted { .. }))
    );
}

#[test]
fn a_tool_is_visible() {
    let (_, events, _) = turn("usa una tool", &[]);
    assert!(
        events
            .iter()
            .any(|e| matches!(e, AgentEvent::ToolStarted { .. }))
    );
    assert!(
        events
            .iter()
            .any(|e| matches!(e, AgentEvent::ToolFinished { ok: true, .. }))
    );
}

#[test]
fn a_denial_is_visible_once() {
    let (decoder, events, _) = turn("denied", &[]);
    assert_eq!(decoder.outcome(), Some(&Outcome::Success));
    let denials = events
        .iter()
        .filter(|e| matches!(e, AgentEvent::PermissionDenied { .. }))
        .count();
    assert_eq!(denials, 1);
}

#[test]
fn an_auth_error_is_classified_and_exits_with_one() {
    let (decoder, _, code) = turn("auth-error", &[]);
    assert_eq!(code, Some(1));
    assert!(matches!(
        decoder.outcome(),
        Some(Outcome::Failed {
            kind: ProviderErrorKind::Auth,
            ..
        })
    ));
}

#[test]
fn a_crash_leaves_no_outcome() {
    let (decoder, _, code) = turn("crash", &[]);
    assert_eq!(code, Some(3));
    assert_eq!(decoder.outcome(), None);
}

#[test]
fn stream_gives_the_requested_messages_of_markdown() {
    let (decoder, events, _) = turn("stream 3", &[]);
    assert_eq!(decoder.outcome(), Some(&Outcome::Success));
    let text = text_of(&events);
    assert_eq!(text.matches("## Paso ").count(), 3);
    assert_eq!(text.matches("```rust").count(), 3);
}
