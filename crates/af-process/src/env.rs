//! Política de entorno de los procesos hijos.
//!
//! [`spawn`](crate::spawn()) limpia el entorno heredado (`env_clear()`) y aplica **solo** el [`EnvSpec`] del
//! spec. Los procesos del motor usan la allowlist; los turnos usan [`EnvSpec::inherit_except`]
//! para conservar el entorno del usuario salvo credenciales de otras CLIs.
//! La allowlist se compone así:
//!
//! ```text
//! EnvSpec::allowlist(os)        la allowlist base del sistema operativo, copiada del entorno de AgentForge
//!   .plus(provider_additions)   lo que declara el adaptador del proveedor (por ejemplo `CODEX_HOME`, `ANTHROPIC_*`)
//!   .plus(user_extra)           las variables que el usuario añadió a su proveedor (`extra_env_allow`)
//!   .build()                    el `EnvSpec` ya resuelto
//! ```
//!
//! En los procesos del motor, lo que no esté en la allowlist ni lo pida una adición **no llega** al hijo.
//! Las adiciones
//! son de dos clases ([`EnvAdditions`]): variables que se **copian** del entorno de AgentForge si están
//! definidas (por nombre o por prefijo) y variables que se **fijan** con un valor (`AF_TOKEN`,
//! `NO_COLOR`).
//!
//! # Nombres
//!
//! En Windows los nombres de variable no distinguen mayúsculas (`Path` es `PATH`): se comparan sin
//! distinguirlas, tanto con la allowlist como entre sí. De la variable copiada se conserva la grafía del
//! entorno de AgentForge; si después se fija otra con el mismo nombre (aunque cambien las mayúsculas), la
//! sustituye entera. La comparación pliega solo ASCII, que es lo que tienen todos los nombres de las
//! allowlists. En Unix los nombres se comparan tal cual.
//!
//! Un nombre vacío o que contenga `=` o NUL no es un nombre de variable: se ignora (nunca llega al hijo), y
//! un prefijo vacío no copia nada en vez de copiarlo todo.
//!
//! # Secretos
//!
//! El valor de una variable puede ser un secreto: ningún `Debug` de este módulo lo muestra, solo los nombres,
//! y [`effective_names`](EnvPolicy::effective_names) sirve para depurar qué recibirá el hijo sin verlos.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::fmt;

use crate::spec::EnvSpec;

/// El sistema operativo para el que se compone un entorno.
///
/// Decide la allowlist base y si los nombres de variable distinguen mayúsculas (en Windows, no).
/// Casi siempre es [`TargetOs::current`]: el parámetro existe para que las reglas de Windows se puedan
/// probar en todos los sistemas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum TargetOs {
    /// Windows: los nombres de variable no distinguen mayúsculas.
    Windows,
    /// macOS, Linux y cualquier otro Unix: los nombres distinguen mayúsculas.
    Unix,
}

impl TargetOs {
    /// El sistema operativo en el que se compiló este programa.
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else {
            Self::Unix
        }
    }

    /// La allowlist base de este sistema operativo.
    const fn base(self) -> &'static Allowlist {
        match self {
            Self::Windows => &WINDOWS_BASE,
            Self::Unix => &UNIX_BASE,
        }
    }
}

/// Una allowlist: nombres exactos y prefijos (`LC_*`).
struct Allowlist {
    exact: &'static [&'static str],
    prefixes: &'static [&'static str],
}

/// La base de Windows.
const WINDOWS_BASE: Allowlist = Allowlist {
    exact: &[
        "SystemRoot",
        "SystemDrive",
        "windir",
        "ComSpec",
        "PATHEXT",
        "PATH",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "HOMEDRIVE",
        "HOMEPATH",
        "ProgramData",
        "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE",
    ],
    // `ProgramFiles`, `ProgramFiles(x86)`…
    prefixes: &["ProgramFiles"],
};

/// La base de Unix (macOS y Linux).
const UNIX_BASE: Allowlist = Allowlist {
    exact: &["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG"],
    prefixes: &["LC_", "XDG_"],
};

/// ¿Son iguales estos nombres? En Windows no cuentan las mayúsculas (ASCII).
fn same_name(os: TargetOs, a: &[u8], b: &[u8]) -> bool {
    match os {
        TargetOs::Windows => a.eq_ignore_ascii_case(b),
        TargetOs::Unix => a == b,
    }
}

/// ¿Empieza `name` por `prefix`? (misma regla de mayúsculas que [`same_name`])
fn name_starts_with(os: TargetOs, name: &[u8], prefix: &[u8]) -> bool {
    name.len() >= prefix.len() && same_name(os, &name[..prefix.len()], prefix)
}

/// ¿Está `name` en la allowlist base?
fn in_base(os: TargetOs, name: &OsStr) -> bool {
    let name = name.as_encoded_bytes();
    let base = os.base();
    base.exact
        .iter()
        .any(|wanted| same_name(os, name, wanted.as_bytes()))
        || base
            .prefixes
            .iter()
            .any(|prefix| name_starts_with(os, name, prefix.as_bytes()))
}

/// ¿Es `name` una variable de la base de Windows (`SystemRoot`, `PATH`…)? Las de un CLI de WSL no
/// se reenvían a Linux: son para `wsl.exe`.
pub(crate) fn is_windows_base(name: &OsStr) -> bool {
    in_base(TargetOs::Windows, name)
}

/// ¿Puede ser el nombre de una variable? No vacío y sin `=` ni NUL.
fn is_valid_name(name: &OsStr) -> bool {
    let name = name.as_encoded_bytes();
    !name.is_empty() && !name.iter().any(|&byte| byte == b'=' || byte == 0)
}

/// La clave con la que se identifica una variable: su nombre, plegado a mayúsculas en Windows.
fn key(os: TargetOs, name: &OsStr) -> Vec<u8> {
    match os {
        TargetOs::Windows => name.as_encoded_bytes().to_ascii_uppercase(),
        TargetOs::Unix => name.as_encoded_bytes().to_vec(),
    }
}

/// Qué variables del entorno de AgentForge se copian.
#[derive(Clone, PartialEq, Eq)]
enum Pattern {
    /// Una variable por su nombre.
    Exact(OsString),
    /// Todas las que empiezan por este prefijo (`ANTHROPIC_*`). Nunca está vacío.
    Prefix(OsString),
}

/// Nombre o prefijo que no se hereda del entorno del proceso.
#[derive(Debug, Clone, Copy)]
pub enum EnvExclusion {
    /// Una variable con este nombre exacto.
    Exact(&'static str),
    /// Todas las variables cuyo nombre empieza por este prefijo.
    Prefix(&'static str),
}

impl EnvExclusion {
    fn matches(self, os: TargetOs, name: &OsStr) -> bool {
        match self {
            Self::Exact(wanted) => same_name(os, name.as_encoded_bytes(), wanted.as_bytes()),
            Self::Prefix(prefix) => {
                !prefix.is_empty()
                    && name_starts_with(os, name.as_encoded_bytes(), prefix.as_bytes())
            }
        }
    }
}

impl Pattern {
    fn matches(&self, os: TargetOs, name: &OsStr) -> bool {
        let name = name.as_encoded_bytes();
        match self {
            Self::Exact(wanted) => same_name(os, name, wanted.as_encoded_bytes()),
            Self::Prefix(prefix) => name_starts_with(os, name, prefix.as_encoded_bytes()),
        }
    }
}

impl fmt::Display for Pattern {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Exact(name) => write!(f, "{}", name.to_string_lossy()),
            Self::Prefix(prefix) => write!(f, "{}*", prefix.to_string_lossy()),
        }
    }
}

/// Lo que una [`plus`](EnvPolicy::plus) añade a la allowlist base.
///
/// Dos clases de adiciones, que se aplican en este orden (las **fijadas** pisan a las **copiadas**):
///
/// - **Copiar** ([`inherit`](Self::inherit), [`inherit_prefix`](Self::inherit_prefix) y
///   [`inherit_all`](Self::inherit_all)): la variable del entorno de AgentForge, **si está definida**, con su
///   valor. Es lo que declara el adaptador de un proveedor (`CODEX_HOME`, `ANTHROPIC_*`) y lo que el usuario
///   añade en `extra_env_allow`.
/// - **Fijar** ([`set`](Self::set)): una variable con el valor que se da, esté o no en el entorno de AgentForge.
///   Es el caso de `AF_TOKEN` y `NO_COLOR`.
///
/// `Debug` muestra los nombres y prefijos, nunca los valores.
///
/// ```
/// use af_process::EnvAdditions;
///
/// // Lo que podría declarar el adaptador de Claude.
/// let claude = EnvAdditions::network()
///     .inherit_prefix("ANTHROPIC_")
///     .set("NO_COLOR", "1");
/// ```
#[derive(Clone, Default, PartialEq, Eq)]
pub struct EnvAdditions {
    inherit: Vec<Pattern>,
    set: Vec<(OsString, OsString)>,
}

impl EnvAdditions {
    /// Sin adiciones.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Las variables de proxy y de certificados: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`
    /// (y las mismas en minúsculas, que en Unix son otras variables y las usan curl y Go), `SSL_CERT_FILE`,
    /// `SSL_CERT_DIR` y `NODE_EXTRA_CA_CERTS`. Se copian si están definidas.
    ///
    /// No forman parte de la allowlist base: un proxy puede llevar credenciales en la URL, así que lo decide
    /// quien compone el entorno.
    #[must_use]
    pub fn network() -> Self {
        Self::new().inherit_all([
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "NO_PROXY",
            "http_proxy",
            "https_proxy",
            "all_proxy",
            "no_proxy",
            "SSL_CERT_FILE",
            "SSL_CERT_DIR",
            "NODE_EXTRA_CA_CERTS",
        ])
    }

    /// Copia la variable `name` (su nombre exacto: sin comodines) si está definida.
    #[must_use]
    pub fn inherit(mut self, name: impl Into<OsString>) -> Self {
        let name = name.into();
        if is_valid_name(&name) {
            self.inherit.push(Pattern::Exact(name));
        }
        self
    }

    /// Copia las variables cuyo nombre empieza por `prefix` (`"ANTHROPIC_"` copia `ANTHROPIC_API_KEY`...).
    /// Un prefijo vacío se ignora: copiaría todo el entorno.
    #[must_use]
    pub fn inherit_prefix(mut self, prefix: impl Into<OsString>) -> Self {
        let prefix = prefix.into();
        if is_valid_name(&prefix) {
            self.inherit.push(Pattern::Prefix(prefix));
        }
        self
    }

    /// Copia cada una de estas variables (nombres exactos) si está definida. Es lo que usa `extra_env_allow`.
    #[must_use]
    pub fn inherit_all<I, N>(self, names: I) -> Self
    where
        I: IntoIterator<Item = N>,
        N: Into<OsString>,
    {
        names
            .into_iter()
            .fold(self, |additions, name| additions.inherit(name))
    }

    /// Fija la variable `name` con `value`, la tenga o no AgentForge. Pisa la que se copiara con ese nombre.
    /// Si se repite el nombre, vale el último valor.
    #[must_use]
    pub fn set(mut self, name: impl Into<OsString>, value: impl Into<OsString>) -> Self {
        let name = name.into();
        if is_valid_name(&name) {
            self.set.push((name, value.into()));
        }
        self
    }
}

impl fmt::Debug for EnvAdditions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EnvAdditions")
            .field(
                "inherit",
                &self
                    .inherit
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>(),
            )
            .field(
                "set",
                &self.set.iter().map(|(name, _)| name).collect::<Vec<_>>(),
            )
            .finish_non_exhaustive()
    }
}

/// Un entorno en construcción: la base elegida más las adiciones, ya resueltas contra el entorno
/// de AgentForge. Lo crea [`EnvSpec::allowlist`] o [`EnvSpec::inherit_except`] y se cierra con
/// [`build`](Self::build).
///
/// Guarda una instantánea del entorno de AgentForge (para resolver cada [`plus`](Self::plus) contra el mismo
/// entorno), que puede contener secretos: su `Debug` solo muestra los nombres que recibirá el hijo.
///
/// ```
/// use af_process::{EnvAdditions, EnvSpec, TargetOs};
///
/// // En un programa real: `EnvSpec::allowlist(TargetOs::current())`, que lee el entorno de AgentForge.
/// let host = [
///     ("PATH", "/usr/bin"),
///     ("HOME", "/home/ana"),
///     ("ANTHROPIC_API_KEY", "clave-de-claude"),
///     ("OPENAI_API_KEY", "clave-de-otro-proveedor"),
///     ("SECRET_X", "no-debe-llegar"),
/// ];
/// let env = EnvSpec::allowlist_from(TargetOs::Unix, host)
///     .plus(EnvAdditions::new().inherit_prefix("ANTHROPIC_")) // lo que declara el proveedor
///     .plus(EnvAdditions::new().set("NO_COLOR", "1")) // una variable explícita
///     .build();
///
/// assert_eq!(
///     env.effective_names(),
///     ["ANTHROPIC_API_KEY", "HOME", "NO_COLOR", "PATH"]
/// );
/// ```
#[derive(Clone)]
pub struct EnvPolicy {
    os: TargetOs,
    /// El entorno de la app, tal cual estaba.
    host: Vec<(OsString, OsString)>,
    /// Lo que recibirá el hijo, por clave ([`key`]): la grafía y el valor.
    vars: BTreeMap<Vec<u8>, (OsString, OsString)>,
}

impl EnvPolicy {
    /// La allowlist base de `os` sobre `host`.
    fn new(os: TargetOs, host: Vec<(OsString, OsString)>) -> Self {
        let mut policy = Self {
            os,
            host,
            vars: BTreeMap::new(),
        };
        policy.copy_from_host(|name| in_base(os, name));
        policy
    }

    fn inherited_except(
        os: TargetOs,
        host: Vec<(OsString, OsString)>,
        deny: &[EnvExclusion],
    ) -> Self {
        let mut policy = Self {
            os,
            host,
            vars: BTreeMap::new(),
        };
        policy.copy_from_host(|name| {
            is_valid_name(name) && !deny.iter().any(|pattern| pattern.matches(os, name))
        });
        policy
    }

    /// Copia del entorno de AgentForge las variables cuyo nombre cumple `wanted`.
    fn copy_from_host(&mut self, wanted: impl Fn(&OsStr) -> bool) {
        let found: Vec<_> = self
            .host
            .iter()
            .filter(|(name, _)| wanted(name))
            .cloned()
            .collect();
        for (name, value) in found {
            self.insert(name, value);
        }
    }

    /// Fija una variable, sustituyendo la que tuviera ese nombre (sin contar mayúsculas en Windows).
    fn insert(&mut self, name: OsString, value: OsString) {
        self.vars.insert(key(self.os, &name), (name, value));
    }

    /// Añade a la allowlist lo que piden las adiciones: primero lo que se copia, después lo que se fija.
    /// Si una variable ya estaba, la nueva la sustituye.
    #[must_use]
    pub fn plus(mut self, additions: EnvAdditions) -> Self {
        let os = self.os;
        for pattern in &additions.inherit {
            self.copy_from_host(|name| pattern.matches(os, name));
        }
        for (name, value) in additions.set {
            self.insert(name, value);
        }
        self
    }

    /// Los nombres de las variables que recibirá el hijo, ordenados y **sin valores**: para depurar.
    #[must_use]
    pub fn effective_names(&self) -> Vec<OsString> {
        self.vars.values().map(|(name, _)| name.clone()).collect()
    }

    /// El [`EnvSpec`] resuelto: exactamente las variables de la allowlist y de las adiciones.
    #[must_use]
    pub fn build(self) -> EnvSpec {
        self.vars
            .into_values()
            .fold(EnvSpec::empty(), |env, (name, value)| env.set(name, value))
    }
}

impl fmt::Debug for EnvPolicy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EnvPolicy")
            .field("os", &self.os)
            .field("names", &self.effective_names())
            .finish_non_exhaustive()
    }
}

impl EnvSpec {
    /// Hereda el entorno completo del proceso, salvo los nombres y prefijos de `deny`.
    /// Las adiciones del driver se aplican después con [`EnvPolicy::plus`].
    #[must_use]
    pub fn inherit_except(os: TargetOs, deny: &[EnvExclusion]) -> EnvPolicy {
        Self::inherit_except_from(os, std::env::vars_os(), deny)
    }

    /// Variante con un entorno explícito para probar el filtro sin alterar el proceso.
    #[must_use]
    pub fn inherit_except_from<I, N, V>(os: TargetOs, host: I, deny: &[EnvExclusion]) -> EnvPolicy
    where
        I: IntoIterator<Item = (N, V)>,
        N: Into<OsString>,
        V: Into<OsString>,
    {
        EnvPolicy::inherited_except(
            os,
            host.into_iter()
                .map(|(name, value)| (name.into(), value.into()))
                .collect(),
            deny,
        )
    }

    /// Empieza un entorno con la **allowlist base** de `os`, copiada del entorno de este proceso
    /// (el de AgentForge). Se completa con [`EnvPolicy::plus`] y se cierra con [`EnvPolicy::build`]. `spawn`
    /// aplica el resultado tras `env_clear()`.
    ///
    /// - **Windows:** `SystemRoot`, `SystemDrive`, `windir`, `ComSpec`, `PATHEXT`, `PATH`, `TEMP`, `TMP`,
    ///   `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `HOMEDRIVE`, `HOMEPATH`, `ProgramData`, `ProgramFiles*`,
    ///   `NUMBER_OF_PROCESSORS` y `PROCESSOR_ARCHITECTURE`, sin distinguir mayúsculas.
    /// - **Unix:** `PATH`, `HOME`, `USER`, `SHELL`, `TMPDIR`, `LANG`, `LC_*` y `XDG_*`.
    #[must_use]
    pub fn allowlist(os: TargetOs) -> EnvPolicy {
        Self::allowlist_from(os, std::env::vars_os())
    }

    /// Como [`allowlist`](Self::allowlist), pero sobre el entorno `host` que se da en vez del de este
    /// proceso. Sirve para probar la política sin tocar el entorno real.
    #[must_use]
    pub fn allowlist_from<I, N, V>(os: TargetOs, host: I) -> EnvPolicy
    where
        I: IntoIterator<Item = (N, V)>,
        N: Into<OsString>,
        V: Into<OsString>,
    {
        let host = host
            .into_iter()
            .map(|(name, value)| (name.into(), value.into()))
            .collect();
        EnvPolicy::new(os, host)
    }

    /// Los nombres de las variables de este entorno, ordenados y **sin valores**: para depurar qué recibirá
    /// el hijo sin registrar un secreto.
    #[must_use]
    pub fn effective_names(&self) -> Vec<OsString> {
        self.iter().map(|(name, _)| name.to_owned()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un entorno de AgentForge de mentira.
    fn host(vars: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        vars.iter()
            .map(|(name, value)| ((*name).into(), (*value).into()))
            .collect()
    }

    /// Los nombres que recibirá el hijo, como texto.
    fn names(policy: &EnvPolicy) -> Vec<String> {
        policy
            .effective_names()
            .iter()
            .map(|name| name.to_string_lossy().into_owned())
            .collect()
    }

    /// El valor de una variable del `EnvSpec`, con el nombre exacto.
    fn value(env: &EnvSpec, name: &str) -> Option<String> {
        env.iter()
            .find(|(candidate, _)| *candidate == name)
            .map(|(_, value)| value.to_string_lossy().into_owned())
    }

    /// Lo que no es de ninguna allowlist: claves de proveedores, secretos y variables de uso corriente.
    const FOREIGN: &[&str] = &[
        "SECRET_X",
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "CODEX_HOME",
        "AWS_SECRET_ACCESS_KEY",
        "GITHUB_TOKEN",
        "HTTPS_PROXY",
        "NO_COLOR",
        "DISPLAY",
        "SSH_AUTH_SOCK",
        "CARGO_HOME",
    ];

    fn with_foreign(wanted: &[&str]) -> Vec<(OsString, OsString)> {
        wanted
            .iter()
            .chain(FOREIGN)
            .map(|name| ((*name).into(), OsString::from("valor")))
            .collect()
    }

    // --- La base ---------------------------------------------------------------------

    #[test]
    fn the_unix_base_is_exactly_the_one_in_the_plan() {
        let wanted = [
            "PATH",
            "HOME",
            "USER",
            "SHELL",
            "TMPDIR",
            "LANG",
            "LC_ALL",
            "LC_CTYPE",
            "XDG_CONFIG_HOME",
            "XDG_RUNTIME_DIR",
        ];
        // Parecidas, pero no: minúsculas, prefijos incompletos y nombres de Windows.
        let lookalikes = [
            "path",
            "Home",
            "LC",
            "LCX",
            "XDG",
            "LANGUAGE",
            "USERNAME",
            "TEMP",
            "USERPROFILE",
            "SystemRoot",
            "Path",
        ];
        let policy = EnvSpec::allowlist_from(
            TargetOs::Unix,
            with_foreign(&[&wanted[..], &lookalikes[..]].concat()),
        );
        let mut expected: Vec<_> = wanted.iter().map(|name| (*name).to_owned()).collect();
        expected.sort_unstable();
        assert_eq!(names(&policy), expected);
    }

    #[test]
    fn the_windows_base_is_exactly_the_one_in_the_plan() {
        let wanted = [
            "SystemRoot",
            "SystemDrive",
            "windir",
            "ComSpec",
            "PATHEXT",
            "PATH",
            "TEMP",
            "TMP",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "HOMEDRIVE",
            "HOMEPATH",
            "ProgramData",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "NUMBER_OF_PROCESSORS",
            "PROCESSOR_ARCHITECTURE",
        ];
        // Variables corrientes de Windows y de Unix que el plan no incluye.
        let lookalikes = [
            "USERNAME",
            "USERDOMAIN",
            "COMPUTERNAME",
            "OS",
            "ProgramW6432",
            "CommonProgramFiles",
            "HOME",
            "USER",
            "TMPDIR",
            "LC_ALL",
            "XDG_CONFIG_HOME",
            "=C:",
        ];
        let policy = EnvSpec::allowlist_from(
            TargetOs::Windows,
            with_foreign(&[&wanted[..], &lookalikes[..]].concat()),
        );
        let mut expected: Vec<_> = wanted.iter().map(|name| (*name).to_owned()).collect();
        // Orden por clave, es decir, sin distinguir mayúsculas.
        expected.sort_by_key(|name| name.to_ascii_uppercase());
        assert_eq!(names(&policy), expected);
    }

    #[test]
    fn windows_names_ignore_case_and_keep_the_spelling_of_the_host() {
        // Windows suele llamar `Path` a `PATH` y `SYSTEMROOT` o `windir` según quién la creó.
        let policy = EnvSpec::allowlist_from(
            TargetOs::Windows,
            host(&[
                ("Path", "C:\\Windows"),
                ("SYSTEMROOT", "C:\\Windows"),
                ("WINDIR", "C:\\Windows"),
                ("programfiles(x86)", "C:\\Program Files (x86)"),
                ("Secret_X", "no"),
            ]),
        );
        assert_eq!(
            names(&policy),
            ["Path", "programfiles(x86)", "SYSTEMROOT", "WINDIR"]
        );
    }

    #[test]
    fn unix_names_are_case_sensitive() {
        let policy = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[
                ("path", "/bin"),
                ("Path", "/bin"),
                ("PATH", "/bin"),
                ("lc_all", "C"),
            ]),
        );
        assert_eq!(names(&policy), ["PATH"]);
    }

    #[test]
    fn an_empty_host_gives_an_empty_environment() {
        let policy = EnvSpec::allowlist_from(TargetOs::Unix, host(&[]));
        assert!(names(&policy).is_empty());
        assert_eq!(policy.build().iter().count(), 0);
    }

    #[test]
    fn the_values_are_copied_untouched() {
        let env = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[("PATH", "/a:/b"), ("LANG", "es_ES.UTF-8"), ("HOME", "")]),
        )
        .build();
        assert_eq!(value(&env, "PATH").as_deref(), Some("/a:/b"));
        assert_eq!(value(&env, "LANG").as_deref(), Some("es_ES.UTF-8"));
        assert_eq!(value(&env, "HOME").as_deref(), Some(""));
    }

    // --- Adiciones -----------------------------------------------------------------------------

    #[test]
    fn an_inherited_name_is_copied_only_if_the_host_defines_it() {
        let base = || {
            EnvSpec::allowlist_from(
                TargetOs::Unix,
                host(&[
                    ("PATH", "/bin"),
                    ("CODEX_HOME", "/home/ana/.codex"),
                    ("OTHER", "x"),
                ]),
            )
        };
        let with = base().plus(EnvAdditions::new().inherit("CODEX_HOME"));
        assert_eq!(names(&with), ["CODEX_HOME", "PATH"]);

        let without = base().plus(EnvAdditions::new().inherit("OPENCODE_HOME"));
        assert_eq!(names(&without), ["PATH"]);
    }

    #[test]
    fn a_prefix_copies_every_variable_that_starts_with_it() {
        let policy = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[
                ("ANTHROPIC_API_KEY", "a"),
                ("ANTHROPIC_BASE_URL", "b"),
                ("ANTHROPIC", "no: sin el guion bajo"),
                ("OPENAI_API_KEY", "no"),
                ("anthropic_x", "no: otras mayúsculas en Unix"),
            ]),
        )
        .plus(EnvAdditions::new().inherit_prefix("ANTHROPIC_"));
        assert_eq!(names(&policy), ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]);
    }

    #[test]
    fn added_names_and_prefixes_ignore_case_on_windows() {
        let policy = EnvSpec::allowlist_from(
            TargetOs::Windows,
            host(&[
                ("Https_Proxy", "p"),
                ("anthropic_api_key", "k"),
                ("OPENAI_API_KEY", "no"),
            ]),
        )
        .plus(
            EnvAdditions::new()
                .inherit("HTTPS_PROXY")
                .inherit_prefix("ANTHROPIC_"),
        );
        assert_eq!(names(&policy), ["anthropic_api_key", "Https_Proxy"]);
    }

    #[test]
    fn an_empty_prefix_copies_nothing() {
        let policy = EnvSpec::allowlist_from(TargetOs::Unix, host(&[("SECRET_X", "s")]))
            .plus(EnvAdditions::new().inherit_prefix("").inherit(""));
        assert!(names(&policy).is_empty());
    }

    #[test]
    fn inherit_all_takes_exact_names_and_no_wildcards() {
        // `extra_env_allow` de la configuración: nombres exactos, y `XYZ_*` no es un comodín.
        let user_extra = vec!["MY_CA_BUNDLE".to_owned(), "XYZ_*".to_owned()];
        let policy = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[
                ("MY_CA_BUNDLE", "/ca.pem"),
                ("XYZ_ONE", "no"),
                ("OTHER", "no"),
            ]),
        )
        .plus(EnvAdditions::new().inherit_all(&user_extra));
        assert_eq!(names(&policy), ["MY_CA_BUNDLE"]);
    }

    #[test]
    fn a_set_variable_is_added_whether_or_not_the_host_has_it() {
        let env = EnvSpec::allowlist_from(TargetOs::Unix, host(&[("PATH", "/bin")]))
            .plus(
                EnvAdditions::new()
                    .set("AF_TOKEN", "af_token")
                    .set("NO_COLOR", "1"),
            )
            .build();
        assert_eq!(value(&env, "AF_TOKEN").as_deref(), Some("af_token"));
        assert_eq!(value(&env, "NO_COLOR").as_deref(), Some("1"));
        assert_eq!(env.effective_names(), ["AF_TOKEN", "NO_COLOR", "PATH"]);
    }

    #[test]
    fn a_set_variable_overrides_the_copied_one_and_the_last_one_wins() {
        let env = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[("PATH", "/host/bin"), ("HTTPS_PROXY", "http://host")]),
        )
        .plus(
            // Dentro de unas mismas adiciones, lo fijado gana aunque se declare antes.
            EnvAdditions::new()
                .set("HTTPS_PROXY", "http://fijado")
                .inherit("HTTPS_PROXY"),
        )
        .plus(EnvAdditions::new().set("PATH", "/primero"))
        .plus(
            EnvAdditions::new()
                .set("PATH", "/segundo")
                .set("PATH", "/tercero"),
        )
        .build();
        assert_eq!(value(&env, "HTTPS_PROXY").as_deref(), Some("http://fijado"));
        assert_eq!(value(&env, "PATH").as_deref(), Some("/tercero"));
    }

    #[test]
    fn a_later_plus_overrides_an_earlier_one() {
        let env = EnvSpec::allowlist_from(TargetOs::Unix, host(&[("MY_VAR", "del host")]))
            .plus(EnvAdditions::new().set("MY_VAR", "del proveedor"))
            .plus(EnvAdditions::new().inherit("MY_VAR"))
            .build();
        // La copia del usuario viene después y devuelve el valor del host.
        assert_eq!(value(&env, "MY_VAR").as_deref(), Some("del host"));
    }

    #[test]
    fn on_windows_a_set_variable_replaces_the_one_with_another_case() {
        let policy = EnvSpec::allowlist_from(TargetOs::Windows, host(&[("Path", "C:\\host")]))
            .plus(EnvAdditions::new().set("PATH", "C:\\fijado"));
        // Una sola variable, con la grafía y el valor de la última.
        assert_eq!(names(&policy), ["PATH"]);
        let env = policy.build();
        assert_eq!(value(&env, "PATH").as_deref(), Some("C:\\fijado"));
        assert_eq!(env.iter().count(), 1);
    }

    #[test]
    fn on_unix_names_with_another_case_are_different_variables() {
        let policy = EnvSpec::allowlist_from(TargetOs::Unix, host(&[("PATH", "/bin")]))
            .plus(EnvAdditions::new().set("Path", "otra"));
        assert_eq!(names(&policy), ["PATH", "Path"]);
    }

    #[test]
    fn names_that_cannot_be_a_variable_are_ignored() {
        let policy =
            EnvSpec::allowlist_from(TargetOs::Unix, host(&[("PATH", "/bin"), ("A=B", "x")])).plus(
                EnvAdditions::new()
                    .set("", "vacío")
                    .set("A=B", "con igual")
                    .set("NUL\0", "con nul")
                    .inherit("A=B")
                    .inherit_prefix("A="),
            );
        assert_eq!(names(&policy), ["PATH"]);
    }

    #[test]
    fn the_network_additions_are_proxies_and_certificates() {
        let policy = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[
                ("HTTPS_PROXY", "http://proxy"),
                ("https_proxy", "http://proxy"),
                ("NO_PROXY", "localhost"),
                ("SSL_CERT_FILE", "/ca.pem"),
                ("NODE_EXTRA_CA_CERTS", "/ca.pem"),
                ("PROXY_PASSWORD", "no"),
                ("SECRET_X", "no"),
            ]),
        );
        assert!(names(&policy).is_empty(), "no son de la base");
        let policy = policy.plus(EnvAdditions::network());
        assert_eq!(
            names(&policy),
            [
                "HTTPS_PROXY",
                "NODE_EXTRA_CA_CERTS",
                "NO_PROXY",
                "SSL_CERT_FILE",
                "https_proxy"
            ]
        );
    }

    // --- Lo que no debe verse ------------------------------------------------------------------

    #[test]
    fn a_provider_never_gets_the_keys_of_another() {
        // El adaptador de Claude pide `ANTHROPIC_*`: la clave de OpenAI y `SECRET_X` se quedan fuera.
        let env = EnvSpec::allowlist_from(
            TargetOs::Unix,
            host(&[
                ("PATH", "p"),
                ("ANTHROPIC_API_KEY", "clave de claude"),
                ("OPENAI_API_KEY", "clave de otro proveedor"),
                ("SECRET_X", "no"),
            ]),
        )
        .plus(EnvAdditions::new().inherit_prefix("ANTHROPIC_"))
        .build();
        assert_eq!(env.effective_names(), ["ANTHROPIC_API_KEY", "PATH"]);
    }

    #[test]
    fn debug_shows_names_and_never_values() {
        let secret = "valor-secreto-123";
        let additions = EnvAdditions::new()
            .inherit("CODEX_HOME")
            .inherit_prefix("ANTHROPIC_")
            .set("AF_TOKEN", secret);
        let policy = EnvSpec::allowlist_from(TargetOs::Unix, host(&[("PATH", secret)]))
            .plus(additions.clone());

        let shown = format!("{additions:?} {policy:?} {:?}", policy.clone().build());
        assert!(shown.contains("CODEX_HOME"), "{shown}");
        assert!(shown.contains("ANTHROPIC_*"), "{shown}");
        assert!(shown.contains("AF_TOKEN"), "{shown}");
        assert!(shown.contains("PATH"), "{shown}");
        assert!(!shown.contains(secret), "{shown}");
    }

    #[test]
    fn effective_names_of_the_policy_and_of_the_built_spec_agree() {
        let policy =
            EnvSpec::allowlist_from(TargetOs::Windows, host(&[("Path", "p"), ("TEMP", "t")]))
                .plus(EnvAdditions::new().set("NO_COLOR", "1"));
        let from_policy = policy.effective_names();
        assert_eq!(policy.build().effective_names(), from_policy);
    }

    #[test]
    fn the_real_host_is_read_by_allowlist() {
        // Lo que `allowlist` toma es el entorno de este proceso, filtrado: nunca más que la allowlist.
        let os = TargetOs::current();
        let policy = EnvSpec::allowlist(os);
        for name in policy.effective_names() {
            assert!(in_base(os, &name), "{name:?} no es de la allowlist");
        }
    }
}
