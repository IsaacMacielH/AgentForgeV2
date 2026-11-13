# Fase 25. Navegador: tamaños de dispositivo y tema

| | |
|---|---|
| Tarea del tracker | `OC-25` |
| Función | Fila 17 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-25-navegador-dispositivo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-25` |
| Depende de | OC-24 (Navegador: herramientas de la barra) |
| Toca | ventana de Tauri (`af-app`), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Una barra de dispositivo en el panel de navegador: la página se dibuja con el tamaño de un móvil, una tableta o una medida libre, y se puede forzar el tema claro u oscuro sin cambiar nada en Windows.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-24` (Navegador: herramientas de la barra, `docs/plan/openchamber/fase-24-navegador-barra.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-app/src/browser.rs` | `cdp`, `webview`, `check_tab`, y los comandos de OC-24 como modelo |
| `ui/src/BrowserPanel.tsx` | La barra tal como quedó tras OC-24 |
| `ui/src/ui/Segmented.tsx`, `ui/src/ui/Select.tsx`, `ui/src/ui/Field.tsx` | Controles |
| `e2e/tests/navegador-barra.spec.js` | La página local de prueba |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/browser/BrowserDeviceBar.tsx` | Preajustes y medida libre |
| `packages/ui/src/lib/browser/viewport.ts` | La página se mide con el tamaño pedido aunque se vea reducida |
| `packages/docs/content/docs/desktop-browser.mdx`, «Size and appearance» | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9, R10, R11, R12.

**Dos comandos de Tauri nuevos en `crates/af-app/src/browser.rs`:**

```rust
/// El tamaño con el que se dibuja la página. `None` vuelve al del panel.
#[tauri::command]
pub async fn browser_emulate(app: AppHandle, tab: String, width: Option<u32>, height: Option<u32>, mobile: bool) -> Result<(), String>;

/// Fuerza el tema que ve la página. `scheme` es "light", "dark" o `None` para el del sistema.
#[tauri::command]
pub async fn browser_color_scheme(app: AppHandle, tab: String, scheme: Option<String>) -> Result<(), String>;
```

- `browser_emulate` con `width` y `height`: `cdp(…, "Emulation.setDeviceMetricsOverride", json!({"width": w, "height": h, "deviceScaleFactor": 0, "mobile": mobile}))`. Con alguno en `None`: `"Emulation.clearDeviceMetricsOverride"` con `{}`. Ancho y alto se acotan entre 200 y 4000; fuera de eso, `Err`.
- `browser_color_scheme`: `"Emulation.setEmulatedMedia"` con `{"features": [{"name": "prefers-color-scheme", "value": <"light", "dark" o "">}]}`. Otro valor: `Err`.

**`ui/src/core.ts`:** `browserEmulate(tab, size: { width: number; height: number; mobile: boolean } | null)` y `browserColorScheme(tab, scheme: "light" | "dark" | null)`.

**Archivo nuevo `ui/src/devices.ts`**, lógica pura:

```ts
export type Device = { id: string; label: string; width: number; height: number; mobile: boolean };
export const DEVICES: readonly Device[] = [
  { id: "movil", label: "Móvil", width: 390, height: 844, mobile: true },
  { id: "tableta", label: "Tableta", width: 820, height: 1180, mobile: true },
  { id: "portatil", label: "Portátil", width: 1366, height: 768, mobile: false },
];
/** Lo que eligió el usuario: el tamaño del panel, un preajuste o una medida libre. */
export type DeviceChoice = { kind: "panel" } | { kind: "preset"; id: string } | { kind: "custom"; width: number; height: number };
/** El tamaño que hay que pedir a la ventana; `null` para el del panel. */
export function sizeOf(choice: DeviceChoice): { width: number; height: number; mobile: boolean } | null;
/** Un número de píxeles escrito por el usuario: entero entre 200 y 4000, o `null`. */
export function parsePixels(text: string): number | null;
```

**`ui/src/BrowserPanel.tsx`:**

1. Un `IconButton` «Tamaño y tema» (`data-testid="browser-device"`, icono `IconPhone`, símbolo `smartphone`) que muestra u oculta una segunda fila bajo la barra, de 36 px (`data-testid="browser-device-bar"`).
2. En esa fila: un `Select` (`data-testid="device-select"`) con «Tamaño del panel», los tres preajustes y «A medida»; con «A medida», dos campos numéricos (`device-width`, `device-height`) y un botón «Aplicar»; y un `Segmented` de tema (`data-testid="device-scheme"`): «Sistema», «Claro», «Oscuro».
3. Cada cambio llama a `browserEmulate` o a `browserColorScheme`. Un error se muestra en `browser-error`.
4. El estado (elección y tema) es de la pestaña: se guarda en un `useState` del panel y se reaplica si la pestaña se vuelve a crear. No se guarda en `localStorage`.
5. Con un tamaño distinto del panel, el texto «{ancho} × {alto}» aparece en tenue junto al botón.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-25 -b task/OC-25-navegador-dispositivo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-25
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-25` en `en_curso`, con `"rama": "task/OC-25-navegador-dispositivo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-25: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Los dos comandos

- **Archivos:** `crates/af-app/src/browser.rs`, `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`, `ui/src/core.ts`.
- **Pasos:** receta R9 dos veces. Tests unitarios de dos funciones puras: la que valida el tamaño (199 y 4001 fallan; 200 y 4000 valen) y la que construye el JSON del tema (`None` da `""`; `"sepia"` falla).
- **Aceptación:** compila y genera los dos `.toml`.
- **Verificación:** `cargo build -p af-app`, `cargo test -p af-app` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 2. Preajustes

- **Archivos:** crea `ui/src/devices.ts` y `ui/src/devices.test.ts`.
- **Pasos:** el módulo y tests: `sizeOf` de cada tipo y de un preajuste desconocido (`null`); `parsePixels` con `390`, ` 390 `, `39.5`, `abc`, `100` y `5000`.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- devices`

### Tarea 3. La barra de dispositivo

- **Archivos:** `ui/src/BrowserPanel.tsx` y los de iconos si añades `IconPhone`.
- **Pasos:** puntos 1 a 5.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** añade a `e2e/tests/navegador-barra.spec.js`.
- **Pasos:** la página local de la prueba escribe en su título `document.title = innerWidth + "x" + (matchMedia("(prefers-color-scheme: dark)").matches ? "oscuro" : "claro")`, y lo actualiza en `resize` y cuando cambia esa consulta (`matchMedia(...).addEventListener("change", …)`). El título de la página ya se ve en `browser-state`.
  1. «el tamaño de móvil cambia el ancho que ve la página»: elige «Móvil»; `browser-state` acaba empezando por `390x`. Vuelve a «Tamaño del panel»; deja de empezar por `390x`.
  2. «el tema forzado llega a la página»: elige «Oscuro»; `browser-state` acaba en `oscuro`. Elige «Claro»; acaba en `claro`.
- **Aceptación:** las dos pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\navegador-barra.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-25` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Emular el agente de usuario o el tacto.
- Reducir la página para que quepa entera en el panel (se ve con barras de desplazamiento).
- Que un agente cambie el tamaño con una herramienta.
- Guardar la elección entre sesiones.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El tamaño no cambia | `Emulation.setDeviceMetricsOverride` exige los cuatro campos; `deviceScaleFactor: 0` significa «el del sistema» |
| El tema forzado se pierde al navegar | Reaplícalo cuando el evento de la pestaña traiga una dirección nueva |
| La emulación se pierde al ocultar y mostrar la pestaña | Reaplica tamaño y tema cuando el panel vuelva a mostrarse. Si aun así no se mantiene, anótalo en el tracker como limitación y no lo fuerces con otra técnica |
| La prueba lee el título antiguo | Espera con `expect(...).toContainText` y su `timeout`, no con una lectura inmediata |

## Definición de hecho

- La barra de dispositivo cambia el tamaño con el que se dibuja la página y vuelve al del panel.
- El tema forzado llega a `prefers-color-scheme`.
- `devices.test.ts` y las dos pruebas nuevas pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-25` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-25: el navegador puede mostrar la página con el tamaño de un móvil o una tableta y forzar tema claro u oscuro`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-25 de AgentForge V2: «Navegador: tamaños de dispositivo y tema».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-25-navegador-dispositivo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-24. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-25-navegador-dispositivo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-25: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-25 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
