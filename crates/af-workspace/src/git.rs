//! Git con la neutralización de V1: la configuración de un repositorio no ejecuta nada aquí.
//!
//! Cada orden lleva el prefijo y un plazo, con su árbol de procesos contenido. Nunca toca
//! `safe.directory`: si Git desconfía del dueño de la carpeta, se devuelve el comando exacto.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;

use af_process::{EnvSpec, TargetOs};
use process_wrap::tokio::{CommandWrap, KillOnDrop};
use thiserror::Error;
use tokio::io::AsyncReadExt;

const TIMEOUT: Duration = Duration::from_secs(120);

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
        command
    }

    /// La carpeta en la que corre Git.
    pub(crate) fn cwd(&self) -> &Path {
        &self.cwd
    }

    async fn execute(
        &self,
        args: &[&str],
        index: Option<&Path>,
        configs: &[String],
    ) -> Result<Output> {
        self.execute_with_input(args, index, configs, None).await
    }

    async fn execute_with_input(
        &self,
        args: &[&str],
        index: Option<&Path>,
        configs: &[String],
        input: Option<&[u8]>,
    ) -> Result<Output> {
        let mut command = self.command();
        for config in configs {
            command.arg("-c").arg(config);
        }
        command
            .args(args)
            .stdin(if input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(index) = index {
            command.env("GIT_INDEX_FILE", index);
        }
        let mut wrap = CommandWrap::from(command);
        // Sin ventana: desde el núcleo, sin consola, cada git abría una (H9.5-05).
        #[cfg(windows)]
        af_process::windowless_job(&mut wrap);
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
        let mut stdin = if input.is_some() {
            child.stdin().take()
        } else {
            None
        };
        let operation = async {
            let mut out = Vec::new();
            let mut err = Vec::new();
            let feed = async {
                if let (Some(stdin), Some(input)) = (stdin.as_mut(), input) {
                    use tokio::io::AsyncWriteExt;
                    // Si Git sale antes de leerlo todo, el motivo está en su salida de error.
                    let _ = stdin.write_all(input).await;
                    let _ = stdin.shutdown().await;
                }
                drop(stdin.take());
                Ok::<_, std::io::Error>(())
            };
            let (status, _, _, ()) = tokio::try_join!(
                child.inner_mut().wait(),
                stdout.read_to_end(&mut out),
                stderr.read_to_end(&mut err),
                feed,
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

    /// Como [`Self::run`], con `input` por la entrada estándar.
    pub(crate) async fn run_with_stdin(&self, args: &[&str], input: &[u8]) -> Result<Vec<u8>> {
        let configs = self.filter_configs().await?;
        let output = self
            .execute_with_input(args, None, &configs, Some(input))
            .await?;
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

    /// Clona `url` en esta carpeta, que debe existir y estar vacía. Historia superficial, sin etiquetas
    /// y sin ramas remotas de más.
    ///
    /// # Errors
    ///
    /// Si `url` es inválida, Git falla o se agota el plazo.
    pub async fn clone_shallow(&self, url: &str) -> Result<()> {
        if url.is_empty()
            || url.len() > 500
            || url.contains(char::is_whitespace)
            || url.starts_with('-')
        {
            return Err(GitError::Failed(
                "dirección de repositorio no válida".into(),
            ));
        }

        let output = self
            .execute(
                &[
                    "clone",
                    "-q",
                    "--depth",
                    "1",
                    "--no-tags",
                    "--single-branch",
                    "--",
                    url,
                    ".",
                ],
                None,
                &[],
            )
            .await?;

        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            let msg = if stderr.chars().count() > 2000 {
                stderr.chars().take(2000).collect()
            } else if stderr.is_empty() {
                "git clone falló".into()
            } else {
                stderr
            };
            Err(GitError::Failed(msg))
        }
    }

    /// Trae la rama actual de su remoto sin fusionar: `pull --ff-only`.
    ///
    /// # Errors
    ///
    /// Si Git falla (por ejemplo por divergencia o falta de remoto).
    pub async fn pull_ff_only(&self) -> Result<()> {
        self.run(&["pull", "--ff-only", "--no-rebase"], None)
            .await
            .map(|_| ())
    }

    /// Publica la rama actual en `origin`, creándola si hace falta. Nunca fuerza.
    ///
    /// # Errors
    ///
    /// Si el nombre de la rama no es válido o Git falla.
    pub async fn push_current(&self, branch: &str) -> Result<()> {
        if !crate::branches::valid_branch_name(branch) {
            return Err(GitError::Failed("nombre de rama no válido".into()));
        }
        self.run(
            &["push", "--porcelain", "--set-upstream", "origin", branch],
            None,
        )
        .await
        .map(|_| ())
    }

    /// Trae las referencias de `origin` sin tocar el árbol.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn fetch_origin(&self) -> Result<()> {
        self.run(&["fetch", "--prune", "origin"], None)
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

    #[tokio::test]
    async fn clone_shallow_clones_local_repo_and_keeps_only_latest_commit() {
        let origin = tempfile::tempdir().unwrap();
        let origin_path = origin.path();
        let datos = tempfile::tempdir().unwrap();
        let git_origin = Git::new(origin_path, datos.path()).unwrap();
        git_origin.init().await.unwrap();

        std::process::Command::new("git")
            .current_dir(origin_path)
            .args(["config", "user.name", "Tester"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(origin_path)
            .args(["config", "user.email", "tester@example.com"])
            .status()
            .unwrap();

        std::fs::write(origin_path.join("file1.txt"), "hello").unwrap();
        std::process::Command::new("git")
            .current_dir(origin_path)
            .args(["add", "file1.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(origin_path)
            .args(["commit", "-m", "first"])
            .status()
            .unwrap();

        std::fs::write(origin_path.join("file2.txt"), "world").unwrap();
        std::process::Command::new("git")
            .current_dir(origin_path)
            .args(["add", "file2.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(origin_path)
            .args(["commit", "-m", "second"])
            .status()
            .unwrap();

        let target = tempfile::tempdir().unwrap();
        let target_path = target.path();
        let git_target = Git::new(target_path, datos.path()).unwrap();

        let origin_raw = origin_path.to_string_lossy().replace('\\', "/");
        let origin_url = format!("file:///{origin_raw}");
        git_target.clone_shallow(&origin_url).await.unwrap();

        assert!(target_path.join("file1.txt").exists());
        assert!(target_path.join("file2.txt").exists());

        let log_out = std::process::Command::new("git")
            .current_dir(target_path)
            .args(["rev-list", "--count", "HEAD"])
            .output()
            .unwrap();
        let count = String::from_utf8_lossy(&log_out.stdout).trim().to_owned();
        assert_eq!(count, "1");
    }

    #[tokio::test]
    async fn clone_shallow_rejects_empty_whitespace_or_bad_url() {
        let target = tempfile::tempdir().unwrap();
        let datos = tempfile::tempdir().unwrap();
        let git = Git::new(target.path(), datos.path()).unwrap();

        assert!(matches!(
            git.clone_shallow("").await,
            Err(GitError::Failed(_))
        ));
        assert!(matches!(
            git.clone_shallow("   ").await,
            Err(GitError::Failed(_))
        ));
        assert!(matches!(
            git.clone_shallow("https://example.com/repo with space")
                .await,
            Err(GitError::Failed(_))
        ));
        assert!(matches!(
            git.clone_shallow("-dash-start").await,
            Err(GitError::Failed(_))
        ));
        let long_url = format!("https://example.com/{}", "a".repeat(501));
        assert!(matches!(
            git.clone_shallow(&long_url).await,
            Err(GitError::Failed(_))
        ));
    }

    #[tokio::test]
    async fn clone_shallow_fails_if_destination_not_empty() {
        let origin = tempfile::tempdir().unwrap();
        let datos = tempfile::tempdir().unwrap();
        let git_origin = Git::new(origin.path(), datos.path()).unwrap();
        git_origin.init().await.unwrap();

        std::process::Command::new("git")
            .current_dir(origin.path())
            .args(["config", "user.name", "Tester"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(origin.path())
            .args(["config", "user.email", "tester@example.com"])
            .status()
            .unwrap();
        std::fs::write(origin.path().join("a.txt"), "a").unwrap();
        std::process::Command::new("git")
            .current_dir(origin.path())
            .args(["add", "a.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(origin.path())
            .args(["commit", "-m", "init"])
            .status()
            .unwrap();

        let target = tempfile::tempdir().unwrap();
        std::fs::write(target.path().join("existing.txt"), "exists").unwrap();
        let git_target = Git::new(target.path(), datos.path()).unwrap();

        let origin_url = origin.path().to_string_lossy().replace('\\', "/");
        let res = git_target.clone_shallow(&origin_url).await;
        assert!(matches!(res, Err(GitError::Failed(_))));
    }

    #[tokio::test]
    async fn clone_shallow_rejects_ext_transport_without_executing_anything() {
        let target = tempfile::tempdir().unwrap();
        let datos = tempfile::tempdir().unwrap();
        let git = Git::new(target.path(), datos.path()).unwrap();

        let marker_file = target.path().join("marker.txt");
        assert!(!marker_file.exists());

        let res = git.clone_shallow("ext::fake-transport-command").await;
        assert!(matches!(res, Err(GitError::Failed(_))));
        assert!(!marker_file.exists());
    }

    #[tokio::test]
    async fn push_creates_branch_in_bare_remote_and_pull_up_to_date_changes_nothing() {
        let bare = tempfile::tempdir().unwrap();
        std::process::Command::new("git")
            .current_dir(bare.path())
            .args(["init", "--bare", "-b", "main"])
            .status()
            .unwrap();

        let local = tempfile::tempdir().unwrap();
        let datos = tempfile::tempdir().unwrap();
        let git = Git::new(local.path(), datos.path()).unwrap();
        git.init().await.unwrap();

        std::process::Command::new("git")
            .current_dir(local.path())
            .args(["config", "user.name", "Tester"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local.path())
            .args(["config", "user.email", "tester@example.com"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local.path())
            .args(["checkout", "-B", "main"])
            .status()
            .unwrap();

        let bare_url = bare.path().to_string_lossy().replace('\\', "/");
        std::process::Command::new("git")
            .current_dir(local.path())
            .args(["remote", "add", "origin", &bare_url])
            .status()
            .unwrap();

        std::fs::write(local.path().join("a.txt"), "a").unwrap();
        std::process::Command::new("git")
            .current_dir(local.path())
            .args(["add", "a.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local.path())
            .args(["commit", "-m", "commit 1"])
            .status()
            .unwrap();

        // Push crea la rama en el remoto bare
        git.push_current("main").await.unwrap();

        // Comprueba que existe en el remoto
        let out = std::process::Command::new("git")
            .current_dir(bare.path())
            .args(["branch", "--list", "main"])
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&out.stdout).contains("main"),
            "la rama no se creó en el remoto"
        );

        // Fetch origin
        git.fetch_origin().await.unwrap();

        // Pull al día no cambia nada
        git.pull_ff_only().await.unwrap();
    }

    #[tokio::test]
    async fn divergent_pull_returns_error_and_does_not_create_commit() {
        let bare = tempfile::tempdir().unwrap();
        std::process::Command::new("git")
            .current_dir(bare.path())
            .args(["init", "--bare", "-b", "main"])
            .status()
            .unwrap();
        let bare_url = bare.path().to_string_lossy().replace('\\', "/");

        let local1 = tempfile::tempdir().unwrap();
        let datos1 = tempfile::tempdir().unwrap();
        let git1 = Git::new(local1.path(), datos1.path()).unwrap();
        git1.init().await.unwrap();

        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["config", "user.name", "Tester"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["config", "user.email", "tester@example.com"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["checkout", "-B", "main"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["remote", "add", "origin", &bare_url])
            .status()
            .unwrap();

        std::fs::write(local1.path().join("base.txt"), "base").unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["add", "base.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["commit", "-m", "base"])
            .status()
            .unwrap();
        git1.push_current("main").await.unwrap();

        // Clonamos en local2
        let local2 = tempfile::tempdir().unwrap();
        let datos2 = tempfile::tempdir().unwrap();
        let git2 = Git::new(local2.path(), datos2.path()).unwrap();
        git2.clone_shallow(&bare_url).await.unwrap();
        std::process::Command::new("git")
            .current_dir(local2.path())
            .args(["config", "user.name", "Tester"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local2.path())
            .args(["config", "user.email", "tester@example.com"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local2.path())
            .args(["remote", "set-url", "origin", &bare_url])
            .status()
            .unwrap();

        // local2 crea un commit y lo publica
        std::fs::write(local2.path().join("c2.txt"), "c2").unwrap();
        std::process::Command::new("git")
            .current_dir(local2.path())
            .args(["add", "c2.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local2.path())
            .args(["commit", "-m", "commit en local2"])
            .status()
            .unwrap();
        git2.push_current("main").await.unwrap();

        // local1 crea un commit divergente (no lo publica)
        std::fs::write(local1.path().join("c1.txt"), "c1").unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["add", "c1.txt"])
            .status()
            .unwrap();
        std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["commit", "-m", "commit en local1"])
            .status()
            .unwrap();

        let head_before = std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();

        // pull_ff_only debe fallar por no ser fast-forward
        let res = git1.pull_ff_only().await;
        assert!(matches!(res, Err(GitError::Failed(_))));

        let head_after = std::process::Command::new("git")
            .current_dir(local1.path())
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();

        assert_eq!(
            head_before.stdout, head_after.stdout,
            "no se debe crear ningún commit de fusión"
        );
    }

    #[tokio::test]
    async fn push_current_rejects_invalid_branch_name() {
        let local = tempfile::tempdir().unwrap();
        let datos = tempfile::tempdir().unwrap();
        let git = Git::new(local.path(), datos.path()).unwrap();
        let res = git.push_current("-bad-name").await;
        assert!(matches!(res, Err(GitError::Failed(_))));
    }
}
