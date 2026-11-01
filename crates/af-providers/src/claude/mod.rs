//! Claude Code: un proceso por turno, con el prompt por stdin y salida `stream-json`.

mod classify;
mod decode;
mod locate;
mod plan;

pub use classify::classify_error;
pub use decode::{Decoder, Outcome};
pub use locate::{LocateError, locate};
pub use plan::{TurnRequest, args};
