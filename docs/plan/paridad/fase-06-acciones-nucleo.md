# Fase 6. Acciones estructuradas y RPCs de Codex: núcleo

**Tarea:** `PP-06` · **Rama:** `task/PP-06-acciones-nucleo` · **Depende de:** `PP-04` · **Toca:** `af-core`, `af-providers`, `af-engine`, `fake-agent`, `af-core-host`, `ui/src/generated`

## Objetivo

Conectar en el núcleo y en el driver de `codex-app-server` las órdenes que Codex no acepta como texto `/comando` en `turn/start` (`/compact` → `thread/compact/start`, `/review` → `review/start`, `/undo` → `thread/revert`) y el envío nativo de `$skill` mediante `UserInput::Skill { name, path }` sin duplicar `<instrucciones-adjuntas>` (`D1`).

## Tareas

### 1. Contratos (`crates/af-core/src/ipc.rs`, receta R1)

1. Añade `AccionProveedor`:
   ```rust
   /// Una operación estructurada sobre la sesión del proveedor activo.
   #[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
   #[serde(tag = "kind", rename_all = "snake_case")]
   #[ts(export)]
   pub enum AccionProveedor {
       /// Compactar el contexto de la sesión (`/compact`).
       Compact {
           /// Instrucciones opcionales de resumen.
           #[serde(default)]
           instructions: Option<String>,
       },
       /// Revisar cambios con el revisor nativo del proveedor (`/review`).
       Review {
           /// Rama, commit o instrucción opcional; vacío revisa cambios sin confirmar.
           #[serde(default)]
           target: Option<String>,
       },
       /// Revertir el último turno en el proveedor (`/undo` en Codex).
       UndoTurn,
   }
   ```
2. Añade a `Command`:
   ```rust
   /// Ejecuta una acción nativa del proveedor sobre la conversación (`compact`, `review`, `undo`).
   RunProviderAction {
       /// La conversación.
       conversation: ConversacionId,
       /// Qué acción ejecutar.
       action: AccionProveedor,
   },
   ```
3. Sube `PROTOCOL_VERSION` en 1 y actualiza `every_command_round_trips` y `e2e/`.

### 2. Driver de Codex (`crates/af-providers/src/codex.rs` y `driver.rs`)

1. Amplía `CodexTurn` con:
   - `pub operation: CodexOperation` (`Prompt` por defecto, `Compact`, `Review { target: Option<String> }`, `RevertLastTurn`).
   - `pub native_skills: Vec<CodexSkillRef>` (`{ pub name: String, pub path: String }`).
2. En `codex.rs`:
   - Cuando `operation == CodexOperation::Prompt` y `!native_skills.is_empty()`, incluye en el array `input` de `turn/start` un elemento `{"type": "skill", "name": s.name, "path": s.path}` por cada skill antes del bloque `{"type": "text", "text": prompt}`.
   - Cuando `operation == CodexOperation::Compact` (requiere `resume: Some(thread_id)`), tras `thread/resume` envía `thread/compact/start` con `{"threadId": thread_id}` y espera `thread/compacted` o `turn/completed`, emitiendo un resumen/aviso al transcript.
   - Cuando `operation == CodexOperation::Review { target }`, tras `thread/start` o `thread/resume` envía `review/start` con `{"threadId": thread_id, "target": ...}` (cambios sin confirmar si `target` está vacío, o instrucciones personalizadas si trae texto) y decodifica los deltas/ítems de revisión como mensajes del asistente.
   - Cuando `operation == CodexOperation::RevertLastTurn`, envía `thread/revert` sobre `thread_id` y confirma al recibir `thread/reverted`.

### 3. Despacho en el motor y deduplicación de `$skill` (`crates/af-engine`)

1. En `Actor::run_provider_action(conversation, action)`:
   - Rechaza con `Busy` si hay turno o TUI abiertos.
   - En Codex:
     - `Compact` y `UndoTurn` exigen que exista `state.provider_session` (si aún no hay hilo, devuelve `BadRequest`: `"Aún no hay ningún turno en esta conversación."`).
     - Lanza un turno especial con `CodexOperation::Compact`, `Review` o `RevertLastTurn`.
   - En Claude y OpenCode:
     - `Compact { instructions }` reenvía como turno de texto `/compact` (con `instructions` detrás si las hay) y `command_source: Some(OrigenComando::Proveedor)`.
     - `Review { target }` reenvía `/code-review` (Claude) o `/review` (OpenCode) con `target`.
     - `UndoTurn` devuelve `BadRequest` indicando usar Deshacer / Restaurar snapshot de AgentForge.
2. **Envío nativo de `$skill` en Codex (`D1`):**
   - Cuando `conversacion.agente == "codex"`, para cada nombre detectado por `skills::named_skills(&text)` que exista en el catálogo de Codex con `ruta_skill` (guardada en `Known` por `PP-04`), añádelo a `CodexTurn.native_skills` y **exclúyelo** de `skills::skills_block` para no duplicar `<instrucciones-adjuntas>` en el prompt.

### 4. `fake-agent` (`crates/fake-agent/src/codex.rs`)

1. Soporta en `fake-agent` `thread/compact/start` (emite notificación `thread/compacted` y `turn/completed`), `review/start` (emite un mensaje del asistente `"Revisión simulada: 0 fallos"` y `turn/completed`), `thread/revert` (emite `thread/reverted`), y refleja en el modo `args` las entradas `type: "skill"` recibidas en `turn/start`.

## Tests

- Unitarios en `af-providers/src/codex.rs`: serialización de `thread/compact/start`, `review/start`, `thread/revert` y `UserInput::Skill`.
- `host.rs`:
  - `codex_compact_and_review_run_over_app_server_rpc`
  - `codex_native_dollar_skill_sends_skill_input_without_duplicating_attached_block`
  - `compact_before_first_turn_is_rejected_cleanly`

## Verificación

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
cargo fmt --all
cargo clippy -p af-core -p af-providers -p af-engine -p fake-agent -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-providers
cargo test -p af-engine
cargo test -p fake-agent
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test
```

## Hecho cuando

Codex ejecuta `/compact`, `/review`, `/undo` y `$skill` por métodos JSON-RPC tipados de `app-server` sin enviar cadenas `/comando` crudas al modelo, no se duplican bloques `<instrucciones-adjuntas>` y toda la verificación pasa en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **De dónde sale `path`:** de `ComandoProveedor.ruta_skill` (`PP-04`), que sobrevive a reinicios. Sin `ruta_skill`, la skill no viaja como `UserInput::Skill` y sigue el camino de `<instrucciones-adjuntas>`.
2. **`/skill` además de `$skill`:** si el mensaje empieza por `/<nombre>` y `<nombre>` es una skill de Codex con `ruta_skill` (y `command_source != Some(AgentForge)`), también se adjunta como `CodexSkillRef` y se quita el `/<nombre>` del texto. `codex app-server` no interpreta `/nombre` en `turn/start`.
3. **Precedencia de ámbito:** si hay una skill de proyecto de AgentForge con el mismo nombre, gana ella (precisión 7 de `PP-04`) y no se envía `UserInput::Skill`.
4. **`/fork` no es una acción de proveedor:** es la bifurcación local de AgentForge (`fork_conversation`), que `PP-07` invoca desde la interfaz. Esta fase no usa `thread/fork`.
5. **`Review` en Claude:** `/code-review`, el nombre medido en `2.1.323`. Si el catálogo descubierto no lo tiene, devuelve `BadRequest` con el motivo en vez de enviar texto a ciegas.
