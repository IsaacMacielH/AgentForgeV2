# Plan de Anthill

**Escrito y aprobado por el dueño el 2026-11-16.** Ninguna fase está ejecutada: este documento es el plan. La tarea de planificación es `AH-00` (rama `task/AH-00-plan-anthill`).

Anthill es la tercera forma de trabajo de una conversación, junto a Directo y Orquestar. Reimplementa la idea de `/swarm` de Antigravity 2.32.1: varios agentes trabajan a la vez, cada uno en su conversación, y se coordinan publicando en un **tablero** compartido. El usuario solo habla con el **coordinador**.

Lo que AgentForge añade: el usuario elige el modelo del coordinador (el de la conversación, de cualquiera de las cuatro CLIs) y la lista de modelos que el coordinador puede dar a los workers. Fuera de esa lista no se lanza nada.

| Documento | Qué tiene |
|---|---|
| [`00-guia-comun.md`](00-guia-comun.md) | Reglas, vocabulario, diseño común y recetas. **Léela entera antes de tu fase** |
| [`01-referencia-antigravity.md`](01-referencia-antigravity.md) | Cómo funciona `/swarm`: lo leído en la instalación y lo observado al usarlo |
| [`02-textos.md`](02-textos.md) | Los textos exactos: reglas para los agentes, descripciones de herramientas, avisos y errores |
| `capturas/` | Pantallas de Antigravity durante la prueba real, como referencia visual |

## Diferencias decididas frente a Antigravity

Antigravity es un solo programa con sus propios modelos. AgentForge lanza CLIs ajenas. De ahí salen estas diferencias, ya decididas en el plan:

| # | Antigravity | AgentForge | Por qué |
|---|---|---|---|
| 1 | `swarm`, `swarm_wait` | `anthill`, `anthill_wait`. `post_message` y `read_board` no cambian | El nombre que pidió el dueño |
| 2 | El tablero son archivos (`board.jsonl`, `members.json`) | SQLite, por `af-storage` | Regla del repositorio: todo se guarda por el actor |
| 3 | Las herramientas del tablero llegan un turno tarde | Están desde el primer turno | Aquí el puente MCP se decide al lanzar el turno |
| 4 | `swarm_wait` corta el turno | `anthill_wait` responde enseguida y pide terminar el turno. El motor aparca al miembro cuando el turno acaba | Una herramienta MCP no puede cortar el turno de una CLI ajena |
| 5 | El monitor es otro agente con un temporizador | El monitor es el motor: mismas reglas, mismos mensajes en el tablero, sin tokens | Las CLIs no tienen temporizadores propios, y un monitor con modelo gasta cuota cada 3 minutos |
| 6 | Sin `model`, el worker usa el modelo del coordinador | Sin `model`, usa el primero de la lista de workers del usuario | El usuario elige aparte el modelo del coordinador y los de los workers |
| 7 | Un miembro puede cambiarse a cualquier modelo servido | Solo a un modelo de la lista del usuario y de su misma CLI | En la prueba real, dos workers se pasaron solos a un modelo que el dueño no había autorizado |
| 8 | `kill` borra el worktree con `--force` y la rama con `-D`, aunque haya cambios sin confirmar o commits sin fusionar, y no avisa | `kill` borra el worktree y la rama solo si no les queda nada sin fusionar. Si queda algo, los deja y avisa en el tablero (desde 2026-11-20, `AH-24`) | Borrar trabajo sin fusionar no se deshace |
| 9 | El usuario puede escribir en la conversación de un worker | El hilo de un worker es de solo lectura, como en Orquestar | Coherencia con Orquestar |
| 10 | Tableros remotos (Spanner) y `join` | No se hacen | Son de la infraestructura de Google |
| 11 | Los workers en la misma carpeta trabajan a la vez, sin ningún cerrojo | Igual dentro del hormiguero (desde 2026-11-20, `AH-22`). Una conversación de fuera sí espera a que la carpeta quede libre | Q18: un solo escritor por carpeta, salvo entre miembros de un mismo hormiguero |

**2026-11-20 (`AH-21`):** el dueño pidió que Anthill trabaje como `/swarm`. La ingeniería inversa de ese día (dos pruebas reales y el motor descompilado con REA y Ghidra) está en `01-referencia-antigravity.md`, apartado 10. El dueño aprobó cambiar Q18 dentro de un hormiguero y las fases `AH-22` a `AH-27`. Cambian las diferencias 8 y 11. La 9 (el hilo de un worker es de solo lectura) no cambia: Swarm deja escribir a un worker y esto queda pendiente de que el dueño lo pida.

## Decisiones que debe tomar el dueño

El plan ya propone una respuesta para cada una. Las fases 1 a 15 no dependen de ninguna salvo D1.

**2026-11-16:** el dueño aprobó el plan con estas propuestas. Quedan aprobadas D1, D3, D5 y D8. D2, D4, D6 y D7 quedan como propone el plan: fuera de las fases 1 a 15. Sus fases opcionales (16 a 20) **no** están aprobadas: cada una necesita que el dueño la pida.

**2026-11-17:** el dueño pidió que se ejecutaran todas las fases, de `AH-01` a `AH-20`, y delegó las decisiones en el orquestador de esa tarea. Con eso quedan aprobadas también D2, D4, D6 y D7: las fases opcionales 16 a 20 se ejecutan. `AH-17` cambia Q24 con su fecha, como dice su ficha.

| # | Decisión | Propuesta del plan |
|---|---|---|
| D1 | Q7 dice «Directo u Orquestar». Anthill añade una tercera forma | Aprobar. `AH-01` edita Q7 en `docs/v2/03-sintesis.md` con la fecha |
| D2 | Q24 dice que un worker no delega. En Antigravity un worker puede añadir ayudantes | Mantener Q24: en Anthill un worker no añade a nadie. Si el dueño lo quiere, es la fase opcional `AH-17` |
| D3 | El monitor sin modelo (diferencia 5) | Aprobar |
| D4 | El narrador y la pestaña Overview. En la prueba real no aparecieron: en esta versión de Antigravity están apagados por una bandera | Dejarlos fuera. Fase opcional `AH-20` |
| D5 | Modelo por defecto de un worker (diferencia 6) | Aprobar |
| D6 | Avisos de cuota baja y cuota en `models` | Fase opcional `AH-16`. No se mide nada de Agy (Q11) |
| D7 | Bifurcar un miembro (`fork`) y canales | Fases opcionales `AH-18` y `AH-19` |
| D8 | Tope de workers vivos por hormiguero | 8. La máquina tiene 12 GB y cada worker es un proceso de CLI |

## Cómo se ejecuta una fase

1. Lee `00-guia-comun.md` entera y la fase que te toca. Si la fase cita un texto `T…`, está en `02-textos.md`.
2. Crea el worktree de la fase y pon `CARGO_TARGET_DIR` en cada terminal.
3. Primer commit: el tracker con tu tarea en `en_curso`.
4. Haz las tareas en orden, con su verificación después de cada una. No cambies el diseño ni salgas del alcance.
5. Último commit: el tracker en `hecha`, con la fecha y una nota de lo que ejecutaste y lo que no pudiste comprobar.
6. `git rebase main`, repite la verificación y cierra con `merge --ff-only`, quitando el worktree y la rama.

Si algo del plan no coincide con el código, no improvises: detente, dilo y deja la tarea en `bloqueada`.

## Las fases

Una fase solo depende de fases con número menor. Tras `AH-09` el núcleo está completo y se puede probar con `fake-agent`. Tras `AH-14` lo puede usar el dueño.

| Tarea | Fase | Depende de | Toca |
|---|---|---|---|
| `AH-01` | [Modelo y protocolo](fase-01-modelo-protocolo.md) | — | núcleo |
| `AH-02` | [Almacenamiento del tablero](fase-02-almacenamiento.md) | AH-01 | núcleo |
| `AH-03` | [Reglas puras del tablero](fase-03-reglas-puras.md) | AH-01 | núcleo |
| `AH-04` | [Puente MCP, papeles y forma de trabajo](fase-04-puente-papeles.md) | AH-01, AH-02 | núcleo |
| `AH-05` | [Herramienta `anthill`: añadir, estado, título, modelos y eliminar](fase-05-herramienta-anthill.md) | AH-03, AH-04 | núcleo |
| `AH-06` | [Tablero: publicar, leer y esperar](fase-06-tablero.md) | AH-05 | núcleo |
| `AH-07` | [Despertar: avisos, aparcar y guardia](fase-07-despertar.md) | AH-06 | núcleo |
| `AH-08` | [Monitor de atascos, cierre y reinicio](fase-08-monitor.md) | AH-07 | núcleo |
| `AH-09` | [Grupos numerados, worktrees y cambio de modelo](fase-09-grupos-worktrees-modelo.md) | AH-07 | núcleo |
| `AH-10` | [Interfaz: modo Anthill, workers y `/anthill`](fase-10-interfaz-modo.md) | AH-04 | núcleo, interfaz, ventana |
| `AH-11` | [Interfaz: panel Anthill y Tablero](fase-11-interfaz-tablero.md) | AH-06, AH-10 | interfaz, ventana |
| `AH-12` | [Interfaz: Miembros](fase-12-interfaz-miembros.md) | AH-08, AH-11 | interfaz, ventana |
| `AH-13` | [Interfaz: Grafo y repetición](fase-13-interfaz-grafo.md) | AH-11 | interfaz |
| `AH-14` | [Interfaz: el hilo, la barra lateral y el manual](fase-14-interfaz-hilo.md) | AH-09, AH-12 | interfaz, ventana, documentación |
| `AH-15` | [Prueba con CLIs reales y cierre](fase-15-prueba-real.md) | AH-14 | medición. **Gasta tokens: la lanza el dueño** |
| `AH-16` | [Opcional: avisos de cuota](fase-16-opcional-cuota.md) | AH-09, D6 | núcleo |
| `AH-17` | [Opcional: ayudantes de los workers](fase-17-opcional-ayudantes.md) | AH-09, D2 | núcleo |
| `AH-18` | [Opcional: bifurcar un miembro](fase-18-opcional-bifurcar.md) | AH-09, D7 | núcleo |
| `AH-19` | [Opcional: canales](fase-19-opcional-canales.md) | AH-14, D7 | núcleo, interfaz |
| `AH-19` | [Canales: núcleo](fase-19a-canales-nucleo.md) | AH-14, D7 | núcleo |
| `AH-19` | [Canales: interfaz](fase-19b-canales-interfaz.md) | AH-19a | interfaz, ventana, documentación |
| `AH-20` | [Opcional: narrador y Resumen](fase-20-opcional-narrador.md) | AH-14, D4 | núcleo, interfaz |
| `AH-20` | [Narrador y Resumen: núcleo](fase-20a-narrador-nucleo.md) | AH-14, D4, AH-19a | núcleo |
| `AH-20` | [Narrador y Resumen: interfaz](fase-20b-narrador-interfaz.md) | AH-20a | interfaz, ventana, documentación |
| `AH-21` | Plan: Anthill a la par de Swarm (este índice, las fichas 22 a 27 y la referencia) | — | documentación |
| `AH-22` | [Los workers de un hormiguero trabajan a la vez](fase-22-concurrencia.md) | AH-21 | núcleo, ventana, documentación |
| `AH-23` | [`workspace:"share"` como en Swarm](fase-23-share.md) | AH-21 | núcleo, documentación |
| `AH-24` | [`kill` limpia el worktree solo si no se pierde nada](fase-24-kill-seguro.md) | AH-23 | núcleo, documentación |
| `AH-25` | [Las reglas explican cómo trabajar a la vez](fase-25-textos-workspace.md) | AH-22, AH-24 | núcleo, documentación |
| `AH-26` | [Un miembro en cola se ve como en cola](fase-26-estado-en-cola.md) | AH-22 | núcleo, interfaz, ventana |
| `AH-27` | [Prueba real de la paridad con Swarm](fase-27-prueba-paridad.md) | AH-25, AH-26 | medición. **Gasta tokens: la lanza el dueño** |
