# Interacciones

Fuente: Ajustes → Shortcuts y el selector de comandos de la instancia en vivo (DOM), y `dist/menu.js` y `dist/keybindings.js` del asar para lo nativo.

## Atajos de teclado

### Navegación

| Acción | Atajo |
|---|---|
| Selector de conversaciones | `Ctrl+K` |
| Búsqueda de archivos | `Ctrl+P` |
| Selector de comandos | `Ctrl+Shift+P` |
| Conversación nueva | `Ctrl+N`, `Ctrl+Shift+O`, `Ctrl+Shift+L` |
| Atrás y adelante | `Ctrl+[`, `Ctrl+]` |
| Automations | `Ctrl+U` |
| Pestaña nueva del panel | `Ctrl+T` |
| Reabrir pestaña cerrada | `Ctrl+Shift+T` |
| Cerrar pestaña | `Ctrl+W` |
| Conversación anterior y siguiente | `Alt+↑`, `Alt+↓` |
| Mover conversación arriba y abajo | `Alt+Shift+↑`, `Alt+Shift+↓` |
| Pestaña anterior del panel | `Ctrl+Shift+Tab`, `Ctrl+Shift+,` |
| Pestaña siguiente del panel | `Ctrl+Tab`, `Ctrl+Shift+.` |
| Ajustes | `Ctrl+,` |
| Atajos de teclado | `Ctrl+?` |
| Ventana nueva (nativo) | `Ctrl+Shift+N` |
| Salir (nativo) | `Ctrl+Q` |

### Conversación

| Acción | Atajo |
|---|---|
| Enfocar el campo | `Ctrl+L`, `Ctrl+I` |
| Añadir la selección al chat | `Ctrl+L`, `Ctrl+I` |
| Selector de modelo | `Ctrl+/` |
| Selector de proyecto | `Ctrl+;` |
| Selector de entorno | `Ctrl+.` |
| Dictado | `Ctrl+M` |
| Silenciar micrófono y altavoz de voz | `Alt+M`, `Alt+Shift+M` |
| Buscar en el panel | `Ctrl+F` |
| Archivar la conversación | `Ctrl+Alt+A` |
| Fijar la conversación | `Alt+Shift+P` |
| Dividir a la derecha y abajo | `Ctrl+D`, `Ctrl+Shift+D` |

### Distribución

| Acción | Atajo |
|---|---|
| Barra lateral | `Ctrl+B` |
| Panel lateral | `Ctrl+Shift+B`, `Ctrl+Alt+B` |
| Maximizar el panel lateral | `Ctrl+Shift+M` |
| Panel de resumen | `Ctrl+Alt+O` |
| Terminal | `Ctrl+J`, `` Ctrl+` `` |
| Pestaña de terminal nueva | `` Ctrl+Shift+` `` |
| Dividir terminal | `Ctrl+Shift+5` |
| Ampliar, reducir y restablecer | `Ctrl+=` o `Ctrl++`, `Ctrl+-`, `Ctrl+0` |

Cada atajo se puede reasignar o borrar en Ajustes → Shortcuts, y una acción admite varios.

### Dentro del campo

- `@` abre las menciones y `/` las acciones.
- No se observó qué teclas envían o insertan salto de línea. Ajustes → General remite a «Keyboard shortcuts» para los mensajes en cola.

## Estados

Valores del tema oscuro (DOM).

| Componente | Reposo | Ratón encima | Activo o abierto | Foco con teclado | Deshabilitado |
|---|---|---|---|---|---|
| Botón de icono | Icono en `--secondary-foreground` o `--muted-foreground`, sin fondo | Fondo `--secondary`, icono en `--foreground` | Igual que ratón encima mientras su menú está abierto | Fondo `--secondary` y contorno de 2 px en `--nux-focus-ring` a 2 px | Opacidad 50 % |
| Botón de la barra de menús | Texto en `--muted-foreground` | Fondo `--secondary`, texto `--foreground` | Igual | Igual | |
| Fila de la barra lateral | Texto `--secondary-foreground`, sin fondo | Fondo `--sidebar-muted`, texto `--foreground`, aparecen las acciones | Seleccionada: fondo `--onyx-selected` con su sombra | Contorno a −2 px | |
| Entrada de menú | Texto `--secondary-foreground` | Fondo `--secondary`, texto `--foreground` (`data-highlighted`) | | El resaltado sigue a las flechas | Opacidad 50 %, cursor `not-allowed` |
| Fila del selector rápido | Texto `--foreground` | Fondo `--secondary` | | La primera fila sale resaltada | |
| Pestaña del panel | Texto `--secondary-foreground` | Aparece el botón de cierre | Texto `--foreground` y fondo en píldora | | |
| Compositor | Sombra de reposo | | Con foco dentro: sombra más alta y filo más claro | | |
| Botón redondo del compositor | Blanco con icono de voz | | Con texto: azul `--primary` con flecha | | |
| Modelo no disponible | Texto al 50 % con etiqueta «Unavailable» | Sin resaltado | | | |
| «See all» | Opacidad 75 % | Opacidad 100 %, fondo `--muted` | | | |

El cambio de color al pasar el ratón es instantáneo (ver `motion.md`).

## Menús y desplegables

- Abren pegados al disparador, por debajo si hay sitio. El selector de modelo y el de permisos abren hacia arriba.
- `Escape` cierra el nivel actual. Un clic fuera cierra todo.
- Los submenús abren al pasar el ratón por su entrada, a la derecha.
- La altura máxima es la disponible menos 16 px, con desplazamiento interno sin barra visible.
- Mientras un menú está abierto, el resto de la ventana queda inerte.

## Redimensionado

- **Barra lateral**: divisor de 8 px de zona activa. Al pasar el ratón aparece una línea de 1,5 px con brillo tras 60 ms. La barra mide 275 px por defecto; no se midieron sus límites.
- **Panel lateral**: divisor igual. No se midieron sus límites.
- **Barra plegada**: acercar el ratón al borde izquierdo la asoma sobre el contenido, con sombra, sin empujarlo.

## Desplazamiento

- Barras superpuestas: carril de 12 px, pulgar de 6 px, visibles al pasar el ratón por el área.
- `overscroll-behavior: none` en la lista de conversaciones.
- La conversación se ancla al final. Al subir aparece Scroll to Bottom.
- El final de la conversación se funde con el compositor mediante un degradado.

## Foco y teclado

- Todos los controles son alcanzables con `Tab`. El primer `Tab` entra por la barra de menús.
- El anillo de foco solo aparece con teclado (`:focus-visible`).
- Los menús, el selector rápido y los diálogos atrapan el foco y lo devuelven al disparador al cerrar (comportamiento de Base UI, `~estimado`: no se comprobó caso por caso).
- En menús y listas, las flechas mueven el resaltado y `Enter` activa.
- Los controles tienen `aria-label`, y los menús los roles `menu`, `menuitem`, `menuitemcheckbox` y `separator`.

## Sin observar

Arrastrar para reordenar conversaciones y proyectos (existe «Custom Order»), arrastrar pestañas, soltar archivos sobre el compositor, y la vista dividida.
