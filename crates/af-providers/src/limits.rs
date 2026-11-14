//! Los límites de uso que informa cada CLI. Solo se leen ventana, porcentaje y reinicio: ningún texto del
//! proveedor llega a la interfaz. Puro.

use af_core::model::LimiteUso;
use serde_json::Value;

fn percent(fraction: f64) -> Option<u8> {
    if !fraction.is_finite() || fraction < 0.0 {
        return None;
    }
    // El valor ya está entre 0 y 100.
    Some(fraction.round().min(100.0) as u8)
}

fn reset_ms(value: Option<&Value>) -> Option<u64> {
    value?.as_u64()?.checked_mul(1000)
}

fn claude_label(key: &str) -> Option<&'static str> {
    match key {
        "five_hour" => Some("5 horas"),
        "seven_day" => Some("7 días"),
        "seven_day_opus" => Some("7 días, Opus"),
        "seven_day_sonnet" => Some("7 días, Sonnet"),
        _ => None,
    }
}

/// Cuánto dura cada ventana de Claude, según la misma clave que distingue `claude_label`.
fn claude_window_ms(key: &str) -> Option<u64> {
    match key {
        "five_hour" => Some(5 * 3_600_000),
        "seven_day" | "seven_day_opus" | "seven_day_sonnet" => Some(7 * 86_400_000),
        _ => None,
    }
}

/// El `rate_limit_info` de Claude. Lo alcanzado es la ventana de `rateLimitType` si está `rejected`.
#[must_use]
pub fn claude(info: &Value) -> Vec<LimiteUso> {
    let rejected = info.get("status").and_then(Value::as_str) == Some("rejected");
    let current = info.get("rateLimitType").and_then(Value::as_str);
    let mut limits = Vec::new();
    let mut seen_current = false;
    let windows = info.get("unifiedWindows").and_then(Value::as_object);
    for (key, entry) in windows.into_iter().flatten() {
        let Some(label) = claude_label(key) else {
            continue;
        };
        let is_current = current == Some(key.as_str());
        seen_current |= is_current;
        limits.push(LimiteUso {
            etiqueta: label.to_owned(),
            usado_pct: entry
                .get("utilization")
                .and_then(Value::as_f64)
                .and_then(|fraction| percent(fraction * 100.0)),
            reinicia_ms: reset_ms(entry.get("resetsAt")),
            alcanzado: rejected && is_current,
            ventana_ms: claude_window_ms(key),
        });
    }
    if let (Some(key), false) = (current, seen_current)
        && let Some(label) = claude_label(key)
    {
        limits.push(LimiteUso {
            etiqueta: label.to_owned(),
            usado_pct: info
                .get("utilization")
                .and_then(Value::as_f64)
                .and_then(|fraction| percent(fraction * 100.0)),
            reinicia_ms: reset_ms(info.get("resetsAt")),
            alcanzado: rejected,
            ventana_ms: claude_window_ms(key),
        });
    }
    limits
}

fn window_label(minutes: Option<u64>) -> String {
    match minutes {
        Some(300) => "5 horas".to_owned(),
        Some(10_080) => "7 días".to_owned(),
        Some(43_200) => "30 días".to_owned(),
        Some(minutes) if minutes >= 1440 => format!("{} días", minutes / 1440),
        Some(minutes) if minutes >= 60 => format!("{} horas", minutes / 60),
        Some(minutes) => format!("{minutes} min"),
        None => "Uso".to_owned(),
    }
}

/// El `rateLimits` de Codex, en `account/rateLimits/read` o `account/rateLimits/updated`.
#[must_use]
pub fn codex(limits: &Value) -> Vec<LimiteUso> {
    let reached = limits
        .get("rateLimitReachedType")
        .is_some_and(|value| !value.is_null());
    ["primary", "secondary"]
        .iter()
        .filter_map(|key| limits.get(*key).filter(|bar| bar.is_object()))
        .map(|bar| {
            let used = bar
                .get("usedPercent")
                .and_then(Value::as_f64)
                .and_then(percent);
            let minutes = bar.get("windowDurationMins").and_then(Value::as_u64);
            LimiteUso {
                etiqueta: window_label(minutes),
                usado_pct: used,
                reinicia_ms: reset_ms(bar.get("resetsAt")),
                alcanzado: reached || used.is_some_and(|used| used >= 100),
                ventana_ms: minutes.and_then(|minutes| minutes.checked_mul(60_000)),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn claude_reads_its_windows_as_measured() {
        let limits = claude(&json!({
            "status": "allowed_warning", "resetsAt": 1_791_338_400, "rateLimitType": "seven_day",
            "utilization": 0.82,
            "unifiedWindows": {
                "five_hour": {"utilization": 0.18, "resetsAt": 1_791_106_800},
                "seven_day": {"utilization": 0.82, "resetsAt": 1_791_338_400},
                "otra_cosa": {"utilization": 0.5},
            },
        }));
        assert_eq!(
            limits,
            [
                LimiteUso {
                    etiqueta: "5 horas".into(),
                    usado_pct: Some(18),
                    reinicia_ms: Some(1_791_106_800_000),
                    alcanzado: false,
                    ventana_ms: Some(18_000_000),
                },
                LimiteUso {
                    etiqueta: "7 días".into(),
                    usado_pct: Some(82),
                    reinicia_ms: Some(1_791_338_400_000),
                    alcanzado: false,
                    ventana_ms: Some(604_800_000),
                },
            ]
        );
    }

    #[test]
    fn a_rejected_window_is_reached_even_without_the_list() {
        let limits = claude(&json!({
            "status": "rejected", "rateLimitType": "five_hour", "resetsAt": 10,
        }));
        assert_eq!(limits.len(), 1);
        assert!(limits[0].alcanzado);
        assert_eq!(limits[0].usado_pct, None);
    }

    #[test]
    fn codex_reads_its_real_answer() {
        let limits = codex(&json!({
            "limitId": "codex",
            "primary": {"usedPercent": 1, "windowDurationMins": 43_200, "resetsAt": 1_796_159_505},
            "secondary": null,
            "rateLimitReachedType": null,
        }));
        assert_eq!(limits.len(), 1);
        assert_eq!(limits[0].etiqueta, "30 días");
        assert_eq!(limits[0].usado_pct, Some(1));
        assert_eq!(limits[0].ventana_ms, Some(2_592_000_000));
        assert!(!limits[0].alcanzado);
    }

    #[test]
    fn codex_says_when_it_is_reached() {
        let limits = codex(&json!({
            "primary": {"usedPercent": 100, "windowDurationMins": 300},
            "secondary": {"usedPercent": 20, "windowDurationMins": 10_080},
        }));
        assert!(limits[0].alcanzado);
        assert!(!limits[1].alcanzado);
        assert_eq!(limits[1].etiqueta, "7 días");
    }
}
