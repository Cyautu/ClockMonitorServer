'use strict';

const { EventEmitter } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SENSOR_SCRIPT = path.join(__dirname, 'sensors.ps1');

const FAST_INTERVAL = 1000;
const SLOW_INTERVAL = 8000;
const HISTORY_LIMIT = 180; // 3 minutes at 1 Hz

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function execFileAsync(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        windowsHide: true,
        timeout: options.timeout ?? 15000,
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        encoding: 'utf8',
        ...options,
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stderr = stderr;
          error.stdout = stdout;
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cleanProcessName(name) {
  return String(name || '')
    .replace(/#\d+$/, '')
    .replace(/\.exe$/i, '')
    .trim();
}

function readCpuTimes() {
  const cpus = os.cpus();
  return cpus.map((cpu) => {
    const t = cpu.times;
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    return {
      total,
      idle: t.idle,
      user: t.user + t.nice,
      system: t.sys + t.irq,
    };
  });
}

function computeCpuLoad(cpus, previous) {
  if (!previous || previous.length !== cpus.length) {
    return {
      usage: 0,
      perCore: cpus.map(() => 0),
      user: 0,
      system: 0,
      idle: 100,
    };
  }

  let totalDelta = 0;
  let idleDelta = 0;
  let userDelta = 0;
  let systemDelta = 0;
  const perCore = cpus.map((cpu, index) => {
    const deltaTotal = cpu.total - previous[index].total;
    const deltaIdle = cpu.idle - previous[index].idle;
    totalDelta += deltaTotal;
    idleDelta += deltaIdle;
    userDelta += Math.max(0, cpu.user - previous[index].user);
    systemDelta += Math.max(0, cpu.system - previous[index].system);
    if (deltaTotal <= 0) return 0;
    return clamp(((deltaTotal - deltaIdle) / deltaTotal) * 100, 0, 100);
  });

  const usage = totalDelta > 0 ? clamp(((totalDelta - idleDelta) / totalDelta) * 100, 0, 100) : 0;
  const user = totalDelta > 0 ? clamp((userDelta / totalDelta) * 100, 0, 100) : 0;
  const system = totalDelta > 0 ? clamp((systemDelta / totalDelta) * 100, 0, 100) : 0;
  return {
    usage,
    perCore,
    user,
    system,
    idle: Math.max(0, 100 - usage),
  };
}

function parseGpuOutput(stdout) {
  const lines = stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  return lines.map((line) => {
    // GPU names do not contain commas in the NVIDIA CSV output.
    const parts = line.split(',').map((part) => part.trim());
    const [
      name,
      gpuUtil,
      memoryUtil,
      temperature,
      memoryUsed,
      memoryTotal,
      powerDraw,
      powerLimit,
      fanSpeed,
      coreClock,
      memoryClock,
      pcieGen,
      pcieWidth,
    ] = parts;

    return {
      name,
      utilization: numberOrNull(gpuUtil),
      memoryUtilization: numberOrNull(memoryUtil),
      temperature: numberOrNull(temperature),
      memoryUsedMiB: numberOrNull(memoryUsed),
      memoryTotalMiB: numberOrNull(memoryTotal),
      powerW: numberOrNull(powerDraw),
      powerLimitW: numberOrNull(powerLimit),
      fanPercent: numberOrNull(fanSpeed),
      coreClockMhz: numberOrNull(coreClock),
      memoryClockMhz: numberOrNull(memoryClock),
      pcieGeneration: numberOrNull(pcieGen),
      pcieWidth: numberOrNull(pcieWidth),
    };
  });
}

class Monitor extends EventEmitter {
  constructor() {
    super();
    this.system = {
      hostname: os.hostname(),
      os: `Windows ${os.release()}`,
      osVersion: os.release(),
      osBuild: '',
      bootTime: new Date(Date.now() - os.uptime() * 1000).toISOString(),
      cpu: {
        brand: (os.cpus()[0]?.model || 'Unknown CPU').trim(),
        cores: 0,
        threads: os.cpus().length,
        baseClockMhz: 0,
        socket: '',
      },
      board: { manufacturer: '', product: '', bios: '' },
      memory: { totalBytes: os.totalmem(), type: '', speed: 0, modules: [] },
      adapters: [],
    };

    this.previousCpuTimes = readCpuTimes();
    this.cpuLoad = { usage: 0, perCore: os.cpus().map(() => 0), idle: 100 };
    this.lastSlow = null;
    this.lastGpu = null;
    this.lastGpuAt = 0;
    this.lastSlowAt = 0;
    this.slowError = null;
    this.gpuError = null;
    this.staticError = null;
    this.slowBusy = false;
    this.gpuBusy = false;
    this.history = [];
    this.session = { startedAt: Date.now(), rxBytes: 0, txBytes: 0 };
    this.sequence = 0;
    this.startedAt = Date.now();
    this.timer = null;
    this.slowTimer = null;
    this.running = false;
    this.processesCache = [];
    this.lastProcessUpdate = 0;
    this.firstTickAt = 0;
    this.lastSlowReceivedAt = 0;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.firstTickAt = Date.now();

    // Gather slow-changing hardware descriptors without blocking the live loop.
    this.loadStaticInfo().catch((error) => {
      this.staticError = error.message;
    });

    this.slowTimer = setInterval(() => this.loadSlowInfo(), SLOW_INTERVAL);

    await sleep(120);
    this.previousCpuTimes = readCpuTimes();
    await this.tick();
    this.timer = setInterval(() => this.tick(), FAST_INTERVAL);
    this.loadSlowInfo();
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    clearInterval(this.slowTimer);
    this.timer = null;
    this.slowTimer = null;
  }

  async loadStaticInfo() {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SENSOR_SCRIPT,
        '-Mode',
        'static',
      ],
      { timeout: 20000 },
    );
    const parsed = JSON.parse(stdout.trim());
    if (!parsed || parsed.ok !== true) throw new Error('Hardware probe returned no data');
    parsed.memory.totalBytes = parsed.memory.totalBytes || os.totalmem();
    this.system = parsed;
    this.emit('system', this.system);
    return parsed;
  }

  async loadSlowInfo() {
    if (this.slowBusy || !this.running) return;
    this.slowBusy = true;
    const started = Date.now();
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          SENSOR_SCRIPT,
          '-Mode',
          'runtime',
        ],
        { timeout: 20000 },
      );
      const parsed = JSON.parse(stdout.trim());
      if (!parsed || parsed.ok !== true) throw new Error('Collector returned no data');
      this.lastSlow = parsed;
      this.lastSlowAt = Date.now();
      this.lastSlowReceivedAt = Date.now();
      this.slowError = null;
      this.processesCache = this.normalizeProcesses(parsed.processes);
      if (Array.isArray(parsed.volumes) && parsed.volumes.length > 0) {
        this.volumes = parsed.volumes;
      }
      this.slowLatency = Date.now() - started;
      this.emit('slow', parsed);
    } catch (error) {
      this.slowError = error.message;
      this.slowLatency = Date.now() - started;
      if (!this.lastSlow) this.lastSlow = null;
    } finally {
      this.slowBusy = false;
    }
  }

  async sampleGpu() {
    if (this.gpuBusy) return;
    this.gpuBusy = true;
    try {
      const { stdout } = await execFileAsync(
        'nvidia-smi',
        [
          '--query-gpu=name,utilization.gpu,utilization.memory,temperature.gpu,memory.used,memory.total,power.draw,power.limit,fan.speed,clocks.current.graphics,clocks.current.memory,pcie.link.gen.current,pcie.link.width.current',
          '--format=csv,noheader,nounits',
        ],
        { timeout: 4000 },
      );
      const gpus = parseGpuOutput(stdout);
      if (gpus.length > 0) {
        this.lastGpu = gpus[0];
        this.gpuList = gpus;
        this.lastGpuAt = Date.now();
        this.gpuError = null;
      } else {
        throw new Error('nvidia-smi returned no GPU');
      }
    } catch (error) {
      this.gpuError = error.code === 'ENOENT' ? 'nvidia-smi not found' : error.message;
    } finally {
      this.gpuBusy = false;
    }
  }

  normalizeProcesses(processes) {
    if (!Array.isArray(processes)) return [];
    const threadCount = this.system?.cpu?.threads || os.cpus().length || 1;
    const grouped = new Map();

    for (const proc of processes) {
      const cpuRaw = numberOrNull(proc.cpu);
      const mem = numberOrNull(proc.workingSet);
      if (cpuRaw === null && mem === null) continue;
      const name = cleanProcessName(proc.name);
      if (!name) continue;
      const key = name.toLowerCase();
      const cpu = cpuRaw === null ? 0 : clamp(cpuRaw / threadCount, 0, 100);
      if (grouped.has(key)) {
        const item = grouped.get(key);
        item.cpu += cpu;
        item.memory += mem || 0;
        item.instances += 1;
      } else {
        grouped.set(key, {
          name,
          pid: Number(proc.pid) || 0,
          cpu,
          memory: Math.max(0, mem || 0),
          instances: 1,
        });
      }
    }

    return [...grouped.values()]
      .map((item) => ({
        ...item,
        cpu: Number(Math.min(100, item.cpu).toFixed(1)),
        memory: Math.round(item.memory),
      }))
      .sort((a, b) => b.cpu - a.cpu || b.memory - a.memory)
      .slice(0, 12);
  }

  findSensor(sensors, options) {
    if (!Array.isArray(sensors)) return null;
    const matches = sensors.filter((sensor) => {
      if (options.type && sensor.type !== options.type) return false;
      if (options.names && !options.names.some((name) => sensor.name?.toLowerCase() === name.toLowerCase())) return false;
      if (options.nameIncludes && !options.nameIncludes.some((part) => sensor.name?.toLowerCase().includes(part.toLowerCase()))) return false;
      if (options.valueNumber !== false && numberOrNull(sensor.value) === null) return false;
      return true;
    });
    if (matches.length === 0) return null;
    return matches[0];
  }

  deriveTemperatures(gpu, slow) {
    const sensors = slow?.sensors?.lhm;
    const allTemps = Array.isArray(sensors) ? sensors.filter((s) => s.type === 'Temperature' && numberOrNull(s.value) !== null) : [];

    const byParent = (needle) =>
      allTemps.filter((s) => String(s.parent || '').toLowerCase().includes(needle));
    const cpuParent = byParent('cpu');
    const storageTemps = allTemps.filter((s) => {
      const parent = String(s.parent || '').toLowerCase();
      return parent.includes('nvme') || parent.includes('ssd') || parent.includes('hdd') || parent.includes('storage');
    });
    const storageMax = storageTemps.length > 0
      ? Math.max(...storageTemps.map((s) => numberOrNull(s.value)).filter((v) => v !== null))
      : null;

    let cpuTemp = null;
    let cpuTempSource = null;
    let cpuLabel = 'CPU Package';
    const cpuPackage = this.findSensor(cpuParent, { type: 'Temperature', names: ['CPU Package'] });
    const cpuCoreMax = this.findSensor(cpuParent, { type: 'Temperature', names: ['Core Max'] });
    const cpuCoreAvg = this.findSensor(cpuParent, { type: 'Temperature', names: ['Core Average'] });
    if (cpuPackage) {
      cpuTemp = numberOrNull(cpuPackage.value);
      cpuTempSource = 'LibreHardwareMonitor WMI';
    } else if (cpuCoreMax) {
      cpuTemp = numberOrNull(cpuCoreMax.value);
      cpuTempSource = 'LibreHardwareMonitor WMI';
      cpuLabel = 'CPU Core Max';
    } else if (cpuCoreAvg) {
      cpuTemp = numberOrNull(cpuCoreAvg.value);
      cpuTempSource = 'LibreHardwareMonitor WMI';
      cpuLabel = 'CPU Core Average';
    }

    const allTemperatures = Array.isArray(sensors)
      ? sensors.filter((sensor) => sensor.type === 'Temperature' && numberOrNull(sensor.value) !== null)
      : [];
    const boardTemp =
      allTemperatures.find((sensor) => /mainboard|motherboard/i.test(String(sensor.parent || '')) && /system|temperature #1/i.test(sensor.name)) ||
      allTemperatures.find((sensor) => /lpc|nct|superio/i.test(String(sensor.parent || '')) && /^system$/i.test(sensor.name)) ||
      allTemperatures.find((sensor) => /lpc|nct|superio/i.test(String(sensor.parent || '')) && /^pch$/i.test(sensor.name)) ||
      null;

    const acpi = Array.isArray(slow?.sensors?.acpi) ? slow.sensors.acpi : [];
    const acpiTemp = acpi.find((zone) => numberOrNull(zone.celsius) !== null) || null;

    return {
      cpu: {
        value: cpuTemp,
        source: cpuTempSource,
        label: cpuLabel,
      },
      cpuMax: {
        value: cpuCoreMax ? numberOrNull(cpuCoreMax.value) : cpuTemp,
        source: cpuCoreMax ? 'LibreHardwareMonitor WMI' : cpuTempSource,
        label: 'CPU Core Max',
      },
      cpuAverage: {
        value: cpuCoreAvg ? numberOrNull(cpuCoreAvg.value) : cpuTemp,
        source: cpuCoreAvg ? 'LibreHardwareMonitor WMI' : cpuTempSource,
        label: 'CPU Core Average',
      },
      gpu: {
        value: gpu?.temperature ?? null,
        source: gpu ? 'NVML' : null,
        label: 'GPU Core',
      },
      hotspot: {
        value: gpu?.hotspot ?? null,
        source: gpu?.hotspot !== null && gpu?.hotspot !== undefined ? 'LHM WMI' : null,
        label: 'GPU Hotspot',
      },
      memoryJunction: {
        value: gpu?.memoryJunction ?? null,
        source: gpu?.memoryJunction !== null && gpu?.memoryJunction !== undefined ? 'LHM WMI' : null,
        label: 'VRAM',
      },
      storage: {
        value: storageMax,
        source: storageMax !== null ? 'LibreHardwareMonitor WMI' : null,
        label: 'NVMe / SSD Max',
      },
      board: {
        value: boardTemp ? numberOrNull(boardTemp.value) : null,
        source: boardTemp ? 'LibreHardwareMonitor WMI' : null,
        label: 'Board',
      },
      acpi: {
        value: acpiTemp ? numberOrNull(acpiTemp.celsius) : null,
        source: acpiTemp ? 'ACPI thermal zone' : null,
        label: 'ACPI zone',
      },
    };
  }

  getMemorySnapshot() {
    const total = os.totalmem();
    let available = os.freemem();
    let committed = null;
    let commitLimit = null;

    // The CIM provider exposes the Windows "available" figure, which includes
    // standby cache. When it is present prefer it over os.freemem().
    const slowMemory = this.lastSlow?.memory;
    if (slowMemory) {
      const slowAvailable = numberOrNull(slowMemory.availableBytes);
      if (slowAvailable !== null) available = slowAvailable;
      committed = numberOrNull(slowMemory.committedBytes);
      commitLimit = numberOrNull(slowMemory.commitLimitBytes);
    }

    available = clamp(available, 0, total);
    const used = Math.max(0, total - available);
    return {
      totalBytes: total,
      usedBytes: used,
      availableBytes: available,
      usagePercent: total > 0 ? (used / total) * 100 : 0,
      committedBytes: committed,
      commitLimitBytes: commitLimit,
      pageFileTotalBytes: numberOrNull(this.lastSlow?.pageFile?.totalBytes),
      pageFileFreeBytes: numberOrNull(this.lastSlow?.pageFile?.freeBytes),
      type: this.system?.memory?.type || '',
      speed: this.system?.memory?.speed || 0,
    };
  }

  getNetworkSnapshot(dtMs) {
    const adapters = Array.isArray(this.lastSlow?.network) ? this.lastSlow.network : [];
    let rx = 0;
    let tx = 0;
    let active = null;
    let activeScore = -1;

    for (const adapter of adapters) {
      const aRx = numberOrNull(adapter.rxBytesPerSec) || 0;
      const aTx = numberOrNull(adapter.txBytesPerSec) || 0;
      rx += aRx;
      tx += aTx;
      const score = aRx + aTx + (numberOrNull(adapter.bandwidth) || 0) / 1e8;
      if (score > activeScore) {
        activeScore = score;
        active = adapter;
      }
    }

    const dt = Math.max(0, dtMs) / 1000;
    this.session.rxBytes += rx * dt;
    this.session.txBytes += tx * dt;

    const staticAdapters = Array.isArray(this.system?.adapters) ? this.system.adapters : [];
    const preferred =
      staticAdapters.find((adapter) => String(adapter.name).toLowerCase() === String(active?.name || '').toLowerCase()) ||
      staticAdapters.sort((a, b) => (numberOrNull(b.linkSpeed) || 0) - (numberOrNull(a.linkSpeed) || 0))[0] ||
      null;

    return {
      rxBytesPerSec: rx,
      txBytesPerSec: tx,
      sessionRxBytes: Math.round(this.session.rxBytes),
      sessionTxBytes: Math.round(this.session.txBytes),
      adapterName: active?.name || preferred?.description || preferred?.name || '',
      linkSpeed: numberOrNull(preferred?.linkSpeed),
      bandwidth: numberOrNull(active?.bandwidth) || numberOrNull(preferred?.linkSpeed),
      adapters,
    };
  }

  buildSnapshot(now, dt) {
    const gpu = this.lastGpu;
    const slow = this.lastSlow;
    const sensors = slow?.sensors?.lhm;
    const cpuBaseClock = this.system?.cpu?.baseClockMhz || 0;
    const perf = numberOrNull(slow?.cpu?.percentProcessorPerformance);
    const currentClockMhz =
      perf !== null && cpuBaseClock > 0
        ? Math.round((cpuBaseClock * perf) / 100)
        : Math.round(
            (os.cpus().reduce((sum, cpu) => sum + (numberOrNull(cpu.speed) || 0), 0) / os.cpus().length) || 0,
          );

    const cpuPowerSensor = this.findSensor(
      Array.isArray(sensors) ? sensors.filter((s) => s.type === 'Power') : [],
      { type: 'Power', names: ['CPU Package', 'Package'] },
    );
    const cpuPowerW = cpuPowerSensor ? numberOrNull(cpuPowerSensor.value) : null;

    const memory = this.getMemorySnapshot();
    const network = this.getNetworkSnapshot(dt);
    const gpuHotspot = this.findSensor(
      Array.isArray(sensors) ? sensors.filter((s) => s.type === 'Temperature') : [],
      { type: 'Temperature', names: ['GPU Hot Spot'] },
    );
    const gpuMemoryJunction = this.findSensor(
      Array.isArray(sensors) ? sensors.filter((s) => s.type === 'Temperature') : [],
      { type: 'Temperature', names: ['GPU Memory Junction'] },
    );

    const gpuWithSensors = gpu
      ? {
          ...gpu,
          hotspot: gpuHotspot ? numberOrNull(gpuHotspot.value) : null,
          memoryJunction: gpuMemoryJunction ? numberOrNull(gpuMemoryJunction.value) : null,
        }
      : null;

    const temperatures = this.deriveTemperatures(gpuWithSensors, slow);
    const processes = this.processesCache.length > 0
      ? this.processesCache
      : Array.isArray(this.lastSlow?.processes)
        ? this.normalizeProcesses(this.lastSlow.processes)
        : [];

    const volumes = Array.isArray(slow?.volumes) ? slow.volumes : this.volumes || [];
    const formattedVolumes = volumes
      .map((volume) => {
        const total = numberOrNull(volume.total) || 0;
        const free = numberOrNull(volume.free) || 0;
        return {
          letter: volume.letter,
          label: volume.label || '',
          fileSystem: volume.fileSystem || '',
          totalBytes: total,
          freeBytes: free,
          usedBytes: Math.max(0, total - free),
          usedPercent: total > 0 ? ((total - free) / total) * 100 : 0,
        };
      })
      .sort((a, b) => b.totalBytes - a.totalBytes);

    const warnings = [];
    if (this.gpuError) warnings.push(`GPU sensor unavailable: ${this.gpuError}`);
    if (this.slowError) warnings.push(`Windows collector delayed: ${this.slowError}`);
    if (temperatures.cpu.value === null) {
      warnings.push(
        'CPU package temperature requires a ring-0 sensor provider. Install LibreHardwareMonitor + PawnIO (or run an equivalent WMI temperature provider) to populate it.',
      );
    }

    return {
      version: 1,
      timestamp: now,
      sequence: ++this.sequence,
      startedAt: this.session.startedAt,
      uptimeSec: os.uptime(),
      collection: {
        fastIntervalMs: FAST_INTERVAL,
        slowIntervalMs: SLOW_INTERVAL,
        slowLatencyMs: this.slowLatency || null,
        slowAgeMs: this.lastSlowAt ? now - this.lastSlowAt : null,
        gpuAgeMs: this.lastGpuAt ? now - this.lastGpuAt : null,
        warnings,
      },
      system: this.system,
      cpu: {
        usage: this.cpuLoad.usage,
        perCore: this.cpuLoad.perCore,
        user: this.cpuLoad.user,
        system: this.cpuLoad.system,
        idle: this.cpuLoad.idle,
        clockMhz: currentClockMhz,
        baseClockMhz: cpuBaseClock,
        effectiveBoostPercent: perf,
        temperatureC: temperatures.cpu.value,
        temperatureMaxC: temperatures.cpuMax.value,
        temperatureAverageC: temperatures.cpuAverage.value,
        temperatureLabel: temperatures.cpu.label,
        temperatureSource: temperatures.cpu.source,
        powerW: cpuPowerW,
        cores: this.system?.cpu?.cores || null,
        threads: this.system?.cpu?.threads || os.cpus().length,
      },
      memory,
      gpu: gpuWithSensors,
      gpus: Array.isArray(this.gpuList)
        ? this.gpuList.map((item) => ({
            ...item,
            hotspot: gpu?.name === item.name ? (gpuWithSensors?.hotspot ?? null) : null,
            memoryJunction: gpu?.name === item.name ? (gpuWithSensors?.memoryJunction ?? null) : null,
          }))
        : [],
      temperatures,
      network,
      disk: {
        readBytesPerSec: numberOrNull(slow?.disk?.readBytesPerSec) || 0,
        writeBytesPerSec: numberOrNull(slow?.disk?.writeBytesPerSec) || 0,
        busyPercent: clamp(numberOrNull(slow?.disk?.busyPercent) || 0, 0, 100),
      },
      volumes: formattedVolumes,
      processes,
      warnings,
    };
  }

  async tick() {
    if (!this.running) return;
    const now = Date.now();
    const dt = this.lastTick ? now - this.lastTick : FAST_INTERVAL;
    this.lastTick = now;

    const current = readCpuTimes();
    this.cpuLoad = computeCpuLoad(current, this.previousCpuTimes);
    this.previousCpuTimes = current;

    await this.sampleGpu();

    const snapshot = this.buildSnapshot(now, dt);
    this.history.push({
      t: now,
      cpu: Number(snapshot.cpu.usage.toFixed(2)),
      gpu: snapshot.gpu?.utilization ?? null,
      mem: Number(snapshot.memory.usagePercent.toFixed(2)),
      gpuTemp: snapshot.gpu?.temperature ?? null,
      cpuTemp: snapshot.temperatures?.cpu?.value ?? null,
      netRx: Math.round(snapshot.network.rxBytesPerSec),
      netTx: Math.round(snapshot.network.txBytesPerSec),
      diskR: Math.round(snapshot.disk.readBytesPerSec),
      diskW: Math.round(snapshot.disk.writeBytesPerSec),
    });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();

    this.latest = snapshot;
    this.emit('sample', snapshot);
  }

  getSnapshot() {
    return this.latest || this.buildSnapshot(Date.now(), FAST_INTERVAL);
  }

  getHistory() {
    return this.history;
  }
}

module.exports = { Monitor, FAST_INTERVAL, SLOW_INTERVAL, HISTORY_LIMIT };
