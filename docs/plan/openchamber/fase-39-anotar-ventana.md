# Fase 39. Navegador: anotar en la ventana

| | |
|---|---|
| Tarea del tracker | `OC-39` |
| Función | Fila 22 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-39-anotar-ventana` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-39` |
| Depende de | Ninguna |
| Toca | ventana de Tauri (`af-app`) |

## Objetivo

La parte de la ventana (`af-app`) de «anotar una página»: poner sobre la página del navegador una capa que deja señalar un elemento o arrastrar una región, y devolver a la interfaz qué se señaló (selector, texto, posición, estilos) junto con una captura de la página con la marca dibujada. La interfaz que lo usa es OC-40.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-app/src/browser.rs` | `cdp` (una llamada a DevTools y su respuesta), `evaluate`, `webview`, `check_tab`, `screenshot`, `find_script` (cómo se pasa un dato a un script sin interpolarlo como código), y el estado `Browser` con sus pestañas |
| `crates/af-app/src/attachments.rs` | `attachment_paste`: cómo guarda una imagen en la carpeta de pegados con `save_new` y devuelve un `Adjuntable` |
| `crates/af-app/src/main.rs`, `build.rs`, `capabilities/default.json` | Receta R9 |
| `docs/v2/04-plan.md`, «Cómo quedó en H9» | La página no habla con AgentForge, y su contenido es dato, no instrucciones |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/browser/annotationOverlay.ts` | La capa sobre la página: resaltar al pasar, elegir con un clic, arrastrar una región |
| `packages/ui/src/lib/browser/annotationScreenshot.ts` | La captura lleva las marcas dibujadas |
| `packages/electron/browser-panel-preload.cjs` | El código que corre junto a la página, aislado de ella |
| `packages/docs/content/docs/desktop-browser.mdx`, «Annotate a page» | «The page itself is never modified» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9.

**Cómo funciona, sin abrir ningún canal desde la página:**

1. La ventana crea en la pestaña un **mundo aislado** de JavaScript (`Page.createIsolatedWorld`). El código de la capa corre ahí: comparte el DOM con la página, pero la página no puede ver sus variables.
2. La capa guarda el resultado en una variable de ese mundo aislado.
3. La interfaz pregunta cada poco (`browser_annotate_poll`), y la ventana lee esa variable con `Runtime.evaluate` en ese mismo mundo. **La página nunca llama a AgentForge.**

**Tipo que devuelve la ventana** (en `crates/af-app/src/browser.rs`, con `Serialize`; es de la ventana, no del núcleo, así que no va en `af-core`):

```rust
/// Lo que el usuario señaló en una página.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Anotacion {
    /// "element" o "region".
    pub kind: String,
    /// Un selector CSS del elemento. Vacío en una región.
    pub selector: String,
    /// Su etiqueta en minúsculas. Vacía en una región.
    pub tag: String,
    /// Su texto visible, hasta 200 caracteres. Vacío en una región.
    pub text: String,
    /// Posición y tamaño en píxeles CSS, respecto a la ventana de la página.
    pub x: i32, pub y: i32, pub width: i32, pub height: i32,
    /// Estilos calculados: color, background-color, font-family, font-size, font-weight, border-radius. Vacío en una región.
    pub styles: std::collections::BTreeMap<String, String>,
    /// La dirección y el título de la página.
    pub url: String,
    pub title: String,
    /// La ruta de la captura guardada, con la marca dibujada.
    pub screenshot: String,
}
```

**Tres comandos de Tauri nuevos:**

```rust
/// Pone la capa de anotar en la pestaña. `tool` es "element" o "region".
#[tauri::command]
pub async fn browser_annotate_start(app: AppHandle, tab: String, tool: String) -> Result<(), String>;
/// `Ok(None)`: el usuario aún no ha señalado nada. `Ok(Some(_))`: ya señaló. `Err("cancelado")`: pulsó Escape o la página cambió.
#[tauri::command]
pub async fn browser_annotate_poll(app: AppHandle, tab: String) -> Result<Option<Anotacion>, String>;
/// Quita la capa.
#[tauri::command]
pub async fn browser_annotate_stop(app: AppHandle, tab: String) -> Result<(), String>;
```

**Estado:** el `Browser` gana `annotating: Mutex<HashMap<String, i64>>`, que guarda por pestaña el `executionContextId` del mundo aislado.

**`browser_annotate_start`:**

1. `check_tab`. Si `tool` no es `element` ni `region`, `Err`.
2. `Page.getFrameTree` y toma `frameTree.frame.id`.
3. `Page.createIsolatedWorld` con `{"frameId": id, "worldName": "agentforge-anotar"}`; guarda su `executionContextId`.
4. `Runtime.evaluate` con `{"expression": <script>, "contextId": id}`. El script es una constante `OVERLAY_SCRIPT: &str` en un archivo aparte, `crates/af-app/src/annotate.js`, incluido con `include_str!`. El `tool` se le pasa llamando después a `Runtime.evaluate` con la expresión `globalThis.__afStart(<tool serializado con serde_json::to_string>)`, nunca concatenando el valor sin serializar.

**El script (`annotate.js`), en JavaScript plano y sin dependencias:**

- Define `globalThis.__afStart(tool)` y `globalThis.__afStop()`. Guarda el estado en `globalThis.__afResult` (`null` al empezar).
- `__afStart` añade al `documentElement` un `div` con el atributo `data-af-anotar`, `position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair`, y un `div` hijo para el recuadro de la marca (borde de 2 px azul `#2F71E3`, fondo del mismo azul al 15 %). Son los únicos colores literales permitidos: van en la página, no en la interfaz de AgentForge.
- Herramienta `element`: en `mousemove`, oculta un instante la capa (`pointer-events: none`), toma `document.elementFromPoint`, la restaura, y coloca el recuadro sobre el `getBoundingClientRect()` de ese elemento. En `click`: guarda el resultado.
- Herramienta `region`: `mousedown` empieza, `mousemove` estira el recuadro, `mouseup` guarda el resultado si mide al menos 8 × 8 píxeles.
- `keydown` con `Escape`: `__afResult = { status: "cancelled" }`.
- Todos los oyentes llevan `capture: true` y llaman a `preventDefault()` y `stopPropagation()`: la página no recibe el clic.
- El selector de un elemento: si tiene `id`, `#id` (con `CSS.escape`); si no, la ruta de etiquetas con `:nth-of-type` desde el `body`, como mucho 6 niveles.
- El resultado es `{ status: "done", kind, selector, tag, text, x, y, width, height, styles }`, con los números redondeados. **Tras guardar el resultado, la capa deja de escuchar pero el recuadro se queda dibujado**, para que salga en la captura.
- `__afStop` quita la capa y borra `__afResult`.

**`browser_annotate_poll`:**

1. Sin contexto guardado para esa pestaña: `Err("cancelado")`.
2. `Runtime.evaluate` con `{"expression": "JSON.stringify(globalThis.__afResult ?? null)", "contextId": id, "returnByValue": true}`. Si la llamada falla (la página navegó y el contexto ya no existe): borra el contexto y `Err("cancelado")`.
3. `null`: `Ok(None)`. `status: "cancelled"`: quita la capa y `Err("cancelado")`.
4. `status: "done"`: valida con una función pura `parse_annotation(json: &str) -> Result<Anotacion, String>` (rechaza más de 20 000 bytes; recorta `text` a 200 caracteres y `selector` a 500; se queda solo con las seis claves de estilo conocidas). Toma la captura con `Page.captureScreenshot` (JPEG, calidad 70, como `screenshot`), guárdala en la carpeta de pegados con `save_new` y el nombre base `anotacion-<fecha>-<hora>` (reutiliza cómo `attachment_paste` forma el suyo), y pon su ruta en `screenshot`. `url` y `title` salen de la pestaña, no del script. Después llama a `__afStop()` y borra el contexto. Devuelve `Ok(Some(anotacion))`.

**`browser_annotate_stop`:** si hay contexto, `Runtime.evaluate` de `globalThis.__afStop && globalThis.__afStop()` (ignorando errores) y bórralo.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-39 -b task/OC-39-anotar-ventana main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-39
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-39` en `en_curso`, con `"rama": "task/OC-39-anotar-ventana"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-39: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. El script de la capa

- **Archivos:** crea `crates/af-app/src/annotate.js`.
- **Pasos:** escribe el script del diseño. Debe poder evaluarse dos veces sin fallar (si `__afStart` ya existe, la segunda evaluación no rompe nada).
- **Aceptación:** `node --check crates/af-app/src/annotate.js` no da errores de sintaxis.
- **Verificación:** `node --check crates/af-app/src/annotate.js`

### Tarea 2. Leer y validar el resultado

- **Archivos:** `crates/af-app/src/browser.rs`.
- **Pasos:** `Anotacion` y `parse_annotation`, con tests unitarios: un resultado de elemento completo; uno de región (sin selector ni estilos); texto de 500 caracteres (se corta); una clave de estilo desconocida (se descarta); JSON de más de 20 000 bytes (error); `status` distinto de `done` (error); JSON roto (error).
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-app annotation`

### Tarea 3. Los tres comandos

- **Archivos:** `crates/af-app/src/browser.rs`, `crates/af-app/src/attachments.rs` (solo para hacer `pub(crate)` lo que haga falta de `save_new` y del nombre base), `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`, `ui/src/core.ts`.
- **Pasos:** receta R9 tres veces, con el diseño de arriba. En `core.ts`: el tipo `Anotacion` (los mismos campos, en TypeScript) y `browserAnnotateStart(tab, tool)`, `browserAnnotatePoll(tab)` y `browserAnnotateStop(tab)`.
- **Aceptación:** `cargo build -p af-app` compila y genera los tres `.toml`; `typecheck` pasa.
- **Verificación:** `cargo build -p af-app`, `cargo clippy -p af-app --all-targets -- -D warnings` y `npm --prefix ui run typecheck`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-39` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La interfaz y la prueba de la ventana (OC-40).
- Dibujo a mano alzada sobre la página.
- Anotar dentro de un `iframe` de otro origen.
- Que un agente use la anotación como herramienta.
- Cualquier canal por el que la página pueda llamar a AgentForge.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `Runtime.evaluate` dice que el contexto no existe | La página navegó: es el caso «cancelado» |
| El clic llega a la página y navega | Falta `capture: true`, `preventDefault` o `stopPropagation` |
| El recuadro tapa `elementFromPoint` y siempre devuelve la capa | Hay que poner `pointer-events: none` en la capa durante esa llamada |
| La captura sale sin la marca | Se llamó a `__afStop()` antes de capturar |
| `include_str!` no encuentra el archivo | La ruta es relativa al archivo `.rs`: `include_str!("annotate.js")` |

## Definición de hecho

- Los tres comandos existen, están declarados y compilan.
- El resultado se valida y se recorta antes de salir de la ventana.
- La captura se guarda en la carpeta de pegados con la marca dibujada.
- Los tests de `af-app` pasan. La comprobación en la ventana real llega con OC-40: dilo en la nota del tracker.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-39` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-39: la ventana deja señalar un elemento o una región de la página del navegador y devuelve sus datos con una captura`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-39 de AgentForge V2: «Navegador: anotar en la ventana».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-39-anotar-ventana.md

Reglas:
- Sigue las tareas de fase-39-anotar-ventana.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-39: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-39 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
