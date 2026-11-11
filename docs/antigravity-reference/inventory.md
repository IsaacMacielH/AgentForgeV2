# Inventario de pantallas y flujos

Fuente: DOM y capturas de la instancia en vivo, salvo donde se indica. Las medidas son px CSS con la ventana a 1536 × 816.

## 1. Estructura de la ventana

```
┌ Barra de menús (35 px, fondo --sidebar) ──────────────────────────────────┐
│ Antigravity  Workspace  View  Window                                      │
├ Franja de herramientas (40 px) ───────────────────────────────────────────┤
│ [logo] [barra] [←] [→] [buscar]   Proyecto / Conversación  [⋮][▤] pestañas… [⛶][▯] │
├──────────────┬────────────────────────────────────┬───────────────────────┤
│ Barra        │ Tarjeta de contenido               │ Panel lateral         │
│ lateral      │ (radio 12, fondo --background,     │ (pestañas: Review,    │
│ 275 px       │  borde de 0,5 px, 8 px de margen)  │  archivo, terminal,   │
│              │                                    │  navegador, extensión)│
└──────────────┴────────────────────────────────────┴───────────────────────┘
```

- El lienzo exterior usa `--shell` (`#111114`). El contenido vive en una tarjeta insertada con `--background` (`#070708`), radio 12 px, 8 px de separación abajo y a la derecha, y un filo interior de 0,5 px (`--card-edge`).
- La barra lateral mide 275 px (`min(275px, max(0px, 100vw - 309px))`). Se pliega con `Ctrl+B` (captura `25`).
- El panel lateral se acopla a la derecha de la tarjeta. Al acoplarse, las dos tarjetas pierden el radio en el lado compartido.
- No hay panel inferior: la terminal abre como pestaña del panel lateral.

## 2. Barra de menús

Cuatro botones de 28 px de alto, píldora, texto 14/20 peso 450 en `--muted-foreground`. Cada uno abre un menú en el DOM (capturas `02` a `05`).

| Menú | Entradas |
|---|---|
| Antigravity | Version 2.31.0 · Check for Updates |
| Workspace | New Conversation `Ctrl+N` · Create Project · Command Palette `Ctrl+Shift+P` |
| View | Zoom In · Zoom Out · Reset Zoom |
| Window | Minimize · Maximize · Close |

El menú nativo (`dist/menu.js` del asar) añade: New Window `Ctrl+Shift+N`, Docs, Connect to WSL y Reopen Locally.

## 3. Franja de herramientas

Izquierda, sobre la barra lateral: logo (abre conversación nueva), Toggle Sidebar, Go Back, Go Forward y Search Conversations. Botones de icono de 28 px.

Centro: miga `Proyecto / Conversación`.

Derecha, por vista:

| Vista | Botones |
|---|---|
| Inicio | More actions (⋮) |
| Conversación | More actions · Toggle Overview Panel · pestañas del panel lateral · `+` · Maximize Pane · Toggle Side Panel |

## 4. Barra lateral

De arriba abajo (capturas `01`, `09`):

1. **New Conversation**: fila de 32 px con fondo `--sidebar-secondary` y borde de 1 px.
2. **Automations** (`Ctrl+U`) y **Customizations**: filas de 32 px, texto en `--secondary-foreground`.
3. Cabecera **Projects** (12/16, peso 450, plegable) con dos botones de 20 px: Display Options y Create New Project.
4. Lista de proyectos. Cada proyecto: fila de 32 px con icono de carpeta, emoji y nombre. Al pasar el ratón aparecen Project options y New Conversation in Project.
5. Conversaciones del proyecto: filas de 32 px con 30 px de sangría, título truncado y antigüedad a la derecha (`1d`, `27d`, `1mo`, 12/16 al 60 %). Al pasar el ratón la antigüedad cede su sitio a Archive, Pin y More options (24 px). La fila activa usa `--onyx-selected`.
6. **See all (N)** al final de cada proyecto.
7. **Settings** abajo, fijo.

Menús:

- **Display Options** (captura `06`): Group By (Project, Status, None) · Sort Conversations (Last Updated, Last Prompt, Custom Order) · Sort Projects (Custom Order, Last Updated, Last Prompt) · Filter (Last 7 days, Automations, Plugins) · Display (Subtitles, Worktree) · Auto Pin · Archived Only · Mark All as Read.
- **Project options** (`07`): Copy Project Name · Project Settings · Show in File Explorer · Delete Project.
- **More options de conversación** (`08`, `67`): Rename · Pin `Alt+Shift+P` · Mark Unread · Copy ▸ · Split ▸ (Split Right `Ctrl+D`, Split Down `Ctrl+Shift+D`, Replace with New) · Archive `Ctrl+Alt+A` · Delete.

## 5. Inicio (conversación nueva)

Captura `01`. Marca atenuada de 64 px (opacidad 0,15 con máscara de degradado), saludo «Hey {nombre}, what should we build today?» en 24/32 y, abajo, el compositor de 768 px.

## 6. Compositor

Capturas `01`, `22`, `23`. Dos capas:

- **Marco** (`.surface-composer`): radio 21 px, fondo `--onyx-frame`, relleno de 1 px. Lleva arriba una franja de 36 px con el selector de proyecto y el de entorno. La franja solo aparece en la conversación nueva.
- **Tarjeta** (`.surface-composer-card`): radio 20 px, fondo `--onyx-raised`, relleno de 4 px. Contiene el campo (mínimo 40 px, máximo 300 px, texto 14/24) y una fila de controles de 28 px.

Fila de controles: Add context (`+`) · selector de modelo («Gemini 3.8 Flash High ⌃», 12/16) · espacio · selector de permisos («🔒 Default ⌃») · Record voice memo · botón redondo de 28 px. El botón redondo es blanco con el icono de voz si el campo está vacío y azul `--primary` con flecha (Send message) si hay texto.

Marcador del campo: «Ask anything, @ to mention, / for actions».

Desplegables:

| Disparador | Contenido | Captura |
|---|---|---|
| Selector de proyecto | Recent (proyectos) · This Computer · New Project · No Project | `15` |
| Selector de entorno | Local Checkout (con descripción) · New Worktree · carpetas | `16` |
| Add context | Files · Folder · Mentions · Actions · Browser | `17` |
| Modelo | Título «Model», modelos con esfuerzo y etiquetas (Notice, Unavailable), marca en el activo · View Usage ▸ (límites semanal y de 5 h) · Main Agent ▸ (subagentes) | `18`, `63`, `64` |
| Permisos | «Local Permissions»: Request Review · Default · Auto · Turbo, cada uno con descripción | `19` |
| `/` | Lista de acciones y skills con descripción y origen | `20` |
| `@` | Browse (Rules, Conversation) · Plugins | `21` |

## 7. Conversación

Capturas `40`, `52` a `58`. Columna de 768 px (`--max-conversation-width: 48rem`).

- **Mensaje del usuario**: globo a la derecha, hasta el 80 %, radio 20 px, fondo `--card`, relleno 8 × 12, texto 14/20. Al pasar el ratón: antigüedad («1d ago»), Copy y Undo to this point.
- **Respuesta**: sin globo, texto 14/22,75 con 8 px de margen lateral.
- **«Worked for 24s»**: fila plegable de 32 px en `--muted-foreground` con chevron de 14 px.
- **Grupo de herramientas** («Explored file, ran commands»): fila de 32 px con 12 px de sangría. Dentro, pasos «Ran …» y «Analyzed archivo #L1-50». Un escudo marca lo ejecutado en el sandbox.
- **Paso desplegado** (`58`): cabecera en mono 12/16 con `$`, ruta y comando, botón Copy command y salida de 400 px como máximo.
- **Markdown**: `h1` 20/28 peso 550 · listas con 16 px de sangría · `strong` peso 490 · código en línea 12,6 px con fondo `--muted` y radio 4 · menciones de archivo como píldora con icono de tipo · tabla con borde redondeado, cabecera sombreada y botón Table options · bloque de código con cabecera (lenguaje, At mention code block, Copy code) · cita con barra a la izquierda · enlaces en `--link` con icono de salida.
- **Pie de la respuesta**: antigüedad, Copy, Good response y Bad response (24 px).
- **Navegador de turnos**: puntos a la izquierda de la tarjeta, uno por turno.
- **Scroll to Bottom**: botón redondo de 32 px sobre el compositor.
- **More actions** (`41`): Rename · Pin · Archive · Remote Control · Split · Copy · Extensions ▸.

## 8. Panel de resumen (Overview)

Captura `42`. Tarjeta flotante arriba a la derecha (`Ctrl+Alt+O`): Review · Files · Terminal · Extensions ▸.

## 9. Panel lateral

`Ctrl+Shift+B`. Pestañas en la franja de herramientas; cada una con icono, título y cierre al pasar el ratón.

| Pestaña | Contenido | Captura |
|---|---|---|
| Nueva pestaña | Campo «Search or enter a URL» · Review · Open File · Terminal · Browser · Extensions ▸ · Customize Sections | `43` |
| Review | Selector «Uncommitted» · botón partido Push · More actions · Search · lista «Staged Changes» y «Changes» · vacío: «No changes to review» | `48` |
| Terminal | Cabecera con el nombre del shell · xterm con fuente mono de 13 px · lista «Terminals» a la derecha | `45`, `56` |
| Browser | Back · Forward · Reload · caja de URL en píldora con indicador de seguridad · Downloads · Add screenshot to conversation · Open in external browser | `46` |
| Open File | Abre el selector rápido en modo Files | `47` |

Maximize Pane (`Ctrl+Shift+M`) extiende el panel a todo el ancho (`49`).

## 10. Selector rápido

Capturas `14`, `24`, `47`. Un solo componente de 640 px con cuatro modos elegidos por un botón de prefijo:

| Modo | Atajo | Marcador |
|---|---|---|
| Conversations | `Ctrl+K` | Search for conversations… |
| Files | `Ctrl+P` | Search for files in the project… |
| Commands | `Ctrl+Shift+P` | Search for commands… |

Filas de 32 px con radio 8. Las conversaciones muestran título, proyecto y antigüedad. Los comandos muestran icono, nombre y atajo. Vacío: «No results found».

## 11. Ajustes

Captura `28`. Modal de 1024 × 653 (máximo 80 % del alto), radio 24 px, con navegación a la izquierda de 240 px y botón de cierre arriba a la derecha.

| Sección | Contenido | Captura |
|---|---|---|
| General | Interface Layout (dos tarjetas de radio) · Global Permissions (Permission Preset, Tool Permissions, Network Access Rules) · Agent Behavior (Plan Review Policy) · Execution (Queued Messages) · Voice mode | `28` |
| Application | Prevent Sleep · Keep In Menu Bar · Remote Control · Notification Settings · WSL · Version | `29` |
| Appearance | Conversation Steps (Default, Verbose) · Theme (System, Light, Dark) · Contrast (Default, Strong) · Font (Google Sans, System UI, Inter) · Font Size · Preset · Background, Foreground, Accent · Code Preview | `30`, `37`, `38` |
| Shortcuts | Buscador y lista editable por grupos | `31`, `59` |
| Notifications | Enable Notifications · Enable Sounds · Volume | `32` |
| Models | Plan · AI Credit Overages · límites por familia de modelos | `33` |
| Browser | Open Links In · Download Location · Browsing History · JavaScript Execution Policy · Actuation Rules | `34` |
| Proyecto | Folders · uso de tokens de Customizations · Skills | `36` |
| Conversations | Lo mismo para conversaciones sin proyecto | `35` |

Al pie de la navegación: Give Feedback y la cuenta.

Controles: interruptor de 44 × 24 · grupo segmentado en píldora con fondo hundido · desplegable en píldora de 28 px · campo de color con muestra de 16 px · filas agrupadas en tarjetas con separadores.

## 12. Automations y Customizations

- **Automations** (`26`): título, botones Create with Prompt y New, y vacío «No automations yet».
- **Customizations** (`27`): pestañas Marketplace e Installed, buscador, carrusel destacado y rejilla de tarjetas por categoría.

AgentForge no tiene equivalentes. Se listan por completitud.

## 13. Información flotante y avisos

- **Tooltip**: píldora de radio 16 con el nombre y el atajo en tono tenue (`42`, `60`).
- **Toasts**: región «Notifications» fija abajo a la derecha, 384 px de ancho, apilada (CSS, sin captura).
- **Barras de desplazamiento**: superpuestas, pulgar de 6 px en `rgba(128,128,128,0.38)`.

## 14. Flujos

| Flujo | Pasos |
|---|---|
| Conversación nueva | `Ctrl+N` o New Conversation → elegir proyecto y entorno en el marco → escribir → enviar |
| Cambiar de conversación | Clic en la barra lateral, `Ctrl+K`, o `Alt+↑` y `Alt+↓` |
| Abrir herramienta | `Ctrl+Shift+B` → elegir Review, Terminal o Browser, o `Ctrl+J` para la terminal |
| Revisar cambios | Pestaña Review → Uncommitted → Push |
| Ajustar permisos | Selector de permisos del compositor, o Settings → General |
| Cambiar tema | Settings → Appearance, o el comando «Toggle Between Light/Dark Themes» |
