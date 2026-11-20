//! Las herramientas propias del agente: leer, listar, buscar, escribir, editar y ejecutar comandos.
//!
//! Aquí solo está qué hace cada una y qué permiso pide. Preguntar y avisar al núcleo es cosa del bucle.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

/// Lo más que se devuelve al modelo de una herramienta.
const MAX_OUTPUT: usize = 50 * 1024;
/// Líneas que se leen si no se pide otra cosa.
const DEFAULT_LINES: usize = 2000;
/// Lo más largo que se muestra de una línea leída.
const MAX_LINE: usize = 2000;
/// Lo que nunca se recorre al buscar.
const SKIPPED: [&str; 7] = [
    ".git",
    "node_modules",
    "target",
    "dist",
    ".venv",
    "__pycache__",
    ".next",
];
const MAX_MATCHES: usize = 200;
const MAX_FILES: usize = 500;
/// Un archivo más grande no se busca por dentro.
const MAX_SEARCH_BYTES: u64 = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_S: u64 = 120;
const MAX_TIMEOUT_S: u64 = 600;

/// Lo que el modelo puede usar. En modo plan no se ofrece nada que escriba.
pub fn definitions(plan: bool) -> Vec<Value> {
    let function = |name: &str, description: &str, parameters: Value| {
        json!({"type": "function", "function": {
            "name": name, "description": description, "parameters": parameters,
        }})
    };
    let mut tools = vec![
        function(
            "read_file",
            "Lee un archivo de texto. Devuelve sus líneas numeradas desde 1. Para archivos largos, usa offset y limit.",
            json!({"type": "object", "properties": {
                "path": {"type": "string", "description": "Ruta del archivo, absoluta o relativa a la carpeta de trabajo."},
                "offset": {"type": "integer", "description": "Primera línea (desde 1)."},
                "limit": {"type": "integer", "description": "Cuántas líneas leer."},
            }, "required": ["path"]}),
        ),
        function(
            "list_directory",
            "Lista lo que hay en una carpeta. Las carpetas acaban en /.",
            json!({"type": "object", "properties": {
                "path": {"type": "string", "description": "Carpeta. Sin ella, la de trabajo."},
            }}),
        ),
        function(
            "find_files",
            "Busca archivos por patrón glob, como **/*.rs o src/**/mod.rs. No entra en .git, node_modules ni target.",
            json!({"type": "object", "properties": {
                "pattern": {"type": "string"},
                "path": {"type": "string", "description": "Carpeta donde buscar. Sin ella, la de trabajo."},
            }, "required": ["pattern"]}),
        ),
        function(
            "search_text",
            "Busca una expresión regular dentro de los archivos. Devuelve ruta:línea: texto.",
            json!({"type": "object", "properties": {
                "pattern": {"type": "string", "description": "Expresión regular (sintaxis de Rust regex)."},
                "path": {"type": "string", "description": "Carpeta o archivo. Sin él, la carpeta de trabajo."},
                "glob": {"type": "string", "description": "Solo archivos que encajen, como *.ts."},
            }, "required": ["pattern"]}),
        ),
    ];
    if !plan {
        tools.extend([
            function(
                "write_file",
                "Crea un archivo o lo sustituye entero. Para cambiar una parte, usa edit_file.",
                json!({"type": "object", "properties": {
                    "path": {"type": "string"},
                    "content": {"type": "string"},
                }, "required": ["path", "content"]}),
            ),
            function(
                "edit_file",
                "Cambia un texto exacto de un archivo por otro. old_string debe aparecer una sola vez, salvo con replace_all.",
                json!({"type": "object", "properties": {
                    "path": {"type": "string"},
                    "old_string": {"type": "string"},
                    "new_string": {"type": "string"},
                    "replace_all": {"type": "boolean"},
                }, "required": ["path", "old_string", "new_string"]}),
            ),
        ]);
    }
    tools.push(function(
        "run_command",
        "Ejecuta un comando en PowerShell (en Windows) en la carpeta de trabajo y devuelve su salida y su código.",
        json!({"type": "object", "properties": {
            "command": {"type": "string"},
            "timeout_seconds": {"type": "integer", "description": "Tope, de 1 a 600. Por defecto, 120."},
        }, "required": ["command"]}),
    ));
    tools
}

/// Una ruta del modelo, resuelta contra la carpeta de trabajo y sin `..`.
pub fn resolve(cwd: &Path, path: &str) -> PathBuf {
    let raw = Path::new(path.trim());
    let joined = if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        cwd.join(raw)
    };
    let mut clean = PathBuf::new();
    for component in joined.components() {
        match component {
            Component::ParentDir => {
                clean.pop();
            }
            Component::CurDir => {}
            other => clean.push(other.as_os_str()),
        }
    }
    clean
}

/// Si una ruta está dentro de la carpeta de trabajo. En Windows no cuentan las mayúsculas.
pub fn inside(cwd: &Path, path: &Path) -> bool {
    let lower = |path: &Path| {
        crate::permission::normal(&path.to_string_lossy())
            .trim_end_matches('/')
            .to_lowercase()
    };
    let (root, path) = (lower(cwd), lower(path));
    path == root || path.starts_with(&format!("{root}/"))
}

/// Lo que se sabe de una llamada antes de ejecutarla.
#[derive(Debug, Clone)]
pub struct Prepared {
    /// `read`, `search`, `edit`, `execute` u `other`, como en ACP.
    pub kind: &'static str,
    pub title: String,
    /// La ruta a la que toca, si toca una.
    pub path: Option<PathBuf>,
    /// La entrada, como la ve el núcleo: `path` y `command` con esos nombres.
    pub raw_input: Value,
    /// La clave de permiso y su objetivo: `edit` y la ruta, `bash` y el comando…
    pub permission: Option<(&'static str, String)>,
    /// El cambio, para la tarjeta de permiso.
    pub diff: Option<(Option<String>, String)>,
}

fn text_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("falta el argumento `{key}`"))
}

fn optional_path(cwd: &Path, args: &Value) -> PathBuf {
    args.get("path")
        .and_then(Value::as_str)
        .filter(|path| !path.trim().is_empty())
        .map_or_else(|| cwd.to_path_buf(), |path| resolve(cwd, path))
}

/// Prepara una llamada a una herramienta propia.
///
/// # Errors
///
/// Si no existe o le faltan argumentos.
pub fn prepare(cwd: &Path, name: &str, args: &Value) -> Result<Prepared, String> {
    let shown = |path: &Path| path.to_string_lossy().into_owned();
    match name {
        "read_file" => {
            let path = resolve(cwd, text_arg(args, "path")?);
            Ok(Prepared {
                kind: "read",
                title: shown(&path),
                raw_input: json!({"path": shown(&path)}),
                permission: Some(("read", shown(&path))),
                path: Some(path),
                diff: None,
            })
        }
        "list_directory" => {
            let path = optional_path(cwd, args);
            Ok(Prepared {
                kind: "read",
                title: shown(&path),
                raw_input: json!({"path": shown(&path)}),
                permission: Some(("read", shown(&path))),
                path: Some(path),
                diff: None,
            })
        }
        "find_files" | "search_text" => {
            let pattern = text_arg(args, "pattern")?;
            let path = optional_path(cwd, args);
            Ok(Prepared {
                kind: "search",
                title: format!("{pattern} en {}", shown(&path)),
                raw_input: json!({"pattern": pattern, "searchPath": shown(&path)}),
                permission: Some(("read", shown(&path))),
                path: Some(path),
                diff: None,
            })
        }
        "write_file" => {
            let path = resolve(cwd, text_arg(args, "path")?);
            let content = text_arg(args, "content")?;
            let old = fs::read_to_string(&path).ok();
            Ok(Prepared {
                kind: "edit",
                title: shown(&path),
                raw_input: json!({"path": shown(&path), "content": content}),
                permission: Some(("edit", shown(&path))),
                diff: Some((old, content.to_owned())),
                path: Some(path),
            })
        }
        "edit_file" => {
            let path = resolve(cwd, text_arg(args, "path")?);
            let old = text_arg(args, "old_string")?;
            let new = text_arg(args, "new_string")?;
            Ok(Prepared {
                kind: "edit",
                title: shown(&path),
                raw_input: json!({"path": shown(&path), "old_string": old, "new_string": new}),
                permission: Some(("edit", shown(&path))),
                diff: Some((Some(old.to_owned()), new.to_owned())),
                path: Some(path),
            })
        }
        "run_command" => {
            let command = text_arg(args, "command")?;
            Ok(Prepared {
                kind: "execute",
                title: command.to_owned(),
                raw_input: json!({"command": command}),
                permission: Some(("bash", command.to_owned())),
                path: None,
                diff: None,
            })
        }
        other => Err(format!("herramienta desconocida: {other}")),
    }
}

/// Cómo acabó una herramienta.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    pub ok: bool,
    /// Lo que se devuelve al modelo y se muestra.
    pub output: String,
    /// El código de salida de un comando.
    pub exit: Option<i32>,
}

impl Outcome {
    fn ok(output: String) -> Self {
        Self {
            ok: true,
            output: cap(output),
            exit: None,
        }
    }

    pub fn failed(output: impl Into<String>) -> Self {
        Self {
            ok: false,
            output: cap(output.into()),
            exit: None,
        }
    }
}

/// Recorta lo que va al modelo, sin partir un carácter.
fn cap(mut text: String) -> String {
    if text.len() > MAX_OUTPUT {
        let mut end = MAX_OUTPUT;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text.push_str("\n[… salida recortada]");
    }
    text
}

/// Ejecuta una herramienta propia ya permitida.
pub fn run(cwd: &Path, name: &str, args: &Value, cancelled: &AtomicBool) -> Outcome {
    let result = match name {
        "read_file" => read_file(cwd, args),
        "list_directory" => list_directory(cwd, args),
        "find_files" => find_files(cwd, args),
        "search_text" => search_text(cwd, args),
        "write_file" => write_file(cwd, args),
        "edit_file" => edit_file(cwd, args),
        "run_command" => return run_command(cwd, args, cancelled),
        other => Err(format!("herramienta desconocida: {other}")),
    };
    result.map_or_else(Outcome::failed, Outcome::ok)
}

fn read_file(cwd: &Path, args: &Value) -> Result<String, String> {
    let path = resolve(cwd, text_arg(args, "path")?);
    let bytes =
        fs::read(&path).map_err(|error| format!("no se pudo leer {}: {error}", path.display()))?;
    if bytes.iter().take(8192).any(|&byte| byte == 0) {
        return Err(format!("{} es un archivo binario", path.display()));
    }
    let text = String::from_utf8_lossy(&bytes);
    let number = |key: &str| {
        args.get(key)
            .and_then(Value::as_u64)
            .and_then(|value| usize::try_from(value).ok())
    };
    let offset = number("offset").unwrap_or(1).max(1);
    let limit = number("limit").unwrap_or(DEFAULT_LINES).max(1);
    let lines: Vec<&str> = text.lines().collect();
    let mut out = String::new();
    for (index, line) in lines.iter().enumerate().skip(offset - 1).take(limit) {
        let line: String = line.chars().take(MAX_LINE).collect();
        out.push_str(&format!("{:>6}\t{line}\n", index + 1));
    }
    let shown_end = (offset - 1 + limit).min(lines.len());
    if shown_end < lines.len() {
        out.push_str(&format!(
            "[… quedan {} líneas: usa offset {}]\n",
            lines.len() - shown_end,
            shown_end + 1
        ));
    }
    if lines.is_empty() {
        out.push_str("[archivo vacío]\n");
    }
    Ok(out)
}

fn list_directory(cwd: &Path, args: &Value) -> Result<String, String> {
    let path = optional_path(cwd, args);
    let entries = fs::read_dir(&path)
        .map_err(|error| format!("no se pudo listar {}: {error}", path.display()))?;
    let mut names: Vec<String> = entries
        .flatten()
        .map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                format!("{name}/")
            } else {
                name
            }
        })
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    if names.is_empty() {
        return Ok("[carpeta vacía]".to_owned());
    }
    Ok(names.join("\n"))
}

/// Los archivos bajo una carpeta, sin entrar en las que no interesan.
fn walk(root: &Path) -> impl Iterator<Item = walkdir::DirEntry> {
    walkdir::WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0
                || !entry.file_type().is_dir()
                || !SKIPPED.contains(&entry.file_name().to_string_lossy().as_ref())
        })
        .flatten()
        .filter(|entry| entry.file_type().is_file())
}

fn relative(root: &Path, path: &Path) -> String {
    crate::permission::normal(&path.strip_prefix(root).unwrap_or(path).to_string_lossy())
}

fn glob_pattern(pattern: &str) -> Result<glob::Pattern, String> {
    glob::Pattern::new(&crate::permission::normal(pattern))
        .map_err(|error| format!("patrón glob no válido: {error}"))
}

const GLOB_OPTIONS: glob::MatchOptions = glob::MatchOptions {
    case_sensitive: false,
    require_literal_separator: false,
    require_literal_leading_dot: false,
};

fn find_files(cwd: &Path, args: &Value) -> Result<String, String> {
    let root = optional_path(cwd, args);
    let pattern = glob_pattern(text_arg(args, "pattern")?)?;
    let mut found = Vec::new();
    for entry in walk(&root) {
        let rel = relative(&root, entry.path());
        let name = entry.file_name().to_string_lossy();
        if pattern.matches_with(&rel, GLOB_OPTIONS) || pattern.matches_with(&name, GLOB_OPTIONS) {
            found.push(rel);
            if found.len() >= MAX_FILES {
                found.push(format!("[… más de {MAX_FILES}: afina el patrón]"));
                break;
            }
        }
    }
    if found.is_empty() {
        return Ok("[ningún archivo]".to_owned());
    }
    Ok(found.join("\n"))
}

fn search_text(cwd: &Path, args: &Value) -> Result<String, String> {
    let root = optional_path(cwd, args);
    let regex = regex::Regex::new(text_arg(args, "pattern")?)
        .map_err(|error| format!("expresión regular no válida: {error}"))?;
    let filter = args
        .get("glob")
        .and_then(Value::as_str)
        .map(glob_pattern)
        .transpose()?;
    let files: Box<dyn Iterator<Item = PathBuf>> = if root.is_file() {
        Box::new(std::iter::once(root.clone()))
    } else {
        Box::new(walk(&root).map(walkdir::DirEntry::into_path))
    };
    let base = if root.is_file() {
        root.parent().map(Path::to_path_buf).unwrap_or_default()
    } else {
        root.clone()
    };
    let mut out = Vec::new();
    'files: for path in files {
        let rel = relative(&base, &path);
        if let Some(filter) = &filter {
            let name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            if !filter.matches_with(&rel, GLOB_OPTIONS) && !filter.matches_with(&name, GLOB_OPTIONS)
            {
                continue;
            }
        }
        if fs::metadata(&path).is_ok_and(|meta| meta.len() > MAX_SEARCH_BYTES) {
            continue;
        }
        let Ok(bytes) = fs::read(&path) else {
            continue;
        };
        if bytes.iter().take(8192).any(|&byte| byte == 0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        for (index, line) in text.lines().enumerate() {
            if regex.is_match(line) {
                let line: String = line.chars().take(300).collect();
                out.push(format!("{rel}:{}: {line}", index + 1));
                if out.len() >= MAX_MATCHES {
                    out.push(format!(
                        "[… más de {MAX_MATCHES} coincidencias: afina la búsqueda]"
                    ));
                    break 'files;
                }
            }
        }
    }
    if out.is_empty() {
        return Ok("[sin coincidencias]".to_owned());
    }
    Ok(out.join("\n"))
}

fn write_file(cwd: &Path, args: &Value) -> Result<String, String> {
    let path = resolve(cwd, text_arg(args, "path")?);
    let content = text_arg(args, "content")?;
    let existed = path.exists();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("no se pudo crear {}: {error}", parent.display()))?;
    }
    fs::write(&path, content)
        .map_err(|error| format!("no se pudo escribir {}: {error}", path.display()))?;
    Ok(format!(
        "{} {} ({} bytes)",
        if existed { "Sustituido" } else { "Creado" },
        path.display(),
        content.len()
    ))
}

fn edit_file(cwd: &Path, args: &Value) -> Result<String, String> {
    let path = resolve(cwd, text_arg(args, "path")?);
    let old = text_arg(args, "old_string")?;
    let new = text_arg(args, "new_string")?;
    let all = args.get("replace_all").and_then(Value::as_bool) == Some(true);
    if old.is_empty() {
        return Err("old_string está vacío: para crear un archivo usa write_file".to_owned());
    }
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("no se pudo leer {}: {error}", path.display()))?;
    // El modelo escribe con \n; si el archivo usa \r\n, se busca con \r\n.
    let (old, new) = if !text.contains(old) && text.contains("\r\n") && !old.contains('\r') {
        (old.replace('\n', "\r\n"), new.replace('\n', "\r\n"))
    } else {
        (old.to_owned(), new.to_owned())
    };
    let count = text.matches(&old).count();
    if count == 0 {
        return Err(format!("no se encontró old_string en {}", path.display()));
    }
    if count > 1 && !all {
        return Err(format!(
            "old_string aparece {count} veces en {}: añade contexto o usa replace_all",
            path.display()
        ));
    }
    let updated = if all {
        text.replace(&old, &new)
    } else {
        text.replacen(&old, &new, 1)
    };
    fs::write(&path, updated)
        .map_err(|error| format!("no se pudo escribir {}: {error}", path.display()))?;
    Ok(format!("Editado {} ({count} cambio(s))", path.display()))
}

/// El intérprete de los comandos: PowerShell en Windows, `sh` en lo demás. La clave de la API no llega
/// al comando: un `$env:AF_AGENT_KEY` no la encontraría.
fn shell(command: &str) -> Command {
    let mut shell = if cfg!(windows) {
        let mut shell = Command::new("powershell.exe");
        shell.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &format!("[Console]::OutputEncoding = [Text.Encoding]::UTF8; {command}"),
        ]);
        shell
    } else {
        let mut shell = Command::new("sh");
        shell.args(["-c", command]);
        shell
    };
    shell.env_remove(crate::KEY_ENV);
    shell
}

fn run_command(cwd: &Path, args: &Value, cancelled: &AtomicBool) -> Outcome {
    let command = match text_arg(args, "command") {
        Ok(command) => command,
        Err(error) => return Outcome::failed(error),
    };
    let timeout = args
        .get("timeout_seconds")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_TIMEOUT_S)
        .clamp(1, MAX_TIMEOUT_S);
    let mut child = match shell(command)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(error) => return Outcome::failed(format!("no se pudo lanzar el comando: {error}")),
    };
    let pipe = |reader: Option<Box<dyn Read + Send>>| {
        thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut reader) = reader {
                let _ = reader.read_to_end(&mut bytes);
            }
            bytes
        })
    };
    let stdout = pipe(
        child
            .stdout
            .take()
            .map(|out| Box::new(out) as Box<dyn Read + Send>),
    );
    let stderr = pipe(
        child
            .stderr
            .take()
            .map(|err| Box::new(err) as Box<dyn Read + Send>),
    );
    let start = Instant::now();
    let mut stopped = None;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {}
            Err(_) => break None,
        }
        if cancelled.load(Ordering::SeqCst) {
            stopped = Some("[cancelado]");
        } else if start.elapsed() > Duration::from_secs(timeout) {
            stopped = Some("[se pasó del tiempo y se detuvo]");
        }
        if stopped.is_some() {
            let _ = child.kill();
            break child.wait().ok();
        }
        thread::sleep(Duration::from_millis(50));
    };
    let mut output = String::from_utf8_lossy(&stdout.join().unwrap_or_default()).into_owned();
    let errors = String::from_utf8_lossy(&stderr.join().unwrap_or_default()).into_owned();
    if !errors.trim().is_empty() {
        if !output.is_empty() && !output.ends_with('\n') {
            output.push('\n');
        }
        output.push_str(&errors);
    }
    if let Some(note) = stopped {
        output.push_str(&format!("\n{note}"));
    }
    let exit = status.and_then(|status| status.code());
    if output.trim().is_empty() {
        output = "[sin salida]".to_owned();
    }
    let output = format!(
        "{}\n[código de salida: {}]",
        output.trim_end(),
        exit.map_or_else(|| "?".to_owned(), |code| code.to_string())
    );
    Outcome {
        ok: stopped.is_none() && exit == Some(0),
        output: cap(output),
        exit,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> tempfile::TempDir {
        tempfile::tempdir().expect("carpeta temporal")
    }

    fn call(cwd: &Path, name: &str, args: Value) -> Outcome {
        run(cwd, name, &args, &AtomicBool::new(false))
    }

    #[test]
    fn paths_resolve_against_the_folder_without_climbing_out_silently() {
        let cwd = Path::new(r"D:\p");
        assert_eq!(resolve(cwd, "src/a.rs"), Path::new(r"D:\p\src\a.rs"));
        assert_eq!(resolve(cwd, r"..\otra\b"), Path::new(r"D:\otra\b"));
        assert!(inside(cwd, &resolve(cwd, "src")));
        assert!(!inside(cwd, &resolve(cwd, r"..\otra")));
        assert!(!inside(cwd, Path::new(r"D:\pp\x")));
        assert!(inside(Path::new(r"d:\P"), Path::new(r"D:\p\x")));
    }

    #[test]
    fn write_read_and_edit_a_file() {
        let dir = dir();
        let cwd = dir.path();
        assert!(
            call(
                cwd,
                "write_file",
                json!({"path": "sub/a.txt", "content": "uno\ndos\ntres\n"})
            )
            .ok
        );
        let read = call(cwd, "read_file", json!({"path": "sub/a.txt"}));
        assert!(read.output.contains("     2\tdos"), "{}", read.output);
        let part = call(
            cwd,
            "read_file",
            json!({"path": "sub/a.txt", "offset": 2, "limit": 1}),
        );
        assert!(part.output.contains("dos") && !part.output.contains("uno"));
        assert!(part.output.contains("quedan 1"));
        assert!(
            call(
                cwd,
                "edit_file",
                json!({"path": "sub/a.txt", "old_string": "dos", "new_string": "2"})
            )
            .ok
        );
        assert_eq!(
            fs::read_to_string(cwd.join("sub/a.txt")).expect("leer"),
            "uno\n2\ntres\n"
        );
        let missing = call(
            cwd,
            "edit_file",
            json!({"path": "sub/a.txt", "old_string": "cuatro", "new_string": "4"}),
        );
        assert!(!missing.ok);
    }

    #[test]
    fn an_ambiguous_edit_is_refused_unless_it_replaces_all() {
        let dir = dir();
        let cwd = dir.path();
        fs::write(cwd.join("b.txt"), "x x x").expect("escribir");
        let refused = call(
            cwd,
            "edit_file",
            json!({"path": "b.txt", "old_string": "x", "new_string": "y"}),
        );
        assert!(!refused.ok && refused.output.contains("3 veces"));
        assert!(
            call(
                cwd,
                "edit_file",
                json!({"path": "b.txt", "old_string": "x", "new_string": "y", "replace_all": true})
            )
            .ok
        );
        assert_eq!(
            fs::read_to_string(cwd.join("b.txt")).expect("leer"),
            "y y y"
        );
    }

    #[test]
    fn an_edit_keeps_crlf_files_working() {
        let dir = dir();
        let cwd = dir.path();
        fs::write(cwd.join("c.txt"), "a\r\nb\r\nc\r\n").expect("escribir");
        assert!(
            call(
                cwd,
                "edit_file",
                json!({"path": "c.txt", "old_string": "a\nb", "new_string": "a\nB"})
            )
            .ok
        );
        assert_eq!(
            fs::read_to_string(cwd.join("c.txt")).expect("leer"),
            "a\r\nB\r\nc\r\n"
        );
    }

    #[test]
    fn find_and_search_skip_what_does_not_matter() {
        let dir = dir();
        let cwd = dir.path();
        fs::create_dir_all(cwd.join("src")).expect("carpeta");
        fs::create_dir_all(cwd.join("node_modules/x")).expect("carpeta");
        fs::write(cwd.join("src/main.rs"), "fn main() {\n    hola();\n}\n").expect("escribir");
        fs::write(cwd.join("node_modules/x/main.rs"), "hola").expect("escribir");
        let found = call(cwd, "find_files", json!({"pattern": "**/*.rs"}));
        assert_eq!(found.output, "src/main.rs");
        let hits = call(
            cwd,
            "search_text",
            json!({"pattern": "hol[a]", "glob": "*.rs"}),
        );
        assert_eq!(hits.output, "src/main.rs:2:     hola();");
        let none = call(cwd, "search_text", json!({"pattern": "adiós"}));
        assert_eq!(none.output, "[sin coincidencias]");
        let listed = call(cwd, "list_directory", json!({}));
        assert!(listed.output.contains("src/"));
    }

    #[test]
    fn a_command_returns_its_output_and_its_code() {
        let dir = dir();
        let ok = call(dir.path(), "run_command", json!({"command": "echo hola"}));
        assert!(ok.ok, "{}", ok.output);
        assert!(ok.output.contains("hola"));
        assert_eq!(ok.exit, Some(0));
        let failed = call(dir.path(), "run_command", json!({"command": "exit 3"}));
        assert!(!failed.ok);
        assert_eq!(failed.exit, Some(3));
    }

    #[test]
    fn the_api_key_does_not_reach_the_commands() {
        let command = shell("echo hola");
        assert!(
            command
                .get_envs()
                .any(|(name, value)| name == crate::KEY_ENV && value.is_none()),
            "la clave debe quitarse del entorno del comando"
        );
    }

    #[test]
    fn plan_mode_offers_nothing_that_writes() {
        let names = |plan: bool| -> Vec<String> {
            definitions(plan)
                .iter()
                .filter_map(|tool| {
                    tool.pointer("/function/name")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .collect()
        };
        assert!(names(false).contains(&"write_file".to_owned()));
        assert!(
            !names(true)
                .iter()
                .any(|name| name == "write_file" || name == "edit_file")
        );
        assert!(names(true).contains(&"run_command".to_owned()));
    }

    #[test]
    fn each_tool_says_its_kind_and_its_permission() {
        let cwd = Path::new(r"D:\p");
        let edit = prepare(
            cwd,
            "edit_file",
            &json!({"path": "a", "old_string": "x", "new_string": "y"}),
        )
        .expect("prepara");
        assert_eq!(edit.kind, "edit");
        assert_eq!(edit.permission, Some(("edit", r"D:\p\a".to_owned())));
        assert_eq!(edit.raw_input["path"], r"D:\p\a");
        let command =
            prepare(cwd, "run_command", &json!({"command": "git status"})).expect("prepara");
        assert_eq!(command.kind, "execute");
        assert_eq!(command.permission, Some(("bash", "git status".to_owned())));
        assert!(prepare(cwd, "borrar_todo", &json!({})).is_err());
        assert!(prepare(cwd, "read_file", &json!({})).is_err());
    }
}
