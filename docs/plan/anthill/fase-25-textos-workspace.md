# Fase 25. Las reglas explican cómo trabajar a la vez

**Tarea:** `AH-25` · **Rama:** `task/AH-25-textos-workspace` · **Depende de:** AH-22, AH-24 · **Toca:** `af-engine` (`texts.rs`, primer prompt), `af-mcp`, documentación

## Por qué

En Swarm no hay cerrojo: lo que evita los choques es lo que leen los agentes (`01-referencia-antigravity.md`, apartado 10). La skill del coordinador y el prompt del worker dicen que cada uno tenga sus archivos, que use `workspace:"share"` quien edita o compila a la vez que otros, que haga commit en su workspace y que se fusione antes de `kill`.

Nuestras reglas no lo dicen: T1 solo pide trozos que no choquen, y `share` solo lo explica la descripción de la herramienta. Por eso, en la prueba del 2026-11-20, el coordinador puso a cuatro workers en la misma carpeta y sin worktree.

Además, la prueba de git del mismo día lo dejó claro: dos autores que hacen commit en la misma carpeta comparten el índice. de 51 commits solo entraron 23, 13 intentos chocaron con `index.lock` y 18 de los 23 commits mezclaron archivos de los dos.

## Tareas

Cada texto nuevo va a `02-textos.md` con la fecha y `AH-25`, y tal cual a su sitio en el código.

### 1. T1, regla del coordinador

Después del punto 4 de «Para empezar», un punto 5 nuevo (el actual 5 pasa a 6):

```text
5. Los workers trabajan a la vez y en tu carpeta: AgentForge no los hace esperar. Por eso cada uno tiene sus archivos. Al que edite o compile a la vez que otros, dale su propio worktree con workspace:"share": sale de tu commit actual con tus cambios sin confirmar. Los que solo leen o verifican, en tu carpeta, sin workspace. Dos workers nunca hacen commit en la misma carpeta: comparten el índice de Git y sus commits se mezclan. Quien trabaja en un worktree hace commit allí y te dice su rama; tú la fusionas en tu carpeta (git merge) antes de eliminarlo. El worktree sale de tu primera carpeta: si el trabajo es de otra rama u otra carpeta, díselo en el encargo.
```

Y en el párrafo de `kill`, al final: `Si el worker tenía worktree, kill lo borra con su rama solo si no les queda nada sin fusionar; si queda algo, te lo dice en el tablero.`

### 2. T2, reglas del worker

Una marca nueva `{worktree}` al final de «Cómo trabajar». Se sustituye por:

- Si el worker tiene worktree: `- Trabajas en tu propio worktree, {ruta}, en la rama {rama}. Haz commit allí de tu trabajo antes de publicar tu resultado, y di en él la rama y los commits.`
- Si no: `- Trabajas en la carpeta del coordinador, a la vez que otros agentes. Toca solo tus archivos. No hagas commit salvo que tu encargo lo pida.`

En «Límites», después de «Puedes añadir ayudantes…», añade: `Dale a cada ayudante sus archivos. Si edita o compila a la vez que tú, añádelo con workspace:"share" y fusiona su rama antes de eliminarlo.`

Las marcas de `WORKER_RULE` se sustituyen en `texts.rs`, en la función que la usa, a la que llama `anthill_first_turn` (`anthill/mod.rs`). Pásale el worktree y la rama del miembro: en ese momento ya se saben, porque con `share` el primer turno espera al worktree (fase 9). Los tests de `texts.rs` que comprueban las marcas ganan `{worktree}`.

### 3. T3, herramienta `anthill` (`crates/af-mcp/src/main.rs`)

- `workspace`: `Para add: inherit (por defecto) trabaja en tus carpetas, a la vez que los demás. share le da un worktree de Git propio, que sale de tu commit actual con tus cambios sin confirmar: para quien edita o compila a la vez que otros. Fusiona su rama antes de kill.`
- La descripción general: `kill elimina a un worker para siempre` pasa a `kill elimina a un worker para siempre; si tenía worktree, lo borra con su rama solo si no queda nada sin fusionar`.

### 4. Tests

- `texts.rs`: los tests que comparan con `02-textos.md`, si los hay, siguen pasando. Uno nuevo: el primer prompt de un worker con `share` contiene su rama, y el de uno sin `workspace` contiene `Toca solo tus archivos`.
- `af-mcp`: el test del esquema de `anthill` comprueba la descripción nueva de `workspace`.

### 5. Documentación

`docs/usuario/anthill.md`, donde explica cómo reparte el coordinador: un párrafo con lo mismo que T1 punto 5, dicho al usuario. Cuándo conviene `share`, que los commits van en el worktree y que el coordinador fusiona antes de eliminar.

## Aceptación

- `02-textos.md`, `texts.rs` y `af-mcp` dicen exactamente lo mismo.
- Los tests del paso 4 pasan.

## Verificación

`cargo fmt -p af-engine -p af-mcp`, `cargo clippy` de los dos con `--all-targets -- -D warnings`, `cargo test -p af-engine anthill`, `cargo test -p af-mcp` y `cargo test -p af-core-host --test host`.
