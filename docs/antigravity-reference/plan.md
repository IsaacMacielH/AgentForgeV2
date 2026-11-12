# Plan de implementación

**Estado: aprobado por el dueño el 2026-11-11.**

## Decisiones aprobadas (2026-11-11)

Cambian D2, D7 y D8 de `docs/design/README.md`, que se reescribe al cerrar la fase 1.

1. **Paneles:** se conserva el lienzo de divisiones, vestido como Antigravity (tarjetas insertadas con franja de pestañas).
2. **Barra de menús:** no se añade.
3. **Acento:** azul `#2F71E3` para foco y acciones, y `#f3c949` para atención. El ámbar desaparece.
4. **Temas:** primero solo el oscuro por defecto, con los tokens preparados para claro y oscuro.
5. **`Ctrl+J`:** abre la terminal. «Lo siguiente que te necesita» pasa a otro atajo, por elegir en la fase 6. *(2026-11-12: `Ctrl+Mayús+J`.)*
6. **Componentes base:** escritos a mano, sin Base UI.
7. **Cambios del chat sin confirmar en la carpeta principal:** la fase 1 parte de ellos. Tienen que estar confirmados en `main` antes de crear su worktree.
8. **Idioma:** la interfaz sigue en español.

## Arquitectura del sistema de diseño

Todo vive en `ui/src/`. No se añade ninguna dependencia de ejecución salvo las fuentes.

```
ui/src/
  styles/
    tokens.css       Variables del tema: color, tipografía, radios, sombras, capas, movimiento
    theme.css        Bloque @theme de Tailwind que apunta a las variables
    base.css         Reinicio, fuentes, foco, selección, barras de desplazamiento
    motion.css       Fotogramas y clases de entrada y salida
  fonts/             woff2 variables de Google Sans Flex y Google Sans Code, con OFL.txt
  theme/
    theme.ts         Aplica tema, contraste y preset sobre <html>; deriva colores
    presets.ts       Tabla de presets
  ui/                Componentes base, sin lógica de producto
    Button.tsx  IconButton.tsx  Menu.tsx  Select.tsx  Dialog.tsx  Tooltip.tsx
    Switch.tsx  Segmented.tsx  Field.tsx  Tabs.tsx  Toast.tsx  ScrollArea.tsx
    Kbd.tsx  Card.tsx  Sash.tsx
  icons/
    index.tsx        Un componente por icono, generado desde los SVG de Material Symbols
    LICENSE          Apache 2.0
  index.css          Solo importa los cuatro archivos de styles/
```

- **Tokens.** `tokens.css` declara las variables con los nombres de Antigravity (`--background`, `--card`, `--sidebar`, `--onyx-raised`…) en `:root` para oscuro y en `[data-theme="light"]` para claro. `theme.css` las expone a Tailwind (`bg-card`, `text-muted-foreground`), así que los componentes no escriben colores literales. La redefinición `.chat` desaparece.
- **Tema.** `theme.ts` escribe `data-theme` y `data-contrast` en `<html>` y, con un fondo o texto a medida, calcula las superficies con las fórmulas de `tokens.md`, apartado 1.4. La preferencia se guarda donde hoy se guardan los ajustes de la interfaz.
- **Componentes base.** Los menús, el diálogo y el tooltip se escriben a mano sobre lo que ya hace `Menu.tsx`: posición, foco y teclado. Añadir Base UI ahorraría ese trabajo a cambio de una dependencia. Lo decide el dueño; el plan cuenta sin ella.
- **Iconos.** Un script de desarrollo en `ui/scripts/` lee los SVG oficiales de Material Symbols y genera `icons/index.tsx`; a la aplicación solo llegan los iconos usados. *(2026-11-11: se leen de `google/material-design-icons` en un commit fijo, porque el paquete de npm solo trae el tamaño óptico 48. No hay dependencia nueva.)*
- **Movimiento.** `motion.css` define `--ease-expo-out`, `--ease-onyx` y las clases `enter-menu`, `enter-dialog` y `enter-panel` con `@starting-style`. La regla de `prefers-reduced-motion` y el ajuste «Reducir movimiento» las anulan en un solo sitio.

`docs/design/README.md` se reescribe al cerrar la fase 1, porque es el documento vivo del diseño. `docs/design-system.md` explica cómo usar tokens y componentes.

## Fases

Cada fase es una tarea con su rama y su worktree, según `CLAUDE.md`. Al cerrar cada una: compilar, ejecutar sus tests, capturar la misma vista en AgentForge, compararla con la de `screenshots/`, corregir las diferencias y confirmar con un commit.

### Fase 1. Tokens, tema y fuentes

- Archivos de `styles/`, fuentes empaquetadas, `theme.ts` solo con el tema oscuro por defecto.
- Sustituir en todos los `.tsx` las clases de la paleta grafito por las nuevas.
- Reescribir `docs/design/README.md`.

**Hecho cuando:** no queda ningún color literal ni ninguna clase de la paleta antigua en `ui/src`; `npm --prefix ui run typecheck` y `npm --prefix ui run test` pasan; la suite de Playwright pasa; con la red desconectada el texto se ve en Google Sans Flex; los valores computados de fondo, texto y borde de la barra lateral, la tarjeta y el compositor coinciden con `tokens.md`.

### Fase 2. Estructura de la ventana

- Lienzo `--shell` con tarjeta insertada, franja de herramientas de 40 px con botones de icono, atrás y adelante, y miga.
- Barra lateral de 275 px con filas de 32 px, antigüedad, acciones al pasar el ratón y «Ver todas».
- Divisor con línea y brillo, y barra asomada al acercar el ratón.
- `Sash.tsx`, `ScrollArea.tsx` e iconos del módulo nuevo.

**Hecho cuando:** la captura de inicio de AgentForge, superpuesta a `01-inicio.png` a la misma escala, coincide en posición y tamaño de barra lateral, franja y tarjeta con un error máximo de 1 px; plegar, asomar y redimensionar funcionan con ratón y teclado.

### Fase 3. Componentes base

- `Button`, `IconButton`, `Menu` con submenús, iconos y atajos, `Select`, `Dialog`, `Tooltip`, `Switch`, `Segmented`, `Field`, `Tabs`, `Toast`, `Kbd`.
- Tests de Vitest para la lógica de teclado y foco.

**Hecho cuando:** cada componente tiene sus estados de reposo, ratón encima, activo, foco y deshabilitado con los valores de `interactions.md`; los menús se manejan solo con teclado; los tests pasan.

### Fase 4. Pantalla por pantalla

En este orden, una subtarea cada una:

1. Inicio y compositor (marco y tarjeta, selectores en píldora, sitio para Orquestar y el equipo).
2. Conversación: lo que falta del apartado 3 de `gap-analysis.md`.
3. Selector rápido.
4. Paneles: terminal, navegador, cambios y archivos, con franja de pestañas.
5. Ajustes como modal con navegación, incluida Apariencia.
6. Inbox, equipo y roles, y tarjeta de aprobación.

**Hecho cuando:** cada pantalla tiene su captura comparada con la de referencia y una lista de diferencias cerrada o justificada; la suite de Playwright pasa.

### Fase 5. Movimiento

- Entradas y salidas de menús, diálogos, tooltips, toasts y paneles; transición de la tarjeta; brillo de «trabajando».
- «Reducir movimiento».

**Hecho cuando:** cada fila de `motion.md` que aplica a AgentForge tiene su duración y su curva en el estilo computado; con movimiento reducido no queda ninguna animación.

### Fase 6. Temas y atajos

- Tema claro, contraste y presets, si el dueño los quiere.
- Registro de atajos, los atajos de `interactions.md` con equivalente y Ajustes → Atajos.
- `docs/design-system.md` y la lista final de diferencias conocidas.

**Hecho cuando:** cada preset pasa una revisión de contraste de texto (4,5:1 en cuerpo); todos los atajos del registro funcionan y aparecen en los tooltips y en Ajustes.

## Qué queda fuera

Automations, Customizations, voz, Remote Control, onboarding, y las menciones `@` y acciones `/`, que dependen del núcleo.

## Pendiente antes de empezar

1. Confirmar en `main` los cambios del chat que están sin confirmar en la carpeta principal.
2. Alta de estas tareas en `docs/tracker.html`. El análisis se hizo en la rama `task/AG-1-referencia-antigravity`, sin entrada en el tracker.
3. ~~Identificar la variante exacta de Material Symbols.~~ Resuelto el 2026-11-11: Rounded, peso 300, tamaño óptico 24 (`icons.md`).
