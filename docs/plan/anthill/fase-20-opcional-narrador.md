# Fase 20 (opcional). Narrador y Resumen

**2026-11-18: partida en [fase-20a](fase-20a-narrador-nucleo.md) y [fase-20b](fase-20b-narrador-interfaz.md), que son las que se ejecutan.**

**Tarea:** `AH-20` · **Rama:** `task/AH-20-narrador` · **Depende de:** AH-14 y la decisión **D4** · **Toca:** `af-core`, `af-mcp`, `af-engine`, `ui/src`

**No empieces sin que D4 conste como aprobada en `README.md`.** En la prueba real de Antigravity 2.32.1 esto no apareció: está apagado por una bandera. Lo que sigue sale de leer su skill y el README de su panel, no de verlo funcionar. Esta ficha fija el diseño; si el dueño la aprueba, antes de ejecutarla hay que partirla en dos (núcleo e interfaz) con el mismo detalle que las fases 5 a 7.

## Qué hace Antigravity

Un worker más, el **narrador**, no hace trabajo ni publica nunca. Despierta con cualquier mensaje, lee el tablero y mantiene un archivo `view.json` con el resumen para el usuario: el objetivo y cómo va, los hilos de trabajo y su estado, lo que pide atención (decisión, fallo, revisión, atasco), hitos y riesgos. Cada dato cita el mensaje (`#seq`) o el miembro del que sale; lo que no puede citar no lo escribe. El panel lo pinta en una pestaña **Overview**, y marca como no verificado lo que cita mal.

## Diseño para AgentForge

**Coste.** El narrador gasta un turno por cada mensaje del tablero. Por eso va **apagado por defecto**: un interruptor «Resumen del enjambre» en el selector de Anthill (fase 10), con su modelo elegido de la lista de workers. Sin encender, no hay narrador ni pestaña.

**Miembro.** `PapelMiembro::Narrador`. Lo añade el motor al crear el hormiguero, no el coordinador. No cuenta para `MAX_WORKERS`, ni en Miembros, ni en el Grafo, ni para el monitor. Espera siempre con `Despertar::Cualquiera`.

**Herramienta.** En lugar de un archivo, una herramienta solo suya: `publish_view{view}`, donde `view` es el JSON del resumen. El motor lo valida y lo guarda en `Hormiguero.vista: Option<Vista>`. Las de publicar en el tablero no se le sirven: no puede hablar.

**Vista**, con enumeraciones cerradas y tamaño máximo de 64 KiB:

```text
Vista { hasta_seq, actualizado_ms, objetivo { titulo, linea }, resumen,
        hilos: [{ id, titulo, objetivo, ahora, estado, tramos: [id] }],
        tramos: [{ id, titulo, responsables: [nombre], estado, nota, refs }],
        atencion: [{ id, tipo, gravedad, titulo, por_que, refs }],
        hitos: [{ id, texto, refs }], riesgos: [{ id, texto, refs }] }
estado: en_cola | activo | bloqueado | revision | hecho | fallido
tipo: decision | fallo | revision | atasco | cuota | error | aviso
gravedad: alta | media | baja
refs: [{ seq } | { miembro }]
```

**Validación en el motor**, pura y con tests de tabla: todo elemento tiene un `id` que cumple `^[a-z0-9-]{1,40}$`; una referencia a un `seq` mayor que la cabeza o a un miembro que no existe se marca `sin_verificar`; un elemento sin referencias se descarta; los textos se recortan; `atencion` se ordena decisión, fallo, revisión, atasco, cuota o error, aviso. Si el JSON no se entiende, se conserva la última vista buena.

**Texto del narrador.** Hay que escribirlo, en español y con palabras propias, antes de ejecutar la fase (un `T10` en `02-textos.md`). Sus reglas: nunca hace el trabajo ni publica; al empezar lee el tablero entero; después espera cualquier mensaje, lee lo nuevo y publica la vista solo si cambió algo que al usuario le importe; el estado de un tramo sale de lo que el miembro publicó, nunca de suponerlo; frases cortas y sin adornos.

**Comentarios del usuario sobre el resumen.** Solo cuentan los mensajes del coordinador que empiezan por `@narrator user feedback:`. Se añade a `T1`: si el usuario opina sobre el resumen, pásaselo así al narrador, con sus palabras, y no hagas nada más con ello.

**Interfaz.** Pestaña «Resumen», la primera cuando hay vista: una línea de estado (hasta qué mensaje leyó el narrador y hace cuánto; «desactualizado» si la cabeza le saca 10 mensajes), el objetivo, lo que pide atención y los hilos con sus tramos. Cada referencia `#seq` lleva al Tablero, y cada miembro, a su conversación. Sin página propia ni HTML del narrador: solo la vista validada.

## Verificación

La estándar de cada crate tocado, más una prueba de ventana con un `fake-agent` que publique una vista fija.
