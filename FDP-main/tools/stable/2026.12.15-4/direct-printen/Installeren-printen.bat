@echo off
rem FD Printing Center - direct printen (printmappen) installeren op deze kiosk-pc.
title Direct printen installeren
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-printen.ps1"
echo.
pause
