# Fase 08. Consumo y contexto: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-08` |
| Función | Fila 5 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-08-consumo-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-08` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Hoy el consumo que informa cada CLI solo se escribe en el registro. Esta fase lo guarda: tokens y coste de cada turno en su mensaje, y en la conversación el total acumulado y cuánto ocupa la ventana de contexto. La interfaz que lo muestra es la fase OC-09.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/agent.rs` | `AgentEvent::Usage` |
| `crates/af-providers/src/claude/decode.rs` | Dónde se emite `AgentEvent::Usage` (en el evento `result`) y cómo se leen los mensajes `assistant` |
| `crates/af-providers/src/codex.rs` | El brazo `"thread/tokenUsage/updated"` |
| `crates/af-providers/src/acp.rs` | `on_prompt_done` y el brazo que hoy ignora `usage_update` |
| `fixtures/providers/claude/2.1.286/simple.jsonl` | El `result` trae `modelUsage.<modelo>.contextWindow`; cada `assistant` trae `message.usage` |
| `fixtures/providers/codex/0.164.0/simple.jsonl` | `tokenUsage.last.inputTokens` y `tokenUsage.modelContextWindow` |
| `crates/af-engine/src/lib.rs` | `apply_events` (el brazo `AgentEvent::Usage`), `LiveTurn` |
| `crates/af-engine/src/writers.rs` | `complete_turn` |
| `crates/fake-agent/src/claude.rs` | `Stream::result` emite `input_tokens: 12`, `output_tokens: 5` y `total_cost_usd: 0.0001` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/work-status/contextUsage.ts` | Porcentaje de la ventana de contexto |
| `packages/ui/src/components/layout/contextBreakdown.ts` | Totales de la sesión y del último mensaje |
| `packages/docs/content/docs/context.mdx` | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3, R7.

**`crates/af-core/src/agent.rs`**, dos campos nuevos en `AgentEvent::Usage`, los dos con `#[serde(default)]` y `#[ts(type = "number | null")]`:

```rust
/// Tokens que ocupaba la ventana de contexto en la última llamada al modelo.
context_tokens: Option<u64>,
/// Tamaño de la ventana de contexto del modelo.
context_window: Option<u64>,
```

**De dónde sale cada dato:**

| CLI | `context_tokens` | `context_window` |
|---|---|---|
| Claude | De cada mensaje `assistant`: `message.usage.input_tokens + cache_creation_input_tokens + cache_read_input_tokens`. El decoder recuerda el último y lo pone en el `Usage` que emite con `result` | El mayor `contextWindow` de `result.modelUsage.*` |
| Codex | `tokenUsage.last.inputTokens` | `tokenUsage.modelContextWindow` |
| OpenCode (ACP) | `used` del último `usage_update`. El driver lo recuerda y lo pone en el `Usage` de `on_prompt_done` | `size` de ese mismo `usage_update` |
| Agy | `None` | `None` (Q11: no se mide) |

Los campos `input_tokens`, `output_tokens` y `cost_micro_usd` **no cambian** de significado.

**`crates/af-core/src/model.rs`:**

```rust
/// Lo que consumió un turno, según su CLI.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsoTurno {
    /// Tokens de entrada.
    #[ts(type = "number | null")]
    pub tokens_entrada: Option<u64>,
    /// Tokens de salida.
    #[ts(type = "number | null")]
    pub tokens_salida: Option<u64>,
    /// Coste en millonésimas de dólar.
    #[ts(type = "number | null")]
    pub coste_micro_usd: Option<u64>,
}

/// El consumo acumulado de una conversación y cuánto ocupa su contexto.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UsoConversacion {
    /// Tokens de entrada de todos sus turnos.
    #[ts(type = "number")]
    pub tokens_entrada: u64,
    /// Tokens de salida de todos sus turnos.
    #[ts(type = "number")]
    pub tokens_salida: u64,
    /// Coste de todos sus turnos, en millonésimas de dólar.
    #[ts(type = "number")]
    pub coste_micro_usd: u64,
    /// Turnos que informaron de su consumo.
    pub turnos: u32,
    /// Tokens que ocupa ahora la ventana de contexto, si la CLI lo dice.
    #[ts(type = "number | null")]
    pub contexto_tokens: Option<u64>,
    /// Tamaño de la ventana de contexto, si la CLI lo dice.
    #[ts(type = "number | null")]
    pub contexto_ventana: Option<u64>,
}
```

- `Mensaje` gana `#[serde(default)] pub uso: Option<UsoTurno>`.
- `Conversacion` gana `#[serde(default)] pub uso: UsoConversacion`.
- `PROTOCOL_VERSION` sube en 1 (cambian tipos que viajan).

**`crates/af-engine/src/lib.rs`:**

- `LiveTurn` gana `context: (Option<u64>, Option<u64>)` (tokens y ventana), inicializado a `(None, None)`.
- En `apply_events`, el brazo de `AgentEvent::Usage` deja de solo registrar. Además del `tracing::info!` que ya hay:
  - **suma** `input_tokens`, `output_tokens` y `cost_micro_usd` a `turn.message.uso` (créalo con `UsoTurno::default()` si es `None`; un `None` que llega no cambia nada; un `Some` sobre `None` lo pone);
  - **sustituye** `turn.context.0` y `.1` por los nuevos cuando llegan con `Some`.
- Codex puede emitir varios `Usage` en un turno (uno por llamada): por eso se suma.

**`crates/af-engine/src/writers.rs`, `complete_turn`:** antes de `self.set_turn(id, state.clone())`, si el mensaje del turno tiene `uso: Some(uso)`:

```rust
let total = &mut conversacion.uso;
total.tokens_entrada += uso.tokens_entrada.unwrap_or(0);
total.tokens_salida += uso.tokens_salida.unwrap_or(0);
total.coste_micro_usd += uso.coste_micro_usd.unwrap_or(0);
total.turnos += 1;
```

y, con el `context` del turno: si `context.0` es `Some`, `total.contexto_tokens = context.0`; igual con `context.1` y `contexto_ventana`. Después `self.save_conversation(id)`. El `ConversationChanged` que ya emite `set_turn` lleva los valores nuevos.

**Cuándo se olvida el contexto:** en `set_agent`, si cambia el agente, y en `finish_turn`, donde se pone `provider_session = None`: `contexto_tokens = None` y `contexto_ventana = None`. Los totales no se tocan.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-08 -b task/OC-08-consumo-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-08
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-08` en `en_curso`, con `"rama": "task/OC-08-consumo-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-08: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/agent.rs`, `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, y los que el compilador señale.
- **Pasos:** añade los campos y los tipos. Arregla cada construcción de `AgentEvent::Usage`, `Mensaje` y `Conversacion` (el compilador las lista; son bastantes, también en tests y en `fake-agent`): `context_tokens: None, context_window: None`, `uso: None` y `uso: UsoConversacion::default()`. Sube `PROTOCOL_VERSION`.
- **Aceptación:** `cargo build --workspace` compila; existen `ui/src/generated/UsoTurno.ts` y `UsoConversacion.ts`.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Los drivers informan del contexto

- **Archivos:** `crates/af-providers/src/claude/decode.rs`, `crates/af-providers/src/codex.rs`, `crates/af-providers/src/acp.rs`.
- **Pasos:**
  1. Claude: campo nuevo en el decoder para el último contexto; se actualiza en cada `assistant` con `message.usage`; el `Usage` de `result` lo lleva, junto con el mayor `contextWindow` de `modelUsage`.
  2. Codex: los dos campos en el brazo de `thread/tokenUsage/updated`.
  3. ACP: saca `usage_update` de la lista de eventos ignorados; guarda `used` y `size` en el driver (no emite nada en ese momento) y úsalos en `on_prompt_done`. Si `on_prompt_done` no trae `usage` pero hubo `usage_update`, emite igualmente un `Usage` con los tokens en `None` y el contexto relleno.
  4. Tests, junto a los que ya hay en cada archivo, que leen los fixtures reales: Claude `simple.jsonl` da `context_window == Some(1_000_000)` y un `context_tokens` igual a la suma del último `assistant`; Codex `simple.jsonl` da `Some(258_400)` y `Some(14_363)`; ACP con un fixture que tenga `usage_update` da `Some(200_000)`.
- **Aceptación:** los tests nuevos y todos los de `af-providers` pasan.
- **Verificación:** `cargo test -p af-providers`

### Tarea 3. El motor acumula

- **Archivos:** `crates/af-engine/src/lib.rs`, `crates/af-engine/src/writers.rs`.
- **Pasos:** aplica los tres apartados del diseño sobre `af-engine`.
- **Aceptación:** sin avisos de clippy.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `each_turn_keeps_its_usage_and_the_conversation_adds_them_up`: dos turnos con `fake-agent`; el mensaje del agente de cada uno tiene `uso` con 12, 5 y 100; la conversación de la instantánea tiene `tokens_entrada == 24`, `tokens_salida == 10`, `coste_micro_usd == 200` y `turnos == 2`.
  2. `usage_survives_a_restart`: tras `core.restart()`, la instantánea conserva esos totales.
- **Aceptación:** los dos pasan.
- **Verificación:** `cargo test -p af-core-host --test host usage`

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
  3. En `docs/tracker.html`, pon `OC-08` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz (OC-09).
- Estimar tokens cuando la CLI no los da.
- Declarar tamaños de ventana en los manifiestos: solo se usa lo que la CLI informa.
- Cualquier dato de Agy.
- Presupuestos o avisos por consumo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Decenas de errores `missing field` | Es lo esperado en la tarea 1: añade los campos en cada construcción, sin cambiar nada más |
| El test de Claude da un contexto de 2 | Se leyó solo `input_tokens`: hay que sumar los dos de caché |
| El total se duplica | Se acumuló en `apply_events` y otra vez en `complete_turn`. El turno suma en `apply_events`; la conversación, una vez, en `complete_turn` |
| `ui/src/generated` cambia y falla `typecheck` | Algún archivo de la interfaz construye un `Mensaje` o una `Conversacion` de prueba: añádeles `uso` |
| Fallan scripts de `e2e/` por la versión del protocolo | Receta R1, paso 8 |

## Definición de hecho

- Cada mensaje de agente guarda su consumo, y cada conversación su total y su contexto.
- Claude, Codex y OpenCode informan de la ventana y de lo ocupado, con tests sobre fixtures reales.
- Agy no informa de nada y no falla.
- Los tests de `af-providers` y los dos de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-08` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-08: el núcleo guarda el consumo de cada turno y el total y el contexto de cada conversación`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-08 de AgentForge V2: «Consumo y contexto: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-08-consumo-nucleo.md

Reglas:
- Sigue las tareas de fase-08-consumo-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-08: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-08 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
