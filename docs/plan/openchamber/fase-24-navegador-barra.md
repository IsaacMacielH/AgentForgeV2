# Fase 24. Navegador: herramientas de la barra

| | |
|---|---|
| Tarea del tracker | `OC-24` |
| Función | Fila 17 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-24-navegador-barra` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-24` |
| Depende de | Ninguna |
| Toca | ventana de Tauri (`af-app`), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Dar a la barra del panel de navegador lo básico para revisar una página: recargar sin caché, zoom, borrar cookies y caché, y sugerir direcciones ya visitadas al escribir.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-app/src/browser.rs` | `webview(app, tab)`, `check_tab`, `cdp(webview, método, parámetros)`, `browser_history`, `browser_navigate` |
| `crates/af-app/src/main.rs`, `build.rs`, `capabilities/default.json` | Receta R9 |
| `ui/src/BrowserPanel.tsx` | La barra (`form`), el estado `address`, el evento que trae `url` y `title`, y `covered`: un menú abierto sobre el hueco oculta la WebView |
| `ui/src/core.ts` | `browserHistory` y las demás funciones del navegador |
| `e2e/tests/navegador.spec.js` | Cómo sirve una página local y cómo comprueba lo que pasa en ella |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/browser/BrowserToolbar.tsx` | Recarga, recarga forzada, zoom, borrar cookies y datos |
| `packages/ui/src/components/browser/BrowserAddressSuggestions.tsx` | Sugerencias al escribir, por dirección o por título |
| `packages/docs/content/docs/desktop-browser.mdx`, «The toolbar» | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9, R10, R11, R12.

**Tres comandos de Tauri nuevos en `crates/af-app/src/browser.rs`:**

```rust
/// El zoom de una pestaña: 1.0 es el 100 %. Se acota entre 0.5 y 2.0.
#[tauri::command]
pub fn browser_zoom(app: AppHandle, tab: String, factor: f64) -> Result<(), String>;      // webview.set_zoom(factor)

/// Recarga sin usar la caché.
#[tauri::command]
pub async fn browser_hard_reload(app: AppHandle, tab: String) -> Result<(), String>;      // cdp "Page.reload" {"ignoreCache": true}

/// Borra las cookies o la caché del navegador de AgentForge. `what` es "cookies" o "cache".
#[tauri::command]
pub async fn browser_clear(app: AppHandle, tab: String, what: String) -> Result<(), String>;
// "cookies": cdp "Network.clearBrowserCookies" {}; "cache": cdp "Network.clearBrowserCache" {}; otro valor: Err.
```

Todos empiezan con `check_tab(&tab)?`. Las cookies y la caché son de **todo** el navegador de AgentForge (sus pestañas comparten perfil), no de una pestaña ni de Edge: la interfaz lo dice así.

**`ui/src/core.ts`:** `browserZoom(tab, factor)`, `browserHardReload(tab)` y `browserClear(tab, what: "cookies" | "cache")`.

**Archivo nuevo `ui/src/browserHistory.ts`**, lógica pura más su almacenamiento:

```ts
export type Visit = { url: string; title: string; at: number };
export const VISITS_LIMIT = 50;
/** Las visitas de un proyecto, de la más reciente a la más antigua. */
export function loadVisits(espacio: string): Visit[];
export function saveVisits(espacio: string, visits: readonly Visit[]): void;
/** Añade o actualiza: una dirección sale una sola vez, la más reciente primero. No guarda `about:blank`. Corta a VISITS_LIMIT. */
export function addVisit(visits: readonly Visit[], visit: Visit): Visit[];
/** Quita una dirección. */
export function removeVisit(visits: readonly Visit[], url: string): Visit[];
/** Hasta 6 visitas cuya dirección o título contienen lo escrito, sin distinguir mayúsculas ni acentos. Con texto vacío, las 6 más recientes. */
export function suggestVisits(visits: readonly Visit[], typed: string): Visit[];
/** Los pasos de zoom: 50, 67, 80, 90, 100, 110, 125, 150, 175 y 200. Devuelve el siguiente hacia arriba o hacia abajo, sin salirse. */
export function stepZoom(percent: number, direction: 1 | -1): number;
```

Clave de `localStorage`: `af.navegador.visitas.<id del espacio>`.

**`ui/src/BrowserPanel.tsx`:**

1. Props nuevas: `espacio: string` (para las visitas). Pásala desde donde se monta.
2. Tras «Recargar», un `IconButton` «Recargar sin caché» (`data-testid="browser-hard-reload"`, con el icono nuevo `IconSync`, símbolo `sync`; receta R10).
3. Tras la dirección: `IconButton` «Reducir» (`browser-zoom-out`), el porcentaje en `text-sm tabular-nums` (`data-testid="browser-zoom"`, pulsarlo vuelve a 100 %), `IconButton` «Ampliar» (`browser-zoom-in`). Estado local `zoom` (100 al abrir); cada cambio llama a `browserZoom(tab, zoom / 100)`.
4. Un `IconButton` «Más» (`browser-more`) que abre un `Menu` con «Borrar cookies del navegador» y «Borrar caché del navegador». Cada una llama a `browserClear` y muestra un `toast` («Cookies borradas», «Caché borrada») o el error.
5. Cada vez que el evento de la pestaña trae una `url` nueva que no es `about:blank`, `saveVisits(espacio, addVisit(...))` con su `title` (o la propia dirección si no hay título).
6. **Sugerencias:** con el foco en la dirección, un `Popover` bajo ella lista `suggestVisits(visitas, texto)`. Cada fila (`data-testid="browser-suggestion"`): título, dirección en tenue y un `IconButton size={24}` «Quitar» que la borra de las visitas. `ArrowDown` y `ArrowUp` recorren, `Enter` con una fila activa navega a ella, `Escape` cierra. Sin visitas que coincidan, el `Popover` no se abre.
7. Mientras el `Popover` o el `Menu` están abiertos, la WebView se oculta sola: es el comportamiento de `covered` que ya existe. No lo cambies.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-24 -b task/OC-24-navegador-barra main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-24
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-24` en `en_curso`, con `"rama": "task/OC-24-navegador-barra"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-24: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Los tres comandos

- **Archivos:** `crates/af-app/src/browser.rs`, `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`, `ui/src/core.ts`.
- **Pasos:** receta R9 tres veces. Test unitario en `browser.rs` de una función pura `fn clamp_zoom(factor: f64) -> f64` (0.1 da 0.5; 3.0 da 2.0; `NaN` da 1.0).
- **Aceptación:** `cargo build -p af-app` compila y genera los tres `.toml` de permisos.
- **Verificación:** `cargo build -p af-app`, `cargo test -p af-app` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 2. Visitas y zoom, lógica pura

- **Archivos:** crea `ui/src/browserHistory.ts` y `ui/src/browserHistory.test.ts`.
- **Pasos:** las funciones del diseño y sus tests: `addVisit` no duplica y sube la repetida arriba; ignora `about:blank`; corta a 50; `suggestVisits` por dirección, por título, sin acentos y con tope de 6; `stepZoom` en los extremos y desde un valor que no está en la lista (va al paso más cercano en esa dirección).
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- browserHistory`

### Tarea 3. La barra

- **Archivos:** `ui/src/BrowserPanel.tsx`, el archivo que lo monta, y los de iconos si añades `IconSync`.
- **Pasos:** puntos 1 a 5.
- **Aceptación:** `typecheck` pasa; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 4. Sugerencias

- **Archivos:** `ui/src/BrowserPanel.tsx`.
- **Pasos:** puntos 6 y 7.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana

- **Archivos:** crea `e2e/tests/navegador-barra.spec.js` (copia de `navegador.spec.js` el servidor local y sus ayudas).
- **Pasos:**
  1. «el zoom cambia y vuelve»: abre el navegador en la página local; `browser-zoom-in` deja `browser-zoom` en `110 %`; pulsar el porcentaje lo devuelve a `100 %`; ninguna de las dos acciones muestra `browser-error`.
  2. «una dirección visitada se sugiere»: visita la página local y `/dos`; borra la dirección y escribe `dos`; aparece una `browser-suggestion` con «La dos»; Enter navega a ella.
  3. «recargar sin caché y borrar cookies no fallan»: se pulsan y no aparece `browser-error`; borrar cookies muestra su aviso.
- **Aceptación:** las tres pasan, y `navegador.spec.js` sigue pasando.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\navegador-barra.spec.js tests\navegador.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-24` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Tamaños de dispositivo y tema forzado (OC-25).
- Abrir las herramientas de desarrollo de la página.
- Marcadores.
- Borrar datos de un solo sitio.
- Cambiar cómo los agentes usan el navegador.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `set_zoom` no existe | Es `tauri::Webview::set_zoom(f64)`, de Tauri 2: está en `~/.cargo/registry/src/*/tauri-2.12*/src/webview/mod.rs` |
| `Network.clearBrowserCookies` devuelve error | Algunas versiones piden `Network.enable` antes: llama primero a `cdp(…, "Network.enable", json!({}))` |
| Las sugerencias tapan la página y esta se pone en blanco | Es lo esperado: la WebView se oculta bajo cualquier elemento flotante |
| No hay red para el icono | Usa `IconRefresh` en los dos botones, con sus `label` distintos, y dilo en la nota del tracker |

## Definición de hecho

- La barra tiene recarga sin caché, zoom con porcentaje y un menú para borrar cookies y caché.
- Las direcciones visitadas se recuerdan por proyecto y se sugieren al escribir.
- `browserHistory.test.ts` y `navegador-barra.spec.js` pasan, y `navegador.spec.js` no se rompe.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-24` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-24: el navegador gana recarga sin caché, zoom, borrar cookies y caché, y sugerencias de direcciones visitadas`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-24 de AgentForge V2: «Navegador: herramientas de la barra».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-24-navegador-barra.md

Reglas:
- Sigue las tareas de fase-24-navegador-barra.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-24: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-24 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
