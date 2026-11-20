//! El turno: la API responde, pide herramientas, se ejecutan con sus permisos y vuelve a responder.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::Duration;

use serde_json::{Value, json};

use crate::api::{ApiError, Delta, ToolCall};
use crate::mcp::Mcp;
use crate::permission::{Action, Rules};
use crate::tools::{self, Outcome};
use crate::{AUTH_REQUIRED, Agent, INTERNAL, INVALID_PARAMS};

/// Lo más que se lee de `AGENTS.md`.
const MAX_INSTRUCTIONS: usize = 32 * 1024;

/// Cómo acabó una herramienta para el bucle.
enum Verdict {
    /// Siguió el turno (aunque la herramienta fallara).
    Done,
    /// El usuario la rechazó: el turno acaba, como en OpenCode.
    Rejected,
}

/// Lo que dice el usuario, en el formato de la API: texto e imágenes.
fn user_content(prompt: &[Value]) -> Value {
    let text: Vec<&str> = prompt
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|block| block.get("text").and_then(Value::as_str))
        .collect();
    let images: Vec<Value> = prompt
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("image"))
        .filter_map(|block| {
            let mime = block.get("mimeType").and_then(Value::as_str)?;
            let data = block.get("data").and_then(Value::as_str)?;
            Some(json!({"type": "image_url", "image_url": {"url": format!("data:{mime};base64,{data}")}}))
        })
        .collect();
    let text = text.join("\n\n");
    if images.is_empty() {
        return json!(text);
    }
    let mut parts = vec![json!({"type": "text", "text": text})];
    parts.extend(images);
    Value::Array(parts)
}

/// Las instrucciones del repositorio, si las hay y se aceptó leerlas.
fn repo_instructions(cwd: &Path) -> Option<(String, String)> {
    ["AGENTS.md", "CLAUDE.md"].iter().find_map(|name| {
        let text = fs::read_to_string(cwd.join(name)).ok()?;
        let mut text = text;
        if text.len() > MAX_INSTRUCTIONS {
            let mut end = MAX_INSTRUCTIONS;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
        }
        Some(((*name).to_owned(), text))
    })
}

impl Agent {
    fn system_prompt(&self, cwd: &Path, model: &str, plan: bool, mcp: &Mcp) -> String {
        let mut text = format!(
            "Eres el agente de programación de AgentForge. Trabajas con el modelo {model} a través de \
             la API de {provider}.\n\
             Carpeta de trabajo: {cwd}\n\
             Sistema: {os}. Los comandos de run_command se ejecutan en {shell}.\n\n\
             Usa las herramientas para leer, buscar, editar y ejecutar: no supongas el contenido de un \
             archivo sin leerlo, y lee antes de editar. Haz cambios pequeños y precisos con edit_file. \
             No inventes la salida de una herramienta. Si una herramienta se rechaza o falla, dilo y no \
             insistas con lo mismo. Al acabar, resume en pocas líneas qué hiciste. Responde en el \
             idioma del usuario.",
            provider = self.setup.provider,
            cwd = cwd.display(),
            os = if cfg!(windows) { "Windows" } else { "Unix" },
            shell = if cfg!(windows) { "PowerShell" } else { "sh" },
        );
        if plan {
            text.push_str(
                "\n\nEstás en modo plan: no escribas ni edites archivos. Investiga con las herramientas de \
                 lectura y propón un plan.",
            );
        }
        if !mcp.problems.is_empty() {
            text.push_str(&format!(
                "\n\nEstos servidores MCP no arrancaron: {}.",
                mcp.problems.join("; ")
            ));
        }
        if self.setup.repo_config
            && let Some((name, instructions)) = repo_instructions(cwd)
        {
            text.push_str(&format!(
                "\n\nInstrucciones del repositorio ({name}):\n{instructions}"
            ));
        }
        text
    }

    fn update(&self, session: &str, update: Value) {
        self.out.update(session, update);
    }

    fn finish(&self, id: &Value, stop: &str, totals: (u64, u64)) {
        self.out.result(
            id,
            json!({"stopReason": stop, "usage": {
                "inputTokens": totals.0, "outputTokens": totals.1, "totalTokens": totals.0 + totals.1,
            }}),
        );
    }

    /// Un turno entero.
    pub fn prompt(&mut self, id: &Value, params: &Value, inbox: &Receiver<Value>) {
        let session_id = params
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let Some(mut session) = self.sessions.get(&session_id).cloned() else {
            self.out.error(id, INVALID_PARAMS, "Session not found");
            return;
        };
        let prompt = params
            .get("prompt")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        session
            .messages
            .push(json!({"role": "user", "content": user_content(&prompt)}));
        let specs = self.mcp_specs.get(&session_id).cloned().unwrap_or_default();
        let mut mcp = Mcp::start(&specs);
        let cwd = PathBuf::from(&session.cwd);
        let plan = session.mode == "plan";
        let rules = Rules::new(&self.setup.config);
        let mut tools_list = tools::definitions(plan);
        tools_list.extend(mcp.definitions());
        let system = self.system_prompt(&cwd, &session.model, plan, &mcp);
        let context = self
            .models
            .iter()
            .find(|model| model.api.id == session.model)
            .and_then(|model| model.api.context);
        let mut totals = (0, 0);
        // Sin tope de pasos: el turno acaba cuando el modelo deja de pedir herramientas, cuando el usuario
        // cancela o cuando falla la API. Con un tope fijo, una tarea larga se cortaba a media labor.
        let mut step = 0usize;
        loop {
            step += 1;
            let mut messages = vec![json!({"role": "system", "content": system})];
            messages.extend(session.messages.iter().cloned());
            let mut body = json!({
                "model": session.model,
                "messages": messages,
                "tools": tools_list,
                "tool_choice": "auto",
            });
            if let Some(effort) = &session.effort {
                body["reasoning_effort"] = json!(effort);
            }
            let message_id = format!("msg-{}-{step}", session.id);
            let out = &self.out;
            let sid = session.id.clone();
            let Some(api) = self.api.as_ref() else {
                self.out.error(id, INTERNAL, "la API no está conectada");
                return;
            };
            let result = api.chat(body.clone(), &self.cancelled, |delta| {
                let (kind, text) = match delta {
                    Delta::Text(text) => ("agent_message_chunk", text),
                    Delta::Reasoning(text) => ("agent_thought_chunk", text),
                };
                out.update(
                    &sid,
                    json!({"sessionUpdate": kind, "messageId": message_id,
                           "content": {"type": "text", "text": text}}),
                );
            });
            let mut completion = match result {
                Ok(completion) => completion,
                Err(_) if self.cancelled.load(Ordering::SeqCst) => {
                    self.save(&session);
                    self.finish(id, "cancelled", totals);
                    return;
                }
                Err(error) => {
                    self.save(&session);
                    self.fail(id, &error);
                    return;
                }
            };
            // Con algunas rutas de Openference el stream llega entero (`finish_reason: tool_calls`) pero a los
            // argumentos les faltan trozos: `{"path": "docs/pl`. Se guarda el stream crudo para verlo y se
            // repite la petición sin streaming, que trae las llamadas de una vez. Si tampoco vale, sigue la
            // rota y el modelo recibe el error de JSON, como antes.
            let mut retry = None;
            if !completion.cancelled
                && completion.finish_reason.as_deref() != Some("length")
                && completion.has_broken_calls()
            {
                session.log_raw(&self.setup.state_dir, step, &completion.raw);
                let outcome = match api.complete(body) {
                    Ok(whole)
                        if !whole.has_broken_calls() && !self.cancelled.load(Ordering::SeqCst) =>
                    {
                        if let Some((input, output)) = completion.usage {
                            totals.0 += input;
                            totals.1 += output;
                        }
                        if !whole.text.is_empty() && whole.text != completion.text {
                            self.update(
                                &session.id,
                                json!({"sessionUpdate": "agent_message_chunk",
                                       "messageId": format!("{message_id}-r"),
                                       "content": {"type": "text", "text": whole.text}}),
                            );
                        }
                        completion = whole;
                        "valió".to_owned()
                    }
                    Ok(whole) => {
                        session.log_raw(&self.setup.state_dir, step, &whole.raw);
                        "también rota".to_owned()
                    }
                    Err(error) => format!("falló: {}", error.message),
                };
                retry = Some(outcome);
            }
            if let Some((input, output)) = completion.usage {
                totals.0 += input;
                totals.1 += output;
                let mut usage = json!({"sessionUpdate": "usage_update", "used": input + output});
                if let Some(size) = context {
                    usage["size"] = json!(size);
                }
                self.update(&session.id, usage);
            }
            let calls: Vec<ToolCall> = completion
                .tool_calls
                .iter()
                .enumerate()
                .filter(|(_, call)| !call.name.is_empty())
                .map(|(index, call)| ToolCall {
                    id: if call.id.is_empty() {
                        format!("call_{step}_{index}")
                    } else {
                        call.id.clone()
                    },
                    ..call.clone()
                })
                .collect();
            session.log_step(
                &self.setup.state_dir,
                &json!({"paso": step, "finish_reason": completion.finish_reason,
                        "usage": completion.usage, "cancelado": completion.cancelled,
                        "reintento_sin_stream": retry,
                        "llamadas": calls.iter().map(|call| json!({
                            "nombre": call.name, "bytes": call.arguments.len(),
                        })).collect::<Vec<_>>()}),
            );
            // Cortada por longitud, la última llamada puede estar a medias. Ejecutarla daba «EOF while
            // parsing a string», el modelo lo reintentaba con el contexto aún más lleno y el turno, que no
            // tiene tope de pasos, no acababa nunca. Las llamadas no se ejecutan ni pasan al historial.
            if completion.finish_reason.as_deref() == Some("length") && !calls.is_empty() {
                if !completion.text.is_empty() {
                    session
                        .messages
                        .push(json!({"role": "assistant", "content": completion.text}));
                }
                let names: Vec<&str> = calls.iter().map(|call| call.name.as_str()).collect();
                let mut text = format!(
                    "\n\nLa respuesta del modelo se cortó por longitud a media llamada ({}), así que no se ejecutó.",
                    names.join(", ")
                );
                if let (Some((input, output)), Some(size)) = (completion.usage, context) {
                    text.push_str(&format!(
                        " La conversación ocupa {} de {size} tokens de contexto.",
                        input + output
                    ));
                }
                text.push_str(
                    " Si la conversación es larga, empieza otra; con menos esfuerzo el modelo también gasta menos en razonar.",
                );
                self.update(
                    &session.id,
                    json!({"sessionUpdate": "agent_message_chunk", "messageId": format!("{message_id}-corte"),
                           "content": {"type": "text", "text": text}}),
                );
                self.save(&session);
                self.finish(id, "max_tokens", totals);
                return;
            }
            let mut assistant = json!({"role": "assistant", "content": completion.text});
            if !calls.is_empty() {
                assistant["tool_calls"] = calls
                    .iter()
                    .map(|call| {
                        json!({"id": call.id, "type": "function",
                               "function": {"name": call.name, "arguments": call.arguments}})
                    })
                    .collect();
            }
            if !completion.text.is_empty() || !calls.is_empty() {
                session.messages.push(assistant);
            }
            if completion.cancelled {
                self.save(&session);
                self.finish(id, "cancelled", totals);
                return;
            }
            if calls.is_empty() {
                self.save(&session);
                let stop = if completion.finish_reason.as_deref() == Some("length") {
                    "max_tokens"
                } else {
                    "end_turn"
                };
                self.finish(id, stop, totals);
                return;
            }
            for (index, call) in calls.iter().enumerate() {
                let (verdict, output) =
                    self.tool(&session.id, &cwd, plan, &rules, &mut mcp, call, inbox);
                session
                    .messages
                    .push(json!({"role": "tool", "tool_call_id": call.id, "content": output}));
                if matches!(verdict, Verdict::Rejected) || self.cancelled.load(Ordering::SeqCst) {
                    // La API exige una respuesta para cada llamada pedida.
                    for skipped in &calls[index + 1..] {
                        session.messages.push(json!({
                            "role": "tool", "tool_call_id": skipped.id,
                            "content": "No se ejecutó: el turno se detuvo antes.",
                        }));
                    }
                    self.save(&session);
                    self.finish(id, "cancelled", totals);
                    return;
                }
            }
            self.save(&session);
        }
    }

    fn save(&mut self, session: &crate::state::Session) {
        let _ = session.save(&self.setup.state_dir);
        self.sessions.insert(session.id.clone(), session.clone());
    }

    fn fail(&self, id: &Value, error: &ApiError) {
        let code = if error.is_auth() {
            AUTH_REQUIRED
        } else {
            INTERNAL
        };
        self.out.error(id, code, &error.message);
    }

    /// Pregunta al núcleo y espera su respuesta. Cancelar el turno cuenta como rechazar.
    fn ask(&mut self, session: &str, tool_call: Value, inbox: &Receiver<Value>) -> bool {
        let request = self.next_request;
        self.next_request += 1;
        self.out.send(json!({
            "id": request,
            "method": "session/request_permission",
            "params": {
                "sessionId": session,
                "toolCall": tool_call,
                "options": [
                    {"optionId": "once", "kind": "allow_once", "name": "Permitir una vez"},
                    {"optionId": "reject", "kind": "reject_once", "name": "Rechazar"},
                ],
            },
        }));
        loop {
            if self.cancelled.load(Ordering::SeqCst) {
                return false;
            }
            match inbox.recv_timeout(Duration::from_millis(200)) {
                Ok(message) => {
                    let is_answer = message.get("method").is_none()
                        && message.get("id").and_then(Value::as_u64) == Some(request);
                    if is_answer {
                        let outcome = message.pointer("/result/outcome");
                        return outcome
                            .and_then(|outcome| outcome.get("outcome"))
                            .and_then(Value::as_str)
                            == Some("selected")
                            && outcome
                                .and_then(|outcome| outcome.get("optionId"))
                                .and_then(Value::as_str)
                                == Some("once");
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return false,
            }
        }
    }

    /// Una herramienta: la anuncia, pide permiso si toca, la ejecuta y dice cómo acabó.
    #[expect(
        clippy::too_many_arguments,
        reason = "el bucle le pasa todo lo del turno"
    )]
    fn tool(
        &mut self,
        session: &str,
        cwd: &Path,
        plan: bool,
        rules: &Rules,
        mcp: &mut Mcp,
        call: &ToolCall,
        inbox: &Receiver<Value>,
    ) -> (Verdict, String) {
        let args: Value = if call.arguments.trim().is_empty() {
            json!({})
        } else {
            match serde_json::from_str(&call.arguments) {
                Ok(args) => args,
                Err(error) => {
                    let text = format!(
                        "Los argumentos de {} no son JSON válido: {error}",
                        call.name
                    );
                    self.report(
                        session,
                        &call.id,
                        &call.name,
                        "other",
                        &json!({}),
                        &Outcome::failed(text.clone()),
                    );
                    return (Verdict::Done, text);
                }
            }
        };
        if let Some(tool) = mcp.find(&call.name).cloned() {
            self.update(
                session,
                json!({"sessionUpdate": "tool_call", "toolCallId": call.id, "name": tool.name,
                       "title": tool.name, "kind": "other", "status": "in_progress", "rawInput": args}),
            );
            let (text, failed) = mcp.call(&tool, &args);
            let outcome = if failed {
                Outcome::failed(text)
            } else {
                Outcome {
                    ok: true,
                    output: text,
                    exit: None,
                }
            };
            self.finish_tool(session, &call.id, &outcome);
            return (Verdict::Done, outcome.output);
        }
        let prepared = match tools::prepare(cwd, &call.name, &args) {
            Ok(prepared) => prepared,
            Err(error) => {
                self.report(
                    session,
                    &call.id,
                    &call.name,
                    "other",
                    &args,
                    &Outcome::failed(error.clone()),
                );
                return (Verdict::Done, error);
            }
        };
        let locations: Vec<Value> = prepared
            .path
            .iter()
            .map(|path| json!({"path": path.to_string_lossy()}))
            .collect();
        let announced = json!({
            "toolCallId": call.id, "name": call.name, "title": prepared.title,
            "kind": prepared.kind, "status": "in_progress", "locations": locations,
            "rawInput": prepared.raw_input,
        });
        let mut first = announced.clone();
        first["sessionUpdate"] = json!("tool_call");
        self.update(session, first);
        if plan && prepared.kind == "edit" {
            let outcome = Outcome::failed("En modo plan no se escriben archivos.");
            self.finish_tool(session, &call.id, &outcome);
            return (Verdict::Done, outcome.output);
        }
        let mut action = Action::Allow;
        let mut checks = Vec::new();
        if let Some((key, target)) = &prepared.permission {
            checks.push((*key, target.clone()));
        }
        if let Some(path) = &prepared.path
            && !tools::inside(cwd, path)
        {
            checks.push(("external_directory", path.to_string_lossy().into_owned()));
        }
        for (key, target) in &checks {
            match rules.decide(key, target) {
                Action::Deny => action = Action::Deny,
                Action::Ask if action == Action::Allow => action = Action::Ask,
                _ => {}
            }
        }
        match action {
            Action::Deny => {
                let outcome =
                    Outcome::failed("Tus reglas de AgentForge no permiten esta herramienta aquí.");
                self.finish_tool(session, &call.id, &outcome);
                return (Verdict::Done, outcome.output);
            }
            Action::Ask => {
                let mut card = announced;
                card["status"] = json!("pending");
                if let Some((old, new)) = &prepared.diff
                    && let Some(path) = &prepared.path
                {
                    card["content"] = json!([{"type": "diff", "path": path.to_string_lossy(),
                                              "oldText": old, "newText": new}]);
                }
                if !self.ask(session, card, inbox) {
                    let outcome = Outcome::failed("El usuario rechazó esta herramienta.");
                    self.finish_tool(session, &call.id, &outcome);
                    return (Verdict::Rejected, outcome.output);
                }
            }
            Action::Allow => {}
        }
        let outcome = tools::run(cwd, &call.name, &args, &self.cancelled);
        self.finish_tool(session, &call.id, &outcome);
        (Verdict::Done, outcome.output)
    }

    /// Una herramienta que no llegó a empezar: se anuncia y se cierra a la vez.
    fn report(
        &self,
        session: &str,
        call: &str,
        name: &str,
        kind: &str,
        args: &Value,
        outcome: &Outcome,
    ) {
        self.update(
            session,
            json!({"sessionUpdate": "tool_call", "toolCallId": call, "name": name, "title": name,
                   "kind": kind, "status": "in_progress", "rawInput": args}),
        );
        self.finish_tool(session, call, outcome);
    }

    fn finish_tool(&self, session: &str, call: &str, outcome: &Outcome) {
        let mut metadata = json!({});
        if let Some(exit) = outcome.exit {
            metadata["exit"] = json!(exit);
        }
        self.update(
            session,
            json!({
                "sessionUpdate": "tool_call_update", "toolCallId": call,
                "status": if outcome.ok { "completed" } else { "failed" },
                "content": [{"type": "content", "content": {"type": "text", "text": outcome.output}}],
                "rawOutput": {"metadata": metadata},
            }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_user_message_carries_text_and_images() {
        assert_eq!(
            user_content(&[json!({"type": "text", "text": "hola"})]),
            json!("hola")
        );
        let with_image = user_content(&[
            json!({"type": "text", "text": "mira"}),
            json!({"type": "image", "mimeType": "image/png", "data": "AAA"}),
        ]);
        assert_eq!(with_image[0], json!({"type": "text", "text": "mira"}));
        assert_eq!(
            with_image[1]["image_url"]["url"],
            "data:image/png;base64,AAA"
        );
    }

    #[test]
    fn repo_instructions_are_read_from_agents_md_first() {
        let dir = tempfile::tempdir().expect("carpeta");
        assert!(repo_instructions(dir.path()).is_none());
        fs::write(dir.path().join("CLAUDE.md"), "c").expect("escribir");
        fs::write(dir.path().join("AGENTS.md"), "a").expect("escribir");
        assert_eq!(
            repo_instructions(dir.path()),
            Some(("AGENTS.md".to_owned(), "a".to_owned()))
        );
    }
}
