//! Claude Code: un proceso por turno, con el prompt por stdin y salida `stream-json`.

mod decode;
mod init;
mod locate;
mod models;
mod plan;

pub use decode::Decoder;
pub use init::{ClaudeInit, InitError, RawClaudeCommand, read_init};
pub use locate::{LocateError, locate};
pub use models::{legacy_alias, read_models};
pub use plan::{TurnRequest, args};
