//! Sonda PTY offline: tamaño observado por el hijo, bytes sin newline y árboles retenidos.
use std::io::{self, BufRead, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

fn size(output: &mut impl Write) -> io::Result<()> {
    let (width, height) = terminal_size::terminal_size()
        .ok_or_else(|| io::Error::other("stdout is not a terminal"))?;
    write!(output, "<size:{}x{}>", width.0, height.0)?;
    output.flush()
}
fn hang() {
    // Permite verificar escalado: SIGTERM no termina esta sonda en Unix.
    let _ = ctrlc::set_handler(|| {});
    loop {
        std::thread::sleep(Duration::from_secs(1));
    }
}
pub(crate) fn run(scenario: &str) -> io::Result<u8> {
    let mut output = io::stdout();
    match scenario {
        "grandchild" => hang(),
        "hang" | "no-read" => {
            write!(output, "<ready>")?;
            output.flush()?;
            hang();
        }
        "flood" => {
            let bytes = vec![b'x'; 65536];
            loop {
                output.write_all(&bytes)?;
                output.flush()?;
            }
        }
        "tree" | "orphan" => {
            let mut child = Command::new(std::env::current_exe()?)
                .args(["pty", "grandchild"])
                .stdin(Stdio::inherit())
                .stdout(Stdio::inherit())
                .stderr(Stdio::inherit())
                .spawn()?;
            write!(output, "<child:{}>", child.id())?;
            output.flush()?;
            if scenario == "orphan" {
                return Ok(0);
            }
            // La sonda tree conserva el hijo hasta que process mate el Job/grupo.
            let _ = child.wait();
            return Ok(0);
        }
        "raw" => {
            output.write_all(b"<raw>\x1b[31mred\x1b[0m\r\n")?;
            // ConPTY emula consola y puede transformar bytes no UTF-8 del programa.
            // Unix transporta estos bytes sin conversión; el crate siempre entrega bytes del master.
            #[cfg(unix)]
            output.write_all(&[0xff, 0xfe])?;
            write!(output, "á中<end>")?;
            output.flush()?;
            write!(io::stderr(), "<stderr>")?;
            io::stderr().flush()?;
            return Ok(0);
        }
        "exit" => {
            write!(output, "<final>")?;
            output.flush()?;
            return Ok(0);
        }
        "takeover" => {
            let id = std::env::args()
                .nth(3)
                .ok_or_else(|| io::Error::other("missing continuation"))?;
            write!(output, "<resume:{id}>")?;
            output.flush()?;
        }
        "echo" => {}
        _ => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "unknown PTY scenario",
            ));
        }
    }
    if scenario == "echo" {
        // Solo nombres: el valor de una variable del motor puede ser un secreto. El test del
        // terminal rápido comprueba con estos marcadores que el hijo no las hereda.
        for (name, _) in std::env::vars_os() {
            let name = name.to_string_lossy();
            if name.starts_with("AF_") || name == "CODEX_HOME" || name == "CLAUDE_CONFIG_DIR" {
                write!(output, "<env:{name}>")?;
            }
        }
        write!(output, "<env-done>")?;
        if let Ok(term) = std::env::var("TERM") {
            write!(output, "<term:{term}>")?;
        }
        output.flush()?;
    }
    size(&mut output)?;
    write!(output, "<ready>")?;
    output.flush()?;
    for line in io::stdin().lock().lines() {
        let line = line?;
        if scenario == "takeover" && matches!(line.as_str(), "flood" | "tree") {
            return run(&line);
        }
        match line.as_str() {
            "size" => size(&mut output)?,
            "exit" => {
                write!(output, "<final>")?;
                output.flush()?;
                return Ok(0);
            }
            _ => {
                write!(output, "<echo:{line}>")?;
                output.flush()?;
            }
        }
    }
    Ok(0)
}
