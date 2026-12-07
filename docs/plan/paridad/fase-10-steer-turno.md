# Fase 10. Mensaje en vivo durante el turno (*steer*)

**Tarea:** `PP-10` · **Rama:** `task/PP-10-steer-turno` · **Depende de:** `PP-01`, `PP-03` · **Toca:** `af-core`, `af-providers`, `af-engine`, `fake-agent`, `af-core-host`, `ui/src`, `e2e`

## Objetivo

Permitir inyectar un mensaje **en caliente dentro del turno en curso** (*Steer*, como `Ctrl+Enter` en Claude Desktop, Codex App y OpenCode Desktop) además de la cola para el turno siguiente (`QueueMessage`, `OC-02..03`), en las tres familias cuyo protocolo lo soporta con evidencia (`claude-stream-json`, `codex-app-server` con `turn/steer` y `opencode acp` con `_meta.steering.supported`).

## Tareas

### 1. Contratos (`crates/af-core/src/ipc.rs`, receta R1)

1. Añade a `ProviderInfo`:
   - `#[serde(default)] pub admite_steer: bool`
2. Añade a `Command`:
   ```rust
   /// Inyecta un mensaje de usuario en el turno que está corriendo ahora mismo.
   SteerMessage {
       /// La conversación.
       conversation: ConversacionId,
       /// El texto que se inyecta.
       text: String,
   },
   ```
3. Sube `PROTOCOL_VERSION` en 1 y actualiza `every_command_round_trips` y `e2e/`.

### 2. Soporte en `crates/af-providers`

1. **Codex (`codex.rs` y `driver.rs`):**
   - `admite_steer = true` en `codex.toml` (`admite_steer = true` en `Manifest`).
   - Guarda `active_thread_id` y `active_turn_id` al recibir `turn/started`.
   - Expón `Driver::steer(&mut self, text: &str) -> Result<Vec<Action>, SteerError>`: en `codex.rs` construye la petición JSON-RPC `turn/steer` con `{"threadId": thread_id, "expectedTurnId": turn_id, "input": [{"type": "text", "text": text}]}`.
2. **Claude (`claude/` y `driver.rs`):**
   - Lanza siempre los turnos de `claude-stream-json` con `--input-format stream-json` manteniendo `stdin` abierto mientras el turno está en `Running` (y cerrándolo cuando llega `result` o al cancelar), enviando el prompt inicial como frame JSON `{"type":"user","message":{"role":"user","content":...}}`.
   - `Driver::steer` escribe un nuevo frame `{"type":"user","message":{"role":"user","content":[{"type":"text","text":text}]}}` por `stdin`.
   - Comprueba con toda la suite existente de `fake-agent` (`claude.rs`) que mantener `stdin` abierto hasta `result` no bloquea la terminación del proceso cuando no hay más entrada (`claude -p --input-format stream-json` emite `result` al terminar el turno; al decodificar `result` en `driver.rs`, emite una `Action::CloseStdin` inmediata para que la CLI salga limpia con código `0`).
3. **OpenCode (`acp.rs` y `discover.rs`):**
   - En `discover.rs` (`probe_acp`) y `acp.rs` (`initialize`), lee `result._meta.steering.supported` (`bool`); si es `true` (medido en OpenCode `2.3.0`, `false` en `af-agent` / Openference), marca `admite_steer = true` y permite enviar una petición `session/prompt` adicional sobre el `sessionId` vivo.
4. **Agy (`Q11`) y Openference:** `admite_steer = false` (conservan únicamente la cola `QueueMessage`).

### 3. Motor (`crates/af-engine`) e interfaz (`ui/src/Composer.tsx`)

1. En `Actor::steer_message(conversation, text)`:
   - Verifica que `text.trim()` no esté vacío, que el proveedor tenga `admite_steer`, que el hilo no sea un worker de solo lectura y que el turno esté en `TurnState::Running` con canal `stdin` vivo (si está en `WaitingDecision` o ya terminó, devuelve `BadRequest` claro para que el usuario use la cola o responda la tarjeta).
   - Registra el mensaje del usuario en el transcript (`Parte::Text`) y envía los bytes por el `StdinSender` del proceso activo.
2. En `Composer.tsx`:
   - Mientras `isBusy(turn)` es `true` y `turn.state === "running"` (el discriminante de `TurnState` es `state`, `ipc.rs:1618`) y `provider?.admite_steer`:
     - `Enter` mantiene **Encolar** (comportamiento actual de `OC-03`, para no romper costumbre ni tests de cola).
     - Muestra junto a **Encolar** el botón secundario **Enviar ahora** (`data-testid="steer-message-button"`, atajo `Ctrl+Enter` dentro del compositor) que llama a `steer_message`.

### 4. `fake-agent`

1. En `fake-agent/src/claude.rs`, con `--input-format stream-json`, sustituye `io::stdin().lock().read_to_string` (`claude.rs:604`, espera al EOF) por lectura línea a línea en **todos** los escenarios, no solo en `slow`; sin esa bandera conserva `read_to_string`. Si no, todo turno normal de Claude se interbloquea: el driver espera `result` para cerrar `stdin` y `fake-agent` espera el EOF para emitir `result`.
2. En `fake-agent` (`claude.rs`, `codex.rs` y `acp.rs`), durante un turno `slow`, lee `stdin` en paralelo: si llega un mensaje de *steer* (`turn/steer` en Codex, segundo `user` en Claude o `session/prompt` en ACP), incluye `" [steer: <texto>]"` antes de cerrar el turno, y al recibir `CloseStdin` / terminar `result` sale con código `0`.

## Tests

- `af-providers`: `Action::CloseStdin` al recibir `result` en Claude; `turn/steer` con `expectedTurnId` en Codex.
- `host.rs`:
  - `steering_a_running_turn_injects_text_into_active_claude_and_codex_turns`
  - `steer_is_rejected_when_waiting_for_approval_or_unsupported`
- `e2e/tests/steer.spec.js`: durante un turno `slow`, pulsar **Enviar ahora** (`Ctrl+Enter`) inyecta el texto y la respuesta del turno en curso incluye `[steer: ...]`, mientras `cola.spec.js` sigue pasando entero.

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
powershell -File e2e\compilar.ps1
cd e2e
npx --no-install playwright test tests\steer.spec.js tests\cola.spec.js
```

## Hecho cuando

Claude, Codex y OpenCode admiten *steer* en caliente sin colgar ningún turno normal al cerrar `stdin` tras `result`, la cola `OC-02..03` sigue intacta y todos los tests pasan en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Depende de `PP-03`:** las dos fases cambian el encuadre de `stdin` de Claude en `fake-agent`. `PP-10` parte del de `PP-03` y lo extiende.
2. **Claude: no se pierde un *steer* en carrera con `result`.** El driver cuenta los frames `user` escritos y los `result` recibidos, y solo emite `Action::CloseStdin` cuando no queda ningún frame pendiente. Si el proceso termina con un *steer* sin atender (llegó tarde), el motor lo reencola como `MensajeEnCola` y lo dice con un `Parte::Notice`. **`[sin comprobar]`:** si Claude responde un `result` por frame o fusiona el segundo en el mismo turno no está medido y medirlo gasta tokens. Hasta que el dueño autorice esa medición, `claude.toml` lleva `admite_steer = false` y el código queda probado solo con `fake-agent`.
3. **OpenCode (ACP): el primer `session/prompt` no cierra el turno.** `AcpDriver` cuenta `prompts_in_flight`. Una respuesta con `stopReason: "cancelled"` de un prompt sustituido por el *steer* no falla el turno, y `TurnCompleted` + `CloseStdin` + `Stop` solo salen cuando `prompts_in_flight` llega a `0`. Test: `an_acp_steer_does_not_end_the_running_turn`.
4. **Orden en el transcript:** al aceptar un *steer*, el motor cierra el mensaje del agente en curso (`LiveTurn.message`), añade el mensaje del usuario y abre un mensaje nuevo del agente debajo para los deltas siguientes. Test: `steered_reply_appears_below_the_injected_message`.
