//! Resolución del ConPTY empaquetado y del sistema.
//!
//! La DLL se busca solo junto al ejecutable, se carga por ruta absoluta y se resuelve una vez por
//! proceso. El módulo cargado no se libera: vive lo que dura el proceso, como `kernel32`, porque
//! liberarlo invalidaría los punteros que ya usan las pseudoconsolas abiertas. Sin paquete válido
//! se usan las funciones de `kernel32`, que es el comportamiento anterior.

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use windows::Win32::Foundation::{FARPROC, FreeLibrary, HANDLE, HMODULE};
use windows::Win32::System::Console::{
    COORD, ClosePseudoConsole, CreatePseudoConsole, HPCON, ResizePseudoConsole,
};
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW,
};
use windows::core::{HRESULT, PCSTR, PCWSTR, s};

/// Firma exportada de `CreatePseudoConsole`: la consola nueva sale por `console`.
type CreateFn = unsafe extern "system" fn(COORD, HANDLE, HANDLE, u32, *mut HPCON) -> HRESULT;
/// Firma exportada de `ResizePseudoConsole`.
type ResizeFn = unsafe extern "system" fn(HPCON, COORD) -> HRESULT;
/// Firma exportada de `ClosePseudoConsole`.
type CloseFn = unsafe extern "system" fn(HPCON);

/// De dónde salieron las funciones de ConPTY que usa el PTY.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ConptySource {
    /// Paquete `conpty\conpty.dll` junto al ejecutable.
    Bundled,
    /// `kernel32` del Windows en uso.
    System,
}

impl ConptySource {
    /// Identificador estable para el diagnóstico (`bundled` o `system`).
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Bundled => "bundled",
            Self::System => "system",
        }
    }
}

/// Tabla de las tres funciones de ConPTY que usa `pty/windows.rs`, resuelta una sola vez.
pub(crate) struct ConptyApi {
    /// Crea la pseudoconsola; escribe el handle en el puntero de salida.
    pub(crate) create: CreateFn,
    /// Redimensiona una pseudoconsola viva.
    pub(crate) resize: ResizeFn,
    /// Cierra una pseudoconsola.
    pub(crate) close: CloseFn,
    /// Origen de las tres funciones.
    pub(crate) source: ConptySource,
}

impl ConptyApi {
    /// Funciones de `kernel32` del Windows en uso, sin cargar ningún módulo.
    fn system() -> Self {
        Self {
            create: system_create,
            resize: system_resize,
            close: system_close,
            source: ConptySource::System,
        }
    }
}

/// Tabla resuelta del proceso; la primera llamada decide y registra la fuente.
pub(crate) fn api() -> &'static ConptyApi {
    static API: OnceLock<ConptyApi> = OnceLock::new();
    API.get_or_init(|| {
        let forced = std::env::var_os("AF_CONPTY");
        let directory = bundle_directory();
        let resolved = resolve(forced.as_deref(), directory.as_deref());
        tracing::info!(source = resolved.source.as_str(), "conpty resolved");
        resolved
    })
}

/// Carpeta `conpty` junto al ejecutable, que es la única ubicación aceptada.
fn bundle_directory() -> Option<PathBuf> {
    Some(std::env::current_exe().ok()?.parent()?.join("conpty"))
}

/// `AF_CONPTY=system` fuerza el ConPTY del sistema aunque el paquete exista.
fn forced_system(value: Option<&OsStr>) -> bool {
    value.is_some_and(|value| value.eq_ignore_ascii_case("system"))
}

/// Resuelve la fuente aplicando primero el forzado y después la carpeta candidata.
fn resolve(forced: Option<&OsStr>, directory: Option<&Path>) -> ConptyApi {
    if forced_system(forced) {
        ConptyApi::system()
    } else {
        directory.map_or_else(ConptyApi::system, resolve_from)
    }
}

/// Resuelve la tabla a partir de una carpeta candidata, como `<exe_dir>\conpty`.
///
/// Es la parte comprobable sin controlar `current_exe`: sin DLL, sin `OpenConsole.exe`, con una
/// DLL inválida o sin alguno de los tres símbolos devuelve las funciones del sistema.
pub(crate) fn resolve_from(directory: &Path) -> ConptyApi {
    load_bundled(directory).unwrap_or_else(ConptyApi::system)
}

fn load_bundled(directory: &Path) -> Option<ConptyApi> {
    let dll = directory.join("conpty.dll");
    let architecture = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    if !dll.is_absolute()
        || !dll.is_file()
        || !directory
            .join(architecture)
            .join("OpenConsole.exe")
            .is_file()
    {
        return None;
    }
    let mut path: Vec<u16> = dll.as_os_str().encode_wide().collect();
    path.push(0);
    // SAFETY: ruta absoluta terminada en NUL. Solo se busca la DLL y sus dependencias en su propio
    // directorio y en System32, nunca en el directorio de trabajo ni en el PATH del usuario.
    let module = unsafe {
        LoadLibraryExW(
            PCWSTR(path.as_ptr()),
            None,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )
    }
    .ok()?;
    // Los tres símbolos se piden por su nombre documentado; si falta alguno, el módulo se libera
    // antes de publicar cualquier puntero.
    let symbols = (|| {
        // SAFETY: el módulo está cargado y los tres nombres son literales terminados en NUL; cada
        // tipo coincide con la firma con la que la DLL exporta el símbolo.
        let symbols = unsafe {
            (
                symbol::<CreateFn>(module, s!("CreatePseudoConsole"))?,
                symbol::<ResizeFn>(module, s!("ResizePseudoConsole"))?,
                symbol::<CloseFn>(module, s!("ClosePseudoConsole"))?,
            )
        };
        Some(symbols)
    })();
    let Some((create, resize, close)) = symbols else {
        // SAFETY: el módulo lo cargó esta llamada y no se publicó ningún puntero suyo.
        unsafe {
            let _ = FreeLibrary(module);
        }
        return None;
    };
    // El módulo se queda cargado a propósito: sus funciones viven en `ConptyApi` y liberarlo
    // invalidaría cualquier llamada en curso.
    Some(ConptyApi {
        create,
        resize,
        close,
        source: ConptySource::Bundled,
    })
}

/// Convierte el `FARPROC` de `GetProcAddress` en la firma con la que se exporta el símbolo.
///
/// # Safety
/// `module` debe seguir cargado y `name` debe ser un literal terminado en NUL; `T` debe ser el
/// tipo de puntero a función con el que la DLL exporta ese símbolo.
unsafe fn symbol<T: Copy>(module: HMODULE, name: PCSTR) -> Option<T> {
    // SAFETY: el módulo sigue cargado y el nombre es un literal terminado en NUL.
    let address: FARPROC = unsafe { GetProcAddress(module, name) };
    let address = address?;
    // SAFETY: el símbolo se pidió por nombre y `T` es la firma documentada con la que se exporta;
    // ambos punteros a función ocupan lo mismo.
    let pointer =
        unsafe { std::mem::transmute_copy::<unsafe extern "system" fn() -> isize, T>(&address) };
    Some(pointer)
}

// `system_create`/`system_resize`/`system_close` convierten los resultados de `kernel32` al ABI
// de la DLL empaquetada; cada llamada conserva su bloque `// SAFETY:` en `pty/windows.rs`.
unsafe extern "system" fn system_create(
    size: COORD,
    input: HANDLE,
    output: HANDLE,
    flags: u32,
    console: *mut HPCON,
) -> HRESULT {
    // SAFETY: punteros del llamador; la consola nueva se escribe en `console` solo si tuvo éxito.
    unsafe {
        match CreatePseudoConsole(size, input, output, flags) {
            Ok(created) => {
                *console = created;
                HRESULT(0)
            }
            Err(error) => error.code(),
        }
    }
}

unsafe extern "system" fn system_resize(console: HPCON, size: COORD) -> HRESULT {
    // SAFETY: HPCON vivo del llamador; solo cambian las dimensiones.
    unsafe { ResizePseudoConsole(console, size) }
        .err()
        .map_or(HRESULT(0), |error| error.code())
}

unsafe extern "system" fn system_close(console: HPCON) {
    // SAFETY: HPCON propiedad del llamador, que cede la consola a este cierre.
    unsafe { ClosePseudoConsole(console) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn candidate(name: &str, dll: Option<&str>) -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("af-conpty-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        for architecture in ["x64", "arm64"] {
            fs::create_dir_all(directory.join(architecture)).expect("architecture directory");
            fs::write(directory.join(architecture).join("OpenConsole.exe"), b"MZ")
                .expect("OpenConsole");
        }
        if let Some(contents) = dll {
            fs::write(directory.join("conpty.dll"), contents).expect("conpty.dll");
        }
        directory
    }

    #[test]
    fn conpty_falls_back_to_system_without_bundle() {
        let empty = candidate("without-dll", None);
        assert_eq!(resolve_from(&empty).source, ConptySource::System);
        assert_eq!(
            resolve_from(&empty.join("missing")).source,
            ConptySource::System
        );
        let _ = fs::remove_dir_all(empty);

        let without_host =
            std::env::temp_dir().join(format!("af-conpty-{}-without-host", std::process::id()));
        let _ = fs::remove_dir_all(&without_host);
        fs::create_dir_all(&without_host).expect("bundle directory");
        fs::write(without_host.join("conpty.dll"), b"not a dll").expect("conpty.dll");
        assert_eq!(resolve_from(&without_host).source, ConptySource::System);
        let _ = fs::remove_dir_all(without_host);
    }

    #[test]
    fn conpty_falls_back_on_invalid_dll() {
        let invalid = candidate("invalid-dll", Some("this is not a PE file"));
        assert_eq!(resolve_from(&invalid).source, ConptySource::System);
        let _ = fs::remove_dir_all(invalid);
    }

    #[test]
    fn conpty_env_forces_system() {
        assert!(forced_system(Some(OsStr::new("system"))));
        assert!(forced_system(Some(OsStr::new("SYSTEM"))));
        assert!(!forced_system(Some(OsStr::new("bundled"))));
        assert!(!forced_system(None));
        let directory = candidate("forced", Some("this is not a PE file"));
        // La variable se comprueba antes de mirar la carpeta: con la ruta candidata presente, la
        // decisión sigue siendo el ConPTY del sistema.
        assert_eq!(
            resolve(Some(OsStr::new("system")), Some(&directory)).source,
            ConptySource::System
        );
        let _ = fs::remove_dir_all(directory);
    }
}
