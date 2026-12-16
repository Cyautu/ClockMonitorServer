# Installs PULSE's headless WMI temperature provider.
#
# The provider is a LibreHardwareMonitor-based drop-in replacement for
# OpenHardwareMonitorCLI, published by Tinnitus97:
#   https://github.com/Tinnitus97/Libre_Hardware_Monitor_checkmk
# It exposes root\OpenHardwareMonitor Sensor objects, which PULSE already reads.
# PawnIO (signed kernel driver) is required for CPU/mainboard/DIMM sensors.

[CmdletBinding()]
param(
  [string]$ZipPath = '',
  [switch]$SkipTask
)

$ErrorActionPreference = 'Stop'
$TaskName = 'PULSE Sensor Provider'
$InstallDir = Join-Path $env:ProgramData 'PULSE\Sensors'
$InstallLog = Join-Path $InstallDir 'install.log'
$ProviderUrl = 'https://github.com/Tinnitus97/Libre_Hardware_Monitor_checkmk/releases/download/v1.1.0/OpenHardwareMonitorCLI-LHM-v1.1.0.zip'
$ProviderSha256 = 'FE32F8399BC401CD72D7B223BA3C81B2DA84EB041B37E3246DAB0453EBB687C1'

function Write-Step([string]$Message) {
  Write-Host $Message
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Admin)) {
  Write-Host 'Requesting administrator rights to install the sensor provider...' -ForegroundColor Yellow
  $arguments = @(
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', "`"$PSCommandPath`""
  )
  if ($ZipPath) {
    $arguments += @('-ZipPath', "`"$ZipPath`"")
  }
  if ($SkipTask) {
    $arguments += '-SkipTask'
  }
  $elevated = Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -PassThru -Wait
  if (Test-Path -LiteralPath $InstallLog) {
    Write-Host ''
    Write-Host '--- installer log ---' -ForegroundColor DarkGray
    Get-Content -LiteralPath $InstallLog -Tail 30
  }
  exit $elevated.ExitCode
}

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
try { Start-Transcript -Path $InstallLog -Append | Out-Null } catch { }

try {
  Write-Step 'Checking PawnIO kernel driver...'
  $pawnio = Get-Service -Name 'PawnIO' -ErrorAction SilentlyContinue
  if (-not $pawnio) {
    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (-not $winget) {
      throw 'PawnIO is not installed and winget is unavailable. Install PawnIO from https://pawnio.eu first.'
    }
    Write-Step 'PawnIO is missing. Installing it with winget...'
    & $winget.Source install --id namazso.PawnIO --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) {
      throw 'PawnIO installation failed. Install it from https://pawnio.eu and run this installer again.'
    }
    $pawnio = Get-Service -Name 'PawnIO' -ErrorAction SilentlyContinue
  }
  if ($pawnio -and $pawnio.Status -ne 'Running') {
    Start-Service -Name 'PawnIO'
  }
  if (-not (Get-Service -Name 'PawnIO' -ErrorAction SilentlyContinue)) {
    throw 'The PawnIO service was not found after installation.'
  }
  # The sensor provider starts at logon; make sure the signed driver is loaded
  # before it asks for CPU/mainboard sensors.
  Set-Service -Name 'PawnIO' -StartupType Automatic
  Write-Step 'PawnIO is ready (automatic startup).'

  $archive = $ZipPath
  $downloaded = $false
  if (-not $archive -or -not (Test-Path -LiteralPath $archive)) {
    $archive = Join-Path $env:TEMP 'OpenHardwareMonitorCLI-LHM-v1.1.0.zip'
    Write-Step 'Downloading the LibreHardwareMonitor WMI provider...'
    $downloaded = $true
    Invoke-WebRequest -Uri $ProviderUrl -OutFile $archive -UseBasicParsing -TimeoutSec 180
  }

  $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
  if ($hash -ne $ProviderSha256) {
    throw "Provider archive checksum mismatch. Expected $ProviderSha256, got $hash."
  }
  Write-Step 'Provider archive checksum verified.'

  $extractDir = Join-Path $env:TEMP ('PULSE-sensor-provider-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
  Expand-Archive -LiteralPath $archive -DestinationPath $extractDir -Force
  $exeSource = Join-Path $extractDir 'OpenHardwareMonitorCLI.exe'
  $libSource = Join-Path $extractDir 'OpenHardwareMonitorLib.dll'
  if (-not (Test-Path -LiteralPath $exeSource) -or -not (Test-Path -LiteralPath $libSource)) {
    throw 'The provider archive does not contain the expected executable and library.'
  }

  Write-Step 'Stopping any previous provider instance...'
  Get-Process -Name 'OpenHardwareMonitorCLI' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  if (-not $SkipTask) {
    $existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existingTask) {
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
  }

  Copy-Item -LiteralPath $exeSource -Destination (Join-Path $InstallDir 'OpenHardwareMonitorCLI.exe') -Force
  Copy-Item -LiteralPath $libSource -Destination (Join-Path $InstallDir 'OpenHardwareMonitorLib.dll') -Force
  foreach ($extra in @('LICENSE', 'README.md', 'BUILD-INFO.txt')) {
    $source = Join-Path $extractDir $extra
    if (Test-Path -LiteralPath $source) {
      Copy-Item -LiteralPath $source -Destination (Join-Path $InstallDir $extra) -Force
    }
  }

  # A tiny hidden launcher. The provider is a console process, but WScript can
  # start it with a hidden window while preserving the elevated task token.
  $vbsPath = Join-Path $InstallDir 'start-provider.vbs'
  $exePath = Join-Path $InstallDir 'OpenHardwareMonitorCLI.exe'
  $providerArgs = '--enable=cpu,gpu,memory,motherboard,controller,storage --interval=1000 --log=provider.log'
  $vbs = @(
    'Set shell = CreateObject("WScript.Shell")',
    ('shell.Run Chr(34) & "' + $exePath.Replace('"', '""') + '" & Chr(34) & " ' + $providerArgs + '", 0, False')
  )
  Set-Content -LiteralPath $vbsPath -Value $vbs -Encoding ASCII

  if (-not $SkipTask) {
    Write-Step 'Registering logon task with highest privileges...'
    $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbsPath`"" -WorkingDirectory $InstallDir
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
      -RunLevel Highest
    Register-ScheduledTask `
      -TaskName $TaskName `
      -Action $action `
      -Trigger $trigger `
      -Settings $settings `
      -Principal $principal `
      -Description 'PULSE headless LibreHardwareMonitor WMI temperature provider (elevated, hidden).' `
      -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName
  }
  else {
    Write-Step 'Starting provider directly (task creation skipped)...'
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbsPath`"" -WorkingDirectory $InstallDir -WindowStyle Hidden
  }

  Write-Step 'Waiting for WMI sensors...'
  $cpuPackage = $null
  $sensorCount = 0
  for ($i = 0; $i -lt 20; $i += 1) {
    Start-Sleep -Seconds 1
    $sensors = @(Get-CimInstance -Namespace 'root/OpenHardwareMonitor' -ClassName Sensor -ErrorAction SilentlyContinue)
    $sensorCount = $sensors.Count
    $cpuPackage = $sensors | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -eq 'CPU Package' } | Select-Object -First 1
    if ($sensorCount -gt 0 -and $cpuPackage) { break }
  }

  if ($sensorCount -eq 0) {
    throw 'The provider was started, but the WMI namespace did not publish sensors. Check the provider log in the install directory.'
  }

  $temp = if ($cpuPackage) { [math]::Round([double]$cpuPackage.Value) } else { $null }
  Write-Host "Installed: $InstallDir"
  Write-Host "WMI sensors: $sensorCount"
  Write-Host "CPU temperature: $(if ($null -ne $temp) { "$temp °C" } else { 'not exposed' })"
  Write-Host "Scheduled task: $(if ($SkipTask) { 'not created' } else { $TaskName })"
  Write-Host 'The PULSE dashboard will pick up the new temperature channels on its next sensor cycle.'
}
finally {
  if ($extractDir -and (Test-Path -LiteralPath $extractDir)) {
    Remove-Item -LiteralPath $extractDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  try { Stop-Transcript | Out-Null } catch { }
}
