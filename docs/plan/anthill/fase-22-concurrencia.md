# Fase 22. Los workers de un hormiguero trabajan a la vez

**Tarea:** `AH-22` · **Rama:** `task/AH-22-concurrencia` · **Depende de:** AH-21 · **Toca:** `af-engine`, `af-core-host` (tests), `e2e`, documentación

## Por qué

Q18 cambió el 2026-11-20: dentro de un hormiguero, los workers en la misma carpeta **no se esperan**. Es lo que hace `/swarm` de Antigravity: no tiene ningún cerrojo, y los workers de `inherit` escriben a la vez en la carpeta del coordinador (`01-referencia-antigravity.md`, apartado 10). Lo que evita los choques es el reparto: un archivo por worker, y un worktree propio para quien escribe o compila a la vez que otros (fase 25).

Hoy el motor solo exime al coordinador y a sus workers entre sí: dos workers se esperan (`crates/af-engine/src/writers.rs`, `blocked_roots`, y `crates/af-engine/src/orchestration.rs`, `same_team`).

Con una conversación de **fuera** del hormiguero no cambia nada: un solo escritor por carpeta.

## Tareas

### 1. `same_team` (`orchestration.rs`)

Añade un caso: dos conversaciones que son hormigas del **mismo** hormiguero (`conversacion.hormiga.hormiguero` igual en las dos) son del mismo equipo. Vale para workers, ayudantes (AH-17) y el narrador (AH-20): todos llevan `hormiga`.

```rust
// Dos miembros del mismo hormiguero no se esperan (Q18, 2026-11-20, AH-22).
|| hormiguero_of(a).is_some() && hormiguero_of(a) == hormiguero_of(b)
```

Actualiza el comentario de `blocked_roots`: «Un orquestador y sus workers no se esperan… Dos workers sí se esperan entre ellos» pasa a decir que los workers de Orquestar sí se esperan y los de un hormiguero no.

### 2. El aviso de la cola dice quién ocupa la carpeta (`writers.rs`, `drain_queue`)

Hoy dice «Otra conversación está usando {rutas}. Este turno empezará cuando termine.». Cámbialo para nombrar a la primera conversación que ocupa una de las rutas bloqueadas:

- Si el dueño de la ruta está en `self.writers`: `La conversación «{titulo}» está usando {rutas}. Este turno empezará cuando termine.`, con el título de esa conversación (el mismo que muestra la barra lateral; si está vacío, `sin título`).
- Si lo que bloquea es un turno que espera delante en la cola (`ahead`), deja el texto de siempre: no hay dueño todavía.

Para eso `blocked_roots` tiene que devolver también el dueño. Haz una función nueva `blocking_owner(&self, id, roots) -> Option<ConversacionId>` que recorra `self.writers` con el mismo filtro (`!same_team`, `overlap`) y devuelva el primero. No cambies la firma de `blocked_roots`.

### 3. Tests (`crates/af-core-host/tests/host.rs`)

Con `anthill(&mut client, &core)` (RA2) y `fake-agent`:

1. **Dos workers a la vez.** El coordinador añade `uno` y `dos`, sin `workspace`, con el encargo `espera 1500` (RA1). Los dos turnos están en curso **a la vez**: ninguno de los dos pasa por `TurnState::Queued`. Compruébalo con los eventos `ConversationChanged`: los dos llegan a `Running` antes de que el primero termine.
2. **Uno de fuera sí espera.** Mientras `uno` trabaja (`espera 1500`), una conversación normal con la misma carpeta pide un turno. Queda en `Queued` y su razón empieza por `La conversación «`.
3. **Orquestar no cambia.** Copia el test que ya existe de dos workers de Orquestar en la misma carpeta y comprueba que siguen esperándose (si ese test ya existe, basta con que siga pasando; dilo en la nota).

### 4. La prueba de la ventana

`e2e/tests/raices.spec.js:257` espera `Otra conversación está usando`. Cámbialo por `está usando`, que vale para los dos textos.

### 5. Documentación

`docs/usuario/anthill.md`, apartado «Límites». La frase «Dos workers que escriben en la misma carpeta **se esperan**, como dos conversaciones cualesquiera. Con un worktree propio no.» pasa a ser:

> Los workers de un enjambre **trabajan a la vez**, aunque compartan carpeta: no se esperan entre ellos. Por eso el coordinador da a cada uno sus archivos, y un worktree propio a quien escribe o compila a la vez que otros. Una conversación de fuera del enjambre sí espera a que la carpeta quede libre.

## Aceptación

- Los tests del paso 3 pasan, y los de `writers.rs` y `orchestration.rs` que ya había siguen pasando.
- `cargo test -p af-engine` y `cargo test -p af-core-host --test host` pasan entero.
- La prueba de Playwright de `raices.spec.js` pasa.

## Verificación

`cargo fmt -p af-engine`, `cargo clippy -p af-engine --all-targets -- -D warnings`, `cargo test -p af-engine`, `cargo test -p af-core-host --test host`. Compila la ventana y pasa `npx --no-install playwright test tests/raices.spec.js` en `e2e/`.
