//! Los argumentos de un turno. Puro.

use std::ffi::OsString;

use af_process::argval::{Charset, ValueRejected, safe_value};

/// Lo que varía de un turno a otro.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TurnRequest<'a> {
    /// El id de sesión que se reanuda.
    pub resume: Option<&'a str>,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub model: Option<&'a str>,
    /// Tope de gasto del turno, en dólares.
    pub max_budget_usd: Option<&'a str>,
}

/// El argv de un turno. El prompt no va aquí: se escribe por stdin.
///
/// Sin herramienta `approve`, `manual` deniega lo que pediría permiso: las tarjetas llegan en H3. Con
/// `--setting-sources user` y `--strict-mcp-config` no se ejecuta configuración del repositorio, y
/// tampoco se carga su `CLAUDE.md`: el aviso de Q23 llega en H4.
///
/// # Errors
///
/// [`ValueRejected`] si un valor no es seguro para el argv.
pub fn args(request: &TurnRequest<'_>) -> Result<Vec<OsString>, ValueRejected> {
    let mut args: Vec<OsString> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-mode",
        "manual",
        "--setting-sources",
        "user",
        "--strict-mcp-config",
    ]
    .into_iter()
    .map(OsString::from)
    .collect();
    let mut value = |flag: &str, value: Option<&str>| -> Result<(), ValueRejected> {
        if let Some(value) = value {
            safe_value(value, Charset::Id)?;
            args.push(flag.into());
            args.push(value.into());
        }
        Ok(())
    };
    value("--resume", request.resume)?;
    value("--model", request.model)?;
    value("--max-budget-usd", request.max_budget_usd)?;
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(args: &[OsString]) -> Vec<&str> {
        args.iter().map(|arg| arg.to_str().unwrap()).collect()
    }

    #[test]
    fn a_new_turn_denies_what_needs_permission_and_skips_the_repository_config() {
        let args = args(&TurnRequest::default()).unwrap();
        let args = text(&args);
        assert_eq!(args[0], "-p");
        assert!(
            args.windows(2)
                .any(|w| w == ["--permission-mode", "manual"])
        );
        assert!(args.windows(2).any(|w| w == ["--setting-sources", "user"]));
        assert!(args.contains(&"--strict-mcp-config"));
        assert!(args.contains(&"--include-partial-messages"));
        assert!(!args.contains(&"--resume"));
        assert!(!args.contains(&"--model"));
    }

    #[test]
    fn resume_model_and_budget_are_added() {
        let args = args(&TurnRequest {
            resume: Some("00000000-0000-4000-8000-000000000001"),
            model: Some("claude-haiku-5-5"),
            max_budget_usd: Some("0.10"),
        })
        .unwrap();
        let args = text(&args);
        assert!(
            args.windows(2)
                .any(|w| w == ["--resume", "00000000-0000-4000-8000-000000000001"])
        );
        assert!(
            args.windows(2)
                .any(|w| w == ["--model", "claude-haiku-5-5"])
        );
        assert!(args.windows(2).any(|w| w == ["--max-budget-usd", "0.10"]));
    }

    #[test]
    fn a_value_that_could_be_a_flag_is_rejected() {
        assert!(
            args(&TurnRequest {
                resume: Some("--dangerously-skip-permissions"),
                ..TurnRequest::default()
            })
            .is_err()
        );
    }
}
