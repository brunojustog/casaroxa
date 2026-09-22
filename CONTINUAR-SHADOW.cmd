@echo off
title Casa Roxa - Shadow Pilot
cd /d "%~dp0"

rem Prefere o PowerShell 7 (pwsh), que e o que o Bruno usa. Cai para o 5.1 se nao houver.
rem O .ps1 e ASCII puro, entao roda igual nos dois.
where pwsh >nul 2>&1
if %ERRORLEVEL%==0 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\shadow\continuar-shadow.ps1"
) else (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\shadow\continuar-shadow.ps1"
)
