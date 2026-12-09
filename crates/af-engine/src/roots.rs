//! Las raíces de una conversación: añadirlas por el mensaje o por un diálogo, quitarlas, y la
//! configuración del repositorio de la primera (Q17, Q22, Q23).

use std::path::{Path, PathBuf};

use af_core::grants::path_within;
use af_core::ipc::CoreEvent;
use af_core::ipc::{CommandResult, ErrorCode};
use af_core::model::{
    Acceso, Alcance, Ambito, Concesion, ConcesionId, ConversacionId, Efecto, EstadoConfig,
    OrigenRaiz, Parte, Raiz, RaizId, Sujeto,
};
use af_workspace::config;
use af_workspace::git::{Git, GitError};
use af_workspace::paths::{self, Resolved};
use serde_json::json;

use crate::{Actor, internal};

fn not_found(what: &str) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::NotFound,
        message: format!("{what} no existe"),
    }
}

/// Dónde se recuerda la respuesta al aviso de una carpeta.
fn config_key(folder: &str) -> String {
    format!("repo_config:{}", folder.to_lowercase())
}

/// Si una carpeta está en un repositorio. Si Git desconfía de ella, también: el resultado lo dirá.
pub(crate) async fn folder_is_git(git: Result<Git, GitError>) -> bool {
    let Ok(git) = git else {
        return false;
    };
    match git.is_repository().await {
        Ok(inside) => inside,
        Err(GitError::UnsafeOwnership { .. }) => true,
        Err(error) => {
            tracing::warn!(%error, "no se pudo preguntar a Git");
            false
        }
    }
}

impl Actor {
    pub(crate) fn git_at(&self, folder: &str) -> Result<Git, GitError> {
        Git::new(Path::new(folder), &self.config.data_dir.join("git"))
    }

    /// Añade una raíz y su concesión. Sin efecto si la carpeta ya está cubierta.
    async fn add_root(
        &mut self,
        id: &ConversacionId,
        ruta: &str,
        origen: OrigenRaiz,
    ) -> Option<Raiz> {
        self.add_root_with_access(id, ruta, origen, Acceso::LecturaEscritura)
            .await
    }

    /// Añade una raíz con un acceso y origen específicos.
    pub(crate) async fn add_root_with_access(
        &mut self,
        id: &ConversacionId,
        ruta: &str,
        origen: OrigenRaiz,
        acceso: Acceso,
    ) -> Option<Raiz> {
        let covered = self
            .conversations
            .get(id)?
            .info
            .conversacion
            .raices
            .iter()
            .any(|root| path_within(&root.ruta, ruta));
        if covered {
            return None;
        }
        let root = Raiz {
            id: RaizId(self.next_id("r")),
            ruta: ruta.to_owned(),
            es_git: folder_is_git(self.git_at(ruta)).await,
            acceso,
            origen,
            // Una carpeta añadida es solo acceso a archivos: su configuración no se carga nunca.
            estado_config: EstadoConfig::SinConfiguracion,
            elementos_config: Vec::new(),
        };
        self.grant_root_with_access(id, ruta, acceso);
        let state = self.conversations.get_mut(id)?;
        state.info.conversacion.raices.push(root.clone());
        let info = state.info.clone();
        self.save_conversation(id);
        self.emit(CoreEvent::ConversationChanged { info });
        Some(root)
    }

    /// `--add-dir` no basta: en `manual`, escribir ahí sigue llamando a `approve` (medido en H0). Esta
    /// concesión hace que no llegue a salir una tarjeta. Se ve en Ajustes, y `deny` sigue ganando.
    pub(crate) fn grant_root(&mut self, id: &ConversacionId, ruta: &str) {
        self.grant_root_with_access(id, ruta, Acceso::LecturaEscritura);
    }

    /// Concede acceso a una raíz con un nivel de acceso específico.
    pub(crate) fn grant_root_with_access(
        &mut self,
        id: &ConversacionId,
        ruta: &str,
        acceso: Acceso,
    ) {
        let grant = Concesion {
            id: ConcesionId(self.next_id("g")),
            efecto: Efecto::Allow,
            sujeto: Sujeto::Ruta {
                ruta: ruta.to_owned(),
                acceso,
            },
            alcance: Alcance::Conversacion,
            ambito: Ambito::Todas,
            conversacion: Some(id.clone()),
            huella_mcp: None,
        };
        if let Err(error) = self.storage.save_grant(&grant) {
            tracing::error!(%error, "no se pudo guardar la concesión");
            return;
        }
        self.grants.push(grant);
        self.emit(CoreEvent::GrantsChanged {
            grants: self.grants.clone(),
        });
    }

    /// Quita la concesión de una raíz.
    pub(crate) fn revoke_root(&mut self, id: &ConversacionId, ruta: &str) {
        let matching: Vec<ConcesionId> = self
            .grants
            .iter()
            .filter(|grant| {
                grant.efecto == Efecto::Allow
                    && grant.conversacion.as_ref() == Some(id)
                    && matches!(&grant.sujeto, Sujeto::Ruta { ruta: r, .. } if r == ruta)
            })
            .map(|grant| grant.id.clone())
            .collect();
        if matching.is_empty() {
            return;
        }
        for grant in &matching {
            if let Err(error) = self.storage.remove_grant(grant) {
                tracing::error!(%error, "no se pudo quitar la concesión");
            }
        }
        self.grants.retain(|grant| !matching.contains(&grant.id));
        self.emit(CoreEvent::GrantsChanged {
            grants: self.grants.clone(),
        });
    }

    /// Las rutas que el usuario escribió en su mensaje y las de sus adjuntos (Q22). Solo se llama con su
    /// texto: el contenido de un adjunto nunca añade carpetas, y una imagen pegada tampoco, porque su
    /// carpeta es de AgentForge.
    pub(crate) async fn add_mentioned_roots(
        &mut self,
        id: &ConversacionId,
        text: &str,
        attachments: &[String],
    ) -> Vec<Parte> {
        let home = std::env::var_os("USERPROFILE").map(PathBuf::from);
        let pasted = self.config.data_dir.join(af_core::paths::PASTED_DIR_NAME);
        let pasted = pasted.to_string_lossy();
        let mut parts = Vec::new();
        let attached = attachments
            .iter()
            .filter(|path| !path_within(&pasted, path))
            .map(|path| paths::Candidate(vec![path.clone()]));
        for candidate in paths::extract(text).into_iter().chain(attached) {
            match paths::resolve(&candidate, home.as_deref()) {
                Resolved::Folder { path, .. } => {
                    if let Some(root) = self.add_root(id, &path, OrigenRaiz::Mensaje).await {
                        parts.push(Parte::RootAdded {
                            raiz: root.id,
                            ruta: root.ruta,
                        });
                    }
                }
                Resolved::WholeDrive { path } => parts.push(Parte::Notice {
                    texto: format!(
                        "No añadí {path}: es una unidad entera. Indica una carpeta dentro de ella."
                    ),
                }),
                Resolved::Missing => {}
            }
        }
        parts
    }

    fn not_between_turns(&self, id: &ConversacionId) -> Option<CommandResult> {
        let Some(state) = self.conversations.get(id) else {
            return Some(not_found("la conversación"));
        };
        state.info.turn.is_busy().then(|| CommandResult::Error {
            code: ErrorCode::TurnInProgress,
            message: "las carpetas se cambian entre turnos".to_owned(),
        })
    }

    /// Añade una carpeta desde el diálogo.
    pub(crate) async fn add_root_from_dialog(
        &mut self,
        id: &ConversacionId,
        folder: &str,
    ) -> CommandResult {
        if let Some(error) = self.not_between_turns(id) {
            return error;
        }
        let Ok(canonical) = std::fs::canonicalize(folder) else {
            return CommandResult::Error {
                code: ErrorCode::InvalidFolder,
                message: format!("no se puede abrir {folder}"),
            };
        };
        if !canonical.is_dir() {
            return CommandResult::Error {
                code: ErrorCode::InvalidFolder,
                message: format!("{folder} no es una carpeta"),
            };
        }
        let ruta = paths::plain_path(&canonical);
        self.add_root(id, &ruta, OrigenRaiz::Dialogo).await;
        CommandResult::Done
    }

    pub(crate) fn remove_root(&mut self, id: &ConversacionId, root: &RaizId) -> CommandResult {
        if let Some(error) = self.not_between_turns(id) {
            return error;
        }
        let Some(state) = self.conversations.get_mut(id) else {
            return not_found("la conversación");
        };
        let roots = &mut state.info.conversacion.raices;
        let Some(index) = roots.iter().position(|candidate| candidate.id == *root) else {
            return not_found("esa carpeta");
        };
        if index == 0 {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "la primera carpeta es el directorio de trabajo: no se puede quitar"
                    .to_owned(),
            };
        }
        let removed = roots.remove(index);
        let info = state.info.clone();
        self.revoke_root(id, &removed.ruta);
        self.save_conversation(id);
        self.emit(CoreEvent::ConversationChanged { info });
        CommandResult::Done
    }

    pub(crate) async fn git_init(&mut self, id: &ConversacionId, root: &RaizId) -> CommandResult {
        let Some(ruta) = self.conversations.get(id).and_then(|state| {
            let roots = &state.info.conversacion.raices;
            roots
                .iter()
                .find(|candidate| candidate.id == *root)
                .map(|candidate| candidate.ruta.clone())
        }) else {
            return not_found("esa carpeta");
        };
        let done = match self.git_at(&ruta) {
            Ok(git) => git.init().await,
            Err(error) => Err(error),
        };
        if let Err(error) = done {
            return internal(&error.to_string());
        }
        // La misma carpeta puede estar en otras conversaciones.
        let ids: Vec<ConversacionId> = self.conversations.keys().cloned().collect();
        for other in ids {
            let Some(state) = self.conversations.get_mut(&other) else {
                continue;
            };
            let mut changed = false;
            for candidate in &mut state.info.conversacion.raices {
                if candidate.ruta == ruta && !candidate.es_git {
                    candidate.es_git = true;
                    changed = true;
                }
            }
            if changed {
                let info = state.info.clone();
                self.save_conversation(&other);
                self.emit(CoreEvent::ConversationChanged { info });
            }
        }
        CommandResult::Done
    }

    /// Lo que se respondió sobre esta carpeta, si sigue siendo la misma configuración.
    fn remembered_config(&self, folder: &str, fingerprint: &str) -> Option<bool> {
        let stored = self.storage.setting(&config_key(folder)).ok()??;
        let stored: serde_json::Value = serde_json::from_str(&stored).ok()?;
        if stored.get("huella")?.as_str()? != fingerprint {
            return None;
        }
        stored.get("cargar")?.as_bool()
    }

    /// Revisa la configuración de la primera raíz (Q23). Lo aceptado deja de valer si el contenido cambia.
    pub(crate) fn refresh_config(&mut self, id: &ConversacionId) {
        let Some(folder) = self
            .conversations
            .get(id)
            .and_then(|state| state.info.conversacion.raices.first())
            .map(|root| root.ruta.clone())
        else {
            return;
        };
        let found = config::scan(Path::new(&folder));
        let estado = if found.is_executable() {
            match self.remembered_config(&folder, &found.fingerprint) {
                Some(true) => EstadoConfig::Cargada,
                Some(false) => EstadoConfig::Rechazada,
                None => EstadoConfig::SinCargar,
            }
        } else {
            EstadoConfig::SinConfiguracion
        };
        let changed_info = {
            let Some(state) = self.conversations.get_mut(id) else {
                return;
            };
            let Some(root) = state.info.conversacion.raices.first_mut() else {
                return;
            };
            if root.estado_config == estado && root.elementos_config == found.items {
                None
            } else {
                root.estado_config = estado;
                root.elementos_config = found.items;
                Some(state.info.clone())
            }
        };
        if let Some(info) = changed_info {
            self.save_conversation(id);
            self.emit(CoreEvent::ConversationChanged { info });
        }
        // La aceptación manda sobre los comandos de proyecto (`Q23`, `PP-04`): sin ella se
        // vacían al instante; con ella se sondean o se sirven de la caché.
        self.sync_project_commands(id);
    }

    /// Responde al aviso. Vale para todas las conversaciones de esa carpeta.
    pub(crate) fn set_repo_config(&mut self, id: &ConversacionId, load: bool) -> CommandResult {
        let Some(folder) = self
            .conversations
            .get(id)
            .and_then(|state| state.info.conversacion.raices.first())
            .map(|root| root.ruta.clone())
        else {
            return not_found("la conversación");
        };
        let found = config::scan(Path::new(&folder));
        let value = json!({"cargar": load, "huella": found.fingerprint}).to_string();
        if let Err(error) = self.storage.set_setting(&config_key(&folder), Some(&value)) {
            return internal(&error.to_string());
        }
        let same_folder: Vec<ConversacionId> = self
            .conversations
            .iter()
            .filter(|(_, state)| {
                state
                    .info
                    .conversacion
                    .raices
                    .first()
                    .is_some_and(|root| root.ruta == folder)
            })
            .map(|(other, _)| other.clone())
            .collect();
        for other in same_folder {
            self.refresh_config(&other);
        }
        CommandResult::Done
    }
}
