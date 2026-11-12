# Guía común del plan de OpenChamber

Reglas y recetas que comparten todas las fases de `docs/plan/openchamber/`. **Léela entera antes de empezar tu fase.** Cada fase dice qué recetas usa (R1, R2…) y no las repite.

El plan lo escribió un modelo con más capacidad que quien lo ejecuta. Las decisiones de diseño (nombres, firmas, dónde va cada cosa) ya están tomadas en tu fase: **no las cambies**. Si algo del plan no coincide con lo que ves en el código, no improvises: detente y dilo (apartado 6).

## 1. Qué estás construyendo

AgentForge V2 es una app de escritorio para Windows que orquesta cuatro CLIs (Claude Code, Codex, OpenCode y Agy). Estas fases le añaden funciones inspiradas en OpenChamber, otra app de código abierto. Se **reimplementan las ideas**: no se copia código de OpenChamber.

Documentos de fondo, por si tu fase los cita:

| Documento | Qué tiene |
|---|---|
| `docs/research/agentforge-estado-actual.md` | Qué hace AgentForge hoy y cómo está organizado |
| `docs/research/openchamber-analisis.md` | Qué es OpenChamber y dónde está cada función suya |
| `docs/research/openchamber-propuesta.md` | Las 41 funciones aprobadas («fila 1», «fila 2»…) |
| `docs/v2/03-sintesis.md` | Decisiones Q1–Q26 del dueño. **Son vinculantes** |
| `docs/v2/04-plan.md` | Arquitectura |
| `docs/design-system.md` | Cómo se hace la interfaz |

## 2. Reglas de trabajo

Vienen de `CLAUDE.md`. Aquí `NN` es el número de tu fase y `<slug>` el de su archivo (`fase-NN-<slug>.md`).

1. **Una fase, una rama y un worktree.** Nunca trabajes en `main` ni en la carpeta principal:

   ```powershell
   git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-NN -b task/OC-NN-<slug> main
   cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-NN
   $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
   ```

   Pon `CARGO_TARGET_DIR` en **cada** terminal nueva antes de usar Cargo.
2. **Primer commit:** el tracker con tu tarea en `en_curso` (receta R13). **Último commit:** el tracker en `hecha`, con fecha y nota.
3. **Commits:** mensaje `OC-NN: <qué cambia>`, en español. Usa la identidad que ya está en `git config`. **Sin** `Co-Authored-By`, sin «Generated with», sin emojis, sin `--author`, sin `--no-verify`.
4. **Prohibido:** `git push`, `git remote`, `gh`, pull requests, `--force`, `reset --hard` sobre `main`, tocar ramas o worktrees de otros.
5. **Un solo Cargo pesado a la vez.** La máquina tiene 12 GB. No lances dos compilaciones en paralelo.
6. **Node:** en un worktree nuevo, `npm --prefix ui ci` y, si vas a usar las pruebas de ventana, `npm --prefix e2e ci`. Después usa siempre `npx --no-install`. No hay linter.
7. **No añadas dependencias** (ni crates ni paquetes de npm) salvo que tu fase lo diga con nombre y versión.
8. **Si una CLI real pide iniciar sesión, detente.** El login lo hace el dueño. Las fases se prueban con `fake-agent`, que no gasta tokens.
9. **No se mide nada de Agy** (Q11).
10. **Al terminar** (tests de la fase en verde):

    ```powershell
    git rebase main
    # Repite la verificación de la fase. Después:
    git -C D:\Documentos\Proyectos\AgentForgeV2 merge --ff-only task/OC-NN-<slug>
    git -C D:\Documentos\Proyectos\AgentForgeV2 worktree remove ..\AgentForgeV2.worktrees\OC-NN
    git -C D:\Documentos\Proyectos\AgentForgeV2 branch -d task/OC-NN-<slug>
    ```

    Si `merge --ff-only` falla, no fuerces nada: detente y dilo.

## 3. Mapa del repositorio

| Carpeta | Qué es | Regla |
|---|---|---|
| `crates/af-core` | Contratos: `ipc.rs` (órdenes, respuestas, eventos), `model.rs` (entidades), `agent.rs` | Sin IO ni tokio |
| `crates/af-engine` | El actor: toda la lógica | Un solo hilo lógico; nada lento dentro (R6) |
| `crates/af-storage` | SQLite | Síncrono; solo lo usa el actor |
| `crates/af-providers` | Drivers de las CLIs y manifiestos `manifests/*.toml` | Sans-IO: reciben líneas y devuelven acciones |
| `crates/af-workspace` | Rutas, Git, snapshots | Todo Git pasa por `git.rs`, que lo neutraliza |
| `crates/af-process` | Procesos, Job Objects, ConPTY | No lo toques salvo que tu fase lo diga |
| `crates/af-core-host` | Binario del núcleo; `tests/host.rs` son los tests de punta a punta del núcleo | |
| `crates/af-app` | Binario de Tauri: puente con el núcleo y navegador | No tiene lógica de producto |
| `crates/af-mcp` | Puente MCP que las CLIs lanzan | |
| `crates/fake-agent` | CLI simulada para tests | |
| `ui/src` | Interfaz en React | Sin lógica de negocio; `ui/src/generated` **no se edita a mano** |
| `e2e` | Pruebas de la ventana real con Playwright | |

**Dos reglas de arquitectura que no se rompen:**

- La interfaz no decide nada: pide con una orden (`send({ type: "…" })`) y pinta lo que el núcleo le manda.
- Lo que debe seguir funcionando con la ventana cerrada (colas, bucles, temporizadores) vive en `af-engine`.

**Idioma del código:** las órdenes y eventos van en inglés (`SendMessage`, `ConversationChanged`); las entidades del modelo y sus campos, en español (`Conversacion`, `modo_permisos`); los comentarios y los textos de la interfaz, en español. `missing_docs` está activo: **todo lo público lleva comentario `///`**.

## 4. Recetas

### R1. Añadir una orden al núcleo

1. `crates/af-core/src/ipc.rs`: añade la variante a `enum Command`, con `///` en ella y en cada campo. El nombre que ve la interfaz es el de la variante en `snake_case` (`QueueMessage` es `"queue_message"`).
2. En el mismo archivo, test `every_command_round_trips`: añade un ejemplo de la variante a la lista `commands`.
3. Si la respuesta no cabe en una variante de `CommandResult` que ya exista (`Done`, `Error`, `Conversation`…), añade una, con `///`.
4. Sube `PROTOCOL_VERSION` en 1. **Una vez por fase**, aunque añadas varias órdenes.
5. `crates/af-engine/src/lib.rs`, `Actor::handle`: añade el brazo del `match` que llama a tu método. El `match` es exhaustivo: no compila hasta que lo añadas.
6. Escribe el método en el módulo que diga tu fase, dentro de un `impl Actor { … }`.
7. Regenera los tipos: `cargo test -p af-core`. Cambian archivos en `ui/src/generated/`: **inclúyelos en el commit**.
8. Busca `PROTOCOL_VERSION` y el número anterior en `e2e/` (`grep -rn "protocol" e2e --include=*.js --include=*.mjs`): algunos scripts lo llevan escrito y hay que subirlo también.
9. En la interfaz: `import { send } from "./core"` y `await send({ type: "queue_message", … })`. Devuelve un `CommandResult`; comprueba `result.type === "error"`.

### R2. Añadir un evento

1. `ipc.rs`: variante nueva en `enum CoreEvent`, con `///`.
2. En el actor: `self.emit(CoreEvent::TuEvento { … });` justo después de cambiar el estado.
3. Si el dato debe estar al abrir la ventana, añádelo también a `struct Snapshot` y rellénalo en `Actor::snapshot` (`lib.rs`).
4. `cargo test -p af-core`.
5. `ui/src/store.ts`: campo nuevo en `State` e `initialState`, cópialo en el caso `"snapshot"` del `reducer`, y añade el `case` en `applyEvent`. TypeScript no compila hasta que el `switch` cubra el evento.
6. Test en `ui/src/store.test.ts`: el evento cambia el estado.

### R3. Añadir un campo a una entidad guardada

`Conversacion`, `Espacio`, `Mensaje`, `Tarea` y `Concesion` se guardan como JSON en una columna `data`. Un campo nuevo **no necesita migración** si lleva `#[serde(default)]`:

```rust
/// Para qué sirve.
#[serde(default)]
pub nuevo_campo: Option<String>,
```

Después: arregla cada sitio donde se construye el struct (el compilador los señala), `cargo test -p af-core` y usa el campo en la interfaz. Un tipo nuevo usado en el modelo lleva `#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]` y `#[ts(export)]`. Un `u64` que viaja a la interfaz lleva `#[ts(type = "number")]` (o `"number | null"` si es `Option`).

### R4. Guardar un ajuste global

Los ajustes van en la tabla `settings` (clave y valor JSON). Patrón de `crates/af-engine/src/roles.rs`:

```rust
const MI_CLAVE: &str = "mi_ajuste";
// Leer, al arrancar: en `Engine::start` (lib.rs), junto a `actor.load_roles();`
let valor: Option<MiTipo> = self.read_json(MI_CLAVE);
// Guardar:
if let Err(error) = self.write_json(MI_CLAVE, &valor) { return internal(&error); }
```

`read_json` y `write_json` son métodos privados de `roles.rs`: si tu módulo es otro, hazlos `pub(crate)` en esa misma fase. Un ajuste que la interfaz muestra necesita su campo en `Snapshot` y un evento (R2).

### R5. Añadir una tabla

1. `crates/af-storage/src/lib.rs`: añade **al final** de `MIGRATIONS` un `M::up("CREATE TABLE … STRICT;")`. **Nunca edites una migración que ya existe.**
2. Añade los métodos a `impl Storage`, con `///` y su apartado `# Errors`, como los que hay.
3. Test en el módulo `tests` del mismo archivo: guardar, leer, borrar, y reabrir la base (`Storage::open` dos veces sobre el mismo archivo).
4. Verifica con `cargo test -p af-storage`.

### R6. Trabajo lento fuera del actor

El actor atiende un mensaje cada vez. Git, la red, leer un archivo grande o esperar a un proceso **no** se hacen dentro: bloquearían todas las conversaciones.

1. Añade una variante a `enum Message` (`lib.rs`) con el resultado.
2. Lanza el trabajo con `tokio::spawn(async move { … let _ = messages.send(Message::TuResultado { … }).await; })`, con `let messages = self.messages.clone();` antes.
3. Atiende la variante en el `match` de `Actor::run`.

Ejemplos que ya existen: `Message::TurnReady` (`begin_turn`) y `Message::WorktreeReady` (`orchestration.rs`).

### R7. Test del núcleo con fake-agent

Los tests de punta a punta del núcleo están en `crates/af-core-host/tests/host.rs`. Arrancan un núcleo real con `fake-agent` en el lugar de las cuatro CLIs.

```rust
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn el_nombre_dice_lo_que_se_comprueba() {
    let core = Core::start();
    let mut client = core.client().await;
    let id = client.new_conversation(core.dir.path()).await;
    client.say(&id, "hola").await;
    assert_eq!(client.wait_turn(&id).await, TurnState::Idle);
    let messages = client.messages(&id).await;
    // …
}
```

Ayudas que ya existen: `Core::start`, `core.restart()`, `client.call(Command::…)`, `client.snapshot()`, `client.say`, `client.wait_turn`, `client.messages`, `client.wait_approvals`, `client.resolve`, `client.set_mode`, `text_of(&mensaje)`, `error_code(&resultado)`.

`fake-agent` decide qué hace por **palabras del mensaje** (`crates/fake-agent/src/claude.rs`, función `run`): `slow` (tarda y escribe «trozo 1», «trozo 2»…), `tool`, `denied`, `edit <archivo>`, `bash <comando>`, `args` (responde con su línea de comandos), `context` (responde con el contexto que recibió), `usage-limit`, `auth-error`, `crash`. Cualquier otro texto: responde «Turno N. …». Si tu fase necesita un comportamiento nuevo, añade una palabra allí y dilo en su comentario de cabecera.

Ejecuta solo tus tests: `cargo test -p af-core-host --test host <parte_del_nombre>`. Los nombres de test van en inglés y en minúsculas, como los demás.

### R8. Herramienta MCP nueva para los agentes

Las CLIs lanzan `af-mcp`, que reenvía cada llamada al núcleo.

1. `crates/af-mcp/src/main.rs`: define la herramienta con `define(nombre, descripción, propiedades, requeridos)` en la lista de su grupo, y añade su nombre a la constante del grupo. Los grupos llegan en la variable `AF_BRIDGE_TOOLS` (`approve`, `orquestar`, `worker`, `navegador`); `Roles::parse` los lee.
2. `crates/af-engine/src/lib.rs`, `prepare_bridge`: es donde se decide qué grupos recibe cada turno.
3. `crates/af-engine/src/orchestration.rs`, `on_orchestrate`: es donde llega la llamada. Devuelve `tool_result(texto)` o `tool_error(texto)`.
4. **Lo que devuelve una herramienta con contenido ajeno se marca como dato**, no como instrucciones (mira `as_data` en `crates/af-engine/src/browser.rs`).
5. Tests: uno en `af-mcp` (la herramienta aparece solo en su grupo) y uno en `host.rs`.

### R9. Comando de Tauri nuevo

Solo para lo que **tiene** que hacer la ventana (diálogos del sistema, el navegador, abrir otra app). Lo demás es una orden del núcleo (R1).

1. Escribe la función con `#[tauri::command]` en el archivo de `crates/af-app/src/` que diga tu fase.
2. `crates/af-app/src/main.rs`: añádela a `tauri::generate_handler![…]`.
3. `crates/af-app/build.rs`: añade su nombre a la lista de `commands(&[…])`.
4. `crates/af-app/capabilities/default.json`: añade `"allow-<nombre-con-guiones>"` a `permissions` y actualiza la frase de `description`.
5. `ui/src/core.ts`: una función que llama a `invoke("<nombre>", { … })`.
6. Compila: `cargo build -p af-app`. El archivo `permissions/autogenerated/<nombre>.toml` se genera solo: inclúyelo en el commit.

### R10. Interfaz

- **Lee `docs/design-system.md` antes de tocar un `.tsx`.** Resumen: solo clases del tema (`bg-card`, `text-muted-foreground`…), ningún hexadecimal ni `rgb()`, y los componentes de `ui/src/ui/` (`Button`, `IconButton`, `Menu`, `Select`, `Segmented`, `Switch`, `Popover`, `Dialog`, `Tooltip`, `Tabs`, `Field`, `ScrollArea`, `useToast`) antes que un elemento a mano.
- **Lógica pura aparte:** lo que se pueda calcular sin React va en un `.ts` con su `.test.ts` (Vitest), como `search.ts`, `sidebarView.ts` o `layout.ts`. El `.tsx` solo pinta.
- **Todo control tiene nombre** (texto, `label` en `IconButton` o `aria-label`) y un `data-testid` si una prueba lo va a buscar.
- **Icono nuevo:** añade `Nombre: "símbolo_de_material"` a `ICONS` en `ui/scripts/icons.mjs` y ejecuta `node ui/scripts/icons.mjs` (necesita red). Confirma en el commit el `ui/src/icons/index.tsx` generado. Si no hay red, usa un icono que ya exista y dilo en la nota del tracker.
- **Atajo nuevo:** una entrada en `SHORTCUTS` (`ui/src/shortcuts.ts`), `useShortcut("id", …)` donde se atiende y `shortcutLabel("id")` en su tooltip. `shortcuts.test.ts` falla si dos atajos chocan.
- **Sección nueva de Ajustes:** una entrada en la lista de secciones de `ui/src/Settings.tsx` (`{ id, label, description }`) y su contenido con los componentes `Group` y `Row` de ese archivo.
- **Comando nuevo del buscador (`Ctrl+K`, modo Comandos):** una entrada en `paletteCommands` de `ui/src/App.tsx`.
- **Preferencias de vista** (lo que es de esta ventana y no del núcleo): `localStorage` con clave `af.<algo>`, siempre dentro de `try { … } catch { }`.
- **Textos:** en español, de tú, sin punto final en botones.

### R11. Verificar la interfaz

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
```

Los dos deben pasar. Si `cargo test -p af-core` cambió `ui/src/generated`, hazlo antes.

### R12. Prueba de la ventana (Playwright)

Solo si tu fase la pide. Abre la app real con `fake-agent`.

```powershell
powershell -File e2e\compilar.ps1          # compila la interfaz y los binarios (tarda)
cd e2e
npx --no-install playwright test tests\<tu-archivo>.spec.js
```

- Copia la estructura de `e2e/tests/buscar.spec.js`: `new Entorno()` en `beforeEach`, `entorno.dispose()` en `afterEach`, `const { page } = await entorno.open()`.
- Ayudas de `e2e/harness.js`: `openConversation(page)`, `say(page, texto)`, `openSettings(page, sección)`, `startSlowTurn(page, entorno)`.
- Busca los elementos por `data-testid` o por su nombre accesible.
- **Una sola ejecución de Playwright a la vez** en la máquina.
- Si la prueba falla una vez y pasa al repetirla con la máquina cargada, anótalo en la nota del tracker: no la borres ni la marques como omitida.

### R13. Actualizar el tracker

`docs/tracker.html` tiene un bloque `<script type="application/json" id="datos">`. **Edita solo ese bloque**, y dentro de él solo la línea de tu tarea (hito `OC`) y el campo `actualizado` (la fecha de hoy):

```json
{ "id": "OC-NN", "titulo": "…", "estado": "en_curso", "rama": "task/OC-NN-<slug>", "fecha": "2026-MM-DD", "nota": "…" }
```

- Estados: `pendiente` → `en_curso` (primer commit) → `hecha` (último commit, con todo verificado). Usa `revision` en lugar de `hecha` solo si quedó algo que debe decidir el dueño, y di qué en `nota`. Si te bloqueas, `bloqueada` con el motivo en `nota`.
- `nota` al terminar: qué ejecutaste y con qué resultado («af-engine 62 tests, host.rs 4 nuevos, Vitest 250»), y qué **no** pudiste comprobar. Sin comillas dobles dentro del texto: usa «».
- El archivo debe seguir siendo JSON válido: una coma mal puesta deja el tracker en blanco. Compruébalo abriéndolo en un navegador.

### R14. Mirar OpenChamber

Cada fase cita rutas de OpenChamber «para entender la idea». Mirarlas es **opcional**: el diseño de tu fase ya está decidido. Si quieres verlas:

```powershell
git clone --depth 1 --branch v2.7.1 https://github.com/openchamber/openchamber.git $env:TEMP\openchamber-v2.7.1
```

Fuera de AgentForge, solo para leer. Licencia MIT (© 2025 Bohdan Triapitsyn). **No copies código:** es TypeScript sobre otra arquitectura y otro sistema de diseño.

## 5. Verificación estándar

Cada tarea de tu fase trae su comando. Además, antes del último commit:

| Si tocaste | Ejecuta |
|---|---|
| Cualquier crate | `cargo fmt --all` y `cargo clippy -p <crate> --all-targets -- -D warnings` por cada crate tocado |
| `af-core` | `cargo test -p af-core` (y confirma `ui/src/generated`) |
| `af-engine`, `af-storage`, `af-providers`, `af-workspace`, `af-mcp` | `cargo test -p <crate>` |
| El actor o el protocolo | `cargo test -p af-core-host --test host` (entero: tarda varios minutos) |
| `ui/` | `npm --prefix ui run typecheck` y `npm --prefix ui run test` |
| Algo que se ve en la ventana | La prueba de Playwright de tu fase (R12) |

**Di siempre qué ejecutaste y con qué resultado.** Si algo no se pudo comprobar, dilo en la nota del tracker. Un test que ya fallaba antes de tu cambio (compruébalo en `main`) se anota, no se arregla ni se silencia.

Nunca hagas pasar una comprobación quitando el test, añadiendo `#[ignore]`, `#[allow(…)]`, `// @ts-ignore` o `as any`.

## 6. Si algo no cuadra

Detente y escribe en tu respuesta final, sin tocar más código:

1. Qué dice el plan (archivo y tarea).
2. Qué has encontrado (archivo y línea).
3. Qué opciones ves.

Y deja la tarea en `bloqueada` en el tracker, con ese resumen en `nota`. Casos típicos: una función que el plan nombra ya no existe o tiene otra firma; una fase previa no está `hecha`; un test de otra fase falla; el plan contradice una decisión Q.

**No son motivo para detenerse:** un nombre de variable local distinto, un import que falta, un test que hay que adaptar porque añadiste un campo. Eso se resuelve.
