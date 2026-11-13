# Fase 35. Git: ramas y worktrees en af-workspace

| | |
|---|---|
| Tarea del tracker | `OC-35` |
| Función | Fila 21 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-35-git-ramas-worktrees` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-35` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Añadir a `af-workspace` las operaciones de Git que necesitan los worktrees de primera clase (fases OC-36 a OC-38) y el panel de Git: ramas, lista de worktrees, crear uno sobre una rama nueva o existente, quitarlo, saber si hay cambios sin confirmar, ver los commits que una rama lleva de ventaja y traerlos con `cherry-pick`. Solo la capa de Git, con tests sobre repositorios reales temporales.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/git.rs` | `Git`, `Git::run` y `Git::raw` (todo Git pasa por ahí: neutraliza la configuración del repositorio y pone plazo), `GitError`, `add_worktree`, y los tests del final |
| `crates/af-workspace/src/snapshot.rs` | Ejemplos de leer la salida de Git con separadores nulos y sus tests con un repositorio temporal |
| `crates/af-workspace/src/lib.rs` | Los módulos que se declaran |
| `crates/af-core/src/model.rs` | Dónde van los tipos que viajan a la interfaz |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/git/worktree-creation.js` | Crear el worktree sobre rama nueva o existente |
| `packages/ui/src/lib/git/integrateWorktreeCommits.ts` | Llevar los commits de un worktree a otra rama con `cherry-pick` |
| `packages/docs/content/docs/worktrees.mdx` | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3 (solo tipos nuevos), R5 no aplica.

**Tipos que viajan, en `crates/af-core/src/model.rs`:**

```rust
/// Una rama de un repositorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RamaGit {
    /// El nombre corto: `main`, `origin/main`.
    pub nombre: String,
    /// Es la rama en la que está la carpeta.
    pub actual: bool,
    /// Es de un remoto.
    pub remota: bool,
}

/// Un worktree de un repositorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorktreeGit {
    /// Su carpeta.
    pub ruta: String,
    /// Su rama. Sin valor si está en un commit suelto.
    pub rama: Option<String>,
    /// Es la carpeta principal del repositorio.
    pub principal: bool,
}

/// Un commit, lo justo para listarlo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CommitGit {
    /// El hash completo.
    pub hash: String,
    /// La primera línea del mensaje.
    pub asunto: String,
    /// El autor.
    pub autor: String,
    /// Cuándo, en milisegundos.
    #[ts(type = "number")]
    pub fecha_ms: u64,
}
```

No cambia ninguna orden ni evento: **`PROTOCOL_VERSION` no sube en esta fase**.

**Módulo nuevo `crates/af-workspace/src/branches.rs`** (decláralo en `lib.rs`), todo como métodos de `Git` más una función pura:

```rust
/// Si `name` vale como nombre de rama nueva: de 1 a 100 caracteres; solo letras ASCII, cifras, `/`, `-`, `_` y `.`;
/// no empieza por `-` ni por `/`, no acaba en `/` ni en `.lock`, y no contiene `..` ni `//`.
pub fn valid_branch_name(name: &str) -> bool;

impl Git {
    /// Las ramas locales y remotas. Las locales primero; dentro de cada grupo, por nombre.
    pub async fn branches(&self) -> Result<Vec<RamaGit>>;
    /// La rama actual; `None` en un commit suelto.
    pub async fn current_branch(&self) -> Result<Option<String>>;
    /// Los worktrees del repositorio. El primero es el principal.
    pub async fn worktrees(&self) -> Result<Vec<WorktreeGit>>;
    /// Crea un worktree. Con `new`, crea la rama `branch` desde `base` (o desde `HEAD`); sin `new`, usa la rama `branch` que ya existe.
    pub async fn add_worktree_at(&self, path: &Path, branch: &str, new: bool, base: Option<&str>) -> Result<()>;
    /// Quita un worktree. Sin `force`, Git se niega si tiene cambios.
    pub async fn remove_worktree(&self, path: &Path, force: bool) -> Result<()>;
    /// Hay cambios sin confirmar o archivos sin seguir en esta carpeta.
    pub async fn is_dirty(&self) -> Result<bool>;
    /// Los commits de `HEAD` que no están en `base`, del más antiguo al más reciente. Como mucho 200.
    pub async fn commits_ahead(&self, base: &str) -> Result<Vec<CommitGit>>;
    /// Trae esos commits, en orden, a la rama actual de esta carpeta. Si hay conflicto, lo deshace y devuelve `GitError::Failed` con los archivos en conflicto.
    pub async fn cherry_pick(&self, hashes: &[String]) -> Result<()>;
}
```

**Órdenes de Git exactas** (todas con `self.run` o `self.raw`):

| Método | Orden |
|---|---|
| `branches` | `for-each-ref --format=%(refname)%00%(HEAD) refs/heads refs/remotes`. `refs/heads/x` es local `x`; `refs/remotes/o/x` es remota `o/x`. Se saltan las que acaban en `/HEAD`. `%(HEAD)` vale `*` en la actual |
| `current_branch` | `symbolic-ref --short -q HEAD` con `raw`: si no sale bien, `None` |
| `worktrees` | `worktree list --porcelain`. Bloques separados por línea en blanco; líneas `worktree <ruta>` y `branch refs/heads/<rama>` (o `detached`) |
| `add_worktree_at` nueva | `worktree add -q -b <rama> -- <ruta> <base o HEAD>` |
| `add_worktree_at` existente | `worktree add -q -- <ruta> <rama>` |
| `remove_worktree` | `worktree remove [--force] -- <ruta>` |
| `is_dirty` | `status --porcelain`: sucio si la salida no está vacía |
| `commits_ahead` | `log --reverse --max-count=200 --format=%H%x00%s%x00%an%x00%at <base>..HEAD` |
| `cherry_pick` | `cherry-pick <hash>…`. Si falla: lee los conflictos con `diff --name-only --diff-filter=U`, ejecuta `cherry-pick --abort` (con `raw`, ignorando su resultado) y devuelve `Failed("conflicto en: a.txt, b.txt")` |

**Reglas:**

1. `add_worktree_at` con `new` valida `valid_branch_name(branch)` y devuelve `GitError::Failed("nombre de rama no válido")` sin llamar a Git si no pasa. `base` y una rama existente **no** se validan con esa función (vienen de `branches`), pero se rechazan si empiezan por `-`.
2. Las rutas van siempre después de `--`.
3. `cherry_pick` con la lista vacía devuelve `Ok(())` sin llamar a Git. Los hashes se validan: 40 caracteres hexadecimales; si no, `Failed("hash no válido")`.
4. Ningún método cambia la configuración de Git ni ejecuta hooks: eso ya lo garantiza `Git::run`. **No llames a `git` de ninguna otra forma.**
5. La identidad del autor de un `cherry-pick` es la que Git tenga configurada. En los tests, configúrala en el repositorio temporal con `git config user.name` y `user.email` **lanzados desde el test con `std::process::Command`** dentro de la carpeta temporal, como hacen los tests de `snapshot.rs`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-35 -b task/OC-35-git-ramas-worktrees main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-35
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-35` en `en_curso`, con `"rama": "task/OC-35-git-ramas-worktrees"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-35: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Tipos y nombre de rama

- **Archivos:** `crates/af-core/src/model.rs`, crea `crates/af-workspace/src/branches.rs`, `crates/af-workspace/src/lib.rs`.
- **Pasos:** los tres tipos, el módulo declarado y `valid_branch_name` con tests: `fix/login`, `v1.2`, `a_b-c` valen; vacío, `-x`, `/x`, `x/`, `a..b`, `a//b`, `x.lock`, `con espacio`, `ñ` y 101 caracteres no.
- **Aceptación:** tests en verde; existen `ui/src/generated/RamaGit.ts`, `WorktreeGit.ts` y `CommitGit.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo test -p af-workspace branches`

### Tarea 2. Leer: ramas, rama actual, worktrees, cambios

- **Archivos:** `crates/af-workspace/src/branches.rs`.
- **Pasos:** `branches`, `current_branch`, `worktrees`, `is_dirty`. Separa el análisis de la salida en funciones puras (`parse_branches`, `parse_worktrees`) con tests sobre texto, y añade tests con un repositorio temporal de un commit: una rama `main` actual; tras crear un archivo, `is_dirty` es `true`.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-workspace branches`

### Tarea 3. Crear y quitar worktrees

- **Archivos:** `crates/af-workspace/src/branches.rs`.
- **Pasos:** `add_worktree_at` y `remove_worktree`. Tests con repositorio temporal: rama nueva desde `HEAD`; rama nueva desde una base; rama existente; nombre inválido no llama a Git; `worktrees` lista dos tras crear; quitar uno limpio; quitar uno con cambios falla sin `force` y pasa con `force`.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-workspace branches`

### Tarea 4. Commits de ventaja y cherry-pick

- **Archivos:** `crates/af-workspace/src/branches.rs`.
- **Pasos:** `commits_ahead` y `cherry_pick`. Tests: un worktree con dos commits da dos `CommitGit` en orden; `cherry_pick` de los dos sobre la principal deja sus archivos allí; con un conflicto preparado (el mismo archivo cambiado en las dos ramas) devuelve `Failed` nombrando el archivo y deja la carpeta limpia (`is_dirty` es `false`); lista vacía no hace nada; un hash que no es hexadecimal se rechaza.
- **Aceptación:** tests en verde y sin avisos de clippy.
- **Verificación:** `cargo test -p af-workspace` y `cargo clippy -p af-workspace --all-targets -- -D warnings`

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
  3. En `docs/tracker.html`, pon `OC-35` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Órdenes del núcleo, eventos o interfaz: son las fases siguientes.
- `push`, `pull`, `fetch`, `merge`, `rebase`.
- Borrar ramas.
- `stage`, `commit` y `stash` (fase OC-49).
- Cambiar `git.rs`, salvo hacer `pub(crate)` algo que ya existe y `branches.rs` necesite.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Un test falla con «Please tell me who you are» | Falta configurar `user.name` y `user.email` en el repositorio temporal (regla 5) |
| `worktree add` falla con «not a valid object name: HEAD» | El repositorio temporal no tiene ningún commit |
| En Windows las rutas de `worktree list` vienen con `/` | Compáralas tras normalizar con `af_workspace::paths::plain_path` o canonizando las dos |
| `cherry-pick --abort` falla porque no hay nada que deshacer | Por eso va con `raw` e ignorando el resultado |
| Los tests de Git quedan colgados | No lances Git fuera de `Git::run` salvo para preparar el repositorio temporal; `Git` ya pone plazo |

## Definición de hecho

- `af-workspace` lista ramas y worktrees, crea worktrees sobre rama nueva o existente, los quita, detecta cambios, lista commits de ventaja y los trae con `cherry-pick`, deshaciendo si hay conflicto.
- Todo pasa por `Git::run` o `Git::raw`.
- Los tests de `af-workspace` pasan y clippy no avisa.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-35` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-35: af-workspace sabe listar ramas y worktrees, crear y quitar worktrees, y llevar commits de una rama a otra`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-35 de AgentForge V2: «Git: ramas y worktrees en af-workspace».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-35-git-ramas-worktrees.md

Reglas:
- Sigue las tareas de fase-35-git-ramas-worktrees.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-35: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-35 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
