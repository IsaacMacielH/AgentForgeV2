//! Los servidores de desarrollo: los puertos TCP locales en escucha y el proceso que hay detrás.
//!
//! `netstat` da el puerto y el pid; `sysinfo` da el nombre del ejecutable y su carpeta de trabajo, que
//! en Windows `netstat` no sabe. Con la carpeta se separan los servidores del proyecto de los demás. Lo
//! que se ve y lo que se esconde lo decide la interfaz.

use std::collections::HashSet;
use std::path::PathBuf;
use std::time::Duration;

use af_core::grants::path_within;
use af_core::ipc::{CommandResult, ErrorCode, ServidorLocal};
use af_core::model::ConversacionId;
use af_process::{EnvSpec, Executable, ExitReason, ProcessEvent, ProcessSpec, TargetOs};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use crate::Actor;

/// Los procesos que nunca son un servidor de desarrollo.
const IGNORED: &[&str] = &[
    "system",
    "svchost.exe",
    "lsass.exe",
    "services.exe",
    "wininit.exe",
    "spoolsv.exe",
    "af-core-host.exe",
    "msedgewebview2.exe",
];
const NETSTAT_TIMEOUT: Duration = Duration::from_secs(5);

/// Las direcciones locales que cuentan: las de esta máquina y las de todas sus interfaces.
const LOCAL_ADDRESSES: &[&str] = &["127.0.0.1", "0.0.0.0", "[::]", "[::1]"];

/// Puerto y pid de cada línea TCP en LISTENING de `netstat -ano -p TCP`. Un puerto, una vez.
pub(crate) fn parse_netstat(output: &str) -> Vec<(u16, u32)> {
    let mut seen = HashSet::new();
    let mut ports = Vec::new();
    for line in output.lines() {
        // Las cabeceras van traducidas; `TCP` y `LISTENING` no.
        let fields: Vec<&str> = line.split_whitespace().collect();
        let [protocol, local, _, state, pid] = fields[..] else {
            continue;
        };
        if !protocol.eq_ignore_ascii_case("TCP") || state != "LISTENING" {
            continue;
        }
        let Some((address, port)) = local.rsplit_once(':') else {
            continue;
        };
        if !LOCAL_ADDRESSES.contains(&address) {
            continue;
        }
        let (Ok(port), Ok(pid)) = (port.parse::<u16>(), pid.parse::<u32>()) else {
            continue;
        };
        // 0 es el proceso inactivo del sistema y 4 el propio sistema.
        if pid == 0 || pid == 4 {
            continue;
        }
        if seen.insert(port) {
            ports.push((port, pid));
        }
    }
    ports
}

/// Lo que hace falta para buscar, sacado del actor.
pub(crate) struct ScanJob {
    pub roots: Vec<String>,
    pub own_pid: u32,
}

/// Ejecuta `netstat`, lee nombre y carpeta de cada proceso y marca los del proyecto.
pub(crate) async fn scan(job: ScanJob) -> CommandResult {
    let Some(output) = run_netstat().await else {
        return unreadable();
    };
    let ports = parse_netstat(&output);
    match tokio::task::spawn_blocking(move || describe(ports, &job)).await {
        Ok(servidores) => CommandResult::DevServers { servidores },
        Err(_) => unreadable(),
    }
}

/// Nunca una lista vacía que parezca «no hay servidores»: si no se pudo leer, se dice.
fn unreadable() -> CommandResult {
    CommandResult::Error {
        code: ErrorCode::Internal,
        message: "no se pudieron leer los puertos en escucha".to_owned(),
    }
}

/// La salida de `netstat -ano -p TCP`, sin ventana y con plazo. `None` si falló o venció el plazo.
async fn run_netstat() -> Option<String> {
    let system = std::env::var_os("SystemRoot")
        .map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from)
        .join("System32");
    let program = Executable::resolve(system.join("netstat.exe")).ok()?;
    // `spawn` lo lanza dentro de `windowless_job`: sin consola y con su árbol contenido.
    let mut spec = ProcessSpec::new(program, &system).args(["-ano", "-p", "TCP"]);
    spec.env = EnvSpec::allowlist(TargetOs::current()).build();
    spec.limits.wall_timeout = Some(NETSTAT_TIMEOUT);
    let mut handle = af_process::spawn(spec).await.ok()?;
    let mut events = handle.events();
    let mut output = String::new();
    while let Some(event) = events.recv().await {
        match event {
            ProcessEvent::Stdout(line) => {
                output.push_str(&line.to_string_lossy());
                output.push('\n');
            }
            ProcessEvent::Exited(exit) => {
                return (exit.reason == ExitReason::Normal && exit.code == Some(0))
                    .then_some(output);
            }
            _ => {}
        }
    }
    None
}

/// Nombre y carpeta de cada proceso, sin los que nunca son servidores, y en el orden de la lista.
fn describe(ports: Vec<(u16, u32)>, job: &ScanJob) -> Vec<ServidorLocal> {
    let pids: Vec<Pid> = ports.iter().map(|(_, pid)| Pid::from_u32(*pid)).collect();
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        true,
        ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always),
    );
    let mut servidores = Vec::new();
    for (puerto, pid) in ports {
        if pid == job.own_pid {
            continue;
        }
        let (proceso, carpeta) = match system.process(Pid::from_u32(pid)) {
            Some(process) => {
                let name = process.name().to_string_lossy().into_owned();
                let carpeta = process
                    .cwd()
                    .map(|cwd| cwd.to_string_lossy().into_owned())
                    .filter(|cwd| !cwd.is_empty());
                (name, carpeta)
            }
            None => (String::new(), None),
        };
        let proceso = if proceso.is_empty() {
            "desconocido".to_owned()
        } else {
            proceso
        };
        if IGNORED.contains(&proceso.to_lowercase().as_str()) {
            continue;
        }
        let del_proyecto = carpeta
            .as_deref()
            .is_some_and(|carpeta| job.roots.iter().any(|root| path_within(root, carpeta)));
        servidores.push(ServidorLocal {
            puerto,
            pid,
            proceso,
            carpeta,
            del_proyecto,
        });
    }
    sort_servers(&mut servidores);
    servidores
}

/// Primero los del proyecto, después el resto; dentro de cada grupo, por puerto ascendente.
fn sort_servers(servidores: &mut [ServidorLocal]) {
    servidores.sort_by_key(|servidor| (!servidor.del_proyecto, servidor.puerto));
}

impl Actor {
    /// Prepara el trabajo: las carpetas de la conversación. `Err` con el error si la conversación no existe.
    pub(crate) fn dev_servers_job(
        &self,
        id: &ConversacionId,
    ) -> Result<ScanJob, Box<CommandResult>> {
        let Some(state) = self.conversations.get(id) else {
            return Err(Box::new(CommandResult::Error {
                code: ErrorCode::NotFound,
                message: "la conversación no existe".to_owned(),
            }));
        };
        Ok(ScanJob {
            roots: state
                .info
                .conversacion
                .raices
                .iter()
                .map(|raiz| raiz.ruta.clone())
                .collect(),
            own_pid: std::process::id(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "
Conexiones activas

  Proto  Dirección local          Dirección remota        Estado           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1180
  TCP    0.0.0.0:445            0.0.0.0:0              LISTENING       4
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       9120
  TCP    127.0.0.1:5173         127.0.0.1:50311        ESTABLISHED     9120
  TCP    127.0.0.1:50311        127.0.0.1:5173         ESTABLISHED     7004
  TCP    192.168.1.20:139       0.0.0.0:0              LISTENING       4
  TCP    192.168.1.20:8080      0.0.0.0:0              LISTENING       3300
  TCP    0.0.0.0:0              0.0.0.0:0              LISTENING       0
  TCP    [::]:3000              [::]:0                 LISTENING       5512
  TCP    [::1]:5173             [::]:0                 LISTENING       9999
  TCP    [::1]:8443             [::]:0                 LISTENING       6100
";

    #[test]
    fn only_local_listening_ports_count_once() {
        assert_eq!(
            parse_netstat(SAMPLE),
            vec![(135, 1180), (5173, 9120), (3000, 5512), (8443, 6100)]
        );
    }

    #[test]
    fn headers_and_blank_lines_are_ignored() {
        assert!(parse_netstat("Conexiones activas\n\n  Proto  Dirección local\n").is_empty());
        assert!(parse_netstat("").is_empty());
    }

    #[test]
    fn project_servers_go_first_then_by_port() {
        let server = |puerto, del_proyecto| ServidorLocal {
            puerto,
            pid: 1,
            proceso: "node.exe".to_owned(),
            carpeta: None,
            del_proyecto,
        };
        let mut list = vec![
            server(8080, false),
            server(5173, true),
            server(3000, false),
            server(4000, true),
        ];
        sort_servers(&mut list);
        let order: Vec<(u16, bool)> = list.iter().map(|s| (s.puerto, s.del_proyecto)).collect();
        assert_eq!(
            order,
            vec![(4000, true), (5173, true), (3000, false), (8080, false)]
        );
    }
}
