//! El contrato público: los valores por defecto, los constructores y que los `Debug` no filtran
//! argumentos, valores de entorno ni contenido de líneas.
//!
//! Un `Executable` solo se puede crear con `Executable::resolve`, así que aquí se comprueba lo que
//! no lo necesita: los tipos que lo rodean.

use std::ffi::OsString;
use std::time::Duration;

use af_process::{
    EnvSpec, ExitInfo, ExitReason, IoMode, Line, ProcessError, ProcessEvent, ProcessLimits,
    StdinMode, Stream, TimeoutKind,
};

fn exit(code: Option<i32>, reason: ExitReason) -> ExitInfo {
    ExitInfo {
        code,
        signal: None,
        reason,
        duration: Duration::from_secs(1),
    }
}

#[test]
fn limits_default_matches_the_plan() {
    let limits = ProcessLimits::default();
    assert_eq!(limits.wall_timeout, None);
    assert_eq!(limits.idle_timeout, None);
    assert_eq!(limits.kill_grace, Duration::from_secs(5));
    assert_eq!(limits.max_line_bytes, 16 * 1024 * 1024);
    assert_eq!(limits.max_total_bytes, None);
    assert_eq!(limits.kill_grace, ProcessLimits::DEFAULT_KILL_GRACE);
    assert_eq!(limits.max_line_bytes, ProcessLimits::DEFAULT_MAX_LINE_BYTES);
}

#[test]
fn limits_can_be_tuned_with_struct_update_syntax() {
    let limits = ProcessLimits {
        wall_timeout: Some(Duration::from_secs(30)),
        max_line_bytes: 1024,
        ..ProcessLimits::default()
    };
    assert_eq!(limits.wall_timeout, Some(Duration::from_secs(30)));
    assert_eq!(limits.max_line_bytes, 1024);
    assert_eq!(limits.kill_grace, ProcessLimits::DEFAULT_KILL_GRACE);
}

#[test]
fn stdin_and_io_default_to_the_safest_modes() {
    assert_eq!(StdinMode::default(), StdinMode::Null);
    assert_eq!(IoMode::default(), IoMode::Pipes);
}

#[test]
fn env_starts_empty_and_set_replaces_by_name() {
    assert_eq!(EnvSpec::empty().iter().count(), 0);

    let env = EnvSpec::empty().set("B", "2").set("A", "1").set("B", "3");
    let vars: Vec<_> = env
        .iter()
        .map(|(name, value)| (name.to_owned(), value.to_owned()))
        .collect();
    assert_eq!(
        vars,
        [
            (OsString::from("A"), OsString::from("1")),
            (OsString::from("B"), OsString::from("3")),
        ],
        "sorted by name and the last value wins"
    );
}

#[test]
fn env_debug_shows_names_but_never_values() {
    let env = EnvSpec::empty().set("API_TOKEN", "super-secret-value");
    let shown = format!("{env:?}");
    assert!(shown.contains("API_TOKEN"), "{shown}");
    assert!(!shown.contains("super-secret-value"), "{shown}");
}

#[test]
fn line_debug_shows_the_length_but_never_the_content() {
    let line = Line::new("the user prompt");
    let shown = format!("{line:?} {:?}", ProcessEvent::Stdout(line.clone()));
    assert!(!shown.contains("prompt"), "{shown}");
    assert!(shown.contains("15 bytes"), "{shown}");
}

#[test]
fn line_decodes_strictly_or_lossily() {
    let text = Line::new("héllo");
    assert_eq!(text.as_str(), Ok("héllo"));
    assert_eq!(text.to_string_lossy(), "héllo");
    assert_eq!(text.len(), "héllo".len());
    assert!(!text.is_empty());
    assert_eq!(text.clone().into_bytes(), "héllo".as_bytes());

    let invalid = Line::new(vec![b'a', 0xFF, b'b']);
    assert!(invalid.as_str().is_err());
    assert_eq!(invalid.to_string_lossy(), "a\u{FFFD}b");
    assert_eq!(invalid.as_bytes(), [b'a', 0xFF, b'b']);

    assert!(Line::default().is_empty());
}

#[test]
fn only_a_normal_exit_with_code_zero_is_a_success() {
    assert!(exit(Some(0), ExitReason::Normal).success());
    assert!(!exit(Some(3), ExitReason::Normal).success());
    assert!(!exit(None, ExitReason::Normal).success());
    // En Windows, matar el árbol hace salir al hijo raíz con 1; en Unix puede ser 0 si atrapó la señal.
    assert!(!exit(Some(0), ExitReason::Killed).success());
    assert!(!exit(Some(0), ExitReason::Cancelled).success());
    assert!(!exit(Some(0), ExitReason::Timeout(TimeoutKind::Wall)).success());
}

#[test]
fn events_compare_by_value() {
    let started = ProcessEvent::Started { pid: 7 };
    assert_eq!(started, ProcessEvent::Started { pid: 7 });
    assert_ne!(started, ProcessEvent::Started { pid: 8 });
    assert_ne!(
        ProcessEvent::Stdout(Line::new("x")),
        ProcessEvent::Stderr(Line::new("x"))
    );
    assert_eq!(
        ProcessEvent::LineTooLong {
            stream: Stream::Stderr,
            bytes: 99,
        },
        ProcessEvent::LineTooLong {
            stream: Stream::Stderr,
            bytes: 99,
        }
    );
}

#[test]
fn errors_have_readable_messages_without_leaking_arguments() {
    let spawn = ProcessError::Spawn {
        program: "C:/tools/agent.exe".into(),
        source: std::io::Error::from(std::io::ErrorKind::PermissionDenied),
    };
    let shown = spawn.to_string();
    assert!(shown.contains("C:/tools/agent.exe"), "{shown}");
    assert!(shown.contains("failed to start"), "{shown}");

    assert_eq!(
        ProcessError::StdinClosed.to_string(),
        "the process stdin is closed"
    );
    let containment = ProcessError::Containment(std::io::Error::from(std::io::ErrorKind::Other));
    assert!(
        containment.to_string().contains("containment"),
        "{containment}"
    );
}

#[test]
fn spawn_error_keeps_the_os_error_as_its_source() {
    use std::error::Error as _;

    let error = ProcessError::Spawn {
        program: "agent".into(),
        source: std::io::Error::from(std::io::ErrorKind::NotFound),
    };
    let source = error.source().expect("the io error is the source");
    assert_eq!(
        source
            .downcast_ref::<std::io::Error>()
            .map(std::io::Error::kind),
        Some(std::io::ErrorKind::NotFound)
    );
}

#[test]
fn pty_chunk_preserves_every_byte_and_hides_content_in_debug() {
    use af_process::PtyChunk;
    let bytes = b"secret\r\n\x1b[31m\xff".to_vec();
    let chunk = PtyChunk::new(bytes.clone());
    assert_eq!(chunk.as_bytes(), bytes);
    assert!(!format!("{chunk:?}").contains("secret"));
    assert_eq!(chunk.into_bytes(), bytes);
    assert_ne!(IoMode::Pty { cols: 80, rows: 24 }, IoMode::default());
}
