# Fase 13. Turno auxiliar: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-13` |
| Función | Fila 8 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-13-turno-auxiliar` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-13` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Varias funciones necesitan que un modelo barato escriba un texto corto (un título, un veredicto, un resumen). AgentForge no llama a ninguna API (Q1): lo hace con un «turno auxiliar», una ejecución de una sola vuelta de una CLI instalada, sin conversación, sin herramientas y en una carpeta vacía. Esta fase crea el mecanismo y el ajuste que dice con qué CLI y modelo se hace. **Mientras el ajuste esté vacío, no se lanza ninguno:** nada gasta tokens sin que el usuario lo haya elegido.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/lib.rs` | `begin_turn` (localizar la CLI fuera del actor y volver con `Message::TurnReady`), `start_turn` (cómo se calcula `visible_cwd` para WSL, cómo se llama a `af_providers::plan_turn` y cómo se construye y lanza `ProcessSpec`), `turn_pump`, `apply_actions`, `stdin_writer`, `Actor::run`, `state_dir_of` |
| `crates/af-providers/src/driver.rs` | `TurnSpec`, `TurnPlan`, `Driver` (`start`, `on_line`, `answer`, `outcome`), `Action`, `Outcome` |
| `crates/af-providers/src/manifest.rs` | `Familia` |
| `crates/af-core/src/agent.rs` | `AgentEvent::TextDelta`, `Message`, `TurnCompleted` |
| `crates/af-engine/src/orchestration.rs` | `on_orchestrate` con `wait_for_tasks`: una orden cuya respuesta llega más tarde por un `oneshot` |
| `crates/fake-agent/src/claude.rs` | El final de `run`: sin palabra clave responde «Turno N. Recibí: …» |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/small-model/DOCUMENTATION.md` | Un «modelo pequeño» para títulos, auditorías y resúmenes, que nunca toca credenciales |
| `packages/web/server/lib/small-model/client.js` | Una llamada de generación de texto, con plazo |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R4, R6, R7.

**`crates/af-core/src/model.rs`:**

```rust
/// Con qué CLI y qué modelo se hacen los turnos auxiliares.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ModeloAuxiliar {
    /// El identificador de la CLI.
    pub agente: String,
    /// El modelo. Sin valor, el predeterminado de la CLI.
    pub modelo: Option<String>,
}
```

**`crates/af-core/src/ipc.rs`:**

- Órdenes: `SetAuxiliaryModel { auxiliar: Option<ModeloAuxiliar> }` y `AskAuxiliary { prompt: String }`.
- Respuesta nueva: `CommandResult::AuxiliaryReply { texto: String }`.
- Evento `AuxiliaryChanged { auxiliar: Option<ModeloAuxiliar> }` y campo `Snapshot.auxiliar: Option<ModeloAuxiliar>`.
- `PROTOCOL_VERSION` sube en 1.

`AskAuxiliary` sirve para el botón «Probar» de Ajustes (fase OC-14) y para los tests.

**Módulo nuevo `crates/af-engine/src/auxiliary.rs`:**

```rust
const AUX_KEY: &str = "modelo_auxiliar";
const AUX_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_AUX_JOBS: usize = 2;
const MAX_AUX_PROMPT_CHARS: usize = 60_000;
const MAX_AUX_REPLY_CHARS: usize = 20_000;
/// Va delante de todo encargo auxiliar.
const AUX_PREAMBLE: &str = "Responde solo con el texto que se te pide. No uses herramientas, no leas ni escribas archivos y no hagas preguntas.\n\n";

/// Para qué se pidió un turno auxiliar. Cada fase que lo use añade aquí su variante.
pub(crate) enum AuxPurpose {
    /// `Command::AskAuxiliary`: la respuesta vuelve a quien preguntó.
    Ask { reply: oneshot::Sender<CommandResult> },
}

/// Un turno auxiliar en marcha o esperando sitio.
pub(crate) struct AuxJob {
    purpose: AuxPurpose,
    prompt: String,
    driver: Option<Driver>,
    handle: Option<ProcessHandle>,
    stdin: Option<mpsc::UnboundedSender<StdinOp>>,
    /// Lo que ha escrito el modelo hasta ahora.
    text: String,
    /// El texto final, si el driver lo dio.
    final_text: Option<String>,
    deadline: Instant,
}

/// El estado de los turnos auxiliares.
#[derive(Default)]
pub(crate) struct Auxiliary {
    pub modelo: Option<ModeloAuxiliar>,
    running: HashMap<u64, AuxJob>,
    waiting: VecDeque<(u64, AuxJob)>,
    next: u64,
}

impl Actor {
    pub(crate) fn load_auxiliary(&mut self);
    pub(crate) fn set_auxiliary_model(&mut self, auxiliar: Option<ModeloAuxiliar>) -> CommandResult;
    /// Hay modelo auxiliar elegido y su CLI existe.
    pub(crate) fn aux_available(&self) -> bool;
    /// Pide un turno auxiliar. Devuelve `false`, sin hacer nada más, si no hay modelo auxiliar.
    pub(crate) fn request_aux(&mut self, purpose: AuxPurpose, prompt: String) -> bool;
    pub(crate) fn on_aux_ready(&mut self, job: u64, executable: Result<Executable, String>);   // async: lanza el proceso
    pub(crate) fn on_aux_line(&mut self, job: u64, line: &[u8]);
    pub(crate) fn on_aux_exited(&mut self, job: u64);
    pub(crate) fn has_aux_jobs(&self) -> bool;
    pub(crate) fn check_aux_deadlines(&mut self);
    /// Reparte el resultado según el propósito. Las fases posteriores añaden brazos aquí.
    fn on_aux_done(&mut self, purpose: AuxPurpose, result: Result<String, String>);
}
```

Campo nuevo en `Actor`: `auxiliary: auxiliary::Auxiliary`. Variantes nuevas en `Message`: `AuxReady { job: u64, executable: Result<Executable, String> }`, `AuxLine { job: u64, line: Vec<u8> }` y `AuxExited { job: u64 }`.

**Reglas:**

1. `set_auxiliary_model(Some(m))`: `BadRequest` si `m.agente` no está en el registro, o si su familia es `Familia::HeadlessNdjson` («Agy no puede ser el modelo auxiliar»). `modelo: Some("")` se guarda como `None`. Guarda con `write_json(AUX_KEY, …)`, emite `AuxiliaryChanged`, devuelve `Done`. Con `None`: borra el ajuste.
2. `request_aux`: si `!self.aux_available()`, devuelve `false`. Recorta `prompt` a `MAX_AUX_PROMPT_CHARS` (en límite de carácter). Si hay menos de `MAX_AUX_JOBS` en marcha lo arranca; si no, lo deja en `waiting`.
3. **Arrancar:** como `begin_turn`, localiza la CLI fuera del actor (`self.located`, `af_providers::locate::locate`) y vuelve con `Message::AuxReady`.
4. **`on_aux_ready`** construye el plan con `af_providers::plan_turn` y estos valores, sin excepción:

   | Campo de `TurnSpec` | Valor |
   |---|---|
   | `mode` | `ModoPermisos::SoloLectura` |
   | `model` | el del ajuste |
   | `effort`, `resume`, `bridge`, `max_budget_usd` | `None` |
   | `prompt` | `AUX_PREAMBLE` + el encargo. **Sin** `context::prompt`: no lleva manifiesto de raíces ni instrucciones |
   | `attachments` | vacío |
   | `cwd` | la carpeta `data_dir/auxiliar` (créala si falta), convertida a ruta de Linux si la CLI corre en WSL, **igual que `visible_cwd` en `start_turn`** |
   | `add_dirs`, `disallowed` | vacíos |
   | `denials` | `&Denials::default()` |
   | `repo_settings`, `repo_mcp` | `false` |
   | `state_dir` | `self.state_dir_of(&manifest, &ConversacionId("auxiliar".to_owned()))` |

   Lanza el proceso igual que `start_turn` (mismo `EnvSpec`, `StdinMode::Piped`, `Labels::new().with("auxiliar", job.to_string())`) y arranca una bomba como `turn_pump` que manda `AuxLine` y `AuxExited`. Llama a `driver.start()` y aplica sus acciones (regla 5).
5. **Acciones del driver:** `Action::Write` y `Action::CloseStdin` van a su `stdin`; `Action::Stop` cancela el proceso; `Action::Ask { key, .. }` se responde al momento con `driver.answer(&key, false, Some("El turno auxiliar no usa herramientas."))` y se aplican las acciones que devuelva; `Action::Event(e)`: con `AgentEvent::TextDelta` se añade a `text`, con `AgentEvent::Message` se pone en `text` si estaba vacío, con `AgentEvent::TurnCompleted` se guarda su texto final si lo trae. El resto de eventos se ignora.
6. **Terminar** (`on_aux_exited`): si `driver.outcome()` es `Some(Outcome::Success)`, el resultado es `Ok(final_text o, si falta, text)`, recortado de espacios y a `MAX_AUX_REPLY_CHARS`; un texto vacío es `Err("el modelo auxiliar no respondió")`. En cualquier otro caso, `Err` con el mensaje del `Outcome::Failed` o «el turno auxiliar terminó sin responder». Después arranca el siguiente de `waiting` y llama a `on_aux_done`.
7. **Plazo:** en `Actor::run`, un `tokio::time::interval` de 1 s con la guarda `if self.has_aux_jobs()`, que llama a `check_aux_deadlines`. Un trabajo vencido se cancela (soltar su `handle`) y termina con `Err("el turno auxiliar tardó demasiado")`.
8. `on_aux_done` con `AuxPurpose::Ask { reply }`: manda `CommandResult::AuxiliaryReply { texto }` o `CommandResult::Error { code: ErrorCode::Internal, message }`.
9. `Command::AskAuxiliary` se atiende en `Actor::run`, antes del brazo genérico, como `Command::Orchestrate`: llama a `request_aux(AuxPurpose::Ask { reply }, prompt)`. Si devuelve `false` hay que responder `Error { code: ErrorCode::ProviderMissing, message: "No hay modelo auxiliar: elígelo en Ajustes → Proveedores." }`; como `reply` se movió dentro, comprueba `aux_available()` **antes** de llamar. Añade `Command::AskAuxiliary { .. }` a la lista de órdenes que `handle` rechaza con «esta orden no llega al motor por aquí».
10. Un turno auxiliar **no** pertenece a ninguna conversación: no reserva carpetas, no avisa, no aparece en el Inbox y no guarda mensajes. Su consumo solo va al registro (`tracing::info!`).
11. Al apagar (`shutdown`), los trabajos en marcha se sueltan.

**`crates/fake-agent/src/claude.rs`:** palabra nueva para los tests. Si alguna línea del prompt empieza por `FAKE-RESPUESTA:`, la respuesta es el resto de esa línea (recortado), en lugar de «Turno N. Recibí: …». Va antes de las demás ramas de `run`. Documéntalo en la cabecera del archivo.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-13 -b task/OC-13-turno-auxiliar main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-13
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-13` en `en_curso`, con `"rama": "task/OC-13-turno-auxiliar"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-13: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** recetas R1 y R2 (pasos 1 a 4). Añade el campo `auxiliary` al `Actor` y `auxiliar` a la instantánea.
- **Aceptación:** compila; existe `ui/src/generated/ModeloAuxiliar.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. El ajuste

- **Archivos:** crea `crates/af-engine/src/auxiliary.rs`; modifica `crates/af-engine/src/lib.rs` y, si `read_json` y `write_json` siguen privados, `crates/af-engine/src/roles.rs` (hazlos `pub(crate)`).
- **Pasos:** `load_auxiliary` (llámala en `Engine::start`), `set_auxiliary_model` (regla 1), `aux_available`. Conecta la orden.
- **Aceptación:** compila sin avisos.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Lanzar y recoger

- **Archivos:** `crates/af-engine/src/auxiliary.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** reglas 2 a 7 y 10 a 11: `request_aux`, las tres variantes de `Message` con sus brazos en `Actor::run`, `on_aux_ready`, `on_aux_line`, `on_aux_exited`, el plazo.
- **Aceptación:** compila sin avisos.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. La orden de prueba y la palabra de fake-agent

- **Archivos:** `crates/af-engine/src/auxiliary.rs`, `crates/af-engine/src/lib.rs`, `crates/fake-agent/src/claude.rs`.
- **Pasos:** reglas 8 y 9, y `FAKE-RESPUESTA:` en `fake-agent` con un test en `crates/fake-agent/tests/claude.rs`.
- **Aceptación:** el test de `fake-agent` pasa.
- **Verificación:** `cargo test -p fake-agent`

### Tarea 5. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `without_an_auxiliary_model_nothing_runs`: `AskAuxiliary` devuelve `ProviderMissing`.
  2. `the_auxiliary_model_is_validated_and_kept`: `agy` da `BadRequest`; un agente inexistente da `BadRequest`; `claude` con modelo `haiku` se guarda, aparece en la instantánea y sigue tras `core.restart()`; `None` lo borra.
  3. `an_auxiliary_turn_returns_only_the_text`: con `claude` elegido, `AskAuxiliary { prompt: "FAKE-RESPUESTA: listo" }` devuelve `AuxiliaryReply { texto: "listo" }`; la instantánea no tiene ninguna conversación nueva.
  4. `auxiliary_turns_run_read_only_and_without_tools`: `AskAuxiliary { prompt: "args" }` devuelve la línea de comandos de `fake-agent`; contiene `plan` (el modo de solo lectura de Claude) y **no** contiene `--mcp-config` ni `--resume`.
  5. `three_auxiliary_turns_at_once_all_answer`: tres `AskAuxiliary` lanzadas a la vez desde tres clientes devuelven las tres su respuesta.
- **Aceptación:** los cinco pasan.
- **Verificación:** `cargo test -p af-core-host --test host auxiliary`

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
  3. En `docs/tracker.html`, pon `OC-13` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz y los títulos automáticos (OC-14).
- Elegir un modelo auxiliar por defecto: el ajuste nace vacío.
- Mostrar el consumo de los turnos auxiliares.
- Salida estructurada garantizada: quien necesite JSON lo pide en su encargo y lo valida.
- Agy.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Con Claude en WSL el turno auxiliar falla por la carpeta | `cwd` del plan no se convirtió a ruta de Linux. Copia el cálculo de `visible_cwd` de `start_turn` |
| El test 3 devuelve «Turno 1. Recibí: Responde solo…» | `FAKE-RESPUESTA:` se buscó solo en la primera línea: el preámbulo va delante. Busca en todas las líneas |
| El test 4 no encuentra `plan` | Se lanzó con otro modo que `SoloLectura` |
| El actor se bloquea | Se localizó la CLI dentro del actor en lugar de fuera (R6) |
| `use of moved value: reply` | Regla 9: comprueba `aux_available()` antes de mover `reply` dentro de `AuxPurpose::Ask` |
| El temporizador de plazos despierta al núcleo en reposo | Falta la guarda `if self.has_aux_jobs()` en el `select!` |

## Definición de hecho

- Sin modelo auxiliar elegido no se lanza ningún proceso.
- Con él, un encargo devuelve solo el texto del modelo, en modo de solo lectura, sin puente MCP, sin sesión y en una carpeta vacía.
- Hay tope de dos a la vez, cola para el resto y plazo de 90 s.
- Los cinco tests de `host.rs` y el de `fake-agent` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-13` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-13: el núcleo lanza turnos auxiliares de una sola vuelta con la CLI y el modelo que elija el usuario`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-13 de AgentForge V2: «Turno auxiliar: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-13-turno-auxiliar.md

Reglas:
- Sigue las tareas de fase-13-turno-auxiliar.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-13: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-13 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
