# Compila los binarios de la prueba: `af-app-plain.exe` sin la feature e2e, y `af-app.exe` con ella.
param([ValidateSet('debug', 'release')][string]$Perfil = 'debug')
$ErrorActionPreference = 'Stop'
if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = 'D:\Documentos\Proyectos\AgentForgeV2\target' }
$raiz = Join-Path $PSScriptRoot '..'
npm --prefix (Join-Path $raiz 'ui') run build
if ($LASTEXITCODE) { throw 'falló la interfaz' }
$opciones = @('build', '--manifest-path', (Join-Path $raiz 'Cargo.toml'))
if ($Perfil -eq 'release') { $opciones += '--release' }
& cargo @opciones -p af-app -p af-core-host -p fake-agent -p af-mcp -p af-agent
if ($LASTEXITCODE) { throw 'falló la compilación' }
$carpeta = Join-Path $env:CARGO_TARGET_DIR $Perfil
Copy-Item (Join-Path $carpeta 'af-app.exe') (Join-Path $carpeta 'af-app-plain.exe') -Force
& cargo @opciones -p af-app --features e2e
if ($LASTEXITCODE) { throw 'falló la compilación con e2e' }
