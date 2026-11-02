//! Evaluación de concesiones (`docs/v2/04-plan.md` §3). Puro.
//!
//! Orden: `deny` → `ask` → `allow` → valor del modo. `deny` siempre gana, también en Acceso total.

use crate::model::{Acceso, Ambito, Concesion, ConversacionId, Efecto, ModoPermisos, Sujeto};

/// Una acción que pide una CLI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request<'a> {
    /// La herramienta, como `Write` o `mcp:servidor:herramienta`.
    pub tool: &'a str,
    /// El comando, si la herramienta ejecuta uno.
    pub command: Option<&'a str>,
    /// La ruta, si la herramienta toca un archivo.
    pub path: Option<&'a str>,
    /// El acceso que necesita sobre esa ruta.
    pub access: Acceso,
    /// La CLI.
    pub cli: &'a str,
    /// La conversación.
    pub conversation: &'a ConversacionId,
}

/// Lo que se hace con una acción.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// Se permite.
    Allow,
    /// Se pregunta.
    Ask,
    /// Se rechaza.
    Deny,
}

/// Lo que un comando no puede contener para entrar por una regla de prefijo. Con ellos se pregunta,
/// y así `cargo test; rm -rf .` no entra por `cargo test *`.
const SHELL_METACHARACTERS: [&str; 8] = [";", "&", "|", ">", "<", "`", "$(", "\n"];

/// Si el comando contiene metacaracteres de shell.
#[must_use]
pub fn has_shell_metacharacters(command: &str) -> bool {
    SHELL_METACHARACTERS.iter().any(|m| command.contains(m))
}

/// Si un comando coincide con una regla: exacta, o por prefijo con un `*` final.
#[must_use]
pub fn command_matches(pattern: &str, command: &str) -> bool {
    let command = command.trim();
    let pattern = pattern.trim();
    let Some(prefix) = pattern.strip_suffix('*') else {
        return pattern == command;
    };
    if has_shell_metacharacters(command) {
        return false;
    }
    // `cargo test *` admite `cargo test` y `cargo test x`, no `cargo testing`.
    let prefix = prefix.trim_end();
    command == prefix
        || command
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.starts_with(char::is_whitespace))
}

/// Si una herramienta coincide con un patrón, con `*` como comodín final.
#[must_use]
pub fn tool_matches(pattern: &str, tool: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(prefix) => tool.starts_with(prefix),
        None => pattern == tool,
    }
}

/// Una ruta como unidad y componentes en minúsculas, tanto de Windows como de WSL. `None` si es
/// relativa, si no se reconoce o si lleva `..`: una ruta así nunca entra por una regla.
#[must_use]
pub fn normalize_path(path: &str) -> Option<(String, Vec<String>)> {
    let path = path
        .strip_prefix(r"\\?\")
        .unwrap_or(path)
        .replace('\\', "/");
    let (root, rest) = if let Some(rest) = path.strip_prefix("/mnt/") {
        let (drive, rest) = rest.split_once('/').unwrap_or((rest, ""));
        if drive.len() != 1 {
            return None;
        }
        (drive.to_ascii_lowercase(), rest.to_owned())
    } else if path.len() >= 2
        && path.as_bytes()[1] == b':'
        && path.as_bytes()[0].is_ascii_alphabetic()
    {
        (path[..1].to_ascii_lowercase(), path[2..].to_owned())
    } else {
        // Una ruta de Linux que no es una unidad montada.
        ("/".to_owned(), path.strip_prefix('/')?.to_owned())
    };
    let mut parts = Vec::new();
    for part in rest.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            other => parts.push(other.to_lowercase()),
        }
    }
    Some((root, parts))
}

/// Si `path` es `root` o está dentro, por componentes: `D:\Apps2` no está dentro de `D:\Apps`.
#[must_use]
pub fn path_within(root: &str, path: &str) -> bool {
    let (Some((root_drive, root_parts)), Some((drive, parts))) =
        (normalize_path(root), normalize_path(path))
    else {
        return false;
    };
    root_drive == drive
        && parts.len() >= root_parts.len()
        && parts[..root_parts.len()] == root_parts[..]
}

/// `path` relativa a `root`, con `/` y sus mayúsculas, si está dentro.
#[must_use]
pub fn relative_to(root: &str, path: &str) -> Option<String> {
    if !path_within(root, path) {
        return None;
    }
    let (_, root_parts) = normalize_path(root)?;
    let clean = path
        .strip_prefix(r"\\?\")
        .unwrap_or(path)
        .replace('\\', "/");
    let tail = match clean.strip_prefix("/mnt/") {
        Some(rest) => rest.split_once('/').map_or("", |(_, rest)| rest),
        None if clean.as_bytes().get(1) == Some(&b':') => &clean[2..],
        None => clean.strip_prefix('/')?,
    };
    let parts: Vec<&str> = tail
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect();
    Some(parts[root_parts.len()..].join("/"))
}

fn access_covers(granted: Acceso, needed: Acceso) -> bool {
    granted == Acceso::LecturaEscritura || needed == Acceso::Lectura
}

fn applies(grant: &Concesion, request: &Request<'_>) -> bool {
    if let Some(conversation) = &grant.conversacion
        && conversation != request.conversation
    {
        return false;
    }
    if let Ambito::Cli { proveedor } = &grant.ambito
        && proveedor != request.cli
    {
        return false;
    }
    match &grant.sujeto {
        Sujeto::Herramienta { patron } => tool_matches(patron, request.tool),
        Sujeto::Comando { patron } => request
            .command
            .is_some_and(|command| command_matches(patron, command)),
        Sujeto::Ruta { ruta, acceso } => {
            // Rechazar una lectura también rechaza escribir, y permitir escribir también permite leer.
            let covered = if grant.efecto == Efecto::Allow {
                access_covers(*acceso, request.access)
            } else {
                *acceso == Acceso::Lectura || request.access == Acceso::LecturaEscritura
            };
            covered && request.path.is_some_and(|path| path_within(ruta, path))
        }
    }
}

/// Qué pasa con una acción si ninguna concesión dice nada.
#[must_use]
pub fn mode_default(mode: ModoPermisos, request: &Request<'_>) -> Decision {
    let writes = request.access == Acceso::LecturaEscritura || request.command.is_some();
    match mode {
        // Solo llega aquí lo que la CLI decidió preguntar: una lectura dentro de la raíz no llega.
        ModoPermisos::SoloLectura => {
            if writes {
                Decision::Deny
            } else {
                Decision::Ask
            }
        }
        ModoPermisos::Preguntar => Decision::Ask,
        ModoPermisos::AceptarEdiciones => {
            if request.command.is_none() && request.path.is_some() {
                Decision::Allow
            } else {
                Decision::Ask
            }
        }
        ModoPermisos::Automatico | ModoPermisos::AccesoTotal => Decision::Allow,
    }
}

/// Evalúa una acción. `deny` → `ask` → `allow` → valor del modo.
#[must_use]
pub fn evaluate(grants: &[Concesion], mode: ModoPermisos, request: &Request<'_>) -> Decision {
    let any = |effect: Efecto| {
        grants
            .iter()
            .any(|grant| grant.efecto == effect && applies(grant, request))
    };
    if any(Efecto::Deny) {
        Decision::Deny
    } else if any(Efecto::Ask) {
        Decision::Ask
    } else if any(Efecto::Allow) {
        Decision::Allow
    } else {
        mode_default(mode, request)
    }
}

/// Si un comando parece llevar un secreto: entonces no se ofrece recordarlo.
#[must_use]
pub fn looks_like_secret(text: &str) -> bool {
    let lower = text.to_lowercase();
    [
        "password", "passwd", "secret", "token=", "api_key", "apikey", "bearer ", "sk-", "ghp_",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Alcance, ConcesionId};

    fn conversation() -> ConversacionId {
        ConversacionId("c".into())
    }

    fn grant(efecto: Efecto, sujeto: Sujeto) -> Concesion {
        Concesion {
            id: ConcesionId("g".into()),
            efecto,
            sujeto,
            alcance: Alcance::Siempre,
            ambito: Ambito::Todas,
            conversacion: None,
            huella_mcp: None,
        }
    }

    fn tool(patron: &str) -> Sujeto {
        Sujeto::Herramienta {
            patron: patron.into(),
        }
    }

    fn command(patron: &str) -> Sujeto {
        Sujeto::Comando {
            patron: patron.into(),
        }
    }

    fn folder(ruta: &str, acceso: Acceso) -> Sujeto {
        Sujeto::Ruta {
            ruta: ruta.into(),
            acceso,
        }
    }

    fn write_to<'a>(conv: &'a ConversacionId, path: &'a str) -> Request<'a> {
        Request {
            tool: "Write",
            command: None,
            path: Some(path),
            access: Acceso::LecturaEscritura,
            cli: "claude",
            conversation: conv,
        }
    }

    fn run<'a>(conv: &'a ConversacionId, cmd: &'a str) -> Request<'a> {
        Request {
            tool: "Bash",
            command: Some(cmd),
            path: None,
            access: Acceso::LecturaEscritura,
            cli: "claude",
            conversation: conv,
        }
    }

    const MODES: [ModoPermisos; 5] = [
        ModoPermisos::SoloLectura,
        ModoPermisos::Preguntar,
        ModoPermisos::AceptarEdiciones,
        ModoPermisos::Automatico,
        ModoPermisos::AccesoTotal,
    ];

    #[test]
    fn deny_wins_in_every_mode_and_over_any_allow() {
        let conv = conversation();
        let request = write_to(&conv, "D:\\a\\b.txt");
        let grants = [
            grant(Efecto::Allow, tool("Write")),
            grant(Efecto::Ask, tool("Write")),
            grant(Efecto::Deny, tool("Write")),
        ];
        for mode in MODES {
            assert_eq!(
                evaluate(&grants, mode, &request),
                Decision::Deny,
                "{mode:?}"
            );
        }
    }

    #[test]
    fn ask_beats_allow_and_allow_beats_the_mode() {
        let conv = conversation();
        let request = write_to(&conv, "D:\\a\\b.txt");
        let both = [
            grant(Efecto::Allow, tool("Write")),
            grant(Efecto::Ask, tool("Write")),
        ];
        assert_eq!(
            evaluate(&both, ModoPermisos::AccesoTotal, &request),
            Decision::Ask
        );
        let allow = [grant(Efecto::Allow, tool("Write"))];
        assert_eq!(
            evaluate(&allow, ModoPermisos::Preguntar, &request),
            Decision::Allow
        );
    }

    #[test]
    fn the_mode_decides_when_no_grant_applies() {
        let conv = conversation();
        let write = write_to(&conv, "D:\\a\\b.txt");
        let shell = run(&conv, "ls");
        let table = [
            (ModoPermisos::SoloLectura, Decision::Deny, Decision::Deny),
            (ModoPermisos::Preguntar, Decision::Ask, Decision::Ask),
            (
                ModoPermisos::AceptarEdiciones,
                Decision::Allow,
                Decision::Ask,
            ),
            (ModoPermisos::Automatico, Decision::Allow, Decision::Allow),
            (ModoPermisos::AccesoTotal, Decision::Allow, Decision::Allow),
        ];
        for (mode, for_write, for_shell) in table {
            assert_eq!(evaluate(&[], mode, &write), for_write, "{mode:?}");
            assert_eq!(evaluate(&[], mode, &shell), for_shell, "{mode:?}");
        }
    }

    #[test]
    fn a_prefix_rule_never_matches_a_command_with_shell_metacharacters() {
        assert!(command_matches("cargo test *", "cargo test"));
        assert!(command_matches("cargo test *", "cargo test -p af-core"));
        assert!(!command_matches("cargo test *", "cargo testing"));
        assert!(!command_matches("cargo test *", "cargo test; rm x"));
        for command in [
            "cargo test; rm x",
            "cargo test & rm x",
            "cargo test && rm x",
            "cargo test | rm x",
            "cargo test > x",
            "cargo test < x",
            "cargo test `rm x`",
            "cargo test $(rm x)",
            "cargo test\nrm x",
        ] {
            assert!(!command_matches("cargo test *", command), "{command}");
        }
        let conv = conversation();
        let grants = [grant(Efecto::Allow, command("cargo test *"))];
        assert_eq!(
            evaluate(
                &grants,
                ModoPermisos::Preguntar,
                &run(&conv, "cargo test; rm x")
            ),
            Decision::Ask
        );
        assert_eq!(
            evaluate(
                &grants,
                ModoPermisos::Preguntar,
                &run(&conv, "cargo test -q")
            ),
            Decision::Allow
        );
    }

    #[test]
    fn an_exact_rule_matches_only_that_command() {
        assert!(command_matches("git status", "  git status "));
        assert!(!command_matches("git status", "git status -s"));
        // Exacta sí puede llevar metacaracteres: el usuario aprobó justo ese comando.
        assert!(command_matches("a | b", "a | b"));
    }

    #[test]
    fn tools_match_with_a_final_wildcard() {
        assert!(tool_matches("mcp:servidor:*", "mcp:servidor:leer"));
        assert!(!tool_matches("mcp:servidor:*", "mcp:otro:leer"));
        assert!(tool_matches("Edit", "Edit"));
        assert!(!tool_matches("Edit", "EditFile"));
    }

    #[test]
    fn a_path_relative_to_its_root_keeps_its_case() {
        for path in [
            r"D:\Apps\Src\a.TXT",
            "D:/Apps/Src/a.TXT",
            "/mnt/d/apps/Src/a.TXT",
            r"\\?\D:\APPS\Src\a.TXT",
        ] {
            assert_eq!(
                relative_to(r"D:\Apps", path).as_deref(),
                Some("Src/a.TXT"),
                "{path}"
            );
        }
        assert_eq!(relative_to(r"D:\Apps", r"D:\Apps").as_deref(), Some(""));
        assert_eq!(relative_to(r"D:\Apps", r"D:\Otra\a"), None);
    }

    #[test]
    fn paths_compare_by_component_across_windows_and_wsl() {
        for path in [
            r"D:\Apps\a.txt",
            "D:/Apps/a.txt",
            "/mnt/d/Apps/a.txt",
            r"d:\apps\A.TXT",
            r"\\?\D:\Apps\a.txt",
        ] {
            assert!(path_within(r"D:\Apps", path), "{path}");
        }
        assert!(path_within(r"D:\Apps", r"D:\Apps"));
        assert!(!path_within(r"D:\Apps", r"D:\Apps2\a.txt"));
        assert!(!path_within(r"D:\Apps", r"E:\Apps\a.txt"));
        assert!(!path_within(r"D:\Apps", r"D:\Apps\..\Otra\a.txt"));
        assert!(!path_within(r"D:\Apps", "a.txt"));
        assert!(!path_within(r"D:\Apps", "/home/a/Apps/a.txt"));
    }

    #[test]
    fn a_folder_grant_covers_its_access() {
        let conv = conversation();
        let read = Request {
            tool: "Read",
            access: Acceso::Lectura,
            ..write_to(&conv, r"D:\a\b.txt")
        };
        let write = write_to(&conv, r"D:\a\b.txt");
        let reads = [grant(Efecto::Allow, folder(r"D:\a", Acceso::Lectura))];
        assert_eq!(
            evaluate(&reads, ModoPermisos::Preguntar, &read),
            Decision::Allow
        );
        assert_eq!(
            evaluate(&reads, ModoPermisos::Preguntar, &write),
            Decision::Ask
        );
        let writes = [grant(
            Efecto::Allow,
            folder(r"D:\a", Acceso::LecturaEscritura),
        )];
        assert_eq!(
            evaluate(&writes, ModoPermisos::Preguntar, &read),
            Decision::Allow
        );

        // Rechazar leer también rechaza escribir; rechazar escribir no rechaza leer.
        let no_read = [grant(Efecto::Deny, folder(r"D:\a", Acceso::Lectura))];
        assert_eq!(
            evaluate(&no_read, ModoPermisos::AccesoTotal, &write),
            Decision::Deny
        );
        let no_write = [grant(
            Efecto::Deny,
            folder(r"D:\a", Acceso::LecturaEscritura),
        )];
        assert_eq!(
            evaluate(&no_write, ModoPermisos::AccesoTotal, &write),
            Decision::Deny
        );
        assert_eq!(
            evaluate(&no_write, ModoPermisos::AccesoTotal, &read),
            Decision::Allow
        );
    }

    #[test]
    fn a_grant_only_applies_to_its_conversation_and_cli() {
        let conv = conversation();
        let other = ConversacionId("otra".into());
        let mut only_conv = grant(Efecto::Allow, tool("Write"));
        only_conv.conversacion = Some(conv.clone());
        let grants = [only_conv];
        assert_eq!(
            evaluate(&grants, ModoPermisos::Preguntar, &write_to(&conv, "D:\\a")),
            Decision::Allow
        );
        assert_eq!(
            evaluate(&grants, ModoPermisos::Preguntar, &write_to(&other, "D:\\a")),
            Decision::Ask
        );
        let mut only_codex = grant(Efecto::Allow, tool("Write"));
        only_codex.ambito = Ambito::Cli {
            proveedor: "codex".into(),
        };
        assert_eq!(
            evaluate(
                &[only_codex],
                ModoPermisos::Preguntar,
                &write_to(&conv, "D:\\a")
            ),
            Decision::Ask
        );
    }

    #[test]
    fn secrets_are_recognized() {
        assert!(looks_like_secret("curl -H 'Authorization: Bearer abc'"));
        assert!(looks_like_secret("export API_KEY=1"));
        assert!(!looks_like_secret("cargo test"));
    }
}
