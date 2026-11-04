//! Lee los modelos de la Claude real, sin gastar tokens. Se ejecuta a mano para comprobar el selector.

use std::path::PathBuf;

use af_providers::{Registry, claude, locate};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let registry = Registry::load(None);
    let manifest = registry.get("claude").expect("está incluido");
    let executable = locate::locate(manifest, &af_core::model::DondeEjecutar::Automatico)
        .await
        .expect("Claude está instalada");
    let work: PathBuf = std::env::temp_dir().join("af-sondeo").join("model-probe");
    std::fs::create_dir_all(&work).expect("carpeta temporal");
    let models = claude::read_models(executable, &work, af_process::EnvAdditions::network()).await;
    println!("{models:#?}");
}
