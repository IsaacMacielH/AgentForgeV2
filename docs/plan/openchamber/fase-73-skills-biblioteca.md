# Fase 73. Skills: biblioteca

| | |
|---|---|
| Tarea del tracker | `OC-73` |
| Función | Fila 40 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-73-skills-biblioteca` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-73` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

La biblioteca de skills de AgentForge: carpetas con un `SKILL.md` que el usuario crea y edita desde la app, globales o de un proyecto. Esta fase es el dato y sus órdenes; el `$` del compositor es OC-74, Ajustes es OC-75 y el catálogo desde Git es OC-76. **No se escribe en las carpetas de skills de ninguna CLI:** cada una tiene su formato y este plan no los toca.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-engine/src/roles.rs` | Un ajuste y una entidad que ya viven fuera de SQLite, con sus órdenes y sus validaciones |
| `crates/af-engine/src/lib.rs` | `Actor`, `handle`, `state_dir_of`, `self.config.data_dir` y cómo se resuelve un espacio |
| `crates/af-storage/src/lib.rs` | `espacios()` y `espacio_for_folder` |
| `crates/af-core/src/model.rs` | `Espacio`, `EspacioId` y un tipo nuevo que viaja a la interfaz |
| `crates/af-core/src/ipc.rs` | R1: órdenes, resultados y `every_command_round_trips` |
| `D:\Documentos\Proyectos\AgentForge\docs\plan\14-skills-unificadas.md` | Lo que V1 dejó pensado (solo lectura) |
| `D:\Documentos\Proyectos\AgentForge\docs\adr\0018-marketplace-de-skills.md` | El catálogo y el aviso de confianza (solo lectura) |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/sections/skills/` | La biblioteca y su editor |
| `packages/web/server/lib/skills-catalog/` | Instalar desde un repositorio |
| `packages/ui/src/stores/useSkillsStore.ts` | Listar, guardar y borrar |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3 (solo tipos), R7.

**`crates/af-core/src/model.rs`:**

```rust
/// Dónde vive una skill.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum AmbitoSkill { Global, Proyecto }

/// Una skill instalada, sin su cuerpo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Skill {
    /// El nombre, que es también el de su carpeta.
    pub nombre: String,
    /// Una línea que dice para qué sirve.
    pub descripcion: String,
    /// Global o de un proyecto.
    pub ambito: AmbitoSkill,
}

/// Lo que se guarda al crear o editar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkillDraft {
    /// El nombre.
    pub nombre: String,
    /// La descripción.
    pub descripcion: String,
    /// Las instrucciones, tal cual.
    pub instrucciones: String,
    /// Dónde vive.
    pub ambito: AmbitoSkill,
}
```

**`crates/af-core/src/ipc.rs`**, cuatro órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Las skills visibles: las globales y, con un espacio, también las suyas.
ListSkills { espacio: Option<EspacioId> },
/// Las instrucciones de una skill.
ReadSkill { espacio: Option<EspacioId>, nombre: String, ambito: AmbitoSkill },
/// Crea o reemplaza una skill.
SaveSkill { espacio: Option<EspacioId>, skill: SkillDraft },
/// Borra una skill.
DeleteSkill { espacio: Option<EspacioId>, nombre: String, ambito: AmbitoSkill },
```

Respuestas nuevas: `CommandResult::Skills { skills: Vec<Skill> }` y `CommandResult::SkillText { texto: String }`. `SaveSkill` y `DeleteSkill` devuelven `Done`.

**Módulo nuevo `crates/af-engine/src/skills.rs`:**

```rust
const SKILL_FILE: &str = "SKILL.md";
const MAX_SKILL_CHARS: usize = 60_000;
const MAX_DESCRIPTION_CHARS: usize = 200;
const MAX_SKILLS: usize = 500;

/// 1 a 64 caracteres, solo `a-z`, `0-9` y `-`; no empieza ni acaba en `-` ni lleva `--`.
pub(crate) fn valid_skill_name(name: &str) -> bool;
/// Separa la cabecera del cuerpo. Devuelve `(descripción, instrucciones)` del texto de un SKILL.md.
pub(crate) fn parse_skill(text: &str) -> Result<(String, String), String>;
/// El SKILL.md completo, con su cabecera y su salto final.
pub(crate) fn render_skill(nombre: &str, descripcion: &str, instrucciones: &str) -> String;

impl Actor {
    /// `<datos>/skills` o `<proyecto>/.agentforge/skills`.
    pub(crate) fn skills_root(&self, espacio: Option<&EspacioId>, ambito: AmbitoSkill) -> Result<PathBuf, String>;
    pub(crate) fn list_skills(&self, espacio: Option<&EspacioId>) -> CommandResult;
    pub(crate) fn read_skill(&self, espacio: Option<&EspacioId>, nombre: &str, ambito: AmbitoSkill) -> CommandResult;
    pub(crate) fn save_skill(&mut self, espacio: Option<&EspacioId>, skill: SkillDraft) -> CommandResult;
    pub(crate) fn delete_skill(&mut self, espacio: Option<&EspacioId>, nombre: &str, ambito: AmbitoSkill) -> CommandResult;
}
```

**Formato exacto del `SKILL.md`:**

```text
---
name: revision
description: Revisa cambios con ojo crítico
---
Cuando revises un cambio:
1. Mira…
```

`render_skill` escribe las tres líneas de cabecera, el cuerpo recortado y un salto final. `parse_skill` exige que la primera línea sea `---`, busca la siguiente línea que sea exactamente `---`, lee `name:` y `description:` (sin distinguir mayúsculas; quita un par de comillas simples o dobles), y devuelve la descripción y el resto recortado. Si falta la cabecera, la descripción o el cuerpo, `Err` con un motivo corto.

**Reglas:**

1. Rutas: `Global` es `self.config.data_dir.join("skills").join(nombre).join(SKILL_FILE)`. `Proyecto` es la `carpeta_identidad` del espacio (si no tiene, `BadRequest` «Este proyecto no tiene carpeta.») más `.agentforge/skills/<nombre>/SKILL.md`.
2. `list_skills(Some(espacio))` devuelve las globales y las del proyecto, ordenadas por nombre y luego por ámbito (proyecto antes). `list_skills(None)` solo las globales. Se saltan las carpetas con nombre inválido, sin `SKILL.md`, con cabecera inválida o de más de `MAX_SKILL_CHARS`; como mucho `MAX_SKILLS`.
3. `read_skill` devuelve el cuerpo tal cual está guardado (sin la cabecera). Si no existe, `NotFound`.
4. `save_skill`: valida nombre, descripción (1 a 200 caracteres, en una línea: los saltos pasan a espacios) e instrucciones (1 a 60 000 caracteres). Crea la carpeta y escribe `SKILL.md` con `std::fs::write` a un `.tmp` en la misma carpeta y `std::fs::rename` encima (reemplaza en Windows). Devuelve `Done`.
5. `delete_skill`: borra el `SKILL.md` y después la carpeta con `remove_dir` (si tiene otros archivos, falla y se dice). Si no existía, `NotFound`.
6. Ninguna ruta sale de `skills_root`: los nombres se validan antes de unirlos y no se aceptan `..`, `/` ni `\`.
7. No se lee ni se escribe ninguna carpeta de `.claude`, `.codex`, `.opencode`, `.agy` ni similar.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-73 -b task/OC-73-skills-biblioteca main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-73
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-73` en `en_curso`, con `"rama": "task/OC-73-skills-biblioteca"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-73: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`.
- **Pasos:** los tres tipos, las cuatro órdenes con su ejemplo en `every_command_round_trips`, las dos respuestas y `PROTOCOL_VERSION` en 1 más.
- **Aceptación:** `cargo test -p af-core` pasa y genera `ui/src/generated/Skill.ts`, `SkillDraft.ts` y `AmbitoSkill.ts`.
- **Verificación:** `cargo test -p af-core`

### Tarea 2. La biblioteca

- **Archivos:** crea `crates/af-engine/src/skills.rs`; modifica `crates/af-engine/src/lib.rs`.
- **Pasos:** el módulo con `valid_skill_name`, `parse_skill`, `render_skill` y los cinco métodos; los brazos en `handle`.
- **Aceptación:** los tests unitarios cubren un nombre válido y los inválidos (`-a`, `a-`, `a--b`, `A`, `a/b`, 65 caracteres); `render_skill` seguido de `parse_skill` devuelve lo mismo; una cabecera sin descripción falla; una skill guardada se lista, se lee y se borra.
- **Verificación:** `cargo test -p af-engine skills` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Los tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `a_global_skill_is_saved_listed_read_and_deleted`: `SaveSkill` sin espacio; `ListSkills` sin espacio la trae; `ReadSkill` devuelve el cuerpo; `DeleteSkill` la quita y la lista queda vacía.
  2. `a_project_skill_lives_in_the_project_and_is_listed_with_the_globals`: crea una conversación; saca su `espacio` de la instantánea; guarda una global y una del proyecto; `ListSkills { espacio }` trae las dos, y el archivo está en `<proyecto>/.agentforge/skills/<nombre>/SKILL.md`; `ListSkills` sin espacio solo trae la global.
  3. `a_skill_with_a_bad_name_or_a_project_without_a_folder_is_refused`: `"../fuera"` da `BadRequest`; `Proyecto` sin espacio da `BadRequest`.
  4. `saving_the_same_skill_twice_keeps_one`: guarda, cambia las instrucciones, vuelve a guardar; `ListSkills` tiene una y `ReadSkill` devuelve las nuevas.
- **Aceptación:** los cuatro pasan.
- **Verificación:** `cargo test -p af-core-host --test host skill`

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
  3. En `docs/tracker.html`, pon `OC-73` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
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
  3. En `docs/tracker.html`, pon `OC-73` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- El `$` del compositor (OC-74).
- La pantalla de Ajustes (OC-75).
- El catálogo desde Git (OC-76).
- Escribir en las carpetas de skills de las CLIs, o leerlas.
- Ejecutar una skill: son texto que se adjunta al mensaje.
- Adjuntar archivos dentro de una skill: solo hay un `SKILL.md`.
- Renombrar una skill: se crea otra y se borra la vieja.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `rename` falla en Windows | El temporal y el destino tienen que estar en la misma carpeta y el destino no puede estar abierto. Cierra lo que lo lea antes |
| Una skill con acentos no se lista | El nombre no admite acentos a propósito: solo `a-z`, cifras y guiones. El título y la descripción sí los llevan |
| `list_skills` lee la carpeta de otra CLI | La raíz es `data_dir/skills` o `<proyecto>/.agentforge/skills`; no hay otra |
| El proyecto no se encuentra | El espacio tiene `carpeta_identidad: None` (una conversación abierta sin proyecto). Devuelve `BadRequest` con el motivo |
| `parse_skill` acepta una cabecera a medias | La línea de cierre debe ser exactamente `---`; no vale `--- ` con espacios |
| Dos skills con el mismo nombre chocan al listar | Es válido: una global y una del proyecto. La interfaz las distingue por `ambito`; el `$` prefiere la del proyecto |

## Definición de hecho

- Hay una biblioteca propia en `<datos>/skills` y otra por proyecto en `<proyecto>/.agentforge/skills`.
- Las cuatro órdenes listan, leen, guardan y borran, con nombres validados y sin salir de su raíz.
- El formato `SKILL.md` se escribe y se lee de ida y vuelta.
- No se toca ninguna carpeta de skills de las CLIs.
- Los tests de `af-engine` y los cuatro de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-73` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-73: el núcleo guarda una biblioteca propia de skills en SKILL.md, globales o de un proyecto, y las lista, lee, guarda y borra`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-73` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-73: el núcleo guarda una biblioteca propia de skills en SKILL.md, globales o de un proyecto, y las lista, lee, guarda y borra`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-73 de AgentForge V2: «Skills: biblioteca».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-73-skills-biblioteca.md

Reglas:
- Sigue las tareas de fase-73-skills-biblioteca.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-73: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-73 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
