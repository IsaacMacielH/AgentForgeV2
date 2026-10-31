use h0_core::sim::{deltas, generate};
use h0_proto::Kind;
use sha2::{Digest, Sha256};

fn hash(seed: u64) -> String {
    let mut h = Sha256::new();
    for m in generate(seed, 300) {
        h.update(m.text.as_bytes());
    }
    format!("{:x}", h.finalize())
}

#[test]
fn misma_semilla_mismos_mensajes() {
    assert_eq!(hash(421), hash(421));
    assert_ne!(hash(421), hash(422));
}

#[test]
fn trescientos_mensajes_en_el_rango_de_tamano() {
    let m = generate(421, 300);
    assert_eq!(m.len(), 300);
    let total: usize = m.iter().map(|x| x.text.len()).sum();
    println!("total {total} bytes");
    assert!((400_000..=700_000).contains(&total), "total {total}");
}

#[test]
fn distribucion_de_tipos() {
    let m = generate(421, 300);
    let pct = |k: Kind, de: usize| m.iter().filter(|x| x.kind == k).count() as f64 * 100.0 / de as f64;
    let agente = m.iter().filter(|x| x.kind != Kind::User).count();
    assert!((pct(Kind::User, 300) - 20.0).abs() <= 5.0, "user {}", pct(Kind::User, 300));
    assert!((pct(Kind::Prose, agente) - 60.0).abs() <= 5.0, "prose {}", pct(Kind::Prose, agente));
    assert!((pct(Kind::Code, agente) - 25.0).abs() <= 5.0, "code {}", pct(Kind::Code, agente));
    assert!((pct(Kind::Activity, agente) - 15.0).abs() <= 5.0, "act {}", pct(Kind::Activity, agente));
}

#[test]
fn los_deltas_reconstruyen_el_texto_sin_partir_caracteres() {
    let texto = "ñandú añadió ¿qué? ".repeat(20);
    let trozos = deltas(&texto, 7);
    assert_eq!(trozos.concat(), texto);
    assert!(trozos.iter().all(|t| t.chars().count() <= 7));
}
