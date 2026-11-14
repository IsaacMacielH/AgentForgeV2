# Fase 77. GitHub: lectura con `gh`

| | |
|---|---|
| Tarea del tracker | `OC-77` |
| Función | Fila 41 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-77-github-lectura` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-77` |
| Depende de | OC-35 (Git: ramas y worktrees en af-workspace) |
| Toca | núcleo (Rust) |

## Objetivo

Leer GitHub sin escribir un cliente HTTP ni guardar credenciales: se usa `gh`, la CLI oficial, que ya tiene la sesión del dueño. Esta fase es la capa de `af-workspace`: localizar `gh`, saber si hay sesión, encontrar el repositorio de la carpeta y listar y leer issues y pull requests en JSON. Las órdenes del núcleo son OC-78 y el tablero, OC-79.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-35` (Git: ramas y worktrees en af-workspace, `docs/plan/openchamber/fase-35-git-ramas-worktrees.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-workspace/src/git.rs` | `Git::new`, `command`, `execute`, `GitError` y `windowless_job`: el patrón que se copia |
| `crates/af-process/src/env.rs` | `EnvSpec::allowlist` y `TargetOs`: el entorno que sí recibe `gh` |
| `crates/af-core/src/model.rs` | Los tipos que viajan a la interfaz |
| `crates/af-workspace/Cargo.toml` | Ya depende de `af-core`: se adelantó a OC-35 (2026-11-14) |
| `crates/fake-agent/src/main.rs` | Cómo se construye una CLI falsa y cómo se anota su argv |
| `crates/af-core-host/tests/host.rs` | `fake_agent()` y `Core::launch`: el patrón para el `gh` falso |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/github/resources.js` | Listar y leer issues y pull requests |
| `packages/web/server/lib/github/mappers.js` | La forma de cada item y de su detalle |
| `packages/ui/src/components/sourceBoard/` | Lo que se enseña después |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3 (solo tipos), R7.

**`crates/af-core/src/model.rs`:**

```rust
/// Un repositorio de GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RepositorioGitHub {
    /// `propietario/nombre`.
    pub nombre: String,
    /// Su dirección.
    pub url: String,
}

/// Un issue o una pull request, lo justo para una lista.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ItemGitHub {
    /// El número.
    pub numero: u64,
    /// El título.
    pub titulo: String,
    /// `OPEN`, `CLOSED` o `MERGED`, tal como lo da `gh`.
    pub estado: String,
    /// El usuario que lo abrió.
    pub autor: String,
    /// La fecha ISO 8601, tal cual.
    pub actualizado: String,
    /// Su dirección.
    pub url: String,
    /// Solo en pull requests.
    pub borrador: bool,
    /// Solo en pull requests: la rama de la que sale.
    pub rama: Option<String>,
    /// Solo en pull requests: la rama a la que va.
    pub base: Option<String>,
}

/// Un issue o una pull request con su cuerpo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DetalleGitHub {
    /// El número.
    pub numero: u64,
    /// El título.
    pub titulo: String,
    /// El cuerpo en Markdown. Vacío si no tiene.
    pub cuerpo: String,
    /// `OPEN`, `CLOSED` o `MERGED`.
    pub estado: String,
    /// Quién lo abrió.
    pub autor: String,
    /// Su dirección.
    pub url: String,
    /// Cuántos comentarios tiene.
    pub comentarios: u32,
    /// Solo en pull requests: la rama de la que sale.
    pub rama: Option<String>,
    /// Solo en pull requests: la rama a la que va.
    pub base: Option<String>,
}
```

**`crates/af-workspace/Cargo.toml`:** ya tiene `af-core = { path = "../af-core" }` desde OC-35 (2026-11-14); no hay que tocarlo.

**Módulo nuevo `crates/af-workspace/src/github.rs`** (decláralo en `lib.rs`):

```rust
const TIMEOUT: Duration = Duration::from_secs(60);
const MAX_ITEMS: u32 = 50;
const MAX_STDERR: usize = 2_000;

/// Por qué falló una llamada a `gh`.
#[derive(Debug, Error)]
pub enum GhError {
    /// No se encontró `gh`.
    #[error("no se encontró la CLI de GitHub (gh) en el PATH")]
    NotFound,
    /// Fallo de disco o de proceso.
    #[error("no se pudo ejecutar gh: {0}")]
    Io(#[from] std::io::Error),
    /// `gh` terminó con error.
    #[error("gh falló: {0}")]
    Failed(String),
    /// Se agotó el plazo.
    #[error("gh tardó demasiado")]
    Timeout,
    /// No hay sesión iniciada.
    #[error("GitHub no tiene sesión: ejecuta gh auth login en una terminal")]
    NotLoggedIn,
    /// La respuesta no era la que se esperaba.
    #[error("respuesta inesperada de gh: {0}")]
    Parse(String),
}

/// La CLI de GitHub en una carpeta.
#[derive(Debug, Clone)]
pub struct Gh {
    cwd: PathBuf,
    executable: PathBuf,
    /// El plazo de cada orden.
    pub timeout: Duration,
}

impl Gh {
    /// `AF_GH` si viene y no está vacía; si no, `gh.exe` en el PATH.
    pub fn new(cwd: &Path) -> Result<Self, GhError>;
    /// Con un ejecutable concreto, para las pruebas.
    pub fn with_executable(cwd: &Path, executable: PathBuf) -> Self;
    /// Si hay una cuenta con sesión.
    pub async fn logged_in(&self) -> Result<bool, GhError>;
    /// El repositorio de esta carpeta.
    pub async fn repository(&self) -> Result<RepositorioGitHub, GhError>;
    /// Hasta 50 issues abiertos, del más reciente al más antiguo.
    pub async fn issues(&self) -> Result<Vec<ItemGitHub>, GhError>;
    /// Hasta 50 pull requests abiertas.
    pub async fn pulls(&self) -> Result<Vec<ItemGitHub>, GhError>;
    /// Un issue con su cuerpo.
    pub async fn issue(&self, number: u64) -> Result<DetalleGitHub, GhError>;
    /// Una pull request con su cuerpo.
    pub async fn pull(&self, number: u64) -> Result<DetalleGitHub, GhError>;
}
```

**Órdenes exactas de `gh`:**

| Método | Orden |
|---|---|
| `logged_in` | `auth status`; código 0 = hay sesión; 1 = `NotLoggedIn`; otro = `Failed` |
| `repository` | `repo view --json nameWithOwner,url` |
| `issues` | `issue list --limit 50 --state open --json number,title,state,author,labels,updatedAt,url` |
| `pulls` | `pr list --limit 50 --state open --json number,title,state,isDraft,author,updatedAt,url,headRefName,baseRefName` |
| `issue` | `issue view <n> --json number,title,body,state,author,url,comments` |
| `pull` | `pr view <n> --json number,title,body,state,author,url,comments,headRefName,baseRefName` |

**Ejecución:** como `Git::execute`: `tokio::process::Command`, `current_dir(self.cwd)`, `env_clear`, `envs(EnvSpec::allowlist(TargetOs::current()).build().iter())` y además `GH_PROMPT_DISABLED=1`, `GH_NO_UPDATE_NOTIFIER=1`, `GH_PAGER=cat`, `NO_COLOR=1` y `LC_ALL=C`; `stdin` nulo, `stdout` y `stderr` por tubería; `CommandWrap` con `KillOnDrop` y, en Windows, `af_process::windowless_job`; plazo de 60 s. **No se llama a `gh` de ninguna otra forma.**

**Reglas de lectura:**

1. `repository`: si el código no es 0 y el stderr contiene `not a git repository` o `no git remotes`, `Failed("Esta carpeta no está en un repositorio de GitHub.")`; si contiene `auth` o `logged in`, `NotLoggedIn`; si no, `Failed` con el stderr recortado a 2 000 caracteres.
2. `issues` y `pulls`: el JSON es una lista; de cada elemento se lee `number`, `title`, `state`, `author.login`, `updatedAt`, `url`; en pull requests, además `isDraft`, `headRefName` y `baseRefName`. Lo que falte se queda en `""`, `false` o `None`; un JSON que no sea una lista da `Parse`.
3. `issue` y `pull`: el objeto; `body` ausente o nulo es `""`; `comments` es una lista y se cuenta su longitud; en pull requests, las dos ramas.
4. `MAX_ITEMS` es solo el límite de la orden: si `gh` devolviera más, se recortan a 50 sin error.
5. No se guarda el JSON, ni el token, ni la salida de `gh` en el registro.

**`fake-gh`, en el paquete `fake-agent`:** un binario nuevo `crates/fake-agent/src/bin/fake-gh.rs`, que imita a `gh` sin red:

- Lee la URL del remoto de `.git/config` (`url = https://github.com/<owner>/<repo>.git` o `git@github.com:<owner>/<repo>.git`); `AF_FAKE_GH_REPO` la sustituye; sin remoto de GitHub, `repo view` sale con 1 y `no git remotes`.
- `AF_FAKE_GH_AUTH=0` hace que `auth status` salga con 1; sin esa variable, 0.
- `issue list` devuelve dos issues (12 y 13), `pr list` dos pull requests (8 y 9), `issue view 12` su cuerpo y dos comentarios, `pull view 8` su cuerpo; un número que no exista sale con 1 y `not found`.
- `AF_FAKE_GH_RECORD` anota cada invocación (argv y carpeta) en una línea JSON, como `FAKE_AGENT_RECORD`.
- Cualquier otra orden sale con 1 y un stderr que dice qué no entiende.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-77 -b task/OC-77-github-lectura main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-77
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-77` en `en_curso`, con `"rama": "task/OC-77-github-lectura"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-77: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. Los tipos y el cliente

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-workspace/src/lib.rs`, crea `crates/af-workspace/src/github.rs`.
- **Pasos:** los tres tipos; `Gh` con `new`, `with_executable`, `logged_in`, `repository`, `issues`, `pulls`, `issue` y `pull`; el ejecutor con su plazo y su entorno.
- **Aceptación:** `cargo build --workspace` compila; `cargo test -p af-core` genera `ui/src/generated/RepositorioGitHub.ts`, `ItemGitHub.ts` y `DetalleGitHub.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-workspace`

### Tarea 2. El `gh` falso

- **Archivos:** crea `crates/fake-agent/src/bin/fake-gh.rs`.
- **Pasos:** el binario con sus respuestas y su registro. No toca `fake-agent` ni sus guiones.
- **Aceptación:** `cargo build -p fake-agent` deja `fake-gh.exe` junto a `fake-agent.exe`; ejecutarlo a mano en una carpeta con un remoto de GitHub imprime el JSON de `repo view`.
- **Verificación:** `cargo build -p fake-agent` y `cargo test -p fake-agent`

### Tarea 3. Las pruebas de `af-workspace`

- **Archivos:** el módulo `tests` de `crates/af-workspace/src/github.rs`.
- **Pasos:** un `fake_gh()` que busca `fake-gh.exe` junto al binario de pruebas y, si falta, ejecuta `cargo build --quiet -p fake-agent` (como `host.rs` con `fake-agent`). En una carpeta temporal con `Git::new(...).init()` y un remoto `https://github.com/acme/widgets.git`: `logged_in` es verdadero; `repository` da `acme/widgets`; `issues` da dos con autor y fecha; `pulls` da dos con rama y base; `issue(12)` trae el cuerpo y dos comentarios. Con `AF_GH` a una ruta que no existe → `NotFound`. Con `AF_FAKE_GH_AUTH=0` en el proceso del `gh` falso, `logged_in` es falso. Sin remoto de GitHub → `Failed` con «no está en un repositorio de GitHub».
- **Aceptación:** los tests pasan.
- **Verificación:** `cargo test -p af-workspace github` y `cargo clippy -p af-workspace --all-targets -- -D warnings`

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
  3. En `docs/tracker.html`, pon `OC-77` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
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
  3. En `docs/tracker.html`, pon `OC-77` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Las órdenes del núcleo y la interfaz (OC-78 y OC-79).
- Escribir en GitHub: comentar, cerrar, crear issues o pull requests.
- GitLab, Gitea, Forgejo o Gerrit.
- Guardar el token de `gh` o leer su archivo de credenciales.
- Autenticar: si no hay sesión, se dice y el login lo hace el dueño.
- Lanzar la `gh` real en una prueba: siempre el `gh` falso.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `gh` no encuentra su configuración | El entorno permitido no incluye `APPDATA`; `EnvSpec::allowlist` de Windows ya lo trae. No uses `env_clear()` sin la lista |
| `gh` se queda esperando una credencial | Falta `GH_PROMPT_DISABLED=1` o `stdin` no es nulo |
| El JSON no encaja | `gh` cambia nombres de campos entre versiones: lee por nombre con `serde_json::Value` y trata lo que falte como vacío |
| El `gh` falso no se encuentra | `fake-gh.exe` no se construyó: `cargo build -p fake-agent` lo deja en `target/<perfil>/` |
| `AF_FAKE_GH_AUTH` no llega al falso | Se puso en el proceso de la prueba, no en el del `gh`: `Gh::execute` hereda el entorno permitido del proceso del núcleo, y la prueba debe arrancar un `Core` con esa variable o lanzar el binario con ella |
| En Windows se abre una consola por cada `gh` | Falta `af_process::windowless_job` en el `CommandWrap`, como en Git (H9.5-05) |

## Definición de hecho

- `af-workspace` localiza `gh`, sabe si hay sesión y lee el repositorio, los issues y las pull requests de una carpeta.
- Nunca lanza la `gh` real en las pruebas: usa `fake-gh`.
- Sin `gh`, sin sesión o sin remoto de GitHub, el error dice qué hacer.
- No se guarda ni se registra ningún token.
- Los tests de `af-workspace` pasan, incluido el de una carpeta sin remoto.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-77` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-77: af-workspace lee repositorio, issues y pull requests de GitHub con la CLI gh, sin lanzar nunca la gh real en las pruebas`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-77` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-77: af-workspace lee repositorio, issues y pull requests de GitHub con la CLI gh, sin lanzar nunca la gh real en las pruebas`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-77 de AgentForge V2: «GitHub: lectura con `gh`».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-77-github-lectura.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-35. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-77-github-lectura.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-77: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-77 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
