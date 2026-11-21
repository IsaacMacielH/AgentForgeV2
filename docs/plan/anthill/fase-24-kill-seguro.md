# Fase 24. `kill` limpia el worktree solo si no se pierde nada

**Tarea:** `AH-24` · **Rama:** `task/AH-24-kill-seguro` · **Depende de:** AH-23 · **Toca:** `af-workspace`, `af-engine`, `af-core-host` (tests), documentación

## Por qué

En Swarm, `kill` borra el workspace del worker sin mirar nada: `git worktree remove --force` y después `git branch -D` (`git_utils.RemoveWorktree`, visto en el ensamblador). Se pierden los cambios sin confirmar **y** los commits sin fusionar, sin aviso. En la prueba del 2026-11-20 un worker con un archivo sin confirmar lo perdió así (`01-referencia-antigravity.md`, apartado 10).

Hoy, en AgentForge, `kill` deja siempre el worktree y la rama (diferencia 8 de `README.md`). Nada se pierde, pero se acumulan worktrees y ramas que nadie borra.

Lo decidido: `kill` borra el worktree y la rama **solo si no queda nada sin fusionar**. Si queda algo, los deja y lo dice en el tablero.

## Tareas

### 1. `af-workspace` (`git.rs`)

`pub async fn head_commit(&self) -> Result<String>`: `rev-parse HEAD`, recortado. Test: en un repositorio con un commit, devuelve 40 caracteres hexadecimales.

`delete_branch` y `commits_ahead` ya existen (fase 23 y OC-38).

### 2. La comprobación, fuera del actor (`writers.rs`)

```rust
/// Lo que queda en el worktree de un worker eliminado (AH-24).
pub(crate) enum Limpieza {
    /// No quedaba nada: worktree y rama borrados.
    Borrado,
    /// Queda algo: no se ha tocado nada.
    Queda { sin_confirmar: bool, sin_fusionar: usize },
}

pub(crate) async fn clean_worktree(
    base: Result<Git, GitError>,
    git_dir: std::path::PathBuf,
    worktree: String,
    branch: String,
) -> Result<Limpieza, GitError>
```

1. Si la carpeta `worktree` ya no existe: borra la rama con `delete_branch(&branch, false)` si existe y devuelve `Borrado`.
2. `Git::new(worktree, git_dir)`: `is_dirty()` y `commits_ahead(&base.head_commit()?)`. `commits_ahead` ya descuenta los commits que se trajeron con `cherry-pick`.
3. Si está limpio y no hay commits por delante: `base.remove_worktree(worktree, false)` (sin `--force`: si Git se niega, es que algo cambió y se devuelve su error) y `base.delete_branch(&branch, true)`. `force` aquí es seguro: el paso 2 ya comprobó que no queda nada sin fusionar en la rama actual del coordinador. Devuelve `Borrado`.
4. Si no: `Queda { … }`, sin tocar nada.

`base` es el `git_at` de la primera carpeta del coordinador, la misma de la que salió el worktree.

### 3. `kill` (`anthill/mod.rs`)

En `anthill_kill`, para cada miembro eliminado que tenga `worktree` y `rama`:

- La respuesta ya no dice «Su worktree sigue ahí: fusiona o descarta su rama.». Dice: `AgentForge borrará su worktree y su rama si no les queda nada sin fusionar. Si queda algo, te lo dirá en el tablero.`, y sigue llevando `"worktree"`.
- Lanza `clean_worktree` con `tokio::spawn` (R6). Variante nueva `Message::AnthillWorktreeCleaned { hormiguero, nombre, quien, result: Result<Limpieza, String> }`, atendida en `Actor::run`. `quien` es quien hizo `kill`: `coordinator` o el worker que lo añadió (AH-17).

También con `kill` del nombre base de un grupo: lo mismo para cada uno.

Si el worker se elimina **mientras se crea su worktree** (`anthill_worktree_ready` con `miembro.eliminado`), hoy el worktree se queda. Ahora, si se creó bien, lanza también `clean_worktree`: está recién hecho y limpio, así que se borra. Usa como `quien` a `anadido_por`.

### 4. El resultado (`anthill_worktree_cleaned`, en `anthill/mod.rs`)

- `Borrado`: `worktree = None` y `rama = None` en el miembro, y `save_anthill`. No se publica nada.
- `Queda`: el monitor publica, tipo `Sistema`, y llama a `anthill_ring`:
  `@{quien} el worktree de @{nombre} sigue en {ruta}, rama {rama}: {motivo}. Fusiona su rama en tu carpeta o bórrala tú; AgentForge no la toca.`
  `{motivo}`: `tiene cambios sin confirmar`, `tiene {un commit | N commits} sin fusionar`, o las dos unidas con `y`.
- `Err(error)`: el monitor publica `@{quien} no se pudo comprobar el worktree de @{nombre} ({ruta}): {error}. Sigue ahí.` y llama a `anthill_ring`.

Añade los tres textos a `02-textos.md`, T9, con la fecha y `AH-24`, y a `texts.rs`. La nota del paso 3 va a T8, fila de `anthill kill`.

### 5. Tests (`host.rs`)

Todos con un worker `share` en un repositorio temporal (fase 23):

1. **Sin cambios.** `kill` del worker: la respuesta trae la nota nueva. Al rato, la carpeta del worktree no existe, la rama tampoco, `status` ya no trae `worktree`, y el tablero no tiene ningún mensaje nuevo.
2. **Con un archivo sin confirmar.** El test escribe un archivo en el worktree antes del `kill`. El worktree y la rama siguen, y el monitor publica un mensaje a `@coordinator` con `tiene cambios sin confirmar`.
3. **Con un commit sin fusionar.** El test hace un commit en el worktree. Sigue todo, y el mensaje dice `tiene un commit sin fusionar`.
4. **Con el commit ya fusionado.** El test hace el commit y lo fusiona en la carpeta del coordinador (`git merge`). Se borra todo, sin mensaje.
5. **Eliminado mientras se crea.** `kill` justo después de `add`: cuando llega el worktree, se borra y el worker no arranca.

### 6. Documentación

- `docs/usuario/anthill.md`, «Límites»: la frase «Si tenía un worktree propio, el worktree se queda, y AgentForge le dice al coordinador dónde está.» pasa a: «Si tenía un worktree propio, AgentForge lo borra con su rama solo si no les queda nada sin fusionar. Si queda algo, lo deja y avisa en el tablero.»
- `README.md`, diferencia 8: ya la actualizó `AH-21`. Comprueba que dice lo mismo que el código.

## Aceptación

- Los cinco tests del paso 5 pasan.
- Ningún camino borra un worktree con cambios sin confirmar ni una rama con commits sin fusionar.

## Verificación

`cargo fmt -p af-workspace -p af-engine`, `cargo clippy` de los dos con `--all-targets -- -D warnings`, `cargo test -p af-workspace`, `cargo test -p af-engine` y `cargo test -p af-core-host --test host`.
