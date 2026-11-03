# Inbox, avisos y cerrar la ventana

## El Inbox

Está arriba en la barra lateral, y reúne lo que te necesita de **las conversaciones que no estás mirando**: peticiones de permiso, turnos que terminaron sin que los vieras y fallos.

![El Inbox con una petición de otra conversación](capturas/07-inbox.png)

- Una petición se **permite** o **rechaza** desde el Inbox, sin abrir su conversación.
- Pulsar una entrada te lleva a su conversación.
- Un fallo o un turno terminado se quita con **«Marcar como visto»**.
- **Ctrl+J** salta a lo siguiente que te necesita.

En la barra lateral, cada conversación y cada espacio muestran su estado: trabajando, esperando tu decisión o con algo sin ver.

## Avisos del escritorio

Si la ventana no tiene el foco, o está cerrada, AgentForge avisa con una notificación de Windows cuando un turno termina, falla o pide permiso. Al pulsarla se abre la conversación.

Se apagan en **Ajustes → Avisos** («Avisos de escritorio»), y el sonido aparte.

## Cerrar la ventana

El **núcleo** de AgentForge es el que lleva las CLIs, y sigue en marcha aunque cierres la ventana. Si al cerrar hay trabajo en curso, te pregunta:

![Al cerrar con trabajo en curso](capturas/16-cerrar-la-ventana.png)

- **Seguir en segundo plano:** el trabajo continúa. Al volver a abrir la ventana, lo encuentras donde iba, y los avisos te dicen cuándo termina.
- **Detener todo:** detiene los turnos y las terminales.
- **Recordar mi elección** no vuelve a preguntar. «Volver a preguntar al cerrar», en la barra lateral, lo deshace.

**«Detener todo»**, en la barra lateral, detiene en cualquier momento todo lo que esté en marcha.
