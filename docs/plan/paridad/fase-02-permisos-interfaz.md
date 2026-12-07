# Fase 2. Preajustes nativos de permisos: interfaz, atajos y aviso `Plan`

**Tarea:** `PP-02` · **Rama:** `task/PP-02-permisos-interfaz` · **Depende de:** `PP-01` · **Toca:** `ui/src`, `e2e`

## Objetivo

Mostrar en el compositor los preajustes y nombres nativos de la app de escritorio de cada proveedor (`Q7`, `Q16`, `D2`, `D3`), el selector de dos secciones (`Agente` + `Permisos`) para OpenCode (`D4`), los atajos `Shift+Tab` (Claude) y `Tab` (OpenCode), y el aviso con cambio en un clic cuando el coordinador está en `Plan` durante Orquestar o Anthill (`D5`).

## Antes de empezar

Lee `docs/design-system.md` (receta R10): cero colores literales, componentes de `ui/src/ui/` y toda la lógica pura en `.ts` aparte con sus tests en Vitest.

## Tareas

### 1. Lógica pura de modos y atajos (`ui/src/permissions.ts` y `ui/src/permissions.test.ts`)

1. Añade funciones puras sobre `ProviderInfo` y `Conversacion`:
   - `activePreset(provider: ProviderInfo | undefined, conv: Conversacion): ModoInfo | undefined`: busca `conv.preajuste_permisos` en `provider.modos` y, si no está, el primero con `m.modo === conv.modo_permisos`.
   - `composerModeButtonLabel(provider: ProviderInfo | undefined, conv: Conversacion): string`:
     - Si `provider` tiene `agentes_sesion.length > 0` (OpenCode): si el agente activo es `"plan"` o el preajuste es `solo_lectura`, devuelve `"Plan"`; en otro caso devuelve `"${nombreAgente} · ${etiquetaPreajuste}"` (p. ej. `"Build · Ask"` o `"Revisor · Allow edits"`).
     - En los demás proveedores, devuelve `preset.etiqueta || modeLabel(conv.modo_permisos)`.
   - `nextClaudeShiftTabPreset(modos: readonly ModoInfo[], currentId: string): ModoInfo | undefined`: rota en el orden de Claude Desktop (`manual → accept_edits → plan → auto`), **saltando siempre** cualquier entrada con `pide_confirmacion === true` o `modo === "acceso_total"`.
   - `nextOpenCodeTabAgent(agentes: readonly AgenteSesionInfo[], currentAgent: string | null): AgenteSesionInfo | undefined`: rota entre los agentes primarios (`build ↔ plan`, y personalizados si existen).
   - `planCoordinationWarning(conv: Conversacion, provider: ProviderInfo | undefined): { message: string; targetPreset: ModoInfo; targetAgent: string | null } | null`: devuelve aviso (`D5`) cuando `(conv.forma_trabajo === "orquestar" || conv.forma_trabajo === "anthill") && conv.modo_permisos === "solo_lectura"`, apuntando al preajuste canónico `preguntar` del proveedor (y `targetAgent = "build"` en OpenCode).

### 2. Selector en el compositor y franja `D5` (`ui/src/Composer.tsx`)

1. Sustituye la lista fija `MODES` del selector de permisos del compositor por `provider.modos` (usando `MODES` solo como respaldo si `provider` aún no cargó):
   - Cada opción muestra `etiqueta`, `descripcion`, y una etiqueta discreta `Sin barrera` (`text-muted-foreground`) cuando `!modo.barrera`.
   - Si `modo.pide_confirmacion` es `true`, reutiliza el diálogo de confirmación por conversación que hoy se abre para `acceso_total`, mostrando el nombre nativo del preajuste (`Bypass permissions`, `Full access`, `Allow all` o el perfil personalizado).
2. **Selector de dos secciones para OpenCode (`provider.agentes_sesion.length > 0`):**
   - Dentro del mismo `Menu` del botón de modo (`data-testid="mode-select"`, `label="Modo de permisos"`, `Composer.tsx:517-543`), pinta dos grupos con las filas `heading` y `separator` que ya admite `ui/src/ui/Menu.tsx`:
     - **Agente:** filas de `provider.agentes_sesion` (`Plan`, `Build`, personalizados). Elegir `Plan` envía `set_mode` con el preajuste `plan` y `session_agent: "plan"`.
     - **Permisos:** filas de `provider.modos` con `modo !== "solo_lectura"` (`Ask`, `Allow edits`, `Allow all`). Cuando el agente seleccionado es `Plan`, estas filas aparecen en estado `disabled` neutro (sin fondo de acento saturado, contraste ≥ 3:1) indicando que `Plan` es de solo lectura.
3. **Atajos en el campo de texto del compositor:**
   - `Shift+Tab` cuando `conv.agente === "claude"` y no hay diálogo abierto: `preventDefault()` y cambia al siguiente preajuste de `nextClaudeShiftTabPreset`.
   - `Tab` cuando `conv.agente === "opencode"`, el selector en línea (`InlinePicker` de `@`, `/`, `#`, `$`) está **cerrado** y el cursor no está indentando una selección multilínea: `preventDefault()` y alterna de agente con `nextOpenCodeTabAgent` (si pasa a `plan`, usa preajuste `plan`; si sale de `plan` a `build` u otro agente, pasa al preajuste `ask` salvo que ya tuviera uno de escritura).
4. **Franja `D5` sobre el compositor (`data-testid="plan-coordination-warning"`):**
   - Si `planCoordinationWarning` devuelve valor, muestra una fila compacta encima del marco del compositor: *«En modo {etiqueta}, el coordinador no puede delegar tareas.»* y un `Button` secundario *«Cambiar a {targetPreset.etiqueta}»* que invoca `set_mode` al pulsarlo.
5. En `Ajustes → Permisos` (`Settings.tsx`), si muestra la tabla de modos por proveedor, usa `etiqueta` junto a la categoría común entre paréntesis para que el usuario entienda la equivalencia transversal.

### 3. Pruebas

- `ui/src/permissions.test.ts`: rotación `Shift+Tab` en Claude nunca entra en `Bypass permissions`; rotación `Tab` en OpenCode entre `Build`, `Plan` y agente personalizado; etiqueta compuesta `"Build · Ask"`; `planCoordinationWarning` activo en Orquestar/Anthill con `solo_lectura` y nulo en Directo o en `Manual`.
- `e2e/tests/permisos-nativos.spec.js`:
  1. Con Claude (`fake-agent`), el botón muestra `Manual`, el desplegable lista `Plan`, `Manual`, `Accept edits`, `Auto`, `Bypass permissions`, y `Shift+Tab` en el campo rota `Manual → Accept edits → Plan → Auto → Manual` sin abrir ni activar `Bypass permissions`.
  2. Con OpenCode, el desplegable muestra las secciones `Agente` y `Permisos`, con `Permisos` deshabilitado al elegir `Plan`, y `Tab` en el campo vacío alterna `Build · Ask ↔ Plan`.
  3. Con Antigravity (`agy`), solo aparecen `Plan (solo por prompt)` y `Turbo (Bypass)` (`D3`).
  4. Al activar `Orquestar` estando en `Plan`, aparece `plan-coordination-warning` y pulsar su botón cambia a `Manual` y oculta el aviso (`D5`).
- Comprueba que los tests existentes de permisos en `e2e/` siguen pasando (si alguno buscaba el texto antiguo `"Preguntar"` en el botón de Claude, actualízalo solo si verifica la etiqueta visible documentándolo en la nota, o mejor comprueba primero qué aserta exactamente `permisos.spec.js` — **recuerda: prohibido debilitar aserciones**; si un test existente aserta el contrato antiguo `"Preguntar"` sustituido por `Q7`/`Q16` aprobados por el dueño, pide o registra la transición exacta sin relajar ninguna comprobación de seguridad).

## Verificación

```powershell
npm --prefix ui run typecheck
npm --prefix ui run test
powershell -File e2e\compilar.ps1
cd e2e
npx --no-install playwright test tests\permisos-nativos.spec.js tests\permisos.spec.js tests\proveedores.spec.js
```

## Hecho cuando

`typecheck`, Vitest y los specs de Playwright pasan en verde, cero colores literales añadidos, los controles deshabilitados usan superficie neutra y los cinco proveedores muestran exactamente su vocabulario acordado.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Costuras de test que no cambian:** el botón sigue siendo `data-testid="mode-select"` con `data-value={conv.modo_permisos}` (la categoría) y gana `data-preset={preajuste.id}`. El selector sigue siendo el `Menu` con nombre «Modo de permisos» y filas `menuitemradio`. El preajuste canónico de cada categoría conserva `data-testid="mode-select-<categoría>"`; los demás preajustes de la misma categoría usan `mode-select-<categoría>-<id>`. Nada de `permission-mode-button`, `Popover` ni `radiogroup`. Con esto `e2e/tests/permisos.spec.js` y `chooseMode` / `modeOptions` de `e2e/harness.js` pasan **sin tocar una línea**. Los textos del núcleo que nombran la categoría (`approval-reason` «modo Preguntar», `permisos.spec.js:68`) no cambian en esta fase.
2. **Etiquetas nativas en `proveedores.spec.js`:** `modeOptions` devuelve las etiquetas visibles, y desde esta fase Claude dice `Auto` en vez de `Automático` (`Q16`). Las aserciones `toContain("Automático")` / `not.toContain("Automático")` de `proveedores.spec.js:125,136,141` pasan a comprobar la presencia o ausencia de la fila `mode-select-automatico`, que es la misma comprobación sobre la categoría. Registra la transición en la nota del tracker.
3. **Ajustes → Permisos:** la celda `coverage-<id>-<modo>` conserva el texto exacto de `cobertura`, que asertan `proveedores.spec.js:151-155`. La `etiqueta` nativa va en un elemento hermano con su propio `data-testid` (`coverage-label-<id>-<modo>`), nunca dentro de la celda.
4. **OpenCode sin sondeo:** los agentes base `build` y `plan` vienen de `opencode.toml` (`PP-01`), así que el selector de dos secciones existe también con `AF_NO_DISCOVERY=1`. Elegir un agente personalizado pide confirmación (`pide_confirmacion`, invariante 1).
5. **`Tab` en OpenCode nunca escala:** al salir de `Plan` con `Tab`, vuelve al preajuste anterior solo si no tenía `pide_confirmacion`; si lo tenía (`Allow all`), pasa a `Ask`. `Tab` nunca llama a `set_mode` con un preajuste que pida confirmación.
6. **`D5` en `agy`:** como `Turbo (Bypass)` es su entrada de `Preguntar`, el botón de la franja dice «Cambiar a Turbo (Bypass)» y la franja repite el aviso permanente de `agy.toml`. Test en `permisos-nativos.spec.js`.
