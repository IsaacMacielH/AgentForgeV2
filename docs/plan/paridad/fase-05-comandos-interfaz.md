# Fase 5. Catálogo dinámico en «/» y aviso en Codex: interfaz

**Tarea:** `PP-05` · **Rama:** `task/PP-05-comandos-interfaz` · **Depende de:** `PP-04` · **Toca:** `ui/src`, `e2e`

## Objetivo

Mostrar en el selector «/» del compositor el catálogo descubierto del proveedor activo (`comandos` globales más `comandos_proyecto`) agrupado junto con `/anthill` y los comandos guardados en AgentForge (`D1`), enviar `command_source` por IPC al elegir una fila, y avisar sin bloquear cuando se teclea un `/desconocido` en Codex (`codex-app-server`) para no gastar tokens por errata.

## Antes de empezar

Lee `docs/design-system.md` (R10): componentes y tokens existentes, cero hexadecimales y lógica pura en `ui/src/providerCommands.ts` con tests en Vitest.

## Tareas

### 1. Lógica pura del selector «/» (`ui/src/providerCommands.ts` y `ui/src/providerCommands.test.ts`)

1. Escribe `mergeProviderCommands(global: readonly ComandoProveedor[], project: readonly ComandoProveedor[]): ComandoProveedor[]`:
   - Los de `project` sustituyen por `nombre` a los de `global` (una skill de proyecto con el mismo nombre gana a la global), **salvo si la entrada global tiene `integrado === true`**: un comando de repositorio nunca tapa un integrado de la CLI. Excluye cualquier entrada llamada `"anthill"` (reservado por `D1`), ordenados alfabéticamente.
2. Escribe `buildSlashPickerItems(params: { providerName: string; providerCommands: readonly ComandoProveedor[]; savedCommands: readonly TextoGuardado[]; query: string }): SlashPickerRow[]`:
   - Fila 0 fija (si `"anthill".includes(needle)`, como hoy en `Composer.tsx:910`): `/anthill` (`origin: "builtin"`).
   - Grupo 1 (`group: providerName`): comandos filtrados de `providerCommands` (`startsWith` antes que `includes` en `nombre` o `descripcion`), con `id: "prov:" + cmd.nombre`, `name: cmd.nombre`, `label: "/" + cmd.nombre`, `hint: cmd.pista_argumentos`, `detail: cmd.descripcion`, `badge: cmd.accion === "abrir_tui" ? "Terminal" : undefined`, `origin: "proveedor"`, `accion: cmd.accion`.
   - Grupo 2 (`group: "AgentForge"`): comandos guardados filtrados de `savedCommands`, con `id: "af:" + cmd.id`, `label: "/" + cmd.nombre`, `detail: cmd.descripcion`, `origin: "agent_forge"`.
3. Escribe `unknownCodexSlash(params: { providerId: string; text: string; providerCommands: readonly ComandoProveedor[]; savedCommands: readonly TextoGuardado[] }): string | null`:
   - Devuelve el token `/nombre` **solo si** `providerId === "codex"`, `text.trimStart()` empieza por `/nombre` (`nombre` de `a-z`, `0-9`, `-`, `_`), no es `"anthill"` y no coincide con ningún comando de `providerCommands` ni de `savedCommands`. En los demás proveedores devuelve `null` (pasan tal cual sin aviso modal, `Q27`).

### 2. `InlinePicker.tsx` y `Composer.tsx`

1. En `ui/src/InlinePicker.tsx`:
   - Añade soporte opcional en `PickerItem` para `group?: string`, `hint?: string` (en `text-muted-foreground` mono junto a `label`) y `badge?: string` (píldora neutra discreta, p. ej. `Terminal`). Cuando cambia `item.group` respecto al ítem anterior, pinta una cabecera de sección no seleccionable (`role="presentation"`, versalitas `text-xs text-muted-foreground`).
2. En `ui/src/Composer.tsx`:
   - Al abrir «/» al inicio del mensaje, alimenta `InlinePicker` con `buildSlashPickerItems`.
   - Guarda en estado local `pickedCommand: { name: string; source: OrigenComando; accion: AccionComando } | null` al elegir una fila del selector (si el usuario borra o cambia el `/nombre` inicial, se limpia `pickedCommand`).
   - Al enviar (`send_message` o `queue_message`), pasa `command_source: pickedCommand?.source ?? null`.
   - Si el comando elegido tiene `accion === "abrir_tui"`, en esta fase (`PP-05`) muestra una franja o acción rápida *«`/{nombre}` solo funciona en la terminal interactiva — Abrir terminal»* que invoca `open_tui` (`PP-08` le añadirá la orden prepreparada).
   - **Aviso no bloqueante en Codex (`data-testid="codex-unknown-slash"`):** cuando `unknownCodexSlash` devuelve `token` y el usuario pulsa Enviar, en lugar de lanzar el turno a ciegas muestra una barra compacta sobre el compositor: *«Codex no tiene la orden `{token}`.»* con dos botones: **Enviar como texto** (confirma el envío tal cual) y **Abrir terminal** (`open_tui`).

### 3. Pruebas

- `ui/src/providerCommands.test.ts`: orden `/anthill` → proveedor → AgentForge; colisión `/review` en proveedor y en AgentForge muestra **las dos filas** cada una bajo su grupo (`D1`); `unknownCodexSlash` detecta `/compcat` en Codex y devuelve `null` en Claude/OpenCode.
- `e2e/tests/comandos-proveedor.spec.js`:
  1. Con Claude (`fake-agent`), escribir `/` muestra `/anthill`, la sección `Claude` con `/compact` (y su pista de argumentos) y `/config` con insignia `Terminal`, y debajo `AgentForge` si hay un comando guardado `/compact`.
  2. Elegir `/compact` de `AgentForge` envía `command_source: "agent_forge"` y expande el texto guardado; elegir `/compact` de `Claude` envía `/compact` sin expandir el guardado (`D1`).
  3. Con Codex, enviar `/errata` muestra `codex-unknown-slash` y pulsar **Enviar como texto** completa el turno.

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e
npx --no-install playwright test tests\comandos-proveedor.spec.js tests\comandos.spec.js
```

## Hecho cuando

`typecheck`, Vitest y `comandos-proveedor.spec.js` pasan en verde, las colisiones en «/» muestran ambos orígenes en el orden de `D1` y una errata con `/` en Codex nunca gasta un turno sin que el usuario elija enviarla como texto.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Sin doble barra:** cada fila guarda `name` (sin barra) aparte de `label` (con barra). Al elegirla, `applyTrigger` recibe `row.name`, porque ya conserva la `/` inicial del texto (`triggers.ts`). Test de Vitest: elegir `/compact` deja `"/compact "` y no `"//compact "`.
2. **Cabeceras de grupo fuera de los índices:** las cabeceras se pintan como elementos hermanos antes de la primera `option` de cada grupo y **no** entran en `items[]`. `active`, `ArrowUp`/`ArrowDown` y `scrollIntoView` siguen indexando solo opciones. La altura máxima del `ScrollArea` cuenta las cabeceras.
3. **Sin comandos, la barra es texto:** si no hay ninguna fila (ni `/anthill`, ni proveedor, ni AgentForge), el selector no se monta y el campo no lleva `aria-expanded`, como asertan `e2e/tests/comandos.spec.js:64-75`. Ese spec corre sin cambios.
4. **Skills de Codex elegidas en «/»:** la fila guarda `ruta_skill`. `PP-06` la envía como `UserInput::Skill`; en esta fase basta con que `command_source` sea `proveedor`.
