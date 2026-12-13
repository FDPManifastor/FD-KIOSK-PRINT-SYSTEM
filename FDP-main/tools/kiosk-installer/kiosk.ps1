# FD Kiosk - houdt de kiosk-Chrome open op de stationpagina
# Chrome start schermvullend in kioskmodus (--kiosk): geen adresbalk, tabbladen of
# downloadmelding. Terug vanuit Gmail e.d. gaat met de terugknop (kiosk-terugknop).
# Gewoon venster met tabbladen nodig? Vervang hieronder --kiosk door --start-maximized.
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

$chromeOpties = "--kiosk `"$url`" --kiosk-printing --no-first-run --overscroll-history-navigation=0 --disable-pinch --user-data-dir=`"$profiel`""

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
    Start-Sleep -Seconds 3
}
