# Fase 48. Tareas programadas: interfaz

| | |
|---|---|
| Tarea del tracker | `OC-48` |
| Función | Fila 25 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-48-programadas-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-48` |
| Depende de | OC-47 (Tareas programadas: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

La pantalla de tareas programadas: la lista con su horario en palabras, su próxima y su última ejecución, un interruptor, «Ejecutar ahora», y un diálogo para crearlas y editarlas.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-47` (Tareas programadas: núcleo, `docs/plan/openchamber/fase-47-programadas-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/App.tsx` | Qué se pinta en `main` según el estado (`choosing`, conversación…) y cómo se vuelve; `paletteCommands`; `select` |
| `ui/src/NewConversation.tsx` | Ejemplo de pantalla a página completa con «Volver» |
| `ui/src/Sidebar.tsx` | La cabecera de la barra lateral, donde va el botón |
| `ui/src/permissions.ts` | `MODES` y `modeLabel` |
| `ui/src/picker.ts`, `ui/src/projects.ts` | Proveedores, modelos y proyectos |
| `ui/src/when.ts` | Fechas relativas |
| `ui/src/generated/TareaProgramada.ts`, `Horario.ts`, `HoraDia.ts` | Lo que dejaron OC-46 y OC-47 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/session/ScheduledTasksDialog.tsx` | La lista por proyecto, con «New task» |
| `packages/ui/src/components/session/ScheduledTaskEditorDialog.tsx` | El editor: nombre, cuándo, encargo, modelo y agente |
| `packages/ui/src/components/session/scheduledTaskSchedule.ts` | El horario, de formulario a dato y al revés |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R2 (pasos 5 y 6), R10, R11, R12.

**`ui/src/store.ts`:** `scheduled: TareaProgramada[]`, de `snapshot.programadas` y del evento `scheduled_tasks_changed`.

**Archivo nuevo `ui/src/schedule.ts`**, lógica pura:

```ts
import type { Horario } from "./generated/Horario";

export const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"] as const;
/** El horario en palabras. */
export function describeSchedule(horario: Horario): string;
/** El formulario del horario. */
export type ScheduleForm = {
  tipo: "diario" | "semanal" | "una" | "cron";
  /** Horas como texto «HH:MM», separadas por comas. */
  horas: string;
  /** Días marcados, de 0 (lunes) a 6. */
  dias: number[];
  /** Fecha y hora locales, como las da un `<input type="datetime-local">`. */
  cuando: string;
  cron: string;
};
export function toScheduleForm(horario: Horario): ScheduleForm;
export function emptyScheduleForm(): ScheduleForm;   // diario a las 09:00
/** El horario, o el motivo por el que el formulario no vale. */
export function fromScheduleForm(form: ScheduleForm): { ok: true; horario: Horario } | { ok: false; error: string };
/** Lee «9:00, 18:30» como horas del día. */
export function parseHours(text: string): { hora: number; minuto: number }[] | null;
```

Ejemplos exactos de `describeSchedule`: «Todos los días a las 09:00»; «Todos los días a las 09:00 y a las 18:30»; «Los lunes y jueves a las 08:30»; «Una vez, el 14/11/2026 a las 10:00»; «Cron: `0 9 * * 1-5`».

**Componente nuevo `ui/src/ScheduledTasks.tsx`**, a página completa:

```ts
export function ScheduledTasks(props: {
  tareas: TareaProgramada[];
  projects: Project[];
  providers: ProviderInfo[];
  onOpenConversation: (id: string) => void;
  onBack: () => void;
}): JSX.Element;
```

- Cabecera: «Volver», el título «Tareas programadas» y `Button variant="primary"` «Nueva tarea» (`data-testid="scheduled-new"`; deshabilitado sin proyectos).
- Aviso fijo bajo la cabecera, en `text-sm text-muted-foreground`: «Se ejecutan solas mientras AgentForge siga abierto o en segundo plano. Lo que tocaba con AgentForge cerrado no se recupera.»
- Agrupadas por proyecto. Cada tarea (`data-testid="scheduled-task"`): `Switch` «Activa», nombre, `describeSchedule`, «Próxima: {fecha y hora}» o «Apagada», y de la última ejecución: «Última: {hace cuánto}» con un enlace «Abrir conversación» (`scheduled-open`) o el error en `text-warning`. Botones: `Button variant="ghost"` «Ejecutar ahora» (`scheduled-run`), `IconButton` «Editar» y «Borrar» (con confirmación).
- Vacío: «Todavía no hay ninguna. Una tarea programada envía un encargo a una hora, en una conversación nueva.»
- «Ejecutar ahora» llama a `run_scheduled_task`; si devuelve una conversación, `toast` «Tarea lanzada» con la acción «Abrir».

**Componente nuevo `ui/src/ScheduledTaskDialog.tsx`**, el editor:

- `Field` Nombre (`scheduled-name`); `Select` Proyecto; `Field` Encargo (`textarea` de 6 líneas, `scheduled-text`).
- `Select` CLI y `Select` Modelo, como en el lanzador de multi-run.
- `Select` Permisos (`scheduled-mode`): los modos de `MODES` **menos Acceso total**, con este texto debajo según el elegido: con «Preguntar», «Si necesita permiso, la tarjeta te esperará en el Inbox.»; con los demás, «Trabajará sin preguntarte dentro de lo que ese modo permite.»
- Horario: `Segmented` «Cada día | Cada semana | Una vez | Cron» (`scheduled-kind`). Cada día: campo «Horas» (`scheduled-hours`, ayuda «Separadas por comas: 09:00, 18:30»). Cada semana: siete casillas de día y el mismo campo. Una vez: `<input type="datetime-local">` (`scheduled-when`). Cron: campo `font-mono` (`scheduled-cron`, ayuda «Cinco campos: minuto, hora, día del mes, mes y día de la semana. Por ejemplo `0 9 * * 1-5`»).
- Bajo el horario, en tenue, `describeSchedule` del horario actual si es válido.
- «Guardar» (`scheduled-save`): `fromScheduleForm`; con error, se muestra; si vale, `save_scheduled_task`, y el error del núcleo se muestra igual.

**`ui/src/App.tsx`:** estado `scheduledOpen: boolean`; con `true`, `main` pinta `<ScheduledTasks>`; elegir una conversación lo cierra. Comando del buscador `{ id: "scheduled", label: "Tareas programadas" }`. **`ui/src/Sidebar.tsx`:** en su cabecera, un `IconButton` «Tareas programadas» (`data-testid="open-scheduled"`, icono `IconSchedule`, símbolo `schedule`).

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-48 -b task/OC-48-programadas-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-48
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-48` en `en_curso`, con `"rama": "task/OC-48-programadas-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-48: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Estado y lógica pura

- **Archivos:** `ui/src/store.ts`, `ui/src/store.test.ts`, crea `ui/src/schedule.ts` y `ui/src/schedule.test.ts`.
- **Pasos:** el estado con su test y las funciones con los suyos: los cinco ejemplos de `describeSchedule`; `parseHours` con `9:00`, `09:00, 18:30`, `25:00` (`null`), `9` (`null`) y vacío (`null`); `fromScheduleForm` válido para cada tipo y con error para: sin horas, semanal sin días, «una vez» sin fecha y cron vacío; `toScheduleForm` seguido de `fromScheduleForm` devuelve el mismo horario.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- schedule store`

### Tarea 2. La lista

- **Archivos:** crea `ui/src/ScheduledTasks.tsx`; modifica `ui/src/App.tsx`, `ui/src/Sidebar.tsx`, y los de iconos si añades `IconSchedule`.
- **Pasos:** la pantalla, su estado en `App`, el botón y el comando.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. El editor

- **Archivos:** crea `ui/src/ScheduledTaskDialog.tsx`; modifica `ui/src/ScheduledTasks.tsx`.
- **Pasos:** el diálogo y su uso para crear y editar.
- **Aceptación:** `typecheck` y Vitest pasan; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/programadas.spec.js`.
- **Pasos:**
  1. «una tarea se crea y se lanza a mano»: abre una conversación (para tener proyecto), pulsa `open-scheduled`, crea `Resumen` con el encargo `hola programada` cada día a las 09:00; aparece una `scheduled-task` con «Todos los días a las 09:00» y una próxima ejecución; pulsa `scheduled-run`; aparece `scheduled-open`; al pulsarlo se abre una conversación cuyo transcript contiene `hola programada`.
  2. «un horario mal escrito no se guarda»: con «Cron» y `0 9 * *`, «Guardar» muestra el error y el diálogo sigue abierto.
  3. «Acceso total no se ofrece»: `scheduled-mode` no tiene esa opción.
- **Aceptación:** las tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\programadas.spec.js tests\barra-lateral.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-48` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Un historial de ejecuciones más allá de la última.
- Duplicar una tarea.
- Ejecutar como objetivo.
- Avisos de escritorio propios: el turno de la conversación ya avisa.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| «Una vez» se guarda una hora desplazada | `datetime-local` da hora local: conviértela con `new Date(valor).getTime()` |
| La próxima ejecución no cambia al editar | La calcula el núcleo: muestra la que llega por el evento |
| La lista no se entera de una ejecución automática | Llega por `scheduled_tasks_changed`: comprueba el `case` del `reducer` |
| No hay red para el icono | Usa uno existente y dilo en la nota del tracker |

## Definición de hecho

- La pantalla lista, crea, edita, enciende, apaga, borra y lanza tareas programadas.
- El horario se escribe en un formulario y se lee en palabras.
- Acceso total no se puede elegir.
- `schedule.test.ts` y `programadas.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-48` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-48: las tareas programadas se crean, editan, encienden y lanzan desde una pantalla propia`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-48 de AgentForge V2: «Tareas programadas: interfaz».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-48-programadas-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-47. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-48-programadas-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-48: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-48 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
