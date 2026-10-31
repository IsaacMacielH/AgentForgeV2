# Fase 1: Herdr

> **Rutas de V1.** Este análisis se escribió en el repositorio de V1. Los enlaces a `plan`, `adr`, `providers` y `perf.md` apuntan a la carpeta hermana `D:\Documentos\Proyectos\AgentForge` (V1, de solo lectura), y funcionan si ambas carpetas están juntas. Las rutas sin enlace como `crates/agentforge-*` o `docs/...` también son de V1.

Análisis del 2026-10-30. Solo lectura: no ejecuté `herdr.exe` ni instalé nada. No usé `/reverse-engineer-anything`, porque el código y la documentación son públicos; del binario local solo leí sus metadatos y cadenas de texto.

**Etiquetas.** [OBSERVADO] lleva archivo o evidencia. [INFERIDO] es una interpretación mía.

**Cómo se leyó.** Los archivos locales los leí directamente. Las páginas de GitHub y de herdr.dev las leí con una herramienta web que resume el contenido, así que los datos remotos tienen la precisión de ese resumen: **cito archivo, no línea**.

## 1. Qué es y qué hay disponible

**Herdr es un gestor de terminales para agentes de programación.** No envuelve ni sustituye a los agentes: ejecuta sus TUIs en terminales reales, detecta su estado y los mantiene vivos aunque se cierre la ventana. Se define como «the runtime your coding agents live on» ([README](https://github.com/herdrdev/herdr)).

| Pregunta | Respuesta | Evidencia |
|---|---|---|
| ¿Qué hay en `C:\Users\Binte\.herdr`? | Solo el paquete 0.9.5: `herdr.exe`, ConPTY y avisos de terceros. **Sin código fuente** | [OBSERVADO] listado local |
| ¿Hay datos de uso? | Una sesión mínima en `%APPDATA%\herdr`, sin uso real; el último registro es del 2026-10-26 | [OBSERVADO] `session.json`, `herdr-server.log` |
| ¿Hay repositorio? | **Sí, público:** `herdrdev/herdr` con la etiqueta `v0.9.5` | [OBSERVADO] [herdr.dev/llms.txt](https://herdr.dev/llms.txt) |
| ¿Binario firmado? | No | [OBSERVADO] Authenticode `NotSigned`; la documentación lo admite |

**Son tres productos; solo el primero está instalado aquí** [OBSERVADO en [herdr.dev](https://herdr.dev) y [README de herdr-app](https://github.com/herdrdev/herdr-app)]:

| Producto | Qué es | Pila |
|---|---|---|
| `herdr` 0.9.5 | La TUI analizada, con servidor propio | Rust, `ratatui` 0.30, `crossterm`, tokio |
| `herdr-core` (`hc`) | Programa local que ejecuta las terminales, sin interfaz propia. API OpenRPC con JSON Schema (`hc schema`) | Rust y Zig; Apache-2.0 |
| `herdr-app` 0.1.10 | **Ventana de escritorio nativa**, cliente de `herdr-core` | Rust, **GPUI**, `ghostty-sys` (Zig) |

### Licencia

**Apache-2.0** en `v0.9.5` [OBSERVADO: `LICENSE` de la etiqueta] y en `herdr-app` [OBSERVADO: `Cargo.toml`].

**Ojo con el historial:** el `LICENSE` tiene un commit «relicense herdr under apache-2.0» del 2026-07-22 y otro anterior, «clarify dual licensing». Los resultados de búsqueda muestran forks con AGPL-3.0, de modo que **el código anterior a esa fecha puede tener otra licencia** [INFERIDO]. Copiar código de Herdr solo es seguro desde esa versión, y requiere conservar los avisos de Apache-2.0.

## 2. Qué resuelve

| Problema | Solución de Herdr | Evidencia |
|---|---|---|
| Saber qué agente necesita al humano | Estados `blocked`, `working`, `done`, `idle`, `unknown`, propagados de panel a pestaña y a workspace | [OBSERVADO] `concepts.mdx`, `agents.mdx` |
| Que el trabajo sobreviva a la ventana | Servidor que posee los procesos; los clientes se conectan a él | [OBSERVADO] `session-state.mdx` |
| Reanudar tras un reinicio | Restaura el diseño y relanza `claude --resume <id>` o `codex resume <id>` | [OBSERVADO] `session-state.mdx` |
| Coordinar agentes | CLI y socket: `agent start`, `prompt`, `read`, `wait` | [OBSERVADO] `agent-automation.mdx` |
| Trabajar en varias máquinas | Máquinas SSH en la misma barra lateral | [OBSERVADO] README |
| Soportar muchos agentes | 22 manifiestos TOML de agentes | [OBSERVADO] `agent-detection\remote\*.toml` |

## 3. Modelo de workspace

Jerarquía: **sesión → workspace → pestaña → panel**. El panel es una terminal real y puede contener un agente [OBSERVADO: `concepts.mdx`].

Hallazgos [OBSERVADO en `src/workspace.rs`, salvo indicación]:

- **La carpeta no define el workspace.** Su identidad se deriva del directorio de la **primera pestaña**, y si no hay terminal, de `identity_cwd`. El nombre y los datos de Git son una caché.
- **Git es opcional:** sin repositorio, el nombre sale de la carpeta.
- **No hay registro ni confianza:** el arranque rápido es ejecutar `herdr` en la carpeta y abre un workspace (`quick-start.mdx`). `Workspace` no tiene ningún campo de autorización.
- **Cada panel tiene su propio directorio** (`session.json` guarda `cwd` por panel). Por tanto, un workspace puede tener paneles en carpetas distintas, aunque Herdr no lo presenta como función multi-raíz y su identidad sigue saliendo de una sola carpeta. No hay concepto de «varias raíces de una conversación» [INFERIDO].
- **Los worktrees son workspaces normales agrupados** con el de su repositorio (`worktree_space`). `herdr worktree create` crea la rama y la carpeta y los abre; `remove` no borra la rama, y una copia sucia exige `--force` (documentación de worktrees).
- **`--trust-repository` solo vale para ese comando** y no cambia la configuración de Git (documentación de worktrees).

**La app de escritorio** cambia el nombre a *space*: «una máquina, normalmente un repositorio», con pestañas y paneles que contienen terminales **o paneles de mods**. Las direcciones son del tipo `t7` o `vps/t7` [OBSERVADO: README de herdr-app].

**Lección para R3 y R4** [INFERIDO]: Herdr no tiene el problema de R3 porque no intenta ser frontera de nada. La organización y la autorización son cosas separadas, y V1 las unió. Pero Herdr tampoco resuelve R4: una **sesión de agente** multi-raíz sigue siendo cosa de cada CLI.

## 4. Modelo de permisos

**Herdr no tiene modelo de permisos.** No lo implementa ni lo promete:

- **Las peticiones de permiso se quedan en la TUI del agente.** Herdr las detecta leyendo la pantalla y marca `blocked`; responderlas es teclear (`agent send-keys`) [OBSERVADO: `agents.mdx`, `agent-automation.mdx`].
- **Sin tokens en el socket:** la documentación no describe autenticación, y el acceso depende del propio socket local [OBSERVADO: `socket-api.mdx`].
- **Sin límites documentados entre agentes:** la documentación no describe reglas sobre quién puede controlar a quién [OBSERVADO: `agent-automation.mdx`]. No comprobé si el código impone alguna.
- **Mods sin sandbox:** el README de la app los declara código de confianza [OBSERVADO].
- **Una salvaguarda útil:** `agent prompt` no envía nada a un agente `blocked` y devuelve `agent_blocked`, para no escribir encima de un diálogo de aprobación. La propia documentación avisa de que `idle` no significa autorización [OBSERVADO: `socket-api.mdx`, `agents.mdx`].

**La detección por pantalla es frágil, y Herdr lo admite:** un diálogo nuevo se muestra como `idle` hasta que se añade su regla [OBSERVADO: `agents.mdx`]. `claude.toml` lo confirma, con regex por versión de la CLI, comentarios sobre incidencias concretas y una regla `legacy_no_prompt_blocker` que busca frases como «do you want to». Es de 2026-10-11, y Herdr descarga manifiestos desde `herdr.dev` para no depender de una versión nueva del programa [OBSERVADO: `agent-detection\status.toml`, `herdr-server.log`].

**El propio Herdr se aleja de esa vía.** El README de `herdr-core` dice que guarda lo que cada programa le informa y **no deduce el estado del texto de la pantalla**; los programas que no informan no tienen estado [OBSERVADO]. Es un argumento externo a favor de los protocolos estructurados de V1.

**Efecto en R1** [INFERIDO]: Herdr **no sirve de modelo para los botones de permiso**. Elimina la fricción de V1 dejando cada CLI con sus propios permisos, pero no ofrece concesiones por ruta o por sesión ni una interfaz unificada. Es, además, el motivo por el que muestra terminales y no un transcript.

## 5. Otras piezas técnicas

### Orquestación

- **Transporte:** la terminal del otro agente es el canal: `agent prompt` escribe y `agent read` lee [OBSERVADO].
- **Sin resultados estructurados ni hechos verificados:** recibe texto de pantalla, y `agent wait` observa solo estados [OBSERVADO]. Herdr no distingue lo declarado de lo comprobado, que sí hace V1 con Git.
- **Advertencias reales de su documentación:** un timeout no prueba que no se enviara la entrada, y las esperas no tienen plazo por defecto [OBSERVADO].

### Protocolos de estado

- **Informes del agente:** `pane report-agent` con `--state`, `--seq` monótono y `resume_argv` validado (hasta 64 argumentos, 8 KiB). Un informe gana a la pantalla [OBSERVADO: `add-herdr-support.mdx`].
- **OSC 7501:** el Program Status Protocol de `herdr-core`. Un programa informa `working`, `done`, `blocked` o `error` [OBSERVADO en su README]. No leí la especificación completa.
- **Jerarquía en `herdr-core`:** un agente lanzado en una terminal de `hc` es hijo de ella; informa con `hc send`, el padre espera con `hc wait --children all`, y los hijos terminan con él salvo `--outlive-parent` [OBSERVADO en su README]. Se parece más al modelo de orquestador y workers de V1 que `agent prompt` y `agent read`.

### Integraciones

Escribe en la carpeta de cada CLI: `~/.claude/hooks/herdr-agent-state.sh` más `settings.json`, y en Codex `hooks.json` y `[features] hooks = true`. Desinstalar no revierte ese `config.toml` [OBSERVADO: `integrations.mdx`]. Con Claude y Codex **el hook solo aporta la identidad de sesión; el estado sigue saliendo de la pantalla**.

### Persistencia

| Vía | Qué conserva |
|---|---|
| Separar el cliente | Todo: los procesos siguen vivos |
| Reinicio del servidor | Diseño y carpetas; los procesos no vuelven |
| Reanudación nativa | La conversación, si hay referencia de sesión válida |
| Traspaso en vivo durante una actualización | Paneles vivos; experimental y **no disponible en Windows** |

[OBSERVADO: `session-state.mdx`, `windows-beta.mdx`]

### API local

JSON por líneas sobre socket o named pipe. Los eventos son **señales para invalidar, no un historial**: si un suscriptor se atrasa recibe `events_lost` y debe reconciliar con `session.snapshot` [OBSERVADO: `socket-api.mdx`].

### Windows

Soporte nativo real con límites declarados: ConPTY empaquetado (`1.24.260710001` según `herdr-conpty.json`), `cmd.exe` y PowerShell. Son parciales el seguimiento de `cd` en PowerShell y los IME CJK, y no se admiten binarios firmados ni el traspaso en vivo [OBSERVADO: `windows-beta.mdx`].

### Interfaz de `herdr-app`

Es lo más relevante para la Fase 5 [OBSERVADO en `Cargo.toml` y `AGENTS.md` de herdr-app]:

- **GPUI** (`gpui-pre` 0.3.8 con plataforma propia para Windows) y terminal con `ghostty-sys`.
- **Sin WebView** en sus dependencias y sin navegador mencionado.
- **Arquitectura:** núcleo pequeño con el modelo, los comandos y las API, y **el resto como mods de JavaScript**. Las `.d.ts` generadas son la referencia, y un `AGENTS.md` enseña la app a los agentes del usuario.
- **Coste a tener en cuenta:** su `[patch]` sobrescribe 11 crates, entre ellas `gpui-pre`, `gpui-pre-windows` y `taffy`, y vendoriza `gpui-kit` [OBSERVADO]. Sugiere que usar GPUI hoy exige asumir mantenimiento propio [INFERIDO].

V1 descartó GPUI en [plan 06 §20.1](../../../AgentForge/docs/plan/06-gui-testing-tooling-repo.md) por falta de verificación con agentes y de estabilidad de API. `herdr-app` demuestra que **hay una app GPUI distribuida para Windows**, pero no es prueba de su calidad: no la he ejecutado.

## 6. Qué adoptar y qué no

Compara con lo que V1 ya tiene (P25, P26): `Ctrl+J`, cola de atención, terminal rápido, `wait_for_task_output`, ConPTY empaquetado y sonidos.

| Función | Decisión propuesta | Motivo |
|---|---|---|
| Identidad de workspace separada de la autorización | **Adoptar** | Resuelve la raíz de R3 |
| Git opcional | **Adoptar** | Abrir carpetas no debería exigir un repositorio |
| Estados `blocked/working/done/idle/unknown` con propagación | **Adoptar** | Encaja con el Inbox; incluir `unknown` es honesto |
| `done` hasta que se ve, por cliente | **Adoptar** | Convierte el Inbox en una cola real |
| Núcleo que sobrevive a la ventana | **Adaptar** | Da continuidad; decidir en la Fase 4 si V2 lo necesita desde el principio |
| Reanudación nativa con validación y vuelta a un shell | **Adaptar** | V1 ya exige evidencia por versión y política; conservar eso |
| Pestañas y paneles con terminal o panel de extensión | **Adaptar** | Base del lienzo: chat, terminal, navegador y agentes como tipos de panel |
| Worktrees como workspaces agrupados, sin borrar ramas | **Adoptar** | Más simple que los mecanismos de V1 |
| Salvaguarda `agent_blocked` | **Adoptar** | Nunca escribir encima de una petición de permiso |
| Eventos como invalidación, más snapshot | **Adaptar** | V1 ya recupera tras `Lagged`; revisar si simplifica |
| `seq` monótono y `resume_argv` validado | **Adoptar** | Protege frente a informes atrasados y comandos arbitrarios |
| Mods de JavaScript con `.d.ts` | **Decidir en Fase 4** | Muy extensible, pero añade un runtime y código sin sandbox |
| Máquinas SSH | **Decidir en Fase 4** | No está en tu visión de V2 |
| Terminal como canal entre agentes | **Descartar** | Sin hechos verificados; hay reintentos ambiguos |
| Estado leído de la pantalla como vía principal | **Descartar** | Frágil. V2 quiere transcript y botones, que exigen protocolos estructurados |
| Interfaz centrada en TUIs | **Descartar** | Incompatible con el transcript renderizado y los permisos como botones |
| Hooks escritos en las carpetas de las CLIs | **Descartar** | Modifican la configuración del usuario y la desinstalación no los revierte del todo |
| Manifiestos descargados de un tercero | **Descartar** | V1 ya lo descartó; un proveedor de V2 no debe cambiar en caliente |
| Socket sin autenticación entre agentes | **Descartar** | V1 tiene token por tarea, que es mejor |
| Telemetría activada por defecto | **Descartar** | La app la activa; V2 es local por principio |

**La idea central** [INFERIDO]: Herdr y V1 son complementarios. Herdr acierta en la organización del trabajo y en la atención, y no intenta controlar. V1 acierta en el control (hechos, tokens, protocolos) y se equivocó organizando. **V2 debería combinar el modelo espacial y de atención de Herdr con los protocolos estructurados de V1.**

## 7. Riesgo que queda abierto

**La terminal y el transcript no se llevan bien.** Un agente en una TUI, como en Herdr, da paridad total con la CLI, pero sin transcript propio ni botones. Un agente por protocolo, como en V1, da las dos cosas, pero no cubre todo lo que tiene la TUI. V2 tendrá que elegir por proveedor o permitir ambos, y se lo preguntaré en la Fase 4.

## 8. Lo que no pude determinar

1. **Rendimiento y aspecto real de `herdr-app`:** no está instalada y no la ejecuté. Por tanto, no sé si GPUI en Windows es más agradable que egui.
2. **Estabilidad de `gpui-pre` y quién lo mantiene:** solo vi el nombre y la versión; tampoco comprobé su licencia.
3. **`herdr-core`:** leí solo su README. No sé cuánto comparte con la TUI 0.9.5, y su modelo de seguridad está en un documento que no revisé.
4. **Permisos del named pipe en Windows:** la documentación habla de named pipe, pero `%APPDATA%\herdr` contiene `herdr.sock`, y el binario de la app usa `uds_windows`. No revisé `src/api/server.rs`.
5. **Multi-raíz real:** no encontré documentación sobre ello. Lo dicho en §3 sale del modelo de datos.
6. **Licencia exacta anterior al 2026-07-22:** el historial la sugiere y los forks muestran AGPL, pero no leí esa versión del archivo.
7. **Especificación completa de OSC 7501.**
8. **Licencias de los componentes de terceros de Herdr,** más allá de ConPTY.

## Fuentes

- Local: `C:\Users\Binte\.herdr\packages\standalone\releases\0.9.5-x86_64-pc-windows-msvc\`, `%APPDATA%\herdr\`, `%LOCALAPPDATA%\herdr\agent-detection\`.
- Código y documentación: [herdrdev/herdr](https://github.com/herdrdev/herdr), etiqueta `v0.9.5`: `src/workspace.rs`, `LICENSE`, `README.md` y `docs/next/website/src/content/docs/` (`concepts`, `agents`, `agent-automation`, `socket-api`, `session-state`, `integrations`, `add-herdr-support`, `quick-start`, `windows-beta`).
- [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app): `Cargo.toml`, `AGENTS.md`, `README.md`. Rama actual, no una etiqueta.
- [herdrdev/herdr-core](https://github.com/herdrdev/herdr-core): `README.md`. Rama actual.
- [herdr.dev](https://herdr.dev), [llms.txt](https://herdr.dev/llms.txt), [llms-small.txt](https://herdr.dev/llms-small.txt) (leído el primer tercio, el que cubre worktrees, plugins y notificaciones).
- [Historial de LICENSE](https://github.com/herdrdev/herdr/commits/HEAD/LICENSE).
