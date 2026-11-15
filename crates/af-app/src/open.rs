//! Abrir la carpeta de la conversación o un archivo en el Explorador o en un editor instalado.

use std::path::{Path, PathBuf};

/// Un editor instalado.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Editor {
    /// Identificador del editor (p. ej. "vscode").
    pub id: String,
    /// Nombre para mostrar (p. ej. "VS Code").
    pub nombre: String,
}

/// Los editores conocidos que se buscan en el `PATH`.
const KNOWN: &[(&str, &str, &str)] = &[
    ("vscode", "VS Code", "code"),
    ("cursor", "Cursor", "cursor"),
    ("windsurf", "Windsurf", "windsurf"),
    ("zed", "Zed", "zed"),
];

/// Busca un ejecutable en los directorios del `PATH`.
fn find_binary(binary: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let cmd = dir.join(format!("{binary}.cmd"));
        if cmd.is_file() {
            return Some(cmd);
        }
        let exe = dir.join(format!("{binary}.exe"));
        if exe.is_file() {
            return Some(exe);
        }
    }
    None
}

/// Argumentos para lanzar un editor sobre un archivo o una carpeta.
pub(crate) fn editor_args(id: &str, path: &str, line: Option<u32>) -> Vec<String> {
    match line {
        Some(line) => {
            let target = format!("{path}:{line}");
            if id == "zed" {
                vec![target]
            } else {
                vec!["--goto".to_owned(), target]
            }
        }
        None => vec![path.to_owned()],
    }
}

/// Argumentos para lanzar el Explorador sobre un archivo o una carpeta.
pub(crate) fn explorer_args(path: &str, is_dir: bool) -> Vec<String> {
    let normalized = path.replace('/', "\\");
    if is_dir {
        vec![normalized]
    } else {
        vec![format!("/select,{normalized}")]
    }
}

#[cfg(feature = "e2e")]
fn log_e2e_open(program: &str, args: &[String]) -> Result<bool, String> {
    if let Some(log_path) = std::env::var_os("AF_E2E_OPEN_LOG") {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_path)
            .map_err(|e| e.to_string())?;
        let mut line = program.to_owned();
        for arg in args {
            line.push('\t');
            line.push_str(arg);
        }
        line.push('\n');
        file.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        return Ok(true);
    }
    Ok(false)
}

/// Los editores conocidos que hay en el `PATH`.
#[tauri::command]
pub fn list_editors() -> Vec<Editor> {
    #[cfg(feature = "e2e")]
    if std::env::var_os("AF_E2E_OPEN_LOG").is_some() {
        return KNOWN
            .iter()
            .map(|&(id, nombre, _)| Editor {
                id: id.to_owned(),
                nombre: nombre.to_owned(),
            })
            .collect();
    }

    KNOWN
        .iter()
        .filter(|&&(_, _, binary)| find_binary(binary).is_some())
        .map(|&(id, nombre, _)| Editor {
            id: id.to_owned(),
            nombre: nombre.to_owned(),
        })
        .collect()
}

/// Muestra una carpeta en el Explorador, o un archivo seleccionado dentro de su carpeta.
#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let metadata = match std::fs::metadata(p) {
        Ok(m) if p.is_absolute() => m,
        _ => return Err("esa ruta no existe".to_owned()),
    };
    let is_dir = metadata.is_dir();
    let args = explorer_args(&path, is_dir);

    #[cfg(feature = "e2e")]
    if log_e2e_open("explorer.exe", &args)? {
        return Ok(());
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = std::process::Command::new("explorer.exe");
        for arg in &args {
            cmd.arg(arg);
        }
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map(drop).map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        let _ = args;
    }

    Ok(())
}

/// Abre una carpeta o un archivo en un editor. `line` solo vale para archivos.
#[tauri::command]
pub fn open_in_editor(editor: String, path: String, line: Option<u32>) -> Result<(), String> {
    let Some(&(_, _, binary)) = KNOWN.iter().find(|&&(id, _, _)| id == editor) else {
        return Err("editor no reconocido".to_owned());
    };

    let p = Path::new(&path);
    let metadata = match std::fs::metadata(p) {
        Ok(m) if p.is_absolute() => m,
        _ => return Err("esa ruta no existe".to_owned()),
    };

    let is_dir = metadata.is_dir();
    let line = if is_dir { None } else { line };
    let args = editor_args(&editor, &path, line);

    #[cfg(feature = "e2e")]
    if log_e2e_open(binary, &args)? {
        return Ok(());
    }

    let exe = find_binary(binary).ok_or_else(|| "el editor no está instalado".to_owned())?;
    let is_cmd = exe
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd"));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = if is_cmd {
            let mut c = std::process::Command::new("cmd.exe");
            c.arg("/C").arg(&exe);
            c
        } else {
            std::process::Command::new(&exe)
        };
        for arg in &args {
            cmd.arg(arg);
        }
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn().map(drop).map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        let _ = (exe, is_cmd, args);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_args_formatting() {
        // VS Code con línea
        assert_eq!(
            editor_args("vscode", r"C:\repo\main.rs", Some(42)),
            vec!["--goto", r"C:\repo\main.rs:42"]
        );
        // Cursor con línea
        assert_eq!(
            editor_args("cursor", r"C:\repo\main.rs", Some(10)),
            vec!["--goto", r"C:\repo\main.rs:10"]
        );
        // Windsurf con línea
        assert_eq!(
            editor_args("windsurf", r"C:\repo\main.rs", Some(15)),
            vec!["--goto", r"C:\repo\main.rs:15"]
        );
        // Zed con línea
        assert_eq!(
            editor_args("zed", r"C:\repo\main.rs", Some(42)),
            vec![r"C:\repo\main.rs:42"]
        );
        // Una carpeta (sin línea)
        assert_eq!(
            editor_args("vscode", r"C:\repo", None),
            vec![r"C:\repo"]
        );
        assert_eq!(
            editor_args("zed", r"C:\repo", None),
            vec![r"C:\repo"]
        );
    }

    #[test]
    fn explorer_args_formatting() {
        // Carpeta
        assert_eq!(
            explorer_args(r"C:\repo", true),
            vec![r"C:\repo"]
        );
        // Archivo
        assert_eq!(
            explorer_args(r"C:\repo\main.rs", false),
            vec![r"/select,C:\repo\main.rs"]
        );
        // Normalización de barras hacia adelante
        assert_eq!(
            explorer_args("C:/repo/sub", true),
            vec![r"C:\repo\sub"]
        );
        assert_eq!(
            explorer_args("C:/repo/sub/file.txt", false),
            vec![r"/select,C:\repo\sub\file.txt"]
        );
    }

    #[test]
    fn open_in_explorer_non_existent_path() {
        let result = open_in_explorer(r"C:\no\existe\jamas\12345".to_owned());
        assert_eq!(result, Err("esa ruta no existe".to_owned()));

        let relative = open_in_explorer("relativa/no/absoluta".to_owned());
        assert_eq!(relative, Err("esa ruta no existe".to_owned()));
    }

    #[test]
    fn open_in_editor_validation() {
        // Editor desconocido
        let result = open_in_editor("desconocido".to_owned(), r"C:\repo".to_owned(), None);
        assert_eq!(result, Err("editor no reconocido".to_owned()));

        // Ruta inexistente
        let result = open_in_editor("vscode".to_owned(), r"C:\no\existe\jamas\12345".to_owned(), None);
        assert_eq!(result, Err("esa ruta no existe".to_owned()));
    }
}
