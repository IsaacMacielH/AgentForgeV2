//! Almacenamiento en SQLite. API síncrona: la usa solo el actor del motor.

use std::path::Path;

use af_core::ipc::{OutputLine, OutputStream, SessionInfo, SessionState};
use af_core::model::SessionId;
use rusqlite::{Connection, OptionalExtension, params};
use rusqlite_migration::{M, Migrations};
use thiserror::Error;

const MIGRATIONS: &[M<'_>] = &[M::up(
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
)];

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

#[cfg(test)]
mod tests {
    use super::*;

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
}
