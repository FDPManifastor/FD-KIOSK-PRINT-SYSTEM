# FD Kiosk - installatie (met visuele stationkeuze)
$ErrorActionPreference = "Stop"
$bron = $PSScriptRoot
$map  = "C:\kiosk"
$basis = "https://fd-kiosk-print-system.onrender.com"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName Microsoft.VisualBasic
[System.Windows.Forms.Application]::EnableVisualStyles()

# Locaties en hun stationpagina's (volgorde = Copy 1, Copy 2, ...)
$script:locaties = [ordered]@{
    "Amsterdam" = @("files_copy1.html", "files_copy2.html", "files_copy3.html", "files_copy4.html")
    "Utrecht"   = @("files_utrecht_copy1.html", "files_utrecht_copy2.html", "files_utrecht_copy3.html")
    "Hoogvliet" = @("files_hoogvliet_copy1.html", "files_hoogvliet_copy2.html")
}
$script:gekozenUrl  = $null
$script:gekozenNaam = $null

$huidig = ""
if (Test-Path "$map\station.txt") {
    $huidig = (Get-Content "$map\station.txt" | Select-Object -First 1)
}

# ---------- Venster ----------
$blauw  = [System.Drawing.Color]::FromArgb(30, 58, 138)
$grijs  = [System.Drawing.Color]::FromArgb(229, 231, 235)
$form = New-Object System.Windows.Forms.Form
$form.Text = "FD Kiosk installatie"
$form.ClientSize = New-Object System.Drawing.Size(700, 430)
$form.StartPosition = "CenterScreen"
$form.FormBorderStyle = "FixedDialog"
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.BackColor = [System.Drawing.Color]::White
$form.TopMost = $true

function Maak-Knop($tekst, $x, $y, $b, $h, $primair, $grootte) {
    $k = New-Object System.Windows.Forms.Button
    $k.Text = $tekst
    $k.Location = New-Object System.Drawing.Point($x, $y)
    $k.Size = New-Object System.Drawing.Size($b, $h)
    $k.FlatStyle = "Flat"
    $k.FlatAppearance.BorderSize = 0
    $k.Cursor = [System.Windows.Forms.Cursors]::Hand
    $k.Font = New-Object System.Drawing.Font("Segoe UI", $grootte, [System.Drawing.FontStyle]::Bold)
    if ($primair) {
        $k.BackColor = $blauw
        $k.ForeColor = [System.Drawing.Color]::White
    } else {
        $k.BackColor = $grijs
        $k.ForeColor = [System.Drawing.Color]::Black
    }
    return $k
}

function Maak-Tekst($tekst, $y, $grootte, $vet) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $tekst
    $l.Location = New-Object System.Drawing.Point(30, $y)
    $l.Size = New-Object System.Drawing.Size(640, ($grootte * 2 + 10))
    $stijl = if ($vet) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
    $l.Font = New-Object System.Drawing.Font("Segoe UI", $grootte, $stijl)
    return $l
}

function Kies($naam, $url) {
    $script:gekozenNaam = $naam
    $script:gekozenUrl  = $url
    $form.Close()
}

function Toon-Locaties {
    $form.Controls.Clear()
    $form.Controls.Add((Maak-Tekst "Welke locatie is deze kiosk?" 25 18 $true))

    $x = 30
    foreach ($loc in $script:locaties.Keys) {
        $k = Maak-Knop $loc $x 90 200 160 $true 18
        $k.Tag = $loc
        $k.Add_Click({ Toon-Stations $this.Tag })
        $form.Controls.Add($k)
        $x += 220
    }

    $t = Maak-Knop "Teststation" 30 280 200 50 $false 12
    $t.Add_Click({ Kies "Teststation" "$basis/files_test_copy1.html" })
    $form.Controls.Add($t)

    $a = Maak-Knop "Andere URL..." 250 280 200 50 $false 12
    $a.Add_Click({
        $u = [Microsoft.VisualBasic.Interaction]::InputBox("URL van de stationpagina:", "Andere URL", "$basis/")
        if (-not [string]::IsNullOrWhiteSpace($u)) { Kies "Eigen URL" $u.Trim() }
    })
    $form.Controls.Add($a)

    if ($huidig) {
        $l = Maak-Tekst "Nu ingesteld op deze pc: $huidig" 370 9 $false
        $l.ForeColor = [System.Drawing.Color]::Gray
        $form.Controls.Add($l)
    }
}

function Toon-Stations($loc) {
    $form.Controls.Clear()
    $form.Controls.Add((Maak-Tekst "$loc - welk station?" 25 18 $true))

    $paginas = $script:locaties[$loc]
    $x = 30
    for ($i = 0; $i -lt $paginas.Count; $i++) {
        $k = Maak-Knop ("Copy " + ($i + 1)) $x 90 145 160 $true 18
        $k.Tag = "$loc|$i"
        $k.Add_Click({
            $deel = $this.Tag -split "\|"
            $pagina = $script:locaties[$deel[0]][[int]$deel[1]]
            Kies ("$($deel[0]) - Copy " + ([int]$deel[1] + 1)) "$basis/$pagina"
        })
        $form.Controls.Add($k)
        $x += 160
    }

    $terug = Maak-Knop "< Terug" 30 280 200 50 $false 12
    $terug.Add_Click({ Toon-Locaties })
    $form.Controls.Add($terug)
}

Toon-Locaties
[void]$form.ShowDialog()

if (-not $script:gekozenUrl) {
    Write-Host "Geen station gekozen - installatie afgebroken." -ForegroundColor Yellow
    exit
}
$url = $script:gekozenUrl
Write-Host ""
Write-Host "=== FD Kiosk installatie: $($script:gekozenNaam) ===" -ForegroundColor Cyan
Write-Host "Pagina: $url"
Write-Host ""

function Vraag($tekst) {
    $r = [System.Windows.Forms.MessageBox]::Show($tekst, "FD Kiosk installatie", "YesNo", "Question")
    return ($r -eq "Yes")
}

# 2. Eventueel draaiende kiosk stoppen
if (Test-Path "$bron\stoppen.ps1") { & "$bron\stoppen.ps1" }

# 3. Bestanden plaatsen
New-Item -ItemType Directory -Path $map -Force | Out-Null
Copy-Item "$bron\kiosk.ps1"   "$map\kiosk.ps1"   -Force
Copy-Item "$bron\stoppen.ps1" "$map\stoppen.ps1" -Force
if (Test-Path "$bron\terugknop.ps1") { Copy-Item "$bron\terugknop.ps1" "$map\terugknop.ps1" -Force }
if (Test-Path "$bron\fd-logo.png") { Copy-Item "$bron\fd-logo.png" "$map\fd-logo.png" -Force }
Set-Content -Path "$map\station.txt" -Value $url -Encoding ASCII
Set-Content -Path "$map\Kiosk-stoppen.bat" -Encoding ASCII -Value @(
    "@echo off",
    "powershell -NoProfile -ExecutionPolicy Bypass -File C:\kiosk\stoppen.ps1"
)
Write-Host "[OK] Bestanden geplaatst in $map" -ForegroundColor Green

if (Test-Path "$bron\VERSIE.txt") { Copy-Item "$bron\VERSIE.txt" "$map\versie.txt" -Force }

# Updater (updates op afstand): in "C:\Program Files\FD Kiosk" (alleen beheerder kan
# daar schrijven), taak "FD Kiosk Updater" als SYSTEM, elke 10 minuten.
if (Test-Path "$bron\updater.ps1") {
    $updHome = Join-Path $env:ProgramFiles "FD Kiosk"
    New-Item -ItemType Directory -Path $updHome -Force | Out-Null
    Copy-Item "$bron\updater.ps1" (Join-Path $updHome "updater.ps1") -Force
    $updMatch = [regex]::Match($url, '^(https://[A-Za-z0-9.-]+)/.*files_([A-Za-z0-9_]+)\.html')
    if ($updMatch.Success) {
        @{ server = $updMatch.Groups[1].Value; station = $updMatch.Groups[2].Value } | ConvertTo-Json |
            Set-Content -Path (Join-Path $updHome "updater.json") -Encoding ASCII
        try {
            $updActie = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" `
                -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $updHome "updater.ps1") + '"')
            $updStart = New-ScheduledTaskTrigger -AtStartup
            $updStart.Delay = "PT2M"
            $updHerhaal = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 10)
            $updPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
            $updSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
                -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
            Register-ScheduledTask -TaskName "FD Kiosk Updater" -Action $updActie -Trigger @($updStart, $updHerhaal) `
                -Principal $updPrincipal -Settings $updSettings -Force `
                -Description "Haalt updates voor de FD Kiosk op (doelversie van de Admin-pagina)" | Out-Null
            Write-Host "[OK] Updater geinstalleerd (taak 'FD Kiosk Updater')" -ForegroundColor Green
        } catch {
            Write-Host "[!] Updater-taak niet aangemaakt: $($_.Exception.Message)" -ForegroundColor Yellow
        }
    } else {
        Write-Host "[!] Updater niet ingesteld: dit is geen gewone stationpagina" -ForegroundColor Yellow
    }
}

# 4. Chrome controleren
$chrome = @(
    "C:\Program Files\Google\Chrome\Application\chrome.exe",
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($chrome) {
    Write-Host "[OK] Chrome gevonden" -ForegroundColor Green
} else {
    Write-Host "[!] Chrome niet gevonden" -ForegroundColor Yellow
    [void][System.Windows.Forms.MessageBox]::Show("Google Chrome is niet gevonden. Installeer Chrome voordat je de kiosk gebruikt.", "FD Kiosk installatie", "OK", "Warning")
}

# 5. Oude snelkoppelingen opruimen (anders start de kiosk twee keer)
$oud = Join-Path ([Environment]::GetFolderPath("Startup")) "Kiosk.lnk"
if (Test-Path $oud) { Remove-Item $oud -Force }
$oud = Join-Path ([Environment]::GetFolderPath("CommonStartup")) "FD Kiosk.lnk"
if (Test-Path $oud) { Remove-Item $oud -Force }

# Taak in Taakplanner: start bij aanmelden van elke gebruiker, zichtbaar in diens sessie
$taakNaam = "FD Kiosk"
Unregister-ScheduledTask -TaskName $taakNaam -Confirm:$false -ErrorAction SilentlyContinue

# conhost --headless: geen zichtbaar consolevenster (Windows Terminal negeert -WindowStyle Hidden)
$actie = New-ScheduledTaskAction `
    -Execute "$env:WINDIR\System32\conhost.exe" `
    -Argument "--headless `"$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe`" -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\kiosk\kiosk.ps1"
$trigger = New-ScheduledTaskTrigger -AtLogOn
$trigger.Delay = "PT10S"
# S-1-5-32-545 = groep Gebruikers: draait als de aangemelde gebruiker ("alleen als aangemeld")
$principal = New-ScheduledTaskPrincipal -GroupId "S-1-5-32-545" -RunLevel Limited
$instellingen = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taakNaam -Action $actie -Trigger $trigger `
    -Principal $principal -Settings $instellingen `
    -Description "Houdt de FD Kiosk (Chrome kioskmodus) open" | Out-Null
Write-Host "[OK] Taak 'FD Kiosk' toegevoegd aan Taakplanner (start bij aanmelden)" -ForegroundColor Green

# Knop "Terug naar de kiosk": verschijnt onderin als een ander venster (bijv. Gmail) vooraan staat.
if (Test-Path "$map\terugknop.ps1") {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
        Where-Object { $_.CommandLine -like "*terugknop.ps1*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $oud = Join-Path ([Environment]::GetFolderPath("Startup")) "FD Kiosk terugknop.lnk"
    if (Test-Path $oud) { Remove-Item $oud -Force }
    $knopTaak = "FD Kiosk Terugknop"
    Unregister-ScheduledTask -TaskName $knopTaak -Confirm:$false -ErrorAction SilentlyContinue
    $knopActie = New-ScheduledTaskAction `
        -Execute "$env:WINDIR\System32\conhost.exe" `
        -Argument "--headless `"$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe`" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\kiosk\terugknop.ps1"
    $knopTrigger = New-ScheduledTaskTrigger -AtLogOn
    $knopTrigger.Delay = "PT15S"
    $knopHerhaal = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
    Register-ScheduledTask -TaskName $knopTaak -Action $knopActie -Trigger @($knopTrigger, $knopHerhaal) `
        -Principal $principal -Settings $instellingen `
        -Description "Knop 'Terug naar de kiosk' bij Gmail e.d." | Out-Null
    Start-ScheduledTask -TaskName $knopTaak -ErrorAction SilentlyContinue
    Write-Host "[OK] Terugknop geinstalleerd (taak '$knopTaak')" -ForegroundColor Green
}

# 6. Chrome niet op de achtergrond laten doordraaien na sluiten
# Let op: New-Item -Force op een bestaande registersleutel wist alle waarden erin.
$p = "HKLM:\SOFTWARE\Policies\Google\Chrome"
if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
New-ItemProperty -Path $p -Name "BackgroundModeEnabled" -Value 0 -PropertyType DWord -Force | Out-Null
Write-Host "[OK] Chrome achtergrondmodus uitgeschakeld" -ForegroundColor Green

# 7. Vegen vanaf de schermrand uitschakelen (touchscreen)
$p = "HKLM:\SOFTWARE\Policies\Microsoft\Windows\EdgeUI"
if (-not (Test-Path $p)) { New-Item -Path $p -Force | Out-Null }
New-ItemProperty -Path $p -Name "AllowEdgeSwipe" -Value 0 -PropertyType DWord -Force | Out-Null
Write-Host "[OK] Vegen vanaf schermrand uitgeschakeld (na herstart)" -ForegroundColor Green

# 8. Direct printen (printmappen + printerwachtrijen), map Direct-printen
$printen = Join-Path $bron "Direct-printen\install-printen.ps1"
if (Test-Path $printen) {
    if (Vraag "Direct printen installeren?`n`nMaakt de printerwachtrijen en printmappen voor dit station. Je hebt het IP-adres van de printer nodig.") {
        & $printen -FromKiosk
    }
}

# 9. Herstarten of nu starten
if (Vraag "Pc nu herstarten? (aanbevolen)`n`nChrome neemt de printinstellingen pas na een herstart over. Kies Nee om de kiosk alleen te starten.") {
    Restart-Computer -Force
} else {
    Start-ScheduledTask -TaskName $taakNaam
}

Write-Host ""
Write-Host "Klaar!" -ForegroundColor Cyan
[void][System.Windows.Forms.MessageBox]::Show(
    "Installatie klaar voor: $($script:gekozenNaam)`n`nKiosk tijdelijk sluiten: Ctrl+Alt+Del > Taakbeheer > Bestand > Nieuwe taak > C:\kiosk\Kiosk-stoppen.bat",
    "FD Kiosk installatie", "OK", "Information")
