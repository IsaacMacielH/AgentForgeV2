//! Captura WASAPI en el trabajador que la posee; soltar el stream libera el micrófono.

use std::io::Write;
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SizedSample};

use super::{DictationControl, DictationError, DictationEvent};

const RATE: usize = 16_000;
const MAX_SAMPLES: usize = RATE * 60;

#[derive(Default)]
struct Audio {
    samples: Vec<i16>,
    phase: usize,
    sum: f32,
    count: usize,
}

impl Audio {
    fn push<T: Sample>(&mut self, data: &[T], channels: usize, rate: usize)
    where
        f32: FromSample<T>,
    {
        for frame in data.chunks_exact(channels) {
            self.sum += frame
                .iter()
                .map(|sample| f32::from_sample(*sample))
                .sum::<f32>()
                / channels as f32;
            self.count += 1;
            self.phase += RATE;
            if self.phase >= rate {
                self.phase %= rate;
                if self.samples.len() < MAX_SAMPLES {
                    self.samples.push(
                        ((self.sum / self.count as f32).clamp(-1.0, 1.0) * i16::MAX as f32) as i16,
                    );
                }
                self.sum = 0.0;
                self.count = 0;
            }
        }
    }
}

fn capture_error(error: impl std::fmt::Display) -> DictationError {
    let msg = error.to_string();
    if msg.to_lowercase().contains("permission") || msg.to_lowercase().contains("access") {
        DictationError::PermissionDenied
    } else {
        DictationError::Capture
    }
}

fn stream<T: SizedSample>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    audio: Arc<Mutex<Audio>>,
    errors: mpsc::SyncSender<DictationError>,
) -> Result<cpal::Stream, DictationError>
where
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let rate = config.sample_rate as usize;
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                if let Ok(mut buffer) = audio.lock() {
                    buffer.push(data, channels, rate);
                }
            },
            move |error| {
                let _ = errors.try_send(capture_error(error));
            },
            Some(Duration::from_secs(5)),
        )
        .map_err(capture_error)
}

pub(super) fn record(
    controls: &mpsc::Receiver<DictationControl>,
    events: &mpsc::SyncSender<DictationEvent>,
) -> Result<tempfile::TempPath, DictationError> {
    match controls.try_recv() {
        Ok(DictationControl::Cancel) | Err(mpsc::TryRecvError::Disconnected) => {
            return Err(DictationError::Cancelled);
        }
        Ok(DictationControl::Finish) => return Err(DictationError::NoSpeech),
        Err(mpsc::TryRecvError::Empty) => {}
    }
    let device = cpal::default_host()
        .default_input_device()
        .ok_or(DictationError::NoMicrophone)?;
    let supported = device.default_input_config().map_err(capture_error)?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    if config.channels == 0 || config.sample_rate < RATE as u32 {
        return Err(DictationError::Capture);
    }
    let audio = Arc::new(Mutex::new(Audio {
        samples: Vec::with_capacity(MAX_SAMPLES),
        ..Audio::default()
    }));
    let (errors, error) = mpsc::sync_channel(1);
    let stream = match format {
        cpal::SampleFormat::F32 => stream::<f32>(&device, config, audio.clone(), errors),
        cpal::SampleFormat::I16 => stream::<i16>(&device, config, audio.clone(), errors),
        cpal::SampleFormat::U16 => stream::<u16>(&device, config, audio.clone(), errors),
        cpal::SampleFormat::I32 => stream::<i32>(&device, config, audio.clone(), errors),
        _ => Err(DictationError::Capture),
    }?;
    stream.play().map_err(capture_error)?;
    let _ = events.send(DictationEvent::Listening);
    let started = Instant::now();
    loop {
        if let Ok(error) = error.try_recv() {
            return Err(error);
        }
        match controls.recv_timeout(Duration::from_millis(25)) {
            Ok(DictationControl::Finish) => break,
            Ok(DictationControl::Cancel) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(DictationError::Cancelled);
            }
            Err(mpsc::RecvTimeoutError::Timeout)
                if started.elapsed() >= Duration::from_secs(60) =>
            {
                break;
            }
            Err(_) => {}
        }
    }
    drop(stream);
    let buffer = audio.lock().map_err(|_| DictationError::Capture)?;
    if buffer.samples.len() < RATE / 4
        || !buffer
            .samples
            .iter()
            .any(|sample| sample.unsigned_abs() > 160)
    {
        return Err(DictationError::NoSpeech);
    }
    let mut file =
        tempfile::NamedTempFile::with_suffix(".wav").map_err(|_| DictationError::Capture)?;
    let size = (buffer.samples.len() * 2) as u32;
    let mut header = Vec::with_capacity(44);
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&(36 + size).to_le_bytes());
    header.extend_from_slice(b"WAVEfmt ");
    header.extend_from_slice(&16_u32.to_le_bytes());
    header.extend_from_slice(&1_u16.to_le_bytes());
    header.extend_from_slice(&1_u16.to_le_bytes());
    header.extend_from_slice(&(RATE as u32).to_le_bytes());
    header.extend_from_slice(&(RATE as u32 * 2).to_le_bytes());
    header.extend_from_slice(&2_u16.to_le_bytes());
    header.extend_from_slice(&16_u16.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&size.to_le_bytes());
    file.write_all(&header)
        .map_err(|_| DictationError::Capture)?;
    let bytes: Vec<u8> = buffer
        .samples
        .iter()
        .flat_map(|sample| sample.to_le_bytes())
        .collect();
    file.write_all(&bytes)
        .map_err(|_| DictationError::Capture)?;
    file.flush().map_err(|_| DictationError::Capture)?;
    Ok(close_recording(file))
}

fn close_recording(file: tempfile::NamedTempFile) -> tempfile::TempPath {
    // Whisper's Windows decoder cannot read the WAV while our writable handle
    // is open. TempPath closes it while retaining automatic cleanup ownership.
    file.into_temp_path()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_closes_writer_before_inference_and_keeps_cleanup() {
        use std::os::windows::fs::OpenOptionsExt;

        let mut file = tempfile::NamedTempFile::with_suffix(".wav").expect("temporary audio");
        file.write_all(b"recorded audio").expect("write audio");
        file.flush().expect("flush audio");
        let path = close_recording(file);
        let saved_path = path.to_path_buf();
        // An exclusive reader fails if capture still owns an open handle.
        let reader = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .expect("capture writer must be closed before decoding");
        drop(reader);
        assert_eq!(
            std::fs::read(&path).expect("audio remains available"),
            b"recorded audio"
        );
        drop(path);
        assert!(
            !saved_path.exists(),
            "audio must be removed after inference"
        );
    }

    #[test]
    fn microphone_resampling_preserves_tone_duration_and_bounds_audio() {
        for rate in [16_000, 44_100, 48_000] {
            let input: Vec<f32> = (0..rate)
                .flat_map(|frame| {
                    let sample =
                        (frame as f32 * std::f32::consts::TAU * 440.0 / rate as f32).sin() * 0.5;
                    [sample, sample]
                })
                .collect();
            let mut audio = Audio::default();
            // Fragmented stereo input must keep the same duration and voice frequencies.
            for chunk in input.chunks(512) {
                audio.push(chunk, 2, rate);
            }
            assert_eq!(audio.samples.len(), RATE);
            let crossings = audio
                .samples
                .windows(2)
                .filter(|pair| pair[0] <= 0 && pair[1] > 0)
                .count();
            assert!((439..=441).contains(&crossings), "440 Hz tone at {rate}");
            assert!(
                audio
                    .samples
                    .iter()
                    .any(|sample| sample.unsigned_abs() > 15_000)
            );
        }
        let mut audio = Audio::default();
        audio.push(&vec![0.5_f32; MAX_SAMPLES + 100], 1, RATE);
        assert_eq!(audio.samples.len(), MAX_SAMPLES);
    }
}
