# Fase 09. Consumo y contexto: indicador en el compositor

| | |
|---|---|
| Tarea del tracker | `OC-09` |
| Función | Fila 5 de `docs/research/openchamber-propuesta.md` (Imprescindible) |
| Rama y worktree | `task/OC-09-consumo-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-09` |
| Depende de | OC-08 (Consumo y contexto: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Una píldora en la fila de controles del compositor enseña el porcentaje de la ventana de contexto (o los tokens, si la CLI no da la ventana) y, al pulsarla, el detalle: contexto, total de la conversación y último turno. Los datos los dejó OC-08.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-08` (Consumo y contexto: núcleo, `docs/plan/openchamber/fase-08-consumo-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | `pickerPill` (la clase de las píldoras), `ModePicker` como ejemplo de píldora que abre algo, y la fila de controles (`AgentPicker`, `ModePicker`, enviar) |
| `ui/src/ui/Popover.tsx` | Cómo se abre contenido libre junto a un botón |
| `ui/src/generated/UsoConversacion.ts`, `UsoTurno.ts` | Los tipos de OC-08 |
| `ui/src/ConversationPane.tsx` | De dónde saca el compositor su conversación y sus mensajes |
| `ui/src/when.ts` | Ejemplo de formato de números y fechas en español |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/layout/HeaderContextUsage.tsx` | El indicador pequeño con el porcentaje |
| `packages/ui/src/components/layout/ContextPanel.tsx` | El detalle: contexto, totales y último mensaje |
| `packages/docs/content/docs/context.mdx` | Verde, amarillo a tres cuartos, rojo casi lleno |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/usage.ts`**, lógica pura:

```ts
import type { UsoConversacion } from "./generated/UsoConversacion";

/** Porcentaje de la ventana ocupado, de 0 a 100, redondeado. `null` si falta alguno de los dos datos o la ventana es 0. */
export function contextPercent(uso: UsoConversacion): number | null;
/** `ok` por debajo de 75, `warn` de 75 a 89, `full` desde 90. */
export function contextLevel(percent: number): "ok" | "warn" | "full";
/** 950 → "950"; 1 234 → "1,2 k"; 401 974 → "402 k"; 1 000 000 → "1 M"; 1 250 000 → "1,3 M". Coma decimal. */
export function formatTokens(tokens: number): string;
/** Millonésimas de dólar a texto: 0 → "0 US$"; 4 000 → "< 0,01 US$"; 350 000 → "0,35 US$"; 12 500 000 → "12,50 US$". */
export function formatCost(microUsd: number): string;
/** Lo que se lee en la píldora: "40 %" si hay porcentaje; si no, los tokens totales con `formatTokens`. */
export function meterLabel(uso: UsoConversacion): string;
```

**Componente nuevo `ui/src/UsageMeter.tsx`:**

```ts
export function UsageMeter(props: {
  uso: UsoConversacion;
  /** El consumo del último turno que lo informó. */
  ultimo: UsoTurno | null;
  /** El nombre de la CLI, para los textos. */
  agente: string;
  /** La CLI no informa de su consumo (Agy). */
  sinDatos: boolean;
}): JSX.Element | null;
```

- Devuelve `null` si `uso.turnos === 0` y no es `sinDatos`.
- La píldora usa `pickerPill`, lleva `data-testid="usage-meter"`, `aria-label="Consumo de la conversación"` y el texto de `meterLabel`. Con nivel `warn` o `full` añade la clase `text-warning`. No inventes colores.
- Al pulsar abre un `Popover` (lado `top`, 300 px de ancho) con tres bloques, cada uno con su rótulo en `text-sm text-muted-foreground`:
  1. **Contexto** (solo si hay porcentaje): una barra de 4 px (`bg-secondary` de fondo y `bg-primary` de relleno, o `bg-warning` con `warn` o `full`), y debajo «402 k de 1 M · 40 %». Con `full`: «Queda poco sitio: conviene empezar otra conversación.»
  2. **Esta conversación:** filas «Entrada», «Salida», «Coste» (solo si es mayor que 0) y «Turnos».
  3. **Último turno** (solo si `ultimo` no es `null`): «Entrada», «Salida» y «Coste».
- Con `sinDatos`: la píldora dice «Sin datos» y el `Popover` solo «{agente} no informa de su consumo.»
- Cada fila de datos lleva `data-testid` (`usage-in`, `usage-out`, `usage-cost`, `usage-turns`, `usage-context`).

**`ui/src/Composer.tsx`:** prop nueva `lastUsage: UsoTurno | null`. `<UsageMeter>` va en la fila de controles, entre `AgentPicker` y `ModePicker`. `sinDatos` es `provider?.id === "agy"`.

**`ui/src/ConversationPane.tsx`:** calcula `lastUsage` recorriendo los mensajes de la conversación desde el final y tomando el primer `uso` que no sea `null`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-09 -b task/OC-09-consumo-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-09
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-09` en `en_curso`, con `"rama": "task/OC-09-consumo-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-09: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Formatos

- **Archivos:** crea `ui/src/usage.ts` y `ui/src/usage.test.ts`.
- **Pasos:** escribe las cinco funciones y un test por cada ejemplo de sus comentarios, más: `contextPercent` con ventana `null`, con ventana 0 y con más tokens que ventana (devuelve 100 como máximo); `contextLevel` en 74, 75, 89 y 90.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- usage`

### Tarea 2. La píldora y su detalle

- **Archivos:** crea `ui/src/UsageMeter.tsx`.
- **Pasos:** escribe el componente del diseño.
- **Aceptación:** `typecheck` pasa; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. En el compositor

- **Archivos:** `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`.
- **Pasos:** aplica los dos últimos apartados del diseño.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/consumo.spec.js`.
- **Pasos:**
  1. «sin turnos no hay indicador»: en una conversación nueva, `usage-meter` no existe.
  2. «tras un turno, el indicador dice lo consumido»: envía `hola`, espera al final, `usage-meter` es visible; al pulsarlo, `usage-in` contiene `12`, `usage-out` contiene `5` y `usage-turns` contiene `1`.
  3. «dos turnos se suman»: tras un segundo mensaje, `usage-in` contiene `24`.
- **Aceptación:** los tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\consumo.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-09` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Un panel de contexto con el reparto por tipo de contenido.
- El consumo por proveedor o por ventana de uso (fase OC-22).
- Avisos de escritorio por contexto lleno.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| La fila de controles se desborda en un chat estrecho | La píldora debe poder encogerse: lleva `min-w-0` y su texto `truncate` |
| `formatTokens(1000000)` da «1000 k» | El paso a millones va antes que el de miles |
| El `Popover` se abre hacia abajo y lo tapa la ventana | Lado `top`, como el menú de permisos |
| La prueba 2 ve «17» en la píldora y falla | Es correcto: `fake-agent` no da ventana, así que la píldora muestra los tokens (12 + 5). La prueba mira el detalle, no la píldora |

## Definición de hecho

- La píldora aparece tras el primer turno que informa de su consumo y muestra porcentaje o tokens.
- El detalle muestra contexto, total y último turno, con los formatos de `usage.ts`.
- Con Agy dice que no hay datos.
- `usage.test.ts` y `consumo.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-09` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-09: el compositor muestra cuánto ocupa el contexto y cuánto ha consumido la conversación`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-09 de AgentForge V2: «Consumo y contexto: indicador en el compositor».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-09-consumo-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-08. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-09-consumo-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-09: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-09 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
