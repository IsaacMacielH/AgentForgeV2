//! Servidor del named pipe. Un cliente cada vez.

use std::time::Duration;

use crate::pty::Pty;
use h0_core::sim;
use h0_proto::{pipe_name, FromCore, ToCore};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio::task::JoinHandle;

pub async fn serve(persistir: bool) -> std::io::Result<()> {
    let name = pipe_name();
    let mut server = ServerOptions::new().first_pipe_instance(true).create(&name)?;
    loop {
        server.connect().await?;
        let siguiente = ServerOptions::new().create(&name)?;
        client(std::mem::replace(&mut server, siguiente)).await;
        // Sin --persistir, el núcleo vive lo que su ventana: nunca queda huérfano.
        if !persistir {
            return Ok(());
        }
    }
}

async fn client(pipe: NamedPipeServer) {
    let (lectura, mut escritura) = tokio::io::split(pipe);
    let (tx, mut rx) = unbounded_channel::<FromCore>();

    let escritor = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            let Ok(mut linea) = serde_json::to_string(&msg) else { continue };
            linea.push('\n');
            if escritura.write_all(linea.as_bytes()).await.is_err() {
                break;
            }
        }
    });

    let mut sim_task: Option<JoinHandle<()>> = None;
    let mut pty: Option<Pty> = None;
    let mut lineas = BufReader::new(lectura).lines();
    while let Ok(Some(linea)) = lineas.next_line().await {
        let Ok(orden) = serde_json::from_str::<ToCore>(&linea) else { continue };
        match orden {
            ToCore::Ping => {
                let _ = tx.send(FromCore::Pong);
            }
            ToCore::SimStart { seed, count, chars_por_delta, hz } => {
                if let Some(t) = sim_task.take() {
                    t.abort();
                }
                sim_task = Some(tokio::spawn(run_sim(tx.clone(), seed, count, chars_por_delta, hz)));
            }
            ToCore::SimStop => {
                if let Some(t) = sim_task.take() {
                    t.abort();
                }
            }
            ToCore::PtyOpen { cols, rows } => match &pty {
                Some(p) => p.resize(cols, rows),
                None => match Pty::open(cols, rows, tx.clone()) {
                    Ok(p) => pty = Some(p),
                    Err(e) => eprintln!("pty: {e}"),
                },
            },
            ToCore::PtyInput { data } => {
                if let Some(p) = &mut pty {
                    p.input(&data);
                }
            }
            ToCore::PtyResize { cols, rows } => {
                if let Some(p) = &pty {
                    p.resize(cols, rows);
                }
            }
        }
    }

    if let Some(t) = sim_task {
        t.abort();
    }
    escritor.abort();
}

async fn run_sim(tx: UnboundedSender<FromCore>, seed: u64, count: u32, chars_por_delta: u32, hz: u32) {
    let mut reloj = tokio::time::interval(Duration::from_secs_f64(1.0 / hz.max(1) as f64));
    reloj.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    for (i, msg) in sim::generate(seed, count).into_iter().enumerate() {
        let id = i as u32;
        let _ = tx.send(FromCore::MsgStart { id, role: msg.role, kind: msg.kind });
        for text in sim::deltas(&msg.text, chars_por_delta as usize) {
            reloj.tick().await;
            let _ = tx.send(FromCore::MsgDelta { id, text });
        }
        let _ = tx.send(FromCore::MsgEnd { id });
    }
    let _ = tx.send(FromCore::SimDone);
}
