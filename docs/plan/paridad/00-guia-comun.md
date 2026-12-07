# Guía común del plan de paridad (`PP`)

**Léela entera antes de empezar tu fase.** Reutiliza las reglas, el mapa de crates y las recetas `R1` a `R13` de [`../openchamber/00-guia-comun.md`](../openchamber/00-guia-comun.md), con estas particularidades:

- Identificador de tarea: `PP-NN`, rama `task/PP-NN-<slug>`, worktree `..\AgentForgeV2.worktrees\PP-NN`, mensajes de commit `PP-NN: <qué cambia>`.
- Hito en `docs/tracker.html`: `PP`.
- Todas las fases de código se verifican con **`fake-agent`**, sin gastar tokens ni abrir sesiones de login.
- **`Q11` es innegociable:** nunca ejecutes ni sondees `agy` en ninguna fase ni guion.

---

## 1. Vocabulario y convenciones de nombres

| Término | Qué es | Tipo en Rust |
|---|---|---|
| **Categoría de permisos** | Una de las cinco posturas internas de Q7 que gobiernan las reglas transversales del motor | `ModoPermisos` (`SoloLectura`, `Preguntar`, `AceptarEdiciones`, `Automatico`, `AccesoTotal`) |
| **Preajuste nativo** | Una entrada concreta ofrecida por la app del proveedor (`manual`, `acceptEdits`, `approve_for_me`, `turbo`…) con su etiqueta original | `ModoInfo` (IPC) / `ModoCli` (manifiesto TOML) |
| **Agente de sesión** | En proveedores ACP como OpenCode, el agente primario (`build`, `plan` o personalizado) independiente de la postura de permisos | `AgenteSesionInfo` |
| **Comando de proveedor** | Orden `/` descubierta sin tokens de la CLI o declarada para su protocolo | `ComandoProveedor` |
| **Origen de comando** | Quién es dueño de la fila elegida en «/» (`proveedor` o `agent_forge`) | `OrigenComando` |

En `af-core`, los tipos y campos del modelo van en español (`preajuste_permisos`, `agente_sesion`, `ComandoProveedor`) y las variantes de `Command`, `CommandResult` y `CoreEvent` en inglés (`SetMode`, `RunProviderAction`, `SteerMessage`, `DismissProviderNews`). Todo elemento público lleva `///` (`missing_docs` activo).

---

## 2. Contratos compartidos (`af-core`)

### 2.1 Preajustes y agentes de sesión (`PP-01`)

En `crates/af-core/src/ipc.rs`:

```rust
/// Un agente primario de sesión que anuncia un proveedor ACP (por ejemplo `build` o `plan` en OpenCode).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AgenteSesionInfo {
    /// Identificador que recibe el protocolo (`"build"`, `"plan"`, `"revisor"`).
    pub id: String,
    /// Nombre visible (`"Build"`, `"Plan"`).
    pub nombre: String,
    /// Descripción corta anunciada por la CLI.
    #[serde(default)]
    pub descripcion: String,
}
```

`ModoInfo` (`crates/af-core/src/ipc.rs`) mantiene sus campos actuales y gana cuatro con `#[serde(default)]` para no romper instantáneas ni tests existentes:

```rust
pub struct ModoInfo {
    /// Identificador estable del preajuste dentro del proveedor (`"manual"`, `"approve_for_me"`).
    #[serde(default)]
    pub id: String,
    /// Etiqueta nativa visible en el selector (`"Manual"`, `"Approve for me"`).
    #[serde(default)]
    pub etiqueta: String,
    /// Categoría interna de Q7 para el evaluador del núcleo y workers.
    pub modo: ModoPermisos,
    /// Qué lo implementa, en pocas palabras. Se muestra en Ajustes.
    pub cobertura: String,
    /// Lo que hace, en una frase. Se muestra en el selector.
    pub descripcion: String,
    /// Si la CLI lo hace cumplir de verdad. Nada se presenta como barrera si no lo es.
    pub barrera: bool,
    /// Si elegirlo exige confirmación por conversación y prohíbe guardarlo como predeterminado.
    #[serde(default)]
    pub pide_confirmacion: bool,
}
```

`ProviderInfo` gana en `PP-01`:
- `#[serde(default)] pub agentes_sesion: Vec<AgenteSesionInfo>`

En `crates/af-core/src/model.rs`, `Conversacion` conserva `pub modo_permisos: ModoPermisos` y gana:
- `#[serde(default)] pub preajuste_permisos: Option<String>` — el `ModoInfo.id` elegido.
- `#[serde(default)] pub agente_sesion: Option<String>` — en OpenCode, el `AgenteSesionInfo.id` activo (`"build"`, `"plan"`, `<custom>`).

`Command::SetMode` (`ipc.rs`) conserva `conversation`, `mode` y `confirmed`, y gana:
- `#[serde(default)] preset: Option<String>`
- `#[serde(default)] session_agent: Option<String>`

### 2.2 Catálogo de comandos (`PP-04`)

En `crates/af-core/src/model.rs`:

```rust
/// De dónde sale una orden de «/».
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum OrigenComando {
    /// De la CLI o protocolo del proveedor activo.
    Proveedor,
    /// Guardada por el usuario en AgentForge.
    AgentForge,
}

/// Cómo ejecuta AgentForge un comando del proveedor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AccionComando {
    /// Se envía tal cual en el texto del turno.
    #[default]
    EnviarTexto,
    /// Abre un selector o acción local de la ventana (`model`, `permissions`, `effort`, `clear`, `rename`, `fork`).
    ControlLocal,
    /// Invoca una orden estructurada del núcleo (`RunProviderAction`: `compact`, `review`, `undo`).
    RpcProveedor,
    /// Solo existe en modo interactivo: ofrece abrir la TUI de la conversación (`Q15`).
    AbrirTui,
}

/// Un comando o skill anunciado por un proveedor para el selector «/».
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ComandoProveedor {
    /// Nombre sin la barra inicial (`"compact"`, `"review"`).
    pub nombre: String,
    /// Descripción corta.
    #[serde(default)]
    pub descripcion: String,
    /// Pista de argumentos (`"[instrucciones]"`).
    #[serde(default)]
    pub pista_argumentos: String,
    /// Si es integrado de la CLI (`true`) o skill/comando de usuario o proyecto (`false`).
    #[serde(default)]
    pub integrado: bool,
    /// Cómo se despacha al elegirlo.
    #[serde(default)]
    pub accion: AccionComando,
    /// Si es una skill con archivo en disco (Codex `skills/list`), su `SKILL.md`: hace falta para `UserInput::Skill`.
    #[serde(default)]
    pub ruta_skill: Option<String>,
}
```

### 2.3 Compatibilidad de manifiestos (`PP-01`)

En `ModoCli` (`manifest.rs`), `id` y `etiqueta` llevan `#[serde(default)]`. Si llegan vacíos, `Manifest::parse` los rellena a partir de `modo` (`"preguntar"`, `"Preguntar"`…). Así siguen cargando los manifiestos externos sin esos campos, como `crates/af-core-host/tests/manifiestos/agente-de-prueba.toml` y `MINIMAL` en los tests de `manifest.rs`. `Manifest::parse` sigue exigiendo una entrada en la categoría `Preguntar` (`manifest.rs:285`).

---

## 3. Cinco invariantes de seguridad que ninguna fase puede relajar

1. **Separación entre barrera de selección y evaluación de tarjetas (`Q7`):**
   - Todo preajuste con `modo == ModoPermisos::AccesoTotal` **o** descubierto dinámicamente sin clasificar (perfiles extra de Codex, agentes de sesión de OpenCode distintos de `build` y `plan`) tiene `pide_confirmacion = true` (exige `confirmed == true` por conversación y jamás se recuerda como predeterminado).
   - **Única excepción (`D3`, `Q11`):** `Turbo (Bypass)` de `agy` es su preajuste predeterminado, clasificado en `Preguntar` con `pide_confirmacion = false`. La CLI va siempre con `--dangerously-skip-permissions` y lo dice su aviso permanente.
   - Los tests de interfaz miden en las costuras actuales: el botón de modo conserva `data-testid="mode-select"`, `data-value=<categoría>`, las filas `mode-select-<categoría>` en el preajuste canónico, y el `Menu` `role="menu"` con nombre «Modo de permisos». Así `e2e/tests/permisos.spec.js` y `e2e/harness.js` (`chooseMode`, `modeOptions`) pasan sin tocar una línea.
   - Sin embargo, un modo dinámico sin clasificar conserva **`modo = ModoPermisos::Preguntar`** para el evaluador del núcleo (`approvals::evaluate`), de modo que nunca autoapruebe en silencio tarjetas propias de rutas, puente MCP o navegador (*fail-closed*).
2. **Descenso monótono entre proveedores y workers (`Q18`, `Q24`):**
   - La función pura `resolve_preset(manifest, disponibles, pedido_categoria, pedido_preset, confirmado_en_cli) -> ModoInfo` sigue dos reglas:
     a) Si `pedido_categoria == AccesoTotal` y `!confirmado_en_cli`, rebaja la categoría pedida a `AceptarEdiciones`.
     b) Si el proveedor destino no tiene preajuste en la categoría pedida (ej. `Automatico` en OpenCode u Openference), desciende por rango (`Automatico → AceptarEdiciones → Preguntar → SoloLectura`) hasta encontrar el preajuste canónico. **Nunca** deja una conversación o un worker con un modo inexistente en su manifiesto.
   - Si un `preajuste_permisos` guardado desaparece tras actualizar la CLI o editar `config.toml`, el motor restablece el preajuste canónico de `Preguntar` y añade un `Parte::Notice` explicándolo.
3. **Honestidad de barreras (`docs/security.md`):**
   - En Windows, `workspace-write` + `on-request` de Codex (tanto en `Ask on request` como en `Approve for me` con `auto_review`) lleva **`barrera = false`**.
   - En Antigravity (`agy`), solo existen `Plan (solo por prompt)` (`barrera = false`) y `Turbo (Bypass)` (`barrera = false`) (`D3`).
4. **Frontera de configuración de repositorio (`Q23`):**
   - `discover.rs` sonda siempre en una carpeta temporal vacía y con banderas de aislamiento (`--setting-sources user --strict-mcp-config`, `OPENCODE_DISABLE_PROJECT_CONFIG=1`).
   - Los comandos, skills, agentes o perfiles definidos en un repositorio se descubren **exclusivamente en la primera raíz** (`raices[0]`, nunca en raíces añadidas después) y **solo cuando `raices[0].estado_config` es `SinConfiguracion` o `Cargada`**. Con `SinCargar` o `Rechazada` no se lanza ningún proceso sobre la carpeta del proyecto ni se leen comandos ejecutables del repositorio.
5. **Prohibición de pulsaciones a ciegas en ConPTY (`PP-08`) y bloqueo de flags reservados (`PP-12`):**
   - `OpenTui` jamás envía `\r` o `\n` automáticamente al stdin de una pseudoterminal al arrancar. La orden preparada se sanea con `.filter(|c| !c.is_control())`, que cubre `< 0x20`, `0x7F` y los controles C1.
   - Los argumentos extra de `PP-12` viven solo en el SQLite local del usuario y rechazan cualquier flag de protocolo, aislamiento o permisos gobernado por AgentForge.
