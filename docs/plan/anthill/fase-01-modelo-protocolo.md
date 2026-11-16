# Fase 1. Modelo y protocolo

**Tarea:** `AH-01` · **Rama:** `task/AH-01-modelo-protocolo` · **Depende de:** — · **Toca:** `af-core`, `af-engine` (solo para que compile), `ui/src/generated`, `docs/v2/03-sintesis.md`

## Objetivo

Que existan los tipos y las órdenes de Anthill. Al terminar, nada funciona todavía: la forma de trabajo Anthill existe pero el núcleo la rechaza.

## Antes de empezar

Comprueba que el dueño aprobó la decisión D1 de `README.md`. Si no consta, detente.

## Tareas

### 1. Entidades (`crates/af-core/src/model.rs`)

1. Añade la variante `Anthill` a `FormaTrabajo`, con `/// Anthill.`.
2. Añade, después de `Equipo`, los tipos del apartado 3.1 de la guía: `HormigueroId`, `ModeloWorker`, `EquipoAnthill`, `Hormiga`, `PapelMiembro`, `Despertar`, `EstadoMiembro`, `Miembro`, `Hormiguero`, `TipoPost` y `PostTablero`. Todos con `#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]` y `#[ts(export)]`. Los `enum`, además, con `Copy` y `#[serde(rename_all = "snake_case")]`. `EquipoAnthill` también deriva `Default`. `HormigueroId` copia los derives de `ConversacionId`.
3. Cada tipo y cada campo lleva su `///` (usa los comentarios del apartado 3.1). Los `u64` llevan `#[ts(type = "number")]`, y los `Option<u64>`, `#[ts(type = "number | null")]`.
4. En `Conversacion`, añade al final, los dos con `#[serde(default)]`:
   - `pub anthill: EquipoAnthill` — `/// En Anthill, los modelos que el coordinador puede dar a los workers.`
   - `pub hormiga: Option<Hormiga>` — `/// Si es el hilo de un worker de un hormiguero, cuál y con qué nombre.`
5. En `Espacio`, añade con `#[serde(default)]`: `pub anthill: EquipoAnthill` — `/// Los modelos de worker que se eligieron la última vez en este proyecto.`
6. Arregla cada sitio donde se construyen `Conversacion` o `Espacio` (el compilador los señala): `anthill: EquipoAnthill::default()` y `hormiga: None`.
7. Donde un `match` sobre `FormaTrabajo` deje de compilar, trata `Anthill` igual que `Directo`. La fase 4 lo cambia.

### 2. Protocolo (`crates/af-core/src/ipc.rs`, receta R1 y R2)

1. `Command::SetWorkMode`: añade el campo `anthill: EquipoAnthill` con `#[serde(default)]` y `/// En Anthill, los modelos que puede usar para los workers.`
2. Orden nueva `GetBoard { hormiguero: HormigueroId, since: u64, limit: u32 }` — `/// Los mensajes del tablero posteriores a since, de más antiguo a más nuevo.` `since` lleva `#[ts(type = "number")]`.
3. Respuesta nueva `CommandResult::Board { posts: Vec<PostTablero>, cabeza: u64 }`.
4. Eventos nuevos en `CoreEvent`:
   - `AnthillChanged { hormiguero: Hormiguero }` — `/// Cambió un hormiguero: su título, sus miembros o su estado.`
   - `BoardPosted { hormiguero: HormigueroId, post: PostTablero }` — `/// Un mensaje nuevo en un tablero.`
5. `Snapshot`: campo `hormigueros: Vec<Hormiguero>`.
6. Añade un ejemplo de `GetBoard` y uno de `SetWorkMode` con `forma: FormaTrabajo::Anthill` al test `every_command_round_trips`.
7. Sube `PROTOCOL_VERSION` en 1 y búscalo en `e2e/` (R1, paso 8).

### 3. Que compile el motor (`crates/af-engine`)

1. `Actor::handle`: brazo de `Command::GetBoard { .. }` que devuelve `CommandResult::Board { posts: Vec::new(), cabeza: 0 }`.
2. Brazo de `SetWorkMode`: pasa el campo nuevo a `set_work_mode` como cuarto parámetro `anthill: EquipoAnthill`.
3. `set_work_mode` (`orchestration.rs`): si `forma == FormaTrabajo::Anthill`, devuelve `CommandResult::Error { code: ErrorCode::BadRequest, message: "Anthill aún no está disponible".to_owned() }`. No uses todavía el parámetro `anthill` (nómbralo `_anthill`).
4. `Actor::snapshot`: `hormigueros: Vec::new()`.

### 4. Interfaz, lo mínimo (`ui/src`)

1. `cargo test -p af-core` regenera `ui/src/generated`.
2. `ui/src/store.ts` (R2): campo `hormigueros: Hormiguero[]` en `State` e `initialState`; cópialo en `"snapshot"`; `case "anthill_changed"` sustituye o añade por `hormiguero.id`; `case "board_posted"` no hace nada todavía (`return state`).
3. Donde TypeScript deje de compilar por la variante `"anthill"` o por el campo `anthill` de `set_work_mode`, envía `anthill: { modelos: [] }` y trata `"anthill"` como `"directo"`.

### 5. Documento vivo

En `docs/v2/03-sintesis.md`, fila Q7, cambia «forma de trabajo (Directo u Orquestar)» por «forma de trabajo (Directo, Orquestar o Anthill; Anthill desde 2026-11-16, ver `docs/plan/anthill/README.md`)».

## Tests

- `model.rs`: `anthill_is_the_third_work_mode` — `serde_json::to_string(&FormaTrabajo::Anthill)` es `"\"anthill\""`, y una `Conversacion` guardada sin `anthill` ni `hormiga` se lee con sus valores por defecto.
- `store.test.ts`: `anthill_changed` añade un hormiguero y, repetido con el mismo `id`, lo sustituye.
- `host.rs`: `anthill_is_refused_until_it_exists` — `SetWorkMode` con `Anthill` devuelve error `BadRequest`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-core -p af-engine --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-engine
cargo test -p af-core-host --test host anthill
npm --prefix ui run typecheck
npm --prefix ui run test
```

## Hecho cuando

Todo lo anterior pasa, `ui/src/generated` tiene `Hormiguero.ts`, `Miembro.ts`, `PostTablero.ts` y `EquipoAnthill.ts`, y Directo y Orquestar funcionan como antes (`cargo test -p af-core-host --test host orchestr` en verde).
