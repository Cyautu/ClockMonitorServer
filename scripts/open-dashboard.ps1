# Opens the dashboard in a 2310 × 1080 Chromium app window.

[CmdletBinding()]
param(
  [int]$Port = 8787,
  [string]$HostName = '127.0.0.1'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Url = "http://${HostName}:$Port"

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $listener) {
  Write-Host 'PULSE is not running. Starting it in the background...'
  $node = Get-Command node -ErrorAction Stop
  & $node.Source (Join-Path $Root 'scripts\start-background.js')
  Start-Sleep -Milliseconds 800
}

$browserCandidates = @(
  'C:\Program Files\Google\Chrome\Application\chrome.exe',
  'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
)

$browser = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $browser) {
  Write-Host 'Chrome/Edge was not found. Opening the dashboard in the default browser.' -ForegroundColor Yellow
  Start-Process $Url
  exit 0
}

$kioskProfile = Join-Path $env:TEMP 'pulse-monitor-kiosk'
$arguments = @(
  "--app=$Url",
  '--window-size=2310,1080',
  '--window-position=0,0',
  '--no-first-run',
  '--no-default-browser-check',
  "--user-data-dir=`"$kioskProfile`""
)

Write-Host "Opening PULSE in a 2310 × 1080 app window: $Url"
Start-Process -FilePath $browser -ArgumentList $arguments
