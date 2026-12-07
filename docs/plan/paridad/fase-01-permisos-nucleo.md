# Fase 1. Preajustes nativos de permisos: núcleo y manifiestos

**Tarea:** `PP-01` · **Rama:** `task/PP-01-permisos-nucleo` · **Depende de:** — · **Toca:** `af-core`, `af-providers`, `af-engine`, `fake-agent`, `af-core-host`, `ui/src/generated` (y ajustes mínimos en `ui/src` para compilar)

## Objetivo

Separar el preajuste nativo de cada proveedor (lo que ve el usuario, Q7 y Q16) de las cinco categorías internas (`ModoPermisos`), actualizar los cinco manifiestos con las decisiones `D2` y `D3`, descubrir agentes primarios de OpenCode y perfiles de Codex sin tokens, y blindar las transiciones entre proveedores, reserva y workers con descenso monótono (`resolve_preset`).

## Tareas

### 1. Contratos (`crates/af-core/src/model.rs` y `crates/af-core/src/ipc.rs`, recetas R1 y R3)

1. En `ipc.rs`, añade `AgenteSesionInfo` y amplía `ModoInfo` y `ProviderInfo` tal como define el apartado 2.1 de `00-guia-comun.md` (`id`, `etiqueta`, `pide_confirmacion` en `ModoInfo`; `agentes_sesion` en `ProviderInfo`).
2. En `model.rs`, añade a `Conversacion` con `#[serde(default)]`:
   - `pub preajuste_permisos: Option<String>`
   - `pub agente_sesion: Option<String>`
3. En `ipc.rs`, amplía `Command::SetMode` con `#[serde(default)] preset: Option<String>` y `#[serde(default)] session_agent: Option<String>`. Actualiza `every_command_round_trips` y sube `PROTOCOL_VERSION` en 1 (actualiza las referencias en `e2e/`).

### 2. Manifiestos y drivers (`crates/af-providers`)

1. En `manifest.rs`, amplía `ModoCli` con:
   - `pub id: String` (identificador estable dentro del proveedor, p. ej. `"manual"`, `"accept_edits"`, `"approve_for_me"`).
   - `pub etiqueta: String` (nombre nativo mostrado en la interfaz).
   - `#[serde(default)] pub revisor: Option<String>` (`approvalsReviewer` en Codex: `"user"` o `"auto_review"`).
   - `#[serde(default)] pub colaboracion: Option<String>` (`ModeKind` en Codex: `"plan"` o `"default"`).
   Añade `Manifest::preset(&self, id: &str) -> Option<&ModoCli>` y haz que `Manifest::mode(&self, categoria: ModoPermisos)` devuelva el **primer** `ModoCli` de esa categoría (el preajuste canónico).
2. Actualiza los cinco manifiestos en `crates/af-providers/manifests/`:
   - **`claude.toml` (Q16):** `plan` (`etiqueta = "Plan"`, `SoloLectura`, `barrera = true`), `manual` (`etiqueta = "Manual"`, `Preguntar`, `barrera = true`), `accept_edits` (`etiqueta = "Accept edits"`, `AceptarEdiciones`, `barrera = true`), `auto` (`etiqueta = "Auto"`, `Automatico`, `barrera = false`), `bypass_permissions` (`etiqueta = "Bypass permissions"`, `AccesoTotal`, `barrera = false`).
   - **`codex.toml` (`D2`):**
     1. `plan`: `etiqueta = "Plan"`, `SoloLectura`, `sandbox = "read-only"`, `aprobacion = "on-request"`, `colaboracion = "plan"`, `barrera = true`.
     2. `ask_for_approval`: `etiqueta = "Ask for approval"`, `Preguntar`, `sandbox = "workspace-write"`, `aprobacion = "untrusted"`, `revisor = "user"`, `barrera = true`.
     3. `ask_on_request`: `etiqueta = "Ask on request"`, `AceptarEdiciones`, `sandbox = "workspace-write"`, `aprobacion = "on-request"`, `revisor = "user"`, `barrera = false` (conservando el aviso de Windows).
     4. `approve_for_me`: `etiqueta = "Approve for me"`, `Automatico`, `sandbox = "workspace-write"`, `aprobacion = "on-request"`, `revisor = "auto_review"`, `barrera = false` (con el mismo aviso honesto del sandbox en Windows).
     5. `full_access`: `etiqueta = "Full access"`, `AccesoTotal`, `sandbox = "danger-full-access"`, `aprobacion = "never"`, `barrera = false`.
   - **`opencode.toml` (`D4`):** `plan` (`etiqueta = "Plan"`, `SoloLectura`, `modo_sesion = "plan"`, permisos `ask`, `barrera = true`), `ask` (`etiqueta = "Ask"`, `Preguntar`, `modo_sesion = "build"`, permisos `ask`, `barrera = true`), `allow_edits` (`etiqueta = "Allow edits"`, `AceptarEdiciones`, `modo_sesion = "build"`, `edit = "allow"` y resto `ask`, `barrera = true`), `allow_all` (`etiqueta = "Allow all"`, `AccesoTotal`, `modo_sesion = "build"`, todo `allow`, `barrera = false`).
   - **`agy.toml` (`D3`, `Q11`):** deja únicamente dos entradas honestas, manteniendo `aviso`:
     - `plan`: `etiqueta = "Plan (solo por prompt)"`, `SoloLectura`, `barrera = false`, `--mode plan` + `prompt`.
     - `turbo`: `etiqueta = "Turbo (Bypass)"`, categoría **`Preguntar`**, `pide_confirmacion = false`, `barrera = false`, `--mode accept-edits`. Es el predeterminado de `agy`, como hoy, y la **única excepción** a la invariante 1 (ver `D3` en el README). Así `Manifest::parse` sigue encontrando su entrada `Preguntar` (`manifest.rs:285`) y las conversaciones nuevas de `agy` no abren un diálogo modal (Q4).
   - **`openference.toml`:** `solo_lectura` (`"Solo lectura"`), `preguntar` (`"Preguntar"`), `aceptar_ediciones` (`"Aceptar ediciones"`), `acceso_total` (`"Acceso total"`).
3. En `codex.rs` (`CodexTurn`) y `driver.rs`: pasa `approvals_reviewer` (`revisor`) y, cuando `colaboracion == Some("plan")`, `collaborationMode: { "mode": "plan", "settings": { ... } }` en `turn/start` (y `approvalsReviewer` en `thread/start` / `turn/start`).
4. En `acp.rs` y `driver.rs`: si la conversación trae `session_agent: Some(agent)` (p. ej. un agente personalizado en OpenCode) y `modo != SoloLectura`, usa ese `agent` como `modo_sesion` en `session/set_config_option` (`id: "mode"`), manteniendo intacto el objeto `permission` de `OPENCODE_CONFIG_CONTENT` según el preajuste elegido.
5. En `discover.rs`:
   - `Probe` gana `pub agentes_sesion: Option<Vec<AgenteSesionInfo>>` y `pub perfiles_permisos: Option<Vec<ModoInfo>>`.
   - En `probe_acp`, extrae las opciones de `configOptions` donde `id == "mode"` hacia `agentes_sesion` (y comprueba con un test sobre `fake-agent` que `OPENCODE_CONFIG_CONTENT` sigue enviando el bloque `permission` del preajuste).
   - En `probe_codex` (en carpeta `work` aislada, nunca `.codex/` del repositorio: `Q23`), añade `Rpc::call("permissionProfile/list", json!({}))`; cualquier perfil adicional distinto de `:read-only`, `:workspace` y `:danger-full-access` se convierte en un `ModoInfo` con `id = format!("profile:{id}")`, `modo = ModoPermisos::Preguntar` (*fail-closed* para tarjetas propias) y `pide_confirmacion = true`.

### 3. Resolución monótona y reglas en el motor (`crates/af-engine`)

1. Crea `crates/af-engine/src/preset_modes.rs` (reglas puras, sin `Actor` ni IO) con:
   - `resolve_preset(modes: &[ModoInfo], requested_cat: ModoPermisos, requested_id: Option<&str>, target_confirmed: bool) -> ModoInfo`:
     - Si `requested_id` existe en `modes`, comprueba si `entry.pide_confirmacion && !target_confirmed`; si no está confirmado, ignora ese `id` y rebaja `requested_cat` (de `AccesoTotal` a `AceptarEdiciones`).
     - Si no hay `id` válido, busca el primer `ModoInfo` con `modo == cat` descendiendo en el orden:
       - Desde `AccesoTotal` (sin confirmar) → `AceptarEdiciones` → `Preguntar` → `SoloLectura`.
       - Desde `Automatico` → `Automatico` → `AceptarEdiciones` → `Preguntar` → `SoloLectura`.
       - Desde cualquier otra → esa categoría → `Preguntar` → `SoloLectura` → `modes[0]`.
2. Conecta `resolve_preset` en:
   - `Actor::set_mode`: valida `pide_confirmacion` contra `confirmed`; guarda `conversacion.modo_permisos = chosen.modo`, `conversacion.preajuste_permisos = Some(chosen.id)` y `conversacion.agente_sesion`; nunca guarda como predeterminado un preajuste con `pide_confirmacion == true`.
   - `Actor::set_agent` (`lib.rs`) y `fallback.rs` (`try_fallback`): pasa `target_confirmed = false` al cambiar de CLI, actualiza `modo_permisos` y `preajuste_permisos`, limpia `agente_sesion` y añade `Parte::Notice` si hubo descenso.
   - `orchestration.rs` (creación de workers en Orquestar) y `anthill/mod.rs` (`anthill_create_worker`): resuelve el preajuste en la CLI del worker con `target_confirmed = (worker_cli == coordinator_cli && coordinator_confirmed)`, garantizando que un coordinador en `Automatico` (`Claude Auto` o `Codex Approve for me`) que delega en un worker de OpenCode u Openference desciende limpiamente a `AceptarEdiciones` y **nunca** pierde `acp_permissions` (`deny`, raíces, `no_subagents`).
   - Al preparar un turno (`begin_turn`): si `conversacion.preajuste_permisos` ya no existe en `modes` del proveedor, restablece el preajuste `Preguntar` y emite `Parte::Notice`.

### 4. `fake-agent` y ajustes mínimos de compilación en `ui/`

1. En `crates/fake-agent/src/codex.rs`: responde a `permissionProfile/list` con los tres perfiles base (y un cuarto perfil `"equipo-custom"` si existe la variable `AF_FAKE_CODEX_CUSTOM_PROFILE=1`), e incluye `approvalsReviewer` y `collaborationMode` en la salida cuando el prompt pida `args`.
2. En `crates/fake-agent/src/acp.rs`: incluye `id: "mode"` (`Build` y `Plan`, más `"revisor"` si `AF_FAKE_ACP_CUSTOM_AGENT=1`) en `configOptions` de `session/new`.
3. Regenera `ui/src/generated` con `cargo test -p af-core` y pasa `preset: null, session_agent: null` donde `ui/src` llame a `set_mode` para que TypeScript compile limpio (la interfaz nueva es `PP-02`).

## Tests

- Unitarios de tabla en `preset_modes.rs`:
  - `automatico_steps_down_to_accept_edits_on_provider_without_auto`
  - `unconfirmed_full_access_never_transfers_across_clis`
  - `unknown_dynamic_profile_requires_confirmation_but_evaluates_as_ask`
  - `removed_saved_preset_falls_back_to_ask`
- `af-providers`: todos los manifiestos parsean, tienen `id` y `etiqueta` únicos por proveedor, y `codex.rs` serializa `approvalsReviewer: "auto_review"` y `collaborationMode: "plan"`.
- `host.rs`:
  - `a_claude_auto_coordinator_delegating_to_opencode_keeps_denials_and_steps_down`
  - `a_custom_codex_profile_requires_confirmation_and_still_asks_on_bridge`
  - `opencode_probe_discovers_session_agents`

## Verificación

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
cargo fmt --all
cargo clippy -p af-core -p af-providers -p af-engine -p fake-agent -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-providers
cargo test -p af-engine
cargo test -p fake-agent
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test
```

## Hecho cuando

Todo compila y pasa en verde, `ui/src/generated` exporta `AgenteSesionInfo.ts` y los campos nuevos de `ModoInfo.ts` y `Conversacion.ts`, ningún worker entre CLIs distintas pierde sus reglas `deny` ni hereda `AccesoTotal` sin confirmación, y ningún modo en Windows miente sobre `barrera`.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Compatibilidad de manifiestos:** `id` y `etiqueta` de `ModoCli` llevan `#[serde(default)]` y `Manifest::parse` los rellena desde `modo` si llegan vacíos (apartado 2.3 de la guía). `crates/af-core-host/tests/manifiestos/agente-de-prueba.toml` y `MINIMAL` de `manifest.rs` siguen cargando sin tocarlos. Test: `a_manifest_without_preset_ids_still_loads`.
2. **El preajuste viaja hasta el driver:** `TurnSpec<'a>` (`driver.rs:100`) solo lleva `mode`. Añade `pub preset: Option<&'a str>` y `pub session_agent: Option<&'a str>`, rellénalos en `begin_turn` / `start_turn` (`af-engine/src/lib.rs`) desde la conversación y úsalos en `driver.rs` para elegir el `ModoCli` con `Manifest::preset`. Si `preset` empieza por `profile:` (perfil dinámico de Codex), no está en el manifiesto: el driver usa la entrada canónica de `Preguntar` para `sandbox` y `aprobacion` y pasa el perfil en el campo que acepte `codex app-server`.
3. **Campo exacto del perfil en Codex:** antes de escribir el paso 2.3 en `codex.rs`, saca sin tokens el esquema con `codex app-server generate-json-schema` (como en `PP-00`) y cita el campo de `ThreadStartParams` / `TurnStartParams` que activa un `permissionProfile`. Si no existe, los perfiles extra **no** se muestran en el selector: guárdalos en `Probe` y deja la nota en el tracker. No inventes el campo.
4. **Agentes de OpenCode sin sondeo:** declara en `opencode.toml` los agentes base `build` y `plan` como respaldo estático, para que el selector de dos secciones exista sin sondeo y con `AF_NO_DISCOVERY=1`. `openference.toml` no declara ninguno. Persiste `agentes_sesion` y los perfiles de Codex en `Known` (`providers.rs`) para que sobrevivan a un reinicio.
5. **Agentes personalizados de OpenCode:** todo agente distinto de `build` y `plan` se ofrece con `pide_confirmacion = true` (invariante 1), porque `.opencode/agents/*.md` puede traer permisos propios. Si mides sin tokens (`opencode debug config` con `OPENCODE_CONFIG_CONTENT` en una carpeta temporal) que la variable prevalece, déjalo escrito en `paridad-proveedores.md §3` con la versión medida; la confirmación se queda igual.
6. **Test de `agy`:** `agy_offers_only_plan_and_turbo_and_defaults_to_turbo_without_confirmation`, solo sobre el manifiesto. Nunca ejecutes `agy` (Q11). La `cobertura` de `turbo` sigue siendo exactamente `"No pregunta"`, que aserta `e2e/tests/proveedores.spec.js:155`.
7. **`proveedores.spec.js` cambia en esta fase, y solo en lo que deciden `D2` e invariante 2.** Añade `tests\proveedores.spec.js` a la verificación de `PP-01` (tras `powershell -File e2e\compilar.ps1`). Dos aserciones dejan de ser ciertas por decisiones aprobadas, y se sustituyen por otras igual de estrictas:
   - «solo se ofrecen los modos de la CLI» (`:132-145`) cambiaba de Claude en `automatico` a **Codex**, que ahora sí tiene `Automatico` (`Approve for me`, `D2`). Cambia a **OpenCode**, que no lo tiene, y aserta el descenso de la invariante 2: `data-value` pasa a `"aceptar_ediciones"` y el aviso nombra el modo de destino. Conserva la comprobación de que la opción desaparece y la del aviso `mode-warning`.
   - «la cobertura de Ajustes» (`:153`): `coverage-codex-automatico` deja de ser `"No aplica"` y pasa a la cobertura exacta de `approve_for_me` en `codex.toml`. Las otras cuatro celdas siguen con su texto exacto.
   Registra las dos transiciones en la nota del tracker con su motivo (`D2`, invariante 2). No toques ninguna otra línea de `proveedores.spec.js` ni de `permisos.spec.js`.
