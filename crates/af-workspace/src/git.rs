//! Git con la neutralización de V1: la configuración de un repositorio no ejecuta nada aquí.
//!
//! Cada orden lleva el prefijo y un plazo, con su árbol de procesos contenido. Nunca toca
//! `safe.directory`: si Git desconfía del dueño de la carpeta, se devuelve el comando exacto.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;

use af_process::{EnvSpec, TargetOs};
#[cfg(windows)]
use process_wrap::tokio::JobObject;
use process_wrap::tokio::{CommandWrap, KillOnDrop};
use thiserror::Error;
use tokio::io::AsyncReadExt;

const TIMEOUT: Duration = Duration::from_secs(120);
/// Sin ventana de consola.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Por qué falló una operación de Git.
#[derive(Debug, Error)]
pub enum GitError {
    /// No se encontró Git.
    #[error("no se encontró git en el PATH")]
    NotFound,
    /// Fallo de disco o de proceso.
    #[error("no se pudo ejecutar git: {0}")]
    Io(#[from] std::io::Error),
    /// Git terminó con error.
    #[error("git falló: {0}")]
    Failed(String),
    /// Se agotó el plazo.
    #[error("git tardó demasiado")]
    Timeout,
    /// Git desconfía del dueño de la carpeta. Lo decide el usuario.
    #[error("Git desconfía del dueño de esta carpeta. Si te fías, ejecuta: {solution}")]
    UnsafeOwnership {
        /// El comando que propone Git.
        solution: String,
    },
    /// Git devolvió algo inesperado.
    #[error("respuesta inesperada de git: {0}")]
    Parse(String),
}

/// Resultado de una operación de Git.
pub type Result<T> = std::result::Result<T, GitError>;

/// `git.exe` en el `PATH`.
fn locate() -> Result<PathBuf> {
    let path = std::env::var_os("PATH").ok_or(GitError::NotFound)?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(if cfg!(windows) { "git.exe" } else { "git" }))
        .find(|candidate| candidate.is_file())
        .ok_or(GitError::NotFound)
}

/// Git en una carpeta.
#[derive(Debug, Clone)]
pub struct Git {
    cwd: PathBuf,
    hooks: PathBuf,
    executable: PathBuf,
    /// El plazo de cada orden.
    pub timeout: Duration,
}

impl Git {
    /// Prepara Git para una carpeta. `data_dir` es privada de la app: guarda una carpeta de hooks vacía.
    ///
    /// # Errors
    ///
    /// Si no hay Git, o la carpeta de hooks no se puede crear o no está vacía.
    pub fn new(cwd: &Path, data_dir: &Path) -> Result<Self> {
        let hooks = data_dir.join("hooks-vacios");
        std::fs::create_dir_all(&hooks)?;
        if std::fs::read_dir(&hooks)?.next().is_some() {
            return Err(GitError::Parse("la carpeta de hooks no está vacía".into()));
        }
        Ok(Self {
            cwd: cwd.to_owned(),
            hooks,
            executable: locate()?,
            timeout: TIMEOUT,
        })
    }

    fn command(&self) -> tokio::process::Command {
        let mut command = tokio::process::Command::new(&self.executable);
        command.current_dir(&self.cwd).arg("--no-pager").env_clear();
        command.envs(EnvSpec::allowlist(TargetOs::current()).build().iter());
        command
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("LC_ALL", "C");
        command.arg("-c").arg(format!(
            "core.hooksPath={}",
            self.hooks.to_string_lossy().replace('\\', "/")
        ));
        for config in [
            "core.fsmonitor=false",
            "core.safecrlf=false",
            "commit.gpgsign=false",
            "core.splitIndex=false",
            "core.longpaths=true",
        ] {
            command.arg("-c").arg(config);
        }
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW);
        command
    }

    async fn execute(
        &self,
        args: &[&str],
        index: Option<&Path>,
        configs: &[String],
    ) -> Result<Output> {
        let mut command = self.command();
        for config in configs {
            command.arg("-c").arg(config);
        }
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(index) = index {
            command.env("GIT_INDEX_FILE", index);
        }
        let mut wrap = CommandWrap::from(command);
        #[cfg(windows)]
        wrap.wrap(JobObject);
        wrap.wrap(KillOnDrop);
        let mut child = wrap.spawn()?;
        let mut stdout = child
            .stdout()
            .take()
            .ok_or_else(|| GitError::Parse("sin stdout".into()))?;
        let mut stderr = child
            .stderr()
            .take()
            .ok_or_else(|| GitError::Parse("sin stderr".into()))?;
        let operation = async {
            let mut out = Vec::new();
            let mut err = Vec::new();
            let (status, _, _) = tokio::try_join!(
                child.inner_mut().wait(),
                stdout.read_to_end(&mut out),
                stderr.read_to_end(&mut err),
            )?;
            Ok::<_, std::io::Error>(Output {
                status,
                stdout: out,
                stderr: err,
            })
        };
        let result = tokio::time::timeout(self.timeout, operation).await;
        match result {
            Ok(output) => Ok(check_ownership(output?)?),
            Err(_) => Err(GitError::Timeout),
        }
    }

    /// Vacía los filtros que defina la configuración: `clean`, `smudge` y `process`.
    async fn filter_configs(&self) -> Result<Vec<String>> {
        let found = self
            .execute(
                &[
                    "config",
                    "--null",
                    "--get-regexp",
                    r"^filter\..*\.(clean|smudge|process)$",
                ],
                None,
                &[],
            )
            .await?;
        // Fuera de un repositorio, o sin coincidencias, no hay filtros que vaciar.
        let mut names = BTreeSet::new();
        for record in found.stdout.split(|byte| *byte == 0) {
            let key = record.split(|byte| *byte == b'\n').next().unwrap_or(&[]);
            let key = String::from_utf8_lossy(key);
            if let Some((name, _)) = key
                .strip_prefix("filter.")
                .and_then(|rest| rest.rsplit_once('.'))
            {
                names.insert(name.to_owned());
            }
        }
        Ok(names
            .iter()
            .flat_map(|name| {
                ["clean=", "smudge=", "process=", "required=false"]
                    .map(|setting| format!("filter.{name}.{setting}"))
            })
            .collect())
    }

    /// Ejecuta una orden sin mirar si salió bien.
    pub(crate) async fn raw(&self, args: &[&str], index: Option<&Path>) -> Result<Output> {
        let configs = self.filter_configs().await?;
        self.execute(args, index, &configs).await
    }

    /// Ejecuta una orden y devuelve su salida, o su error.
    pub(crate) async fn run(&self, args: &[&str], index: Option<&Path>) -> Result<Vec<u8>> {
        let output = self.raw(args, index).await?;
        if output.status.success() {
            Ok(output.stdout)
        } else {
            Err(GitError::Failed(
                String::from_utf8_lossy(&output.stderr).trim().to_owned(),
            ))
        }
    }

    /// Si la carpeta está dentro de un repositorio.
    ///
    /// # Errors
    ///
    /// Si Git no se puede ejecutar o desconfía del dueño de la carpeta.
    pub async fn is_repository(&self) -> Result<bool> {
        let output = self
            .execute(&["rev-parse", "--is-inside-work-tree"], None, &[])
            .await?;
        Ok(output.status.success() && output.stdout.starts_with(b"true"))
    }

    /// La ruta de esta carpeta dentro de su repositorio, con `/` final. Vacía en la raíz.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn prefix(&self) -> Result<String> {
        let output = self.run(&["rev-parse", "--show-prefix"], None).await?;
        Ok(String::from_utf8_lossy(&output).trim().to_owned())
    }

    /// `git init` en la carpeta.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn init(&self) -> Result<()> {
        self.run(&["init", "-q"], None).await.map(|_| ())
    }

    /// Crea un worktree y su rama desde `HEAD`.
    ///
    /// # Errors
    ///
    /// Si Git falla, por ejemplo porque el repositorio aún no tiene commits.
    pub async fn add_worktree(&self, path: &Path, branch: &str) -> Result<()> {
        let path = path.to_string_lossy();
        self.run(
            &["worktree", "add", "-q", "-b", branch, "--", &path, "HEAD"],
            None,
        )
        .await
        .map(|_| ())
    }
}

fn check_ownership(output: Output) -> Result<Output> {
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.contains("dubious ownership") {
        return Ok(output);
    }
    let solution = stderr
        .lines()
        .map(str::trim)
        .find(|line| line.starts_with("git config --global --add safe.directory "))
        .unwrap_or("git config --global --add safe.directory <carpeta>")
        .to_owned();
    Err(GitError::UnsafeOwnership { solution })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dubious_ownership_gives_the_exact_command_and_changes_nothing() {
        let mut output = std::process::Command::new("git")
            .arg("--version")
            .output()
            .unwrap();
        output.stderr = b"fatal: detected dubious ownership in repository at 'D:/repo'\nTo add an exception, call:\n\n\tgit config --global --add safe.directory 'D:/repo'\n".to_vec();
        match check_ownership(output) {
            Err(GitError::UnsafeOwnership { solution }) => {
                assert_eq!(
                    solution,
                    "git config --global --add safe.directory 'D:/repo'"
                );
            }
            other => panic!("{other:?}"),
        }
    }

    #[tokio::test]
    async fn a_timeout_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let mut git = Git::new(dir.path(), &dir.path().join("datos")).unwrap();
        git.timeout = Duration::ZERO;
        assert!(matches!(git.is_repository().await, Err(GitError::Timeout)));
    }

    #[tokio::test]
    async fn a_folder_without_git_is_not_a_repository_until_init() {
        let dir = tempfile::tempdir().unwrap();
        let datos = tempfile::tempdir().unwrap();
        let git = Git::new(dir.path(), datos.path()).unwrap();
        assert!(!git.is_repository().await.unwrap());
        git.init().await.unwrap();
        assert!(git.is_repository().await.unwrap());
    }
}
