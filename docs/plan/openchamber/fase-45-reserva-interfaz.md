# Fase 45. Modelo de reserva: Ajustes

| | |
|---|---|
| Tarea del tracker | `OC-45` |
| Función | Fila 24 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-45-reserva-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-45` |
| Depende de | OC-44 (Modelo de reserva: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Elegir en Ajustes el modelo de reserva de OC-44 y dejar claro, en el selector de agente y modelo, cuál es.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-44` (Modelo de reserva: núcleo, `docs/plan/openchamber/fase-44-reserva-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Settings.tsx` | La sección `proveedores` |
| `ui/src/store.ts` | Un ajuste por instantánea y por evento |
| `ui/src/AgentPicker.tsx` | Cómo se pinta cada modelo en la lista y sus marcas (favorito) |
| `ui/src/generated/ModeloReserva.ts` | Lo que dejó OC-44 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/hooks/useLimitFailoverNotices.ts` | Se avisa cuando se ha cambiado de modelo |
| `packages/web/server/lib/limit-failover/DOCUMENTATION.md` | El ajuste «fallback model», apagado por defecto |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R2 (pasos 5 y 6), R10, R11, R12.

1. **`ui/src/store.ts`:** `fallback: ModeloReserva | null`, de `snapshot.reserva` y del evento `fallback_changed`.
2. **`ui/src/picker.ts`**, función nueva: `export function isFallback(reserva: ModeloReserva | null, agente: string, modelo: string | null): boolean` (misma CLI y mismo modelo; un modelo `null` en la reserva coincide con la entrada «predeterminado» de esa CLI).
3. **`ui/src/Settings.tsx`**, sección `proveedores`: un `Group` «Modelo de reserva» (`data-testid="fallback-model"`), después del de «Modelo auxiliar» si existe, o al principio:
   - Texto: «Si una CLI llega a su límite de uso a mitad de un turno, AgentForge lo repite una vez con este modelo. Al cambiar de CLI, la nueva recibe un resumen del historial, no la sesión entera. Sin elegir ninguno, el turno falla y te lo dice.»
   - `Select` «CLI» (`fallback-agent`): «Ninguno» y todos los proveedores.
   - `Select` «Modelo» (`fallback-model-select`): «El predeterminado de la CLI» y sus modelos. Deshabilitado con «Ninguno».
   - Cada cambio llama a `set_fallback_model`.
4. **`ui/src/AgentPicker.tsx`:** prop nueva `fallback: ModeloReserva | null`. La entrada de la lista que cumple `isFallback` lleva una etiqueta pequeña «Reserva» en `text-sm text-muted-foreground` (`data-testid="fallback-badge"`). Pásala desde `Composer` y `ConversationPane`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-45 -b task/OC-45-reserva-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-45
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-45` en `en_curso`, con `"rama": "task/OC-45-reserva-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-45: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Estado y lógica

- **Archivos:** `ui/src/store.ts`, `ui/src/store.test.ts`, `ui/src/picker.ts`, `ui/src/picker.test.ts`.
- **Pasos:** el estado y `isFallback`, con tests (sin reserva; misma CLI y modelo; misma CLI y otro modelo; reserva sin modelo frente al predeterminado).
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- picker store`

### Tarea 2. Ajustes y selector

- **Archivos:** `ui/src/Settings.tsx`, `ui/src/AgentPicker.tsx`, `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`, `ui/src/App.tsx`.
- **Pasos:** puntos 3 y 4.
- **Aceptación:** `typecheck` y Vitest pasan; `proveedores.spec.js` sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/reserva.spec.js`.
- **Pasos:**
  1. «la reserva se elige y se ve en el selector»: `openSettings(page, "proveedores")`, elige Codex en `fallback-agent`; al abrir el selector de agente en una conversación hay un `fallback-badge` junto a Codex.
  2. «un límite de uso pasa el turno a la reserva»: con Codex de reserva y la conversación en Claude, envía `usage-limit`; el transcript acaba mostrando el aviso «llegó a su límite de uso» y la píldora del selector dice Codex.
- **Aceptación:** las dos pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\reserva.spec.js tests\proveedores.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-45` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Un aviso de escritorio al cambiar de modelo.
- Volver al modelo anterior con un botón.
- Reserva por proyecto.
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| La etiqueta «Reserva» sale en todos los modelos de la CLI | `isFallback` compara también el modelo |
| El `Select` de modelo conserva el de la CLI anterior | Al cambiar de CLI, el modelo vuelve a `null` |
| La prueba 2 no ve Codex en la píldora | La conversación cambia por `conversation_changed`: espera con `expect(...).toContainText` |

## Definición de hecho

- Ajustes → Proveedores permite elegir y quitar el modelo de reserva.
- El selector de agente lo señala.
- `picker.test.ts` y `reserva.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-45` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-45: el modelo de reserva se elige en Ajustes y el selector de agente lo señala`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-45 de AgentForge V2: «Modelo de reserva: Ajustes».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-45-reserva-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-44. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-45-reserva-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-45: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-45 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
