# Fase 60. En curso y carpetas de conversaciones: núcleo

| | |
|---|---|
| Tarea del tracker | `OC-60` |
| Función | Fila 33 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-60-en-curso-carpetas-nucleo` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-60` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

Dos formas más de organizar conversaciones, guardadas en el núcleo: la marca «en curso» (se pone sola al enviar un mensaje y se quita al marcar la conversación como hecha) y carpetas con nombre dentro de cada proyecto. La barra lateral que las usa es OC-61.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/model.rs` | `Conversacion` (`fijada`, `archivada`) y `Espacio` |
| `crates/af-engine/src/organize.rs` | `set_pinned`, `set_archived`, `family_of`, `announce`: el patrón de estas órdenes |
| `crates/af-engine/src/lib.rs` | `send_message`, `set_layout` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/sessions-in-work.mdx` | Una sesión entra en «In work» al enviar un mensaje y sale al marcarla como hecha |
| `packages/docs/content/docs/projects.mdx`, «Group sessions in folders» | Carpetas dentro de un proyecto; borrar una carpeta conserva lo que tenía |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R1, R3, R7.

**`crates/af-core/src/model.rs`:**

```rust
/// Una carpeta para agrupar conversaciones dentro de un proyecto.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CarpetaConversaciones {
    /// Su identificador.
    pub id: String,
    /// Su nombre.
    pub nombre: String,
}
```

- `Espacio` gana `#[serde(default)] pub carpetas: Vec<CarpetaConversaciones>`.
- `Conversacion` gana `#[serde(default)] pub en_curso: bool` y `#[serde(default)] pub carpeta: Option<String>` (el id de su carpeta).

**`crates/af-core/src/ipc.rs`**, cuatro órdenes; `PROTOCOL_VERSION` sube en 1:

```rust
/// Marca una conversación como en curso, o como hecha.
SetInWork { conversation: ConversacionId, en_curso: bool },
/// Crea una carpeta (con `id` vacío) o le cambia el nombre.
SaveConversationFolder { espacio: EspacioId, id: String, nombre: String },
/// Borra una carpeta. Sus conversaciones vuelven al proyecto.
RemoveConversationFolder { espacio: EspacioId, id: String },
/// Mueve una conversación a una carpeta de su proyecto, o la saca (`None`).
MoveConversation { conversation: ConversacionId, carpeta: Option<String> },
```

**`crates/af-engine/src/organize.rs`**, cuatro métodos de `Actor` con esos nombres en `snake_case`.

**Reglas:**

1. **Entrar sola:** en `send_message`, si la conversación no es un worker, `en_curso = true` (antes de guardar; el `ConversationChanged` del turno ya lo lleva). Los turnos que pide el propio núcleo no lo tocan.
2. `set_in_work`: `NotFound` si no existe; `BadRequest` si es un worker. Cambia el campo y `announce`. Marcar como hecha una conversación con un turno en curso está permitido.
3. Archivar una conversación (`set_archived` con `true`) pone además `en_curso = false`.
4. `save_conversation_folder`: `BadRequest` si `nombre` recortado está vacío o pasa de 60 caracteres, si ya hay otra carpeta con ese nombre en el proyecto (sin distinguir mayúsculas), o si el proyecto ya tiene 50. `id` vacío crea (`next_id("f")`); `id` conocido renombra; desconocido, `NotFound`. Guarda el `Espacio` y emite `EspacioChanged`.
5. `remove_conversation_folder`: `NotFound` si no existe. La quita, y a cada conversación del proyecto con esa `carpeta` le pone `None` y la anuncia.
6. `move_conversation`: `NotFound` si la conversación no existe; `BadRequest` si es un worker o si la carpeta no es de su proyecto. Los workers de un orquestador no tienen carpeta propia: van con él.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-60 -b task/OC-60-en-curso-carpetas-nucleo main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-60
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-60` en `en_curso`, con `"rama": "task/OC-60-en-curso-carpetas-nucleo"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-60: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Contrato

- **Archivos:** `crates/af-core/src/model.rs`, `crates/af-core/src/ipc.rs`, y las construcciones de `Conversacion` y `Espacio` que señale el compilador.
- **Pasos:** receta R1 con brazos provisionales.
- **Aceptación:** compila; existe `ui/src/generated/CarpetaConversaciones.ts`.
- **Verificación:** `cargo build --workspace` y `cargo test -p af-core`

### Tarea 2. Las órdenes

- **Archivos:** `crates/af-engine/src/organize.rs`, `crates/af-engine/src/lib.rs`.
- **Pasos:** reglas 1 a 6.
- **Aceptación:** sin avisos de clippy; los tests de `af-engine` pasan.
- **Verificación:** `cargo clippy -p af-engine --all-targets -- -D warnings` y `cargo test -p af-engine`

### Tarea 3. Tests de punta a punta

- **Archivos:** `crates/af-core-host/tests/host.rs`.
- **Pasos:**
  1. `sending_a_message_puts_the_conversation_in_work`: una conversación nueva tiene `en_curso: false`; tras enviar, `true`; `SetInWork` con `false` la saca; otro mensaje la vuelve a meter; archivarla la saca.
  2. `folders_group_conversations_of_a_project`: crea la carpeta `Revisión`; mueve una conversación a ella; renombra la carpeta; un nombre repetido y uno vacío dan `BadRequest`; borrar la carpeta deja la conversación con `carpeta: None`; todo sobrevive a `core.restart()` antes de borrar.
  3. `a_conversation_cannot_go_to_a_folder_of_another_project`: `BadRequest`.
- **Aceptación:** los tres pasan.
- **Verificación:** `cargo test -p af-core-host --test host in_work folders another_project`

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
  3. En `docs/tracker.html`, pon `OC-60` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La barra lateral (OC-61).
- Detectar con un modelo que un trabajo «parece terminado».
- Carpetas anidadas o carpetas que crucen proyectos.
- Mover worktrees a carpetas.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El despertar de un orquestador marca «en curso» | La regla 1 es solo para `send_message` |
| Borrar una carpeta deja conversaciones apuntando a ella | Regla 5: hay que recorrer las del proyecto |
| Una conversación antigua sale «en curso» | El campo nace `false` por `serde(default)`: no se rellena hacia atrás |

## Definición de hecho

- La marca «en curso» se pone al enviar y se quita a mano o al archivar.
- Las carpetas se crean, renombran y borran por proyecto, y una conversación se mueve entre ellas.
- Los tres tests de `host.rs` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-60` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-60: una conversación puede estar en curso hasta marcarla como hecha, y cada proyecto tiene carpetas para agruparlas`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-60 de AgentForge V2: «En curso y carpetas de conversaciones: núcleo».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-60-en-curso-carpetas-nucleo.md

Reglas:
- Sigue las tareas de fase-60-en-curso-carpetas-nucleo.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-60: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-60 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
