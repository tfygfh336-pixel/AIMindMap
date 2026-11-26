<#
  uia-probe2.ps1 —— 【tmwoeur5v】把两件事分开量：
    ① 消息泵活没活：订阅 **FocusChanged**（启动应用/切窗口就会触发，**不需要鼠标**）
    ② 选区事件派不派发：同进程再订阅 **TextSelectionChanged**
  输出（每行一个 JSON，不输出任何选中的文字）：
    {"t":"ready"} / {"t":"focus","n":N} / {"t":"sel","n":N,"len":L} / {"t":"done","focus":N,"sel":N}
#>
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$script:focusN = 0
$script:selN = 0

$focusHandler = [System.Windows.Automation.AutomationFocusChangedEventHandler]{
  param($sender, $e)
  $script:focusN++
  Write-Output ('{"t":"focus","n":' + $script:focusN + '}')
}
$selHandler = [System.Windows.Automation.AutomationEventHandler]{
  param($sender, $e)
  $script:selN++
  $len = 0
  try {
    $p = $null
    if ($sender.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$p)) {
      $tp = [System.Windows.Automation.TextPattern]$p
      $r = $tp.GetSelection()
      if ($r -and $r.Count -gt 0) { $len = ([string]$r[0].GetText(800)).Length }
    }
  } catch {}
  Write-Output ('{"t":"sel","n":' + $script:selN + ',"len":' + $len + '}')
}

try {
  [System.Windows.Automation.Automation]::AddAutomationFocusChangedEventHandler($focusHandler)
  [System.Windows.Automation.Automation]::AddAutomationEventHandler(
    [System.Windows.Automation.TextPattern]::TextSelectionChangedEvent,
    [System.Windows.Automation.AutomationElement]::RootElement,
    [System.Windows.Automation.TreeScope]::Subtree, $selHandler)
  Write-Output '{"t":"ready"}'
} catch {
  Write-Output '{"t":"err"}'
  exit 2
}

$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
Write-Output ('{"t":"done","focus":' + $script:focusN + ',"sel":' + $script:selN + '}')
