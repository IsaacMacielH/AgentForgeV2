# Carpetas y rutas

Una conversación puede trabajar en varias carpetas a la vez. La primera es su directorio de trabajo. Todas aparecen en la línea de debajo del cuadro de escribir, cada una con su estado de Git.

## Añadir una carpeta

- **«Añadir carpeta»**, en esa línea, abre el selector. No pide permiso: la eliges tú.
- **Escribir la ruta en el mensaje** también la añade, si existe. Por ejemplo: «mira también `D:\otro\proyecto`». En el hilo aparece una línea que lo dice, con un botón para quitarla si no querías añadirla.
- **Adjuntar un archivo** añade su carpeta (ver [Adjuntar archivos](adjuntos.md)).
- **Una ruta que aparezca en un archivo o en la respuesta del agente no se añade:** solo cuenta lo que escribes tú.

Las carpetas añadidas se recuerdan al cerrar y volver a abrir.

Para quitar una carpeta añadida, pulsa su ×. La primera no se puede quitar.

## Git

Junto a cada carpeta se ve si es un repositorio Git.

- **Con Git,** AgentForge guarda una instantánea antes de cada turno. Así sabe qué cambió el agente y lo muestra en «Cambios» (ver [Paneles](paneles.md)).
- **Sin Git,** todo funciona igual, salvo esas instantáneas: dice «sin Git, sin diff verificado» y ofrece **«git init»** para crear el repositorio.

## Escritores: una conversación a la vez por carpeta

Dos agentes no escriben a la vez en la misma carpeta. Si otra conversación ya está trabajando en ella, el turno espera en cola y la ventana te dice cuál está ocupándola. Al terminar la primera, empieza la segunda.

**«Usar un worktree»** desbloquea la espera: la conversación pasa a trabajar en una copia aparte del repositorio, en una rama propia, sin tocar la carpeta original. Empieza desde el último commit, así que no incluye los cambios sin confirmar.

En Orquestar, los workers pueden tener cada uno su worktree y trabajar a la vez (ver [Orquestar](orquestar.md)).
