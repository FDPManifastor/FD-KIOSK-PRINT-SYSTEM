@echo off
rem FD Printing Center - direct printen (printmappen) verwijderen van deze kiosk-pc.
title Direct printen verwijderen
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall-printen.ps1"
echo.
pause
