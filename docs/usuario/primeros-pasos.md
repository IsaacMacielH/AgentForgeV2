# Primeros pasos

![La ventana al abrirla](capturas/01-inicio.png)

## Abrir una carpeta y escribir

1. Pulsa **«+ Nueva conversación»** en la barra lateral, o «Abrir carpeta» en el centro, y elige la carpeta del proyecto.
2. Escribe en el cuadro de abajo y pulsa **Enter**. Mayús+Enter añade una línea.

No hay que decidir nada más antes de enviar: el agente y el modo tienen valores predeterminados. Mientras trabaja, el botón de enviar pasa a «Detener».

![Una conversación](capturas/03-conversacion.png)

En el hilo ves el texto del agente y su **actividad**: cada herramienta que usa (leer, escribir, ejecutar) aparece plegada, y al desplegarla ves qué hizo y qué obtuvo.

## Si la carpeta trae su propia configuración

Si el repositorio tiene configuración para las CLIs (hooks, servidores MCP o ajustes en `.claude/`), AgentForge no la carga sin preguntarte, porque podría ejecutar programas.

![El aviso de configuración del repositorio](capturas/02-carpeta-con-configuracion.png)

- **Cargar** la usa a partir del siguiente turno.
- **No cargar** se recuerda para esa carpeta, también en otras conversaciones.
- Puedes trabajar sin responder: mientras tanto no se carga. Después, «Cargar su configuración», debajo del cuadro, la carga.

Las instrucciones (`CLAUDE.md`, `AGENTS.md`) sí llegan al agente, porque son texto y no ejecutan nada.

## Elegir agente y modelo

El botón con el nombre del agente, junto al cuadro de escribir, abre el selector:

![El selector de agente](capturas/04-elegir-agente.png)

- Cada CLI aparece con su estado: disponible, sin comprobar, sin sesión o sin instalar.
- Debajo, sus modelos y sus límites de uso, si la CLI los informa.
- Puedes marcar modelos como **favoritos** y guardar combinaciones como **presets**.
- «Comprobar de nuevo» vuelve a buscar las CLIs instaladas.

Cambiar de agente se hace entre turnos, no a mitad de uno.

## Elegir el modo de permisos

El desplegable de la derecha del cuadro elige qué puede hacer el agente sin preguntarte. El predeterminado es **Preguntar**. Los modos se explican en [Permisos](permisos.md).

## Dos conversaciones en la misma carpeta

Dos agentes no escriben a la vez en la misma carpeta. Si una conversación ya está trabajando allí, la segunda **espera en cola** y te dice por qué. Si no quieres esperar, «Usar un worktree» le da una copia de trabajo aparte, desde el último commit (ver [Carpetas](carpetas.md)).
