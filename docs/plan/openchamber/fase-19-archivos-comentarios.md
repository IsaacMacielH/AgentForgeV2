# Fase 19. Comentarios en el panel de archivos

| | |
|---|---|
| Tarea del tracker | `OC-19` |
| Función | Fila 13 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-19-archivos-comentarios` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-19` |
| Depende de | OC-18 (Cambios con números de línea y comentarios) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Llevar al panel de archivos lo mismo que OC-18 dio al de cambios: números de línea que se pueden pulsar para comentar un rango, y un botón para citar el rango sin comentario.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-18` (Cambios con números de línea y comentarios, `docs/plan/openchamber/fase-18-cambios-comentarios.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/ViewerPanels.tsx` | `FilesPanel`: cómo lista carpetas, cómo pide `read_file` y cómo pinta el texto |
| `ui/src/comments.ts`, `ui/src/LineComment.tsx` | Lo que dejó OC-18 |
| `ui/src/composerBus.ts` | `insertIntoComposer` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/comments/FilePreviewCommentMenu.tsx` | Comentar desde la vista de un archivo |
| `packages/ui/src/lib/addSelectionToChat.ts` | Llevar un fragmento al chat |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

1. **`ui/src/comments.ts`**, función nueva:

   ```ts
   /** Cita sin comentario: la primera línea de `formatComment` y las líneas citadas, sin nota. */
   export function formatQuote(range: LineRange, quoted: readonly string[]): string;
   ```

2. **`FilesPanel`:** el texto del archivo pasa a filas de dos columnas: número de línea (botón, `data-testid="file-line-number"`, `aria-label="Comentar la línea N"`) y texto (`whitespace-pre`, `font-mono`). El resaltado de sintaxis que tuviera se conserva; si hoy no tiene, no lo añadas.
3. Pulsar un número usa `pickLine(actual, ruta, "new", n, shift)`. El rango se resalta con `bg-secondary` y bajo su última fila aparece `<LineComment>`, con un tercer botón `ghost` «Citar sin comentar» (`data-testid="line-quote"`) que se le pasa como prop opcional nueva: `onQuote?: () => void`. En `DiffPanel` no se pasa y el botón no sale.
4. Enviar comentario: `insertIntoComposer` con `formatComment`. Citar: con `formatQuote`. En ambos, quitar el rango y `toast` «Añadido al mensaje».
5. La `path` del rango es la ruta relativa a la raíz que muestra el panel.
6. Un archivo de más de 5000 líneas no ofrece números pulsables: se pinta como hasta ahora, con una nota «Archivo muy largo: sin comentarios por línea».

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-19 -b task/OC-19-archivos-comentarios main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-19
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-19` en `en_curso`, con `"rama": "task/OC-19-archivos-comentarios"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-19: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Citar

- **Archivos:** `ui/src/comments.ts`, `ui/src/comments.test.ts`, `ui/src/LineComment.tsx`.
- **Pasos:** `formatQuote` con su test, y la prop `onQuote` con su botón.
- **Aceptación:** tests en verde; `typecheck` pasa.
- **Verificación:** `npm --prefix ui run test -- comments` y `npm --prefix ui run typecheck`

### Tarea 2. El panel de archivos

- **Archivos:** `ui/src/ViewerPanels.tsx`.
- **Pasos:** aplica los puntos 2 a 6 sobre `FilesPanel`. No cambies `DiffPanel`.
- **Aceptación:** `typecheck` y Vitest pasan; `e2e/tests/buscar.spec.js` (abre un archivo desde el buscador) sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** añade a `e2e/tests/comentarios.spec.js`.
- **Pasos:** con un archivo `notas.md` de tres líneas en `entorno.carpeta`:
  1. «un rango de un archivo se cita en el compositor»: abre el panel de archivos, abre `notas.md`, pulsa el número 1, con `Mayús` el 2, pulsa `line-quote`; `composer-input` contiene `` Sobre `notas.md`, líneas 1-2: `` y las dos líneas con `> `.
  2. «y se comenta»: pulsa el número 3, escribe `cambia esto`, `line-comment-add`; el campo contiene `línea 3` y `cambia esto`.
- **Aceptación:** pasan, junto con el test de OC-18 y `buscar.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\comentarios.spec.js tests\buscar.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-19` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Editar archivos: AgentForge no es un editor (no-objetivo).
- Citar una selección de texto arbitraria (por caracteres): solo líneas enteras.
- Citar desde el transcript o desde la terminal.
- Comentar el archivo entero.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Un archivo grande tarda en pintarse | Falta el tope de 5000 líneas del punto 6 |
| `buscar.spec.js` falla al abrir un archivo | Buscaba el contenido por su estructura anterior: comprueba que el texto sigue en el panel y ajusta el localizador solo si hace falta |
| El botón «Citar sin comentar» sale en el panel de cambios | `onQuote` solo se pasa desde `FilesPanel` |

## Definición de hecho

- El panel de archivos tiene números de línea pulsables, con rango por `Mayús`.
- Comentar y citar llegan al compositor con su formato.
- `comments.test.ts` y `comentarios.spec.js` pasan, y `buscar.spec.js` no se rompe.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-19` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-19: el panel de archivos muestra números de línea y deja comentar o citar líneas hacia el compositor`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-19 de AgentForge V2: «Comentarios en el panel de archivos».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-19-archivos-comentarios.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-18. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-19-archivos-comentarios.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-19: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-19 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
