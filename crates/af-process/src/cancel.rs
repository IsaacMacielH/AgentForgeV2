//! La cancelación escalonada.
//!
//! Detener a un proceso que no termina por sí solo (una cancelación, un timeout) es una secuencia con
//! gracia, no un golpe:
//!
//! | Paso | Windows | macOS y Linux |
//! |---|---|---|
//! | 1 | cerrar el stdin ([`begin`]) | cerrar el stdin ([`begin`]) |
//! | 2 | — (no hay señal que mandar sin consola) | `SIGTERM` al grupo de procesos ([`begin`]) |
//! | 3 | esperar la gracia ([`grace_elapsed`]) | esperar la gracia ([`grace_elapsed`]) |
//! | 4 | terminar el Job (el hijo raíz sale con código 1) | `SIGKILL` al grupo |
//!
//! Si el hijo raíz sale en cualquier momento antes del paso 4, no hay nada más que hacer con él. Cerrar el
//! stdin **no cancela un turno en curso** (ningún CLI lo interpreta como una orden de parar), así
//! que el paso 1 solo es una cortesía para el que sí lo hace (un REPL, un `cat`) y el 4 es el que garantiza
//! que el proceso acaba.
//!
//! Este módulo es la parte de la secuencia que **no** depende del sistema operativo. Lo que sí depende (enviar
//! `SIGTERM` y matar el árbol) está en `Contained` (`containment.rs`). Quien ejecuta la secuencia es el
//! supervisor de `spawn.rs`, dentro de su `select!`.
//!
//! # La causa de la salida
//!
//! Que el hijo raíz salga con el código 1 (Windows, al terminar el Job) o con la señal 9 (Unix) no es un
//! fallo del agente: quien decide qué pasó es la [`Stop`], no el código. La causa es **la de la primera
//! petición** que llegue, sea una cancelación, un timeout o un `kill`. Las que lleguen después no la
//! cambian, aunque sí pueden **adelantar el final**: un `kill()` (o superar `max_total_bytes`) mata el
//! árbol en ese momento sin esperar a la gracia ([`Stop::force`]).
//!
//! | Primera petición | Sale dentro de la gracia | Hubo que matarlo (se agotó la gracia o llegó un `kill`) |
//! |---|---|---|
//! | `cancel(grace)` | `Cancelled` | `Killed` |
//! | `wall_timeout` o `idle_timeout` | `Timeout(kind)` | `Timeout(kind)` |
//! | `kill()` o `max_total_bytes` | `Killed` | `Killed` |
//!
//! Un timeout se llama `Timeout` también cuando hizo falta matarlo (la causa es el plazo, no cómo acabó);
//! una cancelación que no llegó a buen fin dentro de la gracia es un `Killed`, porque se tuvo que matar.
//!
//! # Si sobreviven descendientes
//!
//! Que el hijo raíz salga no significa que haya acabado el árbol: puede dejar nietos con los pipes abiertos
//!. El supervisor los mata cuando se agota `kill_grace` tras la salida del raíz y, si había una
//! detención en marcha, **nunca más tarde de donde habría vencido su gracia** ([`orphan_deadline`]): quien
//! cancela con 1 s de gracia espera que a los 1 s no quede nada, no que quede lo que falte de `kill_grace`.

use std::future::pending;
use std::time::Duration;

use tokio::time::{Instant, sleep_until};

use crate::containment::Contained;
use crate::event::{ExitReason, TimeoutKind};
use crate::stdin::AbortOnDrop;
use crate::timeouts::deadline_after;

/// Quién empezó la detención de un proceso (la primera petición: las siguientes no la cambian).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Cause {
    /// [`ProcessHandle::cancel`](crate::ProcessHandle::cancel).
    Cancel,
    /// Se agotó un plazo de [`ProcessLimits`](crate::ProcessLimits).
    Timeout(TimeoutKind),
    /// [`ProcessHandle::kill`](crate::ProcessHandle::kill), soltar el handle o superar `max_total_bytes`.
    Kill,
}

/// Una detención en marcha: quién la pidió, cuándo se acaba su gracia y si ya hubo que matar el árbol.
#[derive(Debug)]
pub(crate) struct Stop {
    cause: Cause,
    /// Cuándo se agota la gracia y se mata el árbol.
    deadline: Instant,
    /// `true` cuando el árbol ya se mató sin esperar a que el hijo raíz saliera solo.
    forced: bool,
}

impl Stop {
    /// Una cancelación pedida en `now`, con `grace` para que el hijo raíz salga.
    pub(crate) fn cancel(grace: Duration, now: Instant) -> Self {
        Self::graceful(Cause::Cancel, grace, now)
    }

    /// Un timeout vencido en `now`: la gracia es la `kill_grace` de los límites.
    pub(crate) fn timeout(kind: TimeoutKind, grace: Duration, now: Instant) -> Self {
        Self::graceful(Cause::Timeout(kind), grace, now)
    }

    /// Una muerte inmediata, pedida en `now`: sin gracia.
    pub(crate) fn kill(now: Instant) -> Self {
        Self {
            cause: Cause::Kill,
            deadline: now,
            forced: true,
        }
    }

    fn graceful(cause: Cause, grace: Duration, now: Instant) -> Self {
        Self {
            cause,
            deadline: deadline_after(now, grace),
            forced: false,
        }
    }

    /// Quién empezó la detención.
    pub(crate) fn cause(&self) -> Cause {
        self.cause
    }

    /// `true` si el árbol ya se mató sin esperar a la gracia.
    pub(crate) fn is_forced(&self) -> bool {
        self.forced
    }

    /// Anota que el árbol se mató ahora, sin esperar a que se agote la gracia. No cambia la causa.
    pub(crate) fn force(&mut self) {
        self.forced = true;
    }

    /// Por qué terminó el proceso, sabiendo que el hijo raíz ya salió (véase la tabla del módulo).
    pub(crate) fn reason(&self) -> ExitReason {
        match self.cause {
            Cause::Kill => ExitReason::Killed,
            Cause::Timeout(kind) => ExitReason::Timeout(kind),
            Cause::Cancel if self.forced => ExitReason::Killed,
            Cause::Cancel => ExitReason::Cancelled,
        }
    }
}

/// Los dos primeros pasos de la secuencia: cierra el stdin y, en Unix, pide al grupo que termine con `SIGTERM`.
///
/// Cerrar el stdin **corta** la escritura, no la vacía: lo que estuviera en cola se pierde y un `write` en
/// curso con el pipe lleno (un hijo que no lee) no se queda esperando para siempre. Después, `write` devuelve
/// [`ProcessError::StdinClosed`](crate::ProcessError::StdinClosed).
pub(crate) fn begin(contained: &mut Contained, stdin_writer: &mut Option<AbortOnDrop>) {
    if stdin_writer.take().is_some() {
        tracing::debug!("cancel: the process stdin is closed");
    }
    if let Err(error) = contained.terminate_tree() {
        tracing::debug!(%error, "cancel: the process tree could not be asked to terminate (it probably exited already)");
    }
}

/// Espera a que se agote la gracia de `stop` y no termina nunca si no hay detención en marcha o si ya se mató
/// el árbol. Se puede cancelar y volver a crear sin perder nada: el plazo es el de la [`Stop`].
pub(crate) async fn grace_elapsed(stop: Option<&Stop>) {
    match stop {
        Some(stop) if !stop.forced => sleep_until(stop.deadline).await,
        _ => pending().await,
    }
}

/// Hasta cuándo se espera a los descendientes de un hijo raíz que salió en `now`: `kill_grace` más tarde y,
/// si había una detención en marcha cuya gracia no se había agotado, no más allá de donde esta vence.
pub(crate) fn orphan_deadline(now: Instant, kill_grace: Duration, stop: Option<&Stop>) -> Instant {
    let after_root = deadline_after(now, kill_grace);
    match stop {
        Some(stop) if !stop.forced => after_root.min(stop.deadline),
        _ => after_root,
    }
}

#[cfg(test)]
mod tests {
    use tokio::time::{sleep, timeout};

    use super::*;

    fn secs(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    #[tokio::test(start_paused = true)]
    async fn a_cancel_is_cancelled_if_the_root_leaves_on_time_and_killed_if_it_had_to_be_killed() {
        let mut stop = Stop::cancel(secs(5), Instant::now());
        assert_eq!(stop.reason(), ExitReason::Cancelled);
        assert!(!stop.is_forced());
        stop.force();
        assert!(stop.is_forced());
        assert_eq!(stop.reason(), ExitReason::Killed);
    }

    #[tokio::test(start_paused = true)]
    async fn a_timeout_keeps_its_kind_whether_or_not_the_process_had_to_be_killed() {
        for kind in [TimeoutKind::Wall, TimeoutKind::Idle] {
            let mut stop = Stop::timeout(kind, secs(5), Instant::now());
            assert_eq!(stop.reason(), ExitReason::Timeout(kind));
            stop.force();
            assert_eq!(stop.reason(), ExitReason::Timeout(kind));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_kill_is_killed_and_has_no_grace_to_wait_for() {
        let now = Instant::now();
        let stop = Stop::kill(now);
        assert_eq!(stop.reason(), ExitReason::Killed);
        assert_eq!(stop.cause(), Cause::Kill);
        assert!(stop.is_forced());
        // Ya está matado: no hay gracia que esperar.
        assert!(
            timeout(secs(1_000_000), grace_elapsed(Some(&stop)))
                .await
                .is_err()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_grace_runs_out_at_its_deadline() {
        let start = Instant::now();
        let stop = Stop::cancel(secs(5), start);
        grace_elapsed(Some(&stop)).await;
        let elapsed = start.elapsed();
        assert!(
            elapsed >= secs(5) && elapsed < secs(5) + Duration::from_millis(10),
            "{elapsed:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn without_a_stop_or_after_the_tree_was_killed_the_grace_never_runs_out() {
        assert!(timeout(secs(1_000_000), grace_elapsed(None)).await.is_err());
        let mut stop = Stop::cancel(secs(5), Instant::now());
        stop.force();
        assert!(
            timeout(secs(1_000_000), grace_elapsed(Some(&stop)))
                .await
                .is_err()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_grace_that_does_not_fit_in_an_instant_means_never() {
        let stop = Stop::cancel(Duration::MAX, Instant::now());
        assert!(
            timeout(secs(1_000_000), grace_elapsed(Some(&stop)))
                .await
                .is_err()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_orphans_are_awaited_for_kill_grace_but_not_past_the_grace_of_a_stop_in_progress() {
        let start = Instant::now();
        // Sin detención: kill_grace tras la salida del raíz.
        assert_eq!(orphan_deadline(start, secs(5), None), start + secs(5));
        // La gracia de la cancelación vence antes: manda ella.
        let stop = Stop::cancel(secs(2), start);
        assert_eq!(
            orphan_deadline(start, secs(5), Some(&stop)),
            start + secs(2)
        );
        // La gracia de la cancelación es más larga que kill_grace: manda kill_grace.
        let stop = Stop::cancel(secs(60), start);
        assert_eq!(
            orphan_deadline(start, secs(5), Some(&stop)),
            start + secs(5)
        );
        // Si el raíz salió un rato después de pedirse la cancelación, solo queda lo que falte de su gracia.
        let stop = Stop::cancel(secs(3), start);
        sleep(secs(2)).await;
        assert_eq!(
            orphan_deadline(Instant::now(), secs(5), Some(&stop)),
            start + secs(3)
        );
        // Con el árbol ya matado manda kill_grace (no queda nada que esperar, pero el plazo es el de siempre).
        let mut forced = Stop::cancel(secs(1), start);
        forced.force();
        assert_eq!(
            orphan_deadline(start, secs(5), Some(&forced)),
            start + secs(5)
        );
    }

    #[test]
    fn the_cause_is_the_one_of_the_first_request() {
        let now = Instant::now();
        let mut stop = Stop::timeout(TimeoutKind::Idle, secs(1), now);
        // Un `kill()` después adelanta el final pero no cambia la causa.
        stop.force();
        assert_eq!(stop.cause(), Cause::Timeout(TimeoutKind::Idle));
        assert_eq!(Stop::cancel(secs(1), now).cause(), Cause::Cancel);
    }
}
