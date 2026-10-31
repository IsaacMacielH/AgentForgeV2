# Ejecuta un escenario de RAM y CPU sin CDP y sin H0_TEST. Ver H0-09 en docs/roadmap/h0.md.
param(
    [Parameter(Mandatory)][ValidateSet('A', 'B')][string]$Escenario,
    [int]$Repeticiones = 3,
    [string]$Url = 'https://github.com/tauri-apps/tauri',
    [string]$Etiqueta = '',
    [string]$Exe = 'D:\Documentos\Proyectos\AgentForgeV2\target\release\h0-app.exe',
    [string]$Datos = '',
    [int]$SegundosReposo = 120
)
$ErrorActionPreference = 'Stop'
if (-not $Datos) { $Datos = Join-Path $PSScriptRoot '..\..\docs\roadmap\h0-datos' }
. "$PSScriptRoot\lib.ps1"

Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class Energia { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f); }
'@
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED: mantiene la pantalla encendida.
[void][Energia]::SetThreadExecutionState([uint32]2147483651)

function Get-Condiciones {
    $bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue
    $corriente = (-not $bat) -or ($bat.BatteryStatus -eq 2) -or ($bat.BatteryStatus -ge 6)
    $antes = @{}
    Get-Process | ForEach-Object { try { $antes[$_.Id] = $_.TotalProcessorTime.TotalSeconds } catch {} }
    Start-Sleep -Seconds 2
    $top = @(Get-Process | ForEach-Object {
            try { [pscustomobject]@{ nombre = $_.ProcessName; cpu = [math]::Round(($_.TotalProcessorTime.TotalSeconds - $antes[$_.Id]) / 2 * 100, 1) } } catch {}
        } | Sort-Object cpu -Descending | Select-Object -First 5)
    $os = Get-CimInstance Win32_OperatingSystem
    return [ordered]@{
        fecha = (Get-Date).ToString('o')
        con_corriente = $corriente
        cargo_activo = @(Get-Process cargo, rustc -ErrorAction SilentlyContinue).Count -gt 0
        ram_libre_mb = [math]::Round($os.FreePhysicalMemory / 1024)
        ram_total_mb = [math]::Round($os.TotalVisibleMemorySize / 1024)
        top_cpu = $top
    }
}

function Stop-App($proc) {
    # WM_CLOSE primero, como un cierre normal; se fuerza si no basta.
    [void]$proc.CloseMainWindow()
    Start-Sleep -Seconds 6
    $quedan = @(Get-Arbol).Procesos.Count
    if ($quedan -gt 0) {
        foreach ($n in 'h0-core', 'h0-app') { Get-Process $n -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 3
    }
    return [ordered]@{ tras_cierre = $quedan; final = @(Get-Arbol).Procesos.Count }
}

$nombreBase = "ram-cpu-$Escenario"
if ($Etiqueta) { $nombreBase = "$nombreBase-$Etiqueta" }
New-Item -ItemType Directory -Force $Datos | Out-Null

for ($r = 1; $r -le $Repeticiones; $r++) {
    if (@(Get-Process h0-app, h0-core -ErrorAction SilentlyContinue).Count -gt 0) { throw 'hay procesos h0-* en marcha' }
    $cond = Get-Condiciones
    if (-not $cond.con_corriente) { throw 'sin corriente: la CPU se limita con batería' }
    if ($cond.cargo_activo) { throw 'hay un Cargo activo' }

    $run = Join-Path $env:TEMP "af-h0-run-$([guid]::NewGuid().ToString('N'))"
    New-Item -ItemType Directory -Force $run | Out-Null
    $eventos = Join-Path $run 'eventos.ndjson'
    $muestras = Join-Path $run 'muestras.ndjson'
    $parar = Join-Path $run 'parar'

    $sampler = Start-Process powershell -WindowStyle Hidden -PassThru -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'muestrear.ps1'), '-Salida', $muestras, '-Parar', $parar)

    $env:H0_ESCENARIO = $Escenario; $env:H0_URL = $Url; $env:H0_RUN_DIR = $run
    Remove-Item Env:H0_CDP, Env:H0_TEST -ErrorAction SilentlyContinue
    $app = Start-Process $Exe -PassThru
    Remove-Item Env:H0_ESCENARIO, Env:H0_URL, Env:H0_RUN_DIR

    $limite = (Get-Date).AddMinutes(15)
    $fin = $false
    while ((Get-Date) -lt $limite -and -not $fin) {
        Start-Sleep -Seconds 2
        if ($app.HasExited) { throw "la app terminó antes de tiempo (código $($app.ExitCode))" }
        if (Test-Path $eventos) { $fin = [bool](Select-String -Path $eventos -Pattern '"stream_fin"' -Quiet) }
    }
    if (-not $fin) { Stop-App $app | Out-Null; throw 'el streaming no terminó en 15 minutos' }

    Start-Sleep -Seconds 60

    # CPU en reposo, por grupo.
    $iniReposo = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $a = Get-TiemposCpu
    $reloj = [Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Seconds $SegundosReposo
    $b = Get-TiemposCpu
    $seg = $reloj.Elapsed.TotalSeconds
    $finReposo = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $cpu = [ordered]@{}
    $totalApp = 0.0
    foreach ($g in 'ventana', 'nucleo', 'webview_ui', 'webview_panel', 'terminal_shell') {
        $pct = ($b[$g] - $a[$g]) / $seg * 100
        $cpu[$g] = [math]::Round($pct, 3)
        if ($g -ne 'terminal_shell') { $totalApp += $pct }
    }
    $cpu['total'] = [math]::Round($totalApp, 3)

    New-Item -ItemType File $parar | Out-Null
    $sampler.WaitForExit(30000) | Out-Null
    $cierre = Stop-App $app

    $lista = @(Get-Content $muestras | ForEach-Object { $_ | ConvertFrom-Json })
    $eventosLista = @(Get-Content $eventos | ForEach-Object { $_ | ConvertFrom-Json })
    $resultado = [ordered]@{
        escenario = $Escenario
        url = if ($Escenario -eq 'A') { $Url } else { $null }
        etiqueta = $Etiqueta
        repeticion = $r
        condiciones = $cond
        reposo = [ordered]@{ inicio = $iniReposo; fin = $finReposo; segundos = [math]::Round($seg, 1) }
        cpu_pct_un_nucleo = $cpu
        cierre = $cierre
        eventos = $eventosLista
        muestras = $lista
    }
    $salida = Join-Path $Datos "$nombreBase-$r.json"
    [System.IO.File]::WriteAllText($salida, ($resultado | ConvertTo-Json -Depth 8))
    Write-Output "escrito $salida"
    Remove-Item -Recurse -Force $run -ErrorAction SilentlyContinue
    if ($r -lt $Repeticiones) { Start-Sleep -Seconds 15 }
}
[void][Energia]::SetThreadExecutionState([uint32]2147483648)
