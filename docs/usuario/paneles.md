# Paneles

Los botones de la cabecera de la conversación abren paneles junto al chat: **Abrir en terminal**, **Terminal**, **Cambios**, **Archivos** y **Navegador**.

Cada panel se puede mover arrastrando su pestaña, dividir o cerrar. La disposición se recuerda por espacio. Dos paneles en la misma zona quedan como pestañas.

## Terminal

Una terminal normal en la carpeta de la conversación (PowerShell). Es tuya: lo que ejecutes no pasa por los permisos de AgentForge.

![Una terminal junto al chat](capturas/08-terminal.png)

Si el proceso termina, el panel lo dice y ofrece «Abrir otra».

## Abrir en terminal: la interfaz propia de cada CLI

**«Abrir en terminal»** abre la propia CLI en una terminal, en **esta misma conversación**: retoma la sesión que llevaba el chat. Sirve para usar algo que solo tiene la interfaz de la CLI.

- Es una terminal normal bajo tu autoridad: sin los permisos ni los presupuestos de AgentForge.
- Solo se puede abrir si la conversación no tiene un turno en curso. Si lo tiene, te ofrece detenerlo.
- Lo que hagas allí sigue en la misma sesión: al volver al chat, la CLI lo recuerda.

## Cambios

El diff de lo que cambió en las carpetas de la conversación. Con Git, sale de las instantáneas que AgentForge guarda antes de cada turno. Sin Git, no hay diff verificado.

## Archivos

Un visor de las carpetas de la conversación: navega y lee archivos sin salir de AgentForge. No edita.

![El visor de archivos](capturas/09-archivos.png)

## Navegador

Un navegador dentro de la ventana, con su propio perfil: ni el de la interfaz ni el de tu Edge. Tiene dirección, atrás, adelante y recargar, y muestra cuánta memoria usa. Cada panel es una pestaña: abre otro para tener dos.

![El navegador con una página local](capturas/10-navegador.png)

**Los agentes de este espacio pueden usarlo** mientras está abierto: navegar, leer la página, pulsar, escribir y capturar la pantalla. Actúan en la pestaña que se ve.

- `localhost` y `127.0.0.1` no preguntan: son tus servidores de desarrollo.
- **Cualquier otro dominio muestra una tarjeta** la primera vez. «Permitir y recordar» guarda ese dominio.
- Leer y capturar cuentan como lectura; pulsar y escribir, como escritura, y siguen el modo de la conversación.
- **Los agentes no escriben credenciales:** se niegan en campos de contraseña, de tarjeta o de códigos de un solo uso.
- Lo que lee un agente en una página le llega marcado como dato, no como órdenes.

Con un menú o un diálogo abierto encima, la página se oculta un momento y vuelve al cerrarlo.
