# Fase 8. Salto seguro a la TUI y sincronización al cerrar

**Tarea:** `PP-08` · **Rama:** `task/PP-08-tui-salto-sincronizacion` · **Depende de:** `PP-05` · **Toca:** `af-core`, `af-engine`, `ui/src`, `e2e`

## Objetivo

Permitir que cualquier comando exclusivamente interactivo (`AccionComando::AbrirTui`, como `/config`, `/mcp`, `/doctor`, `/login`) abra el panel de terminal de la conversación (`Q15`) con la orden preparada **sin enviar pulsaciones `\r` a ciegas**, y reimportar al transcript los mensajes de texto hablados en la TUI al cerrarla cuando el proveedor guarda su sesión en JSONL legible (Claude y Codex), evitando que el hilo quede desincronizado (`terminals.rs:422`).

## Tareas

### 1. Contrato de orden preparada en `OpenTui` (`crates/af-core/src/ipc.rs`, receta R1)

1. Amplía `Command::OpenTui`:
   ```rust
   OpenTui {
       conversation: ConversacionId,
       cols: u16,
       rows: u16,
       /// Orden sugerida para dejar lista en la cabecera del panel (ej. `"/config"`), nunca ejecutada a ciegas.
       #[serde(default)]
       initial_command: Option<String>,
   }
   ```
2. Amplía `TerminalInfo` (`ipc.rs`) con:
   - `#[serde(default)] pub orden_sugerida: Option<String>` (recortada, sin saltos de línea `\r` ni `\n`).
3. Sube `PROTOCOL_VERSION` en 1 y actualiza `every_command_round_trips` y `e2e/`.

### 2. Invariante de seguridad en ConPTY y reimportación al cerrar (`crates/af-engine`)

1. **Cero `\r` automático (invariante 5 de `00-guia-comun.md`):**
   - En `terminals.rs` (`open_tui` / `tui_located`), sanea `initial_command` con `.filter(|c| !c.is_control())` (cubre `< 0x20`, `0x7F` y los controles C1), y guárdalo en `TerminalInfo.orden_sugerida`. **No escribas nada en `stdin` del ConPTY al arrancar** (evita aceptar diálogos de login, términos o confianza de carpeta).
   - Añade orden o reutiliza `TerminalInput`: la interfaz mostrará una barra en el panel de esa TUI con el botón **Escribir `{orden_sugerida}`** (que escribe el texto **sin `\r`** en `TerminalInput` cuando el usuario ya ve el prompt listo y pulsa el botón, más **Copiar**).
2. **Sincronización al cerrar una TUI reanudada (`crates/af-engine/src/tui_sync.rs`, R6):**
   - Antes de lanzar la TUI en `tui_located` (cuando `plan.resumed == true` y `manifest.familia` es `ClaudeStreamJson` o `CodexAppServer`), anota el desplazamiento en bytes (`u64`) actual del archivo JSONL de esa sesión (`session_files.rs` para Claude; para Codex, el `rollout-*.jsonl` de ese hilo bajo `$CODEX_HOME/sessions`, ver precisión 1). **Excluye `agy` por `Q11`.**
   - En `on_terminal_exited`:
     - Si es Claude o Codex con sesión reanudada, lanza en `tokio::spawn` (R6) la lectura de las líneas JSONL añadidas a partir del desplazamiento previo (tope de lectura `2 MiB`), extrayendo únicamente turnos de texto del usuario y respuestas de texto del asistente (`ImportedTurn { user_text, assistant_text }`, hasta `50` turnos).
     - Al volver al actor (`Message::TuiSynced`), inserta esos mensajes en la conversación con una nota inicial discreta *«Importado de la sesión en terminal ({N} turnos).»*. Si no hubo líneas nuevas o el formato cambió, emite el aviso honesto actual de `note_tui_closed` sin fallar.
     - Para OpenCode o conversaciones sin sesión previa (`!resumed`), mantiene el aviso honesto actual de `note_tui_closed`.

### 3. Interfaz (`ui/src/TerminalPanel.tsx` y `Composer.tsx`)

1. En `Composer.tsx`, elegir una fila `/` con `accion === "abrir_tui"` o pulsar **Abrir terminal** en el aviso de comando interactivo llama a `open_tui` pasando `initial_command: "/" + nombre` (con sus argumentos si el usuario ya los escribió) y limpia el compositor.
2. En el panel de terminal (`TerminalPanel.tsx`), cuando `info?.orden_sugerida` existe y `info.state.estado === "running"` (la prop se llama `info`, `TerminalPanel.tsx:157`), muestra una franja superior discreta (`data-testid="tui-suggested-command"`): *«Orden preparada: `{orden}`»* con botón **Escribir en terminal** (envía `terminal_input` con `orden`, **sin `\r`**, enfoca xterm y oculta la franja) y botón **Descartar**.

## Tests

- Unitarios en `tui_sync.rs`:
  - `extracts_appended_claude_and_codex_jsonl_turns_from_byte_offset`
  - `malformed_or_unknown_jsonl_lines_are_ignored_safely`
  - `initial_command_strips_newlines_and_control_chars`
- `host.rs`:
  - `open_tui_keeps_sanitized_suggested_command_without_writing_to_stdin`
  - `closing_resumed_claude_tui_imports_new_jsonl_messages`
- `e2e/tests/tui-salto.spec.js`: elegir `/config` en Claude abre el panel de TUI con `tui-suggested-command` mostrando `/config`, y pulsar **Escribir en terminal** escribe `/config` sin pulsar `Enter` por su cuenta.

## Verificación

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
cargo fmt --all
cargo clippy -p af-core -p af-engine -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-engine
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e
npx --no-install playwright test tests\tui-salto.spec.js
```

## Hecho cuando

Los comandos interactivos abren la TUI con su orden preparada sin inyectar nunca `\r` a ciegas, lo hablado en una TUI reanudada de Claude o Codex vuelve al transcript al cerrarla y toda la verificación pasa en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Dónde escribe Codex:** `codex.toml` hereda `CODEX_HOME`, así que el `rollout-*.jsonl` no está en `state_dir` sino en `$CODEX_HOME/sessions/…` (por defecto `%USERPROFILE%\.codex\sessions`, o `~/.codex/sessions` dentro de WSL). Si la respuesta de `thread/start` / `thread/resume` trae la ruta del rollout (compruébalo sin tokens en el esquema de `generate-json-schema`), úsala y guárdala con la sesión; si no, busca bajo `sessions` el archivo cuyo nombre contiene el id del hilo. Si no aparece, aviso honesto de `note_tui_closed`.
2. **Cerrar con `×` también sincroniza:** `Command::CloseTerminal` (`terminals.rs:463-475`) quita la terminal y llama a `note_tui_closed` antes de que llegue `TerminalExited`. La sincronización se dispara desde los dos caminos (`on_terminal_exited` y `CloseTerminal`), una sola vez por TUI.
3. **Compositor bloqueado mientras sincroniza:** guarda `syncing_tui: HashSet<ConversacionId>`. Mientras la conversación está ahí, `send_message` responde `Busy` (y la interfaz lo trata como hoy un turno en curso). Se libera al procesar `Message::TuiSynced` o a los `3 s`, lo que llegue antes. Así un turno nuevo no escribe en el JSONL que se está leyendo ni encadena `parent_id` al mensaje viejo (`Q19`).
4. **Claude en WSL:** si el ejecutable es de WSL, llama primero a `sync_claude_session` (`session_files.rs:139`, que trae el JSONL de la distro con `TO_WINDOWS`) y anota o lee el desplazamiento sobre la copia de Windows.
5. **Lectura robusta del JSONL:** si el archivo es más corto que el desplazamiento anotado, o el byte en `offset - 1` no es `\n` (por `/compact` o `/rewind` en la TUI), no importa nada y deja el aviso honesto. Ignora las líneas `"type": "user"` cuyo contenido sea `tool_result` o que lleven `isMeta: true`, y une los bloques de texto seguidos del asistente en un solo mensaje por turno humano. Tests: `a_truncated_jsonl_falls_back_to_the_notice`, `tool_results_are_not_imported_as_user_messages`.
6. **TUI ya abierta:** si `open_tui` llega con `initial_command` y la TUI de esa conversación ya existe, actualiza `orden_sugerida` (saneada igual) y emite `TerminalChanged`, sin escribir nada en el ConPTY.
