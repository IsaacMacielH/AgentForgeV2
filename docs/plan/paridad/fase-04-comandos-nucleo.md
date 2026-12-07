# Fase 4. Catálogo dinámico de comandos y precedencia: núcleo

**Tarea:** `PP-04` · **Rama:** `task/PP-04-comandos-nucleo` · **Depende de:** `PP-01`, `PP-03` · **Toca:** `af-core`, `af-providers`, `af-engine`, `fake-agent`, `af-core-host`, `ui/src/generated`

## Objetivo

Descubrir y persistir en caché el catálogo de comandos `/` de cada proveedor (global y de primera raíz cuando `Q23` está aceptada), dejar de descartar `available_commands_update` en ACP (`acp.rs:751`), aplicar la precedencia `D1` entre `/anthill`, el proveedor activo y los comandos guardados en AgentForge, y evitar inyectar dos veces una misma `$skill`.

## Tareas

### 1. Contratos (`crates/af-core`, recetas R1, R2 y R3)

1. En `model.rs`, añade `OrigenComando`, `AccionComando` y `ComandoProveedor` tal como especifica el apartado 2.2 de `00-guia-comun.md`.
2. En `ipc.rs`:
   - Añade a `ProviderInfo`:
     - `#[serde(default)] pub version_cli: Option<String>`
     - `#[serde(default)] pub comandos: Vec<ComandoProveedor>`
   - Añade a `Espacio` (`model.rs`):
     - `#[serde(default)] pub comandos_proveedor: BTreeMap<String, Vec<ComandoProveedor>>` (o en `ConversationInfo`: `#[serde(default)] pub comandos_proyecto: Vec<ComandoProveedor>`, calculado en memoria por el actor sin engordar cada fila de `espacios` en SQLite; **usa `comandos_proyecto: Vec<ComandoProveedor>` en `ConversationInfo`** para no escribir catálogos efímeros dentro de la tabla `espacios`).
   - Añade a `Command::SendMessage` y `Command::QueueMessage`:
     - `#[serde(default)] pub command_source: Option<OrigenComando>`
   - Añade a `MensajeEnCola` (`model.rs`):
     - `#[serde(default)] pub origen_comando: Option<OrigenComando>`
   - En `crates/af-core/src/agent.rs`, añade variante a `AgentEvent`:
     - `AvailableCommands { commands: Vec<ComandoProveedor> }`
   - Sube `PROTOCOL_VERSION` en 1 y actualiza `every_command_round_trips` y `e2e/`.

### 2. Clasificación y descubrimiento en `crates/af-providers`

1. Crea `crates/af-providers/src/commands.rs` (puro):
   - Constante `pub const MAX_COMMANDS: usize = 250;`.
   - `classify_claude_command(raw: RawClaudeCommand) -> ComandoProveedor`:
     - `ControlLocal` para: `"model"`, `"effort"`, `"clear"`, `"rename"`, **solo si `raw.builtin`**.
     - `AbrirTui`, **solo si `raw.builtin`**, para los integrados exclusivamente interactivos: `"config"`, `"mcp"`, `"doctor"`, `"login"`, `"logout"`, `"theme"`, `"vim"`, `"color"`, `"focus"`, `"auto-mode-setup"`, `"import"`.
     - `EnviarTexto` para el resto (`/compact`, `/code-review`, `/init`, `/context`, skills, comandos personalizados y prompts MCP `/mcp__...`).
   - `codex_commands(skills: &[CodexSkill]) -> Vec<ComandoProveedor>`:
     - Entradas integradas de Codex App:
       - `RpcProveedor`: `compact` (`"Compacta el historial del hilo"`, `"[instrucciones]"`), `review` (`"Revisa los cambios del repositorio"`, `"[rama|commit]"`), `undo` (`"Revierte el último turno en el hilo"`, `""`).
       - `ControlLocal`: `model`, `permissions`, `plan`, `clear`, `new`, `fork` (bifurcación local de AgentForge, no `thread/fork`), `rename`.
       - `AbrirTui`: `mcp`, `status`, `doctor`, `login`.
     - Añade después las skills devueltas por `skills/list` (`integrado: false`, `accion: EnviarTexto`, `ruta_skill: Some(path)`), hasta `MAX_COMMANDS`.
2. En `acp.rs`:
   - En `line 751`, saca `"available_commands_update"` de la lista descartada y decodifica `update.availableCommands` (`name`, `description`, `input.hint` si viene) emitiendo `AgentEvent::AvailableCommands { commands }` (clasificando `"clear"` / `"new"` / `"models"` como `ControlLocal`, y el resto como `EnviarTexto`).
   - En `discover.rs` (`probe_acp`), recoge también cualquier `available_commands_update` recibido tras `session/new` hacia `Probe.comandos`, y lee `agentInfo.version` hacia `Probe.version_cli`.
3. En `discover.rs` (`probe_codex`):
   - Lee la versión de `userAgent` en la respuesta a `initialize` hacia `Probe.version_cli`.
   - Llama a `Rpc::call("skills/list", json!({"cwds": [work]}))` (en `work` vacío para leer solo las skills globales del usuario, respetando `Q23`) y construye `Probe.comandos` con `codex_commands`.
4. En `discover.rs` (`probe_ndjson`, `agy`):
   - **No lances ningún comando nuevo contra `agy` (`Q11`).** `Probe.comandos` queda `None` (vacío).

### 3. Caché, frontera `Q23` por proyecto y precedencia `D1` (`crates/af-engine`)

1. En `providers.rs` (`Known`): añade `#[serde(default)] version_cli: Option<String>` y `#[serde(default)] comandos: Vec<ComandoProveedor>` para que el catálogo global sobreviva en SQLite a reinicios sin red. Al recibir `AgentEvent::AvailableCommands` durante un turno, actualiza el catálogo de esa conversación/proveedor.
2. **Descubrimiento de primera raíz bajo `Q23`:**
   - Cuando una conversación abre o acepta la configuración de su primera raíz (`raices[0].estado_config` es `SinConfiguracion` o `Cargada`, nunca `SinCargar` ni `Rechazada`, y **jamás** sobre `raices[1..]`), lanza en segundo plano (R6, cacheado por `(proveedor, ruta_primera_raiz, estado_config)`) el sondeo de comandos/skills de esa carpeta:
     - Claude: `claude::init::read_init` en `raices[0].ruta` (sin `--setting-sources user`, porque la raíz ya es `SinConfiguracion` o `Cargada`).
     - Codex: `skills/list` con `cwds: [raices[0].ruta]`.
     - OpenCode (`D4`): une las skills locales del proyecto leídas por el lector sin ejecución de `skills.rs` (`.agentforge/skills`, `.opencode/skills`, `.claude/skills` de `raices[0]`), ya que `opencode acp` no las incluye en `available_commands_update`.
   - Si `raices[0].estado_config` pasa a `Rechazada`, vacía al instante `comandos_proyecto` de esa conversación.
3. **Precedencia `D1` en `SendMessage` y `QueueMessage`:**
   - Paso 1: `/anthill` se atiende **siempre antes que nada** (como ya hace `AH-10`), cualquiera que sea `command_source`.
   - Paso 2: si `command_source == Some(OrigenComando::AgentForge)`, expande con `saved_texts::expand_command`.
   - Paso 3: si `command_source == Some(OrigenComando::Proveedor)`, **no** llames a `saved_texts::expand_command`: envía el texto directo al proveedor.
   - Paso 4 (escrito a mano, `command_source == None`): si `/nombre` coincide con un comando conocido del proveedor activo (global o `comandos_proyecto`), gana el proveedor (no expande `TextoGuardado`); solo si el proveedor no tiene `/nombre`, prueba `saved_texts::expand_command`; y si tampoco coincide, pasa el texto tal cual al turno.
   - Paso 5 (deduplicación de `$skill`, `D1`): al construir `skills_block` en `skills.rs`, si el mensaje empieza por `/<nombre>` de un comando/skill del proveedor o (desde `PP-06`) viaja como `UserInput::Skill`, excluye `<nombre>` de `named_skills` para no inyectar dos veces el mismo cuerpo en `<instrucciones-adjuntas>`.

### 4. `fake-agent` y ajustes mínimos de interfaz

1. `crates/fake-agent/src/acp.rs`: tras responder a `session/new`, emite una notificación `session/update` con `sessionUpdate: "available_commands_update"` (`compact`, `review`, `init`).
2. `crates/fake-agent/src/codex.rs`: responde a `skills/list` con una skill global `"accesibilidad"` y, si `cwds[0]` contiene `.agents/skills/<nombre>/SKILL.md`, devuélvela también.
3. Regenera `ui/src/generated` y ajusta llamadas existentes si hace falta (`command_source: null`).

## Tests

- Unitarios en `af-providers/src/commands.rs` y `acp.rs`: `available_commands_update` ya no se descarta y produce `AgentEvent::AvailableCommands`; clasificación de comandos de Claude y Codex.
- `host.rs`:
  - `provider_commands_are_discovered_and_cached_across_restart`
  - `d1_precedence_keeps_anthill_first_then_provider_then_saved_command`
  - `unaccepted_repo_config_hides_project_commands_under_q23`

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

El núcleo descubre, clasifica y guarda en caché los comandos de Claude, Codex y OpenCode con `fake-agent`, respeta `Q23` estrictamente en raíces sin aceptar o secundarias, aplica `D1` sin que un comando guardado eclipse al proveedor ni un comando externo eclipse `/anthill`, y toda la suite pasa en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Un comando de repositorio no se hace pasar por integrado:** la clasificación `ControlLocal` y `AbrirTui` exige `builtin == true`. Un `.claude/commands/compact.md` del repositorio se queda en `EnviarTexto` con `integrado: false`, y la fusión de `PP-05` no le deja tapar el integrado del mismo nombre.
2. **Sondeo de la primera raíz (`Q23`):** solo si `self.config.discover` es `true` (con `AF_NO_DISCOVERY=1` no se lanza nada, igual que hoy). En Claude, quita `--setting-sources user` solo si `raices[0].estado_config == Cargada`, y quita `--strict-mcp-config` solo si además la raíz tiene `.mcp.json` (igual que `claude/plan.rs` y `lib.rs` al lanzar un turno). Con `SinConfiguracion` se mantienen las dos banderas. Parametriza `read_init(..., repo_settings: bool, repo_mcp: bool)`.
3. **`.claude/commands/` no reclasifica la raíz:** `af-workspace/src/config.rs` decide a propósito que `.claude/commands/` no es configuración ejecutable (test `what_does_not_count`). Esta fase no lo cambia. Si crees que debe cambiar, déjalo como pregunta al dueño en la nota del tracker.
4. **Skills de OpenCode en «/»:** solo entran como comandos nativos de OpenCode las skills que la CLI lee (`.opencode/skills`, `.claude/skills`). Las de `.agentforge/skills` siguen en `$` de AgentForge, con su cuerpo en `<instrucciones-adjuntas>`, y no aparecen como fila de OpenCode.
5. **La ruta de las skills de Codex sobrevive:** `ComandoProveedor.ruta_skill` se rellena con el `path` de `skills/list` y se guarda en `Known` con el resto del catálogo. `PP-06` la necesita para `UserInput::Skill`.
6. **La cola conserva el origen:** `message_queue.rs:72` y `:173` llaman a `send_message` sin `origen_comando`. Pásalo en las dos rutas. Test: `a_queued_provider_command_keeps_its_source`.
7. **Paso 5 (`$skill`):** si una skill de proyecto de AgentForge (`.agentforge/skills/<nombre>`) y una skill global del proveedor comparten nombre, gana la de proyecto (`skills.rs`, proyecto antes que global) y va en `<instrucciones-adjuntas>`; la del proveedor no se envía.
