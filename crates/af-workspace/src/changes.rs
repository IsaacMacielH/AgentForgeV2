//! Cambios en el repositorio: estado, preparar, quitar, confirmar, diff, historial, ramas y stash.
//!
//! Todo pasa por `Git::run` o `Git::raw`, que neutralizan la configuración del repositorio.

use std::path::Path;

use af_core::model::{ArchivoGit, CambioGit, CommitGit, EstadoGit, StashGit};

use crate::git::{Git, GitError, Result};

fn parse_cambio(c: u8) -> Option<CambioGit> {
    match c {
        b'A' => Some(CambioGit::Anadido),
        b'M' | b'T' => Some(CambioGit::Modificado),
        b'D' => Some(CambioGit::Eliminado),
        b'R' | b'C' => Some(CambioGit::Renombrado),
        b'.' => None,
        _ => None,
    }
}

fn path_after_spaces(s: &str, n: usize) -> Option<&str> {
    let mut count = 0;
    for (idx, b) in s.bytes().enumerate() {
        if b == b' ' {
            count += 1;
            if count == n {
                return Some(&s[idx + 1..]);
            }
        }
    }
    None
}

/// Valida una ruta relativa antes de pasarla a Git.
///
/// # Errors
///
/// `GitError::Failed("ruta no válida")` si la ruta está vacía, es absoluta o contiene `..`.
pub fn validate_path(path: &str) -> Result<()> {
    if path.is_empty() {
        return Err(GitError::Failed("ruta no válida".into()));
    }
    if path.starts_with('/') || path.starts_with('\\') || path.contains(':') {
        return Err(GitError::Failed("ruta no válida".into()));
    }
    let p = Path::new(path);
    if p.is_absolute() {
        return Err(GitError::Failed("ruta no válida".into()));
    }
    for comp in p.components() {
        match comp {
            std::path::Component::ParentDir
            | std::path::Component::Prefix(_)
            | std::path::Component::RootDir => {
                return Err(GitError::Failed("ruta no válida".into()));
            }
            _ => {}
        }
    }
    for segment in path.split(['/', '\\']) {
        if segment == ".." {
            return Err(GitError::Failed("ruta no válida".into()));
        }
    }
    Ok(())
}

fn validate_paths(paths: &[String]) -> Result<()> {
    for path in paths {
        validate_path(path)?;
    }
    Ok(())
}

/// Interpreta la salida de `git status --porcelain=v2 --branch -z --untracked-files=all`.
#[must_use]
pub fn parse_status(bytes: &[u8]) -> EstadoGit {
    let mut estado = EstadoGit {
        rama: None,
        por_delante: 0,
        por_detras: 0,
        archivos: Vec::new(),
    };

    let records: Vec<&[u8]> = bytes.split(|&b| b == 0).collect();
    let mut i = 0;
    while i < records.len() {
        let rec = records[i];
        if rec.is_empty() {
            i += 1;
            continue;
        }
        let s = String::from_utf8_lossy(rec);
        if let Some(rest) = s.strip_prefix("# branch.head ") {
            if rest == "(detached)" {
                estado.rama = None;
            } else if !rest.is_empty() {
                estado.rama = Some(rest.to_owned());
            }
        } else if let Some(rest) = s.strip_prefix("# branch.ab ") {
            let mut parts = rest.split_whitespace();
            if let Some(num) = parts
                .next()
                .and_then(|s| s.strip_prefix('+'))
                .and_then(|v| v.parse::<u32>().ok())
            {
                estado.por_delante = num;
            }
            if let Some(num) = parts
                .next()
                .and_then(|s| s.strip_prefix('-'))
                .and_then(|v| v.parse::<u32>().ok())
            {
                estado.por_detras = num;
            }
        } else if s.starts_with("1 ") {
            if s.len() >= 4 {
                let x = s.as_bytes()[2];
                let y = s.as_bytes()[3];
                if let Some(raw_path) = path_after_spaces(&s, 8) {
                    let ruta = raw_path.replace('\\', "/");
                    estado.archivos.push(ArchivoGit {
                        ruta,
                        ruta_anterior: None,
                        preparado: parse_cambio(x),
                        sin_preparar: parse_cambio(y),
                        conflicto: false,
                    });
                }
            }
        } else if s.starts_with("2 ") {
            if s.len() >= 4 {
                let x = s.as_bytes()[2];
                let y = s.as_bytes()[3];
                if let Some(raw_path) = path_after_spaces(&s, 9) {
                    let ruta = raw_path.replace('\\', "/");
                    i += 1;
                    let prev_path = if i < records.len() {
                        String::from_utf8_lossy(records[i]).replace('\\', "/")
                    } else {
                        String::new()
                    };
                    let ruta_anterior = (!prev_path.is_empty()).then_some(prev_path);
                    estado.archivos.push(ArchivoGit {
                        ruta,
                        ruta_anterior,
                        preparado: parse_cambio(x),
                        sin_preparar: parse_cambio(y),
                        conflicto: false,
                    });
                }
            }
        } else if s.starts_with("u ") {
            if let Some(raw_path) = path_after_spaces(&s, 10) {
                let ruta = raw_path.replace('\\', "/");
                estado.archivos.push(ArchivoGit {
                    ruta,
                    ruta_anterior: None,
                    preparado: Some(CambioGit::Modificado),
                    sin_preparar: Some(CambioGit::Modificado),
                    conflicto: true,
                });
            }
        } else if let Some(raw_path) = s.strip_prefix("? ") {
            let ruta = raw_path.replace('\\', "/");
            estado.archivos.push(ArchivoGit {
                ruta,
                ruta_anterior: None,
                preparado: None,
                sin_preparar: Some(CambioGit::SinSeguir),
                conflicto: false,
            });
        }
        i += 1;
    }

    estado.archivos.sort_by(|a, b| a.ruta.cmp(&b.ruta));
    estado
}

impl Git {
    /// El estado de un repositorio.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn status(&self) -> Result<EstadoGit> {
        let output = self
            .run(
                &[
                    "status",
                    "--porcelain=v2",
                    "--branch",
                    "-z",
                    "--untracked-files=all",
                ],
                None,
            )
            .await?;
        Ok(parse_status(&output))
    }

    /// Prepara esos archivos (rutas relativas al repositorio).
    ///
    /// # Errors
    ///
    /// `GitError::Failed("ruta no válida")` si alguna ruta está vacía, es absoluta o contiene `..`.
    /// Si no, si Git falla.
    pub async fn stage(&self, paths: &[String]) -> Result<()> {
        if paths.is_empty() {
            return Ok(());
        }
        validate_paths(paths)?;
        let mut args: Vec<&str> = vec!["add", "--"];
        for p in paths {
            args.push(p.as_str());
        }
        self.run(&args, None).await.map(|_| ())
    }

    /// Los quita de lo preparado, sin tocar su contenido.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("ruta no válida")` si alguna ruta está vacía, es absoluta o contiene `..`.
    /// Si no, si Git falla.
    pub async fn unstage(&self, paths: &[String]) -> Result<()> {
        if paths.is_empty() {
            return Ok(());
        }
        validate_paths(paths)?;
        let has_head = {
            let output = self
                .raw(&["rev-parse", "--verify", "-q", "HEAD"], None)
                .await?;
            output.status.success()
        };
        let mut args: Vec<&str> = if has_head {
            vec!["restore", "--staged", "--"]
        } else {
            vec!["rm", "--cached", "-q", "--"]
        };
        for p in paths {
            args.push(p.as_str());
        }
        self.run(&args, None).await.map(|_| ())
    }

    /// Confirma lo preparado. Devuelve el hash del commit.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("el mensaje está vacío")` si el mensaje está vacío tras recortarlo.
    /// `GitError::Failed("el mensaje es demasiado largo")` si tiene más de 10 000 caracteres.
    /// Si no hay nada preparado o Git falla, el error de Git tal cual.
    pub async fn commit(&self, message: &str) -> Result<String> {
        let trimmed = message.trim();
        if trimmed.is_empty() {
            return Err(GitError::Failed("el mensaje está vacío".into()));
        }
        if message.chars().count() > 10_000 {
            return Err(GitError::Failed("el mensaje es demasiado largo".into()));
        }
        let output = self.raw(&["commit", "-q", "-m", trimmed], None).await?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            let msg = if stderr.is_empty() {
                String::from_utf8_lossy(&output.stdout).trim().to_owned()
            } else {
                stderr
            };
            return Err(GitError::Failed(msg));
        }
        let output = self.run(&["rev-parse", "HEAD"], None).await?;
        let hash = String::from_utf8_lossy(&output).trim().to_owned();
        Ok(hash)
    }

    /// El diff de un archivo: lo preparado, o lo que aún no lo está. Para uno sin seguir, su contenido como añadido.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("ruta no válida")` si la ruta está vacía, es absoluta o contiene `..`.
    /// Si no, si Git falla.
    pub async fn file_diff(&self, path: &str, staged: bool) -> Result<Vec<u8>> {
        validate_path(path)?;

        let mut diff = if staged {
            self.run(&["diff", "--no-color", "--cached", "--", path], None)
                .await?
        } else {
            let is_tracked = self
                .raw(&["ls-files", "--error-unmatch", "--", path], None)
                .await?
                .status
                .success();
            if is_tracked {
                self.run(&["diff", "--no-color", "--", path], None).await?
            } else {
                let null_target = if cfg!(windows) { "NUL" } else { "/dev/null" };
                let output = self
                    .raw(
                        &["diff", "--no-color", "--no-index", "--", null_target, path],
                        None,
                    )
                    .await?;
                if output.status.code() == Some(0) || output.status.code() == Some(1) {
                    output.stdout
                } else {
                    let err = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                    let msg = if err.is_empty() {
                        String::from_utf8_lossy(&output.stdout).trim().to_owned()
                    } else {
                        err
                    };
                    return Err(GitError::Failed(msg));
                }
            }
        };

        const MAX_DIFF_BYTES: usize = 1024 * 1024;
        if diff.len() > MAX_DIFF_BYTES {
            diff.truncate(MAX_DIFF_BYTES);
        }
        Ok(diff)
    }

    /// El diff de todo lo preparado, cortado a `max_bytes`.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn staged_diff(&self, max_bytes: usize) -> Result<(Vec<u8>, bool)> {
        let mut diff = self.run(&["diff", "--no-color", "--cached"], None).await?;
        if diff.len() > max_bytes {
            diff.truncate(max_bytes);
            Ok((diff, true))
        } else {
            Ok((diff, false))
        }
    }

    /// El historial de la rama actual, del más reciente al más antiguo.
    ///
    /// # Errors
    ///
    /// Si Git falla o su salida no se entiende.
    pub async fn log(&self, limit: u32, skip: u32) -> Result<Vec<CommitGit>> {
        let has_head = {
            let output = self
                .raw(&["rev-parse", "--verify", "-q", "HEAD"], None)
                .await?;
            output.status.success()
        };
        if !has_head {
            return Ok(Vec::new());
        }
        let limit = limit.clamp(1, 200);
        let max_count_arg = format!("--max-count={limit}");
        let skip_arg = format!("--skip={skip}");
        let output = self
            .run(
                &[
                    "log",
                    &max_count_arg,
                    &skip_arg,
                    "--format=%H%x00%s%x00%an%x00%at",
                ],
                None,
            )
            .await?;
        crate::branches::parse_commits(&String::from_utf8_lossy(&output))
    }

    /// Cambia a una rama local que ya existe.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("nombre de rama no válido")` si el nombre no es válido.
    /// Si no, si Git falla.
    pub async fn switch(&self, branch: &str) -> Result<()> {
        if !crate::branches::valid_branch_name(branch) {
            return Err(GitError::Failed("nombre de rama no válido".into()));
        }
        self.run(&["switch", "-q", branch], None).await.map(|_| ())
    }

    /// Crea una rama desde `HEAD` y cambia a ella.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("nombre de rama no válido")` si el nombre no es válido.
    /// Si no, si Git falla.
    pub async fn create_branch(&self, name: &str) -> Result<()> {
        if !crate::branches::valid_branch_name(name) {
            return Err(GitError::Failed("nombre de rama no válido".into()));
        }
        self.run(&["switch", "-q", "-c", name], None)
            .await
            .map(|_| ())
    }

    /// Lista los stashes guardados, del más reciente al más antiguo.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn stashes(&self) -> Result<Vec<StashGit>> {
        let output = self
            .run(&["stash", "list", "--format=%gd%x00%gs"], None)
            .await?;
        Ok(parse_stashes(&String::from_utf8_lossy(&output)))
    }

    /// Guarda todo, también lo que no se sigue.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn stash_push(&self, message: &str) -> Result<()> {
        self.run(&["stash", "push", "-q", "-u", "-m", message], None)
            .await
            .map(|_| ())
    }

    /// Recupera un stash y lo quita de la lista.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn stash_pop(&self, index: u32) -> Result<()> {
        let selector = format!("stash@{{{index}}}");
        self.run(&["stash", "pop", "-q", &selector], None)
            .await
            .map(|_| ())
    }
}

fn parse_stashes(output: &str) -> Vec<StashGit> {
    output
        .lines()
        .map(|line| line.trim_end_matches('\r'))
        .filter(|line| !line.is_empty())
        .filter_map(|line| {
            let mut parts = line.splitn(2, '\0');
            let selector = parts.next()?;
            let mensaje = parts.next().unwrap_or("").to_owned();
            let idx_str = selector.strip_prefix("stash@{")?.strip_suffix('}')?;
            let indice: u32 = idx_str.parse().ok()?;
            Some(StashGit { indice, mensaje })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::process::Command;

    use super::*;

    fn plain(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .current_dir(dir)
            .args(args)
            .output()
            .unwrap();
        assert!(output.status.success(), "{args:?}: {output:?}");
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    struct Repo {
        dir: tempfile::TempDir,
        data: tempfile::TempDir,
    }

    impl Repo {
        fn committed() -> Self {
            let repo = Self {
                dir: tempfile::tempdir().unwrap(),
                data: tempfile::tempdir().unwrap(),
            };
            let dir = repo.dir.path();
            plain(dir, &["init", "-q"]);
            plain(dir, &["symbolic-ref", "HEAD", "refs/heads/main"]);
            plain(dir, &["config", "user.name", "Prueba"]);
            plain(dir, &["config", "user.email", "prueba@example.com"]);
            fs::write(dir.join("inicio.txt"), "1").unwrap();
            plain(dir, &["add", "-A"]);
            plain(dir, &["commit", "-qm", "inicio"]);
            repo
        }

        fn empty() -> Self {
            let repo = Self {
                dir: tempfile::tempdir().unwrap(),
                data: tempfile::tempdir().unwrap(),
            };
            let dir = repo.dir.path();
            plain(dir, &["init", "-q"]);
            plain(dir, &["symbolic-ref", "HEAD", "refs/heads/main"]);
            plain(dir, &["config", "user.name", "Prueba"]);
            plain(dir, &["config", "user.email", "prueba@example.com"]);
            repo
        }

        fn git(&self) -> Git {
            Git::new(self.dir.path(), self.data.path()).unwrap()
        }
    }

    #[test]
    fn parse_status_branch_and_counters() {
        let raw = b"# branch.head feature/login\0# branch.ab +3 -1\0";
        let estado = parse_status(raw);
        assert_eq!(estado.rama.as_deref(), Some("feature/login"));
        assert_eq!(estado.por_delante, 3);
        assert_eq!(estado.por_detras, 1);
        assert!(estado.archivos.is_empty());
    }

    #[test]
    fn parse_status_modified_unstaged() {
        let raw = b"1 .M N... 100644 100644 100644 abc def src/lib.rs\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "src/lib.rs");
        assert_eq!(a.preparado, None);
        assert_eq!(a.sin_preparar, Some(CambioGit::Modificado));
        assert!(!a.conflicto);
    }

    #[test]
    fn parse_status_staged_and_modified_after_mm() {
        let raw = b"1 MM N... 100644 100644 100644 abc def src/lib.rs\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "src/lib.rs");
        assert_eq!(a.preparado, Some(CambioGit::Modificado));
        assert_eq!(a.sin_preparar, Some(CambioGit::Modificado));
        assert!(!a.conflicto);
    }

    #[test]
    fn parse_status_added() {
        let raw = b"1 A. N... 000000 100644 100644 000000 def nuevo.txt\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "nuevo.txt");
        assert_eq!(a.preparado, Some(CambioGit::Anadido));
        assert_eq!(a.sin_preparar, None);
        assert!(!a.conflicto);
    }

    #[test]
    fn parse_status_deleted() {
        let raw = b"1 D. N... 100644 000000 000000 abc 000000 viejo.txt\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "viejo.txt");
        assert_eq!(a.preparado, Some(CambioGit::Eliminado));
        assert_eq!(a.sin_preparar, None);
        assert!(!a.conflicto);
    }

    #[test]
    fn parse_status_renamed_with_previous_path() {
        let raw =
            b"2 R. N... 100644 100644 100644 abc def R100 nuevo_nombre.txt\0antiguo_nombre.txt\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "nuevo_nombre.txt");
        assert_eq!(a.ruta_anterior.as_deref(), Some("antiguo_nombre.txt"));
        assert_eq!(a.preparado, Some(CambioGit::Renombrado));
        assert_eq!(a.sin_preparar, None);
        assert!(!a.conflicto);
    }

    #[test]
    fn parse_status_untracked_with_spaces() {
        let raw = b"? mi carpeta/mi archivo con espacios.txt\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "mi carpeta/mi archivo con espacios.txt");
        assert_eq!(a.preparado, None);
        assert_eq!(a.sin_preparar, Some(CambioGit::SinSeguir));
        assert_eq!(a.ruta_anterior, None);
        assert!(!a.conflicto);
    }

    #[test]
    fn parse_status_in_conflict() {
        let raw = b"u UU N... 100644 100644 100644 100644 abc def ghi conflicto.txt\0";
        let estado = parse_status(raw);
        assert_eq!(estado.archivos.len(), 1);
        let a = &estado.archivos[0];
        assert_eq!(a.ruta, "conflicto.txt");
        assert_eq!(a.preparado, Some(CambioGit::Modificado));
        assert_eq!(a.sin_preparar, Some(CambioGit::Modificado));
        assert!(a.conflicto);
    }

    #[test]
    fn parse_status_detached_head() {
        let raw = b"# branch.head (detached)\0";
        let estado = parse_status(raw);
        assert_eq!(estado.rama, None);
    }

    #[tokio::test]
    async fn status_on_temp_repo_finds_untracked_file() {
        let repo = Repo::committed();
        fs::write(repo.dir.path().join("sin_seguir.txt"), "hola").unwrap();
        let git = repo.git();
        let estado = git.status().await.unwrap();
        assert_eq!(estado.rama.as_deref(), Some("main"));
        assert_eq!(estado.archivos.len(), 1);
        assert_eq!(estado.archivos[0].ruta, "sin_seguir.txt");
        assert_eq!(estado.archivos[0].sin_preparar, Some(CambioGit::SinSeguir));
        assert_eq!(estado.archivos[0].preparado, None);
    }

    #[tokio::test]
    async fn stage_and_commit_cleans_tree_and_returns_40_char_hash() {
        let repo = Repo::committed();
        let file_path = repo.dir.path().join("cambio.txt");
        fs::write(&file_path, "contenido").unwrap();

        let git = repo.git();
        git.stage(&["cambio.txt".to_string()]).await.unwrap();

        let st = git.status().await.unwrap();
        assert_eq!(st.archivos.len(), 1);
        assert_eq!(st.archivos[0].ruta, "cambio.txt");
        assert_eq!(st.archivos[0].preparado, Some(CambioGit::Anadido));

        let hash = git.commit("un cambio").await.unwrap();
        assert_eq!(hash.len(), 40);
        assert!(hash.chars().all(|c| c.is_ascii_hexdigit()));

        let st_clean = git.status().await.unwrap();
        assert!(st_clean.archivos.is_empty());
    }

    #[tokio::test]
    async fn unstage_moves_file_back_to_unstaged() {
        let repo = Repo::committed();
        let file_path = repo.dir.path().join("cambio.txt");
        fs::write(&file_path, "contenido").unwrap();

        let git = repo.git();
        git.stage(&["cambio.txt".to_string()]).await.unwrap();
        let st_staged = git.status().await.unwrap();
        assert_eq!(st_staged.archivos[0].preparado, Some(CambioGit::Anadido));

        git.unstage(&["cambio.txt".to_string()]).await.unwrap();
        let st_unstaged = git.status().await.unwrap();
        assert_eq!(st_unstaged.archivos.len(), 1);
        assert_eq!(st_unstaged.archivos[0].preparado, None);
        assert_eq!(
            st_unstaged.archivos[0].sin_preparar,
            Some(CambioGit::SinSeguir)
        );
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "contenido");
    }

    #[tokio::test]
    async fn unstage_in_repo_without_commits() {
        let repo = Repo::empty();
        let file_path = repo.dir.path().join("primero.txt");
        fs::write(&file_path, "primer contenido").unwrap();

        let git = repo.git();
        git.stage(&["primero.txt".to_string()]).await.unwrap();
        let st_staged = git.status().await.unwrap();
        assert_eq!(st_staged.archivos[0].preparado, Some(CambioGit::Anadido));

        git.unstage(&["primero.txt".to_string()]).await.unwrap();
        let st_unstaged = git.status().await.unwrap();
        assert_eq!(st_unstaged.archivos.len(), 1);
        assert_eq!(st_unstaged.archivos[0].preparado, None);
        assert_eq!(
            st_unstaged.archivos[0].sin_preparar,
            Some(CambioGit::SinSeguir)
        );
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "primer contenido");
    }

    #[tokio::test]
    async fn commit_validations() {
        let repo = Repo::committed();
        let git = repo.git();

        // Empty message after trimming
        match git.commit("").await {
            Err(GitError::Failed(msg)) => assert_eq!(msg, "el mensaje está vacío"),
            other => panic!("esperaba Failed('el mensaje está vacío'), obtuve {other:?}"),
        }
        match git.commit("   \n\t  ").await {
            Err(GitError::Failed(msg)) => assert_eq!(msg, "el mensaje está vacío"),
            other => panic!("esperaba Failed('el mensaje está vacío'), obtuve {other:?}"),
        }

        // More than 10000 characters
        let long_msg = "a".repeat(10_001);
        match git.commit(&long_msg).await {
            Err(GitError::Failed(msg)) => assert_eq!(msg, "el mensaje es demasiado largo"),
            other => panic!("esperaba Failed('el mensaje es demasiado largo'), obtuve {other:?}"),
        }

        // Nothing staged fails with Git error
        let err = git.commit("nada preparado").await.unwrap_err();
        match err {
            GitError::Failed(msg) => assert!(!msg.is_empty()),
            other => panic!("esperaba GitError::Failed, obtuve {other:?}"),
        }
    }

    #[tokio::test]
    async fn path_validations_rejected_without_git() {
        let repo = Repo::committed();
        let git = repo.git();

        let invalid = [
            "",
            "../afuera.txt",
            "dir/../afuera.txt",
            "/absoluta/ruta.txt",
            "\\absoluta\\ruta.txt",
            "C:\\archivo.txt",
            "D:/archivo.txt",
        ];

        for bad in invalid {
            let res_stage = git.stage(&[bad.to_string()]).await;
            match res_stage {
                Err(GitError::Failed(msg)) => assert_eq!(msg, "ruta no válida", "bad: {bad}"),
                other => panic!("stage: esperaba ruta no válida para '{bad}', obtuve {other:?}"),
            }

            let res_unstage = git.unstage(&[bad.to_string()]).await;
            match res_unstage {
                Err(GitError::Failed(msg)) => assert_eq!(msg, "ruta no válida", "bad: {bad}"),
                other => panic!("unstage: esperaba ruta no válida para '{bad}', obtuve {other:?}"),
            }
        }

        // Empty list does not call git and succeeds
        git.stage(&[]).await.unwrap();
        git.unstage(&[]).await.unwrap();
    }

    #[tokio::test]
    async fn file_diff_modified_unstaged_and_staged() {
        let repo = Repo::committed();
        let file_path = repo.dir.path().join("inicio.txt");
        fs::write(&file_path, "1\nlinea_nueva\n").unwrap();

        let git = repo.git();
        let diff_unstaged = git.file_diff("inicio.txt", false).await.unwrap();
        let diff_str = String::from_utf8_lossy(&diff_unstaged);
        assert!(diff_str.contains("+linea_nueva"));

        // Stage the file
        git.stage(&["inicio.txt".to_string()]).await.unwrap();

        let diff_staged = git.file_diff("inicio.txt", true).await.unwrap();
        let diff_staged_str = String::from_utf8_lossy(&diff_staged);
        assert!(diff_staged_str.contains("+linea_nueva"));

        // Unstaged diff should now be empty
        let diff_after_stage = git.file_diff("inicio.txt", false).await.unwrap();
        assert!(diff_after_stage.is_empty());
    }

    #[tokio::test]
    async fn file_diff_untracked_shows_whole_content_as_added() {
        let repo = Repo::committed();
        let file_path = repo.dir.path().join("sin_seguir.txt");
        fs::write(&file_path, "primera linea\nsegunda linea\n").unwrap();

        let git = repo.git();
        let diff = git.file_diff("sin_seguir.txt", false).await.unwrap();
        let diff_str = String::from_utf8_lossy(&diff);
        assert!(diff_str.contains("+primera linea"));
        assert!(diff_str.contains("+segunda linea"));
    }

    #[tokio::test]
    async fn log_ordering_and_pagination() {
        let repo = Repo::committed();
        let git = repo.git();

        // Second commit
        fs::write(repo.dir.path().join("segundo.txt"), "2").unwrap();
        git.stage(&["segundo.txt".to_string()]).await.unwrap();
        git.commit("segundo commit").await.unwrap();

        // Log of 2 commits
        let commits = git.log(10, 0).await.unwrap();
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].asunto, "segundo commit");
        assert_eq!(commits[1].asunto, "inicio");
        assert!(commits[0].fecha_ms > 0);

        // Skip 1
        let commits_skip = git.log(10, 1).await.unwrap();
        assert_eq!(commits_skip.len(), 1);
        assert_eq!(commits_skip[0].asunto, "inicio");
    }

    #[tokio::test]
    async fn log_empty_repo_returns_empty_list() {
        let repo = Repo::empty();
        let git = repo.git();
        let commits = git.log(10, 0).await.unwrap();
        assert!(commits.is_empty());
    }

    #[tokio::test]
    async fn create_branch_switches_and_back() {
        let repo = Repo::committed();
        let git = repo.git();
        assert_eq!(git.current_branch().await.unwrap().as_deref(), Some("main"));

        git.create_branch("feature/prueba").await.unwrap();
        assert_eq!(
            git.current_branch().await.unwrap().as_deref(),
            Some("feature/prueba")
        );

        git.switch("main").await.unwrap();
        assert_eq!(git.current_branch().await.unwrap().as_deref(), Some("main"));
    }

    #[tokio::test]
    async fn invalid_branch_name_does_not_call_git() {
        let repo = Repo::committed();
        let git = repo.git();

        let invalid = ["", "-x", "/x", "x/", "a..b", "a//b", "x.lock"];
        for bad in invalid {
            match git.switch(bad).await {
                Err(GitError::Failed(msg)) => {
                    assert_eq!(msg, "nombre de rama no válido", "bad: {bad}")
                }
                other => panic!("switch: esperaba fallo para '{bad}', obtuve {other:?}"),
            }
            match git.create_branch(bad).await {
                Err(GitError::Failed(msg)) => {
                    assert_eq!(msg, "nombre de rama no válido", "bad: {bad}")
                }
                other => panic!("create_branch: esperaba fallo para '{bad}', obtuve {other:?}"),
            }
        }
    }

    #[tokio::test]
    async fn switch_with_conflicting_change_fails_and_keeps_file_intact() {
        let repo = Repo::committed();
        let git = repo.git();
        let file_path = repo.dir.path().join("inicio.txt");

        git.create_branch("feature").await.unwrap();
        fs::write(&file_path, "feature content\n").unwrap();
        git.stage(&["inicio.txt".to_string()]).await.unwrap();
        git.commit("feature commit").await.unwrap();

        git.switch("main").await.unwrap();
        fs::write(&file_path, "dirty main content\n").unwrap();

        let err = git.switch("feature").await.unwrap_err();
        match err {
            GitError::Failed(msg) => assert!(!msg.is_empty()),
            other => panic!("esperaba GitError::Failed, obtuve {other:?}"),
        }

        assert_eq!(
            fs::read_to_string(&file_path).unwrap(),
            "dirty main content\n"
        );
        assert_eq!(git.current_branch().await.unwrap().as_deref(), Some("main"));
    }

    #[tokio::test]
    async fn stash_push_cleans_tree_and_pop_restores_and_empties_list() {
        let repo = Repo::committed();
        let git = repo.git();
        let inicio_path = repo.dir.path().join("inicio.txt");
        let untracked_path = repo.dir.path().join("sin_seguir.txt");

        fs::write(&inicio_path, "modificado\n").unwrap();
        fs::write(&untracked_path, "nuevo archivo\n").unwrap();

        git.stash_push("mi stash guardado").await.unwrap();

        let st_clean = git.status().await.unwrap();
        assert!(st_clean.archivos.is_empty());

        let list = git.stashes().await.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].indice, 0);
        assert!(list[0].mensaje.contains("mi stash guardado"));

        git.stash_pop(0).await.unwrap();

        let list_after = git.stashes().await.unwrap();
        assert!(list_after.is_empty());

        assert_eq!(
            fs::read_to_string(&inicio_path)
                .unwrap()
                .replace("\r\n", "\n"),
            "modificado\n"
        );
        assert_eq!(
            fs::read_to_string(&untracked_path)
                .unwrap()
                .replace("\r\n", "\n"),
            "nuevo archivo\n"
        );
    }

    #[tokio::test]
    async fn staged_diff_cases() {
        let repo = Repo::committed();
        let git = repo.git();

        // 1. Nada preparado da vacío y no recortado
        let (empty_diff, trunc) = git.staged_diff(1000).await.unwrap();
        assert!(empty_diff.is_empty());
        assert!(!trunc);

        // 2. Algo preparado
        let file_path = repo.dir.path().join("nuevo.txt");
        fs::write(&file_path, "primera linea\nsegunda linea\n").unwrap();
        git.stage(&["nuevo.txt".to_string()]).await.unwrap();

        let (full_diff, trunc) = git.staged_diff(10000).await.unwrap();
        assert!(!full_diff.is_empty());
        assert!(!trunc);
        let text = String::from_utf8_lossy(&full_diff);
        assert!(text.contains("nuevo.txt"));
        assert!(text.contains("+primera linea"));

        // 3. Corte cuando max_bytes es menor que la longitud del diff
        let (cut_diff, trunc) = git.staged_diff(20).await.unwrap();
        assert_eq!(cut_diff.len(), 20);
        assert!(trunc);
    }
}
