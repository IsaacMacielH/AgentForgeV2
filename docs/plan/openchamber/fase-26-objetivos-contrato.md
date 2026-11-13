# Fase 26. Objetivos: contrato y órdenes

| | |
|---|---|
| Tarea del tracker | `OC-26` |
| Función | Fila 18 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-26-objetivos-contrato` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-26` |
| Depende de | OC-08 (Consumo y contexto: núcleo), OC-13 (Turno auxiliar: núcleo) |
| Toca | núcleo (Rust) |

## Objetivo

Primer paso de los objetivos de sesión: el dato y sus órdenes. Una conversación guarda un objetivo (un texto que describe el estado final), con su estado, su presupuesto de tokens y sus contadores. Esta fase **no** hace que el agente siga solo: eso es OC-27. Aquí queda todo lo necesario para fijarlo, pausarlo, reanudarlo y quitarlo, y para contar lo que gasta.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-08` (Consumo y contexto: núcleo, `docs/plan/openchamber/fase-08-consumo-nucleo.md`); `OC-13` (Turno auxiliar: núcleo, `docs/plan/openchamber/fase-13-turno-auxiliar.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/model.rs` | `Conversacion`, `UsoTurno` (fase OC-08) |
| `crates/af-engine/src/lib.rs` | `cancel_turn`, `set_turn`, `Engine::start` |
| `crates/af-engine/src/writers.rs` | `complete_turn`: dónde OC-08 suma el consumo del turno a la conversación |
| `crates/af-engine/src/auxiliary.rs` | `aux_available` (fase OC-13) |
| `crates/af-engine/src/organize.rs` | `announce` y el estilo de sus métodos |
| `docs/v2/PROMPTPENDIENTE.md` | Los objetivos estaban pendientes de diseño (punto 3). Este plan los diseña a partir de OpenChamber |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/session-goal/DOCUMENTATION.md`, «Goal payload» | Qué guarda un objetivo: texto, estado, presupuesto, tokens usados, continuaciones, racha de fallos |
| `packages/docs/content/docs/session-goals.mdx` | Estados y qué ve el usuario; «one goal per session at a time» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R7.

**`crates/af-core/src/model.rs`:**

```rust
/// En qué punto está el objetivo de una conversación.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum EstadoObjetivo {
    /// El agente sigue trabajando hacia él.
    Activo,
    /// Parado por el usuario, por un fallo o por un reinicio. Se puede reanudar.
    Pausado,
    /// El auditor dijo tres veces seguidas que está atascado, o se llegó al tope de continuaciones.
    Bloqueado,
    /// Se gastó el presupuesto de tokens.
    SinPresupuesto,
    /// El auditor lo dio por cumplido.
    Cumplido,
}

/// El objetivo de una conversación: el estado final que el agente debe alcanzar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Objetivo {
    /// El texto, tal como lo escribió el usuario.
    pub texto: String,
    /// En qué punto está.
    pub estado: EstadoObjetivo,
    /// Tope de tokens (entrada más salida). Sin valor, no hay tope.
    #[ts(type = "number | null")]
    pub presupuesto_tokens: Option<u64>,
    /// Tokens gastados desde que se fijó.
    #[ts(type = "number")]
    pub tokens_usados: u64,
    /// Continuaciones automáticas enviadas.
    pub continuaciones: u32,
    /// Tope de continuaciones automáticas.
    pub max_continuaciones: u32,
    /// Veces seguidas que el auditor lo vio atascado.
    pub atascos: u32,
    /// Veces seguidas que la auditoría no se pudo hacer o no se entendió.
    pub fallos_auditoria: u32,
    /// Se está esperando el veredicto del auditor.
    pub auditando: bool,
    /// Lo último que dijo el auditor, o por qué se paró.
    pub nota: Option<String>,
    /// Cuándo se fijó. Distingue un objetivo de otro posterior.
    #[ts(type = "number")]
    pub creado_ms: u64,
}
```

`Conversacion` gana `#[serde(default)] pub objetivo: Option<Objetivo>`.

**`crates/af-core/src/ipc.rs`**, cuatro órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Fija el objetivo de una conversación. Sustituye al que hubiera.
SetGoal { conversation: ConversacionId, texto: String, presupuesto_tokens: Option<u64> },
/// Pausa el objetivo y detiene el turno en curso.
PauseGoal { conversation: ConversacionId },
/// Reanuda un objetivo pausado, bloqueado o sin presupuesto.
ResumeGoal { conversation: ConversacionId },
/// Quita el objetivo.
ClearGoal { conversation: ConversacionId },
```

**Módulo nuevo `crates/af-engine/src/goals.rs`:**

```rust
/// Tope de continuaciones de un objetivo nuevo.
pub(crate) const MAX_CONTINUATIONS: u32 = 25;
const MAX_GOAL_CHARS: usize = 5000;

impl Actor {
    pub(crate) fn set_goal(&mut self, id: &ConversacionId, texto: String, presupuesto: Option<u64>) -> CommandResult;
    pub(crate) fn pause_goal(&mut self, id: &ConversacionId) -> CommandResult;
    pub(crate) fn resume_goal(&mut self, id: &ConversacionId) -> CommandResult;
    pub(crate) fn clear_goal(&mut self, id: &ConversacionId) -> CommandResult;
    /// Cambia el objetivo con `change`, guarda y anuncia. No hace nada si no hay objetivo.
    pub(crate) fn update_goal(&mut self, id: &ConversacionId, change: impl FnOnce(&mut Objetivo));
    /// Pone el objetivo en `Pausado` con esa nota, si estaba `Activo`.
    pub(crate) fn pause_goal_with(&mut self, id: &ConversacionId, nota: &str);
    /// Al arrancar: todo objetivo `Activo` pasa a `Pausado`.
    pub(crate) fn pause_goals_at_start(&mut self);
}
```

**Reglas:**

1. `set_goal`: `NotFound` si la conversación no existe. `BadRequest` si es el hilo de un worker (`tarea.is_some()`), si `texto` recortado está vacío o pasa de `MAX_GOAL_CHARS`, o si `presupuesto` es `Some(0)`. `ProviderMissing` («Los objetivos necesitan un modelo auxiliar: elígelo en Ajustes → Proveedores.») si `!self.aux_available()`. Crea el `Objetivo` con `estado: Activo`, contadores a 0, `max_continuaciones: MAX_CONTINUATIONS`, `auditando: false`, `nota: None`, `creado_ms: now_ms()`; guarda y anuncia.
2. `pause_goal`: `BadRequest` si no hay objetivo o no está `Activo`. Pone `Pausado`, `auditando: false`, `nota: Some("Pausado por ti.")`. Si la conversación tiene un turno en curso o en cola, llama a `self.cancel_turn(id)` e ignora su resultado.
3. `resume_goal`: `BadRequest` si no hay objetivo, o si está `Activo` o `Cumplido`. `ProviderMissing` si no hay modelo auxiliar. Desde `SinPresupuesto`, `BadRequest` («Sube el presupuesto antes de reanudar.») si `tokens_usados >= presupuesto`. Pone `Activo`, `atascos: 0`, `fallos_auditoria: 0`, `nota: None`. Si venía de `Bloqueado` por el tope de continuaciones (`continuaciones >= max_continuaciones`), suma `MAX_CONTINUATIONS` a `max_continuaciones`.
4. `clear_goal`: `BadRequest` si no hay objetivo. Lo quita, guarda y anuncia. No detiene el turno en curso.
5. **Cancelar pausa:** al principio de `cancel_turn` (`lib.rs`), antes de cualquier otra cosa, `self.pause_goal_with(id, "Pausado al detener el turno.")`. Tu «detener» gana siempre al bucle.
6. **Contar tokens:** en `complete_turn`, en el mismo sitio donde OC-08 suma el `UsoTurno` a la conversación: si hay objetivo `Activo`, suma `tokens_entrada + tokens_salida` del turno a `objetivo.tokens_usados`.
7. **Al arrancar:** `actor.pause_goals_at_start();` en `Engine::start`, después de cargar las conversaciones. Cada objetivo `Activo` pasa a `Pausado` con `nota: Some("AgentForge se reinició: reanúdalo cuando quieras.")` y `auditando: false`, y se guarda.
8. Cambiar de agente o de modelo no toca el objetivo. Borrar la conversación lo borra con ella.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-26 -b task/OC-26-objetivos-contrato main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-26
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-26` en `en_curso`, con `"rama": "task/OC-26-objetivos-contrato"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-26: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, y las construcciones de `Conversacion` que señale el compilador (`objetivo: None`).
- **Pasos:** los tipos, el campo y las cuatro órdenes (receta R1), con brazos provisionales.
- **Aceptación:** compila; existen `ui/src/generated/Objetivo.ts` y `EstadoObjetivo.ts`.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Las cuatro órdenes

- **Archivos:** crea `crates/af-engine/src/goals.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** reglas 1 a 4 y `update_goal`. Conecta las órdenes.
- **Aceptación:** sin avisos de clippy.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Cancelar, contar y arrancar

- **Archivos:** `crates/af-engine/src/goals.rs`, `crates/af-engine/src/lib.rs`, `crates/af-engine/src/writers.rs`.
- **Pasos:** reglas 5 a 7.
- **Aceptación:** los tests de `af-engine` pasan.
- **Verificación:** `cargo test -p af-engine`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** una ayuda local `async fn with_auxiliary(client: &mut Client)` que fija `claude` como modelo auxiliar. Tests:
  1. `a_goal_needs_an_auxiliary_model`: sin modelo auxiliar, `SetGoal` da `ProviderMissing`.
  2. `a_goal_is_set_validated_and_kept`: texto vacío y presupuesto de 0 dan `BadRequest`; uno válido aparece en la instantánea como `Activo` con contadores a 0; tras `core.restart()` está `Pausado` con su nota.
  3. `pausing_resuming_and_clearing`: `PauseGoal` lo pausa; `ResumeGoal` lo activa; `ResumeGoal` sobre uno activo da `BadRequest`; `ClearGoal` lo quita; `ClearGoal` otra vez da `BadRequest`.
  4. `stopping_the_turn_pauses_the_goal`: con objetivo activo y un turno `slow` en curso, `CancelTurn` deja el objetivo `Pausado`.
  5. `the_goal_counts_the_tokens_of_its_turns`: con objetivo activo, tras un turno, `tokens_usados == 17` (12 + 5 de `fake-agent`).
- **Aceptación:** los cinco pasan.
- **Verificación:** `cargo test -p af-core-host --test host goal`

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
  3. En `docs/tracker.html`, pon `OC-26` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- El bucle: auditar y continuar solo (OC-27). En esta fase, tras un turno con objetivo activo **no pasa nada más**.
- La interfaz (OC-28).
- Ajustes para el tope de continuaciones o el presupuesto por defecto.
- Objetivos en hilos de worker.
- Guardar el objetivo en un archivo aparte.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El test 4 deja el objetivo `Activo` | `pause_goal_with` no se llamó al principio de `cancel_turn`, o se llamó después de un `return` temprano |
| `tokens_usados` queda en 0 | Se sumó antes de que OC-08 pusiera el `uso` del turno, o con el objetivo ya pausado |
| Recursión entre `pause_goal` y `cancel_turn` | `pause_goal` pone `Pausado` **antes** de llamar a `cancel_turn`; `pause_goal_with` solo actúa si estaba `Activo`, así que la segunda vez no hace nada |
| `closure may outlive` en `update_goal` | Recibe `impl FnOnce(&mut Objetivo)` y la llama al momento, dentro del préstamo de la conversación |

## Definición de hecho

- Un objetivo se fija, se pausa, se reanuda y se quita, con sus validaciones.
- Detener el turno lo pausa; reiniciar el núcleo lo pausa.
- Sus tokens se cuentan a partir del consumo de cada turno.
- Los cinco tests de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-26` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-26: una conversación puede tener un objetivo con presupuesto, que se fija, pausa, reanuda y quita`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-26 de AgentForge V2: «Objetivos: contrato y órdenes».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-26-objetivos-contrato.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-08, OC-13. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-26-objetivos-contrato.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-26: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-26 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
