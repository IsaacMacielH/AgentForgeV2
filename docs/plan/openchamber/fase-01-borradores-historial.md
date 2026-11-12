# Fase 01. Borradores e historial del compositor

| | |
|---|---|
| Tarea del tracker | `OC-01` |
| Función | Fila 1 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-01-borradores-historial` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-01` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Lo que se escribe en el compositor sin enviar se conserva por conversación al cambiar de conversación y al cerrar la ventana, y las flechas ↑ y ↓ recuperan los mensajes ya enviados. Es solo interfaz: el núcleo no cambia.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | La función `Composer`: el estado `text`, `submit` y el `onKeyDown` del `textarea` |
| `ui/src/ConversationPane.tsx` | Dónde se monta `<Composer>` y qué le pasa en `onSend` |
| `ui/src/sidebarWidth.ts` | Ejemplo corto de lógica pura con `localStorage` y su test |
| `ui/src/history.ts` | **No es esto:** es el historial de vistas (atrás y adelante). No lo toques |
| `docs/design-system.md` | Reglas de la interfaz |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/chatDraftPersistence.ts` | El borrador se guarda por sesión |
| `packages/ui/src/components/chat/inputHistory.ts` | Recuperar mensajes anteriores con las flechas |
| `packages/docs/content/docs/chat-input.mdx`, apartado «Keyboard» | Comportamiento que ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/drafts.ts`**, sin React. Exporta exactamente esto:

```ts
/** Lo máximo que se recuerda de mensajes enviados. */
export const HISTORY_LIMIT = 100;

/** El borrador guardado de una conversación; "" si no hay. */
export function loadDraft(conversation: string): string;
/** Guarda el borrador; con texto vacío o solo espacios, lo borra. */
export function saveDraft(conversation: string, text: string): void;

/** Los mensajes enviados desde esta ventana, del más antiguo al más reciente. */
export type SentHistory = readonly string[];
export function loadHistory(): SentHistory;
export function saveHistory(history: SentHistory): void;
/** Añade un mensaje enviado. No añade vacíos ni repite el último. Corta a HISTORY_LIMIT quitando los más antiguos. */
export function pushSent(history: SentHistory, text: string): SentHistory;

/** Por dónde va el recorrido con las flechas. `index === null`: no se está recorriendo. */
export type Recall = { index: number | null; stash: string };
export const noRecall: Recall = { index: null, stash: "" };
/** Un paso hacia mensajes más antiguos. `null` si no hay más. Al empezar guarda en `stash` lo que había escrito. */
export function recallOlder(history: SentHistory, recall: Recall, current: string): { recall: Recall; text: string } | null;
/** Un paso hacia los más recientes. Al pasar del último, vuelve a `stash` y deja `index` en `null`. `null` si no se estaba recorriendo. */
export function recallNewer(history: SentHistory, recall: Recall): { recall: Recall; text: string } | null;

/** La flecha arriba puede recorrer: sin selección y con el cursor en la primera línea. */
export function caretOnFirstLine(value: string, selectionStart: number, selectionEnd: number): boolean;
/** La flecha abajo puede recorrer: sin selección y con el cursor en la última línea. */
export function caretOnLastLine(value: string, selectionStart: number, selectionEnd: number): boolean;
```

- Claves de `localStorage`: `af.borrador.<id de la conversación>` (el texto tal cual) y `af.historial` (un array JSON). Todo acceso va en `try { } catch { }`: sin almacenamiento, no se recuerda y no falla.
- El historial es **uno para toda la ventana**, como el de una terminal, no uno por conversación.
- Los adjuntos **no** se guardan: solo el texto.

**Cambios en `Composer`:**

1. El estado inicial de `text` es `loadDraft(conversation.conversacion.id)`.
2. Un `useEffect` sobre el id de la conversación: cuando cambia (no en el primer render), pone en `text` el borrador de la nueva y reinicia el recorrido a `noRecall`.
3. Un `useEffect` sobre `[text, id]` guarda el borrador con un retardo de 300 ms (`setTimeout`, limpiado en la función de limpieza). Al desmontar, guarda de inmediato.
4. En `submit`, tras llamar a `onSend`: si resuelve `true`, `saveDraft(id, "")` y `saveHistory(pushSent(loadHistory(), textoEnviado))`. Si resuelve `false`, el código que ya existe devuelve el texto al campo y el efecto del punto 3 lo vuelve a guardar.
5. En el `onKeyDown` del `textarea`, **antes** de la rama de `Enter`:
   - `ArrowUp` sin modificadores, con `caretOnFirstLine(...)` y (`text === ""` o ya se está recorriendo): `recallOlder`; si devuelve algo, `preventDefault`, pon el texto y guarda el `Recall` en un `useRef`.
   - `ArrowDown` sin modificadores, recorriendo y con `caretOnLastLine(...)`: `recallNewer`, igual.
   - Cualquier `onChange` del usuario reinicia el recorrido a `noRecall`.
6. Durante `event.nativeEvent.isComposing` no se hace nada de esto.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-01 -b task/OC-01-borradores-historial main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-01
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-01` en `en_curso`, con `"rama": "task/OC-01-borradores-historial"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-01: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. La lógica pura y sus tests

- **Archivos:** crea `ui/src/drafts.ts` y `ui/src/drafts.test.ts`.
- **Pasos:**
  1. Escribe `drafts.ts` con las firmas del diseño.
  2. En `drafts.test.ts` cubre, con un `localStorage` simulado con `vi.stubGlobal("localStorage", …)`, como en `search.test.ts`: borrador guardado y leído; texto vacío borra la clave; `pushSent` no repite el último ni guarda vacíos y corta a 100; `recallOlder` desde `noRecall` devuelve el último y guarda el `stash`; tres `recallOlder` y tres `recallNewer` vuelven al `stash` con `index === null`; `recallOlder` en el más antiguo devuelve `null`; `caretOnFirstLine` y `caretOnLastLine` con texto de una y de tres líneas y con selección no vacía (devuelven `false`).
- **Aceptación:** los tests nuevos pasan y cubren cada función exportada.
- **Verificación:** `npm --prefix ui run test -- drafts`

### Tarea 2. El compositor guarda y recupera el borrador

- **Archivos:** modifica `ui/src/Composer.tsx`.
- **Pasos:** aplica los puntos 1 a 4 del diseño. No cambies la firma de `Composer` ni sus props.
- **Aceptación:** `npm --prefix ui run typecheck` pasa; los tests de Vitest que ya existían siguen en verde.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Las flechas recorren los mensajes enviados

- **Archivos:** modifica `ui/src/Composer.tsx`.
- **Pasos:** aplica los puntos 5 y 6 del diseño.
- **Aceptación:** con el campo vacío, ↑ pone el último mensaje enviado; con texto de dos líneas y el cursor en la segunda, ↑ mueve el cursor y no cambia el texto.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/borradores.spec.js`.
- **Pasos:**
  1. Copia la cabecera de `e2e/tests/buscar.spec.js` (imports, `Entorno`, `beforeEach`, `afterEach`).
  2. Test «el borrador se queda en su conversación»: abre una conversación, escribe `a medias` sin enviar, crea otra conversación con `newConversation(page)`, comprueba que su campo (`data-testid="composer-input"`) está vacío, vuelve a la primera por la barra lateral y comprueba que el campo tiene `a medias`.
  3. Test «la flecha arriba recupera lo enviado»: envía `primero` con `say`, espera a que el turno termine, pulsa `ArrowUp` en el campo vacío y comprueba que el campo vale `primero`; pulsa `ArrowDown` y comprueba que queda vacío.
- **Aceptación:** los dos tests pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\borradores.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-01` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Guardar los adjuntos del borrador.
- Guardar borradores o historial en el núcleo o en SQLite.
- Buscar dentro del historial (`Ctrl+R`).
- Cambiar qué hace `Enter` o `Mayús+Enter`.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Al cambiar de conversación aparece el borrador de la anterior | El efecto del punto 2 no depende del id, o el del punto 3 guarda con el id nuevo el texto viejo. Guarda siempre con el id que tenía el texto: usa un `useRef` con el id del render en que se escribió |
| ↑ ya no mueve el cursor en un texto largo | Falta la condición `text === ""` o «ya se está recorriendo» |
| El test de Vitest falla con `localStorage is not defined` | Simúlalo con `vi.stubGlobal("localStorage", …)`, como en `search.test.ts` |
| Tras enviar, el borrador reaparece al volver | `saveDraft(id, "")` se llama antes de que el efecto con retardo guarde el texto viejo: limpia el temporizador pendiente al enviar |

## Definición de hecho

- Escribir sin enviar, cambiar de conversación y volver conserva el texto; cerrar y abrir la ventana también.
- Enviar borra el borrador de esa conversación.
- ↑ y ↓ recorren los mensajes enviados solo cuando no estorban a la edición.
- `drafts.test.ts` y `borradores.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-01` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-01: el compositor guarda el borrador de cada conversación y recupera los mensajes enviados con las flechas`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-01 de AgentForge V2: «Borradores e historial del compositor».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-01-borradores-historial.md

Reglas:
- Sigue las tareas de fase-01-borradores-historial.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-01: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-01 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
