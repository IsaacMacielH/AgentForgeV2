//! Drivers de las CLIs. El plan y el driver son puros; solo la localización hace IO.

pub mod classify;
pub mod claude;
pub mod codex;
pub mod driver;
pub mod locate;
pub mod manifest;

pub use classify::classify_error;
pub use driver::{Action, Driver, Outcome, TurnPlan, TurnSpec, plan_turn};
pub use manifest::{Familia, Manifest, Registry};
