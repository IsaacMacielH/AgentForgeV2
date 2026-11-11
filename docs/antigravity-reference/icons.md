# Iconos

## Qué usa Antigravity

Los iconos son SVG en línea generados por componentes de React. No hay fuente de iconos ni hoja de sprites en la página.

| Grupo | Cantidad en la vista de inicio (DOM) | Firma |
|---|---|---|
| Material Symbols | 118 de 123 | `viewBox="0 -960 960 960"`, relleno `currentColor` |
| Iconos propios en rejilla de 24 | 3 | `viewBox="0 0 24 24"` (carpeta con `+`, terminal) |
| Marca del producto | 1 | `viewBox="0 0 180 180"` |
| Icono de voz | 1 | Barras dibujadas con `rect` |

Además, el bundle registra nombres de Codicons y de Lucide (`lucide-file-text`, `lucide-list-checks`, …) para su componente de iconos por nombre. No aparecieron en las vistas observadas.

Los iconos de tipo de archivo de las menciones (por ejemplo, el de Markdown) son imágenes `img` de 16 px. No se identificó su origen.

### Variante de Material Symbols: sin resolver

La rejilla de 960 unidades es la de Material Symbols. El trazo de `add` mide 60 unidades, que corresponde al peso 400. Al comparar con los SVG oficiales (`marella/material-symbols`, peso 400, tamaño óptico 48):

- `add` de Antigravity tiene extremos redondeados, como el estilo Rounded, pero sus coordenadas no coinciden con las del oficial (brazo hasta 250 frente a 230).
- `chevron_right` y `filter_list` de Antigravity tienen esquinas vivas, como Outlined, y tampoco coinciden coordenada a coordenada.

Lo más probable es que usen otro tamaño óptico (20 o 24) u otro grado, y una mezcla de estilos. Queda por confirmar exportando las variantes desde la fuente variable y comparando. Hasta entonces, la variante es `~estimado`: Material Symbols, peso 400, tamaño óptico 20 o 24.

## Licencias

| Recurso | Licencia | Fuente comprobada | Uso en AgentForge |
|---|---|---|---|
| Material Symbols | Apache 2.0 | `LICENSE` de `marella/material-symbols` (redistribuye los de `google/material-design-icons`) | Permitido. Se toman los SVG oficiales, no los trazados de Antigravity |
| Lucide | ISC | Sin comprobar en esta sesión | No hace falta |
| Codicons | MIT el código y CC BY 4.0 los iconos, según su repositorio; sin comprobar en esta sesión | | No hace falta |
| Marca de Antigravity e iconos de producto de Google | Propietarios | | Excluidos |
| Iconos propios de rejilla 24 | Propietarios (`~estimado`: no coinciden con ningún set identificado) | | Se sustituyen por el equivalente de Material Symbols |

## Mapeo de icono a uso

Nombres de Material Symbols propuestos por parecido visual con las capturas. Son `~estimado` hasta comparar los trazados.

| Uso | Icono propuesto | Tamaño |
|---|---|---|
| Conversación nueva | `add` | 16 |
| Automations | `schedule` | 16 |
| Customizations | `business_center` | 16 |
| Ajustes | `settings` | 16 |
| Plegar la barra lateral | `side_navigation` | 16 |
| Atrás y adelante | `arrow_back`, `arrow_forward` | 16 |
| Buscar | `search` | 16 |
| Más acciones | `more_vert` | 16 |
| Opciones de visualización | `filter_list` | 16 |
| Proyecto nuevo | `create_new_folder` | 16 |
| Proyecto plegado y desplegado | `folder`, `folder_open` | 16 |
| Archivar | `archive` | 16 |
| Fijar | `keep` | 16 |
| Renombrar | `edit` | 16 |
| Marcar como no leído | `mark_chat_unread` | 16 |
| Copiar | `content_copy` | 16 |
| Dividir | `splitscreen_right` | 16 |
| Borrar | `delete` | 16 |
| Mostrar en el explorador | `folder_open` | 16 |
| Chevron de plegado y de submenú | `chevron_right`, `keyboard_arrow_down`, `keyboard_arrow_up` | 14 |
| Marca de selección | `check` | 16 |
| Entorno local | `computer` | 16 |
| Permisos | `lock` | 16 |
| Dictado | `mic` | 16 |
| Enviar | `arrow_forward` | 16 |
| Ir al final | `arrow_downward` | 16 |
| Deshacer hasta aquí | `undo` | 16 |
| Valorar | `thumb_up`, `thumb_down` | 16 |
| Mencionar bloque de código | `alternate_email` | 14 |
| Enlace externo | `open_in_new` | 14 |
| Ejecutado en el sandbox | `shield` | 16 |
| Panel de resumen | `article` | 16 |
| Panel lateral | `right_panel_open` | 16 |
| Maximizar panel | `fullscreen` | 16 |
| Review | `difference` | 16 |
| Abrir archivo | `draft` | 16 |
| Terminal | `terminal` | 16 |
| Navegador | `language` | 16 |
| Extensiones | `extension` | 16 |
| Recargar | `refresh` | 16 |
| Descargas | `download` | 16 |
| Captura al chat | `screenshot_region` | 16 |
| Cerrar | `close` | 16 |
| Información | `info` | 14 |
| Uso | `speed` | 16 |
| Agente | `smart_toy` | 16 |
| Atajos de teclado | `keyboard_command_key` | 16 |
| Comentarios | `feedback` | 16 |
| Papelera de un atajo | `delete` | 16 |

## Marca de AgentForge

Donde Antigravity pone su marca van marcadores de AgentForge:

| Lugar | Marcador |
|---|---|
| Botón de la franja de herramientas (24 px) | Monograma «AF» hasta que haya logo |
| Inicio (64 px, atenuado) | El mismo monograma |
| Pantalla de carga | El mismo monograma con la animación `logo-pulse` |
| Primer menú de la barra | «AgentForge» |
| Saludo | Texto propio en español |
