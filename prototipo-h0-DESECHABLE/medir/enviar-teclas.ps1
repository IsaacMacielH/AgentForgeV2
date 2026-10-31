# Envía teclas por la vía real del sistema, solo si la ventana de h0-app sigue al frente.
# Si otra ventana toma el foco, aborta: las teclas no deben acabar en otra aplicación.
param([int]$Teclas = 200, [int]$IntervaloMs = 50)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class Foco {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);
}
'@

$app = Get-Process h0-app | Select-Object -First 1
function Es-Frente {
    $pidFrente = [uint32]0
    [void][Foco]::GetWindowThreadProcessId([Foco]::GetForegroundWindow(), [ref]$pidFrente)
    if ($pidFrente -eq $app.Id) { return $true }
    # El foco real puede estar en un proceso de WebView2 hijo de la app.
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$pidFrente" -ErrorAction SilentlyContinue
    return ($p -and $p.CommandLine -match 'webview-exe-name=h0-app\.exe')
}

# Pulsar y soltar Alt permite a un proceso en segundo plano llevar la ventana al frente.
[Foco]::keybd_event(0x12, 0, 0, [IntPtr]::Zero); [Foco]::keybd_event(0x12, 0, 2, [IntPtr]::Zero)
[void][Foco]::SetForegroundWindow($app.MainWindowHandle)
Start-Sleep -Milliseconds 400
if (-not (Es-Frente)) { throw 'h0-app no está al frente' }

$enviadas = 0
for ($i = 0; $i -lt $Teclas; $i++) {
    if (($i % 10 -eq 0) -and -not (Es-Frente)) { throw "foco perdido tras $enviadas teclas" }
    [System.Windows.Forms.SendKeys]::SendWait('a')
    $enviadas++
    Start-Sleep -Milliseconds $IntervaloMs
}
"enviadas $enviadas"
