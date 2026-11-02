# Informe de H6

Cierre del lienzo, la terminal y la TUI (fichas en [h6.md](h6.md)). El dueño delegó las aprobaciones y pidió seguir con H7, así que este informe queda para cuando lo revise.

## Qué se puede usar

- **Lienzo:** el chat es el centro. Abres al lado una terminal, los cambios o los archivos, con pestañas. Arrastras una pestaña para apilarla o dividir, y el separador cambia el tamaño, también con las flechas. El diseño se guarda por espacio.
- **Terminal:** PowerShell en la carpeta de la conversación, con `xterm.js` sobre ConPTY en el núcleo. Sigue viva con la ventana cerrada, si eliges seguir en segundo plano, y al volver recuperas su salida.
- **Abrir en terminal:** la TUI de esa conversación, reanudando su sesión. No depende de lo que hagan las demás. Con un turno en curso, ofrece detenerlo. Mientras esté abierta, esa conversación no acepta mensajes, y lo dice.
- **Cambios y Archivos:** de solo lectura y solo dentro de las carpetas de la conversación.

## Criterios de aceptación

Datos: [lienzo-real.json](h6-datos/lienzo-real.json).

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| Abrir la TUI funciona con las cuatro y con Claude en WSL, reanudando donde se pueda | **Cumple en parte** | Las cuatro abren por la ventana con sus CLIs reales. **Reanudar se vio en OpenCode y Codex:** su historial sale en pantalla. **En Claude y Agy no se vio,** porque un diálogo suyo espera: ver abajo |
| La TUI abre aunque otras conversaciones trabajen | Cumple | Aceptación y host, con `fake-agent` |
| El diseño de paneles se restaura al reabrir | Cumple | Aceptación, reiniciando el núcleo. Un JSON guardado inválido no rompe la ventana, con Vitest |
| `lazygit` o cualquier comando funciona a tamaños cambiantes | Cumple con el paginador | `lazygit` no está instalado. `git log` real a pantalla completa en PowerShell, cambiando el tamaño con el paginador abierto, y vuelta al intérprete. [Captura](h6-capturas/paginador-mas-ancho.png) |

## Lo que dicen las TUI reales

| CLI | Qué sale | Reanuda | Captura |
|---|---|---|---|
| Claude en WSL | Su aviso de Bypass Permissions, con «No, exit» marcado: tu configuración tiene ese modo por defecto. **No lo contesté** | Sin ver. El argv tiene test | [tui-claude](h6-capturas/tui-claude.png) |
| Codex | En la primera prueba, su historial. En la segunda, «Update available» de 0.164 a 0.166. **No lo contesté** | Sí, una vez | [tui-codex](h6-capturas/tui-codex.png) |
| OpenCode | Su interfaz, con el historial del turno | Sí | [tui-opencode](h6-capturas/tui-opencode.png) |
| Agy | Con un perfil nuevo: tema de color y términos de servicio | Sin ver | [tui-agy](h6-capturas/tui-agy.png) |

**Un error mío, sin consecuencias:** mi script pulsó Enter cuatro veces en la TUI de Agy, sobre un perfil temporal, y llegó hasta los términos de servicio sin marcarlos ni pulsar «Done». Eso no debía automatizarlo: quité esas pulsaciones y no se repitió.

## Lo que encontré

- **OpenCode sin `--standalone` no abre:** se queda en «Starting background server…», y además se engancharía a tu servicio de fondo, que no ve el estado de esta conversación. Ahora va con `--standalone`.
- **Perfil de Agy:** con uno por conversación, cada TUI pediría tema y términos. Ahora es uno solo para todas sus conversaciones y lo contestas una vez. Cambia una decisión de H5, registrada en su ficha. Lo probé solo con `fake-agent`.
- **Primer dibujo:** la TUI pintaba a un tamaño y se recolocaba al momento, con el texto roto. Ahora nace con el tamaño aproximado de su panel.
- **El bloque `<agentforge-contexto>` se ve en el historial** de la TUI de Codex y de OpenCode, porque es parte del mensaje. Es un detalle estético.

## Comprobado

| Qué | Resultado |
|---|---|
| Pasos locales de la CI | fmt y clippy limpios; tipos generados incluidos en el commit |
| Tests de Rust | 685 pasan, 0 fallan, 6 ignorados |
| Vitest | 56 pasan |
| Aceptación | 55 pasan, una pasada aquí; las tres seguidas se hacen al cerrar H7 |

**Gasto:** un turno por CLI, varias veces. Claude con Haiku y tope de 0,10 USD por turno, OpenCode con un modelo gratuito.

## Lo que no está comprobado

- **Reanudar en la TUI de Claude y de Agy,** hasta que contestes sus diálogos. Tampoco lo que hace la conversación después de usar esa TUI: si Claude abre una sesión con otro id, el siguiente turno no verá lo hecho en la terminal.
- **`lazygit`:** no está instalado. Tampoco probé otro programa con ratón.
- **WebGL:** corre en esta máquina; el renderizador alternativo no se ha forzado.
- **RAM con terminal abierta (Q21):** no se midió. Toca en H10.
- **CI real:** sigue sin correr.

## Riesgos

- **Un chat y una terminal comparten foco de teclado sin aviso:** lo que escribes va a donde hiciste clic.
- **Cerrar una pestaña de terminal mata lo que corra en ella,** sin preguntar.
- **La TUI no reserva la carpeta:** va bajo tu autoridad (Q15), así que un turno de otra conversación puede escribir en la misma carpeta a la vez.
- **Sin atajo para enfocar paneles,** ni paleta de comandos todavía. Mover una pestaña por teclado solo tiene «a la derecha».
- **Un `opencode serve --service` de antes de esta tarea** sigue corriendo en tu equipo. No lo arranqué en esta fase y no lo he tocado.

## Decisiones que tomé

- El chat no lleva pestaña si es el único panel de su hoja: se queda como la ventana de siempre.
- Una terminal viva cuenta como trabajo en curso al cerrar la ventana: pregunta.
- La TUI lleva el entorno completo del usuario, salvo las variables `AF_*`, y la configuración no aceptada del repositorio sigue sin cargarse en OpenCode.
