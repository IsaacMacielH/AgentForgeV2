//! `fake-agent`: agente falso para tests que escribe [`af_core::agent::AgentEvent`] en JSON Lines.
//!
//! ```text
//! fake-agent [--scenario <nombre>] [--seed N] [cualquier otro argv]
//! fake-agent pty <sonda>
//! fake-agent -p --output-format stream-json [...]
//! ```
//!
//! Variables: `FAKE_AGENT_SCENARIO`, `FAKE_AGENT_RECORD` (archivo donde se anota el argv, el
//! directorio de trabajo y los nombres del entorno), y los parámetros que lee [`scenarios::Params`].
//!
//! **Códigos de salida:** el del escenario (0 si termina bien, 3 en `crash`, 101 en `panic`), 2 si
//! está mal invocado y 1 si falla una escritura. Los dialectos de cada CLI, ACP y MCP se traen de V1
//! en el hito de su driver.

mod acp;
mod adjuntos;
mod agy;
mod claude;
mod codex;
mod mcp_client;
mod orquesta;
mod pty;
mod record;
mod scenarios;

use std::env;
use std::process::ExitCode;

use scenarios::{Params, Scenario};

/// Las opciones que se reconocen.
#[derive(Debug, Default, PartialEq, Eq)]
struct Cli {
    scenario: Option<String>,
    seed: u64,
}

/// Lee las opciones. Cualquier otro argumento se acepta y se ignora, como el argv de una CLI real.
fn parse_args(args: &[String]) -> Result<Cli, String> {
    let mut cli = Cli::default();
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--scenario" {
            let value = iter.next().ok_or("--scenario needs a value")?;
            cli.scenario = Some(value.clone());
        } else if let Some(value) = arg.strip_prefix("--scenario=") {
            cli.scenario = Some(value.to_owned());
        } else if arg == "--seed" {
            let value = iter.next().ok_or("--seed needs a value")?;
            cli.seed = parse_seed(value)?;
        } else if let Some(value) = arg.strip_prefix("--seed=") {
            cli.seed = parse_seed(value)?;
        }
    }
    Ok(cli)
}

fn parse_seed(value: &str) -> Result<u64, String> {
    value
        .parse()
        .map_err(|_| format!("--seed must be a non-negative integer, not `{value}`"))
}

/// Anota esta ejecución, antes de hacer nada, para que también consten las que fallan.
fn record_run(args: &[String]) -> Result<(), String> {
    if let Ok(path) = env::var("FAKE_AGENT_RECORD")
        && !path.is_empty()
    {
        let cwd = env::current_dir().map_err(|e| e.to_string())?;
        record::write(path.as_ref(), args, &cwd).map_err(|e| format!("cannot record: {e}"))?;
    }
    Ok(())
}

fn run(args: &[String]) -> Result<u8, String> {
    let cli = parse_args(args)?;
    let name = cli
        .scenario
        .or_else(|| {
            env::var("FAKE_AGENT_SCENARIO")
                .ok()
                .filter(|v| !v.is_empty())
        })
        .unwrap_or_else(|| "success".to_owned());
    let scenario = Scenario::from_name(&name).ok_or_else(|| {
        format!(
            "unknown scenario `{name}`: the built-in ones are {}",
            Scenario::ALL.map(Scenario::name).join(", ")
        )
    })?;
    let params = Params::from_vars(|name| env::var(name).ok())?;
    match scenario.run(&params, cli.seed) {
        Ok(code) => Ok(code),
        Err(error) => {
            eprintln!("fake-agent: {error}");
            Ok(1)
        }
    }
}

fn main() -> ExitCode {
    if scenarios::is_grandchild() {
        return scenarios::run_grandchild();
    }
    let args: Vec<String> = env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    if let Err(message) = record_run(&args) {
        eprintln!("fake-agent: {message}");
        return ExitCode::from(2);
    }
    // La TUI de cualquier CLI: repite su argv y se comporta como una terminal.
    if env::var_os("FAKE_AGENT_TUI").is_some()
        && !args.iter().any(|arg| {
            matches!(
                arg.as_str(),
                "pty"
                    | "-p"
                    | "-p="
                    | "app-server"
                    | "acp"
                    | "auth"
                    | "models"
                    | "--scenario"
                    | "--strict-mcp-config"
            ) || arg.starts_with("--scenario=")
        })
    {
        print!("<tui:{}>", args.join(" "));
        return match pty::run("echo") {
            Ok(code) => ExitCode::from(code),
            Err(error) => {
                eprintln!("fake-agent: {error}");
                ExitCode::from(2)
            }
        };
    }
    if args.first().is_some_and(|arg| arg == "pty") {
        let probe = args.get(1).map_or("echo", String::as_str);
        return match pty::run(probe) {
            Ok(code) => ExitCode::from(code),
            Err(error) => {
                eprintln!("fake-agent: {error}");
                ExitCode::from(2)
            }
        };
    }
    if args.first().is_some_and(|arg| arg == "auth") {
        let logged = env::var_os("FAKE_AGENT_LOGGED_OUT").is_none();
        println!("{{\"loggedIn\": {logged}}}");
        return ExitCode::SUCCESS;
    }
    if args.first().is_some_and(|arg| arg == "models") {
        println!("falso-rapido\tFalso rápido");
        println!("falso-lento\tFalso lento");
        return ExitCode::SUCCESS;
    }
    if agy::wanted(&args) {
        return match agy::run(&args) {
            Ok(code) => ExitCode::from(code),
            Err(error) => {
                eprintln!("fake-agent: {error}");
                ExitCode::from(1)
            }
        };
    }
    if acp::wanted(&args) {
        return match acp::run() {
            Ok(code) => ExitCode::from(code),
            Err(error) => {
                eprintln!("fake-agent: {error}");
                ExitCode::from(1)
            }
        };
    }
    if codex::wanted(&args) {
        return match codex::run() {
            Ok(code) => ExitCode::from(code),
            Err(error) => {
                eprintln!("fake-agent: {error}");
                ExitCode::from(1)
            }
        };
    }
    if claude::wanted(&args) {
        return match claude::run(&args) {
            Ok(code) => ExitCode::from(code),
            Err(error) => {
                eprintln!("fake-agent: {error}");
                ExitCode::from(1)
            }
        };
    }
    match run(&args) {
        Ok(code) => ExitCode::from(code),
        Err(message) => {
            eprintln!("fake-agent: {message}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn options_are_read_in_both_forms_and_the_rest_is_ignored() {
        let cli = parse_args(&args(&[
            "-p",
            "--scenario",
            "crash",
            "--seed=7",
            "--model",
            "x",
        ]));
        assert_eq!(
            cli,
            Ok(Cli {
                scenario: Some("crash".into()),
                seed: 7
            })
        );
    }

    #[test]
    fn a_known_option_needs_a_valid_value() {
        assert!(parse_args(&args(&["--scenario"])).is_err());
        assert!(parse_args(&args(&["--seed", "x"])).is_err());
    }
}
