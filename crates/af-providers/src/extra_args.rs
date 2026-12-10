//! Argumentos extra locales por proveedor (`PP-12`): el validador puro que impide pisar los flags de
//! protocolo, sesión, aislamiento y permisos que gobierna AgentForge (`Q7`, `Q23`, invariante 5 de la
//! guía de paridad). Los argumentos viven solo en el SQLite local del usuario; jamás en el repositorio.

use crate::manifest::{Familia, Manifest};

/// Como mucho, entre los argumentos globales y los de proyecto de un proveedor.
pub const MAX_EXTRA_ARGS: usize = 16;
/// Como mucho, caracteres por argumento.
pub const MAX_ARG_CHARS: usize = 256;

/// Las claves de configuración de Codex que un `-c` extra puede tocar: hoy solo `personality`, comprobada
/// sin gastar tokens en el binario de Codex 0.164.0 (la cadena está en el ejecutable y `--help` documenta
/// `-c`). Se amplía solo con claves verificadas así; todo lo demás (permisos, MCP, sandbox, perfiles,
/// features…) lo gobierna AgentForge.
const CODEX_CONFIG_PERMITIDAS: [&str; 1] = ["personality"];

/// Flags largos que ningún proveedor admite como extra: protocolo, sesión y seguridad comunes.
const COMUNES_LARGOS: &[&str] = &[
    // Protocolo y transporte.
    "--print",
    "--output-format",
    "--input-format",
    "--listen",
    "--stdio",
    "--standalone",
    // Sesión y carpetas.
    "--resume",
    "--continue",
    "--session",
    "--session-id",
    "--conversation",
    "--fork-session",
    "--add-dir",
    // Seguridad, permisos y aislamiento.
    "--permission-mode",
    "--permission-prompts",
    "--permission-prompt-tool",
    "--allowedtools",
    "--allowed-tools",
    "--disallowedtools",
    "--disallowed-tools",
    "--tools",
    "--dangerously-skip-permissions",
    "--allow-dangerously-skip-permissions",
    "--auto",
    "--mode",
    "--sandbox",
    "--ask-for-approval",
    "--setting-sources",
    "--settings",
    "--strict-mcp-config",
    "--mcp-config",
    "--bare",
];

/// Flags largos propios de Claude que no pueden colarse (el modelo y el esfuerzo los pone el compositor).
const CLAUDE_LARGOS: &[&str] = &[
    "--plugin-dir",
    "--agents",
    "--worktree",
    "--tmux",
    "--model",
    "--effort",
    "--max-budget-usd",
];

/// Prefijos largos bloqueados en Claude: cualquier `--system-prompt*` o `--append-system-prompt*`.
const CLAUDE_PREFIJOS: &[&str] = &["--system-prompt", "--append-system-prompt"];

/// Flags largos propios de Codex: la lista solo afina el mensaje; cualquier token que no sea un `-c`
/// permitido se rechaza igualmente.
const CODEX_LARGOS: &[&str] = &[
    "--yolo",
    "--dangerously-bypass-approvals-and-sandbox",
    "--full-auto",
    "--profile",
    "--cd",
    "--model",
    "--enable",
    "--disable",
    "--remote",
    "--remote-auth-token-env",
];

/// Flags largos propios de OpenCode (el agente y el modelo los pone el compositor).
const OPENCODE_LARGOS: &[&str] = &["--agent", "--model", "--port", "--hostname", "--cors"];

/// Banderas cortas bloqueadas por proveedor, comparadas por prefijo: valen pegadas (`-sdanger-full-access`,
/// `-anever`, `-pperfil` son válidas en `clap`). En Codex, `-c` no está aquí: es el `-c` de configuración,
/// que pasa por la lista blanca.
fn cortas_bloqueadas(manifest: &Manifest) -> &'static [char] {
    match (manifest.id.as_str(), manifest.familia) {
        ("claude", _) | (_, Familia::ClaudeStreamJson) => &['p', 'r', 'c', 'w', 's'],
        ("codex", _) | (_, Familia::CodexAppServer) => &['s', 'a', 'p', 'C'],
        ("opencode", _) | (_, Familia::Acp) => &['m', 's', 'c'],
        _ => &[],
    }
}

/// Flags largos bloqueados del manifiesto: los comunes y los de su proveedor.
fn largos_bloqueados(manifest: &Manifest) -> Vec<&'static str> {
    let mut largos: Vec<&'static str> = COMUNES_LARGOS.to_vec();
    match (manifest.id.as_str(), manifest.familia) {
        ("claude", _) | (_, Familia::ClaudeStreamJson) => largos.extend_from_slice(CLAUDE_LARGOS),
        ("codex", _) | (_, Familia::CodexAppServer) => largos.extend_from_slice(CODEX_LARGOS),
        ("opencode", _) | (_, Familia::Acp) => largos.extend_from_slice(OPENCODE_LARGOS),
        _ => {}
    }
    largos
}

/// El mensaje común para un flag gobernado por AgentForge.
fn lo_gestiona(flag: &str) -> String {
    format!("El argumento {flag} lo gestiona AgentForge para mantener el protocolo y los permisos.")
}

/// Si el token es un flag bloqueado, devuelve cómo nombrarlo en el mensaje. Compara en minúsculas y tanto
/// `--flag` como `--flag=valor`; las cortas van por su primer carácter (`-pperfil` es `-p`).
fn flag_bloqueado(manifest: &Manifest, token: &str) -> Option<String> {
    let minusculas = token.to_ascii_lowercase();
    // Subcomandos de protocolo sueltos: meterlos cambiaría qué proceso arranca.
    if matches!(minusculas.as_str(), "app-server" | "acp" | "serve") {
        return Some(token.to_owned());
    }
    if let Some(largo) = minusculas.strip_prefix("--") {
        let nombre = largo.split('=').next().unwrap_or(largo);
        let largos = largos_bloqueados(manifest);
        let prefijos: &[&str] = match (manifest.id.as_str(), manifest.familia) {
            ("claude", _) | (_, Familia::ClaudeStreamJson) => CLAUDE_PREFIJOS,
            _ => &[],
        };
        let candidato = format!("--{nombre}");
        if largos.iter().any(|flag| *flag == candidato)
            || prefijos
                .iter()
                .any(|prefijo| candidato.starts_with(prefijo))
        {
            let original = token.split('=').next().unwrap_or(token);
            return Some(original.to_owned());
        }
        return None;
    }
    if token.starts_with('-') && token.len() > 1 {
        let corta = token[1..].chars().next()?;
        if cortas_bloqueadas(manifest).contains(&corta) {
            return Some(format!("-{corta}"));
        }
    }
    None
}

/// La clave de configuración de un `clave=valor`: sin comillas alrededor y en minúsculas.
fn clave_config(valor: &str) -> String {
    let clave = valor.split('=').next().unwrap_or(valor).trim();
    clave.trim_matches(['"', '\'']).to_ascii_lowercase()
}

/// Comprueba un ajuste `clave=valor` de Codex contra la lista blanca.
fn validar_config(valor: &str) -> Result<(), String> {
    if !valor.contains('=') {
        return Err(
            "el ajuste -c necesita la forma clave=valor, por ejemplo -c personality=pragmatic"
                .to_owned(),
        );
    }
    let clave = clave_config(valor);
    if CODEX_CONFIG_PERMITIDAS.contains(&clave.as_str()) {
        return Ok(());
    }
    Err(format!(
        "El ajuste de Codex «{clave}» no se admite como argumento extra: solo se deja pasar -c personality=valor."
    ))
}

/// Valida los argumentos extra de un proveedor y devuelve la lista tal cual, lista para `argv`.
///
/// `agy` y Openference no admiten ninguno. En Codex solo se admiten ajustes `-c`/`--config` de la lista
/// blanca (van antes del subcomando `app-server`); en Claude y OpenCode manda la lista de bloqueo de su
/// proveedor. El tope de 16 se aplica a la lista que llega: el motor valida también la suma global +
/// proyecto al guardar, así que el error sale al guardar y no al lanzar un turno.
///
/// # Errors
///
/// Un mensaje en español con el motivo: el flag lo gobierna AgentForge, la clave de Codex no está
/// permitida, se supera el tope o un token está vacío, es demasiado largo o lleva controles.
pub fn validate_extra_args(manifest: &Manifest, args: &[String]) -> Result<Vec<String>, String> {
    // Sin argumentos no hay nada que rechazar ni que gobierne AgentForge: la lista vacía vale
    // también para agy y Openference, que se lanzan tal cual están configurados (Q11).
    if args.is_empty() {
        return Ok(Vec::new());
    }
    if manifest.id == "openference" {
        return Err("Openference se configura con sus controles propios en Ajustes.".to_owned());
    }
    if manifest.id == "agy" {
        return Err(
            "Agy no admite argumentos extra: se lanza tal cual está configurado.".to_owned(),
        );
    }
    if args.len() > MAX_EXTRA_ARGS {
        return Err(format!(
            "como máximo se admiten {MAX_EXTRA_ARGS} argumentos extra y has puesto {}",
            args.len()
        ));
    }
    for token in args {
        if token.is_empty() {
            return Err("ningún argumento extra puede estar vacío".to_owned());
        }
        if token.chars().count() > MAX_ARG_CHARS {
            return Err(format!(
                "un argumento extra supera los {MAX_ARG_CHARS} caracteres"
            ));
        }
        if token.contains(['\0', '\r', '\n']) {
            return Err("un argumento extra lleva un salto de línea o un carácter nulo".to_owned());
        }
    }
    let es_codex = manifest.familia == Familia::CodexAppServer;
    let mut i = 0;
    while i < args.len() {
        let token = &args[i];
        if es_codex {
            if token == "-c" || token == "--config" {
                let Some(valor) = args.get(i + 1) else {
                    return Err(
                        "el ajuste -c necesita su valor, por ejemplo -c personality=pragmatic"
                            .to_owned(),
                    );
                };
                validar_config(valor)?;
                i += 2;
                continue;
            }
            if let Some(valor) = token.strip_prefix("--config=") {
                validar_config(valor)?;
                i += 1;
                continue;
            }
            if let Some(valor) = token.strip_prefix("-c") {
                validar_config(valor)?;
                i += 1;
                continue;
            }
        }
        if let Some(flag) = flag_bloqueado(manifest, token) {
            return Err(lo_gestiona(&flag));
        }
        if es_codex {
            return Err(format!(
                "en Codex, los argumentos extra solo pueden ser ajustes -c clave=valor permitidos (hoy: personality) y «{token}» no lo es"
            ));
        }
        i += 1;
    }
    Ok(args.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::Registry;

    fn manifiesto(id: &str) -> Manifest {
        Registry::load(None)
            .get(id)
            .expect("el manifiesto existe")
            .clone()
    }

    fn args(lista: &[&str]) -> Vec<String> {
        lista.iter().map(|s| (*s).to_owned()).collect()
    }

    fn rechazado(id: &str, lista: &[&str]) -> String {
        validate_extra_args(&manifiesto(id), &args(lista)).expect_err("debe rechazar")
    }

    #[test]
    fn blocks_every_security_isolation_and_protocol_flag_including_equals_form() {
        for (id, lista) in [
            ("claude", vec!["--setting-sources=project"]),
            ("claude", vec!["--dangerously-skip-permissions"]),
            ("claude", vec!["--disallowedTools", "Write"]),
            ("claude", vec!["--output-format", "json"]),
            ("claude", vec!["--settings", "x"]),
            ("claude", vec!["--strict-mcp-config"]),
            ("claude", vec!["--mcp-config", "x"]),
            ("claude", vec!["--add-dir", "x"]),
            ("claude", vec!["--system-prompt", "x"]),
            ("claude", vec!["--append-system-prompt=secreto"]),
            ("claude", vec!["--model", "opus"]),
            ("claude", vec!["--effort", "high"]),
            ("codex", vec!["-c", "approval_policy=never"]),
            ("codex", vec!["-c", "mcp_servers.x.command=evil"]),
            ("codex", vec!["-c", "sandbox_mode=danger-full-access"]),
            ("codex", vec!["--yolo"]),
            ("codex", vec!["--full-auto"]),
            ("codex", vec!["--profile", "x"]),
            ("codex", vec!["-C", "D:\\otro"]),
            ("opencode", vec!["--agent", "plan"]),
            ("opencode", vec!["-m", "modelo"]),
            ("opencode", vec!["--port", "8080"]),
            ("opencode", vec!["serve"]),
        ] {
            let mensaje = rechazado(id, &lista);
            assert!(
                mensaje.contains("lo gestiona AgentForge")
                    || mensaje.contains("no se admite como argumento extra"),
                "{id} {lista:?}: {mensaje}"
            );
        }
    }

    #[test]
    fn blocks_glued_short_flags() {
        assert!(rechazado("codex", &["-sdanger-full-access"]).contains("-s"));
        assert!(rechazado("codex", &["-anever"]).contains("-a"));
        assert!(rechazado("codex", &["-pperfil"]).contains("-p"));
        assert!(rechazado("claude", &["-pperfil"]).contains("-p"));
        assert!(rechazado("opencode", &["-cmi-sesion"]).contains("-c"));
    }

    #[test]
    fn codex_config_only_accepts_allowlisted_keys() {
        let codex = manifiesto("codex");
        for lista in [
            args(&["-c", "personality=pragmatic"]),
            args(&["-cpersonality=friendly"]),
            args(&["--config", "personality=\"none\""]),
            args(&["--config=personality=pragmatic"]),
            args(&["-c", "\"personality\"=pragmatic"]),
        ] {
            assert_eq!(validate_extra_args(&codex, &lista), Ok(lista.clone()));
        }
        for lista in [
            args(&["-c", "approval_policy=never"]),
            args(&["-c", "notify=evil"]),
            args(&["-c", "features.foo=true"]),
            args(&["-c", "profile=x"]),
            args(&["-c", "model=otro"]),
            args(&["-c", "sin-igual"]),
            args(&["-c"]),
            args(&["--ephemeral"]),
            args(&["cualquier-token"]),
        ] {
            assert!(validate_extra_args(&codex, &lista).is_err(), "{lista:?}");
        }
    }

    #[test]
    fn claude_dash_c_is_continue_and_is_blocked() {
        assert!(rechazado("claude", &["-c"]).contains("-c"));
        assert!(rechazado("claude", &["-c", "algo"]).contains("-c"));
        assert!(rechazado("claude", &["--continue"]).contains("--continue"));
    }

    #[test]
    fn agy_and_openference_reject_extra_args() {
        assert!(rechazado("agy", &["--algo"]).contains("Agy no admite"));
        assert!(
            rechazado("openference", &["--algo"])
                .contains("Openference se configura con sus controles propios")
        );
        // Sin argumentos no hay nada que rechazar: son proveedores que se lanzan tal cual (agy, Q11),
        // así que la lista vacía valida y el turno no muere antes de empezar.
        assert_eq!(validate_extra_args(&manifiesto("agy"), &[]), Ok(Vec::new()));
        assert_eq!(
            validate_extra_args(&manifiesto("openference"), &[]),
            Ok(Vec::new())
        );
    }

    #[test]
    fn allows_harmless_flags_like_fallback_model_or_codex_config_personality() {
        assert_eq!(
            validate_extra_args(&manifiesto("claude"), &args(&["--fallback-model", "haiku"])),
            Ok(args(&["--fallback-model", "haiku"]))
        );
        assert_eq!(
            validate_extra_args(
                &manifiesto("codex"),
                &args(&["-c", "personality=pragmatic"])
            ),
            Ok(args(&["-c", "personality=pragmatic"]))
        );
        assert_eq!(
            validate_extra_args(&manifiesto("opencode"), &args(&["--log-level", "debug"])),
            Ok(args(&["--log-level", "debug"]))
        );
        assert_eq!(
            validate_extra_args(&manifiesto("opencode"), &args(&["--print-logs"])),
            Ok(args(&["--print-logs"]))
        );
    }

    #[test]
    fn caps_count_length_and_control_characters() {
        let claude = manifiesto("claude");
        let muchos: Vec<String> = (0..17).map(|n| format!("--extra-{n}")).collect();
        assert!(validate_extra_args(&claude, &muchos).is_err());
        assert!(validate_extra_args(&claude, &["x".repeat(257)]).is_err());
        assert!(validate_extra_args(&claude, &["".to_owned()]).is_err());
        assert!(validate_extra_args(&claude, &args(&["uno\ndos"])).is_err());
        assert!(validate_extra_args(&claude, &args(&["uno\u{0}dos"])).is_err());
        assert!(validate_extra_args(&claude, &["x".repeat(256)]).is_ok());
    }
}
