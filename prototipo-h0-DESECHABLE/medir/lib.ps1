# Clasificación de los procesos del prototipo. Usa clases WMI, porque los nombres de
# contadores de Get-Counter dependen del idioma de Windows.

$script:RAICES = @('h0-app.exe', 'h0-core.exe')

function Get-Arbol {
    # Devuelve los procesos del árbol con su grupo, según "Definiciones de medida" en h0.md.
    $todos = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, PrivatePageCount)
    $hijos = @{}
    foreach ($p in $todos) {
        $k = [int]$p.ParentProcessId
        if (-not $hijos.ContainsKey($k)) { $hijos[$k] = New-Object System.Collections.ArrayList }
        [void]$hijos[$k].Add($p)
    }
    $vistos = @{}
    $salida = New-Object System.Collections.ArrayList

    function Grupo($p, $padre) {
        switch -Regex ($p.Name) {
            '^h0-app\.exe$' { return 'ventana' }
            '^h0-core\.exe$' { return 'nucleo' }
            '^msedgewebview2\.exe$' {
                if ($p.CommandLine -match 'agentforge-h0\\panel') { return 'webview_panel' }
                if ($p.CommandLine -match 'agentforge-h0\\ui') { return 'webview_ui' }
                if ($padre -like 'webview_*') { return $padre }
                return 'webview_ui'
            }
            '^(conhost|OpenConsole)\.exe$' { if ($padre -eq 'nucleo') { return 'nucleo' } }
        }
        return 'terminal_shell'
    }

    function Visitar($p, $padre) {
        if ($vistos.ContainsKey([int]$p.ProcessId)) { return }
        $vistos[[int]$p.ProcessId] = $true
        $g = Grupo $p $padre
        [void]$salida.Add([pscustomobject]@{ Pid = [int]$p.ProcessId; Nombre = $p.Name; Grupo = $g; Confirmada = [double]$p.PrivatePageCount; CommandLine = $p.CommandLine })
        $k = [int]$p.ProcessId
        if ($hijos.ContainsKey($k)) { foreach ($h in $hijos[$k]) { Visitar $h $g } }
    }

    foreach ($p in $todos) { if ($script:RAICES -contains $p.Name) { Visitar $p $null } }

    # Comprobación cruzada: toda WebView2 de la app debe estar en el árbol.
    $fuera = @($todos | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -match 'webview-exe-name=h0-app\.exe' -and -not $vistos.ContainsKey([int]$_.ProcessId) })
    return [pscustomobject]@{ Procesos = $salida; Fuera = $fuera.Count }
}

function Get-Muestra {
    $arbol = Get-Arbol
    $perf = @{}
    foreach ($q in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property IDProcess, WorkingSetPrivate, WorkingSet) { $perf[[int]$q.IDProcess] = $q }

    $grupos = @{}
    foreach ($g in 'ventana', 'nucleo', 'webview_ui', 'webview_panel', 'terminal_shell') { $grupos[$g] = @{ privada = 0.0; ws = 0.0; confirmada = 0.0; n = 0 } }
    foreach ($p in $arbol.Procesos) {
        $g = $grupos[$p.Grupo]
        $g.n++
        $g.confirmada += $p.Confirmada
        if ($perf.ContainsKey($p.Pid)) {
            $g.privada += [double]$perf[$p.Pid].WorkingSetPrivate
            $g.ws += [double]$perf[$p.Pid].WorkingSet
        }
    }
    $total = @{ privada = 0.0; ws = 0.0; confirmada = 0.0; n = 0 }
    foreach ($k in 'ventana', 'nucleo', 'webview_ui', 'webview_panel') {
        foreach ($m in 'privada', 'ws', 'confirmada', 'n') { $total[$m] += $grupos[$k][$m] }
    }
    return [ordered]@{
        t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        grupos = $grupos
        total_q21 = $total
        incoherente = ($arbol.Fuera -gt 0)
    }
}

function Get-TiemposCpu {
    # Tiempo de CPU acumulado por grupo, en segundos.
    $t = @{}
    foreach ($g in 'ventana', 'nucleo', 'webview_ui', 'webview_panel', 'terminal_shell') { $t[$g] = 0.0 }
    foreach ($p in (Get-Arbol).Procesos) {
        $q = Get-Process -Id $p.Pid -ErrorAction SilentlyContinue
        if ($q) { $t[$p.Grupo] += $q.TotalProcessorTime.TotalSeconds }
    }
    return $t
}
