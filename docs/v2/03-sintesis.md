# Síntesis y decisiones de V2

Reúne [00-lecciones-v1](00-lecciones-v1.md), [01-herdr](01-herdr.md) y [02-librechat](02-librechat.md), con las decisiones del dueño de la Fase 4 (2026-10-30). Los hallazgos y su evidencia están en esos documentos. Lo que depende de una medición indica en qué hito se resuelve; los hitos están en [04-plan](04-plan.md).

## 1. La idea de V2

| Fuente | Qué aporta | Qué le falta para V2 |
|---|---|---|
| **V1** | Control: protocolos estructurados, hechos verificados, contención de procesos | Organización, permisos en el momento, varias carpetas, comodidad |
| **Herdr** | Organización: espacios sin registro, atención, continuidad | Transcript, permisos, resultados verificados |
| **LibreChat** | Conversación y permisos: partes tipadas, reglas, decisiones por lotes | Trabajar con CLIs locales: es un servidor, dueño de sus herramientas |

**El principio que ordena todo:** separar tres preguntas que V1 unió.

1. **¿Dónde está el trabajo?** Organización: espacios y raíces. Sin autorización.
2. **¿Qué puede hacer el agente ahora?** Concesiones en el momento.
3. **¿Ejecuto la configuración de este repositorio?** Un aviso, solo si hay código que ejecutar.

## 2. Decisiones del dueño

| # | Tema | Decisión |
|---|---|---|
| Q1 | Integración | CLIs instaladas. «ChatGPT» es Codex CLI. Un proveedor de API usa `af-agent`, el agente propio de AgentForge: habla ACP con el núcleo y llama a la API con la clave que el usuario guarda cifrada en Ajustes. El primero es Openference (decisión del dueño, 2026-11-20, `H10-24`) |
| Q2 | «Desde cero» | Repositorio nuevo. Drivers, contención, neutralización de Git, `fake-agent` y evidencia de proveedores se traen revisados. Contratos, interfaz y modelo de datos se escriben de nuevo |
| Q3 | Navegador | Real, con WebView2, en un panel y controlable por los agentes. Windows primero |
| Q4 | Incomodidades de V1, por prioridad | 1) demasiadas decisiones antes de enviar; 2) tarjetas que interrumpen sin explicar; 3) abrir y cambiar de carpeta; 4) aspecto «de herramienta»; 5) texto y scroll distintos a una app web. Objetivo visual: Claude de escritorio y Antigravity |
| Q5 | No-objetivos | Ver §3 |
| Q7 | Modos | Dos controles: permisos y forma de trabajo (Directo, Orquestar o Anthill; Anthill desde 2026-11-16, ver `docs/plan/anthill/README.md`). Desde 2026-12-01 (`PP-00`), el control de permisos muestra los preajustes y el vocabulario nativo de la app de escritorio de cada proveedor; por debajo, el motor conserva cinco categorías comunes (Solo lectura, Preguntar, Aceptar ediciones, Automático, Acceso total) para las reglas transversales (Q22, Q24). Cualquier preajuste de acceso total exige confirmación por conversación y nunca se guarda como predeterminado; un modo nuevo aún sin clasificar pide esa misma confirmación al elegirlo, pero el núcleo evalúa sus tarjetas propias como Preguntar |
| Q8 | Transcript y TUI | Protocolo por defecto, con la TUI nativa de la sesión en un panel de terminal. **Debe funcionar de verdad**, a diferencia de V1 |
| Q9 | Núcleo | Proceso aparte comunicado por IPC, instalado junto con la app. Al cerrar la ventana se ofrece seguir en segundo plano o detener todo |
| Q10 | Primer alcance | Lienzo con paneles, varias raíces, transcript, permisos, Inbox, selector de modelos, terminal, navegador, los cuatro proveedores, orquestador con workers. Se muestran los límites de uso. Lo demás, en [PROMPTPENDIENTE](PROMPTPENDIENTE.md) |
| Q11 | Agy | Se queda como en V1: siempre `--dangerously-skip-permissions`. **No se vuelve a medir nada** |
| Q12 | Carpetas sin Git | Se permiten, con el aviso «sin diff verificado» y un botón para `git init`, sin imponerlo |
| Q13 | Historial de V1 | No se importa. V1 sigue instalable para consultarlo |
| Q14 | Framework de UI | **Tauri 2 + WebView2**, condicionado a la prueba del primer hito |
| Q15 | TUI nativa | Terminal normal bajo la autoridad del usuario, con el comando de reanudación de cada CLI. Sin presupuestos ni archivos de permisos. Única condición: esa sesión no tiene un turno en curso; si lo tiene, se ofrece detenerlo |
| Q16 | Modos de Claude | Desde 2026-12-01 (`PP-00`), se muestran con los preajustes nativos de Claude Desktop, clasificados debajo en las categorías de Q7: `Plan` (`plan`, Solo lectura), `Manual` (`manual` en `--permission-mode` / `default` en protocolo; Preguntar, predeterminado), `Accept edits` (`acceptEdits`, Aceptar ediciones), `Auto` (`auto` con aviso, Automático) y `Bypass permissions` (`bypassPermissions`, Acceso total) |
| Q17 | Rutas | **Una ruta que indica el usuario no pide autorización.** Funciona como en esta sesión de Claude Code |
| Q18 | Workers | Varios a la vez, con un solo escritor por carpeta. Salvo en Anthill: los miembros de un mismo hormiguero no se esperan entre sí; el coordinador reparte por archivos y da worktree propio a quien escribe a la vez (desde 2026-11-20, `AH-22`) |
| Q19 | Ramas | La conversación se guarda en árbol. La interfaz de ramas queda pendiente |
| Q20 | Etiquetas de intención | Quedan pendientes |
| Q21 | Tope de RAM | **1000 MB:** ventana, WebView2, núcleo y un panel de navegador con una página normal, con 300 mensajes y terminal abiertos. Las CLIs no cuentan y se muestran aparte. Objetivo secundario: menos de 500 MB sin navegador. La app muestra el consumo y suspende pestañas inactivas |
| Q22 | Quién pidió la ruta | Si la ruta aparece en el mensaje del usuario, adjunta o en un diálogo, el motor la añade antes del turno, con lectura y escritura. Si la propone el agente o viene de un archivo o una web, sigue el modo de permisos |
| Q23 | Configuración del repositorio | Sin configuración ejecutable: se carga todo sin preguntar. Con hooks o MCP propios: aviso discreto que no bloquea. Carpetas añadidas después: solo acceso a archivos |
| Q24 | Restricciones de workers | Se mantienen: no delegar a su vez, salvo en Anthill, donde un worker puede añadir ayudantes de un solo nivel (desde 2026-11-18, `AH-17`), y no hacer push salvo que el mensaje del usuario lo pida. Se quitan: no trabajar en `main` y no crear worktrees |
| Q25 | Repositorio | Nuevo en `D:\Documentos\Proyectos\AgentForgeV2`. V1 se congela (solo correcciones graves) y P27.8 se cierra antes de empezar V2. Este análisis se fusiona en `main` de V1 al aprobar el plan |
| Q26 | Construcción | Mismo flujo git, fichas paso a paso, hitos cortos que se puedan usar y aprobar, tests propios por tarea y suite completa en GitHub Actions, un documento vivo por tema, **tracker HTML simple**, tests de interfaz con Playwright, React con TypeScript, Tailwind y `xterm.js`. **Sin límite de líneas por tarea** |
| Q27 | Definición y paridad | AgentForge es una sola app de escritorio ligera (Q21) para usar todas las suscripciones del usuario sin abrir cada herramienta por separado. La referencia de cada proveedor es **su app de escritorio**, y el objetivo es **paridad de capacidades y vocabulario dentro de una interfaz única**: el catálogo de comandos, modos y opciones se descubre de la CLI cuando el protocolo lo expone (respetando Q11 y Q23), lo desconocido se envía tal cual sin bloquear —o avisa sin bloquear si el protocolo del proveedor lo trataría solo como texto— y lo que solo existe en modo interactivo se abre en la TUI de la misma sesión (Q8, Q15) (decisión del dueño, 2026-12-01, `PP-00`; ver `docs/research/paridad-proveedores.md`) |

## 3. No-objetivos

- Multiusuario, cuentas, equipos o sincronización en la nube.
- Control remoto o acceso desde el móvil.
- Modo servidor o despliegue web.
- Máquinas SSH remotas en el primer alcance.
- macOS y Linux como objetivos de calidad: el código no se ata a Windows sin motivo, pero solo se verifica en Windows.
- Sandbox de sistema operativo propio en el primer alcance: se declara qué confina cada CLI.
- Mods o plugins de terceros en el primer alcance.
- Ser un editor de código o sustituir a un IDE. Un visor de archivos y de diffs sí entra.
- Telemetría.

## 4. Matriz de funciones

### Espacios y carpetas

| Función | De dónde viene | Decisión | Por qué |
|---|---|---|---|
| Abrir una carpeta sin registro ni Git | Herdr | **Adoptar** | Resuelve R3 |
| Identidad del espacio separada de la autorización | Herdr | **Adoptar** | V1 las unió y de ahí viene R3 |
| Lista de raíces por conversación | LibreChat (`codeWorkspaces`) | **Adaptar** | Base de R4; se añaden sobre la marcha |
| Añadir una raíz al indicar una ruta | Sin referencia | **Diseño nuevo** | Q17 y Q22 |
| Decisión de espacio inmutable en el primer envío | LibreChat | **Descartar** | Contradice R3 y R4 |
| Emparejar entornos por adelantado | LibreChat | **Descartar** | Es el registro previo que R3 elimina |
| Proyecto como agrupación de carpetas | V1 | **Descartar** | Da una falsa idea de multi-raíz |
| Confianza como una sola decisión | V1 | **Adaptar** | Queda solo el aviso de Q23 |
| Worktrees como espacios agrupados | Herdr | **Adoptar** | Más simple que los mecanismos de V1 |
| Lote y permiso de sesión para worktrees | V1 | **Descartar** | Los absorbe el modelo único de concesiones |
| No borrar ramas ni copias sucias sin confirmar | Herdr | **Adoptar** | Evita pérdidas |
| Un escritor | V1 | **Adaptar** | Por carpeta, no por sesión (Q18) |
| Snapshots de Git con neutralización | V1 | **Adaptar** | Solo donde hay Git (Q12) |

### Permisos

| Función | De dónde viene | Decisión | Por qué |
|---|---|---|---|
| Un solo modelo de concesiones | V1, como lección | **Diseño nuevo** | Sustituye a sus 7 mecanismos |
| Orden `deny → ask → allow` con comodines | LibreChat | **Adoptar** | Predecible; `deny` siempre gana |
| Permitir una vez, por sesión o siempre | LibreChat y V1 | **Adaptar** | Pedido por R1 |
| Concesión por ruta | Sin referencia | **Diseño nuevo** | R1 la pide |
| Modos de permisos separados de la forma de trabajo | LibreChat | **Adoptar** | Q7: preajustes nativos en superficie y categoría común debajo (2026-12-01) |
| Solo lectura | V1 (Plan) | **Adaptar** | Se dice cuándo solo lo sostiene un prompt |
| Aprobar, rechazar, editar, responder | LibreChat | **Adaptar** | Editar y responder dependen de la CLI |
| Lote con previsualización tipada | LibreChat | **Adoptar** | Menos interrupciones |
| Motivo cuando no se puede recordar | LibreChat | **Adoptar** | Honestidad en la interfaz |
| Registro de la decisión en el transcript | LibreChat | **Adoptar** | Auditoría sin sistema aparte |
| Pausa duradera del turno | LibreChat | **Adaptar** | Depende de que la CLI reanude; H3 lo mide |
| Plazo de 240 s por el corte de MCP | V1 | **Descartar** | Sin esperas largas dentro de una herramienta |
| Reglas devueltas a la CLI (`updatedPermissions`) | Claude, sin usar en V1 | **Adaptar** | Disponible; H3 decide si aporta |
| Modo `auto` de Claude | V1 | **Adaptar** | Opcional, con su nombre nativo y aviso (Q16, 2026-12-01) |
| Bypass permanente de Agy | V1 | **Adoptar** | Q11 |
| Restricciones fijas del worker | V1 | **Adaptar** | Q24 |
| Prohibir escribir solo por prompt, como garantía | V1 | **Descartar** | Se midió que escribe por shell; se declara como política, no como barrera |
| Salvaguarda de no escribir sobre una petición | Herdr | **Adoptar** | Nunca responder a ciegas |
| Huella de autoridad de un MCP | LibreChat | **Adoptar** | Invalida concesiones si el servidor cambia |
| Sandbox de sistema operativo | Plan de V1, sin hacer | **Descartar** por ahora | No-objetivo |

### Proveedores

| Función | De dónde viene | Decisión | Por qué |
|---|---|---|---|
| Integrar CLIs por protocolos estructurados | V1 | **Adoptar** | Q1 |
| Drivers sans-IO | V1 | **Adoptar** | Probados y testeables |
| Capacidades medidas por versión de CLI | V1 | **Adoptar** | Evita promesas falsas |
| Proveedor declarado por datos | LibreChat | **Adaptar** | Manifiesto incluido en la app, más una familia de driver |
| Leer el estado de la pantalla | Herdr | **Descartar** | Frágil; `herdr-core` también lo abandona |
| Manifiestos descargados en caliente | Herdr | **Descartar** | Un proveedor no debe cambiar por red |
| Hooks en las carpetas de las CLIs | Herdr | **Descartar** | Tocan la configuración del usuario |
| Pasar raíces con `--add-dir` o equivalente | CLIs, sin usar en V1 | **Adoptar** | Vía de R4; se mide en H0 y H4 |
| APIs directas con SDK propio | LibreChat | **Descartar**; un proveedor de API va por `af-agent` (2026-11-20) | Q1 |
| Lista de modelos con respaldo | LibreChat | **Adoptar** | Nunca vacía sin explicación |
| Leer modelos de la TUI por PTY | V1 | **Adaptar** | Solo donde no haya otra vía |
| Registro único de MCP inyectado a todos | LibreChat (esquema) | **Adaptar** | Mejora real sobre V1 |

### Orquestación

| Función | De dónde viene | Decisión | Por qué |
|---|---|---|---|
| Cualquier proveedor como orquestador | V1 | **Adoptar** | Requisito de la visión |
| MCP propio con token por tarea | V1 | **Adoptar** | Tipado y autenticado |
| Delegación no bloqueante con reentrada | V1 y LibreChat | **Adoptar** | Las dos fuentes convergen |
| Despertar registrado antes de lanzar al hijo | LibreChat | **Adoptar** | No se pierde con un fallo |
| Hilo hijo de solo lectura | V1 y LibreChat | **Adoptar** | Convergen |
| Hechos verificados frente a lo declarado | V1 y LibreChat | **Adoptar** | Es lo que da valor |
| Terminal como canal entre agentes | Herdr | **Descartar** | Sin hechos y con reintentos ambiguos |
| Jerarquía padre e hijo | `herdr-core` | **Adaptar** | Buen modelo de ciclo de vida |
| Varios workers a la vez | Nuevo frente a V1 | **Adoptar** | Q18 |
| Grafo de agentes por aristas | LibreChat | **Descartar** | Es otro producto |

### Conversación e interfaz

| Función | De dónde viene | Decisión | Por qué |
|---|---|---|---|
| Lienzo con paneles de varios tipos | Herdr (`herdr-app`) | **Adaptar** | Chat, terminal, navegador y agentes |
| Transcript con partes tipadas | LibreChat | **Adoptar** | Contrato entre drivers e interfaz |
| Árbol de mensajes | LibreChat | **Adoptar** | Q19 |
| Interfaz de ramas | LibreChat | **Pendiente** | Q19 |
| Mensaje durante un turno | LibreChat y V1 | **Adaptar** | Solo si la CLI lo admite con evidencia |
| Etiquetas de intención | LibreChat | **Pendiente** | Q20 |
| Inbox con estados y `done` hasta que se ve | Herdr y V1 | **Adoptar** | Función de la visión |
| Avisos y sonidos | V1 y Herdr | **Adoptar** | Ya existen |
| Terminal embebida | V1 y Herdr | **Adaptar** | `xterm.js` sobre ConPTY empaquetado |
| TUI nativa en un panel | V1, rehecha | **Diseño nuevo** | En V1 no funciona: Q15 |
| Navegador embebido | Sin referencia | **Diseño nuevo** | Q3 |
| Selector con búsqueda, favoritos y lista virtual | LibreChat y V1 | **Adoptar** | Probado |
| Presets con nombre | LibreChat | **Adoptar** | Reducen la carga del compositor |
| Temas por datos con tokens semánticos | LibreChat y V1 | **Adoptar** | Ayudan a R5 |
| Criterios de estados: vacío, carga, fallo, reintento | LibreChat | **Adoptar** | Base medible de R2 |
| Mods de JavaScript | `herdr-app` | **Descartar** por ahora | No-objetivo |

### Plataforma y proceso

| Función | De dónde viene | Decisión | Por qué |
|---|---|---|---|
| Rust con Windows como principal | V1 y encargo | **Adoptar** | Requisito; Rust en núcleo y drivers |
| egui | V1 | **Descartar** | Q14; alternativa solo si H0 falla |
| GPUI | `herdr-app` | **Descartar** | Q14; alternativa solo si H0 falla |
| Tauri 2 + WebView2 + React | LibreChat (componentes) | **Adoptar** | Q14, Q26 |
| Núcleo que sobrevive a la ventana | Herdr | **Adoptar** | Q9 |
| Reanudación validada con evidencia | V1 y Herdr | **Adoptar** | V1 aporta la validación |
| Máquinas SSH | Herdr | **Descartar** por ahora | No-objetivo |
| Actor único y eventos tipados | V1 | **Adoptar** | Estado coherente |
| Job Objects y ConPTY empaquetado | V1 y Herdr | **Adoptar** | Probado en Windows |
| SQLite y archivos | V1 | **Adoptar** | Encaja con una app local |
| Multiusuario, ACL, réplicas, Mongo | LibreChat | **Descartar** | V2 es local y de un usuario |
| Telemetría | `herdr-app` | **Descartar** | No-objetivo |
| Skills, marketplace, `/goal`, autocontinuar, dictado | V1 | **Pendiente** | Q10 |
| Traer crates de V1 revisados | V1 | **Adaptar** | Q2 |
| `fake-agent` y pruebas sin red | V1 | **Adoptar** | Probar sin tokens |
| ADRs sustituidos en parte | V1 | **Descartar** | Q26: un documento vivo por tema |
| Tracker HTML | V1 | **Adaptar** | Q26: mucho más simple |
| Límite de líneas por tarea | V1 | **Descartar** | Q26: nunca se cumplió y frenaba |

## 5. Cobertura de los requisitos

| Requisito | Se resuelve con |
|---|---|
| **R1** Concesión en el momento | Modelo único de concesiones; una vez, sesión o siempre; por herramienta o ruta; preajuste equivalente a Preguntar como predeterminado (Q7) |
| **R2** Interfaz cómoda | Una sola elección antes de enviar, presets, dos controles de modo, criterios medibles ([04-plan §7](04-plan.md)) |
| **R3** Ruta sin registro | Q17 y Q22: el motor añade la ruta que indicas |
| **R4** Varias carpetas | Lista de raíces, `--add-dir` o equivalente, escritor por carpeta |
| **R5** Más atractiva | Tauri con referencias visuales y aprobación del dueño en H0 |
| **R6** Mejoras generales | Partes tipadas, Inbox, TUI que funciona, continuidad, documentación viva |

## 6. Tensiones que quedan

1. **Cobertura desigual de permisos.** El modelo es uniforme, pero depende de lo que cada CLI envía. Se muestra por proveedor ([04-plan §3](04-plan.md)).
2. **Más preguntas con Claude en `manual`.** Las reglas y los lotes deben compensarlo. Si no, Automático está a un clic.
3. **RAM.** Tauri no garantiza el tope: por eso H0 lo mide antes de construir nada más.
4. **Hooks sin aceptar y `CLAUDE.md`.** Con `--setting-sources user` se pierden las instrucciones (medido en V1). Se resuelve en H4 inyectándolas por el prompt.
