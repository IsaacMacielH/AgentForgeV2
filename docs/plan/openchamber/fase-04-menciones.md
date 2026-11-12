# Fase 04. Selector en línea del compositor y menciones de archivos

| | |
|---|---|
| Tarea del tracker | `OC-04` |
| Función | Fila 3 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-04-menciones` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-04` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Escribir `@` en el compositor abre una lista de archivos de las carpetas de la conversación, filtrada por lo que se sigue escribiendo; elegir uno inserta su ruta. Deja hecho el selector en línea que reutilizan los comandos `/`, los snippets `#` y las skills `$`.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | El `textarea` (`ref={input}`), su `onChange` y su `onKeyDown` |
| `ui/src/search.ts` | Cómo se construye el índice de archivos con `list_dir` (busca `list_dir`) y la función de coincidencia difusa del modo Archivos |
| `ui/src/SearchPalette.tsx` | Cómo usa ese índice y cómo pinta una lista con `aria-activedescendant` |
| `ui/src/ui/Menu.tsx`, `ui/src/ui/position.ts` | Cómo se coloca algo flotante (`floating`, `data-side`, `data-placed`) |
| `ui/src/generated/Raiz.ts` | Los campos de una carpeta de la conversación |
| `docs/design-system.md` | Apartados «Movimiento» y «Accesibilidad» |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/FileMentionAutocomplete.tsx` | La lista que se abre con `@` |
| `packages/ui/src/components/chat/fileMentionResults.ts` | Qué resultados se ofrecen y en qué orden |
| `packages/docs/content/docs/chat-input.mdx` | «A symbol only counts at the start of a word»: `a@b` no abre nada |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Decisión:** una mención **inserta la ruta en el texto**; no añade un adjunto. El agente lee el archivo con sus propias herramientas, que es más barato que mandarle el contenido. Si el archivo está en una carpeta de la conversación que no es la primera, se inserta su ruta absoluta, y el núcleo ya trata una ruta absoluta del mensaje según Q22.

**Archivo nuevo `ui/src/triggers.ts`**, lógica pura para todos los selectores:

```ts
export type TriggerChar = "@" | "/" | "#" | "$";
/** Un disparador activo: su carácter, dónde empieza en el texto y lo escrito detrás. */
export type Trigger = { char: TriggerChar; start: number; query: string };
/** El disparador bajo el cursor, o `null`. */
export function findTrigger(text: string, caret: number, enabled: readonly TriggerChar[]): Trigger | null;
/** Sustituye el disparador por `replacement` seguido de un espacio. Devuelve el texto y dónde queda el cursor. */
export function applyTrigger(text: string, trigger: Trigger, caret: number, replacement: string): { text: string; caret: number };
```

Reglas de `findTrigger`:

1. Retrocede desde `caret` mientras no haya espacio, tabulador ni salto de línea. Ese tramo es la «palabra».
2. La palabra debe empezar en la posición 0 o justo después de un espacio, tabulador o salto de línea.
3. Su primer carácter debe estar en `enabled`. El resto es `query`.
4. `/` solo cuenta si la palabra empieza en la posición 0 del texto.
5. Si `query` contiene otro carácter disparador o mide más de 64 caracteres, devuelve `null`.
6. Con selección no vacía no hay disparador (lo comprueba quien llama).

**Archivo nuevo `ui/src/InlinePicker.tsx`**, el componente visual, sin saber qué lista pinta:

```ts
export type PickerItem = { id: string; label: string; detail?: string; icon?: ReactNode };
export function InlinePicker(props: {
  /** El elemento sobre el que se coloca: el marco del compositor. */
  anchorRef: RefObject<HTMLElement | null>;
  /** Para `aria-controls` del campo. */
  id: string;
  /** Nombre accesible de la lista: «Archivos», «Comandos»… */
  label: string;
  items: PickerItem[];
  active: number;
  onActive: (index: number) => void;
  onPick: (item: PickerItem) => void;
  /** Lo que se ve sin resultados. */
  emptyText: string;
  /** Mientras se cargan los resultados. */
  loading?: boolean;
}): JSX.Element;
```

- Se pinta **encima** del compositor, alineado a su borde izquierdo, con el ancho del compositor hasta un máximo de 480 px. Usa la clase `floating` y la superficie de menú del tema (las mismas clases que `Menu.tsx`).
- `role="listbox"`, cada fila `role="option"` con `id={`${id}-${index}`}`, `aria-selected` en la activa. Filas de 32 px: icono, `label` en `text-base` y `detail` en `text-sm text-muted-foreground` truncado a la derecha.
- Como mucho 8 filas visibles; el resto con `ScrollArea`. La fila activa se mantiene a la vista (`scrollIntoView({ block: "nearest" })`).
- **El foco no sale del `textarea`.** El componente no escucha el teclado: lo hace el compositor.
- `data-testid="inline-picker"` y, en cada fila, `data-testid="inline-option"`.

**Archivo nuevo `ui/src/mentions.ts`:**

```ts
import type { Raiz } from "./generated/Raiz";
/** Lo que se inserta al elegir un archivo. */
export function mentionText(roots: readonly Raiz[], root: string, path: string): string;
```

- Si `root` es la primera raíz: `@` + la ruta relativa con `/`.
- Si es otra: `@` + la ruta absoluta de Windows (la de la raíz, `\`, y la relativa con `\`).
- Si el resultado contiene un espacio, va entre comillas dobles tras la arroba: `@"docs/mi nota.md"`.

**Índice de archivos:** el modo Archivos del buscador ya construye uno en `search.ts`. **Reutilízalo, no lo dupliques.** Ya exporta lo que hace falta: `indexFiles`, `searchFiles`, `FileEntry`, `IndexRoot` y `ListFolder`. `SearchPalette.tsx` enseña cómo se llama a `indexFiles` con `list_dir`. Añade en `mentions.ts`:

```ts
/** El índice de una conversación, construido la primera vez y guardado 60 s. */
export function fileIndexFor(conversation: ConversationInfo): Promise<FileEntry[]>;   // FileEntry: el tipo que ya use search.ts
/** Los 20 mejores para `query`; con `query` vacía, los 20 primeros por orden alfabético. */
export function rankMentions(index: readonly FileEntry[], query: string): FileEntry[];
```

La caché es un `Map` a nivel de módulo con clave `id de la conversación + rutas de sus raíces`.

**Cambios en `Composer`:**

1. Estado `picker: { trigger: Trigger; items: PickerItem[]; active: number; loading: boolean } | null`.
2. Tras cada `onChange` y cada `onSelect` del `textarea`, calcula `findTrigger(value, selectionStart, ["@"])` (solo si `selectionStart === selectionEnd`). Con disparador `@`: abre el selector, pide `fileIndexFor` y rellena `items` con `rankMentions`. Sin disparador: cierra.
3. En `onKeyDown`, **antes** de todo lo demás y solo si el selector está abierto: `ArrowDown` y `ArrowUp` mueven `active` (con vuelta); `Enter` y `Tab` eligen (`preventDefault`); `Escape` cierra sin tocar el texto (`preventDefault` y `stopPropagation`).
4. Elegir: `applyTrigger(text, trigger, caret, mentionText(...).slice(1))` precedido de la arroba ya escrita, pon el texto, coloca el cursor con `setSelectionRange` en un `requestAnimationFrame` y cierra.
5. El `textarea` lleva `aria-controls`, `aria-expanded` y `aria-activedescendant` mientras el selector está abierto.
6. La lista de disparadores activos es una constante `TRIGGERS: TriggerChar[] = ["@"]` al principio del archivo: las fases de comandos, snippets y skills le añaden el suyo.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-04 -b task/OC-04-menciones main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-04
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-04` en `en_curso`, con `"rama": "task/OC-04-menciones"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-04: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Detectar el disparador

- **Archivos:** crea `ui/src/triggers.ts` y `ui/src/triggers.test.ts`.
- **Pasos:** escribe las dos funciones y tests para: `@` al principio; `hola @sr` (consulta `sr`); `correo a@b.com` (nada); `@` tras un salto de línea; `/rev` en la posición 0; `x /rev` (nada); `a/b` (nada); `$5` con `enabled` sin `$` (nada); consulta de 65 caracteres (nada); `applyTrigger` en medio de un texto conserva lo de detrás y deja el cursor tras el espacio.
- **Aceptación:** al menos 12 casos, todos en verde.
- **Verificación:** `npm --prefix ui run test -- triggers`

### Tarea 2. El selector visual

- **Archivos:** crea `ui/src/InlinePicker.tsx`.
- **Pasos:** escribe el componente del diseño. Mira cómo `Menu.tsx` se coloca y sale (`floating`, `useLeave`) y haz lo mismo.
- **Aceptación:** `typecheck` pasa; sin colores literales.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Qué archivos y qué texto

- **Archivos:** crea `ui/src/mentions.ts` y `ui/src/mentions.test.ts`.
- **Pasos:** escribe `mentionText`, `fileIndexFor` y `rankMentions`. Tests de `mentionText` (primera raíz, otra raíz, ruta con espacio) y de `rankMentions` (vacía, coincidencia por nombre antes que por carpeta, tope de 20).
- **Aceptación:** tests en verde y los de `search.test.ts` intactos.
- **Verificación:** `npm --prefix ui run test -- mentions search`

### Tarea 4. Conectar en el compositor

- **Archivos:** `ui/src/Composer.tsx`.
- **Pasos:** aplica «Cambios en `Composer`», puntos 1 a 6. El `ref` del marco para `anchorRef` es el del `<form data-testid="composer">`.
- **Aceptación:** `typecheck` y Vitest pasan. Con el selector cerrado, el teclado del compositor se comporta exactamente como antes.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana

- **Archivos:** crea `e2e/tests/menciones.spec.js`.
- **Pasos:** antes de abrir la ventana, crea en `entorno.carpeta` los archivos `notas.md` y `src/indice.ts` (como hace `buscar.spec.js`). Tests:
  1. «la arroba ofrece los archivos y Enter inserta la ruta»: abre conversación, escribe `mira @ind`, espera una `inline-option` con `indice.ts`, pulsa Enter, y `composer-input` vale `mira @src/indice.ts ` (con el espacio final).
  2. «Escape cierra sin tocar el texto»: escribe `@no`, pulsa Escape, el selector desaparece y el campo sigue valiendo `@no`.
  3. «un correo no abre nada»: escribe `yo@ejemplo.com` y el selector no aparece.
- **Aceptación:** los tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\menciones.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-04` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Mencionar agentes (`@build`) o conversaciones.
- Añadir el archivo como adjunto.
- Los disparadores `/`, `#` y `$`: son otras fases; aquí solo se deja `TRIGGERS` preparado.
- Cambiar el núcleo o el buscador `Ctrl+K`.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Enter envía el mensaje en vez de elegir | La rama del selector no va antes que la de `Enter`, o falta `preventDefault` |
| Escape cierra también un diálogo o el panel | Falta `stopPropagation` |
| El cursor salta al final tras elegir | `setSelectionRange` se llama antes de que React pinte: hazlo en `requestAnimationFrame` |
| El selector tarda en un repositorio grande | El índice tiene los límites del buscador (5000 archivos, profundidad 8). No los cambies: muestra `loading` mientras llega |
| La lista queda tapada por el transcript | Le falta la capa de los menús: usa las mismas clases de superficie y de capa que `Menu.tsx` |

## Definición de hecho

- `@` al principio de una palabra abre la lista; en medio de una palabra, no.
- Flechas, Enter, Tab y Escape funcionan sin sacar el foco del campo.
- La ruta insertada es relativa en la primera carpeta y absoluta en las demás.
- `triggers.test.ts`, `mentions.test.ts` y `menciones.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-04` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-04: al escribir @ en el compositor se elige un archivo de las carpetas de la conversación`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-04 de AgentForge V2: «Selector en línea del compositor y menciones de archivos».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-04-menciones.md

Reglas:
- Sigue las tareas de fase-04-menciones.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-04: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-04 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
