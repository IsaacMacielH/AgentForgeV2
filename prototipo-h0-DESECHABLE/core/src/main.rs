#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod pipe;
mod pty;

#[tokio::main(flavor = "current_thread")]
async fn main() -> std::io::Result<()> {
    // Con --persistir sigue activo entre clientes: lo usa la medición de apertura.
    let persistir = std::env::args().any(|a| a == "--persistir");
    pipe::serve(persistir).await
}
