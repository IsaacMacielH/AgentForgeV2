# Directo y Orquestar

Hay una tercera forma, Anthill: mira [Anthill](anthill.md).

El botón «Directo ▾» del cuadro de escribir elige cómo se trabaja en la conversación:

![Directo u Orquestar](capturas/05-directo-u-orquestar.png)

- **Directo:** la CLI trabaja sola en esta conversación. Es lo normal.
- **Orquestar:** la CLI de la conversación, el **orquestador**, reparte el trabajo en tareas para otros agentes, los **workers**, y recibe sus resultados. Debajo, en **Equipo**, eliges qué roles pueden trabajar y con qué modelos. El botón dice cuántos: «Orquestar · 3 roles».

Cualquiera de los cinco proveedores puede ser orquestador, y cualquiera puede ser worker.

Mientras orquesta, el orquestador **solo reparte trabajo a los workers de AgentForge**. No tienes que decirle cómo: pídeselo con tus palabras («mándaselo a un worker», «que lo haga otro agente»). Los subagentes propios de su CLI quedan apagados: Claude, Codex y OpenCode se lanzan sin ellos, y Openference usa `af-agent`, que no tiene. A Agy solo se le pide, porque AgentForge no puede quitarle nada. En Directo, cada CLI sigue usando los suyos.

## Roles

Un **rol** es un tipo de worker: Frontend, Backend, QA… Se crean en **Ajustes → Roles** (o con «Editar roles» desde el Equipo) y valen para todos los proyectos. Cada uno tiene:

- **Nombre** y **Cuándo usarlo:** el orquestador lee esa frase para decidir a quién encargar cada cosa.
- **CLI** y **modelos por defecto.** Con «Cualquier modelo», el orquestador elige, también los más caros. Si marcas algunos, solo puede usar esos, y si no pide ninguno usa el primero marcado, no el predeterminado de la CLI.
- **Permisos:** como mucho, el modo que elijas. Un worker nunca tiene más permisos que la conversación que lo delega.
- **Instrucciones:** van delante de cada encargo de ese rol. Las reglas de abajo («Límites de los workers») se aplican igual.

Arriba de la lista, **Orquestador** guarda lo que quieres decirle a todo orquestador, como «planifica y reparte; no escribas código tú mismo».

La primera vez hay un rol **General** por CLI, con cualquier modelo: es lo que había antes de los roles. Puedes editarlos, limitarlos o borrarlos.

## El equipo de cada proyecto

En el Equipo, cada rol tiene su casilla y, a la derecha, sus modelos. Al pulsar los modelos se despliegan para marcar los que puede usar **en esta conversación**; los cambios no tocan el rol en Ajustes.

- Lo que eliges en una conversación queda como el equipo de su proyecto: las conversaciones nuevas del proyecto empiezan con él. Las que ya existían no cambian.
- Un rol nuevo entra encendido en todos los proyectos. Apágalo donde no lo quieras.
- No se puede apagar el último rol que trabaja: el orquestador se quedaría sin nadie.
- Si el orquestador pide un modelo que no está marcado, AgentForge se lo rechaza y le dice cuáles puede usar.

## Cómo va un encargo

1. Le pides al orquestador algo grande: «añade tests a los tres módulos, uno por worker».
2. El orquestador crea las tareas y termina su turno. Cada tarea aparece en su hilo como una **tarjeta de delegación**, con su estado: espera a otra tarea, en cola, trabajando, terminada, falló o cancelada.
3. Cada worker trabaja en su propia conversación, que aparece **debajo del orquestador** en la barra lateral, con el nombre de su rol. La tarjeta de delegación también lo muestra. Su hilo es de solo lectura: lo lleva el orquestador. Puedes detenerlo o abrirlo en la terminal.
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
