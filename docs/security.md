# Seguridad de AgentForge V2

Qué protege AgentForge, qué no, y en qué se apoya cada afirmación. Vigente a 2026-11-20 (H10-24). Si cambias algo de lo que se dice aquí, cambia este documento.

**La regla de este documento:** nada se presenta como barrera si no lo es. Cada afirmación apunta al test o a la medición que la sostiene. Si no hay ninguno, lo dice.

Los tests de Rust se citan por su nombre, y los de la ventana por su archivo en `e2e/tests/`.

## Qué es y qué no es

AgentForge lanza CLIs de agentes (Claude Code, Codex, OpenCode y Agy) **con tus permisos de usuario de Windows**. Para Openference usa `af-agent`, el agente propio que llama a su API. Les dice qué pueden hacer y, cuando la CLI lo admite, les hace preguntarte antes de actuar.

**No es un sandbox.** No hay aislamiento del sistema operativo: un agente que la CLI deja actuar puede hacer lo mismo que tú desde una terminal. Es un no-objetivo del plan (`docs/v2/03-sintesis.md`, «Sandbox de sistema operativo: descartar por ahora»).

## La comunicación entre ventana y núcleo

| Afirmación | Evidencia |
|---|---|
| El núcleo escucha en un pipe con nombre propio de cada usuario de Windows | `the_default_pipe_name_is_per_user` |
| El pipe solo admite al dueño del objeto (DACL `D:P(A;;GA;;;OW)`) | Código en `crates/af-core-host/src/pipe.rs`. **Sin test propio** |
| Nada se atiende sin un `Hello` con el token, que es aleatorio, de 32 bytes y se compara en tiempo constante | `no_order_is_served_without_hello`, `a_wrong_token_or_version_is_rejected` y los tests de `token.rs` |
| El token está en `%LOCALAPPDATA%\AgentForgeV2\ipc-token` y hereda sus permisos: solo tu usuario | **Sin test**: se apoya en los permisos de esa carpeta |
| Una ventana de otra versión no se conecta: lo dice y ofrece reiniciar el núcleo | `a_wrong_token_or_version_is_rejected` y `e2e/tests/actualizar.spec.js` |

## El puente MCP de cada turno (`af-mcp`)

| Afirmación | Evidencia |
|---|---|
| Cada turno recibe su propio token, que no va en la línea de órdenes | `a_token_of_a_finished_turn_is_refused` y los tests de `bridge_tests` en `af-providers` |
| Un token de un turno terminado no vale | `a_token_of_a_finished_turn_is_refused` |
| Sin núcleo, el puente deniega; una petición mal formada o recursiva se rechaza | `without_a_core_it_denies`, `a_malformed_request_or_recursion_is_rejected` y `without_a_core_it_denies_and_recursion_is_rejected` |
| Cada papel recibe solo sus herramientas: un worker no recibe `delegate_task`, y el núcleo no se la acepta aunque use su token directamente | `each_role_gets_only_its_tools`, `a_worker_is_offered_submit_result_and_never_delegate` y `a_worker_cannot_delegate_and_a_push_asks_unless_the_user_asked_for_it` |
| En Orquestar, Claude, Codex y OpenCode se lanzan sin sus subagentes: solo pueden delegar con `delegate_task`. Con Agy es solo una petición en el prompt | `an_orchestrator_can_only_delegate_with_agentforge` y `orchestrating_takes_from_each_cli_its_own_way_to_delegate`. Con las CLIs reales (Claude 2.1.323, Codex 0.164.0 y OpenCode 2.3.0), el modelo deja de tener esas herramientas (2026-11-15) |

**El token de Agy va en el entorno de su proceso**, porque su perfil es compartido. Los comandos que ejecute Agy también lo ven. Solo sirve para las herramientas de su propio papel (`docs/roadmap/h8-informe.md`).

## Las claves de API

| Afirmación | Evidencia |
|---|---|
| La clave de API se guarda cifrada con DPAPI para el usuario actual de Windows; ni otra cuenta ni una copia de la base de datos en otro equipo puede descifrarla | `a_secret_goes_and_comes_back_and_is_not_stored_in_clear` y `something_that_was_not_sealed_here_does_not_open` en `crates/af-core-host/src/secretos.rs`. **Otra cuenta, sin probar:** se apoya en DPAPI |
| No queda en claro en la carpeta de datos: la base de datos guarda solo el texto cifrado, en hexadecimal | `the_openference_key_is_saved_encrypted_used_and_removed` recorre todos los archivos de datos y busca los bytes de la clave |
| No vuelve a la ventana: `ProviderInfo` solo dice si hay una guardada y para qué sirve | El mismo test de `host.rs` comprueba que la instantánea no contiene la clave; `ui/src/ApiKeySetting.test.ts` prueba la frase de estado |
| Solo la recibe el proceso de `af-agent` del turno o del sondeo, en su entorno; no va en la línea de órdenes ni en la configuración del turno | `openference_gets_its_key_its_api_and_the_permissions_of_the_turn` en `af-providers` |
| Los comandos que ejecuta `af-agent` y los servidores MCP que lanza no heredan la clave | `the_api_key_does_not_reach_the_commands` y `a_server_never_receives_the_api_key` en `af-agent` |
| Quitar la clave la borra y el proveedor vuelve a «Sin sesión» | `the_openference_key_is_saved_encrypted_used_and_removed` y `e2e/tests/proveedores.spec.js` |

La base de datos puede contener la clave cifrada, pero no el inicio de sesión de ninguna CLI: eso lo guarda cada CLI por su cuenta.

## Permisos: modos y concesiones

| Afirmación | Evidencia |
|---|---|
| Una regla de rechazo gana en todos los modos | `deny_wins_in_every_mode`, `deny_wins_over_an_added_root` y `e2e/tests/permisos.spec.js` («una regla de rechazo gana en todos los modos») |
| `cargo test *` no deja pasar `cargo test; rm x` | `e2e/tests/permisos.spec.js` |
| Enter en el compositor nunca permite una tarjeta | `e2e/tests/permisos.spec.js` |
| Un comando con un secreto no se puede recordar, y la tarjeta lo explica | `a_secret_cannot_be_remembered_and_the_card_says_why` y `e2e/tests/permisos.spec.js` |
| Acceso total pide confirmación en cada conversación y nunca es el predeterminado | `e2e/tests/permisos.spec.js` |
| Una tarjeta sobrevive a cerrar la ventana y a que el núcleo muera | `a_card_survives_killing_the_core` y `e2e/tests/permisos.spec.js` |
| `git push` de un worker pide tarjeta, salvo que tu mensaje al orquestador diga «push» | `a_worker_cannot_delegate_and_a_push_asks_unless_the_user_asked_for_it`. **Es un indicio, no una garantía:** un encargo copiado en tu mensaje también puede contener «push» |

### Lo que cada CLI hace cumplir

La tabla está en `docs/v2/04-plan.md` §3 y en Ajustes («Cobertura por proveedor»). Las dos salen de los manifiestos de `crates/af-providers/manifests/`, así que no pueden contradecirse.

`the_coverage_shown_is_what_is_launched` comprueba que lo que dice la cobertura (por ejemplo, `bypassPermissions`, `read-only` o `--mode`) es lo que se lanza de verdad. Lo medido con las CLIs reales está en `docs/roadmap/h3-datos/` y `h5-datos/`.

Lo que **no** es una barrera, y se dice en la interfaz en naranja:

- **Agy no tiene ninguna.** Se lanza siempre con `--dangerously-skip-permissions` (Q11): no pregunta en ningún modo y tus reglas de rechazo no le llegan. «Solo lectura» en Agy es una petición en el prompt. La ventana lo recuerda con un aviso permanente.
- **Codex en «Aceptar ediciones»** escribe y ejecuta sin preguntar, también fuera de la carpeta (medido en H5).
- **«Automático» de Claude** lo decide el clasificador de Claude, no AgentForge.
- **Una regla de rechazo que no se puede traducir** a una CLI solo vale cuando esa CLI pregunta. El hilo lo avisa.

## Configuración de los repositorios

| Afirmación | Evidencia |
|---|---|
| Los hooks y servidores MCP de un repositorio no se cargan hasta que aceptas; sus instrucciones (`CLAUDE.md`, `AGENTS.md`) sí llegan, como texto | `a_hostile_hook_does_not_run_until_accepted_and_its_instructions_arrive_anyway`, `opencode_does_not_load_the_repository_config_until_accepted` y `e2e/tests/raices.spec.js` |
| Una carpeta añadida nunca carga su configuración | `a_repository_without_executable_config_loads_natively_and_an_added_root_never_does` |
| Git se ejecuta con hooks vacíos, sin `fsmonitor` y con los filtros vaciados | Código en `crates/af-workspace/src/git.rs` y sus tests |

## Inyección desde webs, archivos y repositorios

**No se elimina: se declara.** Un texto malicioso que lea el agente puede intentar convencerle de hacer algo (riesgo 7 del plan). Lo que hace AgentForge:

| Afirmación | Evidencia |
|---|---|
| Lo que AgentForge añade al prompt va marcado como dato, y un archivo no puede cerrar ese bloque | `the_manifest_goes_first_marked_as_data_and_the_text_stays_intact` y `a_file_cannot_close_the_block` |
| Lo que lee el agente en el navegador le llega dentro de `<agentforge-pagina>`, marcado como dato | `each_tool_is_its_action_and_reading_marks_the_page_as_data` y `e2e/tests/navegador.spec.js` |
| Los resultados de los workers llegan al orquestador marcados como dato | `the_wake_marks_results_as_data` |
| Ninguna concesión se crea por algo que diga una web o un archivo: solo desde tus tarjetas o Ajustes | `e2e/tests/navegador.spec.js`: la página intenta crearse una concesión y no puede |
| Solo cuentan las rutas que escribes tú: una ruta citada en un archivo no se añade | `e2e/tests/raices.spec.js` («el texto de un archivo que menciona una ruta no la añade») |
| Un adjunto de texto entra en el prompt como JSON marcado como dato no confiable, y su contenido no añade carpetas: solo su ruta, que eliges tú (Q22) | `text_goes_into_the_prompt_as_escaped_untrusted_data` y `attachments_reach_each_cli_and_their_folder_is_added` |
| Una imagen pegada no da acceso a ninguna carpeta: se guarda en la de datos (`pegados`), que no entra como raíz, y solo se acepta si sus bytes son de una imagen de 10 MB como mucho | `e2e/tests/adjuntos.spec.js` («una captura se pega con Ctrl + V…») |

Las tarjetas siguen preguntando aunque el agente «crea» que algo está permitido.

## El navegador

| Afirmación | Evidencia |
|---|---|
| Los agentes lo controlan sin abrir ningún puerto: `CallDevToolsProtocolMethod` desde la propia ventana | Código en `crates/af-app/src/browser.rs`. El puerto de depuración solo existe en la compilación de pruebas (feature `e2e`), que no va en el instalador |
| Una página del panel no puede invocar órdenes de AgentForge: la capacidad se limita a la WebView de la interfaz | `e2e/tests/navegador.spec.js`. La llamada de la página nunca se responde |
| `localhost`, `127.0.0.1`, `::1` y `*.localhost` no preguntan; cualquier otro dominio, sí, por dominio | `only_local_hosts_skip_the_card`, `another_domain_asks_by_domain_and_remembering_it_stops_asking` y `e2e/tests/navegador.spec.js` |
| Los agentes no escriben en campos de contraseña, de tarjeta ni de códigos de un solo uso | `e2e/tests/navegador.spec.js` (contraseña). **Tarjeta y códigos, sin probar:** se reconocen por el `autocomplete` del campo |
| El navegador no abre `file:` ni otros esquemas que no sean web | `e2e/tests/navegador.spec.js` |
| El perfil del navegador es propio: ni el de la interfaz ni el de tu Edge | Carpeta `navegador` dentro de los datos de V2 |

## Procesos

| Afirmación | Evidencia |
|---|---|
| Cada CLI corre en un Job Object con `KILL_ON_JOB_CLOSE`: detenerla mata a sus nietos | `tests/tree_kill.rs` de `af-process` |
| Si el núcleo muere de golpe, el sistema cierra todo lo que creó, también un hijo a medio lanzar | `a_suspended_child_dies_with_a_contained_parent`, con su caso de control (H9.5-02) |
| Matar el núcleo mata su árbol, y al volver lo dice | `killing_the_core_kills_its_tree_and_the_next_one_reports_it` |
| El instalador apaga el núcleo antes de copiar o de desinstalar | `apagar_stops_the_running_core_and_its_children`, `e2e/instalar.mjs` y `e2e/actualizar-instalado.mjs` |

## Datos en disco

- **Todo está en `%LOCALAPPDATA%\AgentForgeV2`:** la base de datos, el registro del núcleo, el token, los turnos, las copias de trabajo y el perfil del navegador (`af_core::paths`, test `the_default_folder_is_not_the_one_of_v1`).
- **Casi todo está sin cifrar.** Lo protegen los permisos de tu carpeta de usuario. Las conversaciones pueden contener lo que el agente leyó de tus proyectos. La excepción es la clave de API de Openference, que se guarda cifrada con DPAPI (arriba).
- **AgentForge no guarda el inicio de sesión de las CLIs:** cada una usa el suyo, que hace el usuario.

## Instalación

- **El instalador no está firmado:** no hay certificado. Windows avisa con SmartScreen.
- **Se instala por usuario,** sin permisos de administrador. Las actualizaciones se instalan a mano: AgentForge no descarga nada por su cuenta.

## Lo que no está comprobado

- La DACL del pipe y los permisos del archivo del token: código, sin test propio.
- Los campos de tarjeta y de códigos de un solo uso en el navegador.
- El push con tarjeta con una CLI real: el host lo prueba, pero en real ningún worker llegó a intentarlo con tarjeta (`docs/roadmap/h8-informe.md`).
- Que un orquestador no lance otra CLI de agentes desde la terminal (`claude -p`, `codex exec`): solo se le pide en el prompt, y el comando pasa por los permisos de siempre.
- Que una CLI no cambie su comportamiento entre versiones. Las capacidades se midieron con versiones concretas; una versión nueva puede cambiar lo que hace cumplir.
- Que otra cuenta de Windows o un volcado de memoria no puedan leer la clave de API: DPAPI la ata al usuario, pero no hay prueba con otra cuenta ni con la memoria de `af-agent` en marcha.
