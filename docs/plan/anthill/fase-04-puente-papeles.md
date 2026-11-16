# Fase 4. Puente MCP, papeles y forma de trabajo

**Tarea:** `AH-04` · **Rama:** `task/AH-04-puente-papeles` · **Depende de:** AH-01, AH-02 · **Toca:** `af-mcp`, `af-engine`, `af-core-host` (tests)

## Objetivo

Una conversación puede pasar a Anthill con su lista de modelos de worker. Su CLI recibe las cuatro herramientas y la regla del coordinador. De las herramientas, solo responde `anthill{action:"models"}`; las demás llegan en las fases 5 y 6.

## Tareas

### 1. Textos (`crates/af-engine/src/anthill/texts.rs`)

Crea el archivo y declara `pub(crate) mod texts;` en `anthill/mod.rs`. Copia de `02-textos.md`:

- `pub(crate) const COORDINATOR_RULE: &str` (T1) y `pub(crate) const WORKER_RULE: &str` (T2).
- Una constante por error sin llaves y una función por error con llaves, con estos nombres: `E01` … `E21` para las constantes y `e03(accion: &str) -> String`, `e05(nombre)`, `e06(nombre)`, `e07(nombre)`, `e08(nombre)`, `e09(modelo, lista)`, `e11(nombre)`, `e13(accion)`, `e19(nombre)`, `e20(nombre, agente)` para las funciones.
- Las funciones de T7: `first_prompt(nombre: &str, push: bool, seq: u64, encargo: &str) -> String` (T2 con `{nombre}` y `{push}` sustituidos, una línea en blanco y T7a), `wake_prompt(seq, cabeza, leido)` (T7b), `guard_prompt(cabeza, leido)` (T7c) y `switched_prompt(quien, modelo)` (T7d).

Test en el mismo archivo, `texts_name_the_tools_and_keep_their_marks`: `COORDINATOR_RULE` contiene `` `anthill` ``, `post_message`, `read_board` y `anthill_wait`; `first_prompt("parser", false, 2, "haz x")` empieza por `Eres @parser`, contiene `No hagas git push`, `#2` y `haz x`, y termina en `</agentforge-anthill>`.

### 2. El grupo `anthill` en `af-mcp` (`crates/af-mcp/src/main.rs`, receta R8)

1. `struct Roles`: campo `anthill: bool`. En `Roles::parse`: `anthill: has("anthill")`.
2. `const ANTHILL_TOOLS: [&str; 4] = ["anthill", "post_message", "read_board", "anthill_wait"];`
3. `fn anthill_definitions() -> Vec<Value>` con `define(...)`: las descripciones y propiedades de T3 a T6, **sin** `n`, `tasks` ni `workspace` (son de la fase 9). El `enum` de `action` va como `"enum": ["status","models","add","model","kill","title"]`.
4. `tools_for` y `serves`: añade el grupo.
5. En `run`, las llamadas a una herramienta de `ANTHILL_TOOLS` van al núcleo igual que las de `ORCHESTRATOR_TOOLS`: con `orchestrate(pipe, token, tool, arguments)`. Mira cómo se tratan esas y haz lo mismo.

Test en `af-mcp`: `the_anthill_group_serves_its_four_tools_and_only_them` — con `AF_BRIDGE_TOOLS=anthill` se listan las cuatro y no `delegate_task`; con `orquestar` no se lista ninguna de las cuatro.

### 3. Papeles (`crates/af-engine/src/orchestration.rs`)

1. `enum Role`: añade `AnthillCoordinator` y `AnthillWorker`. En `Role::tools`, los dos devuelven `"anthill"`.
2. `role_of`, en este orden: `tarea.is_some()` → `Worker`; `hormiga.is_some()` → `AnthillWorker`; `Orquestar` → `Orchestrator`; `Anthill` → `AnthillCoordinator`; si no, `Direct`.
3. Busca cada uso de `Role::Orchestrator` y de `Role::Worker` fuera de `on_orchestrate` (`grep -rn "Role::" crates/af-engine/src`). Donde `Orchestrator` sirva para **quitar a la CLI sus subagentes** o para **añadir `ORCHESTRATOR_RULE`** al contexto, `AnthillCoordinator` hace lo mismo, pero con `anthill::texts::COORDINATOR_RULE` en lugar de `ORCHESTRATOR_RULE`. Donde `Worker` sirva para quitar subagentes, `AnthillWorker` también. En `after_turn`, `maybe_wake` sigue siendo solo para `Orchestrator`.
4. `on_orchestrate`: antes del `match (role, tool)`, añade:

   ```rust
   if crate::anthill::TOOLS.contains(&tool) {
       let _ = reply.send(self.anthill_tool(&id, role, tool, &arguments));
       return;
   }
   ```

   con `pub(crate) const TOOLS: [&str; 4]` en `anthill/mod.rs`. En los brazos `(Role::AnthillCoordinator | Role::AnthillWorker, _)` del `match`, `tool_error("Herramienta desconocida.")`.

### 4. `anthill_tool` (`crates/af-engine/src/anthill/mod.rs`)

```rust
impl Actor {
    /// Una llamada a una herramienta de Anthill.
    pub(crate) fn anthill_tool(&mut self, id: &ConversacionId, role: Role, tool: &str, arguments: &Value) -> CommandResult
}
```

- Si `role` no es `AnthillCoordinator` ni `AnthillWorker`: `tool_error(E01)`.
- `tool == "anthill"`: lee `action` con `text_arg`. Sin ella, `E02`. `"models"` → la respuesta de T8 con la lista del coordinador (`self.anthill_models(id)`, abajo). Las demás acciones conocidas y las otras tres herramientas → `tool_error("Aún no disponible.")`. Acción desconocida → `e03`.
- `fn anthill_models(&self, id: &ConversacionId) -> Vec<ModeloWorker>`: si la conversación es un worker (`hormiga`), los de la conversación de su coordinador (`hormiguero.0` es su id); si no, `conversacion.anthill.modelos`.

### 5. Pasar a Anthill (`set_work_mode`)

Quita el rechazo de la fase 1. Con `forma == FormaTrabajo::Anthill`:

1. `tarea.is_some() || hormiga.is_some()` → `BadRequest`, «un worker no coordina (Q24)».
2. `anthill.modelos` vacío → `BadRequest`, «elige al menos un modelo para los workers».
3. Algún `agente` que `self.registry.get(&agente)` no conozca → `BadRequest`, «no hay ninguna CLI llamada {agente}».
4. Quita los repetidos de la lista (misma `model_key`), conservando el orden.
5. Guarda `conversacion.forma_trabajo` y `conversacion.anthill`, y recuerda la lista en su espacio con un método nuevo `remember_anthill(&espacio, &anthill)` en `roles.rs`, copiado de `remember_team`: escribe `Espacio.anthill`.

Con otra `forma`, `conversacion.anthill` no se toca. Y busca dónde una conversación nueva recibe el equipo recordado de su espacio (donde se lee lo que guardó `remember_team`): que reciba también `espacio.anthill`.

### 6. Ayuda para los tests (`crates/af-core-host/tests/host.rs`)

`async fn anthill(client: &mut Client, core: &Core) -> ConversacionId` (receta RA2), junto a la ayuda que crea una conversación en Orquestar.

## Tests (`host.rs`)

- `a_conversation_enters_anthill_with_its_worker_models`: tras `SetWorkMode`, la conversación del snapshot tiene `forma_trabajo == Anthill` y un modelo en `anthill.modelos`. Una conversación nueva del mismo proyecto nace con esa lista.
- `anthill_needs_at_least_one_worker_model`: con la lista vacía, error `BadRequest`.
- `the_coordinator_is_told_its_rule`: `client.say(&id, "context")` y la respuesta contiene «la conversación está en Anthill». En una conversación en Directo, no.
- `models_lists_only_what_the_user_chose`: `orquesta [{"tool":"anthill","arguments":{"action":"models"}}]` responde con `"models":["claude"]` y `"default":"claude"`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-mcp -p af-engine --all-targets -- -D warnings
cargo test -p af-mcp
cargo test -p af-engine
cargo test -p af-core-host --test host
```

## Hecho cuando

Los tests pasan y los de Orquestar siguen en verde. Una conversación en Directo o en Orquestar no recibe ninguna de las cuatro herramientas.
