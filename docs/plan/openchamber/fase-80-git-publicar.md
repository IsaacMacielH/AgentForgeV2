# Fase 80. Git: push, pull y pull requests

| | |
|---|---|
| Tarea del tracker | `OC-80` |
| Función | Filas 26 y 41 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-80-git-publicar` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-80` |
| Depende de | OC-52 (Panel de Git: ramas, historial y stash), OC-79 (GitHub: tablero y empezar desde un issue) |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Cerrar el círculo del panel de Git: publicar la rama actual en su remoto, traer lo que haya sin crear un commit de fusión y abrir una pull request con `gh` desde la rama publicada.

**Esta fase está bloqueada en el tracker a propósito.** Depende de una decisión del dueño: si AgentForge puede publicar en sus repositorios (`docs/antigravity-reference/gap-analysis.md` decía que no aplica, y `CLAUDE.md` prohíbe `git push` a los agentes). No empieces hasta que el dueño la ponga en `pendiente` y confirme por escrito que la app puede hacerlo. Si sigue en `bloqueada`, detente y dilo.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-52` (Panel de Git: ramas, historial y stash, `docs/plan/openchamber/fase-52-git-panel-ramas.md`); `OC-79` (GitHub: tablero y empezar desde un issue, `docs/plan/openchamber/fase-79-github-tablero.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/git.rs` | `execute`, `run`, `raw`, `GitError` y la neutralización |
| `crates/af-workspace/src/branches.rs` | `branches`, `current_branch` y `valid_branch_name` (OC-35) |
| `crates/af-workspace/src/github.rs` | `Gh` y `logged_in` (OC-77) |
| `crates/af-engine/src/git_panel.rs` | El estado del panel y sus órdenes (OC-50) |
| `ui/src/GitPanel.tsx` | La cabecera y las acciones del panel (OC-51 y OC-52) |
| `docs/v2/03-sintesis.md` | Q12 y Q19, y lo que se decidió sobre remotos |
| `CLAUDE.md` | La regla que hoy prohíbe publicar a un agente |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/git/` | Publicar y traer desde el panel |
| `packages/web/server/lib/github/pull-requests.js` | Abrir una pull request desde la rama |
| `packages/ui/src/components/views/git/` | Los botones y sus confirmaciones |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R6, R7, R10, R11, R12.

**`crates/af-workspace/src/git.rs`:**

```rust
impl Git {
    /// Trae la rama actual de su remoto sin fusionar: `pull --ff-only`.
    pub async fn pull_ff_only(&self) -> Result<()>;
    /// Publica la rama actual en `origin`, creándola si hace falta. Nunca fuerza.
    pub async fn push_current(&self, branch: &str) -> Result<()>;
    /// Trae las referencias de `origin` sin tocar el árbol.
    pub async fn fetch_origin(&self) -> Result<()>;
}
```

Órdenes exactas: `pull --ff-only --no-rebase`; `push --porcelain --set-upstream origin <rama>`; `fetch --prune origin`. Las tres con `self.run` (entorno permitido, hooks vacíos, `GIT_TERMINAL_PROMPT=0`) y el plazo de 120 s. `push_current` valida la rama con `valid_branch_name`; ninguna de las tres acepta `--force`, `--all`, `--tags` ni un remoto distinto de `origin`.

**`crates/af-workspace/src/github.rs`:**

```rust
impl Gh {
    /// Abre una pull request y devuelve su dirección.
    pub async fn create_pull(&self, title: &str, body: &str, base: &str, draft: bool) -> Result<String, GhError>;
}
```

Ejecuta `pr create --title <título> --body-file - --base <base> [--draft]` y escribe el cuerpo por `stdin` (no pasa por el argv). La base se valida con `valid_branch_name`. Devuelve la última línea no vacía de la salida, que es la URL.

**`crates/af-core/src/ipc.rs`**, tres órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Trae la rama actual sin fusionar.
PullGit { conversation: ConversacionId, root: RaizId },
/// Publica la rama actual en origin.
PushGit { conversation: ConversacionId, root: RaizId },
/// Abre una pull request desde la rama publicada.
CreatePullRequest { conversation: ConversacionId, root: RaizId, titulo: String, cuerpo: String, base: String, borrador: bool },
```

`PullGit` y `PushGit` responden `CommandResult::Done` con el texto de Git en un evento nuevo `CoreEvent::GitProgress { conversation: String, texto: String }` (o, si el panel ya tiene uno, el que exista); `CreatePullRequest` responde `CommandResult::PullRequest { url: String }`.

**Reglas del núcleo:**

1. Las tres órdenes se atienden fuera del actor (R6), como `ListGithub`: el trabajo va en `tokio::spawn` y vuelve por `Message::GitPublished { reply, result }`.
2. `PullGit`: si la rama no tiene upstream, `BadRequest` «Esta rama no tiene remoto: publícala primero.»; si `pull --ff-only` falla, se devuelve el texto de Git (conflicto, divergencia) y **no se intenta nada más**. No hay `merge`, ni `rebase`, ni `stash` automático.
3. `PushGit`: como mucho una publicación a la vez en toda la app (`AtomicBool` en el actor); con otra en curso, `BadRequest` «Ya hay una publicación en curso.» No se publica una rama que no sea la actual.
4. `CreatePullRequest`: exige que la rama tenga upstream y que `gh` tenga sesión; título de 1 a 200 caracteres y cuerpo de hasta 60 000; la base, válida y distinta de la actual. Si `gh` falla, se devuelve su mensaje.
5. Nunca se guarda ni se registra una credencial. `gh` y Git usan la sesión del dueño.

**Interfaz, en `ui/src/GitPanel.tsx`:**

1. En la cabecera, tres botones con confirmación: `IconButton` «Traer» (`data-testid="git-pull"`), `IconButton` «Publicar» (`git-push`) y `Button` «Pull request» (`git-pr`), deshabilitados sin remoto o con cambios sin confirmar.
2. Cada uno abre un `Dialog` que dice el remoto, la rama y lo que va a pasar. «Publicar» avisa: «Se enviará la rama <rama> a origin. No se puede deshacer desde aquí.» Ninguno tiene una casilla de «no volver a preguntar».
3. Mientras corre, el botón dice «Publicando…», «Trayendo…» o «Abriendo…» y los tres quedan deshabilitados. Al terminar, `useToast` con el resultado; con una pull request, el enlace se copia al portapapeles.
4. Con un error de Git, se enseña su texto tal cual en el diálogo, sin interpretarlo.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-80 -b task/OC-80-git-publicar main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-80
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-80` en `en_curso`, con `"rama": "task/OC-80-git-publicar"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-80: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. La decisión

- **Pasos:** abre `docs/tracker.html` y comprueba el estado de `OC-80`. Si sigue en `bloqueada`, **detente aquí**: escribe en tu respuesta final que la fase espera la decisión del dueño y no toques nada más. Si el dueño la puso en `pendiente`, sigue.
- **Aceptación:** el tracker dice `pendiente` o `en_curso`, y hay una nota del dueño que autoriza publicar.

### Tarea 1. Git y `gh`

- **Archivos:** `crates/af-workspace/src/git.rs`, `crates/af-workspace/src/github.rs`.
- **Pasos:** `pull_ff_only`, `push_current`, `fetch_origin` y `create_pull`, con tests sobre repositorios temporales y el `gh` falso: un `pull` al día no cambia nada; uno divergente devuelve el error y no crea un commit; un `push` crea la rama en un remoto local (`git init --bare`); `create_pull` manda el cuerpo por `stdin` y devuelve la URL.
- **Aceptación:** `cargo test -p af-workspace` en verde.
- **Verificación:** `cargo test -p af-workspace` y `cargo clippy -p af-workspace --all-targets -- -D warnings`

### Tarea 2. El núcleo

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/git_panel.rs` (o el módulo del panel de Git), `crates/af-engine/src/lib.rs`.
- **Pasos:** las tres órdenes, sus respuestas, el evento de progreso y el trabajo fuera del actor.
- **Aceptación:** compila sin avisos; sin remoto, `PullGit` da `BadRequest`; dos `PushGit` a la vez, uno espera o se rechaza con el mensaje previsto.
- **Verificación:** `cargo test -p af-core` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. La interfaz y sus pruebas

- **Archivos:** `ui/src/GitPanel.tsx`, `e2e/tests/git-publicar.spec.js`.
- **Pasos:** los cuatro puntos de la interfaz. En la prueba de la ventana, con un remoto local desnudo y el `gh` falso: publica una rama, comprueba que existe en el remoto; trae sin cambios; abre una pull request y comprueba el aviso con la URL. «Publicar» dos veces seguidas no duplica la rama.
- **Aceptación:** el test pasa; ningún diálogo se cierra solo.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests/git-publicar.spec.js`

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
  3. En `docs/tracker.html`, pon `OC-80` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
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
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-80` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- `--force`, `--force-with-lease`, `--all`, `--tags`, `--mirror` o cualquier variante que reescriba lo publicado.
- `merge`, `rebase` o `stash` automáticos: si el pull no es de avance rápido, se dice y no se hace nada.
- Publicar otra rama que no sea la actual.
- Remotos que no se llamen `origin`.
- Firmar commits, cambiar la identidad o tocar la configuración de Git.
- Comentar, cerrar, fusionar o aprobar la pull request.
- Guardar el token de `gh`.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `push` pide credenciales y se queda | `GIT_TERMINAL_PROMPT=0`: falla con el mensaje de Git en vez de esperar |
| `pull` crea un commit de fusión | Se usó `pull` sin `--ff-only` |
| La rama se publica dos veces | Falta el `AtomicBool` o la comprobación de upstream |
| La pull request sale con el cuerpo vacío | El cuerpo no viajó por `stdin` (`--body-file -`) |
| La prueba toca el remoto real | El remoto tiene que ser un `git init --bare` en una carpeta temporal; nunca un remoto del dueño |
| El dueño no ha decidido y se implementó igual | La tarea 0 no se respetó: esta fase espera una decisión explícita |

## Definición de hecho

- El panel publica la rama actual en `origin`, trae sin fusionar y abre una pull request, cada uno con su confirmación.
- Si algo no es de avance rápido o pide credenciales, se dice y no se toca nada más.
- Nunca se fuerza, ni se publican otras ramas, ni se reescribe lo publicado.
- La prueba de la ventana usa un remoto local desnudo y el `gh` falso.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-80` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-80: el panel de Git publica la rama, trae cambios sin fusionar y abre una pull request con gh`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-80` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-80: el panel de Git publica la rama, trae cambios sin fusionar y abre una pull request con gh`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-80 de AgentForge V2: «Git: push, pull y pull requests».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-80-git-publicar.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-52, OC-79. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-80-git-publicar.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-80: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-80 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
