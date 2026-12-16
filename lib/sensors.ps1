param(
  [ValidateSet('static', 'runtime')]
  [string]$Mode = 'runtime'
)

$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
try {
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
  $OutputEncoding = [Console]::OutputEncoding
}
catch { }

function To-NumberOrNull($value) {
  if ($null -eq $value) { return $null }
  try {
    $n = [double]$value
    if ([double]::IsNaN($n) -or [double]::IsInfinity($n)) { return $null }
    return $n
  }
  catch { return $null }
}

function Get-SensorBundle {
  $result = [ordered]@{}

  # LibreHardwareMonitor exposes a WMI namespace when "Options > WMI provider" is
  # enabled. Some builds expose it whenever its web server / Windows service is on.
  foreach ($ns in @('root/LibreHardwareMonitor', 'root/OpenHardwareMonitor')) {
    try {
      # Temperature channels and package power are the only sensor groups PULSE
      # renders. Filtering at the WMI layer keeps the 8-second poll light.
      $sensors = @(Get-CimInstance -Namespace $ns -ClassName Sensor -Filter "SensorType='Temperature' OR SensorType='Power'" -ErrorAction Stop)
      if ($sensors.Count -gt 0) {
        $result.lhm = @($sensors | ForEach-Object {
          [ordered]@{
            name = [string]$_.Name
            type = [string]$_.SensorType
            value = To-NumberOrNull $_.Value
            parent = [string]$_.Parent
            identifier = [string]$_.Identifier
          }
        })
        break
      }
    }
    catch { }
  }

  # ACPI thermal zone. On most desktops this is a chassis/board sensor, not the
  # CPU package. It is deliberately kept separate from the CPU package reading.
  $zones = @()
  try {
    $zones = @(Get-CimInstance -Namespace 'root/WMI' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop)
  }
  catch {
    try {
      $zones = @(Get-CimInstance -Namespace 'root/WMI' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue)
    }
    catch { }
  }
  if ($zones.Count -gt 0) {
    $result.acpi = @($zones | ForEach-Object {
      [ordered]@{
        name = [string]$_.InstanceName
        celsius = To-NumberOrNull (($_.CurrentTemperature / 10.0) - 273.15)
      }
    })
  }

  return $result
}

if ($Mode -eq 'static') {
  $cs = Get-CimInstance -ClassName Win32_ComputerSystem
  $os = Get-CimInstance -ClassName Win32_OperatingSystem
  $cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
  $board = Get-CimInstance -ClassName Win32_BaseBoard | Select-Object -First 1
  $bios = Get-CimInstance -ClassName Win32_BIOS | Select-Object -First 1
  $modules = @(Get-CimInstance -ClassName Win32_PhysicalMemory)
  $adapters = @()
  try {
    $adapters = @(Get-NetAdapter -Physical -ErrorAction Stop | Where-Object Status -eq 'Up' | ForEach-Object {
      $ipv4 = @(Get-NetIPAddress -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
        Select-Object -ExpandProperty IPAddress)
      [ordered]@{
        name = [string]$_.Name
        description = [string]$_.InterfaceDescription
        linkSpeed = To-NumberOrNull $_.LinkSpeed
        mac = [string]$_.MacAddress
        ipv4 = if ($ipv4.Count -gt 0) { [string]$ipv4[0] } else { $null }
      }
    })
  }
  catch { }

  $memoryType = 'Unknown'
  if ($modules.Count -gt 0) {
    switch ([int]$modules[0].SMBIOSMemoryType) {
      20 { $memoryType = 'DDR' }
      21 { $memoryType = 'DDR2' }
      24 { $memoryType = 'DDR3' }
      26 { $memoryType = 'DDR4' }
      34 { $memoryType = 'DDR5' }
    }
  }

  [ordered]@{
    ok = $true
    hostname = [string]$env:COMPUTERNAME
    os = [string]$os.Caption
    osVersion = [string]$os.Version
    osBuild = [string]$os.BuildNumber
    bootTime = if ($os.LastBootUpTime) { ([datetime]$os.LastBootUpTime).ToUniversalTime().ToString('o') } else { $null }
    cpu = [ordered]@{
      brand = ([string]$cpu.Name).Trim()
      cores = [int]$cpu.NumberOfCores
      threads = [int]$cpu.NumberOfLogicalProcessors
      baseClockMhz = [int]$cpu.MaxClockSpeed
      socket = [string]$cpu.SocketDesignation
    }
    board = [ordered]@{
      manufacturer = ([string]$board.Manufacturer).Trim()
      product = ([string]$board.Product).Trim()
      bios = ([string]$bios.SMBIOSBIOSVersion).Trim()
    }
    memory = [ordered]@{
      totalBytes = To-NumberOrNull $cs.TotalPhysicalMemory
      type = $memoryType
      speed = if ($modules.Count -gt 0) { [int]$modules[0].ConfiguredClockSpeed } else { 0 }
      modules = @($modules | ForEach-Object {
        [ordered]@{
          bank = [string]$_.BankLabel
          manufacturer = ([string]$_.Manufacturer).Trim()
          capacity = To-NumberOrNull $_.Capacity
          speed = [int]$_.ConfiguredClockSpeed
        }
      })
    }
    adapters = $adapters
    collectedAt = (Get-Date).ToUniversalTime().ToString('o')
  } | ConvertTo-Json -Depth 8 -Compress
  exit 0
}

# ------------------------------- runtime -----------------------------------

$cpuPerf = Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ProcessorInformation -Filter "Name='_Total'"
$os = Get-CimInstance -ClassName Win32_OperatingSystem
$memPerf = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfOS_Memory

$netRaw = @(Get-CimInstance -ClassName Win32_PerfFormattedData_Tcpip_NetworkInterface |
  Where-Object {
    $_.Name -notmatch 'Loopback|Pseudo-Interface|Teredo|isatap|Bluetooth|vEthernet|WAN Miniport'
  })
$net = @($netRaw | ForEach-Object {
  [ordered]@{
    name = [string]$_.Name
    rxBytesPerSec = To-NumberOrNull $_.BytesReceivedPersec
    txBytesPerSec = To-NumberOrNull $_.BytesSentPersec
    bandwidth = To-NumberOrNull $_.CurrentBandwidth
  }
})

$diskPerf = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
$volumes = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' | Where-Object { $_.Size -gt 0 } |
  ForEach-Object {
    [ordered]@{
      letter = [string]$_.DeviceID
      label = [string]$_.VolumeName
      fileSystem = [string]$_.FileSystem
      total = To-NumberOrNull $_.Size
      free = To-NumberOrNull $_.FreeSpace
    }
  })

$processes = @(Get-CimInstance -ClassName Win32_PerfFormattedData_PerfProc_Process |
  Where-Object { $_.Name -notmatch '^_Total$|^Idle$' -and [int]$_.IDProcess -gt 4 } |
  ForEach-Object {
    [ordered]@{
      name = [string]$_.Name
      pid = [int]$_.IDProcess
      cpu = To-NumberOrNull $_.PercentProcessorTime
      workingSet = To-NumberOrNull $_.WorkingSetPrivate
    }
  })

$sensorBundle = Get-SensorBundle

[ordered]@{
  ok = $true
  collectedAt = (Get-Date).ToUniversalTime().ToString('o')
  cpu = [ordered]@{
    percentProcessorPerformance = To-NumberOrNull $cpuPerf.PercentProcessorPerformance
    processorFrequencyMhz = To-NumberOrNull $cpuPerf.ProcessorFrequency
  }
  pageFile = [ordered]@{
    totalBytes = To-NumberOrNull ($os.TotalVirtualMemorySize * 1KB)
    freeBytes = To-NumberOrNull ($os.FreeVirtualMemory * 1KB)
  }
  memory = [ordered]@{
    availableBytes = To-NumberOrNull $memPerf.AvailableBytes
    committedBytes = To-NumberOrNull $memPerf.CommittedBytes
    commitLimitBytes = To-NumberOrNull $memPerf.CommitLimit
    cacheBytes = To-NumberOrNull $memPerf.CacheBytes
    pagesPerSec = To-NumberOrNull $memPerf.PagesPerSec
  }
  network = $net
  disk = [ordered]@{
    readBytesPerSec = To-NumberOrNull $diskPerf.DiskReadBytesPersec
    writeBytesPerSec = To-NumberOrNull $diskPerf.DiskWriteBytesPersec
    busyPercent = To-NumberOrNull $diskPerf.PercentDiskTime
  }
  volumes = $volumes
  processes = $processes
  sensors = $sensorBundle
} | ConvertTo-Json -Depth 7 -Compress
