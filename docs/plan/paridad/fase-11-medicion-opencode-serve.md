# Fase 11. Medición de `opencode serve` frente a `opencode acp`

**Tarea:** `PP-11` · **Rama:** `task/PP-11-medicion-opencode-serve` · **Depende de:** `PP-04`, `PP-10` · **Toca:** `scripts`, `docs/research/paridad-proveedores.md`, `docs/tracker.html`

## Objetivo

Medir sin gastar tokens en esta máquina de 12 GB (`Q21`, `D4`) qué cuesta y qué aporta `opencode serve` (el servidor HTTP REST + SSE / `--stdio` que usa OpenCode Desktop) frente a `opencode acp`, para que el dueño decida con números reales si merece la pena añadir una quinta familia `opencode-serve` (para ganar `/undo` con reversión de archivos propios de OpenCode, `/share` y `!shell` de sesión) o quedarse en `acp`.

## Reglas estrictas

- **Cero gasto de tokens:** no envíes `POST /session/:id/message` ni prompts a ningún modelo.
- **No toques la configuración global de OpenCode del usuario:** aísla con un directorio temporal (`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_DATA_HOME`) que se borra al terminar, y desactiva la autoactualización. Pasa `--standalone` solo si `opencode serve --help` lo acepta (es una bandera de la TUI en `opencode.toml`); apunta en el informe qué comprobaste.
- **No ejecutes `agy` (`Q11`).**

## Tareas

### 1. Guion reproducible (`scripts/medir-opencode-serve.mjs`)

1. Escribe un guion de Node sin dependencias externas que mida, en 5 repeticiones en frío sobre una carpeta temporal con 3 skills de prueba en `.opencode/skills/`:
   - **`opencode acp`:** tiempo hasta completar `initialize` + `session/new` + `available_commands_update`, RSS de RAM del árbol de procesos en reposo tras abrir sesión, lista exacta de comandos y modos recibidos.
   - **`opencode serve` (`127.0.0.1` con puerto efímero y `OPENCODE_SERVER_PASSWORD` aleatorio):** tiempo hasta que `GET /command`, `GET /agent` y `GET /skill` responden `200`, RSS de RAM del servidor en reposo tras crear una sesión vacía (`POST /session`), presencia real de las 3 skills de prueba y endpoints disponibles en su documento OpenAPI (`/doc`).
   - Comprueba también si `opencode serve --stdio` habla HTTP sobre stdio o JSON-RPC, y documenta el resultado exacto.
2. Asegúrate de matar cualquier subproceso en un bloque `finally` y borrar la carpeta temporal.

### 2. Informe en `docs/research/paridad-proveedores.md`

1. Añade la subsección **«4.4 Medición local `opencode serve` frente a `opencode acp` (`PP-11`)»** con la tabla de latencias (mediana y máximo), RAM RSS frente al margen de `Q21` (`< 500 MB` sin navegador, `< 1000 MB` con navegador; recuerda que las CLIs se muestran aparte pero la máquina tiene 12 GB), funciones ganadas y recomendación cerrada (quedarse en `acp` o abrir una ficha `PP-13` para `opencode-serve`).

### 3. Estado en `docs/tracker.html`

1. Deja `PP-11` en estado **`revision`** si recomiendas que el dueño elija entre quedarse en `acp` o abrir `PP-13`, indicando en `nota` las cifras medidas de RAM y latencia.

## Verificación

```powershell
node scripts\medir-opencode-serve.mjs
```

Comprueba con `Get-Process opencode*` al terminar que no quedó ningún proceso `opencode` huérfano, y valida el JSON de `docs/tracker.html`.

## Hecho cuando

El guion corre limpio sin gastar un solo token ni dejar procesos vivos, la tabla comparativa con datos `[medido]` está en `docs/research/paridad-proveedores.md` y el tracker recoge la decisión pendiente para el dueño.

## Precisiones obligatorias (auditoría 2026-12-07)

Prevalecen sobre el resto de la ficha.

1. **Las skills de prueba son de proyecto:** viven en `.opencode/skills/` de la carpeta temporal, así que **no** pongas `OPENCODE_DISABLE_PROJECT_CONFIG=1` en estas mediciones o no las verá. El aislamiento va por las variables `XDG_*` de la regla anterior.
2. **Sin descargas:** si la versión instalada no trae `serve`, documenta el hueco y deja la tarea en `revision`; no instales nada.
