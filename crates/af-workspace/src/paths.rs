//! Las rutas que indica el usuario en su mensaje (Q17, Q22). Solo se mira el texto que escribió: el de
//! un archivo, una herramienta o una web nunca pasa por aquí.

use std::path::{Component, Path, PathBuf};

/// Cuántas rutas se atienden en un mensaje.
const MAX_PER_MESSAGE: usize = 8;
/// Cuántas palabras puede ocupar una ruta sin comillas.
const MAX_WORDS: usize = 6;
/// Lo que no forma parte de una ruta sin comillas si va al final.
const TRAILING: &[char] = &[
    '.', ',', ';', ':', '!', '?', ')', ']', '}', '\'', '"', '`', '»', '”', '’',
];
/// Lo que Windows no admite en una ruta: ahí acaba, aunque no haya espacio.
const NEVER_IN_PATH: &[char] = &['<', '>', '|', '"', '*', '?', '`', '«', '»', '“', '”'];

/// Una ruta citada: las lecturas posibles, de la más larga a la más corta.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate(pub Vec<String>);

/// Lo que resulta de comprobar una ruta en el disco.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolved {
    /// Una carpeta que se puede añadir.
    Folder {
        /// Su ruta canónica.
        path: String,
        /// El archivo citado, si era un archivo.
        file: Option<String>,
    },
    /// Una unidad entera: no se añade sola.
    WholeDrive {
        /// La ruta.
        path: String,
    },
    /// No existe.
    Missing,
}

/// Quita los bloques con triple acento grave: suelen ser un registro pegado, no una petición.
fn without_fences(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut fenced = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if !fenced {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

/// Si en `rest` empieza una ruta reconocible.
fn starts_path(rest: &str) -> bool {
    let bytes = rest.as_bytes();
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/')
    {
        return true;
    }
    if rest.starts_with("~/") || rest.starts_with("~\\") {
        return true;
    }
    rest.strip_prefix("/mnt/").is_some_and(|tail| {
        let mut chars = tail.chars();
        chars.next().is_some_and(|c| c.is_ascii_alphabetic())
            && chars.next().is_none_or(|c| c == '/' || c.is_whitespace())
    })
}

/// Si una ruta puede empezar después de este carácter: así no se lee dentro de una URL o de otra ruta.
fn boundary(previous: Option<char>) -> bool {
    previous.is_none_or(|c| {
        !(c.is_alphanumeric() || matches!(c, '/' | '\\' | ':' | '.' | '_' | '-' | '~'))
    })
}

fn closing(open: char) -> Option<char> {
    match open {
        '"' => Some('"'),
        '\'' => Some('\''),
        '`' => Some('`'),
        '«' => Some('»'),
        '“' => Some('”'),
        _ => None,
    }
}

/// Las lecturas de una ruta sin comillas, de más larga a más corta.
fn unquoted(rest: &str) -> Vec<String> {
    let line = rest.lines().next().unwrap_or("");
    let line = line.find(NEVER_IN_PATH).map_or(line, |end| &line[..end]);
    // Tras la unidad, dos puntos ya no pueden ser parte de la ruta: `D:\Apps: hola`.
    let line = match line.get(2..).and_then(|tail| tail.find(':')) {
        Some(end) => &line[..end + 2],
        None => line,
    };
    let words: Vec<&str> = line.split_whitespace().take(MAX_WORDS).collect();
    (1..=words.len())
        .rev()
        .map(|count| words[..count].join(" "))
        .map(|text| text.trim_end_matches(TRAILING).to_owned())
        .filter(|text| !text.is_empty())
        .collect()
}

/// Busca rutas en el texto del usuario. Puro.
#[must_use]
pub fn extract(text: &str) -> Vec<Candidate> {
    let clean = without_fences(text);
    let mut found: Vec<Candidate> = Vec::new();
    let mut previous = None;
    let mut chars = clean.char_indices();
    while let Some((index, c)) = chars.next() {
        if found.len() == MAX_PER_MESSAGE {
            break;
        }
        let rest = &clean[index..];
        if let Some(close) = closing(c)
            && boundary(previous)
        {
            let inner = &rest[c.len_utf8()..];
            if starts_path(inner)
                && let Some(end) = inner.find(close)
                && !inner[..end].contains('\n')
            {
                found.push(Candidate(vec![inner[..end].trim().to_owned()]));
                // Salta lo citado y el cierre.
                chars.nth(inner[..end].chars().count());
                previous = Some(close);
                continue;
            }
        }
        if boundary(previous) && starts_path(rest) {
            let readings = unquoted(rest);
            if !readings.is_empty() {
                // Solo se salta la primera palabra: otra ruta puede empezar en la siguiente.
                let word = rest.split_whitespace().next().unwrap_or("");
                found.push(Candidate(readings));
                let skip = word.chars().count();
                if skip > 1 {
                    chars.nth(skip - 2);
                }
                previous = word.chars().last();
                continue;
            }
        }
        previous = Some(c);
    }
    found
}

/// De `/mnt/d/Apps` a `D:\Apps`, y de `~/x` a la carpeta del usuario.
fn to_windows(text: &str, home: Option<&Path>) -> Option<PathBuf> {
    if let Some(tail) = text.strip_prefix("/mnt/") {
        let (drive, rest) = tail.split_once('/').unwrap_or((tail, ""));
        let drive = drive.chars().next()?.to_ascii_uppercase();
        return Some(PathBuf::from(format!(
            "{drive}:\\{}",
            rest.replace('/', "\\")
        )));
    }
    if let Some(rest) = text.strip_prefix("~/").or_else(|| text.strip_prefix("~\\")) {
        return Some(home?.join(rest.replace('/', "\\")));
    }
    Some(PathBuf::from(text.replace('/', "\\")))
}

/// Sin el prefijo `\\?\` que añade `canonicalize`: `wsl.exe --cd` y las personas no lo entienden.
#[must_use]
pub fn plain_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
}

fn is_drive_root(path: &Path) -> bool {
    !path
        .components()
        .any(|part| matches!(part, Component::Normal(_)))
}

fn folder_result(folder: &Path, file: Option<String>) -> Resolved {
    let Ok(canonical) = std::fs::canonicalize(folder) else {
        return Resolved::Missing;
    };
    if is_drive_root(Path::new(&plain_path(&canonical))) {
        return Resolved::WholeDrive {
            path: plain_path(&canonical),
        };
    }
    Resolved::Folder {
        path: plain_path(&canonical),
        file,
    }
}

/// Comprueba una ruta en el disco. Gana la lectura más larga que exista. Si ninguna existe, vale la
/// carpeta de un archivo por crear.
#[must_use]
pub fn resolve(candidate: &Candidate, home: Option<&Path>) -> Resolved {
    let readings: Vec<PathBuf> = candidate
        .0
        .iter()
        .filter_map(|text| to_windows(text, home))
        .collect();
    for path in &readings {
        if path.is_dir() {
            return folder_result(path, None);
        }
        if path.is_file()
            && let Some(parent) = path.parent()
        {
            return folder_result(parent, Some(path.to_string_lossy().into_owned()));
        }
    }
    for path in &readings {
        if let Some(parent) = path.parent()
            && parent.is_dir()
        {
            return folder_result(parent, Some(path.to_string_lossy().into_owned()));
        }
    }
    Resolved::Missing
}

/// La ruta real de lo que pide una CLI, siguiendo enlaces hasta donde exista. Una ruta que no se puede
/// resolver se devuelve tal cual: si lleva `..` o es de Linux, ninguna regla de ruta la cubrirá.
#[must_use]
pub fn real_path(path: &str) -> String {
    let is_windows = path.as_bytes().get(1) == Some(&b':') || path.starts_with("/mnt/");
    if !is_windows || path.replace('\\', "/").split('/').any(|part| part == "..") {
        return path.to_owned();
    }
    let Some(windows) = to_windows(path, None) else {
        return path.to_owned();
    };
    let mut existing = windows.as_path();
    let mut missing: Vec<&std::ffi::OsStr> = Vec::new();
    loop {
        if let Ok(real) = std::fs::canonicalize(existing) {
            let mut full = real;
            full.extend(missing.iter().rev());
            return plain_path(&full);
        }
        let (Some(parent), Some(name)) = (existing.parent(), existing.file_name()) else {
            return path.to_owned();
        };
        missing.push(name);
        existing = parent;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(text: &str) -> Vec<Vec<String>> {
        extract(text).into_iter().map(|c| c.0).collect()
    }

    fn first(text: &str) -> String {
        found(text)[0].last().cloned().unwrap()
    }

    #[test]
    fn every_format_is_recognized() {
        assert_eq!(first(r"edita D:\Apps\x.txt"), r"D:\Apps\x.txt");
        assert_eq!(first("edita D:/Apps/x.txt"), "D:/Apps/x.txt");
        assert_eq!(first("mira ~/notas/a.md"), "~/notas/a.md");
        assert_eq!(first("mira /mnt/d/Apps/x.txt"), "/mnt/d/Apps/x.txt");
        assert_eq!(first(r"en `D:\Apps` por favor"), r"D:\Apps");
    }

    #[test]
    fn quotes_keep_spaces_and_end_the_path() {
        for text in [
            r#"abre "D:\Mis Cosas\a.txt" y sigue"#,
            r"abre `D:\Mis Cosas\a.txt` y sigue",
            r"abre «D:\Mis Cosas\a.txt» y sigue",
            r"abre 'D:\Mis Cosas\a.txt' y sigue",
        ] {
            assert_eq!(found(text), [[r"D:\Mis Cosas\a.txt"]], "{text}");
        }
    }

    #[test]
    fn without_quotes_the_readings_go_from_longest_to_shortest() {
        assert_eq!(
            found(r"abre D:\Mis Cosas\a.txt ya"),
            [[r"D:\Mis Cosas\a.txt ya", r"D:\Mis Cosas\a.txt", r"D:\Mis"]]
        );
    }

    #[test]
    fn final_punctuation_is_not_part_of_the_path() {
        for text in [
            r"edita D:\Apps.",
            r"edita D:\Apps, por favor",
            r"(edita D:\Apps)",
            r"edita D:\Apps: hola",
            r"edita D:\Apps?",
        ] {
            assert_eq!(found(text)[0].last().unwrap(), r"D:\Apps", "{text}");
        }
    }

    #[test]
    fn two_paths_in_one_sentence_are_both_found() {
        let all = found(r"copia D:\Uno\a.txt a E:\Dos\b.txt");
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].last().unwrap(), r"D:\Uno\a.txt");
        assert_eq!(all[1].last().unwrap(), r"E:\Dos\b.txt");
    }

    #[test]
    fn what_is_not_a_path_is_ignored() {
        for text in [
            "mira https://ejemplo.com/mnt/d/Apps",
            "http://a.b/c:/d",
            "ratio 3:/4",
            "/mnt/data/x",
            "/home/isaac/x",
            "no hay ninguna",
            "src/a.rs",
            "abc:\\x",
        ] {
            assert!(found(text).is_empty(), "{text}: {:?}", found(text));
        }
    }

    #[test]
    fn a_fenced_block_does_not_count_but_inline_code_does() {
        assert!(found("mira\n```\nC:\\Windows\\System32\\a.dll\n```\nfin").is_empty());
        assert_eq!(found("mira\n```\nC:\\x\\a\n```\n`D:\\Apps`").len(), 1);
    }

    #[test]
    fn there_is_a_limit_per_message() {
        let text = (0..20).map(|n| format!(r"D:\c{n} ")).collect::<String>();
        assert_eq!(found(&text).len(), MAX_PER_MESSAGE);
    }

    fn temp() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let real = std::fs::canonicalize(dir.path()).unwrap();
        (dir, PathBuf::from(plain_path(&real)))
    }

    fn resolved(text: &str) -> Resolved {
        resolve(&extract(text)[0], None)
    }

    #[test]
    fn a_folder_is_itself_and_a_file_gives_its_folder() {
        let (_guard, root) = temp();
        std::fs::write(root.join("a.txt"), "x").unwrap();
        let folder = root.to_string_lossy().into_owned();
        assert_eq!(
            resolved(&format!("mira {folder}")),
            Resolved::Folder {
                path: folder.clone(),
                file: None
            }
        );
        let file = root.join("a.txt").to_string_lossy().into_owned();
        assert_eq!(
            resolved(&format!("mira {file}")),
            Resolved::Folder {
                path: folder,
                file: Some(file)
            }
        );
    }

    #[test]
    fn a_file_yet_to_be_created_gives_its_folder_if_the_folder_exists() {
        let (_guard, root) = temp();
        let folder = root.to_string_lossy().into_owned();
        assert!(matches!(
            resolved(&format!(r"crea {folder}\nuevo.txt por favor")),
            Resolved::Folder { path, .. } if path == folder
        ));
        assert_eq!(
            resolved(&format!(r"crea {folder}\no\existe.txt")),
            Resolved::Missing
        );
    }

    #[test]
    fn an_unquoted_path_with_spaces_takes_the_longest_that_exists() {
        let (_guard, root) = temp();
        let spaced = root.join("Mis Cosas");
        std::fs::create_dir(&spaced).unwrap();
        let text = spaced.to_string_lossy().into_owned();
        assert_eq!(
            resolved(&format!("abre {text} ya")),
            Resolved::Folder {
                path: text.clone(),
                file: None
            }
        );
        assert_eq!(
            resolved(&format!("abre {text}, por favor")),
            Resolved::Folder {
                path: text,
                file: None
            }
        );
    }

    #[test]
    fn a_whole_drive_is_not_added() {
        assert!(matches!(
            resolved(r"mira C:\ ya"),
            Resolved::WholeDrive { .. }
        ));
        assert!(matches!(
            resolved(r"crea C:\nuevo-af-no-existe.txt"),
            Resolved::WholeDrive { .. }
        ));
    }

    #[test]
    fn the_home_and_wsl_forms_are_translated() {
        let (_guard, root) = temp();
        std::fs::create_dir(root.join("notas")).unwrap();
        let folder = root.join("notas").to_string_lossy().into_owned();
        assert_eq!(
            resolve(&extract("mira ~/notas")[0], Some(&root)),
            Resolved::Folder {
                path: folder.clone(),
                file: None
            }
        );
        assert_eq!(
            resolve(&extract("mira ~/notas")[0], None),
            Resolved::Missing
        );
        let drive = folder[..1].to_lowercase();
        let wsl = format!("/mnt/{drive}/{}", folder[3..].replace('\\', "/"));
        assert_eq!(
            resolved(&format!("mira {wsl}")),
            Resolved::Folder {
                path: folder,
                file: None
            }
        );
    }

    #[test]
    fn the_real_path_follows_a_link_out_of_the_folder() {
        let (_guard, root) = temp();
        let inside = root.join("dentro");
        let outside = root.join("fuera");
        std::fs::create_dir(&inside).unwrap();
        std::fs::create_dir(&outside).unwrap();
        let link = inside.join("enlace");
        let done = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .output()
            .unwrap();
        assert!(done.status.success());
        let asked = link.join("nuevo.txt").to_string_lossy().into_owned();
        assert_eq!(
            real_path(&asked),
            outside.join("nuevo.txt").to_string_lossy()
        );
    }

    #[test]
    fn what_cannot_be_resolved_comes_back_as_it_was() {
        assert_eq!(real_path("/home/isaac/a"), "/home/isaac/a");
        assert_eq!(real_path(r"D:\a\..\b"), r"D:\a\..\b");
        let (_guard, root) = temp();
        let file = root
            .join("no")
            .join("hay.txt")
            .to_string_lossy()
            .into_owned();
        assert_eq!(real_path(&file), file);
        let drive = file[..1].to_lowercase();
        let wsl = format!("/mnt/{drive}/{}", file[3..].replace('\\', "/"));
        assert_eq!(real_path(&wsl), file);
    }
}
