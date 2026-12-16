# Allows the PULSE dashboard TCP port through Windows Firewall for the local
# subnet only. The script requests elevation itself when needed.

[CmdletBinding()]
param(
  [int]$Port = 8787
)

$ErrorActionPreference = 'Stop'
$ruleName = "PULSE Monitor (TCP $Port)"

$currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($currentIdentity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Requesting administrator rights to add the firewall rule...' -ForegroundColor Yellow
  $arguments = @(
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', "`"$PSCommandPath`"",
    '-Port', [string]$Port
  )
  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -Wait
  $created = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
  if ($created) {
    Write-Host "Firewall rule enabled: $ruleName (TCP $Port, local subnet only)" -ForegroundColor Green
  }
  else {
    Write-Host 'The firewall rule was not created. Run this script from an elevated terminal.' -ForegroundColor Yellow
  }
  exit $LASTEXITCODE
}

$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existing) {
  Set-NetFirewallRule -DisplayName $ruleName -Enabled True -Profile Any -Action Allow
  Write-Host "Firewall rule already present and enabled: $ruleName" -ForegroundColor Green
}
else {
  New-NetFirewallRule `
    -DisplayName $ruleName `
    -Description 'PULSE system telemetry dashboard, reachable from the local network only.' `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort $Port `
    -Profile Any `
    -RemoteAddress LocalSubnet | Out-Null
  Write-Host "Created inbound firewall rule: $ruleName (TCP $Port, local subnet only)" -ForegroundColor Green
}

Write-Host "LAN clients can now reach this computer on TCP port $Port."
Write-Host "Note: the dashboard has no login page. Keep it inside a trusted LAN."
