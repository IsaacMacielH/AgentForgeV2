//! Cálculo de horarios de tareas programadas (`docs/v2/04-plan.md`). Puro.
//!
//! Dado un horario (diario, semanal, una vez o expresión cron) y un instante,
//! calcula cuándo toca la siguiente ejecución.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Una hora del día.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HoraDia {
    /// De 0 a 23.
    pub hora: u8,
    /// De 0 a 59.
    pub minuto: u8,
}

/// Cuándo se ejecuta una tarea programada. Las horas son las del reloj del equipo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "tipo", rename_all = "snake_case")]
#[ts(export)]
pub enum Horario {
    /// Todos los días, a esas horas.
    Diario {
        /// Horas del día en las que se ejecuta.
        horas: Vec<HoraDia>,
    },
    /// Los días de la semana indicados (0 es lunes, 6 es domingo), a esas horas.
    Semanal {
        /// Días de la semana en los que se ejecuta (0 es lunes, 6 es domingo).
        dias: Vec<u8>,
        /// Horas del día en las que se ejecuta.
        horas: Vec<HoraDia>,
    },
    /// Una sola vez.
    Una {
        /// El instante, en milisegundos desde 1970 (UTC).
        #[ts(type = "number")]
        cuando_ms: u64,
    },
    /// Una expresión cron de cinco campos: minuto, hora, día del mes, mes y día de la semana.
    Cron {
        /// Expresión cron de cinco campos.
        expresion: String,
    },
}

/// Una expresión cron ya leída.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CronSpec {
    /// Minutos permitidos (0..=59), ordenados y sin duplicados.
    pub minutos: Vec<u8>,
    /// Horas permitidas (0..=23), ordenadas y sin duplicados.
    pub horas: Vec<u8>,
    /// Días del mes permitidos (1..=31), ordenados y sin duplicados.
    pub dias_mes: Vec<u8>,
    /// Meses permitidos (1..=12), ordenados y sin duplicados.
    pub meses: Vec<u8>,
    /// Días de la semana permitidos en cron (0..=6, donde 0 es domingo), ordenados y sin duplicados.
    pub dias_semana: Vec<u8>,
    /// Si el campo de día del mes fue un asterisco `*`.
    pub dia_mes_estrella: bool,
    /// Si el campo de día de la semana fue un asterisco `*`.
    pub dia_semana_estrella: bool,
}

/// Parsea un campo individual de una expresión cron.
fn parse_cron_field(raw: &str, desc: &str, min: u8, max: u8) -> Result<BTreeSet<u8>, String> {
    if raw.is_empty() {
        return Err(format!("el campo {desc} no vale: {raw}"));
    }
    let mut set = BTreeSet::new();
    for part in raw.split(',') {
        if part.is_empty() {
            return Err(format!("el campo {desc} no vale: {raw}"));
        }
        if let Some((target, step_str)) = part.split_once('/') {
            if step_str.is_empty() || step_str.contains('/') {
                return Err(format!("el campo {desc} no vale: {part}"));
            }
            let Ok(step) = step_str.parse::<u32>() else {
                return Err(format!("el campo {desc} no vale: {part}"));
            };
            if step == 0 {
                return Err(format!("el campo {desc} no vale: {part}"));
            }
            let (start, end) = if target == "*" {
                (u32::from(min), u32::from(max))
            } else if let Some((start_s, end_s)) = target.split_once('-') {
                let Ok(s) = start_s.parse::<u32>() else {
                    return Err(format!("el campo {desc} no vale: {part}"));
                };
                let Ok(e) = end_s.parse::<u32>() else {
                    return Err(format!("el campo {desc} no vale: {part}"));
                };
                if s > e || s < u32::from(min) || e > u32::from(max) {
                    return Err(format!("el campo {desc} no vale: {part}"));
                }
                (s, e)
            } else {
                return Err(format!("el campo {desc} no vale: {part}"));
            };

            let mut val = start;
            while val <= end {
                set.insert(val as u8);
                val += step;
            }
        } else if part == "*" {
            for val in min..=max {
                set.insert(val);
            }
        } else if let Some((start_s, end_s)) = part.split_once('-') {
            let Ok(s) = start_s.parse::<u32>() else {
                return Err(format!("el campo {desc} no vale: {part}"));
            };
            let Ok(e) = end_s.parse::<u32>() else {
                return Err(format!("el campo {desc} no vale: {part}"));
            };
            if s > e || s < u32::from(min) || e > u32::from(max) {
                return Err(format!("el campo {desc} no vale: {part}"));
            }
            for val in s..=e {
                set.insert(val as u8);
            }
        } else {
            let Ok(val) = part.parse::<u32>() else {
                return Err(format!("el campo {desc} no vale: {part}"));
            };
            if val < u32::from(min) || val > u32::from(max) {
                return Err(format!("el campo {desc} no vale: {part}"));
            }
            set.insert(val as u8);
        }
    }

    Ok(set)
}

/// Lee una expresión cron de cinco campos: minuto, hora, día del mes, mes y día de la semana.
///
/// # Errors
///
/// Devuelve un mensaje de error en español si la expresión no es válida.
pub fn parse_cron(expresion: &str) -> Result<CronSpec, String> {
    let parts: Vec<&str> = expresion.split_whitespace().collect();
    if parts.len() != 5 {
        return Err(format!(
            "la expresión cron debe tener exactamente 5 campos, tiene {}",
            parts.len()
        ));
    }

    let minutos = parse_cron_field(parts[0], "del minuto", 0, 59)?;
    let horas = parse_cron_field(parts[1], "de la hora", 0, 23)?;
    let dias_mes = parse_cron_field(parts[2], "del día del mes", 1, 31)?;
    let meses = parse_cron_field(parts[3], "del mes", 1, 12)?;
    let mut dias_semana_raw = parse_cron_field(parts[4], "del día de la semana", 0, 7)?;

    // En cron 0 y 7 son domingo. Normalizamos 7 a 0.
    if dias_semana_raw.remove(&7) {
        dias_semana_raw.insert(0);
    }

    Ok(CronSpec {
        minutos: minutos.into_iter().collect(),
        horas: horas.into_iter().collect(),
        dias_mes: dias_mes.into_iter().collect(),
        meses: meses.into_iter().collect(),
        dias_semana: dias_semana_raw.into_iter().collect(),
        dia_mes_estrella: parts[2] == "*",
        dia_semana_estrella: parts[4] == "*",
    })
}

/// Valida una lista de horas del día para `Diario` o `Semanal`.
fn validate_horas(horas: &[HoraDia], tipo: &str) -> Result<(), String> {
    if horas.is_empty() {
        return Err(format!("el horario {tipo} debe tener al menos una hora"));
    }
    if horas.len() > 24 {
        return Err(format!("el horario {tipo} admite como mucho 24 horas"));
    }
    for h in horas {
        if h.hora > 23 {
            return Err(format!("la hora no vale: {}", h.hora));
        }
        if h.minuto > 59 {
            return Err(format!("el minuto no vale: {}", h.minuto));
        }
    }
    Ok(())
}

/// Por qué no vale un horario, o `Ok`.
///
/// # Errors
///
/// Devuelve un mensaje de error si el horario no cumple las reglas de validación.
pub fn validate(horario: &Horario) -> Result<(), String> {
    match horario {
        Horario::Diario { horas } => validate_horas(horas, "diario"),
        Horario::Semanal { dias, horas } => {
            if dias.is_empty() {
                return Err("el horario semanal debe tener al menos un día".into());
            }
            for d in dias {
                if *d > 6 {
                    return Err(format!("el día de la semana no vale: {d}"));
                }
            }
            validate_horas(horas, "semanal")
        }
        Horario::Una { cuando_ms } => {
            if *cuando_ms == 0 {
                return Err("cuando_ms debe ser mayor que 0".into());
            }
            Ok(())
        }
        Horario::Cron { expresion } => parse_cron(expresion).map(|_| ()),
    }
}

/// La primera ejecución **estrictamente posterior** a `after_ms`.
///
/// `offset_min` son los minutos que el reloj local lleva de adelanto sobre UTC (España en invierno: 60).
/// `None` si no hay ninguna (una tarea de una vez ya pasada, o un cron que no casa con ninguna fecha
/// en los próximos cuatro años).
#[must_use]
pub fn next_run(horario: &Horario, after_ms: u64, offset_min: i32) -> Option<u64> {
    if validate(horario).is_err() {
        return None;
    }

    match horario {
        Horario::Una { cuando_ms } => {
            if *cuando_ms > after_ms {
                Some(*cuando_ms)
            } else {
                None
            }
        }
        Horario::Diario { horas } => {
            let offset_ms = i64::from(offset_min) * 60_000;
            let local_after_ms = i64::try_from(after_ms)
                .unwrap_or(i64::MAX)
                .saturating_add(offset_ms);
            let start_days = local_after_ms.div_euclid(86_400_000);

            let mut sorted_horas = horas.clone();
            sorted_horas.sort_unstable();
            sorted_horas.dedup();

            for day_offset in 0..=7 {
                let current_day = start_days + day_offset;
                for h in &sorted_horas {
                    let local_cand_ms = current_day * 86_400_000
                        + i64::from(h.hora) * 3_600_000
                        + i64::from(h.minuto) * 60_000;
                    if local_cand_ms > local_after_ms {
                        let utc_cand_ms = local_cand_ms - offset_ms;
                        if let Ok(utc_ms) = u64::try_from(utc_cand_ms) {
                            return Some(utc_ms);
                        }
                    }
                }
            }
            None
        }
        Horario::Semanal { dias, horas } => {
            let offset_ms = i64::from(offset_min) * 60_000;
            let local_after_ms = i64::try_from(after_ms)
                .unwrap_or(i64::MAX)
                .saturating_add(offset_ms);
            let start_days = local_after_ms.div_euclid(86_400_000);

            let mut sorted_horas = horas.clone();
            sorted_horas.sort_unstable();
            sorted_horas.dedup();

            for day_offset in 0..=7 {
                let current_day = start_days + day_offset;
                let dow = weekday(current_day);
                if !dias.contains(&dow) {
                    continue;
                }
                for h in &sorted_horas {
                    let local_cand_ms = current_day * 86_400_000
                        + i64::from(h.hora) * 3_600_000
                        + i64::from(h.minuto) * 60_000;
                    if local_cand_ms > local_after_ms {
                        let utc_cand_ms = local_cand_ms - offset_ms;
                        if let Ok(utc_ms) = u64::try_from(utc_cand_ms) {
                            return Some(utc_ms);
                        }
                    }
                }
            }
            None
        }
        Horario::Cron { expresion } => {
            let spec = parse_cron(expresion).ok()?;
            let offset_ms = i64::from(offset_min) * 60_000;
            let local_after_ms = i64::try_from(after_ms)
                .unwrap_or(i64::MAX)
                .saturating_add(offset_ms);
            let start_days = local_after_ms.div_euclid(86_400_000);

            for day_offset in 0..(4 * 366) {
                let current_day = start_days + day_offset;
                let (_year, month, day) = civil_from_days(current_day);

                if !spec.meses.contains(&(month as u8)) {
                    continue;
                }

                let w = weekday(current_day);
                let cron_dow = if w == 6 { 0 } else { w + 1 };
                let dom_matches = spec.dias_mes.contains(&(day as u8));
                let dow_matches = spec.dias_semana.contains(&cron_dow);

                let day_matches = match (spec.dia_mes_estrella, spec.dia_semana_estrella) {
                    (true, true) => true,
                    (true, false) => dow_matches,
                    (false, true) => dom_matches,
                    (false, false) => dom_matches || dow_matches,
                };

                if !day_matches {
                    continue;
                }

                for &h in &spec.horas {
                    for &m in &spec.minutos {
                        let local_cand_ms = current_day * 86_400_000
                            + i64::from(h) * 3_600_000
                            + i64::from(m) * 60_000;
                        if local_cand_ms > local_after_ms {
                            let utc_cand_ms = local_cand_ms - offset_ms;
                            if let Ok(utc_ms) = u64::try_from(utc_cand_ms) {
                                return Some(utc_ms);
                            }
                        }
                    }
                }
            }
            None
        }
    }
}

/// Días desde 1970-01-01 para una fecha civil. Algoritmo de Howard Hinnant (`days_from_civil`).
#[cfg_attr(not(test), expect(dead_code, reason = "lo usan tests"))]
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = year - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let doy = (153 * if month > 2 { month - 3 } else { month + 9 } + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + u64::from(doy);
    era * 146097 + doe as i64 - 719468
}

/// La fecha civil de un número de días desde 1970-01-01 (`civil_from_days`).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = (doe - (365 * yoe + yoe / 4 - yoe / 100)) as u32;
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (y + i64::from(m <= 2), m, d)
}

/// El día de la semana de ese número de días: 0 es lunes. 1970-01-01 fue jueves (3).
fn weekday(days: i64) -> u8 {
    (days + 3).rem_euclid(7) as u8
}

/// Descompone un instante UTC y su desfase local en año, mes, día, hora y minuto.
pub fn local_date_time(ms: u64, offset_min: i32) -> (i64, u32, u32, u32, u32) {
    let offset_ms = i64::from(offset_min) * 60_000;
    let local_ms = i64::try_from(ms)
        .unwrap_or(i64::MAX)
        .saturating_add(offset_ms);
    let days = local_ms.div_euclid(86_400_000);
    let ms_day = local_ms.rem_euclid(86_400_000);
    let (year, month, day) = civil_from_days(days);
    let minute_day = ms_day / 60_000;
    let hour = (minute_day / 60) as u32;
    let minute = (minute_day % 60) as u32;
    (year, month, day, hour, minute)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_local_date_time() {
        let ms = at(2026, 11, 14, 15, 30, 60);
        assert_eq!(local_date_time(ms, 60), (2026, 11, 14, 15, 30));
        assert_eq!(local_date_time(ms, 0), (2026, 11, 14, 14, 30));
    }

    fn at(año: i64, mes: u32, día: u32, hora: u8, minuto: u8, offset_min: i32) -> u64 {
        let days = days_from_civil(año, mes, día);
        let local_ms = days * 86_400_000 + i64::from(hora) * 3_600_000 + i64::from(minuto) * 60_000;
        let utc_ms = local_ms - i64::from(offset_min) * 60_000;
        u64::try_from(utc_ms).expect("fecha positiva")
    }

    #[test]
    fn test_calendar_known_days() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11017);
    }

    #[test]
    fn test_calendar_leap_day_round_trip() {
        let days = days_from_civil(2024, 2, 29);
        assert_eq!(civil_from_days(days), (2024, 2, 29));
    }

    #[test]
    fn test_calendar_round_trip_1970_to_2100() {
        let start_days = days_from_civil(1970, 1, 1);
        let end_days = days_from_civil(2100, 1, 1);
        for d in start_days..=end_days {
            let (y, m, day) = civil_from_days(d);
            assert_eq!(days_from_civil(y, m, day), d);
        }
    }

    #[test]
    fn test_weekday() {
        assert_eq!(weekday(days_from_civil(1970, 1, 1)), 3);
        assert_eq!(weekday(days_from_civil(2026, 11, 13)), 4);
    }

    #[test]
    fn test_cron_0_9_all() {
        let spec = parse_cron("0 9 * * *").expect("válido");
        assert_eq!(spec.minutos, vec![0]);
        assert_eq!(spec.horas, vec![9]);
        assert_eq!(spec.dias_mes, (1..=31).collect::<Vec<u8>>());
        assert_eq!(spec.meses, (1..=12).collect::<Vec<u8>>());
        assert_eq!(spec.dias_semana, (0..=6).collect::<Vec<u8>>());
        assert!(spec.dia_mes_estrella);
        assert!(spec.dia_semana_estrella);
    }

    #[test]
    fn test_cron_step_minutes() {
        let spec = parse_cron("*/15 * * * *").expect("válido");
        assert_eq!(spec.minutos, vec![0, 15, 30, 45]);
        assert_eq!(spec.horas, (0..=23).collect::<Vec<u8>>());
    }

    #[test]
    fn test_cron_day_of_week_range() {
        let spec = parse_cron("0 9 * * 1-5").expect("válido");
        assert_eq!(spec.minutos, vec![0]);
        assert_eq!(spec.horas, vec![9]);
        assert_eq!(spec.dias_semana, vec![1, 2, 3, 4, 5]);
        assert!(spec.dia_mes_estrella);
        assert!(!spec.dia_semana_estrella);
    }

    #[test]
    fn test_cron_day_of_month_list() {
        let spec = parse_cron("0 0 1,15 * *").expect("válido");
        assert_eq!(spec.minutos, vec![0]);
        assert_eq!(spec.horas, vec![0]);
        assert_eq!(spec.dias_mes, vec![1, 15]);
        assert!(!spec.dia_mes_estrella);
        assert!(spec.dia_semana_estrella);
    }

    #[test]
    fn test_cron_range_with_step() {
        let spec = parse_cron("10-20/5 * * * *").expect("válido");
        assert_eq!(spec.minutos, vec![10, 15, 20]);
    }

    #[test]
    fn test_cron_sunday_equivalence() {
        let spec_7 = parse_cron("0 9 * * 7").expect("válido");
        let spec_0 = parse_cron("0 9 * * 0").expect("válido");
        assert_eq!(spec_7, spec_0);
        assert_eq!(spec_7.dias_semana, vec![0]);
    }

    #[test]
    fn test_cron_error_four_fields() {
        let err = parse_cron("0 9 * *").unwrap_err();
        assert!(err.contains("5 campos"));
    }

    #[test]
    fn test_cron_error_six_fields() {
        let err = parse_cron("0 9 * * * *").unwrap_err();
        assert!(err.contains("5 campos"));
    }

    #[test]
    fn test_cron_error_minute_out_of_range() {
        let err = parse_cron("60 * * * *").unwrap_err();
        assert!(err.contains("el campo del minuto no vale: 60"));
    }

    #[test]
    fn test_cron_error_hour_out_of_range() {
        let err = parse_cron("* 24 * * *").unwrap_err();
        assert!(err.contains("el campo de la hora no vale: 24"));
    }

    #[test]
    fn test_cron_error_step_zero() {
        let err = parse_cron("*/0 * * * *").unwrap_err();
        assert!(err.contains("el campo del minuto no vale: */0"));
    }

    #[test]
    fn test_cron_error_non_numeric() {
        let err = parse_cron("a * * * *").unwrap_err();
        assert!(err.contains("el campo del minuto no vale: a"));
    }

    #[test]
    fn test_cron_error_day_name() {
        let err = parse_cron("0 9 * * MON").unwrap_err();
        assert!(err.contains("el campo del día de la semana no vale: MON"));
    }

    #[test]
    fn test_validate_rule_1_diario() {
        let ok = Horario::Diario {
            horas: vec![HoraDia { hora: 9, minuto: 0 }],
        };
        assert!(validate(&ok).is_ok());

        let err_empty = Horario::Diario { horas: vec![] };
        assert!(validate(&err_empty).is_err());

        let err_many = Horario::Diario {
            horas: vec![HoraDia { hora: 0, minuto: 0 }; 25],
        };
        assert!(validate(&err_many).is_err());

        let err_hour = Horario::Diario {
            horas: vec![HoraDia {
                hora: 24,
                minuto: 0,
            }],
        };
        assert!(validate(&err_hour).is_err());

        let err_min = Horario::Diario {
            horas: vec![HoraDia {
                hora: 9,
                minuto: 60,
            }],
        };
        assert!(validate(&err_min).is_err());
    }

    #[test]
    fn test_validate_rule_2_semanal() {
        let ok = Horario::Semanal {
            dias: vec![0, 4],
            horas: vec![HoraDia {
                hora: 8,
                minuto: 30,
            }],
        };
        assert!(validate(&ok).is_ok());

        let err_no_days = Horario::Semanal {
            dias: vec![],
            horas: vec![HoraDia {
                hora: 8,
                minuto: 30,
            }],
        };
        assert!(validate(&err_no_days).is_err());

        let err_bad_day = Horario::Semanal {
            dias: vec![7],
            horas: vec![HoraDia {
                hora: 8,
                minuto: 30,
            }],
        };
        assert!(validate(&err_bad_day).is_err());

        let err_no_hours = Horario::Semanal {
            dias: vec![1],
            horas: vec![],
        };
        assert!(validate(&err_no_hours).is_err());
    }

    #[test]
    fn test_validate_rule_3_una() {
        let ok = Horario::Una {
            cuando_ms: 1_700_000_000_000,
        };
        assert!(validate(&ok).is_ok());

        let err = Horario::Una { cuando_ms: 0 };
        assert!(validate(&err).is_err());
    }

    #[test]
    fn test_validate_rule_4_cron() {
        let ok = Horario::Cron {
            expresion: "0 9 * * 1-5".into(),
        };
        assert!(validate(&ok).is_ok());

        let err = Horario::Cron {
            expresion: "invalido".into(),
        };
        assert!(validate(&err).is_err());
    }

    #[test]
    fn test_next_run_1_diario_earlier_same_day() {
        let horario = Horario::Diario {
            horas: vec![HoraDia { hora: 9, minuto: 0 }],
        };
        let after = at(2026, 11, 14, 8, 0, 60);
        assert_eq!(
            next_run(&horario, after, 60),
            Some(at(2026, 11, 14, 9, 0, 60))
        );
    }

    #[test]
    fn test_next_run_2_diario_at_exact_time() {
        let horario = Horario::Diario {
            horas: vec![HoraDia { hora: 9, minuto: 0 }],
        };
        let after = at(2026, 11, 14, 9, 0, 60);
        assert_eq!(
            next_run(&horario, after, 60),
            Some(at(2026, 11, 15, 9, 0, 60))
        );
    }

    #[test]
    fn test_next_run_3_diario_multiple_hours() {
        let horario = Horario::Diario {
            horas: vec![
                HoraDia {
                    hora: 18,
                    minuto: 0,
                },
                HoraDia { hora: 9, minuto: 0 },
            ],
        };
        let after = at(2026, 11, 14, 10, 0, 60);
        assert_eq!(
            next_run(&horario, after, 60),
            Some(at(2026, 11, 14, 18, 0, 60))
        );
    }

    #[test]
    fn test_next_run_4_semanal_next_week() {
        // 2026-11-13 es viernes. Lunes siguiente es 2026-11-16.
        let horario = Horario::Semanal {
            dias: vec![0, 3], // 0 es lunes, 3 es jueves
            horas: vec![HoraDia {
                hora: 8,
                minuto: 30,
            }],
        };
        let after = at(2026, 11, 13, 12, 0, 60);
        assert_eq!(
            next_run(&horario, after, 60),
            Some(at(2026, 11, 16, 8, 30, 60))
        );
    }

    #[test]
    fn test_next_run_5_una_future_and_past() {
        let target = at(2026, 11, 20, 10, 0, 0);
        let horario = Horario::Una { cuando_ms: target };

        let after_past = at(2026, 11, 14, 10, 0, 0);
        assert_eq!(next_run(&horario, after_past, 0), Some(target));

        let after_future = at(2026, 11, 21, 10, 0, 0);
        assert_eq!(next_run(&horario, after_future, 0), None);

        let after_exact = target;
        assert_eq!(next_run(&horario, after_exact, 0), None);
    }

    #[test]
    fn test_next_run_6_cron_weekday_range() {
        // 2026-11-14 es sábado. Lunes siguiente es 2026-11-16.
        let horario = Horario::Cron {
            expresion: "0 9 * * 1-5".into(),
        };
        let after = at(2026, 11, 14, 10, 0, 60);
        assert_eq!(
            next_run(&horario, after, 60),
            Some(at(2026, 11, 16, 9, 0, 60))
        );
    }

    #[test]
    fn test_next_run_7_cron_day_31_skips_february() {
        let horario = Horario::Cron {
            expresion: "0 0 31 * *".into(),
        };
        let after = at(2026, 2, 1, 0, 0, 0);
        assert_eq!(next_run(&horario, after, 0), Some(at(2026, 3, 31, 0, 0, 0)));
    }

    #[test]
    fn test_next_run_8_cron_leap_day_future() {
        let horario = Horario::Cron {
            expresion: "0 0 29 2 *".into(),
        };
        let after = at(2025, 3, 1, 0, 0, 0);
        assert_eq!(next_run(&horario, after, 0), Some(at(2028, 2, 29, 0, 0, 0)));
    }

    #[test]
    fn test_next_run_9_cron_dom_or_dow() {
        let horario = Horario::Cron {
            expresion: "0 12 13 * 5".into(),
        };
        // Caso A: Viernes llega antes del 13.
        // 2026-11-02 es lunes. El primer viernes es 2026-11-06 (antes del día 13).
        let after_a = at(2026, 11, 2, 0, 0, 0);
        assert_eq!(
            next_run(&horario, after_a, 0),
            Some(at(2026, 11, 6, 12, 0, 0))
        );

        // Caso B: Día 13 llega antes de un viernes.
        // 2026-05-12 es martes. El día 13 es 2026-05-13 (miércoles, antes del viernes 15).
        let after_b = at(2026, 5, 12, 0, 0, 0);
        assert_eq!(
            next_run(&horario, after_b, 0),
            Some(at(2026, 5, 13, 12, 0, 0))
        );
    }

    #[test]
    fn test_next_run_10_different_offsets_same_local_time() {
        let horario = Horario::Diario {
            horas: vec![HoraDia { hora: 9, minuto: 0 }],
        };
        let after_spain = at(2026, 11, 14, 8, 0, 60);
        let after_colombia = at(2026, 11, 14, 8, 0, -300);

        let next_spain = next_run(&horario, after_spain, 60).expect("ejecución España");
        let next_colombia = next_run(&horario, after_colombia, -300).expect("ejecución Colombia");

        assert_ne!(next_spain, next_colombia);

        let local_spain_ms = next_spain as i64 + 60 * 60_000;
        let local_colombia_ms = next_colombia as i64 - 300 * 60_000;
        assert_eq!(local_spain_ms % 86_400_000, 9 * 3_600_000);
        assert_eq!(local_colombia_ms % 86_400_000, 9 * 3_600_000);
    }

    #[test]
    fn test_next_run_11_year_transition() {
        let horario = Horario::Diario {
            horas: vec![HoraDia {
                hora: 0,
                minuto: 30,
            }],
        };
        let after = at(2026, 12, 31, 23, 0, 0);
        assert_eq!(next_run(&horario, after, 0), Some(at(2027, 1, 1, 0, 30, 0)));
    }

    #[test]
    fn test_next_run_12_invalid_schedule_returns_none() {
        assert_eq!(next_run(&Horario::Diario { horas: vec![] }, 1000, 0), None);
        assert_eq!(
            next_run(
                &Horario::Semanal {
                    dias: vec![7],
                    horas: vec![HoraDia { hora: 9, minuto: 0 }]
                },
                1000,
                0
            ),
            None
        );
        assert_eq!(next_run(&Horario::Una { cuando_ms: 0 }, 1000, 0), None);
        assert_eq!(
            next_run(
                &Horario::Cron {
                    expresion: "invalido".into()
                },
                1000,
                0
            ),
            None
        );
    }
}
