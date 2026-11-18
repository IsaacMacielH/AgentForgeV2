# Fase 18 (opcional). Bifurcar un miembro

**Tarea:** `AH-18` · **Rama:** `task/AH-18-bifurcar` · **Depende de:** AH-09 y la decisión **D7** · **Toca:** `af-mcp`, `af-engine`

**No empieces sin que D7 conste como aprobada en `README.md`.**

## Qué hace Antigravity

`add` con `fork:"<miembro>"` (o `"coordinator"`): el worker nuevo no empieza de cero, sino con una copia de la conversación de ese miembro, con lo que ya leyó y decidió. Sirve cuando una investigación se parte en dos ramas, o para sustituir a un worker eliminado sin perder su historia.

## Qué hace AgentForge

AgentForge ya sabe bifurcar una conversación (`crates/af-engine/src/fork.rs`). Léelo entero antes de empezar: esta fase lo reutiliza y no escribe otra forma de copiar.

1. Propiedad nueva `fork` en el esquema de `anthill` (`af-mcp`): `Para add: el nombre de un miembro, o coordinator. El worker nuevo empieza con una copia de su conversación en vez de empezar de cero.`
2. En `add`, con `fork`:
   - El miembro debe existir (`e11`). Puede estar eliminado: su historia sigue ahí.
   - **Misma CLI:** una conversación solo se bifurca dentro de su CLI. Si el modelo pedido es de otra: `tool_error("@{fork} usa la CLI {agente}: su copia solo puede seguir con un modelo de esa CLI.")`. Sin `model`, se usa el primero de la lista que sea de esa CLI; si no hay ninguno, el mismo error.
   - El miembro origen no puede estar a mitad de un turno: `e19`.
   - Salvo que el origen sea quien llama: el coordinador o un worker pueden bifurcarse a sí mismos, con la historia guardada hasta ese turno. (Añadido el 2026-11-18 por el orquestador: quien llama a `add` siempre está en un turno.)
   - Si `fork.rs` dice que esa CLI no admite bifurcar, devuelve su error tal cual.
3. Crea la conversación del worker bifurcando la del origen, con las mismas funciones que usa la orden de bifurcar, y ponle `hormiga`, el título `Anthill · {name}` y los permisos del coordinador.
4. Su primer prompt no es `first_prompt` sino este, más `T7a`:

   ```text
   Eres @{nombre}. Todo lo anterior a este turno es la memoria de @{origen}, copiada al crearte. @{origen} sigue trabajando con su propia copia: los planes que veas ahí no son encargos para ti, y lo que estuviera haciendo lo sigue haciendo él. Sigue tu encargo de este turno, coordínate en el tablero y no repitas el trabajo de @{origen}.
   ```

   seguido de una línea en blanco y `WORKER_RULE` con su nombre.
5. `fork` con `n` o `tasks` → `tool_error("fork crea un solo worker: no lo uses con n ni con tasks.")`.

## Tests (`host.rs`)

- `a_forked_worker_starts_with_its_source_history`: con `fake-agent`, el contexto del worker nuevo incluye un texto que solo estaba en la conversación del origen.
- `forking_across_clis_is_refused`.
- `forking_a_busy_member_is_refused`.
- `the_coordinator_can_fork_itself`: el coordinador se bifurca a sí mismo desde su propio turno, y el worker nuevo recibe su historia guardada. (Añadido el 2026-11-18 por el orquestador.)

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-mcp -p af-engine --all-targets -- -D warnings
cargo test -p af-mcp
cargo test -p af-engine
cargo test -p af-core-host --test host
```
