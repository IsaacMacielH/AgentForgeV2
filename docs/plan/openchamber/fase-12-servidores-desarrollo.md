# Fase 12. Servidores de desarrollo a la vista

| | |
|---|---|
| Tarea del tracker | `OC-12` |
| Función | Fila 7 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-12-servidores-desarrollo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-12` |
| Depende de | OC-10 (Acciones de proyecto: núcleo) |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El panel de navegador, cuando está vacío, lista los servidores que escuchan en la máquina y los abre con un clic. Además, una dirección local que aparezca en una terminal se puede abrir en el navegador, y la terminal de una acción con «abrir la dirección» la abre sola.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-10` (Acciones de proyecto: núcleo, `docs/plan/openchamber/fase-10-acciones-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/lib.rs` | En `Actor::handle`, el brazo `Command::GetDiff`: prepara un trabajo dentro del actor y lo espera fuera de él |
| `crates/af-engine/src/viewer.rs` | `diff_job` y `run_diff`: el patrón a copiar |
| `crates/af-workspace/src/git.rs` | La función `run`: cómo se lanza un proceso sin ventana con `af_process::windowless_job` y con plazo |
| `crates/af-core/src/grants.rs` | `path_within` |
| `ui/src/BrowserPanel.tsx` | `START` (`about:blank`), el efecto que coloca la WebView (`place`, `covered`, `browserPlace`), el hueco `browser-view` y `addressOf` |
| `ui/src/TerminalPanel.tsx` | Dónde se crea el terminal de xterm y por dónde le llega la salida |
| `ui/src/App.tsx` | Cómo se abre un panel de navegador (comando `browser` de `paletteCommands`) |
| `docs/research/openchamber-analisis.md`, apartado «Lo observado en vivo» | En Windows, OpenChamber lista todos los puertos, también los del sistema |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/dev-servers/DOCUMENTATION.md` | El servidor informa de puerto y carpeta; la interfaz decide qué enseñar y qué esconder |
| `packages/web/server/lib/dev-servers/parse.js` | Lectura de `netstat` |
| `packages/ui/src/components/browser/BrowserEmptyState.tsx` | La lista «Running dev servers» |
| `packages/ui/src/lib/terminalPreview.ts` | «Abrir vista previa» sobre una dirección local de la terminal |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R6, R7, R10, R11, R12.

**Mejora sobre OpenChamber:** en Windows `netstat` no da la carpeta del proceso. AgentForge la obtiene con `sysinfo` (ya es dependencia del workspace; `Process::cwd()`), y así separa los servidores del proyecto de los demás.

**`crates/af-core/src/ipc.rs`:**

```rust
/// Un puerto local en escucha.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServidorLocal {
    /// El puerto.
    pub puerto: u16,
    /// El proceso que escucha.
    pub pid: u32,
    /// El nombre de su ejecutable.
    pub proceso: String,
    /// Su carpeta de trabajo, si se pudo leer.
    pub carpeta: Option<String>,
    /// Si esa carpeta está dentro de una carpeta de la conversación.
    pub del_proyecto: bool,
}
```

- Orden `ListDevServers { conversation: ConversacionId }` y respuesta nueva `CommandResult::DevServers { servidores: Vec<ServidorLocal> }`.
- `PROTOCOL_VERSION` sube en 1.

**Módulo nuevo `crates/af-engine/src/dev_servers.rs`:**

```rust
/// Los procesos que nunca son un servidor de desarrollo.
const IGNORED: &[&str] = &["system", "svchost.exe", "lsass.exe", "services.exe", "wininit.exe", "spoolsv.exe", "af-core-host.exe", "msedgewebview2.exe"];
const NETSTAT_TIMEOUT: Duration = Duration::from_secs(5);

/// Puerto y pid de cada línea TCP en LISTENING de `netstat -ano -p TCP`. Un puerto, una vez.
pub(crate) fn parse_netstat(output: &str) -> Vec<(u16, u32)>;

/// Lo que hace falta para buscar, sacado del actor.
pub(crate) struct ScanJob { pub roots: Vec<String>, pub own_pid: u32 }

/// Ejecuta `netstat`, lee nombre y carpeta de cada proceso y marca los del proyecto.
pub(crate) async fn scan(job: ScanJob) -> CommandResult;

impl Actor {
    /// Prepara el trabajo: las carpetas de la conversación. `Err` con el error si la conversación no existe.
    pub(crate) fn dev_servers_job(&self, id: &ConversacionId) -> Result<ScanJob, Box<CommandResult>>;
}
```

**Reglas:**

1. `parse_netstat` acepta líneas como `  TCP    127.0.0.1:5173    0.0.0.0:0    LISTENING    1234`. Solo cuenta direcciones locales `127.0.0.1`, `0.0.0.0`, `[::]` y `[::1]`. Ignora el pid 0 y el 4. Si un puerto sale dos veces (IPv4 e IPv6), se queda con la primera.
2. `scan` lanza `netstat.exe -ano -p TCP` como `git.rs` lanza Git (sin ventana, con `NETSTAT_TIMEOUT`). Si falla o vence el plazo, devuelve `CommandResult::Error { code: Internal, message: "no se pudieron leer los puertos en escucha" }`: **nunca una lista vacía que parezca «no hay servidores»**.
3. Con `sysinfo`, para cada pid: nombre del ejecutable y `cwd()`. Descarta los de `IGNORED` (comparando en minúsculas) y el `own_pid`. Un proceso que no se puede leer se conserva con `proceso: "desconocido"` y `carpeta: None`.
4. `del_proyecto` es `true` si `carpeta` está dentro de alguna de `roots` (`path_within`).
5. Orden del resultado: primero los `del_proyecto`, después el resto; dentro de cada grupo, por puerto ascendente.
6. En `Actor::handle`: `Command::ListDevServers { conversation } => match self.dev_servers_job(&conversation) { Ok(job) => dev_servers::scan(job).await, Err(result) => *result }`.
7. Los servidores que corren dentro de WSL no se listan aquí: se declara en «Fuera de alcance».

**Archivo nuevo `ui/src/devServers.ts`**, lógica pura:

```ts
import type { ServidorLocal } from "./generated/ServidorLocal";
/** Los del proyecto y los demás, por separado. */
export function splitServers(list: readonly ServidorLocal[]): { project: ServidorLocal[]; others: ServidorLocal[] };
/** La dirección que abre ese servidor: `http://localhost:<puerto>`. */
export function serverUrl(server: ServidorLocal): string;
/** Las direcciones locales de un texto: http o https sobre localhost, 127.0.0.1, [::1] o un nombre terminado en .localhost, con puerto opcional y ruta. Sin el signo de puntuación final. */
export function localUrls(text: string): string[];
```

**`ui/src/BrowserPanel.tsx`**, cuando la pestaña está en blanco (`state.url === START`, es decir `about:blank`):

- **La WebView del navegador es una ventana aparte que tapa el hueco `browser-view`:** nada que pinte React ahí se ve mientras esté visible. Por eso, con la pestaña en blanco, la WebView se oculta y la lista se pinta en su hueco. En la función `place` del efecto que la coloca, `show` pasa a ser `!blank && !covered(...)`, donde `blank` se lee de un `useRef` que sigue a `state.url === START`; y cuando `blank` cambia hay que volver a llamar a `place`.
- La lista va dentro del `div` `browser-view`, en un contenedor `data-testid="browser-empty"` centrado, de 420 px de ancho como mucho. En cuanto se navega a una dirección, `blank` es `false`, la lista desaparece y la WebView vuelve a mostrarse.
- Al quedar en blanco y al pulsar un `IconButton` «Volver a buscar» (`data-testid="dev-servers-refresh"`), llama a `list_dev_servers`.
- Rótulo «Servidores en marcha». Una fila por servidor del proyecto (`data-testid="dev-server"`): `localhost:<puerto>` y, en tenue, el proceso. Pulsarla navega a `serverUrl`.
- Si hay otros: un botón de texto «Mostrar otros puertos (N)» (`data-testid="dev-servers-others"`) que despliega sus filas, iguales.
- Sin ninguno del proyecto: «No hay ningún servidor en marcha en este proyecto.» Con error: el mensaje del núcleo y el botón de volver a buscar.
- Necesita la conversación actual: pásale su id como prop desde donde se monta.

**`ui/src/TerminalPanel.tsx`:**

- Registra un proveedor de enlaces de xterm (`terminal.registerLinkProvider`) que marca las direcciones de `localUrls` de cada línea. Al activarlas llama a una prop nueva `onOpenUrl(url: string)`.
- Prop nueva `autoOpen: boolean`. Si es `true`, la **primera** dirección local que aparezca en la salida llama a `onOpenUrl` una sola vez por terminal.

**`ui/src/App.tsx`:** `openBrowserAt(url)` abre un panel de navegador nuevo con esa `url` (como el comando `browser`, pasando `url`). Se pasa como `onOpenUrl` a `TerminalPanel`. `autoOpen` es `true` cuando la terminal tiene `accion` y esa acción, en su proyecto, tiene `abrir_url`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-12 -b task/OC-12-servidores-desarrollo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-12
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-12` en `en_curso`, con `"rama": "task/OC-12-servidores-desarrollo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-12: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** receta R1: tipo, orden y respuesta. El brazo de `handle` devuelve de momento `internal("sin implementar")`.
- **Aceptación:** compila; existe `ui/src/generated/ServidorLocal.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. Leer los puertos

- **Archivos:** crea `crates/af-engine/src/dev_servers.rs`; modifica `crates/af-engine/src/lib.rs` y, si `sysinfo` no está entre sus dependencias, `crates/af-engine/Cargo.toml` (añade `sysinfo = { workspace = true }`).
- **Pasos:** escribe el módulo con las reglas 1 a 6. Tests unitarios de `parse_netstat` con una salida de ejemplo que incluya: una línea IPv4 y otra IPv6 del mismo puerto, una en `ESTABLISHED`, una de una IP no local, el pid 4, y cabeceras en español («Conexiones activas»).
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine dev_servers`

### Tarea 3. Test de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** test `a_listening_port_is_listed_with_its_process`: el propio test abre `std::net::TcpListener::bind("127.0.0.1:0")`, toma su puerto, pide `ListDevServers` y comprueba que la respuesta es `DevServers` y contiene ese puerto con `pid == std::process::id()`. Y que una conversación inexistente da `NotFound`.
- **Aceptación:** pasa.
- **Verificación:** `cargo test -p af-core-host --test host listening_port`

### Tarea 4. Lógica de la interfaz

- **Archivos:** crea `ui/src/devServers.ts` y `ui/src/devServers.test.ts`.
- **Pasos:** escribe las tres funciones. Tests de `localUrls`: `http://localhost:5173/`, `https://127.0.0.1:8443/a?b=1`, `http://[::1]:3000`, `http://app.localhost:3000`, una dirección seguida de punto o de paréntesis (no los incluye), `http://ejemplo.com` (no cuenta), dos direcciones en una línea.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- devServers`

### Tarea 5. La lista en el navegador

- **Archivos:** `ui/src/BrowserPanel.tsx` y el archivo que lo monta.
- **Pasos:** aplica el apartado de `BrowserPanel` del diseño.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 6. Enlaces en la terminal

- **Archivos:** `ui/src/TerminalPanel.tsx`, `ui/src/App.tsx`.
- **Pasos:** aplica los apartados de `TerminalPanel` y `App`.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 7. Prueba de la ventana

- **Archivos:** crea `e2e/tests/servidores.spec.js`.
- **Pasos:** en la prueba, arranca con `node:http` un servidor en `127.0.0.1` con puerto 0 que responda una página con el título `Servidor de prueba`, y ciérralo al acabar.
  1. «el navegador vacío lista el puerto y lo abre»: abre una conversación, abre el panel de navegador, despliega `dev-servers-others` (el servidor es de Playwright, no del proyecto), pulsa la fila con ese puerto y comprueba que la barra de direcciones muestra `localhost:<puerto>`.
  2. «una acción con abrir la dirección abre el navegador sola»: crea una acción con comando `echo http://localhost:<puerto>/` y el interruptor activado, lánzala, y comprueba que aparece un panel de navegador con esa dirección.
- **Aceptación:** las dos pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\servidores.spec.js`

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
  3. En `docs/tracker.html`, pon `OC-12` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Servidores que escuchan dentro de WSL.
- Un túnel para servidores de otra máquina.
- Detectar el servidor sin que el usuario abra el navegador ni corra una acción.
- Recordar puertos ocultos por proyecto.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `netstat` abre una ventana negra | No se lanzó con `windowless_job` |
| `Process::cwd()` da `None` para todo | `sysinfo` necesita refrescar los procesos pidiendo también su `cwd`: mira su documentación en `~/.cargo/registry/src/*/sysinfo-0.39.6/` (`ProcessRefreshKind`) |
| El test 3 no ve su puerto | El `TcpListener` se soltó antes de preguntar: mantenlo vivo en una variable hasta el final |
| La salida de `netstat` está en español y no se lee | No dependas de las cabeceras: `LISTENING` no se traduce, pero comprueba el test con «Conexiones activas» |
| La lista de servidores no se ve | La WebView sigue visible encima: con la pestaña en blanco, `place` debe ocultarla |
| La acción abre dos navegadores | `autoOpen` debe actuar una sola vez por terminal: guarda en un `useRef` que ya se abrió |

## Definición de hecho

- El navegador vacío lista los servidores del proyecto y, plegados, los demás; un error se dice como error.
- Una dirección local en una terminal es un enlace que abre el navegador.
- La terminal de una acción con «abrir la dirección» abre el navegador una vez.
- Los tests de `af-engine`, `host.rs`, Vitest y `servidores.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-12` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-12: el navegador lista los puertos locales en escucha y la terminal ofrece abrir las direcciones locales`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-12 de AgentForge V2: «Servidores de desarrollo a la vista».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-12-servidores-desarrollo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-10. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-12-servidores-desarrollo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-12: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-12 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
