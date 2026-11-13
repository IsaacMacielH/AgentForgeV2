# Fase 43. Servidores MCP del usuario: Ajustes

| | |
|---|---|
| Tarea del tracker | `OC-43` |
| Función | Fila 23 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-43-mcp-usuario-ajustes` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-43` |
| Depende de | OC-42 (Servidores MCP del usuario: inyección en las CLIs) |
| Toca | interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

La pantalla de Ajustes para los servidores MCP del usuario: darlos de alta (local o remoto), editarlos, apagarlos sin borrarlos y ver a qué CLIs llega cada uno.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. En `docs/tracker.html`, estas tareas están en `hecha`: `OC-42` (Servidores MCP del usuario: inyección en las CLIs, `docs/plan/openchamber/fase-42-mcp-usuario-inyeccion.md`). **Si alguna no lo está, no empieces:** dilo y para.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/RolesSettings.tsx` | Lista con diálogo de edición |
| `ui/src/Settings.tsx` | Secciones, `Group`, `Row` |
| `ui/src/store.ts` | Un ajuste que llega por instantánea y por evento |
| `ui/src/ui/Field.tsx`, `Segmented.tsx`, `Switch.tsx`, `Select.tsx`, `Dialog.tsx` | Controles |
| `ui/src/generated/ServidorMcp.ts`, `TransporteMcp.ts` | Lo que dejó OC-41 |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/sections/mcp/` | La sección de Ajustes |
| `packages/docs/content/docs/mcp.mdx` | Los pasos para añadir un servidor local o remoto |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R2 (pasos 5 y 6), R10, R11, R12.

**`ui/src/store.ts`:** `mcpServers: ServidorMcp[]`, de `snapshot.servidores_mcp` y del evento `mcp_servers_changed`.

**Archivo nuevo `ui/src/mcp.ts`**, lógica pura:

```ts
import type { ServidorMcp } from "./generated/ServidorMcp";

/** El formulario de un servidor, con los pares como texto. */
export type McpForm = {
  id: string;
  nombre: string;
  tipo: "local" | "remoto";
  /** Local: la línea de comando entera, como se escribiría en una terminal. */
  comando: string;
  /** Remoto. */
  url: string;
  /** Variables (local) o cabeceras (remoto): una por línea, `NOMBRE=valor`. */
  pares: string;
  activo: boolean;
  espacio: string | null;
};
export function toForm(server: ServidorMcp): McpForm;
export function emptyForm(): McpForm;
/** Parte una línea de comando en programa y argumentos, respetando comillas dobles. */
export function splitCommand(line: string): { comando: string; args: string[] };
/** Lee `NOMBRE=valor` por línea. Devuelve los pares o la primera línea que no se entiende. */
export function parsePairs(text: string): { ok: true; pairs: Record<string, string> } | { ok: false; line: string };
/** El servidor que se manda al núcleo, o el motivo por el que el formulario no vale (mismas reglas que el núcleo). */
export function fromForm(form: McpForm): { ok: true; server: ServidorMcp } | { ok: false; error: string };
/** A qué CLIs llega: locales a Claude, Codex y OpenCode; remotos solo a Claude. */
export function reaches(server: ServidorMcp): string;
```

**Componente nuevo `ui/src/McpSettings.tsx`:** `props: { servidores: ServidorMcp[]; espacios: Espacio[] }`.

- Texto de cabecera: «Herramientas extra para tus agentes. AgentForge se las pasa a Claude, Codex y OpenCode en cada turno; a Agy, no.»
- Una fila por servidor (`data-testid="mcp-server"`): un `Switch` «Activo» (llama a `save_mcp_server` con `activo` cambiado), el nombre en `font-mono`, «Local» o «Remoto», el comando o la dirección truncados en tenue, `reaches(...)`, el ámbito, e `IconButton` «Editar» y «Borrar» (este con confirmación).
- Vacío: «Todavía no hay ninguno.»
- «Añadir servidor» (`data-testid="mcp-new"`) abre un `Dialog`:
  - `Field` Nombre (`mcp-name`).
  - `Segmented` «Local | Remoto» (`mcp-kind`).
  - Local: `Field` «Comando» (`mcp-command`, `font-mono`, ayuda «Como lo escribirías en una terminal: `npx -y @acme/servidor --modo x`») y `Field` «Variables de entorno» (`mcp-pairs`, `textarea`, ayuda «Una por línea: `NOMBRE=valor`»).
  - Remoto: `Field` «Dirección» (`mcp-url`) y `Field` «Cabeceras» (`mcp-pairs`, mismo formato).
  - `Select` de ámbito: «Todos los proyectos» o uno.
  - Aviso fijo en `text-sm text-muted-foreground`: «Los valores se guardan en este equipo sin cifrar. Un servidor MCP puede hacer cosas que la CLI no controla: añade solo los que conozcas.»
  - «Guardar» (`mcp-save`): `fromForm`; si no vale, el error bajo el formulario; si vale, `save_mcp_server`, y un error del núcleo se muestra igual.

**`ui/src/Settings.tsx`:** sección `{ id: "mcp", label: "Servidores MCP", description: "Herramientas extra que AgentForge pasa a tus agentes." }`, después de «Proveedores». **`ui/src/App.tsx`:** comando del buscador `{ id: "mcp-settings", label: "Gestionar servidores MCP" }`.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-43 -b task/OC-43-mcp-usuario-ajustes main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-43
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-43` en `en_curso`, con `"rama": "task/OC-43-mcp-usuario-ajustes"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-43: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Estado y lógica pura

- **Archivos:** `ui/src/store.ts`, `ui/src/store.test.ts`, crea `ui/src/mcp.ts` y `ui/src/mcp.test.ts`.
- **Pasos:** el estado con su test y las funciones con los suyos: `splitCommand` con `npx -y paquete`, con un argumento entre comillas con espacios, y con una línea vacía; `parsePairs` con dos líneas, con líneas en blanco (se ignoran), con un valor que contiene `=`, y con una línea sin `=` (error con esa línea); `fromForm` para un local y un remoto válidos y para cada error (nombre inválido, nombre `agentforge`, comando vacío, dirección sin `http`); `toForm` seguido de `fromForm` devuelve el mismo servidor; `reaches`.
- **Aceptación:** tests en verde.
- **Verificación:** `npm --prefix ui run test -- mcp store`

### Tarea 2. La sección

- **Archivos:** crea `ui/src/McpSettings.tsx`; modifica `ui/src/Settings.tsx` y `ui/src/App.tsx`.
- **Pasos:** el componente, la sección y el comando.
- **Aceptación:** `typecheck` y Vitest pasan; ningún color literal.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Prueba de la ventana

- **Archivos:** crea `e2e/tests/mcp.spec.js`.
- **Pasos:**
  1. «un servidor local se da de alta y se apaga»: `openSettings(page, "mcp")`, añade `notas` con el comando `node servidor.js` y la variable `CLAVE=abc`; aparece una fila `mcp-server` con `notas` y «Claude, Codex y OpenCode»; su `Switch` lo apaga y, tras cerrar y abrir Ajustes, sigue apagado.
  2. «un nombre reservado o una dirección mala no se guardan»: `agentforge` muestra error; en Remoto, `ftp://x` muestra error; el diálogo sigue abierto.
  3. «el servidor llega al agente»: con `notas` activo, en una conversación envía `mcp` y la respuesta nombra `notas`.
- **Aceptación:** las tres pasan.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests\mcp.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-43` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Probar la conexión de un servidor o listar sus herramientas.
- Importar la configuración MCP que el usuario ya tenga en una CLI.
- Ocultar los valores al editarlos.
- Un catálogo de servidores.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Un comando con una ruta con espacios se parte mal | `splitCommand` debe respetar las comillas dobles |
| Editar un servidor pierde sus variables | `toForm` debe volcar los pares al `textarea` |
| El `Switch` parpadea | Espera al evento `mcp_servers_changed` para pintar el estado nuevo; no lo cambies en local antes |
| La prueba 3 no ve `notas` | La palabra `mcp` de `fake-agent` es de OC-42: si no existe, usa `args` como hicieron sus tests |

## Definición de hecho

- Los servidores se añaden, editan, apagan y borran en Ajustes → Servidores MCP.
- El formulario valida lo mismo que el núcleo y dice a qué CLIs llega cada servidor.
- `mcp.test.ts` y `mcp.spec.js` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-43` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-43: los servidores MCP se dan de alta, se editan y se apagan en Ajustes`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-43 de AgentForge V2: «Servidores MCP del usuario: Ajustes».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-43-mcp-usuario-ajustes.md

Antes de nada, abre docs/tracker.html y comprueba que estas tareas están en "hecha": OC-42. Si alguna no lo está, no empieces: dímelo y para.

Reglas:
- Sigue las tareas de fase-43-mcp-usuario-ajustes.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-43: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-43 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
