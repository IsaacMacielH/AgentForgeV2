# Fase 20a. Narrador y Resumen: núcleo

**Tarea:** `AH-20` · **Rama:** `task/AH-20-narrador-nucleo` · **Depende de:** AH-14, la decisión **D4** y AH-19a · **Toca:** `af-core`, `af-mcp`, `af-engine`, `fake-agent`, `af-core-host` (tests)

El diseño es el de [fase-20-opcional-narrador.md](fase-20-opcional-narrador.md): no lo cambies, solo lo concreta esta ficha. La parte de interfaz es la [20b](fase-20b-narrador-interfaz.md). El texto del narrador (T10), el aviso T7f, la frase de T1 y los errores E38 a E42 ya están escritos en [02-textos.md](02-textos.md) con fecha 2026-11-18: cópialos tal cual.

## Decisiones al partir (2026-11-18)

- **Depende de AH-19a**, además de AH-14 y D4. El narrador lo ve todo, y «lo ve todo» es un caso de `board::sees`, que nace en la 19a. Ejecutar la 20a sin la 19a dejaría dos reglas de despertar que se pisan; con la 19a fusionada es una línea.
- **El interruptor se lee al crear el hormiguero.** Cambiarlo con el enjambre ya creado se rechaza con un `BadRequest`, en vez de añadir o quitar al narrador en marcha: el narrador gasta desde el primer mensaje, y encenderlo o apagarlo detrás del coordinador sin que el usuario lo vea es peor que decirle que lo elige al empezar. El selector guarda su elección en `Conversacion.anthill.narrador` (y en la del espacio, como los modelos), así que una conversación nueva ya nace con ella.
- **El modelo del narrador viaja en `EquipoAnthill.narrador`** con `#[serde(default)]`, como pide el encargo: `Option<ModeloWorker>` y siempre de la lista `modelos`, que es la única que puede lanzarse (invariante 1 de la guía).
- **La vista vive en `Hormiguero.vista`**, también con `#[serde(default)]`. Llega a la interfaz dentro del hormiguero, por `AnthillChanged` y la instantánea, sin orden ni evento nuevos ni `PROTOCOL_VERSION`: es un campo más del JSON del hormiguero, como `worktree` lo fue de `Miembro` en AH-09.
- **`hasta_seq` y `actualizado_ms` los fija el motor** al guardar una vista: el `leido_hasta` del narrador y `now_ms()`. Los que mande el narrador en esos dos campos se ignoran, para que la línea de estado de la pestaña no mienta.
- **E6 gana `narrator`** en su lista de reservados, porque `@narrator` tiene que nombrar a alguien. Su texto nuevo está en 02-textos.md con la fecha.
- **`read_board` la recibe el narrador**: leer no es publicar. Lo que no se le sirve es lo demás: ni `post_message`, ni `anthill`, ni `anthill_wait`.

## Objetivo

Encendido el interruptor, el motor añade a un narrador que no trabaja ni publica en el tablero: despierta con cualquier mensaje, lee lo nuevo y mantiene en `Hormiguero.vista` el resumen para el usuario, validado por el motor. No cuenta para el tope de workers, ni en Miembros, ni en el Grafo, ni para el monitor, y el usuario le pasa comentarios por el tablero con `@narrator user feedback:`.

## Tareas

### 1. Modelo (`crates/af-core/src/model.rs`)

- `EquipoAnthill.narrador: Option<ModeloWorker>` con `#[serde(default)]`, debajo de `modelos`, con su comentario: «El modelo del narrador del resumen, de la lista. Sin valor, no hay narrador.»
- `PapelMiembro::Narrador`: «El narrador. Lo añade el motor cuando el usuario enciende el resumen; mantiene la vista para el usuario.»
- `Hormiguero.vista: Option<Vista>` con `#[serde(default)]`, debajo de `terminado`.
- `RESERVED` de `board.rs` gana `"narrator"`, y E6 su texto nuevo.
- Los tipos de la vista, con las enumeraciones cerradas del diseño y `#[serde(rename_all = "snake_case")]` en cada una:

```rust
/// En qué punto está un hilo o un tramo del resumen.
pub enum EstadoTramo { EnCola, Activo, Bloqueado, Revision, Hecho, Fallido }

/// Qué pide la atención de un elemento del resumen.
pub enum TipoAtencion { Decision, Fallo, Revision, Atasco, Cuota, Error, Aviso }

/// Cuánto importa un elemento que pide atención.
pub enum Gravedad { Alta, Media, Baja }

/// A qué apunta una referencia de la vista: un mensaje del tablero o un miembro.
#[serde(untagged)]
pub enum ApuntaVista {
    Seq {
        #[ts(type = "number")]
        seq: u64,
    },
    Miembro {
        miembro: String,
    },
}

/// Una referencia de la vista. `sin_verificar` lo pone el motor, no el narrador.
pub struct RefVista {
    /// A qué apunta.
    pub apunta: ApuntaVista,
    /// No apunta a un mensaje del tablero ni a un miembro vivo: la interfaz lo pinta atenuado.
    #[serde(default)]
    pub sin_verificar: bool,
}

/// El objetivo del enjambre, tal como lo cuenta el narrador.
pub struct ObjetivoVista { pub titulo: String, pub linea: String }

/// Un hilo de trabajo del resumen: sus tramos, por id.
pub struct HiloVista {
    pub id: String, pub titulo: String, pub objetivo: String, pub ahora: String,
    pub estado: EstadoTramo, pub tramos: Vec<String>,
}

/// Un tramo de trabajo, con sus responsables y sus referencias.
pub struct TramoVista {
    pub id: String, pub titulo: String, pub responsables: Vec<String>,
    pub estado: EstadoTramo, pub nota: String, pub refs: Vec<RefVista>,
}

/// Lo que pide la atención del usuario.
pub struct AtencionVista {
    pub id: String, pub tipo: TipoAtencion, pub gravedad: Gravedad,
    pub titulo: String, pub por_que: String, pub refs: Vec<RefVista>,
}

/// Un hito cumplido o un riesgo, con sus referencias.
pub struct NotaVista { pub id: String, pub texto: String, pub refs: Vec<RefVista> }

/// El resumen del enjambre que mantiene el narrador. Sus campos son los del esquema de la
/// ficha 20: copiados tal cual.
pub struct Vista {
    #[ts(type = "number")] pub hasta_seq: u64,
    #[ts(type = "number")] pub actualizado_ms: u64,
    pub objetivo: ObjetivoVista,
    pub resumen: String,
    pub hilos: Vec<HiloVista>,
    pub tramos: Vec<TramoVista>,
    pub atencion: Vec<AtencionVista>,
    pub hitos: Vec<NotaVista>,
    pub riesgos: Vec<NotaVista>,
}
```

`cargo test -p af-core` regenera `ui/src/generated` (`Vista.ts` y los demás). Como en la 19a, la interfaz no se toca aquí pero sus fixtures sí: los literales de `EquipoAnthill`, `Miembro` y `Hormiguero` de los tests ganan los campos nuevos para que el typecheck siga limpio.

### 2. Validación pura (`crates/af-engine/src/anthill/view.rs`, módulo nuevo)

Ni `Actor`, ni reloj, ni disco. Topes:

| Constante | Valor | Qué limita |
|---|---|---|
| `MAX_VIEW_BYTES` | 64 * 1024 | El JSON entero de la vista |
| `MAX_HILOS` | 24 | Hilos |
| `MAX_TRAMOS` | 64 | Tramos |
| `MAX_ATENCION` | 32 | Elementos de atención |
| `MAX_NOTAS` | 32 | Hitos, y otros tantos riesgos |
| `TITULO_CHARS` | 120 | Títulos de objetivo, hilos, tramos y atención |
| `LINEA_CHARS` | 400 | `linea`, objetivo y `ahora` de un hilo, `nota`, `por_que`, `texto` |
| `RESUMEN_CHARS` | 4000 | `resumen` |

```rust
/// Lee el JSON de una vista. `Err` si no cabe o no encaja en el esquema.
pub(crate) fn parse(json: &str) -> Result<Vista, ()>

/// Comprueba y normaliza una vista para guardarla. `cabeza`: la del tablero; `miembros`: los
/// vivos del hormiguero.
pub(crate) fn validar(vista: Vista, cabeza: u64, miembros: &[&str]) -> Vista
```

- `parse`: `serde_json::from_str` sobre `Vista`. Un JSON más grande que `MAX_VIEW_BYTES`, o con algo que no encaje (falta un campo, un `estado` que no es de la lista, una `refs` con algo que no es `{seq}` ni `{miembro}`), es `Err`.
- `validar`, regla a regla:
  1. El `id` de cada elemento cumple `^[a-z0-9-]{1,40}$`. El que no, se descarta; el repetido también (vale el primero).
  2. `refs`: una `{seq}` mayor que `cabeza` (o 0) queda con `sin_verificar: true`; un `{miembro}` que no está en `miembros`, igual. Lo demás, `sin_verificar: false`.
  3. Los elementos con `refs` (tramos, atención, hitos y riesgos) que se quedan sin ninguna, se descartan. Un hilo sin tramos se conserva: su `objetivo` y su `ahora` siguen pintándose.
  4. Los `tramos` de un hilo que no existen (descartados o nunca escritos) se quitan de su lista.
  5. `responsables` que no están en `miembros` se quitan.
  6. Los textos se recortan por caracteres a sus topes; no se reescriben.
  7. Cada lista se queda con sus primeros elementos: sobran, fuera.
  8. `atencion` se ordena: por `tipo` en el orden Decision, Fallo, Revision, Atasco, Cuota, Error, Aviso; dentro, por `gravedad` Alta, Media, Baja; dentro, como vinieron.

Tests de tabla en `view.rs`:

- `a_view_is_parsed_within_its_size`: una vista buena pasa; una de más de 64 KiB y una sin `resumen` dan `Err`.
- `elements_with_bad_or_repeated_ids_are_discarded`.
- `elements_without_refs_are_discarded` (y el hilo sin tramos se queda).
- `refs_beyond_the_head_or_to_strangers_are_marked_unverified`.
- `texts_are_trimmed_and_lists_are_capped`.
- `attention_is_sorted_by_type_and_gravity`.

### 3. El papel del narrador (`crates/af-engine/src/orchestration.rs`)

- `Role::AnthillNarrator`.
- `role_of`: quien tiene `hormiga` ya es hoy `AnthillWorker`. Ahora: busca en el hormiguero de esa `hormiga` el miembro de ese nombre; si su `papel` es `Narrador` → `AnthillNarrator`; si no existe el miembro o es otro, `AnthillWorker` como siempre. Es un `HashMap` y un `find`: lo mismo que ya hace `anthill_of`.
- `Role::tools()`: `AnthillNarrator => "narrador"`.
- `on_orchestrate`: antes del bloque de `crate::anthill::TOOLS`, el de `crate::anthill::NARRATOR_TOOLS`:

```rust
/// Las herramientas del narrador: leer el tablero y publicar la vista.
pub(crate) const NARRATOR_TOOLS: [&str; 2] = ["read_board", "publish_view"];
```

```rust
/// Las herramientas del narrador. `read_board` no es solo suya: quien no es el narrador sigue
/// el camino de siempre; `publish_view` sí lo es.
fn anthill_narrator_tool(&mut self, id: &ConversacionId, role: Role, tool: &str, arguments: &Value) -> CommandResult {
    if role != Role::AnthillNarrator {
        if tool == "publish_view" {
            return tool_error(texts::E38);
        }
        return self.anthill_tool(id, role, tool, arguments);
    }
    match tool {
        "read_board" => self.anthill_read_board(id, arguments),
        "publish_view" => self.anthill_publish_view(id, arguments),
        other => tool_error(&format!("Herramienta desconocida: {other}.")),
    }
}
```

### 4. El alta del narrador (`anthill/mod.rs`)

- `ensure_anthill`: tras insertar el hormiguero, si `conversacion.anthill.narrador` es `Some(model)`, añade el miembro y su conversación. El miembro: `nombre: "narrator"`, `papel: Narrador`, `conversacion: Some(id nueva)`, `agente` y `modelo` del modelo, `despertar: Cualquiera`, `anadido_por: "agentforge"`, `encargo: None`, lo demás como el del monitor. La conversación: como la de un worker (mismas raíces reescritas y mismo modo de permisos que el coordinador, `hormiga { hormiguero, nombre: "narrator" }`, título `Anthill · narrator`), con `share_grants` y sin `ask_before_push`: no escribe nunca. Sácalo a una función propia, `fn anthill_create_narrator(&mut self, id: &ConversacionId, model: &ModeloWorker)`, junto a `anthill_create_worker`, para no engordar `ensure_anthill`. No publica encargo: el narrador no habla en el tablero.
- El primer turno no se pide aquí, sino al terminar el que crea el hormiguero, para que el narrador lea los encargos y no un tablero vacío:

```rust
/// Pide el primer turno del narrador si aún no ha dado ninguno: lee el tablero entero y publica
/// su primera vista. La llaman `add` y `title` al terminar, y `load_anthills` al arrancar.
fn anthill_narrator_start(&mut self, id: &HormigueroId)
```

Busca el miembro `Narrador` vivo; lee su hilo con `messages_page` y, si ya hay una respuesta del agente (la ayuda `answered`, la misma de `resume_first_turn`), no hace nada; si no, `request_turn` con el aviso `Parte::Notice { texto: "Resumen: empieza" }` y `texts::narrator_first_prompt(&anthill.titulo)`.

Llamadas: al final de `anthill_add` (después de crear a todos los workers y sus encargos) y al final de `anthill_title`. Y en `load_anthills`, tras el bucle de `resume_first_turn`, una pasada de `anthill_narrator_start` por hormiguero: un narrador que no llegó a contestar recibe su turno otra vez tras un reinicio.

- `slash_anthill`: hoy construye `EquipoAnthill { modelos }` con la lista del espacio y pierde al narrador. Consérvalo: `EquipoAnthill { modelos, narrador: <el del espacio> }`.
- `set_work_mode`: el `narrador` pedido debe estar en la lista (con `board::find_model`, como `add` hace con el suyo); si no → `BadRequest` con «el modelo del narrador debe estar en la lista de workers». Y si la conversación ya tiene hormiguero, la elección está ya tomada: si cambia (antes no había y ahora sí, o al revés, o cambia el modelo), `BadRequest` con «El resumen del enjambre se elige al crearlo: ya hay enjambre en esta conversación.» Sin hormiguero, se guarda tal cual.
- `anthill_add`: el conteo de vivos ya filtra `papel == Worker`; el narrador no ocupa plaza y no despierta a nadie con su encargo (no tiene).
- `anthill_kill` con `name == "narrator"` → E41, y `anthill_model` con `name == "narrator"` → E42: el objetivo con `papel == Narrador` responde lo suyo antes de llegar al `e11` de los que no son workers.
- `role_name`: `PapelMiembro::Narrador => "narrador"`.
- `forget_anthill`: hoy mata a los `Worker`. Mata también al narrador, y borra su hilo: `anthill_worker_threads` gana a los `Narrador` en su filtro.
- `board::sees` gana el caso: `PapelMiembro::Narrador` lo ve todo, como el monitor.
- `mentions`: sin cambio. El narrador no es `Monitor`, así que `@narrator` ya nombra a alguien desde `anthill_append`.

### 5. `publish_view` (`anthill/mod.rs`)

```rust
/// `publish_view`: valida y guarda el resumen que publica el narrador.
fn anthill_publish_view(&mut self, id: &ConversacionId, arguments: &Value) -> CommandResult
```

1. `anthill_caller` y el miembro: si no es el `Narrador` → E38.
2. `view`: un `Value::String` se parsea como JSON; un `Value::Object` se toma tal cual. Sin valor o `null` → E39.
3. `view::parse` → `Err` → E40 (y la última vista buena se queda donde está).
4. `view::validar(vista, cabeza, nombres vivos)`.
5. `vista.hasta_seq = leido_hasta` del narrador; `vista.actualizado_ms = now_ms()`.
6. `hormiguero.vista = Some(vista)`, `save_anthill` (RA3: guarda y emite `AnthillChanged`, que la pestaña Resumen ya escucha) y responde `{"status":"published","until_seq":N}`.

No publica nada en el tablero y no despierta a nadie: el narrador ya se despertará con lo que venga después.

### 6. Despertar (`anthill/wake.rs`)

- `anthill_ring`: sin cambio. El narrador está en la lista de miembros con conversación, y `concerns` con `Cualquiera` y `sees` a true lo despierta con cada mensaje que no sea suyo (y él no publica: nunca es suyo).
- `anthill_after_turn`: para el `Narrador`, el `wake` del recuento de pendientes es siempre `Cualquiera`, y al aparcarlo no se le toca el `despertar` ni se le pone `espera_desde` distinto del de los demás: se aparca con `Cualquiera` y `espera_desde = leido_hasta`. La guardia, igual que la de todos. Sin este caso, el aparcar de siempre lo dejaría en `Menciones` y dejaría de despertar con el tablero.

### 7. Textos (`crates/af-engine/src/anthill/texts.rs`)

Copia de 02-textos.md, tal cual:

- `NARRATOR_RULE` (T10) y `narrator_first_prompt(titulo)` (T10 + T7f).
- La frase de T1 (el párrafo del narrador y `@narrator user feedback:`) en `COORDINATOR_RULE`.
- `E38` a `E42` y el texto nuevo de `e06` (con `narrator`).
- El `m5` del monitor no es tuyo: es de la 19a. Si no está en `texts.rs`, la 19a no se ha ejecutado todavía y esta fase no puede empezar.

Y en `af-mcp`, `narrador_definitions()` con la descripción y el esquema de T10 (`view` de tipo string), junto a `anthill_definitions`: `Roles` gana `narrador: bool` (parseado de `has("narrador")`), `NARRATOR_TOOLS = ["read_board", "publish_view"]`, y `read_board` se define igual que en `anthill_definitions` (la misma T5). Amplía los tests del grupo.

### 8. `fake-agent` (`crates/fake-agent/src/orquesta.rs`)

Un prompt que empieza por `Eres el narrador` es un turno del narrador: `Turn::AnthillNarrator`. Sus palabras van en el título del enjambre, que T7f le copia en el prompt, así que se buscan en el texto entero:

| Palabra | Qué hace |
|---|---|
| `calla` | no publica nada: responde «Sin publicar.» |
| `vista-mala` | llama a `publish_view` con un JSON roto (`{"objetivo":` sin cerrar) y responde «Vista publicada.» igual (el error lo pone el motor) |
| `espera <ms>` | espera antes de publicar |
| ninguna | publica la vista fija de abajo y responde «Vista publicada.» |

La vista fija, exacta:

```json
{"objetivo":{"titulo":"Prueba","linea":"lo que pidió el usuario"},"resumen":"Vista de prueba: un hilo con su tramo, una atención, un hito y un riesgo.","hilos":[{"id":"hilo-1","titulo":"Primer hilo","objetivo":"hacer la prueba","ahora":"espera","estado":"activo","tramos":["tramo-1"]}],"tramos":[{"id":"tramo-1","titulo":"Tramo de prueba","responsables":["parser"],"estado":"activo","nota":"publicó su encargo","refs":[{"seq":1}]}],"atencion":[{"id":"at-1","tipo":"aviso","gravedad":"baja","titulo":"Aviso de prueba","por_que":"para verlo pintado","refs":[{"miembro":"coordinator"}]}],"hitos":[{"id":"hito-1","texto":"Hito de prueba","refs":[{"seq":1}]}],"riesgos":[{"id":"riesgo-1","texto":"Riesgo de prueba","refs":[{"miembro":"coordinator"}]}]}
```

La fila del narrador va a la tabla del comentario de cabecera de `orquesta.rs`, como las demás.

## Tests (`host.rs`)

Ayudas: `anthill_in` con un `EquipoAnthill { modelos, narrador: Some(claude) }` nuevo (una función `anthill_with_narrator` junto a `anthill`), y el título del enjambre, que lleva las palabras del narrador a su prompt.

- `the_narrator_is_added_by_the_engine_and_writes_its_first_view`: tras el primer `add`, el hormiguero tiene `coordinator`, `monitor`, `narrator` y el worker, en ese orden; su conversación es `Anthill · narrator`; su primer turno termina con «Vista publicada.»; `hormiguero.vista` es `Some`, con `hasta_seq` igual a la cabeza, y `status` lo enseña con `role: "narrador"`.
- `the_narrator_wakes_on_any_post_and_reads_everything`: el worker publica; el hilo del narrador recibe «Tablero: mensaje nuevo #N» y un turno. Con un canal de por medio (crea `ui`, apunta al worker, publica en `ui`), despierta igual: lo ve todo.
- `the_narrator_does_not_count_as_a_worker`: con el narrador vivo caben los 8 workers de `MAX_WORKERS`, y el noveno recibe E10.
- `user_feedback_reaches_the_narrator`: el coordinador publica `@narrator user feedback: sé más breve`; el narrador recibe un turno (y fake-agent responde «Despertado.»).
- `a_bad_view_keeps_the_last_good_one`: título con `vista-mala`; el primer turno del narrador deja el error E40 en su hilo y `hormiguero.vista` en `None`. Un mensaje cualquiera lo despierta: su aviso no lleva el título, publica la vista fija y `vista` pasa a `Some`.
- `publish_view_from_anyone_else_is_refused`: el `guion` de un worker llama a `publish_view` → E38. Y `kill` y `model` sobre `narrator` → E41 y E42.
- `the_narrator_choice_is_fixed_once_the_anthill_exists`: `SetWorkMode` con otro `narrador` (o sin él) sobre una conversación con enjambre → `BadRequest` con su mensaje; sin enjambre, se guarda.
- `a_narrator_that_never_answered_is_restarted`: el título lleva `espera 5000`, para que el primer turno del narrador tarde; `core.restart()` antes de que acabe y el narrador, que no llegó a contestar, vuelve a recibir su primer turno tras el arranque.
- `texts` de `texts.rs`: T10 con sus marcas y sus llaves, T7f con el título, y E38 a E42 palabra por palabra, más el texto nuevo de E6.

## Verificación

```powershell
cargo fmt --all
cargo clippy -p af-core -p af-engine -p af-mcp -p fake-agent -p af-core-host --all-targets -- -D warnings
cargo test -p af-core
cargo test -p af-engine anthill
cargo test -p af-mcp
cargo test -p fake-agent
cargo test -p af-core-host --test host
npm --prefix ui run typecheck
```

Ejecuta `cargo test -p af-core-host --test host anthill` tres veces seguidas, como pide la fase 7: aquí también hay despertares con tiempos.

## Hecho cuando

Los tests pasan tres veces seguidas y, tras `core.restart()`, el hormiguero conserva su vista, su narrador vuelve a recibir el turno si no había contestado, y el que no tenga narrador es exactamente el de antes de la fase: ni miembro nuevo, ni campo que moleste.
