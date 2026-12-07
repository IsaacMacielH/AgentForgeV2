# Fase 3. Sondeo sin tokens de Claude por `initialize`

**Tarea:** `PP-03` · **Rama:** `task/PP-03-claude-initialize` · **Depende de:** — · **Toca:** `af-providers`, `af-engine`, `fake-agent`

## Objetivo

Sustituir en el sondeo de Claude el raspado de 60 s por pseudoterminal (`crates/af-providers/src/claude/models.rs`) por una petición estructurada `control_request` `{"subtype": "initialize"}` sobre `stream-json` (**0 tokens**, ~1 s), obteniendo de una sola vez la versión de la CLI, los modelos reales con sus niveles de esfuerzo por modelo (incluido Haiku 5.5) y la lista bruta de comandos/skills globales, dejando el PTY únicamente como respaldo para versiones antiguas que no entiendan `initialize`.

## Tareas

### 1. Módulo `crates/af-providers/src/claude/init.rs`

1. Define una estructura pura de decodificación y su ejecutor acotado:
   ```rust
   /// Lo que devuelve `control_request` `initialize` de Claude Code sin gastar tokens.
   #[derive(Debug, Clone, Default, PartialEq, Eq)]
   pub struct ClaudeInit {
       /// Versión reportada (`"2.1.323"`).
       pub version: Option<String>,
       /// Modelos con sus niveles de esfuerzo reales.
       pub models: Vec<ModeloInfo>,
       /// Comandos y skills anunciados (`name`, `description`, `argumentHint`, `builtin`).
       pub commands: Vec<RawClaudeCommand>,
   }

   #[derive(Debug, Clone, PartialEq, Eq)]
   pub struct RawClaudeCommand {
       pub name: String,
       pub description: String,
       pub argument_hint: String,
       pub builtin: bool,
   }
   ```
2. Escribe la función pura `parse_init_response(line: &str) -> Result<Option<ClaudeInit>, InitError>`:
   - Ignora líneas válidas de `type: "system"` (`hook_started`, `hook_response`, etc.).
   - Si `type == "control_response"`:
     - Si `response.subtype == "error"`, devuelve `Err(InitError::Unsupported(mensaje))`.
     - Si `response.subtype == "success"` y `response.request_id == "af-init-1"`, extrae de `response.response`:
       - `claude_code_version` → `version`.
       - `models` → `Vec<ModeloInfo>` omitiendo la fila `"value": "default"` (el selector de AgentForge ya tiene «Predeterminado de la CLI», igual que hacía `models.rs`), usando `value` como `id`, `displayName` como `nombre` y `supportedEffortLevels` (si `supportsEffort == true`) como `esfuerzos`. Respeta `MAX_MODELS` (`500`).
       - `commands` → `Vec<RawClaudeCommand>` recortando a un máximo de `250` entradas (`MAX_COMMANDS`), ignorando nombres vacíos o internos que empiecen por `__`.
3. Escribe `pub async fn read_init(executable: Executable, work: &Path, env: EnvAdditions) -> Result<ClaudeInit, InitError>`:
   - Lanza `executable` en `work` (carpeta temporal vacía) con argumentos:
     `["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--setting-sources", "user", "--strict-mcp-config"]`.
   - Tope de tiempo (`wall_timeout`): **`5 s` en Windows** (`executable.wsl().is_none()`) y **`10 s` en WSL**.
   - Escribe por `stdin` `{"type":"control_request","request_id":"af-init-1","request":{"subtype":"initialize"}}\n`.
   - En cuanto `parse_init_response` devuelva `Ok(Some(init))` o `Err(InitError::Unsupported(_))`, cierra `stdin` y termina el proceso de inmediato. Si vence el plazo sin respuesta, devuelve `Err(InitError::Timeout)`.

### 2. Conexión en `discover.rs` y `claude.toml`

1. En `discover.rs` (`probe_claude`):
   - Mantén `claude auth status --json` para determinar `EstadoProveedor`.
   - Si `estado == EstadoProveedor::Disponible`:
     - Llama siempre a `claude::init::read_init` (tarda ~1 s y no abre PTY, por lo que no depende de `!models_recent`).
     - Si devuelve `Ok(init)` con `!init.models.is_empty()`, usa `Some(init.models)` (y guarda `init.version` e `init.commands` en `Probe` para `PP-04`).
     - **Guardia del respaldo PTY:** llama a `claude::read_models` (el raspador PTY de 60 s) **solo si** `!models_recent` **y** `read_init` devolvió `Err(InitError::Unsupported(_))` (CLI antigua sin `initialize`). **Nunca** encadenes el PTY tras `InitError::Timeout` ni cuando `estado != Disponible` (evita bloqueos de `10 s + 60 s` con WSL frío o sin red).
2. En `crates/af-engine/src/providers.rs` (`info_of`, donde hoy se rellenan los esfuerzos vacíos con `manifest.efforts_of`): cuando un `ModeloInfo` de Claude ya trae su propia lista `esfuerzos` desde `initialize`, esa lista prevalece sobre `[esfuerzo].sin_esfuerzo` de `claude.toml` (así `haiku` en `2.1.323` conserva sus 5 niveles medidos, mientras que el respaldo estático sin sondeo sigue funcionando).

### 3. `fake-agent` (`crates/fake-agent/src/claude.rs`)

1. Cuando `fake-agent` corre en dialecto Claude con `--input-format stream-json`:
   - Si la primera línea de `stdin` es un JSON con `"type": "control_request"` y `request.subtype == "initialize"`:
     - Si `AF_FAKE_CLAUDE_NO_INIT=1`, responde `{"type":"control_response","response":{"subtype":"error","request_id":"...","error":"unsupported"}}` y sale.
     - En caso normal, responde un `control_response` `success` realista con `claude_code_version: "2.1.323-fake"`, `models` (`default`, `sonnet`, `opus`, `haiku` con `supportsEffort: true` y `["low","medium","high"]`) y `commands` (`compact`, `code-review`, `config`, `model`, más una skill `"mi-skill"` con `builtin: false`), y continúa leyendo `stdin` hasta `EOF` (si no llega ningún mensaje `user`, termina con código `0` sin emitir turno).

## Tests

- Unitarios en `claude/init.rs`:
  - `parses_real_2_1_323_init_payload_skipping_default_and_dunder_commands` (con un JSON recortado fiel al medido en `PP-00`, incluyendo `haiku` con esfuerzos y `__remote-workflow` filtrado).
  - `error_control_response_is_classified_as_unsupported`
- Integración en `af-providers` con `fake-agent`:
  - `probe_claude_reads_models_and_efforts_from_initialize_without_pty`
  - `probe_claude_falls_back_to_pty_only_on_unsupported_init`

## Verificación

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
cargo fmt --all
cargo clippy -p af-providers -p af-engine -p fake-agent --all-targets -- -D warnings
cargo test -p fake-agent
cargo test -p af-providers
cargo test -p af-engine
```

## Hecho cuando

`af-providers` y `fake-agent` pasan todos sus tests y clippy sin advertencias, `probe_claude` obtiene modelos y niveles de esfuerzo por `initialize` en menos de 2 s con `fake-agent`, `haiku` recibe niveles de esfuerzo cuando `initialize` los declara y un *timeout* jamás dispara el PTY de 60 s.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Esfuerzos vacíos que son de verdad vacíos:** hoy `info_of` (`af-engine/src/providers.rs:164-169`) rellena con el manifiesto todo modelo con `esfuerzos` vacío. Si `initialize` dice `supportsEffort: false`, esa lista vacía es un dato y no debe rellenarse. Añade a `ModeloInfo` `#[serde(default)] pub esfuerzos_leidos: bool` (`true` cuando la lista viene de `initialize` o de `model/list`) y rellena desde el manifiesto solo si es `false`. Test: `a_claude_model_without_effort_support_gets_no_effort_levels`.
2. **Nombre medido:** Claude `2.1.323` anuncia `code-review`, no `review` (`paridad-proveedores.md §3`). `fake-agent` y los tests usan `code-review`.
3. **Sondeo sin red ni proyecto:** `read_init` corre en una carpeta temporal vacía con `--setting-sources user --strict-mcp-config` (invariante 4). El sondeo de la primera raíz es de `PP-04` y respeta sus precisiones.
