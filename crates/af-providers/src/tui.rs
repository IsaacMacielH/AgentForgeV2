//! El argv de la TUI de cada CLI, desde su manifiesto. Puro.

use std::ffi::OsString;
use std::path::Path;

use af_process::EnvAdditions;
use af_process::argval::{Charset, ValueRejected, safe_value};

use crate::driver::{acp_config, private_profile};
use crate::manifest::Manifest;

/// Con qué se abre.
#[derive(Debug)]
pub struct TuiPlan {
    /// Argumentos.
    pub args: Vec<OsString>,
    /// Lo que necesita para encontrar su sesión.
    pub env: EnvAdditions,
    /// Si reanuda una sesión.
    pub resumed: bool,
}

/// Prepara la TUI de una conversación. `None` si esta CLI no tiene.
///
/// # Errors
///
/// [`ValueRejected`] si el id no es seguro para el argv.
pub fn plan_tui(
    manifest: &Manifest,
    session: Option<&str>,
    state_dir: &Path,
    repo_settings: bool,
) -> Result<Option<TuiPlan>, ValueRejected> {
    let Some(tui) = &manifest.tui else {
        return Ok(None);
    };
    let (args, resumed) = match session {
        Some(id) => {
            safe_value(id, Charset::Id)?;
            let args: Vec<OsString> = tui
                .reanudar
                .iter()
                .map(|arg| arg.replace("{id}", id).into())
                .collect();
            (args, true)
        }
        None => (tui.nuevo.iter().map(OsString::from).collect(), false),
    };
    // Su sesión vive donde la dejó el turno, y lo que no se aceptó del repositorio sigue sin cargarse.
    let mut env = EnvAdditions::new();
    if let Some(name) = &manifest.acp.estado_env {
        env = env.set(name, state_dir);
    }
    // Su proveedor, sin permisos: la terminal es tuya (Q15), pero la sesión necesita sus modelos.
    if let (Some(name), Some(config)) = (&manifest.acp.config_env, acp_config(manifest, None)) {
        env = env.set(name, config);
    }
    if !repo_settings {
        for (name, value) in &manifest.acp.sin_config_repo {
            env = env.set(name, value);
        }
    }
    if manifest.headless.perfil_privado {
        env = private_profile(env, state_dir);
    }
    for (name, value) in &manifest.entorno.fijar {
        env = env.set(name, value);
    }
    Ok(Some(TuiPlan { args, env, resumed }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::Registry;

    fn args(id: &str, session: Option<&str>) -> (Vec<String>, bool) {
        let registry = Registry::load(None);
        let plan = plan_tui(registry.get(id).unwrap(), session, Path::new(r"C:\s"), true)
            .unwrap()
            .unwrap();
        (
            plan.args
                .iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect(),
            plan.resumed,
        )
    }

    #[test]
    fn each_cli_resumes_with_its_own_command() {
        for (id, expected) in [
            ("claude", vec!["--resume", "abc"]),
            ("codex", vec!["resume", "abc"]),
            ("opencode", vec!["--standalone", "--session", "abc"]),
            ("agy", vec!["--conversation", "abc"]),
        ] {
            assert_eq!(
                args(id, Some("abc")),
                (expected.iter().map(ToString::to_string).collect(), true),
                "{id}"
            );
        }
    }

    #[test]
    fn without_a_session_it_opens_without_resuming() {
        for id in ["claude", "codex", "opencode", "agy"] {
            let (list, resumed) = args(id, None);
            assert!(
                !list
                    .iter()
                    .any(|arg| arg.contains("session") || arg == "resume"),
                "{id}: {list:?}"
            );
            assert!(!resumed);
        }
    }

    #[test]
    fn a_tui_gets_the_fixed_config_of_its_manifest_and_no_permissions() {
        use af_process::{EnvSpec, TargetOs};
        let registry = Registry::load(None);
        let env_of = |manifest: &Manifest| {
            let plan = plan_tui(manifest, Some("abc"), Path::new(r"C:\s"), true)
                .unwrap()
                .unwrap();
            EnvSpec::allowlist_from(TargetOs::Windows, Vec::<(OsString, OsString)>::new())
                .plus(plan.env)
                .build()
                .iter()
                .find(|(key, _)| key.eq_ignore_ascii_case("OPENCODE_CONFIG_CONTENT"))
                .map(|(_, value)| value.to_string_lossy().into_owned())
        };
        let mut manifest = registry.get("opencode").unwrap().clone();
        // OpenCode de siempre abre con la configuración del usuario.
        assert!(env_of(&manifest).is_none());
        manifest.acp.config = Some(serde_json::json!({"model": "x/y"}));
        let config: serde_json::Value = serde_json::from_str(&env_of(&manifest).unwrap()).unwrap();
        assert_eq!(config["model"], "x/y");
        assert!(config.get("permission").is_none());
        // Un proveedor de API no tiene TUI.
        assert!(
            plan_tui(
                registry.get("openference").unwrap(),
                None,
                Path::new("x"),
                true
            )
            .unwrap()
            .is_none()
        );
    }

    #[test]
    fn no_permission_is_skipped_in_a_terminal_of_yours() {
        let (list, _) = args("agy", Some("abc"));
        assert!(!list.iter().any(|arg| arg.contains("dangerously")));
    }

    #[test]
    fn an_id_that_could_be_a_flag_is_rejected() {
        let registry = Registry::load(None);
        assert!(
            plan_tui(
                registry.get("claude").unwrap(),
                Some("--dangerously-skip-permissions"),
                Path::new("x"),
                true
            )
            .is_err()
        );
    }

    #[test]
    fn a_cli_without_a_tui_says_so() {
        let mut manifest = Registry::load(None).get("claude").unwrap().clone();
        manifest.tui = None;
        assert!(
            plan_tui(&manifest, None, Path::new("x"), true)
                .unwrap()
                .is_none()
        );
    }
}
