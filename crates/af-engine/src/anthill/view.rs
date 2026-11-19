//! La validación de la vista del resumen del narrador (AH-20).
//!
//! Lo que publica el narrador lo lee el usuario tal cual: el motor lo comprueba todo antes de
//! guardarlo. Ni `Actor`, ni reloj, ni disco: `parse` lee el JSON de una vista y `validar` lo deja
//! en orden, regla a regla, y se prueban con tablas.

use af_core::model::{ApuntaVista, Gravedad, RefVista, TipoAtencion, Vista};

/// El JSON entero de una vista, en bytes.
pub(crate) const MAX_VIEW_BYTES: usize = 64 * 1024;

/// Hilos.
pub(crate) const MAX_HILOS: usize = 24;

/// Tramos.
pub(crate) const MAX_TRAMOS: usize = 64;

/// Elementos de atención.
pub(crate) const MAX_ATENCION: usize = 32;

/// Hitos, y otros tantos riesgos.
pub(crate) const MAX_NOTAS: usize = 32;

/// Títulos de objetivo, hilos, tramos y atención, en caracteres.
pub(crate) const TITULO_CHARS: usize = 120;

/// `linea`, objetivo y `ahora` de un hilo, `nota`, `por_que` y `texto`, en caracteres.
pub(crate) const LINEA_CHARS: usize = 400;

/// `resumen`, en caracteres.
pub(crate) const RESUMEN_CHARS: usize = 4000;

/// Cuánto mide un `id`, en caracteres.
const ID_CHARS: usize = 40;

/// Lee el JSON de una vista. `Err` si no cabe o no encaja en el esquema.
pub(crate) fn parse(json: &str) -> Result<Vista, ()> {
    if json.len() > MAX_VIEW_BYTES {
        return Err(());
    }
    serde_json::from_str(json).map_err(|_| ())
}

/// Comprueba y normaliza una vista para guardarla. `cabeza`: la del tablero; `miembros`: los
/// vivos del hormiguero.
pub(crate) fn validar(vista: Vista, cabeza: u64, miembros: &[&str]) -> Vista {
    let mut vista = vista;
    // Regla 1: cada `id` cumple `^[a-z0-9-]{1,40}$`; el que no, fuera, y el repetido también
    // (vale el primero).
    vista.hilos = ids_buenos(vista.hilos, |hilo| &hilo.id);
    vista.tramos = ids_buenos(vista.tramos, |tramo| &tramo.id);
    vista.atencion = ids_buenos(vista.atencion, |atencion| &atencion.id);
    vista.hitos = ids_buenos(vista.hitos, |nota| &nota.id);
    vista.riesgos = ids_buenos(vista.riesgos, |nota| &nota.id);
    // Regla 5: los responsables que no existen, fuera.
    for tramo in &mut vista.tramos {
        tramo
            .responsables
            .retain(|nombre| miembros.contains(&nombre.as_str()));
    }
    // Regla 2: una referencia a un `seq` mayor que la cabeza (o 0), o a un miembro que no está,
    // queda `sin_verificar`.
    for tramo in &mut vista.tramos {
        tramo.refs = marcadas(std::mem::take(&mut tramo.refs), cabeza, miembros);
    }
    for atencion in &mut vista.atencion {
        atencion.refs = marcadas(std::mem::take(&mut atencion.refs), cabeza, miembros);
    }
    for nota in vista.hitos.iter_mut().chain(&mut vista.riesgos) {
        nota.refs = marcadas(std::mem::take(&mut nota.refs), cabeza, miembros);
    }
    // Regla 3: lo que se queda sin referencias no cuenta: tramos, atención, hitos y riesgos.
    // Un hilo sin tramos se conserva: su `objetivo` y su `ahora` siguen pintándose.
    vista.tramos.retain(|tramo| !tramo.refs.is_empty());
    vista.atencion.retain(|atencion| !atencion.refs.is_empty());
    vista.hitos.retain(|nota| !nota.refs.is_empty());
    vista.riesgos.retain(|nota| !nota.refs.is_empty());
    // Regla 4: los tramos de un hilo que no existen, fuera de su lista.
    for hilo in &mut vista.hilos {
        hilo.tramos
            .retain(|id| vista.tramos.iter().any(|tramo| &tramo.id == id));
    }
    // Regla 6: los textos se recortan por caracteres a sus topes; no se reescriben.
    vista.objetivo.titulo = recorta(&vista.objetivo.titulo, TITULO_CHARS);
    vista.objetivo.linea = recorta(&vista.objetivo.linea, LINEA_CHARS);
    vista.resumen = recorta(&vista.resumen, RESUMEN_CHARS);
    for hilo in &mut vista.hilos {
        hilo.titulo = recorta(&hilo.titulo, TITULO_CHARS);
        hilo.objetivo = recorta(&hilo.objetivo, LINEA_CHARS);
        hilo.ahora = recorta(&hilo.ahora, LINEA_CHARS);
    }
    for tramo in &mut vista.tramos {
        tramo.titulo = recorta(&tramo.titulo, TITULO_CHARS);
        tramo.nota = recorta(&tramo.nota, LINEA_CHARS);
    }
    for atencion in &mut vista.atencion {
        atencion.titulo = recorta(&atencion.titulo, TITULO_CHARS);
        atencion.por_que = recorta(&atencion.por_que, LINEA_CHARS);
    }
    for nota in vista.hitos.iter_mut().chain(&mut vista.riesgos) {
        nota.texto = recorta(&nota.texto, LINEA_CHARS);
    }
    // Regla 7: cada lista se queda con sus primeros elementos: sobran, fuera.
    vista.hilos.truncate(MAX_HILOS);
    vista.tramos.truncate(MAX_TRAMOS);
    vista.atencion.truncate(MAX_ATENCION);
    vista.hitos.truncate(MAX_NOTAS);
    vista.riesgos.truncate(MAX_NOTAS);
    // Regla 8: la atención se ordena por tipo y por gravedad; dentro, como vinieron.
    vista
        .atencion
        .sort_by_key(|atencion| (orden_tipo(atencion.tipo), orden_gravedad(atencion.gravedad)));
    vista
}

/// Los elementos de una lista cuyo `id` vale, sin repetir: vale el primero (regla 1).
fn ids_buenos<T>(lista: Vec<T>, id_of: impl Fn(&T) -> &str) -> Vec<T> {
    let mut vistos: Vec<String> = Vec::new();
    lista
        .into_iter()
        .filter(|item| {
            let id = id_of(item);
            if !id_ok(id) || vistos.iter().any(|visto| visto == id) {
                return false;
            }
            vistos.push(id.to_owned());
            true
        })
        .collect()
}

/// Si un `id` vale: minúsculas, cifras y guiones, de 1 a 40 caracteres.
fn id_ok(id: &str) -> bool {
    !id.is_empty()
        && id.chars().count() <= ID_CHARS
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Unas referencias, con `sin_verificar` puesto según apunten a algo que existe (regla 2).
fn marcadas(refs: Vec<RefVista>, cabeza: u64, miembros: &[&str]) -> Vec<RefVista> {
    refs.into_iter()
        .map(|mut r| {
            r.sin_verificar = match &r.apunta {
                ApuntaVista::Seq { seq } => *seq == 0 || *seq > cabeza,
                ApuntaVista::Miembro { miembro } => !miembros.contains(&miembro.as_str()),
            };
            r
        })
        .collect()
}

/// Un texto recortado por caracteres, sin reescriberlo (regla 6).
fn recorta(texto: &str, limite: usize) -> String {
    texto.chars().take(limite).collect()
}

/// El orden de los tipos de atención (regla 8).
fn orden_tipo(tipo: TipoAtencion) -> u8 {
    match tipo {
        TipoAtencion::Decision => 0,
        TipoAtencion::Fallo => 1,
        TipoAtencion::Revision => 2,
        TipoAtencion::Atasco => 3,
        TipoAtencion::Cuota => 4,
        TipoAtencion::Error => 5,
        TipoAtencion::Aviso => 6,
    }
}

/// El orden de las gravedades (regla 8).
fn orden_gravedad(gravedad: Gravedad) -> u8 {
    match gravedad {
        Gravedad::Alta => 0,
        Gravedad::Media => 1,
        Gravedad::Baja => 2,
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::{ObjetivoVista, Vista};

    use super::{
        LINEA_CHARS, MAX_ATENCION, MAX_HILOS, MAX_NOTAS, MAX_TRAMOS, MAX_VIEW_BYTES, RESUMEN_CHARS,
        TITULO_CHARS, parse, validar,
    };
    use af_core::model::{
        ApuntaVista, AtencionVista, EstadoTramo, Gravedad, HiloVista, NotaVista, RefVista,
        TipoAtencion, TramoVista,
    };

    /// La vista de las tablas: la fija de `fake-agent`, que ya trae de todo.
    fn vista() -> Vista {
        Vista {
            hasta_seq: 0,
            actualizado_ms: 0,
            objetivo: ObjetivoVista {
                titulo: "Prueba".into(),
                linea: "lo que pidió el usuario".into(),
            },
            resumen: "Vista de prueba: un hilo con su tramo, una atención, un hito y un riesgo."
                .into(),
            hilos: vec![hilo("hilo-1")],
            tramos: vec![tramo("tramo-1")],
            atencion: vec![atencion("at-1", TipoAtencion::Aviso, Gravedad::Baja)],
            hitos: vec![nota("hito-1")],
            riesgos: vec![nota("riesgo-1")],
        }
    }

    fn hilo(id: &str) -> HiloVista {
        HiloVista {
            id: id.into(),
            titulo: "Primer hilo".into(),
            objetivo: "hacer la prueba".into(),
            ahora: "espera".into(),
            estado: EstadoTramo::Activo,
            tramos: vec!["tramo-1".into()],
        }
    }

    fn tramo(id: &str) -> TramoVista {
        TramoVista {
            id: id.into(),
            titulo: "Tramo de prueba".into(),
            responsables: vec!["parser".into()],
            estado: EstadoTramo::Activo,
            nota: "publicó su encargo".into(),
            refs: vec![ref_seq(1)],
        }
    }

    fn atencion(id: &str, tipo: TipoAtencion, gravedad: Gravedad) -> AtencionVista {
        AtencionVista {
            id: id.into(),
            tipo,
            gravedad,
            titulo: "Aviso de prueba".into(),
            por_que: "para verlo pintado".into(),
            refs: vec![ref_miembro("coordinator")],
        }
    }

    fn nota(id: &str) -> NotaVista {
        NotaVista {
            id: id.into(),
            texto: "Hito de prueba".into(),
            refs: vec![ref_seq(1)],
        }
    }

    fn ref_seq(seq: u64) -> RefVista {
        RefVista {
            apunta: ApuntaVista::Seq { seq },
            sin_verificar: false,
        }
    }

    fn ref_miembro(miembro: &str) -> RefVista {
        RefVista {
            apunta: ApuntaVista::Miembro {
                miembro: miembro.into(),
            },
            sin_verificar: false,
        }
    }

    /// El JSON de una vista, en una línea.
    fn json(vista: &Vista) -> String {
        serde_json::to_string(vista).unwrap()
    }

    #[test]
    fn a_view_is_parsed_within_its_size() {
        let buena = json(&vista());
        assert!(parse(&buena).is_ok());
        // Más de 64 KiB no cabe, aunque su contenido encaje.
        let mut grande = vista();
        grande.resumen = "a".repeat(MAX_VIEW_BYTES);
        assert!(parse(&json(&grande)).is_err());
        // Y sin `resumen`, o con algo que no es del esquema, tampoco.
        let sin_resumen = r#"{"objetivo":{"titulo":"x","linea":"y"},"hilos":[],"tramos":[],"atencion":[],"hitos":[],"riesgos":[]}"#;
        assert!(parse(sin_resumen).is_err());
        for mal in [
            // Un estado que no es de la lista.
            r#"{"objetivo":{"titulo":"x","linea":"y"},"resumen":"r","hilos":[{"id":"h","titulo":"t","objetivo":"o","ahora":"a","estado":"raro","tramos":[]}],"tramos":[],"atencion":[],"hitos":[],"riesgos":[]}"#,
            // Una referencia que no es {seq} ni {miembro}.
            r#"{"objetivo":{"titulo":"x","linea":"y"},"resumen":"r","hilos":[],"tramos":[],"atencion":[],"hitos":[{"id":"n","texto":"t","refs":[{"otro":1}]}],"riesgos":[]}"#,
            // Un JSON roto, y ni siquiera JSON.
            r#"{"objetivo":"#,
            "no soy json",
        ] {
            assert!(parse(mal).is_err(), "{mal}");
        }
    }

    #[test]
    fn elements_with_bad_or_repeated_ids_are_discarded() {
        let mut vista = vista();
        vista.hilos = vec![
            hilo("hilo-1"),
            hilo("Hilo 2"),
            hilo("mal_id"),
            hilo(&"l".repeat(41)),
            hilo("hilo-1"),
        ];
        vista.tramos = vec![tramo("tramo-1"), tramo("TRAMO"), tramo("tramo-1")];
        vista.atencion = vec![
            atencion("at-1", TipoAtencion::Aviso, Gravedad::Baja),
            atencion("at 2", TipoAtencion::Error, Gravedad::Alta),
        ];
        vista.hitos = vec![nota("hito-1"), nota("hito-1")];
        vista.riesgos = vec![nota("riesgo-1"), nota("riesgo uno")];
        let vista = validar(vista, 1, &["coordinator", "parser"]);
        // Vale el primero de cada id; los que no valen, fuera.
        assert_eq!(
            vista
                .hilos
                .iter()
                .map(|hilo| hilo.id.as_str())
                .collect::<Vec<_>>(),
            ["hilo-1"]
        );
        assert_eq!(
            vista
                .tramos
                .iter()
                .map(|tramo| tramo.id.as_str())
                .collect::<Vec<_>>(),
            ["tramo-1"]
        );
        assert_eq!(
            vista
                .atencion
                .iter()
                .map(|a| a.id.as_str())
                .collect::<Vec<_>>(),
            ["at-1"]
        );
        assert_eq!(
            vista
                .hitos
                .iter()
                .map(|nota| nota.id.as_str())
                .collect::<Vec<_>>(),
            ["hito-1"]
        );
        assert_eq!(
            vista
                .riesgos
                .iter()
                .map(|nota| nota.id.as_str())
                .collect::<Vec<_>>(),
            ["riesgo-1"]
        );
    }

    #[test]
    fn elements_without_refs_are_discarded() {
        let mut vista = vista();
        let mut suelto = tramo("tramo-2");
        suelto.refs = Vec::new();
        vista.tramos.push(suelto);
        let mut aviso_suelto = atencion("at-2", TipoAtencion::Cuota, Gravedad::Alta);
        aviso_suelto.refs = Vec::new();
        vista.atencion.push(aviso_suelto);
        let mut hito_suelto = nota("hito-2");
        hito_suelto.refs = Vec::new();
        vista.hitos.push(hito_suelto);
        let mut riesgo_suelto = nota("riesgo-2");
        riesgo_suelto.refs = Vec::new();
        vista.riesgos.push(riesgo_suelto);
        // Y un hilo sin tramos, que se queda: su objetivo y su ahora siguen pintándose.
        let mut hilo_suelto = hilo("hilo-2");
        hilo_suelto.tramos = Vec::new();
        vista.hilos.push(hilo_suelto);
        let vista = validar(vista, 1, &["coordinator", "parser"]);
        assert_eq!(
            vista
                .tramos
                .iter()
                .map(|t| t.id.as_str())
                .collect::<Vec<_>>(),
            ["tramo-1"]
        );
        assert_eq!(
            vista
                .atencion
                .iter()
                .map(|a| a.id.as_str())
                .collect::<Vec<_>>(),
            ["at-1"]
        );
        assert_eq!(
            vista
                .hitos
                .iter()
                .map(|n| n.id.as_str())
                .collect::<Vec<_>>(),
            ["hito-1"]
        );
        assert_eq!(
            vista
                .riesgos
                .iter()
                .map(|n| n.id.as_str())
                .collect::<Vec<_>>(),
            ["riesgo-1"]
        );
        assert_eq!(
            vista
                .hilos
                .iter()
                .map(|h| h.id.as_str())
                .collect::<Vec<_>>(),
            ["hilo-1", "hilo-2"]
        );
    }

    #[test]
    fn refs_beyond_the_head_or_to_strangers_are_marked_unverified() {
        let mut vista = vista();
        vista.tramos[0].refs = vec![
            ref_seq(0),
            ref_seq(1),
            ref_seq(5),
            ref_seq(6),
            ref_miembro("coordinator"),
            ref_miembro("nadie"),
        ];
        // Los responsables, como las referencias de miembro: el que no está, fuera.
        vista.tramos[0].responsables = vec!["parser".into(), "nadie".into()];
        let vista = validar(vista, 5, &["coordinator", "parser"]);
        let tramo = &vista.tramos[0];
        assert_eq!(
            tramo
                .refs
                .iter()
                .map(|r| r.sin_verificar)
                .collect::<Vec<_>>(),
            [true, false, false, true, false, true]
        );
        assert_eq!(tramo.responsables, ["parser"]);
    }

    #[test]
    fn texts_are_trimmed_and_lists_are_capped() {
        let mut vista = vista();
        vista.objetivo.titulo = "t".repeat(TITULO_CHARS + 80);
        vista.objetivo.linea = "l".repeat(LINEA_CHARS + 100);
        vista.resumen = "r".repeat(RESUMEN_CHARS + 1000);
        let mut hilo_largo = hilo("hilo-1");
        hilo_largo.titulo = "t".repeat(TITULO_CHARS + 1);
        hilo_largo.objetivo = "o".repeat(LINEA_CHARS + 1);
        hilo_largo.ahora = "a".repeat(LINEA_CHARS + 1);
        vista.hilos = (0..MAX_HILOS + 6)
            .map(|n| {
                let mut hilo = hilo_largo.clone();
                hilo.id = format!("hilo-{n}");
                hilo.tramos = vec!["tramo-999".into()];
                hilo
            })
            .collect();
        // El primer hilo nombra a uno que existe y a otro que no.
        vista.hilos[0].tramos = vec!["tramo-0".into(), "tramo-999".into()];
        vista.tramos = (0..MAX_TRAMOS + 10)
            .map(|n| {
                let mut tramo = tramo(&format!("tramo-{n}"));
                tramo.nota = "n".repeat(LINEA_CHARS + 1);
                tramo
            })
            .collect();
        vista.atencion = (0..MAX_ATENCION + 10)
            .map(|n| {
                let mut atencion =
                    atencion(&format!("at-{n}"), TipoAtencion::Aviso, Gravedad::Baja);
                atencion.por_que = "p".repeat(LINEA_CHARS + 1);
                atencion
            })
            .collect();
        vista.hitos = (0..MAX_NOTAS + 10)
            .map(|n| {
                let mut nota = nota(&format!("hito-{n}"));
                nota.texto = "x".repeat(LINEA_CHARS + 1);
                nota
            })
            .collect();
        vista.riesgos = (0..MAX_NOTAS + 10)
            .map(|n| nota(&format!("riesgo-{n}")))
            .collect();
        let vista = validar(vista, 1, &["coordinator", "parser"]);
        assert_eq!(vista.objetivo.titulo.chars().count(), TITULO_CHARS);
        assert_eq!(vista.objetivo.linea.chars().count(), LINEA_CHARS);
        assert_eq!(vista.resumen.chars().count(), RESUMEN_CHARS);
        // Cada lista se queda con sus primeros elementos.
        assert_eq!(vista.hilos.len(), MAX_HILOS);
        assert_eq!(vista.hilos[0].id, "hilo-0");
        assert_eq!(vista.hilos[0].titulo.chars().count(), TITULO_CHARS);
        assert_eq!(vista.hilos[0].objetivo.chars().count(), LINEA_CHARS);
        assert_eq!(vista.hilos[0].ahora.chars().count(), LINEA_CHARS);
        assert_eq!(vista.tramos.len(), MAX_TRAMOS);
        assert_eq!(vista.tramos[0].id, "tramo-0");
        assert_eq!(vista.tramos[0].nota.chars().count(), LINEA_CHARS);
        assert_eq!(vista.atencion.len(), MAX_ATENCION);
        assert_eq!(vista.atencion[0].id, "at-0");
        assert_eq!(vista.atencion[0].por_que.chars().count(), LINEA_CHARS);
        assert_eq!(vista.hitos.len(), MAX_NOTAS);
        assert_eq!(vista.hitos[0].id, "hito-0");
        assert_eq!(vista.hitos[0].texto.chars().count(), LINEA_CHARS);
        assert_eq!(vista.riesgos.len(), MAX_NOTAS);
        assert_eq!(vista.riesgos[0].id, "riesgo-0");
        // El hilo conservado solo nombra a los tramos que existen.
        assert_eq!(vista.hilos[0].tramos, ["tramo-0"]);
        for hilo in &vista.hilos[1..] {
            assert!(hilo.tramos.is_empty(), "{}", hilo.id);
        }
    }

    #[test]
    fn attention_is_sorted_by_type_and_gravity() {
        let mut vista = vista();
        let caso = |id: &str, tipo: TipoAtencion, gravedad: Gravedad| atencion(id, tipo, gravedad);
        vista.atencion = vec![
            caso("aviso-baja", TipoAtencion::Aviso, Gravedad::Baja),
            caso("error-alta", TipoAtencion::Error, Gravedad::Alta),
            caso("aviso-alta", TipoAtencion::Aviso, Gravedad::Alta),
            caso("decision-media", TipoAtencion::Decision, Gravedad::Media),
            caso("atasco-media", TipoAtencion::Atasco, Gravedad::Media),
            caso("aviso-media", TipoAtencion::Aviso, Gravedad::Media),
            caso("aviso-media-2", TipoAtencion::Aviso, Gravedad::Media),
            caso("fallo-baja", TipoAtencion::Fallo, Gravedad::Baja),
            caso("revision-alta", TipoAtencion::Revision, Gravedad::Alta),
            caso("cuota-alta", TipoAtencion::Cuota, Gravedad::Alta),
            caso("decision-baja", TipoAtencion::Decision, Gravedad::Baja),
        ];
        let vista = validar(vista, 1, &["coordinator"]);
        assert_eq!(
            vista
                .atencion
                .iter()
                .map(|a| a.id.as_str())
                .collect::<Vec<_>>(),
            [
                "decision-media",
                "decision-baja",
                "fallo-baja",
                "revision-alta",
                "atasco-media",
                "cuota-alta",
                "error-alta",
                "aviso-alta",
                // Los dos avisos medios, como vinieron.
                "aviso-media",
                "aviso-media-2",
                "aviso-baja",
            ]
        );
    }
}
