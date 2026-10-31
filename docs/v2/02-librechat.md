# Fase 2: LibreChat

Análisis del 2026-10-30, de solo lectura. Las rutas son relativas a `D:\Documentos\Proyectos\LibreChat`.

**Versión analizada:** `v0.8.9-rc1`, commit `94d3d12bd`, sin cambios locales. `http://localhost:3080/api/config` confirma ese mismo commit en la app corriendo.

**Licencia:** MIT (`LICENSE`, «Copyright (c) 2026 LibreChat»). Permite reutilizar código conservando el aviso.

**Etiquetas.** [OBSERVADO] lleva archivo y línea. [INFERIDO] es una interpretación mía.

**Comportamiento en vivo.** La app exige inicio de sesión. No creé una cuenta en tu instancia ni leí `.env`, y no hizo falta usar REA porque el código aclara los flujos. **Observé solo `/api/config` y la pantalla de acceso.** No vi el selector, las aprobaciones ni el chat en pantalla: lo que digo de ellos sale del código.

## 1. Resumen

1. **La diferencia de fondo con V1:** LibreChat llama a las **APIs de los modelos** con su propio SDK (`@librechat/agents`) y **es dueño de las herramientas**. V1 y Herdr ejecutan CLIs. Por eso LibreChat puede tener un modelo de aprobación uniforme: todas las llamadas pasan por su código.
2. **Su modelo de aprobación es la mejor referencia para R1:** reglas con comodines, `deny` que siempre gana, y cuatro decisiones (aprobar, rechazar, editar, responder). También recuerda por conversación y agrupa por lotes.
3. **Sus turnos pausados sobreviven a un reinicio:** el estado se guarda en un checkpoint y se reanuda después. Evitaría el problema de V1 con los plazos de MCP.
4. **Su conversación es un árbol** con ramas, y los mensajes están compuestos de partes tipadas. Es la base natural del transcript renderizado.
5. **Sus «entornos de código adjuntos» se parecen a R3 y R4,** pero son una solución para servidores: un trabajador remoto, sin concesiones por ruta.
6. **Gran parte de su complejidad no sirve aquí:** multiusuario, réplicas, Redis, Mongo y ACL de organización.

## 2. Arquitectura

| Capa | Dónde | Tamaño (sin tests) | Pila |
|---|---|---|---|
| Cliente web | `client/src` | 1 472 archivos, 8 MB | React 18, Vite, Tailwind 4, Ariakit, Radix, Jotai y Recoil |
| Componentes de chat | `packages/chat/src` | 241 archivos, 1 MB | Paquete propio que nunca importa la app (`AGENTS.md:6-7`) |
| Backend | `packages/api/src` | 995 archivos, 11 MB | TypeScript, LangGraph, MCP SDK |
| Tipos compartidos | `packages/data-provider/src` | 91 archivos | zod |
| Datos | `packages/data-schemas/src` | 288 archivos | Mongoose |
| Express heredado | `api` | 382 archivos | JavaScript (`AGENTS.md:3-4`) |

[OBSERVADO: `packages/api/package.json:66,115,117,159`, `client/package.json`]

**No es embebible tal cual en una app local en Rust:** es un servidor web con MongoDB, y Redis y Meilisearch como piezas opcionales o de despliegue [OBSERVADO: `docker-compose.yml`, `CONTEXT.md:19`; INFERIDO en cuanto a qué es opcional].

## 3. Soporte multiproveedor

### Hallazgos

- **Nueve endpoints base:** OpenAI, Assistants, Azure Assistants, Azure OpenAI, Agents, Google, Anthropic, Custom y Bedrock [OBSERVADO: `packages/data-provider/src/config.ts:4822-4832`].
- **Extensión por `custom`:** proveedores adicionales desde `librechat.yaml`, con `fetch: true` para pedir la lista de modelos y nombres conocidos como Ollama o DeepSeek [OBSERVADO: `api/server/services/Config/loadConfigModels.spec.js:28`, `config.ts:4844-4846`].
- **Añadir un proveedor compatible con OpenAI no requiere código** [INFERIDO de lo anterior y de `fetchModels`].
- **Listas de modelos con tres orígenes:** petición a la API, lista configurada y lista predeterminada del código. Si la petición falla, devuelve una lista vacía y registra el error [OBSERVADO: `api/server/services/Config/loadDefaultModels.js:37-47`, `packages/api/src/endpoints/models.ts:154`, `config.ts:4975`].
- **Credenciales:** el servidor guarda claves, y un endpoint puede exigir la clave del usuario, que se configura con un diálogo [OBSERVADO: `packages/data-schemas/src/schema/key.ts`, `client/src/components/Chat/Menus/Endpoints/components/EndpointItem.tsx:23-41`].
- **Capacidades declaradas:** `AgentCapabilities` activa o desactiva funciones por configuración (`execute_code`, `subagents`, `ask_user_question`, `tool_intents` y otras) [OBSERVADO: `config.ts:847-869`].

### Para V2

[INFERIDO] Lo trasladable es el **patrón**: proveedor declarado por datos, capacidades explícitas y lista de modelos con respaldo. **No** lo es la integración, porque V2 parte de CLIs. Si en la Fase 4 decides que «ChatGPT» sea la API directa, V2 tendría que guardar credenciales y ser dueño de las herramientas, lo que cambia todo el modelo de V1.

## 4. Selector de modelos

[OBSERVADO en `client/src/components/Chat/Menus/Endpoints/`]

| Función | Cómo | Dónde |
|---|---|---|
| Un solo botón con icono y nombre | Menú con búsqueda | `ModelSelector.tsx:68-104` |
| Búsqueda global | Filtra specs y endpoints con debounce | `ModelSelector.tsx:106-107`, `ModelSelectorContext.tsx` |
| Atajo de teclado | `openModelSelector`, expuesto con `aria-keyshortcuts` | `ModelSelector.tsx:23-24,75` |
| Submenú por proveedor, montado solo al abrirlo | Evita renderizar listas costosas | `components/EndpointItem.tsx:85-90` |
| Lista virtualizada al pasar un umbral | `VirtualizedModelList`, `VIRTUALIZE_THRESHOLD` | `components/EndpointItem.tsx:9,13` |
| Favoritos | `useFavorites` | `components/EndpointItem.tsx:14` |
| Especificaciones curadas por encima de los modelos | Preset con nombre, descripción, icono y grupo | `ModelSelector.tsx:110`, `ModelSpecItem.tsx`, `CustomGroup.tsx` |
| Agentes en el mismo selector | Los agentes aparecen como un endpoint | `ModelSelectorContext.tsx:121-134` |
| Anuncios para lector de pantalla | `announcePolite` | `ModelSelectorContext.tsx:69` |

**Lección** [INFERIDO]: V1 ya tiene buena parte de esto (selector en dos columnas, favoritos). Lo que aporta es un concepto nuevo: los **presets con nombre** («Revisor rápido» en lugar de proveedor + modelo + esfuerzo + modo), que reducirían la carga del compositor de V1 descrita en R2.

## 5. Agentes y orquestación

- **Un agente son datos:** nombre, instrucciones, `provider`, `model`, herramientas, skills y versiones [OBSERVADO: `packages/data-schemas/src/schema/agent.ts:11-69,146`].
- **Cada agente elige proveedor,** así que un grafo o un padre pueden mezclar proveedores [OBSERVADO: `agent.ts:24-31`; INFERIDO en cuanto a la mezcla, que no probé].
- **Grafo por aristas:** `edges` sustituye a la `agent_ids` obsoleta; la autoría de cadenas está retirada [OBSERVADO: `agent.ts:130-137`, `config.ts:864`].
- **Subagentes con hilo propio:** son conversaciones hijas duraderas, solo de lectura para el humano, enlazadas al padre con `depth` [OBSERVADO: `CONTEXT.md:18`, `packages/data-schemas/src/schema/convo.ts:81-91`].
- **Despertar tras terminar:** registrado antes de lanzar al hijo para que un fallo no lo pierda; la entrega espera a que su transcript esté guardado y a que el padre termine su generación, y lleva metadatos, no la salida [OBSERVADO: `CONTEXT.md:20`]. Es equivalente a la reentrada por turnos de V1.
- **Actividad en vivo solo informativa:** el progreso del hijo es una proyección, nunca controla la ejecución, y no incluye razonamiento oculto [OBSERVADO: `CONTEXT.md:24`].
- **Mensajes durante un turno:** `steer` si llega antes del límite, o turno en cola con su propio ciclo de vida si no [OBSERVADO: `CONTEXT.md:22-23`, `packages/data-provider/src/types/runs.ts:16`].
- **Evidencia frente a afirmación:** en eventos, una «acción esperada» se comprueba contra los pasos observados por el host, y es «evidence policy», no autorización ni éxito declarado por el modelo [OBSERVADO: `CONTEXT.md:26`]. Es el mismo principio que V1.

**Diferencia con V1** [INFERIDO]: aquí orquestador y subagentes viven en un solo runtime. En V2 cada uno es un proceso de una CLI distinta, de modo que el protocolo del SDK no se puede copiar. Sí se pueden copiar los **conceptos**: hilo hijo de solo lectura, despertar duradero, proyección de actividad.

## 6. MCP

- **Cuatro transportes:** `stdio`, `websocket`, `sse` y `streamable-http` [OBSERVADO: `packages/data-provider/src/mcp.ts:427,474,492,527`].
- **Por usuario o compartido:** conexión de app por defecto al arrancar (`startup`), o conexión por usuario con su propia clave u OAuth [OBSERVADO: `mcp.ts:244-249,295,331,356`, `packages/api/src/mcp/UserConnectionManager.ts`].
- **Herramientas diferidas:** se ocultan del contexto y se descubren con `tool_search`, para ahorrar tokens [OBSERVADO: `tool-intent-spec.md:59`].
- **Autoridad de un servidor por huella:** el digest incluye servidor, usuario y configuración efectiva, y excluye marcas de tiempo y tokens renovables [OBSERVADO: `packages/api/src/mcp/approval.ts:51-103`]. Sirve para invalidar concesiones si un servidor cambia. **Es una idea útil para V2.**
- **Etiquetas de intención:** el modelo declara por qué hace cada llamada, y esa frase es la etiqueta de la tarjeta, editada al terminar. Está especificado como propuesta y la capacidad existe en el código [OBSERVADO: `tool-intent-spec.md:17-40`, `config.ts:868`].

**Para V2** [INFERIDO]: las CLIs ya gestionan sus propios MCP, y V1 los hereda. Lo que puede aportar V2 es un **único registro de servidores MCP inyectado a cualquier proveedor**, para lo que `mcp.ts` es un buen esquema de partida.

## 7. Modelo de permisos

Es lo más valioso para R1. Las aprobaciones de herramientas están **desactivadas por defecto** y se activan por configuración (`librechat.example.yaml:1097`, `config.ts:1223`). Hay **dos capas** [OBSERVADO]:

### 7.1 Política por herramienta (HITL)

| Elemento | Detalle | Dónde |
|---|---|---|
| Listas | `allow`, `deny` y `ask` con comodines; `mcp:server:*` limita a un servidor | `config.ts:1219-1222,1258-1260` |
| Orden | `deny → ask → allow → bypass → dontAsk → preguntar` | `config.ts:1216`, `packages/data-provider/src/approval.ts:9-19` |
| `deny` siempre gana | Incluso con `bypass` | `config.ts:1222` |
| Modos | `default`, `dontAsk`, `bypass` | `config.ts:1209` |
| Recordar | Por conversación; límite de 64 herramientas, y `deny` y `ask` mandan | `config.ts:1263-1277`, `packages/api/src/agents/hitl/allow.ts:12` |
| Modos por herramienta de agente | Siempre preguntar, siempre aprobar, preguntar una vez por chat, preguntar una vez y luego siempre | `librechat.example.yaml:1099-1102` |
| Fallo seguro | Si la consulta de una concesión tarda, se pide revisión manual, nunca se aprueba | `config.ts:1256` |
| Hooks | Solo pueden endurecer | `config.ts:1232` |

**Cuatro decisiones**, limitadas a las que el servidor permita en cada caso: `approve`, `reject`, `edit` (cambia argumentos) y `respond` (contesta en lugar de ejecutar) [OBSERVADO: `client/src/components/Chat/Messages/Content/ToolApproval.tsx:42-54,112`, `packages/data-provider/src/types/agents.ts:479`].

**Indica por qué no se puede recordar:** conexión, desactivado, almacenamiento o segundo plano [OBSERVADO: `ToolApproval.tsx:115-120`].

**Presentación:**

- Un **lote de llamadas** se resuelve con un solo botón [OBSERVADO: `ToolApproval.tsx:88-96`].
- La tarjeta está en el hilo y puede presentarse en un **panel del compositor**, con previsualización del comando, el archivo nuevo o las sustituciones [OBSERVADO: `client/src/components/Chat/approval/Review.tsx:31-36`].

**Pausa duradera:** el turno pausado se guarda en un checkpoint y se reanuda sobre un `Run` nuevo, incluso tras un reinicio. La ventana es de 24 horas por defecto [OBSERVADO: `config.ts:1322-1352`].

### 7.2 Modo de aprobación del entorno de código

Es un selector en el compositor con tres modos [OBSERVADO: `packages/data-provider/src/code/approval.ts:7-16`, `client/src/components/Chat/Input/CodeApprovalMenu.tsx:21-40`]:

| Modo | Escribir archivos | Ejecutar comandos |
|---|---|---|
| `ask` | preguntar | preguntar |
| `acceptEdits` | permitir | preguntar |
| `fullAccess` | permitir | permitir |

- **Un `deny` existente no se puede anular** con el modo del turno (`approval.ts:74-87`).
- **Sin configuración nunca hay ejecución sin supervisión:** el predeterminado es `ask` (`approval.ts:26,35`).
- **La política se vuelve a validar al admitir el turno** (`approval.ts:62`).
- **Solo se ofrecen los modos permitidos,** y la última elección queda como predeterminada de ese navegador (`CodeApprovalMenu.tsx:71-82`).

### 7.3 Lo que no tiene

**No encontré concesiones por ruta.** Las categorías son `fileWrite` y `commandExecution`, y lo recordado es un nombre exacto de herramienta (`config.ts:1264-1265,1587-1591`, `packages/data-schemas/src/schema/convo.ts:47-49`). R1 pide «por ruta o por sesión»; lo segundo tiene referencia y lo primero habrá que diseñarlo.

### 7.4 Por qué no se traslada tal cual

[INFERIDO] LibreChat decide antes de ejecutar **porque la herramienta es suya**. Con CLIs, V2 solo ve lo que cada CLI le envía: Claude en `auto` no envió nada en las mediciones de V1, y Agy nunca pregunta ([00-lecciones-v1 §3](00-lecciones-v1.md)). El modelo se puede adoptar, pero **su cobertura dependerá de cada proveedor**. Es la pregunta central de la Fase 4.

También hay una tercera capa ajena a R1: ACL de recursos y roles de organización (`packages/data-provider/src/permissions.ts:143`). V2 no la necesita.

## 8. Espacios de trabajo

**Entorno de código adjunto:** un espacio con estado, propiedad de un trabajador saliente `librechat-code` en la máquina que el usuario elija. LibreChat lo selecciona y aplica la política; el sandbox local del trabajador es el techo final [OBSERVADO: `CONTEXT.md:5`].

- **Varios por conversación:** `codeWorkspaces` es una lista de `environmentId`, `workspaceId`, `checkout` y `agentIds` opcional [OBSERVADO: `packages/data-provider/src/schemas.ts:1208-1225`].
- **La decisión se fija en el primer envío:** es inmutable y solo el dueño puede moverla explícitamente, nunca durante una ejecución [OBSERVADO: `CONTEXT.md:6`, `librechat.example.yaml:925-927`].
- **Worktrees:** peticiones a `.worktrees/<nombre>` van a un carril propio, si el trabajador lo anuncia [OBSERVADO: `config.ts:1559-1568`].
- **La interfaz de entorno es neutral:** SRT nativo, WSL2 o Docker exponen las mismas operaciones, sin filtrar rutas al agente [OBSERVADO: `CONTEXT.md:5`].

**Efecto en R3 y R4** [INFERIDO]: la lista por conversación es un buen modelo de datos para R4. Pero va en contra de R3, porque cada entorno se empareja con antelación, y fijarla en el primer envío choca con «si le indico una ruta, debe poder trabajar». **Adoptaría la lista y no la inmutabilidad.**

## 9. Modelo de conversación

- **Árbol de mensajes:** cada mensaje tiene `parentMessageId`, y `buildTree` lo reconstruye [OBSERVADO: `packages/data-schemas/src/schema/message.ts:42`, `packages/data-provider/src/messages.ts:50`]. La interfaz permite cambiar de rama (`siblingIdx`, `client/src/components/Chat/Messages/ui/MessageRender.tsx`).
- **Cada mensaje guarda su modelo y endpoint** (`message.ts:26-32`), lo que permite cambiar de modelo a mitad de conversación [INFERIDO].
- **Contenido por partes tipadas:** `text`, `think`, `tool_call`, `image_url`, `agent_update`, `summary`, `activity_label`, `steer`, `error` y otras [OBSERVADO: `packages/data-provider/src/types/runs.ts:4-18`].
- **Aprobación dentro de la parte `tool_call`:** se guarda con su decisión y su motivo, lo que deja un registro en el propio transcript [OBSERVADO: `packages/data-provider/src/types/agents.ts:161-171`].
- **Títulos, etiquetas, compartir, búsqueda y chats temporales** con expiración [OBSERVADO: `schemas.ts:1226-1229`, `convo.ts:41,400`, `packages/data-schemas/src/schema/share.ts`].
- **Preguntas al usuario:** `ask_user_question` con lotes, y las respuestas se conservan al compactar [OBSERVADO: `types/agents.ts:560-563`, `config.ts:1305-1312`].
- **Resumen de contexto:** `summary`, `summaryTokenCount` y estrategias de carga (checkpoint, historial o desde cero) [OBSERVADO: `message.ts:48,59`, `CONTEXT.md:11`].

**Para V2** [INFERIDO]: las partes tipadas son el contrato natural entre los drivers y el transcript. Las ramas son más delicadas: las CLIs reanudan por id de sesión y no siempre permiten bifurcar. Claude tiene `--fork-session`; en las demás no lo he comprobado, así que queda como pregunta.

## 10. Interfaz

Lo he visto solo en código, salvo la pantalla de acceso, que tiene tema oscuro limpio y selector de tema.

- **Sistema de temas por datos:** colores semánticos validados y sin CSS arbitrario [OBSERVADO: `CONTEXT.md:32`].
- **Criterios de calidad escritos:** cubrir carga, vacío, éxito, fallo, cancelación, reintento y sesión restaurada, con textos localizados y accesibilidad [OBSERVADO: `AGENTS.md:50-53`]. **Es una buena base para los criterios medibles de R2.**
- **Contraste medido en los componentes:** un comentario justifica colores por WCAG 1.4.11 [OBSERVADO: `ToolApproval.tsx:56-64`].
- **Presupuesto de rendimiento en CI:** `npm run lighthouse` añade 250 ms por consulta y comprueba el LCP [OBSERVADO: `AGENTS.md:59-62`].
- **Componentes de chat separados de la app** en `packages/chat` [OBSERVADO: `AGENTS.md:6-7`]. Con MIT, y si V2 eligiera una WebView, **parte de esta UI podría reutilizarse** [INFERIDO; no comprobé cuánto depende de su transporte].

## 11. Qué adoptar y qué no

| Función | Decisión propuesta | Motivo |
|---|---|---|
| Orden `deny → ask → allow` con comodines | **Adoptar** | Modelo simple y predecible para R1 |
| Decisiones aprobar, rechazar, editar y responder | **Adaptar** | Editar depende de cada CLI |
| Recordar por conversación, con motivo si no se puede | **Adoptar** | Cubre «por sesión» de R1 y es honesto |
| Modos Preguntar, Aceptar ediciones y Acceso total | **Adoptar** | Más claros que Plan, Build y FullAuto |
| Aprobación por lotes con previsualización tipada | **Adoptar** | Menos interrupciones |
| Registro de la aprobación en el transcript | **Adoptar** | Auditoría sin mecanismo aparte |
| Pausa duradera del turno | **Adaptar** | Solo se puede con CLIs que reanuden; hay que medirlo |
| Huella de autoridad de MCP | **Adoptar** | Invalida concesiones si cambia el servidor |
| Partes tipadas del mensaje | **Adoptar** | Contrato del transcript |
| Árbol de mensajes y ramas | **Decidir en Fase 4** | Depende de que las CLIs bifurquen |
| Presets con nombre en el selector | **Adoptar** | Menos carga en el compositor |
| Selector con búsqueda, favoritos y lista virtual | **Adoptar** | Probado, y parte ya existe en V1 |
| Proveedor declarado por datos | **Adaptar** | Con CLIs también hace falta un driver |
| Hilos hijos de solo lectura y despertar duradero | **Adoptar** | V1 ya lo hace, y aquí está mejor nombrado |
| Lista de espacios por conversación | **Adaptar** | Base de R4, sin emparejar por adelantado |
| Decisión inmutable en el primer envío | **Descartar** | Contradice R3 |
| Etiquetas de intención por llamada | **Decidir en Fase 4** | Mejor transcript, pero exige prompts y más tokens |
| Temas por datos y criterios de calidad | **Adoptar** | Ayudan a R2 y R5 |
| Reutilizar `packages/chat` | **Decidir en Fase 5** | Solo si se elige WebView |
| Llamar a APIs con SDK propio | **Decidir en Fase 4** | Control total, pero abandona las CLIs |
| Multiusuario, ACL, réplicas, Redis, Mongo | **Descartar** | V2 es local y de un usuario |
| Protocolos para réplicas de versiones mezcladas | **Descartar** | Resuelven actualizaciones progresivas, que V2 no tiene |

## 12. Lo que no pude determinar

1. **Comportamiento visual real** de selector, aprobaciones y subagentes: requiere iniciar sesión. Con una cuenta tuya o de prueba, autorizada por ti, se puede observar.
2. **`@librechat/agents`:** no está en `node_modules` de la raíz y no leí su código. Lo que digo de la evaluación de políticas viene de comentarios de LibreChat.
3. **Si un mismo agente ve varios espacios a la vez,** o si `agentIds` los reparte entre agentes. `codeWorkspaces` admite ambas lecturas.
4. **Licencia y disponibilidad de `@librechat/code`,** el trabajador local.
5. **Si tiene navegador embebido:** no lo busqué como función; `artifacts` existe, pero no lo analicé.
6. **Cuánto de `packages/chat` se puede usar sin su backend.**
7. **Calidad del streaming y rendimiento reales:** no medí nada.
8. **Comportamiento con varios proveedores en un mismo grafo:** el esquema lo permite, pero no lo probé.
