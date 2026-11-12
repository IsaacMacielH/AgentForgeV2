# Fase 23. Conversaciones sin proyecto

| | |
|---|---|
| Tarea del tracker | `OC-23` |
| Función | Fila 16 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-23-chats-sin-proyecto` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-23` |
| Depende de | Ninguna |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Empezar una conversación sin elegir carpeta: un «chat». El núcleo le crea una carpeta vacía propia dentro de sus datos, y la barra lateral los agrupa en una sección «Chats» aparte de los proyectos.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/lib.rs` | `create_conversation` entera |
| `crates/af-engine/src/organize.rs` | `delete_conversation`, `family_of`, `forget_conversation` |
| `crates/af-core/src/model.rs` | `Espacio` |
| `crates/af-core/src/paths.rs` | Cómo se decide la carpeta de datos |
| `ui/src/projects.ts` | `projectsOf` |
| `ui/src/Sidebar.tsx` | La sección «Proyectos», su cabecera con «Crear nuevo proyecto» y cómo pinta una conversación |
| `ui/src/sidebarView.ts` | Agrupar y ordenar |
| `ui/src/NewConversation.tsx`, `ui/src/Home.tsx` | Las pantallas de empezar |
| `ui/src/Composer.tsx` | `ProjectPicker`, `EnvironmentPicker` y el aviso «sin Git» |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/chats.mdx` | Un chat es una conversación fuera de cualquier proyecto, en una carpeta propia y vacía, con su sección en la barra lateral |
| `packages/ui/src/lib/chatDirectories.ts` | Dónde viven esas carpetas |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R7, R10, R11, R12.

**Núcleo.**

- `Espacio` gana `#[serde(default)] pub chats: bool`. Hay **un solo** espacio con `chats: true`: `nombre: "Chats"`, `carpeta_identidad: None`. Se crea la primera vez que hace falta.
- Orden nueva `CreateChat`, sin campos. Responde `CommandResult::Conversation { info }`. `PROTOCOL_VERSION` sube en 1.
- En `create_conversation`, extrae lo que va desde construir el `ConversationInfo` hasta el final a un método privado:

  ```rust
  /// Crea la conversación en ese espacio con esa primera carpeta.
  fn new_conversation_in(&mut self, espacio: Espacio, ruta: String, es_git: bool) -> CommandResult;
  ```

  `create_conversation` debe comportarse exactamente igual que antes.
- Método nuevo `pub(crate) fn create_chat(&mut self) -> CommandResult`:
  1. Busca el espacio de chats en `self.storage.espacios()`; si no existe, lo crea, lo guarda y emite `EspacioChanged`.
  2. Crea la carpeta `data_dir/chats/<AAAA-MM-DD>/<id>`, donde `<id>` es `self.next_id("chat")` y la fecha es la de hoy en UTC (calcúlala a partir de `now_ms()` sin añadir dependencias). `create_dir_all`; si falla, `internal(...)`.
  3. `self.new_conversation_in(espacio, ruta, false)`.
- Al borrar una conversación (`delete_conversation`), **después** de borrarla: si su espacio es el de chats y su primera raíz está dentro de `data_dir/chats` (compara rutas canónicas con `path_within`), borra esa carpeta con `remove_dir_all`. Un fallo solo se registra. Nunca borres nada fuera de `data_dir/chats`.
- Un chat es una conversación normal en todo lo demás: mismos permisos, mismas CLIs, misma cola.

**Interfaz.**

- `ui/src/projects.ts`: `projectsOf` deja fuera el espacio con `chats: true`. Función nueva `export function chatsOf(state: Pick<State, "espacios" | "conversations">): ConversationInfo[]`: las conversaciones de ese espacio que no son workers ni están archivadas, de la más reciente a la más antigua.
- `ui/src/Sidebar.tsx`: sección nueva «Chats» **encima** de «Proyectos», con la misma cabecera plegable, un `IconButton` «Nuevo chat» (`data-testid="new-chat"`) y las filas de `chatsOf`, pintadas con el mismo componente de fila que las demás conversaciones (mismo menú: renombrar, fijar, archivar, borrar). Muestra 5 y un «Mostrar más». Sin chats, la sección muestra solo su cabecera. El estado plegado se recuerda en `localStorage` con `af.sidebar.chatsPlegados`.
- `ui/src/App.tsx`: `newChat()` llama a `create_chat` y selecciona la conversación devuelta. Comando del buscador `{ id: "new-chat", label: "Nuevo chat sin proyecto" }`.
- `ui/src/NewConversation.tsx`: un botón más, «Chat sin proyecto» (`data-testid="choose-chat"`), que llama a `newChat`.
- `ui/src/Composer.tsx`: prop nueva `isChat: boolean`. Con `true`: en lugar de `ProjectPicker` y `EnvironmentPicker`, el texto fijo «Chat sin proyecto» en `text-sm text-muted-foreground`; no se pinta el aviso «sin Git, sin diff verificado» ni su botón `git init`; el selector de Orquestar sigue igual.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-23 -b task/OC-23-chats-sin-proyecto main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-23
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-23` en `en_curso`, con `"rama": "task/OC-23-chats-sin-proyecto"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-23: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, y las construcciones de `Espacio` que señale el compilador.
- **Pasos:** el campo y la orden (receta R1), con brazo provisional.
- **Aceptación:** compila.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Crear y borrar chats

- **Archivos:** `crates/af-engine/src/lib.rs`, `crates/af-engine/src/organize.rs`.
- **Pasos:** `new_conversation_in`, `create_chat` y la limpieza al borrar. Test unitario de la función que da la fecha `AAAA-MM-DD` a partir de milisegundos (por ejemplo, `1_700_000_000_000` es `2023-11-14`).
- **Aceptación:** los tests de `af-engine` pasan.
- **Verificación:** `cargo test -p af-engine` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `a_chat_gets_its_own_empty_folder_and_works`: `CreateChat` devuelve una conversación cuya primera raíz existe, está vacía y cuelga de `<datos>/chats`; un turno en ella termina `Idle`; la instantánea tiene un espacio con `chats: true`.
  2. `two_chats_share_the_space_and_not_the_folder`: dos chats, mismo espacio, raíces distintas.
  3. `deleting_a_chat_removes_its_folder_and_nothing_else`: tras `DeleteConversation`, la carpeta del chat ya no existe y la del otro chat sí.
  4. `creating_a_conversation_in_a_folder_still_works_the_same`: `CreateConversation` sobre una carpeta sigue creando su espacio con `chats: false`.
- **Aceptación:** los cuatro pasan.
- **Verificación:** `cargo test -p af-core-host --test host chat`

### Tarea 4. La barra lateral

- **Archivos:** `ui/src/projects.ts`, `ui/src/projects.test.ts`, `ui/src/Sidebar.tsx`, `ui/src/App.tsx`.
- **Pasos:** `projectsOf` y `chatsOf` con tests, la sección «Chats», `newChat` y el comando.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Empezar y escribir

- **Archivos:** `ui/src/NewConversation.tsx`, `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`.
- **Pasos:** el botón «Chat sin proyecto» y la prop `isChat`.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 6. Prueba de la ventana

- **Archivos:** crea `e2e/tests/chats.spec.js`.
- **Pasos:**
  1. «un chat se empieza sin elegir carpeta»: pulsa `new-chat`; aparece el compositor con «Chat sin proyecto»; envía `hola`; el turno termina y la conversación está bajo «Chats», no bajo «Proyectos».
  2. «un chat no muestra el aviso de Git»: `root-no-git` no existe en un chat.
- **Aceptación:** pasan, y `nueva-conversacion.spec.js` y `barra-lateral.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\chats.spec.js tests\nueva-conversacion.spec.js tests\barra-lateral.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-23` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Convertir un chat en una conversación de proyecto, o al revés.
- Borrar carpetas de chats antiguos de forma automática.
- Elegir dónde se guardan los chats.
- Notas o planes propios de los chats.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Los chats salen también como un proyecto «Chats» | `projectsOf` no filtra `chats` |
| Añadir una carpeta a un chat lo deja raro | Es válido: sigue siendo un chat con una carpeta más. No lo impidas |
| Se borra una carpeta que no es del chat | Falta la comprobación con `path_within` sobre rutas canónicas |
| `create_conversation` cambia de comportamiento | La extracción a `new_conversation_in` movió algo de más: los tests que ya existían lo detectan |

## Definición de hecho

- «Nuevo chat» crea una conversación usable sin elegir carpeta.
- Los chats tienen su sección y no aparecen como proyecto.
- Borrar un chat borra su carpeta y solo esa.
- Los tests de `af-engine`, `host.rs`, Vitest y `chats.spec.js` pasan, y las pruebas de la barra lateral no se rompen.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-23` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-23: se puede empezar un chat sin elegir carpeta, en una carpeta propia y desechable`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-23 de AgentForge V2: «Conversaciones sin proyecto».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-23-chats-sin-proyecto.md

Reglas:
- Sigue las tareas de fase-23-chats-sin-proyecto.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-23: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-23 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
