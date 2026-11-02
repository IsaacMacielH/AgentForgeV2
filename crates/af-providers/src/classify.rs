//! Clasificación de los errores de Claude Code.

use af_core::agent::ProviderErrorKind;

/// Clasifica un mensaje de error de la CLI.
#[must_use]
pub fn classify_error(message: &str) -> ProviderErrorKind {
    let lower = message.to_ascii_lowercase();
    let any = |needles: &[&str]| needles.iter().any(|needle| lower.contains(needle));
    if any(&[
        "authentication",
        "not logged in",
        "not signed in",
        "/login",
        "unauthorized",
        "unauthenticated",
        "invalid api key",
        "api key not valid",
        "api_key_invalid",
    ]) {
        ProviderErrorKind::Auth
    } else if any(&[
        "rate_limit",
        "rate limit",
        "too many requests",
        "429",
        "usage limit",
        "hit your limit",
        "limit reached",
    ]) {
        ProviderErrorKind::RateLimit
    } else if any(&["overloaded", "529", "service unavailable"]) {
        ProviderErrorKind::Overloaded
    } else if any(&["network", "connection refused", "timed out connecting"]) {
        ProviderErrorKind::Network
    } else if any(&[
        "syntax error",
        "unexpected token",
        "invalid json",
        "requires --verbose",
        "unknown option",
    ]) {
        ProviderErrorKind::Protocol
    } else {
        ProviderErrorKind::Other
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_family_is_recognized() {
        for (message, kind) in [
            ("Not logged in · Please run /login", ProviderErrorKind::Auth),
            ("authentication_failed", ProviderErrorKind::Auth),
            ("You've hit your limit", ProviderErrorKind::RateLimit),
            ("API Error: 529 Overloaded", ProviderErrorKind::Overloaded),
            ("network error", ProviderErrorKind::Network),
            ("error: unknown option '--x'", ProviderErrorKind::Protocol),
            ("algo raro", ProviderErrorKind::Other),
        ] {
            assert_eq!(classify_error(message), kind, "{message}");
        }
    }
}
