# Fase 62. Mini chat

| | |
|---|---|
| Tarea del tracker | `OC-62` |
| Función | Fila 34 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-62-mini-chat` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-62` |
| Depende de | Ninguna |
| Toca | ventana de Tauri (`af-app`), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Una ventana pequeña, siempre encima, que se abre y se cierra con un atajo global de Windows y muestra la última conversación con su compositor. Sirve para contestar o preguntar algo sin traer delante la ventana grande.

**Coste conocido:** es una segunda WebView. Va contra el objetivo secundario de memoria de Q21, así que la ventana se **crea al abrirla y se destruye al cerrarla**, y el atajo global nace apagado.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-app/src/main.rs` | `open_window`, `core_connect`, `core_send`, `WindowState`, `on_close_requested`, y la lista de `generate_handler!` |
| `crates/af-app/src/bridge.rs` | `Bridge`: **una** conexión con el núcleo, guardada como estado de la app |
| `crates/af-app/capabilities/default.json` | `"windows": ["main"]` y `"webviews": ["main"]`: los permisos son por ventana |
| `crates/af-app/Cargo.toml` | Cómo se fija la versión de `tauri` (`=2.12.5`) |
| `ui/src/main.tsx`, `ui/src/App.tsx` | Cómo arranca la interfaz |
| `ui/src/ConversationPane.tsx` | El panel de una conversación, que el mini chat reutiliza |
| `ui/src/Settings.tsx`, `ui/src/ShortcutsSettings.tsx` | Dónde poner un ajuste de atajo |
| `docs/v2/03-sintesis.md` | Q21 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/electron/mini-chat-global-shortcut.mjs` | Un atajo global que abre el mini chat |
| `packages/ui/src/components/mini-chat/MiniChatLayout.tsx` | Una ventana con solo el chat |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9, R10, R12.

**Dependencia nueva, la única de esta fase:** el plugin oficial `tauri-plugin-global-shortcut`, en su versión 2 (la de Tauri 2). Añádelo con `cargo add tauri-plugin-global-shortcut@2 -p af-app`, mira qué versión exacta resolvió en `Cargo.lock` y **fíjala** en `crates/af-app/Cargo.toml` con `=` delante, como está `tauri`. Necesita red.

**1. Una conexión con el núcleo por ventana.** Hoy `Bridge` es un único estado. Dos ventanas necesitan dos conexiones, porque cada una recibe sus eventos por su canal.

- Estado nuevo en `main.rs`: `struct Bridges(std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<Bridge>>>)`, con un método `fn of(&self, label: &str) -> Arc<Bridge>` que crea el de esa ventana si no existe.
- `core_connect` y `core_send` reciben además `window: tauri::Window` y usan `bridges.of(window.label())`.
- `WindowState` (el canal para `CloseRequested`) sigue siendo solo de la ventana `main`: en `core_connect`, guarda el canal en él **solo si** `window.label() == "main"`.
- Al destruirse la ventana `mini`, su `Bridge` se quita del mapa.
- Todo lo demás de `bridge.rs` no cambia.

**2. La ventana `mini`.** Comando nuevo:

```rust
/// Abre el mini chat, o lo cierra si ya está abierto.
#[tauri::command]
async fn mini_toggle(app: tauri::AppHandle) -> Result<(), String>;
```

- Si existe una ventana con etiqueta `mini`: la cierra (`destroy`).
- Si no: la crea con `WebviewWindowBuilder::new(&app, "mini", WebviewUrl::App("index.html?mini=1".into()))`, título «AgentForge», tamaño 420 × 600, mínimo 360 × 400, `always_on_top(true)`, `skip_taskbar(true)`, sin maximizar. Con la misma carpeta de datos de WebView que la principal (mira cómo la fija `open_window`).
- Cerrar la ventana `mini` con su aspa la destruye sin preguntar: `on_close_requested` solo interviene con `main`.

**3. Permisos.** Archivo nuevo `crates/af-app/capabilities/mini.json`, con `"windows": ["mini"]`, `"webviews": ["mini"]` y **solo** estos permisos: `allow-core-connect`, `allow-core-send`, `allow-window-focus`, `allow-mini-toggle`, `allow-pick-files`, `allow-attachment-inspect`, `allow-attachment-image`, `allow-attachment-paste`, `core:event:allow-listen`, `core:event:allow-unlisten`. Sin navegador ni selector de carpetas. A `default.json` se le añade `allow-mini-toggle` y `allow-mini-set-shortcut`.

**4. El atajo global.** Comando nuevo:

```rust
/// Registra o quita el atajo global del mini chat. `keys` es algo como "Ctrl+Alt+Space".
#[tauri::command]
fn mini_set_shortcut(app: tauri::AppHandle, keys: Option<String>) -> Result<(), String>;
```

- Con `Some`: quita el anterior y registra ese, que llama a `mini_toggle`. Si Windows no lo deja (otra app lo usa), `Err("Ese atajo ya lo usa otra aplicación.")`.
- Con `None`: lo quita.
- El plugin se registra en el `Builder` de Tauri. Solo la ventana principal puede llamar a este comando.
- El valor se guarda en `localStorage` de la ventana principal (`af.mini.atajo`); al arrancar, la interfaz llama a `mini_set_shortcut` con lo guardado. **Por defecto no hay atajo.**

**5. La interfaz.**

- `ui/src/main.tsx`: si `new URLSearchParams(location.search).has("mini")`, monta `<MiniChat />` en lugar de `<App />`.
- Componente nuevo `ui/src/MiniChat.tsx`: conecta con el núcleo igual que `App` (mismo `reducer`, misma instantánea y eventos; extrae a un hook `useCore()` en `ui/src/useCore.ts` solo lo imprescindible para compartirlo, **sin cambiar el comportamiento de `App`**). Muestra: una cabecera de 36 px con un `Select` de las 10 conversaciones más recientes no archivadas y no worker, un `IconButton` «Abrir en la ventana principal» (llama a `reveal` con esa conversación y después a `mini_toggle`), y `<ConversationPane>` de la conversación elegida, sin lienzo ni paneles. Sin conversaciones: «Abre una carpeta en la ventana principal para empezar.»
- La conversación elegida se recuerda en `localStorage` (`af.mini.conversacion`); si ya no existe, la más reciente.
- `ui/src/Settings.tsx`, sección `atajos`: un `Row` «Mini chat» con un `Switch` (`data-testid="mini-shortcut"`) «Abrir con Ctrl + Alt + Espacio desde cualquier aplicación», que guarda y llama a `miniSetShortcut("Ctrl+Alt+Space")` o `null`; un error se muestra bajo el interruptor y lo deja apagado. Y un `Button variant="secondary"` «Abrir ahora» (`mini-open`).
- `ui/src/core.ts`: `miniToggle()` y `miniSetShortcut(keys)`. Comando del buscador `{ id: "mini", label: "Abrir o cerrar el mini chat" }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-62 -b task/OC-62-mini-chat main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-62
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-62` en `en_curso`, con `"rama": "task/OC-62-mini-chat"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-62: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Una conexión por ventana

- **Archivos:** `crates/af-app/src/main.rs`, `crates/af-app/src/bridge.rs` (solo si hace falta para construir un `Bridge` nuevo).
- **Pasos:** apartado 1 del diseño.
- **Aceptación:** `cargo build -p af-app` compila; la ventana principal funciona igual: tras `powershell -File e2e\compilar.ps1`, `aceptacion.spec.js` y `ventana.spec.js` pasan.
- **Verificación:** `cargo clippy -p af-app --all-targets -- -D warnings`, `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\aceptacion.spec.js tests\ventana.spec.js`

### Tarea 2. La ventana y sus permisos

- **Archivos:** `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`, crea `crates/af-app/capabilities/mini.json`, `ui/src/core.ts`.
- **Pasos:** apartados 2 y 3 (receta R9 para `mini_toggle`).
- **Aceptación:** compila.
- **Verificación:** `cargo build -p af-app` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 3. El atajo global

- **Archivos:** `crates/af-app/Cargo.toml`, `Cargo.lock`, `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`, `ui/src/core.ts`.
- **Pasos:** la dependencia fijada y el apartado 4 (receta R9 para `mini_set_shortcut`).
- **Aceptación:** compila; `Cargo.toml` lleva la versión con `=`.
- **Verificación:** `cargo build -p af-app` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 4. La interfaz del mini chat

- **Archivos:** `ui/src/main.tsx`, crea `ui/src/MiniChat.tsx` y `ui/src/useCore.ts`, modifica `ui/src/App.tsx`, `ui/src/Settings.tsx`.
- **Pasos:** apartado 5.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana y medición

- **Archivos:** crea `e2e/tests/mini.spec.js`.
- **Pasos:**
  1. «el mini chat se abre con la última conversación y envía»: en la principal, envía `hola`; abre Ajustes → Atajos y pulsa `mini-open`; Playwright ve una segunda página (`browser.contexts()[0].pages()` pasa a tener dos; la nueva tiene `mini=1` en su dirección); en ella el transcript contiene `hola`; envía `desde el mini`; la ventana principal acaba mostrando ese mensaje.
  2. «cerrarlo no deja procesos de más»: `mini-open` otra vez la cierra; queda una sola página.
  3. Medición, no test: con el mini chat abierto, ejecuta `node e2e\medir.mjs` como hacen los cierres de hito y anota en la nota del tracker cuánta memoria añade.
- **Aceptación:** las dos pruebas pasan, y `aceptacion.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\mini.spec.js tests\aceptacion.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-62` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Elegir otro atajo que Ctrl + Alt + Espacio.
- Crear conversaciones nuevas desde el mini chat.
- Paneles, terminal o navegador en el mini chat.
- Mantener la ventana oculta en lugar de destruirla.
- Probar el atajo global de verdad: Playwright no puede pulsar teclas globales de Windows. Se anota como no probado.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Al abrir el mini chat, la ventana principal deja de recibir eventos | Las dos comparten `Bridge`: falta el mapa por ventana |
| Al cerrar la ventana principal no pregunta | `WindowState` se sobrescribió con el canal del mini chat: solo se guarda el de `main` |
| El mini chat no puede llamar a `core_send` | Falta `mini.json`, o su `webviews` no dice `mini` |
| El plugin no compila con Tauri 2.12.5 | Usa la última 2.x compatible que resuelva `cargo add`; si pide otra versión de `tauri`, detente: no subas `tauri` |
| La memoria sube más de lo aceptable | Es el riesgo declarado: anótalo con su cifra; lo decide el dueño |

## Definición de hecho

- La ventana principal sigue funcionando igual con la conexión por ventana.
- «Abrir ahora» y el comando del buscador abren y cierran el mini chat, que muestra una conversación y envía mensajes.
- El atajo global se puede encender y apagar, y nace apagado.
- El mini chat tiene sus propios permisos, sin navegador.
- `mini.spec.js` pasa y la nota del tracker lleva la memoria medida y lo no probado.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-62` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-62: un atajo global abre una ventana pequeña con la conversación más reciente`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-62 de AgentForge V2: «Mini chat».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-62-mini-chat.md

Reglas:
- Sigue las tareas de fase-62-mini-chat.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-62: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-62 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
