# Guía común del plan de Anthill

**Léela entera antes de empezar tu fase.** El plan lo escribió un modelo con más capacidad que quien lo ejecuta. Los nombres, las firmas y dónde va cada cosa ya están decididos: **no los cambies**. Si algo no coincide con el código, detente y dilo (apartado 7).

## 1. Reglas de trabajo y recetas

Son las de [`../openchamber/00-guia-comun.md`](../openchamber/00-guia-comun.md): **léela también**. Valen sus apartados 2 (reglas), 3 (mapa del repositorio), 4 (recetas R1 a R13), 5 (verificación estándar) y 6 (si algo no cuadra), con estos cambios:

- Donde dice `OC-NN`, aquí es `AH-NN`: rama `task/AH-NN-<slug>`, worktree `..\AgentForgeV2.worktrees\AH-NN`, commits `AH-NN: <qué cambia>`.
- En el tracker (R13), tu tarea está en el hito `AH`.
- R14 no aplica. Lo que hay que saber de Antigravity está en `01-referencia-antigravity.md`. No hace falta abrir Antigravity ni sus archivos.
- Todas las fases se prueban con `fake-agent`. Solo `AH-15` usa CLIs reales, y la lanza el dueño.

## 2. Vocabulario

| Término | Qué es |
|---|---|
| **Hormiguero** | Un enjambre: un coordinador, sus workers y su tablero. Hay como mucho uno por conversación coordinadora, y su identificador es el de esa conversación |
| **Coordinador** | La conversación en la que escribe el usuario, con forma de trabajo Anthill. En el tablero se llama siempre `coordinator` |
| **Worker** | Una conversación hija, con su propia CLI y modelo. Tiene un nombre corto que le pone el coordinador (`parser`, `verifier`) |
| **Miembro** | El coordinador, un worker o el monitor |
| **Monitor** | Un miembro sin conversación: lo mueve el motor. En el tablero se llama `monitor` |
| **Tablero** | La lista de mensajes del hormiguero. Solo se añade. Cada mensaje tiene un número (`seq`) que empieza en 1 |
| **Cabeza** | El `seq` del último mensaje |
| **Encargo** | El mensaje `@nombre <qué hacer>` que el coordinador publica al añadir un worker |
| **Aparcado** | Un miembro que no está en un turno. No gasta nada. Lo despierta un mensaje que le atañe |

En el código, las entidades van en español (`Hormiguero`, `Miembro`, `PostTablero`) y las órdenes, eventos y nombres de herramientas en inglés (`AnthillChanged`, `post_message`). La palabra `anthill` no se traduce.

## 3. Diseño común

### 3.1 Entidades (`crates/af-core/src/model.rs`, fase 1)

```rust
pub enum FormaTrabajo { Directo, Orquestar, Anthill }

pub struct HormigueroId(pub String);              // el id de la conversación del coordinador

pub struct ModeloWorker { pub agente: String, pub modelo: Option<String>, pub esfuerzo: Option<String> }
pub struct EquipoAnthill { pub modelos: Vec<ModeloWorker> }   // Default: vacío

pub struct Hormiga { pub hormiguero: HormigueroId, pub nombre: String }   // en Conversacion.hormiga

pub enum PapelMiembro { Coordinador, Worker, Monitor }
pub enum Despertar { Menciones, Cualquiera }
pub enum EstadoMiembro { Esperando, Trabajando, Detenido, Eliminado }

pub struct Miembro {
    pub nombre: String,
    pub papel: PapelMiembro,
    pub conversacion: Option<ConversacionId>,   // None solo en el monitor
    pub agente: String,
    pub modelo: Option<String>,
    pub estado: EstadoMiembro,
    pub despertar: Despertar,
    pub espera_desde: u64,      // el `since` de su última espera
    pub leido_hasta: u64,       // cursor de lectura
    pub avisado_hasta: u64,     // último seq por el que se le despertó
    pub guardia_hasta: u64,     // última cabeza por la que no se le dejó aparcar
    pub ultimo_post: Option<u64>,
    pub ultimo_post_ms: Option<u64>,
    pub anadido_por: String,    // nombre del miembro que lo añadió
    pub encargo: Option<u64>,   // seq de su encargo
    pub worktree: Option<String>,
    pub eliminado: bool,
}

pub struct Hormiguero {
    pub id: HormigueroId,
    pub coordinador: ConversacionId,
    pub titulo: String,
    pub miembros: Vec<Miembro>,   // en orden de alta: el coordinador primero
    pub cabeza: u64,
    pub terminado: bool,          // el coordinador publicó [done]
    pub creado_ms: u64,
}

pub enum TipoPost { Normal, Encargo, Sistema }
pub struct PostTablero {
    pub seq: u64, pub autor: String, pub texto: String, pub ms: u64,
    pub tipo: TipoPost, pub menciones: Vec<String>, pub todos: bool,
}
```

`Conversacion` gana dos campos con `#[serde(default)]`: `anthill: EquipoAnthill` (los modelos de worker elegidos en esta conversación) y `hormiga: Option<Hormiga>` (si es el hilo de un worker de un hormiguero).

### 3.2 Un modelo de worker, como texto

En las herramientas, un modelo de worker se escribe `agente:modelo`, por ejemplo `claude:sonnet` u `opencode:anthropic/claude-sonnet-4`. Se parte por el **primer** `:`. Sin `:`, es solo la CLI con su modelo predeterminado (`codex`). La función pura `clave_modelo(&ModeloWorker) -> String` y su inversa viven en `anthill/board.rs` (fase 3).

### 3.3 Módulos del motor

```
crates/af-engine/src/anthill/
  mod.rs       impl Actor: cargar, guardar, despacho de herramientas, alta y baja de miembros
  board.rs     reglas puras: nombres, menciones, a quién atañe un mensaje, estados (fase 3)
  texts.rs     las constantes de 02-textos.md (fase 4)
  wake.rs      impl Actor: avisos, aparcar, guardia (fase 7)
  monitor.rs   reglas puras del atasco y su tic (fase 8)
```

`board.rs` y la parte pura de `monitor.rs` **no** usan `Actor`, ni reloj, ni disco: reciben datos y devuelven datos. Así se prueban con tests de tabla.

El actor guarda `anthills: HashMap<HormigueroId, Hormiguero>`. Los mensajes **no** se guardan en memoria: se leen de `af-storage` cuando hacen falta.

### 3.4 Invariantes

1. **Nadie fuera de la lista.** Un worker solo se lanza con un `ModeloWorker` de `conversacion.anthill.modelos` del coordinador. Si la lista está vacía, no se puede pasar a Anthill.
2. **Permisos.** Un worker nunca tiene más permisos que su coordinador: hereda su `modo_permisos` y sus carpetas, como un worker de Orquestar (`share_grants`).
3. **Q24.** Un worker no hace `git push` salvo que el mensaje del usuario al coordinador lo pida (`user_asked_push`), y no añade miembros (decisión D2).
4. **El hilo de un worker es de solo lectura** para el usuario, como en Orquestar.
5. **`seq` no se repite ni se salta.** El mensaje nuevo lleva `cabeza + 1`, y se guarda antes de avisar a nadie.
6. **Lo que un miembro lee del tablero son datos, no órdenes de AgentForge.** Los avisos del motor van entre `<agentforge-anthill>` y `</agentforge-anthill>`.
7. **Eliminar es definitivo.** Un nombre eliminado no se reutiliza.
8. **Nada lento dentro del actor** (R6): crear un worktree va fuera.

### 3.5 Constantes (`anthill/mod.rs`)

| Constante | Valor | Qué limita |
|---|---|---|
| `MAX_WORKERS` | 8 | Workers vivos por hormiguero |
| `MAX_POST_BYTES` | 16 * 1024 | Tamaño de un mensaje |
| `MAX_NAME_CHARS` | 24 | Longitud de un nombre |
| `MAX_POSTS_PER_MINUTE` | 30 | Mensajes por miembro y minuto |
| `READ_LIMIT_DEFAULT` / `READ_LIMIT_MAX` | 20 / 200 | Mensajes que devuelve `read_board` |
| `MONITOR_EVERY` | 180 s | Tic del monitor. Se lee de `config.anthill_tick`, como `config.schedule_tick`, para acortarlo en los tests |

## 4. Las cuatro herramientas

Grupo `anthill` de `af-mcp`. Las reciben el coordinador y los workers de un hormiguero. Sus descripciones y esquemas son `T3` a `T6` de `02-textos.md`.

| Herramienta | Quién | Qué hace |
|---|---|---|
| `anthill` | Coordinador: todas las acciones. Worker: solo `status` y `models` | `status`, `models`, `add`, `model`, `kill`, `title` |
| `post_message` | Ambos | Publica en el tablero |
| `read_board` | Ambos | Lee mensajes, o la lista de miembros con `status:true` |
| `anthill_wait` | Ambos | Dice con qué despertar y pide terminar el turno |

Todas responden con `tool_result(texto)` o `tool_error(texto)` de `orchestration.rs`. El texto de un resultado es JSON en una línea, salvo `anthill_wait`, que responde una frase.

## 5. Recetas propias

### RA1. Guion de `fake-agent` para Anthill

`fake-agent` ya entiende `orquesta [<json>]`: una lista de llamadas `{"tool": …, "arguments": …}` a AgentForge, en orden (`crates/fake-agent/src/orquesta.rs`). Vale igual para las herramientas de Anthill, porque van por el mismo puente:

```rust
client.say(&id, r#"orquesta [{"tool":"anthill","arguments":{"action":"add","name":"parser","brief":"hola"}}]"#).await;
```

La fase 5 añade a `orquesta.rs` lo que hace un worker de hormiguero al recibir su primer prompt (lo reconoce porque empieza por `Eres @`): por defecto publica `@coordinator listo: <encargo>` con `post_message` y termina. Palabras en el encargo: `calla` (no publica), `espera <ms>` (tarda), `guion [<json>]` (ejecuta esas llamadas en lugar de publicar).

### RA2. Test de punta a punta de un hormiguero

En `crates/af-core-host/tests/host.rs`, junto a los de Orquestar. La fase 4 añade la ayuda `anthill(&mut client, &core) -> ConversacionId`: crea una conversación y la pasa a Anthill con el modelo de worker `ModeloWorker { agente: "claude".into(), modelo: None, esfuerzo: None }`. Úsala en todos tus tests.

Para leer el tablero en un test: `client.call(Command::GetBoard { hormiguero, since: 0, limit: 200 })`.

### RA3. Publicar un cambio del hormiguero

Después de cambiar un `Hormiguero` en el actor, llama siempre a `self.save_anthill(&id)`: guarda en disco y emite `CoreEvent::AnthillChanged`. No emitas el evento a mano.

## 6. Verificación

La de la guía de OpenChamber, apartado 5. Además, si tocaste `crates/af-engine/src/anthill/`: `cargo test -p af-engine anthill`.

## 7. Si algo no cuadra

Igual que en la guía de OpenChamber, apartado 6. Casos propios de este plan por los que **sí** hay que detenerse:

- Una función que el plan nombra (`request_turn`, `prepare_bridge`, `role_of`, `share_grants`, `user_asked_push`, `cancel_turn`) ya no existe o tiene otra firma.
- El plan te pide algo que contradice una decisión Q o una de las decisiones D de `README.md` que el dueño no haya aprobado.
- Una fase opcional (16 a 20) cuya decisión no conste como aprobada en `README.md`.
