@echo off
rem FD Printing Center - kiosk-pc bijwerken naar de nieuwste versie (zonder vragen).
title FD Kiosk bijwerken
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bijwerken.ps1"
