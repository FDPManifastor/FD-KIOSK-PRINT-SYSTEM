# FD Kiosk - stoppen (voor onderhoud)
# Stopt de bewaker (kiosk.ps1) en de kiosk-Chrome. Na een herstart start de kiosk weer.
# Het printscript (direct printen) blijft draaien.

Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*kiosk.ps1*" -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*chrome-profiel*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Write-Host "Kiosk gestopt. Na een herstart start hij weer vanzelf."
