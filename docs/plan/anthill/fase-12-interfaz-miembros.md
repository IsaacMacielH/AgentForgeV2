# Fase 12. Interfaz: Miembros

**Tarea:** `AH-12` · **Rama:** `task/AH-12-interfaz-miembros` · **Depende de:** AH-08, AH-11 · **Toca:** `ui/src`, `e2e`

## Objetivo

La pestaña Miembros del panel Anthill: quién hay, qué hace cada uno y si el enjambre espera al usuario.

Referencia visual: `capturas/04-miembros-en-marcha.png`, `05-miembros-al-terminar.png` y `07-miembros-retirados.png`.

## Tareas

### 1. Lógica pura (`ui/src/anthillMembers.ts` y su `.test.ts`)

```ts
export function needsYou(h: Hormiguero): boolean
export type Sections = { coordinator: Miembro; active: Miembro[]; standingBy: Miembro[]; team: Miembro[]; retired: Miembro[] }
export function sections(h: Hormiguero): Sections
export function stateLabel(m: Miembro): string
export function liveCount(h: Hormiguero): number
export function searchMembers(list: Miembro[], query: string): Miembro[]
```

- El monitor (`papel === "monitor"`) no sale en ninguna sección ni cuenta.
- `needsYou`: el hormiguero no está `terminado`, el coordinador está `esperando`, su `leido_hasta` es igual a `cabeza` y ningún worker está `trabajando`.
- `sections`: `retired` son los `eliminado`. Si el hormiguero está `terminado`, todos los workers vivos van a `team`, y `active` y `standingBy` quedan vacías. Si no: `active` los `trabajando`; `standingBy` los `esperando` y los `detenido`. Dentro de cada sección, por orden alfabético.
- `stateLabel`: `trabajando` → «Trabajando»; `esperando` con `despertar: "menciones"` → «Espera a que lo nombren»; con `"cualquiera"` → «Espera cualquier mensaje»; `detenido` → «Detenido: un mensaje que lo nombre lo reanuda»; `eliminado` → «Retirado».
- `liveCount`: miembros no eliminados que no son el monitor. Es el número de la pestaña (corrige el de la fase 11 para que use esta función).

Tests: `needsYou` con sus cuatro condiciones, una a una; `sections` en marcha, terminado y con retirados.

### 2. La pestaña (`ui/src/AnthillMembers.tsx`)

- Buscador «Buscar miembros» (`anthill-members-search`).
- **El coordinador**, siempre el primero (`anthill-member-row`, `data-name="coordinator"`):
  - Si `needsYou`: etiqueta «Te necesita» con `text-warning` (o el token de atención del sistema de diseño) y, debajo, «Espera tu respuesta en el chat».
  - Si no: «Coordinador» y, debajo, su último mensaje recortado a una línea.
  - A la derecha: su modelo (`modelKey`) y `#seq` de su último mensaje.
- **Secciones**, cada una con su título en versalitas y su número, y oculta si está vacía: «ACTIVOS», «EN ESPERA», «EQUIPO» y «RETIRADOS». «RETIRADOS» nace plegada (`anthill-retired-toggle`).
- **Una fila por worker** (`anthill-member-row`, `data-name`, `data-state`):
  - Línea 1: un punto de estado, `@nombre`, `stateLabel` y, a la derecha, el modelo y `#seq` de su último mensaje. Si tiene worktree, un icono con la ruta en su tooltip.
  - Línea 2: su encargo, recortado a una línea. Sale del mensaje `encargo` del tablero, sin el `@nombre ` inicial. Si el tablero no está cargado, nada.
  - Línea 3: en «ACTIVOS», lo que hace ahora: el `resumen` de la última llamada a herramienta en marcha de su conversación, si el store ya tiene sus mensajes; si no, nada. **No pidas mensajes solo para esto.** En las demás secciones, su último mensaje recortado a una línea.
  - Los retirados, con el nombre tachado.
- **Pulsar una fila** abre la conversación de ese miembro, igual que al pulsarla en la barra lateral. La del coordinador abre la conversación coordinadora.
- El punto de estado: relleno con el token de éxito para `trabajando`, hueco para `esperando`, atenuado para `detenido` y `eliminado`. Usa las clases que ya use la barra lateral para los estados de una conversación.

## Prueba de la ventana (`e2e/tests/anthill-miembros.spec.js`)

1. Conversación en Anthill. `add` de `rapido` con encargo `hola` y de `lento` con encargo `calla espera 30000`, en ese orden: la publicación de rapido se sirve antes de que el turno largo de lento acapare el núcleo (los dos workers comparten carpeta y, por Q18, un solo escritor por carpeta, sus turnos van en cola), y así la cabecera se asienta en «1 trabajando · 2 esperando» con lento aún trabajando. La captura de «en marcha» se toma justo tras este paso, dentro de esa ventana estable.
2. Pestaña Miembros: `lento` está en «ACTIVOS» con «Trabajando». `rapido` pasa a «EN ESPERA».
3. Cuando `lento` termina y nadie trabaja, la fila del coordinador dice «Te necesita».
4. `kill` de `rapido`: desaparece de «EN ESPERA», y «RETIRADOS 1» lo muestra al desplegarla.
5. Pulsar la fila de `lento` abre su conversación (`Anthill · lento`).

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e; npx --no-install playwright test tests\anthill-miembros.spec.js
```

## Hecho cuando

Todo pasa y la pestaña se actualiza sola al cambiar el estado de un miembro, sin recargar ni pedir nada al núcleo.
