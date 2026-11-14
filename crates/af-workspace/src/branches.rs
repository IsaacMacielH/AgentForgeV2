//! Ramas y worktrees: listar, crear, quitar, ver los commits de ventaja y traerlos con `cherry-pick`.
//!
//! Todo pasa por `Git::run` o `Git::raw`, que neutralizan la configuración del repositorio.

use std::path::Path;

use af_core::model::{RamaGit, WorktreeGit};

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

    /// Los worktrees del repositorio. El primero es el principal.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn worktrees(&self) -> Result<Vec<WorktreeGit>> {
        let output = self
            .run(&["worktree", "list", "--porcelain"], None)
            .await?;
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

    /// Hay cambios sin confirmar o archivos sin seguir en esta carpeta.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn is_dirty(&self) -> Result<bool> {
        let output = self.run(&["status", "--porcelain"], None).await?;
        Ok(!output.iter().all(u8::is_ascii_whitespace))
    }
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
    branches.sort_by(|a, b| a.remota.cmp(&b.remota).then_with(|| a.nombre.cmp(&b.nombre)));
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
        assert!(git
            .branches()
            .await
            .unwrap()
            .iter()
            .any(|rama| rama.nombre == "fix/login" && !rama.actual));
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
            repo.git_at(&path).current_branch().await.unwrap().as_deref(),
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

    /// Las dos rutas son la misma carpeta, aunque Git las escriba con `/`.
    fn same_folder(git_path: &str, path: &Path) -> bool {
        fs::canonicalize(git_path).unwrap() == fs::canonicalize(path).unwrap()
    }
}
