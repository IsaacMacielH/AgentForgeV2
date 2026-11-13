# Fase 56. Avisos por tipo de evento

| | |
|---|---|
| Tarea del tracker | `OC-56` |
| Función | Fila 29 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-56-avisos-por-tipo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-56` |
| Depende de | Ninguna |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Hoy los avisos de escritorio son todo o nada. Esta fase deja elegir por tipo: cuando un turno termina, cuando falla y cuando hace falta un permiso.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/ipc.rs` | `struct Avisos` y su `Default` |
| `crates/af-engine/src/attention.rs` | `notify(id, kind, cuerpo)`, `note_turn_end` y `set_notices` |
| `crates/af-engine/src/lib.rs` | La llamada `self.notify(&id, "peticion", …)` en `ask_permission` |
| `ui/src/Settings.tsx` | La sección `avisos` |
| `crates/af-core-host/tests/host.rs` | Los tests de avisos: leen `avisos.log` (`AF_NOTIFY_LOG`) |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/notifications.mdx`, «Turn them on» | Elegir de qué se avisa: fin, error, pregunta, permiso |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3, R7, R10, R12.

**`crates/af-core/src/ipc.rs`**, `Avisos` gana tres campos:

```rust
/// Avisar cuando un turno termina bien.
#[serde(default = "si")]
pub al_terminar: bool,
/// Avisar cuando un turno falla.
#[serde(default = "si")]
pub al_fallar: bool,
/// Avisar cuando hace falta un permiso.
#[serde(default = "si")]
pub al_pedir_permiso: bool,
```

con `fn si() -> bool { true }` privada en el módulo, y los tres a `true` en `impl Default`. Así un ajuste guardado antes de esta fase sigue avisando de todo. `PROTOCOL_VERSION` sube en 1.

**`crates/af-engine/src/attention.rs`, `notify`:** después de comprobar `escritorio` y el foco, una función pura nueva decide:

```rust
/// Si ese tipo de aviso está encendido. Un tipo desconocido siempre avisa.
pub(crate) fn kind_enabled(avisos: &Avisos, kind: &str) -> bool;
// "terminado" → al_terminar; "fallo" → al_fallar; "peticion" → al_pedir_permiso; cualquier otro → true
```

Si devuelve `false`, `notify` no envía nada. **No cambia** qué se marca como «sin ver» ni el Inbox: solo el aviso de escritorio.

**`ui/src/Settings.tsx`**, sección `avisos`: bajo el interruptor de avisos de escritorio, tres `Row` con `Switch` (deshabilitados si el de escritorio está apagado): «Cuando un turno termina» (`notice-done`), «Cuando un turno falla» (`notice-failed`) y «Cuando hace falta tu permiso» (`notice-permission`). Cada cambio llama a `set_notices` con el objeto completo.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-56 -b task/OC-56-avisos-por-tipo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-56
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-56` en `en_curso`, con `"rama": "task/OC-56-avisos-por-tipo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-56: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato y filtro

- **Archivos:** `crates/af-core/src/ipc.rs`, `crates/af-engine/src/attention.rs`, y las construcciones de `Avisos` que señale el compilador.
- **Pasos:** los campos, `kind_enabled` con tests unitarios (cada tipo encendido y apagado; uno desconocido) y su uso en `notify`. Un test en `af-core`: un JSON antiguo `{"escritorio":true,"sonido":false}` se lee con los tres campos a `true`.
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-core` y `cargo test -p af-engine attention`

### Tarea 2. Test de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:** test `only_the_chosen_kinds_notify`, con la misma técnica que los tests de avisos que ya hay: con `al_terminar: false`, un turno que termina bien no deja línea en `avisos.log`; con `al_fallar: true`, un turno `crash` sí la deja.
- **Aceptación:** pasa, y los tests de avisos que ya existían también.
- **Verificación:** `cargo test -p af-core-host --test host notif only_the_chosen`

### Tarea 3. Ajustes y prueba de la ventana

- **Archivos:** `ui/src/Settings.tsx`, `ui/src/store.ts` (el valor inicial de `avisos`), `e2e/tests/inbox.spec.js` (un test nuevo al final).
- **Pasos:** los tres interruptores, y el test «los avisos se eligen por tipo»: `openSettings(page, "avisos")`, apaga `notice-done`, cierra y vuelve a abrir Ajustes: sigue apagado y los otros dos encendidos.
- **Aceptación:** `typecheck`, Vitest y el test nuevo pasan; `inbox.spec.js` entero sigue pasando.
- **Verificación:** `npm --prefix ui run typecheck`, `npm --prefix ui run test`, `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\inbox.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-56` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Cambiar el texto de los avisos.
- Avisos por conversación o por proyecto.
- Sonidos distintos por tipo.
- Tocar el Inbox o los puntos de atención.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Tras actualizar, no llega ningún aviso | Los campos nuevos se leyeron como `false`: falta `#[serde(default = "si")]` |
| `Avisos` deja de ser `Copy` | Tres `bool` más no lo impiden; si falla, has añadido otro tipo |
| El aviso de un objetivo deja de llegar | Su tipo (`objetivo`) es desconocido para `kind_enabled`: debe devolver `true` |

## Definición de hecho

- Cada tipo de aviso se enciende y se apaga por separado, y se recuerda.
- Un ajuste antiguo sigue avisando de todo.
- Los tests de `af-core`, `af-engine`, `host.rs` e `inbox.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-56` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-56: se elige de qué avisa AgentForge: fin de turno, fallo o petición de permiso`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-56 de AgentForge V2: «Avisos por tipo de evento».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-56-avisos-por-tipo.md

Reglas:
- Sigue las tareas de fase-56-avisos-por-tipo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-56: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-56 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
