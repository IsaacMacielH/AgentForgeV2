//! Multi-run: un mismo encargo lanzado a varios agentes a la vez. Cada uno trabaja en su conversación (un
//! carril) y, si se pide aislamiento, en su worktree. Los carriles forman un grupo, que se guarda como un
//! ajuste global (receta R4). El fallo de un carril no detiene a los demás.

use af_core::ipc::{CommandResult, ConversationInfo, CoreEvent, ErrorCode, TurnState};
use af_core::model::{
    Carril, CarrilPedido, Conversacion, ConversacionId, Equipo, FormaTrabajo, GrupoId,
    GrupoParalelo, ModoPermisos, OrigenRaiz, Raiz, RaizId, UsoConversacion,
};

use crate::{Actor, ConversationState, now_ms, title_from};

const GROUPS_KEY: &str = "grupos_paralelos";
const MIN_LANES: usize = 2;
const MAX_LANES: usize = 5;

fn bad_request(message: String) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message,
    }
}

/// Lo que hace inválido un multi-run, sin mirar el estado del núcleo: `known` dice si una CLI está en el
/// registro y `roots` son las carpetas de la conversación de origen.
fn check_request(
    text: &str,
    lanes: &[CarrilPedido],
    is_worker: bool,
    isolate: bool,
    roots: &[Raiz],
    known: impl Fn(&str) -> bool,
) -> Result<(), String> {
    if is_worker {
        return Err("Un worker no lanza multi-runs.".to_owned());
    }
    if text.trim().is_empty() {
        return Err("El encargo está vacío.".to_owned());
    }
    if !(MIN_LANES..=MAX_LANES).contains(&lanes.len()) {
        return Err(format!(
            "Un multi-run lleva entre {MIN_LANES} y {MAX_LANES} carriles, y se pidieron {}.",
            lanes.len()
        ));
    }
    if let Some(lane) = lanes.iter().find(|lane| !known(&lane.agente)) {
        return Err(format!("{} no existe.", lane.agente));
    }
    if isolate && !roots.iter().all(|root| root.es_git) {
        return Err("Aislar necesita Git en todas las carpetas.".to_owned());
    }
    Ok(())
}

impl Actor {
    /// Lee los grupos guardados.
    pub(crate) fn load_multiruns(&mut self) {
        self.multiruns = self.read_json(GROUPS_KEY).unwrap_or_default();
    }

    /// Guarda los grupos y avisa.
    fn save_multiruns(&mut self) {
        if let Err(error) = self.write_json(GROUPS_KEY, &self.multiruns) {
            tracing::error!(%error, "no se pudieron guardar los multi-runs");
        }
        self.emit(CoreEvent::MultiRunsChanged {
            grupos: self.multiruns.clone(),
        });
    }

    /// Lanza el encargo a cada carril pedido, cada uno en su conversación.
    pub(crate) async fn start_multirun(
        &mut self,
        origin: &ConversacionId,
        text: String,
        lanes: Vec<CarrilPedido>,
        isolate: bool,
    ) -> CommandResult {
        let Some(source) = self
            .conversations
            .get(origin)
            .map(|state| state.info.conversacion.clone())
        else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        };
        if let Err(message) = check_request(
            &text,
            &lanes,
            source.tarea.is_some(),
            isolate,
            &source.raices,
            |agent| self.registry.get(agent).is_some(),
        ) {
            return bad_request(message);
        }
        let group_id = GrupoId(self.next_id("g"));
        let title = title_from(&text);
        // El acceso total se confirma en cada conversación y no se hereda (Q7).
        let mode = match source.modo_permisos {
            ModoPermisos::AccesoTotal => ModoPermisos::AceptarEdiciones,
            mode => mode,
        };
        let mut carriles = Vec::new();
        for lane in lanes {
            let mut roots = source.raices.clone();
            for root in &mut roots {
                root.id = RaizId(self.next_id("r"));
                root.origen = OrigenRaiz::Dialogo;
            }
            let id = ConversacionId(self.next_id("c"));
            let info = ConversationInfo {
                conversacion: Conversacion {
                    id: id.clone(),
                    espacio: source.espacio.clone(),
                    titulo: title.clone(),
                    titulo_manual: false,
                    raices: roots.clone(),
                    forma_trabajo: FormaTrabajo::Directo,
                    modo_permisos: mode,
                    agente: lane.agente.clone(),
                    modelo: lane.modelo.clone(),
                    esfuerzo: lane.esfuerzo,
                    sin_ver: false,
                    fijada: false,
                    archivada: false,
                    tarea: None,
                    equipo: Equipo::default(),
                    trabajadores: Vec::new(),
                    uso: UsoConversacion::default(),
                    objetivo: None,
                    grupo: Some(group_id.clone()),
                },
                turn: TurnState::Idle,
                updated_at_ms: now_ms(),
                en_cola: Vec::new(),
            };
            self.conversations.insert(
                id.clone(),
                ConversationState {
                    info: info.clone(),
                    provider_session: None,
                    last_message: None,
                },
            );
            self.save_conversation(&id);
            self.emit(CoreEvent::ConversationChanged { info });
            // Las carpetas añadidas entran sin tarjeta, como en la de origen.
            for root in roots.iter().skip(1) {
                self.grant_root(&id, &root.ruta);
            }
            carriles.push(Carril {
                conversacion: id,
                agente: lane.agente,
                modelo: lane.modelo,
                error: None,
            });
        }
        let group = GrupoParalelo {
            id: group_id.clone(),
            espacio: source.espacio,
            titulo: title,
            encargo: text.clone(),
            carriles,
            aislado: isolate,
            creado_ms: now_ms(),
        };
        self.multiruns.push(group.clone());
        // Se guarda antes de lanzar nada: si el núcleo se cierra ahora, el grupo no se pierde.
        self.save_multiruns();
        if !isolate {
            // Los que escriben en la misma carpeta esperan su turno en la cola de escritores (Q18).
            let mut failed = false;
            for lane in &group.carriles {
                let result = self
                    .send_message(lane.conversacion.clone(), text.clone(), Vec::new())
                    .await;
                if let CommandResult::Error { message, .. } = result {
                    self.set_lane_error(&group_id, &lane.conversacion, message);
                    failed = true;
                }
            }
            if failed {
                self.save_multiruns();
            }
        }
        match self.multiruns.iter().find(|known| known.id == group_id) {
            Some(grupo) => CommandResult::MultiRun {
                grupo: grupo.clone(),
            },
            None => crate::internal("el grupo desapareció"),
        }
    }

    /// Anota por qué un carril no llegó a empezar. No guarda.
    fn set_lane_error(&mut self, grupo: &GrupoId, conversation: &ConversacionId, error: String) {
        if let Some(lane) = self
            .multiruns
            .iter_mut()
            .filter(|group| group.id == *grupo)
            .flat_map(|group| group.carriles.iter_mut())
            .find(|lane| lane.conversacion == *conversation)
        {
            lane.error = Some(error);
        }
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::{Acceso, EstadoConfig};

    use super::*;

    fn lanes(count: usize) -> Vec<CarrilPedido> {
        (0..count)
            .map(|_| CarrilPedido {
                agente: "claude".to_owned(),
                modelo: None,
                esfuerzo: None,
            })
            .collect()
    }

    fn root(es_git: bool) -> Raiz {
        Raiz {
            id: RaizId("r".to_owned()),
            ruta: "C:\\proyecto".to_owned(),
            es_git,
            acceso: Acceso::LecturaEscritura,
            origen: OrigenRaiz::Dialogo,
            estado_config: EstadoConfig::SinConfiguracion,
            elementos_config: Vec::new(),
        }
    }

    fn check(text: &str, count: usize) -> Result<(), String> {
        check_request(text, &lanes(count), false, false, &[root(false)], |_| true)
    }

    #[test]
    fn a_multirun_needs_between_two_and_five_lanes() {
        assert!(check("arregla el test", 1).is_err());
        assert!(check("arregla el test", 6).is_err());
        assert!(check("arregla el test", 0).is_err());
        assert_eq!(check("arregla el test", 2), Ok(()));
        assert_eq!(check("arregla el test", 5), Ok(()));
    }

    #[test]
    fn a_multirun_needs_a_brief() {
        assert!(check("", 2).is_err());
        assert!(check("  \n\t ", 2).is_err());
    }

    #[test]
    fn a_multirun_needs_known_agents_and_no_worker() {
        let unknown = check_request("hola", &lanes(2), false, false, &[], |agent| {
            agent != "claude"
        });
        assert_eq!(unknown, Err("claude no existe.".to_owned()));
        assert!(check_request("hola", &lanes(2), true, false, &[], |_| true).is_err());
    }

    #[test]
    fn isolating_a_multirun_needs_git_in_every_folder() {
        let roots = [root(true), root(false)];
        assert_eq!(
            check_request("hola", &lanes(2), false, true, &roots, |_| true),
            Err("Aislar necesita Git en todas las carpetas.".to_owned())
        );
        assert_eq!(
            check_request("hola", &lanes(2), false, false, &roots, |_| true),
            Ok(())
        );
        assert_eq!(
            check_request("hola", &lanes(2), false, true, &[root(true)], |_| true),
            Ok(())
        );
    }
}
