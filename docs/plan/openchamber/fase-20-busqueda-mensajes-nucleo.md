# Fase 20. Búsqueda en mensajes: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-20` |
| Función | Fila 14 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-20-busqueda-mensajes-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-20` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Guardar un índice de texto completo con lo que escribió el usuario y lo que respondió el agente, y una orden que lo busca. El buscador `Ctrl+K` lo usará en la fase OC-21. No se indexan la salida de las herramientas ni el razonamiento.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-storage/src/lib.rs` | `MIGRATIONS`, `save_message`, `messages_page`, `delete_conversation`, `setting`, `set_setting`, y el módulo `tests` |
| `crates/af-engine/src/lib.rs` | `send_message` (dónde se guarda el mensaje del usuario), `Engine::start`, `Actor::run` y `enum Message` |
| `crates/af-engine/src/writers.rs` | `complete_turn` (dónde queda cerrado el mensaje del agente) |
| `crates/af-engine/src/organize.rs` | `delete_conversation` y `forget_conversation` |
| `crates/af-core/src/model.rs` | `Mensaje`, `Parte::Text`, `Autor` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/message-search/DOCUMENTATION.md` | Qué se indexa (mensajes del usuario y respuestas; no herramientas), índice de trigramas, relleno inicial por tandas |
| `packages/web/server/lib/message-search/sqlite.js`, `indexer.js` | Tabla FTS y recorrido |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R5, R6, R7.

El SQLite que empaqueta `rusqlite` trae FTS5 (comprobado en el `build.rs` de `libsqlite3-sys`: `-DSQLITE_ENABLE_FTS5`).

**`crates/af-storage/src/lib.rs`**, migración nueva al final:

```sql
CREATE VIRTUAL TABLE mensajes_fts USING fts5(
    texto,
    conversacion UNINDEXED,
    mensaje UNINDEXED,
    autor UNINDEXED,
    tokenize = 'trigram remove_diacritics 1'
);
```

Una tabla virtual no lleva `STRICT`. **Plan B fijado:** si el test de la tarea 2 demuestra que este SQLite rechaza `remove_diacritics`, usa `tokenize = 'trigram'` y dilo en la nota del tracker. No hay más alternativas.

Métodos nuevos de `Storage`:

```rust
/// Sustituye lo indexado de un mensaje por `texto`. Con texto vacío, solo borra.
pub fn index_message(&self, conversation: &ConversacionId, message: &MensajeId, del_usuario: bool, texto: &str) -> Result<()>;
/// Quita del índice todo lo de una conversación.
pub fn unindex_conversation(&self, conversation: &ConversacionId) -> Result<()>;
/// Busca `query` como frase. Menos de 3 caracteres: lista vacía.
pub fn search_messages(&self, query: &str, limit: usize) -> Result<Vec<MessageHit>>;
/// Indexa hasta `max` mensajes aún sin indexar, por orden de antigüedad. Devuelve `true` si ya no queda ninguno.
pub fn backfill_index(&self, max: usize) -> Result<bool>;
```

- `search_messages`: `SELECT conversacion, mensaje, autor, snippet(mensajes_fts, 0, '', '', '…', 12) FROM mensajes_fts WHERE mensajes_fts MATCH ?1 ORDER BY rank LIMIT ?2`. El parámetro es la consulta **entre comillas dobles**, duplicando las comillas que traiga (`"` pasa a `""`), para que se busque como frase literal y no como sintaxis de FTS.
- `backfill_index` usa el ajuste `fts_hasta_n` (el `n` del último mensaje indexado, 0 si falta): lee de `mensajes` los de `n` mayor, los indexa con la función de texto de abajo, y guarda el nuevo `n`. Todo en una transacción por tanda.
- **Qué texto se indexa** (función pública `pub fn indexable_text(message: &Mensaje) -> String` en `af-storage`): las `Parte::Text` del mensaje unidas con un salto de línea. Nada más: ni `Thinking`, ni `ToolCall`, ni avisos.

**`crates/af-core/src/ipc.rs`:**

```rust
/// Un mensaje que contiene lo buscado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MessageHit {
    /// La conversación.
    pub conversation: ConversacionId,
    /// El mensaje.
    pub message: MensajeId,
    /// Si lo escribió el usuario.
    pub del_usuario: bool,
    /// Un trozo del texto alrededor de la coincidencia.
    pub fragmento: String,
}
```

- Orden `SearchMessages { query: String, limit: u32 }` y respuesta `CommandResult::MessageHits { hits: Vec<MessageHit> }`. `limit` se acota entre 1 y 50.
- `PROTOCOL_VERSION` sube en 1.

`MessageHit` vive en `af-core`; `af-storage` ya depende de `af-core`.

**`crates/af-engine`, módulo nuevo `message_search.rs`:**

```rust
const BACKFILL_CHUNK: usize = 200;

impl Actor {
    /// Indexa un mensaje si su conversación no es el hilo de un worker.
    pub(crate) fn index_message(&mut self, id: &ConversacionId, message: &Mensaje);
    /// `Command::SearchMessages`.
    pub(crate) fn search_messages(&mut self, query: &str, limit: u32) -> CommandResult;
    /// Una tanda del relleno inicial; si queda más, se vuelve a pedir a sí mismo.
    pub(crate) fn backfill_step(&mut self);
}
```

**Reglas:**

1. Se indexa en dos momentos: en `send_message`, justo después de `self.save_message(&id, &user)`; y en `complete_turn`, con el mensaje final del agente, justo después de `self.flush_turn(id)`. **No** en cada `save_message` del streaming.
2. Los hilos de worker (`conversacion.tarea.is_some()`) no se indexan.
3. Un fallo al indexar solo se registra (`tracing::warn!`): nunca hace fallar un turno.
4. `forget_conversation` (o donde se borre la conversación de la base) llama a `unindex_conversation`.
5. Relleno inicial: al final de `Engine::start`, `let _ = actor.messages.try_send(Message::IndexBackfill);`. Variante nueva `Message::IndexBackfill`, atendida en `Actor::run` con `self.backfill_step()`. `backfill_step` llama a `backfill_index(BACKFILL_CHUNK)`; si devuelve `false`, se reenvía `Message::IndexBackfill`. Así el relleno va por tandas y deja pasar otras órdenes entre medias.
6. `search_messages` antes hace `self.flush()` y descarta los resultados de conversaciones que ya no existen en `self.conversations`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-20 -b task/OC-20-busqueda-mensajes-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-20
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-20` en `en_curso`, con `"rama": "task/OC-20-busqueda-mensajes-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-20: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** receta R1: `MessageHit`, la orden y la respuesta. Brazo provisional en `handle`.
- **Aceptación:** compila; existe `ui/src/generated/MessageHit.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. El índice

- **Archivos:** `crates/af-storage/src/lib.rs`.
- **Pasos:** receta R5 con la tabla virtual, `indexable_text` y los cuatro métodos. Tests: indexar y encontrar por una palabra, por un trozo en medio de una palabra (`gurid` encuentra `seguridad`), sin distinguir mayúsculas ni acentos (`sesion` encuentra `Sesión`); una consulta de 2 caracteres da vacío; una consulta con comillas dobles o con `OR` no falla; reindexar un mensaje no lo duplica; `unindex_conversation` lo quita; `backfill_index` con 5 mensajes y `max` 2 necesita tres llamadas y devuelve `true` en la última; el razonamiento y la salida de una herramienta no se encuentran.
- **Aceptación:** tests en verde. Si falla solo el de acentos por `remove_diacritics`, aplica el plan B y marca ese test con el comentario `// Sin remove_diacritics: los acentos cuentan.` ajustando su expectativa.
- **Verificación:** `cargo test -p af-storage`

### Tarea 3. Indexar y buscar en el motor

- **Archivos:** crea `crates/af-engine/src/message_search.rs`; modifica `crates/af-engine/src/lib.rs`, `crates/af-engine/src/writers.rs`, `crates/af-engine/src/organize.rs`.
- **Pasos:** reglas 1 a 6.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `messages_are_found_by_what_was_said`: envía `la palabra zanahoria aparece`; `SearchMessages { query: "zanahoria" }` devuelve al menos dos resultados de esa conversación (el del usuario y la respuesta de `fake-agent`, que repite el texto), uno con `del_usuario: true`.
  2. `tool_output_is_not_searchable`: tras `tool`, buscar un texto que solo esté en la salida de la herramienta (mira en `fake-agent` qué devuelve `tool`) no da resultados.
  3. `a_deleted_conversation_leaves_the_index`: tras `DeleteConversation`, la búsqueda queda vacía.
  4. `the_index_survives_a_restart`: tras `core.restart()`, la misma búsqueda sigue devolviendo el mensaje.
- **Aceptación:** los cuatro pasan.
- **Verificación:** `cargo test -p af-core-host --test host search`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-20` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-21).
- Indexar razonamiento, herramientas, adjuntos o hilos de worker.
- Búsqueda por expresiones regulares, por fecha o por agente.
- Saltar al mensaje dentro de la conversación.
- Un ajuste para apagar el índice.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `no such tokenizer: trigram` | El SQLite empaquetado es anterior a 3.34. No debería pasar: detente y dilo |
| `fts5: syntax error near` | La consulta no se puso entre comillas dobles o no se duplicaron las suyas |
| El relleno bloquea el arranque | Se hizo en un bucle dentro de `Engine::start`. Va por mensajes al propio actor (regla 5) |
| La migración falla en una base ya existente | Editaste una migración antigua: la nueva va **al final** |
| Los resultados incluyen conversaciones borradas | Regla 6 |

## Definición de hecho

- El texto de los mensajes del usuario y de las respuestas se indexa al enviarse y al cerrar el turno.
- Las conversaciones que ya existían se indexan por tandas tras arrancar.
- `SearchMessages` encuentra por subcadena, sin distinguir mayúsculas.
- Los tests de `af-storage` y los cuatro de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-20` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-20: el núcleo indexa el texto de los mensajes en SQLite y lo busca`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-20 de AgentForge V2: «Búsqueda en mensajes: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-20-busqueda-mensajes-nucleo.md

Reglas:
- Sigue las tareas de fase-20-busqueda-mensajes-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-20: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-20 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
