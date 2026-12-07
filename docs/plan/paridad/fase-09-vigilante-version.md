# Fase 9. Vigilante de cambios de versión por proveedor

**Tarea:** `PP-09` · **Rama:** `task/PP-09-vigilante-version` · **Depende de:** `PP-04` · **Toca:** `af-core`, `af-engine`, `af-core-host`, `ui/src`

## Objetivo

Detectar automáticamente cuando una actualización de una CLI instalada (Claude, Codex u OpenCode; **excluido `agy` por `Q11`**) trae comandos o modos nuevos respecto a la última versión sondeada, mostrar un aviso discreto para que ningún comando nuevo pase desapercibido y permitir descartarlo con un clic.

## Tareas

### 1. Contratos (`crates/af-core/src/ipc.rs`, receta R1)

1. Añade `NovedadProveedor`:
   ```rust
   /// Lo nuevo detectado al actualizarse la CLI de un proveedor (excluido `agy` por Q11).
   #[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
   #[ts(export)]
   pub struct NovedadProveedor {
       /// Versión anterior conocida (`"2.1.320"`).
       pub version_anterior: String,
       /// Versión nueva detectada (`"2.1.323"`).
       pub version_nueva: String,
       /// Nombres de comandos `/` integrados nuevos.
       pub comandos_nuevos: Vec<String>,
       /// Identificadores o etiquetas de modos/agentes nuevos.
       pub modos_nuevos: Vec<String>,
   }
   ```
2. Añade a `ProviderInfo`:
   - `#[serde(default)] pub novedad: Option<NovedadProveedor>`
3. Añade a `Command`:
   - `DismissProviderNews { provider: String }`
4. Sube `PROTOCOL_VERSION` en 1 y actualiza `every_command_round_trips` y `e2e/`.

### 2. Comparación pura y persistencia (`crates/af-engine/src/providers.rs`)

1. Escribe la función pura `diff_provider_catalog(provider_id: &str, old_version: Option<&str>, new_version: Option<&str>, old_commands: &[ComandoProveedor], new_commands: &[ComandoProveedor], old_modes: &[String], new_modes: &[String]) -> Option<NovedadProveedor>`:
   - Si `provider_id == "agy"`, devuelve **siempre `None`** (`Q11`).
   - Si `old_version` o `new_version` son `None`, o `old_version == new_version`, devuelve `None` (la primera vez que se sonda una CLI se guarda la línea base sin molestar con un aviso).
   - Calcula `comandos_nuevos` (solo comandos con `integrado == true` que no estaban en `old_commands`, para no disparar falsos avisos cuando el usuario crea una skill propia) y `modos_nuevos` (`agentes_sesion` o `perfiles_permisos` nuevos).
   - Si ambas listas están vacías, devuelve `None`; si hay al menos una novedad, devuelve `Some(NovedadProveedor { ... })` (recortando a `20` nombres por lista).
2. Persiste `novedad: Option<NovedadProveedor>` dentro de `Known` (`proveedores` en `settings` de SQLite) y límpialo al recibir `Command::DismissProviderNews { provider }`. Si ya había una novedad sin descartar, la nueva se **acumula** (precisión 1).

### 3. Interfaz discreta (`ui/src/Composer.tsx` y `ui/src/Settings.tsx`)

1. En `Composer.tsx`, si el proveedor activo tiene `provider.novedad`, muestra una píldora discreta junto al pie o cabecera del compositor (`data-testid="provider-whats-new"`): *«{provider.nombre} {version_nueva}: {N} novedades en /»* con `Popover` listando `comandos_nuevos` y `modos_nuevos` y un botón **Entendido** (`dismiss_provider_news`).
2. Muéstrala también en la tarjeta del proveedor dentro de `Ajustes → Proveedores`.

## Tests

- Unitarios en `providers.rs`:
  - `first_probe_sets_baseline_without_news`
  - `version_bump_reports_only_new_builtin_commands_and_modes`
  - `agy_never_produces_version_news_under_q11`
- `host.rs`: `updating_fake_cli_version_surfaces_and_dismisses_provider_news`
- Vitest: renderizado y resumen del conteo de novedades.

## Verificación

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
cargo fmt --all
cargo clippy -p af-core -p af-engine -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-engine
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test
```

## Hecho cuando

Un cambio de versión con comandos integrados o modos nuevos genera `NovedadProveedor` persistente, `DismissProviderNews` lo limpia, `agy` queda excluido por `Q11` y los tests de núcleo e interfaz pasan en verde.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Las novedades se acumulan hasta «Entendido»:** si la CLI se actualiza dos veces antes de que el usuario descarte el aviso, la novedad guardada conserva su `version_anterior`, toma la `version_nueva` más reciente y une `comandos_nuevos` y `modos_nuevos` sin repetir (con el mismo tope de `20`). Una segunda actualización sin cambios no borra el aviso pendiente. Test: `pending_news_survive_a_second_update_without_changes`.
2. **Nombre del comando:** `DismissProviderNews` (`dismiss_provider_news`), el mismo de `00-guia-comun.md`.
