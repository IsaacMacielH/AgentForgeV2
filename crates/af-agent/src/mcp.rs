//! Cliente MCP por stdio: los servidores de la sesión (el de AgentForge al orquestar y los del usuario).

use std::io::{self, BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::{Value, json};

/// Una herramienta de un servidor, con el nombre que ve el modelo.
#[derive(Debug, Clone)]
pub struct McpTool {
    /// `mcp__<servidor>__<herramienta>`, solo con letras, cifras, `_` y `-`, y como mucho 64.
    pub exposed: String,
    pub server: usize,
    pub name: String,
    pub description: String,
    pub schema: Value,
}

/// Un servidor en marcha.
struct Server {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
}

/// La orden de un servidor MCP. La clave de la API no llega a ningún servidor: solo la lee af-agent.
fn command_of(spec: &Value) -> io::Result<Command> {
    let program = spec
        .get("command")
        .and_then(Value::as_str)
        .ok_or_else(|| io::Error::other("servidor MCP sin command"))?;
    let mut command = Command::new(program);
    for arg in spec
        .get("args")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
    {
        command.arg(arg.as_str().unwrap_or_default());
    }
    // ACP manda el entorno como una lista de `{name, value}`.
    for item in spec
        .get("env")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
    {
        let field = |key: &str| item.get(key).and_then(Value::as_str).unwrap_or_default();
        command.env(field("name"), field("value"));
    }
    command.env_remove(crate::KEY_ENV);
    Ok(command)
}

impl Server {
    fn spawn(spec: &Value) -> io::Result<Self> {
        let mut child = command_of(spec)?
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("sin stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("sin stdout"))?;
        let mut server = Self {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            next_id: 0,
        };
        server.request(
            "initialize",
            &json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "af-agent", "version": env!("CARGO_PKG_VERSION")},
            }),
        )?;
        let note = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
        writeln!(server.stdin, "{note}")?;
        server.stdin.flush()?;
        Ok(server)
    }

    /// Una petición y su respuesta. Lo que llegue entre medias se ignora.
    fn request(&mut self, method: &str, params: &Value) -> io::Result<Value> {
        self.next_id += 1;
        let id = self.next_id;
        let message = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
        writeln!(self.stdin, "{message}")?;
        self.stdin.flush()?;
        loop {
            let mut line = String::new();
            if self.stdout.read_line(&mut line)? == 0 {
                return Err(io::Error::other("el servidor MCP se cerró"));
            }
            let Ok(value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if value.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(error) = value.get("error") {
                let text = error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("error");
                return Err(io::Error::other(text.to_owned()));
            }
            return Ok(value.get("result").cloned().unwrap_or(Value::Null));
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// El nombre que ve el modelo: las APIs solo admiten `[a-zA-Z0-9_-]{1,64}`.
pub fn exposed_name(server: &str, tool: &str) -> String {
    let clean = |text: &str| -> String {
        text.chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect()
    };
    let mut name = format!("mcp__{}__{}", clean(server), clean(tool));
    name.truncate(64);
    name
}

/// Los servidores de una sesión y sus herramientas.
#[derive(Default)]
pub struct Mcp {
    servers: Vec<Server>,
    pub tools: Vec<McpTool>,
    /// Lo que no arrancó, para decírselo al modelo.
    pub problems: Vec<String>,
}

impl Mcp {
    /// Arranca los `mcpServers` de la sesión y lee sus herramientas. Uno que falla no impide los demás.
    pub fn start(specs: &[Value]) -> Self {
        let mut mcp = Self::default();
        for spec in specs {
            let name = spec
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("mcp")
                .to_owned();
            let started = Server::spawn(spec).and_then(|mut server| {
                let listed = server.request("tools/list", &json!({}))?;
                Ok((server, listed))
            });
            let (server, listed) = match started {
                Ok(pair) => pair,
                Err(error) => {
                    mcp.problems.push(format!("{name}: {error}"));
                    continue;
                }
            };
            let index = mcp.servers.len();
            mcp.servers.push(server);
            for tool in listed
                .get("tools")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice)
            {
                let Some(tool_name) = tool.get("name").and_then(Value::as_str) else {
                    continue;
                };
                // `approve` es el puente de permisos de Claude: este agente pregunta por ACP.
                if name == "agentforge" && tool_name == "approve" {
                    continue;
                }
                mcp.tools.push(McpTool {
                    exposed: exposed_name(&name, tool_name),
                    server: index,
                    name: tool_name.to_owned(),
                    description: tool
                        .get("description")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned(),
                    schema: tool
                        .get("inputSchema")
                        .cloned()
                        .unwrap_or_else(|| json!({"type": "object", "properties": {}})),
                });
            }
        }
        mcp
    }

    /// Sus herramientas, en el formato de la API.
    pub fn definitions(&self) -> Vec<Value> {
        self.tools
            .iter()
            .map(|tool| {
                json!({"type": "function", "function": {
                    "name": tool.exposed,
                    "description": tool.description,
                    "parameters": tool.schema,
                }})
            })
            .collect()
    }

    pub fn find(&self, exposed: &str) -> Option<&McpTool> {
        self.tools.iter().find(|tool| tool.exposed == exposed)
    }

    /// Llama a una herramienta: su texto y si falló.
    pub fn call(&mut self, tool: &McpTool, arguments: &Value) -> (String, bool) {
        let Some(server) = self.servers.get_mut(tool.server) else {
            return ("el servidor MCP ya no está".to_owned(), true);
        };
        match server.request(
            "tools/call",
            &json!({"name": tool.name, "arguments": arguments}),
        ) {
            Ok(result) => {
                let text: Vec<String> = result
                    .get("content")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice)
                    .iter()
                    .filter_map(|block| match block.get("type").and_then(Value::as_str) {
                        Some("text") => {
                            block.get("text").and_then(Value::as_str).map(str::to_owned)
                        }
                        Some(other) => Some(format!("[{other}]")),
                        None => None,
                    })
                    .collect();
                let failed = result.get("isError").and_then(Value::as_bool) == Some(true);
                (text.join("\n"), failed)
            }
            Err(error) => (format!("falló la llamada MCP: {error}"), true),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_never_receives_the_api_key() {
        let command = command_of(&json!({
            "command": "af-mcp",
            "env": [{"name": crate::KEY_ENV, "value": "sk-no"}],
        }))
        .unwrap();
        assert!(
            command
                .get_envs()
                .any(|(name, value)| name == crate::KEY_ENV && value.is_none()),
            "la clave debe quitarse también de los servidores MCP"
        );
    }

    #[test]
    fn exposed_names_are_valid_for_the_api() {
        assert_eq!(
            exposed_name("agentforge", "delegate_task"),
            "mcp__agentforge__delegate_task"
        );
        assert_eq!(exposed_name("mi servidor", "a.b"), "mcp__mi_servidor__a_b");
        assert_eq!(exposed_name("x", &"y".repeat(100)).len(), 64);
    }
}
