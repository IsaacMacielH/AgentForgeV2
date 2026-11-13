# Fase 52. Panel de Git: ramas, historial y stash

| | |
|---|---|
| Tarea del tracker | `OC-52` |
| Función | Fila 26 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-52-git-panel-ramas` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-52` |
| Depende de | OC-51 (Panel de Git: cambios y commit) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Completar el panel de Git con lo cotidiano que falta: cambiar de rama y crear una, ver el historial de la rama, y guardar y recuperar un stash. El núcleo ya lo ofrece desde OC-50.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-51` (Panel de Git: cambios y commit, `docs/plan/openchamber/fase-51-git-panel-cambios.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/GitPanel.tsx`, `ui/src/git.ts` | Lo de OC-51 |
| `ui/src/ui/Menu.tsx`, `Tabs.tsx`, `Dialog.tsx`, `Field.tsx` | Controles |
| `ui/src/when.ts` | Fechas relativas |
| `ui/src/generated/GitOp.ts`, `GitAnswer.ts`, `RamaGit.ts`, `CommitGit.ts`, `StashGit.ts` | Los tipos |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/views/git/BranchSelector.tsx` | El selector de rama, con crear |
| `packages/ui/src/components/views/git/HistorySection.tsx`, `HistoryCommitRow.tsx` | La lista de commits |
| `packages/ui/src/components/views/git/StashDialog.tsx`, `StashesDialog.tsx` | Guardar y recuperar |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/git.ts`**, añadidos:

```ts
import type { RamaGit } from "./generated/RamaGit";
/** Las ramas locales, la actual primero y el resto por nombre. */
export function localBranches(ramas: readonly RamaGit[]): RamaGit[];
/** Lo mismo que valida el núcleo para una rama nueva. */
export function validBranchName(name: string): boolean;
/** Por qué no se puede crear esa rama, o `null`: nombre no válido o ya existe. */
export function newBranchProblem(name: string, ramas: readonly RamaGit[]): string | null;
/** Los 7 primeros caracteres de un hash. */
export function shortHash(hash: string): string;
```

Si `ui/src/worktrees.ts` (fase OC-37) ya exporta `validBranchName`, impórtalo de allí en lugar de duplicarlo.

**`ui/src/GitPanel.tsx`:**

1. **Pestañas** bajo la barra: «Cambios» (lo de OC-51, sin tocar) e «Historial» (`data-testid="git-tab-history"`).
2. **Selector de rama:** `git-branch` pasa a ser un botón que abre un `Menu` con las `localBranches` (la actual marcada) y, al final, «Nueva rama…» y «Stashes…». Al abrirlo pide `branches`. Elegir una rama llama a `switch`; si el núcleo devuelve error (cambios que chocan), se muestra en `git-error` y no cambia nada.
3. **Nueva rama:** un `Dialog` con un `Field` (`git-new-branch`), validado con `newBranchProblem` al escribir, el texto «Se crea desde donde estás y cambias a ella.» y «Crear» (`git-create-branch`), que llama a `create_branch`.
4. **Historial:** pide `log` con `limite: 50` al abrir la pestaña. Una fila por commit (`data-testid="git-commit-row"`): asunto, `shortHash` en `font-mono`, autor y fecha relativa. Al final, si la última página trajo 50, un botón «Cargar más» que pide con `saltar` igual a los ya cargados. Vacío: «Todavía no hay commits.»
5. **Stashes:** un `Dialog` (`data-testid="git-stashes"`) con: un `Field` «Mensaje» y `Button` «Guardar los cambios actuales» (`git-stash-push`; deshabilitado si no hay cambios), y la lista de stashes, cada uno con su mensaje y un `Button variant="secondary"` «Recuperar» (`git-stash-pop`). Texto fijo: «Guardar deja la carpeta limpia y aparta también los archivos nuevos. Recuperar los devuelve y quita el stash de la lista.»
6. Tras cambiar de rama, crear una, guardar o recuperar un stash: vuelve a pedir `status` y, si la pestaña es Historial, `log`.
7. Todo lo que escribe va deshabilitado con un turno en curso, como en OC-51.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-52 -b task/OC-52-git-panel-ramas main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-52
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-52` en `en_curso`, con `"rama": "task/OC-52-git-panel-ramas"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-52: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** `ui/src/git.ts`, `ui/src/git.test.ts`.
- **Pasos:** las cuatro funciones y sus tests.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- git`

### Tarea 2. Ramas

- **Archivos:** `ui/src/GitPanel.tsx`.
- **Pasos:** puntos 2, 3 y 6.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Historial y stash

- **Archivos:** `ui/src/GitPanel.tsx`.
- **Pasos:** puntos 1, 4, 5 y 7.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** añade a `e2e/tests/git.spec.js`.
- **Pasos:**
  1. «se crea una rama y se vuelve»: abre el menú de rama, «Nueva rama…», `tarea/x`, crear; `git-branch` muestra `tarea/x`; por el menú se vuelve a la rama inicial.
  2. «el historial lista los commits»: en la pestaña Historial hay al menos un `git-commit-row` con el asunto del commit inicial.
  3. «un stash guarda y recupera»: con `nuevo.txt` sin seguir, «Stashes…», guardar; el panel dice «No hay cambios.»; recuperar; `nuevo.txt` vuelve a «Sin preparar».
- **Aceptación:** las tres pasan junto con las de OC-51.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\git.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-52` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Ver el diff de un commit del historial.
- Borrar o renombrar ramas; cambiar a una rama remota.
- Descartar un stash sin recuperarlo.
- `push`, `pull`, `merge`, `rebase`.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Cambiar de rama con cambios da un error largo en inglés | Es el mensaje de Git, y es lo decidido: se muestra tal cual |
| «Cargar más» repite commits | `saltar` debe ser el número de commits ya cargados |
| El menú de rama muestra las remotas | `localBranches` las filtra |

## Definición de hecho

- El panel cambia de rama, crea ramas, lista el historial por páginas y guarda y recupera stashes.
- Los errores de Git se muestran sin forzar nada.
- `git.test.ts` y las pruebas de `git.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-52` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-52: el panel de Git cambia y crea ramas, lista el historial y guarda y recupera un stash`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-52 de AgentForge V2: «Panel de Git: ramas, historial y stash».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-52-git-panel-ramas.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-51. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-52-git-panel-ramas.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-52: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-52 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
