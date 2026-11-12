# Fase 06. Comandos: Ajustes y selector con la barra

| | |
|---|---|
| Tarea del tracker | `OC-06` |
| Función | Fila 4 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-06-comandos-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-06` |
| Depende de | OC-04 (Selector en línea del compositor y menciones de archivos), OC-05 (Comandos y snippets: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

El usuario crea y edita sus comandos en Ajustes y los elige en el compositor escribiendo `/` al principio del mensaje. Usa el selector en línea de OC-04 y el almacenamiento de OC-05.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-04` (Selector en línea del compositor y menciones de archivos, `docs/plan/openchamber/fase-04-menciones.md`); `OC-05` (Comandos y snippets: núcleo, `docs/plan/openchamber/fase-05-textos-guardados-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/RolesSettings.tsx` | Modelo a copiar: lista, diálogo de edición y llamadas a `save_role` y `remove_role` |
| `ui/src/Settings.tsx` | La lista de secciones (`id`, `label`, `description`), `Group`, `Row`, y cómo se monta `RolesSettings` |
| `ui/src/store.ts` | Cómo llegan `roles` desde la instantánea y desde `roles_changed` |
| `ui/src/Composer.tsx` | `TRIGGERS`, el estado `picker` y el `onKeyDown` que dejó OC-04 |
| `ui/src/triggers.ts`, `ui/src/InlinePicker.tsx` | Lo que dejó OC-04 |
| `ui/src/generated/TextoGuardado.ts` | Lo que dejó OC-05 |
| `e2e/harness.js` | `openSettings(page, sección)` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/CommandAutocomplete.tsx` | La lista que se abre con `/` |
| `packages/ui/src/components/chat/commandAutocompleteItems.ts` | Orden de los resultados |
| `packages/ui/src/components/sections/commands/` | La pantalla de Ajustes |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R2 (pasos 5 y 6), R10, R11, R12.

**`ui/src/store.ts`:** campo `savedTexts: TextoGuardado[]` en `State` (vacío al inicio), copiado de `snapshot.textos` y actualizado con el evento `saved_texts_changed`.

**Archivo nuevo `ui/src/savedTexts.ts`**, lógica pura:

```ts
import type { TextoGuardado } from "./generated/TextoGuardado";
import type { TipoTexto } from "./generated/TipoTexto";
import type { PickerItem } from "./InlinePicker";

/** Lo mismo que valida el núcleo: 1 a 32 caracteres, a-z, 0-9 y guion, sin empezar por guion. */
export function validName(name: string): boolean;
/** Los de un tipo que valen en ese proyecto. Uno del proyecto tapa al global del mismo nombre. Orden alfabético. */
export function textsFor(all: readonly TextoGuardado[], tipo: TipoTexto, espacio: string): TextoGuardado[];
/** Filtra por lo escrito: primero los que empiezan por `query`, después los que la contienen en el nombre o en la descripción. */
export function filterTexts(list: readonly TextoGuardado[], query: string): TextoGuardado[];
/** Filas para el selector: `label` es el prefijo más el nombre, `detail` la descripción. */
export function toPickerItems(list: readonly TextoGuardado[], prefix: "/" | "#"): PickerItem[];
```

**Componente nuevo `ui/src/SavedTextsSettings.tsx`:**

```ts
export function SavedTextsSettings(props: {
  textos: TextoGuardado[];
  /** Los proyectos, para elegir el ámbito. */
  espacios: Espacio[];
  /** Qué tipos gestiona esta pantalla. Esta fase pasa ["comando"]; OC-07 añadirá "snippet". */
  tipos: TipoTexto[];
}): JSX.Element;
```

- Con más de un tipo en `tipos`, arriba un `Segmented` «Comandos | Snippets»; con uno, nada.
- Lista: una fila por texto con `/nombre` (en `font-mono`), su descripción, el ámbito («Todos los proyectos» o el nombre del proyecto) y dos `IconButton`: «Editar» y «Borrar». Vacía: «Todavía no hay comandos. Un comando es un mensaje guardado: escribe `/` al empezar un mensaje para usarlo.»
- Botón «Nuevo comando» (`data-testid="saved-text-new"`), que abre un `Dialog` con `Field` para Nombre (`data-testid="saved-text-name"`), Descripción, Texto (un `textarea` de 8 líneas, `data-testid="saved-text-body"`, con la ayuda «`$ARGUMENTS` se sustituye por lo que escribas detrás del nombre») y un `Select` de ámbito. «Guardar» (`data-testid="saved-text-save"`) llama a `save_saved_text`; si el núcleo devuelve error, lo muestra bajo el campo Nombre y no cierra.
- El nombre se valida con `validName` mientras se escribe.
- Borrar pide confirmación con un `Dialog` («¿Borrar /nombre?»).

**`ui/src/Settings.tsx`:** sección nueva `{ id: "comandos", label: "Comandos", description: "Mensajes guardados que se usan con / al empezar a escribir." }`, colocada después de «Roles». Añade `"comandos"` al tipo de las secciones.

**`ui/src/Composer.tsx`:**

1. Prop nueva `savedTexts: TextoGuardado[]`. Pásala desde donde se monta `Composer` (`ConversationPane.tsx`, que la recibe de `App.tsx`).
2. `TRIGGERS` pasa a `["@", "/"]`.
3. Con disparador `/`: `items = toPickerItems(filterTexts(textsFor(savedTexts, "comando", espacio), query), "/")`, sin carga asíncrona. `label` del selector: «Comandos». `emptyText`: «Ningún comando con ese nombre. Créalos en Ajustes → Comandos.»
4. Elegir: `applyTrigger(text, trigger, caret, "/" + nombre)`, de forma que el campo queda con `/nombre ` y el cursor detrás, listo para los argumentos.
5. Si no hay ningún comando guardado, `/` **no** abre el selector: se escribe como texto normal.

**`ui/src/App.tsx`:** comando nuevo del buscador `{ id: "commands-settings", label: "Gestionar comandos", run: () => setSettings("comandos") }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-06 -b task/OC-06-comandos-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-06
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-06` en `en_curso`, con `"rama": "task/OC-06-comandos-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-06: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Estado y lógica pura

- **Archivos:** `ui/src/store.ts`, `ui/src/store.test.ts`, crea `ui/src/savedTexts.ts` y `ui/src/savedTexts.test.ts`.
- **Pasos:** añade `savedTexts` al estado con su test; escribe `savedTexts.ts` y tests para: `validName`; `textsFor` con uno global y uno del proyecto del mismo nombre (queda el del proyecto) y con uno de otro proyecto (no sale); `filterTexts` ordena prefijo antes que contenido; `toPickerItems`.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- savedTexts store`

### Tarea 2. La pantalla de Ajustes

- **Archivos:** crea `ui/src/SavedTextsSettings.tsx`; modifica `ui/src/Settings.tsx` y `ui/src/App.tsx`.
- **Pasos:** escribe el componente, añade la sección y pásale `textos`, `espacios` y `tipos={["comando"]}`. Añade el comando del buscador.
- **Aceptación:** `typecheck` pasa; la sección aparece en la navegación de Ajustes.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. La barra en el compositor

- **Archivos:** `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`, `ui/src/App.tsx`.
- **Pasos:** aplica los puntos 1 a 5 de «`ui/src/Composer.tsx`».
- **Aceptación:** `typecheck` y Vitest pasan; `menciones.spec.js` de OC-04 sigue pasando sin cambios.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/comandos.spec.js`.
- **Pasos:**
  1. «un comando creado en Ajustes se elige con la barra y se envía»: `openSettings(page, "comandos")`, crea `usa` con texto `tool $ARGUMENTS`, cierra Ajustes, abre una conversación, escribe `/us`, espera la `inline-option` `/usa`, pulsa Enter (el campo vale `/usa `), escribe `ya` y envía. El transcript muestra el mensaje `/usa ya` y, al terminar, una herramienta en la actividad del turno.
  2. «sin comandos, la barra es texto»: en un entorno nuevo, escribir `/x` no abre el selector.
  3. «un nombre inválido no se guarda»: en el diálogo, el nombre `Con Mayus` muestra error y «Guardar» no cierra.
- **Aceptación:** los tres pasan, y también `menciones.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\comandos.spec.js tests\menciones.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-06` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Los snippets: `tipos` solo lleva `"comando"` en esta fase.
- Expandir el comando en la interfaz: lo hace el núcleo.
- Comandos propios de cada CLI (`/compact`, `/clear`…): por protocolo no existen.
- Importar o exportar comandos.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `/` abre el selector en medio del mensaje | `findTrigger` ya lo impide; comprueba que no se llama con el texto recortado |
| Tras elegir, Enter envía `/usa ` sin argumentos y falla | No falla: el núcleo expande con argumentos vacíos. Si la prueba espera argumentos, escríbelos antes de enviar |
| El evento `saved_texts_changed` no actualiza la lista | Falta el `case` en `applyEvent` |
| `Type '"comandos"' is not assignable` | Falta en el tipo de las secciones de Ajustes |

## Definición de hecho

- Crear, editar y borrar comandos en Ajustes, con validación del nombre.
- `/` al principio del mensaje lista los comandos del proyecto y los globales; elegir deja `/nombre ` en el campo.
- Sin comandos, `/` no abre nada.
- `savedTexts.test.ts` y `comandos.spec.js` pasan, y `menciones.spec.js` no se rompe.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-06` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-06: los comandos se gestionan en Ajustes y se eligen con / en el compositor`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-06 de AgentForge V2: «Comandos: Ajustes y selector con la barra».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-06-comandos-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-04, OC-05. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-06-comandos-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-06: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-06 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
