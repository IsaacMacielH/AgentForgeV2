# Fase 78. GitHub: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-78` |
| Función | Fila 41 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-78-github-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-78` |
| Depende de | OC-77 (GitHub: lectura con `gh`) |
| Toca | núcleo (Rust) |

## Objetivo

Las órdenes que la interfaz necesita: listar issues y pull requests de un proyecto y leer uno, con sus errores claros. `gh` corre fuera del actor y la respuesta vuelve por un mensaje, como el resto del trabajo lento.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-77` (GitHub: lectura con `gh`, `docs/plan/openchamber/fase-77-github-lectura.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/github.rs` | `Gh`, `GhError` y los tres tipos (OC-77) |
| `crates/af-engine/src/lib.rs` | `Actor::run`, `Message`, `handle` y `self.storage.espacios()` |
| `crates/af-engine/src/viewer.rs` | `diff_job` y `run_diff`: el patrón de trabajo lento con `oneshot` |
| `crates/af-core/src/ipc.rs` | R1 y `every_command_round_trips` |
| `crates/af-core-host/tests/host.rs` | `Core::launch`, `fake_agent()` y `repository` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/github/resources.js` | Listar y leer por orden de la interfaz |
| `packages/web/server/lib/github/provider.js` | Los errores de sesión y de repositorio |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R6, R7.

**`crates/af-core/src/ipc.rs`**, dos órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Lista los issues (`pulls: false`) o las pull requests (`pulls: true`) de un proyecto.
ListGithub { espacio: EspacioId, pulls: bool },
/// Lee un issue o una pull request de un proyecto.
ReadGithub { espacio: EspacioId, pulls: bool, numero: u64 },
```

Respuestas nuevas:

```rust
/// La lista de GitHub de un proyecto.
GithubList {
    /// El repositorio, si se pudo leer.
    repositorio: Option<RepositorioGitHub>,
    /// Los issues o las pull requests.
    items: Vec<ItemGitHub>,
},
/// Un issue o una pull request con su cuerpo.
GithubDetail {
    /// El detalle.
    detalle: DetalleGitHub,
},
```

**Módulo nuevo `crates/af-engine/src/github.rs`:**

```rust
impl Actor {
    /// Resuelve la carpeta del espacio y lanza la lectura fuera del actor.
    pub(crate) fn github_request(&mut self, espacio: &EspacioId, pulls: bool, numero: Option<u64>, reply: oneshot::Sender<CommandResult>);
    /// Vuelve la lectura.
    pub(crate) fn on_github_done(&mut self, job: GithubJob, result: Result<GithubPayload, (ErrorCode, String)>, reply: oneshot::Sender<CommandResult>);
}

pub(crate) enum GithubJob { List { pulls: bool }, Read { pulls: bool, numero: u64 } }
pub(crate) enum GithubPayload { List { repositorio: Option<RepositorioGitHub>, items: Vec<ItemGitHub> }, Detail(DetalleGitHub) }
```

Variante nueva en `Message`:

```rust
GithubDone {
    job: GithubJob,
    result: Result<GithubPayload, (ErrorCode, String)>,
    reply: oneshot::Sender<CommandResult>,
},
```

**Reglas:**

1. Las dos órdenes se atienden en `Actor::run` antes del brazo genérico, con un `oneshot`; en `handle` van a la lista de «esta orden no llega al motor por aquí».
2. `github_request`: busca el espacio en `self.storage.espacios()`; `NotFound` si no existe. Su `carpeta_identidad` tiene que ser una carpeta; si no, `BadRequest` «Este proyecto no tiene carpeta.»
3. Fuera del actor (`tokio::spawn`): `Gh::new(carpeta)` y la llamada. La primera vez, `logged_in()`; si es falso, `NotLoggedIn` sin seguir. Después `repository()` (solo para la lista; si falla, se devuelve la lista sin repositorio y con el error solo si no hay items) y la lista o la lectura. El `Gh` no se guarda entre órdenes: se construye cada vez (localizar `gh` es barato).
4. `on_github_done`: `Err((code, message))` se responde `CommandResult::Error { code, message }`; `Ok(GithubPayload::List { .. })` → `GithubList`; `Ok(Detail(..))` → `GithubDetail`.
5. Traducción de errores, en un solo sitio:

   | `GhError` | `ErrorCode` y mensaje |
   |---|---|
   | `NotFound` | `ProviderMissing`: «No se encontró la CLI de GitHub (gh). Instálala y vuelve a intentarlo.» |
   | `NotLoggedIn` | `ProviderMissing`: «GitHub no tiene sesión: ejecuta gh auth login en una terminal. El login lo haces tú.» |
   | `Failed(m)` con «no está en un repositorio» | `BadRequest`: ese mensaje |
   | `Failed(m)` | `Internal`: `m` |
   | `Timeout` | `Internal`: «GitHub tardó demasiado.» |
   | `Parse(m)` | `Internal`: «No se pudo leer la respuesta de gh: {m}» |
   | `Io(m)` | `Internal`: `m.to_string()` |

6. Para la lista: si `repository()` falla con `Failed`/`NotFound`, se intenta igualmente `issues`/`pulls`; si también falla, se devuelve el primer error. Si la lista sale, `repositorio: None` y los items se enseñan igual.
7. Sin caché: cada orden consulta a `gh`. Como mucho hay dos lecturas a la vez; si hay más, se encolan en un `VecDeque` de trabajos pendientes y se lanza el siguiente al terminar (campo nuevo en `Actor`: `github_jobs: github::Jobs`). El plazo de 60 s de `Gh` acota cada una.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-78 -b task/OC-78-github-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-78
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-78` en `en_curso`, con `"rama": "task/OC-78-github-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-78: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. El contrato y el actor

- **Archivos:** `crates/af-core/src/ipc.rs`, crea `crates/af-engine/src/github.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** las órdenes, las respuestas, el módulo con `github_request`, `on_github_done` y la traducción de errores; el brazo de `Message` y los dos de `Actor::run`; la cola de dos.
- **Aceptación:** compila sin avisos; el round-trip pasa; una orden a un espacio inexistente da `NotFound`.
- **Verificación:** `cargo test -p af-core` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 2. Los tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** un `fake_gh()` como el de OC-77 y, en `Core::launch`, `.env("AF_GH", fake_gh())`. Añade `Core::start_with(vars)` para pasar variables al núcleo en un test concreto.
  1. `the_github_list_comes_from_the_fake_cli`: carpeta con `repository` y un remoto `https://github.com/acme/widgets.git`; conversación; saca su espacio de la instantánea; `ListGithub { pulls: false }` da dos issues con autor y fecha; `ListGithub { pulls: true }` da dos pull requests con rama y base.
  2. `reading_an_issue_brings_its_body_and_comments`: `ReadGithub { pulls: false, numero: 12 }` trae el cuerpo y `comentarios: 2`.
  3. `github_without_session_says_how_to_log_in`: `Core::start_with(&[("AF_FAKE_GH_AUTH", "0")])`; la orden da `ProviderMissing` y el mensaje nombra `gh auth login`.
  4. `a_project_without_a_github_remote_says_so`: carpeta con Git y sin remoto; `BadRequest` con «no está en un repositorio de GitHub».
  5. `github_without_gh_is_provider_missing`: con `AF_GH` a una ruta que no existe (otro `Core::start_with`), `ProviderMissing`.
- **Aceptación:** los cinco pasan.
- **Verificación:** `cargo test -p af-core-host --test host github`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-78` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-78` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- El tablero (OC-79).
- Escribir en GitHub.
- Cachear listas o detalles.
- Refrescar solo cada cierto tiempo.
- Leer los archivos de un pull request o sus revisiones.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El actor se bloquea al listar | La llamada a `gh` se hizo dentro de `handle`. Va en `tokio::spawn` y vuelve por `Message::GithubDone` |
| `AF_GH` no llega al núcleo | `Core::launch` no la pasa, o el test usa el `Core::start` normal. Añádela al arranque de las pruebas |
| El error dice «gh falló» y no qué hacer | Falta la traducción de `GhError` a `ErrorCode`; no devuelvas el `Display` del error tal cual |
| `ListGithub` sin repositorio no enseña nada | Se devolvió `Err` porque `repository()` falló, aunque la lista sí se pudo leer. Intenta la lista igualmente |
| Dos listas a la vez saturan | La cola de dos no existe; añádela |
| El mensaje de una prueba trae el token | `gh` no imprime tokens; no registres su entorno ni su salida completa |

## Definición de hecho

- `ListGithub` y `ReadGithub` responden con los tipos de GitHub, sin bloquear el actor.
- Sin `gh`, sin sesión o sin remoto de GitHub, el mensaje dice exactamente qué hacer.
- Como mucho hay dos lecturas a la vez.
- `AF_GH` permite probar todo con el `gh` falso, sin red ni sesión real.
- Los tests de `af-engine` y los cinco de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-78` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-78: el núcleo lista y lee issues y pull requests de GitHub fuera del actor y dice qué falta si no hay gh, sesión o remoto`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-78` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-78: el núcleo lista y lee issues y pull requests de GitHub fuera del actor y dice qué falta si no hay gh, sesión o remoto`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-78 de AgentForge V2: «GitHub: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-78-github-nucleo.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-77. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-78-github-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-78: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-78 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
