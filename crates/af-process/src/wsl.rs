//! Un CLI instalado dentro de una distro de WSL: [`Executable::resolve_wsl`].
//!
//! Windows no puede ejecutar un binario de Linux, pero `wsl.exe` sí lo lanza dentro de la distro. El
//! destino se lanza **sin shell**:
//!
//! ```text
//! wsl.exe -d <distro> --cd <cwd de Windows> --exec [env PATH=<PATH>] <binario> <args…>
//! ```
//!
//! - `--exec` no interpreta nada: cada argumento llega como valor propio y el prompt sigue viajando
//!   por stdin. `--cd` acepta la ruta de Windows tal cual (WSL la monta en `/mnt/<unidad>/…`).
//! - El entorno del proceso sigue limpio. Las variables de la base de Windows (`SystemRoot`,
//!   `PATH`…) son para `wsl.exe`, que sin `SystemRoot` falla; las demás llegan a Linux por `WSLENV`,
//!   que lleva **solo nombres**: los valores no pasan por argv.
//! - `--exec` no carga `~/.profile` ni `~/.bashrc`. El descubrimiento captura una vez el `PATH` de un
//!   shell de login ([`WslTarget::path_env`]) y se pasa con `env PATH=…`; así el agente ve `cargo`,
//!   `node` (nvm) y lo que el usuario tenga en su `PATH`.
//! - En otros sistemas que no son Windows no hay WSL: [`Executable::resolve_wsl`] falla con
//!   [`WslRejected::Unavailable`].

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};

use thiserror::Error;

use crate::argval::{Charset, ValueRejected, safe_value};
use crate::env::is_windows_base;
use crate::spec::{EnvSpec, Executable};

/// El nombre de la variable con la que Windows decide qué variables llegan a Linux.
const WSLENV: &str = "WSLENV";

/// La variable que `wsl.exe` necesita para arrancar.
const SYSTEM_ROOT: &str = "SystemRoot";

/// El tamaño máximo de la ruta de un binario de Linux (`PATH_MAX`).
const MAX_PROGRAM_BYTES: usize = 4096;

/// El tamaño máximo del `PATH` de la distro que se pasa en el argv (la línea de órdenes de Windows
/// admite 32 767 caracteres).
const MAX_PATH_ENV_BYTES: usize = 16 * 1024;

/// Por qué [`Executable::resolve_wsl`] rechazó un destino.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum WslRejected {
    /// WSL solo existe en Windows.
    #[error("WSL is only available on Windows")]
    Unavailable,
    /// No hay un `wsl.exe` en `%SystemRoot%\System32` (WSL no está instalado).
    #[error("`wsl.exe` was not found at `{}`", .path.display())]
    MissingWslExe {
        /// Dónde se buscó.
        path: PathBuf,
    },
    /// Una ruta no puede representarse dentro de la distro.
    #[error("unsupported path for WSL")]
    Path,
    /// El nombre de la distro no es seguro para el argv.
    #[error("invalid WSL distribution name: {0}")]
    Distro(#[source] ValueRejected),
    /// La ruta del binario no es una ruta absoluta de Linux que se pueda lanzar con `--exec`.
    #[error("the program path is not valid for WSL: {reason}")]
    Program {
        /// Qué regla incumple.
        reason: &'static str,
    },
}

/// Un binario instalado en una distro de WSL, con distro y ruta Linux validadas.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct WslTarget {
    distro: String,
    program: String,
    path_env: Option<String>,
    mount_root: String,
}

impl WslTarget {
    /// Validates a distro and absolute Linux program without locating a Windows launcher.
    ///
    /// # Errors
    /// Returns [`WslRejected`] for an unsafe distro or program.
    pub fn new(distro: &str, program: &str, path_env: Option<&str>) -> Result<Self, WslRejected> {
        safe_value(distro, Charset::Id).map_err(WslRejected::Distro)?;
        check_program(program)?;
        Ok(Self {
            mount_root: "/mnt/".into(),
            distro: distro.to_owned(),
            program: program.to_owned(),
            // Un `PATH` que no sirve no es un error: sin él se usa el de `wsl.exe` por defecto.
            path_env: path_env.filter(|path| usable_path(path)).map(str::to_owned),
        })
    }

    /// Raíz de montaje de las unidades Windows, capturada mediante `wslpath -u 'C:'`.
    #[must_use]
    pub fn mount_root(&self) -> &str {
        &self.mount_root
    }

    /// Traduce una ruta absoluta Windows (incluido el prefijo extendido) a Linux.
    /// Las rutas Linux ya traducidas se conservan. No interpreta shell ni modifica argv de IPC.
    ///
    /// # Errors
    /// Devuelve [`WslRejected::Path`] para rutas relativas, UNC o no UTF-8.
    pub fn linux_path(&self, path: &Path) -> Result<PathBuf, WslRejected> {
        let text = path.to_str().ok_or(WslRejected::Path)?;
        if text.chars().any(char::is_control) || text.starts_with("//") {
            return Err(WslRejected::Path);
        }
        if text.starts_with('/') {
            return Ok(path.to_owned());
        }
        let text = text.strip_prefix(r"\\?\").unwrap_or(text);
        let bytes = text.as_bytes();
        if bytes.len() < 3
            || !bytes[0].is_ascii_alphabetic()
            || bytes[1] != b':'
            || !matches!(bytes[2], b'\\' | b'/')
        {
            return Err(WslRejected::Path);
        }
        Ok(PathBuf::from(format!(
            "{}{}{}",
            self.mount_root,
            char::from(bytes[0]).to_ascii_lowercase(),
            text[2..].replace('\\', "/")
        )))
    }

    /// El nombre de la distro (`Ubuntu`).
    #[must_use]
    pub fn distro(&self) -> &str {
        &self.distro
    }

    /// La ruta absoluta del binario **dentro de la distro** (`/home/ana/.local/bin/claude`).
    #[must_use]
    pub fn program(&self) -> &str {
        &self.program
    }

    /// El `PATH` de un shell de login de la distro, si el descubrimiento pudo capturarlo.
    #[must_use]
    pub fn path_env(&self) -> Option<&str> {
        self.path_env.as_deref()
    }

    /// La ruta del binario vista desde Windows: `\\wsl.localhost\<distro>\home\ana\.local\bin\claude`.
    /// Sirve para mostrarla y abrirla en el Explorador; no se puede lanzar.
    #[must_use]
    pub fn unc_path(&self) -> PathBuf {
        let mut path = format!(r"\\wsl.localhost\{}", self.distro);
        for part in self.program.split('/').filter(|part| !part.is_empty()) {
            path.push('\\');
            path.push_str(part);
        }
        PathBuf::from(path)
    }

    /// El argv de `wsl.exe` y su entorno para lanzar este destino con `args` en `cwd`.
    pub(crate) fn launch(&self, cwd: &Path, args: &[OsString], env: &EnvSpec) -> Launch {
        let mut argv: Vec<OsString> = vec![
            "-d".into(),
            (&self.distro).into(),
            "--cd".into(),
            cwd.as_os_str().to_owned(),
            "--exec".into(),
        ];
        if let Some(path) = &self.path_env {
            argv.extend(["env".into(), format!("PATH={path}").into()]);
        }
        argv.push((&self.program).into());
        argv.extend(args.iter().cloned());

        let mut vars = Vec::new();
        let mut forwarded = Vec::new();
        for (name, value) in env.iter() {
            let host = is_windows_base(name) || is_wsl_variable(name);
            let forward = if host { None } else { forwardable(name) };
            if host || forward.is_some() {
                vars.push((name.to_owned(), value.to_owned()));
            }
            if let Some(name) = forward {
                forwarded.push(name);
            }
        }
        // `WSLENV` es del lanzador: el que traiga el entorno de entrada no cuenta.
        vars.retain(|(name, _)| !name.to_string_lossy().eq_ignore_ascii_case(WSLENV));
        if !forwarded.is_empty() {
            vars.push((WSLENV.into(), forwarded.join(":").into()));
        }
        // Sin `SystemRoot`, `wsl.exe` falla con un error de COM (`Wsl/0x80110474`) que lo escribe en
        // UTF-16 por stdout. La allowlist ya la trae; esto cubre un `EnvSpec` vacío. No es secreta.
        if !vars
            .iter()
            .any(|(name, _)| name.to_string_lossy().eq_ignore_ascii_case(SYSTEM_ROOT))
        {
            vars.push((SYSTEM_ROOT.into(), system_root()));
        }
        Launch {
            args: argv,
            env: vars,
        }
    }
}

/// Lo que se le pasa a `wsl.exe`.
pub(crate) struct Launch {
    /// El argv, sin el programa.
    pub(crate) args: Vec<OsString>,
    /// El entorno completo de `wsl.exe` (el `Command` ya está limpio).
    pub(crate) env: Vec<(OsString, OsString)>,
}

/// ¿Es una variable de WSL (`WSLENV`, `WSL_UTF8`…)? Gobierna a `wsl.exe`: no se reenvía.
fn is_wsl_variable(name: &OsStr) -> bool {
    name.as_encoded_bytes()
        .get(..3)
        .is_some_and(|head| head.eq_ignore_ascii_case(b"WSL"))
}

/// El nombre de una variable que se puede reenviar por `WSLENV`: solo `[A-Za-z_][A-Za-z0-9_]*`, para
/// que no pueda traer un `:` o un `/` que `WSLENV` interprete.
fn forwardable(name: &OsStr) -> Option<&str> {
    let name = name.to_str()?;
    let mut chars = name.chars();
    let first = chars.next()?;
    ((first.is_ascii_alphabetic() || first == '_')
        && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_'))
    .then_some(name)
}

/// Las reglas de la ruta del binario: absoluta, de un archivo y sin nada que `env` o `wsl.exe`
/// puedan interpretar.
fn check_program(program: &str) -> Result<(), WslRejected> {
    let reason = if !program.starts_with('/') {
        "it is not an absolute Linux path"
    } else if program.len() > MAX_PROGRAM_BYTES {
        "it is too long"
    } else if program.chars().any(char::is_control) {
        "it contains a control character"
    } else if program.contains('=') {
        // Con `env PATH=… <programa>`, un `=` lo tomaría por una asignación.
        "it contains `=`"
    } else if program.ends_with('/') {
        "it names a directory"
    } else {
        return Ok(());
    };
    Err(WslRejected::Program { reason })
}

fn usable_path(path: &str) -> bool {
    !path.is_empty() && path.len() <= MAX_PATH_ENV_BYTES && !path.chars().any(char::is_control)
}

/// El directorio de Windows (`C:\Windows`): `%SystemRoot%`, `%windir%` o, sin ninguno, el valor por
/// defecto.
fn system_root() -> OsString {
    std::env::var_os(SYSTEM_ROOT)
        .or_else(|| std::env::var_os("windir"))
        .unwrap_or_else(|| r"C:\Windows".into())
}

/// `%SystemRoot%\System32\wsl.exe`, si existe. Siempre `None` fuera de Windows.
#[must_use]
pub fn wsl_exe() -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    let path = Path::new(&system_root()).join("System32").join("wsl.exe");
    fs::metadata(&path)
        .is_ok_and(|metadata| metadata.is_file())
        .then_some(path)
}

impl Executable {
    /// Crea el `Executable` de un binario instalado en una distro de WSL. Ver el [módulo](self).
    ///
    /// `program` es la ruta **Linux** absoluta del binario; `path_env`, el `PATH` de un shell de login
    /// de la distro (se ignora si no es utilizable).
    ///
    /// # Errors
    ///
    /// [`WslRejected`] si no es Windows, si no hay `wsl.exe` o si la distro o la ruta no son seguras.
    pub fn resolve_wsl(
        distro: &str,
        program: &str,
        path_env: Option<&str>,
    ) -> Result<Self, WslRejected> {
        if !cfg!(windows) {
            return Err(WslRejected::Unavailable);
        }
        let wsl = wsl_exe().ok_or_else(|| WslRejected::MissingWslExe {
            path: Path::new(r"C:\Windows\System32\wsl.exe").to_path_buf(),
        })?;
        Self::resolve_wsl_with(wsl, distro, program, path_env)
    }

    /// Conserva la raíz detectada por `wslpath -u 'C:'`; una salida no válida usa `/mnt/`.
    #[must_use]
    pub fn with_wsl_mount(self, c_drive: &str) -> Self {
        if let Some(mut target) = self.wsl().cloned() {
            target.mount_root = "/mnt/".into();
            let drive = c_drive.trim_end_matches('/');
            if let Some(root) = drive.strip_suffix("/c")
                && (root.is_empty() || root.starts_with('/'))
                && !root.chars().any(char::is_control)
                && !root.split('/').any(|part| matches!(part, "." | ".."))
            {
                target.mount_root = format!("{root}/");
            }
            return Self::from_validated_wsl(self.path().to_owned(), target);
        }
        self
    }

    /// Como [`resolve_wsl`](Self::resolve_wsl), con el `wsl.exe` indicado (para probarlo en cualquier
    /// sistema).
    pub(crate) fn resolve_wsl_with(
        wsl_exe: PathBuf,
        distro: &str,
        program: &str,
        path_env: Option<&str>,
    ) -> Result<Self, WslRejected> {
        let target = WslTarget::new(distro, program, path_env)?;
        if !fs::metadata(&wsl_exe).is_ok_and(|metadata| metadata.is_file()) {
            return Err(WslRejected::MissingWslExe { path: wsl_exe });
        }
        Ok(Self::from_validated_wsl(wsl_exe, target))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ExecutableKind;

    const PROGRAM: &str = "/home/ana/.local/bin/claude";

    fn target(path: Option<&str>) -> WslTarget {
        WslTarget::new("Ubuntu", PROGRAM, path).expect("a valid target")
    }

    fn os(values: &[&str]) -> Vec<OsString> {
        values.iter().map(OsString::from).collect()
    }

    fn names(env: &[(OsString, OsString)]) -> Vec<String> {
        env.iter()
            .map(|(name, _)| name.to_string_lossy().into_owned())
            .collect()
    }

    fn value<'a>(env: &'a [(OsString, OsString)], name: &str) -> Option<&'a OsStr> {
        env.iter()
            .find(|(candidate, _)| candidate == name)
            .map(|(_, value)| value.as_os_str())
    }

    #[test]
    fn windows_paths_translate_without_shell_quoting() {
        let t = target(None);
        for (windows, linux) in [
            (
                r"C:\Program Files\bridge.exe",
                "/mnt/c/Program Files/bridge.exe",
            ),
            (r"\\?\D:\repo\a.json", "/mnt/d/repo/a.json"),
            ("Z:/repo/uni\u{f1}code", "/mnt/z/repo/uni\u{f1}code"),
            ("/home/user/file", "/home/user/file"),
        ] {
            assert_eq!(
                t.linux_path(Path::new(windows)).expect("translated"),
                Path::new(linux)
            );
        }
        for bad in ["relative", "C:relative", r"\\server\share\file", "C:\nfile"] {
            assert!(t.linux_path(Path::new(bad)).is_err());
        }
        let exe = Executable::resolve_wsl_with(
            std::env::current_exe().expect("exe"),
            "Ubuntu",
            PROGRAM,
            None,
        )
        .expect("target");
        let custom = exe.clone().with_wsl_mount("/custom mount/c/");
        assert_eq!(
            custom
                .wsl()
                .expect("wsl")
                .linux_path(Path::new(r"D:\repo"))
                .expect("path"),
            Path::new("/custom mount/d/repo")
        );
        for bad in ["", "relative/c", "/a/../c", "/a/c\n", "/a/z"] {
            assert_eq!(
                exe.clone()
                    .with_wsl_mount(bad)
                    .wsl()
                    .expect("wsl")
                    .mount_root(),
                "/mnt/"
            );
        }
        assert_eq!(
            exe.with_wsl_mount("/c").wsl().expect("wsl").mount_root(),
            "/"
        );
    }

    #[test]
    fn a_distro_and_an_absolute_linux_path_are_accepted() {
        for distro in ["Ubuntu", "Ubuntu-22.04", "Debian", "kali_linux", "a.b-c_d"] {
            assert!(WslTarget::new(distro, PROGRAM, None).is_ok(), "{distro}");
        }
        for program in [
            "/usr/bin/claude",
            "/home/ana/.nvm/versions/node/v20.1.0/bin/claude",
            "/opt/with space/claude",
            "/home/ñandú/bin/claude",
        ] {
            assert!(WslTarget::new("Ubuntu", program, None).is_ok(), "{program}");
        }
    }

    #[test]
    fn an_unsafe_distro_name_is_rejected() {
        for distro in [
            "", "-d", "--exec", "a b", "a;b", "a\"b", "Ubuntu\n", "a/b", "a\\b",
        ] {
            assert!(
                matches!(
                    WslTarget::new(distro, PROGRAM, None),
                    Err(WslRejected::Distro(_))
                ),
                "{distro:?}"
            );
        }
        let long = "a".repeat(129);
        assert!(matches!(
            WslTarget::new(&long, PROGRAM, None),
            Err(WslRejected::Distro(_))
        ));
    }

    #[test]
    fn a_program_that_is_not_an_absolute_linux_file_is_rejected() {
        let long = format!("/{}", "a".repeat(MAX_PROGRAM_BYTES));
        for program in [
            "",
            "claude",
            "./claude",
            "C:\\tools\\claude.exe",
            "\\\\wsl.localhost\\Ubuntu\\usr\\bin\\claude",
            "/usr/bin/",
            "/usr/bin/a=b",
            "/usr/bin/a\nb",
            "/usr/bin/a\rb",
            "/usr/bin/a\0b",
            "/usr/bin/a\u{1b}b",
            long.as_str(),
        ] {
            assert!(
                matches!(
                    WslTarget::new("Ubuntu", program, None),
                    Err(WslRejected::Program { .. })
                ),
                "{program:?}"
            );
        }
    }

    #[test]
    fn a_path_that_cannot_be_used_is_dropped_without_failing() {
        let long = "a".repeat(MAX_PATH_ENV_BYTES + 1);
        for path in ["", "/a:/b\n/c", "/a:\u{1b}/b", long.as_str()] {
            assert_eq!(target(Some(path)).path_env(), None, "{path:?}");
        }
        assert_eq!(target(Some("/a:/b")).path_env(), Some("/a:/b"));
        assert_eq!(target(None).path_env(), None);
    }

    #[test]
    fn the_unc_path_points_at_the_binary_through_wsl_localhost() {
        assert_eq!(
            target(None).unc_path(),
            PathBuf::from(r"\\wsl.localhost\Ubuntu\home\ana\.local\bin\claude")
        );
        let root = WslTarget::new("Debian", "/claude", None).expect("valid");
        assert_eq!(
            root.unc_path(),
            PathBuf::from(r"\\wsl.localhost\Debian\claude")
        );
    }

    #[test]
    fn the_command_line_runs_the_program_with_exec_and_no_shell() {
        let launch = target(None).launch(
            Path::new(r"D:\Mis proyectos\repo"),
            &os(&["-p", "a b", "&& calc", "$(x)", "c\"d", ""]),
            &EnvSpec::empty(),
        );
        assert_eq!(
            launch.args,
            os(&[
                "-d",
                "Ubuntu",
                "--cd",
                r"D:\Mis proyectos\repo",
                "--exec",
                PROGRAM,
                "-p",
                "a b",
                "&& calc",
                "$(x)",
                "c\"d",
                "",
            ])
        );
        assert!(!launch.args.iter().any(|arg| arg == "bash" || arg == "sh"));
    }

    #[test]
    fn the_login_path_goes_through_env_before_the_program() {
        let launch = target(Some("/home/ana/.nvm/bin:/usr/bin")).launch(
            Path::new(r"C:\work"),
            &os(&["--version"]),
            &EnvSpec::empty(),
        );
        assert_eq!(
            launch.args,
            os(&[
                "-d",
                "Ubuntu",
                "--cd",
                r"C:\work",
                "--exec",
                "env",
                "PATH=/home/ana/.nvm/bin:/usr/bin",
                PROGRAM,
                "--version",
            ])
        );
    }

    #[test]
    fn only_non_windows_variables_are_forwarded_and_only_by_name() {
        let env = EnvSpec::empty()
            .set("SystemRoot", r"C:\Windows")
            .set("PATH", r"C:\Windows\System32")
            .set("USERPROFILE", r"C:\Users\ana")
            .set("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
            .set("NO_COLOR", "1")
            .set("ANTHROPIC_API_KEY", "super-secret-value");
        let launch = target(None).launch(Path::new(r"C:\work"), &[], &env);

        // Los valores secretos viajan por el entorno, nunca por el argv.
        let argv = launch
            .args
            .iter()
            .map(|arg| arg.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ");
        assert!(!argv.contains("super-secret-value"));

        assert_eq!(
            value(&launch.env, WSLENV),
            Some(OsStr::new(
                "ANTHROPIC_API_KEY:CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:NO_COLOR"
            ))
        );
        // Todas siguen en el entorno de `wsl.exe` (que necesita `SystemRoot`), pero solo las
        // ajenas a Windows están en `WSLENV`.
        assert_eq!(
            value(&launch.env, "ANTHROPIC_API_KEY"),
            Some(OsStr::new("super-secret-value"))
        );
        assert_eq!(
            value(&launch.env, "SystemRoot"),
            Some(OsStr::new(r"C:\Windows"))
        );
        assert_eq!(names(&launch.env).len(), 7);
    }

    #[test]
    fn no_variable_to_forward_means_no_wslenv() {
        let env = EnvSpec::empty().set("SystemRoot", r"C:\Windows");
        let launch = target(None).launch(Path::new(r"C:\work"), &[], &env);
        assert_eq!(names(&launch.env), ["SystemRoot"]);
    }

    #[test]
    fn wsl_exe_always_gets_a_system_root() {
        // Un entorno vacío, o con el nombre en otra capitalización, no deja a `wsl.exe` sin ella.
        let empty = target(None).launch(Path::new(r"C:\work"), &[], &EnvSpec::empty());
        assert_eq!(names(&empty.env), ["SystemRoot"]);
        assert!(!value(&empty.env, "SystemRoot").expect("set").is_empty());

        let lowercase = EnvSpec::empty().set("SYSTEMROOT", r"D:\Windows");
        let launch = target(None).launch(Path::new(r"C:\work"), &[], &lowercase);
        assert_eq!(names(&launch.env), ["SYSTEMROOT"]);
        assert_eq!(
            value(&launch.env, "SYSTEMROOT"),
            Some(OsStr::new(r"D:\Windows"))
        );
    }

    #[test]
    fn variables_wsl_exe_owns_are_not_forwarded_and_odd_names_are_dropped() {
        let env = EnvSpec::empty()
            .set("WSL_UTF8", "1")
            .set("WSLENV", "EVIL/p")
            .set("A:B", "x")
            .set("A/B", "x")
            .set("1ABC", "x")
            .set("OK_NAME", "x");
        let launch = target(None).launch(Path::new(r"C:\work"), &[], &env);
        // `WSL_UTF8` es de `wsl.exe`; `WSLENV` lo fija el propio lanzador.
        assert_eq!(value(&launch.env, "WSL_UTF8"), Some(OsStr::new("1")));
        assert_eq!(value(&launch.env, WSLENV), Some(OsStr::new("OK_NAME")));
        assert_eq!(
            names(&launch.env)
                .iter()
                .filter(|name| name.as_str() == WSLENV)
                .count(),
            1
        );
        for dropped in ["A:B", "A/B", "1ABC"] {
            assert_eq!(value(&launch.env, dropped), None, "{dropped}");
        }
    }

    #[test]
    fn resolving_needs_an_existing_wsl_exe() {
        let missing = PathBuf::from(r"C:\no\existe\wsl.exe");
        assert!(matches!(
            Executable::resolve_wsl_with(missing, "Ubuntu", PROGRAM, None),
            Err(WslRejected::MissingWslExe { .. })
        ));
        // Cualquier archivo existente hace de `wsl.exe` en el test.
        let exe = std::env::current_exe().expect("the test executable");
        let resolved = Executable::resolve_wsl_with(exe.clone(), "Ubuntu", PROGRAM, Some("/a"))
            .expect("resolves");
        assert_eq!(resolved.kind(), ExecutableKind::Wsl);
        assert_eq!(resolved.path(), exe);
        assert_eq!(resolved.script(), None);
        let wsl = resolved.wsl().expect("a WSL target");
        assert_eq!(
            (wsl.distro(), wsl.program(), wsl.path_env()),
            ("Ubuntu", PROGRAM, Some("/a"))
        );
        assert_eq!(resolved.display_path(), wsl.unc_path());
    }

    #[test]
    fn a_native_executable_displays_its_own_path() {
        let exe = std::env::current_exe().expect("the test executable");
        let native = Executable::resolve(&exe).expect("resolves");
        assert_eq!(native.display_path(), exe);
        assert!(native.wsl().is_none());
    }

    #[test]
    fn outside_windows_there_is_no_wsl() {
        if cfg!(windows) {
            return;
        }
        assert!(wsl_exe().is_none());
        assert!(matches!(
            Executable::resolve_wsl("Ubuntu", PROGRAM, None),
            Err(WslRejected::Unavailable)
        ));
    }

    #[test]
    fn a_wsl_executable_rejects_nothing_in_check_args() {
        // El prompt viaja por stdin; los argumentos llegan a Linux sin `cmd.exe`.
        let exe = std::env::current_exe().expect("the test executable");
        let wsl = Executable::resolve_wsl_with(exe, "Ubuntu", PROGRAM, None).expect("resolves");
        assert_eq!(wsl.check_args(["a\nb"]), Ok(()));
    }
}
