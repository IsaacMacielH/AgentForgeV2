//! Entrada de voz local y opcional. El audio y el texto transcrito son estrictamente
//! temporales y no se registran ni persisten en disco ni en base de datos.

#[cfg(windows)]
mod capture;
mod whisper;

use std::path::PathBuf;
use std::sync::mpsc::{Receiver, SyncSender};
use std::sync::{Arc, Mutex, mpsc};

pub(crate) use whisper::LocalWhisper;

/// Un fallo del dictado, con su mensaje para la interfaz.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DictationError {
    /// Este backend de captura solo está disponible en Windows.
    Unsupported,
    /// Falta el ejecutable o el modelo local opcional.
    MissingRuntime,
    /// No hay un micrófono predeterminado disponible.
    NoMicrophone,
    /// Windows denegó el acceso al dispositivo.
    PermissionDenied,
    /// El dispositivo falló o desapareció.
    Capture,
    /// El silencio o reconocimiento vacío nunca inserta texto inventado.
    NoSpeech,
    /// Falló el almacenamiento local o la inferencia.
    Transcription,
    /// La inferencia acotada superó el plazo.
    Timeout,
    /// La cancelación explícita nunca cambia el borrador.
    Cancelled,
}

impl std::fmt::Display for DictationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unsupported => write!(f, "El dictado integrado está disponible solo en Windows."),
            Self::MissingRuntime => write!(
                f,
                "Falta Whisper local. Ejecuta scripts/install-dictation.ps1 y vuelve a intentarlo."
            ),
            Self::NoMicrophone => write!(f, "No hay un micrófono predeterminado disponible."),
            Self::PermissionDenied => write!(
                f,
                "Permiso de micrófono denegado. Revisa el acceso de aplicaciones de escritorio en Windows."
            ),
            Self::Capture => {
                write!(
                    f,
                    "No se pudo capturar audio. Revisa el micrófono y vuelve a intentarlo."
                )
            }
            Self::NoSpeech => write!(f, "No se reconoció voz. El borrador se conserva."),
            Self::Transcription => write!(
                f,
                "No se pudo transcribir con Whisper local. Revisa su instalación y modelo."
            ),
            Self::Timeout => write!(f, "La transcripción superó dos minutos y se detuvo."),
            Self::Cancelled => write!(f, "Dictado cancelado. El borrador se conserva."),
        }
    }
}

impl std::error::Error for DictationError {}

/// Lo que la interfaz le pide al trabajador.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DictationControl {
    /// Liberar el micrófono y transcribir el audio capturado.
    Finish,
    /// Liberar todos los recursos y descartar esta grabación.
    Cancel,
}

/// Lo que el trabajador confirma.
#[derive(Debug)]
pub(crate) enum DictationEvent {
    /// El micrófono se ha abierto e iniciado.
    Listening,
    /// El micrófono se liberó; la inferencia local está comenzando.
    Transcribing,
    /// Los recursos se han liberado y el resultado está listo para revisarse.
    Finished(Result<String, DictationError>),
}

/// Backend local de entrada de dictado.
pub(crate) trait DictationBackend: Send + Sync {
    /// Si este backend admite captura en la plataforma actual.
    fn available(&self) -> bool {
        true
    }
    /// Ejecuta fuera del hilo de la interfaz. Respeta la cancelación y libera recursos antes de Finished.
    fn run(&self, controls: Receiver<DictationControl>, events: SyncSender<DictationEvent>);
}

/// Estado de presentación del dictado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum DictationState {
    /// En reposo.
    #[default]
    Idle,
    /// Abriendo el micrófono.
    Starting,
    /// Capturando audio real.
    Listening,
    /// Deteniendo la captura o cancelando.
    Stopping,
    /// Micrófono liberado; transcribiendo con Whisper.
    Transcribing,
    /// Transcripción completada con éxito.
    Complete,
    /// Dictado cancelado explícitamente.
    Cancelled,
    /// Error tipado seguro de mostrar.
    Error(DictationError),
}

#[derive(Debug)]
struct Job {
    control: mpsc::Sender<DictationControl>,
    events: mpsc::Receiver<DictationEvent>,
    cancelled: bool,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Job {
    fn drop(&mut self) {
        let _ = self.control.send(DictationControl::Cancel);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

/// Estado efímero de una grabación. El audio y el texto transcrito nunca se persisten aquí.
pub(crate) struct Dictation {
    backend: Arc<dyn DictationBackend>,
    job: Option<Job>,
    state: DictationState,
}

impl Dictation {
    /// Crea un dictado con el backend Whisper predeterminado en el directorio indicado.
    pub(crate) fn new(directory: PathBuf) -> Self {
        Self::with_backend(Arc::new(LocalWhisper::new(directory)))
    }

    /// Enlaza un backend explícito, principalmente para pruebas deterministas.
    pub(crate) fn with_backend(backend: Arc<dyn DictationBackend>) -> Self {
        Self {
            backend,
            job: None,
            state: DictationState::Idle,
        }
    }

    /// Inicia una grabación si no hay otra activa.
    pub(crate) fn start(&mut self) -> Result<(), DictationError> {
        let _ = self.poll();
        if self.active() {
            return Err(DictationError::Capture);
        }
        if !self.backend.available() {
            self.state = DictationState::Error(DictationError::Unsupported);
            return Err(DictationError::Unsupported);
        }
        let backend = self.backend.clone();
        let (control, controls) = mpsc::channel();
        let (events, receiver) = mpsc::sync_channel(4);
        self.state = DictationState::Starting;
        let worker = std::thread::spawn(move || {
            backend.run(controls, events);
        });
        self.job = Some(Job {
            control,
            events: receiver,
            cancelled: false,
            worker: Some(worker),
        });
        Ok(())
    }

    /// Pide detener la grabación y transcribir lo capturado.
    pub(crate) fn finish(&mut self) {
        if let Some(job) = &self.job {
            let _ = job.control.send(DictationControl::Finish);
            self.state = DictationState::Stopping;
        }
    }

    /// Cancela la captura o inferencia en curso.
    pub(crate) fn cancel(&mut self) {
        if let Some(job) = &mut self.job {
            job.cancelled = true;
            let _ = job.control.send(DictationControl::Cancel);
            self.state = DictationState::Stopping;
        } else if self.state == DictationState::Complete {
            self.state = DictationState::Cancelled;
        }
    }

    /// Indica si hay un trabajo activo en curso.
    pub(crate) fn active(&self) -> bool {
        self.job.is_some()
    }

    /// Recoge lo que haya pasado y devuelve el texto una sola vez.
    pub(crate) fn poll(&mut self) -> Option<String> {
        let job = self.job.as_ref()?;
        let mut output = None;
        loop {
            match job.events.try_recv() {
                Ok(DictationEvent::Listening) if !job.cancelled => {
                    self.state = DictationState::Listening;
                }
                Ok(DictationEvent::Transcribing) if !job.cancelled => {
                    self.state = DictationState::Transcribing;
                }
                Ok(DictationEvent::Finished(result)) => {
                    self.state = if job.cancelled {
                        DictationState::Cancelled
                    } else {
                        match result {
                            Ok(text) if !text.trim().is_empty() => {
                                output = Some(text);
                                DictationState::Complete
                            }
                            Ok(_) => DictationState::Error(DictationError::NoSpeech),
                            Err(DictationError::Cancelled) => DictationState::Cancelled,
                            Err(error) => DictationState::Error(error),
                        }
                    };
                    self.job = None;
                    break;
                }
                Ok(_) => {}
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.state = if job.cancelled {
                        DictationState::Cancelled
                    } else {
                        DictationState::Error(DictationError::Capture)
                    };
                    self.job = None;
                    break;
                }
            }
        }
        output
    }

    /// Devuelve el código de estado y el mensaje de error si aplica.
    pub(crate) fn status(&self) -> (&'static str, Option<String>) {
        match self.state {
            DictationState::Idle => ("idle", None),
            DictationState::Starting => ("starting", None),
            DictationState::Listening => ("listening", None),
            DictationState::Stopping => ("stopping", None),
            DictationState::Transcribing => ("transcribing", None),
            DictationState::Complete => ("complete", None),
            DictationState::Cancelled => ("cancelled", None),
            DictationState::Error(err) => ("error", Some(err.to_string())),
        }
    }
}

#[cfg(feature = "e2e")]
#[derive(Debug)]
struct MockBackend {
    text: String,
}

#[cfg(feature = "e2e")]
impl DictationBackend for MockBackend {
    fn available(&self) -> bool {
        true
    }

    fn run(&self, controls: Receiver<DictationControl>, events: SyncSender<DictationEvent>) {
        std::thread::sleep(std::time::Duration::from_millis(120));
        if matches!(
            controls.try_recv(),
            Ok(DictationControl::Cancel) | Err(mpsc::TryRecvError::Disconnected)
        ) {
            let _ = events.send(DictationEvent::Finished(Err(DictationError::Cancelled)));
            return;
        }
        let _ = events.send(DictationEvent::Listening);
        let finished = loop {
            match controls.recv_timeout(std::time::Duration::from_millis(25)) {
                Ok(DictationControl::Finish) => break true,
                Ok(DictationControl::Cancel) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                    let _ = events.send(DictationEvent::Finished(Err(DictationError::Cancelled)));
                    return;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        };
        if finished {
            let _ = events.send(DictationEvent::Transcribing);
            std::thread::sleep(std::time::Duration::from_millis(120));
            if matches!(
                controls.try_recv(),
                Ok(DictationControl::Cancel) | Err(mpsc::TryRecvError::Disconnected)
            ) {
                let _ = events.send(DictationEvent::Finished(Err(DictationError::Cancelled)));
                return;
            }
            let _ = events.send(DictationEvent::Finished(Ok(self.text.clone())));
        }
    }
}

/// El dictado de esta ventana. El audio no sale de aquí.
pub(crate) struct Handle {
    inner: Mutex<Inner>,
}

struct Inner {
    dictation: Dictation,
    /// El texto ya transcrito, hasta que el compositor lo recoja.
    text: Option<String>,
    error: Option<String>,
}

impl Handle {
    /// Crea el manejador de dictado. En modo `e2e` con `AF_E2E_DICTATION_TEXT` simula la transcripción.
    pub(crate) fn new(data_dir: PathBuf) -> Self {
        #[cfg(feature = "e2e")]
        if let Ok(text) = std::env::var("AF_E2E_DICTATION_TEXT") {
            if !text.is_empty() {
                let dictation = Dictation::with_backend(Arc::new(MockBackend { text }));
                return Self {
                    inner: Mutex::new(Inner {
                        dictation,
                        text: None,
                        error: None,
                    }),
                };
            }
        }
        let dictation = Dictation::new(data_dir.join("dictado"));
        Self {
            inner: Mutex::new(Inner {
                dictation,
                text: None,
                error: None,
            }),
        }
    }
}

/// Respuesta devuelta por `dictation_status`.
#[derive(Debug, Clone, serde::Serialize)]
pub(crate) struct DictationStatusResponse {
    pub(crate) state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<String>,
}

/// Consulta el estado actual del dictado.
#[tauri::command]
pub(crate) fn dictation_status(
    handle: tauri::State<'_, Handle>,
) -> Result<DictationStatusResponse, String> {
    let mut inner = handle.inner.lock().map_err(|e| e.to_string())?;
    if let Some(text) = inner.dictation.poll() {
        inner.text = Some(text);
    }
    let (state, error) = inner.dictation.status();
    if error.is_some() {
        inner.error = error.clone();
    }
    Ok(DictationStatusResponse { state, error })
}

/// Comienza una grabación de audio desde el micrófono predeterminado.
#[tauri::command]
pub(crate) fn dictation_start(handle: tauri::State<'_, Handle>) -> Result<(), String> {
    let mut inner = handle.inner.lock().map_err(|e| e.to_string())?;
    let _ = inner.dictation.poll();
    if inner.dictation.active() {
        return Err("Ya hay un dictado en curso.".to_owned());
    }
    inner.text = None;
    inner.error = None;
    inner.dictation.start().map_err(|e| e.to_string())?;
    Ok(())
}

/// Detiene la grabación y espera la transcripción de Whisper hasta 130 segundos.
#[tauri::command]
pub(crate) async fn dictation_stop(handle: tauri::State<'_, Handle>) -> Result<String, String> {
    {
        let mut inner = handle.inner.lock().map_err(|e| e.to_string())?;
        inner.dictation.finish();
    }

    let started = std::time::Instant::now();
    let max_duration = std::time::Duration::from_secs(130);

    loop {
        {
            let mut inner = handle.inner.lock().map_err(|e| e.to_string())?;
            if let Some(text) = inner.dictation.poll() {
                inner.text = Some(text);
            }
            if !inner.dictation.active() {
                let (state, err) = inner.dictation.status();
                if let Some(err_msg) = err {
                    return Err(err_msg);
                }
                if state == "cancelled" {
                    return Err(DictationError::Cancelled.to_string());
                }
                if let Some(text) = inner.text.take() {
                    return Ok(text);
                }
                if state == "complete" {
                    return Ok(String::new());
                }
                return Err(DictationError::NoSpeech.to_string());
            }
        }

        if started.elapsed() >= max_duration {
            let mut inner = handle.inner.lock().map_err(|e| e.to_string())?;
            inner.dictation.cancel();
            return Err(DictationError::Timeout.to_string());
        }

        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
}

/// Cancela el dictado actual y descarta cualquier audio o texto intermedio.
#[tauri::command]
pub(crate) fn dictation_cancel(handle: tauri::State<'_, Handle>) -> Result<(), String> {
    let mut inner = handle.inner.lock().map_err(|e| e.to_string())?;
    inner.dictation.cancel();
    inner.text = None;
    inner.error = None;
    Ok(())
}
