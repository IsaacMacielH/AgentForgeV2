# Fase 36. Worktrees: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-36` |
| Función | Fila 21 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-36-worktrees-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-36` |
| Depende de | OC-35 (Git: ramas y worktrees en af-workspace) |
| Toca | núcleo (Rust) |

## Objetivo

Que el usuario pueda pedir un worktree cuando quiera, no solo cuando la carpeta está ocupada: el núcleo crea el worktree sobre una rama nueva o existente, lo registra como un proyecto hijo del principal, abre una conversación en él y ejecuta los comandos de preparación del proyecto. También lo lista y lo quita.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-35` (Git: ramas y worktrees en af-workspace, `docs/plan/openchamber/fase-35-git-ramas-worktrees.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/branches.rs` | Todo lo de OC-35 |
| `crates/af-engine/src/lib.rs` | `create_conversation` (crea el espacio de una carpeta nueva), `set_layout` (cambiar y guardar un `Espacio`), `Actor::handle` (el brazo `GetDiff` espera a Git dentro de `handle`) |
| `crates/af-engine/src/roots.rs` | `git_at` |
| `crates/af-engine/src/writers.rs` | `use_worktree`: la convención de carpeta `<raíz>.worktrees\<nombre>` |
| `crates/af-engine/src/terminals.rs` | `open_terminal` y cómo `TerminalInput` escribe en una terminal |
| `crates/af-engine/src/organize.rs` | `set_archived`, `activity_blocking` |
| `crates/af-core/src/model.rs` | `Espacio` |
| `docs/v2/03-sintesis.md` | «Worktrees como espacios agrupados: adoptar» y «No borrar ramas ni copias sucias sin confirmar: adoptar» |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/session/NewWorktreeDialog.tsx` | Empezar desde rama nueva o existente, con rama base |
| `packages/docs/content/docs/worktrees.mdx` | Comandos de preparación tras crear; quitar un worktree |
| `packages/docs/content/docs/repository-config.mdx` | `setupWorktree`: comandos que corren en un worktree nuevo |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R7.

**`crates/af-core/src/model.rs`, `Espacio` gana cuatro campos, todos con `#[serde(default)]`:**

```rust
/// Si es un worktree: el proyecto principal del que cuelga.
pub worktree_de: Option<EspacioId>,
/// Si es un worktree: su rama al crearlo.
pub rama: Option<String>,
/// Si es un worktree: ya se quitó su carpeta.
pub retirado: bool,
/// En un proyecto principal: comandos que se ejecutan en cada worktree nuevo.
pub preparacion: Vec<String>,
```

**`crates/af-core/src/ipc.rs`**, cuatro órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Las ramas y los worktrees del repositorio de un proyecto.
ListBranches { espacio: EspacioId },
/// Crea un worktree del proyecto y una conversación en él.
CreateWorktree { espacio: EspacioId, rama: String, nueva: bool, base: Option<String>, cols: u16, rows: u16 },
/// Quita un worktree. Sin `forzar`, falla si tiene cambios sin confirmar.
RemoveWorktree { espacio: EspacioId, forzar: bool },
/// Los comandos de preparación de un proyecto.
SetWorktreeSetup { espacio: EspacioId, comandos: Vec<String> },
```

Respuesta nueva: `CommandResult::Branches { ramas: Vec<RamaGit>, worktrees: Vec<WorktreeGit> }`. `CreateWorktree` responde `CommandResult::Conversation { info }`.

**Módulo nuevo `crates/af-engine/src/worktrees.rs`:**

```rust
const MAX_SETUP_COMMANDS: usize = 10;
const MAX_SETUP_CHARS: usize = 500;

/// El nombre de carpeta para una rama: minúsculas; lo que no sea letra ASCII, cifra, `-`, `_` o `.` pasa a `-`; sin guiones repetidos ni en los extremos; como mucho 60 caracteres; `worktree` si queda vacío.
pub(crate) fn folder_slug(branch: &str) -> String;

impl Actor {
    pub(crate) async fn list_branches(&self, espacio: &EspacioId) -> CommandResult;
    pub(crate) async fn create_worktree_for(&mut self, espacio: &EspacioId, rama: String, nueva: bool, base: Option<String>, cols: u16, rows: u16) -> CommandResult;
    pub(crate) async fn remove_worktree(&mut self, espacio: &EspacioId, forzar: bool) -> CommandResult;
    pub(crate) fn set_worktree_setup(&mut self, espacio: &EspacioId, comandos: Vec<String>) -> CommandResult;
}
```

**Reglas de `create_worktree_for`:**

1. `NotFound` si el espacio no existe. `BadRequest` si no tiene `carpeta_identidad`, si es él mismo un worktree (`worktree_de.is_some()`: «Un worktree se crea desde su proyecto principal.»), o si su carpeta no es un repositorio Git.
2. Con `nueva`, `BadRequest` si `!valid_branch_name(&rama)` o si ya existe una rama local con ese nombre. Sin `nueva`, `BadRequest` si no existe una rama local con ese nombre, o si ya hay un worktree en esa rama (consulta `worktrees()`): «Esa rama ya está abierta en otra carpeta.»
3. La carpeta es `<carpeta del proyecto>.worktrees\<folder_slug(rama)>`. Si ya existe, añade `-2`, `-3`… hasta encontrar una libre. Crea la carpeta padre si falta.
4. `git.add_worktree_at(ruta, &rama, nueva, base.as_deref()).await`. Un error de Git vuelve como `CommandResult::Error { code: Internal, message }` con su texto.
5. Si el proyecto está abierto en una subcarpeta del repositorio (`git.prefix()` no vacío), la carpeta del worktree que se usa es esa misma subcarpeta dentro del worktree, igual que hace `worktree_of`.
6. Llama a `self.create_conversation(&ruta).await`. Eso crea un `Espacio` nuevo para esa carpeta. Después, sobre ese espacio: `worktree_de = Some(espacio principal)`, `rama = Some(rama)`, `nombre = rama`; guárdalo y emite `EspacioChanged`.
7. Si el proyecto principal tiene `preparacion` no vacía: abre una terminal en el worktree (como `open_terminal`, con `titulo: "Preparación"`) y escribe en ella los comandos unidos con `; ` y terminados en `\r`. Si la terminal no se puede abrir, se sigue sin ella.
8. Devuelve la `CommandResult::Conversation` del paso 6.

**Reglas de `remove_worktree`:** `BadRequest` si el espacio no es un worktree o ya está `retirado`. `TurnInProgress` si alguna de sus conversaciones tiene un turno en curso o una terminal abierta en esa carpeta («Hay trabajo en marcha en este worktree.»). Si `is_dirty()` y `!forzar`: `BadRequest` con el mensaje exacto «Este worktree tiene cambios sin confirmar.». Ejecuta `remove_worktree` de Git **desde la carpeta del proyecto principal** (`git_at` del principal), con `force` igual a `forzar`. Si sale bien: archiva sus conversaciones (`set_archived`), pone `retirado = true`, guarda y emite. **La rama no se borra.**

**`set_worktree_setup`:** `BadRequest` si el espacio es un worktree, si hay más de `MAX_SETUP_COMMANDS`, o si algún comando recortado está vacío, pasa de `MAX_SETUP_CHARS` o tiene un salto de línea.

**`list_branches`:** `git.branches()` y `git.worktrees()` del proyecto. Sin Git: `BadRequest` («Este proyecto no tiene Git.»).

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-36 -b task/OC-36-worktrees-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-36
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-36` en `en_curso`, con `"rama": "task/OC-36-worktrees-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-36: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`, y las construcciones de `Espacio` que señale el compilador.
- **Pasos:** receta R1: campos, órdenes y la respuesta. Brazos provisionales.
- **Aceptación:** compila.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Listar y preparar

- **Archivos:** crea `crates/af-engine/src/worktrees.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** `folder_slug` con tests (`fix/Login Timeout` da `fix-login-timeout`; `---` da `worktree`; 100 caracteres se cortan a 60), `list_branches` y `set_worktree_setup`.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine worktrees`

### Tarea 3. Crear

- **Archivos:** `crates/af-engine/src/worktrees.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** `create_worktree_for` con sus ocho reglas.
- **Aceptación:** sin avisos de clippy.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 4. Quitar

- **Archivos:** `crates/af-engine/src/worktrees.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** `remove_worktree`.
- **Aceptación:** los tests de `af-engine` pasan.
- **Verificación:** `cargo test -p af-engine`

### Tarea 5. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** una ayuda local que prepara una carpeta con Git y un commit (mira los tests de worktrees que ya hay).
  1. `a_worktree_is_a_child_project_with_its_conversation`: `CreateWorktree` con rama nueva `tarea/uno`; la conversación devuelta tiene como raíz una carpeta bajo `.worktrees\tarea-uno`; la instantánea tiene un espacio con `worktree_de` igual al principal y `rama` `tarea/uno`; un turno en ella termina `Idle`.
  2. `branches_and_worktrees_are_listed`: `ListBranches` devuelve `main` (o la rama por defecto del test) como actual y dos worktrees.
  3. `invalid_requests_are_refused`: sin Git, nombre inválido, rama nueva que ya existe, rama existente que no existe, y crear desde un worktree, dan `BadRequest`.
  4. `setup_commands_run_in_the_new_worktree`: con `SetWorktreeSetup` `["echo preparado"]`, tras crear hay una terminal «Preparación» cuya salida contiene `preparado`.
  5. `a_dirty_worktree_is_not_removed_without_force`: tras `edit a.txt` en el worktree, `RemoveWorktree` sin forzar da `BadRequest`; forzando, la carpeta desaparece, sus conversaciones quedan archivadas y el espacio `retirado`.
- **Aceptación:** los cinco pasan.
- **Verificación:** `cargo test -p af-core-host --test host worktree branches invalid_requests setup_commands`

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
  3. En `docs/tracker.html`, pon `OC-36` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-37) e integrar (OC-38).
- Borrar ramas.
- Crear un worktree desde un issue o una pull request.
- Comandos de cierre antes de quitar.
- Leer los comandos de preparación de un archivo del repositorio (Q23).
- Cambiar `use_worktree` ni `create_worktree` del orquestador.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El worktree se crea pero el espacio no queda marcado | El paso 6 debe leer el espacio **después** de `create_conversation`, por la carpeta |
| `remove_worktree` de Git falla con «is a main working tree» | Se ejecutó desde el worktree: va desde la carpeta principal |
| La preparación no se ve | Se escribió antes de tener el `stdin` de la terminal: escribe tras abrirla, por su id |
| Un proyecto en una subcarpeta crea la conversación en la raíz del worktree | Regla 5 |

## Definición de hecho

- `CreateWorktree` deja un proyecto hijo con su conversación, sobre rama nueva o existente.
- Los comandos de preparación corren en una terminal del worktree.
- `RemoveWorktree` respeta los cambios sin confirmar salvo que se fuerce, y no borra la rama.
- Los tests de `af-engine` y los cinco de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-36` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-36: el núcleo crea un worktree como proyecto hijo con su conversación, lo lista y lo quita`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-36 de AgentForge V2: «Worktrees: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-36-worktrees-nucleo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-35. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-36-worktrees-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-36: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-36 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
