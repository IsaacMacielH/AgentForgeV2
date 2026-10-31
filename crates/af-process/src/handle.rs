//! `spawn` y el control de un proceso en marcha: [`ProcessHandle`] y [`StdinSender`].
//!
//! Este módulo es la mitad del **cliente** de un proceso supervisado: el handle se comunica con la
//! tarea supervisora que crea `spawn` (en `spawn.rs`) por canales. Esa tarea es dueña del hijo, de
//! sus pipes y de la contención del árbol (en `containment.rs`); el handle solo le pide cosas y
//! recoge el resultado.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tokio::sync::{mpsc, watch};

use crate::containment::ContainmentInfo;
use crate::error::{ProcessError, Result};
use crate::event::{ExitInfo, ExitReason, ProcessEvent};
use crate::spec::ProcessSpec;

/// Lanza un proceso y empieza a supervisarlo.
///
/// Devuelve en cuanto el proceso está en marcha; no espera a que termine. Los eventos se leen con
/// [`ProcessHandle::events`] y el desenlace con [`ProcessHandle::wait`]. El árbol de procesos queda
/// contenido (Job Object en Windows, grupo de procesos en Unix): ver [`ProcessHandle::kill`].
///
/// El hijo recibe **exactamente** el entorno del [`EnvSpec`](crate::EnvSpec) del spec (el entorno
/// heredado se limpia), los argumentos como valores independientes (un shim de npm resuelto a
/// `node.exe` lleva su script delante) y los pipes de stdout y stderr; su stdin es un pipe solo con
/// [`StdinMode::Piped`](crate::StdinMode::Piped). Si el spec trae un shim sin resolver, sus argumentos
/// se comprueban antes de lanzar nada ([`Executable::check_args`](crate::Executable::check_args)).
///
/// Con `IoMode::Pty` conecta el hijo a una terminal y combina salida como bytes
/// sin framing; `resize_pty` confirma cambios de tamaño. WSL y shims sin resolver
/// se rechazan. Las garantías y el drenaje acotado están en `event`.
///
/// **Hay que consumir los eventos** (o soltar el receptor con `drop(handle.events())`): el canal es
/// acotado y un proceso que escribe más de lo que cabe se queda esperando a que alguien lea, también si
/// quien llama solo espera a [`ProcessHandle::wait`].
///
/// El árbol está contenido: `kill` y soltar el handle matan al hijo raíz y a todos sus descendientes, y
/// [`cancel`](ProcessHandle::cancel), `wall_timeout` e `idle_timeout` los detienen con gracia (cada uno
/// termina con su [`ExitReason`](crate::ExitReason)).
///
/// ```no_run
/// use af_process::{Executable, ProcessEvent, ProcessSpec, spawn};
///
/// # async fn demo(program: Executable) -> af_process::Result<()> {
/// let mut handle = spawn(ProcessSpec::new(program, "C:/work/repo").arg("--version")).await?;
/// let mut events = handle.events();
/// while let Some(event) = events.recv().await {
///     match event {
///         ProcessEvent::Stdout(line) => println!("{}", line.to_string_lossy()),
///         ProcessEvent::Exited(exit) => println!("terminó: {:?}", exit.reason),
///         _ => {}
///     }
/// }
/// # Ok(())
/// # }
/// ```
///
/// # Errors
///
/// [`ProcessError::Spawn`] si el sistema operativo no puede arrancar el proceso (el ejecutable ya no
/// existe, no se puede ejecutar o el directorio de trabajo no existe) y [`ProcessError::Containment`] si
/// no se puede crear la contención del árbol. También es un `Spawn`, con un `io::Error` de tipo
/// `InvalidInput` cuyo origen es una [`ArgRejected`](crate::ArgRejected), el de un shim sin resolver al
/// que se pasa un argumento con saltos de línea. En todos los casos no se ejecutó nada y no hay eventos.
pub async fn spawn(spec: ProcessSpec) -> Result<ProcessHandle> {
    crate::spawn::spawn(spec).await
}

/// Lo que el handle le pide a la tarea supervisora.
#[derive(Debug)]
pub(crate) enum Control {
    /// Cancelación escalonada con esta gracia.
    Cancel {
        /// Lo que se espera a que el hijo raíz salga antes de matar el árbol.
        grace: Duration,
    },
    /// Matar el árbol de inmediato.
    Kill,
}

/// Lo que un [`StdinSender`] le pide a la tarea que escribe en el stdin del proceso.
#[derive(Debug)]
pub(crate) enum StdinMsg {
    /// Escribir estos bytes.
    Write(Vec<u8>),
    /// Cerrar el stdin del proceso.
    Close,
}

/// Escribe en el stdin de un proceso lanzado con [`StdinMode::Piped`](crate::StdinMode::Piped).
///
/// Se obtiene con [`ProcessHandle::stdin`]. Es clonable, para escribir desde varias tareas. Los bytes
/// pasan por un canal acotado a una tarea que los escribe en el pipe, de modo que un proceso que no lee
/// frena a quien escribe en lugar de acumular memoria. El stdin se cierra con [`close`](Self::close) o
/// al soltar **todos** los senders. Mientras no se pida con [`ProcessHandle::stdin`], el handle conserva
/// el suyo y el stdin sigue abierto; una vez entregado, el handle no guarda ninguno.
///
/// En PTY, close detiene escrituras sin inyectar VEOF/Ctrl-D; no promete EOF de pipe.
///
/// Cerrar el stdin no cancela un turno en curso: los CLIs de agentes no lo interpretan como una orden
/// de parar. Para eso está [`ProcessHandle::cancel`].
///
/// ```no_run
/// use af_process::{Executable, ProcessSpec, StdinMode, spawn};
///
/// # async fn demo(program: Executable) -> af_process::Result<()> {
/// let mut spec = ProcessSpec::new(program, "C:/work/repo");
/// spec.stdin = StdinMode::Piped;
/// let mut handle = spawn(spec).await?;
/// if let Some(stdin) = handle.stdin() {
///     stdin.write("primera línea\n").await?;
///     stdin.close().await;
/// }
/// # Ok(())
/// # }
/// ```
#[derive(Debug, Clone)]
pub struct StdinSender {
    tx: mpsc::Sender<StdinMsg>,
    pty_closed: Option<Arc<AtomicBool>>,
}

impl StdinSender {
    /// Crea el sender sobre el canal que lee la tarea escritora.
    pub(crate) fn new(tx: mpsc::Sender<StdinMsg>) -> Self {
        Self {
            tx,
            pty_closed: None,
        }
    }

    /// PTY cierra entrada inmediatamente, sin EOF sintético ni espera al hijo.
    pub(crate) fn for_pty(tx: mpsc::Sender<StdinMsg>, closed: Arc<AtomicBool>) -> Self {
        Self {
            tx,
            pty_closed: Some(closed),
        }
    }

    /// Encola estos bytes para escribirlos en el stdin del proceso, tal cual: no añade saltos de línea.
    /// Espera si el canal está lleno (el proceso no está leyendo). Los bytes de un mismo sender llegan en
    /// el orden en que se escribieron.
    ///
    /// Un `Ok` significa que quedaron en cola, no que el proceso los haya leído. Si la escritura en
    /// el pipe falla (el proceso cerró su stdin), el stdin se da por cerrado y las siguientes
    /// llamadas devuelven [`ProcessError::StdinClosed`].
    ///
    /// # Errors
    ///
    /// [`ProcessError::StdinClosed`] si el stdin ya está cerrado.
    pub async fn write(&self, bytes: impl Into<Vec<u8>>) -> Result<()> {
        if self
            .pty_closed
            .as_ref()
            .is_some_and(|closed| closed.load(Ordering::Acquire))
        {
            return Err(ProcessError::StdinClosed);
        }
        self.tx
            .send(StdinMsg::Write(bytes.into()))
            .await
            .map_err(|_| ProcessError::StdinClosed)
    }

    /// En pipes, cierra stdin tras escribir la cola. En PTY, detiene el escritor inmediatamente
    /// y descarta entrada pendiente sin inyectar EOF. Cerrarlo dos veces, o
    /// cerrar el de un proceso que ya terminó, no hace nada. Después, `write` devuelve
    /// [`ProcessError::StdinClosed`].
    pub async fn close(&self) {
        if let Some(closed) = &self.pty_closed {
            closed.store(true, Ordering::Release);
            return;
        }
        // Si el canal ya está cerrado, el stdin también lo está: no queda nada que hacer.
        let _ = self.tx.send(StdinMsg::Close).await;
    }
}

/// El control de un proceso lanzado con [`spawn`].
///
/// Se puede usar desde varias tareas detrás de un `Arc`: salvo [`events`](Self::events) y
/// [`stdin`](Self::stdin), que entregan una sola vez algo que no se puede compartir, todos sus métodos
/// toman `&self`.
///
/// **Soltar el handle mata el árbol de procesos** (como [`kill`](Self::kill)) si el proceso sigue vivo:
/// AgentForge no deja huérfanos. Para dejar que un proceso termine por sí solo hay que conservar el
/// handle hasta [`wait`](Self::wait).
///
/// ```no_run
/// use std::time::Duration;
/// use af_process::{Executable, ProcessSpec, spawn};
///
/// # async fn demo(program: Executable) -> af_process::Result<()> {
/// let handle = spawn(ProcessSpec::new(program, "C:/work/repo")).await?;
/// handle.cancel(Duration::from_secs(5));
/// let exit = handle.wait().await;
/// println!("salió con {:?} tras {:?}", exit.reason, exit.duration);
/// # Ok(())
/// # }
/// ```
#[derive(Debug)]
pub struct ProcessHandle {
    pid: u32,
    containment: ContainmentInfo,
    stdin: Option<StdinSender>,
    events: Option<mpsc::Receiver<ProcessEvent>>,
    remote: ProcessRemote,
    pty: Option<mpsc::Sender<crate::pty::Resize>>,
}

/// Un mando a distancia de un proceso: pide que se detenga y espera su final **sin ser su dueño**.
///
/// Es lo que el registro de [`Supervisor`](crate::supervisor::Supervisor) guarda de cada proceso. Se
/// puede clonar y, a diferencia de [`ProcessHandle`], soltarlo no mata nada: el árbol sigue ligado al handle
/// (y a la tarea supervisora que lo atiende), así que el registro no cambia quién decide cuándo muere el
/// proceso. Las peticiones son las mismas que las del handle y tienen sus mismas garantías.
#[derive(Debug, Clone)]
pub(crate) struct ProcessRemote {
    started_at: Instant,
    control: mpsc::UnboundedSender<Control>,
    exit: watch::Receiver<Option<ExitInfo>>,
}

impl ProcessRemote {
    /// Lo mismo que [`ProcessHandle::cancel`].
    pub(crate) fn cancel(&self, grace: Duration) {
        // Si la tarea supervisora ya terminó no hay nada que cancelar.
        let _ = self.control.send(Control::Cancel { grace });
    }

    /// Lo mismo que [`ProcessHandle::kill`].
    pub(crate) fn kill(&self) {
        // Si la tarea supervisora ya terminó no hay nada que matar.
        let _ = self.control.send(Control::Kill);
    }

    /// Lo mismo que [`ProcessHandle::wait`].
    pub(crate) async fn wait(&self) -> ExitInfo {
        let mut exit = self.exit.clone();
        match exit.wait_for(Option::is_some).await {
            Ok(published) => (*published).clone().unwrap_or_else(|| self.lost_exit()),
            Err(_) => self.lost_exit(),
        }
    }

    /// El resultado que se da cuando la tarea supervisora se perdió sin publicar el suyo.
    fn lost_exit(&self) -> ExitInfo {
        ExitInfo {
            code: None,
            signal: None,
            reason: ExitReason::Killed,
            duration: self.started_at.elapsed(),
        }
    }
}

impl ProcessHandle {
    /// Crea el handle con los extremos que deja `spawn`: el pid del hijo raíz y su identidad para
    /// `Recovery`, el stdin si se pidió pipe, el receptor de eventos, el canal de control y el que publica
    /// el resultado.
    pub(crate) fn new(
        pid: u32,
        containment: ContainmentInfo,
        stdin: Option<StdinSender>,
        events: mpsc::Receiver<ProcessEvent>,
        control: mpsc::UnboundedSender<Control>,
        exit: watch::Receiver<Option<ExitInfo>>,
    ) -> Self {
        Self {
            pid,
            containment,
            stdin,
            events: Some(events),
            pty: None,
            remote: ProcessRemote {
                started_at: Instant::now(),
                control,
                exit,
            },
        }
    }

    /// Adjunta el controlador privado del terminal sin cambiar constructores de pipes.
    pub(crate) fn with_pty(mut self, resize: mpsc::Sender<crate::pty::Resize>) -> Self {
        self.pty = Some(resize);
        self
    }

    /// Aplica un tamaño al PTY y espera confirmación del backend fuera del runtime.
    /// No altera un proceso con pipes. Solo admite dimensiones 1..=32767.
    ///
    /// # Errors
    /// `NotPty`, `InvalidPtySize`, `PtyClosed` o `Pty` según el fallo.
    pub async fn resize_pty(&self, cols: u16, rows: u16) -> Result<()> {
        let sender = self.pty.as_ref().ok_or(ProcessError::NotPty)?;
        crate::pty::validate_size(cols, rows)?;
        let (reply, result) = tokio::sync::oneshot::channel();
        sender
            .send(crate::pty::Resize { cols, rows, reply })
            .await
            .map_err(|_| ProcessError::PtyClosed)?;
        result.await.map_err(|_| ProcessError::PtyClosed)?
    }

    /// Un mando a distancia de este proceso para quien lo registra sin ser su dueño (el
    /// [`Supervisor`](crate::supervisor::Supervisor)). Soltar el handle sigue matando el árbol.
    pub(crate) fn remote(&self) -> ProcessRemote {
        self.remote.clone()
    }

    /// El pid del hijo raíz (el mismo que lleva [`ProcessEvent::Started`]).
    #[must_use]
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// Lo que identifica al proceso raíz y a su contención para el registro de `Recovery`: el pid, el
    /// nombre, la hora de inicio según el sistema operativo y, en Unix, el grupo de procesos. Se calcula
    /// una vez, al lanzar el proceso.
    #[must_use]
    pub fn containment(&self) -> &ContainmentInfo {
        &self.containment
    }

    /// El escritor del stdin, o `None` si el proceso se lanzó con
    /// [`StdinMode::Null`](crate::StdinMode::Null) o si ya se entregó: solo se entrega una vez.
    pub fn stdin(&mut self) -> Option<StdinSender> {
        self.stdin.take()
    }

    /// El receptor de los eventos del proceso (las garantías están en la
    /// [documentación de `event`](crate::event#garantías)).
    ///
    /// Solo se entrega una vez, porque el receptor es único: una segunda llamada devuelve un receptor
    /// ya cerrado, que acaba enseguida con `None`. Para repartir los eventos entre varios
    /// consumidores, reenvíalos desde una única tarea.
    pub fn events(&mut self) -> mpsc::Receiver<ProcessEvent> {
        self.events.take().unwrap_or_else(|| {
            let (_, closed) = mpsc::channel(1);
            closed
        })
    }

    /// Pide la **cancelación escalonada** y vuelve enseguida: el desenlace llega como
    /// [`ProcessEvent::Exited`] y con [`wait`](Self::wait).
    ///
    /// La secuencia es: cerrar el stdin → (Unix) `SIGTERM` al grupo → esperar `grace` → matar el
    /// árbol. En Windows no hay señal: cerrar el stdin → esperar `grace` → terminar el Job. Si el
    /// proceso sale dentro de la gracia, la causa es [`ExitReason::Cancelled`]; si hay que matarlo, es
    /// [`ExitReason::Killed`]. Cerrar el stdin **no cancela un turno en curso** (ningún CLI de agente lo
    /// interpreta como una orden de parar): quien lo hace es el final de la gracia, así que `grace`
    /// es también lo más que se espera. Un descendiente que sobreviva a la salida del hijo raíz muere, a más
    /// tardar, cuando se agote la gracia.
    ///
    /// Es idempotente y no hace nada si el proceso ya terminó, ni cuando el hijo raíz ya salió y solo quedan
    /// descendientes (esos mueren a los `kill_grace` de esa salida, o antes con [`kill`](Self::kill)). Si
    /// se piden varias salidas (una cancelación, un `kill`, un timeout), la causa es la de la primera y su
    /// gracia es la que vale: una segunda `cancel` no la cambia. Un [`kill`](Self::kill) posterior sí
    /// adelanta el final, matando el árbol sin esperar a la gracia, y entonces una cancelación pasa a ser
    /// [`ExitReason::Killed`].
    pub fn cancel(&self, grace: Duration) {
        self.remote.cancel(grace);
    }

    /// Mata el árbol de procesos de inmediato, sin gracia: el hijo raíz y todos sus descendientes,
    /// aunque ya no tengan padre. Vuelve enseguida; la causa es [`ExitReason::Killed`] (salvo que un
    /// timeout ya hubiera empezado la detención: entonces se queda como `Timeout`).
    ///
    /// Si el hijo raíz ya había salido pero le quedaban descendientes (que `spawn` mata solo pasada
    /// `kill_grace`), los mata en ese momento, sin esperar a la gracia; la causa no cambia, porque la fijó la
    /// salida del hijo raíz.
    ///
    /// Es idempotente y no hace nada si el proceso ya terminó.
    pub fn kill(&self) {
        self.remote.kill();
    }

    /// Espera a que el proceso termine y devuelve cómo lo hizo. Se puede llamar varias veces y desde
    /// varias tareas: todas reciben el mismo [`ExitInfo`].
    ///
    /// Si la tarea supervisora desaparece sin informar (porque el runtime de tokio se cerró), el
    /// árbol se mata con ella y se devuelve [`ExitReason::Killed`], sin código de salida.
    pub async fn wait(&self) -> ExitInfo {
        self.remote.wait().await
    }
}

impl Drop for ProcessHandle {
    fn drop(&mut self) {
        // Si el proceso ya terminó, la tarea supervisora no escucha y el envío falla sin más.
        self.remote.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// El otro extremo de un handle de prueba: lo que haría la tarea supervisora.
    struct Supervisor {
        events: mpsc::Sender<ProcessEvent>,
        control: mpsc::UnboundedReceiver<Control>,
        exit: watch::Sender<Option<ExitInfo>>,
        stdin: mpsc::Receiver<StdinMsg>,
    }

    fn handle() -> (ProcessHandle, Supervisor) {
        let (events_tx, events_rx) = mpsc::channel(8);
        let (control_tx, control_rx) = mpsc::unbounded_channel();
        let (exit_tx, exit_rx) = watch::channel(None);
        let (stdin_tx, stdin_rx) = mpsc::channel(8);
        let containment = ContainmentInfo {
            pid: 4242,
            name: Some("agent".to_owned()),
            job_or_pgid: None,
            os_start_time: Some(1_700_000_000),
        };
        let handle = ProcessHandle::new(
            4242,
            containment,
            Some(StdinSender::new(stdin_tx)),
            events_rx,
            control_tx,
            exit_rx,
        );
        let supervisor = Supervisor {
            events: events_tx,
            control: control_rx,
            exit: exit_tx,
            stdin: stdin_rx,
        };
        (handle, supervisor)
    }

    fn exit(reason: ExitReason) -> ExitInfo {
        ExitInfo {
            code: Some(0),
            signal: None,
            reason,
            duration: Duration::from_millis(10),
        }
    }

    #[test]
    fn handle_and_sender_can_be_shared_across_tasks() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<ProcessHandle>();
        assert_send_sync::<StdinSender>();
    }

    #[tokio::test]
    async fn pid_is_the_one_given_at_creation() {
        let (handle, _supervisor) = handle();
        assert_eq!(handle.pid(), 4242);
    }

    #[tokio::test]
    async fn the_containment_info_is_the_one_given_at_creation() {
        let (handle, _supervisor) = handle();
        let info = handle.containment();
        assert_eq!(info.pid, handle.pid());
        assert_eq!(info.name.as_deref(), Some("agent"));
        assert_eq!(info.os_start_time, Some(1_700_000_000));
    }

    #[tokio::test]
    async fn events_flow_in_order_and_are_handed_out_once() {
        let (mut handle, supervisor) = handle();
        let mut events = handle.events();
        supervisor
            .events
            .send(ProcessEvent::Started { pid: 4242 })
            .await
            .expect("receiver alive");
        supervisor
            .events
            .send(ProcessEvent::Exited(exit(ExitReason::Normal)))
            .await
            .expect("receiver alive");
        assert_eq!(
            events.recv().await,
            Some(ProcessEvent::Started { pid: 4242 })
        );
        assert!(matches!(events.recv().await, Some(ProcessEvent::Exited(_))));

        let mut again = handle.events();
        assert_eq!(
            again.recv().await,
            None,
            "the second receiver is already closed"
        );
    }

    #[tokio::test]
    async fn stdin_is_handed_out_once_and_writes_reach_the_writer_task() {
        let (mut handle, mut supervisor) = handle();
        let stdin = handle.stdin().expect("piped stdin");
        assert!(handle.stdin().is_none());

        stdin.write("hola\n").await.expect("open stdin");
        stdin.write(vec![1, 2, 3]).await.expect("open stdin");
        stdin.close().await;

        let mut received = Vec::new();
        while let Ok(msg) = supervisor.stdin.try_recv() {
            received.push(msg);
        }
        assert!(matches!(&received[0], StdinMsg::Write(bytes) if bytes == b"hola\n"));
        assert!(matches!(&received[1], StdinMsg::Write(bytes) if bytes == &[1, 2, 3]));
        assert!(matches!(received[2], StdinMsg::Close));
    }

    #[tokio::test]
    async fn write_after_the_writer_task_is_gone_reports_a_closed_stdin() {
        let (mut handle, supervisor) = handle();
        let stdin = handle.stdin().expect("piped stdin");
        drop(supervisor.stdin);
        let error = stdin.write("x").await.expect_err("stdin closed");
        assert!(matches!(error, ProcessError::StdinClosed));
        stdin.close().await; // no entra en pánico ni se queda esperando
    }

    #[tokio::test]
    async fn cancel_and_kill_are_requests_that_return_immediately() {
        let (handle, mut supervisor) = handle();
        handle.cancel(Duration::from_secs(3));
        handle.kill();
        assert!(matches!(
            supervisor.control.try_recv(),
            Ok(Control::Cancel { grace }) if grace == Duration::from_secs(3)
        ));
        assert!(matches!(supervisor.control.try_recv(), Ok(Control::Kill)));
    }

    #[tokio::test]
    async fn cancel_and_kill_after_the_supervisor_ended_do_nothing() {
        let (handle, supervisor) = handle();
        drop(supervisor.control);
        handle.cancel(Duration::from_secs(1));
        handle.kill();
    }

    #[tokio::test]
    async fn wait_returns_the_published_exit_to_every_caller() {
        let (handle, supervisor) = handle();
        let published = exit(ExitReason::Cancelled);
        let expected = published.clone();
        let sender = supervisor.exit;
        tokio::spawn(async move {
            sender.send_replace(Some(published));
        });
        let first = tokio::time::timeout(Duration::from_secs(5), handle.wait())
            .await
            .expect("wait finishes");
        let second = tokio::time::timeout(Duration::from_secs(5), handle.wait())
            .await
            .expect("wait finishes again");
        assert_eq!(first, expected);
        assert_eq!(second, expected);
    }

    #[tokio::test]
    async fn wait_still_returns_the_exit_after_the_supervisor_is_dropped() {
        let (handle, supervisor) = handle();
        supervisor
            .exit
            .send_replace(Some(exit(ExitReason::Timeout(crate::TimeoutKind::Idle))));
        drop(supervisor);
        let info = handle.wait().await;
        assert_eq!(info.reason, ExitReason::Timeout(crate::TimeoutKind::Idle));
    }

    #[tokio::test]
    async fn wait_reports_killed_when_the_supervisor_vanishes_without_a_result() {
        let (handle, supervisor) = handle();
        drop(supervisor);
        let info = handle.wait().await;
        assert_eq!(info.reason, ExitReason::Killed);
        assert_eq!(info.code, None);
        assert_eq!(info.signal, None);
    }

    #[tokio::test]
    async fn dropping_the_handle_asks_to_kill_the_tree() {
        let (handle, mut supervisor) = handle();
        drop(handle);
        assert!(matches!(supervisor.control.try_recv(), Ok(Control::Kill)));
    }

    #[tokio::test]
    async fn dropping_the_event_receiver_does_not_affect_wait() {
        let (mut handle, supervisor) = handle();
        drop(handle.events());
        supervisor.exit.send_replace(Some(exit(ExitReason::Normal)));
        assert!(handle.wait().await.success());
    }
}
