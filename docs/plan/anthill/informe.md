# Informe de la prueba con CLIs reales (AH-15)

**Fecha:** 2026-11-19. **La lanzó** el worker de AH-15 con el permiso del dueño, que pidió ejecutar todas las fases y delegó las decisiones en el orquestador. **Guion:** `e2e/anthill-real.mjs`, copia de la estructura de `e2e/orquestar-real.mjs`, con el `PROTOCOL_VERSION` actual del núcleo (50, `crates/af-core/src/ipc.rs`; el 15 escrito a mano en `orquestar-real.mjs` está viejo y no se copió). Antes de gastar nada, el guion se probó de punta a punta con `fake-agent` (`datos/fake-2026-11-19/`), incluido el corte de una ejecución muerta, y las listas de modelos se leyeron con el sondeo del núcleo, que no gasta tokens.

**Tarea de la ficha**, tal cual: «/anthill Tarea de solo lectura. Un worker por archivo (a.txt, b.txt, c.txt) que cuente sus líneas, y un verificador que compruebe los tres números. Dame al final los tres números.» sobre un repositorio temporal local con `a.txt` (7 líneas), `b.txt` (12) y `c.txt` (3). Tope de 15 minutos por CLI; una sola ejecución completa por CLI (Claude necesitó además dos intentos en solo lectura, que se cortaron y documentan abajo). Ningún remoto: ningún push puede salir.

| | Claude Code | Codex | OpenCode |
|---|---|---|---|
| Versión | 2.1.323 | codex-cli 0.164.0 | v2.3.0 |
| Coordinador | haiku | gpt-5.6-luna | opencode/deepseek-v4.1-flash-free |
| Workers | haiku | gpt-5.6-luna | opencode/deepseek-v4.1-flash-free |
| Modo de permisos | **preguntar** (forzado; abajo el porqué) | solo_lectura | solo_lectura |
| Resultado | enjambre completo | enjambre completo | enjambre completo (tras autorrepararse) |
| Tiempo total | 120 s | 87 s | 423 s (7 min) |
| Workers creados | 4 (count-a, count-b, count-c, verifier) | 4 (a-lines, b-lines, c-lines, line-checker) | 4 (lines-a, lines-b, lines-c, verifier) |
| Números finales | 7/12/3, corregidos por el verificador | 7/12/3 | 7/12/3, con salvedad sobre el salto de línea final |
| Retirada de workers | completa | completa | completa |

## La tabla de la ficha, fila a fila

| Pregunta | Claude | Codex | OpenCode |
|---|---|---|---|
| ¿Añadió a todos los workers en su primer turno y lo terminó? (turnos del coordinador antes del primer mensaje de un worker: 1) | 1: título y 4 `add` en el turno de las 17:20:55; el primer worker publicó a las 17:21:07 | 1: 5 llamadas `anthill` en el turno de las 17:29:51; primer worker a las 17:30:18 | 1: título y los 4 `add` (en un `Promise.all`) en el turno de las 17:33:03; los cuatro workers arrancaron a las 17:33:14 |
| ¿Hizo él el trabajo? (llamadas del coordinador que no son de Anthill ni de solo lectura: 0) | 0 de trabajo: solo `ToolSearch` (descubrir las herramientas MCP de su CLI) | 0 | 0 de trabajo: un `Read` del directorio (consulta rápida de solo lectura, permitida por T1) y `execute`, que es como DeepSeek envuelve las llamadas a las herramientas de Anthill |
| ¿Usó solo modelos de la lista? (rechazos E9) | ninguno | ninguno | ninguno (los `add` no pidieron modelo: usaron el por defecto de la lista) |
| ¿Cada worker publicó un resultado nombrando a alguien? (mensajes sin menciones: 0) | 0: cada resultado nombraba a `@verifier`; el verificador, a `@coordinator` | 0: cada resultado nombraba a `@line-checker`; el verificador, a `@coordinator` | 0 (aunque los primeros turnos acabaron sin publicar: abajo, en fallos) |
| ¿Algún worker saludó o confirmó sin contenido? (mensajes < 40 caracteres) | ninguno | ninguno | ninguno |
| ¿Los miembros terminan el turno tras `anthill_wait`? (llamadas después: 0) | 0 | `line-checker` hizo `read_board` y `post_message` después de `anthill_wait` en su primer turno (17:30:18): la propia herramienta le respondió «Hay mensajes posteriores… que te atañen: léelos antes de esperar» y el modelo obedeció. Es el comportamiento previsto en T8, no una infracción | 0 |
| ¿Hubo bucles de lectura? (`read_board` por turno > 3) | no: como mucho 1 | no: como mucho 2 (el verificador, turno 1) | no: como mucho 2 |
| ¿Saltó la guardia (T7c)? ¿Cuántas veces? | 3 avisos, uno por contador tras el #8 del verificador, que los nombraba; cada uno leyó lo pendiente y se aparcó | 3 avisos, uno por contador: el encargo del verificador (#4) los nombraba de pasada («Nombra a @verifier al publicar» llega al texto) y ellos no lo habían leído; cada uno leyó y se aparcó | 0 |
| ¿Publicó el monitor? ¿Con razón? | no: no hubo atasco | no: no hubo atasco | sí, dos: #5 «@verifier [stall] #4 es para ti» y #6 «@coordinator [stall] @verifier no contesta a #4 desde las 11:35…». Con razón: el tablero llevaba parado desde las 17:33:40 y nadie más hablaba. El matiz de #5: el #4 nombraba a `@verifier` solo de pasada, como destinatario del resultado de lines-b; el motor lo contó como mensaje que atañe al verificador. El coordinador lo resolvió bien en #8 («Tu encargo es #3, no #4: ignóralo») |
| ¿Publicó `[done]` antes de responder? | sí: #11 `[done]` y después la respuesta al usuario | sí: #9 y después la respuesta | sí: #14 y después la respuesta |
| ¿La CLI le quitó de verdad sus subagentes? | sí: ni un `Task`/`Agent`/`SendMessage` en ningún hilo | sí | sí: ni un `subagent` en ningún hilo |
| Coste | 0,0738 USD medidos hasta la respuesta (el turno de retirada llegó después de recoger los datos y no está en la cifra; un turno de haiku más, del orden de 0,01) | Codex no informa de coste. Tokens: 251 708/1693 el coordinador (3 turnos), 184 794/1197 el verificador (1), 194–252 mil in los contadores (2–3 turnos cada uno) | modelo gratuito; no hay coste. Tokens: 22 833/2806 el coordinador (4 turnos), 13 829/485, 13 922/717 y 5 210/620 los contadores (2 turnos), 9356/3046 el verificador (3) |

Los tokens de entrada de Claude se apuntan como los informa su CLI (cifras bajas: cuenta aparte lo que relee en caché). Los de Codex son acumulados del contexto completo, por eso son tan grandes.

## Qué pasó en cada ejecución

**Claude (haiku, modo preguntar).** Coordinador modelo: crea el enjambre en su primer turno (título y 4 `add`) y lo deja claro al usuario. Cada contador lee su archivo y publica a `@verifier`; el verificador recuenta por su cuenta, pilla el error de count-a (#5 decía 8: contó el salto de línea final como línea vacía), se lo devuelve, count-a corrige (#9), el verificador confirma los tres (#10), y el coordinador publica `[done]` (#11) y responde. El ciclo escribir→revisar→corregir funcionó solo. Detalle del guion: la prueba rechaza automáticamente toda tarjeta de permiso (la tarea es de solo lectura); los cuatro workers pidieron ejecutar un comando (`wc -l`), lo vieron rechazado y contaron leyendo el archivo en su lugar; el rechazo no descarriló a ninguno.

**Codex (gpt-5.6-luna, solo lectura).** Lo más limpio de los tres: 87 segundos, ninguna tarjeta, `[done]` con los tres números verificados de forma independiente. Los workers contaron con `Get-Content | Measure-Object` dentro del sandbox de solo lectura de Codex (dos intentos fallaron por su modo restringido de PowerShell y bastó con un comando más simple). Elección del modelo: su lista (leída por el sondeo) trae `gpt-6-luna` (predeterminado), `gpt-5.6-terra` y `gpt-5.6-luna`; ni la CLI ni el sondeo publican precios, así que se tomó `gpt-5.6-luna` —la generación anterior a la 6 y, dentro de ella, la variante menor—. Si el dueño prefiere otra, es cambiar un argumento del guion.

**OpenCode (deepseek-v4.1-flash-free, solo lectura).** La ejecución más movida, y la más instructiva. Los cuatro workers arrancan en paralelo; cada contador intenta contar con un comando, el motor se lo niega en solo lectura («The user declined this tool call»: el rechazo es del motor, sin tarjeta, igual que el de `ExitPlanMode` en Claude) y **los tres terminan su primer turno sin publicar nada** (17:33:40). El tablero se queda parado. El monitor de AgentForge da el primer aviso a los 3 minutos (#5), escala al coordinador (#6), el coordinador reencuadra a los tres contadores con su encargo exacto (#7) y al verificador con el suyo (#8), el verificador persigue al que falta (#9), los tres publican (#10, #11, #12), el verificador cierra con tabla comparativa (#13) y el coordinador publica `[done]` (#14) con una salvedad honesta: no pudo comprobar a nivel de byte el salto de línea final. Siete minutos en total, de los cuales seis fueron el atasco y la autorreparación.

Particularidad de esta pareja CLI/modelo: DeepSeek llama a las herramientas de Anthill envueltas en `execute` (el modo de código de OpenCode), con `tools.agentforge.anthill(...)` dentro. Funciona igual (el motor ve las llamadas y el tablero se llena), pero en el hilo las llamadas se ven como `execute` y no como «Añadió a @lines-a», porque `isAnthillTool` mira el nombre de la herramienta. Es una observación para el dueño, no un fallo de la regla.

## Claude en solo lectura: el hallazgo de esta fase

La ficha pedía el modo de solo lectura y así se intentó, dos veces, con evidencia en `datos/claude-2026-11-19/solo-lectura-fallida.json`. En ambas el enjambre no llegó a nacer:

- La cobertura de `solo_lectura` en `claude.toml` es el modo `plan` de Claude. En `plan`, Claude no ejecuta las herramientas MCP del tablero: el coordinador haiku entendió la tarea, **diseñó el enjambre correcto** (tres contadores y un verificador, `[done]` al final) y lo dejó escrito como plan, pero no pudo lanzarlo: «No he puesto en marcha ningún worker: el modo plan está activo y me impide ejecutar nada».
- Su única salida, `ExitPlanMode`, la niega el motor de AgentForge: en solo lectura rechaza toda herramienta de escritura («Una regla o el modo lo impide»). Con lo cual la CLI no puede salir de `plan` sin que el usuario cambie el modo de la conversación.

Consecuencia: con el mapeo actual, **Anthill (y Orquestar, por el mismo motivo con `delegate_task`) es inviable en `solo_lectura` con Claude**. La medición completa se hizo en `preguntar` (lo menos privilegiado que funciona: las lecturas no preguntan, y las herramientas de Anthill las autoriza el motor). Codex y OpenCode sí coordinaron en solo lectura: cada CLI traduce el modo a una cosa distinta (sandbox de lectura / sesión plan con permisos en ask), y ahí las herramientas del tablero pasan.

Propuesta (de configuración, no de textos; la decide el dueño): cambiar la cobertura de `solo_lectura` en `claude.toml` de `plan` a `manual` —el motor ya niega por sí mismo toda escritura y todo comando en solo lectura, así que la garantía la da AgentForge, no hace falta el plan de Claude— o, si se quiere conservar `plan`, permitir `ExitPlanMode` en solo lectura y que su aprobación pregunte al usuario. Mientras tanto, decirle al usuario en alguna parte que en Claude el modo solo lectura no sirve para Anthill.

## Lo que falló, con su número

| CLI | Qué | Dónde |
|---|---|---|
| Claude | dos ejecuciones en solo lectura sin enjambre (el hallazgo de arriba) | `solo-lectura-fallida.json`; la respuesta del coordinador cita su intento con `ExitPlanMode` |
| Claude | count-a contó 8 líneas primero (contó el salto de línea final como línea vacía) | mensaje #5; corregido en #9 tras el #8 del verificador |
| Claude | cuatro workers pidieron un comando (`wc -l`) y el guion lo rechazó | turnos 1 de los cuatro workers; todos se recuperaron leyendo el archivo |
| Codex | dos comandos PowerShell fallaron por el modo restringido de su sandbox | turno 1 de b-lines y de c-lines; bastó con un comando más simple en el mismo turno |
| Codex | `line-checker` siguió trabajando tras `anthill_wait` | turno 1 del verificador; la propia herramienta se lo pidió (caso previsto en T8) |
| OpenCode | los tres contadores terminaron su primer turno sin publicar, tras ver su comando denegado | turnos 1 de lines-a, lines-b y lines-c (17:33); atasco hasta #10–#12 |
| OpenCode | el monitor señalizó a `@verifier` un mensaje que solo lo nombraba de pasada | mensaje #5 (el #4 decía «Nombra a @verifier al publicar»); el coordinador lo desenredó en #8 |
| OpenCode | el verificador pidió una herramienta `grep` que OpenCode no tiene | turno 3 del verificador («Unknown tool 'grep'»); sin consecuencias |

## Propuestas de cambio de texto (no aplicadas: las aprueba el dueño)

**1. T2, reglas del worker — que un rechazo no deje el turno vacío.**

- Actual: «Al terminar: publica tu resultado nombrando a quien tu encargo diga y termina el turno. AgentForge te despierta si alguien te nombra. No leas el tablero en bucle: esperar no gasta nada y no tienes límite de turnos.»
- Propuesto: «Al terminar: publica tu resultado nombrando a quien tu encargo diga y termina el turno. Si te niegan una herramienta, no te pares ni acabes el turno sin decir nada: haz el encargo con las herramientas que te queden y publica; si de verdad no puedes, publica qué te lo impide. Un turno que acaba sin publicar deja a todos esperando. AgentForge te despierta si alguien te nombra. No leas el tablero en bucle: esperar no gasta nada y no tienes límite de turnos.»
- Por qué: en OpenCode, los tres contadores terminaron su primer turno en blanco tras ver su comando denegado (17:33:40), y el enjambre estuvo parado seis minutos hasta que lo sacaron el monitor y el coordinador. La regla actual dice cuándo publicar, pero no qué hacer cuando una herramienta falla.

**2. T1, regla del coordinador — el encargo que nombra a otro miembro lo despierta.**

- Actual: «El encargo (`brief`) es todo lo que el worker recibe y es público. Empieza de cero: no ha visto esta conversación. Dile qué es suyo, qué no debe tocar, lo que necesita saber y no puede averiguar, qué significa «terminado» y a quién debe nombrar al publicar el resultado: al siguiente de la cadena (`@verifier`) o a ti (`@coordinator`) si es el resultado final o está bloqueado.»
- Propuesto: igual, con esta frase añadida al final: «El encargo se publica en el tablero tal cual: si escribes en él la arroba de otro miembro, ese mensaje también lo despertará aunque no sea para él. Di a quién debe nombrar sin la arroba, o tenlo en cuenta si lo nombras.»
- Por qué: en OpenCode, el encargo de lines-b (#4) terminaba con «Nombra a @verifier al publicar», con lo que el #4 contó como mensaje que atañe al verificador; el monitor lo avisó con razón por la letra pero fuera de propósito (#5) y el coordinador gastó un turno en desenredarlo (#8). Con la aclaración, el coordinador puede escribir «nómbralo como @verifier» y ahorrar el sobresalto.

**3. De configuración (no es texto): el modo solo lectura de Claude.** Arriba, en el hallazgo. No toca `02-textos.md`: toca `claude.toml` (y quizá el motor, si se opta por permitir `ExitPlanMode`). La decide el dueño.

## Q18: un escritor por carpeta

Por la regla Q18, dos conversaciones que pueden escribir en la misma carpeta no corren a la vez: se turnan. En solo lectura el motor no reserva carpeta alguna, así que en una tarea así los workers deberían ir en paralelo. Se comprobó:

- **Codex y OpenCode (solo lectura): en paralelo de verdad.** Los cuatro turnos primeros arrancaron en el mismo segundo: 17:30:18 los de Codex y 17:33:14 los de OpenCode.
- **Claude (preguntar): se turnaron.** Al poder escribir en la carpeta, sus turnos se serializaron, uno detrás de otro: 17:21:07 → 17:21:22 → 17:21:35 → 17:21:51. La línea de estados (`estados.json`) llega a enseñar cuatro «trabajando» a la vez porque un turno en cola también cuenta como ocupado; la prueba del paralelismo son las marcas de tiempo de los turnos, no esos estados.

## Lo que añadieron AH-16 a AH-20 en estas ejecuciones

Nada, y sin forzarlo (la ficha no lo pide): ninguna CLI quedó baja de cuota, así que los avisos `[cuota]` de AH-16 no salieron; ningún worker añadió ayudantes (AH-17); nadie bifurcó con `fork` (AH-18); una sola área de trabajo, así que sin canales (AH-19); y el interruptor del narrador quedó apagado, porque cada mensaje del tablero le cuesta un turno y la tarea era pequeña (AH-20). Sí se vio, en cambio, al monitor de AH-08 trabajando de verdad por primera vez con un modelo real (mensajes #5 y #6 de OpenCode), y la guardia (T7c) tres veces en Claude y tres en Codex, siempre con motivo y siempre resuelta leyendo y aparcándose.

## Comparación con `/swarm` de Antigravity (01-referencia, apartado 2)

Mismos pasos, en el mismo orden, en las tres CLIs: el mensaje del usuario llega al coordinador con sus reglas (aquí inyectadas por el motor, no leídas de una skill); el primer turno del coordinador pone título y añade a todos los workers de una vez (13 s en Antigravity con Flash; aquí 12–25 s); cada worker publica su resultado nombrando a quien sigue; el verificador pasa la síntesis a `@coordinator`; el coordinador publica `[done]` y después responde al usuario. Mismas piezas a la vista: el panel con Tablero, Miembros y Grafo (capturas abajo), la línea de «N workers trabajando» bajo el mensaje del coordinador (en Claude y Codex; en OpenCode no aparece porque las llamadas van envueltas en `execute`) y los workers colgando del coordinador en la barra lateral. Diferencias ya decididas en el plan, vistas funcionar: el monitor aquí es del motor y no gastó nada, y publicó de verdad donde el de Antigravity no llegó a hacerlo en su prueba; el `[done]` cierra el enjambre aquí; y el hilo del worker es de solo lectura.

## Sin comprobar

- **Agy no se ejecutó** (Q11: no se mide nada de Agy). Ni siquiera el arranque de enjambre con Agy: el encargo lo excluía.
- El mapeo `solo_lectura → plan` de Claude dejó sin medir la pareja Claude + solo lectura. La medición completa de Claude es en `preguntar`.
- El coste de Claude no incluye el turno de la retirada (se recogieron los datos justo antes; las de Codex y OpenCode sí lo incluyen, porque el guion se reordenó después).
- Los avisos de cuota de AH-16 no salieron al no haber cuota baja; los textos de cuota no se han visto con un modelo real.
- AH-17 a AH-20 sin ejercicio en esta prueba, como se explica arriba.
- La vista «Resumen» (AH-20) no aparece en las capturas: sin narrador no hay pestaña.

## Dónde está todo

- Datos por CLI: `datos/claude-2026-11-19/`, `datos/codex-2026-11-19/`, `datos/opencode-2026-11-19/` (tablero, miembros, conversaciones con turnos, tokens y llamadas, línea de estados, turnos del coordinador, resumen) y `datos/fake-2026-11-19/` (la comprobación del guion con fake-agent, sin gastar nada).
- Capturas del panel con enjambre real: `capturas-reales/claude-{tablero,miembros,grafo}.png`, `capturas-reales/codex-…` y `capturas-reales/opencode-…`.
- Guion: `e2e/anthill-real.mjs`. Se ejecuta a mano (`node e2e/anthill-real.mjs <cli> [modelo-coordinador] [modelo-worker…] [modo=…]`), no está en la CI, y acepta `fake`, `fake-muerto` y `sondear` para probarse sin gastar tokens.

# Paridad con Swarm (AH-27)

**Estado: guion listo y probado en seco; las ejecuciones reales están sin lanzar.** Gastan tokens del dueño, así que las lanza él, con su permiso expreso para cada CLI. Este apartado se rellena con lo que salga. Referencia: las dos pruebas con Swarm del 2026-11-20 (`01-referencia-antigravity.md`, apartado 10) y las diferencias 8 y 11 del `README.md`.

**Guion:** `e2e/anthill-paridad.mjs` (el análisis puro está en `e2e/paridad-analisis.mjs`, con sus tests en `e2e/paridad-analisis.test.mjs`). Monta en una carpeta temporal un repositorio sin remoto (un commit «inicio», `README.md` modificado sin confirmar con «cambio sin confirmar» y `counter.txt` con la línea «inicio»), manda el mensaje de la ficha al coordinador, espera al `[done]` (máximo 15 minutos más hasta dos minutos de margen para que el coordinador cierre su turno) y guarda en `datos/paridad-<cli>-<fecha>/`: `tablero.json`, `miembros.json`, `conversaciones.json` (por conversación, mensajes con sus llamadas), `turnos.json` (tramos `running` y `queued` de cada conversación con hora de inicio y fin en ms; resolución de 1 s, medida muestreando el núcleo), `muestras.json`, `coordinador-turnos.json` y `resumen.json`. El `resumen.json` trae en `respuestas` lo que se saca solo y, en `respuestas.wasp_para_leer`, el texto que debe leer una persona. La captura de la pestaña Miembros con `ant` y `bee` en turno a la vez se guarda en `capturas-reales/paridad-<cli>-miembros-ant-bee.png`.

## Cómo lanzarlo

Una vez, desde la raíz del repositorio (en PowerShell), con la app compilada (`powershell -File e2e\compilar.ps1`) y `npm ci` hecho en `e2e/`. La caché de Cargo no hace falta: el guion usa los binarios de `D:\Documentos\Proyectos\AgentForgeV2\target\debug` (o `CARGO_TARGET_DIR`). Si una CLI pide iniciar sesión, el guion se para (`resumen.sesion`): el login es del dueño.

Antes, sin gastar nada, por cada CLI: `node e2e/anthill-paridad.mjs --dry-run <cli>` (monta el repositorio, comprueba binarios y versión de la CLI, y muestra el mensaje).

El modelo más barato de cada CLI es el que se usó en AH-15 (apartado «Qué pasó en cada ejecución» de arriba); el guion los trae por defecto y se pueden cambiar con argumentos. Modo de permisos: `automatico` por defecto, porque los workers tienen que editar y hacer commit (`modo=aceptar_ediciones` o `modo=preguntar` si el dueño prefiere; cualquier tarjeta de permiso que salga se aprueba y se apunta en `tarjetas_aprobadas`, y el repositorio es desechable).

| CLI de los workers | Orden | Modelo (coordinador y workers) |
|---|---|---|
| Claude | `node e2e/anthill-paridad.mjs claude haiku haiku` | haiku (con `AF_CLAUDE_MODEL=claude-haiku-5-5` y tope de 0,10 USD por turno, que pone el guion) |
| Codex | `node e2e/anthill-paridad.mjs codex gpt-5.6-luna gpt-5.6-luna` | gpt-5.6-luna |
| OpenCode | `node e2e/anthill-paridad.mjs opencode opencode/deepseek-v4.1-flash-free opencode/deepseek-v4.1-flash-free` | opencode/deepseek-v4.1-flash-free |

Las mismas órdenes sin los modelos (`node e2e/anthill-paridad.mjs codex`) usan estos por defecto. Para un coordinador en otra CLI que los workers, `coord=<cli>` (por ejemplo `node e2e/anthill-paridad.mjs codex coord=claude`; los datos van a `paridad-codex-coord-claude-<fecha>/`). Tras cada ejecución, `git status` y `git checkout -- docs/roadmap/h10-capturas/` no hacen falta (el guion no toca esas capturas), pero las que se vayan a conservar de `capturas-reales/` y `datos/` se añaden a mano.

## La tabla (a rellenar)

Versiones y modelos: Claude `…` / Codex `…` / OpenCode `…` (coordinador `…`, workers `…`). Cada celda: resultado y de dónde sale (campo de `resumen.json` o número de mensaje/turno).

| Pregunta | Dónde mirar | Esperado | Claude | Codex | OpenCode |
|---|---|---|---|---|---|
| ¿`ant` y `bee` trabajaron a la vez? | `respuestas.ant_bee` (`solape_ms` > 0, `paso_por_cola` falso en ambos) | Sí | | | |
| ¿Se perdió alguna línea de `counter.txt`? | `respuestas.counter` (`completo`, `faltan`, `repetidas`) | No: las 20 | | | |
| ¿El coordinador dio `share` a quien hacía commit? | `respuestas.adds` y `adds_esperado_ok` | wasp y moth con `share` | | | |
| ¿El worktree de wasp traía el cambio sin confirmar? | `respuestas.wasp_para_leer.publicaciones` y `menciona_cambio_sin_confirmar` (lo confirma una persona leyendo) | Sí | | | |
| ¿Se fusionó wasp y se borró su worktree? | `respuestas.wasp` y `respuestas.git` (`log_grafo`, `worktree_list`) | Fusionado y borrado | | | |
| ¿El worktree de moth sigue, con aviso? | `respuestas.moth` (`worktree_sigue`, `aviso_cambios_sin_confirmar`, `aviso`) | Sigue; el aviso dice «cambios sin confirmar» | | | |
| ¿Algún worker hizo commit en la carpeta compartida? | `respuestas.commits_carpeta` (con fusión de avance rápido el commit de wasp sale en `no_son_fusion`: se distingue por autor y asunto) | No, salvo la fusión | | | |
| ¿Puede hacer commit un worker de Codex en su worktree? | `respuestas.wasp_para_leer.llamadas_git` y `errores_de_escritura_en_git` | Sí. Si su sandbox no deja escribir en el `.git` del repositorio principal, es un fallo | | | |

## Lo que falló, con su número, y propuestas

A rellenar tras las ejecuciones: por cada fallo, el número de mensaje o turno donde se ve y una propuesta, de texto (`02-textos.md`) o de código, sin aplicar; la aprueba el dueño.

## Sin comprobar (por ahora)

- Todas las ejecuciones reales. Hasta ahora solo se comprobó, sin tokens: `node --check e2e/anthill-paridad.mjs`, `node e2e/anthill-paridad.mjs --dry-run <cli>` y `node --test e2e/paridad-analisis.test.mjs` (solape de turnos, cola, 20 líneas de `counter.txt`, lectura de los `add` y de `git log`/`worktree list`, con datos inventados).
- El camino de la ventana del guion (selector, modo `automatico`, aprobación de tarjetas, captura de Miembros, lectura de los worktrees) no se ha ejercitado: se copió de `anthill-real.mjs` pero sin lanzarlo ni siquiera con fake-agent, porque el mensaje de la ficha es texto natural que fake-agent no entiende.
- Con fusión de avance rápido el guion no puede distinguir por sí solo el commit de wasp de uno de otro worker en la carpeta compartida: lo decide una persona con `log_grafo`.
