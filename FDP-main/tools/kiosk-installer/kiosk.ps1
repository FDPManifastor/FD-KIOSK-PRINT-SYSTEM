# FD Kiosk - bewaker
# Houdt de kiosk-Chrome open: controleert elke 3 seconden of hij nog draait en
# start hem anders opnieuw. Wacht na het opstarten eerst tot internet en de site
# bereikbaar zijn. De stationpagina staat in C:\kiosk\station.txt.
#
# Chrome-opties: $chromeOpties hieronder.
#  --start-maximized  gewoon venster met tabbladen (klanten kunnen terug vanuit Gmail e.d.)
#  --kiosk            schermvullend zonder knoppen (vervang --start-maximized hierdoor)

$map     = "C:\kiosk"
$profiel = "C:\kiosk\chrome-profiel"
$log     = "C:\kiosk\kiosk-log.txt"

function Log($tekst) {
    try {
        if ((Test-Path $log) -and ((Get-Item $log).Length -gt 1MB)) { Move-Item -Force $log "$log.old" }
        "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $tekst" | Out-File $log -Append -Encoding UTF8
    } catch { }
}

$url = "https://fd-kiosk-print-system.onrender.com/files_test_copy1.html"
if (Test-Path "$map\station.txt") {
    $regel = (Get-Content "$map\station.txt" | Select-Object -First 1)
    if ($regel) { $url = $regel.Trim() }
}

# Chrome zoeken op de gebruikelijke plekken
$chrome = @(
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $chrome) {
    Log "Chrome niet gevonden"
    exit
}

$chromeOpties = "--start-maximized `"$url`" --kiosk-printing --no-first-run --overscroll-history-navigation=0 --disable-pinch --user-data-dir=`"$profiel`""

# Wachten tot internet en de site bereikbaar zijn (maximaal 3 minuten)
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
$tot = (Get-Date).AddMinutes(3)
while ((Get-Date) -lt $tot) {
    try {
        Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 10 -Method Head | Out-Null
        break
    } catch {
        Start-Sleep -Seconds 5
    }
}

Log "Bewaker gestart ($url)"

while ($true) {
    # Alleen kijken naar de kiosk-Chrome, niet naar een gewoon Chrome-venster
    $kiosk = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue |
             Where-Object { $_.CommandLine -like "*chrome-profiel*" }

    if (-not $kiosk) {
        try {
            Start-Process $chrome -ArgumentList $chromeOpties
            Log "Kiosk gestart"
        } catch {
            Log "Fout: $_"
        }
    }
    Start-Sleep -Seconds 3
}
