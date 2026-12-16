# FD Printing Center - direct printen via printmappen (hot folders)
#
# Draait op de kiosk-pc (Taakplanner-taak "FD Kiosk Printen", bij aanmelden).
#  1. De kiosk downloadt bij "Printen" een PDF naar C:\kiosk\print\_Inbox met het
#     printprofiel in de naam, bijv. FDP__ZW_A4_Dubbelzijdig__test_copy1__20261212-190512-123.pdf
#     Met snel printen (fastPrint) is het het origineel met de opdracht in de naam:
#     FDP2__KL_A4_Enkelzijdig__copy1__20261215-211530-123__c5__p1-3+5__fit.pdf
#     (5 exemplaren, pagina 1-3 en 5, passend; 'shrink' = ware grootte).
#     De terugknop (Mijn downloads > Printen) zet zo'n bestand rechtstreeks in de
#     profielmap; dat mag ook een foto zijn (.jpg, .png).
#  2. Dit script zet hem in de map van dat profiel (bijv. ZW_A4_Dubbelzijdig).
#  3. Elke profielmap wordt geprint naar zijn eigen Windows-printerwachtrij, met
#     SumatraPDF en vaste instellingen (papier, kleur, enkel-/dubbelzijdig).
#  4. Is de sessie van de klant klaar (status van de kiosk-server), dan print het
#     eerst wat nog klaarstaat en wist daarna ALLE bestanden in de printmappen,
#     ook andere downloads van de klant (bijvoorbeeld mailbijlagen).
#
# Instellingen: C:\kiosk\print-config.json. Logboek: C:\kiosk\print\print-log.txt
# (zonder bestandsnamen van klanten).
# Werkt met Windows PowerShell 5.1.

$ErrorActionPreference = 'Continue'
$configPath = 'C:\kiosk\print-config.json'

# Een exemplaar tegelijk.
$mutex = New-Object System.Threading.Mutex($false, 'Local\FDKioskPrintWatcher')
if (-not $mutex.WaitOne(0)) { exit 0 }

try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$config = Get-Content -Raw -Path $configPath | ConvertFrom-Json
$root = $config.root
$logFile = Join-Path $root 'print-log.txt'

function Write-Log([string]$text) {
    try {
        if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 1MB)) {
            Move-Item -Force $logFile ($logFile + '.old')
        }
        Add-Content -Path $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $text) -Encoding UTF8
    } catch { }
}

# Station: uit de config, anders uit C:\kiosk\station.txt (de kiosk-URL).
function Get-StationFolder {
    if ($config.station) { return [string]$config.station }
    $stationFile = 'C:\kiosk\station.txt'
    if (Test-Path $stationFile) {
        $url = (Get-Content -Raw $stationFile).Trim()
        $m = [regex]::Match($url, 'files_([A-Za-z0-9_]+)\.html')
        if ($m.Success) { return $m.Groups[1].Value }
    }
    return ''
}

$station = Get-StationFolder
$inbox = Join-Path $root '_Inbox'
$busy = Join-Path $root '_Bezig'
$done = Join-Path $root '_Geprint'
$failed = Join-Path $root '_Fout'
$profiles = @{}
foreach ($p in $config.profiles.PSObject.Properties) { $profiles[$p.Name] = $p.Value }

foreach ($dir in @($inbox, $busy, $done, $failed) + @($profiles.Keys | ForEach-Object { Join-Path $root $_ })) {
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}

$namePattern = '^FDP2?__([A-Za-z0-9_]+?)__.*\.pdf$'
# Snel printen (fastPrint): het origineel met de opdracht in de naam, bijv.
# FDP2__KL_A4_Dubbelzijdig__copy1__20261215-211530-123__c5__p1-3+5__fit.pdf
$ticketPattern = '__(\d{8}-\d{6}-\d{3})__c(\d{1,2})__p(all|[0-9+\-]{1,200})__(fit|shrink)\.(?:pdf|jpe?g|png)$'
$script:directPdf = $false

# Is het bestand helemaal geschreven (niet meer in gebruik door Chrome)?
function Test-FileReady([string]$path) {
    try {
        $stream = [System.IO.File]::Open($path, 'Open', 'Read', 'None')
        $stream.Close()
        return $true
    } catch { return $false }
}

function Get-FreeName([string]$dir, [string]$name) {
    $target = Join-Path $dir $name
    $i = 1
    while (Test-Path $target) {
        $target = Join-Path $dir ([IO.Path]::GetFileNameWithoutExtension($name) + "_$i" + [IO.Path]::GetExtension($name))
        $i++
    }
    return $target
}

# 1. Inbox: bestanden van de kiosk naar de juiste profielmap. Andere downloads blijven staan.
function Invoke-Inbox {
    Get-ChildItem -Path $inbox -File -Filter '*.pdf' -ErrorAction SilentlyContinue | ForEach-Object {
        $m = [regex]::Match($_.Name, $namePattern)
        if (-not $m.Success) { return }
        $profileName = $m.Groups[1].Value
        $key = $profiles.Keys | Where-Object { $_ -ieq $profileName } | Select-Object -First 1
        if (-not $key) {
            Write-Log "Onbekend printprofiel '$profileName', bestand naar _Fout."
            Move-Item -Force $_.FullName (Get-FreeName $failed $_.Name) -ErrorAction SilentlyContinue
            return
        }
        if (-not (Test-FileReady $_.FullName)) { return }
        Move-Item -Path $_.FullName -Destination (Get-FreeName (Join-Path $root $key) $_.Name) -ErrorAction SilentlyContinue
    }
}

# 2. Profielmappen printen, oudste eerst.
function Invoke-PrintFolders {
    foreach ($key in $profiles.Keys) {
        $dir = Join-Path $root $key
        $files = Get-ChildItem -Path $dir -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Extension -match '^\.(pdf|jpe?g|png)$' } | Sort-Object LastWriteTime
        foreach ($file in $files) {
            if (-not (Test-FileReady $file.FullName)) { continue }
            Invoke-PrintFile $key $file
        }
    }
}

# Opdracht uit de bestandsnaam (FDP2): aantal, pagina's, schaal en het moment van Printen.
function Get-Ticket([string]$name) {
    $m = [regex]::Match($name, $ticketPattern)
    if (-not $m.Success) { return $null }
    $clicked = $null
    try { $clicked = [datetime]::ParseExact($m.Groups[1].Value, 'yyyyMMdd-HHmmss-fff', $null) } catch { }
    $copies = [math]::Max(1, [math]::Min(99, [int]$m.Groups[2].Value))
    $pages = if ($m.Groups[3].Value -eq 'all') { '' } else { $m.Groups[3].Value -replace '\+', ',' }
    return @{ copies = $copies; pages = $pages; scale = $m.Groups[4].Value; clicked = $clicked }
}

# Rechtstreeks naar de printer (directPdf): PJL-opdracht + PDF via poort 9100.
# Alleen voor printers met PDF direct print; pagina's kiezen kan zo niet (dan SumatraPDF).
function Send-DirectPdf([string]$path, [string]$key, $ticket) {
    $ip = [string]$config.printerIp
    if (-not $ip) { throw 'geen printerIp in print-config.json' }
    $esc = [char]27
    $lines = @("$esc%-12345X@PJL", '@PJL JOB NAME="FDP"')
    $copies = if ($ticket) { $ticket.copies } else { 1 }
    $lines += "@PJL SET COPIES=$copies"
    $lines += $(if ($key -like '*Dubbelzijdig') { '@PJL SET DUPLEX=ON' } else { '@PJL SET DUPLEX=OFF' })
    if ($key -like '*Dubbelzijdig') { $lines += '@PJL SET BINDING=LONGEDGE' }
    $lines += $(if ($key -like 'ZW_*') { '@PJL SET RENDERMODE=GRAYSCALE' } else { '@PJL SET RENDERMODE=COLOR' })
    $lines += $(if ($key -like '*_A3_*') { '@PJL SET PAPER=A3' } else { '@PJL SET PAPER=A4' })
    $lines += '@PJL ENTER LANGUAGE=PDF'
    $header = [Text.Encoding]::ASCII.GetBytes(($lines -join "`r`n") + "`r`n")
    $footer = [Text.Encoding]::ASCII.GetBytes("$esc%-12345X@PJL EOJ`r`n$esc%-12345X")
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $connect = $client.BeginConnect($ip, 9100, $null, $null)
        if (-not $connect.AsyncWaitHandle.WaitOne(5000)) { throw "printer $ip antwoordt niet op poort 9100" }
        $client.EndConnect($connect)
        $client.SendTimeout = 60000
        $stream = $client.GetStream()
        $stream.Write($header, 0, $header.Length)
        $fs = [System.IO.File]::OpenRead($path)
        try { $fs.CopyTo($stream) } finally { $fs.Close() }
        $stream.Write($footer, 0, $footer.Length)
        $stream.Flush()
    } finally {
        $client.Close()
    }
}

function Invoke-PrintFile([string]$key, $file) {
    $prof = $profiles[$key]
    $sizeKb = [math]::Round($file.Length / 1KB)
    $arrived = $file.LastWriteTime
    $ticket = Get-Ticket $file.Name
    $working = Get-FreeName $busy $file.Name
    try { Move-Item -Path $file.FullName -Destination $working -ErrorAction Stop } catch { return }

    # SumatraPDF-instellingen: die van de map, plus de opdracht (aantal, pagina's, schaal).
    $settings = [string]$prof.settings
    $what = ''
    if ($ticket) {
        $extra = @()
        if ($ticket.pages) { $extra += $ticket.pages }
        $extra += $ticket.scale
        if ($ticket.copies -gt 1) { $extra += ([string]$ticket.copies + 'x'); $extra += 'collate' }
        $settings = $settings + ',' + ($extra -join ',')
        $what = ", $($ticket.copies)x, pagina's " + $(if ($ticket.pages) { $ticket.pages } else { 'alle' }) + ", $($ticket.scale)"
    }

    $started = Get-Date
    $ok = $false
    $reason = ''
    $via = 'SumatraPDF'
    if ($script:directPdf -and $config.printerIp -and ($file.Extension -ieq '.pdf') -and (-not $ticket -or -not $ticket.pages)) {
        $via = 'rechtstreeks'
        try { Send-DirectPdf $working $key $ticket; $ok = $true } catch { $reason = 'rechtstreeks: ' + $_.Exception.Message }
    } elseif (-not (Test-Path $config.sumatra)) {
        $reason = 'SumatraPDF niet gevonden: ' + $config.sumatra
    } else {
        $sumatraArgs = @('-print-to', ('"' + $prof.printer + '"'), '-print-settings', ('"' + $settings + '"'), '-silent', '-exit-on-print', ('"' + $working + '"'))
        try {
            $proc = Start-Process -FilePath $config.sumatra -ArgumentList $sumatraArgs -PassThru -WindowStyle Hidden
            if ($proc.WaitForExit(180000)) {
                if ($proc.ExitCode -eq 0) { $ok = $true } else { $reason = 'SumatraPDF foutcode ' + $proc.ExitCode }
            } else {
                try { $proc.Kill() } catch { }
                $reason = 'SumatraPDF reageerde niet binnen 3 minuten'
            }
        } catch {
            $reason = $_.Exception.Message
        }
    }

    # Tijden: Printen gedrukt -> in de map (download), in de map -> start, start -> naar de printer.
    $ended = Get-Date
    $times = ''
    if ($ticket -and $ticket.clicked) { $times += ('klik>map {0:N1}s, ' -f [math]::Max(0, ($arrived - $ticket.clicked).TotalSeconds)) }
    $times += ('wachten {0:N1}s, {1} {2:N1}s' -f [math]::Max(0, ($started - $arrived).TotalSeconds), $via, ($ended - $started).TotalSeconds)

    if ($ok) {
        Move-Item -Force $working (Get-FreeName $done $file.Name) -ErrorAction SilentlyContinue
        Write-Log "Geprint: $key naar '$($prof.printer)' ($sizeKb kB$what) | $times"
    } else {
        Move-Item -Force $working (Get-FreeName $failed $file.Name) -ErrorAction SilentlyContinue
        Write-Log "FOUT bij printen $key ($sizeKb kB$what): $reason | $times"
    }
}

# 3. Alles wissen: inbox (ook andere downloads), profielmappen, geprint, fout, bezig.
function Clear-AllFiles([string]$why) {
    $count = 0
    $dirs = @($inbox, $busy, $done, $failed) + @($profiles.Keys | ForEach-Object { Join-Path $root $_ })
    foreach ($dir in $dirs) {
        Get-ChildItem -Path $dir -Force -ErrorAction SilentlyContinue | ForEach-Object {
            try {
                Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction Stop
                $count++
            } catch {
                Write-Log "Kon een bestand niet wissen (nog in gebruik?): $($_.Exception.Message)"
            }
        }
    }
    if ($count -gt 0) { Write-Log "Gewist ($why): $count bestand(en)." }
}

function Test-AnyFileOlderThan([int]$minutes) {
    $limit = (Get-Date).AddMinutes(-$minutes)
    $dirs = @($inbox, $busy, $done, $failed) + @($profiles.Keys | ForEach-Object { Join-Path $root $_ })
    foreach ($dir in $dirs) {
        $old = Get-ChildItem -Path $dir -Recurse -Force -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $limit } | Select-Object -First 1
        if ($old) { return $true }
    }
    return $false
}

# 4. Sessiestatus bij de kiosk-server.
function Get-SessionState {
    if (-not $station) { return $null }
    try {
        $r = Invoke-RestMethod -Uri ($config.server.TrimEnd('/') + '/station/status/' + $station) -TimeoutSec 8 -UseBasicParsing
        $active = ($r.status -eq 'active' -or $r.status -eq 'paused')
        $script:directPdf = [bool]$r.directPdf
        return @{ active = $active; key = ([string]$r.status + '|' + [string]$r.startedAt); startedAt = [string]$r.startedAt }
    } catch {
        return $null
    }
}

Write-Log "Printscript gestart (station: $station)."
if (-not $station) { Write-Log 'Geen station gevonden (C:\kiosk\station.txt); wissen na sessie werkt alleen op leeftijd van de bestanden.' }

$state = Get-SessionState
if ($state -eq $null -or -not $state.active) {
    Clear-AllFiles 'opstarten'
}
$wasActive = ($state -ne $null -and $state.active)
$lastStartedAt = if ($state -ne $null) { $state.startedAt } else { '' }
$lastStatusCheck = Get-Date
$lastServerContact = Get-Date
$lastAgeCheck = Get-Date

while ($true) {
    Invoke-Inbox
    Invoke-PrintFolders

    if (((Get-Date) - $lastStatusCheck).TotalSeconds -ge 3) {
        $lastStatusCheck = Get-Date
        $state = Get-SessionState
        if ($state -ne $null) {
            $lastServerContact = Get-Date
            $newSession = ($state.startedAt -ne $lastStartedAt -and $lastStartedAt -ne '')
            if ($wasActive -and (-not $state.active -or $newSession)) {
                # Sessie klaar: eerst printen wat al klaarstaat, dan alles wissen.
                Start-Sleep -Seconds 2
                Invoke-Inbox
                Invoke-PrintFolders
                Clear-AllFiles 'einde sessie'
            } elseif (-not $state.active -and (Test-AnyFileOlderThan 2)) {
                # Geen sessie bezig maar wel oude bestanden (bijv. overgang gemist).
                Clear-AllFiles 'geen sessie actief'
            }
            $wasActive = $state.active
            $lastStartedAt = $state.startedAt
        }
    }

    # Server lang niet bereikbaar: op leeftijd wissen.
    if (((Get-Date) - $lastAgeCheck).TotalSeconds -ge 60) {
        $lastAgeCheck = Get-Date
        $maxAge = [int]$config.maxAgeMinutes
        if ($maxAge -gt 0 -and ((Get-Date) - $lastServerContact).TotalMinutes -ge 5 -and (Test-AnyFileOlderThan $maxAge)) {
            Clear-AllFiles "server onbereikbaar, ouder dan $maxAge minuten"
        }
    }

    Start-Sleep -Milliseconds 1000
}
