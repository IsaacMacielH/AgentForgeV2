# Fase 7. Despertar: avisos, aparcar y guardia

**Tarea:** `AH-07` · **Rama:** `task/AH-07-despertar` · **Depende de:** AH-06 · **Toca:** `af-engine`, `af-core-host` (tests)

## Objetivo

El enjambre se mueve solo: publicar un mensaje que nombra a un miembro aparcado le pide un turno, y un miembro que termina su turno con mensajes que lo nombran sin leer no se queda dormido. Al terminar esta fase, un hormiguero completo funciona de punta a punta con `fake-agent`.

## Las tres reglas

1. **Timbre.** Cuando se publica el mensaje `seq`, a cada miembro con conversación, vivo, que no sea el autor, al que el mensaje **atañe** (`board::concerns` con su `despertar`) y que esté **aparcado**, se le pide un turno con el aviso T7b.
2. **Aparcar.** Cuando termina el turno de un miembro y no hay nada sin leer que le ataña, queda aparcado. Si en ese turno no llamó a `anthill_wait`, espera por menciones desde lo que ha leído.
3. **Guardia.** Cuando termina el turno de un miembro y **sí** hay algo sin leer que le atañe, se le pide otro turno con el aviso T7c. Una sola vez por cada valor de la cabeza: si vuelve a terminar sin leer, se le deja dormir.

## Tareas

Crea `crates/af-engine/src/anthill/wake.rs` con un `impl Actor`.

### 1. Timbre

```rust
/// Despierta a los miembros aparcados a los que atañe el mensaje.
pub(crate) fn anthill_ring(&mut self, id: &HormigueroId, post: &PostTablero)
```

Para cada miembro con `conversacion: Some(conv)`, no eliminado y con `nombre != post.autor`:

1. Si `!board::concerns(post, &nombre, despertar)`, sigue con el siguiente.
2. Si `self.conversation_busy(&conv)`, sigue: lo recogerá la guardia.
3. Si esa conversación tiene su TUI abierta (`self.tui_of(&conv).is_some()`, como en `maybe_wake`), sigue.
4. Si `avisado_hasta >= post.seq`, sigue.
5. `avisado_hasta = post.seq` y pide el turno:

   ```rust
   let parts = vec![Parte::Notice { texto: format!("Tablero: mensaje nuevo #{}", post.seq) }];
   let _ = self.request_turn(conv, parts, texts::wake_prompt(post.seq, cabeza, leido_hasta));
   ```

Llama a `anthill_ring` desde los dos sitios que publican, **después** de guardar: `post_message` (fase 6) y el encargo de `add`. En `add` el worker nuevo aún no es miembro cuando se publica su encargo, así que no se le avisa dos veces: su primer turno es el de `first_prompt`.

Al final, `save_anthill` si cambió algún `avisado_hasta`.

### 2. Empieza un turno

`pub(crate) fn anthill_turn_started(&mut self, conv: &ConversacionId)`: si la conversación está en un hormiguero, quítala de `anthill_waited` y llama a `save_anthill`, para que la interfaz vea «trabajando». Llámala donde se llama a `task_started`.

### 3. Termina un turno

`pub(crate) fn anthill_after_turn(&mut self, conv: &ConversacionId)`. Llámala desde `after_turn` de `orchestration.rs`, al final. Si la conversación no es miembro de un hormiguero o el miembro está eliminado, no hace nada. Si no:

1. Lee los mensajes posteriores a `leido_hasta` (`storage.posts_since(id, leido_hasta, READ_LIMIT_MAX)`).
2. `pendiente` = alguno le atañe. Aquí siempre se mira con `Despertar::Menciones`, salvo que la conversación esté en `anthill_waited` y su `despertar` sea `Cualquiera`.
3. Si `pendiente` y `guardia_hasta < cabeza` → **guardia**: `guardia_hasta = cabeza`, `avisado_hasta = cabeza`, `save_anthill` y pide el turno:

   ```rust
   let parts = vec![Parte::Notice { texto: "Tablero: hay mensajes sin leer que te nombran".to_owned() }];
   let _ = self.request_turn(conv.clone(), parts, texts::guard_prompt(cabeza, leido_hasta));
   ```

4. Si no → **aparcar**: si la conversación no está en `anthill_waited`, `despertar = Menciones` y `espera_desde = leido_hasta`. `save_anthill`.

El coordinador sigue estas mismas reglas. Sus turnos normales, los que pide el usuario, no cambian.

### 4. Lo que no hay que hacer

- No despiertes a un miembro por sus propios mensajes.
- No despiertes al monitor: no tiene conversación.
- No pidas un turno a una conversación ocupada: `request_turn` es solo para las aparcadas.
- No uses `maybe_wake`: es de Orquestar.

## Tests (`host.rs`)

Los workers publican por defecto `@coordinator listo: …` (receta RA1).

- `a_post_that_names_a_parked_member_wakes_it`: el coordinador añade `uno`; cuando `uno` publica, el hilo del coordinador recibe el aviso «Tablero: mensaje nuevo #2» y un turno cuya respuesta es «Despertado.».
- `a_post_that_names_nobody_wakes_nobody`: `uno` con `guion` publica «terminé» sin `@`; el coordinador no recibe ningún turno. Espera 500 ms y comprueba que sus mensajes no cambian.
- `at_all_wakes_everyone_but_the_author`: el coordinador añade `a` y `b` con `calla`; después publica `@all regla`; los dos reciben el aviso, y el coordinador no.
- `anything_mode_wakes_on_any_post`: `a` con `guion` llama a `anthill_wait{since:1, mentions_only:false}`; el coordinador publica «sin mención»; `a` recibe el aviso.
- `the_guard_stops_a_member_from_sleeping_through_a_mention_once`: el coordinador añade `lento` con `calla espera 2000` y, mientras trabaja, publica `@lento hola`. Al terminar su turno, `lento` recibe una vez el aviso «Tablero: hay mensajes sin leer que te nombran». Espera 1 s más: no hay un tercer turno.
- `a_chain_runs_to_the_end`: el coordinador añade primero `revisor` (encargo `calla`) y después `autor`, con un `guion` que publica `@revisor hecho`. El mensaje de `autor` despierta a `revisor` y no al coordinador.
- `a_killed_member_is_never_woken`.
- `a_worker_added_is_not_rung_for_its_own_brief`: tras `add`, el worker tiene exactamente un turno.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-engine
cargo test -p af-core-host --test host
```

Ejecuta `cargo test -p af-core-host --test host anthill` tres veces seguidas: los tres pases deben ir en verde. Un test de despertar que falla a veces es un fallo real de orden: no subas las esperas para taparlo; detente y dilo.

## Hecho cuando

Los tests pasan tres veces seguidas y los de Orquestar siguen en verde.
