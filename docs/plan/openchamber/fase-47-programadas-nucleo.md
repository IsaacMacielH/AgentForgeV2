# Fase 47. Tareas programadas: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-47` |
| Función | Fila 25 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-47-programadas-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-47` |
| Depende de | OC-46 (Tareas programadas: horarios) |
| Toca | núcleo (Rust) |

## Objetivo

Guardar tareas programadas (un encargo, un proyecto, un agente, un modo de permisos y un horario) y ejecutarlas a su hora: el núcleo abre una conversación nueva en el proyecto y envía el encargo. Funciona con la ventana cerrada, mientras el núcleo siga en marcha.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-46` (Tareas programadas: horarios, `docs/plan/openchamber/fase-46-programadas-horarios.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/schedule.rs` | `Horario`, `validate`, `next_run` (fase OC-46) |
| `crates/af-engine/src/lib.rs` | `EngineConfig`, `Engine::start`, `Actor::run` (los `tokio::time::interval` con guarda), `create_conversation`, `set_agent`, `set_mode`, `send_message` |
| `crates/af-storage/src/lib.rs` | El patrón de tabla `id` más `data` (`tareas`) |
| `crates/af-core-host/src/main.rs` | Cómo se construye `EngineConfig` y cómo se leen variables de entorno |
| `crates/af-core-host/tests/host.rs` | `Core::launch`: las variables de entorno con que arranca el núcleo de prueba |
| `docs/v2/03-sintesis.md` | Q7: Acceso total nunca es predeterminado y exige confirmación por conversación |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/scheduled-tasks/runtime.js` | El temporizador vive en el servidor; cada ejecución abre una sesión nueva |
| `packages/docs/content/docs/scheduled-tasks.mdx` | «Run now»; última ejecución con enlace a su sesión y su error; solo dispara con el servidor en marcha |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R5, R7.

**`crates/af-core/src/model.rs`:**

```rust
id!(
    /// Identificador de una tarea programada.
    ProgramadaId,
);

/// Lo que pasó la última vez que se ejecutó una tarea programada.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EjecucionProgramada {
    /// Cuándo.
    #[ts(type = "number")]
    pub cuando_ms: u64,
    /// La conversación que abrió, si llegó a abrirla.
    pub conversacion: Option<ConversacionId>,
    /// Por qué no se pudo lanzar, si falló.
    pub error: Option<String>,
}

/// Un encargo que se ejecuta solo, según un horario.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TareaProgramada {
    /// Vacío al crearla: lo pone el núcleo.
    pub id: ProgramadaId,
    /// Su nombre.
    pub nombre: String,
    /// El proyecto en cuya carpeta se ejecuta.
    pub espacio: EspacioId,
    /// El encargo.
    pub texto: String,
    /// La CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado.
    pub modelo: Option<String>,
    /// El modo de permisos de la conversación que abre. Nunca Acceso total.
    pub modo: ModoPermisos,
    /// Cuándo.
    pub horario: crate::schedule::Horario,
    /// Si está encendida.
    pub activa: bool,
    /// La próxima ejecución. La calcula el núcleo.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub proxima_ms: Option<u64>,
    /// La última ejecución.
    #[serde(default)]
    pub ultima: Option<EjecucionProgramada>,
}
```

**`crates/af-core/src/ipc.rs`:** órdenes `SaveScheduledTask { tarea: TareaProgramada }`, `RemoveScheduledTask { id: ProgramadaId }` y `RunScheduledTask { id: ProgramadaId }`; evento `ScheduledTasksChanged { tareas: Vec<TareaProgramada> }`; campo `Snapshot.programadas`. `PROTOCOL_VERSION` sube en 1.

**`crates/af-storage`:** tabla `tareas_programadas (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT` con `save_scheduled`, `scheduled` y `remove_scheduled`.

**`EngineConfig`** gana dos campos:

```rust
/// Cada cuánto se miran las tareas programadas.
pub schedule_tick: Duration,
/// Los minutos que el reloj local lleva de adelanto sobre UTC, ahora.
pub local_offset_min: fn() -> i32,
```

**`crates/af-core-host`:**

- `schedule_tick`: `AF_SCHEDULE_TICK_MS` si viene y es un número; si no, 30 segundos.
- `local_offset_min`: una función nueva en un módulo `clock.rs`. Si la variable `AF_TZ_OFFSET_MIN` trae un entero, lo devuelve. Si no, pregunta a Windows con `GetTimeZoneInformation` (añade la feature `Win32_System_Time` a la dependencia `windows` de `af-core-host`): el adelanto es `-(Bias + DaylightBias)` si la función devuelve 2 (horario de verano) y `-(Bias + StandardBias)` en otro caso. Si falla, 0. `af-core-host` ya permite `unsafe`; documenta el bloque con un comentario `// SAFETY:`.
- En `tests/host.rs`, `Core::launch` añade `.env("AF_SCHEDULE_TICK_MS", "200")` y `.env("AF_TZ_OFFSET_MIN", "0")`.

**Módulo nuevo `crates/af-engine/src/scheduled.rs`:**

```rust
const MAX_SCHEDULED: usize = 100;
const MAX_NAME_CHARS: usize = 80;
const MAX_TEXT_CHARS: usize = 20_000;

impl Actor {
    pub(crate) fn load_scheduled(&mut self);
    pub(crate) fn save_scheduled_task(&mut self, tarea: TareaProgramada) -> CommandResult;
    pub(crate) fn remove_scheduled_task(&mut self, id: &ProgramadaId) -> CommandResult;
    pub(crate) async fn run_scheduled_task(&mut self, id: &ProgramadaId) -> CommandResult;
    pub(crate) fn has_schedules(&self) -> bool;
    /// Lanza las que ya tocan.
    pub(crate) async fn check_schedules(&mut self);
    /// Abre la conversación y envía el encargo. Devuelve la conversación o el motivo del fallo.
    async fn fire(&mut self, tarea: &TareaProgramada) -> Result<ConversacionId, String>;
}
```

Campo nuevo en `Actor`: `scheduled: Vec<TareaProgramada>`.

**Reglas:**

1. `save_scheduled_task`: `BadRequest` si `nombre` recortado está vacío o pasa de `MAX_NAME_CHARS`; si `texto` recortado está vacío o pasa de `MAX_TEXT_CHARS`; si el espacio no existe o no tiene carpeta; si `agente` no está en el registro; si `modo` es `AccesoTotal` (mensaje exacto: «Una tarea programada no puede usar Acceso total.»); si `schedule::validate` falla (con su texto); o si se supera `MAX_SCHEDULED`. `id` vacío crea (`next_id("p")`); conocido sustituye conservando `ultima`; desconocido, `NotFound`.
2. Al guardar, `proxima_ms` lo **calcula el núcleo** (se ignora el que venga): `next_run(&horario, now_ms(), (self.config.local_offset_min)())` si `activa`; `None` si no.
3. `has_schedules`: alguna tarea `activa` con `proxima_ms`.
4. En `Actor::run`: un `tokio::time::interval(self.config.schedule_tick)` con la guarda `if self.has_schedules()`, que llama a `self.check_schedules().await`.
5. `check_schedules`: por cada tarea `activa` con `proxima_ms <= now_ms()`: `fire`; anota `ultima`; recalcula `proxima_ms` a partir de **ahora** (no de la hora perdida); una tarea `Una` pasa a `activa: false`. Guarda cada una y emite `ScheduledTasksChanged` una vez al final si algo cambió.
6. `fire`:
   1. `self.create_conversation(&carpeta).await`; si no devuelve `Conversation`, `Err` con su mensaje.
   2. Pone el título: `"{nombre} · {AAAA-MM-DD HH:MM}"` en hora local (usa las funciones de calendario de `af_core::schedule`; si son privadas, expón una `pub fn local_date_time(ms: u64, offset_min: i32) -> (i64, u32, u32, u32, u32)` en ese módulo).
   3. `self.set_agent(&id, agente, modelo, None)` y `self.set_mode(&id, modo, false)`; un error en cualquiera es `Err`.
   4. `self.send_message(id.clone(), texto, Vec::new()).await`; un error es `Err`.
   5. `Ok(id)`. La conversación queda marcada como sin ver, igual que cualquier turno que termina sin que se mire.
7. `run_scheduled_task`: `NotFound` si no existe. Hace `fire` ya, anota `ultima` y **no** cambia `proxima_ms`. Devuelve `CommandResult::Conversation` con la conversación creada, o `Error { code: Internal }` con el motivo.
8. **Al arrancar** (`load_scheduled`): para cada tarea activa, recalcula `proxima_ms` desde ahora. Lo que tocaba con el núcleo apagado **no** se ejecuta. Una tarea `Una` cuyo momento ya pasó queda `activa: false`, con `ultima` igual a `{ cuando_ms: su momento, conversacion: None, error: Some("No se ejecutó: AgentForge estaba cerrado.") }` si no tenía `ultima`.
9. Borrar un proyecto no existe; si la carpeta de una tarea desaparece, `fire` falla y lo dice en `ultima.error`. La tarea sigue activa.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-47 -b task/OC-47-programadas-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-47
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-47` en `en_curso`, con `"rama": "task/OC-47-programadas-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-47: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato y almacenamiento

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-storage/src/lib.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** recetas R1, R2 (pasos 1 a 4) y R5. Campo `scheduled` en el `Actor` y `programadas` en la instantánea. Brazos provisionales.
- **Aceptación:** compila; los tests de `af-storage` pasan.
- **Verificación:** `cargo test -p af-core -p af-storage` y `cargo build -p af-engine`

### Tarea 2. Reloj y configuración

- **Archivos:** `crates/af-engine/src/lib.rs`, crea `crates/af-core-host/src/clock.rs`, modifica `crates/af-core-host/src/main.rs`, `crates/af-core-host/Cargo.toml` y `crates/af-core-host/tests/host.rs`.
- **Pasos:** los dos campos de `EngineConfig` (arregla cada sitio que lo construye, también en tests de `af-engine`), `clock.rs` y las dos variables en `Core::launch`. Test unitario en `clock.rs`: con `AF_TZ_OFFSET_MIN=90` devuelve 90.
- **Aceptación:** `cargo build --workspace` compila.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core-host --bins`

### Tarea 3. Guardar, borrar y cargar

- **Archivos:** crea `crates/af-engine/src/scheduled.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** reglas 1 a 3 y 8. Extrae la validación a una función pura con tests unitarios (Acceso total, nombre vacío, horario inválido).
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine scheduled`

### Tarea 4. Ejecutar

- **Archivos:** `crates/af-engine/src/scheduled.rs`, `crates/af-engine/src/lib.rs`, y `crates/af-core/src/schedule.rs` si hay que exponer `local_date_time`.
- **Pasos:** reglas 4 a 7 y 9.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 5. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** el proyecto se crea abriendo antes una conversación en la carpeta de prueba.
  1. `a_scheduled_task_is_validated_and_gets_its_next_run`: Acceso total, texto vacío y un cron de cuatro campos dan `BadRequest`; una diaria válida aparece en la instantánea con `proxima_ms` en el futuro; apagada, `proxima_ms` es `None`.
  2. `run_now_opens_a_conversation_and_sends_the_prompt`: `RunScheduledTask` devuelve una conversación nueva en ese proyecto, con el agente y el modo de la tarea, cuyo primer mensaje es el encargo y cuyo turno termina `Idle`; `ultima.conversacion` es esa.
  3. `a_task_due_once_fires_by_itself_and_turns_off`: una tarea `Una` para dentro de un segundo; sondeando la instantánea aparece una conversación nueva con su título, y la tarea queda `activa: false` con `ultima`.
  4. `what_was_due_while_the_core_was_off_is_not_run`: guarda una `Una` para dentro de un segundo, mata el núcleo, espera dos segundos, reinícialo; no hay conversación nueva y la tarea está apagada con el error «No se ejecutó…».
  5. `a_missing_folder_is_reported`: borra la carpeta del proyecto y `RunScheduledTask` da error; `ultima.error` lo dice.
- **Aceptación:** los cinco pasan.
- **Verificación:** `cargo test -p af-core-host --test host scheduled run_now due_once core_was_off missing_folder`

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
  3. En `docs/tracker.html`, pon `OC-47` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-48).
- Ejecutar una tarea como objetivo.
- Tareas definidas en archivos del repositorio (`.agents/loops`).
- Recuperar ejecuciones perdidas.
- Una herramienta para que un agente programe tareas.
- Limitar cuántas se ejecutan a la vez: usan la cola de escritores de siempre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El temporizador despierta al núcleo en reposo | Falta la guarda `if self.has_schedules()` |
| Una tarea se ejecuta dos veces seguidas | `proxima_ms` se recalculó desde la hora antigua y volvió a caer en el pasado: se recalcula desde `now_ms()` |
| El test 3 no dispara | `Core::launch` no lleva `AF_SCHEDULE_TICK_MS`, o `has_schedules` no ve la tarea porque `proxima_ms` no se calculó al guardar |
| `set_mode` pide confirmación | Solo la pide Acceso total, que aquí está prohibido |
| No compila `GetTimeZoneInformation` | Falta la feature `Win32_System_Time` en `af-core-host/Cargo.toml` |
| Fallan los tests de `af-engine` que construyen `EngineConfig` | Dales `schedule_tick: Duration::from_secs(30)` y `local_offset_min: \|\| 0` |

## Definición de hecho

- Las tareas programadas se guardan con validación y con su próxima ejecución calculada.
- A su hora, y con «ejecutar ahora», el núcleo abre una conversación y envía el encargo.
- Acceso total está prohibido; lo perdido con el núcleo apagado no se ejecuta y se dice.
- Los tests de `af-storage`, `af-engine` y los cinco de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-47` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-47: el núcleo guarda tareas programadas y las ejecuta a su hora en una conversación nueva`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-47 de AgentForge V2: «Tareas programadas: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-47-programadas-nucleo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-46. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-47-programadas-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-47: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-47 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
