# FD Printing Center - direct printen installeren op een kiosk-pc
#
# Doet in een keer:
#  1. 4 printerwachtrijen aanmaken voor de printer van dit station:
#       FD ZW Enkelzijdig, FD ZW Dubbelzijdig, FD KL Enkelzijdig, FD KL Dubbelzijdig
#     (zelfde driver en IP-adres, elk met eigen standaardinstellingen).
#  2. De printmappen in C:\kiosk\print maken.
#  3. SumatraPDF neerzetten (print de PDF's zonder venster).
#  4. Het printscript + instellingen naar C:\kiosk kopieren.
#  5. Chrome instellen: downloads van de kiosk automatisch naar C:\kiosk\print\_Inbox.
#  6. Taakplanner-taak "FD Kiosk Printen" (start bij aanmelden) en meteen starten.
#
# Wordt gestart door Installeren-printen.bat (met beheerdersrechten).
# Opnieuw draaien mag altijd: bestaande onderdelen worden bijgewerkt.

param([switch]$FromKiosk) # vanuit de kiosk-installer: daar wordt aan het eind herstart

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName Microsoft.VisualBasic

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$kioskDir = 'C:\kiosk'
$root = 'C:\kiosk\print'
$sumatraDir = 'C:\kiosk\SumatraPDF'
$sumatraExe = Join-Path $sumatraDir 'SumatraPDF.exe'
$sumatraUrl = 'https://www.sumatrapdfreader.org/dl/rel/3.6.1/SumatraPDF-3.6.1-64.zip'
$server = 'https://fd-kiosk-print-system.onrender.com'
$taskName = 'FD Kiosk Printen'
$titel = 'FD Kiosk - direct printen'

$queues = @(
    @{ name = 'FD ZW Enkelzijdig';  color = $false; duplex = 'OneSided' },
    @{ name = 'FD ZW Dubbelzijdig'; color = $false; duplex = 'TwoSidedLongEdge' },
    @{ name = 'FD KL Enkelzijdig';  color = $true;  duplex = 'OneSided' },
    @{ name = 'FD KL Dubbelzijdig'; color = $true;  duplex = 'TwoSidedLongEdge' }
)

function Show-Info([string]$text) { [void][System.Windows.Forms.MessageBox]::Show($text, $titel, 'OK', 'Information') }
function Show-Error([string]$text) { [void][System.Windows.Forms.MessageBox]::Show($text, $titel, 'OK', 'Error') }
function Ask-YesNo([string]$text) { return ([System.Windows.Forms.MessageBox]::Show($text, $titel, 'YesNo', 'Question') -eq 'Yes') }

# Keuzelijst met grote knoppen (touchscreen).
function Select-Option([string]$question, [string[]]$options) {
    $form = New-Object System.Windows.Forms.Form
    $form.Text = $titel
    $form.StartPosition = 'CenterScreen'
    $form.Width = 720
    $form.Height = 160 + 80 * $options.Count
    $form.TopMost = $true
    $form.Font = New-Object System.Drawing.Font('Segoe UI', 12)
    $label = New-Object System.Windows.Forms.Label
    $label.Text = $question
    $label.AutoSize = $false
    $label.Width = 680; $label.Height = 60; $label.Left = 15; $label.Top = 10
    $form.Controls.Add($label)
    $script:gekozen = $null
    $top = 75
    foreach ($option in $options) {
        $button = New-Object System.Windows.Forms.Button
        $button.Text = $option
        $button.Width = 670; $button.Height = 65; $button.Left = 15; $button.Top = $top
        $button.Tag = $option
        $button.Add_Click({ $script:gekozen = $this.Tag; $this.FindForm().Close() })
        $form.Controls.Add($button)
        $top += 75
    }
    [void]$form.ShowDialog()
    return $script:gekozen
}

function Write-Step([string]$text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Write-Ok([string]$text) { Write-Host "[OK] $text" -ForegroundColor Green }
function Write-Warn([string]$text) { Write-Host "[LET OP] $text" -ForegroundColor Yellow }

try {
    # ------------------------------------------------------------------ station
    Write-Step 'Station'
    $station = ''
    if (Test-Path "$kioskDir\station.txt") {
        $m = [regex]::Match((Get-Content -Raw "$kioskDir\station.txt"), 'files_([A-Za-z0-9_]+)\.html')
        if ($m.Success) { $station = $m.Groups[1].Value }
    }
    if (-not $station) {
        $station = [Microsoft.VisualBasic.Interaction]::InputBox("Geen kiosk-station gevonden in C:\kiosk\station.txt.`nInstalleer eerst de kiosk, of typ hier het station (bijv. test_copy1 of utrecht_copy2):", $titel, 'test_copy1').Trim()
        if (-not $station) { throw 'Geen station gekozen.' }
    }
    Write-Ok "Station: $station"

    # ------------------------------------------------------------------ printer: IP en driver
    Write-Step 'Printer'
    $tcpPorts = @{}
    Get-PrinterPort -ErrorAction SilentlyContinue | Where-Object { $_.PrinterHostAddress } | ForEach-Object { $tcpPorts[$_.Name] = $_.PrinterHostAddress }
    $existing = @(Get-Printer -ErrorAction SilentlyContinue | Where-Object { $tcpPorts.ContainsKey($_.PortName) })

    $configPath = "$kioskDir\print-config.json"
    $defaultIp = ''
    if (Test-Path $configPath) { try { $defaultIp = (Get-Content -Raw $configPath | ConvertFrom-Json).printerIp } catch { } }
    if (-not $defaultIp -and $existing.Count -gt 0) { $defaultIp = $tcpPorts[$existing[0].PortName] }

    $ip = [Microsoft.VisualBasic.Interaction]::InputBox("IP-adres van de printer van dit station (Canon: Instellingen > Netwerk, of het configuratierapport):", $titel, $defaultIp).Trim()
    if ($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { throw "Geen geldig IP-adres: '$ip'" }

    # Driver: die van de printers die al op dit IP-adres staan, anders kiezen uit de geinstalleerde drivers.
    $driverNames = @($existing | Where-Object { $tcpPorts[$_.PortName] -eq $ip } | ForEach-Object { $_.DriverName } | Select-Object -Unique)
    if ($driverNames.Count -eq 0) {
        # Driver meegeleverd in de map 'driver' (een .inf)? Dan eerst toevoegen.
        $inf = Get-ChildItem -Path (Join-Path $here 'driver') -Filter '*.inf' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($inf) {
            Write-Host "Driver toevoegen uit $($inf.FullName) ..."
            & pnputil.exe /add-driver $inf.FullName /install | Out-Null
        }
        $driverNames = @(Get-PrinterDriver | Where-Object { $_.Name -notmatch 'Microsoft|Remote Desktop|OneNote|Fax|XPS|PDF' } | ForEach-Object { $_.Name } | Select-Object -Unique)
    }
    if ($driverNames.Count -eq 0) {
        throw "Geen printerdriver gevonden. Installeer eerst de Canon-driver (bijv. 'Canon Generic Plus UFR II' of 'PCL6') of zet de driver (.inf) in de map 'driver' naast dit script."
    }
    $driver = $driverNames[0]
    if ($driverNames.Count -gt 1) {
        $driver = Select-Option 'Welke printerdriver hoort bij de printer van dit station?' $driverNames
        if (-not $driver) { throw 'Geen driver gekozen.' }
    }
    Write-Ok "Printer $ip met driver '$driver'"

    # ------------------------------------------------------------------ wachtrijen
    Write-Step 'Printerwachtrijen'
    $portName = "IP_$ip"
    if (-not (Get-PrinterPort -Name $portName -ErrorAction SilentlyContinue)) {
        Add-PrinterPort -Name $portName -PrinterHostAddress $ip
    }
    foreach ($q in $queues) {
        $current = Get-Printer -Name $q.name -ErrorAction SilentlyContinue
        if ($current -and ($current.DriverName -ne $driver)) {
            Remove-Printer -Name $q.name
            $current = $null
        }
        if (-not $current) {
            Add-Printer -Name $q.name -DriverName $driver -PortName $portName
        } elseif ($current.PortName -ne $portName) {
            Set-Printer -Name $q.name -PortName $portName
        }
        try {
            Set-PrintConfiguration -PrinterName $q.name -Color $q.color -DuplexingMode $q.duplex -PaperSize A4
            $check = Get-PrintConfiguration -PrinterName $q.name
            if (($check.Color -ne $q.color) -or ($check.DuplexingMode -ne $q.duplex)) {
                Write-Warn "$($q.name): de driver nam niet alle instellingen over (kleur=$($check.Color), zijden=$($check.DuplexingMode)). Zet ze met de hand bij Printers > Voorkeursinstellingen."
            } else {
                Write-Ok "$($q.name) (kleur=$($q.color), zijden=$($q.duplex), A4)"
            }
        } catch {
            Write-Warn "$($q.name): instellingen konden niet automatisch gezet worden: $($_.Exception.Message)"
        }
    }

    # ------------------------------------------------------------------ mappen
    Write-Step 'Printmappen'
    $profileDirs = @('ZW_A4_Enkelzijdig', 'ZW_A4_Dubbelzijdig', 'KL_A4_Enkelzijdig', 'KL_A4_Dubbelzijdig', 'ZW_A3_Enkelzijdig', 'KL_A3_Enkelzijdig')
    foreach ($dir in @('_Inbox', '_Bezig', '_Geprint', '_Fout') + $profileDirs) {
        New-Item -ItemType Directory -Path (Join-Path $root $dir) -Force | Out-Null
    }
    # De aangemelde gebruiker (kiosk-account) moet hier mogen schrijven en wissen.
    & icacls.exe $root /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q | Out-Null
    Write-Ok $root

    # ------------------------------------------------------------------ SumatraPDF
    Write-Step 'SumatraPDF'
    New-Item -ItemType Directory -Path $sumatraDir -Force | Out-Null
    $bundled = Get-ChildItem -Path $here -Filter 'SumatraPDF*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($bundled) {
        Copy-Item -Force $bundled.FullName $sumatraExe
    } elseif (-not (Test-Path $sumatraExe)) {
        Write-Host "Downloaden van $sumatraUrl ..."
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $zip = Join-Path $env:TEMP 'SumatraPDF.zip'
        $unzip = Join-Path $env:TEMP 'SumatraPDF-uitpak'
        Invoke-WebRequest -Uri $sumatraUrl -OutFile $zip -UseBasicParsing
        if (Test-Path $unzip) { Remove-Item -Recurse -Force $unzip }
        Expand-Archive -Path $zip -DestinationPath $unzip -Force
        $exe = Get-ChildItem -Path $unzip -Filter '*.exe' -Recurse | Select-Object -First 1
        if (-not $exe) { throw 'SumatraPDF.exe niet gevonden in de download.' }
        Copy-Item -Force $exe.FullName $sumatraExe
        Remove-Item -Force $zip; Remove-Item -Recurse -Force $unzip
    }
    & icacls.exe $sumatraDir /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q | Out-Null
    Write-Ok $sumatraExe

    # ------------------------------------------------------------------ script en instellingen
    Write-Step 'Printscript'
    Copy-Item -Force (Join-Path $here 'print-watcher.ps1') "$kioskDir\print-watcher.ps1"
    Copy-Item -Force (Join-Path $here 'printer-teller.ps1') "$kioskDir\printer-teller.ps1"

    # Printersleutel voor de printerteller (beheerpagina > Links voor de locaties > Printerkoppeling).
    $oldKey = ''
    if (Test-Path $configPath) { try { $oldKey = [string](Get-Content -Raw $configPath | ConvertFrom-Json).printerKey } catch { } }
    $printerKey = [Microsoft.VisualBasic.Interaction]::InputBox("Printerteller: plak de printersleutel.`n`nTe vinden op de beheerpagina van de kiosk > Links voor de locaties > Printerkoppeling.`n`nLeeg laten = geen printerteller.", $titel, $oldKey).Trim()
    $config = [ordered]@{
        _uitleg = 'Direct printen (hot folders). Per printmap: printer = Windows-wachtrij, settings = SumatraPDF-instellingen. station leeg = uit C:\kiosk\station.txt. Na een wijziging: pc herstarten of de taak FD Kiosk Printen opnieuw starten.'
        server = $server
        station = ''
        printerIp = $ip
        printerKey = $printerKey
        snmpCommunity = 'public'
        counterIntervalSeconds = 5
        root = $root
        sumatra = $sumatraExe
        maxAgeMinutes = 180
        profiles = [ordered]@{
            ZW_A4_Enkelzijdig  = @{ printer = 'FD ZW Enkelzijdig';  settings = 'paper=A4,monochrome,simplex' }
            ZW_A4_Dubbelzijdig = @{ printer = 'FD ZW Dubbelzijdig'; settings = 'paper=A4,monochrome,duplexlong' }
            KL_A4_Enkelzijdig  = @{ printer = 'FD KL Enkelzijdig';  settings = 'paper=A4,color,simplex' }
            KL_A4_Dubbelzijdig = @{ printer = 'FD KL Dubbelzijdig'; settings = 'paper=A4,color,duplexlong' }
            ZW_A3_Enkelzijdig  = @{ printer = 'FD ZW Enkelzijdig';  settings = 'paper=A3,monochrome,simplex' }
            KL_A3_Enkelzijdig  = @{ printer = 'FD KL Enkelzijdig';  settings = 'paper=A3,color,simplex' }
        }
    }
    $config | ConvertTo-Json -Depth 5 | Set-Content -Path $configPath -Encoding UTF8
    Write-Ok "$kioskDir\print-watcher.ps1 en $configPath"

    # ------------------------------------------------------------------ Chrome
    Write-Step 'Chrome'
    # Let op: New-Item -Force op een bestaande registersleutel wist alle waarden erin.
    $policy = 'HKLM:\SOFTWARE\Policies\Google\Chrome'
    if (-not (Test-Path $policy)) { New-Item -Path $policy -Force | Out-Null }
    Set-ItemProperty -Path $policy -Name 'DownloadDirectory' -Value "$root\_Inbox"
    Set-ItemProperty -Path $policy -Name 'PromptForDownload' -Value 0 -Type DWord
    $allow = "$policy\AutomaticDownloadsAllowedForUrls"
    if (-not (Test-Path $allow)) { New-Item -Path $allow -Force | Out-Null }
    Set-ItemProperty -Path $allow -Name '1' -Value $server
    # Schone kiosk: pop-ups van de kiosk toestaan (ook na een nieuw, leeg Chrome-profiel),
    # nooit wachtwoorden of adressen bewaren, geen inlog- en welkomstschermen.
    $popups = "$policy\PopupsAllowedForUrls"
    if (-not (Test-Path $popups)) { New-Item -Path $popups -Force | Out-Null }
    Set-ItemProperty -Path $popups -Name '1' -Value $server
    foreach ($name in @('PasswordManagerEnabled', 'AutofillAddressEnabled', 'AutofillCreditCardEnabled', 'BrowserSignin', 'PrivacySandboxPromptEnabled', 'PromotionalTabsEnabled', 'DefaultBrowserSettingEnabled')) {
        Set-ItemProperty -Path $policy -Name $name -Value 0 -Type DWord
    }
    Write-Ok "Downloads gaan automatisch naar $root\_Inbox (geldt na herstart van Chrome)."

    function New-HiddenAction([string]$script) {
        $ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
        $conhost = "$env:WINDIR\System32\conhost.exe"
        $psArgs = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $script + '"'
        if (Test-Path $conhost) {
            return New-ScheduledTaskAction -Execute $conhost -Argument ('--headless "' + $ps + '" ' + $psArgs)
        }
        return New-ScheduledTaskAction -Execute $ps -Argument $psArgs
    }

    # ------------------------------------------------------------------ Taakplanner
    Write-Step 'Taakplanner'
    $users = (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-545')).Translate([System.Security.Principal.NTAccount]).Value
    # Onzichtbaar starten via conhost --headless: met Windows Terminal als standaard
    # console verschijnt anders een zwart venster, en wie dat sluit stopt het script.
    $action = New-HiddenAction 'C:\kiosk\print-watcher.ps1'
    $logon = New-ScheduledTaskTrigger -AtLogOn
    $logon.Delay = 'PT15S'
    # Bewaker: elke 5 minuten opnieuw proberen (draait hij al, dan gebeurt er niets).
    $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
    $trigger = @($logon, $repeat)
    $principal = New-ScheduledTaskPrincipal -GroupId $users -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    try { Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue } catch { }
    Start-Sleep -Seconds 3
    Start-ScheduledTask -TaskName $taskName
    Write-Ok "Taak '$taskName' staat klaar en is gestart."

    # ------------------------------------------------------------------ Printerteller
    Write-Step 'Printerteller'
    $counterTask = 'FD Kiosk Printerteller'
    $counterInfo = 'niet ingesteld (geen printersleutel)'
    if ($printerKey) {
        $counterAction = New-HiddenAction 'C:\kiosk\printer-teller.ps1'
        Register-ScheduledTask -TaskName $counterTask -Action $counterAction -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
        try { Stop-ScheduledTask -TaskName $counterTask -ErrorAction SilentlyContinue } catch { }
        Start-Sleep -Seconds 3
        Start-ScheduledTask -TaskName $counterTask
        # Een keer uitlezen om te laten zien of de printer antwoordt.
        $test = & "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$kioskDir\printer-teller.ps1" -Test 2>&1 | Out-String
        $counterInfo = $test.Trim()
        Write-Ok "Taak '$counterTask' gestart. $counterInfo"
    } else {
        Unregister-ScheduledTask -TaskName $counterTask -Confirm:$false -ErrorAction SilentlyContinue
        Write-Warn 'Geen printersleutel: printerteller niet ingesteld.'
    }

    if ($FromKiosk) {
        Show-Info "Direct printen is geinstalleerd voor station $station.`n`nPrinter $ip, 4 wachtrijen (FD ZW/KL Enkelzijdig/Dubbelzijdig).`nLogboek: $root\print-log.txt`n`nPrinterteller: $counterInfo"
        exit 0
    }
    $restart = Ask-YesNo "Direct printen is geinstalleerd voor station $station.`n`nPrinter $ip, 4 wachtrijen (FD ZW/KL Enkelzijdig/Dubbelzijdig).`nLogboek: $root\print-log.txt`nPrinterteller: $counterInfo`n`nLet op: zet 'hotFolderPrint' aan voor dit station in stations.json (teststation staat al aan).`n`nChrome moet opnieuw starten om de downloadmap over te nemen. Pc nu herstarten?"
    if ($restart) { Restart-Computer -Force }
} catch {
    Show-Error ("Installatie gestopt:`n`n" + $_.Exception.Message)
    exit 1
}
