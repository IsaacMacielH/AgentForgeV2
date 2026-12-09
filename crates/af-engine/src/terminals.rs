//! Las terminales del espacio y la TUI de cada conversación (Q15). Viven en el núcleo, sobre ConPTY: con la
//! ventana cerrada siguen, y al volver se recupera su última salida.
//!
//! Es una terminal normal, bajo la autoridad del usuario: lo que se escribe aquí no pasa por las concesiones.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use af_core::ipc::{
    Command, CommandResult, CoreEvent, ErrorCode, TerminalId, TerminalInfo, TerminalKind,
    TerminalState,
};
use af_core::model::{Autor, ConversacionId, EspacioId, EstadoConfig, Mensaje, MensajeId, Parte};
use af_process::env::EnvExclusion;
use af_process::{
    EnvAdditions, EnvSpec, Executable, IoMode, Labels, ProcessEvent, ProcessHandle, ProcessSpec,
    StdinMode, TargetOs,
};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use tokio::sync::{mpsc, oneshot};

use crate::tui_sync::{ImportedTurn, SyncSource, TuiSyncState};
use crate::{Actor, Message, StdinOp, internal, now_ms, stdin_writer};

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
    /// Lo que releer al cerrar esta TUI si era reanudada (PP-08). Se toma una sola vez.
    sync_state: Option<TuiSyncState>,
    /// Si este cierre ya disparó su sincronización o su aviso.
    sync_started: bool,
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
    /// La orden preparada para el panel de esta terminal, si la hay (PP-08). No se escribe al ConPTY.
    pub orden_sugerida: Option<String>,
    /// El estado de sincronización al cerrar, para una TUI reanuda de Claude o Codex (PP-08).
    pub sync_state: Option<TuiSyncState>,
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
            orden_sugerida: request.orden_sugerida,
        };
        self.terminals.insert(
            id,
            LiveTerminal {
                info: info.clone(),
                handle: Some(handle),
                stdin,
                output: VecDeque::new(),
                sync_state: request.sync_state,
                sync_started: false,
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
            orden_sugerida: None,
            sync_state: None,
        })
        .await
    }

    /// Localizar una CLI puede tardar, sobre todo en WSL: no debe parar al actor.
    pub(crate) fn open_tui(
        &mut self,
        id: ConversacionId,
        cols: u16,
        rows: u16,
        initial_command: Option<String>,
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
        if let Some(open) = self.tui_of(&id).cloned() {
            // Precisión 6: con la TUI ya abierta, la orden solo actualiza la sugerida y se avisa;
            // nada se escribe en el ConPTY (invariante 5: jamás un CR a ciegas).
            if let Some(raw) = &initial_command {
                let orden = crate::tui_sync::sanitize_suggested_command(raw);
                if let Some(live) = self.terminals.get_mut(&open.id) {
                    live.info.orden_sugerida = orden;
                    let updated = live.info.clone();
                    self.emit(CoreEvent::TerminalChanged {
                        info: updated.clone(),
                    });
                    let _ = reply.send(CommandResult::Terminal { info: updated });
                    return;
                }
            }
            let _ = reply.send(CommandResult::Terminal { info: open });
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
                    initial_command,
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
        initial_command: Option<String>,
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
        let visible_cwd = match executable.wsl() {
            Some(target) => target
                .linux_path(Path::new(&cwd))
                .map_or_else(|_| cwd.clone(), |path| path.to_string_lossy().into_owned()),
            None => cwd.clone(),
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
        // PP-08: antes de lanzar, se anota hasta dónde llega el JSONL de esta sesión reanudada;
        // al cerrar se leerá solo lo añadido desde ahí. Y la orden preparada, saneada, sin ejecutar.
        let captured_rollout = session
            .as_deref()
            .and_then(|thread| self.session_paths.get(thread).cloned());
        let sync_state = if plan.resumed {
            Self::prepare_tui_sync(
                &manifest,
                &executable,
                session.as_deref(),
                &visible_cwd,
                captured_rollout.as_deref(),
            )
            .await
        } else {
            None
        };
        let orden_sugerida = initial_command
            .as_deref()
            .and_then(crate::tui_sync::sanitize_suggested_command);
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
            orden_sugerida,
            sync_state,
        })
        .await
    }

    /// Anota el desplazamiento actual del JSONL de una sesión reanudada de Claude o Codex.
    /// Sin archivo claro devuelve None: al cerrar saldrá el aviso honesto de siempre.
    async fn prepare_tui_sync(
        manifest: &af_providers::Manifest,
        executable: &Executable,
        session: Option<&str>,
        visible_cwd: &str,
        captured_rollout: Option<&Path>,
    ) -> Option<TuiSyncState> {
        match manifest.familia {
            af_providers::Familia::ClaudeStreamJson => {
                let session = session?;
                // Precisión 4: en WSL, primero se trae la copia de la distro a Windows y el
                // desplazamiento se anota sobre esa copia.
                if let Some(target) = executable.wsl()
                    && !crate::session_files::bring_claude_session_to_windows(
                        target.distro(),
                        visible_cwd,
                        session,
                    )
                    .await
                {
                    return None;
                }
                let path = crate::session_files::claude_windows_session_path(visible_cwd, session)?;
                let offset = crate::tui_sync::offset_of(&path)?;
                Some(TuiSyncState {
                    source: SyncSource::Claude,
                    path,
                    offset,
                    claude_distro: executable.wsl().map(|t| t.distro().to_owned()),
                    claude_visible_cwd: visible_cwd.to_owned(),
                    claude_session: session.to_owned(),
                })
            }
            af_providers::Familia::CodexAppServer => {
                // En WSL el rollout vive en la distro, fuera del alcance de este lado: aviso honesto.
                if executable.wsl().is_some() {
                    return None;
                }
                let thread = session?;
                let path = crate::tui_sync::find_codex_rollout(thread, captured_rollout)?;
                let offset = crate::tui_sync::offset_of(&path)?;
                Some(TuiSyncState {
                    source: SyncSource::Codex,
                    path,
                    offset,
                    claude_distro: None,
                    claude_visible_cwd: String::new(),
                    claude_session: String::new(),
                })
            }
            _ => None,
        }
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
        let already = terminal.sync_started;
        terminal.sync_started = true;
        let sync_state = if already {
            None
        } else {
            terminal.sync_state.take()
        };
        let info = terminal.info.clone();
        self.emit(CoreEvent::TerminalChanged { info: info.clone() });
        self.finish_tui_close(&info, sync_state, already);
    }

    /// El texto del aviso honesto al cerrar una TUI sin nada que reimportar.
    fn tui_closed_text(&self, provider: &str, resumed: bool) -> String {
        let name = self.agent_name(provider);
        if resumed {
            format!(
                "Se cerró la terminal de {name}. Lo que hiciste allí no se ve aquí, pero {name} lo recuerda."
            )
        } else {
            format!(
                "Se cerró la terminal de {name}. Lo que hiciste allí no continúa esta conversación."
            )
        }
    }

    /// Lo que pasó en la terminal no está en el transcript, y hay que decirlo.
    fn note_tui_closed(&mut self, info: &TerminalInfo) {
        if let TerminalKind::Tui {
            conversation,
            provider,
            resumed,
        } = &info.kind
        {
            let texto = self.tui_closed_text(provider, *resumed);
            self.add_notice(conversation, provider, texto);
        }
    }

    /// Cierre de una TUI, venga de que el proceso terminó o de CloseTerminal (precisión 2):
    /// una sola vez por TUI. Con estado de sincronización, la relectura va a un spawn y la
    /// conversación queda bloqueada hasta que vuelva o hasta los 3 s (precisión 3).
    fn finish_tui_close(
        &mut self,
        info: &TerminalInfo,
        sync_state: Option<TuiSyncState>,
        already_started: bool,
    ) {
        if already_started {
            return;
        }
        let TerminalKind::Tui {
            conversation,
            provider,
            ..
        } = &info.kind
        else {
            return;
        };
        let Some(sync_state) = sync_state else {
            self.note_tui_closed(info);
            return;
        };
        self.sync_counter += 1;
        let generation = self.sync_counter;
        self.syncing_tui.insert(conversation.clone(), generation);
        let messages = self.messages.clone();
        let watched = conversation.clone();
        let provider = provider.clone();
        let conversation = conversation.clone();
        tokio::spawn(async move {
            let turns = sync_state.load_turns().await;
            let _ = messages
                .send(Message::TuiSynced {
                    conversation,
                    provider,
                    turns,
                    generation,
                })
                .await;
        });
        let released = self.messages.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(3)).await;
            let _ = released
                .send(Message::TuiSyncReleased {
                    conversation: watched,
                    generation,
                })
                .await;
        });
    }

    /// Volvió la relectura de una TUI cerrada: se inserta lo importado con su nota inicial, o el
    /// aviso honesto si no hubo nada nuevo. En ambos casos se desbloquea la conversación.
    pub(crate) fn on_tui_synced(
        &mut self,
        conversation: &ConversacionId,
        provider: &str,
        turns: Option<Vec<ImportedTurn>>,
        generation: u64,
    ) {
        if self.syncing_tui.get(conversation) == Some(&generation) {
            self.syncing_tui.remove(conversation);
        }
        match turns {
            Some(turns) if !turns.is_empty() => {
                self.insert_imported_turns(conversation, provider, &turns);
            }
            _ => {
                let texto = self.tui_closed_text(provider, true);
                self.add_notice(conversation, provider, texto);
            }
        }
    }

    /// Los turnos de la TUI entran como mensajes normales, con una nota inicial discreta.
    /// El parent_id encadena con lo último que haya, así que si un turno nuevo se adelantó a una
    /// respuesta tardía, el árbol sigue siendo válido aunque el orden se resienta (Q19).
    fn insert_imported_turns(
        &mut self,
        conversation: &ConversacionId,
        provider: &str,
        turns: &[ImportedTurn],
    ) {
        let count = turns.len();
        let aviso = if count == 1 {
            "Importado de la sesión en terminal (1 turno).".to_owned()
        } else {
            format!("Importado de la sesión en terminal ({count} turnos).")
        };
        self.add_notice(conversation, provider, aviso);
        for turn in turns {
            if !turn.user_text.trim().is_empty() {
                self.add_imported_message(conversation, Autor::Usuario, turn.user_text.trim());
            }
            if !turn.assistant_text.trim().is_empty() {
                self.add_imported_message(
                    conversation,
                    Autor::Agente {
                        proveedor: provider.to_owned(),
                        modelo: String::new(),
                    },
                    turn.assistant_text.trim(),
                );
            }
        }
    }

    fn add_imported_message(&mut self, conversation: &ConversacionId, autor: Autor, texto: &str) {
        let message = Mensaje {
            id: MensajeId(self.next_id("m")),
            parent_id: self
                .conversations
                .get(conversation)
                .and_then(|state| state.last_message.clone()),
            autor,
            partes: vec![Parte::Text {
                texto: texto.to_owned(),
            }],
            creado_ms: now_ms(),
            uso: None,
        };
        self.save_message(conversation, &message);
        if let Some(state) = self.conversations.get_mut(conversation) {
            state.last_message = Some(message.id.clone());
        }
        self.emit(CoreEvent::MessageChanged {
            conversation: conversation.clone(),
            message,
        });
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
                    let already = live.sync_started;
                    live.sync_started = true;
                    let sync_state = if already {
                        None
                    } else {
                        live.sync_state.take()
                    };
                    let info = live.info.clone();
                    self.finish_tui_close(&info, sync_state, already);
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
