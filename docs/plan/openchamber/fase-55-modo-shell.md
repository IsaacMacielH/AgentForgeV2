# Fase 55. Modo shell en el compositor

| | |
|---|---|
| Tarea del tracker | `OC-55` |
| Función | Fila 28 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-55-modo-shell` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-55` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Escribir `!comando` en el compositor ejecuta ese comando en una terminal del proyecto, que se abre como panel, y no envía nada al agente. Ahorra cambiar de foco para un comando rápido.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Composer.tsx` | `submit` y la línea de ayuda bajo el campo |
| `ui/src/ConversationPane.tsx` | `onSend` |
| `ui/src/App.tsx` | `openTerminal` y `openPanel("terminal", id)` |
| `ui/src/store.ts` | `terminals` |
| `ui/src/generated/TerminalInfo.ts`, `TerminalKind.ts` | Cómo distinguir una terminal normal de una TUI |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/docs/content/docs/chat-input.mdx`, «Run a shell command» | «Start the message with `!` and OpenChamber runs it as a shell command, sending nothing to the agent» |
| `packages/ui/src/components/chat/ChatInput.tsx` | El modo shell del campo |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11, R12.

**Archivo nuevo `ui/src/shellMode.ts`**, lógica pura:

```ts
import type { TerminalInfo } from "./generated/TerminalInfo";
/** El comando de un mensaje en modo shell: lo que sigue al `!` inicial, recortado. `null` si el texto no empieza por `!`, si tras él no hay nada, o si tiene más de una línea. */
export function shellCommand(text: string): string | null;
/** El texto está en modo shell (empieza por `!`), aunque el comando aún esté vacío. */
export function inShellMode(text: string): boolean;
/** La terminal donde ejecutar: la última terminal normal en marcha de ese proyecto que no sea de una acción ni una TUI. */
export function shellTerminal(terminals: readonly TerminalInfo[], espacio: string): TerminalInfo | undefined;
```

(«De una acción» es `accion` distinto de `null` o `undefined`; si el campo no existe porque OC-10 no está hecha, no hay nada que excluir.)

**`ui/src/Composer.tsx`:**

1. Prop nueva `onShell: (command: string) => Promise<boolean>`.
2. En `submit`, antes de todo lo demás: si `shellCommand(text)` no es `null` y no hay adjuntos, llama a `onShell(comando)`; si resuelve `true`, vacía el campo. **No** llama a `onSend` ni a `onQueue`. Funciona aunque haya un turno en curso.
3. Con `inShellMode(text)`: bajo el campo, la línea «Se ejecutará en la terminal del proyecto; no se envía a {agente}.» (`data-testid="shell-hint"`), y el botón de enviar pasa a tener `aria-label="Ejecutar en la terminal"`.
4. Un mensaje con `!` y adjuntos, o con varias líneas, se envía como un mensaje normal: `shellCommand` devuelve `null`.

**`ui/src/App.tsx`:** función `runInShell(command: string): Promise<boolean>`: busca `shellTerminal`; si no hay, abre una con la misma orden que `openTerminal` (`open_terminal`) y toma su id; abre su panel (`openPanel("terminal", id)`); y envía `{ type: "terminal_input", terminal: id, data: command + "\r" }`. Devuelve `false` si alguna orden falla. Se pasa hasta `Composer` como `onShell`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-55 -b task/OC-55-modo-shell main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-55
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-55` en `en_curso`, con `"rama": "task/OC-55-modo-shell"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-55: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Lógica pura

- **Archivos:** crea `ui/src/shellMode.ts` y `ui/src/shellMode.test.ts`.
- **Pasos:** las tres funciones y sus tests: `!ls`, `! git status ` (recorta), `!` solo (`null`), `hola !ls` (`null`), `!a\nb` (`null`); `shellTerminal` ignora terminadas, de otro proyecto, TUIs y las de una acción, y elige la última.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- shellMode`

### Tarea 2. Conectar

- **Archivos:** `ui/src/Composer.tsx`, `ui/src/ConversationPane.tsx`, `ui/src/App.tsx`.
- **Pasos:** los cuatro puntos del compositor y `runInShell`.
- **Aceptación:** `typecheck` y Vitest pasan.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/shell.spec.js`.
- **Pasos:**
  1. «un mensaje con ! va a la terminal y no al agente»: escribe `!echo hola-shell`; aparece `shell-hint`; Enter; se abre un panel de terminal cuyo contenido muestra `hola-shell`; el transcript no tiene ningún mensaje nuevo y el campo queda vacío.
  2. «el segundo comando reutiliza la terminal»: otro `!echo dos` no abre un segundo panel de terminal.
- **Aceptación:** las dos pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\shell.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-55` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Mostrar la salida del comando en el transcript.
- Enviar la salida al agente.
- Comandos de varias líneas.
- Un historial propio de comandos.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| El comando se envía al agente | La rama de modo shell no va al principio de `submit` |
| El comando se escribe antes de que la terminal esté lista | Envía `terminal_input` después de recibir la respuesta de `open_terminal` |
| Con un turno en curso no deja ejecutar | El modo shell no depende del turno: no pasa por `onSend` ni por la cola |

## Definición de hecho

- `!comando` ejecuta en una terminal del proyecto, que se abre o se reutiliza, y no crea ningún mensaje.
- El compositor avisa de que está en modo shell.
- `shellMode.test.ts` y `shell.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-55` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-55: un mensaje que empieza por ! se ejecuta en una terminal del proyecto y no se envía al agente`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-55 de AgentForge V2: «Modo shell en el compositor».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-55-modo-shell.md

Reglas:
- Sigue las tareas de fase-55-modo-shell.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-55: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-55 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
