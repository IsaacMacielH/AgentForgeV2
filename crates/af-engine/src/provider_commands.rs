//! Los comandos del proveedor en el motor (`PP-04`): el sondeo de la primera raíz bajo `Q23`
//! y la precedencia `D1` al enviar.
//!
//! El catálogo global vive en `Known` (`providers.rs`) y llega del sondeo de descubrimiento o
//! de `available_commands_update` durante un turno. El de proyecto se calcula en memoria por
//! conversación (`ConversationInfo.comandos_proyecto`) y nunca se guarda en la tabla de
//! espacios: es efímero y depende de la raíz aceptada, no del proyecto en abstracto.

use std::path::Path;
use std::sync::Arc;

use af_core::ipc::CoreEvent;
use af_core::model::{
    ComandoProveedor, ConversacionId, EspacioId, EstadoConfig, OrigenComando, Raiz, TextoGuardado,
};

use crate::{Actor, Message};

/// La clave de la caché de proyecto: `(proveedor, primera raíz, estado de su configuración)`.
pub(crate) type ProjectKey = (String, String, String);

fn estado_label(estado: EstadoConfig) -> &'static str {
    match estado {
        EstadoConfig::SinConfiguracion => "sin_configuracion",
        EstadoConfig::SinCargar => "sin_cargar",
        EstadoConfig::Cargada => "cargada",
        EstadoConfig::Rechazada => "rechazada",
    }
}

fn project_key(provider: &str, root: &Raiz) -> ProjectKey {
    (
        provider.to_owned(),
        root.ruta.clone(),
        estado_label(root.estado_config).to_owned(),
    )
}

/// El nombre de la orden con la que empieza `text` (`"/compact ahora"` → `"compact"`).
/// Sin barra inicial o sin nombre, `None`; espejo de `expand_command`.
pub(crate) fn slash_name(text: &str) -> Option<String> {
    let rest = text.strip_prefix('/')?;
    let end = rest.find(|c: char| c.is_whitespace()).unwrap_or(rest.len());
    let name = &rest[..end];
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return None;
    }
    Some(name.to_owned())
}

/// La referencia nativa de una skill en un catálogo: nombre y `ruta_skill`, si la trae (`PP-06`).
/// Sin `ruta_skill` no hay `UserInput::Skill` y la skill sigue el camino de siempre (precisión 1).
pub(crate) fn skill_ref_in(
    catalog: &[ComandoProveedor],
    name: &str,
) -> Option<af_providers::codex::CodexSkillRef> {
    let path = catalog
        .iter()
        .find(|command| command.nombre == name)
        .and_then(|command| command.ruta_skill.as_deref())
        .filter(|path| !path.is_empty())?;
    Some(af_providers::codex::CodexSkillRef {
        name: name.to_owned(),
        path: path.to_owned(),
    })
}

/// Quita el token inicial `/<nombre>` del texto que sale hacia el proveedor, si está.
/// Devuelve el resto sin espacios iniciales; `None` si el texto no empieza por ese token.
pub(crate) fn strip_slash_token(text: &str, name: &str) -> Option<String> {
    let token = format!("/{name}");
    let rest = text.strip_prefix(&token)?;
    if !rest.is_empty() && !rest.starts_with(|c: char| c.is_whitespace()) {
        return None;
    }
    Some(rest.trim_start().to_owned())
}

/// La precedencia `D1` (pasos 2 a 4) para el texto que sale hacia el proveedor.
///
/// `/anthill` ya se atendió antes, en `send_message`, siempre primero. Aquí:
/// con origen AgentForge explícito se expande el comando guardado; con origen proveedor
/// explícito nunca se expande; escrito a mano gana el proveedor si conoce `/nombre` y solo
/// si no lo conoce se prueba el comando guardado.
pub(crate) fn resolve_send_text(
    text: &str,
    source: Option<OrigenComando>,
    saved_texts: &[TextoGuardado],
    espacio: &EspacioId,
    provider_knows: bool,
) -> String {
    match source {
        Some(OrigenComando::AgentForge) => {
            crate::saved_texts::expand_command(saved_texts, espacio, text)
                .unwrap_or_else(|| text.to_owned())
        }
        Some(OrigenComando::Proveedor) => text.to_owned(),
        None => {
            if provider_knows {
                text.to_owned()
            } else {
                crate::saved_texts::expand_command(saved_texts, espacio, text)
                    .unwrap_or_else(|| text.to_owned())
            }
        }
    }
}

impl Actor {
    /// Los nombres de comando que el proveedor activo conoce: catálogo global más el de proyecto.
    pub(crate) fn provider_command_names(&self, id: &ConversacionId) -> Vec<String> {
        let Some(state) = self.conversations.get(id) else {
            return Vec::new();
        };
        let mut names: Vec<String> = self
            .known_commands(&state.info.conversacion.agente)
            .iter()
            .map(|command| command.nombre.clone())
            .collect();
        for command in &state.info.comandos_proyecto {
            if !names.contains(&command.nombre) {
                names.push(command.nombre.clone());
            }
        }
        names
    }

    /// Si `/nombre` es un comando conocido del proveedor activo de esta conversación.
    pub(crate) fn provider_knows_slash(&self, id: &ConversacionId, text: &str) -> bool {
        let Some(name) = slash_name(text) else {
            return false;
        };
        self.provider_command_names(id).contains(&name)
    }

    /// La referencia nativa de una skill de Codex (`$skill` o `/skill`, `PP-06`).
    ///
    /// Sale del catálogo (`ruta_skill` de `PP-04`, proyecto antes que global). Sin ruta no viaja
    /// tipada (precisión 1), y si una skill de proyecto de AgentForge comparte nombre gana ella
    /// y va en `<instrucciones-adjuntas>` (precisión 3).
    pub(crate) fn codex_skill_ref(
        &self,
        id: &ConversacionId,
        espacio: &EspacioId,
        name: &str,
    ) -> Option<af_providers::codex::CodexSkillRef> {
        let Some(state) = self.conversations.get(id) else {
            return None;
        };
        let mut catalog = state.info.comandos_proyecto.clone();
        catalog.extend(self.known_commands(&state.info.conversacion.agente));
        let reference = skill_ref_in(&catalog, name)?;
        let proyecto_agentforge = self
            .find_skill_for_message(Some(espacio), name)
            .is_some_and(|(skill, _)| skill.ambito == af_core::model::AmbitoSkill::Proyecto);
        if proyecto_agentforge {
            return None;
        }
        Some(reference)
    }

    /// Pone al día `comandos_proyecto` con la primera raíz y su aceptación (`Q23`).
    ///
    /// Sin configuración aceptada (`SinCargar`/`Rechazada`) se vacía al instante y no se lanza
    /// nada sobre la carpeta. Aceptada, se sirve de la caché por `(proveedor, raíz, estado)` o
    /// se lanza el sondeo en segundo plano una sola vez. Nada corre si el descubrimiento está
    /// apagado (`AF_NO_DISCOVERY=1`, precisión 2). Las raíces añadidas después jamás se sondean.
    pub(crate) fn sync_project_commands(&mut self, id: &ConversacionId) {
        let Some((provider, root)) = self.conversations.get(id).map(|state| {
            (
                state.info.conversacion.agente.clone(),
                state.info.conversacion.raices.first().cloned(),
            )
        }) else {
            return;
        };
        let Some(root) = root else {
            return;
        };
        let key = project_key(&provider, &root);
        if !matches!(
            root.estado_config,
            EstadoConfig::SinConfiguracion | EstadoConfig::Cargada
        ) {
            self.clear_project_commands(id);
            return;
        }
        if let Some(cached) = self.project_commands_cache.get(&key).cloned() {
            self.set_project_commands(id, cached);
            return;
        }
        if !self.config.discover || !self.project_commands_probing.insert(key.clone()) {
            return;
        }
        let repo_settings = root.estado_config == EstadoConfig::Cargada;
        let repo_mcp =
            repo_settings && root.elementos_config.iter().any(|item| item == ".mcp.json");
        let registry = Arc::clone(&self.registry);
        let messages = self.messages.clone();
        let donde = self.place_of(&provider);
        let probe_work = self
            .config
            .data_dir
            .join("sondeos")
            .join(&provider)
            .join("comandos-proyecto");
        let conversation = id.clone();
        let ruta = root.ruta.clone();
        tokio::spawn(async move {
            let Some(manifest) = registry.get(&provider) else {
                return;
            };
            let comandos = af_providers::discover::probe_project_commands(
                manifest,
                &donde,
                &probe_work,
                Path::new(&ruta),
                repo_settings,
                repo_mcp,
            )
            .await;
            let _ = messages
                .send(Message::ProjectCommandsReady {
                    conversation,
                    key,
                    comandos,
                })
                .await;
        });
    }

    /// Llegó el sondeo de proyecto: se cachea y se aplica si la conversación sigue donde se pidió.
    pub(crate) fn on_project_commands_ready(
        &mut self,
        conversation: ConversacionId,
        key: ProjectKey,
        comandos: Vec<ComandoProveedor>,
    ) {
        self.project_commands_probing.remove(&key);
        self.project_commands_cache
            .insert(key.clone(), comandos.clone());
        let current = self.conversations.get(&conversation).and_then(|state| {
            state
                .info
                .conversacion
                .raices
                .first()
                .map(|root| project_key(&state.info.conversacion.agente, root))
        });
        if current.as_ref() != Some(&key) {
            return;
        }
        self.set_project_commands(&conversation, comandos);
    }

    pub(crate) fn set_project_commands(
        &mut self,
        id: &ConversacionId,
        comandos: Vec<ComandoProveedor>,
    ) {
        let Some(state) = self.conversations.get_mut(id) else {
            return;
        };
        if state.info.comandos_proyecto == comandos {
            return;
        }
        state.info.comandos_proyecto = comandos;
        let info = state.info.clone();
        self.emit(CoreEvent::ConversationChanged { info });
    }

    pub(crate) fn clear_project_commands(&mut self, id: &ConversacionId) {
        self.set_project_commands(id, Vec::new());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use af_core::model::{EspacioId, TextoGuardadoId, TipoTexto};

    fn guardado(nombre: &str, texto: &str) -> TextoGuardado {
        TextoGuardado {
            id: TextoGuardadoId(format!("x-{nombre}")),
            tipo: TipoTexto::Comando,
            nombre: nombre.to_owned(),
            descripcion: String::new(),
            texto: texto.to_owned(),
            espacio: None,
        }
    }

    fn here() -> EspacioId {
        EspacioId("e1".to_owned())
    }

    #[test]
    fn slash_name_reads_the_first_token() {
        assert_eq!(slash_name("/compact ahora").as_deref(), Some("compact"));
        assert_eq!(slash_name("/compact").as_deref(), Some("compact"));
        assert_eq!(
            slash_name("/mcp__srv__prompt x").as_deref(),
            Some("mcp__srv__prompt")
        );
        assert_eq!(slash_name("compact"), None);
        assert_eq!(slash_name("/"), None);
        assert_eq!(slash_name(""), None);
    }

    #[test]
    fn d1_provider_source_never_expands_and_agentforge_always_does() {
        let saved = [guardado("compact", "EXPANDIDO $ARGUMENTS")];
        assert_eq!(
            resolve_send_text(
                "/compact notas",
                Some(OrigenComando::Proveedor),
                &saved,
                &here(),
                true
            ),
            "/compact notas"
        );
        assert_eq!(
            resolve_send_text(
                "/compact notas",
                Some(OrigenComando::AgentForge),
                &saved,
                &here(),
                true
            ),
            "EXPANDIDO notas"
        );
    }

    #[test]
    fn d1_written_by_hand_the_provider_wins_and_then_the_saved_command() {
        let saved = [guardado("compact", "EXPANDIDO $ARGUMENTS")];
        // El proveedor conoce /compact: no se expande el guardado.
        assert_eq!(
            resolve_send_text("/compact notas", None, &saved, &here(), true),
            "/compact notas"
        );
        // No lo conoce: se expande el guardado, o pasa tal cual si tampoco existe.
        assert_eq!(
            resolve_send_text("/compact notas", None, &saved, &here(), false),
            "EXPANDIDO notas"
        );
        assert_eq!(
            resolve_send_text("/otra cosa", None, &saved, &here(), false),
            "/otra cosa"
        );
        assert_eq!(
            resolve_send_text("hola", None, &saved, &here(), true),
            "hola"
        );
    }
    fn entrada(nombre: &str, ruta_skill: Option<&str>) -> ComandoProveedor {
        ComandoProveedor {
            nombre: nombre.to_owned(),
            descripcion: String::new(),
            pista_argumentos: String::new(),
            integrado: false,
            accion: af_core::model::AccionComando::EnviarTexto,
            ruta_skill: ruta_skill.map(str::to_owned),
        }
    }

    #[test]
    fn la_skill_nativa_exige_ruta_en_el_catalogo() {
        let catalogo = [
            entrada("accesibilidad", Some(r"C:\skills\accesibilidad\SKILL.md")),
            entrada("sin-ruta", None),
            entrada("compact", None),
        ];
        let referencia = skill_ref_in(&catalogo, "accesibilidad").unwrap();
        assert_eq!(referencia.name, "accesibilidad");
        assert_eq!(referencia.path, r"C:\skills\accesibilidad\SKILL.md");
        // Precisión 1: sin ruta no hay UserInput::Skill.
        assert_eq!(skill_ref_in(&catalogo, "sin-ruta"), None);
        assert_eq!(skill_ref_in(&catalogo, "compact"), None);
        assert_eq!(skill_ref_in(&catalogo, "no-existe"), None);
    }

    #[test]
    fn quitar_el_token_de_barra_deja_el_resto_del_texto() {
        assert_eq!(
            strip_slash_token("/accesibilidad audita esto", "accesibilidad").as_deref(),
            Some("audita esto")
        );
        assert_eq!(
            strip_slash_token("/accesibilidad", "accesibilidad").as_deref(),
            Some("")
        );
        assert_eq!(strip_slash_token("/otra audita", "accesibilidad"), None);
        assert_eq!(
            strip_slash_token("/accesibilidad-extra audita", "accesibilidad"),
            None
        );
        assert_eq!(strip_slash_token("audita esto", "accesibilidad"), None);
    }
}
