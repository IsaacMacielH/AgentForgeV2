# Fase 69. Dictado

| | |
|---|---|
| Tarea del tracker | `OC-69` |
| Función | Fila 38 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-69-dictado` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-69` |
| Depende de | Ninguna |
| Toca | ventana de Tauri (`af-app`), interfaz (`ui/`), prueba de ventana (Playwright) |

## Objetivo

Escribir hablando. El botón del micrófono del compositor graba hasta 60 segundos del micrófono predeterminado, transcribe en español con Whisper local y añade el texto al borrador, que se revisa y se envía a mano. Nada de audio ni de transcripción pasa por el núcleo, por los proveedores ni por la red. Es la otra mitad de la fila 38, portada de V1, que ya lo tenía probado.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `D:\Documentos\Proyectos\AgentForge\crates\agentforge-app\src\widgets\dictation.rs` | La máquina de estados, el trabajador con su canal y `poll` (V1, solo lectura) |
| `D:\Documentos\Proyectos\AgentForge\crates\agentforge-app\src\widgets\dictation\capture.rs` | Captura CPAL, 16 kHz mono, 60 s, WAV temporal |
| `D:\Documentos\Proyectos\AgentForge\crates\agentforge-app\src\widgets\dictation\whisper.rs` | `whisper-cli.exe` con la salida a un archivo temporal y plazo de 120 s |
| `D:\Documentos\Proyectos\AgentForge\scripts\install-dictation.ps1` | La descarga con SHA-256 de Whisper 1.9.2 y del modelo `ggml-base.bin` |
| `D:\Documentos\Proyectos\AgentForge\docs\plan\dictado.md` | Interacción, límites y verificación que se conservan |
| `crates/af-app/src/main.rs` | `WindowState`, `manage`, `generate_handler!` y el patrón de un comando con sustituto `e2e` |
| `crates/af-app/src/bridge.rs` | `data_dir()` |
| `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json` | El ACL de un comando nuevo |
| `crates/af-app/Cargo.toml` | Dependencias de la ventana; `tempfile` y `cpal` entran aquí |
| `ui/src/Composer.tsx` | El campo, `setText`, `attach`, la fila de botones y `blocked` |
| `ui/src/core.ts` | Dónde van las llamadas a `invoke` |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/dictation/` | El botón del micrófono con sus estados |
| `packages/web/server/lib/dictation/` | Transcribir con un modelo local y no enviar nada solo |
| `packages/docs/content/docs/voice.mdx` | Qué ve el usuario mientras dicta |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R9, R10, R11, R12.

**Portar de V1, con estos cambios:** desaparece `eframe`/`egui` (V1 repintaba la ventana; aquí el estado se consulta por comando), la carpeta del runtime pasa a `<datos>\dictado` y el sustituto de pruebas es una variable de entorno. Todo lo demás —la captura, el WAV, la llamada a Whisper, los errores tipados y los límites— se conserva.

**Archivos nuevos `crates/af-app/src/dictation.rs`, `dictation/capture.rs` y `dictation/whisper.rs`:**

```rust
/// Un fallo del dictado, con su mensaje para la interfaz.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub(crate) enum DictationError { Unsupported, MissingRuntime, NoMicrophone, PermissionDenied, Capture, NoSpeech, Transcription, Timeout, Cancelled }

/// Lo que la interfaz le pide al trabajador.
pub(crate) enum DictationControl { Finish, Cancel }
/// Lo que el trabajador confirma.
pub(crate) enum DictationEvent { Listening, Transcribing, Finished(Result<String, DictationError>) }

pub(crate) trait DictationBackend: Send + Sync {
    fn available(&self) -> bool;
    fn run(&self, controls: Receiver<DictationControl>, events: SyncSender<DictationEvent>);
}

pub(crate) struct LocalWhisper { directory: PathBuf }
pub(crate) struct Dictation { /* backend, job, state */ }

impl Dictation {
    pub(crate) fn new(directory: PathBuf) -> Self;
    pub(crate) fn start(&mut self) -> Result<(), DictationError>;
    pub(crate) fn finish(&mut self);
    pub(crate) fn cancel(&mut self);
    pub(crate) fn active(&self) -> bool;
    /// Recoge lo que haya pasado y devuelve el texto una sola vez.
    pub(crate) fn poll(&mut self) -> Option<String>;
    pub(crate) fn status(&self) -> (&'static str, Option<String>);
}
```

- `LocalWhisper::new` mira `AF_DICTATION_DIR` y, si no está, `<datos>\dictado`, donde `<datos>` es `bridge::data_dir()`. Ahí espera `whisper-cli.exe` y `ggml-base.bin`; si faltan, `MissingRuntime`.
- La captura y la transcripción son las de V1, copiadas a `capture.rs` y `whisper.rs` sin cambiar sus constantes ni sus mensajes: 16 kHz, mono, 16 bits, 60 s, dos hilos, 120 s de plazo, `-l es`, salida a un temporal que se borra antes de volver.
- En Windows, el proceso de Whisper se lanza con `creation_flags(0x0800_0000)` (sin consola), como en V1.
- `status()` devuelve el código (`"idle"`, `"starting"`, `"listening"`, `"stopping"`, `"transcribing"`, `"complete"`, `"cancelled"` o `"error"`) y, si el estado es de error, su mensaje.

**Estado de Tauri, en el mismo archivo:**

```rust
/// El dictado de esta ventana. El audio no sale de aquí.
pub(crate) struct Handle {
    inner: std::sync::Mutex<Inner>,
}
struct Inner {
    dictation: Dictation,
    /// El texto ya transcrito, hasta que el compositor lo recoja.
    text: Option<String>,
    error: Option<String>,
}
```

`Handle::new(data_dir)` crea el dictado. En una compilación con la feature `e2e` y `AF_E2E_DICTATION_TEXT` no vacía, el backend es uno fijo que simula los mismos eventos (120 ms hasta `Listening`, 120 ms hasta el texto) y respeta `Cancel`; sin esa variable, el backend real. `main.rs` hace `manage(dictation::Handle::new(...))`.

**Órdenes de Tauri** (en `dictation.rs`, todas con `#[tauri::command]`):

| Comando | Qué hace |
|---|---|
| `dictation_status` | Bloquea el mutex, llama a `poll`, guarda el texto que salga y devuelve `{ state, error? }` |
| `dictation_start` | Si ya hay uno activo, `Err("Ya hay un dictado en curso.")`; si no, `start()` y `Ok(())` |
| `dictation_stop` | Pide `finish()`, espera hasta 130 s (250 ms por vuelta, sin tener el mutex mientras duerme) a que `active()` sea falso y devuelve el texto recogido o el mensaje del error |
| `dictation_cancel` | `cancel()`, tira el texto y el error, y vuelve al momento |

`dictation_stop` es `async` y usa `tokio::time::sleep`; el resto son síncronas. Registra las cuatro en `main.rs`, en `build.rs` y en `capabilities/default.json` (`"allow-dictation-status"`, `"allow-dictation-start"`, `"allow-dictation-stop"`, `"allow-dictation-cancel"`), y amplía la frase de `description`. El `permissions/autogenerated/*.toml` que genere el build va en el commit.

**Script `scripts/install-dictation.ps1`:** copia el de V1 y cambia solo el destino por defecto a `(Join-Path $env:LOCALAPPDATA 'AgentForgeV2\dictado')`; conserva las dos URL, los dos SHA-256 y el parámetro `-Destination`. Su cabecera dice que es opcional y que no modifica Windows ni los proveedores.

**`crates/af-app/Cargo.toml`:** `cpal = { workspace = true }` y `tempfile = { workspace = true }`; en `Cargo.toml` del workspace, `cpal = { version = "=0.18.2", default-features = false }`. Ninguna otra dependencia nueva.

**Interfaz. Archivo nuevo `ui/src/dictation.ts`:**

```ts
export type DictationState = "idle" | "starting" | "listening" | "stopping" | "transcribing" | "complete" | "cancelled" | "error";
export type DictationStatus = { state: DictationState; error?: string };

export function isActive(state: DictationState): boolean;
export function dictationLabel(state: DictationState): string;
/** Junta el borrador y lo dictado: con espacio en medio, sin duplicar el espacio. */
export function mergeDictation(draft: string, text: string): string;
export async function dictationStatus(): Promise<DictationStatus>;
export async function dictationStart(): Promise<void>;
export async function dictationStop(): Promise<string>;
export async function dictationCancel(): Promise<void>;
```

`dictationLabel`: `"Dictar"`, `"Escuchando"`, `"Deteniendo"`, `"Transcribiendo"`, `"Dictar"` para el resto. Las cuatro funciones llaman a `invoke("dictation_…")`; `dictationStop` propaga el mensaje de error tal cual.

**Cambios en `Composer`:**

1. Estado `dictation: DictationState = "idle"` y `dictationError: string | null`.
2. Un `useEffect` con `setInterval` de 250 ms mientras `isActive(dictation)`: llama a `dictationStatus()`, copia el estado y, si es `"error"`, guarda el mensaje. Al desmontar, `void dictationCancel()` y limpia el intervalo.
3. Botón `IconButton` `data-testid="dictate"` con `IconMic`, a la derecha de «Añadir archivos», `disabled={disabled || locked || running}` y `label={dictationLabel(dictation)}`:
   - En `idle`, `complete`, `cancelled` o `error`: `dictationStart()` y estado `"starting"`.
   - En `starting`, `listening` o `stopping`: `dictationStop()`; al resolver, `setText((t) => mergeDictation(t, text))`, estado `"idle"`, `input.current?.focus()`; al rechazar, `dictationError` y estado `"error"`.
   - En `transcribing`: deshabilitado.
4. Mientras `isActive(dictation)`, un `IconButton` `data-testid="dictate-cancel"` con `IconClose` y `label="Cancelar el dictado"` que llama a `dictationCancel()`.
5. `blocked` para enviar incluye `isActive(dictation)`: no se manda mientras se graba o transcribe. El texto dictado **nunca** envía solo.
6. Si `dictationError`, un `p role="alert" data-testid="dictation-error"` bajo el campo, con el mensaje tal cual.
7. El botón redondo de enviar, cuando el campo está vacío, ya muestra `IconMic` como adorno; no cambia.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-69 -b task/OC-69-dictado main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-69
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-69` en `en_curso`, con `"rama": "task/OC-69-dictado"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-69: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. El runtime y el script

- **Archivos:** `Cargo.toml`, `crates/af-app/Cargo.toml`, `scripts/install-dictation.ps1`, `crates/af-app/src/dictation/whisper.rs`, `crates/af-app/src/dictation/capture.rs`.
- **Pasos:** añade `cpal` y `tempfile`; copia los dos módulos de V1 adaptando solo el nombre del módulo y la carpeta del runtime; copia el script y cambia su destino. Documenta en la cabecera de `dictation.rs` que el audio y el texto son temporales y no se registran.
- **Aceptación:** `cargo build -p af-app` compila; los tests de V1 que no necesitan micrófono (el WAV se cierra antes de Whisper y el remuestreo) se copian y pasan.
- **Verificación:** `cargo test -p af-app` y `cargo clippy -p af-app --all-targets -- -D warnings`

### Tarea 2. Los comandos de la ventana

- **Archivos:** `crates/af-app/src/dictation.rs`, `crates/af-app/src/main.rs`, `crates/af-app/build.rs`, `crates/af-app/capabilities/default.json`.
- **Pasos:** escribe `Dictation`, `Handle` y los cuatro comandos; el sustituto `e2e`; regístralos en los tres sitios del ACL.
- **Aceptación:** `cargo build -p af-app` compila; el build genera los cuatro `permissions/autogenerated/`; con `AF_E2E_DICTATION_TEXT` (feature `e2e`) los comandos responden sin micrófono.
- **Verificación:** `cargo build -p af-app` y `cargo build -p af-app --features e2e`

### Tarea 3. El compositor y los ajustes

- **Archivos:** `ui/src/core.ts`, `ui/src/dictation.ts`, `ui/src/dictation.test.ts`, `ui/src/Composer.tsx`, `ui/src/icons/index.tsx` (si falta algún icono).
- **Pasos:** los envoltorios de `invoke`, la lógica pura con sus tests, y los puntos 1 a 6 de «Cambios en `Composer`».
- **Aceptación:** `dictationLabel` e `isActive` cubren todos los estados; `mergeDictation` no duplica espacios ni pierde el borrador; `npm --prefix ui run typecheck` y `npm --prefix ui run test` pasan.
- **Verificación:** `npm --prefix ui run test -- dictation` y `npm --prefix ui run typecheck`

### Tarea 4. La prueba de la ventana

- **Archivos:** crea `e2e/tests/dictado.spec.js`.
- **Pasos:** con `AF_E2E_DICTATION_TEXT` puesto en `process.env` antes de crear el `Entorno` (el arnés ya copia `process.env`):
  1. `un_dictado_llega_al_borrador_y_no_se_envia_solo`: abre una conversación, pulsa `dictate`, espera «Escuchando», vuelve a pulsar (`dictate`) y espera que el campo tenga «texto dictado»; comprueba que no hay ningún `message-user` nuevo; pulsa `send` y comprueba que el mensaje aparece.
  2. `cancelar_conserva_el_borrador`: escribe «hola», dicta, espera «Escuchando», pulsa `dictate-cancel`, y el campo sigue con «hola» y sin error.
- **Aceptación:** los dos pasan con `powershell -File e2e\compilar.ps1` y `npx --no-install playwright test tests/dictado.spec.js`.
- **Verificación:** `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test tests/dictado.spec.js`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p af-app --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p af-app`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-69` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
     - `powershell -File e2e\compilar.ps1` y, en `e2e/`, `npx --no-install playwright test` con el archivo de esta fase: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-69` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- La lectura en voz alta (OC-68).
- Mandar el audio a un servicio de red o a una CLI: Whisper es local.
- Instalar Whisper desde la app: lo hace el script, a mano y con permiso del dueño.
- Elegir micrófono: se usa el predeterminado de Windows.
- Transcribir en otro idioma que no sea español.
- Guardar el audio o el texto en la base, en el registro o en la conversación.
- Dictar en macOS o Linux (la captura es WASAPI): el botón queda deshabilitado con su explicación.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `whisper-cli.exe` no arranca desde la app | Falta el runtime: `MissingRuntime`. El mensaje dice ejecutar `scripts/install-dictation.ps1`, y no se transcribe nada |
| Whisper falla al leer el WAV | El archivo sigue abierto para escritura. Cierra el `NamedTempFile` con `into_temp_path()` antes de lanzar el proceso, como V1 |
| El botón se queda en «Escuchando» para siempre | Nadie llama a `poll`: `dictation_status` es quien mueve la máquina de estados, y el intervalo del compositor debe seguir mientras `isActive` |
| `dictation_stop` bloquea la ventana | Se quedó el mutex tomado durante la espera. Suéltalo antes de dormir y vuelve a tomarlo en cada vuelta |
| El primer dictado funciona y el segundo no | `Dictation::start` no limpió el trabajo anterior: un `Job` vivo no se puede reemplazar. Llama a `cancel`/`poll` antes, o rechaza con «Ya hay un dictado en curso» |
| La prueba de la ventana dicta con el micrófono real | `AF_E2E_DICTATION_TEXT` no llegó al proceso de la ventana, o la compilación es `af-app-plain.exe`. Tiene que ser la de la feature `e2e` |
| El texto se envía solo | `blocked` no incluye `isActive(dictation)`, o `dictationStop` llamó a `submit` |

## Definición de hecho

- El botón del micrófono graba, transcribe en español y añade el texto al borrador, sin enviarlo.
- Durante la grabación y la transcripción, Enviar está bloqueado y se ve «Escuchando» o «Transcribiendo».
- Cancelar descarta la grabación y conserva el borrador.
- Sin el runtime, sin micrófono o sin permiso, se ve un mensaje claro y accionable, y nada se rompe.
- La prueba de la ventana pasa con el sustituto, sin micrófono ni red.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-69` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-69: el compositor dicta con el micrófono y Whisper local, añade el texto al borrador y nunca envía solo`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-69` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-69: el compositor dicta con el micrófono y Whisper local, añade el texto al borrador y nunca envía solo`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-69 de AgentForge V2: «Dictado».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-69-dictado.md

Reglas:
- Sigue las tareas de fase-69-dictado.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-69: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-69 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
