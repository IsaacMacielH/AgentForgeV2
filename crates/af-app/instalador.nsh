; Ganchos del instalador de AgentForge V2 (H10-03). Los incluye el instalador NSIS de Tauri.
;
; El núcleo sigue vivo al cerrar la ventana, así que hay que apagarlo antes de copiar encima de sus
; archivos y antes de borrarlos. `af-core-host --apagar` se lo pide por su pipe y, si no responde, lo
; cierra; al cerrarse se lleva a sus hijos.

!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\af-core-host.exe"
    nsExec::Exec '"$INSTDIR\af-core-host.exe" --apagar'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} ${FileExists} "$INSTDIR\af-core-host.exe"
    nsExec::Exec '"$INSTDIR\af-core-host.exe" --apagar'
    Pop $0
  ${EndIf}
!macroend

; Los datos (conversaciones, concesiones, ajustes) se quedan, salvo que se marque borrarlos.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
    RMDir /r "$LOCALAPPDATA\AgentForgeV2"
  ${EndIf}
!macroend
