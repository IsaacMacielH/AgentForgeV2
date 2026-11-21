//! Ramas y worktrees: listar, crear, quitar, ver los commits de ventaja y traerlos con `cherry-pick`.
//!
//! Todo pasa por `Git::run` o `Git::raw`, que neutralizan la configuración del repositorio.

use std::path::Path;

use af_core::model::{CommitGit, RamaGit, WorktreeGit};

use crate::git::{Git, GitError, Result};

/// Si `name` vale como nombre de rama nueva: de 1 a 100 caracteres; solo letras ASCII, cifras, `/`, `-`, `_` y `.`;
/// no empieza por `-` ni por `/`, no acaba en `/` ni en `.lock`, y no contiene `..` ni `//`.
#[must_use]
pub fn valid_branch_name(name: &str) -> bool {
    (1..=100).contains(&name.len())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'))
        && !name.starts_with('-')
        && !name.starts_with('/')
        && !name.ends_with('/')
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
}

/// Lo que una carpeta tiene sin confirmar: lo preparado, lo no preparado y los archivos sin seguir.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SinConfirmar {
    /// El parche de lo preparado (`diff --binary --cached`).
    pub preparado: Vec<u8>,
    /// El parche de lo no preparado (`diff --binary`).
    pub sin_preparar: Vec<u8>,
    /// Ruta relativa con `/` y su contenido.
    pub sin_seguir: Vec<(String, Vec<u8>)>,
}

/// Lo máximo que suman los archivos sin seguir que se copian a un worktree.
const MAX_UNTRACKED_BYTES: u64 = 64 * 1024 * 1024;

impl Git {
    /// Las ramas locales y remotas. Las locales primero; dentro de cada grupo, por nombre.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn branches(&self) -> Result<Vec<RamaGit>> {
        let output = self
            .run(
                &[
                    "for-each-ref",
                    "--format=%(refname)%00%(HEAD)",
                    "refs/heads",
                    "refs/remotes",
                ],
                None,
            )
            .await?;
        Ok(parse_branches(&String::from_utf8_lossy(&output)))
    }

    /// La rama actual; `None` en un commit suelto.
    ///
    /// # Errors
    ///
    /// Si Git no se puede ejecutar.
    pub async fn current_branch(&self) -> Result<Option<String>> {
        let output = self
            .raw(&["symbolic-ref", "--short", "-q", "HEAD"], None)
            .await?;
        if !output.status.success() {
            return Ok(None);
        }
        let name = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        Ok((!name.is_empty()).then_some(name))
    }

    /// El upstream de la rama indicada o de `HEAD`. `None` si no tiene upstream o no es una rama.
    ///
    /// # Errors
    ///
    /// Si Git no se puede ejecutar.
    pub async fn upstream(&self, branch: Option<&str>) -> Result<Option<String>> {
        let arg = match branch {
            Some(b) => format!("{b}@{{upstream}}"),
            None => "@{upstream}".to_string(),
        };
        let output = self.raw(&["rev-parse", "--abbrev-ref", &arg], None).await?;
        if output.status.success() {
            let name = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            Ok((!name.is_empty()).then_some(name))
        } else {
            Ok(None)
        }
    }

    /// Los worktrees del repositorio. El primero es el principal.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn worktrees(&self) -> Result<Vec<WorktreeGit>> {
        let output = self.run(&["worktree", "list", "--porcelain"], None).await?;
        Ok(parse_worktrees(&String::from_utf8_lossy(&output)))
    }

    /// Crea un worktree. Con `new`, crea la rama `branch` desde `base` (o desde `HEAD`); sin `new`, usa la rama `branch` que ya existe.
    ///
    /// # Errors
    ///
    /// `GitError::Failed` sin llamar a Git si la rama nueva no tiene un nombre válido, o si la base o la
    /// rama existente empiezan por `-`. Si no, si Git falla.
    pub async fn add_worktree_at(
        &self,
        path: &Path,
        branch: &str,
        new: bool,
        base: Option<&str>,
    ) -> Result<()> {
        if (new && !valid_branch_name(branch)) || branch.starts_with('-') {
            return Err(GitError::Failed("nombre de rama no válido".into()));
        }
        if base.is_some_and(|base| base.starts_with('-')) {
            return Err(GitError::Failed("base no válida".into()));
        }
        let path = path.to_string_lossy();
        let args = if new {
            vec![
                "worktree",
                "add",
                "-q",
                "-b",
                branch,
                "--",
                &path,
                base.unwrap_or("HEAD"),
            ]
        } else {
            vec!["worktree", "add", "-q", "--", &path, branch]
        };
        self.run(&args, None).await.map(|_| ())
    }

    /// Quita un worktree. Sin `force`, Git se niega si tiene cambios.
    ///
    /// # Errors
    ///
    /// Si Git falla o se niega.
    pub async fn remove_worktree(&self, path: &Path, force: bool) -> Result<()> {
        let path = path.to_string_lossy();
        let mut args = vec!["worktree", "remove"];
        if force {
            args.push("--force");
        }
        args.extend(["--", &path]);
        self.run(&args, None).await.map(|_| ())
    }

    /// Lo que esta carpeta tiene sin confirmar. Un enlace simbólico, o algo que no es un archivo normal,
    /// se salta.
    ///
    /// # Errors
    ///
    /// Si Git falla, si no se puede leer un archivo, o si los archivos sin seguir suman más de 64 MiB.
    pub async fn uncommitted(&self) -> Result<SinConfirmar> {
        let preparado = self.run(&["diff", "--binary", "--cached"], None).await?;
        let sin_preparar = self.run(&["diff", "--binary"], None).await?;
        let listed = self
            .run(&["ls-files", "--others", "--exclude-standard", "-z"], None)
            .await?;
        let mut sin_seguir = Vec::new();
        let mut total: u64 = 0;
        for name in listed.split(|byte| *byte == 0).filter(|n| !n.is_empty()) {
            let name = String::from_utf8_lossy(name).into_owned();
            let path = self
                .cwd()
                .join(name.replace('/', std::path::MAIN_SEPARATOR_STR));
            let Ok(meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            total += meta.len();
            if total > MAX_UNTRACKED_BYTES {
                return Err(GitError::Failed(
                    "hay más de 64 MiB de archivos sin seguir".into(),
                ));
            }
            sin_seguir.push((name, std::fs::read(&path)?));
        }
        Ok(SinConfirmar {
            preparado,
            sin_preparar,
            sin_seguir,
        })
    }

    /// Repite en esta carpeta lo que otra tenía sin confirmar.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("ruta no válida")`, sin escribir nada, si un archivo sin seguir tiene una ruta
    /// absoluta o con `..`. Si no, si Git o el disco fallan.
    pub async fn apply_uncommitted(&self, cambios: &SinConfirmar) -> Result<()> {
        for (name, _) in &cambios.sin_seguir {
            let bad = name.is_empty()
                || name.starts_with(['/', '\\'])
                || name.contains(':')
                || name.split(['/', '\\']).any(|part| part == "..");
            if bad {
                return Err(GitError::Failed("ruta no válida".into()));
            }
        }
        if !cambios.preparado.is_empty() {
            self.run_with_stdin(&["apply", "--index", "--binary"], &cambios.preparado)
                .await?;
        }
        if !cambios.sin_preparar.is_empty() {
            self.run_with_stdin(&["apply", "--binary"], &cambios.sin_preparar)
                .await?;
        }
        for (name, content) in &cambios.sin_seguir {
            let path = self
                .cwd()
                .join(name.replace('/', std::path::MAIN_SEPARATOR_STR));
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(path, content)?;
        }
        Ok(())
    }

    /// Borra una rama: con `-d`, solo si está fusionada; con `force`, con `-D`.
    ///
    /// # Errors
    ///
    /// `GitError::Failed` sin llamar a Git si el nombre no vale. Si no, si Git se niega.
    pub async fn delete_branch(&self, name: &str, force: bool) -> Result<()> {
        if !valid_branch_name(name) {
            return Err(GitError::Failed("nombre de rama no válido".into()));
        }
        let flag = if force { "-D" } else { "-d" };
        self.run(&["branch", flag, "--", name], None)
            .await
            .map(|_| ())
    }

    /// Hay cambios sin confirmar o archivos sin seguir en esta carpeta.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn is_dirty(&self) -> Result<bool> {
        let output = self.run(&["status", "--porcelain"], None).await?;
        Ok(!output.iter().all(u8::is_ascii_whitespace))
    }

    /// El hash completo del commit de `HEAD`, sin espacios (AH-24).
    ///
    /// # Errors
    ///
    /// Si Git falla, por ejemplo en un repositorio sin commits.
    pub async fn head_commit(&self) -> Result<String> {
        let output = self.run(&["rev-parse", "HEAD"], None).await?;
        Ok(String::from_utf8_lossy(&output).trim().to_owned())
    }

    /// Los commits de `HEAD` que no están en `base`, del más antiguo al más reciente. Como mucho 200.
    ///
    /// No cuenta los que ya tienen en `base` una copia con los mismos cambios: tras `cherry_pick`, las
    /// copias tienen otro hash, y sin eso los mismos commits seguirían saliendo (OC-38, 2026-11-14).
    ///
    /// # Errors
    ///
    /// `GitError::Failed` sin llamar a Git si `base` está vacía o empieza por `-`. Si no, si Git falla o
    /// su salida no se entiende.
    pub async fn commits_ahead(&self, base: &str) -> Result<Vec<CommitGit>> {
        if base.is_empty() || base.starts_with('-') {
            return Err(GitError::Failed("base no válida".into()));
        }
        let range = format!("{base}...HEAD");
        let output = self
            .run(
                &[
                    "log",
                    "--reverse",
                    "--cherry-pick",
                    "--right-only",
                    "--max-count=200",
                    "--format=%H%x00%s%x00%an%x00%at",
                    &range,
                ],
                None,
            )
            .await?;
        parse_commits(&String::from_utf8_lossy(&output))
    }

    /// Trae esos commits, en orden, a la rama actual de esta carpeta. Si hay conflicto, lo deshace y devuelve `GitError::Failed` con los archivos en conflicto.
    ///
    /// # Errors
    ///
    /// `GitError::Failed("hash no válido")` sin llamar a Git si un hash no son 40 caracteres hexadecimales;
    /// `GitError::Failed("conflicto en: …")` si hubo conflicto, ya deshecho; o el error de Git.
    pub async fn cherry_pick(&self, hashes: &[String]) -> Result<()> {
        if hashes.is_empty() {
            return Ok(());
        }
        if !hashes.iter().all(|hash| is_full_hash(hash)) {
            return Err(GitError::Failed("hash no válido".into()));
        }
        let mut args = vec!["cherry-pick"];
        args.extend(hashes.iter().map(String::as_str));
        let Err(error) = self.run(&args, None).await else {
            return Ok(());
        };
        let conflicts: Vec<String> = self
            .run(&["diff", "--name-only", "--diff-filter=U"], None)
            .await
            .map(|output| {
                String::from_utf8_lossy(&output)
                    .lines()
                    .map(str::trim)
                    .filter(|line| !line.is_empty())
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        // Puede que no haya nada que deshacer: su resultado no importa.
        let _ = self.raw(&["cherry-pick", "--abort"], None).await;
        if conflicts.is_empty() {
            return Err(error);
        }
        Err(GitError::Failed(format!(
            "conflicto en: {}",
            conflicts.join(", ")
        )))
    }
}

/// Un hash completo de SHA-1: 40 caracteres hexadecimales.
fn is_full_hash(text: &str) -> bool {
    text.len() == 40 && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Las líneas `<hash>\0<asunto>\0<autor>\0<segundos>` de `log`.
pub(crate) fn parse_commits(text: &str) -> Result<Vec<CommitGit>> {
    text.lines()
        .map(|line| line.trim_end_matches('\r'))
        .filter(|line| !line.is_empty())
        .map(|line| {
            let mut fields = line.splitn(4, '\0');
            let (Some(hash), Some(asunto), Some(autor), Some(seconds)) =
                (fields.next(), fields.next(), fields.next(), fields.next())
            else {
                return Err(GitError::Parse(format!("commit: {line}")));
            };
            let seconds: u64 = seconds
                .trim()
                .parse()
                .map_err(|_| GitError::Parse(format!("fecha: {line}")))?;
            if !is_full_hash(hash) {
                return Err(GitError::Parse(format!("hash: {line}")));
            }
            Ok(CommitGit {
                hash: hash.to_owned(),
                asunto: asunto.to_owned(),
                autor: autor.to_owned(),
                fecha_ms: seconds.saturating_mul(1000),
            })
        })
        .collect()
}

/// Las líneas `<refname>\0<HEAD>` de `for-each-ref`, en ramas: locales primero y por nombre.
fn parse_branches(text: &str) -> Vec<RamaGit> {
    let mut branches: Vec<RamaGit> = text
        .lines()
        .filter_map(|line| {
            let (reference, head) = line.split_once('\0').unwrap_or((line, ""));
            let (nombre, remota) = if let Some(local) = reference.strip_prefix("refs/heads/") {
                (local, false)
            } else {
                (reference.strip_prefix("refs/remotes/")?, true)
            };
            if nombre.is_empty() || nombre.ends_with("/HEAD") {
                return None;
            }
            Some(RamaGit {
                nombre: nombre.to_owned(),
                actual: head.trim() == "*",
                remota,
            })
        })
        .collect();
    branches.sort_by(|a, b| {
        a.remota
            .cmp(&b.remota)
            .then_with(|| a.nombre.cmp(&b.nombre))
    });
    branches
}

/// Los bloques de `worktree list --porcelain`. El primero es el principal.
fn parse_worktrees(text: &str) -> Vec<WorktreeGit> {
    let mut worktrees: Vec<WorktreeGit> = Vec::new();
    let mut current: Option<WorktreeGit> = None;
    for line in text.lines().map(|line| line.trim_end_matches('\r')) {
        if line.is_empty() {
            worktrees.extend(current.take());
        } else if let Some(ruta) = line.strip_prefix("worktree ") {
            worktrees.extend(current.take());
            current = Some(WorktreeGit {
                ruta: ruta.to_owned(),
                rama: None,
                principal: false,
            });
        } else if let (Some(worktree), Some(rama)) =
            (current.as_mut(), line.strip_prefix("branch refs/heads/"))
        {
            worktree.rama = Some(rama.to_owned());
        }
    }
    worktrees.extend(current);
    if let Some(first) = worktrees.first_mut() {
        first.principal = true;
    }
    worktrees
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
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
        /// Un repositorio con un commit en la rama `main`.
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

        fn git(&self) -> Git {
            self.git_at(self.dir.path())
        }

        fn git_at(&self, at: &Path) -> Git {
            Git::new(at, self.data.path()).unwrap()
        }
    }

    #[test]
    fn branch_names_are_validated() {
        for good in ["fix/login", "v1.2", "a_b-c"] {
            assert!(valid_branch_name(good), "{good}");
        }
        let long = "a".repeat(101);
        for bad in [
            "",
            "-x",
            "/x",
            "x/",
            "a..b",
            "a//b",
            "x.lock",
            "con espacio",
            "ñ",
            long.as_str(),
        ] {
            assert!(!valid_branch_name(bad), "{bad}");
        }
        assert!(valid_branch_name(&"a".repeat(100)));
    }

    #[test]
    fn branches_are_parsed_locals_first_and_by_name() {
        let text = "refs/remotes/origin/HEAD\0 \nrefs/remotes/origin/main\0 \nrefs/heads/zeta\0 \nrefs/heads/main\0*\nrefs/remotes/origin/alfa\0 \nrefs/tags/v1\0 \n";
        assert_eq!(
            parse_branches(text),
            vec![
                RamaGit {
                    nombre: "main".into(),
                    actual: true,
                    remota: false,
                },
                RamaGit {
                    nombre: "zeta".into(),
                    actual: false,
                    remota: false,
                },
                RamaGit {
                    nombre: "origin/alfa".into(),
                    actual: false,
                    remota: true,
                },
                RamaGit {
                    nombre: "origin/main".into(),
                    actual: false,
                    remota: true,
                },
            ]
        );
        assert!(parse_branches("").is_empty());
    }

    #[test]
    fn worktrees_are_parsed_and_the_first_is_the_main_one() {
        let text = "worktree D:/repo\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n\nworktree D:/otro/sitio con espacio\nHEAD 2222222222222222222222222222222222222222\nbranch refs/heads/fix/login\nlocked\n\nworktree D:/suelto\nHEAD 3333333333333333333333333333333333333333\ndetached\n\n";
        assert_eq!(
            parse_worktrees(text),
            vec![
                WorktreeGit {
                    ruta: "D:/repo".into(),
                    rama: Some("main".into()),
                    principal: true,
                },
                WorktreeGit {
                    ruta: "D:/otro/sitio con espacio".into(),
                    rama: Some("fix/login".into()),
                    principal: false,
                },
                WorktreeGit {
                    ruta: "D:/suelto".into(),
                    rama: None,
                    principal: false,
                },
            ]
        );
        // Sin la línea en blanco final también vale.
        assert_eq!(
            parse_worktrees("worktree /r\r\nbranch refs/heads/main\r\n").len(),
            1
        );
        assert!(parse_worktrees("").is_empty());
    }

    #[tokio::test]
    async fn a_new_repository_has_main_as_current_and_gets_dirty() {
        let repo = Repo::committed();
        let git = repo.git();
        plain(
            repo.dir.path(),
            &["update-ref", "refs/remotes/origin/main", "HEAD"],
        );
        assert_eq!(
            git.branches().await.unwrap(),
            vec![
                RamaGit {
                    nombre: "main".into(),
                    actual: true,
                    remota: false,
                },
                RamaGit {
                    nombre: "origin/main".into(),
                    actual: false,
                    remota: true,
                },
            ]
        );
        assert_eq!(git.current_branch().await.unwrap().as_deref(), Some("main"));
        let worktrees = git.worktrees().await.unwrap();
        assert_eq!(worktrees.len(), 1);
        assert!(worktrees[0].principal);
        assert_eq!(worktrees[0].rama.as_deref(), Some("main"));
        assert!(same_folder(&worktrees[0].ruta, repo.dir.path()));

        assert!(!git.is_dirty().await.unwrap());
        fs::write(repo.dir.path().join("nuevo.txt"), "x").unwrap();
        assert!(git.is_dirty().await.unwrap());
    }

    #[tokio::test]
    async fn a_detached_head_has_no_current_branch() {
        let repo = Repo::committed();
        plain(repo.dir.path(), &["checkout", "-q", "--detach"]);
        let git = repo.git();
        assert_eq!(git.current_branch().await.unwrap(), None);
        assert_eq!(git.worktrees().await.unwrap()[0].rama, None);
    }

    #[tokio::test]
    async fn upstream_reports_configured_remote_or_none() {
        let repo = Repo::committed();
        let git = repo.git();
        assert_eq!(git.upstream(None).await.unwrap(), None);

        plain(
            repo.dir.path(),
            &[
                "config",
                "remote.origin.url",
                "https://example.com/repo.git",
            ],
        );
        plain(
            repo.dir.path(),
            &[
                "config",
                "remote.origin.fetch",
                "+refs/heads/*:refs/remotes/origin/*",
            ],
        );
        plain(
            repo.dir.path(),
            &["update-ref", "refs/remotes/origin/main", "HEAD"],
        );
        plain(
            repo.dir.path(),
            &["branch", "--set-upstream-to", "origin/main", "main"],
        );
        assert_eq!(
            git.upstream(None).await.unwrap().as_deref(),
            Some("origin/main")
        );
        assert_eq!(
            git.upstream(Some("main")).await.unwrap().as_deref(),
            Some("origin/main")
        );
    }

    fn failure(result: Result<()>) -> String {
        match result {
            Err(GitError::Failed(message)) => message,
            other => panic!("{other:?}"),
        }
    }

    #[tokio::test]
    async fn a_worktree_on_a_new_branch_from_head() {
        let repo = Repo::committed();
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        let git = repo.git();
        git.add_worktree_at(&path, "fix/login", true, None)
            .await
            .unwrap();
        assert!(path.join("inicio.txt").is_file());
        let there = repo.git_at(&path);
        assert_eq!(
            there.current_branch().await.unwrap().as_deref(),
            Some("fix/login")
        );
        let worktrees = git.worktrees().await.unwrap();
        assert_eq!(worktrees.len(), 2);
        assert!(worktrees[0].principal && !worktrees[1].principal);
        assert!(same_folder(&worktrees[0].ruta, repo.dir.path()));
        assert!(same_folder(&worktrees[1].ruta, &path));
        assert_eq!(worktrees[1].rama.as_deref(), Some("fix/login"));
        assert!(
            git.branches()
                .await
                .unwrap()
                .iter()
                .any(|rama| rama.nombre == "fix/login" && !rama.actual)
        );
    }

    #[tokio::test]
    async fn a_worktree_on_a_new_branch_from_a_base() {
        let repo = Repo::committed();
        let dir = repo.dir.path();
        plain(dir, &["checkout", "-q", "-b", "otra"]);
        fs::write(dir.join("de-otra.txt"), "x").unwrap();
        plain(dir, &["add", "-A"]);
        plain(dir, &["commit", "-qm", "en otra"]);
        plain(dir, &["checkout", "-q", "main"]);
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        repo.git()
            .add_worktree_at(&path, "desde-otra", true, Some("otra"))
            .await
            .unwrap();
        assert!(path.join("de-otra.txt").is_file());
        assert!(!dir.join("de-otra.txt").exists());
    }

    #[tokio::test]
    async fn a_worktree_on_an_existing_branch() {
        let repo = Repo::committed();
        plain(repo.dir.path(), &["branch", "existente"]);
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        repo.git()
            .add_worktree_at(&path, "existente", false, None)
            .await
            .unwrap();
        assert_eq!(
            repo.git_at(&path)
                .current_branch()
                .await
                .unwrap()
                .as_deref(),
            Some("existente")
        );
    }

    #[tokio::test]
    async fn bad_names_are_rejected_without_calling_git() {
        let repo = Repo::committed();
        let mut git = repo.git();
        // Con plazo cero, cualquier llamada a Git daría `Timeout`.
        git.timeout = std::time::Duration::ZERO;
        let path = repo.dir.path().join("arbol");
        for (branch, new, base) in [
            ("con espacio", true, None),
            ("-x", true, None),
            ("-x", false, None),
            ("bien", true, Some("-mal")),
        ] {
            let message = failure(git.add_worktree_at(&path, branch, new, base).await);
            assert!(message.contains("no válid"), "{message}");
        }
        assert!(!path.exists());
    }

    #[tokio::test]
    async fn removing_a_clean_worktree_and_a_dirty_one() {
        let repo = Repo::committed();
        let git = repo.git();
        let place = tempfile::tempdir().unwrap();
        let clean = place.path().join("limpio");
        let dirty = place.path().join("sucio");
        git.add_worktree_at(&clean, "limpio", true, None)
            .await
            .unwrap();
        git.add_worktree_at(&dirty, "sucio", true, None)
            .await
            .unwrap();
        assert_eq!(git.worktrees().await.unwrap().len(), 3);

        git.remove_worktree(&clean, false).await.unwrap();
        assert!(!clean.exists());

        fs::write(dirty.join("cambio.txt"), "x").unwrap();
        assert!(repo.git_at(&dirty).is_dirty().await.unwrap());
        failure(git.remove_worktree(&dirty, false).await);
        assert!(dirty.join("cambio.txt").is_file());
        git.remove_worktree(&dirty, true).await.unwrap();
        assert!(!dirty.exists());
        assert_eq!(git.worktrees().await.unwrap().len(), 1);
    }

    #[test]
    fn commits_are_parsed() {
        let hash = "a".repeat(40);
        let text = format!("{hash}\0arregla: el login\0Ana María\01700000000\n");
        assert_eq!(
            parse_commits(&text).unwrap(),
            vec![CommitGit {
                hash: hash.clone(),
                asunto: "arregla: el login".into(),
                autor: "Ana María".into(),
                fecha_ms: 1_700_000_000_000,
            }]
        );
        assert!(parse_commits("").unwrap().is_empty());
        assert!(matches!(parse_commits("roto\n"), Err(GitError::Parse(_))));
        assert!(matches!(
            parse_commits(&format!("{hash}\0a\0b\0ayer\n")),
            Err(GitError::Parse(_))
        ));
    }

    /// Commitea `file` con `text` en la carpeta `at`.
    fn commit_file(at: &Path, file: &str, text: &str, message: &str) {
        fs::write(at.join(file), text).unwrap();
        plain(at, &["add", "-A"]);
        plain(at, &["commit", "-qm", message]);
    }

    #[tokio::test]
    async fn head_commit_is_a_full_hash() {
        let repo = Repo::committed();
        let head = repo.git().head_commit().await.unwrap();
        assert_eq!(head.len(), 40);
        assert!(head.chars().all(|c| c.is_ascii_hexdigit()), "{head}");
    }

    #[tokio::test]
    async fn commits_ahead_are_listed_in_order_and_cherry_picked() {
        let repo = Repo::committed();
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        let main = repo.git();
        main.add_worktree_at(&path, "trabajo", true, None)
            .await
            .unwrap();
        commit_file(&path, "uno.txt", "1", "primero");
        commit_file(&path, "dos.txt", "2", "segundo");
        let there = repo.git_at(&path);

        let commits = there.commits_ahead("main").await.unwrap();
        let subjects: Vec<&str> = commits
            .iter()
            .map(|commit| commit.asunto.as_str())
            .collect();
        assert_eq!(subjects, ["primero", "segundo"]);
        assert!(commits.iter().all(|commit| commit.autor == "Prueba"
            && is_full_hash(&commit.hash)
            && commit.fecha_ms > 0));
        assert!(main.commits_ahead("trabajo").await.unwrap().is_empty());

        let hashes: Vec<String> = commits.into_iter().map(|commit| commit.hash).collect();
        main.cherry_pick(&hashes).await.unwrap();
        let dir = repo.dir.path();
        assert_eq!(fs::read_to_string(dir.join("uno.txt")).unwrap(), "1");
        assert_eq!(fs::read_to_string(dir.join("dos.txt")).unwrap(), "2");
        assert!(!main.is_dirty().await.unwrap());
        assert_eq!(
            main.current_branch().await.unwrap().as_deref(),
            Some("main")
        );
        let log = plain(dir, &["log", "--format=%s"]);
        assert_eq!(
            log.lines().collect::<Vec<_>>(),
            ["segundo", "primero", "inicio"]
        );
    }

    #[tokio::test]
    async fn cherry_picked_commits_are_no_longer_ahead() {
        let repo = Repo::committed();
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        let main = repo.git();
        main.add_worktree_at(&path, "trabajo", true, None)
            .await
            .unwrap();
        commit_file(&path, "uno.txt", "1", "primero");
        commit_file(&path, "dos.txt", "2", "segundo");
        // Con main por delante, las copias tienen a la fuerza otro hash.
        commit_file(repo.dir.path(), "otro.txt", "x", "en main");
        let there = repo.git_at(&path);
        let hashes: Vec<String> = there
            .commits_ahead("main")
            .await
            .unwrap()
            .into_iter()
            .map(|commit| commit.hash)
            .collect();
        assert_eq!(hashes.len(), 2);

        main.cherry_pick(&hashes).await.unwrap();
        let picked = plain(repo.dir.path(), &["rev-parse", "HEAD"]);
        assert!(!hashes.contains(&picked.trim().to_owned()));
        assert!(there.commits_ahead("main").await.unwrap().is_empty());

        // Un commit nuevo en la rama sí sale.
        commit_file(&path, "tres.txt", "3", "tercero");
        let commits = there.commits_ahead("main").await.unwrap();
        let subjects: Vec<&str> = commits
            .iter()
            .map(|commit| commit.asunto.as_str())
            .collect();
        assert_eq!(subjects, ["tercero"]);
    }

    #[tokio::test]
    async fn a_conflicting_cherry_pick_is_undone_and_names_the_file() {
        let repo = Repo::committed();
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        let main = repo.git();
        main.add_worktree_at(&path, "trabajo", true, None)
            .await
            .unwrap();
        commit_file(&path, "limpio.txt", "x", "sin conflicto");
        commit_file(&path, "inicio.txt", "desde la rama", "en la rama");
        let dir = repo.dir.path();
        commit_file(dir, "inicio.txt", "desde main", "en main");
        let before = plain(dir, &["rev-parse", "HEAD"]);

        let hashes: Vec<String> = repo
            .git_at(&path)
            .commits_ahead("main")
            .await
            .unwrap()
            .into_iter()
            .map(|commit| commit.hash)
            .collect();
        assert_eq!(hashes.len(), 2);
        assert_eq!(
            failure(main.cherry_pick(&hashes).await),
            "conflicto en: inicio.txt"
        );
        assert!(!main.is_dirty().await.unwrap());
        assert_eq!(plain(dir, &["rev-parse", "HEAD"]), before);
        assert!(!dir.join("limpio.txt").exists());
        assert_eq!(
            fs::read_to_string(dir.join("inicio.txt")).unwrap(),
            "desde main"
        );
    }

    #[tokio::test]
    async fn an_empty_list_or_a_bad_hash_does_not_call_git() {
        let repo = Repo::committed();
        let mut git = repo.git();
        // Con plazo cero, cualquier llamada a Git daría `Timeout`.
        git.timeout = std::time::Duration::ZERO;
        git.cherry_pick(&[]).await.unwrap();
        for bad in [
            "z".repeat(40),
            "abc123".to_owned(),
            format!("-{}", "a".repeat(39)),
        ] {
            assert_eq!(failure(git.cherry_pick(&[bad]).await), "hash no válido");
        }
        assert!(matches!(
            git.commits_ahead("--all").await,
            Err(GitError::Failed(_))
        ));
    }

    /// Las dos rutas son la misma carpeta, aunque Git las escriba con `/`.
    fn same_folder(git_path: &str, path: &Path) -> bool {
        fs::canonicalize(git_path).unwrap() == fs::canonicalize(path).unwrap()
    }

    /// Un repositorio con un archivo preparado, uno modificado sin preparar, uno sin seguir en una
    /// subcarpeta y uno binario.
    fn dirty_repo() -> Repo {
        let repo = Repo::committed();
        let dir = repo.dir.path();
        fs::write(dir.join("fijo.txt"), "a\n").unwrap();
        fs::write(dir.join("preparado.txt"), "p0\n").unwrap();
        plain(dir, &["add", "-A"]);
        plain(dir, &["commit", "-qm", "base"]);
        fs::write(dir.join("preparado.txt"), "p1\n").unwrap();
        plain(dir, &["add", "preparado.txt"]);
        fs::write(dir.join("fijo.txt"), "a\nb\n").unwrap();
        fs::create_dir_all(dir.join("sub/hondo")).unwrap();
        fs::write(dir.join("sub/hondo/nuevo.txt"), "nuevo").unwrap();
        fs::write(dir.join("dato.bin"), [0u8, 159, 146, 150, 0, 255]).unwrap();
        repo
    }

    #[tokio::test]
    async fn uncommitted_changes_are_repeated_in_a_new_worktree() {
        let repo = dirty_repo();
        let cambios = repo.git().uncommitted().await.unwrap();
        assert_eq!(cambios.sin_seguir.len(), 2);
        let place = tempfile::tempdir().unwrap();
        let path = place.path().join("arbol");
        repo.git()
            .add_worktree_at(&path, "ant/uno", true, None)
            .await
            .unwrap();
        let there = repo.git_at(&path);
        there.apply_uncommitted(&cambios).await.unwrap();
        assert_eq!(
            fs::read_to_string(path.join("preparado.txt"))
                .unwrap()
                .replace("\r\n", "\n"),
            "p1\n"
        );
        assert_eq!(
            fs::read_to_string(path.join("fijo.txt"))
                .unwrap()
                .replace("\r\n", "\n"),
            "a\nb\n"
        );
        assert_eq!(
            fs::read_to_string(path.join("sub/hondo/nuevo.txt")).unwrap(),
            "nuevo"
        );
        assert_eq!(
            fs::read(path.join("dato.bin")).unwrap(),
            [0u8, 159, 146, 150, 0, 255]
        );
        assert_eq!(
            plain(&path, &["diff", "--cached", "--name-only"]).trim(),
            "preparado.txt"
        );
        assert_eq!(plain(&path, &["diff", "--name-only"]).trim(), "fijo.txt");
        assert_eq!(there.uncommitted().await.unwrap(), cambios);
    }

    #[tokio::test]
    async fn without_changes_nothing_is_captured_or_touched() {
        let repo = Repo::committed();
        let cambios = repo.git().uncommitted().await.unwrap();
        assert_eq!(cambios, SinConfirmar::default());
        repo.git().apply_uncommitted(&cambios).await.unwrap();
        assert!(!repo.git().is_dirty().await.unwrap());
    }

    #[tokio::test]
    async fn ignored_files_are_not_copied() {
        let repo = Repo::committed();
        let dir = repo.dir.path();
        fs::write(dir.join(".gitignore"), "secreto.txt\n").unwrap();
        plain(dir, &["add", "-A"]);
        plain(dir, &["commit", "-qm", "ignorar"]);
        fs::write(dir.join("secreto.txt"), "x").unwrap();
        fs::write(dir.join("visible.txt"), "y").unwrap();
        let cambios = repo.git().uncommitted().await.unwrap();
        let names: Vec<&str> = cambios.sin_seguir.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["visible.txt"]);
    }

    #[tokio::test]
    async fn a_path_with_dots_is_refused_and_nothing_is_written() {
        let repo = Repo::committed();
        let cambios = SinConfirmar {
            sin_seguir: vec![
                ("bueno.txt".into(), b"1".to_vec()),
                ("../fuera.txt".into(), b"2".to_vec()),
            ],
            ..SinConfirmar::default()
        };
        let error = failure(repo.git().apply_uncommitted(&cambios).await);
        assert!(error.contains("ruta no válida"), "{error}");
        assert!(!repo.dir.path().join("bueno.txt").exists());
        assert!(!repo.dir.path().parent().unwrap().join("fuera.txt").exists());
    }

    #[tokio::test]
    async fn delete_branch_needs_force_for_an_unmerged_one() {
        let repo = Repo::committed();
        let git = repo.git();
        plain(repo.dir.path(), &["branch", "fusionada"]);
        git.delete_branch("fusionada", false).await.unwrap();
        plain(repo.dir.path(), &["checkout", "-q", "-b", "aparte"]);
        commit_file(repo.dir.path(), "otro.txt", "2", "otro");
        plain(repo.dir.path(), &["checkout", "-q", "main"]);
        assert!(git.delete_branch("aparte", false).await.is_err());
        git.delete_branch("aparte", true).await.unwrap();
        let error = failure(git.delete_branch("-x", true).await);
        assert!(error.contains("nombre de rama no válido"), "{error}");
    }
}
