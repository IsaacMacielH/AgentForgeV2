//! `windowless_job` (H9.5-05): un proceso lanzado en su Job no abre ventana de consola.
//!
//! El fallo que cierra: el `JobObject` de `process-wrap` reescribe los flags de creación, así que el
//! `CREATE_NO_WINDOW` que `git.rs` ponía a mano en el `Command` se perdía. El hijo heredaba la consola del
//! padre y, desde el núcleo, que no tiene, abría una nueva a la vista: decenas de ventanas por turno.
//!
//! La **sonda** es este mismo ejecutable con una variable de entorno: dice si tiene consola, cuál es su
//! ventana y si se ve. Con `CREATE_NO_WINDOW` el hijo estrena una consola sin ventana.
#![cfg(windows)]

use std::process::Stdio;

use process_wrap::tokio::{CommandWrap, JobObject, KillOnDrop};
use tokio::process::Command;
use windows::Win32::System::Console::{GetConsoleCP, GetConsoleWindow};
use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;

const ROLE: &str = "AF_WINDOWLESS_PROBE";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// La ventana de consola de este proceso, como número (0 si no tiene), y si se ve.
fn console() -> (isize, bool) {
    // SAFETY: sin argumentos; solo consulta la consola de este proceso.
    let window = unsafe { GetConsoleWindow() };
    // SAFETY: `window` es la ventana de consola o nula, y `IsWindowVisible` acepta las dos.
    let visible = !window.is_invalid() && unsafe { IsWindowVisible(window) }.as_bool();
    (window.0 as isize, visible)
}

/// Lo que hace la sonda: imprimir su consola. Sin la variable, no hace nada.
#[test]
fn probe() {
    if std::env::var_os(ROLE).is_none() {
        return;
    }
    let (window, visible) = console();
    // SAFETY: sin argumentos; devuelve 0 si el proceso no tiene consola.
    let has_console = unsafe { GetConsoleCP() } != 0;
    println!("PROBE console={has_console} window={window} visible={visible}");
}

/// Lo que la sonda dice de su consola.
struct Probe {
    console: bool,
    window: isize,
    visible: bool,
}

/// Lanza la sonda envuelta por `prepare` y devuelve lo que dijo de su consola.
async fn run_probe(prepare: impl FnOnce(&mut Command, &mut Option<CommandWrap>)) -> Probe {
    let mut command = Command::new(std::env::current_exe().expect("this test executable"));
    command
        .args(["--exact", "probe", "--nocapture", "--test-threads=1"])
        .env(ROLE, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut wrap = None;
    prepare(&mut command, &mut wrap);
    let mut wrap = wrap.unwrap_or_else(|| CommandWrap::from(command));
    wrap.wrap(KillOnDrop);
    let child = wrap.spawn().expect("launch the probe");
    let output = Box::into_pin(child.wait_with_output())
        .await
        .expect("the probe output");
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .split("PROBE ")
        .nth(1)
        .unwrap_or_else(|| panic!("the probe did not answer: {text}"));
    let mut console = None;
    let mut window = None;
    let mut visible = None;
    for field in line.split_whitespace() {
        if let Some(value) = field.strip_prefix("console=") {
            console = value.parse().ok();
        }
        if let Some(value) = field.strip_prefix("window=") {
            window = value.parse().ok();
        }
        if let Some(value) = field.strip_prefix("visible=") {
            visible = value.parse().ok();
        }
    }
    Probe {
        console: console.expect("whether the probe has a console"),
        window: window.expect("the probe window"),
        visible: visible.expect("the probe visibility"),
    }
}

#[tokio::test]
async fn a_job_child_gets_its_own_hidden_console() {
    let (mine, _) = console();
    let probe = run_probe(|command, wrap| {
        let mut wrapped = CommandWrap::from(std::mem::replace(command, Command::new("unused")));
        af_process::windowless_job(&mut wrapped);
        *wrap = Some(wrapped);
    })
    .await;
    assert!(probe.console, "the child has no console at all");
    assert!(!probe.visible, "the child console is on screen");
    // `CREATE_NO_WINDOW`: una consola propia, sin ventana.
    assert_eq!(probe.window, 0, "the child console has a window");
    if mine != 0 {
        assert_ne!(probe.window, mine, "the child shares the console of its parent");
    }
}

/// El control: como lo hacía `git.rs`. El flag puesto a mano se pierde y el hijo hereda la consola del
/// test. Solo se comprueba si el test tiene consola: sin ella, el hijo abriría una ventana a la vista.
#[tokio::test]
async fn control_a_flag_set_by_hand_is_lost_inside_the_job() {
    let (mine, _) = console();
    if mine == 0 {
        eprintln!("sin consola: el control abriría una ventana; se omite");
        return;
    }
    let probe = run_probe(|command, wrap| {
        use std::os::windows::process::CommandExt;
        command.as_std_mut().creation_flags(CREATE_NO_WINDOW);
        let mut wrapped = CommandWrap::from(std::mem::replace(command, Command::new("unused")));
        wrapped.wrap(JobObject);
        *wrap = Some(wrapped);
    })
    .await;
    assert_eq!(probe.window, mine, "the hand-set flag survived: the control no longer shows the bug");
}
