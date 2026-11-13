# Fase 51. Panel de Git: cambios y commit

| | |
|---|---|
| Tarea del tracker | `OC-51` |
| Función | Fila 26 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-51-git-panel-cambios` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-51` |
| Depende de | OC-18 (Cambios con números de línea y comentarios), OC-50 (Panel de Git: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El panel de Git en el lienzo: la rama, dos listas (preparado y sin preparar) con botones para mover archivos entre ellas, el diff del archivo elegido y la caja para escribir el mensaje y confirmar.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-18` (Cambios con números de línea y comentarios, `docs/plan/openchamber/fase-18-cambios-comentarios.md`); `OC-50` (Panel de Git: núcleo, `docs/plan/openchamber/fase-50-git-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/layout.ts` | `PanelKind` |
| `ui/src/App.tsx` | `panelTitle`, `openPanel`, dónde se pinta cada tipo de panel y los botones de la cabecera |
| `ui/src/ViewerPanels.tsx` | `DiffPanel` tras OC-18: cómo pinta un `DiffFile` con sus filas, y `RootSelect` |
| `ui/src/diff.ts` | `parseUnifiedDiff`, `DiffFile` (fase OC-18) |
| `ui/src/store.ts` | `isBusy` |
| `ui/src/generated/GitOp.ts`, `GitAnswer.ts`, `EstadoGit.ts`, `ArchivoGit.ts` | Lo que dejaron OC-49 y OC-50 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/views/git/ChangesPanel.tsx`, `ChangeRow.tsx` | Dos grupos, con `+` y `−` por archivo y por grupo |
| `packages/ui/src/components/views/git/CommitSection.tsx`, `CommitInput.tsx` | La caja del mensaje y el botón |
| `packages/docs/content/docs/git.mdx`, «Review and commit» | Qué ve el usuario |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/layout.ts`:** `PanelKind` gana `"git"`. `panelTitle` devuelve «Git».

**Refactor mínimo en `ui/src/ViewerPanels.tsx`:** la parte de `DiffPanel` que pinta **un** archivo (cabecera plegable y filas con números) se extrae a un componente exportado en un archivo nuevo, `ui/src/DiffFileView.tsx`:

```ts
export function DiffFileView(props: {
  file: DiffFile;
  /** Si los números de línea se pueden pulsar para comentar. */
  commentable: boolean;
  conversation: string;
}): JSX.Element;
```

`DiffPanel` pasa a usarlo con `commentable`. **Su comportamiento no cambia:** `comentarios.spec.js` debe seguir pasando sin tocarlo.

**Archivo nuevo `ui/src/git.ts`**, lógica pura:

```ts
import type { ArchivoGit } from "./generated/ArchivoGit";
import type { CambioGit } from "./generated/CambioGit";
import type { EstadoGit } from "./generated/EstadoGit";

/** Los archivos con algo preparado y los que tienen algo sin preparar. Uno puede estar en los dos. */
export function splitChanges(estado: EstadoGit): { staged: ArchivoGit[]; unstaged: ArchivoGit[] };
/** Una letra para el cambio: A, M, D, R o ? (sin seguir). */
export function changeLetter(change: CambioGit): string;
/** Su nombre en palabras: «añadido», «modificado», «borrado», «renombrado», «sin seguir». */
export function changeLabel(change: CambioGit): string;
/** Por qué no se puede confirmar, o `null`: nada preparado, mensaje vacío, o un agente trabajando. */
export function commitProblem(estado: EstadoGit, message: string, busy: boolean): string | null;
/** «main», «main · 2 por subir», «main · 1 por bajar», o «commit suelto». */
export function branchLine(estado: EstadoGit): string;
```

**Componente nuevo `ui/src/GitPanel.tsx`:**

```ts
export function GitPanel(props: { conversation: ConversationInfo }): JSX.Element;
```

- `data-testid="git-panel"`. Barra de 40 px: `RootSelect` (si hay más de una carpeta), `branchLine` (`data-testid="git-branch"`) y un `IconButton` «Actualizar» (`git-refresh`).
- Pide `{ type: "git", conversation, root, op: { op: "status" } }` al montarse, al cambiar de carpeta, al pulsar «Actualizar», tras cada operación propia, y **cada vez que el turno de la conversación deja de estar en curso**.
- Una carpeta sin Git: el mensaje del núcleo y nada más.
- Sin cambios: «No hay cambios.»
- **Dos grupos**, «Preparado» y «Sin preparar», cada uno con su número y un botón de grupo («Quitar todo», «Preparar todo»; `git-unstage-all`, `git-stage-all`). Cada fila (`data-testid="git-file"`, `data-staged`): la letra del cambio con su `title`, la ruta (el nombre en `text-foreground` y la carpeta en tenue), y un `IconButton size={24}`: «Preparar» (`git-stage`, icono `IconPlus`) o «Quitar de lo preparado» (`git-unstage`, icono `IconRemove`, símbolo `remove`). Un archivo en conflicto lleva «conflicto» en `text-warning`.
- Pulsar una fila pide `file_diff` (con `preparado` según el grupo) y pinta debajo de las listas su `DiffFileView` con `commentable={false}`.
- **Caja de commit**, al pie y fija: un `textarea` de 3 líneas (`git-message`, marcador «Mensaje del commit»), y a su derecha `Button variant="primary"` «Confirmar» (`git-commit`). Deshabilitado mientras `commitProblem` no sea `null`, con ese motivo como `title`. `Ctrl+Enter` confirma. Al confirmar bien: vacía el mensaje, `toast` «Commit {7 primeros caracteres del hash}» y vuelve a pedir el estado.
- Bajo la caja, en `text-sm text-muted-foreground`: «Los hooks del repositorio no se ejecutan al confirmar desde aquí.»
- Con un turno en curso en la conversación: los botones de preparar, quitar y confirmar van deshabilitados, y sobre las listas se lee «Un agente está trabajando: los cambios se pueden mirar, no tocar.»
- Un error de cualquier operación se muestra en una línea `role="alert"` (`git-error`) con el texto del núcleo.

**`ui/src/App.tsx`:** pinta `<GitPanel>` para `panel.kind === "git"`; botón «Git» en la cabecera de la conversación (`data-testid="open-git"`, icono `IconCommit`, símbolo `commit`), solo si alguna carpeta de la conversación tiene Git; comando del buscador `{ id: "git", label: "Abrir Git" }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-51 -b task/OC-51-git-panel-cambios main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-51
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-51` en `en_curso`, con `"rama": "task/OC-51-git-panel-cambios"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-51: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Extraer la vista de un archivo

- **Archivos:** crea `ui/src/DiffFileView.tsx`; modifica `ui/src/ViewerPanels.tsx`.
- **Pasos:** mueve el pintado de un archivo a `DiffFileView` y úsalo desde `DiffPanel`.
- **Aceptación:** `typecheck` y Vitest pasan. Si la ventana ya está compilada, `comentarios.spec.js` sigue pasando; si no, se comprueba en la tarea 5.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 2. Lógica pura

- **Archivos:** `ui/src/layout.ts`, crea `ui/src/git.ts` y `ui/src/git.test.ts`.
- **Pasos:** el tipo de panel y las cinco funciones con tests: `splitChanges` con un archivo en los dos grupos; `commitProblem` para cada causa y para un caso válido; `branchLine` en sus cuatro formas; `changeLetter` y `changeLabel` de cada variante.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- git layout`

### Tarea 3. El panel

- **Archivos:** crea `ui/src/GitPanel.tsx`; y los de iconos si añades `IconRemove`.
- **Pasos:** el componente del diseño.
- **Aceptación:** `typecheck` pasa; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 4. Abrirlo

- **Archivos:** `ui/src/App.tsx`, y los de iconos si añades `IconCommit`.
- **Pasos:** montaje, botón de la cabecera y comando.
- **Aceptación:** `typecheck` y Vitest pasan; `lienzo.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana

- **Archivos:** crea `e2e/tests/git.spec.js`.
- **Pasos:** prepara `entorno.carpeta` como repositorio con identidad y un commit, y un archivo `nuevo.txt` sin seguir.
  1. «un archivo se prepara, se ve su diff y se confirma»: abre el panel de Git; `nuevo.txt` está en «Sin preparar»; `git-stage` lo pasa a «Preparado»; pulsar la fila muestra su contenido en el diff; escribe `añade nuevo` en `git-message` y pulsa `git-commit`; aparece el aviso con el hash y el panel dice «No hay cambios.»
  2. «sin mensaje no se confirma»: con algo preparado y el mensaje vacío, `git-commit` está deshabilitado.
  3. «con un agente trabajando no se toca»: con `startSlowTurn`, `git-stage` está deshabilitado y se lee el aviso.
- **Aceptación:** las tres pasan, y `comentarios.spec.js` y `lienzo.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\git.spec.js tests\comentarios.spec.js tests\lienzo.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-51` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Ramas, historial y stash (OC-52); mensaje generado (OC-53).
- Preparar por líneas.
- Descartar cambios.
- `push` y `pull`.
- Resolver conflictos.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `comentarios.spec.js` se rompe | La extracción cambió algún `data-testid` o la estructura que esa prueba busca: `DiffFileView` debe producir exactamente el mismo marcado |
| El panel no se actualiza al terminar un turno | Falta el efecto sobre «el turno ha dejado de estar en curso» |
| Un archivo `MM` aparece una sola vez | `splitChanges` lo pone en los dos grupos, y cada fila pide su propio diff |
| El `textarea` del commit envía con Enter | Solo `Ctrl+Enter` confirma |
| No hay red para los iconos | Usa los que existan y dilo en la nota del tracker |

## Definición de hecho

- El panel de Git muestra rama, preparado y sin preparar, y deja mover archivos entre los dos.
- El diff de un archivo se ve en el propio panel.
- Confirmar exige algo preparado y un mensaje, y dice el hash.
- Con un agente trabajando solo se puede mirar.
- `git.test.ts` y `git.spec.js` pasan; `comentarios.spec.js` y `lienzo.spec.js` no se rompen.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-51` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-51: un panel de Git muestra lo preparado y lo que no, deja preparar y quitar archivos, ver su diff y confirmar`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-51 de AgentForge V2: «Panel de Git: cambios y commit».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-51-git-panel-cambios.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-18, OC-50. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-51-git-panel-cambios.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-51: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-51 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
