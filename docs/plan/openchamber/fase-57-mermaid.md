# Fase 57. Diagramas Mermaid en el transcript

| | |
|---|---|
| Tarea del tracker | `OC-57` |
| Función | Fila 30 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-57-mermaid` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-57` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Cuando un agente escribe un bloque de código `mermaid`, el transcript lo dibuja como diagrama, con un botón para ver el código. La biblioteca se carga solo cuando aparece el primer diagrama, para no pesar en el arranque ni en la memoria.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/markdown.ts` | El `renderer` de `marked`, en concreto `code({ text, lang })`, y cómo se escapa el HTML |
| `ui/src/Transcript.tsx` | Dónde se pinta el HTML de un mensaje (`dangerouslySetInnerHTML`) y qué componente lo envuelve |
| `ui/src/theme/theme.ts` | `themeColor("--background")` y `onThemeChange` |
| `crates/af-app/tauri.conf.json` | La CSP: `default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; …`. **No hay `'unsafe-eval'` y no se añade** |
| `ui/package.json` | Las dependencias llevan versión exacta |
| `docs/v2/03-sintesis.md` | Q21: tope de 1000 MB |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/chat/markdown/MarkdownMermaid.tsx` | Un bloque `mermaid` se dibuja; si falla, se queda el código |
| `packages/ui/src/components/chat/markdown/mermaidViewer.ts` | Carga perezosa de la biblioteca |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Dependencia nueva, la única de esta fase:** `mermaid` en la versión exacta `12.3.0`, en `ui/package.json`. Se instala con `npm --prefix ui install mermaid@12.3.0 --save-exact` (necesita red; es la excepción a «sin descargas» que esta fase autoriza). Confirma `ui/package.json` y `ui/package-lock.json`.

**`ui/src/markdown.ts`:** en `code({ text, lang })`, si el primer término de `lang` es `mermaid`, devuelve, en lugar del bloque resaltado:

```html
<div class="mermaid-block" data-mermaid="<código escapado para atributo>"><pre><code><código escapado></code></pre></div>
```

Usa la misma función de escape que ya usa el archivo para el texto; para el atributo, escapa además las comillas dobles. Mientras no se dibuje, se ve el código, como hoy.

**Archivo nuevo `ui/src/mermaid.ts`:**

```ts
/** El código de cada bloque mermaid de un HTML ya generado, en orden. Función pura. */
export function mermaidSources(html: string): string[];
/** Dibuja un diagrama. Resuelve con el SVG, o rechaza si el código no vale. Carga la biblioteca la primera vez. */
export function renderMermaid(code: string, id: string): Promise<string>;
/** Los colores del diagrama, sacados del tema actual. Función pura sobre un lector de variables. */
export function mermaidTheme(read: (name: string) => string): Record<string, string>;
```

- `renderMermaid` hace `const { default: mermaid } = await import("mermaid")` **dentro de la función**; inicializa una vez con `mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", themeVariables: mermaidTheme(themeColor), fontFamily: "inherit" })`; y llama a `mermaid.render(id, code)`.
- `securityLevel: "strict"` es obligatorio: el código viene de un modelo.
- `mermaidTheme` usa solo variables del tema: `background` de `--card`, `primaryColor` de `--secondary`, `primaryTextColor` y `textColor` de `--foreground`, `lineColor` y `primaryBorderColor` de `--muted-foreground`. Si alguna de esas variables no existe con ese nombre, mira `ui/src/styles/tokens.css` y usa la equivalente.

**`ui/src/Transcript.tsx`:** en el componente que pinta el HTML de un mensaje, un `useEffect` que depende del HTML y de si el turno de ese mensaje sigue en curso:

1. **Con el turno en curso no se dibuja nada:** el bloque puede estar a medias.
2. Con el turno parado: por cada `.mermaid-block[data-mermaid]` del contenedor que no tenga ya `data-drawn`, llama a `renderMermaid`. Si resuelve, sustituye el contenido del bloque por el SVG dentro de un `div` con desplazamiento horizontal, marca `data-drawn="true"` y añade un botón «Ver código» que alterna entre el diagrama y el `pre` original. Si rechaza, deja el código y añade bajo él «No se pudo dibujar el diagrama.» en `text-sm text-muted-foreground`.
3. Como mucho 10 diagramas por mensaje; el resto se queda como código.
4. Al cambiar el tema (`onThemeChange`), los diagramas dibujados se vuelven a dibujar.
5. El SVG que devuelve Mermaid en modo `strict` se inserta con `innerHTML` **solo** en ese contenedor. No se inserta ningún otro HTML del modelo por esta vía.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-57 -b task/OC-57-mermaid main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-57
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-57` en `en_curso`, con `"rama": "task/OC-57-mermaid"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-57: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. La dependencia y el marcado

- **Archivos:** `ui/package.json`, `ui/package-lock.json`, `ui/src/markdown.ts`, `ui/src/markdown.test.ts`.
- **Pasos:** instala `mermaid@12.3.0`; cambia `code` en el renderer. Tests: un bloque `mermaid` produce un `div.mermaid-block` con el código en `data-mermaid`; un código con `<`, `&` y `"` queda escapado en el atributo y en el `pre`; un bloque `rust` no cambia.
- **Aceptación:** tests en verde; `ui/package.json` lleva `"mermaid": "12.3.0"` sin `^`.
- **Verificación:** `npm --prefix ui run test -- markdown` y `npm --prefix ui run typecheck`

### Tarea 2. Dibujar

- **Archivos:** crea `ui/src/mermaid.ts` y `ui/src/mermaid.test.ts`.
- **Pasos:** las tres funciones. Tests de las dos puras: `mermaidSources` con cero, uno y dos bloques y con entidades HTML (las devuelve sin escapar); `mermaidTheme` con un lector simulado. `renderMermaid` no se prueba en Vitest.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- mermaid`

### Tarea 3. En el transcript

- **Archivos:** `ui/src/Transcript.tsx`.
- **Pasos:** el efecto con sus cinco reglas.
- **Aceptación:** `typecheck` y Vitest pasan; `npm --prefix ui run build` termina y el paquete de Mermaid sale en un archivo aparte del principal (mira la lista de archivos que imprime Vite).
- **Verificación:** `npm --prefix ui run typecheck`, `npm --prefix ui run test` y `npm --prefix ui run build`

### Tarea 4. Prueba de la ventana

- **Archivos:** crea `e2e/tests/mermaid.spec.js`; puede que `crates/fake-agent/src/claude.rs`.
- **Pasos:** hace falta que `fake-agent` responda con un bloque Mermaid, que ocupa varias líneas. Añade a `fake-agent` dos palabras y documéntalas en su cabecera: `diagrama`, que responde con tres líneas (tres acentos graves seguidos de `mermaid`; `graph TD; A-->B;`; y tres acentos graves), y `diagrama-roto`, igual pero con `esto no es mermaid ((` en la línea del medio.
  1. «un bloque mermaid se dibuja»: envía `diagrama`; al terminar, el mensaje contiene un `svg` dentro de `.mermaid-block`; «Ver código» muestra `graph TD`.
  2. «un diagrama roto se queda como código»: envía `diagrama-roto`; el bloque sigue mostrando su código y bajo él se lee «No se pudo dibujar el diagrama.»
- **Aceptación:** las dos pasan. Si falla porque Mermaid necesita `eval` y la CSP lo bloquea, **no cambies la CSP**: detente y dilo.
- **Verificación:** `cargo test -p fake-agent`, `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\mermaid.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-57` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Otros lenguajes de diagramas.
- Ampliar, mover o exportar el diagrama.
- Dibujar durante el streaming.
- Añadir `'unsafe-eval'` o cualquier otra relajación a la CSP.
- Diagramas en notas, planes o el visor de archivos.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El paquete principal crece varios megas | El `import("mermaid")` es estático en algún sitio: debe ser solo el dinámico de `renderMermaid` |
| «Refused to evaluate a string as JavaScript» en la consola | La CSP bloquea algo de Mermaid: detente y repórtalo, no la cambies |
| El diagrama se dibuja dos veces o parpadea | Falta la marca `data-drawn`, o el efecto se repite con cada delta: con el turno en curso no se dibuja |
| El diagrama sale con colores claros sobre fondo claro | `mermaidTheme` debe leer las variables del tema en el momento de dibujar |
| `npm install` falla por falta de red | Detente: esta fase necesita descargar un paquete |

## Definición de hecho

- Un bloque `mermaid` de un turno terminado se ve como diagrama, con el código a un clic.
- Si no se puede dibujar, queda el código y se dice.
- La biblioteca se carga de forma perezosa y la CSP no ha cambiado.
- Los tests de Vitest y `mermaid.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-57` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-57: un bloque de código mermaid se dibuja como diagrama en el transcript`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-57 de AgentForge V2: «Diagramas Mermaid en el transcript».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-57-mermaid.md

Reglas:
- Sigue las tareas de fase-57-mermaid.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-57: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-57 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
