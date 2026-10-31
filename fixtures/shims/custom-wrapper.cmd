@echo off
REM Un envoltorio escrito a mano: prepara el entorno y llama a otra cosa. No es un shim de npm,
REM ni se puede saber que .exe acaba lanzando.
setlocal
set TOOL_HOME=%~dp0tool
call "%~dp0env.bat"
tool.exe --home "%TOOL_HOME%" %*
