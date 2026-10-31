//! Validación de los valores que van a argv.
//!
//! El argv es estructurado y no pasa por ningún shell, así que no hace falta escapar nada. Aun así, los
//! valores que **no** son un prompt —el modelo, un id de sesión, un slug— los elige a menudo el usuario
//! o un archivo de configuración, y un valor mal formado puede leerse como otra cosa: el flag
//! `--dangerously-skip-permissions` como «modelo», o un salto de línea que un shim `.cmd` interpretaría
//! como el final de la orden. Por eso se comprueban con un charset cerrado antes de entrar en el argv.
//!
//! ```
//! use af_process::argval::{Charset, safe_value};
//!
//! assert_eq!(safe_value("claude-haiku-4-5", Charset::Model), Ok("claude-haiku-4-5"));
//! assert!(safe_value("--dangerously-skip-permissions", Charset::Model).is_err());
//! assert!(safe_value("opus; calc", Charset::Model).is_err());
//! ```

use thiserror::Error;

/// El conjunto de caracteres (y la longitud máxima) que admite un valor de argv.
///
/// Todos son ASCII, no admiten un guion inicial y se aplican byte a byte: ninguno admite espacios,
/// comillas, metacaracteres de shell, saltos de línea ni caracteres de control.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum Charset {
    /// Un id de modelo: `^[A-Za-z0-9._:/@#-]{1,128}$`, sin guion inicial. Admite el
    /// formato `proveedor/modelo#variante` de OpenCode.
    Model,
    /// Un identificador opaco —de sesión, de conversación, un UUID—: `^[A-Za-z0-9._:-]{1,128}$`, sin
    /// guion inicial.
    Id,
    /// Un nombre corto para una rama, un perfil o un archivo: `^[A-Za-z0-9._-]{1,64}$`, sin guion
    /// inicial.
    Slug,
}

impl Charset {
    /// Cuántos bytes admite como máximo un valor de este charset.
    #[must_use]
    pub fn max_len(self) -> usize {
        match self {
            Self::Model | Self::Id => 128,
            Self::Slug => 64,
        }
    }

    /// Los caracteres no alfanuméricos que admite, además de las letras ASCII y los dígitos.
    fn punctuation(self) -> &'static [u8] {
        match self {
            Self::Model => b"._:/@#-",
            Self::Id => b"._:-",
            Self::Slug => b"._-",
        }
    }

    fn allows(self, byte: u8) -> bool {
        byte.is_ascii_alphanumeric() || self.punctuation().contains(&byte)
    }
}

/// Por qué [`safe_value`] rechazó un valor.
///
/// El mensaje no repite el valor: solo dice dónde falla. Que lo que llega no sea siempre un modelo o un
/// id es justo lo que esta comprobación vigila, y un valor mal formado puede ser cualquier cosa.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[non_exhaustive]
pub enum ValueRejected {
    /// El valor está vacío.
    #[error("the value is empty")]
    Empty,
    /// El valor es más largo que el máximo del charset.
    #[error("the value is {len} bytes long, more than the {max} allowed")]
    TooLong {
        /// La longitud del valor, en bytes.
        len: usize,
        /// El máximo del charset ([`Charset::max_len`]).
        max: usize,
    },
    /// El valor empieza por `-`: un CLI lo leería como un flag y no como un valor.
    #[error("the value starts with `-`, so a CLI would read it as a flag")]
    LeadingDash,
    /// El valor contiene un carácter que el charset no admite.
    #[error("the value has the character {ch:?} at byte {position}, which is not allowed")]
    InvalidChar {
        /// El índice, en bytes, del primer carácter no admitido.
        position: usize,
        /// El carácter.
        ch: char,
    },
}

/// Comprueba que `value` es un valor seguro para el argv de un CLI según `charset` y lo devuelve tal
/// cual, sin copiarlo.
///
/// Se comprueba, en este orden: que no esté vacío, que no pase del máximo del charset
/// ([`Charset::max_len`]), que no empiece por `-` y que todos sus caracteres estén admitidos.
///
/// # Errors
///
/// [`ValueRejected`], con el primer motivo que encaja.
///
/// ```
/// use af_process::argval::{Charset, ValueRejected, safe_value};
///
/// assert_eq!(safe_value("", Charset::Id), Err(ValueRejected::Empty));
/// assert_eq!(safe_value("-x", Charset::Slug), Err(ValueRejected::LeadingDash));
/// assert_eq!(
///     safe_value("a b", Charset::Slug),
///     Err(ValueRejected::InvalidChar { position: 1, ch: ' ' }),
/// );
/// ```
pub fn safe_value(value: &str, charset: Charset) -> Result<&str, ValueRejected> {
    if value.is_empty() {
        return Err(ValueRejected::Empty);
    }
    let max = charset.max_len();
    if value.len() > max {
        return Err(ValueRejected::TooLong {
            len: value.len(),
            max,
        });
    }
    if value.starts_with('-') {
        return Err(ValueRejected::LeadingDash);
    }
    // El primer carácter no admitido: `char_indices` da el carácter entero también si no es ASCII.
    for (position, ch) in value.char_indices() {
        if !(ch.is_ascii() && charset.allows(ch as u8)) {
            return Err(ValueRejected::InvalidChar { position, ch });
        }
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Charset; 3] = [Charset::Model, Charset::Id, Charset::Slug];

    #[test]
    fn accepts_realistic_values() {
        for model in [
            "opus",
            "claude-haiku-4-5-20251001",
            "gpt-5.1-codex",
            "anthropic/claude-sonnet-4#high",
            "us.anthropic.claude-3-5-sonnet-20241022-v2:0",
            "arn:aws:bedrock/model@v1",
        ] {
            assert_eq!(safe_value(model, Charset::Model), Ok(model), "{model}");
        }
        for id in [
            "3b9f6c1e-8d2a-4f7e-9a51-0c4d2e7b6a18",
            "ses_01HZX3",
            "conv:42",
        ] {
            assert_eq!(safe_value(id, Charset::Id), Ok(id), "{id}");
        }
        for slug in ["fix-login", "p2.2", "refactor_core", "A1"] {
            assert_eq!(safe_value(slug, Charset::Slug), Ok(slug), "{slug}");
        }
    }

    /// `af-process` no puede depender de `af-core`, así que `Charset::Model` repite la
    /// regla de `af_core::config::is_valid_model_id`. Este es el corpus de sus tests
    /// (`af-core/tests/config.rs`): si uno cambia sin el otro, falla uno de los dos.
    #[test]
    fn model_charset_agrees_with_the_core_config_validation() {
        let long_ok = "m".repeat(128);
        for ok in [
            "opus",
            "sonnet",
            "claude-haiku-4-5-20251001",
            "gpt-5",
            "gpt-5.1-codex",
            "anthropic/claude-sonnet-4.5",
            "openai/gpt-5#high",
            "provider:model@2026-10",
            "a",
            "A_b.c",
            long_ok.as_str(),
        ] {
            assert_eq!(safe_value(ok, Charset::Model), Ok(ok), "{ok:?}");
        }
        let too_long = "m".repeat(129);
        for bad in [
            "",
            " ",
            "a b",
            " opus",
            "opus ",
            "a;b",
            "a&&b",
            "a|b",
            "$(id)",
            "`id`",
            "a\nb",
            "a\tb",
            "a\0b",
            "a\"b",
            "a'b",
            "a\\b",
            "a*",
            "a<b",
            "a=b",
            "modèle",
            "モデル",
            "-x",
            "--dangerously-skip-permissions",
            too_long.as_str(),
        ] {
            assert!(safe_value(bad, Charset::Model).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn returns_the_same_slice() {
        let value = String::from("opus");
        let checked = safe_value(&value, Charset::Model).expect("valid");
        assert!(std::ptr::eq(checked, value.as_str()));
    }

    #[test]
    fn rejects_empty_and_leading_dash_for_every_charset() {
        for charset in ALL {
            assert_eq!(safe_value("", charset), Err(ValueRejected::Empty));
            assert_eq!(safe_value("-", charset), Err(ValueRejected::LeadingDash));
            assert_eq!(
                safe_value("--dangerously-skip-permissions", charset),
                Err(ValueRejected::LeadingDash),
            );
            // Un guion en cualquier otra posición es un carácter normal.
            assert_eq!(safe_value("a-b-", charset), Ok("a-b-"));
        }
    }

    #[test]
    fn length_limits_are_inclusive() {
        for charset in ALL {
            let max = charset.max_len();
            assert!(safe_value(&"a".repeat(max), charset).is_ok());
            assert_eq!(
                safe_value(&"a".repeat(max + 1), charset),
                Err(ValueRejected::TooLong { len: max + 1, max }),
            );
        }
        assert_eq!(Charset::Model.max_len(), 128);
        assert_eq!(Charset::Id.max_len(), 128);
        assert_eq!(Charset::Slug.max_len(), 64);
    }

    #[test]
    fn length_is_checked_before_content() {
        let long_and_bad = format!("{} ", "a".repeat(200));
        assert!(matches!(
            safe_value(&long_and_bad, Charset::Model),
            Err(ValueRejected::TooLong { .. })
        ));
    }

    /// Todo el ASCII, byte a byte: lo único que se admite es lo documentado.
    #[test]
    fn only_the_documented_ascii_characters_are_allowed() {
        for charset in ALL {
            for byte in 0u8..=0x7f {
                let ch = char::from(byte);
                // `x` delante: el guion inicial se rechaza antes y no es lo que se mide aquí.
                let value = format!("x{ch}");
                let expected = ch.is_ascii_alphanumeric() || charset.punctuation().contains(&byte);
                assert_eq!(
                    safe_value(&value, charset).is_ok(),
                    expected,
                    "{charset:?} con {ch:?}"
                );
            }
        }
    }

    #[test]
    fn rejects_shell_metacharacters_whitespace_and_line_breaks() {
        for bad in [
            "a b",
            "a\tb",
            "a\nb",
            "a\rb",
            "a\0b",
            "a;b",
            "a&b",
            "a|b",
            "a`b",
            "a$b",
            "a(b",
            "a<b",
            "a>b",
            "a\"b",
            "a'b",
            "a\\b",
            "a%b",
            "a^b",
            "a!b",
            "a*b",
            "a?b",
            "a=b",
            "a,b",
            "a{b",
            "a~b",
            "a\u{7f}b",
            "a\u{1b}[0mb",
        ] {
            for charset in ALL {
                assert!(
                    matches!(
                        safe_value(bad, charset),
                        Err(ValueRejected::InvalidChar { position: 1, .. })
                    ),
                    "{charset:?} aceptó {bad:?}"
                );
            }
        }
    }

    #[test]
    fn charsets_differ_where_documented() {
        // `/`, `@` y `#` solo en los modelos; `:` también en los ids.
        assert!(safe_value("a/b", Charset::Model).is_ok());
        assert!(safe_value("a@b", Charset::Model).is_ok());
        assert!(safe_value("a#b", Charset::Model).is_ok());
        for charset in [Charset::Id, Charset::Slug] {
            for bad in ["a/b", "a@b", "a#b"] {
                assert!(safe_value(bad, charset).is_err(), "{charset:?} {bad}");
            }
        }
        assert!(safe_value("a:b", Charset::Model).is_ok());
        assert!(safe_value("a:b", Charset::Id).is_ok());
        assert!(safe_value("a:b", Charset::Slug).is_err());
    }

    #[test]
    fn non_ascii_is_rejected_with_the_whole_character() {
        assert_eq!(
            safe_value("modèle", Charset::Model),
            Err(ValueRejected::InvalidChar {
                position: 3,
                ch: 'è'
            }),
        );
        // Letras y dígitos de otros alfabetos, y confusables: ninguno es ASCII.
        for bad in [
            "mode１",
            "аpple",
            "a\u{200b}b",
            "a\u{2028}b",
            "a\u{85}b",
            "日本",
        ] {
            assert!(
                matches!(
                    safe_value(bad, Charset::Model),
                    Err(ValueRejected::InvalidChar { .. })
                ),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn messages_do_not_echo_the_value() {
        let secret = "sk-ant-api03-SECRET value";
        let message = safe_value(secret, Charset::Model)
            .expect_err("a space is not allowed")
            .to_string();
        assert!(!message.contains("SECRET"), "{message}");
        assert!(!message.contains("sk-ant"), "{message}");
    }
}
