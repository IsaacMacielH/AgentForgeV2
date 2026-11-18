# Fase 19 (opcional). Canales

**2026-11-18: partida en [fase-19a](fase-19a-canales-nucleo.md) y [fase-19b](fase-19b-canales-interfaz.md), que son las que se ejecutan.**

**Tarea:** `AH-19` · **Rama:** `task/AH-19-canales` · **Depende de:** AH-14 y la decisión **D7** · **Toca:** `af-core`, `af-storage`, `af-mcp`, `af-engine`, `ui/src`

**No empieces sin que D7 conste como aprobada en `README.md`.** Con el tope de 8 workers, los canales rara vez hacen falta: en Antigravity se recomiendan a partir de unos ocho workers o de dos áreas independientes. Esta ficha fija el diseño; si el dueño la aprueba, antes de ejecutarla hay que partirla en dos (núcleo e interfaz) con el mismo detalle que las fases 5 a 7.

## Qué hace Antigravity

El tablero se parte en canales, uno por área (`#parser`, `#ui`). Todos están siempre en `main`. Un miembro ve `main`, sus canales y cualquier mensaje que lo nombre. El coordinador y el monitor los ven todos. Solo sirve si el trabajo de cada área va en su canal y `main` queda para lo que cruza áreas.

## Diseño para AgentForge

**Modelo.** `PostTablero.canal: Option<String>` (`None` es `main`). `Hormiguero.canales: Vec<Canal>` con `Canal { nombre, tema, creado_por, archivado }`. `Miembro.canales: Vec<String>`. Todo con `#[serde(default)]`: no hace falta migración.

**Herramientas.**

- `anthill{action:"channel", op, channel, topic, name}` con `op` en `create`, `subscribe`, `unsubscribe`, `archive` y `list`. Crear y archivar, solo el coordinador. Un worker puede moverse a sí mismo.
- `add` acepta `channels: [..]`: el encargo se publica en el primero, que pasa a ser el canal por defecto de ese worker.
- `post_message` acepta `channel`. Sin él, el canal por defecto del autor, o `main`.
- `read_board` acepta `channel`: uno, o `*` para todos. Sin él, lo que el miembro ve.

**Reglas puras** (`board.rs`), con tests de tabla:

- Nombre de canal: como el de un worker. Reservados: `main`, `all` y `here`.
- `sees(miembro, post)`: el canal es `main`, o está en sus canales, o lo nombra, o es el coordinador o el monitor.
- `concerns` gana un caso: con `Cualquiera`, solo atañe lo que `sees`.
- `@#canal` nombra a todos los suscritos a ese canal, y al coordinador. `@#main` se rechaza: «@#main es todo el mundo: escribe @all». Un canal archivado o desconocido no nombra a nadie.
- Las menciones cruzan canales: `@nombre` llega esté donde esté el mensaje.
- En un canal archivado no se publica; se sigue leyendo.

**Monitor.** Un resultado publicado en un canal sin `@coordinator` es un resultado para nadie: entra en `M1`. Un canal cuyos miembros esperan todos unos a otros se trata como un miembro atascado.

**Textos.** `T1` gana un apartado «Canales»: crea uno por área, pon a sus workers en él, publica lo del área en su canal y deja `main` para decisiones y resultados. `T2`, un párrafo que le dice al worker en qué canales está y cuál es el suyo por defecto.

**Interfaz.** En el Tablero, una franja de pestañas de canal sobre la lista, solo si hay algún canal además de `main`, y una ficha `#canal` en los mensajes que no son de `main`. En Miembros, los canales de cada uno.

## Verificación

La estándar de cada crate tocado, más las pruebas de ventana de Anthill.
