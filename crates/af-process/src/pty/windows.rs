//! ConPTY nativo: lanzamiento suspendido, Job antes de ResumeThread y cierre drenado.
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, Read, Write};
use std::mem::{size_of, size_of_val};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;

use windows::Win32::Foundation::{
    ERROR_BROKEN_PIPE, ERROR_NO_DATA, GENERIC_READ, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
    WAIT_TIMEOUT,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_SHARE_NONE,
    OPEN_EXISTING, PIPE_ACCESS_OUTBOUND, WriteFile,
};
use windows::Win32::System::Console::{COORD, HPCON};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject,
};
use windows::Win32::System::Pipes::{
    CreateNamedPipeW, CreatePipe, PIPE_NOWAIT, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
    PeekNamedPipe,
};
use windows::Win32::System::Threading::{
    CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DeleteProcThreadAttributeList,
    EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess, InitializeProcThreadAttributeList,
    LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, PROCESS_INFORMATION,
    ResumeThread, STARTF_USESTDHANDLES, STARTUPINFOEXW, TerminateProcess,
    UpdateProcThreadAttribute, WaitForSingleObject,
};
use windows::core::{PCWSTR, PWSTR};

use super::conpty_loader;
use crate::{ProcessError, ProcessSpec, Result};

fn os_error(error: windows::core::Error) -> io::Error {
    // Solo código del SO; nunca CommandBuilder ni texto que pueda incluir argv.
    io::Error::from_raw_os_error(error.code().0 & 0xffff)
}
fn handle(owner: &impl AsRawHandle) -> HANDLE {
    HANDLE(owner.as_raw_handle())
}
fn owned(raw: HANDLE) -> OwnedHandle {
    // SAFETY: solo se llama con handles nuevos válidos de APIs que transfieren propiedad.
    unsafe { OwnedHandle::from_raw_handle(raw.0) }
}
fn wide(value: &OsStr) -> io::Result<Vec<u16>> {
    let mut result: Vec<u16> = value.encode_wide().collect();
    if result.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "NUL in process configuration",
        ));
    }
    result.push(0);
    Ok(result)
}

/// Quote de argv de Windows (CRT/CommandLineToArgvW), sin shell ni conversión UTF-8.
fn quoted(value: &OsStr) -> io::Result<Vec<u16>> {
    let source = wide(value)?;
    // Como `std::process::Command`: solo entrecomilla lo que lo necesita. `wsl.exe` no quita las
    // comillas de sus opciones (`"-d"` no es `-d`).
    let plain = source.len() > 1
        && source[source.len() - 2] != u16::from(b'\\')
        && source[..source.len() - 1].iter().all(|&unit| {
            unit != u16::from(b' ') && unit != u16::from(b'\t') && unit != u16::from(b'"')
        });
    if plain {
        return Ok(source[..source.len() - 1].to_vec());
    }
    let mut result = vec![b'"' as u16];
    let mut slashes = 0;
    for &unit in &source[..source.len() - 1] {
        if unit == b'\\' as u16 {
            slashes += 1;
            continue;
        }
        if unit == b'"' as u16 {
            result.extend(std::iter::repeat_n(b'\\' as u16, slashes * 2 + 1));
        } else {
            result.extend(std::iter::repeat_n(b'\\' as u16, slashes));
        }
        slashes = 0;
        result.push(unit);
    }
    result.extend(std::iter::repeat_n(b'\\' as u16, slashes * 2));
    result.push(b'"' as u16);
    Ok(result)
}

struct Console(HPCON);
impl Drop for Console {
    fn drop(&mut self) {
        // SAFETY: HPCON válido, propiedad exclusiva. Otro hilo drena salida durante este cierre.
        unsafe {
            (conpty_loader::api().close)(self.0);
        }
    }
}
struct Attributes {
    // Mantiene memoria alineada y viva hasta DeleteProcThreadAttributeList.
    _storage: Vec<usize>,
    list: LPPROC_THREAD_ATTRIBUTE_LIST,
}
impl Attributes {
    fn new(console: HPCON) -> io::Result<Self> {
        let mut bytes = 0;
        // SAFETY: consulta de tamaño documentada; primer fallo esperado con lista nula.
        let _ = unsafe { InitializeProcThreadAttributeList(None, 1, None, &mut bytes) };
        if bytes == 0 {
            return Err(io::Error::other("attribute list size unavailable"));
        }
        let mut storage = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let list = LPPROC_THREAD_ATTRIBUTE_LIST(storage.as_mut_ptr().cast());
        // SAFETY: almacenamiento alineado con tamaño devuelto por el SO y propiedad local.
        unsafe { InitializeProcThreadAttributeList(Some(list), 1, None, &mut bytes) }
            .map_err(os_error)?;
        let attributes = Self {
            _storage: storage,
            list,
        };
        // SAFETY: lista inicializada; atributo HPCON usa el valor del handle, no su dirección.
        unsafe {
            UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                Some(console.0 as *const _),
                size_of::<HPCON>(),
                None,
                None,
            )
        }
        .map_err(os_error)?;
        Ok(attributes)
    }
}
impl Drop for Attributes {
    fn drop(&mut self) {
        // SAFETY: lista inicializada y todavía almacenada en _storage.
        unsafe {
            DeleteProcThreadAttributeList(self.list);
        }
    }
}

/// Server byte pipe NOWAIT: write devuelve cantidad parcial/0 sin esperar al hijo.
pub(super) struct Input(Arc<OwnedHandle>);
impl Write for Input {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let mut written = 0;
        // SAFETY: handle vivo, buffer prestado durante operación síncrona no bloqueante.
        match unsafe {
            WriteFile(
                handle(self.0.as_ref()),
                Some(bytes),
                Some(&mut written),
                None,
            )
        } {
            Ok(()) if written == 0 && !bytes.is_empty() => Err(io::ErrorKind::WouldBlock.into()),
            Ok(()) => Ok(written as usize),
            Err(error) => Err(os_error(error)),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn input_pipe() -> io::Result<(Input, OwnedHandle)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = format!(
        r"\\.\pipe\af-pty-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    );
    let name = wide(OsStr::new(&name))?;
    // SAFETY: NUL terminado, server único local, sin handles heredables ni pointers persistentes.
    let server = unsafe {
        CreateNamedPipeW(
            PCWSTR(name.as_ptr()),
            PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE | PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            65536,
            65536,
            0,
            None,
        )
    };
    if server == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    let server = owned(server);
    // SAFETY: mismo nombre local; apertura del cliente conecta el pipe ya creado.
    let client = unsafe {
        CreateFileW(
            PCWSTR(name.as_ptr()),
            GENERIC_READ.0,
            FILE_SHARE_NONE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
    }
    .map_err(os_error)?;
    Ok((Input(Arc::new(server)), owned(client)))
}

enum LaunchFailure {
    Spawn(io::Error),
    Containment(io::Error),
}
impl From<io::Error> for LaunchFailure {
    fn from(error: io::Error) -> Self {
        Self::Spawn(error)
    }
}

pub(super) struct Terminal {
    process: Option<OwnedHandle>,
    job: Option<OwnedHandle>,
    pid: u32,
    console: Option<Arc<Console>>,
    resizing: Option<thread::JoinHandle<()>>,
    close: Option<thread::JoinHandle<()>>,
    output: File,
    input: Option<Input>,
    keep_input: Option<Arc<OwnedHandle>>,
}
impl Terminal {
    pub fn launch(spec: &ProcessSpec, cols: u16, rows: u16) -> Result<Self> {
        Self::launch_native(spec, cols, rows).map_err(|failure| match failure {
            LaunchFailure::Spawn(source) => ProcessError::Spawn {
                program: spec.program.path().to_owned(),
                source,
            },
            LaunchFailure::Containment(source) => ProcessError::Containment(source),
        })
    }
    fn launch_native(
        spec: &ProcessSpec,
        cols: u16,
        rows: u16,
    ) -> std::result::Result<Self, LaunchFailure> {
        let executable = wide(spec.program.path().as_os_str())?;
        let cwd = wide(spec.cwd.as_os_str())?;
        // Un CLI de una distro de WSL se lanza como en `spawn`: `wsl.exe -d … --cd … --exec …`, con
        // las variables de Linux por `WSLENV`. El terminal es el de `wsl.exe`.
        let wsl = spec
            .program
            .wsl()
            .map(|target| target.launch(&spec.cwd, &spec.args, &spec.env));
        let args: Vec<&std::ffi::OsStr> = match &wsl {
            Some(launch) => launch.args.iter().map(|arg| arg.as_os_str()).collect(),
            None => spec
                .program
                .script()
                .map(|path| path.as_os_str())
                .into_iter()
                .chain(spec.args.iter().map(|arg| arg.as_os_str()))
                .collect(),
        };
        let env: Vec<(&std::ffi::OsStr, &std::ffi::OsStr)> = match &wsl {
            Some(launch) => launch
                .env
                .iter()
                .map(|(name, value)| (name.as_os_str(), value.as_os_str()))
                .collect(),
            None => spec.env.iter().collect(),
        };
        let mut argv = quoted(spec.program.path().as_os_str())?;
        for arg in args {
            argv.push(b' ' as u16);
            argv.extend(quoted(arg)?);
        }
        argv.push(0);
        if argv.len() > 32767 {
            return Err(
                io::Error::new(io::ErrorKind::InvalidInput, "command line too long").into(),
            );
        }
        let mut vars = Vec::new();
        for (name, value) in env {
            let mut name = wide(name)?;
            name.pop();
            if name.is_empty() || name.contains(&(b'=' as u16)) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "invalid environment name",
                )
                .into());
            }
            let value = wide(value)?;
            name.push(b'=' as u16);
            name.extend(value);
            vars.push(name);
        }
        // CreateProcessW exige bloque ordenado sin distinguir mayúsculas.
        vars.sort_by_cached_key(|entry| String::from_utf16_lossy(entry).to_uppercase());
        let mut environment: Vec<u16> = vars.into_iter().flatten().collect();
        environment.push(0);
        if environment.len() == 1 {
            environment.push(0);
        }
        let (input, child_input) = input_pipe()?;
        let mut read = HANDLE::default();
        let mut write = HANDLE::default();
        // SAFETY: pointers válidos, handles nuevos no heredables; ambos se envuelven inmediatamente.
        unsafe { CreatePipe(&mut read, &mut write, None, 65536) }.map_err(os_error)?;
        let output = File::from(owned(read));
        let child_output = owned(write);
        let mut console = HPCON::default();
        // SAFETY: pipes abiertos para toda la llamada; ConPTY conserva sus extremos internos y
        // escribe el nuevo HPCON en `console`, que sigue vivo.
        unsafe {
            (conpty_loader::api().create)(
                COORD {
                    X: cols as i16,
                    Y: rows as i16,
                },
                handle(&child_input),
                handle(&child_output),
                0,
                &mut console,
            )
        }
        .ok()
        .map_err(os_error)?;
        let mut terminal = Self {
            process: None,
            job: None,
            pid: 0,
            console: Some(Arc::new(Console(console))),
            resizing: None,
            close: None,
            output,
            keep_input: Some(Arc::clone(&input.0)),
            input: Some(input),
        };

        // SAFETY: Job nuevo no heredable; propiedad RAII a partir de aquí.
        terminal.job = Some(owned(
            unsafe { CreateJobObjectW(None, PCWSTR::null()) }
                .map_err(|error| LaunchFailure::Containment(os_error(error)))?,
        ));
        let job = handle(
            terminal
                .job
                .as_ref()
                .ok_or_else(|| io::Error::other("missing Job"))?,
        );
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: Job vivo y estructura con tamaño exacto, solo durante llamada.
        unsafe {
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of_val(&limits) as u32,
            )
        }
        .map_err(|error| LaunchFailure::Containment(os_error(error)))?;
        let attributes = Attributes::new(console)?;
        let mut startup = STARTUPINFOEXW::default();
        startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        startup.lpAttributeList = attributes.list;
        // No copiar std handles redirigidos del host: el cliente debe conectarse a ConPTY.
        // Mismo patrón que microsoft/node-pty, con handles nulos explícitos.
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        startup.StartupInfo.hStdInput = HANDLE::default();
        startup.StartupInfo.hStdOutput = HANDLE::default();
        startup.StartupInfo.hStdError = HANDLE::default();
        let mut process = PROCESS_INFORMATION::default();
        // SAFETY: todos los buffers/pointers viven hasta retorno. lpApplicationName es explícito.
        // Hijo suspendido: todavía no puede crear descendientes fuera del Job.
        unsafe {
            CreateProcessW(
                PCWSTR(executable.as_ptr()),
                Some(PWSTR(argv.as_mut_ptr())),
                None,
                None,
                false,
                CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                Some(environment.as_ptr().cast()),
                PCWSTR(cwd.as_ptr()),
                &startup.StartupInfo,
                &mut process,
            )
        }
        .map_err(os_error)?;
        terminal.process = Some(owned(process.hProcess));
        terminal.pid = process.dwProcessId;
        let thread = owned(process.hThread);
        // SAFETY: proceso aún suspendido y Job configurado; cualquier error activa cleanup de Terminal.
        unsafe { AssignProcessToJobObject(job, process.hProcess) }
            .map_err(|error| LaunchFailure::Containment(os_error(error)))?;
        // SAFETY: hilo principal propio suspendido; Job ya asignado.
        if unsafe { ResumeThread(handle(&thread)) } == u32::MAX {
            return Err(LaunchFailure::Containment(io::Error::last_os_error()));
        }
        drop(child_input);
        drop(child_output);
        Ok(terminal)
    }
    pub fn pid(&self) -> u32 {
        self.pid
    }
    pub fn take_writer(&mut self) -> io::Result<Input> {
        self.input
            .take()
            .ok_or_else(|| io::Error::other("PTY writer already taken"))
    }
    pub fn close_input(&mut self) {
        self.input.take();
        self.keep_input.take();
    }
    pub fn resize(&mut self, size: super::Resize) {
        let Some(console) = self.console.as_ref().cloned() else {
            let _ = size.reply.send(Err(ProcessError::PtyClosed));
            return;
        };
        // Resize puede esperar a ConPTY; no impedir que supervisor lea, mate o cierre el árbol.
        self.resizing = Some(thread::spawn(move || {
            // SAFETY: Arc conserva HPCON vivo hasta finalizar resize; cierre espera esta referencia.
            let result = unsafe {
                (conpty_loader::api().resize)(
                    console.0,
                    COORD {
                        X: size.cols as i16,
                        Y: size.rows as i16,
                    },
                )
            }
            .ok()
            .map_err(|error| ProcessError::Pty(os_error(error)));
            let _ = size.reply.send(result);
        }));
    }
    pub fn resizing(&mut self) -> bool {
        if self
            .resizing
            .as_ref()
            .is_some_and(|thread| thread.is_finished())
            && let Some(thread) = self.resizing.take()
        {
            let _ = thread.join();
        }
        self.resizing.is_some()
    }
    pub fn try_wait(&mut self) -> io::Result<Option<(Option<i32>, Option<i32>)>> {
        let process = handle(self.process.as_ref().ok_or(io::ErrorKind::BrokenPipe)?);
        // SAFETY: handle válido; timeout cero no espera. Usar estado, no STILL_ACTIVE (259 puede ser exit code).
        let state = unsafe { WaitForSingleObject(process, 0) };
        if state == WAIT_TIMEOUT {
            return Ok(None);
        }
        if state != WAIT_OBJECT_0 {
            return Err(io::Error::last_os_error());
        }
        let mut code = 0;
        // SAFETY: proceso señalado y buffer de salida válido.
        unsafe { GetExitCodeProcess(process, &mut code) }.map_err(os_error)?;
        Ok(Some((Some(code as i32), None)))
    }
    pub fn kill_tree(&self) {
        if let Some(job) = &self.job {
            // SAFETY: Job válido propio; idempotente aunque esté vacío.
            let _ = unsafe { TerminateJobObject(handle(job), 1) };
        }
        // También recoge un hijo suspendido si AssignProcessToJobObject falló.
        if let Some(process) = &self.process {
            // SAFETY: handle del proceso propio, conservado hasta cleanup.
            let _ = unsafe { TerminateProcess(handle(process), 1) };
        }
    }
    pub fn terminate_tree(&self) { /* Windows: la gracia acaba en TerminateJobObject. */
    }
    pub fn begin_close(&mut self) {
        self.close_input();
        if let Some(console) = self.console.take() {
            self.close = Some(thread::spawn(move || drop(console)));
        }
    }
    pub fn close_finished(&self) -> bool {
        self.close
            .as_ref()
            .is_none_or(|thread| thread.is_finished())
            && self
                .resizing
                .as_ref()
                .is_none_or(|thread| thread.is_finished())
    }
}
impl Read for Terminal {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let mut available = 0;
        // SAFETY: lector único, handle vivo; Peek no consume ni espera datos.
        if let Err(error) = unsafe {
            PeekNamedPipe(
                handle(&self.output),
                None,
                0,
                None,
                Some(&mut available),
                None,
            )
        } {
            let error = os_error(error);
            if matches!(error.raw_os_error(), Some(code) if code == ERROR_BROKEN_PIPE.0 as i32 || code == ERROR_NO_DATA.0 as i32)
            {
                return Ok(0);
            }
            return Err(error);
        }
        if available == 0 {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        let count = buffer.len().min(available as usize);
        self.output.read(&mut buffer[..count])
    }
}
impl Drop for Terminal {
    fn drop(&mut self) {
        self.kill_tree();
        let mut discard = [0u8; 65536];
        // También en fallo/cancelación de spawn: no cerrar HPCON con cliente inicializando.
        // Seguir drenando por si la terminación necesita resolver IO pendiente de consola.
        if let Some(process) = self.process.as_ref().map(handle) {
            // SAFETY: handle propio vivo hasta el final del destructor; consulta no bloqueante.
            while unsafe { WaitForSingleObject(process, 0) } == WAIT_TIMEOUT {
                let _ = self.read(&mut discard);
                thread::sleep(super::POLL);
            }
        }
        self.begin_close();
        // ClosePseudoConsole puede esperar a que su salida se vacíe; siempre queda un lector activo.
        while !self.close_finished() {
            let _ = self.read(&mut discard);
            thread::sleep(super::POLL);
        }
        if let Some(close) = self.close.take() {
            let _ = close.join();
        }
        if let Some(resize) = self.resizing.take() {
            let _ = resize.join();
        }
        if let Some(process) = &self.process {
            // SAFETY: se terminó proceso/Job; esperar al raíz recoge recursos, fuera de Tokio.
            let _ = unsafe { WaitForSingleObject(handle(process), u32::MAX) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_argv_quotes_empty_space_quotes_and_trailing_slashes() {
        for (input, expected) in [
            ("", "\"\""),
            ("a b", "\"a b\""),
            ("x\"y", "\"x\\\"y\""),
            ("a\\", "\"a\\\\\""),
            ("-d", "-d"),
            ("Ubuntu", "Ubuntu"),
            (r"C:\work", r"C:\work"),
        ] {
            assert_eq!(
                String::from_utf16(&quoted(OsStr::new(input)).expect("valid argument"))
                    .expect("UTF-16"),
                expected
            );
        }
        assert!(quoted(OsStr::new("a\0b")).is_err());
    }
}
