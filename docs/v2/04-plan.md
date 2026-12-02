# Plan de AgentForge V2

Decisiones en [03-sintesis](03-sintesis.md); las referencias Q1–Q27 apuntan allí. Este documento es de diseño: los esquemas describen contratos y no son código de producción.

**Qué es V2:** un entorno para desarrolladores en el que abres una o varias carpetas y chat, terminal, navegador y agentes viven en un mismo lienzo. Orquesta las CLIs que ya tienes instaladas, y cualquiera de ellas puede ser orquestador.

## 1. Arquitectura

```text
┌─ Ventana (Tauri 2, proceso agentforge) ─────────────────────────┐
│  Interfaz: React, TypeScript, Tailwind, xterm.js  (WebView2)    │
│  Panel de navegador: WebView2 hermana, solo mientras está abierto│
└───────────────┬─────────────────────────────────────────────────┘
                │ IPC local (named pipe): órdenes, estado, eventos,
                │ flujos de terminal
┌───────────────┴─ Núcleo (af-core-host) ─────────────────────────┐
│  Actor único · sesiones · concesiones · tareas · escritores      │
│  SQLite + archivos · terminales (ConPTY) · snapshots de Git      │
└──┬──────────────┬───────────────┬──────────────┬────────────────┘
   │ drivers      │               │              │ MCP stdio + IPC
 claude         codex          opencode         agy   ◄── agentforge-mcp
 (stream-json) (app-server)     (ACP)      (headless)    (puente, un token por tarea)
```

**Decisiones de forma:**

- **El núcleo posee los procesos** y sobrevive a la ventana (Q9). La ventana es un cliente y puede cerrarse o fallar sin afectar a los agentes.
- **Al cerrar la ventana** se pregunta si seguir en segundo plano o detener todo. Se puede recordar la respuesta.
- **Estado por instantánea y eventos:** al conectar, el cliente pide una instantánea. Los eventos actualizan, y si se atrasa, vuelve a pedirla (patrón de V1 y Herdr).
- **El IPC se protege** con un named pipe con ACL del usuario actual más un token por instalación.

### Crates

| Crate | Función | Origen | Depende de |
|---|---|---|---|
| `af-core` | Contratos, sin IO ni tokio | Nuevo | Nada |
| `af-process` | Supervisión, Job Objects, ConPTY | V1 revisado | Nada |
| `af-providers` | Drivers sans-IO, descubrimiento, manifiestos | V1 revisado | core, process |
| `af-workspace` | Raíces, rutas, Git, snapshots | V1 revisado en parte | core, process |
| `af-storage` | SQLite y archivos | Nuevo, con ideas de V1 | core |
| `af-engine` | Actor, concesiones, tareas, escritores | Nuevo, con piezas de V1 | core, process, providers, workspace, storage |
| `af-core-host` | Binario del núcleo e IPC | Nuevo | core, engine |
| `af-app` | Binario de Tauri, puente fino | Nuevo | core |
| `af-mcp` | Puente MCP mínimo | V1 revisado | core |
| `fake-agent` | CLI simulada para tests | V1 revisado | core |
| `ui/` | Interfaz web (no es un crate) | Nuevo | Tipos generados de `af-core` |

**Regla:** la app no habla con drivers ni procesos. Los tipos de TypeScript se generan desde `af-core`, para que el contrato no se duplique a mano.

### Modelo de datos

| Entidad | Campos principales |
|---|---|
| **Espacio** | Nombre, carpeta de identidad opcional, diseño de paneles. Sin confianza ni autorización |
| **Conversación** | Espacio, título, raíces, forma de trabajo, modo de permisos, agente |
| **Raíz** | Ruta canónica, ¿es Git?, acceso (lectura o lectura y escritura), origen (mensaje, diálogo, concesión), estado de configuración |
| **Mensaje** | `parentId` (árbol, Q19), autor, modelo y proveedor, partes |
| **Parte** | `text`, `thinking`, `tool_call` (con su aprobación), `file_change`, `delegation`, `question`, `notice`, `error` |
| **Tarea** | Conversación, padre, profundidad, agente, raíces, estado, encargo, resultado |
| **Resultado** | **Hechos** (verificados por el motor) separados de **Declarado** (lo que dice el agente) |
| **Concesión** | Ver §3 |

**Dónde se guarda (2026-11-03, H10-02):** en `%LOCALAPPDATA%\AgentForgeV2`, o en `AF_DATA_DIR` si viene. Ahí están la base de datos, el registro del núcleo, el token del pipe, los turnos, las copias de trabajo y el perfil del navegador. No es `%LOCALAPPDATA%\AgentForge`: esa es la carpeta de V1, que tiene un `agentforge.db` del mismo nombre (Q13). La ruta se decide en un solo sitio, `af_core::paths`.

## 2. Espacios y varias raíces

*Actualizado el 2026-11-01 con lo medido en H4 (`docs/roadmap/h4-informe.md`).*

### Abrir y añadir

- **Abrir una carpeta:** selector o arrastrar. Crea un espacio y una conversación. Sin diálogo, y sin exigir Git (R3, Q12).
- **Una conversación tiene una lista de raíces (R4).** La primera es el directorio de trabajo; las demás se pasan a la CLI como carpetas adicionales.
- **Las sesiones pueden cambiar de raíces** en cualquier momento entre turnos.

### Rutas que indica el usuario (Q17, Q22)

Antes de enviar un turno, **el motor** analiza el texto que escribió el usuario, no lo que dice el modelo:

1. Reconoce rutas absolutas de Windows (`D:\Apps`, `D:/Apps`), `~/`, y las de WSL (`/mnt/d/...`).
2. Comprueba que existen. Si la ruta es un archivo, toma su carpeta como raíz y conserva el archivo como referencia.
3. La añade como raíz de la conversación, con lectura y escritura y **sin tarjeta**.
4. Muestra en el transcript una línea discreta, «Carpeta añadida: `D:\Apps`», con un botón para quitarla.

Vale lo mismo para adjuntos, menciones y selector de carpetas. **El texto de un archivo, de una herramienta o de una web nunca dispara este mecanismo.** Si un agente pide una ruta por su cuenta, la decide su modo de permisos.

### Cómo llega a cada CLI

| CLI | Mecanismo | Estado |
|---|---|---|
| Claude | `--add-dir` en cada turno, más una concesión `allow` de la ruta: sin ella, `manual` sigue preguntando | Medido en H0 y H4 |
| Codex | `sandbox_workspace_write.writable_roots` en `thread/start`, y el motor responde `requestApproval` con la concesión | Medido en H4 y, con el driver, en H5: `workspace-write` no impidió escribir fuera en Windows, así que no es una barrera. En `untrusted` cada escritura pregunta y la concesión responde sin tarjeta si edita con `apply_patch`; por eso el driver se lo pide. Un comando que escriba sigue preguntando |
| OpenCode | `external_directory` con un patrón por raíz: `{"*": "ask", "<raíz>/**": "allow"}` | Medido en H4: sin tarjeta en la raíz, y fuera pregunta |
| Agy | Sin barrera, por `--dangerously-skip-permissions`; la lista de raíces llega por prompt | Como V1 (Q11), sin medir |

**Todas reciben un manifiesto de raíces** en el prompt: identificador, ruta y acceso, marcado como datos y no como instrucciones. Si V2 corre con WSL, las rutas se traducen (`D:\` a `/mnt/d/`).

### Escritores y atribución

- **Un escritor por carpeta (Q18):** el permiso de escritura se concede por ruta canónica. Un turno reserva todas sus raíces de escritura en orden fijo, para evitar bloqueos mutuos.
- **Si una carpeta está ocupada,** el turno queda en cola, con el motivo visible y un botón «Usar un worktree».
- **Con Git:** snapshot antes y después por cada raíz, con la neutralización de V1. El resultado distingue raíces.
- **Sin Git:** sin diff verificado, y el resultado lo dice (Q12). Se ofrece `git init` con un botón.
- **Escrituras fuera de las raíces:** no se atribuyen. Se declara así, porque V1 no pudo cerrarlas.

### Configuración del repositorio (Q23)

Antes de lanzar una CLI, el motor revisa si la **primera raíz** tiene configuración ejecutable: hooks, `apiKeyHelper`, `.mcp.json`, `.codex/` u `opencode.json`.

| Caso | Comportamiento |
|---|---|
| Sin configuración ejecutable | Se carga todo sin preguntar |
| Con ella | Se trabaja sin cargarla, con un aviso no bloqueante: «Este repositorio tiene hooks: ¿cargarlos?». La respuesta se recuerda para esa carpeta |
| Raíces añadidas | Solo acceso a archivos |

**Solución a una limitación medida en V1:** con Claude, `--setting-sources user` también deja fuera `CLAUDE.md`. Mientras los hooks no estén aceptados, el motor inyecta `CLAUDE.md` y `AGENTS.md` en el prompt. Se verifica en H4.

## 3. Modelo de permisos

### Dos controles (Q7)

- **Permisos:** Solo lectura, Preguntar (predeterminado), Aceptar ediciones, Automático (solo si la CLI lo tiene) y Acceso total (confirmación por conversación, nunca predeterminado).
- **Forma de trabajo:** Directo u Orquestar.

### Concesión: un único concepto

Sustituye a los 7 mecanismos de V1.

| Campo | Valores |
|---|---|
| Efecto | `allow`, `ask`, `deny` |
| Sujeto | Herramienta (`Edit`, `mcp:servidor:*`), comando o ruta con acceso |
| Alcance | Una vez, conversación o siempre |
| Ámbito | Todas las CLIs o una en concreto |
| Vínculo | Huella de un MCP, si procede: si el servidor cambia, se vuelve a preguntar |

**Evaluación:** `deny` → `ask` → `allow` → valor del modo. `deny` siempre gana, también en Acceso total, y las concesiones viven en una sola tabla, visible y editable en Ajustes.

**Comandos:** por defecto, comando exacto. Una regla por prefijo, como `cargo test *`, solo coincide si el comando **no contiene metacaracteres de shell** (`;`, `&`, `|`, `>`, `` ` ``, `$(`). Si los contiene, se pregunta. Así `cargo test; rm -rf .` no entra por esa regla.

**Crear worktrees, delegar y demás acciones del motor** usan este mismo modelo, sin tarjetas especiales.

### La tarjeta

- **Dice en una frase qué se pide y por qué se pregunta,** con previsualización tipada: comando, diff o ruta.
- **Botones:** Permitir, Rechazar, y un menú para «esta conversación» o «siempre». «Decir qué hacer» responde con texto si la CLI lo admite.
- **Lotes:** varias peticiones de un mismo turno se resuelven de una vez.
- **Si no se puede recordar,** lo explica, por ejemplo porque contiene un secreto.
- **Decisión guardada en el transcript.** Sin límite de tiempo: espera hasta que respondas, canceles o se cierre el turno.
- **Teclado:** nunca se permite por defecto al pulsar Enter sin foco.

### Cobertura real por proveedor

Se muestra en el selector y en Ajustes. Nada se presenta como barrera si no lo es.

**Medido con la app (2026-11-01):** `docs/roadmap/h5-datos/proveedores-real.json`, una muestra por caso con Codex y OpenCode. En Aceptar ediciones, el motor acepta sin tarjeta las escrituras dentro de las carpetas de la conversación y pregunta fuera de ellas.

**Codex (2026-11-01):** en `docs/roadmap/h3-datos/codex-politica.json`, con `on-request` escribió dentro de la carpeta sin ninguna petición; con `untrusted` llegó una, y rechazarla impidió escribir. Por eso Preguntar usa `untrusted`.

| Modo | Claude (Q16) | Codex (`app-server`) | OpenCode (ACP) | Agy (Q11) |
|---|---|---|---|---|
| Solo lectura | `plan` | `read-only`, `on-request` | `plan`, permisos en `ask` | `--mode plan`, **solo por prompt** |
| Preguntar | `manual` + tarjetas | `workspace-write`, `untrusted` (medido en H3, 2026-11-01) | `build`, `ask` | No pregunta |
| Aceptar ediciones | `acceptEdits` + tarjetas | `workspace-write`, `on-request`: escribe y ejecuta sin preguntar, también fuera de la carpeta (medido en H5) | `edit: allow`, resto `ask`: fuera de la carpeta pregunta (medido en H5) | `accept-edits` |
| Automático | `auto`, decide su clasificador | No aplica | No aplica | No aplica |
| Acceso total | `bypassPermissions` | `danger-full-access`, `never` | Permisos en `allow` | `accept-edits` |
| Tarjetas | Herramienta MCP `approve` | `requestApproval` | `session/request_permission` | **Ninguna, con aviso permanente** |

**De dónde sale la tabla (2026-11-03, H10-07):** de los manifiestos de `crates/af-providers/manifests/`, que también usa Ajustes. El test `the_coverage_shown_is_what_is_launched` comprueba que los términos de cada cobertura (`read-only`, `bypassPermissions`, `--mode`…) son lo que se lanza. Qué protege AgentForge y qué no, con su evidencia: `docs/security.md`.

**Plazos:** la petición de aprobación es la única llamada que puede esperar sin límite. Claude se configura con `"timeout": 2147483647` en el servidor `agentforge`; V1 lo analizó sin medirlo en vivo, así que se mide en H3. Si la CLI corta la espera, el turno queda «esperando decisión» y se reanuda con `--resume` al responder (pausa duradera).

## 4. Integración de proveedores

### Contrato

Cada proveedor combina:

- **Manifiesto** incluido en la app, en TOML: identificador, cómo encontrarlo, familia de driver, capacidades y lista de modelos de respaldo. No se descarga de la red.
- **Familia de driver** en Rust, sans-IO: `claude-stream-json`, `codex-app-server`, `acp` y `headless-ndjson`.

**Añadir un proveedor:** si habla ACP, basta con un manifiesto; si no, una familia nueva. Es lo que hace posible «añadir más proveedores después». Un proveedor de API no necesita familia nueva: `af-agent` habla ACP con el núcleo y llama a la API (Q1, desde 2026-11-20).

**El driver produce partes tipadas** (§1) y `TurnOutcome` con éxito, fallo clasificado, cancelación y denegaciones. Declara además cómo reanudar la TUI (§6).

### Se traen de V1, revisados

Descubrimiento (incluido WSL y MSIX), drivers y fixtures de las cuatro CLIs, redacción de secretos, entorno sin credenciales ajenas, compatibilidad por capacidades (ADR-0017) y la evidencia de `docs/providers/`.

### Dónde se ejecuta cada CLI (2026-11-04, H10-10)

En Ajustes, por CLI: «Automático» (Claude en WSL si está allí, las demás en Windows), «Windows» o una distro de WSL. Se guarda en el núcleo y vale al descubrir, en cada turno y en la TUI; cambiarla vuelve a comprobar esa CLI. Las variables `AF_CLAUDE`, `AF_CODEX`… siguen mandando. Agy, solo en Windows (Q11). El comando de cada CLI en Linux lo declara su manifiesto (`localizar.wsl`).

### Selector de modelos

- Una sola elección en el compositor: **preset con nombre**, o proveedor y modelo. Por ejemplo, «Revisor rápido».
- Búsqueda, favoritos y lista virtual, agrupados por proveedor con su estado (disponible, sin sesión, sin instalar).
- Modelos desde la CLI si los lista; si no, desde la última lectura guardada y el manifiesto. **Con Claude no hay comando para listarlos,** y V1 los lee por PTY: se conserva, en segundo plano, con caché de un día y sin contestar nunca a un diálogo suyo. Si sale uno, se usa el manifiesto.
- **Codex por MSIX no se localiza todavía (2026-11-01):** se busca en `PATH`, `%LOCALAPPDATA%\Programs\OpenAI\Codex` y npm.

### Límites de uso

Se muestran desde el principio (Q10). Autocontinuar queda en [PROMPTPENDIENTE](PROMPTPENDIENTE.md).

## 5. Protocolo de orquestación

**Se activa con Orquestar.** Cualquier proveedor puede ser orquestador. El usuario elige los perfiles de worker permitidos.

**Roles y equipo (2026-11-09, H10-19).** Los perfiles de worker son **roles** globales: nombre, cuándo usarlo (lo lee el orquestador), CLI, modelos por defecto (vacío: cualquiera), tope de permisos e instrucciones, en Ajustes → Roles, junto a unas instrucciones para todo orquestador. El **equipo** de una conversación guarda solo lo que difiere: los roles apagados y los modelos de cada rol; un rol nuevo entra encendido. Cambiarlo en una conversación lo guarda también en su espacio, y las conversaciones nuevas del espacio empiezan con él. El motor aplica la elección: `list_agents` devuelve los roles del equipo, `delegate_task` recibe `role`, rechaza un modelo no permitido y, sin modelo, usa el primero permitido en lugar del predeterminado de la CLI. Las instrucciones del rol van delante del encargo, sin quitar las reglas de abajo, y el modo del worker es el menor entre la conversación y el rol. Al pasar a roles, cada CLI recibió un rol «General» con cualquier modelo, y las CLIs que una conversación tenía elegidas pasaron a su equipo.

**Solo se delega con `delegate_task` (2026-11-15, H10-21).** En Orquestar, el orquestador no usa las formas de delegar de su propia CLI. Sin esto, Claude repartía el trabajo con su herramienta `Agent`: no había tarea, ni tarjeta, ni worker de otra CLI, y el subagente heredaba los permisos del orquestador. El usuario no tiene que nombrar `delegate_task`: pida como pida que se reparta, solo vale esa herramienta. Se impone en tres sitios:

1. Una regla fija de AgentForge delante de cada turno del orquestador (`ORCHESTRATOR_RULE`, en `af-engine/src/context.rs`). También le pide que no lance otros agentes desde la terminal.
2. La descripción de `delegate_task`, que cada CLI envía al modelo con sus herramientas.
3. Una barrera de la CLI, donde existe:

| CLI | Barrera | Medido en |
|---|---|---|
| Claude | `--disallowedTools Agent,Task,SendMessage,ListAgents,RemoteTrigger`: la CLI deja de ofrecérselas al modelo | 2.1.323 |
| Codex | `agents.enabled = false` en la configuración del hilo: desaparecen `spawn_agent` y el resto de `collaboration`. `features.multi_agent = false` no basta, porque el catálogo de modelos impone la versión 2 de los subagentes | 0.164.0 |
| OpenCode | `permission.task = "deny"`: deja de ofrecer `subagent` | 2.3.0 |
| Agy | Ninguna (Q11): solo le llegan la regla y la descripción | — |

En Directo y en los workers no cambia nada: ahí cada CLI usa sus subagentes como quiera.

### Herramientas MCP del orquestador

| Herramienta | Función |
|---|---|
| `list_agents` | Roles del equipo: cuándo usarlos, su CLI y sus modelos permitidos |
| `delegate_task` | Lanza una tarea, con rol, modelo permitido, encargo, raíces, worktree opcional y dependencias. **Responde de inmediato** |
| `create_worktree` | Crea un destino, con el modelo de concesiones |
| `get_task_status`, `get_task_tail`, `wait_for_task_output` | Observar sin bloquear; las esperas tienen un máximo de 120 s |
| `wait_for_tasks` | Espera acotada |
| `get_task_result` | Hechos y declarado |
| `cancel_task` | Cancela |
| `send_message_to_task` | Solo si el proveedor lo declara con evidencia |

**El worker** recibe solo `submit_result`, y sus herramientas normales.

### Flujo

1. El orquestador delega y termina su turno.
2. El motor **registra el despertar antes de lanzar al worker,** para que un fallo no lo pierda.
3. Asigna escritores y lanza los workers en paralelo. Varios escriben a la vez si usan carpetas o worktrees distintos (Q18).
4. Cada worker entrega `submit_result`. El motor añade los hechos: snapshot de Git, comandos observados, salida.
5. Con todos terminados, o si uno falla, el motor reanuda al orquestador con los resultados.
6. Un mensaje del usuario entra en cola, o por `send_message_to_task` si procede.

### Reglas

- **Profundidad 1:** los workers no delegan (Q24).
- **Push:** un worker no hace push salvo que el mensaje del usuario lo pida (Q24). Se aplica con una regla `ask` de `git push*`, además del prompt. Se declara que por shell solo lo cubre lo que la CLI pregunta.
- **Permisos del worker:** nunca más que el modo de la conversación. Las concesiones de la conversación se comparten.
- **Raíces del worker:** un subconjunto de las de la conversación, más sus worktrees.
- **Aprobaciones de un worker** llegan al Inbox con su nombre. Las tareas no ven las de otras.
- **Hilo del worker:** solo lectura para el humano, con botones de detener y abrir su TUI.
- **Interrupciones:** al reiniciar, una tarea queda `Interrupted` y se reanuda continuando su conversación si la evidencia lo permite. Si no, en conversación nueva y con el motivo visible (lógica de V1).
- **Límites:** tareas, tiempo y presupuesto configurables, sin límite de duración por defecto.

**Se conservan** de V1 los tokens por tarea, el puente MCP, la entrega no bloqueante y los estados `Partial` para resultados incompletos.

### Cómo quedó en H8 (2026-11-02)

- **Un worker es una conversación hija** de la que delega, con su tarea. Usa los turnos, las tarjetas, la cola de escritores, los snapshots de Git y la TUI que ya existían.
- **Cómo llega el MCP a cada CLI, sin token en el argv:** Claude por su `mcp.json` del turno; Codex en `config.mcp_servers` de `thread/start`, por stdin, con `default_tools_approval_mode = "approve"`; OpenCode en `mcpServers` de `session/new`; Agy en el `mcp_config.json` de su perfil, sin token, porque el perfil es de todas las conversaciones: el token va en el entorno del proceso de Agy y lo hereda el servidor. Sin token, `af-mcp` no ofrece nada.
- **Un orquestador y sus workers no se esperan por la carpeta:** si el orquestador espera dentro de su turno, se bloquearían el uno al otro. Dos workers sí se esperan entre ellos (Q18).
- **El fin del turno de un worker no te avisa ni queda sin ver:** lo recibe su orquestador, y es su turno el que avisa. Sus tarjetas sí llegan al Inbox, con «Worker ·» delante.
- **Reanudar:** al reiniciar, una tarea a medias vuelve a la cola y su worker continúa su sesión con el encargo de nuevo. No hay estado `Interrupted` propio de la tarea: queda `en_curso` hasta que su turno acaba.
- **Push (Q24):** la regla `ask` de `git push` se pone salvo que el último mensaje del usuario al orquestador diga «push». Es un indicio, no una garantía: un encargo copiado en tu mensaje también lo contiene.

## 6. Interfaz

### Elección: Tauri 2 + WebView2 + React (Q14)

| Elemento | Elección | Nota |
|---|---|---|
| Ventana | Tauri 2, con Mica en Windows 11 | Translucidez nativa |
| Estado | Solo el del núcleo más estado local de vista | Sin lógica de negocio en la interfaz |
| Transcript | Lista virtualizada, con Markdown incremental y resaltado | Requisito de rendimiento del tope de RAM |
| Terminal | `xterm.js` con WebGL | Sobre ConPTY en el núcleo |
| Tests | Playwright por CDP sobre WebView2, y Vitest | Solo en desarrollo. Se comprueba en H0 |

**Por qué, con los datos a la vista:** es el camino más directo a tu objetivo visual y a texto y scroll como los de una app web. **Su coste es la RAM,** que Tauri no garantiza: el único dato sobre Windows que encontré lo sitúa cerca de Electron. Por eso H0 es una prueba que debe superarse antes de seguir.

**Alternativas si H0 falla:** GPUI y después egui. Decides tú, con las cifras.

### Navegador embebido

- **Es una WebView2 hermana,** colocada sobre el rectángulo del panel, y solo existe mientras el panel está abierto.
- **Perfil separado** de la interfaz y de tu Edge, con pestañas, barra de direcciones, atrás y adelante.
- **Limitación conocida:** al ser una ventana hermana, la interfaz no se puede dibujar encima. Los menús que se solapen ocultan el navegador temporalmente, sustituyéndolo por una captura.
- **Tauri exige la feature `unstable`** para varias WebViews en una ventana. Se fija la versión. Si esa API falla, la alternativa es integrar WebView2 directamente (`webview2-com`) desde el binario de Tauri.
- **Consumo:** se muestra por pestaña y se suspenden las inactivas (Q21).

**Control por agentes (MCP):** `browser_navigate`, `browser_read`, `browser_click`, `browser_type`, `browser_screenshot`, por el protocolo DevTools.

- **Sin puerto abierto en producción:** se usa la API `CallDevToolsProtocolMethod` de WebView2 si está disponible en Tauri. Se comprueba en H9.
- **Permisos:** `localhost` y el servidor de desarrollo del proyecto, sin preguntar. Otros dominios, tarjeta por dominio con el modelo de concesiones. Los agentes **nunca** introducen credenciales.
- **Con la ventana cerrada,** estas herramientas devuelven un error tipado.
- **El contenido de una página es dato,** no instrucciones. Se marca así al entregarlo al modelo.

### Cómo quedó en H9 (2026-11-03)

- **Un panel es una pestaña.** Varias pestañas son varios paneles «Navegador», que se apilan en una hoja como cualquier otro panel. Cada una es una WebView2 hija de la ventana (`add_child`, feature `unstable` con Tauri fijado a 2.12.5), con el perfil en `data_dir\navegador`.
- **Con un menú o un diálogo encima, la pestaña se oculta** y en su hueco queda el fondo del panel, no una captura.
- **El consumo se muestra del navegador entero, no por pestaña:** sus pestañas comparten procesos. Es la memoria privada de los procesos de su entorno WebView2. Las pestañas ocultas se ocultan y se suspenden (`TrySuspend`).
- **`CallDevToolsProtocolMethod` sí está disponible** desde Tauri (`with_webview`). Pulsar es un clic de ratón de verdad (`Input.dispatchMouseEvent`) y escribir, `Input.insertText`.
- **La página no habla con AgentForge:** la capacidad de la interfaz se limita a su WebView (`"webviews": ["main"]`). Una página del panel ve `__TAURI_INTERNALS__`, pero su llamada nunca se responde.
- **Quién recibe las herramientas:** las conversaciones de un espacio con un panel de navegador abierto. Con la ventana cerrada o sin panel, el núcleo responde con un error que lo dice.
- **Permisos por dominio:** `localhost`, `127.0.0.1`, `::1` y `*.localhost` no preguntan. Otro dominio es la herramienta `navegador:<dominio>`: sigue el modo y las concesiones, y «Recordar» guarda ese dominio. Leer, navegar y capturar cuentan como lectura; pulsar y escribir, como escritura. El dominio que cuenta es el de la página en ese momento.
- **Credenciales:** `browser_type` se niega en campos de contraseña y en los que el navegador marca para tarjetas o códigos de un solo uso. «El servidor de desarrollo del proyecto» no tiene trato aparte: si no es local, pregunta como cualquier dominio.

### Lienzo

- **Espacios** en la barra lateral, con conversaciones.
- **Cada espacio tiene un diseño de paneles** en árbol de divisiones, persistente: chat, terminal, navegador, agente, diff y visor de archivos.
- **Inbox** fijo en la barra lateral: lo que te necesita primero.

### Inbox

- **Estados:** `blocked`, `working`, `done` (hasta que lo veas), `idle` y `unknown`, propagados hacia arriba.
- **Contenido:** aprobaciones, preguntas, workers terminados y errores, con acción directa.
- **Teclado:** `Ctrl+J` salta a lo siguiente.
- **Avisos:** de escritorio y sonoros opcionales, solo con la ventana sin foco. Los da el núcleo, que sigue vivo con la ventana cerrada. Pulsarlo abre `agentforge://conversacion/<id>`: si hay ventana, va a esa conversación; si no, abre una. Al primer aviso, el núcleo registra el protocolo en `HKCU` (H7, 2026-11-02).

### TUI nativa (Q15)

**Un botón «Abrir en terminal»** abre un panel con la TUI de esa conversación.

- **Es una terminal normal,** bajo tu autoridad: sin presupuestos, sin token MCP y sin escribir permisos.
- **Comando:** `claude --resume <id>`, `codex resume <id>`, `opencode --standalone --session <id>` y `agy --conversation <id>`, confirmados en H6 (2026-11-02). OpenCode necesita `--standalone`: sin él se queda con el servicio de fondo del usuario. Si no puede reanudar, abre sin reanudar y lo avisa.
- **Mientras esté abierta, su conversación no acepta mensajes:** dos procesos sobre la misma sesión se pisarían.
- **Condición única:** esa conversación no tiene un turno en curso. Si lo tiene, se ofrece detenerlo.
- **Al salir,** la conversación sigue en el transcript si la CLI conserva el id. Si no, se avisa y lo hecho queda en la terminal.
- **Se prueba con las cuatro CLIs y con Claude en WSL,** porque en V1 solo existía para Claude y lo bloqueaban condiciones de todo el proyecto.

## 7. Criterios de UX (R2 y R5)

Se comprueban con tests siempre que sea posible.

### Comodidad

| Criterio | Objetivo |
|---|---|
| Abrir carpeta → escribir | ≤ 2 acciones, sin diálogos |
| Decisiones obligatorias antes de enviar | 0: agente y modo tienen predeterminados |
| Elegir otro agente | ≤ 2 clics o un atajo |
| Trabajar en otra ruta | Escribirla en el mensaje |
| Entender una tarjeta | Una frase, con la acción y su motivo |
| Aprobaciones repetidas en un flujo típico | Una vez «esta conversación», ninguna más para esa acción |
| Todo accesible por teclado | Con foco visible y paleta de comandos |
| Estados de cada vista | Carga, vacío, éxito, fallo, cancelación, reintento, restaurado |
| Texto | Selección y copia entre mensajes, como en la web |

### Rendimiento (equipo de referencia: el i7-1165G7 con 12 GB de V1)

| Medida | Objetivo |
|---|---|
| RAM, escenario Q21 | **≤ 1000 MB** |
| RAM sin navegador | < 500 MB |
| Núcleo en reposo | < 60 MB |
| CPU en reposo | < 1 % de un núcleo |
| Streaming de 300 mensajes | ≥ 55 fps |
| Latencia al escribir | < 50 ms |
| Abrir la ventana con el núcleo activo | < 1,5 s |

### Aspecto

- **Referencias:** Claude de escritorio y Antigravity.
- **Tema oscuro primero.** Tokens semánticos y sistema de temas por datos, con contraste WCAG AA.
- **Aprobación del dueño con capturas** en H0 y en H10. Si no te convence en H0, no se sigue.
- **Movimiento:** 120/180/260 ms, con «Reducir movimiento».

## 8. Hitos

Cada hito deja **algo que puedes usar y aprobar**. El orden ataca primero el mayor riesgo. No incluyo fechas: V1 demostró que se ajustan mal al trabajo con agentes.

### H0. Prueba técnica (desechable, Go/No-Go)

**Objetivo:** demostrar Tauri antes de comprometerse.

**Contenido:** pantalla real con 300 mensajes en streaming simulado, compositor, terminal con `xterm.js`, panel de navegador y Mica. Mediciones de CLIs: Claude `manual` con tarjetas, y `--add-dir` con `--resume`.

**Aceptación:**
- RAM ≤ 1000 MB en el escenario Q21, y objetivo de < 500 MB sin navegador.
- CPU, fps y latencia del §7.
- Terminal y navegador funcionan en la misma ventana, también al redimensionar.
- Playwright abre la app, pulsa un botón y lee el resultado.
- **Tu aprobación visual.**

**Si falla:** se detiene y decides con las cifras: optimizar, GPUI o egui.

### H1. Fundaciones

**Contenido:** repositorio nuevo, CI, tracker HTML simple, `af-core` con los contratos, `af-process` y `fake-agent` revisados, núcleo con IPC y SQLite, ventana que conecta.

**Aceptación:**
- La CI pasa en GitHub Actions.
- Cerrar y reabrir la ventana conserva una sesión de `fake-agent`, sin huérfanos.
- Matar la ventana no afecta al núcleo, y matar el núcleo se detecta con un error claro.
- Los tipos de TypeScript se generan desde `af-core`.

### H2. Una conversación real

**Contenido:** driver de Claude revisado (también en WSL), transcript con partes y árbol, compositor, cancelar, reanudar tras reiniciar.

**Aceptación:**
- Conversación real de varios turnos con Claude, con herramientas visibles.
- Sobrevive a cerrar la ventana y al reiniciar el núcleo.
- Se cumplen los criterios de rendimiento con datos reales.

**Lo usas para:** chatear con Claude en una carpeta.

### H3. Permisos

**Contenido:** modelo de concesiones, tarjetas, lotes, modos, tabla en Ajustes, pausa duradera, cobertura visible.

**Aceptación:**
- En Preguntar, una edición muestra tarjeta; «esta conversación» evita repetirla, y «siempre» sobrevive a reiniciar.
- `deny` gana en todos los modos.
- `cargo test; rm x` no coincide con la regla `cargo test *`.
- Una tarjeta puede esperar 30 minutos y seguir funcionando. Si la CLI corta, se reanuda (medido).
- Se decide si Codex en Preguntar necesita otra política, midiendo `approvalPolicy`.

### H4. Varias raíces y rutas sin registro

**Contenido:** lista de raíces, detección de rutas, escritores por carpeta, snapshots por raíz, carpetas sin Git, aviso de configuración, inyección de `CLAUDE.md`.

**Aceptación:**
- Escribir «edita `D:\Apps\x.txt`» funciona sin tarjeta ni registro (R3).
- Una misma conversación edita en dos carpetas, y el resultado lo atribuye a cada raíz (R4).
- El texto de un archivo que menciona una ruta no la añade.
- Un repositorio con hooks hostiles no los ejecuta hasta aceptar, y sus instrucciones llegan igualmente.
- Carpeta sin Git: funciona, con el aviso.

**Es el hito que resuelve R3 y R4.**

### H5. Los cuatro proveedores

**Contenido:** drivers de Codex, OpenCode y Agy, manifiestos, selector con presets, límites de uso visibles, entorno sin credenciales ajenas.

**Aceptación:**
- Conversación real con cada una de las cuatro CLIs.
- Agy con su aviso permanente, sin medir de nuevo (Q11).
- Añadir un proveedor ACP de prueba solo con un manifiesto.
- La cobertura mostrada coincide con la medida. Sin login, un mensaje dice qué ejecutar.

### H6. Lienzo, terminal y TUI

**Contenido:** paneles con diseño persistente, terminal, TUI nativa, diff y visor de archivos.

**Aceptación:**
- **Abrir la TUI funciona con las cuatro CLIs y con Claude en WSL,** reanudando donde se pueda.
- La TUI abre aunque otras conversaciones del espacio trabajen.
- El diseño de paneles se restaura al reabrir.
- `lazygit` o cualquier comando funciona en un panel, a tamaños cambiantes.

### H7. Inbox y atención

**Contenido:** Inbox, propagación de estados, `Ctrl+J`, avisos, conteo en la barra lateral.

**Aceptación:**
- Todo lo que te necesita aparece en el Inbox y se resuelve desde allí.
- `done` persiste hasta verse.
- Con la ventana cerrada, un aviso de escritorio lleva a la petición.

### H8. Orquestar

**Contenido:** MCP del orquestador, varios workers, worktrees, hilos de worker, resultados con hechos, reanudación tras reinicio.

**Aceptación:**
- Cualquiera de los cuatro proveedores orquesta a otro (donde su MCP lo permita).
- Dos workers escriben a la vez en dos worktrees, y un tercero espera por la misma carpeta.
- Reiniciar a mitad no pierde el despertar.
- El resultado separa hechos de lo declarado.
- Un worker no puede delegar, ni hacer push sin orden del usuario.

### H9. Navegador

**Contenido:** pestañas, perfil separado, suspensión, herramientas MCP, permisos por dominio, medición de consumo.

**Aceptación:**
- Un agente abre `localhost`, pulsa, lee y captura la pantalla.
- Un dominio externo muestra su tarjeta.
- El contenido de una página no puede disparar concesiones.
- Sigue dentro de 1000 MB en el escenario Q21.

### H10. Sustituir a V1

**Contenido:** instalador, actualización, errores accionables, documentación de usuario, pruebas largas y seguridad. Al cerrarlo, se abre la sesión de [PROMPTPENDIENTE](PROMPTPENDIENTE.md).

**Aceptación:**
- **Usas V2 una semana como herramienta principal** y apruebas el cambio.
- Prueba de una hora con cuatro workers: sin huérfanos, y dentro de presupuestos.
- Ningún error sin explicar qué hacer.
- `docs/security.md` y la declaración de cobertura están vigentes.
- Capturas finales aprobadas.

### Orden y paralelismo

```text
H0 → H1 → H2 → H3 → H4 → H5 ─┬→ H6 → H7 ─┐
                             ├→ H8 ───────┼→ H10
                             └→ H9 ───────┘
```

Tras H5, H6, H8 y H9 pueden avanzar en paralelo si tocan archivos distintos.

## 9. Forma de trabajo (Q26)

- **Git:** una rama y un worktree por tarea, y commits solo a tu nombre. El push lo haces tú.
- **Fichas:** paso a paso, con archivos, aceptación y tests. **Sin límite de líneas por tarea.**
- **Verificación:** cada tarea ejecuta sus tests propios y compila; la suite completa corre en GitHub Actions al publicar.
- **Documentación:** un documento vivo por tema. Si una decisión cambia, se edita y se registra la fecha. Se acabó el «sustituido en parte».
- **Tracker:** `docs/tracker.html` con un bloque JSON y estados por tarea, sin dependencias.
- **Instrucciones para agentes:** un `AGENTS.md` y un `CLAUDE.md` cortos, de menos de 100 líneas, que remiten a los documentos.
- **Cierre de hito:** demostración, capturas y mediciones, con tu aprobación antes de pasar al siguiente.

## 10. Riesgos

| # | Riesgo | Prob. | Impacto | Mitigación | Salida |
|---|---|---|---|---|---|
| 1 | La RAM supera 1000 MB | Alta | Alto | H0 antes que nada; lista virtual; suspender pestañas; medir en CI | GPUI o egui, según decidas |
| 2 | `unstable` de Tauri falla o cambia | Media | Alto | Versión fijada; prueba en H0 | `webview2-com` directo |
| 3 | Claude en `manual` resulta muy insistente | Alta | Medio | Reglas y lotes; medir en uso real | Automático a un clic |
| 4 | Una CLI no admite raíces añadidas | Media | Alto | Medir en H0 y H4; declarar por proveedor | Reiniciar con reanudación, o avisar |
| 5 | Las CLIs cambian de protocolo | Alta | Medio | Capacidades por versión, fixtures, `live-contracts` de V1 | Volver a la versión medida; aviso visible |
| 6 | Ruta detectada por error | Media | Medio | Solo rutas existentes, en texto del usuario; línea visible con botón para quitarla | Desactivar la detección automática |
| 7 | Inyección desde una web o un repositorio | Media | Alto | Contenido marcado como dato; `deny`; ninguna concesión por texto ajeno. **No se elimina:** se declara | Solo lectura o rechazo |
| 8 | Núcleo sin ventana con procesos colgados | Media | Medio | Icono de bandeja, Job Objects, detener todo | Cerrar núcleo con la ventana |
| 9 | Elevado consumo de agentes en paralelo | Media | Medio | Límites configurables, consumo visible | Reducir concurrencia |
| 10 | Tamaño de la tarea para modelos menos capaces | Media | Medio | Fichas detalladas, contratos generados, tests de aceptación | Revisión por un modelo más capaz |
| 11 | Claude en WSL complica rutas y TUI | Alta | Medio | Probar en H2 y H6, porque es tu configuración | Instalar Claude en Windows |
| 12 | V2 no llega a superar a V1 en uso diario | Media | Alto | Hitos usables y aprobados; V1 sigue disponible | Mantener V1 hasta H10 |
| 13 | Control por CDP deja una puerta abierta | Baja | Alto | Sin puerto en producción; pruebas en H9 | Sin control por agentes en esa versión |
| 14 | Agy sin barreras | Conocida | Alto | Aviso permanente; aceptado en Q11 | Elegir otro proveedor |

## 11. Lo que este plan no determina

- **Si `CallDevToolsProtocolMethod` es accesible desde Tauri y si Playwright funciona con la WebView2 de Tauri:** se resuelve en H0 y H9.
- **Los comandos de reanudación de OpenCode y Agy:** se confirman en H6.
- **Los valores exactos de los criterios del §7:** son propuestas. H0 puede revisarlos con datos, sin tocar el tope de 1000 MB, que es tuyo.
