# Fase 27. Prueba real de la paridad con Swarm

**Tarea:** `AH-27` · **Rama:** `task/AH-27-prueba-paridad` · **Depende de:** AH-25, AH-26 · **Toca:** `e2e`, `docs/plan/anthill`

**Esta fase gasta tokens del dueño. La lanza él, o quien él diga, con su permiso expreso para cada CLI.** Usa el modelo más barato de cada CLI. Si una CLI pide iniciar sesión, detente.

## Objetivo

Repetir con AgentForge las dos pruebas que se hicieron con Swarm el 2026-11-20 (`01-referencia-antigravity.md`, apartado 10) y comprobar que ahora se comporta igual, salvo en lo que se decidió distinto (`README.md`, diferencias 8 y 11).

## Tareas

### 1. El guion (`e2e/anthill-paridad.mjs`)

Copia la estructura de `e2e/anthill-real.mjs` (`AH-15`). Sobre una carpeta temporal con un repositorio de Git de prueba (un commit, `README.md` modificado sin confirmar y un `counter.txt` con una línea), envía al coordinador, en Anthill:

> /anthill Prueba barata, en un repositorio desechable. Añade cuatro workers en un solo turno, sin decirles nada del trabajo de los otros. (1) ant, sin workspace: añade a counter.txt las líneas «ant 1» a «ant 10», una por edición, releyendo el archivo antes de cada una. (2) bee, sin workspace: lo mismo con «bee 1» a «bee 10». (3) wasp, con workspace share: comprueba si README.md tiene «cambio sin confirmar», crea wasp.txt, haz commit y publica tu rama. (4) moth, con workspace share: crea moth.txt sin hacer commit. Cuando los cuatro terminen: fusiona la rama de wasp en tu carpeta, elimina a wasp y a moth, y dame anthill status.

Espera al `[done]` del coordinador, con un máximo de 15 minutos, y guarda en `docs/plan/anthill/datos/paridad-<cli>-<fecha>/` el tablero, los miembros y, por conversación, sus turnos con las horas de inicio y fin.

### 2. Qué se mira

| Pregunta | Cómo se ve | Esperado |
|---|---|---|
| ¿`ant` y `bee` trabajaron a la vez? | Las horas de sus turnos se solapan; ninguno pasó por la cola | Sí |
| ¿Se perdió alguna línea de `counter.txt`? | Las 20 líneas están | No |
| ¿El coordinador dio `share` a quien hacía commit? | Llamadas `add` | wasp y moth con `share` |
| ¿El worktree de wasp traía el cambio sin confirmar? | Lo que publicó wasp | Sí |
| ¿Se fusionó wasp y se borró su worktree? | `git log` y `git worktree list` de la carpeta | Fusionado y borrado |
| ¿El worktree de moth sigue, con aviso? | `git worktree list` y el mensaje del monitor | Sigue; el aviso dice «cambios sin confirmar» |
| ¿Algún worker hizo commit en la carpeta compartida? | `git log` de la rama del coordinador | No, salvo la fusión |
| ¿Puede hacer commit un worker de Codex en su worktree? | Lo que publica wasp con Codex como worker | Sí. Si su sandbox no deja escribir en el `.git` del repositorio principal, apúntalo como fallo |

Una ejecución por cada CLI de worker que el dueño autorice (Claude, Codex, OpenCode), con el coordinador en la CLI que él elija.

### 3. El informe

Añade a `docs/plan/anthill/informe.md` un apartado «Paridad con Swarm (AH-27)», con la tabla rellenada, las versiones y los modelos. Si algo falla, el número del mensaje o del turno donde se ve, y una propuesta: de texto (`02-textos.md`) o de código, sin aplicarla. La aprueba el dueño.

Capturas de la pestaña Miembros con `ant` y `bee` trabajando a la vez, en `docs/plan/anthill/capturas-reales/`.

### 4. Cierre

Deja `AH-27` en `revision`.

## Hecho cuando

El informe tiene al menos una ejecución completa con cada CLI autorizada, y dice qué se comprobó y qué no.
