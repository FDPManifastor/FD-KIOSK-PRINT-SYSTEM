# FD Kiosk - bijwerken (patch voor een pc die al geinstalleerd is)
#
# Zet de nieuwste scripts in C:\kiosk en herstart de taken. Instellingen blijven
# staan (station, printer, printersleutel, printerwachtrijen). Er worden geen
# vragen gesteld. Gestart door Bijwerken.bat (met beheerdersrechten), of door de
# updater met -Silent: dan komt er geen melding op het scherm en staat het
# resultaat in bijwerken-resultaat.txt naast dit script.

param([switch]$Silent)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$titel = 'FD Kiosk bijwerken'
$done = New-Object System.Collections.Generic.List[string]

try {
    if (-not (Test-Path 'C:\kiosk\kiosk.ps1')) {
        throw 'Deze pc heeft nog geen kiosk. Gebruik eerst FD-Kiosk-installatie (Installeren.bat).'
    }

    # Eerst de kiosk-bewaker stoppen: anders kan een bestand in gebruik zijn.
    if (Get-ScheduledTask -TaskName 'FD Kiosk' -ErrorAction SilentlyContinue) {
        try { Stop-ScheduledTask -TaskName 'FD Kiosk' -ErrorAction SilentlyContinue } catch { }
    }
    Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like '*\kiosk.ps1*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1

    # Kiosk-bewaker, stoppen-script en logo (het logo is niet onmisbaar: lukt het niet, dan gaat de rest door)
    foreach ($name in @('kiosk.ps1', 'stoppen.ps1', 'fd-logo.png')) {
        $src = Join-Path $here $name
        if (Test-Path $src) {
            try { Copy-Item -Force $src "C:\kiosk\$name" -ErrorAction Stop; $done.Add($name) }
            catch { if ($name -ne 'fd-logo.png') { throw } }
        }
    }

    # Terugknop ("Terug naar de kiosk") plaatsen en als taak laten starten.
    $knopSrc = Join-Path $here 'terugknop.ps1'
    if (Test-Path $knopSrc) {
        Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*terugknop.ps1*' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Copy-Item -Force $knopSrc 'C:\kiosk\terugknop.ps1'
        $done.Add('terugknop.ps1')
        $oud = Join-Path ([Environment]::GetFolderPath('Startup')) 'FD Kiosk terugknop.lnk'
        if (Test-Path $oud) { Remove-Item $oud -Force }
        $knopTaak = 'FD Kiosk Terugknop'
        $kioskTaak = Get-ScheduledTask -TaskName 'FD Kiosk' -ErrorAction SilentlyContinue
        if ($kioskTaak -and -not (Get-ScheduledTask -TaskName $knopTaak -ErrorAction SilentlyContinue)) {
            $knopActie = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" `
                -Argument ('--headless "' + "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" + '" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\kiosk\terugknop.ps1"')
            $knopTrigger = New-ScheduledTaskTrigger -AtLogOn
            $knopTrigger.Delay = 'PT15S'
            $knopHerhaal = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
            Register-ScheduledTask -TaskName $knopTaak -Action $knopActie -Trigger @($knopTrigger, $knopHerhaal) `
                -Principal $kioskTaak.Principal -Settings $kioskTaak.Settings `
                -Description "Knop 'Terug naar de kiosk' bij Gmail e.d." | Out-Null
            $done.Add('taak terugknop')
        }
    }

    # Updater (updates op afstand): script en instellingen in "C:\Program Files\FD Kiosk"
    # (alleen een beheerder kan daar schrijven; de taak draait als SYSTEM).
    $updSrc = Join-Path $here 'updater.ps1'
    if (Test-Path $updSrc) {
        $updHome = Join-Path $env:ProgramFiles 'FD Kiosk'
        if (-not (Test-Path $updHome)) { New-Item -ItemType Directory -Path $updHome -Force | Out-Null }
        Copy-Item -Force $updSrc (Join-Path $updHome 'updater.ps1')
        $done.Add('updater.ps1')
        $updConfig = Join-Path $updHome 'updater.json'
        if (-not (Test-Path $updConfig)) {
            $updServer = ''; $updStation = ''
            $updUrl = [string](Get-Content 'C:\kiosk\station.txt' -ErrorAction SilentlyContinue | Select-Object -First 1)
            $updMatch = [regex]::Match($updUrl, '^(https://[A-Za-z0-9.-]+)/.*files_([A-Za-z0-9_]+)\.html')
            if ($updMatch.Success) { $updServer = $updMatch.Groups[1].Value; $updStation = $updMatch.Groups[2].Value }
            if (-not $updStation -and (Test-Path 'C:\kiosk\print-config.json')) {
                try {
                    $updPrint = Get-Content -Raw 'C:\kiosk\print-config.json' | ConvertFrom-Json
                    if ([string]$updPrint.server -match '^https://[A-Za-z0-9.-]+$' -and [string]$updPrint.station -match '^[A-Za-z0-9_]+$') {
                        $updServer = [string]$updPrint.server; $updStation = [string]$updPrint.station
                    }
                } catch { }
            }
            if ($updStation) {
                @{ server = $updServer; station = $updStation } | ConvertTo-Json | Set-Content -Path $updConfig -Encoding ASCII
                $done.Add("updater voor station $updStation")
            } else {
                $done.Add('updater NIET ingesteld (station onbekend; draai Installeren.bat)')
            }
        }
        $updTaak = 'FD Kiosk Updater'
        # Tijdens een automatische update draait de taak zelf: dan niet opnieuw aanmaken.
        if (-not ($Silent -and (Get-ScheduledTask -TaskName $updTaak -ErrorAction SilentlyContinue))) {
            try {
                $updActie = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" `
                    -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $updHome 'updater.ps1') + '"')
                $updStart = New-ScheduledTaskTrigger -AtStartup
                $updStart.Delay = 'PT2M'
                $updHerhaal = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 10)
                $updPrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
                $updSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
                    -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
                Register-ScheduledTask -TaskName $updTaak -Action $updActie -Trigger @($updStart, $updHerhaal) `
                    -Principal $updPrincipal -Settings $updSettings -Force `
                    -Description 'Haalt updates voor de FD Kiosk op (doelversie van de Admin-pagina)' | Out-Null
                $done.Add('taak updater')
                # Meteen een keer draaien, zodat de pc zich direct meldt op de Admin-pagina.
                try { Start-ScheduledTask -TaskName $updTaak } catch { }
            } catch {
                $done.Add('taak updater NIET aangemaakt (' + $_.Exception.Message + ')')
            }
        }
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
        try {
            Set-ScheduledTask -TaskName $task -Action $action -Trigger $triggers -ErrorAction Stop | Out-Null
            $done.Add("taak $task onzichtbaar")
        } catch {
            $done.Add("taak $task NIET aangepast (" + $_.Exception.Message + ")")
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

    # Chrome-beleid voor een schone kiosk: pop-ups van de kiosk mogen (ook na een nieuw,
    # leeg profiel), nooit wachtwoorden of adressen bewaren, geen inlog- en welkomstschermen.
    $stationUrl = (Get-Content 'C:\kiosk\station.txt' -ErrorAction SilentlyContinue | Select-Object -First 1)
    $serverMatch = [regex]::Match([string]$stationUrl, '^(https?://[^/]+)')
    if ($serverMatch.Success) {
        # Let op: New-Item -Force op een bestaande registersleutel wist alle waarden erin
        # (zo verdween de downloadmap). Daarom alleen aanmaken als hij er nog niet is.
        $policy = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
        if (-not (Test-Path $policy)) { New-Item -Path $policy -Force | Out-Null }
        $popups = "$policy\PopupsAllowedForUrls"
        if (-not (Test-Path $popups)) { New-Item -Path $popups -Force | Out-Null }
        Set-ItemProperty -Path $popups -Name '1' -Value $serverMatch.Groups[1].Value
        # Direct printen: downloads altijd naar de printmap, zonder vragen (ook herstellen).
        if (Test-Path 'C:\kiosk\print-config.json') {
            $printRoot = 'C:\kiosk\print'
            try { $cfgRoot = (Get-Content -Raw 'C:\kiosk\print-config.json' | ConvertFrom-Json).root; if ($cfgRoot) { $printRoot = [string]$cfgRoot } } catch { }
            Set-ItemProperty -Path $policy -Name 'DownloadDirectory' -Value (Join-Path $printRoot '_Inbox')
            Set-ItemProperty -Path $policy -Name 'PromptForDownload' -Value 0 -Type DWord
            $allow = "$policy\AutomaticDownloadsAllowedForUrls"
            if (-not (Test-Path $allow)) { New-Item -Path $allow -Force | Out-Null }
            Set-ItemProperty -Path $allow -Name '1' -Value $serverMatch.Groups[1].Value
            $done.Add('downloadmap ' + (Join-Path $printRoot '_Inbox'))
        }
        Set-ItemProperty -Path $policy -Name 'BackgroundModeEnabled' -Value 0 -Type DWord
        foreach ($name in @('PasswordManagerEnabled', 'AutofillAddressEnabled', 'AutofillCreditCardEnabled', 'BrowserSignin', 'PrivacySandboxPromptEnabled', 'PromotionalTabsEnabled', 'DefaultBrowserSettingEnabled')) {
            Set-ItemProperty -Path $policy -Name $name -Value 0 -Type DWord
        }
        $done.Add('Chrome-beleid')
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
    if (Get-ScheduledTask -TaskName 'FD Kiosk Terugknop' -ErrorAction SilentlyContinue) {
        try { Stop-ScheduledTask -TaskName 'FD Kiosk Terugknop' -ErrorAction SilentlyContinue } catch { }
        Start-Sleep -Seconds 3
        Start-ScheduledTask -TaskName 'FD Kiosk Terugknop'
        $done.Add('terugknop herstart')
    }

    $versie = ''
    $versionFile = Join-Path $here 'VERSIE.txt'
    if (Test-Path $versionFile) { $versie = (Get-Content $versionFile | Select-Object -First 1) }
    if ($versie) { Set-Content -Path 'C:\kiosk\versie.txt' -Value $versie -Encoding ASCII }

    if ($Silent) {
        try { Set-Content -Path (Join-Path $here 'bijwerken-resultaat.txt') -Value ("Bijgewerkt naar $versie. " + ($done -join ', ')) -Encoding UTF8 } catch { }
    } else {
        [void][System.Windows.Forms.MessageBox]::Show("Bijgewerkt naar $versie.`n`nNieuwe bestanden: $($done -join ', ')`n`nDe kiosk is opnieuw gestart.", $titel, 'OK', 'Information')
    }
} catch {
    if ($Silent) {
        try { Set-Content -Path (Join-Path $here 'bijwerken-resultaat.txt') -Value ('Bijwerken gestopt: ' + $_.Exception.Message) -Encoding UTF8 } catch { }
    } else {
        [void][System.Windows.Forms.MessageBox]::Show("Bijwerken gestopt:`n`n" + $_.Exception.Message, $titel, 'OK', 'Error')
    }
    exit 1
}
