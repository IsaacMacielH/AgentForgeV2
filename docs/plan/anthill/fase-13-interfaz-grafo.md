# Fase 13. Interfaz: Grafo y repetición

**Tarea:** `AH-13` · **Rama:** `task/AH-13-interfaz-grafo` · **Depende de:** AH-11 · **Toca:** `ui/src`

## Objetivo

La pestaña Grafo: quién nombra a quién, y una repetición paso a paso de cómo se fue hablando el enjambre.

Referencia visual: `capturas/06-grafo.png`.

## Tareas

### 1. Lógica pura (`ui/src/anthillGraph.ts` y su `.test.ts`)

```ts
export type Edge = { from: string; to: string; count: number; viaAll: boolean }
export type GraphNode = { name: string; x: number; y: number; state: EstadoMiembro; allCount: number; loose: number }
export function edges(posts: PostTablero[], names: string[], upTo: number, expandAll: boolean): Edge[]
export function nodes(members: Miembro[], posts: PostTablero[], upTo: number, hideInactive: boolean, keep: string[], width: number, height: number): GraphNode[]
export function stepDelays(posts: PostTablero[], pacing: "even" | "real", speed: number): number[]
export function summary(posts: PostTablero[]): string        // "6 mensajes en 2 min 49 s"
```

- `edges` cuenta solo los mensajes con `seq <= upTo`. Una mención directa suma 1 a la arista `autor → nombrado`. Un mensaje con `todos`: con `expandAll`, suma 1 a una arista `viaAll: true` hacia cada uno de los demás; sin `expandAll`, no crea aristas (va al `allCount` del nodo). Dos aristas con el mismo par y el mismo `viaAll` son una, con su `count`.
- `nodes`: los miembros que no son el monitor, repartidos en un círculo centrado en (`width/2`, `height/2`) con radio `0.38 * min(width, height)`, empezando arriba y en el orden de `members`. El coordinador, el primero. `allCount`: sus mensajes con `todos`. `loose`: sus mensajes sin menciones ni `todos`. Con `hideInactive`, fuera los eliminados y los que no han publicado ni han sido nombrados hasta `upTo`, salvo los de `keep`.
- `stepDelays`: una espera en milisegundos por cada paso entre mensajes. `even`: `700 / speed`. `real`: la diferencia real de `ms`, dividida por `speed` y acotada entre 150 y 3000.

Tests: `edges` con dos menciones repetidas (una arista, `count` 2), con `@all` plegado y desplegado; `nodes` con el coordinador arriba; `stepDelays` en los dos ritmos y con sus cotas.

### 2. La pestaña (`ui/src/AnthillGraph.tsx`)

Un SVG que ocupa el ancho del panel, sin ninguna dependencia nueva.

- **Nodos:** una píldora con un punto de estado y el nombre. Si `allCount > 0` y «Desplegar @all» está apagado, una insignia `@all N`. Si `loose > 0`, un borde de puntos.
- **Aristas:** una línea curva con punta de flecha, de grosor `1 + min(count, 6)`, y su número a mitad de camino. Las `viaAll`, discontinuas. Todo con `currentColor` y clases del tema: ningún color literal.
- **Repetición**, encima del grafo:
  - Botones «Al principio», «Anterior», «Reproducir» o «Pausa» y «Siguiente» (`IconButton` con su `label`), un deslizador de 1 a la cabeza, y la píldora «En vivo».
  - `upTo` es la posición del deslizador. En vivo, `upTo` sigue a la cabeza. Mover el deslizador o pulsar un botón sale del modo en vivo; «En vivo» vuelve.
  - Reproducir avanza de uno en uno con las esperas de `stepDelays` y se detiene al llegar a la cabeza.
  - La arista del mensaje actual se resalta. Debajo se lee ese mensaje: `#seq @autor → @destinatarios` y su primera línea.
- **Opciones:** `summary`, los interruptores «Ocultar inactivos» y «Desplegar @all» (apagados por defecto), el ritmo («Uniforme» o «Real») y la velocidad (1×, 2×, 4×).
- **Leyenda:** «→ mención; el grosor es el número de veces», «⇢ por @all», «borde de puntos: publicó sin nombrar a nadie».
- Con `prefers-reduced-motion` o el ajuste «Reducir movimiento», sin animaciones: los cambios son instantáneos.
- `data-testid`: `anthill-graph`, `anthill-graph-node` (con `data-name`), `anthill-graph-edge` (con `data-from` y `data-to`), `anthill-replay-play`, `anthill-replay-slider` y `anthill-replay-live`.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
```

Además, a mano con `fake-agent`: un enjambre con tres workers y la pestaña Grafo abierta. Comprueba que el número de aristas coincide con las menciones del Tablero y que «Reproducir» recorre todos los mensajes y se para. Dilo en la nota del tracker.

## Hecho cuando

Los tests pasan, el grafo no se sale del panel a 360 px de ancho, y con 9 nodos (el coordinador y 8 workers) los nombres se leen.
