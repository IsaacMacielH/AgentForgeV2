//! Un escritor por carpeta (Q18), la cola de turnos y los snapshots de cada turno.
//!
//! Reservar es todo o nada y ocurre dentro del actor: no puede haber bloqueos mutuos. Lo que espera
//! delante en la cola reserva para sí, así nadie se cuela.

use std::collections::VecDeque;
use std::path::Path;

use af_core::grants::path_within;
use af_core::ipc::{CommandResult, ErrorCode, TurnState};
use af_core::model::{ConversacionId, EstadoObjetivo, ModoPermisos, Parte, Raiz, RaizId};
use af_workspace::git::{Git, GitError};
use af_workspace::paths::plain_path;
use af_workspace::snapshot::{Change, Snapshots};

use crate::results::{self, Watched};
use crate::{Actor, Message};

/// Un turno que espera su carpeta.
pub(crate) struct QueuedTurn {
    pub id: ConversacionId,
    pub parts: Vec<Parte>,
    pub text: String,
    pub attachments: Vec<af_core::attachments::Contenido>,
    /// La operación de Codex (`PP-06`); `Prompt` en un turno normal.
    pub operation: af_providers::codex::CodexOperation,
    /// Las skills nativas de Codex de este turno (`PP-06`).
    pub native_skills: Vec<af_providers::codex::CodexSkillRef>,
}

/// Una raíz vigilada durante un turno.
pub(crate) struct Watch {
    id: RaizId,
    ruta: String,
    /// Con el árbol de antes. Sin él, la raíz no se puede verificar.
    git: Option<(Git, String)>,
    warnings: Vec<String>,
    state: Watched,
}

fn overlap(a: &str, b: &str) -> bool {
    path_within(a, b) || path_within(b, a)
}

/// Lo que cambió, y lo que Git omitió.
type Compared = (Vec<(String, Change)>, Vec<String>);

/// Fotografía las raíces antes de empezar. Un fallo de Git no para el turno.
pub(crate) async fn watch_before(
    roots: Vec<Raiz>,
    data_dir: std::path::PathBuf,
    turn: String,
) -> Vec<Watch> {
    let store = Snapshots::new(&data_dir);
    let mut watches = Vec::new();
    for root in roots {
        let path = Path::new(&root.ruta);
        let mut watch = Watch {
            id: root.id.clone(),
            ruta: root.ruta.clone(),
            git: None,
            warnings: Vec::new(),
            state: Watched::NoGit,
        };
        match Git::new(path, &data_dir.join("git")) {
            Ok(git) => match git.is_repository().await {
                Ok(false) => {}
                Ok(true) => match store.take(&git, path, &turn, "antes").await {
                    Ok(snapshot) => {
                        watch.warnings = snapshot.warnings;
                        watch.git = Some((git, snapshot.tree));
                    }
                    Err(error) => watch.state = Watched::Failed(error.to_string()),
                },
                Err(error @ GitError::UnsafeOwnership { .. }) => {
                    watch.state = Watched::Failed(error.to_string());
                }
                Err(error) => tracing::warn!(%error, "no se pudo preguntar a Git"),
            },
            Err(error) => tracing::warn!(%error, "no se pudo preparar Git"),
        }
        watches.push(watch);
    }
    watches
}

/// Fotografía otra vez y compara.
async fn watch_after(
    watches: Vec<Watch>,
    data_dir: std::path::PathBuf,
    turn: String,
) -> Vec<(RaizId, Watched)> {
    let store = Snapshots::new(&data_dir);
    let mut outcome = Vec::new();
    for watch in watches {
        let state = match &watch.git {
            None => watch.state,
            Some((git, before)) => {
                let path = Path::new(&watch.ruta);
                let compared: Result<Compared, GitError> = async {
                    let after = store.take(git, path, &turn, "despues").await?;
                    let changes = store.diff(git, before, &after.tree).await?;
                    Ok((changes, after.warnings))
                }
                .await;
                match compared {
                    Ok((changes, mut warnings)) => {
                        warnings.extend(watch.warnings);
                        warnings.dedup();
                        Watched::Verified { changes, warnings }
                    }
                    Err(error) => Watched::Failed(error.to_string()),
                }
            }
        };
        outcome.push((watch.id, state));
    }
    outcome
}

impl Actor {
    /// Las carpetas en las que un turno escribiría. Solo lectura no reserva.
    fn write_roots(&self, id: &ConversacionId) -> Vec<Raiz> {
        let Some(state) = self.conversations.get(id) else {
            return Vec::new();
        };
        if state.info.conversacion.modo_permisos == ModoPermisos::SoloLectura {
            return Vec::new();
        }
        state.info.conversacion.raices.clone()
    }

    /// Pide un turno: entra en la cola y empieza en cuanto sus carpetas estén libres.
    pub(crate) fn request_turn(
        &mut self,
        id: ConversacionId,
        parts: Vec<Parte>,
        text: String,
    ) -> CommandResult {
        self.request_turn_with(id, parts, text, Vec::new())
    }

    /// Como [`Self::request_turn`], con las imágenes y los PDF del mensaje.
    pub(crate) fn request_turn_with(
        &mut self,
        id: ConversacionId,
        parts: Vec<Parte>,
        text: String,
        attachments: Vec<af_core::attachments::Contenido>,
    ) -> CommandResult {
        self.request_turn_operation(
            id,
            parts,
            text,
            attachments,
            af_providers::codex::CodexOperation::Prompt,
            Vec::new(),
        )
    }

    /// Como [`Self::request_turn_with`], con la operación de Codex y sus skills nativas (`PP-06`).
    pub(crate) fn request_turn_operation(
        &mut self,
        id: ConversacionId,
        parts: Vec<Parte>,
        text: String,
        attachments: Vec<af_core::attachments::Contenido>,
        operation: af_providers::codex::CodexOperation,
        native_skills: Vec<af_providers::codex::CodexSkillRef>,
    ) -> CommandResult {
        if !self.conversations.contains_key(&id) {
            return CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            };
        }
        self.queue.push_back(QueuedTurn {
            id,
            parts,
            text,
            attachments,
            operation,
            native_skills,
        });
        self.drain_queue();
        CommandResult::Done
    }

    /// Las raíces de este turno que chocan con lo que escribe o con lo que espera delante. Un orquestador y
    /// sus workers no se esperan: si el orquestador espera dentro de su turno, se bloquearían el uno al otro.
    /// Los workers de Orquestar sí se esperan entre ellos; los de un hormiguero no (Q18).
    fn blocked_roots(&self, id: &ConversacionId, roots: &[Raiz], ahead: &[String]) -> Vec<Raiz> {
        roots
            .iter()
            .filter(|root| {
                self.writers
                    .iter()
                    .filter(|(_, owner)| !self.same_team(id, owner))
                    .map(|(ruta, _)| ruta)
                    .chain(ahead)
                    .any(|busy| overlap(busy, &root.ruta))
            })
            .cloned()
            .collect()
    }

    /// La primera conversación que ocupa una de estas raíces y no es del equipo de `id`.
    fn blocking_owner(&self, id: &ConversacionId, roots: &[Raiz]) -> Option<ConversacionId> {
        self.writers
            .iter()
            .filter(|(_, owner)| !self.same_team(id, owner))
            .find(|(ruta, _)| roots.iter().any(|root| overlap(ruta, &root.ruta)))
            .map(|(_, owner)| owner.clone())
    }

    /// Empieza lo que pueda, en orden. Es el único camino para empezar un turno.
    pub(crate) fn drain_queue(&mut self) {
        let mut ahead: Vec<String> = Vec::new();
        let mut waiting = VecDeque::new();
        while let Some(queued) = self.queue.pop_front() {
            let roots = self.write_roots(&queued.id);
            let blocked = self.blocked_roots(&queued.id, &roots, &ahead);
            if blocked.is_empty() {
                for root in &roots {
                    self.writers.push((root.ruta.clone(), queued.id.clone()));
                }
                self.begin_turn(
                    queued.id,
                    queued.parts,
                    queued.text,
                    queued.attachments,
                    queued.operation,
                    queued.native_skills,
                );
                continue;
            }
            ahead.extend(roots.iter().map(|root| root.ruta.clone()));
            let names: Vec<&str> = blocked.iter().map(|root| root.ruta.as_str()).collect();
            let owner_title = self
                .blocking_owner(&queued.id, &blocked)
                .and_then(|owner| self.conversations.get(&owner))
                .map(|state| state.info.conversacion.titulo.clone());
            let who = match owner_title {
                Some(title) if title.trim().is_empty() => "La conversación «sin título»".to_owned(),
                Some(title) => format!("La conversación «{title}»"),
                None => "Otra conversación".to_owned(),
            };
            let turn = TurnState::Queued {
                reason: format!(
                    "{who} está usando {}. Este turno empezará cuando termine.",
                    names.join(", ")
                ),
                can_use_worktree: blocked.iter().all(|root| root.es_git),
            };
            let changed = self
                .conversations
                .get(&queued.id)
                .is_some_and(|state| state.info.turn != turn);
            if changed {
                self.set_turn(&queued.id, turn);
                self.anthill_turn_queued(&queued.id);
            }
            waiting.push_back(queued);
        }
        self.queue = waiting;
    }

    /// Libera las carpetas de un turno y deja pasar al siguiente.
    pub(crate) fn release_writers(&mut self, id: &ConversacionId) {
        self.writers.retain(|(_, owner)| owner != id);
        self.drain_queue();
    }

    /// Quita un turno de la cola. Devuelve si estaba.
    pub(crate) fn cancel_queued(&mut self, id: &ConversacionId) -> bool {
        let Some(position) = self.queue.iter().position(|queued| queued.id == *id) else {
            return false;
        };
        self.queue.remove(position);
        self.set_turn(id, TurnState::Cancelled);
        self.after_turn(id, &TurnState::Cancelled, None);
        self.drain_queue();
        true
    }

    /// Prepara el final de un turno: con raíces vigiladas por Git, fotografía fuera del actor.
    pub(crate) fn close_turn(&mut self, id: &ConversacionId, state: TurnState) {
        let Some(turn) = self.turns.get_mut(id) else {
            return;
        };
        if turn.closing {
            return;
        }
        let watches = std::mem::take(&mut turn.watches);
        turn.closing = true;
        let needs_git = watches.iter().any(|watch| watch.git.is_some());
        if !needs_git {
            let watched: Vec<_> = watches
                .into_iter()
                .map(|watch| (watch.id, watch.state))
                .collect();
            self.complete_turn(id, state, &watched);
            return;
        }
        let data_dir = self.config.data_dir.clone();
        let messages = self.messages.clone();
        let conversation = id.clone();
        let key = turn.message.id.0.clone();
        tokio::spawn(async move {
            let watched = watch_after(watches, data_dir, key).await;
            let _ = messages
                .send(Message::TurnWatched {
                    conversation,
                    state,
                    watched,
                })
                .await;
        });
    }

    /// Lo que queda al terminar: el resultado, soltar las carpetas y el siguiente turno.
    pub(crate) fn complete_turn(
        &mut self,
        id: &ConversacionId,
        state: TurnState,
        watched: &[(RaizId, Watched)],
    ) {
        let declared = self
            .turns
            .get(id)
            .map(|turn| turn.declared.clone())
            .unwrap_or_default();
        let roots = self
            .conversations
            .get(id)
            .map(|conversation| conversation.info.conversacion.raices.clone())
            .unwrap_or_default();
        if let Some(part) = results::build(&roots, watched, &declared) {
            self.push_part(id, part);
        }
        self.flush_turn(id);
        let turn = self.turns.remove(id);
        let context = turn.as_ref().map_or((None, None), |turn| turn.context);
        let message = turn.map(|turn| turn.message);
        // El mensaje del agente ya está cerrado: se indexa una vez, no en cada guardado.
        if let Some(message) = &message {
            self.index_message(id, message);
        }
        self.release_bridge(id);
        // Lo que sigue sin responder ya no tiene quién espere.
        let pending = self.pending_of(id);
        for approval in &pending {
            self.make_durable(approval);
        }
        let state = if pending.is_empty() || matches!(state, TurnState::Cancelled) {
            state
        } else {
            TurnState::WaitingDecision
        };
        if let Some(uso) = message.as_ref().and_then(|message| message.uso.as_ref())
            && let Some(conversation) = self.conversations.get_mut(id)
        {
            let total = &mut conversation.info.conversacion.uso;
            total.tokens_entrada += uso.tokens_entrada.unwrap_or(0);
            total.tokens_salida += uso.tokens_salida.unwrap_or(0);
            total.coste_micro_usd += uso.coste_micro_usd.unwrap_or(0);
            total.turnos += 1;
            if context.0.is_some() {
                total.contexto_tokens = context.0;
            }
            if context.1.is_some() {
                total.contexto_ventana = context.1;
            }
            // Lo que gasta un turno con el objetivo activo cuenta para su presupuesto.
            if let Some(objetivo) = conversation.info.conversacion.objetivo.as_mut()
                && objetivo.estado == EstadoObjetivo::Activo
            {
                objetivo.tokens_usados +=
                    uso.tokens_entrada.unwrap_or(0) + uso.tokens_salida.unwrap_or(0);
            }
            self.save_conversation(id);
        }
        self.set_turn(id, state.clone());
        self.release_writers(id);
        self.after_turn(id, &state, message.as_ref());
        if self.try_fallback(id, &state) {
            return;
        }
        self.note_turn_end(id, &state);
        match state {
            TurnState::Idle => {
                // Si el objetivo sigue vivo, la auditoría decide qué viene después.
                let _goal_took_over = self.after_goal_turn(id, message.as_ref());
            }
            // Sigue activo, esperando la tarjeta.
            TurnState::WaitingDecision => {}
            _ => self.pause_goal_with(id, "Pausado: el turno no terminó bien."),
        }
        self.schedule_delivery(id, &state);
        if state == TurnState::Idle {
            self.after_turn_assist(id, message.as_ref());
        }
    }

    /// Sustituye por un worktree las raíces ocupadas de un turno en cola.
    pub(crate) async fn use_worktree(&mut self, id: &ConversacionId) -> CommandResult {
        let Some(position) = self.queue.iter().position(|queued| queued.id == *id) else {
            return CommandResult::Error {
                code: ErrorCode::NotRunning,
                message: "este turno no está en cola".to_owned(),
            };
        };
        let ahead: Vec<String> = self
            .queue
            .iter()
            .take(position)
            .flat_map(|queued| self.write_roots(&queued.id))
            .map(|root| root.ruta)
            .collect();
        let roots = self.write_roots(id);
        let blocked = self.blocked_roots(id, &roots, &ahead);
        if blocked.is_empty() || !blocked.iter().all(|root| root.es_git) {
            return CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: "un worktree necesita Git en todas las carpetas ocupadas".to_owned(),
            };
        }
        let mut notes = Vec::new();
        for root in blocked {
            let name = self.next_id("w");
            let folder = format!("{}.worktrees\\{name}", root.ruta);
            let branch = format!("agentforge/{name}");
            let git = self.git_at(&root.ruta);
            match worktree_of(git, folder, branch.clone()).await {
                Ok(created) => {
                    self.move_root(id, &root.id, &root.ruta, &created);
                    notes.push(Parte::Notice {
                        texto: format!(
                            "Trabajando en un worktree: {created}, rama {branch}. No incluye los cambios sin confirmar de {}.",
                            root.ruta
                        ),
                    });
                }
                Err(error) => {
                    return CommandResult::Error {
                        code: ErrorCode::Internal,
                        message: format!("no se pudo crear el worktree: {error}"),
                    };
                }
            }
        }
        if let Some(queued) = self.queue.iter_mut().find(|queued| queued.id == *id) {
            queued.parts.extend(notes);
        }
        self.drain_queue();
        CommandResult::Done
    }

    /// La raíz pasa a otra carpeta. Si era una añadida, su concesión va con ella.
    pub(crate) fn move_root(&mut self, id: &ConversacionId, root: &RaizId, from: &str, to: &str) {
        let Some(state) = self.conversations.get_mut(id) else {
            return;
        };
        let roots = &mut state.info.conversacion.raices;
        let Some(index) = roots.iter().position(|candidate| candidate.id == *root) else {
            return;
        };
        roots[index].ruta = to.to_owned();
        roots[index].es_git = true;
        if index > 0 {
            self.revoke_root(id, from);
            self.grant_root(id, to);
        }
        self.save_conversation(id);
    }
}

/// El worktree de un worker de Anthill con `share` (AH-23): sale de `HEAD` de `git` y lleva sus
/// cambios sin confirmar. Si no se pueden repetir, borra el worktree y su rama y devuelve el error.
pub(crate) async fn share_worktree_of(
    git: Result<Git, GitError>,
    git_dir: std::path::PathBuf,
    folder: String,
    branch: String,
) -> Result<String, GitError> {
    let git = git?;
    let cambios = git.uncommitted().await?;
    let path = worktree_of(Ok(git.clone()), folder.clone(), branch.clone()).await?;
    let copied = async {
        let there = Git::new(Path::new(&path), &git_dir)?;
        there.apply_uncommitted(&cambios).await
    }
    .await;
    if let Err(error) = copied {
        let _ = git.remove_worktree(Path::new(&folder), true).await;
        let _ = git.delete_branch(&branch, true).await;
        return Err(GitError::Failed(format!(
            "no se pudieron copiar tus cambios sin confirmar al worktree: {error}"
        )));
    }
    Ok(path)
}

/// Lo que queda en el worktree de un worker eliminado (AH-24).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Limpieza {
    /// No quedaba nada: worktree y rama borrados.
    Borrado,
    /// Queda algo: no se ha tocado nada.
    Queda {
        sin_confirmar: bool,
        sin_fusionar: usize,
    },
}

/// Borra el worktree de un worker eliminado y su rama, solo si no queda nada sin fusionar en la rama
/// actual de `base` (AH-24). Si queda algo, no toca nada.
pub(crate) async fn clean_worktree(
    base: Result<Git, GitError>,
    git_dir: std::path::PathBuf,
    worktree: String,
    branch: String,
) -> Result<Limpieza, GitError> {
    let base = base?;
    let path = Path::new(&worktree);
    if !path.exists() {
        let exists = base
            .branches()
            .await?
            .iter()
            .any(|known| !known.remota && known.nombre == branch);
        if exists {
            base.delete_branch(&branch, false).await?;
        }
        return Ok(Limpieza::Borrado);
    }
    let there = Git::new(path, &git_dir)?;
    let sin_confirmar = there.is_dirty().await?;
    let sin_fusionar = there.commits_ahead(&base.head_commit().await?).await?.len();
    if sin_confirmar || sin_fusionar > 0 {
        return Ok(Limpieza::Queda {
            sin_confirmar,
            sin_fusionar,
        });
    }
    // La carpeta del worker puede ser una subcarpeta del worktree: Git quita la raíz.
    let prefix = there.prefix().await?;
    let depth = prefix.split('/').filter(|part| !part.is_empty()).count();
    let root = path.ancestors().nth(depth).unwrap_or(path);
    base.remove_worktree(root, false).await?;
    base.delete_branch(&branch, true).await?;
    Ok(Limpieza::Borrado)
}

/// Crea el worktree. Si la raíz es una subcarpeta del repositorio, devuelve esa misma subcarpeta dentro.
pub(crate) async fn worktree_of(
    git: Result<Git, GitError>,
    folder: String,
    branch: String,
) -> Result<String, GitError> {
    let git = git?;
    let prefix = git.prefix().await?;
    let path = Path::new(&folder);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    git.add_worktree(path, &branch).await?;
    let inside = path.join(prefix.replace('/', "\\"));
    Ok(plain_path(&std::fs::canonicalize(inside)?))
}
