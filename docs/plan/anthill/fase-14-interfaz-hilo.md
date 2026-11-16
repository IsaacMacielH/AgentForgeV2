# Fase 14. Interfaz: el hilo, la barra lateral y el manual

**Tarea:** `AH-14` · **Rama:** `task/AH-14-interfaz-hilo` · **Depende de:** AH-09, AH-12 · **Toca:** `ui/src`, `e2e`, `docs/usuario`

## Objetivo

Que Anthill se entienda desde el chat, sin abrir el panel: qué ha hecho el coordinador, cuántos workers trabajan y dónde están sus conversaciones. Y el manual de usuario. Al terminar esta fase, el dueño puede usar Anthill.

## Tareas

### 1. Lógica pura (`ui/src/anthill.ts`, ampliar, con tests)

```ts
export function isAnthillTool(name: string): boolean
export function toolLabel(name: string, input: unknown, output: string | null): string
export function runningLine(h: Hormiguero): string | null
export function workerTitle(h: Hormiguero, conversacion: string): string | null
```

- `isAnthillTool`: el nombre de la herramienta, tal como llega de cada CLI, termina en `anthill`, `post_message`, `read_board` o `anthill_wait` tras quitarle el prefijo del servidor MCP. Mira cómo llegan los nombres de `delegate_task` en el hilo (por ejemplo `mcp__agentforge__delegate_task`) y acepta las mismas formas.
- `toolLabel`:

  | Llamada | Etiqueta |
  |---|---|
  | `anthill` `add` | «Añadió a @parser» · con grupo, «Añadió a @lint (3)» |
  | `anthill` `kill` | «Retiró a @parser» |
  | `anthill` `status` | «Miró el estado del enjambre» |
  | `anthill` `models` | «Miró los modelos disponibles» |
  | `anthill` `title` | «Tituló el enjambre: …» |
  | `anthill` `model` | «Cambió a @parser a claude:opus» |
  | `post_message` | «Publicó #7 en el tablero» (el `seq` sale del resultado; sin resultado, «Publica en el tablero») |
  | `read_board` | «Leyó el tablero» · con `status`, «Miró quién hay» |
  | `anthill_wait` | «Espera en el tablero» |

  Si el resultado es un error, la etiqueta es la de la llamada más « (rechazado)».
- `runningLine`: «2 workers trabajando», «1 worker trabajando», o `null` si no trabaja ninguno.
- `workerTitle`: «Anthill · parser» para la conversación de un miembro; `null` si no lo es.

### 2. El hilo (`ui/src/Transcript.tsx`)

1. Una `Parte` de tipo `tool_call` cuya herramienta es `isAnthillTool` se pinta con `toolLabel` como resumen y el icono `Anthill`. Al desplegarla se ve su entrada y su salida, como cualquier otra herramienta.
2. En la conversación coordinadora, bajo el último mensaje del agente que tenga una llamada de Anthill, un botón «Abrir Anthill» (`data-testid="open-anthill"`) que abre el panel de la fase 11, o lo enfoca si ya está abierto.
3. Bajo ese mismo mensaje, mientras `runningLine` no sea `null`, su texto en `text-muted-foreground` (`data-testid="anthill-running"`).
4. En el hilo de un worker, arriba, una franja fija: «Worker @parser del enjambre «título». Lo lleva su coordinador.», con un enlace «Ir al coordinador». Mira la franja que ya tienen los hilos de los workers de Orquestar y haz la equivalente.

### 3. La barra lateral (`ui/src/Sidebar.tsx`, `ui/src/tasks.ts`)

Las conversaciones de los workers de Orquestar ya salen anidadas bajo su orquestador. Las de un hormiguero, igual:

1. Donde se construye el árbol (`buildProjectTree`) y donde `taskOfConversation` decide si una conversación es de un worker, trata `conversacion.hormiga` del mismo modo: su padre es la conversación cuyo id es `hormiga.hormiguero`.
2. Su nombre en la fila es el de `workerTitle`. Los retirados van atenuados.
3. El filtro «Ocultar workers» también los oculta.
4. La conversación coordinadora lleva el icono `Anthill` junto a su título mientras su hormiguero tenga workers vivos.

### 4. Permisos de los workers

Las peticiones de permiso de un worker de Orquestar llegan a las tarjetas y al Inbox con «Worker ·» delante. Busca dónde se pone ese prefijo y aplícalo también a las conversaciones con `hormiga`: «Worker · parser ·».

### 5. El manual (`docs/usuario/anthill.md`)

Escríbelo en el estilo de `docs/usuario/orquestar.md`: de tú, frases cortas, sin jerga. Apartados:

1. **Qué es Anthill** y cuándo conviene frente a Directo y Orquestar: trabajo que se parte en trozos independientes, o que necesita que un segundo agente compruebe al primero. Avisa de que gasta más cuota.
2. **Empezar:** elegir Anthill y marcar los modelos de los workers, o escribir `/anthill` y la tarea. El coordinador es el modelo de la conversación.
3. **Qué pasa después:** el coordinador reparte y termina su turno; los workers trabajan y hablan en el tablero; el coordinador vuelve cuando lo nombran. Tú solo hablas con el coordinador.
4. **El panel Anthill:** Tablero, Miembros («Te necesita», Activos, En espera, Retirados) y Grafo.
5. **Modelos:** el coordinador solo puede usar los modelos marcados, y sin pedir ninguno usa el primero. Un worker solo cambia a otro modelo de su misma CLI.
6. **El monitor:** si el enjambre se queda parado, AgentForge se lo dice al coordinador en el tablero. No gasta tokens.
7. **Límites:** 8 workers; un worker no añade a otros ni hace `git push` sin que lo pidas; su hilo es de solo lectura; al retirar a un worker con worktree, el worktree se queda.
8. **Si cierras AgentForge:** al volver, el tablero sigue ahí y los workers están detenidos hasta que alguien los nombre.

Añade la página al índice `docs/usuario/README.md` y una línea en `docs/usuario/orquestar.md`, al principio: «Hay una tercera forma, Anthill: mira [Anthill](anthill.md).»

Capturas con la app real y `fake-agent`, en `docs/usuario/capturas/`, siguiendo la numeración que haya: el botón con las tres formas, el selector de workers, el Tablero y Miembros.

## Prueba de la ventana (`e2e/tests/anthill-hilo.spec.js`)

1. Conversación en Anthill. `add` de `uno` (encargo `calla espera 3000`).
2. En el hilo: una llamada con el texto «Añadió a @uno», el botón `open-anthill` y `anthill-running` con «1 worker trabajando».
3. En la barra lateral, bajo la conversación, una fila «Anthill · uno». Con «Ocultar workers», desaparece.
4. Pulsar `open-anthill` abre el panel.
5. Al terminar `uno`, `anthill-running` desaparece.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e; npx --no-install playwright test tests\anthill-hilo.spec.js tests\anthill-modo.spec.js tests\anthill-tablero.spec.js tests\anthill-miembros.spec.js
```

## Hecho cuando

Las cuatro pruebas de ventana de Anthill pasan seguidas, el manual existe con sus capturas y está enlazado, y los hilos y la barra lateral de Orquestar se ven igual que antes.
