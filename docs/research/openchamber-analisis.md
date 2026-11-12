# Análisis de OpenChamber

Hecho el 2026-11-12 para decidir qué ideas de OpenChamber conviene llevar a AgentForge. El contraste con AgentForge está en [agentforge-estado-actual](agentforge-estado-actual.md) y la propuesta, en [openchamber-propuesta](openchamber-propuesta.md).

## 1. Qué se analizó y cómo

| Dato | Valor |
|---|---|
| Repositorio | `https://github.com/openchamber/openchamber` |
| Commit | `f31748c92aaf1ddb8f177e915c1d92a2a418251f`, «release v2.7.1» |
| Copia | Clon superficial en una carpeta temporal fuera de AgentForge. No se copió nada al repositorio |
| Método | Lectura del código y de su documentación (`packages/docs/content/docs/*.mdx` y los `DOCUMENTATION.md` de cada módulo). La skill `/reverse-engineer-anything` remite a las herramientas normales de repositorio cuando hay código fuente completo, y así se hizo |
| App instalada | `%LOCALAPPDATA%\Programs\@openchamberelectron\OpenChamber.exe`. Era la 2.1.0; con permiso del dueño se actualizó a la **2.7.1** con el instalador oficial del release (SHA-512 igual al de su `latest.yml`) |

**Marcas de este documento:** *código* (leído en el archivo citado), *doc* (lo afirma la documentación del propio OpenChamber), *vivo* (visto en la app 2.7.1) e *inferido* (deducido, sin fuente directa).

### Lo observado en vivo (2026-11-12)

La app se relanzó con `--remote-debugging-port` y se recorrió por CDP con el Playwright de `e2e/`, solo mirando: sin enviar mensajes ni cambiar ajustes. Después se volvió a abrir sin ese puerto. No se guardó ninguna captura en el repositorio, porque muestran los proyectos del dueño.

| Pantalla | Lo que se vio | Confirma |
|---|---|---|
| Barra lateral | Bloque **Pages** (Issues and PRs, Scheduled tasks, Archive, Stats, Integrations catalog), bloque **In work** con el botón «Mark done» en cada fila, y **Projects** con «Track as in work» | Filas 25, 33 y 41 |
| Bajo la última respuesta | Línea «Recap: …» en cursiva, tras el pie con modelo, agente y duración | Fila 31 |
| Compositor | Texto de ayuda «@ to mention, $ for skills, / for commands». Botones: adjuntar, permisos, objetivo, modelo con su nivel de razonamiento, agente, dictado y enviar. El de objetivo avisa de que hace falta un modelo pequeño | Filas 3, 4, 8, 18 y 38 |
| Menú de adjuntar | «Attach files» y «Link GitHub Issue or PR» | Fila 41 |
| Selector de modelo | Primera entrada «Run on several models»; favoritos y recientes con el tamaño de contexto de cada modelo (200K, 1M…); pie con las teclas | Filas 5 y 19 |
| Panel de estado (Work Status) | Contexto «40.2% · $0.35», acierto de caché, proyecto y rama, uso por proveedor con sus ventanas, fuentes de contexto y estadísticas del turno | Filas 5, 12 y 15 |
| Panel de contexto | Barra de 401 974 / 1 000 000, mensajes, coste, totales de entrada, salida, razonamiento y caché, último mensaje y reparto (usuario, asistente, herramientas, sistema) | Fila 5 |
| Panel de Git | Rama con selector, «sync ↑30», «Working tree clean» y botón «Stashes» | Fila 26 |
| Panel de navegador | Barra con atrás, adelante, recarga, recarga sin caché, dirección, zoom, borrar cookies y datos, dispositivo, anotar, DevTools y abrir fuera. Vacío, lista **Running dev servers** | Filas 7, 17 y 22 |
| Tareas programadas | Página con los proyectos a la izquierda, «New task» y «No scheduled tasks yet» | Fila 25 |
| Cabecera | Abrir en el Explorador, detectar servidor de desarrollo, abrir en Mini Chat, panel de estado | Filas 7, 27 y 34 |

**Un dato que cambia el diseño de la fila 7:** en Windows la lista de servidores de desarrollo mostró todos los puertos locales en escucha, también los del sistema (`localhost:135`, `5040`, `5357`, `7680`…). Confirma lo que dice `srv/dev-servers/DOCUMENTATION.md`: con `netstat` no hay carpeta del proceso y no se puede filtrar por proyecto. AgentForge tendrá que filtrar de otra forma.

### Lo que no se observó

- Los desplegables de `/`, `@` y `#` del compositor, el lanzador de multi-run, el diálogo de objetivo, la anotación de una página y los ajustes: habría hecho falta escribir en una sesión real o cambiar la configuración del dueño. Su descripción sale del código y de la documentación.
- **Nada del código se ejecutó:** ni tests, ni compilación, ni el servidor de OpenChamber por separado.

## 2. Licencia

`LICENSE` en la raíz: **MIT**, © 2025 Bohdan Triapitsyn. `packages/sdk/LICENSE` es la misma.

| Pregunta | Respuesta |
|---|---|
| ¿Copiar código? | Sí |
| ¿Adaptarlo y redistribuirlo, también en un producto cerrado? | Sí |
| ¿Condición? | Conservar el aviso de copyright y el texto de la licencia en las copias o partes sustanciales |
| ¿Inspirarse sin copiar? | Sin condiciones: las ideas no están cubiertas |

Partes con licencia propia, también MIT: el adaptador de terminal de `packages/ui/src/lib/ghostty/` viene de T3 Code (`LICENSE-T3CODE`, © 2026 T3 Tools Inc.) y de Ghostty (`vendor/LICENSE`, © 2024 Mitchell Hashimoto); las fuentes de esa carpeta llevan su `LICENSE`. Las dependencias de npm tienen cada una la suya y no se revisaron.

**Criterio del plan:** reimplementar las ideas, sin portar código. La licencia lo permitiría, pero el código no encaja: el servidor es JavaScript sobre la API de OpenCode y AgentForge es Rust sobre cuatro CLIs, y la interfaz usa otros componentes y otros tokens que los de `docs/design-system.md`. Si una fase llegara a adaptar un archivo concreto, lo dirá de forma explícita y conservará el aviso MIT de Bohdan Triapitsyn junto al código.

## 3. Qué es

Una interfaz para **OpenCode**, un agente de programación de código abierto: «the visual workspace around OpenCode» (`packages/docs/content/docs/index.mdx`). OpenChamber no ejecuta modelos ni herramientas: arranca o se conecta a un servidor de OpenCode y añade organización, revisión, automatización y acceso remoto. Corre como app de escritorio, web y PWA, extensión de VS Code y app móvil sobre la misma interfaz.

## 4. Stack

| Capa | Tecnología | Fuente |
|---|---|---|
| Lenguaje | TypeScript 7 y JavaScript (ESM); monorepo con Bun 1.4 y Node ≥ 24.14 | `package.json` |
| Interfaz | React 19 con React Compiler, Zustand 5, Tailwind 4, Vite 7, Base UI y Radix, `cmdk`, `sonner` | `package.json`, `packages/ui/package.json` |
| Editor y diff | CodeMirror 6, `@pierre/diffs`, Shiki | `packages/ui/package.json` |
| Terminal | `libghostty-vt` en el navegador (adaptador de T3 Code); `bun-pty` o `node-pty` en el servidor | `packages/ui/src/lib/ghostty/`, `packages/web/package.json` |
| Servidor | Express 5, `ws`, SSE; `node:sqlite` o `bun:sqlite` para el índice de búsqueda | `packages/web/server/`, `message-search/sqlite.js` |
| Motor de agentes | OpenCode 2.2.7 por HTTP y SSE (`@opencode/client`); la app de escritorio trae su binario | `package.json`, `resources/opencode-cli` en la instalación |
| Escritorio | Electron 45, `electron-builder`, `electron-updater` | `packages/electron/package.json` |
| Móvil | Capacitor 8 | `packages/mobile/package.json` |
| Git | `simple-git`, `@octokit/rest` | `package.json` |
| Voz | Modelos locales con `@xenova/transformers`; servicios compatibles con OpenAI | `package.json`, `server/lib/dictation/`, `server/lib/tts/` |

## 5. Arquitectura

```text
 Escritorio (Electron)   Web / PWA   VS Code (webview)   Móvil (Capacitor)
          └───────────────┬──────────────┴────────────────────┘
                          │  packages/ui: React, Zustand, sync
                          │  HTTP + SSE + WebSocket
                 ┌────────┴─────────────────────────────┐
                 │ Servidor de OpenChamber (packages/web/server)
                 │  Bucles propios: objetivos, cola de mensajes,
                 │  tareas programadas, asistencia, failover
                 │  Git, terminal, cuotas, búsqueda, túneles, relay
                 └────────┬─────────────────────────────┘
                          │  API de OpenCode (HTTP + SSE)
                    OpenCode (`opencode serve`): modelos, herramientas,
                    sesiones, permisos, MCP, skills, credenciales
```

| Paquete | Archivos | Papel |
|---|---|---|
| `packages/ui` | 5 094 | Interfaz compartida, estado, sincronización y contratos de runtime |
| `packages/web` | 1 460 | Servidor, CLI `openchamber`, superficies web |
| `packages/electron` | 255 | Carcasa de escritorio: ventanas, panel de navegador, menús, actualización |
| `packages/vscode` | 192 | Extensión: habla con OpenCode directamente, sin servidor de OpenChamber |
| `packages/mobile` | 130 | Carcasa de Capacitor que se conecta a un servidor existente |
| `packages/sdk` | 213 | Contrato para extensiones de terceros (paneles en `iframe`) |
| `packages/extensions` | 3 | Extensiones propias y su registro |
| `packages/docs` | 724 | Documentación del producto, en inglés y 11 traducciones |

**Decisiones de forma** (*código*, `AGENTS.md` y los `DOCUMENTATION.md`):

- **Lo que debe seguir sin la interfaz vive en el servidor.** Objetivos, cola de mensajes, tareas programadas y modo de permisos corren en `packages/web/server/lib/`, no en la pestaña. Es el mismo principio que el núcleo de AgentForge (Q9).
- **El estado de las funciones propias va en los metadatos de la sesión de OpenCode** (`metadata.openchamber.goal`, `.multirun`…) y en archivos JSON de la carpeta de datos (`~/.config/openchamber`).
- **Dos modelos auxiliares.** El «modelo pequeño» (`server/lib/small-model/`) genera texto a través de OpenCode, sin tocar credenciales. «Jev» es un clasificador externo, de TypeSafe, que solo devuelve veredictos y tiene un plazo de 4 s (`doc`, `classification-providers.mdx`).
- **Herramientas propias para el agente.** Un plugin de OpenCode gestionado da al agente herramientas para crear sesiones, programar tareas, usar notas y planes, manejar el navegador y lanzar workflows (`server/lib/agent-tool/`, `doc` `agent-control-tool.mdx`).

### Diferencias con AgentForge que deciden qué se puede traer

| Tema | OpenChamber | AgentForge | Consecuencia |
|---|---|---|---|
| Motor | Uno: OpenCode, con una API HTTP rica | Cuatro CLIs, cada una con su protocolo | Lo que OpenChamber obtiene con una llamada a OpenCode, AgentForge lo implementa en `af-engine` o lo declara por proveedor |
| Texto auxiliar (títulos, auditorías, resúmenes) | `POST /api/experimental/generate/text` de OpenCode | No hay API (Q1) | Hace falta un «turno auxiliar»: una llamada de una sola vuelta a una CLI, sin herramientas |
| Clasificador rápido | Jev, externo, 4 s | No hay | Red de seguridad y enrutado automático no son viables con una CLI en ese plazo |
| Permisos | Los de OpenCode más tres modos | Modelo propio de concesiones, cinco modos | No se trae nada: AgentForge ya es más completo |
| Varios agentes | Subagentes de OpenCode, multi-run, workflows | Orquestador con workers entre CLIs distintas | Multi-run aporta; workflows se solapa con Orquestar |
| Acceso | Local, LAN, túneles, relay, móvil | Solo local (no-objetivo) | Todo lo remoto se descarta |
| Extensión | SDK de extensiones | No-objetivo | Se descarta |
| Archivos | Editor completo | Visor (no-objetivo: ser un editor) | Se descarta el editor; comentar sí encaja |

## 6. Lista completa de funciones

Rutas abreviadas: `ui/` es `packages/ui/src/`, `srv/` es `packages/web/server/lib/`, `el/` es `packages/electron/` y `doc/` es `packages/docs/content/docs/`.

«Trato»: **P-n** es la fila *n* de la propuesta; **Existe** quiere decir que AgentForge ya lo tiene; **Descartada**, con su motivo.

### 6.1 Conversación y compositor

| Función | Qué hace | Dónde | Trato |
|---|---|---|---|
| Chat con streaming, herramientas y razonamiento | Transcript de la sesión | `ui/components/chat/`, `ui/components/views/ChatView.tsx` | Existe |
| Cola de mensajes | Lo enviado con la sesión ocupada se entrega al quedar libre, también con la interfaz cerrada | `srv/message-queue/runtime.js`, `ui/components/chat/QueuedMessagesStrip.tsx`, `ui/stores/messageQueueStore.ts` | P-2 |
| Comandos `/` | Prompts guardados con `$ARGUMENTS`, `@archivo` y `` !`comando` `` | `ui/components/chat/CommandAutocomplete.tsx`, `ui/components/sections/commands/`, `ui/stores/useCommandsStore.ts`, `doc/chat-input.mdx` | P-4 |
| Snippets `#` | Texto reutilizable insertado en línea | `ui/components/chat/SnippetAutocomplete.tsx`, `ui/components/sections/snippets/`, `ui/stores/useSnippetsStore.ts` | P-10 |
| Menciones `@` | Adjunta un archivo o elige un agente para ese mensaje | `ui/components/chat/FileMentionAutocomplete.tsx`, `fileMentionResults.ts` | P-3 |
| Skills `$` | Carga una skill para esa respuesta | `ui/components/chat/SkillAutocomplete.tsx` | P-40 |
| Modo shell `!` | El mensaje se ejecuta como comando, sin ir al agente | `ui/components/chat/ChatInput.tsx`, `BackgroundShellsStrip.tsx` | P-28 |
| Adjuntos, pegar imagen, arrastrar | — | `ui/components/chat/FileAttachment.tsx`, `ui/lib/nativeImagePaste.ts` | Existe |
| Borradores e historial | El texto sin enviar se conserva por sesión; ↑ y ↓ recuperan mensajes anteriores | `ui/lib/chatDraftPersistence.ts`, `srv/session-drafts/routes.js`, `ui/components/chat/inputHistory.ts`, `ui/stores/useInputHistoryStore.ts` | P-1 |
| Selector de modelo con niveles de razonamiento | — | `ui/components/model-picker/`, `ui/lib/modelEfforts.ts` | Existe |
| Indicador y panel de contexto | Porcentaje de la ventana usado, tokens, coste y reparto | `ui/components/layout/HeaderContextUsage.tsx`, `ContextPanel.tsx`, `contextBreakdown.ts`, `ui/components/chat/work-status/contextUsage.ts` | P-5 |
| Lista de tareas del agente | Los todos de la sesión en el panel de estado | `srv/session-todos/runtime.js`, `ui/stores/useSessionTodosStore.ts` | P-12 |
| Resumen y sugerencia | Tras un turno, un resumen y el siguiente mensaje probable | `srv/session-assist/{runtime,prompt,context}.js`, `ui/components/chat/SessionSuggestionChip.tsx`, `SessionRecapSpacer.tsx` | P-31 |
| Título automático | Nombre de la sesión y de la tarea puesto por el modelo | `ui/components/session/SessionAiRenameMenuItem.tsx`, `ui/lib/sessionTitle.ts`, `ui/lib/sessionWorkTitle.ts` | P-9 |
| Pregunta al margen («btw») | Una pregunta lateral que no entra en la sesión | `ui/components/chat/btw/`, `ui/lib/btw.ts` | Descartada: es una bifurcación temporal de la sesión (`forkAtTranscriptCut` en `ui/lib/btw.ts`); va detrás de P-37 |
| Bifurcar, «nueva sesión desde esta respuesta» | — | `ui/components/session/ForkSessionDialog.tsx`, `ui/lib/sessionForkInheritance.ts` | P-37 |
| Exportar la sesión | A Markdown | `ui/lib/exportSession.ts` | P-11 |
| Diagramas Mermaid | Se dibujan en el transcript | `ui/components/chat/markdown/MarkdownMermaid.tsx` | P-30 |
| Dictado y lectura en voz alta | Voz a texto local o por servicio; texto a voz | `ui/components/dictation/`, `srv/dictation/`, `srv/tts/`, `doc/voice.mdx` | P-38 |
| Chats sin proyecto | Conversación en una carpeta desechable | `ui/lib/chatDirectories.ts`, `doc/chats.mdx` | P-16 |

### 6.2 Autonomía y varios agentes

| Función | Qué hace | Dónde | Trato |
|---|---|---|---|
| Objetivos de sesión | Un auditor decide tras cada turno si seguir, terminar o parar; con presupuesto de tokens y tope de turnos | `srv/session-goal/{runtime,audit,create,objectives,routes}.js`, `ui/components/chat/SessionGoalButton.tsx`, `SessionGoalDialog.tsx`, `SessionGoalRow.tsx` | P-18 |
| Multi-run | El mismo encargo a varios modelos, cada uno en su sesión y, si se quiere, en su worktree | `ui/lib/multirun/`, `ui/components/multirun/`, `ui/stores/useMultiRunStore.ts` | P-19 |
| Fusión | Combina los resultados de un multi-run en una sesión nueva | `ui/lib/multirun/fusion.ts`, `autoFusion.ts` | P-32 |
| Tareas programadas | Un prompt diario, semanal, una vez o por cron; también como archivo Markdown en `.agents/loops/` | `srv/scheduled-tasks/{service,runtime,routes,loops}.js`, `ui/components/session/ScheduledTasksDialog.tsx`, `ScheduledTaskEditorDialog.tsx`, `ui/lib/cron.ts` | P-25 |
| Cambio al llegar a un límite | Pasa a otra cuenta o a un modelo de reserva y repite el intento | `srv/limit-failover/{policy,runtime}.js`, `ui/hooks/useLimitFailoverNotices.ts` | P-24 |
| Modelo pequeño | Texto auxiliar para las funciones propias | `srv/small-model/{client,index,routes}.js`, `ui/stores/useSmallModelStore.ts` | P-8 |
| Revisión automática | Otra sesión revisa los cambios y devuelve comentarios | `srv/auto-review/runtime.js`, `ui/components/session/ReviewFlowDialog.tsx`, `ui/lib/reviewFlow.ts` | P-36 |
| Workflows | Un script reparte una tarea entre hasta 200 agentes | `srv/workflows/`, `doc/workflows.mdx` | Descartada: se solapa con Orquestar |
| Herramienta de control | El agente crea sesiones y tareas programadas desde el chat | `srv/agent-tool/`, `srv/openchamber-control/` | Descartada: `delegate_task` ya lo cubre |
| Enrutado automático de modelo | Jev elige el modelo por tipo de encargo | `srv/routing/`, `ui/components/sections/routing/` | Descartada: necesita el clasificador externo |
| Red de seguridad en permisos | Jev deja pasar lo rutinario y retiene lo arriesgado | `srv/permission-auto-accept/`, `doc/permissions.mdx` | Descartada: necesita el clasificador; Claude ya tiene `auto` |
| Memoria de agentes | Lo que los agentes guardan entre sesiones | `srv/agent-memory/`, `ui/components/session/project-context/MemorySection.tsx` | Dentro de P-20, como ampliación posterior |

### 6.3 Proyecto, Git y revisión

| Función | Qué hace | Dónde | Trato |
|---|---|---|---|
| Proyectos, cambio de proyecto, nombre y color | — | `ui/components/projects/`, `ui/stores/useProjectsStore.ts` | Existe (espacios) |
| Acciones de proyecto | Comandos guardados que corren en una terminal; pueden abrir la dirección que imprimen | `ui/lib/projectActions.ts`, `projectActionTerminal.ts`, `projectActionOpenUrl.ts`, `ui/components/sections/projects/ProjectActionsTab.tsx`, `ProjectActionEditorDialog.tsx` | P-6 |
| Entorno del proyecto | Variables o un comando (`direnv export json`) para Git, terminal y acciones | `ui/components/sections/projects/ProjectEnvironmentSection.tsx`, `srv/environment/` | Descartada: caso de macOS y Linux |
| Configuración en el repositorio | Acciones, comandos de preparación y planes en `.openchamber/project.json`, con confianza por contenido | `doc/repository-config.mdx`, `srv/projects/` | Fuera de la primera versión de P-6 (Q23) |
| Notas, todos y planes | Por proyecto, con herramienta para que los agentes los lean y escriban | `srv/project-context/{runtime,routes,plan-progress}.js`, `ui/components/session/project-context/`, `ui/stores/useProjectContextStore.ts` | P-20 |
| Panel de Git | Stage, commit con mensaje generado, ramas, push, pull, historial, stash, conflictos | `ui/components/views/GitView.tsx`, `ui/components/views/git/`, `ui/stores/useGitStore.ts`, `srv/git/` | P-26 |
| Sesiones en worktree | Diálogo de creación, worktree rápido, comandos de preparación y cierre, archivar, restaurar, integrar | `ui/components/session/NewWorktreeDialog.tsx`, `ui/components/views/WorktreesView.tsx`, `srv/git/worktree-creation.js`, `ui/lib/git/integrateWorktreeCommits.ts` | P-21 |
| Visor de diff | Por turno, sin confirmar, rama o pull request | `ui/components/views/DiffView.tsx`, `PierreDiffViewer.tsx` | Existe, más simple |
| Comentarios en diff y archivos | Comentar líneas o una selección; el comentario va al compositor | `ui/components/comments/`, `ui/lib/addSelectionToChat.ts`, `ui/stores/useInlineCommentDraftStore.ts` | P-13 |
| Recorrido de cambios | Un modelo ordena y explica un diff en pasos | `srv/walkthrough/`, `ui/components/views/walkthrough/`, `ui/stores/useWalkthroughStore.ts` | P-39 |
| Hosts de Git | Issues y pull requests de GitHub, GitLab, Gitea, Forgejo y Gerrit; tablero; empezar sesión desde un issue | `srv/github/`, `srv/gitlab/`, `srv/gitea/`, `srv/forgejo/`, `srv/gerrit/`, `ui/components/sourceBoard/`, `ui/components/views/PullRequestView.tsx` | P-41 (solo GitHub) |
| Linear | Issues de Linear | `srv/linear/` | Descartada: fuera de la visión |
| Identidades de Git | Nombre, correo y credenciales por repositorio | `ui/components/sections/git-identities/`, `srv/git/identity-storage.js` | Descartada: lo resuelve Git |
| Editor de archivos | CodeMirror con guardado automático | `ui/components/views/FilesView.tsx`, `ui/lib/codemirror/` | Descartada: no-objetivo |
| Abrir en otra app | Abre el proyecto o un archivo en un editor o en el explorador | `ui/lib/openInApps.ts`, `ui/stores/useOpenInAppsStore.ts`, `el/windows-app-discovery.mjs` | P-27 |

### 6.4 Navegador y terminal

| Función | Qué hace | Dónde | Trato |
|---|---|---|---|
| Panel de navegador | Página junto al chat, con sesión propia | `ui/components/browser/BrowserPane.tsx`, `el/browser-panel-*.mjs` | Existe |
| Servidores de desarrollo | Lista los puertos locales en escucha y los abre con un clic; «Abrir vista previa» desde la terminal | `srv/dev-servers/{parse,routes}.js`, `ui/lib/browser/devServers.ts`, `ui/lib/detectDevServer.ts`, `ui/lib/terminalPreview.ts`, `ui/components/browser/BrowserEmptyState.tsx` | P-7 |
| Anotar la página | Elemento, región o dibujo, con nota y captura, adjuntos al mensaje | `ui/components/browser/useFrameAnnotation.ts`, `useAnnotationAttach.ts`, `ui/lib/browser/annotation{Overlay,Prompt,Screenshot,Session}.ts`, `el/browser-panel-preload.cjs` | P-22 |
| Barra de dispositivo y herramientas | Tamaños, claro u oscuro forzado, zoom, recarga sin caché, borrar cookies, historial de direcciones, DevTools | `ui/components/browser/BrowserDeviceBar.tsx`, `BrowserToolbar.tsx`, `BrowserAddressSuggestions.tsx`, `ui/lib/browser/viewport.ts`, `ui/stores/useBrowserHistoryStore.ts` | P-17 |
| El agente maneja el navegador | Abrir, leer, pulsar, escribir, desplazar, capturar | `srv/browser-control/{broker,provider,routes}.js` | Existe |
| Terminal | Pestañas, reconexión | `ui/components/terminal/`, `srv/terminal/` | Existe |

### 6.5 Organización y avisos

| Función | Qué hace | Dónde | Trato |
|---|---|---|---|
| Barra lateral: por proyecto o por tiempo, fijar, archivar | — | `ui/components/session/sidebar/` | Existe |
| «En curso» y marcar como hecha | Lo no terminado queda arriba hasta marcarlo | `srv/session-work/`, `ui/lib/sessionWorkMetadata.ts`, `ui/components/session/sidebar/works/` | P-33 |
| Carpetas de sesiones | — | `srv/session-folders/`, `ui/stores/useSessionFoldersStore.ts` | P-33 |
| Buscador y paleta | — | `ui/components/search/`, `ui/lib/search/`, `ui/lib/paletteCommands.ts` | Existe |
| Búsqueda en el texto de los mensajes | Índice de texto completo en SQLite | `srv/message-search/{indexer,sqlite,store,runtime,routes}.js`, `ui/lib/messageSearch.ts` | P-14 |
| Uso y cuotas | Página por proveedor con barra, desglose y ritmo; resumen en la cabecera | `ui/components/usage/UsageProviderCards.tsx`, `ui/components/sections/usage/`, `ui/lib/quota/`, `srv/quota/` | P-15 |
| Avisos | De escritorio y push; por tipo de evento; plantillas | `srv/notifications/`, `doc/notifications.mdx` | Existe en parte; P-29 |
| Atajos configurables | — | `ui/lib/shortcuts/` | Existe el registro |
| Mini chat | Ventana pequeña con atajo global | `el/mini-chat-global-shortcut.mjs`, `ui/components/mini-chat/MiniChatLayout.tsx` | P-34 |
| Temas | Integrados, JSON propios, importar de VS Code | `ui/lib/theme/`, `docs/CUSTOM_THEMES.md` | P-35 |

### 6.6 Configuración del motor

| Función | Qué hace | Dónde | Trato |
|---|---|---|---|
| Proveedores y credenciales | Conectar proveedores de OpenCode | `ui/components/sections/providers/` | Descartada: cada CLI gestiona su sesión (Q1) |
| Agentes | Modelo, temperatura, prompt y herramientas de cada agente | `ui/components/sections/agents/` | Existe como roles |
| Servidores MCP | Locales o remotos, personales o del proyecto | `ui/components/sections/mcp/`, `ui/components/mcp/`, `ui/stores/useMcpConfigStore.ts` | P-23 |
| Skills y catálogo | Crear skills e instalar las de un repositorio | `ui/components/sections/skills/`, `srv/skills-catalog/`, `ui/stores/useSkillsStore.ts` | P-40 |
| Magic Prompts | Editar los prompts internos | `srv/magic-prompts/`, `ui/components/sections/magic-prompts/` | Descartada como función propia: los prompts de cada fase quedan en el código |
| Permisos | Tres modos sobre las reglas de OpenCode | `ui/stores/permissionStore.ts` | Existe, más completo |

### 6.7 Plataforma y acceso (todo descartado)

| Función | Dónde | Motivo |
|---|---|---|
| Web, PWA, contraseña de la interfaz, passkeys | `packages/web/`, `srv/ui-auth/`, `srv/client-auth/` | No-objetivo: modo servidor |
| Relay privado, túneles, emparejar dispositivos | `srv/relay/`, `srv/tunnels/`, `srv/cloudflare-tunnel.js` | No-objetivo: control remoto |
| Instancias remotas, SSH, proxy | `ui/components/sections/remote-instances/`, `ui/lib/desktopSsh.ts` | No-objetivo: SSH |
| Apps móviles | `packages/mobile/` | No-objetivo: móvil |
| Extensión de VS Code | `packages/vscode/` | Fuera de la visión |
| SDK de extensiones | `packages/sdk/`, `packages/extensions/` | No-objetivo: plugins |
| Modo empresa, política de máquina | `srv/enterprise-mode.js` | No-objetivo: multiusuario |
| Espacios aislados en Docker | `srv/spaces/` | No-objetivo: sandbox propio |
| Actualización de la app | `ui/components/update/` | Existe (H10-04) |
| Interfaz en varios idiomas | `ui/lib/i18n/` | La interfaz sigue en español (decisión del 2026-11-11) |
