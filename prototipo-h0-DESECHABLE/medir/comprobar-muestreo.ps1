# Valida el muestreo contra una suma a mano con Get-Process, con la app en marcha.
param([string]$Exe = 'D:\Documentos\Proyectos\AgentForgeV2\target\release\h0-app.exe')
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib.ps1"

$env:H0_ESCENARIO = 'B'
$app = Start-Process $Exe -PassThru
Remove-Item Env:H0_ESCENARIO
Start-Sleep -Seconds 20

$m = Get-Muestra
$arbol = Get-Arbol
$aMano = 0.0
foreach ($p in $arbol.Procesos) {
    if ($p.Grupo -ne 'terminal_shell') { $aMano += (Get-Process -Id $p.Pid).WorkingSet64 }
}
$dif = [math]::Abs($aMano - $m.total_q21.ws) / $aMano * 100
$shell = @($arbol.Procesos | Where-Object Grupo -eq 'terminal_shell')
$fueraDelTotal = ($m.grupos.terminal_shell.n -eq $shell.Count) -and ($m.total_q21.n -eq ($arbol.Procesos.Count - $shell.Count))

"procesos: $($arbol.Procesos.Count); shell, fuera del total: $($shell.Count) ($(($shell | ForEach-Object Nombre) -join ', '))"
foreach ($g in 'ventana', 'nucleo', 'webview_ui', 'webview_panel', 'terminal_shell') {
    "{0,-15} n={1,-3} privada={2,8:N1} MB  ws={3,8:N1} MB" -f $g, $m.grupos[$g].n, ($m.grupos[$g].privada / 1MB), ($m.grupos[$g].ws / 1MB)
}
"total_q21: privada={0:N1} MB  ws={1:N1} MB  confirmada={2:N1} MB" -f ($m.total_q21.privada / 1MB), ($m.total_q21.ws / 1MB), ($m.total_q21.confirmada / 1MB)
"ws a mano: {0:N1} MB; diferencia {1:N1} %" -f ($aMano / 1MB), $dif
"incoherente: $($m.incoherente)"
"shell fuera del total: $fueraDelTotal"

[void]$app.CloseMainWindow()
Start-Sleep -Seconds 5
foreach ($n in 'h0-app', 'h0-core') { Get-Process $n -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }

if ($dif -gt 10 -or $m.incoherente -or -not $fueraDelTotal) { throw 'el muestreo no coincide' }
'OK'
