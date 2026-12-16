# FD Kiosk - testmodus (kiosk aan en uit op een pc die ook voor gewoon werk wordt gebruikt)
#
# Voor de test-pc aan de balie. Eerst de kiosk gewoon installeren (Installeren.bat,
# kies Teststation). Daarna:
#   Test-UIT.bat  de kiosk staat uit: niets start vanzelf, Chrome werkt weer gewoon.
#   Test-AAN.bat  de kiosk staat aan, zoals op een klantencomputer.
#
# UIT: de vier taken worden gestopt en uitgeschakeld (ook na opnieuw aanmelden blijft de
# kiosk uit), de kiosk-Chrome sluit, en de Chrome-instellingen van de kiosk (downloadmap,
# geen wachtwoorden bewaren, ...) en de veegblokkade gaan eruit.
# AAN: die instellingen komen terug en de taken starten.
# De installatie zelf (C:\kiosk, printerwachtrijen, printmappen) blijft staan.
# Werkt met Windows PowerShell 5.1; gestart met beheerdersrechten door de .bat-bestanden.

param([ValidateSet('aan', 'uit')][string]$Stand = 'uit')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$titel = 'FD Kiosk testmodus'
$tasks = @('FD Kiosk Printen', 'FD Kiosk Printerteller', 'FD Kiosk Terugknop', 'FD Kiosk')
$scripts = @('*\kiosk.ps1*', '*terugknop.ps1*', '*print-watcher.ps1*', '*printer-teller.ps1*')
$policy = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
$popups = "$policy\PopupsAllowedForUrls"
$allow = "$policy\AutomaticDownloadsAllowedForUrls"
$edge = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\EdgeUI'
$zeroNames = @('PromptForDownload', 'BackgroundModeEnabled', 'PasswordManagerEnabled', 'AutofillAddressEnabled', 'AutofillCreditCardEnabled',
    'BrowserSignin', 'PrivacySandboxPromptEnabled', 'PromotionalTabsEnabled', 'DefaultBrowserSettingEnabled')

function Get-KioskServer {
    $url = [string](Get-Content 'C:\kiosk\station.txt' -ErrorAction SilentlyContinue | Select-Object -First 1)
    $m = [regex]::Match($url, '^(https?://[^/]+)')
    if ($m.Success) { return $m.Groups[1].Value }
    return ''
}

function Stop-KioskProcesses {
    foreach ($pattern in $scripts) {
        Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like $pattern -and $_.ProcessId -ne $PID } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }
    Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like '*chrome-profiel*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# Alleen de regel van de kiosk weghalen; andere regels in dezelfde lijst blijven staan.
function Remove-ListEntry([string]$key, [string]$value) {
    if (-not (Test-Path $key) -or -not $value) { return }
    $props = Get-ItemProperty -Path $key
    foreach ($p in $props.PSObject.Properties) {
        if ($p.Name -notlike 'PS*' -and [string]$p.Value -eq $value) { Remove-ItemProperty -Path $key -Name $p.Name -ErrorAction SilentlyContinue }
    }
}

try {
    if (-not (Test-Path 'C:\kiosk\kiosk.ps1')) {
        throw 'Op deze pc staat nog geen kiosk. Installeer eerst FD-Kiosk-installatie (Installeren.bat, kies Teststation).'
    }
    $server = Get-KioskServer
    $found = @($tasks | Where-Object { Get-ScheduledTask -TaskName $_ -ErrorAction SilentlyContinue })

    if ($Stand -eq 'uit') {
        foreach ($task in $found) {
            try { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue } catch { }
            Disable-ScheduledTask -TaskName $task | Out-Null
        }
        Stop-KioskProcesses
        if (Test-Path $policy) {
            foreach ($name in @('DownloadDirectory') + $zeroNames) { Remove-ItemProperty -Path $policy -Name $name -ErrorAction SilentlyContinue }
        }
        Remove-ListEntry $popups $server
        Remove-ListEntry $allow $server
        if (Test-Path $edge) { Remove-ItemProperty -Path $edge -Name 'AllowEdgeSwipe' -ErrorAction SilentlyContinue }
        Set-Content -Path 'C:\kiosk\testmodus.txt' -Value 'uit' -Encoding ASCII
        [void][System.Windows.Forms.MessageBox]::Show("De kiosk staat UIT.`n`nNiets van de kiosk start nog vanzelf, ook niet na opnieuw aanmelden.`n`nSluit Chrome helemaal af en open hem opnieuw: dan werkt hij weer gewoon.", $titel, 'OK', 'Information')
    } else {
        if (-not $server) { throw 'Geen station gevonden in C:\kiosk\station.txt. Draai Installeren.bat opnieuw.' }
        # Let op: New-Item -Force op een bestaande sleutel wist alle waarden; daarom alleen aanmaken als hij ontbreekt.
        if (-not (Test-Path $policy)) { New-Item -Path $policy -Force | Out-Null }
        if (-not (Test-Path $popups)) { New-Item -Path $popups -Force | Out-Null }
        Set-ItemProperty -Path $popups -Name '1' -Value $server
        foreach ($name in $zeroNames) { Set-ItemProperty -Path $policy -Name $name -Value 0 -Type DWord }
        if (Test-Path 'C:\kiosk\print-config.json') {
            $printRoot = 'C:\kiosk\print'
            try { $cfgRoot = (Get-Content -Raw 'C:\kiosk\print-config.json' | ConvertFrom-Json).root; if ($cfgRoot) { $printRoot = [string]$cfgRoot } } catch { }
            Set-ItemProperty -Path $policy -Name 'DownloadDirectory' -Value (Join-Path $printRoot '_Inbox')
            if (-not (Test-Path $allow)) { New-Item -Path $allow -Force | Out-Null }
            Set-ItemProperty -Path $allow -Name '1' -Value $server
        }
        Stop-KioskProcesses
        Start-Sleep -Seconds 2
        foreach ($task in $found) {
            Enable-ScheduledTask -TaskName $task | Out-Null
            try { Start-ScheduledTask -TaskName $task } catch { }
        }
        Set-Content -Path 'C:\kiosk\testmodus.txt' -Value 'aan' -Encoding ASCII
        [void][System.Windows.Forms.MessageBox]::Show("De kiosk staat AAN.`n`nSluit eerst je gewone Chrome: zolang de test loopt, komen ook die downloads in de map van de kiosk en worden ze na de sessie gewist.`n`nKlaar met testen? Dubbelklik op Test-UIT.", $titel, 'OK', 'Information')
    }
} catch {
    [void][System.Windows.Forms.MessageBox]::Show("Testmodus gestopt:`n`n" + $_.Exception.Message, $titel, 'OK', 'Error')
    exit 1
}
