# Informe de H8

Cierre de Orquestar (fichas en [h8.md](h8.md)). **Espera tu revisión, junto con H5, H6 y H7:** H9 no ha empezado.

## Qué se puede usar

- **Directo u Orquestar** en el compositor. En Orquestar eliges qué CLIs pueden trabajar; sin elegir, todas las instaladas.
- **El orquestador delega por MCP** con `delegate_task` y termina su turno. Cuando acaban todas sus tareas, o falla una, AgentForge lo despierta con los resultados, marcados como datos y no como instrucciones.
- **Cada tarea es una conversación hija:** aparece debajo de su orquestador en la barra lateral. Su hilo es de solo lectura, con «Detener» y «Abrir en terminal». Sus peticiones de permiso llegan al Inbox con «Worker ·» delante.
- **Tarjeta de delegación** en el transcript del orquestador: estado, worktree, lo que comprobó AgentForge y lo que dice el worker, por separado.
- **Herramientas del orquestador:**
  - Para delegar y crear: `list_agents`, `delegate_task` (con raíces, worktree propio y dependencias) y `create_worktree`.
  - Para seguir las tareas: `get_task_status`, `get_task_tail`, `wait_for_task_output`, `wait_for_tasks` y `get_task_result`. Las esperas duran 120 s como mucho.
  - `cancel_task`.
  - `send_message_to_task` responde que no está disponible.
  - El worker solo recibe `submit_result`.

## Criterios de aceptación

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| Cualquiera de los cuatro orquesta a otro | **Cumple, en real** | claude → codex, codex → opencode, opencode → agy y agy → claude: el worker creó `hola.txt`, Git lo verificó y el orquestador despertó con los resultados. [Datos](h8-datos/orquestar-real.json) y [capturas](h8-capturas/). Host: las cuatro CLIs falsas orquestan |
| Dos workers escriben a la vez en dos worktrees, y un tercero espera por la misma carpeta | Cumple | Host y ventana: dos en worktrees en curso a la vez; en la carpeta, la cuarta en cola mientras escribe la tercera; los cuatro archivos verificados por Git donde tocaba |
| Reiniciar a mitad no pierde el despertar | Cumple | Host y ventana: matar el núcleo con el worker en marcha. Host: matarlo también durante el turno de despertar, y los resultados se entregan otra vez |
| El resultado separa hechos de lo declarado | Cumple | Hechos: Git, comandos vistos y fallos. Declarado: `submit_result`, o su último texto y que no lo llamó. En real, los cuatro orquestadores lo distinguieron al responder |
| Un worker no puede delegar, ni hacer push sin orden del usuario | **Cumple en parte** | Delegar: ni lo recibe ni el núcleo lo acepta, aunque use su token directamente (host). En real, Claude worker no lo encontró. Push: ver «Lo que no está comprobado» |

## Comprobado

| Qué | Resultado |
|---|---|
| Pasos locales de la CI | fmt y clippy limpios; tipos generados incluidos en el commit |
| Tests de Rust | 715 pasan, 1 falla y 6 están ignorados. El que falla es un test de tiempos de pty de `af-process`, intermitente: ver «Riesgos». Los 9 nuevos del host pasan, también con 2 hilos |
| Vitest | 69 pasan (7 nuevos) |
| Aceptación | 67 de 67 en la primera pasada. La segunda y la tercera fallaron con la máquina lenta, que tardaba entre 150 y 490 ms en crear un proceso. Con la máquina ya bien, al día siguiente, repetí solo lo que había fallado: 3 de 3, después de corregir una carrera de una prueba de H3 (abajo) |
| Comprobación real | Las cuatro parejas, y dos pruebas de los límites del worker. Claude con `claude-haiku-5-5` y tope de 0,10 USD por turno; OpenCode con un modelo gratuito |

## Lo que no está comprobado

- **El push con tarjeta, en real.** La regla `ask` de `git push` gana a una concesión tuya que permite `git *`: lo prueba el host. En real no llegó a actuar:
  - Con un mensaje que no decía «push», el worker se negó a hacerlo por su prompt.
  - Con un mensaje que lo decía, lo intentó **sin tarjeta**. Es lo que dice Q24 tal como lo implementé, pero el «push» venía del encargo que yo copié en el mensaje, no de una orden. Falló porque el repositorio temporal no tiene remoto.
- **La primera pareja real falló una vez:** Claude no pudo renovar su sesión porque otro proceso de Claude la estaba renovando. A la segunda funcionó.
- **Codex pidiendo permiso para una herramienta de AgentForge:** con `default_tools_approval_mode = "approve"` no pidió nada. Si una versión futura lo pidiera, el driver respondería con un error.
- **CI real:** sigue sin correr.

## Riesgos

- **Git muy lento en esta máquina.**
  - Medido: unos 0,7 s por llamada, y a veces un atasco de unos 60 s, con un `git` del núcleo esperando sin hacer nada.
  - Mientras lo medía, la app de Codex (ChatGPT.exe) lanzaba `git` sin parar.
  - No lo resolví. Para que las pruebas lo aguanten, las esperas de Orquestar en el host son de 90 s, y en la ventana de 90 s, más 4 minutos para la última tarea de la prueba de worktrees.
  - Los tests del host de H8 se verificaron también con 2 hilos.
- **Un test de tiempos de `af-process` (pty), de H1, es intermitente:** `continuous_bytes_without_newline_reset_idle_until_wall_timeout` espera huecos de menos de 200 ms. Solo pasó 2 de 3, también sin otra carga. No toqué ese crate.
- **Corregí una carrera de una prueba de H3:** «un turno termina con la ventana cerrada» usaba un turno de menos de 2 s. Si acababa antes de pedir el cierre, la ventana se cerraba sin preguntar. Ahora el turno dura unos 10 s.
- **El «push» del mensaje es un indicio:** si tu mensaje lo contiene por otro motivo, por ejemplo copiando el encargo, el worker no recibe la regla `ask`.
- **El token de Agy va en su entorno:** su perfil es de todas las conversaciones, así que su `mcp_config.json` no lleva token, y lo hereda el servidor. Los comandos que ejecute Agy también lo ven. Solo sirve para las herramientas de su propio papel.
- **`create_worktree`, la herramienta, todavía espera a Git dentro del núcleo,** porque devuelve la ruta. `delegate_task` ya no: responde enseguida y la tarea empieza cuando su worktree está listo.

## Decisiones que tomé

- Un worker es una conversación hija: reutiliza turnos, tarjetas, la cola de escritores, los snapshots y la TUI.
- Un orquestador y sus workers no se esperan por la carpeta, porque se bloquearían si el orquestador espera dentro de su turno. Dos workers sí se esperan.
- El fin de un worker no te avisa ni queda sin ver: lo recibe su orquestador, y es su turno el que te avisa.
- Los resultados constan como entregados cuando acaba el turno que los recibió. Si el núcleo se cierra antes, se vuelven a entregar.
- Al reiniciar, una tarea a medias vuelve a la cola y su worker continúa su sesión con el encargo de nuevo. No hay un estado «Interrumpida» propio.
