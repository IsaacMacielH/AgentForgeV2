//! Los worktrees que pide el usuario (OC-36): cada uno es un proyecto hijo del principal, con su rama, su
//! conversación y los comandos de preparación del proyecto. También se listan y se quitan. La rama nunca se
//! borra.

use std::path::{Path, PathBuf};

use af_core::grants::path_within;
use af_core::ipc::{
    Command, CommandResult, CoreEvent, ErrorCode, TerminalKind, TerminalState, TurnState,
};
use af_core::model::{CommitGit, ConversacionId, Espacio, EspacioId};
use af_process::EnvAdditions;
use af_workspace::branches::valid_branch_name;
use af_workspace::git::GitError;

use crate::terminals::{OpenRequest, find_shell};
use crate::{Actor, internal, roots};

const MAX_SETUP_COMMANDS: usize = 10;
const MAX_SETUP_CHARS: usize = 500;

/// El nombre de carpeta para una rama: minúsculas; lo que no sea letra ASCII, cifra, `-`, `_` o `.` pasa a `-`; sin guiones repetidos ni en los extremos; como mucho 60 caracteres; `worktree` si queda vacío.
pub(crate) fn folder_slug(branch: &str) -> String {
    let mut slug = String::new();
    for c in branch.chars() {
        let c = if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
            c.to_ascii_lowercase()
        } else {
            '-'
        };
        if c == '-' && slug.ends_with('-') {
            continue;
        }
        slug.push(c);
    }
    // Todo es ASCII: cortar por bytes no parte ningún carácter.
    let slug = slug.trim_matches('-');
    let slug = slug[..slug.len().min(60)].trim_end_matches('-');
    if slug.is_empty() {
        "worktree".to_owned()
    } else {
        slug.to_owned()
    }
}

/// Los comandos recortados, si valen para guardarlos. El error dice por qué no, para mostrarlo tal cual.
fn validate_setup(comandos: &[String]) -> Result<Vec<String>, String> {
    if comandos.len() > MAX_SETUP_COMMANDS {
        return Err(format!(
            "no caben más de {MAX_SETUP_COMMANDS} comandos de preparación"
        ));
    }
    comandos
        .iter()
        .map(|comando| {
            let comando = comando.trim();
            if comando.is_empty() {
                return Err("un comando de preparación está vacío".to_owned());
            }
            if comando.chars().count() > MAX_SETUP_CHARS {
                return Err(format!(
                    "un comando de preparación pasa de {MAX_SETUP_CHARS} caracteres"
                ));
            }
            if comando.contains(['\n', '\r']) {
                return Err(
                    "un comando de preparación tiene un salto de línea: escribe uno solo"
                        .to_owned(),
                );
            }
            Ok(comando.to_owned())
        })
        .collect()
}

fn bad_request(message: impl Into<String>) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message: message.into(),
    }
}

fn no_git() -> CommandResult {
    bad_request("Este proyecto no tiene Git.")
}

/// El primer motivo por el que no se pueden integrar los commits de un worktree ahora, o ninguno.
fn impediment(
    rama: Option<&str>,
    destino: Option<&str>,
    commits: usize,
    principal_sucio: bool,
    principal_ocupado: bool,
) -> Option<&'static str> {
    let Some(destino) = destino else {
        return Some("El proyecto principal no está en ninguna rama.");
    };
    if rama == Some(destino) {
        return Some("El worktree está en la misma rama que el proyecto.");
    }
    if commits == 0 {
        return Some("No hay commits que integrar.");
    }
    if principal_sucio {
        return Some("El proyecto principal tiene cambios sin confirmar.");
    }
    if principal_ocupado {
        return Some("Una conversación está trabajando en el proyecto principal.");
    }
    None
}

/// Cómo está un worktree respecto a su principal, y la carpeta del principal.
struct Status {
    rama: Option<String>,
    destino: Option<String>,
    sucio: bool,
    commits: Vec<CommitGit>,
    impedimento: Option<&'static str>,
    carpeta_principal: String,
}

/// `<carpeta>.worktrees\<nombre>`, o con `-2`, `-3`… si ya existe.
fn free_folder(carpeta: &str, nombre: &str) -> PathBuf {
    let base = format!("{carpeta}.worktrees\\{nombre}");
    let mut candidate = PathBuf::from(&base);
    let mut n = 2;
    while candidate.exists() {
        candidate = PathBuf::from(format!("{base}-{n}"));
        n += 1;
    }
    candidate
}

impl Actor {
    /// El espacio guardado con ese id.
    pub(crate) fn stored_espacio(
        &self,
        espacio: &EspacioId,
    ) -> Result<Espacio, Box<CommandResult>> {
        match self.storage.espacios() {
            Ok(list) => list
                .into_iter()
                .find(|known| known.id == *espacio)
                .ok_or_else(|| {
                    Box::new(CommandResult::Error {
                        code: ErrorCode::NotFound,
                        message: "ese espacio no existe".to_owned(),
                    })
                }),
            Err(error) => Err(Box::new(internal(&error.to_string()))),
        }
    }

    /// Guarda el espacio y avisa.
    fn store_espacio(&mut self, espacio: Espacio) -> CommandResult {
        if let Err(error) = self.storage.save_espacio(&espacio) {
            return internal(&error.to_string());
        }
        self.emit(CoreEvent::EspacioChanged { espacio });
        CommandResult::Done
    }

    /// Las ramas y los worktrees del repositorio de un proyecto.
    pub(crate) async fn list_branches(&mut self, espacio: &EspacioId) -> CommandResult {
        let known = match self.stored_espacio(espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        let Some(carpeta) = known.carpeta_identidad else {
            return no_git();
        };
        if !roots::folder_is_git(self.git_at(&carpeta)).await {
            return no_git();
        }
        let git = match self.git_at(&carpeta) {
            Ok(git) => git,
            Err(error) => return internal(&error.to_string()),
        };
        let ramas = match git.branches().await {
            Ok(ramas) => ramas,
            Err(error) => return internal(&error.to_string()),
        };
        match git.worktrees().await {
            Ok(worktrees) => CommandResult::Branches { ramas, worktrees },
            Err(error) => internal(&error.to_string()),
        }
    }

    /// Crea un worktree del proyecto sobre una rama nueva o existente, lo registra como proyecto hijo, abre una
    /// conversación en él y lanza los comandos de preparación del principal.
    pub(crate) async fn create_worktree_for(
        &mut self,
        espacio: &EspacioId,
        rama: String,
        nueva: bool,
        base: Option<String>,
        cols: u16,
        rows: u16,
    ) -> CommandResult {
        let principal = match self.stored_espacio(espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        let Some(carpeta) = principal.carpeta_identidad.clone() else {
            return no_git();
        };
        if principal.worktree_de.is_some() {
            return bad_request("Un worktree se crea desde su proyecto principal.");
        }
        if !roots::folder_is_git(self.git_at(&carpeta)).await {
            return no_git();
        }
        let git = match self.git_at(&carpeta) {
            Ok(git) => git,
            Err(error) => return internal(&error.to_string()),
        };
        let exists = match git.branches().await {
            Ok(ramas) => ramas
                .iter()
                .any(|known| !known.remota && known.nombre == rama),
            Err(error) => return internal(&error.to_string()),
        };
        if nueva {
            if !valid_branch_name(&rama) {
                return bad_request(format!("{rama} no vale como nombre de rama."));
            }
            if exists {
                return bad_request(format!("Ya existe una rama {rama}."));
            }
        } else {
            if !exists {
                return bad_request(format!("No existe una rama {rama}."));
            }
            match git.worktrees().await {
                Ok(worktrees) => {
                    if worktrees
                        .iter()
                        .any(|worktree| worktree.rama.as_deref() == Some(rama.as_str()))
                    {
                        return bad_request("Esa rama ya está abierta en otra carpeta.");
                    }
                }
                Err(error) => return internal(&error.to_string()),
            }
        }
        let prefix = match git.prefix().await {
            Ok(prefix) => prefix,
            Err(error) => return internal(&error.to_string()),
        };
        let folder = free_folder(&carpeta, &folder_slug(&rama));
        if let Some(parent) = folder.parent()
            && let Err(error) = std::fs::create_dir_all(parent)
        {
            return internal(&format!(
                "no se pudo crear la carpeta {}: {error}",
                parent.display()
            ));
        }
        if let Err(error) = git
            .add_worktree_at(&folder, &rama, nueva, base.as_deref())
            .await
        {
            return internal(&error.to_string());
        }
        // Si el proyecto es una subcarpeta del repositorio, se trabaja en esa misma subcarpeta del worktree.
        let inside = folder.join(prefix.replace('/', "\\"));
        let result = self.create_conversation(&inside.to_string_lossy()).await;
        let CommandResult::Conversation { info } = &result else {
            return result;
        };
        let mut hijo = match self.stored_espacio(&info.conversacion.espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        hijo.worktree_de = Some(principal.id.clone());
        hijo.rama = Some(rama.clone());
        hijo.nombre = rama;
        // La carpeta puede ser la de un worktree ya quitado: su espacio vuelve a estar vivo.
        hijo.retirado = false;
        let hijo_id = hijo.id.clone();
        if let error @ CommandResult::Error { .. } = self.store_espacio(hijo) {
            return error;
        }
        if !principal.preparacion.is_empty() {
            let cwd = info.conversacion.raices.first().map_or_else(
                || inside.to_string_lossy().into_owned(),
                |raiz| raiz.ruta.clone(),
            );
            let comandos = format!("{}\r", principal.preparacion.join("; "));
            self.run_setup(hijo_id, cwd, comandos, cols, rows).await;
        }
        result
    }

    /// Abre la terminal «Preparación» y escribe en ella los comandos. Si no se puede abrir, se sigue sin ella.
    async fn run_setup(
        &mut self,
        espacio: EspacioId,
        cwd: String,
        comandos: String,
        cols: u16,
        rows: u16,
    ) {
        let Some((executable, args)) = find_shell(&self.config.shell) else {
            tracing::warn!("no se encontró PowerShell para la preparación del worktree");
            return;
        };
        if !Path::new(&cwd).is_dir() {
            tracing::warn!(cwd, "la carpeta del worktree no existe");
            return;
        }
        let result = self
            .spawn_terminal(OpenRequest {
                espacio,
                titulo: "Preparación".to_owned(),
                kind: TerminalKind::Shell,
                aviso: None,
                accion: None,
                executable,
                args: args.iter().map(Into::into).collect(),
                env: EnvAdditions::new(),
                cwd,
                cols,
                rows,
                orden_sugerida: None,
                sync_state: None,
            })
            .await;
        // Con la terminal ya guardada, su `stdin` existe: se escribe igual que `TerminalInput`.
        match result {
            CommandResult::Terminal { info } => {
                let _ = self.terminal_command(Command::TerminalInput {
                    terminal: info.id,
                    data: comandos,
                });
            }
            other => tracing::warn!(?other, "no se pudo abrir la terminal de preparación"),
        }
    }

    /// Quita la carpeta de un worktree, archiva sus conversaciones y lo deja retirado. La rama no se borra.
    pub(crate) async fn remove_worktree(
        &mut self,
        espacio: &EspacioId,
        forzar: bool,
    ) -> CommandResult {
        let mut hijo = match self.stored_espacio(espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        let (Some(principal_id), Some(carpeta)) =
            (hijo.worktree_de.clone(), hijo.carpeta_identidad.clone())
        else {
            return bad_request("Este proyecto no es un worktree.");
        };
        if hijo.retirado {
            return bad_request("Este worktree ya se quitó.");
        }
        let conversations: Vec<ConversacionId> = self
            .conversations
            .iter()
            .filter(|(_, state)| state.info.conversacion.espacio == *espacio)
            .map(|(id, _)| id.clone())
            .collect();
        let turn_open = conversations.iter().any(|id| {
            self.conversations.get(id).is_some_and(|state| {
                state.info.turn.is_busy() || matches!(state.info.turn, TurnState::WaitingDecision)
            })
        });
        let terminal_open = self.terminals.values().any(|live| {
            live.info.state == TerminalState::Running
                && (live.info.espacio == *espacio
                    || matches!(&live.info.kind, TerminalKind::Tui { conversation, .. } if conversations.contains(conversation)))
        });
        if turn_open || terminal_open {
            return CommandResult::Error {
                code: ErrorCode::TurnInProgress,
                message: "Hay trabajo en marcha en este worktree.".to_owned(),
            };
        }
        let dirty = match self.git_at(&carpeta) {
            Ok(git) => git.is_dirty().await,
            Err(error) => Err(error),
        };
        match dirty {
            Ok(true) if !forzar => {
                return bad_request("Este worktree tiene cambios sin confirmar.");
            }
            Ok(_) => {}
            Err(error) => return internal(&error.to_string()),
        }
        let principal = match self.stored_espacio(&principal_id) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        let Some(carpeta_principal) = principal.carpeta_identidad else {
            return no_git();
        };
        // Git se ejecuta desde el principal: desde el propio worktree se negaría.
        let git = match self.git_at(&carpeta_principal) {
            Ok(git) => git,
            Err(error) => return internal(&error.to_string()),
        };
        // Si el proyecto es una subcarpeta del repositorio, el worktree empieza tantas carpetas más arriba.
        let prefix = match git.prefix().await {
            Ok(prefix) => prefix,
            Err(error) => return internal(&error.to_string()),
        };
        let mut raiz = PathBuf::from(&carpeta);
        for _ in prefix.split('/').filter(|part| !part.is_empty()) {
            raiz.pop();
        }
        if let Err(error) = git.remove_worktree(&raiz, forzar).await {
            return internal(&error.to_string());
        }
        for id in &conversations {
            let is_worker = self
                .conversations
                .get(id)
                .is_some_and(|state| state.info.conversacion.tarea.is_some());
            // Un worker se archiva con su orquestador.
            if is_worker {
                continue;
            }
            if let CommandResult::Error { message, .. } = self.set_archived(id, true) {
                tracing::warn!(conversation = %id.0, message, "no se pudo archivar");
            }
        }
        hijo.retirado = true;
        self.store_espacio(hijo)
    }

    /// Calcula cómo está un worktree respecto a su proyecto principal.
    async fn status_of(&mut self, espacio: &EspacioId) -> Result<Status, Box<CommandResult>> {
        let failed = |error: GitError| Box::new(internal(&error.to_string()));
        let hijo = self.stored_espacio(espacio)?;
        let (Some(principal_id), Some(carpeta)) =
            (hijo.worktree_de.clone(), hijo.carpeta_identidad.clone())
        else {
            return Err(Box::new(bad_request("Este proyecto no es un worktree.")));
        };
        if hijo.retirado {
            return Err(Box::new(bad_request("Este worktree ya se quitó.")));
        }
        let principal = self.stored_espacio(&principal_id)?;
        let Some(carpeta_principal) = principal.carpeta_identidad else {
            return Err(Box::new(no_git()));
        };
        let git = self.git_at(&carpeta).map_err(failed)?;
        let git_principal = self.git_at(&carpeta_principal).map_err(failed)?;
        let rama = git.current_branch().await.map_err(failed)?;
        let destino = git_principal.current_branch().await.map_err(failed)?;
        let sucio = git.is_dirty().await.map_err(failed)?;
        let commits = match &destino {
            Some(destino) => git.commits_ahead(destino).await.map_err(failed)?,
            None => Vec::new(),
        };
        let principal_sucio = git_principal.is_dirty().await.map_err(failed)?;
        let principal_ocupado = self
            .writers
            .iter()
            .any(|(ruta, _)| path_within(&carpeta_principal, ruta));
        let impedimento = impediment(
            rama.as_deref(),
            destino.as_deref(),
            commits.len(),
            principal_sucio,
            principal_ocupado,
        );
        Ok(Status {
            rama,
            destino,
            sucio,
            commits,
            impedimento,
            carpeta_principal,
        })
    }

    /// Cómo está un worktree respecto a su proyecto principal: ramas, cambios, commits de ventaja y si se puede integrar.
    pub(crate) async fn worktree_status(&mut self, espacio: &EspacioId) -> CommandResult {
        match self.status_of(espacio).await {
            Ok(status) => CommandResult::WorktreeState {
                rama: status.rama,
                destino: status.destino,
                sucio: status.sucio,
                commits: status.commits,
                impedimento: status.impedimento.map(str::to_owned),
            },
            Err(result) => *result,
        }
    }

    /// Trae los commits del worktree, en orden, a la rama del proyecto principal. Si hay conflicto, no cambia nada.
    pub(crate) async fn integrate_worktree(&mut self, espacio: &EspacioId) -> CommandResult {
        let status = match self.status_of(espacio).await {
            Ok(status) => status,
            Err(result) => return *result,
        };
        if let Some(impedimento) = status.impedimento {
            return bad_request(impedimento);
        }
        let hashes: Vec<String> = status
            .commits
            .into_iter()
            .map(|commit| commit.hash)
            .collect();
        // En la carpeta del principal: ahí está la rama destino.
        let git = match self.git_at(&status.carpeta_principal) {
            Ok(git) => git,
            Err(error) => return internal(&error.to_string()),
        };
        match git.cherry_pick(&hashes).await {
            Ok(()) => CommandResult::Done,
            Err(error) => internal(&error.to_string()),
        }
    }

    /// Sustituye los comandos de preparación de un proyecto principal.
    pub(crate) fn set_worktree_setup(
        &mut self,
        espacio: &EspacioId,
        comandos: Vec<String>,
    ) -> CommandResult {
        let mut known = match self.stored_espacio(espacio) {
            Ok(known) => known,
            Err(result) => return *result,
        };
        if known.worktree_de.is_some() {
            return bad_request(
                "Un worktree usa los comandos de preparación de su proyecto principal.",
            );
        }
        let comandos = match validate_setup(&comandos) {
            Ok(comandos) => comandos,
            Err(message) => return bad_request(message),
        };
        if known.preparacion == comandos {
            return CommandResult::Done;
        }
        known.preparacion = comandos;
        self.store_espacio(known)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn impediment_without_a_target_branch() {
        assert_eq!(
            impediment(Some("tarea"), None, 2, true, true),
            Some("El proyecto principal no está en ninguna rama.")
        );
    }

    #[test]
    fn impediment_when_the_worktree_is_on_the_same_branch() {
        assert_eq!(
            impediment(Some("main"), Some("main"), 2, true, true),
            Some("El worktree está en la misma rama que el proyecto.")
        );
    }

    #[test]
    fn impediment_without_commits() {
        assert_eq!(
            impediment(Some("tarea"), Some("main"), 0, true, true),
            Some("No hay commits que integrar.")
        );
        // Un worktree en un commit suelto no está en la rama del proyecto: cuenta lo siguiente.
        assert_eq!(
            impediment(None, Some("main"), 0, false, false),
            Some("No hay commits que integrar.")
        );
    }

    #[test]
    fn impediment_when_the_main_checkout_is_dirty() {
        assert_eq!(
            impediment(Some("tarea"), Some("main"), 1, true, true),
            Some("El proyecto principal tiene cambios sin confirmar.")
        );
    }

    #[test]
    fn impediment_when_a_conversation_writes_in_the_main_checkout() {
        assert_eq!(
            impediment(Some("tarea"), Some("main"), 1, false, true),
            Some("Una conversación está trabajando en el proyecto principal.")
        );
    }

    #[test]
    fn no_impediment_when_everything_is_ready() {
        assert_eq!(
            impediment(Some("tarea"), Some("main"), 3, false, false),
            None
        );
    }

    #[test]
    fn folder_slug_lowercases_and_replaces_what_is_not_allowed() {
        assert_eq!(folder_slug("fix/Login Timeout"), "fix-login-timeout");
        assert_eq!(folder_slug("Tarea/uno"), "tarea-uno");
        assert_eq!(folder_slug("v1.2_rc"), "v1.2_rc");
        assert_eq!(folder_slug("año//nuevo"), "a-o-nuevo");
        assert_eq!(folder_slug("-x-"), "x");
    }

    #[test]
    fn folder_slug_is_worktree_when_nothing_is_left() {
        assert_eq!(folder_slug("---"), "worktree");
        assert_eq!(folder_slug(""), "worktree");
        assert_eq!(folder_slug("ñ/ñ"), "worktree");
    }

    #[test]
    fn folder_slug_is_cut_to_sixty_characters() {
        assert_eq!(folder_slug(&"a".repeat(100)), "a".repeat(60));
        // Si el corte deja un guion al final, se quita.
        let long = format!("{}/{}", "a".repeat(59), "b".repeat(40));
        assert_eq!(folder_slug(&long), "a".repeat(59));
    }

    #[test]
    fn setup_commands_are_trimmed_and_validated() {
        assert_eq!(
            validate_setup(&["  npm ci ".to_owned(), "cargo build".to_owned()]),
            Ok(vec!["npm ci".to_owned(), "cargo build".to_owned()])
        );
        assert_eq!(validate_setup(&[]), Ok(Vec::new()));
        assert!(validate_setup(&["   ".to_owned()]).is_err());
        assert!(validate_setup(&["npm ci\nnpm test".to_owned()]).is_err());
        assert!(validate_setup(&["npm ci\r\nnpm test".to_owned()]).is_err());
        // Lo que se recorta no cuenta como salto de línea.
        assert_eq!(
            validate_setup(&["npm ci\r\n".to_owned()]),
            Ok(vec!["npm ci".to_owned()])
        );
        assert!(validate_setup(&["x".repeat(MAX_SETUP_CHARS + 1)]).is_err());
        assert!(validate_setup(&["x".repeat(MAX_SETUP_CHARS)]).is_ok());
        let many = vec!["echo".to_owned(); MAX_SETUP_COMMANDS + 1];
        assert!(validate_setup(&many).is_err());
        assert!(validate_setup(&many[..MAX_SETUP_COMMANDS]).is_ok());
    }
}
