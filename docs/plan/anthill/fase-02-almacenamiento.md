# Fase 2. Almacenamiento del tablero

**Tarea:** `AH-02` · **Rama:** `task/AH-02-almacenamiento` · **Depende de:** AH-01 · **Toca:** `af-storage`

## Objetivo

Guardar hormigueros y mensajes en SQLite. Solo `af-storage`: nadie lo usa todavía.

## Tareas

### 1. Tablas (`crates/af-storage/src/lib.rs`, receta R5)

Añade **al final** de `MIGRATIONS`, en una sola migración:

```sql
CREATE TABLE anthills (
    id   TEXT PRIMARY KEY,
    data TEXT NOT NULL
) STRICT;
CREATE TABLE anthill_posts (
    anthill TEXT NOT NULL,
    seq     INTEGER NOT NULL,
    data    TEXT NOT NULL,
    PRIMARY KEY (anthill, seq)
) STRICT;
```

`data` es el JSON del `Hormiguero` o del `PostTablero`, como hacen `save_task` y `tasks`.

### 2. Métodos (`impl Storage`)

Con `///` y su apartado `# Errors`, copiando el estilo de `save_task` y `tasks`:

| Firma | Qué hace |
|---|---|
| `pub fn save_anthill(&self, anthill: &Hormiguero) -> Result<()>` | Inserta o sustituye por `id` |
| `pub fn anthills(&self) -> Result<Vec<Hormiguero>>` | Todos. Una fila cuyo JSON no se entienda se salta, con `tracing::warn!` |
| `pub fn delete_anthill(&self, id: &HormigueroId) -> Result<()>` | Borra el hormiguero y sus mensajes, en una transacción |
| `pub fn append_post(&self, id: &HormigueroId, post: &PostTablero) -> Result<()>` | `INSERT` sin `OR REPLACE`: si ese `seq` ya existe, devuelve error |
| `pub fn posts_since(&self, id: &HormigueroId, since: u64, limit: u32) -> Result<Vec<PostTablero>>` | `seq > since`, orden ascendente, como mucho `limit` |
| `pub fn latest_posts(&self, id: &HormigueroId, limit: u32) -> Result<Vec<PostTablero>>` | Los `limit` más recientes, devueltos en orden ascendente |
| `pub fn posts_by_seq(&self, id: &HormigueroId, seqs: &[u64]) -> Result<Vec<PostTablero>>` | Exactamente esos, en orden ascendente. Los que no existen se omiten. Con `seqs` vacío, `Ok(vec![])` sin consultar |

Usa el mismo tipo `Result` que los demás métodos del archivo. `seq` se guarda como `i64`: convierte con `i64::try_from` y `u64::try_from`, sin `as`.

## Tests

En el módulo `tests` del mismo archivo:

- `an_anthill_is_saved_and_survives_reopening`: guarda, abre la base otra vez con `Storage::open` sobre el mismo archivo y lo lee igual.
- `posts_come_back_in_order_and_after_since`: añade los `seq` 1 a 5; `posts_since(id, 2, 10)` da 3, 4 y 5; `posts_since(id, 2, 2)` da 3 y 4; `latest_posts(id, 2)` da 4 y 5; `posts_by_seq(id, &[5, 9, 1])` da 1 y 5.
- `a_repeated_seq_is_refused`: el segundo `append_post` con el mismo `seq` da error y el primero sigue ahí.
- `deleting_an_anthill_deletes_its_posts_and_no_others`: con dos hormigueros, borrar uno deja intactos los mensajes del otro.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-storage --all-targets -- -D warnings
cargo test -p af-storage
```

## Hecho cuando

Los cuatro tests pasan y no se editó ninguna migración anterior.
