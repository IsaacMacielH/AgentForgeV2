//! Los servidores MCP del usuario (OC-41): locales o remotos, globales o de un proyecto, encendidos o
//! apagados. Se guardan como un ajuste global. Los valores de variables y cabeceras pueden ser claves: nunca
//! se escriben en el registro, que solo ve nombres de servidor.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{ConversacionId, EspacioId, ServidorMcp, ServidorMcpId, TransporteMcp};
use af_providers::{ExtraMcp, Familia};

use crate::{Actor, internal};

const MCP_KEY: &str = "servidores_mcp";
const MAX_SERVERS: usize = 50;
const MAX_VALUE_CHARS: usize = 4000;
/// Nombres que no puede usar un servidor del usuario.
const RESERVED: &[&str] = &["agentforge"];
/// Lo más que puede llevar un servidor local.
const MAX_ARGS: usize = 50;

/// Si `name` es un nombre de variable de entorno: letras ASCII, cifras y `_`, sin empezar por cifra.
fn valid_env_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Si `name` es un nombre de cabecera: letras ASCII, cifras y `-`.
fn valid_header_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Si `value` no pasa del límite. El mensaje de error nombra el campo, nunca el valor.
fn check_length(field: &str, value: &str) -> Result<(), String> {
    if value.chars().count() > MAX_VALUE_CHARS {
        return Err(format!("{field} pasa de {MAX_VALUE_CHARS} caracteres"));
    }
    Ok(())
}

/// Por qué no vale, o `Ok`.
pub(crate) fn validate(servidor: &ServidorMcp) -> Result<(), String> {
    let nombre = &servidor.nombre;
    if !(1..=32).contains(&nombre.chars().count())
        || !nombre
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    {
        return Err(
            "el nombre lleva de 1 a 32 minúsculas, cifras, guiones o guiones bajos".to_owned(),
        );
    }
    if RESERVED.contains(&nombre.as_str()) {
        return Err(format!("el nombre {nombre} está reservado"));
    }
    match &servidor.transporte {
        TransporteMcp::Local { comando, args, env } => {
            if comando.trim().is_empty() {
                return Err("falta el comando".to_owned());
            }
            if comando.contains(['\n', '\r']) {
                return Err("el comando no puede tener saltos de línea".to_owned());
            }
            check_length("el comando", comando)?;
            if args.len() > MAX_ARGS {
                return Err(format!("no caben más de {MAX_ARGS} argumentos"));
            }
            for arg in args {
                check_length("un argumento", arg)?;
            }
            for (name, value) in env {
                if !valid_env_name(name) {
                    return Err(
                        "una variable lleva letras, cifras y guiones bajos, y no empieza por cifra"
                            .to_owned(),
                    );
                }
                check_length(&format!("la variable {name}"), value)?;
            }
        }
        TransporteMcp::Remoto { url, cabeceras } => {
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("la dirección empieza por http:// o https://".to_owned());
            }
            if url.chars().any(char::is_whitespace) {
                return Err("la dirección no puede tener espacios".to_owned());
            }
            check_length("la dirección", url)?;
            for (name, value) in cabeceras {
                if !valid_header_name(name) {
                    return Err("una cabecera lleva letras, cifras y guiones".to_owned());
                }
                check_length(&format!("la cabecera {name}"), value)?;
            }
        }
    }
    Ok(())
}

/// Los servidores activos que valen en ese proyecto. Uno del proyecto tapa a uno global del mismo nombre. Por nombre.
pub(crate) fn servers_for(list: &[ServidorMcp], espacio: &EspacioId) -> Vec<ServidorMcp> {
    let active = || list.iter().filter(|servidor| servidor.activo);
    let mut chosen: Vec<ServidorMcp> = active()
        .filter(|servidor| servidor.espacio.as_ref() == Some(espacio))
        .cloned()
        .collect();
    let global: Vec<ServidorMcp> = active()
        .filter(|servidor| servidor.espacio.is_none())
        .filter(|servidor| !chosen.iter().any(|own| own.nombre == servidor.nombre))
        .cloned()
        .collect();
    chosen.extend(global);
    chosen.sort_by(|a, b| a.nombre.cmp(&b.nombre));
    chosen
}

/// Una huella de cómo se llega al servidor: cambia si cambian el comando, los argumentos, la dirección, o los **nombres** de variables y cabeceras. No depende de sus valores.
pub(crate) fn fingerprint(servidor: &ServidorMcp) -> String {
    // `BTreeMap` da las claves ya ordenadas.
    let canonical = match &servidor.transporte {
        TransporteMcp::Local { comando, args, env } => {
            let names: Vec<&str> = env.keys().map(String::as_str).collect();
            format!(
                "local\0{comando}\0{}\0{}",
                args.join("\n"),
                names.join("\n")
            )
        }
        TransporteMcp::Remoto { url, cabeceras } => {
            let names: Vec<&str> = cabeceras.keys().map(String::as_str).collect();
            format!("remoto\0{url}\0{}", names.join("\n"))
        }
    };
    let mut hasher = DefaultHasher::new();
    canonical.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/// El servidor de una herramienta MCP: de `mcp__notas__leer`, `notas`. De otra herramienta, `None`.
pub(crate) fn server_of_tool(tool: &str) -> Option<&str> {
    let (server, rest) = tool.strip_prefix("mcp__")?.split_once("__")?;
    (!server.is_empty() && !rest.is_empty()).then_some(server)
}

/// Los que esa familia puede recibir, y los nombres de los que se quedan fuera.
pub(crate) fn extras_for(
    servers: &[ServidorMcp],
    familia: Familia,
) -> (Vec<ExtraMcp>, Vec<String>) {
    let (locales, remotos) = match familia {
        Familia::ClaudeStreamJson => (true, true),
        Familia::CodexAppServer | Familia::Acp => (true, false),
        Familia::HeadlessNdjson => (false, false),
    };
    let mut extra = Vec::new();
    let mut left_out = Vec::new();
    for servidor in servers {
        let nombre = servidor.nombre.clone();
        match &servidor.transporte {
            TransporteMcp::Local { comando, args, env } if locales => extra.push(ExtraMcp::Local {
                nombre,
                comando: comando.clone(),
                args: args.clone(),
                env: env
                    .iter()
                    .map(|(name, value)| (name.clone(), value.clone()))
                    .collect(),
            }),
            TransporteMcp::Remoto { url, cabeceras } if remotos => {
                extra.push(ExtraMcp::Remoto {
                    nombre,
                    url: url.clone(),
                    cabeceras: cabeceras
                        .iter()
                        .map(|(name, value)| (name.clone(), value.clone()))
                        .collect(),
                });
            }
            _ => left_out.push(nombre),
        }
    }
    (extra, left_out)
}

fn bad_request(message: String) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message,
    }
}

impl Actor {
    /// Lee los servidores MCP del usuario. Sin ninguno guardado, la lista queda vacía.
    pub(crate) fn load_user_mcp(&mut self) {
        self.user_mcp = self.read_json(MCP_KEY).unwrap_or_default();
    }

    /// Los servidores del usuario que valen en el proyecto de esa conversación.
    pub(crate) fn user_servers_of(&self, conversation: &ConversacionId) -> Vec<ServidorMcp> {
        self.conversations
            .get(conversation)
            .map(|state| servers_for(&self.user_mcp, &state.info.conversacion.espacio))
            .unwrap_or_default()
    }

    fn emit_user_mcp(&mut self) {
        let servidores = self.user_mcp.clone();
        self.emit(CoreEvent::McpServersChanged { servidores });
    }

    /// Crea uno, con el id vacío, o sustituye el que tiene ese id.
    pub(crate) fn save_mcp_server(&mut self, mut servidor: ServidorMcp) -> CommandResult {
        if let Err(message) = validate(&servidor) {
            return bad_request(message);
        }
        if let Some(espacio) = &servidor.espacio {
            match self.storage.espacios() {
                Ok(list) if list.iter().any(|known| known.id == *espacio) => {}
                Ok(_) => return bad_request("ese proyecto no existe".to_owned()),
                Err(error) => return internal(&error.to_string()),
            }
        }
        if self.user_mcp.iter().any(|other| {
            other.id != servidor.id
                && other.nombre == servidor.nombre
                && other.espacio == servidor.espacio
        }) {
            return bad_request(format!(
                "ya hay un servidor que se llama {}",
                servidor.nombre
            ));
        }
        if servidor.id.0.is_empty() {
            if self.user_mcp.len() >= MAX_SERVERS {
                return bad_request(format!("no caben más de {MAX_SERVERS} servidores MCP"));
            }
            servidor.id = ServidorMcpId(self.next_id("s"));
            self.user_mcp.push(servidor);
        } else if let Some(known) = self
            .user_mcp
            .iter_mut()
            .find(|known| known.id == servidor.id)
        {
            *known = servidor;
        } else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "ese servidor MCP no existe".to_owned(),
            };
        }
        if let Err(error) = self.write_json(MCP_KEY, &self.user_mcp) {
            return internal(&error);
        }
        self.emit_user_mcp();
        CommandResult::Done
    }

    /// Lo borra.
    pub(crate) fn remove_mcp_server(&mut self, id: &ServidorMcpId) -> CommandResult {
        self.user_mcp.retain(|servidor| servidor.id != *id);
        if let Err(error) = self.write_json(MCP_KEY, &self.user_mcp) {
            return internal(&error);
        }
        self.emit_user_mcp();
        CommandResult::Done
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    fn local(nombre: &str, comando: &str) -> ServidorMcp {
        ServidorMcp {
            id: ServidorMcpId(String::new()),
            nombre: nombre.to_owned(),
            transporte: TransporteMcp::Local {
                comando: comando.to_owned(),
                args: vec!["-y".to_owned()],
                env: BTreeMap::new(),
            },
            activo: true,
            espacio: None,
        }
    }

    fn remote(url: &str) -> ServidorMcp {
        ServidorMcp {
            id: ServidorMcpId(String::new()),
            nombre: "remoto".to_owned(),
            transporte: TransporteMcp::Remoto {
                url: url.to_owned(),
                cabeceras: BTreeMap::new(),
            },
            activo: true,
            espacio: None,
        }
    }

    fn with_env(mut servidor: ServidorMcp, name: &str, value: &str) -> ServidorMcp {
        if let TransporteMcp::Local { env, .. } = &mut servidor.transporte {
            env.insert(name.to_owned(), value.to_owned());
        }
        servidor
    }

    fn with_header(mut servidor: ServidorMcp, name: &str, value: &str) -> ServidorMcp {
        if let TransporteMcp::Remoto { cabeceras, .. } = &mut servidor.transporte {
            cabeceras.insert(name.to_owned(), value.to_owned());
        }
        servidor
    }

    fn with_args(mut servidor: ServidorMcp, count: usize) -> ServidorMcp {
        if let TransporteMcp::Local { args, .. } = &mut servidor.transporte {
            *args = vec!["a".to_owned(); count];
        }
        servidor
    }

    #[test]
    fn the_name_is_short_lowercase_and_not_reserved() {
        assert!(validate(&local("docs", "npx")).is_ok());
        assert!(validate(&local("mi_servidor-2", "npx")).is_ok());
        assert!(validate(&local(&"a".repeat(32), "npx")).is_ok());
        assert!(validate(&local("", "npx")).is_err());
        assert!(validate(&local(&"a".repeat(33), "npx")).is_err());
        assert!(validate(&local("Docs", "npx")).is_err());
        assert!(validate(&local("con espacio", "npx")).is_err());
        assert!(validate(&local("agentforge", "npx")).is_err());
    }

    #[test]
    fn a_local_server_needs_a_one_line_command_and_few_arguments() {
        assert!(validate(&local("docs", "  ")).is_err());
        assert!(validate(&local("docs", "npx\nrm")).is_err());
        assert!(validate(&local("docs", "npx\rrm")).is_err());
        assert!(validate(&with_args(local("docs", "npx"), 50)).is_ok());
        assert!(validate(&with_args(local("docs", "npx"), 51)).is_err());
    }

    #[test]
    fn variable_names_are_letters_digits_and_underscores_without_a_leading_digit() {
        let ok = |name: &str| validate(&with_env(local("docs", "npx"), name, "x")).is_ok();
        assert!(ok("CLAVE"));
        assert!(ok("_API_KEY2"));
        assert!(!ok(""));
        assert!(!ok("2CLAVE"));
        assert!(!ok("CON-GUION"));
        assert!(!ok("Ñ"));
    }

    #[test]
    fn a_remote_server_needs_an_http_address_without_spaces() {
        assert!(validate(&remote("https://example.com/mcp")).is_ok());
        assert!(validate(&remote("http://localhost:3000")).is_ok());
        assert!(validate(&remote("ftp://example.com")).is_err());
        assert!(validate(&remote("example.com")).is_err());
        assert!(validate(&remote("https://example.com/con espacio")).is_err());
    }

    #[test]
    fn header_names_are_letters_digits_and_dashes() {
        let ok = |name: &str| validate(&with_header(remote("https://x.dev"), name, "v")).is_ok();
        assert!(ok("Authorization"));
        assert!(ok("X-Api-Key2"));
        assert!(!ok(""));
        assert!(!ok("X_Api"));
        assert!(!ok("X Api"));
    }

    #[test]
    fn no_value_is_longer_than_the_limit() {
        let long = "a".repeat(MAX_VALUE_CHARS + 1);
        let fits = "a".repeat(MAX_VALUE_CHARS);
        assert!(validate(&local("docs", &fits)).is_ok());
        assert!(validate(&local("docs", &long)).is_err());
        let mut arg = local("docs", "npx");
        if let TransporteMcp::Local { args, .. } = &mut arg.transporte {
            args.push(long.clone());
        }
        assert!(validate(&arg).is_err());
        assert!(validate(&with_env(local("docs", "npx"), "CLAVE", &fits)).is_ok());
        assert!(validate(&with_env(local("docs", "npx"), "CLAVE", &long)).is_err());
        assert!(validate(&remote(&format!("https://{}", "a".repeat(MAX_VALUE_CHARS)))).is_err());
        assert!(validate(&with_header(remote("https://x.dev"), "X-Key", &fits)).is_ok());
        assert!(validate(&with_header(remote("https://x.dev"), "X-Key", &long)).is_err());
    }

    #[test]
    fn an_error_never_shows_a_value() {
        let secret = format!("secreto{}", "a".repeat(MAX_VALUE_CHARS));
        let error = validate(&with_env(local("docs", "npx"), "CLAVE", &secret)).unwrap_err();
        assert!(!error.contains("secreto"), "{error}");
    }

    #[test]
    fn servers_for_takes_the_active_ones_of_the_project_and_the_global_ones_by_name() {
        let espacio = EspacioId("e1".into());
        let mut zeta = local("zeta", "global");
        zeta.id = ServidorMcpId("s1".into());
        let mut docs_global = local("docs", "global");
        docs_global.id = ServidorMcpId("s2".into());
        let mut docs_own = local("docs", "propio");
        docs_own.espacio = Some(espacio.clone());
        let mut off = local("apagado", "npx");
        off.activo = false;
        let mut other = local("ajeno", "npx");
        other.espacio = Some(EspacioId("e2".into()));
        let mut own_off = local("zeta", "propio apagado");
        own_off.espacio = Some(espacio.clone());
        own_off.activo = false;
        let list = [zeta, docs_global, docs_own.clone(), off, other, own_off];

        let chosen = servers_for(&list, &espacio);
        let names: Vec<&str> = chosen.iter().map(|s| s.nombre.as_str()).collect();
        assert_eq!(names, ["docs", "zeta"]);
        assert_eq!(chosen[0], docs_own);
        // Uno del proyecto apagado no tapa al global.
        assert!(matches!(
            &chosen[1].transporte,
            TransporteMcp::Local { comando, .. } if comando == "global"
        ));
        let elsewhere = servers_for(&list, &EspacioId("e3".into()));
        let names: Vec<&str> = elsewhere.iter().map(|s| s.nombre.as_str()).collect();
        assert_eq!(names, ["docs", "zeta"]);
        assert!(matches!(
            &elsewhere[0].transporte,
            TransporteMcp::Local { comando, .. } if comando == "global"
        ));
    }

    fn names(extra: &[ExtraMcp]) -> Vec<&str> {
        extra
            .iter()
            .map(|extra| match extra {
                ExtraMcp::Local { nombre, .. } | ExtraMcp::Remoto { nombre, .. } => nombre.as_str(),
            })
            .collect()
    }

    #[test]
    fn server_of_tool_takes_the_server_of_an_mcp_tool() {
        assert_eq!(server_of_tool("mcp__notas__leer"), Some("notas"));
        assert_eq!(server_of_tool("mcp__mi-web__buscar__todo"), Some("mi-web"));
        assert_eq!(server_of_tool("Bash"), None);
        assert_eq!(server_of_tool("mcp__notas"), None);
        assert_eq!(server_of_tool("mcp____leer"), None);
        assert_eq!(server_of_tool("mcp__notas__"), None);
        assert_eq!(server_of_tool("mcp:notas:leer"), None);
    }

    #[test]
    fn extras_for_gives_each_family_what_it_can_receive() {
        let mut web = with_header(remote("https://x.dev/mcp"), "Authorization", "Bearer uno");
        web.nombre = "web".to_owned();
        let notas = with_env(local("notas", "npx"), "CLAVE", "uno");
        let list = [notas, web];

        let (extra, left_out) = extras_for(&list, Familia::ClaudeStreamJson);
        assert_eq!(names(&extra), ["notas", "web"]);
        assert!(left_out.is_empty());
        assert_eq!(
            extra[0],
            ExtraMcp::Local {
                nombre: "notas".to_owned(),
                comando: "npx".to_owned(),
                args: vec!["-y".to_owned()],
                env: vec![("CLAVE".to_owned(), "uno".to_owned())],
            }
        );
        assert_eq!(
            extra[1],
            ExtraMcp::Remoto {
                nombre: "web".to_owned(),
                url: "https://x.dev/mcp".to_owned(),
                cabeceras: vec![("Authorization".to_owned(), "Bearer uno".to_owned())],
            }
        );

        for familia in [Familia::CodexAppServer, Familia::Acp] {
            let (extra, left_out) = extras_for(&list, familia);
            assert_eq!(names(&extra), ["notas"]);
            assert_eq!(left_out, ["web"]);
        }

        let (extra, left_out) = extras_for(&list, Familia::HeadlessNdjson);
        assert!(extra.is_empty());
        assert_eq!(left_out, ["notas", "web"]);
    }

    #[test]
    fn the_fingerprint_follows_the_command_and_the_names_but_not_the_values() {
        let base = with_env(local("docs", "npx"), "CLAVE", "uno");
        let print = fingerprint(&base);
        assert_eq!(print, fingerprint(&base.clone()));
        assert_ne!(
            print,
            fingerprint(&with_env(local("docs", "node"), "CLAVE", "uno"))
        );
        assert_ne!(print, fingerprint(&with_env(base.clone(), "OTRA", "x")));
        assert_ne!(print, fingerprint(&with_args(base.clone(), 2)));
        assert_eq!(print, fingerprint(&with_env(base.clone(), "CLAVE", "dos")));
        let mut renamed = base.clone();
        renamed.nombre = "otro".to_owned();
        renamed.activo = false;
        assert_eq!(print, fingerprint(&renamed));

        let web = with_header(remote("https://x.dev/mcp"), "Authorization", "Bearer uno");
        let print = fingerprint(&web);
        assert_eq!(
            print,
            fingerprint(&with_header(web.clone(), "Authorization", "Bearer dos"))
        );
        assert_ne!(print, fingerprint(&with_header(web.clone(), "X-Key", "k")));
        assert_ne!(
            print,
            fingerprint(&with_header(
                remote("https://y.dev/mcp"),
                "Authorization",
                "Bearer uno"
            ))
        );
    }
}
