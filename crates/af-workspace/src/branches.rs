//! Ramas y worktrees: listar, crear, quitar, ver los commits de ventaja y traerlos con `cherry-pick`.
//!
//! Todo pasa por `Git::run` o `Git::raw`, que neutralizan la configuración del repositorio.

/// Si `name` vale como nombre de rama nueva: de 1 a 100 caracteres; solo letras ASCII, cifras, `/`, `-`, `_` y `.`;
/// no empieza por `-` ni por `/`, no acaba en `/` ni en `.lock`, y no contiene `..` ni `//`.
#[must_use]
pub fn valid_branch_name(name: &str) -> bool {
    (1..=100).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'))
        && !name.starts_with('-')
        && !name.starts_with('/')
        && !name.ends_with('/')
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_names_are_validated() {
        for good in ["fix/login", "v1.2", "a_b-c"] {
            assert!(valid_branch_name(good), "{good}");
        }
        let long = "a".repeat(101);
        for bad in [
            "",
            "-x",
            "/x",
            "x/",
            "a..b",
            "a//b",
            "x.lock",
            "con espacio",
            "ñ",
            long.as_str(),
        ] {
            assert!(!valid_branch_name(bad), "{bad}");
        }
        assert!(valid_branch_name(&"a".repeat(100)));
    }
}
