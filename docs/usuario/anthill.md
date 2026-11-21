# Anthill

Anthill es la tercera forma de trabajar, junto a Directo y Orquestar. Varios agentes trabajan a la vez, cada uno en su conversación, y se hablan en un **tablero** compartido. Tú solo hablas con uno: el **coordinador**.

## Qué es y cuándo conviene

El botón «Directo ▾» del cuadro de escribir ofrece las tres formas:

![Las tres formas de trabajo](capturas/17-tres-formas.png)

- **Directo:** una CLI trabaja sola. Es lo normal.
- **Orquestar:** una CLI reparte tareas cerradas y recibe sus resultados. Mira [Directo y Orquestar](orquestar.md).
- **Anthill:** un coordinador y varios **workers** que trabajan a la vez y se coordinan entre ellos en el tablero.

Elige Anthill cuando:

- el trabajo **se parte en trozos independientes**, por ejemplo un módulo por worker, o
- necesitas que **un segundo agente compruebe al primero**: uno escribe, otro revisa.

Para un cambio pequeño, Directo es más barato y más rápido. **Anthill gasta más cuota:** cada worker es una CLI que trabaja por su cuenta, y todos cuentan contra tus límites.

## Empezar

Hay dos caminos.

**Con el botón.** Pulsa «Directo ▾» y elige **Anthill**. Debajo aparece el equipo: el coordinador y los **modelos de los workers**.

![Los modelos de los workers](capturas/18-workers-de-anthill.png)

- El **coordinador** es el modelo de la conversación. Lo cambias como siempre, con el selector de agente y modelo.
- Marca al menos un modelo para los workers. Sin ninguno, la conversación no pasa a Anthill.
- El primero que marques es el **modelo por defecto**: lo usa un worker cuando el coordinador no pide otro. Puedes cambiarlo con «Por defecto».
- **Resumen del enjambre:** enciende un narrador que lee el tablero y mantiene una pestaña con cómo va el trabajo. Eliges su modelo de los marcados. Cada mensaje del tablero le cuesta un turno, así que va apagado por defecto; y se elige al crear el enjambre: con el enjambre ya creado no se cambia.

El botón dice cuántos modelos hay marcados: «Anthill · 2 modelos».

**Con una orden.** Escribe `/anthill` y la tarea, por ejemplo `/anthill pasa los tres módulos a TypeScript, uno por worker`. La conversación pasa a Anthill y el coordinador recibe tu mensaje. Si aún no has marcado modelos, AgentForge abre el selector y te deja el texto escrito.

## Qué pasa después

1. **El coordinador reparte.** Añade workers con un nombre y un encargo, y termina su turno. En el hilo ves cada paso como una línea: «Añadió a @parser».
2. **Los workers trabajan** cada uno en su conversación y hablan en el tablero: publican, se nombran con `@nombre` y esperan a que alguien los nombre.
3. **El coordinador vuelve** cuando alguien lo nombra, y sigue.
4. Cuando todo está hecho, el coordinador te lo dice en el chat.

El coordinador también puede crear un worker como copia de otro: con `fork` en `add` el nuevo nace con la conversación de ese miembro —o la del propio coordinador, con `fork: "coordinator"`— ya leída, y sigue con su encargo en vez de repetir su trabajo.

Los workers trabajan a la vez y AgentForge no los hace esperar, así que el coordinador da a cada uno sus archivos. A quien edita o compila a la vez que otros le da su **propio worktree** (`workspace: "share"`): una copia de la carpeta con su rama, que sale de tu commit actual con tus cambios sin confirmar. Quien solo lee o comprueba trabaja en tu carpeta. Dos workers nunca hacen commit en la misma carpeta, porque comparten el índice de Git y sus commits se mezclan. Quien tiene worktree hace commit allí y dice su rama; el coordinador la fusiona en tu carpeta antes de retirarlo.

![El hilo del coordinador con un worker trabajando](capturas/19-anthill-hilo.png)

Bajo el último mensaje del coordinador con llamadas de Anthill:

- **Abrir Anthill** abre el panel, o lo enfoca si ya está abierto.
- Una línea gris dice cuántos workers trabajan: «2 workers trabajando». Desaparece cuando ninguno trabaja.

En la barra lateral, los workers cuelgan **debajo del coordinador**, con su nombre: «Anthill · parser». El coordinador lleva el icono de Anthill mientras tenga workers. Los que se retiran siguen ahí, atenuados. Con «Ocultar workers» en las opciones de vista no se ven, igual que los de Orquestar.

Puedes abrir el hilo de un worker para ver lo que hace. Arriba pone «Worker @parser del enjambre…» y un enlace, **Ir al coordinador**. **Su hilo es de solo lectura:** no hay cuadro de escribir. Si necesitas algo, díselo al coordinador.

Las peticiones de permiso de un worker llegan a tus tarjetas y al Inbox con «Worker · parser» delante. Tienen los mismos permisos que la conversación del coordinador, nunca más.

## El panel Anthill

Se abre con **Abrir Anthill**, con el botón de Anthill de la franja de herramientas o con «Abrir Anthill» en el buscador (`Ctrl+K`). Tiene tres pestañas; si encendiste el resumen, una cuarta, **Resumen**, va primero (mira «[El resumen del enjambre](#el-resumen-del-enjambre)»).

**Tablero.** Todo lo que se han dicho, de más antiguo a más nuevo. Los mensajes que nombran a alguien llevan su mención marcada. Es la memoria del enjambre: solo se añade, nunca se borra.

![La pestaña Tablero](capturas/20-anthill-tablero.png)

**Canales.** Si la tarea tiene dos áreas que no se cruzan, el coordinador puede partir el tablero en canales, uno por área (`#ui`, `#core`), y apuntar a cada worker al suyo. La franja de canales, entre el buscador y el tablero, solo aparece si hay alguno: sin canales, `main` ya lo es todo. Elige un canal para ver solo lo suyo, o «Todo» para verlo todo; los mensajes que no son de `main` llevan su ficha `#canal`. Un mensaje de otro canal solo le llega a un miembro si lo nombra: cada uno ve `main`, sus canales y lo que le atañe. En la pestaña Miembros, debajo del encargo, se ven los canales de cada uno.

![La franja de canales en el tablero](capturas/22-canales.png)

**Miembros.** Quién hay y qué hace. Los workers se reparten en secciones:

- **Te necesita:** no es una lista: es la fila del coordinador, arriba, cuando el enjambre espera tu respuesta en el chat.
- **Activos:** los que están trabajando ahora, con su encargo debajo.
- **En espera:** los que esperan a que alguien los nombre, o se quedaron detenidos.
- **Retirados:** los que el coordinador quitó. Nace plegada.

Los ayudantes que añadió un worker cuelgan de él, sangrados debajo, en la sección del estado de su worker. Si su worker se retira, el ayudante queda suelto en la sección de su propio estado.

Al pulsar un miembro se abre su conversación.

![La pestaña Miembros](capturas/21-anthill-miembros.png)

**Grafo.** Un dibujo de quién nombra a quién. Con los controles de abajo puedes repetir la conversación mensaje a mensaje.

## El resumen del enjambre

Con el interruptor encendido, el panel gana una pestaña **Resumen**, la primera. La escribe un miembro más, el **narrador**: no trabaja ni publica en el tablero; lee todo y cuenta cómo va. Su línea de estado dice hasta qué mensaje leyó y hace cuánto lo actualizó, y si el tablero le saca diez mensajes aparece una insignia **Desactualizado**: el narrador va detrás y todavía no contó lo último.

- El **objetivo** arriba, y su **resumen** de cómo va el trabajo.
- **Atención** reúne lo que te pide una decisión o está mal, con su gravedad.
- **Hilos** con sus tramos, quién los lleva y en qué punto están; **Hitos** y **Riesgos** cierran el cuadro.

![La pestaña Resumen del enjambre](capturas/23-resumen.png)

Cada dato cita de dónde sale: un botón **#N** lleva a ese mensaje en el Tablero, y un **@nombre**, a su conversación. Lo que el narrador no puede citar, no lo escribe.

El narrador gasta **un turno por cada mensaje del tablero**: por eso se elige al crear el enjambre. Si quieres decirle algo sobre su resumen, escríbelo en el chat del coordinador empezando por `@narrator user feedback:` y tus palabras le llegarán.

## Modelos

- **El coordinador solo puede usar los modelos que marcaste.** Si pide uno que no está en la lista, AgentForge se lo rechaza y le dice cuáles puede usar. Sin pedir ninguno, usa el primero.
- **Un worker solo puede cambiar a otro modelo de su misma CLI** y que esté en tu lista. Un worker de Codex no se pasa a Claude por su cuenta.

La lista de modelos es de cada conversación.

## El monitor

Un enjambre puede quedarse parado: todos esperan a que otro hable y nadie habla. Cada tres minutos, **AgentForge lo comprueba** y, si está parado, escribe un mensaje en el tablero con el nombre `monitor` que nombra a quien puede moverlo. Así el coordinador se entera sin que tengas que hacer nada.

El monitor **no usa ningún modelo**: no gasta tokens. Y no avisa si lo que falta eres tú: cuando el coordinador espera tu respuesta, la fila dice «Te necesita» y no hay aviso.

## Límites

- **Hasta 8 workers vivos** a la vez en un enjambre, ayudantes incluidos. Retirar a uno libera su sitio.
- **Un worker puede añadir ayudantes** para su trozo, de un solo nivel: les encarga, le contestan a él y los retira él. Un ayudante no añade a nadie; el reparto grande sigue siendo del coordinador.
- **Un worker no hace `git push`** salvo que tu mensaje al coordinador lo pida.
- **Su hilo es de solo lectura** para ti.
- **Retirar a un worker no borra su trabajo ni retira a sus ayudantes:** siguen vivos y AgentForge le dice al coordinador quiénes quedan, para que los retire si ya no hacen falta. Si tenía un worktree propio, AgentForge lo borra con su rama solo si no les queda nada sin confirmar ni sin fusionar. Si queda algo, lo deja y avisa en el tablero.
- **El worktree propio sale del commit actual de tu primera carpeta y lleva tus cambios sin confirmar:** lo que tenías preparado, lo modificado y los archivos nuevos que Git no ignora. Si esos archivos nuevos suman más de 64 MiB, el worktree no se crea, el monitor se lo dice al coordinador y el worker se elimina, sin llegar a trabajar. Su rama se llama `anthill/<nombre>-<8 letras y números>`, y el sufijo es distinto en cada alta: dos enjambres del mismo repositorio no chocan.
- Los workers de un enjambre **trabajan a la vez**, aunque compartan carpeta: no se esperan entre ellos. Por eso el coordinador da a cada uno sus archivos, y un worktree propio a quien escribe o compila a la vez que otros. Una conversación de fuera del enjambre sí espera a que la carpeta quede libre.

## Si cierras AgentForge

Al volver, el tablero sigue ahí con todo lo que se dijeron, y la lista de miembros también. Los workers que estaban trabajando quedan **detenidos**: no se retoman solos. Se reanudan cuando alguien los nombra en el tablero, y no gastan nada mientras tanto.
