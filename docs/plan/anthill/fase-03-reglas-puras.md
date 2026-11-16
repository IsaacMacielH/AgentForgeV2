# Fase 3. Reglas puras del tablero

**Tarea:** `AH-03` · **Rama:** `task/AH-03-reglas-puras` · **Depende de:** AH-01 · **Toca:** `af-engine`

## Objetivo

Las reglas del tablero como funciones puras, con sus tests de tabla. Sin `Actor`, sin reloj y sin disco. Es la fase más importante de acertar: de estas reglas depende a quién se despierta.

## Tareas

### 1. El módulo

Crea `crates/af-engine/src/anthill/mod.rs` con `pub(crate) mod board;` y las constantes del apartado 3.5 de la guía (todas `pub(crate) const`). Declara `mod anthill;` en `lib.rs`. Lo que aún no use nadie lleva `#[cfg_attr(not(test), expect(dead_code))]`.

### 2. `crates/af-engine/src/anthill/board.rs`

```rust
/// Los nombres que no puede llevar un worker.
pub(crate) const RESERVED: [&str; 5] = ["all", "coordinator", "monitor", "main", "here"];

/// Si un carácter puede formar parte de un nombre.
pub(crate) fn is_name_char(c: char) -> bool            // a-z, 0-9, '-' y '_'

/// Comprueba el nombre de un worker nuevo. El error es el texto E5 o E6 de 02-textos.md.
pub(crate) fn validate_name(name: &str) -> Result<(), String>

/// A quién nombra un texto. `names` son los nombres de los miembros. Devuelve los nombrados, sin repetir
/// y en el orden de `names`, y si nombra a @all.
pub(crate) fn mentions(text: &str, names: &[&str]) -> (Vec<String>, bool)

/// Si un mensaje atañe a un miembro que espera.
pub(crate) fn concerns(post: &PostTablero, member: &str, wake: Despertar) -> bool

/// Los nombres de un grupo numerado: base-1 … base-k.
pub(crate) fn numbered(base: &str, k: usize) -> Vec<String>

/// Comprueba el texto de un mensaje. El error es E14 o E15.
pub(crate) fn validate_post(text: &str) -> Result<(), String>

/// Un modelo de worker como texto: `agente:modelo`, o `agente` si no tiene modelo.
pub(crate) fn model_key(model: &ModeloWorker) -> String

/// El modelo de la lista que corresponde a un texto. Compara con `model_key`, sin distinguir mayúsculas.
pub(crate) fn find_model<'a>(asked: &str, allowed: &'a [ModeloWorker]) -> Option<&'a ModeloWorker>

/// El estado de un miembro. `busy`: está en un turno. `stopped`: no se ha movido desde el último arranque.
pub(crate) fn state_of(killed: bool, busy: bool, stopped: bool) -> EstadoMiembro
```

Reglas exactas:

**`validate_name`.** De 1 a `MAX_NAME_CHARS` caracteres. El primero, `a-z` o `0-9`. Los demás, `a-z`, `0-9` o `-`. Sin mayúsculas ni `_`. Si está en `RESERVED`, error `E6`; cualquier otro fallo, `E5`.

**`mentions`.** Recorre el texto buscando `@`. Una `@` cuenta solo si está al principio del texto o si el carácter anterior **no** es `is_name_char`. Detrás de la `@` se toma la racha más larga de `is_name_char`: ese es el candidato. Se compara en minúsculas:

- `all` → `todos = true`.
- Igual a un nombre de `names` → ese nombre.
- Si no, y hay nombres de la forma `candidato-<número>` (grupo numerado), → todos esos.
- Si no coincide con nada, se ignora.

Como se toma la racha más larga, `@parser2` no nombra a `parser`, y `correo@parser.com` no nombra a nadie (la `@` va detrás de un carácter de nombre). `@parser.` y `@parser,` sí nombran a `parser`.

**`concerns`.** `false` si `post.autor == member`. Si no: `post.todos`, o `post.menciones` contiene `member`, o `wake == Despertar::Cualquiera`.

**`validate_post`.** Vacío tras `trim()` → `E14`. Más de `MAX_POST_BYTES` bytes → `E15`.

**`state_of`.** Por este orden: `killed` → `Eliminado`; `busy` → `Trabajando`; `stopped` → `Detenido`; si no, `Esperando`.

**`find_model`.** `asked.trim()` comparado con `model_key` de cada uno, con `eq_ignore_ascii_case`.

## Tests

En `board.rs`, módulo `tests`. Cada caso de la tabla es una aserción.

`names_follow_the_rules`: válidos `parser`, `a`, `qa-2`, `9lives`, uno de 24 caracteres. No válidos con `E5`: vacío, `Parser`, `mi worker`, `-x`, `a_b`, uno de 25 caracteres. No válidos con `E6`: `all`, `coordinator`, `monitor`, `main`, `here`.

`mentions_are_found_only_at_a_word_start`, con `names = ["coordinator", "parser", "verifier", "lint-1", "lint-2"]`:

| Texto | Nombrados | `todos` |
|---|---|---|
| `@parser mira esto` | `parser` | no |
| `hola @Parser, y @verifier.` | `parser`, `verifier` | no |
| `@parser @parser` | `parser` | no |
| `escribe a correo@parser.com` | — | no |
| `@parser2 hola` | — | no |
| `(@verifier)` | `verifier` | no |
| `@all cambia la interfaz` | — | sí |
| `@lint repasad esto` | `lint-1`, `lint-2` | no |
| `@lint-2 solo tú` | `lint-2` | no |
| `@nadie` | — | no |
| `sin menciones` | — | no |

`a_post_concerns_who_it_names_and_never_its_author`: un mensaje de `parser` que nombra a `verifier` atañe a `verifier` con `Menciones`; no a `docs` con `Menciones`; sí a `docs` con `Cualquiera`; nunca a `parser`. Uno con `todos` atañe a todos menos a su autor.

`posts_are_checked`: `"  "` → `E14`; uno de `MAX_POST_BYTES + 1` bytes → `E15`; uno de `MAX_POST_BYTES` → `Ok`.

`model_keys_round_trip`: `claude` + `sonnet` → `claude:sonnet`; `codex` sin modelo → `codex`; `opencode` + `anthropic/claude-sonnet-4` → `opencode:anthropic/claude-sonnet-4`; `find_model("CLAUDE:Sonnet", …)` lo encuentra; `find_model("claude:opus", …)` da `None`.

`a_killed_member_is_killed_whatever_else`: las ocho combinaciones de `state_of`.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-engine --all-targets -- -D warnings
cargo test -p af-engine anthill
```

## Hecho cuando

Todos los casos de las tablas pasan, tal como están escritos. Si un caso te parece mal, no lo cambies: detente y dilo.
