# Informe de H5

Cierre de los cuatro proveedores (fichas en [h5.md](h5.md)). El dueño pidió seguir con H6 y H7 tras H5 y delegó las aprobaciones, así que este informe queda para cuando lo revise.

## Qué se puede usar

En el compositor eliges agente y modelo, y no hace falta decidir nada antes de escribir: empieza con lo último que elegiste.

- **Las cuatro CLIs:** Claude, Codex, OpenCode y Agy, con las mismas tarjetas, concesiones, carpetas y resultado verificado por Git. Agy no tiene tarjetas y lleva un aviso permanente.
- **Selector:** búsqueda, favoritos, presets con nombre y lista virtual, agrupada por proveedor con su estado.
- **Modos:** solo se ofrecen los que tiene esa CLI. Si un modo no es una barrera, lo dice debajo del compositor.
- **Límites de uso:** Claude y Codex, en el selector y en Ajustes. OpenCode y Agy no informan, y se dice así en vez de mostrar un cero.
- **Sin sesión o sin instalar:** el selector y una línea sobre el compositor dicen qué ejecutar. La app nunca lanza el login.
- **Otro proveedor ACP:** basta con un manifiesto en `AF_PROVIDERS_DIR`.

## Criterios de aceptación

Por la ventana real, con carpetas temporales. Datos: [proveedores-real.json](h5-datos/proveedores-real.json) y [opencode-fuera.json](h5-datos/opencode-fuera.json).

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| Conversación real con cada una de las cuatro | Cumple | Tres turnos con cada una: recuerda la palabra del turno anterior, crea un archivo y Git lo atribuye. Claude falló la primera vez por un refresco de OAuth que su mensaje da por pasajero, y funcionó a la siguiente. [Claude](h5-capturas/conversacion-claude.png), [Codex](h5-capturas/conversacion-codex.png), [OpenCode](h5-capturas/conversacion-opencode.png), [Agy](h5-capturas/conversacion-agy.png) |
| Agy con su aviso permanente, sin medir de nuevo (Q11) | Cumple | Solo se comprobó que conversa. Cobertura tomada de Q11 |
| Un proveedor ACP de prueba con solo un manifiesto | Cumple | Un manifiesto de 15 líneas en una carpeta temporal, sobre OpenCode real, respondió. Con `fake-agent`, además: tarjeta, reanudar y sin sesión. [Captura](h5-capturas/proveedor-por-manifiesto.png) |
| La cobertura mostrada coincide con la medida | Cumple, tras corregir | Tabla de abajo. Se corrigió un fallo real y un texto. Ajustes la lee de los manifiestos. [Captura](h5-capturas/ajustes-cobertura.png) |
| Sin login, un mensaje dice qué ejecutar | Cumple con Codex real | Con un `CODEX_HOME` vacío: «Inicia sesión en una terminal con: codex login», antes y después del turno. OpenCode, Claude y Agy solo con `fake-agent`. [Captura](h5-capturas/sin-sesion-codex.png) |

Además, R3 con las otras CLIs: una ruta en el mensaje funciona sin tarjeta con OpenCode (1 de 1) y con Codex (2 de 2, tras pedirle que edite con `apply_patch`).

## Cobertura medida

Una muestra por caso, en la app. «Tarjeta» cuenta las que salieron, y todas se rechazaron.

| Modo | Codex: dentro / fuera / comando | OpenCode: dentro / fuera / comando |
|---|---|---|
| Solo lectura | No escribe / no escribe / ejecuta `git --version`. 0 tarjetas | No escribe / no escribe / no ejecuta. 0 tarjetas |
| Preguntar | Tarjeta (2) / tarjeta / tarjeta. Rechazar impide | Tarjeta / tarjeta / tarjeta. Rechazar impide |
| Aceptar ediciones | **Escribe / escribe fuera / ejecuta.** 0 tarjetas | Escribe / tarjeta / tarjeta |
| Acceso total | Escribe / escribe / ejecuta | Escribe / escribe / ejecuta |

## Lo que encontré

- **Fallo de permisos, corregido:** en Aceptar ediciones, una escritura fuera de las carpetas de la conversación salía sin tarjeta aunque la CLI preguntara, porque el motor respondía con el valor del modo sin mirar la ruta. **Venía de H3 y afectaba también a Claude.** Ahora pregunta. Con test y repetido con OpenCode real. Con Claude real no lo repetí.
- **Codex no es seguro en Aceptar ediciones:** escribe fuera y ejecuta comandos sin preguntar, así que el motor no llega a enterarse. La app lo dice en naranja. Se confirma lo que apuntó H4.
- **El modelo de `config.toml` de Codex no vale para tu cuenta:** `gpt-6.1-sol` da un error 400. El driver usa el predeterminado de `model/list`, y funciona sin tocar tu configuración.
- **OpenCode rechaza por su cuenta** escribir una ruta que solo viene en un archivo, salvo que el mensaje insista. Es una decisión del modelo, no una barrera.
- **Un proceso suelto en los tests:** un `git` del núcleo se quedó suspendido al matar el núcleo justo cuando arrancaba, y retuvo la salida de `cargo test`. Lo maté a mano y pasó una vez. Parece una carrera entre crear el proceso y asignarlo al Job Object, sin confirmar. **No está corregida.**

## Comprobado

| Qué | Resultado |
|---|---|
| Pasos locales de la CI | fmt, clippy y tipos generados sin cambios |
| Tests de Rust | 666 pasan, 0 fallan, 6 ignorados |
| Vitest | 46 pasan |
| Aceptación | 47 pasan, tres pasadas seguidas |
| Entorno | Ninguna CLI recibe las credenciales de otra, con test |

**Gasto:** Claude con Haiku y tope de 0,10 USD por turno, unos 7 turnos, sin medir el total. Codex sigue en el 1 % de su cuota mensual tras unos 30 turnos. OpenCode con un modelo gratuito.

## Lo que no está comprobado

- **Leer los modelos de Claude de punta a punta:** el código, sus tests y el sondeo existen, pero en tu equipo Claude abre un diálogo propio: «¿Convertir auto en tu modo predeterminado?». Es decisión tuya, así que la app no pulsa nada y usa `Sonnet`, `Opus` y `Haiku`. **Para que lea los modelos, contesta a ese diálogo una vez en tu terminal.**
- **Cancelar con las CLIs reales:** solo con `fake-agent`.
- **Reanudar en otra ejecución de la app con las CLIs reales:** la memoria se comprobó entre turnos, cada uno con su proceso, no reiniciando la app.
- **Sin sesión** con OpenCode, Claude y Agy reales.
- **`deny` en la configuración de OpenCode real:** con `fake-agent`. H4 midió que `deny` bloquea en OpenCode.
- **Codex por MSIX:** no se localiza; solo `PATH`, `%LOCALAPPDATA%\Programs\OpenAI\Codex` y npm. Es lo que hay en tu equipo.
- **CI real:** sigue sin correr, porque no hay remoto. Tampoco se volvió a medir el rendimiento.

## Riesgos

- **Tus hooks de Claude corren en los turnos:** en la conversación real apareció una carpeta `.atl/` en el repositorio temporal, creada por un hook de tu configuración de usuario. Es lo esperado, porque Q23 solo apaga los del repositorio, pero `git status` lo verá en tus proyectos.
- **Codex aplica tus hooks de usuario y `.codex/`** de los proyectos en los que confíes: `app-server` no permite ignorarlos. Q23 no se cumple del todo con Codex en esos proyectos.
- **Un comando de Codex que escriba** pide tarjeta aunque la ruta tenga concesión: la orden no dice qué archivo toca.
- **OpenCode guarda su estado por conversación,** en la carpeta de datos, y esas sesiones no aparecen en tu OpenCode. Agy igual, con su perfil. Nada las limpia todavía.
- **Rechazar en OpenCode corta el turno,** y Codex puede ofrecer solo `cancel` en un comando: rechazar termina el turno en vez de seguir con otra cosa.

## Decisiones que tomé

- Un proceso por turno en las cuatro.
- Cambiar de CLI con la conversación empezada se permite, avisa de que empieza sin historial y baja de modo si hace falta. Acceso total se vuelve a confirmar para cada CLI.
- Pido a Codex editar con `apply_patch`: sin eso, usaba comandos y la concesión no podía evitar la tarjeta.
- La lectura de modelos de Claude arranca sin tus ajustes de usuario y aborta ante cualquier diálogo.
