# Fase 42. Servidores MCP del usuario: inyección en las CLIs

| | |
|---|---|
| Tarea del tracker | `OC-42` |
| Función | Fila 23 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-42-mcp-usuario-inyeccion` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-42` |
| Depende de | OC-41 (Servidores MCP del usuario: núcleo) |
| Toca | núcleo (Rust) |

## Objetivo

Que los servidores MCP guardados en OC-41 lleguen de verdad a los agentes: en cada turno, el núcleo se los pasa a la CLI por el mismo camino por el que ya le pasa el servidor `agentforge`. Cubre Claude, Codex y OpenCode. Agy queda fuera (Q11).

**Aviso:** el formato con que cada CLI recibe un servidor adicional sale del código que ya inyecta `agentforge` y de la documentación de cada CLI. La comprobación con las CLIs reales gasta tokens y **la hace el dueño**. Dilo en la nota del tracker.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-41` (Servidores MCP del usuario: núcleo, `docs/plan/openchamber/fase-41-mcp-usuario-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-providers/src/driver.rs` | `TurnSpec`, `McpBridge`, `plan_turn`, y los tests `each_family_gets_the_server_and_the_token_never_goes_in_the_argv` y `without_orchestration_codex_and_acp_get_no_server` |
| `crates/af-providers/src/codex.rs` | Dónde se construye `config["mcp_servers"]` con `agentforge` |
| `crates/af-providers/src/acp.rs` | `mcp_servers()`: la lista que va en `session/new` |
| `crates/af-providers/src/claude/plan.rs` | `mcp_config` y `--strict-mcp-config` |
| `crates/af-engine/src/lib.rs` | `prepare_bridge` (escribe el `mcp.json` de Claude) y `start_turn` (construye el `TurnSpec`) |
| `crates/af-engine/src/user_mcp.rs` | `servers_for` y `fingerprint` (fase OC-41) |
| `crates/af-engine/src/approvals.rs` | Cómo se decide una petición de permiso de una herramienta `mcp__servidor__herramienta` |
| `docs/v2/04-plan.md` §3 | «Sujeto: herramienta (`mcp:servidor:*`)» y «Vínculo: huella de un MCP» |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/mcp.mdx` | Un servidor configurado una vez vale para todos los agentes |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R7.

**`crates/af-providers/src/driver.rs`**, tipo nuevo y campo nuevo:

```rust
/// Un servidor MCP del usuario, tal como hay que pasárselo a una CLI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExtraMcp {
    /// Un proceso local.
    Local { nombre: String, comando: String, args: Vec<String>, env: Vec<(String, String)> },
    /// Un servidor remoto.
    Remoto { nombre: String, url: String, cabeceras: Vec<(String, String)> },
}
```

`TurnSpec` gana `pub extra_mcp: &'a [ExtraMcp]`. Todas las construcciones de `TurnSpec` que ya existen (también en tests, y la del turno auxiliar si OC-13 está hecha) pasan `&[]`.

**Qué recibe cada familia:**

| Familia | Locales | Remotos |
|---|---|---|
| `claude-stream-json` | Sí | Sí |
| `codex-app-server` | Sí | **No** |
| `acp` (OpenCode) | Sí | **No** |
| `headless-ndjson` (Agy) | No | No |

Los remotos solo llegan a Claude en esta versión: su formato en Codex y en ACP depende de capacidades que no están medidas. Lo que no llega se **dice** en el transcript (regla 6).

**Formato exacto por familia:**

- **Claude.** El archivo `mcp.json` del turno lo escribe el motor en `prepare_bridge`. Junto a `"agentforge"`, una entrada por servidor:
  - local: `"<nombre>": { "type": "stdio", "command": <comando>, "args": [...], "env": { ... } }`
  - remoto: `"<nombre>": { "type": "http", "url": <url>, "headers": { ... } }`

  El driver de Claude no cambia: ya recibe la ruta del archivo.
- **Codex.** En `config["mcp_servers"]`, junto a `agentforge` (o solo, si no hay puente): `"<nombre>": { "command": <comando>, "args": [...], "env": { ... } }`. **Sin** `default_tools_approval_mode`: las herramientas de un servidor del usuario siguen la política de aprobación de Codex.
- **ACP.** En la lista de `mcp_servers()`: `{ "name": <nombre>, "command": <comando>, "args": [...], "env": [ {"name": …, "value": …}, … ] }`.

**`crates/af-engine/src/lib.rs`:**

1. En `start_turn`, antes de `plan_turn`: `let user_servers = user_mcp::servers_for(&self.user_mcp, &espacio);` y conviértelos a `Vec<ExtraMcp>` con una función nueva de `user_mcp.rs`:

   ```rust
   /// Los que esa familia puede recibir, y los nombres de los que se quedan fuera.
   pub(crate) fn extras_for(servers: &[ServidorMcp], familia: Familia) -> (Vec<ExtraMcp>, Vec<String>);
   ```
2. `prepare_bridge` gana un parámetro `extra: &[ExtraMcp]` y, para Claude, escribe sus entradas en el `mcp.json`. Como hoy, ese archivo se borra al terminar el turno (`release_bridge`).
3. **Claude sin puente configurado** (`self.config.bridge` es `None`, solo pasa en algunos tests): no se inyecta nada.
4. **Codex y ACP sin puente** (conversación en Directo y sin navegador): los servidores del usuario se pasan igualmente por `extra_mcp`; el driver los escribe aunque `self.turn.mcp` sea `None`.
5. **WSL:** un servidor local se lanza donde corre la CLI. Su `comando` se pasa tal cual, sin traducir rutas: es responsabilidad del usuario que exista allí. No se traduce nada.
6. **Avisos en el transcript**, con `self.push_part(&id, Parte::Notice { … })` antes de lanzar el proceso, una sola línea por turno y solo si hay algo que decir:
   - «{CLI} no recibe servidores MCP remotos: se omiten {nombres}.»
   - Con Agy y algún servidor activo: «Agy no recibe los servidores MCP de AgentForge.»
7. **Solo lectura:** en modo `SoloLectura` no se inyecta ningún servidor del usuario (un servidor MCP puede escribir fuera del control de la CLI).
8. **Permisos:** no se añade ninguna regla. En Claude, una herramienta de un servidor del usuario pasa por `approve` como cualquier otra y se rige por el modo y las concesiones. Cuando esa petición se guarda como concesión «siempre» (`remember` en `approvals.rs`), su `huella_mcp` se rellena con `fingerprint` del servidor cuyo nombre aparece en `mcp__<nombre>__…`; y al evaluar una concesión con `huella_mcp`, si la huella actual de ese servidor es otra o el servidor ya no existe, la concesión **no aplica** y se vuelve a preguntar.

**`crates/fake-agent`:** para los tests hace falta ver qué recibió. Mira qué devuelve hoy la palabra `args` en cada personalidad (`claude.rs`, `codex.rs`, `acp.rs`). Si en Codex y ACP no incluye la configuración de MCP recibida, añade una palabra `mcp` que responda con la lista de **nombres** de servidores MCP que le llegaron (en Claude, leyéndolos del archivo de `--mcp-config`). Documéntala.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-42 -b task/OC-42-mcp-usuario-inyeccion main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-42
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-42` en `en_curso`, con `"rama": "task/OC-42-mcp-usuario-inyeccion"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-42: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. El tipo y los drivers

- **Archivos:** `crates/af-providers/src/driver.rs`, `crates/af-providers/src/codex.rs`, `crates/af-providers/src/acp.rs`, `crates/af-providers/src/lib.rs` (para exportar `ExtraMcp`), y las construcciones de `TurnSpec`.
- **Pasos:** `ExtraMcp`, el campo, y los formatos de Codex y ACP. Tests junto a los que hay en `driver.rs`: con un servidor local, Codex lo lleva en `mcp_servers` sin `default_tools_approval_mode`, con y sin puente; ACP lo lleva en la lista de `session/new`, con y sin puente; un valor de variable secreto no aparece en el argv; `without_orchestration_codex_and_acp_get_no_server` sigue pasando con `extra_mcp: &[]`.
- **Aceptación:** todos los tests de `af-providers` pasan.
- **Verificación:** `cargo test -p af-providers`

### Tarea 2. Qué recibe cada familia

- **Archivos:** `crates/af-engine/src/user_mcp.rs`.
- **Pasos:** `extras_for` con tests: Claude recibe locales y remotos; Codex y ACP solo locales y devuelven los nombres de los remotos; Agy no recibe ninguno y devuelve todos los nombres.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine user_mcp`

### Tarea 3. El motor los pasa

- **Archivos:** `crates/af-engine/src/lib.rs`.
- **Pasos:** reglas 1 a 7.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. La huella en las concesiones

- **Archivos:** `crates/af-engine/src/approvals.rs`, `crates/af-engine/src/user_mcp.rs`.
- **Pasos:** regla 8. Función pura `pub(crate) fn server_of_tool(tool: &str) -> Option<&str>` (de `mcp__notas__leer` saca `notas`; de `Bash`, `None`) con tests, y los dos cambios de `approvals.rs`.
- **Aceptación:** los tests de `af-engine` y de `af-core` (los de `grants.rs`) pasan.
- **Verificación:** `cargo test -p af-engine` y `cargo test -p af-core`

### Tarea 5. Tests de punta a punta

- **Archivos:** `crates/fake-agent/src/*.rs` (la palabra `mcp`, si hace falta), `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `a_user_mcp_server_reaches_claude_codex_and_opencode`: con un servidor local `notas` global, envía `mcp` (o `args`) con cada una de las tres CLIs (cambia el agente con `SetAgent`); la respuesta nombra `notas` en las tres.
  2. `remote_servers_only_reach_claude_and_it_says_so`: con un servidor remoto `web`, en Codex el turno lleva un aviso que contiene «no recibe servidores MCP remotos» y `web`; en Claude no hay aviso y `web` llega.
  3. `a_disabled_or_foreign_server_is_not_injected`: uno apagado y uno de otro proyecto no llegan.
  4. `read_only_gets_no_user_servers`: en Solo lectura no llega ninguno.
- **Aceptación:** los cuatro pasan, y toda la suite `host.rs` sigue en verde.
- **Verificación:** `cargo test -p fake-agent` y `cargo test -p af-core-host --test host`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-42` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La pantalla de Ajustes (OC-43).
- Servidores remotos en Codex y OpenCode.
- Agy.
- Traducir rutas de un servidor local para WSL.
- Aprobar automáticamente las herramientas de un servidor del usuario.
- Lanzar las CLIs reales para comprobar el formato.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Codex pierde el servidor `agentforge` | `config["mcp_servers"]` se sobrescribió en lugar de añadirle claves |
| Un test antiguo de Codex o ACP espera `mcpServers: []` | Solo cambia si hay servidores del usuario: con `extra_mcp: &[]` todo queda igual |
| El `mcp.json` de Claude con un servidor remoto no se lee | Comprueba que es JSON válido y que `type` es `http`; el formato real lo confirma el dueño con la CLI |
| El secreto de una variable aparece en el argv de Codex | Va en la configuración que se manda por stdin (`thread/start`), nunca en argumentos |
| Una concesión antigua de un MCP deja de aplicar | Solo si tenía `huella_mcp`: las que la tienen en `None` siguen aplicando como antes |

## Definición de hecho

- Los servidores locales activos del proyecto llegan a Claude, Codex y OpenCode en cada turno; los remotos, a Claude.
- Lo que no llega se dice en el transcript.
- En Solo lectura no se inyecta ninguno.
- Una concesión «siempre» sobre una herramienta de un servidor se invalida si el servidor cambia.
- Los tests de `af-providers`, `af-engine` y toda la suite `host.rs` pasan.
- La nota del tracker dice que con las CLIs reales está **sin comprobar**.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-42` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-42: los servidores MCP del usuario llegan a Claude, Codex y OpenCode en cada turno`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-42 de AgentForge V2: «Servidores MCP del usuario: inyección en las CLIs».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-42-mcp-usuario-inyeccion.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-41. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-42-mcp-usuario-inyeccion.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-42: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-42 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
