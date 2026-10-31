# Con el núcleo ya activo, mide desde lanzar la ventana hasta el primer pintado y el primer pong.
param(
    [int]$Veces = 5,
    [string]$Dir = 'D:\Documentos\Proyectos\AgentForgeV2\target\release',
    [string]$Datos = (Join-Path $PSScriptRoot '..\..\docs\roadmap\h0-datos')
)
$ErrorActionPreference = 'Stop'
if (@(Get-Process h0-app, h0-core -ErrorAction SilentlyContinue).Count -gt 0) { throw 'hay procesos h0-* en marcha' }

$core = Start-Process (Join-Path $Dir 'h0-core.exe') -ArgumentList '--persistir' -PassThru
Start-Sleep -Seconds 2
$muestras = @()
try {
    for ($i = 1; $i -le $Veces; $i++) {
        $run = Join-Path $env:TEMP "af-h0-ap-$([guid]::NewGuid().ToString('N'))"
        New-Item -ItemType Directory -Force $run | Out-Null
        $env:H0_RUN_DIR = $run
        $env:H0_T0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $app = Start-Process (Join-Path $Dir 'h0-app.exe') -PassThru
        Remove-Item Env:H0_T0, Env:H0_RUN_DIR

        $eventos = Join-Path $run 'eventos.ndjson'
        $limite = (Get-Date).AddSeconds(30)
        $dato = $null
        while ((Get-Date) -lt $limite -and -not $dato) {
            Start-Sleep -Milliseconds 100
            if (Test-Path $eventos) {
                $linea = Get-Content $eventos | Where-Object { $_ -match '"apertura"' } | Select-Object -First 1
                if ($linea) { $dato = ($linea | ConvertFrom-Json).datos }
            }
        }
        if (-not $dato) { throw "sin evento de apertura en la vuelta $i" }
        $muestras += $dato
        [void]$app.CloseMainWindow()
        $app.WaitForExit(10000) | Out-Null
        if (-not $app.HasExited) { $app.Kill() }
        Remove-Item -Recurse -Force $run -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 3
    }
} finally {
    Stop-Process -Id $core.Id -Force -ErrorAction SilentlyContinue
}
$orden = @($muestras | ForEach-Object { $_.ms } | Sort-Object)
$res = [ordered]@{ fecha = (Get-Date).ToString('o'); muestras = $muestras; mediana_ms = $orden[[math]::Floor($orden.Count / 2)] }
New-Item -ItemType Directory -Force $Datos | Out-Null
[System.IO.File]::WriteAllText((Join-Path $Datos 'apertura.json'), ($res | ConvertTo-Json -Depth 5))
"mediana $($res.mediana_ms) ms"
