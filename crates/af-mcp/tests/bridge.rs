//! El binario de verdad, entre una CLI simulada por stdio y un núcleo simulado por pipe.

#![allow(clippy::unwrap_used)]

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command as Process, Stdio};

use af_core::ipc::{ClientMessage, Command, CommandResult, ServerMessage, encode_line};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader as AsyncBufReader};
use tokio::net::windows::named_pipe::ServerOptions;

struct Bridge {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Bridge {
    fn start(pipe: &str) -> Self {
        Self::with_tools(pipe, None)
    }

    fn with_tools(pipe: &str, tools: Option<&str>) -> Self {
        let mut process = Process::new(env!("CARGO_BIN_EXE_af-mcp"));
        process
            .args(["--pipe", pipe])
            .env("AF_BRIDGE_TOKEN", "token-del-turno")
            .env_remove("AF_BRIDGE_TOOLS");
        if let Some(tools) = tools {
            process.env("AF_BRIDGE_TOOLS", tools);
        }
        let mut child = process
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Self {
            child,
            stdin,
            stdout,
        }
    }

    fn call(&mut self, request: &Value) -> Value {
        writeln!(self.stdin, "{request}").unwrap();
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn approve(id: u64, tool: &str) -> Value {
    json!({
        "jsonrpc": "2.0", "id": id, "method": "tools/call",
        "params": {
            "name": "approve",
            "arguments": {"tool_name": tool, "input": {"file_path": "a.txt"}, "tool_use_id": "t1"},
        },
    })
}

fn permission(response: &Value) -> Value {
    let text = response["result"]["content"][0]["text"].as_str().unwrap();
    serde_json::from_str(text).unwrap()
}

/// Un núcleo que responde `answer` a una petición y comprueba lo que llega.
async fn fake_core(pipe: &str, answer: CommandResult) -> Command {
    let server = ServerOptions::new().create(pipe).unwrap();
    server.connect().await.unwrap();
    let (read, mut write) = tokio::io::split(server);
    let mut line = String::new();
    AsyncBufReader::new(read)
        .read_line(&mut line)
        .await
        .unwrap();
    let message: ClientMessage = serde_json::from_str(&line).unwrap();
    let response = ServerMessage::Response {
        id: message.id,
        result: answer,
    };
    write
        .write_all(&encode_line(&response).unwrap())
        .await
        .unwrap();
    message.command
}

#[test]
fn it_speaks_mcp() {
    let mut bridge = Bridge::start(r"\\.\pipe\af-mcp-sin-nucleo");
    let init = bridge.call(&json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-01-01"},
    }));
    assert_eq!(init["result"]["protocolVersion"], "2025-01-01");
    assert_eq!(init["result"]["serverInfo"]["name"], "agentforge");
    writeln!(
        bridge.stdin,
        "{}",
        json!({"jsonrpc": "2.0", "method": "notifications/initialized"})
    )
    .unwrap();
    let list = bridge.call(&json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}));
    assert_eq!(list["result"]["tools"][0]["name"], "approve");
    let unknown = bridge.call(&json!({"jsonrpc": "2.0", "id": 3, "method": "otro"}));
    assert_eq!(unknown["error"]["code"], -32601);
}

#[test]
fn without_a_core_it_denies_and_recursion_is_rejected() {
    let mut bridge = Bridge::start(r"\\.\pipe\af-mcp-sin-nucleo-2");
    assert_eq!(
        permission(&bridge.call(&approve(1, "Write")))["behavior"],
        "deny"
    );
    let recursion = permission(&bridge.call(&approve(2, "mcp__agentforge__approve")));
    assert_eq!(recursion["behavior"], "deny");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn allow_keeps_the_input_and_sends_the_turn_token() {
    let pipe = format!(r"\\.\pipe\af-mcp-allow-{}", std::process::id());
    let core = tokio::spawn({
        let pipe = pipe.clone();
        async move {
            fake_core(
                &pipe,
                CommandResult::ApprovalAnswer {
                    allow: true,
                    message: None,
                },
            )
            .await
        }
    });
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let answer = tokio::task::spawn_blocking(move || {
        let mut bridge = Bridge::start(&pipe);
        bridge.call(&approve(1, "Write"))
    })
    .await
    .unwrap();
    let result = permission(&answer);
    assert_eq!(result["behavior"], "allow");
    assert_eq!(result["updatedInput"]["file_path"], "a.txt");
    let Command::Approve {
        token,
        tool_name,
        tool_use_id,
        ..
    } = core.await.unwrap()
    else {
        panic!("debe ser Approve");
    };
    assert_eq!(token, "token-del-turno");
    assert_eq!(tool_name, "Write");
    assert_eq!(tool_use_id.as_deref(), Some("t1"));
}

#[test]
fn a_worker_is_offered_submit_result_and_never_delegate() {
    let mut bridge = Bridge::with_tools(r"\\.\pipe\af-mcp-sin-nucleo-3", Some("approve,worker"));
    let list = bridge.call(&json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}));
    let names: Vec<&str> = list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["approve", "submit_result"]);
    let delegate = bridge.call(&json!({
        "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": "delegate_task", "arguments": {"prompt": "x"}},
    }));
    assert_eq!(delegate["error"]["code"], -32602);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_orchestration_call_reaches_the_core_with_the_token() {
    let pipe = format!(r"\\.\pipe\af-mcp-orquestar-{}", std::process::id());
    let core = tokio::spawn({
        let pipe = pipe.clone();
        async move {
            fake_core(
                &pipe,
                CommandResult::ToolResult {
                    texto: r#"{"task_id":"t-1"}"#.into(),
                    error: false,
                    imagen: None,
                },
            )
            .await
        }
    });
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let answer = tokio::task::spawn_blocking(move || {
        let mut bridge = Bridge::with_tools(&pipe, Some("approve,orquestar"));
        bridge.call(&json!({
            "jsonrpc": "2.0", "id": 7, "method": "tools/call",
            "params": {"name": "delegate_task", "arguments": {"prompt": "haz x", "agent": "codex"}},
        }))
    })
    .await
    .unwrap();
    assert_eq!(answer["id"], 7);
    assert_eq!(answer["result"]["isError"], false);
    assert_eq!(
        answer["result"]["content"][0]["text"],
        r#"{"task_id":"t-1"}"#
    );
    let Command::Orchestrate {
        token,
        tool,
        arguments,
    } = core.await.unwrap()
    else {
        panic!("debe ser Orchestrate");
    };
    assert_eq!(token, "token-del-turno");
    assert_eq!(tool, "delegate_task");
    let arguments: Value = serde_json::from_str(&arguments).unwrap();
    assert_eq!(arguments["agent"], "codex");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn deny_carries_the_message() {
    let pipe = format!(r"\\.\pipe\af-mcp-deny-{}", std::process::id());
    let core = tokio::spawn({
        let pipe = pipe.clone();
        async move {
            fake_core(
                &pipe,
                CommandResult::ApprovalAnswer {
                    allow: false,
                    message: Some("usa otro archivo".into()),
                },
            )
            .await
        }
    });
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let answer = tokio::task::spawn_blocking(move || {
        let mut bridge = Bridge::start(&pipe);
        bridge.call(&approve(1, "Write"))
    })
    .await
    .unwrap();
    core.await.unwrap();
    let result = permission(&answer);
    assert_eq!(result["behavior"], "deny");
    assert_eq!(result["message"], "usa otro archivo");
}
