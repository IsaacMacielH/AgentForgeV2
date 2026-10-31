//! Panel de navegador: una WebView2 hermana que solo existe mientras está abierto.

use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, Rect, WebviewBuilder, WebviewUrl};

use crate::data_dir;

const LABEL: &str = "panel";

fn panel(app: &AppHandle) -> Result<tauri::Webview, String> {
    app.get_webview(LABEL).ok_or_else(|| "el panel no está abierto".to_string())
}

fn notify_url(app: &AppHandle, url: &str) {
    let _ = app.emit_to(EventTarget::webview("ui"), "panel-url", url);
}

fn test_only() -> Result<(), String> {
    if std::env::var_os("H0_TEST").is_some() {
        Ok(())
    } else {
        Err("solo con H0_TEST".into())
    }
}

// Asíncrono a propósito: crear una WebView en un comando síncrono bloquea en Windows.
#[tauri::command]
pub async fn panel_open(app: AppHandle, url: String, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    if let Some(p) = app.get_webview(LABEL) {
        let parsed = url.parse().map_err(|e: url::ParseError| e.to_string())?;
        return p.navigate(parsed).map_err(|e| e.to_string());
    }
    let window = app.get_window("main").ok_or("sin ventana")?;
    let target = WebviewUrl::External(url.parse().map_err(|e: url::ParseError| e.to_string())?);

    let (nav, load, popup) = (app.clone(), app.clone(), app.clone());
    let builder = WebviewBuilder::new(LABEL, target)
        .data_directory(data_dir("panel"))
        .on_navigation(move |u| {
            notify_url(&nav, u.as_str());
            true
        })
        .on_page_load(move |_, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                notify_url(&load, payload.url().as_str());
                let _ = load.emit_to(EventTarget::webview("ui"), "panel-loaded", payload.url().as_str());
            }
        })
        // Las ventanas nuevas se abren en el mismo panel.
        .on_new_window(move |u, _| {
            if let Some(p) = popup.get_webview(LABEL) {
                let _ = p.navigate(u);
            }
            NewWindowResponse::Deny
        });

    window
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn panel_close(app: AppHandle) -> Result<(), String> {
    panel(&app)?.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_set_bounds(app: AppHandle, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let rect = Rect { position: LogicalPosition::new(x, y).into(), size: LogicalSize::new(w, h).into() };
    panel(&app)?.set_bounds(rect).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_navigate(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = url.parse().map_err(|e: url::ParseError| e.to_string())?;
    panel(&app)?.navigate(parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_back(app: AppHandle) -> Result<(), String> {
    panel(&app)?.eval("history.back()").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_forward(app: AppHandle) -> Result<(), String> {
    panel(&app)?.eval("history.forward()").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_reload(app: AppHandle) -> Result<(), String> {
    panel(&app)?.reload().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_hide(app: AppHandle) -> Result<(), String> {
    panel(&app)?.hide().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn panel_show(app: AppHandle) -> Result<(), String> {
    panel(&app)?.show().map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Límites reales de la WebView, en píxeles lógicos. Solo para los tests.
#[tauri::command]
pub fn test_panel_bounds(app: AppHandle) -> Result<Bounds, String> {
    test_only()?;
    let p = panel(&app)?;
    let window = app.get_window("main").ok_or("sin ventana")?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let r = p.bounds().map_err(|e| e.to_string())?;
    let pos = r.position.to_logical::<f64>(scale);
    let size = r.size.to_logical::<f64>(scale);
    Ok(Bounds { x: pos.x, y: pos.y, w: size.width, h: size.height })
}

#[tauri::command]
pub fn test_set_window_size(app: AppHandle, w: f64, h: f64) -> Result<(), String> {
    test_only()?;
    let window = app.get_window("main").ok_or("sin ventana")?;
    window.set_size(LogicalSize::new(w, h)).map_err(|e| e.to_string())
}
