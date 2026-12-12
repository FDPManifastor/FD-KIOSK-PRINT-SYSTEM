# FD Printing Center - direct printen verwijderen.
# Verwijdert de taak "FD Kiosk Printen", het printscript, de printmappen (met alle
# bestanden), SumatraPDF en de Chrome-downloadinstellingen. De 4 printerwachtrijen
# alleen als je dat bevestigt.
Add-Type -AssemblyName System.Windows.Forms
$titel = 'FD Kiosk - direct printen verwijderen'

Unregister-ScheduledTask -TaskName 'FD Kiosk Printen' -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName 'FD Kiosk Printerteller' -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*print-watcher.ps1*' -or $_.CommandLine -like '*printer-teller.ps1*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1

foreach ($path in @('C:\kiosk\print', 'C:\kiosk\SumatraPDF', 'C:\kiosk\print-watcher.ps1', 'C:\kiosk\printer-teller.ps1', 'C:\kiosk\print-config.json')) {
    if (Test-Path $path) { Remove-Item -Recurse -Force $path -ErrorAction SilentlyContinue }
}

$policy = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
Remove-ItemProperty -Path $policy -Name 'DownloadDirectory' -ErrorAction SilentlyContinue
Remove-ItemProperty -Path $policy -Name 'PromptForDownload' -ErrorAction SilentlyContinue
Remove-Item -Path "$policy\AutomaticDownloadsAllowedForUrls" -Recurse -ErrorAction SilentlyContinue

$answer = [System.Windows.Forms.MessageBox]::Show("Ook de 4 printerwachtrijen verwijderen?`n(FD ZW Enkelzijdig, FD ZW Dubbelzijdig, FD KL Enkelzijdig, FD KL Dubbelzijdig)", $titel, 'YesNo', 'Question')
if ($answer -eq 'Yes') {
    foreach ($name in @('FD ZW Enkelzijdig', 'FD ZW Dubbelzijdig', 'FD KL Enkelzijdig', 'FD KL Dubbelzijdig')) {
        Remove-Printer -Name $name -ErrorAction SilentlyContinue
    }
}
[void][System.Windows.Forms.MessageBox]::Show('Direct printen is verwijderd. Herstart de pc zodat Chrome weer de gewone downloadmap gebruikt.', $titel, 'OK', 'Information')
