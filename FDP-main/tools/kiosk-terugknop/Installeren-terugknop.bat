@echo off
rem FD Printing Center - knop "Terug naar de kiosk" installeren.
rem Kopieert terugknop.ps1 naar C:\kiosk, zet een snelkoppeling in Opstarten
rem (start bij elke aanmelding) en start de knop meteen.
title Terugknop installeren
cd /d "%~dp0"

if not exist "C:\kiosk" mkdir "C:\kiosk"
copy /Y "terugknop.ps1" "C:\kiosk\terugknop.ps1" >nul
if errorlevel 1 (
  echo Kon terugknop.ps1 niet kopieren naar C:\kiosk.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\FD Kiosk terugknop.lnk');" ^
  "$s.TargetPath = 'powershell.exe';" ^
  "$s.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\kiosk\terugknop.ps1';" ^
  "$s.WindowStyle = 7;" ^
  "$s.Save()"

start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\kiosk\terugknop.ps1"

echo.
echo Klaar. De knop "Terug naar de kiosk" verschijnt onderin zodra er een
echo ander Chrome-venster dan de kiosk open staat (bijvoorbeeld Gmail).
echo Hij start voortaan vanzelf bij het aanmelden.
echo.
pause
