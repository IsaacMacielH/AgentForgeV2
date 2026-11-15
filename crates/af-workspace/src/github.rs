//! Lectura de GitHub mediante la CLI oficial `gh`.
//!
//! Localiza `gh`, comprueba sesión y obtiene repositorio, issues y pull requests
//! en formato JSON sin guardar credenciales ni requerir acceso directo de red.

use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;

use af_core::model::{DetalleGitHub, ItemGitHub, RepositorioGitHub};
use af_process::{EnvAdditions, EnvSpec, TargetOs};
use process_wrap::tokio::{CommandWrap, KillOnDrop};
use thiserror::Error;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const TIMEOUT: Duration = Duration::from_secs(60);
const MAX_ITEMS: u32 = 50;
const MAX_STDERR: usize = 2_000;

/// Por qué falló una llamada a `gh`.
#[derive(Debug, Error)]
pub enum GhError {
    /// No se encontró `gh`.
    #[error("no se encontró la CLI de GitHub (gh) en el PATH")]
    NotFound,
    /// Fallo de disco o de proceso.
    #[error("no se pudo ejecutar gh: {0}")]
    Io(#[from] std::io::Error),
    /// `gh` terminó con error.
    #[error("gh falló: {0}")]
    Failed(String),
    /// Se agotó el plazo.
    #[error("gh tardó demasiado")]
    Timeout,
    /// No hay sesión iniciada.
    #[error("GitHub no tiene sesión: ejecuta gh auth login en una terminal")]
    NotLoggedIn,
    /// La respuesta no era la que se esperaba.
    #[error("respuesta inesperada de gh: {0}")]
    Parse(String),
}

/// Localiza la CLI de GitHub (`gh`) a partir de variables de entorno explícitas.
fn locate_from(
    af_gh: Option<PathBuf>,
    path: Option<std::ffi::OsString>,
) -> Result<PathBuf, GhError> {
    if let Some(path) = af_gh.filter(|p| !p.as_os_str().is_empty()) {
        if path.is_file() {
            return Ok(path);
        }
        return Err(GhError::NotFound);
    }
    let path = path.ok_or(GhError::NotFound)?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(if cfg!(windows) { "gh.exe" } else { "gh" }))
        .find(|candidate| candidate.is_file())
        .ok_or(GhError::NotFound)
}

/// Localiza la CLI de GitHub (`gh`).
fn locate() -> Result<PathBuf, GhError> {
    locate_from(
        std::env::var_os("AF_GH").map(PathBuf::from),
        std::env::var_os("PATH"),
    )
}

/// Recorta la salida de error estándar a un máximo de caracteres.
fn trim_stderr(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let trimmed = text.trim();
    if trimmed.chars().count() > MAX_STDERR {
        trimmed.chars().take(MAX_STDERR).collect()
    } else {
        trimmed.to_string()
    }
}

/// Clasifica un fallo a partir del stderr devuelto por `gh`.
fn check_error(stderr: &[u8]) -> GhError {
    let trimmed = trim_stderr(stderr);
    let lower = trimmed.to_lowercase();
    if lower.contains("not a git repository") || lower.contains("no git remotes") {
        GhError::Failed("Esta carpeta no está en un repositorio de GitHub.".into())
    } else if lower.contains("auth") || lower.contains("logged in") {
        GhError::NotLoggedIn
    } else {
        GhError::Failed(trimmed)
    }
}

/// Extrae el autor de un objeto JSON (`author.login` o texto directo).
fn parse_author(val: &serde_json::Value) -> String {
    val.get("author")
        .and_then(|a| {
            if a.is_object() {
                a.get("login").and_then(|v| v.as_str())
            } else {
                a.as_str()
            }
        })
        .unwrap_or("")
        .to_string()
}

/// La CLI de GitHub en una carpeta.
#[derive(Debug, Clone)]
pub struct Gh {
    cwd: PathBuf,
    executable: PathBuf,
    /// El plazo de cada orden.
    pub timeout: Duration,
    #[cfg(test)]
    env_overrides: Vec<(&'static str, &'static str)>,
}

impl Gh {
    /// `AF_GH` si viene y no está vacía; si no, `gh.exe` en el PATH.
    ///
    /// # Errors
    ///
    /// Devuelve [`GhError::NotFound`] si no se encuentra el ejecutable.
    pub fn new(cwd: &Path) -> Result<Self, GhError> {
        Ok(Self {
            cwd: cwd.to_owned(),
            executable: locate()?,
            timeout: TIMEOUT,
            #[cfg(test)]
            env_overrides: Vec::new(),
        })
    }

    /// Con un ejecutable concreto, para las pruebas.
    #[must_use]
    pub fn with_executable(cwd: &Path, executable: PathBuf) -> Self {
        Self {
            cwd: cwd.to_owned(),
            executable,
            timeout: TIMEOUT,
            #[cfg(test)]
            env_overrides: Vec::new(),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_env(mut self, key: &'static str, val: &'static str) -> Self {
        self.env_overrides.push((key, val));
        self
    }

    /// Ejecuta una orden de `gh` con los argumentos dados.
    async fn execute(&self, args: &[&str]) -> Result<Output, GhError> {
        self.execute_with_stdin(args, None).await
    }

    /// Ejecuta una orden de `gh` con los argumentos dados y opcionalmente escribe por `stdin`.
    async fn execute_with_stdin(
        &self,
        args: &[&str],
        input: Option<&[u8]>,
    ) -> Result<Output, GhError> {
        let mut command = tokio::process::Command::new(&self.executable);
        command
            .current_dir(&self.cwd)
            .env_clear()
            .envs(
                EnvSpec::allowlist(TargetOs::current())
                    .plus(EnvAdditions::new().inherit_prefix("AF_FAKE_GH_"))
                    .build()
                    .iter(),
            )
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("GH_PAGER", "cat")
            .env("NO_COLOR", "1")
            .env("LC_ALL", "C")
            .args(args);

        if input.is_some() {
            command.stdin(Stdio::piped());
        } else {
            command.stdin(Stdio::null());
        }
        command.stdout(Stdio::piped()).stderr(Stdio::piped());

        #[cfg(test)]
        for (k, v) in &self.env_overrides {
            command.env(k, v);
        }

        let mut wrap = CommandWrap::from(command);
        #[cfg(windows)]
        af_process::windowless_job(&mut wrap);
        wrap.wrap(KillOnDrop);

        let mut child = wrap.spawn()?;
        let mut stdin = if input.is_some() {
            child.inner_mut().stdin().take()
        } else {
            None
        };
        let mut stdout = child
            .stdout()
            .take()
            .ok_or_else(|| GhError::Parse("sin stdout".into()))?;
        let mut stderr = child
            .stderr()
            .take()
            .ok_or_else(|| GhError::Parse("sin stderr".into()))?;

        let operation = async {
            let mut out = Vec::new();
            let mut err = Vec::new();
            let writer = async {
                if let (Some(mut stdin), Some(bytes)) = (stdin.take(), input) {
                    stdin.write_all(bytes).await?;
                    drop(stdin);
                }
                Ok::<_, std::io::Error>(())
            };
            let (status, _, _, _) = tokio::try_join!(
                child.inner_mut().wait(),
                stdout.read_to_end(&mut out),
                stderr.read_to_end(&mut err),
                writer,
            )?;
            Ok::<_, std::io::Error>(Output {
                status,
                stdout: out,
                stderr: err,
            })
        };

        let result = tokio::time::timeout(self.timeout, operation).await;
        match result {
            Ok(Ok(output)) => Ok(output),
            Ok(Err(err)) => Err(GhError::Io(err)),
            Err(_) => Err(GhError::Timeout),
        }
    }

    /// Si hay una cuenta con sesión.
    ///
    /// # Errors
    ///
    /// Si la orden falla por motivos distintos a falta de sesión o tiempo agotado.
    pub async fn logged_in(&self) -> Result<bool, GhError> {
        let output = self.execute(&["auth", "status"]).await?;
        match output.status.code() {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err(GhError::Failed(trim_stderr(&output.stderr))),
        }
    }

    /// El repositorio de esta carpeta.
    ///
    /// # Errors
    ///
    /// Si la carpeta no está en un repositorio GitHub o no hay sesión.
    pub async fn repository(&self) -> Result<RepositorioGitHub, GhError> {
        let output = self
            .execute(&["repo", "view", "--json", "nameWithOwner,url"])
            .await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let val: serde_json::Value =
            serde_json::from_slice(&output.stdout).map_err(|e| GhError::Parse(e.to_string()))?;
        let nombre = val
            .get("nameWithOwner")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let url = val
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        Ok(RepositorioGitHub { nombre, url })
    }

    /// Hasta 50 issues abiertos, del más reciente al más antiguo.
    ///
    /// # Errors
    ///
    /// Si la llamada a `gh` falla o la respuesta no es un JSON válido.
    pub async fn issues(&self) -> Result<Vec<ItemGitHub>, GhError> {
        let output = self
            .execute(&[
                "issue",
                "list",
                "--limit",
                "50",
                "--state",
                "open",
                "--json",
                "number,title,state,author,labels,updatedAt,url",
            ])
            .await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let val: serde_json::Value =
            serde_json::from_slice(&output.stdout).map_err(|e| GhError::Parse(e.to_string()))?;
        let array = val
            .as_array()
            .ok_or_else(|| GhError::Parse("se esperaba una lista de issues".into()))?;

        let mut items = Vec::new();
        for item in array {
            let numero = item.get("number").and_then(|v| v.as_u64()).unwrap_or(0);
            let titulo = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let estado = item
                .get("state")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let autor = parse_author(item);
            let actualizado = item
                .get("updatedAt")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let url = item
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            items.push(ItemGitHub {
                numero,
                titulo,
                estado,
                autor,
                actualizado,
                url,
                borrador: false,
                rama: None,
                base: None,
            });
        }
        items.truncate(MAX_ITEMS as usize);
        Ok(items)
    }

    /// Hasta 50 pull requests abiertas.
    ///
    /// # Errors
    ///
    /// Si la llamada a `gh` falla o la respuesta no es un JSON válido.
    pub async fn pulls(&self) -> Result<Vec<ItemGitHub>, GhError> {
        let output = self
            .execute(&[
                "pr",
                "list",
                "--limit",
                "50",
                "--state",
                "open",
                "--json",
                "number,title,state,isDraft,author,updatedAt,url,headRefName,baseRefName",
            ])
            .await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let val: serde_json::Value =
            serde_json::from_slice(&output.stdout).map_err(|e| GhError::Parse(e.to_string()))?;
        let array = val
            .as_array()
            .ok_or_else(|| GhError::Parse("se esperaba una lista de pull requests".into()))?;

        let mut items = Vec::new();
        for item in array {
            let numero = item.get("number").and_then(|v| v.as_u64()).unwrap_or(0);
            let titulo = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let estado = item
                .get("state")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let autor = parse_author(item);
            let actualizado = item
                .get("updatedAt")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let url = item
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let borrador = item
                .get("isDraft")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let rama = item
                .get("headRefName")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);
            let base = item
                .get("baseRefName")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);

            items.push(ItemGitHub {
                numero,
                titulo,
                estado,
                autor,
                actualizado,
                url,
                borrador,
                rama,
                base,
            });
        }
        items.truncate(MAX_ITEMS as usize);
        Ok(items)
    }

    /// Un issue con su cuerpo.
    ///
    /// # Errors
    ///
    /// Si la llamada a `gh` falla o la respuesta no es un JSON válido.
    pub async fn issue(&self, number: u64) -> Result<DetalleGitHub, GhError> {
        let num_str = number.to_string();
        let output = self
            .execute(&[
                "issue",
                "view",
                &num_str,
                "--json",
                "number,title,body,state,author,url,comments",
            ])
            .await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let obj: serde_json::Value =
            serde_json::from_slice(&output.stdout).map_err(|e| GhError::Parse(e.to_string()))?;
        if !obj.is_object() {
            return Err(GhError::Parse("se esperaba un objeto".into()));
        }

        let numero = obj.get("number").and_then(|v| v.as_u64()).unwrap_or(number);
        let titulo = obj
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let cuerpo = obj
            .get("body")
            .and_then(|b| b.as_str())
            .unwrap_or("")
            .to_string();
        let estado = obj
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let autor = parse_author(&obj);
        let url = obj
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let comentarios = if let Some(arr) = obj.get("comments").and_then(|c| c.as_array()) {
            arr.len() as u32
        } else if let Some(n) = obj.get("comments").and_then(|c| c.as_u64()) {
            n as u32
        } else {
            0
        };

        Ok(DetalleGitHub {
            numero,
            titulo,
            cuerpo,
            estado,
            autor,
            url,
            comentarios,
            rama: None,
            base: None,
        })
    }

    /// Una pull request con su cuerpo.
    ///
    /// # Errors
    ///
    /// Si la llamada a `gh` falla o la respuesta no es un JSON válido.
    pub async fn pull(&self, number: u64) -> Result<DetalleGitHub, GhError> {
        let num_str = number.to_string();
        let output = self
            .execute(&[
                "pr",
                "view",
                &num_str,
                "--json",
                "number,title,body,state,author,url,comments,headRefName,baseRefName",
            ])
            .await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let obj: serde_json::Value =
            serde_json::from_slice(&output.stdout).map_err(|e| GhError::Parse(e.to_string()))?;
        if !obj.is_object() {
            return Err(GhError::Parse("se esperaba un objeto".into()));
        }

        let numero = obj.get("number").and_then(|v| v.as_u64()).unwrap_or(number);
        let titulo = obj
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let cuerpo = obj
            .get("body")
            .and_then(|b| b.as_str())
            .unwrap_or("")
            .to_string();
        let estado = obj
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let autor = parse_author(&obj);
        let url = obj
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let comentarios = if let Some(arr) = obj.get("comments").and_then(|c| c.as_array()) {
            arr.len() as u32
        } else if let Some(n) = obj.get("comments").and_then(|c| c.as_u64()) {
            n as u32
        } else {
            0
        };
        let rama = obj
            .get("headRefName")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let base = obj
            .get("baseRefName")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        Ok(DetalleGitHub {
            numero,
            titulo,
            cuerpo,
            estado,
            autor,
            url,
            comentarios,
            rama,
            base,
        })
    }

    /// Abre una pull request y devuelve su dirección.
    ///
    /// # Errors
    ///
    /// Si la base no es un nombre de rama válido o `gh` falla.
    pub async fn create_pull(
        &self,
        title: &str,
        body: &str,
        base: &str,
        draft: bool,
    ) -> Result<String, GhError> {
        if !crate::branches::valid_branch_name(base) {
            return Err(GhError::Failed("nombre de rama base no válido".into()));
        }
        let mut args = vec![
            "pr",
            "create",
            "--title",
            title,
            "--body-file",
            "-",
            "--base",
            base,
        ];
        if draft {
            args.push("--draft");
        }
        let output = self
            .execute_with_stdin(&args, Some(body.as_bytes()))
            .await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let url = text
            .lines()
            .map(str::trim)
            .rfind(|l| !l.is_empty())
            .ok_or_else(|| {
                GhError::Parse("gh no devolvió la dirección de la pull request".into())
            })?;
        Ok(url.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_gh() -> PathBuf {
        let mut candidate = std::env::current_exe().unwrap();
        candidate.pop();
        if candidate.file_name().and_then(|s| s.to_str()) == Some("deps") {
            candidate.pop();
        }
        let exe_name = if cfg!(windows) {
            "fake-gh.exe"
        } else {
            "fake-gh"
        };
        let exe = candidate.join(exe_name);
        if !exe.is_file() {
            let cargo = std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
            let status = std::process::Command::new(cargo)
                .args(["build", "--quiet", "-p", "fake-agent"])
                .status()
                .expect("cargo build -p fake-agent falló");
            assert!(status.success(), "no se pudo compilar fake-agent");
        }
        assert!(exe.is_file(), "no se encontró fake-gh en {exe:?}");
        exe
    }

    struct Fixture {
        dir: tempfile::TempDir,
        _data: tempfile::TempDir,
    }

    impl Fixture {
        async fn new(remote_url: Option<&str>) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let data = tempfile::tempdir().unwrap();
            let git = crate::git::Git::new(dir.path(), data.path()).unwrap();
            git.init().await.unwrap();
            if let Some(url) = remote_url {
                let status = std::process::Command::new("git")
                    .current_dir(dir.path())
                    .args(["remote", "add", "origin", url])
                    .status()
                    .unwrap();
                assert!(status.success(), "no se pudo añadir el remoto al fixture");
            }
            Self { dir, _data: data }
        }

        fn gh(&self) -> Gh {
            Gh::with_executable(self.dir.path(), fake_gh())
        }
    }

    #[tokio::test]
    async fn reading_github_repo_issues_and_pulls() {
        let fixture = Fixture::new(Some("https://github.com/acme/widgets.git")).await;
        let gh = fixture.gh();

        assert!(gh.logged_in().await.unwrap());

        let repo = gh.repository().await.unwrap();
        assert_eq!(repo.nombre, "acme/widgets");
        assert_eq!(repo.url, "https://github.com/acme/widgets");

        let issues = gh.issues().await.unwrap();
        assert_eq!(issues.len(), 2);
        assert_eq!(issues[0].numero, 12);
        assert_eq!(issues[0].autor, "alice");
        assert_eq!(issues[0].actualizado, "2026-11-15T10:00:00Z");
        assert_eq!(issues[1].numero, 13);
        assert_eq!(issues[1].autor, "bob");
        assert_eq!(issues[1].actualizado, "2026-11-15T11:00:00Z");

        let pulls = gh.pulls().await.unwrap();
        assert_eq!(pulls.len(), 2);
        assert_eq!(pulls[0].numero, 8);
        assert_eq!(pulls[0].rama.as_deref(), Some("feature-8"));
        assert_eq!(pulls[0].base.as_deref(), Some("main"));
        assert_eq!(pulls[1].numero, 9);
        assert_eq!(pulls[1].rama.as_deref(), Some("feature-9"));
        assert_eq!(pulls[1].base.as_deref(), Some("main"));

        let issue_12 = gh.issue(12).await.unwrap();
        assert_eq!(issue_12.numero, 12);
        assert_eq!(issue_12.cuerpo, "Cuerpo del issue doce");
        assert_eq!(issue_12.comentarios, 2);

        let pull_8 = gh.pull(8).await.unwrap();
        assert_eq!(pull_8.numero, 8);
        assert_eq!(pull_8.cuerpo, "Cuerpo de la PR ocho");
        assert_eq!(pull_8.comentarios, 0);
        assert_eq!(pull_8.rama.as_deref(), Some("feature-8"));
        assert_eq!(pull_8.base.as_deref(), Some("main"));
    }

    #[test]
    fn nonexistent_af_gh_returns_not_found() {
        let result = locate_from(
            Some(PathBuf::from("Z:\\ruta\\que\\no\\existe\\gh.exe")),
            None,
        );
        assert!(matches!(result, Err(GhError::NotFound)));
    }

    #[tokio::test]
    async fn auth_status_false_when_af_fake_gh_auth_is_zero() {
        let fixture = Fixture::new(Some("https://github.com/acme/widgets.git")).await;
        let gh = fixture.gh().with_env("AF_FAKE_GH_AUTH", "0");

        let logged_in = gh.logged_in().await;
        assert!(!logged_in.unwrap());
    }

    #[tokio::test]
    async fn without_github_remote_fails() {
        let fixture = Fixture::new(None).await;
        let gh = fixture.gh();

        let err = gh.repository().await.unwrap_err();
        match err {
            GhError::Failed(msg) => {
                assert!(
                    msg.contains("no está en un repositorio de GitHub"),
                    "mensaje inesperado: {msg}"
                );
            }
            other => panic!("error inesperado: {other:?}"),
        }
    }

    #[tokio::test]
    async fn folder_without_git_repository_fails() {
        let dir = tempfile::tempdir().unwrap();
        let gh = Gh::with_executable(dir.path(), fake_gh());
        let err = gh.repository().await.unwrap_err();
        match err {
            GhError::Failed(msg) => {
                assert!(
                    msg.contains("no está en un repositorio de GitHub"),
                    "mensaje inesperado: {msg}"
                );
            }
            other => panic!("error inesperado: {other:?}"),
        }
    }

    #[tokio::test]
    async fn nonexistent_issue_or_pull_fails() {
        let fixture = Fixture::new(Some("https://github.com/acme/widgets.git")).await;
        let gh = fixture.gh();

        assert!(matches!(gh.issue(999).await, Err(GhError::Failed(_))));
        assert!(matches!(gh.pull(999).await, Err(GhError::Failed(_))));
    }

    #[tokio::test]
    async fn create_pull_sends_body_via_stdin_and_returns_url() {
        let fixture = Fixture::new(Some("https://github.com/acme/widgets.git")).await;
        let record_dir = tempfile::tempdir().unwrap();
        let record_file = record_dir.path().join("record.jsonl");
        let record_str = record_file.to_string_lossy().to_string();

        let gh = fixture
            .gh()
            .with_env("AF_FAKE_GH_RECORD", Box::leak(record_str.into_boxed_str()));

        let body = "Línea 1 del cuerpo\nLínea 2 del cuerpo";
        let url = gh
            .create_pull("Título de la PR", body, "main", false)
            .await
            .unwrap();

        assert_eq!(url, "https://github.com/acme/widgets/pull/1");

        let recorded = std::fs::read_to_string(&record_file).unwrap();
        let val: serde_json::Value =
            serde_json::from_str(recorded.lines().next().unwrap()).unwrap();
        let argv = val["argv"].as_array().unwrap();
        let args: Vec<&str> = argv.iter().filter_map(|v| v.as_str()).collect();
        assert_eq!(
            args,
            vec![
                "pr",
                "create",
                "--title",
                "Título de la PR",
                "--body-file",
                "-",
                "--base",
                "main"
            ]
        );
        assert_eq!(val["stdin"].as_str(), Some(body));
    }

    #[tokio::test]
    async fn create_pull_draft_and_invalid_base() {
        let fixture = Fixture::new(Some("https://github.com/acme/widgets.git")).await;
        let gh = fixture.gh();

        // Base no válida
        let err = gh
            .create_pull("Título", "Cuerpo", "-bad-branch", false)
            .await
            .unwrap_err();
        assert!(matches!(err, GhError::Failed(_)));

        // Draft
        let url = gh
            .create_pull("Título Draft", "Cuerpo Draft", "main", true)
            .await
            .unwrap();
        assert_eq!(url, "https://github.com/acme/widgets/pull/1");
    }
}
