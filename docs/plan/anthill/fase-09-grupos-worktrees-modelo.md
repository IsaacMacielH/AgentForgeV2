# Fase 9. Grupos numerados, worktrees y cambio de modelo

**Tarea:** `AH-09` · **Rama:** `task/AH-09-grupos-worktrees-modelo` · **Depende de:** AH-07 · **Toca:** `af-mcp`, `af-engine`, `af-core-host` (tests)

## Objetivo

Completar `anthill{action:"add"}` con `n`, `tasks` y `workspace`, y añadir la acción `model`. Con esto el núcleo de Anthill está completo.

## Tareas

### 1. Esquema (`crates/af-mcp/src/main.rs`)

Añade a la definición de `anthill` las propiedades `n`, `tasks` y `workspace` de T3.

### 2. Grupos numerados (`add` en `anthill/mod.rs`)

- `n` y `tasks` a la vez → `tool_error("Usa n o tasks, no los dos.")`.
- `n < 1` → `tool_error("n debe ser 1 o más.")`. `n == 1` o sin `n` ni `tasks`: un solo worker, como hasta ahora.
- `tasks` con algún elemento vacío tras `trim()` → `tool_error("tasks[{i}] está vacío: cada worker necesita su encargo.")`, con `i` empezando en 0.
- El grupo tiene `k = n` o `k = tasks.len()` workers, con los nombres de `board::numbered(name, k)`.
- Comprueba **todo antes de crear nada**: el nombre base con `validate_name`, que ningún `name-i` exista ya (ni vivo ni eliminado), que tampoco exista un miembro llamado `name` a secas, y que `vivos + k <= MAX_WORKERS` (si no, `E10`). Si algo falla, no se crea ninguno.
- El encargo de `name-i`: con `n`, el `brief`. Con `tasks`, `Tu parte: {tasks[i-1]}\n\n{brief}`.
- Crea cada uno como en la fase 5: su conversación, su encargo en el tablero y su primer turno.
- Respuesta: `{"status":"added","names":[…],"model":"…","conversation_ids":[…],"note":"…"}`, con la nota de T8.

`board::mentions` ya resuelve `@name` como todo el grupo (fase 3). `kill` con el nombre base elimina a todo el grupo: si `name` no es un miembro pero hay `name-<número>`, elimina a todos y responde `{"status":"killed","names":[…]}`.

### 3. Worktree propio (`workspace`)

- `inherit` o sin valor: como hasta ahora. Otro valor que no sea `share` → `tool_error("workspace debe ser inherit o share.")`.
- `share`: el worker trabaja en un worktree de Git propio de la **primera** carpeta del coordinador.

Crear un worktree es lento: va fuera del actor (R6). Lee `prepare_worktree` y `worktree_ready` en `orchestration.rs`: hacen esto mismo para una tarea de Orquestar. Haz lo equivalente:

1. En `add`, crea la conversación y el miembro, y publica el encargo, pero **no** pidas el primer turno. Apunta `(HormigueroId, nombre)` en `anthill_worktrees_pending`.
2. Lanza la creación con `tokio::spawn`, usando la misma función de `af-workspace` que usa `prepare_worktree`. Nombre de la rama: `anthill/{nombre}-{6 primeros caracteres del id de la conversación del worker}`.
3. Variante nueva `Message::AnthillWorktreeReady { hormiguero, nombre, result: Result<String, String> }`, atendida en `Actor::run`.
4. Si fue bien: la ruta del worktree sustituye a la primera raíz de la conversación del worker, `miembro.worktree = Some(ruta)`, `save_anthill`, y ahora sí el primer turno.
5. Si falló: publica como `monitor`, tipo `Sistema`, `@coordinator no se pudo crear el worktree de @{nombre}: {error}. Elimínalo y añádelo sin workspace, o arregla el repositorio.`, y llama a `anthill_ring`. El worker no arranca.
6. Si la primera carpeta no es un repositorio de Git: `tool_error("workspace share necesita un repositorio de Git en la primera carpeta.")`, antes de crear nada.

`kill` **no** borra el worktree (diferencia 8 de `README.md`). Si el miembro tenía uno, la respuesta lleva además `"worktree":"<ruta>"` y `"note":"Su worktree sigue ahí: fusiona o descarta su rama."`.

`status` incluye `"worktree"` en los miembros que lo tienen.

### 4. Acción `model`

`anthill{action:"model", name, model}`. Solo el coordinador (`e13("model")`).

1. Sin hormiguero → `E21`. Nombre desconocido → `e11`. Eliminado → `e08`. `monitor` → `e11("monitor")`.
2. `name` es `coordinator` o falta → `tool_error("Tu modelo lo cambia el usuario en el selector de la conversación.")`.
3. `model`: obligatorio aquí. `board::find_model` en la lista del coordinador; si no está → `e09`.
4. Otra CLI que la del miembro (`ModeloWorker.agente != miembro.agente`) → `e20(nombre, agente del miembro)`.
5. El miembro está ocupado → `e19`.
6. Cambia `modelo` y `esfuerzo` en la conversación del worker y en el `Miembro`. `save_conversation`, emite `ConversationChanged` y `save_anthill`.
7. Pide un turno al worker con el aviso `Modelo cambiado a {modelo}` y `texts::switched_prompt("coordinator", modelo)`.
8. Responde `{"status":"switched","name":"…","model":"…"}`.

## Tests (`host.rs`)

- `n_adds_numbered_copies_and_a_base_mention_reaches_them_all`: `add{name:"lint", n:2, brief:"calla"}` crea `lint-1` y `lint-2`; `@lint hola` despierta a los dos.
- `tasks_give_each_copy_its_slice_above_the_shared_brief`: el encargo de `mod-2` en el tablero contiene «Tu parte: b» y el `brief` común.
- `a_group_is_all_or_nothing`: con 7 workers vivos, `add{n:2}` da `E10` y no crea ninguno.
- `killing_the_base_name_kills_the_group`.
- `share_gives_the_worker_its_own_worktree_and_kill_keeps_it`: en un repositorio de Git de prueba, la primera raíz del worker es otra carpeta, existe, y sigue existiendo tras `kill`.
- `share_outside_git_is_refused`.
- `a_waiting_worker_changes_model_within_its_cli_and_wakes`: tras `model`, la conversación del worker tiene el modelo nuevo y recibe un turno.
- `a_model_outside_the_list_or_of_another_cli_is_refused`.
- `a_busy_worker_is_not_switched`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-mcp -p af-engine --all-targets -- -D warnings
cargo test -p af-mcp
cargo test -p af-engine
cargo test -p af-core-host --test host
```

## Hecho cuando

Los tests pasan. En ningún caso se lanza una CLI o un modelo que no esté en `conversacion.anthill.modelos` del coordinador: compruébalo leyendo `add` y `model` de arriba abajo antes del último commit.
