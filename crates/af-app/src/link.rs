//! Los enlaces `agentforge://conversacion/<id>`. Vienen de fuera: solo se acepta un identificador.

/// La conversación de un enlace.
pub fn parse(argument: &str) -> Option<String> {
    let id = argument
        .strip_prefix("agentforge://conversacion/")?
        .trim_end_matches('/');
    let valid = !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_');
    valid.then(|| id.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_identifier_is_accepted() {
        assert_eq!(
            parse("agentforge://conversacion/c-123-4").as_deref(),
            Some("c-123-4")
        );
        assert_eq!(
            parse("agentforge://conversacion/c-1/").as_deref(),
            Some("c-1")
        );
        for text in [
            "",
            "--algo",
            "https://ejemplo.com",
            "agentforge://conversacion/",
            "agentforge://otra/c-1",
            "agentforge://conversacion/../../x",
            "agentforge://conversacion/a b",
            "agentforge://conversacion/a\"b",
        ] {
            assert_eq!(parse(text), None, "{text}");
        }
    }
}
