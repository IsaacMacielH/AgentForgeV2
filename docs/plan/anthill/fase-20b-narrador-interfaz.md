# Fase 20b. Narrador y Resumen: interfaz

**Tarea:** `AH-20` · **Rama:** `task/AH-20-narrador-interfaz` · **Depende de:** AH-20a · **Toca:** `ui/src`, `e2e`, documentación

El diseño es el de [fase-20-opcional-narrador.md](fase-20-opcional-narrador.md): no lo cambies. Esta ficha concreta la parte de interfaz; el núcleo ya está en la [20a](fase-20a-narrador-nucleo.md), fusionada antes de empezar esta.

Sin vista no hay nada nuevo que ver, y el panel queda como está. El componente se llama `AnthillResumen.tsx` y la lógica pura `anthillView.ts`: no pueden llamarse `AnthillResumen.tsx` y `anthillResumen.ts`, que en Windows solo se diferencian por la `A`, como ya pasó con `AnthillTablero` frente a `anthillBoard` (AH-11).

## Tareas

### 1. El interruptor (`AnthillPicker.tsx`)

Debajo de los modelos de workers, un `Group` «Resumen del enjambre»:

- Un `Switch` `data-testid="anthill-narrator-switch"` con su etiqueta. Encendido: `value.narrador` con el modelo elegido; apagado: `narrador: null`.
- Encendido, un `Select` `data-testid="anthill-narrator-model"` con los modelos marcados (`value.modelos`, etiquetados con `modelKey`). Sin modelos marcados, el `Switch` deshabilitado y la nota de «Marca al menos un modelo» que ya existe más arriba.
- El modelo elegido se guarda en el `EquipoAnthill` que el compositor ya manda con `set_work_mode`. Si el enjambre ya está creado y el núcleo lo rechaza, el `BadRequest` llega al toast, como los demás errores de `set_work_mode`: no hace falta deshabilitar nada.

### 2. Lógica pura (`anthillView.ts`, nuevo)

```ts
/** Cuántos mensajes de ventaja hacen «desactualizado» el resumen. */
export const STALE_GAP = 10;

/** Hace cuánto, en palabras: «hace 30 s», «hace 5 min», «hace 2 h». */
export function agoLabel(ms: number, ahoraMs: number): string;

/** La línea de estado de la vista: «Leyó hasta el #12 · hace 3 min». */
export function statusLine(vista: Vista, ahoraMs: number): string;

/** Si el resumen va atrasado: la cabeza le saca STALE_GAP mensajes. */
export function isStale(vista: Vista, cabeza: number): boolean;

/** Los tramos de un hilo, por su id, en el orden del hilo. */
export function tramosOf(vista: Vista, hilo: HiloVista): TramoVista[];

/** La etiqueta de un estado: En cola, Activo, Bloqueado, Revisión, Hecho, Fallido. */
export function estadoLabel(estado: EstadoTramo): string;

/** La etiqueta de un tipo de atención: Decisión, Fallo, Revisión, Atasco, Cuota, Error, Aviso. */
export function tipoLabel(tipo: TipoAtencion): string;

/** La etiqueta de una gravedad: Alta, Media, Baja. */
export function gravedadLabel(gravedad: Gravedad): string;
```

Tests en `anthillView.test.ts`, con una vista de fixture: `agoLabel` por tramos (menos de un minuto, minutos, horas), `statusLine`, `isStale` justo en el límite (`cabeza - hasta_seq` de 10 sí y de 9 no), `tramosOf` con un id que no está, y las tres etiquetas completas.

### 3. La pestaña (`AnthillResumen.tsx`)

Solo pinta la `vista` validada que llega dentro del `hormiguero`; sin HTML del narrador ni página propia. De arriba abajo, en una `ScrollArea`:

- **La línea de estado**: `data-testid="anthill-resumen-status"` con `statusLine`. Si `isStale`, al lado una insignia `data-testid="anthill-resumen-stale"` con «Desactualizado», en el tono de aviso.
- **El objetivo**: el `titulo` en destacado y la `linea` debajo.
- **El resumen**: su texto, como el Markdown del hilo (`IncrementalMarkdown`).
- **Lo que pide atención**: una sección «Atención» con un elemento por `atencion`, `data-testid="anthill-resumen-attention"`: chips de `tipoLabel` y `gravedadLabel` (la gravedad alta en el tono de peligro), el `titulo` y el `por_que`. Ya viene ordenada del motor: no la reordenes.
- **Los hilos**: una sección «Hilos» con un `data-testid="anthill-resumen-hilo"` por hilo: `titulo`, chip de `estadoLabel`, `objetivo` y `ahora`; debajo, sus tramos con `data-testid="anthill-resumen-tramo"`: `titulo`, `estadoLabel`, `responsables` y `nota`.
- **Hitos y riesgos**: dos secciones, «Hitos» y «Riesgos», con un elemento por nota y su `texto`.

**Las referencias** de cada elemento: una `{seq}` es un botón `data-testid="anthill-resumen-ref"` con `#N`; una `{miembro}`, otro con `@nombre`. La `seq` lleva al Tablero y el miembro a su conversación: la pestaña recibe `onSeq: (seq: number) => void` y `onOpen: (conversacion: string) => void`, y las que van con `sin_verificar` se pintan atenuadas, con un `Tooltip` «Sin verificar: no está en el tablero» y sin llevar a ningún sitio.

Los miembros sin conversación (el monitor, o un eliminado) no llevan a ningún sitio: el botón no se pinta como enlace.

### 4. `AnthillPanel.tsx`

- El tipo de pestaña gana `"resumen"` y `parseTab` lo acepta.
- Con vista, la pestaña va **primera**: `[{ id: "resumen", label: "Resumen" }, …]`. Sin vista, no está, como si no existiera. Sin contador: no es una lista.
- `jumpSeq: number | null` en el estado del panel. `AnthillResumen` llama a `onSeq(seq)`; el panel cambia a `"tablero"` y apunta el `jumpSeq`.
- `AnthillTablero` gana la prop `jumpTo: number | null`: un efecto la atiende cuando cambia ella o la lista visible, llamando a su `goToSeq` y devolviendo `null` al panel (`onJumped`). Si la fila aún no está montada, el efecto vuelve a intentarse cuando cambien los mensajes.

### 5. Que el narrador no salga donde no cuenta

- `anthillMembers.ts`: `liveCount` excluye también al `narrador` (junto al `monitor`); `sections` ya filtra por `papel === "worker"`, así que la pestaña Miembros no lo enseña.
- `anthillGraph.ts`: los nodos excluyen al `narrador` (hoy excluyen al `monitor`); el narrador nunca publica, así que las aristas no cambian.
- `anthill.ts`: `workerOf` y `workerTitle` aceptan también `papel === "narrador"`, para que su hilo se llame «Anthill · narrador» y cuelgue del coordinador como el de cualquier worker; `hasLiveWorkers` y `runningLine` siguen contando solo workers. El hilo del narrador es de solo lectura como el de todos: ya lo rechaza el núcleo por su `hormiga`.
- `rows.ts` y `anthill.ts`: `isAnthillTool` gana `publish_view`, y `callLabel` la traduce como «Publicó el resumen». Su hilo se lee bien desde el primer día.

### 6. Manual

En `docs/usuario/anthill.md`:

- En «Empezar», tras los modelos de workers, un párrafo del interruptor «Resumen del enjambre»: qué hace, que cuesta un turno por mensaje del tablero, y que se elige al crear el enjambre.
- Tras la parte del panel, una sección «El resumen del enjambre»: la pestaña, la línea de estado y lo de «desactualizado», y que los `#N` llevan al Tablero. Una captura, `capturas/23-resumen.png`, con la spec de abajo y `CAPTURAS=1`. El índice de capturas, al día.

## Prueba de ventana (`e2e/tests/anthill-resumen.spec.js`)

Como `anthill-ayudantes.spec.js`: conversación en Anthill, `claude:sonnet` de worker y el narrador encendido:

1. Marca el modelo; enciende `anthill-narrator-switch` y elige el modelo en `anthill-narrator-model`.
2. Envía `orquesta [...]` con `title` y `add` de `parser` con encargo `calla`. El narrador arranca solo: espera a ver «Vista publicada.» en su hilo o, mejor, a que la pestaña aparezca.
3. El panel: la pestaña «Resumen» existe y va la primera. Su línea de estado «Leyó hasta el #1 · hace …»; el objetivo «Prueba»; el elemento de atención «Aviso de prueba»; el hito «Hito de prueba»; el tramo con su responsable.
4. Pulsar el `#1` de una referencia: la pestaña cambia a Tablero y el mensaje #1 queda resaltado.
5. Sin encender el interruptor, en otra conversación, no hay pestaña «Resumen».
6. Con `CAPTURAS=1`, la captura para el manual.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
npx playwright test tests/anthill-resumen.spec.js
npx playwright test tests/anthill-modo.spec.js tests/anthill-tablero.spec.js tests/anthill-miembros.spec.js tests/anthill-grafo.spec.js tests/anthill-hilo.spec.js
```

La última línea es la regresión: el modo, el tablero, los miembros, el grafo y el hilo siguen igual sin narrador.

## Hecho cuando

La spec pasa con la vista fija de `fake-agent`, las referencias llevan al Tablero y a los hilos, la captura queda en el manual y, sin narrador, el panel es exactamente el de antes y la regresión va en verde.
