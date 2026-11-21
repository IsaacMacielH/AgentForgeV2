//! Las reglas puras del monitor de atascos (fase 8).
//!
//! Un enjambre puede quedarse parado: todos aparcados, cada uno esperando a otro, y el trabajo sin
//! terminar. Nadie publica, así que nadie despierta. Estas reglas deciden, en cada tic, si hay que
//! publicar un aviso en el tablero y cuál.
//!
//! No usan `Actor`, ni reloj, ni disco: reciben el hormiguero, sus miembros, los mensajes del tablero
//! y la memoria del tic anterior, y devuelven qué hacer.

use af_core::model::{Canal, Hormiguero, Miembro, PapelMiembro, PostTablero};

use super::texts;

/// Tics seguidos sin cambios que bastan para dejar de vigilar un hormiguero que espera al usuario.
const QUIETOS_PARA_DORMIR: u32 = 5;

/// Avisos seguidos por el mismo atasco.
const AVISOS_MAX: u32 = 3;

/// Tics entre dos avisos del mismo atasco.
const TICS_ENTRE_AVISOS: u32 = 3;

/// Lo que el monitor recuerda de un hormiguero entre tics. No se guarda en disco.
#[derive(Default)]
pub(crate) struct Memoria {
    /// La clave del último aviso.
    pub ultima: Option<String>,
    /// Avisos seguidos con esa clave.
    pub avisos: u32,
    /// Tics desde el último aviso.
    pub tics_desde: u32,
    /// Tics seguidos sin cambios en el tablero.
    pub quietos: u32,
    /// La cabeza que se vio en el tic anterior.
    pub cabeza_vista: u64,
    /// Los `(miembro, seq)` ya avisados con M2.
    pub pingados: Vec<(String, u64)>,
}

/// Un miembro, como lo ve el monitor.
pub(crate) struct Visto<'a> {
    /// El miembro.
    pub miembro: &'a Miembro,
    /// Si está en un turno o con el turno en cola: uno en cola va a empezar solo (AH-26), así que
    /// tampoco es un atasco.
    pub ocupado: bool,
}

/// Un canal atascado, con sus miembros y su último mensaje (AH-19).
pub(crate) struct CanalAtascado<'a> {
    /// El canal.
    pub canal: &'a str,
    /// Sus apuntados vivos.
    pub miembros: Vec<&'a Miembro>,
    /// El `seq` de su último mensaje.
    pub seq: u64,
    /// El `ms` de su último mensaje.
    pub ms: u64,
}

/// Qué hacer en un tic.
pub(crate) enum Tic {
    /// Nada.
    Nada,
    /// Ya no hay nada que vigilar.
    Dormir,
    /// Publicar este aviso en el tablero.
    Avisar {
        /// La clave del aviso, para no repetirlo.
        clave: String,
        /// El texto del mensaje.
        texto: String,
    },
}

/// Decide qué hace el monitor en un tic. `posts`: los mensajes del tablero, en orden. `hora` convierte
/// los milisegundos de un mensaje en `HH:MM`.
pub(crate) fn tic(
    anthill: &Hormiguero,
    vistos: &[Visto<'_>],
    posts: &[PostTablero],
    memoria: &mut Memoria,
    hora: &dyn Fn(u64) -> String,
) -> Tic {
    let workers: Vec<&Visto<'_>> = vistos
        .iter()
        .filter(|visto| vivo(visto.miembro) && visto.miembro.papel == PapelMiembro::Worker)
        .collect();
    if anthill.terminado || workers.is_empty() {
        return Tic::Dormir;
    }
    // Un turno largo no es un atasco. El narrador no cuenta: trabaja a cada mensaje del tablero
    // (AH-20).
    if vistos.iter().any(|visto| {
        visto.ocupado && vivo(visto.miembro) && visto.miembro.papel != PapelMiembro::Narrador
    }) {
        memoria.quietos = 0;
        memoria.cabeza_vista = anthill.cabeza;
        return Tic::Nada;
    }
    // Quietud: el tablero no cambia tic tras tic. Sin ningún aviso previo, tras cinco tics el
    // enjambre se deja de vigilar hasta que alguien publique.
    if anthill.cabeza == memoria.cabeza_vista {
        memoria.quietos += 1;
    } else {
        memoria.quietos = 0;
        memoria.cabeza_vista = anthill.cabeza;
    }
    if memoria.quietos >= QUIETOS_PARA_DORMIR && memoria.ultima.is_none() {
        return Tic::Dormir;
    }
    let espera = pendiente(&workers, posts);
    let coordinador = vistos
        .iter()
        .find(|visto| visto.miembro.papel == PapelMiembro::Coordinador);
    // El leído del coordinador decide también si un canal está atascado (AH-19).
    let leido = coordinador.map_or(0, |visto| visto.miembro.leido_hasta);
    // El canal atascado no es «esperando al usuario»: lo calcula antes de ese retorno y lo
    // cancela, como hace `espera` (AH-19).
    let atasco = canal_atascado(&anthill.canales, vistos, posts, leido);
    // Espera al usuario: el coordinador lo ha leído todo y ningún worker tiene nada sin contestar.
    if coordinador.is_some_and(|visto| visto.miembro.leido_hasta == anthill.cabeza)
        && espera.is_none()
        && atasco.is_none()
    {
        return Tic::Nada;
    }
    let hora_ultima = hora(posts.last().map_or(0, |post| post.ms));
    if let Some((miembro, seq)) = espera {
        let nombre = miembro.nombre.clone();
        let ya_pingado = memoria
            .pingados
            .iter()
            .any(|(pingado, avisado)| *pingado == nombre && *avisado == seq);
        if ya_pingado {
            let texto = texts::m3(&nombre, seq, &hora_ultima);
            return aconsejar(memoria, format!("silent:{nombre}:{seq}"), texto);
        }
        memoria.pingados.push((nombre.clone(), seq));
        let texto = texts::m2(&nombre, seq);
        return aconsejar(memoria, format!("ping:{nombre}:{seq}"), texto);
    }
    if let Some(atasco) = atasco {
        let lista = atasco
            .miembros
            .iter()
            .map(|miembro| miembro.nombre.clone())
            .collect::<Vec<_>>()
            .join(", ");
        let texto = texts::m5(atasco.canal, &lista, &hora(atasco.ms));
        return aconsejar(
            memoria,
            format!("canal:{}:{}", atasco.canal, atasco.seq),
            texto,
        );
    }
    let huerfanos: Vec<&PostTablero> = posts
        .iter()
        .filter(|post| post.seq > leido && suelto(post))
        .collect();
    if let Some(ultimo) = huerfanos.last() {
        // La lista dice el canal de cada mensaje cuando no es main (AH-19).
        let lista = huerfanos
            .iter()
            .map(|post| match &post.canal {
                Some(canal) => format!("#{} (de {}, en #{})", post.seq, post.autor, canal),
                None => format!("#{} (de {})", post.seq, post.autor),
            })
            .collect::<Vec<_>>()
            .join(", ");
        let texto = texts::m1(&lista, &hora_ultima);
        return aconsejar(memoria, format!("orphan:{}", ultimo.seq), texto);
    }
    let lista = workers
        .iter()
        .map(|visto| match visto.miembro.ultimo_post {
            Some(seq) => format!("{} #{seq}", visto.miembro.nombre),
            None => format!("{} (ninguno)", visto.miembro.nombre),
        })
        .collect::<Vec<_>>()
        .join(", ");
    let texto = texts::m4(&lista);
    aconsejar(memoria, format!("idle:{}", anthill.cabeza), texto)
}

/// Si un miembro vive: no fue eliminado.
fn vivo(miembro: &Miembro) -> bool {
    !miembro.eliminado
}

/// Si el mensaje es de un worker, no nombra a nadie y no es del coordinador ni del monitor: nadie lo
/// va a leer.
fn suelto(post: &PostTablero) -> bool {
    post.autor != "coordinator"
        && post.autor != "monitor"
        && post.menciones.is_empty()
        && !post.todos
}

/// El worker vivo que lleva más tiempo esperando una respuesta: el primero nombrado en un mensaje
/// posterior a su último post, con el `seq` de ese mensaje.
fn pendiente<'a>(workers: &[&'a Visto<'_>], posts: &[PostTablero]) -> Option<(&'a Miembro, u64)> {
    let mut espera: Option<(&Miembro, u64)> = None;
    for worker in workers {
        let miembro = worker.miembro;
        // Sin encargo no contestó nunca a nada; sin post, cuenta desde su encargo.
        let Some(desde) = miembro.ultimo_post.or(miembro.encargo) else {
            continue;
        };
        for post in posts {
            if post.seq <= desde {
                continue;
            }
            // Los avisos del propio monitor no son trabajo nuevo para el miembro: si contaran, cada
            // M2 crearía otra mención pendiente y el monitor no pararía nunca.
            if post.autor == "monitor" {
                continue;
            }
            let nombrado = post.todos
                || post
                    .menciones
                    .iter()
                    .any(|mencion| mencion == &miembro.nombre);
            if !nombrado {
                continue;
            }
            if espera.is_none_or(|(_, avisado)| post.seq < avisado) {
                espera = Some((miembro, post.seq));
            }
            break;
        }
    }
    espera
}

/// El primer canal atascado: uno con al menos dos apuntados vivos, todos aparcados, cuyo último
/// mensaje es de uno de ellos y no nombra a nadie, y que el coordinador ya leyó (lo que no leyó
/// es huérfano y va en M1). `leido_coordinador`: su cursor de lectura (AH-19).
pub(crate) fn canal_atascado<'a>(
    canales: &'a [Canal],
    vistos: &[Visto<'a>],
    posts: &[PostTablero],
    leido_coordinador: u64,
) -> Option<CanalAtascado<'a>> {
    for canal in canales.iter().filter(|canal| !canal.archivado) {
        // Sus apuntados vivos: workers con el canal entre los suyos.
        let apuntados: Vec<&Visto<'a>> = vistos
            .iter()
            .filter(|visto| {
                vivo(visto.miembro)
                    && visto.miembro.papel == PapelMiembro::Worker
                    && visto.miembro.canales.contains(&canal.nombre)
            })
            .collect();
        // Menos de dos, o alguno ocupado: no está atascado.
        if apuntados.len() < 2 || apuntados.iter().any(|visto| visto.ocupado) {
            continue;
        }
        let Some(ultimo) = posts
            .iter()
            .rev()
            .find(|post| post.canal.as_deref() == Some(canal.nombre.as_str()))
        else {
            continue;
        };
        // Lo que el coordinador no leyó es huérfano y va en M1.
        if ultimo.seq > leido_coordinador {
            continue;
        }
        // Su último mensaje tiene que ser de uno de los apuntados.
        if !apuntados
            .iter()
            .any(|visto| visto.miembro.nombre == ultimo.autor)
        {
            continue;
        }
        // Y no nombrar a nadie.
        if !ultimo.menciones.is_empty() || ultimo.todos {
            continue;
        }
        return Some(CanalAtascado {
            canal: &canal.nombre,
            miembros: apuntados.iter().map(|visto| visto.miembro).collect(),
            seq: ultimo.seq,
            ms: ultimo.ms,
        });
    }
    None
}

/// Apunta el aviso en la memoria y decide si toca publicarlo: el mismo atasco se avisa en los tics 1,
/// 4 y 7, y nunca más.
fn aconsejar(memoria: &mut Memoria, clave: String, texto: String) -> Tic {
    if memoria.ultima.as_deref() != Some(clave.as_str()) {
        memoria.ultima = Some(clave.clone());
        memoria.avisos = 1;
        memoria.tics_desde = 0;
        return Tic::Avisar { clave, texto };
    }
    memoria.tics_desde += 1;
    if memoria.avisos >= AVISOS_MAX || memoria.tics_desde < TICS_ENTRE_AVISOS {
        return Tic::Nada;
    }
    memoria.avisos += 1;
    memoria.tics_desde = 0;
    Tic::Avisar { clave, texto }
}

#[cfg(test)]
mod tests {
    use af_core::model::{
        Canal, ConversacionId, Despertar, EstadoMiembro, Hormiguero, HormigueroId, Miembro,
        PapelMiembro, PostTablero, TipoPost,
    };

    use super::{Memoria, Tic, Visto, canal_atascado, tic};
    use crate::anthill::texts;

    /// Un miembro de una tabla: solo importan su nombre, su papel y sus cursores.
    fn miembro(nombre: &str, papel: PapelMiembro) -> Miembro {
        Miembro {
            nombre: nombre.to_owned(),
            papel,
            conversacion: match papel {
                PapelMiembro::Monitor => None,
                _ => Some(ConversacionId(format!("c-{nombre}"))),
            },
            agente: "claude".to_owned(),
            modelo: None,
            estado: EstadoMiembro::Esperando,
            despertar: Despertar::Menciones,
            espera_desde: 0,
            leido_hasta: 0,
            avisado_hasta: 0,
            guardia_hasta: 0,
            ultimo_post: None,
            ultimo_post_ms: None,
            anadido_por: "coordinator".to_owned(),
            encargo: None,
            worktree: None,
            rama: None,
            canales: Vec::new(),
            eliminado: false,
        }
    }

    /// Un worker con su encargo y, si publicó, su último post.
    fn worker(nombre: &str, encargo: u64, ultimo_post: Option<u64>) -> Miembro {
        Miembro {
            encargo: Some(encargo),
            ultimo_post,
            leido_hasta: encargo,
            ..miembro(nombre, PapelMiembro::Worker)
        }
    }

    /// El coordinador con lo que ha leído.
    fn coordinador(leido_hasta: u64) -> Miembro {
        Miembro {
            leido_hasta,
            ..miembro("coordinator", PapelMiembro::Coordinador)
        }
    }

    /// Un canal de una tabla (AH-19).
    fn canal(nombre: &str, archivado: bool) -> Canal {
        Canal {
            nombre: nombre.to_owned(),
            tema: String::new(),
            creado_por: "coordinator".to_owned(),
            archivado,
        }
    }

    /// Un worker apuntado a unos canales (AH-19).
    fn worker_en(
        nombre: &str,
        encargo: u64,
        ultimo_post: Option<u64>,
        canales: &[&str],
    ) -> Miembro {
        Miembro {
            canales: canales.iter().map(|canal| (*canal).to_owned()).collect(),
            ..worker(nombre, encargo, ultimo_post)
        }
    }

    fn hormiguero(miembros: Vec<Miembro>, cabeza: u64) -> Hormiguero {
        Hormiguero {
            id: HormigueroId("c-boss".to_owned()),
            coordinador: ConversacionId("c-boss".to_owned()),
            titulo: "prueba".to_owned(),
            miembros,
            canales: Vec::new(),
            cabeza,
            terminado: false,
            vista: None,
            creado_ms: 0,
        }
    }

    /// Los encargos de los workers de una tabla, que es lo que más se repite.
    fn encargo(seq: u64, nombre: &str) -> PostTablero {
        post(
            seq,
            "coordinator",
            &format!("@{nombre} hazlo"),
            &[nombre],
            false,
        )
    }

    fn post(seq: u64, autor: &str, texto: &str, menciones: &[&str], todos: bool) -> PostTablero {
        PostTablero {
            seq,
            autor: autor.to_owned(),
            texto: texto.to_owned(),
            ms: 1_700_000_000_000 + seq,
            tipo: if autor == "coordinator" && !menciones.is_empty() {
                TipoPost::Encargo
            } else {
                TipoPost::Normal
            },
            menciones: menciones
                .iter()
                .map(|nombre| (*nombre).to_owned())
                .collect(),
            todos,
            canal: None,
        }
    }

    /// Un mensaje de una tabla, en un canal (AH-19).
    fn post_canal(seq: u64, autor: &str, canal: &str) -> PostTablero {
        PostTablero {
            canal: Some(canal.to_owned()),
            ..post(seq, autor, "", &[], false)
        }
    }

    /// Ve todos los miembros aparcados.
    fn vistos(anthill: &Hormiguero) -> Vec<Visto<'_>> {
        anthill
            .miembros
            .iter()
            .map(|miembro| Visto {
                miembro,
                ocupado: false,
            })
            .collect()
    }

    fn hora(_ms: u64) -> String {
        "20:31".to_owned()
    }

    #[test]
    fn a_finished_anthill_or_one_without_workers_sleeps() {
        let mut finished = hormiguero(
            vec![
                coordinador(0),
                miembro("monitor", PapelMiembro::Monitor),
                worker("uno", 1, None),
            ],
            1,
        );
        finished.terminado = true;
        let mut memoria = Memoria::default();
        let lista = vistos(&finished);
        assert!(matches!(
            tic(&finished, &lista, &[encargo(1, "uno")], &mut memoria, &hora),
            Tic::Dormir
        ));

        // Solo el coordinador y el monitor, o un worker eliminado: no hay a quién vigilar.
        for miembros in [
            vec![coordinador(0), miembro("monitor", PapelMiembro::Monitor)],
            vec![
                coordinador(0),
                miembro("monitor", PapelMiembro::Monitor),
                Miembro {
                    eliminado: true,
                    ..worker("uno", 1, None)
                },
            ],
        ] {
            let anthill = hormiguero(miembros, 1);
            let lista = vistos(&anthill);
            assert!(matches!(
                tic(&anthill, &lista, &[encargo(1, "uno")], &mut memoria, &hora),
                Tic::Dormir
            ));
        }
    }

    /// AH-26: un miembro en cola llega al monitor como ocupado, igual que uno que trabaja.
    #[test]
    fn a_queued_member_is_never_a_stall() {
        let anthill = hormiguero(
            vec![
                coordinador(1),
                miembro("monitor", PapelMiembro::Monitor),
                Miembro {
                    estado: EstadoMiembro::EnCola,
                    ..worker("uno", 1, None)
                },
            ],
            2,
        );
        let lista: Vec<Visto<'_>> = anthill
            .miembros
            .iter()
            .map(|miembro| Visto {
                miembro,
                ocupado: miembro.estado == EstadoMiembro::EnCola,
            })
            .collect();
        let mut memoria = Memoria {
            quietos: 3,
            ..Memoria::default()
        };
        assert!(matches!(
            tic(
                &anthill,
                &lista,
                &[
                    encargo(1, "uno"),
                    post(2, "coordinator", "@uno más", &["uno"], false)
                ],
                &mut memoria,
                &hora
            ),
            Tic::Nada
        ));
        assert_eq!(memoria.quietos, 0);
    }

    #[test]
    fn a_busy_member_is_never_a_stall() {
        let anthill = hormiguero(
            vec![
                coordinador(1),
                miembro("monitor", PapelMiembro::Monitor),
                worker("uno", 1, None),
            ],
            2,
        );
        let mut lista = vistos(&anthill);
        for visto in &mut lista {
            if visto.miembro.nombre == "uno" {
                visto.ocupado = true;
            }
        }
        let mut memoria = Memoria {
            quietos: 3,
            ..Memoria::default()
        };
        assert!(matches!(
            tic(
                &anthill,
                &lista,
                &[
                    encargo(1, "uno"),
                    post(2, "coordinator", "@uno más", &["uno"], false)
                ],
                &mut memoria,
                &hora
            ),
            Tic::Nada
        ));
        assert_eq!(memoria.quietos, 0);
        assert_eq!(memoria.cabeza_vista, 2);
    }

    #[test]
    fn waiting_for_the_user_is_not_a_stall() {
        let anthill = hormiguero(
            vec![
                coordinador(2),
                miembro("monitor", PapelMiembro::Monitor),
                worker("uno", 1, Some(2)),
            ],
            2,
        );
        let mut memoria = Memoria::default();
        assert!(matches!(
            tic(
                &anthill,
                &vistos(&anthill),
                &[
                    encargo(1, "uno"),
                    post(2, "uno", "@coordinator listo", &["coordinator"], false)
                ],
                &mut memoria,
                &hora
            ),
            Tic::Nada
        ));
    }

    #[test]
    fn a_mention_left_unanswered_pings_the_member_then_tells_the_coordinator() {
        let anthill = hormiguero(
            vec![
                coordinador(1),
                miembro("monitor", PapelMiembro::Monitor),
                worker("verifier", 1, None),
            ],
            2,
        );
        let posts = [
            encargo(1, "verifier"),
            post(
                2,
                "coordinator",
                "@verifier comprueba #1",
                &["verifier"],
                false,
            ),
        ];
        let lista = vistos(&anthill);
        let mut memoria = Memoria::default();
        assert!(matches!(
            tic(&anthill, &lista, &posts, &mut memoria, &hora),
            Tic::Avisar { clave, texto } if clave == "ping:verifier:2" && texto == texts::m2("verifier", 2)
        ));
        assert_eq!(memoria.pingados, [("verifier".to_owned(), 2)]);
        assert!(matches!(
            tic(&anthill, &lista, &posts, &mut memoria, &hora),
            Tic::Avisar { clave, texto } if clave == "silent:verifier:2" && texto == texts::m3("verifier", 2, "20:31")
        ));
        assert!(matches!(
            tic(&anthill, &lista, &posts, &mut memoria, &hora),
            Tic::Nada
        ));
    }

    #[test]
    fn a_result_addressed_to_nobody_is_reported_with_its_numbers() {
        let anthill = hormiguero(
            vec![
                coordinador(4),
                miembro("monitor", PapelMiembro::Monitor),
                worker("parser", 1, Some(5)),
            ],
            5,
        );
        let mut posts: Vec<PostTablero> = (1..=4)
            .map(|seq| post(seq, "coordinator", "trabajo", &["parser"], false))
            .collect();
        posts.push(post(5, "parser", "terminé", &[], false));
        let mut memoria = Memoria::default();
        assert!(matches!(
            tic(&anthill, &vistos(&anthill), &posts, &mut memoria, &hora),
            Tic::Avisar { clave, texto }
                if clave == "orphan:5"
                    && texto == texts::m1("#5 (de parser)", "20:31")
        ));
    }

    #[test]
    fn the_same_stall_is_not_reported_twice_in_a_row_and_stops_after_three() {
        let anthill = hormiguero(
            vec![
                coordinador(4),
                miembro("monitor", PapelMiembro::Monitor),
                worker("parser", 1, Some(5)),
            ],
            5,
        );
        let mut posts: Vec<PostTablero> = (1..=4)
            .map(|seq| post(seq, "coordinator", "trabajo", &["parser"], false))
            .collect();
        posts.push(post(5, "parser", "terminé", &[], false));
        let lista = vistos(&anthill);
        let mut memoria = Memoria::default();
        let mut avisos = Vec::new();
        for tic_numero in 1..=10 {
            if matches!(
                tic(&anthill, &lista, &posts, &mut memoria, &hora),
                Tic::Avisar { .. }
            ) {
                avisos.push(tic_numero);
            }
        }
        assert_eq!(avisos, [1, 4, 7]);
    }

    #[test]
    fn the_monitors_own_advice_is_not_a_new_mention_to_answer() {
        let anthill = hormiguero(
            vec![
                coordinador(2),
                miembro("monitor", PapelMiembro::Monitor),
                worker("verifier", 1, None),
            ],
            2,
        );
        let posts = [
            encargo(1, "verifier"),
            post(
                2,
                "monitor",
                "@verifier [stall] #1 es para ti.",
                &["verifier"],
                false,
            ),
        ];
        let mut memoria = Memoria::default();
        assert!(matches!(
            tic(&anthill, &vistos(&anthill), &posts, &mut memoria, &hora),
            Tic::Nada
        ));
    }

    #[test]
    fn five_quiet_ticks_without_a_stall_put_it_to_sleep() {
        let anthill = hormiguero(
            vec![
                coordinador(2),
                miembro("monitor", PapelMiembro::Monitor),
                worker("uno", 1, Some(2)),
            ],
            2,
        );
        let posts = [
            encargo(1, "uno"),
            post(2, "uno", "@coordinator listo", &["coordinator"], false),
        ];
        let lista = vistos(&anthill);
        // La memoria viene del tic anterior, que ya vio esta cabeza: los cinco tics siguientes no
        // traen ningún cambio.
        let mut memoria = Memoria {
            cabeza_vista: 2,
            ..Memoria::default()
        };
        for _ in 1..super::QUIETOS_PARA_DORMIR {
            assert!(matches!(
                tic(&anthill, &lista, &posts, &mut memoria, &hora),
                Tic::Nada
            ));
        }
        assert!(matches!(
            tic(&anthill, &lista, &posts, &mut memoria, &hora),
            Tic::Dormir
        ));
    }

    /// Un canal atascado (AH-19): dos apuntados a `ui`, aparcados, y su último mensaje de uno de
    /// ellos sin menciones, ya leído por el coordinador.
    #[test]
    fn a_stuck_channel_is_reported_to_the_coordinator() {
        let mut anthill = hormiguero(
            vec![
                coordinador(3),
                miembro("monitor", PapelMiembro::Monitor),
                worker_en("parser", 1, Some(2), &["ui"]),
                worker_en("docs", 3, None, &["ui"]),
            ],
            3,
        );
        anthill.canales = vec![canal("ui", false)];
        let posts = [
            encargo(1, "parser"),
            post_canal(2, "parser", "ui"),
            encargo(3, "docs"),
        ];
        let mut memoria = Memoria::default();
        assert!(matches!(
            tic(&anthill, &vistos(&anthill), &posts, &mut memoria, &hora),
            Tic::Avisar { clave, texto }
                if clave == "canal:ui:2"
                    && texto == texts::m5("ui", "parser, docs", "20:31")
        ));
    }

    /// Lo que deshace un atasco de canal (AH-19): un apuntado ocupado, el último mensaje sin
    /// leer, el canal archivado, un solo apuntado o un último mensaje que nombra a alguien.
    #[test]
    fn a_channel_is_not_stuck_when_busy_unread_archived_or_named() {
        let mut anthill = hormiguero(
            vec![
                coordinador(2),
                miembro("monitor", PapelMiembro::Monitor),
                worker_en("parser", 1, Some(2), &["ui"]),
                worker_en("docs", 1, None, &["ui"]),
            ],
            2,
        );
        anthill.canales = vec![canal("ui", false)];
        let posts = [encargo(1, "parser"), post_canal(2, "parser", "ui")];
        // Un apuntado ocupado.
        let mut ocupados = vistos(&anthill);
        for visto in &mut ocupados {
            if visto.miembro.nombre == "docs" {
                visto.ocupado = true;
            }
        }
        assert!(canal_atascado(&anthill.canales, &ocupados, &posts, 2).is_none());
        // El último mensaje sin leer: es huérfano y va en M1.
        assert!(canal_atascado(&anthill.canales, &vistos(&anthill), &posts, 1).is_none());
        // El canal archivado.
        let mut archivado = anthill.clone();
        archivado.canales = vec![canal("ui", true)];
        assert!(canal_atascado(&archivado.canales, &vistos(&archivado), &posts, 2).is_none());
        // Un solo apuntado.
        let mut solo = anthill.clone();
        solo.miembros.retain(|miembro| miembro.nombre != "docs");
        assert!(canal_atascado(&solo.canales, &vistos(&solo), &posts, 2).is_none());
        // El último mensaje nombra a alguien.
        let nombrando = [
            encargo(1, "parser"),
            PostTablero {
                canal: Some("ui".to_owned()),
                ..post(2, "parser", "@docs mira", &["docs"], false)
            },
        ];
        assert!(canal_atascado(&anthill.canales, &vistos(&anthill), &nombrando, 2).is_none());
        // Y sin nada de eso, sí está atascado.
        let atasco = canal_atascado(&anthill.canales, &vistos(&anthill), &posts, 2).unwrap();
        assert_eq!(atasco.canal, "ui");
        assert_eq!(atasco.seq, 2);
        assert_eq!(
            atasco
                .miembros
                .iter()
                .map(|miembro| miembro.nombre.as_str())
                .collect::<Vec<_>>(),
            ["parser", "docs"]
        );
    }
}
