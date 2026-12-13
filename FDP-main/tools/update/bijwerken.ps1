# FD Kiosk - bijwerken (patch voor een pc die al geinstalleerd is)
#
# Zet de nieuwste scripts in C:\kiosk en herstart de taken. Instellingen blijven
# staan (station, printer, printersleutel, printerwachtrijen). Er worden geen
# vragen gesteld. Gestart door Bijwerken.bat (met beheerdersrechten).

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$titel = 'FD Kiosk bijwerken'
$done = New-Object System.Collections.Generic.List[string]

try {
    if (-not (Test-Path 'C:\kiosk\kiosk.ps1')) {
        throw 'Deze pc heeft nog geen kiosk. Gebruik eerst FD-Kiosk-installatie (Installeren.bat).'
    }

    # Kiosk-bewaker en stoppen-script
    foreach ($name in @('kiosk.ps1', 'stoppen.ps1')) {
        $src = Join-Path $here $name
        if (Test-Path $src) { Copy-Item -Force $src "C:\kiosk\$name"; $done.Add($name) }
    }

    # Direct printen (alleen als het al geinstalleerd is)
    if (Test-Path 'C:\kiosk\print-config.json') {
        foreach ($name in @('print-watcher.ps1', 'printer-teller.ps1')) {
            $src = Join-Path $here $name
            if (Test-Path $src) { Copy-Item -Force $src "C:\kiosk\$name"; $done.Add($name) }
        }
    }

    # Taken onzichtbaar laten starten (conhost --headless). Met Windows Terminal als
    # standaard console kwam er anders een zwart venster; wie dat sloot, stopte het script.
    $ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
    $conhost = "$env:WINDIR\System32\conhost.exe"
    $taskScripts = @{ 'FD Kiosk' = 'C:\kiosk\kiosk.ps1'; 'FD Kiosk Printen' = 'C:\kiosk\print-watcher.ps1'; 'FD Kiosk Printerteller' = 'C:\kiosk\printer-teller.ps1' }
    foreach ($task in $taskScripts.Keys) {
        $t = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
        if (-not $t -or -not (Test-Path $conhost)) { continue }
        $psArgs = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $taskScripts[$task] + '"'
        $action = New-ScheduledTaskAction -Execute $conhost -Argument ('--headless "' + $ps + '" ' + $psArgs)
        $triggers = @($t.Triggers)
        if ($task -ne 'FD Kiosk') {
            # Bewaker: elke 5 minuten opnieuw proberen (draait hij al, dan gebeurt er niets).
            $hasRepeat = $triggers | Where-Object { $_.Repetition -and $_.Repetition.Interval }
            if (-not $hasRepeat) {
                $triggers += New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
            }
        }
        Set-ScheduledTask -TaskName $task -Action $action -Trigger $triggers | Out-Null
        $done.Add("taak $task onzichtbaar")
    }

    # Taken opnieuw starten zodat de nieuwe scripts draaien.
    foreach ($task in @('FD Kiosk Printen', 'FD Kiosk Printerteller')) {
        if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
            try { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue } catch { }
            Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
                Where-Object { ($task -eq 'FD Kiosk Printen' -and $_.CommandLine -like '*print-watcher.ps1*') -or ($task -eq 'FD Kiosk Printerteller' -and $_.CommandLine -like '*printer-teller.ps1*') } |
                ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
            # Even wachten: anders ziet Windows de oude taak nog als bezig en start hij de nieuwe niet.
            Start-Sleep -Seconds 3
            Start-ScheduledTask -TaskName $task
        }
    }

    # Kiosk-Chrome herstarten zodat de nieuwe instellingen (schermvullend) gelden.
    if (Get-ScheduledTask -TaskName 'FD Kiosk' -ErrorAction SilentlyContinue) {
        try { Stop-ScheduledTask -TaskName 'FD Kiosk' -ErrorAction SilentlyContinue } catch { }
        Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*\kiosk.ps1*' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*chrome-profiel*' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 3
        Start-ScheduledTask -TaskName 'FD Kiosk'
        $done.Add('kiosk herstart')
    }

    $versie = ''
    $versionFile = Join-Path $here 'VERSIE.txt'
    if (Test-Path $versionFile) { $versie = (Get-Content $versionFile | Select-Object -First 1) }
    if ($versie) { Set-Content -Path 'C:\kiosk\versie.txt' -Value $versie -Encoding ASCII }

    [void][System.Windows.Forms.MessageBox]::Show("Bijgewerkt naar $versie.`n`nNieuwe bestanden: $($done -join ', ')`n`nDe kiosk is opnieuw gestart.", $titel, 'OK', 'Information')
} catch {
    [void][System.Windows.Forms.MessageBox]::Show("Bijwerken gestopt:`n`n" + $_.Exception.Message, $titel, 'OK', 'Error')
    exit 1
}
