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
fn echo_returns_the_full_prompt_received() {
    let (decoder, events, code) = turn("<historia>\nTurno 1: hola\n</historia>\n\neco", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(decoder.outcome(), Some(&Outcome::Success));
    assert_eq!(
        text_of(&events),
        "<historia>\nTurno 1: hola\n</historia>\n\neco"
    );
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

/// OC-27: un encargo de auditoría como el del núcleo, con el preámbulo auxiliar delante.
fn audit(objetivo: &str, continuaciones: u32) -> String {
    format!(
        "Responde solo con el texto que se te pide. No uses herramientas, no leas ni escribas archivos y no hagas preguntas.\n\n\
         AUDITORÍA DE OBJETIVO. Eres un auditor independiente.\n\n\
         Continuaciones enviadas: {continuaciones}\n\n\
         <objetivo>\n{objetivo}\n</objetivo>\n\n\
         <ultima_respuesta>\nTurno 1. Recibí: FAKE-RESPUESTA: otra cosa\nslow\n</ultima_respuesta>\n"
    )
}

/// OC-27: lo que responde como auditor, que debe terminar bien y sin herramientas.
fn verdict(prompt: &str) -> String {
    let (decoder, events, code) = turn(prompt, &[]);
    assert_eq!(code, Some(0));
    assert_eq!(decoder.outcome(), Some(&Outcome::Success));
    assert!(
        !events
            .iter()
            .any(|e| matches!(e, AgentEvent::ToolStarted { .. }))
    );
    text_of(&events)
}

#[test]
fn the_auditor_says_stuck() {
    assert_eq!(
        verdict(&audit("Termina.\nFAKE-ATASCADO", 0)),
        r#"{"veredicto":"atascado","nota":"falta una decisión"}"#
    );
}

#[test]
fn the_auditor_can_be_unreadable() {
    assert_eq!(verdict(&audit("Termina. FAKE-ILEGIBLE", 0)), "no lo sé");
}

#[test]
fn the_auditor_is_done_after_n_continuations() {
    let goal = "Termina.\nFAKE-CUMPLIDO-TRAS: 2";
    assert_eq!(
        verdict(&audit(goal, 1)),
        r#"{"veredicto":"seguir","nota":"falta trabajo"}"#
    );
    assert_eq!(
        verdict(&audit(goal, 2)),
        r#"{"veredicto":"cumplido","nota":"hecho"}"#
    );
    assert_eq!(
        verdict(&audit(goal, 3)),
        r#"{"veredicto":"cumplido","nota":"hecho"}"#
    );
}

#[test]
fn the_auditor_says_done_by_default() {
    assert_eq!(
        verdict(&audit("Los tests pasan", 0)),
        r#"{"veredicto":"cumplido","nota":"hecho"}"#
    );
}

#[test]
fn the_goal_marks_mean_nothing_outside_an_audit() {
    let text = verdict("FAKE-ATASCADO\nFAKE-CUMPLIDO-TRAS: 2");
    assert!(text.starts_with("Turno 1. Recibí: FAKE-ATASCADO"), "{text}");
}

#[test]
fn diagram_words_produce_mermaid_blocks() {
    let (_, events, code) = turn("diagrama", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(text_of(&events), "```mermaid\ngraph TD; A-->B;\n```");

    let (_, events, code) = turn("diagrama-roto", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(text_of(&events), "```mermaid\nesto no es mermaid ((\n```");
}

#[test]
fn routes_block_responds_with_walkthrough_json() {
    let (_, events, code) = turn("Prompt con <rutas>\nsrc/main.rs\nsrc/lib.rs\n</rutas>", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(
        text_of(&events),
        r#"{"paradas":[{"titulo":"El cambio","explicacion":"Toca ese archivo.","etiqueta":"clave","fragmentos":[{"ruta":"src/main.rs","desde":1,"hasta":2}]}]}"#
    );

    let (_, events, code) = turn(
        "Prompt con <rutas>\nsrc/main.rs\n</rutas> y recorrido-vacio",
        &[],
    );
    assert_eq!(code, Some(0));
    assert_eq!(text_of(&events), r#"{"paradas":[]}"#);

    let (_, events, code) = turn("Prompt con <rutas>\n\n</rutas>", &[]);
    assert_eq!(code, Some(0));
    assert_eq!(text_of(&events), r#"{"paradas":[]}"#);
}
