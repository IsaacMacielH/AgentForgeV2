# Permisos

Dos cosas deciden qué hace un agente sin preguntarte: el **modo** de la conversación y tus **concesiones**.

## Los modos

Se eligen en el desplegable de la derecha del cuadro de escribir, en cada conversación.

| Modo | Qué hace |
|---|---|
| **Solo lectura** | Planifica y lee. No escribe ni ejecuta |
| **Preguntar** (predeterminado) | Pregunta antes de escribir o de ejecutar un comando que no sea trivial |
| **Aceptar ediciones** | Edita en sus carpetas sin preguntar. Pregunta fuera de ellas y antes de ejecutar comandos |
| **Automático** | Decide el clasificador de la CLI, sin tarjetas. Tus reglas de rechazo siguen valiendo. Solo en las CLIs que lo tienen |
| **Acceso total** | Sin preguntas y sin barreras de la CLI. Pide confirmación en cada conversación y nunca queda como predeterminado |

![La confirmación de Acceso total](capturas/12-acceso-total.png)

**No todas las CLIs cumplen cada modo igual.** Lo que en una CLI es una barrera, en otra puede ser solo una instrucción en el prompt. En el selector y en Ajustes, lo que la CLI no hace cumplir sale en naranja. El detalle, en [Las CLIs](clis.md).

## Las tarjetas

Cuando el agente quiere hacer algo que el modo no permite sin preguntar, aparece una tarjeta con la acción y su motivo, en una frase:

![Una tarjeta de permiso](capturas/06-tarjeta-de-permiso.png)

- **Permitir:** solo esta vez.
- **Permitir y recordar…:** en **esta conversación** o **siempre**. Crea una concesión: la próxima vez no pregunta. Algunas acciones no se pueden recordar, como escribir en un archivo de credenciales, y la tarjeta dice por qué.
- **Rechazar:** el agente no lo hace.
- **Decir qué hacer:** rechaza y le escribes qué prefieres que haga.

Si llegan varias a la vez, puedes **permitir todas** o **rechazar todas** de una vez.

La tarjeta espera lo que haga falta. Si la CLI deja de esperar, la conversación queda «esperando decisión» y, al responder, sigue donde estaba.

## Las concesiones

Lo que recuerdas desde una tarjeta, y lo que añadas a mano, está en **Ajustes → Concesiones**:

![Ajustes](capturas/13-ajustes.png)

- Cada concesión **permite** o **rechaza** un comando, una herramienta, leer de una ruta o escribir en ella.
- Las que vienen de una tarjeta valen para esa conversación o para todas, según elegiste. Las que añades a mano en Ajustes valen para todas.
- **Un rechazo gana a un permiso.** Por ejemplo, «rechazar `git push *`» vale aunque hayas permitido `git *`.
- Una concesión se quita con su botón.

## Lo que nunca hace sola

- **Iniciar sesión en una CLI.** Te dice qué ejecutar.
- **Escribir credenciales en el navegador.** Los agentes no escriben en campos de contraseña ni de tarjeta.
- **Crear una concesión por algo que diga una web o un archivo.** Lo que lee el agente es dato, no órdenes. Aun así, un texto malicioso puede intentar convencer al agente: por eso las tarjetas siguen preguntando.
