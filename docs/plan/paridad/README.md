# Plan de paridad con las apps de escritorio de los proveedores

**Escrito y aprobado en sus decisiones base (`D1`–`D5`) por el dueño el 2026-12-07.** La investigación de partida y la matriz de paridad están en [`docs/research/paridad-proveedores.md`](../../research/paridad-proveedores.md) (`PP-00`). La tarea de planificación es `PP-PLAN` (rama `task/PP-PLAN-fichas-paridad`).

El objetivo (Q27, Q7 y Q16 de [`docs/v2/03-sintesis.md`](../../v2/03-sintesis.md)) es que usar Claude, Codex, OpenCode, Antigravity (`agy`) u Openference dentro de AgentForge conserve **el vocabulario y las capacidades de la app de escritorio de cada proveedor** dentro de una sola interfaz ligera (Q21): preajustes de permisos nativos sobre las cinco categorías internas del motor, catálogo dinámico de comandos y modelos sin gastar tokens, envío sin bloqueo, mapeo de acciones estructuradas y salto seguro a la TUI de la conversación (Q8, Q15).

| Documento | Qué contiene |
|---|---|
| [`00-guia-comun.md`](00-guia-comun.md) | Reglas, entidades comunes en `af-core`, invariantes de seguridad (`Q7`, `Q11`, `Q22`, `Q23`, `Q24`) y recetas. **Léela entera antes de tu fase** |
| [`../../research/paridad-proveedores.md`](../../research/paridad-proveedores.md) | Evidencia medida sin tokens en Claude `2.1.323`, Codex `0.164.0` y OpenCode `2.3.0`, matriz de paridad y decisiones `D1`–`D5` |

## Decisiones del dueño incorporadas (`2026-12-07`)

| # | Tema | Decisión vinculante para las fases |
|---|---|---|
| **D1** | Colisión en «/» y con `$skill` | `/anthill` queda fijo en la primera fila; el resto se agrupa por origen (**proveedor activo primero**, AgentForge debajo) enviando `command_source` por IPC. Si el usuario teclea `/nombre` sin elegir fila, gana el proveedor salvo `/anthill`. Cuando una `$skill` viaja como `UserInput::Skill` (Codex) o `/skill` nativo, no se duplica en `<instrucciones-adjuntas>` |
| **D2** | Preajustes visibles de Codex | Cinco preajustes en el manifiesto (**`Plan` · `Ask for approval` · `Ask on request` · `Approve for me` · `Full access`**) más los perfiles de `permissionProfile/list` cuando `Q23` lo permita, manteniendo `barrera = false` y el aviso honesto sobre el sandbox de Windows en `Ask on request` y `Approve for me` |
| **D3** | Modos visibles en Antigravity (`agy`) bajo `Q11` | Mostrar solo **`Plan (solo por prompt)`** (`SoloLectura`) y **`Turbo (Bypass)`**, con el aviso permanente de `agy.toml`, sin ofrecer modos que la CLI no cumple. `Turbo (Bypass)` es el predeterminado de `agy`, como hoy: se clasifica en la categoría interna `Preguntar` con `pide_confirmacion = false` y `barrera = false`. Es la **única excepción** a la invariante 1, porque `agy` va siempre con `--dangerously-skip-permissions` (Q11) y la categoría `Preguntar` mantiene *fail-closed* las tarjetas propias del núcleo (rutas, navegador, workers de otras CLIs). Ver invariante 1 de `00-guia-comun.md` |
| **D4** | Canal de OpenCode | `PP-01` a `PP-10` trabajan sobre `opencode acp` aprovechando `configOptions` (`mode`, `model`, `effort`) y `available_commands_update` más el lector local de skills; `PP-11` mide `opencode serve` frente al tope de RAM de `Q21` antes de decidir si cambiar de familia |
| **D5** | Modo `Plan` (`SoloLectura`) al coordinar Orquestar o Anthill | Franja de aviso no bloqueante sobre el compositor con un botón de un clic para pasar al preajuste `Preguntar` del proveedor (`Manual`, `Ask for approval`, `Build · Ask`), sin cambiar el modo en silencio |

## Cómo se ejecuta una fase

1. Lee [`00-guia-comun.md`](00-guia-comun.md) entera y la ficha de tu fase.
2. Crea el worktree de la fase y comparte `CARGO_TARGET_DIR`:
   ```powershell
   git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\PP-NN -b task/PP-NN-<slug> main
   $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
   ```
3. Primer commit: `docs/tracker.html` con tu tarea `PP-NN` en `en_curso`.
4. Ejecuta los pasos en orden con su verificación. No salgas del alcance ni cambies firmas acordadas.
5. Último commit: `docs/tracker.html` en `hecha` (o `revision` en `PP-11`), con fecha, qué verificaste y qué quedó sin comprobar.
6. `git rebase main`, repite la verificación y cierra con `merge --ff-only`, eliminando worktree y rama.

Si algo de una ficha contradice el código real o una decisión Q, detente, documéntalo y deja la tarea en `bloqueada`.

**Auditoría del plan (2026-12-07, `PP-PLAN`):** dos auditores independientes (consistencia y huecos de especificación) revisaron las 12 fichas contra el código. Sus hallazgos están corregidos en el texto y en la sección **«Precisiones obligatorias»** al final de cada ficha. Esa sección prevalece sobre el resto de la ficha si algo parece chocar.

## Las 12 fases

Los 8 bloques de `paridad-proveedores.md §6` se parten por capa (núcleo frente a interfaz) para que cada tarea tenga verificación limpia y acotada. Una fase solo depende de fases con número menor.

| Tarea | Fase | Bloque | Depende de | Toca |
|---|---|---|---|---|
| `PP-01` | [Preajustes nativos de permisos: núcleo y manifiestos](fase-01-permisos-nucleo.md) | 1 | — | `af-core`, `af-providers`, `af-engine`, `fake-agent` |
| `PP-02` | [Preajustes nativos de permisos: interfaz, atajos y aviso `Plan`](fase-02-permisos-interfaz.md) | 1 | `PP-01` | `ui`, `e2e` |
| `PP-03` | [Sondeo sin tokens de Claude por `initialize`](fase-03-claude-initialize.md) | 2 | — | `af-providers`, `af-engine`, `fake-agent` |
| `PP-04` | [Catálogo dinámico de comandos y precedencia: núcleo](fase-04-comandos-nucleo.md) | 3 | `PP-01`, `PP-03` | `af-core`, `af-providers`, `af-engine`, `fake-agent` |
| `PP-05` | [Catálogo dinámico en «/» y aviso en Codex: interfaz](fase-05-comandos-interfaz.md) | 3 | `PP-04` | `ui`, `e2e` |
| `PP-06` | [Acciones estructuradas y RPCs de Codex: núcleo](fase-06-acciones-nucleo.md) | 4 | `PP-04` | `af-core`, `af-providers`, `af-engine`, `fake-agent` |
| `PP-07` | [Acciones mapeadas en el compositor: interfaz](fase-07-acciones-interfaz.md) | 4 | `PP-02`, `PP-05`, `PP-06` | `ui`, `e2e` |
| `PP-08` | [Salto seguro a la TUI y sincronización al cerrar](fase-08-tui-salto-sincronizacion.md) | 5 | `PP-05` | `af-core`, `af-engine`, `ui`, `e2e` |
| `PP-09` | [Vigilante de cambios de versión por proveedor](fase-09-vigilante-version.md) | 6 | `PP-04` | `af-core`, `af-engine`, `ui` |
| `PP-10` | [Mensaje en vivo durante el turno (*steer*)](fase-10-steer-turno.md) | 7a | `PP-01`, `PP-03` | `af-core`, `af-providers`, `af-engine`, `fake-agent`, `ui`, `e2e` |
| `PP-11` | [Medición de `opencode serve` frente a `opencode acp`](fase-11-medicion-opencode-serve.md) | 7b | `PP-04`, `PP-10` | `scripts`, `docs/research` |
| `PP-12` | [Argumentos y ajustes avanzados por proveedor y proyecto](fase-12-argumentos-extra.md) | 8 | `PP-01` | `af-core`, `af-providers`, `af-engine`, `ui` |
