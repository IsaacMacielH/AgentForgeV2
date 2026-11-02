//! Cuánto tarda un snapshot: `cargo run --release -p af-workspace --example medir -- <carpeta>`.
//! Deja refs en ese repositorio: úsalo sobre una copia.

use std::path::Path;
use std::time::Instant;

use af_workspace::git::Git;
use af_workspace::snapshot::Snapshots;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let folder = std::env::args().nth(1).expect("falta la carpeta");
    let folder = Path::new(&folder);
    let data = tempfile::tempdir().expect("carpeta temporal");
    let git = Git::new(folder, &data.path().join("git")).expect("git");
    let store = Snapshots::new(data.path());
    for phase in ["frio", "caliente-1", "caliente-2", "caliente-3"] {
        let start = Instant::now();
        let snapshot = store
            .take(&git, folder, "medicion", phase)
            .await
            .expect("snapshot");
        println!(
            "{phase}: {} ms, {} avisos",
            start.elapsed().as_millis(),
            snapshot.warnings.len()
        );
    }
}
