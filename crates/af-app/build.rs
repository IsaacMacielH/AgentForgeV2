//! Declara los comandos: sin `AppManifest`, Tauri no aplica el ACL a los comandos de la app.

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["core_connect", "core_send", "window_close"]),
    ))
    .expect("error al preparar Tauri");
}
