//! Resolución y validación de ejecutables: [`Executable::resolve`].
//!
//! Lanzar un `.cmd` o un `.bat` obliga a Windows a pasar por `cmd.exe`, con su escapado frágil (la clase
//! de vulnerabilidades *BatBadBut*), su límite de 8191 caracteres y un proceso intermedio que se queda
//! fuera de la contención del árbol. Los CLIs que se instalan con npm solo traen eso en el `PATH`: un
//! shim `.cmd` que, en realidad, se limita a lanzar un `.exe`. [`Executable::resolve`] lee el shim, saca
//! de él el `.exe` real y devuelve ese: lo único que llega a `spawn` es lo que se validó.
//!
//! # Reglas
//!
//! 1. **Solo rutas absolutas y existentes** que apunten a un archivo. No se busca en el `PATH` ni se
//!    canonicaliza (en Windows daría rutas `\\?\` que `cmd.exe` no entiende): la ruta es la que se
//!    pasó.
//! 2. **En Windows**, si el candidato es un `.cmd`, `.bat` o `.ps1` (sin distinguir mayúsculas), se lee
//!    como shim de npm y se busca la línea que reenvía los argumentos (`%*` o `$args`):
//!    - `"%dp0%\node_modules\…\x.exe" %*` → [`ExecutableKind::Native`] con ese `.exe`;
//!    - `node "%dp0%\node_modules\…\cli.js" %*` → [`ExecutableKind::NodeScript`]: `node.exe` (el de al
//!      lado del shim o, si no hay, el primero del `PATH`) más el script;
//!    - cualquier otra cosa (el destino no existe, lleva variables, es una ruta absoluta, el shim es
//!      mayor de 64 KiB…) → [`ExecutableKind::ShimOnly`], con la ruta del propio shim.
//! 3. **En Unix** no hay shims: la extensión no significa nada y el candidato es siempre
//!    [`ExecutableKind::Native`].
//! 4. Con un `ShimOnly`, [`Executable::check_args`] rechaza los argumentos con saltos de línea.
//!
//! Un `.ps1` que no se puede resolver queda como `ShimOnly`, pero `CreateProcess` no sabe lanzarlo: el
//! spawn dará un [`ProcessError::Spawn`](crate::ProcessError::Spawn).
//!
//! ```
//! use af_process::{Executable, ExecutableKind, ExecutableRejected};
//!
//! # fn main() -> Result<(), Box<dyn std::error::Error>> {
//! // Un binario existente y con ruta absoluta (aquí, el del propio doctest).
//! let this = Executable::resolve(std::env::current_exe()?)?;
//! assert_eq!(this.kind(), ExecutableKind::Native);
//!
//! // Lo demás se rechaza con un motivo.
//! assert!(matches!(
//!     Executable::resolve("agent.exe"),
//!     Err(ExecutableRejected::NotAbsolute { .. })
//! ));
//! # Ok(())
//! # }
//! ```

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use thiserror::Error;

use crate::spec::{Executable, ExecutableKind};

/// El tamaño máximo de un shim que se lee. Los de npm pesan unos cientos de bytes: uno mayor no es un
/// shim.
const MAX_SHIM_BYTES: usize = 64 * 1024;

/// El nombre del intérprete de los scripts de Node en Windows.
const NODE_EXE: &str = "node.exe";

/// Los caracteres que no pueden aparecer en la parte relativa de la ruta de un shim: empiezan una
/// variable (`%`, `$`, `!`), escapan o encadenan órdenes (`^`, `&`, `|`, `<`, `>`, `` ` ``) o no son
/// válidos en un nombre de archivo (`:`, `*`, `?`, `"`). Con cualquiera, el shim no es lo bastante simple
/// para entenderlo sin ejecutarlo.
const FORBIDDEN_IN_TARGET: [char; 13] = [
    '%', '$', '!', '^', '&', '|', '<', '>', '`', ':', '*', '?', '"',
];

/// Por qué [`Executable::resolve`] rechazó un candidato.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum ExecutableRejected {
    /// La ruta no es absoluta (o está vacía). No se busca en el `PATH`: hay que pasar la ruta completa.
    #[error("the executable path `{}` is not absolute", .path.display())]
    NotAbsolute {
        /// La ruta que se pasó.
        path: PathBuf,
    },
    /// La ruta no existe.
    #[error("the executable `{}` does not exist", .path.display())]
    NotFound {
        /// La ruta que se pasó.
        path: PathBuf,
    },
    /// La ruta existe, pero no es un archivo (es un directorio, por ejemplo).
    #[error("`{}` is not a file", .path.display())]
    NotAFile {
        /// La ruta que se pasó.
        path: PathBuf,
    },
    /// No se pudo consultar la ruta (por ejemplo, por falta de permisos).
    #[error("cannot inspect `{}`: {source}", .path.display())]
    Unreadable {
        /// La ruta que se pasó.
        path: PathBuf,
        /// El error del sistema operativo.
        #[source]
        source: io::Error,
    },
}

/// Por qué [`Executable::check_args`] rechazó un argumento.
///
/// El mensaje no incluye el argumento: puede ser un prompt.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[non_exhaustive]
pub enum ArgRejected {
    /// El argumento tiene un salto de línea (`\n` o `\r`), que `cmd.exe` toma por el final de la orden:
    /// lo que viniera después se ejecutaría como otra.
    #[error(
        "argument {index} contains a line break, which a shim run through cmd.exe cannot carry"
    )]
    LineBreak {
        /// La posición del argumento en la lista que se comprobó, empezando en 0.
        index: usize,
    },
}

impl Executable {
    /// Valida `candidate` y lo convierte en un `Executable`. Ver las [reglas](self#reglas) del módulo.
    ///
    /// # Errors
    ///
    /// [`ExecutableRejected`] si la ruta no es absoluta, no existe, no es un archivo o no se puede
    /// consultar. Un shim que no se puede resolver **no** es un error: devuelve un
    /// [`ExecutableKind::ShimOnly`].
    pub fn resolve(candidate: impl AsRef<Path>) -> Result<Self, ExecutableRejected> {
        resolve_with(candidate.as_ref(), &Context::system())
    }

    /// Comprueba los argumentos que se van a pasar a este ejecutable. Solo hace algo con un
    /// [`ExecutableKind::ShimOnly`]: rechaza los que contengan un salto de línea (`\n` o `\r`). Con
    /// cualquier otro tipo, que se lanza sin `cmd.exe`, acepta todo.
    ///
    /// `spawn` la llama antes de lanzar nada. `args` son los del [`ProcessSpec`](crate::ProcessSpec),
    /// sin el script de un `NodeScript`.
    ///
    /// # Errors
    ///
    /// [`ArgRejected::LineBreak`] con la posición del primer argumento afectado.
    pub fn check_args<I, A>(&self, args: I) -> Result<(), ArgRejected>
    where
        I: IntoIterator<Item = A>,
        A: AsRef<OsStr>,
    {
        if self.kind() != ExecutableKind::ShimOnly {
            return Ok(());
        }
        for (index, arg) in args.into_iter().enumerate() {
            // Los bytes codificados son un superconjunto de ASCII también en Windows (WTF-8): `\n` y
            // `\r` no pueden formar parte de otro carácter.
            if arg
                .as_ref()
                .as_encoded_bytes()
                .iter()
                .any(|byte| matches!(byte, b'\n' | b'\r'))
            {
                return Err(ArgRejected::LineBreak { index });
            }
        }
        Ok(())
    }
}

/// Lo que cambia entre el sistema real y los tests.
struct Context {
    /// ¿Se aplican las reglas de Windows (shims)? Siempre `cfg!(windows)`, salvo en los tests.
    windows: bool,
    /// El valor de `PATH`, donde se busca `node.exe` si no está al lado del shim.
    path: Option<OsString>,
}

impl Context {
    fn system() -> Self {
        Self {
            windows: cfg!(windows),
            path: env::var_os("PATH"),
        }
    }
}

fn resolve_with(candidate: &Path, ctx: &Context) -> Result<Executable, ExecutableRejected> {
    check_file(candidate)?;
    let Some(dialect) = Dialect::of(candidate).filter(|_| ctx.windows) else {
        // No es un shim.
        return Ok(Executable::from_validated(
            candidate.to_path_buf(),
            ExecutableKind::Native,
        ));
    };
    Ok(resolve_shim(candidate, dialect, ctx).unwrap_or_else(|| {
        Executable::from_validated(candidate.to_path_buf(), ExecutableKind::ShimOnly)
    }))
}

/// La regla 1: ruta absoluta que existe y es un archivo.
fn check_file(path: &Path) -> Result<(), ExecutableRejected> {
    let path_buf = || path.to_path_buf();
    if !path.is_absolute() {
        return Err(ExecutableRejected::NotAbsolute { path: path_buf() });
    }
    match fs::metadata(path) {
        Ok(metadata) if metadata.is_file() => Ok(()),
        Ok(_) => Err(ExecutableRejected::NotAFile { path: path_buf() }),
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            Err(ExecutableRejected::NotFound { path: path_buf() })
        }
        Err(source) => Err(ExecutableRejected::Unreadable {
            path: path_buf(),
            source,
        }),
    }
}

fn is_file(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|metadata| metadata.is_file())
}

/// Los dos lenguajes de shim que genera npm en Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Dialect {
    /// `.cmd` y `.bat`: la carpeta del shim es `%dp0%` o `%~dp0` y los argumentos van en `%*`.
    Cmd,
    /// `.ps1`: la carpeta del shim es `$basedir` y los argumentos van en `$args`.
    PowerShell,
}

impl Dialect {
    /// El lenguaje del shim según la extensión, sin distinguir mayúsculas; `None` si no es un shim.
    fn of(path: &Path) -> Option<Self> {
        let extension = path.extension()?.to_str()?;
        if extension.eq_ignore_ascii_case("cmd") || extension.eq_ignore_ascii_case("bat") {
            Some(Self::Cmd)
        } else if extension.eq_ignore_ascii_case("ps1") {
            Some(Self::PowerShell)
        } else {
            None
        }
    }

    /// Cómo se escribe la carpeta del shim.
    fn base_names(self) -> &'static [&'static str] {
        match self {
            Self::Cmd => &["%dp0%", "%~dp0"],
            Self::PowerShell => &["$basedir"],
        }
    }

    /// La marca de que una línea reenvía los argumentos del shim al programa.
    fn passthrough(self) -> &'static str {
        match self {
            Self::Cmd => "%*",
            Self::PowerShell => "$args",
        }
    }

    /// `%dp0%` ya lleva la barra final y se puede escribir pegado al resto; `$basedir` es una variable
    /// y exige un separador (`$basedirx` sería otra).
    fn needs_separator(self) -> bool {
        self == Self::PowerShell
    }

    /// La línea sin la sangría y, en cmd, sin los `@` que silencian el eco de la orden.
    fn command_text(self, line: &str) -> &str {
        let line = line.trim_start();
        match self {
            Self::Cmd => line.trim_start_matches('@'),
            Self::PowerShell => line,
        }
    }

    fn is_comment(self, line: &str) -> bool {
        let line = self.command_text(line);
        match self {
            Self::Cmd => {
                line.starts_with("::")
                    || line.eq_ignore_ascii_case("rem")
                    || line
                        .get(..4)
                        .is_some_and(|head| head.eq_ignore_ascii_case("rem "))
            }
            Self::PowerShell => line.starts_with('#'),
        }
    }
}

/// Qué lanza un shim, con rutas relativas a su carpeta.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Target {
    /// Un `.exe`.
    Exe(PathBuf),
    /// Un script de Node.
    NodeScript(PathBuf),
}

/// Lee `shim` y construye el `Executable` al que apunta, o `None` si no se puede resolver.
fn resolve_shim(shim: &Path, dialect: Dialect, ctx: &Context) -> Option<Executable> {
    let dir = shim.parent()?;
    let content = read_shim(shim)?;
    match parse_shim(&content, dialect)? {
        Target::Exe(relative) => {
            let exe = dir.join(relative);
            is_file(&exe).then(|| Executable::from_validated(exe, ExecutableKind::Native))
        }
        Target::NodeScript(relative) => {
            let script = dir.join(relative);
            if !is_file(&script) {
                return None;
            }
            let node = find_node(dir, ctx)?;
            Some(Executable::from_validated_node_script(node, script))
        }
    }
}

/// El contenido del shim, o `None` si no se puede leer o es demasiado grande para serlo.
fn read_shim(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(MAX_SHIM_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > MAX_SHIM_BYTES {
        return None;
    }
    // Solo importan los tokens ASCII: una decodificación con pérdida basta.
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// El `node.exe` con el que se lanza un script: el que está junto al shim (es lo que hacen los shims de
/// npm con su `IF EXIST`) o, si no hay, el primero del `PATH`. Las entradas relativas del `PATH` no
/// cuentan: dependerían del directorio de trabajo.
fn find_node(shim_dir: &Path, ctx: &Context) -> Option<PathBuf> {
    let beside = shim_dir.join(NODE_EXE);
    if is_file(&beside) {
        return Some(beside);
    }
    env::split_paths(ctx.path.as_deref()?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(NODE_EXE))
        .find(|candidate| is_file(candidate))
}

/// Busca en el texto del shim la línea que lanza el programa y devuelve su destino. Decide la primera.
///
/// Es una función pura (sin disco): no comprueba que el destino exista.
fn parse_shim(content: &str, dialect: Dialect) -> Option<Target> {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    content
        .lines()
        .filter(|line| !dialect.is_comment(line))
        .find_map(|line| parse_invocation(line, dialect))
}

/// El destino de una línea, si es de las que reenvían los argumentos.
fn parse_invocation(line: &str, dialect: Dialect) -> Option<Target> {
    let line = dialect.command_text(line);
    if !line.to_ascii_lowercase().contains(dialect.passthrough()) {
        return None;
    }
    let tokens = tokenize(line);
    let mut exe = None;
    for (index, token) in tokens.iter().enumerate() {
        let Some(relative) = relative_target(token, dialect) else {
            continue;
        };
        match extension_of(&relative).as_deref() {
            // Un script cuenta solo si lo lanza `node`: con otro programa delante (`tool.exe data.js`)
            // el script es un argumento.
            Some("js" | "cjs" | "mjs") => {
                let after_node = index
                    .checked_sub(1)
                    .is_some_and(|before| is_node(&tokens[before], dialect));
                if after_node {
                    return Some(Target::NodeScript(relative));
                }
            }
            Some("exe") => exe = Some(relative),
            _ => {}
        }
    }
    exe.map(Target::Exe)
}

/// Parte la línea en palabras por los espacios que no están entre comillas, quitando las comillas.
fn tokenize(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in line.chars() {
        match ch {
            '"' => quoted = !quoted,
            ch if ch.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            ch => current.push(ch),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

/// Lo que sigue a la carpeta del shim en `token` (`%dp0%\a\b.exe` → `a\b.exe`), sin los separadores
/// iniciales; `None` si `token` no empieza por ella.
fn after_base(token: &str, dialect: Dialect) -> Option<&str> {
    dialect.base_names().iter().find_map(|name| {
        let head = token.get(..name.len())?;
        if !head.eq_ignore_ascii_case(name) {
            return None;
        }
        let rest = &token[name.len()..];
        let relative = rest.trim_start_matches(['\\', '/']);
        if dialect.needs_separator() && relative.len() == rest.len() {
            return None;
        }
        Some(relative)
    })
}

/// La ruta relativa a la carpeta del shim que nombra `token`, si es de la forma `%dp0%\…` y no tiene
/// nada que haya que ejecutar para entenderla.
fn relative_target(token: &str, dialect: Dialect) -> Option<PathBuf> {
    let rest = after_base(token, dialect)?;
    if rest
        .chars()
        .any(|ch| ch.is_control() || FORBIDDEN_IN_TARGET.contains(&ch))
    {
        return None;
    }
    let mut relative = PathBuf::new();
    for part in rest
        .split(['\\', '/'])
        .filter(|part| !matches!(*part, "" | "."))
    {
        relative.push(part);
    }
    (!relative.as_os_str().is_empty()).then_some(relative)
}

/// La extensión en minúsculas.
fn extension_of(path: &Path) -> Option<String> {
    Some(path.extension()?.to_str()?.to_ascii_lowercase())
}

/// ¿Nombra `token` al intérprete de Node? Son las formas que escribe cmd-shim: `node`, `node.exe`,
/// `%_prog%` (la variable donde el shim pone uno de los dos), `node$exe` de PowerShell o el `node.exe`
/// de la carpeta del shim. Una ruta absoluta a otro `node.exe` no vale: se ignoraría.
fn is_node(token: &str, dialect: Dialect) -> bool {
    let is_name = |name: &str| {
        ["node", "node.exe", "node$exe", "%_prog%"]
            .iter()
            .any(|known| name.eq_ignore_ascii_case(known))
    };
    is_name(token) || after_base(token, dialect).is_some_and(is_name)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    const OPENCODE_CMD: &str = include_str!("../../../fixtures/shims/opencode.cmd");
    const OPENCODE_PS1: &str = include_str!("../../../fixtures/shims/opencode.ps1");
    const NODE_SCRIPT_CMD: &str = include_str!("../../../fixtures/shims/node-script.cmd");
    const NODE_SCRIPT_PS1: &str = include_str!("../../../fixtures/shims/node-script.ps1");
    const CUSTOM_WRAPPER_CMD: &str = include_str!("../../../fixtures/shims/custom-wrapper.cmd");

    fn rel(parts: &[&str]) -> PathBuf {
        parts.iter().collect()
    }

    fn opencode_exe() -> PathBuf {
        rel(&["node_modules", "@opencode", "cli", "bin", "opencode.exe"])
    }

    fn node_script() -> PathBuf {
        rel(&["node_modules", "tool", "bin", "cli.js"])
    }

    // -- El parser, sin disco. ---------------------------------------------------------------------

    #[test]
    fn the_real_opencode_shims_name_opencode_exe() {
        assert_eq!(
            parse_shim(OPENCODE_CMD, Dialect::Cmd),
            Some(Target::Exe(opencode_exe()))
        );
        assert_eq!(
            parse_shim(OPENCODE_PS1, Dialect::PowerShell),
            Some(Target::Exe(opencode_exe()))
        );
    }

    #[test]
    fn line_endings_and_a_bom_do_not_matter() {
        let lf = OPENCODE_CMD.replace("\r\n", "\n");
        let crlf = lf.replace('\n', "\r\n");
        let bom = format!("\u{feff}{lf}");
        for content in [lf, crlf, bom] {
            assert_eq!(
                parse_shim(&content, Dialect::Cmd),
                Some(Target::Exe(opencode_exe()))
            );
        }
        // El BOM delante de la propia línea de invocación.
        assert_eq!(
            parse_shim("\u{feff}\"%dp0%\\a.exe\" %*", Dialect::Cmd),
            Some(Target::Exe(rel(&["a.exe"])))
        );
    }

    #[test]
    fn the_folder_variable_can_be_written_in_either_form_and_in_any_case() {
        for base in ["%dp0%", "%~dp0", "%DP0%", "%~DP0"] {
            for separator in ["\\", "/", "", "\\\\"] {
                let line = format!("\"{base}{separator}bin\\x.exe\" %*");
                assert_eq!(
                    parse_shim(&line, Dialect::Cmd),
                    Some(Target::Exe(rel(&["bin", "x.exe"]))),
                    "{line}"
                );
            }
        }
        // Sin comillas (sin espacios en la ruta) y con el `@` que silencia el eco delante.
        for line in [
            "%~dp0\\x.exe %*",
            "@%~dp0\\x.exe %*",
            "  @@\"%~dp0\\x.exe\" %*",
        ] {
            assert_eq!(
                parse_shim(line, Dialect::Cmd),
                Some(Target::Exe(rel(&["x.exe"]))),
                "{line}"
            );
        }
        assert_eq!(
            parse_shim("& \"$BaseDir/x.exe\" $Args", Dialect::PowerShell),
            Some(Target::Exe(rel(&["x.exe"])))
        );
    }

    #[test]
    fn a_path_with_spaces_and_parent_components_is_kept_as_written() {
        assert_eq!(
            parse_shim("\"%dp0%\\..\\lib (x86)\\my tool\\x.exe\"  %*", Dialect::Cmd),
            Some(Target::Exe(rel(&["..", "lib (x86)", "my tool", "x.exe"])))
        );
    }

    #[test]
    fn node_script_shims_name_node_and_the_script() {
        for (name, content, dialect) in [
            ("cmd-shim", NODE_SCRIPT_CMD, Dialect::Cmd),
            ("ps1", NODE_SCRIPT_PS1, Dialect::PowerShell),
            (
                "cmd-shim antiguo",
                "@IF EXIST \"%~dp0\\node.exe\" (\r\n  \"%~dp0\\node.exe\"  \"%~dp0\\node_modules\\tool\\bin\\cli.js\" %*\r\n) ELSE (\r\n  @SETLOCAL\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  \"%~dp0\\node_modules\\tool\\bin\\cli.js\" %*\r\n)\r\n",
                Dialect::Cmd,
            ),
            (
                "node sin ruta",
                "node \"%dp0%\\node_modules\\tool\\bin\\cli.js\" %*",
                Dialect::Cmd,
            ),
            (
                "%_prog% suelto",
                "\"%_prog%\"  \"%~dp0\\node_modules\\tool\\bin\\cli.js\" %*",
                Dialect::Cmd,
            ),
        ] {
            assert_eq!(
                parse_shim(content, dialect),
                Some(Target::NodeScript(node_script())),
                "{name}"
            );
        }
        for extension in ["cjs", "mjs"] {
            let line = format!("\"%_prog%\" \"%dp0%\\x.{extension}\" %*");
            assert_eq!(
                parse_shim(&line, Dialect::Cmd),
                Some(Target::NodeScript(PathBuf::from(format!("x.{extension}"))))
            );
        }
    }

    #[test]
    fn a_script_only_counts_when_node_runs_it() {
        // `tool.exe` recibe un `.js` como argumento: el destino es el `.exe`.
        assert_eq!(
            parse_shim("\"%dp0%\\tool.exe\" \"%dp0%\\data.js\" %*", Dialect::Cmd),
            Some(Target::Exe(rel(&["tool.exe"])))
        );
        // Un `node.exe` con ruta absoluta no es el que vamos a usar: no se resuelve.
        assert_eq!(
            parse_shim("\"C:\\Tools\\node.exe\" \"%dp0%\\cli.js\" %*", Dialect::Cmd),
            None
        );
        // Un script sin nada delante.
        assert_eq!(parse_shim("\"%dp0%\\cli.js\" %*", Dialect::Cmd), None);
    }

    #[test]
    fn unresolvable_shims_name_no_target() {
        for (name, content, dialect) in [
            ("custom-wrapper", CUSTOM_WRAPPER_CMD, Dialect::Cmd),
            ("vacío", "", Dialect::Cmd),
            ("sin %*", "\"%dp0%\\x.exe\"", Dialect::Cmd),
            ("sin $args", "& \"$basedir/x.exe\"", Dialect::PowerShell),
            ("ruta absoluta", "\"C:\\Tools\\x.exe\" %*", Dialect::Cmd),
            ("variable", "\"%dp0%\\%TOOL%\\x.exe\" %*", Dialect::Cmd),
            (
                "variable diferida",
                "\"%dp0%\\!t!\\x.exe\" %*",
                Dialect::Cmd,
            ),
            (
                "variable de ps1",
                "& \"$basedir/$dir/x.exe\" $args",
                Dialect::PowerShell,
            ),
            (
                "ps1 sin separador",
                "& \"$basedirx/x.exe\" $args",
                Dialect::PowerShell,
            ),
            ("encadena", "\"%dp0%\\x.exe&calc\" %*", Dialect::Cmd),
            ("redirige", "\"%dp0%\\x.exe>y\" %*", Dialect::Cmd),
            ("unidad", "\"%dp0%\\C:\\x.exe\" %*", Dialect::Cmd),
            ("flujo alterno", "\"%dp0%\\x.exe:s\" %*", Dialect::Cmd),
            ("solo la carpeta", "\"%dp0%\" %*", Dialect::Cmd),
            ("otra extensión", "\"%dp0%\\x.dll\" %*", Dialect::Cmd),
            ("control", "\"%dp0%\\x\u{1b}.exe\" %*", Dialect::Cmd),
            ("cmd en un ps1", OPENCODE_CMD, Dialect::PowerShell),
            ("ps1 en un cmd", OPENCODE_PS1, Dialect::Cmd),
        ] {
            assert_eq!(parse_shim(content, dialect), None, "{name}");
        }
    }

    #[test]
    fn comments_are_not_invocations() {
        for line in [
            "REM \"%dp0%\\x.exe\" %*",
            "rem \"%dp0%\\x.exe\" %*",
            "@REM \"%dp0%\\x.exe\" %*",
            "   :: \"%dp0%\\x.exe\" %*",
        ] {
            assert_eq!(parse_shim(line, Dialect::Cmd), None, "{line}");
        }
        assert_eq!(
            parse_shim("# & \"$basedir/x.exe\" $args", Dialect::PowerShell),
            None
        );
        // Pero la línea real que viene después sí vale.
        assert_eq!(
            parse_shim(
                "REM \"%dp0%\\old.exe\" %*\r\n\"%dp0%\\new.exe\" %*",
                Dialect::Cmd
            ),
            Some(Target::Exe(rel(&["new.exe"])))
        );
    }

    #[test]
    fn the_first_invocation_decides() {
        let content = "\"%dp0%\\first.exe\" %*\r\n\"%dp0%\\second.exe\" %*\r\n";
        assert_eq!(
            parse_shim(content, Dialect::Cmd),
            Some(Target::Exe(rel(&["first.exe"])))
        );
    }

    #[test]
    fn tokenize_splits_on_unquoted_whitespace_only() {
        assert_eq!(
            tokenize("a  \"b c\"\td \"\" e\"f g\"h"),
            ["a", "b c", "d", "ef gh"]
        );
        assert!(tokenize("   ").is_empty());
    }

    #[test]
    fn dialect_follows_the_extension_case_insensitively() {
        for (name, expected) in [
            ("a.cmd", Some(Dialect::Cmd)),
            ("a.CMD", Some(Dialect::Cmd)),
            ("a.Bat", Some(Dialect::Cmd)),
            ("a.ps1", Some(Dialect::PowerShell)),
            ("a.PS1", Some(Dialect::PowerShell)),
            ("a.exe", None),
            ("a.cmd.exe", None),
            ("a", None),
            ("cmd", None),
            (".cmd", None),
            ("a.cmd.txt", None),
        ] {
            assert_eq!(Dialect::of(Path::new(name)), expected, "{name}");
        }
    }

    // -- La resolución, con archivos de verdad. Las reglas de Windows se prueban en todos los SO. ---

    /// Un directorio temporal que se borra al soltarlo.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            static COUNTER: AtomicU32 = AtomicU32::new(0);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |elapsed| elapsed.as_nanos());
            let name = format!(
                "af-process-executable-{}-{}-{nanos}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            );
            let path = env::temp_dir().join(name);
            fs::create_dir_all(&path).expect("create the temp dir");
            Self(path)
        }

        fn write(&self, relative: &str, content: &[u8]) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().expect("has a parent")).expect("create parents");
            fs::write(&path, content).expect("write the file");
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn windows(path: Option<&OsStr>) -> Context {
        Context {
            windows: true,
            path: path.map(OsStr::to_os_string),
        }
    }

    fn unix() -> Context {
        Context {
            windows: false,
            path: None,
        }
    }

    #[test]
    fn a_cmd_shim_resolves_to_the_exe_it_launches() {
        let dir = TempDir::new();
        let shim = dir.write("opencode.cmd", OPENCODE_CMD.as_bytes());
        let exe = dir.write("node_modules/@opencode/cli/bin/opencode.exe", b"MZ");

        let resolved = resolve_with(&shim, &windows(None)).expect("resolves");
        assert_eq!(resolved.path(), exe);
        assert_eq!(resolved.kind(), ExecutableKind::Native);
        assert_eq!(resolved.script(), None);
    }

    #[test]
    fn a_ps1_shim_and_the_shim_extensions_in_any_case_resolve_too() {
        let dir = TempDir::new();
        let exe = dir.write("node_modules/@opencode/cli/bin/opencode.exe", b"MZ");
        for (name, content) in [
            ("opencode.ps1", OPENCODE_PS1),
            ("opencode.PS1", OPENCODE_PS1),
            ("opencode.CMD", OPENCODE_CMD),
            ("opencode.bat", OPENCODE_CMD),
        ] {
            let shim = dir.write(name, content.as_bytes());
            let resolved = resolve_with(&shim, &windows(None)).expect("resolves");
            assert_eq!(resolved.path(), exe, "{name}");
            assert_eq!(resolved.kind(), ExecutableKind::Native, "{name}");
        }
    }

    #[test]
    fn a_shim_that_cannot_be_resolved_stays_shim_only() {
        let dir = TempDir::new();
        let assert_shim_only = |shim: &Path| {
            let resolved = resolve_with(shim, &windows(None)).expect("a shim is valid");
            assert_eq!(resolved.path(), shim);
            assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);
            assert_eq!(resolved.script(), None);
        };
        let opencode = dir.write("opencode.cmd", OPENCODE_CMD.as_bytes());
        // Un envoltorio hecho a mano.
        assert_shim_only(&dir.write("custom.cmd", CUSTOM_WRAPPER_CMD.as_bytes()));
        // El destino no existe (npm roto).
        assert_shim_only(&opencode);
        // Una carpeta con el nombre del destino no es un archivo.
        fs::create_dir_all(dir.0.join("node_modules/@opencode/cli/bin/opencode.exe"))
            .expect("create the folder");
        assert_shim_only(&opencode);
    }

    #[test]
    fn an_unreadable_or_huge_shim_stays_shim_only() {
        let dir = TempDir::new();
        dir.write("node_modules/@opencode/cli/bin/opencode.exe", b"MZ");
        // La línea buena, pero detrás de más de 64 KiB de comentarios.
        let mut huge = "REM padding\r\n".repeat(MAX_SHIM_BYTES / 13 + 100);
        huge.push_str(OPENCODE_CMD);
        assert!(huge.len() > MAX_SHIM_BYTES);
        let shim = dir.write("huge.cmd", huge.as_bytes());
        let resolved = resolve_with(&shim, &windows(None)).expect("a shim is valid");
        assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);

        // Un archivo que no es texto.
        let binary = dir.write("binary.cmd", &[0xff, 0xfe, 0x00, 0x80, b'%', b'*']);
        let resolved = resolve_with(&binary, &windows(None)).expect("a shim is valid");
        assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);
    }

    #[test]
    fn a_node_script_resolves_to_node_beside_the_shim() {
        let dir = TempDir::new();
        let shim = dir.write("tool.cmd", NODE_SCRIPT_CMD.as_bytes());
        let script = dir.write("node_modules/tool/bin/cli.js", b"");
        let node = dir.write("node.exe", b"MZ");

        let resolved = resolve_with(&shim, &windows(None)).expect("resolves");
        assert_eq!(resolved.kind(), ExecutableKind::NodeScript);
        assert_eq!(resolved.path(), node);
        assert_eq!(resolved.script(), Some(script.as_path()));
    }

    #[test]
    fn a_node_script_without_node_beside_the_shim_searches_the_path() {
        let dir = TempDir::new();
        let shim = dir.write("npm/tool.ps1", NODE_SCRIPT_PS1.as_bytes());
        let script = dir.write("npm/node_modules/tool/bin/cli.js", b"");
        dir.write("first/readme.txt", b"");
        let node = dir.write("second/node.exe", b"MZ");
        dir.write("third/node.exe", b"MZ");
        // Una entrada relativa no cuenta aunque tenga un `node.exe`.
        let search = env::join_paths([
            PathBuf::from("relative"),
            dir.0.join("first"),
            dir.0.join("second"),
            dir.0.join("third"),
        ])
        .expect("join the PATH");

        let resolved = resolve_with(&shim, &windows(Some(&search))).expect("resolves");
        assert_eq!(resolved.kind(), ExecutableKind::NodeScript);
        assert_eq!(resolved.path(), node);
        assert_eq!(resolved.script(), Some(script.as_path()));
    }

    #[test]
    fn a_node_script_without_node_or_without_the_script_stays_shim_only() {
        let dir = TempDir::new();
        let shim = dir.write("tool.cmd", NODE_SCRIPT_CMD.as_bytes());
        let empty = env::join_paths([dir.0.join("nowhere")]).expect("join the PATH");

        // Ni el script ni `node`.
        for path in [None, Some(empty.as_os_str())] {
            let resolved = resolve_with(&shim, &windows(path)).expect("a shim is valid");
            assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);
        }
        // `node`, pero no el script.
        dir.write("node.exe", b"MZ");
        let resolved = resolve_with(&shim, &windows(None)).expect("a shim is valid");
        assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);
        // El script, pero no `node` (y el `PATH` no lo tiene).
        fs::remove_file(dir.0.join("node.exe")).expect("remove node");
        dir.write("node_modules/tool/bin/cli.js", b"");
        let resolved = resolve_with(&shim, &windows(Some(&empty))).expect("a shim is valid");
        assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);
    }

    #[test]
    fn other_extensions_are_native_on_windows() {
        let dir = TempDir::new();
        for name in [
            "agent.exe",
            "agent.com",
            "agent",
            "agent.cmd.exe",
            "agent.js",
        ] {
            let path = dir.write(name, b"MZ");
            let resolved = resolve_with(&path, &windows(None)).expect("resolves");
            assert_eq!(resolved.path(), path, "{name}");
            assert_eq!(resolved.kind(), ExecutableKind::Native, "{name}");
        }
    }

    #[test]
    fn outside_windows_a_shim_extension_means_nothing() {
        let dir = TempDir::new();
        let shim = dir.write("opencode.cmd", OPENCODE_CMD.as_bytes());
        dir.write("node_modules/@opencode/cli/bin/opencode.exe", b"MZ");

        let resolved = resolve_with(&shim, &unix()).expect("resolves");
        assert_eq!(resolved.path(), shim);
        assert_eq!(resolved.kind(), ExecutableKind::Native);
    }

    #[test]
    fn the_path_must_be_absolute_and_name_an_existing_file() {
        let dir = TempDir::new();
        let file = dir.write("agent.exe", b"MZ");

        assert!(matches!(
            resolve_with(Path::new(""), &unix()),
            Err(ExecutableRejected::NotAbsolute { .. })
        ));
        assert!(matches!(
            resolve_with(Path::new("agent.exe"), &unix()),
            Err(ExecutableRejected::NotAbsolute { .. })
        ));
        assert!(matches!(
            resolve_with(&dir.0.join("missing.exe"), &unix()),
            Err(ExecutableRejected::NotFound { .. })
        ));
        // Un componente intermedio que es un archivo.
        assert!(matches!(
            resolve_with(&file.join("inside.exe"), &unix()),
            Err(ExecutableRejected::NotFound { .. })
        ));
        assert!(matches!(
            resolve_with(&dir.0, &unix()),
            Err(ExecutableRejected::NotAFile { .. })
        ));
        assert_eq!(resolve_with(&file, &unix()).expect("resolves").path(), file);
    }

    // -- La comprobación de argumentos. -------------------------------------------------------------

    fn shim_only() -> Executable {
        Executable::from_validated("C:/npm/tool.cmd".into(), ExecutableKind::ShimOnly)
    }

    #[test]
    fn a_shim_only_rejects_line_breaks_in_any_argument() {
        let shim = shim_only();
        assert_eq!(shim.check_args(["--model", "opus", "a b", "&&"]), Ok(()));
        assert_eq!(shim.check_args(Vec::<&str>::new()), Ok(()));
        for bad in ["a\nb", "a\rb", "a\r\nb", "\n", "\r", "tail\n"] {
            assert_eq!(
                shim.check_args(["ok", "fine", bad, "later\n"]),
                Err(ArgRejected::LineBreak { index: 2 }),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn other_kinds_accept_line_breaks() {
        let native = Executable::from_validated("C:/tools/a.exe".into(), ExecutableKind::Native);
        let node = Executable::from_validated_node_script("C:/node.exe".into(), "C:/cli.js".into());
        for exe in [native, node] {
            assert_eq!(exe.check_args(["a\nb", "c\r"]), Ok(()));
        }
    }

    #[test]
    fn check_args_takes_any_string_like_iterable() {
        let shim = shim_only();
        let owned: Vec<OsString> = vec!["a".into(), "b\n".into()];
        assert_eq!(
            shim.check_args(&owned),
            Err(ArgRejected::LineBreak { index: 1 })
        );
        assert_eq!(shim.check_args(owned.iter().take(1)), Ok(()));
    }

    #[test]
    fn rejection_messages_do_not_echo_the_argument() {
        let message = shim_only()
            .check_args(["secret prompt\nrest"])
            .expect_err("a line break")
            .to_string();
        assert!(!message.contains("secret"), "{message}");
        assert!(message.contains('0'), "{message}");
    }
}
