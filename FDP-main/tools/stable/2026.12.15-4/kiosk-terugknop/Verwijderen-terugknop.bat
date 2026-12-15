@echo off
rem FD Printing Center - knop "Terug naar de kiosk" verwijderen.
title Terugknop verwijderen
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*terugknop.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force };" ^
  "Remove-Item -Force -ErrorAction SilentlyContinue ([Environment]::GetFolderPath('Startup') + '\FD Kiosk terugknop.lnk');" ^
  "Remove-Item -Force -ErrorAction SilentlyContinue 'C:\kiosk\terugknop.ps1'"
echo Terugknop verwijderd.
pause
