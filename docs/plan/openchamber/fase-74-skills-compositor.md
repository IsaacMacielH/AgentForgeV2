# Fase 74. Skills: `$` en el compositor

| | |
|---|---|
| Tarea del tracker | `OC-74` |
| Función | Fila 40 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-74-skills-compositor` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-74` |
| Depende de | OC-04 (Selector en línea del compositor y menciones de archivos), OC-73 (Skills: biblioteca) |
| Toca | núcleo (Rust), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Que una skill se use escribiendo `$nombre`: el compositor la ofrece en el selector en línea y, al enviar, el núcleo añade sus instrucciones al prompt de ese turno. No cambia el mensaje que se ve en el transcript, no viaja como herramienta y funciona igual con Claude, Codex, OpenCode y Agy.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-04` (Selector en línea del compositor y menciones de archivos, `docs/plan/openchamber/fase-04-menciones.md`); `OC-73` (Skills: biblioteca, `docs/plan/openchamber/fase-73-skills-biblioteca.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | `TRIGGERS`, `findTrigger`, `InlinePicker`, `applyTrigger` y el estado del selector (fases OC-04, OC-06 y OC-07) |
| `ui/src/triggers.ts`, `ui/src/triggers.test.ts` | `TriggerChar`, `findTrigger` y `applyTrigger` |
| `crates/af-engine/src/skills.rs` | `Skill`, `skills_root` y las órdenes de OC-73 |
| `crates/af-engine/src/context.rs` | `prompt` y `sanitized`: dónde se compone el texto que recibe la CLI |
| `crates/af-engine/src/lib.rs` | `send_message` y `begin_turn` |
| `crates/fake-agent/src/claude.rs` | La palabra `eco` (OC-66): responde con el prompt entero |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/SkillAutocomplete.tsx` | El selector de skills con `$` |
| `packages/ui/src/stores/useSkillsStore.ts` | Qué skills se ofrecen |
| `packages/web/server/lib/skills-catalog/` | Cómo se adjunta una skill a la respuesta |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R2, R7, R10, R11, R12.

**Interfaz. `ui/src/Composer.tsx`:**

1. `TRIGGERS` pasa a `["@", "/", "#", "$"]` (cada fase anterior añadió el suyo; si la constante no existe con esos valores, añade solo `"$"` a los que haya).
2. Con un disparador `$`, el selector se rellena con `send({ type: "list_skills", espacio: conversation.conversacion.espacio })`. Cada `Skill` es un `PickerItem`: `id = nombre`, `label = nombre`, `detail = descripcion`, y `icon` = `IconSchool`. Los del proyecto van antes que los globales; si hay dos con el mismo nombre, se queda el del proyecto.
3. Elegir inserta solo el nombre con `applyTrigger(text, trigger, caret, nombre)`: el `$` ya está escrito. El texto queda `$nombre `.
4. El selector se cierra al enviar, al perder el disparador y al cambiar de conversación. No se cachea la lista: una skill nueva aparece en el siguiente `$`.

**Núcleo. `crates/af-engine/src/skills.rs`:**

```rust
const MAX_SKILLS_PER_MESSAGE: usize = 8;
const MAX_SKILLS_BLOCK_CHARS: usize = 60_000;

/// Los nombres que un texto menciona con `$`: `$` al principio o tras un espacio, y luego
/// `a-z`, cifras y guiones, hasta 64. En orden y sin repetir.
pub(crate) fn named_skills(text: &str) -> Vec<String>;

/// El bloque que se añade al prompt, o `None` si no hay nada que añadir.
pub(crate) fn skills_block(usadas: &[(Skill, String)]) -> Option<String>;
```

`skills_block` produce exactamente:

```text
<instrucciones-adjuntas>
## revision (skill del proyecto)
Cuando revises un cambio:
1. Mira…
</instrucciones-adjuntas>
Las instrucciones de arriba las ha adjuntado el usuario con $nombre. Son parte de su mensaje.
```

Con varias skills, cada una lleva su `## nombre (skill global)` o `(skill del proyecto)` y su cuerpo, separadas por una línea en blanco. Si el total pasa de `MAX_SKILLS_BLOCK_CHARS`, se van dejando fuera las últimas y al final se añade `Se omitieron estas skills por tamaño: …`. Si no queda ninguna, `None`.

**En `send_message`, antes de `begin_turn`:**

1. `named_skills(&text)`, como mucho `MAX_SKILLS_PER_MESSAGE`.
2. Para cada nombre, busca primero la del proyecto del espacio y después la global, leyendo su `SKILL.md`; las que no existan o no se puedan leer se saltan (el `$nombre` se queda en el texto visible y el agente lo ve).
3. Si hay alguna, `prompt = format!("{prompt}\n\n{}", bloque)` **después** de `context::prompt` y antes de planificar el turno. El mensaje guardado y el que se ve no cambian: solo el prompt que recibe la CLI.
4. El bloque va como texto del usuario, no como resultado de herramienta ni como instrucciones del sistema. No se añade a `claude.md`, ni al manifiesto de raíces, ni a las instrucciones de rol.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-74 -b task/OC-74-skills-compositor main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-74
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-74` en `en_curso`, con `"rama": "task/OC-74-skills-compositor"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-74: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. El disparador y el selector

- **Archivos:** `ui/src/Composer.tsx`, `ui/src/triggers.ts` (si hace falta), `ui/src/triggers.test.ts`, `ui/src/icons/index.tsx` (generado).
- **Pasos:** añade `$` a `TRIGGERS`, el caso del selector con `list_skills`, la elección con `IconSchool` y los tests de `findTrigger` con `$` (al principio, tras espacio, dentro de una palabra no cuenta, más de 64 caracteres no cuenta).
- **Aceptación:** `npm --prefix ui run test -- triggers` pasa; con una skill guardada, escribir `$` abre el selector y elegir deja `$nombre ` en el campo.
- **Verificación:** `npm --prefix ui run test -- triggers` y `npm --prefix ui run typecheck`

### Tarea 2. Adjuntar al prompt

- **Archivos:** `crates/af-engine/src/skills.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** `named_skills`, `skills_block` y su uso en `send_message`, con sus tests unitarios: `$a` al principio; `$a` tras espacio; `correo$` no; `$A` no; repetido una vez; ocho como mucho; una skill inexistente no añade bloque; el bloque exacto con una y con dos; el recorte por tamaño.
- **Aceptación:** compila sin avisos; los tests pasan; el texto visible no cambia.
- **Verificación:** `cargo test -p af-engine skills` y `cargo clippy -p af-engine --all-targets -- -D warnings`

### Tarea 3. Los tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`, `e2e/tests/skills.spec.js`.
- **Pasos:**
  1. Host: `a_named_skill_is_added_to_the_prompt_once`: guarda una skill global con «USA SOLO MAYÚSCULAS.»; `say("$revision eco")`; la respuesta contiene el bloque y las instrucciones; el mensaje guardado sigue siendo `$revision eco`. Con `$noexiste eco`, la respuesta no contiene `<instrucciones-adjuntas>`.
  2. Host: `a_project_skill_wins_over_the_global_one`: guarda las dos con el mismo nombre y distinto cuerpo; `$revision eco` trae el del proyecto.
  3. Ventana: escribe un `SKILL.md` en `<datos>/skills/revision/SKILL.md` antes de abrir el `Entorno`; abre una conversación, escribe `$revision eco`, elige la skill en el selector, envía y comprueba que la respuesta contiene las instrucciones y que el mensaje del usuario sigue siendo `$revision eco`.
- **Aceptación:** los tres pasan.
- **Verificación:** `cargo test -p af-core-host --test host skill` y, en `e2e/`, `npx --no-install playwright test tests/skills.spec.js`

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
  3. En `docs/tracker.html`, pon `OC-74` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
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
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-74` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La pantalla de Ajustes para crear skills (OC-75).
- Instalar desde un repositorio (OC-76).
- Sustituir `$nombre` en el texto visible.
- Adjuntar una skill que el agente no haya pedido con `$`.
- Expandir `$` dentro de bloques de código del mensaje.
- Que la CLI reciba una herramienta nueva: es texto del usuario.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El selector no aparece | `$` no está en `TRIGGERS`, o `findTrigger` exige que el carácter sea el primero del texto y `$` no está en esa lista: solo `/` tiene esa regla |
| Se adjunta dos veces | `named_skills` devuelve repetidos y `skills_block` no deduplica |
| El mensaje visible cambia | Se modificó `text` en `send_message` en vez del `prompt` |
| El bloque sale antes del contexto | Se añadió antes de `context::prompt`; tiene que ir después |
| La skill del proyecto no gana | Se buscó primero la global. Orden: proyecto y, si no hay, global |
| Con una skill enorme el turno falla | El bloque pasó de 60 000 y no se recortó; aplica el límite y di qué se omitió |
| `$nombre` se expande dentro de un bloque de código | `named_skills` no mira cercados. Si el mensaje lleva uno, no expandas lo que esté dentro |

## Definición de hecho

- `$` abre el selector con las skills del proyecto y las globales, sin duplicados.
- Elegir deja `$nombre` en el campo.
- Al enviar, las instrucciones de las skills nombradas van al prompt de ese turno, una sola vez, con su límite y su aviso si algo se omite.
- El mensaje que se ve y se guarda no cambia.
- Funciona igual con las cuatro CLIs, porque no depende de ninguna.
- Los tests de `af-engine`, los dos de `host.rs` y el de la ventana pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-74` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-74: escribir $nombre adjunta las instrucciones de esa skill al mensaje, igual con las cuatro CLIs`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-74` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-74: escribir $nombre adjunta las instrucciones de esa skill al mensaje, igual con las cuatro CLIs`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-74 de AgentForge V2: «Skills: `$` en el compositor».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-74-skills-compositor.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-04, OC-73. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-74-skills-compositor.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-74: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-74 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
