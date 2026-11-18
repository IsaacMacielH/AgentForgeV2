# Fase 19a. Canales: núcleo

**Tarea:** `AH-19` · **Rama:** `task/AH-19-canales-nucleo` · **Depende de:** AH-14 y la decisión **D7** · **Toca:** `af-core`, `af-storage`, `af-mcp`, `af-engine`, `af-core-host` (tests)

El diseño es el de [fase-19-opcional-canales.md](fase-19-opcional-canales.md): no lo cambies, solo lo concreta esta ficha. La parte de interfaz es la [19b](fase-19b-canales-interfaz.md). Los textos (el apartado «Canales» de T1, el párrafo de T2, los cambios de T3 a T5, las respuestas de T8, los errores E27 a E37 y el M5) ya están escritos en [02-textos.md](02-textos.md) con fecha 2026-11-18: cópialos tal cual, como dice su cabecera.

## Decisiones al partir (2026-11-18)

- **af-storage no cambia.** Los mensajes se guardan como el JSON de `PostTablero` y el campo nuevo viaja con `#[serde(default)]`: no hay migración ni `PROTOCOL_VERSION` nueva (lo mismo hizo `worktree` en AH-09). El filtro por canal se hace al leer, en `af-engine`, porque en SQLite el mensaje es un blob.
- **Errores propios para los canales** (E27 a E37). Los reservados no son los de un worker (`main`, `all`, `here`; ni `coordinator` ni `monitor`), y «Pon el de su trabajo» no dice nada de un área. Reutilizar E5 y E6 habría obligado a mentir en el texto.
- **`channel:"main"` sí se puede publicar y leer**, aunque `main` no sea un canal de la lista: es el tablero de todos y un worker suscrito a un canal necesita poder anunciarlo allí. Apuntarse a `main` sí se rechaza (E34): nadie se apunta a lo que ya ve.
- **`op` lleva su par de errores** (E28 y E29), como `action` lleva E2 y E3. Y E2 y E3 ganan `channel` en su lista de acciones.
- **M1 no cambia de regla**: un mensaje que no nombra a nadie ya es huérfano, esté en el canal que esté. Lo que cambia es su `{lista}`, que ahora dice el canal («#41 (de parser, en #ui)»), y el aviso nuevo M5 para el canal parado.

## Objetivo

El tablero se parte en canales, uno por área. El coordinador los crea y los archiva; cada worker ve `main`, sus canales y cualquier mensaje que lo nombre; `add` apunta al worker nuevo a los canales que digan el que lo añade; publicar y leer por canal funcionan en las cuatro herramientas; y el monitor avisa tanto del resultado huérfano como del canal cuyos miembros se esperan unos a otros.

## Tareas

### 1. Modelo (`crates/af-core/src/model.rs`)

```rust
/// Un canal del tablero de un hormiguero: un área de trabajo. `main` no está en la lista: es el
/// tablero entero.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Canal {
    /// Su nombre, como se escribe en el tablero: `ui`.
    pub nombre: String,
    /// Una línea de qué es esta área. Puede estar vacía.
    pub tema: String,
    /// El nombre del miembro que lo creó.
    pub creado_por: String,
    /// Archivado: se sigue leyendo, pero no se publica.
    #[serde(default)]
    pub archivado: bool,
}
```

- `Hormiguero.canales: Vec<Canal>` con `#[serde(default)]`, debajo de `miembros`.
- `Miembro.canales: Vec<String>` con `#[serde(default)]`, debajo de `worktree`: sus canales, en orden de apuntado. El primero es su canal por defecto; vacío, publica en `main`.
- `PostTablero.canal: Option<String>` con `#[serde(default)]` y `#[ts(type = "string | null")]`, debajo de `todos`. `None` es `main`; los nombres van sin `#`.

`cargo test -p af-core` regenera `ui/src/generated` (`Canal.ts` y los tres tipos tocados). La interfaz no se toca en esta fase, pero sus fixtures sí: añade `canal: null` a los literales de `PostTablero` (y los campos nuevos donde un test construya `Miembro` o `Hormiguero`) para que `npm --prefix ui run typecheck` siga limpio. Nada más de `ui/src`: eso es la 19b.

### 2. Reglas puras (`crates/af-engine/src/anthill/board.rs`)

```rust
/// Los nombres que no puede llevar un canal.
pub(crate) const CHANNEL_RESERVED: [&str; 3] = ["main", "all", "here"];

/// Comprueba el nombre de un canal nuevo. El error es E30 o E31 de `02-textos.md`.
pub(crate) fn validate_channel(name: &str) -> Result<(), String>

/// Si el texto nombra a `@#main`, que no se puede usar: lo rechazan `post_message` y el `brief`
/// de `add` con E27.
pub(crate) fn names_main(text: &str) -> bool

/// Si un miembro ve un mensaje: el canal es `main`, o es uno suyo, o lo nombra, o es el
/// coordinador o el monitor.
pub(crate) fn sees(miembro: &Miembro, post: &PostTablero) -> bool

/// Los miembros nombrados con `@#canal`: los apuntados vivos de ese canal y el coordinador. Un
/// canal archivado, desconocido o `main` no nombra a nadie. Sin repetir y en el orden de
/// `miembros`.
pub(crate) fn channel_mentions(texto: &str, canales: &[Canal], miembros: &[&Miembro]) -> Vec<String>
```

- `validate_channel` comparte la forma y la longitud con `validate_name`: saca esas comprobaciones a una función privada y las dos difieren en su lista de reservados y su texto de error.
- `names_main` y `channel_mentions` escanean igual que `mentions`: una `@` al principio de palabra seguida de `#` y una racha de caracteres de nombre, pasada a minúsculas. `mentions` no cambia: `@#canal` no es una mención de miembro.
- `sees` mira `papel` (`Coordinador` y `Monitor` lo ven todo), `post.canal` y `miembro.canales`.
- `concerns` cambia de firma: recibe el miembro entero, no su nombre.

```rust
/// Si un mensaje atañe a un miembro que espera. Con `Menciones`, si lo nombra a él o a `@todos`;
/// con `Cualquiera`, solo lo que ve (`sees`). Nunca el suyo propio.
pub(crate) fn concerns(post: &PostTablero, miembro: &Miembro, wake: Despertar) -> bool
```

Con `Menciones` es la de hoy (una mención cruza canales); con `Cualquiera` gana el `sees`: sin él, un miembro en modo «cualquier mensaje» despertaría con cada mensaje de un canal que ni siquiera ve, y la guardia no lo dejaría dormir nunca.

Sus dos llamadores pasan el miembro que ya tienen a mano: `wake.rs` lo clona en `anthill_ring` y en `anthill_after_turn`; `anthill_wait` lo busca en el hormiguero (ya lo busca para guardar `despertar`).

Tests de tabla en `board.rs` (los de `concerns` actuales pasan a construir `Miembro`):

- `channel_names_follow_the_rules`: válidos (`ui`, `a`, `core-2`, 24 caracteres) y no válidos (vacío, `UI`, `mi canal`, `-x`, 25 caracteres), más los reservados.
- `at_hash_main_is_detected_in_text`: `@#main`, `@#Main hola`, `mira @#main`, y los que no cuentan (`@#maint`, `correo@#main`, `#main`, `@#ui`).
- `a_member_sees_main_its_channels_and_its_mentions`: el coordinador y el monitor ven todo; un worker ve `main`, sus canales y lo que lo nombra; un canal ajeno no lo ve.
- `anything_mode_concerns_only_what_it_sees`: con `Cualquiera`, lo que `sees`; con `Menciones`, lo de siempre.
- `channel_mentions_name_the_subscribed_and_the_coordinator`: `@#ui` nombra a los apuntados y al coordinador; un canal archivado, desconocido o `main` no nombra a nadie; el autor no se excluye aquí (lo excluye `concerns`).

### 3. Publicar por dentro (`anthill/mod.rs`)

```rust
/// Añade un mensaje al tablero y lo guarda. No despierta a nadie. `canal`: `None` es `main`.
fn anthill_append(
    &mut self,
    id: &HormigueroId,
    autor: &str,
    texto: &str,
    tipo: TipoPost,
    canal: Option<&str>,
) -> Option<PostTablero>
```

- `menciones`: la unión de `board::mentions` y `board::channel_mentions`, ambas sobre la misma lista de miembros (vivos y que no sean el monitor), sin repetir y en el orden de la lista.
- El post lleva `canal`. Sus llamadas: `post_message` (el canal resuelto), el encargo de `add` (el primer canal del worker nuevo), y los avisos del monitor, que siempre van en `main`.

### 4. `anthill{action:"channel"}`

El despacho: `"channel" => self.anthill_channel(id, role, arguments)` en `anthill_tool`, y E2/E3 con `channel` en su lista.

```rust
/// `anthill` con `action:"channel"`: crea, apunta, desapunta, archiva o lista los canales. Crear
/// y archivar, solo el coordinador. Apuntarse y desapuntarse, cualquiera; apuntar o desapuntar
/// a otro, solo el coordinador.
fn anthill_channel(&mut self, id: &ConversacionId, role: Role, arguments: &Value) -> CommandResult
```

Antes de la op: `op` con `text_arg`; sin ella → E28; desconocida → E29.

**`create`**, en este orden:

1. `role != AnthillCoordinator` → `e13("channel")`.
2. `channel` con `text_arg`; sin valor → E32.
3. `board::validate_channel` → su error.
4. `ensure_anthill(id)`: crear un canal crea el hormiguero, como lo crea `title`.
5. Ya hay un canal con ese nombre → E33.
6. `topic` con `text_arg`, recortado a 80 caracteres; vacío vale.
7. Añade el `Canal { nombre, tema, creado_por: "coordinator", archivado: false }`, `save_anthill` y responde `{"status":"created","channel":"…","topic":"…"}`.

**`subscribe`** y **`unsubscribe`**:

1. Hormiguero: `anthill_caller_of(id, role)` y, si no existe el hormiguero, E21 (la misma comprobación de `contains_key` que hacen `kill` y `model`: `anthill_caller_of` no la hace).
2. `channel`; sin valor → E32. `"main"` → E34. Debe existir → E34.
3. `subscribe` sobre un archivado → E35. (`unsubscribe` de un archivado vale: salir se puede siempre.)
4. `name`: sin valor, quien llama. Con valor: el miembro → `e11` si no existe, `e08` si está eliminado. El objetivo no es worker → E36. Quien llama es un worker y el objetivo no es él → E37.
5. Apunta o quita el canal de `miembro.canales` (si ya estaba o no estaba, no hace nada), `save_anthill` y responde `{"status":"subscribed"|"unsubscribed","channel":"…","name":"…"}`.

**`archive`**:

1. `role != AnthillCoordinator` → `e13("channel")`. Sin hormiguero → E21 (no lo crea: archivar sin enjambre no tiene sentido).
2. `channel`; sin valor → E32; debe existir → E34.
3. `archivado = true`, `save_anthill` y responde `{"status":"archived","channel":"…"}`, aunque ya lo estuviera. No publica nada en el tablero.

**`list`**: cualquier miembro, sin hormiguero E21. Responde `{"channels":[{"name","topic","archived","created_by","members":["…"]}],"you":["…"]}`: `members` son los vivos apuntados, en orden de alta; `you` son los canales de quien llama.

### 5. `add` con `channels`

En `anthill_add`, después de la comprobación de `workspace` y antes de crear a nadie:

- `channels`: `None` o `null` → lista vacía. Si no es una lista, o algún elemento no es texto → `channels debe ser una lista de canales.` (inline, como el error de `tasks`).
- Cada nombre, tras `trim`, debe existir (E34) y no estar archivado (E35). Los repetidos se quitan: vale el primero.
- El miembro nuevo lleva `canales` tal cual (vacía si no vinieron). El encargo se publica en el primero, con `anthill_append(..., canal: channels.first().map(String::as_str))`.
- `anthill_create_worker` gana el parámetro `canales: &[String]`, y con él al miembro y al encargo. Con `n` o `tasks`, todas las copias llevan los mismos canales.

### 6. `post_message` y `read_board` con canal

**`post_message`**:

1. Tras `validate_post`: `board::names_main(text)` → E27.
2. `channel` con `text_arg`. `"main"` → `None`. Otro valor → debe existir (E34) y no estar archivado (E35). Sin `channel` → el canal por defecto del autor: `miembro.canales.first()`, o `None` si no tiene.
3. `anthill_append(..., canal)`. Lo demás igual.

**`read_board`**:

1. `channel` con `text_arg`. `"*"` → sin filtro: todos los mensajes. Un nombre → solo ese canal; `main` → solo los de `main` (`canal: None`); debe existir → E34; un archivado se lee sin error. Sin `channel` → lo que el miembro ve: `board::sees`.
2. El filtro se aplica al resultado de la consulta que toque (`since`, sin `since` o `seqs`). `status:true` lo ignora.
3. El cursor sigue la regla de siempre: `leido_hasta = max(leido_hasta, mayor seq devuelto)`.
4. Cada mensaje del JSON gana `"channel": "…"` cuando no es `main` (`read_message`).

**`anthill_wait`**: solo el cambio de `concerns` con su firma nueva. Con `Menciones`, una mención cruza canales y despierta igual; con `Cualquiera`, solo lo que `sees`.

### 7. Monitor (`anthill/monitor.rs`)

- La `{lista}` de M1 gana el canal: `format!("#{seq} (de {autor})")` pasa a llevar `, en #{canal}` cuando el mensaje no es de `main`. `texts::m1` no cambia: la lista se formatea donde se forma hoy.
- Regla nueva, pura:

```rust
/// Un canal atascado, con sus miembros y su último mensaje.
pub(crate) struct CanalAtascado<'a> {
    /// El canal.
    pub canal: &'a str,
    /// Sus apuntados vivos.
    pub miembros: Vec<&'a Miembro>,
    /// El `seq` y el `ms` de su último mensaje.
    pub seq: u64,
    pub ms: u64,
}

/// El primer canal atascado: uno con al menos dos apuntados vivos, todos aparcados, cuyo último
/// mensaje es de uno de ellos y no nombra a nadie, y que el coordinador ya leyó (lo que no leyó
/// es huérfano y va en M1). `leido_coordinador`: su cursor de lectura.
pub(crate) fn canal_atascado<'a>(
    canales: &[Canal],
    vistos: &[Visto<'a>],
    posts: &[PostTablero],
    leido_coordinador: u64,
) -> Option<CanalAtascado<'a>>
```

Recorre los canales no archivados; sus apuntados vivos (`worker` con el canal en `canales`); si menos de dos, si alguno está ocupado, o si su último mensaje falta, no es de un apuntado o nombra a alguien (`menciones` vacías y sin `todos`), sigue con el siguiente.

En `tic`, el canal atascado no es «esperando al usuario»: calcúlalo antes de ese retorno y que lo cancele, como hace `espera`. El `leido` del coordinador, que hoy se lee después, sube arriba. Después del bloque de M2/M3, el de M5; luego el de M1; luego M4:

```rust
if let Some(atasco) = atasco {
    let lista = atasco.miembros.iter().map(|m| m.nombre.clone()).collect::<Vec<_>>().join(", ");
    let texto = texts::m5(atasco.canal, &lista, &hora(atasco.ms));
    return aconsejar(memoria, format!("canal:{}:{}", atasco.canal, atasco.seq), texto);
}
```

Tests en `monitor.rs`:

- `a_stuck_channel_is_reported_to_the_coordinator`: dos workers apuntados a `ui`, aparcados, y su último mensaje de uno de ellos sin menciones; el coordinador lo leyó. El tic devuelve M5 con su clave y su texto exacto.
- `a_channel_is_not_stuck_when_busy_unread_archived_or_named`: tabla — un apuntado ocupado; el último mensaje sin leer; el canal archivado; un solo apuntado; el último mensaje nombra a alguien. En todos, `canal_atascado` es `None`.

### 8. `af-mcp` (`crates/af-mcp/src/main.rs`)

- `anthill`: `channel` en el enum de `action`, y las propiedades `op`, `channel` y `topic` de T3. `name` gana su papel de channel. `add` gana `channels`. Todo tal cual T3.
- `post_message` gana `channel` y `read_board` gana `channel`, tal cual T4 y T5 (descripciones incluidas).
- Amplía el test del esquema (`the_anthill_tool_takes_groups_a_workspace_and_a_fork`) con las propiedades nuevas.

### 9. `status` con canales

Cada miembro del JSON de `status` gana `"channels": ["…"]` cuando tiene alguno, junto a `added_by`.

## Tests (`host.rs`)

Con la ayuda `anthill` (RA2) y workers con `guion` (RA1). El coordinador crea canales y mueve a la gente con `orquesta [...]`; los workers, con `guion [...]`.

- `channels_are_created_listed_and_archived_by_the_coordinator_only`: sin `op` → E28; `op` rara → E29; sin `channel` → E32; `channel:"UI"` → E30; `channel:"all"` → E31; duplicado → E33. `list` devuelve el canal con su `topic`, `created_by` y `members`. Un worker con `list` también la ve; con `create` recibe «Solo el coordinador». `archive` y, otra vez, la misma respuesta.
- `a_worker_subscribes_itself_and_the_coordinator_moves_others`: un worker se apunta por `guion`; el coordinador apunta a otro por `name`; un worker que apunta a otro → E37; apuntar a `coordinator` o al `monitor` → E36; un nombre desconocido → E11.
- `the_brief_of_an_add_with_channels_goes_to_the_first`: `add` con `channels:["ui"]` → el encargo sale con `canal: "ui"`, el miembro queda apuntado, y `status` lo enseña. Un canal desconocido → E34; archivado → E35.
- `a_post_goes_to_the_default_channel_or_the_asked_one`: el worker apuntado publica sin `channel` y cae en su canal; con `channel:"main"` cae en `main`; con uno desconocido → E34; con uno archivado → E35.
- `reading_respects_channels_and_star_reads_all`: canales `ui` y `core`, mensajes en los tres sitios. El worker de `ui` lee sin `channel` y no ve lo de `core`; con `channel:"core"` sí, y con `channel:"*"` ve todo. Su cursor solo avanza hasta lo devuelto.
- `at_hash_main_is_refused_and_channel_mentions_wake_the_subscribed`: `@#main` → E27; el coordinador publica `@#ui ojo` y despierta al worker de `ui`, y no a otro que no esté apuntado.
- `a_mention_crosses_channels`: un mensaje en `main` que nombra al worker de `ui` lo despierta.
- `a_member_in_anything_mode_wakes_only_for_what_it_sees`: un worker de `ui` espera con `anthill_wait{mentions_only:false}`; un mensaje en `core` no lo despierta; uno en `main` sí.
- `an_archived_channel_is_still_readable_but_not_writable`: archivado `ui`; publicar en él → E35; apuntarse → E35; `read_board{channel:"ui"}` sigue devolviendo sus mensajes.
- `a_result_in_a_channel_is_reported_with_its_channel` (M1): con el tic corto del monitor, un worker publica en `ui` un resultado sin menciones que el coordinador no ha leído; el aviso M1 cita «#N (de …, en #ui)».
- `a_stuck_channel_is_reported_to_the_coordinator` (M5): dos workers de `ui` publican resultados sin menciones, el coordinador los lee con un turno del usuario y todos quedan aparcados; el siguiente tic publica M5 con su texto exacto.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-core -p af-storage -p af-engine -p af-mcp -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-engine anthill
cargo test -p af-mcp
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
npm --prefix ui run test -- anthill
```

Los dos tests del monitor llevan `Core::start_with_anthill_tick(300)`, como los de AH-08. Ejecuta `cargo test -p af-core-host --test host anthill` tres veces seguidas: los tres pases en verde, como pide la fase 7.

## Hecho cuando

Los tests pasan tres veces seguidas y, tras `core.restart()`, los canales del hormiguero y el canal de cada mensaje siguen en su sitio, igual que el resto del tablero.
