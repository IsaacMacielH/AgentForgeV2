# Fase 72. Recorrido de cambios: panel

| | |
|---|---|
| Tarea del tracker | `OC-72` |
| Función | Fila 39 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-72-recorrido-panel` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-72` |
| Depende de | OC-71 (Recorrido de cambios: caché y vigencia) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El panel donde se lee el recorrido: las paradas en orden, cada una con su etiqueta, su explicación y los fragmentos del diff que enseña, pintados con `DiffFileView`. Se genera a mano, se regenera cuando hace falta y avisa si los cambios han cambiado desde que se generó. «Sin cubrir» lista lo que ninguna parada explica.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-71` (Recorrido de cambios: caché y vigencia, `docs/plan/openchamber/fase-71-recorrido-cache.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/ViewerPanels.tsx` | `DiffPanel` entero, `RootSelect` y `useRoot` (los reutiliza este panel) |
| `ui/src/DiffFileView.tsx`, `ui/src/diff.ts` | `DiffFileView`, `parseUnifiedDiff` y `DiffFile` (fase OC-18) |
| `ui/src/App.tsx` | `openPanel`, `renderPanel`, la franja de acciones y `paletteCommands` |
| `ui/src/layout.ts`, `ui/src/Canvas.tsx` | `PanelKind`, `KIND_ICON` y el diseño de paneles |
| `ui/src/generated/Recorrido.ts`, `Parada.ts` | Los tipos que llegan del núcleo |
| `ui/src/ui/` | `Button`, `IconButton`, `ScrollArea` y `useToast` |
| `docs/design-system.md` | Tarjetas, tipografía y espaciado de un panel del lienzo |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/views/walkthrough/` | Las paradas con su etiqueta y sus fragmentos |
| `packages/ui/src/stores/useWalkthroughStore.ts` | Generar, regenerar y avisar de lo viejo |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/walkthrough.ts`**, lógica pura:

```ts
import type { DiffFile } from "./diff";

/** El archivo reducido al rango de líneas de después, con 3 de contexto a cada lado. */
export function sliceFile(file: DiffFile, from: number, to: number): DiffFile;
/** Las rutas del diff que ninguna parada cubre, para comprobar el dato del núcleo. */
export function uncovered(paths: readonly string[], covered: readonly string[]): string[];
```

Reglas de `sliceFile`: recorre los hunks; se queda con los que tengan alguna línea cuyo `newLine` esté en `[from, to]`; dentro de cada uno, conserva desde tres líneas antes de la primera que cae en el rango hasta tres después de la última, sin salir del hunk; el `header` se conserva tal cual; `added` y `removed` se recalculan contando las líneas que quedan; si no cae ninguna, devuelve el archivo con `hunks: []` y los mismos totales en cero. `uncovered` devuelve las rutas de `paths` que no estén en `covered`, sin repetir y en su orden.

**Componente nuevo `ui/src/WalkthroughPanel.tsx`:**

```tsx
export function WalkthroughPanel({ conversation }: { conversation: ConversationInfo }): JSX.Element;
```

- Cabecera de 40 px, como la de `DiffPanel`: `RootSelect` a la izquierda, y a la derecha `Button variant="secondary"` `data-testid="walkthrough-generate"` con «Generar» (o «Regenerar» si ya hay), `IconButton` «Actualizar» y el estado.
- Estado: `walkthrough: Recorrido | null`, `diff: string`, `cortado: boolean`, `problem: string | null`, `busy: boolean`, `root`.
- Al montar y al cambiar `root`, `conversation.updated_at_ms` o el final de un turno, carga en paralelo `get_walkthrough` y `get_diff` con `Promise.all`. Si `get_walkthrough` viene `walkthrough` con `recorrido: null`, se guarda `null`; si viene `error`, se enseña.
- «Generar»: `busy = true`, `send({ type: "generate_walkthrough", conversation: id, root })`; al volver, si es `walkthrough` con `recorrido`, se pone; si es `error`, se enseña su mensaje; al terminar, `busy = false` y se recarga el diff.
- Cuerpo:
  1. Sin recorrido: `data-testid="walkthrough-empty"` con «Todavía no hay un recorrido.» y una frase que diga que lo genera un modelo auxiliar y gasta su cuota. El botón «Generar» ya está en la cabecera.
  2. Con recorrido: si `desactualizado`, un aviso `data-testid="walkthrough-stale"` con «Los cambios han cambiado desde que se generó.» y un `Button` «Regenerar».
  3. Las paradas, en orden, cada una `data-testid="walkthrough-stop"`: su número, su etiqueta («Clave» o «Contexto», con `data-tag`), el título y la explicación. Debajo, cada fragmento con `data-testid="walkthrough-fragment"`: la ruta y el rango en `font-mono text-sm`, y `DiffFileView` con `commentable={false}` y `conversation={id}` sobre `sliceFile(archivo, desde, hasta)`. El archivo se busca en `parseUnifiedDiff(diff)` por `path`; si no está (o `cortado`), solo se enseña la ruta y el rango, y una línea que diga que el diff es demasiado grande para pintarlo.
  4. «Sin cubrir», si hay: `data-testid="walkthrough-uncovered"`, una lista de rutas en `font-mono text-sm`.
  5. Mientras `busy`: «Generando el recorrido…» con el shimmer que ya usa el transcript, y los botones deshabilitados.

**Registro del panel:**

1. `ui/src/layout.ts`: `PanelKind` gana `"walkthrough"`.
2. `ui/src/Canvas.tsx`: `KIND_ICON.walkthrough = <IconRoute />` (icono nuevo, ver abajo).
3. `ui/src/App.tsx`: en `render`, `if (panel.kind === "walkthrough") return <WalkthroughPanel conversation={current} />;`. En `toolbarActions`, un `IconButton` `data-testid="open-walkthrough"` con `label="Recorrido"` e `IconRoute`, entre «Cambios» y «Archivos». En `paletteCommands`, `{ id: "walkthrough", label: "Ver el recorrido de los cambios", run: () => { showCanvas(); openPanel("walkthrough"); } }`.
4. `ui/scripts/icons.mjs`: `Route: "route"`; ejecuta `node ui/scripts/icons.mjs` y confirma el generado.

**Sin atajos nuevos:** no hace falta, y el registro de atajos no se toca.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-72 -b task/OC-72-recorrido-panel main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-72
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-72` en `en_curso`, con `"rama": "task/OC-72-recorrido-panel"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-72: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. La lógica pura

- **Archivos:** crea `ui/src/walkthrough.ts` y `ui/src/walkthrough.test.ts`.
- **Pasos:** `sliceFile` y `uncovered` con tests: un rango de una línea deja tres de contexto a cada lado; un rango que cae en dos hunks devuelve los dos; un rango fuera del archivo deja `hunks: []`; `added` y `removed` cuentan solo lo que queda; `uncovered` respeta el orden y no repite.
- **Aceptación:** `npm --prefix ui run test -- walkthrough` en verde.
- **Verificación:** `npm --prefix ui run test -- walkthrough`

### Tarea 2. El panel y su registro

- **Archivos:** crea `ui/src/WalkthroughPanel.tsx`; modifica `ui/src/ViewerPanels.tsx` (exporta `RootSelect` y `useRoot`), `ui/src/layout.ts`, `ui/src/Canvas.tsx`, `ui/src/App.tsx`, `ui/scripts/icons.mjs` y `ui/src/icons/index.tsx`.
- **Pasos:** el componente con los cinco estados del cuerpo y el registro en los cuatro sitios. Reutiliza `RootSelect`, `useRoot`, `DiffFileView`, `parseUnifiedDiff`, `sliceFile` y `ScrollArea`.
- **Aceptación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test` pasan; el panel se abre desde la franja, desde el buscador y desde el menú de paneles, y guarda su sitio en el diseño del espacio como los demás.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. La prueba de la ventana

- **Archivos:** crea `e2e/tests/recorrido.spec.js`.
- **Pasos:** con el modelo auxiliar ya elegido (Ajustes → Proveedores; lo dejó OC-14), en una carpeta con Git: abre una conversación, `say(page, "edit a.txt")`, espera el final del turno, abre «Recorrido», pulsa «Generar» y comprueba una parada con su fragmento (`walkthrough-stop` y `walkthrough-fragment`); después `say(page, "edit b.txt")`, espera, y comprueba que el panel lee el guardado y avisa `walkthrough-stale`.
- **Aceptación:** el test pasa con `powershell -File e2e\compilar.ps1` y `npx --no-install playwright test tests/recorrido.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests/recorrido.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-72` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-72` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Generar el recorrido al terminar un turno.
- Comentar una parada o mandarla al compositor.
- Editar el recorrido a mano.
- Un recorrido de varios turnos.
- Guardar el recorrido en el diseño del espacio: se guarda en la base, por conversación y raíz.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| No se pinta ningún fragmento | `parseUnifiedDiff` devuelve `path` con la ruta de después; el fragmento trae la misma. Si el diff viene `cortado`, no se pinta nada: es lo previsto |
| `sliceFile` devuelve un hunk vacío | Se filtraron las líneas antes de calcular los extremos; calcula primero el índice de la primera y la última que caen en el rango |
| El panel no se abre desde el menú | Falta el caso en `KIND_ICON` (`Record<PanelKind, ReactNode>` no compila) o el `render` no lo conoce |
| El aviso de viejo no desaparece al regenerar | Al volver de `generate_walkthrough` se pone el recorrido nuevo, pero `desactualizado` viene del guardado anterior: usa el `recorrido` de la respuesta y vuelve a pedir el diff |
| `RootSelect` no está exportado | Está definido en `ViewerPanels.tsx` sin `export`; añádelo |
| El botón «Generar» se queda cargando | La orden tardó y el `finally` no corrió, o el panel se desmontó: usa `try/finally` |

## Definición de hecho

- El panel «Recorrido» se abre desde la franja, el buscador y el menú de paneles, y conserva su sitio en el diseño.
- Se genera a mano; mientras genera lo dice; al terminar enseña las paradas con sus fragmentos pintados y lo que queda sin cubrir.
- Si el diff cambió, avisa y ofrece regenerar.
- Sin modelo auxiliar o con un diff enorme, se ve el mensaje del núcleo, no una pantalla en blanco.
- La prueba de la ventana pasa.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-72` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-72: el recorrido de los cambios se lee en un panel, con sus paradas y sus fragmentos pintados`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-72` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-72: el recorrido de los cambios se lee en un panel, con sus paradas y sus fragmentos pintados`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-72 de AgentForge V2: «Recorrido de cambios: panel».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-72-recorrido-panel.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-71. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-72-recorrido-panel.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-72: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-72 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
