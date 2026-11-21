# Fase 23. `workspace:"share"` como en Swarm

**Tarea:** `AH-23` · **Rama:** `task/AH-23-share` · **Depende de:** AH-21 · **Toca:** `af-workspace`, `af-core`, `af-engine`, `af-core-host` (tests), documentación

## Por qué

`share` (fase 9) tiene tres diferencias con Swarm, y una es un fallo:

1. **El nombre choca.** La carpeta y la rama terminan en los 6 primeros caracteres del id de la conversación del worker (`anthill/mod.rs`, `let short`). Esos caracteres son `c-1795` en todos los ids y solo cambian cada 11 días y medio. Dos enjambres del mismo repositorio con un worker del mismo nombre chocan: el segundo no arranca. Swarm usa los 8 primeros caracteres de un UUID aleatorio (`workspaces.NewBranchName`).
2. **No copia los cambios sin guardar.** El worktree sale de `HEAD` sin más. Swarm captura en la carpeta del coordinador lo preparado (`git diff --binary --cached`), lo no preparado (`git diff --binary`) y los archivos sin seguir (`git ls-files --others --exclude-standard -z`), y lo repite en el worktree nuevo. Si falla al repetirlo, borra el worktree y da error (`workspaces.CreateGitWorktree`).
3. **Nadie sabe la rama.** El miembro solo guarda la ruta. Sin la rama, el coordinador no sabe qué fusionar, y la fase 24 no sabe qué borrar.

Todo esto está comprobado en el binario: `01-referencia-antigravity.md`, apartado 10.

**No cambia:** la carpeta sigue junto al repositorio (`<carpeta>.worktrees\…`, la convención de AgentForge; Swarm la pone en sus datos) y Orquestar no se toca.

## Tareas

### 1. `af-workspace`: capturar y repetir los cambios sin guardar (`branches.rs`)

Tipo nuevo, público:

```rust
/// Lo que una carpeta tiene sin confirmar: lo preparado, lo no preparado y los archivos sin seguir.
pub struct SinConfirmar {
    pub preparado: Vec<u8>,
    pub sin_preparar: Vec<u8>,
    /// Ruta relativa con `/` y su contenido.
    pub sin_seguir: Vec<(String, Vec<u8>)>,
}
```

En `impl Git`:

- `pub async fn uncommitted(&self) -> Result<SinConfirmar>`: `diff --binary --cached`, `diff --binary` y `ls-files --others --exclude-standard -z`. Lee cada archivo sin seguir desde `self.cwd`. Un enlace simbólico o algo que no sea un archivo normal se salta. Si la suma de los archivos sin seguir pasa de **64 MiB**, `GitError::Failed("hay más de 64 MiB de archivos sin seguir")`: un worker no necesita una copia así, y el coordinador puede confirmar antes o usar `inherit`.
- `pub async fn apply_uncommitted(&self, cambios: &SinConfirmar) -> Result<()>`: si `preparado` no está vacío, `apply --index --binary` con el parche por la entrada estándar; si `sin_preparar` no está vacío, `apply --binary`. Después escribe cada archivo sin seguir, creando sus carpetas. Una ruta absoluta o con `..` es `GitError::Failed("ruta no válida")`, sin escribir nada.

`run` no tiene entrada estándar: añade `run_with_stdin(&self, args, input: &[u8])`, con el mismo entorno, plazo y hooks vacíos que `run`.

- `pub async fn delete_branch(&self, name: &str, force: bool) -> Result<()>`: `branch -d` o `-D`, con `valid_branch_name` antes (si no vale, `GitError::Failed("nombre de rama no válido")` sin llamar a Git). La usa el paso 3 y la fase 24.

Tests en `branches.rs`, con un repositorio temporal como los que ya hay:

1. Un archivo preparado, otro modificado sin preparar, otro sin seguir en una subcarpeta y uno binario: `uncommitted` en la carpeta y `apply_uncommitted` en un worktree nuevo dejan los cuatro igual. En el worktree, `diff --cached` tiene lo preparado y `diff` lo no preparado.
2. Sin cambios: `SinConfirmar` vacío, y `apply_uncommitted` no toca nada.
3. Un archivo de `.gitignore` no se copia.
4. Una ruta con `..` en `sin_seguir`: error y nada escrito.
5. `delete_branch` borra una rama fusionada con `force: false`, y se niega con una sin fusionar salvo con `force: true`.

### 2. `af-core`: la rama del miembro (`model.rs`)

`Miembro` gana `rama: Option<String>`, con `#[serde(default)]` (R3). Sube `PROTOCOL_VERSION` y regenera `ui/src/generated` con `cargo test -p af-core`. Corrige los `Miembro { … }` que haya en el código y en los tests (`rama: None`).

### 3. `af-engine`: crear el worktree (`writers.rs` y `anthill/mod.rs`)

En `anthill/mod.rs`, al dar de alta con `share`:

- El sufijo son **8 caracteres hexadecimales aleatorios**: 4 bytes de `getrandom` (ya es dependencia de `af-engine`). Carpeta `{base}.worktrees\anthill-{name}-{sufijo}`; rama `anthill/{name}-{sufijo}`. Borra `let short`.
- El miembro guarda `rama: Some(rama)` al darse de alta, y `worktree` cuando el worktree está listo, como ahora.
- La respuesta de `add` gana `"workspace":"{carpeta}"` y `"branch":"{rama}"`, y su nota es la de T8 para `share` (paso 5).

En `writers.rs`, función nueva junto a `worktree_of` (que **no** cambia: la usa Orquestar):

```rust
/// El worktree de un worker de Anthill con `share` (AH-23): sale de `HEAD` de `git` y lleva sus
/// cambios sin confirmar. Si no se pueden repetir, borra el worktree y su rama y devuelve el error.
pub(crate) async fn share_worktree_of(
    git: Result<Git, GitError>,
    git_dir: std::path::PathBuf,
    folder: String,
    branch: String,
) -> Result<String, GitError>
```

1. `uncommitted()` en `git`. Si falla: `Err`, sin crear nada.
2. Lo mismo que `worktree_of`: `add_worktree`, y la ruta canónica.
3. `Git::new(&carpeta, &git_dir)` y `apply_uncommitted`. Si falla: `remove_worktree(&carpeta, true)` y `delete_branch(&branch, true)` en `git`, y `Err(GitError::Failed(format!("no se pudieron copiar tus cambios sin confirmar al worktree: {error}")))`.

`git_dir` es `self.config.data_dir.join("git")`, lo mismo que usa `git_at`. Llámala desde el `tokio::spawn` de `add` en lugar de `worktree_of`. Con `fork` (AH-18) también se copian: un worker bifurcado recibe la conversación, no una foto de los archivos, así que no hay otra foto que respetar (Swarm sí distingue, porque bifurca desde una foto del workspace).

El error que ya publica el monitor cuando falla («no se pudo crear el worktree de @{name}: {error}…») no cambia.

### 4. `status`

Cada miembro con rama gana `"branch":"…"` junto a `"worktree"`.

### 5. Textos

En `02-textos.md`, T8, con la fecha y `AH-23`: la fila de `anthill add` gana la variante de `share`:

`{"status":"added","name":"…","model":"…","conversation_id":"…","workspace":"…","branch":"…","note":"El encargo está en el tablero como #N. Trabajará en su worktree {carpeta}, rama {rama}: sale de tu commit actual con tus cambios sin confirmar. Fusiona su rama en tu carpeta antes de eliminarlo. Añade a los demás workers en este mismo turno y termínalo: un mensaje que nombre a @coordinator te despierta."}`

Y en `anthill status`, `"worktree"` y `"branch"` en la lista de campos. Copia la nota a `texts.rs`.

### 6. Tests (`host.rs`)

En un repositorio temporal con un archivo modificado, otro preparado y otro sin seguir:

1. `add` con `workspace:"share"`: la respuesta trae `workspace` y `branch`, y `branch` casa con `^anthill/uno-[0-9a-f]{8}$`. Cuando el worker arranca, su primera raíz es el worktree y los tres cambios están en él. `status` trae `worktree` y `branch`.
2. Dos hormigueros del mismo repositorio añaden cada uno un worker `uno` con `share`: los dos arrancan, con ramas distintas.
3. Con más de 64 MiB sin seguir (un archivo de 65 MiB basta), el worktree no se crea, el monitor publica el error y el worker no arranca. No queda ni carpeta ni rama.

### 7. Documentación

`docs/usuario/anthill.md`: donde explica el worktree propio, añade que sale del commit actual de la primera carpeta con sus cambios sin confirmar, y que la rama se llama `anthill/<nombre>-<8 letras y números>`.

## Aceptación

- Los tests de los pasos 1 y 6 pasan, y los de `share` de la fase 9 siguen pasando con el nombre nuevo.
- El nombre de un worktree no se repite entre enjambres.

## Verificación

`cargo fmt -p af-workspace -p af-core -p af-engine`, `cargo clippy` de los tres con `--all-targets -- -D warnings`, `cargo test -p af-workspace`, `cargo test -p af-core`, `cargo test -p af-engine` y `cargo test -p af-core-host --test host`. `npm --prefix ui run typecheck` por el tipo regenerado.
