//! Anthill: un coordinador, sus workers y un tablero compartido (`docs/plan/anthill/`).
//!
//! Empieza por las reglas puras del tablero (`board`) y los textos que ven los agentes (`texts`). Las
//! fases posteriores añaden el alta y la baja de miembros, los avisos (`wake`) y el monitor.

pub(crate) mod board;
pub(crate) mod monitor;
pub(crate) mod texts;
pub(crate) mod wake;

use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

use af_core::ipc::{CommandResult, ConversationInfo, CoreEvent, TurnState};
use af_core::model::{
    Autor, Conversacion, ConversacionId, Despertar, Equipo, EquipoAnthill, EstadoConfig,
    EstadoMiembro, FormaTrabajo, Hormiga, Hormiguero, HormigueroId, Mensaje, Miembro, ModeloWorker,
    OrigenRaiz, PapelMiembro, Parte, PostTablero, RaizId, TipoPost, UsoConversacion,
};
use serde_json::{Value, json};

use crate::orchestration::{Role, text_arg, tool_error, tool_result};
use crate::{Actor, ConversationState, internal, now_ms};

/// Las herramientas del grupo `anthill`, que reciben el coordinador y los workers de un hormiguero.
pub(crate) const TOOLS: [&str; 4] = ["anthill", "post_message", "read_board", "anthill_wait"];

/// Los hormigueros vivos del actor, por identificador.
pub(crate) type Anthills = HashMap<HormigueroId, Hormiguero>;

/// Cuándo publicó cada miembro en cada hormiguero, para el límite por minuto.
pub(crate) type PostTimes = HashMap<(HormigueroId, String), VecDeque<Instant>>;

/// Workers vivos por hormiguero.
pub(crate) const MAX_WORKERS: usize = 8;

/// Tamaño máximo de un mensaje, en bytes.
pub(crate) const MAX_POST_BYTES: usize = 16 * 1024;

/// Longitud máxima de un nombre, en caracteres.
pub(crate) const MAX_NAME_CHARS: usize = 24;

/// Longitud máxima del título de un hormiguero, en caracteres.
const TITLE_CHARS: usize = 80;

/// Mensajes por miembro y minuto.
pub(crate) const MAX_POSTS_PER_MINUTE: usize = 30;

/// Ventana del límite de mensajes: un minuto.
const POST_WINDOW: Duration = Duration::from_secs(60);

/// Mensajes que devuelve `read_board` por defecto.
pub(crate) const READ_LIMIT_DEFAULT: usize = 20;

/// Mensajes que devuelve `read_board` como mucho.
pub(crate) const READ_LIMIT_MAX: usize = 200;

/// Tic del monitor. Se lee de `config.anthill_tick`, como `config.schedule_tick`, para acortarlo en
/// los tests. Es el valor por defecto cuando no se fija otro.
pub const MONITOR_EVERY: Duration = Duration::from_secs(180);

impl Actor {
    /// Lee los hormigueros guardados. Sus miembros vivos quedan detenidos hasta que un mensaje los
    /// nombre, y un worker cuyo primer turno no llegó a empezar lo vuelve a pedir.
    pub(crate) fn load_anthills(&mut self) {
        match self.storage.anthills() {
            Ok(list) => {
                for anthill in list {
                    self.anthills.insert(anthill.id.clone(), anthill);
                }
            }
            Err(error) => tracing::error!(%error, "no se pudieron leer los hormigueros"),
        }
        let ids: Vec<HormigueroId> = self.anthills.keys().cloned().collect();
        for id in &ids {
            let Some(anthill) = self.anthills.get(id).cloned() else {
                continue;
            };
            for miembro in &anthill.miembros {
                // El monitor no tiene conversación: no hay nada que detener.
                if miembro.eliminado {
                    continue;
                }
                if let Some(conversacion) = &miembro.conversacion {
                    self.anthill_stopped.insert(conversacion.clone());
                }
            }
            // Guardar recalcula el estado de cada miembro: los vivos salen `Detenido`.
            self.save_anthill(id);
            self.resume_first_turn(&anthill);
        }
    }

    /// Si hay algún hormiguero que el monitor deba mirar: no terminado y con un worker vivo.
    pub(crate) fn has_live_anthills(&self) -> bool {
        self.anthills
            .values()
            .any(|anthill| !anthill.terminado && has_live_worker(anthill))
    }

    /// Un tic del monitor: mira cada hormiguero vivo y publica el aviso que toque.
    pub(crate) fn check_anthills(&mut self) {
        let ids: Vec<HormigueroId> = self
            .anthills
            .values()
            .filter(|anthill| !anthill.terminado && has_live_worker(anthill))
            .map(|anthill| anthill.id.clone())
            .collect();
        for id in ids {
            self.check_anthill(&id);
        }
    }

    /// Lo que decide el monitor para un hormiguero. Su memoria vive en el actor y no se guarda.
    fn check_anthill(&mut self, id: &HormigueroId) {
        let Some(anthill) = self.anthills.get(id).cloned() else {
            return;
        };
        let limit = u32::try_from(READ_LIMIT_MAX).unwrap_or(u32::MAX);
        let suficiente = u64::try_from(READ_LIMIT_MAX).unwrap_or(u64::MAX);
        // Con más mensajes que el límite, basta con los últimos.
        let posts = if anthill.cabeza > suficiente {
            self.storage.latest_posts(id, limit)
        } else {
            self.storage.posts_since(id, 0, limit)
        };
        let posts = match posts {
            Ok(posts) => posts,
            Err(error) => {
                tracing::error!(%error, "no se pudo leer el tablero para el monitor");
                return;
            }
        };
        let vistos: Vec<monitor::Visto<'_>> = anthill
            .miembros
            .iter()
            .map(|miembro| monitor::Visto {
                miembro,
                ocupado: miembro
                    .conversacion
                    .as_ref()
                    .is_some_and(|conversacion| self.conversation_busy(conversacion)),
            })
            .collect();
        let offset = (self.config.local_offset_min)();
        let hora = |ms: u64| {
            let (_, _, _, hour, minute) = af_core::schedule::local_date_time(ms, offset);
            format!("{hour:02}:{minute:02}")
        };
        let decision = {
            let memoria = self.anthill_memory.entry(id.clone()).or_default();
            monitor::tic(&anthill, &vistos, &posts, memoria, &hora)
        };
        match decision {
            monitor::Tic::Nada => {}
            monitor::Tic::Dormir => {
                self.anthill_memory.remove(id);
            }
            monitor::Tic::Avisar { clave, texto } => {
                tracing::debug!(hormiguero = %id.0, %clave, "el monitor de Anthill avisa");
                if let Some(post) = self.anthill_append(id, "monitor", &texto, TipoPost::Sistema) {
                    self.anthill_ring(id, &post);
                }
            }
        }
    }

    /// Un worker cuyo primer turno no llegó a empezar antes de cerrar recibe su encargo otra vez, como
    /// `resume_tasks` hace con las tareas de Orquestar.
    fn resume_first_turn(&mut self, anthill: &Hormiguero) {
        for miembro in &anthill.miembros {
            let (PapelMiembro::Worker, Some(conversacion), Some(encargo)) =
                (miembro.papel, &miembro.conversacion, miembro.encargo)
            else {
                continue;
            };
            if miembro.eliminado || miembro.leido_hasta != encargo {
                continue;
            }
            match self
                .storage
                .messages_page(conversacion, None, 20, usize::MAX)
            {
                // El aviso de «interrumpido» también es del agente: no cuenta como respuesta.
                Ok((messages, _)) if messages.iter().any(answered) => continue,
                Ok(_) => {}
                Err(error) => {
                    tracing::error!(%error, "no se pudo leer el hilo de un worker de Anthill");
                    continue;
                }
            }
            let posts = match self.storage.posts_by_seq(&anthill.id, &[encargo]) {
                Ok(posts) => posts,
                Err(error) => {
                    tracing::error!(%error, "no se pudo leer el encargo de un worker de Anthill");
                    continue;
                }
            };
            let Some(texto) = posts.first().map(|post| post.texto.clone()) else {
                continue;
            };
            let brief = texto
                .strip_prefix(&format!("@{} ", miembro.nombre))
                .unwrap_or(&texto)
                .to_owned();
            let push = self.user_asked_push(&anthill.coordinador);
            let _ = self.request_turn(
                conversacion.clone(),
                vec![Parte::Notice {
                    texto: format!("Encargo (#{encargo}): {brief}"),
                }],
                texts::first_prompt(&miembro.nombre, push, encargo, &brief),
            );
        }
    }

    /// Los hormigueros, por orden de creación.
    pub(crate) fn anthill_list(&self) -> Vec<Hormiguero> {
        let mut list: Vec<Hormiguero> = self.anthills.values().cloned().collect();
        list.sort_by_key(|anthill| anthill.creado_ms);
        list
    }

    /// Guarda un hormiguero con el estado de sus miembros recalculado, y lo anuncia (RA3).
    pub(crate) fn save_anthill(&mut self, id: &HormigueroId) {
        let Some(mut anthill) = self.anthills.get(id).cloned() else {
            return;
        };
        for member in &mut anthill.miembros {
            let busy = member
                .conversacion
                .as_ref()
                .is_some_and(|conversacion| self.conversation_busy(conversacion));
            let stopped = member
                .conversacion
                .as_ref()
                .is_some_and(|conversacion| self.anthill_stopped.contains(conversacion));
            member.estado = board::state_of(member.eliminado, busy, stopped);
        }
        if let Err(error) = self.storage.save_anthill(&anthill) {
            tracing::error!(%error, "no se pudo guardar el hormiguero");
        }
        self.anthills.insert(id.clone(), anthill.clone());
        self.emit(CoreEvent::AnthillChanged {
            hormiguero: anthill,
        });
    }

    /// Los mensajes del tablero de un hormiguero y su cabeza. Sin hormiguero, el tablero vacío.
    pub(crate) fn get_board(&self, id: &HormigueroId, since: u64, limit: u32) -> CommandResult {
        let Some(anthill) = self.anthills.get(id) else {
            return CommandResult::Board {
                posts: Vec::new(),
                cabeza: 0,
            };
        };
        let limit = limit.min(u32::try_from(READ_LIMIT_MAX).unwrap_or(u32::MAX));
        match self.storage.posts_since(id, since, limit) {
            Ok(posts) => CommandResult::Board {
                posts,
                cabeza: anthill.cabeza,
            },
            Err(error) => internal(&error.to_string()),
        }
    }

    /// El hormiguero de una conversación, si está en uno.
    fn anthill_of(&self, id: &ConversacionId) -> Option<&Hormiguero> {
        let conversacion = &self.conversations.get(id)?.info.conversacion;
        let key = match &conversacion.hormiga {
            Some(hormiga) => hormiga.hormiguero.clone(),
            None => HormigueroId(id.0.clone()),
        };
        self.anthills.get(&key)
    }

    /// El hormiguero y el nombre de quien llama, si está en uno.
    fn anthill_caller(&self, id: &ConversacionId) -> Option<(HormigueroId, String)> {
        let conversacion = &self.conversations.get(id)?.info.conversacion;
        let (anthill_id, nombre) = match &conversacion.hormiga {
            Some(hormiga) => (hormiga.hormiguero.clone(), hormiga.nombre.clone()),
            None => (HormigueroId(id.0.clone()), "coordinator".to_owned()),
        };
        self.anthills.get(&anthill_id)?;
        Some((anthill_id, nombre))
    }

    /// Si el miembro de ese nombre fue eliminado del hormiguero.
    fn anthill_killed(&self, id: &HormigueroId, nombre: &str) -> bool {
        self.anthills.get(id).is_some_and(|anthill| {
            anthill
                .miembros
                .iter()
                .any(|member| member.nombre == nombre && member.eliminado)
        })
    }

    /// Crea el hormiguero de una conversación coordinadora, si aún no lo tiene. No lo guarda: lo hace
    /// quien lo cambia, después.
    fn ensure_anthill(&mut self, id: &ConversacionId) {
        let anthill_id = HormigueroId(id.0.clone());
        if self.anthills.contains_key(&anthill_id) {
            return;
        }
        let Some(state) = self.conversations.get(id) else {
            return;
        };
        let conversacion = &state.info.conversacion;
        let coordinador = Miembro {
            nombre: "coordinator".to_owned(),
            papel: PapelMiembro::Coordinador,
            conversacion: Some(id.clone()),
            agente: conversacion.agente.clone(),
            modelo: conversacion.modelo.clone(),
            estado: EstadoMiembro::Esperando,
            despertar: Despertar::Menciones,
            espera_desde: 0,
            leido_hasta: 0,
            avisado_hasta: 0,
            guardia_hasta: 0,
            ultimo_post: None,
            ultimo_post_ms: None,
            anadido_por: "coordinator".to_owned(),
            encargo: None,
            worktree: None,
            eliminado: false,
        };
        let monitor = Miembro {
            nombre: "monitor".to_owned(),
            papel: PapelMiembro::Monitor,
            conversacion: None,
            agente: "agentforge".to_owned(),
            modelo: None,
            estado: EstadoMiembro::Esperando,
            despertar: Despertar::Menciones,
            espera_desde: 0,
            leido_hasta: 0,
            avisado_hasta: 0,
            guardia_hasta: 0,
            ultimo_post: None,
            ultimo_post_ms: None,
            anadido_por: "coordinator".to_owned(),
            encargo: None,
            worktree: None,
            eliminado: false,
        };
        self.anthills.insert(
            anthill_id.clone(),
            Hormiguero {
                id: anthill_id,
                coordinador: id.clone(),
                titulo: String::new(),
                miembros: vec![coordinador, monitor],
                cabeza: 0,
                terminado: false,
                creado_ms: now_ms(),
            },
        );
    }

    /// Añade un mensaje al tablero y lo guarda. No despierta a nadie.
    fn anthill_append(
        &mut self,
        id: &HormigueroId,
        autor: &str,
        texto: &str,
        tipo: TipoPost,
    ) -> Option<PostTablero> {
        let anthill = self.anthills.get(id)?;
        let nombres: Vec<&str> = anthill
            .miembros
            .iter()
            .filter(|member| !member.eliminado && member.papel != PapelMiembro::Monitor)
            .map(|member| member.nombre.as_str())
            .collect();
        let (menciones, todos) = board::mentions(texto, &nombres);
        let seq = anthill.cabeza + 1;
        let ms = now_ms();
        let post = PostTablero {
            seq,
            autor: autor.to_owned(),
            texto: texto.to_owned(),
            ms,
            tipo,
            menciones,
            todos,
        };
        if let Err(error) = self.storage.append_post(id, &post) {
            tracing::error!(%error, "no se pudo guardar el mensaje del tablero");
            return None;
        }
        if let Some(anthill) = self.anthills.get_mut(id) {
            anthill.cabeza = seq;
            for member in &mut anthill.miembros {
                if member.nombre == autor {
                    member.ultimo_post = Some(seq);
                    member.ultimo_post_ms = Some(ms);
                }
            }
        }
        self.emit(CoreEvent::BoardPosted {
            hormiguero: id.clone(),
            post: post.clone(),
        });
        // Cualquier mensaje que no sea del monitor rompe la quietud del atasco.
        if autor != "monitor"
            && let Some(memoria) = self.anthill_memory.get_mut(id)
        {
            memoria.quietos = 0;
        }
        self.save_anthill(id);
        Some(post)
    }

    /// Una llamada a una herramienta de Anthill.
    pub(crate) fn anthill_tool(
        &mut self,
        id: &ConversacionId,
        role: Role,
        tool: &str,
        arguments: &Value,
    ) -> CommandResult {
        if !matches!(role, Role::AnthillCoordinator | Role::AnthillWorker) {
            return tool_error(texts::E01);
        }
        // Las tres del tablero no llevan `action`: van cada una a su función.
        match tool {
            "post_message" => return self.anthill_post(id, arguments),
            "read_board" => return self.anthill_read_board(id, arguments),
            "anthill_wait" => return self.anthill_wait(id, arguments),
            "anthill" => {}
            other => return tool_error(&format!("Herramienta desconocida: {other}.")),
        }
        let Some(action) = text_arg(arguments, "action") else {
            return tool_error(texts::E02);
        };
        match action {
            "models" => {
                let modelos = self.anthill_models(id);
                let keys: Vec<String> = modelos.iter().map(board::model_key).collect();
                let default = keys.first().cloned();
                tool_result(
                    json!({
                        "models": keys,
                        "default": default,
                        "note": "Solo estos modelos. Sin model, add usa default.",
                    })
                    .to_string(),
                )
            }
            "status" => self.anthill_status(id),
            "add" => self.anthill_add(id, role, arguments),
            "title" => self.anthill_title(id, role, arguments),
            "kill" => self.anthill_kill(id, role, arguments),
            // `model` llega con la fase 9.
            "model" => tool_error("Aún no disponible."),
            other => tool_error(&texts::e03(other)),
        }
    }

    /// `post_message`: publica en el tablero con el nombre de quien llama.
    fn anthill_post(&mut self, id: &ConversacionId, arguments: &Value) -> CommandResult {
        let Some((anthill_id, who)) = self.anthill_caller(id) else {
            return tool_error(texts::E21);
        };
        if self.anthill_killed(&anthill_id, &who) {
            return tool_error(texts::E17);
        }
        let text = text_arg(arguments, "text").unwrap_or_default();
        if let Err(error) = board::validate_post(text) {
            return tool_error(&error);
        }
        if !self.post_allowed(&anthill_id, &who) {
            return tool_error(texts::E16);
        }
        let Some(post) = self.anthill_append(&anthill_id, &who, text, TipoPost::Normal) else {
            return tool_error(
                "No se pudo guardar el mensaje. Comprueba read_board antes de publicarlo otra vez.",
            );
        };
        // Un `[done]` del coordinador cierra el enjambre; cualquier mensaje suyo posterior lo reabre.
        if who == "coordinator"
            && let Some(anthill) = self.anthills.get_mut(&anthill_id)
        {
            anthill.terminado = text.trim_start().starts_with("[done]");
            self.save_anthill(&anthill_id);
        }
        self.anthill_ring(&anthill_id, &post);
        tool_result(json!({"status": "posted", "seq": post.seq}).to_string())
    }

    /// Apunta una publicación del miembro y dice si cabe en el minuto.
    fn post_allowed(&mut self, id: &HormigueroId, who: &str) -> bool {
        let times = self
            .post_times
            .entry((id.clone(), who.to_owned()))
            .or_default();
        let now = Instant::now();
        while let Some(first) = times.front() {
            if now.duration_since(*first) > POST_WINDOW {
                times.pop_front();
            } else {
                break;
            }
        }
        if times.len() >= MAX_POSTS_PER_MINUTE {
            return false;
        }
        times.push_back(now);
        true
    }

    /// `read_board`: los mensajes del tablero, o la lista de miembros con `status`.
    fn anthill_read_board(&mut self, id: &ConversacionId, arguments: &Value) -> CommandResult {
        let Some((anthill_id, who)) = self.anthill_caller(id) else {
            return tool_error(texts::E21);
        };
        if self.anthill_killed(&anthill_id, &who) {
            return tool_error(texts::E17);
        }
        if bool_arg(arguments, "status") == Some(true) {
            return self.anthill_status(id);
        }
        let default = u64::try_from(READ_LIMIT_DEFAULT).unwrap_or(u64::MAX);
        let max = u64::try_from(READ_LIMIT_MAX).unwrap_or(u64::MAX);
        let limit = u64_arg(arguments, "limit").unwrap_or(default).clamp(1, max);
        let limit = u32::try_from(limit).unwrap_or(u32::MAX);
        let seqs = seqs_arg(arguments);
        let moves_cursor = seqs.is_empty();
        let posts = if seqs.is_empty() {
            match u64_arg(arguments, "since") {
                Some(since) => self.storage.posts_since(&anthill_id, since, limit),
                None => self.storage.latest_posts(&anthill_id, limit),
            }
        } else {
            self.storage.posts_by_seq(&anthill_id, &seqs)
        };
        let posts = match posts {
            Ok(posts) => posts,
            Err(error) => return internal(&error.to_string()),
        };
        if moves_cursor {
            let mayor = posts.iter().map(|post| post.seq).max().unwrap_or(0);
            let moved = self
                .anthills
                .get_mut(&anthill_id)
                .and_then(|anthill| {
                    anthill
                        .miembros
                        .iter_mut()
                        .find(|member| member.nombre == who)
                })
                .is_some_and(|member| {
                    if mayor > member.leido_hasta {
                        member.leido_hasta = mayor;
                        true
                    } else {
                        false
                    }
                });
            if moved {
                self.save_anthill(&anthill_id);
            }
        }
        let offset = (self.config.local_offset_min)();
        let cabeza = self
            .anthills
            .get(&anthill_id)
            .map_or(0, |anthill| anthill.cabeza);
        let messages: Vec<Value> = posts
            .iter()
            .map(|post| read_message(post, offset))
            .collect();
        tool_result(json!({"messages": messages, "head": cabeza}).to_string())
    }

    /// `anthill_wait`: dice con qué despierta el miembro y pide que termine el turno.
    fn anthill_wait(&mut self, id: &ConversacionId, arguments: &Value) -> CommandResult {
        let Some((anthill_id, who)) = self.anthill_caller(id) else {
            return tool_error(texts::E21);
        };
        if self.anthill_killed(&anthill_id, &who) {
            return tool_error(texts::E17);
        }
        let Some(since) = u64_arg(arguments, "since") else {
            return tool_error(texts::E18);
        };
        let mentions_only = bool_arg(arguments, "mentions_only").unwrap_or(true);
        let despertar = if mentions_only {
            Despertar::Menciones
        } else {
            Despertar::Cualquiera
        };
        let limit = u32::try_from(READ_LIMIT_MAX).unwrap_or(u32::MAX);
        let posts = match self.storage.posts_since(&anthill_id, since, limit) {
            Ok(posts) => posts,
            Err(error) => return internal(&error.to_string()),
        };
        let hasta = posts
            .iter()
            .filter(|post| board::concerns(post, &who, despertar))
            .map(|post| post.seq)
            .max();
        if let Some(hasta) = hasta {
            return tool_result(texts::wait_pending(since, hasta));
        }
        if let Some(anthill) = self.anthills.get_mut(&anthill_id)
            && let Some(member) = anthill
                .miembros
                .iter_mut()
                .find(|member| member.nombre == who)
        {
            member.despertar = despertar;
            member.espera_desde = since;
        }
        self.anthill_waited.insert(id.clone());
        self.save_anthill(&anthill_id);
        tool_result(if mentions_only {
            texts::wait_mentions(since)
        } else {
            texts::wait_anything(since)
        })
    }

    /// Los modelos de worker que puede dar el coordinador: si la conversación es un worker, los de la
    /// conversación de su coordinador (`hormiguero.0` es su id).
    fn anthill_models(&self, id: &ConversacionId) -> Vec<ModeloWorker> {
        let Some(state) = self.conversations.get(id) else {
            return Vec::new();
        };
        let conversacion = &state.info.conversacion;
        match &conversacion.hormiga {
            Some(hormiga) => self
                .conversations
                .get(&ConversacionId(hormiga.hormiguero.0.clone()))
                .map(|state| state.info.conversacion.anthill.modelos.clone())
                .unwrap_or_default(),
            None => conversacion.anthill.modelos.clone(),
        }
    }

    /// `anthill` con `action: "status"`: quién hay y qué hace cada uno.
    fn anthill_status(&self, id: &ConversacionId) -> CommandResult {
        let Some(anthill) = self.anthill_of(id) else {
            return tool_result(
                json!({"status": "Aún no hay enjambre: añade un worker para crearlo."}).to_string(),
            );
        };
        let offset = (self.config.local_offset_min)();
        let members: Vec<Value> = anthill
            .miembros
            .iter()
            .map(|member| {
                let mut entry = serde_json::Map::new();
                entry.insert("name".to_owned(), json!(member.nombre));
                entry.insert("role".to_owned(), json!(role_name(member.papel)));
                if let Some(model) = &member.modelo {
                    entry.insert("model".to_owned(), json!(model));
                }
                entry.insert("state".to_owned(), json!(state_name(member.estado)));
                entry.insert("killed".to_owned(), json!(member.eliminado));
                entry.insert("wake_mode".to_owned(), json!(wake_name(member.despertar)));
                if member.espera_desde > 0 {
                    entry.insert("wait_since".to_owned(), json!(member.espera_desde));
                }
                if member.leido_hasta > 0 {
                    entry.insert("last_read_seq".to_owned(), json!(member.leido_hasta));
                }
                if let Some(seq) = member.ultimo_post {
                    entry.insert("last_post_seq".to_owned(), json!(seq));
                }
                if let Some(ms) = member.ultimo_post_ms {
                    entry.insert("last_post_time".to_owned(), json!(local_time(ms, offset)));
                }
                entry.insert("added_by".to_owned(), json!(member.anadido_por));
                Value::Object(entry)
            })
            .collect();
        tool_result(
            json!({
                "title": anthill.titulo,
                "head": anthill.cabeza,
                "done": anthill.terminado,
                "members": members,
            })
            .to_string(),
        )
    }

    /// `anthill` con `action: "add"`: crea la conversación del worker, publica su encargo y lo arranca.
    fn anthill_add(&mut self, id: &ConversacionId, role: Role, arguments: &Value) -> CommandResult {
        if role != Role::AnthillCoordinator {
            return tool_error(&texts::e13("add"));
        }
        let Some(brief) = text_arg(arguments, "brief") else {
            return tool_error(texts::E04);
        };
        let Some(name) = arguments.get("name").and_then(Value::as_str) else {
            return tool_error(&texts::e05(""));
        };
        if let Err(error) = board::validate_name(name) {
            return tool_error(&error);
        }
        let anthill_id = HormigueroId(id.0.clone());
        if let Some(anthill) = self.anthills.get(&anthill_id)
            && let Some(member) = anthill.miembros.iter().find(|member| member.nombre == name)
        {
            return tool_error(&if member.eliminado {
                texts::e08(name)
            } else {
                texts::e07(name)
            });
        }
        let models = self.anthill_models(id);
        let model = match text_arg(arguments, "model") {
            Some(asked) => match board::find_model(asked, &models) {
                Some(model) => model.clone(),
                None => {
                    let list: Vec<String> = models.iter().map(board::model_key).collect();
                    return tool_error(&texts::e09(asked, &list.join(", ")));
                }
            },
            None => match models.first() {
                Some(model) => model.clone(),
                // Anthill exige una lista con al menos un modelo: sin ella no hay worker que lanzar.
                None => return tool_error("No hay modelos de worker en esta conversación."),
            },
        };
        let live = self.anthills.get(&anthill_id).map_or(0, |anthill| {
            anthill
                .miembros
                .iter()
                .filter(|member| member.papel == PapelMiembro::Worker && !member.eliminado)
                .count()
        });
        if live >= MAX_WORKERS {
            return tool_error(texts::E10);
        }
        let Some(parent) = self.conversations.get(id).map(|state| state.info.clone()) else {
            return tool_error(texts::E01);
        };
        self.ensure_anthill(id);
        // Mismas raíces y mismo modo que el coordinador, como un worker de Orquestar.
        let mut roots = parent.conversacion.raices.clone();
        for root in &mut roots {
            root.id = RaizId(self.next_id("r"));
            root.origen = OrigenRaiz::Concesion;
            if root.estado_config == EstadoConfig::SinCargar {
                root.estado_config = EstadoConfig::Rechazada;
            }
        }
        let worker_id = ConversacionId(self.next_id("c"));
        let info = ConversationInfo {
            conversacion: Conversacion {
                id: worker_id.clone(),
                espacio: parent.conversacion.espacio.clone(),
                titulo: format!("Anthill · {name}"),
                titulo_manual: false,
                raices: roots.clone(),
                forma_trabajo: FormaTrabajo::Directo,
                modo_permisos: parent.conversacion.modo_permisos,
                agente: model.agente.clone(),
                modelo: model.modelo.clone(),
                esfuerzo: model.esfuerzo.clone(),
                sin_ver: false,
                fijada: false,
                archivada: false,
                tarea: None,
                equipo: Equipo::default(),
                trabajadores: Vec::new(),
                uso: UsoConversacion::default(),
                objetivo: None,
                grupo: None,
                resumen: None,
                sugerencia: None,
                en_curso: false,
                carpeta: None,
                revision: None,
                revisa_a: None,
                bifurcada_de: None,
                anthill: EquipoAnthill::default(),
                hormiga: Some(Hormiga {
                    hormiguero: anthill_id.clone(),
                    nombre: name.to_owned(),
                }),
            },
            turn: TurnState::Idle,
            updated_at_ms: now_ms(),
            en_cola: Vec::new(),
        };
        self.conversations.insert(
            worker_id.clone(),
            ConversationState {
                info: info.clone(),
                provider_session: None,
                last_message: None,
                retry: None,
                fallback_used: false,
                pending_history: None,
            },
        );
        self.save_conversation(&worker_id);
        self.emit(CoreEvent::ConversationChanged { info });
        self.share_grants(id, &worker_id, &roots);
        let push = self.user_asked_push(id);
        if !push {
            self.ask_before_push(&worker_id);
        }
        let Some(post) = self.anthill_append(
            &anthill_id,
            "coordinator",
            &format!("@{name} {brief}"),
            TipoPost::Encargo,
        ) else {
            return tool_error("No se pudo guardar el encargo en el tablero. Vuelve a intentarlo.");
        };
        let seq = post.seq;
        if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
            // Un worker nuevo reabre el enjambre: `[done]` se puede volver a publicar después.
            anthill.terminado = false;
            anthill.miembros.push(Miembro {
                nombre: name.to_owned(),
                papel: PapelMiembro::Worker,
                conversacion: Some(worker_id.clone()),
                agente: model.agente.clone(),
                modelo: model.modelo.clone(),
                estado: EstadoMiembro::Esperando,
                despertar: Despertar::Menciones,
                espera_desde: seq,
                leido_hasta: seq,
                avisado_hasta: seq,
                guardia_hasta: 0,
                ultimo_post: None,
                ultimo_post_ms: None,
                anadido_por: "coordinator".to_owned(),
                encargo: Some(seq),
                worktree: None,
                eliminado: false,
            });
        }
        self.save_anthill(&anthill_id);
        // El worker nuevo ya está en el hormiguero con su encargo leído y avisado: no se le timbra dos
        // veces por él. A los demás, si el encargo los nombra, sí.
        self.anthill_ring(&anthill_id, &post);
        let _ = self.request_turn(
            worker_id.clone(),
            vec![Parte::Notice {
                texto: format!("Encargo (#{seq}): {brief}"),
            }],
            texts::first_prompt(name, push, seq, brief),
        );
        tool_result(
            json!({
                "status": "added",
                "name": name,
                "model": board::model_key(&model),
                "conversation_id": worker_id.0,
                "note": format!(
                    "El encargo está en el tablero como #{seq}. Añade a los demás workers en este mismo turno y termínalo: un mensaje que nombre a @coordinator te despierta."
                ),
            })
            .to_string(),
        )
    }

    /// `anthill` con `action: "title"`: el título del enjambre. Lo crea si aún no existe.
    fn anthill_title(
        &mut self,
        id: &ConversacionId,
        role: Role,
        arguments: &Value,
    ) -> CommandResult {
        if role != Role::AnthillCoordinator {
            return tool_error(&texts::e13("title"));
        }
        let Some(raw) = arguments.get("title").and_then(Value::as_str) else {
            return tool_error("Falta title.");
        };
        let title: String = raw.trim().chars().take(TITLE_CHARS).collect();
        let anthill_id = HormigueroId(id.0.clone());
        self.ensure_anthill(id);
        if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
            anthill.titulo.clone_from(&title);
        }
        self.save_anthill(&anthill_id);
        tool_result(json!({"status": "titled", "title": title}).to_string())
    }

    /// `anthill` con `action: "kill"`: elimina a un worker para siempre. No publica en el tablero.
    fn anthill_kill(
        &mut self,
        id: &ConversacionId,
        role: Role,
        arguments: &Value,
    ) -> CommandResult {
        if role != Role::AnthillCoordinator {
            return tool_error(&texts::e13("kill"));
        }
        let anthill_id = HormigueroId(id.0.clone());
        if !self.anthills.contains_key(&anthill_id) {
            return tool_error(texts::E21);
        }
        let name = arguments
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        match self.anthill_kill_member(&anthill_id, name) {
            Ok(()) => tool_result(json!({"status": "killed", "name": name}).to_string()),
            Err(error) => tool_error(&error),
        }
    }

    /// La baja de un miembro, como la hace `kill`: definitiva, sin publicar. `Err` es el texto del error.
    fn anthill_kill_member(&mut self, id: &HormigueroId, name: &str) -> Result<(), String> {
        let Some(anthill) = self.anthills.get(id) else {
            return Err(texts::E21.to_owned());
        };
        let Some(member) = anthill.miembros.iter().find(|member| member.nombre == name) else {
            return Err(texts::e11(name));
        };
        if matches!(
            member.papel,
            PapelMiembro::Coordinador | PapelMiembro::Monitor
        ) {
            return Err(texts::E12.to_owned());
        }
        if member.eliminado {
            return Ok(());
        }
        let conversacion = member.conversacion.clone();
        let agente = member.agente.clone();
        if let Some(anthill) = self.anthills.get_mut(id)
            && let Some(member) = anthill
                .miembros
                .iter_mut()
                .find(|member| member.nombre == name)
        {
            member.eliminado = true;
        }
        if let Some(conversacion) = &conversacion {
            let _ = self.cancel_turn(conversacion);
            self.add_notice(
                conversacion,
                &agente,
                "Eliminado del enjambre por @coordinator".to_owned(),
            );
        }
        self.save_anthill(id);
        Ok(())
    }

    /// Los hilos de los workers de un hormiguero, para borrarlos con su coordinador.
    pub(crate) fn anthill_worker_threads(&self, id: &ConversacionId) -> Vec<ConversacionId> {
        let Some(anthill) = self.anthills.get(&HormigueroId(id.0.clone())) else {
            return Vec::new();
        };
        anthill
            .miembros
            .iter()
            .filter(|member| member.papel == PapelMiembro::Worker)
            .filter_map(|member| member.conversacion.clone())
            .collect()
    }

    /// Elimina a sus workers como `kill` y borra el hormiguero y su tablero.
    pub(crate) fn forget_anthill(&mut self, id: &ConversacionId) {
        let anthill_id = HormigueroId(id.0.clone());
        let Some(anthill) = self.anthills.get(&anthill_id).cloned() else {
            return;
        };
        for member in &anthill.miembros {
            if member.papel != PapelMiembro::Worker {
                continue;
            }
            let _ = self.anthill_kill_member(&anthill_id, &member.nombre);
        }
        if let Err(error) = self.storage.delete_anthill(&anthill_id) {
            tracing::error!(%error, "no se pudo borrar el hormiguero");
        }
        self.anthills.remove(&anthill_id);
    }
}

/// Si el hormiguero tiene algún worker vivo: no eliminado.
fn has_live_worker(anthill: &Hormiguero) -> bool {
    anthill
        .miembros
        .iter()
        .any(|miembro| !miembro.eliminado && miembro.papel == PapelMiembro::Worker)
}

/// Si el mensaje es una respuesta del agente: suya y con algo que no es un aviso del motor.
fn answered(message: &Mensaje) -> bool {
    matches!(message.autor, Autor::Agente { .. })
        && message
            .partes
            .iter()
            .any(|parte| !matches!(parte, Parte::Notice { .. }))
}

/// Un mensaje del tablero como lo lee `read_board` (T8).
fn read_message(post: &PostTablero, offset_min: i32) -> Value {
    let mut message = json!({
        "seq": post.seq,
        "agent": post.autor,
        "text": post.texto,
        "time": local_time(post.ms, offset_min),
    });
    match post.tipo {
        TipoPost::Encargo => message["kind"] = json!("brief"),
        TipoPost::Sistema => message["kind"] = json!("system"),
        TipoPost::Normal => {}
    }
    message
}

/// Un número de los argumentos, venga como número o como texto.
fn u64_arg(arguments: &Value, key: &str) -> Option<u64> {
    match arguments.get(key)? {
        Value::Number(number) => number.as_u64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

/// Un booleano de los argumentos, venga como booleano o como texto.
fn bool_arg(arguments: &Value, key: &str) -> Option<bool> {
    match arguments.get(key)? {
        Value::Bool(value) => Some(*value),
        Value::String(text) => match text.trim().to_ascii_lowercase().as_str() {
            "true" => Some(true),
            "false" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

/// Los `seq` de los argumentos, vengan como números o como texto.
fn seqs_arg(arguments: &Value) -> Vec<u64> {
    arguments
        .get("seqs")
        .and_then(Value::as_array)
        .map_or_else(Vec::new, |list| {
            list.iter()
                .filter_map(|item| match item {
                    Value::Number(number) => number.as_u64(),
                    Value::String(text) => text.trim().parse().ok(),
                    _ => None,
                })
                .collect()
        })
}

/// El nombre de un papel, como lo lee el agente en `status`.
fn role_name(papel: PapelMiembro) -> &'static str {
    match papel {
        PapelMiembro::Coordinador => "coordinator",
        PapelMiembro::Worker => "worker",
        PapelMiembro::Monitor => "monitor",
    }
}

/// El nombre de un estado, como lo lee el agente en `status`.
fn state_name(estado: EstadoMiembro) -> &'static str {
    match estado {
        EstadoMiembro::Esperando => "waiting",
        EstadoMiembro::Trabajando => "working",
        EstadoMiembro::Detenido => "stopped",
        EstadoMiembro::Eliminado => "killed",
    }
}

/// Con qué se despierta a un miembro, como lo lee el agente en `status`.
fn wake_name(despertar: Despertar) -> &'static str {
    match despertar {
        Despertar::Menciones => "mentions",
        Despertar::Cualquiera => "anything",
    }
}

/// La hora local de un instante, `AAAA-MM-DD HH:MM:SS`.
fn local_time(ms: u64, offset_min: i32) -> String {
    let (year, month, day, hour, minute) = af_core::schedule::local_date_time(ms, offset_min);
    let second = (ms / 1000) % 60;
    format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02}")
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{
        MAX_NAME_CHARS, MAX_POST_BYTES, MAX_POSTS_PER_MINUTE, MAX_WORKERS, MONITOR_EVERY,
        READ_LIMIT_DEFAULT, READ_LIMIT_MAX,
    };

    #[test]
    fn the_limits_are_the_ones_in_the_guide() {
        assert_eq!(MAX_WORKERS, 8);
        assert_eq!(MAX_POST_BYTES, 16 * 1024);
        assert_eq!(MAX_NAME_CHARS, 24);
        assert_eq!(MAX_POSTS_PER_MINUTE, 30);
        assert_eq!(READ_LIMIT_DEFAULT, 20);
        assert_eq!(READ_LIMIT_MAX, 200);
        assert_eq!(MONITOR_EVERY, Duration::from_secs(180));
    }
}
