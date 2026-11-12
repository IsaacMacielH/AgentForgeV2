# Fase 07. Snippets con la almohadilla

| | |
|---|---|
| Tarea del tracker | `OC-07` |
| Función | Fila 10 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-07-snippets` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-07` |
| Depende de | OC-04 (Selector en línea del compositor y menciones de archivos), OC-05 (Comandos y snippets: núcleo), OC-06 (Comandos: Ajustes y selector con la barra) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Un snippet es un texto con nombre que se inserta en el mensaje al elegirlo con `#`. Reutiliza todo lo de OC-04, OC-05 y OC-06: solo añade el segundo tipo a la pantalla de Ajustes y un disparador más al compositor.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-04` (Selector en línea del compositor y menciones de archivos, `docs/plan/openchamber/fase-04-menciones.md`); `OC-05` (Comandos y snippets: núcleo, `docs/plan/openchamber/fase-05-textos-guardados-nucleo.md`); `OC-06` (Comandos: Ajustes y selector con la barra, `docs/plan/openchamber/fase-06-comandos-interfaz.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/SavedTextsSettings.tsx` | La prop `tipos` y los textos que dicen «comando» |
| `ui/src/savedTexts.ts` | `textsFor`, `filterTexts`, `toPickerItems` |
| `ui/src/Composer.tsx` | `TRIGGERS` y la rama del disparador `/` |
| `ui/src/Settings.tsx` | La sección `comandos` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/SnippetAutocomplete.tsx` | La lista que se abre con `#` |
| `packages/ui/src/components/sections/snippets/` | La pantalla de Ajustes |
| `packages/docs/content/docs/chat-input.mdx`, «Snippets» | «OpenChamber swaps in the full text before sending» |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Decisión:** el snippet se sustituye **al elegirlo**, en el propio campo. El usuario ve y puede retocar el texto antes de enviar, y el núcleo no interviene.

1. `ui/src/Settings.tsx`: la sección `comandos` pasa a llamarse «Comandos y snippets», con la descripción «Mensajes guardados con / y textos que se insertan con #.», y monta `SavedTextsSettings` con `tipos={["comando", "snippet"]}`. El `id` de la sección **no cambia**.
2. `ui/src/SavedTextsSettings.tsx`: los textos dependen del tipo elegido en el `Segmented`. Para snippets: botón «Nuevo snippet», prefijo `#` en la lista, vacío «Todavía no hay snippets. Un snippet es un texto que se inserta al escribir `#` y su nombre.», y en el diálogo **no** se muestra la ayuda de `$ARGUMENTS`. Al guardar, `tipo` es el del `Segmented`.
3. `ui/src/Composer.tsx`: `TRIGGERS` pasa a `["@", "/", "#"]`. Con disparador `#`: `items = toPickerItems(filterTexts(textsFor(savedTexts, "snippet", espacio), query), "#")`, `label` «Snippets», `emptyText` «Ningún snippet con ese nombre.». Elegir: `applyTrigger(text, trigger, caret, snippet.texto)`, es decir, el `#nombre` se sustituye por el texto completo.
4. Sin ningún snippet guardado, `#` no abre el selector.
5. `ui/src/savedTexts.ts`: función nueva `export function findText(list: readonly TextoGuardado[], id: string): TextoGuardado | undefined`, para recuperar el snippet a partir de la fila elegida (`PickerItem.id` es el id del texto).

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-07 -b task/OC-07-snippets main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-07
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-07` en `en_curso`, con `"rama": "task/OC-07-snippets"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-07: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. El segundo tipo en Ajustes

- **Archivos:** `ui/src/Settings.tsx`, `ui/src/SavedTextsSettings.tsx`.
- **Pasos:** aplica los puntos 1 y 2.
- **Aceptación:** `typecheck` pasa; con el `Segmented` en «Snippets», la lista y el diálogo hablan de snippets.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 2. La almohadilla en el compositor

- **Archivos:** `ui/src/Composer.tsx`, `ui/src/savedTexts.ts`, `ui/src/savedTexts.test.ts`.
- **Pasos:** aplica los puntos 3 a 5; test de `findText`.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test -- savedTexts triggers`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/snippets.spec.js`.
- **Pasos:**
  1. «un snippet se inserta entero»: crea en Ajustes el snippet `firma` con texto `Un saludo, Ana`; en una conversación escribe `Gracias. #fir`, elige con Enter, y `composer-input` vale `Gracias. Un saludo, Ana ` .
  2. «una almohadilla en medio de una palabra no abre nada»: `issue#12` no abre el selector.
  3. «los comandos siguen funcionando»: tras crear también un comando, `/` lista solo comandos y `#` solo snippets.
- **Aceptación:** los tres pasan, y también `comandos.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\snippets.spec.js tests\comandos.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-07` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Alias de un snippet.
- Variables dentro de un snippet.
- Crear un snippet desde el propio compositor.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `# Título` en Markdown abre el selector | `#` seguido de espacio da `query` vacía y abre la lista. Es lo esperado solo si hay snippets; Escape la cierra. No lo cambies |
| El snippet de varias líneas deja el cursor mal | `applyTrigger` devuelve la posición: úsala |
| El selector de `/` lista snippets | `textsFor` se llamó sin el tipo |

## Definición de hecho

- Los snippets se crean, editan y borran en la misma pantalla que los comandos.
- `#nombre` se sustituye por el texto al elegirlo.
- `snippets.spec.js` pasa y `comandos.spec.js` no se rompe.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-07` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-07: los snippets se gestionan en Ajustes y se insertan con # en el compositor`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-07 de AgentForge V2: «Snippets con la almohadilla».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-07-snippets.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-04, OC-05, OC-06. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-07-snippets.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-07: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-07 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
