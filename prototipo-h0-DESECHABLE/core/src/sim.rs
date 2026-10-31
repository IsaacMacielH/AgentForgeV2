//! Generador determinista de mensajes: misma semilla, mismos mensajes.

use h0_proto::{Kind, Role};

pub struct Xorshift64(u64);

impl Xorshift64 {
    pub fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }

    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }

    fn range(&mut self, lo: usize, hi: usize) -> usize {
        lo + self.below(hi - lo + 1)
    }
}

#[derive(Debug, Clone)]
pub struct SimMsg {
    pub role: Role,
    pub kind: Kind,
    pub text: String,
}

const FRASES: &[&str] = &[
    "He revisado el módulo y la lista de procesos coincide con lo que esperaba.",
    "El núcleo mantiene el estado y la ventana solo lo muestra.",
    "Antes de cambiar nada conviene medir el consumo con la terminal abierta.",
    "La suma incluye todos los procesos de WebView2, también el de la GPU.",
    "Este archivo se puede dividir sin tocar el contrato que ya está publicado.",
    "La prueba falla porque el directorio temporal no existe en la primera ejecución.",
    "He añadido un caso para las rutas con espacios, que antes no estaba cubierto.",
    "El resultado separa lo que se ha verificado de lo que declara el agente.",
    "Con esta caché el segundo arranque tarda bastante menos que el primero.",
    "No hace falta reiniciar el proceso si la raíz ya estaba en la lista.",
    "La lista virtual solo monta los mensajes visibles y unos pocos alrededor.",
    "El análisis incremental evita repetir el trabajo con los bloques ya cerrados.",
    "Queda pendiente confirmar el comportamiento cuando la carpeta no tiene Git.",
    "La tarjeta explica en una frase qué se pide y por qué se pregunta.",
    "He dejado el cambio en una rama aparte para que puedas revisarlo con calma.",
    "El escritor reserva sus raíces en orden fijo y así se evitan los bloqueos mutuos.",
];

const PREGUNTAS: &[&str] = &[
    "Mide la RAM con todo abierto y dime qué proceso consume más.",
    "Revisa por qué falla la prueba de las rutas con espacios.",
    "Añade un caso para la carpeta sin Git y ejecuta los tests.",
    "¿Qué cambiaría si el panel de navegador usara el mismo perfil?",
    "Resume lo que has hecho hasta ahora, sin entrar en detalles.",
    "Divide este archivo en dos y mantén el contrato tal como está.",
];

const RUST: &[&str] = &[
    "pub fn suma_privada(procesos: &[Proceso]) -> u64 {",
    "    procesos.iter().map(|p| p.privada_bytes).sum()",
    "}",
    "let raices = conversacion.raices().iter().filter(|r| r.es_git);",
    "for raiz in raices {",
    "    let antes = snapshot(raiz, &neutralizacion).await?;",
    "    resultados.push(Atribucion::new(raiz.id(), antes));",
    "}",
    "match evento {",
    "    Evento::Delta { id, texto } => transcript.agregar(id, &texto),",
    "    Evento::Fin { id } => transcript.cerrar(id),",
    "    otro => tracing::debug!(?otro, \"evento sin efecto en la vista\"),",
    "}",
];

const TS: &[&str] = &[
    "export function agruparDeltas(cola: Delta[]): Map<number, string> {",
    "  const salida = new Map<number, string>();",
    "  for (const { id, texto } of cola) salida.set(id, (salida.get(id) ?? \"\") + texto);",
    "  return salida;",
    "}",
    "const observador = new ResizeObserver(([entrada]) => {",
    "  const { width, height } = entrada.contentRect;",
    "  programarLimites({ ancho: Math.round(width), alto: Math.round(height) });",
    "});",
    "const visibles = lista.getVirtualItems().map((fila) => mensajes[fila.index]);",
    "if (document.visibilityState !== \"visible\") marcarMedicionInvalida(\"ventana oculta\");",
];

const ARCHIVOS: &[&str] = &[
    "crates/af-core/src/lib.rs",
    "ui/src/transcript/store.ts",
    "ui/src/components/Composer.tsx",
    "docs/roadmap/h0.md",
    "medir/muestrear.ps1",
    "core/src/pipe.rs",
];

/// Prosa de hasta `max` caracteres, cortada en una frase, con objetivo entre `min` y `max`.
fn prosa(rng: &mut Xorshift64, min: usize, max: usize) -> String {
    let objetivo = rng.range(min, max);
    let mut s = String::new();
    let mut en_parrafo = 0;
    while s.chars().count() < objetivo {
        let frase = FRASES[rng.below(FRASES.len())];
        if s.chars().count() + frase.chars().count() + 2 > max {
            break;
        }
        if !s.is_empty() {
            if en_parrafo >= 3 {
                s.push_str("\n\n");
                en_parrafo = 0;
            } else {
                s.push(' ');
            }
        }
        s.push_str(frase);
        en_parrafo += 1;
    }
    s
}

fn codigo(rng: &mut Xorshift64) -> String {
    let (lenguaje, lineas) = if rng.below(2) == 0 { ("rust", RUST) } else { ("typescript", TS) };
    let n = rng.range(10, 40);
    let inicio = rng.below(lineas.len());
    let mut s = format!("```{lenguaje}\n");
    for i in 0..n {
        s.push_str(lineas[(inicio + i) % lineas.len()]);
        s.push('\n');
    }
    s.push_str("```");
    s
}

fn actividad(rng: &mut Xorshift64) -> String {
    let leidos = rng.range(2, 5);
    let editados = rng.range(1, 3);
    let mut s = prosa(rng, 800, 1500);
    s.push_str(&format!("\n\n**Actividad:** leyó {leidos} archivos, editó {editados}.\n\n"));
    for _ in 0..leidos {
        let a = ARCHIVOS[rng.below(ARCHIVOS.len())];
        s.push_str(&format!("- Leyó `{a}`\n"));
    }
    for _ in 0..editados {
        let a = ARCHIVOS[rng.below(ARCHIVOS.len())];
        let (mas, menos) = (rng.range(1, 60), rng.range(0, 20));
        s.push_str(&format!("- Editó `{a}` +{mas} -{menos}\n"));
    }
    s
}

pub fn generate(seed: u64, count: u32) -> Vec<SimMsg> {
    let mut rng = Xorshift64::new(seed);
    (0..count)
        .map(|_| {
            if rng.below(100) < 20 {
                let mut text = PREGUNTAS[rng.below(PREGUNTAS.len())].to_string();
                if rng.below(2) == 0 {
                    text.push(' ');
                    text.push_str(PREGUNTAS[rng.below(PREGUNTAS.len())]);
                }
                return SimMsg { role: Role::User, kind: Kind::User, text };
            }
            // Dentro del 80 % de agente: 60 % prosa, 25 % código, 15 % actividad.
            let agente = rng.below(100);
            let (kind, text) = if agente < 60 {
                (Kind::Prose, prosa(&mut rng, 400, 1500))
            } else if agente < 85 {
                let inicio = prosa(&mut rng, 1000, 1500);
                let bloque = codigo(&mut rng);
                let fin = prosa(&mut rng, 1000, 1500);
                (Kind::Code, format!("{inicio}\n\n{bloque}\n\n{fin}"))
            } else {
                (Kind::Activity, actividad(&mut rng))
            };
            SimMsg { role: Role::Agent, kind, text }
        })
        .collect()
}

/// Trocea en deltas de `n` caracteres sin partir ningún carácter UTF-8.
pub fn deltas(text: &str, n: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    chars.chunks(n.max(1)).map(|c| c.iter().collect()).collect()
}
