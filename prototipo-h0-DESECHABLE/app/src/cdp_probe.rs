//! Sondeo del §11: ¿es accesible CallDevToolsProtocolMethod desde Tauri, sin puerto?

use std::sync::mpsc;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::{HSTRING, PCWSTR};

/// Evalúa una expresión en la página del panel. Solo para los tests.
#[tauri::command]
pub async fn test_cdp_eval(app: AppHandle, expression: String) -> Result<String, String> {
    if std::env::var_os("H0_TEST").is_none() {
        return Err("solo con H0_TEST".into());
    }
    let panel = app.get_webview("panel").ok_or("el panel no está abierto")?;
    let params = serde_json::json!({ "expression": expression, "awaitPromise": true, "returnByValue": true }).to_string();
    let (tx, rx) = mpsc::channel::<Result<String, String>>();

    panel
        .with_webview(move |pw| unsafe {
            let tx_err = tx.clone();
            let call = (|| -> windows::core::Result<()> {
                let core = pw.controller().CoreWebView2()?;
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                    let _ = tx.send(result.map(|_| json).map_err(|e| e.to_string()));
                    Ok(())
                }));
                core.CallDevToolsProtocolMethod(
                    PCWSTR(HSTRING::from("Runtime.evaluate").as_ptr()),
                    PCWSTR(HSTRING::from(params).as_ptr()),
                    &handler,
                )
            })();
            if let Err(e) = call {
                let _ = tx_err.send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(20)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("sin respuesta: {e}"))?
}
