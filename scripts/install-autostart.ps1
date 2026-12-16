# Registers a per-user scheduled task that starts PULSE at sign-in.
# This does not install a Windows service and does not require elevation.

[CmdletBinding()]
param(
  [int]$Port = 8787
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = 'PULSE System Monitor'
$Manager = Join-Path $PSScriptRoot 'start-background.js'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue

if (-not (Test-Path -LiteralPath $Manager)) {
  throw "Missing script: $Manager"
}
if (-not $nodeCommand) {
  throw 'Node.js was not found on PATH. Install Node.js 20 or newer first.'
}

$nodePath = $nodeCommand.Source.Replace("'", "''")
$managerPath = $Manager.Replace("'", "''")
$innerCommand = "`$env:PORT = '$([int]$Port)'; & '$nodePath' '$managerPath'"
$encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($innerCommand))

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoLogo -NoProfile -WindowStyle Hidden -EncodedCommand $encodedCommand" `
  -WorkingDirectory $Root

$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
  -UserId "$env:USERDOMAIN\$env:USERNAME" `
  -LogonType Interactive `
  -RunLevel Limited

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Principal $principal `
  -Description 'Starts the PULSE telemetry dashboard server in the background at sign-in.' `
  -Force | Out-Null

Write-Host "Autostart enabled: '$TaskName'" -ForegroundColor Green
Write-Host "Dashboard (local): http://127.0.0.1:$Port"
Write-Host 'LAN clients can use this computer IPv4 address on the same port.'
Write-Host 'The task starts the server in the current user session each time you sign in.'
