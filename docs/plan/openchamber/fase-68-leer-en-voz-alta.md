# Fase 68. Lectura en voz alta

| | |
|---|---|
| Tarea del tracker | `OC-68` |
| Función | Fila 38 de `docs/research/openchamber-propuesta.md` (Opcional) |
| Rama y worktree | `task/OC-68-leer-en-voz-alta` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-68` |
| Depende de | Ninguna |
| Toca | interfaz (`ui/`) |

## Objetivo

Que una respuesta se pueda escuchar en vez de leerla: un botón en el pie de cada respuesta la lee con las voces que Windows ya tiene instaladas, sin red y sin gastar cuota de ninguna CLI. La voz y la velocidad se eligen en Ajustes. Es la mitad de la fila 38; el dictado es OC-69.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `ui/src/Transcript.tsx` | `TurnFooter` (el pie bajo cada respuesta, con «Copiar la respuesta»), `CopyButton` y el tipo `TurnEnd` |
| `ui/src/markdown.ts` | `splitBlocks` y `IncrementalMarkdown`: lo que hay que limpiar antes de hablar |
| `ui/src/Settings.tsx` | `SECTIONS`, `Group`, `Row`, `Segmented`, `Switch` y la sección `apariencia` como modelo |
| `ui/src/prefs.ts` | El patrón de un ajuste de ventana: `localStorage` con clave `af.…`, `useSyncExternalStore` y aviso a quien lo mira |
| `ui/src/icons/index.tsx`, `ui/scripts/icons.mjs` | Cómo se declara un icono y que el archivo generado no se edita a mano |
| `docs/design-system.md` | Tipografía, botones del pie del turno y textos |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/components/dictation/` | El botón de voz del compositor y el de leer una respuesta |
| `packages/web/server/lib/tts/` | Elegir voz y velocidad, y trocear el texto |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R10, R11.

**Archivo nuevo `ui/src/speech.ts`**, lógica pura salvo el almacenamiento y la síntesis:

```ts
/** Lo que se lee de un Markdown: sin bloques de código, sin marcas y sin imágenes. */
export function speakable(markdown: string): string;

/** Trozos de hasta `max` caracteres (200 por omisión), cortando en fin de frase. */
export function phrases(text: string, max?: number): string[];

/** La voz y la velocidad elegidas. */
export type SpeechPrefs = { voice: string | null; rate: number };

export const DEFAULT_SPEECH: SpeechPrefs = { voice: null, rate: 1 };
/** Lee y valida `af.voz`; lo que no vale cae a `DEFAULT_SPEECH`. */
export function loadSpeech(): SpeechPrefs;
export function saveSpeech(prefs: SpeechPrefs): void;
export function useSpeechPrefs(): SpeechPrefs;

/** Las voces del sistema. Vacío si WebView2 no trae ninguna. */
export function voices(): SpeechSynthesisVoice[];
/** Si esta ventana puede hablar. */
export function canSpeak(): boolean;
/** Lee `text` como la respuesta `id`. Cancela lo que estuviera sonando. */
export function speak(id: string, text: string): SpeakResult;
/** Detiene la lectura en curso. */
export function stopSpeaking(): void;
/** La respuesta que suena, o `null`. */
export function useSpeaking(): string | null;

export type SpeakResult = "leyendo" | "sin-voces" | "vacio" | "recortado";
```

**Reglas de `speakable`.** Se aplican en este orden, sobre el texto entero:

1. Un bloque cercado por tres acentos graves o tres virgulillas se **quita entero**, con sus líneas de cierre.
2. Una imagen `![texto](url)` se quita entera; un enlace `[texto](url)` deja solo `texto`.
3. El código en línea pierde los acentos graves y conserva lo de dentro.
4. Los encabezados pierden `#{1,6}` y el espacio que los sigue.
5. Las citas pierden `>` y el espacio que lo sigue.
6. Una lista pierde `- `, `* `, `+ ` o `1. ` al principio de cada línea.
7. Una tabla cambia cada `|` por ` · ` y se quita la línea de guiones y dos puntos (`|---|---|`).
8. Se quitan `**`, `__`, `~~`, `*` y `_` sueltos, y las etiquetas HTML (`<`…`>` de hasta 200 caracteres).
9. Los espacios y saltos se juntan en uno solo y se recorta el resultado.

**Reglas de `phrases`:**

1. Parte en frases después de `.`, `!`, `?` o `…` seguidos de espacio o del final, y después de `;` y `:` seguidos de espacio. El signo se queda en su frase.
2. Una frase de más de `max` caracteres se parte por el último espacio que quepa; si no hay ninguno, se corta en `max` caracteres contados como puntos de código (no se rompe un emoji).
3. Las frases se van acumulando en un trozo mientras quepan con un espacio entre ellas; al pasar, empieza otro.
4. No devuelve trozos vacíos ni con solo espacios.

**`speak`:**

1. `canSpeak()` es falso si no existe `window.speechSynthesis` o si `voices()` devuelve una lista vacía; en ese caso devuelve `"sin-voces"` y no toca nada.
2. `const texto = speakable(raw)`; si queda vacío, devuelve `"vacio"`.
3. Si `texto` pasa de `MAX_SPEECH_CHARS = 20_000`, se queda con sus primeros 20 000 caracteres (sin partir una frase a la mitad: baja hasta el último `.` o `?` que quepa y, si no hay, corta ahí) y el resultado final es `"recortado"`; la lectura ocurre igual.
4. Cancela lo que sonara (`speechSynthesis.cancel()`), guarda `id` como el que suena y encola un `SpeechSynthesisUtterance` por trozo de `phrases(texto)`. A todos les pone `lang = "es-ES"`, `voice` y `rate`.
5. La voz: la de `voiceURI === prefs.voice`; si no está, la primera con `lang` que empiece por `es`; si no, la predeterminada. La velocidad se limita a `0.5..=2`.
6. Al terminar el último trozo, al fallar cualquiera (`onerror`) o al cancelar, el estado vuelve a `null`. Solo hay una lectura a la vez.
7. `useSpeaking` avisa a la interfaz con `useSyncExternalStore`, como `prefs.ts`.

**Cambios en `ui/src/Transcript.tsx`:**

1. `TurnFooter` recibe también `id: string` (la clave de la fila del mensaje). En `Transcript`, donde se pinta, pásale `row.key`.
2. Antes de `CopyButton`, si `end.text` no está vacío, pinta `SpeechButton`:

   ```tsx
   function SpeechButton({ id, text }: { id: string; text: string }) {
     const speaking = useSpeaking();
     const toast = useToast();
     const on = speaking === id;
     return (
       <IconButton
         data-testid="speak-answer"
         label={on ? "Detener la lectura" : "Leer en voz alta"}
         size={24}
         tone="muted"
         onClick={() => {
           if (on) {
             stopSpeaking();
             return;
           }
           const result = speak(id, text);
           if (result === "sin-voces") toast({ title: "Windows no tiene voces instaladas: añádelas en Configuración → Hora e idioma → Voz." });
           if (result === "recortado") toast({ title: "La respuesta es muy larga: se lee el principio." });
         }}
       >
         {on ? <IconStop /> : <IconVolumeUp />}
       </IconButton>
     );
   }
   ```

   El pie ya aparece al pasar el ratón o con el foco; el botón hereda ese comportamiento. Con `prefers-reduced-motion` no cambia nada: no hay animación.

**Cambios en Ajustes:**

1. `SettingsSection` gana `"voz"`. En `SECTIONS`, después de `apariencia`: `{ id: "voz", label: "Voz", description: "Cómo se leen en voz alta las respuestas." }`.
2. Sección nueva, con un solo `Group title="Lectura en voz alta"` y tres `Row`:
   - **Voz**: `Select` con `data-testid="settings-voice"`; la primera opción es `{ value: "", label: "Predeterminada" }` y luego una por voz, `label` = `` `${v.name} (${v.lang})` `` y `value` = `v.voiceURI`. Si no hay voces, el control está deshabilitado y la descripción dice: «Windows no tiene voces instaladas. Añádelas en Configuración → Hora e idioma → Voz.»
   - **Velocidad**: `Segmented<"0.75" | "1" | "1.25" | "1.5">` con `data-testid="settings-rate"` y las opciones `0,75×`, `1×`, `1,25×` y `1,5×`; al cambiar, `saveSpeech({ ...prefs, rate: Number(value) })`.
   - **Probar**: `Button variant="secondary"` «Leer una muestra» (`data-testid="settings-speak-sample"`) que llama a `speak("muestra", "Así se leerán las respuestas de tus agentes.")`; si devuelve `"sin-voces"`, el mismo aviso que en el transcript.
3. Las voces pueden llegar después de montar la sección: un `useEffect` escucha `voiceschanged` en `speechSynthesis` y fuerza un render (`setVersion`). Sin `speechSynthesis`, no se suscribe.
4. `ui/scripts/icons.mjs`: añade `VolumeUp: "volume_up"` y ejecuta `node ui/scripts/icons.mjs`; confirma el `ui/src/icons/index.tsx` generado. `IconStop` ya existe.

**Textos:** «Leer en voz alta», «Detener la lectura», «Voz», «Velocidad», «Predeterminada». Sin punto final en los botones.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-68 -b task/OC-68-leer-en-voz-alta main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-68
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-68` en `en_curso`, con `"rama": "task/OC-68-leer-en-voz-alta"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-68: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 1. El texto hablable

- **Archivos:** crea `ui/src/speech.ts` y `ui/src/speech.test.ts`.
- **Pasos:** escribe `speakable`, `phrases`, `loadSpeech`, `saveSpeech` y los tipos, con la síntesis y el almacén de `useSpeaking` en el mismo archivo. `speak`, `stopSpeaking`, `canSpeak` y `voices` no se prueban en Vitest (no hay `speechSynthesis`): guárdalos detrás de `typeof window !== "undefined" && "speechSynthesis" in window`.
- **Aceptación:** los tests cubren: un bloque de código no se lee pero el texto de al lado sí; `[texto](url)` deja `texto`; `![imagen](url)` no deja nada; encabezados, citas y listas pierden sus marcas; una tabla cambia los pipes por ` · `; `**negrita**` queda en `negrita`; una frase de 250 caracteres se parte en trozos de 200 como mucho; una frase con un espacio en el punto 200 se parte por ese espacio; un emoji no se rompe; `phrases("")` devuelve `[]`; `loadSpeech` con JSON inválido devuelve `DEFAULT_SPEECH`; una velocidad fuera de rango se limita.
- **Verificación:** `npm --prefix ui run test -- speech`

### Tarea 2. El botón del transcript

- **Archivos:** `ui/src/Transcript.tsx`, `ui/src/icons/index.tsx` (generado), `ui/scripts/icons.mjs`.
- **Pasos:** añade el icono `VolumeUp`, el componente `SpeechButton` y el `id` de `TurnFooter`. Importa `useSpeaking`, `speak`, `stopSpeaking` y `useToast`.
- **Aceptación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test` pasan; con una respuesta terminada, el pie muestra el botón con nombre «Leer en voz alta» y, al pulsarlo, cambia a «Detener la lectura».
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea 3. Ajustes → Voz

- **Archivos:** `ui/src/Settings.tsx`.
- **Pasos:** añade la sección y sus tres filas con las reglas de arriba. Reutiliza `Group`, `Row`, `Select`, `Segmented` y `Button`. La sección se abre también con `setSettings("voz")` desde cualquier sitio (el tipo ya lo permite).
- **Aceptación:** la sección se ve, la voz elegida y la velocidad sobreviven a cerrar y abrir Ajustes, y sin voces el control está deshabilitado con su explicación.
- **Verificación:** `npm --prefix ui run typecheck` y `npm --prefix ui run test`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-68` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-68` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- El dictado (OC-69).
- Leer solo un fragmento seleccionado, o seguir la lectura resaltando el texto.
- Voces de red, servicios de texto a voz o clonación de voz.
- Descargar o instalar voces de Windows: si faltan, se dice y lo resuelve el dueño.
- Leer los pasos de actividad, las tarjetas de permisos o los mensajes del usuario: solo la respuesta de cada turno.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| `speechSynthesis is not defined` en Vitest | Se tocó `window` al importar el módulo. Todo lo de síntesis va dentro de funciones y con la guarda |
| El botón dice «sin voces» en una máquina que sí las tiene | Las voces llegan tarde: `getVoices()` devuelve vacío hasta el evento `voiceschanged`. `canSpeak` debe volver a mirar en cada llamada, no una vez al arrancar |
| Se lee el código de un bloque | `speakable` quitó las líneas del cercado pero no el contenido: quita el bloque entero, de la línea de apertura a la de cierre |
| Al pulsar dos veces sigue sonando | Falta `speechSynthesis.cancel()` al empezar, o el `onend` de la lectura anterior limpia el estado de la nueva. Cancela y guarda el id antes de encolar |
| Un trozo de 200 caracteres corta una palabra | Se cortó en `max` sin buscar el último espacio |
| «Detener» no aparece | `useSpeaking()` devuelve el id de la fila, y `TurnFooter` recibió otro: usa `row.key` |

## Definición de hecho

- El pie de cada respuesta ofrece «Leer en voz alta» y, mientras suena, «Detener la lectura».
- Se lee sin red, con las voces de Windows, y el texto hablado no incluye bloques de código ni marcas de Markdown.
- Ajustes → Voz elige voz y velocidad, y se recuerda en esta ventana.
- Sin voces instaladas, se dice dónde añadirlas y no se rompe nada.
- `npm --prefix ui run typecheck` y `npm --prefix ui run test` pasan.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-68` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-68: cada respuesta se puede leer en voz alta con las voces de Windows, y en Ajustes se eligen la voz y la velocidad`
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-68` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-68: cada respuesta se puede leer en voz alta con las voces de Windows, y en Ajustes se eligen la voz y la velocidad`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-68 de AgentForge V2: «Lectura en voz alta».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-68-leer-en-voz-alta.md

Reglas:
- Sigue las tareas de fase-68-leer-en-voz-alta.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-68: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-68 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
