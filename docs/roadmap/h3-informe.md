# Informe de H3

> **2026-11-01:** la inestabilidad de la aceptación que cita este informe casi seguro era un fallo de `af-mcp`, corregido en H4: ver [h4-informe.md](h4-informe.md).

Cierre de los permisos (fichas en [h3.md](h3.md)). **Espera tu revisión:** el encargo llegaba hasta aquí, y H4 no ha empezado.

## Qué se puede usar

Claude ya puede escribir, pidiéndote permiso. Una tarjeta encima del compositor dice qué quiere hacer y por qué pregunta. Puedes permitir, recordar en la conversación o para siempre, rechazar o decirle qué hacer. Hay cinco modos en el compositor y una tabla de concesiones en Ajustes.

```powershell
npm --prefix ui ci; npm --prefix ui run build
cargo build --release -p af-app -p af-core-host -p fake-agent -p af-mcp
.\target\release\af-app.exe
```

## Criterios de aceptación

Todos comprobados con **Claude real en WSL** por la ventana real, salvo el de la regla por prefijo, que es de lógica y va con tests.

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| En Preguntar, una edición muestra tarjeta | Cumple | No escribe hasta permitir. [permisos-real.json](h3-datos/permisos-real.json) |
| «Esta conversación» evita repetirla | Cumple | La segunda escritura no pregunta, y otra conversación sí |
| «Siempre» sobrevive a reiniciar | Cumple | Tras cerrar ventana y núcleo, una conversación nueva no pregunta |
| `deny` gana en todos los modos | Cumple | Preguntar, Aceptar ediciones, Automático y Acceso total. **Control:** sin la regla, los tres últimos sí escriben. [control-sin-reglas.json](h3-datos/control-sin-reglas.json) |
| `cargo test; rm x` no coincide con `cargo test *` | Cumple | Test de cada metacarácter, y por la ventana con `fake-agent` |
| Una tarjeta espera 30 minutos y sigue funcionando | Cumple | 30 minutos reales: Claude no cortó, y al permitir escribió. [espera-30-min.json](h3-datos/espera-30-min.json) |
| Si la CLI corta, se reanuda | Cumple | Matando el puente con una tarjeta abierta: al permitir, Claude retoma y escribe |
| Se decide la política de Codex en Preguntar | Decidido | Ver abajo |

## Codex: decisión

Medido con Codex 0.164.0, `workspace-write`, escribiendo dentro de la carpeta. [codex-politica.json](h3-datos/codex-politica.json):

| `approvalPolicy` | Peticiones | Al rechazar |
|---|---|---|
| `on-request` | 0 | **El archivo se crea igual:** nunca llega a preguntar |
| `untrusted` | 1 | No se crea |

**Preguntar usa `untrusted`,** y `on-request` queda para Aceptar ediciones. Está en `04-plan.md`, con la fecha. Es una sola muestra por caso, y el modelo escribió por comando de shell. El driver de Codex es de H5: **ahí hay que confirmarlo con más acciones.**

**Algo que debes saber de tu configuración:** tu `~/.codex/config.toml` tiene `model = "gpt-6.1-sol"`, y Codex responde que ese modelo no se admite con una cuenta de ChatGPT: todos los turnos fallan. No lo he tocado. La medición usó el predeterminado que da Codex (`gpt-6-luna`).

## Verificación

| Qué | Resultado |
|---|---|
| Aceptación con Playwright y `fake-agent`, ventana real | 25 tests: 13 de permisos y 12 de H2. **Ver la inestabilidad abajo.** [playwright.txt](h3-datos/playwright.txt) |
| `cargo test --workspace`, en un worktree nuevo | 500 pasan, 0 fallan y 6 ignorados |
| Vitest | 33 de 33 |
| `cargo fmt --check`, `clippy -D warnings`, `tsc`, `vite build` | Pasan |
| **CI en GitHub Actions** | **Sin comprobar:** no hay remoto |

**Una inestabilidad sin resolver.** En las dos primeras pasadas completas falló 1 test, con el mismo error, mientras yo lanzaba otros comandos en la máquina. Mi filtro de la salida no guardó cuál era. Después pasaron 5 pasadas seguidas, una de ellas compilando a la vez, y no se pudo reproducir. La configuración ya guarda el detalle en `e2e/test-results/resultados.json` para la próxima vez. **Puede ser un fallo real de temporización.**

**Coste:** unos 0,27 USD de Claude en total, medidos en los turnos con resultado, más los de Codex, que no informa de coste en este protocolo. Tope de la ficha: 2 USD.

## Capturas

| Tarjeta | Recordar |
|---|---|
| ![Tarjeta de permiso](h3-capturas/tarjeta.png) | ![Menú de recordar](h3-capturas/tarjeta-recordar.png) |

| Lote | Ajustes |
|---|---|
| ![Lote de peticiones](h3-capturas/lote.png) | ![Ajustes](h3-capturas/ajustes.png) |

## Lo que decidí sin consultarte

Está en [h3.md](h3.md#decisiones-de-esta-fase) y se puede cambiar:

- **Aprobé H2 yo mismo,** por tu delegación, y la política de Codex. **Revísalas.**
- **«Recordar» un archivo concede escribir en toda la carpeta de la conversación.** Es lo más cómodo, pero es amplio. Para un comando, solo ese comando exacto.
- **`deny` por `--disallowedTools`** donde la CLI no pregunta. Una regla con coma no se puede expresar así: el turno lo avisa, y solo se aplica cuando Claude pregunta.
- **Escribir un mensaje nuevo con una tarjeta duradera abierta la rechaza.**

## Limitaciones

- **Una regla de rechazo no es una barrera total.** Con `deny` sobre `Write`, Claude aún podría escribir con un comando de shell en Automático o Acceso total, salvo que también lo rechaces. Se comprobó pidiéndole usar `Write`, no intentando saltársela. El plan lo declara: no hay sandbox propio.
- **La pausa duradera repite la acción pidiéndosela a Claude:** el modelo podría hacer otra cosa. La concesión de una vez solo vale para esa llamada exacta, así que lo distinto vuelve a preguntar.
- **Rutas en una regla de rechazo:** el formato de `--disallowedTools` se probó con tests, no con Claude real. Con herramientas sí.
- **Huella de MCP:** el campo existe, pero no hay MCP de terceros hasta H4 o H8.
- **Sin atajos de teclado en la tarjeta,** y el selector de modos es uno del sistema, no el del diseño.
- **La lista de cobertura de Codex, OpenCode y Agy es del plan:** solo se ha medido lo de arriba.

## Sin decidir

- **Publicar y ver la CI:** H1-09 sigue en `revision` por eso. Nada de H1, H2 ni H3 ha pasado por GitHub Actions.
- **Métrica de RAM** y **Snap Layouts** (D8), desde H0.
- **El cursor del compositor** (1,16 % de CPU con foco) y **el proceso persistente** de Claude, desde H2.
- **Tu modelo de Codex,** de arriba.

## Decisión del dueño

Sin decidir. Lo siguiente sería H4, varias raíces y rutas sin registro.
