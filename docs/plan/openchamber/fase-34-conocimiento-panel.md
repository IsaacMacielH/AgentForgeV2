# Fase 34. Notas, todos y planes: panel

| | |
|---|---|
| Tarea del tracker | `OC-34` |
| Función | Fila 20 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-34-conocimiento-panel` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-34` |
| Depende de | OC-03 (Cola de mensajes: interfaz), OC-33 (Notas, todos y planes: herramientas para los agentes) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Un panel nuevo del lienzo, «Proyecto», con tres pestañas (Notas, Todos, Planes) para ver y editar lo que guardó OC-32, enviar un todo o un plan a la conversación, y un interruptor en Ajustes para la herramienta de los agentes de OC-33.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-03` (Cola de mensajes: interfaz, `docs/plan/openchamber/fase-03-cola-interfaz.md`); `OC-33` (Notas, todos y planes: herramientas para los agentes, `docs/plan/openchamber/fase-33-conocimiento-mcp.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/layout.ts` | `PanelKind` |
| `ui/src/App.tsx` | `panelTitle`, `openPanel`, dónde se decide qué componente pinta cada `panel.kind` (busca `panel.kind === "diff"`), los botones de la cabecera (busca `openPanel("diff")`) y `paletteCommands` |
| `ui/src/ViewerPanels.tsx` | Estructura de un panel: barra de 40 px y contenido con desplazamiento |
| `ui/src/ui/Tabs.tsx`, `Field.tsx`, `Dialog.tsx` | Componentes |
| `ui/src/markdown.ts` | Cómo se convierte Markdown a HTML en el transcript |
| `ui/src/composerBus.ts` | `insertIntoComposer` (fase OC-03) |
| `ui/src/Settings.tsx` | Dónde poner un `Switch` |
| `ui/src/generated/Conocimiento.ts` | Lo que dejó OC-32 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/session/project-context/ProjectNotesTodoPanel.tsx` | El panel con sus pestañas |
| `packages/ui/src/components/session/project-context/NotesSection.tsx`, `TodosSection.tsx`, `PlansSection.tsx` | Cada sección |
| `packages/ui/src/components/session/project-context/useProjectTodoSend.ts` | Enviar un todo a la conversación |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R2 (pasos 5 y 6), R10, R11, R12.

**`ui/src/layout.ts`:** `PanelKind` gana `"knowledge"`. `panelTitle` devuelve «Proyecto».

**`ui/src/store.ts`:** `knowledgeTool: boolean` (de `snapshot.herramienta_conocimiento` y del evento `knowledge_tool_changed`) y `knowledgeRev: Record<string, number>`: un contador por proyecto que sube con cada evento `knowledge_changed`. El panel vuelve a pedir la lista cuando cambia el suyo.

**Archivo nuevo `ui/src/knowledge.ts`**, lógica pura:

```ts
import type { Conocimiento } from "./generated/Conocimiento";
import type { TipoConocimiento } from "./generated/TipoConocimiento";

/** Las entradas de un tipo, en el orden en que llegaron. */
export function ofType(entries: readonly Conocimiento[], tipo: TipoConocimiento): Conocimiento[];
/** La primera línea no vacía del texto, sin marcas de Markdown, hasta 120 caracteres. */
export function preview(text: string): string;
/** «3 de 5» a partir de las casillas `- [ ]` y `- [x]` bajo un encabezado `## Pasos` o `## Steps`. `null` si el plan no tiene esa sección. */
export function planProgressOf(text: string): { done: number; total: number } | null;
/** Lo que se inserta en el compositor al enviar un todo. */
export function todoPrompt(todo: Conocimiento): string;     // "Haz esta tarea del proyecto: <título>"
/** Lo que se inserta al enviar un plan. */
export function planPrompt(plan: Conocimiento): string;     // "Implementa este plan del proyecto, «<título>»:\n\n<texto>"
/** Quién la escribió: «Tú» o el nombre de la CLI. */
export function authorLabel(entry: Conocimiento, agentName: (id: string) => string): string;
```

**Componente nuevo `ui/src/KnowledgePanel.tsx`:**

```ts
export function KnowledgePanel(props: {
  espacio: string;
  /** La conversación abierta, para «Enviar a la conversación». */
  conversation: string | null;
  /** Sube cuando el núcleo avisa de un cambio en este proyecto. */
  rev: number;
  agentName: (id: string) => string;
}): JSX.Element;
```

- `data-testid="knowledge-panel"`. Barra de 40 px con `Tabs` «Notas», «Todos», «Planes» (cada una con su número).
- Pide `list_knowledge` al montarse y cada vez que cambia `rev`. Estados de carga, vacío y error, como los demás paneles.
- **Campo de alta** arriba de cada pestaña (`data-testid="knowledge-add"`): escribir y Enter crea una entrada de ese tipo con ese título (`save_knowledge` con `id: ""`).
- **Notas y planes:** lista de tarjetas (`knowledge-item`) con título, `preview(texto)`, `authorLabel` y, en planes, `planProgressOf`. Pulsar una la abre en el propio panel: flecha «Volver», `TextInput` de título, un `textarea` que ocupa el resto (`knowledge-text`, `font-mono`), y `Segmented` «Editar | Ver» (Ver pinta el Markdown con la función de `markdown.ts`). Se guarda sola 800 ms después de dejar de escribir, pasando `esperado_ms`. Si el núcleo responde «La entrada cambió…», se muestra un aviso con el botón «Recargar», que vuelve a leer y descarta lo no guardado.
- **Todos:** una fila por todo con casilla (`knowledge-check`), el título (pulsarlo lo edita en línea; Enter guarda, Escape cancela) y, si lo escribió un agente, su nombre en tenue. Los hechos van tachados y al final.
- **Menú de cada entrada** (`IconButton` «Más»): «Enviar a la conversación» (todos y planes; `insertIntoComposer` con `todoPrompt` o `planPrompt`; deshabilitado sin conversación) y «Borrar» (con un `Dialog` de confirmación; llama a `remove_knowledge`).

**`ui/src/App.tsx`:** pinta `<KnowledgePanel>` para `panel.kind === "knowledge"`; botón en la cabecera «Notas y planes del proyecto» (`data-testid="open-knowledge"`, icono `IconNotes`, símbolo `sticky_note_2`) junto a los de Cambios y Archivos; comando del buscador `{ id: "knowledge", label: "Ver notas y planes del proyecto" }`.

**`ui/src/Settings.tsx`:** en la sección `permisos`, un `Row` con `Switch` «Los agentes pueden leer y escribir las notas del proyecto» (`data-testid="knowledge-tool"`), con la descripción «Añade cuatro herramientas a cada turno. Apagado, las notas son solo tuyas.» Llama a `set_knowledge_tool`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-34 -b task/OC-34-conocimiento-panel main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-34
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-34` en `en_curso`, con `"rama": "task/OC-34-conocimiento-panel"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-34: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Estado y lógica pura

- **Archivos:** `ui/src/layout.ts`, `ui/src/store.ts`, `ui/src/store.test.ts`, crea `ui/src/knowledge.ts` y `ui/src/knowledge.test.ts`.
- **Pasos:** el tipo de panel, el estado con sus tests y las seis funciones con los suyos: `preview` con encabezado, lista y texto vacío; `planProgressOf` con `## Pasos`, con `## Steps`, sin sección, y con casillas fuera de la sección (no cuentan); `todoPrompt`, `planPrompt`, `authorLabel`.
- **Aceptación:** tests en verde; `typecheck` puede fallar en `App.tsx` por el `switch` de `panelTitle` hasta la tarea 3: arréglalo ya ahí añadiendo el caso.
- **Verificación:** `npm --prefix ui run test -- knowledge store layout` y `npm --prefix ui run typecheck`

### Tarea 2. El panel

- **Archivos:** crea `ui/src/KnowledgePanel.tsx`.
- **Pasos:** el componente del diseño.
- **Aceptación:** `typecheck` pasa; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Abrirlo y el interruptor

- **Archivos:** `ui/src/App.tsx`, `ui/src/Settings.tsx`, y los de iconos si añades `IconNotes`.
- **Pasos:** montaje, botón, comando y `Switch`.
- **Aceptación:** `typecheck` y Vitest pasan; `lienzo.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/conocimiento.spec.js`.
- **Pasos:**
  1. «una nota se crea, se edita y sobrevive a cerrar el panel»: abre el panel, crea la nota `Decisión`, ábrela, escribe texto, vuelve; cierra el panel y vuelve a abrirlo: la nota sigue con su vista previa.
  2. «un todo se marca y se envía a la conversación»: en Todos, crea `Probar el login`, márcalo y desmárcalo; «Enviar a la conversación» deja en `composer-input` un texto que contiene `Probar el login`.
  3. «lo que anota un agente aparece solo»: con el panel abierto en Notas, envía `anota`; al terminar el turno aparece «Nota del agente» sin tocar nada.
  4. «el interruptor de Ajustes apaga la herramienta»: apaga `knowledge-tool`, envía `anota` en una conversación nueva y no aparece ninguna nota más.
- **Aceptación:** las cuatro pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\conocimiento.spec.js tests\lienzo.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-34` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Buscar dentro de las notas.
- Arrastrar para reordenar.
- Importar o exportar planes como archivos.
- «Implementar en un worktree» o «como objetivo» desde un plan.
- Memoria de agentes.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El panel no se actualiza cuando escribe un agente | Falta el contador `knowledgeRev` o el `useEffect` no depende de `rev` |
| Al escribir, el texto salta atrás | El guardado automático recarga la entrada y pisa lo que se teclea: tras guardar, actualiza solo `actualizado_ms`, no el texto |
| «La entrada cambió…» aparece al editar seguido | No se pasó el `actualizado_ms` que devolvió el último guardado (`KnowledgeSaved`) |
| El Markdown de un plan pinta HTML peligroso | Usa la misma función y la misma limpieza que el transcript; no uses `dangerouslySetInnerHTML` con otra fuente |
| Un diseño guardado con el panel nuevo rompe una ventana antigua | No aplica: el protocolo ya impide mezclar versiones |

## Definición de hecho

- El panel «Proyecto» se abre desde la cabecera y el buscador, y muestra notas, todos y planes del proyecto de la conversación.
- Se crean, editan (con guardado automático y aviso si cambió por fuera), marcan y borran.
- Un todo o un plan se envía al compositor.
- Lo que escribe un agente aparece sin recargar.
- Ajustes enciende y apaga la herramienta de los agentes.
- `knowledge.test.ts` y `conocimiento.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-34` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-34: un panel del lienzo muestra y edita las notas, los todos y los planes del proyecto`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-34 de AgentForge V2: «Notas, todos y planes: panel».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-34-conocimiento-panel.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-03, OC-33. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-34-conocimiento-panel.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-34: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-34 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
