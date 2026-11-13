# Fase 61. En curso y carpetas de conversaciones: barra lateral

| | |
|---|---|
| Tarea del tracker | `OC-61` |
| Función | Fila 33 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-61-en-curso-carpetas-interfaz` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-61` |
| Depende de | OC-60 (En curso y carpetas de conversaciones: núcleo) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Llevar a la barra lateral lo que guardó OC-60: una sección «En curso» arriba, con lo que no has terminado, y carpetas dentro de cada proyecto para agrupar conversaciones.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-60` (En curso y carpetas de conversaciones: núcleo, `docs/plan/openchamber/fase-60-en-curso-carpetas-nucleo.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/sidebarView.ts` | `SidebarView`, agrupar, ordenar, filtrar, y cómo se guarda la vista |
| `ui/src/Sidebar.tsx` | El menú «Opciones de vista», la fila de una conversación y su menú, y cómo se pinta un grupo plegable |
| `ui/src/ui/Menu.tsx` | Submenús y filas con marca |
| `ui/src/generated/Conversacion.ts`, `Espacio.ts`, `CarpetaConversaciones.ts` | Lo de OC-60 |
| `docs/research/openchamber-propuesta.md`, fila 33 | El riesgo: «tres mecanismos para lo mismo en la barra lateral». Por eso la sección se puede ocultar |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/sidebar.mdx` | El orden de las secciones y el menú de vista |
| `packages/ui/src/components/session/sidebar/works/` | Las filas de «In work» con su botón de hecho |
| `packages/ui/src/components/session/SessionFolderItem.tsx` | La fila de una carpeta |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**`ui/src/sidebarView.ts`:**

- `SidebarView` gana `showInWork: boolean` (por defecto `true`). Se guarda con lo demás.
- Función nueva `export function inWorkOf(conversations: readonly ConversationInfo[]): ConversationInfo[]`: las que tienen `en_curso`, no son workers ni están archivadas, de la más reciente a la más antigua.
- Función nueva `export function foldersOf(project: Project, conversations: readonly ConversationInfo[]): { folder: CarpetaConversaciones; conversations: ConversationInfo[] }[]`: una entrada por carpeta del proyecto, en orden alfabético, con sus conversaciones; y las conversaciones sin carpeta siguen listándose como hoy.
- Con `showInWork` encendido, una conversación «en curso» **solo** sale en la sección «En curso», no también bajo su proyecto.

**`ui/src/Sidebar.tsx`:**

1. Sección «En curso» (`data-testid="in-work"`), encima de «Proyectos» (y debajo de «Chats», si existe), con cabecera plegable y su número. Cada fila es la de una conversación normal, con el nombre de su proyecto en tenue y, al pasar el ratón, un `IconButton size={24}` «Marcar como hecha» (`data-testid="mark-done"`, icono `IconCheck`), que llama a `set_in_work` con `false`. La sección no se pinta si está vacía o si `showInWork` es `false`.
2. En «Opciones de vista»: una entrada con marca «Mostrar En curso».
3. En el menú de cada conversación: «Marcar como hecha» o «Marcar como en curso», según su estado; y un submenú «Mover a carpeta» con las carpetas de su proyecto (la actual, marcada), «Sin carpeta» y «Nueva carpeta…».
4. «Nueva carpeta…» abre un `Dialog` con un `Field` (`folder-name`); al crearla, la conversación se mueve a ella.
5. Dentro de un proyecto, cada carpeta es una fila plegable (`data-testid="folder-row"`) con su nombre, su número y, al pasar el ratón, `IconButton` «Renombrar» y «Borrar la carpeta» (este con el texto de confirmación «Las conversaciones vuelven al proyecto.»). Sus conversaciones van debajo, sangradas. Las carpetas van antes que las conversaciones sueltas.
6. Qué carpetas están plegadas se recuerda en `localStorage` con `af.sidebar.carpetasPlegadas`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-61 -b task/OC-61-en-curso-carpetas-interfaz main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-61
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-61` en `en_curso`, con `"rama": "task/OC-61-en-curso-carpetas-interfaz"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-61: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** `ui/src/sidebarView.ts`, `ui/src/sidebarView.test.ts`.
- **Pasos:** `showInWork`, `inWorkOf` y `foldersOf` con tests: una vista guardada sin `showInWork` se lee como `true`; `inWorkOf` deja fuera workers y archivadas; con `showInWork`, una conversación en curso no sale bajo su proyecto y sin él sí; `foldersOf` agrupa y ordena.
- **Aceptación:** tests en verde; los que ya había, intactos.
- **Verificación:** `npm --prefix ui run test -- sidebarView`

### Tarea 2. La sección En curso

- **Archivos:** `ui/src/Sidebar.tsx`.
- **Pasos:** puntos 1 y 2, y las dos primeras entradas del punto 3.
- **Aceptación:** `typecheck` pasa.
- **Verificación:** `npm --prefix ui run typecheck`

### Tarea 3. Carpetas

- **Archivos:** `ui/src/Sidebar.tsx`.
- **Pasos:** el submenú «Mover a carpeta» y los puntos 4 a 6.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/en-curso.spec.js`.
- **Pasos:**
  1. «enviar pone la conversación en curso y marcarla la saca»: tras enviar un mensaje, la conversación aparece dentro de `in-work`; `mark-done` la devuelve bajo su proyecto y la sección desaparece.
  2. «una conversación se mueve a una carpeta nueva»: «Mover a carpeta», «Nueva carpeta…», `Revisión`; aparece una `folder-row` con esa conversación dentro; borrar la carpeta la devuelve al proyecto.
  3. «la sección se puede ocultar»: al desmarcar «Mostrar En curso», `in-work` no existe y la conversación sale bajo su proyecto.
- **Aceptación:** las tres pasan, y `barra-lateral.spec.js`, `conversaciones.spec.js` y `nueva-conversacion.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\en-curso.spec.js tests\barra-lateral.spec.js tests\conversaciones.spec.js tests\nueva-conversacion.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-61` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Arrastrar conversaciones a una carpeta.
- Sección «Fijadas» aparte.
- La pista «este trabajo parece terminado».
- Tocar el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Las pruebas antiguas de la barra lateral no encuentran la conversación bajo su proyecto | Tras enviar un mensaje ahora está en «En curso». Si una prueba antigua la buscaba dentro del proyecto, ajusta solo su localizador para que la busque en toda la barra; no cambies lo que comprueba |
| Una conversación sale dos veces | Con `showInWork`, no se lista bajo su proyecto |
| El submenú no cabe | Usa el submenú de `Menu.tsx`, que ya se recoloca |

## Definición de hecho

- La sección «En curso» lista lo que no se ha marcado como hecho, y se puede ocultar.
- Las conversaciones se mueven a carpetas de su proyecto, que se crean, renombran y borran.
- `sidebarView.test.ts` y `en-curso.spec.js` pasan, y las demás pruebas de la barra lateral no se rompen.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-61` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-61: la barra lateral tiene una sección En curso y carpetas dentro de cada proyecto`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-61 de AgentForge V2: «En curso y carpetas de conversaciones: barra lateral».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-61-en-curso-carpetas-interfaz.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-60. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-61-en-curso-carpetas-interfaz.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-61: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-61 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
