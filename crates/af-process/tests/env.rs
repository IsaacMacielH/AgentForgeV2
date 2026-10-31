//! La política de entorno (`EnvSpec::allowlist`), probada con procesos de verdad (`fake-agent`).
//!
//! Cada test compone un `EnvSpec` con la allowlist, lo pasa a `spawn` (que limpia el entorno
//! heredado y aplica solo ese `EnvSpec`) y le pregunta al hijo qué ve con el escenario `env-dump`:
//!
//! - **Exactamente lo esperado**: las variables de la allowlist que AgentForge tiene definidas, más las
//!   adiciones, y nada más. La lista esperada se escribe aquí a mano a partir del plan, aparte de la que usa
//!   el código, para que un cambio accidental en una de las dos la haga fallar.
//! - **`SECRET_X` no llega**: ni como nombre ni como valor, tampoco la clave de otro proveedor.
//! - **Los nombres que anuncia `effective_names()` son los que recibe el hijo**: es lo que sirve para depurar.
//! - **Con el entorno real**: el del propio test (`cargo` le pone decenas de variables `CARGO_*`).
//!
//! Los tests no modifican el entorno de este proceso (`set_var` es `unsafe` y compite con los demás hilos de
//! test): el entorno de AgentForge "con un secreto" se simula con [`EnvSpec::allowlist_from`], y el real se
//! lee tal cual con [`EnvSpec::allowlist`].
//!
//! **El binario.** Como en `spawn.rs`, `fake-agent` se busca junto al ejecutable del test y, si falta, se
//! compila con `cargo build -p fake-agent`.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

use af_process::env::EnvExclusion;
use af_process::{
    EnvAdditions, EnvSpec, Executable, ExitInfo, ProcessEvent, ProcessSpec, TargetOs, spawn,
};

#[test]
fn full_inheritance_filters_exact_names_and_prefixes_then_applies_additions() {
    let deny = [
        EnvExclusion::Exact("TOKEN"),
        EnvExclusion::Prefix("OPENAI_"),
    ];
    let host = [
        ("CARGO_HOME", "real-cargo"),
        ("token", "hidden"),
        ("openai_api_key", "hidden-too"),
        ("OPENAID_ALIAS", "kept"),
    ];
    let env = EnvSpec::inherit_except_from(TargetOs::Windows, host, &deny)
        .plus(EnvAdditions::new().set("TOKEN", "driver-value"))
        .build();
    let vars: Vec<_> = env
        .iter()
        .map(|(name, value)| {
            (
                name.to_string_lossy().into_owned(),
                value.to_string_lossy().into_owned(),
            )
        })
        .collect();
    assert!(vars.contains(&("CARGO_HOME".into(), "real-cargo".into())));
    assert!(vars.contains(&("OPENAID_ALIAS".into(), "kept".into())));
    assert!(vars.contains(&("TOKEN".into(), "driver-value".into())));
    assert!(!vars.iter().any(|(name, _)| name == "openai_api_key"));

    let unix = EnvSpec::inherit_except_from(
        TargetOs::Unix,
        [("openai_key", "kept"), ("OPENAI_KEY", "blocked")],
        &deny,
    )
    .build();
    assert!(
        unix.effective_names()
            .iter()
            .any(|name| name == "openai_key")
    );
    assert!(
        !unix
            .effective_names()
            .iter()
            .any(|name| name == "OPENAI_KEY")
    );
}
use tokio::time::timeout;

// ---------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------

/// Lo más que se espera a un evento o al final de un proceso.
const PATIENCE: Duration = Duration::from_secs(60);

/// El binario de `fake-agent`.
fn fake_agent() -> &'static Path {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        let test_exe = std::env::current_exe().expect("the path of the test executable");
        // target/<perfil>/deps/env-<hash>[.exe] → target/<perfil>
        let profile_dir = test_exe
            .parent()
            .and_then(Path::parent)
            .expect("the test executable lives in target/<profile>/deps");
        let exe = profile_dir.join(format!("fake-agent{}", std::env::consts::EXE_SUFFIX));
        if !exe.is_file() {
            build_fake_agent(profile_dir);
        }
        assert!(
            exe.is_file(),
            "fake-agent was not found at {}",
            exe.display()
        );
        exe
    })
}

/// Compila `fake-agent` en el mismo directorio de destino y perfil que este test.
fn build_fake_agent(profile_dir: &Path) {
    let target_dir = profile_dir.parent().expect("target/<profile> has a parent");
    let mut cargo = Command::new(std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into()));
    cargo
        .args(["build", "--quiet", "--package", "fake-agent"])
        .arg("--target-dir")
        .arg(target_dir)
        .current_dir(env!("CARGO_MANIFEST_DIR"));
    match profile_dir.file_name().and_then(|name| name.to_str()) {
        Some("debug") => {}
        Some("release") => {
            cargo.arg("--release");
        }
        other => panic!("do not know how to build fake-agent for the profile {other:?}"),
    }
    let status = cargo.status().expect("run cargo to build fake-agent");
    assert!(status.success(), "cargo build -p fake-agent failed");
}

/// Un directorio de trabajo vacío y propio de un test.
fn workdir(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join("process-env")
        .join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create the working directory");
    dir
}

/// `fake-agent --scenario env-dump` con el entorno `env`.
fn env_dump(test: &str, env: EnvSpec) -> ProcessSpec {
    let program = Executable::resolve(fake_agent()).expect("fake-agent is an absolute file");
    let mut spec = ProcessSpec::new(program, workdir(test)).args(["--scenario", "env-dump"]);
    spec.env = env;
    spec.limits.kill_grace = Duration::from_secs(2);
    spec
}

/// Lo que dijo un proceso que terminó.
struct Run {
    stdout: Vec<String>,
    stderr: Vec<String>,
    exit: ExitInfo,
}

impl Run {
    /// Todo lo que escribió, para buscar en ello un valor que no debería estar.
    fn everything(&self) -> String {
        self.stdout
            .iter()
            .chain(&self.stderr)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Las líneas que dice `env-dump` (el `message` con una variable por línea, ordenadas): `NOMBRE` o, con
    /// `FAKE_AGENT_ENV_VALUES`, `NOMBRE=valor` (con los valores tal como van escritos en el JSON).
    fn dump(&self) -> Vec<String> {
        let line = self
            .stdout
            .iter()
            .find(|line| line.starts_with(r#"{"type":"message""#))
            .expect("env-dump writes a message");
        let text = line
            .split_once(r#""text":""#)
            .and_then(|(_, rest)| rest.strip_suffix(r#""}"#))
            .expect("a message with a text");
        // Los saltos de línea van escapados dentro del JSON.
        text.split("\\n")
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .collect()
    }

    /// Los nombres de variable del hijo, normalizados (en Windows, sin distinguir mayúsculas).
    fn names(&self) -> BTreeSet<String> {
        self.dump()
            .iter()
            .map(|entry| {
                normalize(
                    entry
                        .split_once('=')
                        .map_or(entry.as_str(), |(name, _)| name),
                )
            })
            .collect()
    }
}

/// Lanza el proceso, lo deja correr hasta el final y recoge su salida.
async fn run(spec: ProcessSpec) -> Run {
    let mut handle = spawn(spec).await.expect("spawn");
    let mut events = handle.events();
    let (mut stdout, mut stderr) = (Vec::new(), Vec::new());
    loop {
        match timeout(PATIENCE, events.recv()).await {
            Ok(Some(ProcessEvent::Stdout(line))) => {
                stdout.push(line.to_string_lossy().into_owned())
            }
            Ok(Some(ProcessEvent::Stderr(line))) => {
                stderr.push(line.to_string_lossy().into_owned())
            }
            Ok(Some(_)) => {}
            Ok(None) => break,
            Err(_) => panic!("no event for {PATIENCE:?}"),
        }
    }
    let exit = timeout(PATIENCE, handle.wait())
        .await
        .expect("the process finishes in time");
    assert!(exit.success(), "{exit:?}");
    Run {
        stdout,
        stderr,
        exit,
    }
}

/// Un nombre de variable tal como se compara en este sistema operativo.
fn normalize(name: &str) -> String {
    if cfg!(windows) {
        name.to_ascii_uppercase()
    } else {
        name.to_owned()
    }
}

/// ¿Está `name` en la allowlist base de este sistema operativo? Se repite aquí, a mano y aparte de
/// la que usa el código.
fn in_plan_allowlist(name: &str) -> bool {
    let (exact, prefixes): (&[&str], &[&str]) = if cfg!(windows) {
        (
            &[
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
            &["ProgramFiles"],
        )
    } else {
        (
            &["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG"],
            &["LC_", "XDG_"],
        )
    };
    let name = normalize(name);
    exact.iter().any(|wanted| normalize(wanted) == name)
        || prefixes
            .iter()
            .any(|prefix| name.starts_with(&normalize(prefix)))
}

/// El entorno real de este proceso.
fn real_host() -> Vec<(OsString, OsString)> {
    std::env::vars_os().collect()
}

/// El entorno real de este proceso con unas variables más, como si AgentForge las tuviera definidas.
fn host_with(extra: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    let mut host = real_host();
    host.extend(
        extra
            .iter()
            .map(|(name, value)| ((*name).into(), (*value).into())),
    );
    host
}

/// Las variables del entorno real que la allowlist base debe dejar pasar, normalizadas.
fn real_names_in_the_allowlist() -> BTreeSet<String> {
    real_host()
        .iter()
        .map(|(name, _)| name.to_string_lossy().into_owned())
        .filter(|name| in_plan_allowlist(name))
        .map(|name| normalize(&name))
        .collect()
}

/// Las variables del entorno real cuyo nombre empieza por `prefix`, normalizadas: el entorno en el que se
/// ejecuta el test puede traer algunas (`ANTHROPIC_*` en una sesión de Claude Code), y un prefijo las copia.
fn real_names_with_prefix(prefix: &str) -> BTreeSet<String> {
    real_host()
        .iter()
        .map(|(name, _)| normalize(&name.to_string_lossy()))
        .filter(|name| name.starts_with(&normalize(prefix)))
        .collect()
}

fn set_of(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|name| normalize(name)).collect()
}

// ---------------------------------------------------------------------------------------------
// Lo que ve el hijo
// ---------------------------------------------------------------------------------------------

#[tokio::test]
async fn env_dump_shows_exactly_the_allowlist_and_the_additions() {
    let host = host_with(&[
        ("SECRET_X", "valor-secreto-x"),
        ("ANTHROPIC_API_KEY", "clave-de-claude"),
        ("OPENAI_API_KEY", "clave-de-otro-proveedor"),
        ("CODEX_HOME", "ruta-de-codex"),
    ]);
    let env = EnvSpec::allowlist_from(TargetOs::current(), host)
        // Lo que declararía el adaptador de Claude: no la clave de OpenAI ni `CODEX_HOME`.
        .plus(EnvAdditions::new().inherit_prefix("ANTHROPIC_"))
        .plus(
            EnvAdditions::new()
                .set("AF_TOKEN", "af_token")
                .set("NO_COLOR", "1"),
        )
        .build();

    let run = run(env_dump("exact", env)).await;

    let mut expected = real_names_in_the_allowlist();
    expected.extend(real_names_with_prefix("ANTHROPIC_"));
    expected.extend(set_of(&["ANTHROPIC_API_KEY", "AF_TOKEN", "NO_COLOR"]));
    assert_eq!(run.names(), expected, "{:?}", run.dump());
    assert!(run.exit.success());
}

#[tokio::test]
async fn secret_x_in_the_environment_never_reaches_the_child() {
    let host = host_with(&[
        ("SECRET_X", "valor-secreto-x"),
        ("OPENAI_API_KEY", "clave-de-otro-proveedor"),
        ("AWS_SECRET_ACCESS_KEY", "otro-secreto"),
    ]);
    // Con los valores a la vista: ni el nombre ni el valor de lo que no es de la allowlist pueden aparecer.
    let env = EnvSpec::allowlist_from(TargetOs::current(), host)
        .plus(EnvAdditions::new().set("FAKE_AGENT_ENV_VALUES", "1"))
        .build();

    let run = run(env_dump("secret-x", env)).await;

    let everything = run.everything();
    for secret in [
        "SECRET_X",
        "valor-secreto-x",
        "OPENAI_API_KEY",
        "clave-de-otro-proveedor",
        "AWS_SECRET_ACCESS_KEY",
        "otro-secreto",
    ] {
        assert!(
            !everything.contains(secret),
            "{secret} leaked: {everything}"
        );
    }
}

#[tokio::test]
async fn explicit_variables_arrive_with_their_values() {
    let env = EnvSpec::allowlist_from(TargetOs::current(), host_with(&[]))
        .plus(
            EnvAdditions::new()
                .set("AF_TOKEN", "af_valor-del-token")
                .set("NO_COLOR", "1")
                .set("FAKE_AGENT_ENV_VALUES", "1"),
        )
        .build();

    let run = run(env_dump("explicit", env)).await;

    let dump = run.dump();
    assert!(
        dump.iter()
            .any(|line| line == "AF_TOKEN=af_valor-del-token"),
        "{dump:?}"
    );
    assert!(dump.iter().any(|line| line == "NO_COLOR=1"), "{dump:?}");
}

#[tokio::test]
async fn the_user_extras_and_the_network_variables_arrive_only_when_asked() {
    let host = host_with(&[
        ("HTTPS_PROXY", "http://proxy.local:3128"),
        ("MY_CA_BUNDLE", "ruta-de-la-ca"),
        ("NOT_ASKED", "no"),
    ]);

    // Sin pedirlas, no llegan, aunque sean variables de uso corriente.
    let without = EnvSpec::allowlist_from(TargetOs::current(), host.clone()).build();
    let run_without = run(env_dump("extras-without", without)).await;
    assert_eq!(run_without.names(), real_names_in_the_allowlist());

    // `extra_env_allow` del usuario (nombres exactos) y las variables de red
    let with = EnvSpec::allowlist_from(TargetOs::current(), host)
        .plus(EnvAdditions::network())
        .plus(EnvAdditions::new().inherit_all(["MY_CA_BUNDLE", "NOT_THERE"]))
        .build();
    let run_with = run(env_dump("extras-with", with)).await;
    let mut expected = real_names_in_the_allowlist();
    expected.extend(set_of(&["HTTPS_PROXY", "MY_CA_BUNDLE"]));
    // El entorno real del test puede traer también proxies o certificados: `network()` los copia.
    expected.extend(
        real_host()
            .iter()
            .map(|(name, _)| name.to_string_lossy().into_owned())
            .filter(|name| {
                [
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
                ]
                .iter()
                .any(|wanted| normalize(wanted) == normalize(name))
            })
            .map(|name| normalize(&name)),
    );
    assert_eq!(run_with.names(), expected, "{:?}", run_with.dump());
}

#[tokio::test]
async fn effective_names_announce_what_the_child_receives() {
    let host = host_with(&[("SECRET_X", "s"), ("ANTHROPIC_API_KEY", "k")]);
    let policy = EnvSpec::allowlist_from(TargetOs::current(), host)
        .plus(EnvAdditions::new().inherit_prefix("ANTHROPIC_"))
        .plus(EnvAdditions::new().set("NO_COLOR", "1"));
    let announced: BTreeSet<String> = policy
        .effective_names()
        .iter()
        .map(|name| normalize(&name.to_string_lossy()))
        .collect();
    let env = policy.build();
    assert_eq!(
        env.effective_names()
            .iter()
            .map(|name| normalize(&name.to_string_lossy()))
            .collect::<BTreeSet<_>>(),
        announced
    );

    let run = run(env_dump("announced", env)).await;

    assert_eq!(run.names(), announced);
}

// ---------------------------------------------------------------------------------------------
// El entorno real de este proceso
// ---------------------------------------------------------------------------------------------

#[tokio::test]
async fn the_real_environment_is_filtered_down_to_the_allowlist() {
    let env = EnvSpec::allowlist(TargetOs::current()).build();

    let run = run(env_dump("real", env)).await;

    assert_eq!(run.names(), real_names_in_the_allowlist());
    // Cargo le pone al test variables que no son de la allowlist (`CARGO_MANIFEST_DIR`, `CARGO_PKG_*`…):
    // ninguna debe haber llegado.
    for (name, _) in real_host() {
        let name = name.to_string_lossy().into_owned();
        if !in_plan_allowlist(&name) {
            assert!(
                !run.names().contains(&normalize(&name)),
                "{name} leaked into the child"
            );
        }
    }
}

/// En Windows el entorno suele traer `Path` y no `PATH`: fijar `PATH` la sustituye en vez de añadir una
/// segunda variable.
#[cfg(windows)]
#[tokio::test]
async fn on_windows_setting_path_replaces_the_variable_with_another_case() {
    let host = host_with(&[("Path", "C:\\del-host")]);
    let env = EnvSpec::allowlist_from(TargetOs::Windows, host)
        .plus(
            EnvAdditions::new()
                .set("PATH", "C:\\fijado")
                .set("FAKE_AGENT_ENV_VALUES", "1"),
        )
        .build();

    let run = run(env_dump("windows-path", env)).await;

    let paths: Vec<_> = run
        .dump()
        .into_iter()
        .filter(|entry| entry.to_ascii_uppercase().starts_with("PATH="))
        .collect();
    // El JSON escapa la barra invertida.
    assert_eq!(paths, ["PATH=C:\\\\fijado"], "{paths:?}");
}
