//! `spawn` para [`IoMode::Pipes`](crate::IoMode::Pipes): lanza el hijo y crea las tareas que lo
//! supervisan.
//!
//! Por cada proceso hay hasta cuatro tareas de Tokio, además del propio hijo:
//!
//! ```text
//!             ┌────────────── lector de stdout ──┐
//!   hijo ─────┼────────────── lector de stderr ──┼──► canal de eventos ──► ProcessHandle::events()
//!             └─ stdin ◄── escritor ◄── StdinSender                  ▲
//!                                                                    │ Started, Exited
//!   ProcessHandle ──► canal de control ──► supervisor ───────────────┘
//! ```
//!
//! - Cada **lector** parte su pipe en líneas ([`framing`](crate::framing)) y las manda al canal de eventos.
//!   Si el canal está lleno espera, y con él el pipe y el proceso: la contrapresión llega hasta el hijo.
//! - El **escritor** ([`stdin`]) escribe en el stdin del hijo lo que mandan los `StdinSender`.
//! - El **supervisor** es el dueño del hijo y de su contención ([`Contained`]). Espera su salida, atiende las
//!   peticiones del handle, avisa a los lectores de que el hijo raíz salió, los recoge y, solo entonces,
//!   publica el resultado y emite [`ProcessEvent::Exited`]. Que lo emita él, y después de haber esperado a
//!   los lectores, es lo que garantiza que sea el último evento y que ninguna línea llegue después.
//!
//! # El árbol de procesos
//!
//! El hijo se lanza dentro de un Job Object (Windows) o de su propio grupo de procesos (Unix): véase
//! [`containment`]. El supervisor lo mata entero, hijos, nietos y huérfanos, en cinco
//! casos: [`ProcessHandle::kill`](crate::ProcessHandle::kill) (o soltar el handle), superar
//! `max_total_bytes`, agotarse la gracia de una cancelación o de un timeout con el hijo raíz todavía en
//! marcha, pasar `kill_grace` desde la salida del hijo raíz con descendientes todavía vivos, y al
//! terminar, para que nada del proceso siga corriendo cuando llega `Exited`. Los dos primeros valen también
//! con el hijo raíz ya fuera: `kill()` mata lo que quede de inmediato, sin esperar a la gracia.
//!
//! # Cancelación y timeouts
//!
//! Mientras el hijo raíz vive, el `select!` del supervisor atiende, además de su salida, las peticiones del
//! handle, el tope de bytes, los dos plazos ([`timeouts`]: `wall_timeout` e `idle_timeout`) y el final de la
//! gracia de una detención en marcha. Las detenciones con gracia (una [`cancel`](crate::ProcessHandle::cancel)
//! o un timeout) siguen la secuencia de [`cancel`](crate::cancel): cerrar el stdin, `SIGTERM` al grupo (Unix),
//! esperar la gracia y matar el árbol. La causa de la salida la fija la primera petición. Para el
//! `idle_timeout`, cada lector anota en un reloj compartido ([`Activity`]) los bytes que lee de su pipe y
//! los momentos en que espera al consumidor, que no cuentan como silencio.
//!
//! # Tras salir el hijo raíz
//!
//! Los lectores siguen hasta el final de sus pipes: lo que el proceso escribió antes de salir se
//! entrega entero, también si el consumidor va lento. Pero un descendiente puede mantener un pipe abierto
//! para siempre, así que cada lector se rinde cuando ha esperado a su pipe `kill_grace` **en total**
//! desde la salida del hijo raíz. Solo cuenta el tiempo que espera al pipe, no el que espera al consumidor
//! (un lector bloqueado en un canal lleno no está esperando a nadie que pueda cerrarlo), y por eso una
//! salida que no deja de llegar tampoco alarga la espera indefinidamente. A la vez, el supervisor espera
//! `kill_grace` (en tiempo real) y mata el árbol: los descendientes mueren, sus pipes se cierran solos y
//! el lector que seguía esperando ve el final del flujo.
//!
//! # Memoria
//!
//! Los canales son acotados: el canal de eventos admite [`EVENT_CHANNEL_CAPACITY`] eventos y cada uno
//! puede pesar hasta `max_line_bytes`. Un consumidor que se para del todo mientras el proceso escribe
//! líneas casi del tamaño máximo hace que se acumulen como mucho `EVENT_CHANNEL_CAPACITY + 2` de ellas
//! (una más por lector, que espera con la suya en la mano). Con las líneas normales, de pocos KiB, es
//! irrelevante.
//!
use std::io;
use std::pin::Pin;
use std::process::{ExitStatus, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use tokio::io::{AsyncRead, ReadBuf};
use tokio::process::Command;
use tokio::sync::mpsc::error::TrySendError;
use tokio::sync::{Notify, mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep_until};

use crate::cancel::{self, Stop};
use crate::containment::{self, Contained, LaunchError};
use crate::error::{ProcessError, Result};
use crate::event::{ExitInfo, ExitReason, ProcessEvent, Stream};
use crate::framing::{Frame, LineFramer};
use crate::handle::{Control, ProcessHandle};
use crate::spec::{ProcessSpec, StdinMode};
use crate::stdin::{self, AbortOnDrop};
use crate::timeouts::{Activity, Timeouts};

/// Cuántos eventos caben en el canal antes de que los lectores esperen. Acotado a propósito: un
/// consumidor lento frena al proceso en lugar de acumular memoria.
const EVENT_CHANNEL_CAPACITY: usize = 64;

/// Lanza el proceso y devuelve el handle. Es la implementación de [`spawn`](crate::spawn()).
pub(crate) async fn spawn(spec: ProcessSpec) -> Result<ProcessHandle> {
    if let crate::IoMode::Pty { cols, rows } = spec.io {
        return crate::pty::spawn(spec, cols, rows).await;
    }
    let program = spec.program.path().to_path_buf();
    let spawn_error = |source: io::Error| ProcessError::Spawn {
        program: program.clone(),
        source,
    };

    // Antes de lanzar nada: un shim sin resolver no admite saltos de línea en los argumentos.
    spec.program
        .check_args(&spec.args)
        .map_err(|rejected| spawn_error(io::Error::new(io::ErrorKind::InvalidInput, rejected)))?;

    // El `wall_timeout` y el `idle_timeout` cuentan desde aquí, también el tiempo que tarde en arrancar.
    let started = Instant::now();
    let mut contained = Contained::launch(build_command(&spec)).map_err(|error| match error {
        LaunchError::Spawn(source) => spawn_error(source),
        LaunchError::Containment(source) => ProcessError::Containment(source),
    })?;

    // Desde aquí, si algo falla (o si quien llama cancela el `spawn` en un `await`) se suelta `contained` y
    // con él muere el árbol entero: no queda nada a medias.
    let pid = contained.pid().ok_or_else(|| {
        spawn_error(io::Error::other(
            "the process ended before its pid was read",
        ))
    })?;
    let stdout = contained
        .take_stdout()
        .ok_or_else(|| spawn_error(missing_pipe("stdout")))?;
    let stderr = contained
        .take_stderr()
        .ok_or_else(|| spawn_error(missing_pipe("stderr")))?;
    let info = containment::identify(pid).await;

    let (events_tx, events_rx) = mpsc::channel(EVENT_CHANNEL_CAPACITY);
    // El canal está vacío y su receptor vive en `events_rx`: no puede fallar ni esperar. Así `Started`
    // es el primer evento sin que dependa de qué lector llegue antes.
    let _ = events_tx.send(ProcessEvent::Started { pid }).await;

    let budget = Arc::new(ByteBudget::new(spec.limits.max_total_bytes));
    let activity = Arc::new(Activity::new(started));
    let (root_exited_tx, root_exited_rx) = watch::channel(false);
    let stdout_reader = tokio::spawn(read_lines(Reading {
        stream: Stream::Stdout,
        max_line_bytes: spec.limits.max_line_bytes,
        kill_grace: spec.limits.kill_grace,
        events: events_tx.clone(),
        root_exited: root_exited_rx.clone(),
        budget: Arc::clone(&budget),
        activity: Arc::clone(&activity),
        pipe: stdout,
    }));
    let stderr_reader = tokio::spawn(read_lines(Reading {
        stream: Stream::Stderr,
        max_line_bytes: spec.limits.max_line_bytes,
        kill_grace: spec.limits.kill_grace,
        events: events_tx.clone(),
        root_exited: root_exited_rx,
        budget: Arc::clone(&budget),
        activity: Arc::clone(&activity),
        pipe: stderr,
    }));

    // `StdinMode::Null` deja el stdin del hijo sin pipe: no hay escritor ni sender.
    let (stdin_sender, stdin_writer) = match contained.take_stdin() {
        Some(pipe) => {
            let (sender, writer) = stdin::spawn_writer(pipe);
            (Some(sender), Some(writer))
        }
        None => (None, None),
    };

    let (control_tx, control_rx) = mpsc::unbounded_channel();
    let (exit_tx, exit_rx) = watch::channel(None);
    tokio::spawn(supervise(Supervised {
        contained,
        started,
        kill_grace: spec.limits.kill_grace,
        budget,
        timeouts: Timeouts::new(&spec.limits, started, activity),
        root_exited: root_exited_tx,
        readers: [stdout_reader, stderr_reader],
        stdin_writer,
        control: control_rx,
        events: events_tx,
        exit: exit_tx,
    }));

    Ok(ProcessHandle::new(
        pid,
        info,
        stdin_sender,
        events_rx,
        control_tx,
        exit_rx,
    ))
}

/// El comando de `spec`, listo para lanzar dentro de su contención: argv estructurado, entorno exactamente
/// el del spec y pipes. Nunca pasa por un shell.
fn build_command(spec: &ProcessSpec) -> Command {
    let mut command = Command::new(spec.program.path());
    if let Some(target) = spec.program.wsl() {
        // Un CLI de una distro de WSL: `wsl.exe -d … --cd … --exec <binario> <args>`; las variables
        // de Linux viajan por `WSLENV`.
        let launch = target.launch(&spec.cwd, &spec.args, &spec.env);
        command.args(launch.args).env_clear().envs(launch.env);
    } else {
        // Un shim de npm resuelto a `node.exe` + script: el script va antes de los argumentos.
        if let Some(script) = spec.program.script() {
            command.arg(script);
        }
        command.args(&spec.args).env_clear().envs(spec.env.iter());
    }
    command
        .current_dir(&spec.cwd)
        .stdin(match spec.stdin {
            StdinMode::Null => Stdio::null(),
            StdinMode::Piped => Stdio::piped(),
        })
        // El único modo de E/S es `IoMode::Pipes`.
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // La contención del árbol (y con ella `kill_on_drop`) la añade `Contained::launch`.
    command
}

/// El error de un pipe que `Stdio::piped()` debía haber creado y no está.
fn missing_pipe(name: &str) -> io::Error {
    io::Error::other(format!("the {name} pipe was not created"))
}

// ---------------------------------------------------------------------------------------------
// Lectores
// ---------------------------------------------------------------------------------------------

/// Lo que necesita un lector.
struct Reading<R> {
    stream: Stream,
    max_line_bytes: usize,
    /// El tiempo de pipe que se espera tras salir el hijo raíz.
    kill_grace: Duration,
    events: mpsc::Sender<ProcessEvent>,
    /// Pasa a `true` cuando el supervisor ve salir al hijo raíz.
    root_exited: watch::Receiver<bool>,
    budget: Arc<ByteBudget>,
    /// El reloj de actividad del `idle_timeout`: se anotan los bytes leídos y las esperas al consumidor.
    activity: Arc<Activity>,
    pipe: R,
}

/// Lee un pipe por líneas y las manda como eventos, hasta el final del flujo, hasta un error de lectura o
/// hasta que se agota la espera posterior a la salida del hijo raíz (véase la documentación del módulo).
///
/// Si el consumidor suelta el receptor, sigue leyendo y descartando: un pipe que nadie vacía
/// bloquearía al proceso, y el proceso sigue supervisado aunque nadie mire sus eventos.
async fn read_lines<R: AsyncRead + Unpin>(reading: Reading<R>) {
    let Reading {
        stream,
        max_line_bytes,
        kill_grace,
        events,
        mut root_exited,
        budget,
        activity,
        pipe,
    } = reading;
    // Los bytes se cuentan debajo del búfer del framer: también los de una línea que nunca termina.
    let mut framer = LineFramer::new(
        Counted::new(pipe, budget, Arc::clone(&activity)),
        max_line_bytes,
    );
    let mut consumer_alive = true;
    let mut root_gone = *root_exited.borrow();
    let mut pipe_time_left = kill_grace;
    loop {
        // Desde cuándo se espera al pipe contando para la gracia: desde que salió el hijo raíz.
        let mut counting_since = root_gone.then(Instant::now);
        let frame = loop {
            tokio::select! {
                biased;
                frame = framer.next_frame() => break frame,
                // Falla si el supervisor ya no está: el proceso también terminó.
                _ = root_exited.changed(), if !root_gone => {
                    root_gone = true;
                    counting_since = Some(Instant::now());
                }
                () = tokio::time::sleep(pipe_time_left), if root_gone => {
                    tracing::debug!(?stream, "the pipe stayed open after the process exited: giving up on it");
                    return;
                }
            }
        };
        if let Some(since) = counting_since {
            pipe_time_left = pipe_time_left.saturating_sub(since.elapsed());
        }
        match frame {
            Ok(Some(frame)) => {
                if consumer_alive && !deliver(&events, event_of(stream, frame), &activity).await {
                    consumer_alive = false;
                }
            }
            Ok(None) => return,
            Err(error) => {
                // Sin contenido: solo qué flujo y el error del sistema. El resto lo cuenta `Exited`.
                tracing::debug!(?stream, %error, "reading the process output failed: ending that stream");
                return;
            }
        }
    }
}

/// Entrega `event` al consumidor y dice si sigue ahí. Si el canal está lleno espera a que haya sitio, y
/// mientras espera el proceso no está callado: lo frena el consumidor, así que no cuenta como silencio para el
/// `idle_timeout` ([`Activity::stall`]).
async fn deliver(
    events: &mpsc::Sender<ProcessEvent>,
    event: ProcessEvent,
    activity: &Arc<Activity>,
) -> bool {
    match events.try_send(event) {
        Ok(()) => true,
        Err(TrySendError::Closed(_)) => false,
        Err(TrySendError::Full(event)) => {
            let _stalled = activity.stall();
            events.send(event).await.is_ok()
        }
    }
}

/// El evento de una línea (o de una línea descartada) de `stream`.
fn event_of(stream: Stream, frame: Frame) -> ProcessEvent {
    match (frame, stream) {
        (Frame::Line(line), Stream::Stdout) => ProcessEvent::Stdout(line),
        (Frame::Line(line), Stream::Stderr) => ProcessEvent::Stderr(line),
        (Frame::TooLong { bytes }, stream) => ProcessEvent::LineTooLong { stream, bytes },
    }
}

/// Los bytes leídos entre los dos flujos y el tope que no deben pasar ([`max_total_bytes`]).
///
/// [`max_total_bytes`]: crate::ProcessLimits::max_total_bytes
struct ByteBudget {
    limit: Option<u64>,
    read: AtomicU64,
    /// Avisa al supervisor de que se superó el tope. `notify_one` deja el aviso guardado si el
    /// supervisor aún no está esperándolo.
    exceeded: Notify,
}

impl ByteBudget {
    fn new(limit: Option<u64>) -> Self {
        Self {
            limit,
            read: AtomicU64::new(0),
            exceeded: Notify::new(),
        }
    }

    /// Anota `bytes` más leídos y avisa si ya se pasó el tope.
    fn record(&self, bytes: usize) {
        let bytes = bytes as u64;
        let total = self
            .read
            .fetch_add(bytes, Ordering::Relaxed)
            .saturating_add(bytes);
        if self.limit.is_some_and(|limit| total > limit) {
            self.exceeded.notify_one();
        }
    }
}

/// Un lector que anota en el [`ByteBudget`] lo que lee y, si lee algo, en el reloj de [`Activity`]. Va **debajo**
/// del búfer del framer: cuenta los bytes que salen del pipe, también los de una línea que nunca termina y que
/// el framer descarta (y que cuentan como actividad: el proceso está escribiendo).
struct Counted<R> {
    inner: R,
    budget: Arc<ByteBudget>,
    activity: Arc<Activity>,
}

impl<R> Counted<R> {
    fn new(inner: R, budget: Arc<ByteBudget>, activity: Arc<Activity>) -> Self {
        Self {
            inner,
            budget,
            activity,
        }
    }
}

impl<R: AsyncRead + Unpin> AsyncRead for Counted<R> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let before = buf.filled().len();
        let poll = Pin::new(&mut self.inner).poll_read(cx, buf);
        if matches!(poll, Poll::Ready(Ok(()))) {
            let read = buf.filled().len() - before;
            // El final del flujo (0 bytes) no es actividad.
            if read > 0 {
                self.budget.record(read);
                self.activity.touch();
            }
        }
        poll
    }
}

// ---------------------------------------------------------------------------------------------
// Supervisor
// ---------------------------------------------------------------------------------------------

/// Todo lo que necesita la tarea supervisora.
struct Supervised {
    /// El hijo raíz dentro de su contención. Mientras viva la tarea, no se suelta: soltarlo mata el árbol.
    contained: Contained,
    /// Cuándo se lanzó, para [`ExitInfo::duration`].
    started: Instant,
    /// Cuánto se espera, tras salir el hijo raíz, antes de matar lo que quede del árbol.
    kill_grace: Duration,
    budget: Arc<ByteBudget>,
    /// Los plazos de pared y de inactividad.
    timeouts: Timeouts,
    /// Avisa a los lectores de que el hijo raíz salió.
    root_exited: watch::Sender<bool>,
    /// Los lectores de stdout y de stderr.
    readers: [JoinHandle<()>; 2],
    /// El escritor de stdin, si lo hay. Se aborta al cancelar (primer paso de la secuencia) o al terminar.
    stdin_writer: Option<AbortOnDrop>,
    /// Las peticiones del [`ProcessHandle`].
    control: mpsc::UnboundedReceiver<Control>,
    /// El canal de eventos, para `Exited`.
    events: mpsc::Sender<ProcessEvent>,
    /// Donde se publica el resultado para [`ProcessHandle::wait`].
    exit: watch::Sender<Option<ExitInfo>>,
}

/// La tarea supervisora: dueña del hijo y de su árbol hasta que termina.
async fn supervise(supervised: Supervised) {
    let Supervised {
        mut contained,
        started,
        kill_grace,
        budget,
        timeouts,
        root_exited,
        readers,
        mut stdin_writer,
        mut control,
        events,
        exit,
    } = supervised;

    // 1. Hasta que sale el hijo raíz. Mientras tanto: las peticiones del handle (cancelar con gracia o matar),
    // el tope de bytes, los plazos y el final de la gracia de una detención en marcha. La causa de la salida
    // es la de la primera petición que llegue (véase `cancel`): las siguientes no la cambian, aunque `kill()`
    // y el tope de bytes sí adelantan el final.
    let mut control_open = true;
    let mut stop: Option<Stop> = None;
    let status = loop {
        let forced = stop.as_ref().is_some_and(Stop::is_forced);
        tokio::select! {
            biased;
            status = contained.wait_root() => break status,
            request = control.recv(), if control_open => match request {
                Some(Control::Kill) => stop_now(&mut stop, &mut contained, "kill() was called"),
                Some(Control::Cancel { grace }) => start_stop(
                    &mut stop,
                    Stop::cancel(grace, Instant::now()),
                    &mut contained,
                    &mut stdin_writer,
                ),
                None => control_open = false,
            },
            () = budget.exceeded.notified(), if !forced && budget.limit.is_some() => {
                stop_now(&mut stop, &mut contained, "the process exceeded max_total_bytes");
            }
            kind = timeouts.expired(), if stop.is_none() => start_stop(
                &mut stop,
                Stop::timeout(kind, kill_grace, Instant::now()),
                &mut contained,
                &mut stdin_writer,
            ),
            () = cancel::grace_elapsed(stop.as_ref()) => {
                stop_now(&mut stop, &mut contained, "the grace of the stop ran out");
            }
        }
    };
    let duration = started.elapsed();
    let (code, signal) = match &status {
        Ok(status) => code_and_signal(status),
        Err(error) => {
            tracing::warn!(%error, "waiting for the process failed");
            (None, None)
        }
    };
    // En Windows el hijo raíz de un árbol matado sale con el código 1 (`TerminateJobObject`): no es un fallo del
    // agente, y lo que lo dice es la causa, no el código.
    let reason = match (&stop, &status) {
        (_, Err(_)) => ExitReason::Killed,
        (Some(stop), Ok(_)) => stop.reason(),
        (None, Ok(_)) => ExitReason::Normal,
    };

    // 2. El hijo raíz ya no existe, pero puede quedar un árbol de descendientes: los lectores vacían lo que
    // queda en los pipes y cada uno se rinde por su cuenta si un descendiente se los deja abiertos (véase la
    // documentación del módulo). Aquí se espera a que acaben, así que tras `Exited` no puede llegar ninguna
    // línea, y se mata lo que quede del árbol: ya con `kill()`, con el tope de bytes o con la gracia (la de
    // `kill_grace` o, si había una detención en marcha, la que le quedara), la primera que llegue. La causa de
    // la salida ya no cambia: la decidió la del hijo raíz.
    root_exited.send_replace(true);
    let readers_done = async move {
        for reader in readers {
            // Un lector que entra en pánico solo deja de entregar: no impide emitir `Exited`.
            let _ = reader.await;
        }
    };
    tokio::pin!(readers_done);
    let grace = sleep_until(cancel::orphan_deadline(
        Instant::now(),
        kill_grace,
        stop.as_ref(),
    ));
    tokio::pin!(grace);
    // Si el árbol se mató mientras vivía el hijo raíz, no queda nada que matar.
    let mut tree_dead = stop.as_ref().is_some_and(Stop::is_forced);
    loop {
        tokio::select! {
            biased;
            () = &mut readers_done => break,
            request = control.recv(), if control_open => match request {
                Some(Control::Kill) if !tree_dead => {
                    tree_dead = true;
                    kill_tree(&mut contained, "kill() was called after the root process exited");
                }
                // Con el hijo raíz fuera no hay turno que cancelar, y la espera a los descendientes ya está
                // acotada por `kill_grace` (y por la gracia de la detención en marcha, si la había).
                Some(Control::Cancel { .. }) => {
                    tracing::debug!("cancel() after the root process exited: nothing to cancel");
                }
                Some(_) => {}
                None => control_open = false,
            },
            () = budget.exceeded.notified(), if !tree_dead && budget.limit.is_some() => {
                tree_dead = true;
                kill_tree(&mut contained, "the descendants exceeded max_total_bytes");
            }
            () = &mut grace, if !tree_dead => {
                tree_dead = true;
                kill_tree(&mut contained, "descendants outlived the root process by kill_grace");
            }
        }
    }
    // Los pipes ya están cerrados o se desistió de ellos. Lo que quede del árbol (un descendiente que no
    // escribía, o que escribía a otra parte) muere antes de publicar el resultado: cuando `wait()` vuelve,
    // nada de este proceso sigue corriendo. Con el árbol ya vacío el error no importa. Soltarlo cierra el Job.
    if !tree_dead {
        let _ = contained.kill_tree();
    }
    drop(contained);

    // 3. El resultado. Se publica antes de emitir `Exited`, de modo que `wait()` no depende de que el
    // consumidor vacíe el canal; y se emite al final, con todos los lectores ya terminados.
    drop(stdin_writer);
    let info = ExitInfo {
        code,
        signal,
        reason,
        duration,
    };
    exit.send_replace(Some(info.clone()));
    // Si el consumidor soltó el receptor no hay a quién entregárselo, y `wait()` ya lo tiene.
    let _ = events.send(ProcessEvent::Exited(info)).await;
}

/// Empieza una detención con gracia (una cancelación o un timeout): cierra el stdin, pide al grupo que termine
/// (Unix) y deja anotada `request` con su gracia. Si ya había una en marcha cuenta la primera y esta se ignora.
fn start_stop(
    stop: &mut Option<Stop>,
    request: Stop,
    contained: &mut Contained,
    stdin_writer: &mut Option<AbortOnDrop>,
) {
    if let Some(current) = stop {
        tracing::debug!(cause = ?current.cause(), "a stop is already in progress: the first request counts");
        return;
    }
    tracing::debug!(cause = ?request.cause(), "stopping the process: closing its stdin and asking it to terminate");
    cancel::begin(contained, stdin_writer);
    *stop = Some(request);
}

/// Mata el árbol ahora, sin esperar a la gracia. No cambia la causa de una detención ya empezada: solo
/// anota que hubo que matarlo. Si ya se mató, no hace nada.
fn stop_now(stop: &mut Option<Stop>, contained: &mut Contained, why: &str) {
    match stop.as_mut() {
        Some(current) if current.is_forced() => return,
        Some(current) => current.force(),
        None => *stop = Some(Stop::kill(Instant::now())),
    }
    kill_tree(contained, why);
}

/// Pide la muerte del árbol entero, `why` incluido en el log. Que falle (ya había muerto) no importa:
/// `wait` lo dirá.
fn kill_tree(contained: &mut Contained, why: &str) {
    tracing::debug!(why, "killing the process tree");
    if let Err(error) = contained.kill_tree() {
        tracing::debug!(%error, "the process tree could not be killed (it probably exited already)");
    }
}

/// El código de salida y, en Unix, la señal que mató al proceso.
fn code_and_signal(status: &ExitStatus) -> (Option<i32>, Option<i32>) {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        (status.code(), status.signal())
    }
    #[cfg(not(unix))]
    {
        (status.code(), None)
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    use tokio::io::AsyncWriteExt;

    use super::*;
    use crate::spec::{EnvSpec, Executable};

    fn node_script_spec() -> ProcessSpec {
        let program = Executable::from_validated_node_script(
            PathBuf::from("/tools/node"),
            PathBuf::from("/tools/cli.js"),
        );
        let mut spec = ProcessSpec::new(program, "/work").args(["--flag", "value"]);
        spec.env = EnvSpec::empty().set("ONE", "1");
        spec
    }

    fn args_of(command: &Command) -> Vec<OsString> {
        command.as_std().get_args().map(OsString::from).collect()
    }

    #[test]
    fn a_node_script_goes_before_the_arguments_of_the_spec() {
        let command = build_command(&node_script_spec());
        assert_eq!(command.as_std().get_program(), Path::new("/tools/node"));
        assert_eq!(args_of(&command), ["/tools/cli.js", "--flag", "value"]);
    }

    #[test]
    fn a_native_executable_gets_exactly_the_arguments_of_the_spec() {
        let program = Executable::from_validated(
            PathBuf::from("/tools/agent"),
            crate::ExecutableKind::Native,
        );
        let spec = ProcessSpec::new(program, "/work").args(["a b", "&& calc", "$(x)"]);
        // Cada argumento es un valor propio: nada se junta, se parte ni se interpreta.
        assert_eq!(args_of(&build_command(&spec)), ["a b", "&& calc", "$(x)"]);
    }

    #[test]
    fn the_command_uses_the_cwd_and_only_the_env_of_the_spec() {
        let command = build_command(&node_script_spec());
        assert_eq!(command.as_std().get_current_dir(), Some(Path::new("/work")));
        let envs: Vec<_> = command.as_std().get_envs().collect();
        assert_eq!(envs.len(), 1);
        assert_eq!(envs[0].0, "ONE");
        assert_eq!(envs[0].1, Some(std::ffi::OsStr::new("1")));
    }

    #[test]
    fn a_wsl_executable_is_launched_through_wsl_exe_with_exec_and_wslenv() {
        // Cualquier archivo existente hace de `wsl.exe`: aquí solo se arma el comando.
        let wsl_exe = std::env::current_exe().expect("the test executable");
        let program = Executable::resolve_wsl_with(
            wsl_exe.clone(),
            "Ubuntu",
            "/home/ana/.local/bin/claude",
            Some("/home/ana/.local/bin:/usr/bin"),
        )
        .expect("a WSL executable");
        let mut spec = ProcessSpec::new(program, r"D:\Mis proyectos\repo").args(["-p", "a b"]);
        spec.env = EnvSpec::empty()
            .set("SystemRoot", r"C:\Windows")
            .set("NO_COLOR", "1");

        let command = build_command(&spec);
        assert_eq!(command.as_std().get_program(), wsl_exe.as_os_str());
        assert_eq!(
            args_of(&command),
            [
                "-d",
                "Ubuntu",
                "--cd",
                r"D:\Mis proyectos\repo",
                "--exec",
                "env",
                "PATH=/home/ana/.local/bin:/usr/bin",
                "/home/ana/.local/bin/claude",
                "-p",
                "a b",
            ]
        );
        // `wsl.exe` también se lanza en el directorio del workspace.
        assert_eq!(
            command.as_std().get_current_dir(),
            Some(Path::new(r"D:\Mis proyectos\repo"))
        );
        let envs: std::collections::BTreeMap<_, _> = command
            .as_std()
            .get_envs()
            .map(|(name, value)| (name.to_owned(), value.map(std::ffi::OsStr::to_owned)))
            .collect();
        assert_eq!(
            envs.keys()
                .map(|name| name.to_string_lossy())
                .collect::<Vec<_>>(),
            ["NO_COLOR", "SystemRoot", "WSLENV"]
        );
        assert_eq!(
            envs[std::ffi::OsStr::new("WSLENV")].as_deref(),
            Some(std::ffi::OsStr::new("NO_COLOR"))
        );
    }

    #[test]
    fn a_line_and_a_discarded_line_become_the_events_of_their_stream() {
        use crate::event::Line;
        assert_eq!(
            event_of(Stream::Stdout, Frame::Line(Line::new("a"))),
            ProcessEvent::Stdout(Line::new("a"))
        );
        assert_eq!(
            event_of(Stream::Stderr, Frame::Line(Line::new("b"))),
            ProcessEvent::Stderr(Line::new("b"))
        );
        assert_eq!(
            event_of(Stream::Stderr, Frame::TooLong { bytes: 7 }),
            ProcessEvent::LineTooLong {
                stream: Stream::Stderr,
                bytes: 7
            }
        );
    }

    #[tokio::test]
    async fn the_budget_notifies_only_past_its_limit_and_counts_every_stream() {
        let budget = Arc::new(ByteBudget::new(Some(10)));
        budget.record(6);
        budget.record(4);
        let quiet = tokio::time::timeout(Duration::from_millis(50), budget.exceeded.notified());
        assert!(quiet.await.is_err(), "10 of 10 bytes is not over the limit");
        budget.record(1);
        tokio::time::timeout(Duration::from_secs(5), budget.exceeded.notified())
            .await
            .expect("11 of 10 bytes is over the limit");
    }

    #[tokio::test]
    async fn a_budget_without_a_limit_never_notifies() {
        let budget = Arc::new(ByteBudget::new(None));
        budget.record(usize::MAX / 2);
        let quiet = tokio::time::timeout(Duration::from_millis(50), budget.exceeded.notified());
        assert!(quiet.await.is_err());
    }

    #[tokio::test]
    async fn counted_reads_are_recorded_in_the_budget() {
        use tokio::io::AsyncReadExt;
        let budget = Arc::new(ByteBudget::new(None));
        let activity = Arc::new(Activity::new(Instant::now()));
        let mut counted = Counted::new(&b"hello world"[..], Arc::clone(&budget), activity);
        let mut out = Vec::new();
        counted.read_to_end(&mut out).await.expect("read");
        assert_eq!(out, b"hello world");
        assert_eq!(budget.read.load(Ordering::Relaxed), 11);
    }

    #[tokio::test(start_paused = true)]
    async fn every_byte_read_is_activity_and_the_end_of_the_stream_is_not() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let origin = Instant::now();
        let activity = Arc::new(Activity::new(origin));
        let (mut writer, pipe) = tokio::io::duplex(64);
        let mut counted =
            Counted::new(pipe, Arc::new(ByteBudget::new(None)), Arc::clone(&activity));
        assert_eq!(activity.last_activity(), origin, "nothing was read yet");

        tokio::time::sleep(Duration::from_secs(5)).await;
        writer.write_all(b"x").await.expect("write");
        let mut byte = [0_u8; 1];
        counted.read_exact(&mut byte).await.expect("read one byte");
        assert_eq!(activity.last_activity(), origin + Duration::from_secs(5));

        // El final del flujo no es actividad.
        tokio::time::sleep(Duration::from_secs(5)).await;
        drop(writer);
        assert_eq!(counted.read(&mut byte).await.expect("read the end"), 0);
        assert_eq!(activity.last_activity(), origin + Duration::from_secs(5));
    }

    /// Los extremos de un lector de prueba.
    struct TestReader {
        events: mpsc::Receiver<ProcessEvent>,
        root_exited: watch::Sender<bool>,
        activity: Arc<Activity>,
        task: JoinHandle<()>,
    }

    /// Lanza `read_lines` sobre `pipe`, con un canal de eventos de `capacity` y la espera `kill_grace`.
    /// `root_exited` es el valor inicial del aviso de que salió el hijo raíz.
    fn start_reader<R: AsyncRead + Unpin + Send + 'static>(
        pipe: R,
        capacity: usize,
        kill_grace: Duration,
        root_exited: bool,
    ) -> TestReader {
        let (events_tx, events) = mpsc::channel(capacity);
        let (root_exited_tx, root_exited_rx) = watch::channel(root_exited);
        let activity = Arc::new(Activity::new(Instant::now()));
        let task = tokio::spawn(read_lines(Reading {
            stream: Stream::Stdout,
            max_line_bytes: 100,
            kill_grace,
            events: events_tx,
            root_exited: root_exited_rx,
            budget: Arc::new(ByteBudget::new(None)),
            activity: Arc::clone(&activity),
            pipe,
        }));
        TestReader {
            events,
            root_exited: root_exited_tx,
            activity,
            task,
        }
    }

    fn stdout_line(text: &str) -> ProcessEvent {
        ProcessEvent::Stdout(crate::event::Line::new(text))
    }

    async fn finishes_within(task: &mut JoinHandle<()>, limit: Duration) -> bool {
        tokio::time::timeout(limit, task).await.is_ok()
    }

    #[tokio::test]
    async fn a_failing_pipe_ends_its_reader_after_the_lines_it_gave() {
        struct Broken(Vec<u8>);
        impl AsyncRead for Broken {
            fn poll_read(
                mut self: Pin<&mut Self>,
                _cx: &mut Context<'_>,
                buf: &mut ReadBuf<'_>,
            ) -> Poll<io::Result<()>> {
                if self.0.is_empty() {
                    return Poll::Ready(Err(io::Error::other("broken pipe")));
                }
                let data = std::mem::take(&mut self.0);
                buf.put_slice(&data);
                Poll::Ready(Ok(()))
            }
        }
        let mut reader = start_reader(
            Broken(b"first\nsecond\npart".to_vec()),
            8,
            Duration::from_secs(5),
            false,
        );
        let mut seen = Vec::new();
        while let Some(event) = reader.events.recv().await {
            seen.push(event);
        }
        assert_eq!(seen, [stdout_line("first"), stdout_line("second")]);
        assert!(finishes_within(&mut reader.task, Duration::from_secs(5)).await);
    }

    #[tokio::test]
    async fn a_reader_keeps_draining_after_the_consumer_goes_away() {
        let reader = start_reader(&b"a\nb\nc\n"[..], 1, Duration::from_secs(5), false);
        let TestReader {
            events, mut task, ..
        } = reader;
        drop(events);
        // Sin consumidor, el lector tiene que llegar igualmente al final del pipe (si se parara en el
        // primer envío fallido, un proceso con la salida sin vaciar acabaría bloqueado).
        assert!(finishes_within(&mut task, Duration::from_secs(5)).await);
    }

    #[tokio::test]
    async fn an_open_pipe_is_awaited_while_the_root_lives_and_dropped_after_the_grace_once_it_exits()
     {
        let (mut descendant, pipe) = tokio::io::duplex(1024);
        let grace = Duration::from_millis(200);
        let mut reader = start_reader(pipe, 8, grace, false);

        descendant.write_all(b"one\n").await.expect("write");
        assert_eq!(reader.events.recv().await, Some(stdout_line("one")));
        // Con el hijo raíz vivo no hay plazo, por largo que sea el silencio.
        assert!(!finishes_within(&mut reader.task, grace * 3).await);

        // Sale el hijo raíz y el descendiente sigue con el pipe abierto: el lector se rinde tras la gracia.
        let exited_at = Instant::now();
        reader.root_exited.send_replace(true);
        assert!(finishes_within(&mut reader.task, Duration::from_secs(10)).await);
        assert!(
            exited_at.elapsed() >= grace / 2,
            "gave up after only {:?}",
            exited_at.elapsed()
        );
        drop(descendant);
    }

    #[tokio::test]
    async fn a_reader_still_delivers_what_arrives_within_the_grace() {
        let (mut descendant, pipe) = tokio::io::duplex(1024);
        let mut reader = start_reader(pipe, 8, Duration::from_secs(10), true);
        descendant
            .write_all(b"late but in time\n")
            .await
            .expect("write");
        assert_eq!(
            reader.events.recv().await,
            Some(stdout_line("late but in time"))
        );
        drop(descendant); // el descendiente cierra el pipe: fin normal, sin esperar a la gracia
        assert!(finishes_within(&mut reader.task, Duration::from_secs(5)).await);
    }

    #[tokio::test]
    async fn a_slow_consumer_after_the_root_exit_does_not_lose_lines_to_the_grace() {
        // La gracia (50 ms) es mucho menor que lo que tarda el consumidor (400 ms): la espera al consumidor
        // no es espera a un pipe y no cuenta.
        let mut reader = start_reader(&b"a\nb\nc\nd\n"[..], 1, Duration::from_millis(50), true);
        tokio::time::sleep(Duration::from_millis(400)).await;
        let mut seen = Vec::new();
        while let Some(event) = reader.events.recv().await {
            seen.push(event);
        }
        assert_eq!(
            seen,
            [
                stdout_line("a"),
                stdout_line("b"),
                stdout_line("c"),
                stdout_line("d")
            ]
        );
        assert!(finishes_within(&mut reader.task, Duration::from_secs(5)).await);
    }

    #[tokio::test]
    async fn a_pipe_that_keeps_trickling_does_not_extend_the_grace_forever() {
        let (mut descendant, pipe) = tokio::io::duplex(1024);
        let writer = tokio::spawn(async move {
            while descendant.write_all(b"x\n").await.is_ok() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        let mut reader = start_reader(pipe, 8, Duration::from_millis(300), true);
        let mut delivered = 0_usize;
        let mut done = false;
        let consumer = async {
            while let Some(_event) = reader.events.recv().await {
                delivered += 1;
            }
            done = true;
        };
        let finished = tokio::time::timeout(Duration::from_secs(10), consumer).await;
        writer.abort();
        assert!(finished.is_ok() && done, "the reader never gave up");
        // Unas 15 líneas caben en 300 ms de espera al pipe a una cada 20 ms.
        assert!((3..60).contains(&delivered), "{delivered} lines");
    }

    #[tokio::test(start_paused = true)]
    async fn a_reader_blocked_on_a_full_channel_is_waiting_for_the_consumer_not_idle() {
        // Un canal de un solo hueco y tres líneas: la primera cabe y con la segunda el lector espera.
        let mut reader = start_reader(&b"a\nb\nc\n"[..], 1, Duration::from_secs(5), false);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(reader.activity.is_stalled());
        let mut delivered = 0;
        while reader.events.recv().await.is_some() {
            delivered += 1;
        }
        assert_eq!(delivered, 3);
        assert!(!reader.activity.is_stalled());
    }

    #[tokio::test]
    async fn a_reader_whose_supervisor_vanished_gives_up_after_the_grace() {
        let (_descendant, pipe) = tokio::io::duplex(1024);
        let TestReader {
            root_exited,
            mut task,
            ..
        } = start_reader(pipe, 8, Duration::from_millis(100), false);
        drop(root_exited); // sin avisar: el supervisor desapareció
        assert!(finishes_within(&mut task, Duration::from_secs(10)).await);
    }
}
