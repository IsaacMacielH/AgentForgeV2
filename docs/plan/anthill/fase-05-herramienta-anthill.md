# Fase 5. Herramienta `anthill`: añadir, estado, título, modelos y eliminar

**Tarea:** `AH-05` · **Rama:** `task/AH-05-herramienta-anthill` · **Depende de:** AH-03, AH-04 · **Toca:** `af-engine`, `fake-agent`, `af-core-host` (tests)

## Objetivo

El coordinador crea su hormiguero, añade workers, los ve y los elimina. Cada worker es una conversación hija que arranca con su encargo. Todavía nadie despierta a nadie: eso es la fase 7.

## Contexto

Lee `delegate` en `crates/af-engine/src/orchestration.rs` antes de empezar: crear la conversación de un worker de hormiguero es lo mismo que crear la de un worker de Orquestar, sin `Tarea`.

## Tareas

### 1. Estado del actor (`anthill/mod.rs`)

1. Campo `anthills: HashMap<HormigueroId, Hormiguero>` en `Actor`.
2. `pub(crate) fn load_anthills(&mut self)`: lee `self.storage.anthills()`. Llámala al arrancar, junto a `load_tasks`.
3. `pub(crate) fn save_anthill(&mut self, id: &HormigueroId)` (receta RA3): recalcula el `estado` de cada miembro con `board::state_of(eliminado, ocupado, false)`, guarda con `storage.save_anthill` y emite `AnthillChanged`. «Ocupado» es lo que `maybe_wake` llama `busy`: `state.info.turn.is_busy() || self.turns.contains_key(conv)`. Sácalo a `fn conversation_busy(&self, id: &ConversacionId) -> bool` y úsalo en los dos sitios. El monitor nunca está ocupado.
4. `Actor::snapshot`: `hormigueros` con todos, ordenados por `creado_ms`.
5. `Command::GetBoard`: `storage.posts_since(id, since, limit.min(READ_LIMIT_MAX))` y la `cabeza` del hormiguero. Si no existe, `Board { posts: vec![], cabeza: 0 }`.

### 2. Publicar por dentro

```rust
/// Añade un mensaje al tablero y lo guarda. No despierta a nadie.
fn anthill_append(&mut self, id: &HormigueroId, autor: &str, texto: &str, tipo: TipoPost) -> Option<PostTablero>
```

`seq = cabeza + 1`. `menciones` y `todos`, con `board::mentions(texto, nombres)`, donde `nombres` son los miembros no eliminados cuyo papel no es `Monitor`. Guarda con `storage.append_post`; si falla, registra el error y devuelve `None` sin cambiar nada. Si va bien: `cabeza = seq`, y en el autor `ultimo_post = Some(seq)` y `ultimo_post_ms`. Emite `BoardPosted` y llama a `save_anthill`.

### 3. Las acciones

`anthill_tool` ya despacha (fase 4). Sustituye «Aún no disponible» para `status`, `title`, `add` y `kill`. `model` sigue sin estar (fase 9).

**`add`**, comprobaciones en este orden; la primera que falla responde:

1. `role != AnthillCoordinator` → `e13("add")`.
2. `brief` vacío tras `trim()` → `E04`.
3. `board::validate_name(name)` → su error. Sin `name` → `e05("")`.
4. Ya hay un miembro con ese nombre: eliminado → `e08`; vivo → `e07`.
5. `model`: sin él, el primero de `anthill_models`. Con él, `board::find_model`; si no está → `e09(modelo, lista separada por «, »)`.
6. `MAX_WORKERS` workers vivos → `E10`.

Después:

1. Si la conversación aún no tiene hormiguero, créalo: `id` y `coordinador` con su id, `titulo` vacío, y dos miembros. `coordinator`: papel `Coordinador`, su conversación, su `agente` y `modelo`, `anadido_por: "coordinator"`. `monitor`: papel `Monitor`, `conversacion: None`, `agente: "agentforge"`, `anadido_por: "coordinator"`.
2. Crea la conversación hija como hace `delegate`: mismo espacio y mismas raíces que el coordinador, su mismo `modo_permisos`, `agente`, `modelo` y `esfuerzo` del `ModeloWorker`, `titulo` `Anthill · {name}`, `forma_trabajo: Directo`, `hormiga: Some(Hormiga { hormiguero, nombre })`, y `share_grants` con el coordinador.
3. Publica el encargo: `anthill_append(id, "coordinator", &format!("@{name} {brief}"), TipoPost::Encargo)`. Sea `seq`.
4. Añade el `Miembro`: papel `Worker`, `despertar: Menciones`, `espera_desde`, `leido_hasta` y `avisado_hasta` a `seq`, `encargo: Some(seq)`, `anadido_por: "coordinator"`. `save_anthill`.
5. Arranca al worker: `self.request_turn(conv, vec![Parte::Notice { texto: format!("Encargo (#{seq}): {brief}") }], texts::first_prompt(name, push, seq, brief))`, con `push = self.user_asked_push(id)`.
6. Responde con el JSON de T8. `model` es su `model_key`.

**`status`**: sin hormiguero, el JSON `{"status":"Aún no hay enjambre…"}` de T8. Con él, el JSON de T8: un miembro por elemento, en orden de alta. `state` sale de `board::state_of`. `last_post_time` es `ultimo_post_ms` en hora local, `AAAA-MM-DD HH:MM:SS`. Los campos sin valor se omiten. Un worker también puede llamarla.

**`title`**: solo el coordinador (`e13("title")`). Crea el hormiguero si no existe. Guarda `title` recortado a 80 caracteres.

**`kill`**: solo el coordinador (`e13("kill")`). Sin hormiguero → `E21`. Nombre desconocido → `e11`. `coordinator` o `monitor` → `E12`. Ya eliminado → responde `killed` igualmente. Si no: `eliminado = true`, cancela su turno si está en uno (`cancel_turn`), añade a su hilo el aviso `Eliminado del enjambre por @coordinator` y `save_anthill`. **No publica nada en el tablero.**

### 4. El hilo de un worker

1. Es de solo lectura para el usuario: busca dónde `SendMessage` rechaza escribir en el hilo de un worker de Orquestar (`tarea.is_some()`) y rechaza igual si `hormiga.is_some()`.
2. Al borrar la conversación de un coordinador: elimina a todos sus workers como hace `kill`, borra sus conversaciones como se borran las de los workers de Orquestar, y llama a `storage.delete_anthill`.
3. `set_work_mode`: si la conversación tiene un hormiguero con algún worker vivo y la forma nueva no es Anthill → `BadRequest`, «elimina antes a los workers del enjambre».

### 5. `fake-agent` (`crates/fake-agent/src/orquesta.rs`, receta RA1)

Un prompt que empieza por `Eres @` es el primer turno de un worker de hormiguero. Su encargo es lo que hay entre la línea que acaba en `):` y `</agentforge-anthill>`. Por defecto llama a `post_message` con `@coordinator listo: <encargo>` y responde «Publicado.». Con `calla`, no publica. Con `espera <ms>`, espera antes. Con `guion [<json>]`, ejecuta esas llamadas en lugar de publicar, como `orquesta`. Un prompt que empieza por `<agentforge-anthill>` responde «Despertado.» y nada más. Añádelo a la tabla del comentario de cabecera.

## Tests (`host.rs`)

- `adding_a_worker_creates_its_thread_and_posts_its_brief`: tras `add` de `parser`, el snapshot tiene un hormiguero con `coordinator`, `monitor` y `parser`; hay una conversación `Anthill · parser` con `hormiga`; `GetBoard` da el `#1`, de `coordinator`, tipo `encargo`, texto `@parser …`, y, cuando el worker termina, el `#2` `@coordinator listo: …`.
- `a_name_is_used_once_and_never_after_a_kill`: segundo `add` con el mismo nombre → contiene «ya tiene un miembro»; tras `kill`, otro `add` → «no se puede reutilizar».
- `only_the_listed_models_run`: `add` con `model: "codex"` cuando la lista es `claude` → «no está en la lista»; la conversación no se crea.
- `a_worker_cannot_add_kill_or_title`: un worker con `guion` que llama a `add` recibe «Solo el coordinador».
- `killing_stops_the_worker_and_adds_nothing_to_the_board`: `add` con encargo `calla espera 5000`, `kill` y el turno del worker termina cancelado; la cabeza del tablero no cambia.
- `the_ninth_worker_is_refused`.
- `a_worker_thread_is_read_only`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine -p fake-agent --all-targets -- -D warnings
cargo test -p af-engine
cargo test -p af-core-host --test host
```

## Hecho cuando

Los siete tests pasan, y al reiniciar el núcleo (`core.restart()`) el hormiguero y su tablero siguen en el snapshot.
