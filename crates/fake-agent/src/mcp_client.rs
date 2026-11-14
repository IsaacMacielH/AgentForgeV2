//! El cliente MCP mínimo con el que `fake-agent` pide permiso, como lo hace Claude.

use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::{Value, json};

/// El servidor de `--mcp-config`.
pub struct Mcp {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
}

/// El servidor `agentforge` de un `mcp.json`.
pub fn server_in(config: &str) -> io::Result<Value> {
    let text = fs::read_to_string(config)?;
    let value: Value = serde_json::from_str(&text).map_err(io::Error::other)?;
    value
        .pointer("/mcpServers/agentforge")
        .cloned()
        .ok_or_else(|| io::Error::other("mcp.json sin el servidor agentforge"))
}

/// La respuesta a la palabra `mcp`: los nombres de los servidores MCP que llegaron, en orden.
pub fn names_reply(names: impl IntoIterator<Item = String>) -> String {
    let mut names: Vec<String> = names.into_iter().collect();
    names.sort();
    if names.is_empty() {
        "MCP: (ninguno)".to_owned()
    } else {
        format!("MCP: {}", names.join(", "))
    }
}

/// Los nombres de los servidores de un `mcp.json`.
pub fn names_in(config: &str) -> Vec<String> {
    fs::read_to_string(config)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| {
            value
                .get("mcpServers")
                .and_then(Value::as_object)
                .map(|servers| servers.keys().cloned().collect())
        })
        .unwrap_or_default()
}

/// Una variable del `env` de un servidor, sea un objeto o una lista de `{name, value}` (ACP).
pub fn env_of(server: &Value, name: &str) -> Option<String> {
    match server.get("env")? {
        Value::Object(map) => map.get(name)?.as_str().map(str::to_owned),
        Value::Array(list) => list
            .iter()
            .find(|item| item.get("name").and_then(Value::as_str) == Some(name))?
            .get("value")?
            .as_str()
            .map(str::to_owned),
        _ => None,
    }
}

impl Mcp {
    /// Lanza el servidor `agentforge` de un `mcp.json`.
    pub fn start(config: &str) -> io::Result<Self> {
        Self::spawn(&server_in(config)?)
    }

    /// Lanza un servidor descrito como en `mcpServers`. Sin `env`, hereda el de este proceso, como Agy.
    pub fn spawn(server: &Value) -> io::Result<Self> {
        let program = server
            .get("command")
            .and_then(Value::as_str)
            .ok_or_else(|| io::Error::other("mcp.json sin command"))?;
        let mut command = Command::new(program);
        for arg in server
            .get("args")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            command.arg(arg.as_str().unwrap_or_default());
        }
        match server.get("env") {
            Some(Value::Object(env)) => {
                for (name, value) in env {
                    command.env(name, value.as_str().unwrap_or_default());
                }
            }
            Some(Value::Array(env)) => {
                for item in env {
                    let field =
                        |key: &str| item.get(key).and_then(Value::as_str).unwrap_or_default();
                    command.env(field("name"), field("value"));
                }
            }
            _ => {}
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("sin stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("sin stdout"))?;
        let mut mcp = Self {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            next_id: 0,
        };
        mcp.send("initialize", &json!({"protocolVersion": "2024-11-05"}))?;
        mcp.receive()?;
        Ok(mcp)
    }

    fn send(&mut self, method: &str, params: &Value) -> io::Result<()> {
        self.next_id += 1;
        let message = json!({
            "jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params,
        });
        writeln!(self.stdin, "{message}")?;
        self.stdin.flush()
    }

    fn receive(&mut self) -> io::Result<Value> {
        let mut line = String::new();
        if self.stdout.read_line(&mut line)? == 0 {
            return Err(io::Error::other("el servidor MCP cerró"));
        }
        serde_json::from_str(&line).map_err(io::Error::other)
    }

    /// Envía una petición de permiso sin esperar la respuesta.
    pub fn request(&mut self, tool: &str, input: &Value, call_id: &str) -> io::Result<()> {
        self.send(
            "tools/call",
            &json!({
                "name": "approve",
                "arguments": {"tool_name": tool, "input": input, "tool_use_id": call_id},
            }),
        )
    }

    /// La siguiente respuesta: el id de la petición y si se permitió, con el motivo si no.
    pub fn answer(&mut self) -> io::Result<(u64, bool, Option<String>)> {
        let message = self.receive()?;
        let id = message.get("id").and_then(Value::as_u64).unwrap_or(0);
        let text = message
            .pointer("/result/content/0/text")
            .and_then(Value::as_str)
            .ok_or_else(|| io::Error::other("respuesta sin texto"))?;
        let result: Value = serde_json::from_str(text).map_err(io::Error::other)?;
        let allow = result.get("behavior").and_then(Value::as_str) == Some("allow");
        let reason = result
            .get("message")
            .and_then(Value::as_str)
            .map(str::to_owned);
        Ok((id, allow, reason))
    }

    /// Llama a una herramienta y espera su respuesta: el texto y si falló.
    pub fn call(&mut self, name: &str, arguments: &Value) -> io::Result<(String, bool)> {
        self.send("tools/call", &json!({"name": name, "arguments": arguments}))?;
        let id = self.next_id;
        loop {
            let message = self.receive()?;
            if message.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(error) = message.get("error") {
                let text = error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("error");
                return Ok((text.to_owned(), true));
            }
            // Una captura llega antes que su texto: se toma el primer bloque de texto, y se anota la imagen.
            let content = message
                .pointer("/result/content")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let mut text = content
                .iter()
                .find(|block| block.get("type").and_then(Value::as_str) == Some("text"))
                .and_then(|block| block.get("text"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            if let Some(image) = content
                .iter()
                .find(|block| block.get("type").and_then(Value::as_str) == Some("image"))
            {
                let size = image
                    .get("data")
                    .and_then(Value::as_str)
                    .map_or(0, str::len);
                text = format!("[imagen {size} bytes] {text}");
            }
            let failed = message
                .pointer("/result/isError")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            return Ok((text, failed));
        }
    }

    /// El id que tendrá la siguiente petición.
    pub const fn next_request_id(&self) -> u64 {
        self.next_id + 1
    }

    /// Mata el servidor, como si la CLI cortara la espera.
    pub fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        self.kill();
    }
}
