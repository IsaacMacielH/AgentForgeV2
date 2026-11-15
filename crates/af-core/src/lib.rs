//! Contratos de AgentForge V2, sin IO ni tokio.
//!
//! Los tipos de TypeScript de `ui/src/generated` salen de aquí con `cargo test -p af-core`.

pub mod agent;
pub mod attachments;
pub mod grants;
pub mod ipc;
pub mod model;
pub mod paths;
pub mod schedule;
