//! Inferencia acotada fuera de línea mediante un ejecutable y modelo de whisper.cpp instalado por el usuario.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use super::{DictationBackend, DictationControl, DictationError, DictationEvent};

/// Runtime opcional de whisper.cpp, separado de los proveedores de agentes y sus permisos.
#[derive(Debug, Clone)]
pub(crate) struct LocalWhisper {
    directory: PathBuf,
}

impl LocalWhisper {
    /// Crea una instancia con el directorio indicado o la variable `AF_DICTATION_DIR`.
    pub(crate) fn new(directory: PathBuf) -> Self {
        let directory = std::env::var_os("AF_DICTATION_DIR")
            .map(PathBuf::from)
            .unwrap_or(directory);
        Self { directory }
    }

    fn paths(&self) -> Result<(PathBuf, PathBuf), DictationError> {
        let executable = self.directory.join(if cfg!(windows) {
            "whisper-cli.exe"
        } else {
            "whisper-cli"
        });
        let model = self.directory.join("ggml-base.bin");
        if !executable.is_file() || !model.is_file() {
            return Err(DictationError::MissingRuntime);
        }
        Ok((executable, model))
    }

    /// Transcribe audio local con tiempo y salida acotados, con control de proceso cancelable.
    /// El audio y la salida viven solo en un directorio temporal privado que se elimina antes de retornar.
    pub(crate) fn transcribe_audio(
        &self,
        audio: &Path,
        controls: &mpsc::Receiver<DictationControl>,
    ) -> Result<String, DictationError> {
        let (executable, model) = self.paths()?;
        let scratch = tempfile::tempdir().map_err(|_| DictationError::Transcription)?;
        let output = scratch.path().join("transcript");
        let mut command = Command::new(executable);
        command
            .arg("-m")
            .arg(model)
            .arg("-f")
            .arg(audio)
            .args(["-l", "es", "-t", "2", "-ng", "-nt", "-np", "-otxt", "-of"])
            .arg(&output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let mut child = command.spawn().map_err(|_| DictationError::Transcription)?;
        let started = Instant::now();
        let status = loop {
            if matches!(
                controls.try_recv(),
                Ok(DictationControl::Cancel) | Err(mpsc::TryRecvError::Disconnected)
            ) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(DictationError::Cancelled);
            }
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(DictationError::Transcription);
                }
            }
            if started.elapsed() >= Duration::from_secs(120) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(DictationError::Timeout);
            }
            std::thread::sleep(Duration::from_millis(25));
        };
        if !status.success() {
            return Err(DictationError::Transcription);
        }
        let mut text = String::new();
        File::open(output.with_extension("txt"))
            .map_err(|_| DictationError::Transcription)?
            .take(16 * 1024 + 1)
            .read_to_string(&mut text)
            .map_err(|_| DictationError::Transcription)?;
        if text.len() > 16 * 1024 {
            return Err(DictationError::Transcription);
        }
        let text = text.trim().to_owned();
        if text.is_empty() || matches!(text.as_str(), "[BLANK_AUDIO]" | "[SILENCE]") {
            return Err(DictationError::NoSpeech);
        }
        Ok(text)
    }
}

impl DictationBackend for LocalWhisper {
    fn available(&self) -> bool {
        cfg!(windows)
    }

    fn run(
        &self,
        controls: mpsc::Receiver<DictationControl>,
        events: mpsc::SyncSender<DictationEvent>,
    ) {
        #[cfg(windows)]
        let result = self.paths().and_then(|_| {
            let audio = super::capture::record(&controls, &events)?;
            let _ = events.send(DictationEvent::Transcribing);
            self.transcribe_audio(&audio, &controls)
        });
        #[cfg(not(windows))]
        let result = {
            let _ = controls;
            Err(DictationError::Unsupported)
        };
        let _ = events.send(DictationEvent::Finished(result));
    }
}
