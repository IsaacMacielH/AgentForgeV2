//! Configuración de las mediciones y registro de sus hitos.

use std::io::Write;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(serde::Serialize)]
pub struct Config {
    escenario: Option<String>,
    url: Option<String>,
    test: bool,
    t0: Option<f64>,
    mensajes: Option<u32>,
}

#[tauri::command]
pub fn h0_config() -> Config {
    let var = |n: &str| std::env::var(n).ok().filter(|v| !v.is_empty());
    Config {
        escenario: var("H0_ESCENARIO"),
        url: var("H0_URL"),
        test: var("H0_TEST").is_some(),
        t0: var("H0_T0").and_then(|v| v.parse().ok()),
        mensajes: var("H0_MENSAJES").and_then(|v| v.parse().ok()),
    }
}

/// Añade un hito a $H0_RUN_DIR/eventos.ndjson, con la hora de reloj de pared.
#[tauri::command]
pub fn h0_event(name: String, datos: Option<serde_json::Value>) -> Result<(), String> {
    let Some(dir) = std::env::var_os("H0_RUN_DIR") else { return Ok(()) };
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64;
    let linea = serde_json::json!({ "t": ms, "evento": name, "datos": datos });
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::path::Path::new(&dir).join("eventos.ndjson"))
        .map_err(|e| e.to_string())?;
    writeln!(f, "{linea}").map_err(|e| e.to_string())
}
