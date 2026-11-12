# Tokens

Marcas de fuente: **CSS**, **DOM**, **JS** y `~estimado` (ver `README.md`).

## 1. Color

Antigravity tiene un solo sistema de temas, «onyx», con cuatro variantes: claro u oscuro, y contraste normal o fuerte. Los presets solo cambian tres entradas (fondo, texto y acento) y el resto se deriva.

### 1.1 Tema base (JS, tabla `onyx`)

| Variable | Oscuro | Oscuro fuerte | Claro | Claro fuerte |
|---|---|---|---|---|
| `--background` | `#070708` | `#050507` | `#FFFFFF` | `#FFFFFF` |
| `--foreground` | `#FFFFFF` | `#FFFFFF` | `#0A0A0C` | `#000000` |
| `--primary` | `#2F71E3` | `#2F71E3` | `#2F75C3` | `#2560A3` |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` |
| `--shell`, `--sidebar` | `#111114` | `#121216` | `#FAFAFA` | `#F3F3F3` |
| `--sidebar-secondary` | blanco 9 % | blanco 13,5 % | `rgb(10 10 12)` 7,5 % | 11,5 % |
| `--sidebar-muted` | blanco 4,8 % | blanco 8 % | `rgb(10 10 12)` 4,2 % | 7 % |
| `--secondary` | blanco 7,5 % | blanco 11,5 % | `rgb(10 10 12)` 6 % | 9,5 % |
| `--secondary-foreground` | `#BCBDC6` | `#EAEBF1` | `#3F3F46` | `#27272A` |
| `--muted` | blanco 4,2 % | blanco 6,8 % | `rgb(10 10 12)` 3,8 % | 6 % |
| `--muted-foreground` | `#87888F` | `#A8A9B2` | `#71717A` | `#52525B` |
| `--placeholder` | `#636470` | `#888990` | `#8E8E95` | `#71717A` |
| `--card`, `--glass` | `#131317` | `#17171C` / `#16161A` | `#FFFFFF` | `#FFFFFF` |
| `--card-border` | blanco 8 % | blanco 13 % | `rgb(10 10 12)` 7 % | 12 % |
| `--border` | blanco 6 % | blanco 11 % | `rgb(10 10 12)` 6 % | 11 % |
| `--glass-border` | blanco 8,5 % | blanco 14 % | `rgb(10 10 12)` 6,5 % | 11,5 % |
| `--glass-highlight` | blanco 8,5 % | blanco 12 % | blanco 100 % | blanco 100 % |
| `--scrim` | negro 64 % | negro 76 % | `rgb(10 10 12)` 28 % | 38 % |

Superficies del compositor y de la selección (JS):

| Variable | Oscuro | Claro |
|---|---|---|
| `--onyx-frame` | `#0D0D11` | `#F9F9F9` |
| `--onyx-well` | `#111115` | `rgb(10 10 12 / 0.055)` |
| `--onyx-raised` | `#15151A` | `#FFFFFF` |
| `--onyx-selected` | `#1F1F24` | `#FFFFFF` |
| `--onyx-key` | `#24252A` | `#FFFFFF` |

### 1.2 Semánticos y fijos (CSS, tema oscuro en vivo)

| Variable | Valor |
|---|---|
| `--error` | `#de5555` |
| `--warning` | `#f3c949` |
| `--success` | `#7aae66` |
| `--link` | `#6a9fcb` |
| `--code-foreground` | `color-mix(in oklab, var(--secondary-foreground) 65%, var(--primary))` |
| `--home-glow` | `color-mix(in srgb, var(--primary) 11%, transparent)` |
| `--card-edge` | blanco 10 % (oscuro) · negro 12 % (claro) |
| `--sash-line` | blanco 22 % (oscuro) · negro 8,5 % (claro) |
| `--sash-glow` | blanco 5 % (oscuro) · negro 2 % (claro) |
| `--focus-ring-color` | `color-mix(in srgb, var(--primary) 38%, transparent)` |
| `--nux-focus-ring` | `color-mix(in srgb, var(--primary) 55%, transparent)` |
| `--editor-selection-background` | `rgba(47 113 227 / 0.4)` |
| Diff, línea añadida y borrada | `#1e863829` · `#ff00001f` |
| Diff, texto añadido y borrado | `#1e86383c` · `#ff000034` |

Tema claro (JS, leído el 2026-11-12): `--error` `#f05151`, `--warning` `#ac830b`, `--success` `#58983f`, `--link` `#3e8ed1`; gráficas `#1d4ed8` · `#b45309` · `#15803d` · `#7e22ce` · `#be123c` · `#0369a1`; diff, líneas `#66e87b1f` · `#f5918233` y texto `#66e87b38` · `#f5918240`; selección del editor, el acento al 34 % (40 % en oscuro).
| Búsqueda, coincidencia y actual | `rgba(234 179 8 / 0.35)` · `rgba(249 115 22 / 0.5)` |
| Pulgar de la barra de desplazamiento | `rgba(128,128,128,0.38)` |
| `--color-orange`, `--color-gold`, `--color-green` | `#e8975f` · `#cab43e` · `#7aae66` |
| Gráficas `--chart-1` a `-6` | `#60a5fa` · `#fbbf24` · `#34d399` · `#c084fc` · `#fb7185` · `#38bdf8` |

### 1.3 Presets (JS)

Cada preset fija fondo, texto y acento.

| Preset oscuro | Fondo | Texto | Acento |
|---|---|---|---|
| Default Dark (es el tema base de 1.1) | `#070708` | `#FFFFFF` | `#2F71E3` |
| Legacy Dark | `#101010` | `#cccccc` | `#007acc` |
| Catppuccin | `#24273A` | `#CAD3F5` | `#C6A0F6` |
| Dracula | `#282A36` | `#F8F8F2` | `#BD93F9` |
| Gruvbox Material | `#141617` | `#d4be98` | `#e78a4e` (texto sobre acento `#141617`, código `#a9b665`) |
| Monokai | `#272822` | `#F8F8F2` | `#F92672` |
| One Dark Pro | `#282C34` | `#ABB2BF` | `#61AFEF` |
| Tokyo Night | `#1A1B26` | `#A9B1D6` | `#7AA2F7` |
| Solarized Dark | `#002B36` | `#93A1A1` | `#268BD2` |
| Vesper | `#101010` | `#FFFFFF` | `#FFC799` |

| Preset claro | Fondo | Texto | Acento |
|---|---|---|---|
| Legacy Light | `#F9F9F9` | `#101010` | `#007acc` |
| Catppuccin | `#EAECF0` | `#4C4F69` | `#8839EF` |
| Gruvbox Material | `#f9f5d7` | `#4f3829` | `#c35e0a` |
| One Light | `#F5F5F5` | `#383A42` | `#4078F2` |
| Solarized Light | `#FAF4E5` | `#435155` | `#CB4B16` |

«Default Dark» y «Default Light» (las filas Legacy) no se aplican como preset: la referencia trata un preset igual a la tabla base o a esos valores como «sin preset» y deja la tabla base de 1.1 (JS, leído el 2026-11-12). Por eso la instancia en vivo, con «Default Dark» activo, enseña `#070708` y no `#101010`.

### 1.4 Derivación desde un fondo personalizado (JS)

Con un fondo `B` distinto del base, en oscuro cada superficie es `color-mix(in srgb, #ffffff P, B)`. Los pares son contraste normal y fuerte.

| Superficie | P |
|---|---|
| `--shell`, `--sidebar` | 4 % · 4,6 % |
| `--card`, `--glass` | 4,8 % · 6,6 % |
| `--onyx-frame` | 2,4 % · 3 % |
| `--onyx-well` | 4 % · 4,6 % |
| `--onyx-raised` | 5,6 % · 7 % |
| `--onyx-selected` | 9,6 % · 11 % |
| `--onyx-key` | 11,4 % · 13 % |

En claro: `--shell` y `--sidebar` son `color-mix(in srgb, #0a0a0c P, B)` con P = 2 % · 4,8 %; `--onyx-frame` usa 2,4 % · 4,8 %; `--card`, `--glass` y las superficies elevadas son `color-mix(in srgb, B 30%, #ffffff)`.

Con un texto personalizado `T`, los tonos son `color-mix(in srgb, T P, fondo)`:

| Tono | Oscuro | Claro |
|---|---|---|
| `--secondary-foreground` | 73 % · 91 % | 78 % · 88 % |
| `--muted-foreground` | 51 % · 65 % | 57 % · 70 % |
| `--placeholder` | 37 % · 52 % | 45 % · 57 % |

`--primary-foreground` se elige por contraste: blanco si contrasta más con el acento que el fondo, y el fondo en caso contrario.

### 1.5 Resaltado de sintaxis (JS, preset Default Dark)

| Token | Color | Token | Color |
|---|---|---|---|
| comment | `#8292a2` | keyword | `#66d9ef` |
| punctuation, operator, variable | `#f8f8f2` | function, className, attrValue | `#e6db74` |
| property, tag, constant, deleted | `#f92672` | string, inserted, attrName, builtin | `#a6e22e` |
| number | `#ae81ff` | regex | `#fd971f` |

Los demás presets traen su propia tabla (JS, leídas el 2026-11-12): 18 colores por preset, en `ui/src/theme/presets.ts`. Un preset sin tabla usa la del tema base de su modo. La del claro base: comment `slategray`; punctuation `#999`; property, deleted, tag, constant y number `#905`; inserted, string, attrName y builtin `#5c8a00`; operator `#9a6e3a`; variable y regex `#e90`; attrValue y keyword `#07a`; function y className `#dd4a68`. El texto sin token va en `--foreground`.

## 2. Tipografía

### 2.1 Familias (CSS)

| Uso | Pila |
|---|---|
| Interfaz | `"Google Sans Flex", "Google Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` |
| Código y terminal | `'Google Sans Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace` |
| Alternativas en Ajustes | `Inter` y `system-ui` |

Las carga de Google Fonts: Google Sans Flex (ejes ROND, opsz, slnt, wdth, wght), Google Sans Code (wght 300 a 800), Google Sans e Inter.

Licencias, comprobadas en `github.com/google/fonts`:

| Fuente | Licencia | Se puede empaquetar |
|---|---|---|
| Google Sans Flex | SIL OFL 1.1 (`ofl/googlesansflex/OFL.txt`) | Sí |
| Google Sans Code | SIL OFL 1.1 (`ofl/googlesanscode/OFL.txt`) | Sí |
| Inter | SIL OFL 1.1 | Sí |
| Google Sans | Hay un `ofl/googlesans/OFL.txt` en el repositorio; no se leyó su texto | Pendiente de confirmar. No hace falta: Flex va primero en la pila |

### 2.2 Ajuste de Google Sans Flex (CSS)

| Contexto | `wdth` | `ROND` | Peso de negrita |
|---|---|---|---|
| Texto de interfaz | 92 | 0 | 490 |
| `h1`, `h2` | 100 | 20 | 650 |
| `h3` a `h6` | 94 | 20 | 650 |
| Cursiva | `slnt` −10 | | |

`font-variant-ligatures: no-contextual`.

Pesos con Flex: light 250 · normal 350 · medium 450 · semibold 550 · bold 650 · black 850. Dentro de código vuelven a 300, 400, 500, 600, 700 y 900.

### 2.3 Escala (CSS; base 16 px, multiplicada por `--app-font-scale`)

| Token | Tamaño | Interlineado | Uso observado (DOM) |
|---|---|---|---|
| `text-xs` | 11 px | 16 px | |
| `text-sm` | 12 px | 16 px | Antigüedad, selectores del compositor, cabecera de sección, tooltip |
| `text-compact` | 13 px | 18,57 px | Entradas de menú |
| `text-base` | 14 px | 20 px | Cuerpo de la interfaz, filas, botones |
| `text-lg` | 16 px | 24 px | Título de diálogo |
| `text-xl` | 18 px | 28 px | |
| `text-2xl` | 20 px | 28 px | `h1` de markdown (peso 550) |
| `text-3xl` | 24 px | 32 px | Saludo de inicio (`letter-spacing` −0,36 px) |

Otros valores observados (DOM): cuerpo de la respuesta 14/22,75 · campo del compositor 14/24 · código en línea 12,6 px (`0.9em`) · terminal 13/15,2 · salida de herramienta en mono 12/16.

Espaciado entre letras (CSS): `tight` −0,025em · `normal` 0 · `wide` 0,025em · `wider` 0,05em. La cabecera de sección mide −0,18 px a 12 px (DOM).

## 3. Espaciado y medidas

Unidad base `--spacing: 0.25rem` (4 px). Valores observados en el DOM:

| Elemento | Medida |
|---|---|
| Barra de menús | 35 px de alto, relleno horizontal 8, separación 4 |
| Franja de herramientas | 40 px de alto |
| Barra lateral | 275 px de ancho, relleno horizontal 8 |
| Fila de la barra lateral | 32 px de alto, separación 6 entre las tres primeras |
| Fila de conversación | relleno 5 / 8 / 6 / 30 |
| Botón de icono | 20, 24 y 28 px (`icon-sm`, `icon`, `icon-lg`) |
| Botón de texto pequeño | 28 px de alto, relleno horizontal 10, separación 6 |
| Tarjeta de contenido | 8 px de margen abajo y a la derecha (`--card-gap`) |
| Columna de conversación | 768 px (`--max-conversation-width`) |
| Artefactos | 896 px (`--max-artifact-width`) |
| Menú | relleno 4, separación 1, ancho mínimo 160, entrada de 27 px con relleno 4 / 8 / 4 / 6 y separación 6 |
| Separador de menú | 1 px, margen vertical 4, sangrado −4 |
| Selector rápido | 640 px de ancho, a 204 px del borde superior (25 % del alto), filas de 32 px con relleno 4 × 10 |
| Modal de Ajustes | 1024 px de ancho máximo, 80 % del alto máximo |
| Compositor | marco con relleno 1, tarjeta con relleno 4, campo con relleno 8, controles de 28 px |
| Tooltip | relleno 4 × 8 |
| Interruptor | 44 × 24 |
| Barra de desplazamiento | carril de 12 px, pulgar de 6 px |

## 4. Radios

| Token (CSS) | Valor | Uso observado (DOM) |
|---|---|---|
| `--radius-xs` | 2 px | |
| `--radius-sm` | 4 px | Código en línea, muestra de color |
| `--radius-md` | 6 px | Píldora de archivo, campo del compositor |
| `--radius-lg` | 8 px | Filas de la barra lateral, filas del selector rápido |
| `--radius-xl`, `--card-radius` | 12 px | Tarjeta de contenido, selector rápido |
| `--radius-2xl` | 16 px | |
| `--nux-radius-md` | 12 px | Menús y desplegables |
| Entrada de menú | 7 px | `--nux-radius-md` menos 5 px de inserción |
| `--nux-radius-lg` | 16 px | Tooltip |
| `--nux-radius-xl`, `--nux-composer-radius` | 20 px | Tarjeta del compositor, globo del usuario |
| `--nux-composer-frame-radius` | 21 px | Marco del compositor |
| `--nux-radius-2xl` | 24 px | Diálogos |
| `--nux-radius-pill` | 9999 px | Todos los botones, desplegables, campos y grupos segmentados |

## 5. Bordes

- Ancho de 1 px CSS, que a escala 1,25 se dibuja como 0,8 px (DOM).
- Color por defecto `--border`. Superficies flotantes: `--glass-border`.
- Filo de la tarjeta de contenido: sombra interior de 0,5 px en `--card-edge`.

## 6. Sombras (CSS)

| Nombre | Oscuro | Claro |
|---|---|---|
| `--glass-shadow` | `0 20px 44px -12px rgb(0 0 0 / 0.375), 0 3px 10px -2px rgb(0 0 0 / 0.275)` | `0 12px 32px -12px rgb(16 32 80 / 0.18), 0 2px 6px -2px rgb(16 32 80 / 0.06)` |
| `--nux-chip-shadow` | `0 4px 12px -4px rgb(0 0 0 / 0.5), 0 1px 2px rgb(0 0 0 / 0.3)` | `0 4px 12px -4px rgb(16 24 40 / 0.16), 0 1px 2px rgb(16 24 40 / 0.06)` |
| `--peek-shadow` | `8px 0 28px -6px rgb(0 0 0 / 0.55)` | `8px 0 24px -8px rgb(0 0 0 / 0.16)` |
| Diálogo (`shadow-2xl`) | `0 25px 50px -12px rgb(0 0 0 / 0.25)` | igual |

Recetas por componente, tema oscuro:

| Componente | `box-shadow` |
|---|---|
| Menú, desplegable | `inset 0 1px 0 var(--glass-highlight), var(--glass-shadow)` |
| Tooltip | `inset 0 1px 0 var(--glass-highlight), var(--nux-chip-shadow)` |
| Selector rápido | `inset 0 1px 0 rgb(255 255 255 / 0.12), 0 0 0 4px rgb(255 255 255 / 0.03), var(--glass-shadow)` |
| Marco del compositor | `inset 0 1px 2px rgb(0 0 0 / 0.275), 0 0 0 4px var(--onyx-frame), 0 0 0 5px rgb(255 255 255 / 0.065), 0 18px 40px -12px rgb(0 0 0 / 0.36), 0 2px 8px -2px rgb(0 0 0 / 0.25)` |
| Tarjeta del compositor | `inset 0 1px 0 rgb(255 255 255 / 0.08), 0 0 0 1px rgb(255 255 255 / 0.075), 0 3px 10px -2px rgb(0 0 0 / 0.275), 0 1px 3px rgb(0 0 0 / 0.224)` |
| Tarjeta del compositor con foco | `inset 0 1px 0 rgb(255 255 255 / 0.11), 0 0 0 1px rgb(255 255 255 / 0.106), 0 6px 16px -3px rgb(0 0 0 / 0.325), 0 2px 4px rgb(0 0 0 / 0.25)` |
| Fila seleccionada | `inset 0 1px 0 rgb(255 255 255 / 0.067), inset 0 0 0 1px rgb(255 255 255 / 0.06)` sobre `--onyx-selected` |
| Botón de enviar | `inset 0 1px 0 rgb(255 255 255 / 0.28), inset 0 -1.5px 0 rgb(0 0 0 / 0.11), 0 1px 2px rgb(0 0 0 / 0.176), 0 4px 12px -4px rgb(0 0 0 / 0.224)` |
| Globo del usuario | `inset 0 1px 0 rgb(255 255 255 / 0.086), 0 0 0 1px rgb(255 255 255 / 0.086)` |
| Grupo segmentado | `inset 0 1px 2px rgb(0 0 0 / 0.25)` con fondo `#111115` |

Recetas del tema claro (CSS, `body[data-newux-theme="onyx"]` sin `.dark`, leídas el 2026-11-12):

| Componente | `box-shadow` |
|---|---|
| `--glass-shadow` de onyx (gana a la general de arriba) | `0 14px 34px -10px rgb(10 10 12 / 0.06), 0 2px 6px -1px rgb(10 10 12 / 0.025)` |
| Selector rápido | `inset 0 1px 0 var(--glass-highlight), 0 0 0 4px rgb(10 10 12 / 0.04), var(--glass-shadow)` |
| Marco del compositor | `inset 0 1px 2px rgb(10 10 12 / 0.015), 0 0 0 4px var(--onyx-frame), 0 0 0 5px rgb(10 10 12 / 0.065), 0 12px 28px -10px rgb(10 10 12 / 0.04), 0 2px 6px -1px rgb(10 10 12 / 0.02)` |
| Tarjeta del compositor | `inset 0 1px 0 #fff, 0 0 0 1px rgb(10 10 12 / 0.06), 0 2px 6px -1px rgb(10 10 12 / 0.03), 0 1px 2px rgb(10 10 12 / 0.02)` |
| Tarjeta del compositor con foco | `inset 0 1px 0 #fff, 0 0 0 1px rgb(10 10 12 / 0.09), 0 4px 12px -2px rgb(10 10 12 / 0.04), 0 1px 3px rgb(10 10 12 / 0.024)` |
| Fila seleccionada | `inset 0 1px 0 #fff, inset 0 0 0 1px rgb(10 10 12 / 0.055)` |
| Botón de enviar | `inset 0 1px 0 rgb(255 255 255 / 0.32), inset 0 -1.5px 0 rgb(0 0 0 / 0.125), 0 1px 2px rgb(10 10 12 / 0.12), 0 4px 10px -2px rgb(10 10 12 / 0.11)` |
| Globo del usuario (en los dos temas) | `inset 0 1px 0 var(--glass-highlight), 0 0 0 1px var(--glass-border), var(--glass-shadow)` sobre `--glass` |
| Grupo segmentado | `inset 0 1px 2px rgb(10 10 12 / 0.02)` sobre `--onyx-well`, borde `rgb(10 10 12 / 0.06)` |
| Pulgar del interruptor | `0 1px 2px rgb(0 0 0 / 0.18), 0 0 0 0.5px rgb(0 0 0 / 0.04)`; el interruptor apagado, `--foreground` al 16 % sobre `--card` |

## 7. Desenfoque y opacidad (CSS)

| Superficie | `backdrop-filter` |
|---|---|
| Menús y tooltips | `blur(20px) saturate(1.6)` |
| Selector rápido | `blur(40px) saturate(1.8)` |
| Tarjeta del compositor (tema anterior a onyx) | `blur(24px) saturate(1.6)`; onyx lo desactiva |

Con `prefers-reduced-transparency: reduce` o sin soporte de `backdrop-filter`, las superficies usan `--card` opaco.

Opacidades: deshabilitado 50 % · antigüedad 60 % · «See all» 75 % · marca de inicio 15 % (oscuro) y 20 % (claro).

Brillo de inicio: `radial-gradient(62% 38% at 50% 0%, var(--home-glow) 0%, color-mix(in srgb, var(--home-glow) 32%, transparent) 52%, transparent 100%)`.

## 8. Capas (`z-index`, CSS)

| Capa | Valor |
|---|---|
| Filo de la tarjeta | 45 |
| Barra de desplazamiento, controles sobre la barra lateral | 50 |
| Selector rápido | 4800 |
| Capas intermedias sin identificar | 2500, 4900, 5000, 5100, 5999 |
| Menús y desplegables | 6000 |
| Toasts | 7000 |
| Capa sin identificar | 7050 |
| Tooltip | 8000 |
| Capas superiores sin identificar | 8500, 9999 |

## 9. Tamaños de icono (DOM)

14 px (chevrones, indicadores de submenú) · 16 px (filas, menús, botones) · contenedores de 20, 24 y 28 px.
