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

# Een taak starten. Staat hij uitgeschakeld (in Taakplanner), dan eerst weer aanzetten:
# anders stopt het bijwerken halverwege en draait het printscript niet meer.
# Lukt het starten niet, dan gaat het bijwerken door en staat het in de melding.
function Start-KioskTask([string]$name) {
    try {
        $t = Get-ScheduledTask -TaskName $name -ErrorAction Stop
        if ([string]$t.State -eq 'Disabled') {
            Enable-ScheduledTask -TaskName $name -ErrorAction Stop | Out-Null
            $done.Add("taak $name stond uit, weer aangezet")
        }
        Start-ScheduledTask -TaskName $name -ErrorAction Stop
    } catch {
        $done.Add("taak $name NIET gestart (" + $_.Exception.Message + ")")
    }
}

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
            Start-KioskTask $task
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
        Start-KioskTask 'FD Kiosk'
        $done.Add('kiosk herstart')
    }
    if (Get-ScheduledTask -TaskName 'FD Kiosk Terugknop' -ErrorAction SilentlyContinue) {
        try { Stop-ScheduledTask -TaskName 'FD Kiosk Terugknop' -ErrorAction SilentlyContinue } catch { }
        Start-Sleep -Seconds 3
        Start-KioskTask 'FD Kiosk Terugknop'
        $done.Add('terugknop herstart')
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
