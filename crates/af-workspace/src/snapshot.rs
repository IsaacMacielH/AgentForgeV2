//! Snapshots por raíz. Un índice propio en la carpeta de datos, nunca el del usuario.
//!
//! No se siembra del índice del usuario: así no se heredan entradas filtradas (el problema de LFS que
//! V1 resolvía con `--renormalize`). El primero tarda más y los siguientes aprovechan su caché.
//!
//! Se guarda un ref a un árbol, no a un commit: no hace falta identidad y `git log --all` no cambia.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use crate::git::{Git, GitError, Result};

/// Un cambio entre dos snapshots.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    /// Archivo nuevo.
    Added,
    /// Archivo modificado.
    Modified,
    /// Archivo borrado.
    Deleted,
}

/// Un snapshot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    /// El árbol.
    pub tree: String,
    /// Lo que Git omitió, en frases.
    pub warnings: Vec<String>,
}

/// Los snapshots, en la carpeta de datos de la app.
#[derive(Debug, Clone)]
pub struct Snapshots {
    data_dir: PathBuf,
}

impl Snapshots {
    /// Usa esta carpeta. Debe estar fuera de las raíces.
    #[must_use]
    pub fn new(data_dir: &Path) -> Self {
        Self {
            data_dir: data_dir.to_owned(),
        }
    }

    fn index_of(&self, root: &Path) -> Result<PathBuf> {
        let mut hasher = DefaultHasher::new();
        root.to_string_lossy().to_lowercase().hash(&mut hasher);
        let dir = self
            .data_dir
            .join("indices")
            .join(format!("{:016x}", hasher.finish()));
        std::fs::create_dir_all(&dir)?;
        Ok(dir.join("index"))
    }

    /// Fotografía la raíz y guarda el árbol en `refs/agentforge/turnos/<turno>/<fase>`. Si `root` es una
    /// subcarpeta del repositorio, solo mira esa subcarpeta.
    ///
    /// # Errors
    ///
    /// Si Git falla. Entonces no se publica nada.
    pub async fn take(&self, git: &Git, root: &Path, turn: &str, phase: &str) -> Result<Snapshot> {
        let index = self.index_of(root)?;
        let added = git.raw(&["add", "-A", "--", "."], Some(&index)).await?;
        let stderr = String::from_utf8_lossy(&added.stderr).into_owned();
        if !added.status.success() {
            let _ = std::fs::remove_file(&index);
            return Err(GitError::Failed(stderr.trim().to_owned()));
        }
        let tree = git.run(&["write-tree"], Some(&index)).await?;
        let tree = String::from_utf8_lossy(&tree).trim().to_owned();
        if !is_object_id(&tree) {
            return Err(GitError::Parse(format!("árbol: {tree}")));
        }
        let reference = format!("refs/agentforge/turnos/{turn}/{phase}");
        git.run(&["update-ref", &reference, &tree], None).await?;
        Ok(Snapshot {
            tree,
            warnings: warnings(&stderr),
        })
    }

    /// Lo que cambió entre dos árboles, con rutas relativas a la raíz y `/` como separador.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn diff(
        &self,
        git: &Git,
        before: &str,
        after: &str,
    ) -> Result<Vec<(String, Change)>> {
        if !is_object_id(before) || !is_object_id(after) {
            return Err(GitError::Parse("árbol".into()));
        }
        let raw = git
            .run(
                &[
                    "diff-tree",
                    "-r",
                    "-z",
                    "--no-renames",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--name-status",
                    "--relative",
                    before,
                    after,
                ],
                None,
            )
            .await?;
        parse_name_status(&raw)
    }
}

impl Snapshots {
    /// El parche de un turno, con rutas relativas a la raíz.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn turn_patch(&self, git: &Git, turn: &str) -> Result<Vec<u8>> {
        let before = format!("refs/agentforge/turnos/{turn}/antes");
        let after = format!("refs/agentforge/turnos/{turn}/despues");
        git.run(
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--relative",
                &before,
                &after,
            ],
            None,
        )
        .await
    }

    /// Lo que no se ha confirmado, contra `HEAD`.
    ///
    /// # Errors
    ///
    /// Si Git falla.
    pub async fn head_patch(&self, git: &Git) -> Result<Vec<u8>> {
        git.run(
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--relative",
                "HEAD",
            ],
            None,
        )
        .await
    }
}

fn is_object_id(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn parse_name_status(raw: &[u8]) -> Result<Vec<(String, Change)>> {
    let mut changes = Vec::new();
    let mut tokens = raw.split(|byte| *byte == 0).filter(|part| !part.is_empty());
    while let Some(status) = tokens.next() {
        let path = tokens
            .next()
            .ok_or_else(|| GitError::Parse("cambio sin ruta".into()))?;
        let change = match status.first() {
            Some(b'A') => Change::Added,
            Some(b'D') => Change::Deleted,
            // Cambio de tipo o de modo: el archivo sigue ahí, distinto.
            _ => Change::Modified,
        };
        changes.push((String::from_utf8_lossy(path).into_owned(), change));
    }
    Ok(changes)
}

/// Lo que `git add` omite aunque salga bien. Debe verse en el resultado.
fn warnings(stderr: &str) -> Vec<String> {
    stderr
        .lines()
        .filter_map(|line| {
            if let Some(path) = line.strip_prefix("warning: adding embedded git repository: ") {
                Some(format!(
                    "{path} es otro repositorio: sus archivos no se atribuyen."
                ))
            } else if line.contains("Filename too long") || line.contains("File name too long") {
                Some(format!("Una ruta es demasiado larga: {line}"))
            } else if line.contains("could not open directory") {
                Some(format!("Una carpeta no se pudo leer: {line}"))
            } else {
                None
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::process::Command;

    use super::*;

    struct Repo {
        dir: tempfile::TempDir,
        data: tempfile::TempDir,
    }

    fn plain(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .current_dir(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@t"])
            .args(args)
            .output()
            .unwrap();
        assert!(output.status.success(), "{args:?}: {output:?}");
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    impl Repo {
        fn new() -> Self {
            let repo = Self {
                dir: tempfile::tempdir().unwrap(),
                data: tempfile::tempdir().unwrap(),
            };
            plain(repo.dir.path(), &["init", "-q"]);
            repo
        }

        fn committed() -> Self {
            let repo = Self::new();
            fs::write(repo.dir.path().join("viejo.txt"), "1").unwrap();
            fs::write(repo.dir.path().join("borrar.txt"), "1").unwrap();
            plain(repo.dir.path(), &["add", "-A"]);
            plain(repo.dir.path(), &["commit", "-qm", "inicio"]);
            repo
        }

        fn git(&self) -> Git {
            self.git_at(self.dir.path())
        }

        fn git_at(&self, at: &Path) -> Git {
            Git::new(at, self.data.path()).unwrap()
        }

        fn snapshots(&self) -> Snapshots {
            Snapshots::new(self.data.path())
        }

        /// Dos fotos, con `change` entre medias.
        async fn around(&self, at: &Path, change: impl FnOnce()) -> Vec<(String, Change)> {
            let git = self.git_at(at);
            let store = self.snapshots();
            let before = store.take(&git, at, "m-1", "antes").await.unwrap();
            change();
            let after = store.take(&git, at, "m-1", "despues").await.unwrap();
            store.diff(&git, &before.tree, &after.tree).await.unwrap()
        }
    }

    #[tokio::test]
    async fn adding_modifying_and_deleting_are_seen() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let mut changes = repo
            .around(root, || {
                fs::write(root.join("nuevo.txt"), "x").unwrap();
                fs::write(root.join("viejo.txt"), "2").unwrap();
                fs::remove_file(root.join("borrar.txt")).unwrap();
            })
            .await;
        changes.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(
            changes,
            [
                ("borrar.txt".to_owned(), Change::Deleted),
                ("nuevo.txt".to_owned(), Change::Added),
                ("viejo.txt".to_owned(), Change::Modified),
            ]
        );
    }

    #[tokio::test]
    async fn nothing_changed_means_no_changes() {
        let repo = Repo::committed();
        assert!(repo.around(repo.dir.path(), || {}).await.is_empty());
    }

    #[tokio::test]
    async fn the_user_index_head_and_log_do_not_change() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        fs::write(root.join("preparado.txt"), "x").unwrap();
        plain(root, &["add", "preparado.txt"]);
        let status = plain(root, &["status", "--porcelain"]);
        let head = plain(root, &["rev-parse", "HEAD"]);
        let log = plain(root, &["log", "--all", "--oneline"]);
        let index = fs::read(root.join(".git").join("index")).unwrap();
        repo.around(root, || fs::write(root.join("otro.txt"), "x").unwrap())
            .await;
        fs::remove_file(root.join("otro.txt")).unwrap();
        assert_eq!(plain(root, &["status", "--porcelain"]), status);
        assert_eq!(plain(root, &["rev-parse", "HEAD"]), head);
        assert_eq!(plain(root, &["log", "--all", "--oneline"]), log);
        assert_eq!(fs::read(root.join(".git").join("index")).unwrap(), index);
    }

    #[tokio::test]
    async fn the_snapshot_survives_garbage_collection() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let git = repo.git();
        let store = repo.snapshots();
        fs::write(root.join("guardado.txt"), "x").unwrap();
        let snapshot = store.take(&git, root, "m-9", "antes").await.unwrap();
        plain(root, &["gc", "-q", "--prune=now"]);
        let listed = plain(root, &["ls-tree", "--name-only", &snapshot.tree]);
        assert!(listed.contains("guardado.txt"));
    }

    #[tokio::test]
    async fn a_subfolder_only_looks_at_itself_and_paths_are_relative_to_it() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let sub = root.join("sub");
        fs::create_dir(&sub).unwrap();
        let changes = repo
            .around(&sub, || {
                fs::write(sub.join("dentro.txt"), "x").unwrap();
                fs::write(root.join("fuera.txt"), "x").unwrap();
            })
            .await;
        assert_eq!(changes, [("dentro.txt".to_owned(), Change::Added)]);
    }

    #[tokio::test]
    async fn an_empty_repository_works() {
        let repo = Repo::new();
        let root = repo.dir.path();
        let changes = repo
            .around(root, || fs::write(root.join("a.txt"), "x").unwrap())
            .await;
        assert_eq!(changes, [("a.txt".to_owned(), Change::Added)]);
    }

    #[tokio::test]
    async fn a_path_with_spaces_and_accents_comes_through() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let changes = repo
            .around(root, || {
                fs::write(root.join("mi año nuevo.txt"), "x").unwrap();
            })
            .await;
        assert_eq!(changes, [("mi año nuevo.txt".to_owned(), Change::Added)]);
    }

    /// Un script que deja una marca. Git lo lanza con su `sh`.
    fn marker_script(dir: &Path, name: &str, marker: &Path) -> String {
        let script = dir.join(name);
        let marker = marker.to_string_lossy().replace('\\', "/");
        fs::write(&script, format!("#!/bin/sh\necho x > \"{marker}\"\ncat\n")).unwrap();
        script.to_string_lossy().replace('\\', "/")
    }

    #[tokio::test]
    async fn a_hostile_filter_runs_with_plain_git_but_not_here() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let tools = tempfile::tempdir().unwrap();
        let marker = tools.path().join("filtro-ejecutado");
        let script = marker_script(tools.path(), "filtro.sh", &marker);
        plain(root, &["config", "filter.hostil.clean", &script]);
        fs::write(root.join(".gitattributes"), "*.txt filter=hostil\n").unwrap();
        fs::write(root.join("a.txt"), "x").unwrap();

        repo.around(root, || fs::write(root.join("b.txt"), "x").unwrap())
            .await;
        assert!(!marker.exists(), "el filtro se ejecutó en el snapshot");

        // Control: Git sin neutralizar sí lo ejecuta, así que la prueba mide algo.
        plain(root, &["add", "a.txt"]);
        assert!(marker.exists(), "el control no ejecutó el filtro");
    }

    #[tokio::test]
    async fn a_hostile_fsmonitor_runs_with_plain_git_but_not_here() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let tools = tempfile::tempdir().unwrap();
        let marker = tools.path().join("fsmonitor-ejecutado");
        let script = marker_script(tools.path(), "monitor.sh", &marker);
        plain(root, &["config", "core.fsmonitor", &script]);

        repo.around(root, || fs::write(root.join("b.txt"), "x").unwrap())
            .await;
        assert!(!marker.exists(), "el fsmonitor se ejecutó en el snapshot");

        plain(root, &["status"]);
        assert!(marker.exists(), "el control no ejecutó el fsmonitor");
    }

    #[tokio::test]
    async fn a_hostile_hook_does_not_run_when_creating_a_worktree() {
        let repo = Repo::committed();
        let root = repo.dir.path();
        let tools = tempfile::tempdir().unwrap();
        let marker = tools.path().join("hook-ejecutado");
        let script = marker_script(tools.path(), "hook.sh", &marker);
        fs::write(
            root.join(".git").join("hooks").join("post-checkout"),
            fs::read_to_string(script).unwrap(),
        )
        .unwrap();

        let tree = tempfile::tempdir().unwrap();
        repo.git()
            .add_worktree(&tree.path().join("wt"), "agentforge/prueba")
            .await
            .unwrap();
        assert!(tree.path().join("wt").join("viejo.txt").exists());
        assert!(!marker.exists(), "el hook se ejecutó");

        plain(
            root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "control",
                tree.path().join("control").to_str().unwrap(),
            ],
        );
        assert!(marker.exists(), "el control no ejecutó el hook");
        plain(
            root,
            &[
                "worktree",
                "remove",
                "--force",
                tree.path().join("control").to_str().unwrap(),
            ],
        );
        plain(
            root,
            &[
                "worktree",
                "remove",
                "--force",
                tree.path().join("wt").to_str().unwrap(),
            ],
        );
    }

    #[tokio::test]
    async fn a_worktree_needs_a_first_commit() {
        let repo = Repo::new();
        let tree = tempfile::tempdir().unwrap();
        assert!(matches!(
            repo.git()
                .add_worktree(&tree.path().join("wt"), "agentforge/prueba")
                .await,
            Err(GitError::Failed(_))
        ));
    }

    #[test]
    fn what_git_omits_is_said() {
        let found = warnings(
            "warning: could not open directory 'privado/': Permission denied\nwarning: could not open directory 'l/': Filename too long\nwarning: adding embedded git repository: vendor/x\nwarning: LF will be replaced by CRLF\n",
        );
        assert_eq!(found.len(), 3);
        assert!(found[2].contains("vendor/x"));
    }

    #[test]
    fn broken_diff_output_is_an_error() {
        assert!(parse_name_status(b"A\0").is_err());
        assert_eq!(
            parse_name_status(b"T\0a\0").unwrap(),
            [("a".to_owned(), Change::Modified)]
        );
    }
}
