#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;

use tauri::{window::WindowBuilder, LogicalPosition, LogicalSize, WebviewBuilder, WebviewUrl};

/// Carpeta de datos de cada WebView. Son distintas a propósito: dos procesos de
/// navegador, la variante cara, que da una cota superior de RAM honesta.
fn data_dir(name: &str) -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    base.join("agentforge-h0").join(name)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let window = WindowBuilder::new(app, "main")
                .title("AgentForge H0")
                .inner_size(1280.0, 800.0)
                .build()?;
            let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);

            let ui = WebviewBuilder::new("ui", WebviewUrl::App("index.html".into()))
                .data_directory(data_dir("ui"))
                .auto_resize();
            window.add_child(ui, LogicalPosition::new(0.0, 0.0), LogicalSize::new(size.width, size.height))?;

            // Rectángulo de prueba: H0-06 lo sustituye por el panel real.
            let panel = WebviewBuilder::new("panel", WebviewUrl::External("about:blank".parse()?))
                .data_directory(data_dir("panel"));
            window.add_child(panel, LogicalPosition::new(640.0, 120.0), LogicalSize::new(560.0, 400.0))?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al ejecutar h0-app");
}
