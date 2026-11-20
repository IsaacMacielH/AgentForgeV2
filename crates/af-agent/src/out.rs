//! Lo que el agente escribe por stdout: una línea JSON-RPC por mensaje.

use std::io::{self, Write};
use std::sync::Mutex;

use serde_json::{Value, json};

/// La salida, compartida: el bucle y las herramientas escriben por ella.
pub struct Out {
    lock: Mutex<()>,
}

impl Out {
    pub const fn new() -> Self {
        Self {
            lock: Mutex::new(()),
        }
    }

    /// Escribe un mensaje. Si stdout se cerró, el núcleo ya no escucha: se ignora.
    pub fn send(&self, mut value: Value) {
        value["jsonrpc"] = json!("2.0");
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut stdout = io::stdout().lock();
        let _ = serde_json::to_writer(&mut stdout, &value);
        let _ = stdout.write_all(b"\n");
        let _ = stdout.flush();
    }

    pub fn result(&self, id: &Value, result: Value) {
        self.send(json!({"id": id, "result": result}));
    }

    pub fn error(&self, id: &Value, code: i64, message: &str) {
        self.send(json!({"id": id, "error": {"code": code, "message": message}}));
    }

    pub fn update(&self, session: &str, update: Value) {
        self.send(json!({
            "method": "session/update",
            "params": {"sessionId": session, "update": update},
        }));
    }
}
