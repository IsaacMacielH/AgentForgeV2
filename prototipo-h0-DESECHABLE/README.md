# DESECHABLE: prueba de H0. Se borra tras la decisión Go/No-Go. Nada de H1 importa ni copia de aquí.

Fichas: `docs/roadmap/h0.md`. Resultados, fuera de esta carpeta: `docs/roadmap/h0-informe.md`, `h0-datos/` y `h0-capturas/`.

## Compilar

```powershell
$env:CARGO_TARGET_DIR = "D:\Documentos\Proyectos\AgentForgeV2\target"
npm --prefix ui install
npm --prefix ui run build
cargo build --release -p h0-app
```

El binario queda en `$env:CARGO_TARGET_DIR\release\h0-app.exe`. La feature `custom-protocol` de `tauri` está activa en `app/Cargo.toml`, así que `cargo build` sirve la interfaz compilada de `ui/dist` y no necesita el servidor de desarrollo.

## Notas

- **WebView2 medida:** 156.0.4314.50. El esqueleto abre 12 procesos `msedgewebview2.exe` con dos `--user-data-dir`.
