# Fase 12. Argumentos y ajustes avanzados por proveedor y proyecto

**Tarea:** `PP-12` · **Rama:** `task/PP-12-argumentos-extra` · **Depende de:** `PP-01` · **Toca:** `af-core`, `af-providers`, `af-engine`, `af-core-host`, `ui/src`

## Objetivo

Permitir en `Ajustes → Proveedores` (y opcionalmente por proyecto) añadir flags o pares de configuración extra para una CLI sin recargar el compositor (`Q4`) y sin permitir jamás que se pisen flags de protocolo, aislamiento o permisos gobernados por AgentForge (`Q23`, invariante 5 de `00-guia-comun.md`).

## Tareas

### 1. Contratos (`crates/af-core`, recetas R1, R2 y R4)

1. En `model.rs`, añade:
   ```rust
   /// Argumentos adicionales definidos localmente por el usuario para un proveedor (nunca leídos del repositorio).
   #[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
   #[ts(export)]
   pub struct ArgumentosProveedor {
       /// Proveedor (`"claude"`, `"codex"`, `"opencode"`; `agy` y Openference no admiten argumentos extra).
       pub proveedor: String,
       /// Proyecto al que aplica; `None` significa global para ese proveedor.
       #[serde(default)]
       pub espacio: Option<EspacioId>,
       /// Lista de tokens tal como van a `argv` (sin pasar por un shell).
       #[serde(default)]
       pub argumentos: Vec<String>,
   }
   ```
2. En `ipc.rs`:
   - Añade a `Snapshot`: `#[serde(default)] pub argumentos_proveedor: Vec<ArgumentosProveedor>`.
   - Añade a `CoreEvent`: `ProviderArgsChanged { argumentos: Vec<ArgumentosProveedor> }`.
   - Añade a `Command`: `SetProviderArgs { proveedor: String, espacio: Option<EspacioId>, argumentos: Vec<String> }`.
   - Sube `PROTOCOL_VERSION` en 1 y actualiza `every_command_round_trips` y `e2e/`.

### 2. Validador puro y lista de bloqueo (`crates/af-providers/src/extra_args.rs`)

1. Escribe `validate_extra_args(manifest: &Manifest, args: &[String]) -> Result<Vec<String>, String>` (`Familia` no basta: OpenCode y Openference son las dos `acp`):
   - Tope: máximo `16` argumentos, cada uno de `1..=256` caracteres, sin `\0`, `\r` ni `\n`.
   - Rechaza si `manifest.id == "openference"` (`af-agent` propio: `"Openference se configura con sus controles propios en Ajustes."`) y si `manifest.id == "agy"` (`Q11`: se lanza como en V1).
   - **Lista de bloqueo estricta** (compara tanto `--flag` como `--flag=valor` en minúsculas):
     - Protocolo y transporte: `-p`, `--print`, `--output-format`, `--input-format`, `app-server`, `--listen`, `acp`, `serve`, `--stdio`, `--standalone`.
     - Sesión y carpetas: `-r`, `--resume`, `-c`, `--continue`, `--session`, `-s`, `--conversation`, `--fork-session`, `--add-dir`.
     - Seguridad, permisos y aislamiento (`Q7`, `Q23`, `Q24`): `--permission-mode`, `--permission-prompts`, `--permission-prompt-tool`, `--allowedtools`, `--allowed-tools`, `--disallowedtools`, `--disallowed-tools`, `--tools`, `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `--auto`, `--mode`, `--sandbox`, `-a`, `--ask-for-approval`, `--setting-sources`, `--settings`, `--strict-mcp-config`, `--mcp-config`, `--bare`.
   - Si un token cae en la lista bloqueada, devuelve un mensaje claro en español explicando que ese parámetro lo gobierna AgentForge (`"El argumento {flag} lo gestiona AgentForge para mantener el protocolo y los permisos."`).
2. En `driver.rs` (nunca en `tui.rs`, precisión 5): añade los argumentos validados al final de la construcción de `argv` (en `codex-app-server`, antes del subcomando `app-server`, y solo los `-c` / `--config` que pasen la lista blanca de la precisión 2).

### 3. Persistencia local en `af-engine` e interfaz en `Settings.tsx`

1. Guarda la lista bajo la clave `"argumentos_proveedor"` en la tabla local `settings` de SQLite (receta R4; **jamás** en archivos dentro del repositorio del usuario, `Q23`). Si existe entrada de proyecto `(proveedor, Some(espacio))` y global `(proveedor, None)`, concatena `global` seguido de `proyecto` pasando la suma por `validate_extra_args`.
2. En `ui/src/Settings.tsx` (`Ajustes → Proveedores` y ajustes de proyecto):
   - Añade un campo `Argumentos adicionales (avanzado)` (un argumento por línea o separados por espacios con parser puro `splitArgs` en `ui/src/providerArgs.ts`), botón **Guardar** y muestra en rojo el error exacto devuelto por `SetProviderArgs` si el usuario intenta escribir un flag reservado.

## Tests

- Unitarios de tabla en `extra_args.rs`:
  - `blocks_every_security_isolation_and_protocol_flag_including_equals_form` (probando `--setting-sources=project`, `--dangerously-skip-permissions`, `--disallowedTools`, `--output-format`, `-c approval_policy=never`, `-c mcp_servers.x=...`).
  - `allows_harmless_flags_like_fallback_model_or_codex_config_personality`
- `host.rs`:
  - `extra_provider_args_reach_fake_agent_and_reject_reserved_flags`
- Vitest (`providerArgs.test.ts` y `store.test.ts`): parseo de tokens con comillas y actualización por `provider_args_changed`.

## Verificación

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
cargo fmt --all
cargo clippy -p af-core -p af-providers -p af-engine -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-providers
cargo test -p af-engine
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test
```

## Hecho cuando

El usuario puede pasar argumentos benignos (p. ej. `--fallback-model` o `-c personality="pragmatic"`) desde Ajustes locales, cualquier intento de inyectar flags de permisos, MCP, `--setting-sources` o protocolo se rechaza con explicación clara, y toda la verificación pasa en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **`-c` depende del proveedor:** en Claude es `--continue` y se bloquea; en Codex es `--config` y pasa por la lista blanca. La lista de bloqueo es por proveedor, no única.
2. **Codex `-c` / `--config` con lista blanca, no negra:** acepta las formas `-c k=v`, `-ck=v`, `--config k=v` y `--config=k=v` (también con la clave entre comillas). Quita comillas a la clave TOML y permite solo claves de una lista blanca explícita, que empieza en `personality` y se amplía solo con claves comprobadas sin tokens en el esquema de configuración de la versión instalada. Todo lo demás se rechaza (`notify`, `sandbox*`, `approval*`, `mcp*`, `agents*`, `features*`, `profile*`, `hooks*`, `project_doc*`, `instructions*`, `otel*`, `shell_environment*`…).
3. **Banderas cortas pegadas:** compara por prefijo las cortas prohibidas de cada proveedor (`-sdanger-full-access`, `-anever` y `-pperfil` son válidas en `clap`). En Codex: `-s`, `-a`, `-p`, `-C`; en Claude: `-p`, `-r`, `-c`, `-w`; en OpenCode: `-m`, `-s`, `-c`.
4. **Banderas que faltaban en la lista:** Codex `--yolo`, `--dangerously-bypass-approvals-and-sandbox`, `--full-auto`, `--profile`, `-C`, `--cd`; Claude `--plugin-dir`, `--agents`, `--worktree`, `-w`, `--tmux`, `--model`, `--effort`, `--max-budget-usd`, `--system-prompt*`, `--append-system-prompt*`; OpenCode `--agent`, `-m`, `--model`, `--port`, `--hostname`, `--cors`. Modelo y esfuerzo los gobierna el selector del compositor.
5. **Nada en la TUI:** los argumentos extra no se añaden a `OpenTui` (`tui.rs`), que reanuda como dice `Q15`. `--fallback-model`, por ejemplo, solo vale con `--print`.
6. **Tope de la suma:** `SetProviderArgs` rechaza guardar si `global + proyecto` de ese proveedor pasa de `16` en algún proyecto, para que el error salga al guardar y no al lanzar un turno.
7. **Tests:** `blocks_glued_short_flags`, `codex_config_only_accepts_allowlisted_keys`, `claude_dash_c_is_continue_and_is_blocked`, `agy_and_openference_reject_extra_args`.
