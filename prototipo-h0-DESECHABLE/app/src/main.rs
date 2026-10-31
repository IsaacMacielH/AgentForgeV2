#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod cdp_probe;
mod eventos;
mod panel;
mod snap;

use std::path::PathBuf;

use tauri::window::{Effect, EffectsBuilder, WindowBuilder};
use tauri::{LogicalPosition, LogicalSize, Manager, RunEvent, WebviewBuilder, WebviewUrl};

/// Carpeta de datos de cada WebView. Son distintas a propósito: dos procesos de
/// navegador, la variante cara, que da una cota superior de RAM honesta.
pub fn data_dir(name: &str) -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    base.join("agentforge-h0").join(name)
}

/// Fondo de sistema de la ventana. Solo para los tests.
#[tauri::command]
fn test_backdrop_type(window: tauri::Window) -> Result<i32, String> {
    if std::env::var_os("H0_TEST").is_none() {
        return Err("solo con H0_TEST".into());
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    snap::backdrop_type(hwnd.0).map_err(|e| e.to_string())
}

/// Lleva el foco del sistema a la WebView de la interfaz, para que reciba teclas reales.
#[tauri::command]
fn test_focus_ui(window: tauri::Window, app: tauri::AppHandle) -> Result<(), String> {
    if std::env::var_os("H0_TEST").is_none() {
        return Err("solo con H0_TEST".into());
    }
    window.set_focus().map_err(|e| e.to_string())?;
    app.get_webview("ui").ok_or("sin interfaz")?.set_focus().map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(bridge::Bridge::default())
        .invoke_handler(tauri::generate_handler![
            bridge::core_connect,
            bridge::core_send,
            panel::panel_open,
            panel::panel_close,
            panel::panel_set_bounds,
            panel::panel_navigate,
            panel::panel_back,
            panel::panel_forward,
            panel::panel_reload,
            panel::panel_hide,
            panel::panel_show,
            panel::test_panel_bounds,
            panel::test_set_window_size,
            test_backdrop_type,
            test_focus_ui,
            cdp_probe::test_cdp_eval,
            eventos::h0_config,
            eventos::h0_event,
        ])
        .setup(|app| {
            let window = WindowBuilder::new(app, "main")
                .title("AgentForge H0")
                .inner_size(1280.0, 800.0)
                // Esta pantalla tiene 816 px lógicos útiles: arriba, para que quepa entera.
                .position(8.0, 8.0)
                .decorations(false)
                .transparent(true)
                .shadow(true)
                .effects(EffectsBuilder::new().effect(Effect::Mica).build())
                .build()?;
            let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);

            let mut ui = WebviewBuilder::new("ui", WebviewUrl::App("index.html".into()))
                .data_directory(data_dir("ui"))
                .transparent(true)
                .auto_resize();
            // Solo en pruebas, y solo en la interfaz: el panel tiene otro proceso de navegador.
            if std::env::var_os("H0_CDP").is_some() {
                ui = ui.additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9222");
            }
            window.add_child(ui, LogicalPosition::new(0.0, 0.0), LogicalSize::new(size.width, size.height))?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error al crear h0-app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<bridge::Bridge>().kill_core();
            }
        });
}
