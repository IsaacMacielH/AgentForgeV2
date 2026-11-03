# Directo y Orquestar

El botón «Directo ▾» del cuadro de escribir elige cómo se trabaja en la conversación:

![Directo u Orquestar](capturas/05-directo-u-orquestar.png)

- **Directo:** la CLI trabaja sola en esta conversación. Es lo normal.
- **Orquestar:** la CLI de la conversación, el **orquestador**, reparte el trabajo en tareas para otras CLIs, los **workers**, y recibe sus resultados. Debajo eliges qué CLIs pueden trabajar. Si no eliges ninguna, valen todas las instaladas.

Cualquiera de las cuatro CLIs puede ser orquestador, y cualquiera puede ser worker.

## Cómo va un encargo

1. Le pides al orquestador algo grande: «añade tests a los tres módulos, uno por worker».
2. El orquestador crea las tareas y termina su turno. Cada tarea aparece en su hilo como una **tarjeta de delegación**, con su estado: espera a otra tarea, en cola, trabajando, terminada, falló o cancelada.
3. Cada worker trabaja en su propia conversación, que aparece **debajo del orquestador** en la barra lateral. Su hilo es de solo lectura: lo lleva el orquestador. Puedes detenerlo o abrirlo en la terminal.
4. Las peticiones de permiso de los workers llegan a tus tarjetas y al Inbox, con «Worker ·» delante.
5. Cuando terminan todas las tareas, o falla una, AgentForge **despierta al orquestador** con los resultados, y él sigue.

## Lo que comprobó AgentForge y lo que dice el worker

La tarjeta de cada tarea separa dos cosas:

- **Lo comprobado:** lo que AgentForge verificó por su cuenta. Por ejemplo, qué archivos cambiaron según Git, qué comandos ejecutó el worker y si falló.
- **Lo que dice el worker:** su resumen. Es lo que él cuenta, no algo verificado.

Al orquestador le llegan las dos partes marcadas así, como datos y no como órdenes.

## Carpetas y worktrees

- Un worker puede trabajar en la carpeta de la conversación o en un **worktree propio**. Con worktrees, varios workers escriben a la vez sin pisarse.
- En la misma carpeta, los workers se esperan entre sí, como dos conversaciones cualesquiera. El orquestador y sus workers no se esperan entre ellos.

## Límites de los workers

- Un worker **no puede delegar** a su vez.
- **No hace `git push`** sin preguntarte, salvo que tu mensaje al orquestador diga «push».
- Si cierras AgentForge a mitad, al volver las tareas a medias siguen donde estaban, y el orquestador recibe los resultados igualmente.
