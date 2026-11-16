# Fase 17 (opcional). Ayudantes de los workers

**Tarea:** `AH-17` · **Rama:** `task/AH-17-ayudantes` · **Depende de:** AH-09 y la decisión **D2** · **Toca:** `af-engine`, `docs/v2/03-sintesis.md`

**Esta fase cambia Q24 («un worker no delega»). No empieces sin que D2 conste como aprobada en `README.md`, con su fecha.** Si no consta, detente.

## Qué hace Antigravity

Un worker puede añadir ayudantes para su trozo (subtareas, un verificador, una investigación en paralelo). El ayudante le responde a él, no al coordinador. Un worker solo puede eliminar o cambiar de modelo a los que añadió él. Eliminar a un worker no elimina a sus ayudantes.

## Qué hace AgentForge

1. `add` deja de exigir `AnthillCoordinator`. El miembro nuevo lleva `anadido_por` con el nombre de quien lo añade, y el encargo lo publica ese miembro (`anthill_append(id, &quien, …)`).
2. **Un solo nivel:** un miembro cuyo `anadido_por` no es `coordinator` no puede añadir. Error: `Un ayudante no añade a otros. Pídeselo a @{anadido_por}.`
3. `kill` y `model` de un worker: solo sobre miembros cuyo `anadido_por` es él. Si no: `Solo puedes usar {accion} con los workers que añadiste tú, no con @{nombre}. Pídeselo a @coordinator.` El coordinador puede con todos.
4. `title` sigue siendo solo del coordinador.
5. El tope `MAX_WORKERS` cuenta a todos, ayudantes incluidos.
6. `kill` de un worker con ayudantes vivos: no los elimina. La respuesta lleva `"note":"Sus ayudantes siguen vivos: {lista}. Elimínalos si ya no hacen falta."`.
7. `T2` gana un apartado. Sustituye la frase de «Límites» que prohíbe añadir por: `Puedes añadir ayudantes para tu trozo con anthill{action:"add", name, brief} cuando se parta en piezas independientes o necesites que otro compruebe tu resultado. El encargo es todo lo que reciben: diles qué es suyo, qué no deben tocar y que te contesten a @{nombre}. Sigues siendo responsable de tu encargo: integra lo que te devuelvan y publica tú el resultado. Elimina a tus ayudantes antes de terminar. No uses los subagentes de tu CLI.`
8. La descripción `T3` cambia su última frase: `Un worker puede usar status, models y add, y kill y model solo con los que añadió él.`
9. La pestaña Miembros muestra bajo cada worker, sangrados, sus ayudantes.
10. Edita Q24 en `docs/v2/03-sintesis.md` con la fecha: «…no delegar a su vez, salvo en Anthill, donde un worker puede añadir ayudantes de un solo nivel».

Los permisos no cambian: un ayudante hereda los del coordinador, nunca más.

## Tests (`host.rs`)

- `a_worker_adds_a_helper_that_answers_to_it`: el encargo del ayudante lo firma el worker, y su respuesta despierta al worker y no al coordinador.
- `a_helper_cannot_add`.
- `a_worker_kills_only_its_own_helpers`.
- `killing_a_worker_leaves_its_helpers_and_says_so`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-engine
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test
```
