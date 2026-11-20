//! `af-core-host`: el núcleo. Posee los procesos y sobrevive a la ventana.
//!
//! Variables: `AF_DATA_DIR` (carpeta de datos), `AF_PIPE` (nombre del pipe) y `AF_FAKE_AGENT` (binario
//! de `fake-agent`), más las de Claude: `AF_CLAUDE` (el binario), `AF_CLAUDE_MODEL`,
//! `AF_CLAUDE_MAX_BUDGET_USD`, `AF_MCP` (el puente de permisos), `AF_PROVIDERS_DIR` (más manifiestos) y `AF_NO_DISCOVERY` (no sondear las CLIs). **Códigos de salida:** 0 al apagarse, 1 si falla al arrancar y 3 si ya hay otro
//! núcleo. Con `--apagar`, apaga el núcleo que esté en marcha (lo usa el instalador).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod apagar;
mod clock;
mod connection;
mod pipe;
mod secretos;
mod toast;
mod token;

use std::env;
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Mutex;
use std::time::Duration;

use af_core::ipc::default_pipe_name;
use af_engine::{BridgeConfig, Engine, EngineConfig};

/// Código de salida si ya hay otro núcleo.
const ALREADY_RUNNING: u8 = 3;

fn data_dir() -> Result<PathBuf, String> {
    af_core::paths::data_dir(env::var_os("AF_DATA_DIR"), env::var_os("LOCALAPPDATA"))
}

fn fake_agent_path() -> Result<PathBuf, String> {
    if let Some(path) = env::var_os("AF_FAKE_AGENT").filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(path));
    }
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    Ok(exe.with_file_name("fake-agent.exe"))
}

fn init_log(dir: &Path) -> Result<(), String> {
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("core.log"))
        .map_err(|e| format!("no se pudo abrir core.log: {e}"))?;
    tracing_subscriber::fmt()
        .with_ansi(false)
        .with_writer(Mutex::new(file))
        .init();
    Ok(())
}

async fn serve(dir: PathBuf, pipe_name: String, token: String) -> Result<(), String> {
    // Se crea antes que el motor: un segundo núcleo no debe tocar la base de datos del primero.
    let mut server = pipe::create(&pipe_name, true).map_err(|_| ALREADY_RUNNING.to_string())?;
    let work_dir = dir.join("work");
    fs::create_dir_all(&work_dir).map_err(|e| e.to_string())?;
    let bridge = env::var_os("AF_MCP")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::current_exe()
                .ok()
                .map(|exe| exe.with_file_name("af-mcp.exe"))
        })
        .map(|exe| BridgeConfig {
            exe,
            pipe: pipe_name.clone(),
            turn_dir: dir.join("turns"),
        });
    let schedule_tick = env::var("AF_SCHEDULE_TICK_MS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .map(Duration::from_millis)
        .unwrap_or_else(|| Duration::from_secs(30));
    let engine = Engine::start(EngineConfig {
        database: dir.join("agentforge.db"),
        data_dir: dir.clone(),
        fake_agent: fake_agent_path()?,
        bridge,
        work_dir,
        claude_model: env::var("AF_CLAUDE_MODEL").ok().filter(|v| !v.is_empty()),
        claude_max_budget_usd: env::var("AF_CLAUDE_MAX_BUDGET_USD")
            .ok()
            .filter(|v| !v.is_empty()),
        providers_dir: env::var_os("AF_PROVIDERS_DIR")
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from),
        discover: env::var_os("AF_NO_DISCOVERY").is_none(),
        notices: Some(toast::spawn()),
        schedule_tick,
        anthill_tick: env::var("AF_ANTHILL_TICK_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .map(Duration::from_millis)
            .unwrap_or(af_engine::MONITOR_EVERY),
        local_offset_min: clock::local_offset_min,
        secretos: secretos::SECRETOS,
        shell: env::var_os("AF_SHELL")
            .filter(|path| !path.is_empty())
            .map(|path| {
                let args = env::var("AF_SHELL_ARGS").unwrap_or_default();
                (
                    PathBuf::from(path),
                    args.split_whitespace().map(str::to_owned).collect(),
                )
            }),
    })
    .map_err(|e| format!("no se pudo abrir la base de datos: {e}"))?;
    tracing::info!(pid = std::process::id(), "núcleo listo");

    loop {
        tokio::select! {
            connected = server.connect() => {
                if let Err(error) = connected {
                    tracing::warn!(%error, "conexión fallida");
                    continue;
                }
                let next = pipe::create(&pipe_name, false)
                    .map_err(|e| format!("no se pudo crear otra instancia del pipe: {e}"))?;
                let client = std::mem::replace(&mut server, next);
                tokio::spawn(connection::serve(client, engine.clone(), token.clone()));
            }
            () = engine.wait_stopped() => break,
        }
    }
    // Da tiempo a que la respuesta de «apagar» llegue a su cliente.
    tokio::time::sleep(Duration::from_millis(200)).await;
    tracing::info!("núcleo apagado");
    Ok(())
}

fn pipe_name() -> String {
    env::var("AF_PIPE")
        .ok()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| default_pipe_name(&env::var("USERNAME").unwrap_or_default()))
}

fn run() -> Result<(), String> {
    let dir = data_dir()?;
    fs::create_dir_all(&dir).map_err(|e| format!("no se pudo crear {}: {e}", dir.display()))?;
    init_log(&dir)?;
    // Si el núcleo muere de golpe, el sistema cierra todo lo que creó, también un hijo a medio lanzar.
    if let Err(error) = af_process::contain_this_process() {
        tracing::warn!(%error, "el núcleo no pudo meterse en su propio Job");
    }
    let token = token::load_or_create(&dir.join("ipc-token"))
        .map_err(|e| format!("no se pudo preparar el token: {e}"))?;
    let pipe_name = pipe_name();
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?
        .block_on(serve(dir, pipe_name, token))
}

fn main() -> ExitCode {
    if env::args().nth(1).as_deref() == Some("--apagar") {
        return match data_dir() {
            Ok(dir) => apagar::run(&dir, &pipe_name()),
            Err(message) => {
                eprintln!("af-core-host: {message}");
                ExitCode::FAILURE
            }
        };
    }
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) if message == ALREADY_RUNNING.to_string() => {
            eprintln!("af-core-host: ya hay otro núcleo en marcha");
            ExitCode::from(ALREADY_RUNNING)
        }
        Err(message) => {
            tracing::error!(%message, "el núcleo no pudo arrancar");
            eprintln!("af-core-host: {message}");
            ExitCode::FAILURE
        }
    }
}
