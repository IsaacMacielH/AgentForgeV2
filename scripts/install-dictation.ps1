# Install the optional offline dictation runtime without modifying Windows or provider settings.
[CmdletBinding()]
param([string]$Destination = (Join-Path $env:LOCALAPPDATA 'AgentForgeV2\dictado'))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Destination = [IO.Path]::GetFullPath($Destination)
New-Item -ItemType Directory -Path $Destination -Force | Out-Null
$stage = Join-Path $Destination ('install-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    $archive = Join-Path $stage 'whisper.zip'
    Invoke-WebRequest 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip' -UseBasicParsing -OutFile $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne '49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a') {
        throw 'La descarga de Whisper no coincide con su SHA256 publicado.'
    }
    $unpacked = Join-Path $stage 'runtime'
    Expand-Archive -LiteralPath $archive -DestinationPath $unpacked
    $binary = Get-ChildItem -LiteralPath $unpacked -Filter 'whisper-cli.exe' -Recurse | Select-Object -First 1
    if ($null -eq $binary) { throw 'El paquete no contiene whisper-cli.exe.' }
    $model = Join-Path $stage 'ggml-base.bin'
    Invoke-WebRequest 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin' -UseBasicParsing -OutFile $model
    if ((Get-FileHash -LiteralPath $model -Algorithm SHA256).Hash -ne '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe') {
        throw 'El modelo no coincide con su SHA256 publicado.'
    }
    Get-ChildItem -LiteralPath $binary.Directory.FullName -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $Destination $_.Name)
    }
    Copy-Item -LiteralPath $model -Destination (Join-Path $Destination 'ggml-base.bin')
    Write-Output 'Dictado local instalado. Reinicia AgentForge si estaba abierto.'
} finally {
    # Only remove the staging directory verified to be a child of the explicit destination.
    $resolvedStage = [IO.Path]::GetFullPath($stage)
    if ($resolvedStage.StartsWith($Destination.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $resolvedStage -Recurse -Force
    }
}
