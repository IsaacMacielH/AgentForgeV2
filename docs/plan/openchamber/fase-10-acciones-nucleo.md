# Fase 10. Acciones de proyecto: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-10` |
| Función | Fila 6 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-10-acciones-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-10` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Cada proyecto (espacio) guarda una lista de acciones: un nombre y un comando de shell. El núcleo lanza una acción abriendo una terminal en la carpeta indicada y escribiendo el comando en ella. La interfaz es la fase OC-11.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/model.rs` | `struct Espacio` |
| `crates/af-core/src/ipc.rs` | `TerminalInfo`, `TerminalKind`, `OpenTerminal`, `CommandResult::Terminal`, `EspacioChanged` |
| `crates/af-engine/src/terminals.rs` | `OpenRequest`, `spawn_terminal`, `open_terminal`, `terminal_command` (cómo `TerminalInput` escribe con `StdinOp::Write`), `LiveTerminal` |
| `crates/af-engine/src/lib.rs` | `set_layout`: ejemplo de cambiar y guardar un `Espacio` y emitir `EspacioChanged` |
| `crates/af-core-host/tests/host.rs` | Los tests de terminales (busca `OpenTerminal`): la terminal de prueba es `fake-agent pty echo`, que devuelve lo que recibe |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/projectActions.ts` | Qué es una acción: id, nombre, comando, icono, abrir la dirección |
| `packages/ui/src/lib/projectActionTerminal.ts` | La acción corre en una terminal a la vista, y volver a pulsarla la detiene |
| `packages/docs/content/docs/project-actions.mdx` | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R7.

**`crates/af-core/src/model.rs`:**

```rust
/// Un comando guardado de un proyecto, que se lanza con un clic.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AccionProyecto {
    /// Vacío al crearla: lo pone el núcleo.
    pub id: String,
    /// Cómo se llama: «Servidor», «Tests»…
    pub nombre: String,
    /// Lo que se escribe en la terminal.
    pub comando: String,
    /// Si la interfaz debe abrir en el navegador la primera dirección local que imprima.
    #[serde(default)]
    pub abrir_url: bool,
}
```

`Espacio` gana `#[serde(default)] pub acciones: Vec<AccionProyecto>`.

**`crates/af-core/src/ipc.rs`:**

- `TerminalInfo` gana `#[serde(default)] pub accion: Option<String>`: el id de la acción que corre en esa terminal.
- Órdenes:

```rust
/// Sustituye las acciones de un proyecto.
SetProjectActions { espacio: EspacioId, acciones: Vec<AccionProyecto> },
/// Lanza una acción en una terminal. Si ya está en marcha, devuelve esa terminal.
RunProjectAction { espacio: EspacioId, accion: String, cwd: String, cols: u16, rows: u16 },
```

- `RunProjectAction` responde con `CommandResult::Terminal { info }`, que ya existe.
- `PROTOCOL_VERSION` sube en 1.

**Módulo nuevo `crates/af-engine/src/actions.rs`:**

```rust
const MAX_ACTIONS: usize = 20;
const MAX_NAME_CHARS: usize = 40;
const MAX_COMMAND_CHARS: usize = 2000;

impl Actor {
    pub(crate) fn set_project_actions(&mut self, espacio: &EspacioId, acciones: Vec<AccionProyecto>) -> CommandResult;
    pub(crate) async fn run_project_action(&mut self, espacio: EspacioId, accion: &str, cwd: String, cols: u16, rows: u16) -> CommandResult;
}
```

**Reglas de `set_project_actions`:** `NotFound` si el espacio no existe. `BadRequest` si hay más de `MAX_ACTIONS`; si un `nombre` (recortado) está vacío o pasa de `MAX_NAME_CHARS`; si un `comando` (recortado) está vacío, pasa de `MAX_COMMAND_CHARS` o contiene un salto de línea; o si dos acciones comparten `id` no vacío. A cada acción con `id` vacío le pone `self.next_id("a")`. Guarda el `Espacio` (lee, cambia y guarda como hace `set_layout`), emite `EspacioChanged` y devuelve `Done`.

**Reglas de `run_project_action`:**

1. `NotFound` si el espacio o la acción no existen.
2. Si ya hay una terminal de ese espacio con `info.accion == Some(id)` y `state == Running`, devuelve `CommandResult::Terminal { info }` de esa, sin lanzar nada.
3. Si no, abre una terminal igual que `open_terminal` (mismo intérprete, misma comprobación de que `cwd` es una carpeta), con `titulo` igual al nombre de la acción, `kind: TerminalKind::Shell` y `accion: Some(id)`. Para eso `OpenRequest` gana el campo `pub accion: Option<String>` y `spawn_terminal` lo copia a `TerminalInfo`; los demás sitios que construyen un `OpenRequest` ponen `None`.
4. Con la terminal abierta, escribe en ella `comando` seguido de `\r` con `StdinOp::Write`, igual que `TerminalInput`.
5. Devuelve la `CommandResult::Terminal` que devolvió `spawn_terminal`.

Detener una acción no necesita orden nueva: es `CloseTerminal` sobre su terminal.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-10 -b task/OC-10-acciones-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-10
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-10` en `en_curso`, con `"rama": "task/OC-10-acciones-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-10: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`, `crates/af-engine/src/terminals.rs`.
- **Pasos:** añade el tipo, los dos campos y las dos órdenes (receta R1). Arregla las construcciones de `Espacio`, `TerminalInfo` y `OpenRequest`. Los brazos de `handle` devuelven de momento `internal("sin implementar")`.
- **Aceptación:** `cargo build --workspace` compila; existe `ui/src/generated/AccionProyecto.ts`.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Guardar las acciones

- **Archivos:** crea `crates/af-engine/src/actions.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** escribe `set_project_actions` con sus reglas y conéctala. Extrae la validación a una función pura `fn validate(acciones: &[AccionProyecto]) -> Result<(), String>` y pruébala con tests unitarios: lista vacía vale; nombre vacío, comando con salto de línea, 21 acciones e ids repetidos fallan.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine actions`

### Tarea 3. Lanzar una acción

- **Archivos:** `crates/af-engine/src/actions.rs`, `crates/af-engine/src/terminals.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** escribe `run_project_action` con sus cinco reglas y conéctala.
- **Aceptación:** sin avisos de clippy.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `project_actions_are_saved_with_ids_and_validated`: crea una conversación para tener espacio; `SetProjectActions` con dos acciones sin id; la instantánea las trae con ids distintos y no vacíos; un comando con `\n` da `BadRequest`; tras `core.restart()` siguen.
  2. `running_an_action_types_its_command_in_a_terminal`: lanza la acción con comando `echo hola-accion`; la respuesta es `Terminal` con `accion` igual a su id y `titulo` igual a su nombre; sondeando `GetTerminalOutput` (base64) aparece `hola-accion`.
  3. `running_it_again_returns_the_same_terminal`: una segunda `RunProjectAction` devuelve el mismo `id` de terminal; tras `CloseTerminal`, una tercera devuelve otro distinto.
- **Aceptación:** los tres pasan.
- **Verificación:** `cargo test -p af-core-host --test host action`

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
  3. En `docs/tracker.html`, pon `OC-10` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-11) y abrir la dirección en el navegador (OC-12).
- Leer acciones de un archivo del repositorio (Q23: exigiría el aviso de confianza).
- Variables como `{worktree}` o `{branch}` en el comando.
- Limitar una acción a un sistema operativo.
- Iconos por acción.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El comando no llega a la terminal | Se escribió antes de guardar el `stdin` de la terminal. Escribe después de que `spawn_terminal` devuelva, buscando la terminal por su id |
| El test 2 no ve el texto | La salida llega con retraso: sondea con `PATIENCE`, como los demás tests de terminales |
| `missing field accion` en muchos sitios | Tarea 1: añade `accion: None` |
| Dos acciones nuevas reciben el mismo id | `next_id` se llamó una vez fuera del bucle |

## Definición de hecho

- Las acciones se guardan por proyecto, con validación, y sobreviven a un reinicio.
- Lanzar una acción abre una terminal marcada con su id y escribe su comando; lanzarla otra vez no abre una segunda.
- Los tests unitarios y los tres de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-10` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-10: cada proyecto guarda sus acciones y el núcleo las lanza en una terminal`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-10 de AgentForge V2: «Acciones de proyecto: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-10-acciones-nucleo.md

Reglas:
- Sigue las tareas de fase-10-acciones-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-10: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-10 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
