//! Las terminales del espacio y la TUI de cada conversación (Q15). Viven en el núcleo, sobre ConPTY: con la
//! ventana cerrada siguen, y al volver se recupera su última salida.
//!
//! Es una terminal normal, bajo la autoridad del usuario: lo que se escribe aquí no pasa por las concesiones.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use af_core::ipc::{
    Command, CommandResult, CoreEvent, ErrorCode, TerminalId, TerminalInfo, TerminalKind,
    TerminalState,
};
use af_core::model::{ConversacionId, EspacioId, EstadoConfig};
use af_process::env::EnvExclusion;
use af_process::{
    EnvAdditions, EnvSpec, Executable, IoMode, Labels, ProcessEvent, ProcessHandle, ProcessSpec,
    StdinMode, TargetOs,
};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use tokio::sync::{mpsc, oneshot};

use crate::{Actor, Message, StdinOp, internal, stdin_writer};

/// Lo que se guarda de la salida de cada terminal.
const SCROLLBACK: usize = 256 * 1024;
const MAX_TERMINALS: usize = 32;

/// Una terminal abierta.
pub(crate) struct LiveTerminal {
    pub info: TerminalInfo,
    /// Falta si ya terminó.
    handle: Option<ProcessHandle>,
    stdin: Option<mpsc::UnboundedSender<StdinOp>>,
    output: VecDeque<u8>,
}

/// Lo que hace falta para abrir una terminal.
pub(crate) struct OpenRequest {
    pub espacio: EspacioId,
    pub titulo: String,
    pub kind: TerminalKind,
    pub aviso: Option<String>,
    /// El id de la acción del proyecto que corre en ella, si es una.
    pub accion: Option<String>,
    pub executable: Executable,
    pub args: Vec<std::ffi::OsString>,
    pub env: EnvAdditions,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
}

/// El intérprete de comandos: `AF_SHELL` si está, y si no PowerShell.
pub(crate) fn find_shell(
    config: &Option<(PathBuf, Vec<String>)>,
) -> Option<(Executable, Vec<String>)> {
    if let Some((path, args)) = config {
        return Executable::resolve(path)
            .ok()
            .map(|exe| (exe, args.clone()));
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .flat_map(|dir| ["pwsh.exe", "powershell.exe"].map(|name| dir.join(name)))
        .find(|candidate| candidate.is_file())
        .and_then(|candidate| Executable::resolve(&candidate).ok())
        .map(|exe| (exe, vec!["-NoLogo".to_owned()]))
}

async fn terminal_pump(
    id: TerminalId,
    mut events: mpsc::Receiver<ProcessEvent>,
    messages: mpsc::Sender<Message>,
) {
    while let Some(event) = events.recv().await {
        let message = match event {
            ProcessEvent::PtyOutput(chunk) => Message::TerminalChunk {
                id: id.clone(),
                bytes: chunk.into_bytes(),
            },
            ProcessEvent::Exited(exit) => Message::TerminalExited {
                id: id.clone(),
                code: exit.code,
            },
            _ => continue,
        };
        if messages.send(message).await.is_err() {
            return;
        }
    }
}

fn busy(message: String) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::TurnInProgress,
        message,
    }
}

fn unknown() -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::NotFound,
        message: "esa terminal ya no existe".to_owned(),
    }
}

impl Actor {
    pub(crate) fn terminal_infos(&self) -> Vec<TerminalInfo> {
        let mut list: Vec<TerminalInfo> = self
            .terminals
            .values()
            .map(|terminal| terminal.info.clone())
            .collect();
        list.sort_by(|a, b| a.id.0.cmp(&b.id.0));
        list
    }

    /// Mientras su TUI esté abierta, una conversación no acepta mensajes: dos procesos se pisarían.
    pub(crate) fn tui_of(&self, id: &ConversacionId) -> Option<&TerminalInfo> {
        self.terminals.values().map(|terminal| &terminal.info).find(|info| {
            info.state == TerminalState::Running
                && matches!(&info.kind, TerminalKind::Tui { conversation, .. } if conversation == id)
        })
    }

    pub(crate) async fn spawn_terminal(&mut self, request: OpenRequest) -> CommandResult {
        if self.terminals.len() >= MAX_TERMINALS {
            return CommandResult::Error {
                code: ErrorCode::SpawnFailed,
                message: "demasiadas terminales abiertas: cierra alguna".to_owned(),
            };
        }
        let mut spec = ProcessSpec::new(request.executable, &request.cwd).args(request.args);
        // Un entorno normal, salvo lo del propio núcleo: su token no es de esta terminal.
        spec.env = EnvSpec::inherit_except(TargetOs::current(), &[EnvExclusion::Prefix("AF_")])
            .plus(request.env.set("TERM", "xterm-256color"))
            .build();
        spec.stdin = StdinMode::Piped;
        spec.io = IoMode::Pty {
            cols: request.cols,
            rows: request.rows,
        };
        let id = TerminalId(self.next_id("t"));
        let labels = Labels::new().with("terminal", id.0.clone());
        let mut handle = match self.supervisor.spawn(spec, labels).await {
            Ok(handle) => handle,
            Err(error) => {
                return CommandResult::Error {
                    code: ErrorCode::SpawnFailed,
                    message: format!("no se pudo abrir la terminal: {error}"),
                };
            }
        };
        tokio::spawn(terminal_pump(
            id.clone(),
            handle.events(),
            self.messages.clone(),
        ));
        let stdin = handle.stdin().map(stdin_writer);
        let info = TerminalInfo {
            id: id.clone(),
            espacio: request.espacio,
            titulo: request.titulo,
            kind: request.kind,
            state: TerminalState::Running,
            aviso: request.aviso,
            accion: request.accion,
        };
        self.terminals.insert(
            id,
            LiveTerminal {
                info: info.clone(),
                handle: Some(handle),
                stdin,
                output: VecDeque::new(),
            },
        );
        self.emit(CoreEvent::TerminalChanged { info: info.clone() });
        CommandResult::Terminal { info }
    }

    /// Una terminal normal, en una carpeta del espacio.
    pub(crate) async fn open_terminal(
        &mut self,
        espacio: EspacioId,
        cwd: String,
        cols: u16,
        rows: u16,
    ) -> CommandResult {
        let Some((executable, args)) = find_shell(&self.config.shell) else {
            return CommandResult::Error {
                code: ErrorCode::SpawnFailed,
                message: "no se encontró PowerShell".to_owned(),
            };
        };
        if !Path::new(&cwd).is_dir() {
            return CommandResult::Error {
                code: ErrorCode::InvalidFolder,
                message: format!("{cwd} no es una carpeta"),
            };
        }
        self.spawn_terminal(OpenRequest {
            espacio,
            titulo: "Terminal".to_owned(),
            kind: TerminalKind::Shell,
            aviso: None,
            accion: None,
            executable,
            args: args.iter().map(Into::into).collect(),
            env: EnvAdditions::new(),
            cwd,
            cols,
            rows,
        })
        .await
    }

    /// Localizar una CLI puede tardar, sobre todo en WSL: no debe parar al actor.
    pub(crate) fn open_tui(
        &mut self,
        id: ConversacionId,
        cols: u16,
        rows: u16,
        reply: oneshot::Sender<CommandResult>,
    ) {
        let Some(state) = self.conversations.get(&id) else {
            let _ = reply.send(CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            });
            return;
        };
        // La única condición: que esta conversación no tenga un turno en curso (Q15).
        if state.info.turn.is_busy() {
            let _ = reply.send(busy(
                "Esta conversación tiene un turno en curso: detenlo para abrir su terminal."
                    .to_owned(),
            ));
            return;
        }
        if let Some(open) = self.tui_of(&id) {
            let _ = reply.send(CommandResult::Terminal { info: open.clone() });
            return;
        }
        let provider = state.info.conversacion.agente.clone();
        let located = Arc::clone(self.located.entry(provider.clone()).or_default());
        let donde = self.place_of(&provider);
        let registry = Arc::clone(&self.registry);
        let messages = self.messages.clone();
        tokio::spawn(async move {
            let executable = match registry.get(&provider) {
                Some(manifest) => located
                    .get_or_try_init(|| af_providers::locate::locate(manifest, &donde))
                    .await
                    .cloned()
                    .map_err(|error| error.to_string()),
                None => Err(format!("El proveedor {provider} ya no está disponible.")),
            };
            let _ = messages
                .send(Message::TuiLocated {
                    conversation: id,
                    executable,
                    cols,
                    rows,
                    reply,
                })
                .await;
        });
    }

    pub(crate) async fn tui_located(
        &mut self,
        id: ConversacionId,
        executable: Result<Executable, String>,
        cols: u16,
        rows: u16,
    ) -> CommandResult {
        let executable = match executable {
            Ok(executable) => executable,
            Err(message) => {
                return CommandResult::Error {
                    code: ErrorCode::ProviderMissing,
                    message,
                };
            }
        };
        let Some(manifest) = self.manifest_of(&id) else {
            return internal("sin proveedor");
        };
        let Some(state) = self.conversations.get(&id) else {
            return internal("la conversación desapareció");
        };
        // Pudo empezar un turno mientras se localizaba.
        if state.info.turn.is_busy() {
            return busy(
                "Esta conversación tiene un turno en curso: detenlo para abrir su terminal."
                    .to_owned(),
            );
        }
        let Some(root) = state.info.conversacion.raices.first() else {
            return internal("sin carpeta");
        };
        let cwd = root.ruta.clone();
        let repo_settings = matches!(
            root.estado_config,
            EstadoConfig::SinConfiguracion | EstadoConfig::Cargada
        );
        let session = state.provider_session.clone();
        let espacio = state.info.conversacion.espacio.clone();
        let state_dir = self.state_dir_of(&manifest, &id);
        let plan =
            af_providers::tui::plan_tui(&manifest, session.as_deref(), &state_dir, repo_settings);
        let plan = match plan {
            Ok(Some(plan)) => plan,
            Ok(None) => {
                return CommandResult::Error {
                    code: ErrorCode::BadRequest,
                    message: format!("{} no tiene terminal propia.", manifest.nombre),
                };
            }
            Err(error) => return internal(&error.to_string()),
        };
        // La terminal también reanuda: al cambiar de sitio, la sesión de Claude se lleva antes de abrirla.
        if manifest.familia == af_providers::Familia::ClaudeStreamJson {
            let place = crate::session_files::place_key(&executable);
            if self
                .session_place
                .get(&id)
                .is_none_or(|known| known != &place)
            {
                let synced = if let Some(session) = session.as_deref() {
                    let visible_cwd = match executable.wsl() {
                        Some(target) => target.linux_path(Path::new(&cwd)).map_or_else(
                            |_| cwd.clone(),
                            |path| path.to_string_lossy().into_owned(),
                        ),
                        None => cwd.clone(),
                    };
                    let distros = if executable.wsl().is_none() {
                        if self.providers.distros.is_empty() {
                            af_providers::wsl::distros().await
                        } else {
                            self.providers.distros.clone()
                        }
                    } else {
                        Vec::new()
                    };
                    crate::session_files::sync_claude_session(
                        &executable,
                        &visible_cwd,
                        session,
                        &distros,
                    )
                    .await
                } else {
                    true
                };
                if synced {
                    self.session_place.insert(id.clone(), place);
                }
            }
        }
        if manifest.familia != af_providers::Familia::ClaudeStreamJson
            && let Err(error) = std::fs::create_dir_all(&state_dir)
        {
            return internal(&error.to_string());
        }
        let aviso = (!plan.resumed).then(|| {
            format!(
                "{} abre sin reanudar: esta conversación aún no tiene una sesión suya.",
                manifest.nombre
            )
        });
        self.spawn_terminal(OpenRequest {
            espacio,
            titulo: manifest.nombre.clone(),
            kind: TerminalKind::Tui {
                conversation: id,
                provider: manifest.id.clone(),
                resumed: plan.resumed,
            },
            aviso,
            accion: None,
            executable,
            args: plan.args,
            env: plan.env,
            cwd,
            cols,
            rows,
        })
        .await
    }

    pub(crate) fn on_terminal_chunk(&mut self, id: &TerminalId, bytes: &[u8]) {
        let Some(terminal) = self.terminals.get_mut(id) else {
            return;
        };
        terminal.output.extend(bytes);
        let excess = terminal.output.len().saturating_sub(SCROLLBACK);
        terminal.output.drain(..excess);
        self.emit(CoreEvent::TerminalOutput {
            terminal: id.clone(),
            data: STANDARD.encode(bytes),
        });
    }

    pub(crate) fn on_terminal_exited(&mut self, id: &TerminalId, code: Option<i32>) {
        let Some(terminal) = self.terminals.get_mut(id) else {
            return;
        };
        terminal.info.state = TerminalState::Exited { code };
        terminal.handle = None;
        terminal.stdin = None;
        let info = terminal.info.clone();
        self.emit(CoreEvent::TerminalChanged { info: info.clone() });
        self.note_tui_closed(&info);
    }

    /// Lo que pasó en la terminal no está en el transcript, y hay que decirlo.
    fn note_tui_closed(&mut self, info: &TerminalInfo) {
        if let TerminalKind::Tui {
            conversation,
            provider,
            resumed,
        } = &info.kind
        {
            let name = self.agent_name(provider);
            let texto = if *resumed {
                format!(
                    "Se cerró la terminal de {name}. Lo que hiciste allí no se ve aquí, pero {name} lo recuerda."
                )
            } else {
                format!(
                    "Se cerró la terminal de {name}. Lo que hiciste allí no continúa esta conversación."
                )
            };
            self.add_notice(conversation, provider, texto);
        }
    }

    pub(crate) fn terminal_command(&mut self, command: Command) -> CommandResult {
        match command {
            Command::TerminalInput { terminal, data } => {
                let Some(live) = self.terminals.get(&terminal) else {
                    return unknown();
                };
                if let Some(stdin) = &live.stdin {
                    let _ = stdin.send(StdinOp::Write(data.into_bytes()));
                }
                CommandResult::Done
            }
            Command::GetTerminalOutput { terminal } => {
                let Some(live) = self.terminals.get(&terminal) else {
                    return unknown();
                };
                let bytes: Vec<u8> = live.output.iter().copied().collect();
                CommandResult::TerminalOutput {
                    data: STANDARD.encode(bytes),
                }
            }
            Command::CloseTerminal { terminal } => {
                let Some(mut live) = self.terminals.remove(&terminal) else {
                    return unknown();
                };
                let running = live.info.state == TerminalState::Running;
                if let Some(handle) = live.handle.take() {
                    handle.kill();
                }
                self.emit(CoreEvent::TerminalRemoved { id: terminal });
                if running {
                    self.note_tui_closed(&live.info);
                }
                CommandResult::Done
            }
            _ => internal("no es una orden de terminal"),
        }
    }

    pub(crate) async fn resize_terminal(
        &mut self,
        id: &TerminalId,
        cols: u16,
        rows: u16,
    ) -> CommandResult {
        let Some(live) = self.terminals.get(id) else {
            return unknown();
        };
        let Some(handle) = &live.handle else {
            return CommandResult::Done;
        };
        match handle.resize_pty(cols, rows).await {
            Ok(()) => CommandResult::Done,
            Err(error) => CommandResult::Error {
                code: ErrorCode::BadRequest,
                message: error.to_string(),
            },
        }
    }
}

/// Solo para que `HashMap` no aparezca en la firma del actor.
pub(crate) type Terminals = HashMap<TerminalId, LiveTerminal>;
