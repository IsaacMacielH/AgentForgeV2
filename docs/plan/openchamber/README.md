# Plan de funciones tomadas de OpenChamber

**Estado a 2026-11-13: en redacción.** Escritas las fases 01 a 67 de 80. Faltan las fases 68 a 80, el alta en `docs/tracker.html` y el resumen final. La tarea de planificación es `OC-00` (rama `task/OC-00-plan-openchamber`).

Las 41 funciones aprobadas están en [`docs/research/openchamber-propuesta.md`](../../research/openchamber-propuesta.md) («fila 1», «fila 2»…). Cada fase es una tarea `OC-NN` para un ejecutor: **lee antes [`00-guia-comun.md`](00-guia-comun.md)**.

## Fases escritas

El orden es el de dependencias: una fase solo depende de fases con número menor.

| Tarea | Fase | Fila | Grupo | Depende de | Toca |
|---|---|---|---|---|---|
| `OC-01` | [Borradores e historial del compositor](fase-01-borradores-historial.md) | 1 | Imprescindible | — | interfaz, ventana |
| `OC-02` | [Cola de mensajes: núcleo](fase-02-cola-nucleo.md) | 2 | Imprescindible | — | nucleo |
| `OC-03` | [Cola de mensajes: interfaz](fase-03-cola-interfaz.md) | 2 | Imprescindible | OC-02 | interfaz, ventana |
| `OC-04` | [Selector en línea del compositor y menciones de archivos](fase-04-menciones.md) | 3 | Imprescindible | — | interfaz, ventana |
| `OC-05` | [Comandos y snippets: núcleo](fase-05-textos-guardados-nucleo.md) | 4, 10 | Imprescindible | — | nucleo |
| `OC-06` | [Comandos: Ajustes y selector con la barra](fase-06-comandos-interfaz.md) | 4 | Imprescindible | OC-04, OC-05 | interfaz, ventana |
| `OC-07` | [Snippets con la almohadilla](fase-07-snippets.md) | 10 | Recomendable | OC-04, OC-05, OC-06 | interfaz, ventana |
| `OC-08` | [Consumo y contexto: núcleo](fase-08-consumo-nucleo.md) | 5 | Imprescindible | — | nucleo |
| `OC-09` | [Consumo y contexto: indicador en el compositor](fase-09-consumo-interfaz.md) | 5 | Imprescindible | OC-08 | interfaz, ventana |
| `OC-10` | [Acciones de proyecto: núcleo](fase-10-acciones-nucleo.md) | 6 | Imprescindible | — | nucleo |
| `OC-11` | [Acciones de proyecto: Ajustes y lanzador](fase-11-acciones-interfaz.md) | 6 | Imprescindible | OC-10 | interfaz, ventana |
| `OC-12` | [Servidores de desarrollo a la vista](fase-12-servidores-desarrollo.md) | 7 | Imprescindible | OC-10 | nucleo, interfaz, ventana |
| `OC-13` | [Turno auxiliar: núcleo](fase-13-turno-auxiliar.md) | 8 | Recomendable | — | nucleo |
| `OC-14` | [Modelo auxiliar en Ajustes y títulos automáticos](fase-14-auxiliar-titulos.md) | 8, 9 | Recomendable | OC-13 | nucleo, interfaz, ventana |
| `OC-15` | [Exportar la conversación a Markdown](fase-15-exportar.md) | 11 | Recomendable | — | interfaz, app, ventana |
| `OC-16` | [Plan del agente: núcleo](fase-16-plan-agente-nucleo.md) | 12 | Recomendable | — | nucleo |
| `OC-17` | [Plan del agente: lista sobre el compositor](fase-17-plan-agente-interfaz.md) | 12 | Recomendable | OC-16 | interfaz, ventana |
| `OC-18` | [Cambios con números de línea y comentarios](fase-18-cambios-comentarios.md) | 13 | Recomendable | OC-03 | interfaz, ventana |
| `OC-19` | [Comentarios en el panel de archivos](fase-19-archivos-comentarios.md) | 13 | Recomendable | OC-18 | interfaz, ventana |
| `OC-20` | [Búsqueda en mensajes: núcleo](fase-20-busqueda-mensajes-nucleo.md) | 14 | Recomendable | — | nucleo |
| `OC-21` | [Búsqueda en mensajes: en el buscador](fase-21-busqueda-mensajes-interfaz.md) | 14 | Recomendable | OC-20 | interfaz, ventana |
| `OC-22` | [Uso y cuotas con ritmo](fase-22-uso-cuotas.md) | 15 | Recomendable | — | nucleo, interfaz, ventana |
| `OC-23` | [Conversaciones sin proyecto](fase-23-chats-sin-proyecto.md) | 16 | Recomendable | — | nucleo, interfaz, ventana |
| `OC-24` | [Navegador: herramientas de la barra](fase-24-navegador-barra.md) | 17 | Recomendable | — | app, interfaz, ventana |
| `OC-25` | [Navegador: tamaños de dispositivo y tema](fase-25-navegador-dispositivo.md) | 17 | Recomendable | OC-24 | app, interfaz, ventana |
| `OC-26` | [Objetivos: contrato y órdenes](fase-26-objetivos-contrato.md) | 18 | Recomendable | OC-08, OC-13 | nucleo |
| `OC-27` | [Objetivos: bucle con auditor](fase-27-objetivos-bucle.md) | 18 | Recomendable | OC-02, OC-26 | nucleo |
| `OC-28` | [Objetivos: interfaz](fase-28-objetivos-interfaz.md) | 18 | Recomendable | OC-27 | interfaz, ventana |
| `OC-29` | [Multi-run: núcleo](fase-29-multirun-nucleo.md) | 19 | Recomendable | — | nucleo |
| `OC-30` | [Multi-run: lanzador](fase-30-multirun-lanzador.md) | 19 | Recomendable | OC-29 | interfaz, ventana |
| `OC-31` | [Multi-run: comparar y conservar](fase-31-multirun-comparar.md) | 19 | Recomendable | OC-30 | interfaz, ventana |
| `OC-32` | [Notas, todos y planes: núcleo](fase-32-conocimiento-nucleo.md) | 20 | Recomendable | — | nucleo |
| `OC-33` | [Notas, todos y planes: herramientas para los agentes](fase-33-conocimiento-mcp.md) | 20 | Recomendable | OC-32 | nucleo, mcp |
| `OC-34` | [Notas, todos y planes: panel](fase-34-conocimiento-panel.md) | 20 | Recomendable | OC-03, OC-33 | interfaz, ventana |
| `OC-35` | [Git: ramas y worktrees en af-workspace](fase-35-git-ramas-worktrees.md) | 21 | Recomendable | — | nucleo |
| `OC-36` | [Worktrees: núcleo](fase-36-worktrees-nucleo.md) | 21 | Recomendable | OC-35 | nucleo |
| `OC-37` | [Worktrees: crear y ver](fase-37-worktrees-interfaz.md) | 21 | Recomendable | OC-36 | interfaz, ventana |
| `OC-38` | [Worktrees: integrar los commits](fase-38-worktrees-integrar.md) | 21 | Recomendable | OC-37 | nucleo, interfaz, ventana |
| `OC-39` | [Navegador: anotar en la ventana](fase-39-anotar-ventana.md) | 22 | Recomendable | — | app |
| `OC-40` | [Navegador: anotar y adjuntar al mensaje](fase-40-anotar-adjuntar.md) | 22 | Recomendable | OC-03, OC-39 | interfaz, ventana |
| `OC-41` | [Servidores MCP del usuario: núcleo](fase-41-mcp-usuario-nucleo.md) | 23 | Recomendable | — | nucleo |
| `OC-42` | [Servidores MCP del usuario: inyección en las CLIs](fase-42-mcp-usuario-inyeccion.md) | 23 | Recomendable | OC-41 | nucleo |
| `OC-43` | [Servidores MCP del usuario: Ajustes](fase-43-mcp-usuario-ajustes.md) | 23 | Recomendable | OC-42 | interfaz, ventana |
| `OC-44` | [Modelo de reserva: núcleo](fase-44-reserva-nucleo.md) | 24 | Recomendable | OC-27 | nucleo |
| `OC-45` | [Modelo de reserva: Ajustes](fase-45-reserva-interfaz.md) | 24 | Recomendable | OC-44 | interfaz, ventana |
| `OC-46` | [Tareas programadas: horarios](fase-46-programadas-horarios.md) | 25 | Recomendable | — | nucleo |
| `OC-47` | [Tareas programadas: núcleo](fase-47-programadas-nucleo.md) | 25 | Recomendable | OC-46 | nucleo |
| `OC-48` | [Tareas programadas: interfaz](fase-48-programadas-interfaz.md) | 25 | Recomendable | OC-47 | interfaz, ventana |
| `OC-49` | [Panel de Git: estado, preparar y confirmar en af-workspace](fase-49-git-cambios-workspace.md) | 26 | Recomendable | OC-35 | nucleo |
| `OC-50` | [Panel de Git: núcleo](fase-50-git-nucleo.md) | 26 | Recomendable | OC-49 | nucleo |
| `OC-51` | [Panel de Git: cambios y commit](fase-51-git-panel-cambios.md) | 26 | Recomendable | OC-18, OC-50 | interfaz, ventana |
| `OC-52` | [Panel de Git: ramas, historial y stash](fase-52-git-panel-ramas.md) | 26 | Recomendable | OC-51 | interfaz, ventana |
| `OC-53` | [Panel de Git: mensaje de commit generado](fase-53-git-mensaje-generado.md) | 26 | Recomendable | OC-13, OC-51 | nucleo, interfaz, ventana |
| `OC-54` | [Abrir en el Explorador o en un editor](fase-54-abrir-en-app.md) | 27 | Opcional | — | app, interfaz, ventana |
| `OC-55` | [Modo shell en el compositor](fase-55-modo-shell.md) | 28 | Opcional | — | interfaz, ventana |
| `OC-56` | [Avisos por tipo de evento](fase-56-avisos-por-tipo.md) | 29 | Opcional | — | nucleo, interfaz, ventana |
| `OC-57` | [Diagramas Mermaid en el transcript](fase-57-mermaid.md) | 30 | Opcional | — | interfaz, ventana |
| `OC-58` | [Resumen y sugerencia tras el turno](fase-58-resumen-sugerencia.md) | 31 | Opcional | OC-03, OC-13 | nucleo, interfaz, ventana |
| `OC-59` | [Fusión de un multi-run](fase-59-multirun-fusion.md) | 32 | Opcional | OC-31 | nucleo, interfaz, ventana |
| `OC-60` | [En curso y carpetas de conversaciones: núcleo](fase-60-en-curso-carpetas-nucleo.md) | 33 | Opcional | — | nucleo |
| `OC-61` | [En curso y carpetas de conversaciones: barra lateral](fase-61-en-curso-carpetas-interfaz.md) | 33 | Opcional | OC-60 | interfaz, ventana |
| `OC-62` | [Mini chat](fase-62-mini-chat.md) | 34 | Opcional | — | app, interfaz, ventana |
| `OC-63` | [Importar temas de VS Code](fase-63-temas-importados.md) | 35 | Opcional | — | interfaz, ventana |
| `OC-64` | [Revisión automática: núcleo](fase-64-revision-nucleo.md) | 36 | Opcional | OC-02 | nucleo |
| `OC-65` | [Revisión automática: interfaz](fase-65-revision-interfaz.md) | 36 | Opcional | OC-64 | interfaz, ventana |
| `OC-66` | [Bifurcar una conversación: núcleo](fase-66-bifurcar-nucleo.md) | 37 | Opcional | — | nucleo |
| `OC-67` | [Bifurcar una conversación: interfaz](fase-67-bifurcar-interfaz.md) | 37 | Opcional | OC-66 | interfaz, ventana |

## Fases por escribir

Su diseño ya está decidido en lo esencial. Quien las escriba debe seguir **exactamente** la estructura de una fase ya escrita (por ejemplo [`fase-66-bifurcar-nucleo.md`](fase-66-bifurcar-nucleo.md)): tabla de cabecera, Objetivo, Prerrequisitos, Contexto mínimo, Referencia en OpenChamber, Diseño, Tareas (de la 0 a la final), Fuera de alcance, Errores probables, Definición de hecho, mensaje de commit y Prompt para el ejecutor.

| Tarea | Fase | Fila | Depende de | Diseño decidido |
|---|---|---|---|---|
| `OC-68` | Lectura en voz alta | 38 | — | Solo interfaz, con `speechSynthesis` de WebView2 (voces de Windows, sin red). `ui/src/speech.ts`: texto hablable (sin bloques de código ni marcas de Markdown) partido en frases de hasta 200 caracteres. Botón «Leer en voz alta» y «Detener» en cada respuesta. Sección «Voz» en Ajustes: voz y velocidad, en `localStorage`. Sin voces instaladas, lo dice |
| `OC-69` | Dictado | 38 | — | **Portar de V1**, que ya lo tiene probado (solo lectura): `D:\Documentos\Proyectos\AgentForge\crates\agentforge-app\src\widgets\dictation.rs`, `dictation\capture.rs`, `dictation\whisper.rs`, `scripts\install-dictation.ps1` y `docs\plan\dictado.md`. Captura con `cpal` `=0.18.2` (dependencia nueva de `af-app`) y transcripción con `whisper-cli.exe` y `ggml-base.bin`, instalados por un script con SHA-256 en `<datos>\dictado`. Comandos de Tauri `dictation_status`, `dictation_start`, `dictation_stop` (devuelve el texto) y `dictation_cancel`. El botón del micrófono del compositor: Escuchando, Transcribiendo; añade el texto al borrador y **nunca envía**. Máximo 60 s. Sustituto para pruebas: `AF_E2E_DICTATION_TEXT` |
| `OC-70` | Recorrido de cambios: núcleo | 39 | OC-13, OC-18 | Tipos `Recorrido`, `Parada` (título, explicación, etiqueta `clave` o `contexto`, fragmentos) y `FragmentoParada` (ruta y rango de líneas). Orden `GenerateWalkthrough { conversation, root }`: turno auxiliar que devuelve JSON sobre el diff del último turno. Un diff de más de 60 000 caracteres se **rechaza**, no se corta. Se validan las rutas contra el diff; lo que ningún paso cubre va en `sin_cubrir` |
| `OC-71` | Recorrido de cambios: caché y vigencia | 39 | OC-70 | Tabla `recorridos` con clave = huella del diff más agente y modelo. Orden `GetWalkthrough`: devuelve el guardado si el diff no cambió; si cambió, lo marca desactualizado. Como mucho 50 guardados |
| `OC-72` | Recorrido de cambios: panel | 39 | OC-71 | Panel `walkthrough` del lienzo: pasos en orden, con su etiqueta y sus fragmentos pintados con `DiffFileView`; «Generar», «Regenerar», aviso de desactualizado y lista «Sin cubrir». Nada se genera solo |
| `OC-73` | Skills: biblioteca | 40 | — | Leer antes, en V1 (solo lectura): `docs\plan\14-skills-unificadas.md` y `docs\adr\0018-marketplace-de-skills.md`. Biblioteca **propia de AgentForge**: `<datos>\skills\<nombre>\SKILL.md` con cabecera `name` y `description`, global o de un proyecto. Órdenes para listar, guardar y borrar. No se escribe en las carpetas de skills de cada CLI |
| `OC-74` | Skills: `$` en el compositor | 40 | OC-04, OC-73 | `$` en `TRIGGERS`; el núcleo, al enviar, sustituye cada `$nombre` conocido añadiendo al prompt el contenido de su `SKILL.md` como bloque de instrucciones del usuario. Vale igual para las cuatro CLIs |
| `OC-75` | Skills: Ajustes | 40 | OC-74 | Sección «Skills»: lista, editor (nombre, descripción, instrucciones) y ámbito |
| `OC-76` | Skills: catálogo desde Git | 40 | OC-75 | Instalar desde un repositorio: clon superficial por `af-workspace` (neutralizado) en una carpeta temporal, se listan las carpetas con `SKILL.md`, el usuario elige y se copian. Aviso de confianza: es texto ajeno que el agente obedecerá. Si ya existe una con ese nombre, se pregunta |
| `OC-77` | GitHub: lectura con `gh` | 41 | OC-35 | GitHub se integra como una CLI más: `gh`. En `af-workspace`, `github.rs`: localizar `gh`, estado de la sesión, repositorio de la carpeta y listas de issues y pull requests en JSON. Para las pruebas, `AF_GH` apunta a un `gh` simulado de `fake-agent`. **El ejecutor nunca lanza el `gh` real** (regla de `CLAUDE.md`); si `gh` pide iniciar sesión, la app lo dice y el login lo hace el dueño |
| `OC-78` | GitHub: núcleo | 41 | OC-77 | Órdenes para listar issues y pull requests de una carpeta y leer uno, con sus errores (sin `gh`, sin sesión, sin remoto de GitHub) |
| `OC-79` | GitHub: tablero y empezar desde un issue | 41 | OC-03, OC-78 | Página con las dos listas, filtro y vista previa; «Nueva conversación con este issue» lo pone en el compositor como dato |
| `OC-80` | Git: push, pull y pull requests | 26, 41 | OC-52, OC-79 | **Va como `bloqueada` en el tracker.** Depende de una decisión del dueño: si AgentForge puede publicar en los repositorios del usuario. `docs/antigravity-reference/gap-analysis.md` decía que no aplica |

## Lo que falta además de las fases

1. **Tracker.** Copiar `docs/tracker.html` a `docs/tracker.backup-<fecha>.html` antes de tocarlo. Añadir, solo en el bloque JSON, un hito `{ "id": "OC", "titulo": "Funciones tomadas de OpenChamber", "ficha": "plan/openchamber/README.md", "nota": "…", "tareas": [...] }` con `OC-00` (este plan) y `OC-01` a `OC-80` en `pendiente` (`OC-80` en `bloqueada`). En la `nota` de cada tarea: la fila, el grupo y el nombre de su archivo. Actualizar `actualizado` y `estado_actual`. Abrirlo en un navegador y comprobar que no hay errores de consola y que los recuentos cuadran.
2. **Este índice**, con las 80 fases y sin el apartado «por escribir».
3. **Resumen final** para el dueño: número de fases, orden, dependencias y riesgos.

## Riesgos que ya se conocen

- **Formatos sin medir con las CLIs reales** (gastan tokens; los comprueba el dueño): el plan de tareas de cada CLI (OC-16), los servidores MCP adicionales (OC-42) y las herramientas de notas (OC-33).
- **Turno auxiliar (OC-13):** gasta de la cuota del usuario. Nace apagado, y de él dependen títulos, objetivos, mensaje de commit, resumen y recorrido.
- **Memoria (Q21):** el mini chat (OC-62) es una segunda WebView, y Mermaid (OC-57) una biblioteca pesada; los dos se cargan solo al usarse.
- **Dependencias nuevas:** `mermaid` 12.3.0 (OC-57), `tauri-plugin-global-shortcut` 2.x (OC-62) y `cpal` 0.18.2 (OC-69). Ninguna otra fase añade dependencias.
- **Protocolo:** casi todas las fases de núcleo suben `PROTOCOL_VERSION` en 1. Si dos se hacen en paralelo, la segunda en fusionarse debe volver a subirlo tras el rebase.
- **Decisión pendiente del dueño:** push, pull y pull requests (OC-80).
