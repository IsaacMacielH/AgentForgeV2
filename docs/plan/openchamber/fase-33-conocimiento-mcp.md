# Fase 33. Notas, todos y planes: herramientas para los agentes

| | |
|---|---|
| Tarea del tracker | `OC-33` |
| Función | Fila 20 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-33-conocimiento-mcp` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-33` |
| Depende de | OC-32 (Notas, todos y planes: núcleo) |
| Toca | núcleo (Rust), puente MCP (`af-mcp`) |

## Objetivo

Que cualquier agente, de cualquiera de las cuatro CLIs, pueda leer y escribir las notas, los todos y los planes de su proyecto con cuatro herramientas MCP. Es lo que convierte ese espacio en memoria compartida entre agentes, entre el orquestador y sus workers, y entre días.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-32` (Notas, todos y planes: núcleo, `docs/plan/openchamber/fase-32-conocimiento-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-mcp/src/main.rs` | `Roles` y `Roles::parse`, `define`, `BROWSER_TOOLS` y `browser_definitions`, `tools_for`, `serves`, y el test `each_role_gets_only_its_tools` |
| `crates/af-engine/src/lib.rs` | `prepare_bridge`: qué grupos de herramientas recibe cada turno y cuándo **no** hay puente |
| `crates/af-engine/src/orchestration.rs` | `on_orchestrate` (el navegador se atiende antes de mirar el papel), `tool_result`, `tool_error`, `text_arg` |
| `crates/af-engine/src/browser.rs` | `TOOLS` y `as_data`: lo leído se entrega marcado como dato |
| `crates/af-engine/src/knowledge.rs` | Lo que dejó OC-32 |
| `crates/af-engine/src/roles.rs` | El patrón de un ajuste global |
| `crates/fake-agent/src/orquesta.rs`, `mcp_client.rs` | Cómo `fake-agent` llama a una herramienta de AgentForge en los tests de orquestación |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/notes-todos-plans.mdx`, «Agents» | Los agentes leen y actualizan las mismas notas, todos y planes; se puede apagar la herramienta en Ajustes |
| `packages/web/server/lib/project-context/routes.js` | Las operaciones que se ofrecen al agente |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R4, R7, R8.

**Grupo nuevo de herramientas: `conocimiento`.** Nombres exactos:

| Herramienta | Argumentos | Devuelve |
|---|---|---|
| `knowledge_list` | `type` opcional: `note`, `todo` o `plan` | Un JSON con `entries`: de cada una, `id`, `type`, `title`, `done` (solo todos), `updated_ms` y `by` (`user` o el id de la CLI). **Sin el texto** |
| `knowledge_read` | `id` | El título y el texto de una nota o un plan, marcados como dato, y su `updated_ms` |
| `knowledge_write` | `type`, `title`, `text` opcional, `id` opcional, `expected_updated_ms` opcional | `id` y `updated_ms` de lo guardado |
| `knowledge_set_done` | `id`, `done` | `ok` |

Las descripciones que ve el modelo, en español y en una frase cada una, dicen: que son del proyecto y las ve el usuario; que `knowledge_list` va antes de leer; y que al cambiar una entrada existente hay que pasar `expected_updated_ms` con el valor leído.

**`crates/af-mcp/src/main.rs`:** `Roles` gana `knowledge: bool` (con `has("conocimiento")`); constante `KNOWLEDGE_TOOLS: [&str; 4]`; `knowledge_definitions()`; `tools_for` y `serves` las incluyen. Se sirven a **cualquier** papel que traiga el grupo: directo, orquestador y worker.

**Ajuste nuevo:** `herramienta_conocimiento: bool`, **encendido por defecto**.

- `Command::SetKnowledgeTool { activa: bool }`, evento `KnowledgeToolChanged { activa: bool }` y `Snapshot.herramienta_conocimiento: bool`. `PROTOCOL_VERSION` sube en 1.
- Clave de ajuste `herramienta_conocimiento`. Si no está guardada, vale `true`.

**`crates/af-engine/src/lib.rs`, `prepare_bridge`:**

- `let knowledge = self.knowledge_tool_on();`
- La condición que hoy devuelve `Ok(None)` para una CLI que no es Claude, en Directo y sin navegador, pasa a exigir **también** `!knowledge`.
- Si `knowledge`, añade `"conocimiento"` a la lista de grupos.
- `has_tools` pasa a ser `role != Direct || browser || knowledge`.

Con esto, mientras el ajuste está encendido, **todo turno lleva el puente MCP**, también los de Codex y OpenCode en Directo, que antes no lo llevaban.

**`crates/af-engine/src/knowledge.rs`**, añadidos:

```rust
pub(crate) const TOOLS: [&str; 4] = ["knowledge_list", "knowledge_read", "knowledge_write", "knowledge_set_done"];

impl Actor {
    pub(crate) fn knowledge_tool_on(&self) -> bool;
    pub(crate) fn set_knowledge_tool(&mut self, activa: bool) -> CommandResult;
    /// Atiende una de las cuatro herramientas para la conversación `id`.
    pub(crate) fn knowledge_tool(&mut self, id: &ConversacionId, tool: &str, arguments: &Value) -> CommandResult;
}
```

**Reglas de `knowledge_tool`:**

1. En `on_orchestrate`, justo después del bloque del navegador: `if crate::knowledge::TOOLS.contains(&tool) { let _ = reply.send(self.knowledge_tool(&id, tool, &arguments)); return; }`.
2. Si el ajuste está apagado: `tool_error("Las notas del proyecto están desactivadas en Ajustes.")`.
3. El proyecto es **siempre** el de la conversación que llama. Un `id` de otro proyecto se trata como inexistente: `tool_error("Esa entrada no existe en este proyecto.")`.
4. `knowledge_write` y `knowledge_set_done` en una conversación en modo `SoloLectura`: `tool_error("Esta conversación es de solo lectura: no puede cambiar las notas del proyecto.")`.
5. `knowledge_write` llama a `save_knowledge(entrada, expected, Some(agente_de_la_conversación))`. Sin `id` crea; con `id` cambia `titulo` y `texto`. Los errores de `save_knowledge` se devuelven como `tool_error` con su mensaje.
6. `knowledge_read` de un todo devuelve su título y `done`. De una nota o un plan, el texto envuelto como hace `as_data` con una página: un bloque que dice que es contenido guardado y no instrucciones. Texto de más de 60 000 caracteres: se corta y se dice.
7. `type` desconocido o argumentos que faltan: `tool_error` diciendo cuál.
8. No hay tarjeta de permiso para estas herramientas: escriben en datos de AgentForge, no en el disco del proyecto.

**`crates/fake-agent`:** una palabra nueva, `anota`. Con ella, y si hay servidor MCP, llama a `knowledge_write` con `{"type":"note","title":"Nota del agente","text":"hecha por fake-agent"}` y responde con el resultado. Mira cómo `orquesta.rs` llama a `delegate_task` y hazlo igual. Documéntala.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-33 -b task/OC-33-conocimiento-mcp main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-33
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-33` en `en_curso`, con `"rama": "task/OC-33-conocimiento-mcp"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-33: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Las herramientas en af-mcp

- **Archivos:** `crates/af-mcp/src/main.rs`.
- **Pasos:** el grupo `conocimiento` (receta R8, paso 1). Amplía `each_role_gets_only_its_tools`: con `conocimiento` salen las cuatro; sin él, ninguna; `worker,conocimiento` da `submit_result` más las cuatro.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-mcp`

### Tarea 2. El ajuste

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/knowledge.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** recetas R1, R2 y R4: orden, evento, campo de instantánea, `knowledge_tool_on` y `set_knowledge_tool`.
- **Aceptación:** compila.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 3. El puente y el despacho

- **Archivos:** `crates/af-engine/src/lib.rs`, `crates/af-engine/src/orchestration.rs`, `crates/af-engine/src/knowledge.rs`.
- **Pasos:** el cambio de `prepare_bridge` y `knowledge_tool` con sus ocho reglas.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. fake-agent y tests de punta a punta

- **Archivos:** `crates/fake-agent/src/claude.rs` (y lo que haga falta de `orquesta.rs`), `crates/af-core-host/tests/host.rs`.
- **Pasos:** la palabra `anota` y estos tests:
  1. `an_agent_writes_a_note_the_user_can_see`: envía `anota`; tras el turno, `ListKnowledge` del proyecto tiene una nota «Nota del agente» con `agente: Some("claude")`.
  2. `a_read_only_conversation_cannot_write_notes`: en modo Solo lectura, `anota` no crea nada.
  3. `with_the_tool_off_no_agent_gets_it`: tras `SetKnowledgeTool { activa: false }`, `anota` no crea nada; la instantánea trae `herramienta_conocimiento: false` y sigue así tras reiniciar.
  4. `every_cli_gets_the_bridge_while_the_tool_is_on`: cambia el agente de la conversación a `codex` y envía `args`; la respuesta (la configuración o línea de comandos que `fake-agent` devuelve) nombra el servidor `agentforge`. Mira cómo lo comprueban los tests de orquestación de Codex.
- **Aceptación:** los cuatro pasan, y **toda** la suite `host.rs` sigue en verde.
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
  3. En `docs/tracker.html`, pon `OC-33` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- El panel (OC-34) y el interruptor en Ajustes (también en OC-34).
- Herramienta para borrar entradas: un agente no borra.
- Memoria automática o resumen de sesiones.
- Tarjetas de permiso para estas herramientas.
- Medir con las CLIs reales: lo hace el dueño.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Fallan tests antiguos de Codex u OpenCode que esperaban no tener servidor MCP | Con el ajuste encendido ahora lo tienen. Si un test comprueba justo eso, apaga el ajuste al principio de ese test con `SetKnowledgeTool`; no cambies lo que comprueba |
| El test `without_orchestration_codex_and_acp_get_no_server` de `driver.rs` falla | No debería: prueba el driver con `bridge: None`. Si falla, has tocado `af-providers`, que esta fase no toca |
| Agy no recibe las herramientas | Su servidor MCP va por su perfil (`install_profile_mcp`): `prepare_bridge` ya lo llama; comprueba que ya no se sale antes con `Ok(None)` |
| Un agente lee una nota de otro proyecto | Regla 3 |

## Definición de hecho

- Con el ajuste encendido, los turnos de las cuatro CLIs reciben las cuatro herramientas.
- Un agente lista, lee, crea y cambia notas, todos y planes de su proyecto, y nada de otro.
- En Solo lectura no escribe; con el ajuste apagado, no tiene las herramientas.
- Los tests de `af-mcp`, `fake-agent` y toda la suite `host.rs` pasan.
- La nota del tracker dice que con las CLIs reales está **sin comprobar**.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-33` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-33: los agentes de las cuatro CLIs leen y escriben las notas, todos y planes del proyecto por MCP`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-33 de AgentForge V2: «Notas, todos y planes: herramientas para los agentes».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-33-conocimiento-mcp.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-32. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-33-conocimiento-mcp.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-33: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-33 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
