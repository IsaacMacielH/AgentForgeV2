# Fase 54. Abrir en el Explorador o en un editor

| | |
|---|---|
| Tarea del tracker | `OC-54` |
| Función | Fila 27 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-54-abrir-en-app` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-54` |
| Depende de | Ninguna |
| Toca | ventana de Tauri (`af-app`), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

AgentForge no es un editor. Esta fase da el salto rápido a uno: abrir la carpeta de la conversación, o el archivo que se está viendo, en el Explorador de Windows o en un editor que esté instalado.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-app/src/main.rs` | `pick_folder`: un comando con sustituto para las pruebas (`#[cfg(feature = "e2e")]`) |
| `crates/af-app/build.rs`, `capabilities/default.json` | Receta R9 |
| `crates/af-providers/src/locate.rs` | Cómo se busca un ejecutable en el `PATH` en Windows (extensiones `.exe` y `.cmd`) |
| `ui/src/App.tsx` | Los botones de la cabecera de la conversación y `paletteCommands` |
| `ui/src/ViewerPanels.tsx` | `FilesPanel`: la cabecera del archivo abierto |
| `ui/src/ui/Menu.tsx` | Menú con acciones |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/openInApps.ts` | La lista de apps donde abrir |
| `packages/electron/windows-app-discovery.mjs` | Descubrir qué editores hay en Windows |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9, R10, R11, R12.

**Módulo nuevo `crates/af-app/src/open.rs`**, con tres comandos de Tauri:

```rust
/// Un editor instalado.
#[derive(Debug, Clone, serde::Serialize)]
pub struct Editor { pub id: String, pub nombre: String }

/// Los editores conocidos que hay en el `PATH`.
#[tauri::command]
pub fn list_editors() -> Vec<Editor>;
/// Muestra una carpeta en el Explorador, o un archivo seleccionado dentro de su carpeta.
#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), String>;
/// Abre una carpeta o un archivo en un editor. `line` solo vale para archivos.
#[tauri::command]
pub fn open_in_editor(editor: String, path: String, line: Option<u32>) -> Result<(), String>;
```

**Editores conocidos**, tabla constante `KNOWN: &[(&str, &str, &str)]` con id, nombre y ejecutable: `("vscode", "VS Code", "code")`, `("cursor", "Cursor", "cursor")`, `("windsurf", "Windsurf", "windsurf")`, `("zed", "Zed", "zed")`. `list_editors` devuelve los que se encuentran en el `PATH` probando `<nombre>.cmd` y `<nombre>.exe`.

**Reglas:**

1. `path` debe ser absoluto y existir (`std::fs::metadata`); si no, `Err("esa ruta no existe")`. No se abre nada que no exista.
2. `open_in_explorer`: una carpeta se abre con `explorer.exe <ruta>`; un archivo, con `explorer.exe /select,<ruta>`. `explorer.exe` devuelve un código distinto de cero aunque funcione: no se mira su código de salida.
3. `open_in_editor`: `editor` debe ser un id de `KNOWN` que esté instalado; si no, `Err`. Para un archivo con `line`, el argumento es `--goto` y `<ruta>:<línea>` en VS Code, Cursor y Windsurf, y `<ruta>:<línea>` a secas en Zed. Para una carpeta o un archivo sin línea, solo la ruta.
4. Un `.cmd` no se puede lanzar directamente: se lanza `cmd.exe /C <ejecutable> <argumentos>`. Todo proceso se crea **sin ventana** (`CREATE_NO_WINDOW`, `0x0800_0000`, con `std::os::windows::process::CommandExt::creation_flags`) y no se espera a que termine.
5. La ruta se pasa como un argumento propio (`Command::arg`), nunca concatenada en una cadena de comando.
6. Con la feature `e2e` y la variable `AF_E2E_OPEN_LOG`: en lugar de lanzar nada, se **añade una línea** a ese archivo con el programa y sus argumentos separados por tabuladores, y `list_editors` devuelve los cuatro conocidos.

**`ui/src/core.ts`:** `listEditors()`, `openInExplorer(path)` y `openInEditor(editor, path, line?)`.

**Archivo nuevo `ui/src/openIn.ts`**, lógica pura: `export function joinRoot(root: string, relative: string): string`, que une la ruta de una carpeta de la conversación con una ruta relativa usando `\` y sin duplicar separadores.

**Interfaz:**

- `ui/src/App.tsx`: la lista de editores se pide una vez al arrancar. En la cabecera de la conversación, un `IconButton` «Abrir en…» (`data-testid="open-in"`, icono `IconOpenInNew`, símbolo `open_in_new`) que abre un `Menu`: «Explorador de archivos» y una entrada por editor instalado. Actúan sobre la primera carpeta de la conversación. Comandos del buscador: «Abrir la carpeta en el Explorador» y «Abrir la carpeta en {editor}» por cada uno.
- `ui/src/ViewerPanels.tsx`, `FilesPanel`: con un archivo abierto, un `IconButton` «Abrir en…» (`data-testid="open-file-in"`) con el mismo menú, sobre `joinRoot(raíz, ruta)`.
- Un error se muestra con `toast`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-54 -b task/OC-54-abrir-en-app main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-54
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-54` en `en_curso`, con `"rama": "task/OC-54-abrir-en-app"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-54: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Los comandos

- **Archivos:** crea `crates/af-app/src/open.rs`; modifica `crates/af-app/src/main.rs`, `build.rs`, `capabilities/default.json` y `ui/src/core.ts`.
- **Pasos:** receta R9 tres veces. Extrae a funciones puras, con tests: `fn editor_args(id: &str, path: &str, line: Option<u32>) -> Vec<String>` (VS Code con línea, Zed con línea, una carpeta) y `fn explorer_args(path: &str, is_dir: bool) -> Vec<String>`.
- **Aceptación:** compila, genera los tres `.toml` y los tests pasan.
- **Verificación:** `cargo build -p af-app`, `cargo test -p af-app open` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 2. La interfaz

- **Archivos:** crea `ui/src/openIn.ts` y `ui/src/openIn.test.ts`; modifica `ui/src/App.tsx` y `ui/src/ViewerPanels.tsx`, y los de iconos si añades `IconOpenInNew`.
- **Pasos:** `joinRoot` con tests (raíz con y sin `\` final; relativa con `/`), los dos botones y los comandos.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/abrir-en.spec.js`.
- **Pasos:** antes de `entorno.open()`, `process.env.AF_E2E_OPEN_LOG = join(entorno.dir, "abrir.log")`. Test «la carpeta se abre en el Explorador y en un editor»: abre una conversación, `open-in`, «Explorador de archivos»; el archivo de registro tiene una línea con `explorer.exe` y la carpeta de prueba. Después «VS Code»: otra línea con `code` y la carpeta.
- **Aceptación:** pasa.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\abrir-en.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-54` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Descubrir editores fuera del `PATH` (registro de Windows, carpetas de instalación).
- Abrir una terminal externa.
- Elegir un editor por defecto.
- Abrir archivos de un worktree o de una carpeta que no es de la conversación.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `code` no arranca | Es `code.cmd`: hay que pasar por `cmd.exe /C` |
| Parpadea una ventana negra | Falta `CREATE_NO_WINDOW` |
| El Explorador abre «Documentos» | La ruta llevaba `/`: conviértela a `\` antes de pasársela |
| La prueba lanza de verdad el editor | `AF_E2E_OPEN_LOG` se puso tarde, o no se compiló con `e2e\compilar.ps1` |

## Definición de hecho

- Desde la cabecera y desde el visor de archivos se abre en el Explorador o en un editor instalado.
- Solo se ofrecen los editores que existen.
- Los tests de `af-app`, `openIn.test.ts` y `abrir-en.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-54` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-54: la carpeta de una conversación y un archivo del visor se abren en el Explorador o en un editor instalado`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-54 de AgentForge V2: «Abrir en el Explorador o en un editor».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-54-abrir-en-app.md

Reglas:
- Sigue las tareas de fase-54-abrir-en-app.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-54: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-54 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
