# Fase 79. GitHub: tablero y empezar desde un issue

| | |
|---|---|
| Tarea del tracker | `OC-79` |
| Función | Fila 41 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-79-github-tablero` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-79` |
| Depende de | OC-03 (Cola de mensajes: interfaz), OC-78 (GitHub: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El tablero de GitHub en el lienzo: las dos listas del proyecto, un filtro, la vista previa de lo elegido y un botón que pone ese issue en el compositor, como dato, para empezar una conversación sobre él. Leer y escribir en GitHub sigue fuera: esta fase solo lee y prepara el mensaje.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-03` (Cola de mensajes: interfaz, `docs/plan/openchamber/fase-03-cola-interfaz.md`); `OC-78` (GitHub: núcleo, `docs/plan/openchamber/fase-78-github-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/ViewerPanels.tsx` | La cabecera de panel de 40 px y `RootSelect` (no se usa aquí, pero sí el estilo) |
| `ui/src/App.tsx` | `openPanel`, `renderPanel`, `toolbarActions` y `paletteCommands` |
| `ui/src/layout.ts`, `ui/src/Canvas.tsx` | `PanelKind` y `KIND_ICON` |
| `ui/src/composerBus.ts` | `insertIntoComposer` (fase OC-03) |
| `ui/src/markdown.ts` | `IncrementalMarkdown` para el cuerpo del issue |
| `ui/src/generated/ItemGitHub.ts`, `DetalleGitHub.ts`, `RepositorioGitHub.ts` | Los tipos de OC-77 y OC-78 |
| `ui/src/ui/` | `Button`, `IconButton`, `Segmented`, `TextInput`, `ScrollArea`, `useToast` |
| `docs/design-system.md` | Cómo se ve un panel del lienzo con lista y detalle |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/sourceBoard/` | Las dos listas con su filtro |
| `packages/ui/src/components/views/PullRequestView.tsx` | La vista previa |
| `packages/ui/src/components/chat/` | Empezar una sesión desde un issue |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/github.ts`**, lógica pura:

```ts
import type { ItemGitHub } from "./generated/ItemGitHub";

/** Los que contienen `query` en el número, el título o el autor, sin mayúsculas ni acentos. */
export function filterItems(items: readonly ItemGitHub[], query: string): ItemGitHub[];
/** «Abierta», «Cerrada», «Fusionada» o el estado tal cual. */
export function stateLabel(state: string): string;
/** El bloque que va al compositor. */
export function issueDraft(repositorio: string, detalle: DetalleGitHub): string;
```

`filterItems` usa la misma normalización que `search.ts` (sin acentos ni mayúsculas) y, con `query` vacía, devuelve todos. `issueDraft` produce exactamente:

```text
<issue-de-github numero="12" repositorio="acme/widgets">
Título: La barra lateral se corta
Estado: OPEN
Autor: ana
URL: https://github.com/acme/widgets/issues/12

Se corta en 640 px.
</issue-de-github>
```

**Componente nuevo `ui/src/GithubPanel.tsx`:**

```tsx
export function GithubPanel({ conversation }: { conversation: ConversationInfo }): JSX.Element;
```

- Cabecera de 40 px: el nombre del repositorio (`data-testid="github-repo"`) o «GitHub», un `Segmented<"issues" | "pulls">` con las dos pestañas y sus números (`data-testid="github-tab"`), y `IconButton` «Actualizar».
- Estado: `tab`, `issues`, `pulls`, `repositorio`, `items`, `filtro`, `elegido: number | null`, `detalle: DetalleGitHub | null`, `problem`, `loading`, `loadingDetail`.
- Al montar y al pulsar «Actualizar», pide las dos listas en paralelo con `send({ type: "list_github", espacio: conversation.conversacion.espacio, pulls })`; guarda cada una y el `repositorio` de la primera respuesta que lo traiga. Si una falla, guarda su mensaje en `problem` y deja la otra.
- Al elegir un item, `send({ type: "read_github", espacio, pulls: tab === "pulls", numero })`; mientras llega, «Cargando…» en la vista previa.
- Cuerpo: una rejilla de dos columnas (lista 320 px y resto) que en menos de 720 px se apila.
  - **Lista**: `TextInput` con `data-testid="github-filter"` y placeholder «Filtrar por número, título o autor»; debajo, `ScrollArea` con una fila por item `data-testid="github-item"` y `data-number`: `#12`, el título en una línea, y `autor · fecha` (los 10 primeros caracteres de `actualizado`) en `text-sm text-muted-foreground`. Las pull requests llevan además «borrador» si lo son y `rama → base` en `font-mono text-sm`. La elegida se marca con `aria-selected` y fondo `bg-secondary`.
  - **Vista previa**: `data-testid="github-preview"`. Sin elegido, «Elige un issue o una pull request.»; cargando, «Cargando…»; con `problem`, su mensaje. Con `detalle`: título, `#N · autor · stateLabel(estado)`, el cuerpo con `new IncrementalMarkdown().render(cuerpo)` en un `div` con la clase `md` y el mismo comentario de escapado que el transcript, y un `Button variant="secondary"` «Copiar el enlace» que copia `url` y avisa con `useToast`.
  - **Empezar desde un issue**: solo con `tab === "issues"` y `detalle`, un `Button variant="primary"` `data-testid="github-new"` «Nueva conversación con este issue» que llama a `insertIntoComposer({ conversation: conversation.conversacion.id, text: issueDraft(repositorio, detalle) })` y avisa «El issue está en el compositor.». No envía nada.
- Sin `gh` o sin sesión: `problem` trae el mensaje del núcleo (que ya dice qué hacer) y la lista queda vacía. Sin items: «No hay issues abiertos.» o «No hay pull requests abiertas.»

**Registro del panel:**

1. `ui/src/layout.ts`: `PanelKind` gana `"github"`.
2. `ui/src/Canvas.tsx`: `KIND_ICON.github = <IconCode />` (`IconCode` ya existe; no hace falta icono nuevo).
3. `ui/src/App.tsx`: `render` pinta `<GithubPanel conversation={current} />`; `toolbarActions` gana un `IconButton` `data-testid="open-github"` con `label="GitHub"` e `IconCode`, después de «Navegador»; `paletteCommands` gana `{ id: "github", label: "Ver issues y pull requests", run: () => { showCanvas(); openPanel("github"); } }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-79 -b task/OC-79-github-tablero main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-79
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-79` en `en_curso`, con `"rama": "task/OC-79-github-tablero"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-79: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. La lógica pura

- **Archivos:** crea `ui/src/github.ts` y `ui/src/github.test.ts`.
- **Pasos:** `filterItems`, `stateLabel` e `issueDraft` con tests: el filtro ignora mayúsculas y acentos y busca en número, título y autor; con `query` vacía devuelve todos; `stateLabel` traduce los tres estados y deja pasar lo desconocido; `issueDraft` produce el bloque exacto, con el cuerpo vacío también.
- **Aceptación:** `npm --prefix ui run test -- github` en verde.
- **Verificación:** `npm --prefix ui run test -- github`

### Tarea 2. El panel y su registro

- **Archivos:** crea `ui/src/GithubPanel.tsx`; modifica `ui/src/layout.ts`, `ui/src/Canvas.tsx` y `ui/src/App.tsx`.
- **Pasos:** el componente con sus estados y el registro en los tres sitios.
- **Aceptación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test` pasan; el panel se abre desde la franja, el buscador y el menú, y conserva su sitio en el diseño.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. La prueba de la ventana

- **Archivos:** crea `e2e/tests/github.spec.js`; modifica `e2e/harness.js` (añade `AF_GH: join(target(this.perfil), "fake-gh.exe")` a `env`).
- **Pasos:** en una carpeta con Git y un remoto de GitHub:
  1. `el_tablero_enseña_las_dos_listas_y_la_vista_previa`: abre una conversación, abre GitHub, comprueba dos issues y dos pull requests en sus pestañas, elige el 12 y ve su cuerpo y sus dos comentarios en la vista previa.
  2. `un_issue_va_al_compositor_sin_enviarse`: con el issue 12 elegido, pulsa «Nueva conversación con este issue», comprueba que el campo contiene `<issue-de-github` y el título, y que no hay ningún mensaje enviado.
- **Aceptación:** los dos pasan con `powershell -File e2e\compilar.ps1` y `npx --no-install playwright test tests/github.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests/github.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-79` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-79` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Comentar, cerrar o crear issues o pull requests.
- Publicar una rama o abrir una pull request (OC-80).
- Ver los archivos, las revisiones o los checks de un pull request.
- Notificaciones de GitHub.
- Varios repositorios a la vez: el del proyecto de la conversación.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Las dos listas tardan y la ventana se queda en blanco | Se pidieron en serie o el panel no tiene estado de carga. Pídelas con `Promise.all` y enseña «Cargando…» |
| La pestaña de pull requests no trae nada | `pulls` viaja como booleano; con `false` el núcleo lista issues. Revisa el nombre del campo |
| El cuerpo se pinta como texto plano | Se usó `{detalle.cuerpo}` en vez de `IncrementalMarkdown` |
| El botón de nueva conversación no hace nada | `insertIntoComposer` guarda el texto solo si hay un compositor suscrito para esa conversación; el panel está en el lienzo de esa conversación, así que debe estarlo. Si el chat está oculto en otra pestaña, el compositor sigue montado |
| La prueba de la ventana no encuentra el repositorio | El `fake-gh` lee `.git/config`; crea el remoto con `git remote add origin https://github.com/acme/widgets.git` antes de abrir la conversación |
| `AF_GH` no está en el arnés | Añádelo a `env` de `Entorno`; sin él, el núcleo busca el `gh` real y falla |

## Definición de hecho

- Un panel «GitHub» enseña los issues y las pull requests del proyecto, con su repositorio, sus números y su estado.
- El filtro busca por número, título y autor, sin mayúsculas ni acentos.
- La vista previa enseña el cuerpo y los comentarios, y el enlace se copia.
- «Nueva conversación con este issue» deja el issue en el compositor como dato y no envía nada.
- Sin gh, sin sesión o sin remoto, se ve el mensaje del núcleo con qué hacer.
- La prueba de la ventana pasa con el `gh` falso, sin red.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-79` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-79: un panel enseña los issues y las pull requests del proyecto, con filtro y vista previa, y manda un issue al compositor`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-79` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-79: un panel enseña los issues y las pull requests del proyecto, con filtro y vista previa, y manda un issue al compositor`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-79 de AgentForge V2: «GitHub: tablero y empezar desde un issue».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-79-github-tablero.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-03, OC-78. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-79-github-tablero.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-79: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-79 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
