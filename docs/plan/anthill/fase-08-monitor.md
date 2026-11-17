# Fase 8. Monitor de atascos, cierre y reinicio

**Tarea:** `AH-08` · **Rama:** `task/AH-08-monitor` · **Depende de:** AH-07 · **Toca:** `af-engine`, `af-core-host` (tests)

## Objetivo

Un enjambre puede quedarse parado: todos aparcados, cada uno esperando a otro, y el trabajo sin terminar. Nadie publica, así que nadie despierta. El motor lo detecta con un tic y publica en el tablero, como `monitor`, un mensaje que nombra a quien puede moverlo. Además, tras reiniciar AgentForge, el hormiguero sigue donde estaba.

## Tareas

### 1. Reglas puras (`crates/af-engine/src/anthill/monitor.rs`)

Sin `Actor`, sin reloj y sin disco.

```rust
/// Lo que el monitor recuerda de un hormiguero entre tics. No se guarda en disco.
#[derive(Default)]
pub(crate) struct Memoria {
    pub ultima: Option<String>,        // clave del último aviso
    pub avisos: u32,                   // avisos seguidos con esa clave
    pub tics_desde: u32,               // tics desde el último aviso
    pub quietos: u32,                  // tics seguidos sin cambios
    pub cabeza_vista: u64,
    pub pingados: Vec<(String, u64)>,  // (miembro, seq) ya avisados con M2
}

/// Un miembro, como lo ve el monitor.
pub(crate) struct Visto<'a> { pub miembro: &'a Miembro, pub ocupado: bool }

pub(crate) enum Tic {
    Nada,
    Dormir,   // ya no hay nada que vigilar
    Avisar { clave: String, texto: String },
}

/// Decide qué hace el monitor en un tic. `posts`: los mensajes del tablero, en orden.
pub(crate) fn tic(anthill: &Hormiguero, vistos: &[Visto], posts: &[PostTablero], memoria: &mut Memoria, hora: &dyn Fn(u64) -> String) -> Tic
```

Por este orden:

1. `anthill.terminado`, o ningún worker vivo → `Dormir`.
2. Alguien ocupado → `quietos = 0`, `cabeza_vista = cabeza`, `Nada`. Un turno largo no es un atasco.
3. Cuenta la quietud: si `cabeza == cabeza_vista`, `quietos += 1`; si no, `quietos = 0` y `cabeza_vista = cabeza`. Si `quietos >= 5` y `ultima.is_none()` → `Dormir`.
4. **Espera al usuario:** el coordinador ha leído todo (`leido_hasta == cabeza`) y ningún worker vivo tiene un mensaje que lo nombre posterior a su `ultimo_post` → `Nada`. El enjambre espera a que el usuario conteste, y eso no lo arregla un aviso.
5. Busca el caso, el primero que encaje:
   - **M2/M3.** Un worker vivo fue nombrado en un mensaje `s` posterior a su `ultimo_post` (o no ha publicado nunca y `s` es posterior a su `encargo`). Toma el de `s` más bajo. Si `(nombre, s)` no está en `pingados` → añádelo y `Avisar` con `M2`, clave `ping:{nombre}:{s}`. Si ya está → `M3`, clave `silent:{nombre}:{s}`.
   - **M1.** Hay mensajes posteriores a `leido_hasta` del coordinador, que no son suyos ni del monitor, y sin menciones ni `todos` → `M1` con esos mensajes, clave `orphan:{mayor seq}`.
   - **M4.** Lo demás → `M4`, clave `idle:{cabeza}`.
6. No repetirse. Si la clave es igual a `ultima`: `tics_desde += 1`; si `avisos >= 3` → `Nada`; si `tics_desde < 3` → `Nada`; si no, `avisos += 1`, `tics_desde = 0` y avisa. Si la clave es distinta: `ultima = Some(clave)`, `avisos = 1`, `tics_desde = 0` y avisa.

Los textos `M1` a `M4` son los de T9. «Desde las {hora}» es la hora del último mensaje del tablero, con `hora(ms)`.

### 2. El tic en el actor

1. `config.anthill_tick: Duration`, junto a `schedule_tick`. Por defecto, `MONITOR_EVERY`.
2. En `Actor::run`, un `tokio::time::interval(self.config.anthill_tick)` más, con su brazo en el `select!`: `_ = anthill.tick(), if self.has_live_anthills() => self.check_anthills(),`.
3. `has_live_anthills`: algún hormiguero no terminado con un worker vivo.
4. `check_anthills`: para cada uno de esos, carga sus mensajes (`storage.posts_since(id, 0, READ_LIMIT_MAX)`; si hay más, basta con los últimos `READ_LIMIT_MAX`: usa `latest_posts`), llama a `monitor::tic` con su `Memoria` (`anthill_memory: HashMap<HormigueroId, Memoria>` en el actor) y:
   - `Avisar { texto, .. }` → `anthill_append(id, "monitor", &texto, TipoPost::Sistema)` y `anthill_ring` con ese mensaje.
   - `Dormir` → quita su `Memoria`.
5. Cualquier mensaje nuevo que no sea del monitor reinicia la quietud: en `anthill_append`, si `autor != "monitor"`, pon `quietos = 0` en su `Memoria`, si existe.

### 3. Reinicio

1. En `load_anthills`, apunta en `anthill_stopped: HashSet<ConversacionId>` las conversaciones de los workers vivos y del coordinador. No se guarda en disco.
2. `save_anthill` pasa `stopped = anthill_stopped.contains(conv)` a `board::state_of`: así salen como `Detenido`.
3. `anthill_turn_started` quita la conversación de `anthill_stopped`.
4. Un miembro detenido está aparcado: el timbre de la fase 7 ya lo despierta cuando alguien lo nombra. No hagas nada más.
5. Un worker cuyo primer turno no llegó a empezar antes de cerrar (`leido_hasta == encargo` y sin ningún mensaje del agente en su hilo): al cargar, pídele otra vez su primer turno con `first_prompt`, como `resume_tasks` hace con las tareas de Orquestar.

## Tests

En `monitor.rs`, tests de tabla sobre `tic`, con `hora = &|_| "20:31".to_owned()`:

- `a_finished_anthill_or_one_without_workers_sleeps`.
- `a_busy_member_is_never_a_stall`.
- `waiting_for_the_user_is_not_a_stall`: coordinador con todo leído y workers sin menciones pendientes → `Nada`.
- `a_mention_left_unanswered_pings_the_member_then_tells_the_coordinator`: primer tic, `M2` a `@verifier`; tras 3 tics sin cambios, `M3` a `@coordinator`.
- `a_result_addressed_to_nobody_is_reported_with_its_numbers`: `M1` con `#5 (de parser)`.
- `the_same_stall_is_not_reported_twice_in_a_row_and_stops_after_three`: con la misma clave, avisa en los tics 1, 4 y 7, y nunca más.
- `five_quiet_ticks_without_a_stall_put_it_to_sleep`.

En `host.rs`, con `anthill_tick` de 300 ms (añade a `Core::start` la forma de fijarlo, como se fija `schedule_tick` en los tests de tareas programadas):

- `a_stalled_anthill_gets_a_monitor_post_that_wakes_the_coordinator`: un worker con `guion` publica «listo» sin `@`. En menos de 3 s el tablero tiene un mensaje de `monitor` que empieza por `@coordinator [stall]`, y el coordinador recibe un turno.
- `after_done_the_monitor_is_silent`.
- `after_a_restart_members_are_stopped_and_a_mention_revives_them`: `core.restart()`; `status` dice `stopped`; el coordinador publica `@uno sigue` y `uno` recibe un turno.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-engine anthill
cargo test -p af-core-host --test host
```

## Hecho cuando

Los tests pasan. Con el tic de 300 ms, un enjambre que trabaja no recibe avisos: mientras un miembro está en un turno, aunque dure varios tics, el monitor no publica nada (test `a_long_turn_is_not_a_stall`). Con fake-agent, el escenario de `a_chain_runs_to_the_end` sí acaba con M2 a `@revisor`, porque un worker despertado no publica: es un atasco real y el monitor hace bien en avisar (test `a_chain_that_leaves_a_mention_unanswered_gets_the_monitor_alert`). Cambiado el 2026-11-17 por el orquestador: la frase anterior pedía que esa cadena no tuviera ningún aviso, lo que con fake-agent solo se consigue cegando al monitor.
