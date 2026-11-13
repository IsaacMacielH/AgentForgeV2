# Fase 29. Multi-run: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-29` |
| Función | Fila 19 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-29-multirun-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-29` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Lanzar un mismo encargo a entre dos y cinco agentes o modelos a la vez. Cada uno trabaja en una conversación propia (un «carril») y, si se pide aislamiento, en un worktree propio, para que no se pisen. Todos los carriles forman un grupo. La interfaz llega en OC-30 y OC-31.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/orchestration.rs` | `delegate`: cómo se crea una conversación hija con raíces copiadas; `prepare_worktree` y `worktree_ready`: crear un worktree fuera del actor |
| `crates/af-engine/src/writers.rs` | `worktree_of`, `move_root`, y la cola de escritores (`drain_queue`): dos turnos que escriben en la misma carpeta no corren a la vez |
| `crates/af-engine/src/lib.rs` | `create_conversation`, `send_message`, `enum Message`, `Actor::run` |
| `crates/af-engine/src/organize.rs` | `set_archived`, `delete_conversation`, `forget_conversation` |
| `crates/af-engine/src/roles.rs` | El patrón de un ajuste global (receta R4) |
| `crates/af-core/src/model.rs` | `Conversacion`, `Raiz`, el macro `id!` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/multirun/DOCUMENTATION.md` | Un multi-run es un encargo enviado a varios modelos; cada carril es su propia sesión, normalmente en su worktree; el fallo de un carril no tumba a los demás |
| `packages/ui/src/lib/multirun/launcher.ts`, `runs.ts`, `keep.ts` | Lanzar, agrupar y conservar uno |
| `packages/docs/content/docs/multi-run.mdx` | Qué ve el usuario; hasta cinco modelos |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R3, R4, R6, R7.

**`crates/af-core/src/model.rs`:**

```rust
id!(
    /// Identificador de un grupo de carriles.
    GrupoId,
);

/// Un carril de un multi-run: una conversación con su agente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Carril {
    /// Su conversación.
    pub conversacion: ConversacionId,
    /// La CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
    /// Por qué no llegó a empezar, si falló al prepararse.
    #[serde(default)]
    pub error: Option<String>,
}

/// Un mismo encargo lanzado a varios agentes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GrupoParalelo {
    /// Su identificador.
    pub id: GrupoId,
    /// El proyecto.
    pub espacio: EspacioId,
    /// El título, sacado del encargo.
    pub titulo: String,
    /// El encargo, tal como se escribió.
    pub encargo: String,
    /// Los carriles, en el orden en que se pidieron.
    pub carriles: Vec<Carril>,
    /// Si cada carril trabaja en su worktree.
    pub aislado: bool,
    /// Cuándo se lanzó.
    #[ts(type = "number")]
    pub creado_ms: u64,
}

/// Lo que se pide para un carril.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CarrilPedido {
    /// La CLI.
    pub agente: String,
    /// El modelo.
    pub modelo: Option<String>,
    /// El esfuerzo.
    pub esfuerzo: Option<String>,
}
```

`Conversacion` gana `#[serde(default)] pub grupo: Option<GrupoId>`.

**`crates/af-core/src/ipc.rs`:**

- `StartMultiRun { conversation: ConversacionId, text: String, carriles: Vec<CarrilPedido>, aislar: bool }`, que responde con la variante nueva `CommandResult::MultiRun { grupo: GrupoParalelo }`. `conversation` es la conversación de origen: da el proyecto, las carpetas y el modo de permisos.
- `KeepLane { grupo: GrupoId, conversation: ConversacionId }` y `DiscardMultiRun { grupo: GrupoId }`.
- Evento `MultiRunsChanged { grupos: Vec<GrupoParalelo> }` y campo `Snapshot.grupos`.
- `PROTOCOL_VERSION` sube en 1.

**Módulo nuevo `crates/af-engine/src/multirun.rs`:**

```rust
const GROUPS_KEY: &str = "grupos_paralelos";
const MIN_LANES: usize = 2;
const MAX_LANES: usize = 5;

impl Actor {
    pub(crate) fn load_multiruns(&mut self);
    pub(crate) async fn start_multirun(&mut self, origin: &ConversacionId, text: String, lanes: Vec<CarrilPedido>, isolate: bool) -> CommandResult;
    /// Atiende `Message::LaneReady`: el worktree de un carril está, o falló.
    pub(crate) async fn lane_ready(&mut self, grupo: GrupoId, conversation: ConversacionId, result: Result<Vec<(RaizId, String)>, String>);
    pub(crate) fn keep_lane(&mut self, grupo: &GrupoId, keep: &ConversacionId) -> CommandResult;
    pub(crate) fn discard_multirun(&mut self, grupo: &GrupoId) -> CommandResult;
    /// Una conversación se borró: sale de su grupo. Un grupo con menos de dos carriles se disuelve.
    pub(crate) fn forget_lane(&mut self, conversation: &ConversacionId);
    fn save_multiruns(&mut self);   // write_json + emit MultiRunsChanged
}
```

Campo nuevo en `Actor`: `multiruns: Vec<GrupoParalelo>`. Variante nueva de `Message`: `LaneReady { grupo: GrupoId, conversation: ConversacionId, result: Result<Vec<(RaizId, String)>, String> }` (cada par es una raíz y la ruta de su worktree).

**Reglas de `start_multirun`:**

1. `NotFound` si la conversación de origen no existe. `BadRequest` si es un worker, si `text` recortado está vacío, si hay menos de `MIN_LANES` o más de `MAX_LANES` carriles, si algún `agente` no está en el registro, o si `isolate` es `true` y alguna carpeta de origen no tiene Git («Aislar necesita Git en todas las carpetas.»).
2. Crea el grupo: `id` con `self.next_id("g")`, `titulo` con `title_from(&text)`.
3. Por cada carril, crea una conversación como hace `delegate` con un worker, **pero sin tarea**: mismo `espacio`; `titulo` igual al del grupo; `raices` copiadas de la de origen con ids nuevos (`self.next_id("r")`) y `origen: OrigenRaiz::Dialogo`; `forma_trabajo: Directo`; `agente`, `modelo` y `esfuerzo` del carril; `grupo: Some(id)`; `tarea: None`. El modo de permisos es el de origen, salvo que sea `AccesoTotal`: entonces `AceptarEdiciones` (Q7: el acceso total se confirma en cada conversación y no se hereda). Guarda cada conversación y emite `ConversationChanged`.
4. Guarda el grupo (`save_multiruns`) **antes** de lanzar nada.
5. **Sin aislar:** por cada carril, `self.send_message(conversacion, text.clone(), Vec::new()).await`. Si devuelve error, se anota en `Carril.error` y se sigue con los demás. Los carriles que escriben en la misma carpeta **esperan su turno** en la cola de escritores que ya existe: es lo correcto, y la interfaz lo dirá.
6. **Aislando:** por cada carril, fuera del actor (R6), crea un worktree por cada raíz con `worktree_of(git, carpeta, rama)`, donde `carpeta` es `<raíz>.worktrees\<nombre>` y `rama` es `agentforge/<nombre>`, con `nombre = self.next_id("w")` calculado dentro del actor antes de lanzar la tarea. Vuelve con `Message::LaneReady`.
7. `lane_ready` con `Ok(pares)`: cambia la ruta de cada raíz con `move_root` (hazla `pub(crate)`), añade al primer mensaje un aviso como el de `use_worktree` y llama a `send_message`. Con `Err(mensaje)`: anota `Carril.error`, guarda el grupo y **no** envía nada a ese carril. Los demás siguen.
8. Devuelve `CommandResult::MultiRun { grupo }` con el grupo tal como quedó tras el paso 5 o tras lanzar las tareas del paso 6.

**Reglas de `keep_lane`:** `NotFound` si el grupo no existe o `keep` no es uno de sus carriles. Archiva las conversaciones de los **otros** carriles con `self.set_archived(&otra, true)`; si alguna no se puede archivar (tiene un turno en curso), devuelve ese error **sin** cambiar nada más. Si todas se archivan: quita `grupo` de las conversaciones de todos los carriles (con `announce`), borra el grupo y guarda. **Los worktrees de los carriles descartados no se borran:** pueden tener cambios.

**`discard_multirun`:** igual, archivando todos los carriles.

**`forget_lane`** se llama desde `forget_conversation`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-29 -b task/OC-29-multirun-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-29
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-29` en `en_curso`, con `"rama": "task/OC-29-multirun-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-29: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`, y las construcciones de `Conversacion` que señale el compilador (`grupo: None`).
- **Pasos:** recetas R1 y R2 (pasos 1 a 4); campo `multiruns` en el `Actor` y `grupos` en la instantánea; brazos provisionales.
- **Aceptación:** compila; existen `ui/src/generated/GrupoParalelo.ts`, `Carril.ts` y `CarrilPedido.ts`.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Lanzar sin aislar

- **Archivos:** crea `crates/af-engine/src/multirun.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** `load_multiruns` (en `Engine::start`), `save_multiruns` y `start_multirun` con las reglas 1 a 5 y 8. Extrae la validación del paso 1 a una función pura y pruébala con tests unitarios (1 carril, 6 carriles, texto vacío).
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine multirun`

### Tarea 3. Aislar en worktrees

- **Archivos:** `crates/af-engine/src/multirun.rs`, `crates/af-engine/src/lib.rs`, `crates/af-engine/src/writers.rs`.
- **Pasos:** reglas 6 y 7: `Message::LaneReady`, su brazo en `Actor::run` y `lane_ready`.
- **Aceptación:** sin avisos de clippy.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 4. Conservar y descartar

- **Archivos:** `crates/af-engine/src/multirun.rs`, `crates/af-engine/src/organize.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** `keep_lane`, `discard_multirun`, `forget_lane` y su llamada desde `forget_conversation`. Conecta las órdenes.
- **Aceptación:** los tests de `af-engine` pasan.
- **Verificación:** `cargo test -p af-engine`

### Tarea 5. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** mira cómo otros tests preparan una carpeta con Git (busca `git init` o los de worktrees).
  1. `a_multirun_gives_each_agent_its_own_conversation`: sin Git, dos carriles (`claude` y `codex`), sin aislar; la respuesta trae un grupo con dos carriles; las dos conversaciones tienen `grupo` y el mensaje del usuario con el encargo; las dos acaban `Idle`.
  2. `isolated_lanes_work_in_their_own_worktrees`: con Git, `aislar: true`; cada conversación tiene como primera raíz una carpeta distinta que contiene `.worktrees`; las dos acaban `Idle`.
  3. `isolation_needs_git_and_lanes_are_bounded`: sin Git, `aislar: true` da `BadRequest`; un carril y seis carriles dan `BadRequest`.
  4. `keeping_one_lane_archives_the_others_and_dissolves_the_group`: tras terminar, `KeepLane`; el carril conservado no está archivado y no tiene `grupo`; el otro está archivado; la instantánea no tiene grupos.
  5. `a_multirun_survives_a_restart`: el grupo sigue en la instantánea tras `core.restart()`.
- **Aceptación:** los cinco pasan.
- **Verificación:** `cargo test -p af-core-host --test host multirun lane`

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
  3. En `docs/tracker.html`, pon `OC-29` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-30 y OC-31) y la fusión de resultados (OC-59).
- Borrar los worktrees de los carriles descartados.
- Adjuntos en el encargo.
- Varias variantes del encargo en un mismo grupo.
- Carriles con roles u orquestación.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Sin aislar, el segundo carril queda «en cola» | Es correcto: los dos escriben en la misma carpeta y hay un escritor por carpeta (Q18). En modo Solo lectura corren a la vez |
| `send_message` no se puede llamar desde `lane_ready` | `lane_ready` debe ser `async` y su brazo en `Actor::run` llevar `.await` |
| El worktree se crea sin los cambios sin confirmar | Es así por diseño; el aviso del primer mensaje lo dice, como en `use_worktree` |
| Dos carriles reciben el mismo nombre de worktree | `next_id("w")` se llamó una vez fuera del bucle |
| El grupo desaparece al reiniciar | Falta `load_multiruns` en `Engine::start` |

## Definición de hecho

- `StartMultiRun` crea el grupo y una conversación por carril, y envía el encargo a todas.
- Con aislamiento, cada carril trabaja en su worktree; el fallo de uno no detiene a los demás.
- Conservar un carril archiva los demás y disuelve el grupo, sin borrar worktrees.
- Los tests unitarios y los cinco de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-29` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-29: el núcleo lanza el mismo encargo a varios agentes, cada uno en su conversación y, si se pide, en su worktree`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-29 de AgentForge V2: «Multi-run: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-29-multirun-nucleo.md

Reglas:
- Sigue las tareas de fase-29-multirun-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-29: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-29 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
