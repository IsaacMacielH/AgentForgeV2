# Fase 65. Revisión automática: interfaz

| | |
|---|---|
| Tarea del tracker | `OC-65` |
| Función | Fila 36 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-65-revision-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-65` |
| Depende de | OC-64 (Revisión automática: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El botón «Pedir revisión» en el resultado de un turno, el diálogo para elegir quién revisa y la franja que enseña el estado de la revisión con sus acciones: verla, devolvérsela al agente o descartarla.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-64` (Revisión automática: núcleo, `docs/plan/openchamber/fase-64-revision-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Transcript.tsx` | `TurnResult`: la tarjeta de archivos cambiados de un turno y su botón de ver cambios (`onReview`) |
| `ui/src/ConversationPane.tsx` | Las franjas sobre el compositor |
| `ui/src/picker.ts` | Proveedores disponibles y sus modelos |
| `ui/src/generated/Revision.ts`, `EstadoRevision.ts` | Lo de OC-64 |
| `ui/src/App.tsx` | `select` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/session/ReviewFlowDialog.tsx` | Elegir el modelo que revisa |
| `packages/ui/src/components/review/ReviewCards.tsx` | La tarjeta con el veredicto y sus acciones |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/review.ts`**, lógica pura:

```ts
import type { ProviderInfo } from "./generated/ProviderInfo";
import type { Revision } from "./generated/Revision";
/** Quién sale elegido para revisar: la primera CLI disponible que **no** sea la de la conversación; si no hay otra, la misma. */
export function defaultReviewer(providers: readonly ProviderInfo[], current: string): string | null;
/** El rótulo de la franja: «Revisión en curso…», «Revisión lista», «Revisión enviada al agente», «La revisión falló». */
export function reviewLabel(revision: Revision): string;
/** Las dos primeras líneas no vacías del veredicto, hasta 200 caracteres. */
export function reviewPreview(text: string | null): string;
```

**Componente nuevo `ui/src/ReviewDialog.tsx`:** `props: { conversation: ConversationInfo; providers: ProviderInfo[]; onStarted: (reviewer: string) => void; onClose: () => void }`. Un `Select` de CLI (con `defaultReviewer` elegido) y otro de modelo; el texto «Otro agente lee los cambios del último turno, en solo lectura, y da su opinión. Gasta de su cuota.»; y «Pedir revisión» (`data-testid="review-start"`), que llama a `start_review`. Con error lo muestra; si va bien, `onStarted`.

**Componente nuevo `ui/src/ReviewStrip.tsx`:** `props: { revision: Revision; disabled: boolean; onOpen: () => void; onSendBack: () => void; onDismiss: () => void }`. Una franja sobre el compositor (`data-testid="review-strip"`, `data-state={estado}`): `reviewLabel`, y con `Lista`, `reviewPreview` en tenue. Botones: `Button variant="ghost"` «Ver» (`review-open`, abre la conversación del revisor), `Button variant="primary"` «Enviar al agente» (`review-send`, solo con `Lista` y no `enviada`) y un `IconButton` «Descartar la revisión» (`review-dismiss`).

**`ui/src/Transcript.tsx`:** en la tarjeta de resultado del **último** turno, y solo si tiene archivos verificados, un `Button variant="ghost"` «Pedir revisión» (`data-testid="review-ask"`), que llama a una prop nueva `onAskReview`. No se muestra en un hilo de worker, en una conversación revisora (`revisa_a`), ni si ya hay una revisión `en_curso`.

**`ui/src/ConversationPane.tsx`:** estado para el diálogo; pinta `<ReviewStrip>` si `conversacion.revision` existe. «Enviar al agente» llama a `send_review_back`; «Descartar», a `dismiss_review`.

**`ui/src/Sidebar.tsx`:** una conversación con `revisa_a` se pinta **bajo** la conversación que revisa, como un worker bajo su orquestador, con el prefijo «Revisión ·» y sin su propio «Pedir revisión».

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-65 -b task/OC-65-revision-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-65
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-65` en `en_curso`, con `"rama": "task/OC-65-revision-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-65: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** crea `ui/src/review.ts` y `ui/src/review.test.ts`.
- **Pasos:** las tres funciones y sus tests: `defaultReviewer` con cuatro CLIs, con solo la actual, y con ninguna disponible; `reviewLabel` en cada estado y con `enviada`; `reviewPreview` con texto nulo, de una línea y largo.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- review`

### Tarea 2. Diálogo y franja

- **Archivos:** crea `ui/src/ReviewDialog.tsx` y `ui/src/ReviewStrip.tsx`.
- **Pasos:** los dos componentes.
- **Aceptación:** `typecheck` pasa; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Conectar

- **Archivos:** `ui/src/Transcript.tsx`, `ui/src/ConversationPane.tsx`, `ui/src/Sidebar.tsx`, `ui/src/sidebarView.ts`, `ui/src/App.tsx`.
- **Pasos:** el botón del resultado, el montaje de la franja y la fila del revisor bajo la revisada.
- **Aceptación:** `typecheck` y Vitest pasan; `barra-lateral.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/revision.spec.js`.
- **Pasos:** carpeta con Git y un commit (como `raices.spec.js`); en Acceso total, envía `edit a.txt`.
  1. «se pide una revisión y su veredicto vuelve al agente»: en el resultado del turno, `review-ask`; en el diálogo, `review-start`; aparece `review-strip` en curso y acaba en «Revisión lista»; `review-send`; el transcript de la conversación muestra un mensaje que contiene «ha revisado tus últimos cambios» y la franja dice «Revisión enviada al agente».
  2. «descartar la quita»: `review-dismiss` hace desaparecer la franja.
- **Aceptación:** las dos pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\revision.spec.js tests\barra-lateral.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-65` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Revisar automáticamente cada turno.
- Mostrar el veredicto entero dentro de la franja (se abre la conversación del revisor).
- Elegir qué archivos se revisan.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| «Pedir revisión» sale en todos los turnos | Solo en el resultado del último |
| La conversación del revisor aparece suelta en la barra lateral | Falta agruparla bajo la revisada por `revisa_a` |
| La franja no cambia a «lista» | Llega por `conversation_changed` de la **revisada**, no de la del revisor |

## Definición de hecho

- Desde el resultado del último turno se pide una revisión eligiendo agente y modelo.
- La franja muestra su estado y deja verla, enviarla al agente o descartarla.
- El revisor cuelga de la conversación revisada en la barra lateral.
- `review.test.ts` y `revision.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-65` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-65: desde el resultado de un turno se pide una revisión a otro agente y se devuelve su veredicto con un clic`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-65 de AgentForge V2: «Revisión automática: interfaz».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-65-revision-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-64. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-65-revision-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-65: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-65 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
