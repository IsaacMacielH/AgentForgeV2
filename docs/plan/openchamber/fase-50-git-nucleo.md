# Fase 50. Panel de Git: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-50` |
| Función | Fila 26 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-50-git-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-50` |
| Depende de | OC-49 (Panel de Git: estado, preparar y confirmar en af-workspace) |
| Toca | núcleo (Rust) |

## Objetivo

Exponer por el protocolo las operaciones de Git de OC-49, siempre sobre una carpeta de una conversación, y con una guarda: no se cambia un repositorio mientras un agente está escribiendo en él.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-49` (Panel de Git: estado, preparar y confirmar en af-workspace, `docs/plan/openchamber/fase-49-git-cambios-workspace.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/changes.rs`, `branches.rs` | Los métodos de `Git` de OC-49 y OC-35 |
| `crates/af-engine/src/viewer.rs` | `root_of`, `inside_root`, `diff_job` y `run_diff`: preparar el trabajo dentro del actor y esperar a Git fuera de su estado |
| `crates/af-engine/src/lib.rs` | El brazo `Command::GetDiff` de `handle` |
| `crates/af-engine/src/roots.rs` | `git_at` |
| `crates/af-engine/src/writers.rs` | `self.writers` (quién escribe en cada carpeta) y `overlap` |
| `crates/af-core/src/ipc.rs` | `GetDiff` y `CommandResult::Diff` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/git/routes.js` | Una ruta por operación, siempre sobre un directorio conocido |
| `packages/ui/src/stores/useGitStore.ts` | Lo que la interfaz pide |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R7.

**`crates/af-core/src/ipc.rs`.** Una sola orden con la operación dentro, para no añadir once variantes a `Command`:

```rust
/// Una operación de Git sobre una carpeta de una conversación.
Git { conversation: ConversacionId, root: RaizId, op: GitOp },
```

```rust
/// Qué se le pide a Git.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "op", rename_all = "snake_case")]
#[ts(export)]
pub enum GitOp {
    /// El estado del repositorio.
    Status,
    /// Las ramas.
    Branches,
    /// Prepara esos archivos.
    Stage { rutas: Vec<String> },
    /// Los quita de lo preparado.
    Unstage { rutas: Vec<String> },
    /// Confirma lo preparado.
    Commit { mensaje: String },
    /// El diff de un archivo.
    FileDiff { ruta: String, preparado: bool },
    /// El historial.
    Log { limite: u32, saltar: u32 },
    /// Cambia de rama.
    Switch { rama: String },
    /// Crea una rama y cambia a ella.
    CreateBranch { nombre: String },
    /// Los stashes.
    Stashes,
    /// Guarda un stash.
    StashPush { mensaje: String },
    /// Recupera un stash.
    StashPop { indice: u32 },
}
```

Respuesta nueva, también una sola:

```rust
/// Lo que respondió Git.
GitResult { resultado: GitAnswer },
```

```rust
/// La respuesta a una `GitOp`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum GitAnswer {
    Status { estado: EstadoGit },
    Branches { ramas: Vec<RamaGit> },
    Committed { hash: String },
    FileDiff { texto: String, recortado: bool },
    Log { commits: Vec<CommitGit> },
    Stashes { stashes: Vec<StashGit> },
    /// Hecho, sin nada que devolver.
    Done,
}
```

`PROTOCOL_VERSION` sube en 1.

**Módulo nuevo `crates/af-engine/src/git_panel.rs`:**

```rust
/// Lo que hace falta para ejecutar una operación fuera del estado del actor.
pub(crate) struct GitJob { git: Git, op: GitOp }

/// Si la operación cambia el repositorio.
pub(crate) const fn writes(op: &GitOp) -> bool;

impl Actor {
    /// Valida y prepara. `Err` con la respuesta de error.
    pub(crate) fn git_job(&self, id: &ConversacionId, root: &RaizId, op: GitOp) -> Result<GitJob, Box<CommandResult>>;
}

/// Ejecuta la operación.
pub(crate) async fn run_git(job: GitJob) -> CommandResult;
```

En `Actor::handle`: `Command::Git { conversation, root, op } => match self.git_job(&conversation, &root, op) { Ok(job) => git_panel::run_git(job).await, Err(result) => *result }`.

**Reglas de `git_job`:**

1. `NotFound` si la conversación o la raíz no existen (usa `root_of` de `viewer.rs`; hazlo `pub(crate)`).
2. `BadRequest` («Esta carpeta no tiene Git.») si `raiz.es_git` es `false`.
3. `writes(op)` es `true` para `Stage`, `Unstage`, `Commit`, `Switch`, `CreateBranch`, `StashPush` y `StashPop`. Para esas:
   - `TurnInProgress` con el mensaje exacto «Un agente está trabajando en esta carpeta: espera a que termine.» si alguna entrada de `self.writers` solapa con la ruta de la raíz, sea de la conversación que sea.
   - `BadRequest` («Esta carpeta es de solo lectura en esta conversación.») si `raiz.acceso` es `Acceso::Lectura`.
4. Las operaciones de lectura (`Status`, `Branches`, `FileDiff`, `Log`, `Stashes`) no tienen guarda.
5. `git` sale de `self.git_at(&raiz.ruta)`; su error se convierte en `Error { code: Internal }`.

**Reglas de `run_git`:** una rama del `match` por operación, llamando al método de `Git` y envolviendo en `CommandResult::GitResult`. Un `GitError` se devuelve como `CommandResult::Error { code: ErrorCode::Internal, message: error.to_string() }`: el texto de Git llega al usuario tal cual. `FileDiff` convierte los bytes a texto con `String::from_utf8_lossy` y marca `recortado` si llegó al tope de 1 MB.

**Tras una operación que escribe**, nada más: el núcleo no guarda estado de Git. La interfaz vuelve a pedir `Status`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-50 -b task/OC-50-git-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-50
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-50` en `en_curso`, con `"rama": "task/OC-50-git-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-50: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** receta R1: la orden `Git`, `GitOp`, `GitResult` y `GitAnswer`. En `every_command_round_trips` añade tres ejemplos (`Status`, `Commit` y `StashPop`). Brazo provisional.
- **Aceptación:** compila; existen `ui/src/generated/GitOp.ts` y `GitAnswer.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. Validar y ejecutar

- **Archivos:** crea `crates/af-engine/src/git_panel.rs`; modifica `crates/af-engine/src/lib.rs` y `crates/af-engine/src/viewer.rs`.
- **Pasos:** `writes` (con un test que recorre todas las variantes), `git_job` y `run_git`, y el brazo de `handle`.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 3. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** una ayuda local que prepara la carpeta con Git, identidad y un commit, y otra `git(client, id, root, op) -> CommandResult`.
  1. `the_git_panel_reads_stages_and_commits`: tras crear un archivo desde el test, `Status` lo da sin seguir; `Stage` y `Status` lo dan preparado; `Commit` devuelve un hash; `Status` queda sin archivos; `Log` trae dos commits.
  2. `a_file_diff_is_returned`: `FileDiff` de un archivo modificado contiene su línea nueva.
  3. `branches_and_stash_work`: `CreateBranch` y `Branches` la muestran como actual; `Switch` vuelve; `StashPush` limpia y `StashPop` devuelve el cambio.
  4. `git_is_not_changed_while_an_agent_writes_there`: con un turno `slow` en curso, `Stage` da `TurnInProgress` y `Status` responde bien.
  5. `a_folder_without_git_is_refused`: en una carpeta sin Git, `Status` da `BadRequest`.
  6. `the_git_error_reaches_the_user`: `Commit` sin nada preparado devuelve un `Error` cuyo mensaje no está vacío.
- **Aceptación:** los seis pasan.
- **Verificación:** `cargo test -p af-core-host --test host git_panel file_diff branches_and_stash while_an_agent without_git git_error`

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
  3. En `docs/tracker.html`, pon `OC-50` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-51 y OC-52) y el mensaje generado (OC-53).
- `push`, `pull`, `fetch`: fase OC-80, pendiente de una decisión del dueño.
- Descartar cambios.
- Avisar a la interfaz cuando el repositorio cambia por fuera.
- Guardar nada de Git en la base de datos.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `handle` no compila por préstamos al esperar a Git | `git_job` devuelve un valor propio (`GitJob`) y suelta el préstamo de `self` antes del `.await`, como `diff_job` |
| El test 4 deja pasar `Stage` | En modo Solo lectura no hay escritores: el test debe usar un modo que escriba (el predeterminado) |
| `serde` no distingue `GitOp` | Lleva `#[serde(tag = "op", rename_all = "snake_case")]`; `Command` ya usa `type` como etiqueta, por eso aquí es `op` |
| TypeScript genera `GitOp` con un campo `type` que choca | No choca: `op` va dentro del objeto `op` de la orden |

## Definición de hecho

- Una sola orden `Git` cubre las doce operaciones, sobre una carpeta de una conversación.
- Las que escriben se rechazan mientras un agente escribe en esa carpeta y en carpetas de solo lectura.
- El mensaje de error de Git llega tal cual.
- Los seis tests de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-50` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-50: el núcleo ofrece las órdenes del panel de Git sobre las carpetas de una conversación`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-50 de AgentForge V2: «Panel de Git: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-50-git-nucleo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-49. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-50-git-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-50: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-50 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
