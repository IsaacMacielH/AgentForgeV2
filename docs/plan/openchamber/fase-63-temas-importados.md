# Fase 63. Importar temas de VS Code

| | |
|---|---|
| Tarea del tracker | `OC-63` |
| Función | Fila 35 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-63-temas-importados` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-63` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Importar el archivo JSON de un tema de VS Code y usarlo como un preset más de AgentForge: fondo, texto, acento y colores de sintaxis. Todo en la interfaz; el núcleo no cambia.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/theme/presets.ts` | `Preset`, `Mode`, `SYNTAX_TOKENS`, `SyntaxTable` y la tabla de presets |
| `ui/src/theme/theme.ts` | Cómo se aplica un preset, `useTheme`, y la clave `af.tema` |
| `ui/src/theme/theme.test.ts` | El test de contraste 4,5:1 de cada preset y la función que lo calcula |
| `ui/src/Settings.tsx` | La sección `apariencia`: `presetOptions`, `Swatch` |
| `docs/design-system.md` | «Preset nuevo» y la regla del contraste |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/themes.mdx`, «Import a VS Code theme» | Elegir un `.json` o `.jsonc` de hasta 512 KiB; se convierten los colores de la interfaz y de la sintaxis |
| `docs/CUSTOM_THEMES.md` | Temas como archivos JSON |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/theme/importTheme.ts`**, lógica pura:

```ts
import type { Preset } from "./presets";

export const MAX_THEME_BYTES = 512 * 1024;
/** Quita comentarios `//` y `/* */` y comas finales de un JSON con comentarios, sin tocar lo que hay dentro de las cadenas. */
export function stripJsonc(text: string): string;
/** Un color de VS Code (`#rgb`, `#rrggbb`, `#rrggbbaa`) como `#rrggbb` en minúsculas; `null` si no es un color así. */
export function normalizeColor(value: unknown): string | null;
/** Convierte el contenido de un tema de VS Code en un preset. `fileName` da el nombre si el tema no lo trae. */
export function importVsCodeTheme(text: string, fileName: string): { ok: true; preset: Preset } | { ok: false; error: string };
```

**De dónde sale cada valor** (el primero que exista y sea un color válido):

| Campo del preset | Claves de `colors` del tema |
|---|---|
| `background` | `editor.background` |
| `foreground` | `editor.foreground`, `foreground` |
| `primary` | `button.background`, `focusBorder`, `activityBarBadge.background` |
| `mode` | `type` del tema: `light` es claro; `dark` y `hc-black` son oscuro. Si falta: claro si la luminancia de `background` supera 0,5 |
| `label` | `name` del tema; si falta, el nombre del archivo sin extensión. Recortado a 40 caracteres |
| `id` | `"importado-"` más el `label` en minúsculas, sin acentos y con guiones |

**Sintaxis:** por cada entrada de `SYNTAX_TOKENS`, se busca en `tokenColors` la **primera** regla cuyo `scope` (cadena o lista; una cadena con comas se parte) contenga alguno de estos alcances, por orden, y se toma su `settings.foreground`:

| Token | Alcances de TextMate |
|---|---|
| `comment` | `comment` |
| `punctuation` | `punctuation` |
| `property` | `variable.other.property`, `support.type.property-name`, `meta.property-name` |
| `deleted` | `markup.deleted` |
| `inserted` | `markup.inserted` |
| `tag` | `entity.name.tag` |
| `constant` | `constant.language`, `constant` |
| `number` | `constant.numeric` |
| `string` | `string` |
| `attr-name` | `entity.other.attribute-name` |
| `builtin` | `support.function`, `support.type` |
| `operator` | `keyword.operator` |
| `variable` | `variable` |
| `attr-value` | `string.quoted`, `string` |
| `keyword` | `keyword`, `storage.type`, `storage` |
| `function` | `entity.name.function` |
| `class-name` | `entity.name.type`, `entity.name.class` |
| `regex` | `string.regexp` |

Un token sin color encontrado usa el `foreground` del preset. La tabla resultante tiene siempre las 18 entradas, en el orden de `SYNTAX_TOKENS`.

**Errores de `importVsCodeTheme`**, con estos textos: más de `MAX_THEME_BYTES`, «El archivo es demasiado grande.»; no es JSON tras `stripJsonc`, «No es un archivo JSON de tema.»; falta `background` o `foreground`, «El tema no dice su color de fondo o de texto.»; el tema usa `include`, «Este tema depende de otro archivo: en VS Code, ejecuta "Developer: Generate Color Theme From Current Settings" e importa el resultado.»; el contraste entre fondo y texto no llega a 4,5:1 (con la función que ya usa `theme.test.ts`; expórtala de `theme.ts` si no lo está), «El texto de este tema no se lee bien sobre su fondo.». Si falta `primary`, se usa el acento del tema base de ese modo.

**Dónde se guardan:** en `localStorage`, clave `af.temas.importados`, como una lista de `Preset`. En `ui/src/theme/presets.ts`: `export function importedPresets(): Preset[]`, `export function saveImportedPresets(list: Preset[]): void` y `export function allPresets(): Preset[]` (los integrados seguidos de los importados). Donde `theme.ts` busca un preset por su id, usa `allPresets()`. Si el preset elegido ya no existe (se borró), se aplica el predeterminado de ese modo.

**`ui/src/Settings.tsx`**, sección `apariencia`:

- Bajo el selector de preset, `Button variant="secondary"` «Importar un tema de VS Code…» (`data-testid="theme-import"`), que abre un `<input type="file" accept=".json,.jsonc">` oculto. Al elegir archivo: lo lee con `file.text()`, llama a `importVsCodeTheme`; con error, lo muestra debajo (`theme-import-error`); si va bien, lo añade a los importados (sustituyendo a otro con el mismo `id`), lo guarda y lo **aplica**.
- En el selector de preset, los importados salen tras los integrados, bajo un rótulo «Importados». Con uno importado elegido, aparece junto al selector un `IconButton` «Borrar este tema» (`theme-delete`).
- Texto de ayuda: «Se convierten el fondo, el texto, el acento y los colores del código. El resto se deriva, como en los demás presets.»

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-63 -b task/OC-63-temas-importados main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-63
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-63` en `en_curso`, con `"rama": "task/OC-63-temas-importados"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-63: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Convertir

- **Archivos:** crea `ui/src/theme/importTheme.ts` y `ui/src/theme/importTheme.test.ts`; puede que `ui/src/theme/theme.ts` solo para exportar la función de contraste.
- **Pasos:** las tres funciones. Tests: `stripJsonc` con comentario de línea, de bloque, una coma final, y `//` dentro de una cadena (no se toca); `normalizeColor` con las tres formas, con mayúsculas y con un valor que no es color; `importVsCodeTheme` con un tema oscuro mínimo escrito en el test (sale `mode: "dark"`, sus tres colores y 18 colores de sintaxis), con uno claro sin `type` (se deduce por luminancia), con `scope` como lista y como cadena con comas, sin `tokenColors` (toda la sintaxis es el `foreground`), y cada uno de los cinco errores.
- **Aceptación:** al menos 14 tests, en verde.
- **Verificación:** `npm --prefix ui run test -- importTheme`

### Tarea 2. Guardar y aplicar

- **Archivos:** `ui/src/theme/presets.ts`, `ui/src/theme/theme.ts`, `ui/src/theme/theme.test.ts`.
- **Pasos:** `importedPresets`, `saveImportedPresets`, `allPresets`, y su uso en `theme.ts`. Tests: un preset importado guardado se encuentra por su id; uno borrado hace caer al predeterminado; el test de contraste de los integrados sigue pasando.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- theme`

### Tarea 3. Apariencia

- **Archivos:** `ui/src/Settings.tsx`.
- **Pasos:** el botón, la lista de importados y el borrado.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 4. Prueba de la ventana

- **Archivos:** añade a `e2e/tests/temas.spec.js`.
- **Pasos:** escribe en `entorno.dir` un `mi-tema.json` con `name: "Mi tema"`, `type: "dark"`, `editor.background: "#101418"`, `editor.foreground: "#e6e6e6"` y `button.background: "#3b82f6"`.
  1. «un tema de VS Code se importa y se aplica»: en Apariencia, usa `setInputFiles` sobre el `input` de archivo; el selector de preset pasa a «Mi tema» y el color de fondo calculado de `body` corresponde a `#101418` (mira cómo comprueban los colores las otras pruebas del archivo).
  2. «un archivo que no es un tema se rechaza»: con un JSON `{}`, aparece `theme-import-error`.
  3. «un tema importado se borra»: `theme-delete` lo quita del selector y vuelve el predeterminado.
- **Aceptación:** las tres pasan, y el resto de `temas.spec.js` también.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\temas.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-63` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Buscar temas en un catálogo en línea.
- Temas que dependen de otro archivo (`include`).
- Convertir más colores que fondo, texto, acento y sintaxis.
- Una carpeta de temas vigilada en disco.
- Guardar los temas en el núcleo.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `stripJsonc` rompe una URL dentro de una cadena | Hay que recorrer el texto carácter a carácter sabiendo si se está dentro de una cadena |
| Un color con transparencia deja el fondo transparente | `normalizeColor` descarta el canal alfa |
| El tema importado desaparece al reiniciar | `theme.ts` buscaba solo en la tabla integrada: usa `allPresets()` |
| El preset importado falla el contraste del secundario | Solo se exige el del cuerpo, como en los integrados |

## Definición de hecho

- Un tema de VS Code válido se importa, se aplica y se recuerda.
- Uno inválido se rechaza con un motivo claro.
- Un tema importado se puede borrar.
- `importTheme.test.ts`, `theme.test.ts` y `temas.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-63` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-63: en Apariencia se puede importar un tema de VS Code desde su archivo JSON`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-63 de AgentForge V2: «Importar temas de VS Code».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-63-temas-importados.md

Reglas:
- Sigue las tareas de fase-63-temas-importados.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-63: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-63 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
