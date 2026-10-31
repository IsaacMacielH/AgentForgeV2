//! Mensajes del IPC del prototipo: JSON por líneas sobre un named pipe.
//! Sin token ni ACL propia: el §1 del plan los exige en producción, no aquí.

use serde::{Deserialize, Serialize};

pub fn pipe_name() -> String {
    let user = std::env::var("USERNAME").unwrap_or_else(|_| "usuario".into());
    format!(r"\\.\pipe\agentforge-h0-{user}")
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ToCore {
    SimStart { seed: u64, count: u32, chars_por_delta: u32, hz: u32 },
    SimStop,
    PtyOpen { cols: u16, rows: u16 },
    PtyInput { data: String },
    PtyResize { cols: u16, rows: u16 },
    Ping,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    User,
    Agent,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    User,
    Prose,
    Code,
    Activity,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum FromCore {
    MsgStart { id: u32, role: Role, kind: Kind },
    MsgDelta { id: u32, text: String },
    MsgEnd { id: u32 },
    SimDone,
    PtyData { data_b64: String },
    PtyExit,
    Pong,
}
