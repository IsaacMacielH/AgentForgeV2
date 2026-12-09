//! Almacenamiento en SQLite. API síncrona: la usa solo el actor del motor.

use std::path::Path;

use af_core::ipc::{
    ConversationInfo, MessageHit, OutputLine, OutputStream, PendingApproval, SessionInfo,
    SessionState, TurnState,
};
use af_core::model::{
    AprobacionId, Autor, Concesion, ConcesionId, Conocimiento, ConocimientoId, Conversacion,
    ConversacionId, Espacio, EspacioId, Hormiguero, HormigueroId, Mensaje, MensajeEnCola,
    MensajeId, Parte, PostTablero, ProgramadaId, RaizId, SessionId, Tarea, TareaId,
    TareaProgramada,
};
use rusqlite::{Connection, OptionalExtension, params};
use rusqlite_migration::{M, Migrations};
use thiserror::Error;

const MIGRATIONS: &[M<'_>] = &[
    M::up(
        "CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        scenario TEXT NOT NULL,
        state TEXT NOT NULL,
        pid INTEGER,
        started_at_ms INTEGER NOT NULL,
        ended_at_ms INTEGER
    ) STRICT;
    CREATE TABLE session_events (
        seq INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        stream TEXT NOT NULL,
        text TEXT NOT NULL
    ) STRICT;
    CREATE INDEX session_events_by_session ON session_events(session_id, seq);
    CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    ) STRICT;",
    ),
    M::up(
        "CREATE TABLE espacios (
        id TEXT PRIMARY KEY,
        carpeta TEXT UNIQUE,
        data TEXT NOT NULL
    ) STRICT;
    CREATE TABLE conversaciones (
        id TEXT PRIMARY KEY,
        espacio TEXT NOT NULL REFERENCES espacios(id),
        data TEXT NOT NULL,
        turn TEXT NOT NULL,
        provider_session TEXT,
        updated_at_ms INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX conversaciones_por_fecha ON conversaciones(updated_at_ms DESC);
    CREATE TABLE mensajes (
        n INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        conversacion TEXT NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
        data TEXT NOT NULL
    ) STRICT;
    CREATE INDEX mensajes_por_conversacion ON mensajes(conversacion, n);",
    ),
    M::up(
        "CREATE TABLE concesiones (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
    ) STRICT;
    CREATE TABLE aprobaciones (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        input TEXT NOT NULL
    ) STRICT;",
    ),
    M::up(
        "CREATE TABLE tareas (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
    ) STRICT;",
    ),
    M::up(
        "CREATE TABLE mensajes_en_cola (
        n INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        conversacion TEXT NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
        data TEXT NOT NULL
    ) STRICT;
    CREATE INDEX mensajes_en_cola_por_conversacion ON mensajes_en_cola(conversacion, n);",
    ),
    M::up(
        "CREATE VIRTUAL TABLE mensajes_fts USING fts5(
        texto,
        conversacion UNINDEXED,
        mensaje UNINDEXED,
        autor UNINDEXED,
        tokenize = 'trigram remove_diacritics 1'
    );",
    ),
    M::up(
        "CREATE TABLE conocimiento (
        id TEXT PRIMARY KEY,
        espacio TEXT NOT NULL,
        data TEXT NOT NULL
    ) STRICT;
    CREATE INDEX conocimiento_por_espacio ON conocimiento(espacio);",
    ),
    M::up(
        "CREATE TABLE tareas_programadas (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
    ) STRICT;",
    ),
    M::up(
        "CREATE TABLE recorridos (
        conversacion TEXT NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
        raiz TEXT NOT NULL,
        huella TEXT NOT NULL,
        longitud INTEGER NOT NULL,
        agente TEXT NOT NULL,
        modelo TEXT,
        recorrido TEXT NOT NULL,
        generado_ms INTEGER NOT NULL,
        PRIMARY KEY (conversacion, raiz)
    ) STRICT;",
    ),
    M::up(
        "CREATE TABLE anthills (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
    ) STRICT;
    CREATE TABLE anthill_posts (
        anthill TEXT NOT NULL,
        seq INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (anthill, seq)
    ) STRICT;",
    ),
];

/// El ajuste con el `n` del último mensaje que indexó el relleno inicial.
const FTS_HASTA_N: &str = "fts_hasta_n";

/// Lo que se guarda en la columna `autor` del índice para un mensaje del usuario.
const AUTOR_USUARIO: &str = "usuario";

/// Lo que se guarda en la columna `autor` del índice para una respuesta de un agente.
const AUTOR_AGENTE: &str = "agente";

/// Marca donde empieza una coincidencia en el texto que devuelve `highlight` (uso privado de Unicode).
const MARCA_INICIO: char = '\u{E000}';

/// Marca donde acaba una coincidencia en el texto que devuelve `highlight`.
const MARCA_FIN: char = '\u{E001}';

/// Caracteres de contexto antes de la coincidencia en un fragmento.
const FRAGMENTO_ANTES: usize = 30;

/// Caracteres que mide un fragmento como mucho, salvo que la coincidencia sola mida más.
const FRAGMENTO_MAX: usize = 120;

/// El fragmento de un resultado: el texto marcado por `highlight`, en una línea, recortado alrededor
/// de la primera coincidencia sin partir palabras si se puede y con «…» donde se corta. La
/// coincidencia sale siempre entera.
fn fragment_around(marked: &str) -> String {
    // Sin las marcas y con los espacios seguidos (saltos de línea incluidos) en uno solo.
    let mut chars: Vec<char> = Vec::with_capacity(marked.len());
    let mut start = None;
    let mut end = None;
    for c in marked.chars() {
        match c {
            MARCA_INICIO => {
                if start.is_none() {
                    start = Some(chars.len());
                }
            }
            MARCA_FIN => {
                if start.is_some() && end.is_none() {
                    end = Some(chars.len());
                }
            }
            c if c.is_whitespace() => {
                if chars.last().is_some_and(|last| *last != ' ') {
                    chars.push(' ');
                }
            }
            c => chars.push(c),
        }
    }
    if chars.last() == Some(&' ') {
        chars.pop();
    }
    let len = chars.len();
    let start = start.unwrap_or(0).min(len);
    let end = end.unwrap_or(start).clamp(start, len);

    let mut from = start.saturating_sub(FRAGMENTO_ANTES);
    let mut to = (from + FRAGMENTO_MAX).max(end).min(len);
    // Cerca del final, el contexto que sobra pasa a antes de la coincidencia.
    if to == len {
        from = from.min(len.saturating_sub(FRAGMENTO_MAX)).min(start);
    }
    // Sin partir palabras: se corta en el espacio más cercano que no toque la coincidencia.
    if from > 0
        && let Some(space) = chars[from..start].iter().position(|c| *c == ' ')
    {
        from += space + 1;
    }
    if to < len
        && let Some(space) = chars[end..to].iter().rposition(|c| *c == ' ')
    {
        to = end + space;
    }
    let mut fragment = String::new();
    if from > 0 {
        fragment.push('…');
    }
    fragment.extend(&chars[from..to]);
    if to < len {
        fragment.push('…');
    }
    fragment
}

/// El texto de un mensaje que se indexa: sus partes de texto, unidas con un salto de línea. Ni el
/// razonamiento, ni las herramientas, ni los avisos.
#[must_use]
pub fn indexable_text(message: &Mensaje) -> String {
    message
        .partes
        .iter()
        .filter_map(|parte| match parte {
            Parte::Text { texto } => Some(texto.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Un fallo del almacenamiento.
#[derive(Debug, Error)]
pub enum StorageError {
    /// SQLite falló.
    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),
    /// Una migración falló.
    #[error(transparent)]
    Migration(#[from] rusqlite_migration::Error),
    /// Un valor guardado no se pudo leer.
    #[error("valor guardado no válido: {0}")]
    Corrupt(#[from] serde_json::Error),
}

/// El resultado de una operación del almacenamiento.
pub type Result<T> = std::result::Result<T, StorageError>;

/// Un recorrido guardado, tal cual se generó.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecorridoGuardado {
    /// La huella del diff con el que se generó.
    pub huella: String,
    /// Su longitud en caracteres.
    pub longitud: u32,
    /// La CLI auxiliar.
    pub agente: String,
    /// Su modelo, si lo tenía.
    pub modelo: Option<String>,
    /// El recorrido, en JSON.
    pub recorrido: String,
    /// Cuándo se generó.
    pub generado_ms: u64,
}

/// La base de datos.
#[derive(Debug)]
pub struct Storage {
    connection: Connection,
}

impl Storage {
    /// Abre la base de datos y aplica las migraciones pendientes.
    ///
    /// # Errors
    ///
    /// Si no se puede abrir o migrar.
    pub fn open(path: &Path) -> Result<Self> {
        let mut connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        Migrations::from_slice(MIGRATIONS).to_latest(&mut connection)?;
        Ok(Self { connection })
    }

    /// Guarda una sesión, nueva o ya existente.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_session(&self, info: &SessionInfo) -> Result<()> {
        self.connection.execute(
            "INSERT INTO sessions (id, scenario, state, pid, started_at_ms, ended_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (id) DO UPDATE SET
                state = excluded.state, pid = excluded.pid, ended_at_ms = excluded.ended_at_ms",
            params![
                info.id.0,
                info.scenario,
                serde_json::to_string(&info.state)?,
                info.pid,
                to_i64(info.started_at_ms),
                info.ended_at_ms.map(to_i64),
            ],
        )?;
        Ok(())
    }

    /// Las sesiones, de la más reciente a la más antigua.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un estado guardado no es válido.
    pub fn sessions(&self) -> Result<Vec<SessionInfo>> {
        let mut statement = self.connection.prepare(
            "SELECT id, scenario, state, pid, started_at_ms, ended_at_ms
             FROM sessions ORDER BY started_at_ms DESC, id DESC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<u32>>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, Option<i64>>(5)?,
            ))
        })?;
        let mut sessions = Vec::new();
        for row in rows {
            let (id, scenario, state, pid, started, ended) = row?;
            sessions.push(SessionInfo {
                id: SessionId(id),
                scenario,
                state: serde_json::from_str(&state)?,
                pid,
                started_at_ms: to_u64(started),
                ended_at_ms: ended.map(to_u64),
            });
        }
        Ok(sessions)
    }

    /// Añade líneas en una sola transacción: o todas o ninguna.
    ///
    /// # Errors
    ///
    /// Si SQLite falla; por ejemplo, si una sesión no existe.
    pub fn append_lines(&mut self, lines: &[(SessionId, OutputLine)]) -> Result<()> {
        let transaction = self.connection.transaction()?;
        {
            let mut statement = transaction.prepare(
                "INSERT INTO session_events (seq, session_id, stream, text) VALUES (?1, ?2, ?3, ?4)",
            )?;
            for (session, line) in lines {
                statement.execute(params![
                    to_i64(line.seq),
                    session.0,
                    stream_name(line.stream),
                    line.text,
                ])?;
            }
        }
        transaction.commit()?;
        Ok(())
    }

    /// Las últimas `limit` líneas de una sesión, de la más antigua a la más reciente.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn last_lines(&self, session: &SessionId, limit: usize) -> Result<Vec<OutputLine>> {
        let mut statement = self.connection.prepare(
            "SELECT seq, stream, text FROM session_events
             WHERE session_id = ?1 ORDER BY seq DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![session.0, limit as i64], |row| {
            Ok(OutputLine {
                seq: to_u64(row.get(0)?),
                stream: if row.get::<_, String>(1)? == "stderr" {
                    OutputStream::Stderr
                } else {
                    OutputStream::Stdout
                },
                text: row.get(2)?,
            })
        })?;
        let mut lines = rows.collect::<rusqlite::Result<Vec<_>>>()?;
        lines.reverse();
        Ok(lines)
    }

    /// El mayor `seq` guardado, o 0.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn last_seq(&self) -> Result<u64> {
        let seq: Option<i64> =
            self.connection
                .query_row("SELECT MAX(seq) FROM session_events", [], |row| row.get(0))?;
        Ok(seq.map_or(0, to_u64))
    }

    /// Marca como `Interrupted` las sesiones que constan activas. Devuelve cuántas eran.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn mark_running_as_interrupted(&self, now_ms: u64) -> Result<usize> {
        let changed = self.connection.execute(
            "UPDATE sessions SET state = ?1, pid = NULL, ended_at_ms = ?2 WHERE state = ?3",
            params![
                serde_json::to_string(&SessionState::Interrupted)?,
                to_i64(now_ms),
                serde_json::to_string(&SessionState::Running)?,
            ],
        )?;
        Ok(changed)
    }

    /// Guarda un espacio.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_espacio(&self, espacio: &Espacio) -> Result<()> {
        self.connection.execute(
            "INSERT INTO espacios (id, carpeta, data) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![
                espacio.id.0,
                espacio.carpeta_identidad,
                serde_json::to_string(espacio)?,
            ],
        )?;
        Ok(())
    }

    /// El espacio cuya carpeta de identidad es `carpeta`.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o el dato guardado no es válido.
    pub fn espacio_for_folder(&self, carpeta: &str) -> Result<Option<Espacio>> {
        let data: Option<String> = self
            .connection
            .query_row(
                "SELECT data FROM espacios WHERE carpeta = ?1",
                [carpeta],
                |row| row.get(0),
            )
            .optional()?;
        Ok(data.map(|data| serde_json::from_str(&data)).transpose()?)
    }

    /// Los espacios, por nombre.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn espacios(&self) -> Result<Vec<Espacio>> {
        let mut statement = self.connection.prepare("SELECT data FROM espacios")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut espacios = Vec::new();
        for row in rows {
            espacios.push(serde_json::from_str::<Espacio>(&row?)?);
        }
        espacios.sort_by(|a, b| a.nombre.cmp(&b.nombre));
        Ok(espacios)
    }

    /// Guarda una conversación con el id de sesión de su proveedor.
    ///
    /// # Errors
    ///
    /// Si SQLite falla; por ejemplo, si el espacio no existe.
    pub fn save_conversation(
        &self,
        info: &ConversationInfo,
        provider_session: Option<&str>,
    ) -> Result<()> {
        self.connection.execute(
            "INSERT INTO conversaciones (id, espacio, data, turn, provider_session, updated_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (id) DO UPDATE SET
                data = excluded.data, turn = excluded.turn,
                provider_session = excluded.provider_session,
                updated_at_ms = excluded.updated_at_ms",
            params![
                info.conversacion.id.0,
                info.conversacion.espacio.0,
                serde_json::to_string(&info.conversacion)?,
                serde_json::to_string(&info.turn)?,
                provider_session,
                to_i64(info.updated_at_ms),
            ],
        )?;
        Ok(())
    }

    /// Las conversaciones, de la más reciente a la más antigua, con el id de sesión del proveedor.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn conversations(&self) -> Result<Vec<(ConversationInfo, Option<String>)>> {
        let mut statement = self.connection.prepare(
            "SELECT data, turn, provider_session, updated_at_ms FROM conversaciones
             ORDER BY updated_at_ms DESC, id DESC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })?;
        let mut conversations = Vec::new();
        for row in rows {
            let (data, turn, session, updated) = row?;
            conversations.push((
                ConversationInfo {
                    conversacion: serde_json::from_str::<Conversacion>(&data)?,
                    turn: serde_json::from_str(&turn)?,
                    updated_at_ms: to_u64(updated),
                    en_cola: Vec::new(),
                    comandos_proyecto: Vec::new(),
                },
                session,
            ));
        }
        Ok(conversations)
    }

    /// Elimina una conversación; sus mensajes se van con ella.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn delete_conversation(&self, id: &ConversacionId) -> Result<bool> {
        let removed = self
            .connection
            .execute("DELETE FROM conversaciones WHERE id = ?1", [&id.0])?;
        Ok(removed > 0)
    }

    /// Guarda un mensaje de la cola de una conversación, nuevo o ya existente, sin cambiar su
    /// posición.
    ///
    /// # Errors
    ///
    /// Si SQLite falla; por ejemplo, si la conversación no existe.
    pub fn save_queued(&self, conversation: &ConversacionId, item: &MensajeEnCola) -> Result<()> {
        self.connection.execute(
            "INSERT INTO mensajes_en_cola (id, conversacion, data) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![item.id, conversation.0, serde_json::to_string(item)?,],
        )?;
        Ok(())
    }

    /// Quita un mensaje de la cola. Devuelve si estaba.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn remove_queued(&self, id: &str) -> Result<bool> {
        let removed = self
            .connection
            .execute("DELETE FROM mensajes_en_cola WHERE id = ?1", [id])?;
        Ok(removed > 0)
    }

    /// Los mensajes en cola de todas las conversaciones, en orden de llegada.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn queued(&self) -> Result<Vec<(ConversacionId, MensajeEnCola)>> {
        let mut statement = self
            .connection
            .prepare("SELECT conversacion, data FROM mensajes_en_cola ORDER BY n")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut queued = Vec::new();
        for row in rows {
            let (conversation, data) = row?;
            queued.push((
                ConversacionId(conversation),
                serde_json::from_str::<MensajeEnCola>(&data)?,
            ));
        }
        Ok(queued)
    }

    /// Guarda un mensaje, nuevo o ya existente, sin cambiar su posición.
    ///
    /// # Errors
    ///
    /// Si SQLite falla; por ejemplo, si la conversación no existe.
    pub fn save_message(&self, conversation: &ConversacionId, message: &Mensaje) -> Result<()> {
        self.connection.execute(
            "INSERT INTO mensajes (id, conversacion, data) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![
                message.id.0,
                conversation.0,
                serde_json::to_string(message)?
            ],
        )?;
        Ok(())
    }

    /// Una página de mensajes, del más antiguo al más reciente: los últimos antes de `before`, hasta
    /// `limit` mensajes o `max_bytes` de JSON. Siempre incluye al menos uno, si lo hay. Devuelve
    /// también si quedan anteriores.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn messages_page(
        &self,
        conversation: &ConversacionId,
        before: Option<&MensajeId>,
        limit: usize,
        max_bytes: usize,
    ) -> Result<(Vec<Mensaje>, bool)> {
        let before_n: i64 = match before {
            None => i64::MAX,
            Some(id) => self
                .connection
                .query_row("SELECT n FROM mensajes WHERE id = ?1", [&id.0], |row| {
                    row.get(0)
                })
                .optional()?
                .unwrap_or(i64::MAX),
        };
        let mut statement = self.connection.prepare(
            "SELECT data FROM mensajes WHERE conversacion = ?1 AND n < ?2 ORDER BY n DESC",
        )?;
        let mut rows = statement.query(params![conversation.0, before_n])?;
        let mut page = Vec::new();
        let mut bytes = 0;
        let mut has_more = false;
        while let Some(row) = rows.next()? {
            let data: String = row.get(0)?;
            bytes += data.len();
            if page.len() >= limit || (!page.is_empty() && bytes > max_bytes) {
                has_more = true;
                break;
            }
            page.push(serde_json::from_str::<Mensaje>(&data)?);
        }
        page.reverse();
        Ok((page, has_more))
    }

    /// Todos los mensajes de una conversación, del más antiguo al más reciente, hasta ese mensaje
    /// incluido. Devuelve una lista vacía si el mensaje no pertenece a esa conversación.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn messages_until(
        &self,
        conversation: &ConversacionId,
        message: &MensajeId,
    ) -> Result<Vec<Mensaje>> {
        let until_n: Option<i64> = self
            .connection
            .query_row(
                "SELECT n FROM mensajes WHERE id = ?1 AND conversacion = ?2",
                params![message.0, conversation.0],
                |row| row.get(0),
            )
            .optional()?;
        let Some(until_n) = until_n else {
            return Ok(Vec::new());
        };
        let mut statement = self.connection.prepare(
            "SELECT data FROM mensajes WHERE conversacion = ?1 AND n <= ?2 ORDER BY n ASC",
        )?;
        let rows = statement.query_map(params![conversation.0, until_n], |row| {
            row.get::<_, String>(0)
        })?;
        let mut messages = Vec::new();
        for data in rows {
            messages.push(serde_json::from_str::<Mensaje>(&data?)?);
        }
        Ok(messages)
    }

    /// El texto (su primera parte de texto) del mensaje más antiguo del usuario en una conversación.
    /// `None` si el usuario no escribió nada o ese mensaje no lleva texto.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn first_user_text(&self, conversation: &ConversacionId) -> Result<Option<String>> {
        let mut statement = self
            .connection
            .prepare("SELECT data FROM mensajes WHERE conversacion = ?1 ORDER BY n ASC")?;
        let mut rows = statement.query([&conversation.0])?;
        while let Some(row) = rows.next()? {
            let data: String = row.get(0)?;
            let message = serde_json::from_str::<Mensaje>(&data)?;
            if message.autor != Autor::Usuario {
                continue;
            }
            return Ok(message.partes.into_iter().find_map(|parte| match parte {
                Parte::Text { texto } => Some(texto),
                _ => None,
            }));
        }
        Ok(None)
    }

    /// Marca como `Interrupted` las conversaciones con un turno en curso o en cola, y las devuelve.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn interrupt_running_turns(&self, now_ms: u64) -> Result<Vec<ConversacionId>> {
        let running = serde_json::to_string(&TurnState::Running)?;
        // Un turno en cola lleva su motivo: se reconoce por el principio de su JSON.
        let queued = r#"{"state":"queued"%"#;
        let mut statement = self
            .connection
            .prepare("SELECT id FROM conversaciones WHERE turn = ?1 OR turn LIKE ?2")?;
        let ids = statement
            .query_map([&running, queued], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        self.connection.execute(
            "UPDATE conversaciones SET turn = ?1, updated_at_ms = ?2 WHERE turn = ?3 OR turn LIKE ?4",
            params![
                serde_json::to_string(&TurnState::Interrupted)?,
                to_i64(now_ms),
                running,
                queued,
            ],
        )?;
        Ok(ids.into_iter().map(ConversacionId).collect())
    }

    /// Elimina una tarea.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn remove_task(&self, id: &TareaId) -> Result<()> {
        self.connection
            .execute("DELETE FROM tareas WHERE id = ?1", [&id.0])?;
        Ok(())
    }

    /// Guarda una concesión.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_grant(&self, grant: &Concesion) -> Result<()> {
        self.connection.execute(
            "INSERT INTO concesiones (id, data) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![grant.id.0, serde_json::to_string(grant)?],
        )?;
        Ok(())
    }

    /// Quita una concesión. Devuelve si existía.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn remove_grant(&self, id: &ConcesionId) -> Result<bool> {
        Ok(self
            .connection
            .execute("DELETE FROM concesiones WHERE id = ?1", [&id.0])?
            > 0)
    }

    /// Las concesiones guardadas.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn grants(&self) -> Result<Vec<Concesion>> {
        let mut statement = self
            .connection
            .prepare("SELECT data FROM concesiones ORDER BY id")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut grants = Vec::new();
        for row in rows {
            grants.push(serde_json::from_str(&row?)?);
        }
        Ok(grants)
    }

    /// Guarda una tarea delegada.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_task(&self, task: &Tarea) -> Result<()> {
        self.connection.execute(
            "INSERT INTO tareas (id, data) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![task.id.0, serde_json::to_string(task)?],
        )?;
        Ok(())
    }

    /// Las tareas guardadas.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn tasks(&self) -> Result<Vec<Tarea>> {
        let mut statement = self
            .connection
            .prepare("SELECT data FROM tareas ORDER BY id")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut tasks = Vec::new();
        for row in rows {
            tasks.push(serde_json::from_str(&row?)?);
        }
        Ok(tasks)
    }

    /// Guarda una nota, un todo o un plan, nuevo o ya existente.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_knowledge(&self, entrada: &Conocimiento) -> Result<()> {
        self.connection.execute(
            "INSERT INTO conocimiento (id, espacio, data) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET espacio = excluded.espacio, data = excluded.data",
            params![
                entrada.id.0,
                entrada.espacio.0,
                serde_json::to_string(entrada)?
            ],
        )?;
        Ok(())
    }

    /// Las notas, todos y planes de un proyecto, sin un orden que importe.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn knowledge(&self, espacio: &EspacioId) -> Result<Vec<Conocimiento>> {
        let mut statement = self
            .connection
            .prepare("SELECT data FROM conocimiento WHERE espacio = ?1 ORDER BY id")?;
        let rows = statement.query_map([&espacio.0], |row| row.get::<_, String>(0))?;
        let mut entradas = Vec::new();
        for row in rows {
            entradas.push(serde_json::from_str(&row?)?);
        }
        Ok(entradas)
    }

    /// Una nota, un todo o un plan, si existe.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o el dato guardado no es válido.
    pub fn knowledge_by_id(&self, id: &ConocimientoId) -> Result<Option<Conocimiento>> {
        let data: Option<String> = self
            .connection
            .query_row(
                "SELECT data FROM conocimiento WHERE id = ?1",
                [&id.0],
                |row| row.get(0),
            )
            .optional()?;
        Ok(data.map(|data| serde_json::from_str(&data)).transpose()?)
    }

    /// Borra una nota, un todo o un plan. Devuelve si existía.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn remove_knowledge(&self, id: &ConocimientoId) -> Result<bool> {
        Ok(self
            .connection
            .execute("DELETE FROM conocimiento WHERE id = ?1", [&id.0])?
            > 0)
    }

    /// Guarda una tarea programada.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_scheduled(&self, tarea: &TareaProgramada) -> Result<()> {
        self.connection.execute(
            "INSERT INTO tareas_programadas (id, data) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![tarea.id.0, serde_json::to_string(tarea)?],
        )?;
        Ok(())
    }

    /// Las tareas programadas guardadas.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn scheduled(&self) -> Result<Vec<TareaProgramada>> {
        let mut statement = self
            .connection
            .prepare("SELECT data FROM tareas_programadas ORDER BY id")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut tareas = Vec::new();
        for row in rows {
            tareas.push(serde_json::from_str(&row?)?);
        }
        Ok(tareas)
    }

    /// Borra una tarea programada. Devuelve si existía.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn remove_scheduled(&self, id: &ProgramadaId) -> Result<bool> {
        Ok(self
            .connection
            .execute("DELETE FROM tareas_programadas WHERE id = ?1", [&id.0])?
            > 0)
    }

    /// Guarda una petición sin responder, con la entrada original de la herramienta.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_approval(&self, approval: &PendingApproval, input: &str) -> Result<()> {
        self.connection.execute(
            "INSERT INTO aprobaciones (id, data, input) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![approval.id.0, serde_json::to_string(approval)?, input],
        )?;
        Ok(())
    }

    /// Quita una petición ya respondida.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn remove_approval(&self, id: &AprobacionId) -> Result<()> {
        self.connection
            .execute("DELETE FROM aprobaciones WHERE id = ?1", [&id.0])?;
        Ok(())
    }

    /// Las peticiones sin responder, con su entrada original.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn approvals(&self) -> Result<Vec<(PendingApproval, String)>> {
        let mut statement = self
            .connection
            .prepare("SELECT data, input FROM aprobaciones ORDER BY id")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut approvals = Vec::new();
        for row in rows {
            let (data, input) = row?;
            approvals.push((serde_json::from_str(&data)?, input));
        }
        Ok(approvals)
    }

    /// Lee un ajuste.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .connection
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()?)
    }

    /// Guarda un ajuste, o lo borra si no hay valor.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn set_setting(&self, key: &str, value: Option<&str>) -> Result<()> {
        match value {
            Some(value) => self.connection.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                [key, value],
            )?,
            None => self
                .connection
                .execute("DELETE FROM settings WHERE key = ?1", [key])?,
        };
        Ok(())
    }

    /// Sustituye lo indexado de un mensaje por `texto`. Con texto vacío, solo borra.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn index_message(
        &self,
        conversation: &ConversacionId,
        message: &MensajeId,
        del_usuario: bool,
        texto: &str,
    ) -> Result<()> {
        index_into(&self.connection, conversation, message, del_usuario, texto)
    }

    /// Quita del índice todo lo de una conversación.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn unindex_conversation(&self, conversation: &ConversacionId) -> Result<()> {
        self.connection.execute(
            "DELETE FROM mensajes_fts WHERE conversacion = ?1",
            [&conversation.0],
        )?;
        Ok(())
    }

    /// Busca `query` como frase. Menos de 3 caracteres: lista vacía.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn search_messages(&self, query: &str, limit: usize) -> Result<Vec<MessageHit>> {
        if query.chars().count() < 3 {
            return Ok(Vec::new());
        }
        // Entre comillas, y duplicando las suyas, se busca como frase literal y no como sintaxis.
        let phrase = format!("\"{}\"", query.replace('"', "\"\""));
        let limit = i64::try_from(limit).unwrap_or(i64::MAX);
        // `snippet` cuenta trigramas: con su tope de tokens cortaba la coincidencia. Se pide el texto
        // entero con la coincidencia marcada y se recorta aquí, por caracteres.
        let mut statement = self.connection.prepare(
            "SELECT conversacion, mensaje, autor, highlight(mensajes_fts, 0, ?3, ?4)
             FROM mensajes_fts WHERE mensajes_fts MATCH ?1 ORDER BY rank LIMIT ?2",
        )?;
        let marks = (MARCA_INICIO.to_string(), MARCA_FIN.to_string());
        let rows = statement.query_map(params![phrase, limit, marks.0, marks.1], |row| {
            Ok(MessageHit {
                conversation: ConversacionId(row.get(0)?),
                message: MensajeId(row.get(1)?),
                del_usuario: row.get::<_, String>(2)? == AUTOR_USUARIO,
                fragmento: fragment_around(&row.get::<_, String>(3)?),
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Indexa hasta `max` mensajes aún sin indexar, por orden de antigüedad. Devuelve `true` si ya
    /// no queda ninguno. Los hilos de worker no se indexan.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn backfill_index(&self, max: usize) -> Result<bool> {
        let desde: i64 = self
            .setting(FTS_HASTA_N)?
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        let transaction = self.connection.unchecked_transaction()?;
        let mut hasta = desde;
        let mut leidos = 0;
        {
            let mut statement = transaction.prepare(
                "SELECT m.n, m.conversacion, m.data FROM mensajes m
                 JOIN conversaciones c ON c.id = m.conversacion
                 WHERE m.n > ?1 AND json_extract(c.data, '$.tarea') IS NULL
                 ORDER BY m.n LIMIT ?2",
            )?;
            let max_i64 = i64::try_from(max).unwrap_or(i64::MAX);
            let mut rows = statement.query(params![desde, max_i64])?;
            while let Some(row) = rows.next()? {
                let n: i64 = row.get(0)?;
                let conversation = ConversacionId(row.get(1)?);
                let data: String = row.get(2)?;
                let message = serde_json::from_str::<Mensaje>(&data)?;
                index_into(
                    &transaction,
                    &conversation,
                    &message.id,
                    message.autor == Autor::Usuario,
                    &indexable_text(&message),
                )?;
                hasta = n;
                leidos += 1;
            }
        }
        if hasta != desde {
            transaction.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![FTS_HASTA_N, hasta.to_string()],
            )?;
        }
        transaction.commit()?;
        Ok(leidos < max)
    }

    /// Guarda el recorrido de esa conversación y raíz, y borra los más viejos hasta dejar 50.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_walkthrough(
        &mut self,
        conversacion: &ConversacionId,
        raiz: &RaizId,
        guardado: &RecorridoGuardado,
    ) -> Result<()> {
        self.connection.execute(
            "INSERT INTO recorridos (conversacion, raiz, huella, longitud, agente, modelo, recorrido, generado_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(conversacion, raiz) DO UPDATE SET
                 huella = excluded.huella,
                 longitud = excluded.longitud,
                 agente = excluded.agente,
                 modelo = excluded.modelo,
                 recorrido = excluded.recorrido,
                 generado_ms = excluded.generado_ms",
            params![
                conversacion.0,
                raiz.0,
                guardado.huella,
                guardado.longitud,
                guardado.agente,
                guardado.modelo,
                guardado.recorrido,
                to_i64(guardado.generado_ms),
            ],
        )?;
        self.prune_walkthroughs(50)?;
        Ok(())
    }

    /// El recorrido guardado de esa conversación y raíz.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn walkthrough(
        &self,
        conversacion: &ConversacionId,
        raiz: &RaizId,
    ) -> Result<Option<RecorridoGuardado>> {
        let mut statement = self.connection.prepare(
            "SELECT huella, longitud, agente, modelo, recorrido, generado_ms
             FROM recorridos
             WHERE conversacion = ?1 AND raiz = ?2",
        )?;
        let row = statement
            .query_row(params![conversacion.0, raiz.0], |row| {
                let generado_ms: i64 = row.get(5)?;
                Ok(RecorridoGuardado {
                    huella: row.get(0)?,
                    longitud: row.get(1)?,
                    agente: row.get(2)?,
                    modelo: row.get(3)?,
                    recorrido: row.get(4)?,
                    generado_ms: to_u64(generado_ms),
                })
            })
            .optional()?;
        Ok(row)
    }

    /// Deja como mucho `keep` recorridos, los más recientes.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn prune_walkthroughs(&mut self, keep: usize) -> Result<usize> {
        let deleted = self.connection.execute(
            "DELETE FROM recorridos WHERE rowid NOT IN (SELECT rowid FROM recorridos ORDER BY generado_ms DESC LIMIT ?1)",
            params![keep as i64],
        )?;
        Ok(deleted)
    }

    /// Guarda un hormiguero, nuevo o ya existente.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn save_anthill(&self, anthill: &Hormiguero) -> Result<()> {
        self.connection.execute(
            "INSERT INTO anthills (id, data) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET data = excluded.data",
            params![anthill.id.0, serde_json::to_string(anthill)?],
        )?;
        Ok(())
    }

    /// Los hormigueros guardados, por identificador. Una fila cuyo JSON no se entienda se salta.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn anthills(&self) -> Result<Vec<Hormiguero>> {
        let mut statement = self
            .connection
            .prepare("SELECT id, data FROM anthills ORDER BY id")?;
        let mut rows = statement.query([])?;
        let mut anthills = Vec::new();
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let data: String = row.get(1)?;
            match serde_json::from_str::<Hormiguero>(&data) {
                Ok(anthill) => anthills.push(anthill),
                Err(error) => {
                    tracing::warn!(hormiguero = %id, %error, "hormiguero guardado no válido: se salta");
                }
            }
        }
        Ok(anthills)
    }

    /// Borra un hormiguero y sus mensajes, en una transacción.
    ///
    /// # Errors
    ///
    /// Si SQLite falla.
    pub fn delete_anthill(&self, id: &HormigueroId) -> Result<()> {
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute("DELETE FROM anthill_posts WHERE anthill = ?1", [&id.0])?;
        transaction.execute("DELETE FROM anthills WHERE id = ?1", [&id.0])?;
        transaction.commit()?;
        Ok(())
    }

    /// Añade un mensaje al tablero. Si su `seq` ya existe, no lo sustituye: devuelve error.
    ///
    /// # Errors
    ///
    /// Si SQLite falla; por ejemplo, si ese `seq` ya está en el tablero.
    pub fn append_post(&self, id: &HormigueroId, post: &PostTablero) -> Result<()> {
        self.connection.execute(
            "INSERT INTO anthill_posts (anthill, seq, data) VALUES (?1, ?2, ?3)",
            params![id.0, seq_to_i64(post.seq)?, serde_json::to_string(post)?],
        )?;
        Ok(())
    }

    /// Los mensajes del tablero con `seq` mayor que `since`, del más antiguo al más reciente, hasta
    /// `limit`.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn posts_since(
        &self,
        id: &HormigueroId,
        since: u64,
        limit: u32,
    ) -> Result<Vec<PostTablero>> {
        let mut statement = self.connection.prepare(
            "SELECT data FROM anthill_posts WHERE anthill = ?1 AND seq > ?2
             ORDER BY seq LIMIT ?3",
        )?;
        let rows = statement.query_map(params![id.0, seq_to_i64(since)?, limit], |row| {
            row.get::<_, String>(0)
        })?;
        let mut posts = Vec::new();
        for data in rows {
            posts.push(serde_json::from_str::<PostTablero>(&data?)?);
        }
        Ok(posts)
    }

    /// Los `limit` mensajes más recientes del tablero, del más antiguo al más reciente.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn latest_posts(&self, id: &HormigueroId, limit: u32) -> Result<Vec<PostTablero>> {
        let mut statement = self.connection.prepare(
            "SELECT data FROM anthill_posts WHERE anthill = ?1 ORDER BY seq DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![id.0, limit], |row| row.get::<_, String>(0))?;
        let mut datas = Vec::new();
        for data in rows {
            datas.push(data?);
        }
        datas.reverse();
        let mut posts = Vec::new();
        for data in datas {
            posts.push(serde_json::from_str::<PostTablero>(&data)?);
        }
        Ok(posts)
    }

    /// Los mensajes del tablero con esos `seq`, en orden ascendente. Los que no existen se omiten.
    /// Sin `seqs`, no consulta y devuelve una lista vacía.
    ///
    /// # Errors
    ///
    /// Si SQLite falla o un dato guardado no es válido.
    pub fn posts_by_seq(&self, id: &HormigueroId, seqs: &[u64]) -> Result<Vec<PostTablero>> {
        if seqs.is_empty() {
            return Ok(Vec::new());
        }
        let mut statement = self
            .connection
            .prepare("SELECT data FROM anthill_posts WHERE anthill = ?1 AND seq = ?2")?;
        let mut posts = Vec::new();
        for seq in seqs {
            let data: Option<String> = statement
                .query_row(params![id.0, seq_to_i64(*seq)?], |row| row.get(0))
                .optional()?;
            if let Some(data) = data {
                posts.push(serde_json::from_str::<PostTablero>(&data)?);
            }
        }
        posts.sort_by_key(|post| post.seq);
        Ok(posts)
    }
}

/// Sustituye lo indexado de un mensaje, dentro de la conexión o la transacción que se pase.
fn index_into(
    connection: &Connection,
    conversation: &ConversacionId,
    message: &MensajeId,
    del_usuario: bool,
    texto: &str,
) -> Result<()> {
    connection.execute("DELETE FROM mensajes_fts WHERE mensaje = ?1", [&message.0])?;
    if !texto.is_empty() {
        let autor = if del_usuario {
            AUTOR_USUARIO
        } else {
            AUTOR_AGENTE
        };
        connection.execute(
            "INSERT INTO mensajes_fts (texto, conversacion, mensaje, autor) VALUES (?1, ?2, ?3, ?4)",
            params![texto, conversation.0, message.0, autor],
        )?;
    }
    Ok(())
}

const fn stream_name(stream: OutputStream) -> &'static str {
    match stream {
        OutputStream::Stdout => "stdout",
        OutputStream::Stderr => "stderr",
    }
}

// SQLite solo tiene enteros con signo. Los `seq` y las marcas de tiempo caben de sobra.
const fn to_i64(value: u64) -> i64 {
    value as i64
}

const fn to_u64(value: i64) -> u64 {
    value as u64
}

/// Un `seq` como entero de SQLite, que solo tiene enteros con signo. Uno que no quepa es un fallo.
fn seq_to_i64(seq: u64) -> Result<i64> {
    i64::try_from(seq).map_err(|error| {
        StorageError::Sqlite(rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
    })
}

#[cfg(test)]
mod tests {
    use af_core::model::{
        Acceso, EspacioId, EstadoConfig, FormaTrabajo, ModoPermisos, OrigenRaiz, Raiz, RaizId,
    };

    use super::*;

    fn espacio() -> Espacio {
        Espacio {
            id: EspacioId("e1".into()),
            nombre: "Apps".into(),
            carpeta_identidad: Some("D:\\Apps".into()),
            diseno_paneles: None,
            equipo: None,
            acciones: Vec::new(),
            chats: false,
            worktree_de: None,
            rama: None,
            retirado: false,
            preparacion: Vec::new(),
            carpetas: Vec::new(),
            anthill: af_core::model::EquipoAnthill::default(),
        }
    }

    fn conversation(id: &str, turn: TurnState, updated: u64) -> ConversationInfo {
        ConversationInfo {
            conversacion: Conversacion {
                id: ConversacionId(id.into()),
                espacio: EspacioId("e1".into()),
                titulo: "Título".into(),
                titulo_manual: false,
                raices: vec![Raiz {
                    id: RaizId("r".into()),
                    ruta: "D:\\Apps".into(),
                    es_git: false,
                    acceso: Acceso::LecturaEscritura,
                    origen: OrigenRaiz::Dialogo,
                    estado_config: EstadoConfig::SinConfiguracion,
                    elementos_config: vec![],
                }],
                forma_trabajo: FormaTrabajo::Directo,
                modo_permisos: ModoPermisos::Preguntar,
                preajuste_permisos: None,
                agente_sesion: None,
                agente: "claude".into(),
                modelo: None,
                esfuerzo: None,
                sin_ver: false,
                fijada: false,
                archivada: false,
                tarea: None,
                equipo: af_core::model::Equipo::default(),
                trabajadores: Vec::new(),
                uso: af_core::model::UsoConversacion::default(),
                objetivo: None,
                grupo: None,
                resumen: None,
                sugerencia: None,
                en_curso: false,
                carpeta: None,
                revision: None,
                revisa_a: None,
                bifurcada_de: None,
                anthill: af_core::model::EquipoAnthill::default(),
                hormiga: None,
            },
            turn,
            updated_at_ms: updated,
            en_cola: Vec::new(),
            comandos_proyecto: Vec::new(),
        }
    }

    fn message(id: &str, text: &str) -> Mensaje {
        Mensaje {
            id: MensajeId(id.into()),
            parent_id: None,
            autor: Autor::Usuario,
            partes: vec![Parte::Text { texto: text.into() }],
            creado_ms: 1,
            uso: None,
        }
    }

    #[test]
    fn grants_and_approvals_survive_reopening_and_can_be_removed() {
        use af_core::ipc::ApprovalPreview;
        use af_core::model::{Alcance, Ambito, Efecto, Sujeto};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let grant = Concesion {
            id: ConcesionId("g".into()),
            efecto: Efecto::Deny,
            sujeto: Sujeto::Herramienta {
                patron: "Write".into(),
            },
            alcance: Alcance::Siempre,
            ambito: Ambito::Todas,
            conversacion: None,
            huella_mcp: None,
        };
        let approval = PendingApproval {
            id: AprobacionId("a".into()),
            conversation: ConversacionId("c".into()),
            tool: "Write".into(),
            summary: "s".into(),
            reason: "r".into(),
            preview: ApprovalPreview::Raw { input: "{}".into() },
            remember_subject: None,
            remember_blocked: None,
            durable: true,
            created_at_ms: 1,
        };
        {
            let storage = Storage::open(&path).unwrap();
            storage.save_grant(&grant).unwrap();
            storage.save_approval(&approval, "{\"x\":1}").unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(storage.grants().unwrap(), std::slice::from_ref(&grant));
        assert_eq!(
            storage.approvals().unwrap(),
            [(approval.clone(), "{\"x\":1}".to_owned())]
        );
        assert!(storage.remove_grant(&grant.id).unwrap());
        assert!(!storage.remove_grant(&grant.id).unwrap());
        storage.remove_approval(&approval.id).unwrap();
        assert!(storage.approvals().unwrap().is_empty());
    }

    #[test]
    fn a_task_survives_reopening_and_is_updated_in_place() {
        use af_core::model::{EstadoTarea, Resultado, TareaId};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let mut task = Tarea {
            id: TareaId("t1".into()),
            conversacion: ConversacionId("c2".into()),
            padre: None,
            profundidad: 1,
            agente: "codex".into(),
            raices: vec![RaizId("r".into())],
            estado: EstadoTarea::EnCurso,
            encargo: "haz x".into(),
            resultado: None,
            orquestador: ConversacionId("c1".into()),
            depende_de: Vec::new(),
            worktree: None,
            worktree_pendiente: None,
            entregado: None,
            notificada: false,
            nota: None,
            push_permitido: false,
            rol: None,
            instrucciones_rol: None,
            creada_ms: 5,
        };
        {
            let storage = Storage::open(&path).unwrap();
            storage.save_task(&task).unwrap();
            task.estado = EstadoTarea::Terminada;
            task.resultado = Some(Resultado {
                hechos: vec!["Git: a añadido".into()],
                declarado: "listo".into(),
            });
            storage.save_task(&task).unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(storage.tasks().unwrap(), [task]);
    }

    fn entrada(id: &str, espacio: &str, tipo: af_core::model::TipoConocimiento) -> Conocimiento {
        Conocimiento {
            id: ConocimientoId(id.into()),
            espacio: EspacioId(espacio.into()),
            tipo,
            titulo: format!("Título {id}"),
            texto: "Texto".into(),
            hecho: false,
            agente: None,
            creado_ms: 1,
            actualizado_ms: 1,
        }
    }

    #[test]
    fn knowledge_is_listed_per_project_and_projects_do_not_mix() {
        use af_core::model::TipoConocimiento;
        let (_dir, storage) = open();
        let nota = entrada("k1", "e1", TipoConocimiento::Nota);
        let todo = entrada("k2", "e1", TipoConocimiento::Todo);
        let otra = entrada("k3", "e2", TipoConocimiento::Plan);
        for entrada in [&nota, &todo, &otra] {
            storage.save_knowledge(entrada).unwrap();
        }
        assert_eq!(
            storage.knowledge(&EspacioId("e1".into())).unwrap(),
            [nota.clone(), todo]
        );
        assert_eq!(storage.knowledge(&EspacioId("e2".into())).unwrap(), [otra]);
        assert!(
            storage
                .knowledge(&EspacioId("e3".into()))
                .unwrap()
                .is_empty()
        );
        assert_eq!(storage.knowledge_by_id(&nota.id).unwrap(), Some(nota));
        assert_eq!(
            storage
                .knowledge_by_id(&ConocimientoId("nada".into()))
                .unwrap(),
            None
        );
    }

    #[test]
    fn saving_knowledge_again_changes_it_in_place() {
        use af_core::model::TipoConocimiento;
        let (_dir, storage) = open();
        let mut todo = entrada("k1", "e1", TipoConocimiento::Todo);
        storage.save_knowledge(&todo).unwrap();
        todo.hecho = true;
        todo.titulo = "Otro título".into();
        todo.actualizado_ms = 2;
        storage.save_knowledge(&todo).unwrap();
        assert_eq!(
            storage.knowledge_by_id(&todo.id).unwrap(),
            Some(todo.clone())
        );
        assert_eq!(storage.knowledge(&EspacioId("e1".into())).unwrap(), [todo]);
    }

    #[test]
    fn removing_knowledge_says_whether_it_was_there() {
        use af_core::model::TipoConocimiento;
        let (_dir, storage) = open();
        let nota = entrada("k1", "e1", TipoConocimiento::Nota);
        let plan = entrada("k2", "e1", TipoConocimiento::Plan);
        storage.save_knowledge(&nota).unwrap();
        storage.save_knowledge(&plan).unwrap();
        assert!(storage.remove_knowledge(&nota.id).unwrap());
        assert!(!storage.remove_knowledge(&nota.id).unwrap());
        assert_eq!(storage.knowledge_by_id(&nota.id).unwrap(), None);
        assert_eq!(storage.knowledge(&EspacioId("e1".into())).unwrap(), [plan]);
    }

    #[test]
    fn knowledge_survives_reopening_the_database() {
        use af_core::model::TipoConocimiento;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let plan = entrada("k1", "e1", TipoConocimiento::Plan);
        {
            let storage = Storage::open(&path).unwrap();
            storage.save_knowledge(&plan).unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(
            storage.knowledge_by_id(&plan.id).unwrap(),
            Some(plan.clone())
        );
        assert_eq!(storage.knowledge(&EspacioId("e1".into())).unwrap(), [plan]);
    }

    #[test]
    fn scheduled_tasks_save_list_remove_and_survive_reopening() {
        use af_core::model::{EjecucionProgramada, ModoPermisos, ProgramadaId, TareaProgramada};
        use af_core::schedule::Horario;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let tarea1 = TareaProgramada {
            id: ProgramadaId("p1".into()),
            nombre: "Tarea 1".into(),
            espacio: EspacioId("e1".into()),
            texto: "echo 1".into(),
            agente: "claude".into(),
            modelo: None,
            modo: ModoPermisos::Preguntar,
            horario: Horario::Una { cuando_ms: 100 },
            activa: true,
            proxima_ms: Some(100),
            ultima: None,
        };
        let tarea2 = TareaProgramada {
            id: ProgramadaId("p2".into()),
            nombre: "Tarea 2".into(),
            espacio: EspacioId("e1".into()),
            texto: "echo 2".into(),
            agente: "codex".into(),
            modelo: Some("gpt-4".into()),
            modo: ModoPermisos::Preguntar,
            horario: Horario::Diario {
                horas: vec![af_core::schedule::HoraDia {
                    hora: 10,
                    minuto: 0,
                }],
            },
            activa: false,
            proxima_ms: None,
            ultima: Some(EjecucionProgramada {
                cuando_ms: 50,
                conversacion: Some(ConversacionId("c1".into())),
                error: None,
            }),
        };

        {
            let storage = Storage::open(&path).unwrap();
            storage.save_scheduled(&tarea1).unwrap();
            storage.save_scheduled(&tarea2).unwrap();
            let all = storage.scheduled().unwrap();
            assert_eq!(all, vec![tarea1.clone(), tarea2.clone()]);

            assert!(storage.remove_scheduled(&tarea1.id).unwrap());
            assert!(!storage.remove_scheduled(&tarea1.id).unwrap());
            assert_eq!(storage.scheduled().unwrap(), vec![tarea2.clone()]);
        }

        let storage = Storage::open(&path).unwrap();
        assert_eq!(storage.scheduled().unwrap(), vec![tarea2]);
    }

    #[test]
    fn migrating_from_version_one_keeps_the_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        {
            let mut connection = Connection::open(&path).unwrap();
            Migrations::from_slice(&MIGRATIONS[..1])
                .to_latest(&mut connection)
                .unwrap();
            connection
                .execute("INSERT INTO settings (key, value) VALUES ('k', 'v')", [])
                .unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(storage.setting("k").unwrap().as_deref(), Some("v"));
        assert!(storage.conversations().unwrap().is_empty());
    }

    #[test]
    fn a_conversation_keeps_its_provider_session_and_order() {
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        assert_eq!(
            storage.espacio_for_folder("D:\\Apps").unwrap(),
            Some(espacio())
        );
        storage
            .save_conversation(&conversation("a", TurnState::Idle, 1), Some("uuid"))
            .unwrap();
        storage
            .save_conversation(&conversation("b", TurnState::Running, 2), None)
            .unwrap();
        let all = storage.conversations().unwrap();
        assert_eq!(all[0].0.conversacion.id.0, "b");
        assert_eq!(all[1].1.as_deref(), Some("uuid"));
    }

    #[test]
    fn deleting_a_conversation_takes_its_messages_and_leaves_the_others() {
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        for id in ["a", "b"] {
            storage
                .save_conversation(&conversation(id, TurnState::Idle, 1), None)
                .unwrap();
            storage
                .save_message(
                    &ConversacionId(id.into()),
                    &message(&format!("{id}-1"), "hola"),
                )
                .unwrap();
        }
        let gone = ConversacionId("a".into());
        assert!(storage.delete_conversation(&gone).unwrap());
        assert!(!storage.delete_conversation(&gone).unwrap());
        let left = storage.conversations().unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].0.conversacion.id.0, "b");
        assert!(
            storage
                .messages_page(&gone, None, 10, 1 << 20)
                .unwrap()
                .0
                .is_empty()
        );
        assert_eq!(
            storage
                .messages_page(&ConversacionId("b".into()), None, 10, 1 << 20)
                .unwrap()
                .0
                .len(),
            1
        );
    }

    #[test]
    fn running_turns_become_interrupted_and_are_listed() {
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        storage
            .save_conversation(&conversation("a", TurnState::Idle, 1), None)
            .unwrap();
        storage
            .save_conversation(&conversation("b", TurnState::Running, 2), None)
            .unwrap();
        storage
            .save_conversation(
                &conversation(
                    "c",
                    TurnState::Queued {
                        reason: "ocupada".into(),
                        can_use_worktree: false,
                    },
                    3,
                ),
                None,
            )
            .unwrap();
        let ids = storage.interrupt_running_turns(9).unwrap();
        assert_eq!(ids.len(), 2);
        assert!(ids.contains(&ConversacionId("b".into())));
        assert!(ids.contains(&ConversacionId("c".into())));
        let all = storage.conversations().unwrap();
        assert_eq!(all[0].0.turn, TurnState::Interrupted);
        assert_eq!(all[0].0.updated_at_ms, 9);
        assert_eq!(all[1].0.turn, TurnState::Interrupted);
        assert_eq!(all[2].0.turn, TurnState::Idle);
    }

    #[test]
    fn messages_are_paged_from_the_end_and_updates_keep_their_position() {
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        let id = ConversacionId("a".into());
        storage
            .save_conversation(&conversation("a", TurnState::Idle, 1), None)
            .unwrap();
        for n in 1..=5 {
            storage
                .save_message(&id, &message(&format!("m{n}"), "x"))
                .unwrap();
        }
        storage
            .save_message(&id, &message("m2", "cambiado"))
            .unwrap();

        let ids = |page: &[Mensaje]| page.iter().map(|m| m.id.0.clone()).collect::<Vec<_>>();
        let (page, more) = storage.messages_page(&id, None, 2, 1 << 20).unwrap();
        assert_eq!(ids(&page), ["m4", "m5"]);
        assert!(more);
        let (page, more) = storage
            .messages_page(&id, Some(&MensajeId("m4".into())), 10, 1 << 20)
            .unwrap();
        assert_eq!(ids(&page), ["m1", "m2", "m3"]);
        assert!(!more);
        assert_eq!(
            page[1].partes,
            [Parte::Text {
                texto: "cambiado".into()
            }]
        );
    }

    #[test]
    fn messages_until_returns_messages_up_to_the_target_in_order_and_rejects_foreign_or_missing() {
        let (_dir, storage) = open();
        let c1 = ConversacionId("c1".into());
        let c2 = ConversacionId("c2".into());
        storage.save_espacio(&espacio()).unwrap();
        storage
            .save_conversation(&conversation("c1", TurnState::Idle, 1), None)
            .unwrap();
        storage
            .save_conversation(&conversation("c2", TurnState::Idle, 1), None)
            .unwrap();

        for n in 1..=4 {
            storage
                .save_message(&c1, &message(&format!("m{n}"), &format!("t{n}")))
                .unwrap();
        }
        storage.save_message(&c2, &message("foreign", "f")).unwrap();

        // Hasta el segundo de cuatro
        let until_m2 = storage
            .messages_until(&c1, &MensajeId("m2".into()))
            .unwrap();
        let ids: Vec<String> = until_m2.into_iter().map(|m| m.id.0).collect();
        assert_eq!(ids, ["m1", "m2"]);

        // Un mensaje de otra conversación da vacío
        let foreign = storage
            .messages_until(&c1, &MensajeId("foreign".into()))
            .unwrap();
        assert!(foreign.is_empty());

        // Un mensaje que no existe da vacío
        let missing = storage
            .messages_until(&c1, &MensajeId("no_existe".into()))
            .unwrap();
        assert!(missing.is_empty());
    }

    #[test]
    fn the_first_user_text_is_the_oldest_message_of_the_user() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let id = ConversacionId("a".into());
        {
            let storage = Storage::open(&path).unwrap();
            storage.save_espacio(&espacio()).unwrap();
            storage
                .save_conversation(&conversation("a", TurnState::Idle, 1), None)
                .unwrap();
            assert_eq!(storage.first_user_text(&id).unwrap(), None);
            let mut agent = message("m1", "respuesta");
            agent.autor = Autor::Agente {
                proveedor: "claude".into(),
                modelo: "m".into(),
            };
            storage.save_message(&id, &agent).unwrap();
            assert_eq!(storage.first_user_text(&id).unwrap(), None);
            let mut first = message("m2", "primero");
            first.partes.insert(
                0,
                Parte::Adjunto {
                    nombre: "a.png".into(),
                    tipo_adjunto: af_core::attachments::TipoAdjunto::Imagen,
                },
            );
            storage.save_message(&id, &first).unwrap();
            storage
                .save_message(&id, &message("m3", "segundo"))
                .unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(
            storage.first_user_text(&id).unwrap().as_deref(),
            Some("primero")
        );
    }

    #[test]
    fn a_page_respects_the_byte_limit_but_always_has_one_message() {
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        let id = ConversacionId("a".into());
        storage
            .save_conversation(&conversation("a", TurnState::Idle, 1), None)
            .unwrap();
        let big = "x".repeat(1000);
        for n in 1..=3 {
            storage
                .save_message(&id, &message(&format!("m{n}"), &big))
                .unwrap();
        }
        let (page, more) = storage.messages_page(&id, None, 10, 100).unwrap();
        assert_eq!(page.len(), 1);
        assert!(more);
    }

    fn session(id: &str, state: SessionState, started: u64) -> SessionInfo {
        SessionInfo {
            id: SessionId(id.into()),
            scenario: "ticker".into(),
            state,
            pid: state.is_running().then_some(42),
            started_at_ms: started,
            ended_at_ms: None,
        }
    }

    fn line(seq: u64, stream: OutputStream) -> OutputLine {
        OutputLine {
            seq,
            stream,
            text: format!("línea {seq}"),
        }
    }

    fn open() -> (tempfile::TempDir, Storage) {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(&dir.path().join("af.db")).unwrap();
        (dir, storage)
    }

    #[test]
    fn migrations_are_valid_and_opening_twice_does_not_fail() {
        Migrations::from_slice(MIGRATIONS).validate().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        drop(Storage::open(&path).unwrap());
        drop(Storage::open(&path).unwrap());
    }

    #[test]
    fn data_survives_closing_and_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let id = SessionId("s1".into());
        {
            let mut storage = Storage::open(&path).unwrap();
            storage
                .save_session(&session("s1", SessionState::Running, 1))
                .unwrap();
            storage
                .append_lines(&[(id.clone(), line(5, OutputStream::Stderr))])
                .unwrap();
            storage.set_setting("clave", Some("valor")).unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(
            storage.sessions().unwrap(),
            [session("s1", SessionState::Running, 1)]
        );
        assert_eq!(
            storage.last_lines(&id, 10).unwrap(),
            [line(5, OutputStream::Stderr)]
        );
        assert_eq!(storage.last_seq().unwrap(), 5);
        assert_eq!(storage.setting("clave").unwrap().as_deref(), Some("valor"));
    }

    #[test]
    fn a_batch_is_atomic() {
        let (_dir, mut storage) = open();
        let id = SessionId("s1".into());
        storage
            .save_session(&session("s1", SessionState::Running, 1))
            .unwrap();
        // La segunda línea falla por la clave ajena: la primera tampoco debe quedar.
        let result = storage.append_lines(&[
            (id.clone(), line(1, OutputStream::Stdout)),
            (SessionId("no-existe".into()), line(2, OutputStream::Stdout)),
        ]);
        assert!(result.is_err());
        assert!(storage.last_lines(&id, 10).unwrap().is_empty());
    }

    #[test]
    fn last_lines_keeps_the_newest_in_order() {
        let (_dir, mut storage) = open();
        let id = SessionId("s1".into());
        storage
            .save_session(&session("s1", SessionState::Running, 1))
            .unwrap();
        let batch: Vec<_> = (1..=5)
            .map(|seq| (id.clone(), line(seq, OutputStream::Stdout)))
            .collect();
        storage.append_lines(&batch).unwrap();
        let seqs: Vec<_> = storage
            .last_lines(&id, 2)
            .unwrap()
            .iter()
            .map(|line| line.seq)
            .collect();
        assert_eq!(seqs, [4, 5]);
    }

    #[test]
    fn only_running_sessions_become_interrupted() {
        let (_dir, storage) = open();
        storage
            .save_session(&session("a", SessionState::Running, 1))
            .unwrap();
        storage
            .save_session(&session("b", SessionState::Finished, 2))
            .unwrap();
        assert_eq!(storage.mark_running_as_interrupted(9).unwrap(), 1);
        let sessions = storage.sessions().unwrap();
        assert_eq!(sessions[0].state, SessionState::Finished);
        assert_eq!(sessions[1].state, SessionState::Interrupted);
        assert_eq!(sessions[1].pid, None);
        assert_eq!(sessions[1].ended_at_ms, Some(9));
    }

    #[test]
    fn a_setting_can_be_changed_and_removed() {
        let (_dir, storage) = open();
        assert_eq!(storage.setting("k").unwrap(), None);
        storage.set_setting("k", Some("1")).unwrap();
        storage.set_setting("k", Some("2")).unwrap();
        assert_eq!(storage.setting("k").unwrap().as_deref(), Some("2"));
        storage.set_setting("k", None).unwrap();
        assert_eq!(storage.setting("k").unwrap(), None);
    }

    fn en_cola(id: &str, texto: &str) -> MensajeEnCola {
        MensajeEnCola {
            id: id.into(),
            texto: texto.into(),
            adjuntos: Vec::new(),
            creado_ms: 1,
            error: None,
            origen_comando: None,
        }
    }

    fn conversacion_con_cola(storage: &Storage) -> ConversacionId {
        storage.save_espacio(&espacio()).unwrap();
        storage
            .save_conversation(&conversation("a", TurnState::Idle, 1), None)
            .unwrap();
        ConversacionId("a".into())
    }

    #[test]
    fn queued_messages_come_back_in_order() {
        let (_dir, storage) = open();
        let id = conversacion_con_cola(&storage);
        storage.save_queued(&id, &en_cola("q1", "uno")).unwrap();
        storage.save_queued(&id, &en_cola("q2", "dos")).unwrap();
        let queued = storage.queued().unwrap();
        let textos: Vec<_> = queued.iter().map(|(_, item)| item.texto.as_str()).collect();
        assert_eq!(textos, ["uno", "dos"]);
        assert_eq!(queued[0].0, id);
    }

    #[test]
    fn saving_a_queued_message_again_keeps_its_place() {
        let (_dir, storage) = open();
        let id = conversacion_con_cola(&storage);
        storage.save_queued(&id, &en_cola("q1", "uno")).unwrap();
        storage.save_queued(&id, &en_cola("q2", "dos")).unwrap();
        let mut editado = en_cola("q1", "uno");
        editado.error = Some("falló".into());
        storage.save_queued(&id, &editado).unwrap();
        let queued = storage.queued().unwrap();
        let textos: Vec<_> = queued.iter().map(|(_, item)| item.texto.as_str()).collect();
        assert_eq!(textos, ["uno", "dos"]);
        assert_eq!(queued[0].1.error.as_deref(), Some("falló"));
    }

    #[test]
    fn removing_a_queued_message_that_is_not_there_is_false() {
        let (_dir, storage) = open();
        assert!(!storage.remove_queued("no-existe").unwrap());
        let id = conversacion_con_cola(&storage);
        storage.save_queued(&id, &en_cola("q1", "uno")).unwrap();
        assert!(storage.remove_queued("q1").unwrap());
        assert!(storage.queued().unwrap().is_empty());
    }

    #[test]
    fn deleting_a_conversation_deletes_its_queue() {
        let (_dir, storage) = open();
        let id = conversacion_con_cola(&storage);
        storage.save_queued(&id, &en_cola("q1", "uno")).unwrap();
        assert!(storage.delete_conversation(&id).unwrap());
        assert!(storage.queued().unwrap().is_empty());
    }

    #[test]
    fn the_queue_survives_reopening_the_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        {
            let storage = Storage::open(&path).unwrap();
            let id = conversacion_con_cola(&storage);
            storage.save_queued(&id, &en_cola("q1", "uno")).unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        let queued = storage.queued().unwrap();
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].1.texto, "uno");
    }

    fn indexada(storage: &Storage, id: &str, texto: &str) {
        storage
            .index_message(
                &ConversacionId("a".into()),
                &MensajeId(id.into()),
                true,
                texto,
            )
            .unwrap();
    }

    fn found(storage: &Storage, query: &str) -> Vec<String> {
        storage
            .search_messages(query, 50)
            .unwrap()
            .into_iter()
            .map(|hit| hit.message.0)
            .collect()
    }

    #[test]
    fn a_message_is_found_by_a_word_and_by_a_piece_of_a_word() {
        let (_dir, storage) = open();
        indexada(&storage, "m1", "Revisa la seguridad del servidor");
        indexada(&storage, "m2", "otra cosa");
        assert_eq!(found(&storage, "servidor"), ["m1"]);
        assert_eq!(found(&storage, "gurid"), ["m1"]);
        let hits = storage.search_messages("gurid", 50).unwrap();
        assert_eq!(hits[0].conversation.0, "a");
        assert!(hits[0].del_usuario);
        assert!(
            hits[0].fragmento.contains("seguridad"),
            "{}",
            hits[0].fragmento
        );
    }

    #[test]
    fn the_fragment_keeps_the_whole_match_in_a_long_message() {
        let (_dir, storage) = open();
        let antes = "palabra ".repeat(40);
        let despues = " y luego mucho más texto".repeat(20);
        indexada(
            &storage,
            "m1",
            &format!("{antes}aqui va\n\nzanahoria{despues}"),
        );
        indexada(&storage, "m2", "primera linea");
        indexada(&storage, "m3", "aqui va zanahoria");
        let hits = storage.search_messages("zanahoria", 50).unwrap();
        assert_eq!(hits.len(), 2);
        for hit in &hits {
            assert!(hit.fragmento.contains("zanahoria"), "{}", hit.fragmento);
            assert!(!hit.fragmento.contains('\n'), "{}", hit.fragmento);
            assert!(
                !hit.fragmento.contains([MARCA_INICIO, MARCA_FIN]),
                "{}",
                hit.fragmento
            );
        }
        let largo = hits.iter().find(|hit| hit.message.0 == "m1").unwrap();
        assert!(
            largo.fragmento.starts_with("…palabra"),
            "{}",
            largo.fragmento
        );
        assert!(largo.fragmento.contains("aqui va zanahoria y luego"));
        assert!(largo.fragmento.ends_with('…'), "{}", largo.fragmento);
        assert!(largo.fragmento.chars().count() <= FRAGMENTO_MAX + 2);
        let corto = hits.iter().find(|hit| hit.message.0 == "m3").unwrap();
        assert_eq!(corto.fragmento, "aqui va zanahoria");
    }

    #[test]
    fn the_fragment_is_cut_around_the_first_match_without_splitting_words() {
        let marca = |texto: &str| format!("{MARCA_INICIO}{texto}{MARCA_FIN}");
        // Corto: entero.
        assert_eq!(
            fragment_around(&format!("hola {} adiós", marca("mundo"))),
            "hola mundo adiós"
        );
        // Al principio de un texto largo: sin «…» delante, y se corta tras una palabra entera.
        let largo = format!("{} {}", marca("inicio"), "abcde ".repeat(40));
        let fragmento = fragment_around(&largo);
        assert!(fragmento.starts_with("inicio abcde"), "{fragmento}");
        assert!(fragmento.ends_with("abcde…"), "{fragmento}");
        // Al final de un texto largo: el contexto sobrante pasa a antes.
        let final_ = format!("{}{}", "abcde ".repeat(40), marca("final"));
        let fragmento = fragment_around(&final_);
        assert!(fragmento.starts_with("…abcde"), "{fragmento}");
        assert!(fragmento.ends_with("abcde final"), "{fragmento}");
        assert!(
            fragmento.chars().count() > FRAGMENTO_ANTES + 10,
            "{fragmento}"
        );
        // Varias coincidencias: manda la primera; una coincidencia más larga que el tope sale entera.
        let enorme = "x".repeat(FRAGMENTO_MAX + 10);
        let fragmento = fragment_around(&format!("a {} b {}", marca(&enorme), marca("y")));
        assert!(fragmento.contains(&enorme), "{fragmento}");
        // Sin marcas (no debería pasar): el principio del texto.
        assert_eq!(fragment_around("  sin\tmarcas \n"), "sin marcas");
    }

    #[test]
    fn the_search_ignores_case_and_accents() {
        let (_dir, storage) = open();
        indexada(&storage, "m1", "Inicia Sesión con tu cuenta");
        assert_eq!(found(&storage, "sesion"), ["m1"]);
        assert_eq!(found(&storage, "SESIÓN"), ["m1"]);
    }

    #[test]
    fn a_query_of_two_characters_finds_nothing() {
        let (_dir, storage) = open();
        indexada(&storage, "m1", "ab ab ab");
        assert!(found(&storage, "ab").is_empty());
        assert!(found(&storage, "").is_empty());
    }

    #[test]
    fn quotes_and_operators_in_the_query_do_not_fail() {
        let (_dir, storage) = open();
        indexada(&storage, "m1", r#"dijo "hola" OR adiós"#);
        assert_eq!(found(&storage, r#""hola""#), ["m1"]);
        assert_eq!(found(&storage, "hola\" OR adi"), ["m1"]);
        assert_eq!(found(&storage, "x OR y"), Vec::<String>::new());
        assert!(found(&storage, r#"""""#).is_empty());
        assert!(found(&storage, "NEAR(a b)").is_empty());
    }

    #[test]
    fn indexing_a_message_again_replaces_it_and_empty_text_removes_it() {
        let (_dir, storage) = open();
        indexada(&storage, "m1", "primera versión");
        indexada(&storage, "m1", "segunda versión");
        assert_eq!(found(&storage, "versión"), ["m1"]);
        assert!(found(&storage, "primera").is_empty());
        indexada(&storage, "m1", "");
        assert!(found(&storage, "versión").is_empty());
    }

    #[test]
    fn unindexing_a_conversation_removes_only_its_messages() {
        let (_dir, storage) = open();
        indexada(&storage, "m1", "zanahoria");
        storage
            .index_message(
                &ConversacionId("b".into()),
                &MensajeId("m2".into()),
                false,
                "zanahoria",
            )
            .unwrap();
        storage
            .unindex_conversation(&ConversacionId("a".into()))
            .unwrap();
        let hits = storage.search_messages("zanahoria", 50).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].conversation.0, "b");
        assert!(!hits[0].del_usuario);
    }

    #[test]
    fn only_the_text_parts_are_indexed() {
        let mut mensaje = message("m1", "visible");
        mensaje.partes.extend([
            Parte::Thinking {
                texto: "pensamiento".into(),
            },
            Parte::ToolCall {
                id: "t".into(),
                herramienta: "Bash".into(),
                titulo: "ls".into(),
                entrada: "{}".into(),
                salida: Some("salida de la herramienta".into()),
                aprobacion: af_core::model::Aprobacion::NoRequerida,
                ok: Some(true),
            },
            Parte::Notice {
                texto: "un aviso".into(),
            },
            Parte::Text {
                texto: "final".into(),
            },
        ]);
        assert_eq!(indexable_text(&mensaje), "visible\nfinal");
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        storage
            .save_conversation(&conversation("a", TurnState::Idle, 1), None)
            .unwrap();
        storage
            .save_message(&ConversacionId("a".into()), &mensaje)
            .unwrap();
        assert!(storage.backfill_index(10).unwrap());
        assert_eq!(found(&storage, "visible"), ["m1"]);
        assert!(found(&storage, "pensamiento").is_empty());
        assert!(found(&storage, "salida de la herramienta").is_empty());
        assert!(found(&storage, "un aviso").is_empty());
    }

    #[test]
    fn the_backfill_goes_in_chunks_and_survives_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let id = ConversacionId("a".into());
        {
            let storage = Storage::open(&path).unwrap();
            storage.save_espacio(&espacio()).unwrap();
            storage
                .save_conversation(&conversation("a", TurnState::Idle, 1), None)
                .unwrap();
            for n in 1..=5 {
                storage
                    .save_message(
                        &id,
                        &message(&format!("m{n}"), &format!("texto número {n}")),
                    )
                    .unwrap();
            }
            assert!(!storage.backfill_index(2).unwrap());
            assert_eq!(found(&storage, "número").len(), 2);
            assert!(!storage.backfill_index(2).unwrap());
        }
        let storage = Storage::open(&path).unwrap();
        assert!(storage.backfill_index(2).unwrap());
        assert_eq!(found(&storage, "número").len(), 5);
        // Lo ya indexado no se repite.
        assert!(storage.backfill_index(2).unwrap());
        assert_eq!(found(&storage, "número").len(), 5);
    }

    #[test]
    fn the_backfill_skips_worker_threads() {
        let (_dir, storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        let mut worker = conversation("w", TurnState::Idle, 1);
        worker.conversacion.tarea = Some(TareaId("t".into()));
        storage.save_conversation(&worker, None).unwrap();
        storage
            .save_message(&ConversacionId("w".into()), &message("m1", "zanahoria"))
            .unwrap();
        assert!(storage.backfill_index(10).unwrap());
        assert!(found(&storage, "zanahoria").is_empty());
    }

    #[test]
    fn walkthrough_crud_reopening_and_cascade_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let conv_id = ConversacionId("c1".into());
        let root_id = RaizId("r1".into());

        let guardado1 = RecorridoGuardado {
            huella: "huella_1".to_string(),
            longitud: 1234,
            agente: "claude".to_string(),
            modelo: Some("claude-sonnet".to_string()),
            recorrido: r#"{"paradas":[]}"#.to_string(),
            generado_ms: 1000,
        };

        let guardado2 = RecorridoGuardado {
            huella: "huella_2".to_string(),
            longitud: 5678,
            agente: "codex".to_string(),
            modelo: None,
            recorrido: r#"{"paradas":[{"titulo":"p1"}]}"#.to_string(),
            generado_ms: 2000,
        };

        {
            let mut storage = Storage::open(&path).unwrap();
            storage.save_espacio(&espacio()).unwrap();
            storage
                .save_conversation(&conversation("c1", TurnState::Idle, 1), None)
                .unwrap();

            // Al inicio no hay nada guardado
            assert_eq!(storage.walkthrough(&conv_id, &root_id).unwrap(), None);

            // Guardar
            storage
                .save_walkthrough(&conv_id, &root_id, &guardado1)
                .unwrap();
            assert_eq!(
                storage.walkthrough(&conv_id, &root_id).unwrap(),
                Some(guardado1.clone())
            );

            // Reemplazar (ON CONFLICT DO UPDATE)
            storage
                .save_walkthrough(&conv_id, &root_id, &guardado2)
                .unwrap();
            assert_eq!(
                storage.walkthrough(&conv_id, &root_id).unwrap(),
                Some(guardado2.clone())
            );
        }

        // Reabrir la base conserva el recorrido guardado
        {
            let storage = Storage::open(&path).unwrap();
            assert_eq!(
                storage.walkthrough(&conv_id, &root_id).unwrap(),
                Some(guardado2)
            );

            // Borrar la conversación borra su recorrido por clave foránea (ON DELETE CASCADE)
            assert!(storage.delete_conversation(&conv_id).unwrap());
            assert_eq!(storage.walkthrough(&conv_id, &root_id).unwrap(), None);
        }
    }

    #[test]
    fn walkthrough_pruning_keeps_at_most_50_most_recent() {
        let (_dir, mut storage) = open();
        storage.save_espacio(&espacio()).unwrap();
        storage
            .save_conversation(&conversation("c1", TurnState::Idle, 1), None)
            .unwrap();

        let conv_id = ConversacionId("c1".into());

        // Guardamos 55 recorridos en diferentes raíces con generado_ms de 1 a 55
        for i in 1..=55 {
            let root = RaizId(format!("r{i}"));
            let guardado = RecorridoGuardado {
                huella: format!("h_{i}"),
                longitud: i as u32,
                agente: "claude".to_string(),
                modelo: None,
                recorrido: format!(r#"{{"paradas":[{i}]}}"#),
                generado_ms: i as u64,
            };
            storage
                .save_walkthrough(&conv_id, &root, &guardado)
                .unwrap();
        }

        // Deben quedar exactamente 50 recorridos, y los 5 más viejos (1..=5) se han ido
        for i in 1..=5 {
            let root = RaizId(format!("r{i}"));
            assert_eq!(storage.walkthrough(&conv_id, &root).unwrap(), None);
        }
        for i in 6..=55 {
            let root = RaizId(format!("r{i}"));
            assert!(storage.walkthrough(&conv_id, &root).unwrap().is_some());
        }

        // Probar prune_walkthroughs explícitamente a un keep menor (ej. 10)
        let deleted = storage.prune_walkthroughs(10).unwrap();
        assert_eq!(deleted, 40);

        // Ahora solo quedan los 10 más recientes (46..=55)
        for i in 6..=45 {
            let root = RaizId(format!("r{i}"));
            assert_eq!(storage.walkthrough(&conv_id, &root).unwrap(), None);
        }
        for i in 46..=55 {
            let root = RaizId(format!("r{i}"));
            assert!(storage.walkthrough(&conv_id, &root).unwrap().is_some());
        }
    }

    fn hormiguero(id: &str) -> Hormiguero {
        Hormiguero {
            id: HormigueroId(id.into()),
            coordinador: ConversacionId(id.into()),
            titulo: format!("Hormiguero {id}"),
            miembros: Vec::new(),
            canales: Vec::new(),
            cabeza: 0,
            terminado: false,
            vista: None,
            creado_ms: 1,
        }
    }

    fn post(seq: u64, texto: &str) -> PostTablero {
        PostTablero {
            seq,
            autor: "coordinator".into(),
            texto: texto.into(),
            ms: seq * 10,
            tipo: af_core::model::TipoPost::Normal,
            menciones: Vec::new(),
            todos: false,
            canal: None,
        }
    }

    fn seqs(posts: &[PostTablero]) -> Vec<u64> {
        posts.iter().map(|post| post.seq).collect()
    }

    #[test]
    fn an_anthill_is_saved_and_survives_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("af.db");
        let mut anthill = hormiguero("h1");
        {
            let storage = Storage::open(&path).unwrap();
            storage.save_anthill(&anthill).unwrap();
            anthill.titulo = "Otro título".into();
            anthill.cabeza = 3;
            storage.save_anthill(&anthill).unwrap();
        }
        let storage = Storage::open(&path).unwrap();
        assert_eq!(storage.anthills().unwrap(), [anthill]);
    }

    #[test]
    fn posts_come_back_in_order_and_after_since() {
        let (_dir, storage) = open();
        let id = HormigueroId("h1".into());
        for seq in 1..=5 {
            storage
                .append_post(&id, &post(seq, &format!("texto {seq}")))
                .unwrap();
        }
        assert_eq!(seqs(&storage.posts_since(&id, 2, 10).unwrap()), [3, 4, 5]);
        assert_eq!(seqs(&storage.posts_since(&id, 2, 2).unwrap()), [3, 4]);
        assert_eq!(seqs(&storage.latest_posts(&id, 2).unwrap()), [4, 5]);
        assert_eq!(
            seqs(&storage.posts_by_seq(&id, &[5, 9, 1]).unwrap()),
            [1, 5]
        );
        assert!(storage.posts_by_seq(&id, &[]).unwrap().is_empty());
    }

    #[test]
    fn a_repeated_seq_is_refused() {
        let (_dir, storage) = open();
        let id = HormigueroId("h1".into());
        storage.append_post(&id, &post(1, "primero")).unwrap();
        assert!(storage.append_post(&id, &post(1, "segundo")).is_err());
        assert_eq!(storage.latest_posts(&id, 10).unwrap(), [post(1, "primero")]);
    }

    #[test]
    fn deleting_an_anthill_deletes_its_posts_and_no_others() {
        let (_dir, storage) = open();
        let uno = HormigueroId("h1".into());
        let otro = HormigueroId("h2".into());
        storage.save_anthill(&hormiguero("h1")).unwrap();
        storage.save_anthill(&hormiguero("h2")).unwrap();
        for id in [&uno, &otro] {
            storage.append_post(id, &post(1, "hola")).unwrap();
            storage.append_post(id, &post(2, "adiós")).unwrap();
        }
        storage.delete_anthill(&uno).unwrap();
        assert!(storage.posts_since(&uno, 0, 10).unwrap().is_empty());
        assert_eq!(seqs(&storage.posts_since(&otro, 0, 10).unwrap()), [1, 2]);
        assert_eq!(storage.anthills().unwrap(), [hormiguero("h2")]);
    }
}
