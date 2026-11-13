# Fase 71. Recorrido de cambios: caché y vigencia

| | |
|---|---|
| Tarea del tracker | `OC-71` |
| Función | Fila 39 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-71-recorrido-cache` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-71` |
| Depende de | OC-70 (Recorrido de cambios: núcleo) |
| Toca | núcleo (Rust) |

## Objetivo

No pagar dos veces por el mismo recorrido y no enseñar uno viejo como si fuera nuevo: el recorrido se guarda con la huella del diff, el agente y el modelo; al pedirlo otra vez, si el diff no ha cambiado se devuelve el guardado y, si cambió, se devuelve marcado `desactualizado`. Como mucho se guardan 50.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-70` (Recorrido de cambios: núcleo, `docs/plan/openchamber/fase-70-recorrido-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-storage/src/lib.rs` | `MIGRATIONS` (se añade al final), `Storage::open`, un método con su `# Errors` y el módulo `tests` |
| `crates/af-engine/src/walkthrough.rs` | `fingerprint`, `parse_walkthrough`, `on_walkthrough_diff` y `AuxPurpose::Walkthrough` (fase OC-70) |
| `crates/af-engine/src/auxiliary.rs` | `self.auxiliary.modelo` |
| `crates/af-core/src/ipc.rs` | `Walkthrough { recorrido }` |
| `crates/af-core-host/tests/host.rs` | `repository`, `say("edit …")` y `wait_turn` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/web/server/lib/walkthrough/store.js` | El recorrido guardado con la huella del diff |
| `packages/web/server/lib/walkthrough/routes.js` | Devolver lo guardado y marcar lo viejo |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3 (solo tipos), R5, R7.

**`crates/af-storage/src/lib.rs`:** al final de `MIGRATIONS`, una migración nueva (no edites las anteriores):

```sql
CREATE TABLE recorridos (
    conversacion TEXT NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
    raiz TEXT NOT NULL,
    huella TEXT NOT NULL,
    longitud INTEGER NOT NULL,
    agente TEXT NOT NULL,
    modelo TEXT,
    recorrido TEXT NOT NULL,
    generado_ms INTEGER NOT NULL,
    PRIMARY KEY (conversacion, raiz)
) STRICT;
```

**Tipos y métodos nuevos en `af-storage`:**

```rust
/// Un recorrido guardado, tal cual se generó.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecorridoGuardado {
    /// La huella del diff con el que se generó.
    pub huella: String,
    /// Su longitud en caracteres.
    pub longitud: u32,
    /// La CLI auxiliar.
    pub agente: String,
    /// Su modelo, si lo tenía.
    pub modelo: Option<String>,
    /// El recorrido, en JSON.
    pub recorrido: String,
    /// Cuándo se generó.
    pub generado_ms: u64,
}

impl Storage {
    /// Guarda el recorrido de esa conversación y raíz, y borra los más viejos hasta dejar 50.
    pub fn save_walkthrough(&mut self, conversacion: &ConversacionId, raiz: &RaizId, guardado: &RecorridoGuardado) -> Result<()>;
    /// El recorrido guardado de esa conversación y raíz.
    pub fn walkthrough(&self, conversacion: &ConversacionId, raiz: &RaizId) -> Result<Option<RecorridoGuardado>>;
    /// Deja como mucho `keep` recorridos, los más recientes.
    pub fn prune_walkthroughs(&mut self, keep: usize) -> Result<usize>;
}
```

Reglas de la tabla: `save_walkthrough` es `INSERT … ON CONFLICT(conversacion, raiz) DO UPDATE SET` de las otras columnas. `prune_walkthroughs` usa `DELETE FROM recorridos WHERE rowid NOT IN (SELECT rowid FROM recorridos ORDER BY generado_ms DESC LIMIT ?1)` y devuelve cuántas borró. `walkthrough` devuelve `None` si no hay fila. Los tests: guardar, leer, reemplazar, que reabrir la base lo conserve, que borrar la conversación borre su recorrido (por la clave foránea), y que con 55 guardados queden 50 y los 5 más viejos se hayan ido.

**`crates/af-engine/src/walkthrough.rs`:**

1. `on_walkthrough_diff` con `generate == false`: pide el diff igual que para generar (ya lo tiene). Si el diff está vacío → `Walkthrough { recorrido: None }`. Si no, `self.storage.walkthrough(id, root)`:
   - `None` → `Walkthrough { recorrido: None }`.
   - `Some(guardado)` → deserializa `guardado.recorrido` a `Recorrido` (si falla, se trata como si no hubiera: `None` y se borra la fila con `save`… no: simplemente `None`).
   - `desactualizado = guardado.huella != fingerprint(&texto) || guardado.longitud != texto.chars().count() as u32 || Some(guardado.agente.clone()) != self.auxiliary.modelo.as_ref().map(|m| m.agente.clone()) || guardado.modelo != self.auxiliary.modelo.as_ref().and_then(|m| m.modelo.clone())`. Escribe la comparación de forma que `None` de modelo coincida con `None`.
2. `on_aux_done` con `AuxPurpose::Walkthrough { … }`: tras `parse_walkthrough` correcto, `self.storage.save_walkthrough(...)` con `RecorridoGuardado { huella, longitud, agente, modelo, recorrido: serde_json::to_string(&recorrido), generado_ms: now_ms() }`; después `prune_walkthroughs(50)`; y responde `Walkthrough { recorrido: Some(recorrido) }`. Si guardar falla, el recorrido se devuelve igual y el error se registra con `tracing::error!` (el usuario no pierde su recorrido por un fallo de disco).
3. La conversación borrada se lleva sus recorridos por la clave foránea; no hay que limpiar a mano.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-71 -b task/OC-71-recorrido-cache main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-71
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-71` en `en_curso`, con `"rama": "task/OC-71-recorrido-cache"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-71: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. La tabla y sus métodos

- **Archivos:** `crates/af-storage/src/lib.rs`.
- **Pasos:** la migración al final, `RecorridoGuardado` y los tres métodos con sus `# Errors`, y los tests del módulo.
- **Aceptación:** `cargo test -p af-storage` en verde, incluido reabrir la base.
- **Verificación:** `cargo test -p af-storage` y `cargo clippy -p af-storage --all-targets -- -D warnings`

### Tarea 2. Guardar, leer y marcar viejo

- **Archivos:** `crates/af-engine/src/walkthrough.rs`.
- **Pasos:** los dos puntos de «Diseño» y los tests unitarios de la comparación: misma huella y mismo modelo → no viejo; otra huella → viejo; otro modelo → viejo; sin guardado → `None`.
- **Aceptación:** compila sin avisos; los tests pasan.
- **Verificación:** `cargo test -p af-engine walkthrough`

### Tarea 3. Los tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `a_saved_walkthrough_is_returned_without_asking_again`: genera; `GetWalkthrough` devuelve el mismo `titulo` con `desactualizado: false`; el modelo auxiliar sigue configurado.
  2. `a_changed_diff_marks_the_saved_walkthrough_as_stale`: genera; `say("edit b.txt")`; `GetWalkthrough` devuelve el guardado con `desactualizado: true`.
  3. `changing_the_auxiliary_model_marks_it_stale`: genera con `claude`; cambia el auxiliar a `codex`; `GetWalkthrough` lo marca viejo.
  4. `without_a_saved_walkthrough_the_get_is_empty`: `GetWalkthrough` en una conversación con cambios y sin generar devuelve `recorrido: null`.
- **Aceptación:** los cuatro pasan.
- **Verificación:** `cargo test -p af-core-host --test host walkthrough`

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
  3. En `docs/tracker.html`, pon `OC-71` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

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
  3. En `docs/tracker.html`, pon `OC-71` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- El panel (OC-72).
- Invalidar el recorrido al cambiar un archivo: se compara la huella al pedirlo, no se vigila el disco.
- Guardar el diff junto al recorrido.
- Un historial de recorridos: solo hay uno por conversación y raíz.
- Regenerar solo: siempre lo pide el usuario.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `GetWalkthrough` dice viejo nada más generar | La huella se calculó sobre el prompt o sobre el diff recortado. Usa el mismo `texto` en generar y en comparar |
| La clave foránea no borra | Falta `PRAGMA foreign_keys = ON` (ya está en `Storage::open`) o la tabla se creó sin `REFERENCES` |
| `ON CONFLICT` falla | La clave primaria es compuesta; el conflicto se declara `(conversacion, raiz)` |
| Quedan más de 50 | `prune` se llama antes del `INSERT`, o el `LIMIT` va en el sitio equivocado |
| Cambiar de modelo no marca viejo | Se comparó `agente` pero no `modelo`; los dos forman parte de la clave |

## Definición de hecho

- Cada recorrido se guarda con la huella del diff, su longitud, el agente y el modelo.
- `GetWalkthrough` devuelve el guardado si nada cambió y lo marca `desactualizado` si cambió el diff, el agente o el modelo.
- Nunca hay más de 50 recorridos guardados.
- Borrar una conversación borra sus recorridos.
- Los tests de `af-storage`, los de `af-engine` y los cuatro de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-71` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-71: cada recorrido se guarda con la huella del diff y se marca desactualizado cuando los cambios ya no son los mismos`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-71` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-71: cada recorrido se guarda con la huella del diff y se marca desactualizado cuando los cambios ya no son los mismos`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-71 de AgentForge V2: «Recorrido de cambios: caché y vigencia».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-71-recorrido-cache.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-70. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-71-recorrido-cache.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-71: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-71 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
