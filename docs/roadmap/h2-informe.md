# Informe de H2

Cierre de la primera conversación real (fichas en [h2.md](h2.md)). El dueño delegó las aprobaciones al salir (2026-11-01), así que el agente dio H2 por cerrado para seguir con H3. **Revisa esta decisión y la lista de abajo cuando vuelvas.**

## Qué se puede usar

Abre una carpeta y chatea con Claude. Se ven el texto en streaming, las herramientas plegadas y las denegaciones. Puedes cancelar, cerrar la ventana y reiniciar el núcleo sin perder la conversación. **Claude solo lee: las escrituras se deniegan hasta que H3 traiga las tarjetas.**

```powershell
npm --prefix ui ci; npm --prefix ui run build
cargo build --release -p af-app -p af-core-host -p fake-agent
.\target\release\af-app.exe
```

## Criterios de aceptación

| Criterio (§8) | Resultado | Cómo se comprobó |
|---|---|---|
| Conversación real de varios turnos, con herramientas visibles | Cumple | Claude en WSL, por la ventana real: recuerda entre turnos, lee un archivo y la actividad lo muestra. [claude-real.json](h2-datos/claude-real.json) |
| Sobrevive a cerrar la ventana y a reiniciar el núcleo | Cumple | Con Claude real: tras cerrar la ventana y tras matar el núcleo a mitad de un turno, la siguiente respuesta recuerda la palabra del primer turno |
| Criterios de rendimiento con datos reales | **Cumple en parte** | Ver abajo: la CPU con el foco en el compositor pasa de 1 %, y los 300 mensajes son de `fake-agent` |

También con Claude real: una escritura se deniega, se ve, y el archivo no aparece; cancelar conserva lo que llegó y la conversación sigue. El decoder no dejó ninguna línea sin reconocer con Claude Code 2.1.296.

## Cifras

Compilación `release`, en el equipo de referencia, con otras aplicaciones abiertas y sin panel de navegador. Datos: [medicion.json](h2-datos/medicion.json).

| Medida (§7) | Valor | Objetivo | Resultado |
|---|---|---|---|
| RAM sin navegador, pico con 300 mensajes | 248 MB | < 500 MB | Cumple |
| Núcleo en reposo, sin sesiones | 2 MB | < 60 MB | Cumple |
| Streaming de 300 mensajes | 56,3 fps | ≥ 55 fps | Cumple |
| Latencia al escribir, p95 en reposo | 21,2 ms | < 50 ms | Cumple |
| Latencia al escribir, p95 en streaming | 20,3 ms | < 50 ms | Cumple |
| Abrir la ventana con el núcleo activo, mediana | 693 ms | < 1500 ms | Cumple |
| CPU en reposo, sin foco en el compositor | 0,05 % | < 1 % | Cumple |
| **CPU en reposo, con el cursor parpadeando en el compositor** | **1,16 %** | < 1 % | **No cumple** |

**Cómo leer estas cifras:**

- **CPU:** la diferencia es el cursor de texto, que obliga a repintar. El medidor no se ajustó para esconderlo. Se puede evitar con un cursor propio, pero no lo he hecho: **decides si vale la pena.**
- **Con ventajas frente a una CLI real:** los 300 mensajes son de `fake-agent`, a unos 1900 caracteres por segundo, con Markdown repetitivo.
- **Teclas por CDP,** no por la vía real del sistema, y fps y teclas con el CDP conectado. H0 midió las teclas con `SendKeys`, así que no son comparables del todo.
- **RAM de Q21 (≤ 1000 MB) sin medir:** el panel de navegador es de H9.
- **Claude real:** los turnos cortos tardaron de 4 a 10 s, de los que unos 4 s son arrancar el proceso. El primer turno, de 10 a 14 s, porque localiza a Claude en WSL.

## Verificación

| Qué | Resultado |
|---|---|
| Aceptación con Playwright y `fake-agent`, ventana real | 12 de 12, tres veces. [playwright.txt](h2-datos/playwright.txt) |
| `cargo test --workspace`, en un worktree nuevo | 454 pasan, 0 fallan y 6 ignorados |
| Vitest | 28 de 28 |
| `cargo fmt --check`, `clippy -D warnings`, `tsc`, `vite build` | Pasan |
| **CI en GitHub Actions** | **Sin comprobar:** no hay remoto |

**Coste de Claude:** unos 0,35 USD en total, con seis ejecuciones entre pruebas y repeticiones. Los turnos cancelados o interrumpidos no informan de su coste, así que el real es algo mayor. Tope de la ficha: 1 USD.

## Capturas

Comparar con [`Conversacion.png`](../design/capturas/Conversacion.png) y [`Main.png`](../design/capturas/Main.png).

| Inicio | Conversación |
|---|---|
| ![Inicio](h2-capturas/inicio.png) | ![Conversación](h2-capturas/conversacion.png) |

| Streaming | Al cerrar |
|---|---|
| ![Streaming](h2-capturas/streaming.png) | ![Diálogo de cierre](h2-capturas/cerrar.png) |

## Lo que decidí sin consultarte

Está en [h2.md](h2.md#decisiones-de-esta-fase) y se puede cambiar:

- **Un proceso por turno,** no persistente: cuesta unos 4 s por turno. Es lo que más notarás al usarlo. Conviene reconsiderarlo con uso real.
- **Barra de título nativa,** porque Snap Layouts sigue sin decidir.
- **Una conversación nueva en una carpeta ya conocida reutiliza su espacio.**
- **Aprobar H2 yo mismo,** por tu delegación, sin tu revisión visual.

## Limitaciones

- **No es aún la interfaz aprobada:** sin barra de título propia, Inbox, búsqueda, atajos, adjuntos, ajustes ni selector de modelos, que son de otros hitos.
- **`CLAUDE.md` del repositorio no se carga,** y sus hooks y MCP tampoco, hasta H4.
- **Las fuentes del diseño no van empaquetadas:** sin Inter ni JetBrains Mono instaladas, se usan Segoe UI y Consolas.
- **Los enlaces no se abren:** H9 traerá el navegador.
- **Seleccionar más de lo visible:** la lista es virtual, así que al seleccionar lo que queda fuera de pantalla no se copia.
- **Las sesiones de prueba de H1 siguen en el núcleo,** sin interfaz.
- **El coste de cada turno solo queda en `core.log`:** el consumo visible es de H5.

## Sin decidir

- **Métrica de RAM** (privada o espacio de trabajo completo) y **Snap Layouts** (D8), desde H0.
- **Publicar y ver la CI:** H1-09 sigue en `revision` por eso.
- **El cursor del compositor** y **el proceso persistente,** de este hito.
