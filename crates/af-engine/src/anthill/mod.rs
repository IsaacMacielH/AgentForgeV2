//! Anthill: un coordinador, sus workers y un tablero compartido (`docs/plan/anthill/`).
//!
//! Empieza por las reglas puras del tablero (`board`) y los textos que ven los agentes (`texts`). Las
//! fases posteriores añaden el alta y la baja de miembros, los avisos (`wake`) y el monitor.

pub(crate) mod board;
pub(crate) mod monitor;
pub(crate) mod quota;
pub(crate) mod texts;
pub(crate) mod view;
pub(crate) mod wake;

use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

use af_core::ipc::{CommandResult, ConversationInfo, CoreEvent, ErrorCode, TurnState};
use af_core::model::{
    Autor, Bifurcacion, Canal, Conversacion, ConversacionId, Despertar, Equipo, EquipoAnthill,
    EstadoConfig, EstadoMiembro, FormaTrabajo, Hormiga, Hormiguero, HormigueroId, Mensaje, Miembro,
    ModeloWorker, OrigenRaiz, PapelMiembro, Parte, PostTablero, RaizId, TipoPost, UsoConversacion,
};
use serde_json::{Value, json};

use crate::orchestration::{Role, text_arg, tool_error, tool_result};
use crate::{Actor, ConversationState, internal, now_ms};

/// Las herramientas del grupo `anthill`, que reciben el coordinador y los workers de un hormiguero.
pub(crate) const TOOLS: [&str; 4] = ["anthill", "post_message", "read_board", "anthill_wait"];

/// Las herramientas del narrador: leer el tablero y publicar la vista (AH-20).
pub(crate) const NARRATOR_TOOLS: [&str; 2] = ["read_board", "publish_view"];

/// Lo que un worker bifurcado espera mientras se crea su worktree (AH-18): de qué miembro nace y
/// la historia copiada que llevará su primer turno, que no empieza hasta tenerlo.
#[derive(Clone)]
pub(crate) struct ForkPending {
    /// El nombre del miembro origen, para el aviso T7e.
    pub(crate) origen: String,
    /// El bloque `<historia>` copiado de la conversación del origen.
    pub(crate) historia: String,
}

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

/// Longitud máxima del tema de un canal, en caracteres.
const TOPIC_CHARS: usize = 80;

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

/// Un worker recién añadido: su conversación, el `seq` de su encargo y, con `share`, la carpeta y la
/// rama de su worktree (AH-23).
type Alta = (ConversacionId, u64, Option<(String, String)>);

/// Lo que `add` ya comprobó para cada worker nuevo: el modelo, el worktree, la bifurcación y los
/// canales (AH-09, AH-18 y AH-19).
struct AltaWorker<'a> {
    /// El modelo con el que trabajará.
    modelo: &'a ModeloWorker,
    /// Si le toca un worktree propio (`workspace share`).
    worktree: bool,
    /// De qué conversación y de qué miembro nace, si se bifurcó con `fork` (AH-18).
    fork: Option<(&'a ConversacionId, &'a str)>,
    /// Sus canales; el encargo se publica en el primero, que es su canal por defecto (AH-19).
    canales: &'a [String],
}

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
        // AH-20: un narrador que no llegó a contestar recibe su primer turno otra vez.
        for id in &ids {
            self.anthill_narrator_start(id);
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
                // Los avisos del monitor siempre van en main (AH-19).
                if let Some(post) =
                    self.anthill_append(id, "monitor", &texto, TipoPost::Sistema, None)
                {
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
            let Some((seq, brief)) = self.anthill_encargo(&anthill.id, &miembro.nombre) else {
                continue;
            };
            self.anthill_first_turn(
                &anthill.id,
                conversacion,
                &miembro.nombre,
                seq,
                &brief,
                None,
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
            let queued = member.conversacion.as_ref().is_some_and(|conversacion| {
                self.conversations
                    .get(conversacion)
                    .is_some_and(|state| matches!(state.info.turn, TurnState::Queued { .. }))
            });
            let stopped = member
                .conversacion
                .as_ref()
                .is_some_and(|conversacion| self.anthill_stopped.contains(conversacion));
            member.estado = board::state_of(member.eliminado, busy, queued, stopped);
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

    /// Un turno entró en la cola o salió de ella (AH-26): si es de un miembro, el hormiguero
    /// recalcula su estado y lo anuncia.
    pub(crate) fn anthill_turn_queued(&mut self, conv: &ConversacionId) {
        if let Some(id) = self.anthill_of(conv).map(|anthill| anthill.id.clone()) {
            self.save_anthill(&id);
        }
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

    /// Quién llama y a qué hormiguero según su papel: el coordinador en su conversación, un worker
    /// en la suya (AH-17). A diferencia de `anthill_caller`, el hormiguero puede no existir aún:
    /// `add` lo crea. `None` es un papel que no es de Anthill; el narrador no usa estas acciones,
    /// porque sus dos herramientas van por su propio camino (AH-20).
    fn anthill_caller_of(&self, id: &ConversacionId, role: Role) -> Option<(HormigueroId, String)> {
        match role {
            Role::AnthillCoordinator => {
                Some((HormigueroId(id.0.clone()), "coordinator".to_owned()))
            }
            Role::AnthillWorker => {
                let hormiga = self
                    .conversations
                    .get(id)?
                    .info
                    .conversacion
                    .hormiga
                    .clone()?;
                Some((hormiga.hormiguero, hormiga.nombre))
            }
            Role::Direct | Role::Orchestrator | Role::Worker | Role::AnthillNarrator => None,
        }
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
    /// quien lo cambia, después. Con narrador elegido, lo añade el motor aquí: la elección se lee al
    /// crear el enjambre (AH-20).
    fn ensure_anthill(&mut self, id: &ConversacionId) {
        let anthill_id = HormigueroId(id.0.clone());
        if self.anthills.contains_key(&anthill_id) {
            return;
        }
        let Some(state) = self.conversations.get(id) else {
            return;
        };
        let conversacion = &state.info.conversacion;
        // AH-20: el modelo del narrador, de la conversación que crea el enjambre.
        let narrador = conversacion.anthill.narrador.clone();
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
            rama: None,
            canales: Vec::new(),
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
            rama: None,
            canales: Vec::new(),
            eliminado: false,
        };
        self.anthills.insert(
            anthill_id.clone(),
            Hormiguero {
                id: anthill_id.clone(),
                coordinador: id.clone(),
                titulo: String::new(),
                miembros: vec![coordinador, monitor],
                canales: Vec::new(),
                cabeza: 0,
                terminado: false,
                vista: None,
                creado_ms: now_ms(),
            },
        );
        // AH-20: el narrador se añade aquí, tras el monitor; su primer turno lo pide quien crea el
        // hormiguero, al terminar, para que lea los encargos y no un tablero vacío.
        if let Some(model) = narrador {
            self.anthill_create_narrator(id, &model);
        }
    }

    /// Añade un mensaje al tablero y lo guarda. No despierta a nadie. `canal`: `None` es `main`.
    fn anthill_append(
        &mut self,
        id: &HormigueroId,
        autor: &str,
        texto: &str,
        tipo: TipoPost,
        canal: Option<&str>,
    ) -> Option<PostTablero> {
        let anthill = self.anthills.get(id)?;
        // Vivos y sin el monitor: sobre ellos van las menciones de miembro y las de canal (AH-19).
        let vivos: Vec<&Miembro> = anthill
            .miembros
            .iter()
            .filter(|member| !member.eliminado && member.papel != PapelMiembro::Monitor)
            .collect();
        let nombres: Vec<&str> = vivos.iter().map(|member| member.nombre.as_str()).collect();
        let (directas, todos) = board::mentions(texto, &nombres);
        let por_canal = board::channel_mentions(texto, &anthill.canales, &vivos);
        // La unión de las dos, sin repetir y en el orden de la lista de miembros.
        let mut menciones: Vec<String> = Vec::new();
        for member in &vivos {
            if (directas.contains(&member.nombre) || por_canal.contains(&member.nombre))
                && !menciones.contains(&member.nombre)
            {
                menciones.push(member.nombre.clone());
            }
        }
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
            canal: canal.map(str::to_owned),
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
                        "quotas": self.quotas_json(&modelos),
                        "note": "Solo estos modelos. Sin model, add usa default.",
                    })
                    .to_string(),
                )
            }
            "status" => self.anthill_status(id),
            "add" => self.anthill_add(id, role, arguments),
            "title" => self.anthill_title(id, role, arguments),
            "kill" => self.anthill_kill(id, role, arguments),
            "model" => self.anthill_model(id, role, arguments),
            "channel" => self.anthill_channel(id, role, arguments),
            other => tool_error(&texts::e03(other)),
        }
    }

    /// Las herramientas del narrador. `read_board` no es solo suya: quien no es el narrador sigue
    /// el camino de siempre; `publish_view` sí lo es (AH-20).
    pub(crate) fn anthill_narrator_tool(
        &mut self,
        id: &ConversacionId,
        role: Role,
        tool: &str,
        arguments: &Value,
    ) -> CommandResult {
        if role != Role::AnthillNarrator {
            if tool == "publish_view" {
                return tool_error(texts::E38);
            }
            return self.anthill_tool(id, role, tool, arguments);
        }
        match tool {
            "read_board" => self.anthill_read_board(id, arguments),
            "publish_view" => self.anthill_publish_view(id, arguments),
            other => tool_error(&format!("Herramienta desconocida: {other}.")),
        }
    }

    /// `post_message`: publica en el tablero con el nombre de quien llama. Con `channel` lo hace
    /// en ese canal; sin él, en el canal por defecto del autor, o en `main` (AH-19).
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
        // `@#main` nombra a todo el mundo: es `@all` (E27).
        if board::names_main(text) {
            return tool_error(texts::E27);
        }
        if !self.post_allowed(&anthill_id, &who) {
            return tool_error(texts::E16);
        }
        // El canal: "main" explícito, uno de la lista, o el por defecto del autor.
        let canal: Option<String> = match text_arg(arguments, "channel") {
            Some("main") => None,
            Some(canal) => {
                let known = self
                    .anthills
                    .get(&anthill_id)
                    .and_then(|anthill| anthill.canales.iter().find(|known| known.nombre == canal));
                match known {
                    None => return tool_error(&texts::e34(canal)),
                    Some(known) if known.archivado => return tool_error(&texts::e35(canal)),
                    Some(_) => Some(canal.to_owned()),
                }
            }
            None => self
                .anthills
                .get(&anthill_id)
                .and_then(|anthill| anthill.miembros.iter().find(|member| member.nombre == who))
                .and_then(|member| member.canales.first().cloned()),
        };
        let Some(post) =
            self.anthill_append(&anthill_id, &who, text, TipoPost::Normal, canal.as_deref())
        else {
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

    /// `read_board`: los mensajes del tablero, o la lista de miembros con `status`. Con `channel`
    /// solo los de ese canal (`*` es todo); sin él, lo que el miembro ve (AH-19).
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
        // El canal pedido: "*" es todo; un nombre, ese canal, archivado incluido; sin él, lo que
        // el miembro ve.
        let canal = text_arg(arguments, "channel");
        if let Some(pedir) = canal.filter(|canal| *canal != "*" && *canal != "main")
            && !self
                .anthills
                .get(&anthill_id)
                .is_some_and(|anthill| anthill.canales.iter().any(|known| known.nombre == pedir))
        {
            return tool_error(&texts::e34(pedir));
        }
        // El miembro que llama ya está en el hormiguero: lo busca el filtro de `sees`.
        let Some(miembro) = self.anthills.get(&anthill_id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|member| member.nombre == who)
                .cloned()
        }) else {
            return tool_error(&texts::e11(&who));
        };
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
        // El filtro se aplica al resultado de la consulta que toque.
        let posts: Vec<PostTablero> = match canal {
            // Sin channel, lo que el miembro ve: main, sus canales y lo que lo nombre.
            None => posts
                .into_iter()
                .filter(|post| board::sees(&miembro, post))
                .collect(),
            Some("*") => posts,
            Some("main") => posts
                .into_iter()
                .filter(|post| post.canal.is_none())
                .collect(),
            Some(canal) => posts
                .into_iter()
                .filter(|post| post.canal.as_deref() == Some(canal))
                .collect(),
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
        // El miembro que llama ya está en el hormiguero: lo busca `concerns`, que quiere el miembro
        // entero, con su papel y sus canales (AH-19).
        let Some(miembro) = self.anthills.get(&anthill_id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|member| member.nombre == who)
                .cloned()
        }) else {
            return tool_error(&texts::e11(&who));
        };
        let limit = u32::try_from(READ_LIMIT_MAX).unwrap_or(u32::MAX);
        let posts = match self.storage.posts_since(&anthill_id, since, limit) {
            Ok(posts) => posts,
            Err(error) => return internal(&error.to_string()),
        };
        let hasta = posts
            .iter()
            .filter(|post| board::concerns(post, &miembro, despertar))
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

    /// `publish_view`: valida y guarda el resumen que publica el narrador (AH-20). No publica nada
    /// en el tablero y no despierta a nadie: el narrador ya se despertará con lo que venga después.
    fn anthill_publish_view(&mut self, id: &ConversacionId, arguments: &Value) -> CommandResult {
        let Some((anthill_id, who)) = self.anthill_caller(id) else {
            return tool_error(texts::E38);
        };
        // Quien llama tiene que ser el narrador vivo: nadie más publica la vista (E38).
        let Some(miembro) = self.anthills.get(&anthill_id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|miembro| miembro.nombre == who && !miembro.eliminado)
                .cloned()
        }) else {
            return tool_error(texts::E38);
        };
        if miembro.papel != PapelMiembro::Narrador {
            return tool_error(texts::E38);
        }
        // `view`: un string se parsea como JSON; un objeto se toma tal cual; sin valor, E39.
        let json = match arguments.get("view") {
            Some(Value::String(text)) => text.clone(),
            Some(view @ Value::Object(_)) => view.to_string(),
            _ => return tool_error(texts::E39),
        };
        // Si no se entiende, se conserva la última vista buena (E40).
        let Ok(mut vista) = view::parse(&json) else {
            return tool_error(texts::E40);
        };
        // La cabeza del tablero y los vivos, para comprobar las referencias.
        let (cabeza, nombres): (u64, Vec<String>) = self
            .anthills
            .get(&anthill_id)
            .map(|anthill| {
                (
                    anthill.cabeza,
                    anthill
                        .miembros
                        .iter()
                        .filter(|miembro| !miembro.eliminado)
                        .map(|miembro| miembro.nombre.clone())
                        .collect(),
                )
            })
            .unwrap_or_default();
        let vivos: Vec<&str> = nombres.iter().map(String::as_str).collect();
        vista = view::validar(vista, cabeza, &vivos);
        // `hasta_seq` y `actualizado_ms` los fija el motor: lo que mande en ellos no cuenta.
        vista.hasta_seq = miembro.leido_hasta;
        vista.actualizado_ms = now_ms();
        if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
            anthill.vista = Some(vista.clone());
        }
        // RA3: guarda y emite `AnthillChanged`, que la pestaña Resumen ya escucha.
        self.save_anthill(&anthill_id);
        tool_result(json!({"status": "published", "until_seq": vista.hasta_seq}).to_string())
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
                if !member.canales.is_empty() {
                    entry.insert("channels".to_owned(), json!(member.canales));
                }
                if let Some(worktree) = &member.worktree {
                    entry.insert("worktree".to_owned(), json!(worktree));
                }
                if let Some(rama) = &member.rama {
                    entry.insert("branch".to_owned(), json!(rama));
                }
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

    /// `anthill` con `action: "add"`: crea un worker y lo arranca. Con `n` o `tasks` crea un grupo
    /// numerado; todas las comprobaciones van antes de crear a nadie. Lo añade el coordinador o uno
    /// de sus workers; un ayudante no añade, porque solo hay un nivel (AH-17). El nuevo lleva en
    /// `anadido_por` a quien lo añade, y su encargo lo firma ese miembro.
    fn anthill_add(&mut self, id: &ConversacionId, role: Role, arguments: &Value) -> CommandResult {
        let Some((anthill_id, quien)) = self.anthill_caller_of(id, role) else {
            return tool_error(&texts::e13("add"));
        };
        // Un ayudante no añade a otros: solo hay un nivel (AH-17).
        if role == Role::AnthillWorker {
            let member = self.anthills.get(&anthill_id).and_then(|anthill| {
                anthill
                    .miembros
                    .iter()
                    .find(|member| member.nombre == quien)
            });
            match member {
                Some(member) if member.anadido_por != "coordinator" => {
                    return tool_error(&texts::e23(&member.anadido_por));
                }
                Some(_) => {}
                None => return tool_error(&texts::e11(&quien)),
            }
        }
        let Some(brief) = text_arg(arguments, "brief") else {
            return tool_error(texts::E04);
        };
        // AH-19: `@#main` en el encargo es `@all` (E27).
        if board::names_main(brief) {
            return tool_error(texts::E27);
        }
        let Some(name) = arguments.get("name").and_then(Value::as_str) else {
            return tool_error(&texts::e05(""));
        };
        if let Err(error) = board::validate_name(name) {
            return tool_error(&error);
        }
        // Un grupo: `n` copias iguales, o un trozo por worker en `tasks`.
        let has_n = arguments.get("n").is_some_and(|value| !value.is_null());
        let has_tasks = arguments.get("tasks").is_some_and(|value| !value.is_null());
        if has_n && has_tasks {
            return tool_error("Usa n o tasks, no los dos.");
        }
        // AH-18: bifurcar crea un solo worker, no un grupo.
        let fork = arguments.get("fork").and_then(Value::as_str);
        if fork.is_some() && (has_n || has_tasks) {
            return tool_error(texts::E25);
        }
        let n = if has_n {
            match u64_arg(arguments, "n") {
                Some(n) if n >= 1 => Some(usize::try_from(n).unwrap_or(usize::MAX)),
                _ => return tool_error("n debe ser 1 o más."),
            }
        } else {
            None
        };
        let tasks = if has_tasks {
            let Some(list) = arguments.get("tasks").and_then(Value::as_array) else {
                return tool_error("tasks debe ser una lista de textos.");
            };
            let mut tasks = Vec::with_capacity(list.len());
            for (index, item) in list.iter().enumerate() {
                let task = item.as_str().unwrap_or_default().trim();
                if task.is_empty() {
                    return tool_error(&format!(
                        "tasks[{index}] está vacío: cada worker necesita su encargo."
                    ));
                }
                tasks.push(task.to_owned());
            }
            // Sin trozos no hay grupo: al menos uno, como con `n`.
            if tasks.is_empty() {
                return tool_error("n debe ser 1 o más.");
            }
            Some(tasks)
        } else {
            None
        };
        let group = n.is_some() || tasks.is_some();
        let count = tasks.as_ref().map_or_else(|| n.unwrap_or(1), Vec::len);
        let live = self.anthills.get(&anthill_id).map_or(0, |anthill| {
            anthill
                .miembros
                .iter()
                .filter(|member| member.papel == PapelMiembro::Worker && !member.eliminado)
                .count()
        });
        // El grupo entero cabe o no se crea ninguno.
        if count > MAX_WORKERS.saturating_sub(live) {
            return tool_error(texts::E10);
        }
        let names = if group {
            board::numbered(name, count)
        } else {
            vec![name.to_owned()]
        };
        // Ni el nombre base ni ninguno del grupo puede estar cogido, vivo o eliminado: `@name` nombra a
        // todo el grupo, y un miembro con el nombre base a secas lo taparía.
        let mut checked: Vec<&str> = names.iter().map(String::as_str).collect();
        if group {
            checked.push(name);
        }
        for candidate in checked {
            if let Some(member) = self.anthills.get(&anthill_id).and_then(|anthill| {
                anthill
                    .miembros
                    .iter()
                    .find(|member| member.nombre == candidate)
            }) {
                return tool_error(&if member.eliminado {
                    texts::e08(candidate)
                } else {
                    texts::e07(candidate)
                });
            }
        }
        let models = self.anthill_models(id);
        // AH-18: con `fork`, el worker nuevo nace con una copia de la conversación de ese miembro.
        // El origen puede ser el coordinador, un worker o un ayudante, vivo o eliminado: su historia
        // sigue ahí. El monitor no tiene conversación, así que no se puede bifurcar. El coordinador se
        // resuelve sin mirar el hormiguero: puede que aún no exista, porque un add lo crea.
        let fork_source = match fork {
            None => None,
            Some(name) => {
                let conversacion = if name == "coordinator" {
                    match role {
                        Role::AnthillCoordinator => Some(id.clone()),
                        _ => self
                            .anthills
                            .get(&anthill_id)
                            .map(|anthill| anthill.coordinador.clone()),
                    }
                } else {
                    self.anthills
                        .get(&anthill_id)
                        .and_then(|anthill| {
                            anthill
                                .miembros
                                .iter()
                                .find(|miembro| miembro.nombre == name)
                                .cloned()
                        })
                        .and_then(|miembro| miembro.conversacion.clone())
                };
                let Some(conversacion) = conversacion else {
                    return tool_error(&texts::e11(name));
                };
                let Some(agente) = self
                    .conversations
                    .get(&conversacion)
                    .map(|state| state.info.conversacion.agente.clone())
                else {
                    return tool_error(&texts::e11(name));
                };
                Some((conversacion, name.to_owned(), agente))
            }
        };
        let model = match text_arg(arguments, "model") {
            Some(asked) => match board::find_model(asked, &models) {
                Some(model) => model.clone(),
                None => {
                    let list: Vec<String> = models.iter().map(board::model_key).collect();
                    return tool_error(&texts::e09(asked, &list.join(", ")));
                }
            },
            None => match &fork_source {
                // AH-18: sin model, el primero de la lista que sea de la CLI del origen.
                Some((_, name, agente)) => {
                    match models.iter().find(|model| model.agente == *agente) {
                        Some(model) => model.clone(),
                        None => return tool_error(&texts::e26(name, agente)),
                    }
                }
                None => match models.first() {
                    Some(model) => model.clone(),
                    // Anthill exige una lista con al menos un modelo: sin ella no hay worker que lanzar.
                    None => return tool_error("No hay modelos de worker en esta conversación."),
                },
            },
        };
        // AH-18: bifurcar no cambia de CLI: el modelo pedido debe ser de la del origen.
        if let Some((_, name, agente)) = &fork_source
            && model.agente != *agente
        {
            return tool_error(&texts::e26(name, agente));
        }
        // AH-18: el origen no puede estar a mitad de un turno: su último mensaje aún se está
        // escribiendo y no se puede copiar. Salvo que el origen sea quien llama: quien llama a
        // `add` siempre está en un turno, así que el coordinador con `fork:"coordinator"` y un
        // worker con su propio nombre se permiten, y la copia lleva la historia guardada hasta
        // ese momento.
        if let Some((conversacion, name, _)) = &fork_source
            && conversacion != id
            && self.conversation_busy(conversacion)
        {
            return tool_error(&texts::e19(name));
        }
        if let Some(error) = self.quota_refusal(&model) {
            return tool_error(&error);
        }
        let share = match arguments.get("workspace") {
            None | Some(Value::Null) => false,
            Some(Value::String(text)) if text.trim() == "inherit" => false,
            Some(Value::String(text)) if text.trim() == "share" => true,
            Some(_) => return tool_error("workspace debe ser inherit o share."),
        };
        if share {
            let first = self
                .conversations
                .get(id)
                .and_then(|state| state.info.conversacion.raices.first().cloned());
            if !first.is_some_and(|root| root.es_git) {
                return tool_error(
                    "workspace share necesita un repositorio de Git en la primera carpeta.",
                );
            }
        }
        // AH-19: los canales del worker nuevo. El encargo se publica en el primero, que pasa a ser
        // su canal por defecto.
        let channels: Vec<&str> = match arguments.get("channels") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(list)) => match list.iter().map(Value::as_str).collect() {
                Some(names) => names,
                None => return tool_error("channels debe ser una lista de canales."),
            },
            Some(_) => return tool_error("channels debe ser una lista de canales."),
        };
        // Cada nombre, tras trim, debe existir (E34) y no estar archivado (E35). Los repetidos se
        // quitan: vale el primero.
        let mut canales: Vec<String> = Vec::new();
        for name in channels.iter().copied().map(str::trim) {
            match self
                .anthills
                .get(&anthill_id)
                .and_then(|anthill| anthill.canales.iter().find(|canal| canal.nombre == name))
            {
                Some(canal) if canal.archivado => return tool_error(&texts::e35(name)),
                Some(_) => {
                    if !canales.iter().any(|suyo| suyo == name) {
                        canales.push(name.to_owned());
                    }
                }
                None => return tool_error(&texts::e34(name)),
            }
        }
        // El hormiguero del coordinador nace aquí; el de un worker ya existe, porque él es miembro.
        if role == Role::AnthillCoordinator {
            self.ensure_anthill(id);
        }
        // AH-18: de qué conversación se copia la historia, y de qué miembro.
        let fork = fork_source
            .as_ref()
            .map(|(conversacion, name, _)| (conversacion, name.as_str()));
        // Todo lo que piden las copias, que es lo mismo para el grupo entero.
        let alta = AltaWorker {
            modelo: &model,
            worktree: share,
            fork,
            canales: &canales,
        };
        let mut created: Vec<Alta> = Vec::new();
        for (index, worker) in names.iter().enumerate() {
            let encargo = match &tasks {
                Some(tasks) => format!("Tu parte: {}\n\n{brief}", tasks[index]),
                None => brief.to_owned(),
            };
            match self.anthill_create_worker(id, worker, &encargo, &alta) {
                Ok(made) => created.push(made),
                Err(error) => return tool_error(&error),
            }
        }
        // AH-20: con los encargos ya en el tablero, el narrador lee y publica su primera vista.
        self.anthill_narrator_start(&anthill_id);
        let model = board::model_key(&model);
        let tail = add_note_tail(&quien);
        if !group {
            let (worker, seq, share) = &created[0];
            let mut answer = json!({
                "status": "added",
                "name": name,
                "model": model,
                "conversation_id": worker.0,
                "note": format!("El encargo está en el tablero como #{seq}. {tail}"),
            });
            if let Some((folder, branch)) = share {
                answer["workspace"] = json!(folder);
                answer["branch"] = json!(branch);
                answer["note"] = json!(texts::nota_share(*seq, folder, branch, &tail));
            }
            return tool_result(answer.to_string());
        }
        let first = created[0].1;
        let ids: Vec<&str> = created
            .iter()
            .map(|(worker, _, _)| worker.0.as_str())
            .collect();
        tool_result(
            json!({
                "status": "added",
                "names": names,
                "model": model,
                "conversation_ids": ids,
                "note": format!("Los encargos están en el tablero desde #{first}. {tail}"),
            })
            .to_string(),
        )
    }

    /// El hormiguero al que pertenece una conversación y el nombre de quien habla desde ella: el
    /// suyo si es un worker, `coordinator` y el propio si es la del coordinador.
    fn anthill_home_of(&self, id: &ConversacionId) -> Option<(HormigueroId, String)> {
        let conversacion = &self.conversations.get(id)?.info.conversacion;
        Some(match &conversacion.hormiga {
            Some(hormiga) => (hormiga.hormiguero.clone(), hormiga.nombre.clone()),
            None => (HormigueroId(id.0.clone()), "coordinator".to_owned()),
        })
    }

    /// Crea un worker ya comprobado: su conversación, su encargo en el tablero y su miembro. Sin
    /// `worktree`, le pide el primer turno; con él, espera a que su worktree esté creado. Quien lo
    /// añade se deduce de `id`: firma el encargo y queda en `anadido_por` (AH-17). Con `fork`
    /// (AH-18) la conversación se bifurca de la del origen con la misma mecánica de la orden de
    /// bifurcar, y su primer turno lleva la historia copiada y el aviso T7e. Con `canales` (AH-19),
    /// el miembro queda apuntado a ellos y el encargo se publica en el primero.
    fn anthill_create_worker(
        &mut self,
        id: &ConversacionId,
        name: &str,
        brief: &str,
        alta: &AltaWorker<'_>,
    ) -> Result<Alta, String> {
        let Some(parent) = self.conversations.get(id).map(|state| state.info.clone()) else {
            return Err(texts::E01.to_owned());
        };
        // El hormiguero y el nombre de quien añade, del mismo sitio del que salió la comprobación
        // de `add`.
        let Some((anthill_id, quien)) = self.anthill_home_of(id) else {
            return Err(texts::E01.to_owned());
        };
        // AH-18: la historia del origen, sus raíces reescritas y el punto hasta el que se copió. El
        // error es el de la orden de bifurcar, tal cual. Sin último mensaje (un origen recién creado,
        // con su primer turno sin llegar a empezar) la copia nace con la historia vacía.
        let forked = match alta.fork {
            Some((source, origen)) => {
                let hasta = self
                    .conversations
                    .get(source)
                    .and_then(|state| state.last_message.clone());
                let bifurcada = hasta.clone().map(|mensaje| Bifurcacion {
                    conversacion: source.clone(),
                    mensaje,
                });
                match self.fork_material(source, hasta.as_ref()) {
                    Ok(material) => Some((material, origen.to_owned(), bifurcada)),
                    Err((_, message)) => return Err(message),
                }
            }
            None => None,
        };
        // Mismas raíces y mismo modo que quien lo añade, como un worker de Orquestar: así un
        // ayudante hereda los permisos del coordinador y nunca más (invariante 2 de la guía). Con
        // fork, las raíces son las de la conversación copiada (las mismas carpetas que las del
        // coordinador) y el modo, el del coordinador.
        let mut roots = match &forked {
            Some((material, _, _)) => material.roots.clone(),
            None => parent.conversacion.raices.clone(),
        };
        if forked.is_none() {
            for root in &mut roots {
                root.id = RaizId(self.next_id("r"));
            }
        }
        for root in &mut roots {
            root.origen = OrigenRaiz::Concesion;
            if root.estado_config == EstadoConfig::SinCargar {
                root.estado_config = EstadoConfig::Rechazada;
            }
        }
        // AH-23: con `share`, la carpeta y la rama del worktree. El sufijo son 8 caracteres
        // hexadecimales al azar: no choca con el de otro enjambre del mismo repositorio.
        let share: Option<(String, String, String)> = if alta.worktree {
            roots.first().map(|root| {
                let mut bytes = [0_u8; 4];
                if getrandom::fill(&mut bytes).is_err() {
                    bytes = now_ms().to_le_bytes()[..4].try_into().unwrap_or([0; 4]);
                }
                let suffix: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
                (
                    root.ruta.clone(),
                    format!("{}.worktrees\\anthill-{name}-{suffix}", root.ruta),
                    format!("anthill/{name}-{suffix}"),
                )
            })
        } else {
            None
        };
        let permission_parent = match &forked {
            Some(_) => self
                .conversations
                .get(&ConversacionId(anthill_id.0.clone()))
                .map(|state| &state.info.conversacion)
                .unwrap_or(&parent.conversacion),
            None => &parent.conversacion,
        };
        let Some(worker_manifest) = self.registry.get(&alta.modelo.agente).cloned() else {
            return Err(format!("{} no existe.", alta.modelo.agente));
        };
        let preset = self.worker_preset(
            permission_parent,
            &worker_manifest,
            permission_parent.modo_permisos,
        );
        let modo_permisos = preset.modo;
        let worker_id = ConversacionId(self.next_id("c"));
        let info = ConversationInfo {
            conversacion: Conversacion {
                id: worker_id.clone(),
                espacio: parent.conversacion.espacio.clone(),
                titulo: format!("Anthill · {name}"),
                titulo_manual: false,
                raices: roots.clone(),
                forma_trabajo: FormaTrabajo::Directo,
                modo_permisos,
                preajuste_permisos: Some(preset.id),
                agente_sesion: None,
                agente: alta.modelo.agente.clone(),
                modelo: alta.modelo.modelo.clone(),
                esfuerzo: alta.modelo.esfuerzo.clone(),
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
                // AH-18: de qué conversación y de qué mensaje nació, como la copia de la orden de
                // bifurcar.
                bifurcada_de: match &forked {
                    Some((_, _, bifurcada)) => bifurcada.clone(),
                    None => None,
                },
                anthill: EquipoAnthill::default(),
                hormiga: Some(Hormiga {
                    hormiguero: anthill_id.clone(),
                    nombre: name.to_owned(),
                }),
            },
            turn: TurnState::Idle,
            updated_at_ms: now_ms(),
            en_cola: Vec::new(),
            comandos_proyecto: Vec::new(),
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
        // AH-18: los mensajes del origen se copian con la misma función de la orden de bifurcar.
        if let Some((material, _, _)) = &forked {
            self.fork_copy(&worker_id, material);
        }
        self.emit(CoreEvent::ConversationChanged { info });
        self.share_grants(id, &worker_id, &roots);
        let push = self.user_asked_push(id);
        if !push {
            self.ask_before_push(&worker_id);
        }
        let Some(post) = self.anthill_append(
            &anthill_id,
            &quien,
            &format!("@{name} {brief}"),
            TipoPost::Encargo,
            // AH-19: el encargo va en el primer canal del worker nuevo, que es su canal por
            // defecto.
            alta.canales.first().map(String::as_str),
        ) else {
            return Err(
                "No se pudo guardar el encargo en el tablero. Vuelve a intentarlo.".to_owned(),
            );
        };
        let seq = post.seq;
        if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
            // Un worker nuevo reabre el enjambre: `[done]` se puede volver a publicar después.
            anthill.terminado = false;
            anthill.miembros.push(Miembro {
                nombre: name.to_owned(),
                papel: PapelMiembro::Worker,
                conversacion: Some(worker_id.clone()),
                agente: alta.modelo.agente.clone(),
                modelo: alta.modelo.modelo.clone(),
                estado: EstadoMiembro::Esperando,
                despertar: Despertar::Menciones,
                espera_desde: seq,
                leido_hasta: seq,
                avisado_hasta: seq,
                guardia_hasta: 0,
                ultimo_post: None,
                ultimo_post_ms: None,
                anadido_por: quien.to_owned(),
                encargo: Some(seq),
                worktree: None,
                rama: share.as_ref().map(|(_, _, branch)| branch.clone()),
                canales: alta.canales.to_vec(),
                eliminado: false,
            });
        }
        self.save_anthill(&anthill_id);
        // El worker nuevo ya está en el hormiguero con su encargo leído y avisado: no se le timbra dos
        // veces por él. A los demás, si el encargo los nombra, sí.
        self.anthill_ring(&anthill_id, &post);
        if alta.worktree {
            let Some((base, folder, branch)) = share.clone() else {
                return Err(
                    "workspace share necesita un repositorio de Git en la primera carpeta."
                        .to_owned(),
                );
            };
            // Su worktree es lento: se crea fuera del actor (R6) y su primer turno espera a tenerlo.
            let git = self.git_at(&base);
            let git_dir = self.config.data_dir.join("git");
            let messages = self.messages.clone();
            let hormiguero = anthill_id.clone();
            let nombre = name.to_owned();
            // AH-18: la historia copiada espera con su primer turno a que el worktree esté.
            if let Some((material, origen, _)) = &forked {
                self.anthill_forks_pending.insert(
                    (anthill_id.clone(), name.to_owned()),
                    ForkPending {
                        origen: origen.clone(),
                        historia: material.history.clone(),
                    },
                );
            }
            self.anthill_worktrees_pending
                .insert((hormiguero.clone(), nombre.clone()));
            tokio::spawn(async move {
                let result = crate::writers::share_worktree_of(git, git_dir, folder, branch)
                    .await
                    .map_err(|error| error.to_string());
                let _ = messages
                    .send(crate::Message::AnthillWorktreeReady {
                        hormiguero,
                        nombre,
                        result,
                    })
                    .await;
            });
        } else {
            // AH-18: con la historia copiada delante y el aviso de quién era.
            let fork_turn = forked
                .as_ref()
                .map(|(material, origen, _)| (origen.as_str(), material.history.as_str()));
            self.anthill_first_turn(&anthill_id, &worker_id, name, seq, brief, fork_turn);
        }
        Ok((
            worker_id,
            seq,
            share.map(|(_, folder, branch)| (folder, branch)),
        ))
    }

    /// Crea la conversación y el miembro del narrador (AH-20). Lo llama `ensure_anthill` cuando el
    /// usuario encendió el resumen: el narrador lo añade el motor, no el coordinador. Sin encargo y
    /// sin publicar nada en el tablero: el narrador no habla. Espera siempre con `Cualquiera`.
    fn anthill_create_narrator(&mut self, id: &ConversacionId, model: &ModeloWorker) {
        let anthill_id = HormigueroId(id.0.clone());
        let Some(parent) = self.conversations.get(id).map(|state| state.info.clone()) else {
            return;
        };
        // Mismas raíces reescritas y mismo modo que su coordinador, como un worker (invariante 2).
        let mut roots = parent.conversacion.raices.clone();
        for root in &mut roots {
            root.id = RaizId(self.next_id("r"));
            root.origen = OrigenRaiz::Concesion;
            if root.estado_config == EstadoConfig::SinCargar {
                root.estado_config = EstadoConfig::Rechazada;
            }
        }
        let preset = self.registry.get(&model.agente).map(|manifest| {
            self.worker_preset(
                &parent.conversacion,
                manifest,
                parent.conversacion.modo_permisos,
            )
        });
        let modo_permisos = preset
            .as_ref()
            .map_or(parent.conversacion.modo_permisos, |preset| preset.modo);
        let preajuste_permisos = preset.map(|preset| preset.id);
        let narrator_id = ConversacionId(self.next_id("c"));
        let info = ConversationInfo {
            conversacion: Conversacion {
                id: narrator_id.clone(),
                espacio: parent.conversacion.espacio.clone(),
                titulo: "Anthill · narrator".to_owned(),
                titulo_manual: false,
                raices: roots.clone(),
                forma_trabajo: FormaTrabajo::Directo,
                modo_permisos,
                preajuste_permisos,
                agente_sesion: None,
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
                    nombre: "narrator".to_owned(),
                }),
            },
            turn: TurnState::Idle,
            updated_at_ms: now_ms(),
            en_cola: Vec::new(),
            comandos_proyecto: Vec::new(),
        };
        self.conversations.insert(
            narrator_id.clone(),
            ConversationState {
                info: info.clone(),
                provider_session: None,
                last_message: None,
                retry: None,
                fallback_used: false,
                pending_history: None,
            },
        );
        self.save_conversation(&narrator_id);
        self.emit(CoreEvent::ConversationChanged { info });
        // Con `share_grants`, como un worker; sin `ask_before_push`: no escribe nunca.
        self.share_grants(id, &narrator_id, &roots);
        if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
            anthill.miembros.push(Miembro {
                nombre: "narrator".to_owned(),
                papel: PapelMiembro::Narrador,
                conversacion: Some(narrator_id.clone()),
                agente: model.agente.clone(),
                modelo: model.modelo.clone(),
                estado: EstadoMiembro::Esperando,
                despertar: Despertar::Cualquiera,
                espera_desde: 0,
                leido_hasta: 0,
                avisado_hasta: 0,
                guardia_hasta: 0,
                ultimo_post: None,
                ultimo_post_ms: None,
                anadido_por: "agentforge".to_owned(),
                encargo: None,
                worktree: None,
                rama: None,
                canales: Vec::new(),
                eliminado: false,
            });
        }
        self.save_anthill(&anthill_id);
    }

    /// Pide el primer turno del narrador si aún no ha dado ninguno: lee el tablero entero y publica
    /// su primera vista. La llaman `add` y `title` al terminar, y `load_anthills` al arrancar.
    fn anthill_narrator_start(&mut self, id: &HormigueroId) {
        let Some(miembro) = self.anthills.get(id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|miembro| miembro.papel == PapelMiembro::Narrador && !miembro.eliminado)
                .cloned()
        }) else {
            return;
        };
        let Some(conversacion) = miembro.conversacion.clone() else {
            return;
        };
        match self
            .storage
            .messages_page(&conversacion, None, 20, usize::MAX)
        {
            // Ya contestó alguna vez: no se le pide otro primer turno. El aviso de «interrumpido»
            // también es del agente, pero no cuenta como respuesta, como en `resume_first_turn`.
            Ok((messages, _)) if messages.iter().any(answered) => return,
            Ok(_) => {}
            Err(error) => {
                tracing::error!(%error, "no se pudo leer el hilo del narrador de Anthill");
                return;
            }
        }
        let titulo = self
            .anthills
            .get(id)
            .map_or_else(String::new, |anthill| anthill.titulo.clone());
        let _ = self.request_turn(
            conversacion,
            vec![Parte::Notice {
                texto: "Resumen: empieza".to_owned(),
            }],
            texts::narrator_first_prompt(&titulo),
        );
    }

    /// El primer turno de un worker: su encargo como aviso y sus reglas con el encargo (T7a). Con
    /// `fork` (AH-18), delante van la historia copiada de su origen y el aviso T7e. Con canales
    /// (AH-19), sus reglas llevan el párrafo de T2.
    fn anthill_first_turn(
        &mut self,
        id: &HormigueroId,
        conversation: &ConversacionId,
        name: &str,
        seq: u64,
        brief: &str,
        fork: Option<(&str, &str)>,
    ) {
        let push = self.user_asked_push(&ConversacionId(id.0.clone()));
        let (canales, worktree) = self
            .anthills
            .get(id)
            .and_then(|anthill| anthill.miembros.iter().find(|member| member.nombre == name))
            .map(|member| {
                let worktree = member.worktree.clone().zip(member.rama.clone());
                (member.canales.clone(), worktree)
            })
            .unwrap_or_default();
        let puesto = texts::Puesto {
            canales: &canales,
            worktree: worktree
                .as_ref()
                .map(|(ruta, rama)| (ruta.as_str(), rama.as_str())),
        };
        let prompt = match fork {
            Some((origen, history)) => {
                texts::forked_first_prompt(name, origen, push, seq, brief, history, &puesto)
            }
            None => texts::first_prompt(name, push, seq, brief, &puesto),
        };
        let _ = self.request_turn(
            conversation.clone(),
            vec![Parte::Notice {
                texto: format!("Encargo (#{seq}): {brief}"),
            }],
            prompt,
        );
    }

    /// El número y el texto del encargo de un worker, leídos del tablero.
    fn anthill_encargo(&self, id: &HormigueroId, name: &str) -> Option<(u64, String)> {
        let seq = self
            .anthills
            .get(id)?
            .miembros
            .iter()
            .find(|member| member.nombre == name)?
            .encargo?;
        let posts = match self.storage.posts_by_seq(id, &[seq]) {
            Ok(posts) => posts,
            Err(error) => {
                tracing::error!(%error, "no se pudo leer el encargo de un worker de Anthill");
                return None;
            }
        };
        let texto = posts.first()?.texto.clone();
        let brief = texto
            .strip_prefix(&format!("@{name} "))
            .unwrap_or(&texto)
            .to_owned();
        Some((seq, brief))
    }

    /// El worktree propio de un worker está listo, o no se pudo crear. Si está, su primera raíz pasa a
    /// ser la del worktree y empieza su primer turno; si no, el monitor avisa al coordinador y el worker
    /// no arranca.
    pub(crate) fn anthill_worktree_ready(
        &mut self,
        id: &HormigueroId,
        name: &str,
        result: Result<String, String>,
    ) {
        self.anthill_worktrees_pending
            .remove(&(id.clone(), name.to_owned()));
        let Some(miembro) = self.anthills.get(id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|member| member.nombre == name)
                .cloned()
        }) else {
            return;
        };
        // Eliminado mientras se creaba: no arranca. Si el worktree se creó, está recién hecho y limpio:
        // se borra con su rama (AH-24).
        if miembro.eliminado {
            if let Ok(path) = result
                && let Some(rama) = miembro.rama.clone()
                && let Some(base) = self.anthill_base_folder(id)
            {
                if let Some(anthill) = self.anthills.get_mut(id)
                    && let Some(member) = anthill
                        .miembros
                        .iter_mut()
                        .find(|member| member.nombre == name)
                {
                    member.worktree = Some(path.clone());
                }
                self.spawn_worktree_clean(id, name, &miembro.anadido_por, base, path, rama);
            }
            return;
        }
        let Some(conversation) = miembro.conversacion.clone() else {
            return;
        };
        // Su historia bifurcada espera aquí con el primer turno: se consuma llegue como llegue el
        // worktree, porque sin él no hay turno (AH-18).
        let fork = self
            .anthill_forks_pending
            .remove(&(id.clone(), name.to_owned()));
        let fork_turn = fork
            .as_ref()
            .map(|pendiente| (pendiente.origen.as_str(), pendiente.historia.as_str()));
        match result {
            Ok(path) => {
                if let Some(state) = self.conversations.get_mut(&conversation) {
                    if let Some(root) = state.info.conversacion.raices.first_mut() {
                        root.ruta.clone_from(&path);
                        root.es_git = true;
                    }
                    let info = state.info.clone();
                    self.save_conversation(&conversation);
                    self.emit(CoreEvent::ConversationChanged { info });
                }
                if let Some(anthill) = self.anthills.get_mut(id)
                    && let Some(member) = anthill
                        .miembros
                        .iter_mut()
                        .find(|member| member.nombre == name)
                {
                    member.worktree = Some(path);
                }
                self.save_anthill(id);
                // Ahora sí: el primer turno, ya con su carpeta. Con la historia copiada si nació
                // bifurcado (AH-18), que esperaba aquí con él.
                if let Some((seq, encargo)) = self.anthill_encargo(id, name) {
                    self.anthill_first_turn(id, &conversation, name, seq, &encargo, fork_turn);
                }
            }
            Err(error) => {
                // AH-24: sin worktree no trabaja: se le elimina, y el aviso no lo nombra con `@`
                // para que no lo despierte, porque su carpeta es la del coordinador.
                let _ = self.anthill_kill_member(id, name, "monitor");
                if let Some(anthill) = self.anthills.get_mut(id)
                    && let Some(member) = anthill
                        .miembros
                        .iter_mut()
                        .find(|member| member.nombre == name)
                {
                    member.rama = None;
                }
                self.save_anthill(id);
                let texto = texts::m8(name, &error);
                if let Some(post) =
                    self.anthill_append(id, "monitor", &texto, TipoPost::Sistema, None)
                {
                    self.anthill_ring(id, &post);
                }
            }
        }
    }

    /// `anthill` con `action: "model"`: cambia el modelo de un worker que espera, a otro de su misma CLI
    /// y de la lista de workers del coordinador, y le pide un turno. El coordinador cambia a
    /// cualquiera; un worker, solo a los que añadió él (AH-17).
    fn anthill_model(
        &mut self,
        id: &ConversacionId,
        role: Role,
        arguments: &Value,
    ) -> CommandResult {
        let Some((anthill_id, quien)) = self.anthill_caller_of(id, role) else {
            return tool_error(&texts::e13("model"));
        };
        if !self.anthills.contains_key(&anthill_id) {
            return tool_error(texts::E21);
        }
        let name = arguments
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if name.is_empty() || name == "coordinator" {
            return tool_error("Tu modelo lo cambia el usuario en el selector de la conversación.");
        }
        let Some(member) = self.anthills.get(&anthill_id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|member| member.nombre == name)
                .cloned()
        }) else {
            return tool_error(&texts::e11(name));
        };
        if member.eliminado {
            return tool_error(&texts::e08(name));
        }
        // AH-20: el modelo del narrador lo elige el usuario en el selector, antes del e11 de los
        // que no son workers.
        if member.papel == PapelMiembro::Narrador {
            return tool_error(texts::E42);
        }
        if member.papel != PapelMiembro::Worker {
            return tool_error(&texts::e11(name));
        }
        // Un worker solo cambia a los que añadió él (AH-17); el coordinador, a todos.
        if role == Role::AnthillWorker && member.anadido_por != quien {
            return tool_error(&texts::e24("model", name));
        }
        let Some(asked) = text_arg(arguments, "model") else {
            return tool_error("Falta model: el modelo al que cambiarlo.");
        };
        let models = self.anthill_models(id);
        let Some(model) = board::find_model(asked, &models).cloned() else {
            let list: Vec<String> = models.iter().map(board::model_key).collect();
            return tool_error(&texts::e09(asked, &list.join(", ")));
        };
        if model.agente != member.agente {
            return tool_error(&texts::e20(name, &member.agente));
        }
        if let Some(error) = self.quota_refusal(&model) {
            return tool_error(&error);
        }
        let Some(conversation) = member.conversacion.clone() else {
            return tool_error(&texts::e11(name));
        };
        if self.conversation_busy(&conversation) {
            return tool_error(&texts::e19(name));
        }
        if let Some(state) = self.conversations.get_mut(&conversation) {
            state.info.conversacion.modelo = model.modelo.clone();
            state.info.conversacion.esfuerzo = model.esfuerzo.clone();
            let info = state.info.clone();
            self.save_conversation(&conversation);
            self.emit(CoreEvent::ConversationChanged { info });
        }
        if let Some(anthill) = self.anthills.get_mut(&anthill_id)
            && let Some(member) = anthill
                .miembros
                .iter_mut()
                .find(|member| member.nombre == name)
        {
            member.modelo = model.modelo.clone();
        }
        self.save_anthill(&anthill_id);
        let model = board::model_key(&model);
        let _ = self.request_turn(
            conversation,
            vec![Parte::Notice {
                texto: format!("Modelo cambiado a {model}"),
            }],
            texts::switched_prompt(&quien, &model),
        );
        tool_result(json!({"status": "switched", "name": name, "model": model}).to_string())
    }

    /// `anthill` con `action:"channel"`: crea, apunta, desapunta, archiva o lista los canales. Crear
    /// y archivar, solo el coordinador. Apuntarse y desapuntarse, cualquiera; apuntar o desapuntar
    /// a otro, solo el coordinador.
    fn anthill_channel(
        &mut self,
        id: &ConversacionId,
        role: Role,
        arguments: &Value,
    ) -> CommandResult {
        let Some(op) = text_arg(arguments, "op") else {
            return tool_error(texts::E28);
        };
        match op {
            // Crear un canal crea el hormiguero, como lo crea `title`.
            "create" => {
                if role != Role::AnthillCoordinator {
                    return tool_error(&texts::e13("channel"));
                }
                let Some(nombre) = text_arg(arguments, "channel") else {
                    return tool_error(texts::E32);
                };
                if let Err(error) = board::validate_channel(nombre) {
                    return tool_error(&error);
                }
                self.ensure_anthill(id);
                let anthill_id = HormigueroId(id.0.clone());
                if self.anthills.get(&anthill_id).is_some_and(|anthill| {
                    anthill.canales.iter().any(|canal| canal.nombre == nombre)
                }) {
                    return tool_error(&texts::e33(nombre));
                }
                let tema: String = text_arg(arguments, "topic")
                    .unwrap_or_default()
                    .trim()
                    .chars()
                    .take(TOPIC_CHARS)
                    .collect();
                if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
                    anthill.canales.push(Canal {
                        nombre: nombre.to_owned(),
                        tema: tema.clone(),
                        creado_por: "coordinator".to_owned(),
                        archivado: false,
                    });
                }
                self.save_anthill(&anthill_id);
                tool_result(
                    json!({"status": "created", "channel": nombre, "topic": tema}).to_string(),
                )
            }
            "subscribe" | "unsubscribe" => {
                let subscribe = op == "subscribe";
                let Some((anthill_id, quien)) = self.anthill_caller_of(id, role) else {
                    return tool_error(&texts::e13("channel"));
                };
                // La misma comprobación que hacen `kill` y `model`: `anthill_caller_of` no la hace.
                if !self.anthills.contains_key(&anthill_id) {
                    return tool_error(texts::E21);
                }
                let Some(canal) = text_arg(arguments, "channel") else {
                    return tool_error(texts::E32);
                };
                // `main` y los desconocidos no están en la lista: nadie se apunta a lo que ya ve.
                let Some(known) = self
                    .anthills
                    .get(&anthill_id)
                    .and_then(|anthill| anthill.canales.iter().find(|known| known.nombre == canal))
                    .cloned()
                else {
                    return tool_error(&texts::e34(canal));
                };
                // Salir se puede siempre; apuntarse, no en un canal archivado.
                if subscribe && known.archivado {
                    return tool_error(&texts::e35(canal));
                }
                // Sin `name`, quien llama; con `name`, el miembro que se apunta o se quita.
                let objetivo = text_arg(arguments, "name")
                    .unwrap_or(quien.as_str())
                    .to_owned();
                let Some(member) = self.anthills.get(&anthill_id).and_then(|anthill| {
                    anthill
                        .miembros
                        .iter()
                        .find(|member| member.nombre == objetivo)
                        .cloned()
                }) else {
                    return tool_error(&texts::e11(&objetivo));
                };
                if member.eliminado {
                    return tool_error(&texts::e08(&objetivo));
                }
                if member.papel != PapelMiembro::Worker {
                    return tool_error(&texts::e36(&objetivo));
                }
                if role == Role::AnthillWorker && objetivo != quien {
                    return tool_error(&texts::e37(&objetivo));
                }
                if let Some(anthill) = self.anthills.get_mut(&anthill_id)
                    && let Some(member) = anthill
                        .miembros
                        .iter_mut()
                        .find(|member| member.nombre == objetivo)
                {
                    if subscribe && !member.canales.contains(&canal.to_owned()) {
                        member.canales.push(canal.to_owned());
                    }
                    if !subscribe {
                        member.canales.retain(|suyo| suyo != canal);
                    }
                }
                self.save_anthill(&anthill_id);
                let status = if subscribe {
                    "subscribed"
                } else {
                    "unsubscribed"
                };
                tool_result(
                    json!({"status": status, "channel": canal, "name": objetivo}).to_string(),
                )
            }
            // Archivar sin enjambre no tiene sentido: no lo crea.
            "archive" => {
                if role != Role::AnthillCoordinator {
                    return tool_error(&texts::e13("channel"));
                }
                let anthill_id = HormigueroId(id.0.clone());
                let Some(anthill) = self.anthills.get(&anthill_id) else {
                    return tool_error(texts::E21);
                };
                let Some(canal) = text_arg(arguments, "channel") else {
                    return tool_error(texts::E32);
                };
                if !anthill.canales.iter().any(|known| known.nombre == canal) {
                    return tool_error(&texts::e34(canal));
                }
                if let Some(anthill) = self.anthills.get_mut(&anthill_id) {
                    for known in &mut anthill.canales {
                        if known.nombre == canal {
                            known.archivado = true;
                        }
                    }
                }
                self.save_anthill(&anthill_id);
                tool_result(json!({"status": "archived", "channel": canal}).to_string())
            }
            "list" => {
                let Some((anthill_id, quien)) = self.anthill_caller_of(id, role) else {
                    return tool_error(&texts::e13("channel"));
                };
                let Some(anthill) = self.anthills.get(&anthill_id) else {
                    return tool_error(texts::E21);
                };
                let channels: Vec<Value> = anthill
                    .canales
                    .iter()
                    .map(|canal| {
                        let members: Vec<&str> = anthill
                            .miembros
                            .iter()
                            .filter(|member| {
                                !member.eliminado && member.canales.contains(&canal.nombre)
                            })
                            .map(|member| member.nombre.as_str())
                            .collect();
                        json!({
                            "name": canal.nombre,
                            "topic": canal.tema,
                            "archived": canal.archivado,
                            "created_by": canal.creado_por,
                            "members": members,
                        })
                    })
                    .collect();
                let you: Vec<&str> = anthill
                    .miembros
                    .iter()
                    .find(|member| member.nombre == quien)
                    .map(|member| member.canales.iter().map(String::as_str).collect())
                    .unwrap_or_default();
                tool_result(json!({"channels": channels, "you": you}).to_string())
            }
            other => tool_error(&texts::e29(other)),
        }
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
        // AH-20: con el título ya puesto, que T7f se lo dice, el narrador empieza.
        self.anthill_narrator_start(&anthill_id);
        tool_result(json!({"status": "titled", "title": title}).to_string())
    }

    /// `anthill` con `action: "kill"`: elimina a un worker para siempre. Con el nombre base de un grupo,
    /// los elimina todos. No publica en el tablero. Su worktree propio, si tiene, se borra con su rama
    /// solo si no queda nada sin fusionar; si queda algo, se deja y el monitor lo dice (AH-24). Sus
    /// ayudantes siguen vivos: nadie más los elimina (AH-17). El coordinador elimina a cualquiera; un
    /// worker, solo a los que añadió él.
    fn anthill_kill(
        &mut self,
        id: &ConversacionId,
        role: Role,
        arguments: &Value,
    ) -> CommandResult {
        let Some((anthill_id, quien)) = self.anthill_caller_of(id, role) else {
            return tool_error(&texts::e13("kill"));
        };
        if !self.anthills.contains_key(&anthill_id) {
            return tool_error(texts::E21);
        }
        let name = arguments
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if let Some(names) = self.anthill_group_names(&anthill_id, name) {
            // Un worker solo elimina a los que añadió él (AH-17).
            if role == Role::AnthillWorker
                && let Some(ajeno) = self.anthill_foreign(&anthill_id, &quien, &names)
            {
                return tool_error(&texts::e24("kill", &ajeno));
            }
            let mut killed = Vec::new();
            for member in names {
                if let Err(error) = self.anthill_kill_and_clean(&anthill_id, &member, &quien) {
                    return tool_error(&error);
                }
                killed.push(member);
            }
            let mut answer = json!({"status": "killed", "names": killed});
            if let Some(note) = self.anthill_live_helpers_note(&anthill_id, &killed) {
                answer["note"] = json!(note);
            }
            return tool_result(answer.to_string());
        }
        let name = arguments
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let Some(member) = self.anthills.get(&anthill_id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|member| member.nombre == name)
                .cloned()
        }) else {
            return tool_error(&texts::e11(name));
        };
        // AH-20: el narrador lo enciende y lo apaga el usuario, no el tablero.
        if member.papel == PapelMiembro::Narrador {
            return tool_error(texts::E41);
        }
        // Un worker solo elimina a los que añadió él (AH-17); el coordinador, a todos.
        if role == Role::AnthillWorker && member.anadido_por != quien {
            return tool_error(&texts::e24("kill", name));
        }
        let worktree = member.worktree.clone();
        let cleans = member.rama.is_some() && !member.eliminado;
        match self.anthill_kill_and_clean(&anthill_id, name, &quien) {
            Ok(()) => {
                let mut answer = json!({"status": "killed", "name": name});
                let mut notes = Vec::new();
                if let Some(path) = worktree {
                    answer["worktree"] = json!(path);
                    if cleans {
                        notes.push(texts::KILL_WORKTREE_NOTE.to_owned());
                    }
                }
                if let Some(note) = self
                    .anthill_live_helpers_note(&anthill_id, std::slice::from_ref(&name.to_owned()))
                {
                    notes.push(note);
                }
                if !notes.is_empty() {
                    answer["note"] = json!(notes.join(" "));
                }
                tool_result(answer.to_string())
            }
            Err(error) => tool_error(&error),
        }
    }

    /// El primero de `names` que no fue añadido por `quien`, si hay alguno: un worker solo usa `kill`
    /// con los suyos (AH-17).
    fn anthill_foreign(&self, id: &HormigueroId, quien: &str, names: &[String]) -> Option<String> {
        let anthill = self.anthills.get(id)?;
        names.iter().find_map(|name| {
            let member = anthill
                .miembros
                .iter()
                .find(|member| member.nombre == *name)?;
            (member.anadido_por != quien).then(|| name.clone())
        })
    }

    /// La nota de un `kill` que deja ayudantes vivos (AH-17): eliminar a un worker no los elimina.
    fn anthill_live_helpers_note(&self, id: &HormigueroId, names: &[String]) -> Option<String> {
        let anthill = self.anthills.get(id)?;
        let helpers: Vec<String> = anthill
            .miembros
            .iter()
            .filter(|member| !member.eliminado && names.contains(&member.anadido_por))
            .map(|member| member.nombre.clone())
            .collect();
        (!helpers.is_empty()).then(|| texts::helpers_note(&helpers.join(", ")))
    }

    /// Los miembros de un grupo numerado, por su nombre base: `name-1`, `name-2`… Si hay un miembro
    /// llamado `name`, el grupo no existe: ese nombre es de otro.
    fn anthill_group_names(&self, id: &HormigueroId, name: &str) -> Option<Vec<String>> {
        let anthill = self.anthills.get(id)?;
        if anthill.miembros.iter().any(|member| member.nombre == name) {
            return None;
        }
        let names: Vec<String> = anthill
            .miembros
            .iter()
            .filter(|member| {
                member
                    .nombre
                    .strip_prefix(name)
                    .and_then(|rest| rest.strip_prefix('-'))
                    .is_some_and(|suffix| {
                        !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit())
                    })
            })
            .map(|member| member.nombre.clone())
            .collect();
        if names.is_empty() { None } else { Some(names) }
    }

    /// La baja de un miembro como la hace `kill`, y la limpieza de su worktree propio si tenía (AH-24).
    fn anthill_kill_and_clean(
        &mut self,
        id: &HormigueroId,
        name: &str,
        quien: &str,
    ) -> Result<(), String> {
        let was_dead = self
            .anthills
            .get(id)
            .and_then(|anthill| anthill.miembros.iter().find(|member| member.nombre == name))
            .is_none_or(|member| member.eliminado);
        self.anthill_kill_member(id, name, quien)?;
        if !was_dead {
            self.anthill_clean_worktree(id, name, quien);
        }
        Ok(())
    }

    /// La primera carpeta del coordinador: de ella salió el worktree de un worker con `share`.
    fn anthill_base_folder(&self, id: &HormigueroId) -> Option<String> {
        let anthill = self.anthills.get(id)?;
        let state = self.conversations.get(&anthill.coordinador)?;
        state
            .info
            .conversacion
            .raices
            .first()
            .map(|root| root.ruta.clone())
    }

    /// Lanza, fuera del actor (R6), la limpieza del worktree y la rama de un worker eliminado. Sin
    /// efecto si aún no tiene worktree: si se está creando, lo limpia `anthill_worktree_ready` al
    /// llegar (AH-24).
    fn anthill_clean_worktree(&mut self, id: &HormigueroId, name: &str, quien: &str) {
        let Some(member) = self
            .anthills
            .get(id)
            .and_then(|anthill| anthill.miembros.iter().find(|member| member.nombre == name))
        else {
            return;
        };
        let (Some(worktree), Some(rama)) = (member.worktree.clone(), member.rama.clone()) else {
            return;
        };
        if let Some(base) = self.anthill_base_folder(id) {
            self.spawn_worktree_clean(id, name, quien, base, worktree, rama);
        }
    }

    /// El `tokio::spawn` de la limpieza, común a `kill` y a un worktree que llega a un worker ya
    /// eliminado (AH-24).
    fn spawn_worktree_clean(
        &self,
        id: &HormigueroId,
        name: &str,
        quien: &str,
        base: String,
        worktree: String,
        rama: String,
    ) {
        let git = self.git_at(&base);
        let git_dir = self.config.data_dir.join("git");
        let messages = self.messages.clone();
        let hormiguero = id.clone();
        let nombre = name.to_owned();
        let quien = quien.to_owned();
        tokio::spawn(async move {
            let result = crate::writers::clean_worktree(git, git_dir, worktree, rama)
                .await
                .map_err(|error| error.to_string());
            let _ = messages
                .send(crate::Message::AnthillWorktreeCleaned {
                    hormiguero,
                    nombre,
                    quien,
                    result,
                })
                .await;
        });
    }

    /// La limpieza de un worktree de un worker eliminado terminó (AH-24). Si no quedaba nada, el
    /// miembro olvida su worktree y su rama; si no, el monitor se lo dice a quien lo eliminó.
    pub(crate) fn anthill_worktree_cleaned(
        &mut self,
        id: &HormigueroId,
        name: &str,
        quien: &str,
        result: Result<crate::writers::Limpieza, String>,
    ) {
        let Some(member) = self.anthills.get(id).and_then(|anthill| {
            anthill
                .miembros
                .iter()
                .find(|member| member.nombre == name)
                .cloned()
        }) else {
            return;
        };
        let ruta = member.worktree.clone().unwrap_or_default();
        let rama = member.rama.clone().unwrap_or_default();
        let texto = match result {
            Ok(crate::writers::Limpieza::Borrado) => {
                if let Some(anthill) = self.anthills.get_mut(id)
                    && let Some(member) = anthill
                        .miembros
                        .iter_mut()
                        .find(|member| member.nombre == name)
                {
                    member.worktree = None;
                    member.rama = None;
                }
                self.save_anthill(id);
                return;
            }
            Ok(crate::writers::Limpieza::Queda {
                sin_confirmar,
                sin_fusionar,
            }) => {
                let mut motivos = Vec::new();
                if sin_confirmar {
                    motivos.push("tiene cambios sin confirmar".to_owned());
                }
                match sin_fusionar {
                    0 => {}
                    1 => motivos.push("tiene un commit sin fusionar".to_owned()),
                    n => motivos.push(format!("tiene {n} commits sin fusionar")),
                }
                texts::m6(quien, name, &ruta, &rama, &motivos.join(" y "))
            }
            Err(error) => texts::m7(quien, name, &ruta, &error),
        };
        if let Some(post) = self.anthill_append(id, "monitor", &texto, TipoPost::Sistema, None) {
            self.anthill_ring(id, &post);
        }
    }

    /// La baja de un miembro, como la hace `kill`: definitiva, sin publicar. `quien` es quien la
    /// ordena, para el aviso de su hilo. `Err` es el texto del error. No toca a los ayudantes del
    /// miembro: eliminar a un worker no los elimina (AH-17).
    fn anthill_kill_member(
        &mut self,
        id: &HormigueroId,
        name: &str,
        quien: &str,
    ) -> Result<(), String> {
        let Some(anthill) = self.anthills.get(id) else {
            return Err(texts::E21.to_owned());
        };
        let Some(member) = anthill.miembros.iter().find(|member| member.nombre == name) else {
            return Err(texts::e11(name));
        };
        self.anthill_worktrees_pending
            .remove(&(id.clone(), name.to_owned()));
        // Su historia bifurcada, si esperaba al worktree, ya no hace falta (AH-18).
        self.anthill_forks_pending
            .remove(&(id.clone(), name.to_owned()));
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
                format!("Eliminado del enjambre por @{quien}"),
            );
        }
        self.save_anthill(id);
        Ok(())
    }

    /// Los hilos de los workers y el del narrador de un hormiguero, para borrarlos con su
    /// coordinador (AH-20).
    pub(crate) fn anthill_worker_threads(&self, id: &ConversacionId) -> Vec<ConversacionId> {
        let Some(anthill) = self.anthills.get(&HormigueroId(id.0.clone())) else {
            return Vec::new();
        };
        anthill
            .miembros
            .iter()
            .filter(|member| matches!(member.papel, PapelMiembro::Worker | PapelMiembro::Narrador))
            .filter_map(|member| member.conversacion.clone())
            .collect()
    }

    /// Elimina a sus workers y a su narrador como `kill` y borra el hormiguero y su tablero.
    pub(crate) fn forget_anthill(&mut self, id: &ConversacionId) {
        let anthill_id = HormigueroId(id.0.clone());
        let Some(anthill) = self.anthills.get(&anthill_id).cloned() else {
            return;
        };
        for member in &anthill.miembros {
            if !matches!(member.papel, PapelMiembro::Worker | PapelMiembro::Narrador) {
                continue;
            }
            let _ = self.anthill_kill_member(&anthill_id, &member.nombre, "coordinator");
        }
        if let Err(error) = self.storage.delete_anthill(&anthill_id) {
            tracing::error!(%error, "no se pudo borrar el hormiguero");
        }
        self.anthills.remove(&anthill_id);
    }

    /// `/anthill <tarea>`: enciende Anthill si hace falta y devuelve la tarea sin el prefijo. Sin
    /// modelos para los workers se rechaza, y se rechaza antes de guardar el mensaje.
    pub(crate) fn slash_anthill(
        &mut self,
        id: &ConversacionId,
        text: &str,
    ) -> Result<String, Box<CommandResult>> {
        let Some(task) = anthill_command(text) else {
            return Ok(text.to_owned());
        };
        if task.is_empty() {
            return Err(Box::new(refused("escribe la tarea después de /anthill")));
        }
        let Some(state) = self.conversations.get(id) else {
            return Ok(task.to_owned());
        };
        let conversacion = &state.info.conversacion;
        let forma = conversacion.forma_trabajo;
        let equipo = conversacion.equipo.clone();
        let espacio = conversacion.espacio.clone();
        let propios = conversacion.anthill.modelos.clone();
        if forma == FormaTrabajo::Anthill {
            return Ok(task.to_owned());
        }
        // Los de esta conversación y, si no tiene, los de su espacio: los que se eligieron la última vez.
        // El narrador va con ellos, que también lo elige el selector (AH-20): no se pierde.
        let (modelos, narrador) = if propios.is_empty() {
            let list = match self.storage.espacios() {
                Ok(list) => list,
                Err(error) => return Err(Box::new(internal(&error.to_string()))),
            };
            list.into_iter()
                .find(|known| known.id == espacio)
                .map(|known| (known.anthill.modelos, known.anthill.narrador))
                .unwrap_or_default()
        } else {
            (propios, conversacion.anthill.narrador.clone())
        };
        if modelos.is_empty() {
            return Err(Box::new(refused(
                "elige antes los modelos de los workers en Anthill",
            )));
        }
        let result = self.set_work_mode(
            id,
            FormaTrabajo::Anthill,
            equipo,
            EquipoAnthill { modelos, narrador },
        );
        if result != CommandResult::Done {
            return Err(Box::new(result));
        }
        Ok(task.to_owned())
    }
}

/// Un `BadRequest` con su texto.
fn refused(message: &str) -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::BadRequest,
        message: message.to_owned(),
    }
}

/// La cola de la nota de `add` (AH-17): qué añadir y quién despierta a quien añade. El coordinador
/// añade workers y despierta @coordinator; un worker, ayudantes, y lo despierta su propio nombre.
fn add_note_tail(quien: &str) -> String {
    if quien == "coordinator" {
        "Añade a los demás workers en este mismo turno y termínalo: un mensaje que nombre a @coordinator te despierta.".to_owned()
    } else {
        format!(
            "Añade a los demás ayudantes en este mismo turno y termínalo: un mensaje que nombre a @{quien} te despierta."
        )
    }
}

/// La tarea de `/anthill <tarea>`, o `None` si el texto no es esa orden. Tras `/anthill` tiene que
/// venir un espacio, un salto de línea o el final: `/anthillx` no cuenta.
fn anthill_command(text: &str) -> Option<&str> {
    let rest = text.trim_start().strip_prefix("/anthill")?;
    if rest.is_empty() {
        return Some("");
    }
    let first = rest.chars().next()?;
    if first != ' ' && first != '\n' && first != '\r' {
        return None;
    }
    Some(rest.trim_start())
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

/// Un mensaje del tablero como lo lee `read_board` (T8). El canal solo va cuando no es `main`
/// (AH-19).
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
    if let Some(canal) = &post.canal {
        message["channel"] = json!(canal);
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
        PapelMiembro::Narrador => "narrador",
    }
}

/// El nombre de un estado, como lo lee el agente en `status`.
fn state_name(estado: EstadoMiembro) -> &'static str {
    match estado {
        EstadoMiembro::Esperando => "waiting",
        EstadoMiembro::Trabajando => "working",
        EstadoMiembro::EnCola => "queued",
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
        READ_LIMIT_DEFAULT, READ_LIMIT_MAX, anthill_command,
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

    #[test]
    fn only_anthill_followed_by_a_separator_is_the_command() {
        assert_eq!(anthill_command("/anthill haz x"), Some("haz x"));
        assert_eq!(anthill_command("  /anthill\nhaz x"), Some("haz x"));
        assert_eq!(anthill_command("/anthill"), Some(""));
        assert_eq!(anthill_command("/anthill  "), Some(""));
        assert_eq!(anthill_command("/anthillx haz x"), None);
        assert_eq!(anthill_command("haz /anthill x"), None);
        assert_eq!(anthill_command("/otro haz x"), None);
    }
}
