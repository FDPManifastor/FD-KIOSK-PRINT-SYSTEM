# FD Kiosk - installatie (met visuele stationkeuze en direct printen)
#
# 1. Station kiezen (grote knoppen: locatie, daarna station)
# 2. Bestanden naar C:\kiosk (bewaker, stoppen, station.txt)
# 3. Taakplanner-taak "FD Kiosk" (start bij aanmelden)
# 4. Chrome-achtergrondmodus uit, vegen vanaf de schermrand uit
# 5. Automatisch aanmelden (netplwiz)
# 6. Direct printen (printmappen, printerwachtrijen) - map Direct-printen
# 7. Kiosk starten / pc herstarten
#
# Gestart door Installeren.bat (met beheerdersrechten). Opnieuw draaien mag altijd.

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

function Vraag($tekst) {
    return ([System.Windows.Forms.MessageBox]::Show($tekst, "FD Kiosk installatie", "YesNo", "Question") -eq "Yes")
}

# ---------- Keuzevenster ----------
$blauw = [System.Drawing.Color]::FromArgb(30, 58, 138)
$grijs = [System.Drawing.Color]::FromArgb(229, 231, 235)
$form = New-Object System.Windows.Forms.Form
$form.Text = "FD Kiosk installatie"
$form.ClientSize = New-Object System.Drawing.Size(700, 460)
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
    $l.Size = New-Object System.Drawing.Size(640, ($grootte * 2 + 12))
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
    $form.Controls.Add((Maak-Tekst "Welke locatie is deze kiosk?" 20 18 $true))
    $x = 30
    foreach ($loc in $script:locaties.Keys) {
        $k = Maak-Knop $loc $x 90 200 120 $true 18
        $k.Tag = $loc
        $k.Add_Click({ Toon-Stations $this.Tag })
        $form.Controls.Add($k)
        $x += 220
    }
    $test = Maak-Knop "Teststation" 30 240 200 60 $false 12
    $test.Add_Click({ Kies "Teststation" "$basis/files_test_copy1.html" })
    $form.Controls.Add($test)
    $ander = Maak-Knop "Andere URL..." 250 240 200 60 $false 12
    $ander.Add_Click({
        $invoer = [Microsoft.VisualBasic.Interaction]::InputBox("Volledige URL van de stationpagina:", "Andere URL", "$basis/")
        if (-not [string]::IsNullOrWhiteSpace($invoer)) { Kies "Andere URL" $invoer.Trim() }
    })
    $form.Controls.Add($ander)
    if ($huidig) { $form.Controls.Add((Maak-Tekst "Nu ingesteld: $huidig" 330 10 $false)) }
}

function Toon-Stations($locatie) {
    $form.Controls.Clear()
    $form.Controls.Add((Maak-Tekst "$locatie - welk station?" 20 18 $true))
    $paginas = $script:locaties[$locatie]
    for ($i = 0; $i -lt $paginas.Count; $i++) {
        $kol = $i % 2
        $rij = [math]::Floor($i / 2)
        $k = Maak-Knop ("Copy " + ($i + 1)) (30 + $kol * 330) (80 + $rij * 110) 310 95 $true 18
        $k.Tag = @("$locatie - Copy $($i + 1)", "$basis/$($paginas[$i])")
        $k.Add_Click({ Kies $this.Tag[0] $this.Tag[1] })
        $form.Controls.Add($k)
    }
    $terug = Maak-Knop "< Terug" 30 380 160 55 $false 12
    $terug.Add_Click({ Toon-Locaties })
    $form.Controls.Add($terug)
}

Toon-Locaties
[void]$form.ShowDialog()

if (-not $script:gekozenUrl) {
    Write-Host "Geen station gekozen, installatie gestopt." -ForegroundColor Yellow
    exit 1
}
$url = $script:gekozenUrl
Write-Host "Gekozen: $($script:gekozenNaam) ($url)" -ForegroundColor Green

# 2. Eventueel draaiende kiosk stoppen, bestanden plaatsen
if (Test-Path "$bron\stoppen.ps1") { & "$bron\stoppen.ps1" }
New-Item -ItemType Directory -Path $map -Force | Out-Null
Copy-Item "$bron\kiosk.ps1"   "$map\kiosk.ps1"   -Force
Copy-Item "$bron\stoppen.ps1" "$map\stoppen.ps1" -Force
Set-Content -Path "$map\station.txt" -Value $url -Encoding ASCII
Set-Content -Path "$map\Kiosk-stoppen.bat" -Encoding ASCII -Value @(
    "@echo off",
    "powershell -NoProfile -ExecutionPolicy Bypass -File C:\kiosk\stoppen.ps1"
)
# De aangemelde gebruiker moet het logbestand kunnen schrijven.
& icacls.exe $map /grant '*S-1-5-32-545:(OI)(CI)M' /Q | Out-Null
Write-Host "[OK] Bestanden geplaatst in $map" -ForegroundColor Green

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

# 3. Oude snelkoppelingen opruimen en taak in Taakplanner
$oud = Join-Path ([Environment]::GetFolderPath("Startup")) "Kiosk.lnk"
if (Test-Path $oud) { Remove-Item $oud -Force }
$oud = Join-Path ([Environment]::GetFolderPath("CommonStartup")) "FD Kiosk.lnk"
if (Test-Path $oud) { Remove-Item $oud -Force }

$taakNaam = "FD Kiosk"
Unregister-ScheduledTask -TaskName $taakNaam -Confirm:$false -ErrorAction SilentlyContinue
$actie = New-ScheduledTaskAction `
    -Execute "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" `
    -Argument "-WindowStyle Hidden -ExecutionPolicy Bypass -File C:\kiosk\kiosk.ps1"
$trigger = New-ScheduledTaskTrigger -AtLogOn
$trigger.Delay = "PT10S"
# S-1-5-32-545 = groep Gebruikers: draait als de aangemelde gebruiker
$gebruikers = (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-545")).Translate([System.Security.Principal.NTAccount]).Value
$principal = New-ScheduledTaskPrincipal -GroupId $gebruikers -RunLevel Limited
$instellingen = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taakNaam -Action $actie -Trigger $trigger `
    -Principal $principal -Settings $instellingen `
    -Description "Houdt de FD Kiosk (Chrome) open" | Out-Null
Write-Host "[OK] Taak 'FD Kiosk' in Taakplanner (start bij aanmelden)" -ForegroundColor Green

# 4. Chrome niet op de achtergrond laten doordraaien; vegen vanaf schermrand uit
$p = "HKLM:\SOFTWARE\Policies\Google\Chrome"
New-Item -Path $p -Force | Out-Null
New-ItemProperty -Path $p -Name "BackgroundModeEnabled" -Value 0 -PropertyType DWord -Force | Out-Null
Write-Host "[OK] Chrome achtergrondmodus uitgeschakeld" -ForegroundColor Green
$p = "HKLM:\SOFTWARE\Policies\Microsoft\Windows\EdgeUI"
New-Item -Path $p -Force | Out-Null
New-ItemProperty -Path $p -Name "AllowEdgeSwipe" -Value 0 -PropertyType DWord -Force | Out-Null
Write-Host "[OK] Vegen vanaf schermrand uitgeschakeld (na herstart)" -ForegroundColor Green

# 5. Automatisch aanmelden
if (Vraag "Automatisch aanmelden nu instellen?`n`nDan start de kiosk ook vanzelf na een herstart of stroomstoring.") {
    $p = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device"
    New-Item -Path $p -Force | Out-Null
    New-ItemProperty -Path $p -Name "DevicePasswordLessBuildVersion" -Value 0 -PropertyType DWord -Force | Out-Null
    [void][System.Windows.Forms.MessageBox]::Show(
        "Er opent nu een venster.`n`n1. Kies het kiosk-account`n2. Haal het vinkje weg bij 'Gebruikers moeten een gebruikersnaam en wachtwoord opgeven'`n3. Klik OK en vul het wachtwoord in",
        "Automatisch aanmelden", "OK", "Information")
    Start-Process "netplwiz" -Wait
}

# 6. Direct printen (printmappen + printerwachtrijen)
$printen = Join-Path $bron "Direct-printen\install-printen.ps1"
$printenOk = $false
if (Test-Path $printen) {
    if (Vraag "Direct printen installeren?`n`nMaakt de printerwachtrijen en printmappen voor dit station. Je hebt het IP-adres van de printer nodig.") {
        & $printen -FromKiosk
        $printenOk = ($LASTEXITCODE -eq 0 -or $LASTEXITCODE -eq $null)
    }
}

# 7. Afronden
Write-Host ""
Write-Host "Klaar!" -ForegroundColor Cyan
$tekst = "Installatie klaar voor: $($script:gekozenNaam)`n`nKiosk tijdelijk sluiten: Ctrl+Alt+Del > Taakbeheer > Bestand > Nieuwe taak > C:\kiosk\Kiosk-stoppen.bat`n`nDe pc nu herstarten? (aanbevolen)"
if (Vraag $tekst) {
    Restart-Computer -Force
} else {
    Start-ScheduledTask -TaskName $taakNaam
}
