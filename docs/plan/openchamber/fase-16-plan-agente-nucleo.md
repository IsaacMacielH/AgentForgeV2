# Fase 16. Plan del agente: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-16` |
| Función | Fila 12 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-16-plan-agente-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-16` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Los agentes llevan una lista de pasos mientras trabajan (los «todos» de Claude, el plan de Codex y el de ACP). Hoy llega como llamadas de herramienta sueltas o se ignora. Esta fase la convierte en una parte tipada del mensaje, igual para todas las CLIs, que la fase OC-17 pinta.

**Aviso:** el repositorio no tiene fixtures reales con el plan de ninguna CLI. El formato de cada una sale de su documentación, no de una medición. Los decodificadores se escriben tolerantes y **la comprobación con las CLIs reales queda pendiente y gasta tokens: la hace el dueño**. Dilo en la nota del tracker.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/agent.rs` | `enum AgentEvent` |
| `crates/af-core/src/model.rs` | `enum Parte` |
| `crates/af-engine/src/transcript.rs` | `apply`: cómo un evento cambia el mensaje, y `Change` |
| `crates/af-providers/src/claude/decode.rs` | Dónde se leen los bloques `tool_use` de un mensaje `assistant` |
| `crates/af-providers/src/codex.rs` | El `match` de notificaciones (junto a `"thread/tokenUsage/updated"`) |
| `crates/af-providers/src/acp.rs` | El brazo que ignora `"plan"` entre los `sessionUpdate` |
| `crates/fake-agent/src/claude.rs` | `tool_use` y la función `run` |
| `ui/src/rows.ts` | `buildRows`: recorre las partes; hay que decirle qué hacer con la nueva |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/session-todos/DOCUMENTATION.md` | La lista actual es la de la última llamada completa a la herramienta de todos |
| `packages/ui/src/components/chat/todoStatus.ts` | Tres estados: pendiente, en curso, hecho |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3, R7.

**`crates/af-core/src/model.rs`:**

```rust
/// En qué punto está un paso del plan de un agente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoPaso { Pendiente, EnCurso, Hecho }

/// Un paso del plan de un agente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PasoPlan {
    /// Qué hay que hacer.
    pub texto: String,
    /// En qué punto está.
    pub estado: EstadoPaso,
}
```

- `Parte` gana `Plan { pasos: Vec<PasoPlan> }`. Un mensaje tiene **como mucho una**: cada plan nuevo sustituye al anterior en su sitio.
- `AgentEvent` gana `Plan { pasos: Vec<PasoPlan> }`.
- `PROTOCOL_VERSION` sube en 1.

**Función común en `crates/af-providers/src/lib.rs`** (o en un módulo nuevo `plan_steps.rs` declarado allí):

```rust
/// Los pasos de una lista JSON. `text_keys` son los campos donde puede venir el texto, por orden de preferencia.
/// Estado: "completed" o "done" es Hecho; "in_progress" o "inProgress" es EnCurso; cualquier otro, Pendiente.
/// Un elemento sin texto se salta. Como mucho 50 pasos y 300 caracteres por paso.
pub(crate) fn steps_from(list: &serde_json::Value, text_keys: &[&str]) -> Vec<PasoPlan>;
```

**De dónde sale en cada CLI** (sin medir: ver el aviso de arriba):

| CLI | Dónde | Lista | Texto | Estado |
|---|---|---|---|---|
| Claude | Bloque `tool_use` con `name == "TodoWrite"` | `input.todos` | `content` | `status` |
| Codex | Notificación `turn/plan/updated` | `params.plan` | `step` | `status` |
| OpenCode (ACP) | `sessionUpdate == "plan"` | `entries` | `content` | `status` |
| Agy | No informa | — | — | — |

- **Claude:** además del `AgentEvent::Plan`, la llamada a `TodoWrite` **sigue emitiéndose** como herramienta, igual que hoy. No se oculta nada.
- **Codex:** si el método no llega nunca, no pasa nada; el brazo nuevo no cambia ningún otro.
- **ACP:** saca `"plan"` de la lista de eventos ignorados y emite el `Plan`.
- Si `steps_from` devuelve una lista vacía, **no** se emite el evento.

**`crates/af-engine/src/transcript.rs`, `apply`:** con `AgentEvent::Plan { pasos }`: si el mensaje ya tiene una `Parte::Plan`, sustituye sus `pasos`; si no, la añade al final. Devuelve `Change::Message`. No toca `open` (el texto abierto sigue abierto).

**`ui/src/rows.ts`:** `buildRows` ignora la parte `plan` (no crea fila): la pintará OC-17 fuera del transcript. Sin esto, TypeScript puede no compilar o saldría una fila vacía.

**`crates/fake-agent/src/claude.rs`:** palabra nueva `plan`. Emite dos llamadas a `TodoWrite` seguidas con `tool_use`: la primera con `[{"content":"Leer el código","status":"in_progress"},{"content":"Escribir el cambio","status":"pending"}]`; la segunda con el primero `completed` y el segundo `in_progress`. Después responde un texto y termina bien. Las dos pasan por `run_tools`, como cualquier herramienta. Documéntalo en la cabecera.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-16 -b task/OC-16-plan-agente-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-16
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-16` en `en_curso`, con `"rama": "task/OC-16-plan-agente-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-16: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/agent.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/transcript.rs`, `ui/src/rows.ts`, y lo que el compilador señale.
- **Pasos:** los tipos, las dos variantes y `PROTOCOL_VERSION`. Cubre la variante nueva en cada `match` exhaustivo sobre `Parte` y sobre `AgentEvent` (el compilador los lista; en el motor, `orchestration.rs` y `viewer.rs` recorren partes). En `rows.ts`, ignora `plan`.
- **Aceptación:** `cargo build --workspace` y `npm --prefix ui run typecheck` pasan; existen `ui/src/generated/PasoPlan.ts` y `EstadoPaso.ts`.
- **Verificación:** `cargo build --workspace`, `cargo test -p af-core` y `npm --prefix ui run typecheck`

### Tarea 2. El mensaje guarda el plan

- **Archivos:** `crates/af-engine/src/transcript.rs`.
- **Pasos:** el brazo de `apply` y dos tests junto a los que hay: un plan se añade; un segundo plan sustituye al primero sin duplicar la parte ni cambiar su posición.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine transcript`

### Tarea 3. Los tres decodificadores

- **Archivos:** `crates/af-providers/src/lib.rs` (o `plan_steps.rs`), `crates/af-providers/src/claude/decode.rs`, `crates/af-providers/src/codex.rs`, `crates/af-providers/src/acp.rs`.
- **Pasos:** `steps_from` con tests (estados conocidos y desconocidos, elemento sin texto, 60 pasos, texto de 400 caracteres, `list` que no es un array). Los tres brazos, cada uno con un test que le pasa una línea JSON **escrita a mano** con la forma de la tabla y comprueba el `AgentEvent::Plan`. Marca esos tests con el comentario `// Forma según la documentación de la CLI: sin fixture real.`
- **Aceptación:** todos los tests de `af-providers` pasan.
- **Verificación:** `cargo test -p af-providers`

### Tarea 4. fake-agent y test de punta a punta

- **Archivos:** `crates/fake-agent/src/claude.rs`, `crates/af-core-host/tests/host.rs`.
- **Pasos:** la palabra `plan` y el test `the_agent_plan_is_one_part_that_keeps_the_latest_steps`: en modo Acceso total (para que las herramientas no pidan tarjeta; mira cómo lo ponen otros tests con `SetMode` y `confirmed: true`), envía `plan`; al terminar, el mensaje del agente tiene exactamente una `Parte::Plan` con dos pasos, `Hecho` y `EnCurso`, y dos `Parte::ToolCall` de `TodoWrite`.
- **Aceptación:** pasa.
- **Verificación:** `cargo test -p fake-agent` y `cargo test -p af-core-host --test host agent_plan`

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
  3. En `docs/tracker.html`, pon `OC-16` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Pintar el plan (OC-17).
- Ocultar las llamadas a `TodoWrite` del transcript.
- Guardar el plan fuera del mensaje o entre turnos.
- Lanzar las CLIs reales para comprobar el formato: gasta tokens y lo hace el dueño.
- Agy.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El plan aparece dos veces en el mensaje | `apply` añadió en lugar de sustituir |
| Un `match` no exhaustivo en `af-engine` | Añade un brazo que ignore `Parte::Plan` donde se resumen partes (`facts_of`, `last_text`) |
| El test de punta a punta se queda esperando una tarjeta | Falta el modo Acceso total, o `confirmed: true` |
| El texto del agente se parte en dos tras el plan | `apply` cerró el texto abierto: el plan no debe tocar `open` |

## Definición de hecho

- Un plan de Claude, Codex u OpenCode llega como una única `Parte::Plan` actualizada en su sitio.
- Un formato inesperado no rompe el turno: no se emite plan.
- Los tests de `af-providers`, `af-engine`, `fake-agent` y `host.rs` pasan.
- La nota del tracker dice que el formato real de cada CLI está **sin comprobar**.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-16` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-16: el plan de tareas que lleva cada agente llega como una parte tipada del mensaje`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-16 de AgentForge V2: «Plan del agente: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-16-plan-agente-nucleo.md

Reglas:
- Sigue las tareas de fase-16-plan-agente-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-16: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-16 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
