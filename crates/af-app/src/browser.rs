//! El navegador: cada pestaña es una WebView2 hija de la ventana, con su propio perfil, colocada sobre el
//! rectángulo de su panel. Solo existe mientras el panel está abierto, y solo se ve la activa.
//!
//! Lo que hacen los agentes pasa por `CallDevToolsProtocolMethod`, sin puerto abierto. La página no puede
//! invocar ningún comando: la capacidad de la interfaz se limita a su WebView.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use af_core::ipc::{BrowserAction, BrowserReply, BrowserTarget};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use serde_json::{Value, json};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, Rect, Url,
    WebviewBuilder, WebviewUrl,
};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_2, ICoreWebView2_3, ICoreWebView2Environment8,
};
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, TrySuspendCompletedHandler};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::ProcessStatus::{
    GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::core::{HSTRING, Interface, PCWSTR};

const CDP_TIMEOUT: Duration = Duration::from_secs(20);
const LOAD_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_TAB_ID: usize = 64;

/// Las pestañas abiertas y cuál se ve.
#[derive(Default)]
pub struct Browser {
    tabs: Mutex<Vec<String>>,
    active: Mutex<Option<String>>,
    /// Por pestaña, el `executionContextId` del mundo aislado donde corre la capa de anotar.
    annotating: Mutex<HashMap<String, i64>>,
}

/// Un rectángulo del panel, en píxeles lógicos.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Lo que la interfaz sabe de una pestaña.
#[derive(Debug, Clone, Serialize)]
struct TabState {
    tab: String,
    url: String,
    title: Option<String>,
    loading: bool,
}

fn label(tab: &str) -> String {
    format!("tab-{tab}")
}

fn check_tab(tab: &str) -> Result<(), String> {
    let valid = !tab.is_empty()
        && tab.len() <= MAX_TAB_ID
        && tab.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if valid {
        Ok(())
    } else {
        Err("pestaña no válida".to_owned())
    }
}

/// Solo `http`, `https` y `about:blank`: nada de archivos, `javascript:` ni `data:`.
pub fn parse_url(raw: &str) -> Result<Url, String> {
    let url: Url = raw.trim().parse().map_err(|_| {
        format!("{raw} no es una dirección: escribe una como localhost:3000 o ejemplo.com")
    })?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        "about" if url.as_str() == "about:blank" => Ok(url),
        other => Err(format!(
            "el navegador no abre direcciones {other}: solo páginas web, http o https"
        )),
    }
}

fn data_dir() -> Result<PathBuf, String> {
    Ok(crate::bridge::data_dir()?.join("navegador"))
}

fn webview(app: &AppHandle, tab: &str) -> Result<tauri::Webview, String> {
    app.get_webview(&label(tab)).ok_or_else(|| {
        "esa pestaña ya no está abierta: ábrela otra vez con el botón Navegador".to_owned()
    })
}

/// La pestaña que se ve, para los agentes.
pub fn active_tab(app: &AppHandle) -> Option<String> {
    let browser = app.state::<Browser>();
    let active = browser.active.lock().ok()?.clone()?;
    app.get_webview(&label(&active)).map(|_| active)
}

fn notify(app: &AppHandle, state: &TabState) {
    let _ = app.emit_to(EventTarget::webview("main"), "browser-tab", state);
}

fn rect(bounds: Bounds) -> Rect {
    Rect {
        position: LogicalPosition::new(bounds.x, bounds.y).into(),
        size: LogicalSize::new(bounds.w.max(1.0), bounds.h.max(1.0)).into(),
    }
}

/// Una llamada de DevTools, con su resultado en JSON.
pub async fn cdp(webview: &tauri::Webview, method: &str, params: Value) -> Result<Value, String> {
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    let method = method.to_owned();
    let params = params.to_string();
    webview
        .with_webview(move |platform| {
            let failed = tx.clone();
            // SAFETY: la WebView2 vive mientras dura el cierre; las cadenas viven hasta la llamada.
            let call = unsafe {
                (|| -> windows::core::Result<()> {
                    let core = platform.controller().CoreWebView2()?;
                    let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                        move |result, json| {
                            let _ = tx.send(result.map(|()| json).map_err(|e| e.to_string()));
                            Ok(())
                        },
                    ));
                    core.CallDevToolsProtocolMethod(
                        PCWSTR(HSTRING::from(method.as_str()).as_ptr()),
                        PCWSTR(HSTRING::from(params.as_str()).as_ptr()),
                        &handler,
                    )
                })()
            };
            if let Err(error) = call {
                let _ = failed.send(Err(error.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    let text = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(CDP_TIMEOUT))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "el navegador no respondió: vuelve a intentarlo y, si se repite, cierra el panel y ábrelo otra vez".to_owned())??;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Evalúa una expresión en la página y devuelve su valor.
pub async fn evaluate(webview: &tauri::Webview, expression: &str) -> Result<Value, String> {
    let answer = cdp(
        webview,
        "Runtime.evaluate",
        json!({"expression": expression, "awaitPromise": true, "returnByValue": true}),
    )
    .await?;
    if let Some(error) = answer.get("exceptionDetails") {
        let text = error
            .pointer("/exception/description")
            .or_else(|| error.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("error en la página");
        return Err(text.to_owned());
    }
    Ok(answer
        .pointer("/result/value")
        .cloned()
        .unwrap_or(Value::Null))
}

async fn title_of(webview: &tauri::Webview) -> Option<String> {
    evaluate(webview, "document.title")
        .await
        .ok()?
        .as_str()
        .filter(|title| !title.is_empty())
        .map(str::to_owned)
}

/// Abre una pestaña sobre ese rectángulo, o navega si ya existe. Asíncrono: crear una WebView en un comando
/// síncrono bloquea en Windows (H0).
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    window: tauri::Window,
    tab: String,
    url: String,
    bounds: Bounds,
) -> Result<(), String> {
    check_tab(&tab)?;
    let target = parse_url(&url)?;
    if let Ok(existing) = webview(&app, &tab) {
        return existing.navigate(target).map_err(|e| e.to_string());
    }
    let (navigating, loaded, popup, titled) = (app.clone(), app.clone(), app.clone(), app.clone());
    let (nav_tab, load_tab, popup_tab, title_tab) =
        (tab.clone(), tab.clone(), tab.clone(), tab.clone());
    let builder = WebviewBuilder::new(label(&tab), WebviewUrl::External(target))
        .data_directory(data_dir()?)
        .on_navigation(move |url| {
            // Lo que no sea una web normal no se abre, ni siquiera desde un enlace de la página.
            let allowed = parse_url(url.as_str()).is_ok();
            if allowed {
                notify(
                    &navigating,
                    &TabState {
                        tab: nav_tab.clone(),
                        url: url.to_string(),
                        title: None,
                        loading: true,
                    },
                );
            }
            allowed
        })
        .on_page_load(move |webview, payload| {
            if !matches!(payload.event(), PageLoadEvent::Finished) {
                return;
            }
            let (app, tab, url) = (loaded.clone(), load_tab.clone(), payload.url().to_string());
            tauri::async_runtime::spawn(async move {
                let title = title_of(&webview).await;
                notify(
                    &app,
                    &TabState {
                        tab,
                        url,
                        title,
                        loading: false,
                    },
                );
            });
        })
        // Un título que la página cambia después de cargar también llega a la interfaz.
        .on_document_title_changed(move |webview, title| {
            let (app, tab) = (titled.clone(), title_tab.clone());
            let url = webview.url().map(|url| url.to_string()).unwrap_or_default();
            tauri::async_runtime::spawn(async move {
                let ready = evaluate(&webview, "document.readyState").await;
                let loading = ready.ok().as_ref().and_then(Value::as_str) != Some("complete");
                notify(
                    &app,
                    &TabState {
                        tab,
                        url,
                        title: Some(title).filter(|title| !title.is_empty()),
                        loading,
                    },
                );
            });
        })
        // Las ventanas nuevas se abren en la misma pestaña.
        .on_new_window(move |url, _| {
            if parse_url(url.as_str()).is_ok()
                && let Ok(current) = webview(&popup, &popup_tab)
            {
                let _ = current.navigate(url);
            }
            NewWindowResponse::Deny
        });
    let place_at = rect(bounds);
    window
        .add_child(builder, place_at.position, place_at.size)
        .map_err(|e| e.to_string())?;
    let browser = app.state::<Browser>();
    if let Ok(mut tabs) = browser.tabs.lock() {
        tabs.push(tab.clone());
    }
    place(&app, &tab, rect(bounds), true)
}

/// Suspende una pestaña oculta, o la reanuda: una pestaña que no se ve no gasta CPU y suelta memoria (Q21).
fn suspend(webview: &tauri::Webview, asleep: bool) {
    let _ = webview.with_webview(move |platform| {
        // SAFETY: la WebView2 vive mientras dura el cierre, y el manejador es de `webview2-com`.
        unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                return;
            };
            let Ok(core) = core.cast::<ICoreWebView2_3>() else {
                return;
            };
            if asleep {
                let handler = TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(())));
                let _ = core.TrySuspend(&handler);
            } else {
                let _ = core.Resume();
            }
        }
    });
}

fn place(app: &AppHandle, tab: &str, bounds: Rect, visible: bool) -> Result<(), String> {
    let current = webview(app, tab)?;
    let browser = app.state::<Browser>();
    if visible {
        let others: Vec<String> = browser
            .tabs
            .lock()
            .map(|tabs| tabs.iter().filter(|other| *other != tab).cloned().collect())
            .unwrap_or_default();
        // Las demás pestañas pasan a segundo plano: se ocultan y se suspenden.
        for other in others {
            if let Some(hidden) = app.get_webview(&label(&other)) {
                let _ = hidden.hide();
                suspend(&hidden, true);
            }
        }
        suspend(&current, false);
        current.set_bounds(bounds).map_err(|e| e.to_string())?;
        current.show().map_err(|e| e.to_string())?;
        if let Ok(mut active) = browser.active.lock() {
            *active = Some(tab.to_owned());
        }
    } else {
        current.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Coloca una pestaña sobre su rectángulo y la muestra, u oculta la que se ve.
#[tauri::command]
pub fn browser_place(
    app: AppHandle,
    tab: String,
    bounds: Bounds,
    visible: bool,
) -> Result<(), String> {
    check_tab(&tab)?;
    place(&app, &tab, rect(bounds), visible)
}

#[tauri::command]
pub fn browser_navigate(app: AppHandle, tab: String, url: String) -> Result<(), String> {
    check_tab(&tab)?;
    let target = parse_url(&url)?;
    webview(&app, &tab)?
        .navigate(target)
        .map_err(|e| e.to_string())
}

/// Atrás con -1, adelante con 1, recargar con 0.
#[tauri::command]
pub fn browser_history(app: AppHandle, tab: String, step: i32) -> Result<(), String> {
    check_tab(&tab)?;
    let current = webview(&app, &tab)?;
    match step {
        0 => current.reload().map_err(|e| e.to_string()),
        -1 => current.eval("history.back()").map_err(|e| e.to_string()),
        1 => current.eval("history.forward()").map_err(|e| e.to_string()),
        _ => Err("paso no válido".to_owned()),
    }
}

/// Acota el zoom entre 0.5 y 2.0. Lo que no es un número vuelve a 1.0.
fn clamp_zoom(factor: f64) -> f64 {
    if factor.is_nan() {
        1.0
    } else {
        factor.clamp(0.5, 2.0)
    }
}

/// El zoom de una pestaña: 1.0 es el 100 %. Se acota entre 0.5 y 2.0.
#[tauri::command]
pub fn browser_zoom(app: AppHandle, tab: String, factor: f64) -> Result<(), String> {
    check_tab(&tab)?;
    webview(&app, &tab)?
        .set_zoom(clamp_zoom(factor))
        .map_err(|e| e.to_string())
}

/// Recarga sin usar la caché.
#[tauri::command]
pub async fn browser_hard_reload(app: AppHandle, tab: String) -> Result<(), String> {
    check_tab(&tab)?;
    let current = webview(&app, &tab)?;
    cdp(&current, "Page.reload", json!({"ignoreCache": true})).await?;
    Ok(())
}

/// Borra las cookies o la caché del navegador de AgentForge. `what` es "cookies" o "cache".
#[tauri::command]
pub async fn browser_clear(app: AppHandle, tab: String, what: String) -> Result<(), String> {
    check_tab(&tab)?;
    let method = match what.as_str() {
        "cookies" => "Network.clearBrowserCookies",
        "cache" => "Network.clearBrowserCache",
        _ => return Err("solo se pueden borrar las cookies o la caché".to_owned()),
    };
    let current = webview(&app, &tab)?;
    cdp(&current, method, json!({})).await?;
    Ok(())
}

/// Un ancho o un alto de la emulación: entre 200 y 4000 píxeles.
fn check_size(pixels: u32) -> Result<u32, String> {
    if (200..=4000).contains(&pixels) {
        Ok(pixels)
    } else {
        Err(format!(
            "{pixels} px no vale: el ancho y el alto van de 200 a 4000"
        ))
    }
}

/// Los parámetros de `Emulation.setEmulatedMedia` para ese tema: "light", "dark" o `None` para el del sistema.
fn scheme_media(scheme: Option<&str>) -> Result<Value, String> {
    let value = match scheme {
        None => "",
        Some("light") => "light",
        Some("dark") => "dark",
        Some(_) => return Err("el tema solo puede ser claro, oscuro o el del sistema".to_owned()),
    };
    Ok(json!({"features": [{"name": "prefers-color-scheme", "value": value}]}))
}

/// El tamaño con el que se dibuja la página. `None` vuelve al del panel.
#[tauri::command]
pub async fn browser_emulate(
    app: AppHandle,
    tab: String,
    width: Option<u32>,
    height: Option<u32>,
    mobile: bool,
) -> Result<(), String> {
    check_tab(&tab)?;
    let current = webview(&app, &tab)?;
    if let (Some(width), Some(height)) = (width, height) {
        let (w, h) = (check_size(width)?, check_size(height)?);
        cdp(
            &current,
            "Emulation.setDeviceMetricsOverride",
            json!({"width": w, "height": h, "deviceScaleFactor": 0, "mobile": mobile}),
        )
        .await?;
    } else {
        cdp(&current, "Emulation.clearDeviceMetricsOverride", json!({})).await?;
    }
    Ok(())
}

/// Fuerza el tema que ve la página. `scheme` es "light", "dark" o `None` para el del sistema.
#[tauri::command]
pub async fn browser_color_scheme(
    app: AppHandle,
    tab: String,
    scheme: Option<String>,
) -> Result<(), String> {
    check_tab(&tab)?;
    let params = scheme_media(scheme.as_deref())?;
    let current = webview(&app, &tab)?;
    cdp(&current, "Emulation.setEmulatedMedia", params).await?;
    Ok(())
}

#[tauri::command]
pub fn browser_close(app: AppHandle, tab: String) -> Result<(), String> {
    check_tab(&tab)?;
    let browser = app.state::<Browser>();
    if let Ok(mut tabs) = browser.tabs.lock() {
        tabs.retain(|other| *other != tab);
    }
    if let Ok(mut active) = browser.active.lock()
        && active.as_deref() == Some(tab.as_str())
    {
        *active = None;
    }
    if let Some(current) = app.get_webview(&label(&tab)) {
        current.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// La memoria privada de un proceso, en bytes. Sin acceso, 0.
fn private_bytes(pid: u32) -> u64 {
    // SAFETY: el handle se abre y se cierra aquí; la estructura es del tamaño que se declara.
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return 0;
        };
        let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
        let size = u32::try_from(std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>()).unwrap_or(0);
        let read = GetProcessMemoryInfo(
            process,
            std::ptr::from_mut(&mut counters).cast::<PROCESS_MEMORY_COUNTERS>(),
            size,
        );
        let _ = CloseHandle(process);
        if read.is_ok() {
            counters.PrivateUsage as u64
        } else {
            0
        }
    }
}

/// La memoria privada de todos los procesos del navegador, en MB. Sin pestañas, nada.
#[tauri::command]
pub async fn browser_memory(app: AppHandle) -> Result<Option<u64>, String> {
    let first = app
        .state::<Browser>()
        .tabs
        .lock()
        .ok()
        .and_then(|tabs| tabs.first().cloned());
    let Some(tab) = first else {
        return Ok(None);
    };
    let (tx, rx) = mpsc::channel::<Result<Vec<u32>, String>>();
    webview(&app, &tab)?
        .with_webview(move |platform| {
            // SAFETY: la WebView2 vive mientras dura el cierre.
            let pids = unsafe {
                (|| -> windows::core::Result<Vec<u32>> {
                    let core = platform.controller().CoreWebView2()?;
                    let environment = core
                        .cast::<ICoreWebView2_2>()?
                        .Environment()?
                        .cast::<ICoreWebView2Environment8>()?;
                    let list = environment.GetProcessInfos()?;
                    let mut count = 0;
                    list.Count(&mut count)?;
                    let mut pids = Vec::new();
                    for index in 0..count {
                        let mut pid = 0;
                        list.GetValueAtIndex(index)?.ProcessId(&mut pid)?;
                        pids.push(u32::try_from(pid).unwrap_or(0));
                    }
                    Ok(pids)
                })()
            };
            let _ = tx.send(pids.map_err(|e| e.to_string()));
        })
        .map_err(|e| e.to_string())?;
    let pids = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(CDP_TIMEOUT))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "el navegador no respondió: vuelve a intentarlo y, si se repite, cierra el panel y ábrelo otra vez".to_owned())??;
    Ok(Some(
        pids.into_iter().map(private_bytes).sum::<u64>() / 1_048_576,
    ))
}

// --- Anotar una página ---

/// Lo más que puede ocupar el resultado de la capa de anotar.
const MAX_ANNOTATION_BYTES: usize = 20_000;
const MAX_ANNOTATION_TEXT: usize = 200;
const MAX_ANNOTATION_SELECTOR: usize = 500;
/// Los estilos calculados que se devuelven de un elemento.
const ANNOTATION_STYLES: [&str; 6] = [
    "color",
    "background-color",
    "font-family",
    "font-size",
    "font-weight",
    "border-radius",
];

/// Lo que el usuario señaló en una página.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Anotacion {
    /// "element" o "region".
    pub kind: String,
    /// Un selector CSS del elemento. Vacío en una región.
    pub selector: String,
    /// Su etiqueta en minúsculas. Vacía en una región.
    pub tag: String,
    /// Su texto visible, hasta 200 caracteres. Vacío en una región.
    pub text: String,
    /// Posición horizontal en píxeles CSS, respecto a la ventana de la página.
    pub x: i32,
    /// Posición vertical en píxeles CSS, respecto a la ventana de la página.
    pub y: i32,
    /// Ancho en píxeles CSS.
    pub width: i32,
    /// Alto en píxeles CSS.
    pub height: i32,
    /// Estilos calculados: color, background-color, font-family, font-size, font-weight, border-radius. Vacío en una región.
    pub styles: BTreeMap<String, String>,
    /// La dirección de la página.
    pub url: String,
    /// El título de la página.
    pub title: String,
    /// La ruta de la captura guardada, con la marca dibujada.
    pub screenshot: String,
}

/// El resultado tal como lo deja la capa en `__afResult`.
#[derive(serde::Deserialize)]
struct RawAnnotation {
    status: String,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    selector: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    x: i32,
    #[serde(default)]
    y: i32,
    #[serde(default)]
    width: i32,
    #[serde(default)]
    height: i32,
    #[serde(default)]
    styles: BTreeMap<String, String>,
}

fn cut(text: &str, chars: usize) -> String {
    text.chars().take(chars).collect()
}

/// Valida y recorta lo que devolvió la capa: viene de la página, así que es dato y puede ser cualquier cosa.
/// `url`, `title` y `screenshot` quedan vacíos: no salen del script.
fn parse_annotation(json: &str) -> Result<Anotacion, String> {
    if json.len() > MAX_ANNOTATION_BYTES {
        return Err("la anotación es demasiado grande".to_owned());
    }
    let raw: RawAnnotation =
        serde_json::from_str(json).map_err(|_| "la anotación no se pudo leer".to_owned())?;
    if raw.status != "done" {
        return Err("la anotación no está terminada".to_owned());
    }
    let element = match raw.kind.as_str() {
        "element" => true,
        "region" => false,
        _ => return Err("la anotación no es de un elemento ni de una región".to_owned()),
    };
    let styles = if element {
        raw.styles
            .into_iter()
            .filter(|(key, _)| ANNOTATION_STYLES.contains(&key.as_str()))
            .collect()
    } else {
        BTreeMap::new()
    };
    let (selector, tag, text) = if element {
        (
            cut(&raw.selector, MAX_ANNOTATION_SELECTOR),
            cut(&raw.tag, MAX_ANNOTATION_SELECTOR),
            cut(&raw.text, MAX_ANNOTATION_TEXT),
        )
    } else {
        (String::new(), String::new(), String::new())
    };
    Ok(Anotacion {
        kind: raw.kind,
        selector,
        tag,
        text,
        x: raw.x,
        y: raw.y,
        width: raw.width,
        height: raw.height,
        styles,
        url: String::new(),
        title: String::new(),
        screenshot: String::new(),
    })
}

/// La capa de anotar. Corre en un mundo aislado: la página no ve sus variables ni puede llamar a AgentForge.
const OVERLAY_SCRIPT: &str = include_str!("annotate.js");
const ANNOTATION_WORLD: &str = "agentforge-anotar";
/// Lo que responde `browser_annotate_poll` cuando el usuario pulsó Escape o la página cambió.
const CANCELLED: &str = "cancelado";

fn annotation_context(app: &AppHandle, tab: &str) -> Option<i64> {
    let browser = app.state::<Browser>();
    let annotating = browser.annotating.lock().ok()?;
    annotating.get(tab).copied()
}

fn forget_annotation(app: &AppHandle, tab: &str) -> Option<i64> {
    let browser = app.state::<Browser>();
    let mut annotating = browser.annotating.lock().ok()?;
    annotating.remove(tab)
}

/// Evalúa una expresión en el mundo aislado de la capa. Falla si ese contexto ya no existe.
async fn evaluate_in(
    webview: &tauri::Webview,
    context: i64,
    expression: &str,
) -> Result<Value, String> {
    let answer = cdp(
        webview,
        "Runtime.evaluate",
        json!({"expression": expression, "contextId": context, "returnByValue": true}),
    )
    .await?;
    if answer.get("exceptionDetails").is_some() || answer.get("result").is_none() {
        return Err("la capa de anotar no respondió".to_owned());
    }
    Ok(answer
        .pointer("/result/value")
        .cloned()
        .unwrap_or(Value::Null))
}

/// Quita la capa, si la hay, y olvida su contexto. Los errores no importan: la página puede haber navegado.
async fn stop_annotating(app: &AppHandle, webview: &tauri::Webview, tab: &str) {
    if let Some(context) = forget_annotation(app, tab) {
        let _ = evaluate_in(
            webview,
            context,
            "globalThis.__afStop && globalThis.__afStop()",
        )
        .await;
    }
}

/// Pone la capa de anotar en la pestaña. `tool` es "element" o "region".
#[tauri::command]
pub async fn browser_annotate_start(
    app: AppHandle,
    tab: String,
    tool: String,
) -> Result<(), String> {
    check_tab(&tab)?;
    if tool != "element" && tool != "region" {
        return Err("solo se puede señalar un elemento o una región".to_owned());
    }
    let current = webview(&app, &tab)?;
    // Una capa anterior en la misma pestaña se quita antes de poner otra.
    stop_annotating(&app, &current, &tab).await;
    let tree = cdp(&current, "Page.getFrameTree", json!({})).await?;
    let frame = tree
        .pointer("/frameTree/frame/id")
        .and_then(Value::as_str)
        .ok_or_else(|| "la página aún no está lista: espera a que cargue".to_owned())?
        .to_owned();
    let world = cdp(
        &current,
        "Page.createIsolatedWorld",
        json!({"frameId": frame, "worldName": ANNOTATION_WORLD}),
    )
    .await?;
    let context = world
        .get("executionContextId")
        .and_then(Value::as_i64)
        .ok_or_else(|| "no se pudo preparar la capa de anotar".to_owned())?;
    evaluate_in(&current, context, OVERLAY_SCRIPT).await?;
    // La herramienta va serializada como JSON: nunca se concatena como código.
    let tool = serde_json::to_string(&tool).map_err(|e| e.to_string())?;
    evaluate_in(&current, context, &format!("globalThis.__afStart({tool})")).await?;
    let browser = app.state::<Browser>();
    if let Ok(mut annotating) = browser.annotating.lock() {
        annotating.insert(tab, context);
    }
    Ok(())
}

/// Completa una anotación terminada: su captura, con la marca aún dibujada, y la dirección y el título de la
/// pestaña.
async fn complete_annotation(webview: &tauri::Webview, json: &str) -> Result<Anotacion, String> {
    let mut annotation = parse_annotation(json)?;
    let answer = cdp(
        webview,
        "Page.captureScreenshot",
        json!({"format": "jpeg", "quality": 70}),
    )
    .await?;
    let data = answer
        .get("data")
        .and_then(Value::as_str)
        .ok_or_else(|| "sin captura".to_owned())?;
    let datos = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let dir = crate::bridge::data_dir()?.join(af_core::paths::PASTED_DIR_NAME);
    let path = tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir)?;
        crate::attachments::save_new(
            &dir,
            &crate::attachments::pasted_stem("anotacion"),
            "jpg",
            &datos,
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|error| format!("No se pudo guardar la captura de la anotación: {error}"))?;
    annotation.screenshot = path.to_string_lossy().into_owned();
    annotation.url = webview.url().map(|url| url.to_string()).unwrap_or_default();
    annotation.title = title_of(webview).await.unwrap_or_default();
    Ok(annotation)
}

/// `Ok(None)`: el usuario aún no ha señalado nada. `Ok(Some(_))`: ya señaló. `Err("cancelado")`: pulsó Escape o la página cambió.
#[tauri::command]
pub async fn browser_annotate_poll(
    app: AppHandle,
    tab: String,
) -> Result<Option<Anotacion>, String> {
    check_tab(&tab)?;
    let Some(context) = annotation_context(&app, &tab) else {
        return Err(CANCELLED.to_owned());
    };
    let Ok(current) = webview(&app, &tab) else {
        forget_annotation(&app, &tab);
        return Err(CANCELLED.to_owned());
    };
    let Ok(value) = evaluate_in(
        &current,
        context,
        "JSON.stringify(globalThis.__afResult ?? null)",
    )
    .await
    else {
        // La página navegó y el mundo aislado ya no existe.
        forget_annotation(&app, &tab);
        return Err(CANCELLED.to_owned());
    };
    let json = value.as_str().unwrap_or("null");
    if json == "null" {
        return Ok(None);
    }
    let cancelled = json.len() <= MAX_ANNOTATION_BYTES
        && serde_json::from_str::<Value>(json)
            .is_ok_and(|result| result.get("status").and_then(Value::as_str) == Some("cancelled"));
    if cancelled {
        stop_annotating(&app, &current, &tab).await;
        return Err(CANCELLED.to_owned());
    }
    // La capa se quita después de la captura, para que salga la marca.
    let annotation = complete_annotation(&current, json).await;
    stop_annotating(&app, &current, &tab).await;
    annotation.map(Some)
}

/// Quita la capa.
#[tauri::command]
pub async fn browser_annotate_stop(app: AppHandle, tab: String) -> Result<(), String> {
    check_tab(&tab)?;
    match webview(&app, &tab) {
        Ok(current) => stop_annotating(&app, &current, &tab).await,
        Err(_) => {
            forget_annotation(&app, &tab);
        }
    }
    Ok(())
}

// --- Lo que hacen los agentes ---

/// Espera a que la página termine de cargar.
async fn wait_loaded(webview: &tauri::Webview, before: Option<&str>) -> Result<(), String> {
    let end = Instant::now() + LOAD_TIMEOUT;
    loop {
        let state = evaluate(webview, "[document.readyState, location.href]")
            .await
            .unwrap_or(Value::Null);
        let ready = state.get(0).and_then(Value::as_str) == Some("complete");
        let moved = before.is_none_or(|old| state.get(1).and_then(Value::as_str) != Some(old));
        if ready && moved {
            return Ok(());
        }
        if Instant::now() > end {
            return Err("la página no terminó de cargar en 30 s: comprueba la dirección y la conexión, y vuelve a intentarlo".to_owned());
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

/// La dirección de la pestaña que se ve.
pub fn current_url(app: &AppHandle) -> Option<Url> {
    webview(app, &active_tab(app)?).ok()?.url().ok()
}

/// Navega la pestaña que se ve y espera a que cargue.
pub async fn navigate(app: &AppHandle, url: &str) -> Result<Value, String> {
    let tab = active_tab(app).ok_or_else(|| "No hay ninguna pestaña abierta.".to_owned())?;
    let current = webview(app, &tab)?;
    let target = parse_url(url)?;
    let before = current.url().ok().map(|url| url.to_string());
    current.navigate(target).map_err(|e| e.to_string())?;
    // Una dirección igual a la actual también recarga: entonces no cambia, y basta con que cargue.
    let same = before.as_deref() == Some(url);
    wait_loaded(&current, if same { None } else { before.as_deref() }).await?;
    let title = title_of(&current).await;
    let url = current.url().map(|url| url.to_string()).unwrap_or_default();
    notify(
        app,
        &TabState {
            tab,
            url: url.clone(),
            title: title.clone(),
            loading: false,
        },
    );
    Ok(json!({"url": url, "title": title}))
}

/// Marca los elementos que se pueden pulsar o rellenar con un número, y devuelve el texto de la página.
const READ_SCRIPT: &str = r#"(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const nodes = [...document.querySelectorAll('a[href], button, input, textarea, select, [role=button], [onclick], [contenteditable=true]')].filter(visible).slice(0, 150);
  const elementos = nodes.map((e, i) => {
    e.setAttribute('data-agentforge-n', String(i + 1));
    const nombre = (e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('placeholder') || e.getAttribute('name') || e.getAttribute('href') || '').trim().slice(0, 80);
    return { n: i + 1, tipo: (e.getAttribute('type') || e.tagName).toLowerCase(), nombre };
  });
  const texto = (document.body ? document.body.innerText : '').slice(0, 20000);
  return { url: location.href, title: document.title, texto, elementos };
})()"#;

pub async fn read(app: &AppHandle) -> Result<Value, String> {
    let tab = active_tab(app).ok_or_else(|| "No hay ninguna pestaña abierta.".to_owned())?;
    evaluate(&webview(app, &tab)?, READ_SCRIPT).await
}

/// El script que busca el elemento: por número de `browser_read`, selector CSS o texto visible.
fn find_script(target: &Value) -> String {
    format!(
        r#"(() => {{
  const t = {target};
  let e = null;
  if (t.element) e = document.querySelector('[data-agentforge-n="' + t.element + '"]');
  else if (t.selector) e = document.querySelector(t.selector);
  else if (t.text) {{
    const all = [...document.querySelectorAll('a, button, input, textarea, select, label, [role=button], [onclick], *')];
    e = all.find((x) => x.children.length === 0 && (x.innerText || x.value || '').trim() === t.text.trim())
      || all.find((x) => (x.innerText || x.value || '').trim().includes(t.text.trim()) && x.children.length === 0);
  }}
  if (!e) return {{ error: 'No encontré ese elemento.' }};
  e.scrollIntoView({{ block: 'center', inline: 'center' }});
  const r = e.getBoundingClientRect();
  const auto = (e.getAttribute('autocomplete') || '').toLowerCase();
  const secret = e.type === 'password' || auto.includes('password') || auto.startsWith('cc-') || auto === 'one-time-code';
  return {{ x: r.left + r.width / 2, y: r.top + r.height / 2, secret, tag: e.tagName.toLowerCase() }};
}})()"#
    )
}

async fn locate(webview: &tauri::Webview, target: &Value) -> Result<Value, String> {
    let found = evaluate(webview, &find_script(target)).await?;
    if let Some(error) = found.get("error").and_then(Value::as_str) {
        return Err(error.to_owned());
    }
    Ok(found)
}

/// Pulsa con el ratón de verdad, en el centro del elemento.
pub async fn click(app: &AppHandle, target: &Value) -> Result<Value, String> {
    let tab = active_tab(app).ok_or_else(|| "No hay ninguna pestaña abierta.".to_owned())?;
    let current = webview(app, &tab)?;
    let found = locate(&current, target).await?;
    let (x, y) = (
        found.get("x").and_then(Value::as_f64).unwrap_or(0.0),
        found.get("y").and_then(Value::as_f64).unwrap_or(0.0),
    );
    let before = current.url().ok().map(|url| url.to_string());
    for kind in ["mouseMoved", "mousePressed", "mouseReleased"] {
        let mut event = json!({"type": kind, "x": x, "y": y});
        if kind != "mouseMoved" {
            event["button"] = json!("left");
            event["clickCount"] = json!(1);
        }
        cdp(&current, "Input.dispatchMouseEvent", event).await?;
    }
    // Si el clic navega, se espera a la página nueva.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let after = current.url().ok().map(|url| url.to_string());
    if after != before {
        wait_loaded(&current, None).await?;
    }
    Ok(json!({"url": after}))
}

/// Escribe en un elemento. Nunca en un campo de contraseña, de tarjeta o de código.
pub async fn type_text(app: &AppHandle, target: &Value, text: &str) -> Result<Value, String> {
    let tab = active_tab(app).ok_or_else(|| "No hay ninguna pestaña abierta.".to_owned())?;
    let current = webview(app, &tab)?;
    let found = locate(&current, target).await?;
    if found.get("secret").and_then(Value::as_bool) == Some(true) {
        return Err(
            "Es un campo de credenciales: los agentes no escriben credenciales.".to_owned(),
        );
    }
    // Enfoca el elemento con el ratón, como haría una persona, y escribe.
    let (x, y) = (
        found.get("x").and_then(Value::as_f64).unwrap_or(0.0),
        found.get("y").and_then(Value::as_f64).unwrap_or(0.0),
    );
    for kind in ["mousePressed", "mouseReleased"] {
        cdp(
            &current,
            "Input.dispatchMouseEvent",
            json!({"type": kind, "x": x, "y": y, "button": "left", "clickCount": 1}),
        )
        .await?;
    }
    cdp(&current, "Input.insertText", json!({"text": text})).await?;
    Ok(json!({"typed": text.chars().count()}))
}

/// Una captura de lo que se ve, en JPEG y base64.
pub async fn screenshot(app: &AppHandle) -> Result<String, String> {
    let tab = active_tab(app).ok_or_else(|| "No hay ninguna pestaña abierta.".to_owned())?;
    let answer = cdp(
        &webview(app, &tab)?,
        "Page.captureScreenshot",
        json!({"format": "jpeg", "quality": 70}),
    )
    .await?;
    answer
        .get("data")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| "sin captura".to_owned())
}

/// Hace lo que pidió el núcleo en la pestaña que se ve.
pub async fn run(app: &AppHandle, action: BrowserAction) -> BrowserReply {
    let target_json = |target: &BrowserTarget| serde_json::to_value(target).unwrap_or(Value::Null);
    let result: Result<(String, Option<String>), String> = match &action {
        BrowserAction::Where => match active_tab(app) {
            Some(_) => Ok((String::new(), None)),
            None => Err("No hay ninguna pestaña abierta.".to_owned()),
        },
        BrowserAction::Navigate { url } => navigate(app, url)
            .await
            .map(|value| (value.to_string(), None)),
        BrowserAction::Read => read(app).await.map(|value| (value.to_string(), None)),
        BrowserAction::Click { target } => click(app, &target_json(target))
            .await
            .map(|value| (value.to_string(), None)),
        BrowserAction::Type { target, text } => type_text(app, &target_json(target), text)
            .await
            .map(|value| (value.to_string(), None)),
        BrowserAction::Screenshot => screenshot(app)
            .await
            .map(|data| ("Captura de la pestaña.".to_owned(), Some(data))),
    };
    let url = current_url(app).map(|url| url.to_string());
    match result {
        Ok((texto, imagen)) => BrowserReply {
            ok: true,
            url,
            texto,
            imagen,
        },
        Err(texto) => BrowserReply {
            ok: false,
            url,
            texto,
            imagen: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_open() {
        assert!(parse_url("http://localhost:5173/").is_ok());
        assert!(parse_url("https://example.com").is_ok());
        assert!(parse_url("about:blank").is_ok());
        for bad in [
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "data:text/html,hola",
            "about:settings",
            "no es una url",
        ] {
            assert!(parse_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_tab_id_is_short_and_plain() {
        assert!(check_tab("p-1").is_ok());
        assert!(check_tab("").is_err());
        assert!(check_tab("a/b").is_err());
        assert!(check_tab(&"x".repeat(MAX_TAB_ID + 1)).is_err());
    }

    #[test]
    fn the_zoom_stays_between_half_and_double() {
        assert!((clamp_zoom(0.1) - 0.5).abs() < f64::EPSILON);
        assert!((clamp_zoom(3.0) - 2.0).abs() < f64::EPSILON);
        assert!((clamp_zoom(f64::NAN) - 1.0).abs() < f64::EPSILON);
        assert!((clamp_zoom(1.25) - 1.25).abs() < f64::EPSILON);
    }

    #[test]
    fn the_emulated_size_goes_from_200_to_4000() {
        assert!(check_size(199).is_err());
        assert!(check_size(4001).is_err());
        assert_eq!(check_size(200), Ok(200));
        assert_eq!(check_size(4000), Ok(4000));
    }

    #[test]
    fn the_forced_theme_is_light_dark_or_the_system_one() {
        let value =
            |scheme| scheme_media(scheme).map(|params| params["features"][0]["value"].clone());
        assert_eq!(value(None), Ok(json!("")));
        assert_eq!(value(Some("light")), Ok(json!("light")));
        assert_eq!(value(Some("dark")), Ok(json!("dark")));
        assert!(scheme_media(Some("sepia")).is_err());
        assert_eq!(
            scheme_media(None).map(|params| params["features"][0]["name"].clone()),
            Ok(json!("prefers-color-scheme"))
        );
    }

    #[test]
    fn an_element_annotation_is_read_whole() {
        let json = json!({
            "status": "done", "kind": "element", "selector": "body > main:nth-of-type(1) > h1:nth-of-type(1)",
            "tag": "h1", "text": "Hola", "x": 10, "y": -4, "width": 300, "height": 40,
            "styles": {
                "color": "rgb(0, 0, 0)", "background-color": "rgba(0, 0, 0, 0)", "font-family": "Inter",
                "font-size": "32px", "font-weight": "700", "border-radius": "0px"
            }
        });
        let annotation = parse_annotation(&json.to_string()).expect("una anotación válida");
        assert_eq!(annotation.kind, "element");
        assert_eq!(
            annotation.selector,
            "body > main:nth-of-type(1) > h1:nth-of-type(1)"
        );
        assert_eq!(annotation.tag, "h1");
        assert_eq!(annotation.text, "Hola");
        assert_eq!(
            (
                annotation.x,
                annotation.y,
                annotation.width,
                annotation.height
            ),
            (10, -4, 300, 40)
        );
        assert_eq!(annotation.styles.len(), 6);
        assert_eq!(
            annotation.styles.get("font-size").map(String::as_str),
            Some("32px")
        );
        // La dirección, el título y la captura no salen del script.
        assert_eq!(annotation.url, "");
        assert_eq!(annotation.title, "");
        assert_eq!(annotation.screenshot, "");
    }

    #[test]
    fn a_region_annotation_has_no_selector_nor_styles() {
        let json = json!({
            "status": "done", "kind": "region", "selector": "#coló", "tag": "div", "text": "algo",
            "x": 5, "y": 6, "width": 80, "height": 90, "styles": {"color": "red"}
        });
        let annotation = parse_annotation(&json.to_string()).expect("una región válida");
        assert_eq!(annotation.kind, "region");
        assert_eq!(annotation.selector, "");
        assert_eq!(annotation.tag, "");
        assert_eq!(annotation.text, "");
        assert!(annotation.styles.is_empty());
        assert_eq!(
            (
                annotation.x,
                annotation.y,
                annotation.width,
                annotation.height
            ),
            (5, 6, 80, 90)
        );
    }

    #[test]
    fn an_annotation_text_is_cut_to_200_characters() {
        let long = "ñ".repeat(500);
        let json = json!({
            "status": "done", "kind": "element", "selector": "a".repeat(800), "tag": "p", "text": long,
            "x": 0, "y": 0, "width": 1, "height": 1, "styles": {}
        });
        let annotation = parse_annotation(&json.to_string()).expect("una anotación válida");
        assert_eq!(annotation.text.chars().count(), 200);
        assert_eq!(annotation.selector.chars().count(), 500);
    }

    #[test]
    fn an_unknown_annotation_style_is_dropped() {
        let json = json!({
            "status": "done", "kind": "element", "selector": "#a", "tag": "a", "text": "",
            "x": 0, "y": 0, "width": 1, "height": 1,
            "styles": {"color": "red", "behavior": "url(x.htc)"}
        });
        let annotation = parse_annotation(&json.to_string()).expect("una anotación válida");
        assert_eq!(annotation.styles.keys().collect::<Vec<_>>(), vec!["color"]);
    }

    #[test]
    fn an_annotation_over_20000_bytes_is_refused() {
        let json = json!({
            "status": "done", "kind": "element", "selector": "#a", "tag": "a", "text": "x".repeat(20_000),
            "x": 0, "y": 0, "width": 1, "height": 1, "styles": {}
        });
        assert!(parse_annotation(&json.to_string()).is_err());
    }

    #[test]
    fn an_annotation_that_is_not_done_is_refused() {
        assert!(parse_annotation(r#"{"status":"cancelled"}"#).is_err());
        let pending = json!({
            "status": "pending", "kind": "region", "x": 0, "y": 0, "width": 10, "height": 10
        });
        assert!(parse_annotation(&pending.to_string()).is_err());
    }

    #[test]
    fn a_broken_annotation_is_refused() {
        assert!(parse_annotation("{\"status\": \"done\", ").is_err());
        assert!(parse_annotation("null").is_err());
        assert!(parse_annotation(r#"{"status":"done","kind":"element","x":"uno"}"#).is_err());
        assert!(parse_annotation(r#"{"status":"done","kind":"dibujo"}"#).is_err());
    }

    #[test]
    fn the_find_script_carries_the_target_as_data() {
        let script = find_script(&json!({"selector": "#ok", "text": "');alert(1);//"}));
        assert!(script.contains(r##""selector":"#ok""##));
        // El texto va como JSON: no puede cerrar la cadena y ejecutar código.
        assert!(script.contains(r#""text":"');alert(1);//""#));
    }
}
