# Fase 37. Worktrees: crear y ver

| | |
|---|---|
| Tarea del tracker | `OC-37` |
| Función | Fila 21 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-37-worktrees-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-37` |
| Depende de | OC-36 (Worktrees: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El diálogo «Nuevo worktree» (rama nueva o existente, rama base, comandos de preparación), los worktrees colgando de su proyecto en la barra lateral, y la opción de quitarlos con confirmación si tienen cambios.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-36` (Worktrees: núcleo, `docs/plan/openchamber/fase-36-worktrees-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/projects.ts` | `Project` y `projectsOf` |
| `ui/src/Sidebar.tsx` | La fila de un proyecto (su `+` al pasar el ratón y su menú) y cómo se pintan sus conversaciones |
| `ui/src/sidebarView.ts` | Agrupar por proyecto |
| `ui/src/App.tsx` | `newConversation`, `select`, `paletteCommands`, `guessTerminalSize` |
| `ui/src/ui/Dialog.tsx`, `Segmented.tsx`, `Select.tsx`, `Field.tsx` | Controles |
| `ui/src/generated/Espacio.ts`, `RamaGit.ts`, `WorktreeGit.ts` | Lo que dejaron OC-35 y OC-36 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/session/NewWorktreeDialog.tsx`, `NewWorktreeBranchPicker.tsx` | El diálogo y el selector de rama |
| `packages/ui/src/components/session/sidebar/works/WorktreeWorkRow.tsx` | Un worktree es una fila bajo su proyecto, con sus sesiones debajo |
| `packages/docs/content/docs/sidebar.mdx` | «A worktree is one row under its project» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/projects.ts`:**

- `Project` gana `worktrees: Project[]` y `branch: string | null`.
- `projectsOf` deja de listar como proyecto suelto un espacio con `worktree_de`: lo mete en `worktrees` de su principal. Un worktree `retirado` no se lista, salvo que tenga alguna conversación sin archivar. Un worktree cuyo principal ya no existe se lista como proyecto normal.

**Archivo nuevo `ui/src/worktrees.ts`**, lógica pura:

```ts
import type { RamaGit } from "./generated/RamaGit";
import type { WorktreeGit } from "./generated/WorktreeGit";

/** Lo mismo que valida el núcleo para una rama nueva. */
export function validBranchName(name: string): boolean;
/** Las ramas locales que se pueden abrir en un worktree: las que no están ya en uno. */
export function freeBranches(ramas: readonly RamaGit[], worktrees: readonly WorktreeGit[]): RamaGit[];
/** La base que sale elegida: `origin/main`, `origin/master`, `main`, `master` o la actual, por ese orden; `null` si no hay ramas. */
export function defaultBase(ramas: readonly RamaGit[]): string | null;
/** Por qué no se puede crear, o `null`. */
export function worktreeProblem(form: { nueva: boolean; rama: string }, ramas: readonly RamaGit[], worktrees: readonly WorktreeGit[]): string | null;
/** Los comandos de un texto de varias líneas: una por línea, sin vacías. */
export function parseSetup(text: string): string[];
```

**Componente nuevo `ui/src/NewWorktreeDialog.tsx`:**

```ts
export function NewWorktreeDialog(props: {
  project: Project;
  /** Los comandos de preparación guardados del proyecto. */
  setup: string[];
  onCreated: (conversation: string) => void;
  onClose: () => void;
}): JSX.Element;
```

- Al abrirse pide `list_branches`. Mientras carga, «Leyendo las ramas…». Si falla (sin Git), muestra el mensaje y solo «Cerrar».
- `Segmented` «Rama nueva | Rama existente» (`worktree-kind`).
- Rama nueva: `Field` «Nombre de la rama» (`worktree-branch`, validado con `validBranchName` al escribir) y `Select` «Basada en» (`worktree-base`) con todas las ramas, `defaultBase` elegida.
- Rama existente: `Select` (`worktree-existing`) con `freeBranches`. Sin ninguna: «No hay ramas libres: todas están abiertas en alguna carpeta.»
- Un desplegable «Comandos de preparación» (cerrado por defecto): un `textarea` (`worktree-setup`) con un comando por línea y la ayuda «Se ejecutan en una terminal del worktree nada más crearlo. Por ejemplo, `npm ci`. Se guardan para este proyecto.»
- Texto fijo: «Se crea en una carpeta aparte, junto al proyecto, sin los cambios que tengas sin confirmar.»
- «Crear» (`worktree-create`): deshabilitado mientras `worktreeProblem` no sea `null`. Si el texto de preparación cambió, llama primero a `set_worktree_setup`. Después `create_worktree` con `...guessTerminalSize()`. Con error lo muestra y no cierra; si va bien, `onCreated(id)`.

**`ui/src/Sidebar.tsx`:**

- En la fila de un proyecto con Git, al pasar el ratón, junto al `+`: `IconButton` «Nuevo worktree» (`data-testid="new-worktree"`, icono `IconBranch`, símbolo `account_tree`).
- Bajo las conversaciones propias del proyecto, una fila por worktree (`data-testid="worktree-row"`): icono de rama, el nombre de la rama, plegable, con sus conversaciones debajo (pintadas como las demás) y su propio `+` para otra conversación en él.
- Menú de la fila del worktree: «Nueva conversación» y «Quitar worktree…» (`data-testid="worktree-remove"`).
- «Quitar worktree…» abre un `Dialog`: «Se borra la carpeta del worktree. Su rama y sus conversaciones (archivadas) se conservan.» Llama a `remove_worktree` con `forzar: false`. Si el núcleo responde «Este worktree tiene cambios sin confirmar.», el diálogo cambia a «Tiene cambios sin confirmar que se perderán.» con un botón `destructive` «Quitar de todos modos», que repite con `forzar: true`.

**`ui/src/App.tsx`:** estado `worktreeFor: string | null` (el proyecto del diálogo); `onCreated` selecciona la conversación. Comando del buscador `{ id: "new-worktree", label: "Nuevo worktree en este proyecto" }` cuando el proyecto de la conversación abierta tiene Git y no es él mismo un worktree.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-37 -b task/OC-37-worktrees-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-37
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-37` en `en_curso`, con `"rama": "task/OC-37-worktrees-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-37: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** `ui/src/projects.ts`, `ui/src/projects.test.ts`, crea `ui/src/worktrees.ts` y `ui/src/worktrees.test.ts`.
- **Pasos:** `projectsOf` con sus casos (worktree bajo su principal; retirado sin conversaciones no sale; huérfano sale suelto) y las cinco funciones nuevas con tests de cada una.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- projects worktrees`

### Tarea 2. El diálogo

- **Archivos:** crea `ui/src/NewWorktreeDialog.tsx`.
- **Pasos:** el componente del diseño.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. La barra lateral

- **Archivos:** `ui/src/Sidebar.tsx`, `ui/src/sidebarView.ts`, `ui/src/App.tsx`, y los de iconos si añades `IconBranch`.
- **Pasos:** el botón, las filas de worktree, el menú, el diálogo de quitar y el comando del buscador.
- **Aceptación:** `typecheck` y Vitest pasan; `barra-lateral.spec.js` y `nueva-conversacion.spec.js` siguen pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/worktrees.spec.js`.
- **Pasos:** prepara `entorno.carpeta` como repositorio con un commit (como `raices.spec.js`).
  1. «un worktree se crea desde el proyecto»: pulsa `new-worktree`, escribe `tarea/uno`, `worktree-create`; aparece una `worktree-row` con `tarea/uno` bajo el proyecto y se abre su conversación.
  2. «un nombre inválido no deja crear»: con `mal nombre`, `worktree-create` está deshabilitado.
  3. «quitar un worktree con cambios pide confirmación»: en Acceso total envía `edit a.txt` en el worktree; «Quitar worktree…» muestra primero el diálogo normal y, al confirmar, el de cambios sin confirmar; «Quitar de todos modos» hace desaparecer la `worktree-row`.
- **Aceptación:** las tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\worktrees.spec.js tests\barra-lateral.spec.js tests\nueva-conversacion.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-37` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Integrar los commits de un worktree (OC-38).
- Crear un worktree al empezar una conversación nueva desde el compositor.
- Renombrar un worktree o cambiar su rama.
- Restaurar un worktree quitado.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El worktree aparece dos veces, suelto y bajo su proyecto | `projectsOf` no filtra los que tienen `worktree_de` |
| El `Select` de base sale vacío en un repositorio sin remoto | `defaultBase` debe acabar cayendo en la rama actual |
| La prueba 3 no ve el segundo diálogo | El mensaje del núcleo se compara con el texto exacto del diseño de OC-36 |
| No hay red para el icono | Usa `IconHub` y dilo en la nota del tracker |

## Definición de hecho

- El diálogo crea un worktree sobre rama nueva o existente y guarda los comandos de preparación.
- Los worktrees cuelgan de su proyecto en la barra lateral, con sus conversaciones.
- Quitar pide confirmación y, con cambios, una segunda.
- Los tests de Vitest y `worktrees.spec.js` pasan, y las pruebas de la barra lateral no se rompen.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-37` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-37: un diálogo crea un worktree y la barra lateral los muestra bajo su proyecto, con quitar`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-37 de AgentForge V2: «Worktrees: crear y ver».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-37-worktrees-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-36. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-37-worktrees-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-37: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-37 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
