# Fase 22. Uso y cuotas con ritmo

| | |
|---|---|
| Tarea del tracker | `OC-22` |
| Función | Fila 15 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-22-uso-cuotas` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-22` |
| Depende de | Ninguna |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Una sección de Ajustes con el uso de cada CLI: por cada ventana (5 horas, semanal…), una barra, cuándo se reinicia y si, al ritmo que llevas, se agotará antes. Solo con lo que cada CLI ya informa; no se llama a ningún servicio.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/model.rs` | `struct LimiteUso` |
| `crates/af-providers/src/limits.rs` | `claude`, `claude_label`, `codex`, `window_label` y sus tests |
| `crates/af-engine/src/providers.rs` | `vigentes`, `note_limits` |
| `ui/src/picker.ts` | `limitsLine`: cómo se muestran hoy los límites |
| `ui/src/Settings.tsx` | La sección `proveedores` y cómo recibe `providers` |
| `ui/src/generated/ProviderInfo.ts` | `limites`, `limites_ms`, `informa_limites` |
| `ui/src/when.ts` | Formato de duraciones |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/usage/UsageProviderCards.tsx` | Una tarjeta por proveedor con barra por ventana |
| `packages/docs/content/docs/usage.mdx` | «A pace indicator, so you can tell if you're on track to run out» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3, R10, R11, R12.

**Núcleo.** `LimiteUso` gana:

```rust
/// Cuánto dura la ventana, en milisegundos, si se sabe.
#[serde(default)]
#[ts(type = "number | null")]
pub ventana_ms: Option<u64>,
```

- `limits::claude`: según la clave de la ventana que ya distingue `claude_label`: la de cinco horas, `5 * 3_600_000`; la de siete días (cualquiera de sus variantes), `7 * 86_400_000`; cualquier otra, `None`.
- `limits::codex`: los minutos de la ventana que ya lee `window_label`, por `60_000`.
- `PROTOCOL_VERSION` sube en 1.

**Archivo nuevo `ui/src/pace.ts`**, lógica pura:

```ts
import type { LimiteUso } from "./generated/LimiteUso";

export type Pace = {
  /** Porcentaje que «tocaría» llevar gastado a estas alturas de la ventana. */
  expected: number;
  /** `ok`: va holgado. `tight`: llegará justo. `over`: se agota antes del reinicio. */
  state: "ok" | "tight" | "over";
};
/** `null` si falta algún dato, si la ventana ya se reinició o si ha pasado menos del 5 % de ella. */
export function paceOf(limite: LimiteUso, now: number): Pace | null;
/** «en 2 h 10 min», «en 3 d 4 h», «en menos de un minuto». `null` sin fecha de reinicio. */
export function resetsIn(limite: LimiteUso, now: number): string | null;
/** Una frase para el estado: «Vas holgado», «Vas justo», «A este ritmo se agota antes de reiniciarse». */
export function paceText(pace: Pace): string;
```

Cálculo de `paceOf`: `transcurrido = ventana_ms - (reinicia_ms - now)`; `fracción = transcurrido / ventana_ms`; `expected = fracción * 100`; `proyectado = usado_pct / fracción`. `over` si `proyectado > 100`; `tight` si `proyectado > 85`; si no, `ok`.

**Componente nuevo `ui/src/UsageSettings.tsx`:**

```ts
export function UsageSettings(props: { providers: ProviderInfo[]; onRefresh: () => void }): JSX.Element;
```

- Un `Group` por CLI (`data-testid="usage-provider"`), con su nombre.
- Si `!informa_limites`: «{nombre} no informa de sus límites.»
- Si informa pero `limites` está vacío: «Todavía no hay datos: aparecen tras el primer turno con {nombre}.»
- Por cada límite (`data-testid="usage-window"`): su `etiqueta`; una barra de 6 px (`bg-secondary` de fondo; relleno `bg-primary`, o `bg-warning` si `alcanzado` o si el ritmo es `over`); a la derecha «{usado_pct} %»; debajo, en `text-sm text-muted-foreground`, «Se reinicia {resetsIn}» y `paceText` si hay ritmo. Con `alcanzado`: «Límite alcanzado» en `text-warning`.
- Sobre la barra, una marca fina vertical en la posición `expected` cuando hay ritmo (`aria-hidden`).
- Al pie del grupo, si `limites_ms` existe: «Leído {hace cuánto}».
- Arriba de todo, un `Button variant="secondary"` «Actualizar» (`data-testid="usage-refresh"`) que llama a `onRefresh` (la orden `refresh_providers`).
- Un `setInterval` de 60 s refresca `now` mientras la sección está abierta.

**`ui/src/Settings.tsx`:** sección `{ id: "uso", label: "Uso", description: "Cuánto llevas gastado de cada CLI y cuándo se reinicia." }`, después de «Proveedores». **`ui/src/App.tsx`:** comando del buscador `{ id: "usage", label: "Ver el uso de las CLIs", run: () => setSettings("uso") }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-22 -b task/OC-22-uso-cuotas main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-22
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-22` en `en_curso`, con `"rama": "task/OC-22-uso-cuotas"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-22: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. La duración de la ventana

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-providers/src/limits.rs`, y las construcciones de `LimiteUso` que señale el compilador.
- **Pasos:** el campo, su cálculo en `claude` y `codex`, y una aserción más en cada test que ya existe en `limits.rs` (`claude_reads_its_windows_as_measured`, `codex_reads_its_real_answer`) sobre `ventana_ms`.
- **Aceptación:** `cargo build --workspace` compila; los tests de `af-providers` pasan.
- **Verificación:** `cargo build --workspace`, `cargo test -p af-core` y `cargo test -p af-providers limits`

### Tarea 2. El ritmo

- **Archivos:** crea `ui/src/pace.ts` y `ui/src/pace.test.ts`.
- **Pasos:** las tres funciones y tests: ventana de 5 h a mitad con 30 % (`ok`), con 45 % (`tight`), con 60 % (`over`); con el 2 % de la ventana transcurrido (`null`); sin `ventana_ms` (`null`); ya reiniciada (`null`); `resetsIn` en minutos, en horas y en días.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- pace`

### Tarea 3. La sección de Ajustes

- **Archivos:** crea `ui/src/UsageSettings.tsx`; modifica `ui/src/Settings.tsx` y `ui/src/App.tsx`.
- **Pasos:** el componente, la sección y el comando.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/uso.spec.js`.
- **Pasos:** test «la sección Uso lista las cuatro CLIs»: `openSettings(page, "uso")`; hay cuatro `usage-provider`; el de Agy dice que no informa de sus límites; `usage-refresh` se puede pulsar sin error.
- **Aceptación:** pasa.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\uso.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-22` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Consultar cuotas a servicios externos o con credenciales propias.
- Un resumen de uso en la cabecera de la ventana.
- Coste en dinero por CLI (el consumo por conversación es OC-08 y OC-09).
- Avisar cuando el ritmo es `over`.
- Agy (Q11).
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El ritmo sale absurdo justo tras un reinicio | Falta el umbral del 5 % |
| `expected` negativo o mayor que 100 | `reinicia_ms` ya pasó o la ventana es más corta que lo que falta: devuelve `null` |
| Los tests de `limits.rs` no compilan | Construyen `LimiteUso` a mano: añade `ventana_ms` |

## Definición de hecho

- Ajustes → Uso muestra cada CLI con sus ventanas, su reinicio y su ritmo cuando hay datos.
- Sin datos o sin soporte, lo dice.
- Los tests de `af-providers`, `pace.test.ts` y `uso.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-22` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-22: Ajustes muestra el uso de cada CLI por ventana, cuándo se reinicia y si al ritmo actual se agota`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-22 de AgentForge V2: «Uso y cuotas con ritmo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-22-uso-cuotas.md

Reglas:
- Sigue las tareas de fase-22-uso-cuotas.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-22: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-22 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
