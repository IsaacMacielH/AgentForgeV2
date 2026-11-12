# Fase 17. Plan del agente: lista sobre el compositor

| | |
|---|---|
| Tarea del tracker | `OC-17` |
| Función | Fila 12 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-17-plan-agente-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-17` |
| Depende de | OC-16 (Plan del agente: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Mostrar el plan del turno en curso (o del último turno) como una franja sobre el compositor: plegada dice «Plan · 1 de 3» y el paso en curso; desplegada, la lista entera con su estado.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-16` (Plan del agente: núcleo, `docs/plan/openchamber/fase-16-plan-agente-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/ConversationPane.tsx` | Qué se pinta entre el transcript y el compositor (la tarjeta de aprobación y, si OC-03 está hecha, la cola) |
| `ui/src/ApprovalCard.tsx` | Estilo de una tarjeta en esa zona |
| `ui/src/generated/Parte.ts`, `PasoPlan.ts`, `EstadoPaso.ts` | Lo que dejó OC-16 |
| `ui/src/prefs.ts` | Una preferencia de vista guardada en `localStorage` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/stores/useSessionTodosStore.ts` | La lista de tareas de la sesión, aparte del chat |
| `packages/ui/src/components/chat/todoStatus.ts` | Icono y texto por estado |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/plan.ts`**, lógica pura:

```ts
import type { Mensaje } from "./generated/Mensaje";
import type { PasoPlan } from "./generated/PasoPlan";

/** El plan vigente: el del último mensaje de agente de la conversación. `null` si ese mensaje no tiene plan o el plan está vacío. */
export function currentPlan(messages: readonly Mensaje[]): PasoPlan[] | null;
/** Cuántos están hechos, cuántos hay y cuál está en curso (el primero `en_curso`; si no hay, el primer `pendiente`). */
export function planProgress(pasos: readonly PasoPlan[]): { done: number; total: number; active: PasoPlan | null };
/** Todos hechos. */
export function planFinished(pasos: readonly PasoPlan[]): boolean;
```

**Componente nuevo `ui/src/PlanStrip.tsx`:**

```ts
export function PlanStrip(props: { pasos: PasoPlan[]; running: boolean }): JSX.Element;
```

- Mismo ancho y márgenes que el compositor; tarjeta `rounded-lg border border-border bg-card`; `data-testid="plan-strip"`.
- Cabecera: un botón que ocupa toda la fila (`aria-expanded`, `data-testid="plan-toggle"`) con «Plan · {done} de {total}» y, a continuación y truncado, el texto del paso activo en `text-muted-foreground`. Con todo hecho: «Plan · completado».
- Desplegada: lista `role="list"`; cada paso (`data-testid="plan-step"`, `data-state` con su estado) lleva su icono y su texto. Hecho: `IconCheck` y texto tachado en `text-muted-foreground`. En curso: un punto con la animación de «trabajando» que ya usa el transcript **solo si `running`**, y texto en `text-foreground`. Pendiente: un círculo vacío y texto en `text-secondary-foreground`. Como mucho 8 pasos visibles; el resto con `ScrollArea`.
- Abierta o cerrada se recuerda en `localStorage` con la clave `af.plan.abierto` (por defecto cerrada).

**`ui/src/ConversationPane.tsx`:** si `currentPlan(mensajes)` no es `null`, pinta `<PlanStrip>` justo encima del compositor (debajo de la cola, si existe). `running` es `isBusy(conversation.turn)`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-17 -b task/OC-17-plan-agente-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-17
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-17` en `en_curso`, con `"rama": "task/OC-17-plan-agente-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-17: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** crea `ui/src/plan.ts` y `ui/src/plan.test.ts`.
- **Pasos:** las tres funciones y tests: sin mensajes; el último mensaje de agente sin plan aunque uno anterior lo tenga (da `null`); progreso con mezcla de estados; sin ninguno en curso el activo es el primer pendiente; todos hechos.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- plan`

### Tarea 2. La franja

- **Archivos:** crea `ui/src/PlanStrip.tsx`; modifica `ui/src/ConversationPane.tsx`.
- **Pasos:** el componente y su montaje.
- **Aceptación:** `typecheck` y Vitest pasan; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/plan.spec.js`.
- **Pasos:** test «el plan del agente se ve sobre el compositor»: abre una conversación, pon el modo Acceso total con `chooseMode` (y confirma el diálogo, como hacen `permisos.spec.js` o `aceptacion.spec.js`), envía `plan`; al terminar, `plan-strip` es visible y `plan-toggle` contiene `1 de 2`; al pulsarlo hay dos `plan-step`, el primero con `data-state="hecho"`. Tras enviar después `hola` (un turno sin plan), `plan-strip` desaparece.
- **Aceptación:** pasa.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\plan.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-17` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Editar el plan o marcar pasos a mano.
- Ocultar las llamadas a `TodoWrite` en el transcript.
- Mostrar el plan de un worker en el hilo de su orquestador.
- Un panel de «estado de trabajo» como el de OpenChamber.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El plan de un turno antiguo sigue a la vista | `currentPlan` debe mirar solo el **último** mensaje de agente |
| El punto «trabajando» se mueve con el turno parado | Falta la condición `running` |
| La franja empuja el compositor fuera de la ventana | El tope de 8 pasos con `ScrollArea` |

## Definición de hecho

- Con plan en el último turno, la franja aparece; sin él, no.
- Plegada resume; desplegada lista los pasos con su estado.
- `plan.test.ts` y `plan.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-17` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-17: el plan del agente se ve como una lista plegable sobre el compositor`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-17 de AgentForge V2: «Plan del agente: lista sobre el compositor».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-17-plan-agente-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-16. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-17-plan-agente-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-17: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-17 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
