# FD Kiosk - verwijderen
$bron = $PSScriptRoot
Write-Host ""
Write-Host "=== FD Kiosk verwijderen ===" -ForegroundColor Cyan

# Direct printen ook verwijderen (als het geinstalleerd is)
$printen = Join-Path $bron "Direct-printen\uninstall-printen.ps1"
if ((Test-Path $printen) -and (Test-Path "C:\kiosk\print-watcher.ps1")) { & $printen }

if (Test-Path "$bron\stoppen.ps1") { & "$bron\stoppen.ps1" }

Unregister-ScheduledTask -TaskName "FD Kiosk" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "FD Kiosk Terugknop" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "FD Kiosk Updater" -Confirm:$false -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:ProgramFiles "FD Kiosk") -Recurse -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
    Where-Object { $_.CommandLine -like "*terugknop.ps1*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$knop = Join-Path ([Environment]::GetFolderPath("Startup")) "FD Kiosk terugknop.lnk"
if (Test-Path $knop) { Remove-Item $knop -Force }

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
