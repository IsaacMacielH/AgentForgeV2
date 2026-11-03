//! `af-core-host --apagar`: lo llama el instalador antes de copiar y antes de desinstalar (H10-03).
//!
//! Pide al núcleo que se apague por su pipe, como la ventana, y espera a que salga. Solo si eso falla
//! lo cierra a la fuerza: el que respondió, por su pid, o, si ni siquiera respondió, los núcleos que se
//! ejecutan desde este mismo archivo. Al cerrarse, su Job se lleva a sus hijos (H9.5-02). Un núcleo de
//! otra instalación no se toca.
//!
//! Sale con 0 si el núcleo ya no está, y con 1 si sigue vivo.

use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::ExitCode;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use af_core::ipc::{
    ClientMessage, Command, CommandResult, PROTOCOL_VERSION, ServerMessage, decode_line,
    encode_line,
};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

/// Lo que se espera a que el núcleo responda y salga.
const PATIENCE: Duration = Duration::from_secs(15);

pub fn run(dir: &Path, pipe_name: &str) -> ExitCode {
    let token = fs::read_to_string(dir.join("ipc-token"))
        .map(|token| token.trim().to_owned())
        .unwrap_or_default();
    let name = pipe_name.to_owned();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(ask(&name, &token));
    });
    let gone = match rx.recv_timeout(PATIENCE) {
        Ok(Ok(Some(pid))) => {
            wait_gone(pid) || {
                eprintln!("af-core-host: el núcleo {pid} aceptó apagarse pero no salió");
                kill(pid)
            }
        }
        // Nadie escucha en el pipe: no hay núcleo con estos datos.
        Ok(Ok(None)) => true,
        Ok(Err(error)) => {
            eprintln!("af-core-host: el núcleo no aceptó apagarse: {error}");
            close_ours()
        }
        Err(_) => {
            eprintln!("af-core-host: el núcleo no respondió a tiempo");
            close_ours()
        }
    };
    if gone {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

fn process(system: &mut System, pid: sysinfo::Pid) -> Option<&sysinfo::Process> {
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing(),
    );
    system.process(pid)
}

fn kill(pid: u32) -> bool {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut system = System::new();
    if let Some(process) = process(&mut system, pid) {
        process.kill();
    }
    wait_gone(pid.as_u32())
}

/// Pide el apagado. `Ok(None)` si no hay núcleo; `Ok(Some(pid))` si aceptó.
fn ask(pipe_name: &str, token: &str) -> Result<Option<u32>, String> {
    let start = Instant::now();
    let pipe = loop {
        match OpenOptions::new().read(true).write(true).open(pipe_name) {
            Ok(pipe) => break pipe,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            // Ocupado (ERROR_PIPE_BUSY): el núcleo está creando la siguiente instancia.
            Err(_) if start.elapsed() < PATIENCE => thread::sleep(Duration::from_millis(100)),
            Err(error) => return Err(error.to_string()),
        }
    };
    let mut writer = pipe.try_clone().map_err(|e| e.to_string())?;
    let mut lines = BufReader::new(pipe).lines();
    let mut call = |id: u64, command: Command| -> Result<CommandResult, String> {
        let line = encode_line(&ClientMessage { id, command }).map_err(|e| e.to_string())?;
        writer.write_all(&line).map_err(|e| e.to_string())?;
        loop {
            let line = lines
                .next()
                .ok_or("el núcleo cerró el pipe")?
                .map_err(|e| e.to_string())?;
            if let Ok(ServerMessage::Response {
                id: answered,
                result,
            }) = decode_line::<ServerMessage>(line.as_bytes())
                && answered == id
            {
                return Ok(result);
            }
        }
    };
    let pid = match call(
        1,
        Command::Hello {
            token: token.to_owned(),
            protocol_version: PROTOCOL_VERSION,
        },
    )? {
        CommandResult::Welcome { core_pid, .. } => core_pid,
        other => return Err(format!("{other:?}")),
    };
    call(2, Command::Shutdown)?;
    Ok(Some(pid))
}

/// Espera a que salga. `true` si salió a tiempo.
fn wait_gone(pid: u32) -> bool {
    let pid = sysinfo::Pid::from_u32(pid);
    let mut system = System::new();
    let start = Instant::now();
    while start.elapsed() < PATIENCE {
        if process(&mut system, pid).is_none() {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}

/// Cierra los núcleos que se ejecutan desde este archivo, salvo este proceso. `true` si no queda ninguno.
fn close_ours() -> bool {
    let Ok(me) = std::env::current_exe().and_then(fs::canonicalize) else {
        return true;
    };
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::Always),
    );
    let own = sysinfo::Pid::from_u32(std::process::id());
    let mut left = false;
    for (pid, process) in system.processes() {
        let same = process
            .exe()
            .and_then(|exe| fs::canonicalize(exe).ok())
            .is_some_and(|exe| exe == me);
        if same && *pid != own {
            eprintln!("af-core-host: cierro el núcleo {pid}, que no se apagó");
            if !process.kill() {
                left = true;
            }
        }
    }
    !left
}
