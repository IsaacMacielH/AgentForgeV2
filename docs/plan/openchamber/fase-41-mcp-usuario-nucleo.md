# Fase 41. Servidores MCP del usuario: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-41` |
| Función | Fila 23 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-41-mcp-usuario-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-41` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Guardar en un solo sitio los servidores MCP que el usuario quiere dar a sus agentes: locales (un comando) o remotos (una dirección), globales o de un proyecto, encendidos o apagados. Esta fase es el dato y sus órdenes. Inyectarlos en cada CLI es OC-42 y la pantalla de Ajustes, OC-43. `docs/v2/03-sintesis.md` ya lo decidió («Registro único de MCP inyectado a todos: adaptar») y no se había construido.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/roles.rs` | El patrón completo de un ajuste global con lista (receta R4) |
| `crates/af-core/src/model.rs` | El macro `id!`, `Rol`, y `Concesion.huella_mcp` |
| `crates/af-core/src/ipc.rs` | `SaveRole`, `RemoveRole`, `RolesChanged`, `Snapshot.roles` |
| `docs/security.md` | Qué se afirma hoy sobre secretos y sobre el servidor `agentforge` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/mcp.mdx` | Servidor local (comando y variables) o remoto (dirección y cabeceras); personal o de proyecto; se apaga sin borrarlo |
| `packages/ui/src/stores/useMcpConfigStore.ts` | La forma de la configuración |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R4, R7.

**`crates/af-core/src/model.rs`:**

```rust
id!(
    /// Identificador de un servidor MCP del usuario.
    ServidorMcpId,
);

/// Cómo se llega a un servidor MCP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum TransporteMcp {
    /// Un proceso que la CLI lanza en esta máquina.
    Local {
        /// El programa.
        comando: String,
        /// Sus argumentos.
        args: Vec<String>,
        /// Variables de entorno, por nombre.
        env: std::collections::BTreeMap<String, String>,
    },
    /// Un servidor al que la CLI se conecta por HTTP.
    Remoto {
        /// La dirección, `http://` o `https://`.
        url: String,
        /// Cabeceras, por nombre.
        cabeceras: std::collections::BTreeMap<String, String>,
    },
}

/// Un servidor MCP que el usuario da a sus agentes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ServidorMcp {
    /// Vacío al crearlo: lo pone el núcleo.
    pub id: ServidorMcpId,
    /// El nombre con el que lo ve la CLI. Minúsculas, cifras, `-` y `_`; de 1 a 32 caracteres.
    pub nombre: String,
    /// Cómo se llega a él.
    pub transporte: TransporteMcp,
    /// Si se inyecta. Apagado se conserva, pero no llega a ninguna CLI.
    pub activo: bool,
    /// El proyecto al que pertenece. Sin valor, vale en todos.
    #[serde(default)]
    pub espacio: Option<EspacioId>,
}
```

**`crates/af-core/src/ipc.rs`:** órdenes `SaveMcpServer { servidor: ServidorMcp }` y `RemoveMcpServer { id: ServidorMcpId }`; evento `McpServersChanged { servidores: Vec<ServidorMcp> }`; campo `Snapshot.servidores_mcp`. `PROTOCOL_VERSION` sube en 1.

**Módulo nuevo `crates/af-engine/src/user_mcp.rs`:**

```rust
const MCP_KEY: &str = "servidores_mcp";
const MAX_SERVERS: usize = 50;
const MAX_VALUE_CHARS: usize = 4000;
/// Nombres que no puede usar un servidor del usuario.
const RESERVED: &[&str] = &["agentforge"];

/// Por qué no vale, o `Ok`.
pub(crate) fn validate(servidor: &ServidorMcp) -> Result<(), String>;
/// Los servidores activos que valen en ese proyecto. Uno del proyecto tapa a uno global del mismo nombre. Por nombre.
pub(crate) fn servers_for(list: &[ServidorMcp], espacio: &EspacioId) -> Vec<ServidorMcp>;
/// Una huella de cómo se llega al servidor: cambia si cambian el comando, los argumentos, la dirección, o los **nombres** de variables y cabeceras. No depende de sus valores.
pub(crate) fn fingerprint(servidor: &ServidorMcp) -> String;

impl Actor {
    pub(crate) fn load_user_mcp(&mut self);
    pub(crate) fn save_mcp_server(&mut self, servidor: ServidorMcp) -> CommandResult;
    pub(crate) fn remove_mcp_server(&mut self, id: &ServidorMcpId) -> CommandResult;
}
```

Campo nuevo en `Actor`: `user_mcp: Vec<ServidorMcp>`.

**Reglas de `validate`:**

1. `nombre`: de 1 a 32 caracteres, solo `a-z`, `0-9`, `-` y `_`; no está en `RESERVED`.
2. `Local`: `comando` recortado no vacío y sin saltos de línea; como mucho 50 argumentos; nombres de variable no vacíos, con solo letras ASCII, cifras y `_`, y que no empiecen por cifra.
3. `Remoto`: `url` empieza por `http://` o `https://` y no tiene espacios; nombres de cabecera no vacíos y solo con letras ASCII, cifras y `-`.
4. Ningún valor (comando, argumento, valor de variable, dirección, valor de cabecera) pasa de `MAX_VALUE_CHARS`.

**Reglas de `save_mcp_server`:** `BadRequest` con el texto de `validate`; `BadRequest` si `espacio` nombra un proyecto que no existe, si ya hay otro servidor con el mismo `nombre` y el mismo `espacio`, o si se supera `MAX_SERVERS`. `id` vacío crea (`self.next_id("s")`); conocido, sustituye; desconocido, `NotFound`. Guarda, emite y devuelve `Done`.

**`fingerprint`:** construye una cadena canónica (tipo, comando, argumentos unidos con `\n`, nombres de variables ordenados; o dirección y nombres de cabeceras ordenados) y devuelve su hash en hexadecimal con `std::collections::hash_map::DefaultHasher`. Mira `context::fingerprint` en `crates/af-engine/src/context.rs`: usa el mismo método.

**Secretos:** los valores de variables y cabeceras pueden ser claves. Se guardan en la base de datos local y viajan a la interfaz para poder editarlos. **Nunca se escriben en el registro:** ningún `tracing` de este módulo incluye valores, solo nombres de servidor.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-41 -b task/OC-41-mcp-usuario-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-41
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-41` en `en_curso`, con `"rama": "task/OC-41-mcp-usuario-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-41: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** recetas R1 y R2 (pasos 1 a 4); campo `user_mcp` en el `Actor` y `servidores_mcp` en la instantánea; brazos provisionales.
- **Aceptación:** compila; existen `ui/src/generated/ServidorMcp.ts` y `TransporteMcp.ts`.
- **Verificación:** `cargo test -p af-core` y `cargo build -p af-engine`

### Tarea 2. Validar, elegir y huella

- **Archivos:** crea `crates/af-engine/src/user_mcp.rs`.
- **Pasos:** `validate`, `servers_for` y `fingerprint`, con tests unitarios: cada regla de `validate` con un caso que falla y uno que pasa; `servers_for` deja fuera los apagados y los de otro proyecto, y el del proyecto tapa al global; `fingerprint` cambia al cambiar el comando o al añadir una variable, y **no** cambia al cambiar el valor de una variable.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-engine user_mcp`

### Tarea 3. Guardar y borrar

- **Archivos:** `crates/af-engine/src/user_mcp.rs`, `crates/af-engine/src/lib.rs`, y `crates/af-engine/src/roles.rs` si `read_json` y `write_json` siguen privados.
- **Pasos:** `load_user_mcp` (en `Engine::start`), `save_mcp_server`, `remove_mcp_server` y sus brazos.
- **Aceptación:** sin avisos de clippy.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 4. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `user_mcp_servers_are_kept_and_validated`: guarda uno local y uno remoto; la instantánea los trae con ids; `agentforge` como nombre, un nombre con mayúsculas, una dirección `ftp://` y un duplicado dan `BadRequest`; tras `core.restart()` siguen; `RemoveMcpServer` los quita.
  2. `secrets_never_reach_the_log`: guarda un servidor con la variable `CLAVE` de valor `secreto-de-prueba-123`; lee `core.log` de la carpeta de datos del test y comprueba que no contiene ese valor.
- **Aceptación:** los dos pasan.
- **Verificación:** `cargo test -p af-core-host --test host user_mcp secrets_never`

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
  3. En `docs/tracker.html`, pon `OC-41` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Inyectarlos en las CLIs (OC-42) y la pantalla de Ajustes (OC-43).
- Comprobar que el servidor arranca o listar sus herramientas.
- OAuth de servidores remotos.
- Leer `.mcp.json` del repositorio: eso ya lo decide Q23.
- Cifrar los valores guardados.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `BTreeMap` no se exporta a TypeScript | `ts-rs` lo exporta como un objeto de claves a valores; si falla, añade `#[ts(type = "Record<string, string>")]` al campo |
| La huella cambia entre ejecuciones | Los nombres deben ir ordenados: `BTreeMap` ya los da en orden |
| El test 2 encuentra el secreto | Algún `tracing` imprime el servidor con `{:?}`: registra solo `nombre` |

## Definición de hecho

- Los servidores MCP del usuario se guardan, validan, listan y borran, y sobreviven a un reinicio.
- `servers_for` da los que tocan a un proyecto y `fingerprint` una huella que no depende de los secretos.
- Ningún valor secreto llega al registro.
- Los tests unitarios y los dos de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-41` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-41: el núcleo guarda los servidores MCP del usuario, globales o de un proyecto`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-41 de AgentForge V2: «Servidores MCP del usuario: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-41-mcp-usuario-nucleo.md

Reglas:
- Sigue las tareas de fase-41-mcp-usuario-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-41: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-41 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
