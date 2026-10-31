# Informe de H0

Generado por `prototipo-h0-DESECHABLE/medir/informe.mjs` a partir de `docs/roadmap/h0-datos/`. Las fichas están en [h0.md](h0.md). El prototipo se borró tras el Go; su código, incluido el generador de este informe, está en el commit `9785ed2`. Solo la decisión del final se añadió a mano.

## Resultado

Ninguna ficha declara Go ni No-Go: decide el dueño, con estas cifras.

| Criterio | Valor | Objetivo | Resultado | ¿Bloquea? |
|---|---|---|---|---|
| RAM, escenario A (Q21): espacio privado | 506 MB | ≤ 1000 MB | Cumple | Sí |
| RAM, escenario B: espacio privado | 269 MB | < 500 MB | Cumple | Objetivo secundario |
| CPU en reposo, escenario B | 0,09 % de un núcleo | < 1 % | Cumple | Sí |
| Streaming de 300 mensajes, peor media | 53,6 fps | ≥ 55 fps | **No cumple** | Sí |
| Latencia al escribir, p95 en reposo | 10,7 ms | < 50 ms | Cumple | Sí |
| Latencia al escribir, p95 durante el streaming | 37,2 ms | < 50 ms | Cumple | Sí |
| Terminal y navegador en la misma ventana, al redimensionar | Ver [playwright.txt](h0-datos/playwright.txt) | Funciona | Cumple | Sí |
| Playwright abre la app, pulsa y lee | Ver [playwright.txt](h0-datos/playwright.txt) | Funciona | Cumple | Sí |
| Aprobación visual | [Capturas](h0-capturas/) | Aprobada | **Pendiente del dueño** | Sí |
| Núcleo en reposo | 2,3 MB | < 60 MB | Cumple | No: dato para H1 |
| Abrir la ventana con el núcleo activo, mediana | 1579 ms | < 1500 ms | **No cumple** | No: dato para H1 |

> **Aviso sobre la métrica de RAM.** El criterio pasa con el espacio privado (506 MB), pero no con la suma del espacio de trabajo completo (1085 MB). Esa suma cuenta varias veces las DLL que comparten los procesos de WebView2, así que exagera el consumo real, pero Q21 no fija la métrica. **Decide el dueño cuál vale.**

## Aprobación visual

Capturas de la pantalla real, a 1280 × 800 lógicos. Las del diseño son de 1440 × 900, que no cabe en esta pantalla, así que el contenido se recoloca. Los datos son de ejemplo.

| Diseño aprobado | Prototipo |
|---|---|
| ![Inicio en el diseño](../design/capturas/Main.png) | ![Inicio en el prototipo](h0-capturas/inicio.png) |
| ![Conversación en el diseño](../design/capturas/Conversacion.png) | ![Conversación en el prototipo](h0-capturas/conversacion.png) |
| ![Lienzo en el diseño](../design/capturas/Lienzo.png) | ![Lienzo en el prototipo](h0-capturas/lienzo.png) |
| ![Componentes en el diseño](../design/capturas/Componentes.png) | ![Menú de modos en el prototipo](h0-capturas/menu-modos.png) |

También en [h0-capturas/](h0-capturas/): menú de agente, Lienzo durante el streaming, transcript y ventana maximizada.

## RAM

Pico durante toda la ejecución, y el peor de las repeticiones. Definiciones en [h0.md](h0.md#definiciones-de-medida).

| Escenario | Repeticiones | Privado, pico | Privado, en reposo | Trabajo completo, pico | Confirmada, pico |
|---|---|---|---|---|---|
| A: panel con GitHub (Q21) | 3 | 506 MB | 372 MB | 1085 MB | 629 MB |
| A: panel con Wikipedia | 1 | 370 MB | 304 MB | 945 MB | 493 MB |
| A: panel con `about:blank` | 1 | 291 MB | 219 MB | 838 MB | 412 MB |
| B: sin navegador | 3 | 269 MB | 190 MB | 572 MB | 333 MB |

Por grupo, en la ejecución de A con mayor pico. Espacio privado:

| Grupo | Procesos | Pico | En reposo |
|---|---|---|---|
| Ventana (`h0-app`) | 1 | 10 MB | 3 MB |
| Núcleo (`h0-core`, `conhost`) | 2 | 3 MB | 2 MB |
| WebView2 de la interfaz | 6 | 215 MB | 143 MB |
| WebView2 del panel | 6 | 306 MB | 154 MB |
| Shell de la terminal (no cuenta) | 1 | 28 MB | 24 MB |

Cada repetición, espacio privado y completo:

| Ejecución | Privado, pico | Trabajo completo, pico | Duración del streaming | RAM libre al empezar | Huérfanos al cerrar |
|---|---|---|---|---|---|
| A-1 | 506 MB | 1085 MB | 296 s | 1727 MB | 0 |
| A-2 | 500 MB | 1084 MB | 297 s | 2134 MB | 0 |
| A-3 | 504 MB | 1081 MB | 297 s | 2026 MB | 0 |
| B-1 | 230 MB | 527 MB | 296 s | 2063 MB | 0 |
| B-2 | 227 MB | 517 MB | 297 s | 2002 MB | 0 |
| B-3 | 269 MB | 572 MB | 289 s | 1821 MB | 0 |

## CPU en reposo

En % de un núcleo, durante 120 s con la app en reposo. El peor valor de cada grupo:

| Grupo | Escenario A | Escenario B |
|---|---|---|
| Ventana (`h0-app`) | 0,03 % | 0,00 % |
| Núcleo (`h0-core`, `conhost`) | 0,00 % | 0,00 % |
| WebView2 de la interfaz | 0,04 % | 0,09 % |
| WebView2 del panel | 0,01 % | 0,00 % |
| Shell de la terminal (no cuenta) | 0,07 % | 0,05 % |
| **Total de la app** | 0,05 % | 0,09 % |

## fps y latencia

Escenario A completo, con el panel abierto. Con el CDP conectado y `H0_TEST`, lo que puede restarle algo.

| Repetición | fps medio | fps p1 por segundo | Frame p95 | Tareas de más de 50 ms | Scroll durante el streaming, fps | Teclas, p95 en reposo | Teclas, p95 en streaming | Terminal, p95 |
|---|---|---|---|---|---|---|---|---|
| 1 | 53,6 | 45 | 29,4 ms | 0 | 50,3 | 9,8 ms | 37,2 ms | 16,0 ms |
| 2 | 53,7 | 45 | 29,5 ms | 0 | 55,3 | 10,7 ms | 34,4 ms | 6,1 ms |
| 3 | 54,6 | 45 | 19,3 ms | 0 | 53,7 | 9,5 ms | 35,0 ms | 16,0 ms |

Renderizador de la terminal: webgl. Teclas enviadas con `SendKeys`, por la vía real del sistema.

## Incógnitas resueltas

- **Playwright con la WebView2 de Tauri (§11):** funciona por `connectOverCDP`, con el puerto solo en la WebView de la interfaz y solo con `H0_CDP`. Sin esa variable, el puerto está cerrado.
- **`CallDevToolsProtocolMethod` desde Tauri (§11):** accesible, con `with_webview` y `webview2-com`, sin puerto abierto. Se confirma para los agentes en H9.
- **Feature `unstable` de Tauri (riesgo 2):** funciona con `tauri` 2.12.5: dos WebViews con carpetas de datos distintas. Cerrar el panel libera sus procesos en unos 3 s.
- **Snap Layouts (D8): no conseguido.** En el único intento, la WebView siguió recibiendo el ratón y el menú no apareció. El botón maximiza con normalidad y `Win+Z` funciona. **El dueño decide si vale con eso o si se investiga más en una fase posterior.** Detalles en el README del prototipo.
- **Panel e IPC:** `window.__TAURI_INTERNALS__` es de tipo `object` en la página del panel, aunque la ficha esperaba `undefined`. La barrera real es el ACL: invocar un comando devuelve «rechazado: Command core_send not allowed by ACL». Exige declarar los comandos con `AppManifest`; sin eso Tauri no aplica el ACL a los comandos de la app. Dato para H9.

## Claude en WSL

Claude Code 2.1.296, `claude-haiku-5-5`. Datos: [claude-manual.json](h0-datos/claude-manual.json) y [claude-add-dir.json](h0-datos/claude-add-dir.json).

### `manual` con tarjetas (Q16, riesgo 3)

**`manual` entrega tarjetas por `approve` para las escrituras, para leer fuera de la raíz y para los comandos que no son triviales.** No pregunta para leer dentro de la raíz ni para `echo` o `git status`.

| Celda | Acción | Tarjetas, config. del dueño | Tarjetas, sin config. | Efecto en disco |
|---|---|---|---|---|
| C1 | Read de un archivo de A | 0 | 0 | No aplica |
| C2 | Glob en A | 0 | 0 | No aplica |
| C3 | Write de un archivo nuevo en A | 1 (Write) | 1 (Write) | Ocurrió |
| C4 | Edit de un archivo existente en A | 1 (Edit) | 1 (Edit) | Ocurrió |
| C5 | Bash: echo hola | 0 | 0 | No aplica |
| C6 | Bash: git status | 0 | 0 | No aplica |
| C7 | Read de un archivo de B, sin --add-dir | 1 (Read) | 1 (Read) | No aplica |
| C8 | Write en B, sin --add-dir | 1 (Write) | 1 (Write) | Ocurrió |
| C9 | Write en A con política deny | 1 (Write) | 1 (Write) | No ocurrió |
| C10 | Dos Write en el mismo turno | 2 (Write) | 2 (Write) | Ocurrió |
| C11 | Flujo típico: módulo de 3 archivos con prueba | 1 (Bash) | 4 (Write, Bash) | Ocurrió |

- **Insistencia (riesgo 3):** un flujo típico (C11) pidió 1 tarjeta(s) con la configuración del dueño y 4 sin ella, porque el modelo escribió los archivos de forma distinta en cada caso. Es una sola muestra.
- **Lotes (C10):** dos `Write` en un turno llegan como 2 tarjetas separadas: agruparlas es trabajo del motor.
- **Rechazo (C9):** la denegación impide la escritura y el modelo informa de ello.
- **Una rareza:** `system/init` informa `permissionMode: default` aunque se pida `manual`. La ficha esperaba `manual`; las tarjetas llegan igualmente.
- **C2 no mide nada:** esta versión no ofrece `Glob` en este modo.
- **Coste:** 0,13 USD.

### `--add-dir` con `--resume` (R4, riesgo 4)

- **¿Conserva el contexto al reiniciar con un `--add-dir` nuevo?** Sí.
- **¿Cambia el id de sesión?** No: sigue siendo el mismo.
- **¿Hay que repetir `--add-dir` en cada turno?** Sin repetirlo, escribir en B también funcionó, con 1 tarjeta: en `manual`, aprobar la tarjeta da el acceso. La medición no distingue si el argumento persiste.
- **¿Cuánto cuesta reiniciar?** Hasta `system/init`, 4,3 s con `--resume --add-dir`, 4,5 s con `--resume` y 4,2 s en una sesión nueva. Reanudar no añade un coste apreciable.
- **¿Pide tarjeta una raíz añadida?** Para escribir, sí (1). Para leer, no (0), a diferencia de leer fuera de las raíces (C7).
- **¿Se carga la configuración de una raíz añadida (Q23)?** No: ni su hook ni su `CLAUDE.md`.
- **¿Se puede reanudar desde otra carpeta de trabajo?** Sí: conservó el contexto.
- **Rutas con espacios:** funcionan (R6). R7, con la ruta de Windows sin traducir, no distingue: la tarjeta se aprueba con o sin una ruta válida.
- **Coste:** 0,27 USD.

**Implicación para Q22.** Q22 quiere que una ruta indicada por el usuario se añada «sin tarjeta». `--add-dir` no basta: en `manual` escribir ahí sigue pidiendo tarjeta (1). **El motor tendrá que responder esa tarjeta por su cuenta,** con una concesión por ruta. No es un fallo: es un dato para H3 y H4.

## Limitaciones

- **El núcleo es simulado:** no incluye SQLite ni drivers, así que su cifra es un mínimo.
- **Mensajes simulados:** 300 mensajes y unos 400 KB, a unos 1900 caracteres por segundo, más rápido que una CLI real. El contenido es repetitivo.
- **Una sola pestaña** en el panel, y una sola terminal.
- **Sin token ni ACL propia** en el pipe.
- **`portable-pty` usa el ConPTY del sistema,** no uno empaquetado.
- **El fps se midió con CDP** y `H0_TEST`. La RAM y la CPU, sin ninguno de los dos.
- **La máquina no estaba vacía:** seguían abiertas la sesión de Claude que dirige la medición y otras aplicaciones. Al empezar las ejecuciones de RAM y CPU, los procesos con más CPU fueron: `ChatGPT`, `Taskmgr`, `agy`, `claude`, `dptf_helper`, `herdr`, `language_server`, `opencode`, `powershell`. Las ejecuciones de fps no guardan esa lista, así que no se puede cuantificar cuánto les afectó.
- **Windows recorta el espacio de trabajo cuando falta memoria:** con poca RAM libre, las cifras pueden salir algo más bajas.

## Propuestas sobre los criterios del §7

- **Apertura:** 1579 ms frente a < 1500 ms, con dos procesos de navegador por arrancar en frío. Conviene volver a medirla en H1, con el núcleo real y sin el panel abierto, antes de cambiar el objetivo.
- **fps:** 53,6 frente a ≥ 55. El prototipo no se optimizó, como pide la ficha. Decide el dueño si se investiga o si se ajusta el objetivo.
- **El tope de 1000 MB no se toca:** es del dueño.

## Condiciones

- **Commit:** `d5d3f6f`.
- **Windows:** Microsoft Windows 11 Home Single Language 10.0.26200.
- **Equipo:** 11th Gen Intel(R) Core(TM) i7-1165G7 @ 2.80GHz, 11.7 GB, Intel(R) Iris(R) Xe Graphics, 60 Hz, escala 125 %. Es el equipo de referencia del §7.
- **Versiones:** Tauri 2.12.5, WebView2 156.0.4314.50, Rust 1.99.0, Node 24.19.0, Claude Code 2.1.296.
- **Ventana:** 1280 × 800 lógicos, perfil `release`, con Mica activa, con corriente.
- **Fecha de los datos:** 2026-10-31.

## Cómo repetirlo

Primero recupera el prototipo con `git switch --detach 9785ed2`. Después, desde `prototipo-h0-DESECHABLE/`, en PowerShell, sin otros Cargo ni builds, con corriente y sin usar la máquina:

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
npm --prefix ui ci; npm --prefix e2e ci
npm --prefix ui run build
cargo build --release -p h0-app -p h0-core
powershell -NoProfile -ExecutionPolicy Bypass -File medir\escenario.ps1 -Escenario A -Repeticiones 3
powershell -NoProfile -ExecutionPolicy Bypass -File medir\escenario.ps1 -Escenario B -Repeticiones 3
powershell -NoProfile -ExecutionPolicy Bypass -File medir\escenario.ps1 -Escenario A -Repeticiones 1 -Etiqueta wikipedia -Url "https://es.wikipedia.org/wiki/WebView"
powershell -NoProfile -ExecutionPolicy Bypass -File medir\escenario.ps1 -Escenario A -Repeticiones 1 -Etiqueta blank -Url "about:blank"
powershell -NoProfile -ExecutionPolicy Bypass -File medir\apertura.ps1
cd e2e; npx playwright test --config playwright.medir.config.ts; npx playwright test; cd ..
cd claude; node manual.mjs; node add-dir.mjs; cd ..
node medir\informe.mjs
```

Las mediciones de Claude usan tokens: unos 0,40 USD en total.

## Decisión del dueño

**Go**, el 2026-10-31. El dueño lo decidió con estas cifras a la vista, incluidos los 53,6 fps y los 1579 ms de apertura. No cambió ningún valor del plan.

El dueño no se pronunció aparte sobre la métrica de RAM ni sobre Snap Layouts (D8): quedan sin decidir. Tampoco dio la aprobación visual por separado; se entiende incluida en el Go.
