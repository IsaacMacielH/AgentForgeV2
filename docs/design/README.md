# Diseño aprobado de la interfaz (H0)

Aprobado por el dueño el 2026-10-31. Es la referencia visual de H0 (`docs/v2/04-plan.md`).

| Archivo | Qué muestra |
|---|---|
| `Main.dc.html` | Inicio: barra lateral y compositor centrado |
| `Conversacion.dc.html` | Inbox, transcript plegado y tarjeta de permisos sobre el compositor |
| `Lienzo.dc.html` | Chat con paneles de navegador y terminal |
| `Componentes.dc.html` | Tarjetas de permisos, líneas del transcript, estados, modos y selector |
| `Tokens.dc.html` | Colores, tipografía, radios y espaciado |
| `canvas.json` | Índice del lienzo original |
| `capturas/` | Capturas locales de cada tablero, si se pudieron generar |

Los `.dc.html` usan el formato del tipo Design de claude.ai. Al abrirlos fuera de ese editor falta su runtime (`support.js`), así que `Tokens.dc.html` no rellena sus listas. Los valores de los tokens están también aquí abajo.

## Decisiones (D1–D8)

1. **Barra lateral** de unos 280 px: nueva conversación y búsqueda, Inbox solo si hay algo pendiente, espacios con conversaciones, y ajustes abajo. Plegable.
2. **Lienzo:** el chat es el centro. Terminal, navegador, diff y archivos se abren como divisiones movibles y apilables, y el diseño se guarda por espacio.
3. **Sin columna fija de tarjetas:** la información de sesión va en el compositor y en un panel «Sesión». Los cambios van en una tarjeta al final de cada turno.
4. **Compositor en dos franjas:** dentro, `+`, agente y modelo, modo de permisos y enviar. Debajo, carpetas, rama y Directo u Orquestar.
5. **Transcript con actividad plegada por niveles** y tarjeta de archivos cambiados por carpeta.
6. **Tarjeta de permisos justo encima del compositor,** sin modal: Permitir, Permitir y recordar, Rechazar. También aparece en el Inbox. «Carpeta añadida» es solo una línea con botón para quitarla.
7. **Estilo:** grafito neutro con Mica en la barra lateral, ámbar solo para lo que requiere atención, Inter 14 y JetBrains Mono. Solo tema oscuro por ahora.
8. **Barra de título propia** que conserva Snap Layouts, paleta `Ctrl+K` en lugar de menús, e interfaz en español.

## Tokens

| Token | Valor |
|---|---|
| Barra lateral | `#121315` |
| Lienzo | `#17181A` |
| Franja | `#1A1B1E` |
| Superficie | `#1E2023` |
| Elevada | `#26282C` |
| Hover | `#2C2F33` |
| Borde | `#2E3135` |
| Borde fuerte | `#3A3E43` |
| Texto | `#ECEDEE` |
| Texto secundario | `#B4B8BD` |
| Texto tenue | `#8E9399` |
| Atención | `#E8A33D` |
| Borde de atención | `#5C4A2A` |
| Éxito | `#4CC38A` |
| Peligro | `#F2726F` |

**Tipografía:** título 30/500, mensaje 15/400, cuerpo 14/400, etiqueta 13/500, secundario 12/400, código 12,5/400.
**Radios:** 8 en controles, 12 en tarjetas, 16 en el compositor.
**Espaciado:** 4, 8, 12, 16, 24, 32. **Movimiento:** 120, 180 y 260 ms, con «Reducir movimiento».

## Provisional

Los iconos de proveedor son una letra sobre un color, y los presets «Diario» y «Rápido» son ejemplos. Conversaciones, rutas y cifras son datos de ejemplo.
