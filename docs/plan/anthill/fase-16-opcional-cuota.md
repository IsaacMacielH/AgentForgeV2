# Fase 16 (opcional). Avisos de cuota

**Tarea:** `AH-16` · **Rama:** `task/AH-16-cuota` · **Depende de:** AH-09 y la decisión **D6** · **Toca:** `af-engine`

**No empieces sin que D6 conste como aprobada en `README.md`.**

## Qué hace Antigravity

Al empezar un turno con un modelo corto de cuota, el miembro recibe un aviso `[quota]`, y `models` devuelve cuánto queda y cuándo se repone (`01-referencia-antigravity.md`, apartado 7). Un miembro sin cuota se queda parado hasta que alguien le cambia el modelo.

## Qué hace AgentForge

AgentForge ya conoce los límites de uso de cada CLI (`LimiteUso`, lo que pinta `UsageMeter`). De Agy no se mide nada (Q11): para Agy, nunca hay dato.

1. `anthill{action:"models"}` añade, por cada modelo cuya CLI tenga dato, `"quotas":{"claude:sonnet":{"remaining":"12%","resets":"2026-11-22 00:08"}}`. Sin dato, el modelo no aparece en `quotas`.
2. Al pedir un turno de aviso a un miembro (T7b y T7c) cuya CLI esté por debajo del 10 %, el prompt lleva una línea más dentro de las etiquetas: `[cuota] Tu CLI {agente} tiene poca cuota ({resto} libre; se repone el {fecha}). Si te quedas sin ella, díselo a @coordinator antes de parar.`
3. Cuando el turno de un worker falla por límite de uso (el motor ya distingue ese fallo: es el que prueba la palabra `usage-limit` de `fake-agent`), publica como `monitor`, tipo `Sistema`: `@coordinator @{nombre} se ha quedado sin cuota en {agente} hasta {fecha}. Dale su trabajo a un worker de otra CLI con anthill{action:"add"}, o espera a que se reponga y nómbralo entonces.` (con la fecha local AAAA-MM-DD HH:MM de reposición de esa CLI) o, si no se conoce la fecha, `@coordinator @{nombre} se ha quedado sin cuota en {agente}. Dale su trabajo a un worker de otra CLI con anthill{action:"add"}, o espera a que se reponga y nómbralo entonces.`, y llama a `anthill_ring`. (Cambiado el 2026-11-17 por el orquestador: la cuota es de la CLI, y `model` no puede sacar a un worker de su CLI.)
4. `add` y `model` con un modelo cuya CLI esté agotada: `tool_error("{modelo} no tiene cuota hasta {fecha}. Elige otro de anthill{action:\"models\"}.")`.

Un miembro **no** se cambia de modelo él solo: solo lo hace el coordinador, y solo dentro de la lista del usuario (diferencia 7).

## Tests

- `monitor.rs` no cambia.
- `host.rs`: `a_worker_out_of_quota_is_reported_to_the_coordinator` (encargo `usage-limit`); `models_reports_quota_only_where_it_is_known`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-engine
cargo test -p af-core-host --test host
```
