# Fase 11. Acciones de proyecto: Ajustes y lanzador

| | |
|---|---|
| Tarea del tracker | `OC-11` |
| Función | Fila 6 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-11-acciones-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-11` |
| Depende de | OC-10 (Acciones de proyecto: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El usuario define las acciones de cada proyecto en Ajustes y las lanza, o las detiene, desde un botón de la cabecera de la conversación y desde el buscador `Ctrl+K`. Al lanzar una, su terminal se abre como panel.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-10` (Acciones de proyecto: núcleo, `docs/plan/openchamber/fase-10-acciones-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/App.tsx` | `openPanel`, `openTerminal` (cómo se abre el panel de una terminal recién creada), `closeTerminalOf`, `paletteCommands`, y los botones de la cabecera de la conversación (busca `label="Abrir en la terminal de la CLI"`) |
| `ui/src/Settings.tsx` | La lista de secciones y cómo se monta una (`RolesSettings`) |
| `ui/src/RolesSettings.tsx` | Lista con diálogo de edición |
| `ui/src/ui/Menu.tsx` | `MenuItem`: acciones, separadores, rótulos |
| `ui/src/projects.ts` | `Project` y `projectsOf` |
| `ui/src/generated/AccionProyecto.ts`, `TerminalInfo.ts` | Lo que dejó OC-10 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/sections/projects/ProjectActionsTab.tsx` | Lista de acciones del proyecto en Ajustes |
| `packages/ui/src/components/sections/projects/ProjectActionEditorDialog.tsx` | El diálogo de una acción |
| `packages/docs/content/docs/project-actions.mdx`, «Run an action» | Pulsar lanza; pulsar otra vez detiene; también desde la paleta («Run: dev», «Stop: dev») |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/actions.ts`**, lógica pura:

```ts
import type { AccionProyecto } from "./generated/AccionProyecto";
import type { TerminalInfo } from "./generated/TerminalInfo";

/** La terminal en marcha de esa acción en ese proyecto, si la hay. */
export function runningAction(terminals: readonly TerminalInfo[], espacio: string, accion: string): TerminalInfo | undefined;
/** Por qué no vale, o `null` si vale. Mismas reglas que el núcleo: nombre de 1 a 40, comando de 1 a 2000 y en una línea. */
export function actionProblem(accion: Pick<AccionProyecto, "nombre" | "comando">): string | null;
/** La lista con una acción añadida o sustituida (por id; una nueva lleva id ""). */
export function upsertAction(list: readonly AccionProyecto[], accion: AccionProyecto): AccionProyecto[];
/** La lista sin esa acción. */
export function removeAction(list: readonly AccionProyecto[], id: string): AccionProyecto[];
```

**Componente nuevo `ui/src/ProjectSettings.tsx`:**

```ts
export function ProjectSettings(props: {
  espacios: Espacio[];
  /** El proyecto de la conversación abierta: es el que sale elegido. */
  current: string | null;
}): JSX.Element;
```

- Arriba, un `Select` de proyecto (`data-testid="project-select"`). Sin proyectos: «Abre una carpeta para tener un proyecto.»
- Un `Group` «Acciones» con una fila por acción: nombre, el comando en `font-mono text-sm text-muted-foreground` truncado, y `IconButton` «Editar» y «Borrar».
- Botón «Nueva acción» (`data-testid="action-new"`). El `Dialog` tiene `Field` Nombre (`data-testid="action-name"`), `Field` Comando (`data-testid="action-command"`, `font-mono`, con la ayuda «Se escribe en una terminal de PowerShell, en la carpeta de la conversación.») y un `Switch` «Abrir en el navegador la dirección que imprima». «Guardar» (`data-testid="action-save"`) valida con `actionProblem` y llama a `set_project_actions` con la lista completa (`upsertAction`).
- Borrar llama a `set_project_actions` con `removeAction`. No pide confirmación.

**`ui/src/Settings.tsx`:** sección nueva `{ id: "proyectos", label: "Proyectos", description: "Las acciones de cada proyecto: comandos que lanzas con un clic." }`, después de «Roles».

**`ui/src/App.tsx`:**

1. Función `runAction(accion: AccionProyecto)`: `send({ type: "run_project_action", espacio, accion: accion.id, cwd: <primera raíz de la conversación>, ...guessTerminalSize() })`; si responde `terminal`, `openPanel("terminal", result.info.id)`. Usa `run` (el envoltorio que ya muestra los errores), como `openTerminal`.
2. Función `stopAction(terminal: TerminalInfo)`: lo mismo que cerrar esa terminal (`closeTui` ya resuelve panel y orden).
3. En la cabecera de la conversación, junto a los demás botones y **solo si el proyecto tiene acciones**: un `IconButton` «Acciones del proyecto» (`data-testid="actions-button"`, icono `IconBolt`, receta R10 para añadirlo con el símbolo `bolt`) que abre un `Menu` con una fila por acción. Fila en reposo: el nombre y el icono de lanzar. Fila en marcha: «Detener {nombre}». Al final, un separador y «Configurar acciones…», que abre Ajustes en `proyectos`.
4. En `paletteCommands`, por cada acción del proyecto actual: `{ id: "action-<id>", label: "Ejecutar: <nombre>" }` o, si está en marcha, `"Detener: <nombre>"`. Y siempre `{ id: "actions-settings", label: "Configurar acciones del proyecto" }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-11 -b task/OC-11-acciones-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-11
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-11` en `en_curso`, con `"rama": "task/OC-11-acciones-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-11: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** crea `ui/src/actions.ts` y `ui/src/actions.test.ts`.
- **Pasos:** escribe las cuatro funciones y sus tests: `runningAction` ignora terminales terminadas y de otro proyecto; `actionProblem` para cada regla; `upsertAction` añade y sustituye; `removeAction`.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- actions`

### Tarea 2. Ajustes

- **Archivos:** crea `ui/src/ProjectSettings.tsx`; modifica `ui/src/Settings.tsx`.
- **Pasos:** escribe el componente y la sección.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Lanzar y detener

- **Archivos:** `ui/src/App.tsx`, y `ui/scripts/icons.mjs` con `ui/src/icons/index.tsx` si añades el icono.
- **Pasos:** aplica los cuatro puntos de «`ui/src/App.tsx`».
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/acciones.spec.js`.
- **Pasos:**
  1. «una acción creada en Ajustes se lanza desde la cabecera»: abre una conversación, `openSettings(page, "proyectos")`, crea `Saludo` con comando `echo hola-accion`, cierra Ajustes, pulsa `actions-button`, elige `Saludo`; se abre un panel de terminal cuyo contenido muestra `hola-accion`.
  2. «en marcha, el menú ofrece detenerla»: con la acción en marcha, el menú muestra «Detener Saludo»; al elegirla, el panel de la terminal se cierra.
  3. «sin acciones no hay botón»: en un entorno nuevo, `actions-button` no existe.
- **Aceptación:** los tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\acciones.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-11` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Abrir en el navegador la dirección que imprime la acción: el interruptor se guarda aquí, pero quien actúa es OC-12.
- Un atajo de teclado para la última acción.
- Reordenar acciones arrastrando.
- Acciones compartidas en el repositorio.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El panel de la terminal no se abre | Falta `openPanel("terminal", id)` tras la respuesta |
| La prueba 1 no encuentra el texto en la terminal | xterm pinta en un lienzo con WebGL: lee el contenido como lo hacen las pruebas de terminal de `e2e/tests/lienzo.spec.js` |
| No hay red para generar el icono | Usa un icono que ya exista (`IconComputer`) y dilo en la nota del tracker |
| «Detener» cierra la terminal pero el panel queda vacío | Usa el mismo camino que `closeTui`, que quita también el panel |

## Definición de hecho

- Las acciones se crean, editan y borran en Ajustes → Proyectos.
- Con acciones, la cabecera tiene su botón; lanzar abre la terminal; estando en marcha, el menú la detiene.
- El buscador ofrece «Ejecutar» y «Detener» por acción.
- `actions.test.ts` y `acciones.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-11` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-11: las acciones de proyecto se editan en Ajustes y se lanzan desde la cabecera y el buscador`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-11 de AgentForge V2: «Acciones de proyecto: Ajustes y lanzador».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-11-acciones-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-10. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-11-acciones-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-11: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-11 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
