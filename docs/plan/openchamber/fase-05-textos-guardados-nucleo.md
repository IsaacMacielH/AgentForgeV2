# Fase 05. Comandos y snippets: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-05` |
| Función | Filas 4 y 10 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-05-textos-guardados-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-05` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

El núcleo guarda «textos guardados» de dos tipos, comandos (`/nombre`) y snippets (`#nombre`), globales o de un proyecto, y al recibir un mensaje que empieza por `/nombre` manda a la CLI el texto del comando con sus argumentos. El transcript sigue mostrando lo que escribió el usuario. Vale igual para las cuatro CLIs, porque la expansión ocurre en AgentForge.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/roles.rs` | El patrón completo de un ajuste global: constante de clave, `load_roles`, `save_role`, `remove_role`, `emit_roles`, `read_json` y `write_json` |
| `crates/af-engine/src/lib.rs` | `send_message`: dónde se crea la `Parte::Text` del usuario y dónde se compone `prompt`; `Actor::snapshot`; `Engine::start` |
| `crates/af-core/src/model.rs` | El macro `id!` y `struct Rol` como ejemplo de entidad con `TS` |
| `crates/af-core/src/ipc.rs` | `SaveRole`, `RemoveRole`, `RolesChanged` y el campo `roles` de `Snapshot` |
| `crates/fake-agent/src/claude.rs` | La función `run`: el guion `tool` se activa con la palabra `tool` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/chat-input.mdx`, apartados «Commands» y «Snippets» | Un comando es un prompt guardado con `$ARGUMENTS`; un snippet es texto que se inserta |
| `packages/ui/src/stores/useCommandsStore.ts`, `useSnippetsStore.ts` | Nombre, descripción, texto y ámbito personal o de proyecto |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R4, R7.

**`crates/af-core/src/model.rs`:**

```rust
id!(
    /// Identificador de un texto guardado.
    TextoGuardadoId,
);

/// Qué es un texto guardado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TipoTexto {
    /// Se invoca con `/nombre` al principio del mensaje y se expande en el núcleo.
    Comando,
    /// Se inserta con `#nombre` y se expande en la interfaz.
    Snippet,
}

/// Un comando o un snippet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TextoGuardado {
    /// Vacío al crearlo: lo pone el núcleo.
    pub id: TextoGuardadoId,
    /// Comando o snippet.
    pub tipo: TipoTexto,
    /// Lo que se escribe tras `/` o `#`. Minúsculas, cifras y guiones; de 1 a 32 caracteres.
    pub nombre: String,
    /// Para qué sirve. Se ve en el selector.
    pub descripcion: String,
    /// El texto. En un comando, `$ARGUMENTS` se sustituye por lo escrito detrás del nombre.
    pub texto: String,
    /// El proyecto al que pertenece. Sin valor, vale en todos.
    #[serde(default)]
    pub espacio: Option<EspacioId>,
}
```

Añade `TextoGuardadoId` al `id!` que ya existe; no escribas un segundo macro.

**`crates/af-core/src/ipc.rs`:**

- Órdenes: `SaveSavedText { texto: TextoGuardado }` y `RemoveSavedText { id: TextoGuardadoId }`.
- Evento: `SavedTextsChanged { textos: Vec<TextoGuardado> }`.
- `Snapshot` gana `pub textos: Vec<TextoGuardado>`.
- `PROTOCOL_VERSION` sube en 1.

**Módulo nuevo `crates/af-engine/src/saved_texts.rs`:**

```rust
const SAVED_TEXTS_KEY: &str = "textos_guardados";
const MAX_SAVED_TEXTS: usize = 200;
const MAX_TEXT_CHARS: usize = 20_000;

/// Si `name` vale como nombre: de 1 a 32 caracteres, solo `a-z`, `0-9` y `-`, y no empieza por `-`.
pub(crate) fn valid_name(name: &str) -> bool;

/// El comando que corresponde a `text` en ese proyecto, ya expandido. `None` si `text` no empieza por
/// `/nombre` de un comando conocido.
pub(crate) fn expand_command(list: &[TextoGuardado], espacio: &EspacioId, text: &str) -> Option<String>;

impl Actor {
    pub(crate) fn load_saved_texts(&mut self);
    pub(crate) fn save_saved_text(&mut self, texto: TextoGuardado) -> CommandResult;
    pub(crate) fn remove_saved_text(&mut self, id: &TextoGuardadoId) -> CommandResult;
}
```

Campo nuevo en `struct Actor`: `saved_texts: Vec<TextoGuardado>`.

**Reglas de `save_saved_text`:** `BadRequest` si `valid_name` falla, si `texto` está vacío o pasa de `MAX_TEXT_CHARS`, si `espacio` nombra un proyecto que no existe, o si ya hay otro del mismo `tipo`, mismo `nombre` y mismo `espacio`. Con `id` vacío crea uno (`self.next_id("x")`); con `id` conocido lo sustituye; con `id` desconocido, `NotFound`. Tope de `MAX_SAVED_TEXTS`. Guarda con `write_json`, emite `SavedTextsChanged` y devuelve `Done`.

**Reglas de `expand_command`:**

1. `text` debe empezar por `/`. El nombre es lo que sigue hasta el primer espacio, tabulador, salto de línea o el final.
2. Busca un `TextoGuardado` con `tipo == Comando` y ese `nombre`: primero uno con `espacio == Some(espacio)`, después uno con `espacio == None`. Si no hay, devuelve `None`.
3. Los argumentos son el resto de `text`, sin espacios al principio ni al final.
4. Si el texto del comando contiene `$ARGUMENTS`, sustituye **todas** sus apariciones por los argumentos.
5. Si no lo contiene y hay argumentos, añade al final dos saltos de línea y los argumentos.

**Cambio en `send_message` (`lib.rs`):** justo antes de `let parts = self.add_mentioned_roots(...)`, calcula

```rust
let espacio = /* el espacio de la conversación */;
let expanded = saved_texts::expand_command(&self.saved_texts, &espacio, &text);
let sent = expanded.unwrap_or_else(|| text.clone());
```

y usa `sent` en lugar de `text` en `add_mentioned_roots` y al componer `prompt`. La `Parte::Text` del mensaje del usuario y el título de la conversación **siguen usando `text`**, lo que se escribió.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-05 -b task/OC-05-textos-guardados-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-05
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-05` en `en_curso`, con `"rama": "task/OC-05-textos-guardados-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-05: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** receta R1 (dos órdenes) y R2 pasos 1 y 3 (evento y campo de `Snapshot`). En `Actor::snapshot` rellena `textos` con `self.saved_texts.clone()`; añade el campo al `Actor` e inicialízalo vacío en `Engine::start`. En `Actor::handle`, los dos brazos devuelven de momento `internal("sin implementar")`.
- **Aceptación:** compila y existen `ui/src/generated/TextoGuardado.ts` y `TipoTexto.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. Guardar y borrar

- **Archivos:** crea `crates/af-engine/src/saved_texts.rs`; modifica `crates/af-engine/src/lib.rs` y `crates/af-engine/src/roles.rs`.
- **Pasos:**
  1. Haz `read_json` y `write_json` de `roles.rs` `pub(crate)`.
  2. Escribe `valid_name`, `load_saved_texts`, `save_saved_text` y `remove_saved_text`.
  3. Llama a `actor.load_saved_texts();` en `Engine::start` junto a `actor.load_roles();` y conecta las dos órdenes en `Actor::handle`.
  4. Tests unitarios en el módulo: `valid_name` acepta `revisar`, `a1`, `mi-comando` y rechaza vacío, `-x`, `Mayus`, `con espacio`, 33 caracteres.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine saved_texts`

### Tarea 3. Expandir al enviar

- **Archivos:** `crates/af-engine/src/saved_texts.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:**
  1. Escribe `expand_command` con las cinco reglas.
  2. Tests unitarios: sin `/` → `None`; nombre desconocido → `None`; `$ARGUMENTS` dos veces → dos sustituciones; sin `$ARGUMENTS` y con argumentos → se añaden al final; sin argumentos → el texto tal cual; uno del proyecto gana a uno global del mismo nombre; un snippet con ese nombre no cuenta.
  3. Aplica el cambio de `send_message` del diseño.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine saved_texts`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** tres tests (receta R7):
  1. `saved_texts_are_kept_and_validated`: guarda un comando y un snippet; la instantánea los trae; un nombre inválido y un duplicado dan `BadRequest`; tras `core.restart()` siguen ahí; `RemoveSavedText` los quita.
  2. `a_slash_command_reaches_the_cli_expanded_and_the_transcript_keeps_what_was_typed`: guarda el comando `usa` con texto `tool $ARGUMENTS`; envía `/usa ya`; al terminar, el mensaje del usuario tiene el texto `/usa ya` y el del agente tiene una `Parte::ToolCall` (la palabra `tool` solo está en la expansión).
  3. `an_unknown_slash_is_sent_as_typed`: envía `/nada`; el turno termina `Idle` y el mensaje del usuario es `/nada`.
- **Aceptación:** los tres pasan.
- **Verificación:** `cargo test -p af-core-host --test host saved_texts slash`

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
  3. En `docs/tracker.html`, pon `OC-05` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz: Ajustes y los selectores `/` y `#` son las fases OC-06 y OC-07.
- Ejecutar comandos de shell dentro de un comando (`` !`comando` ``) o incluir archivos (`@archivo`): Q23.
- Leer comandos de archivos del repositorio.
- Fijar agente o modelo por comando.
- Expandir snippets en el núcleo: se expanden en la interfaz al insertarlos.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `read_json` es privado | Paso 1 de la tarea 2 |
| El test 2 no encuentra la `ToolCall` | Se compuso `prompt` con `text` y no con `sent`, o la expansión se calculó después |
| El título de la conversación sale expandido | `title_from` debe seguir recibiendo `text` |
| `no rule expected` al añadir al macro `id!` | Cada entrada lleva su `///` delante y termina en coma |

## Definición de hecho

- Se pueden guardar, cambiar y borrar comandos y snippets, globales o de un proyecto, y sobreviven a un reinicio.
- `/nombre argumentos` llega a la CLI expandido y el transcript muestra lo escrito.
- Un `/` que no es un comando conocido se envía tal cual.
- Los tests unitarios y los tres de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-05` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-05: el núcleo guarda comandos y snippets, y expande un comando / antes de lanzar el turno`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-05 de AgentForge V2: «Comandos y snippets: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-05-textos-guardados-nucleo.md

Reglas:
- Sigue las tareas de fase-05-textos-guardados-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-05: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-05 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
