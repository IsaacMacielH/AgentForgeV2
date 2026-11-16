//! Las reglas puras del tablero de un hormiguero: nombres, menciones, a quién atañe un mensaje,
//! estados y modelos.
//!
//! No usan `Actor`, ni reloj, ni disco: reciben datos y devuelven datos, y se prueban con tablas.

use af_core::model::{Despertar, EstadoMiembro, ModeloWorker, PostTablero};

use super::{MAX_NAME_CHARS, MAX_POST_BYTES};

/// Los nombres que no puede llevar un worker.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) const RESERVED: [&str; 5] = ["all", "coordinator", "monitor", "main", "here"];

/// Si un carácter puede formar parte de un nombre.
///
/// Acepta letras ASCII en mayúscula o minúscula, cifras, `-` y `_`: la tabla de `mentions` exige que
/// `@Parser` nombre a `parser`, y para eso la racha tras la `@` tiene que incluir la mayúscula. Lo
/// que no vale como nombre lo rechazan las comprobaciones de `validate_name`.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) fn is_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-' || c == '_'
}

/// Comprueba el nombre de un worker nuevo. El error es el texto E5 o E6 de `02-textos.md`.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) fn validate_name(name: &str) -> Result<(), String> {
    if RESERVED.contains(&name) {
        return Err(format!(
            "{name} está reservado. No uses all, coordinator, monitor, main ni here."
        ));
    }
    let mut chars = name.chars();
    let first_ok = chars
        .next()
        .is_some_and(|first| first.is_ascii_lowercase() || first.is_ascii_digit());
    let rest_ok = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if first_ok && rest_ok && name.chars().count() <= MAX_NAME_CHARS {
        Ok(())
    } else {
        Err(format!(
            "Nombre no válido: {name}. Usa de 1 a {MAX_NAME_CHARS} caracteres: minúsculas, cifras y guiones, empezando por letra o cifra. Pon el de su trabajo."
        ))
    }
}

/// A quién nombra un texto. `names` son los nombres de los miembros. Devuelve los nombrados, sin
/// repetir y en el orden de `names`, y si nombra a `@all`.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) fn mentions(text: &str, names: &[&str]) -> (Vec<String>, bool) {
    let chars: Vec<char> = text.chars().collect();
    let mut candidates: Vec<String> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] != '@' || (i > 0 && is_name_char(chars[i - 1])) {
            i += 1;
            continue;
        }
        let start = i + 1;
        let mut end = start;
        while end < chars.len() && is_name_char(chars[end]) {
            end += 1;
        }
        if end > start {
            let candidate: String = chars[start..end]
                .iter()
                .collect::<String>()
                .to_ascii_lowercase();
            if !candidates.contains(&candidate) {
                candidates.push(candidate);
            }
        }
        i = end;
    }

    let todos = candidates.iter().any(|candidate| candidate == "all");
    let mut matched: Vec<&str> = Vec::new();
    for candidate in &candidates {
        if candidate == "all" {
            continue;
        }
        // Un nombre exacto gana al grupo: `@lint` nombra solo a `lint` si existe.
        match names
            .iter()
            .copied()
            .find(|name| name.eq_ignore_ascii_case(candidate))
        {
            Some(name) => {
                if !matched.contains(&name) {
                    matched.push(name);
                }
            }
            None => {
                for name in names.iter().copied() {
                    if is_group_member(name, candidate) && !matched.contains(&name) {
                        matched.push(name);
                    }
                }
            }
        }
    }
    let nombrados = names
        .iter()
        .filter(|name| matched.contains(name))
        .map(|name| (*name).to_string())
        .collect();
    (nombrados, todos)
}

/// Si `name` es `candidate-<número>`: un miembro de un grupo numerado.
fn is_group_member(name: &str, candidate: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let Some(suffix) = lower
        .strip_prefix(candidate)
        .and_then(|rest| rest.strip_prefix('-'))
    else {
        return false;
    };
    !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit())
}

/// Si un mensaje atañe a un miembro que espera.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) fn concerns(post: &PostTablero, member: &str, wake: Despertar) -> bool {
    if post.autor == member {
        return false;
    }
    post.todos
        || post.menciones.iter().any(|mencion| mencion == member)
        || wake == Despertar::Cualquiera
}

/// Los nombres de un grupo numerado: base-1 … base-k.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-09"))]
pub(crate) fn numbered(base: &str, k: usize) -> Vec<String> {
    (1..=k).map(|n| format!("{base}-{n}")).collect()
}

/// Comprueba el texto de un mensaje. El error es E14 o E15.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) fn validate_post(text: &str) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("El mensaje está vacío.".to_string());
    }
    if text.len() > MAX_POST_BYTES {
        return Err(
            "El mensaje es demasiado largo. Publica un resumen y escribe los detalles en un archivo."
                .to_string(),
        );
    }
    Ok(())
}

/// Un modelo de worker como texto: `agente:modelo`, o `agente` si no tiene modelo.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) fn model_key(model: &ModeloWorker) -> String {
    match &model.modelo {
        Some(modelo) => format!("{}:{modelo}", model.agente),
        None => model.agente.clone(),
    }
}

/// El modelo de la lista que corresponde a un texto. Compara con `model_key`, sin distinguir
/// mayúsculas.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) fn find_model<'a>(asked: &str, allowed: &'a [ModeloWorker]) -> Option<&'a ModeloWorker> {
    let asked = asked.trim();
    allowed
        .iter()
        .find(|model| model_key(model).eq_ignore_ascii_case(asked))
}

/// El estado de un miembro. `busy`: está en un turno. `stopped`: no se ha movido desde el último
/// arranque.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) fn state_of(killed: bool, busy: bool, stopped: bool) -> EstadoMiembro {
    if killed {
        EstadoMiembro::Eliminado
    } else if busy {
        EstadoMiembro::Trabajando
    } else if stopped {
        EstadoMiembro::Detenido
    } else {
        EstadoMiembro::Esperando
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::{Despertar, EstadoMiembro, ModeloWorker, PostTablero, TipoPost};

    use super::{
        RESERVED, concerns, find_model, mentions, model_key, numbered, state_of, validate_name,
        validate_post,
    };
    use crate::anthill::{MAX_NAME_CHARS, MAX_POST_BYTES};

    fn e5(name: &str) -> String {
        format!(
            "Nombre no válido: {name}. Usa de 1 a 24 caracteres: minúsculas, cifras y guiones, empezando por letra o cifra. Pon el de su trabajo."
        )
    }

    fn e6(name: &str) -> String {
        format!("{name} está reservado. No uses all, coordinator, monitor, main ni here.")
    }

    #[test]
    fn names_follow_the_rules() {
        let long_name = "n".repeat(MAX_NAME_CHARS);
        for name in ["parser", "a", "qa-2", "9lives", long_name.as_str()] {
            assert_eq!(validate_name(name), Ok(()), "{name}");
        }
        let too_long = "n".repeat(MAX_NAME_CHARS + 1);
        for name in ["", "Parser", "mi worker", "-x", "a_b", too_long.as_str()] {
            assert_eq!(validate_name(name), Err(e5(name)), "{name}");
        }
        for name in RESERVED {
            assert_eq!(validate_name(name), Err(e6(name)), "{name}");
        }
    }

    #[test]
    fn mentions_are_found_only_at_a_word_start() {
        let names = ["coordinator", "parser", "verifier", "lint-1", "lint-2"];
        let uno = |name: &str| (vec![name.to_string()], false);
        let casos: [(&str, (Vec<String>, bool)); 11] = [
            ("@parser mira esto", uno("parser")),
            (
                "hola @Parser, y @verifier.",
                (vec!["parser".to_string(), "verifier".to_string()], false),
            ),
            ("@parser @parser", uno("parser")),
            ("escribe a correo@parser.com", (Vec::new(), false)),
            ("@parser2 hola", (Vec::new(), false)),
            ("(@verifier)", uno("verifier")),
            ("@all cambia la interfaz", (Vec::new(), true)),
            (
                "@lint repasad esto",
                (vec!["lint-1".to_string(), "lint-2".to_string()], false),
            ),
            ("@lint-2 solo tú", uno("lint-2")),
            ("@nadie", (Vec::new(), false)),
            ("sin menciones", (Vec::new(), false)),
        ];
        for (texto, esperado) in casos {
            assert_eq!(mentions(texto, &names), esperado, "{texto}");
        }
    }

    fn post(autor: &str, menciones: &[&str], todos: bool) -> PostTablero {
        PostTablero {
            seq: 1,
            autor: autor.to_string(),
            texto: String::new(),
            ms: 0,
            tipo: TipoPost::Normal,
            menciones: menciones
                .iter()
                .map(|nombre| (*nombre).to_string())
                .collect(),
            todos,
        }
    }

    #[test]
    fn a_post_concerns_who_it_names_and_never_its_author() {
        let con_mencion = post("parser", &["verifier"], false);
        assert!(concerns(&con_mencion, "verifier", Despertar::Menciones));
        assert!(!concerns(&con_mencion, "docs", Despertar::Menciones));
        assert!(concerns(&con_mencion, "docs", Despertar::Cualquiera));
        assert!(!concerns(&con_mencion, "parser", Despertar::Menciones));
        assert!(!concerns(&con_mencion, "parser", Despertar::Cualquiera));

        let para_todos = post("parser", &[], true);
        for member in ["coordinator", "verifier", "docs"] {
            assert!(
                concerns(&para_todos, member, Despertar::Menciones),
                "{member}"
            );
        }
        assert!(!concerns(&para_todos, "parser", Despertar::Menciones));
    }

    #[test]
    fn posts_are_checked() {
        assert_eq!(
            validate_post("  "),
            Err("El mensaje está vacío.".to_string())
        );
        let too_long = "a".repeat(MAX_POST_BYTES + 1);
        assert_eq!(
            validate_post(&too_long),
            Err(
                "El mensaje es demasiado largo. Publica un resumen y escribe los detalles en un archivo."
                    .to_string()
            )
        );
        let just_fits = "a".repeat(MAX_POST_BYTES);
        assert_eq!(validate_post(&just_fits), Ok(()));
    }

    fn modelo(agente: &str, modelo: Option<&str>) -> ModeloWorker {
        ModeloWorker {
            agente: agente.to_string(),
            modelo: modelo.map(str::to_string),
            esfuerzo: None,
        }
    }

    #[test]
    fn model_keys_round_trip() {
        let claude = modelo("claude", Some("sonnet"));
        assert_eq!(model_key(&claude), "claude:sonnet");
        let codex = modelo("codex", None);
        assert_eq!(model_key(&codex), "codex");
        let opencode = modelo("opencode", Some("anthropic/claude-sonnet-4"));
        assert_eq!(model_key(&opencode), "opencode:anthropic/claude-sonnet-4");
        let lista = [claude, codex, opencode];
        assert_eq!(
            find_model("CLAUDE:Sonnet", &lista).map(model_key),
            Some("claude:sonnet".to_string())
        );
        assert_eq!(find_model("claude:opus", &lista), None);
    }

    #[test]
    fn a_killed_member_is_killed_whatever_else() {
        let casos = [
            (false, false, false, EstadoMiembro::Esperando),
            (false, false, true, EstadoMiembro::Detenido),
            (false, true, false, EstadoMiembro::Trabajando),
            (false, true, true, EstadoMiembro::Trabajando),
            (true, false, false, EstadoMiembro::Eliminado),
            (true, false, true, EstadoMiembro::Eliminado),
            (true, true, false, EstadoMiembro::Eliminado),
            (true, true, true, EstadoMiembro::Eliminado),
        ];
        for (killed, busy, stopped, esperado) in casos {
            assert_eq!(
                state_of(killed, busy, stopped),
                esperado,
                "{killed} {busy} {stopped}"
            );
        }
    }

    #[test]
    fn a_numbered_group_is_suffixed_from_one() {
        assert_eq!(numbered("lint", 0), Vec::<String>::new());
        assert_eq!(
            numbered("lint", 2),
            vec!["lint-1".to_string(), "lint-2".to_string()]
        );
    }
}
