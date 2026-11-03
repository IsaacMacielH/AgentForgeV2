# Errores que ve el usuario (H10-05)

Inventario del 2026-11-03: cada error que puede aparecer en la ventana, su causa, qué hacer y el botón que lo resuelve. Si añades un error, añádelo aquí.

**Cómo se garantiza que ninguno quede sin «qué hacer»:**

- **Errores de las órdenes:** los consejos están en `ui/src/errors.ts`, en un `Record<ErrorCode, string>`. TypeScript no compila si a un código del protocolo le falta el suyo, y `errors.test.ts` comprueba que cada consejo dice algo.
- **Fallos de un turno:** el consejo lo añade el núcleo (`explain` en `crates/af-engine/src/lib.rs`), con un `match` exhaustivo sobre `ProviderErrorKind`. Lo comprueba el test `every_turn_failure_says_what_to_do`.

## Errores de las órdenes

Aparecen en rojo bajo la cabecera (`command-error`), con la causa que da el núcleo y el consejo.

| Código | Cuándo | Qué hacer | Botón |
|---|---|---|---|
| `unauthorized` | La ventana y el núcleo no se reconocen: el token no coincide | Cerrar AgentForge del todo y volver a abrirlo | — |
| `version_mismatch` | El núcleo en marcha es de otra versión | Reiniciar el núcleo desde su aviso (ver abajo) | — |
| `bad_request` | Una orden mal formada: fallo de AgentForge | Reintentar y, si se repite, guardar `core.log` | — |
| `not_found` | Lo que se pide ya no existe | Elegir otra conversación en la barra lateral | — |
| `not_running` | Lo que se quería detener ya terminó | Nada | — |
| `spawn_failed` | No se pudo lanzar un programa (terminal, CLI) | Comprobar que está instalado y que se ejecuta desde una terminal | — |
| `turn_in_progress` | Ya hay un turno en curso | Esperar o detenerlo, y reintentar | — |
| `invalid_folder` | La carpeta no existe o no se puede usar | Elegir una carpeta que exista y en la que se pueda escribir | — |
| `provider_missing` | No se encontró la CLI | Instalarla o elegir otro agente | Abrir Ajustes |
| `internal` | Fallo interno del núcleo | Reintentar y, si se repite, guardar `core.log` | — |

## Fallos de un turno

Aparecen en el recuadro bajo la conversación (`turn-problem`) y en el hilo, con el mensaje de la CLI y el consejo del núcleo.

| Tipo | Ejemplo | Qué hacer | Botón |
|---|---|---|---|
| `auth` | «Not logged in» | El comando de inicio de sesión de esa CLI (por WSL si corre allí). AgentForge nunca inicia la sesión | Abrir terminal |
| `rate_limit` | «You've hit your usage limit» | Esperar al reinicio del límite (en Ajustes, en Proveedores) o elegir otro agente | Abrir Ajustes |
| `overloaded` | «overloaded», 529 | Reintentar en unos minutos o elegir otro agente | Reintentar |
| `network` | «connection refused» | Comprobar la conexión y reintentar | Reintentar |
| `protocol` | La CLI respondió algo que AgentForge no entiende | Reintentar; si se repite, actualizar la CLI o elegir otro agente | Reintentar |
| `other` | La CLI salió sin responder, no se pudo lanzar, la conversación no tiene carpeta o agente | Reintentar; si se repite, abrir la conversación en la terminal para ver qué dice la CLI | Reintentar |

«Reintentar» reenvía el último mensaje del usuario. No aparece si no hay ninguno.

## Estados de un turno que no son fallos

| Estado | Qué dice | Qué hacer |
|---|---|---|
| Interrumpido | El núcleo se cerró durante el turno | Seguir escribiendo: la CLI retoma la conversación |
| Esperando decisión | La CLI dejó de esperar la respuesta a una tarjeta | Responder a la tarjeta |
| Cancelado | Aviso «Cancelado» en el hilo | Nada |

## Avisos de la ventana

| Aviso | Cuándo | Qué hacer | Botón |
|---|---|---|---|
| «El núcleo se cerró» (`core-lost`) | Se perdió la conexión con el núcleo, o no arrancó | Volver a arrancarlo | Arrancar el núcleo |
| «El núcleo en marcha es de otra versión» (`core-mismatch`) | Se instaló otra versión con el núcleo abierto | Reiniciarlo para usar el instalado | Reiniciar el núcleo |
| Reiniciar falla | El núcleo viejo no se deja cerrar | Cerrar `af-core-host.exe` desde el Administrador de tareas | — |
| Ajustes: versiones distintas | La ventana y el núcleo son de versiones distintas | Cerrar AgentForge del todo y volver a abrirlo | — |

## Proveedores

En el selector de agente y en Ajustes.

| Estado | Qué dice | Qué hacer |
|---|---|---|
| Sin instalar | El detalle del descubrimiento, o «no está instalado» | Instalar la CLI |
| Sin sesión | «Inicia sesión en una terminal con: …» y el comando | Ejecutarlo en una terminal |
| Límite alcanzado | La línea de límites con su hora de reinicio | Esperar o elegir otro agente |

## Navegador

En rojo bajo la barra de direcciones (`browser-error`).

| Mensaje | Qué hacer |
|---|---|
| «… no es una dirección» | Escribir una como `localhost:3000` o `ejemplo.com` |
| «el navegador no abre direcciones file:» (u otro esquema) | Solo abre páginas web, http o https |
| «esa pestaña ya no está abierta» | Abrirla otra vez con el botón Navegador |
| «el navegador no respondió» | Reintentar y, si se repite, cerrar el panel y abrirlo otra vez |
| «la página no terminó de cargar en 30 s» | Comprobar la dirección y la conexión, y reintentar |

Los errores de las herramientas del navegador (sin panel, ventana cerrada, dominio rechazado, campo de credenciales) los recibe el agente, no el usuario: el agente los explica en su respuesta.

## Lo que no está cubierto

- **Una CLI que no se encuentra al lanzar el turno** recibe el consejo genérico de `other` (reintentar), no «instálala». El selector y Ajustes ya la marcan como sin instalar.
- **Los mensajes de las CLIs** se muestran tal cual: AgentForge solo añade el consejo según el tipo de fallo. Si una CLI da un mensaje confuso, el consejo sigue siendo genérico.
- **Errores internos del navegador** («pestaña no válida», «paso no válido») solo saldrían por un fallo de AgentForge, y no tienen consejo.
- **El instalador** no muestra errores propios: si `af-core-host --apagar` no consigue cerrar el núcleo, la instalación sigue y Windows puede pedir cerrar el programa.
