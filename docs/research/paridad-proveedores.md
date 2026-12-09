# Paridad con las apps de escritorio de los proveedores

Investigación del **2026-12-01** (`PP-00`) para aterrizar las decisiones **Q27, Q7 y Q16** de [03-sintesis](../v2/03-sintesis.md): qué ofrece la app de escritorio de cada proveedor, qué expone su protocolo en la versión instalada y qué falta en AgentForge para que escribir a cada proveedor se sienta igual en capacidades y vocabulario dentro de una sola interfaz.

---

## 1. Qué se comprobó y cómo

**Marcas de evidencia en este documento:**
- **`[medido]`**: comprobado el 2026-12-01 en esta máquina con sondas locales **sin enviar mensajes ni gastar tokens**.
- **`[código]`**: leído directamente en el código de AgentForge V2 o en el inventario local de Antigravity ([antigravity-reference/inventory.md](../antigravity-reference/inventory.md)).
- **`[doc]`**: documentado en la guía oficial o en el repositorio público del proveedor.
- **`[sin comprobar]`**: no verificado en vivo en esta sesión (apps de escritorio de Claude y Codex sin abrir, o turnos que gastarían tokens).

| Proveedor | Qué hay instalado o documentado aquí | Cómo se verificó |
|---|---|---|
| **Claude** | `@anthropic-ai/claude-code` `2.1.323` (`%APPDATA%\npm\claude.cmd`) | `[medido]` `claude --version`, `claude --help` y petición `control_request` `{"subtype":"initialize"}` por `stream-json` sin enviar prompt; `[doc]` guía de Claude Desktop (pestaña Code) y Agent SDK |
| **Codex** | `codex.exe` `0.164.0` (`%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`) | `[medido]` `codex app-server generate-json-schema` (320 archivos JSON Schema) y saludo JSON-RPC en vacío (`initialize`, `permissionProfile/list`, `skills/list`); `[doc]` guía de Codex App y `openai/codex` |
| **OpenCode** | `opencode` `2.3.0` y `@opencode-aidesktop` instalado | `[medido]` `opencode --version`, `opencode --help`, `opencode acp --help`, `opencode serve --help` y saludo ACP (`initialize` + `session/new` + `available_commands_update`); `[doc]` `anomalyco/opencode` y `opencode.ai/docs` |
| **Antigravity (Agy)** | Inventario y capturas de Antigravity `2.31.0` en `docs/antigravity-reference/` y manifiesto `agy.toml` | **`[código]` solo lectura documental.** **No se ejecutó `agy` ni se midió nada (Q11)** |
| **Openference** | `af-agent` propio de AgentForge y `openference.toml` (`H10-24`) | `[código]` `crates/af-agent/src/` y `crates/af-providers/manifests/openference.toml` |

---

## 2. El canal de cada app de escritorio frente a AgentForge

Ninguna de las apps gráficas originales envuelve una terminal interactiva (TUI) para convertir su pantalla en chat: todas hablan con un protocolo estructurado.

| Proveedor | App de referencia (Q27) | Canal que usa su propia app | Canal actual de AgentForge | Diagnóstico |
|---|---|---|---|---|
| **Claude** | Claude Desktop (pestaña Code) | `[doc]` `claude` con `--input-format stream-json --output-format stream-json` y `control_request` | `[código]` `claude-stream-json` (`-p --output-format stream-json`; pasa `--input-format stream-json` solo con adjuntos binarios, lleva las tarjetas por `--permission-prompt-tool mcp__agentforge__approve` y cierra `stdin` al arrancar) | **Mismo canal.** Falta mantener abierto el plano de control (`initialize`, `set_permission_mode`, `set_model`, `rewind_files`) |
| **Codex** | App de Codex / ChatGPT en escritorio | `[doc]` `codex app-server` (JSON-RPC 2.0) | `[código]` `codex-app-server` (`app-server --listen stdio://`) | **Mismo canal.** Hoy abrimos un proceso por turno y usamos una fracción de sus 106 métodos |
| **OpenCode** | OpenCode Desktop (`@opencode-aidesktop`) | `[doc]` `opencode serve` (API HTTP REST + flujo SSE `GET /event`, con `@opencode-ai/sdk`) | `[código]` `opencode acp` (protocolo ACP por stdio, pensado para editores como Zed o Neovim) | **Canal distinto.** `acp` ya nos da modos, modelos y comandos base, pero pierde funciones propias de OpenCode Desktop (ver §4.3) |
| **Antigravity** | Antigravity IDE / Desktop | Interno de la app (`language_server` propio) | `[código]` `agy` por `headless-ndjson` con `--dangerously-skip-permissions` fijo (Q11) | **Limitado por la CLI y por Q11.** La paridad de interfaz se apoya en el inventario ya capturado y en pasar texto o abrir su TUI |
| **Openference** | No tiene app de escritorio propia | API HTTPS compatible con OpenAI (`/v1`) | `[código]` `af-agent` hablando ACP con el núcleo (`Q1`, `H10-24`) | **Nativo de AgentForge.** Su vocabulario es el del propio AgentForge |

---

## 3. Vocabulario nativo de permisos y modos (Q7 y Q16)

### 3.1 Diseño en dos capas

Para cumplir Q27 sin romper las garantías transversales del motor (confirmación en acceso total de Q7, concesión de rutas del usuario de Q22 y restricciones de workers de Q24):

1. **Superficie (visible para el usuario):** el selector del compositor muestra los **preajustes y nombres nativos** de la app de escritorio del proveedor activo, junto con sus atajos (`Shift+Tab` en Claude, `Tab` en OpenCode).
2. **Categoría interna (solo motor):** cada preajuste nativo se clasifica en una de las cinco categorías de Q7 (`SoloLectura`, `Preguntar`, `AceptarEdiciones`, `Automatico`, `AccesoTotal`), con un preajuste canónico por `(proveedor, categoría)`.
3. **Regla ante modos desconocidos o retirados:** si un proveedor anuncia dinámicamente un modo o perfil nuevo sin clasificar, **al elegirlo** exige confirmación por conversación y no se guarda como predeterminado (igual que `AccesoTotal`), pero **durante el turno** el evaluador de aprobaciones del núcleo lo trata como **`Preguntar`** (*fail-closed*: no autoaprueba tarjetas propias de rutas, MCP o navegador). Si un preajuste guardado desaparece tras actualizar la CLI o editar `config.toml`, la conversación vuelve al preajuste `Preguntar` con un aviso en el hilo.
4. **Transiciones entre proveedores, reserva y workers (`Q18`, `Q24`):** al cambiar de proveedor, saltar al modelo de reserva o crear un worker en otra CLI:
   - Si la categoría pedida es `AccesoTotal` y ese proveedor no tiene confirmación explícita en esa conversación, desciende a `AceptarEdiciones` (nunca hereda `danger-full-access` o equivalente sin confirmar).
   - Si el proveedor destino carece de esa categoría (por ejemplo, coordinador en `Automatico` delegando en un worker de OpenCode u Openference, donde hoy `manifest.mode(Automatico)` devolvería `None` y omitiría el bloque `permission`), desciende de forma monótona (`Automatico → AceptarEdiciones → Preguntar`) para conservar siempre las reglas `deny`, el confinamiento de raíces y `no_subagents`.

### 3.2 Tabla de correspondencia por proveedor

#### Claude (`claude.toml`, Q16)

`[medido]` En `2.1.323`, `--permission-mode` acepta `"plan"`, `"manual"`, `"acceptEdits"`, `"auto"`, `"dontAsk"` y `"bypassPermissions"`; `initialize` informa `"current_permission_mode": "default"` como sinónimo inicial de `manual`. `[doc]` En Claude Desktop (Code), `Shift+Tab` rota entre los modos habituales sin entrar en `Bypass permissions`.

| Etiqueta nativa a mostrar | Valor en CLI / protocolo | Categoría Q7 | Barrera real | Notas |
|---|---|---|---|---|
| **Plan** | `plan` | `SoloLectura` | Sí | En Orquestar/Anthill impide delegar en Claude (`AH-15`); ver `D5` |
| **Manual** *(predeterminado)* | `manual` (`default` en `control_request`) | `Preguntar` | Sí (con tarjetas) | Equivale al antiguo «Ask permissions» `[doc]` |
| **Accept edits** | `acceptEdits` | `AceptarEdiciones` | Sí (fuera de raíz y en `Bash`) | Edita dentro de las raíces sin preguntar |
| **Auto** | `auto` | `Automatico` | No (clasificador de Claude) | Mantiene aviso discreto; tus reglas `deny` siguen aplicando |
| **Bypass permissions** | `bypassPermissions` | `AccesoTotal` | No | Exige confirmación por conversación; nunca predeterminado (Q7) |

*(El sexto valor de la CLI, `dontAsk`, es para ejecución desatendida por SDK y rechaza todo lo no preautorizado `[doc]`; no es un preajuste habitual del compositor).*

#### Codex (`codex.toml`)

`[doc]` La app de escritorio de Codex agrupa la matriz `sandbox × approvalPolicy × approvalsReviewer` en preajustes legibles, más el modo de colaboración **Plan**. `[medido]` El esquema `0.164.0` (`v2/TurnStartParams.json` y `permissionProfile/list`) confirma `ApprovalsReviewer` (`"user" | "auto_review" | "guardian_subagent"`), `ModeKind` (`"plan" | "default"`), `SandboxMode` (`"read-only" | "workspace-write" | "danger-full-access"`) y los perfiles `:read-only`, `:workspace` y `:danger-full-access`.

| Etiqueta nativa a mostrar | Parámetros en `app-server` | Categoría Q7 | Barrera real | Notas |
|---|---|---|---|---|
| **Plan** | `sandbox: "read-only"`, `approvalPolicy: "on-request"`, `collaborationMode: "plan"` | `SoloLectura` | Sí (sandbox) | Hoy `codex.toml` usa `read-only` sin `collaborationMode: "plan"` |
| **Ask for approval** *(predeterminado)* | `sandbox: "workspace-write"`, `approvalPolicy: "untrusted"`, `approvalsReviewer: "user"` | `Preguntar` | Sí | Pregunta antes de escribir o ejecutar, también dentro de la carpeta |
| **Ask on request** | `sandbox: "workspace-write"`, `approvalPolicy: "on-request"`, `approvalsReviewer: "user"` | `AceptarEdiciones` | **No en Windows** (`codex.toml:44-48`) | Edita y ejecuta sin preguntar; en Windows su sandbox no impidió escribir fuera de la carpeta (`security.md`) |
| **Approve for me** | `sandbox: "workspace-write"`, `approvalPolicy: "on-request"`, `approvalsReviewer: "auto_review"` | `Automatico` | **No en Windows** | **Nuevo frente a `codex.toml` actual**: usa el revisor automático de Codex, con el mismo aviso de sandbox en Windows |
| **Full access** | `sandbox: "danger-full-access"`, `approvalPolicy: "never"` | `AccesoTotal` | No | Exige confirmación por conversación; nunca predeterminado (Q7) |
| Perfiles extra de `config.toml` | Devueltos por `permissionProfile/list` | `Preguntar` para el evaluador, con confirmación al elegirlo (invariante 1 de `docs/plan/paridad/00-guia-comun.md`) | Depende (`No` si no es `read-only` en Windows) | Descubiertos sin tokens al sondar Codex (respetando Q23 sobre `.codex/` del proyecto) |

#### OpenCode (`opencode.toml`)

`[medido]` En `2.3.0`, `session/new` devuelve dinámicamente `configOptions` con `id: "mode"` (`Build` y `Plan`, más cualquier agente primario definido por el usuario en `.opencode/agents/` o `opencode.json`). `[doc]` En OpenCode Desktop el selector principal del compositor es el **Agente** (`Build` / `Plan`, alternado con `Tab`), mientras que las herramientas con regla `"ask"` abren el muelle de aprobación en línea.

Para conservar la barra de **dos controles** de Q7 y R2 sin perder agentes personalizados, el desplegable único de modo de OpenCode agrupa **dos secciones independientes**: **Agente** (`Plan`, `Build`, `<personalizado>`) y **Permisos** (`Ask`, `Allow edits`, `Allow all`, deshabilitada cuando el agente es `Plan`, que fija `SoloLectura`).

| Combinación en el control único | Valor en protocolo | Categoría Q7 | Barrera real | Notas |
|---|---|---|---|---|
| **Agente `Plan`** *(permisos fijos en `ask`)* | `mode: "plan"`, permisos en `ask` | `SoloLectura` | Sí | Descubierto dinámicamente en `configOptions` |
| **Agente `Build` (o `<custom>`) + `Ask`** *(predeterminado)* | `mode: "<agente>"`, `{ edit: "ask", bash: "ask", ... }` | `Preguntar` | Sí en `Build`; `[sin comprobar]` en `<custom>` | Un `<custom>` siempre pide confirmación al elegirlo (`PP-PLAN`, 2026-12-07), porque `.opencode/agents/*.md` puede traer permisos propios. `PP-01` puede medir sin tokens si `OPENCODE_CONFIG_CONTENT` prevalece y dejarlo aquí |
| **Agente `Build` (o `<custom>`) + `Allow edits`** | `mode: "<agente>"`, `{ edit: "allow", bash: "ask", ... }` | `AceptarEdiciones` | Sí en `Build` (`bash` y rutas externas); `[sin comprobar]` en `<custom>` | Edita dentro del proyecto sin preguntar |
| **Agente `Build` (o `<custom>`) + `Allow all`** (`--auto`) | `mode: "<agente>"`, permisos en `allow` | `AccesoTotal` | No | Confirmación por conversación (Q7) |

#### Antigravity (`agy.toml`, Q11) y Openference (`openference.toml`)

- **Antigravity (`agy`):** `[código]` En la app Antigravity (`docs/antigravity-reference/inventory.md`, captura `19`), «Local Permissions» muestra **Request Review · Default · Auto · Turbo**. Sin embargo, en AgentForge `agy` corre siempre con `--dangerously-skip-permissions` (Q11) y no emite tarjetas. Para no engañar con un «Request Review» que no frena nada, solo deben mostrarse **`Plan` (solo por prompt)** y **`Turbo (Bypass)`** con el aviso permanente actual, o mostrar `Default / Auto` deshabilitados explicando la limitación de la CLI.
- **Openference (`af-agent`):** no existe herramienta externa de referencia; mantiene en español **`Solo lectura`**, **`Preguntar`**, **`Aceptar ediciones`** y **`Acceso total`**.

---

## 4. Qué expone cada protocolo sin gastar tokens

### 4.1 Claude Code `2.1.323` (`stream-json`)

`[medido]` Lanzando `claude -p --input-format stream-json --output-format stream-json --verbose` y enviando únicamente `{"type":"control_request","request_id":"init-1","request":{"subtype":"initialize"}}` (cerrando `stdin` al recibir `control_response`, **0 tokens consumidos**), la CLI responde en ~1 segundo con un objeto estructurado que contiene:

- **`commands`** (86 entradas medidas en esta máquina: **53 integrados** con `"builtin": true` —entre órdenes de sesión y skills empaquetadas por Anthropic— y **33 skills del usuario**, cada una con `name`, `description` y `argumentHint`).
  - Integrados medidos: `advisor`, `agents`, `auto-mode-setup`, `autocompact`, `batch`, `claude-api`, `clear`, `code-review`, `color`, `compact`, `config`, `context`, `dataviz`, `debug`, `design`, `design-consent`, `design-revoke`, `design-sync`, `doctor`, `effort`, `extra-usage`, `fast`, `fewer-permission-prompts`, `focus`, `goal`, `heapdump`, `import`, `init`, `insights`, `list-agents`, `loop`, `mcp`, `model`, `output-style`, `plugin-authoring`, `recap`, `reload-plugins`, `reload-skills`, `rename`, `run`, `run-skill-generator`, `schedule`, `security-review`, `simplify`, `skill-doctor`, `team-onboarding`, `ultrareview`, `update-config`, `usage`, `usage-credits`, `verify`, `__remote-workflow`, `workflow-launch-exec`.
- **`models`** (7 entradas medidas con `value`, `resolvedModel`, `displayName`, `description`, `supportsEffort`, `supportedEffortLevels`, `supportsFastMode`, `supportsAutoMode`):
  - Incluye `default` (`claude-sonnet-5-5`), `opus` (`claude-opus-5-5`), `sonnet` (`claude-sonnet-5-5`), `fable` (`claude-fable-5-2`), `haiku` (`claude-haiku-5-5`, **que en `2.1.323` sí declara `supportsEffort: true` con los 5 niveles**, dejando obsoleto `sin_esfuerzo = ["haiku"]` en `claude.toml`) y `claude-fable-5-1`.
  - **Impacto directo:** permite jubilar o dejar solo como respaldo el raspado de pantalla por PTY de `crates/af-providers/src/claude/models.rs` (que hoy tarda hasta 60 s abriendo una TUI oculta).
- **`agents`**: subagentes disponibles (`claude`, `Explore`, `general-purpose`, `Plan`, `statusline-setup`, `web-fetch` y los personalizados del proyecto).
- **`available_output_styles`**: `["default", "Proactive", "Concise", "Explanatory", "Learning"]`.
- **`current_permission_mode`**, **`fast_mode_state`** y **`capabilities`**.
- `[doc]` Otros subtipos de `control_request` en sesión viva: `set_permission_mode`, `set_model`, `apply_flag_settings` (para esfuerzo), `interrupt`, `mcp_status`, `mcp_reconnect`, `mcp_toggle`, `rewind_files`, `supported_commands`, `supported_models`.
- **Frontera `Q23` y ámbito del sondeo (`[doc]` + tensión 4 de `03-sintesis.md`):** el sondeo global en `discover.rs` corre siempre en una carpeta vacía con aislamiento (`--setting-sources user --strict-mcp-config`, `OPENCODE_DISABLE_PROJECT_CONFIG=1`) para leer modelos, esfuerzos, comandos integrados y skills del usuario. Los elementos de proyecto (`.claude/commands/`, `.claude/skills/`, `.opencode/agents/`, `.codex/`) se descubren **solo en la primera raíz** (nunca en raíces añadidas después, que en Q23 solo tienen acceso a archivos) y **únicamente cuando su `EstadoConfig` es `SinConfiguracion` o `Cargada`**; si está `Rechazada` o `SinCargar`, no se sonda la carpeta ni se inyectan comandos del repositorio (en Claude pueden contener `` !`shell` `` y `allowed-tools`).

### 4.2 Codex `0.164.0` (`codex app-server`)

`[medido]` `codex app-server generate-json-schema` generó 320 esquemas con **106 métodos `ClientRequest`**, **85 notificaciones `ServerNotification`** y **10 peticiones `ServerRequest`**.

- **Cómo funcionan `/` y `$` en Codex (`[doc]` + `[medido]`):** `app-server` **no** interpreta cadenas `/comando` dentro del texto de `turn/start`. La app de escritorio de Codex ofrece el menú `/` en cliente y traduce cada orden a llamadas JSON-RPC tipadas:
  - `/compact` → `thread/compact/start`
  - `/review` → `review/start` (cambios sin confirmar, rama, commit o instrucciones)
  - `/fork` → bifurcación local de AgentForge (`fork_conversation`, `OC-66..67`); `thread/fork` existe pero el plan no lo usa (`PP-06`, `PP-07`, decidido en `PP-PLAN` el 2026-12-07)
  - `/undo` / revertir → `thread/revert`
  - `/rename` → `thread/name/set`
  - `/clear` o `/new` → conversación nueva (`thread/start`)
  - `/model`, `/permissions`, `/fast`, `/plan` → selectores del compositor y parámetros de `turn/start` (`model`, `effort`, `serviceTier`, `approvalPolicy`, `sandboxPolicy`, `approvalsReviewer`, `collaborationMode`)
  - `!comando` → `thread/shellCommand`
- **Catálogo dinámico de skills (`$`):** `[medido]` `skills/list` devolvió sin tokens las skills instaladas en `%USERPROFILE%\.agents\skills\` con `name`, `description`, `interface.displayName`, `scope`, `enabled` y `path`. Al enviarlas en `turn/start`, viajan tipadas como `UserInput::Skill { name, path }`.
- **Menciones, imágenes, audio y *steer*:** `[medido]` `TurnStartParams` admite `TextUserInput`, `ImageUserInput`, `LocalImageUserInput`, `AudioUserInput`, `LocalAudioUserInput`, `SkillUserInput` y `MentionUserInput`; `turn/steer` inyecta un mensaje en el turno en marcha.
- **Diferencias medidas frente a documentación previa:**
  1. En `0.164.0` **no existe** el método `collaborationMode/list` en `ClientRequest.json`; el modo viaja directamente en `TurnStartParams` (`ModeKind`: `"plan" | "default"`).
  2. Codex expone herramientas y recursos MCP (`mcpServerStatus/list`, `mcpServer/resource/read`), pero **no prompts de MCP** (`[doc]` + `[medido]`).

### 4.3 OpenCode `2.3.0`: `opencode acp` frente a `opencode serve`

`[medido]` En el saludo sin tokens de `opencode acp`:
- `initialize` anuncia `promptCapabilities: { embeddedContext: true, image: true }`, `sessionCapabilities: { additionalDirectories, close, delete, fork, list, resume }` y `_meta: { steering: { supported: true }, "opencode/child-session-updates": true }`.
- `session/new` devuelve `configOptions` con 76 modelos (`id: "model"`), modos de sesión (`id: "mode"`: `Build` y `Plan`) y niveles de esfuerzo (`id: "effort"`, `category: "thought_level"`, al elegir un modelo con variantes).
- Acto seguido llega `session/update` con `sessionUpdate: "available_commands_update"`: `init`, `review`, `goal` y `compact` — **que hoy AgentForge descarta en `crates/af-providers/src/acp.rs:751`** `[código]`.

Sin embargo, el contraste entre nuestro sondeo `[medido]` y el código de OpenCode Desktop `[doc]` revela una brecha real entre `opencode acp` y `opencode serve` (que en `2.3.0` también acepta `--stdio` `[medido]`):

| Capacidad | `opencode acp` (actual en AgentForge) | `opencode serve` (usado por OpenCode Desktop) |
|---|---|---|
| Comandos integrados (`/init`, `/review`, `/goal`, `/compact`) | `[medido]` Llegan en `available_commands_update` | `[doc]` `GET /command` y `POST /session/:id/command` |
| Skills de usuario/proyecto en `/` | `[medido]` **No llegaron** en `available_commands_update` (0 de las 40 skills locales) | `[doc]` Incluidas en `GET /command` y `GET /skill` |
| Agentes primarios (`Build`, `Plan`, personalizados) | `[medido]` Llegan en `configOptions` (`id: "mode"`) | `[doc]` `GET /agent` (primarios y subagentes `@general`, `@explore`) |
| Deshacer / rehacer con archivos (`/undo`, `/redo`) | `[doc]` **No expuesto** en ACP | `[doc]` `POST /session/:id/revert` y `/unrevert` |
| `!comando` en contexto de sesión y `/share` | `[doc]` **No expuestos** en ACP | `[doc]` `POST /session/:id/shell` y `/share` |

**Implicación arquitectónica:** en una primera entrega corta se puede aprovechar de inmediato `available_commands_update` y `configOptions[mode]` sobre `opencode acp` (que además sirve igual para `af-agent` / Openference) sumando las skills desde el lector local de AgentForge; para paridad completa con OpenCode Desktop (`/undo` de sesión, subagentes `@explore`, `/share`, `!shell` nativo) conviene evaluar migrar el driver de OpenCode a `opencode serve`.

### 4.4 Medición local `opencode serve` frente a `opencode acp` (`PP-11`)

**Fecha: 2026-12-09.** Guion reproducible: `node scripts\medir-opencode-serve.mjs` (Node, sin dependencias). Versión instalada en esta máquina: `opencode v2.5.0` `[medido]` —ojo, `PP-00` midió la `2.3.0` y hay derivas entre ambas, señaladas abajo—. Método `[medido]`: 5 repeticiones con proceso nuevo en cada una, sobre una carpeta temporal con 3 skills de proyecto en `.opencode/skills/` (`prueba-uno`, `prueba-dos`, `prueba-tres`); `XDG_CONFIG_HOME`/`XDG_STATE_HOME`/`XDG_DATA_HOME` temporales por repetición (borrados al terminar), `OPENCODE_DISABLE_AUTOUPDATE=1` y `OPENCODE_DISABLE_MODELS_FETCH=1`, y **sin** `OPENCODE_DISABLE_PROJECT_CONFIG` (precisión 1 de la ficha: sin él no se verían las skills de proyecto). Cero tokens: no se envió ningún prompt ni `POST .../message` en ningún canal; en `serve` solo se creó una sesión vacía. `serve` corrió en `127.0.0.1` con puerto efímero y `OPENCODE_SERVER_PASSWORD` aleatorio por repetición. La RAM es la suma del árbol de procesos (WorkingSet64 en Windows; se anota también la memoria privada porque las páginas del binario compartidas entre procesos del árbol se cuentan una vez por proceso en la primera cifra). Al terminar no quedó ningún proceso `opencode` del guion ni la carpeta temporal (verificado con `Get-Process opencode*`: solo seguían los tres previos del escritorio del usuario).

**Comprobaciones previas `[medido]`:** `opencode serve --standalone --help` responde `ERROR Unrecognized flag: --standalone in command opencode serve`: `--standalone` no existe en `serve` en la `2.5.0` (es una bandera de la TUI en `opencode.toml`), así que el guion no lo pasa. Y `opencode acp` en la `2.5.0` ya lanza por dentro un hijo `opencode serve --stdio --port 0` `[medido: árbol de procesos tras session/new — padre acp 123,6 MB RSS / 288,2 MB privado, hijo serve 227,2 MB RSS / 444,3 MB privado, más dos conhost]`: es decir, el canal ACP ya paga un servidor por sesión.

**Latencias (ms desde el arranque del proceso, mediana y máximo de 5) `[medido]`:**

| Canal | Medida | Mediana | Máximo |
|---|---|---:|---:|
| `acp` | `initialize` | 1275 | 1534 |
| `acp` | `initialize` + `session/new` + `available_commands_update` | 3219 | 3851 |
| `serve` | primer `200` de `GET /api/agent` | 1568 | 1844 |
| `serve` | primer `200` de `GET /api/skill` | 969 | 1104 |
| `serve` | primer `200` de `GET /api/command` | 1008 | 1163 |
| `serve` | catálogo completo (agentes y comandos no vacíos y las 3 skills de prueba presentes) | 2569 | 2953 |

En `serve` la primera respuesta `200` puede llegar con listas aún vacías (la inicialización es asíncrona en la `2.5.0` `[medido]`), de ahí la fila de «catálogo completo». En ACP, `initialize` se movió entre 1136 y 1534 ms en las cinco repeticiones.

**RAM en reposo tras abrir sesión (`[medido]`, MB):**

| Canal | RSS (mediana / máx.) | Privada (mediana / máx.) |
|---|---:|---:|
| `acp` (pareja padre + hijo `serve` interno, por sesión) | 381 / 384 | 760 / 783 |
| `serve` (un solo proceso, tras `POST /api/session`) | 243 / 243 | 481 / 488 |

Frente a `Q21`: las CLIs se muestran aparte y no cuentan para el tope de la app (`< 1000 MB` con navegador, objetivo `< 500 MB` sin él), y en una máquina de 12 GB ambos canales caben de sobra. Como referencia, un `serve` en reposo (243 MB RSS) queda bajo el objetivo secundario incluso si se contara; la pareja ACP por sesión (381 MB RSS) también, pero su memoria privada (760 MB) lo superaría. Ojo al matiz de arquitectura: `serve` es **un** servidor que podría atender todas las conversaciones, mientras que ACP paga su pareja por sesión —la segunda parte es implicación, no una medición multi-sesión—.

**Rutas en la `2.5.0` (difieren de lo que la ficha suponía para v1) `[medido]`:** bajo `/api/*` con autenticación básica `opencode:<OPENCODE_SERVER_PASSWORD>` (el `Bearer` no vale); `GET /doc` sirve la UI web en HTML sin auth y el OpenAPI está en `/openapi.json` (170 rutas). Las raíces sin `/api/` devuelven la SPA con `200` sin auth: no sirven como señal de API. `POST /api/session` crea una sesión vacía (`200`, sin prompt). `opencode serve --stdio` no habla ni HTTP ni JSON-RPC por stdio: su primera línea por stdout es `{"url":"http://127.0.0.1:<puerto>"}` (respeta `--port`), no responde a un `GET` HTTP ni a un `initialize` JSON-RPC escritos en su stdin, y la URL anunciada sí responde por HTTP/TCP (`GET /api/info` → `200` con la básica). `--stdio` es un anuncio de URL, no un transporte.

**Aislamiento, con un pero `[medido]`:** pese a los `XDG_*` temporales, ambos canales cargaron las 52 skills globales del usuario desde la home (55 en total menos las 3 de prueba). La RAM medida es la de esta máquina con sus skills; sin ellas sería menor en una cantidad no medida.

| Capacidad | `opencode acp` (`2.5.0`) | `opencode serve` (`2.5.0`) |
|---|---|---|
| Comandos en `/` | `[medido]` 60 en `available_commands_update`: `init`, `review`, `goal`, `automation`, `compact` y las 55 skills **como comandos**, incluidas las 3 de prueba | `[medido]` 4 en `GET /api/command`: `init`, `review`, `goal`, `automation` (sin `compact` ni skills); las 55 skills van aparte en `GET /api/skill`, incluidas las 3 de prueba |
| Agentes | `[medido]` modos `build` y `plan` en `configOptions[mode]` | `[medido]` 7 en `GET /api/agent`: `build`, `general`, `explore`, `compaction`, `title`, `summary`, `plan` |
| Modelos | `[medido]` 13 en `configOptions[model]` (con el aislamiento puesto: sin auth del usuario ni fetch de modelos; no comparable con los 76 de `PP-00` en `2.3.0`) | No medido en esta fase |
| `steer` | `[medido]` `_meta.steering.supported: true` en `initialize` | No medido en esta fase |
| `!shell` de sesión | `[doc]` No expuesto en ACP (§4.3) | `[medido]` Existe `POST /api/session/{sessionID}/shell` en el OpenAPI; su comportamiento no se probó (cero tokens) |
| Deshacer con archivos | `[doc]` No expuesto en ACP; vale la snapshot propia de AgentForge (§4.3) | `[medido]` Existen `POST .../revert`, `.../revert/stage` y `.../revert/commit` en el OpenAPI; comportamiento sin probar |
| `compact` | `[medido]` Llega como comando `compact` | `[medido]` Existe `POST .../compact` en el OpenAPI; no está en `/api/command` |
| `/share` | `[doc]` No expuesto (§4.3) | `[medido]` **No hay ruta `share`** entre las 170 del OpenAPI de la `2.5.0`: la ganancia esperada en la ficha no existe en esta versión |

Deriva importante respecto a `PP-00`: en la `2.3.0` las skills **no** llegaban en `available_commands_update` (0 de 40); en la `2.5.0` llegan todas, incluidas las de proyecto `[medido]`. Esa parte del hueco ya la cerró el propio ACP entre versiones (y el lector local de `PP-04` cubre el proyecto igualmente).

**Recomendación cerrada: quedarse en `opencode acp` y no abrir `PP-13` por ahora.** `[medido]` `serve` es más barato en RAM (243 frente a 381 MB RSS en reposo) y arranca en un tiempo comparable (2569 frente a 3219 ms de mediana al catálogo completo), pero la ganancia neta sobre el ACP actual se reduce a superficie del OpenAPI aún sin probar en comportamiento —`shell` de sesión, `revert` de archivos y la lista de subagentes `@general`/`@explore`—, pues las skills ya llegan por ACP en la `2.5.0`, `acp` ya usa `serve --stdio` por dentro y `/share` ni siquiera existe en esta versión. Una quinta familia `opencode-serve` (cliente HTTP/SSE, contraseña de servidor, ciclo de vida compartido) es un coste de driver nuevo a cambio de esas tres piezas. Si el dueño quiere priorizar la paridad `Q27` de `!shell` nativo, `undo` con archivos propios de OpenCode y subagentes en el selector `@`, ábrase entonces una ficha `PP-13` acotada a un `serve` compartido por todas las conversaciones de OpenCode; hasta esa decisión, `PP-11` queda en `revision` con estas cifras.

---

## 5. Matriz de paridad por proveedor

Clasificación acordada:
- **`Nativo`**: resuelto hoy por AgentForge con interfaz o protocolo propio.
- **`Tal cual`**: el texto pasa a la CLI y esta lo ejecuta.
- **`TUI`**: disponible abriendo la terminal de la conversación (`Q15`), hoy **sin comando inicial ni reimportación al transcript** (`crates/af-engine/src/terminals.rs:422`).
- **`Hueco`**: existe en la app original o en el protocolo, pero AgentForge aún no lo conecta o usa nombres no nativos.

| Capacidad / costumbre | Claude (`2.1.323`) | Codex (`0.164.0`) | OpenCode (`2.3.0`) | Antigravity (`agy`, Q11) | Openference (`af-agent`) |
|---|---|---|---|---|---|
| **1. Nombres nativos de modos/permisos (Q7, Q16)** | **Hueco**: hoy muestra los 5 nombres genéricos en vez de `Plan` / `Manual` / `Accept edits` / `Auto` / `Bypass permissions` | **Hueco**: falta `Approve for me` (`auto_review`), `CollaborationMode: plan`, perfiles de `config.toml` y etiquetas nativas | **Hueco**: oculta el selector de agente `Build` / `Plan` (y personalizados) tras los 4 modos fijos | **Hueco parcial**: debe reflejar honestamente `Plan (prompt)` y `Turbo (Bypass)` bajo Q11 | **Nativo**: su vocabulario propio es el de AgentForge |
| **2. Catálogo `/` de comandos del proveedor** | **Hueco**: `initialize` da los 86 comandos sin tokens, pero el «/» de `Composer.tsx` solo lista comandos guardados de AgentForge y `/anthill` | **Hueco**: `app-server` exige mapear `/compact`, `/review`, `/fork`, `/undo`, `/rename`, `/plan`, `/fast` a métodos JSON-RPC | **Hueco**: `available_commands_update` ya llega en ACP y `acp.rs:751` lo descarta | **Hueco / Tal cual**: sin sondeo por Q11; se puede ofrecer lista documental estática + envío tal cual | **Nativo**: comandos guardados de AgentForge y `/anthill` |
| **3. Enviar `/desconocido args` sin bloquear** | **Tal cual**: si no coincide con un comando guardado de AgentForge, el prompt sale hacia `claude -p` | **Hueco**: en `app-server` un `/comando` crudo entra como texto al modelo (conviene aviso en línea sin bloquear para evitar gastar tokens por errata) | **Tal cual**: `session/prompt` de ACP interpreta `/nombre args` | **Tal cual (`[sin comprobar]`)**: viaja en el evento `user` de `ndjson.rs:74`; sin medir en `-p=` por Q11 | **Tal cual**: pasa al modelo |
| **4. Skills (`/skill` o `$skill`)** | **Hueco en `/`**: AgentForge tiene `$` propio (`OC-74`), pero en Claude las skills viven en `/` y llegan en `initialize.commands` | **Parcial**: AgentForge tiene `$` propio, pero no consulta `skills/list` de Codex ni envía `UserInput::Skill` | **Hueco**: `acp` no anuncia skills en `available_commands_update`; requiere unir lector local o `opencode serve` | **Parcial**: `$` propio de AgentForge; en Antigravity viven en `/` (`inventory.md` cap. `20`) | **Nativo**: biblioteca `$` de AgentForge (`OC-73..76`) |
| **5. Prompts de servidores MCP en `/`** | **Hueco**: Claude los incluye en `initialize` / `slash_commands` (`/mcp__srv__prompt`) y hoy no se listan | **No aplica**: Codex no implementa prompts MCP (`[doc]` + `[medido]`) | **Hueco**: disponibles en `opencode serve` (`GET /command`), ausentes o parciales en `acp` | **Sin comprobar** (Q11) | **Hueco**: `af-agent` conecta herramientas MCP, no prompts |
| **6. Modelos y niveles de esfuerzo dinámicos** | **Parcial**: hoy raspa `/model` en PTY (`claude/models.rs`) y fija `sin_esfuerzo = ["haiku"]`; `initialize.models` lo da en JSON limpio en `<1 s` | **Nativo**: `discover.rs` ya lee `model/list` con niveles de esfuerzo | **Nativo**: `discover.rs` ya lee los 76 modelos e `id: "effort"` (`category: "thought_level"`) por ACP | **Parcial (`[código]`)**: `discover.rs:471` lee `agy models` (`id<TAB>nombre`, sin niveles de esfuerzo ni respaldo en `agy.toml`; no ejecutado aquí por Q11) | **Nativo**: `af-agent` lee `/v1/models` |
| **7. Menciones `@` (archivos, carpetas, agentes, recursos MCP)** | **Parcial**: `@archivo` existe (`OC-04`); faltan subagentes (`@Explore`, `@Plan`) y recursos MCP (`@srv:...`) | **Parcial**: `@archivo` existe como texto; `TurnStartParams` admite `MentionUserInput` tipado | **Parcial**: `@archivo` existe; faltan subagentes (`@general`, `@explore`) en el selector `@` | **Parcial**: `@archivo` existe | **Nativo**: `@archivo` |
| **8. Adjuntos (imágenes, PDFs, archivos)** | **Nativo**: imágenes, PDFs (`"type": "document"`) y archivos de texto ya soportados (`attachments.rs:12-40`, `H10-11`) | **Nativo**: imágenes (`ImageUserInput` / `LocalImageUserInput`) y texto; el esquema `0.164.0` añade audio | **Parcial**: imágenes, texto y `embeddedContext` en ACP (sin PDF nativo en `attachments.rs`) | **Parcial**: solo adjuntos de texto; `headless-ndjson` rechaza imágenes y binarios (`attachments.rs:15-21`) | **Nativo**: imágenes base64 (`af-agent/src/agent.rs`) y texto |
| **9. Modo shell desde el compositor (`!`)** | **Parcial**: AgentForge tiene modo shell propio (`OC-55`), pero no inyecta la salida en la sesión de la CLI igual que `!` en Claude/OpenCode | **Hueco**: Codex ofrece `thread/shellCommand` sobre el hilo activo | **Hueco en ACP**: `POST /session/:id/shell` solo existe en `opencode serve` | **Parcial**: modo shell local de AgentForge (`OC-55`) | **Parcial**: modo shell local (`OC-55`) |
| **10. Mensaje durante el turno (*steer* frente a cola)** | **Parcial**: AgentForge encola mensajes (`OC-02..03`); falta envío inmediato en vivo sobre `stream-json` abierto | **Hueco**: `app-server` soporta `turn/steer`, pero hoy lanzamos un proceso por turno | **Hueco**: `opencode acp` anuncia `steering.supported: true`, sin conectar aún | **Cola local** (`OC-02..03`) | **Cola local** (`OC-02..03`) |
| **11. `/compact`, `/review`, `/fork`, `/rewind` o `/undo`** | **Parcial**: bifurcar (`OC-66..67`) y revisión (`OC-64..65`) propios; faltan `/compact` nativo y `rewind_files` | **Hueco**: `thread/compact/start`, `review/start`, `thread/fork` y `thread/revert` existen en `0.164.0` y no se invocan | **Parcial**: `/compact` y `/review` pasan por ACP si se envían; `revert` requiere `opencode serve` o snapshots de Git propios | **Parcial**: snapshots de Git propios de AgentForge | **Parcial**: snapshots de Git y bifurcación propios |
| **12. Atajos propios en el compositor** | **Hueco**: falta `Shift+Tab` para rotar `Manual → Accept edits → Plan → Auto` (saltando `Bypass permissions`) | **Parcial**: `Enter`, `Shift+Enter`, `Ctrl+K` / paleta ya existen | **Hueco**: falta `Tab` (cuando no hay autocompletado abierto) o atajo equivalente para alternar `Build ↔ Plan` | **Parcial**: atajos generales de lienzo y paneles | **Nativo** |
| **13. Abrir comando interactivo en la TUI y volver** | **Parcial (`TUI`)**: `OpenTui` reanuda con `--resume {id}` (`Q15`), pero no acepta un comando inicial (ej. `/config`, `/mcp`) ni reimporta lo hablado al cerrar (`terminals.rs:422`) | **Parcial (`TUI`)**: `codex resume {id}`, con las mismas dos limitaciones | **Parcial (`TUI`)**: `opencode --standalone --session {id}`, con las mismas dos limitaciones | **Parcial (`TUI`)**: `agy --conversation {id}` | **No aplica**: `af-agent` no tiene TUI (`terminals.rs:320`) |
| **14. Argumentos / ajustes avanzados por proveedor y proyecto** | **Hueco**: no hay campo de flags/ajustes extra con lista de bloqueo de flags reservados por el núcleo | **Hueco**: no hay overrides de `config` por proyecto desde Ajustes (sí lee `~/.codex/config.toml`) | **Hueco**: no hay overrides extra de `OPENCODE_CONFIG_CONTENT` desde Ajustes | **Hueco** | **Nativo**: clave y modelo en Ajustes |

---

## 6. Propuesta de fases (`PP-01` a `PP-08`)

Ordenadas de mayor retorno inmediato y menor riesgo a las integraciones más profundas, para que cada entrega sea corta y verificable (Q26):

1. **`PP-01` · Preajustes y vocabulario nativo de permisos (Q7 y Q16):** separar en `af-core`, manifiestos, `af-engine` e interfaz el preajuste nativo de la categoría interna de Q7 (`SoloLectura`..`AccesoTotal`), con `resolve_preset` monótono en cambios de proveedor y workers (`Q18`, `Q24`), selección con confirmación pero evaluación `Preguntar` para modos sin clasificar, `Approve for me` y `Plan` en Codex (aislando `.codex/` según Q23), selector de dos secciones (`Agente` + `Permisos`) en OpenCode, etiquetas nativas en Claude, regla uniforme para `Plan` al coordinar Orquestar/Anthill y atajos `Shift+Tab` (Claude) / `Tab` (OpenCode).
2. **`PP-02` · Sondeo sin tokens de Claude por `initialize`:** sustituir en `discover.rs` el raspado por PTY de `claude/models.rs` por `control_request: {"subtype": "initialize"}` con tope corto (`5 s` Windows / `10 s` WSL), aislamiento `--setting-sources user --strict-mcp-config` y caché en SQLite para arranque en frío o sin red; dejar el PTY solo cuando `Disponible` falle por protocolo antiguo (nunca tras *timeout* ni `SinSesion`).
3. **`PP-03` · Catálogo dinámico en «/» y passthrough universal:** ampliar el contrato de `Proveedor` / `Sesion` con los comandos descubiertos (global en `discover.rs` y de primera raíz solo con `EstadoConfig` aceptado según Q23; tope de catálogo `250`), mostrando en `Composer.tsx` el selector `/` agrupado por origen con descripción y `argumentHint`, pasando el origen elegido por IPC sin eclipsar `/anthill` ni duplicar `<instrucciones-adjuntas>` en `$skill`, y mostrando en Codex un aviso no bloqueante ante `/desconocido` para elegir entre enviar como texto o abrir TUI.
4. **`PP-04` · Acciones mapeadas a controles y RPCs nativos:** conectar los comandos de menú y acciones estructuradas: `/model`, `/permissions`, `/effort`, `/clear`, `/rename`, y en Codex `/compact` (`thread/compact/start`), `/review` (`review/start`), `/fork` (bifurcación local), `/undo` (`thread/revert`) y `$skill` (`UserInput::Skill`).
5. **`PP-05` · Salto fluido a la TUI (`OpenTui` con orden inicial segura y sincronización al cerrar):** permitir que un comando interactivo (`/config`, `/mcp`, `/doctor`, `/login`) abra la TUI dejando la orden lista sin enviar `\r` a ciegas antes de verificar que el prompt está listo (salvaguarda de `claude/models.rs` y `03-sintesis` §4), y estudiar la lectura del historial al cerrar la TUI (`terminals.rs:422`).
6. **`PP-06` · Vigilante de cambios de versión por proveedor:** guardar en SQLite/estado la huella del catálogo de comandos y modos por `(proveedor, versión)` —excluido `agy` por Q11— y mostrar un aviso discreto cuando una actualización de CLI traiga comandos o modos nuevos.
7. **`PP-07` · Decisión e integración profunda de OpenCode (`opencode serve`) y *steering*:** evaluar con mediciones de RAM frente al tope de Q21 (`≤ 1000 MB` / `< 500 MB` sin navegador) si migrar OpenCode de `acp` a `opencode serve` para ganar `/undo` de archivos, skills/prompts MCP nativos y `!shell`, y habilitar `turn/steer` en sesiones vivas de Codex/OpenCode/Claude.
8. **`PP-08` · Argumentos y ajustes avanzados por proveedor y proyecto:** campo opcional guardado solo en Ajustes locales del usuario (nunca leído del repositorio, Q23), con lista de bloqueo estricta sobre todos los flags de protocolo y seguridad gobernados por el núcleo (`--output-format`, `--input-format`, `--permission-mode`, `--permission-prompts`, `--permission-prompt-tool`, `--allowedTools`, `--disallowedTools`, `--dangerously-skip-permissions`, `--setting-sources`, `--strict-mcp-config`, `--resume`, `--mcp-config`, `--add-dir`).

---

## 7. Decisiones aprobadas por el dueño (`2026-12-07`)

**2026-12-07 (`PP-PLAN`):** el dueño aprobó `D1` a `D5` con las propuestas recomendadas. Los 8 bloques del §6 quedan desglosados en 12 fichas atómicas (`PP-01` a `PP-12`) en [`docs/plan/paridad/README.md`](../plan/paridad/README.md).

| # | Pregunta | Decisión aprobada |
|---|---|---|
| **D1** | **Colisión de nombres en «/» y con `$skill`** (ej. `/compact`, `/review`, `/goal`, comandos guardados en Ajustes y `/anthill`) | Mantener `/anthill` siempre fijo arriba; mostrar el resto **agrupado por origen** (primero el proveedor activo, debajo AgentForge) enviando `command_source` por IPC; si se teclea crudo sin elegir fila, gana el proveedor salvo `/anthill`; y no expandir `<instrucciones-adjuntas>` si la misma `$skill` ya viaja como `UserInput::Skill` o `/skill` nativo |
| **D2** | **Preajustes visibles de Codex:** ¿incluir tanto `Ask for approval` (`untrusted`, `Preguntar`, con barrera) como `Ask on request` (`on-request`, `AceptarEdiciones`, sin barrera real en Windows)? | Mostrar los cinco preajustes claros (**`Plan` · `Ask for approval` · `Ask on request` · `Approve for me` · `Full access`**) más los perfiles de `config.toml`, manteniendo en `Ask on request` y `Approve for me` el aviso honesto de `codex.toml` sobre el sandbox de Windows |
| **D3** | **Modos visibles en Antigravity (`agy`) bajo Q11:** la app Antigravity tiene 4 modos, pero la CLI `agy` va siempre con `--dangerously-skip-permissions` | Mostrar solo **`Plan (solo por prompt)`** y **`Turbo (Bypass)`** con el aviso honesto de `agy.toml`, sin ofrecer modos que la CLI no respeta |
| **D4** | **OpenCode: ¿empezar sobre `opencode acp` (`PP-01`/`PP-03`) o ir directo a `opencode serve`?** | Empezar en `PP-01` y `PP-03` aprovechando lo que `opencode acp` **ya nos envía gratis** (`available_commands_update` y `configOptions[mode]`), y dejar `opencode serve` en `PP-07` tras medir su consumo frente al tope de RAM de Q21 |
| **D5** | **Modo `Plan` (`SoloLectura`) al coordinar en Orquestar o Anthill** (`AH-15`) | Mostrar aviso en el compositor y botón de un clic para pasar a `Manual` / `Ask` antes de enviar, sin cambiar el modo en silencio |
