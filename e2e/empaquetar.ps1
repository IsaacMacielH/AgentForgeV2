# Genera el instalador de AgentForge V2 (H10-03): compila en release, sin la feature e2e, y empaqueta con
# NSIS. La primera vez, el CLI de Tauri descarga NSIS en %LOCALAPPDATA%\tauri.
# Deja la ruta del instalador en la última línea. `-Version` cambia la versión del instalador y de la
# ventana, no la de los binarios del núcleo: sirve para probar a instalar encima (H10-04).
param([string]$Version)
$ErrorActionPreference = 'Stop'
if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = 'D:\Documentos\Proyectos\AgentForgeV2\target' }
$raiz = Resolve-Path (Join-Path $PSScriptRoot '..')
$app = Join-Path $raiz 'crates\af-app'
npm --prefix (Join-Path $raiz 'ui') run build
if ($LASTEXITCODE) { throw 'falló la interfaz' }
& cargo build --release --manifest-path (Join-Path $raiz 'Cargo.toml') -p af-core-host -p af-mcp -p af-agent
if ($LASTEXITCODE) { throw 'falló la compilación del núcleo' }
# Tauri copia cada `externalBin` junto a la app, sin el sufijo de la plataforma.
$binarios = Join-Path $app 'binaries'
New-Item -ItemType Directory -Force $binarios | Out-Null
$triple = 'x86_64-pc-windows-msvc'
foreach ($nombre in 'af-core-host', 'af-mcp', 'af-agent') {
    Copy-Item (Join-Path $env:CARGO_TARGET_DIR "release\$nombre.exe") (Join-Path $binarios "$nombre-$triple.exe") -Force
}
# Con `-Version`, la versión va en una copia de la configuración del instalador. (PowerShell no distingue
# mayúsculas: `$copia` no puede llamarse `$version`, que pisaría el parámetro.)
$config = Join-Path $app 'tauri.instalador.conf.json'
$copia = $null
if ($Version) {
    $datos = Get-Content $config -Raw -Encoding utf8 | ConvertFrom-Json
    $datos | Add-Member -NotePropertyName version -NotePropertyValue $Version -Force
    # Junto a la original: la ruta de los ganchos de NSIS es relativa a ella.
    $copia = Join-Path $app 'tauri.instalador.version.conf.json'
    [IO.File]::WriteAllText($copia, ($datos | ConvertTo-Json -Depth 10))
    $config = $copia
}
Push-Location $app
try {
    & (Join-Path $raiz 'ui\node_modules\.bin\tauri.cmd') build --ci --config $config
    if ($LASTEXITCODE) { throw 'falló el empaquetado' }
} finally {
    Pop-Location
    if ($copia) { Remove-Item $copia }
}
Get-ChildItem (Join-Path $env:CARGO_TARGET_DIR 'release\bundle\nsis\*.exe') |
    Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName
