//! La configuración ejecutable de un repositorio (Q23) y sus instrucciones.

use std::path::Path;

use serde_json::Value;
use sha2::{Digest, Sha256};

/// Tope de cada archivo de instrucciones.
const MAX_INSTRUCTIONS_BYTES: usize = 64 * 1024;
/// Tope de lo que se recorre dentro de `.codex/`.
const MAX_FILES: usize = 256;
const CUT_NOTICE: &str = "\n… [recortado]";

const SETTINGS: [&str; 2] = [".claude/settings.json", ".claude/settings.local.json"];
const OTHER_FILES: [(&str, &str); 3] = [
    (".mcp.json", ".mcp.json"),
    ("opencode.json", "opencode.json"),
    ("opencode.jsonc", "opencode.json"),
];

/// Lo que se encontró en una carpeta.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RepoConfig {
    /// Qué tiene, en palabras para el aviso. Sin nada, se carga todo sin preguntar.
    pub items: Vec<String>,
    /// Si tiene `.mcp.json`.
    pub has_mcp: bool,
    /// Huella del contenido: si cambia, lo aceptado deja de valer.
    pub fingerprint: String,
}

impl RepoConfig {
    /// Si hay algo que se ejecutaría al cargarla.
    #[must_use]
    pub fn is_executable(&self) -> bool {
        !self.items.is_empty()
    }
}

/// Lo que cambia un `settings.json`. Solo `$schema` no hace nada. Un archivo ilegible cuenta entero.
fn settings_items(text: &[u8]) -> Vec<String> {
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(text) else {
        return vec!["ajustes".to_owned()];
    };
    let mut items = Vec::new();
    for key in map.keys().filter(|key| *key != "$schema") {
        let item = match key.as_str() {
            "hooks" => "hooks",
            "apiKeyHelper" => "apiKeyHelper",
            "permissions" => "permisos",
            "env" => "variables de entorno",
            _ => "ajustes",
        };
        if !items.iter().any(|known| known == item) {
            items.push(item.to_owned());
        }
    }
    items
}

fn hash_tree(dir: &Path, hasher: &mut Sha256, budget: &mut usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
    paths.sort();
    for path in paths {
        if *budget == 0 {
            return;
        }
        *budget -= 1;
        if path.is_dir() {
            hash_tree(&path, hasher, budget);
        } else if let Ok(bytes) = std::fs::read(&path) {
            hasher.update(path.to_string_lossy().as_bytes());
            hasher.update(&bytes);
        }
    }
}

/// Revisa la configuración de una carpeta.
#[must_use]
pub fn scan(folder: &Path) -> RepoConfig {
    let mut items: Vec<String> = Vec::new();
    let mut hasher = Sha256::new();
    let mut add = |item: String| {
        if !items.contains(&item) {
            items.push(item);
        }
    };
    for name in SETTINGS {
        if let Ok(bytes) = std::fs::read(folder.join(name)) {
            hasher.update(name.as_bytes());
            hasher.update(&bytes);
            for item in settings_items(&bytes) {
                add(item);
            }
        }
    }
    let mut has_mcp = false;
    for (name, label) in OTHER_FILES {
        if let Ok(bytes) = std::fs::read(folder.join(name)) {
            hasher.update(name.as_bytes());
            hasher.update(&bytes);
            has_mcp |= name == ".mcp.json";
            add(label.to_owned());
        }
    }
    let codex = folder.join(".codex");
    if codex.is_dir() {
        hash_tree(&codex, &mut hasher, &mut MAX_FILES.clone());
        add(".codex".to_owned());
    }
    let fingerprint = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    RepoConfig {
        items,
        has_mcp,
        fingerprint,
    }
}

/// `CLAUDE.md` y `AGENTS.md` de una carpeta.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Instructions {
    /// `CLAUDE.md`.
    pub claude: Option<String>,
    /// `AGENTS.md`.
    pub agents: Option<String>,
}

fn read_limited(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() {
        return None;
    }
    if text.len() <= MAX_INSTRUCTIONS_BYTES {
        return Some(text.into_owned());
    }
    let mut end = MAX_INSTRUCTIONS_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Some(format!("{}{CUT_NOTICE}", &text[..end]))
}

/// Lee las instrucciones de una carpeta.
#[must_use]
pub fn instructions(folder: &Path) -> Instructions {
    Instructions {
        claude: read_limited(&folder.join("CLAUDE.md"))
            .or_else(|| read_limited(&folder.join(".claude").join("CLAUDE.md"))),
        agents: read_limited(&folder.join("AGENTS.md")),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn folder(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let path = dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        dir
    }

    #[test]
    fn what_counts_as_executable() {
        for (name, text, item) in [
            (
                ".claude/settings.json",
                r#"{"hooks":{"SessionStart":[]}}"#,
                "hooks",
            ),
            (".claude/settings.local.json", r#"{"hooks":{}}"#, "hooks"),
            (
                ".claude/settings.json",
                r#"{"apiKeyHelper":"x"}"#,
                "apiKeyHelper",
            ),
            (
                ".claude/settings.json",
                r#"{"permissions":{"allow":["Bash"]}}"#,
                "permisos",
            ),
            (
                ".claude/settings.json",
                r#"{"env":{"A":"b"}}"#,
                "variables de entorno",
            ),
            (".claude/settings.json", r#"{"statusLine":{}}"#, "ajustes"),
            (".claude/settings.json", "no es json", "ajustes"),
            (".mcp.json", "{}", ".mcp.json"),
            ("opencode.json", "{}", "opencode.json"),
            ("opencode.jsonc", "{}", "opencode.json"),
            (".codex/config.toml", "x=1", ".codex"),
        ] {
            let dir = folder(&[(name, text)]);
            let found = scan(dir.path());
            assert!(found.is_executable(), "{name} {text}");
            assert_eq!(found.items, [item], "{name} {text}");
        }
    }

    #[test]
    fn what_does_not_count() {
        for files in [
            &[][..],
            &[("CLAUDE.md", "hola")][..],
            &[("AGENTS.md", "hola"), ("src/a.rs", "x")][..],
            &[(".claude/settings.json", r#"{"$schema":"x"}"#)][..],
            &[(".claude/commands/a.md", "x")][..],
        ] {
            let dir = folder(files);
            assert!(!scan(dir.path()).is_executable(), "{files:?}");
        }
    }

    #[test]
    fn the_mcp_file_is_told_apart() {
        assert!(scan(folder(&[(".mcp.json", "{}")]).path()).has_mcp);
        assert!(!scan(folder(&[("opencode.json", "{}")]).path()).has_mcp);
    }

    #[test]
    fn the_fingerprint_changes_with_the_content_and_only_then() {
        let dir = folder(&[(".claude/settings.json", r#"{"hooks":{}}"#), ("a.txt", "1")]);
        let before = scan(dir.path()).fingerprint;
        fs::write(dir.path().join("a.txt"), "2").unwrap();
        assert_eq!(scan(dir.path()).fingerprint, before);
        fs::write(
            dir.path().join(".claude/settings.json"),
            r#"{"hooks":{"x":[]}}"#,
        )
        .unwrap();
        assert_ne!(scan(dir.path()).fingerprint, before);
    }

    #[test]
    fn a_new_file_inside_codex_changes_the_fingerprint() {
        let dir = folder(&[(".codex/config.toml", "x=1")]);
        let before = scan(dir.path()).fingerprint;
        fs::write(dir.path().join(".codex/hook.sh"), "x").unwrap();
        assert_ne!(scan(dir.path()).fingerprint, before);
    }

    #[test]
    fn instructions_are_read_and_cut() {
        let dir = folder(&[("CLAUDE.md", "de claude"), ("AGENTS.md", "de agents")]);
        let found = instructions(dir.path());
        assert_eq!(found.claude.as_deref(), Some("de claude"));
        assert_eq!(found.agents.as_deref(), Some("de agents"));

        let dir = folder(&[(".claude/CLAUDE.md", "dentro"), ("AGENTS.md", "  \n")]);
        let found = instructions(dir.path());
        assert_eq!(found.claude.as_deref(), Some("dentro"));
        assert_eq!(found.agents, None);

        let long = "ñ".repeat(MAX_INSTRUCTIONS_BYTES);
        let dir = folder(&[("CLAUDE.md", &long)]);
        let found = instructions(dir.path()).claude.unwrap();
        assert!(found.ends_with(CUT_NOTICE));
        assert!(found.len() <= MAX_INSTRUCTIONS_BYTES + CUT_NOTICE.len());
    }
}
