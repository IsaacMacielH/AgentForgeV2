//! `af-app`: la ventana. No habla con procesos ni tiene lógica de negocio: todo pasa por el núcleo.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod attachments;
mod bridge;
mod browser;
mod dictation;
mod link;
mod open;

use std::sync::atomic::{AtomicBool, Ordering};

use af_core::ipc::{BridgeEvent, Command, CommandResult};
use bridge::Bridge;
use tauri::ipc::Channel;
use tauri::utils::config::WindowEffectsConfig;
use tauri::utils::{WindowEffect, config::Color};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tokio::sync::Mutex;

/// Argumentos que Tauri pone por defecto: pasar otros los sustituye.
#[cfg(feature = "e2e")]
const DEFAULT_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Argumentos de las ventanas de e2e, que son las que abren CDP: sin el antialiasing de texto por
/// subpíxeles (LCD, ClearType). Sobre fondo oscuro, el filtrado de los bordes de los glifos deja
/// columnas de color saturado cuando caen en cierta fase —las dos marcas rojas que salían tras el
/// título «Anthill» de las capturas de AH-12, medidas sin ningún elemento rojo en el DOM— y cada
/// pantalla las pinta a su manera. En escala de grises las capturas salen limpias e iguales en
/// cualquier máquina. Las ventanas de verdad no llevan este argumento: la referencia (Antigravity)
/// también rasteriza con ClearType.
#[cfg(feature = "e2e")]
const E2E_BROWSER_ARGS: &str = "--disable-lcd-text";

/// Colección de puentes con el núcleo, uno por cada ventana.
#[derive(Default)]
pub struct Bridges(std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<Bridge>>>);

impl Bridges {
    /// Devuelve el puente asociado a la etiqueta de la ventana, creándolo si todavía no existe.
    pub fn of(&self, label: &str) -> std::sync::Arc<Bridge> {
        let mut map = self.0.lock().expect("bloqueo de puentes");
        map.entry(label.to_owned())
            .or_insert_with(|| std::sync::Arc::new(Bridge::default()))
            .clone()
    }

    /// Quita el puente de una ventana cuando se destruye.
    pub fn remove(&self, label: &str) {
        if let Ok(mut map) = self.0.lock() {
            map.remove(label);
        }
    }
}

#[derive(Default)]
struct WindowState {
    /// Canal abierto con la interfaz. Sin él, nadie puede responder a la petición de cierre.
    channel: Mutex<Option<Channel<BridgeEvent>>>,
    /// La interfaz ya decidió cerrar.
    closing: AtomicBool,
    /// La conversación que pidió un enlace al abrir esta ventana.
    initial: std::sync::Mutex<Option<String>>,
}

#[tauri::command]
async fn core_connect(
    app: tauri::AppHandle,
    window: tauri::Window,
    channel: Channel<BridgeEvent>,
    bridges: State<'_, Bridges>,
    window_state: State<'_, WindowState>,
) -> Result<bridge::Connected, bridge::ConnectError> {
    if window.label() == "main" {
        *window_state.channel.lock().await = Some(channel.clone());
    }
    let bridge = bridges.of(window.label());
    bridge.connect(channel, app).await
}

/// Apaga un núcleo que habla otra versión del protocolo, para arrancar el de esta ventana.
#[tauri::command]
async fn core_replace() -> Result<(), String> {
    bridge::replace_core().await
}

/// Abre el mini chat, o lo cierra si ya está abierto.
#[tauri::command]
async fn mini_toggle(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(mini) = app.get_webview_window("mini") {
        mini.destroy().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let data_dir = bridge::webview_data_dir()?;
    let builder =
        WebviewWindowBuilder::new(&app, "mini", WebviewUrl::App("index.html?mini=1".into()))
            .title("AgentForge")
            .inner_size(420.0, 600.0)
            .min_inner_size(360.0, 400.0)
            .always_on_top(true)
            .skip_taskbar(true)
            .maximized(false)
            .data_directory(data_dir);
    #[cfg(feature = "e2e")]
    let builder = match std::env::var("AF_CDP_PORT") {
        Ok(port) if !port.is_empty() => builder.additional_browser_args(&format!(
            "{DEFAULT_BROWSER_ARGS} {E2E_BROWSER_ARGS} --remote-debugging-port={port}"
        )),
        _ => builder,
    };
    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

/// Registra o quita el atajo global del mini chat. `keys` es algo como "Ctrl+Alt+Space".
#[tauri::command]
fn mini_set_shortcut(
    app: tauri::AppHandle,
    window: tauri::Window,
    keys: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("solo la ventana principal puede configurar el atajo".to_owned());
    }
    let _ = app.global_shortcut().unregister_all();
    if let Some(keys) = keys {
        app.global_shortcut()
            .on_shortcut(keys.as_str(), |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = mini_toggle(app).await;
                    });
                }
            })
            .map_err(|_| "Ese atajo ya lo usa otra aplicación.".to_owned())?;
    }
    Ok(())
}

#[tauri::command]
async fn core_send(
    window: tauri::Window,
    command: Command,
    bridges: State<'_, Bridges>,
) -> Result<CommandResult, String> {
    let bridge = bridges.of(window.label());
    Ok(bridge.send(command).await)
}

/// La conversación que pidió un enlace al abrir esta ventana, una sola vez.
#[tauri::command]
fn initial_link(state: State<'_, WindowState>) -> Option<String> {
    state.initial.lock().ok()?.take()
}

/// Pone la ventana delante. Recibe `Window`: con el navegador abierto ya no es una `WebviewWindow`.
#[tauri::command]
fn window_focus(window: tauri::Window) -> Result<(), String> {
    window.unminimize().map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_close(window: tauri::Window, state: State<'_, WindowState>) -> Result<(), String> {
    state.closing.store(true, Ordering::SeqCst);
    window.close().map_err(|e| e.to_string())
}

/// El selector de carpetas del sistema. Con la feature `e2e`, `AF_E2E_FOLDER` y `AF_E2E_ROOT` lo
/// sustituyen, porque Playwright no puede pulsar un diálogo nativo.
#[tauri::command]
async fn pick_folder(window: tauri::Window, added: bool) -> Option<String> {
    #[cfg(feature = "e2e")]
    if let Ok(folder) = std::env::var(if added {
        "AF_E2E_ROOT"
    } else {
        "AF_E2E_FOLDER"
    }) {
        return Some(folder);
    }
    let picked = rfd::AsyncFileDialog::new()
        .set_title(if added {
            "Añadir una carpeta a esta conversación"
        } else {
            "Abrir una carpeta"
        })
        .set_parent(&window)
        .pick_folder()
        .await?;
    Some(picked.path().to_string_lossy().into_owned())
}

/// Lo más que se exporta de una vez.
const MAX_EXPORT_BYTES: usize = 20 * 1024 * 1024;

/// Pregunta dónde guardar y escribe el texto. Devuelve la ruta, o `None` si se canceló. Con la feature
/// `e2e`, `AF_E2E_EXPORT` sustituye al diálogo.
#[tauri::command]
async fn save_text_file(
    window: tauri::Window,
    name: String,
    text: String,
) -> Result<Option<String>, String> {
    if text.len() > MAX_EXPORT_BYTES {
        return Err("la conversación es demasiado grande para exportarla".to_owned());
    }
    #[cfg(feature = "e2e")]
    let chosen = std::env::var("AF_E2E_EXPORT")
        .ok()
        .map(std::path::PathBuf::from);
    #[cfg(not(feature = "e2e"))]
    let chosen: Option<std::path::PathBuf> = None;
    let path = match chosen {
        Some(path) => path,
        None => {
            let Some(picked) = rfd::AsyncFileDialog::new()
                .set_title("Guardar la conversación")
                .set_file_name(&name)
                .add_filter("Markdown", &["md"])
                .set_parent(&window)
                .save_file()
                .await
            else {
                return Ok(None);
            };
            picked.path().to_path_buf()
        }
    };
    let shown = path.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&path, text))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(shown))
}

/// Pasa la petición de cierre a la interfaz, que decide (Q9). Sin interfaz conectada, cierra.
fn on_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    if window.label() != "main" {
        return;
    }
    let state = window.state::<WindowState>();
    if state.closing.load(Ordering::SeqCst) {
        return;
    }
    let Ok(channel) = state.channel.try_lock() else {
        return;
    };
    if channel
        .as_ref()
        .is_some_and(|channel| channel.send(BridgeEvent::CloseRequested).is_ok())
    {
        api.prevent_close();
    }
}

fn open_window(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("AgentForge")
        .inner_size(1100.0, 720.0)
        .min_inner_size(640.0, 420.0)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .effects(WindowEffectsConfig {
            effects: vec![WindowEffect::Mica],
            ..Default::default()
        })
        .data_directory(bridge::webview_data_dir()?);
    #[cfg(feature = "e2e")]
    let builder = match std::env::var("AF_CDP_PORT") {
        Ok(port) if !port.is_empty() => builder.additional_browser_args(&format!(
            "{DEFAULT_BROWSER_ARGS} {E2E_BROWSER_ARGS} --remote-debugging-port={port}"
        )),
        _ => builder,
    };
    builder.build()?;
    Ok(())
}

fn main() {
    // Un enlace: si ya hay una ventana, ella lo atiende y este proceso no hace falta.
    let requested = std::env::args().nth(1).as_deref().and_then(link::parse);
    if let Some(conversation) = &requested
        && bridge::reveal(conversation)
    {
        return;
    }
    // Cerrar la ventana termina este proceso, no el núcleo.
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Bridges::default())
        .manage(browser::Browser::default())
        .manage(WindowState {
            initial: std::sync::Mutex::new(requested),
            ..WindowState::default()
        })
        .manage(dictation::Handle::new(
            bridge::data_dir().unwrap_or_default(),
        ))
        .invoke_handler(tauri::generate_handler![
            core_connect,
            core_replace,
            core_send,
            window_close,
            window_focus,
            initial_link,
            pick_folder,
            save_text_file,
            attachments::pick_files,
            attachments::attachment_inspect,
            attachments::attachment_image,
            attachments::attachment_paste,
            browser::browser_open,
            browser::browser_place,
            browser::browser_navigate,
            browser::browser_history,
            browser::browser_close,
            browser::browser_memory,
            browser::browser_zoom,
            browser::browser_hard_reload,
            browser::browser_clear,
            browser::browser_emulate,
            browser::browser_color_scheme,
            browser::browser_annotate_start,
            browser::browser_annotate_poll,
            browser::browser_annotate_stop,
            open::list_editors,
            open::open_in_explorer,
            open::open_in_editor,
            mini_toggle,
            mini_set_shortcut,
            dictation::dictation_status,
            dictation::dictation_start,
            dictation::dictation_stop,
            dictation::dictation_cancel
        ])
        .setup(|app| open_window(app))
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                on_close_requested(window, api);
            }
            WindowEvent::Destroyed if window.label() == "mini" => {
                window.state::<Bridges>().remove("mini");
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error al arrancar la ventana");
}
