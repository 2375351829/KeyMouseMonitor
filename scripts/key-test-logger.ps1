param([string]$LogPath = 'key-test.log')

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = 'KMM Key Test'
$form.Width = 360
$form.Height = 180
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.KeyPreview = $true

$label = New-Object System.Windows.Forms.Label
$label.Text = '请保持此窗口在前台，等待自动注入 CapsLock'
$label.AutoSize = $true
$label.Left = 20
$label.Top = 30
$form.Controls.Add($label)

$form.add_KeyDown({
  param($sender, $eventArgs)
  Add-Content -Path $LogPath -Value ("KeyDown " + [int]$eventArgs.KeyCode)
})
$form.add_KeyUp({
  param($sender, $eventArgs)
  Add-Content -Path $LogPath -Value ("KeyUp " + [int]$eventArgs.KeyCode)
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 180000
$timer.add_Tick({ $form.Close() })
$timer.Start()

Add-Content -Path $LogPath -Value 'READY'
[System.Windows.Forms.Application]::Run($form)
