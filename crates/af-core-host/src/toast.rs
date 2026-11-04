//! Los avisos de escritorio. Es el núcleo quien avisa: con la ventana cerrada, es lo único vivo.

use std::env;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Once;

use af_core::ipc::Aviso;
use tokio::sync::mpsc;
use windows::Data::Xml::Dom::XmlDocument;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
use windows::Win32::System::Com::CoIncrementMTAUsage;
use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};
use windows::core::HSTRING;

const APP_ID: &str = "AgentForge.App";
/// El núcleo no tiene consola: sin esto, cada `reg.exe` abre una ventana.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// El contenido del aviso. Pulsarlo abre el enlace de su conversación.
fn toast_xml(aviso: &Aviso) -> String {
    let audio = if aviso.sonido {
        ""
    } else {
        r#"<audio silent="true"/>"#
    };
    format!(
        r#"<toast activationType="protocol" launch="agentforge://conversacion/{id}"><visual><binding template="ToastGeneric"><text>{title}</text><text>{body}</text></binding></visual>{audio}</toast>"#,
        id = escape(&aviso.conversation.0),
        title = escape(&aviso.titulo),
        body = escape(&aviso.cuerpo),
    )
}

/// Registra el nombre de la app y su protocolo, solo para este usuario.
fn register(app: &Path) {
    let open = format!("\"{}\" \"%1\"", app.display());
    let entries: [&[&str]; 4] = [
        &[
            r"HKCU\Software\Classes\AppUserModelId\AgentForge.App",
            "/v",
            "DisplayName",
            "/d",
            "AgentForge",
        ],
        &[
            r"HKCU\Software\Classes\agentforge",
            "/ve",
            "/d",
            "URL:AgentForge",
        ],
        &[
            r"HKCU\Software\Classes\agentforge",
            "/v",
            "URL Protocol",
            "/d",
            "",
        ],
        &[
            r"HKCU\Software\Classes\agentforge\shell\open\command",
            "/ve",
            "/d",
            &open,
        ],
    ];
    for entry in entries {
        let status = Command::new("reg.exe")
            .arg("add")
            .args(entry)
            .arg("/f")
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if !status.is_ok_and(|status| status.success()) {
            tracing::warn!("no se pudo registrar el aviso de escritorio");
        }
    }
}

/// Mantiene el MTA de COM vivo hasta que muera el proceso.
///
/// Cada aviso se crea en un hilo del pool de tokio, que muere tras unos segundos sin trabajo. Si con él se
/// iba el último hilo del MTA, Windows lo desmontaba y windows-rs se quedaba con la fábrica de
/// `XmlDocument` ya liberada en su caché: el siguiente aviso tumbaba el núcleo (0xc0000005, H9.5-04).
fn keep_mta_alive() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // SAFETY: sin punteros; la cookie no se libera nunca, a propósito.
        if let Err(error) = unsafe { CoIncrementMTAUsage() } {
            tracing::warn!(%error, "no se pudo fijar el MTA");
        }
    });
}

fn show(aviso: &Aviso) -> windows::core::Result<()> {
    keep_mta_alive();
    // Si este hilo ya estaba inicializado, no pasa nada.
    // SAFETY: sin punteros; solo fija el modelo de hilos de este hilo.
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let xml = XmlDocument::new()?;
    xml.LoadXml(&HSTRING::from(toast_xml(aviso)))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_ID))?.Show(&toast)
}

/// Atiende los avisos. Con `AF_NOTIFY_LOG`, los anota en ese archivo en vez de mostrarlos.
pub fn spawn() -> mpsc::UnboundedSender<Aviso> {
    let (sender, mut receiver) = mpsc::unbounded_channel::<Aviso>();
    let log = env::var_os("AF_NOTIFY_LOG").filter(|path| !path.is_empty());
    tokio::spawn(async move {
        static REGISTERED: Once = Once::new();
        while let Some(aviso) = receiver.recv().await {
            if let Some(path) = &log {
                let line = serde_json::to_string(&aviso).unwrap_or_default();
                let _ = append(Path::new(path), &line);
                continue;
            }
            let _ = tokio::task::spawn_blocking(move || {
                REGISTERED.call_once(|| {
                    if let Ok(exe) = env::current_exe() {
                        register(&exe.with_file_name("af-app.exe"));
                    }
                });
                if let Err(error) = show(&aviso) {
                    tracing::warn!(%error, "no se pudo mostrar el aviso");
                }
            })
            .await;
        }
    });
    sender
}

fn append(path: &Path, line: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    writeln!(file, "{line}")
}

#[cfg(test)]
mod tests {
    use af_core::model::ConversacionId;

    use super::*;

    fn aviso(sonido: bool) -> Aviso {
        Aviso {
            conversation: ConversacionId("c-1".into()),
            titulo: "Tom & \"Jerry\" <x>".into(),
            cuerpo: "Quiere escribir a'b".into(),
            sonido,
        }
    }

    #[test]
    fn the_notice_opens_its_conversation_and_escapes_what_it_shows() {
        let xml = toast_xml(&aviso(false));
        assert!(
            xml.contains(r#"launch="agentforge://conversacion/c-1""#),
            "{xml}"
        );
        assert!(
            xml.contains("Tom &amp; &quot;Jerry&quot; &lt;x&gt;"),
            "{xml}"
        );
        assert!(xml.contains("a&apos;b"), "{xml}");
    }

    /// Lo que hace `show` sin mostrar nada: crear y cargar el XML, cada vez en un hilo que luego muere,
    /// como los del pool de tokio. Sin `keep_mta_alive`, la segunda vuelta cae con 0xc0000005 y se lleva
    /// todo este ejecutable de tests.
    #[test]
    fn a_notice_after_its_thread_died_does_not_crash() {
        for _ in 0..3 {
            std::thread::spawn(|| {
                keep_mta_alive();
                // SAFETY: como en `show`.
                let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
                let xml = XmlDocument::new().unwrap();
                xml.LoadXml(&HSTRING::from(toast_xml(&aviso(false))))
                    .unwrap();
            })
            .join()
            .unwrap();
        }
    }

    #[test]
    fn sound_is_silent_unless_asked() {
        assert!(toast_xml(&aviso(false)).contains(r#"silent="true""#));
        assert!(!toast_xml(&aviso(true)).contains("silent"));
    }
}
