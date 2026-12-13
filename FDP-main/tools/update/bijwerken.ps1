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

    $versie = ''
    $versionFile = Join-Path $here 'VERSIE.txt'
    if (Test-Path $versionFile) { $versie = (Get-Content $versionFile | Select-Object -First 1) }
    if ($versie) { Set-Content -Path 'C:\kiosk\versie.txt' -Value $versie -Encoding ASCII }

    [void][System.Windows.Forms.MessageBox]::Show("Bijgewerkt naar $versie.`n`nNieuwe bestanden: $($done -join ', ')`n`nDe kiosk-bewaker gebruikt de nieuwe versie na de volgende herstart.", $titel, 'OK', 'Information')
} catch {
    [void][System.Windows.Forms.MessageBox]::Show("Bijwerken gestopt:`n`n" + $_.Exception.Message, $titel, 'OK', 'Error')
    exit 1
}
