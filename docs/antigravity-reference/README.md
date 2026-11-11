# Referencia de Antigravity

Análisis de la interfaz de Antigravity 2.31.0 (Electron 44.9.1, Chrome 152) hecho el 2026-11-11 para rediseñar AgentForge. El dueño pidió que AgentForge se vea y se comporte lo más parecido posible.

| Archivo | Contenido |
|---|---|
| `inventory.md` | Pantallas, paneles, modales, menús, ajustes y flujos |
| `tokens.md` | Colores de todos los temas, tipografía, espaciado, radios, sombras, capas |
| `motion.md` | Animaciones y transiciones |
| `icons.md` | Set de iconos, licencias y mapeo |
| `interactions.md` | Atajos, estados, redimensionado, foco |
| `gap-analysis.md` | Antigravity frente a AgentForge hoy |
| `plan.md` | Plan de implementación (espera la aprobación del dueño) |
| `screenshots/` | Capturas a 1536 × 816 CSS px con escala 1,25 |

## De dónde sale cada dato

Antigravity no es un fork de VS Code. `resources/app.asar` solo contiene el proceso principal. La interfaz es una aplicación React con Tailwind 4 y Base UI que `resources/bin/language_server.exe` sirve en `https://127.0.0.1:<puerto>/`.

Cada valor de estos documentos lleva una de estas marcas:

- **CSS**: leído de las hojas de estilo de la instancia en vivo (`jetbox.css`, `compiled_tailwind.css` y hojas en línea) por CDP.
- **DOM**: estilo computado de un elemento de la instancia en vivo (`getComputedStyle`, `getBoundingClientRect`).
- **JS**: constante leída del bundle `main.js` que sirve la instancia (tablas de temas).
- **Captura**: medido u observado sobre una captura.
- **`~estimado`**: deducido, sin fuente directa.

La instancia expone CDP en un puerto de `%APPDATA%\Antigravity\DevToolsActivePort`. Se usó el Playwright de `e2e/` con `connectOverCDP`. No se copió código: solo valores.

## Lo que no se pudo observar

- **Tema claro y los nueve presets oscuros restantes.** Cambiar el tema modifica el perfil del usuario. Sus valores salen de las tablas del bundle (JS), sin captura.
- **Onboarding.** Solo aparece en la primera ejecución. Se documentan sus animaciones (CSS).
- **Agente trabajando, tarjeta de aprobación, errores y avisos (toasts).** Exigen enviar un mensaje real. Se documenta lo que hay en CSS.
- **Menús contextuales con clic derecho.** El clic derecho sobre proyecto y conversación no añadió nada al DOM. No se sabe si es un menú nativo o si no existe.
- **Arrastrar y soltar, modo de voz, formulario de automatizaciones, vista dividida.** No se ejercitaron.
- **Variante exacta de los iconos.** Ver `icons.md`.

## Privacidad

Las capturas muestran los nombres de proyectos y conversaciones del dueño, y las de Ajustes (`28` a `36` y `59`) su nombre y correo. Conviene revisarlas antes de publicar el repositorio.
