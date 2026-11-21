//! Las reglas puras del tablero de un hormiguero: nombres, menciones, a quién atañe un mensaje,
//! estados, modelos y canales (AH-19).
//!
//! No usan `Actor`, ni reloj, ni disco: reciben datos y devuelven datos, y se prueban con tablas.

use af_core::model::{
    Canal, Despertar, EstadoMiembro, Miembro, ModeloWorker, PapelMiembro, PostTablero,
};

use super::MAX_POST_BYTES;

/// Los nombres que no puede llevar un worker.
pub(crate) const RESERVED: [&str; 6] =
    ["all", "coordinator", "monitor", "narrator", "main", "here"];

/// Los nombres que no puede llevar un canal.
pub(crate) const CHANNEL_RESERVED: [&str; 3] = ["main", "all", "here"];

/// Si un carácter puede formar parte de un nombre.
///
/// Acepta letras ASCII en mayúscula o minúscula, cifras, `-` y `_`: la tabla de `mentions` exige que
/// `@Parser` nombre a `parser`, y para eso la racha tras la `@` tiene que incluir la mayúscula. Lo
/// que no vale como nombre lo rechazan las comprobaciones de `validate_name`.
pub(crate) fn is_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-' || c == '_'
}

/// Las comprobaciones de forma y longitud que comparten un nombre de worker y un canal.
fn shape_ok(name: &str) -> bool {
    let mut chars = name.chars();
    let first_ok = chars
        .next()
        .is_some_and(|first| first.is_ascii_lowercase() || first.is_ascii_digit());
    let rest_ok = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    first_ok && rest_ok && name.chars().count() <= super::MAX_NAME_CHARS
}

/// Comprueba el nombre de un worker nuevo. El error es el texto E5 o E6 de `02-textos.md`.
pub(crate) fn validate_name(name: &str) -> Result<(), String> {
    if RESERVED.contains(&name) {
        return Err(super::texts::e06(name));
    }
    if shape_ok(name) {
        Ok(())
    } else {
        Err(super::texts::e05(name))
    }
}

/// Comprueba el nombre de un canal nuevo. El error es E30 o E31 de `02-textos.md`.
pub(crate) fn validate_channel(name: &str) -> Result<(), String> {
    if CHANNEL_RESERVED.contains(&name) {
        return Err(super::texts::e31(name));
    }
    if shape_ok(name) {
        Ok(())
    } else {
        Err(super::texts::e30(name))
    }
}

/// A quién nombra un texto. `names` son los nombres de los miembros. Devuelve los nombrados, sin
/// repetir y en el orden de `names`, y si nombra a `@all`.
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

/// Los nombres tras una `@#` del texto: una `@` al principio de palabra seguida de `#` y una racha
/// de caracteres de nombre, pasados a minúsculas y sin repetir, en el orden en que salen. La
/// mención de miembro no cambia: `@#canal` no es una mención de miembro.
fn hash_names(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut candidates: Vec<String> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] != '@'
            || (i > 0 && is_name_char(chars[i - 1]))
            || chars.get(i + 1) != Some(&'#')
        {
            i += 1;
            continue;
        }
        let start = i + 2;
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
        i = end.max(i + 1);
    }
    candidates
}

/// Si el texto nombra a `@#main`, que no se puede usar: lo rechazan `post_message` y el `brief`
/// de `add` con E27.
pub(crate) fn names_main(text: &str) -> bool {
    hash_names(text).iter().any(|name| name == "main")
}

/// Si un miembro ve un mensaje: el canal es `main`, o es uno suyo, o lo nombra, o es el
/// coordinador, el monitor o el narrador (AH-20: el narrador lo ve todo).
pub(crate) fn sees(miembro: &Miembro, post: &PostTablero) -> bool {
    if matches!(
        miembro.papel,
        PapelMiembro::Coordinador | PapelMiembro::Monitor | PapelMiembro::Narrador
    ) {
        return true;
    }
    match &post.canal {
        None => true,
        Some(canal) => {
            miembro.canales.iter().any(|suyo| suyo == canal)
                || post
                    .menciones
                    .iter()
                    .any(|mencion| mencion == &miembro.nombre)
        }
    }
}

/// Los miembros nombrados con `@#canal`: los apuntados vivos de ese canal y el coordinador. Un
/// canal archivado, desconocido o `main` no nombra a nadie. Sin repetir y en el orden de
/// `miembros`.
pub(crate) fn channel_mentions(
    texto: &str,
    canales: &[Canal],
    miembros: &[&Miembro],
) -> Vec<String> {
    let mut nombrados: Vec<&Miembro> = Vec::new();
    for candidate in hash_names(texto) {
        let Some(canal) = canales
            .iter()
            .find(|canal| !canal.archivado && canal.nombre.eq_ignore_ascii_case(&candidate))
        else {
            continue;
        };
        for miembro in miembros {
            let apuntado = !miembro.eliminado && miembro.canales.contains(&canal.nombre);
            let coordinador = miembro.papel == PapelMiembro::Coordinador;
            if (apuntado || coordinador) && !nombrados.contains(miembro) {
                nombrados.push(miembro);
            }
        }
    }
    miembros
        .iter()
        .filter(|miembro| nombrados.contains(miembro))
        .map(|miembro| miembro.nombre.clone())
        .collect()
}

/// Si un mensaje atañe a un miembro que espera. Con `Menciones`, si lo nombra a él o a `@todos`;
/// con `Cualquiera`, solo lo que ve (`sees`). Nunca el suyo propio.
pub(crate) fn concerns(post: &PostTablero, miembro: &Miembro, wake: Despertar) -> bool {
    if post.autor == miembro.nombre {
        return false;
    }
    post.todos
        || post
            .menciones
            .iter()
            .any(|mencion| mencion == &miembro.nombre)
        || (wake == Despertar::Cualquiera && sees(miembro, post))
}

/// Los nombres de un grupo numerado: base-1 … base-k.
pub(crate) fn numbered(base: &str, k: usize) -> Vec<String> {
    (1..=k).map(|n| format!("{base}-{n}")).collect()
}

/// Comprueba el texto de un mensaje. El error es E14 o E15.
pub(crate) fn validate_post(text: &str) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err(super::texts::E14.to_string());
    }
    if text.len() > MAX_POST_BYTES {
        return Err(super::texts::E15.to_string());
    }
    Ok(())
}

/// Un modelo de worker como texto: `agente:modelo`, o `agente` si no tiene modelo.
pub(crate) fn model_key(model: &ModeloWorker) -> String {
    match &model.modelo {
        Some(modelo) => format!("{}:{modelo}", model.agente),
        None => model.agente.clone(),
    }
}

/// El modelo de la lista que corresponde a un texto. Compara con `model_key`, sin distinguir
/// mayúsculas.
pub(crate) fn find_model<'a>(asked: &str, allowed: &'a [ModeloWorker]) -> Option<&'a ModeloWorker> {
    let asked = asked.trim();
    allowed
        .iter()
        .find(|model| model_key(model).eq_ignore_ascii_case(asked))
}

/// El estado de un miembro. `queued`: su turno espera a que se libere una carpeta. `busy`: está
/// en un turno. `stopped`: no se ha movido desde el último arranque.
pub(crate) fn state_of(killed: bool, busy: bool, queued: bool, stopped: bool) -> EstadoMiembro {
    if killed {
        EstadoMiembro::Eliminado
    } else if queued {
        EstadoMiembro::EnCola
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
    use af_core::model::{
        Canal, ConversacionId, Despertar, EstadoMiembro, Miembro, ModeloWorker, PapelMiembro,
        PostTablero, TipoPost,
    };

    use super::{
        CHANNEL_RESERVED, RESERVED, channel_mentions, concerns, find_model, mentions, model_key,
        names_main, numbered, sees, state_of, validate_channel, validate_name, validate_post,
    };
    use crate::anthill::{MAX_NAME_CHARS, MAX_POST_BYTES};

    fn e5(name: &str) -> String {
        format!(
            "Nombre no válido: {name}. Usa de 1 a 24 caracteres: minúsculas, cifras y guiones, empezando por letra o cifra. Pon el de su trabajo."
        )
    }

    fn e6(name: &str) -> String {
        format!("{name} está reservado. No uses all, coordinator, monitor, narrator, main ni here.")
    }

    fn e30(canal: &str) -> String {
        format!(
            "Canal no válido: {canal}. Usa de 1 a 24 caracteres: minúsculas, cifras y guiones, empezando por letra o cifra. Pon el de su área."
        )
    }

    fn e31(canal: &str) -> String {
        format!("Un canal no se puede llamar {canal}: all, here y main están reservados.")
    }

    /// Un miembro de una tabla, con sus canales.
    fn miembro(nombre: &str, papel: PapelMiembro, canales: &[&str]) -> Miembro {
        Miembro {
            nombre: nombre.to_owned(),
            papel,
            conversacion: match papel {
                PapelMiembro::Monitor => None,
                _ => Some(ConversacionId(format!("c-{nombre}"))),
            },
            agente: "claude".to_owned(),
            modelo: None,
            estado: EstadoMiembro::Esperando,
            despertar: Despertar::Menciones,
            espera_desde: 0,
            leido_hasta: 0,
            avisado_hasta: 0,
            guardia_hasta: 0,
            ultimo_post: None,
            ultimo_post_ms: None,
            anadido_por: "coordinator".to_owned(),
            encargo: None,
            worktree: None,
            rama: None,
            canales: canales.iter().map(|canal| (*canal).to_owned()).collect(),
            eliminado: false,
        }
    }

    /// Un canal de una tabla.
    fn canal(nombre: &str, archivado: bool) -> Canal {
        Canal {
            nombre: nombre.to_owned(),
            tema: String::new(),
            creado_por: "coordinator".to_owned(),
            archivado,
        }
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
    fn channel_names_follow_the_rules() {
        let long_name = "c".repeat(MAX_NAME_CHARS);
        for name in ["ui", "a", "core-2", long_name.as_str()] {
            assert_eq!(validate_channel(name), Ok(()), "{name}");
        }
        let too_long = "c".repeat(MAX_NAME_CHARS + 1);
        for name in ["", "UI", "mi canal", "-x", "a_b", too_long.as_str()] {
            assert_eq!(validate_channel(name), Err(e30(name)), "{name}");
        }
        for name in CHANNEL_RESERVED {
            assert_eq!(validate_channel(name), Err(e31(name)), "{name}");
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

    #[test]
    fn at_hash_main_is_detected_in_text() {
        for texto in [
            "@#main",
            "@#Main hola",
            "mira @#main",
            "un @#main y otro @#main",
        ] {
            assert!(names_main(texto), "{texto}");
        }
        for texto in [
            "@#maint",
            "correo@#main",
            "#main",
            "@#ui",
            "@main",
            "sin marcas",
        ] {
            assert!(!names_main(texto), "{texto}");
        }
    }

    #[test]
    fn a_member_sees_main_its_channels_and_its_mentions() {
        let coordinador = miembro("coordinator", PapelMiembro::Coordinador, &[]);
        let monitor = miembro("monitor", PapelMiembro::Monitor, &[]);
        let de_ui = miembro("parser", PapelMiembro::Worker, &["ui"]);
        let en_main = post_canal("coordinator", &[], false, None);
        let en_ui = post_canal("coordinator", &[], false, Some("ui"));
        let en_core = post_canal("coordinator", &[], false, Some("core"));
        // El coordinador y el monitor lo ven todo.
        for post in [&en_main, &en_ui, &en_core] {
            assert!(sees(&coordinador, post), "{:?}", post.canal);
            assert!(sees(&monitor, post), "{:?}", post.canal);
        }
        // Un worker ve main, sus canales…
        assert!(sees(&de_ui, &en_main));
        assert!(sees(&de_ui, &en_ui));
        // …y lo que lo nombra, esté en el canal que esté.
        let nombra_en_core = post_canal("coordinator", &["parser"], false, Some("core"));
        assert!(sees(&de_ui, &nombra_en_core));
        // Un canal ajeno no lo ve.
        assert!(!sees(&de_ui, &en_core));
    }

    #[test]
    fn channel_mentions_name_the_subscribed_and_the_coordinator() {
        let miembros = [
            miembro("coordinator", PapelMiembro::Coordinador, &[]),
            miembro("monitor", PapelMiembro::Monitor, &[]),
            miembro("parser", PapelMiembro::Worker, &["ui"]),
            miembro("verifier", PapelMiembro::Worker, &["ui", "core"]),
            miembro("docs", PapelMiembro::Worker, &["core"]),
        ];
        let vivos: Vec<&Miembro> = miembros.iter().collect();
        let canales = [canal("ui", false), canal("core", false)];
        // @#ui nombra a los apuntados y al coordinador, en el orden de miembros.
        assert_eq!(
            channel_mentions("@#ui ojo", &canales, &vivos),
            ["coordinator", "parser", "verifier"]
        );
        // El autor no se excluye aquí: lo excluye `concerns`.
        assert_eq!(
            channel_mentions("soy parser: @#ui", &canales, &vivos),
            ["coordinator", "parser", "verifier"]
        );
        // Un canal archivado, desconocido o main no nombra a nadie.
        let archivados = [canal("ui", true), canal("core", false)];
        assert_eq!(
            channel_mentions("@#ui ojo", &archivados, &vivos),
            Vec::<String>::new()
        );
        assert_eq!(
            channel_mentions("@#main ojo", &canales, &vivos),
            Vec::<String>::new()
        );
        assert_eq!(
            channel_mentions("@#nadie ojo", &canales, &vivos),
            Vec::<String>::new()
        );
        assert_eq!(
            channel_mentions("sin marcas", &canales, &vivos),
            Vec::<String>::new()
        );
        // Dos canales en un mensaje: la unión.
        assert_eq!(
            channel_mentions("@#ui y @#core", &canales, &vivos),
            ["coordinator", "parser", "verifier", "docs"]
        );
        // Un eliminado apuntado no cuenta.
        let mut eliminado = miembro("fuera", PapelMiembro::Worker, &["ui"]);
        eliminado.eliminado = true;
        let mut vivos_con_eliminado = vivos.clone();
        vivos_con_eliminado.push(&eliminado);
        assert_eq!(
            channel_mentions("@#ui ojo", &canales, &vivos_con_eliminado),
            ["coordinator", "parser", "verifier"]
        );
    }

    #[test]
    fn anything_mode_concerns_only_what_it_sees() {
        let de_ui = miembro("parser", PapelMiembro::Worker, &["ui"]);
        let de_core = miembro("docs", PapelMiembro::Worker, &["core"]);
        let en_main = post_canal("docs", &[], false, None);
        let en_core = post_canal("docs", &[], false, Some("core"));
        let nombra_en_core = post_canal("docs", &["parser"], false, Some("core"));
        // Con Menciones es la de hoy: una mención cruza canales, y lo demás no atañe.
        assert!(!concerns(&en_core, &de_ui, Despertar::Menciones));
        assert!(concerns(&nombra_en_core, &de_ui, Despertar::Menciones));
        // Con Cualquiera solo lo que ve: main sí, un canal ajeno no, y una mención sí.
        assert!(concerns(&en_main, &de_ui, Despertar::Cualquiera));
        assert!(!concerns(&en_core, &de_ui, Despertar::Cualquiera));
        assert!(concerns(&nombra_en_core, &de_ui, Despertar::Cualquiera));
        // El autor nunca.
        assert!(!concerns(&en_core, &de_core, Despertar::Cualquiera));
        assert!(!concerns(&en_core, &de_core, Despertar::Menciones));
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
            canal: None,
        }
    }

    /// Un mensaje de una tabla, en un canal.
    fn post_canal(
        autor: &str,
        menciones: &[&str],
        todos: bool,
        canal: Option<&str>,
    ) -> PostTablero {
        PostTablero {
            canal: canal.map(str::to_owned),
            ..post(autor, menciones, todos)
        }
    }

    #[test]
    fn a_post_concerns_who_it_names_and_never_its_author() {
        let con_mencion = post("parser", &["verifier"], false);
        let verifier = miembro("verifier", PapelMiembro::Worker, &[]);
        let docs = miembro("docs", PapelMiembro::Worker, &[]);
        let parser = miembro("parser", PapelMiembro::Worker, &[]);
        assert!(concerns(&con_mencion, &verifier, Despertar::Menciones));
        assert!(!concerns(&con_mencion, &docs, Despertar::Menciones));
        assert!(concerns(&con_mencion, &docs, Despertar::Cualquiera));
        assert!(!concerns(&con_mencion, &parser, Despertar::Menciones));
        assert!(!concerns(&con_mencion, &parser, Despertar::Cualquiera));

        let para_todos = post("parser", &[], true);
        for member in [
            miembro("coordinator", PapelMiembro::Coordinador, &[]),
            verifier.clone(),
            docs.clone(),
        ] {
            assert!(
                concerns(&para_todos, &member, Despertar::Menciones),
                "{}",
                member.nombre
            );
        }
        assert!(!concerns(&para_todos, &parser, Despertar::Menciones));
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
            (false, false, false, false, EstadoMiembro::Esperando),
            (false, false, false, true, EstadoMiembro::Detenido),
            (false, true, false, false, EstadoMiembro::Trabajando),
            (false, true, false, true, EstadoMiembro::Trabajando),
            // En cola cuenta como ocupado en el núcleo, pero se ve en cola.
            (false, true, true, false, EstadoMiembro::EnCola),
            (false, true, true, true, EstadoMiembro::EnCola),
            (true, false, false, false, EstadoMiembro::Eliminado),
            (true, false, false, true, EstadoMiembro::Eliminado),
            (true, true, false, false, EstadoMiembro::Eliminado),
            (true, true, false, true, EstadoMiembro::Eliminado),
            (true, true, true, false, EstadoMiembro::Eliminado),
            (true, true, true, true, EstadoMiembro::Eliminado),
        ];
        for (killed, busy, queued, stopped, esperado) in casos {
            assert_eq!(
                state_of(killed, busy, queued, stopped),
                esperado,
                "{killed} {busy} {queued} {stopped}"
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
