# Informe de H4

Cierre de las varias raíces y las rutas sin registro (fichas en [h4.md](h4.md)). **Resuelve R3 y R4.** **Aprobado por el dueño el 2026-11-03.**

## Qué se puede usar

Escribes una ruta en el mensaje y Claude trabaja ahí, sin tarjeta y sin registrar nada. Una conversación puede editar en varias carpetas, y al final una tarjeta dice qué cambió en cada una.

- **Rutas:** `D:\Apps`, `D:/Apps`, `~/x` y `/mnt/d/x`, con comillas o acentos graves si llevan espacios. Aparece la línea «Carpeta añadida», con Quitar.
- **Carpetas:** el pie del compositor las lista. Puedes añadir otras con un botón, quitarlas entre turnos y hacer `git init` donde no hay Git.
- **Un escritor por carpeta:** una segunda conversación en la misma carpeta espera en cola, con el motivo visible. Si hay Git, puedes seguir en un worktree.
- **Repositorios con hooks:** no se ejecutan hasta que aceptas, y sus instrucciones llegan igualmente.

```powershell
npm --prefix ui ci; npm --prefix ui run build
cargo build --release -p af-app -p af-core-host -p fake-agent -p af-mcp
.\target\release\af-app.exe
```

## Criterios de aceptación

Todos comprobados con **Claude real en WSL** por la ventana real, con carpetas temporales. Datos: [raices-real.json](h4-datos/raices-real.json).

| Criterio (§8) | Resultado | Evidencia |
|---|---|---|
| «Edita `D:\Apps\x.txt`» funciona sin tarjeta ni registro (R3) | Cumple | En Preguntar, con una ruta fuera de la carpeta. También con `/mnt/c/...` y espacios |
| Una conversación edita en dos carpetas, y el resultado atribuye cada raíz (R4) | Cumple | Dos repositorios: `a.txt` en uno y `b.txt` en otro, verificados con Git. [Captura](h4-capturas/resultado-dos-raices.png) |
| El texto de un archivo que menciona una ruta no la añade | Cumple | Claude leyó la nota e intentó escribir: salió tarjeta, siguió con 1 carpeta, y al rechazar no escribió |
| Un repositorio con hooks hostiles no los ejecuta hasta aceptar, y sus instrucciones llegan | Cumple | Sin aceptar: 0 hooks y la palabra de `CLAUDE.md` en la respuesta. **Control:** al aceptar sí corren los 2. Si el archivo cambia, no se ejecuta y vuelve el aviso. [Captura](h4-capturas/aviso-configuracion.png) |
| Carpeta sin Git: funciona, con el aviso | Cumple | Escribe, y el resultado dice «sin verificar». [Captura](h4-capturas/sin-git.png) |

Además, con Claude real: una regla de rechazo gana sobre una carpeta añadida, y un `CLAUDE.md` sin configuración ejecutable se carga solo, sin aviso. Salieron 0 líneas sin reconocer. Claude costó **0,10 USD** en los turnos con resultado.

### Solo con `fake-agent`

La cola y «Usar un worktree» no se han probado con Claude real. Tampoco aceptar un `.mcp.json`. Que Claude conserva el contexto al cambiar de carpeta se midió en H0, no aquí.

## Un fallo de H3 que apareció aquí

**Si Claude pedía dos permisos a la vez, uno se podía denegar solo.** Al segundo le podía tocar el pipe ocupado, y `af-mcp` lo trataba como «sin núcleo». Era una denegación silenciosa, y seguía el lado seguro, pero Claude recibía un rechazo que nadie había dado. Salió al repetir las pruebas: 2 fallos de 3 en el test de lotes.

Ahora reintenta, y hay un test con 12 peticiones a la vez.

Es casi seguro la inestabilidad que quedó sin explicar en H3: el síntoma encaja, aunque entonces no se guardó qué test falló. Después del arreglo, los 36 tests de aceptación pasaron tres veces seguidas.

## Codex y OpenCode

Datos: [raices-otras.json](h4-datos/raices-otras.json). El §2 del plan ya lo recoge. Una muestra por caso.

| CLI | Caso | Peticiones | ¿Escribió? |
|---|---|---|---|
| OpenCode | Patrón de la raíz, dentro | 0 | Sí |
| OpenCode | Patrón de la raíz, en otra carpeta, rechazando | 1 | No |
| OpenCode | `external_directory: deny` | 0 | No |
| Codex | `on-request`, **sin** `writable_roots`, rechazando | 0 | **Sí** |
| Codex | `on-request`, con `writable_roots`, en otra carpeta, rechazando | 0 | **Sí** |
| Codex | `untrusted`, con `writable_roots`, permitiendo | 1 | Sí |
| Codex | `untrusted`, con `writable_roots`, rechazando | 1 | No |

- **OpenCode está resuelto:** un patrón por raíz da justo lo que queremos.
- **Codex es lo importante:** en Windows, `workspace-write` no impidió escribir fuera de su carpeta. `writable_roots` no se pudo distinguir y **no se debe presentar como barrera**. En Preguntar sí funciona `untrusted`: el motor responderá `requestApproval` con la concesión de la raíz, como con Claude. Se confirma en H5, con el driver.

Coste: el modelo gratuito en OpenCode. Codex no informa de su coste con una cuenta de ChatGPT.

## Coste de los snapshots

[snapshots.txt](h4-datos/snapshots.txt): unos **320-430 ms** por snapshot, y 703 ms el primero con 1685 archivos. Medido en debug y con otras CLIs en marcha.

Un turno hace dos por raíz con Git, así que suma **menos de 1 s por raíz**, sobre los 4 s que ya cuesta lanzar Claude.

## Lo que debes saber

- **Una ruta escrita en el mensaje da lectura y escritura sin preguntar,** como pide Q17. Solo se excluyen una unidad entera y lo que va en un bloque de código con triple acento grave. `C:\Windows` escrito en una frase se añade.
- **«Sin tarjeta» es para archivos.** Un comando de shell sigue preguntando aunque toque esa carpeta. Y lo que escriba un comando en una carpeta sin Git no aparece en el resultado.
- **Lo verificado no distingue quién cambió el archivo:** un cambio tuyo durante el turno sale como del agente. Los archivos ignorados por Git no se ven, y otro repositorio dentro de la carpeta se avisa y no se atribuye.
- **Un turno cortado no tiene resultado:** si se apaga o muere el núcleo, ese turno queda sin tarjeta de cambios.
- **Los snapshots dejan rastro en tu repositorio:** objetos y refs en `refs/agentforge/turnos/`. `git log --all` y tu índice no cambian (hay test), pero **aún no se borran nunca**. Habrá que limpiarlos cuando se puedan borrar conversaciones.
- **Los worktrees tampoco se limpian:** quedan en `<carpeta>.worktrees\` con su rama `agentforge/...`. No incluyen los cambios sin confirmar, y lo dice el botón. Con LFS traerían punteros, porque los filtros están neutralizados.
- **Aceptar la configuración de un repositorio es confiar en él:** sus `permissions` pueden evitar tarjetas. Por eso cualquier clave de sus ajustes cuenta como configuración, salvo `$schema`.
- **Instrucciones hostiles:** las de un `CLAUDE.md` llegan al modelo aunque no aceptes la configuración, porque lo pide el criterio. No ejecutan nada por sí solas.

## Verificación

Pasos de la CI en local: `fmt`, `clippy -D warnings`, tipos generados sin cambios, typecheck.

| Suite | Resultado |
|---|---|
| Rust | 581 pasan, 0 fallan, 6 ignorados |
| Vitest | 36 pasan |
| Aceptación con la ventana real | 36 pasan, tres veces seguidas |

**La CI real sigue sin correr:** no hay remoto. No volví a medir rendimiento en H4: el transcript añade dos tipos de fila, pero el camino del streaming no cambia.

## Pendiente de ti

- Revisar H4 y decidir si se pasa a H5.
- Lo que sigue abierto de antes: publicar y ver la CI (H1-09), la métrica de RAM, Snap Layouts, el cursor del compositor, el proceso persistente de Claude y el modelo de Codex en tu configuración.
