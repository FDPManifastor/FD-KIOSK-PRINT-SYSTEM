# FD Kiosk - verwijderen
# Verwijdert de taak "FD Kiosk", de instellingen en C:\kiosk. Is direct printen
# geinstalleerd, dan wordt dat ook verwijderd (de printerwachtrijen alleen als je dat bevestigt).
$bron = $PSScriptRoot
Write-Host ""
Write-Host "=== FD Kiosk verwijderen ===" -ForegroundColor Cyan

$printen = Join-Path $bron "Direct-printen\uninstall-printen.ps1"
if ((Test-Path $printen) -and (Test-Path "C:\kiosk\print-watcher.ps1")) { & $printen }

if (Test-Path "$bron\stoppen.ps1") { & "$bron\stoppen.ps1" }
Unregister-ScheduledTask -TaskName "FD Kiosk" -Confirm:$false -ErrorAction SilentlyContinue

$lnk = Join-Path ([Environment]::GetFolderPath("CommonStartup")) "FD Kiosk.lnk"
if (Test-Path $lnk) { Remove-Item $lnk -Force }
$oud = Join-Path ([Environment]::GetFolderPath("Startup")) "Kiosk.lnk"
if (Test-Path $oud) { Remove-Item $oud -Force }

Remove-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Google\Chrome" -Name "BackgroundModeEnabled" -ErrorAction SilentlyContinue
Remove-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\EdgeUI" -Name "AllowEdgeSwipe" -ErrorAction SilentlyContinue

Start-Sleep -Seconds 2
Remove-Item "C:\kiosk" -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "[OK] Kiosk verwijderd." -ForegroundColor Green
Write-Host "Automatisch aanmelden staat nog aan; zet dat zo nodig uit via netplwiz."
