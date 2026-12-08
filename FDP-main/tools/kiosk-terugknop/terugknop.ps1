# FD Printing Center - knop "Terug naar de kiosk"
#
# In Chrome-kioskmodus opent een mailknop (Gmail, Hotmail, ...) een schermvullend
# venster zonder knoppen. Dit script zet dan onderin het scherm een grote knop
# "Terug naar de kiosk". Een tik sluit dat venster; de kiosk staat er nog achter.
#
# - De knop verschijnt alleen als een ANDER Chrome-venster dan de kiosk vooraan staat.
#   De kiosk herkennen we aan de venstertitel (standaard "FD Printing Center").
# - De knop neemt de focus niet over: typen in Gmail gaat gewoon door.
# - Er draait maar een exemplaar tegelijk.
#
# Starten: Installeren-terugknop.bat (zet het in Opstarten). Log: C:\kiosk\terugknop-log.txt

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

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$refs = @([System.Windows.Forms.Form].Assembly.Location, [System.Drawing.Point].Assembly.Location)
Add-Type -ReferencedAssemblies $refs -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class FdpWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  // Ctrl+W: sluit het actieve tabblad (in kioskmodus opent Gmail soms als tabblad
  // in hetzelfde venster; dan mag niet het hele venster dicht).
  public static void CtrlW() {
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
  }
  [DllImport("gdi32.dll")] public static extern IntPtr CreateRoundRectRgn(int x1, int y1, int x2, int y2, int w, int h);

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

$WM_CLOSE = 0x0010
$ownPid = $PID

$form = New-Object FdpBackForm
$form.FormBorderStyle = 'None'
$form.ShowInTaskbar = $false
$form.TopMost = $true
$form.StartPosition = 'Manual'
$form.BackColor = [System.Drawing.Color]::FromArgb(24, 24, 27)
$form.Size = New-Object System.Drawing.Size(460, 88)
$form.Region = [System.Drawing.Region]::FromHrgn([FdpWin]::CreateRoundRectRgn(0, 0, 461, 89, 44, 44))

$button = New-Object System.Windows.Forms.Button
$button.Dock = 'Fill'
$button.FlatStyle = 'Flat'
$button.FlatAppearance.BorderSize = 0
$button.FlatAppearance.MouseDownBackColor = [System.Drawing.Color]::FromArgb(21, 128, 61)
$button.FlatAppearance.MouseOverBackColor = [System.Drawing.Color]::FromArgb(39, 39, 42)
$button.BackColor = [System.Drawing.Color]::FromArgb(24, 24, 27)
$button.ForeColor = [System.Drawing.Color]::White
$button.Font = New-Object System.Drawing.Font('Segoe UI', 20, [System.Drawing.FontStyle]::Bold)
$button.Text = [char]0x2190 + '  ' + $Label
$button.Cursor = [System.Windows.Forms.Cursors]::Hand
$button.TabStop = $false
$form.Controls.Add($button)

$script:target = [IntPtr]::Zero

function Get-ProcessName([IntPtr]$hWnd) {
  try {
    $procId = [FdpWin]::ProcessId($hWnd)
    if ($procId -eq 0 -or $procId -eq $ownPid) { return '' }
    return (Get-Process -Id $procId -ErrorAction Stop).ProcessName.ToLowerInvariant()
  } catch { return '' }
}

function Place-Button([IntPtr]$hWnd) {
  $screen = [System.Windows.Forms.Screen]::FromHandle($hWnd)
  $area = $screen.Bounds
  $x = $area.Left + [int](($area.Width - $form.Width) / 2)
  $y = $area.Bottom - $form.Height - 28
  $form.Location = New-Object System.Drawing.Point($x, $y)
}

$button.Add_Click({
  $hWnd = $script:target
  if ($hWnd -ne [IntPtr]::Zero -and [FdpWin]::IsWindow($hWnd)) {
    $title = [FdpWin]::Title($hWnd)
    # Nooit het kioskvenster zelf sluiten.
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

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 400
$timer.Add_Tick({
  try {
    $hWnd = [FdpWin]::GetForegroundWindow()
    if ($hWnd -eq [IntPtr]::Zero -or $hWnd -eq $form.Handle) { return }
    $name = Get-ProcessName $hWnd
    $title = [FdpWin]::Title($hWnd)
    $isBrowser = ($name -eq 'chrome' -or $name -eq 'msedge')
    $isKiosk = ($title -like "*$KioskTitle*")
    if ($isBrowser -and -not $isKiosk -and $title -ne '') {
      $script:target = $hWnd
      Place-Button $hWnd
      if (-not $form.Visible) { $form.Show() }
      $form.TopMost = $true
    } elseif ($form.Visible) {
      $script:target = [IntPtr]::Zero
      $form.Hide()
    }
  } catch {
    Write-Log ("Fout: " + $_.Exception.Message)
  }
})

Write-Log "Terugknop gestart (kiosktitel: $KioskTitle)"
$timer.Start()
[System.Windows.Forms.Application]::Run((New-Object System.Windows.Forms.ApplicationContext))
