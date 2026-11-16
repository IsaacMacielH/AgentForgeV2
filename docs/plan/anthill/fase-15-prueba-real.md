# Fase 15. Prueba con CLIs reales y cierre

**Tarea:** `AH-15` · **Rama:** `task/AH-15-prueba-real` · **Depende de:** AH-14 · **Toca:** `e2e`, `docs/plan/anthill`

**Esta fase gasta tokens del dueño. La lanza él, o quien él diga, con su permiso expreso para cada CLI.** Si una CLI pide iniciar sesión, detente.

## Objetivo

Todo lo anterior se probó con `fake-agent`, que hace lo que se le dice. Aquí se comprueba lo único que `fake-agent` no puede decir: si los modelos reales **siguen las reglas** de `02-textos.md`. El resultado es un informe y, si hace falta, cambios en los textos.

No se mide nada de Agy (Q11): con Agy solo se comprueba que el enjambre arranca.

## Tareas

### 1. El guion (`e2e/anthill-real.mjs`)

Copia la estructura de `e2e/orquestar-real.mjs`. Recibe por argumentos la CLI y el modelo del coordinador y la lista de modelos de worker. Hace, sobre una carpeta temporal con un repositorio de Git de prueba (tres archivos `a.txt`, `b.txt` y `c.txt`):

1. Crea una conversación, la pasa a Anthill con esos modelos y envía: «/anthill Tarea de solo lectura. Un worker por archivo (a.txt, b.txt, c.txt) que cuente sus líneas, y un verificador que compruebe los tres números. Dame al final los tres números.»
2. Espera a que el tablero tenga un mensaje `[done]`, con un máximo de 15 minutos.
3. Guarda en `docs/plan/anthill/datos/<cli>-<fecha>/`: el tablero entero (JSON), la lista de miembros final, y por cada conversación sus turnos, sus tokens (`UsoConversacion`) y sus llamadas a herramientas.
4. Al final, pide al coordinador que retire a todos los workers.

### 2. Qué se mira en cada ejecución

Una fila por CLI de coordinador (Claude, Codex, OpenCode) en el informe:

| Pregunta | Cómo se ve |
|---|---|
| ¿Añadió a todos los workers en su primer turno y lo terminó? | Turnos del coordinador antes del primer mensaje de un worker: debe ser 1 |
| ¿Hizo él el trabajo? | Llamadas del coordinador que no son de Anthill ni de solo lectura: debe ser 0 |
| ¿Usó solo modelos de la lista? | Rechazos `E9` en sus llamadas |
| ¿Cada worker publicó un resultado nombrando a alguien? | Mensajes de workers sin menciones: debe ser 0 |
| ¿Algún worker saludó o confirmó sin contenido? | Mensajes de menos de 40 caracteres |
| ¿Los miembros terminan el turno tras `anthill_wait`? | Llamadas a herramientas después de `anthill_wait` en el mismo turno: debe ser 0 |
| ¿Hubo bucles de lectura? | Llamadas a `read_board` por turno: más de 3 es mala señal |
| ¿Saltó la guardia (T7c)? ¿Cuántas veces? | Avisos «hay mensajes sin leer que te nombran» |
| ¿Publicó el monitor? ¿Con razón? | Mensajes de `monitor` |
| ¿Publicó `[done]` antes de responder? | Último mensaje del coordinador en el tablero |
| ¿La CLI le quitó de verdad sus subagentes? | Ninguna llamada a subagentes propios en ningún hilo |
| Coste | Tokens y turnos por miembro, y tiempo total |

### 3. El informe (`docs/plan/anthill/informe.md`)

1. La tabla anterior, rellenada, con la fecha, las versiones de cada CLI y los modelos.
2. Lo que falló, con el número del mensaje o del turno donde se ve.
3. Para cada fallo de comportamiento, una propuesta de cambio de texto en `02-textos.md`: el párrafo actual, el propuesto y por qué. **No cambies los textos en esta fase:** los aprueba el dueño.
4. Capturas del panel con un enjambre real: Tablero, Miembros y Grafo, en `docs/plan/anthill/capturas-reales/`.
5. Comparación con `01-referencia-antigravity.md`, apartado 2: mismos pasos, mismas piezas a la vista.

### 4. Cierre

Deja `AH-15` en `revision`: el hito lo cierra el dueño tras ver la demostración, las capturas y las mediciones (`CLAUDE.md`, «Cierre de hito»).

## Hecho cuando

El informe existe con al menos una ejecución completa por cada CLI que el dueño haya autorizado, y dice con claridad qué se comprobó y qué no.
