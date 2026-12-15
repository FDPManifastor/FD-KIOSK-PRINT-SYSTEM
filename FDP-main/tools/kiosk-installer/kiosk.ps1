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

# Het bedankscherm moet blijven reageren (anders toont Windows "Reageert niet").
function Pump { if ($script:splash) { try { [System.Windows.Forms.Application]::DoEvents() } catch { } } }

function Stop-KioskChrome {
    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
        Where-Object { $_.CommandLine -like "*chrome-profiel*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    for ($i = 0; $i -lt 20; $i++) {
        Pump
        $left = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like "*chrome-profiel*" }
        if (-not $left) { break }
        Start-Sleep -Milliseconds 250
    }
}

# Het hele profiel weg: Chrome maakt bij de volgende start een nieuw, leeg profiel.
# Instellingen van de kiosk zelf (printmap, pop-ups, downloads) staan in het
# register (beleid) en blijven dus gewoon gelden.
# Snel: de map eerst hernoemen (direct klaar), dan op de achtergrond wissen.
function Clear-Profile([string]$why) {
    if (Test-Path $profiel) {
        $old = $profiel + '-weg-' + (Get-Date -Format 'yyyyMMddHHmmss')
        $renamed = $false
        for ($i = 0; $i -lt 10 -and -not $renamed; $i++) {
            try { Rename-Item -LiteralPath $profiel -NewName (Split-Path $old -Leaf) -ErrorAction Stop; $renamed = $true }
            catch { Pump; Start-Sleep -Milliseconds 300 }
        }
        if (-not $renamed) {
            try { Remove-Item -LiteralPath $profiel -Recurse -Force -ErrorAction Stop } catch { }
        }
    }
    Remove-OldProfiles
    if (Test-Path $profiel) {
        "$(Get-Date) Chrome-profiel kon niet gewist worden ($why)" | Out-File $log -Append
    } else {
        "$(Get-Date) Chrome-profiel gewist ($why)" | Out-File $log -Append
    }
}

# Oude, hernoemde profielen op de achtergrond verwijderen.
function Remove-OldProfiles {
    Get-ChildItem -LiteralPath $map -Directory -Filter 'chrome-profiel-weg-*' -ErrorAction SilentlyContinue | ForEach-Object {
        Start-Process -FilePath "$env:WINDIR\System32\cmd.exe" -ArgumentList ('/c rmdir /s /q "' + $_.FullName + '"') -NoNewWindow
    }
}

function Test-KioskWindow {
    $p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*FD Printing Center*' } | Select-Object -First 1
    return [bool]$p
}

# Bedankscherm over alles heen, tot de nieuwe Chrome er staat.
$script:splash = $null
# Bedankscherm in de huisstijl (FD Huisstijlgids): diepzwart #121212, wit, FD Rood #ED1C24
# alleen als accent (rood label met lijntje, accentlijn onderin).
function Show-Splash {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $black = [System.Drawing.Color]::FromArgb(18, 18, 18)
        $red = [System.Drawing.Color]::FromArgb(237, 28, 36)
        $white = [System.Drawing.Color]::White
        $soft = [System.Drawing.Color]::FromArgb(190, 190, 190)
        $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $f = New-Object System.Windows.Forms.Form
        $f.FormBorderStyle = 'None'
        $f.TopMost = $true
        $f.ShowInTaskbar = $false
        $f.StartPosition = 'Manual'
        $f.Bounds = $screen
        $f.BackColor = $black
        $left = [int]($screen.Width * 0.12)
        $width = $screen.Width - 2 * $left
        $top = [int]($screen.Height * 0.24)
        function Add-Text([string]$text, [float]$size, [bool]$bold, $color, [int]$y, [int]$h) {
            $l = New-Object System.Windows.Forms.Label
            $l.Text = $text
            $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
            $l.Font = New-Object System.Drawing.Font('Segoe UI', $size, $style)
            $l.ForeColor = $color
            $l.BackColor = $black
            $l.Location = New-Object System.Drawing.Point($left, $y)
            $l.Size = New-Object System.Drawing.Size($width, $h)
            $f.Controls.Add($l)
        }
        # Logo (C:\kiosk\fd-logo.png): op donker altijd in een wit afgerond vlak (huisstijlgids).
        # Geen logo-bestand? Dan het rode label met lijntje.
        $logoFile = 'C:\kiosk\fd-logo.png'
        if (Test-Path $logoFile) {
            $boxW = 520; $boxH = 132
            $box = New-Object System.Windows.Forms.Panel
            $box.BackColor = $white
            $box.Location = New-Object System.Drawing.Point($left, ($top - 70))
            $box.Size = New-Object System.Drawing.Size($boxW, $boxH)
            $path = New-Object System.Drawing.Drawing2D.GraphicsPath
            $r = 36
            $path.AddArc(0, 0, $r, $r, 180, 90)
            $path.AddArc($boxW - $r, 0, $r, $r, 270, 90)
            $path.AddArc($boxW - $r, $boxH - $r, $r, $r, 0, 90)
            $path.AddArc(0, $boxH - $r, $r, $r, 90, 90)
            $path.CloseFigure()
            $box.Region = New-Object System.Drawing.Region($path)
            $pic = New-Object System.Windows.Forms.PictureBox
            # Via het geheugen laden: Image.FromFile houdt het bestand op slot (dan kan Bijwerken het niet vervangen).
            $bytes = [System.IO.File]::ReadAllBytes($logoFile)
            $pic.Image = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(,$bytes)))
            $pic.SizeMode = 'Zoom'
            $pic.BackColor = $white
            $pic.Location = New-Object System.Drawing.Point(28, 22)
            $pic.Size = New-Object System.Drawing.Size(($boxW - 56), ($boxH - 44))
            $box.Controls.Add($pic)
            $f.Controls.Add($box)
            $top = $top + 110
        } else {
            $line = New-Object System.Windows.Forms.Panel
            $line.BackColor = $red
            $line.Location = New-Object System.Drawing.Point($left, ($top + 14))
            $line.Size = New-Object System.Drawing.Size(70, 4)
            $f.Controls.Add($line)
            $label = New-Object System.Windows.Forms.Label
            $label.Text = 'F D   P R I N T I N G   C E N T E R'
            $label.Font = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold)
            $label.ForeColor = $red
            $label.BackColor = $black
            $label.Location = New-Object System.Drawing.Point(($left + 90), $top)
            $label.Size = New-Object System.Drawing.Size(($width - 90), 34)
            $f.Controls.Add($label)
        }
        Add-Text 'Bedankt voor je bezoek!' 54 $false $white ($top + 60) 110
        Add-Text 'Je kunt afrekenen bij de balie.' 28 $false $white ($top + 180) 60
        Add-Text 'Thank you for your visit. Please pay at the counter.' 16 $false $soft ($top + 250) 40
        # Accentlijn en slogan onderin
        $bottom = New-Object System.Windows.Forms.Panel
        $bottom.BackColor = $red
        $bottom.Location = New-Object System.Drawing.Point(0, ($screen.Height - 6))
        $bottom.Size = New-Object System.Drawing.Size($screen.Width, 6)
        $f.Controls.Add($bottom)
        Add-Text 'Vandaag besteld, vandaag klaar.' 16 $true $soft ($screen.Height - 80) 40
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
} else {
    Remove-OldProfiles
}
$lastCheck = Get-Date
$splashSince = $null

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

    # Bedankscherm weg zodra de nieuwe kiosk er staat (minstens 4 s, hooguit 25 s).
    if ($splashSince) {
        $shown = ((Get-Date) - $splashSince).TotalSeconds
        if (($shown -ge 4 -and (Test-KioskWindow)) -or $shown -ge 25) { Hide-Splash; $splashSince = $null }
    }
    Pump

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
                $splashSince = Get-Date
            }
            $wasActive = $active
        }
    }
    if ($script:splash) { Start-Sleep -Milliseconds 300 } else { Start-Sleep -Seconds 2 }
}
