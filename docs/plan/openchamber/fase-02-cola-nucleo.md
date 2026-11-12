# Fase 02. Cola de mensajes: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-02` |
| Función | Fila 2 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-02-cola-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-02` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

El núcleo acepta mensajes mientras una conversación tiene un turno en curso: los guarda en una cola por conversación, que sobrevive a cerrar la ventana y a reiniciar el núcleo, y entrega el primero cuando el turno termina bien. Esta fase no toca la interfaz: se prueba con `host.rs`.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/lib.rs` | `send_message` (rechaza con `TurnInProgress`), `Actor::run` (el `match` de `Message`), `enum Message`, `Engine::start` (dónde se cargan cosas al arrancar) |
| `crates/af-engine/src/writers.rs` | `complete_turn`: es donde acaba **todo** turno |
| `crates/af-engine/src/organize.rs` | `announce`: emite `ConversationChanged` de una conversación |
| `crates/af-engine/src/terminals.rs` | `tui_of`: si la conversación tiene su TUI abierta |
| `crates/af-core/src/ipc.rs` | `ConversationInfo`, `Command`, `TurnState`, el test `every_command_round_trips` |
| `crates/af-storage/src/lib.rs` | `MIGRATIONS` y cómo son los métodos de `Storage` |
| `crates/af-core-host/tests/host.rs` | El test `a_second_turn_at_once_is_rejected_and_cancelling_keeps_what_arrived` usa el guion `slow` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/message-queue/DOCUMENTATION.md` | La cola vive en el servidor, no en la interfaz; se entrega al quedar libre la sesión |
| `packages/web/server/lib/message-queue/runtime.js` | Estado, persistencia y bucle de entrega |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R5, R6, R7.

**`crates/af-core/src/model.rs`**, tipo nuevo:

```rust
/// Un mensaje del usuario que espera a que termine el turno en curso.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MensajeEnCola {
    /// Su identificador dentro de la cola.
    pub id: String,
    /// El texto, tal como se escribió.
    pub texto: String,
    /// Rutas de los adjuntos. Se leen al entregar, no al encolar.
    pub adjuntos: Vec<String>,
    /// Cuándo se encoló.
    #[ts(type = "number")]
    pub creado_ms: u64,
    /// Por qué no se pudo entregar la última vez, si falló.
    #[serde(default)]
    pub error: Option<String>,
}
```

**`crates/af-core/src/ipc.rs`:**

- `ConversationInfo` gana `#[serde(default)] pub en_cola: Vec<MensajeEnCola>`, con su `///`. Es la cola de esa conversación, en orden de entrega. Viaja en la instantánea y en cada `ConversationChanged`: **no hay evento nuevo**.
- Tres órdenes nuevas en `Command`:

```rust
/// Deja un mensaje en la cola de una conversación. Si no hay turno en curso, lo envía ya.
QueueMessage { conversation: ConversacionId, text: String, #[serde(default)] attachments: Vec<String> },
/// Quita un mensaje de la cola.
RemoveQueued { conversation: ConversacionId, id: String },
/// Entrega ya el primero de la cola. Sirve cuando el turno anterior falló o se canceló.
DeliverQueued { conversation: ConversacionId },
```

- `PROTOCOL_VERSION` sube en 1.

**`crates/af-storage/src/lib.rs`**, migración nueva al final:

```sql
CREATE TABLE mensajes_en_cola (
    n INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    conversacion TEXT NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
    data TEXT NOT NULL
) STRICT;
CREATE INDEX mensajes_en_cola_por_conversacion ON mensajes_en_cola(conversacion, n);
```

Métodos nuevos de `Storage`:

```rust
pub fn save_queued(&self, conversation: &ConversacionId, item: &MensajeEnCola) -> Result<()>;   // INSERT OR REPLACE por id; conserva su n si ya existía
pub fn remove_queued(&self, id: &str) -> Result<bool>;
pub fn queued(&self) -> Result<Vec<(ConversacionId, MensajeEnCola)>>;   // ORDER BY n
```

`save_queued` sobre un id que ya existe actualiza `data` con `UPDATE` (para guardar el `error`) y no cambia su posición.

**Módulo nuevo `crates/af-engine/src/message_queue.rs`** (declara `mod message_queue;` en `lib.rs`):

```rust
/// Cuántos mensajes caben en la cola de una conversación.
const MAX_QUEUED: usize = 20;

impl Actor {
    /// Al arrancar: lee las colas guardadas y las pone en cada `ConversationInfo`.
    pub(crate) fn load_queue(&mut self);
    /// `Command::QueueMessage`.
    pub(crate) async fn queue_message(&mut self, id: ConversacionId, text: String, attachments: Vec<String>) -> CommandResult;
    /// `Command::RemoveQueued`.
    pub(crate) fn remove_queued(&mut self, id: &ConversacionId, item: &str) -> CommandResult;
    /// `Command::DeliverQueued`.
    pub(crate) async fn deliver_queued_now(&mut self, id: ConversacionId) -> CommandResult;
    /// Tras un turno: si terminó bien y hay cola, pide la entrega con un mensaje al propio actor.
    pub(crate) fn schedule_delivery(&mut self, id: &ConversacionId, state: &TurnState);
    /// Atiende `Message::DeliverQueued`: entrega el primero si la conversación está libre.
    pub(crate) async fn deliver_queued(&mut self, id: ConversacionId, forced: bool);
}
```

Variante nueva en `enum Message` (`lib.rs`): `DeliverQueued { conversation: ConversacionId }`, atendida en `Actor::run` con `self.deliver_queued(conversation, false).await`.

**Reglas, todas obligatorias:**

1. `queue_message` rechaza con `BadRequest` un mensaje sin texto y sin adjuntos; con `NotFound` una conversación que no existe; con `BadRequest` («el hilo de un worker es de solo lectura») una conversación con `conversacion.tarea.is_some()`; con `TurnInProgress` si `self.tui_of(&id).is_some()` (mismo texto que `send_message`); con `BadRequest` («la cola está llena») si ya hay `MAX_QUEUED`.
2. Si la conversación **no** está ocupada (`!turn.is_busy()`) y su estado no es `WaitingDecision`, `queue_message` no encola: llama a `self.send_message(id, text, attachments).await` y devuelve su resultado. Así no hay carrera entre la interfaz y el final del turno.
3. Si está ocupada, crea el `MensajeEnCola` (`id` con `self.next_id("q")`), lo guarda con `save_queued`, lo añade a `state.info.en_cola`, emite `ConversationChanged` y devuelve `Done`.
4. `schedule_delivery` se llama **al final de `complete_turn`**, después de `self.after_turn(...)`. Solo actúa si `state` es `TurnState::Idle` y la cola no está vacía: `let _ = self.messages.try_send(Message::DeliverQueued { conversation: id.clone() });`. Con cualquier otro estado final (fallo, cancelación, esperando decisión) la cola **se queda quieta**.
5. `deliver_queued(id, forced)` no hace nada si la cola está vacía, si la conversación está ocupada (por ejemplo, el orquestador ya despertó con otro turno), si su TUI está abierta, o si su estado es `WaitingDecision`. Con `forced == false` exige además `TurnState::Idle`. Si pasa: saca el primero (memoria y `remove_queued`), emite `ConversationChanged` y llama a `self.send_message(id, texto, adjuntos).await`.
6. Si ese `send_message` devuelve `CommandResult::Error { message, .. }`, el mensaje **vuelve al principio de la cola** con `error: Some(message)`, se guarda y se emite `ConversationChanged`. No se intenta el siguiente.
7. `deliver_queued_now` valida que la conversación existe y llama a `deliver_queued(id, true)`; devuelve `Done`.
8. Cancelar un turno (`cancel_turn`) y `StopAll` **no** vacían la cola.
9. Borrar la conversación borra su cola: lo hace el `ON DELETE CASCADE`.
10. Al arrancar no se entrega nada solo: un turno que estaba en curso queda `Interrupted`, y la cola espera a `DeliverQueued`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-02 -b task/OC-02-cola-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-02
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-02` en `en_curso`, con `"rama": "task/OC-02-cola-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-02: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`.
- **Pasos:**
  1. Añade `MensajeEnCola` y el campo `en_cola` de `ConversationInfo`.
  2. Añade las tres órdenes (receta R1, pasos 1 a 4) y sus ejemplos en `every_command_round_trips`.
  3. Arregla cada sitio que construye un `ConversationInfo` (el compilador los señala: `create_conversation`, `delegate` en `orchestration.rs`, `conversations` en `af-storage`, tests): pon `en_cola: Vec::new()`.
  4. En `Actor::handle` añade, de momento, los tres brazos devolviendo `internal("sin implementar")`. Se sustituyen en las tareas 3 y 4.
- **Aceptación:** el workspace compila; `ui/src/generated/MensajeEnCola.ts` existe y `ConversationInfo.ts` tiene `en_cola`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine -p af-storage`

### Tarea 2. Almacenamiento

- **Archivos:** `crates/af-storage/src/lib.rs`.
- **Pasos:** receta R5 con la tabla y los tres métodos del diseño. Tests: guardar dos y leerlos en orden; `save_queued` de un id existente cambia `data` y no el orden; `remove_queued` devuelve `false` si no estaba; borrar la conversación borra su cola; reabrir la base conserva la cola.
- **Aceptación:** los tests nuevos pasan.
- **Verificación:** `cargo test -p af-storage`

### Tarea 3. Encolar, quitar y cargar

- **Archivos:** crea `crates/af-engine/src/message_queue.rs`; modifica `crates/af-engine/src/lib.rs` y `crates/af-engine/src/organize.rs`.
- **Pasos:**
  1. Haz `announce` de `organize.rs` `pub(crate)`.
  2. Escribe `load_queue`, `queue_message` y `remove_queued` (reglas 1 a 3). `remove_queued` devuelve `NotFound` si el id no está en esa conversación.
  3. Llama a `actor.load_queue();` en `Engine::start`, después de `actor.load_tasks();`.
  4. Conecta `QueueMessage` y `RemoveQueued` en `Actor::handle`.
- **Aceptación:** `cargo clippy -p af-engine --all-targets -- -D warnings` sin avisos.
- **Verificación:** `cargo test -p af-engine`

### Tarea 4. Entregar

- **Archivos:** `crates/af-engine/src/message_queue.rs`, `crates/af-engine/src/lib.rs`, `crates/af-engine/src/writers.rs`.
- **Pasos:**
  1. Añade `Message::DeliverQueued` y su brazo en `Actor::run` (receta R6).
  2. Escribe `schedule_delivery`, `deliver_queued` y `deliver_queued_now` (reglas 4 a 7).
  3. En `complete_turn`, como última línea, `self.schedule_delivery(id, &state);`. Ojo: `state` se mueve antes en esa función; clónalo donde haga falta.
  4. Conecta `DeliverQueued` en `Actor::handle`.
- **Aceptación:** compila sin avisos.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 5. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** añade al final cuatro tests (receta R7). En todos, tras `client.say(&id, "slow")`, encola con `client.call(Command::QueueMessage { … })`.
  1. `queued_messages_are_delivered_in_order_when_the_turn_ends`: encola `segundo` y `tercero`; la instantánea muestra `en_cola.len() == 2`; espera (sondeando `client.messages`, con `PATIENCE`) a que haya 6 mensajes y la cola esté vacía; los de usuario son `slow`, `segundo`, `tercero` en ese orden.
  2. `a_queued_message_can_be_removed`: encola uno, lo quita con `RemoveQueued`, espera al final del turno y comprueba que hay 2 mensajes y ninguno más tras 500 ms.
  3. `a_cancelled_turn_holds_the_queue_until_asked`: encola `despues`, cancela el turno, espera `TurnState::Cancelled`, comprueba que la cola sigue con 1; llama a `DeliverQueued` y espera a que `despues` aparezca como mensaje de usuario.
  4. `the_queue_survives_a_restart`: encola uno, `drop(client)`, mata y reinicia el núcleo como hace `killing_the_core_in_mid_turn_is_reported_and_the_next_turn_resumes`, y comprueba en la instantánea nueva que `en_cola` conserva el mensaje y que no se ha entregado.
  5. Añade además un caso a un test nuevo `queueing_on_an_idle_conversation_sends_at_once`: sin turno en curso, `QueueMessage` devuelve `Done`, la cola queda vacía y el turno empieza.
- **Aceptación:** los cinco pasan tres veces seguidas.
- **Verificación:** `cargo test -p af-core-host --test host queue` (tres veces)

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
  3. En `docs/tracker.html`, pon `OC-02` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz: es la fase OC-03.
- Editar un mensaje en cola (la interfaz lo hará quitándolo y devolviendo el texto al campo).
- Encolar mensajes hacia un worker o `send_message_to_task`.
- Reordenar la cola.
- Entregar automáticamente tras un turno fallido o cancelado.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `use of moved value: state` en `complete_turn` | `state` se consume en `set_turn`. Guarda `let ended = state.clone();` al principio y pásalo a `schedule_delivery` |
| El test 1 ve 4 mensajes y se queda esperando | `schedule_delivery` se llamó antes de `release_writers`, o comprueba `is_busy()` cuando aún no se ha puesto `Idle`. Debe ser la última línea de `complete_turn` |
| `deliver_queued` no compila por préstamos de `self.conversations` | Saca el elemento a una variable y suelta el préstamo antes de `self.send_message(...).await` |
| Un orquestador entrega la cola y pierde su despertar | El orden es el del diseño: `after_turn` primero. Si el despertar pidió turno, `deliver_queued` ve la conversación ocupada y no hace nada; se reintenta al acabar ese turno |
| Falla un script de `e2e/` con «versión del protocolo» | Receta R1, paso 8 |

## Definición de hecho

- Un mensaje enviado con un turno en curso se guarda, se ve en `ConversationInfo.en_cola` y se entrega solo al terminar bien el turno, en orden.
- La cola sobrevive a reiniciar el núcleo y no se entrega sola tras un fallo, una cancelación o un reinicio.
- `send_message` no ha cambiado de comportamiento.
- Los cinco tests de `host.rs` pasan tres veces seguidas.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-02` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-02: el núcleo guarda en cola los mensajes enviados con un turno en curso y los entrega al terminar`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-02 de AgentForge V2: «Cola de mensajes: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-02-cola-nucleo.md

Reglas:
- Sigue las tareas de fase-02-cola-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-02: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-02 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
