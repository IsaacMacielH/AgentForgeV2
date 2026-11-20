//! Las reglas de `permission` que el núcleo manda en la configuración, como las de OpenCode.
//!
//! Cada clave (`edit`, `bash`, `read`, `external_directory`…) vale `allow`, `ask` o `deny`, o es un mapa
//! de patrón a acción. Con un mapa gana el patrón **más largo** que encaja, como en `fake-agent`: el JSON
//! no conserva el orden en que el núcleo añadió las reglas, y lo más largo es lo más concreto (una raíz
//! permitida frente a `*`, una carpeta prohibida dentro de ella).

use serde_json::Value;

/// Lo que se hace con una herramienta.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Allow,
    Ask,
    Deny,
}

impl Action {
    fn parse(text: &str) -> Option<Self> {
        match text {
            "allow" => Some(Self::Allow),
            "ask" => Some(Self::Ask),
            "deny" => Some(Self::Deny),
            _ => None,
        }
    }
}

/// `*` es cualquier texto (también `/`), `?` un carácter. Sin distinguir mayúsculas: en Windows las rutas
/// no las distinguen, y un comando tampoco debe esquivar una regla por ellas.
pub fn wildcard(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.to_lowercase().chars().collect();
    let text: Vec<char> = text.to_lowercase().chars().collect();
    let (mut p, mut t) = (0, 0);
    let (mut star, mut mark) = (None, 0);
    while t < text.len() {
        if p < pattern.len() && (pattern[p] == '?' || pattern[p] == text[t]) {
            p += 1;
            t += 1;
        } else if p < pattern.len() && pattern[p] == '*' {
            star = Some(p);
            mark = t;
            p += 1;
        } else if let Some(position) = star {
            p = position + 1;
            mark += 1;
            t = mark;
        } else {
            return false;
        }
    }
    while p < pattern.len() && pattern[p] == '*' {
        p += 1;
    }
    p == pattern.len()
}

/// Una ruta con barras normales, como las escribe el núcleo en sus patrones.
pub fn normal(path: &str) -> String {
    path.replace('\\', "/")
}

/// Las reglas de un turno.
#[derive(Debug, Clone, Default)]
pub struct Rules {
    permission: Value,
}

impl Rules {
    /// Las de la sección `permission` de la configuración. Sin ella, todo pregunta salvo leer.
    pub fn new(config: &Value) -> Self {
        Self {
            permission: config.get("permission").cloned().unwrap_or(Value::Null),
        }
    }

    /// Qué hacer con `key` sobre `target` (una ruta o un comando). Sin regla: leer se permite y lo demás
    /// pregunta.
    pub fn decide(&self, key: &str, target: &str) -> Action {
        let fallback = if key == "read" {
            Action::Allow
        } else {
            Action::Ask
        };
        let Some(entry) = self.permission.get(key) else {
            return fallback;
        };
        if let Some(text) = entry.as_str() {
            return Action::parse(text).unwrap_or(fallback);
        }
        let Some(map) = entry.as_object() else {
            return fallback;
        };
        let target = normal(target);
        let mut outcome = fallback;
        let mut longest = None;
        for (pattern, value) in map {
            let matches = wildcard(&normal(pattern), &target)
                // `D:/x/**` también vale para la carpeta `D:/x`.
                || pattern
                    .strip_suffix("/**")
                    .is_some_and(|folder| normal(folder).eq_ignore_ascii_case(&target));
            if matches
                && let Some(action) = value.as_str().and_then(Action::parse)
                && longest.is_none_or(|length| pattern.len() >= length)
            {
                outcome = action;
                longest = Some(pattern.len());
            }
        }
        outcome
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn wildcards_match_like_opencode() {
        assert!(wildcard("*", "lo que sea"));
        assert!(wildcard("git push*", "git push origin main"));
        assert!(!wildcard("git push*", "git status"));
        assert!(wildcard("D:/p/**", "D:/p/src/a.rs"));
        assert!(wildcard("d:/P/**", "D:/p/a"));
        assert!(wildcard("a?c", "abc"));
        assert!(!wildcard("a?c", "ac"));
    }

    #[test]
    fn the_longest_matching_pattern_wins_and_strings_apply_to_everything() {
        let rules = Rules::new(&json!({"permission": {
            "edit": "allow",
            "bash": {"*": "ask", "git push*": "deny"},
            "external_directory": {"*": "ask", "D:/otra/**": "allow"},
            "read": {"D:/secreto/**": "deny"},
            "edit_map": {"D:/p/**": "allow", "D:/p/.git/**": "deny", "*": "ask"},
        }}));
        assert_eq!(rules.decide("edit_map", "D:/p/.git/config"), Action::Deny);
        assert_eq!(rules.decide("edit_map", "D:/p/src/a.rs"), Action::Allow);
        assert_eq!(rules.decide("edit_map", "C:/x"), Action::Ask);
        assert_eq!(rules.decide("edit", r"D:\p\a.rs"), Action::Allow);
        assert_eq!(rules.decide("bash", "git push origin"), Action::Deny);
        assert_eq!(rules.decide("bash", "cargo test"), Action::Ask);
        assert_eq!(
            rules.decide("external_directory", r"D:\otra\x.txt"),
            Action::Allow
        );
        assert_eq!(
            rules.decide("external_directory", r"D:\otra"),
            Action::Allow
        );
        assert_eq!(
            rules.decide("external_directory", r"C:\Windows\x"),
            Action::Ask
        );
        assert_eq!(rules.decide("read", r"D:\secreto\clave.txt"), Action::Deny);
        assert_eq!(rules.decide("read", r"D:\p\a.rs"), Action::Allow);
    }

    #[test]
    fn without_rules_only_reading_is_free() {
        let rules = Rules::new(&json!({}));
        assert_eq!(rules.decide("read", "x"), Action::Allow);
        assert_eq!(rules.decide("edit", "x"), Action::Ask);
        assert_eq!(rules.decide("bash", "ls"), Action::Ask);
    }
}
