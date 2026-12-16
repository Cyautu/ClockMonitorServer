[CmdletBinding()]
param()

$ErrorActionPreference = 'SilentlyContinue'
$TaskName = 'PULSE System Monitor'

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Autostart disabled: '$TaskName'" -ForegroundColor Green
}
else {
  Write-Host "The scheduled task '$TaskName' is not installed."
}
