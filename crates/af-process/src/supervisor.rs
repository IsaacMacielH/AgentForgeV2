//! El registro central de procesos vivos y su apagado ordenado.
//!
//! Un [`Supervisor`] lanza procesos como [`spawn()`](crate::spawn()) y los **apunta**: quién está vivo
//! ([`Supervisor::list`]), con las [`Labels`] que puso quien lo lanzó (la tarea, la sesión...), y cómo se
//! reconoce cada uno si AgentForge muere de golpe ([`ContainmentInfo`]). Es el `ProcessManager` del plan, y
//! lo que permite dos cosas que un `ProcessHandle` suelto no da:
//!
//! - **Cerrar la aplicación sin dejar nada vivo**: [`Supervisor::shutdown_all`] detiene todos los procesos en
//!   paralelo y no vuelve hasta que han salido. Soltar el supervisor ([`Drop`]) los mata a todos.
//! - **Persistir el registro para `Recovery`**: un [`ProcessObserver`] recibe la identidad de cada
//!   proceso al nacer y su salida al morir, lo que `Recovery` necesita para matar los grupos que sobrevivan a
//!   un crash en Unix.
//!
//! No confundir con la *tarea supervisora* que [`spawn()`](crate::spawn()) crea para cada proceso (`spawn.rs`):
//! esa es dueña de **un** hijo y de su árbol; este registro solo conoce a todos y puede pedirles que se detengan.
//!
//! # Garantías
//!
//! - **El proceso es el mismo de siempre.** [`Supervisor::spawn`] devuelve el [`ProcessHandle`] de
//!   [`spawn()`](crate::spawn()), con todas sus garantías: sus eventos, su stdin y que **soltarlo mata el árbol**.
//!   El registro no lo retiene: guarda un mando con el que pedir que se detenga y esperar su final.
//! - **Registrado desde que `spawn` vuelve.** El proceso está en [`list`](Supervisor::list) y
//!   [`ProcessObserver::on_registered`] ya se llamó (de forma síncrona, antes de devolver el handle: es lo que
//!   permite escribir la fila de `Recovery` antes de seguir). Si el proceso ya terminó al volver, también
//!   se llamó, o se va a llamar enseguida, a `on_exited`: **siempre después** de `on_registered`.
//! - **Se borra al salir.** Cuando el proceso termina (se ha publicado su [`ExitInfo`], y con él ya no queda
//!   nada del árbol) y su `on_exited` ha vuelto, deja de estar en `list`. Un proceso que sale por sí solo no
//!   necesita que nadie lo recoja: el registro lo sigue por su cuenta, también si quien lo lanzó soltó el
//!   handle o no mira sus eventos.
//! - **Apagado ordenado.** [`shutdown_all`](Supervisor::shutdown_all) cancela todo a la vez con la gracia
//!   dada, mata lo que no haya salido pasada esa gracia (más un margen de [`SHUTDOWN_SLACK`]: es el techo
//!   también para un proceso al que ya se le había pedido otra cancelación con una gracia mayor, o con huérfanos
//!   de un raíz que ya salió) y vuelve cuando el registro está **vacío**, con todos los `on_exited` ya
//!   llamados. Es definitivo: después, `spawn` devuelve [`SupervisorError::ShuttingDown`].
//!
//! # Lo que no hace
//!
//! - No reinicia procesos, no limita cuántos hay ni reparte los eventos: eso es del `engine`.
//! - Un [`ProcessObserver`] no debe bloquear mucho tiempo. `on_registered` corre en la tarea que lanza el
//!   proceso (y la retiene), y `on_exited` en una tarea de Tokio que el apagado espera. Para trabajo lento,
//!   que se lo pasen a un hilo o un canal.
//!
//! ```no_run
//! use std::time::Duration;
//! use af_process::{Executable, Labels, ProcessSpec, Supervisor};
//!
//! # async fn demo(program: Executable) -> Result<(), Box<dyn std::error::Error>> {
//! let supervisor = Supervisor::new();
//! let labels = Labels::new().with("task", "T-42").with("provider", "claude");
//! let handle = supervisor
//!     .spawn(ProcessSpec::new(program, "C:/work/repo").arg("--version"), labels)
//!     .await?;
//! for process in supervisor.list() {
//!     println!("{} → {:?}", process.pid, process.labels.get("task"));
//! }
//! # drop(handle);
//! // Al cerrar la aplicación: todos detenidos y el registro vacío.
//! supervisor.shutdown_all(Duration::from_secs(5)).await;
//! # Ok(())
//! # }
//! ```

use std::collections::BTreeMap;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use thiserror::Error;
use tokio::sync::{oneshot, watch};
use tokio::time::timeout;

use crate::containment::ContainmentInfo;
use crate::error::ProcessError;
use crate::event::ExitInfo;
use crate::handle::{ProcessHandle, ProcessRemote};
use crate::spec::ProcessSpec;

/// Lo que se espera, además de la gracia, a que un apagado vea salir a todos los procesos antes de matar a los
/// que queden. Con la gracia, `cancel` ya mata el árbol: este margen solo importa con los procesos a los que una
/// petición anterior dejó con otra gracia (la primera cancelación es la que vale) o con huérfanos que esperan a
/// `kill_grace`.
pub const SHUTDOWN_SLACK: Duration = Duration::from_secs(1);

/// Las etiquetas con las que quien lanza un proceso lo identifica ante el registro: la tarea, la sesión, el
/// proveedor... El crate es genérico y no sabe qué significan; las devuelve tal cual en [`ProcessInfo`] y las pasa
/// a [`ProcessObserver::on_registered`], que es como `Recovery` sabe a qué tarea pertenecía un proceso huérfano.
///
/// Son pares nombre-valor, ordenados por nombre; poner dos veces el mismo nombre se queda con el último valor.
///
/// ```
/// use af_process::Labels;
///
/// let labels = Labels::new().with("task", "T-1").with("role", "worker");
/// assert_eq!(labels.get("task"), Some("T-1"));
/// assert_eq!(labels.len(), 2);
/// ```
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Labels(BTreeMap<String, String>);

impl Labels {
    /// Sin etiquetas.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Añade una etiqueta (o sustituye el valor de una que ya existe).
    #[must_use]
    pub fn with(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.0.insert(name.into(), value.into());
        self
    }

    /// El valor de la etiqueta `name`, si está.
    #[must_use]
    pub fn get(&self, name: &str) -> Option<&str> {
        self.0.get(name).map(String::as_str)
    }

    /// Las etiquetas, ordenadas por nombre.
    pub fn iter(&self) -> impl Iterator<Item = (&str, &str)> {
        self.0
            .iter()
            .map(|(name, value)| (name.as_str(), value.as_str()))
    }

    /// Cuántas etiquetas hay.
    #[must_use]
    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// `true` si no hay ninguna.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl<N: Into<String>, V: Into<String>> FromIterator<(N, V)> for Labels {
    fn from_iter<I: IntoIterator<Item = (N, V)>>(pairs: I) -> Self {
        Self(
            pairs
                .into_iter()
                .map(|(name, value)| (name.into(), value.into()))
                .collect(),
        )
    }
}

/// Un proceso vivo, tal y como lo ve [`Supervisor::list`]: una foto del momento de la llamada.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessInfo {
    /// El pid del hijo raíz (el mismo que [`ProcessHandle::pid`] y `containment.pid`).
    pub pid: u32,
    /// Las etiquetas con las que se lanzó.
    pub labels: Labels,
    /// Lo que identifica al proceso y a su contención para `Recovery`.
    pub containment: ContainmentInfo,
    /// Cuánto hace que se registró.
    pub running_for: Duration,
}

/// Quien quiere enterarse de los procesos que entran y salen del registro: el sitio donde persistirlo para
/// `Recovery`. Los dos métodos hacen algo solo si se implementan.
///
/// Los llama el [`Supervisor`] sin tener ningún bloqueo propio cogido, así que pueden consultarlo (por ejemplo,
/// llamar a [`list`](Supervisor::list)). Un pánico en uno no tumba al supervisor, pero se pierde el aviso: el
/// proceso se retira del registro igualmente y, si fue en `on_registered`, se mata (el handle se suelta al
/// propagarse el pánico a quien llamó a `spawn`).
pub trait ProcessObserver: Send + Sync + 'static {
    /// Un proceso acaba de registrarse. Se llama **antes** de que [`Supervisor::spawn`] devuelva el handle, para
    /// poder escribir el registro de forma síncrona, y antes que cualquier `on_exited` del mismo
    /// proceso. `info` es lo que `Recovery` necesita para reconocerlo (pid, hora de inicio y nombre; en Unix, el
    /// grupo), y `labels` las etiquetas con las que se lanzó, que lo ligan a su tarea.
    fn on_registered(&self, _info: &ContainmentInfo, _labels: &Labels) {}

    /// El proceso `pid` terminó: el hijo raíz salió y no queda nada de su árbol. Se llama una vez por cada proceso
    /// del que se llamó a `on_registered`, y todavía figura en [`list`](Supervisor::list) mientras corre.
    fn on_exited(&self, _pid: u32, _exit: &ExitInfo) {}
}

/// El observador por defecto: no hace nada.
struct NoObserver;

impl ProcessObserver for NoObserver {}

/// Por qué [`Supervisor::spawn`] no lanzó el proceso.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum SupervisorError {
    /// El supervisor se está apagando o ya se apagó ([`Supervisor::shutdown_all`]): no admite más procesos.
    #[error("the supervisor is shutting down and accepts no more processes")]
    ShuttingDown,
    /// [`spawn()`](crate::spawn()) no pudo lanzar el proceso.
    #[error(transparent)]
    Process(#[from] ProcessError),
}

/// Lo que el registro guarda de cada proceso vivo.
struct Entry {
    labels: Labels,
    containment: ContainmentInfo,
    registered_at: Instant,
    remote: ProcessRemote,
}

/// El registro y su estado de cierre, detrás de un único cerrojo.
#[derive(Default)]
struct State {
    /// Tras `shutdown_all` o `Drop`: no se admite ningún proceso más.
    closing: bool,
    /// Número de la próxima inscripción: ordena la lista por orden de registro.
    next: u64,
    processes: BTreeMap<u64, Entry>,
}

/// Lo que comparten el [`Supervisor`] y las tareas que siguen a cada proceso.
struct Shared {
    state: Mutex<State>,
    /// Cuántos procesos hay registrados, para que el apagado espere a que sean cero sin sondear.
    live: watch::Sender<usize>,
    observer: Arc<dyn ProcessObserver>,
}

impl Shared {
    fn new(observer: Arc<dyn ProcessObserver>) -> Self {
        Self {
            state: Mutex::default(),
            live: watch::channel(0).0,
            observer,
        }
    }

    /// El estado. El cerrojo nunca se coge para llamar a código ajeno ni para esperar, y el estado queda
    /// coherente tras cada operación: si otro hilo entró en pánico con él cogido no hay nada que arreglar.
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_closing(&self) -> bool {
        self.state().closing
    }

    /// Inscribe un proceso, salvo que el registro ya esté cerrado.
    fn register(&self, handle: &ProcessHandle, labels: &Labels) -> Option<u64> {
        let mut state = self.state();
        if state.closing {
            return None;
        }
        let id = state.next;
        state.next += 1;
        state.processes.insert(
            id,
            Entry {
                labels: labels.clone(),
                containment: handle.containment().clone(),
                registered_at: Instant::now(),
                remote: handle.remote(),
            },
        );
        self.live.send_replace(state.processes.len());
        Some(id)
    }

    fn unregister(&self, id: u64) {
        let mut state = self.state();
        state.processes.remove(&id);
        self.live.send_replace(state.processes.len());
    }

    /// Cierra el registro y devuelve el mando de todos los procesos que había.
    fn close(&self) -> Vec<ProcessRemote> {
        let mut state = self.state();
        state.closing = true;
        state
            .processes
            .values()
            .map(|entry| entry.remote.clone())
            .collect()
    }

    fn list(&self) -> Vec<ProcessInfo> {
        self.state()
            .processes
            .values()
            .map(|entry| ProcessInfo {
                pid: entry.containment.pid,
                labels: entry.labels.clone(),
                containment: entry.containment.clone(),
                running_for: entry.registered_at.elapsed(),
            })
            .collect()
    }
}

/// Retira un proceso del registro al soltarse, también si el aviso a un observador entró en pánico o la tarea
/// que lo sigue se descartó antes de empezar: así un apagado no se queda esperando a algo que ya no existe.
struct Registration {
    shared: Arc<Shared>,
    id: u64,
}

impl Drop for Registration {
    fn drop(&mut self) {
        self.shared.unregister(self.id);
    }
}

/// El registro central de procesos vivos. Véase la [documentación del módulo](self).
///
/// Se comparte con un `Arc<Supervisor>` (no es `Clone`: **soltar el supervisor mata los procesos**, y debe
/// haber un único dueño de esa decisión). Todos sus métodos toman `&self`.
pub struct Supervisor {
    shared: Arc<Shared>,
}

impl Supervisor {
    /// Un supervisor sin observador.
    #[must_use]
    pub fn new() -> Self {
        Self::with_observer(Arc::new(NoObserver))
    }

    /// Un supervisor que avisa a `observer` de cada proceso que se registra y de cada uno que sale.
    #[must_use]
    pub fn with_observer(observer: Arc<dyn ProcessObserver>) -> Self {
        Self {
            shared: Arc::new(Shared::new(observer)),
        }
    }

    /// Lanza el proceso como [`spawn()`](crate::spawn()) y lo registra con estas `labels`.
    ///
    /// Devuelve el mismo [`ProcessHandle`] que `spawn()`: quien llama sigue siendo dueño de sus eventos y de su
    /// stdin, y **soltarlo mata el árbol**. El registro no lo retiene; solo sabe pedirle que se detenga.
    ///
    /// # Errors
    ///
    /// [`SupervisorError::ShuttingDown`] si el supervisor ya está cerrado: no se lanza nada, o, si el cierre llegó
    /// mientras arrancaba el proceso, se mata el árbol. [`SupervisorError::Process`] si `spawn()` falla.
    pub async fn spawn(
        &self,
        spec: ProcessSpec,
        labels: Labels,
    ) -> Result<ProcessHandle, SupervisorError> {
        if self.shared.is_closing() {
            return Err(SupervisorError::ShuttingDown);
        }
        let handle = crate::spawn::spawn(spec).await?;

        // Desde aquí no hay ningún `await`: o se registra el proceso o se suelta el handle y muere el árbol.
        let Some(id) = self.shared.register(&handle, &labels) else {
            return Err(SupervisorError::ShuttingDown);
        };
        let registration = Registration {
            shared: Arc::clone(&self.shared),
            id,
        };
        // La tarea que sigue al proceso espera a que `on_registered` haya vuelto: `on_exited` nunca se le adelanta.
        let (registered_tx, registered_rx) = oneshot::channel();
        tokio::spawn(follow(
            registration,
            handle.pid(),
            handle.remote(),
            registered_rx,
        ));
        tracing::debug!(pid = handle.pid(), "process registered");
        self.shared
            .observer
            .on_registered(handle.containment(), &labels);
        // Si `on_registered` entró en pánico no se llega aquí y el emisor se suelta sin enviar.
        let _ = registered_tx.send(());
        Ok(handle)
    }

    /// Los procesos vivos, por orden de registro. Es una foto: puede haber cambiado al leerla.
    #[must_use]
    pub fn list(&self) -> Vec<ProcessInfo> {
        self.shared.list()
    }

    /// Detiene todos los procesos a la vez y espera a que hayan salido.
    ///
    /// A cada uno se le aplica la [cancelación escalonada](ProcessHandle::cancel) con esta `grace` (cerrar el
    /// stdin, `SIGTERM` al grupo en Unix, esperar la gracia y matar el árbol), así que el tiempo total es la
    /// gracia, no la suma de las de todos. Pasados `grace` + [`SHUTDOWN_SLACK`] se mata sin más lo que quede, y
    /// vuelve cuando el registro está vacío y se han llamado todos los
    /// [`on_exited`](ProcessObserver::on_exited). Si la causa de salida de un proceso ya estaba fijada por
    /// una petición anterior (un `cancel` con otra gracia, un timeout), esa es la que se queda en su
    /// [`ExitInfo`].
    ///
    /// Es **definitivo**: desde que empieza, [`spawn`](Self::spawn) devuelve
    /// [`SupervisorError::ShuttingDown`]. Llamarlo otra vez, o a la vez desde otra tarea, espera a lo mismo.
    pub async fn shutdown_all(&self, grace: Duration) {
        let remotes = self.shared.close();
        tracing::debug!(
            processes = remotes.len(),
            "shutting down every supervised process"
        );
        for remote in &remotes {
            remote.cancel(grace);
        }

        let mut live = self.shared.live.subscribe();
        let in_time = timeout(
            grace.saturating_add(SHUTDOWN_SLACK),
            live.wait_for(|live| *live == 0),
        )
        .await
        .is_ok();
        if !in_time {
            tracing::warn!(
                remaining = *live.borrow(),
                "processes outlived the shutdown grace: killing them"
            );
            for remote in &remotes {
                remote.kill();
            }
            // `kill` adelanta el final de cualquier detención en marcha: no hay más plazo que esperar.
            let _ = live.wait_for(|live| *live == 0).await;
        }
    }
}

impl Default for Supervisor {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for Supervisor {
    /// Mata el árbol de todos los procesos registrados y no admite más. No espera: las peticiones las atienden
    /// las tareas de cada proceso en cuanto el runtime las ejecuta (y si el runtime se apaga antes, soltar esas
    /// tareas mata igualmente el árbol). Para esperar a que hayan salido, [`Supervisor::shutdown_all`].
    fn drop(&mut self) {
        let remotes = self.shared.close();
        if !remotes.is_empty() {
            tracing::debug!(
                processes = remotes.len(),
                "dropping the supervisor: killing its processes"
            );
        }
        for remote in remotes {
            remote.kill();
        }
    }
}

impl fmt::Debug for Supervisor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let state = self.shared.state();
        f.debug_struct("Supervisor")
            .field("processes", &state.processes.len())
            .field("closing", &state.closing)
            .finish_non_exhaustive()
    }
}

/// Sigue a un proceso hasta que termina y entonces avisa al observador y lo retira del registro. Si
/// `on_registered` entró en pánico (`registered` se cierra sin valor), no avisa de la salida de algo cuyo
/// registro no se llegó a completar, pero lo retira igualmente.
async fn follow(
    registration: Registration,
    pid: u32,
    remote: ProcessRemote,
    registered: oneshot::Receiver<()>,
) {
    let announced = registered.await.is_ok();
    let exit = remote.wait().await;
    if announced {
        registration.shared.observer.on_exited(pid, &exit);
    }
    tracing::debug!(pid, reason = ?exit.reason, "process left the registry");
    // `registration` se suelta aquí (o al propagarse un pánico de `on_exited`) y retira el proceso.
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_are_looked_up_by_name_and_the_last_value_wins() {
        let labels = Labels::new()
            .with("task", "T-1")
            .with("task", "T-2")
            .with("role", "worker");
        assert_eq!(labels.get("task"), Some("T-2"));
        assert_eq!(labels.get("role"), Some("worker"));
        assert_eq!(labels.get("missing"), None);
        assert_eq!(labels.len(), 2);
        assert!(!labels.is_empty());
        assert!(Labels::new().is_empty());
    }

    #[test]
    fn labels_iterate_in_name_order_and_collect_from_pairs() {
        let labels: Labels = [("b", "2"), ("a", "1"), ("c", "3")].into_iter().collect();
        let names: Vec<_> = labels.iter().collect();
        assert_eq!(names, [("a", "1"), ("b", "2"), ("c", "3")]);
    }

    #[test]
    fn the_supervisor_is_shareable_across_tasks() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<Supervisor>();
    }

    #[test]
    fn a_new_supervisor_has_nothing_registered() {
        let supervisor = Supervisor::new();
        assert!(supervisor.list().is_empty());
        assert!(!supervisor.shared.is_closing());
        let shown = format!("{supervisor:?}");
        assert!(shown.contains("processes: 0"), "{shown}");
    }

    #[tokio::test]
    async fn shutting_down_an_empty_supervisor_returns_at_once_and_closes_it() {
        let supervisor = Supervisor::new();
        supervisor.shutdown_all(Duration::from_secs(30)).await;
        assert!(supervisor.shared.is_closing());
        // Y es idempotente.
        supervisor.shutdown_all(Duration::from_secs(30)).await;
    }

    #[test]
    fn unregistering_an_unknown_registration_changes_nothing() {
        let shared = Shared::new(Arc::new(NoObserver));
        shared.unregister(7);
        assert_eq!(*shared.live.subscribe().borrow(), 0);
        assert!(shared.list().is_empty());
    }
}
