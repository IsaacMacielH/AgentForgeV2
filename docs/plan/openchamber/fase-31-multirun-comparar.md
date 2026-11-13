# Fase 31. Multi-run: comparar y conservar

| | |
|---|---|
| Tarea del tracker | `OC-31` |
| Función | Fila 19 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-31-multirun-comparar` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-31` |
| Depende de | OC-30 (Multi-run: lanzador) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Ver un multi-run como una sola cosa: una fila en la barra lateral con sus carriles debajo y, al abrirla, una vista con una tarjeta por carril (estado, lo último que dijo, archivos cambiados) para abrir cualquiera, conservar uno o descartarlos todos.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-30` (Multi-run: lanzador, `docs/plan/openchamber/fase-30-multirun-lanzador.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Sidebar.tsx` | Cómo se pinta un orquestador con sus workers debajo: es el modelo para un grupo con sus carriles |
| `ui/src/sidebarView.ts` | Qué conversaciones se listan y cómo se agrupan |
| `ui/src/attention.ts` | `attentionOf` y `dotClass` |
| `ui/src/App.tsx` | Qué se pinta en `main` según el estado (`choosing`, `settings`, conversación) y `select` |
| `ui/src/multirun.ts` | Lo que dejó OC-30 |
| `ui/src/rows.ts` | `summarize`: resumen de las partes de un mensaje |
| `ui/src/turns.ts` | `duration` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/multirun/RunOverview.tsx` | La vista de un run con sus carriles |
| `packages/ui/src/components/multirun/RunLaneCard.tsx` | La tarjeta de un carril |
| `packages/ui/src/lib/multirun/keep.ts` | Conservar uno y archivar los demás |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/multirun.ts`**, añadidos:

```ts
/** El grupo de una conversación, si pertenece a uno. */
export function groupOf(groups: readonly GrupoParalelo[], conversation: string): GrupoParalelo | undefined;
/** Los ids de todas las conversaciones que son carril de algún grupo. */
export function laneIds(groups: readonly GrupoParalelo[]): Set<string>;
/** Lo que enseña la tarjeta de un carril. */
export type LaneSummary = {
  conversation: string;
  agent: string;
  model: string | null;
  attention: Attention;
  /** El texto de su última respuesta, en una línea, hasta 280 caracteres. "" si aún no hay. */
  lastText: string;
  /** Archivos cambiados según su último resultado de turno; `null` si no hay resultado. */
  filesChanged: number | null;
  error: string | null;
};
export function laneSummary(lane: Carril, info: ConversationInfo | undefined, messages: readonly Mensaje[] | undefined, approvals: readonly PendingApproval[]): LaneSummary;
/** Todos los carriles han dejado de trabajar. */
export function groupSettled(summaries: readonly LaneSummary[]): boolean;
```

**Barra lateral (`ui/src/Sidebar.tsx` y `ui/src/sidebarView.ts`):**

- Las conversaciones de `laneIds` **no** se listan sueltas. En su lugar, dentro de su proyecto y en la posición del carril más reciente, una fila de grupo (`data-testid="multirun-row"`): icono, el título del grupo y «N agentes». Su punto de atención es el `rollup` de los de sus carriles.
- La fila se despliega, como la de un orquestador, y debajo salen sus carriles (`data-testid="multirun-lane-row"`), cada uno con el nombre de su CLI y su modelo en lugar del título.
- Pulsar la fila de grupo abre la vista de comparación; pulsar un carril abre su conversación.

**Componente nuevo `ui/src/MultiRunView.tsx`:**

```ts
export function MultiRunView(props: {
  group: GrupoParalelo;
  summaries: LaneSummary[];
  onOpen: (conversation: string) => void;
  onKeep: (conversation: string) => void;
  onDiscard: () => void;
}): JSX.Element;
```

- Ocupa `main` cuando está elegida la fila de grupo. Cabecera: el título, el encargo completo (plegable si pasa de 4 líneas) y, en tenue, «Cada agente en su worktree» o «Carpeta compartida».
- Una rejilla de tarjetas (`data-testid="lane-card"`), dos por fila si caben (mínimo 320 px de ancho cada una). Cada tarjeta: CLI y modelo, el punto de atención con su texto («Trabajando», «Terminó», «Te necesita», «Falló»), `lastText`, «N archivos cambiados» si hay dato, el `error` en `text-warning` si lo hay, y dos botones: `Button variant="secondary"` «Abrir» (`lane-open`) y `Button variant="primary"` «Conservar este» (`lane-keep`).
- «Conservar este» abre un `Dialog` de confirmación: «Se archivan los otros N carriles. Sus worktrees no se borran.» Al confirmar llama a `keep_lane` y, si va bien, `onOpen` del conservado.
- Al pie, `Button variant="ghost"` «Descartar todos» (`multirun-discard`), con su confirmación; llama a `discard_multi_run`.
- Mientras algún carril trabaja, los botones de conservar y descartar siguen activos: si el núcleo lo rechaza porque hay un turno en curso, se muestra su mensaje.

**`ui/src/App.tsx`:**

- Estado `openGroup: string | null`. Elegir una conversación lo pone a `null`; elegir un grupo quita la conversación elegida.
- Para las tarjetas hacen falta los últimos mensajes de cada carril: al abrir un grupo, y cada vez que un carril deja de trabajar, pide `get_messages` (límite 5) de los carriles que no tengan su hilo cargado y guárdalos con la acción `messages` del `reducer`, que ya existe.
- Atajo: no se añade ninguno.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-31 -b task/OC-31-multirun-comparar main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-31
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-31` en `en_curso`, con `"rama": "task/OC-31-multirun-comparar"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-31: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** `ui/src/multirun.ts`, `ui/src/multirun.test.ts`.
- **Pasos:** las cuatro funciones y sus tests: `laneSummary` sin mensajes, con una respuesta larga (se corta a 280 y en una línea), con un resultado de turno de 3 archivos, con error de carril; `groupSettled` con uno trabajando y con todos parados.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- multirun`

### Tarea 2. La barra lateral

- **Archivos:** `ui/src/sidebarView.ts`, `ui/src/sidebarView.test.ts`, `ui/src/Sidebar.tsx`.
- **Pasos:** la fila de grupo y sus carriles; test de que los carriles no salen sueltos y de que el grupo va en la posición de su carril más reciente.
- **Aceptación:** `typecheck` y Vitest pasan; `barra-lateral.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. La vista de comparación

- **Archivos:** crea `ui/src/MultiRunView.tsx`; modifica `ui/src/App.tsx`.
- **Pasos:** el componente, `openGroup` y la carga de mensajes.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 4. Prueba de la ventana

- **Archivos:** añade a `e2e/tests/multirun.spec.js`.
- **Pasos:**
  1. «los carriles se ven como un grupo»: tras lanzar un multi-run de dos agentes, hay una `multirun-row` y, desplegada, dos `multirun-lane-row`; las conversaciones no aparecen sueltas.
  2. «la vista compara y conserva»: pulsa la fila de grupo; hay dos `lane-card`; cuando las dos dicen «Terminó», pulsa `lane-keep` en la primera y confirma; la fila de grupo desaparece y queda una sola conversación con ese título.
- **Aceptación:** pasan junto con las de OC-30.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\multirun.spec.js tests\barra-lateral.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-31` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Comparar los diffs lado a lado.
- Fusionar resultados (OC-59).
- Añadir un carril a un grupo ya lanzado.
- Borrar worktrees.
- Renombrar el grupo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Las tarjetas salen sin texto | No se pidieron los mensajes de los carriles que no se habían abierto |
| El grupo aparece en «Archivadas» a medias tras conservar | Tras `keep_lane` el grupo ya no existe: la barra debe leer `multiRuns` del estado, que llega por evento |
| Un carril con una tarjeta de permiso no se distingue | Usa `attentionOf` con sus aprobaciones: debe decir «Te necesita» |
| `barra-lateral.spec.js` cuenta conversaciones de menos | Solo si esa prueba crea un multi-run: no debería. Revisa que `laneIds` esté vacío sin grupos |

## Definición de hecho

- Un multi-run es una fila con sus carriles debajo, y sus conversaciones no salen sueltas.
- La vista muestra una tarjeta por carril con estado, última respuesta y archivos cambiados.
- Conservar uno archiva los demás; descartar los archiva todos.
- `multirun.test.ts`, `sidebarView.test.ts` y las pruebas de `multirun.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-31` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-31: los carriles de un multi-run se agrupan en la barra lateral y se comparan en una vista para conservar uno`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-31 de AgentForge V2: «Multi-run: comparar y conservar».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-31-multirun-comparar.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-30. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-31-multirun-comparar.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-31: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-31 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
