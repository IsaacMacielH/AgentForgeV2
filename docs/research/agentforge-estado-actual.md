# Estado actual de AgentForge V2

Fotografía del repositorio a 2026-11-12 (`main` en `d3a1f05`), hecha para contrastar con OpenChamber ([openchamber-analisis](openchamber-analisis.md)) antes de proponer funciones ([openchamber-propuesta](openchamber-propuesta.md)). No sustituye a `docs/v2/04-plan.md`, que sigue siendo el documento de arquitectura: aquí solo está lo que hace falta para saber qué existe y qué no.

Cada afirmación sale del código o de un documento del repositorio, y se indica cuál.

## 1. Qué es

Entorno de escritorio para Windows en el que se abren una o varias carpetas y chat, terminal, navegador y agentes conviven en un lienzo de paneles. Orquesta cuatro CLIs ya instaladas (Claude Code, Codex, OpenCode y Agy), y cualquiera puede ser orquestador con workers (`docs/v2/04-plan.md` §1 y §5).

## 2. Stack

| Capa | Tecnología | Fuente |
|---|---|---|
| Núcleo | Rust 2024 (`rust-version` 1.99), tokio, actor único | `Cargo.toml`, `crates/af-engine/src/lib.rs` |
| Almacenamiento | SQLite con `rusqlite` 0.40 (`bundled`) y `rusqlite_migration` | `crates/af-storage/src/lib.rs` |
| Procesos | Job Objects, ConPTY (`portable-pty`), `process-wrap` | `crates/af-process/` |
| IPC | Named pipe con ACL del usuario y token, líneas JSON, protocolo 16 | `crates/af-core/src/ipc.rs` (`PROTOCOL_VERSION`) |
| Ventana | Tauri 2.12 sobre WebView2 | `crates/af-app/`, `ui/package.json` |
| Interfaz | React 19, TypeScript 7, Tailwind 4, Vite 8, `xterm.js` 6 con WebGL, `marked`, `highlight.js`, `@tanstack/react-virtual` | `ui/package.json` |
| Tipos compartidos | `ts-rs`: `cargo test -p af-core` regenera `ui/src/generated` | `CLAUDE.md` |
| Tests | `cargo test`, Vitest, Playwright por CDP sobre WebView2 | `e2e/`, `ui/src/*.test.ts` |
| Instalador | NSIS por usuario | `e2e/empaquetar.ps1` |

## 3. Workspace y crates

`Cargo.toml` declara `members = ["crates/*"]`. Líneas de Rust por crate, con tests:

| Crate | Líneas | Función | Módulos principales |
|---|---|---|---|
| `af-core` | 3 385 | Contratos, sin IO | `ipc.rs` (órdenes, respuestas, eventos), `model.rs` (entidades), `agent.rs` (`AgentEvent`), `grants.rs`, `attachments.rs`, `paths.rs` |
| `af-process` | 15 659 | Supervisión de procesos | `spawn.rs`, `supervisor.rs`, `containment.rs`, `pty/`, `wsl.rs`, `env.rs`, `executable.rs` |
| `af-providers` | 6 165 | Drivers sans-IO y manifiestos | `driver.rs`, `claude/` (stream-json), `codex.rs` (app-server), `acp.rs` (OpenCode), `ndjson.rs` (Agy), `discover.rs`, `limits.rs`, `tui.rs`, `manifest.rs`; `manifests/{claude,codex,opencode,agy}.toml` |
| `af-workspace` | 1 619 | Raíces, rutas y Git | `paths.rs`, `git.rs` (`is_repository`, `init`, `add_worktree`), `snapshot.rs` (`take`, `diff`, `turn_patch`, `head_patch`), `config.rs` (Q23) |
| `af-storage` | 1 085 | SQLite | Tablas `sessions`, `session_events`, `settings`, `espacios`, `conversaciones`, `mensajes`, `concesiones`, `aprobaciones`, `tareas` |
| `af-engine` | 9 432 | Actor y lógica | `lib.rs` (actor), `orchestration.rs`, `approvals.rs`, `providers.rs`, `terminals.rs`, `writers.rs`, `roots.rs`, `browser.rs`, `roles.rs`, `transcript.rs`, `results.rs`, `attention.rs`, `organize.rs`, `viewer.rs`, `session_files.rs`, `context.rs`, `attachments.rs` |
| `af-core-host` | 6 045 | Binario del núcleo | `main.rs`, `pipe.rs`, `connection.rs`, `token.rs`, `toast.rs` (avisos de Windows), `apagar.rs` |
| `af-app` | 1 441 | Binario de Tauri | `bridge.rs` (puente con el núcleo), `browser.rs` (WebView2 hijas y DevTools), `attachments.rs`, `link.rs` (`agentforge://`) |
| `af-mcp` | 917 | Puente MCP por stdio | `main.rs`: papeles orquestador, worker o solo `approve` |
| `fake-agent` | 3 265 | CLI simulada para tests | Guiones que hablan como cada CLI |

Regla de arquitectura (`04-plan.md` §1): la ventana no habla con drivers ni procesos, y la interfaz no tiene lógica de negocio. Todo cambio de comportamiento pasa por una orden de `af-core::ipc::Command` que atiende el actor de `af-engine`.

## 4. Contrato IPC (protocolo 16)

`crates/af-core/src/ipc.rs`. Cada cambio de contrato sube `PROTOCOL_VERSION`; la ventana reinicia un núcleo de otro protocolo.

| Grupo | Órdenes (`Command`) |
|---|---|
| Conexión | `Hello`, `GetSnapshot`, `ClientGone`, `SetFocus`, `Shutdown`, `StopAll`, `SetCloseBehavior` |
| Conversaciones | `CreateConversation`, `SendMessage`, `CancelTurn`, `GetMessages`, `RenameConversation`, `SetPinned`, `SetArchived`, `MarkUnseen`, `MarkSeen`, `DeleteConversation`, `Reveal` |
| Agente y modo | `SetAgent` (CLI, modelo, esfuerzo), `SetMode`, `SetWorkMode`, `SavePreset`, `RemovePreset`, `SetFavorite`, `RefreshProviders`, `SetProviderPlace` |
| Permisos | `Approve`, `ResolveApproval`, `AddGrant`, `RemoveGrant` |
| Raíces y Git | `AddRoot`, `RemoveRoot`, `SetRepoConfig`, `GitInit`, `UseWorktree`, `GetDiff`, `ListDir`, `ReadFile` |
| Orquestación | `Orchestrate`, `SaveRole`, `RemoveRole`, `SetOrchestratorInstructions`, `CancelTask` |
| Terminales | `OpenTerminal`, `OpenTui`, `TerminalInput`, `ResizeTerminal`, `CloseTerminal`, `GetTerminalOutput` |
| Lienzo y navegador | `SetLayout`, `BrowserReply` |
| Avisos | `SetNotices` (`Avisos { escritorio, sonido }`) |
| Sesiones de prueba (H1) | `StartSession`, `SendInput`, `StopSession` |

Eventos (`CoreEvent`): `ConversationChanged`, `ConversationRemoved`, `MessageChanged`, `PartDelta`, `ApprovalChanged`, `ApprovalResolved`, `TaskChanged`, `GrantsChanged`, `ProvidersChanged`, `ChoicesChanged`, `RolesChanged`, `EspacioChanged`, `TerminalOutput`, `TerminalChanged`, `TerminalRemoved`, `BrowserRequest`, `NoticesChanged`, `RevealRequested`, `CloseBehaviorChanged`, `SessionChanged`, `SessionOutput`, `Resync`, `ShuttingDown`.

La instantánea (`Snapshot`) lleva sesiones, espacios, conversaciones sin mensajes, concesiones, aprobaciones, proveedores, presets, roles, favoritos, terminales, avisos, tareas y distros de WSL.

## 5. Modelo de datos

`crates/af-core/src/model.rs`: `Espacio`, `Conversacion` (espacio, título, raíces, forma de trabajo, modo, agente), `Raiz`, `Mensaje` (árbol por `parentId`), `Parte` (`Text`, `Thinking`, `ToolCall`, `FileChange`, `Delegation`, `Question`, `Approval`, `RootAdded`, `TurnResult`, `Notice`, `Adjunto`, `Error`), `Tarea`, `Resultado` (hechos y declarado), `Concesion` (`Efecto`, `Sujeto`, `Alcance`, `Ambito`), `Rol`, `Equipo`, `Preset`, `LimiteUso`, `ModoPermisos`, `FormaTrabajo`.

`AgentEvent` (`agent.rs`) es lo que produce un driver: `TextDelta`, `Message`, `Reasoning`, `ToolStarted`, `ToolOutput`, `ToolFinished`, `FileTouched`, `PermissionDenied`, `Usage`, `Limits`, `TurnCompleted`, `Error`, `ProviderError`, `Unrecognized`.

Datos en `%LOCALAPPDATA%\AgentForgeV2` (o `AF_DATA_DIR`), decidido en `af_core::paths`.

## 6. Interfaz

`ui/src/`, sin enrutador ni gestor de estado externo: `store.ts` aplica instantánea y eventos.

| Área | Archivos |
|---|---|
| Ventana y lienzo | `App.tsx`, `Canvas.tsx`, `layout.ts`, `ChatSplit.tsx`, `split.ts`, `Toolbar.tsx` |
| Barra lateral | `Sidebar.tsx`, `sidebarView.ts`, `sidebarWidth.ts`, `projects.ts`, `Inbox.tsx`, `attention.ts` |
| Conversación | `ConversationPane.tsx`, `Transcript.tsx`, `rows.ts`, `turns.ts`, `markdown.ts`, `Composer.tsx`, `AttachmentStrip.tsx`, `attachments.ts`, `ApprovalCard.tsx`, `errors.ts` |
| Selección | `AgentPicker.tsx`, `picker.ts`, `permissions.ts`, `NewConversation.tsx`, `Home.tsx` |
| Orquestación | `Team.tsx`, `RolesSettings.tsx`, `roles.ts`, `tasks.ts` |
| Paneles | `TerminalPanel.tsx`, `BrowserPanel.tsx`, `ViewerPanels.tsx` (`DiffPanel`, `FilesPanel`) |
| Buscador | `SearchPalette.tsx`, `search.ts` |
| Ajustes | `Settings.tsx`, `ShortcutsSettings.tsx`, `shortcuts.ts`, `prefs.ts` |
| Sistema de diseño | `styles/{tokens,theme,base,motion}.css`, `theme/{theme,presets,motion}.ts`, `icons/index.tsx`, `ui/` (`Button`, `IconButton`, `Menu`, `Select`, `Dialog`, `Tooltip`, `Switch`, `Segmented`, `Field`, `Tabs`, `Toast`, `ScrollArea`, `Kbd`, `Sash`, `Popover`) |

El rediseño según Antigravity (tareas AG-1 a AG-7, fusionadas en `main`; AG-8 sigue en su worktree) dejó `docs/design-system.md` y `docs/antigravity-reference/`. **Toda interfaz nueva usa esos tokens y los componentes de `ui/src/ui/`: ni colores literales ni componentes paralelos.** Las tareas AG no tienen entrada en `docs/tracker.html`.

## 7. Qué hace hoy

Inventario para el contraste. «Dónde» es el documento o el código que lo acredita.

| Función | Estado | Dónde |
|---|---|---|
| Conversación con las cuatro CLIs por protocolo estructurado | Hecho | H2, H5; `crates/af-providers/` |
| Transcript virtualizado con partes tipadas, Markdown incremental, actividad plegada, navegador de turnos | Hecho | `Transcript.tsx`, `rows.ts` |
| Cancelar turno, reanudar tras reiniciar el núcleo | Hecho | H2 |
| Mensaje con un turno en curso | **No:** `send_message` responde `TurnInProgress` | `crates/af-engine/src/lib.rs` (`send_message`) |
| Permisos: cinco modos, concesiones `deny → ask → allow`, tarjetas, lotes, pausa duradera | Hecho | H3; `grants.rs`, `approvals.rs` |
| Varias raíces, ruta del mensaje sin tarjeta, un escritor por carpeta, cola con «Usar un worktree» | Hecho | H4; `roots.rs`, `writers.rs` |
| Snapshots de Git por turno y diff verificado; `git init` | Hecho | `snapshot.rs`, `GetDiff`, `GitInit` |
| Git más allá del diff: stage, commit, ramas, historial, stash | **No** | `git.rs` solo tiene `is_repository`, `init`, `add_worktree` |
| Worktrees | A medias: al estar ocupada la carpeta (`UseWorktree`) y por el orquestador (`create_worktree`). Sin diálogo propio, sin archivar ni integrar | H4, H8 |
| Selector de agente y modelo con presets, favoritos, búsqueda y esfuerzo | Hecho | H5, H10-20; `AgentPicker.tsx` |
| Límites de uso | A medias: una línea en el selector (`limitsLine`). Sin página ni ritmo | `AgentPicker.tsx`, `limits.rs` |
| Tokens, coste y contexto de la conversación | **No:** `AgentEvent::Usage` solo se escribe en el registro | `crates/af-engine/src/lib.rs` (`AgentEvent::Usage`) |
| Dónde se ejecuta cada CLI (Windows o WSL) | Hecho | H10-10 |
| Lienzo de paneles persistente, vista dividida del chat | Hecho | H6, H10-18; `Canvas.tsx`, `ChatSplit.tsx` |
| Terminal (ConPTY) y TUI nativa de cada CLI | Hecho | H6; `terminals.rs` |
| Visor de cambios y de archivos, de solo lectura | Hecho | `ViewerPanels.tsx`, `viewer.rs` |
| Navegador en panel, con pestañas y perfil propio | Hecho | H9; `af-app/src/browser.rs` |
| Navegador controlado por agentes (5 herramientas MCP, permiso por dominio) | Hecho | H9; `af-engine/src/browser.rs` |
| Navegador: lista de servidores locales, anotar, tamaños de dispositivo | **No** | `BrowserPanel.tsx` |
| Inbox, estados propagados, avisos de escritorio y sonido, `agentforge://` | Hecho | H7; `attention.rs`, `toast.rs` |
| Orquestar: MCP del orquestador, workers en paralelo, roles y equipo, hechos frente a declarado | Hecho | H8, H10-19; `orchestration.rs`, `roles.rs` |
| Adjuntos: archivos, arrastrar, pegar captura | Hecho | H10-11, H10-14 |
| Menciones `@`, comandos `/`, snippets | **No** | `docs/antigravity-reference/gap-analysis.md` §4 |
| Borrador del compositor guardado; historial de mensajes con ↑ | **No** | `Composer.tsx` no usa almacenamiento; `history.ts` es el historial de vistas |
| Barra lateral: agrupar, ordenar, filtrar, fijar, archivar | Hecho | H10-15, H10-18; `sidebarView.ts` |
| Buscador `Ctrl+K`: conversaciones (por título), proyectos, archivos, comandos | Hecho | H10-16; `search.ts` |
| Buscar en el texto de los mensajes | **No** | `search.ts` |
| Título de la conversación | Los primeros caracteres del primer mensaje (`title_from`) | `crates/af-engine/src/lib.rs` |
| Temas claro y oscuro, 13 presets, atajos con registro | Hecho | AG-7; `theme/`, `shortcuts.ts` |
| Instalador, actualización, errores que dicen qué hacer, guía de usuario | Hecho | H10-03 a H10-06 |
| MCP propios del usuario inyectados a las CLIs | **No:** solo se inyecta el servidor `agentforge` | `acp.rs`, `codex.rs`, `lib.rs` (`mcpServers`) |
| Lista de tareas del agente (plan o todos) | **No:** llegan como llamadas de herramienta en la actividad | `acp.rs` reconoce `plan` sin panel propio |

## 8. Pendiente declarado

- **`docs/v2/PROMPTPENDIENTE.md`** (Q10, Q19, Q20): skills unificadas, marketplace de skills, objetivos persistentes (`/goal`), autocontinuar y cambiar de proveedor al llegar a un límite, dictado, etiquetas de intención, interfaz de ramas. Cada una tiene referencia en V1 y un prompt de diseño propio.
- **`docs/antigravity-reference/plan.md`**, «Qué queda fuera»: Automations, Customizations, voz, Remote Control, onboarding, menciones `@` y acciones `/`.
- **Tracker:** H0 a H9.5 hechos. H1-09 en `revision` (espera la CI: no hay remoto). H10: 17 de 20 hechas; H10-08 `bloqueada` (la prueba larga la hace el dueño), H10-18 `en_curso`, H10-09 `pendiente`.

## 9. Restricciones que condicionan cualquier plan

| Restricción | Efecto sobre funciones nuevas | Fuente |
|---|---|---|
| Q1: se integran CLIs instaladas, sin drivers de API | Lo que en otro producto llama a un «modelo pequeño» aquí es un turno auxiliar de una CLI | `03-sintesis.md` Q1 |
| Q9: el núcleo sobrevive a la ventana | Bucles, colas y temporizadores van en `af-engine`, no en la interfaz | `04-plan.md` §1 |
| Q21: tope de 1000 MB | Nada de modelos locales ni índices grandes en memoria sin medir | `03-sintesis.md` Q21 |
| Q7 y Q16: modos de permisos; Acceso total nunca es predeterminado | Lo que corre sin el usuario delante necesita un modo explícito | `03-sintesis.md` Q7 |
| Q11: no se mide nada de Agy | Las funciones que dependan de datos de la CLI declaran a Agy sin soporte | `03-sintesis.md` Q11 |
| Q23: la configuración ejecutable de un repositorio no se carga sin aviso | Comandos guardados en el repositorio exigen confianza explícita | `03-sintesis.md` Q23 |
| No-objetivos: multiusuario, control remoto, móvil, modo servidor, SSH, plugins de terceros, editor de código, telemetría | Se descartan las funciones de OpenChamber de esos ámbitos | `03-sintesis.md` §3 |
| Sistema de diseño de Antigravity | Interfaz solo con `docs/design-system.md` | `docs/design-system.md` |
| Flujo de trabajo: una tarea, una rama, un worktree; tests propios por tarea; push solo del dueño | Cada fase del plan es una tarea con ese flujo | `CLAUDE.md` |
| Máquina de 12 GB | Un solo Cargo pesado a la vez | `CLAUDE.md` |

## 10. Cómo se verifica

- Rust: `cargo test -p <crate>` y `cargo clippy -p <crate>`; `cargo test -p af-core` regenera `ui/src/generated`.
- Interfaz: `npm --prefix ui run typecheck` y `npm --prefix ui run test` (Vitest).
- Ventana: `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test <archivo>`; `npm ci` antes en cada worktree.
- Sin linter. `--no-verify`, `git push`, `gh` y los remotos están prohibidos a los agentes.
