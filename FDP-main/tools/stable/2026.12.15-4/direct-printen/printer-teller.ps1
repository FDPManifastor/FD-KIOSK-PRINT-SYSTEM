# FD Printing Center - printerteller (zonder Node.js)
#
# Draait op de kiosk-pc (Taakplanner-taak "FD Kiosk Printerteller", bij aanmelden).
# Leest elke paar seconden via SNMP de paginatellers van de printer van DIT station
# uit en stuurt ze naar de kiosk-server. De server rekent per klant uit hoeveel
# printjes er sinds de start van de sessie zijn gemaakt.
#
# Instellingen: C:\kiosk\print-config.json (printerIp, printerKey, server, station).
# Testen (een keer uitlezen en tonen, niets versturen):
#   powershell -ExecutionPolicy Bypass -File C:\kiosk\printer-teller.ps1 -Test
# Werkt met Windows PowerShell 5.1.

param([switch]$Test)

$ErrorActionPreference = 'Stop'
$configPath = 'C:\kiosk\print-config.json'

# Canon imageRUNNER ADVANCE (o.a. C3730i): Large = A3, Small = A4.
$CanonBase = '1.3.6.1.4.1.1602.1.11.1.3.1.4.'
$Oids = [ordered]@{
    t101 = $CanonBase + '101'   # Totaal 1
    t108 = $CanonBase + '108'   # Totaal (zwart 1)
    t112 = $CanonBase + '112'   # Totaal (zwart/Large)  = zw A3
    t113 = $CanonBase + '113'   # Totaal (zwart/Small)  = zw A4
    t122 = $CanonBase + '122'   # Totaal (kleur/Large)  = kleur A3
    t123 = $CanonBase + '123'   # Totaal (kleur/Small)  = kleur A4
}

# ------------------------------------------------------------------ SNMP (v2c GET)
function Join-Bytes {
    $list = New-Object System.Collections.Generic.List[byte]
    foreach ($part in $args) { foreach ($b in [byte[]]$part) { $list.Add($b) } }
    return ,$list.ToArray()
}

function Enc-Length([int]$len) {
    if ($len -lt 0x80) { return ,([byte[]]@($len)) }
    $bytes = New-Object System.Collections.Generic.List[byte]
    while ($len -gt 0) { $bytes.Insert(0, [byte]($len -band 0xff)); $len = $len -shr 8 }
    $bytes.Insert(0, [byte](0x80 -bor $bytes.Count))
    return ,$bytes.ToArray()
}

function Tlv([int]$tag, [byte[]]$value) {
    if ($null -eq $value) { $value = [byte[]]@() }
    return ,(Join-Bytes ([byte[]]@($tag)) (Enc-Length $value.Length) $value)
}

function Enc-Int([long]$n) {
    $bytes = New-Object System.Collections.Generic.List[byte]
    do { $bytes.Insert(0, [byte]($n % 256)); $n = [math]::Floor($n / 256) } while ($n -gt 0)
    if ($bytes[0] -band 0x80) { $bytes.Insert(0, [byte]0) }
    return ,(Tlv 0x02 $bytes.ToArray())
}

function Enc-Oid([string]$oid) {
    $parts = $oid.Split('.') | ForEach-Object { [long]$_ }
    $bytes = New-Object System.Collections.Generic.List[byte]
    $bytes.Add([byte]($parts[0] * 40 + $parts[1]))
    for ($i = 2; $i -lt $parts.Count; $i++) {
        $n = $parts[$i]
        $chunk = New-Object System.Collections.Generic.List[byte]
        do { $chunk.Insert(0, [byte]($n % 128)); $n = [math]::Floor($n / 128) } while ($n -gt 0)
        for ($j = 0; $j -lt $chunk.Count - 1; $j++) { $chunk[$j] = [byte]($chunk[$j] -bor 0x80) }
        $bytes.AddRange($chunk)
    }
    return ,(Tlv 0x06 $bytes.ToArray())
}

function Build-Get([string]$community, [int]$requestId, [string[]]$oidList, [int]$version) {
    $varbinds = [byte[]]@()
    foreach ($oid in $oidList) {
        $varbinds = Join-Bytes $varbinds (Tlv 0x30 (Join-Bytes (Enc-Oid $oid) ([byte[]]@(0x05, 0x00))))
    }
    $pdu = Tlv 0xA0 (Join-Bytes (Enc-Int $requestId) (Enc-Int 0) (Enc-Int 0) (Tlv 0x30 $varbinds))
    $communityBytes = [System.Text.Encoding]::ASCII.GetBytes($community)
    return ,(Tlv 0x30 (Join-Bytes (Enc-Int $version) (Tlv 0x04 $communityBytes) $pdu))   # 0 = SNMP v1, 1 = v2c
}

function Read-Tlv([byte[]]$buf, [int]$pos) {
    $tag = $buf[$pos]
    $len = [int]$buf[$pos + 1]
    $offset = $pos + 2
    if ($len -band 0x80) {
        $n = $len -band 0x7f
        $len = 0
        for ($i = 0; $i -lt $n; $i++) { $len = $len * 256 + $buf[$offset + $i] }
        $offset += $n
    }
    return @{ tag = $tag; start = $offset; end = $offset + $len }
}

function Dec-Unsigned([byte[]]$buf, [int]$start, [int]$end) {
    [double]$n = 0
    for ($i = $start; $i -lt $end; $i++) { $n = $n * 256 + $buf[$i] }
    return $n
}

function Dec-Oid([byte[]]$buf, [int]$start, [int]$end) {
    $parts = New-Object System.Collections.Generic.List[string]
    $parts.Add([string][math]::Floor($buf[$start] / 40))
    $parts.Add([string]($buf[$start] % 40))
    [long]$n = 0
    for ($i = $start + 1; $i -lt $end; $i++) {
        $n = $n * 128 + ($buf[$i] -band 0x7f)
        if (-not ($buf[$i] -band 0x80)) { $parts.Add([string]$n); $n = 0 }
    }
    return ($parts -join '.')
}

function Parse-Response([byte[]]$buf) {
    $msg = Read-Tlv $buf 0
    $version = Read-Tlv $buf $msg.start
    $community = Read-Tlv $buf $version.end
    $pdu = Read-Tlv $buf $community.end
    $reqId = Read-Tlv $buf $pdu.start
    $errStatus = Read-Tlv $buf $reqId.end
    $errIndex = Read-Tlv $buf $errStatus.end
    $list = Read-Tlv $buf $errIndex.end
    $values = @{}
    $pos = $list.start
    while ($pos -lt $list.end) {
        $vb = Read-Tlv $buf $pos
        $oid = Read-Tlv $buf $vb.start
        $val = Read-Tlv $buf $oid.end
        $value = $null
        if (@(0x02, 0x41, 0x42, 0x43, 0x46) -contains [int]$val.tag) {
            $value = Dec-Unsigned $buf $val.start $val.end
        } elseif ($val.tag -eq 0x04) {
            $text = [System.Text.Encoding]::ASCII.GetString($buf, $val.start, $val.end - $val.start)
            if ($text -match '^\d+$') { $value = [double]$text }
        }
        $values[(Dec-Oid $buf $oid.start $oid.end)] = $value
        $pos = $vb.end
    }
    return @{
        requestId = Dec-Unsigned $buf $reqId.start $reqId.end
        error = Dec-Unsigned $buf $errStatus.start $errStatus.end
        values = $values
    }
}

$script:nextRequestId = Get-Random -Minimum 1000 -Maximum 100000

function Snmp-GetOnce([string]$hostName, [int]$port, [string]$community, [string[]]$oidList, [int]$timeoutMs, [int]$version) {
    $script:nextRequestId = ($script:nextRequestId + 1) % 2147483647
    $requestId = $script:nextRequestId
    $packet = Build-Get $community $requestId $oidList $version
    $udp = New-Object System.Net.Sockets.UdpClient
    try {
        $udp.Client.ReceiveTimeout = $timeoutMs
        [void]$udp.Send($packet, $packet.Length, $hostName, $port)
        $remote = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)
        $deadline = (Get-Date).AddMilliseconds($timeoutMs)
        while ((Get-Date) -lt $deadline) {
            $answer = $udp.Receive([ref]$remote)
            $res = Parse-Response $answer
            if ($res.requestId -eq $requestId) { return $res }
        }
        throw "geen antwoord van $hostName"
    } catch [System.Net.Sockets.SocketException] {
        throw "geen antwoord van $hostName"
    } finally {
        $udp.Close()
    }
}

# Canon-printers antwoorden soms alleen op SNMP v1, andere alleen op v2c: beide proberen
# en onthouden welke werkt.
$script:snmpVersions = @(1, 0)
function Snmp-Get([string]$hostName, [string]$community, [string[]]$oidList) {
    $ask = {
        param($list)
        foreach ($version in @($script:snmpVersions)) {
            for ($attempt = 0; $attempt -lt 2; $attempt++) {
                try {
                    $res = Snmp-GetOnce $hostName 161 $community $list 2500 $version
                    $script:snmpVersions = @($version) + @($script:snmpVersions | Where-Object { $_ -ne $version })
                    return $res
                } catch { }
            }
        }
        throw "printer $hostName antwoordt niet op SNMP (staat SNMP aan op de printer? klopt het IP-adres en de community '$community'?)"
    }
    $res = & $ask $oidList
    if ($res.error -eq 0) { return $res.values }
    # Een onbekende teller geeft een fout voor de hele vraag: dan per stuk.
    $values = @{}
    foreach ($oid in $oidList) {
        $single = & $ask @($oid)
        if ($single.error -eq 0) { $values[$oid] = $single.values[$oid] } else { $values[$oid] = $null }
    }
    return $values
}

function Read-Printer([string]$hostName, [string]$community) {
    $raw = Snmp-Get $hostName $community ([string[]]@($Oids.Values))
    $v = @{}
    foreach ($name in $Oids.Keys) { $v[$name] = $raw[$Oids[$name]] }
    $bwA3 = $v.t112
    $colorA3 = $v.t122
    $bwA4 = $v.t113
    if ($null -eq $bwA4 -and $null -ne $v.t108 -and $null -ne $bwA3) { $bwA4 = $v.t108 - $bwA3 }
    $colorA4 = $v.t123
    if ($null -eq $colorA4 -and $null -ne $v.t101 -and $null -ne $v.t108 -and $null -ne $colorA3) { $colorA4 = $v.t101 - $v.t108 - $colorA3 }
    $counters = [ordered]@{ bwA4 = $bwA4; bwA3 = $bwA3; colorA4 = $colorA4; colorA3 = $colorA3 }
    $missing = @($counters.Keys | Where-Object { $null -eq $counters[$_] -or $counters[$_] -lt 0 })
    if ($missing.Count) { throw ('printer geeft geen teller voor ' + ($missing -join ', ')) }
    return $counters
}

# ------------------------------------------------------------------ hoofdprogramma
$config = Get-Content -Raw -Path $configPath | ConvertFrom-Json
$station = [string]$config.station
if (-not $station -and (Test-Path 'C:\kiosk\station.txt')) {
    $m = [regex]::Match((Get-Content -Raw 'C:\kiosk\station.txt'), 'files_([A-Za-z0-9_]+)\.html')
    if ($m.Success) { $station = $m.Groups[1].Value }
}
$community = if ($config.snmpCommunity) { [string]$config.snmpCommunity } else { 'public' }
$hostName = [string]$config.printerIp
$logFile = Join-Path $config.root 'printerteller-log.txt'

function Write-Log([string]$text) {
    try {
        if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 512KB)) { Move-Item -Force $logFile ($logFile + '.old') }
        Add-Content -Path $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $text) -Encoding UTF8
    } catch { }
}

if ($Test) {
    try {
        $c = Read-Printer $hostName $community
        Write-Host ("$station ($hostName): zw A4 {0} - zw A3 {1} - kleur A4 {2} - kleur A3 {3}" -f $c.bwA4, $c.bwA3, $c.colorA4, $c.colorA3) -ForegroundColor Green
    } catch {
        Write-Host "$station ($hostName): FOUT - $($_.Exception.Message)" -ForegroundColor Red
    }
    exit 0
}

# Een exemplaar tegelijk.
$mutex = New-Object System.Threading.Mutex($false, 'Local\FDKioskPrinterTeller')
if (-not $mutex.WaitOne(0)) { exit 0 }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$interval = 5
if ($config.counterIntervalSeconds) { $interval = [math]::Max(2, [int]$config.counterIntervalSeconds) }
$url = ([string]$config.server).TrimEnd('/') + '/printer-agent/report'
Write-Log "Printerteller gestart voor $station ($hostName)"
$lastLine = ''

while ($true) {
    $report = @{ folder = $station }
    try {
        $report.counters = Read-Printer $hostName $community
    } catch {
        $report.error = $_.Exception.Message
    }
    try {
        $body = @{ reports = @($report) } | ConvertTo-Json -Depth 5 -Compress
        Invoke-RestMethod -Uri $url -Method Post -ContentType 'application/json' -Body $body `
            -Headers @{ 'x-printer-key' = [string]$config.printerKey } -TimeoutSec 10 -UseBasicParsing | Out-Null
        $line = if ($report.error) { "printer FOUT: $($report.error)" } else { 'ok' }
    } catch {
        $line = "kan server niet bereiken: $($_.Exception.Message)"
    }
    if ($line -ne $lastLine) { Write-Log $line }   # alleen veranderingen loggen
    $lastLine = $line
    Start-Sleep -Seconds $interval
}
