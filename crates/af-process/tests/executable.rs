//! La API pública: `Executable::resolve`, `Executable::check_args` y los shims de npm.
//!
//! Los shims se prueban con los de `fixtures/shims/`: `opencode.cmd` y `opencode.ps1` son copias
//! literales de los que instala `npm install -g @opencode/cli` en Windows; `node-script.*` siguen el
//! formato de cmd-shim para un script de Node y `custom-wrapper.cmd` es un envoltorio hecho a mano que no
//! se puede resolver. Como un shim nombra su destino con una ruta relativa a su carpeta, cada test lo
//! copia a un directorio temporal con el `.exe` (vacío) al que apunta. La lógica de los shims se prueba
//! también en todos los sistemas con tests unitarios en `src/executable.rs`; los de aquí, que usan la
//! resolución real, solo corren en Windows.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use af_process::argval::{Charset, safe_value};
use af_process::{Executable, ExecutableKind, ExecutableRejected, ProcessSpec};

/// Un directorio temporal que se borra al soltarlo.
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let name = format!(
            "af-process-it-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let path = std::env::temp_dir().join(name);
        // Un resto de una ejecución anterior que muriera a medias.
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create the temp dir");
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }

    fn write(&self, relative: &str, content: &[u8]) -> PathBuf {
        let path = self.0.join(relative);
        fs::create_dir_all(path.parent().expect("has a parent")).expect("create parents");
        fs::write(&path, content).expect("write the file");
        path
    }

    /// Copia un fixture de `fixtures/shims/` con otro nombre.
    fn copy_shim(&self, fixture: &str, as_name: &str) -> PathBuf {
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/shims")
            .join(fixture);
        let content =
            fs::read(&source).unwrap_or_else(|error| panic!("{}: {error}", source.display()));
        self.write(as_name, &content)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

// -- En todos los sistemas. ----------------------------------------------------------------------

#[test]
fn an_existing_absolute_file_is_native() {
    let this_test = std::env::current_exe().expect("the test executable");
    let program = Executable::resolve(&this_test).expect("resolves");
    assert_eq!(program.path(), this_test);
    assert_eq!(program.kind(), ExecutableKind::Native);
    assert_eq!(program.script(), None);
}

#[test]
fn resolve_takes_anything_path_like() {
    let this_test = std::env::current_exe().expect("the test executable");
    assert!(Executable::resolve(&this_test).is_ok());
    assert!(Executable::resolve(this_test.as_path()).is_ok());
    assert!(Executable::resolve(this_test.clone()).is_ok());
    assert!(Executable::resolve(this_test.into_os_string()).is_ok());
}

#[test]
fn relative_paths_and_bare_names_are_rejected() {
    for candidate in [
        "",
        "agent",
        "agent.exe",
        "./agent.exe",
        "../agent.exe",
        "bin/agent",
    ] {
        assert!(
            matches!(
                Executable::resolve(candidate),
                Err(ExecutableRejected::NotAbsolute { .. })
            ),
            "{candidate:?}"
        );
    }
}

#[cfg(windows)]
#[test]
fn drive_relative_and_rooted_paths_are_not_absolute_on_windows() {
    for candidate in [r"C:agent.exe", r"\agent.exe", r"\Windows\System32\cmd.exe"] {
        assert!(
            matches!(
                Executable::resolve(candidate),
                Err(ExecutableRejected::NotAbsolute { .. })
            ),
            "{candidate:?}"
        );
    }
}

#[test]
fn a_missing_path_is_rejected() {
    let dir = TempDir::new();
    let missing = dir.path().join("missing").join("agent.exe");
    let error = Executable::resolve(&missing).expect_err("does not exist");
    assert!(matches!(&error, ExecutableRejected::NotFound { path } if *path == missing));
    // El mensaje dice qué ruta falla.
    assert!(error.to_string().contains("agent.exe"), "{error}");
}

#[test]
fn a_directory_is_rejected() {
    let dir = TempDir::new();
    let error = Executable::resolve(dir.path()).expect_err("is a directory");
    assert!(matches!(&error, ExecutableRejected::NotAFile { path } if path == dir.path()));
}

#[test]
fn the_resolved_path_is_the_one_that_was_given() {
    let dir = TempDir::new();
    // Sin canonicalizar: ni `..` resueltos ni prefijos `\\?\`.
    let program = dir.write("bin/agent.exe", b"MZ");
    let roundabout = dir
        .path()
        .join("bin")
        .join("..")
        .join("bin")
        .join("agent.exe");
    let resolved = Executable::resolve(&roundabout).expect("resolves");
    assert_eq!(resolved.path(), roundabout);
    assert_ne!(resolved.path(), program);
}

#[test]
fn a_resolved_executable_goes_into_a_process_spec() {
    let this_test = std::env::current_exe().expect("the test executable");
    let spec = ProcessSpec::new(
        Executable::resolve(&this_test).expect("resolves"),
        dir_of(&this_test),
    )
    .args(["--version"]);
    assert_eq!(spec.program.path(), this_test);
    assert_eq!(spec.args, [OsString::from("--version")]);
}

fn dir_of(file: &Path) -> PathBuf {
    file.parent().expect("has a parent").to_path_buf()
}

#[test]
fn rejections_have_readable_messages() {
    let dir = TempDir::new();
    let messages = [
        Executable::resolve("agent.exe").expect_err("relative"),
        Executable::resolve(dir.path().join("missing.exe")).expect_err("missing"),
        Executable::resolve(dir.path()).expect_err("directory"),
    ]
    .map(|error| error.to_string());
    assert!(messages[0].contains("not absolute"), "{messages:?}");
    assert!(messages[1].contains("does not exist"), "{messages:?}");
    assert!(messages[2].contains("not a file"), "{messages:?}");
}

#[test]
fn a_native_executable_accepts_any_argument() {
    let this_test = std::env::current_exe().expect("the test executable");
    let program = Executable::resolve(&this_test).expect("resolves");
    assert_eq!(program.check_args(["multi\nline prompt", "tail\r"]), Ok(()));
}

#[cfg(not(windows))]
#[test]
fn outside_windows_a_cmd_file_is_just_a_file() {
    let dir = TempDir::new();
    let shim = dir.copy_shim("opencode.cmd", "opencode.cmd");
    dir.write("node_modules/@opencode/cli/bin/opencode.exe", b"MZ");
    let resolved = Executable::resolve(&shim).expect("resolves");
    assert_eq!(resolved.path(), shim);
    assert_eq!(resolved.kind(), ExecutableKind::Native);
}

// -- Los shims de npm, con la resolución real: solo en Windows. -----------------------------------

#[cfg(windows)]
mod shims {
    use af_process::ArgRejected;

    use super::*;

    fn opencode_exe(dir: &TempDir) -> PathBuf {
        dir.write(r"node_modules\@opencode\cli\bin\opencode.exe", b"MZ")
    }

    #[test]
    fn the_real_opencode_shims_resolve_to_opencode_exe() {
        let dir = TempDir::new();
        let exe = opencode_exe(&dir);
        for shim in ["opencode.cmd", "opencode.ps1"] {
            let shim = dir.copy_shim(shim, shim);
            let resolved = Executable::resolve(&shim).expect("resolves");
            assert_eq!(resolved.path(), exe, "{}", shim.display());
            assert_eq!(resolved.kind(), ExecutableKind::Native);
            assert_eq!(resolved.script(), None);
            // Ya no es un shim: los argumentos con saltos de línea no son un problema.
            assert_eq!(resolved.check_args(["a\nb"]), Ok(()));
        }
    }

    #[test]
    fn a_shim_in_a_folder_with_spaces_resolves_too() {
        let dir = TempDir::new();
        let exe = dir.write(
            r"Program Files (x86)\npm\node_modules\@opencode\cli\bin\opencode.exe",
            b"MZ",
        );
        let shim = dir.copy_shim("opencode.cmd", r"Program Files (x86)\npm\opencode.cmd");
        assert_eq!(Executable::resolve(&shim).expect("resolves").path(), exe);
    }

    #[test]
    fn a_shim_whose_exe_is_missing_stays_shim_only() {
        let dir = TempDir::new();
        let shim = dir.copy_shim("opencode.cmd", "opencode.cmd");
        let resolved = Executable::resolve(&shim).expect("a shim is valid");
        assert_eq!(resolved.path(), shim);
        assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);
    }

    #[test]
    fn a_hand_written_wrapper_stays_shim_only_and_rejects_line_breaks() {
        let dir = TempDir::new();
        let wrapper = dir.copy_shim("custom-wrapper.cmd", "custom-wrapper.cmd");
        let resolved = Executable::resolve(&wrapper).expect("a shim is valid");
        assert_eq!(resolved.path(), wrapper);
        assert_eq!(resolved.kind(), ExecutableKind::ShimOnly);

        assert_eq!(
            resolved.check_args(["exec", "--model", "opus", "a b && c"]),
            Ok(())
        );
        for bad in ["first\nsecond", "first\rsecond", "first\r\nsecond"] {
            assert_eq!(
                resolved.check_args(["exec", bad]),
                Err(ArgRejected::LineBreak { index: 1 }),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn a_node_script_shim_resolves_to_node_and_the_script() {
        for (fixture, name) in [
            ("node-script.cmd", "tool.cmd"),
            ("node-script.ps1", "tool.ps1"),
        ] {
            let dir = TempDir::new();
            let shim = dir.copy_shim(fixture, name);
            let script = dir.write(r"node_modules\tool\bin\cli.js", b"");
            let node = dir.write("node.exe", b"MZ");

            let resolved = Executable::resolve(&shim).expect("resolves");
            assert_eq!(resolved.kind(), ExecutableKind::NodeScript, "{fixture}");
            assert_eq!(resolved.path(), node, "{fixture}");
            assert_eq!(resolved.script(), Some(script.as_path()), "{fixture}");
            assert_eq!(resolved.check_args(["a\nb"]), Ok(()));
        }
    }

    #[test]
    fn the_shim_extension_is_case_insensitive() {
        let dir = TempDir::new();
        let exe = opencode_exe(&dir);
        for name in ["opencode.CMD", "opencode.Bat", "opencode.PS1"] {
            let fixture = if name.to_ascii_lowercase().ends_with("ps1") {
                "opencode.ps1"
            } else {
                "opencode.cmd"
            };
            let shim = dir.copy_shim(fixture, name);
            assert_eq!(
                Executable::resolve(&shim).expect("resolves").path(),
                exe,
                "{name}"
            );
        }
    }

    /// Con el OpenCode que npm haya instalado en esta máquina (`%APPDATA%\npm`). No es de CI: depende de
    /// que esté instalado.
    #[test]
    #[ignore = "necesita OpenCode instalado con npm (%APPDATA%\\npm\\opencode.cmd)"]
    fn the_installed_opencode_shims_resolve_to_opencode_exe() {
        let npm = PathBuf::from(std::env::var_os("APPDATA").expect("APPDATA")).join("npm");
        for shim in ["opencode.cmd", "opencode.ps1"] {
            let resolved = Executable::resolve(npm.join(shim)).expect("resolves");
            assert_eq!(resolved.kind(), ExecutableKind::Native, "{shim}");
            assert_eq!(
                resolved.path().file_name().and_then(|name| name.to_str()),
                Some("opencode.exe"),
                "{shim}"
            );
            assert!(resolved.path().is_file(), "{shim}");
        }
    }
}

// -- argval, desde fuera del crate. ---------------------------------------------------------------

#[test]
fn argval_is_usable_to_build_an_argv() {
    let model = safe_value("anthropic/claude-sonnet-4#high", Charset::Model).expect("valid model");
    let session =
        safe_value("3b9f6c1e-8d2a-4f7e-9a51-0c4d2e7b6a18", Charset::Id).expect("valid id");
    let this_test = std::env::current_exe().expect("the test executable");
    let spec = ProcessSpec::new(
        Executable::resolve(&this_test).expect("resolves"),
        dir_of(&this_test),
    )
    .args(["--model", model, "--session", session]);
    assert_eq!(spec.args.len(), 4);

    assert!(safe_value("opus --dangerously-skip-permissions", Charset::Model).is_err());
    assert!(safe_value("--dangerously-skip-permissions", Charset::Model).is_err());
    assert!(safe_value("ses_1\n&& calc", Charset::Id).is_err());
}
