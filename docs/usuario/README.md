# AgentForge V2: guía de uso

AgentForge V2 es un entorno de escritorio para Windows en el que trabajas con las CLIs de agentes que ya tienes instaladas: Claude Code, Codex, OpenCode y Agy. También puedes usar Openference por su API, con `af-agent`, el agente propio que viaja con AgentForge. Abres una carpeta, escribes, y el proveedor que elijas trabaja en ella. Tú decides qué puede hacer sin preguntarte.

![La ventana con una conversación](capturas/03-conversacion.png)

## Contenido

1. [Instalar, actualizar y desinstalar](instalar.md)
2. [Primeros pasos](primeros-pasos.md): abrir una carpeta, escribir, elegir agente y modelo.
3. [Carpetas y rutas](carpetas.md): varias carpetas en una conversación, Git y worktrees.
4. [Adjuntar archivos](adjuntos.md): imágenes, PDF y texto en un mensaje.
5. [Permisos](permisos.md): los modos, las tarjetas y las concesiones.
6. [Directo y Orquestar](orquestar.md): una CLI sola, o repartiendo el trabajo entre varias.
7. [Anthill](anthill.md): varios agentes a la vez que se coordinan en un tablero.
8. [Paneles](paneles.md): terminal, la TUI de cada CLI, cambios, archivos y navegador.
9. [Inbox, avisos y cerrar la ventana](inbox.md)
10. [Las CLIs](clis.md): qué controla AgentForge en cada una.
11. [Cuando algo falla](errores.md)

## Lo esencial

- **Nada de esto sustituye a V1:** las dos conviven. V2 guarda sus datos en `%LOCALAPPDATA%\AgentForgeV2` y no toca los de V1.
- **El núcleo sigue trabajando con la ventana cerrada.** Al cerrarla con trabajo en curso, te pregunta si seguir o detenerlo todo.
- **AgentForge nunca inicia sesión por ti** en una CLI: si hace falta, te dice qué ejecutar.
- **Lo que no es una barrera, se dice.** Cada modo explica qué cumple cada CLI y qué depende solo de lo que se le pide (ver [Las CLIs](clis.md)).
