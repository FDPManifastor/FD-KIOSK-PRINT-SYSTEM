# FD Kiosk - updater (updates op afstand)
#
# Draait op de kiosk-pc als Taakplanner-taak "FD Kiosk Updater" (account SYSTEM,
# bij het opstarten en daarna elke 10 minuten). Elke keer:
#  1. Meldt de versie van deze pc bij de kiosk-server en vraagt welke versie dit
#     station hoort te hebben (de doelversie, in te stellen op de Admin-pagina).
#  2. Is die anders en loopt er geen sessie, dan haalt hij het update-pakket op,
#     controleert de SHA-256 en draait bijwerken.ps1 -Silent.
#  3. Start de kiosk daarna niet, dan zet hij de vorige scripts terug en probeert
#     hij deze versie niet opnieuw (tot je hem op de Admin-pagina opnieuw kiest).
#
# Veiligheid: dit script draait met alle rechten. Daarom staat het, met zijn
# instellingen, downloads en reservekopie, in "C:\Program Files\FD Kiosk". Daar
# kan alleen een beheerder schrijven. Het serveradres komt uit updater.json in
# die map en nooit uit C:\kiosk (waar de kiosk-gebruiker bij kan).
#
# Logboek: C:\Program Files\FD Kiosk\update-log.txt
# Werkt met Windows PowerShell 5.1.

$ErrorActionPreference = 'Stop'
$updaterVersion = '1'
$home2 = Join-Path $env:ProgramFiles 'FD Kiosk'
$kiosk = 'C:\kiosk'
$configPath = Join-Path $home2 'updater.json'
$statePath = Join-Path $home2 'update-state.json'
$logFile = Join-Path $home2 'update-log.txt'
$workDir = Join-Path $home2 'update'
$backupDir = Join-Path $home2 'backup'

# Een exemplaar tegelijk.
$mutex = New-Object System.Threading.Mutex($false, 'Global\FDKioskUpdater')
if (-not $mutex.WaitOne(0)) { exit 0 }

try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

function Write-Log([string]$text) {
    try {
        if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 512KB)) { Move-Item -Force $logFile ($logFile + '.old') }
        Add-Content -Path $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $text) -Encoding UTF8
    } catch { }
}

function Read-Json([string]$path) {
    try { if (Test-Path $path) { return (Get-Content -Raw -Path $path | ConvertFrom-Json) } } catch { }
    return $null
}

function Get-CurrentVersion {
    try { if (Test-Path "$kiosk\versie.txt") { return ([string](Get-Content "$kiosk\versie.txt" | Select-Object -First 1)).Trim() } } catch { }
    return ''
}

function Save-State([string]$state, [string]$version, [string]$message, [string]$failedVersion, [int]$failedNonce) {
    $value = [ordered]@{
        state = $state; version = $version; message = $message
        at = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
        failedVersion = $failedVersion; failedNonce = $failedNonce
    }
    try { $value | ConvertTo-Json | Set-Content -Path $statePath -Encoding UTF8 } catch { }
}

# Melden bij de server; het antwoord bevat de doelversie (of niets).
function Invoke-Check {
    $state = Read-Json $statePath
    $last = @{ state = ''; message = ''; version = ''; at = '' }
    if ($state) { $last = @{ state = [string]$state.state; message = [string]$state.message; version = [string]$state.version; at = [string]$state.at } }
    $body = @{ station = $script:station; version = (Get-CurrentVersion); updater = $updaterVersion; last = $last } | ConvertTo-Json -Depth 4
    $headers = @{}
    if ($script:printerKey) { $headers['x-printer-key'] = $script:printerKey }
    return Invoke-RestMethod -Method Post -Uri "$($script:server)/pc/check" -Body ([Text.Encoding]::UTF8.GetBytes($body)) `
        -ContentType 'application/json; charset=utf-8' -Headers $headers -TimeoutSec 30
}

# Processen van de kiosk-scripts (de taken draaien als de aangemelde gebruiker).
function Get-ScriptProcess([string]$pattern) {
    return @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like $pattern })
}

# Is er iemand aangemeld? Zonder aangemelde gebruiker draait de kiosk niet en valt er niets te controleren.
function Test-UserLoggedOn {
    return [bool](Get-Process -Name explorer -ErrorAction SilentlyContinue)
}

# Draait de kiosk-bewaker (weer) binnen de wachttijd?
function Wait-Kiosk([int]$seconds) {
    if (-not (Get-ScheduledTask -TaskName 'FD Kiosk' -ErrorAction SilentlyContinue)) { return $true }
    if (-not (Test-UserLoggedOn)) { return $true }
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) {
        if ((Get-ScriptProcess '*\kiosk.ps1*').Count -gt 0) { return $true }
        Start-Sleep -Seconds 5
    }
    return $false
}

function Restart-KioskTasks {
    $scripts = @{ 'FD Kiosk' = '*\kiosk.ps1*'; 'FD Kiosk Terugknop' = '*terugknop.ps1*'; 'FD Kiosk Printen' = '*print-watcher.ps1*'; 'FD Kiosk Printerteller' = '*printer-teller.ps1*' }
    foreach ($task in $scripts.Keys) {
        if (-not (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) { continue }
        try { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue } catch { }
        Get-ScriptProcess $scripts[$task] | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }
    Start-Sleep -Seconds 3
    foreach ($task in $scripts.Keys) {
        if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
            try { Start-ScheduledTask -TaskName $task } catch { Write-Log "Taak $task starten mislukt: $($_.Exception.Message)" }
        }
    }
}

function Save-Backup([string]$name) {
    $target = Join-Path $backupDir $name
    if (Test-Path $target) { Remove-Item -Recurse -Force $target }
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Get-ChildItem -Path $kiosk -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -in @('.ps1', '.png') -or $_.Name -eq 'versie.txt' } |
        ForEach-Object { Copy-Item -Force $_.FullName (Join-Path $target $_.Name) }
    Copy-Item -Force $PSCommandPath (Join-Path $target '_updater.ps1') -ErrorAction SilentlyContinue
    # Alleen de twee nieuwste reservekopieen bewaren.
    Get-ChildItem -Path $backupDir -Directory | Sort-Object LastWriteTime -Descending | Select-Object -Skip 2 |
        ForEach-Object { Remove-Item -Recurse -Force $_.FullName -ErrorAction SilentlyContinue }
    return $target
}

function Restore-Backup([string]$source) {
    Get-ChildItem -Path $source -File | Where-Object { $_.Name -ne '_updater.ps1' } |
        ForEach-Object { Copy-Item -Force $_.FullName (Join-Path $kiosk $_.Name) }
    $oldUpdater = Join-Path $source '_updater.ps1'
    if (Test-Path $oldUpdater) { Copy-Item -Force $oldUpdater (Join-Path $home2 'updater.ps1') }
    Restart-KioskTasks
}

try {
    $config = Read-Json $configPath
    if (-not $config) { Write-Log 'Geen updater.json gevonden; draai Bijwerken.bat of Installeren.bat opnieuw.'; exit 0 }
    $script:server = ([string]$config.server).TrimEnd('/')
    $script:station = [string]$config.station
    if ($script:server -notmatch '^https://[A-Za-z0-9.-]+(:\d+)?$') { Write-Log "Ongeldig serveradres in updater.json: $($script:server)"; exit 0 }
    if ($script:station -notmatch '^[A-Za-z0-9_]{1,60}$') { Write-Log "Ongeldig station in updater.json: $($script:station)"; exit 0 }
    $script:printerKey = ''
    $printConfig = Read-Json "$kiosk\print-config.json"
    if ($printConfig -and $printConfig.printerKey) { $script:printerKey = [string]$printConfig.printerKey }

    $answer = Invoke-Check
    $target = $answer.target
    $current = Get-CurrentVersion
    if (-not $target -or -not $target.version) { exit 0 }

    $version = [string]$target.version
    $sha = ([string]$target.sha256).ToLower()
    $nonce = [int]$target.nonce
    if ($version -notmatch '^[A-Za-z0-9.-]{1,40}$' -or $sha -notmatch '^[0-9a-f]{64}$') { Write-Log 'Ongeldig antwoord van de server.'; exit 0 }
    if ($version -eq $current) { exit 0 }

    $state = Read-Json $statePath
    if ($state -and ([string]$state.failedVersion -eq $version) -and ([int]$state.failedNonce -eq $nonce)) { exit 0 }
    if ($answer.busy) { exit 0 }

    Write-Log "Update gevonden: $current -> $version"

    # 1. Downloaden en controleren
    if (Test-Path $workDir) { Remove-Item -Recurse -Force $workDir }
    New-Item -ItemType Directory -Path $workDir -Force | Out-Null
    $zip = Join-Path $workDir 'update.zip'
    Invoke-WebRequest -Uri "$($script:server)/pc/package/$version" -OutFile $zip -UseBasicParsing -TimeoutSec 300
    $hash = (Get-FileHash -Path $zip -Algorithm SHA256).Hash.ToLower()
    if ($hash -ne $sha) { throw "Het pakket is beschadigd (controlegetal klopt niet)." }
    Expand-Archive -Path $zip -DestinationPath $workDir -Force
    $pkg = Join-Path $workDir 'FD-Kiosk-update'
    $script2 = Join-Path $pkg 'bijwerken.ps1'
    if (-not (Test-Path $script2)) { throw 'bijwerken.ps1 ontbreekt in het pakket.' }
    if ((Get-Content -Raw $script2) -notmatch '\[switch\]\s*\$Silent') { throw 'Dit pakket kan niet automatisch geinstalleerd worden.' }
    $pkgVersion = ([string](Get-Content (Join-Path $pkg 'VERSIE.txt') | Select-Object -First 1)).Trim()
    if ($pkgVersion -ne $version) { throw "Het pakket heeft versie $pkgVersion in plaats van $version." }

    # 2. Nog steeds geen sessie? (Het downloaden kan even duren.)
    try {
        $status = Invoke-RestMethod -Uri "$($script:server)/station/status/$($script:station)" -TimeoutSec 20
        if ($status.status -in @('active', 'paused', 'stopped')) { Write-Log 'Er is net een sessie gestart; de update wacht.'; exit 0 }
    } catch { Write-Log 'Sessiestatus niet op te vragen; de update wacht.'; exit 0 }

    # 3. Reservekopie en bijwerken
    $backupName = $current
    if (-not $backupName -or $backupName -notmatch '^[A-Za-z0-9.-]{1,40}$') { $backupName = 'onbekend' }
    $backup = Save-Backup $backupName
    $ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
    $proc = Start-Process -FilePath $ps -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $script2 + '" -Silent') -PassThru -WindowStyle Hidden
    $null = $proc.Handle   # anders is ExitCode straks leeg
    $failure = ''
    if (-not $proc.WaitForExit(600000)) {
        try { $proc.Kill() } catch { }
        $failure = 'Bijwerken duurde langer dan 10 minuten.'
    } elseif ($proc.ExitCode -ne 0) {
        $failure = "Bijwerken stopte met een fout (code $($proc.ExitCode))."
        $silentLog = Join-Path $pkg 'bijwerken-resultaat.txt'
        if (Test-Path $silentLog) { $failure = ([string](Get-Content -Raw $silentLog)).Trim() }
    } elseif ((Get-CurrentVersion) -ne $version) {
        $failure = 'De versie is na het bijwerken niet aangepast.'
    } elseif (-not (Wait-Kiosk 120)) {
        $failure = 'De kiosk startte na het bijwerken niet opnieuw.'
    }

    if ($failure) {
        Write-Log "Update naar $version mislukt: $failure De vorige versie wordt teruggezet."
        $restored = 'De vorige versie is teruggezet.'
        try {
            Restore-Backup $backup
            if (-not (Wait-Kiosk 120)) { $restored = 'De vorige versie is teruggezet, maar de kiosk start niet: herstart de pc.' }
        } catch {
            $restored = "Terugzetten mislukt ($($_.Exception.Message)): herstart de pc of draai Bijwerken.bat."
        }
        Write-Log $restored
        if ($failure.Length -gt 200) { $failure = $failure.Substring(0, 200) }
        Save-State 'mislukt' $version "$failure $restored" $version $nonce
    } else {
        Write-Log "Bijgewerkt naar $version."
        Save-State 'bijgewerkt' $version "Bijgewerkt van $current naar $version." '' 0
    }
    try { Remove-Item -Recurse -Force $workDir } catch { }

    # 4. Resultaat meteen melden
    try { [void](Invoke-Check) } catch { }
} catch {
    $message = [string]$_.Exception.Message
    if ($message.Length -gt 250) { $message = $message.Substring(0, 250) }
    Write-Log ("Fout: " + $message)
    # De fout tonen op de Admin-pagina (bij de volgende melding); een eerder mislukte versie blijft gemarkeerd.
    $old = Read-Json $statePath
    $oldVersion = ''; $oldNonce = 0
    if ($old) { $oldVersion = [string]$old.failedVersion; $oldNonce = [int]$old.failedNonce }
    Save-State 'fout' (Get-CurrentVersion) $message $oldVersion $oldNonce
} finally {
    try { $mutex.ReleaseMutex() } catch { }
}
