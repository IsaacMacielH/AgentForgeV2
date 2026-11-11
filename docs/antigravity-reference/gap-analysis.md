# Análisis de brechas

Compara Antigravity 2.31.0 con AgentForge a 2026-11-11. «AgentForge hoy» incluye los cambios del chat que están sin confirmar en la carpeta principal (`ui/src/index.css`, `Transcript.tsx`, `Composer.tsx` y otros), porque ya acercan el panel del chat a Antigravity.

Esfuerzo: **S** menos de un día · **M** de uno a tres días · **L** más de tres días.

## 1. Sistema

| Componente | Antigravity | AgentForge hoy | Brecha | Esfuerzo |
|---|---|---|---|---|
| Tokens de color | Un tema «onyx» con variables semánticas (`--background`, `--card`, `--sidebar`, `--onyx-*`), claro y oscuro, dos contrastes | Dos paletas: `@theme` grafito para la aplicación y `.chat` casi negra para el chat. Solo oscuro | Unificar en una paleta con los nombres y valores de Antigravity. Quitar la paleta grafito y el ámbar como acento | M |
| Temas | Claro, oscuro y sistema; contraste; 10 presets oscuros y 5 claros; fondo, texto y acento a medida | Solo oscuro, sin ajuste | Tema claro, contraste, presets y derivación por `color-mix` | L |
| Tipografía | Google Sans Flex con `wdth` 92 y pesos 350, 450, 550 y 650; Google Sans Code | `Inter` y `JetBrains Mono` declaradas pero sin archivos: en una máquina sin ellas cae a Segoe UI y Consolas | Empaquetar Flex y Code (OFL) y aplicar los ejes | M |
| Escala tipográfica | 11, 12, 13, 14, 16, 18, 20 y 24 px | 12, 12,5, 13, 14, 15 y 30 px | Adoptar la escala | S |
| Radios | Píldora en todos los controles; 12 en menús y tarjetas; 20 y 21 en el compositor; 24 en diálogos | 8 en controles, 12 en tarjetas, 16 en el compositor | Adoptar los radios | S |
| Sombras | Recetas de varias capas con filo de luz interior | Bordes planos; sombras solo en el chat | Adoptar las recetas | M |
| Iconos | Material Symbols, relleno, 14 y 16 px | SVG propios de trazo 1,4 en rejilla de 14, repartidos por `icons.tsx`, `Sidebar.tsx` y `SearchPalette.tsx` | Sustituir por Material Symbols en un solo módulo | M |
| Movimiento | Curvas expo-out y onyx; menús en 150 ms con desplazamiento de 8 px y escala; tarjeta en 500 ms | 120, 180 y 260 ms sin curvas definidas; el buscador entra en 150 ms | Adoptar curvas, duraciones y entradas | M |
| Foco | Anillo de 2 px en el acento al 55 %, solo con teclado | Contorno ámbar de 2 px | Cambiar color | S |
| Barras de desplazamiento | Superpuestas, pulgar de 6 px, aparecen al pasar el ratón | Nativas de 10 px, siempre visibles | Componente de barra superpuesta | M |

## 2. Estructura de la ventana

| Componente | Antigravity | AgentForge hoy | Brecha | Esfuerzo |
|---|---|---|---|---|
| Lienzo | Fondo `--shell` con el contenido en una tarjeta insertada de radio 12 | Barra lateral y contenido a ras, separados por una línea | Tarjeta insertada con filo de 0,5 px | M |
| Barra de menús | Cuatro menús en el DOM, 35 px | Barra de título propia sin menús (decisión D8: paleta en lugar de menús) | Añadir la barra contradice D8. Lo decide el dueño | S |
| Franja de herramientas | Logo, barra, atrás, adelante, buscar; miga; pestañas del panel a la derecha | Nombre, plegar y buscar a la izquierda; título y cinco enlaces de texto a la derecha | Atrás y adelante, miga, botones de icono | M |
| Barra lateral | 275 px, filas de 32 px, acciones al pasar el ratón, antigüedad, «See all», Ajustes abajo | 340 px aprox., filas más altas, estado de conexión abajo | Medidas, antigüedad en la fila, «See all» | M |
| Barra plegada | Se asoma sobre el contenido al acercar el ratón | Se oculta | Asomar con sombra | M |
| Divisores | Línea con brillo que aparece a los 60 ms | Línea fija | Estilo del divisor | S |
| Paneles | Un panel lateral con pestañas; maximizable | Lienzo con divisiones movibles y apilables (decisión D2) | El modelo es distinto. Ver 6.1 | L |

## 3. Pantallas

| Pantalla | Antigravity | AgentForge hoy | Brecha | Esfuerzo |
|---|---|---|---|---|
| Inicio | Marca atenuada, saludo de 24 px, brillo radial y compositor centrado abajo | Compositor abajo, sin saludo ni marca | Saludo, marca y brillo | S |
| Compositor | Marco y tarjeta; proyecto y entorno en el marco; `+`, modelo, permisos, voz y enviar en una fila | Tarjeta con campo, agente y modo; debajo, franja con ruta, Git, Añadir archivos y Directo u Orquestar como enlaces subrayados | Rehacer la composición con las dos capas y con selectores en píldora. Orquestar y el equipo no existen en Antigravity: necesitan sitio propio | L |
| Selector de modelo | Lista con esfuerzo, etiquetas, uso y subagentes | `AgentPicker` con agente y modelo | Estilo de menú y submenús | M |
| Selector de permisos | Cuatro niveles con descripción | Desplegable de modo | Estilo y descripciones | S |
| Conversación | Ver `inventory.md`, apartado 7 | Muy cercana tras el trabajo del 2026-11-10 | Faltan: navegador de turnos, valorar, deshacer hasta un mensaje, menciones con icono de tipo, plegado de mensajes largos | M |
| Tarjeta de aprobación | Sin observar | Tarjeta sobre el compositor | Solo adaptar tokens | S |
| Selector rápido | 640 px, cuatro modos con botón de prefijo, filas de 32 px | `SearchPalette` con la misma idea y modos | Medidas, radios, sombra y desenfoque | S |
| Ajustes | Modal de 1024 px con navegación lateral y secciones en tarjetas | Página única con todo seguido; Roles aparte | Modal con navegación, y controles nuevos: interruptor, segmentado, desplegable | L |
| Ajustes → Apariencia | Tema, contraste, fuente, tamaño, preset y tres colores | No existe | Sección nueva | M |
| Ajustes → Atajos | Lista editable con buscador | No existe; tres atajos fijos | Registro de atajos y editor | L |
| Menús | Vidrio, radio 12, entradas de 27 px con icono, submenús, atajos | `Menu.tsx` con filas de texto | Rehacer el estilo; añadir iconos y atajos | M |
| Tooltips | Píldora con atajo | Atributo `title` nativo | Componente de tooltip | M |
| Toasts | Pila abajo a la derecha | Avisos dentro del chat | Componente de toast | M |
| Terminal | Pestaña del panel, xterm con Google Sans Code de 13 px, lista de terminales | `TerminalPanel` con xterm | Fuente, colores y cabecera | S |
| Navegador | Barra con píldora de URL y cinco botones | `BrowserPanel` | Estilo de la barra | S |
| Revisión de cambios | Selector «Uncommitted», Push partido, lista de archivos | `DiffPanel` | Estilo. Push no aplica: en AgentForge solo publica el dueño | M |
| Inbox | No existe | `Inbox.tsx` | Propio de AgentForge: adaptar tokens | S |
| Equipo y roles | No existe | `Team.tsx`, `RolesSettings.tsx` | Propio: adaptar tokens y controles | M |
| Automations, Customizations, voz, Remote Control | Existen | No existen | Fuera de alcance: son producto, no interfaz | — |
| Onboarding | Animación de marca y pasos | No existe | Fuera de alcance salvo que el dueño lo pida | — |

## 4. Interacción

| Componente | Antigravity | AgentForge hoy | Brecha | Esfuerzo |
|---|---|---|---|---|
| Atajos | Unos 45, editables | `Ctrl+K`, `Ctrl+B`, `Ctrl+J` | Añadir los que tienen equivalente. `Ctrl+J` choca: en Antigravity abre la terminal y en AgentForge salta a lo pendiente | M |
| Navegación atrás y adelante | Historial de vistas | No existe | Historial en memoria | M |
| Menciones `@` y acciones `/` | Desplegables sobre el compositor | No existen | Dependen del núcleo. Fuera de la parte visual | L |
| Teclado en menús | Flechas, `Enter`, `Escape`, foco atrapado | Parcial | Completar en el componente base | M |

## 5. Lo que el stack no replica 1:1

AgentForge usa WebView2, que es Chromium igual que Electron. CSS, `backdrop-filter`, `color-mix`, fuentes variables y curvas de animación se comportan igual. Las diferencias reales son pocas:

| Tema | Diferencia | Aproximación |
|---|---|---|
| Versión del motor | Antigravity fija Chrome 152. WebView2 usa la versión instalada en la máquina, que se actualiza sola | Todo lo usado existe desde Chrome 123 (`color-mix`, `@starting-style`, consultas de contenedor). No hace falta alternativa |
| Fuentes | Antigravity las descarga de Google Fonts. La CSP de AgentForge no permite orígenes remotos, y la aplicación debe funcionar sin red | Empaquetar los `woff2` variables en `ui/` con su `OFL.txt`. El resultado es idéntico |
| Suavizado de texto | Electron y WebView2 usan DirectWrite. Puede variar con ClearType y la escala de la pantalla | Ninguna: es propio de cada máquina. Comparar capturas a la misma escala |
| Mica | AgentForge aplica Mica a la ventana (`WindowEffect::Mica`). Antigravity usa fondos opacos | Fondo opaco `--shell` en la barra lateral. Mica deja de verse; se puede retirar el efecto |
| Borde de 1 px a escala 1,25 | Se dibuja como 0,8 px en ambos | Ninguna |
| Barra de título | Antigravity dibuja su barra de menús en el DOM y deja a Electron los botones de ventana | La barra propia de AgentForge ya conserva Snap Layouts. Se mantiene |
| Navegador embebido | Antigravity usa `WebContentsView` con un «agujero» en el DOM. AgentForge usa una WebView2 hija | Solo afecta a cómo se recorta el navegador durante las animaciones del panel. Sin transición mientras el navegador esté visible, como hace Antigravity (`data-has-browser-hole`) |
| Iconos | No se pueden copiar los trazados de Antigravity | Material Symbols oficiales. Si la variante exacta no se identifica, quedará una diferencia de grosor de décimas de píxel |
| Marca | Excluida por las reglas | Marcadores de AgentForge |

## 6. Decisiones que necesita el dueño

Cada una contradice una decisión aprobada en `docs/design/README.md` o cambia el producto.

### 6.1 Lienzo con divisiones o panel con pestañas

D2 aprobó un lienzo con divisiones movibles y apilables. Antigravity usa un único panel lateral con pestañas. Opciones:

- **A. Panel con pestañas, como Antigravity.** Máxima fidelidad. Se pierde ver terminal y navegador a la vez, salvo con la vista dividida.
- **B. Conservar el lienzo y vestirlo como Antigravity** (recomendada). Cada división es una tarjeta insertada con su franja de pestañas. Conserva lo que ya funciona y está probado.

### 6.2 Barra de menús

D8 eligió la paleta `Ctrl+K` en lugar de menús. Antigravity tiene cuatro menús casi vacíos. Recomendación: no añadirla y usar esos 35 px para el contenido.

### 6.3 Ámbar

D7 reserva el ámbar para lo que requiere atención. Antigravity usa `--warning` `#f3c949` y el azul `--primary` como único acento. Recomendación: el azul para foco y acciones, y `--warning` para atención.

### 6.4 Tema claro y presets

Triplican el trabajo de verificación. Recomendación: dejar los tokens preparados para ambos temas y entregar primero solo el oscuro por defecto.

### 6.5 Idioma

La interfaz de AgentForge está en español (D8). Se mantiene: se replica el aspecto, no los textos.

### 6.6 `Ctrl+J`

Recomendación: `Ctrl+J` pasa a la terminal, como en Antigravity, y «lo siguiente que te necesita» pasa a otro atajo.
