# Fase 15. Exportar la conversación a Markdown

| | |
|---|---|
| Tarea del tracker | `OC-15` |
| Función | Fila 11 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-15-exportar` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-15` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`), ventana de Tauri (`af-app`), prueba de ventana (Playwright) |

## Objetivo

Guardar una conversación entera como un archivo Markdown que el usuario elige dónde dejar: sus mensajes, las respuestas del agente y, resumidas, las herramientas usadas. Nunca la salida de las herramientas ni el razonamiento, que pueden llevar secretos.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-app/src/main.rs` | `pick_folder`: un diálogo de `rfd` con su sustituto para las pruebas (`#[cfg(feature = "e2e")]` y una variable de entorno) |
| `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json` | Dónde se declara un comando de Tauri (receta R9) |
| `ui/src/core.ts` | Las funciones que envuelven `invoke` |
| `ui/src/App.tsx` | `loadOlder` o la función que pide `get_messages` con `before`; `paletteCommands` |
| `ui/src/Sidebar.tsx` | El menú de cada conversación |
| `ui/src/generated/Mensaje.ts`, `Parte.ts` | Las partes de un mensaje |
| `ui/src/rows.ts` | `summarize` y `toolInput`: cómo se nombra una herramienta |
| `ui/src/ui/toasts.ts` | `useToast` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/exportSession.ts` | La sesión convertida a Markdown |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9, R10, R11, R12.

**Archivo nuevo `ui/src/exportMarkdown.ts`**, lógica pura:

```ts
import type { ConversationInfo } from "./generated/ConversationInfo";
import type { Mensaje } from "./generated/Mensaje";

/** El Markdown de una conversación. `agentName` traduce el id de la CLI a su nombre. */
export function conversationToMarkdown(info: ConversationInfo, messages: readonly Mensaje[], agentName: (id: string) => string): string;
/** `titulo-2026-11-12.md`: el título en minúsculas, sin acentos, con guiones, como mucho 60 caracteres; `conversacion` si queda vacío. */
export function exportFileName(title: string, now: Date): string;
```

Formato exacto que produce `conversationToMarkdown`:

```markdown
# <título>

- Carpeta: `<primera raíz>`
- Agente: <nombre de la CLI>[ · <modelo>]
- Exportada: <AAAA-MM-DD HH:MM>

## Tú

<texto del mensaje>

Adjuntos: <nombre1>, <nombre2>

## <nombre de la CLI>

<texto>

> Herramienta: <título de la herramienta>

> Cambió: `<ruta>`

> Aviso: <texto>

> Error: <texto>
```

Reglas: una sección por mensaje, en orden. De cada parte: `text` va tal cual; `tool_call` es una línea `> Herramienta: <titulo>` **sin entrada ni salida**; `file_change` es `> Cambió: …`; `notice` y `error`, sus líneas; `adjunto` se junta en una línea «Adjuntos: …»; `turn_result` es `> Archivos cambiados: N`; `delegation` es `> Delegó la tarea <id>`. `thinking`, `approval`, `question`, `root_added` y cualquier otra **no salen**. Un mensaje del agente sin nada que mostrar se omite. Entre bloques, una línea en blanco. El archivo termina en un salto de línea.

**Comando de Tauri nuevo `save_text_file`** en `crates/af-app/src/main.rs`:

```rust
/// Pregunta dónde guardar y escribe el texto. Devuelve la ruta, o `None` si se canceló. Con la feature
/// `e2e`, `AF_E2E_EXPORT` sustituye al diálogo.
#[tauri::command]
async fn save_text_file(window: tauri::Window, name: String, text: String) -> Result<Option<String>, String>;
```

- Diálogo: `rfd::AsyncFileDialog::new().set_title("Guardar la conversación").set_file_name(&name).add_filter("Markdown", &["md"]).set_parent(&window).save_file().await`.
- Escribe con `std::fs::write` dentro de `tauri::async_runtime::spawn_blocking`. Un error de escritura vuelve como `Err` con el mensaje del sistema.
- `text` de más de 20 MB se rechaza con `Err("la conversación es demasiado grande para exportarla")`.

**`ui/src/core.ts`:** `export function saveTextFile(name: string, text: string): Promise<string | null>`.

**`ui/src/App.tsx`:** función `exportConversation(id: string)`:

1. Pide **todos** los mensajes: `get_messages` con `before: null` y `limit: 100`, y repite con `before` igual al id del mensaje más antiguo recibido mientras `has_more` sea `true`. Tope de 200 peticiones.
2. `conversationToMarkdown`, `exportFileName` y `saveTextFile`.
3. Con una ruta: `toast` «Conversación guardada en <ruta>». Con `null`: nada. Con error: `toast` con el error.

Se ofrece en dos sitios: entrada «Exportar como Markdown…» (`data-testid="export-conversation"`) en el menú de la conversación de `Sidebar.tsx`, y comando del buscador `{ id: "export", label: "Exportar la conversación como Markdown" }` cuando hay conversación abierta.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-15 -b task/OC-15-exportar main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-15
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-15` en `en_curso`, con `"rama": "task/OC-15-exportar"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-15: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. El Markdown

- **Archivos:** crea `ui/src/exportMarkdown.ts` y `ui/src/exportMarkdown.test.ts`.
- **Pasos:** escribe las dos funciones. Tests: una conversación con un mensaje de usuario con adjunto y uno de agente con texto, herramienta, razonamiento y cambio de archivo produce exactamente el texto esperado (compara la cadena entera); el razonamiento y la salida de la herramienta no aparecen; un mensaje de agente solo con razonamiento se omite; `exportFileName` con acentos, símbolos, título vacío y título de 100 caracteres.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- exportMarkdown`

### Tarea 2. Guardar desde la ventana

- **Archivos:** `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`, `ui/src/core.ts`.
- **Pasos:** receta R9 con `save_text_file`.
- **Aceptación:** `cargo build -p af-app` compila y genera `permissions/autogenerated/save_text_file.toml`.
- **Verificación:** `cargo build -p af-app` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 3. El menú y el buscador

- **Archivos:** `ui/src/App.tsx`, `ui/src/Sidebar.tsx`.
- **Pasos:** `exportConversation` y sus dos entradas.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/exportar.spec.js`.
- **Pasos:** antes de `entorno.open()`, pon `process.env.AF_E2E_EXPORT = join(entorno.dir, "salida.md")` (y bórrala de `process.env` en `afterEach`). Test «la conversación se guarda como Markdown»: envía `hola exportar`, espera al final del turno, abre el menú de la conversación, pulsa `export-conversation`, espera el aviso y lee el archivo con `readFileSync`: empieza por `# ` y contiene `## Tú` y `hola exportar`.
- **Aceptación:** pasa.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\exportar.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-15` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Exportar la salida de las herramientas o el razonamiento.
- Otros formatos (JSON, HTML, PDF).
- Exportar varias conversaciones a la vez o importar.
- Incluir los hilos de los workers.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Solo se exportan los últimos 100 mensajes | Falta el bucle con `before` |
| Los mensajes salen en orden inverso | Las páginas antiguas van **delante** de las recientes |
| `save_text_file` no se puede invocar | Falta en `build.rs`, en `generate_handler!` o en `capabilities/default.json` |
| La prueba abre un diálogo real y se cuelga | `AF_E2E_EXPORT` se puso después de `entorno.open()`, o se compiló sin la feature `e2e` (usa `e2e\compilar.ps1`) |

## Definición de hecho

- «Exportar como Markdown…» guarda un archivo con el formato del diseño.
- Ni la salida de las herramientas ni el razonamiento aparecen en el archivo.
- Cancelar el diálogo no hace nada y un error de escritura se dice.
- `exportMarkdown.test.ts` y `exportar.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-15` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-15: una conversación se guarda como archivo Markdown desde su menú y desde el buscador`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-15 de AgentForge V2: «Exportar la conversación a Markdown».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-15-exportar.md

Reglas:
- Sigue las tareas de fase-15-exportar.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-15: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-15 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
