# PP-01: preajustes nativos de permisos: núcleo y manifiestos

Objetivo: separar preajustes nativos y categorías internas, actualizar manifiestos/drivers y garantizar descensos monótonos entre proveedores y workers.
Rama: `task/PP-01-permisos-nucleo`. Estrategia de entrega: `ask-on-risk`. Runner: Cargo, Vitest/TypeScript y Playwright según la ficha.

## Specs

- S1. «En `ipc.rs`, añade `AgenteSesionInfo` y amplía `ModoInfo` y `ProviderInfo` tal como define el apartado 2.1 de `00-guia-comun.md` (`id`, `etiqueta`, `pide_confirmacion` en `ModoInfo`; `agentes_sesion` en `ProviderInfo`).»
- S2. «En `model.rs`, añade a `Conversacion` con `#[serde(default)]`: `pub preajuste_permisos: Option<String>` y `pub agente_sesion: Option<String>`.»
- S3. «En `ipc.rs`, amplía `Command::SetMode` con `#[serde(default)] preset: Option<String>` y `#[serde(default)] session_agent: Option<String>`. Actualiza `every_command_round_trips` y sube `PROTOCOL_VERSION` en 1 (actualiza las referencias en `e2e/`).»
- S4. «En `manifest.rs`, amplía `ModoCli` con: `pub id: String`, `pub etiqueta: String`, `#[serde(default)] pub revisor: Option<String>` y `#[serde(default)] pub colaboracion: Option<String>`. Añade `Manifest::preset(&self, id: &str) -> Option<&ModoCli>` y haz que `Manifest::mode(&self, categoria: ModoPermisos)` devuelva el **primer** `ModoCli` de esa categoría (el preajuste canónico).»
- S5. «Actualiza los cinco manifiestos en `crates/af-providers/manifests/`» con los preajustes, etiquetas, categorías, barreras y parámetros exactos de `fase-01-permisos-nucleo.md`, incluidas las decisiones D2 y D3.
- S6. «En `codex.rs` (`CodexTurn`) y `driver.rs`: pasa `approvals_reviewer` (`revisor`) y, cuando `colaboracion == Some("plan")`, `collaborationMode: { "mode": "plan", "settings": { ... } }` en `turn/start` (y `approvalsReviewer` en `thread/start` / `turn/start`).»
- S7. «En `acp.rs` y `driver.rs`: si la conversación trae `session_agent: Some(agent)` (p. ej. un agente personalizado en OpenCode) y `modo != SoloLectura`, usa ese `agent` como `modo_sesion` en `session/set_config_option` (`id: "mode"`), manteniendo intacto el objeto `permission` de `OPENCODE_CONFIG_CONTENT` según el preajuste elegido.»
- S8. «En `discover.rs`: `Probe` gana `pub agentes_sesion: Option<Vec<AgenteSesionInfo>>` y `pub perfiles_permisos: Option<Vec<ModoInfo>>`.» Extrae agentes ACP y perfiles Codex sin tokens; persiste ambos en `Known`.
- S9. «Crea `crates/af-engine/src/preset_modes.rs` (reglas puras, sin `Actor` ni IO)» con `resolve_preset(modes: &[ModoInfo], requested_cat: ModoPermisos, requested_id: Option<&str>, target_confirmed: bool) -> ModoInfo` y los descensos de la ficha.
- S10. «Conecta `resolve_preset` en: `Actor::set_mode`... `Actor::set_agent`... `fallback.rs`... `orchestration.rs`... `anthill/mod.rs`... Al preparar un turno (`begin_turn`)...» conservando `deny`, raíces y `no_subagents`, y emitiendo `Parte::Notice` cuando corresponda.
- S11. «En `crates/fake-agent/src/codex.rs`: responde a `permissionProfile/list` con los tres perfiles base (y un cuarto perfil `"equipo-custom"` si existe la variable `AF_FAKE_CODEX_CUSTOM_PROFILE=1`), e incluye `approvalsReviewer` y `collaborationMode` en la salida cuando el prompt pida `args`.»
- S12. «En `crates/fake-agent/src/acp.rs`: incluye `id: "mode"` (`Build` y `Plan`, más `"revisor"` si `AF_FAKE_ACP_CUSTOM_AGENT=1`) en `configOptions` de `session/new`.»
- S13. «Regenera `ui/src/generated` con `cargo test -p af-core` y pasa `preset: null, session_agent: null` donde `ui/src` llame a `set_mode` para que TypeScript compile limpio (la interfaz nueva es `PP-02`).»
- S14. Tests unitarios de tabla: `automatico_steps_down_to_accept_edits_on_provider_without_auto`, `unconfirmed_full_access_never_transfers_across_clis`, `unknown_dynamic_profile_requires_confirmation_but_evaluates_as_ask`, `removed_saved_preset_falls_back_to_ask`.
- S15. Tests de `af-providers`: todos los manifiestos parsean, tienen `id` y `etiqueta` únicos por proveedor, y `codex.rs` serializa `approvalsReviewer: "auto_review"` y `collaborationMode: "plan"`.
- S16. Tests de `host.rs`: `a_claude_auto_coordinator_delegating_to_opencode_keeps_denials_and_steps_down`, `a_custom_codex_profile_requires_confirmation_and_still_asks_on_bridge`, `opencode_probe_discovers_session_agents`.
- S17. «`proveedores.spec.js` cambia en esta fase, y solo en lo que deciden `D2` e invariante 2.» Cambia la prueba de modos a OpenCode y actualiza `coverage-codex-automatico`; no toques `permisos.spec.js`.
- S18. Verificación exacta de la ficha: `cargo fmt --all`, Clippy con `-D warnings`, tests de `af-core`, `af-providers`, `af-engine`, `fake-agent`, `af-core-host --test host`, typecheck y Vitest de UI; más `tests\proveedores.spec.js` tras compilar.

## Tasks

- T1 — Contratos IPC/modelo y protocolo 54 (S1-S3) — padre — hecho: RED/GREEN `af-core` 231/231; propagación compilada en engine/host/storage; `af-engine` 235/235.
- T2 — Manifiestos, IDs nativos y agentes estáticos (S4-S5) — padre — hecho: `af-providers` 128/128; `cargo check -p af-engine` limpio.
- T3 — Drivers Codex/ACP y transporte de preset/agente (S6-S7) — padre — hecho: `af-providers` 131/131; `af-engine` 235/235; checks limpios.
- T4 — Descubrimiento ACP/Codex y persistencia (S8) — padre — hecho: `af-providers` 133/133; `af-engine` 238/238; dos tests de host en verde.
- T5 — Resolver puro y transiciones de modo/fallback (S9-S10) — padre — hecho: resolver 5 tests; `af-engine` 243/243; dos tests de host actualizados en verde.
- T6 — Workers, turnos y reglas de seguridad (S10, S14, S16: delegación) — padre — hecho: `af-engine` 243/243; delegación y reparación de preset en host en verde.
- T7 — Fake-agent, perfiles/agentes de prueba y test de perfil custom (S11-S12, S16) — padre — hecho: `fake-agent` 36/36; `af-engine` 243/243; test de perfil custom en verde.
- T8 — Generados TypeScript y ajustes de compilación (S13) — padre — hecho: `af-core` 231/231; typecheck limpio; Vitest 804/804.
- T9 — Verificación completa, E2E afectado y cierre del tracker (S15-S18) — padre — hecho: suites completas verdes; revisión nativa aprobada; tracker cerrado.

## Log

- L1 (2026-12-07): «Implementa PP-01».
- L2 (2026-12-07): Worktree creado en `D:/Documentos/Proyectos/AgentForgeV2.worktrees/PP-01`; rama `task/PP-01-permisos-nucleo`.
- L3 (2026-12-07): Exploración delegada a `gentle-ai-explore`; entregó mapa con referencias y tres precisiones pendientes.
- L4 (2026-12-07): `codex app-server generate-json-schema --out <tmp>` sin tokens confirmó que `ThreadStartParams` y `TurnStartParams` no tienen campo `permissionProfile`; solo `approvalsReviewer`, `approvalPolicy`, `sandbox`/`sandboxPolicy`. Conforme a la precisión 3, los perfiles extra se guardarán en `Probe`/`Known` y no se mostrarán en el selector.
- L5 (2026-12-07): Decisión técnica: `Manifest` tendrá `agentes_sesion` estático (`id`, `nombre`, `descripcion`) para OpenCode; `AgenteSesionInfo` no gana `pide_confirmacion`, que se derivará por ID (`build`/`plan` no piden; el resto sí).
- L6 (2026-12-07): T1 RED observado: `cargo test -p af-core` falló con 11 errores de compilación por los campos/new type aún ausentes. Tras implementar contratos y protocolo 54, GREEN: `af-core` 231/231. Propagación mecánica delegada: `cargo check` de engine/host/storage y `af-engine` 235/235 en verde. `cargo check -p af-storage --tests` sigue fallando por un inicializador previo de `Hormiguero` sin `vista`, fuera de esta tarea. Commit T1: `e48bcff`.
- L7 (2026-12-07): T2 RED observado con 20 errores por campos ausentes. Implementación delegada completada: compatibilidad de manifiestos legacy, confirmación forzada para `AccesoTotal`, cinco catálogos nativos y agentes estáticos de OpenCode. GREEN: `af-providers` 128/128 y `cargo check -p af-engine`. Commit T2: `15566e7`.
- L8 (2026-12-07): Frontera de slice registrada tras `15566e7`: 420 líneas autoradas desde `main`. Estrategia `ask-on-risk`; la forma de entrega se decide solo al publicar.
- L9 (2026-12-07): T3 implementado con RED/GREEN: `TurnSpec` transporta preset/agente; Codex emite `approvalsReviewer` y `collaborationMode` con modelo obligatorio; ACP conserva `permission` y solo cambia el modo de sesión fuera de solo lectura. Los perfiles `profile:` usan `Preguntar` sin campo inventado. GREEN: `af-providers` 131/131, `af-engine` 235/235. Commit T3: `89893b8`.
- L10 (2026-12-07): T4 completado: `Probe` descubre agentes ACP y perfiles Codex; `Known` los persiste; los perfiles extra quedan fuera de `ProviderInfo.modos`. Un primer job se detuvo por invocación accidental del padre y se relanzó una vez. GREEN: `af-providers` 133/133, `af-engine` 238/238, `opencode_probe_discovers_session_agents` y test de estado/modelos/límites de host. Commit T4: `526599d`.
- L11 (2026-12-07): T5 implementado con RED/GREEN. Los tests de host reprodujeron que reutilizar el ID preset de la CLI anterior convertía el descenso `Automatico → AceptarEdiciones` en `Preguntar`; `set_agent` y `fallback` ahora resuelven por categoría al cambiar de CLI. Añadida y probada guarda monótona contra IDs válidos de categoría superior. GREEN: `af-engine` 243/243 y los dos tests de host de cambio/reserva. Commit T5: `0df8297`.
- L12 (2026-12-07): Ajuste de plan: el test `a_custom_codex_profile_requires_confirmation_and_still_asks_on_bridge` se mueve a T7 porque necesita `AF_FAKE_CODEX_CUSTOM_PROFILE`; T6 conserva workers, turnos y el test de delegación Claude Auto → OpenCode.
- L13 (2026-12-07): T6 completado: workers de Orquestar/Anthill y narradores resuelven preset por categoría; misma CLI reutiliza solo un preset válido, distinta CLI nunca hereda confirmación. `begin_turn` repara presets estáticos eliminados y conserva `profile:`. GREEN: `af-engine` 243/243, delegación Claude Auto → OpenCode con denegaciones, reparación tras reinicio y preservación same-CLI. Commit T6: `21ad949`.
- L14 (2026-12-07): T7 completado: fake Codex anuncia perfiles base/custom y ecoa reviewer/collaboration; fake ACP anuncia `revisor` condicional. `SetMode` acepta perfiles descubiertos solo con confirmación y el driver los evalúa como `Preguntar` sin campo `permissionProfile`. GREEN: `fake-agent` 36/36, `af-engine` 243/243 y test de host del perfil custom. Commit T7: `41462b1`.
- L15 (2026-12-07): T8 completado: tipos regenerados; llamadas UI de `set_mode` envían `preset/session_agent: null`; fixtures actualizados con defaults inertos. GREEN: `af-core` 231/231, typecheck y Vitest 804/804. Commit T8: `dc62f6a`.
- L16 (2026-12-07): Verificación completa GREEN: Clippy `-D warnings`; `af-core` 231/231; `af-providers` 133/133; `af-engine` 243/243; `fake-agent` 36/36; host 350/350; Vitest 804/804; Playwright `proveedores.spec.js` 14/14. Verificador independiente: PASS sin hallazgos bloqueantes; añadió la prueba durable `role_cap_wins_even_when_full_access_was_confirmed`, después 6/6 tests del resolver y Clippy del motor en verde. Commit de verificación: `c21017d`.
- L17 (2026-12-07): Revisión nativa iniciada con consentimiento del dueño y lineage `review-83a6bedb7704d526`, pero bloqueada por configuración: falta asignar modelo a `review-risk` en el routing global. El dueño eligió configurar el routing y retomar. T9 queda bloqueado hasta esa condición externa.
- L18 (2026-12-08): El dueño configuró las cuatro lentes con `opencode-go/deepseek-v4.1-flash` (`thinking: high`). Revisión nativa reanudada y cerrada aprobada; autoridad quemada, entrega sujeta a la política ordinaria del repositorio. T9 completado.
