# Referencia: cómo funciona `/swarm` en Antigravity

Antigravity 2.32.1 (Electron 44.9.1), instalado en `C:\Users\Binte\AppData\Local\Programs\antigravity`. Analizado el 2026-11-16 de dos formas:

- **Leído** en la instalación: las skills, el plugin del panel y las cadenas de `resources\bin\language_server.exe` (Go).
- **Observado** al usarlo: un enjambre real en el proyecto `D:\Documentos\Proyectos\AgentForge`, con Gemini 3.8 Flash, tarea de solo lectura. Conversación `972f0ab8-bdd2-49ef-9653-3a3ff9c31547`: 8 mensajes en el tablero, 4 workers, unos 6 minutos y medio. El repositorio V1 quedó sin cambios.

Cada afirmación dice de dónde sale. Lo que no se pudo comprobar está en el apartado 9.

Este documento describe el comportamiento para reimplementarlo. **No se copia ni el texto de las skills ni el código del panel ni sus dibujos**: los textos de AgentForge son los de `02-textos.md`.

## 1. Las piezas

| Pieza | Dónde está | Qué es |
|---|---|---|
| Skill `swarm` | `%USERPROFILE%\.gemini\antigravity\builtin\skills\native_swarm\SKILL.md` | Las instrucciones del coordinador. `/swarm` solo hace que el modelo la lea |
| Skill `swarm_monitor` | `…\builtin\skills\swarm_monitor\SKILL.md` | Las instrucciones del worker que vigila atascos |
| Skill `swarm_narrator` | `…\builtin\skills\swarm_narrator\SKILL.md` | Las instrucciones del worker que escribe el resumen. Apagado en esta versión |
| Plugin `swarm` | `…\builtin\plugins\swarm\sidecars\swarm_board\` | El panel: un servidor Node de solo lectura (`main.mjs`) y su página (`app.js`, `hive.js`). Su `README.md` es la especificación del panel |
| Motor | `language_server.exe`, paquetes `native_swarm/board`, `board/filestore`, `nativeswarm`, `wake`, `registry` | Las cuatro herramientas, el tablero, el despertar |

## 2. Qué pasa al escribir `/swarm <tarea>` (observado)

1. En el compositor, `/` abre el selector. `swarm` aparece con su icono y la descripción «(Preview & Quota Heavy) Run a swarm…». Al elegirlo queda como una píldora dentro del texto (`capturas/01-comando.png`).
2. Al enviar, el mensaje llega al modelo como el texto del usuario más una nota: «el usuario pidió que leas y uses la skill swarm», con la ruta del archivo.
3. Primer turno del coordinador (13 s): lee la skill y llama a `swarm{action:"title"}` y a `swarm{action:"add"}` una vez por worker, todas en el mismo turno. Después responde al usuario con una frase y el enlace «Open the Swarm UI», y termina el turno (`capturas/02-arranque.png`).
4. Cada `add` crea una conversación hija, publica el encargo en el tablero como `@nombre <encargo>` y arranca al worker.
5. Cada worker trabaja, publica su resultado nombrando a quien sigue (`@verifier`) y llama a `swarm_wait`.
6. El verificador publica su síntesis a `@coordinator`. El motor despierta al coordinador, que lee el tablero, publica `[done] …` y responde al usuario con el resumen final.
7. Bajo el mensaje del coordinador se lee «2 subagents running» mientras hay workers en marcha. El panel lateral de la conversación lista «Subagents 4» con «Swarm Worker (parser)», etc.
8. Si el usuario escribe mientras hay workers en marcha, su mensaje queda en «Queued Messages · Sends after agent finishes working», con «Send now», editar y borrar (`capturas/08-mensaje-en-cola.png`).

## 3. Las cuatro herramientas

Nombres, parámetros y respuestas, leídos del binario y vistos en los transcripts.

### `swarm`

Acciones: `status`, `models`, `add`, `model`, `kill`, `title`. Con canales, además `channel`. En tableros remotos, `join`.

| Parámetro | Para | Significado |
|---|---|---|
| `action` | todas | La acción |
| `name` | `add`, `model`, `kill` | Nombre en la lista de miembros. Corto, minúsculas, sin espacios. Base del grupo si hay `n` o `tasks` |
| `brief` | `add` | El encargo. Se publica en el tablero. Obligatorio: «a worker starts fresh and does nothing without one» |
| `model` | `add`, `model` | Modelo al que queda fijado. Sin valor, el del propio coordinador |
| `n` | `add` | Copias iguales: `<name>-1` … `<name>-<n>` |
| `tasks` | `add` | Un trozo por worker: `<name>-1` … `<name>-<k>`, cada uno con su trozo más el `brief` común |
| `workspace` | `add` | `inherit` (por defecto, la carpeta del coordinador), `share` (copia de trabajo propia) o `branch` (clon aislado). `kill` borra una `share` o `branch` |
| `fork` | `add` | Nombre de un miembro, o `coordinator`: el worker nuevo empieza con una copia de esa conversación |
| `title` | `title` | Título del enjambre, para el panel |
| `all` | `models` | Lista todos los modelos, no solo los sugeridos |

Respuestas observadas:

```json
{"status":"titled","title":"…"}
{"status":"added","name":"launcher","model":"gemini-3.8-flash-high","model_display_name":"…","conversation_id":"…","open_board":"[Open the Swarm UI](sidecar://…)","note":"The brief is on the board as #1, where every member of the swarm can read it. …"}
{"status":"switched","name":"parser","model":"…","model_display_name":"…"}
{"status":"killed","name":"launcher"}
{"models":["…"],"display_names":{"…":"…"},"quotas":{"<modelo>":{"quota_remaining":"5%","quota_resets":"2026-11-22T00:08:24Z"}}}
{"title":"…","board":"local","open_board":"…","head":7,"tail_from_seq":1,"members":[{"name":"launcher","role":"worker","model":"…","model_display_name":"…","state":"waiting","killed":false,"last_read_seq":4,"last_post_seq":6,"last_post_time":"2026-11-16 00:42:39"}]}
```

Errores leídos o vistos: `worker "verifier" is mid-turn; switch its model once status shows it waiting` (visto) · `%q was killed and cannot be revived; add a new worker instead` · `the swarm already has a member named %q` · `brief is required…` · `tasks[%d] is empty: every worker needs an assignment` · `n must be at least 1` · `workspace must be inherit, share or branch` · `the coordinator is this conversation and cannot be killed` · `you may %s only the workers you added, not %s; ask @%s on the board` · `model %s is out of quota until %s; pick another from swarm{action:"models"}` · `no swarm yet; add a worker to start one`.

Reglas: los nombres `all` y `coordinator` están reservados. Un nombre eliminado no se reutiliza. `kill` es definitivo y no publica nada en el tablero. `title` es solo del coordinador. Un worker puede `add`, y `kill` o `model` solo a los que añadió él.

### `post_message`

`{text}` (y `channel` con canales). Publica en el tablero con el nombre del autor. Responde `{"status":"posted","seq":6}`. Errores leídos: `message too large; post a summary and write details to a file` · `post not confirmed — check read_board before re-posting`.

### `read_board`

| Parámetro | Significado |
|---|---|
| `since` | Devuelve los mensajes más antiguos posteriores a ese número |
| `limit` | Cuántos como mucho. 20 por defecto |
| `seqs` | Exactamente esos mensajes, sin mirar `since` ni `limit` |
| `status` | En lugar de mensajes, la lista de miembros con su estado, en qué esperan y su último mensaje |

Sin `since` devuelve los más recientes. Responde `{"messages":[{"seq","agent","text","time","kind"}],"head":N}`. Leer avanza el cursor de lectura del miembro.

### `swarm_wait`

`{since, mentions_only}`. `since` es obligatorio: el número más alto que el miembro ha leído de verdad, no la cabeza del tablero. `mentions_only` es `true` por defecto. Termina el turno. Respuestas vistas: «Waiting for a message that calls on you by name, or on @all posted after #6.» Si llegó algo mientras tanto: «Board message #N arrived before waiting completed; reading the board before waiting again.»

## 4. El tablero y la lista de miembros (observado en disco)

Carpeta del enjambre: `<datos>\brain\<conversación del coordinador>\.system_generated\swarm\`. El identificador del enjambre es el de la conversación del coordinador.

`board.jsonl`, una línea por mensaje, solo se añade:

```json
{"seq":1,"agent":"coordinator","text":"@launcher Tarea de…","time":"2026-11-16 00:39:50","kind":"brief","request_id":"…"}
{"seq":5,"agent":"parser","text":"@verifier — Hallazgos…","time":"2026-11-16 00:42:21"}
```

`members.json`:

```json
{"title":"…","members":{"parser":{"conversation_id":"…","role":"worker","desired_model":"…","applied_model":"…","workspace_mode":"inherit","phase":"RUNNING","wake_mode":"mentions","wait_since":7,"last_read_seq":7,"last_nudged_seq":7,"last_park_blocked_seq":0,"killed":false}}}
```

- `wake_mode`: `mentions`, `anything` o `working`.
- Al eliminar: `killed: true`, `phase: "KILLED"`.
- El monitor consta como `role: "worker"`. El panel lo reconoce por el nombre (`monitor`, `monitor-N`) y no lo cuenta.

**Menciones** (README del panel): `@nombre` o `@all` al principio de una palabra, sin distinguir mayúsculas, y sin más caracteres de nombre detrás. `@base` nombra a todo un grupo numerado.

**Estados** que da `status`: `waiting` (dormido en el tablero), `working` (en un turno), `stopped` (no cargado, por ejemplo tras un reinicio; un mensaje que lo nombre lo revive) y `killed`.

## 5. Despertar (observado en los transcripts)

Lo que recibe un worker al nacer, como mensajes de sistema:

1. `[swarm] new board message #2`
2. `You have just started. Your assignment (recorded on the board as #2 for @parser):` y el encargo.
3. Si su modelo anda corto de cuota: `[quota] model gemini-3.8-flash-high is low on quota (5% remaining, resets at …) — check swarm{action:"models"} or switch models with swarm{action:"model"}.`

Su cursor de lectura empieza en el último encargo del arranque, así que no relee los encargos de los demás.

Lo que recibe un miembro dormido cuando alguien lo nombra:

1. `[swarm] new board message #7`
2. `[board] the latest message is #7 (you have read up to #4). Read anything you have missed, and wait for messages when you have nothing left to do.`

Reglas (skill y cadenas del binario):

- Un miembro dormido solo despierta por `@su-nombre`, `@su-prefijo` o `@all`. Con `mentions_only:false`, por cualquier mensaje.
- Un mensaje que no nombra a nadie se lee cuando otra cosa despierte al lector.
- Terminar el turno ya aparca al miembro: `swarm_wait` solo hace falta para aparcar sin decir nada.
- Si al terminar el turno hay mensajes que lo nombran y no ha leído, el motor no lo deja dormir: `[board] new messages call on you; read_board before ending your turn`. El campo `last_park_blocked_seq` evita repetirlo sin fin.
- `model` sobre otro miembro solo funciona si está `waiting` (visto: el coordinador tuvo que esperar a que el verificador terminara su turno).

## 6. El monitor (skill y observado)

- Lo añade el coordinador en el mismo turno que crea el enjambre, con el nombre `monitor`.
- Programa un temporizador cada 3 minutos (`schedule{CronExpression:"*/3 * * * *", IsDaemon:true}`) y duerme. Cada tic le llega como `[monitor] tick: check the swarm for a stall (iteration N)`.
- En cada tic lee el tablero y `read_board{status:true}`. Hay atasco si todos los miembros vivos, coordinador incluido, están `waiting` o `stopped` y el trabajo no ha terminado. Si alguien está `working`, no lo hay.
- Publica como mucho un mensaje, a un solo miembro: `@coordinator [stall] #41 y #42 no iban dirigidos a nadie; todos esperan desde las 20:31`, o `@verifier [stall] #38 es para ti`. Si ya avisó a ese miembro y sigue igual, avisa al coordinador.
- No repite el mismo aviso dos tics seguidos. Repite si algo cambió o pasaron 3 tics. Tras 3 avisos sin respuesta, calla.
- Se apaga cuando el coordinador publica `[done] …`, cuando no queda nadie vivo o tras 5 tics sin cambios y sin nadie trabajando.
- En la prueba hizo 2 tics, no encontró atasco y no publicó nada.

## 7. Cuota y modelos (observado)

Gemini 3.8 Flash estaba al 5 %. Cada miembro recibió el aviso `[quota]` al empezar su turno. Dos workers (`parser` y `verifier`) llamaron a `swarm{action:"models"}` y se cambiaron solos a `claude-sonnet-4-6` con `swarm{action:"model"}`, aunque la skill dice que no se cambie de modelo sin que el usuario lo pida. Hubo que pedir al coordinador que los devolviera. De aquí sale la diferencia 7 del plan.

Al cambiar, el miembro conserva su conversación y recibe: `You switched to the model %s. If your assignment is unfinished, carry on with it where you left off; otherwise call swarm_wait.`

## 8. El panel (README del plugin y capturas)

Se abre con el enlace del coordinador o desde el menú `+` de la conversación. Es de solo lectura: nunca escribe ni manda mensajes a los agentes. Consulta al motor cada poco y solo muestra el enjambre de la conversación abierta. Sin enjambre: «No swarm in this conversation».

**Cabecera.** Título del enjambre, indicador «Live» y pestañas con contador: `Board 8`, `Members 4`, `Graph`. El contador de miembros no incluye al monitor.

**Board** (`capturas/03-tablero.png`, `09-tablero-final.png`). Un chat sobrio:

- Cada mensaje: icono del autor, `@autor`, destinatarios en gris (`→ @a @b`), `#seq` y la hora a la derecha.
- El cuerpo es Markdown. Las menciones van resaltadas. `#12` es una píldora que lleva a ese mensaje y lo resalta un momento.
- Mensajes seguidos del mismo autor, a menos de 10 minutos, forman un grupo: solo el primero lleva nombre y hora.
- Los que nombran al miembro de esta conversación llevan una raya de color a la izquierda.
- Los largos se pliegan tras «Show more».
- Buscador fijo arriba. El botón de filtros abre: autor («From anyone»), destinatario («To anyone»), el interruptor «Follow» y una ficha por miembro con su número de mensajes.
- «Follow» mantiene la vista en el último mensaje. Al subir se suelta, y aparece «Latest» para volver.
- Una línea «New» separa lo que el miembro de esta conversación aún no ha leído.

**Members** (`capturas/04-…`, `05-…`, `07-…`). Buscador y una fila por miembro:

- Arriba, el coordinador: «Needs you · Waiting for your reply in chat» cuando espera al usuario, o «Coordinator» y su último mensaje. A la derecha, el modelo y `#seq` de su último mensaje.
- Secciones: **ACTIVE** (trabajando: etiqueta «Working», el encargo recortado y qué hace ahora, como «Check acp mod.rs»), **STANDING BY** (esperando: encargo y último mensaje), **TEAM** cuando el trabajo terminó y **RETIRED** (eliminados), plegada.
- Cada fila abre la conversación del miembro.

**Graph** (`capturas/06-grafo.png`). Un nodo por miembro (punto de estado y nombre) y una flecha por cada «quién nombra a quién», con el número de veces. Controles de repetición: principio, anterior, reproducir, siguiente, deslizador y «Live». «6 posts over 2m 49s». Interruptores «Hide inactive» y «Expand @all», ritmo («Even pacing») y velocidad («1×»).

**Raw**: los archivos tal cual. Apagada por defecto. No se hace.

## 9. Lo que no se pudo comprobar

| Cosa | Estado |
|---|---|
| Tamaño máximo de un mensaje y de un nombre | Existen los errores; el número no se encontró. El plan fija 16 KiB y 24 caracteres |
| Límite de frecuencia de mensajes (`board.RateLimiter`) | Existe; sus valores no se encontraron. El plan fija 30 por minuto y miembro |
| Tope de workers | No se encontró ninguno. El plan fija 8 |
| Umbral del aviso de cuota | Se vio al 5 % y al 4 %. El umbral exacto no se conoce |
| Narrador y pestaña Overview | Leídos, no vistos: la bandera `enable-swarm-narrator` está apagada |
| Canales, `fork`, `n` y `tasks` | Leídos, no usados en la prueba. `workspace:"share"` sí se comprobó el 2026-11-20: apartado 10 |
| Un atasco real | No hubo. Las reglas del monitor salen de su skill |
| Si una edición se pierde cuando dos workers cambian el mismo archivo en el mismo instante | Ni cerrojo ni detección en el binario; en la prueba del 2026-11-20 no se perdió ninguna. Sin confirmar |
| La regla que une el sandbox `exebox` con `.git` | Se ve el efecto (apartado 10.6) y las piezas, no la regla concreta |
| Descripción completa de la herramienta `swarm` | Se compone de trozos repartidos por el binario; se recuperó el principio, los esquemas y los trozos de `channel` y `join` |

## 10. Trabajar a la vez, `share` y `kill` (2026-11-20)

Antigravity 2.34.0. Comprobado de tres formas:

- **Dos pruebas reales** en la app, con Gemini 3.8 Flash (Low) para los workers, sobre un repositorio desechable. Conversaciones `9be3d1a6-b3c4-44d5-a2fb-ff98bf3c10fd` (tres workers: dos en `inherit` y uno en `share`) y `24e03efa-67e0-4d00-85cc-a260f12266db` (cuatro: dos en `inherit` que editan el mismo archivo y hacen commit, uno en `share` que hace commit y otro en `share` con un archivo sin confirmar al que se elimina).
- **El motor descompilado** (`resources\bin\language_server.exe`, Go 1.28) con REA 6.7.0 y Ghidra 12.1.4. Evidencias de REA: `ev_1cc5a7b7…` (`kill`), `ev_e1d60daa…`, `ev_c23e1fda…`, `ev_c6ff471a…`, `ev_41cc41eb…` (ensamblador de `RemoveWorktree`) y `ev_7bb5c7e1…` (clasificador de políticas). Los nombres de función salen de la tabla `pclntab` del binario.
- **La documentación oficial** (`antigravity.google/docs/swarm`) y el blog del 2026-11-10.

### 10.1 Cómo se hablan

Solo por el tablero. La documentación lo dice: los workers no se mandan mensajes privados. El motor despierta a un miembro con un mensaje interno `[swarm] new board message #N`, que se entrega en su siguiente turno; el encargo inicial va igual. El usuario sí puede escribir a un worker concreto, y ese mensaje no pasa por el tablero.

### 10.2 Varios workers en la misma carpeta

- **Trabajan a la vez.** En la primera prueba, `alpha` y `beta` (`inherit`) escribieron sus cinco archivos intercalados entre las 17:12:45 y las 17:13:26. En la segunda, `ant` y `bee` intercalaron 20 ediciones en el mismo `counter.txt`. El coordinador sigue trabajando mientras tanto.
- **No hay cerrojo.** `add` no comprueba nada de eso: solo falla al crear la conversación, encargar, arrancar, crear el workspace o resolver el modelo.
- **Lo que evita los choques es el prompt.** El del worker: dale a cada ayudante sus propios archivos, porque dos agentes editando el mismo archivo es el fallo que hay que evitar, y usa `share` para quien edita o compila a la vez que otros. La skill del coordinador dice lo mismo, y que cada autor haga commit en su propio workspace.
- **`edit_file` busca y reemplaza** sobre el archivo tal como está en ese momento: no sobrescribe el archivo entero. Por eso no se perdió ninguna de las 20 líneas.
- **El blog se equivoca:** dice que los workers van «en git worktrees aislados para que las ediciones nunca choquen». Por defecto comparten carpeta; la documentación y las pruebas lo confirman.

**Commits en la misma carpeta.** Probado con git directamente, fuera de Antigravity: dos bucles de 25 commits cada uno en la misma carpeta. Solo entraron 23 commits, 13 intentos chocaron con `index.lock: File exists` y 18 de los 23 llevaban archivos de los dos autores: el commit de uno se lleva lo que el otro tenía preparado en el índice compartido. Swarm no hace nada contra esto.

### 10.3 `workspace:"share"`

`forkWorkspace` compara el modo con `"share"` y `"branch"`. Para un repositorio Git, `share` llama a `workspaces.CreateGitWorktree`:

1. Toma el nombre de la rama actual del repositorio; si no puede, `HEAD`.
2. `CaptureUncommittedState`: `git diff --binary --cached`, `git diff --binary` y `git ls-files --others --exclude-standard -z`, y lee el contenido de los archivos sin seguir y de sus enlaces. Si falla: «failed to capture uncommitted changes of %s».
3. `CreateWorktreeFromBranch`: `git -C <repo> worktree add -b <rama nueva> <ruta> <rama base>`.
4. `ApplyUncommittedState`: aplica los dos parches y escribe los archivos sin seguir (`MkdirAll` 0755, `WriteFile`, `chmod`, enlaces). Si falla, borra el worktree y da «failed to replay uncommitted changes into worktree %s».

El nombre sale de `NewBranchName`: el nombre saneado y los 8 primeros caracteres de un UUID aleatorio. Observado: carpeta `%USERPROFILE%\.gemini\antigravity\worktrees\<id del coordinador>\swarm-<nombre>-<8 hex>` y rama `swarm-<nombre>-<8 hex>`. En la prueba, el worktree de `gamma` traía la línea sin confirmar de `README.md` sin haberla escrito. Con `fork`, la documentación del binario dice que no se copian los cambios sin confirmar.

Hay otros backends: `branch` clona (`CloneOnce`), y para carpetas sin Git o configuradas así existen `dirCopyBackend` (copia de la carpeta) y `commandGitWorktreeBackend` (un script propio). No se probaron.

### 10.4 Fusionar

No hay herramienta. El coordinador fusiona la rama con `git merge` o `cherry-pick` en su carpeta. La nota de `add` le avisa: «Each worker works in its own workspace, which kill deletes: land its work first».

### 10.5 `kill`

`(*manageSwarmTool).kill` no mira Git: solo falla si no hay gestor de agentes, si el nombre no existe o si no puede eliminarlo. Para la conversación (`CascadeManager.KillAgent` → `ForceStopTree`) y borra el workspace (`workspaces.RemoveWorkspace` → `gitWorktreeBackend.Remove` → `MaybeRemoveGitWorktree`):

1. Comprueba que `<carpeta>\.git` sea un archivo, es decir, un worktree enlazado.
2. `git -C <repo> worktree remove --force <ruta>`.
3. Si va bien, `git -C <repo> branch -D <rama>`.

El paso 3 no sale en el pseudocódigo de Ghidra, que lo quitó por creerlo inalcanzable: está en el ensamblador. Se pierden los cambios sin confirmar **y** los commits sin fusionar, sin aviso. En la prueba, `kill` de `moth` respondió `{"status":"killed","name":"moth"}` y su `moth.txt` y su rama desaparecieron.

### 10.6 El sandbox del terminal

En modo Auto, en Windows, los comandos del terminal van al sandbox `exebox`. En la segunda prueba, todos los `git commit` de `ant` y `bee` en la carpeta principal fallaron con `Unable to create '…/.git/index.lock': Permission denied`, y también el `git merge` del coordinador. Sí escribieron archivos en la carpeta, y `wasp` sí pudo hacer commit en su worktree.

El `.git` de cada repositorio que se abrió en Antigravity tiene una entrada de ACL explícita para un SID de capacidad de AppContainer (`S-1-15-3-1024-…`) con solo `ExecuteFile` y `Synchronize`: el derecho de atravesar la carpeta. La pone `exebox.psecAddTraverseACE`. El clasificador de políticas (`toolclassify.JetskiSpec`) tiene `.git` entre sus rutas protegidas. La regla exacta que une las dos cosas no se encontró.

