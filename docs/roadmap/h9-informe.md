# Informe de H9

Cierre del navegador (fichas en [h9.md](h9.md)). **Espera tu revisión, junto con H5, H6, H7 y H8.** Lo siguiente es H9.5, correcciones generales.

## Qué se puede usar

- **Botón «Navegador»** en la cabecera: abre un panel al lado del chat, con dirección, atrás, adelante y recargar. Cada panel es una pestaña. Abrir otro lo apila en la misma hoja, y se mueve y se cierra como cualquier panel.
- **La barra de direcciones** añade `http://` a lo local y `https://` a lo demás. No abre `file:` ni otras direcciones que no sean web.
- **Perfil propio** en `data_dir\navegador`: ni el de la interfaz ni el de tu Edge. Cada panel recuerda su dirección en el diseño del espacio.
- **Las pestañas que no se ven se suspenden.** El panel muestra la memoria de todo el navegador, porque sus pestañas comparten procesos.
- **Los agentes lo usan por MCP** con `browser_navigate`, `browser_read`, `browser_click`, `browser_type` y `browser_screenshot`. Solo las reciben las conversaciones de un espacio con un panel de navegador abierto, y actúan sobre la pestaña activa de ese espacio.
- **Permisos por dominio:**
  - `localhost`, `127.0.0.1`, `::1` y `*.localhost` no preguntan.
  - Otro dominio muestra la tarjeta «quiere abrir example.com en el navegador». «Recordar» guarda ese dominio.
  - Leer, navegar y capturar son lectura; pulsar y escribir son escritura, y siguen el modo como cualquier otra herramienta.
- **Los agentes no escriben credenciales:** `browser_type` se niega en campos de contraseña y de tarjeta, y en los de códigos de un solo uso.

## Criterios de aceptación

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| Un agente abre `localhost`, pulsa, lee y captura la pantalla | **Cumple, en real** | Claude abrió una página local, pulsó «Enviar», leyó «Recibido: 42» y capturó la pestaña, sin tarjeta. [Datos](h9-datos/navegador-real.json) y [captura](h9-capturas/real-localhost.png). Ventana, con fake-agent: lo mismo, más escribir en un campo |
| Un dominio externo muestra su tarjeta | **Cumple, en real** | `example.com` mostró su tarjeta. Rechazada, Claude se detuvo sin buscar otra vía, y el panel siguió en la página local. [Captura](h9-capturas/real-dominio-externo.png). Ventana y host: la tarjeta, el rechazo y «Recordar» |
| El contenido de una página no puede disparar concesiones | Cumple | La página de la prueba intenta crear una concesión para todo con `__TAURI_INTERNALS__`: la llamada nunca se responde y las concesiones siguen vacías. Lo que lee un agente le llega dentro de `<agentforge-pagina>`, marcado como dato. Ninguna herramienta del navegador crea concesiones |
| Sigue dentro de 1000 MB en el escenario Q21 | **Cumple** | 335 MB en release, con 300 mensajes, una terminal y una página de Wikipedia, tras un minuto en reposo. [Datos](h9-datos/q21.json) y [captura](h9-capturas/q21-interfaz.png) |

**Q21 en detalle** (memoria privada en uso, en MB):

| | Núcleo | Ventana | Interfaz | Navegador | Total |
|---|---|---|---|---|---|
| Una pestaña | 4,1 | 9,4 | 165,0 | 156,7 | 335,2 |
| Dos pestañas, una suspendida | 4,1 | 9,5 | 162,4 | 143,6 | 319,6 |

## Comprobado

| Qué | Resultado |
|---|---|
| Pasos locales de la CI | fmt y clippy limpios; tipos generados al día |
| Tests de Rust | 729 pasan, 1 falla y 6 están ignorados. El que falla es el de pty de `af-process`, que ya era intermitente en H8 (H9.5-01). Los 4 nuevos del host pasan |
| Vitest | 72 pasan (3 nuevos) |
| Aceptación | 69 de 71 en la pasada completa, de 14 minutos. Los dos que fallaron no tocan el navegador: una WebView2 de la interfaz tardó más de 20 s en cerrarse, y un turno de la prueba de dos carpetas pasó de 30 s. Repetidos solos: 2 de 2. Las 4 del navegador pasan |
| Comprobación real | Claude con `claude-haiku-5-5` y tope de 0,10 USD por turno, dos turnos. No anoté el coste exacto: como mucho, 0,20 USD |

## Lo que no está comprobado

- **Navegar a un dominio externo de verdad.** Las pruebas rechazan la tarjeta, así que ninguna llega a abrir una web de fuera por las herramientas. La medición de Q21 sí abre Wikipedia, pero desde la barra de direcciones.
- **«Recordar» un dominio, en la ventana:** lo prueba el host, no la ventana.
- **Las tarjetas y los códigos de un solo uso:** se reconocen por el `autocomplete` del campo, y solo el de contraseña está en la prueba.
- **CI real:** sigue sin correr.

## Riesgos

- **La memoria que muestra el panel es otra cifra:** 224 MB frente a los 157 MB de la medición. El panel suma `PrivateUsage`, que incluye memoria reservada que no está en uso; la medición usa `WorkingSetPrivate`, como H0 y H2. Las dos sirven para comparar, pero no son iguales.
- **Con un menú o un diálogo encima, la pestaña desaparece** hasta que se cierran. El plan pedía una captura en su lugar: no la hice. Se comprueba cada 250 ms, así que un menú puede tapar la página un instante antes de que se oculte.
- **La feature `unstable` de Tauri** sigue fijada a 2.12.5. Una versión nueva puede cambiar esa API.
- **haiku dijo algo falso en la prueba real:** que «Recibido: 42» ya estaba antes de pulsar. No leyó la página antes del clic, así que no podía saberlo. El navegador hizo lo que debía.
- **Corregí una carrera de la interfaz:** abrir la terminal espera al núcleo. Al volver, la terminal abría su panel sobre el diseño que había antes y borraba el navegador abierto mientras tanto. Lo encontró la medición de Q21, y ahora lo prueba la ventana.
- **Un `git` de los tests queda colgado** (H9.5-02). Sale de `a_timeout_is_reported` de `af-workspace`: deja un `git rev-parse` vivo, con un hilo y sin CPU. Ese proceso tiene abierta la salida de `cargo`, así que con la salida redirigida `cargo test` no termina. En esta verificación tuvo parada la pasada una hora, hasta que lo cerré.

## Decisiones que tomé

- **Un panel es una pestaña,** en lugar de pestañas dentro del panel: así el lienzo ya sabe apilarlas, moverlas y recordarlas.
- **Los agentes solo ven el navegador si el espacio tiene uno abierto,** y actúan sobre la pestaña activa. No abren pestañas por su cuenta.
- **«El servidor de desarrollo del proyecto» no tiene trato aparte.** Si no es local, pregunta como cualquier dominio.
- **La página no habla con AgentForge:** la capacidad de la interfaz se limita a su WebView. Una página del panel ve `__TAURI_INTERNALS__`, pero su llamada nunca se responde.
- **El permiso se comprueba con el dominio de la página en ese momento,** no con el de la última orden: si una página redirige a otro dominio, pulsar allí pregunta.
