# Diseño de la interfaz

Documento vivo del diseño de AgentForge. Última revisión: **2026-11-12** (AG-7, fase 6 del rediseño).

| Fecha | Qué cambió |
|---|---|
| 2026-10-31 | El dueño aprueba el diseño de H0: grafito, ámbar, Inter y JetBrains Mono (`*.dc.html`). |
| 2026-11-10 | El chat se acerca a Antigravity 2.31 con una paleta propia dentro de `.chat`. |
| 2026-11-11 | El dueño aprueba el rediseño completo según Antigravity 2.31 (`docs/antigravity-reference/plan.md`). Cambian D2, D7 y D8. La fase 1 sustituye la paleta grafito y la de `.chat` por una sola, con las fuentes de la referencia. |
| 2026-11-11 | Fase 2: lienzo `--shell` con la tarjeta insertada, franja de herramientas, barra lateral de 275 px redimensionable y asomada, divisores y barras superpuestas, e iconos Material Symbols. |
| 2026-11-11 | Fase 3: componentes base en `ui/src/ui/` con sus estados, teclado y foco; los botones de la franja dicen su nombre y su atajo en un tooltip. |
| 2026-11-11 | Fase 4.1: inicio con marca, saludo y brillo; el compositor lleva arriba, en el marco, el proyecto, las carpetas y la forma de trabajo, y sus selectores son píldoras. Cambia D4. |
| 2026-11-11 | Fase 4.2: la actividad de cada turno terminado se pliega bajo «Trabajó durante…», la hora y Copiar de la respuesta salen al pasar el ratón, y hay navegador de turnos. Cambia D5. |
| 2026-11-11 | Fase 4.3: el selector rápido mide 640 px y va a un cuarto del alto, centrado en la ventana. |
| 2026-11-11 | Fase 4.4: cada división del lienzo es su propia tarjeta con su franja de pestañas; terminal, navegador, cambios y archivos con sus barras de 40 px. Cambia D2. |
| 2026-11-11 | Fase 4.5: Ajustes es un diálogo con navegación por secciones, incluida Apariencia. |
| 2026-11-11 | Fase 4.6: Inbox, equipo, roles y la tarjeta de aprobación con los componentes base; los botones de la barra lateral dicen su nombre en un tooltip. |
| 2026-11-12 | Fase 5: entradas y salidas de menús, paneles flotantes, diálogos, tooltips, avisos y paneles del lienzo con las curvas y duraciones de `motion.md`, y el ajuste «Reducir movimiento». |
| 2026-11-12 | Fase 6: tema claro y 13 presets en Ajustes → Apariencia, registro de atajos con Ajustes → Atajos, y `docs/design-system.md`. `Ctrl+J` abre la terminal y «lo siguiente que te necesita» pasa a `Ctrl+Mayús+J`. Cambian D7 y D8. |

## Fuentes de verdad

- **Valores:** `docs/antigravity-reference/tokens.md` y `motion.md`. Cada token sale de ahí; lo que no está se marca `~estimado`.
- **Plan y fases:** `docs/antigravity-reference/plan.md`. Lo que queda por hacer en cada fase está allí.
- **Referencia visual:** `docs/antigravity-reference/screenshots/`.
- **Tableros de H0** (`*.dc.html`, `capturas/`): muestran la paleta grafito anterior. Siguen valiendo para la estructura de D1 a D6, no para el color ni la tipografía. Al abrirlos fuera del editor de claude.ai falta su runtime (`support.js`).

## Decisiones (D1–D8)

1. **Barra lateral** de 275 px *(2026-11-11)*, redimensionable: nueva conversación, Inbox solo si hay algo pendiente, proyectos plegables con sus conversaciones, y Ajustes abajo. Plegable con `Ctrl+B`; plegada, se asoma al acercar el ratón al borde. La búsqueda está en la franja.
2. **Lienzo** *(cambia el 2026-11-11)*: el chat es el centro. Terminal, navegador, diff y archivos se abren como divisiones movibles y apilables, y el diseño se guarda por espacio. Se conserva el lienzo, vestido como Antigravity: todo el contenido va en una tarjeta insertada sobre `--shell` (fase 2) y, con el lienzo dividido, cada división es su propia tarjeta con su franja de pestañas (fase 4.4).
3. **Sin columna fija de tarjetas:** la información de sesión va en el compositor y en un panel «Sesión». Los cambios van en una tarjeta al final de cada turno.
4. **Compositor en dos capas** *(cambia el 2026-11-11)*: en el marco, arriba, el proyecto, las carpetas (el «entorno») y Directo u Orquestar con su equipo; en la tarjeta, el campo y la fila de `+`, agente y modelo, modo de permisos y el botón redondo.
5. **Transcript con actividad plegada por niveles** y tarjeta de archivos cambiados por carpeta. *(2026-11-11)* Al terminar un turno, su actividad entera se pliega bajo «Trabajó durante…».
6. **Tarjeta de permisos justo encima del compositor,** sin modal: Permitir, Permitir y recordar, Rechazar. También aparece en el Inbox. «Carpeta añadida» es solo una línea con botón para quitarla.
7. **Estilo** *(cambia el 2026-11-11)*: el tema «onyx» de Antigravity con una sola paleta para toda la ventana. Azul `#2F71E3` (`--primary`) para el foco y las acciones, y amarillo `#f3c949` (`--warning`) para lo que requiere atención; el ámbar `#E8A33D` desaparece. Google Sans Flex (`wdth` 92, pesos 350, 450, 550 y 650) y Google Sans Code, empaquetadas. *(2026-11-12)* Oscuro por defecto; en Ajustes → Apariencia, Sistema, Claro u Oscuro, y un preset de color para cada modo. El contraste fuerte queda declarado, sin selector: el dueño no lo pidió. La barra lateral es opaca: Mica deja de verse.
8. **Barra de título propia** *(cambia el 2026-11-11)* que conserva Snap Layouts, sin barra de menús: la paleta `Ctrl+K` los sustituye. *(2026-11-12)* `Ctrl+J` abre la terminal, como en la referencia, y «lo siguiente que te necesita» pasa a `Ctrl+Mayús+J`. Los atajos salen de un registro y no se reasignan (decisión del dueño). Interfaz en español.

## Cómo se usan los tokens

```
ui/src/
  index.css          Solo importa Tailwind y los cuatro archivos de styles/
  styles/tokens.css  Variables del tema con los nombres de la referencia. Oscuro en :root;
                     claro en [data-theme="light"]; contraste fuerte en [data-contrast="strong"]
  styles/theme.css   @theme de Tailwind: clases que apuntan a las variables, y las escalas
                     (texto, pesos, radios, familias) con sus valores
  styles/base.css    @font-face, cuerpo, ejes de la fuente, foco, selección, barras de
                     desplazamiento y el texto del agente (markdown y sintaxis)
  styles/motion.css  Fotogramas, entradas, salidas y transiciones de motion.md; al final, el
                     bloque de movimiento reducido
  fonts/             woff2 variables con su OFL.txt
  theme/theme.ts     Modo (Sistema, Claro, Oscuro) y preset: data-theme en <html> y, con un preset,
                     sus variables derivadas en su estilo. themeColor() resuelve una variable para
                     lo que no lee CSS (xterm), y onThemeChange() avisa al cambiar
  theme/presets.ts   Los presets de la referencia: fondo, texto, acento y tabla de sintaxis
  shortcuts.ts       Registro de atajos: teclas, nombre, grupo; useShortcut() registra quién los atiende
  theme/motion.ts    «Reducir movimiento»: el ajuste o Windows dejan data-motion="reduce" en <html>
  ui/leave.ts        Salidas: una copia muda de lo que se cierra hace su animación y se quita
  icons/index.tsx    Material Symbols Rounded, peso 300, tamaño óptico 24 (Apache 2.0, LICENSE
                     al lado). Lo genera ui/scripts/icons.mjs: no se edita a mano
  ui/Sash.tsx        Divisor redimensionable con ratón y teclado
  ui/ScrollArea.tsx  Área con barra de desplazamiento superpuesta
```

- Los componentes no escriben colores: usan clases (`bg-card`, `text-muted-foreground`, `border-glass-border`). Tailwind no tiene más colores que los del tema, así que una clase de su paleta por defecto (`bg-black`, `text-zinc-400`) no genera CSS.
- Las sombras de varias capas son tokens con su clase: `shadow-menu`, `shadow-composer-frame`…
- Cambiar de tema solo cambia variables: las clases usan `var(--card)` directamente (`@theme inline`).
- Las fuentes se cargan del propio paquete, sin red: la CSP solo admite `'self'`. Son los `.ttf` variables de `github.com/google/fonts` (`ofl/googlesansflex`, `ofl/googlesanscode`) pasados a woff2 sin tocar los glifos. Licencia SIL OFL 1.1 sin nombres reservados.

## Tokens

Valores del tema oscuro con contraste normal. Entre corchetes, el apartado de `tokens.md`.

### Color [1.1, 1.2]

| Variable | Clase | Valor | Uso |
|---|---|---|---|
| `--background` | `bg-background` | `#070708` | Contenido: chat, paneles, campos |
| `--foreground` | `text-foreground` | `#FFFFFF` | Texto principal |
| `--shell` | `bg-shell` | `#111114` | Lienzo exterior y franjas |
| `--sidebar` | `bg-sidebar` | `#111114` | Barra lateral y barra de título |
| `--sidebar-secondary` | `bg-sidebar-secondary` | blanco 9 % | Nueva conversación |
| `--sidebar-muted` | `bg-sidebar-muted` | blanco 4,8 % | Fila de la barra al pasar el ratón |
| `--card` | `bg-card` | `#131317` | Tarjetas, avisos, globo del usuario, diálogos |
| `--glass` | `bg-glass` | `#131317` | Menús, desplegables, buscador |
| `--secondary` | `bg-secondary` | blanco 7,5 % | Fondo al pasar el ratón; cabecera de tabla |
| `--muted` | `bg-muted` | blanco 4,2 % | Botones secundarios, chips, código en línea |
| `--secondary-foreground` | `text-secondary-foreground` | `#BCBDC6` | Texto secundario |
| `--muted-foreground` | `text-muted-foreground` | `#87888F` | Texto tenue |
| `--placeholder` | `placeholder:text-placeholder` | `#636470` | Marcadores de los campos |
| `--border` | `border-border` | blanco 6 % | Borde por defecto |
| `--card-border` | `border-card-border` | blanco 8 % | Borde de tarjetas y controles |
| `--glass-border` | `border-glass-border` | blanco 8,5 % | Borde de superficies flotantes |
| `--scrim` | `bg-scrim` | negro 64 % | Fondo de los diálogos |
| `--primary` | `bg-primary` | `#2F71E3` | Acciones, enviar, zonas de soltar |
| `--primary-foreground` | `text-primary-foreground` | `#FFFFFF` | Texto sobre el acento o sobre el color de un proveedor |
| `--nux-focus-ring` | `outline-focus-ring` | `--primary` al 55 % | Anillo de foco |
| `--warning` | `text-warning` | `#f3c949` | Atención: permisos, avisos, «bloqueada» |
| `--error` | `text-error` | `#de5555` | Errores, borrar, líneas eliminadas |
| `--success` | `text-success` | `#7aae66` | Hecho, conectado, líneas añadidas, copiado |
| `--link` | — | `#6a9fcb` | Enlaces del markdown |
| `--code-foreground` | — | `--secondary-foreground` 65 % con `--primary` | Código en línea |
| `--onyx-frame` · `--onyx-raised` | `bg-onyx-frame` · `bg-onyx-raised` | `#0D0D11` · `#15151A` | Marco y tarjeta del compositor |
| `--onyx-selected` | `bg-onyx-selected` | `#1F1F24` | Conversación seleccionada |
| `--sash-line` | `bg-sash-line` | blanco 22 % | Divisor al pasar el ratón |
| `--search-match` | `bg-search-match` | `rgba(234 179 8 / 0.35)` | Coincidencia en el buscador |
| `--editor-selection-background` | — | `--primary` al 40 % (34 % en claro) | Selección de texto y de la terminal. `~estimado`: la referencia lo usa en el editor; aquí, en toda la ventana |
| `--warning-border` | `border-warning-border` | `--warning` al 35 % | `~estimado`: borde de la tarjeta de permisos y de los avisos de atención. `tokens.md` no da uno |

`tokens.css` también declara `--onyx-well`, `--onyx-key`, `--card-edge`, `--sash-glow`, `--home-glow`, `--focus-ring-color`, los colores de diff y de búsqueda, `--chart-1` a `-6`, `--color-orange`, `--color-gold`, `--color-green` y la sintaxis [1.5], aunque la fase 1 no los use todos.

### Tipografía [2]

| Uso | Pila |
|---|---|
| Interfaz (`font-sans`) | `"Google Sans Flex", "Google Sans", system-ui, …, sans-serif` |
| Código y terminal (`font-mono`) | `"Google Sans Code", ui-monospace, …, monospace` |

- Ejes: `wdth` 92 y `ROND` 0 en todo el texto; `h1` y `h2` a `wdth` 100 y `ROND` 20; `h3` a `h6` a `wdth` 94 y `ROND` 20. Cursiva con el eje `slnt` (−10). `font-variant-ligatures: no-contextual`. Un `h1`–`h6` que es rótulo de interfaz y no título de contenido (nombre del proyecto, cabecera del chat, grupos de la barra, resumen de la tarjeta de permisos) lleva `axes-ui` y vuelve a los ejes del texto: en la referencia esos rótulos no son títulos.
- Pesos: `font-light` 250 · `font-normal` 350 · `font-medium` 450 · `font-semibold` 550 · `font-bold` 650 · `font-black` 850. Negrita del texto 490 y de los títulos 650. Dentro del código vuelven a 300 a 900.

| Clase | Tamaño / interlineado | Uso en AgentForge |
|---|---|---|
| `text-xs` | 11 / 16 | Letra de proveedor, teclas |
| `text-sm` | 12 / 16 | Antigüedad, chips, selectores del compositor, cabecera «Proyectos», código |
| `text-compact` | 13 / 18,57 | Solo entradas de menú y desplegables |
| `text-base` | 14 / 20 | Cuerpo, filas, botones, avisos, campo del compositor, globo del usuario |
| `text-lg` | 16 / 24 | Títulos de diálogo y de sección de Ajustes |
| `text-xl` | 18 / 28 | Cerrar la imagen ampliada |
| `text-2xl` | 20 / 28 | Título de Ajustes, `h1` del markdown |
| `text-3xl` | 24 / 32 | Saludo de inicio, con `letter-spacing` −0,36 px |

El tamaño raíz es 16 px × `--app-font-scale` (1 por ahora), y la escala va en `rem`. Respuesta del agente en 14 / 22,75. `~estimado`: `h2` del markdown en 18 / 28 y `h3`–`h4` en 16 / 24, por debajo del `h1` medido.

### Radios [4]

| Clase | Valor | Uso |
|---|---|---|
| `rounded-xs` · `rounded-sm` | 2 · 4 px | Código en línea, teclas, marcas |
| `rounded-md` | 6 px | Chips, letra de proveedor |
| `rounded-lg` | 8 px | Controles y filas |
| `rounded-xl` | 12 px | Tarjetas, menús, buscador |
| `rounded-nux-xl` · `rounded-composer` | 20 px | Globo del usuario · tarjeta del compositor |
| `rounded-composer-frame` | 21 px | Marco del compositor |
| `rounded-nux-md` · `rounded-nux-lg` · `rounded-nux-2xl` | 12 · 16 · 24 px | Menús, tooltip y diálogos de la fase 3 |

Los botones en píldora (`--nux-radius-pill`) llegan con los componentes base de la fase 3; hasta entonces los controles conservan 8 px. Dos radios sin token pasan al más cercano: la letra de proveedor de 5 a 6 px, y la marca de parar y el resaltado del buscador de 3 a 4 px.

### Sombras [6]

| Clase | Receta | Uso |
|---|---|---|
| `shadow-menu` | filo `--glass-highlight` + `--glass-shadow` | Menús y desplegables |
| `shadow-quick-picker` | filo, halo de 4 px y `--glass-shadow` | Buscador `Ctrl+K` |
| `shadow-dialog` | `0 25px 50px -12px` negro 25 % | Diálogos, imagen ampliada |
| `shadow-chip` | `--nux-chip-shadow` | Botón Ir al final, cerrar la imagen |
| `shadow-composer-frame` · `shadow-composer-card` · `shadow-composer-card-focus` | recetas del compositor | Compositor en reposo y con foco |
| `shadow-user-bubble` | filo y anillo de blanco 8,6 % | Globo del usuario |
| `shadow-row-selected` | filo y anillo interiores | Conversación seleccionada |
| `shadow-send` | relieve del botón | Botón de enviar |

La salida de una herramienta pierde su sombra pequeña: no hay token para ella.

### Movimiento y capas

Curvas en `tokens.css`: `--ease-expo-out`, `--ease-cubic-out`, `--ease-onyx` (la curva «onyx» de `motion.md`, que allí no tiene nombre), `--ease-in`, `--ease-out`; duración por defecto 150 ms. Dónde se usa cada una, en «Movimiento (fase 5)».

Capas en `tokens.css` (`--z-menu` 6000, `--z-toast` 7000, `--z-tooltip` 8000…). La fase 1 no las aplica: los `z-*` actuales mantienen su orden relativo hasta que los componentes base las usen.

Barras de desplazamiento: carril de 12 px y pulgar de 6 px en `--scrollbar-thumb`. Las superpuestas, que solo aparecen al pasar el ratón, son de la fase 2.

## Correspondencia con la paleta anterior

Para leer diffs y capturas anteriores al 2026-11-11.

| Antes | Ahora |
|---|---|
| `bg-sidebar` (`#121315`, al 70 % sobre Mica) | `bg-sidebar` (`#111114`, opaco) |
| `bg-canvas` · `bg-strip` | `bg-background` · `bg-shell` |
| `bg-surface` | `bg-card`, o `bg-glass` si flota |
| `bg-raised` | `bg-muted` en botones y chips, `bg-glass` en menús, `bg-card` en diálogos |
| `bg-hover` | `bg-secondary`; `bg-sidebar-muted` en las filas de la barra lateral |
| `border-line` · `border-line-strong` | `border-border` · `border-card-border`, o `border-glass-border` si flota |
| `text-ink` · `text-ink-soft` · `text-ink-faint` | `text-foreground` · `text-secondary-foreground` · `text-muted-foreground` |
| `attention` (`#E8A33D`) | `warning` (`#f3c949`); el foco y las zonas de soltar pasan a `primary` |
| `ok` · `danger` · `added` · `removed` | `success` · `error` · `success` · `error` |
| `frame` · `composer` | `onyx-frame` · `onyx-raised` |
| `rounded-control` · `rounded-card` | `rounded-lg` · `rounded-xl` |
| `text-xs` (12 px) · `text-[13px]` · `[14px]` · `[15px]` · `[30px]` | `text-sm` · `text-base` (`text-compact` en menús) · `text-base` · `text-lg` · `text-3xl` |
| Inter · JetBrains Mono | Google Sans Flex · Google Sans Code |

El verde de las líneas añadidas pasa de `#63984F` (medido en el chat, no está en `tokens.md`) a `--success`. El buscador ya no oscurece la ventana: la referencia no pone fondo detrás del selector rápido (`screenshots/14-search.png`).

## Chat (2026-11-10, colores del 2026-11-11)

El chat se acercó a Antigravity 2.31 midiendo su ventana por CDP. Desde la fase 1 sus colores son los tokens de arriba: la clase `.chat` ya no redefine nada.

- **Columna** de 768 px de contenido.
- **Mensaje del usuario:** a la derecha, hasta el 80 % del ancho. `bg-card`, radio 20, relleno de 8 × 12 y texto de 14/20, con `shadow-user-bubble`. Al pasar el ratón aparecen debajo su hora («hace 3 min») y Copiar.
- **Respuesta:** sin globo, en texto de 14/22,75 y con 8 px de margen lateral. Al final van su hora y Copiar, que desde la fase 4.2 solo se ven al pasar el ratón por el turno.
- **Turnos:** 24 px antes de cada mensaje del usuario y 12 px entre el pie de la respuesta y el turno siguiente.
- **Actividad:** filas de 32 px en texto tenue que se iluminan al pasar el ratón, con un chevron que gira al desplegar. Cada nivel entra 12 px. Una herramienta desplegada enseña su salida como una terminal: cabecera con el comando o la ruta, y una salida de 300 px como máximo. Un escudo marca lo que permitiste.
- **Markdown:** bloques de código en tarjeta de radio 12 con cabecera (lenguaje y Copiar), tablas con borde redondeado y cabecera sombreada, citas con una barra de 4 px, y títulos de 20/28 con 24 px encima. Enlaces en `--link`, sin subrayado y con icono de abrir fuera.
- **Archivos cambiados:** tarjeta con borde, su resumen («3 archivos cambiados +2 ~1»), un chevron y Revisar, que abre el diff. Cada archivo y cada «Tocó» abren el archivo en su panel.
- **Trabajando:** un brillo recorre el texto. Con «Reducir movimiento», el texto queda quieto, en `--muted-foreground`.
- **Ir al final:** un botón redondo aparece sobre el compositor si subes, y el final del transcript se funde con el compositor.

Lo que Antigravity tiene y aquí no: valorar la respuesta, deshacer hasta un mensaje, las menciones de archivo con icono por tipo y el plegado de mensajes largos del usuario. «Trabajó durante…» y los puntos de navegación entre turnos llegaron en la fase 4.2.

## Pendiente

- **Contraste fuerte:** declarado en `tokens.css`, sin selector. Si se activa, faltan las superficies `--onyx-*` con contraste fuerte y sus recetas de sombra.
- **Mica:** la ventana sigue pidiendo el efecto (`crates/af-app/src/main.rs`), pero ya no se ve. Se puede retirar.
- **Barra de título:** la ventana usa la del sistema; la franja de herramientas va debajo, dentro de la página.
- **Nueva conversación:** el relleno `--sidebar-secondary` es de la referencia; el cambio al pasar el ratón (el borde a `--card-border`) es `~estimado`.

## Comprobación de la fase 1 (2026-11-11)

`node e2e/capturas-ag2.mjs` abre la ventana real a 1536 × 816 px CSS y escala 1,25, como la referencia, **con la red cortada** (emulación de CDP, `navigator.onLine` falso), y deja en `capturas/ag2/` las capturas, la comparación lado a lado (`comparar-inicio.png`, `comparar-conversacion.png`; AgentForge a la izquierda) y `medidas.json`.

| Elemento | Propiedad | Medido (CDP) | `tokens.md` |
|---|---|---|---|
| Barra lateral | fondo · texto · borde | `rgb(17 17 20)` · `rgb(255 255 255)` · blanco 6 % | `--sidebar` `#111114` · `--foreground` · `--border` 6 % |
| Fila de la barra | texto · tamaño | `--secondary-foreground` en reposo, blanco seleccionada · 14/20 | igual (interactions.md) · `text-base` |
| Fila seleccionada | fondo · sombra | `rgb(31 31 36)` · filo 6,7 % y anillo 6 % | `--onyx-selected` `#1F1F24` · su receta |
| Cabecera «Proyectos» | tamaño · peso · espaciado | 12/16 · 450 · −0,18 px | igual |
| Contenido | fondo · texto | `rgb(7 7 8)` · blanco | `--background` `#070708` · `--foreground` |
| Compositor, marco | fondo · radio · sombra | `rgb(13 13 17)` · 21 px · receta completa | `--onyx-frame` `#0D0D11` · 21 px · igual |
| Compositor, tarjeta | fondo · radio · sombra con foco | `rgb(21 21 26)` · 20 px · receta de foco | `--onyx-raised` `#15151A` · 20 px · igual |
| Campo | texto · marcador | 14/24 blanco · `rgb(99 100 112)` | 14/24 · `--placeholder` `#636470` |
| Globo del usuario | fondo · sombra | `rgb(19 19 23)` · filo y anillo 8,6 % | `--card` `#131317` · igual |
| Respuesta | texto | 14/22,75 blanco | 14/22,75 |
| Cuerpo | fuente · ejes · peso | Google Sans Flex · `wdth` 92, `ROND` 0 · 350 | igual |

El anillo de 5 px del marco mide blanco al 6,7 % y no al 6,5 %: Chromium guarda el alfa en 1/255.

Sin red, `CSS.getPlatformFontsForNode` dice que la fila de la barra, Nueva conversación, el mensaje del usuario y la respuesta se dibujan en Google Sans Flex, y la ruta del compositor en Google Sans Code, ambas como fuente empaquetada. No hubo ninguna petición a otro origen.

## Estructura de la ventana (fase 2, 2026-11-11)

Medidas de `docs/antigravity-reference/screenshots/01-inicio.png` leídas píxel a píxel, y las mismas en AgentForge medidas por CDP con `node e2e/capturas-ag3.mjs` (capturas en `capturas/ag3/`). La referencia tiene encima una barra de menús de 35 px que AgentForge no añade (decisión 2 de `plan.md`): sus valores van aquí sin ella.

| Elemento | Referencia | AgentForge | Error |
|---|---|---|---|
| Franja de herramientas | 0, 0 · 1536 × 40 | 0, 0 · 1536 × 40 | 0 px |
| Barra lateral | 0, 40 · 275 de ancho, relleno 8 | 0, 40 · 275 × 776, relleno 8 | 0 px |
| Tarjeta de contenido | 276, 40 · 1252 × 733 | 276, 40 · 1252 × 768 | 0 px en posición y ancho |
| Tarjeta, barra plegada | 8, 40 · 1520 de ancho | 8, 40 · 1520 × 768 | 0 px |
| Botones de la franja | 28 px en 14, 50, 82, 114 y 146 | iguales | 0 px |
| Miga | 16 px dentro de la tarjeta | 292 = 276 + 16 | 0 px |
| Filas de la barra | 32 px, de 8 a 267 | 32 px, de 8 a 267 | 0 px |

La tarjeta es 35 px más alta porque la ventana de AgentForge no pierde ese alto con la barra de menús: llega igual a 8 px del borde inferior. En la superposición (`superpuesta-inicio.png`, en modo diferencia) los bordes de la franja, la barra y la tarjeta desaparecen: coinciden.

- **Lienzo y tarjeta:** `--shell` de fondo; la tarjeta en `--background`, radio 12 y filo interior de 0,5 px en `--card-edge` por encima de su contenido (`.content-card::after`, capa 45). Sus márgenes siguen a la barra en 500 ms con `--ease-expo-out`.
- **Franja (`Toolbar.tsx`):** marca (monograma «AF», abre una conversación nueva), plegar, atrás, adelante y buscar; la miga «Proyecto / Conversación» en `--secondary-foreground`; a la derecha, la terminal de la CLI, Terminal, Cambios, Archivos y Navegador como botones de icono de 28 px con su nombre y su atajo en un tooltip (fase 3). La cabecera que había sobre el chat desaparece.
- **Atrás y adelante:** historial en memoria de las conversaciones miradas (`history.ts`), con `Ctrl+[` y `Ctrl+]` como la referencia y además `Alt+←` y `Alt+→`, porque en un teclado español los corchetes piden AltGr.
- **Barra lateral:** filas de 32 px. Las conversaciones entran 30 px y llevan su antigüedad a la derecha («3 min», «19 h», «27 d»; 12/16 al 60 %), que cede el sitio a Archivar, Fijar y Opciones (24 px) al pasar el ratón. Cada proyecto se pliega con su carpeta (`folder` / `folder_open`) y enseña 6 conversaciones con «Ver todas (N)»; la que se mira siempre se ve. Cabecera «Proyectos» con botones de 20 px. Abajo, Ajustes con su icono y, a su derecha, el estado del núcleo.
- **Redimensionar (`ui/Sash.tsx`):** zona activa de 8 px; al pasar el ratón, una línea de 1,5 px en `--sash-line` con brillo en `--sash-glow` que crece en 120 ms tras 60 ms; arrastrando, sin espera. Con el teclado: flechas de 8 px (con Mayúsculas, 32), Inicio y Fin a 200 y 480 px, Intro o doble clic vuelven a 275. Se recuerda. Los divisores del lienzo y del chat dividido usan el mismo componente, con una línea fina en reposo.
- **Barra asomada:** plegada, acercar el ratón al borde izquierdo la saca sobre la tarjeta tras 330 ms, con `--peek-shadow` y sin mover el contenido; entra en 200 ms y se va en 160 al salir el ratón o con Escape.
- **Barras de desplazamiento (`ui/ScrollArea.tsx`):** superpuestas, carril de 12 px y pulgar de 6 px, visibles al pasar el ratón por el área o al desplazar. En la lista de la barra lateral y en el transcript.
- **Iconos:** un solo módulo, `icons/index.tsx`, con Material Symbols Rounded, peso 300 y tamaño óptico 24, la variante que coincide con la referencia (`icons.md`). Sustituye a `icons.tsx` y a los SVG sueltos de la barra, el buscador, el menú y el título; la marca de selección de los menús deja de ser el carácter «✓».

`~estimado` en esta fase: los límites de 200 y 480 px y los pasos del teclado del divisor; el brillo de 2 px a cada lado de la línea; el pulgar mínimo de 24 px y los 800 ms que sigue a la vista; los 6 de «Ver todas» salen de la captura.

## Componentes base (fase 3, 2026-11-11)

Viven en `ui/src/ui/`, sin lógica de producto ni dependencias. La lógica de teclado, posición, foco y avisos va aparte y sin DOM (`keys.ts`, `position.ts`, `focus.ts`, `toasts.ts`), y la prueba Vitest (`logic.test.ts`). `ui/galeria.html` los enseña todos en sus estados; solo se sirve en desarrollo (`npm --prefix ui run dev`, puerto 5180) y no entra en la compilación.

| Componente | Qué es |
|---|---|
| `Button` | Píldora de 28 px (32 en `md`, `~estimado`), relleno de 10: `primary`, `secondary`, `ghost` y `destructive`. |
| `IconButton` | 20, 24 o 28 px, en tono secundario o tenue. Su `label` es el `aria-label` y el texto del tooltip, con el atajo si lo tiene. |
| `Tooltip` | Píldora de radio 16 en vidrio con el atajo en `Kbd`. Sale al dejar el ratón 600 ms (`~estimado`; sin espera si otro se acaba de ver) o al llegar con el teclado, y se va al salir, al pulsar o con Escape. Solo hay uno a la vista: el del ratón quita el del foco. |
| `Menu` | Vidrio de radio 12 y relleno de 4; filas de 27 px con radio 7, icono de 16 y atajo a la derecha. Acciones, marcas, opciones de radio, rótulos, separadores y submenús que abren al pasar el ratón o con →. Sustituye a `ui/src/Menu.tsx`. |
| `Select` | Píldora de 28 px con la opción elegida y su chevron; abre un `Menu` de radio. |
| `Dialog` | Radio 24 sobre `--scrim`. Entra por lo marcado con `data-autofocus` (no `autoFocus`, que React no deja en el DOM) o por lo primero que se puede usar, atrapa el foco y lo devuelve; con `dismissable={false}` hay que elegir. |
| `Switch` | 44 × 24, rol `switch`; colores en 200 ms `ease-in-out` (`motion.md`). |
| `Segmented` | Píldora hundida en `--onyx-well` con la opción elegida en relieve; grupo de radio. |
| `Field`, `TextInput` | Rótulo, ayuda y error unidos a la entrada con `aria-describedby`; entrada en píldora de 28 px. |
| `Tabs` | Activación automática con las flechas; la activa en `--foreground` con fondo en píldora; el cierre aparece al pasar el ratón y Supr cierra la enfocada. |
| `Toast` | Región «Notificaciones» abajo a la derecha, de 384 px. Hasta 3 a la vez y 5 s a la vista (`~estimado`), que se paran con el ratón o el foco encima; los errores con `role="alert"`. |
| `Kbd` | Un atajo en `--muted-foreground`. |

**Estados** (`interactions.md`, «Estados»): en reposo, texto o icono en `--secondary-foreground` sin fondo; al pasar el ratón, con el foco o con su menú abierto (`aria-expanded`), fondo `--secondary` y `--foreground`, sin transición de color; el foco de teclado añade el anillo global de 2 px en `--nux-focus-ring` a 2 px; deshabilitado, opacidad 50 % y cursor `not-allowed`. En los menús no hay anillo: el resaltado es la fila con el foco, que siguen las flechas y el ratón.

**Teclado:** en los menús, flechas, Inicio y Fin saltando lo deshabilitado; escribir lleva a la fila que empieza por lo escrito, sin acentos ni mayúsculas; → abre un submenú, ← y Escape cierran un nivel, Tab cierra, Intro y Espacio eligen. Mientras un menú está abierto el resto de la ventana queda inerte. Al cerrar un menú o un diálogo, el foco vuelve a quien lo abrió.

`~estimado` en esta fase, porque `tokens.md` no lo da: `--primary-hover` (el azul con un 12 % de blanco), `--error-muted` (`--error` al 14 %), la capa `--z-dialog` (5000) y los tiempos del tooltip y de los avisos.

### Comprobación

`node e2e/capturas-ag4.mjs`, con el servidor de desarrollo en marcha, abre la ventana real a escala 1,25, carga la galería, fuerza por CDP `:hover` y `:focus-visible` sobre cada componente y compara su estilo computado con `interactions.md`. Deja en `capturas/ag4/` la galería, el menú con su submenú, el tooltip, el diálogo, los avisos y `medidas.json`.

| Elemento | Estado | Medido (CDP) | Pide |
|---|---|---|---|
| Botón de icono de 28 | reposo · ratón · foco | sin fondo y `rgb(188 189 198)` · blanco 7,5 % y blanco · igual, con anillo sólido azul | `--secondary-foreground` · `--secondary` y `--foreground` · más el anillo |
| Botón de icono con su menú abierto | reposo | blanco 7,5 % · blanco | igual que ratón encima |
| Botones de 20, 24 y 28 | tamaño | 20 · 24 · 28 px, píldora | 20 · 24 · 28 |
| Botones deshabilitados | reposo · ratón | opacidad 0,5, `not-allowed` · sin fondo | 50 % |
| Botón `ghost` | reposo · ratón · foco | 28 px, relleno 10 · `--secondary` y blanco · igual, con anillo | igual |
| Botón `primary` · interruptor | reposo | `rgb(47 113 227)` · 44 × 24 en el mismo azul | `--primary` `#2F71E3` · 44 × 24 |
| Desplegable · pestañas · segmentado | reposo · ratón · foco | como el botón de icono; pestaña activa en `--secondary` y blanco; opción elegida en `rgb(31 31 36)` | igual · `--onyx-selected` |
| Menú | superficie · fila con foco | radio 12 en `rgb(19 19 23)` · 27 px, `--secondary` y blanco, sin anillo | `--glass` · igual |
| Tooltip · diálogo | radio | 16 px · 24 px | igual |

El anillo mide 1,6 px y no 2: a escala 1,25 Chromium lo redondea a píxeles de pantalla. Con solo el teclado, el menú se abre con Intro, «f» lleva a «Fijada», Intro la desmarca sin cerrar, → abre «Copiar» y dos Escape devuelven el foco al disparador; el diálogo entra por Cancelar, Tab no sale de él y Escape devuelve el foco al botón que lo abrió. El aviso normal sale con `role="status"` y el de error con `role="alert"`.

## Pantallas (fase 4, 2026-11-11)

`node e2e/capturas-ag5.mjs <n>` abre la ventana real a 1536 × 816 px CSS y escala 1,25, lleva la pantalla de la subtarea 4.`n` al estado de su captura de referencia, mide por CDP y deja en `capturas/ag5/` la captura, la comparación lado a lado (`comparar-*.png`, AgentForge a la izquierda) y `medidas-4.n.json`. Las medidas de la referencia se leen píxel a píxel en su PNG, sin su barra de menús de 35 px. Como AgentForge no tiene esa barra, su tarjeta es 35 px más alta: lo que va pegado al borde inferior (el compositor) se compara contra ese borde.

**Tests de Playwright que cambian** porque la referencia pide otro comportamiento (cada uno lo dice en un comentario): las carpetas se cuentan y se tocan dentro del selector de entorno (`openRoots`, `closeRoots`); el modo de permisos se elige en un menú y su valor está en `data-value` (`chooseMode`, `modeOptions`); la actividad de un turno terminado se despliega desde «Trabajó durante…»; el selector rápido se centra en la ventana a un cuarto del alto; Ajustes se abre en una sección (`openSettings`) y sus desplegables son `Select` (`choose`); y los motivos que iban en `title` salen en un tooltip («Usar un worktree», Archivar con un turno en curso).

**Verificación (2026-11-12):** `npm --prefix ui run typecheck` sin errores, `npm --prefix ui run test` con 210 tests en 21 archivos, `e2e/compilar.ps1` y la suite completa de Playwright, 119 de 119.

Los componentes nuevos de esta fase: `ui/Popover.tsx`, un panel de vidrio anclado a su disparador para contenido libre, que no deja la ventana inerte (un clic fuera lo cierra y sigue su camino); y en `Menu`, filas con descripción en una segunda línea. Los iconos nuevos salen del mismo generador, que ahora admite la variante rellena (favorito y parar).

### 4.1 Inicio y compositor

Referencias: `01-inicio`, `23-composer-typed`, `15-project-selector`, `16-environment-selector`, `18-model-selector`, `19-permissions-selector`.

- **Inicio:** una conversación sin mensajes enseña la marca atenuada (el monograma «AF» de 64 px, opacidad `--opacity-home-mark` y máscara de degradado) y el saludo «¿Qué construimos hoy?» en 24/32 con −0,36 px, centrados sobre el compositor, con el brillo radial de `tokens.md` 7 (`.home-glow`). Elegir proyecto para una conversación nueva (`NewConversation`) tiene la misma forma.
- **Marco:** 768 × 118 px, radio 21, relleno de 1 px. Arriba, la franja de 36 px: el **proyecto** en píldora (carpeta, nombre y chevron, 14 px), que abre un menú «Conversación nueva en» con los proyectos recientes y «Otra carpeta…»; el **entorno** en píldora (12 px, «Carpeta local» o «N carpetas»), que abre un panel con cada carpeta, su estado de Git y de configuración, `git init`, quitar y «Añadir carpeta»; si alguna carpeta no tiene Git, el aviso «sin Git, sin diff verificado» y `git init` siguen a la vista en la franja; y a la derecha, **Directo u Orquestar** (el sitio propio de AgentForge), que abre un panel con un segmentado y el equipo.
- **Tarjeta:** radio 20 y relleno de 4; campo de 40 a 300 px con relleno de 8 y texto 14/24; fila de controles de 28 px con 2 px de aire: `+` (botón de icono), agente y modelo en píldora de 12 px con la letra del proveedor y chevron hacia arriba, y a la derecha los permisos en píldora (icono del modo, nombre y chevron) y el botón redondo.
- **Botón redondo:** 28 px. Vacío, blanco (`--foreground`) con el micrófono; con texto o adjuntos, `--primary` con la flecha. Solo se apaga (50 %) si no se puede escribir; vacío no envía. Con un turno en curso es Detener, con el cuadrado rojo relleno.
- **Permisos:** menú hacia arriba con el rótulo «Permisos» y cada modo en dos líneas (nombre 14 px y lo que hace en esta CLI, 13 px tenue) con su icono: ojo, candado, edición, escudo y candado abierto. Abre con el foco en el modo elegido.
- **Agente y modelo:** el panel de vidrio de siempre, ahora un `Popover`, con el buscador en píldora, filas de 32 px con radio 7 como las de los menús, la marca de selección y la estrella de favorito como iconos (la estrella vacía solo al pasar el ratón), y Guardar y Comprobar de nuevo como botones.
- **Diálogos** de Acceso total, abrir la terminal con un turno en curso y cerrar con trabajo en curso: `Dialog`, con `Switch` para «Recordar mi elección».
- **Botón de icono:** el fondo de «menú abierto» solo vale para los que abren un menú o un panel (`aria-haspopup`). El de plegar la barra lateral, que lleva `aria-expanded` sin abrir nada, salía siempre resaltado.

| Elemento | Referencia | AgentForge (CDP) | Error |
|---|---|---|---|
| Marco | 518 · −142,2 desde el borde · 768 × 118 | 518 · −142 · 768 × 118, radio 21, `rgb(13 13 17)` | 0,2 px |
| Franja | 36 de alto | 36 | 0 |
| Tarjeta | 80 de alto | 80, radio 20, `rgb(21 21 26)` | 0 |
| Botón redondo | 1251,2 · −59,2 desde el borde · 28 × 28 | 1251 · −59 · 28 × 28, blanco; con texto `rgb(47 113 227)` | 0,2 px |
| Saludo | centro en 412,6 | centro en 413; 24/32, −0,36 px, peso 350 | 0,4 px |
| Marca | arriba en 277 | 277; opacidad 0,15 | 0 |
| Píldoras | 28 de alto | proyecto, entorno, forma, agente, permisos: 28, píldora | 0 |

Diferencias con la referencia, cerradas o justificadas:

1. **El brillo radial no se ve en la referencia.** `tokens.md` 7 lo declara y la tarea lo pide, pero en `01-inicio.png` y `23-composer-typed.png` toda la tarjeta mide `rgb(7 7 8)`, sin tinte. Aquí se ve como un azul tenue arriba. **Decide el dueño** si se queda.
2. **Saludo sin nombre:** el núcleo no sabe cómo se llama el usuario.
3. **Marca:** monograma «AF» hasta que haya logo; la referencia mide 84 × 77 px y el monograma 72 × 64.
4. **La franja se ve siempre**, también con mensajes: en AgentForge las carpetas cambian entre turnos y el aviso sin Git debe seguir a la vista. En la referencia solo sale en la conversación nueva.
5. **El proyecto no se cambia en la conversación:** elegir otro empieza una conversación nueva en él, como el «+» de cada proyecto. El núcleo no mueve una conversación de proyecto.
6. **Entorno:** «Local Checkout» y «New Worktree» no tienen equivalente directo; el worktree se ofrece solo cuando un turno espera por la carpeta («Usar un worktree»).
7. **Sin dictado:** el micrófono del botón vacío es solo su forma de reposo; voz está fuera de alcance (`plan.md`), así que tampoco está el botón «Record voice memo».
8. **Agente y modelo:** lleva la letra del proveedor, que la referencia no tiene: AgentForge mezcla CLIs. Sin esfuerzo, uso por modelo ni subagentes, que el núcleo no da.
9. **Marcador del campo:** «Escribe a Claude», sin «@ para mencionar, / para acciones»: esas dos funciones dependen del núcleo.

### 4.2 Conversación

Referencias: `40-conversation`, `54-worked-for-expanded`, `55-user-message-hover`.

- **«Trabajó durante 24 s»:** al terminar un turno, su actividad (las filas de herramientas y razonamiento) se pliega bajo una fila de 32 px en `--muted-foreground` con chevron de 14, justo después del mensaje del usuario; al pasar el ratón, fondo `--secondary`. Desplegada, la actividad entra 12 px. El turno en curso se ve entero, sin plegar. Si la respuesta acababa en actividad, su pie pasa a la última fila que se ve (`turns.ts`, con su prueba).
- **Hora y Copiar de cada respuesta** solo al pasar el ratón por su turno (el mensaje del usuario y la respuesta) o con el foco dentro, como ya hacía el mensaje del usuario. Copiar es un `IconButton` de 24 con su tooltip, y la hora exacta sale en un `Tooltip`.
- **Navegador de turnos:** un punto de 6 px por cada mensaje del usuario, a la izquierda de la tarjeta y centrado en su alto. El del turno a la vista (el último cuyo mensaje empieza por encima de un tercio del área) en `--muted-foreground`; el resto, al 25 %. Cada punto lleva al principio de su turno y dice en un tooltip con qué empieza. Solo aparece con dos turnos o más.
- Los botones del transcript pasan a los componentes base: Revisar, Quitar, Ver su hilo, Detener y Cargar mensajes anteriores son `Button` fantasma; Ir al final, un `IconButton` de 32 en `--card` con `shadow-chip`.

| Elemento | Referencia | AgentForge (CDP) | Error |
|---|---|---|---|
| Punto del navegador | 6 px | 6 px | 0 |
| Su centro, desde el borde de la tarjeta | 13,6 px | 13 px | 0,6 px |
| De un punto al siguiente | 11,2 px | 12 px | 0,8 px |
| Centro de los puntos | centro de la tarjeta | centro de la tarjeta | 0 |
| Fila «Trabajó…» | 32 px, 14 px en `--muted-foreground` | 32 px, 14 px, `rgb(135 136 143)`, radio 8 | 0 |
| Pie de la respuesta | a la vista al pasar el ratón | opacidad 0 en reposo y 1 al pasar por su turno | — |

Diferencias con la referencia, cerradas o justificadas:

1. **La duración solo se sabe de los turnos que terminaron con la ventana abierta.** El núcleo guarda cuándo empieza cada mensaje (`creado_ms`) y no cuándo acaba. Los demás dicen lo que hizo el agente: «Trabajó: leyó 3, editó 1». **Pide al núcleo:** la hora de fin de cada turno.
2. **Sin valorar la respuesta ni «Deshacer hasta aquí»:** el núcleo no los tiene.
3. **Menciones de archivo con icono de tipo y plegado de mensajes largos:** sin hacer; la referencia los tiene, y quedan para cuando haya iconos de tipo de archivo con licencia clara (`icons.md`: su origen no se identificó).
4. **El paso de los puntos es de 12 px** (11,2 en la referencia), para que cada punto tenga un área de 12 × 14 que se pueda pulsar.
5. **Los pies se ven al pasar por cualquier parte del turno**, no solo por la respuesta: con la lista virtualizada, cada fila es un elemento aparte, y el turno es la unidad que se entiende.

### 4.3 Selector rápido

Referencias: `14-search`, `24-command-palette`.

- **Caja:** 640 px, centrada en la ventana y a un cuarto de su alto (204 px con 816), radio 12, `--glass` con `--glass-border`, `shadow-quick-picker` y el desenfoque de 40 px (`.quick-picker`), en la capa `--z-quick-picker` (4800). Antes iba centrada en la tarjeta, a 800 px y al 22 %. Si centrada en la ventana tapara la barra lateral (una ventana estrecha), se centra en el área principal, que era lo que pedía `buscar.spec.js`; el test cambia para pedir las dos cosas.
- **Cabecera** de 37 px (36 y su borde): la píldora de modo de 28 px en `--secondary` con el nombre del modo y su chevron, el campo y, en Conversaciones, Ordenar y filtrar como `IconButton` con un punto `--primary` si hay filtros.
- **Filas** de 32 px con relleno de 4 × 10, radio 8 y 2 px entre ellas; la resaltada en `--secondary`. Iconos de 16 y atajos en `Kbd`. La lista se desplaza sin barra visible.

| Elemento | Referencia | AgentForge (CDP) | Error |
|---|---|---|---|
| Caja | 448, 204 · 640 de ancho | 448, 204 · 640, radio 12 | 0 |
| Cabecera | 37 | 37 | 0 |
| Píldora de modo | 28 | 28, `--secondary` | 0 |
| Fila | 32, cada 34 | 32, cada 34, radio 8 | 0 |

Diferencias con la referencia, cerradas o justificadas:

1. **Con la referencia recortada sin su barra de menús**, la caja de AgentForge sale 35 px más abajo en `comparar-14-buscar.png`: las dos están a 204 px del borde de su ventana.
2. **Las conversaciones dicen su proyecto sin emoji,** porque los proyectos de AgentForge no lo tienen (diferencia 4 de «Diferencias que quedan»).
3. **Los comandos llevan todos el mismo icono** (`keyboard_command_key`): la referencia da uno propio solo a algunos.
4. **La altura máxima** es el 60 % de la ventana o 446 px (`~estimado`: la referencia mide 446 con su lista llena).

### 4.4 Paneles

Referencias: `45-panel-terminal`, `46-panel-browser`, `44-panel-review`, `47-panel-open-file`.

- **Cada división es su propia tarjeta** (decisión 1 de `plan.md`): con el lienzo dividido, `main` deja de pintarse (`data-split`) y cada hoja lleva el fondo `--background`, radio 12 y el filo de 0,5 px (`.panel-card`). Entre dos tarjetas quedan los 8 px de `--card-gap` sobre `--shell`, y en ese hueco vive el divisor, que solo dibuja su línea al pasar el ratón. Con el chat solo, todo sigue como antes: `main` es la tarjeta.
- **Franja de pestañas** de 40 px en cada división, con `Tabs`: pestañas en píldora de 28 px con el icono de su panel (terminal, cambios, archivos, navegador), la activa en `--secondary` y `--foreground`, el cierre al pasar el ratón, flechas para cambiar y Supr para cerrar. Siguen arrastrándose a otra división; a la derecha, «Mover a una división a la derecha» como `IconButton`.
- **Terminal:** cabecera de 40 px con su nombre en 14 px seminegrita, como la referencia, y la terminal con 12 px de margen.
- **Navegador:** barra de 40 px con atrás, adelante y recargar como botones de icono y la dirección en píldora de 28 px sobre `--muted`, en la fuente de la interfaz; el título y la memoria, en tono tenue con su explicación en un tooltip.
- **Cambios y archivos:** cabecera de 40 px con la carpeta (un `Select` si hay varias) y Actualizar o «Volver a la lista»; los archivos y carpetas en filas de 32 px con su icono.

| Elemento | Pide | AgentForge (CDP) | Error |
|---|---|---|---|
| Franja de pestañas | 40 | 40 | 0 |
| Pestaña activa | 28, píldora, `--secondary` | 28, píldora, blanco 7,5 % | 0 |
| Hueco entre tarjetas | 8 (`--card-gap`) | 8 | 0 |
| Radio de cada tarjeta | 12 | 12 | 0 |
| Barra del navegador · dirección | 40 · 28 en píldora | 40 · 28 | 0 |

Diferencias con la referencia, cerradas o justificadas:

1. **Las pestañas van en cada división y no en la franja de herramientas,** y no hay panel lateral único ni «Maximizar»: es el lienzo de D2, que se conserva (decisión 1).
2. **Las tarjetas no se acoplan:** en la referencia el panel lateral comparte borde con el chat y pierde el radio de ese lado; aquí cada división es una tarjeta entera con 8 px de aire, que es lo que pidió el dueño.
3. **Navegador sin descargas, captura para el chat ni «abrir fuera»:** el núcleo no los tiene. Tampoco indicador de seguridad en la dirección.
4. **Cambios sin «Uncommitted», Push ni listas por estado:** AgentForge enseña el parche del último turno o de `HEAD`; Push no aplica, porque solo publica el dueño.
5. **Terminal sin lista de terminales a la derecha:** cada terminal es su pestaña.

### 4.5 Ajustes

Referencias: `28-settings`, `30-settings-appearance`, `32-settings-notifications`, `33-settings-models`, `29-settings-application`.

- **Modal** (`Dialog` con `bare`, que deja el título solo para el lector de pantalla): 1024 × 653 como mucho, y nunca más del 80 % del alto, radio 24 sobre `--scrim`. Antes era una página que sustituía al lienzo; ahora el lienzo sigue debajo. Escape y el cierre de 28 px arriba a la derecha lo cierran y el foco vuelve a quien lo abrió.
- **Navegación** de 200 px en `--sidebar` con el rótulo «Ajustes» y filas de 30 px, radio 8, la actual en `--secondary`: Permisos, Notificaciones, Apariencia, Roles, Proveedores y Versión. Cada sección tiene su título de 20 px, una línea que dice para qué es y sus grupos: un título de 14 px y filas en una tarjeta de radio 12 con separadores (rótulo, descripción en 13 px tenue y el control a la derecha).
- **Controles:** el efecto y el tipo de una concesión, y dónde se ejecuta cada CLI, son `Select`; la regla, un `TextInput`; los avisos, `Switch`; Añadir, `Button` principal; Quitar, fantasma. «Editar roles» desde el equipo abre Ajustes ya en Roles, y el aviso de un límite de uso, en Proveedores.
- **Apariencia:** «Pasos de la conversación», un `Segmented` con Plegados y A la vista, que decide si los turnos terminados salen plegados bajo «Trabajó…» (se recuerda en esta ventana, `prefs.ts`); y el tema, que por ahora solo es oscuro: el selector es de la fase 6.

| Elemento | Referencia | AgentForge (CDP) | Error |
|---|---|---|---|
| Diálogo | 1024 × 653, radio 24 | 1024 × 652,8, radio 24, `rgb(19 19 23)` | 0,2 px |
| Navegación | 200 de ancho | 200 | 0 |
| Fila de la navegación | 30 | 30, radio 8 | 0 |
| Cierre | centro a 29 del borde derecho y 30 del superior | 30,8 y 30,8, 28 px | 1,8 px |

Diferencias con la referencia, cerradas o justificadas:

1. **La navegación mide 200 px y no 240,** como dice `inventory.md`: `30-settings-appearance.png` mide 200,8.
2. **Las secciones son las de AgentForge**: General, Application, Shortcuts, Models, Browser y las de proyecto no tienen equivalente todavía (Atajos es de la fase 6). Sin «Give Feedback» ni la cuenta al pie.
3. **Apariencia** solo tiene los pasos y el tema oscuro: contraste, fuente, tamaño, preset y colores son de la fase 6.
4. **El fondo oscurece más que en la captura:** `--scrim` es negro al 64 % (`tokens.md`), y en `30-settings-appearance.png` la barra lateral apenas se apaga. No se toca el token sin medir el de la referencia.

### 4.6 Inbox, equipo y roles, y tarjeta de aprobación

Son de AgentForge: la referencia no tiene Inbox, equipo ni roles, y su tarjeta de aprobación no se observó. Las capturas se comparan con la vista más cercana (`19-permissions-selector`, `18-model-selector`, `28-settings`) y se mide que usen los valores de los componentes base.

- **Tarjeta de aprobación:** sigue justo encima del compositor (D6), radio 12, borde `--warning-border` y la sombra de la tarjeta del compositor. Permitir es el botón principal en `--primary`; «Permitir y recordar» abre un `Menu` hacia arriba con «Recordar: …», En esta conversación y Siempre; Rechazar y Decir qué hacer son fantasma; lo que se va a ejecutar va en un pozo de radio 8 con borde. Ningún botón tiene el foco al aparecer: Intro nunca permite por accidente.
- **Inbox:** cada petición con Permitir en píldora `--primary` de 24 px y Rechazar fantasma; lo demás con Marcar como visto. El detalle recortado se lee entero en un tooltip.
- **Equipo** (el panel de Orquestar): `Segmented` para Directo u Orquestar, cada rol con su `Switch`, los modelos en una píldora de 24 px con chevron que gira, y Editar roles como botón fantasma, que abre Ajustes en Roles.
- **Roles** (Ajustes → Roles): el orquestador y los roles de worker en tarjetas con separadores; Editar y Borrar como botones de icono de 24; el editor con campos en píldora, CLI y permisos como `Select`, los modelos como chips en píldora y Guardar en `--primary`.
- **Barra lateral y chat dividido:** Archivar, Fijar, Opciones, Restaurar, la conversación nueva en un proyecto, Opciones de vista y Crear proyecto dicen su nombre en un `Tooltip` en lugar de `title`. Archivar con un turno en curso queda con `aria-disabled` y no `disabled`, para que su tooltip explique por qué. Quitar de la división es un `IconButton` de 20.

| Elemento | Pide | AgentForge (CDP) | Error |
|---|---|---|---|
| Permitir (tarjeta) | 28, píldora, `--primary` | 28, píldora, `rgb(47 113 227)` | 0 |
| Permitir (Inbox) | 24 (`~estimado`), píldora | 24, píldora | 0 |
| Interruptor de un rol | 44 × 24 | 44 × 24 | 0 |
| Guardar un rol | 28, píldora | 28, píldora | 0 |
| Campo del editor | píldora | píldora en `--onyx-well` | 0 |

Diferencias, justificadas: no hay referencia que medir. Los 24 px de los botones del Inbox son `~estimado`, para que quepan en la barra lateral, y las áreas de texto del editor de roles usan radio 12 porque la referencia no tiene ninguna.

## Movimiento (fase 5, 2026-11-12)

Cada fila de `docs/antigravity-reference/motion.md` que aplica a AgentForge, con lo que mide el estilo computado en la ventana real (`e2e/tests/movimiento.spec.js`, por CDP). Las duraciones y las curvas son las que declara la referencia; lo que no sale de ella va marcado.

| Elemento (motion.md) | En AgentForge | Estilo computado |
|---|---|---|
| Foco de botones, campos, enlaces y `[tabindex]` | Todos (`base.css`) | `box-shadow` 0,15 s, `cubic-bezier(0.4, 0, 0.2, 1)`. El color al pasar el ratón no se anima, como en la referencia |
| Menús y desplegables (`.animate-slideIn`) | Menús, submenús, desplegables y paneles flotantes (`.floating`) | `floating-in` y `floating-out`, 0,15 s, expo-out; 8 px y escala 0,95 en el eje en que abren (`data-side`), desde el disparador (`--transform-origin`) |
| Diálogo y su fondo (`modalScaleIn`, `modalFadeIn`) | `Dialog` (`.enter-dialog`, `.enter-scrim`) | `opacity, scale` 0,2 s y `opacity` 0,2 s, expo-out, con `@starting-style`; escala desde 0,95 |
| Panel de resumen (`.animate-overview-panel`) | Una división nueva del lienzo (`.enter-panel`) `~estimado` | `opacity, transform` 0,4 s, expo-out; 8 px y escala 0,95 |
| Tarjeta de contenido | `main` | `margin-left, margin-right` 0,5 s, expo-out |
| Barra asomada | `.sidebar-peek` | De la fase 2: entra en 200 ms y sale en 160, tras 330 ms de espera |
| Línea del divisor | `ui/Sash.tsx` | De la fase 2: 80 ms; 120 ms tras 60 al pasar el ratón; sin espera al arrastrar |
| Marco y tarjeta del compositor | `.composer-shadow` | `box-shadow` 0,2 s, onyx |
| Botón de enviar | `.send-button` | `box-shadow, background-color` 0,15 s, onyx |
| Fila de la barra lateral | Conversaciones, proyectos, «Ver todas» y Ajustes (`.sidebar-row`) | `background-color, box-shadow` 0,15 s, onyx |
| Chevron de plegado | `.chevron` en la barra, el transcript y el equipo | `all` 0,2 s, curva por defecto |
| Interruptor | `ui/Switch.tsx` | `background-color` 0,2 s, ease-in-out |
| Toast | `ui/Toast.tsx` (`.toast`, `.toast-slot`) | `opacity, transform` 0,3 s y la casilla `grid-template-rows` 0,15 s, expo-out. `~estimado`: entran y salen 16 px por debajo |
| Barra de desplazamiento de xterm | La de xterm 6 | La trae su propio CSS: 100 ms al aparecer y 800 ms al desvanecerse, lineal |
| Barra superpuesta | `ui/ScrollArea.tsx` | De la fase 2: `opacity` 150 ms (`~estimado` también en la referencia) |
| `shimmer-text` | «Trabajando» y los pasos en curso (`.shimmer`) | 1,9 s, lineal, sin fin |
| `pulse` | El punto de una conversación en curso | 2 s, `cubic-bezier(0.4, 0, 0.6, 1)`, sin fin |
| `unread-ping` | El punto de una conversación terminada sin ver (`.unread-ping`) | 4 s, onyx, sin fin. `~estimado`: el halo mide el doble que el punto |
| `fade-in` | Tooltip, que motion.md no cita | 0,2 s, ease-in-out |

**Cómo entran y salen.** Lo que no se mide antes de verse (diálogo, aviso, división del lienzo) entra con `@starting-style`, como fija `plan.md`. Lo que se mide (menú, panel flotante, tooltip) entra al recibir `data-placed`, ya con el lado al que abre: la medida consume su primer estilo, y `@starting-style` solo vale para el primero. Las salidas de menús y paneles flotantes las hace una copia muda de su DOM (`ui/leave.ts`). El componente se desmonta en el acto, así que el foco vuelve al disparador y los tests ven el estado nuevo sin esperar; la copia es inerte, sin rol, id ni testid, y se quita al acabar su animación. Los avisos salen en su propio estado (`leaving` en `toasts.ts`): dejan de anunciarse, se pliegan y se quitan a los 300 ms.

**Sin salida, como la referencia.** El diálogo solo declara su entrada, así que se cierra sin transición. El tooltip tampoco tiene salida.

**Fuera de AgentForge.** El cajón inferior (`--ease-cubic-out`), los esqueletos (`skeleton-shimmer`), `spin`, `pulse-strong`, las descargas, el visor de documentos, el onboarding y la pantalla de carga no tienen equivalente. `agentStateDot` y `agentStateCaret` no se observaron en la referencia y no se usan.

**Navegador.** Una división con el navegador no hace la entrada del lienzo: su vista nativa no sigue a una transformación (`gap-analysis.md`).

**Reducir movimiento.** Ajustes → Apariencia → «Reducir movimiento», guardado en `af.movimiento`. Si Windows ya lo pide (`prefers-reduced-motion`), el interruptor sale marcado y deshabilitado, y sigue a Windows si cambia. Cualquiera de los dos deja `data-motion="reduce"` en `<html>` (`theme/motion.ts`), y un solo bloque al final de `motion.css` quita todas las animaciones y transiciones. La línea del divisor solo cambia de opacidad, en 150 ms y lineal, como dice la referencia. No hay copias de salida y los avisos se quitan al momento. El test abre un menú, pliega la barra, abre la terminal y empieza un turno, y comprueba que no arranca ninguna animación ni transición y que `document.getAnimations()` está vacío.

`~estimado` en esta fase: aplicar la entrada del panel de resumen a las divisiones del lienzo, el desplazamiento de 16 px de los avisos, el tamaño del halo de «sin ver» y el `fade-in` en los tooltips.

**Verificación (2026-11-12):** `npm --prefix ui run typecheck` sin errores, `npm --prefix ui run test` con 214 tests en 22 archivos, `e2e/compilar.ps1` y la suite completa de Playwright, 124 de 124, con los 5 de `movimiento.spec.js`. Seguir en segundo plano cierra la ventana antes de que Playwright confirme el clic: los tests que lo pulsan usan `clickClosing` (`e2e/harness.js`).

## Temas y atajos (fase 6, 2026-11-12)

### Temas

Ajustes → Apariencia: **Tema** (Sistema, Claro, Oscuro; Sistema sigue a Windows y cambia con él) y los **colores** de cada modo, con una muestra de su fondo y su acento. Se guarda en `af.tema`. Oscuro con su preset predeterminado es el valor de partida, como se diseñó AgentForge.

- **Tema claro:** el bloque `[data-theme="light"]` de `tokens.css` ya tenía los colores de `tokens.md`, 1.1. El 2026-11-12 se leyó de la referencia en marcha, solo leyendo, lo que faltaba: las recetas de sombra del claro (vidrio, marco y tarjeta del compositor, con foco, fila elegida, enviar, buscador, grupo segmentado, pulgar del interruptor), los semánticos (`--error` `#f05151`, `--warning` `#ac830b`, `--success` `#58983f`, `--link` `#3e8ed1`), las gráficas, el diff y la sintaxis del claro, y el interruptor apagado (`--foreground` al 16 % sobre `--card`). La sombra de vidrio del claro es la de onyx (`0 14px 34px -10px` al 6 %), que en la referencia gana a la general que recoge `tokens.md`.
- **Presets** (`theme/presets.ts`): 8 oscuros (Catppuccin, Dracula, Gruvbox Material, Monokai, One Dark Pro, Tokyo Night, Solarized Dark, Vesper) y 4 claros (Catppuccin, Gruvbox Material, One Light, Solarized Light), más el predeterminado de cada modo, que es el tema base y no escribe nada. Los «Default Dark» y «Default Light» de la tabla de la referencia (`#101010` y `#F9F9F9`) se tratan allí como «sin preset», así que aquí no aparecen. Cada preset fija fondo, texto y acento, y `theme.ts` deriva el resto con las fórmulas de `tokens.md`, 1.4 (columna de contraste normal): las superficies mezclan blanco (oscuro) o casi negro (claro) con el fondo, y los tonos de texto mezclan el texto con el fondo. El texto sobre el acento se elige por contraste, salvo Gruvbox oscuro, que lo fija (`#141617`) junto con su color de código (`#a9b665`).
- **Sintaxis:** 18 tokens con los nombres de la referencia (`--syntax-comment`, `--syntax-keyword`, `--syntax-attr-name`…), cada clase de highlight.js con el suyo (`base.css`). Cada preset trae su tabla; el predeterminado usa la del tema base.
- **Terminal:** xterm no lee CSS; al cambiar de tema o de preset, las terminales abiertas toman los colores nuevos (`onThemeChange`).
- **Transiciones:** al cambiar de tema, las sombras del compositor (200 ms) y el fondo de las filas de la barra (150 ms) cambian con su transición de `motion.md`; el resto cambia en el acto.

`~estimado`: el pulgar del interruptor, blanco en claro (la referencia solo da su sombra).

**Contraste** (WCAG 2), calculado con las fórmulas de la derivación (`presetPalette`, Vitest). `temas.spec.js` mide el del cuerpo y el de la fila elegida en la ventana real, sobre el estilo computado y ya acabadas las transiciones, y coinciden:

| Preset | Cuerpo sobre fondo | Cuerpo sobre tarjeta | Fila elegida | Secundario sobre fondo | Texto sobre el acento |
|---|---|---|---|---|---|
| Oscuro predeterminado | 20,14 | 18,53 | 16,41 | 10,77 | 4,57 |
| Catppuccin | 9,92 | 8,62 | 7,34 | 6,03 | 6,84 |
| Dracula | 13,36 | 11,58 | 9,93 | 7,82 | 5,90 |
| Gruvbox Material | 10,04 | 8,94 | 7,74 | 5,88 | 7,04 |
| Monokai | 13,94 | 12,13 | 10,29 | 8,13 | **3,93** |
| One Dark Pro | 6,57 | 5,69 | 4,87 | **4,25** | 5,92 |
| Tokyo Night | 8,10 | 7,11 | 6,11 | 4,95 | 6,79 |
| Solarized Dark | 5,61 | 4,91 | **4,25** | **3,64** | **4,08** |
| Vesper | 19,03 | 17,22 | 14,94 | 10,24 | 12,58 |
| Claro predeterminado | 19,78 | 19,78 | 19,78 | 10,44 | 4,72 |
| Catppuccin (claro) | 6,75 | 7,59 | 7,59 | **4,01** | 5,41 |
| Gruvbox Material (claro) | 9,88 | 10,57 | 10,57 | 5,29 | 4,64 |
| One Light | 10,40 | 11,05 | 11,05 | 5,49 | 4,89 |
| Solarized Light | 7,51 | 8,04 | 8,04 | **4,32** | 4,61 |

El texto del cuerpo (las respuestas del agente, en `--foreground`) pasa 4,5:1 en todos, sobre el fondo, la tarjeta y el lienzo: es lo que pide `plan.md`. En negrita, lo que no llega a 4,5:1 con la derivación de la referencia: el texto secundario en cuatro presets, la conversación elegida de la barra lateral en Solarized Dark y el texto sobre el acento en Monokai y Solarized Dark. No se ha corregido: son los valores de la referencia, y cambiarlos es decisión del dueño.

### Atajos

Un registro (`ui/src/shortcuts.ts`) da las teclas, el nombre y el grupo de cada acción. De él salen el oyente de la ventana, el atajo de cada tooltip, de los menús y de los comandos del buscador, y Ajustes → Atajos, que los lista por grupos con un campo para filtrarlos (`Ctrl+?` lleva allí). Cada acción la registra el componente que sabe hacerla (`useShortcut`); con el chat dividido, los del compositor los atiende el panel enfocado.

| Grupo | Acción | Atajo |
|---|---|---|
| Navegación | Buscar conversaciones | `Ctrl+K` |
| | Buscar archivos | `Ctrl+P` |
| | Selector de comandos | `Ctrl+Mayús+P` |
| | Conversación nueva | `Ctrl+N`, `Ctrl+Mayús+O`, `Ctrl+Mayús+L` |
| | Atrás y adelante | `Alt+←`, `Alt+→`; `Ctrl+[`, `Ctrl+]` |
| | Conversación anterior y siguiente | `Alt+↑`, `Alt+↓` |
| | Lo siguiente que te necesita | `Ctrl+Mayús+J` (propio) |
| | Ajustes | `Ctrl+,` |
| | Atajos de teclado | `Ctrl+?` |
| Conversación | Escribir en la conversación | `Ctrl+L`, `Ctrl+I` |
| | Agente y modelo, proyecto, entorno | `Ctrl+/`, `Ctrl+;`, `Ctrl+.` |
| | Archivar y fijar la conversación abierta | `Ctrl+Alt+A`, `Alt+Mayús+P` |
| Distribución | Barra lateral | `Ctrl+B` |
| | Abrir una terminal | `Ctrl+J`, `` Ctrl+` `` |

- **Teclados:** un símbolo vale con o sin Mayús y, con Ctrl, también con AltGr: en un teclado español `/`, `;` y `?` piden Mayús y `[` pide AltGr. La terminal es la tecla física de «`», que en español es «º»; su nombre se lee del teclado (`navigator.keyboard`).
- **Dentro de una terminal** sus teclas son suyas (`Ctrl+L`, `Ctrl+P`, `Ctrl+N`, `Ctrl+J`…); solo pasan `Ctrl+K`, `Ctrl+B`, `Ctrl+Mayús+J`, `Ctrl+,` y `Ctrl+?`.
- **Con un diálogo, un menú o el buscador abiertos** no cuenta ninguno, salvo los del buscador: `Ctrl+K`, `Ctrl+P` y `Ctrl+Mayús+P` cambian su modo.
- **Archivar y fijar** actúan sobre la conversación abierta: solo su menú enseña los atajos.
- **Sin equivalente:** Automations, pestaña nueva y reabrir pestaña, cerrar pestaña, mover una conversación, pestañas del panel, ventana nueva y salir, dictado y voz, buscar en el panel, añadir la selección al chat, dividir con `Ctrl+D` (pide elegir otra conversación), panel lateral y de resumen, maximizar, pestaña de terminal nueva, dividir terminal y el zoom.

### Comprobación

`e2e/tests/temas.spec.js`: el claro aplica los colores y sombras leídos (estilo computado), se recuerda al recargar; cada uno de los 14 presets pasa 4,5:1 en el cuerpo, medido en la ventana (la fila elegida se apunta), y la terminal toma su fondo; con «Sistema» sigue a `prefers-color-scheme` y cada modo conserva su preset. Capturas en `capturas/ag7/` (`CAPTURAS=1`). `e2e/tests/atajos.spec.js`: cada atajo del registro hace lo suyo, Ajustes → Atajos los lista y filtra, y los tooltips y menús enseñan el atajo. Vitest prueba la derivación, el contraste de cada preset, el guardado y el reconocimiento de teclas (incluidas las de un teclado español).

**De paso:** en un compositor estrecho (el chat junto a un panel), el aviso «sin Git» y su botón se montaban sobre «Directo». Ahora el aviso se recorta primero, luego los selectores de proyecto y carpetas, y el botón queda entero. Y el historial de atrás y adelante se apunta antes de pintar: `Ctrl+[` pulsado justo después de elegir una conversación ya volvía a la anterior equivocada.

**Verificación (2026-11-12):** `npm --prefix ui run typecheck` sin errores; `npm --prefix ui run test`, 242 tests en 23 archivos; `e2e/compilar.ps1`; la suite completa de Playwright, 129 de 132 (fallaron `dividir.spec.js`, «tres paneles», con la ventana cerrada a media prueba como en la fase 5, y dos de `permisos.spec.js` al comprobar que no quedaban procesos tras cerrar; los tres pasan al repetirlos). Después de los dos últimos ajustes del compositor: `atajos`, `temas`, `raices`, `permisos`, `dividir` y `nueva-conversacion`, 42 de 42, y `temas` y `raices` otra vez, 14 de 14.

## Diferencias que quedan

De comparar `capturas/ag3/comparar-*.png` con la referencia:

1. **Paneles:** cerrado en la fase 4.4, con el lienzo en lugar del panel lateral (ver su apartado).
2. **Inicio y compositor:** cerrado en la fase 4.1, salvo lo justificado en su apartado; el brillo radial espera la decisión del dueño.
3. **Conversación:** cerrado en la fase 4.2, salvo valorar, deshacer, las menciones con icono y el plegado de mensajes largos (ver su apartado).
4. **Barra lateral:** el proyecto no tiene emoji propio ni menú de opciones; no hay filas de Automations y Customizations (fuera de alcance).
5. **Marca:** monograma «AF» en texto hasta que haya logo.
6. **Componentes base:** desde la fase 4 los usan todas las pantallas. Quedan `title` solo en textos truncados que no son botones (rutas, el estado de una conversación de la barra lateral), donde el tooltip nativo enseña el texto entero, y las casillas del equipo y del editor de roles son nativas en `--primary`: no hay casilla entre los componentes base.
7. **Lo que el núcleo no da** (fase 4): la hora de fin de cada turno, el nombre del usuario, valorar y deshacer, mover una conversación de proyecto, descargas y captura del navegador, y los datos de uso, esfuerzo y subagentes del selector de modelo. Cada pantalla lo cuenta en su apartado.
8. **Pendiente del dueño:** si se queda el brillo radial del inicio, que la referencia declara pero no enseña (4.1, diferencia 1).
9. **Movimiento** (fase 5): la ventana aún no lanza avisos, así que su movimiento solo se ve en la galería (`ui/galeria.html`). Los tests miden sus clases y Vitest su ciclo.
10. **Temas** (fase 6): sin contraste fuerte (no se pidió). Con la derivación de la referencia, el texto secundario de cuatro presets, la conversación elegida en Solarized Dark y el texto sobre el acento de Monokai y Solarized Dark quedan por debajo de 4,5:1 (ver «Temas»).
11. **Atajos** (fase 6): no se reasignan, a diferencia de la referencia, y los que no tienen equivalente no están (ver «Atajos»).

## Provisional

Los iconos de proveedor son una letra sobre un color, y los presets «Diario» y «Rápido» son ejemplos. Conversaciones, rutas y cifras son datos de ejemplo.
