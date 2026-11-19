# Las CLIs

AgentForge no trae ningún modelo: usa las CLIs que ya tienes instaladas y con sesión iniciada. Las busca al arrancar; «Comprobar de nuevo», en el selector de agente, las vuelve a buscar.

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
| Openference | Variable `OPENFERENCE_API_KEY` (ver abajo) | Sí, como OpenCode |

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

[Openference](https://docs.openference.com) es una suscripción de API con modelos como GLM, DeepSeek, Kimi, Qwen y MiniMax. AgentForge lo muestra como un proveedor más, con su letra «F», pero por debajo usa **OpenCode**: tienes que tener OpenCode instalado. No hace falta tocar tu `opencode.json`, y tu OpenCode normal no cambia: AgentForge le pasa a cada turno de Openference su configuración, y solo se ven sus modelos.

**La clave.** Crea una clave en tu panel de Openference y guárdala como variable de entorno de tu usuario. En PowerShell:

```powershell
[Environment]::SetEnvironmentVariable("OPENFERENCE_API_KEY", "tu-clave", "User")
```

Después **cierra AgentForge del todo** (también el núcleo, si lo dejaste en segundo plano) y ábrelo de nuevo: la variable solo llega a los programas que arrancan después. Sin ella, Openference sale como «Sin sesión», con un aviso que dice qué variable falta. AgentForge no guarda la clave en ningún archivo: OpenCode la lee del entorno en cada turno.

**Los modelos.** GLM-5.3 (predeterminado), GLM-5.2, GLM-5.3 Flash, DeepSeek V4 Pro, DeepSeek V4.1 Flash, Kimi K3.1 Pro, Kimi K3, Qwen3.8 Max, MiniMax M3, MiMo V2.6 Pro y los gratuitos GLM-5.3 Flash (gratis, hasta el 4 de diciembre de 2026) y DeepSeek V4.1 Flash (gratis, hasta el 31 de diciembre de 2026). Cada modelo tiene sus niveles de esfuerzo; MiniMax M3 y MiMo V2.6 Pro deciden solos cuánto piensan y no los tienen. Para sus tareas pequeñas, como poner título a su sesión, OpenCode usa GLM-5.3 Flash. Los modelos de Claude de Openference no están: se cobran de los créditos, no del plan.

**Modos y límites.** Los modos son los de OpenCode (su columna en la tabla de arriba). Openference no informa de sus límites a la CLI: tu consumo del plan está en su panel.

**Orquestar.** En una instalación nueva hay un rol «General · Openference». Si ya usabas AgentForge, tus roles se guardaron antes de que existiera: créalo en **Ajustes → Roles** con el agente Openference.

## Límites de uso

Si la CLI informa de sus límites (por ejemplo, el uso de la sesión o de la semana), salen en el selector y en **Ajustes → Proveedores**, con su hora de reinicio. Si no los informa, lo dice: no es un cero.

![Proveedores y versión en Ajustes](capturas/15-ajustes-proveedores-y-version.png)
