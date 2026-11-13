# Fase 67. Bifurcar una conversación: interfaz

| | |
|---|---|
| Tarea del tracker | `OC-67` |
| Función | Fila 37 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-67-bifurcar-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-67` |
| Depende de | OC-66 (Bifurcar una conversación: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

La acción «Seguir en otra conversación» en cada mensaje, el diálogo para elegir con qué agente, y la indicación de que una conversación es una bifurcación, con enlace a la original.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-66` (Bifurcar una conversación: núcleo, `docs/plan/openchamber/fase-66-bifurcar-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Transcript.tsx` | Las acciones de un mensaje (`CopyButton`, el pie del turno) y `UserMessage` |
| `ui/src/rows.ts` | Qué fila corresponde a qué mensaje (hace falta el id del mensaje) |
| `ui/src/Sidebar.tsx` | La fila de una conversación |
| `ui/src/picker.ts` | Proveedores y modelos |
| `ui/src/App.tsx` | `select` |
| `ui/src/generated/Bifurcacion.ts` | Lo de OC-66 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/session/ForkSessionDialog.tsx` | El diálogo |
| Observado en vivo (`docs/research/openchamber-analisis.md`) | En cada respuesta, el botón «Continue from this answer» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

1. **`ui/src/Transcript.tsx`:** junto al botón de copiar de cada respuesta del agente y de cada mensaje del usuario, un `IconButton size={24}` «Seguir en otra conversación desde aquí» (`data-testid="fork-here"`, icono `IconForkRight`, símbolo `fork_right`), que llama a una prop nueva `onFork(messageId: string)`. No se muestra en hilos de worker ni en el mensaje de un turno en curso.
2. **Componente nuevo `ui/src/ForkDialog.tsx`:** `props: { conversation: ConversationInfo; message: string; providers: ProviderInfo[]; onForked: (id: string) => void; onClose: () => void }`. Título «Seguir en otra conversación». `Select` de CLI (por defecto, la de la conversación) y de modelo (por defecto, el suyo). Texto: «La conversación nueva empieza con todo lo dicho hasta ese mensaje. El agente lo recibe como historia: no continúa la misma sesión de la CLI.» Si la conversación está en Acceso total, además: «Empezará en Aceptar ediciones: el acceso total se confirma en cada conversación.» «Crear» (`data-testid="fork-create"`) llama a `fork_conversation`; con error, lo muestra; si va bien, `onForked(id)`.
3. **`ui/src/ConversationPane.tsx` y `ui/src/App.tsx`:** estado del diálogo; `onForked` selecciona la conversación nueva.
4. **Indicación:** en la conversación bifurcada, al principio del transcript, una línea discreta (`data-testid="fork-origin"`): «Bifurcada de » y un enlace con el título de la original (si aún existe; si no, «una conversación que ya no existe»), que al pulsarlo la abre. Los mensajes copiados se ven como cualquier mensaje.
5. **`ui/src/Sidebar.tsx`:** junto al título de una conversación bifurcada, el icono de bifurcación de 14 px con `aria-label="Bifurcada"`.
6. **`ui/src/rows.ts`:** si las filas no llevan el id de su mensaje, añádelo (`messageId`) sin cambiar nada más. Función nueva exportada `export function forkOrigin(info: ConversationInfo, all: readonly ConversationInfo[]): { id: string; title: string } | { missing: true } | null`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-67 -b task/OC-67-bifurcar-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-67
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-67` en `en_curso`, con `"rama": "task/OC-67-bifurcar-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-67: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica y filas

- **Archivos:** `ui/src/rows.ts`, `ui/src/rows.test.ts`.
- **Pasos:** el id de mensaje en las filas (si falta) y `forkOrigin`, con tests: sin bifurcación (`null`); con la original presente; con la original borrada.
- **Aceptación:** tests en verde; los que ya había, intactos.
- **Verificación:** `npm --prefix ui run test -- rows`

### Tarea 2. La acción y el diálogo

- **Archivos:** `ui/src/Transcript.tsx`, crea `ui/src/ForkDialog.tsx`, modifica `ui/src/ConversationPane.tsx` y `ui/src/App.tsx`, y los de iconos si añades `IconForkRight`.
- **Pasos:** puntos 1 a 3.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Indicaciones

- **Archivos:** `ui/src/Transcript.tsx`, `ui/src/Sidebar.tsx`.
- **Pasos:** puntos 4 y 5.
- **Aceptación:** `typecheck` y Vitest pasan; `conversaciones.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/bifurcar.spec.js`.
- **Pasos:**
  1. «una respuesta se sigue en otra conversación»: envía `primero` y `segundo`; en la primera respuesta, `fork-here`, `fork-create`; se abre una conversación nueva cuyo transcript contiene `primero` y **no** `segundo`, con `fork-origin` nombrando a la original; pulsar ese enlace vuelve a la original, que conserva sus dos turnos.
  2. «se puede cambiar de agente»: elige Codex en el diálogo; la píldora del selector de la nueva dice Codex.
- **Aceptación:** las dos pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\bifurcar.spec.js tests\conversaciones.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-67` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Un navegador de ramas dentro de la conversación.
- Editar un mensaje y reenviarlo.
- Bifurcar a un worktree.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El botón no sabe de qué mensaje es | Falta `messageId` en la fila |
| La fila de actividad plegada (varias herramientas) no tiene botón | Solo lo llevan las respuestas con texto y los mensajes del usuario |
| El enlace a la original falla si está archivada | Ábrela igual: una conversación archivada se puede ver |

## Definición de hecho

- Cada mensaje terminado ofrece «Seguir en otra conversación desde aquí».
- El diálogo deja elegir agente y modelo y avisa del cambio de modo si lo hay.
- La bifurcada indica de dónde viene y enlaza a la original.
- `rows.test.ts` y `bifurcar.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-67` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-67: desde un mensaje se puede seguir en otra conversación, con el mismo agente o con otro`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-67 de AgentForge V2: «Bifurcar una conversación: interfaz».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-67-bifurcar-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-66. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-67-bifurcar-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-67: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-67 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
