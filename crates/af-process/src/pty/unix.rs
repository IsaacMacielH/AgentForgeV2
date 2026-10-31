//! portable-pty para allocation/resize; launch propio preserva env_clear sin SHELL implícito.
use std::fs::{File, OpenOptions};
use std::io::{self, Read};
use std::os::fd::FromRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};

use crate::{ProcessError, ProcessSpec, Result};
use portable_pty::{MasterPty, PtySize, native_pty_system};

pub(super) struct Terminal {
    master: Box<dyn MasterPty + Send>,
    reader: Box<dyn Read + Send>,
    writer: Option<File>,
    child: Child,
}
fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    }
}
fn backend_error() -> io::Error {
    io::Error::other("Unix PTY backend operation failed")
}
impl Terminal {
    pub fn launch(spec: &ProcessSpec, cols: u16, rows: u16) -> Result<Self> {
        Self::launch_native(spec, cols, rows).map_err(|source| ProcessError::Spawn {
            program: spec.program.path().to_owned(),
            source,
        })
    }
    fn launch_native(spec: &ProcessSpec, cols: u16, rows: u16) -> io::Result<Self> {
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|_| backend_error())?;
        let fd = pair.master.as_raw_fd().ok_or_else(backend_error)?;
        // SAFETY: descriptor prestado de master vivo; solo cambia flags de su propia descripción abierta.
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags == -1 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: mismo descriptor válido. NO cambia la configuración del extremo slave.
        if unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == -1 {
            return Err(io::Error::last_os_error());
        }
        // No usar take_writer de portable-pty: su destructor inyecta newline + VEOF.
        // SAFETY: duplica descriptor vivo con propiedad nueva y CLOEXEC.
        let duplicate = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 0) };
        if duplicate == -1 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: duplicate nuevo y único, propiedad transferida a File exactamente una vez.
        let writer = unsafe { File::from_raw_fd(duplicate) };
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|_| backend_error())?;
        let tty = pair.master.tty_name().ok_or_else(backend_error)?;
        let slave = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOCTTY | libc::O_CLOEXEC)
            .open(tty)?;
        let mut command = Command::new(spec.program.path());
        if let Some(script) = spec.program.script() {
            command.arg(script);
        }
        command
            .args(&spec.args)
            .current_dir(&spec.cwd)
            .env_clear()
            .envs(spec.env.iter())
            .stdin(Stdio::from(slave.try_clone()?))
            .stdout(Stdio::from(slave.try_clone()?))
            .stderr(Stdio::from(slave));
        // SAFETY: pre_exec solo ejecuta syscalls async-signal-safe, sin asignaciones/locks/logs.
        // setsid establece PGID=PID antes de exec; stdin es el slave preparado por Command.
        unsafe {
            command.pre_exec(|| {
                for signal in [
                    libc::SIGCHLD,
                    libc::SIGHUP,
                    libc::SIGINT,
                    libc::SIGQUIT,
                    libc::SIGTERM,
                    libc::SIGALRM,
                ] {
                    libc::signal(signal, libc::SIG_DFL);
                }
                let mut signals = std::mem::zeroed();
                libc::sigemptyset(&mut signals);
                if libc::sigprocmask(libc::SIG_SETMASK, &signals, std::ptr::null_mut()) == -1 {
                    return Err(io::Error::last_os_error());
                }
                if libc::setsid() == -1 || libc::ioctl(0, libc::TIOCSCTTY as _, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let child = command.spawn()?;
        drop(pair.slave);
        Ok(Self {
            master: pair.master,
            reader,
            writer: Some(writer),
            child,
        })
    }
    pub fn pid(&self) -> u32 {
        self.child.id()
    }
    pub fn take_writer(&mut self) -> io::Result<File> {
        self.writer
            .take()
            .ok_or_else(|| io::Error::other("PTY writer already taken"))
    }
    pub fn close_input(&mut self) {
        self.writer.take();
    }
    pub fn resize(&mut self, request: super::Resize) {
        let result = self
            .master
            .resize(size(request.cols, request.rows))
            .map_err(|_| ProcessError::Pty(backend_error()));
        let _ = request.reply.send(result);
    }
    pub fn resizing(&mut self) -> bool {
        false
    }
    pub fn try_wait(&mut self) -> io::Result<Option<(Option<i32>, Option<i32>)>> {
        let mut information = std::mem::MaybeUninit::<libc::siginfo_t>::zeroed();
        // SAFETY: espera solo al hijo propio; WNOWAIT reserva PID/PGID hasta acabar cleanup.
        // WNOHANG no espera y el buffer de salida tiene tamaño/alineación siginfo_t.
        let result = unsafe {
            libc::waitid(
                libc::P_PID,
                self.child.id() as libc::id_t,
                information.as_mut_ptr(),
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            )
        };
        if result == -1 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: waitid escribió siginfo o dejó el buffer a cero con WNOHANG.
        let information = unsafe { information.assume_init() };
        // SAFETY: si_pid es válido para siginfo de waitid, incluyendo PID cero cuando no terminó.
        if unsafe { information.si_pid() } == 0 {
            return Ok(None);
        }
        // SAFETY: con PID no cero, waitid informa si_status del hijo terminado.
        let status = unsafe { information.si_status() };
        Ok(Some(if information.si_code == libc::CLD_EXITED {
            (Some(status), None)
        } else {
            (None, Some(status))
        }))
    }
    fn signal(&self, signal: i32) {
        // SAFETY: grupo establecido antes de exec, no es el grupo del dueño. Se conserva hasta cleanup.
        let _ = unsafe { libc::killpg(self.child.id() as libc::pid_t, signal) };
    }
    pub fn kill_tree(&self) {
        self.signal(libc::SIGKILL);
    }
    pub fn terminate_tree(&self) {
        self.signal(libc::SIGTERM);
    }
    pub fn begin_close(&mut self) {
        self.close_input();
    }
    pub fn close_finished(&self) -> bool {
        true
    }
}
impl Read for Terminal {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.reader.read(buffer)
    }
}
impl Drop for Terminal {
    fn drop(&mut self) {
        self.kill_tree();
        let _ = self.child.wait();
    }
}
