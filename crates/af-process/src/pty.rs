//! Transporte PTY: hilos con IO no bloqueante, canales acotados y árbol contenido.

use std::io::{self, Read, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use tokio::sync::{mpsc, oneshot, watch};

use crate::containment::{self, ContainmentInfo};
use crate::handle::{Control, ProcessHandle, StdinMsg, StdinSender};
use crate::{
    ExecutableKind, ExitInfo, ExitReason, ProcessError, ProcessEvent, ProcessSpec, PtyChunk,
    Result, StdinMode, TimeoutKind,
};

#[cfg(windows)]
mod conpty_loader;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;
#[cfg(unix)]
use unix::Terminal;
#[cfg(windows)]
use windows::Terminal;

const CHUNK: usize = 64 * 1024;
const CAPACITY: usize = 64;
const POLL: Duration = Duration::from_millis(5);

#[derive(Debug)]
pub(crate) struct Resize {
    pub cols: u16,
    pub rows: u16,
    pub reply: oneshot::Sender<Result<()>>,
}

pub(crate) fn validate_size(cols: u16, rows: u16) -> Result<()> {
    if cols == 0 || rows == 0 || cols > i16::MAX as u16 || rows > i16::MAX as u16 {
        Err(ProcessError::InvalidPtySize)
    } else {
        Ok(())
    }
}

/// Fuente de ConPTY resuelta para este proceso (`bundled` o `system`).
#[cfg(windows)]
pub(crate) fn conpty_source() -> &'static str {
    conpty_loader::api().source.as_str()
}

/// Si el runtime desaparece, el hilo debe matar el árbol y cerrar el terminal.
struct RuntimeGuard(Arc<AtomicBool>);
impl Drop for RuntimeGuard {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

pub(crate) async fn spawn(spec: ProcessSpec, cols: u16, rows: u16) -> Result<ProcessHandle> {
    validate_size(cols, rows)?;
    // Un shim no resuelto requiere un mecanismo distinto; no degradar a shell.
    if matches!(spec.program.kind(), ExecutableKind::ShimOnly) {
        return Err(ProcessError::Pty(io::Error::new(
            io::ErrorKind::Unsupported,
            "PTY requires a native executable or a resolved NodeScript",
        )));
    }
    spec.program
        .check_args(&spec.args)
        .map_err(|_| ProcessError::Spawn {
            program: spec.program.path().to_owned(),
            source: io::Error::new(io::ErrorKind::InvalidInput, "invalid executable arguments"),
        })?;
    let started = Instant::now();
    let (boot, ready) = oneshot::channel();
    let (finished, mut completion) = watch::channel(false);
    let gone = Arc::new(AtomicBool::new(false));
    let guard = RuntimeGuard(Arc::clone(&gone));
    // Crear la guarda antes de spawn, también si la tarea nunca llega a ser sondeada.
    let runtime_guard = tokio::spawn(async move {
        let _guard = guard;
        let _ = completion.wait_for(|done| *done).await;
    });
    let runtime = tokio::runtime::Handle::current();
    let thread = thread::Builder::new().name("af-pty".into()).spawn(move || {
        let result = Terminal::launch(&spec, cols, rows);
        match result {
            Ok(terminal) => run(terminal, spec, boot, gone, runtime, started),
            Err(error) => {
                let _ = boot.send(Err(error));
            }
        }
        finished.send_replace(true);
    });
    if let Err(error) = thread {
        runtime_guard.abort();
        return Err(ProcessError::Pty(error));
    }
    ready.await.map_err(|_| ProcessError::PtyClosed)?
}

/// Estado de una detención; la primera causa prevalece y kill adelanta su final.
struct Stop {
    reason: ExitReason,
    deadline: Instant,
    forced: bool,
}
impl Stop {
    fn timeout(kind: TimeoutKind, now: Instant, grace: Duration) -> Self {
        Self {
            reason: ExitReason::Timeout(kind),
            deadline: deadline(now, grace).unwrap_or_else(|| now + Duration::from_secs(946080000)),
            forced: false,
        }
    }
    fn force(&mut self) {
        if self.reason == ExitReason::Cancelled {
            self.reason = ExitReason::Killed;
        }
        self.forced = true;
    }
}
fn deadline(start: Instant, duration: Duration) -> Option<Instant> {
    start.checked_add(duration)
}
fn due(deadline: Option<Instant>, now: Instant) -> bool {
    deadline.is_some_and(|end| now >= end)
}

struct InputThread {
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
}
impl InputThread {
    fn close(&self) {
        self.stop.store(true, Ordering::Release);
    }
    fn join(&mut self) {
        self.close();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}
impl Drop for InputThread {
    fn drop(&mut self) {
        self.join();
    }
}

fn input_thread(
    mut writer: impl Write + Send + 'static,
    mut rx: mpsc::Receiver<StdinMsg>,
) -> io::Result<InputThread> {
    let stop = Arc::new(AtomicBool::new(false));
    let quitting = Arc::clone(&stop);
    let thread = thread::Builder::new()
        .name("af-pty-input".into())
        .spawn(move || {
            while !quitting.load(Ordering::Acquire) {
                match rx.try_recv() {
                    Ok(StdinMsg::Write(bytes)) => {
                        let mut rest = bytes.as_slice();
                        while !rest.is_empty() && !quitting.load(Ordering::Acquire) {
                            match writer.write(&rest[..rest.len().min(CHUNK)]) {
                                Ok(0) => return,
                                Ok(count) => rest = &rest[count..],
                                Err(error)
                                    if matches!(
                                        error.kind(),
                                        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                                    ) =>
                                {
                                    thread::sleep(POLL)
                                }
                                Err(_) => return,
                            }
                        }
                    }
                    Ok(StdinMsg::Close) | Err(mpsc::error::TryRecvError::Disconnected) => return,
                    Err(mpsc::error::TryRecvError::Empty) => thread::sleep(POLL),
                }
            }
        })?;
    Ok(InputThread {
        stop,
        thread: Some(thread),
    })
}

fn run(
    mut terminal: Terminal,
    spec: ProcessSpec,
    boot: oneshot::Sender<Result<ProcessHandle>>,
    gone: Arc<AtomicBool>,
    runtime: tokio::runtime::Handle,
    started: Instant,
) {
    let pid = terminal.pid();
    let identity = containment::os_identity(pid);
    let info = ContainmentInfo {
        pid,
        name: identity.as_ref().map(|(name, _)| name.clone()),
        os_start_time: identity.map(|(_, time)| time),
        job_or_pgid: if cfg!(unix) { Some(pid) } else { None },
    };
    let (events, receiver) = mpsc::channel(CAPACITY);
    let _ = events.try_send(ProcessEvent::Started { pid });
    let (control, mut requests) = mpsc::unbounded_channel();
    let (resize, mut sizes) = mpsc::channel::<Resize>(CAPACITY);
    let (exit, result) = watch::channel(None);
    let (stdin, mut writer) = if spec.stdin == StdinMode::Piped {
        let (sender, receiver) = mpsc::channel(CAPACITY);
        match terminal
            .take_writer()
            .and_then(|writer| input_thread(writer, receiver))
        {
            Ok(writer) => (
                Some(StdinSender::for_pty(sender, Arc::clone(&writer.stop))),
                Some(writer),
            ),
            Err(error) => {
                let _ = boot.send(Err(ProcessError::Pty(error)));
                return;
            }
        }
    } else {
        // Null no expone entrada. Mantener extremo hasta teardown evita EOF sintético.
        (None, None)
    };
    let handle = ProcessHandle::new(pid, info, stdin, receiver, control, result).with_pty(resize);
    if boot.send(Ok(handle)).is_err() {
        return;
    }

    let mut stop: Option<Stop> = None;
    let mut root: Option<ExitInfo> = None;
    let mut orphan_deadline = None;
    let mut last = started;
    let mut total = 0u64;
    let mut pending = None;
    let mut closing = false;
    let mut eof = false;
    let mut buffer = vec![0; CHUNK];
    loop {
        let now = Instant::now();
        // Salida del raíz primero: un kill posterior no cambia su causa.
        if root.is_none() {
            match terminal.try_wait() {
                Ok(Some((code, signal))) => {
                    root = Some(ExitInfo {
                        code,
                        signal,
                        reason: stop.as_ref().map_or(ExitReason::Normal, |stop| stop.reason),
                        duration: started.elapsed(),
                    });
                    orphan_deadline = deadline(now, spec.limits.kill_grace);
                    if let Some(stop) = &stop {
                        orphan_deadline = Some(
                            orphan_deadline.map_or(stop.deadline, |end| end.min(stop.deadline)),
                        );
                    }
                    if let Some(writer) = &writer {
                        writer.close();
                    }
                }
                Err(_) => {
                    terminal.kill_tree();
                    root = Some(ExitInfo {
                        code: None,
                        signal: None,
                        reason: ExitReason::Killed,
                        duration: started.elapsed(),
                    });
                    orphan_deadline = Some(now);
                }
                Ok(None) => {}
            }
        }
        // Acotar trabajo de control por vuelta para no privar al IO/timeout.
        for _ in 0..CAPACITY {
            let request = match requests.try_recv() {
                Ok(request) => request,
                Err(mpsc::error::TryRecvError::Disconnected) => {
                    gone.store(true, Ordering::Release);
                    break;
                }
                Err(mpsc::error::TryRecvError::Empty) => break,
            };
            match request {
                Control::Kill => {
                    terminal.kill_tree();
                    if root.is_none() {
                        let stopping = stop.get_or_insert(Stop {
                            reason: ExitReason::Killed,
                            deadline: now,
                            forced: true,
                        });
                        stopping.force();
                    } else {
                        orphan_deadline = Some(now);
                    }
                    if let Some(writer) = &writer {
                        writer.close();
                    }
                }
                Control::Cancel { grace } if root.is_none() && stop.is_none() => {
                    stop = Some(Stop {
                        reason: ExitReason::Cancelled,
                        deadline: deadline(now, grace)
                            .unwrap_or_else(|| now + Duration::from_secs(946080000)),
                        forced: false,
                    });
                    if let Some(writer) = &writer {
                        writer.close();
                    }
                    terminal.terminate_tree();
                }
                Control::Cancel { .. } => {}
            }
        }
        if gone.load(Ordering::Acquire) {
            terminal.kill_tree();
            if root.is_none() {
                stop.get_or_insert(Stop {
                    reason: ExitReason::Killed,
                    deadline: now,
                    forced: true,
                })
                .force();
            } else {
                orphan_deadline = Some(now);
            }
            if let Some(writer) = &writer {
                writer.close();
            }
        }
        if !terminal.resizing()
            && let Ok(size) = sizes.try_recv()
        {
            if root.is_some() || closing {
                let _ = size.reply.send(Err(ProcessError::PtyClosed));
            } else {
                terminal.resize(size);
            }
        }
        if root.is_none()
            && stop.is_none()
            && due(
                spec.limits
                    .wall_timeout
                    .and_then(|duration| deadline(started, duration)),
                now,
            )
        {
            stop = Some(Stop::timeout(
                TimeoutKind::Wall,
                now,
                spec.limits.kill_grace,
            ));
            if let Some(writer) = &writer {
                writer.close();
            }
            terminal.terminate_tree();
        }
        if let Some(stop) = &mut stop
            && root.is_none()
            && !stop.forced
            && now >= stop.deadline
        {
            stop.force();
            terminal.kill_tree();
        }
        if root.is_some() && !closing && (eof || due(orphan_deadline, now)) {
            terminal.kill_tree();
            if let Some(writer) = &mut writer {
                writer.join();
            }
            terminal.begin_close();
            closing = true;
        }
        // Tras el plazo de drenaje o shutdown no esperar a un consumidor parado.
        // ConPTY necesita que su pipe de salida se vacíe durante ClosePseudoConsole.
        let discard_if_full = closing || gone.load(Ordering::Acquire);
        if let Some(event) = pending.take() {
            match events.try_send(event) {
                Ok(()) | Err(mpsc::error::TrySendError::Closed(_)) => last = now,
                Err(mpsc::error::TrySendError::Full(event)) if !discard_if_full => {
                    pending = Some(event)
                }
                Err(mpsc::error::TrySendError::Full(_)) => {}
            }
        }
        if pending.is_none() && !eof {
            match terminal.read(&mut buffer) {
                Ok(0) => eof = true,
                Ok(count) => {
                    last = now;
                    total = total.saturating_add(count as u64);
                    if spec
                        .limits
                        .max_total_bytes
                        .is_some_and(|limit| total > limit)
                    {
                        terminal.kill_tree();
                        if root.is_none() {
                            stop.get_or_insert(Stop {
                                reason: ExitReason::Killed,
                                deadline: now,
                                forced: true,
                            })
                            .force();
                        } else {
                            orphan_deadline = Some(now);
                        }
                        if let Some(writer) = &writer {
                            writer.close();
                        }
                    }
                    // Entregar lo que aún cabe también durante el cierre; descartar solo al llenarse.
                    let event = ProcessEvent::PtyOutput(PtyChunk::new(buffer[..count].to_vec()));
                    match events.try_send(event) {
                        Err(mpsc::error::TrySendError::Full(event)) if !discard_if_full => {
                            pending = Some(event)
                        }
                        _ => {}
                    }
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                    ) => {}
                Err(_) => {
                    eof = true;
                    terminal.kill_tree();
                    if root.is_none() {
                        stop.get_or_insert(Stop {
                            reason: ExitReason::Killed,
                            deadline: now,
                            forced: true,
                        })
                        .force();
                    }
                }
            }
        }
        // La inactividad se mira después de leer: si el hilo despertó tarde, lo que ya esperaba en el
        // pipe es actividad, no un silencio del proceso.
        if root.is_none()
            && stop.is_none()
            && pending.is_none()
            && due(
                spec.limits
                    .idle_timeout
                    .and_then(|duration| deadline(last, duration)),
                now,
            )
        {
            stop = Some(Stop::timeout(
                TimeoutKind::Idle,
                now,
                spec.limits.kill_grace,
            ));
            if let Some(writer) = &writer {
                writer.close();
            }
            terminal.terminate_tree();
        }
        if closing && terminal.close_finished() && eof {
            break;
        }
        // No retrasar el drenaje si hay bytes listos; polling acotado evita espera bloqueante.
        thread::sleep(POLL);
    }
    sizes.close();
    while let Ok(size) = sizes.try_recv() {
        let _ = size.reply.send(Err(ProcessError::PtyClosed));
    }
    if let Some(writer) = &mut writer {
        writer.join();
    }
    drop(terminal); // recoge cierre de ConPTY antes de publicar wait().
    if let Some(info) = root {
        exit.send_replace(Some(info.clone()));
        // La entrega final puede esperar al consumidor, pero ya no retiene hilos ni recursos del SO.
        runtime.spawn(async move {
            let _ = events.send(ProcessEvent::Exited(info)).await;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dimensions_fit_signed_conpty_coordinates() {
        assert!(validate_size(1, 1).is_ok());
        assert!(validate_size(32767, 32767).is_ok());
        for (cols, rows) in [(0, 1), (1, 0), (32768, 1), (1, 65535)] {
            assert!(matches!(
                validate_size(cols, rows),
                Err(ProcessError::InvalidPtySize)
            ));
        }
    }
    #[tokio::test]
    async fn wsl_runs_in_a_terminal_by_launching_wsl_exe() {
        let target =
            crate::WslTarget::new("Ubuntu", "/usr/bin/tool", None).expect("valid WSL description");
        let program = crate::Executable::from_validated_wsl("missing-wsl.exe".into(), target);
        let mut spec = ProcessSpec::new(program, "missing-cwd");
        spec.io = crate::IoMode::Pty { cols: 80, rows: 24 };
        // Se intenta lanzar `wsl.exe` (aquí inexistente): ya no es un error de «PTY no admitido».
        assert!(matches!(
            spawn(spec, 80, 24).await,
            Err(ProcessError::Spawn { .. })
        ));
    }
}
