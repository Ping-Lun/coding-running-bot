# 登入 Windows 時自動在背景啟動持股助理。重複執行會先移除舊的設定。
$name = 'TwStockApp'
$script = Join-Path $PSScriptRoot 'run.ps1'
Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description '台股持股助理網站' | Out-Null
Write-Host "已設定：登入時自動啟動 $name。立即啟動請執行：Start-ScheduledTask -TaskName $name"
