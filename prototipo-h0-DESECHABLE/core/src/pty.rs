//! Terminal del núcleo. portable-pty usa el ConPTY del sistema; el plan empaqueta
//! el suyo en producción, y esa diferencia consta en el informe.

use std::io::{Read, Write};

use base64::Engine;
use h0_proto::FromCore;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tokio::sync::mpsc::UnboundedSender;

pub struct Pty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols, rows, pixel_width: 0, pixel_height: 0 }
}

impl Pty {
    pub fn open(cols: u16, rows: u16, tx: UnboundedSender<FromCore>) -> anyhow::Result<Self> {
        let pair = native_pty_system().openpty(size(cols, rows))?;
        let mut cmd = CommandBuilder::new("powershell.exe");
        cmd.arg("-NoLogo");
        if let Some(home) = std::env::var_os("USERPROFILE") {
            cmd.cwd(home);
        }
        let child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader()?;
        // La lectura bloquea: va en su propio hilo. Un trozo puede cortar un carácter
        // UTF-8, así que viaja en base64 y xterm lo recompone.
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let data_b64 = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
                        if tx.send(FromCore::PtyData { data_b64 }).is_err() {
                            return;
                        }
                    }
                }
            }
            let _ = tx.send(FromCore::PtyExit);
        });

        let writer = pair.master.take_writer()?;
        Ok(Self { master: pair.master, writer, child })
    }

    pub fn input(&mut self, data: &str) {
        let _ = self.writer.write_all(data.as_bytes());
        let _ = self.writer.flush();
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self.master.resize(size(cols, rows));
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}
