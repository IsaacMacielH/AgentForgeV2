# Fase 30. Multi-run: lanzador

| | |
|---|---|
| Tarea del tracker | `OC-30` |
| Función | Fila 19 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-30-multirun-lanzador` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-30` |
| Depende de | OC-29 (Multi-run: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El diálogo para lanzar un multi-run: se eligen de dos a cinco agentes con su modelo, se escribe el encargo, se decide si aislar, y se lanza. Se abre desde el selector de agente y modelo y desde el buscador.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-29` (Multi-run: núcleo, `docs/plan/openchamber/fase-29-multirun-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/AgentPicker.tsx` | La lista de agentes y modelos, y cómo se pinta el panel del selector |
| `ui/src/picker.ts` | Cómo se ordenan y filtran proveedores y modelos; el estado de cada proveedor |
| `ui/src/Team.tsx` | Ejemplo de lista con casilla por fila y modelos desplegables |
| `ui/src/store.ts` | Cómo añadir un campo que llega por instantánea y por evento |
| `ui/src/App.tsx` | `select`, `paletteCommands`, y cómo se abre un diálogo (por ejemplo `confirmFull`) |
| `ui/src/generated/GrupoParalelo.ts`, `CarrilPedido.ts` | Lo que dejó OC-29 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/multirun/ModelMultiSelect.tsx` | Elegir varios modelos |
| `packages/ui/src/lib/multirun/launcher.ts` | El formulario: proyecto, encargo, modelos, aislar |
| `packages/docs/content/docs/multi-run.mdx`, «Start a multi-run» | Los pasos |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R2 (pasos 5 y 6), R10, R11, R12.

**`ui/src/store.ts`:** `multiRuns: GrupoParalelo[]`, de `snapshot.grupos` y del evento `multi_runs_changed`.

**Archivo nuevo `ui/src/multirun.ts`**, lógica pura (OC-31 le añade más):

```ts
import type { CarrilPedido } from "./generated/CarrilPedido";
import type { ProviderInfo } from "./generated/ProviderInfo";

export const MIN_LANES = 2;
export const MAX_LANES = 5;
/** Una fila del lanzador. */
export type LaneDraft = { key: string; agente: string; modelo: string | null };
/** Las dos filas con las que se abre: la CLI actual y la siguiente disponible; si solo hay una, dos veces esa. */
export function initialLanes(providers: readonly ProviderInfo[], current: string): LaneDraft[];
/** Por qué no se puede lanzar, o `null`. Texto vacío, menos de 2 o más de 5 filas, una CLI sin instalar o sin sesión, o dos filas idénticas. */
export function launchProblem(text: string, lanes: readonly LaneDraft[], providers: readonly ProviderInfo[]): string | null;
/** Las filas como las espera el núcleo. */
export function toRequest(lanes: readonly LaneDraft[]): CarrilPedido[];
```

**Componente nuevo `ui/src/MultiRunDialog.tsx`:**

```ts
export function MultiRunDialog(props: {
  conversation: ConversationInfo;
  providers: ProviderInfo[];
  /** Lo que haya escrito en el compositor, para empezar. */
  initialText: string;
  onLaunched: (grupo: GrupoParalelo) => void;
  onClose: () => void;
}): JSX.Element;
```

- `Dialog` con título «Ejecutar en varios agentes» y `data-testid="multirun-dialog"`.
- `Field` «Encargo»: `textarea` de 5 líneas (`multirun-text`), con `data-autofocus`.
- Lista de carriles (`multirun-lane` cada una): un `Select` de CLI, un `Select` de modelo («El predeterminado» y los `modelos` de esa CLI) y un `IconButton` «Quitar» (oculto con 2 filas). Debajo, `Button variant="ghost"` «Añadir agente» (`multirun-add`), deshabilitado con 5.
- `Switch` «Aislar cada agente en su worktree» (`multirun-isolate`). Si alguna carpeta de la conversación no tiene Git, va deshabilitado con el texto «Necesita Git en todas las carpetas.» Encendido por defecto cuando se puede.
- Texto fijo según el interruptor: aislado, «Cada agente trabaja en una copia propia del repositorio, sin los cambios que tengas sin confirmar.»; sin aislar, «Los agentes comparten carpeta: trabajarán uno tras otro.»
- Aviso de consumo, siempre: «Se gasta lo de cada agente por separado.»
- «Lanzar» (`multirun-launch`): deshabilitado mientras `launchProblem` no sea `null`, y ese texto se ve junto al botón. Llama a `start_multi_run`; con error, lo muestra y no cierra; si va bien, `onLaunched(grupo)`.

**Dónde se abre:**

1. `ui/src/AgentPicker.tsx`: primera entrada del panel, «Ejecutar en varios agentes…» (`data-testid="open-multirun"`), que llama a una prop nueva `onMultiRun`. No se muestra en un hilo de worker.
2. `ui/src/App.tsx`: estado `multiRun: boolean`; comando del buscador `{ id: "multirun", label: "Ejecutar en varios agentes" }` con conversación abierta. `onLaunched` cierra el diálogo y selecciona la conversación del primer carril.
3. `ui/src/Composer.tsx`: pasa `onMultiRun` a `AgentPicker` y expone su texto actual: `onMultiRun(text)` recibe lo escrito, y si el lanzamiento va bien el compositor se vacía.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-30 -b task/OC-30-multirun-lanzador main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-30
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-30` en `en_curso`, con `"rama": "task/OC-30-multirun-lanzador"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-30: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Estado y lógica pura

- **Archivos:** `ui/src/store.ts`, `ui/src/store.test.ts`, crea `ui/src/multirun.ts` y `ui/src/multirun.test.ts`.
- **Pasos:** el estado con su test; las tres funciones con tests: `initialLanes` con cuatro CLIs, con una sola y con la actual sin instalar; `launchProblem` para cada causa y para un caso válido; `toRequest`.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- multirun store`

### Tarea 2. El diálogo

- **Archivos:** crea `ui/src/MultiRunDialog.tsx`.
- **Pasos:** el componente del diseño.
- **Aceptación:** `typecheck` pasa; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Abrirlo

- **Archivos:** `ui/src/AgentPicker.tsx`, `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`, `ui/src/App.tsx`.
- **Pasos:** los tres puntos de «Dónde se abre».
- **Aceptación:** `typecheck` y Vitest pasan; `proveedores.spec.js` sigue pasando (usa el selector).
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/multirun.spec.js`.
- **Pasos:**
  1. «el lanzador crea una conversación por agente»: abre una conversación, escribe `compara esto` en el compositor, abre el selector y pulsa `open-multirun`; `multirun-text` trae `compara esto`; hay dos `multirun-lane`; el interruptor de aislar está deshabilitado (la carpeta de prueba no tiene Git); pulsa `multirun-launch`; el diálogo se cierra y en la barra lateral hay dos conversaciones nuevas con ese título.
  2. «no se lanza con dos filas iguales»: con las dos filas en la misma CLI y el mismo modelo, `multirun-launch` está deshabilitado y se lee el motivo.
- **Aceptación:** pasan, y `proveedores.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\multirun.spec.js tests\proveedores.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-30` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Agrupar los carriles en la barra lateral y la vista de comparación (OC-31).
- Elegir el esfuerzo por carril: se envía `null`.
- Elegir la rama de partida.
- Lanzar sin una conversación abierta.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El `Select` de modelo queda con el modelo de la CLI anterior | Al cambiar de CLI, el modelo vuelve a `null` |
| Tras lanzar, el compositor conserva el texto | Falta vaciarlo cuando `onLaunched` |
| `Property 'grupos' does not exist` | Falta regenerar los tipos, o OC-29 no está fusionada |
| El diálogo tapa el navegador y este queda en blanco | Es lo esperado bajo un diálogo |

## Definición de hecho

- El diálogo se abre desde el selector y desde el buscador, con el texto del compositor.
- Valida carriles y encargo, y explica por qué no deja lanzar.
- Lanzar crea el grupo y lleva al primer carril.
- `multirun.test.ts` y `multirun.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-30` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-30: un diálogo lanza el mismo encargo a varios agentes desde el selector de modelo y el buscador`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-30 de AgentForge V2: «Multi-run: lanzador».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-30-multirun-lanzador.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-29. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-30-multirun-lanzador.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-30: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-30 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
