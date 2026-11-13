# Fase 38. Worktrees: integrar los commits

| | |
|---|---|
| Tarea del tracker | `OC-38` |
| Función | Fila 21 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-38-worktrees-integrar` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-38` |
| Depende de | OC-37 (Worktrees: crear y ver) |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Cerrar el ciclo de un worktree: ver qué commits lleva de ventaja y traerlos a la rama del proyecto principal con un clic. Si hay conflicto, no se toca nada y se dice en qué archivos.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-37` (Worktrees: crear y ver, `docs/plan/openchamber/fase-37-worktrees-interfaz.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/branches.rs` | `commits_ahead`, `cherry_pick`, `current_branch`, `is_dirty` (fase OC-35) |
| `crates/af-engine/src/worktrees.rs` | Lo de OC-36 |
| `crates/af-engine/src/writers.rs` | `self.writers`: quién escribe en cada carpeta ahora mismo |
| `ui/src/Sidebar.tsx` | El menú de la fila de un worktree (fase OC-37) |
| `ui/src/when.ts` | Fechas relativas |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/views/git/IntegrateCommitsSection.tsx` | Lista de commits y botón de integrar |
| `packages/ui/src/lib/git/integrateWorktreeCommits.ts` | `cherry-pick` de los commits del worktree sobre la rama destino |
| `packages/docs/content/docs/worktrees.mdx`, «Bring the work back» | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R7, R10, R11, R12.

**`crates/af-core/src/ipc.rs`**, dos órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Cómo está un worktree respecto a su proyecto principal.
WorktreeStatus { espacio: EspacioId },
/// Trae los commits del worktree a la rama en la que está el proyecto principal.
IntegrateWorktree { espacio: EspacioId },
```

Respuesta nueva:

```rust
/// El estado de un worktree.
WorktreeState {
    /// Su rama.
    rama: Option<String>,
    /// La rama en la que está el proyecto principal: ahí irían los commits.
    destino: Option<String>,
    /// Tiene cambios sin confirmar.
    sucio: bool,
    /// Los commits que lleva de ventaja sobre `destino`.
    commits: Vec<CommitGit>,
    /// Por qué no se puede integrar ahora, si no se puede.
    impedimento: Option<String>,
},
```

**`crates/af-engine/src/worktrees.rs`:**

```rust
impl Actor {
    pub(crate) async fn worktree_status(&self, espacio: &EspacioId) -> CommandResult;
    pub(crate) async fn integrate_worktree(&mut self, espacio: &EspacioId) -> CommandResult;
}
```

**`worktree_status`:** `BadRequest` si el espacio no es un worktree o está `retirado`. `rama` es `current_branch()` del worktree; `destino`, `current_branch()` del principal; `sucio`, `is_dirty()` del worktree; `commits`, `commits_ahead(destino)` del worktree (vacío si no hay `destino`). `impedimento`, el primero que aplique:

1. «El proyecto principal no está en ninguna rama.» (sin `destino`)
2. «El worktree está en la misma rama que el proyecto.» (`rama == destino`)
3. «No hay commits que integrar.» (lista vacía)
4. «El proyecto principal tiene cambios sin confirmar.» (`is_dirty()` del principal)
5. «Una conversación está trabajando en el proyecto principal.» (alguna entrada de `self.writers` cuya carpeta está dentro de la del principal)

**`integrate_worktree`:** calcula el mismo estado. Si hay `impedimento`, `BadRequest` con ese texto. Si no, `cherry_pick(hashes)` **en la carpeta del proyecto principal**. Si Git falla, `CommandResult::Error { code: Internal, message }` con su texto (incluye los archivos en conflicto; `cherry_pick` ya deshizo el intento). Si va bien, `Done`.

Los cambios sin confirmar del worktree **no** se integran: solo commits. La interfaz lo avisa.

**Interfaz.**

- `ui/src/worktrees.ts`, función nueva: `export function integrateSummary(n: number, destino: string): string`, que da «Integrar 1 commit en main» o «Integrar 3 commits en main».
- Componente nuevo `ui/src/IntegrateDialog.tsx`: `props: { worktree: Project; onDone: () => void; onClose: () => void }`. Al abrirse pide `worktree_status`. Muestra: «De `<rama>` a `<destino>`»; la lista de commits (`data-testid="integrate-commit"`): asunto, autor y fecha relativa; si `sucio`, un aviso «Este worktree tiene cambios sin confirmar: no se integran.»; si hay `impedimento`, ese texto en `text-warning` y el botón deshabilitado. Botón `primary` con `integrateSummary` (`data-testid="integrate-run"`). Mientras integra, «Integrando…». Con error, lo muestra entero (puede traer los archivos en conflicto) y deja el diálogo abierto. Si va bien, `toast` «Commits integrados en <destino>» y `onDone`.
- `ui/src/Sidebar.tsx`: en el menú de la fila de un worktree, «Integrar en el proyecto…» (`data-testid="worktree-integrate"`), antes de «Quitar worktree…».

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-38 -b task/OC-38-worktrees-integrar main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-38
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-38` en `en_curso`, con `"rama": "task/OC-38-worktrees-integrar"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-38: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** receta R1: dos órdenes y la respuesta, con brazos provisionales.
- **Aceptación:** compila.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. Estado e integración en el motor

- **Archivos:** `crates/af-engine/src/worktrees.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** `worktree_status` e `integrate_worktree`. Extrae la elección del impedimento a una función pura `fn impediment(rama: Option<&str>, destino: Option<&str>, commits: usize, principal_sucio: bool, principal_ocupado: bool) -> Option<&'static str>` con un test por cada caso y uno sin impedimento.
- **Aceptación:** tests en verde; sin avisos de clippy.
- **Verificación:** `cargo test -p af-engine worktrees` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** el test hace commits en el worktree lanzando `git` con `std::process::Command` desde el propio test (configurando antes `user.name` y `user.email` en el repositorio temporal).
  1. `the_commits_of_a_worktree_are_listed_and_integrated`: dos commits en el worktree; `WorktreeStatus` da dos commits, `sucio: false` y sin impedimento; `IntegrateWorktree` devuelve `Done`; los archivos están en la carpeta principal; `WorktreeStatus` da ahora «No hay commits que integrar.»
  2. `a_dirty_main_checkout_blocks_integration`: con un archivo sin confirmar en la principal, `IntegrateWorktree` da `BadRequest` con ese impedimento.
  3. `a_conflict_changes_nothing`: el mismo archivo cambiado y confirmado en las dos ramas; `IntegrateWorktree` da error nombrando el archivo, y la carpeta principal sigue limpia y con su contenido.
- **Aceptación:** los tres pasan.
- **Verificación:** `cargo test -p af-core-host --test host integrat conflict dirty_main`

### Tarea 4. El diálogo

- **Archivos:** `ui/src/worktrees.ts`, `ui/src/worktrees.test.ts`, crea `ui/src/IntegrateDialog.tsx`, modifica `ui/src/Sidebar.tsx` y `ui/src/App.tsx`.
- **Pasos:** `integrateSummary` con su test, el diálogo y la entrada del menú.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana

- **Archivos:** añade a `e2e/tests/worktrees.spec.js`.
- **Pasos:** test «los commits de un worktree se integran»: crea el worktree; desde la prueba, con `execFileSync("git", …)` en la carpeta del worktree (configurando `user.name` y `user.email`), crea un archivo y un commit; abre «Integrar en el proyecto…»; hay un `integrate-commit`; pulsa `integrate-run`; aparece el aviso y el archivo existe en `entorno.carpeta`.
- **Aceptación:** pasa junto con las de OC-37.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\worktrees.spec.js`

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
  3. En `docs/tracker.html`, pon `OC-38` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Resolver conflictos, a mano o con un agente.
- Elegir otra rama destino que la del proyecto principal, o elegir solo algunos commits.
- `merge` o `rebase`.
- Confirmar los cambios pendientes del worktree (fase OC-50).
- Quitar el worktree al integrar.
- `push`.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Se integra en la rama equivocada | `cherry_pick` se ejecutó en el worktree: va en la carpeta del principal |
| El test 3 deja la principal a medias | `cherry_pick` de OC-35 debe deshacer con `--abort`; si no lo hace, el fallo es de OC-35: detente |
| Los commits salen en orden inverso | `commits_ahead` ya los da del más antiguo al más reciente: no los reordenes |
| Un test usa `git commit` y falla por identidad | Configura `user.name` y `user.email` en el repositorio temporal; nunca en el global |

## Definición de hecho

- El diálogo lista los commits del worktree y dice por qué no se puede integrar cuando no se puede.
- Integrar los trae a la rama del principal; un conflicto no cambia nada y nombra los archivos.
- Los tests de `af-engine`, `host.rs`, Vitest y la prueba de ventana pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-38` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-38: los commits de un worktree se integran en la rama del proyecto principal con un diálogo que los lista`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-38 de AgentForge V2: «Worktrees: integrar los commits».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-38-worktrees-integrar.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-37. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-38-worktrees-integrar.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-38: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-38 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
