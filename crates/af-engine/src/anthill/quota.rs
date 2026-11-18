//! Avisos de cuota (AH-16, `docs/plan/anthill/fase-16-opcional-cuota.md`).
//!
//! AgentForge conoce los límites de uso de cada CLI (`LimiteUso`, lo que pinta `UsageMeter`). Con ellos,
//! `anthill{action:"models"}` dice cuánto queda, el aviso de un miembro lleva una línea `[cuota]`, un
//! worker que se queda sin cuota se lo dice al coordinador y no se puede añadir ni cambiar a un modelo
//! de una CLI agotada. De Agy no se mide nada (Q11): para Agy no hay dato nunca.

use af_core::agent::ProviderErrorKind;
use af_core::ipc::TurnState;
use af_core::model::{ConversacionId, LimiteUso, Miembro, ModeloWorker, PapelMiembro, TipoPost};
use serde_json::{Map, Value, json};

use crate::Actor;
use crate::anthill::{board, texts};

/// Lo que queda de la cuota de una CLI, según su límite más restrictivo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Cuota {
    /// Lo que queda libre, de 0 a 100.
    pub(crate) libre: u8,
    /// Cuándo se repone, en milisegundos desde 1970, si se sabe.
    pub(crate) reinicia_ms: Option<u64>,
    /// Si ya no queda nada: el límite se alcanzó.
    pub(crate) agotada: bool,
}

impl Cuota {
    /// Por debajo del 10 % libre, o agotada.
    pub(crate) fn baja(&self) -> bool {
        self.agotada || self.libre < 10
    }

    /// Lo que queda, como `12 %`.
    pub(crate) fn resto(&self) -> String {
        format!("{} %", self.libre)
    }
}

/// La cuota de una CLI según sus límites, o nada si no hay dato. Con varias ventanas vale la más
/// restrictiva: una alcanzada, o si no la más usada. Una ventana sin porcentaje ni alcanzada no dice
/// nada. De Agy no se mide nada, aunque hubiera algún dato.
pub(crate) fn cuota_de(agente: &str, limites: &[LimiteUso]) -> Option<Cuota> {
    if agente == "agy" {
        return None;
    }
    let agotado =
        |limite: &LimiteUso| limite.alcanzado || limite.usado_pct.is_some_and(|u| u >= 100);
    let peor = limites
        .iter()
        .filter(|limite| limite.alcanzado || limite.usado_pct.is_some())
        .max_by_key(|limite| {
            let usado = if agotado(limite) {
                0
            } else {
                limite.usado_pct.unwrap_or(0)
            };
            (agotado(limite), usado, limite.reinicia_ms)
        })?;
    let agotada = agotado(peor);
    let libre = if agotada {
        0
    } else {
        100 - peor.usado_pct.unwrap_or(0).min(100)
    };
    Some(Cuota {
        libre,
        reinicia_ms: peor.reinicia_ms,
        agotada,
    })
}

/// Una fecha en hora local, `AAAA-MM-DD HH:MM`.
fn fecha(ms: u64, offset_min: i32) -> String {
    let (year, month, day, hour, minute) = af_core::schedule::local_date_time(ms, offset_min);
    format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}")
}

impl Actor {
    /// La cuota de una CLI ahora, si se sabe.
    fn quota_of(&self, agente: &str) -> Option<Cuota> {
        cuota_de(agente, &self.limits_of(agente))
    }

    /// La fecha en que se repone una cuota, en hora local.
    fn quota_resets(&self, cuota: &Cuota) -> Option<String> {
        let offset = (self.config.local_offset_min)();
        cuota.reinicia_ms.map(|ms| fecha(ms, offset))
    }

    /// `quotas` de `anthill{action:"models"}`: por cada modelo cuya CLI tenga dato, lo que queda y
    /// cuándo se repone. Un modelo sin dato no aparece.
    pub(super) fn quotas_json(&self, modelos: &[ModeloWorker]) -> Value {
        let mut quotas = Map::new();
        for modelo in modelos {
            let Some(cuota) = self.quota_of(&modelo.agente) else {
                continue;
            };
            let mut entry = Map::new();
            entry.insert("remaining".to_owned(), json!(cuota.resto()));
            if let Some(resets) = self.quota_resets(&cuota) {
                entry.insert("resets".to_owned(), json!(resets));
            }
            quotas.insert(board::model_key(modelo), Value::Object(entry));
        }
        Value::Object(quotas)
    }

    /// La línea `[cuota]` del aviso a un miembro, si su CLI anda por debajo del 10 %. El coordinador no
    /// la recibe: la línea le dice que se lo cuente a él.
    pub(super) fn quota_line_for(&self, miembro: &Miembro) -> Option<String> {
        if miembro.papel != PapelMiembro::Worker {
            return None;
        }
        let cuota = self.quota_of(&miembro.agente).filter(Cuota::baja)?;
        Some(texts::quota_line(
            &miembro.agente,
            &cuota.resto(),
            self.quota_resets(&cuota).as_deref(),
        ))
    }

    /// El aviso a un miembro, con la línea de cuota si le toca.
    pub(super) fn with_quota_line(&self, miembro: &Miembro, prompt: String) -> String {
        match self.quota_line_for(miembro) {
            Some(linea) => texts::with_quota(&prompt, &linea),
            None => prompt,
        }
    }

    /// El error de `add` y `model` con un modelo cuya CLI está agotada.
    pub(super) fn quota_refusal(&self, modelo: &ModeloWorker) -> Option<String> {
        let cuota = self
            .quota_of(&modelo.agente)
            .filter(|cuota| cuota.agotada)?;
        Some(texts::e22(
            &board::model_key(modelo),
            self.quota_resets(&cuota).as_deref(),
        ))
    }

    /// Un turno que acaba: si es el de un worker y falló por límite de uso, el monitor se lo dice al
    /// coordinador. Al worker no se le pide otro turno por ese mensaje: volvería a fallar.
    pub(crate) fn anthill_quota_failed(&mut self, conv: &ConversacionId, state: &TurnState) {
        if !matches!(
            state,
            TurnState::Failed {
                kind: ProviderErrorKind::RateLimit,
                ..
            }
        ) {
            return;
        }
        let Some(anthill) = self.anthill_of(conv).filter(|anthill| !anthill.terminado) else {
            return;
        };
        let Some(miembro) = anthill.miembros.iter().find(|miembro| {
            miembro.conversacion.as_ref() == Some(conv)
                && miembro.papel == PapelMiembro::Worker
                && !miembro.eliminado
        }) else {
            return;
        };
        let id = anthill.id.clone();
        let nombre = miembro.nombre.clone();
        let agente = miembro.agente.clone();
        let repone = self
            .quota_of(&agente)
            .and_then(|cuota| self.quota_resets(&cuota));
        let texto = texts::quota_out(&nombre, &agente, repone.as_deref());
        let Some(post) = self.anthill_append(&id, "monitor", &texto, TipoPost::Sistema, None)
        else {
            return;
        };
        if let Some(miembro) = self.anthills.get_mut(&id).and_then(|anthill| {
            anthill
                .miembros
                .iter_mut()
                .find(|miembro| miembro.nombre == nombre)
        }) {
            miembro.avisado_hasta = post.seq;
            miembro.guardia_hasta = post.seq;
        }
        self.save_anthill(&id);
        self.anthill_ring(&id, &post);
    }
}

#[cfg(test)]
mod tests {
    use af_core::model::LimiteUso;

    use super::{Cuota, cuota_de, fecha};

    fn limite(usado: Option<u8>, alcanzado: bool, reinicia: Option<u64>) -> LimiteUso {
        LimiteUso {
            etiqueta: "5 horas".into(),
            usado_pct: usado,
            reinicia_ms: reinicia,
            alcanzado,
            ventana_ms: None,
        }
    }

    #[test]
    fn without_data_there_is_no_quota_and_agy_never_has_any() {
        assert_eq!(cuota_de("claude", &[]), None);
        // Una ventana sin porcentaje y sin alcanzar no dice nada.
        assert_eq!(cuota_de("claude", &[limite(None, false, Some(5))]), None);
        assert_eq!(cuota_de("agy", &[limite(Some(99), true, Some(5))]), None);
    }

    #[test]
    fn the_free_part_is_what_is_not_used() {
        let cuota = cuota_de("codex", &[limite(Some(88), false, Some(7_000))]).unwrap();
        assert_eq!(
            cuota,
            Cuota {
                libre: 12,
                reinicia_ms: Some(7_000),
                agotada: false
            }
        );
        assert_eq!(cuota.resto(), "12 %");
        assert!(!cuota.baja());
    }

    #[test]
    fn below_ten_percent_free_is_low_and_exactly_ten_is_not() {
        assert!(
            !cuota_de("codex", &[limite(Some(90), false, None)])
                .unwrap()
                .baja()
        );
        let low = cuota_de("codex", &[limite(Some(91), false, None)]).unwrap();
        assert!(low.baja() && !low.agotada);
        assert_eq!(low.resto(), "9 %");
    }

    #[test]
    fn a_reached_limit_or_one_hundred_percent_is_out_of_quota() {
        let reached = cuota_de("claude", &[limite(None, true, Some(9))]).unwrap();
        assert!(reached.agotada && reached.baja());
        assert_eq!(reached.resto(), "0 %");
        let full = cuota_de("codex", &[limite(Some(100), false, None)]).unwrap();
        assert!(full.agotada);
        assert_eq!(full.libre, 0);
    }

    #[test]
    fn with_several_windows_the_most_restrictive_one_wins() {
        let cuota = cuota_de(
            "claude",
            &[
                limite(Some(20), false, Some(1)),
                limite(Some(82), false, Some(2)),
                limite(Some(40), false, Some(3)),
            ],
        )
        .unwrap();
        assert_eq!((cuota.libre, cuota.reinicia_ms), (18, Some(2)));
        // Una alcanzada gana aunque otra tenga más uso, y entre dos alcanzadas vale la que tarda más.
        let cuota = cuota_de(
            "claude",
            &[
                limite(Some(95), false, Some(1)),
                limite(Some(10), true, Some(5)),
                limite(None, true, Some(9)),
            ],
        )
        .unwrap();
        assert!(cuota.agotada);
        assert_eq!(cuota.reinicia_ms, Some(9));
    }

    #[test]
    fn the_date_is_local_and_has_no_seconds() {
        assert_eq!(fecha(2_000_000_000_000, 0), "2033-05-18 03:33");
        assert_eq!(fecha(2_000_000_000_000, 120), "2033-05-18 05:33");
    }
}
