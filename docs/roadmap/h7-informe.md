# Informe de H7

Cierre del Inbox y la atención (fichas en [h7.md](h7.md)). **Espera tu revisión, junto con H5 y H6:** H8 no ha empezado.

## Qué se puede usar

- **Inbox** arriba en la barra lateral, solo cuando hay algo: peticiones, fallos y turnos terminados sin ver, con su número. Una petición se permite o se rechaza desde ahí, sin abrir la conversación. Lo demás se abre o se marca como visto.
- **Estados** en cada conversación y en cada espacio, con el peor de sus conversaciones: te necesita, falló, terminó sin ver, trabajando, en reposo y desconocido.
- **`Ctrl+J`** salta a lo siguiente del Inbox y da la vuelta.
- **Avisos de escritorio** de Windows con la ventana sin foco o cerrada. Pulsarlo te lleva a esa conversación: si la ventana está abierta, se pone delante; si no, se abre. Se apagan en Ajustes, y el sonido es opcional.

## Criterios de aceptación

Datos: [avisos-real.json](h7-datos/avisos-real.json).

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| Todo lo que te necesita aparece en el Inbox y se resuelve desde allí | Cumple | Aceptación: permitir y rechazar desde el Inbox, con otra conversación abierta. Fallos y terminados, abrir y marcar como visto |
| `done` persiste hasta verse | Cumple | Aceptación, cerrando la ventana y volviendo a abrirla. Host: sobrevive a reiniciar el núcleo |
| Con la ventana cerrada, un aviso de escritorio lleva a la petición | **Cumple, sin pulsar con el ratón** | Con el núcleo solo, una petición dio **1 aviso real** en el historial de avisos de Windows, con el enlace de su conversación. Abrir ese enlace por el protocolo registrado, como hace Windows al pulsarlo, abrió la ventana con la tarjeta. [Captura](h7-capturas/enlace-del-aviso.png) |

## Comprobado

| Qué | Resultado |
|---|---|
| Pasos locales de la CI | fmt y clippy limpios; tipos generados incluidos en el commit |
| Tests de Rust | 695 pasan, 0 fallan, 6 ignorados |
| Vitest | 62 pasan |
| Aceptación | 63 pasan, tres pasadas seguidas. Incluye todo H5 y H6 |
| Aviso real de Windows | 1 en el historial, con su enlace, y registro borrado al terminar |

## Lo que no está comprobado

- **Pulsar el aviso con el ratón:** comprobé el aviso en el historial y el enlace por el protocolo, pero no lo vi en pantalla ni lo pulsé.
- **El sonido:** solo cambia el XML del aviso, con test. No lo escuché.
- **Varias ventanas a la vez:** el núcleo lo admite, pero solo se probó con una ventana y con clientes de test.
- **Peticiones de Codex u OpenCode reales en el Inbox:** pasan por el mismo camino que las de Claude, pero solo se probó con `fake-agent`.
- **CI real:** sigue sin correr.

## Riesgos

- **Fallo mío durante el cierre, ya corregido:** las pruebas de aceptación de H5 y H6 no apagaban los avisos, así que en las tres pasadas mostraron avisos reales en tu escritorio, quedaron 3 en su historial, y volvieron a registrar el protocolo. Lo borré y ahora el arnés de pruebas los apaga en todos los entornos.
- **Registro en tu usuario:** el primer aviso real escribe `HKCU\Software\Classes\agentforge` y `HKCU\Software\Classes\AppUserModelId\AgentForge.App`, apuntando al `af-app.exe` que está junto al núcleo. Si mueves la app, se reescribe al siguiente arranque. **La prueba lo borró al terminar.**
- **Abrir la ventana marca como vista la conversación más reciente,** porque es la que se selecciona. Si es la que terminó, sale del Inbox sin que la elijas.
- **Un aviso por conversación cada 3 s como mucho:** varias peticiones seguidas avisan una vez.
- **El enlace viene de fuera:** solo acepta un identificador y solo selecciona una conversación existente. Uno desconocido abre la ventana sin más.

## Decisiones que tomé

- «Mirar» es tenerla seleccionada con la ventana con foco. Escribir en ella también cuenta como haberla visto, y cancelar no deja nada sin ver.
- Avisa el núcleo, no la ventana: es lo único vivo con ella cerrada. Así hay un solo camino, con la ventana abierta o cerrada.
- `unknown` (el núcleo se cerró a mitad) se muestra pero no entra en el Inbox: no hay nada que resolver.
