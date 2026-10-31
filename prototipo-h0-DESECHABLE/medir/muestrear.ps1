# Muestrea la RAM del árbol de procesos hasta que aparece el archivo de parada.
param(
    [Parameter(Mandatory)][string]$Salida,
    [Parameter(Mandatory)][string]$Parar,
    [int]$Intervalo = 5
)
. "$PSScriptRoot\lib.ps1"

while (-not (Test-Path $Parar)) {
    $inicio = Get-Date
    $m = Get-Muestra
    [System.IO.File]::AppendAllText($Salida, ($m | ConvertTo-Json -Depth 6 -Compress) + "`n")
    $resto = $Intervalo - ((Get-Date) - $inicio).TotalSeconds
    if ($resto -gt 0) { Start-Sleep -Milliseconds ([int]($resto * 1000)) }
}
