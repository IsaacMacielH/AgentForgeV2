# Fase 49. Panel de Git: estado, preparar y confirmar en af-workspace

| | |
|---|---|
| Tarea del tracker | `OC-49` |
| Función | Fila 26 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-49-git-cambios-workspace` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-49` |
| Depende de | OC-35 (Git: ramas y worktrees en af-workspace) |
| Toca | núcleo (Rust) |

## Objetivo

La capa de Git del panel de Git: leer el estado de un repositorio (qué está preparado, qué no, en qué rama), preparar y quitar archivos, confirmar, ver el diff de un archivo, listar el historial, cambiar y crear ramas, y guardar y recuperar un stash. Solo `af-workspace`, con tests sobre repositorios temporales. **Sin `push`, `pull` ni `fetch`.**

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-35` (Git: ramas y worktrees en af-workspace, `docs/plan/openchamber/fase-35-git-ramas-worktrees.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/git.rs` | `Git::run` y `Git::raw`: todo Git pasa por ahí. La carpeta de hooks que usa está vacía: **confirmar desde AgentForge no ejecuta los hooks del repositorio** |
| `crates/af-workspace/src/branches.rs` | El estilo de OC-35: funciones puras de análisis más métodos de `Git`; `valid_branch_name`; `CommitGit` |
| `crates/af-workspace/src/snapshot.rs` | Leer salidas con separador nulo |
| `crates/af-core/src/model.rs` | Dónde van los tipos que viajan |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/git/service.js` | Estado, preparar, confirmar, ramas, historial, stash |
| `packages/docs/content/docs/git.mdx` | Qué ofrece el panel: preparados y sin preparar, commit, ramas, historial, stash |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3 (tipos nuevos).

**Tipos que viajan, en `crates/af-core/src/model.rs`:**

```rust
/// Qué le pasa a un archivo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CambioGit { Anadido, Modificado, Eliminado, Renombrado, SinSeguir }

/// Un archivo con cambios.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ArchivoGit {
    /// Su ruta dentro del repositorio, con `/`.
    pub ruta: String,
    /// La ruta anterior, si se renombró.
    pub ruta_anterior: Option<String>,
    /// Su cambio ya preparado para el commit.
    pub preparado: Option<CambioGit>,
    /// Su cambio aún sin preparar.
    pub sin_preparar: Option<CambioGit>,
    /// Está en conflicto.
    pub conflicto: bool,
}

/// El estado de un repositorio.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EstadoGit {
    /// La rama. Sin valor en un commit suelto.
    pub rama: Option<String>,
    /// Commits que lleva de ventaja sobre su rama remota, si la tiene.
    pub por_delante: u32,
    /// Commits que lleva de retraso.
    pub por_detras: u32,
    /// Los archivos con cambios, por ruta.
    pub archivos: Vec<ArchivoGit>,
}

/// Un stash guardado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StashGit {
    /// Su posición: 0 es el más reciente.
    pub indice: u32,
    /// Su mensaje.
    pub mensaje: String,
}
```

**Módulo nuevo `crates/af-workspace/src/changes.rs`**, todo como métodos de `Git`:

```rust
impl Git {
    pub async fn status(&self) -> Result<EstadoGit>;
    /// Prepara esos archivos (rutas relativas al repositorio).
    pub async fn stage(&self, paths: &[String]) -> Result<()>;
    /// Los quita de lo preparado, sin tocar su contenido.
    pub async fn unstage(&self, paths: &[String]) -> Result<()>;
    /// Confirma lo preparado. Devuelve el hash del commit.
    pub async fn commit(&self, message: &str) -> Result<String>;
    /// El diff de un archivo: lo preparado, o lo que aún no lo está. Para uno sin seguir, su contenido como añadido.
    pub async fn file_diff(&self, path: &str, staged: bool) -> Result<Vec<u8>>;
    /// El historial de la rama actual, del más reciente al más antiguo.
    pub async fn log(&self, limit: u32, skip: u32) -> Result<Vec<CommitGit>>;
    /// Cambia a una rama local que ya existe.
    pub async fn switch(&self, branch: &str) -> Result<()>;
    /// Crea una rama desde `HEAD` y cambia a ella.
    pub async fn create_branch(&self, name: &str) -> Result<()>;
    pub async fn stashes(&self) -> Result<Vec<StashGit>>;
    /// Guarda todo, también lo que no se sigue.
    pub async fn stash_push(&self, message: &str) -> Result<()>;
    /// Recupera un stash y lo quita de la lista.
    pub async fn stash_pop(&self, index: u32) -> Result<()>;
}
```

**Órdenes de Git exactas:**

| Método | Orden |
|---|---|
| `status` | `status --porcelain=v2 --branch -z --untracked-files=all` |
| `stage` | `add -- <rutas>` |
| `unstage` | `restore --staged -- <rutas>`; si el repositorio aún no tiene ningún commit (`rev-parse --verify -q HEAD` falla), `rm --cached -q -- <rutas>` |
| `commit` | `commit -q -m <mensaje>` y después `rev-parse HEAD` |
| `file_diff` | `diff --no-color [--cached] -- <ruta>`; para un archivo sin seguir, `diff --no-color --no-index -- NUL <ruta>` con `raw` (esa orden sale con código 1 cuando hay diferencias, y no es un error) |
| `log` | `log --max-count=<n> --skip=<s> --format=%H%x00%s%x00%an%x00%at` |
| `switch` | `switch -q <rama>`, tras validar el nombre (`switch` no admite `--` delante de la rama) |
| `create_branch` | `switch -q -c <nombre>` |
| `stashes` | `stash list --format=%gd%x00%gs` (de `stash@{2}` sale el índice 2) |
| `stash_push` | `stash push -q -u -m <mensaje>` |
| `stash_pop` | `stash pop -q stash@{<n>}` |

**Cómo se lee `status --porcelain=v2 -z`** (función pura `parse_status(bytes) -> EstadoGit`):

- Los registros van separados por el byte nulo.
- `# branch.head <rama>`: la rama; `(detached)` es `None`.
- `# branch.ab +N -M`: `por_delante` y `por_detras`.
- `1 XY …  <ruta>`: un cambio normal. `X` es lo preparado e `Y` lo no preparado; `.` es «nada». La ruta es el noveno campo y puede tener espacios: toma todo lo que queda tras el octavo espacio.
- `2 XY … <ruta>` seguido de **otro registro** con la ruta anterior: un renombrado (la ruta es el décimo campo).
- `u XY … <ruta>`: en conflicto (`conflicto: true`, y los dos lados como `Modificado`).
- `? <ruta>`: sin seguir (`sin_preparar: Some(SinSeguir)`).
- Letras: `A` es `Anadido`, `M` y `T` son `Modificado`, `D` es `Eliminado`, `R` y `C` son `Renombrado`.
- El resultado se ordena por `ruta`.

**Reglas:**

1. Toda ruta que se pasa a Git va después de `--` y se rechaza con `GitError::Failed("ruta no válida")` si está vacía, es absoluta, o contiene un componente `..`.
2. `stage` y `unstage` con la lista vacía no llaman a Git.
3. `commit` rechaza un mensaje vacío tras recortarlo (`Failed("el mensaje está vacío")`) y uno de más de 10 000 caracteres. Si no hay nada preparado, Git falla y su mensaje se devuelve tal cual.
4. `switch` y `create_branch` validan el nombre con `valid_branch_name` antes de llamar a Git. Si el árbol tiene cambios que chocan, Git se niega: su mensaje se devuelve tal cual. **Nunca se fuerza.**
5. `log` acota `limit` entre 1 y 200. En un repositorio sin commits devuelve una lista vacía, no un error.
6. `file_diff` corta la salida a 1 MB.
7. Ningún método usa `--force`, `--no-verify`, `reset --hard`, `clean` ni `checkout --`. **No existe ninguna forma de descartar cambios en este módulo.**

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-49 -b task/OC-49-git-cambios-workspace main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-49
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-49` en `en_curso`, con `"rama": "task/OC-49-git-cambios-workspace"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-49: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Tipos y lectura del estado

- **Archivos:** `crates/af-core/src/model.rs`, crea `crates/af-workspace/src/changes.rs`, modifica `crates/af-workspace/src/lib.rs`.
- **Pasos:** los tipos, `parse_status` y `status`. Tests de `parse_status` sobre bytes escritos a mano: rama y contadores; un modificado sin preparar; uno preparado y además modificado después (`MM`); uno añadido; uno borrado; un renombrado con su ruta anterior; uno sin seguir con espacios en el nombre; uno en conflicto; rama suelta. Test con repositorio temporal: tras crear un archivo, `status` lo da como sin seguir.
- **Aceptación:** tests en verde; existen `ui/src/generated/EstadoGit.ts`, `ArchivoGit.ts`, `CambioGit.ts` y `StashGit.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo test -p af-workspace changes`

### Tarea 2. Preparar, quitar y confirmar

- **Archivos:** `crates/af-workspace/src/changes.rs`.
- **Pasos:** `stage`, `unstage`, `commit` y la validación de rutas. Tests con repositorio temporal (con `user.name` y `user.email` configurados en él): preparar y confirmar deja el árbol limpio y devuelve un hash de 40 caracteres; `unstage` devuelve el archivo a sin preparar; `unstage` en un repositorio sin commits; mensaje vacío rechazado; nada preparado da error; una ruta con `..` y una absoluta se rechazan sin llamar a Git.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-workspace changes`

### Tarea 3. Diff de un archivo e historial

- **Archivos:** `crates/af-workspace/src/changes.rs`.
- **Pasos:** `file_diff` y `log`. Tests: el diff sin preparar de un archivo modificado contiene su línea nueva con `+`; el preparado, tras `stage`; el de uno sin seguir lo muestra entero como añadido; `log` devuelve dos commits en orden inverso; con `skip: 1`, uno; sin commits, vacío.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-workspace changes`

### Tarea 4. Ramas y stash

- **Archivos:** `crates/af-workspace/src/changes.rs`.
- **Pasos:** `switch`, `create_branch`, `stashes`, `stash_push` y `stash_pop`. Tests: crear una rama cambia a ella (`current_branch` de OC-35); volver a la anterior; un nombre inválido no llama a Git; con un cambio que choca, `switch` falla y el archivo sigue intacto; `stash_push` deja el árbol limpio y `stashes` da uno con su mensaje; `stash_pop(0)` devuelve los cambios y vacía la lista.
- **Aceptación:** todos los tests de `af-workspace` pasan; sin avisos de clippy.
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
  3. En `docs/tracker.html`, pon `OC-49` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Órdenes del núcleo e interfaz (OC-50 a OC-53).
- `push`, `pull`, `fetch`, `merge`, `rebase`, `cherry-pick` (este último ya está en OC-35).
- Descartar cambios, borrar ramas, `amend`.
- Preparar por líneas o por bloques.
- Ejecutar los hooks del repositorio.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Una ruta con espacios se corta | El formato `1 …` tiene ocho campos fijos antes de la ruta: no partas por todos los espacios |
| El renombrado se lee como dos archivos | Tras un registro `2 …` viene otro registro con la ruta anterior: consúmelo |
| `diff --no-index` «falla» | Sale con código 1 cuando hay diferencias: usa `raw` y acepta 0 y 1 |
| `commit` falla con «Please tell me who you are» en el test | Configura la identidad en el repositorio temporal, nunca en el global |
| En Windows `NUL` no se acepta | Si `diff --no-index -- NUL <ruta>` no funciona con este Git, lee el archivo y construye tú el diff de «archivo nuevo» (cabeceras y cada línea con `+`), acotado a 1 MB. Dilo en la nota del tracker |

## Definición de hecho

- `af-workspace` da el estado tipado de un repositorio y sabe preparar, quitar, confirmar, mostrar el diff de un archivo, listar el historial, cambiar y crear ramas y usar el stash.
- No hay ninguna operación que descarte cambios ni que hable con un remoto.
- Los tests de `af-workspace` pasan y clippy no avisa.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-49` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-49: af-workspace lee el estado de un repositorio y sabe preparar, confirmar, cambiar de rama, listar el historial y usar el stash`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-49 de AgentForge V2: «Panel de Git: estado, preparar y confirmar en af-workspace».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-49-git-cambios-workspace.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-35. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-49-git-cambios-workspace.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-49: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-49 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
