# Primeros pasos

![La ventana al abrirla](capturas/01-inicio.png)

## Abrir una carpeta y escribir

1. La primera vez, pulsa **«+ Nueva conversación»** y elige la carpeta del proyecto.
2. Escribe en el cuadro de abajo y pulsa **Enter**. Mayús+Enter añade una línea.

No hay que decidir nada más antes de enviar: el agente y el modo tienen valores predeterminados. Mientras trabaja, el botón de enviar pasa a «Detener».

## Otra conversación en el mismo proyecto

- **Desde el proyecto:** pasa el ratón por su nombre en la barra lateral y pulsa el **«+»** que aparece. Abre siempre una conversación nueva en esa carpeta, sin volver a elegirla.
- **Desde «+ Nueva conversación»:** con proyectos ya abiertos, te deja elegir uno de la lista (el más reciente primero) o **«Elegir otra carpeta…»**. «Volver» regresa a la conversación en la que estabas.

## La barra lateral

- **Título y atajos.** «AgentForge», con los botones **«Mostrar u ocultar la barra lateral»** (Ctrl + B) y **«Buscar»** (Ctrl + K), queda siempre arriba a la izquierda. Ocultar la barra deja ese título a la vista y el chat pasa a ocupar todo el ancho; el título de la conversación y sus botones (Abrir en terminal, Terminal, Cambios, Archivos, Navegador) suben entonces a la misma fila que «AgentForge», a su derecha. Si la ventana es muy estrecha, esos botones se desplazan en vez de bajar de línea.
- **Buscador (Ctrl + K, o «Buscar»).** Abre una ventana, centrada sobre el área del chat (nunca tapa la barra lateral), con cuatro modos que eliges en la píldora de la izquierda: **Conversaciones** (por defecto), **Proyectos**, **Archivos** y **Comandos**. También se cambia escribiendo un prefijo: `>` o `comandos:`, `archivos:`, `conversaciones:`, `proyectos:` (valen también `commands:`, `files:`, `conversations:` y `projects:`). Con el cuadro vacío, Retroceso vuelve a Conversaciones. Busca sin importar mayúsculas ni acentos; las flechas ↑ y ↓ se mueven por la lista (dan la vuelta), **Enter** abre y **Escape** cierra.
  - **Conversaciones:** título, proyecto y antigüedad; el botón de filtro (tres líneas) ordena por última actividad o título y filtra (solo sin ver, solo las que te necesitan, ocultar workers). Se recuerda.
  - **Proyectos:** Enter empieza una conversación nueva en el proyecto.
  - **Archivos:** busca por nombre o ruta en las carpetas de la conversación abierta (salta `.git`, `node_modules`, `target`, `dist`, `build` y carpetas ocultas; hasta 5000 archivos) y Enter lo abre en el panel de archivos.
  - **Comandos:** nueva conversación, ajustes, mostrar u ocultar la barra, abrir terminal, marcar todo como visto…, con su atajo a la derecha.
- **Proyectos.** Pasa el ratón por la cabecera y pulsa la flecha (o el título) para plegar toda la lista; plegada, la flecha se ve siempre. **«Crear nuevo proyecto»** (la carpeta con «+») abre el selector de carpetas y empieza una conversación en ella.
- **Opciones de vista** (el icono de filtro). Agrupa por **Proyecto**, **Estado** o **Ninguno** (con Estado o Ninguno la cabecera pasa a «Conversaciones»), ordena por última actividad o por título, filtra (solo sin ver, solo las que te necesitan, ocultar workers) y **«Marcar todo como visto»**. Se recuerda entre sesiones.

El agente y el modelo se cambian en el propio chat, antes del primer mensaje. Dónde se ejecuta cada CLI (Windows o WSL) está en **Ajustes → Proveedores**.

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
