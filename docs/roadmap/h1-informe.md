# Informe de H1

Cierre de las fundaciones (fichas en [h1.md](h1.md)). **Espera a la CI en GitHub Actions y a la aprobación del dueño.**

## Qué se puede usar

Una ventana conectada a un núcleo que corre aparte. Inicia sesiones de `fake-agent`, muestra su salida y sobrevive a cerrar o matar la ventana. Todavía no hay ninguna CLI real, ni transcript, compositor o terminal: empiezan en H2 y H6.

Para probarlo, desde la raíz del repositorio:

```powershell
npm --prefix ui ci; npm --prefix ui run build
cargo build --release -p af-app -p af-core-host -p fake-agent
.\target\release\af-app.exe
```

Prueba esto: inicia `ticker`, cierra la ventana con «Seguir en segundo plano», ábrela otra vez, y luego mata `af-core-host.exe` desde el Administrador de tareas.

## Criterios de aceptación

| Criterio (§8) | Resultado | Cómo se comprobó |
|---|---|---|
| La CI pasa en GitHub Actions | **Sin comprobar** | El workflow existe y sus pasos pasan en local, en un checkout recién creado. Solo el dueño puede publicar |
| Cerrar y reabrir la ventana conserva una sesión de `fake-agent`, sin huérfanos | Cumple | Playwright: mismo núcleo, mismo pid y contador mayor. Al detener todo no queda ningún proceso, tampoco de WebView2 |
| Matar la ventana no afecta al núcleo | Cumple | Playwright, con `taskkill /F` |
| Matar el núcleo se detecta con un error claro | Cumple | Playwright: aviso «El núcleo se cerró», `fake-agent` muere, se puede volver a arrancar y la sesión consta como interrumpida |
| Los tipos de TypeScript se generan desde `af-core` | Cumple | `cargo test -p af-core` los regenera sin cambios, y la interfaz solo importa de `ui/src/generated` |

## Verificación

| Qué | Resultado |
|---|---|
| Aceptación con Playwright, ventana real | 6 de 6, tres veces seguidas. [playwright.txt](h1-datos/playwright.txt) |
| `cargo test --workspace` | 407 pasan, 0 fallan y 6 ignorados: WSL y shims, como en V1 |
| Vitest | 11 de 11 |
| `cargo fmt --check`, `clippy -D warnings`, `tsc`, `vite build` | Pasan |

## Cifras

Compilación `release`, con la feature `e2e`, en el equipo de referencia y con otras aplicaciones abiertas. Datos: [medicion.json](h1-datos/medicion.json).

| Medida | Valor | Objetivo (§7) | Resultado |
|---|---|---|---|
| Núcleo en reposo, sin sesiones | 1,6 MB | < 60 MB | Cumple |
| Abrir la ventana con el núcleo activo, mediana de 5 | 637 ms | < 1500 ms | Cumple |

La primera apertura de las cinco tardó 1018 ms; las otras, de 622 a 648 ms. En H0 fueron 1579 ms con dos WebViews y el panel abierto, así que **las cifras no son comparables:** el objetivo se debe volver a comprobar cuando exista la interfaz completa.

Con la ventana abierta y una sesión, en espacio privado: núcleo 2,1 MB, ventana 8,3 MB y WebView2 131,3 MB. `fake-agent` 0,4 MB, que no cuenta.

El núcleo sigue siendo pequeño porque aún no tiene drivers. La cifra es un mínimo.

## Capturas

| Vacío | Con una sesión |
|---|---|
| ![Sin sesiones](h1-capturas/vacio.png) | ![Sesión de ticker](h1-capturas/sesion.png) |

| Al cerrar con sesiones activas | Núcleo perdido |
|---|---|
| ![Diálogo de cierre](h1-capturas/cerrar.png) | ![Aviso de núcleo perdido](h1-capturas/nucleo-perdido.png) |

Es una pantalla de prueba, no la interfaz aprobada: la salida se muestra como JSON en bruto y se usa la barra de título nativa. Las capturas salen de la WebView, así que no muestran Mica.

## Lo que se decidió sin consultar

Están en [h1.md](h1.md#decisiones-de-esta-fase) y se pueden cambiar:

- **CI solo en Windows, y sin Playwright** por ahora.
- **Sin icono de bandeja.** Con el núcleo en segundo plano, solo se puede detener al reabrir la ventana. El riesgo 8 del plan lo pide como mitigación.
- **Al cerrar sin sesiones activas no se pregunta** y se apaga también el núcleo. Q9 dice «se pregunta»; se entendió que no hace falta si no hay nada que conservar.
- **Solo las tablas que H1 usa.** Los contratos del modelo existen, pero no sus tablas.

## Limitaciones

- **Sin comprobar en GitHub Actions.** Algún test con plazos podría comportarse distinto en sus máquinas. La comprobación local reutilizó la caché de Cargo, así que no prueba una compilación desde cero de las dependencias.
- **El DACL se comprueba leyéndolo, no con otro usuario:** no hay un segundo usuario en la prueba.
- **`af-process` usa el ConPTY del sistema.** Empaquetar `conpty.dll` es del hito de instalador.
- **Las fuentes del diseño no van empaquetadas:** sin Inter ni JetBrains Mono instaladas, se usan Segoe UI y Consolas.
- **`fake-agent` se trajo reducido:** sin YAML, ni dialectos, ni ACP ni MCP. Se quitaron 3 filas de la matriz de `af-process` que dependían de eso.
- **Fallos que salieron al probar:** a un cliente rechazado no se le cortaba la conexión, y tras perder el núcleo la sesión seguía constando como activa. Ambos están corregidos y con test.

## Sin decidir

- **Métrica de RAM** (privada o espacio de trabajo completo) y **Snap Layouts** (D8), desde H0.

## Decisión del dueño

Sin decidir. Falta publicar, ver la CI en verde y aprobar el hito.
