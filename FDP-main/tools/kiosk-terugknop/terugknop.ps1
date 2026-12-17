# FD Printing Center - knop "Terug naar de kiosk" en (stations met downloadPrint) de kioskbalk
#
# Gewoon: staat er een ANDER Chrome-venster dan de kiosk vooraan (Gmail, WhatsApp, ...),
# dan komt onderin een grote knop "Terug naar de kiosk".
#
# Met downloadPrint (stations.json, de server zegt het via /station/status):
# - een zwart knoppenblok in de huisstijl: "Kiosk" (terug), "Vensters" (wisselen tussen
#   open vensters) en "Downloads". Het blok is te verslepen (stippen bovenin) en met
#   "Kleiner" blijft alleen de Kiosk-knop over, zodat het nooit iets afdekt.
# - "Downloads" klapt een venster uit met alles wat de klant deze sessie downloadde
#   (C:\kiosk\print\_Inbox). De klant vinkt bestanden aan, kiest kleur, zijden en aantal
#   en drukt op Printen: PDF en foto's gaan rechtstreeks naar de printmap en worden
#   geprint terwijl de klant in WhatsApp of zijn mail blijft. Er is geen pop-up meer en
#   de kiosk springt niet meer naar voren. "Naar de kiosk" stuurt de aangevinkte
#   bestanden naar de kiosk-server (/kiosk-agent/upload) voor A3, pagina's kiezen en
#   andere soorten bestanden.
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
  [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr handle);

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

  // Naar voren halen zonder dat de klant net op een venster van ons heeft geklikt:
  // Windows weigert dat soms. Een losse Alt-toets geeft ons het recht.
  public static void FrontHard(IntPtr hWnd) {
    if (IsIconic(hWnd)) ShowWindow(hWnd, 9);
    if (SetForegroundWindow(hWnd) && GetForegroundWindow() == hWnd) return;
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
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

  public static void Upload(string url, string key, string name, string path, string open) {
    if (UploadBusy) return;
    UploadBusy = true; UploadDone = false; UploadError = null;
    ThreadPool.QueueUserWorkItem(delegate {
      try {
        byte[] data = File.ReadAllBytes(path);
        using (var wc = new WebClient()) {
          wc.Headers.Add("x-printer-key", key);
          wc.Headers.Add("x-file-name", Uri.EscapeDataString(name));
          wc.Headers.Add("Content-Type", "application/octet-stream");
          if (open != null) wc.Headers.Add("x-open", open);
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
$printRoot = 'C:\kiosk\print'
try {
  $cfg = Get-Content -Raw 'C:\kiosk\print-config.json' -ErrorAction Stop | ConvertFrom-Json
  if ($cfg.printerKey) { $printerKey = [string]$cfg.printerKey }
  if ($cfg.root) { $printRoot = [string]$cfg.root; $inbox = Join-Path $printRoot '_Inbox' }
} catch { }
# Deze soorten print het printscript zelf (SumatraPDF): die kunnen zonder de kiosk.
$directTypes = @('.pdf', '.jpg', '.jpeg', '.png')
$printable = @('.pdf', '.doc', '.docx', '.txt', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.heif')

$script:enabled = $false
$script:target = [IntPtr]::Zero
$script:known = @{}          # volledig pad -> @{ name; ext; added; state }  state: new | sent | error | nope
$script:sending = ''
$script:queueTotal = 0
$script:lastWindows = ''
$script:tick = 0

$script:fonts = @{}
function New-Font([float]$size, [bool]$bold) {
  $key = "$size|$bold"
  if (-not $script:fonts.ContainsKey($key)) {
    $style = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
    $script:fonts[$key] = New-Object System.Drawing.Font('Segoe UI', $size, $style)
  }
  return $script:fonts[$key]
}
function Rgb([int]$r, [int]$g, [int]$b) { return [System.Drawing.Color]::FromArgb($r, $g, $b) }
# FD Huisstijlgids: diepzwart, wit, gebroken wit; FD Rood alleen als accent.
$black = Rgb 18 18 18
$white = [System.Drawing.Color]::White
$paper = Rgb 245 244 239
$red = Rgb 237 28 36
$ink = Rgb 42 42 42
$line = Rgb 217 215 206
$muted = Rgb 90 90 90
$dark = $black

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

# Terug naar de kiosk: het kioskvenster naar voren. WhatsApp, mail e.d. blijven open
# in hun eigen venster (zie openSiteWindow in files-page.js). Alleen als de kiosk geen
# eigen venster heeft (site als tabblad in het kioskvenster) sluit Ctrl+W dat tabblad.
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

# ---------------------------------------------------------------- verslepen
# Elk venster van de kiosk (knop, blok) is te verslepen: klanten zetten het opzij als het
# iets op de website afdekt. Een tik blijft een tik; pas na 12 pixels is het slepen.
# Na de sessie staat alles weer op de vaste plek.
$script:dragDown = $false
$script:dragMoved = $false
$script:dragStart = $null
$script:dragOrigin = $null
$script:barPos = $null
$script:formPos = $null

$onDragDown = {
  try {
    if ($_.Button -ne [System.Windows.Forms.MouseButtons]::Left) { return }
    $script:dragDown = $true
    $script:dragMoved = $false
    $script:dragStart = [System.Windows.Forms.Cursor]::Position
    $script:dragOrigin = $this.FindForm().Location
  } catch { }
}
$onDragMove = {
  try {
    if (-not $script:dragDown) { return }
    $now = [System.Windows.Forms.Cursor]::Position
    $dx = $now.X - $script:dragStart.X
    $dy = $now.Y - $script:dragStart.Y
    if (-not $script:dragMoved -and ([math]::Abs($dx) + [math]::Abs($dy)) -lt 12) { return }
    $script:dragMoved = $true
    $f = $this.FindForm()
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $x = [math]::Max($area.Left, [math]::Min($script:dragOrigin.X + $dx, $area.Right - $f.Width))
    $y = [math]::Max($area.Top, [math]::Min($script:dragOrigin.Y + $dy, $area.Bottom - $f.Height))
    $f.Location = New-Object System.Drawing.Point($x, $y)
    if ($f -eq $bar) { $script:barPos = $f.Location; Hide-Panel }
    elseif ($f -eq $form) { $script:formPos = $f.Location }
  } catch { }
}
# Click komt voor MouseUp: de knoppen kijken naar dragMoved en doen dan niets.
$onDragUp = { $script:dragDown = $false; $script:dragMoved = $false }

function Add-Drag($control) {
  $control.Add_MouseDown($onDragDown)
  $control.Add_MouseMove($onDragMove)
  $control.Add_MouseUp($onDragUp)
}

function Set-Round($window, [int]$radius) {
  $rgn = [FdpWin]::CreateRoundRectRgn(0, 0, $window.Width + 1, $window.Height + 1, $radius, $radius)
  $window.Region = [System.Drawing.Region]::FromHrgn($rgn)
  [void][FdpWin]::DeleteObject($rgn)   # FromHrgn maakt een kopie
}

# Zes stipjes: hier kun je het venster beetpakken.
function New-Grip([int]$w, [int]$h, $back) {
  $g = New-Object System.Windows.Forms.Panel
  $g.Size = New-Object System.Drawing.Size($w, $h)
  $g.BackColor = $back
  $g.Cursor = [System.Windows.Forms.Cursors]::SizeAll
  $g.Add_Paint({
    try {
      $gr = $_.Graphics
      $gr.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $brush = New-Object System.Drawing.SolidBrush (Rgb 138 138 138)
      $left = [int](($this.Width - 22) / 2)
      $top = [int](($this.Height - 13) / 2)
      foreach ($row in 0, 1) { foreach ($col in 0, 1, 2) { $gr.FillEllipse($brush, ($left + $col * 9), ($top + $row * 9), 4, 4) } }
      $brush.Dispose()
    } catch { }
  })
  return $g
}

function New-Line([int]$w, [int]$h, [int]$x, [int]$y) {
  $l = New-Object System.Windows.Forms.Panel
  $l.BackColor = $red
  $l.Size = New-Object System.Drawing.Size($w, $h)
  $l.Location = New-Object System.Drawing.Point($x, $y)
  return $l
}

# ---------------------------------------------------------------- 1. gewone terugknop (onderin)
$form = New-Overlay 460 88 $black
Set-Round $form 44
$formGrip = New-Grip 46 88 $black
$formGrip.Location = New-Object System.Drawing.Point(10, 0)
$form.Controls.Add($formGrip)
$form.Controls.Add((New-Line 3 36 60 26))
$button = New-Button ($arrow + '  ' + $Label) $black $white 20
$button.Size = New-Object System.Drawing.Size(376, 88)
$button.Location = New-Object System.Drawing.Point(72, 0)
$button.FlatAppearance.MouseDownBackColor = $ink
$button.FlatAppearance.MouseOverBackColor = $ink
$form.Controls.Add($button)
Add-Drag $formGrip
Add-Drag $button
$button.Add_Click({
  if ($script:dragMoved) { return }
  try {
  # Het mailvenster/tabblad sluiten, de kiosk staat er nog achter.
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
  } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) }
})

# ---------------------------------------------------------------- 2. knoppenblok
# Zwart blok in de huisstijl. Versleepbaar aan de stippen (en aan de knoppen zelf);
# "Kleiner" laat alleen de Kiosk-knop over.
$script:barCompact = $false
$bar = New-Overlay 112 344 $black
$barGrip = New-Grip 112 26 $black
$barGrip.Location = New-Object System.Drawing.Point(0, 2)
$bar.Controls.Add($barGrip)
$bar.Controls.Add((New-Line 36 3 38 30))
$barBack = New-Button ($arrow + ' Terug' + [Environment]::NewLine + 'naar kiosk') $white $black 11
$barBack.Size = New-Object System.Drawing.Size(96, 84)
$barBack.Location = New-Object System.Drawing.Point(8, 42)
$barBack.FlatAppearance.MouseDownBackColor = $paper
$barBack.FlatAppearance.MouseOverBackColor = $paper
$bar.Controls.Add($barBack)
$barWindows = New-Button ('Open' + [Environment]::NewLine + "pagina's") $ink $white 11
$barWindows.Size = New-Object System.Drawing.Size(96, 76)
$barWindows.Location = New-Object System.Drawing.Point(8, 134)
$bar.Controls.Add($barWindows)
$barDownloads = New-Button 'Downloads' $ink $white 11
$barDownloads.Size = New-Object System.Drawing.Size(96, 76)
$barDownloads.Location = New-Object System.Drawing.Point(8, 218)
$bar.Controls.Add($barDownloads)
$barToggle = New-Button 'Kleiner' $black (Rgb 196 196 196) 10
$barToggle.Size = New-Object System.Drawing.Size(96, 36)
$bar.Controls.Add($barToggle)
foreach ($c in @($barGrip, $barBack, $barWindows, $barDownloads, $barToggle)) { Add-Drag $c }

function Set-BarLayout {
  $compact = $script:barCompact
  $barWindows.Visible = -not $compact
  $barDownloads.Visible = -not $compact
  $toggleY = if ($compact) { 134 } else { 302 }
  $barToggle.Location = New-Object System.Drawing.Point(8, $toggleY)
  $barToggle.Text = if ($compact) { 'Groter' } else { 'Kleiner' }
  $bar.Size = New-Object System.Drawing.Size(112, ($toggleY + 42))
  Set-Round $bar 24
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  if ($bar.Bottom -gt $area.Bottom) { $bar.Top = $area.Bottom - $bar.Height }
}
Set-BarLayout

$barBack.Add_Click({ try { if ($script:dragMoved) { return }; Hide-Panel; Go-Kiosk; $bar.Hide() } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
$barToggle.Add_Click({
  if ($script:dragMoved) { return }
  try {
  $script:barCompact = -not $script:barCompact
  Hide-Panel
  Set-BarLayout
  } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) }
})

# ---------------------------------------------------------------- 3. uitklapvenster (vensters / downloads)
$panel = New-Overlay 600 200 $white

$script:trash = New-Object System.Collections.Generic.List[object]
function Clear-PanelControls {
  foreach ($old in @($panel.Controls)) { $script:trash.Add($old) }
  $panel.Controls.Clear()
}
$script:panelMode = ''
function Hide-Panel { if ($panel.Visible) { $panel.Hide() }; $script:panelMode = '' }

# Naast het blok: links ervan, of rechts als daar geen ruimte is.
function Show-Panel {
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $x = $bar.Left - $panel.Width - 12
  if ($x -lt $screen.Left + 12) { $x = $bar.Right + 12 }
  if ($x + $panel.Width -gt $screen.Right - 12) { $x = $screen.Right - $panel.Width - 12 }
  $y = [math]::Max($screen.Top + 12, [math]::Min($bar.Top, $screen.Bottom - $panel.Height - 12))
  $panel.Location = New-Object System.Drawing.Point($x, $y)
  Set-Round $panel 22
  if (-not $panel.Visible) { $panel.Show() }
  $panel.TopMost = $true
}

function Add-PanelTitle([string]$text) {
  $panel.Controls.Add((New-Line 44 3 22 20))
  $title = New-Object System.Windows.Forms.Label
  $title.Text = $text
  $title.Font = New-Font 20 $true
  $title.ForeColor = $black
  $title.AutoSize = $true
  $title.Location = New-Object System.Drawing.Point(18, 30)
  $panel.Controls.Add($title)
  $close = New-Button 'Sluiten' $paper $black 11
  $close.Size = New-Object System.Drawing.Size(110, 44)
  $close.Location = New-Object System.Drawing.Point(($panel.Width - 130), 22)
  $close.Add_Click({ try { Hide-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $panel.Controls.Add($close)
}

# Open vensters (Chrome/Edge, niet de kiosk zelf), hooguit 6.
function Get-OpenWindows {
  $list = @()
  foreach ($h in [FdpWin]::VisibleWindows()) {
    if ($h -eq $bar.Handle -or $h -eq $panel.Handle -or $h -eq $form.Handle) { continue }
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
  Clear-PanelControls
  Add-PanelTitle "Open pagina's"
  $y = 86
  $kiosk = New-Button ($arrow + '  Terug naar kiosk') $black $white 14
  $kiosk.Size = New-Object System.Drawing.Size(560, 64)
  $kiosk.Location = New-Object System.Drawing.Point(20, $y)
  $kiosk.Add_Click({ try { Hide-Panel; Go-Kiosk; $bar.Hide() } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $panel.Controls.Add($kiosk)
  $y += 76
  $active = $script:target
  $windows = Get-OpenWindows
  foreach ($entry in $windows) {
    $text = $entry[1] -replace ' - Google Chrome$', ''
    if ($text.Length -gt 32) { $text = $text.Substring(0, 31) + '...' }
    $isActive = ($entry[0] -eq $active)
    $w = New-Button $text $(if ($isActive) { $paper } else { $white }) $black 14
    $w.FlatAppearance.BorderSize = 2
    $w.FlatAppearance.BorderColor = $line
    $w.TextAlign = 'MiddleLeft'
    $w.Padding = New-Object System.Windows.Forms.Padding(16, 0, 0, 0)
    $w.Size = New-Object System.Drawing.Size(446, 64)
    $w.Location = New-Object System.Drawing.Point(20, $y)
    $w.Tag = [int64]$entry[0]
    $w.Add_Click({ try { Hide-Panel; [FdpWin]::Front([IntPtr][int64]$this.Tag) } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
    $panel.Controls.Add($w)
    # Sluiten: Ctrl+W in dat venster (sluit de pagina; was het de laatste, dan het venster).
    $x = New-Button 'Sluiten' $paper $black 11
    $x.FlatAppearance.BorderSize = 2
    $x.FlatAppearance.BorderColor = $line
    $x.Size = New-Object System.Drawing.Size(106, 64)
    $x.Location = New-Object System.Drawing.Point(474, $y)
    $x.Tag = [int64]$entry[0]
    $x.Add_Click({
      try {
        $h = [IntPtr][int64]$this.Tag
        Hide-Panel
        if ([FdpWin]::IsWindow($h) -and ([FdpWin]::Title($h) -notlike "*$KioskTitle*")) {
          [FdpWin]::Front($h)
          Start-Sleep -Milliseconds 150
          if ([FdpWin]::GetForegroundWindow() -eq $h) {
            [FdpWin]::CtrlW()
            Write-Log ('Pagina gesloten: ' + [FdpWin]::Title($h))
          }
        }
      } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) }
    })
    $panel.Controls.Add($x)
    $y += 74
  }
  $panel.Height = $y + 14
  $panel.ResumeLayout()
}

$barWindows.Add_Click({
  if ($script:dragMoved) { return }
  try {
  if ($script:panelMode -eq 'windows') { Hide-Panel; return }
  Build-Windows
  $script:panelMode = 'windows'
  Show-Panel
  } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) }
})

# ---------------------------------------------------------------- 4. Mijn downloads: aanvinken en hier printen
# De klant blijft in WhatsApp of zijn mail: bestanden aanvinken, kleur/zijden/aantal
# kiezen en Printen. PDF en foto's (jpg, png) gaan rechtstreeks naar de printmap van
# het gekozen profiel; print-watcher.ps1 print ze. Andere soorten (Word, tekst, ...)
# en extra opties (A3, pagina's kiezen) gaan via "Naar de kiosk".
$script:optColor = 'ZW'      # ZW | KL
$script:optSides = 'Enkelzijdig'   # Enkelzijdig | Dubbelzijdig
$script:optCopies = 1
$script:panelNote = ''
$script:panelNoteBad = $false
$script:queue = New-Object System.Collections.Generic.List[string]
$script:sentCount = 0
$script:firstShown = $false

function Get-Downloads {
  return @($script:known.GetEnumerator() | Sort-Object { $_.Value.added } -Descending | Select-Object -First 7)
}

function Get-Selected {
  return @($script:known.GetEnumerator() | Where-Object { $_.Value.selected -and $_.Value.state -ne 'nope' } | Sort-Object { $_.Value.added })
}

function Get-ProfileName { return ($script:optColor + '_A4_' + $script:optSides) }

function Set-Note([string]$text, [bool]$bad) { $script:panelNote = $text; $script:panelNoteBad = $bad }

function New-Chip([string]$text, [bool]$on, [int]$x, [int]$y, [int]$w) {
  $c = New-Button $text $(if ($on) { $black } else { $white }) $(if ($on) { $white } else { $black }) 12
  $c.FlatAppearance.BorderSize = 2
  $c.FlatAppearance.BorderColor = $(if ($on) { $black } else { $line })
  $c.Size = New-Object System.Drawing.Size($w, 52)
  $c.Location = New-Object System.Drawing.Point($x, $y)
  return $c
}

$onRowClick = {
  try {
    $info = $script:known[[string]$this.Tag]
    if ($info -and $info.state -ne 'nope') { $info.selected = -not $info.selected; Set-Note '' $false; Build-Panel }
  } catch { }
}

function Build-Panel {
  $panel.SuspendLayout()
  Clear-PanelControls
  Add-PanelTitle 'Mijn downloads'
  $y = 86
  $items = Get-Downloads
  if ($items.Count -eq 0) {
    $empty = New-Object System.Windows.Forms.Label
    $empty.Text = 'Nog niets gedownload. Download een bestand uit je mail of chat, dan staat het hier en kun je het meteen printen.'
    $empty.Font = New-Font 13 $false
    $empty.ForeColor = $muted
    $empty.Size = New-Object System.Drawing.Size(560, 60)
    $empty.Location = New-Object System.Drawing.Point(20, $y)
    $panel.Controls.Add($empty)
    $panel.Height = $y + 80
    $panel.ResumeLayout()
    return
  }
  foreach ($item in $items) {
    $info = $item.Value
    $usable = ($info.state -ne 'nope')
    $row = New-Object System.Windows.Forms.Panel
    $row.Size = New-Object System.Drawing.Size(560, 60)
    $row.Location = New-Object System.Drawing.Point(20, $y)
    $row.BackColor = $paper
    $row.Tag = $item.Key
    $box = New-Object System.Windows.Forms.Label
    $box.Size = New-Object System.Drawing.Size(34, 34)
    $box.Location = New-Object System.Drawing.Point(12, 13)
    $box.TextAlign = 'MiddleCenter'
    $box.Font = New-Font 15 $true
    $box.BorderStyle = 'FixedSingle'
    if (-not $usable) { $box.BackColor = $paper; $box.BorderStyle = 'None'; $box.Text = '' }
    elseif ($info.selected) { $box.BackColor = $black; $box.ForeColor = $white; $box.Text = $check }
    else { $box.BackColor = $white; $box.Text = '' }
    $box.Tag = $item.Key
    $row.Controls.Add($box)
    $badge = New-Object System.Windows.Forms.Label
    $badge.Text = $info.ext.TrimStart('.').ToUpperInvariant()
    $badge.Font = New-Font 9 $true
    $badge.TextAlign = 'MiddleCenter'
    $badge.BackColor = $black
    $badge.ForeColor = $white
    $badge.Size = New-Object System.Drawing.Size(46, 34)
    $badge.Location = New-Object System.Drawing.Point(58, 13)
    $badge.Tag = $item.Key
    $row.Controls.Add($badge)
    $name = New-Object System.Windows.Forms.Label
    $name.Text = $info.name
    $name.Font = New-Font 13 $true
    $name.ForeColor = $black
    $name.AutoEllipsis = $true
    $name.Size = New-Object System.Drawing.Size(436, 26)
    $name.Location = New-Object System.Drawing.Point(114, 6)
    $name.Tag = $item.Key
    $row.Controls.Add($name)
    $sub = New-Object System.Windows.Forms.Label
    $sub.Font = New-Font 10 $false
    $sub.ForeColor = $muted
    $sub.Size = New-Object System.Drawing.Size(436, 22)
    $sub.Location = New-Object System.Drawing.Point(114, 32)
    $sub.Tag = $item.Key
    switch ($info.state) {
      'queued' { $sub.Text = 'In de wachtrij voor de printer...' }
      'printing' { $sub.Text = 'Bezig met printen...' }
      'printed' { $sub.Text = "Geprint ($($info.prints)x) $check - pak je print bij de printer" }
      'printfail' { $sub.Text = 'Printen lukte niet. Probeer opnieuw of vraag het personeel.'; $sub.ForeColor = $red }
      'sent' { $sub.Text = 'Staat klaar in de kiosk ' + $check }
      'error' { $sub.Text = 'Versturen lukte niet, probeer opnieuw'; $sub.ForeColor = $red }
      'nope' { $sub.Text = 'Dit soort bestand kan niet geprint worden' }
      default { $sub.Text = $(if ($info.direct) { 'Nieuw' } else { 'Nieuw - printen kan via de kiosk' }) }
    }
    $row.Controls.Add($sub)
    if ($usable) {
      $row.Cursor = [System.Windows.Forms.Cursors]::Hand
      foreach ($c in @($row, $box, $badge, $name, $sub)) { $c.Add_Click($onRowClick) }
    }
    $panel.Controls.Add($row)
    $y += 68
  }

  # Instellingen: kleur, zijden, aantal
  $y += 6
  $c1 = New-Chip 'Zwart-wit' ($script:optColor -eq 'ZW') 20 $y 136
  $c1.Add_Click({ try { $script:optColor = 'ZW'; Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $c2 = New-Chip 'Kleur' ($script:optColor -eq 'KL') 162 $y 104
  $c2.Add_Click({ try { $script:optColor = 'KL'; Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $c3 = New-Chip 'Enkelzijdig' ($script:optSides -eq 'Enkelzijdig') 284 $y 144
  $c3.Add_Click({ try { $script:optSides = 'Enkelzijdig'; Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $c4 = New-Chip 'Dubbelzijdig' ($script:optSides -eq 'Dubbelzijdig') 434 $y 146
  $c4.Add_Click({ try { $script:optSides = 'Dubbelzijdig'; Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  foreach ($c in @($c1, $c2, $c3, $c4)) { $panel.Controls.Add($c) }
  $y += 62
  $lbl = New-Object System.Windows.Forms.Label
  $lbl.Text = 'Aantal'
  $lbl.Font = New-Font 13 $true
  $lbl.ForeColor = $black
  $lbl.TextAlign = 'MiddleLeft'
  $lbl.Size = New-Object System.Drawing.Size(80, 52)
  $lbl.Location = New-Object System.Drawing.Point(20, $y)
  $panel.Controls.Add($lbl)
  $minus = New-Chip '-' $false 104 $y 56
  $minus.Font = New-Font 16 $true
  $minus.Add_Click({ try { $script:optCopies = [math]::Max(1, $script:optCopies - 1); Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $panel.Controls.Add($minus)
  $num = New-Object System.Windows.Forms.Label
  $num.Text = [string]$script:optCopies
  $num.Font = New-Font 16 $true
  $num.ForeColor = $black
  $num.TextAlign = 'MiddleCenter'
  $num.Size = New-Object System.Drawing.Size(56, 52)
  $num.Location = New-Object System.Drawing.Point(164, $y)
  $panel.Controls.Add($num)
  $plus = New-Chip '+' $false 224 $y 56
  $plus.Font = New-Font 16 $true
  $plus.Add_Click({ try { $script:optCopies = [math]::Min(99, $script:optCopies + 1); Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $panel.Controls.Add($plus)
  $qx = 296
  foreach ($n in 5, 10, 25) {
    $q = New-Chip ([string]$n) ($script:optCopies -eq $n) $qx $y 62
    $q.Tag = $n
    $q.Add_Click({ try { $script:optCopies = [int]$this.Tag; Build-Panel } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
    $panel.Controls.Add($q)
    $qx += 70
  }
  $y += 64

  # Melding
  if ($script:panelNote) {
    $note = New-Object System.Windows.Forms.Label
    $note.Text = $script:panelNote
    $note.Font = New-Font 11 $true
    $note.ForeColor = $(if ($script:panelNoteBad) { $red } else { $black })
    $note.Size = New-Object System.Drawing.Size(560, 26)
    $note.Location = New-Object System.Drawing.Point(20, $y)
    $panel.Controls.Add($note)
    $y += 30
  }

  # Knoppen
  $selected = Get-Selected
  $count = $selected.Count
  $toKiosk = New-Button 'Naar de kiosk' $paper $black 12
  $toKiosk.FlatAppearance.BorderSize = 2
  $toKiosk.FlatAppearance.BorderColor = $line
  $toKiosk.Size = New-Object System.Drawing.Size(190, 68)
  $toKiosk.Location = New-Object System.Drawing.Point(20, $y)
  $toKiosk.Enabled = ($count -gt 0 -and -not $script:sending)
  $toKiosk.Add_Click({ try { Send-Selected } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $panel.Controls.Add($toKiosk)
  $go = New-Button $(if ($count -gt 0) { "Printen ($count)" } else { 'Printen' }) $black $white 16
  $go.Size = New-Object System.Drawing.Size(358, 68)
  $go.Location = New-Object System.Drawing.Point(222, $y)
  $go.Enabled = ($count -gt 0)
  if ($count -eq 0) { $go.BackColor = $line }
  $go.Add_Click({ try { Print-Selected } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) } })
  $panel.Controls.Add($go)
  $y += 78
  $foot = New-Object System.Windows.Forms.Label
  $foot.Text = 'A4. Voor A3 of losse pagina''s: Naar de kiosk. Downloads worden gewist bij "Ik ben klaar".'
  $foot.Font = New-Font 10 $false
  $foot.ForeColor = $muted
  $foot.Size = New-Object System.Drawing.Size(560, 24)
  $foot.Location = New-Object System.Drawing.Point(20, $y)
  $panel.Controls.Add($foot)
  $panel.Height = $y + 36
  $panel.ResumeLayout()
}

function Open-Downloads {
  Build-Panel
  $script:panelMode = 'downloads'
  Show-Panel
}

$barDownloads.Add_Click({
  if ($script:dragMoved) { return }
  try {
  if ($script:panelMode -eq 'downloads') { Hide-Panel; return }
  Open-Downloads
  } catch { Write-Log ('Fout bij klik: ' + $_.Exception.Message) }
})

# Printen zonder de website te verlaten: kopie in de printmap van het profiel, met de
# opdracht in de naam (FDP2__<profiel>__<station>__<moment>__c<aantal>__pall__fit.<ext>).
function Print-Selected {
  try {
    $selected = Get-Selected
    if ($selected.Count -eq 0) { return }
    $profileName = Get-ProfileName
    $dir = Join-Path $printRoot $profileName
    if (-not (Test-Path -LiteralPath $dir)) {
      Set-Note 'Printen is op deze computer niet ingesteld. Vraag het personeel.' $true
      Write-Log "Printmap ontbreekt: $dir"
      Build-Panel; Show-Panel
      return
    }
    $done = 0; $viaKiosk = 0
    foreach ($item in $selected) {
      $info = $item.Value
      if (-not $info.direct) { $viaKiosk++; continue }
      if (-not (Test-Path -LiteralPath $item.Key)) { continue }
      $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
      $name = 'FDP2__' + $profileName + '__' + $station + '__' + $stamp + '__c' + $script:optCopies + '__pall__fit' + $info.ext
      Copy-Item -LiteralPath $item.Key -Destination (Join-Path $dir $name) -Force
      $info.state = 'queued'
      $info.job = $name
      $info.jobAt = Get-Date
      $info.prints = [int]$info.prints + $script:optCopies
      $info.selected = $false
      $done++
      Write-Log "Printen vanuit downloads ($($info.ext), $profileName, $($script:optCopies)x)"
      Start-Sleep -Milliseconds 15
    }
    if ($done -gt 0 -and $viaKiosk -eq 0) { Set-Note "$done bestand(en) naar de printer gestuurd. Je kunt gewoon verder." $false }
    elseif ($done -gt 0) { Set-Note "$done naar de printer. $viaKiosk bestand(en) kunnen alleen via Naar de kiosk." $false }
    else { Set-Note 'Dit soort bestand print je via Naar de kiosk.' $true }
    $script:optCopies = 1
  } catch {
    Set-Note 'Printen lukte niet. Probeer opnieuw of vraag het personeel.' $true
    Write-Log ('Printen vanuit downloads mislukt: ' + $_.Exception.Message)
  }
  Build-Panel; Show-Panel
}

# Voortgang: het printscript zet de opdracht van de profielmap naar _Bezig en daarna
# naar _Geprint of _Fout. Zo ziet de klant dat er echt iets gebeurt.
function Update-Jobs {
  $changed = $false
  foreach ($key in @($script:known.Keys)) {
    $info = $script:known[$key]
    if (-not $info.job -or ($info.state -ne 'queued' -and $info.state -ne 'printing')) { continue }
    $new = $info.state
    if (Test-Path -LiteralPath (Join-Path (Join-Path $printRoot '_Geprint') $info.job)) { $new = 'printed' }
    elseif (Test-Path -LiteralPath (Join-Path (Join-Path $printRoot '_Fout') $info.job)) { $new = 'printfail' }
    elseif (Test-Path -LiteralPath (Join-Path (Join-Path $printRoot '_Bezig') $info.job)) { $new = 'printing' }
    elseif ($info.jobAt -and ((Get-Date) - $info.jobAt).TotalSeconds -gt 240) { $new = 'printfail' }
    if ($new -ne $info.state) {
      $info.state = $new
      $changed = $true
      if ($new -eq 'printed' -or $new -eq 'printfail') { Write-Log "Printopdracht: $new ($($info.ext))"; $info.job = '' }
    }
  }
  if ($changed -and $script:panelMode -eq 'downloads') { Build-Panel; Show-Panel }
}

# ---------------------------------------------------------------- naar de kiosk (voor meer opties)
# Alle aangevinkte bestanden gaan achter elkaar naar de kiosk-server; pas daarna komt
# de kiosk een keer naar voren. Bij een bestand opent de kiosk "Controleer je print".
function Send-Selected {
  if ($script:sending -or [FdpNet]::UploadBusy) { return }
  $script:queue.Clear()
  foreach ($item in (Get-Selected)) { if (Test-Path -LiteralPath $item.Key) { $script:queue.Add([string]$item.Key) } }
  if ($script:queue.Count -eq 0) { return }
  $script:sentCount = 0
  $script:queueTotal = $script:queue.Count
  Send-Next
}

function Send-Next {
  if ($script:queue.Count -eq 0) { return }
  $path = $script:queue[0]
  $script:queue.RemoveAt(0)
  $info = $script:known[$path]
  if (-not $info -or -not (Test-Path -LiteralPath $path)) { if ($script:queue.Count -gt 0) { Send-Next } else { Finish-Queue }; return }
  $script:sending = $path
  $open = if ($script:queueTotal -eq 1) { '1' } else { '0' }
  [FdpNet]::Upload("$server/kiosk-agent/upload/$station", $printerKey, $info.name, $path, $open)
  Set-Note 'Bestanden gaan naar de kiosk...' $false
  if ($script:panelMode -eq 'downloads') { Build-Panel; Show-Panel }
  Write-Log "Versturen naar de kiosk ($($info.ext), $([math]::Round((Get-Item -LiteralPath $path).Length / 1KB)) kB)"
}

function Finish-Send {
  $path = $script:sending
  $script:sending = ''
  $info = $script:known[$path]
  if ([FdpNet]::UploadError) {
    if ($info) { $info.state = 'error' }
    Write-Log ('Versturen mislukt: ' + [FdpNet]::UploadError)
    $script:queue.Clear()
    Set-Note 'Versturen lukte niet. Probeer opnieuw of vraag het personeel.' $true
    if ($script:panelMode -eq 'downloads') { Build-Panel; Show-Panel }
    return
  }
  if ($info) { $info.state = 'sent'; $info.selected = $false }
  $script:sentCount++
  if ($script:queue.Count -gt 0) { Send-Next } else { Finish-Queue }
}

function Finish-Queue {
  Write-Log "Verstuurd ($($script:sentCount)); kiosk naar voren"
  Set-Note '' $false
  if ($script:sentCount -gt 0) {
    Hide-Panel
    $bar.Hide()
    Go-Kiosk
  }
}

# ---------------------------------------------------------------- downloads zoeken
function Test-FileReady([string]$path) {
  try { $s = [System.IO.File]::Open($path, 'Open', 'Read', 'None'); $s.Close(); return $true } catch { return $false }
}

$script:scanError = ''
function Scan-Downloads([bool]$outside) {
  if (-not (Test-Path -LiteralPath $inbox)) { return }
  $seen = @{}
  $added = 0
  foreach ($file in @(Get-ChildItem -LiteralPath $inbox -File -ErrorAction SilentlyContinue)) {
    $ext = $file.Extension.ToLowerInvariant()
    if ($file.Name -like 'FDP*__*' -or $ext -eq '.crdownload' -or $ext -eq '.tmp' -or $file.Name -like '~*' -or $file.Length -eq 0) { continue }
    $seen[$file.FullName] = $true
    if ($script:known.ContainsKey($file.FullName)) { continue }
    if (-not (Test-FileReady $file.FullName)) { continue }
    $state = if ($printable -contains $ext) { 'new' } else { 'nope' }
    # Nieuw en te printen: meteen aangevinkt, zodat Printen direct kan.
    $script:known[$file.FullName] = @{ name = $file.Name; ext = $ext; added = Get-Date; state = $state; selected = ($state -eq 'new'); direct = ($directTypes -contains $ext); prints = 0; job = ''; jobAt = $null }
    Write-Log "Download gezien ($ext)"
    if ($state -eq 'new') { $added++ }
  }
  # Gewist (einde sessie): ook uit de lijst.
  foreach ($key in @($script:known.Keys)) {
    if (-not $seen.ContainsKey($key)) { $script:known.Remove($key) }
  }
  $count = $script:known.Count
  $barDownloads.Text = if ($count -gt 0) { 'Downloads' + [Environment]::NewLine + "($count)" } else { 'Downloads' }
  $barDownloads.BackColor = if ($count -gt 0) { $white } else { $ink }
  $barDownloads.ForeColor = if ($count -gt 0) { $black } else { $white }
  if ($count -eq 0) { $script:firstShown = $false }
  if ($added -gt 0) {
    Set-Note '' $false
    if ($script:panelMode -eq 'downloads') { Build-Panel; Show-Panel }
    elseif ($outside -and -not $script:firstShown -and -not $script:barCompact) {
      # De eerste download van de sessie: het venster een keer zelf openen, zodat de klant
      # ziet waar zijn bestand staat. Daarna alleen de teller op de knop; geen onderbreking meer.
      $script:firstShown = $true
      Open-Downloads
      Write-Log 'Downloads geopend (eerste download)'
    }
  }
}

# Signaal van de kioskpagina: "[venster:<site>]" in de titel van het kioskvenster.
# Bekend venster van die site -> naar voren. Anders: het eerstvolgende nieuwe venster
# hoort bij die site.
$script:sites = @{}
$script:signalSeen = ''
$script:sitePending = ''
$script:sitePendingTick = 0
function Watch-Signal {
  $k = Find-KioskWindow
  if ($k -eq [IntPtr]::Zero) { return }
  $m = [regex]::Match([FdpWin]::Title($k), '\[venster:([a-z0-9]+)\]')
  if (-not $m.Success) { $script:signalSeen = ''; return }
  $key = $m.Groups[1].Value
  if ($script:signalSeen -eq $key) { return }
  $script:signalSeen = $key
  $known = $script:sites[$key]
  if ($known -and [FdpWin]::IsWindow([IntPtr][int64]$known)) {
    $script:sitePending = ''
    if ([FdpWin]::GetForegroundWindow() -ne [IntPtr][int64]$known) {
      [FdpWin]::FrontHard([IntPtr][int64]$known)
      Write-Log "Venster naar voren: $key"
    }
  } else {
    $script:sites.Remove($key)
    $script:sitePending = $key
    $script:sitePendingTick = $script:tick
  }
}

function Place-Bar {
  if ($script:barPos) { return }
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bar.Location = New-Object System.Drawing.Point(($screen.Right - $bar.Width - 12), ($screen.Top + [int](($screen.Height - $bar.Height) / 2)))
}

function Place-Button([IntPtr]$hWnd) {
  if ($script:formPos) { return }
  $screen = [System.Windows.Forms.Screen]::FromHandle($hWnd)
  $area = $screen.Bounds
  $x = $area.Left + [int](($area.Width - $form.Width) / 2)
  $y = $area.Bottom - $form.Height - 28
  $form.Location = New-Object System.Drawing.Point($x, $y)
}

# Na de sessie: alles terug op de vaste plek en in de gewone stand.
function Reset-Layout {
  if (-not $script:barPos -and -not $script:formPos -and -not $script:barCompact) { return }
  $script:barPos = $null
  $script:formPos = $null
  $script:barCompact = $false
  Set-BarLayout
}

# ---------------------------------------------------------------- de klok
$statusUrl = if ($server -and $station) { "$server/station/status/$station" } else { '' }
if ($statusUrl) { [FdpNet]::FetchStatus($statusUrl) }

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 400
$timer.Add_Tick({
  try {
    $script:tick++
    if ($script:trash.Count -gt 0 -and -not $script:dragDown) {
      foreach ($old in @($script:trash)) { try { $old.Dispose() } catch { } }
      $script:trash.Clear()
    }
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
        if ([string]$data.status -eq 'idle' -and -not $script:dragDown) { Reset-Layout; $script:sites = @{}; $script:sitePending = ''; $script:optColor = 'ZW'; $script:optSides = 'Enkelzijdig'; $script:optCopies = 1 }
      } catch { }
    }
    if ($script:sending -and [FdpNet]::UploadDone) { Finish-Send }
    if ($script:dragDown) {
      # Muisknop losgelaten zonder dat het venster dat merkte? Dan is het slepen voorbij.
      if ([System.Windows.Forms.Control]::MouseButtons -ne [System.Windows.Forms.MouseButtons]::Left) { $script:dragDown = $false; $script:dragMoved = $false }
      else { return }
    }
    if ($script:enabled -and ($script:tick % 2) -eq 1) { try { Update-Jobs } catch { } }

    $hWnd = [FdpWin]::GetForegroundWindow()
    $ours = ($hWnd -eq $form.Handle -or $hWnd -eq $bar.Handle -or $hWnd -eq $panel.Handle)
    if ($hWnd -eq [IntPtr]::Zero -or $ours) { return }
    $title = [FdpWin]::Title($hWnd)
    $isBrowser = Test-Browser $hWnd
    $isKiosk = ($title -like "*$KioskTitle*")
    $outside = ($isBrowser -and -not $isKiosk -and $title -ne '')

    if (-not $script:enabled) {
      if ($bar.Visible) { $bar.Hide() }
      Hide-Panel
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
    try { Watch-Signal } catch { }
    if ($outside -and $script:sitePending) {
      if (($script:tick - $script:sitePendingTick) -gt 50) { $script:sitePending = '' }
      elseif (-not ($script:sites.Values -contains [int64]$hWnd)) {
        $script:sites[$script:sitePending] = [int64]$hWnd
        Write-Log ("Nieuw venster: " + $script:sitePending)
        $script:sitePending = ''
      }
    }
    if (($script:tick % 2) -eq 0) {
      try { Scan-Downloads $outside } catch {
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
    }
  } catch {
    Write-Log ("Fout: " + $_.Exception.Message)
  }
})

$policyDir = ''
try { $policyDir = [string](Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Google\Chrome' -ErrorAction Stop).DownloadDirectory } catch { }
Write-Log "Terugknop gestart (kiosktitel: $KioskTitle, station: $station, downloads: $inbox, printmap: $printRoot, printersleutel: $(if ($printerKey) { 'ja' } else { 'nee' }), Chrome-downloadmap: $(if ($policyDir) { $policyDir } else { 'NIET INGESTELD' }))"
$timer.Start()
[System.Windows.Forms.Application]::Run((New-Object System.Windows.Forms.ApplicationContext))
