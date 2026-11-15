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
use tokio::io::AsyncReadExt;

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

/// Localiza la CLI de GitHub (`gh`).
fn locate() -> Result<PathBuf, GhError> {
    if let Some(var) = std::env::var_os("AF_GH") {
        if !var.is_empty() {
            let path = PathBuf::from(var);
            if path.is_file() {
                return Ok(path);
            }
            return Err(GhError::NotFound);
        }
    }
    let path = std::env::var_os("PATH").ok_or(GhError::NotFound)?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(if cfg!(windows) { "gh.exe" } else { "gh" }))
        .find(|candidate| candidate.is_file())
        .ok_or(GhError::NotFound)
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
        })
    }

    /// Con un ejecutable concreto, para las pruebas.
    #[must_use]
    pub fn with_executable(cwd: &Path, executable: PathBuf) -> Self {
        Self {
            cwd: cwd.to_owned(),
            executable,
            timeout: TIMEOUT,
        }
    }

    /// Ejecuta una orden de `gh` con los argumentos dados.
    async fn execute(&self, args: &[&str]) -> Result<Output, GhError> {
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
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut wrap = CommandWrap::from(command);
        #[cfg(windows)]
        af_process::windowless_job(&mut wrap);
        wrap.wrap(KillOnDrop);

        let mut child = wrap.spawn()?;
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
        let output = self.execute(&["repo", "view", "--json", "nameWithOwner,url"]).await?;
        if !output.status.success() {
            return Err(check_error(&output.stderr));
        }
        let val: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| GhError::Parse(e.to_string()))?;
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
        let val: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| GhError::Parse(e.to_string()))?;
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
        let val: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| GhError::Parse(e.to_string()))?;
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
            let borrador = item.get("isDraft").and_then(|v| v.as_bool()).unwrap_or(false);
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
        let obj: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| GhError::Parse(e.to_string()))?;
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
        let obj: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| GhError::Parse(e.to_string()))?;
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
}
