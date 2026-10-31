# Fase 0: lecciones de AgentForge V1

> **Rutas de V1.** Este análisis se escribió en el repositorio de V1. Los enlaces a `plan`, `adr`, `providers` y `perf.md` apuntan a la carpeta hermana `D:\Documentos\Proyectos\AgentForge` (V1, de solo lectura), y funcionan si ambas carpetas están juntas. Las rutas sin enlace como `crates/agentforge-*` o `docs/...` también son de V1.

Estado del repositorio analizado: `main` en `a9d5478` (2026-10-30). Las fuentes son la documentación y el código de V1, de solo lectura.

**Etiquetas.** [OBSERVADO] lleva archivo, línea o evidencia. [INFERIDO] es una interpretación mía a partir de lo observado.

**Límite de este análisis.** No ejecuté la app ni un agente real. Lo que digo del comportamiento de las CLIs viene de las mediciones ya documentadas en V1, que son de un modelo y un turno por celda. Lo que digo del aspecto visual viene de capturas y maquetas, no de la app actual en uso.

## 1. Resumen

1. Los problemas R1, R3 y R4 tienen una raíz común: **V1 definió el workspace como un repositorio Git registrado y como frontera de seguridad lógica**. Todo lo demás (confianza, snapshots, permisos, destino de los workers) se construyó sobre esa idea.
2. **Esa frontera ya no es real.** Con Claude en Build, el agente escribe fuera de la carpeta sin preguntar. Lo que sigue limitándolo es el registro previo, una instrucción de prompt y las validaciones del motor. V1 tiene la fricción de una frontera sin tener su protección.
3. La tarjeta de permisos existe, pero **Claude en `auto` no la usa**: en las 16 celdas medidas no llegó ninguna petición. Y las reglas que se pueden recordar solo son «comando exacto, en esta CLI».
4. R2 y R5 no se explican solo por egui. ADR-0001 eligió egui sobre todo por la verificación con agentes y aceptó un coste visual. Después hubo tres rondas de rediseño en un mes. No puedo separar aún qué parte es límite del framework y qué parte es exceso de conceptos en pantalla.
5. Mucho de V1 merece conservarse: los drivers sans-IO, `fake-agent`, las capacidades medidas por versión, los hechos separados de las afirmaciones y la contención de procesos (§5).

## 2. Arquitectura de V1

**Qué es.** Una app de escritorio nativa en Rust que orquesta las CLIs ya instaladas y autenticadas. No llama a APIs de modelos ni guarda credenciales ([plan 01 §1](../../../AgentForge/docs/plan/01-producto-alcance-riesgos.md)).

**Tamaño y ritmo** [OBSERVADO]: unas 230 000 líneas de Rust, 2 889 atributos de test, 1 133 commits y 27 fases entre el 2026-10-01 y el 2026-10-30.

| Crate | Líneas | Función |
|---|---:|---|
| `agentforge-core` | 20 029 | Contratos, sin IO ni tokio |
| `agentforge-process` | 14 234 | Supervisión, Job Objects, PTY |
| `agentforge-providers` | 30 144 | Drivers por CLI |
| `agentforge-workspace` | 4 172 | `SafePath`, confianza, Git, snapshots |
| `agentforge-storage` | 10 749 | SQLite y archivos |
| `agentforge-engine` | 67 022 | Actor único: sesiones, tareas, aprobaciones, delegación |
| `agentforge-app` | 70 352 | GUI egui/eframe |
| `agentforge-cli`, `agentforge-mcp`, `fake-agent` | 13 413 | CLI, puente MCP, CLI simulada para tests |

**Integración por proveedor** [OBSERVADO en [ADR-0016](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md) y [claude §12](../../../AgentForge/docs/providers/claude.md)]:

| | Claude Code | Codex | OpenCode | Agy |
|---|---|---|---|---|
| Transporte principal | `stream-json` persistente | `app-server` | ACP | Headless con perfil privado |
| Aprobaciones | Herramienta MCP `approve` | Peticiones del servidor | `session/request_permission` | **Ninguna**: siempre `--dangerously-skip-permissions` ([ADR-0013](../../../AgentForge/docs/adr/0013-agy-skip-permissions.md)) |
| Carpetas extra documentadas | `--add-dir` | `--add-dir` en `exec` | `external_directory` | `--add-dir`, sin probar |

**Orquestación.** El orquestador recibe un MCP propio por un puente stdio más IPC local con token por tarea. Delega sin bloquearse y se reanuda por turnos con los resultados ([ADR-0002](../../../AgentForge/docs/adr/0002-delegation-transport.md)). Hay cuatro modos: Plan, Build, Orquestar y FullAuto; el worker solo existe en Orquestar y hay como máximo uno ([ADR-0016](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md) §1–2).

**Decisiones que más condicionan V2:**

| ADR | Decisión | Efecto |
|---|---|---|
| [0001](../../../AgentForge/docs/adr/0001-gui-framework.md) | egui/eframe con DX12 | Sin WebView; aspecto y navegador limitados |
| [0003](../../../AgentForge/docs/adr/0003-provider-integration-modes.md) | Modos headless, no envolver TUIs | Base estable, pero sin paridad total con la TUI |
| [0005](../../../AgentForge/docs/adr/0005-workspace-strategy.md) | Un repositorio Git, un escritor, snapshots | Atribución fiable, una sola raíz |
| [0007](../../../AgentForge/docs/adr/0007-permission-presets.md) → [0011](../../../AgentForge/docs/adr/0011-todos-los-proveedores-orquestan.md) → [0016](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md) | De presets restrictivos a modos nativos | Quedaron capas de las tres etapas |

## 3. Por qué existen los problemas

### R1. Restricciones innecesarias y sin concesión en el momento

Hechos [OBSERVADO]:

- **El origen fue deliberado:** una petición de permiso en headless se denegaba sola y el agente seguía o se detenía ([ADR-0007](../../../AgentForge/docs/adr/0007-permission-presets.md), hallazgos 1 y 2). ADR-0016 retiró esa política porque el dueño pidió paridad con la CLI.
- **Claude en Build no pregunta.** Build usa `--permission-mode auto` (`crates/agentforge-providers/src/drivers/claude/presets.rs:36`). En 16 celdas no llegó ninguna petición. El clasificador aprobó escribir fuera y `git push --force`, y denegó `rm -rf .git .` sin tarjeta ([ADR-0016, hallazgos de P20.1](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md)). Así, el usuario no decide ni cuando el agente pasa ni cuando lo bloquean.
- **Agy nunca pregunta:** los permisos cortaban el turno, y el dueño eligió el bypass permanente ([ADR-0013](../../../AgentForge/docs/adr/0013-agy-skip-permissions.md)).
- **Las reglas son poco expresivas:** coinciden de forma exacta, sin patrones ni análisis del shell (`crates/agentforge-engine/src/permissions.rs:48`). La interfaz solo ofrece «comando exacto, en cualquier carpeta» por CLI (`crates/agentforge-app/src/views/approvals.rs:376`). **No hay concesión por ruta ni por sesión** para acciones normales.
- **V1 no aprovecha lo que Claude ofrece:** el protocolo admite `updatedPermissions` y `decisionClassification` ([claude §15](../../../AgentForge/docs/providers/claude.md)), pero el driver no devuelve reglas (`crates/agentforge-providers/src/drivers/claude/approval.rs:3`).
- **Una regla no da capacidades** que la CLI deniegue antes (`permissions.rs:61`).
- **Quedan restricciones fijas:** el worker no hace push, no trabaja en `main` ni crea worktrees; la delegación tiene profundidad 1; Orquestar no edita; sin proyecto solo hay texto, y solo con Claude ([plan sin-proyecto](../../../AgentForge/docs/plan/sin-proyecto.md)).

**La autorización está repartida en mecanismos separados** [OBSERVADO]:

| Mecanismo | Decide | Dónde |
|---|---|---|
| Confianza del proyecto | Configuración de la CLI, destinos y worktrees | `crates/agentforge-engine/src/guard.rs:144`, [ADR-0015](../../../AgentForge/docs/adr/0015-creacion-worktrees-autorizada.md) |
| Aceptación por (CLI, preset) | Usar un modo sin confinamiento verificado | [ADR-0011](../../../AgentForge/docs/adr/0011-todos-los-proveedores-orquestan.md) regla 6 |
| Tarjeta de aprobación de la CLI | Una herramienta concreta | `crates/agentforge-engine/src/approval_actor.rs` |
| Tarjeta de revisión | Plan, delegación o worktree; se cancela a los 240 s | `crates/agentforge-engine/src/plan_review.rs:27` |
| Concesión por lote | Hasta 20 worktrees | [ADR-0019](../../../AgentForge/docs/adr/0019-concesion-worktrees-por-lote.md) |
| Permiso por sesión | Crear worktrees en la sesión | Commit `13ac039` |
| Confirmación de FullAuto | Bypass en una conversación | [ADR-0016](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md) §1 |

**Causa** [INFERIDO]: cada fricción se resolvió con una pieza nueva, sin rehacer el modelo. Crear worktrees muestra el patrón: una tarjeta por worktree, luego un lote, luego permiso de sesión, en tres ajustes sobre la misma molestia. V2 necesita **un solo modelo de concesiones**.

### R3. Una ruta exige registrarla antes

Hechos [OBSERVADO]:

- **Abrir exige Git:** `open` ejecuta `rev-parse --show-toplevel` y la carpeta nace `Untrusted` (`crates/agentforge-workspace/src/open.rs:28-45`). El plan definía el workspace como «frontera de seguridad lógica» y como repositorio Git obligatorio ([plan 01 §2.2 y §3.1](../../../AgentForge/docs/plan/01-producto-alcance-riesgos.md)).
- **Un destino de delegación debe estar abierto y ser confiable,** y además ser un worktree enlazado del mismo repositorio (`crates/agentforge-engine/src/workspace_policy.rs:96-115`).
- **El prompt lo prohíbe:** en proyectos con varias carpetas dice «Trabaja solo en effective_path» y «agruparlas no autoriza acceso ni escritura» (`crates/agentforge-engine/src/project_folders.rs:168`).
- **Menciones y archivos relevantes se resuelven dentro de la raíz** (`crates/agentforge-engine/src/mentions.rs:171`, `crates/agentforge-engine/src/delegation/validate.rs:178`).
- **V1 no pasa `--add-dir`** a ninguna CLI: no aparece en `crates/` fuera de OpenCode y su `external_directory`, aunque está documentado para Claude y Codex.

**Causa** [INFERIDO]: «confiable» mezcla tres preguntas distintas:

1. ¿Ejecuto la configuración de este repositorio (hooks, `apiKeyHelper`, `.mcp.json`)?
2. ¿Puede el agente leer o escribir en esta ruta?
3. ¿Puede ser destino de un worker?

Solo la primera exige de verdad una decisión previa sobre el contenido del repositorio: la medición de P0.7 muestra que esa configuración ejecuta código ([claude §10.3](../../../AgentForge/docs/providers/claude.md)). La segunda encaja con una concesión en el momento. Separarlas resuelve R3 **sin perder la protección frente a repositorios hostiles**.

### R4. Una sesión, una carpeta

Hechos [OBSERVADO]:

- **El contrato lo fija:** `SessionInfo.workspace_id` es un único `Option<WorkspaceId>` (`crates/agentforge-core/src/info.rs:194`) y `TurnSpec.workspace` un único `PathBuf` (`crates/agentforge-providers/src/turn.rs:308`).
- **Las carpetas de proyecto solo agrupan:** «Para trabajar en otra carpeta, crea una conversación con esa raíz» y las sesiones nunca cambian de raíz ([carpetas-proyecto](../../../AgentForge/docs/plan/carpetas-proyecto.md)).
- **Escritor, snapshots y diffs van por workspace** (`crates/agentforge-engine/src/scheduler.rs:196`, [ADR-0005](../../../AgentForge/docs/adr/0005-workspace-strategy.md)).
- **Fue aplazado a propósito:** «Sesiones multi-repo» figura como V2 en [plan 01 §3.1](../../../AgentForge/docs/plan/01-producto-alcance-riesgos.md).

**Causa** [INFERIDO]: no es un fallo, es el alcance que se eligió, y por eso cambiarlo toca a casi todos los crates: `core`, `storage`, `engine`, `providers` y la UI. Es el motivo más sólido para que V2 nazca multi-raíz y no lo añada después.

**Qué hay que resolver en V2:** la atribución por snapshot supone un repositorio. Con varias raíces hay que decidir qué pasa con una carpeta sin Git y con una escritura en una ruta no declarada.

### R2. La interfaz no resulta cómoda

Hechos [OBSERVADO]:

- **Muchos conceptos en el compositor:** Principal, Worker, cuatro modos, modelo, esfuerzo, destino Local o Worktree, proyecto y carpeta ([plan 09](../../../AgentForge/docs/plan/09-pantalla-principal.md), Q10). Hubo correcciones de este tipo, como `FIX-MODES-READONLY`.
- **Archivos de UI muy grandes:** `views/sidebar.rs` 119 KB, `widgets/composer.rs` 92 KB, `views/conversation.rs` 85 KB, `main.rs` 78 KB. Esto frena cada ajuste visual.
- **Coste por controles propios:** la barra de título propia perdió el menú de Snap Layouts ([plan 09](../../../AgentForge/docs/plan/09-pantalla-principal.md), Q1). Escape, avisos y selector necesitaron correcciones sueltas (`VUI-009`, `FIX-MODEL-TOOLTIP`, `FIX-PLAN-BANNER`).
- **Los textos quedan atrás:** el diálogo de confianza sigue diciendo que «En el MVP la configuración de proyecto de los CLIs siempre está desactivada» (`crates/agentforge-app/src/views/dialogs.rs:508`), lo que contradice [ADR-0016](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md) §5.

**Causa** [INFERIDO]: los permisos y los modos exponen al usuario decisiones que el modelo podría resolver por él. Parte de R2 es, en realidad, R1. **No tengo evidencia de qué te molesta en el uso diario;** lo preguntaré en la Fase 4 para convertirlo en criterios medibles.

### R5. Poco atractiva visualmente

Hechos [OBSERVADO]:

- **Se aceptó el coste desde el principio:** la comparativa da a egui «aspecto de herramienta» y prioriza la verificación por agentes ([plan 06 §20.1](../../../AgentForge/docs/plan/06-gui-testing-tooling-repo.md)). ADR-0001 dejó la estética como criterio subjetivo, y su texto aún la marca «pendiente de aprobación».
- **Hubo tres rondas:** Quiet (P14), pantalla y menús (P18, P19) y movimiento (P24). P14, P18, P19, P24 y VUI suman al menos 177 de 1 133 commits.
- **Efectos descartados por el stack:** los fondos translúcidos, el blur y las sombras se aproximan con superficies opacas ([plan 08 §2](../../../AgentForge/docs/plan/08-interfaz-quiet.md)). «Sin WebView» se repite como regla ([plan 08 §3](../../../AgentForge/docs/plan/08-interfaz-quiet.md), [plan 09](../../../AgentForge/docs/plan/09-pantalla-principal.md)).
- **El rendimiento pesa sobre el texto rico:** el markdown en streaming obligó a rehacer el layout por filas ([perf.md](../../../AgentForge/docs/perf.md)).
- **Navegador:** sigue «sin backend» ([plan 08](../../../AgentForge/docs/plan/08-interfaz-quiet.md)), y V1 no tiene dependencia de WebView en `Cargo.toml`. La visión de V2 lo exige.

**Causa** [INFERIDO]: influyen el framework y el diseño, sin que pueda decir en qué proporción. La maqueta `docs/design/p18/Conversacion.png` se ve bien, pero es HTML, y la única captura real que revisé (`docs/screenshots/p16/capture/`) es anterior a P18. Comparar la app actual con la maqueta sería la prueba que falta, y eso conviene hacerlo antes de elegir framework en la Fase 5.

### R6. Mejoras generales: lo que el análisis encontró

- **Documentación desfasada:** `docs/security.md` aún dice que Claude mantiene `--setting-sources user` en ambos estados de confianza, contra ADR-0016 §5. `crates/agentforge-workspace/src/trust.rs:1` dice lo mismo en un comentario. Los ADR se sustituyen «en parte», y para saber lo vigente hay que leer tres (0007, 0011, 0016).
- **Dependencia de CLIs cambiantes:** cada versión invalida su veredicto ([ADR-0011](../../../AgentForge/docs/adr/0011-todos-los-proveedores-orquestan.md) regla 3), y Agy se actualizó en mitad de una medición.
- **Modelos de Claude:** no existe `claude models`; el listado se grabó leyendo la pantalla por PTY ([claude §14](../../../AgentForge/docs/providers/claude.md)). Es frágil y afecta al selector de modelos de V2.
- **Plazos de MCP:** una tarjeta que retiene una llamada MCP choca con el corte del cliente a 330 s (commit `f27e039`). V2 debería evitar las esperas largas dentro de una llamada de herramienta.
- **Orquestar no impide escribir:** Claude editó por shell con las herramientas de edición vetadas ([ADR-0016](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md)). Prohibir por prompt no es una barrera, y V2 no debe presentarlo como tal.

## 4. Mapa de causas

| Requisito | Causa raíz | Tipo de cambio en V2 |
|---|---|---|
| R1 | Autorización repartida; reglas exactas; CLIs desiguales | Modelo único de concesiones, con capacidades por proveedor |
| R3 | «Confianza» mezcla configuración y acceso a rutas | Separar ambas decisiones |
| R4 | Una raíz en los contratos | Multi-raíz en el modelo de datos desde el inicio |
| R2 | Conceptos internos expuestos; UI monolítica | Menos decisiones visibles y criterios medibles |
| R5 | Prioridad de la verificación sobre la estética; límites del stack | Elección de UI con prueba comparativa |

## 5. Qué conservar y qué no

| Conservar | Por qué |
|---|---|
| Integrar CLIs por protocolos estructurados, sin leer TUIs | Base fiable, sin guardar credenciales |
| Drivers sans-IO y `fake-agent` | Tests sin red ni tokens |
| Capacidades medidas por versión de CLI | Evita prometer lo que una CLI no cumple |
| Hechos del motor separados de lo que afirma el agente | Da valor real a la orquestación |
| Job Objects y ConPTY empaquetado | Sin procesos huérfanos en Windows |
| Neutralización de Git en snapshots | Vectores probados con evidencia |
| Actor único del motor y eventos tipados | Estado coherente y UI desacoplada |

| No repetir | Por qué |
|---|---|
| Workspace como frontera de seguridad sin barrera real | Fricción sin protección |
| Un mecanismo de autorización por cada molestia | Es el origen de R1 |
| Decir «confinado» si solo lo sostiene un prompt | Lo refutaron las mediciones |
| Una raíz en contratos congelados | Es el origen de R4 |
| Elegir el framework sin una prueba visual vinculante | La estética quedó para después |
| Archivos de UI de más de 80 KB | Encarecen cada cambio visual |

## 6. Lo que no pude determinar

1. Qué te resulta incómodo o poco atractivo en concreto (R2, R5).
2. Si la app actual se acerca a la maqueta de P18: no la ejecuté.
3. Cuánto de R5 se debe a egui y cuánto a la ejecución del diseño.
4. Si `--add-dir` funciona con Codex por `app-server`, el transporte que usa V1, y con Agy. Está documentado para `exec` y sin probar en Agy.
5. Cómo se comportan los modos manuales de cada CLI como base de la concesión en el momento. V1 descartó `manual` de Claude porque «no es lo que hace Claude Code en el uso diario» ([ADR-0016, alternativas](../../../AgentForge/docs/adr/0016-modos-nativos-y-orquestar.md)), y no encontré una medición de ese modo.
6. Si Agy admite hoy aprobaciones. Existe la rama sin fusionar `p17.1-agy-approval-spike`, que no he revisado.

## 7. Preguntas para la Fase 4

1. **No-objetivos:** tu encargo los deja como plantilla sin rellenar.
2. **«ChatGPT» en la visión:** ¿significa Codex CLI, como en V1, o una integración directa con la API de OpenAI? Esto decide si V2 sigue sin guardar credenciales.
3. **Agy sin aprobaciones:** ¿se acepta un proveedor sin botones de permiso, o se exige otra integración?
4. **R1 frente a `auto`:** ¿prefieres que Claude pregunte más (modo manual) con buenas reglas, o conservar `auto` y su clasificador?
5. **Migración:** ¿V2 importa el historial de V1 o empieza de cero?
