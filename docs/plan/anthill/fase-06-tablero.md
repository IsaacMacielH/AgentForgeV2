# Fase 6. Tablero: publicar, leer y esperar

**Tarea:** `AH-06` · **Rama:** `task/AH-06-tablero` · **Depende de:** AH-05 · **Toca:** `af-engine`, `af-core-host` (tests)

## Objetivo

Las tres herramientas del tablero funcionan: `post_message`, `read_board` y `anthill_wait`. Los cursores de cada miembro se mueven bien. Todavía nadie despierta a nadie: eso es la fase 7.

## Tareas

Todo en `crates/af-engine/src/anthill/mod.rs`, en `anthill_tool`. Cada herramienta, en su función.

### 0. Quién llama

Al principio de las tres: busca el hormiguero y el miembro de quien llama. El coordinador es `coordinator` en el hormiguero de su conversación; un worker, el de su `hormiga`. Sácalo a:

```rust
/// El hormiguero y el nombre de quien llama, si está en uno.
fn anthill_caller(&self, id: &ConversacionId) -> Option<(HormigueroId, String)>
```

Sin hormiguero → `E21`. Si el miembro está eliminado → `E17`.

### 1. `post_message`

1. `text` con `text_arg`; `board::validate_post` → su error.
2. Frecuencia: guarda en el actor `post_times: HashMap<(HormigueroId, String), VecDeque<Instant>>`. Quita los de hace más de 60 s. Si quedan `MAX_POSTS_PER_MINUTE` → `E16`. Si no, añade el de ahora.
3. `anthill_append(id, nombre, text, TipoPost::Normal)`. Si devuelve `None` → `tool_error("No se pudo guardar el mensaje. Comprueba read_board antes de publicarlo otra vez.")`.
4. Si quien publica es el coordinador: `terminado = text.trim_start().starts_with("[done]")`. Así un `[done]` lo marca terminado y cualquier mensaje posterior del coordinador lo reabre. `add` también pone `terminado = false` (añádelo en `add`).
5. `save_anthill` y responde `{"status":"posted","seq":N}`.

### 2. `read_board`

Argumentos: `since`, `limit`, `seqs` y `status`. Los modelos a veces mandan los números y los booleanos como texto (`"6"`, `"true"`): acéptalos con dos ayudas, `fn u64_arg(arguments, key) -> Option<u64>` y `fn bool_arg(arguments, key) -> Option<bool>`, que entienden el valor JSON y el texto.

- `status == true` → el mismo JSON que `anthill{action:"status"}`. No mueve ningún cursor.
- `seqs` no vacío → `storage.posts_by_seq`. **No** mueve el cursor.
- `since` presente → `storage.posts_since(id, since, limit)`.
- Sin `since` → `storage.latest_posts(id, limit)`.

`limit`: `READ_LIMIT_DEFAULT` si falta; entre 1 y `READ_LIMIT_MAX`.

Con `since` o sin él, el cursor avanza: `leido_hasta = max(leido_hasta, mayor seq devuelto)`. Si cambió, `save_anthill`.

Respuesta: el JSON de T8, con `head` igual a la cabeza. `kind` solo para `Encargo` (`"brief"`) y `Sistema` (`"system"`).

### 3. `anthill_wait`

1. `since` con `u64_arg`; si falta → `E18`. `mentions_only` con `bool_arg`; por defecto `true`.
2. `despertar` pedido: `Menciones` si `mentions_only`, si no `Cualquiera`.
3. ¿Hay algún mensaje con `seq > since` que le ataña (`board::concerns` con ese `despertar`)? Léelos con `storage.posts_since(id, since, READ_LIMIT_MAX)`. Si lo hay → responde la tercera frase de T8 para `anthill_wait`, con `N = since` y `M` el mayor `seq` que le atañe. No cambia nada.
4. Si no: guarda en el miembro `despertar` y `espera_desde = since`, apunta la conversación en un conjunto del actor `anthill_waited: HashSet<ConversacionId>` (lo usa la fase 7), `save_anthill` y responde la primera o la segunda frase de T8.

## Tests (`host.rs`)

Usa workers con `guion` (receta RA1) para que llamen a las herramientas.

- `a_post_gets_the_next_number_and_its_mentions`: el coordinador publica `@parser y @all`; `GetBoard` da ese mensaje con `menciones: ["parser"]` y `todos: true`, y su `seq` es la cabeza anterior más 1.
- `reading_moves_the_cursor_and_seqs_does_not`: un worker hace `read_board{seqs:[1]}` y su `leido_hasta` no cambia; después `read_board{since:0}` y pasa a la cabeza.
- `numbers_and_booleans_sent_as_text_are_understood`: `read_board{"since":"0","limit":"1"}` devuelve un mensaje.
- `waiting_with_something_pending_says_so`: el worker tiene un mensaje que lo nombra posterior a su `since`; la respuesta empieza por «Hay mensajes posteriores».
- `waiting_records_how_to_wake`: `anthill_wait{since:N, mentions_only:false}` deja `despertar: cualquiera` y `espera_desde: N`.
- `done_marks_the_anthill_finished_and_a_new_post_reopens_it`.
- `an_empty_or_huge_post_is_refused` y `a_flood_of_posts_is_refused` (31 mensajes seguidos: el 31 da `E16`).
- `a_killed_worker_cannot_use_the_board`: un worker con `guion` y `espera`, eliminado antes de publicar. Si su turno ya fue cancelado, comprueba al menos que el tablero no tiene mensajes suyos.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-engine
cargo test -p af-core-host --test host
```

## Hecho cuando

Los tests pasan y, con dos workers publicando a la vez, los `seq` del tablero son consecutivos y sin repetir.
