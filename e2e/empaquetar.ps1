# Genera el instalador de AgentForge V2 (H10-03): compila en release, sin la feature e2e, y empaqueta con
# NSIS. La primera vez, el CLI de Tauri descarga NSIS en %LOCALAPPDATA%\tauri.
# Deja la ruta del instalador en la última línea.
$ErrorActionPreference = 'Stop'
if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = 'D:\Documentos\Proyectos\AgentForgeV2\target' }
$raiz = Resolve-Path (Join-Path $PSScriptRoot '..')
$app = Join-Path $raiz 'crates\af-app'
npm --prefix (Join-Path $raiz 'ui') run build
if ($LASTEXITCODE) { throw 'falló la interfaz' }
& cargo build --release --manifest-path (Join-Path $raiz 'Cargo.toml') -p af-core-host -p af-mcp
if ($LASTEXITCODE) { throw 'falló la compilación del núcleo' }
# Tauri copia cada `externalBin` junto a la app, sin el sufijo de la plataforma.
$binarios = Join-Path $app 'binaries'
New-Item -ItemType Directory -Force $binarios | Out-Null
$triple = 'x86_64-pc-windows-msvc'
foreach ($nombre in 'af-core-host', 'af-mcp') {
    Copy-Item (Join-Path $env:CARGO_TARGET_DIR "release\$nombre.exe") (Join-Path $binarios "$nombre-$triple.exe") -Force
}
Push-Location $app
try {
    & (Join-Path $raiz 'ui\node_modules\.bin\tauri.cmd') build --ci --config tauri.instalador.conf.json
    if ($LASTEXITCODE) { throw 'falló el empaquetado' }
} finally {
    Pop-Location
}
Get-ChildItem (Join-Path $env:CARGO_TARGET_DIR 'release\bundle\nsis\*.exe') |
    Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName
