@echo off
rem FD Printing Center - kiosk op de test-pc uit zetten.
title FD Kiosk testmodus
net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0testmodus.ps1" -Stand uit
