# FD Kiosk - houdt de kiosk-Chrome open op de stationpagina
# Chrome start schermvullend in kioskmodus (--kiosk): geen adresbalk, tabbladen of
# downloadmelding. Terug vanuit Gmail e.d. gaat met de terugknop (kiosk-terugknop).
# Gewoon venster met tabbladen nodig? Vervang hieronder --kiosk door --start-maximized.
#
# Schone kiosk (stations met freshChrome in stations.json): eindigt de sessie van de
# klant ('Ik ben klaar' of door het personeel), dan sluit dit script Chrome, wist het
# hele Chrome-profiel (geschiedenis, cache, cookies, inlogs, wachtwoorden) en start
# Chrome meteen schoon opnieuw. Tijdens het wissen staat er een bedankscherm
# ("Bedankt voor het gebruiken van onze service!"), zodat het niet op een storing lijkt. Bij het opstarten van de pc
# begint Chrome ook schoon (als er geen sessie loopt).
$map     = "C:\kiosk"
$profiel = "$map\chrome-profiel"
$log     = "$map\kiosk-log.txt"
$url     = (Get-Content "$map\station.txt" -ErrorAction SilentlyContinue | Select-Object -First 1)
if (-not $url) { $url = "https://fd-kiosk-print-system.onrender.com/files_copy1.html" }
$url = $url.Trim()

$chrome = @(
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $chrome) {
    "$(Get-Date) Chrome niet gevonden" | Out-File $log -Append
    exit
}

try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

# Statusadres van dit station (voor freshChrome).
$statusUrl = ''
$m = [regex]::Match($url, '^(https?://[^/]+)/files_([A-Za-z0-9_]+)\.html')
if ($m.Success) { $statusUrl = $m.Groups[1].Value + '/station/status/' + $m.Groups[2].Value }

function Get-StationStatus {
    if (-not $statusUrl) { return $null }
    try { return Invoke-RestMethod -Uri $statusUrl -TimeoutSec 4 -UseBasicParsing } catch { return $null }
}

function Stop-KioskChrome {
    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
        Where-Object { $_.CommandLine -like "*chrome-profiel*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    for ($i = 0; $i -lt 20; $i++) {
        $left = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like "*chrome-profiel*" }
        if (-not $left) { break }
        Start-Sleep -Milliseconds 250
    }
}

# Het hele profiel weg: Chrome maakt bij de volgende start een nieuw, leeg profiel.
# Instellingen van de kiosk zelf (printmap, pop-ups, downloads) staan in het
# register (beleid) en blijven dus gewoon gelden.
function Clear-Profile([string]$why) {
    for ($i = 0; $i -lt 5; $i++) {
        if (-not (Test-Path $profiel)) { break }
        try { Remove-Item -LiteralPath $profiel -Recurse -Force -ErrorAction Stop } catch { Start-Sleep -Milliseconds 500 }
    }
    if (Test-Path $profiel) {
        "$(Get-Date) Chrome-profiel kon niet helemaal gewist worden ($why)" | Out-File $log -Append
    } else {
        "$(Get-Date) Chrome-profiel gewist ($why)" | Out-File $log -Append
    }
}

# Bedankscherm over alles heen, tot de nieuwe Chrome er staat.
$script:splash = $null
function Show-Splash {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $f = New-Object System.Windows.Forms.Form
        $f.FormBorderStyle = 'None'
        $f.TopMost = $true
        $f.ShowInTaskbar = $false
        $f.StartPosition = 'Manual'
        $f.Bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $f.BackColor = [System.Drawing.Color]::White
        $l = New-Object System.Windows.Forms.Label
        $l.Dock = 'Fill'
        $l.TextAlign = 'MiddleCenter'
        $l.Font = New-Object System.Drawing.Font('Segoe UI', 30, [System.Drawing.FontStyle]::Bold)
        $l.ForeColor = [System.Drawing.Color]::FromArgb(24, 24, 27)
        $l.Text = "Bedankt voor het gebruiken van onze service!" + [Environment]::NewLine + [Environment]::NewLine + "Thank you for using our service" + [Environment]::NewLine + [Environment]::NewLine + "FD Printing Center"
        $f.Controls.Add($l)
        $f.Show()
        [System.Windows.Forms.Application]::DoEvents()
        $script:splash = $f
    } catch { $script:splash = $null }
}
function Hide-Splash {
    if ($script:splash) {
        try { $script:splash.Close(); $script:splash.Dispose() } catch { }
        $script:splash = $null
    }
}

# Wachten tot internet en de kiosk-site bereikbaar zijn (max. ca. 2 minuten).
# Dit maakt de site op Render ook alvast wakker.
for ($i = 0; $i -lt 24; $i++) {
    try {
        Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 5 | Out-Null
        break
    } catch {
        Start-Sleep -Seconds 5
    }
}

$chromeOpties = "--kiosk `"$url`" --kiosk-printing --no-first-run --no-default-browser-check --overscroll-history-navigation=0 --disable-pinch --user-data-dir=`"$profiel`""

# Opstarten: schoon beginnen als er geen klant bezig is.
$status = Get-StationStatus
$fresh = ($status -and [bool]$status.freshChrome)
$wasActive = ($status -and ($status.status -eq 'active' -or $status.status -eq 'paused'))
if ($fresh -and -not $wasActive) {
    Stop-KioskChrome
    Clear-Profile 'opstarten'
}
$lastCheck = Get-Date
$splashUntil = $null

while ($true) {
    $kiosk = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
             Where-Object { $_.CommandLine -like "*chrome-profiel*" }

    if (-not $kiosk) {
        try {
            Start-Process $chrome -ArgumentList $chromeOpties
            "$(Get-Date) Kiosk gestart: $url" | Out-File $log -Append
        } catch {
            "$(Get-Date) Fout: $_" | Out-File $log -Append
        }
    }

    # Bedankscherm weg zodra de nieuwe Chrome er een paar seconden staat.
    if ($splashUntil -and (Get-Date) -ge $splashUntil) { Hide-Splash; $splashUntil = $null }
    if ($script:splash) { [System.Windows.Forms.Application]::DoEvents() }

    # Elke 5 s: is de sessie van de klant net afgelopen? Dan schoon opnieuw.
    if (((Get-Date) - $lastCheck).TotalSeconds -ge 5) {
        $lastCheck = Get-Date
        $status = Get-StationStatus
        if ($status) {
            $active = ($status.status -eq 'active' -or $status.status -eq 'paused')
            if ($wasActive -and -not $active -and [bool]$status.freshChrome) {
                # Even wachten: de klant ziet nog het bedankscherm en het bedrag.
                Start-Sleep -Seconds 8
                Show-Splash
                Stop-KioskChrome
                Clear-Profile 'einde sessie'
                $splashUntil = (Get-Date).AddSeconds(6)
            }
            $wasActive = $active
        }
    }
    if ($script:splash) { Start-Sleep -Milliseconds 300 } else { Start-Sleep -Seconds 2 }
}
