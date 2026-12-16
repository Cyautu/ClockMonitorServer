[CmdletBinding()]
param(
  [int]$Port = 8787
)

$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $Root '.pulse-monitor.pid'
$stopped = $false

if (Test-Path -LiteralPath $PidFile) {
  $processId = [int](Get-Content -LiteralPath $PidFile -Raw)
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue
  $looksLikePulse = $process -and $process.Name -match '^node(\.exe)?$' -and $process.CommandLine -match 'server\.js'
  if ($looksLikePulse) {
    Stop-Process -Id $processId -Force
    Write-Host "Stopped PULSE background process (PID $processId)." -ForegroundColor Green
    $stopped = $true
  }
  else {
    Write-Host "Ignored stale PID file (PID $processId is not this PULSE server)." -ForegroundColor Yellow
  }
  Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
}

if (-not $stopped) {
  $listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  foreach ($listener in @($listeners)) {
    $processId = $listener.OwningProcess
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue
    if ($process -and $process.Name -match '^node(\.exe)?$' -and $process.CommandLine -match 'server\.js') {
      Stop-Process -Id $processId -Force
      Write-Host "Stopped PULSE server on port $Port (PID $processId)." -ForegroundColor Green
      $stopped = $true
    }
  }
}

if (-not $stopped) {
  Write-Host "No PULSE server was found running on port $Port."
}
