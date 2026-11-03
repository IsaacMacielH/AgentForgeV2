//! `contain_this_process` (H9.5-02), con procesos de verdad.
//!
//! El hueco que cierra: `process-wrap` crea cada hijo suspendido, lo mete en su Job y lo reanuda. Si el
//! núcleo muere entre una cosa y otra, el hijo queda suspendido para siempre y fuera de todo Job. Aquí un
//! **ayudante** (este mismo ejecutable, con una variable de entorno) crea un hijo suspendido a propósito,
//! dice su pid y espera; el test lo mata de golpe y mira si el hijo sigue vivo.
#![cfg(windows)]

use std::io::{BufRead, BufReader};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use sysinfo::{Pid, ProcessesToUpdate, System};

const ROLE: &str = "AF_CONTAIN_SELF_HELPER";
const CREATE_SUSPENDED: u32 = 0x0000_0004;
const GONE_PATIENCE: Duration = Duration::from_secs(10);

fn alive(pid: u32) -> bool {
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true);
    system.process(Pid::from_u32(pid)).is_some()
}

/// Lo que hace el ayudante: contenerse o no, crear un hijo suspendido y esperar a que lo maten.
#[test]
fn helper() {
    let Ok(role) = std::env::var(ROLE) else {
        return;
    };
    if role == "contained" {
        af_process::contain_this_process().expect("contain this process");
    }
    // A propósito: el hijo no se espera nunca, porque el test mata a este proceso antes.
    #[allow(clippy::zombie_processes)]
    let child = Command::new(r"C:\Windows\System32\cmd.exe")
        .args(["/c", "exit"])
        .creation_flags(CREATE_SUSPENDED)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("suspended child");
    println!("PID {}", child.id());
    std::thread::sleep(Duration::from_secs(120));
}

/// Lanza el ayudante y devuelve el pid de su hijo suspendido.
fn launch(role: &str) -> (Child, u32) {
    let mut helper = Command::new(std::env::current_exe().expect("test binary"))
        .args(["--exact", "helper", "--nocapture", "--test-threads=1"])
        .env(ROLE, role)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("helper");
    let stdout = helper.stdout.take().expect("helper stdout");
    let pid = BufReader::new(stdout)
        .lines()
        .map_while(Result::ok)
        // El arnés de tests lo escribe detrás de «test helper ... ».
        .find_map(|line| line.split_once("PID ").map(|(_, pid)| pid.to_owned()))
        .expect("the helper says its child")
        .trim()
        .parse()
        .expect("pid");
    (helper, pid)
}

fn gone_soon(pid: u32) -> bool {
    let start = Instant::now();
    while start.elapsed() < GONE_PATIENCE {
        if !alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

#[test]
fn a_suspended_child_dies_with_a_contained_parent() {
    let (mut helper, pid) = launch("contained");
    assert!(alive(pid));
    helper.kill().expect("kill the helper");
    let _ = helper.wait();
    assert!(
        gone_soon(pid),
        "the suspended child outlived its contained parent"
    );
}

/// El caso de control: sin contenerse, el hijo suspendido sobrevive. Si un día deja de pasar, el test de
/// arriba ya no prueba nada.
#[test]
fn without_containment_a_suspended_child_outlives_its_parent() {
    let (mut helper, pid) = launch("free");
    helper.kill().expect("kill the helper");
    let _ = helper.wait();
    std::thread::sleep(Duration::from_secs(1));
    let survived = alive(pid);
    if survived {
        let _ = Command::new(r"C:\Windows\System32\taskkill.exe")
            .args(["/F", "/PID", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    assert!(survived, "without containment the child should survive");
}
