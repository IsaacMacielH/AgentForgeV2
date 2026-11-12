# Fase 21. Búsqueda en mensajes: en el buscador

| | |
|---|---|
| Tarea del tracker | `OC-21` |
| Función | Fila 14 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-21-busqueda-mensajes-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-21` |
| Depende de | OC-20 (Búsqueda en mensajes: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

En el modo Conversaciones del buscador `Ctrl+K`, además de los títulos, aparece un grupo «En los mensajes» con las conversaciones cuyo texto contiene lo buscado y un fragmento de la coincidencia.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-20` (Búsqueda en mensajes: núcleo, `docs/plan/openchamber/fase-20-busqueda-mensajes-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/SearchPalette.tsx` | Cómo pinta el modo Conversaciones (filas `search-result`, `aria-activedescendant`), cómo indexa archivos de forma asíncrona y cancelable, y cómo abre una conversación con Enter |
| `ui/src/search.ts` | `searchConversations`, `ConversationHit`, `highlight`, `normalize`, `SearchView` |
| `ui/src/ui/Menu.tsx` | Las filas `heading` |
| `ui/src/generated/MessageHit.ts` | Lo que dejó OC-20 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/messageSearch.ts` | La búsqueda en mensajes como segundo grupo de resultados |
| `packages/ui/src/components/search/ConversationResultRow.tsx` | Fila con título y fragmento |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/search.ts`**, añadidos:

```ts
import type { MessageHit } from "./generated/MessageHit";

/** Una conversación encontrada por el texto de un mensaje. */
export type MessageRow = { conversation: ConversationInfo; fragment: string; fromUser: boolean };
/** Lo mínimo para preguntar al núcleo: 3 caracteres tras recortar. */
export function canSearchMessages(query: string): boolean;
/** Un resultado por conversación (el primero), sin las que ya salen por título (`titleIds`), sin las desconocidas, y sin las archivadas salvo que la vista las incluya. Como mucho 10. */
export function messageRows(hits: readonly MessageHit[], conversations: readonly ConversationInfo[], titleIds: ReadonlySet<string>, view: SearchView): MessageRow[];
```

**`ui/src/SearchPalette.tsx`**, solo en el modo Conversaciones:

1. Cuando `canSearchMessages(texto)`, tras 200 ms sin teclear, `send({ type: "search_messages", query, limit: 30 })`. Cada petición lleva un número de secuencia en un `useRef`: una respuesta que no sea la de la última petición se descarta.
2. Bajo los resultados por título, un rótulo «En los mensajes» y las `messageRows`. Cada fila (`data-testid="search-message-result"`): el título de la conversación y, debajo, el fragmento en `text-sm text-muted-foreground`, con la coincidencia resaltada con `highlight` y precedido de «Tú: » si `fromUser`.
3. Las flechas recorren los dos grupos como una sola lista; Enter abre la conversación, igual que una fila por título.
4. Mientras espera la primera respuesta de una consulta, el rótulo dice «En los mensajes · buscando…». Si no hay resultados en ninguno de los dos grupos, el mensaje de vacío que ya existe.
5. Un error de la orden no se muestra: el grupo simplemente no aparece.
6. Al cerrar el buscador o cambiar de modo se descarta lo pendiente.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-21 -b task/OC-21-busqueda-mensajes-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-21
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-21` en `en_curso`, con `"rama": "task/OC-21-busqueda-mensajes-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-21: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** `ui/src/search.ts`, `ui/src/search.test.ts`.
- **Pasos:** las dos funciones y sus tests: `canSearchMessages` con 2 y 3 caracteres y con espacios; `messageRows` quita repetidas, las que ya salen por título, las desconocidas y las archivadas; respeta el tope de 10.
- **Aceptación:** tests en verde; los que ya había, intactos.
- **Verificación:** `npm --prefix ui run test -- search`

### Tarea 2. El grupo en el buscador

- **Archivos:** `ui/src/SearchPalette.tsx`.
- **Pasos:** aplica los puntos 1 a 6.
- **Aceptación:** `typecheck` y Vitest pasan; `e2e/tests/buscar.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/buscar-mensajes.spec.js`.
- **Pasos:**
  1. «una conversación se encuentra por lo que se dijo»: envía `primera linea` y, en otro mensaje, `aqui va zanahoria`; abre el buscador, escribe `zanahoria`; aparece un `search-message-result` con el título de esa conversación y la palabra en el fragmento; Enter la abre.
  2. «con dos letras no se pregunta»: escribir `za` no muestra el rótulo «En los mensajes».
- **Aceptación:** pasan, y `buscar.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\buscar-mensajes.spec.js tests\buscar.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-21` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Saltar al mensaje concreto dentro de la conversación.
- Buscar mensajes en los modos Proyectos, Archivos o Comandos.
- Buscar dentro de la conversación abierta (`Ctrl+F`).
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Los resultados parpadean al teclear | Llegan respuestas de consultas viejas: falta el número de secuencia |
| La fila activa se sale de la lista | El índice activo debe contar los dos grupos |
| `buscar.spec.js` cuenta más resultados de los que espera | Sus localizadores usan `search-result`: las filas nuevas llevan otro `data-testid` |

## Definición de hecho

- Con 3 caracteres o más, el buscador muestra «En los mensajes» con un resultado por conversación y su fragmento.
- Teclado y Enter funcionan sobre los dos grupos.
- `search.test.ts` y `buscar-mensajes.spec.js` pasan, y `buscar.spec.js` no se rompe.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-21` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-21: el buscador encuentra conversaciones por el texto de sus mensajes`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-21 de AgentForge V2: «Búsqueda en mensajes: en el buscador».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-21-busqueda-mensajes-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-20. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-21-busqueda-mensajes-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-21: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-21 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
