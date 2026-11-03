//! Una conexión de cliente: autenticación, órdenes y eventos.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use af_core::ipc::{
    ClientMessage, Command, CommandResult, CoreEvent, ErrorCode, MAX_LINE_BYTES, PROTOCOL_VERSION,
    ServerMessage, decode_line, encode_line,
};
use af_engine::Engine;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader, WriteHalf};
use tokio::net::windows::named_pipe::NamedPipeServer;
use tokio::sync::{broadcast, mpsc};

use crate::token;

const HELLO_TIMEOUT: Duration = Duration::from_secs(5);

/// Lee líneas en su propia tarea: leer a medias no es compatible con `select!`.
async fn read_lines(read: impl AsyncRead + Unpin, lines: mpsc::Sender<Result<Vec<u8>, ()>>) {
    let mut reader = BufReader::new(read);
    loop {
        let mut line = Vec::new();
        let limit = MAX_LINE_BYTES as u64 + 1;
        match (&mut reader).take(limit).read_until(b'\n', &mut line).await {
            Ok(0) | Err(_) => return,
            Ok(_) if !line.ends_with(b"\n") => {
                // Demasiado larga, o cortada al final del flujo.
                let _ = lines.send(Err(())).await;
                return;
            }
            Ok(_) => {
                if lines.send(Ok(line)).await.is_err() {
                    return;
                }
            }
        }
    }
}

async fn send(write: &mut WriteHalf<NamedPipeServer>, message: &ServerMessage) -> bool {
    let line = match encode_line(message) {
        Ok(line) => line,
        Err(error) => {
            tracing::error!(%error, "no se pudo serializar un mensaje");
            return true;
        }
    };
    write.write_all(&line).await.is_ok() && write.flush().await.is_ok()
}

async fn respond(write: &mut WriteHalf<NamedPipeServer>, id: u64, result: CommandResult) -> bool {
    send(write, &ServerMessage::Response { id, result }).await
}

fn error(code: ErrorCode, message: &str) -> CommandResult {
    CommandResult::Error {
        code,
        message: message.to_owned(),
    }
}

/// Una petición de `af-mcp`, de permiso o de orquestación: se autentica con el token del turno, que
/// comprueba el motor. Espera sin plazo; si la CLI corta antes, soltar `call` avisa al motor.
async fn serve_approve(
    command: Command,
    id: u64,
    lines: &mut mpsc::Receiver<Result<Vec<u8>, ()>>,
    write: &mut WriteHalf<NamedPipeServer>,
    engine: &Engine,
) {
    let call = engine.call(command);
    let gone = async { while lines.recv().await.is_some() {} };
    tokio::select! {
        result = call => {
            respond(write, id, result).await;
        }
        () = gone => {}
    }
}

/// Comprueba el primer mensaje y responde. Devuelve si el cliente queda autenticado.
async fn authenticate(
    lines: &mut mpsc::Receiver<Result<Vec<u8>, ()>>,
    write: &mut WriteHalf<NamedPipeServer>,
    expected: &str,
    engine: &Engine,
) -> bool {
    let Ok(Some(Ok(line))) = tokio::time::timeout(HELLO_TIMEOUT, lines.recv()).await else {
        return false;
    };
    let Ok(message) = decode_line::<ClientMessage>(&line) else {
        respond(write, 0, error(ErrorCode::BadRequest, "línea no válida")).await;
        return false;
    };
    if matches!(
        message.command,
        Command::Approve { .. } | Command::Orchestrate { .. }
    ) {
        serve_approve(message.command, message.id, lines, write, engine).await;
        return false;
    }
    let result = match message.command {
        Command::Hello {
            token: given,
            protocol_version,
        } => {
            if !token::matches(expected, &given) {
                error(ErrorCode::Unauthorized, "token no válido")
            } else if protocol_version != PROTOCOL_VERSION {
                error(
                    ErrorCode::VersionMismatch,
                    &format!(
                        "el núcleo usa la versión {PROTOCOL_VERSION} del protocolo y el cliente la {protocol_version}"
                    ),
                )
            } else {
                CommandResult::Welcome {
                    core_pid: std::process::id(),
                    core_version: env!("CARGO_PKG_VERSION").to_owned(),
                }
            }
        }
        _ => error(ErrorCode::Unauthorized, "el primer mensaje debe ser hello"),
    };
    let welcomed = matches!(result, CommandResult::Welcome { .. });
    respond(write, message.id, result).await && welcomed
}

/// Atiende a un cliente hasta que se desconecte, y entonces corta la conexión: el pipe se cierra al
/// soltar sus dos mitades, y la de lectura la tiene su tarea.
pub async fn serve(pipe: NamedPipeServer, engine: Engine, expected_token: String) {
    let (read, mut write) = tokio::io::split(pipe);
    let (line_tx, mut lines) = mpsc::channel(16);
    let reader = tokio::spawn(read_lines(read, line_tx));
    if authenticate(&mut lines, &mut write, &expected_token, &engine).await {
        attend(&mut lines, &mut write, &engine).await;
    }
    reader.abort();
}

/// Numera las conexiones: cada ventana dice qué mira.
static NEXT_CLIENT: AtomicU64 = AtomicU64::new(1);

async fn attend(
    lines: &mut mpsc::Receiver<Result<Vec<u8>, ()>>,
    write: &mut WriteHalf<NamedPipeServer>,
    engine: &Engine,
) {
    let client = NEXT_CLIENT.fetch_add(1, Ordering::Relaxed);
    attend_client(client, lines, write, engine).await;
    engine.call(Command::ClientGone { client }).await;
}

async fn attend_client(
    client: u64,
    lines: &mut mpsc::Receiver<Result<Vec<u8>, ()>>,
    write: &mut WriteHalf<NamedPipeServer>,
    engine: &Engine,
) {
    let mut events = engine.subscribe();
    loop {
        tokio::select! {
            line = lines.recv() => {
                let Some(line) = line else { return };
                let result = match line.as_deref().map(decode_line::<ClientMessage>) {
                    Ok(Ok(mut message)) => {
                        if let Command::SetFocus { client: claimed, .. } = &mut message.command {
                            *claimed = client;
                        }
                        let result = engine.call(message.command).await;
                        (message.id, result)
                    }
                    _ => (0, error(ErrorCode::BadRequest, "línea no válida")),
                };
                if !respond(write, result.0, result.1).await {
                    return;
                }
            }
            event = events.recv() => {
                let message = match event {
                    Ok((seq, event)) => ServerMessage::Event { seq, event },
                    Err(broadcast::error::RecvError::Lagged(_)) => ServerMessage::Event {
                        seq: 0,
                        event: CoreEvent::Resync,
                    },
                    Err(broadcast::error::RecvError::Closed) => return,
                };
                if !send(write, &message).await {
                    return;
                }
            }
        }
    }
}
