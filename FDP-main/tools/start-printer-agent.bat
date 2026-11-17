@echo off
rem FD Printing Center - printerkoppeling starten.
rem Zet een snelkoppeling naar dit bestand in de map Opstarten (Win+R, shell:startup)
rem zodat de koppeling bij het aanzetten van de computer vanzelf start.
title FD printerkoppeling
cd /d "%~dp0"
:loop
node printer-agent.js
echo Printerkoppeling gestopt, opnieuw starten over 10 seconden...
timeout /t 10 /nobreak >nul
goto loop
