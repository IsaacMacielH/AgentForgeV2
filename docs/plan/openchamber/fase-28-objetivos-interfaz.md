# Fase 28. Objetivos: interfaz

| | |
|---|---|
| Tarea del tracker | `OC-28` |
| Función | Fila 18 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-28-objetivos-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-28` |
| Depende de | OC-27 (Objetivos: bucle con auditor) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Poner los objetivos en manos del usuario: un botón en el compositor que convierte el siguiente mensaje en objetivo, una franja sobre el compositor con su estado y sus mandos, un diálogo para editarlo y una marca en la barra lateral.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-27` (Objetivos: bucle con auditor, `docs/plan/openchamber/fase-27-objetivos-bucle.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | La fila de controles, `submit` y cómo se llama a `onSend` |
| `ui/src/ConversationPane.tsx` | Qué se pinta sobre el compositor (aprobaciones, cola, plan) y `onSend` |
| `ui/src/generated/Objetivo.ts`, `EstadoObjetivo.ts` | Lo que dejó OC-26 |
| `ui/src/store.ts` | `auxiliar` (fase OC-14) |
| `ui/src/Sidebar.tsx` | La fila de una conversación y su punto de atención |
| `ui/src/usage.ts` | `formatTokens` (fase OC-09), si existe |
| `ui/src/ui/Dialog.tsx`, `Field.tsx` | Diálogo con campos |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/SessionGoalButton.tsx` | El botón de la diana: armado, activo, cumplido, bloqueado |
| `packages/ui/src/components/chat/SessionGoalRow.tsx` | La franja con la nota de progreso, el estado y pausar o reanudar |
| `packages/ui/src/components/chat/SessionGoalDialog.tsx` | Editar el objetivo y el presupuesto, o quitarlo |
| `packages/docs/content/docs/session-goals.mdx`, «Write a self-contained objective» | El texto de ayuda |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/goals.ts`**, lógica pura:

```ts
import type { Objetivo } from "./generated/Objetivo";
/** El rótulo del estado: «En marcha», «Evaluando…», «Pausado», «Bloqueado», «Sin presupuesto», «Cumplido». `auditando` gana a «En marcha». */
export function goalLabel(objetivo: Objetivo): string;
/** `info` en marcha y evaluando; `ok` cumplido; `warn` pausado, bloqueado y sin presupuesto. */
export function goalTone(objetivo: Objetivo): "info" | "ok" | "warn";
/** Se puede reanudar: pausado, bloqueado, o sin presupuesto con tokens por debajo del tope. */
export function canResume(objetivo: Objetivo): boolean;
/** «12 k de 200 k tokens» o «12 k tokens» sin tope. */
export function goalBudgetText(objetivo: Objetivo): string;
/** Un presupuesto escrito por el usuario: vacío es `null` (sin tope); un entero de 1 o más; otra cosa es un error. */
export function parseBudget(text: string): { ok: true; value: number | null } | { ok: false; error: string };
```

Si `ui/src/usage.ts` no existe en `main`, escribe en `goals.ts` un formateador mínimo privado para los tokens; no dependas de OC-09.

**`ui/src/Composer.tsx`:**

1. Props nuevas: `canUseGoals: boolean` (hay modelo auxiliar) y `onSendAsGoal: (text: string, attachments: string[]) => Promise<boolean>`.
2. Estado local `armed: boolean`.
3. En la fila de controles, tras «Añadir archivos», un `IconButton` «Objetivo» (`data-testid="goal-arm"`, icono `IconTarget`, símbolo `target`; `aria-pressed={armed}`). Su `label` según el caso:
   - sin modelo auxiliar: deshabilitado, «Los objetivos necesitan un modelo auxiliar (Ajustes → Proveedores)»;
   - conversación de worker: no se pinta;
   - con un objetivo ya activo: «Ya hay un objetivo en marcha», y pulsarlo abre el diálogo (prop `onOpenGoal`);
   - armado: «El próximo mensaje será el objetivo»; sin armar: «Convertir el próximo mensaje en un objetivo».
4. Con `armed`, bajo el campo, una línea en `text-sm text-muted-foreground`: «Este mensaje será el objetivo: descríbelo de forma que se entienda sin la conversación.»
5. `submit` con `armed` y sin turno en curso llama a `onSendAsGoal` en lugar de `onSend` y desarma. Con un turno en curso, armar no cambia nada: el mensaje se encola como siempre y el botón se desarma con un `toast` «Un objetivo no se puede encolar: fíjalo cuando termine el turno.»

**`ui/src/ConversationPane.tsx`:** `onSendAsGoal` hace `set_goal` con ese texto y, si responde bien, `send_message`; si `set_goal` falla, muestra el error y resuelve `false`.

**Componente nuevo `ui/src/GoalStrip.tsx`:**

```ts
export function GoalStrip(props: {
  objetivo: Objetivo;
  disabled: boolean;
  onPause: () => void;
  onResume: () => void;
  onEdit: () => void;
}): JSX.Element;
```

- Sobre el compositor, **encima** de la cola y del plan. Mismo ancho; tarjeta como las demás franjas; `data-testid="goal-strip"`, `data-state={objetivo.estado}`.
- Una fila: icono de diana (con la animación de «trabajando» si `auditando`), `goalLabel` (`data-testid="goal-state"`), la `nota` truncada en tenue, `goalBudgetText`, y a la derecha: `Button variant="ghost"` «Pausar» (`goal-pause`, solo `Activo`) o «Reanudar» (`goal-resume`, solo si `canResume`), y un `IconButton` «Editar el objetivo» (`goal-edit`).
- El color del rótulo: `text-primary` con `info`, `text-success` con `ok` (si el tema no tiene esa clase, `text-foreground`), `text-warning` con `warn`.

**Componente nuevo `ui/src/GoalDialog.tsx`:**

```ts
export function GoalDialog(props: {
  objetivo: Objetivo;
  onSave: (texto: string, presupuesto: number | null) => Promise<string | null>;   // devuelve el error, o null
  onRemove: () => void;
  onClose: () => void;
}): JSX.Element;
```

- `Field` «Objetivo» (un `textarea` de 6 líneas, `goal-text`) y `Field` «Presupuesto de tokens» (`goal-budget`, con la ayuda «Vacío: sin tope. Cuando se gasta, el objetivo se detiene.»).
- Bajo los campos, en tenue: continuaciones enviadas, tokens usados y la nota.
- «Guardar» (`goal-save`): valida con `parseBudget`; llama a `onSave`, que es `set_goal` (sustituye al objetivo: es lo que hace la orden). Un objetivo `Cumplido` muestra los campos en solo lectura y no tiene «Guardar».
- «Quitar el objetivo» (`goal-remove`, `variant="destructive"`): `clear_goal`.

**`ui/src/Sidebar.tsx`:** junto al título de una conversación con objetivo, un icono de diana de 14 px con `aria-label` igual a «Objetivo: » más `goalLabel`, en el color de `goalTone`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-28 -b task/OC-28-objetivos-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-28
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-28` en `en_curso`, con `"rama": "task/OC-28-objetivos-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-28: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** crea `ui/src/goals.ts` y `ui/src/goals.test.ts`.
- **Pasos:** las cinco funciones y sus tests: cada estado en `goalLabel` y `goalTone`, con y sin `auditando`; `canResume` en cada estado y con el presupuesto agotado; `goalBudgetText` con y sin tope; `parseBudget` con vacío, `1000`, `0`, `1.5` y `abc`.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- goals`

### Tarea 2. Armar en el compositor

- **Archivos:** `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`, `ui/src/App.tsx`, y los de iconos si añades `IconTarget`.
- **Pasos:** los cinco puntos de `Composer` y `onSendAsGoal`.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. La franja y el diálogo

- **Archivos:** crea `ui/src/GoalStrip.tsx` y `ui/src/GoalDialog.tsx`; modifica `ui/src/ConversationPane.tsx`.
- **Pasos:** los dos componentes y su montaje; «Pausar» llama a `pause_goal`, «Reanudar» a `resume_goal`.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. La marca en la barra lateral

- **Archivos:** `ui/src/Sidebar.tsx`.
- **Pasos:** el icono junto al título.
- **Aceptación:** `typecheck` pasa; `barra-lateral.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 5. Prueba de la ventana

- **Archivos:** crea `e2e/tests/objetivos.spec.js`.
- **Pasos:** elige Claude como modelo auxiliar en Ajustes (como en `auxiliar.spec.js`).
  1. «sin modelo auxiliar el botón está apagado»: en un entorno nuevo, `goal-arm` está deshabilitado.
  2. «un mensaje armado se convierte en objetivo y se cumple»: pulsa `goal-arm`, escribe un mensaje de dos líneas con `FAKE-CUMPLIDO-TRAS: 1` en la segunda, envía; aparece `goal-strip`; `goal-state` acaba diciendo «Cumplido»; el transcript tiene dos respuestas del agente.
  3. «pausar y reanudar»: con `FAKE-CUMPLIDO-TRAS: 5` y la palabra `slow` en el mensaje, pulsa `goal-pause` durante el primer turno; `goal-state` dice «Pausado»; `goal-resume` lo devuelve a «En marcha» o «Evaluando…».
  4. «quitar»: `goal-edit`, `goal-remove`; `goal-strip` desaparece.
- **Aceptación:** las cuatro pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\objetivos.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-28` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Un comando `/` para crear objetivos.
- «Ejecutar como objetivo» desde un plan, una respuesta o una tarea programada.
- Ajustes globales de presupuesto por defecto.
- Cambiar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El objetivo se fija pero el mensaje no sale | `onSendAsGoal` no llamó a `send_message` tras `set_goal` |
| Editar el texto reinicia los contadores | Es lo que hace `set_goal`: sustituye al objetivo. Es el comportamiento decidido |
| El botón queda armado tras enviar | `submit` debe desarmar siempre |
| La franja no cambia al auditar | Llega por `conversation_changed`; comprueba que el componente lee `conversation.conversacion.objetivo` y no una copia |
| No hay red para `IconTarget` | Usa un icono existente y dilo en la nota del tracker |

## Definición de hecho

- El botón del compositor arma un objetivo solo si hay modelo auxiliar.
- La franja muestra estado, nota y tokens, y deja pausar, reanudar y editar.
- El diálogo cambia texto y presupuesto o quita el objetivo.
- La barra lateral marca las conversaciones con objetivo.
- `goals.test.ts` y `objetivos.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-28` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-28: el compositor arma un objetivo y una franja muestra su progreso, con pausar, reanudar, editar y quitar`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-28 de AgentForge V2: «Objetivos: interfaz».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-28-objetivos-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-27. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-28-objetivos-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-28: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-28 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
