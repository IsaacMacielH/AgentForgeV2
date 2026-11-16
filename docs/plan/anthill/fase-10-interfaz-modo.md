# Fase 10. Interfaz: modo Anthill, workers y `/anthill`

**Tarea:** `AH-10` · **Rama:** `task/AH-10-interfaz-modo` · **Depende de:** AH-04 · **Toca:** `af-engine`, `ui/src`, `e2e`

## Objetivo

El usuario elige Anthill en el mismo botón donde elige Directo u Orquestar, marca qué modelos pueden usar los workers y puede empezar un enjambre escribiendo `/anthill <tarea>`.

Lee `docs/design-system.md` antes de tocar un `.tsx` (R10).

## Qué ve el usuario

- El botón de la forma de trabajo del cuadro de escribir ofrece tres opciones: **Directo**, **Orquestar** y **Anthill**.
- Con Anthill, debajo aparece:
  - **Coordinador:** una línea con la CLI y el modelo de la conversación, y el texto «Lo eliges en el selector de modelo».
  - **Workers:** una lista de casillas agrupada por CLI. Cada CLI disponible tiene una casilla «Predeterminado de la CLI» y una por cada modelo suyo. El primero marcado lleva la etiqueta «Por defecto», y cada uno de los otros marcados tiene la acción «Usar por defecto», que lo pone el primero.
  - Sin ninguno marcado: «Marca al menos un modelo para los workers».
- El botón dice «Anthill · 3 modelos».

## Tareas

### 1. Lógica pura (`ui/src/anthill.ts` y `ui/src/anthill.test.ts`)

```ts
export function modelKey(model: ModeloWorker): string            // "claude:sonnet" o "claude"
export function sameModel(a: ModeloWorker, b: ModeloWorker): boolean
export function toggleModel(list: ModeloWorker[], model: ModeloWorker): ModeloWorker[]   // quita si está; si no, añade al final
export function makeDefault(list: ModeloWorker[], model: ModeloWorker): ModeloWorker[]   // lo pone el primero
export function modeLabel(forma: FormaTrabajo, roles: number, models: number): string    // "Directo", "Orquestar · 3 roles", "Anthill · 2 modelos", "Anthill · 1 modelo"
export function stripAnthill(text: string): string | null       // "/anthill haz x" → "haz x"; si no empieza por /anthill, null
```

`modelKey` debe dar lo mismo que `model_key` del núcleo (apartado 3.2 de la guía). `stripAnthill` exige que tras `/anthill` venga un espacio, un salto de línea o el final: `/anthillx` no cuenta.

Tests: un caso por función, más `modelKey` con un modelo que contiene `/` y `:`.

### 2. El selector (`ui/src/AnthillPicker.tsx`, nuevo)

Componente `AnthillPicker({ conversation, providers, value, onChange })`. Mira `TeamPicker` en `ui/src/Team.tsx`: usa los mismos componentes, la misma fuente de modelos por CLI y el mismo estilo de casillas. `data-testid`: `anthill-picker`, `anthill-coordinator`, `anthill-model` (con `data-key={modelKey}` y `data-checked`), `anthill-default` y `anthill-empty`.

### 3. El botón de la forma de trabajo (`ui/src/Composer.tsx`)

Es el componente bajo el comentario «Directo u Orquestar, con su equipo».

1. Añade `{ value: "anthill", label: "Anthill" }` al `Segmented`, y cambia el `Tooltip` a «Directo: la CLI trabaja sola. Orquestar: reparte tareas entre roles. Anthill: un enjambre que se coordina en un tablero.»
2. Con `forma === "anthill"`, pinta `AnthillPicker` en lugar de `TeamPicker`.
3. `onChange` pasa a ser `(forma, equipo, anthill)`. Quien lo recibe envía `send({ type: "set_work_mode", conversation, forma, equipo, anthill })`.
4. Al elegir Anthill con la lista vacía, **no** envíes nada todavía: guarda la elección en un estado local, muestra el selector y envía cuando se marque el primero. Si el popover se cierra sin marcar ninguno, la forma no cambia.
5. La etiqueta del botón sale de `modeLabel`.
6. Si `set_work_mode` devuelve error, enséñalo con `useToast`.

### 4. `/anthill` en el núcleo (`crates/af-engine`)

Busca dónde `SendMessage` expande los comandos guardados que empiezan por `/` (los de `TextoGuardado`, tipo `Comando`). **Antes** de esa expansión:

1. Si el texto, sin espacios al principio, empieza por `/anthill` seguido de un espacio, un salto de línea o el final:
   - Si no queda texto detrás → `BadRequest`, «escribe la tarea después de /anthill».
   - Si la conversación ya está en Anthill: quita el prefijo y sigue.
   - Si no: toma la lista de `conversacion.anthill.modelos` y, si está vacía, la de su espacio. Si las dos están vacías → `BadRequest`, «elige antes los modelos de los workers en Anthill». Si no, llama a `set_work_mode(id, FormaTrabajo::Anthill, equipo actual, lista)`; si da error, devuélvelo. Después quita el prefijo y sigue.
2. Un comando guardado que se llame `anthill` ya no se alcanza. En la orden que guarda un `TextoGuardado`, rechaza el nombre `anthill` para el tipo `Comando`: `BadRequest`, «anthill es un comando de AgentForge».

Tests en `host.rs`: `slash_anthill_switches_the_mode_and_sends_the_rest` (el mensaje guardado del usuario es «haz x», sin el prefijo, y la conversación queda en Anthill), `slash_anthill_without_models_is_refused`, `slash_anthill_alone_is_refused`.

### 5. `/anthill` en el selector de «/» (`ui/src/Composer.tsx`)

En la lista de filas del disparador `/`, añade siempre la primera una fila fija: nombre `anthill`, descripción «Enjambre de agentes en paralelo con un tablero compartido. Gasta más cuota.», con el icono `Anthill`. Elegirla deja `/anthill ` en el campo, como un comando guardado. Con esta fila, `/` abre el selector aunque no haya comandos guardados.

Si al enviar el núcleo responde «elige antes los modelos…», abre el popover de la forma de trabajo con Anthill elegido (paso 4 de la tarea 3) y conserva el texto en el campo.

### 6. Icono

Añade `Anthill: "hive"` a `ICONS` en `ui/scripts/icons.mjs` y regenera (R10). Úsalo en la opción del `Segmented`, en la fila de `/` y en el botón cuando la forma es Anthill.

## Prueba de la ventana (`e2e/tests/anthill-modo.spec.js`, R12)

1. Abre una conversación, abre el botón de la forma de trabajo y elige Anthill: aparece `anthill-picker` y `anthill-empty`.
2. Marca un modelo: el botón dice «Anthill · 1 modelo» y `data-forma` es `anthill`.
3. Vuelve a Directo. Escribe `/`, elige la fila `anthill`, escribe «context» y envía: el botón vuelve a decir «Anthill · 1 modelo» y la respuesta de `fake-agent` contiene «la conversación está en Anthill».

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-core-host --test host anthill
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e; npx --no-install playwright test tests\anthill-modo.spec.js
```

## Hecho cuando

Todo pasa, y Directo y Orquestar se eligen y se ven igual que antes (ejecuta también la prueba de Playwright que ya cubre Orquestar).
