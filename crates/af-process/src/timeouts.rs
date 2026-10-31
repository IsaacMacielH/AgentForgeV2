//! Los timeouts de pared y de inactividad.
//!
//! La lógica es pura (solo relojes): quien reacciona a un plazo vencido es el supervisor de
//! [`spawn`](crate::spawn), con la cancelación escalonada de [`cancel`](crate::cancel).
//!
//! - **`wall_timeout`**: tiempo total desde que se lanza el proceso.
//! - **`idle_timeout`**: tiempo sin ningún byte de stdout ni de stderr. Cualquier byte que se lea de uno de los
//!   dos pipes lo reinicia ([`Activity::touch`], que llama el lector debajo del framer, así que también cuenta
//!   una línea todavía incompleta o una que se va a descartar por larga). Desde el arranque, sin haber visto
//!   ningún byte, cuenta el tiempo del propio arranque.
//!
//! Los dos solo corren mientras vive el hijo raíz: una vez que sale, lo que queda es esperar a los
//! descendientes, y eso lo acota `kill_grace`.
//!
//! # El consumidor lento no es inactividad
//!
//! Un lector que espera a que el consumidor vacíe el canal de eventos no está leyendo su pipe, pero el proceso
//! no está callado: lo frena la contrapresión. Mientras algún lector esté así ([`Activity::stall`]), el
//! `idle_timeout` no corre, y al terminar la espera se cuenta como actividad. Si no, un consumidor parado más
//! de `idle_timeout` mataría a un proceso que sigue trabajando y su causa sería `Timeout(Idle)`. (El
//! `wall_timeout` sí sigue corriendo: es un tope absoluto.)

use std::future::pending;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

use tokio::time::{Instant, sleep_until};

use crate::event::TimeoutKind;
use crate::spec::ProcessLimits;

/// Cuánto es «nunca»: lo que se usa si un plazo no cabe en un [`Instant`] (30 años, como el propio tokio).
const FAR_FUTURE: Duration = Duration::from_secs(60 * 60 * 24 * 365 * 30);

/// El `idle_timeout` más corto que se aplica. Con un plazo de cero, mientras un lector esperase al consumidor,
/// `expired` vería el plazo vencido en cada vuelta sin ceder nunca el control al runtime.
const MIN_IDLE: Duration = Duration::from_millis(1);

/// `span` después de `from`, sin entrar en pánico si la suma no cabe (un `Duration::MAX` de «sin límite»).
pub(crate) fn deadline_after(from: Instant, span: Duration) -> Instant {
    from.checked_add(span).unwrap_or_else(|| from + FAR_FUTURE)
}

/// Cuándo hubo actividad por última vez, compartido entre los lectores (que la anotan) y el supervisor (que
/// la mira para el `idle_timeout`).
///
/// Anotar es una operación atómica sin esperas: se hace con cada lectura del pipe.
#[derive(Debug)]
pub(crate) struct Activity {
    /// De dónde se miden los instantes: el arranque del proceso.
    origin: Instant,
    /// Nanosegundos desde `origin` de la última actividad. Solo crece.
    last: AtomicU64,
    /// Cuántos lectores esperan ahora mismo al consumidor.
    stalled: AtomicUsize,
}

impl Activity {
    /// Un reloj sin actividad desde `origin`.
    pub(crate) fn new(origin: Instant) -> Self {
        Self {
            origin,
            last: AtomicU64::new(0),
            stalled: AtomicUsize::new(0),
        }
    }

    /// Anota actividad ahora.
    pub(crate) fn touch(&self) {
        let nanos = u64::try_from(self.origin.elapsed().as_nanos()).unwrap_or(u64::MAX);
        // El máximo: dos lectores que anotan a la vez no pueden hacer retroceder el reloj.
        self.last.fetch_max(nanos, Ordering::Relaxed);
    }

    /// Marca que un lector espera al consumidor, hasta que se suelte la guarda.
    pub(crate) fn stall(self: &Arc<Self>) -> Stall {
        self.stalled.fetch_add(1, Ordering::Relaxed);
        Stall(Arc::clone(self))
    }

    /// El instante de la última actividad (el del arranque si no hubo ninguna).
    pub(crate) fn last_activity(&self) -> Instant {
        deadline_after(
            self.origin,
            Duration::from_nanos(self.last.load(Ordering::Relaxed)),
        )
    }

    /// `true` si algún lector espera ahora mismo al consumidor.
    pub(crate) fn is_stalled(&self) -> bool {
        self.stalled.load(Ordering::Relaxed) > 0
    }
}

/// Un lector esperando al consumidor ([`Activity::stall`]). Al soltarse cuenta como actividad.
#[derive(Debug)]
pub(crate) struct Stall(Arc<Activity>);

impl Drop for Stall {
    fn drop(&mut self) {
        self.0.stalled.fetch_sub(1, Ordering::Relaxed);
        self.0.touch();
    }
}

/// Los plazos de un proceso.
#[derive(Debug)]
pub(crate) struct Timeouts {
    /// Cuándo vence el `wall_timeout`, si lo hay.
    wall_deadline: Option<Instant>,
    idle: Option<Duration>,
    activity: Arc<Activity>,
}

impl Timeouts {
    /// Los plazos de `limits` para un proceso lanzado en `started`.
    pub(crate) fn new(limits: &ProcessLimits, started: Instant, activity: Arc<Activity>) -> Self {
        Self {
            wall_deadline: limits
                .wall_timeout
                .map(|wall| deadline_after(started, wall)),
            idle: limits.idle_timeout.map(|idle| idle.max(MIN_IDLE)),
            activity,
        }
    }

    /// Espera a que venza un timeout y dice cuál. Sin ningún límite no termina nunca.
    ///
    /// No guarda estado: se puede cancelar y volver a crear en cada vuelta de un `select!` sin perder nada,
    /// porque el plazo del `idle_timeout` se calcula siempre desde la última actividad anotada. Si vencen los
    /// dos a la vez, gana el de pared.
    pub(crate) async fn expired(&self) -> TimeoutKind {
        loop {
            let idle_deadline = self
                .idle
                .map(|idle| deadline_after(self.activity.last_activity(), idle));
            let next = match (self.wall_deadline, idle_deadline) {
                (None, None) => return pending().await,
                (Some(wall), Some(idle)) => wall.min(idle),
                (Some(only), None) | (None, Some(only)) => only,
            };
            sleep_until(next).await;

            let now = Instant::now();
            if self.wall_deadline.is_some_and(|wall| now >= wall) {
                return TimeoutKind::Wall;
            }
            let Some(idle) = self.idle else { continue };
            if self.activity.is_stalled() {
                // El proceso no está callado, lo frena el consumidor: se cuenta como actividad ahora.
                self.activity.touch();
            } else if now >= deadline_after(self.activity.last_activity(), idle) {
                return TimeoutKind::Idle;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use tokio::time::{sleep, timeout};

    use super::*;

    fn secs(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    /// Los plazos de un proceso que arranca ahora, con su reloj de actividad.
    fn timeouts(wall: Option<Duration>, idle: Option<Duration>) -> (Timeouts, Arc<Activity>) {
        let limits = ProcessLimits {
            wall_timeout: wall,
            idle_timeout: idle,
            ..ProcessLimits::default()
        };
        let activity = Arc::new(Activity::new(Instant::now()));
        (
            Timeouts::new(&limits, Instant::now(), Arc::clone(&activity)),
            activity,
        )
    }

    /// Cuánto tarda en vencer un timeout (con el reloj en pausa el tiempo es exacto, salvo el redondeo
    /// al milisegundo del temporizador de tokio) y cuál.
    async fn when_it_expires(timeouts: &Timeouts) -> (TimeoutKind, Duration) {
        let start = Instant::now();
        let kind = timeouts.expired().await;
        (kind, start.elapsed())
    }

    fn assert_about(elapsed: Duration, expected: Duration) {
        assert!(
            elapsed >= expected && elapsed < expected + Duration::from_millis(10),
            "expired after {elapsed:?}, expected {expected:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn without_limits_nothing_ever_expires() {
        let (timeouts, _) = timeouts(None, None);
        assert!(timeout(secs(10_000_000), timeouts.expired()).await.is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn the_wall_timeout_expires_after_its_time_whatever_the_activity() {
        let (timeouts, activity) = timeouts(Some(secs(5)), None);
        let keep_busy = async {
            loop {
                sleep(secs(1)).await;
                activity.touch();
            }
        };
        let expired = tokio::select! {
            result = when_it_expires(&timeouts) => result,
            () = keep_busy => unreachable!("the activity loop never ends"),
        };
        assert_eq!(expired.0, TimeoutKind::Wall);
        assert_about(expired.1, secs(5));
    }

    #[tokio::test(start_paused = true)]
    async fn the_idle_timeout_expires_after_its_time_without_activity() {
        let (timeouts, _) = timeouts(None, Some(secs(3)));
        let (kind, elapsed) = when_it_expires(&timeouts).await;
        assert_eq!(kind, TimeoutKind::Idle);
        assert_about(elapsed, secs(3));
    }

    #[tokio::test(start_paused = true)]
    async fn every_byte_of_activity_restarts_the_idle_timeout() {
        let (timeouts, activity) = timeouts(None, Some(secs(3)));
        let start = Instant::now();
        // Actividad a los 2 s y a los 4 s: vence 3 s después de la última, a los 7 s.
        let driver = async {
            sleep(secs(2)).await;
            activity.touch();
            sleep(secs(2)).await;
            activity.touch();
            pending::<()>().await;
        };
        let kind = tokio::select! {
            kind = timeouts.expired() => kind,
            () = driver => unreachable!("the driver never ends"),
        };
        assert_eq!(kind, TimeoutKind::Idle);
        assert_about(start.elapsed(), secs(7));
    }

    #[tokio::test(start_paused = true)]
    async fn an_idle_timeout_longer_than_the_gaps_never_expires() {
        // Un proceso que calla 2 s entre una línea y otra no agota un `idle_timeout` de 3 s, por mucho que dure.
        let (timeouts, activity) = timeouts(None, Some(secs(3)));
        let driver = async {
            loop {
                sleep(secs(2)).await;
                activity.touch();
            }
        };
        let outcome = tokio::select! {
            kind = timeouts.expired() => Some(kind),
            () = driver => unreachable!("the driver never ends"),
            () = sleep(secs(600)) => None,
        };
        assert_eq!(outcome, None);
    }

    #[tokio::test(start_paused = true)]
    async fn the_earlier_of_the_two_wins() {
        let (timeouts, _) = timeouts(Some(secs(10)), Some(secs(4)));
        let (kind, elapsed) = when_it_expires(&timeouts).await;
        assert_eq!(kind, TimeoutKind::Idle);
        assert_about(elapsed, secs(4));

        let (timeouts, _) = self::timeouts(Some(secs(4)), Some(secs(10)));
        let (kind, elapsed) = when_it_expires(&timeouts).await;
        assert_eq!(kind, TimeoutKind::Wall);
        assert_about(elapsed, secs(4));
    }

    #[tokio::test(start_paused = true)]
    async fn the_wall_timeout_wins_a_tie() {
        let (timeouts, _) = timeouts(Some(secs(4)), Some(secs(4)));
        assert_eq!(timeouts.expired().await, TimeoutKind::Wall);
    }

    #[tokio::test(start_paused = true)]
    async fn a_reader_waiting_for_the_consumer_is_not_idleness() {
        let (timeouts, activity) = timeouts(None, Some(secs(3)));
        let start = Instant::now();
        // El lector espera al consumidor de 1 s a 20 s: el proceso no está callado.
        let driver = async {
            sleep(secs(1)).await;
            let stall = activity.stall();
            sleep(secs(19)).await;
            drop(stall);
            pending::<()>().await;
        };
        let kind = tokio::select! {
            kind = timeouts.expired() => kind,
            () = driver => unreachable!("the driver never ends"),
        };
        assert_eq!(kind, TimeoutKind::Idle);
        // Nada vence durante la espera y, al terminar (a los 20 s), vuelve a contar entero.
        assert_about(start.elapsed(), secs(23));
    }

    #[tokio::test(start_paused = true)]
    async fn the_wall_timeout_still_runs_while_a_reader_waits_for_the_consumer() {
        let (timeouts, activity) = timeouts(Some(secs(5)), Some(secs(3)));
        let _stall = activity.stall();
        let (kind, elapsed) = when_it_expires(&timeouts).await;
        assert_eq!(kind, TimeoutKind::Wall);
        assert_about(elapsed, secs(5));
    }

    #[tokio::test(start_paused = true)]
    async fn several_readers_waiting_keep_the_clock_stopped_until_the_last_one_goes() {
        let (timeouts, activity) = timeouts(None, Some(secs(3)));
        let start = Instant::now();
        let driver = async {
            let first = activity.stall();
            let second = activity.stall();
            sleep(secs(10)).await;
            drop(first);
            sleep(secs(10)).await;
            drop(second); // a los 20 s
            pending::<()>().await;
        };
        let kind = tokio::select! {
            kind = timeouts.expired() => kind,
            () = driver => unreachable!("the driver never ends"),
        };
        assert_eq!(kind, TimeoutKind::Idle);
        assert_about(start.elapsed(), secs(23));
    }

    #[tokio::test(start_paused = true)]
    async fn the_activity_clock_never_goes_backwards() {
        let activity = Arc::new(Activity::new(Instant::now()));
        sleep(secs(5)).await;
        activity.touch();
        let later = activity.last_activity();
        // Un instante anterior anotado después (dos lectores que compiten) no hace retroceder el reloj.
        activity.last.fetch_max(1, Ordering::Relaxed);
        assert_eq!(activity.last_activity(), later);
    }

    #[tokio::test(start_paused = true)]
    async fn a_zero_idle_timeout_expires_at_once_and_never_spins_while_a_reader_waits() {
        let (timeouts, _) = timeouts(None, Some(Duration::ZERO));
        assert_eq!(timeouts.expired().await, TimeoutKind::Idle);

        // Con un lector esperando al consumidor el plazo no vence, y el runtime sigue atendiendo a los demás:
        // sin el mínimo, este `select!` no llegaría nunca al `sleep` del otro lado.
        let (timeouts, activity) = self::timeouts(None, Some(Duration::ZERO));
        let _stall = activity.stall();
        let outcome = tokio::select! {
            kind = timeouts.expired() => Some(kind),
            () = sleep(secs(1)) => None,
        };
        assert_eq!(outcome, None);
    }

    #[tokio::test(start_paused = true)]
    async fn a_limit_that_does_not_fit_in_an_instant_means_never() {
        let (timeouts, _) = timeouts(Some(Duration::MAX), Some(Duration::MAX));
        assert!(timeout(secs(1_000_000), timeouts.expired()).await.is_err());
        // Y la suma de plazos no entra en pánico.
        let _ = deadline_after(Instant::now(), Duration::MAX);
    }
}
