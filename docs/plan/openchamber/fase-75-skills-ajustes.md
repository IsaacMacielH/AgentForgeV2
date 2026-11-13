# Fase 75. Skills: Ajustes

| | |
|---|---|
| Tarea del tracker | `OC-75` |
| Función | Fila 40 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-75-skills-ajustes` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-75` |
| Depende de | OC-74 (Skills: `$` en el compositor) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

La pantalla donde se administra la biblioteca: lista de skills con su ámbito, un editor en el sitio para nombre, descripción, instrucciones y ámbito, y borrar con confirmación. Es la cara de las órdenes de OC-73 y se usa junto al `$` de OC-74.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-74` (Skills: `$` en el compositor, `docs/plan/openchamber/fase-74-skills-compositor.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Settings.tsx` | `SettingsSection`, `SECTIONS`, `Group`, `Row` y cómo se pasa el estado |
| `ui/src/RolesSettings.tsx` | El patrón de una sección con lista, editor en el sitio y `textarea` |
| `ui/src/App.tsx` | Dónde se monta `<Settings>` y qué props recibe |
| `ui/src/generated/Skill.ts`, `SkillDraft.ts`, `AmbitoSkill.ts` | Los tipos de OC-73 |
| `ui/src/ui/` | `Button`, `IconButton`, `Select`, `Field`, `TextInput`, `useToast` |
| `docs/design-system.md` | Cómo se ve una sección de Ajustes |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/sections/skills/` | La lista y el editor de una skill |
| `packages/ui/src/stores/useSkillsStore.ts` | Crear, cambiar y borrar |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/Settings.tsx`:**

1. `SettingsSection` gana `"skills"`. En `SECTIONS`, entre `roles` y `proveedores`: `{ id: "skills", label: "Skills", description: "Instrucciones que se adjuntan a un mensaje con $nombre." }`.
2. Prop nueva `espacios: Espacio[]`. `App.tsx` le pasa `state.espacios`.
3. La sección se pinta con un componente nuevo, `ui/src/SkillsSettings.tsx`:

   ```tsx
   export function SkillsSettings(props: {
     espacios: Espacio[];
     disabled: boolean;
     save: (command: Command) => Promise<CommandResult>;
   }): JSX.Element;
   ```

**`ui/src/SkillsSettings.tsx`:**

1. Estado: `espacio: string | null` (el proyecto elegido para mirar y crear; `null` = solo globales), `skills: Skill[]`, `loading`, `problem`, `editor: SkillDraft | null`, `borrando: string | null`, `version`.
2. Carga con `send({ type: "list_skills", espacio })` cada vez que cambia `espacio` o `version`. Si devuelve `error`, se enseña su mensaje; mientras carga, «Cargando…».
3. Cabecera de la sección: un `Select` etiquetado «Ámbito» con `data-testid="skills-scope"` y las opciones `{ value: "", label: "Solo globales" }` más un proyecto por cada `Espacio` (`value = id`, `label = nombre`); y un `Button variant="secondary"` «Nueva skill» (`data-testid="skill-new"`) que abre el editor vacío con el ámbito del selector (`Global` si es «Solo globales»).
4. Lista: por cada skill, una fila `data-testid="skill-row"` con su nombre en `font-mono`, su descripción, un `Badge`-como texto «Global» o «Proyecto», y dos `IconButton` de 24 px: «Editar» (`skill-edit`) y «Borrar» (`skill-delete`).
5. Editor en el sitio (no un diálogo, como los roles): `Field` «Nombre» con `TextInput` (`data-testid="skill-name"`, solo en una skill nueva; al editar va como texto), `Field` «Descripción» (`skill-description`), `Field` «Instrucciones» con un `textarea` de 10 líneas (`skill-instructions`, misma clase que el de roles), y un `Select` «Ámbito» (`skill-ambito`) con Global y el proyecto elegido (si no hay proyecto, solo Global). Botones «Guardar» (`skill-save`, primario, deshabilitado con nombre o descripción vacíos) y «Cancelar».
6. Guardar: `save({ type: "save_skill", espacio, skill: editor })`; si devuelve `error`, se enseña en el editor y no se cierra; si va bien, se cierra y `version++`. Al crear con un nombre que ya existe en ese ámbito, se pide confirmación con un `Dialog` («Ya existe una skill con ese nombre. ¿Reemplazarla?»), y solo entonces se guarda.
7. Borrar: `Dialog` de confirmación con el nombre; al aceptar, `send({ type: "delete_skill", espacio, nombre, ambito })`, y `version++`. Si falla, `useToast` con el mensaje.
8. Sin skills: «Todavía no hay skills. Crea una para adjuntarla a un mensaje con $nombre.»
9. Todo deshabilitado con `disabled` (sin conexión al núcleo), como el resto de Ajustes.

**Textos:** «Skills», «Nueva skill», «Solo globales», «Global», «Proyecto», «Instrucciones», «Se adjuntan a un mensaje con $nombre». Sin punto final en los botones.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-75 -b task/OC-75-skills-ajustes main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-75
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-75` en `en_curso`, con `"rama": "task/OC-75-skills-ajustes"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-75: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. La sección

- **Archivos:** crea `ui/src/SkillsSettings.tsx`; modifica `ui/src/Settings.tsx` y `ui/src/App.tsx`.
- **Pasos:** el componente con los nueve puntos y su registro en `SECTIONS` y en las props de `Settings`.
- **Aceptación:** `npm --prefix ui run typecheck` pasa; Ajustes → Skills lista, crea, edita y borra contra el núcleo.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 2. La prueba de la ventana

- **Archivos:** crea `e2e/tests/skills.spec.js`.
- **Pasos:**
  1. `una_skill_se_crea_desde_ajustes_y_aparece_con_el_dolar`: abre Ajustes → Skills, «Nueva skill», rellena nombre `revision`, descripción «Revisa cambios» e instrucciones «USA SOLO MAYÚSCULAS.», guarda, y comprueba la fila. Cierra Ajustes, abre una conversación, escribe `$` y comprueba que `revision` está en el selector.
  2. `una_skill_se_borra_con_confirmacion`: vuelve a Ajustes → Skills, «Borrar», confirma, y la fila desaparece.
- **Aceptación:** los dos pasan con `powershell -File e2e\compilar.ps1` y `npx --no-install playwright test tests/skills.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests/skills.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-75` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-75` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Instalar desde un repositorio (OC-76).
- Cambiar el nombre de una skill existente.
- Mover una skill de global a proyecto o al revés: se crea de nuevo.
- Un editor con resaltado o vista previa.
- Probar la skill desde Ajustes: se prueba escribiendo `$nombre` en el compositor.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El proyecto no aparece en «Ámbito» | `Settings` no recibió `espacios`, o el `Espacio` no tiene `carpeta_identidad`: sin carpeta no se puede guardar una skill de proyecto |
| Guardar no cierra el editor | `save` resolvió `error` y el editor debe quedarse abierto con el mensaje |
| La lista no se refresca | Falta `version++` tras guardar o borrar |
| Editar cambia el nombre | El nombre es la carpeta: al editar va como texto y no se manda en el `SkillDraft` (se conserva el original) |
| Se borra sin preguntar | El borrado tiene que pasar por el `Dialog` de confirmación |
| La sección se ve vacía con el núcleo desconectado | Es lo previsto: los controles están deshabilitados y se dice que no hay conexión |

## Definición de hecho

- Ajustes → Skills lista las globales y, con un proyecto elegido, también las suyas.
- Se crea, se edita y se borra con confirmación, y los cambios se ven en el `$` del compositor.
- El nombre no se puede cambiar al editar y el ámbito se elige al crear.
- Los errores del núcleo se ven en el editor o en un aviso, no en la consola.
- La prueba de la ventana pasa.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-75` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-75: Ajustes tiene una sección de Skills para crear, editar y borrar las globales y las de cada proyecto`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-75` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-75: Ajustes tiene una sección de Skills para crear, editar y borrar las globales y las de cada proyecto`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-75 de AgentForge V2: «Skills: Ajustes».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-75-skills-ajustes.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-74. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-75-skills-ajustes.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-75: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-75 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
