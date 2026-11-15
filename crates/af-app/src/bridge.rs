//! La conexión con el núcleo: lo lanza si hace falta, reenvía órdenes y entrega mensajes.

use std::collections::HashMap;
use std::env;
use std::io::ErrorKind;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command as Process, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use af_core::ipc::{
    BridgeEvent, ClientMessage, Command, CommandResult, CoreEvent, ErrorCode, PROTOCOL_VERSION,
    ServerMessage, decode_line, default_pipe_name, encode_line,
};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, ReadHalf, WriteHalf};
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient};
use tokio::sync::{Mutex as AsyncMutex, oneshot};

const DETACHED_PROCESS: u32 = 0x0000_0008;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const RETRY_EVERY: Duration = Duration::from_millis(25);

type Pending = Mutex<HashMap<u64, oneshot::Sender<CommandResult>>>;

/// El estado del puente.
#[derive(Default)]
pub struct Bridge {
    writer: AsyncMutex<Option<WriteHalf<NamedPipeClient>>>,
    pending: std::sync::Arc<Pending>,
    next_id: AtomicU64,
}

/// La carpeta de datos de la app.
pub fn data_dir() -> Result<PathBuf, String> {
    af_core::paths::data_dir(env::var_os("AF_DATA_DIR"), env::var_os("LOCALAPPDATA"))
}

/// La carpeta de datos de la WebView.
pub fn webview_data_dir() -> Result<PathBuf, String> {
    Ok(data_dir()?.join("webview"))
}

fn pipe_name() -> String {
    env::var("AF_PIPE")
        .ok()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| default_pipe_name(&env::var("USERNAME").unwrap_or_default()))
}

fn core_path() -> Result<PathBuf, String> {
    if let Some(path) = env::var_os("AF_CORE_HOST").filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(path));
    }
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    Ok(exe.with_file_name("af-core-host.exe"))
}

/// Lo que sabe la ventana al conectar.
#[derive(Debug, serde::Serialize)]
pub struct Connected {
    pub core_pid: u32,
    pub core_version: String,
    /// La de la app instalada, que es la de la ventana.
    pub app_version: String,
}

/// Por qué no se pudo conectar. `mismatch`: el núcleo en marcha habla otra versión del protocolo,
/// normalmente porque se instaló otra versión con él abierto.
#[derive(Debug, serde::Serialize)]
pub struct ConnectError {
    pub message: String,
    pub mismatch: bool,
}

impl From<String> for ConnectError {
    fn from(message: String) -> Self {
        Self {
            message,
            mismatch: false,
        }
    }
}

/// Apaga el núcleo en marcha con `af-core-host --apagar`, aunque sea de otra versión: si no acepta
/// apagarse, cierra los que se ejecutan desde ese mismo archivo. Después la ventana arranca el suyo.
pub async fn replace_core() -> Result<(), String> {
    let path = core_path()?;
    let status = tauri::async_runtime::spawn_blocking(move || {
        Process::new(&path)
            .arg("--apagar")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("no se pudo ejecutar el núcleo: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("el núcleo anterior sigue en marcha: ciérralo desde el Administrador de tareas (af-core-host.exe)".to_owned())
    }
}

/// Lanza el núcleo desacoplado, para que sobreviva a la ventana. Si esta corre en un Job que no deja
/// salir de él, se lanza dentro: seguirá funcionando mientras viva ese Job.
fn launch_core() -> Result<(), String> {
    let path = core_path()?;
    let launch = |flags: u32| {
        Process::new(&path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(flags)
            .spawn()
    };
    let flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
    launch(flags | CREATE_BREAKAWAY_FROM_JOB)
        .or_else(|_| launch(flags))
        .map(drop)
        .map_err(|e| format!("no se pudo lanzar {}: {e}", path.display()))
}

/// Abre el pipe. Si no hay núcleo, lo lanza una vez y sigue intentando hasta el plazo.
async fn open_pipe(name: &str) -> Result<NamedPipeClient, String> {
    let end = Instant::now() + CONNECT_TIMEOUT;
    let mut launched = false;
    loop {
        match ClientOptions::new().open(name) {
            Ok(pipe) => return Ok(pipe),
            Err(error) => {
                if error.kind() == ErrorKind::NotFound && !launched {
                    launch_core()?;
                    launched = true;
                }
                if Instant::now() >= end {
                    return Err(format!("el núcleo no respondió a tiempo: {error}"));
                }
            }
        }
        tokio::time::sleep(RETRY_EVERY).await;
    }
}

/// Pide al núcleo que muestre una conversación. Devuelve si hay una ventana que lo haga. Sin respuesta, se
/// abre otra.
pub fn reveal(conversation: &str) -> bool {
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        return false;
    };
    // El plazo se crea dentro del runtime: fuera no hay reloj.
    runtime
        .block_on(async { tokio::time::timeout(CONNECT_TIMEOUT, reveal_inner(conversation)).await })
        .ok()
        .flatten()
        .unwrap_or(false)
}

async fn reveal_inner(conversation: &str) -> Option<bool> {
    let pipe = open_pipe(&pipe_name()).await.ok()?;
    let token = read_token().await.ok()?;
    let (read, mut write) = tokio::io::split(pipe);
    let mut reader = BufReader::new(read);
    let commands = [
        Command::Hello {
            token,
            protocol_version: PROTOCOL_VERSION,
        },
        Command::Reveal {
            conversation: af_core::model::ConversacionId(conversation.to_owned()),
        },
    ];
    let mut handled = None;
    for (id, command) in (1_u64..).zip(commands) {
        let line = encode_line(&ClientMessage { id, command }).ok()?;
        write.write_all(&line).await.ok()?;
        loop {
            let mut text = Vec::new();
            if reader.read_until(b'\n', &mut text).await.ok()? == 0 {
                return None;
            }
            if let Ok(ServerMessage::Response { id: got, result }) =
                decode_line::<ServerMessage>(&text)
                && got == id
            {
                if let CommandResult::Revealed { handled: value } = result {
                    handled = Some(value);
                }
                break;
            }
        }
    }
    handled
}

/// Lee el token, que el núcleo crea al arrancar.
async fn read_token() -> Result<String, String> {
    let path = data_dir()?.join("ipc-token");
    let end = Instant::now() + CONNECT_TIMEOUT;
    loop {
        match std::fs::read_to_string(&path) {
            Ok(token) if !token.trim().is_empty() => return Ok(token.trim().to_owned()),
            Ok(_) => {}
            Err(error) if Instant::now() >= end => {
                return Err(format!("no se pudo leer el token: {error}"));
            }
            Err(_) => {}
        }
        if Instant::now() >= end {
            return Err("el token está vacío".to_owned());
        }
        tokio::time::sleep(RETRY_EVERY).await;
    }
}

/// Entrega los mensajes hasta que se corte, y avisa del corte. Lo que piden los agentes al navegador lo
/// hace la ventana aquí, sin pasar por la interfaz.
async fn read_loop(
    read: ReadHalf<NamedPipeClient>,
    pending: std::sync::Arc<Pending>,
    channel: Channel<BridgeEvent>,
    app: AppHandle,
) {
    let mut reader = BufReader::new(read);
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        match decode_line::<ServerMessage>(&line) {
            Ok(ServerMessage::Response { id, result }) => {
                let waiter = pending.lock().ok().and_then(|mut map| map.remove(&id));
                if let Some(waiter) = waiter {
                    let _ = waiter.send(result);
                }
            }
            Ok(ServerMessage::Event {
                event: CoreEvent::BrowserRequest { id, action },
                ..
            }) => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let reply = crate::browser::run(&app, action).await;
                    let _ = app
                        .state::<crate::Bridges>()
                        .of("main")
                        .send(Command::BrowserReply { id, reply })
                        .await;
                });
            }
            Ok(message) => {
                let _ = channel.send(BridgeEvent::Server { message });
            }
            Err(error) => {
                let _ = channel.send(BridgeEvent::CoreLost {
                    reason: format!("mensaje no válido del núcleo: {error}"),
                });
                break;
            }
        }
    }
    // Quien esperaba una respuesta recibe el error al soltarse su emisor.
    if let Ok(mut map) = pending.lock() {
        map.clear();
    }
    let _ = channel.send(BridgeEvent::CoreLost {
        reason: "se perdió la conexión con el núcleo".to_owned(),
    });
}

impl Bridge {
    /// Conecta con el núcleo, lanzándolo si hace falta, y se autentica. Devuelve su pid.
    pub async fn connect(
        &self,
        channel: Channel<BridgeEvent>,
        app: AppHandle,
    ) -> Result<Connected, ConnectError> {
        let app_version = app.package_info().version.to_string();
        let token = {
            let pipe = open_pipe(&pipe_name()).await?;
            let token = read_token().await?;
            let (read, write) = tokio::io::split(pipe);
            *self.writer.lock().await = Some(write);
            if let Ok(mut map) = self.pending.lock() {
                map.clear();
            }
            tauri::async_runtime::spawn(read_loop(read, self.pending.clone(), channel, app));
            token
        };
        let hello = Command::Hello {
            token,
            protocol_version: PROTOCOL_VERSION,
        };
        match self.send(hello).await {
            CommandResult::Welcome {
                core_pid,
                core_version,
            } => Ok(Connected {
                core_pid,
                core_version,
                app_version,
            }),
            CommandResult::Error { code, message } => Err(ConnectError {
                message,
                mismatch: code == ErrorCode::VersionMismatch,
            }),
            other => Err(format!("respuesta inesperada del núcleo: {other:?}").into()),
        }
    }

    /// Envía una orden y espera su respuesta.
    pub async fn send(&self, command: Command) -> CommandResult {
        let lost = |message: &str| CommandResult::Error {
            code: ErrorCode::Internal,
            message: message.to_owned(),
        };
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let line = match encode_line(&ClientMessage { id, command }) {
            Ok(line) => line,
            Err(error) => return lost(&error.to_string()),
        };
        let (reply, answer) = oneshot::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(id, reply);
        }
        {
            let mut writer = self.writer.lock().await;
            let Some(writer) = writer.as_mut() else {
                return lost("no hay conexión con el núcleo");
            };
            if writer.write_all(&line).await.is_err() || writer.flush().await.is_err() {
                return lost("se perdió la conexión con el núcleo");
            }
        }
        answer
            .await
            .unwrap_or_else(|_| lost("se perdió la conexión con el núcleo"))
    }
}
