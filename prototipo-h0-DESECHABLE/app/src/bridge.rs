//! Puente fino entre la interfaz y el núcleo. Sin lógica: reenvía líneas.

use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;

use h0_proto::pipe_name;
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::ClientOptions;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Default)]
pub struct Bridge {
    tx: Mutex<Option<UnboundedSender<String>>>,
    child: Mutex<Option<Child>>,
}

impl Bridge {
    pub fn kill_core(&self) {
        if let Some(mut c) = self.child.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn spawn_core() -> std::io::Result<Child> {
    let exe = std::env::current_exe()?.with_file_name("h0-core.exe");
    Command::new(exe).creation_flags(CREATE_NO_WINDOW).spawn()
}

#[tauri::command]
pub async fn core_connect(on_event: Channel<String>, bridge: State<'_, Bridge>) -> Result<(), String> {
    let name = pipe_name();
    let mut pipe = ClientOptions::new().open(&name);
    if pipe.is_err() {
        *bridge.child.lock().unwrap() = Some(spawn_core().map_err(|e| e.to_string())?);
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            pipe = ClientOptions::new().open(&name);
            if pipe.is_ok() {
                break;
            }
        }
    }
    let pipe = pipe.map_err(|e| format!("sin conexión con el núcleo: {e}"))?;

    let (lectura, mut escritura) = tokio::io::split(pipe);
    let (tx, mut rx) = unbounded_channel::<String>();
    *bridge.tx.lock().unwrap() = Some(tx);

    tauri::async_runtime::spawn(async move {
        while let Some(mut linea) = rx.recv().await {
            linea.push('\n');
            if escritura.write_all(linea.as_bytes()).await.is_err() {
                break;
            }
        }
    });
    tauri::async_runtime::spawn(async move {
        let mut lineas = BufReader::new(lectura).lines();
        while let Ok(Some(linea)) = lineas.next_line().await {
            if on_event.send(linea).is_err() {
                break;
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn core_send(json: String, bridge: State<'_, Bridge>) -> Result<(), String> {
    let guard = bridge.tx.lock().unwrap();
    let tx = guard.as_ref().ok_or("sin conexión con el núcleo")?;
    tx.send(json).map_err(|e| e.to_string())
}
