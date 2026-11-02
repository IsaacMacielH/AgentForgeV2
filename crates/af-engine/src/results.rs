//! El resultado de un turno, por raíz. Lo verificado por Git, separado de lo que dice el agente. Puro.

use af_core::grants::{normalize_path, relative_to};
use af_core::model::{ArchivoCambiado, CambioArchivo, Parte, Raiz, RaizId, ResultadoRaiz};
use af_workspace::snapshot::Change;

/// Cuántos archivos se guardan por raíz.
const MAX_FILES: usize = 500;
const NO_GIT: &str = "Sin Git: sin diff verificado. Es lo que dice el agente.";

/// Lo que se sabe de una raíz al terminar un turno.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Watched {
    /// No tiene Git.
    NoGit,
    /// Git la vigiló y dio esto.
    Verified {
        /// Lo que cambió.
        changes: Vec<(String, Change)>,
        /// Lo que Git omitió.
        warnings: Vec<String>,
    },
    /// Git falló en esta raíz.
    Failed(String),
}

/// La raíz más profunda que contiene `path`, con la ruta relativa a ella.
#[must_use]
pub fn attribute<'a>(roots: &'a [Raiz], path: &str) -> Option<(&'a Raiz, String)> {
    let absolute = absolute_in(roots, path);
    roots
        .iter()
        .filter_map(|root| Some((root, relative_to(&root.ruta, &absolute)?)))
        .max_by_key(|(root, _)| normalize_path(&root.ruta).map_or(0, |(_, parts)| parts.len()))
}

/// Una ruta relativa se refiere a la primera raíz, el directorio de trabajo.
#[must_use]
pub fn absolute_in(roots: &[Raiz], path: &str) -> String {
    if normalize_path(path).is_some() {
        return path.to_owned();
    }
    roots
        .first()
        .map_or_else(|| path.to_owned(), |root| format!("{}\\{path}", root.ruta))
}

const fn cambio(change: Change) -> CambioArchivo {
    match change {
        Change::Added => CambioArchivo::Anadido,
        Change::Modified => CambioArchivo::Modificado,
        Change::Deleted => CambioArchivo::Eliminado,
    }
}

fn limited(mut files: Vec<ArchivoCambiado>, note: &mut Option<String>) -> Vec<ArchivoCambiado> {
    if files.len() > MAX_FILES {
        let more = files.len() - MAX_FILES;
        files.truncate(MAX_FILES);
        let text = format!("Y {more} archivos más.");
        *note = Some(note.take().map_or(text.clone(), |n| format!("{n} {text}")));
    }
    files
}

/// Construye la parte del resultado. Sin cambios ni problemas que contar, no hay parte.
#[must_use]
pub fn build(roots: &[Raiz], watched: &[(RaizId, Watched)], declared: &[String]) -> Option<Parte> {
    let mut raices = Vec::new();
    let mut fuera = Vec::new();
    for path in declared {
        if attribute(roots, path).is_none() && !fuera.contains(path) {
            fuera.push(path.clone());
        }
    }
    for root in roots {
        let state = watched
            .iter()
            .find(|(id, _)| *id == root.id)
            .map_or(&Watched::NoGit, |(_, state)| state);
        let declared_here = || {
            let mut files: Vec<ArchivoCambiado> = Vec::new();
            for path in declared {
                if let Some((owner, ruta)) = attribute(roots, path)
                    && owner.id == root.id
                    && !files.iter().any(|file| file.ruta == ruta)
                {
                    files.push(ArchivoCambiado {
                        ruta,
                        cambio: CambioArchivo::Declarado,
                    });
                }
            }
            files
        };
        let (verificado, files, mut nota) = match state {
            Watched::Verified { changes, warnings } => {
                let files = changes
                    .iter()
                    .filter(|(ruta, _)| {
                        let full = format!("{}\\{}", root.ruta, ruta.replace('/', "\\"));
                        attribute(roots, &full).is_some_and(|(owner, _)| owner.id == root.id)
                    })
                    .map(|(ruta, change)| ArchivoCambiado {
                        ruta: ruta.clone(),
                        cambio: cambio(*change),
                    })
                    .collect();
                let note = (!warnings.is_empty()).then(|| warnings.join(" "));
                (true, files, note)
            }
            Watched::NoGit => (false, declared_here(), Some(NO_GIT.to_owned())),
            Watched::Failed(message) => (false, declared_here(), Some(message.clone())),
        };
        let has_problem = matches!(state, Watched::Failed(_));
        if files.is_empty() && !has_problem {
            continue;
        }
        let archivos = limited(files, &mut nota);
        raices.push(ResultadoRaiz {
            raiz: root.id.clone(),
            ruta: root.ruta.clone(),
            verificado,
            archivos,
            nota,
        });
    }
    (!raices.is_empty() || !fuera.is_empty()).then_some(Parte::TurnResult { raices, fuera })
}

#[cfg(test)]
mod tests {
    use af_core::model::{Acceso, EstadoConfig, OrigenRaiz};

    use super::*;

    fn root(id: &str, ruta: &str) -> Raiz {
        Raiz {
            id: RaizId(id.into()),
            ruta: ruta.into(),
            es_git: true,
            acceso: Acceso::LecturaEscritura,
            origen: OrigenRaiz::Mensaje,
            estado_config: EstadoConfig::SinConfiguracion,
            elementos_config: vec![],
        }
    }

    fn verified(id: &str, changes: &[(&str, Change)]) -> (RaizId, Watched) {
        (
            RaizId(id.into()),
            Watched::Verified {
                changes: changes
                    .iter()
                    .map(|(ruta, change)| ((*ruta).to_owned(), *change))
                    .collect(),
                warnings: vec![],
            },
        )
    }

    fn parts(part: Option<Parte>) -> (Vec<ResultadoRaiz>, Vec<String>) {
        match part {
            Some(Parte::TurnResult { raices, fuera }) => (raices, fuera),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn each_root_gets_its_own_files() {
        let roots = [root("a", r"D:\Uno"), root("b", r"E:\Dos")];
        let watched = [
            verified("a", &[("x.rs", Change::Added)]),
            verified(
                "b",
                &[("y.rs", Change::Modified), ("z.rs", Change::Deleted)],
            ),
        ];
        let (raices, fuera) = parts(build(&roots, &watched, &[]));
        assert!(fuera.is_empty());
        assert_eq!(raices.len(), 2);
        assert!(raices[0].verificado);
        assert_eq!(raices[0].archivos[0].ruta, "x.rs");
        assert_eq!(raices[0].archivos[0].cambio, CambioArchivo::Anadido);
        assert_eq!(raices[1].archivos[1].cambio, CambioArchivo::Eliminado);
    }

    #[test]
    fn nothing_changed_means_no_part() {
        let roots = [root("a", r"D:\Uno"), root("b", r"E:\Dos")];
        let watched = [verified("a", &[]), (RaizId("b".into()), Watched::NoGit)];
        assert_eq!(build(&roots, &watched, &[]), None);
    }

    #[test]
    fn without_git_it_is_what_the_agent_says_and_it_says_so() {
        let roots = [root("a", r"D:\Uno")];
        let watched = [(RaizId("a".into()), Watched::NoGit)];
        let declared = ["/mnt/d/uno/src/a.rs".to_owned(), "b.rs".to_owned()];
        let (raices, _) = parts(build(&roots, &watched, &declared));
        assert!(!raices[0].verificado);
        assert_eq!(raices[0].archivos[0].ruta, "src/a.rs");
        assert_eq!(raices[0].archivos[0].cambio, CambioArchivo::Declarado);
        assert_eq!(raices[0].archivos[1].ruta, "b.rs");
        assert_eq!(raices[0].nota.as_deref(), Some(NO_GIT));
    }

    #[test]
    fn with_git_the_verified_list_wins_over_what_the_agent_says() {
        let roots = [root("a", r"D:\Uno")];
        let watched = [verified("a", &[("real.rs", Change::Added)])];
        let declared = [r"D:\Uno\dicho.rs".to_owned()];
        let (raices, _) = parts(build(&roots, &watched, &declared));
        assert_eq!(raices[0].archivos.len(), 1);
        assert_eq!(raices[0].archivos[0].ruta, "real.rs");
    }

    #[test]
    fn a_write_outside_every_root_is_not_attributed() {
        let roots = [root("a", r"D:\Uno")];
        let watched = [verified("a", &[])];
        let declared = [r"E:\Fuera\x.txt".to_owned()];
        let (raices, fuera) = parts(build(&roots, &watched, &declared));
        assert!(raices.is_empty());
        assert_eq!(fuera, declared);
    }

    #[test]
    fn a_file_in_two_roots_goes_to_the_deepest() {
        let roots = [root("a", r"D:\Uno"), root("b", r"D:\Uno\Sub")];
        let watched = [
            verified("a", &[("Sub/x.rs", Change::Added), ("y.rs", Change::Added)]),
            verified("b", &[("x.rs", Change::Added)]),
        ];
        let (raices, _) = parts(build(&roots, &watched, &[]));
        assert_eq!(raices[0].archivos.len(), 1);
        assert_eq!(raices[0].archivos[0].ruta, "y.rs");
        assert_eq!(raices[1].archivos[0].ruta, "x.rs");
    }

    #[test]
    fn a_git_failure_is_told_even_without_files() {
        let roots = [root("a", r"D:\Uno")];
        let watched = [(RaizId("a".into()), Watched::Failed("git falló".into()))];
        let (raices, _) = parts(build(&roots, &watched, &[]));
        assert!(!raices[0].verificado);
        assert_eq!(raices[0].nota.as_deref(), Some("git falló"));
    }

    #[test]
    fn a_huge_list_is_cut_and_says_how_many_more() {
        let roots = [root("a", r"D:\Uno")];
        let many: Vec<(String, Change)> = (0..MAX_FILES + 3)
            .map(|n| (format!("{n}.rs"), Change::Added))
            .collect();
        let watched = [(
            RaizId("a".into()),
            Watched::Verified {
                changes: many,
                warnings: vec!["aviso.".into()],
            },
        )];
        let (raices, _) = parts(build(&roots, &watched, &[]));
        assert_eq!(raices[0].archivos.len(), MAX_FILES);
        assert_eq!(raices[0].nota.as_deref(), Some("aviso. Y 3 archivos más."));
    }
}
