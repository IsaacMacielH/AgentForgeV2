# Las CLIs

AgentForge no trae ningún modelo: usa las CLIs que ya tienes instaladas y con sesión iniciada. Las busca al arrancar; «Comprobar de nuevo», en el selector de agente, las vuelve a buscar. Si una corre en WSL, AgentForge la usa allí.

| CLI | Iniciar sesión | Tarjetas de permiso |
|---|---|---|
| Claude Code | `claude auth login` | Sí |
| Codex | `codex login` | Sí |
| OpenCode | `opencode auth login` | Sí |
| Agy | `agy` | **No: nunca pregunta** |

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

## Límites de uso

Si la CLI informa de sus límites (por ejemplo, el uso de la sesión o de la semana), salen en el selector y en **Ajustes → Proveedores**, con su hora de reinicio. Si no los informa, lo dice: no es un cero.

![Proveedores y versión en Ajustes](capturas/15-ajustes-proveedores-y-version.png)
