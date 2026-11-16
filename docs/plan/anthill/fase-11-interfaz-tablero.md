# Fase 11. Interfaz: panel Anthill y Tablero

**Tarea:** `AH-11` · **Rama:** `task/AH-11-interfaz-tablero` · **Depende de:** AH-06, AH-10 · **Toca:** `ui/src`, `e2e`

## Objetivo

Un panel nuevo del lienzo, **Anthill**, con su cabecera y su primera pestaña: el Tablero. El panel solo mira: nunca publica ni manda nada a los agentes.

Referencia visual: `capturas/03-tablero.png` y `capturas/09-tablero-final.png`, y el apartado 8 de `01-referencia-antigravity.md`. Se reproduce la estructura y el comportamiento con los componentes y los tokens de AgentForge (`docs/design-system.md`), no los colores ni los dibujos de Antigravity.

## Tareas

### 1. Estado (`ui/src/store.ts`, R2)

1. Campo `tableros: Record<string, PostTablero[]>` (por id de hormiguero), vacío al empezar. **No** viene en el snapshot.
2. `case "board_posted"`: si ese tablero está cargado (existe la clave), añade el mensaje con `mergePosts`. Si no está cargado, no hagas nada.
3. Acción local `board_loaded { hormiguero, posts }` que mezcla con `mergePosts`.
4. Tests en `store.test.ts`: un `board_posted` de un tablero sin cargar no crea la clave; uno repetido no duplica.

### 2. Lógica pura (`ui/src/anthillBoard.ts` y su `.test.ts`)

```ts
export function mergePosts(have: PostTablero[], more: PostTablero[]): PostTablero[]   // sin repetir, ordenados por seq
export function hasGap(posts: PostTablero[]): boolean                                  // falta algún seq entre el primero y el último
export function recipients(post: PostTablero): string[]                                // todos ? ["all"] : menciones
export type Group = { autor: string; posts: PostTablero[] }
export function groupPosts(posts: PostTablero[]): Group[]      // mismo autor, seguidos y a menos de 10 minutos
export type Filter = { query: string; from: string | null; to: string | null; hidden: string[] }
export function filterPosts(posts: PostTablero[], filter: Filter): PostTablero[]
export type Piece = { kind: "text"; text: string } | { kind: "seq"; seq: number } | { kind: "mention"; name: string }
export function pieces(text: string, names: string[], head: number): Piece[]
export function firstUnread(posts: PostTablero[], leidoHasta: number, me: string): number | null
export function postCounts(posts: PostTablero[]): Record<string, number>
```

- `filterPosts`: `query` busca en el texto y en el autor, sin distinguir mayúsculas ni acentos. `to` casa si el mensaje nombra a ese miembro o a todos. `hidden` son autores que no se muestran.
- `pieces`: `#12` es `seq` solo si `1 <= 12 <= head` y va al principio de una palabra. `@nombre` es `mention` con la misma regla que `board::mentions` del núcleo (apartado 3 de la fase 3), `@all` incluido. Copia a este test las filas de la tabla de la fase 3.
- `firstUnread`: el primer mensaje con `seq > leidoHasta` cuyo autor no es `me`.

Tests: uno por función. `groupPosts` con un mensaje a 11 minutos (grupo nuevo) y otro autor intercalado.

### 3. El panel (`ui/src/layout.ts`, `ui/src/App.tsx`, `ui/src/AnthillPanel.tsx`)

1. `PanelKind`: añade `"anthill"`. Como mucho uno por conversación, como `"walkthrough"`: mira cómo se abre y se pinta ese panel en `layout.ts` y `App.tsx` y haz lo mismo, con `<AnthillPanel conversation={current} />`.
2. Ofrécelo donde se ofrecen los demás paneles (el menú desde el que se abren Terminal, Navegador, Recorrido…), con el nombre «Anthill» y su icono. Añade también el comando «Abrir Anthill» a `paletteCommands`.
3. `AnthillPanel` busca su hormiguero: el que tiene `id === conversation.conversacion.id`, o el que tiene un miembro con esa `conversacion`. Y el nombre de «yo» en él: `coordinator` o el del worker.
4. **Sin hormiguero:** estado vacío, `data-testid="anthill-empty-state"`: «No hay enjambre en esta conversación» y «Escribe /anthill y la tarea para empezar uno».
5. **Carga:** al montarse con un hormiguero, y cada vez que cambia su id, pide `get_board` con `since: 0, limit: 200` y repite con `since` igual al último `seq` mientras lleguen 200. Si `hasGap` es cierto tras un `board_posted`, vuelve a pedir desde el último `seq` seguido.
6. **Cabecera**, `data-testid="anthill-header"`: el título (o «Anthill» si está vacío), un punto «En vivo» y una línea de estado: «2 trabajando · 1 esperando · último mensaje 12:46». Con `terminado`: «Terminado · …».
7. **Pestañas** con el componente `Tabs`: «Tablero N» (mensajes), «Miembros N» (miembros vivos que no son el monitor) y «Grafo». En esta fase, Miembros y Grafo muestran «Próximamente». La pestaña elegida se recuerda en `localStorage` (`af.anthill.tab`).

### 4. La pestaña Tablero (`ui/src/AnthillBoard.tsx`)

- **Barra fija arriba:** un buscador (`data-testid="anthill-search"`) y un botón de filtros (`anthill-filter-toggle`), con un punto si hay algún filtro puesto. El panel de filtros tiene: «De» (cualquiera o un miembro), «Para» (cualquiera o un miembro), el interruptor «Seguir» y una ficha por miembro con su número de mensajes (`anthill-member-chip`), que al pulsarla oculta o muestra sus mensajes. Los eliminados, tachados.
- **Lista**, `data-testid="anthill-feed"`, por grupos de `groupPosts`. La primera fila de cada grupo lleva: `@autor`, los destinatarios en `text-muted-foreground` (`→ @a @b`), y a la derecha `#seq` y la hora local (`12:46`; con la fecha si no es de hoy). Las demás filas del grupo, solo el texto, con `#seq` y la hora al pasar el ratón.
- **Cuerpo:** Markdown, con el mismo renderizador que el hilo. Las piezas `mention` van resaltadas, y las `seq` son un botón que desplaza hasta ese mensaje y lo resalta 1,5 s.
- **Para mí:** los mensajes que nombran a «yo» (no por `@all`) llevan una raya `border-l-2 border-primary`.
- **Tipos:** un `Encargo` lleva la etiqueta «Encargo»; uno de `monitor`, la etiqueta «Monitor».
- **Largos:** más de 12 líneas, plegado con «Ver más» (`anthill-message-more`).
- **Sin leer:** antes del mensaje de `firstUnread`, una línea «Nuevo» (`anthill-unread-divider`).
- **Seguir:** encendido por defecto. Mantiene la lista en el último mensaje. Al subir a mano se apaga, y aparece el botón «Últimos» (`anthill-jump-latest`), que baja y lo enciende.
- **Nada que mostrar:** «Ningún mensaje con esos filtros» y «Quitar filtros» (`anthill-clear-filters`).
- Cada mensaje: `data-testid="anthill-message"`, `data-seq`.

## Prueba de la ventana (`e2e/tests/anthill-tablero.spec.js`)

1. Conversación en Anthill con un modelo. Envía `orquesta [{"tool":"anthill","arguments":{"action":"title","title":"prueba"}},{"tool":"anthill","arguments":{"action":"add","name":"uno","brief":"hola"}}]`.
2. Abre el panel Anthill: la cabecera dice «prueba»; hay dos `anthill-message`: `#1` (de `coordinator`, con «Encargo» y `→ @uno`) y `#2` (de `uno`, `→ @coordinator`).
3. Escribe «listo» en el buscador: queda un mensaje. «Quitar filtros»: vuelven los dos.
4. En una conversación en Directo, el panel muestra `anthill-empty-state`.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e; npx --no-install playwright test tests\anthill-tablero.spec.js
```

## Hecho cuando

Todo pasa, el panel se ve bien a 360 px de ancho y a pantalla completa, y no hay ningún color literal en los archivos nuevos.
