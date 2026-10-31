use tauri_build::{AppManifest, Attributes};

fn main() {
    // Con el manifiesto, tambien los comandos de la app pasan por el ACL: sin el, una
    // pagina del panel podria invocarlos aunque su WebView no tenga ninguna capacidad.
    let manifest = AppManifest::new().commands(&[
        "core_connect",
        "core_send",
        "panel_open",
        "panel_close",
        "panel_set_bounds",
        "panel_navigate",
        "panel_back",
        "panel_forward",
        "panel_reload",
        "panel_hide",
        "panel_show",
        "test_panel_bounds",
        "test_set_window_size",
        "test_backdrop_type",
        "test_focus_ui",
        "test_cdp_eval",
        "h0_config",
        "h0_event",
    ]);
    tauri_build::try_build(Attributes::new().app_manifest(manifest)).expect("error en tauri-build");
}
