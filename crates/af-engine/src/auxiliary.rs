//! Turnos auxiliares: una sola vuelta de una CLI, sin conversación, sin herramientas y en una carpeta
//! vacía, para que un modelo barato escriba un texto corto. Sin modelo auxiliar elegido no se lanza
//! ninguno. Un turno auxiliar no reserva carpetas, no avisa, no aparece en el Inbox y no guarda
//! mensajes: su consumo solo va al registro.

use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use af_core::agent::AgentEvent;
use af_core::ipc::{CommandResult, CoreEvent, ErrorCode};
use af_core::model::{ConversacionId, MensajeId, ModeloAuxiliar, ModoPermisos, RaizId};
use af_process::{
    EnvSpec, Executable, Labels, ProcessEvent, ProcessHandle, ProcessSpec, StdinMode, TargetOs,
};
use af_providers::{Action, Denials, Driver, Familia, Outcome, TurnSpec};
use tokio::sync::{mpsc, oneshot};

use crate::{Actor, Message, STOP_GRACE, StdinOp, internal, stdin_writer};

const AUX_KEY: &str = "modelo_auxiliar";
const AUX_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_AUX_JOBS: usize = 2;
const MAX_AUX_PROMPT_CHARS: usize = 60_000;
const MAX_AUX_REPLY_CHARS: usize = 20_000;
/// Va delante de todo encargo auxiliar.
const AUX_PREAMBLE: &str = "Responde solo con el texto que se te pide. No uses herramientas, no leas ni escribas archivos y no hagas preguntas.\n\n";

/// Para qué se pidió un turno auxiliar. Cada fase que lo use añade aquí su variante.
pub(crate) enum AuxPurpose {
    /// `Command::AskAuxiliary`: la respuesta vuelve a quien preguntó.
    Ask {
        reply: oneshot::Sender<CommandResult>,
    },
    /// El título de una conversación.
    Title { conversation: ConversacionId },
    /// El veredicto del auditor sobre el objetivo de una conversación. `creado_ms` distingue ese objetivo
    /// de otro fijado después.
    GoalAudit {
        conversation: ConversacionId,
        creado_ms: u64,
    },
    /// La sugerencia de mensaje de commit para lo preparado.
    CommitMessage {
        reply: oneshot::Sender<CommandResult>,
    },
    /// El resumen y la sugerencia tras el turno.
    Recap {
        conversation: ConversacionId,
        message: MensajeId,
    },
    /// Recorrido guiado de cambios de una raíz.
    Walkthrough {
        conversation: ConversacionId,
        root: RaizId,
        huella: String,
        longitud: u32,
        diff: String,
        reply: oneshot::Sender<CommandResult>,
    },
}

/// Un turno auxiliar en marcha o esperando sitio.
pub(crate) struct AuxJob {
    purpose: AuxPurpose,
    prompt: String,
    driver: Option<Driver>,
    handle: Option<ProcessHandle>,
    stdin: Option<mpsc::UnboundedSender<StdinOp>>,
    /// Lo que ha escrito el modelo hasta ahora.
    text: String,
    /// El texto final, si el driver lo dio.
    final_text: Option<String>,
    deadline: Instant,
}

/// El estado de los turnos auxiliares.
#[derive(Default)]
pub(crate) struct Auxiliary {
    pub modelo: Option<ModeloAuxiliar>,
    running: HashMap<u64, AuxJob>,
    waiting: VecDeque<(u64, AuxJob)>,
    next: u64,
}

/// Recorta un texto a un número de caracteres, sin partir ninguno.
fn cut_chars(text: &mut String, max: usize) {
    if let Some((end, _)) = text.char_indices().nth(max) {
        text.truncate(end);
    }
}

impl Actor {
    /// Lee el modelo auxiliar guardado.
    pub(crate) fn load_auxiliary(&mut self) {
        self.auxiliary.modelo = self.read_json(AUX_KEY);
    }

    /// Elige con qué se hacen los turnos auxiliares. Sin valor, se borra la elección.
    pub(crate) fn set_auxiliary_model(
        &mut self,
        auxiliar: Option<ModeloAuxiliar>,
    ) -> CommandResult {
        let auxiliar = match auxiliar {
            Some(mut modelo) => {
                let Some(manifest) = self.registry.get(&modelo.agente) else {
                    return CommandResult::Error {
                        code: ErrorCode::BadRequest,
                        message: format!("No existe la CLI {}.", modelo.agente),
                    };
                };
                if manifest.familia == Familia::HeadlessNdjson {
                    return CommandResult::Error {
                        code: ErrorCode::BadRequest,
                        message: "Agy no puede ser el modelo auxiliar".to_owned(),
                    };
                }
                modelo.modelo = modelo.modelo.filter(|nombre| !nombre.is_empty());
                if let Err(error) = self.write_json(AUX_KEY, &modelo) {
                    return internal(&error);
                }
                Some(modelo)
            }
            None => {
                if let Err(error) = self.storage.set_setting(AUX_KEY, None) {
                    return internal(&error.to_string());
                }
                None
            }
        };
        self.auxiliary.modelo.clone_from(&auxiliar);
        self.emit(CoreEvent::AuxiliaryChanged { auxiliar });
        CommandResult::Done
    }

    /// Hay modelo auxiliar elegido y su CLI existe.
    pub(crate) fn aux_available(&self) -> bool {
        self.auxiliary
            .modelo
            .as_ref()
            .is_some_and(|modelo| self.registry.get(&modelo.agente).is_some())
    }

    /// Pide un turno auxiliar. Devuelve `false`, sin hacer nada más, si no hay modelo auxiliar.
    pub(crate) fn request_aux(&mut self, purpose: AuxPurpose, prompt: String) -> bool {
        if !self.aux_available() {
            return false;
        }
        let mut prompt = prompt;
        cut_chars(&mut prompt, MAX_AUX_PROMPT_CHARS);
        let job = AuxJob {
            purpose,
            prompt,
            driver: None,
            handle: None,
            stdin: None,
            text: String::new(),
            final_text: None,
            deadline: Instant::now() + AUX_TIMEOUT,
        };
        self.auxiliary.next += 1;
        let id = self.auxiliary.next;
        if self.auxiliary.running.len() < MAX_AUX_JOBS {
            self.start_aux(id, job);
        } else {
            self.auxiliary.waiting.push_back((id, job));
        }
        true
    }

    /// Lo pone en marcha: localizar la CLI puede tardar, así que se hace fuera del actor.
    fn start_aux(&mut self, id: u64, mut job: AuxJob) {
        // El plazo cuenta desde que tiene sitio, no desde que se pidió.
        job.deadline = Instant::now() + AUX_TIMEOUT;
        self.auxiliary.running.insert(id, job);
        let Some(agent) = self
            .auxiliary
            .modelo
            .as_ref()
            .map(|modelo| modelo.agente.clone())
        else {
            self.finish_aux(id, Err("no hay modelo auxiliar".to_owned()));
            return;
        };
        let located = Arc::clone(self.located.entry(agent.clone()).or_default());
        let donde = self.place_of(&agent);
        let registry = Arc::clone(&self.registry);
        let messages = self.messages.clone();
        tokio::spawn(async move {
            let executable = match registry.get(&agent) {
                Some(manifest) => located
                    .get_or_try_init(|| af_providers::locate::locate(manifest, &donde))
                    .await
                    .cloned()
                    .map_err(|error| error.to_string()),
                None => Err(format!("El proveedor {agent} ya no está disponible.")),
            };
            let _ = messages
                .send(Message::AuxReady {
                    job: id,
                    executable,
                })
                .await;
        });
    }

    /// Con la CLI localizada, lanza el proceso del turno auxiliar.
    pub(crate) async fn on_aux_ready(&mut self, job: u64, executable: Result<Executable, String>) {
        if !self.auxiliary.running.contains_key(&job) {
            return;
        }
        let executable = match executable {
            Ok(executable) => executable,
            Err(message) => {
                self.finish_aux(job, Err(message));
                return;
            }
        };
        let Some(modelo) = self.auxiliary.modelo.clone() else {
            self.finish_aux(job, Err("no hay modelo auxiliar".to_owned()));
            return;
        };
        let Some(manifest) = self.registry.get(&modelo.agente).cloned() else {
            self.finish_aux(
                job,
                Err(format!(
                    "El proveedor {} ya no está disponible.",
                    modelo.agente
                )),
            );
            return;
        };
        let cwd = self.config.data_dir.join("auxiliar");
        if let Err(error) = std::fs::create_dir_all(&cwd) {
            self.finish_aux(job, Err(error.to_string()));
            return;
        }
        let state_dir = self.state_dir_of(&manifest, &ConversacionId("auxiliar".to_owned()));
        if manifest.familia != Familia::ClaudeStreamJson
            && let Err(error) = std::fs::create_dir_all(&state_dir)
        {
            self.finish_aux(job, Err(error.to_string()));
            return;
        }
        // Como `visible_cwd` en `start_turn`: en WSL, la CLI ve la carpeta con su ruta de Linux.
        let windows_cwd = cwd.to_string_lossy().into_owned();
        let visible_cwd = match executable.wsl() {
            Some(target) => target.linux_path(Path::new(&windows_cwd)).map_or_else(
                |_| windows_cwd.clone(),
                |linux| linux.to_string_lossy().into_owned(),
            ),
            None => windows_cwd.clone(),
        };
        let prompt = self
            .auxiliary
            .running
            .get_mut(&job)
            .map(|running| std::mem::take(&mut running.prompt))
            .unwrap_or_default();
        let api_key = self.api_key(&manifest.id);
        // El turno auxiliar no tiene proyecto: lleva los argumentos globales guardados (PP-12). Si
        // lo guardado ya no vale, el trabajo falla con el motivo en vez de lanzarse sin ellos.
        let extra_args = match self.global_extra_args(&manifest) {
            Ok(args) => args,
            Err(message) => {
                self.finish_aux(job, Err(message));
                return;
            }
        };
        let plan = af_providers::plan_turn(TurnSpec {
            manifest: &manifest,
            mode: ModoPermisos::SoloLectura,
            preset: None,
            session_agent: None,
            model: modelo.modelo.as_deref(),
            effort: None,
            resume: None,
            prompt: format!("{AUX_PREAMBLE}{prompt}"),
            attachments: Vec::new(),
            cwd: &visible_cwd,
            add_dirs: &[],
            bridge: None,
            extra_mcp: &[],
            disallowed: &[],
            no_subagents: false,
            denials: &Denials::default(),
            max_budget_usd: None,
            repo_settings: false,
            repo_mcp: false,
            operation: af_providers::codex::CodexOperation::Prompt,
            native_skills: Vec::new(),
            state_dir: &state_dir,
            api_key: api_key.as_deref(),
            extra_args: &extra_args,
        });
        let plan = match plan {
            Ok(plan) => plan,
            Err(error) => {
                self.finish_aux(job, Err(error.to_string()));
                return;
            }
        };
        let mut spec = ProcessSpec::new(executable, cwd).args(plan.args);
        spec.env = EnvSpec::allowlist(TargetOs::current())
            .plus(plan.env)
            .build();
        spec.stdin = StdinMode::Piped;
        let labels = Labels::new().with("auxiliar", job.to_string());
        let mut handle = match self.supervisor.spawn(spec, labels).await {
            Ok(handle) => handle,
            Err(error) => {
                self.finish_aux(
                    job,
                    Err(format!("no se pudo lanzar {}: {error}", manifest.nombre)),
                );
                return;
            }
        };
        tokio::spawn(aux_pump(job, handle.events(), self.messages.clone()));
        let stdin = handle.stdin();
        let Some(running) = self.auxiliary.running.get_mut(&job) else {
            return;
        };
        running.handle = Some(handle);
        running.stdin = stdin.map(stdin_writer);
        let mut driver = plan.driver;
        let actions = driver.start();
        running.driver = Some(driver);
        self.apply_aux_actions(job, actions);
    }

    /// Una línea de la salida del proceso.
    pub(crate) fn on_aux_line(&mut self, job: u64, line: &[u8]) {
        let Some(driver) = self
            .auxiliary
            .running
            .get_mut(&job)
            .and_then(|running| running.driver.as_mut())
        else {
            return;
        };
        let actions = driver.on_line(line);
        self.apply_aux_actions(job, actions);
    }

    /// Hace lo que pide el driver, en orden. Lo que pregunta se rechaza al momento.
    fn apply_aux_actions(&mut self, job: u64, actions: Vec<Action>) {
        let Some(running) = self.auxiliary.running.get_mut(&job) else {
            return;
        };
        let mut pending: VecDeque<Action> = actions.into();
        while let Some(action) = pending.pop_front() {
            match action {
                Action::Write(bytes) => {
                    if let Some(stdin) = &running.stdin {
                        let _ = stdin.send(StdinOp::Write(bytes));
                    }
                }
                Action::CloseStdin => {
                    if let Some(stdin) = &running.stdin {
                        let _ = stdin.send(StdinOp::Close);
                    }
                }
                Action::Stop => {
                    if let Some(handle) = &running.handle {
                        handle.cancel(STOP_GRACE);
                    }
                }
                Action::Ask { key, .. } => {
                    if let Some(driver) = running.driver.as_mut() {
                        let answer = driver.answer(
                            &key,
                            false,
                            Some("El turno auxiliar no usa herramientas."),
                        );
                        // Lo que responda va antes que lo que quedaba.
                        for action in answer.into_iter().rev() {
                            pending.push_front(action);
                        }
                    }
                }
                Action::Event(event) => match event {
                    AgentEvent::TextDelta { text } => running.text.push_str(&text),
                    AgentEvent::Message { text } => {
                        if running.text.is_empty() {
                            running.text = text;
                        }
                    }
                    AgentEvent::TurnCompleted { final_text, .. } => {
                        if final_text.is_some() {
                            running.final_text = final_text;
                        }
                    }
                    AgentEvent::Usage {
                        input_tokens,
                        output_tokens,
                        cost_micro_usd,
                        ..
                    } => {
                        tracing::info!(
                            job,
                            input_tokens,
                            output_tokens,
                            cost_micro_usd,
                            "consumo del turno auxiliar"
                        );
                    }
                    _ => {}
                },
            }
        }
    }

    /// El proceso terminó: el resultado sale de lo que dijo el driver.
    pub(crate) fn on_aux_exited(&mut self, job: u64) {
        let Some(running) = self.auxiliary.running.get_mut(&job) else {
            return;
        };
        let result = match running.driver.as_ref().and_then(Driver::outcome) {
            Some(Outcome::Success) => {
                let mut text = running
                    .final_text
                    .take()
                    .unwrap_or_else(|| std::mem::take(&mut running.text))
                    .trim()
                    .to_owned();
                cut_chars(&mut text, MAX_AUX_REPLY_CHARS);
                if text.is_empty() {
                    Err("el modelo auxiliar no respondió".to_owned())
                } else {
                    Ok(text)
                }
            }
            Some(Outcome::Failed { message, .. }) => Err(message.clone()),
            None => Err("el turno auxiliar terminó sin responder".to_owned()),
        };
        self.finish_aux(job, result);
    }

    /// Hay turnos auxiliares en marcha o esperando.
    pub(crate) fn has_aux_jobs(&self) -> bool {
        !self.auxiliary.running.is_empty() || !self.auxiliary.waiting.is_empty()
    }

    /// Cancela los turnos auxiliares que pasaron su plazo.
    pub(crate) fn check_aux_deadlines(&mut self) {
        let now = Instant::now();
        let expired: Vec<u64> = self
            .auxiliary
            .running
            .iter()
            .filter(|(_, running)| running.deadline <= now)
            .map(|(id, _)| *id)
            .collect();
        for job in expired {
            // Soltar el `handle` mata su árbol de procesos.
            if let Some(running) = self.auxiliary.running.get_mut(&job) {
                running.handle = None;
            }
            self.finish_aux(job, Err("el turno auxiliar tardó demasiado".to_owned()));
        }
    }

    /// Lo saca de los que están en marcha, arranca el siguiente que espera y reparte el resultado.
    fn finish_aux(&mut self, job: u64, result: Result<String, String>) {
        let Some(finished) = self.auxiliary.running.remove(&job) else {
            return;
        };
        if self.auxiliary.running.len() < MAX_AUX_JOBS
            && let Some((next, waiting)) = self.auxiliary.waiting.pop_front()
        {
            self.start_aux(next, waiting);
        }
        match &result {
            Ok(text) => tracing::info!(job, chars = text.chars().count(), "turno auxiliar"),
            Err(error) => tracing::info!(job, %error, "turno auxiliar fallido"),
        }
        self.on_aux_done(finished.purpose, result);
    }

    /// Reparte el resultado según el propósito. Las fases posteriores añaden brazos aquí.
    fn on_aux_done(&mut self, purpose: AuxPurpose, result: Result<String, String>) {
        match purpose {
            AuxPurpose::Ask { reply } => {
                let _ = reply.send(match result {
                    Ok(texto) => CommandResult::AuxiliaryReply { texto },
                    Err(message) => CommandResult::Error {
                        code: ErrorCode::Internal,
                        message,
                    },
                });
            }
            AuxPurpose::Title { conversation } => self.apply_title(&conversation, result),
            AuxPurpose::GoalAudit {
                conversation,
                creado_ms,
            } => self.on_goal_audit(&conversation, creado_ms, result),
            AuxPurpose::CommitMessage { reply } => {
                let _ = reply.send(match result {
                    Ok(texto) => {
                        let cleaned = crate::git_panel::clean_commit_message(&texto);
                        if cleaned.is_empty() {
                            CommandResult::Error {
                                code: ErrorCode::Internal,
                                message: "El modelo no devolvió ningún mensaje.".to_owned(),
                            }
                        } else {
                            CommandResult::AuxiliaryReply { texto: cleaned }
                        }
                    }
                    Err(mensaje) => CommandResult::Error {
                        code: ErrorCode::Internal,
                        message: mensaje,
                    },
                });
            }
            AuxPurpose::Recap {
                conversation,
                message,
            } => self.apply_recap(&conversation, &message, result),
            AuxPurpose::Walkthrough {
                conversation,
                root,
                huella,
                longitud,
                diff,
                reply,
            } => {
                let _ = reply.send(match result {
                    Ok(text) => match crate::walkthrough::parse_walkthrough(&text, &diff) {
                        Ok(recorrido) => {
                            match serde_json::to_string(&recorrido) {
                                Ok(serialized) => {
                                    let (agente, modelo) = self
                                        .auxiliary
                                        .modelo
                                        .as_ref()
                                        .map(|m| (m.agente.clone(), m.modelo.clone()))
                                        .unwrap_or_else(|| (String::new(), None));
                                    let guardado = af_storage::RecorridoGuardado {
                                        huella,
                                        longitud,
                                        agente,
                                        modelo,
                                        recorrido: serialized,
                                        generado_ms: crate::now_ms(),
                                    };
                                    if let Err(error) = self.storage.save_walkthrough(
                                        &conversation,
                                        &root,
                                        &guardado,
                                    ) {
                                        tracing::error!(%error, "error al guardar el recorrido");
                                    }
                                    if let Err(error) = self.storage.prune_walkthroughs(50) {
                                        tracing::error!(%error, "error al podar recorridos viejos");
                                    }
                                }
                                Err(error) => {
                                    tracing::error!(%error, "error al serializar el recorrido");
                                }
                            }
                            CommandResult::Walkthrough {
                                recorrido: Some(recorrido),
                            }
                        }
                        Err(motivo) => CommandResult::Error {
                            code: ErrorCode::Internal,
                            message: format!("El modelo no devolvió un recorrido válido: {motivo}"),
                        },
                    },
                    Err(mensaje) => CommandResult::Error {
                        code: ErrorCode::Internal,
                        message: mensaje,
                    },
                });
            }
        }
    }
}

/// Reenvía el proceso de un turno auxiliar al actor. Si el canal se llena, frena al proceso.
async fn aux_pump(
    job: u64,
    mut events: mpsc::Receiver<ProcessEvent>,
    messages: mpsc::Sender<Message>,
) {
    while let Some(event) = events.recv().await {
        let message = match event {
            ProcessEvent::Stdout(line) => Message::AuxLine {
                job,
                line: line.into_bytes(),
            },
            ProcessEvent::Exited(_) => Message::AuxExited { job },
            _ => continue,
        };
        if messages.send(message).await.is_err() {
            return;
        }
    }
}
