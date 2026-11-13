# Fase 18. Cambios con números de línea y comentarios

| | |
|---|---|
| Tarea del tracker | `OC-18` |
| Función | Fila 13 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-18-cambios-comentarios` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-18` |
| Depende de | OC-03 (Cola de mensajes: interfaz) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El panel de cambios pasa de un texto plano a una vista por archivo, con números de línea. Al pulsar un número (o un rango) se escribe un comentario que va al compositor con el archivo, las líneas y el texto citado. Es lo que convierte el visor en una herramienta de revisión.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-03` (Cola de mensajes: interfaz, `docs/plan/openchamber/fase-03-cola-interfaz.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/ViewerPanels.tsx` | `DiffPanel` entero: cómo pide `get_diff`, cómo pinta las líneas con `lineClass`, `RootSelect` |
| `ui/src/composerBus.ts` | `insertIntoComposer` (fase OC-03) |
| `crates/af-engine/src/viewer.rs` | `run_diff`: qué texto devuelve `GetDiff` (un diff unificado de Git, hasta 1 MB) |
| `ui/src/ui/ScrollArea.tsx` | Zona con desplazamiento |
| `docs/design-system.md` | Tipografía de código y colores de sintaxis |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/comments/useLineNumberDragSelection.ts` | Elegir líneas por su número |
| `packages/ui/src/components/comments/InlineCommentInput.tsx` | El campo de comentario bajo las líneas elegidas |
| `packages/docs/content/docs/walkthrough.mdx`, «Notes» | «Comments attach to the chat composer» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/diff.ts`**, lógica pura:

```ts
export type DiffLine = {
  kind: "add" | "del" | "ctx";
  /** Número en el archivo de antes; `null` en una línea añadida. */
  oldLine: number | null;
  /** Número en el archivo de después; `null` en una línea borrada. */
  newLine: number | null;
  text: string;
};
export type DiffHunk = { header: string; lines: DiffLine[] };
export type DiffFile = {
  /** La ruta de después; si se borró, la de antes. */
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  /** Solo con `renamed`. */
  oldPath?: string;
  binary: boolean;
  hunks: DiffHunk[];
  added: number;
  removed: number;
};
/** Lee un diff unificado de Git. Lo que no entiende lo ignora, sin lanzar. */
export function parseUnifiedDiff(text: string): DiffFile[];
```

Qué reconoce `parseUnifiedDiff`: `diff --git a/x b/y` abre un archivo; `new file mode` y `deleted file mode` dan el estado; `rename from` y `rename to`; `Binary files … differ` marca `binary`; `--- a/x` y `+++ b/y` (con `/dev/null`); `@@ -a,b +c,d @@ resto` abre un bloque e inicia los contadores en `a` y `c`; `+`, `-` y espacio son líneas; `\ No newline at end of file` se ignora. Las rutas entre comillas (con espacios o acentos) se leen sin las comillas.

**Archivo nuevo `ui/src/comments.ts`**, lógica pura:

```ts
/** Un rango de líneas elegido en un archivo. `side` dice de qué numeración son. */
export type LineRange = { path: string; side: "old" | "new"; from: number; to: number };
/** Extiende o empieza un rango: sin `shift` empieza uno de una línea; con `shift` y un rango del mismo archivo y lado, lo extiende hasta `line`. */
export function pickLine(current: LineRange | null, path: string, side: "old" | "new", line: number, shift: boolean): LineRange;
/** El texto que va al compositor. */
export function formatComment(range: LineRange, quoted: readonly string[], note: string): string;
```

Formato exacto de `formatComment` (con `from === to` dice «línea N»; las líneas citadas van con `> ` delante; si hay más de 12, se citan 12 y una línea `> …`):

```text
Sobre `src/app.ts`, líneas 12-14:
> const a = 1;
> const b = 2;
> const c = 3;
Usa una sola constante.
```

**Componente nuevo `ui/src/LineComment.tsx`**, el campo que aparece bajo el rango elegido. Lo reutiliza OC-19.

```ts
export function LineComment(props: {
  range: LineRange;
  onSubmit: (note: string) => void;
  onCancel: () => void;
}): JSX.Element;
```

- Un `textarea` de 2 líneas con `aria-label="Comentario"` y `data-testid="line-comment-input"`, que toma el foco al aparecer; `Button variant="primary"` «Añadir al mensaje» (`data-testid="line-comment-add"`, deshabilitado con el campo vacío) y `Button variant="ghost"` «Cancelar». `Ctrl+Enter` envía; `Escape` cancela.

**Componente nuevo `ui/src/DiffFileView.tsx`**, que pinta **un** archivo del diff (los puntos 2 a 6 de abajo). Lo reutilizan después el panel de Git y el recorrido de cambios, así que va en su propio archivo desde ahora:

```ts
export function DiffFileView(props: {
  file: DiffFile;
  /** Si los números de línea se pueden pulsar para comentar. */
  commentable: boolean;
  /** La conversación a cuyo compositor van los comentarios. */
  conversation: string;
}): JSX.Element;
```

Con `commentable` en `false`, los números de línea son texto y no botones, y no hay campo de comentario.

**`DiffPanel` en `ui/src/ViewerPanels.tsx`** usa un `DiffFileView` por archivo, con `commentable`:

1. Conserva la petición a `get_diff`, el selector de raíz, el aviso de «recortado» y los estados de carga, vacío y error.
2. Pinta `parseUnifiedDiff(texto)`: una sección por archivo (`data-testid="diff-file"`) con cabecera fija: flecha de plegar, ruta en `font-mono`, estado si no es `modified` («nuevo», «borrado», «renombrado desde …») y `+N −M`.
3. Un archivo con más de 400 líneas empieza plegado, con «Mostrar N líneas». Uno binario dice «Archivo binario» y no tiene líneas.
4. Cada línea es una fila de rejilla con cuatro columnas: número antiguo, número nuevo, signo y texto. Los números son botones (`data-testid="diff-line-number"`, `aria-label="Comentar la línea N"`). El fondo de línea añadida o borrada usa las mismas clases que hoy da `lineClass`.
5. Pulsar un número llama a `pickLine` (lado `new` para añadidas y contexto, `old` para borradas; `shift` según la tecla). Las filas del rango se resaltan con `bg-secondary`, y bajo la última aparece `<LineComment>`.
6. Al enviar: `insertIntoComposer({ conversation: id, text: formatComment(rango, líneasCitadas, nota) })`, se quita el rango y se muestra un `toast` «Comentario añadido al mensaje».
7. El texto de las líneas sigue siendo seleccionable y copiable.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-18 -b task/OC-18-cambios-comentarios main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-18
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-18` en `en_curso`, con `"rama": "task/OC-18-cambios-comentarios"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-18: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Leer el diff

- **Archivos:** crea `ui/src/diff.ts` y `ui/src/diff.test.ts`.
- **Pasos:** `parseUnifiedDiff` y tests con diffs de ejemplo escritos en el propio test: un archivo modificado con dos bloques (comprueba los números de cada línea); uno nuevo; uno borrado; un renombrado sin cambios; uno binario; una ruta con espacios entre comillas; texto vacío (lista vacía); basura (lista vacía, sin lanzar).
- **Aceptación:** al menos 8 tests, en verde.
- **Verificación:** `npm --prefix ui run test -- diff`

### Tarea 2. Rangos y formato

- **Archivos:** crea `ui/src/comments.ts` y `ui/src/comments.test.ts`.
- **Pasos:** las dos funciones y tests: `pickLine` sin `shift`, con `shift` hacia abajo y hacia arriba (el rango queda ordenado), con `shift` en otro archivo (empieza uno nuevo); `formatComment` de una línea, de un rango y con más de 12 líneas.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- comments`

### Tarea 3. El campo de comentario

- **Archivos:** crea `ui/src/LineComment.tsx`.
- **Pasos:** el componente del diseño.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 4. El panel de cambios

- **Archivos:** crea `ui/src/DiffFileView.tsx`; modifica `ui/src/ViewerPanels.tsx`.
- **Pasos:** escribe `DiffFileView` (puntos 2 a 6) y haz que `DiffPanel` lo use (puntos 1 y 7). No toques `FilesPanel`.
- **Aceptación:** `typecheck` y Vitest pasan; `e2e/tests/lienzo.spec.js` sigue pasando (usa el panel de cambios).
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 5. Prueba de la ventana

- **Archivos:** crea `e2e/tests/comentarios.spec.js`.
- **Pasos:** prepara `entorno.carpeta` como repositorio Git con un commit (mira cómo lo hace `e2e/tests/raices.spec.js`). Test «una línea del diff se comenta hacia el compositor»: en Acceso total, envía `edit a.txt`; al terminar abre el panel de cambios; hay un `diff-file` con `a.txt`; pulsa el primer `diff-line-number`, escribe `revisa esto` en `line-comment-input`, pulsa `line-comment-add`; `composer-input` contiene `` Sobre `a.txt` `` y `revisa esto`.
- **Aceptación:** pasa, y `lienzo.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\comentarios.spec.js tests\lienzo.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-18` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Comentar en el panel de archivos y citar una selección (OC-19).
- Resaltado de sintaxis dentro del diff.
- Vista en dos columnas.
- Guardar comentarios: van al compositor y nada más.
- Aceptar o rechazar bloques.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Los números de línea se desfasan tras el primer bloque | Los contadores se reinician con cada `@@`, a partir de sus números |
| Un diff grande congela el panel | Falta plegar por defecto los archivos de más de 400 líneas |
| `lienzo.spec.js` no encuentra el texto del diff | Buscaba el contenido en un `<pre>`: el texto sigue estando, pero dentro de las filas. Ajusta el localizador de esa prueba solo si busca por estructura, no por texto |
| Tabuladores y espacios finales se pierden | La celda de texto lleva `whitespace-pre` |

## Definición de hecho

- El panel de cambios muestra archivos plegables con números de línea antiguos y nuevos.
- Pulsar un número, o `Mayús` y otro, elige un rango y abre el campo de comentario.
- El comentario llega al compositor con el formato del diseño.
- `diff.test.ts`, `comments.test.ts` y `comentarios.spec.js` pasan, y `lienzo.spec.js` no se rompe.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-18` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-18: el panel de cambios muestra cada archivo con sus números de línea y deja comentar líneas hacia el compositor`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-18 de AgentForge V2: «Cambios con números de línea y comentarios».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-18-cambios-comentarios.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-03. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-18-cambios-comentarios.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-18: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-18 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
