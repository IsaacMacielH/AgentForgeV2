# Fase 26. Un miembro en cola se ve como en cola

**Tarea:** `AH-26` · **Rama:** `task/AH-26-estado-en-cola` · **Depende de:** AH-22 · **Toca:** `af-core`, `af-engine`, `ui`, `af-core-host` (tests), `e2e`

## Por qué

`board::state_of` cuenta como `Trabajando` a un miembro cuyo turno espera en la cola, porque `conversation_busy` usa `TurnState::is_busy()`, que incluye `Queued`. La pestaña Miembros lo pone en «Activos» con «Trabajando», y el usuario cree que trabaja cuando está parado. Pasó en la prueba del 2026-11-20.

Tras la fase 22 ya no se esperan los miembros de un mismo hormiguero, pero un worker todavía puede esperar a una conversación de fuera, o a que llegue su worktree.

## Tareas

### 1. `af-core`: estado nuevo (`model.rs`)

`EstadoMiembro` gana `EnCola`, con doc: `Su turno espera a que se libere una carpeta.`. Sube `PROTOCOL_VERSION` y regenera `ui/src/generated` (`cargo test -p af-core`).

### 2. `af-engine`

- `board::state_of(eliminado, ocupado, en_cola, detenido)`: el orden es `Eliminado`, `EnCola` (si `en_cola`), `Trabajando` (si `ocupado`), `Detenido` y `Esperando`. Amplía la tabla de su test con los casos de `en_cola`.
- `save_anthill` (`anthill/mod.rs`, donde llama a `state_of`): `en_cola` es que la conversación del miembro tenga `TurnState::Queued`.
- `anthill status`: `state` gana el valor `queued` (T8, con la fecha y `AH-26`).
- El monitor (`monitor.rs`): un miembro en cola **no** está atascado, porque va a empezar solo. Cuenta como `working` en la regla del atasco. Un caso nuevo en su tabla.
- `wake.rs`: a un miembro en cola no se le timbra, igual que a uno que trabaja.

### 3. Interfaz (`ui/src/anthillMembers.ts` y su test)

- `sections`: los `en_cola` van en «Activos», debajo de los que trabajan.
- `stateLabel`: `En cola: espera a que se libere su carpeta`.
- `needsYou`: un worker en cola cuenta como uno que trabaja: el enjambre no espera al usuario.
- El punto de estado de la fila (`AnthillMiembros.tsx`): el mismo color que «Detenido», no el de «Trabajando».

Tests en `anthillMembers.test.ts` para las cuatro cosas.

### 4. Tests (`host.rs`)

Un worker de un hormiguero y una conversación de fuera con la misma carpeta. La de fuera trabaja (`espera 1500`). Se pide un turno al worker: `status` da `queued` mientras espera y `working` cuando arranca.

### 5. Prueba de la ventana

En `e2e/tests/anthill-miembros.spec.js` (la de `AH-12`): un miembro en cola sale en «Activos» con la etiqueta nueva. Usa el mismo montaje que ya tenga esa prueba para poner estados.

## Aceptación

- Un miembro en cola nunca sale como «Trabajando» ni como atascado.
- Los tests de los pasos 2 a 5 pasan.

## Verificación

`cargo fmt -p af-core -p af-engine`, `cargo clippy` de los dos con `--all-targets -- -D warnings`, `cargo test -p af-core`, `cargo test -p af-engine` y `cargo test -p af-core-host --test host`. `npm --prefix ui run typecheck`, `npm --prefix ui run test` y la prueba de Playwright de Miembros.
