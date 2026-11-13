//! El plan que lleva un agente, de su lista JSON a pasos tipados. Común a las CLIs. Puro.

use af_core::model::{EstadoPaso, PasoPlan};
use serde_json::Value;

/// Pasos que se guardan como mucho. El resto se descarta.
const MAX_STEPS: usize = 50;
/// Caracteres que se guardan como mucho de cada paso.
const MAX_STEP_CHARS: usize = 300;

/// Los pasos de una lista JSON. `text_keys` son los campos donde puede venir el texto, por orden de preferencia.
/// Estado: "completed" o "done" es Hecho; "in_progress" o "inProgress" es EnCurso; cualquier otro, Pendiente.
/// Un elemento sin texto se salta. Como mucho 50 pasos y 300 caracteres por paso.
pub(crate) fn steps_from(list: &Value, text_keys: &[&str]) -> Vec<PasoPlan> {
    let Some(items) = list.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let texto = text_keys
                .iter()
                .filter_map(|key| item.get(key).and_then(Value::as_str))
                .map(str::trim)
                .find(|text| !text.is_empty())?;
            let estado = match item.get("status").and_then(Value::as_str) {
                Some("completed" | "done") => EstadoPaso::Hecho,
                Some("in_progress" | "inProgress") => EstadoPaso::EnCurso,
                _ => EstadoPaso::Pendiente,
            };
            Some(PasoPlan {
                texto: texto.chars().take(MAX_STEP_CHARS).collect(),
                estado,
            })
        })
        .take(MAX_STEPS)
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn known_and_unknown_states_are_read() {
        let list = json!([
            {"content": "a", "status": "completed"},
            {"content": "b", "status": "done"},
            {"content": "c", "status": "in_progress"},
            {"content": "d", "status": "inProgress"},
            {"content": "e", "status": "pending"},
            {"content": "f", "status": "cancelled"},
            {"content": "g"},
        ]);
        let estados: Vec<_> = steps_from(&list, &["content"])
            .into_iter()
            .map(|paso| paso.estado)
            .collect();
        assert_eq!(
            estados,
            [
                EstadoPaso::Hecho,
                EstadoPaso::Hecho,
                EstadoPaso::EnCurso,
                EstadoPaso::EnCurso,
                EstadoPaso::Pendiente,
                EstadoPaso::Pendiente,
                EstadoPaso::Pendiente,
            ]
        );
    }

    #[test]
    fn the_text_comes_from_the_first_key_that_has_it_and_an_item_without_text_is_skipped() {
        let list = json!([
            {"step": "uno", "content": "no"},
            {"content": "dos"},
            {"step": "  ", "status": "completed"},
            {"status": "completed"},
            {"step": 3},
            "suelto",
        ]);
        let pasos = steps_from(&list, &["step", "content"]);
        assert_eq!(
            pasos,
            [
                PasoPlan {
                    texto: "uno".into(),
                    estado: EstadoPaso::Pendiente,
                },
                PasoPlan {
                    texto: "dos".into(),
                    estado: EstadoPaso::Pendiente,
                },
            ]
        );
    }

    #[test]
    fn sixty_steps_are_cut_to_fifty() {
        let list = Value::Array(
            (0..60)
                .map(|i| json!({"content": format!("paso {i}")}))
                .collect(),
        );
        let pasos = steps_from(&list, &["content"]);
        assert_eq!(pasos.len(), MAX_STEPS);
        assert_eq!(pasos[49].texto, "paso 49");
    }

    #[test]
    fn a_long_text_is_cut_to_three_hundred_characters() {
        let list = json!([{"content": "á".repeat(400)}]);
        let pasos = steps_from(&list, &["content"]);
        assert_eq!(pasos[0].texto.chars().count(), MAX_STEP_CHARS);
    }

    #[test]
    fn a_list_that_is_not_an_array_gives_no_steps() {
        for list in [json!(null), json!({"content": "a"}), json!("a"), json!(3)] {
            assert!(steps_from(&list, &["content"]).is_empty());
        }
    }
}
