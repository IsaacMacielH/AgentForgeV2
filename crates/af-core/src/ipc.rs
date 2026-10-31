//! Protocolo entre la ventana y el núcleo: JSON por líneas sobre un named pipe.
//!
//! El cliente manda [`ClientMessage`] y el núcleo responde con [`ServerMessage`]. Al conectar, el
//! primer mensaje debe ser [`Command::Hello`]. El estado llega por instantánea y eventos: cada evento
//! lleva un `seq` creciente, y el cliente descarta los que no superen el `seq` de su instantánea.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use ts_rs::TS;

use crate::model::SessionId;

/// Versión del protocolo. El núcleo rechaza a un cliente con otra.
pub const PROTOCOL_VERSION: u32 = 1;

/// Tamaño máximo de una línea del protocolo.
pub const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;

/// El nombre del pipe de un usuario, sin caracteres que no valgan en un pipe.
#[must_use]
pub fn default_pipe_name(user: &str) -> String {
    let user: String = user
        .chars()
        .map(|c| {
            if c.is_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    format!(r"\\.\pipe\agentforge-{user}")
}

/// Un mensaje del cliente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClientMessage {
    /// Se devuelve en la respuesta.
    #[ts(type = "number")]
    pub id: u64,
    /// La orden.
    pub command: Command,
}

/// Una orden al núcleo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum Command {
    /// Autenticación. Debe ser lo primero.
    Hello {
        /// Token de la instalación.
        token: String,
        /// Versión del protocolo del cliente.
        protocol_version: u32,
    },
    /// Pide la instantánea.
    GetSnapshot,
    /// Inicia una sesión de `fake-agent`. Los drivers reales llegan en H2.
    StartSession {
        /// Escenario.
        scenario: String,
    },
    /// Escribe una línea en la entrada de la sesión.
    SendInput {
        /// La sesión.
        session: SessionId,
        /// El texto.
        text: String,
    },
    /// Detiene una sesión.
    StopSession {
        /// La sesión.
        session: SessionId,
    },
    /// Detiene todas las sesiones y el núcleo sigue activo.
    StopAll,
    /// Detiene todas las sesiones y apaga el núcleo.
    Shutdown,
    /// Guarda o borra la elección de qué hacer al cerrar la ventana.
    SetCloseBehavior {
        /// La elección. Sin valor, se vuelve a preguntar.
        behavior: Option<CloseBehavior>,
    },
}

/// Un mensaje del núcleo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum ServerMessage {
    /// Respuesta a una orden.
    Response {
        /// El `id` de la orden.
        #[ts(type = "number")]
        id: u64,
        /// El resultado.
        result: CommandResult,
    },
    /// Un cambio de estado.
    Event {
        /// Número de secuencia. `Resync` lleva 0.
        #[ts(type = "number")]
        seq: u64,
        /// El evento.
        event: CoreEvent,
    },
}

/// Resultado de una orden.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum CommandResult {
    /// Autenticado.
    Welcome {
        /// Proceso del núcleo.
        core_pid: u32,
    },
    /// La instantánea.
    Snapshot {
        /// La instantánea.
        snapshot: Snapshot,
    },
    /// Sesión iniciada.
    SessionStarted {
        /// La sesión.
        info: SessionInfo,
    },
    /// Hecho.
    Done,
    /// Falló.
    Error {
        /// Tipo de error.
        code: ErrorCode,
        /// Descripción para mostrar.
        message: String,
    },
}

/// Tipos de error del protocolo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ErrorCode {
    /// Falta `Hello`, o el token no vale.
    Unauthorized,
    /// La versión del protocolo no coincide.
    VersionMismatch,
    /// La línea no se pudo leer.
    BadRequest,
    /// La sesión no existe.
    NotFound,
    /// La sesión ya terminó.
    NotRunning,
    /// No se pudo lanzar el proceso.
    SpawnFailed,
    /// Fallo interno del núcleo.
    Internal,
}

/// Qué hacer con las sesiones al cerrar la ventana (Q9).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CloseBehavior {
    /// El núcleo sigue en segundo plano.
    KeepRunning,
    /// Se detiene todo.
    StopAll,
}

/// El estado completo que necesita un cliente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Snapshot {
    /// Último `seq` incluido.
    #[ts(type = "number")]
    pub seq: u64,
    /// Sesiones, de la más reciente a la más antigua.
    pub sessions: Vec<SessionSnapshot>,
    /// Elección guardada al cerrar la ventana.
    pub close_behavior: Option<CloseBehavior>,
}

/// Una sesión y sus últimas líneas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionSnapshot {
    /// La sesión.
    pub info: SessionInfo,
    /// Sus últimas líneas, de la más antigua a la más reciente.
    pub lines: Vec<OutputLine>,
}

/// Una sesión.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionInfo {
    /// Identificador.
    pub id: SessionId,
    /// Escenario de `fake-agent`.
    pub scenario: String,
    /// Estado.
    pub state: SessionState,
    /// Proceso, mientras está activa.
    pub pid: Option<u32>,
    /// Inicio, en milisegundos desde 1970.
    #[ts(type = "number")]
    pub started_at_ms: u64,
    /// Fin, en milisegundos desde 1970.
    #[ts(type = "number | null")]
    pub ended_at_ms: Option<u64>,
}

/// Estado de una sesión.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(export)]
pub enum SessionState {
    /// Activa.
    Running,
    /// Terminó sola, con código 0.
    Finished,
    /// Terminó sola, con otro código o sin él.
    Failed {
        /// El código de salida.
        exit_code: Option<i32>,
    },
    /// La detuvo el usuario.
    Stopped,
    /// El núcleo murió mientras estaba activa.
    Interrupted,
}

impl SessionState {
    /// Si sigue activa.
    #[must_use]
    pub const fn is_running(self) -> bool {
        matches!(self, Self::Running)
    }
}

/// De qué flujo salió una línea.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OutputStream {
    /// Salida estándar.
    Stdout,
    /// Salida de errores.
    Stderr,
}

/// Una línea de salida de una sesión.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OutputLine {
    /// El `seq` del evento que la trajo.
    #[ts(type = "number")]
    pub seq: u64,
    /// Flujo.
    pub stream: OutputStream,
    /// Texto.
    pub text: String,
}

/// Un cambio de estado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum CoreEvent {
    /// Una sesión nueva, o una que cambió de estado.
    SessionChanged {
        /// La sesión.
        info: SessionInfo,
    },
    /// Una línea de salida.
    SessionOutput {
        /// La sesión.
        session: SessionId,
        /// La línea.
        line: OutputLine,
    },
    /// Cambió la elección al cerrar.
    CloseBehaviorChanged {
        /// La elección.
        behavior: Option<CloseBehavior>,
    },
    /// El cliente se atrasó: debe pedir otra instantánea.
    Resync,
    /// El núcleo se apaga de forma ordenada.
    ShuttingDown,
}

/// Lo que la ventana entrega a la interfaz.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum BridgeEvent {
    /// Un mensaje del núcleo.
    Server {
        /// El mensaje.
        message: ServerMessage,
    },
    /// Se perdió el núcleo.
    CoreLost {
        /// El motivo.
        reason: String,
    },
    /// El usuario pidió cerrar la ventana.
    CloseRequested,
}

/// Una línea del protocolo no se pudo leer o escribir.
#[derive(Debug, Error)]
pub enum LineError {
    /// Supera [`MAX_LINE_BYTES`].
    #[error("la línea tiene {0} bytes y el máximo es {MAX_LINE_BYTES}")]
    TooLong(usize),
    /// No es JSON válido para este mensaje.
    #[error("línea no válida: {0}")]
    Invalid(#[from] serde_json::Error),
}

/// Serializa un mensaje como una línea terminada en `\n`.
///
/// # Errors
///
/// [`LineError`] si no se puede serializar o supera el tamaño máximo.
pub fn encode_line<T: Serialize>(message: &T) -> Result<Vec<u8>, LineError> {
    let mut line = serde_json::to_vec(message)?;
    if line.len() >= MAX_LINE_BYTES {
        return Err(LineError::TooLong(line.len()));
    }
    line.push(b'\n');
    Ok(line)
}

/// Lee un mensaje de una línea, con o sin su terminador.
///
/// # Errors
///
/// [`LineError`] si supera el tamaño máximo o no es válida.
pub fn decode_line<T: DeserializeOwned>(line: &[u8]) -> Result<T, LineError> {
    if line.len() > MAX_LINE_BYTES {
        return Err(LineError::TooLong(line.len()));
    }
    Ok(serde_json::from_slice(line)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info() -> SessionInfo {
        SessionInfo {
            id: SessionId("s1".into()),
            scenario: "ticker".into(),
            state: SessionState::Failed { exit_code: Some(3) },
            pid: None,
            started_at_ms: 1,
            ended_at_ms: Some(2),
        }
    }

    #[test]
    fn every_command_round_trips() {
        let commands = [
            Command::Hello {
                token: "t".into(),
                protocol_version: PROTOCOL_VERSION,
            },
            Command::GetSnapshot,
            Command::StartSession {
                scenario: "ticker".into(),
            },
            Command::SendInput {
                session: SessionId("s".into()),
                text: "hola".into(),
            },
            Command::StopSession {
                session: SessionId("s".into()),
            },
            Command::StopAll,
            Command::Shutdown,
            Command::SetCloseBehavior {
                behavior: Some(CloseBehavior::KeepRunning),
            },
        ];
        for (id, command) in commands.into_iter().enumerate() {
            let message = ClientMessage {
                id: id as u64,
                command,
            };
            let line = encode_line(&message).unwrap();
            assert_eq!(line.last(), Some(&b'\n'));
            assert_eq!(line.iter().filter(|b| **b == b'\n').count(), 1);
            assert_eq!(decode_line::<ClientMessage>(&line).unwrap(), message);
        }
    }

    #[test]
    fn server_messages_round_trip() {
        let messages = [
            ServerMessage::Response {
                id: 7,
                result: CommandResult::Snapshot {
                    snapshot: Snapshot {
                        seq: 9,
                        sessions: vec![SessionSnapshot {
                            info: info(),
                            lines: vec![OutputLine {
                                seq: 9,
                                stream: OutputStream::Stderr,
                                text: "uno\ndos".into(),
                            }],
                        }],
                        close_behavior: Some(CloseBehavior::StopAll),
                    },
                },
            },
            ServerMessage::Response {
                id: 8,
                result: CommandResult::Error {
                    code: ErrorCode::Unauthorized,
                    message: "no".into(),
                },
            },
            ServerMessage::Event {
                seq: 0,
                event: CoreEvent::Resync,
            },
            ServerMessage::Event {
                seq: 10,
                event: CoreEvent::SessionChanged { info: info() },
            },
        ];
        for message in messages {
            let line = encode_line(&message).unwrap();
            assert_eq!(decode_line::<ServerMessage>(&line).unwrap(), message);
        }
    }

    #[test]
    fn a_line_over_the_limit_is_rejected_both_ways() {
        let huge = Command::StartSession {
            scenario: "x".repeat(MAX_LINE_BYTES),
        };
        assert!(matches!(encode_line(&huge), Err(LineError::TooLong(_))));
        let line = vec![b' '; MAX_LINE_BYTES + 1];
        assert!(matches!(
            decode_line::<ClientMessage>(&line),
            Err(LineError::TooLong(_))
        ));
    }

    #[test]
    fn a_broken_line_is_an_error_and_not_a_panic() {
        for line in [
            &b"{\"id\":1,\"command\":"[..],
            b"null",
            b"\xff\xfe",
            br#"{"id":1,"command":{"type":"futuro"}}"#,
        ] {
            assert!(matches!(
                decode_line::<ClientMessage>(line),
                Err(LineError::Invalid(_))
            ));
        }
    }

    #[test]
    fn only_running_is_running() {
        assert!(SessionState::Running.is_running());
        assert!(!SessionState::Interrupted.is_running());
    }
}
