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

impl Mcp {
    /// Lanza el servidor `agentforge` de un `mcp.json`.
    pub fn start(config: &str) -> io::Result<Self> {
        let text = fs::read_to_string(config)?;
        let value: Value = serde_json::from_str(&text).map_err(io::Error::other)?;
        let server = value
            .pointer("/mcpServers/agentforge")
            .ok_or_else(|| io::Error::other("mcp.json sin el servidor agentforge"))?;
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
        if let Some(env) = server.get("env").and_then(Value::as_object) {
            for (name, value) in env {
                command.env(name, value.as_str().unwrap_or_default());
            }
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
