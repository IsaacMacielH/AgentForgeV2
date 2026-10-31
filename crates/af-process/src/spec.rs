//! Qué proceso lanzar y con qué límites.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::fmt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::wsl::WslTarget;

/// Cómo se invoca un ejecutable validado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ExecutableKind {
    /// Un binario que se lanza directamente.
    Native,
    /// Un shim de npm para un script de Node (`node "…\cli.js" %*`) que se resolvió a `node.exe` más
    /// el script: [`Executable::path`] es `node.exe` y [`Executable::script`] es el script, que
    /// `spawn` pone **antes** de los argumentos del [`ProcessSpec`]. Se lanza directamente, sin
    /// `cmd.exe`.
    NodeScript,
    /// Un shim (`.cmd`, `.bat` o `.ps1`) del que no se pudo extraer el `.exe` real. Se puede usar,
    /// pero sin prompts en argv y con los argumentos validados (nunca con saltos de línea):
    /// [`Executable::check_args`].
    ShimOnly,
    /// Un CLI instalado dentro de una distro de WSL: [`Executable::path`] es `wsl.exe` y
    /// [`Executable::wsl`] el destino. Se lanza con `wsl.exe --exec`, sin shell.
    Wsl,
}

/// Un ejecutable validado: ruta absoluta y existente. **No se construye a mano**: solo lo crea
/// [`Executable::resolve`], que comprueba la ruta y resuelve los shims de npm.
///
/// Por eso un [`ProcessSpec`] nunca contiene un nombre a resolver en `PATH` en el momento del spawn: lo
/// que se lanza es lo que se validó.
///
/// ```compile_fail,E0451
/// use af_process::{Executable, ExecutableKind};
///
/// // Los campos son privados: no se puede construir un `Executable` con una ruta cualquiera.
/// let _ = Executable { path: "agent.exe".into(), kind: ExecutableKind::Native };
/// ```
///
/// ```compile_fail,E0624
/// use af_process::{Executable, ExecutableKind};
///
/// // El constructor es privado del crate: solo `resolve` lo usa.
/// let _ = Executable::from_validated("C:/tools/agent.exe".into(), ExecutableKind::Native);
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Executable {
    path: PathBuf,
    kind: ExecutableKind,
    script: Option<PathBuf>,
    wsl: Option<WslTarget>,
}

impl Executable {
    /// Crea un `Executable` que ya se validó. Solo lo llama `resolve`.
    pub(crate) fn from_validated(path: PathBuf, kind: ExecutableKind) -> Self {
        Self {
            path,
            kind,
            script: None,
            wsl: None,
        }
    }

    /// Crea un `Executable` de `ExecutableKind::NodeScript`: `node` ya validado y su `script`. Solo lo
    /// llama `resolve`.
    pub(crate) fn from_validated_node_script(node: PathBuf, script: PathBuf) -> Self {
        Self {
            path: node,
            kind: ExecutableKind::NodeScript,
            script: Some(script),
            wsl: None,
        }
    }

    /// Crea un `Executable` de `ExecutableKind::Wsl`: `wsl.exe` y su `target` ya validados. Solo lo
    /// llama `resolve_wsl`.
    pub(crate) fn from_validated_wsl(wsl_exe: PathBuf, target: WslTarget) -> Self {
        Self {
            path: wsl_exe,
            kind: ExecutableKind::Wsl,
            script: None,
            wsl: Some(target),
        }
    }

    /// La ruta absoluta del ejecutable.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Cómo se invoca.
    #[must_use]
    pub fn kind(&self) -> ExecutableKind {
        self.kind
    }

    /// El script que hay que pasar como **primer argumento**, antes de los de [`ProcessSpec::args`]:
    /// solo existe si [`kind`](Self::kind) es [`ExecutableKind::NodeScript`] (entonces
    /// [`path`](Self::path) es `node.exe`). Con los demás, `None`.
    #[must_use]
    pub fn script(&self) -> Option<&Path> {
        self.script.as_deref()
    }

    /// El destino dentro de WSL: solo existe si [`kind`](Self::kind) es [`ExecutableKind::Wsl`]
    /// (entonces [`path`](Self::path) es `wsl.exe`). Con los demás, `None`.
    #[must_use]
    pub fn wsl(&self) -> Option<&WslTarget> {
        self.wsl.as_ref()
    }

    /// La ruta con la que se identifica el ejecutable ante el usuario: [`path`](Self::path), salvo en
    /// WSL, donde `path` es `wsl.exe` y esta es la del binario de la distro
    /// (`\\wsl.localhost\<distro>\home\…`). Sirve para mostrarla, no para lanzarla.
    #[must_use]
    pub fn display_path(&self) -> PathBuf {
        self.wsl
            .as_ref()
            .map_or_else(|| self.path.clone(), WslTarget::unc_path)
    }
}

/// El entorno del proceso hijo: **exactamente** las variables que contiene, ni una más.
///
/// El supervisor limpia el entorno heredado (`env_clear()`) y aplica solo estas variables, así que un
/// `EnvSpec` vacío arranca el proceso sin `PATH` siquiera. Este tipo es el resultado ya resuelto; la
/// política que decide qué variables se copian del entorno de AgentForge (la allowlist por sistema
/// operativo, las adiciones de cada proveedor y cómo se comparan los nombres en
/// Windows) es de [`EnvSpec::allowlist`] y del módulo [`env`](crate::env).
///
/// Los valores pueden ser secretos: `Debug` muestra solo los nombres y nada que se registre debe
/// incluir los valores.
#[derive(Clone, PartialEq, Eq)]
pub struct EnvSpec {
    vars: BTreeMap<OsString, OsString>,
}

impl EnvSpec {
    /// Un entorno vacío: el proceso no recibe ninguna variable.
    #[must_use]
    pub fn empty() -> Self {
        Self {
            vars: BTreeMap::new(),
        }
    }

    /// Añade una variable. Si ya existía una con ese nombre, la sustituye.
    #[must_use]
    pub fn set(mut self, name: impl Into<OsString>, value: impl Into<OsString>) -> Self {
        self.vars.insert(name.into(), value.into());
        self
    }

    /// Las variables como pares `(nombre, valor)`, ordenadas por nombre. Los valores pueden ser
    /// secretos: no los registres.
    pub fn iter(&self) -> impl Iterator<Item = (&OsStr, &OsStr)> {
        self.vars
            .iter()
            .map(|(name, value)| (name.as_os_str(), value.as_os_str()))
    }
}

impl fmt::Debug for EnvSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EnvSpec")
            .field("names", &self.vars.keys().collect::<Vec<_>>())
            .finish_non_exhaustive()
    }
}

/// Qué hacer con el stdin del proceso.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
pub enum StdinMode {
    /// Sin stdin: el proceso lo recibe cerrado (`/dev/null` o `NUL`). Es el valor por defecto.
    #[default]
    Null,
    /// Un pipe en el que se escribe con el [`StdinSender`](crate::StdinSender) de
    /// [`ProcessHandle::stdin`](crate::ProcessHandle::stdin).
    Piped,
}

/// Cómo se conecta el proceso con AgentForge.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum IoMode {
    /// Pipes separados para stdout y stderr. Es el único modo del MVP; un pseudoterminal llega en V1.
    #[default]
    Pipes,
    /// Terminal interactivo; stdout y stderr combinados como bytes sin framing.
    Pty {
        /// Columnas iniciales; 1..=32767 en todos los sistemas.
        cols: u16,
        /// Filas iniciales; 1..=32767 en todos los sistemas.
        rows: u16,
    },
}

/// Los límites con los que se supervisa un proceso.
///
/// El valor por defecto no impone timeouts (`wall_timeout` e `idle_timeout` son `None`): quien lanza el
/// proceso los fija, normalmente desde los límites del perfil (30 min de pared y 10 de inactividad por
/// defecto para los workers).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessLimits {
    /// Tiempo máximo total desde el arranque. Al agotarse empieza la cancelación escalonada, con
    /// [`kill_grace`](Self::kill_grace) de gracia, y el proceso termina con
    /// [`ExitReason::Timeout`](crate::ExitReason::Timeout)`(`[`TimeoutKind::Wall`](crate::TimeoutKind::Wall)`)`.
    /// `None`: sin límite.
    pub wall_timeout: Option<Duration>,
    /// Tiempo máximo sin ningún byte en stdout ni en stderr: cualquier byte lo reinicia. Al agotarse
    /// ocurre lo mismo que con `wall_timeout`, con
    /// [`TimeoutKind::Idle`](crate::TimeoutKind::Idle). No cuenta el tiempo que el proceso pasa frenado
    /// porque el consumidor no lee los eventos (no está callado, está esperando). `None`: sin límite.
    ///
    /// Los dos plazos corren solo mientras vive el hijo raíz.
    pub idle_timeout: Option<Duration>,
    /// Gracia de la cancelación escalonada que disparan los timeouts: el tiempo que se le da al
    /// proceso para salir antes de matar el árbol. Es también cuánto se espera, tras salir el hijo
    /// raíz, a que sus descendientes cierren los pipes antes de matarlos.
    pub kill_grace: Duration,
    /// Tamaño máximo de una línea, sin contar su terminador. Una línea más larga se descarta entera y
    /// se emite [`ProcessEvent::LineTooLong`](crate::ProcessEvent::LineTooLong).
    pub max_line_bytes: usize,
    /// Máximo de bytes que se leen en total, entre stdout y stderr. Al superarlo se mata el árbol de
    /// inmediato, sin gracia, y el proceso termina con [`ExitReason::Killed`](crate::ExitReason::Killed).
    /// Es un tope contra una salida desbocada. `None`: sin límite.
    pub max_total_bytes: Option<u64>,
}

impl ProcessLimits {
    /// La gracia por defecto de la cancelación: 5 s.
    pub const DEFAULT_KILL_GRACE: Duration = Duration::from_secs(5);

    /// El tamaño máximo de línea por defecto: 16 MiB, porque los eventos JSON con contenido de
    /// archivos pueden ser grandes.
    pub const DEFAULT_MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
}

impl Default for ProcessLimits {
    fn default() -> Self {
        Self {
            wall_timeout: None,
            idle_timeout: None,
            kill_grace: Self::DEFAULT_KILL_GRACE,
            max_line_bytes: Self::DEFAULT_MAX_LINE_BYTES,
            max_total_bytes: None,
        }
    }
}

/// Todo lo necesario para lanzar un proceso. Se entrega a [`spawn`](crate::spawn()).
///
/// El argv es **estructurado**: cada argumento es un valor propio y nunca se pasa por un shell
/// (prohibido `sh -c` y `cmd /C`), así que no hace falta escapar nada.
///
/// ```
/// use af_process::{Executable, ProcessLimits, ProcessSpec, StdinMode};
///
/// # fn demo(program: Executable) {
/// let mut spec = ProcessSpec::new(program, "C:/work/repo")
///     .arg("exec")
///     .args(["--output", "json"]);
/// spec.stdin = StdinMode::Piped;
/// spec.limits = ProcessLimits {
///     max_line_bytes: 1024 * 1024,
///     ..ProcessLimits::default()
/// };
/// # }
/// ```
///
/// `Debug` no muestra los argumentos (solo cuántos son) ni los valores del entorno: pueden contener
/// prompts y secretos.
#[derive(Clone, PartialEq, Eq)]
pub struct ProcessSpec {
    /// El ejecutable, ya validado.
    pub program: Executable,
    /// Los argumentos, sin incluir el ejecutable.
    pub args: Vec<OsString>,
    /// El directorio de trabajo. Lo valida quien llama (con un `SafePath`): este crate no lo comprueba.
    pub cwd: PathBuf,
    /// El entorno del proceso.
    pub env: EnvSpec,
    /// Qué hacer con su stdin.
    pub stdin: StdinMode,
    /// Cómo se conecta con AgentForge.
    pub io: IoMode,
    /// Los límites de la supervisión.
    pub limits: ProcessLimits,
}

impl ProcessSpec {
    /// Un spec sin argumentos, con el entorno vacío, sin stdin, con pipes y los límites por defecto.
    #[must_use]
    pub fn new(program: Executable, cwd: impl Into<PathBuf>) -> Self {
        Self {
            program,
            args: Vec::new(),
            cwd: cwd.into(),
            env: EnvSpec::empty(),
            stdin: StdinMode::default(),
            io: IoMode::default(),
            limits: ProcessLimits::default(),
        }
    }

    /// Añade un argumento al final del argv.
    #[must_use]
    pub fn arg(mut self, arg: impl Into<OsString>) -> Self {
        self.args.push(arg.into());
        self
    }

    /// Añade varios argumentos al final del argv, en orden.
    #[must_use]
    pub fn args<I, A>(mut self, args: I) -> Self
    where
        I: IntoIterator<Item = A>,
        A: Into<OsString>,
    {
        self.args.extend(args.into_iter().map(Into::into));
        self
    }
}

impl fmt::Debug for ProcessSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProcessSpec")
            .field("program", &self.program)
            .field("args", &format_args!("<{} args>", self.args.len()))
            .field("cwd", &self.cwd)
            .field("env", &self.env)
            .field("stdin", &self.stdin)
            .field("io", &self.io)
            .field("limits", &self.limits)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn program() -> Executable {
        Executable::from_validated(PathBuf::from("C:/tools/agent.exe"), ExecutableKind::Native)
    }

    #[test]
    fn executable_exposes_what_it_was_validated_with() {
        let shim = Executable::from_validated("C:/npm/tool.cmd".into(), ExecutableKind::ShimOnly);
        assert_eq!(shim.path(), Path::new("C:/npm/tool.cmd"));
        assert_eq!(shim.kind(), ExecutableKind::ShimOnly);
        assert_eq!(program().kind(), ExecutableKind::Native);
    }

    #[test]
    fn new_spec_is_the_most_restrictive_one() {
        let spec = ProcessSpec::new(program(), "C:/work");
        assert!(spec.args.is_empty());
        assert_eq!(spec.cwd, PathBuf::from("C:/work"));
        assert_eq!(spec.env.iter().count(), 0);
        assert_eq!(spec.stdin, StdinMode::Null);
        assert_eq!(spec.io, IoMode::Pipes);
        assert_eq!(spec.limits, ProcessLimits::default());
    }

    #[test]
    fn args_keep_their_order_and_stay_separate_values() {
        let spec = ProcessSpec::new(program(), "C:/work")
            .arg("exec")
            .args(["--flag", "a value with spaces", "&& calc"])
            .arg(OsString::from("last"));
        let args: Vec<_> = spec.args.iter().map(|arg| arg.to_string_lossy()).collect();
        assert_eq!(
            args,
            ["exec", "--flag", "a value with spaces", "&& calc", "last"]
        );
    }

    #[test]
    fn debug_hides_arguments_and_env_values() {
        let mut spec = ProcessSpec::new(program(), "C:/work").arg("the user prompt");
        spec.env = EnvSpec::empty().set("API_TOKEN", "super-secret-value");
        let shown = format!("{spec:?}");
        assert!(shown.contains("<1 args>"), "{shown}");
        assert!(shown.contains("API_TOKEN"), "{shown}");
        assert!(!shown.contains("prompt"), "{shown}");
        assert!(!shown.contains("super-secret-value"), "{shown}");
    }
}
