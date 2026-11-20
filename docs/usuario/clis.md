# Las CLIs

AgentForge no trae ningún modelo: usa las CLIs que ya tienes instaladas y con sesión iniciada. Las busca al arrancar; «Comprobar de nuevo», en el selector de agente, las vuelve a buscar. La excepción es Openference, que va por su API con `af-agent`, el agente propio que viaja con AgentForge.

## Windows o WSL

En **Ajustes → Proveedores**, cada CLI tiene «Dónde se ejecuta»:

- **Automático:** Claude Code, en WSL si está instalado allí y si no, en Windows; las demás, en Windows.
- **Windows (PowerShell):** la instalada en Windows.
- **WSL · <distro>:** la instalada en esa distro de WSL. Sale una opción por cada distro que tengas.

Al cambiarlo, AgentForge vuelve a comprobar esa CLI, y Ajustes y el selector de agente dicen dónde la encontró («Windows» o «WSL · Ubuntu»). Vale para los turnos y para «Abrir en terminal». Si no está donde elegiste, el error lo dice.

Una conversación de Claude sigue al cambiar de sitio: AgentForge lleva su sesión al otro lado antes de reanudarla, también al abrirla en terminal. No se pierde el hilo por pasar de Windows a WSL o al revés.

**Agy y Openference solo se ejecutan en Windows.**

| CLI | Iniciar sesión | Tarjetas de permiso |
|---|---|---|
| Claude Code | `claude auth login` | Sí |
| Codex | `codex login` | Sí |
| OpenCode | `opencode auth login` | Sí |
| Agy | `agy` | **No: nunca pregunta** |
| Openference | Clave de API en **Ajustes → Proveedores** (ver abajo) | Sí |

AgentForge **nunca inicia sesión por ti**. Si una CLI no tiene sesión, el selector y el error del turno dicen qué ejecutar, y «Abrir terminal» te abre una para hacerlo.

## Qué controla AgentForge en cada una

Cada modo se traduce a lo que cada CLI sabe hacer. Lo que una CLI no hace cumplir no se presenta como barrera: en el selector y en **Ajustes → Cobertura por proveedor** sale en naranja.

![La cobertura en Ajustes](capturas/14-ajustes-cobertura.png)

| Modo | Claude Code | Codex | OpenCode | Agy |
|---|---|---|---|---|
| Solo lectura | Modo plan de la CLI | Solo lectura de la CLI | Modo plan, permisos en «preguntar» | **Solo por el prompt**: no es una barrera |
| Preguntar | Tarjetas | Tarjetas | Tarjetas | No pregunta |
| Aceptar ediciones | Edita sin preguntar, tarjetas para lo demás | Escribe y ejecuta sin preguntar, **también fuera de la carpeta** | Edita sin preguntar; fuera de la carpeta, pregunta | Acepta ediciones |
| Automático | Lo decide el clasificador de Claude | No lo tiene | No lo tiene | No lo tiene |
| Acceso total | Sin preguntas | Sin preguntas ni sandbox | Todo permitido | Acepta ediciones |

**Agy** se usa siempre sin barreras de permisos: no pide tarjetas en ningún modo, y la ventana lo recuerda con un aviso permanente mientras lo usas.

**Tus reglas de rechazo** (concesiones «rechazar») se pasan a cada CLI de la forma que admita. Si una regla no se puede traducir a una CLI, el hilo lo dice: solo vale cuando esa CLI pregunta.

## Openference

[Openference](https://docs.openference.com) es una suscripción de API con modelos como GLM, DeepSeek, Kimi, Qwen y MiniMax. AgentForge lo muestra como un proveedor más, con su letra «F», y va por su API con `af-agent`, el agente propio que viaja con AgentForge: no necesitas OpenCode ni tocar tu `opencode.json`. `af-agent` habla con el núcleo como las demás CLIs, así que sirven los mismos modos, tarjetas, selector de modelo y esfuerzo y el puente de orquestación.

**La clave.** Crea una clave en tu panel de Openference y pégala en **Ajustes → Proveedores → Openference**. «Guardar clave» la cifra con la protección de datos de Windows (DPAPI), atada a tu usuario de este equipo, y la guarda en la base de datos de AgentForge. No vuelve a la ventana ni se escribe en ningún otro archivo. Solo la recibe el proceso de `af-agent` del turno o del sondeo; ni los comandos que ejecute ni sus servidores MCP la heredan. «Quitar clave» la borra. Sin clave, Openference sale como «Sin sesión», con un aviso que dice dónde ponerla. No hace falta reiniciar AgentForge.

**Los modelos.** Salen de `GET /v1/models` con tu clave, así que son los que ofrece tu plan, con sus límites de contexto y sus niveles de esfuerzo. El predeterminado es GLM-5.3. Los modelos de Claude de Openference no están: se cobran de los créditos, no del plan.

**Modos y límites.** En solo lectura no se le ofrece escribir, y un comando pregunta antes; en los demás modos, editar y ejecutar preguntan o se permiten según el modo. Un turno no tiene tope de pasos: sigue mientras el modelo pida herramientas, hasta que termine, canceles o falle la API. Si la respuesta del modelo se corta por longitud a media llamada, normalmente porque la conversación ya llena su contexto, la llamada no se ejecuta y el turno se para con un aviso: empieza otra conversación o baja el esfuerzo. Si una llamada llega con los argumentos incompletos, AgentForge repite esa respuesta sin streaming para recibirla entera. Openference no informa de sus límites de uso a AgentForge: tu consumo del plan está en su panel.

**Orquestar.** En una instalación nueva hay un rol «General · Openference». Si ya usabas AgentForge, tus roles se guardaron antes de que existiera: créalo en **Ajustes → Roles** con el agente Openference.

## Límites de uso

Si la CLI informa de sus límites (por ejemplo, el uso de la sesión o de la semana), salen en el selector y en **Ajustes → Proveedores**, con su hora de reinicio. Si no los informa, lo dice: no es un cero.

![Proveedores y versión en Ajustes](capturas/15-ajustes-proveedores-y-version.png)
