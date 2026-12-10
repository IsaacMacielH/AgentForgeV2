//! Drivers de las CLIs. El plan y el driver son puros; solo la localización hace IO.

pub mod acp;
pub mod attachments;
pub mod classify;
pub mod claude;
pub mod codex;
pub mod commands;
pub mod discover;
pub mod driver;
pub mod extra_args;
pub mod limits;
pub mod locate;
pub mod manifest;
pub mod ndjson;
mod plan_steps;
pub mod tui;
pub mod wsl;

pub use classify::classify_error;
pub use driver::{
    Action, BRIDGE_TOOL_TIMEOUT_SECS, Denials, Driver, ExtraMcp, McpBridge, Outcome, TurnPlan,
    TurnSpec, install_profile_mcp, plan_turn,
};
pub use manifest::{Familia, Manifest, Registry};
