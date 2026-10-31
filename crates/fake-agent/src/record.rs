//! El registro de `FAKE_AGENT_RECORD`: lo que recibió `fake-agent`, para que un test lo compruebe.
//!
//! Si la variable apunta a un archivo, cada ejecución **añade** una línea JSON con el argv (sin el
//! nombre del ejecutable, como lo recibió: es lo que construyó el adaptador), el directorio de trabajo
//! y los **nombres** de las variables de entorno, ordenados. Nunca guarda sus valores: así un test
//! comprueba que una clave no llegó al proceso sin que el registro la copie. Se escribe antes de
//! ejecutar el escenario, de modo que también queda constancia de los que fallan (`crash`, `panic`).
//!
//! ```json
//! {"argv":["-p","--model","fake"],"cwd":"C:\\ws","env_names":["PATH","FAKE_AGENT_RECORD"]}
//! ```
//!
//! Añadir (y no sobrescribir) permite que varios turnos de un mismo test compartan el
//! archivo: una línea por proceso.

use std::collections::BTreeSet;
use std::fs::OpenOptions;
use std::io::{self, Write};
use std::path::Path;

use serde::Serialize;

/// Lo que se escribe en cada línea del registro.
#[derive(Serialize)]
struct Record<'a> {
    argv: &'a [String],
    cwd: String,
    env_names: Vec<String>,
}

/// Los nombres de las variables de entorno del proceso, ordenados y sin repetir.
fn env_names() -> Vec<String> {
    std::env::vars_os()
        .map(|(name, _value)| name.to_string_lossy().into_owned())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

/// Añade al archivo `path` la línea de registro de esta ejecución.
///
/// # Errors
///
/// Si no se puede abrir o escribir el archivo.
pub fn write(path: &Path, argv: &[String], cwd: &Path) -> io::Result<()> {
    let record = Record {
        argv,
        cwd: cwd.to_string_lossy().into_owned(),
        env_names: env_names(),
    };
    let mut line = serde_json::to_string(&record).map_err(io::Error::from)?;
    line.push('\n');
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(line.as_bytes())
}
