# Removes the PULSE WMI sensor provider and its logon task.
# PawnIO is kept by default because other monitoring/fan-control tools may use it.
# Use -RemovePawnIO to uninstall it as well.

[CmdletBinding()]
param(
  [switch]$RemovePawnIO
)

$ErrorActionPreference = 'Stop'
$TaskName = 'PULSE Sensor Provider'
$InstallDir = Join-Path $env:ProgramData 'PULSE\Sensors'
$InstallLog = Join-Path $InstallDir 'uninstall.log'

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Admin)) {
  Write-Host 'Requesting administrator rights to remove the sensor provider...' -ForegroundColor Yellow
  $arguments = @(
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', "`"$PSCommandPath`""
  )
  if ($RemovePawnIO) { $arguments += '-RemovePawnIO' }
  $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -PassThru -Wait
  if (Test-Path -LiteralPath $InstallLog) {
    Write-Host ''
    Write-Host '--- uninstaller log ---' -ForegroundColor DarkGray
    Get-Content -LiteralPath $InstallLog -Tail 20
  }
  exit $elevated.ExitCode
}

try { Start-Transcript -Path $InstallLog -Append | Out-Null } catch { }
try {
  Write-Host 'Stopping PULSE sensor provider...'
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($task) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task: $TaskName"
  }

  Get-CimInstance Win32_Process -Filter "Name='OpenHardwareMonitorCLI.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  if (Test-Path -LiteralPath $InstallDir) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
    Write-Host "Removed install directory: $InstallDir"
  }

  if ($RemovePawnIO) {
    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
    if ($winget) {
      & $winget.Source uninstall --id namazso.PawnIO --exact --silent --accept-source-agreements --disable-interactivity
      Write-Host 'PawnIO uninstall requested.'
    }
    else {
      Write-Host 'PawnIO left installed (winget not found).' -ForegroundColor Yellow
    }
  }
  else {
    Write-Host 'PawnIO left installed. Use -RemovePawnIO to remove the driver too.'
  }
}
finally {
  try { Stop-Transcript | Out-Null } catch { }
}
