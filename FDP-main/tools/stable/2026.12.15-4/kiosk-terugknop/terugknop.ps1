# FD Printing Center - knop "Terug naar de kiosk" en (stations met downloadPrint) de kioskbalk
#
# Gewoon: staat er een ANDER Chrome-venster dan de kiosk vooraan (Gmail, WhatsApp, ...),
# dan komt onderin een grote knop "Terug naar de kiosk".
#
# Met downloadPrint (stations.json, de server zegt het via /station/status):
# - rechts op het scherm, halverwege, een smal knoppenblok (zodat de website zelf
#   zichtbaar en aantikbaar blijft): "Kiosk" (terug), "Vensters" (wisselen tussen open
#   vensters) en "Downloads" (alles wat de klant deze sessie downloadde);
# - na een download (komt in C:\kiosk\print\_Inbox) een duidelijke pop-up
#   "Print je bestand hier". Printen stuurt het bestand naar de kiosk-server
#   (/kiosk-agent/upload, met de printersleutel); de kiosk komt naar voren en opent
#   "Controleer je print" (kleur, aantal, zijden).
# Het printscript (print-watcher.ps1) wist de downloads aan het eind van de sessie.
#
# - De knoppen nemen de focus niet over: typen in Gmail gaat gewoon door.
# - Er draait maar een exemplaar tegelijk. Log: C:\kiosk\terugknop-log.txt

param(
  [string]$KioskTitle = 'FD Printing Center',
  [string]$Label = 'Terug naar de kiosk',
  [string]$LogFile = 'C:\kiosk\terugknop-log.txt'
)

$ErrorActionPreference = 'Stop'

function Write-Log([string]$text) {
  try { Add-Content -Path $LogFile -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $text) } catch { }
}

Write-Log "Script start (PowerShell $($PSVersionTable.PSVersion))"
trap { Write-Log ("GESTOPT door fout: " + $_.Exception.Message); break }

# Maar een exemplaar tegelijk.
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\FDP-Kiosk-Terugknop', [ref]$created)
if (-not $created) { exit 0 }

try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$refs = @([System.Windows.Forms.Form].Assembly.Location, [System.Drawing.Point].Assembly.Location, [System.Net.WebClient].Assembly.Location)
Add-Type -ReferencedAssemblies $refs -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class FdpWin {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("gdi32.dll")] public static extern IntPtr CreateRoundRectRgn(int x1, int y1, int x2, int y2, int w, int h);

  // Ctrl+W: sluit het actieve tabblad (in kioskmodus opent Gmail soms als tabblad
  // in hetzelfde venster; dan mag niet het hele venster dicht).
  public static void CtrlW() {
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
  }

  public static string Title(IntPtr hWnd) {
    var sb = new StringBuilder(512);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }

  public static uint ProcessId(IntPtr hWnd) {
    uint pid;
    GetWindowThreadProcessId(hWnd, out pid);
    return pid;
  }

  public static IntPtr[] VisibleWindows() {
    var list = new List<IntPtr>();
    EnumWindows(delegate (IntPtr h, IntPtr l) { if (IsWindowVisible(h)) list.Add(h); return true; }, IntPtr.Zero);
    return list.ToArray();
  }

  public static void Front(IntPtr hWnd) {
    if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
    SetForegroundWindow(hWnd);
  }
}

// Netwerk op de achtergrond, zodat de knoppen nooit vastlopen.
public static class FdpNet {
  public static volatile string StatusJson = null;
  static int statusBusy = 0;
  public static volatile bool UploadBusy = false;
  public static volatile bool UploadDone = false;
  public static volatile string UploadError = null;

  public static void FetchStatus(string url) {
    if (Interlocked.Exchange(ref statusBusy, 1) == 1) return;
    ThreadPool.QueueUserWorkItem(delegate {
      try {
        using (var wc = new WebClient()) { wc.Encoding = Encoding.UTF8; StatusJson = wc.DownloadString(url); }
      } catch { }
      finally { Interlocked.Exchange(ref statusBusy, 0); }
    });
  }

  public static void Upload(string url, string key, string name, string path) {
    if (UploadBusy) return;
    UploadBusy = true; UploadDone = false; UploadError = null;
    ThreadPool.QueueUserWorkItem(delegate {
      try {
        byte[] data = File.ReadAllBytes(path);
        using (var wc = new WebClient()) {
          wc.Headers.Add("x-printer-key", key);
          wc.Headers.Add("x-file-name", Uri.EscapeDataString(name));
          wc.Headers.Add("Content-Type", "application/octet-stream");
          wc.UploadData(url, "POST", data);
        }
      } catch (WebException ex) {
        string message = ex.Message;
        try {
          if (ex.Response != null) {
            using (var reader = new StreamReader(ex.Response.GetResponseStream())) { message = reader.ReadToEnd(); }
          }
        } catch { }
        UploadError = message;
      } catch (Exception ex) {
        UploadError = ex.Message;
      } finally {
        UploadBusy = false; UploadDone = true;
      }
    });
  }
}

// Venster dat nooit de focus pakt en altijd bovenop ligt.
public class FdpBackForm : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
      cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW (niet in de taakbalk)
      cp.ExStyle |= 0x00000008; // WS_EX_TOPMOST
      return cp;
    }
  }
}
"@

$ownPid = $PID
$arrow = [string][char]0x2190
$check = [string][char]0x2713

# ---------------------------------------------------------------- instellingen
$server = ''
$station = ''
try {
  $url = (Get-Content 'C:\kiosk\station.txt' -ErrorAction Stop | Select-Object -First 1).Trim()
  $m = [regex]::Match($url, '^(https?://[^/]+)/files_([A-Za-z0-9_]+)\.html')
  if ($m.Success) { $server = $m.Groups[1].Value; $station = $m.Groups[2].Value }
} catch { }
$printerKey = ''
$inbox = 'C:\kiosk\print\_Inbox'
try {
  $cfg = Get-Content -Raw 'C:\kiosk\print-config.json' -ErrorAction Stop | ConvertFrom-Json
  if ($cfg.printerKey) { $printerKey = [string]$cfg.printerKey }
  if ($cfg.root) { $inbox = Join-Path ([string]$cfg.root) '_Inbox' }
} catch { }
$printable = @('.pdf', '.doc', '.docx', '.txt', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif')

$script:enabled = $false
$script:target = [IntPtr]::Zero
$script:known = @{}          # volledig pad -> @{ name; ext; added; state }  state: new | sent | error | nope
$script:sending = ''
$script:popupPath = ''
$script:lastWindows = ''
$script:tick = 0

function New-Font([float]$size, [bool]$bold) {
  $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
  return New-Object System.Drawing.Font('Segoe UI', $size, $style)
}
function Rgb([int]$r, [int]$g, [int]$b) { return [System.Drawing.Color]::FromArgb($r, $g, $b) }
$green = Rgb 5 150 105
$dark = Rgb 17 17 17

function New-Button([string]$text, $back, $fore, [float]$size) {
  $b = New-Object System.Windows.Forms.Button
  $b.FlatStyle = 'Flat'
  $b.FlatAppearance.BorderSize = 0
  $b.BackColor = $back
  $b.ForeColor = $fore
  $b.Font = New-Font $size $true
  $b.Text = $text
  $b.Cursor = [System.Windows.Forms.Cursors]::Hand
  $b.TabStop = $false
  return $b
}

function New-Overlay([int]$w, [int]$h, $color) {
  $f = New-Object FdpBackForm
  $f.FormBorderStyle = 'None'
  $f.ShowInTaskbar = $false
  $f.TopMost = $true
  $f.StartPosition = 'Manual'
  $f.BackColor = $color
  $f.Size = New-Object System.Drawing.Size($w, $h)
  return $f
}

function Get-ProcessName([IntPtr]$hWnd) {
  try {
    $procId = [FdpWin]::ProcessId($hWnd)
    if ($procId -eq 0 -or $procId -eq $ownPid) { return '' }
    return (Get-Process -Id $procId -ErrorAction Stop).ProcessName.ToLowerInvariant()
  } catch { return '' }
}

function Test-Browser([IntPtr]$hWnd) {
  $name = Get-ProcessName $hWnd
  return ($name -eq 'chrome' -or $name -eq 'msedge')
}

function Find-KioskWindow {
  foreach ($h in [FdpWin]::VisibleWindows()) {
    $title = [FdpWin]::Title($h)
    if ($title -like "*$KioskTitle*" -and (Test-Browser $h)) { return $h }
  }
  return [IntPtr]::Zero
}

# Terug naar de kiosk: het kioskvenster naar voren; is de kiosk een tabblad in
# hetzelfde venster (geen eigen venster te vinden), dan dat tabblad sluiten (Ctrl+W).
function Go-Kiosk {
  $kiosk = Find-KioskWindow
  if ($kiosk -ne [IntPtr]::Zero) {
    [FdpWin]::Front($kiosk)
  } else {
    $hWnd = $script:target
    if ($hWnd -ne [IntPtr]::Zero -and [FdpWin]::IsWindow($hWnd)) {
      $title = [FdpWin]::Title($hWnd)
      if ($title -notlike "*$KioskTitle*") {
        [void][FdpWin]::SetForegroundWindow($hWnd)
        Start-Sleep -Milliseconds 80
        [FdpWin]::CtrlW()
        Write-Log "Tabblad gesloten (Ctrl+W): $title"
      }
    }
  }
  $script:target = [IntPtr]::Zero
}

# ---------------------------------------------------------------- 1. gewone terugknop (onderin)
$form = New-Overlay 460 88 (Rgb 24 24 27)
$form.Region = [System.Drawing.Region]::FromHrgn([FdpWin]::CreateRoundRectRgn(0, 0, 461, 89, 44, 44))
$button = New-Button ($arrow + '  ' + $Label) (Rgb 24 24 27) ([System.Drawing.Color]::White) 20
$button.Dock = 'Fill'
$button.FlatAppearance.MouseDownBackColor = Rgb 21 128 61
$button.FlatAppearance.MouseOverBackColor = Rgb 39 39 42
$form.Controls.Add($button)
$button.Add_Click({
  # Oude werking: het mailvenster/tabblad sluiten, de kiosk staat er nog achter.
  $hWnd = $script:target
  if ($hWnd -ne [IntPtr]::Zero -and [FdpWin]::IsWindow($hWnd)) {
    $title = [FdpWin]::Title($hWnd)
    if ($title -notlike "*$KioskTitle*") {
      [void][FdpWin]::SetForegroundWindow($hWnd)
      Start-Sleep -Milliseconds 80
      [FdpWin]::CtrlW()
      Write-Log "Tabblad gesloten (Ctrl+W): $title"
    }
  }
  $script:target = [IntPtr]::Zero
  $form.Hide()
})

# ---------------------------------------------------------------- 2. knoppenblok (rechts, halverwege)
# Smal blok aan de rechterrand, zodat het zo min mogelijk van de website afdekt.
$bar = New-Overlay 112 300 $dark
$bar.Region = [System.Drawing.Region]::FromHrgn([FdpWin]::CreateRoundRectRgn(0, 0, 141, 301, 28, 28))
$barBack = New-Button ($arrow + [Environment]::NewLine + 'Kiosk') $green ([System.Drawing.Color]::White) 13
$barBack.Size = New-Object System.Drawing.Size(96, 88)
$barBack.Location = New-Object System.Drawing.Point(8, 8)
$bar.Controls.Add($barBack)
$barWindows = New-Button 'Vensters' (Rgb 63 63 70) ([System.Drawing.Color]::White) 11
$barWindows.Size = New-Object System.Drawing.Size(96, 88)
$barWindows.Location = New-Object System.Drawing.Point(8, 104)
$bar.Controls.Add($barWindows)
$barDownloads = New-Button 'Downloads' ([System.Drawing.Color]::White) $dark 11
$barDownloads.Size = New-Object System.Drawing.Size(96, 88)
$barDownloads.Location = New-Object System.Drawing.Point(8, 200)
$bar.Controls.Add($barDownloads)

$barBack.Add_Click({ Hide-Panel; Go-Kiosk; $bar.Hide() })

# ---------------------------------------------------------------- 3. lijst "Mijn downloads"
$panel = New-Overlay 580 200 ([System.Drawing.Color]::White)

$script:panelMode = ''
function Hide-Panel { if ($panel.Visible) { $panel.Hide() }; $script:panelMode = '' }

function Show-Panel {
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $x = $bar.Left - $panel.Width - 12
  $y = [math]::Max($screen.Top + 12, [math]::Min($bar.Top, $screen.Bottom - $panel.Height - 12))
  $panel.Location = New-Object System.Drawing.Point($x, $y)
  if (-not $panel.Visible) { $panel.Show() }
  $panel.TopMost = $true
}

# Open vensters (Chrome/Edge, niet de kiosk zelf), hooguit 6.
function Get-OpenWindows {
  $list = @()
  foreach ($h in [FdpWin]::VisibleWindows()) {
    if ($h -eq $bar.Handle -or $h -eq $panel.Handle -or $h -eq $popup.Handle -or $h -eq $dim.Handle -or $h -eq $form.Handle) { continue }
    $title = [FdpWin]::Title($h)
    if (-not $title -or $title -like "*$KioskTitle*") { continue }
    if (-not (Test-Browser $h)) { continue }
    $list += ,@($h, $title)
    if ($list.Count -ge 6) { break }
  }
  return ,$list
}

function Build-Windows {
  $panel.SuspendLayout()
  $panel.Controls.Clear()
  $y = 18
  $title = New-Object System.Windows.Forms.Label
  $title.Text = 'Open vensters'
  $title.Font = New-Font 20 $true
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(20, $y)
  $panel.Controls.Add($title)
  $y += 56
  $kiosk = New-Button ($arrow + '  ' + $Label) $green ([System.Drawing.Color]::White) 14
  $kiosk.Size = New-Object System.Drawing.Size(540, 64)
  $kiosk.Location = New-Object System.Drawing.Point(20, $y)
  $kiosk.Add_Click({ Hide-Panel; Go-Kiosk; $bar.Hide() })
  $panel.Controls.Add($kiosk)
  $y += 76
  $active = [FdpWin]::GetForegroundWindow()
  $windows = Get-OpenWindows
  foreach ($entry in $windows) {
    $text = $entry[1] -replace ' - Google Chrome$', ''
    if ($text.Length -gt 40) { $text = $text.Substring(0, 39) + '...' }
    $isActive = ($entry[0] -eq $active)
    $w = New-Button $text $(if ($isActive) { Rgb 228 228 231 } else { [System.Drawing.Color]::White }) $dark 14
    $w.FlatAppearance.BorderSize = 2
    $w.FlatAppearance.BorderColor = Rgb 212 212 216
    $w.TextAlign = 'MiddleLeft'
    $w.Padding = New-Object System.Windows.Forms.Padding(16, 0, 0, 0)
    $w.Size = New-Object System.Drawing.Size(540, 64)
    $w.Location = New-Object System.Drawing.Point(20, $y)
    $w.Tag = [int64]$entry[0]
    $w.Add_Click({ Hide-Panel; [FdpWin]::Front([IntPtr][int64]$this.Tag) })
    $panel.Controls.Add($w)
    $y += 74
  }
  $panel.Height = $y + 14
  $panel.ResumeLayout()
}

$barWindows.Add_Click({
  if ($script:panelMode -eq 'windows') { Hide-Panel; return }
  Build-Windows
  $script:panelMode = 'windows'
  Show-Panel
})

function Get-Downloads {
  return @($script:known.GetEnumerator() | Sort-Object { $_.Value.added } -Descending | Select-Object -First 8)
}

function Build-Panel {
  $panel.SuspendLayout()
  $panel.Controls.Clear()
  $y = 18
  $title = New-Object System.Windows.Forms.Label
  $title.Text = 'Mijn downloads'
  $title.Font = New-Font 20 $true
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(20, $y)
  $panel.Controls.Add($title)
  $y += 56
  $items = Get-Downloads
  if ($items.Count -eq 0) {
    $empty = New-Object System.Windows.Forms.Label
    $empty.Text = 'Nog niets gedownload. Download een bestand uit je mail of chat, dan staat het hier.'
    $empty.Font = New-Font 13 $false
    $empty.Size = New-Object System.Drawing.Size(540, 60)
    $empty.Location = New-Object System.Drawing.Point(20, $y)
    $panel.Controls.Add($empty)
    $y += 70
  }
  foreach ($item in $items) {
    $info = $item.Value
    $row = New-Object System.Windows.Forms.Panel
    $row.Size = New-Object System.Drawing.Size(540, 72)
    $row.Location = New-Object System.Drawing.Point(20, $y)
    $row.BackColor = if ($info.state -eq 'new') { Rgb 236 253 245 } else { Rgb 244 244 245 }
    $badge = New-Object System.Windows.Forms.Label
    $badge.Text = $info.ext.TrimStart('.').ToUpperInvariant()
    $badge.Font = New-Font 10 $true
    $badge.TextAlign = 'MiddleCenter'
    $badge.BackColor = Rgb 254 226 226
    $badge.ForeColor = Rgb 153 27 27
    $badge.Size = New-Object System.Drawing.Size(48, 48)
    $badge.Location = New-Object System.Drawing.Point(10, 12)
    $row.Controls.Add($badge)
    $name = New-Object System.Windows.Forms.Label
    $name.Text = $info.name
    $name.Font = New-Font 13 $true
    $name.AutoEllipsis = $true
    $name.Size = New-Object System.Drawing.Size(300, 28)
    $name.Location = New-Object System.Drawing.Point(70, 10)
    $row.Controls.Add($name)
    $sub = New-Object System.Windows.Forms.Label
    $sub.Font = New-Font 11 $false
    $sub.Size = New-Object System.Drawing.Size(300, 24)
    $sub.Location = New-Object System.Drawing.Point(70, 38)
    switch ($info.state) {
      'sent' { $sub.Text = 'Naar de kiosk gestuurd ' + $check; $sub.ForeColor = Rgb 4 120 87 }
      'error' { $sub.Text = 'Versturen lukte niet, probeer opnieuw'; $sub.ForeColor = Rgb 185 28 28 }
      'nope' { $sub.Text = 'Dit soort bestand kan niet geprint worden'; $sub.ForeColor = Rgb 82 82 91 }
      default { $sub.Text = 'Nieuw'; $sub.ForeColor = Rgb 4 120 87 }
    }
    $row.Controls.Add($sub)
    if ($info.state -ne 'nope') {
      $text = if ($info.state -eq 'sent') { 'Nog eens' } else { 'Printen' }
      $go = New-Button $text $green ([System.Drawing.Color]::White) 13
      if ($info.state -eq 'sent') { $go.BackColor = Rgb 228 228 231; $go.ForeColor = $dark }
      $go.Size = New-Object System.Drawing.Size(150, 52)
      $go.Location = New-Object System.Drawing.Point(380, 10)
      $go.Tag = $item.Key
      $go.Add_Click({ Send-Download ([string]$this.Tag) })
      $row.Controls.Add($go)
    }
    $panel.Controls.Add($row)
    $y += 82
  }
  $note = New-Object System.Windows.Forms.Label
  $note.Text = 'Al je downloads worden gewist zodra je op "Ik ben klaar" drukt.'
  $note.Font = New-Font 11 $false
  $note.ForeColor = Rgb 82 82 91
  $note.Size = New-Object System.Drawing.Size(540, 26)
  $note.Location = New-Object System.Drawing.Point(20, $y)
  $panel.Controls.Add($note)
  $panel.Height = $y + 40
  $panel.ResumeLayout()
}

$barDownloads.Add_Click({
  if ($script:panelMode -eq 'downloads') { Hide-Panel; return }
  Build-Panel
  $script:panelMode = 'downloads'
  Show-Panel
})

# ---------------------------------------------------------------- 4. pop-up na een download
$dim = New-Overlay 100 100 ([System.Drawing.Color]::Black)
$dim.Opacity = 0.55
$popup = New-Overlay 660 430 ([System.Drawing.Color]::White)
$popup.Region = [System.Drawing.Region]::FromHrgn([FdpWin]::CreateRoundRectRgn(0, 0, 661, 431, 40, 40))
$popTitle = New-Object System.Windows.Forms.Label
$popTitle.Text = 'Print je bestand hier'
$popTitle.Font = New-Font 26 $true
$popTitle.TextAlign = 'MiddleCenter'
$popTitle.Size = New-Object System.Drawing.Size(620, 56)
$popTitle.Location = New-Object System.Drawing.Point(20, 34)
$popup.Controls.Add($popTitle)
$popSub = New-Object System.Windows.Forms.Label
$popSub.Text = 'Print your file here'
$popSub.Font = New-Font 13 $false
$popSub.ForeColor = Rgb 82 82 91
$popSub.TextAlign = 'MiddleCenter'
$popSub.Size = New-Object System.Drawing.Size(620, 28)
$popSub.Location = New-Object System.Drawing.Point(20, 90)
$popup.Controls.Add($popSub)
$popFile = New-Object System.Windows.Forms.Label
$popFile.Font = New-Font 15 $true
$popFile.BackColor = Rgb 244 244 245
$popFile.TextAlign = 'MiddleCenter'
$popFile.AutoEllipsis = $true
$popFile.Size = New-Object System.Drawing.Size(560, 60)
$popFile.Location = New-Object System.Drawing.Point(50, 136)
$popup.Controls.Add($popFile)
$popText = New-Object System.Windows.Forms.Label
$popText.Text = 'Je kiest hierna kleur, aantal en enkel- of dubbelzijdig. Het bestand komt ook bij je bestanden in de kiosk.'
$popText.Font = New-Font 13 $false
$popText.ForeColor = Rgb 63 63 70
$popText.TextAlign = 'MiddleCenter'
$popText.Size = New-Object System.Drawing.Size(580, 64)
$popText.Location = New-Object System.Drawing.Point(40, 206)
$popup.Controls.Add($popText)
$popStatus = New-Object System.Windows.Forms.Label
$popStatus.Font = New-Font 12 $true
$popStatus.ForeColor = Rgb 180 83 9
$popStatus.TextAlign = 'MiddleCenter'
$popStatus.Size = New-Object System.Drawing.Size(580, 26)
$popStatus.Location = New-Object System.Drawing.Point(40, 272)
$popup.Controls.Add($popStatus)
$popLater = New-Button 'Niet nu' (Rgb 228 228 231) $dark 16
$popLater.Size = New-Object System.Drawing.Size(200, 76)
$popLater.Location = New-Object System.Drawing.Point(40, 316)
$popup.Controls.Add($popLater)
$popPrint = New-Button 'Printen' $green ([System.Drawing.Color]::White) 18
$popPrint.Size = New-Object System.Drawing.Size(360, 76)
$popPrint.Location = New-Object System.Drawing.Point(260, 316)
$popup.Controls.Add($popPrint)

function Hide-Popup {
  if ($popup.Visible) { $popup.Hide() }
  if ($dim.Visible) { $dim.Hide() }
  $script:popupPath = ''
}

function Show-Popup([string]$path) {
  $info = $script:known[$path]
  if (-not $info) { return }
  $script:popupPath = $path
  $popFile.Text = $info.name
  $popStatus.Text = ''
  $popPrint.Enabled = $true
  $popPrint.Text = 'Printen'
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $dim.Bounds = $screen
  $popup.Location = New-Object System.Drawing.Point(($screen.Left + [int](($screen.Width - $popup.Width) / 2)), ($screen.Top + [int](($screen.Height - $popup.Height) / 2)))
  Hide-Panel
  $dim.Show(); $dim.TopMost = $true
  $popup.Show(); $popup.TopMost = $true
  Write-Log "Pop-up getoond ($($info.ext))"
}

$popLater.Add_Click({ Hide-Popup })
$popPrint.Add_Click({ if ($script:popupPath) { Send-Download $script:popupPath } })

# ---------------------------------------------------------------- versturen naar de kiosk
function Send-Download([string]$path) {
  if ([FdpNet]::UploadBusy) { return }
  $info = $script:known[$path]
  if (-not $info -or -not (Test-Path -LiteralPath $path)) { return }
  $script:sending = $path
  [FdpNet]::Upload("$server/kiosk-agent/upload/$station", $printerKey, $info.name, $path)
  if ($popup.Visible) { $popPrint.Enabled = $false; $popPrint.Text = 'Bezig...'; $popStatus.Text = 'Je bestand gaat naar de kiosk...' }
  Write-Log "Versturen naar de kiosk ($($info.ext), $([math]::Round((Get-Item -LiteralPath $path).Length / 1KB)) kB)"
}

function Finish-Send {
  $path = $script:sending
  $script:sending = ''
  $info = $script:known[$path]
  if ([FdpNet]::UploadError) {
    if ($info) { $info.state = 'error' }
    Write-Log ('Versturen mislukt: ' + [FdpNet]::UploadError)
    if ($popup.Visible) {
      $popPrint.Enabled = $true; $popPrint.Text = 'Opnieuw'
      $popStatus.Text = 'Versturen lukte niet. Probeer opnieuw of vraag het personeel.'
    }
    if ($script:panelMode -eq 'downloads') { Build-Panel; Show-Panel }
    return
  }
  if ($info) { $info.state = 'sent' }
  Write-Log 'Verstuurd; kiosk naar voren'
  Hide-Popup
  Hide-Panel
  $bar.Hide()
  Go-Kiosk
}

# ---------------------------------------------------------------- downloads zoeken
function Test-FileReady([string]$path) {
  try { $s = [System.IO.File]::Open($path, 'Open', 'Read', 'None'); $s.Close(); return $true } catch { return $false }
}

$script:scanError = ''
function Scan-Downloads([bool]$allowPopup) {
  if (-not (Test-Path -LiteralPath $inbox)) { return }
  $seen = @{}
  foreach ($file in @(Get-ChildItem -LiteralPath $inbox -File -ErrorAction SilentlyContinue)) {
    $ext = $file.Extension.ToLowerInvariant()
    if ($file.Name -like 'FDP*__*' -or $ext -eq '.crdownload' -or $ext -eq '.tmp' -or $file.Name -like '~*' -or $file.Length -eq 0) { continue }
    $seen[$file.FullName] = $true
    if ($script:known.ContainsKey($file.FullName)) { continue }
    if (-not (Test-FileReady $file.FullName)) { continue }
    $state = if ($printable -contains $ext) { 'new' } else { 'nope' }
    $script:known[$file.FullName] = @{ name = $file.Name; ext = $ext; added = Get-Date; state = $state }
    Write-Log "Download gezien ($ext)"
    if ($state -eq 'new' -and $allowPopup -and -not $popup.Visible -and -not $script:sending) { Show-Popup $file.FullName }
  }
  # Gewist (einde sessie): ook uit de lijst.
  foreach ($key in @($script:known.Keys)) {
    if (-not $seen.ContainsKey($key)) { $script:known.Remove($key) }
  }
  if ($script:popupPath -and -not $script:known.ContainsKey($script:popupPath)) { Hide-Popup }
  $count = $script:known.Count
  $barDownloads.Text = if ($count -gt 0) { 'Downloads' + [Environment]::NewLine + "($count)" } else { 'Downloads' }
}

function Place-Bar {
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bar.Location = New-Object System.Drawing.Point(($screen.Right - $bar.Width + 0), ($screen.Top + [int](($screen.Height - $bar.Height) / 2)))
}

function Place-Button([IntPtr]$hWnd) {
  $screen = [System.Windows.Forms.Screen]::FromHandle($hWnd)
  $area = $screen.Bounds
  $x = $area.Left + [int](($area.Width - $form.Width) / 2)
  $y = $area.Bottom - $form.Height - 28
  $form.Location = New-Object System.Drawing.Point($x, $y)
}

# ---------------------------------------------------------------- de klok
$statusUrl = if ($server -and $station) { "$server/station/status/$station" } else { '' }
if ($statusUrl) { [FdpNet]::FetchStatus($statusUrl) }

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 400
$timer.Add_Tick({
  try {
    $script:tick++
    # Elke ~10 s: staat downloadPrint aan voor dit station?
    if ($statusUrl -and ($script:tick % 25) -eq 0) { [FdpNet]::FetchStatus($statusUrl) }
    $json = [FdpNet]::StatusJson
    if ($json) {
      [FdpNet]::StatusJson = $null
      try {
        $data = $json | ConvertFrom-Json
        $on = [bool]$data.downloadPrint -and [bool]$printerKey
        if ($on -ne $script:enabled) { Write-Log ("Kioskbalk " + $(if ($on) { 'aan' } else { 'uit' })) }
        $script:enabled = $on
      } catch { }
    }
    if ($script:sending -and [FdpNet]::UploadDone) { Finish-Send }

    $hWnd = [FdpWin]::GetForegroundWindow()
    $ours = ($hWnd -eq $form.Handle -or $hWnd -eq $bar.Handle -or $hWnd -eq $panel.Handle -or $hWnd -eq $popup.Handle -or $hWnd -eq $dim.Handle)
    if ($hWnd -eq [IntPtr]::Zero -or $ours) { return }
    $title = [FdpWin]::Title($hWnd)
    $isBrowser = Test-Browser $hWnd
    $isKiosk = ($title -like "*$KioskTitle*")
    $outside = ($isBrowser -and -not $isKiosk -and $title -ne '')

    if (-not $script:enabled) {
      if ($bar.Visible) { $bar.Hide() }
      Hide-Panel
      Hide-Popup
      if ($outside) {
        $script:target = $hWnd
        Place-Button $hWnd
        if (-not $form.Visible) { $form.Show() }
        $form.TopMost = $true
      } elseif ($form.Visible) {
        $script:target = [IntPtr]::Zero
        $form.Hide()
      }
      return
    }

    if ($form.Visible) { $form.Hide() }
    # Pop-up bij elke nieuwe download, behalve als de kiosk zelf vooraan staat
    # (dan komt het bestand uit de kiosk en staat het er al).
    if (($script:tick % 2) -eq 0) {
      try { Scan-Downloads (-not $isKiosk) } catch {
        if ($script:scanError -ne $_.Exception.Message) { $script:scanError = $_.Exception.Message; Write-Log ('Downloads zoeken: ' + $script:scanError) }
      }
    }
    if ($outside) {
      $script:target = $hWnd
      Place-Bar
      if (-not $bar.Visible) { $bar.Show() }
      $bar.TopMost = $true
    } else {
      $script:target = [IntPtr]::Zero
      if ($bar.Visible) { $bar.Hide() }
      Hide-Panel
      if ($isKiosk) { Hide-Popup }
    }
  } catch {
    Write-Log ("Fout: " + $_.Exception.Message)
  }
})

$policyDir = ''
try { $policyDir = [string](Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Google\Chrome' -ErrorAction Stop).DownloadDirectory } catch { }
Write-Log "Terugknop gestart (kiosktitel: $KioskTitle, station: $station, downloads: $inbox, printersleutel: $(if ($printerKey) { 'ja' } else { 'nee' }), Chrome-downloadmap: $(if ($policyDir) { $policyDir } else { 'NIET INGESTELD' }))"
$timer.Start()
[System.Windows.Forms.Application]::Run((New-Object System.Windows.Forms.ApplicationContext))
