//! Los argumentos de un turno. Puro.

use std::ffi::OsString;

use af_core::model::ModoPermisos;
use af_process::argval::{Charset, ValueRejected, safe_value};

/// Lo que varía de un turno a otro.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TurnRequest<'a> {
    /// El modo de permisos (Q16).
    pub mode: ModoPermisos,
    /// El `mcp.json` con el puente de permisos, como lo ve la CLI.
    pub mcp_config: Option<&'a str>,
    /// Si el puente trae herramientas de orquestación: se permiten sin preguntar.
    pub bridge_tools: bool,
    /// Reglas `deny` para la CLI: hacen falta donde no llega a preguntar.
    pub disallowed: &'a [String],
    /// Sin sus formas propias de delegar: al orquestar solo se delega con `delegate_task`.
    pub no_subagents: bool,
    /// El id de sesión que se reanuda.
    pub resume: Option<&'a str>,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub model: Option<&'a str>,
    /// El nivel de `--effort`. Sin valor, el predeterminado de la CLI.
    pub effort: Option<&'a str>,
    /// Tope de gasto del turno, en dólares.
    pub max_budget_usd: Option<&'a str>,
    /// Las raíces añadidas, como las ve la CLI.
    pub add_dirs: &'a [String],
    /// Si se carga la configuración del repositorio (Q23).
    pub repo_settings: bool,
    /// Si se cargan también los MCP del repositorio.
    pub repo_mcp: bool,
}

/// Las herramientas con que Claude reparte trabajo por su cuenta: lanzar un subagente (`Agent`, que el
/// `init` de la CLI llama `Task`), hablar con otros agentes y lanzar uno en la nube. Con ellas en
/// `--disallowedTools`, la CLI no se las ofrece al modelo (medido en 2.1.323).
pub const OWN_DELEGATION: [&str; 5] = [
    "Agent",
    "Task",
    "SendMessage",
    "ListAgents",
    "RemoteTrigger",
];

/// Los modos de Claude (Q16).
const fn mode_flag(mode: ModoPermisos) -> &'static str {
    match mode {
        ModoPermisos::SoloLectura => "plan",
        ModoPermisos::Preguntar => "manual",
        ModoPermisos::AceptarEdiciones => "acceptEdits",
        ModoPermisos::Automatico => "auto",
        ModoPermisos::AccesoTotal => "bypassPermissions",
    }
}

/// El argv de un turno. El prompt no va aquí: se escribe por stdin.
///
/// Sin `mcp_config`, `manual` deniega lo que pediría permiso. Con `--setting-sources user` y
/// `--strict-mcp-config` no se ejecuta configuración del repositorio, y tampoco se carga su
/// `CLAUDE.md`: entonces el motor lo inyecta en el prompt (Q23).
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
        mode_flag(request.mode),
        "--setting-sources",
        if request.repo_settings {
            "user,project,local"
        } else {
            "user"
        },
    ]
    .into_iter()
    .map(OsString::from)
    .collect();
    if !request.repo_mcp {
        args.push("--strict-mcp-config".into());
    }
    for dir in request.add_dirs {
        args.push("--add-dir".into());
        args.push(dir.into());
    }
    if let Some(config) = request.mcp_config {
        args.extend(
            [
                "--mcp-config",
                config,
                "--permission-prompts",
                "host",
                "--permission-prompt-tool",
                "mcp__agentforge__approve",
            ]
            .map(OsString::from),
        );
        if request.bridge_tools {
            args.push("--allowedTools".into());
            args.push("mcp__agentforge".into());
        }
    }
    let mut disallowed: Vec<&str> = request.disallowed.iter().map(String::as_str).collect();
    if request.no_subagents {
        disallowed.extend(OWN_DELEGATION);
    }
    if !disallowed.is_empty() {
        args.push("--disallowedTools".into());
        args.push(disallowed.join(",").into());
    }
    let mut value = |flag: &str, value: Option<&str>| -> Result<(), ValueRejected> {
        if let Some(value) = value {
            safe_value(value, Charset::Id)?;
            args.push(flag.into());
            args.push(value.into());
        }
        Ok(())
    };
    value("--resume", request.resume)?;
    // Una conversación guardada con `claude-opus` (un id que una versión anterior inventó) sigue funcionando.
    value(
        "--model",
        request
            .model
            .map(|model| super::legacy_alias(model).unwrap_or(model)),
    )?;
    value("--effort", request.effort)?;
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
        assert!(!args.contains(&"--effort"));
    }

    #[test]
    fn a_model_id_an_older_version_invented_is_sent_as_its_alias() {
        let args = args(&TurnRequest {
            model: Some("claude-opus"),
            ..TurnRequest::default()
        })
        .unwrap();
        assert!(text(&args).windows(2).any(|w| w == ["--model", "opus"]));
    }

    #[test]
    fn resume_model_effort_and_budget_are_added() {
        let args = args(&TurnRequest {
            resume: Some("00000000-0000-4000-8000-000000000001"),
            model: Some("claude-opus-5-5"),
            effort: Some("xhigh"),
            max_budget_usd: Some("0.10"),
            ..TurnRequest::default()
        })
        .unwrap();
        let args = text(&args);
        assert!(
            args.windows(2)
                .any(|w| w == ["--resume", "00000000-0000-4000-8000-000000000001"])
        );
        assert!(args.windows(2).any(|w| w == ["--model", "claude-opus-5-5"]));
        assert!(args.windows(2).any(|w| w == ["--effort", "xhigh"]));
        assert!(args.windows(2).any(|w| w == ["--max-budget-usd", "0.10"]));
    }

    #[test]
    fn each_mode_is_its_flag_and_the_bridge_is_added() {
        for (mode, flag) in [
            (ModoPermisos::SoloLectura, "plan"),
            (ModoPermisos::Preguntar, "manual"),
            (ModoPermisos::AceptarEdiciones, "acceptEdits"),
            (ModoPermisos::Automatico, "auto"),
            (ModoPermisos::AccesoTotal, "bypassPermissions"),
        ] {
            let args = args(&TurnRequest {
                mode,
                mcp_config: Some("/mnt/c/mcp.json"),
                ..TurnRequest::default()
            })
            .unwrap();
            let args = text(&args);
            assert!(args.windows(2).any(|w| w == ["--permission-mode", flag]));
            assert!(
                args.windows(2)
                    .any(|w| w == ["--mcp-config", "/mnt/c/mcp.json"])
            );
            assert!(
                args.windows(2)
                    .any(|w| w == ["--permission-prompt-tool", "mcp__agentforge__approve"])
            );
            assert!(!args.contains(&"--allowedTools"));
        }
        let orchestrating = args(&TurnRequest {
            mcp_config: Some("/mnt/c/mcp.json"),
            bridge_tools: true,
            ..TurnRequest::default()
        })
        .unwrap();
        assert!(
            text(&orchestrating)
                .windows(2)
                .any(|w| w == ["--allowedTools", "mcp__agentforge"])
        );
    }

    #[test]
    fn deny_rules_go_as_one_list() {
        let rules = ["Write".to_owned(), "Bash(rm:*)".to_owned()];
        let args = args(&TurnRequest {
            disallowed: &rules,
            ..TurnRequest::default()
        })
        .unwrap();
        let args = text(&args);
        assert!(
            args.windows(2)
                .any(|w| w == ["--disallowedTools", "Write,Bash(rm:*)"])
        );
    }

    #[test]
    fn without_subagents_its_own_delegation_joins_the_deny_rules() {
        const OWN: &str = "Agent,Task,SendMessage,ListAgents,RemoteTrigger";
        let deny_list = |request: &TurnRequest<'_>| {
            let args = args(request).unwrap();
            let args = text(&args);
            args.iter()
                .position(|arg| *arg == "--disallowedTools")
                .map(|at| args[at + 1].to_owned())
        };
        let rules = ["Write".to_owned()];
        let with_rules = deny_list(&TurnRequest {
            disallowed: &rules,
            no_subagents: true,
            ..TurnRequest::default()
        });
        assert_eq!(with_rules, Some(format!("Write,{OWN}")));
        let alone = deny_list(&TurnRequest {
            no_subagents: true,
            ..TurnRequest::default()
        });
        assert_eq!(alone.as_deref(), Some(OWN));
        // En Directo no se le quita nada.
        assert_eq!(deny_list(&TurnRequest::default()), None);
    }

    #[test]
    fn each_added_root_is_one_add_dir_and_spaces_are_kept() {
        let dirs = ["/mnt/d/Uno".to_owned(), "/mnt/d/Mis Cosas".to_owned()];
        let args = args(&TurnRequest {
            add_dirs: &dirs,
            ..TurnRequest::default()
        })
        .unwrap();
        let args = text(&args);
        assert!(args.windows(2).any(|w| w == ["--add-dir", "/mnt/d/Uno"]));
        assert!(
            args.windows(2)
                .any(|w| w == ["--add-dir", "/mnt/d/Mis Cosas"])
        );
    }

    #[test]
    fn the_repository_config_loads_only_when_asked() {
        let accepted = args(&TurnRequest {
            repo_settings: true,
            ..TurnRequest::default()
        })
        .unwrap();
        let accepted = text(&accepted);
        assert!(
            accepted
                .windows(2)
                .any(|w| w == ["--setting-sources", "user,project,local"])
        );
        assert!(accepted.contains(&"--strict-mcp-config"));

        let with_mcp = args(&TurnRequest {
            repo_settings: true,
            repo_mcp: true,
            ..TurnRequest::default()
        })
        .unwrap();
        assert!(!text(&with_mcp).contains(&"--strict-mcp-config"));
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
        assert!(
            args(&TurnRequest {
                effort: Some("--dangerously-skip-permissions"),
                ..TurnRequest::default()
            })
            .is_err()
        );
    }
}
