# Fase 19b. Canales: interfaz

**Tarea:** `AH-19` · **Rama:** `task/AH-19-canales-interfaz` · **Depende de:** AH-19a · **Toca:** `ui/src`, `e2e`, documentación

El diseño es el de [fase-19-opcional-canales.md](fase-19-opcional-canales.md): no lo cambies. Esta ficha concreta la parte de interfaz; el núcleo ya está en la [19a](fase-19a-canales-nucleo.md), fusionada antes de empezar esta.

El panel solo mira, como siempre: pinta `hormiguero.canales` y `post.canal`, que ya llegan con `AnthillChanged` y `BoardPosted`, y no manda nada al núcleo.

## Tareas

### 1. `anthillBoard.ts` (puro)

```ts
/** El canal de un mensaje: `main` si no tiene. */
export function canalOf(post: PostTablero): string;

/** Los mensajes de un canal: `null` es «todo», `main` los de main. */
export function postsOfCanal(posts: PostTablero[], canal: string | null): PostTablero[];
```

Tests en `anthillBoard.test.ts`: `canalOf` con y sin canal; `postsOfCanal` con `null` (todo), `main` (solo los de main), un canal con y sin mensajes.

### 2. La franja de canales (`AnthillTablero.tsx`)

- Prop nueva: `canales: Canal[]`, que `AnthillPanel` saca de `hormiguero.canales`.
- Entre la barra de búsqueda y el feed, una franja `data-testid="anthill-channels"` con un botón por vista: primero `Todo`, luego `#main`, y un botón por canal. Solo se pinta si hay algún canal. Los archivados van al final, con la mitad de opacidad y un `Tooltip` «Archivado: se lee, pero no se publica».
- Cada botón: `data-testid="anthill-channel"` y `data-canal` con su valor (`"*"`, `main` o el nombre). El elegido, con `aria-pressed="true"`. Sin contadores: el de la pestaña Tablero ya cuenta todos.
- Estado: `canal: string | null` (`null` es «Todo»). El filtro va antes que los demás: `postsOfCanal(posts, canal)` y sobre eso el `filterPosts` de siempre. La línea de «Nuevo» y el «Seguir» siguen funcionando sobre lo que se ve.
- «Quitar filtros» también vuelve a `Todo`.

### 3. La ficha `#canal` de cada mensaje (`AnthillTablero.tsx`)

En `MessageRow`, junto a la etiqueta de `Encargo` y a los destinatarios, una ficha `data-testid="anthill-message-channel"` con `#{post.canal}` para los mensajes que no son de `main`. Mismo estilo que `Etiqueta`, con el `Tooltip` del tema del canal si lo tiene. Pulsarla elige ese canal en la franja.

### 4. Los canales en Miembros (`anthillMembers.ts` y `AnthillMiembros.tsx`)

```ts
/** Los canales de un miembro, como se pintan: `#ui · #core`, o null si no tiene. */
export function channelsLabel(m: Miembro): string | null;
```

- `channelsLabel` en `anthillMembers.ts`, con tests en `anthillMembers.test.ts`: sin canales, uno, dos, y un eliminado (que sigue con los suyos).
- En `WorkerRow`, debajo del encargo, una línea `data-testid="anthill-member-channels"` con `Canales: {label}`, solo si hay canales. Vale igual para los ayudantes. La fila del coordinador no lleva nada: él lo ve todo.

### 5. `AnthillPanel.tsx`

Pasa `canales={hormiguero.canales}` a `AnthillTablero`. Nada más: los tipos generados (`Canal.ts`, `PostTablero.ts`, `Miembro.ts`, `Hormiguero.ts`) ya vienen regenerados de la 19a.

### 6. Manual

En `docs/usuario/anthill.md`, tras lo del tablero del panel, una sección «Canales»: qué son, que solo se ve la franja si los hay, y que un mensaje de otro canal solo te llega si te nombra. Una captura, `capturas/22-canales.png`, hecha con la spec de abajo y `CAPTURAS=1`, como las de AH-12. El índice de capturas va al día.

## Prueba de ventana (`e2e/tests/anthill-canales.spec.js`)

Como `anthill-ayudantes.spec.js`: una conversación en Anthill con `claude:sonnet` de modelo de worker y el coordinador guiado con `orquesta [...]`:

1. `title`, `channel{op:"create", channel:"ui", topic:"la interfaz"}` y `add` de `parser` con `channels:["ui"]` y encargo `calla` (así el enjambre acaba en reposo y el tablero solo lleva el encargo, en `ui`).
2. El panel: la franja `anthill-channels` está, con `Todo`, `#main` y `#ui`. Sin canales no está (se comprueba en otra conversación antes de crearlos).
3. `#ui` elegido: el encargo se ve y lleva la ficha `anthill-message-channel` con `#ui`. `#main` elegido: «Ningún mensaje con esos filtros», porque el encargo está en `ui`.
4. Pulsar la ficha del mensaje elige su canal.
5. La pestaña Miembros: la fila de `parser` enseña `anthill-member-channels` con `Canales: #ui`; la del coordinador no tiene nada.
6. Con `CAPTURAS=1`, la captura para el manual.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
npx playwright test tests/anthill-canales.spec.js
npx playwright test tests/anthill-tablero.spec.js tests/anthill-miembros.spec.js tests/anthill-ayudantes.spec.js tests/anthill-grafo.spec.js
```

La última línea es la regresión: el tablero y los miembros siguen pintando igual sin canales. Si `compilar.ps1` ya dejó la ventana armada de un paso anterior, no la recompiles.

## Hecho cuando

La spec pasa, las capturas quedan en `docs/usuario/capturas/` y el manual enseña los canales. Sin canales, el panel es idéntico al de antes: la franja no está y la regresión va en verde.
