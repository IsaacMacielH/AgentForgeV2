//! El catálogo de comandos «/» de cada proveedor, ya clasificado (`PP-04`).
//!
//! Puro: convierte lo que anuncia cada CLI (`initialize` de Claude, `skills/list` de Codex,
//! `available_commands_update` de ACP o las skills locales de un proyecto) en
//! [`ComandoProveedor`]. La clasificación de la interfaz local (`ControlLocal`, `AbrirTui`)
//! exige que la entrada sea integrada de la CLI: un comando de repositorio nunca se hace
//! pasar por integrado (precisión 1 de la ficha).

use std::path::Path;

use af_core::model::{AccionComando, ComandoProveedor};
use serde_json::Value;

use crate::claude::RawClaudeCommand;

/// El tope del catálogo que se guarda de cada proveedor.
pub const MAX_COMMANDS: usize = 250;

/// Una skill de Codex tal como la devuelve `skills/list`, sin interpretar.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CodexSkill {
    /// Su nombre (`"accesibilidad"`).
    pub name: String,
    /// Lo que hace.
    pub description: String,
    /// Su `SKILL.md` en disco, si lo trae: hace falta para `UserInput::Skill` (`PP-06`).
    pub path: Option<String>,
}

/// Integrados de Claude que abren un selector local de AgentForge.
const CLAUDE_CONTROL_LOCAL: [&str; 4] = ["model", "effort", "clear", "rename"];
/// Integrados de Claude que solo existen en la TUI interactiva.
const CLAUDE_ABRIR_TUI: [&str; 11] = [
    "config",
    "mcp",
    "doctor",
    "login",
    "logout",
    "theme",
    "vim",
    "color",
    "focus",
    "auto-mode-setup",
    "import",
];

/// Un comando de Claude, clasificado. Sin ser integrado, nunca es de control local ni de TUI.
#[must_use]
pub fn classify_claude_command(raw: &RawClaudeCommand) -> ComandoProveedor {
    let accion = if raw.builtin && CLAUDE_CONTROL_LOCAL.contains(&raw.name.as_str()) {
        AccionComando::ControlLocal
    } else if raw.builtin && CLAUDE_ABRIR_TUI.contains(&raw.name.as_str()) {
        AccionComando::AbrirTui
    } else {
        AccionComando::EnviarTexto
    };
    ComandoProveedor {
        nombre: raw.name.clone(),
        descripcion: raw.description.clone(),
        pista_argumentos: raw.argument_hint.clone(),
        integrado: raw.builtin,
        accion,
        ruta_skill: None,
    }
}

/// Los comandos de `initialize`, clasificados y con el tope del catálogo.
#[must_use]
pub fn claude_commands(raws: &[RawClaudeCommand]) -> Vec<ComandoProveedor> {
    raws.iter()
        .map(classify_claude_command)
        .take(MAX_COMMANDS)
        .collect()
}

/// Entrada integrada de Codex App, con su acción ya decidida (`PP-06` las de RPC).
fn codex_builtin(
    nombre: &str,
    descripcion: &str,
    pista_argumentos: &str,
    accion: AccionComando,
) -> ComandoProveedor {
    ComandoProveedor {
        nombre: nombre.to_owned(),
        descripcion: descripcion.to_owned(),
        pista_argumentos: pista_argumentos.to_owned(),
        integrado: true,
        accion,
        ruta_skill: None,
    }
}

/// El catálogo de Codex: sus integradas y después las skills de `skills/list`.
#[must_use]
pub fn codex_commands(skills: &[CodexSkill]) -> Vec<ComandoProveedor> {
    use AccionComando::{AbrirTui, ControlLocal, RpcProveedor};
    let mut comandos = vec![
        codex_builtin(
            "compact",
            "Compacta el historial del hilo",
            "[instrucciones]",
            RpcProveedor,
        ),
        codex_builtin(
            "review",
            "Revisa los cambios del repositorio",
            "[rama|commit]",
            RpcProveedor,
        ),
        codex_builtin(
            "undo",
            "Revierte el último turno en el hilo",
            "",
            RpcProveedor,
        ),
        codex_builtin("model", "Elige el modelo", "", ControlLocal),
        codex_builtin("permissions", "Elige los permisos", "", ControlLocal),
        codex_builtin("plan", "Modo plan", "", ControlLocal),
        codex_builtin("clear", "Limpia la conversación", "", ControlLocal),
        codex_builtin("new", "Conversación nueva", "", ControlLocal),
        codex_builtin("fork", "Bifurca la conversación", "", ControlLocal),
        codex_builtin("rename", "Renombra la conversación", "", ControlLocal),
        codex_builtin("mcp", "Servidores MCP", "", AbrirTui),
        codex_builtin("status", "Estado de la sesión", "", AbrirTui),
        codex_builtin("doctor", "Diagnóstico", "", AbrirTui),
        codex_builtin("login", "Inicia sesión", "", AbrirTui),
    ];
    for skill in skills {
        if skill.name.is_empty() || comandos.len() >= MAX_COMMANDS {
            continue;
        }
        if comandos.iter().any(|known| known.nombre == skill.name) {
            continue;
        }
        comandos.push(ComandoProveedor {
            nombre: skill.name.clone(),
            descripcion: skill.description.clone(),
            pista_argumentos: String::new(),
            integrado: false,
            accion: AccionComando::EnviarTexto,
            ruta_skill: skill.path.clone(),
        });
    }
    comandos
}

/// Las skills de una respuesta a `skills/list`. Tolera `data`, `skills` o un array pelado:
/// el proveedor manda, y un envoltorio distinto no debe tirar el catálogo entero.
#[must_use]
pub fn codex_skills_of(answer: &Value) -> Vec<CodexSkill> {
    let entries = answer
        .get("data")
        .or_else(|| answer.get("skills"))
        .and_then(Value::as_array)
        .or_else(|| answer.as_array());
    let Some(entries) = entries else {
        return Vec::new();
    };
    entries
        .iter()
        .filter(|entry| entry.get("enabled").and_then(Value::as_bool) != Some(false))
        .filter_map(|entry| {
            let name = entry.get("name")?.as_str()?.to_owned();
            if name.is_empty() {
                return None;
            }
            Some(CodexSkill {
                name,
                description: entry
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                path: entry
                    .get("path")
                    .and_then(Value::as_str)
                    .filter(|path| !path.is_empty())
                    .map(str::to_owned),
            })
        })
        .collect()
}

/// La versión que trae el `userAgent` de Codex (`"codex/0.164.0 (…)"` → `"0.164.0"`).
#[must_use]
pub fn codex_version(user_agent: &str) -> Option<String> {
    let after_slash = user_agent.split_once('/')?.1;
    let token = after_slash.split_whitespace().next()?;
    let version: String = token
        .trim_matches(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+')))
        .to_owned();
    (!version.is_empty()).then_some(version)
}

/// La versión que anuncia un agente ACP en `initialize` (`agentInfo.version`).
#[must_use]
pub fn acp_version(initialize: &Value) -> Option<String> {
    initialize
        .get("agentInfo")?
        .get("version")?
        .as_str()
        .filter(|version| !version.is_empty())
        .map(str::to_owned)
}

/// Los comandos de una actualización `available_commands_update` de ACP.
#[must_use]
pub fn acp_commands(update: &Value) -> Vec<ComandoProveedor> {
    let Some(entries) = update.get("availableCommands").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut comandos: Vec<ComandoProveedor> = entries
        .iter()
        .filter_map(|entry| {
            let name = entry.get("name")?.as_str()?.to_owned();
            if name.is_empty() {
                return None;
            }
            let accion = if matches!(name.as_str(), "clear" | "new" | "models") {
                AccionComando::ControlLocal
            } else {
                AccionComando::EnviarTexto
            };
            Some(ComandoProveedor {
                nombre: name,
                descripcion: entry
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                pista_argumentos: entry
                    .pointer("/input/hint")
                    .or_else(|| entry.get("argumentHint"))
                    .or_else(|| entry.get("hint"))
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                integrado: true,
                accion,
                ruta_skill: None,
            })
        })
        .take(MAX_COMMANDS)
        .collect();
    comandos.dedup_by(|a, b| a.nombre == b.nombre);
    comandos
}

/// Las skills locales que OpenCode lee en la primera raíz: `.opencode/skills` y
/// `.claude/skills` (precisión 4: las de `.agentforge/skills` son de AgentForge y van con `$`).
/// Solo se leen archivos: no se ejecuta nada del repositorio.
#[must_use]
pub fn local_project_skills(root: &Path) -> Vec<ComandoProveedor> {
    let mut comandos = Vec::new();
    for base in [".opencode/skills", ".claude/skills"] {
        let dir = root.join(base);
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if comandos.len() >= MAX_COMMANDS {
                return comandos;
            }
            let nombre = entry.file_name().to_string_lossy().into_owned();
            if nombre.is_empty()
                || !entry.path().is_dir()
                || comandos.iter().any(|known| known.nombre == nombre)
            {
                continue;
            }
            let skill_md = entry.path().join("SKILL.md");
            let Ok(text) = std::fs::read_to_string(&skill_md) else {
                continue;
            };
            comandos.push(ComandoProveedor {
                descripcion: frontmatter_description(&text),
                nombre,
                pista_argumentos: String::new(),
                integrado: false,
                accion: AccionComando::EnviarTexto,
                ruta_skill: Some(skill_md.to_string_lossy().into_owned()),
            });
        }
    }
    comandos
}

/// La `description:` de la cabecera de un `SKILL.md`, sin interpretar el resto.
fn frontmatter_description(text: &str) -> String {
    for line in text.lines() {
        if let Some(value) = line.trim().strip_prefix("description:") {
            let value = value.trim().trim_matches('"').trim_matches('\'');
            return value.to_owned();
        }
        if line.trim() == "---" && !text.starts_with("---") {
            break;
        }
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn raw(name: &str, builtin: bool) -> RawClaudeCommand {
        RawClaudeCommand {
            name: name.to_owned(),
            description: "Desc".to_owned(),
            argument_hint: "[x]".to_owned(),
            builtin,
        }
    }

    #[test]
    fn un_repositorio_no_se_hace_pasar_por_integrado() {
        // Precisión 1: un `.claude/commands/compact.md` se queda en EnviarTexto.
        let repo = classify_claude_command(&raw("compact", false));
        assert_eq!(repo.accion, AccionComando::EnviarTexto);
        assert!(!repo.integrado);
        let repo_config = classify_claude_command(&raw("config", false));
        assert_eq!(repo_config.accion, AccionComando::EnviarTexto);
    }

    #[test]
    fn los_integrados_de_claude_se_clasifican() {
        assert_eq!(
            classify_claude_command(&raw("model", true)).accion,
            AccionComando::ControlLocal
        );
        assert_eq!(
            classify_claude_command(&raw("config", true)).accion,
            AccionComando::AbrirTui
        );
        let normal = classify_claude_command(&raw("code-review", true));
        assert_eq!(normal.accion, AccionComando::EnviarTexto);
        assert!(normal.integrado);
        assert_eq!(normal.pista_argumentos, "[x]");
    }

    #[test]
    fn codex_trae_sus_integradas_y_luego_las_skills() {
        let skills = vec![
            CodexSkill {
                name: "accesibilidad".to_owned(),
                description: "Audita accesibilidad".to_owned(),
                path: Some("C:\\skills\\accesibilidad\\SKILL.md".to_owned()),
            },
            // Una skill con nombre de integrada no duplica la fila.
            CodexSkill {
                name: "model".to_owned(),
                description: "Duplicada".to_owned(),
                path: None,
            },
        ];
        let comandos = codex_commands(&skills);
        let compact = comandos.iter().find(|c| c.nombre == "compact").unwrap();
        assert_eq!(compact.accion, AccionComando::RpcProveedor);
        assert_eq!(compact.descripcion, "Compacta el historial del hilo");
        assert_eq!(compact.pista_argumentos, "[instrucciones]");
        let skill = comandos
            .iter()
            .find(|c| c.nombre == "accesibilidad")
            .unwrap();
        assert!(!skill.integrado);
        assert_eq!(
            skill.ruta_skill.as_deref(),
            Some("C:\\skills\\accesibilidad\\SKILL.md")
        );
        assert_eq!(comandos.iter().filter(|c| c.nombre == "model").count(), 1);
        assert!(comandos.len() <= MAX_COMMANDS);
    }

    #[test]
    fn las_skills_de_codex_se_leen_de_data_y_se_omiten_las_apagadas() {
        let skills = codex_skills_of(&json!({"data": [
            {"name": "una", "description": "D", "path": "p1", "enabled": true},
            {"name": "apagada", "path": "p2", "enabled": false},
            {"name": "", "path": "p3"},
        ]}));
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].name, "una");
        assert_eq!(skills[0].path.as_deref(), Some("p1"));
        assert!(codex_skills_of(&json!({"otra": []})).is_empty());
    }

    #[test]
    fn la_version_sale_del_user_agent_y_de_agent_info() {
        assert_eq!(
            codex_version("codex/0.164.0 (Windows 11)"),
            Some("0.164.0".to_owned())
        );
        assert_eq!(codex_version("fake"), None);
        assert_eq!(
            acp_version(&json!({"agentInfo": {"version": "2.3.0"}})),
            Some("2.3.0".to_owned())
        );
    }

    #[test]
    fn acp_convierte_available_commands_y_clasifica_clear() {
        let comandos = acp_commands(&json!({"availableCommands": [
            {"name": "compact", "description": "Resume", "input": {"hint": "[notas]"}},
            {"name": "clear", "description": "Limpia"},
            {"name": "", "description": "Sin nombre"},
        ]}));
        assert_eq!(comandos.len(), 2);
        assert_eq!(comandos[0].pista_argumentos, "[notas]");
        assert_eq!(comandos[0].accion, AccionComando::EnviarTexto);
        assert_eq!(comandos[1].accion, AccionComando::ControlLocal);
    }

    #[test]
    fn las_skills_locales_son_opencode_y_claude_no_agentforge() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for (base, nombre) in [
            (".opencode/skills", "de-opencode"),
            (".claude/skills", "de-claude"),
            (".agentforge/skills", "de-agentforge"),
        ] {
            let skill_dir = root.join(base).join(nombre);
            std::fs::create_dir_all(&skill_dir).unwrap();
            std::fs::write(
                skill_dir.join("SKILL.md"),
                "---\nname: x\ndescription: Desc de la skill\n---\nCuerpo\n",
            )
            .unwrap();
        }
        let comandos = local_project_skills(root);
        let nombres: Vec<&str> = comandos.iter().map(|c| c.nombre.as_str()).collect();
        assert_eq!(nombres, ["de-opencode", "de-claude"]);
        assert_eq!(comandos[0].descripcion, "Desc de la skill");
        assert!(!comandos[0].integrado);
        assert!(comandos[0].ruta_skill.is_some());
    }
}
