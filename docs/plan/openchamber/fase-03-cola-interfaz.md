# Fase 03. Cola de mensajes: interfaz

| | |
|---|---|
| Tarea del tracker | `OC-03` |
| Función | Fila 2 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-03-cola-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-03` |
| Depende de | OC-02 (Cola de mensajes: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Con un turno en curso, el compositor deja escribir y enviar: el mensaje va a la cola del núcleo (fase OC-02) y aparece en una franja sobre el compositor, donde se puede editar, quitar o, si el turno no terminó bien, enviar a mano.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-02` (Cola de mensajes: núcleo, `docs/plan/openchamber/fase-02-cola-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | `submit`, `canAttach`, el `placeholder` y el bloque `running ? <IconButton stop> : <button send>` |
| `ui/src/ConversationPane.tsx` | Dónde se monta `<Composer>` y su `onSend` |
| `ui/src/store.ts` | `isBusy` |
| `ui/src/generated/ConversationInfo.ts`, `MensajeEnCola.ts` | El campo `en_cola` que dejó OC-02 |
| `ui/src/ApprovalCard.tsx` | Ejemplo de una tarjeta que se pinta sobre el compositor con los componentes base |
| `e2e/harness.js` | `startSlowTurn` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/QueuedMessagesStrip.tsx` | La franja de mensajes en cola sobre el compositor |
| `packages/ui/src/stores/messageQueueStore.ts` | La interfaz solo proyecta lo que el servidor tiene |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/composerBus.ts`**: un canal para que otras partes de la interfaz pongan texto en el compositor de una conversación. Lo reutilizan fases posteriores (comentarios, anotaciones del navegador).

```ts
export type ComposerInsert = { conversation: string; text: string; attachments?: string[] };
/** Pide al compositor de esa conversación que añada este texto (y adjuntos). */
export function insertIntoComposer(insert: ComposerInsert): void;
/** El compositor de `conversation` se suscribe. Devuelve la función que cancela la suscripción. */
export function onComposerInsert(conversation: string, handler: (insert: ComposerInsert) => void): () => void;
/** Une lo que había con lo insertado: si había texto, lo separa con una línea en blanco. */
export function mergeText(current: string, inserted: string): string;
```

Implementación: un `Map<string, Set<handler>>` a nivel de módulo. Si no hay ningún compositor suscrito para esa conversación, `insertIntoComposer` guarda el texto en su borrador solo si existe `ui/src/drafts.ts` (fase OC-01); si no existe, lo descarta. **No importes `drafts.ts` de forma estática:** comprueba con `import("./drafts")` dentro de un `try`, para que esta fase no dependa de OC-01.

**Archivo nuevo `ui/src/queue.ts`**, lógica pura:

```ts
import type { TurnState } from "./generated/TurnState";
/** La cola está parada y el usuario puede pedir que se entregue. */
export function queueHeld(turn: TurnState, queued: number): boolean;   // queued > 0 && turn.state no es "running", "queued" ni "waiting_decision"
/** Una línea para la franja: el texto en una sola línea, cortado a 120 caracteres con «…». */
export function queuedPreview(text: string): string;
```

**Componente nuevo `ui/src/QueuedStrip.tsx`:**

```ts
export function QueuedStrip(props: {
  items: MensajeEnCola[];
  held: boolean;
  disabled: boolean;
  onEdit: (item: MensajeEnCola) => void;
  onRemove: (item: MensajeEnCola) => void;
  onDeliver: () => void;
}): JSX.Element | null;   // null si items está vacío
```

- Contenedor con `data-testid="queued-strip"`, mismo ancho máximo y márgenes laterales que el compositor (`mx-auto w-full max-w-[816px] px-6`), tarjeta `rounded-lg border border-border bg-card`.
- Cabecera: «En cola · N» en `text-sm text-muted-foreground`. Si `held`: a la derecha, el texto «El turno anterior no terminó: la cola espera» y un `Button variant="secondary"` «Enviar ahora» (`data-testid="queue-deliver"`).
- Una fila por mensaje (`data-testid="queued-item"`): `queuedPreview(texto)`, «· N adjuntos» si los tiene, el `error` en `text-warning` si lo tiene, y dos `IconButton size={24}`: «Editar» (`data-testid="queued-edit"`, icono `IconEdit`) y «Quitar de la cola» (`data-testid="queued-remove"`, icono `IconClose`).
- Lista con `role="list"`; como mucho 5 filas visibles y el resto con `ScrollArea`.

**Cambios en `Composer`:**

1. Prop nueva `onQueue: (text: string, attachments: string[]) => Promise<boolean>`.
2. `canAttach` pasa a `!disabled && !locked` (se puede adjuntar durante un turno).
3. `submit`: si `running`, hace lo mismo que al enviar pero llamando a `onQueue`. Si `!running`, sigue llamando a `onSend`.
4. El botón: con `running && !hasContent`, solo el de detener, como ahora. Con `running && hasContent`, el de detener **y**, a su derecha, el botón redondo de enviar con `aria-label="Poner en cola"` y `data-testid="queue"`.
5. El `placeholder` con un turno en curso pasa a `` `${agent} está trabajando: lo que escribas queda en cola` ``. El de `queued` y el de `locked` no cambian.
6. Se suscribe con `onComposerInsert(id, …)` en un `useEffect`: al recibir, `setText((t) => mergeText(t, insert.text))`, adjunta `insert.attachments` con la función `attach` que ya existe y da el foco al campo.

**Cambios en `ConversationPane`:** encima de `<Composer>` pinta `<QueuedStrip>` con `conversation.en_cola`. `onQueue` llama a `send({ type: "queue_message", … })` y resuelve `false` si devuelve error (y muestra el error como ya hace `onSend`). `onRemove` llama a `remove_queued`. `onEdit` llama a `remove_queued` y, si va bien, a `insertIntoComposer({ conversation, text: item.texto, attachments: item.adjuntos })`. `onDeliver` llama a `deliver_queued`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-03 -b task/OC-03-cola-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-03
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-03` en `en_curso`, con `"rama": "task/OC-03-cola-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-03: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** crea `ui/src/queue.ts`, `ui/src/queue.test.ts`, `ui/src/composerBus.ts`, `ui/src/composerBus.test.ts`.
- **Pasos:** escribe los dos módulos y sus tests: `queueHeld` para cada estado de `TurnState`; `queuedPreview` con saltos de línea y con más de 120 caracteres; `mergeText` con campo vacío y con texto; un `insertIntoComposer` llega solo al suscrito de esa conversación y deja de llegar tras cancelar la suscripción.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- queue composerBus`

### Tarea 2. La franja

- **Archivos:** crea `ui/src/QueuedStrip.tsx`.
- **Pasos:** escribe el componente del diseño, solo con componentes de `ui/src/ui/` y clases del tema.
- **Aceptación:** `typecheck` pasa; no hay ningún color literal en el archivo.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. El compositor encola

- **Archivos:** `ui/src/Composer.tsx`.
- **Pasos:** aplica los puntos 1 a 6 de «Cambios en `Composer`».
- **Aceptación:** `typecheck` falla solo en `ConversationPane.tsx` por la prop que falta (se arregla en la tarea 4).
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 4. Conectar con el núcleo

- **Archivos:** `ui/src/ConversationPane.tsx`.
- **Pasos:** aplica «Cambios en `ConversationPane`». Si `Composer` se usa en algún otro archivo (búscalo con `grep -rn "<Composer" ui/src`), pásale también `onQueue`.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana

- **Archivos:** crea `e2e/tests/cola.spec.js`.
- **Pasos:** tres tests, con `startSlowTurn(page, entorno)` para tener un turno en curso:
  1. «lo escrito durante un turno queda en cola y se entrega al terminar»: escribe `despues` y pulsa Enter; aparece `queued-item` con ese texto; al terminar el turno la franja desaparece y el transcript muestra `despues` como mensaje del usuario.
  2. «un mensaje en cola se puede quitar»: encola, pulsa `queued-remove`, la franja desaparece.
  3. «editar devuelve el texto al campo»: encola `corregir`, pulsa `queued-edit`, la franja desaparece y `composer-input` vale `corregir`.
- **Aceptación:** los tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\cola.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-03` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Cambiar el núcleo: si falta algo de OC-02, detente.
- Reordenar la cola arrastrando.
- Encolar desde el hilo de un worker (es de solo lectura).
- Editar un mensaje en cola en su sitio: «Editar» lo quita y lo devuelve al campo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `Property 'en_cola' does not exist` | No se regeneraron los tipos o OC-02 no está fusionada. `cargo test -p af-core` en tu worktree; si sigue faltando, detente |
| El botón de detener desaparece al escribir | El punto 4 pide los dos botones a la vez cuando hay contenido |
| «Editar» duplica el texto | `insertIntoComposer` se llama antes de que `remove_queued` responda, y el evento vuelve a pintar la fila. Espera la respuesta |
| La prueba 1 no ve el mensaje entregado | El turno lento de `fake-agent` tarda unos segundos: usa el `expect` con `timeout: 30_000` del archivo |

## Definición de hecho

- Con un turno en curso se puede escribir, adjuntar y enviar; el mensaje aparece en la franja.
- Quitar, editar y «Enviar ahora» funcionan contra el núcleo.
- El botón de detener sigue disponible durante todo el turno.
- `queue.test.ts`, `composerBus.test.ts` y `cola.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-03` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-03: el compositor encola con un turno en curso y la cola se ve, se edita y se vacía sobre él`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-03 de AgentForge V2: «Cola de mensajes: interfaz».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-03-cola-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-02. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-03-cola-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-03: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-03 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
