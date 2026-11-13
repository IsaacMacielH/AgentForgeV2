# Fase 32. Notas, todos y planes: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-32` |
| Función | Fila 20 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-32-conocimiento-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-32` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Dar a cada proyecto un espacio propio de notas, una lista de todos y planes en Markdown, guardado en el núcleo y compartido por todas sus conversaciones. Esta fase es el almacenamiento y sus órdenes; las herramientas para los agentes son OC-33 y el panel, OC-34.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-storage/src/lib.rs` | `MIGRATIONS`, `save_task`, `tasks`, `remove_task`: el patrón de una tabla `id` más `data` |
| `crates/af-core/src/model.rs` | El macro `id!`, `Tarea` como entidad guardada |
| `crates/af-core/src/ipc.rs` | `CommandResult`, `CoreEvent` |
| `crates/af-engine/src/lib.rs` | `Actor::handle`, `now_ms`, `next_id` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/notes-todos-plans.mdx` | Notas, todos y planes son del proyecto, no de una sesión; los agentes los leen y escriben con una herramienta |
| `packages/web/server/lib/project-context/runtime.js` | Almacén y operaciones |
| `packages/web/server/lib/project-context/plan-progress.js` | El progreso de un plan sale de su lista `## Steps` |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R5, R7.

**`crates/af-core/src/model.rs`:**

```rust
id!(
    /// Identificador de una nota, un todo o un plan.
    ConocimientoId,
);

/// Qué es una entrada del conocimiento de un proyecto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TipoConocimiento { Nota, Todo, Plan }

/// Una nota, un todo o un plan de un proyecto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Conocimiento {
    /// Vacío al crearla: lo pone el núcleo.
    pub id: ConocimientoId,
    /// El proyecto.
    pub espacio: EspacioId,
    /// Nota, todo o plan.
    pub tipo: TipoConocimiento,
    /// El título. En un todo, es el propio todo.
    pub titulo: String,
    /// El texto, en Markdown. Vacío en un todo.
    pub texto: String,
    /// Solo en un todo: si está hecho.
    #[serde(default)]
    pub hecho: bool,
    /// La CLI que la escribió. Sin valor, la escribió el usuario.
    #[serde(default)]
    pub agente: Option<String>,
    /// Cuándo se creó.
    #[ts(type = "number")]
    pub creado_ms: u64,
    /// Cuándo se cambió por última vez. Sirve para detectar que otro la cambió mientras se editaba.
    #[ts(type = "number")]
    pub actualizado_ms: u64,
}
```

**`crates/af-core/src/ipc.rs`:**

```rust
/// Las notas, todos y planes de un proyecto.
ListKnowledge { espacio: EspacioId },
/// Crea o cambia una entrada. Con `esperado_ms`, falla si la guardada tiene otra fecha de cambio.
SaveKnowledge { entrada: Conocimiento, #[serde(default)] esperado_ms: Option<u64> },
/// Borra una entrada.
RemoveKnowledge { id: ConocimientoId },
```

- Respuestas nuevas: `CommandResult::Knowledge { entradas: Vec<Conocimiento> }` (para `ListKnowledge`) y `CommandResult::KnowledgeSaved { entrada: Conocimiento }` (para `SaveKnowledge`).
- Evento `KnowledgeChanged { espacio: EspacioId }`: solo avisa; quien lo necesite vuelve a pedir la lista. **No** va en la instantánea.
- `PROTOCOL_VERSION` sube en 1.

**`crates/af-storage/src/lib.rs`**, migración nueva al final:

```sql
CREATE TABLE conocimiento (
    id TEXT PRIMARY KEY,
    espacio TEXT NOT NULL,
    data TEXT NOT NULL
) STRICT;
CREATE INDEX conocimiento_por_espacio ON conocimiento(espacio);
```

Métodos: `save_knowledge(&self, entrada: &Conocimiento) -> Result<()>`, `knowledge(&self, espacio: &EspacioId) -> Result<Vec<Conocimiento>>`, `knowledge_by_id(&self, id: &ConocimientoId) -> Result<Option<Conocimiento>>` y `remove_knowledge(&self, id: &ConocimientoId) -> Result<bool>`.

**Módulo nuevo `crates/af-engine/src/knowledge.rs`:**

```rust
const MAX_ENTRIES: usize = 500;
const MAX_TITLE_CHARS: usize = 200;
const MAX_TEXT_CHARS: usize = 200_000;

impl Actor {
    pub(crate) fn list_knowledge(&self, espacio: &EspacioId) -> CommandResult;
    /// `agente` es quien escribe: `None` para el usuario.
    pub(crate) fn save_knowledge(&mut self, entrada: Conocimiento, esperado_ms: Option<u64>, agente: Option<&str>) -> Result<Conocimiento, (ErrorCode, String)>;
    pub(crate) fn remove_knowledge(&mut self, id: &ConocimientoId) -> Result<EspacioId, (ErrorCode, String)>;
}
```

Las dos últimas devuelven `Result` porque OC-33 las llama desde las herramientas MCP. Los brazos de `handle` convierten a `CommandResult` (`KnowledgeSaved`, `Done` o `Error`).

**Reglas:**

1. `list_knowledge`: `NotFound` si el espacio no existe. Orden: por tipo (notas, todos, planes) y, dentro, las notas y los planes por `actualizado_ms` descendente y los todos por `creado_ms` ascendente.
2. `save_knowledge` con `id` vacío crea: `id` con `self.next_id("k")`, `creado_ms` y `actualizado_ms` con `now_ms()`, `agente` con el parámetro. `BadRequest` si el espacio no existe, si `titulo` recortado está vacío o pasa de `MAX_TITLE_CHARS`, si `texto` pasa de `MAX_TEXT_CHARS`, o si ese proyecto ya tiene `MAX_ENTRIES`.
3. Con `id` no vacío cambia: `NotFound` si no existe. **No se puede cambiar** `espacio`, `tipo`, `creado_ms` ni `agente` (se conservan los guardados, se ignore lo que venga). Si `esperado_ms` es `Some` y distinto del `actualizado_ms` guardado: `BadRequest` con el mensaje exacto «La entrada cambió mientras la editabas: vuelve a leerla.». Pone `actualizado_ms = now_ms()`.
4. Un todo guarda `texto` siempre vacío. En una nota o un plan, `hecho` se guarda siempre `false`.
5. Tras guardar o borrar, emite `KnowledgeChanged { espacio }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-32 -b task/OC-32-conocimiento-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-32
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-32` en `en_curso`, con `"rama": "task/OC-32-conocimiento-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-32: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** recetas R1 y R2 (pasos 1, 2 y 4): tipos, tres órdenes, dos respuestas y el evento. Brazos provisionales.
- **Aceptación:** compila; existen `ui/src/generated/Conocimiento.ts` y `TipoConocimiento.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. Almacenamiento

- **Archivos:** `crates/af-storage/src/lib.rs`.
- **Pasos:** receta R5 con la tabla y los cuatro métodos. Tests: guardar y listar por proyecto; dos proyectos no se mezclan; cambiar una entrada; borrar; reabrir la base.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-storage`

### Tarea 3. Las órdenes

- **Archivos:** crea `crates/af-engine/src/knowledge.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** las tres funciones con las reglas 1 a 5 y sus brazos en `handle`. `save_knowledge` desde `handle` pasa `agente: None`.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `knowledge_is_kept_per_project`: crea una nota, un todo y un plan; `ListKnowledge` los devuelve en ese orden con ids no vacíos; otro proyecto (otra carpeta) lista vacío; tras `core.restart()` siguen.
  2. `a_stale_edit_is_refused`: guarda una nota, cámbiala una vez, e intenta cambiarla otra vez con el `esperado_ms` antiguo: `BadRequest`; con el nuevo, pasa.
  3. `a_todo_is_checked_and_removed`: `hecho: true` se guarda; `RemoveKnowledge` lo quita; quitarlo otra vez da `NotFound`.
  4. `changes_are_announced`: tras `SaveKnowledge` llega un evento `KnowledgeChanged` con ese proyecto.
- **Aceptación:** los cuatro pasan.
- **Verificación:** `cargo test -p af-core-host --test host knowledge stale todo changes_are`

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
  3. En `docs/tracker.html`, pon `OC-32` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Las herramientas para los agentes (OC-33) y el panel (OC-34).
- Memoria automática de los agentes.
- Planes guardados como archivos en el repositorio.
- Dependencias entre todos, o todos colgados de un plan.
- Fijar una nota al contexto de una conversación.
- Reordenar todos a mano.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Un cambio borra el `agente` original | Regla 3: se conservan los campos guardados |
| El test 2 pasa siempre | El `actualizado_ms` no cambió porque dos guardados cayeron en el mismo milisegundo: si `now_ms()` no es mayor que el guardado, usa el guardado más 1 |
| La lista sale desordenada | Regla 1: el orden se calcula al listar, no depende de SQLite |

## Definición de hecho

- Notas, todos y planes se crean, cambian, listan y borran por proyecto, y sobreviven a un reinicio.
- Un cambio sobre una versión antigua se rechaza.
- Cada cambio se anuncia con un evento.
- Los tests de `af-storage` y los cuatro de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-32` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-32: cada proyecto guarda notas, todos y planes en el núcleo`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-32 de AgentForge V2: «Notas, todos y planes: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-32-conocimiento-nucleo.md

Reglas:
- Sigue las tareas de fase-32-conocimiento-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-32: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-32 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
