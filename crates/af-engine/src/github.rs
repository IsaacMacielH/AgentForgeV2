//! Integración con GitHub mediante la CLI oficial `gh`.
//!
//! Atiende las órdenes de listar issues o pull requests y leer su detalle
//! ejecutando `gh` fuera del actor y con un límite de concurrencia.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use af_core::ipc::{CommandResult, ErrorCode};
use af_core::model::{DetalleGitHub, EspacioId, ItemGitHub, RepositorioGitHub};
use af_workspace::github::{Gh, GhError};
use tokio::sync::oneshot;

use crate::{Actor, Message};

const MAX_CONCURRENT: usize = 2;

/// El trabajo de GitHub solicitado.
#[derive(Debug)]
pub(crate) enum GithubJob {
    /// Lista issues (`pulls: false`) o pull requests (`pulls: true`).
    List {
        /// Si lista pull requests en lugar de issues.
        pulls: bool,
    },
    /// Lee un issue o pull request con su cuerpo.
    Read {
        /// Si lee una pull request en lugar de un issue.
        pulls: bool,
        /// El número del issue o pull request.
        numero: u64,
    },
}

/// Los datos devueltos por la CLI `gh`.
#[derive(Debug)]
pub(crate) enum GithubPayload {
    /// La lista de issues o pull requests.
    List {
        /// El repositorio asociado, si se pudo leer.
        repositorio: Option<RepositorioGitHub>,
        /// Los elementos devueltos.
        items: Vec<ItemGitHub>,
    },
    /// El detalle completo de un issue o pull request.
    Detail(DetalleGitHub),
}

/// Una petición pendiente de ejecutarse cuando se libere el límite de concurrencia.
struct PendingJob {
    carpeta: PathBuf,
    job: GithubJob,
    reply: oneshot::Sender<CommandResult>,
}

/// Gestor de trabajos concurrentes con la CLI `gh`.
#[derive(Default)]
pub(crate) struct Jobs {
    running: usize,
    pending: VecDeque<PendingJob>,
}

/// Traduce los errores de `gh` a los códigos y textos que espera la interfaz.
pub(crate) fn map_gh_error(err: GhError) -> (ErrorCode, String) {
    match err {
        GhError::NotFound => (
            ErrorCode::ProviderMissing,
            "No se encontró la CLI de GitHub (gh). Instálala y vuelve a intentarlo.".to_owned(),
        ),
        GhError::NotLoggedIn => (
            ErrorCode::ProviderMissing,
            "GitHub no tiene sesión: ejecuta gh auth login en una terminal. El login lo haces tú."
                .to_owned(),
        ),
        GhError::Failed(m) => {
            if m.to_lowercase().contains("no está en un repositorio") {
                (ErrorCode::BadRequest, m)
            } else {
                (ErrorCode::Internal, m)
            }
        }
        GhError::Timeout => (ErrorCode::Internal, "GitHub tardó demasiado.".to_owned()),
        GhError::Parse(m) => (
            ErrorCode::Internal,
            format!("No se pudo leer la respuesta de gh: {m}"),
        ),
        GhError::Io(m) => (ErrorCode::Internal, m.to_string()),
    }
}

/// Ejecuta una operación de GitHub fuera del actor.
async fn run_github_job(
    carpeta: PathBuf,
    job: &GithubJob,
) -> Result<GithubPayload, (ErrorCode, String)> {
    let gh = match Gh::new(&carpeta) {
        Ok(gh) => gh,
        Err(err) => return Err(map_gh_error(err)),
    };

    match gh.logged_in().await {
        Ok(true) => {}
        Ok(false) => return Err(map_gh_error(GhError::NotLoggedIn)),
        Err(err) => return Err(map_gh_error(err)),
    }

    match job {
        GithubJob::Read { pulls, numero } => {
            if *pulls {
                let detalle = gh.pull(*numero).await.map_err(map_gh_error)?;
                Ok(GithubPayload::Detail(detalle))
            } else {
                let detalle = gh.issue(*numero).await.map_err(map_gh_error)?;
                Ok(GithubPayload::Detail(detalle))
            }
        }
        GithubJob::List { pulls } => {
            let repo_result = gh.repository().await;
            if let Err(GhError::Failed(msg)) = &repo_result {
                let not_in_repo = msg.to_lowercase().contains("no está en un repositorio");
                if not_in_repo {
                    return Err((ErrorCode::BadRequest, msg.clone()));
                }
            }
            let list_result = if *pulls {
                gh.pulls().await
            } else {
                gh.issues().await
            };
            match (repo_result, list_result) {
                (Ok(repo), Ok(items)) => Ok(GithubPayload::List {
                    repositorio: Some(repo),
                    items,
                }),
                (Err(_repo_err), Ok(items)) => Ok(GithubPayload::List {
                    repositorio: None,
                    items,
                }),
                (Ok(_repo), Err(list_err)) => Err(map_gh_error(list_err)),
                (Err(repo_err), Err(_list_err)) => Err(map_gh_error(repo_err)),
            }
        }
    }
}

impl Actor {
    /// Resuelve la carpeta del espacio y lanza la lectura fuera del actor.
    pub(crate) fn github_request(
        &mut self,
        espacio: &EspacioId,
        pulls: bool,
        numero: Option<u64>,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let espacios = match self.storage.espacios() {
            Ok(list) => list,
            Err(err) => {
                let _ = reply.send(CommandResult::Error {
                    code: ErrorCode::Internal,
                    message: err.to_string(),
                });
                return;
            }
        };
        let Some(espacio_obj) = espacios.into_iter().find(|e| e.id == *espacio) else {
            let _ = reply.send(CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "ese espacio no existe".to_owned(),
            });
            return;
        };
        let carpeta = match espacio_obj.carpeta_identidad {
            Some(ref c) if Path::new(c).is_dir() => PathBuf::from(c),
            _ => {
                let _ = reply.send(CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: "Este proyecto no tiene carpeta.".to_owned(),
                });
                return;
            }
        };
        let job = match numero {
            Some(numero) => GithubJob::Read { pulls, numero },
            None => GithubJob::List { pulls },
        };
        self.dispatch_github_job(carpeta, job, reply);
    }

    fn dispatch_github_job(
        &mut self,
        carpeta: PathBuf,
        job: GithubJob,
        reply: oneshot::Sender<CommandResult>,
    ) {
        if self.github_jobs.running < MAX_CONCURRENT {
            self.github_jobs.running += 1;
            let messages = self.messages.clone();
            tokio::spawn(async move {
                let result = run_github_job(carpeta, &job).await;
                let _ = messages
                    .send(Message::GithubDone { job, result, reply })
                    .await;
            });
        } else {
            self.github_jobs.pending.push_back(PendingJob {
                carpeta,
                job,
                reply,
            });
        }
    }

    /// Vuelve la lectura.
    pub(crate) fn on_github_done(
        &mut self,
        _job: GithubJob,
        result: Result<GithubPayload, (ErrorCode, String)>,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let answer = match result {
            Ok(GithubPayload::List { repositorio, items }) => {
                CommandResult::GithubList { repositorio, items }
            }
            Ok(GithubPayload::Detail(detalle)) => CommandResult::GithubDetail { detalle },
            Err((code, message)) => CommandResult::Error { code, message },
        };
        let _ = reply.send(answer);

        self.github_jobs.running = self.github_jobs.running.saturating_sub(1);
        if let Some(next) = self.github_jobs.pending.pop_front() {
            self.dispatch_github_job(next.carpeta, next.job, next.reply);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Engine, EngineConfig};
    use af_core::ipc::Command;
    use std::time::Duration;

    #[test]
    fn map_gh_error_cases() {
        let (code, msg) = map_gh_error(GhError::NotFound);
        assert_eq!(code, ErrorCode::ProviderMissing);
        assert!(msg.contains("No se encontró la CLI de GitHub"));

        let (code, msg) = map_gh_error(GhError::NotLoggedIn);
        assert_eq!(code, ErrorCode::ProviderMissing);
        assert!(msg.contains("gh auth login"));

        let (code, msg) = map_gh_error(GhError::Failed(
            "Esta carpeta no está en un repositorio de GitHub.".into(),
        ));
        assert_eq!(code, ErrorCode::BadRequest);
        assert!(msg.contains("no está en un repositorio"));

        let (code, msg) = map_gh_error(GhError::Failed("falló algo raro".into()));
        assert_eq!(code, ErrorCode::Internal);
        assert_eq!(msg, "falló algo raro");

        let (code, msg) = map_gh_error(GhError::Timeout);
        assert_eq!(code, ErrorCode::Internal);
        assert_eq!(msg, "GitHub tardó demasiado.");

        let (code, msg) = map_gh_error(GhError::Parse("bad json".into()));
        assert_eq!(code, ErrorCode::Internal);
        assert!(msg.contains("bad json"));

        let (code, msg) = map_gh_error(GhError::Io(std::io::Error::new(
            std::io::ErrorKind::BrokenPipe,
            "pipe broken",
        )));
        assert_eq!(code, ErrorCode::Internal);
        assert!(msg.contains("pipe broken"));
    }

    #[tokio::test]
    async fn github_request_to_unknown_space_gives_not_found() {
        let dir = std::env::temp_dir().join(format!("af-gh-unit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let engine = Engine::start(EngineConfig {
            database: dir.join("af.db"),
            data_dir: dir.clone(),
            fake_agent: dir.join("no-existe.exe"),
            work_dir: dir.clone(),
            claude_model: None,
            claude_max_budget_usd: None,
            bridge: None,
            providers_dir: None,
            discover: false,
            shell: None,
            notices: None,
            schedule_tick: Duration::from_secs(30),
            anthill_tick: crate::MONITOR_EVERY,
            local_offset_min: || 0,
            secretos: crate::Secretos::solo_pruebas(),
        })
        .unwrap();

        let res = engine
            .call(Command::ListGithub {
                espacio: EspacioId("no-existe".into()),
                pulls: false,
            })
            .await;
        match res {
            CommandResult::Error { code, .. } => assert_eq!(code, ErrorCode::NotFound),
            other => panic!("Esperaba Error(NotFound), obtuve {other:?}"),
        }

        let res = engine
            .call(Command::ReadGithub {
                espacio: EspacioId("no-existe".into()),
                pulls: true,
                numero: 1,
            })
            .await;
        match res {
            CommandResult::Error { code, .. } => assert_eq!(code, ErrorCode::NotFound),
            other => panic!("Esperaba Error(NotFound), obtuve {other:?}"),
        }
    }
}
