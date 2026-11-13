# Fase 46. Tareas programadas: horarios

| | |
|---|---|
| Tarea del tracker | `OC-46` |
| Función | Fila 25 de `docs/research/openchamber-propuesta.md` (Recomendable) |
| Rama y worktree | `task/OC-46-programadas-horarios` en `D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-46` |
| Depende de | Ninguna |
| Toca | núcleo (Rust) |

## Objetivo

La pieza de cálculo de las tareas programadas, sin IO: dado un horario (diario, semanal, una vez o una expresión cron) y un instante, cuándo toca la siguiente ejecución. Es lógica pura con muchos casos límite, y por eso va sola y con muchos tests. El motor que la usa es OC-47.

## Prerrequisitos

1. Haber leído entera `docs/plan/openchamber/00-guia-comun.md`. Esta fase da por sabidas sus reglas y sus recetas (R1 a R14).
2. No depende de ninguna otra fase de este plan.
3. `main` compila y la carpeta principal no tiene cambios sin confirmar en los archivos que esta fase toca.

## Contexto mínimo

Lee estos archivos antes de escribir nada. La columna dice qué buscar en cada uno.

| Archivo | Qué mirar |
|---|---|
| `crates/af-core/src/lib.rs` | Los módulos que se declaran; `af-core` no tiene IO ni dependencias de fecha |
| `crates/af-core/src/grants.rs` | Ejemplo de módulo puro con tabla de tests |
| `crates/af-core/Cargo.toml` | `proptest` está en las dependencias de desarrollo del workspace; comprueba si `af-core` lo tiene |

## Referencia en OpenChamber

Para entender la idea, no para copiar (receta R14). Rutas del repositorio de OpenChamber en la etiqueta `v2.7.1`.

| Ruta | Idea |
|---|---|
| `packages/ui/src/lib/cron.ts` | Leer una expresión cron de cinco campos |
| `packages/web/server/lib/scheduled-tasks/service.js` | Calcular la próxima ejecución |
| `packages/docs/content/docs/scheduled-tasks.mdx` | Los cuatro tipos: diario, semanal, una vez, cron |

## Diseño

Ya está decidido. No cambies nombres, firmas ni dónde va cada cosa.

Recetas: R3 (tipos nuevos). **No se añade ninguna dependencia:** el calendario se calcula a mano.

**Módulo nuevo `crates/af-core/src/schedule.rs`** (decláralo en `lib.rs`):

```rust
/// Una hora del día.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HoraDia {
    /// De 0 a 23.
    pub hora: u8,
    /// De 0 a 59.
    pub minuto: u8,
}

/// Cuándo se ejecuta una tarea programada. Las horas son las del reloj del equipo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum Horario {
    /// Todos los días, a esas horas.
    Diario { horas: Vec<HoraDia> },
    /// Los días de la semana indicados (0 es lunes, 6 es domingo), a esas horas.
    Semanal { dias: Vec<u8>, horas: Vec<HoraDia> },
    /// Una sola vez.
    Una {
        /// El instante, en milisegundos desde 1970 (UTC).
        #[ts(type = "number")]
        cuando_ms: u64,
    },
    /// Una expresión cron de cinco campos: minuto, hora, día del mes, mes y día de la semana.
    Cron { expresion: String },
}

/// Por qué no vale un horario, o `Ok`.
pub fn validate(horario: &Horario) -> Result<(), String>;

/// La primera ejecución **estrictamente posterior** a `after_ms`. `offset_min` son los minutos que el reloj local lleva
/// de adelanto sobre UTC (España en invierno: 60). `None` si no hay ninguna (una tarea de una vez ya pasada, o un
/// cron que no casa con ninguna fecha en los próximos cuatro años).
pub fn next_run(horario: &Horario, after_ms: u64, offset_min: i32) -> Option<u64>;

/// Una expresión cron ya leída.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CronSpec { /* un conjunto de valores permitidos por campo, y si el día del mes y el de la semana son `*` */ }
/// Lee una expresión cron.
pub fn parse_cron(expresion: &str) -> Result<CronSpec, String>;
```

**Calendario, sin dependencias** (funciones privadas, con tests):

```rust
/// Días desde 1970-01-01 para una fecha civil. Algoritmo de Howard Hinnant (`days_from_civil`).
fn days_from_civil(year: i64, month: u32, day: u32) -> i64;
/// La fecha civil de un número de días desde 1970-01-01 (`civil_from_days`).
fn civil_from_days(days: i64) -> (i64, u32, u32);
/// El día de la semana de ese número de días: 0 es lunes. 1970-01-01 fue jueves (3).
fn weekday(days: i64) -> u8;
```

**Reglas de `validate`:**

1. `Diario`: al menos una hora y como mucho 24; cada `hora <= 23` y `minuto <= 59`.
2. `Semanal`: lo mismo, y al menos un día, todos entre 0 y 6.
3. `Una`: `cuando_ms > 0`.
4. `Cron`: `parse_cron` debe aceptarla.

**Reglas de cron:**

1. Exactamente cinco campos separados por espacios: minuto (0–59), hora (0–23), día del mes (1–31), mes (1–12) y día de la semana (0–7; **0 y 7 son domingo**, 1 es lunes).
2. Cada campo admite: `*`; un número; una lista con comas (`1,15`); un rango (`1-5`); un paso sobre `*` o sobre un rango (`*/15`, `10-20/5`). Un paso de 0 es un error. No se admiten nombres (`MON`, `JAN`) ni `?`, `L`, `W`, `#`.
3. Si el día del mes **y** el día de la semana están restringidos (ninguno es `*`), la fecha casa si casa **cualquiera** de los dos. Es el comportamiento estándar de cron.
4. Cualquier otra cosa devuelve un error en español que nombra el campo: «el campo de la hora no vale: 25».

**Reglas de `next_run`:**

1. Todo el cálculo se hace en hora local: `local_ms = after_ms + offset_min * 60_000`, y el resultado se devuelve restando ese mismo desplazamiento.
2. Se trabaja en minutos enteros: el primer candidato es el minuto siguiente al de `after_ms`.
3. `Diario` y `Semanal`: se prueban hoy y los siete días siguientes; en cada día que valga, las horas ordenadas; se devuelve la primera posterior a `after_ms`.
4. `Una`: `Some(cuando_ms)` si `cuando_ms > after_ms`; si no, `None`.
5. `Cron`: se avanza por días (hasta 4 × 366); en cada día cuyo mes y día casen (regla 3 de cron), se prueban las horas y los minutos permitidos en orden.
6. Un horario que no pasa `validate` devuelve `None`.

El cambio de hora de verano no se resuelve aquí: quien llama pasa el desplazamiento vigente en ese momento y vuelve a calcular tras cada ejecución.

## Tareas

Hazlas en orden. Tras cada una, ejecuta su verificación y no sigas si falla.

### Tarea 0. Preparar

- **Pasos:**
  1. Crea el worktree y entra en él:

     ```powershell
     git -C D:\Documentos\Proyectos\AgentForgeV2 worktree add ..\AgentForgeV2.worktrees\OC-46 -b task/OC-46-programadas-horarios main
     cd D:\Documentos\Proyectos\AgentForgeV2.worktrees\OC-46
     $env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
     npm --prefix ui ci
     ```
  2. En `docs/tracker.html` (receta R13), pon la tarea `OC-46` en `en_curso`, con `"rama": "task/OC-46-programadas-horarios"` y la fecha de hoy.
  3. Confirma solo ese archivo: `git commit -am "OC-46: tracker en_curso"`.
- **Aceptación:** `git log --oneline -1` muestra ese commit y `git status` está limpio.

### Tarea 1. Tipos y calendario

- **Archivos:** crea `crates/af-core/src/schedule.rs`; modifica `crates/af-core/src/lib.rs`.
- **Pasos:** los tipos y las tres funciones de calendario. Tests: `days_from_civil(1970, 1, 1) == 0`; `2000-03-01` es 11017; `2024-02-29` ida y vuelta; `civil_from_days` y `days_from_civil` son inversas para cada día de 1970 a 2100 (un bucle); `weekday` de 1970-01-01 es 3 y de 2026-11-13 es 4 (viernes).
- **Aceptación:** tests en verde; existen `ui/src/generated/Horario.ts` y `HoraDia.ts`.
- **Verificación:** `cargo test -p af-core schedule`

### Tarea 2. Leer cron

- **Archivos:** `crates/af-core/src/schedule.rs`.
- **Pasos:** `CronSpec` y `parse_cron`. Tests: `0 9 * * *`; `*/15 * * * *` (minutos 0, 15, 30, 45); `0 9 * * 1-5`; `0 0 1,15 * *`; `10-20/5 * * * *`; `0 9 * * 7` equivale a `0 9 * * 0`; errores para cuatro campos, seis campos, `60 * * * *`, `* 24 * * *`, `*/0 * * * *`, `a * * * *`, `0 9 * * MON`.
- **Aceptación:** al menos 13 tests, en verde.
- **Verificación:** `cargo test -p af-core schedule`

### Tarea 3. Validar

- **Archivos:** `crates/af-core/src/schedule.rs`.
- **Pasos:** `validate` con un test por regla (uno que pasa y uno que falla).
- **Aceptación:** tests en verde.
- **Verificación:** `cargo test -p af-core schedule`

### Tarea 4. La próxima ejecución

- **Archivos:** `crates/af-core/src/schedule.rs`.
- **Pasos:** `next_run`. Tests, todos con fechas escritas a mano y convertidas con `days_from_civil` en una función de ayuda del test `at(año, mes, día, hora, minuto, offset_min) -> u64`:
  1. Diario a las 09:00, preguntando a las 08:00 de ese día: hoy a las 09:00.
  2. Lo mismo preguntando a las 09:00 en punto: mañana a las 09:00 (estrictamente posterior).
  3. Diario a las 09:00 y 18:00, preguntando a las 10:00: hoy a las 18:00.
  4. Semanal lunes y jueves a las 08:30, preguntando un viernes: el lunes siguiente.
  5. Una vez en el futuro y en el pasado.
  6. Cron `0 9 * * 1-5`, preguntando un sábado: el lunes a las 09:00.
  7. Cron `0 0 31 * *`, preguntando el 1 de febrero: el 31 de marzo.
  8. Cron `0 0 29 2 *`, preguntando en marzo de 2025: el 29 de febrero de 2028.
  9. Cron `0 12 13 * 5` (día 13 **o** viernes): el primero de los dos que llegue.
  10. El mismo horario con `offset_min` 60 y con −300 da instantes UTC distintos y, en hora local, la misma hora.
  11. Paso de año: diario a las 00:30, preguntando el 31 de diciembre a las 23:00.
  12. Un horario inválido da `None`.
- **Aceptación:** los doce pasan; sin avisos de clippy.
- **Verificación:** `cargo test -p af-core schedule` y `cargo clippy -p af-core --all-targets -- -D warnings`

### Tarea final. Verificar y cerrar

- **Pasos:**
  1. Ejecuta la verificación completa de la fase:

     - `cargo fmt --all`
     - `cargo clippy -p <cada crate tocado> --all-targets -- -D warnings`: sin avisos.
     - `cargo test -p <cada crate tocado>`: en verde.
     - `cargo test -p af-core` y `git status`: si cambió `ui/src/generated`, va en el commit.
     - `cargo test -p af-core-host --test host`: entero y en verde (tarda varios minutos).
     - `npm --prefix ui run typecheck` y `npm --prefix ui run test`: en verde.
  2. Repasa la «Definición de hecho» de abajo, punto por punto.
  3. En `docs/tracker.html`, pon `OC-46` en `hecha` con la fecha de hoy y, en `nota`, qué ejecutaste con sus cifras y qué no pudiste comprobar. Confirma con el mensaje de commit sugerido abajo.
  4. `git rebase main`, repite el paso 1 si el rebase trajo cambios, y cierra como dice la regla 10 de la guía común (`merge --ff-only`, quitar el worktree, borrar la rama).
- **Aceptación:** `git -C D:\Documentos\Proyectos\AgentForgeV2 log --oneline -1` muestra tu último commit en `main`, y `git worktree list` ya no muestra el de esta fase.

## Fuera de alcance

No lo hagas en esta fase, aunque parezca fácil o relacionado:

- Guardar tareas, temporizadores, órdenes o interfaz (OC-47 y OC-48).
- Zonas horarias con nombre y cambio de hora de verano dentro del cálculo.
- Cron con segundos, con nombres, o con `@daily` y similares.
- Describir un horario en palabras (lo hace la interfaz en OC-48).
- Añadir `chrono`, `time` o cualquier otra dependencia.
- Cualquier archivo que no aparezca en las tareas de esta fase, salvo los que el compilador obligue a tocar por un campo o una variante nuevos.
- Refactorizar, renombrar o «mejorar» código que ya funcionaba.
- Dependencias nuevas que esta fase no nombre.

## Errores probables

| Síntoma | Causa y arreglo |
|---|---|
| Fechas desplazadas un día antes de marzo | El algoritmo de Hinnant cuenta los años desde marzo: copia las fórmulas exactas, no las simplifiques |
| El día de la semana va desfasado | 1970-01-01 fue jueves: con lunes como 0, `weekday(0) == 3` |
| `0 9 * * 0` no casa con el domingo | En cron el domingo es 0 y 7; en `Semanal` es 6. Convierte al comparar |
| El test 8 tarda o no termina | El tope de cuatro años es en días, no en minutos: avanza por días y, dentro del día, solo por los valores permitidos |
| Restas con `u64` que desbordan con desplazamientos negativos | Haz el cálculo en `i64` y convierte al final |

## Definición de hecho

- `validate`, `parse_cron` y `next_run` existen en `af-core`, sin dependencias nuevas.
- Los doce casos de `next_run`, los de cron, los de calendario y los de validación pasan.
- Clippy no avisa.
- La verificación de la «Tarea final» pasa entera, y la nota del tracker dice qué se ejecutó y con qué resultado.
- `docs/tracker.html` sigue abriéndose en un navegador y muestra `OC-46` como hecha.
- El proyecto compila y los tests que ya existían siguen en verde.

**Mensaje del último commit:** `OC-46: af-core calcula la próxima ejecución de un horario diario, semanal, de una vez o cron`

## Prompt para el ejecutor

Copia este bloque en una sesión nueva, abierta en `D:\Documentos\Proyectos\AgentForgeV2`.

```text
Vas a implementar la fase OC-46 de AgentForge V2: «Tareas programadas: horarios».

Lee, en este orden y enteros, antes de tocar nada:
1. CLAUDE.md
2. docs/plan/openchamber/00-guia-comun.md
3. docs/plan/openchamber/fase-46-programadas-horarios.md

Reglas:
- Sigue las tareas de fase-46-programadas-horarios.md en orden, de la 0 a la final. No te saltes ninguna ni las reordenes.
- El diseño ya está decidido: no cambies nombres, firmas ni la ubicación de nada. No tomes decisiones de arquitectura.
- No salgas del alcance: respeta la sección «Fuera de alcance» y no toques archivos que la fase no nombra.
- Tras cada tarea, ejecuta su comando de verificación y dime el resultado. No pases a la siguiente si falla.
- Si algo del plan no coincide con el código (una función que no existe, otra firma, un test ajeno que falla), NO improvises: detente, explícame qué dice el plan, qué has encontrado y qué opciones ves, y deja la tarea en "bloqueada" en el tracker.
- Trabaja en el worktree de la tarea 0, nunca en main. Nada de git push, git remote ni gh.
- Commits con el mensaje "OC-46: <qué cambia>", sin Co-Authored-By ni ninguna atribución a un agente.
- No gastes tokens de CLIs reales: prueba con fake-agent. Si una CLI pide iniciar sesión, detente.

Al terminar, actualiza la tarea OC-46 en docs/tracker.html (estado "hecha", fecha de hoy y una nota con lo que ejecutaste y lo que no pudiste comprobar), haz el último commit, y cierra el worktree como indica la guía común.

Tu respuesta final debe decir: qué tareas completaste, qué comandos de verificación ejecutaste con su resultado, y qué quedó sin comprobar.
```
