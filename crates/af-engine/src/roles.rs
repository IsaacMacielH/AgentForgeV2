//! Los roles de worker y el equipo de cada orquestador (H10-19). Los roles son globales; el equipo dice cuáles
//! trabajan en una conversación y con qué modelos, y el de su espacio es con el que empiezan las nuevas.

use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{
    ConversacionId, Equipo, EquipoAnthill, EspacioId, EstadoProveedor, FormaTrabajo, ModoPermisos,
    Rol, RolId,
};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::{Actor, internal};

const ROLES_KEY: &str = "roles";
const ORCHESTRATOR_KEY: &str = "instrucciones_orquestador";

/// Los roles y lo que se le dice a todo orquestador.
#[derive(Debug, Default)]
pub(crate) struct Roles {
    pub list: Vec<Rol>,
    pub orchestrator: String,
}

/// Un rol que trabaja en un equipo, con sus modelos ahí. Vacío: cualquiera.
#[derive(Debug, Clone)]
pub(crate) struct Member {
    pub rol: Rol,
    pub models: Vec<String>,
}

/// El orden de los modos, de menos a más.
const fn rank(mode: ModoPermisos) -> u8 {
    match mode {
        ModoPermisos::SoloLectura => 0,
        ModoPermisos::Preguntar => 1,
        ModoPermisos::AceptarEdiciones => 2,
        ModoPermisos::Automatico => 3,
        ModoPermisos::AccesoTotal => 4,
    }
}

/// El modo de un worker: el de quien delega, o menos si su rol lo limita.
pub(crate) fn capped(parent: ModoPermisos, cap: Option<ModoPermisos>) -> ModoPermisos {
    match cap {
        Some(cap) if rank(cap) < rank(parent) => cap,
        _ => parent,
    }
}

/// Un rol «General» por CLI: lo que había antes de los roles, con cualquier modelo.
fn general(agent: &str, name: &str) -> Rol {
    Rol {
        id: RolId(format!("general-{agent}")),
        nombre: format!("General · {name}"),
        descripcion: format!("Cualquier encargo, con {name}."),
        instrucciones: String::new(),
        agente: agent.to_owned(),
        modelos: Vec::new(),
        permisos: None,
    }
}

/// El equipo que corresponde a lo que se elegía antes: las CLIs que no estaban, apagadas.
fn team_from_workers(roles: &[Rol], workers: &[String]) -> Equipo {
    Equipo {
        apagados: roles
            .iter()
            .filter(|rol| !workers.contains(&rol.agente))
            .map(|rol| rol.id.clone())
            .collect(),
        modelos: Vec::new(),
    }
}

impl Actor {
    pub(crate) fn read_json<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let text = self.storage.setting(key).ok()??;
        serde_json::from_str(&text).ok()
    }

    pub(crate) fn write_json<T: Serialize>(&self, key: &str, value: &T) -> Result<(), String> {
        let text = serde_json::to_string(value).map_err(|error| error.to_string())?;
        self.storage
            .set_setting(key, Some(&text))
            .map_err(|error| error.to_string())
    }

    /// Lee los roles. La primera vez crea los «General» y pasa las CLIs elegidas de cada conversación a su
    /// equipo, para que lo que ya orquestaba siga igual.
    pub(crate) fn load_roles(&mut self) {
        self.roles.orchestrator = self.read_json(ORCHESTRATOR_KEY).unwrap_or_default();
        if let Some(list) = self.read_json(ROLES_KEY) {
            self.roles.list = list;
            return;
        }
        self.roles.list = self
            .registry
            .all()
            .iter()
            .map(|manifest| general(&manifest.id, &manifest.nombre))
            .collect();
        if let Err(error) = self.write_json(ROLES_KEY, &self.roles.list) {
            tracing::error!(%error, "no se pudieron guardar los roles");
        }
        let old: Vec<(ConversacionId, Vec<String>)> = self
            .conversations
            .iter()
            .filter(|(_, state)| !state.info.conversacion.trabajadores.is_empty())
            .map(|(id, state)| (id.clone(), state.info.conversacion.trabajadores.clone()))
            .collect();
        for (id, workers) in old {
            let team = team_from_workers(&self.roles.list, &workers);
            if let Some(state) = self.conversations.get_mut(&id) {
                state.info.conversacion.equipo = team;
                state.info.conversacion.trabajadores.clear();
            }
            self.save_conversation(&id);
        }
    }

    fn emit_roles(&mut self) {
        let roles = self.roles.list.clone();
        let instrucciones_orquestador = self.roles.orchestrator.clone();
        self.emit(CoreEvent::RolesChanged {
            roles,
            instrucciones_orquestador,
        });
    }

    pub(crate) fn save_role(&mut self, mut rol: Rol) -> CommandResult {
        rol.nombre = rol.nombre.trim().to_owned();
        if rol.nombre.is_empty() {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "un rol necesita un nombre".to_owned(),
            };
        }
        if self.registry.get(&rol.agente).is_none() {
            return CommandResult::Error {
                code: ErrorCode::ProviderMissing,
                message: format!("el proveedor {} no existe", rol.agente),
            };
        }
        // El orquestador los llama por su nombre: dos iguales no se distinguirían.
        if self.roles.list.iter().any(|other| {
            other.id != rol.id && other.nombre.to_lowercase() == rol.nombre.to_lowercase()
        }) {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: format!("ya hay un rol que se llama {}", rol.nombre),
            };
        }
        rol.modelos.retain(|model| !model.trim().is_empty());
        rol.modelos.dedup();
        if rol.id.0.is_empty() {
            rol.id = RolId(self.next_id("rol"));
            self.roles.list.push(rol);
        } else if let Some(known) = self.roles.list.iter_mut().find(|known| known.id == rol.id) {
            *known = rol;
        } else {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "ese rol no existe".to_owned(),
            };
        }
        if let Err(error) = self.write_json(ROLES_KEY, &self.roles.list) {
            return internal(&error);
        }
        self.emit_roles();
        CommandResult::Done
    }

    /// Lo borra. Los equipos que lo nombran lo ignoran: un rol que no existe no trabaja.
    pub(crate) fn remove_role(&mut self, id: &RolId) -> CommandResult {
        self.roles.list.retain(|rol| rol.id != *id);
        if let Err(error) = self.write_json(ROLES_KEY, &self.roles.list) {
            return internal(&error);
        }
        self.emit_roles();
        CommandResult::Done
    }

    pub(crate) fn set_orchestrator_instructions(&mut self, text: String) -> CommandResult {
        self.roles.orchestrator = text.trim().to_owned();
        if let Err(error) = self.write_json(ORCHESTRATOR_KEY, &self.roles.orchestrator) {
            return internal(&error);
        }
        self.emit_roles();
        CommandResult::Done
    }

    /// Lo que se le dice al orquestador de esta conversación, si lo es y hay algo.
    pub(crate) fn orchestrator_note(&self, id: &ConversacionId) -> Option<String> {
        let orchestrates = self.conversations.get(id).is_some_and(|state| {
            state.info.conversacion.forma_trabajo == FormaTrabajo::Orquestar
                && state.info.conversacion.tarea.is_none()
        });
        (orchestrates && !self.roles.orchestrator.is_empty())
            .then(|| self.roles.orchestrator.clone())
    }

    /// Quién trabaja para este orquestador: los roles encendidos cuya CLI existe y no falta.
    pub(crate) fn team_of(&self, id: &ConversacionId) -> Vec<Member> {
        let Some(state) = self.conversations.get(id) else {
            return Vec::new();
        };
        let team = &state.info.conversacion.equipo;
        let infos = self.provider_infos();
        self.roles
            .list
            .iter()
            .filter(|rol| team.activo(&rol.id))
            .filter(|rol| {
                infos.iter().any(|info| {
                    info.id == rol.agente && info.estado != EstadoProveedor::SinInstalar
                })
            })
            .map(|rol| Member {
                models: team.modelos_de(rol).to_vec(),
                rol: rol.clone(),
            })
            .collect()
    }

    /// Guarda el equipo como el de su espacio, para las conversaciones que vengan.
    pub(crate) fn remember_team(&mut self, espacio: &EspacioId, equipo: &Equipo) {
        let Ok(list) = self.storage.espacios() else {
            return;
        };
        let Some(mut known) = list.into_iter().find(|known| known.id == *espacio) else {
            return;
        };
        if known.equipo.as_ref() == Some(equipo) {
            return;
        }
        known.equipo = Some(equipo.clone());
        if let Err(error) = self.storage.save_espacio(&known) {
            tracing::error!(%error, "no se pudo guardar el equipo del espacio");
            return;
        }
        self.emit(CoreEvent::EspacioChanged { espacio: known });
    }

    /// Guarda los modelos de worker como los de su espacio, para las conversaciones que vengan.
    pub(crate) fn remember_anthill(&mut self, espacio: &EspacioId, anthill: &EquipoAnthill) {
        let Ok(list) = self.storage.espacios() else {
            return;
        };
        let Some(mut known) = list.into_iter().find(|known| known.id == *espacio) else {
            return;
        };
        if known.anthill == *anthill {
            return;
        }
        known.anthill = anthill.clone();
        if let Err(error) = self.storage.save_espacio(&known) {
            tracing::error!(%error, "no se pudieron guardar los modelos de worker del espacio");
            return;
        }
        self.emit(CoreEvent::EspacioChanged { espacio: known });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_role_never_gives_a_worker_more_than_its_conversation() {
        use ModoPermisos::*;
        assert_eq!(capped(AceptarEdiciones, Some(SoloLectura)), SoloLectura);
        assert_eq!(capped(Preguntar, Some(AccesoTotal)), Preguntar);
        assert_eq!(capped(Automatico, None), Automatico);
    }

    #[test]
    fn the_clis_chosen_before_roles_become_the_team() {
        let roles = vec![general("claude", "Claude"), general("codex", "Codex")];
        let team = team_from_workers(&roles, &["codex".to_owned()]);
        assert_eq!(team.apagados, [RolId("general-claude".into())]);
        assert!(team.activo(&RolId("general-codex".into())));
        assert!(roles[0].modelos.is_empty());
    }

    #[test]
    fn a_team_overrides_the_models_of_a_role_and_a_new_role_is_on() {
        let mut rol = general("claude", "Claude");
        rol.modelos = vec!["opus".into()];
        let team = Equipo {
            apagados: Vec::new(),
            modelos: vec![af_core::model::ModelosRol {
                rol: rol.id.clone(),
                modelos: vec!["haiku".into()],
            }],
        };
        assert_eq!(team.modelos_de(&rol), ["haiku"]);
        assert_eq!(Equipo::default().modelos_de(&rol), ["opus"]);
        assert!(Equipo::default().activo(&RolId("nuevo".into())));
    }
}
