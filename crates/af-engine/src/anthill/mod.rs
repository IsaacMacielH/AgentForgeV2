//! Anthill: un coordinador, sus workers y un tablero compartido (`docs/plan/anthill/`).
//!
//! Este módulo empieza por las reglas puras del tablero (`board`). Las fases posteriores añaden el
//! actor que las aplica, los textos, los avisos y el monitor.

pub(crate) mod board;

use std::time::Duration;

/// Workers vivos por hormiguero.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) const MAX_WORKERS: usize = 8;

/// Tamaño máximo de un mensaje, en bytes.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const MAX_POST_BYTES: usize = 16 * 1024;

/// Longitud máxima de un nombre, en caracteres.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-05"))]
pub(crate) const MAX_NAME_CHARS: usize = 24;

/// Mensajes por miembro y minuto.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const MAX_POSTS_PER_MINUTE: usize = 30;

/// Mensajes que devuelve `read_board` por defecto.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const READ_LIMIT_DEFAULT: usize = 20;

/// Mensajes que devuelve `read_board` como mucho.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-06"))]
pub(crate) const READ_LIMIT_MAX: usize = 200;

/// Tic del monitor. Se lee de `config.anthill_tick`, como `config.schedule_tick`, para acortarlo en
/// los tests.
#[cfg_attr(not(test), expect(dead_code, reason = "lo usa AH-08"))]
pub(crate) const MONITOR_EVERY: Duration = Duration::from_secs(180);

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{
        MAX_NAME_CHARS, MAX_POST_BYTES, MAX_POSTS_PER_MINUTE, MAX_WORKERS, MONITOR_EVERY,
        READ_LIMIT_DEFAULT, READ_LIMIT_MAX,
    };

    #[test]
    fn the_limits_are_the_ones_in_the_guide() {
        assert_eq!(MAX_WORKERS, 8);
        assert_eq!(MAX_POST_BYTES, 16 * 1024);
        assert_eq!(MAX_NAME_CHARS, 24);
        assert_eq!(MAX_POSTS_PER_MINUTE, 30);
        assert_eq!(READ_LIMIT_DEFAULT, 20);
        assert_eq!(READ_LIMIT_MAX, 200);
        assert_eq!(MONITOR_EVERY, Duration::from_secs(180));
    }
}
