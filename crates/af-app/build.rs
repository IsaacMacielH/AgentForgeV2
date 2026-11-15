//! Declara los comandos: sin `AppManifest`, Tauri no aplica el ACL a los comandos de la app.

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "core_connect",
            "core_replace",
            "core_send",
            "window_close",
            "window_focus",
            "initial_link",
            "pick_folder",
            "save_text_file",
            "pick_files",
            "attachment_inspect",
            "attachment_image",
            "attachment_paste",
            "browser_open",
            "browser_place",
            "browser_navigate",
            "browser_history",
            "browser_close",
            "browser_memory",
            "browser_zoom",
            "browser_hard_reload",
            "browser_clear",
            "browser_emulate",
            "browser_color_scheme",
            "browser_annotate_start",
            "browser_annotate_poll",
            "browser_annotate_stop",
            "list_editors",
            "open_in_explorer",
            "open_in_editor",
            "mini_toggle",
            "mini_set_shortcut",
            "dictation_status",
            "dictation_start",
            "dictation_stop",
            "dictation_cancel",
        ]),
    ))
    .expect("error al preparar Tauri");
}
