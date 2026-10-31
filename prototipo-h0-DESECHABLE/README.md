# DESECHABLE: prueba de H0. Se borra tras la decisión Go/No-Go. Nada de H1 importa ni copia de aquí.

Fichas: `docs/roadmap/h0.md`. Resultados, fuera de esta carpeta: `docs/roadmap/h0-informe.md`, `h0-datos/` y `h0-capturas/`.

## Compilar

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
npm --prefix ui install
npm --prefix ui run build
cargo build --release -p h0-app
```

El binario queda en `$env:CARGO_TARGET_DIR\release\h0-app.exe`. La feature `custom-protocol` de `tauri` está activa en `app/Cargo.toml`, así que `cargo build` sirve la interfaz compilada de `ui/dist` y no necesita el servidor de desarrollo.

## Notas

- **Sin token ni ACL propia en el pipe:** el §1 del plan los exige en producción, no en esta prueba.
- **Generador:** con seed=421 y count=300 da 408 691 bytes. A 64 caracteres y 30 Hz la tanda dura unos 3,5 minutos, algo menos de los 4 a 6 que estimaba la ficha.
- **Pantallas:** comparadas a 1440 × 900 con las capturas del diseño, en Edge sin ventana. Coinciden salvo diferencias de 1 o 2 px. La tarjeta de permisos también se ve en el Lienzo, aunque su captura no la muestra, porque D6 la coloca sobre el compositor.
- **Barra lateral:** 272 px y 240 px en el Lienzo, como en los .dc.html; el README del diseño dice «unos 280».

- **WebView2 medida:** 156.0.4314.50. El esqueleto abre 12 procesos `msedgewebview2.exe` con dos `--user-data-dir`.
- **Tamaño de la respuesta del agente:** 14/400, como dice la tipografía del diseño («Cuerpo: respuestas del agente»). La ficha H0-04 decía 15, que el diseño reserva al compositor.
- **Verificación del transcript:** 300 mensajes en Edge contra el servidor de desarrollo; quedan entre 6 y 12 filas montadas, al subir no salta y seleccionar copia varios mensajes. La vía real con el núcleo se comprueba en H0-08.
- **Terminal:** en la app real, con WebGL activo. Acentos, colores, Ctrl+C y el ancho del PTY comprobados por CDP; 1..20000 tarda unos 9 s sin congelar la ventana.
- **Panel:** el hueco y la WebView coinciden con menos de 0,4 px de diferencia al redimensionar y arrastrar divisores. Al cerrar, sus 6 procesos desaparecen en unos 3 s.
- **ACL:** build.rs declara los comandos con AppManifest. Sin eso Tauri no aplica el ACL a los comandos de la app, y una página del panel podría invocarlos.
- **Menú y panel:** el panel solo se oculta si el rectángulo del menú lo toca. La captura de sustitución del §6 no entra en H0.
- **Mica:** activa (DWMWA_SYSTEMBACKDROP_TYPE = 2). La barra lateral usa rgba(18, 19, 21, 0.72); el resto de la interfaz es opaco. Las mediciones corren con ella activa.
- **Snap Layouts (D8): no conseguido.** Único intento: una ventana hija casi transparente sobre el botón de maximizar, con WM_NCHITTEST en HTTRANSPARENT, y la ventana principal respondiendo HTMAXBUTTON. El ratón siguió llegando a la WebView (se ve su hover) y el menú no apareció: HTTRANSPARENT solo recorre ventanas del mismo hilo, y la de WebView2 es de otro proceso. Se retiró, como pide la ficha. El botón maximiza con normalidad y Win+Z funciona. Opciones para el dueño, sin probar: la API de regiones no cliente de WebView2 o devolver HTMAXBUTTON desde la ventana hija.
- **Playwright por CDP:** funciona contra la WebView2 de Tauri (e2e/). El puerto solo se abre con H0_CDP y solo en la WebView de la interfaz.
- **CallDevToolsProtocolMethod:** accesible desde Tauri con with_webview y webview2-com, sin puerto abierto. Lee el título del panel.
- **Panel e IPC:** window.__TAURI_INTERNALS__ existe en la página del panel, porque Tauri lo inyecta en todas las WebViews; la ficha H0-06 esperaba undefined. La barrera real es el ACL: invocar core_send desde la página devuelve «not allowed by ACL». Dato para H9.
- **Claude en WSL:** sin terminal, el PATH de WSL da antes la CLI de Windows (/mnt/c/...), que no tiene sesión; claude/lib.mjs usa siempre ~/.local/bin/claude. Dato para el descubrimiento de H2.
- **Claude manual:** system/init informa permissionMode "default" aunque se pida manual; las tarjetas llegan igual. La ficha H0-11 esperaba "manual". C2 no mide nada: esta versión no ofrece Glob.
- **--add-dir con --resume:** ver docs/roadmap/h0-datos/claude-add-dir.json. R7 no distingue: la tarjeta se aprueba igual con o sin una ruta válida en --add-dir.
- **fps y latencia:** la spec está en e2e/medicion/ y no en medir/, porque necesita resolver @playwright/test desde e2e/.
- **escenario.ps1:** $PSScriptRoot está vacío en el valor por defecto de un parámetro, así que la ruta de -Datos se calcula después de param(). Los escenarios de RAM y CPU del primer intento de la medición final fallaron por eso al arrancar, sin escribir datos, y se repitieron.
