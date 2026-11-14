//! Qué significa una petición de permiso: su frase, su previsualización y qué se recordaría. Puro.

use af_core::grants::{self, looks_like_secret, normalize_path, path_within};
use af_core::ipc::ApprovalPreview;
use af_core::model::{
    Acceso, Ambito, Concesion, ConversacionId, Efecto, ModoPermisos, ServidorMcp, Sujeto,
};
use af_providers::{Denials, Familia};
use serde_json::Value;

/// Lo que se sabe de una petición.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Facts {
    /// La herramienta, en el formato de las concesiones.
    pub tool: String,
    /// El comando, si ejecuta uno.
    pub command: Option<String>,
    /// La ruta absoluta, si toca un archivo.
    pub path: Option<String>,
    /// El acceso que necesita.
    pub access: Acceso,
    /// Una frase con la acción.
    pub summary: String,
    /// Lo que se va a hacer.
    pub preview: ApprovalPreview,
    /// Qué crearía «recordar», salvo que `blocked` diga por qué no.
    pub subject: Sujeto,
    /// Cómo se muestra `subject`.
    pub subject_label: String,
    /// Por qué no se puede recordar.
    pub blocked: Option<String>,
}

const AUDIT_COMMAND_CHARS: usize = 120;
const SECRET: &str = "Parece contener un secreto: no se puede recordar.";

/// `mcp__servidor__herramienta` en el formato de las concesiones, `mcp:servidor:herramienta`.
fn tool_name(raw: &str) -> String {
    match raw
        .strip_prefix("mcp__")
        .and_then(|rest| rest.split_once("__"))
    {
        Some((server, tool)) => format!("mcp:{server}:{tool}"),
        None => raw.to_owned(),
    }
}

fn is_absolute(path: &str) -> bool {
    path.starts_with('/') || path.starts_with('\\') || path.as_bytes().get(1) == Some(&b':')
}

/// La carpeta de una ruta absoluta, en cualquiera de sus formatos.
fn parent_of(path: &str) -> String {
    let end = path.rfind(['/', '\\']).unwrap_or(path.len());
    path[..end].to_owned()
}

/// Analiza una petición. `root` es la carpeta de la conversación.
#[must_use]
pub fn describe(tool: &str, input: &str, root: &str, agent: &str) -> Facts {
    let value: Value = serde_json::from_str(input).unwrap_or(Value::Null);
    let text = |key: &str| value.get(key).and_then(Value::as_str).map(str::to_owned);
    let name = tool_name(tool);
    let secret = looks_like_secret(input);
    let blocked = secret.then(|| SECRET.to_owned());

    // El navegador en un dominio: lo que se recuerda es ese dominio.
    if let Some(host) = tool.strip_prefix("navegador:") {
        let acts = text("accion").as_deref() == Some("actuar");
        return Facts {
            summary: if acts {
                format!("{agent} quiere actuar en {host} con el navegador")
            } else {
                format!("{agent} quiere abrir {host} en el navegador")
            },
            preview: ApprovalPreview::Raw {
                input: text("url").unwrap_or_default(),
            },
            subject: Sujeto::Herramienta {
                patron: name.clone(),
            },
            subject_label: format!("el navegador en {host}"),
            tool: name,
            command: None,
            path: None,
            access: if acts {
                Acceso::LecturaEscritura
            } else {
                Acceso::Lectura
            },
            blocked: None,
        };
    }
    if let Some(command) = text("command").filter(|_| matches!(tool, "Bash" | "PowerShell")) {
        return Facts {
            summary: format!("{agent} quiere ejecutar un comando"),
            preview: ApprovalPreview::Command {
                command: command.clone(),
            },
            subject: Sujeto::Comando {
                patron: command.clone(),
            },
            subject_label: format!("este comando: {command}"),
            tool: name,
            command: Some(command),
            path: None,
            access: Acceso::LecturaEscritura,
            blocked,
        };
    }
    if let Some(path) = text("file_path")
        .or_else(|| text("filePath"))
        .or_else(|| text("notebook_path"))
    {
        let absolute = if is_absolute(&path) {
            path.clone()
        } else {
            format!("{root}\\{path}")
        };
        let reads = matches!(tool, "Read" | "Glob" | "Grep");
        let access = if reads {
            Acceso::Lectura
        } else {
            Acceso::LecturaEscritura
        };
        let folder = if path_within(root, &absolute) {
            root.to_owned()
        } else {
            parent_of(&absolute)
        };
        let verb = if reads { "leer" } else { "escribir" };
        return Facts {
            summary: format!("{agent} quiere {verb} {path}"),
            preview: ApprovalPreview::File {
                path: path.clone(),
                content: text("content").or_else(|| text("new_string")),
            },
            subject: Sujeto::Ruta {
                ruta: folder.clone(),
                acceso: access,
            },
            subject_label: format!("{verb} en {folder}"),
            tool: name,
            command: None,
            path: Some(absolute),
            access,
            blocked,
        };
    }
    Facts {
        summary: format!("{agent} quiere usar {tool}"),
        preview: ApprovalPreview::Raw {
            input: input.to_owned(),
        },
        subject: Sujeto::Herramienta {
            patron: name.clone(),
        },
        subject_label: format!("usar {name}"),
        tool: name,
        command: None,
        path: None,
        access: Acceso::LecturaEscritura,
        blocked,
    }
}

/// Lo que queda escrito en el transcript: con un comando, también cuál.
#[must_use]
pub fn audit_text(summary: &str, preview: &ApprovalPreview) -> String {
    match preview {
        ApprovalPreview::Command { command } => {
            let short: String = command.chars().take(AUDIT_COMMAND_CHARS).collect();
            let cut = if short.len() < command.len() {
                "…"
            } else {
                ""
            };
            format!("{summary}: {short}{cut}")
        }
        _ => summary.to_owned(),
    }
}

/// Por qué se pregunta, en una frase.
#[must_use]
pub const fn reason(mode: ModoPermisos) -> &'static str {
    match mode {
        ModoPermisos::Preguntar => "Pregunta porque estás en modo Preguntar.",
        ModoPermisos::SoloLectura => "Pregunta porque estás en modo Solo lectura.",
        ModoPermisos::AceptarEdiciones => {
            "Pregunta porque Aceptar ediciones solo permite los archivos de sus carpetas."
        }
        ModoPermisos::Automatico | ModoPermisos::AccesoTotal => {
            "Pregunta porque una regla tuya lo pide."
        }
    }
}

/// El nombre de una herramienta como lo entiende `--disallowedTools`.
fn cli_tool(pattern: &str) -> String {
    match pattern.strip_prefix("mcp:") {
        Some(rest) => {
            let (server, tool) = rest.split_once(':').unwrap_or((rest, "*"));
            if tool == "*" {
                format!("mcp__{server}")
            } else {
                format!("mcp__{server}__{tool}")
            }
        }
        None => pattern.to_owned(),
    }
}

/// Una ruta absoluta como la ve la CLI: `//mnt/d/Apps`, o `//d:/Apps` en Windows.
fn cli_path(path: &str, wsl: bool) -> Option<String> {
    let (drive, parts) = normalize_path(path)?;
    // Conserva las mayúsculas originales: Linux las distingue.
    let original = path.replace('\\', "/");
    let tail = if let Some(rest) = original.strip_prefix("/mnt/") {
        rest.split_once('/').map_or("", |(_, rest)| rest).to_owned()
    } else if original.as_bytes().get(1) == Some(&b':') {
        original[2..].trim_start_matches('/').to_owned()
    } else {
        parts.join("/")
    };
    Some(if wsl {
        format!("//mnt/{drive}/{tail}")
    } else {
        format!("//{drive}:/{tail}")
    })
}

/// Las reglas `deny` que se pueden pasar a la CLI, y cuántas no se pudieron traducir. Hacen falta en
/// los modos donde la CLI no pregunta, porque ahí `approve` no llega a llamarse.
#[must_use]
pub fn disallowed_rules(
    grants: &[Concesion],
    conversation: &ConversacionId,
    cli: &str,
    wsl: bool,
) -> (Vec<String>, usize) {
    let mut rules = Vec::new();
    let mut untranslated = 0;
    for grant in grants {
        let in_scope = grant.efecto == Efecto::Deny
            && grant
                .conversacion
                .as_ref()
                .is_none_or(|c| c == conversation)
            && match &grant.ambito {
                Ambito::Todas => true,
                Ambito::Cli { proveedor } => proveedor == cli,
            };
        if !in_scope {
            continue;
        }
        let translated = match &grant.sujeto {
            Sujeto::Herramienta { patron } => Some(vec![cli_tool(patron)]),
            Sujeto::Comando { patron } => {
                let pattern = patron.trim();
                Some(vec![match pattern.strip_suffix('*') {
                    Some(prefix) => format!("Bash({}:*)", prefix.trim_end()),
                    None => format!("Bash({pattern})"),
                }])
            }
            Sujeto::Ruta { ruta, acceso } => cli_path(ruta, wsl).map(|path| {
                let path = path.trim_end_matches('/').to_owned();
                let mut rules = vec![format!("Edit({path}/**)"), format!("Write({path}/**)")];
                if *acceso == Acceso::Lectura {
                    rules.push(format!("Read({path}/**)"));
                }
                rules
            }),
        };
        match translated {
            // La lista va separada por comas: una regla con coma no se puede expresar.
            Some(list) if !list.iter().any(|rule| rule.contains(',')) => rules.extend(list),
            _ => untranslated += 1,
        }
    }
    (rules, untranslated)
}

/// Las reglas `deny` para las CLIs que las aceptan en su configuración, y las que no caben.
#[must_use]
pub fn config_denials(
    grants: &[Concesion],
    conversation: &ConversacionId,
    cli: &str,
) -> (Denials, usize) {
    let mut denials = Denials::default();
    let mut untranslated = 0;
    for grant in grants {
        let in_scope = grant.efecto == Efecto::Deny
            && grant
                .conversacion
                .as_ref()
                .is_none_or(|c| c == conversation)
            && match &grant.ambito {
                Ambito::Todas => true,
                Ambito::Cli { proveedor } => proveedor == cli,
            };
        if !in_scope {
            continue;
        }
        match &grant.sujeto {
            Sujeto::Comando { patron } => denials.commands.push(patron.trim().to_owned()),
            Sujeto::Ruta { ruta, acceso } => {
                let path = ruta.replace('\\', "/").trim_end_matches('/').to_owned();
                if *acceso == Acceso::Lectura {
                    denials.read_paths.push(path.clone());
                }
                denials.write_paths.push(path);
            }
            // Sus herramientas tienen otros nombres.
            Sujeto::Herramienta { .. } => untranslated += 1,
        }
    }
    (denials, untranslated)
}

/// Cuántas reglas `deny` no llegan a una CLI que no tiene dónde recibirlas.
#[must_use]
pub fn unreachable_denials(
    grants: &[Concesion],
    conversation: &ConversacionId,
    cli: &str,
) -> usize {
    let (denials, tools) = config_denials(grants, conversation, cli);
    tools + denials.commands.len() + denials.write_paths.len()
}

/// Los archivos de una petición con varios a la vez.
#[must_use]
pub fn files_of(input: &str) -> Option<Vec<String>> {
    let value: Value = serde_json::from_str(input).ok()?;
    let files = value.get("files")?.as_array()?;
    Some(
        files
            .iter()
            .filter_map(|file| file.as_str().map(str::to_owned))
            .collect(),
    )
}

/// La evaluación de una petición ya analizada. Aceptar ediciones acepta las de las carpetas de la
/// conversación: fuera de ellas pregunta, salvo que una concesión diga otra cosa.
#[must_use]
pub fn evaluate(
    all: &[Concesion],
    mode: ModoPermisos,
    facts: &Facts,
    conversation: &ConversacionId,
    cli: &str,
    roots: &[String],
) -> grants::Decision {
    let request = grants::Request {
        tool: &facts.tool,
        command: facts.command.as_deref(),
        path: facts.path.as_deref(),
        access: facts.access,
        cli,
        conversation,
    };
    let decision = grants::evaluate(all, mode, &request);
    if mode == ModoPermisos::AceptarEdiciones
        && decision == grants::Decision::Allow
        && grants::evaluate(all, ModoPermisos::Preguntar, &request) == grants::Decision::Ask
        && let Some(path) = facts.path.as_deref()
        && !roots.iter().any(|root| path_within(root, path))
    {
        return grants::Decision::Ask;
    }
    decision
}

/// Las concesiones que siguen valiendo. Una con `huella_mcp` deja de aplicar si su servidor ya no existe
/// o su huella es otra: se vuelve a preguntar. Las que no la tienen aplican como siempre.
#[must_use]
pub fn current_grants(all: &[Concesion], servers: &[ServidorMcp]) -> Vec<Concesion> {
    all.iter()
        .filter(|grant| {
            let Some(huella) = &grant.huella_mcp else {
                return true;
            };
            let Sujeto::Herramienta { patron } = &grant.sujeto else {
                return true;
            };
            // `mcp:servidor:herramienta`, el formato de las concesiones.
            let Some((server, _)) = patron
                .strip_prefix("mcp:")
                .and_then(|rest| rest.split_once(':'))
            else {
                return false;
            };
            servers.iter().any(|servidor| {
                servidor.nombre == server && crate::user_mcp::fingerprint(servidor) == *huella
            })
        })
        .cloned()
        .collect()
}

/// Las reglas de un turno según la familia: las de Claude, las de configuración y cuántas se quedan fuera.
#[must_use]
pub fn rules_for(
    family: Familia,
    grants: &[Concesion],
    conversation: &ConversacionId,
    cli: &str,
    wsl: bool,
    has_config: bool,
) -> (Vec<String>, Denials, usize) {
    match family {
        Familia::ClaudeStreamJson => {
            let (rules, untranslated) = disallowed_rules(grants, conversation, cli, wsl);
            (rules, Denials::default(), untranslated)
        }
        Familia::Acp if has_config => {
            let (denials, untranslated) = config_denials(grants, conversation, cli);
            (Vec::new(), denials, untranslated)
        }
        _ => (
            Vec::new(),
            Denials::default(),
            unreachable_denials(grants, conversation, cli),
        ),
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::{Alcance, ConcesionId};

    use super::*;

    const ROOT: &str = r"D:\Apps";

    fn deny(sujeto: Sujeto) -> Concesion {
        Concesion {
            id: ConcesionId("g".into()),
            efecto: Efecto::Deny,
            sujeto,
            alcance: Alcance::Siempre,
            ambito: Ambito::Todas,
            conversacion: None,
            huella_mcp: None,
        }
    }

    #[test]
    fn a_command_remembers_exactly_that_command() {
        let facts = describe("Bash", r#"{"command":"cargo test"}"#, ROOT, "Claude");
        assert_eq!(facts.command.as_deref(), Some("cargo test"));
        assert_eq!(
            facts.subject,
            Sujeto::Comando {
                patron: "cargo test".into()
            }
        );
        assert_eq!(facts.blocked, None);
    }

    #[test]
    fn the_transcript_says_which_command() {
        let facts = describe("Bash", r#"{"command":"cargo test"}"#, ROOT, "Claude");
        assert_eq!(
            audit_text(&facts.summary, &facts.preview),
            "Claude quiere ejecutar un comando: cargo test"
        );
        let long = format!(r#"{{"command":"{}"}}"#, "x".repeat(300));
        let facts = describe("Bash", &long, ROOT, "Claude");
        assert!(audit_text(&facts.summary, &facts.preview).ends_with('…'));
    }

    #[test]
    fn a_file_inside_remembers_the_folder_of_the_conversation() {
        for path in [r"D:\Apps\src\a.rs", "/mnt/d/Apps/src/a.rs", r"src\a.rs"] {
            let input = serde_json::json!({"file_path": path, "content": "x"}).to_string();
            let facts = describe("Write", &input, ROOT, "Claude");
            assert_eq!(
                facts.subject,
                Sujeto::Ruta {
                    ruta: ROOT.into(),
                    acceso: Acceso::LecturaEscritura
                },
                "{path}"
            );
        }
    }

    #[test]
    fn a_file_outside_remembers_its_own_folder_and_reading_is_only_reading() {
        let facts = describe(
            "Read",
            r#"{"file_path":"/mnt/e/Otra/a.txt"}"#,
            ROOT,
            "Claude",
        );
        assert_eq!(
            facts.subject,
            Sujeto::Ruta {
                ruta: "/mnt/e/Otra".into(),
                acceso: Acceso::Lectura
            }
        );
        assert_eq!(facts.summary, "Claude quiere leer /mnt/e/Otra/a.txt");
    }

    #[test]
    fn a_secret_cannot_be_remembered_and_the_card_says_why() {
        let facts = describe(
            "Bash",
            r#"{"command":"curl -H 'Authorization: Bearer x'"}"#,
            ROOT,
            "Claude",
        );
        assert_eq!(facts.blocked.as_deref(), Some(SECRET));
    }

    #[test]
    fn a_domain_remembers_the_domain_and_acting_is_writing() {
        let read = describe(
            "navegador:example.com",
            r#"{"url":"https://example.com/a","accion":"leer"}"#,
            ROOT,
            "Claude",
        );
        assert_eq!(
            read.summary,
            "Claude quiere abrir example.com en el navegador"
        );
        assert_eq!(read.access, Acceso::Lectura);
        assert_eq!(read.subject_label, "el navegador en example.com");
        assert_eq!(
            read.subject,
            Sujeto::Herramienta {
                patron: "navegador:example.com".into()
            }
        );
        let act = describe(
            "navegador:example.com",
            r#"{"url":"https://example.com/a","accion":"actuar"}"#,
            ROOT,
            "Claude",
        );
        assert_eq!(act.access, Acceso::LecturaEscritura);
        // En Solo lectura, abrir pregunta y actuar se rechaza.
        let conversation = ConversacionId("c".into());
        assert_eq!(
            evaluate(
                &[],
                ModoPermisos::SoloLectura,
                &read,
                &conversation,
                "claude",
                &[]
            ),
            grants::Decision::Ask
        );
        assert_eq!(
            evaluate(
                &[],
                ModoPermisos::SoloLectura,
                &act,
                &conversation,
                "claude",
                &[]
            ),
            grants::Decision::Deny
        );
        assert_eq!(
            evaluate(
                &[],
                ModoPermisos::AccesoTotal,
                &act,
                &conversation,
                "claude",
                &[]
            ),
            grants::Decision::Allow
        );
    }

    #[test]
    fn a_grant_with_a_fingerprint_only_applies_while_its_server_is_the_same() {
        use std::collections::BTreeMap;

        use af_core::model::{ServidorMcpId, TransporteMcp};

        let notas = |comando: &str| ServidorMcp {
            id: ServidorMcpId("s1".into()),
            nombre: "notas".to_owned(),
            transporte: TransporteMcp::Local {
                comando: comando.to_owned(),
                args: Vec::new(),
                env: BTreeMap::new(),
            },
            activo: true,
            espacio: None,
        };
        let allow = |huella: Option<String>| Concesion {
            efecto: Efecto::Allow,
            huella_mcp: huella,
            ..deny(Sujeto::Herramienta {
                patron: "mcp:notas:leer".to_owned(),
            })
        };
        let today = notas("npx");
        let pinned = allow(Some(crate::user_mcp::fingerprint(&today)));
        let unpinned = allow(None);
        let all = [pinned.clone(), unpinned.clone()];

        assert_eq!(current_grants(&all, &[today]), all);
        // Cambió el comando: la que tiene huella ya no aplica, la otra sí.
        assert_eq!(
            current_grants(&all, &[notas("node")]),
            std::slice::from_ref(&unpinned)
        );
        // Ya no existe.
        assert_eq!(current_grants(&all, &[]), [unpinned]);

        let facts = describe("mcp__notas__leer", "{}", ROOT, "Claude");
        let conversation = ConversacionId("c".into());
        let decide = |grants: &[Concesion]| {
            evaluate(
                grants,
                ModoPermisos::Preguntar,
                &facts,
                &conversation,
                "claude",
                &[],
            )
        };
        let pinned = [pinned];
        assert_eq!(
            decide(&current_grants(&pinned, &[notas("npx")])),
            grants::Decision::Allow
        );
        assert_eq!(
            decide(&current_grants(&pinned, &[notas("node")])),
            grants::Decision::Ask
        );
    }

    #[test]
    fn another_tool_remembers_the_tool_in_the_grant_format() {
        let facts = describe("mcp__srv__leer", "{}", ROOT, "Claude");
        assert_eq!(facts.tool, "mcp:srv:leer");
        assert_eq!(
            facts.subject,
            Sujeto::Herramienta {
                patron: "mcp:srv:leer".into()
            }
        );
    }

    #[test]
    fn accept_edits_asks_outside_its_folders_unless_a_grant_allows_it() {
        let conv = ConversacionId("c".into());
        let roots = [ROOT.to_owned(), r"D:\Otra".to_owned()];
        let write = |path: &str| {
            let input = serde_json::json!({"file_path": path}).to_string();
            describe("Write", &input, ROOT, "Codex")
        };
        let decide = |grants: &[Concesion], path: &str| {
            evaluate(
                grants,
                ModoPermisos::AceptarEdiciones,
                &write(path),
                &conv,
                "codex",
                &roots,
            )
        };
        assert_eq!(decide(&[], r"D:\Apps\a.txt"), grants::Decision::Allow);
        assert_eq!(decide(&[], r"D:\Otra\a.txt"), grants::Decision::Allow);
        assert_eq!(decide(&[], r"E:\Fuera\a.txt"), grants::Decision::Ask);

        let ruta = Sujeto::Ruta {
            ruta: r"E:\Fuera".into(),
            acceso: Acceso::LecturaEscritura,
        };
        let mut allow = deny(ruta.clone());
        allow.efecto = Efecto::Allow;
        assert_eq!(decide(&[allow], r"E:\Fuera\a.txt"), grants::Decision::Allow);
        assert_eq!(
            decide(&[deny(ruta)], r"E:\Fuera\a.txt"),
            grants::Decision::Deny
        );
    }

    #[test]
    fn deny_rules_translate_to_the_cli_format() {
        let conv = ConversacionId("c".into());
        let grants = [
            deny(Sujeto::Herramienta {
                patron: "Write".into(),
            }),
            deny(Sujeto::Comando {
                patron: "rm *".into(),
            }),
            deny(Sujeto::Comando {
                patron: "git push".into(),
            }),
            deny(Sujeto::Herramienta {
                patron: "mcp:srv:*".into(),
            }),
            deny(Sujeto::Ruta {
                ruta: r"D:\Apps".into(),
                acceso: Acceso::LecturaEscritura,
            }),
        ];
        let (rules, untranslated) = disallowed_rules(&grants, &conv, "claude", true);
        assert_eq!(untranslated, 0);
        assert_eq!(
            rules,
            [
                "Write",
                "Bash(rm:*)",
                "Bash(git push)",
                "mcp__srv",
                "Edit(//mnt/d/Apps/**)",
                "Write(//mnt/d/Apps/**)",
            ]
        );
    }

    #[test]
    fn a_rule_that_cannot_be_expressed_is_counted() {
        let conv = ConversacionId("c".into());
        let grants = [deny(Sujeto::Comando {
            patron: "a,b".into(),
        })];
        assert_eq!(
            disallowed_rules(&grants, &conv, "claude", true),
            (vec![], 1)
        );
    }

    #[test]
    fn only_the_rules_in_scope_are_passed() {
        let conv = ConversacionId("c".into());
        let mut other = deny(Sujeto::Herramienta {
            patron: "Write".into(),
        });
        other.conversacion = Some(ConversacionId("otra".into()));
        let mut codex = deny(Sujeto::Herramienta {
            patron: "Edit".into(),
        });
        codex.ambito = Ambito::Cli {
            proveedor: "codex".into(),
        };
        let mut allow = deny(Sujeto::Herramienta {
            patron: "Read".into(),
        });
        allow.efecto = Efecto::Allow;
        let (rules, _) = disallowed_rules(&[other, codex, allow], &conv, "claude", false);
        assert!(rules.is_empty(), "{rules:?}");
    }
}
