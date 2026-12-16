'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const idList = [
    'clockTime', 'clockDate', 'healthPill', 'healthText', 'hostLabel', 'lanAddress',
    'cpuBrand', 'cpuUsage', 'cpuGaugeProgress', 'cpuTempWrap', 'cpuTemp', 'cpuTempNote',
    'cpuClock', 'cpuPower', 'cpuRange', 'cpuSpark', 'cpuState', 'threadCount', 'updateAge',
    'gpuUsage', 'gpuTempWrap', 'gpuTemp', 'gpuBar', 'gpuVram', 'gpuVramTotal', 'gpuFan', 'gpuName',
    'memUsage', 'memUsed', 'memTotal', 'memType', 'memSegments', 'memAvailableShort', 'memSpeedShort',
    'summaryThermal', 'summaryCpu', 'summaryGpu', 'summaryMem', 'summaryNet', 'summaryStorage',
    'summaryProc', 'summaryHistory', 'summarySystem',
    'tempCpu', 'tempCpuMax', 'tempGpu', 'tempHotspot', 'tempVram', 'tempNvme', 'tempBoard',
    'tempAcpi', 'thermalSpark', 'thermalNote',
    'cpuCores', 'cpuThreads', 'cpuBase', 'cpuBoost', 'cpuUser', 'cpuSystem',
    'loadUserBar', 'loadSystemBar', 'loadIdleBar', 'coreGrid', 'coreAvg', 'corePeak',
    'busiestPid', 'busiestName', 'busiestCpu', 'busiestMem',
    'gpuPower', 'gpuPowerLimit', 'gpuFanDetail', 'gpuCoreClock', 'gpuMemClock',
    'gpuVramDetail', 'gpuVramDetailTotal', 'gpuPcie', 'gpuPowerBar', 'gpuVramBar', 'gpuDetailSpark',
    'memAvailableLong', 'memModules', 'memSpeed', 'memCommit', 'memBlocks', 'memCommitPct',
    'memCommitBar', 'memSpark',
    'netDown', 'netDownUnit', 'netUp', 'netUpUnit', 'netDownTotal', 'netUpTotal',
    'netAdapter', 'netLink', 'netSpark', 'netInterfaceText',
    'diskRead', 'diskWrite', 'diskBusy', 'volumeList',
    'processCount', 'processList',
    'legendCpu', 'legendGpu', 'legendMem', 'historyChart',
    'sysHost', 'sysOs', 'sysBoard', 'sysCpu', 'sysGpu', 'sysSensor', 'sysLan',
    'sysInterval', 'sysUptime',
    'footerDot', 'footerState', 'footerUpdated', 'footerLan', 'footerUptime',
  ];

  const el = {};
  for (const id of idList) el[id] = $(id);

  const state = {
    history: [],
    historyLimit: 180,
    latest: null,
    system: null,
    connection: 'connecting',
    activeWindow: 60,
    coreRefs: [],
    memorySegments: [],
    memoryMap: [],
    volumeSignature: '',
    processSignature: '',
    volumeRefs: new Map(),
    chartRaf: 0,
    stream: null,
  };

  const COLORS = {
    lime: '#d8ff65',
    limeSoft: 'rgba(216, 255, 101, 0.14)',
    sky: '#80dfff',
    skySoft: 'rgba(128, 223, 255, 0.10)',
    warm: '#ffb36b',
    warmSoft: 'rgba(255, 179, 107, 0.10)',
    muted: 'rgba(226, 238, 213, 0.42)',
    grid: 'rgba(219, 255, 201, 0.055)',
    dim: 'rgba(139, 154, 131, 0.72)',
  };

  // ───────────────────────── formatting ─────────────────────────

  function toNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function pct(value) {
    return clamp(toNumber(value) || 0, 0, 100);
  }

  function setText(node, value) {
    if (node) node.textContent = value;
  }

  function trimNumber(value, digits) {
    const n = Number(value) || 0;
    if (n >= 100) return n.toFixed(0);
    return n.toFixed(digits).replace(/\.0+$/, '');
  }

  function formatGiB(bytes, digits = 1) {
    const value = (toNumber(bytes) || 0) / 1024 ** 3;
    return trimNumber(value, digits);
  }

  function formatRateParts(bytesPerSecond) {
    const value = Math.max(0, toNumber(bytesPerSecond) || 0);
    if (value >= 1024 ** 4) return { value: trimNumber(value / 1024 ** 4, 2), unit: 'TB/s' };
    if (value >= 1024 ** 3) return { value: trimNumber(value / 1024 ** 3, 2), unit: 'GB/s' };
    if (value >= 1024 ** 2) return { value: trimNumber(value / 1024 ** 2, 1), unit: 'MB/s' };
    if (value >= 1024) return { value: trimNumber(value / 1024, 0), unit: 'KB/s' };
    return { value: trimNumber(value, 0), unit: 'B/s' };
  }

  function formatBytes(bytes, digits = 1) {
    const value = Math.max(0, toNumber(bytes) || 0);
    if (value >= 1024 ** 4) return `${trimNumber(value / 1024 ** 4, digits)} TB`;
    if (value >= 1024 ** 3) return `${trimNumber(value / 1024 ** 3, digits)} GB`;
    if (value >= 1024 ** 2) return `${trimNumber(value / 1024 ** 2, digits)} MB`;
    if (value >= 1024) return `${trimNumber(value / 1024, 0)} KB`;
    return `${Math.round(value)} B`;
  }

  function formatUptime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(toNumber(totalSeconds) || 0));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${days}天 ${hours}时`;
    if (hours > 0) return `${hours}时 ${minutes}分`;
    return `${minutes}分`;
  }

  function formatClock(date) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
  }

  function formatGhz(mhz) {
    const value = toNumber(mhz);
    return value && value > 0 ? (value / 1000).toFixed(2) : '--';
  }

  function cleanProcessorBrand(brand) {
    return String(brand || 'UNKNOWN CPU')
      .replace(/\s+/g, ' ')
      .replace(/\(R\)/gi, '')
      .replace(/\(TM\)/gi, '')
      .replace(/^\d+(st|nd|rd|th)\s+Gen\s+/i, '')
      .replace(/\bCPU\b/gi, '')
      .trim()
      .toUpperCase();
  }

  function cleanGpuName(name) {
    return String(name || 'GPU')
      .replace(/^NVIDIA\s+GeForce\s+/i, '')
      .replace(/^NVIDIA\s+/i, '')
      .trim();
  }

  function cleanAdapterName(name) {
    return String(name || 'NETWORK ADAPTER')
      .replace(/\[[^\]]*\]/g, '')
      .replace(/\bController\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatLink(bps) {
    const value = toNumber(bps);
    if (!value || value <= 0) return '--';
    if (value >= 1e9) return `${trimNumber(value / 1e9, 1)} GbE`;
    if (value >= 1e6) return `${trimNumber(value / 1e6, 0)} MbE`;
    return `${trimNumber(value / 1e3, 0)} kbE`;
  }

  function formatBandwidth(bps) {
    const value = toNumber(bps);
    if (!value || value <= 0) return '--';
    if (value >= 1e9) return `${trimNumber(value / 1e9, 1)} Gbps`;
    if (value >= 1e6) return `${trimNumber(value / 1e6, 0)} Mbps`;
    return `${trimNumber(value / 1e3, 0)} Kbps`;
  }

  function processInitial(name) {
    const clean = String(name || '?').replace(/[^\p{L}\p{N}]/gu, '');
    return clean.slice(0, 2).toUpperCase() || '?';
  }

  function tempValue(value) {
    const n = toNumber(value);
    return n === null ? '--' : `${Math.round(n)}°`;
  }

  function tempLevel(value, warm = 80, hot = 90) {
    const n = toNumber(value);
    if (n === null) return 'offline';
    if (n >= hot) return 'hot';
    if (n >= warm) return 'warm';
    return 'normal';
  }

  // ───────────────────────── clock & freshness ─────────────────────────

  function updateClock() {
    const now = new Date();
    setText(el.clockTime, formatClock(now));
    const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'short' }).format(now);
    setText(el.clockDate, `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')} ${weekday}`);
  }

  function updateFreshness() {
    const latest = state.latest;
    if (!latest) {
      setText(el.updateAge, 'WAITING');
      setText(el.footerUpdated, '等待数据');
      setText(el.footerUptime, '--');
      setText(el.sysUptime, '--');
      return;
    }

    const elapsed = Math.max(0, (Date.now() - latest.timestamp) / 1000);
    if (state.connection === 'live') {
      if (elapsed < 1.5) setText(el.updateAge, 'JUST NOW');
      else setText(el.updateAge, `${Math.floor(elapsed)}S AGO`);
      setText(el.footerUpdated, elapsed < 1.5 ? '刚刚更新' : `${Math.floor(elapsed)} 秒前`);
    } else {
      setText(el.updateAge, 'STALE');
      setText(el.footerUpdated, '信号中断');
    }
    const uptime = formatUptime((latest.uptimeSec || 0) + elapsed);
    setText(el.footerUptime, uptime);
    setText(el.sysUptime, uptime);
  }

  // ───────────────────────── state & connection ─────────────────────────

  function setConnection(mode) {
    state.connection = mode;
    const live = mode === 'live';
    const connecting = mode === 'connecting';
    const pill = el.healthPill;
    const footerLive = el.footerState?.closest('.footer-live');

    if (!live) {
      if (pill) {
        pill.dataset.state = connecting ? 'loading' : 'offline';
        const text = connecting ? '正在同步' : '连接中断';
        setText(el.healthText, text);
      }
      if (footerLive) footerLive.classList.toggle('is-offline', !connecting);
      setText(el.footerState, connecting ? 'SYNC' : 'OFFLINE');
      if (!latestExists()) {
        setText(el.updateAge, 'WAITING');
        setText(el.footerUpdated, connecting ? '连接中' : '信号中断');
      }
      return;
    }

    if (footerLive) footerLive.classList.remove('is-offline');
    setText(el.footerState, 'LIVE');
    updateHealth();
    updateFreshness();
  }

  function latestExists() {
    return Boolean(state.latest);
  }

  function updateHealth() {
    if (state.connection !== 'live' || !state.latest) {
      return;
    }
    const snapshot = state.latest;
    const cpu = pct(snapshot.cpu?.usage);
    const gpu = snapshot.gpu ? pct(snapshot.gpu.utilization) : null;
    const mem = pct(snapshot.memory?.usagePercent);
    const cpuTemp = toNumber(snapshot.cpu?.temperatureC);
    const gpuTemp = toNumber(snapshot.gpu?.temperature);

    const critical =
      cpu >= 92 ||
      mem >= 94 ||
      (cpuTemp !== null && cpuTemp >= 93) ||
      (gpu !== null && gpu >= 96) ||
      (gpuTemp !== null && gpuTemp >= 85);
    const warn =
      cpu >= 72 ||
      mem >= 84 ||
      (cpuTemp !== null && cpuTemp >= 80) ||
      (gpu !== null && gpu >= 82) ||
      (gpuTemp !== null && gpuTemp >= 74);

    let stateName = 'healthy';
    let label = '系统正常';
    if (critical) {
      stateName = 'critical';
      label = cpuTemp !== null && cpuTemp >= 93 ? '温度告警' : '负载告警';
    } else if (warn) {
      stateName = 'warn';
      label = cpuTemp !== null && cpuTemp >= 80 ? '温度偏高' : '负载偏高';
    }

    el.healthPill.dataset.state = stateName;
    setText(el.healthText, label);
    if (el.healthPill) {
      el.healthPill.title = `CPU ${Math.round(cpu)}% · GPU ${gpu === null ? '--' : `${Math.round(gpu)}%`} · MEM ${Math.round(mem)}%${cpuTemp === null ? '' : ` · CPU ${Math.round(cpuTemp)}°C`}`;
    }
  }

  function adoptSnapshot(snapshot) {
    if (!snapshot || !snapshot.timestamp) return;
    if (state.latest && snapshot.timestamp < state.latest.timestamp) return;

    state.latest = snapshot;
    if (state.connection !== 'live') setConnection('live');
    if (snapshot.system) {
      state.system = snapshot.system;
      renderSystem(snapshot.system);
    }

    addHistory({
      t: snapshot.timestamp,
      cpu: snapshot.cpu?.usage,
      gpu: snapshot.gpu?.utilization,
      mem: snapshot.memory?.usagePercent,
      cpuTemp: snapshot.cpu?.temperatureC,
      gpuTemp: snapshot.gpu?.temperature,
      netRx: snapshot.network?.rxBytesPerSec,
      netTx: snapshot.network?.txBytesPerSec,
    });

    render(snapshot);
    queueCharts();
  }

  // ───────────────────────── history ─────────────────────────

  function addHistory(point) {
    const t = toNumber(point.t);
    if (t === null) return;
    const item = {
      t,
      cpu: toNumber(point.cpu),
      gpu: toNumber(point.gpu),
      mem: toNumber(point.mem),
      cpuTemp: toNumber(point.cpuTemp),
      gpuTemp: toNumber(point.gpuTemp),
      netRx: toNumber(point.netRx) || 0,
      netTx: toNumber(point.netTx) || 0,
    };
    const last = state.history[state.history.length - 1];
    if (last && last.t === item.t) {
      Object.assign(last, item);
      return;
    }
    if (last && item.t < last.t) {
      const existing = state.history.find((entry) => entry.t === item.t);
      if (existing) Object.assign(existing, item);
      else state.history.push(item);
      state.history.sort((a, b) => a.t - b.t);
    } else {
      state.history.push(item);
    }
    if (state.history.length > state.historyLimit) {
      state.history.splice(0, state.history.length - state.historyLimit);
    }
  }

  function mergeHistory(points) {
    if (!Array.isArray(points)) return;
    for (const point of points) addHistory(point);
    queueCharts();
  }

  function windowData(seconds) {
    if (state.history.length === 0) return [];
    const end = state.history[state.history.length - 1].t;
    const start = end - seconds * 1000;
    return state.history.filter((point) => point.t >= start);
  }

  // ───────────────────────── initial UI nodes ─────────────────────────

  function initMemorySegments() {
    if (!el.memSegments) return;
    const fragment = document.createDocumentFragment();
    state.memorySegments = [];
    for (let i = 0; i < 12; i += 1) {
      const node = document.createElement('i');
      fragment.appendChild(node);
      state.memorySegments.push(node);
    }
    el.memSegments.replaceChildren(fragment);
  }

  function initMemoryMap() {
    if (!el.memBlocks) return;
    const fragment = document.createDocumentFragment();
    state.memoryMap = [];
    for (let i = 0; i < 32; i += 1) {
      const node = document.createElement('i');
      fragment.appendChild(node);
      state.memoryMap.push(node);
    }
    el.memBlocks.replaceChildren(fragment);
  }

  function initCoreGrid() {
    if (!el.coreGrid) return;
    const fragment = document.createDocumentFragment();
    state.coreRefs = [];
    for (let i = 0; i < 32; i += 1) {
      const cell = document.createElement('div');
      cell.className = 'core';
      cell.title = `Thread ${i + 1}`;
      const track = document.createElement('div');
      track.className = 'core-track';
      const fill = document.createElement('i');
      fill.className = 'core-fill';
      track.appendChild(fill);
      const label = document.createElement('span');
      label.className = 'core-label';
      label.textContent = String(i + 1).padStart(2, '0');
      cell.append(track, label);
      fragment.appendChild(cell);
      state.coreRefs.push({ fill, cell });
    }
    el.coreGrid.replaceChildren(fragment);
  }

  function setUsageWidth(node, value) {
    if (node) node.style.width = `${pct(value).toFixed(1)}%`;
  }

  function setChip(node, label, stateName) {
    if (!node) return;
    node.dataset.state = stateName;
    const dot = document.createElement('i');
    node.replaceChildren(dot, document.createTextNode(label));
  }

  function updateTempClass(node, value, warm = 80, hot = 90) {
    if (!node) return;
    const level = tempLevel(value, warm, hot);
    node.classList.toggle('is-warm', level === 'warm');
    node.classList.toggle('is-hot', level === 'hot');
    node.classList.toggle('is-offline', level === 'offline');
  }

  function tileTemp(node, value) {
    if (!node) return;
    setText(node, tempValue(value));
    const level = tempLevel(value);
    node.classList.toggle('is-warm', level === 'warm');
    node.classList.toggle('is-hot', level === 'hot');
    node.classList.toggle('is-offline', level === 'offline');
  }

  // ───────────────────────── render: header / main ─────────────────────────

  function renderSystem(system) {
    if (!system) return;
    const cpu = system.cpu || {};
    const board = system.board || {};
    const memory = system.memory || {};
    const adapters = Array.isArray(system.adapters) ? system.adapters : [];
    const pageHost = location.hostname;
    const isLoopback = !pageHost || pageHost === 'localhost' || pageHost === '127.0.0.1' || pageHost === '::1';
    const adapterIp = adapters.map((adapter) => adapter.ipv4).find(Boolean);
    const lan = !isLoopback ? pageHost : (adapterIp || '--');
    const port = location.port || '8787';
    const lanUrl = lan === '--' ? '不可用' : `http://${lan}:${port}`;

    setText(el.hostLabel, String(system.hostname || 'LOCAL').toUpperCase());
    setText(el.lanAddress, lan);
    setText(el.footerLan, lan);
    setText(el.cpuBrand, cleanProcessorBrand(cpu.brand));
    setText(el.cpuCores, cpu.cores || '--');
    setText(el.cpuThreads, cpu.threads || '--');
    setText(el.threadCount, cpu.cores && cpu.threads ? `${cpu.cores} 核 / ${cpu.threads} 线程` : '-- 线程');
    setText(el.cpuBase, cpu.baseClockMhz ? `${(cpu.baseClockMhz / 1000).toFixed(1)} GHz` : '--');
    setText(el.memType, memory.type || 'RAM');
    setText(el.memSpeedShort, memory.speed ? `${memory.type || ''} · ${memory.speed}`.trim() : (memory.type || 'MEMORY'));
    setText(el.sysHost, system.hostname || '--');
    setText(el.sysOs, [system.os, system.osBuild ? `Build ${system.osBuild}` : ''].filter(Boolean).join(' · ') || '--');
    setText(el.sysBoard, [board.manufacturer, board.product].filter(Boolean).join(' ') || '--');
    setText(el.sysCpu, cleanProcessorBrand(cpu.brand));
    setText(el.sysGpu, state.latest?.gpu?.name ? cleanGpuName(state.latest.gpu.name) : '--');
    setText(el.sysLan, lanUrl);
    setText(el.summarySystem, `${String(system.hostname || 'LOCAL').toUpperCase()} · ${lan}`);
    if (system.adapters?.[0]?.description) {
      setText(el.netAdapter, cleanAdapterName(state.latest?.network?.adapterName || system.adapters[0].description));
    }
  }

  function render(snapshot) {
    renderCpu(snapshot);
    renderGpu(snapshot);
    renderMemory(snapshot);
    renderThermals(snapshot);
    renderCpuDetail(snapshot);
    renderGpuDetail(snapshot);
    renderMemoryDetail(snapshot);
    renderNetwork(snapshot);
    renderStorage(snapshot);
    renderProcesses(snapshot.processes);
    renderHistoryLabels(snapshot);
    renderSystemInfo(snapshot);
    updateHealth();
    updateFreshness();
  }

  function renderCpu(snapshot) {
    const cpu = snapshot.cpu || {};
    const usage = pct(cpu.usage);
    setText(el.cpuUsage, String(Math.round(usage)));
    if (el.cpuGaugeProgress) el.cpuGaugeProgress.style.strokeDashoffset = String(100 - usage);

    const temp = toNumber(cpu.temperatureC);
    setText(el.cpuTemp, temp === null ? '--' : String(Math.round(temp)));
    updateTempClass(el.cpuTempWrap, temp);
    setText(el.cpuTempNote, temp === null
      ? '传感器离线'
      : `${String(cpu.temperatureLabel || 'CPU PACKAGE').toUpperCase()} · LHM WMI`);

    setText(el.cpuClock, formatGhz(cpu.clockMhz));
    setText(el.cpuPower, cpu.powerW === null || cpu.powerW === undefined ? '--' : String(Math.round(cpu.powerW)));
    setText(el.cpuBase, cpu.baseClockMhz ? `${(cpu.baseClockMhz / 1000).toFixed(1)} GHz` : '--');
    setText(el.cpuBoost, cpu.baseClockMhz && cpu.clockMhz ? `${(cpu.clockMhz / cpu.baseClockMhz).toFixed(2)}×` : '--');

    const recent = windowData(60).map((point) => point.cpu).filter((value) => value !== null);
    setText(el.cpuRange, recent.length ? `MIN ${Math.round(Math.min(...recent))}% · MAX ${Math.round(Math.max(...recent))}%` : '等待数据');

    const level = temp !== null ? tempLevel(temp) : (usage >= 90 ? 'hot' : usage >= 70 ? 'warm' : 'normal');
    const chipState = level === 'hot' ? 'hot' : level === 'warm' ? 'warm' : 'nominal';
    const chipLabel = level === 'hot' ? 'HOT' : level === 'warm' ? 'WARM' : 'NOMINAL';
    setChip(el.cpuState, chipLabel, chipState);

    setText(el.summaryCpu, `${formatGhz(cpu.clockMhz)} GHz · ${cpu.powerW === null || cpu.powerW === undefined ? '--' : `${Math.round(cpu.powerW)} W`}`);
  }

  function renderGpu(snapshot) {
    const gpu = snapshot.gpu;
    if (!gpu) {
      setText(el.gpuUsage, '--');
      setText(el.gpuTemp, '--');
      setText(el.gpuFan, '--');
      setText(el.gpuVram, '--');
      setText(el.gpuVramTotal, '--');
      setText(el.gpuName, 'GPU unavailable');
      setText(el.gpuBar, '');
      setUsageWidth(el.gpuBar, 0);
      updateTempClass(el.gpuTempWrap, null);
      setText(el.summaryGpu, 'GPU 不可用');
      return;
    }

    const usage = pct(gpu.utilization);
    const temp = toNumber(gpu.temperature);
    const vramUsed = (toNumber(gpu.memoryUsedMiB) || 0) / 1024;
    const vramTotal = (toNumber(gpu.memoryTotalMiB) || 0) / 1024;
    setText(el.gpuUsage, String(Math.round(usage)));
    setText(el.gpuTemp, temp === null ? '--' : String(Math.round(temp)));
    updateTempClass(el.gpuTempWrap, temp, 75, 85);
    setUsageWidth(el.gpuBar, usage);
    setText(el.gpuVram, vramUsed ? trimNumber(vramUsed, 1) : '--');
    setText(el.gpuVramTotal, vramTotal ? trimNumber(vramTotal, 1) : '--');
    setText(el.gpuFan, gpu.fanPercent === null || gpu.fanPercent === undefined ? '--' : String(Math.round(gpu.fanPercent)));
    setText(el.gpuName, cleanGpuName(gpu.name).toUpperCase());
    setText(el.summaryGpu, `${vramUsed ? trimNumber(vramUsed, 1) : '--'}/${vramTotal ? trimNumber(vramTotal, 1) : '--'}G · FAN ${gpu.fanPercent ?? '--'}%`);
  }

  function renderMemory(snapshot) {
    const memory = snapshot.memory || {};
    const systemMemory = snapshot.system?.memory || state.system?.memory || {};
    const usage = pct(memory.usagePercent);
    setText(el.memUsage, String(Math.round(usage)));
    setText(el.memUsed, formatGiB(memory.usedBytes, 1));
    setText(el.memTotal, formatGiB(memory.totalBytes, 1));
    setText(el.memAvailableShort, formatGiB(memory.availableBytes, 1));
    const speed = systemMemory.speed || 0;
    setText(el.memSpeedShort, speed ? `${systemMemory.type || 'RAM'} · ${speed}` : (systemMemory.type || 'RAM'));
    const filled = Math.round((usage / 100) * state.memorySegments.length);
    state.memorySegments.forEach((node, index) => node.classList.toggle('is-used', index < filled));

    setText(el.summaryMem, `${systemMemory.type || 'MEMORY'}${speed ? ` · ${speed} MT/s` : ''}`);
  }

  // ───────────────────────── render: folds ─────────────────────────

  function renderThermals(snapshot) {
    const temps = snapshot.temperatures || {};
    const cpu = temps.cpu || {};
    const gpu = temps.gpu || {};
    const cpuMax = temps.cpuMax || {};
    const hotspot = temps.hotspot || {};
    const vram = temps.memoryJunction || {};
    const nvme = temps.storage || {};
    const board = temps.board || {};
    const acpi = temps.acpi || {};

    tileTemp(el.tempCpu, cpu.value);
    tileTemp(el.tempCpuMax, cpuMax.value);
    tileTemp(el.tempGpu, gpu.value);
    tileTemp(el.tempHotspot, hotspot.value);
    tileTemp(el.tempVram, vram.value);
    tileTemp(el.tempNvme, nvme.value);
    tileTemp(el.tempBoard, board.value);
    tileTemp(el.tempAcpi, acpi.value);

    const cpuTemp = toNumber(cpu.value);
    const gpuTemp = toNumber(gpu.value);
    setText(el.summaryThermal, cpuTemp === null && gpuTemp === null
      ? '传感器离线'
      : `CPU ${tempValue(cpuTemp)} · GPU ${tempValue(gpuTemp)}`);

    if (cpuTemp === null) {
      setText(el.thermalNote, '未检测到 WMI 温度提供器。运行 npm run sensors:install 后可获取 CPU 温度。');
    } else {
      setText(el.thermalNote, 'CPU 封装温度来自 LibreHardwareMonitor WMI（PawnIO）· 每 8 秒刷新。');
    }

    const sensorOnline = cpuTemp !== null;
    setText(el.sysSensor, sensorOnline ? 'LibreHardwareMonitor WMI · 在线' : '未连接');
  }

  function renderCpuDetail(snapshot) {
    const cpu = snapshot.cpu || {};
    const user = pct(cpu.user);
    const system = pct(cpu.system);
    const idle = cpu.idle === null || cpu.idle === undefined ? Math.max(0, 100 - user - system) : pct(cpu.idle);
    setText(el.cpuUser, String(Math.round(user)));
    setText(el.cpuSystem, String(Math.round(system)));
    setUsageWidth(el.loadUserBar, user);
    setUsageWidth(el.loadSystemBar, system);
    setUsageWidth(el.loadIdleBar, idle);

    const perCore = Array.isArray(cpu.perCore) ? cpu.perCore : [];
    const shown = [];
    perCore.forEach((value, index) => {
      const usage = pct(value);
      shown.push(usage);
      const ref = state.coreRefs[index];
      if (!ref) return;
      ref.fill.style.height = `${Math.max(1.5, usage).toFixed(1)}%`;
      ref.fill.classList.toggle('is-hot', usage >= 85);
      ref.cell.title = `Thread ${index + 1} · ${Math.round(usage)}%`;
    });
    const avg = shown.length ? shown.reduce((sum, value) => sum + value, 0) / shown.length : 0;
    const peak = shown.length ? Math.max(...shown) : 0;
    setText(el.coreAvg, avg.toFixed(0));
    setText(el.corePeak, peak.toFixed(0));

    const busiest = Array.isArray(snapshot.processes) ? snapshot.processes[0] : null;
    if (busiest) {
      setText(el.busiestName, busiest.name || '--');
      setText(el.busiestCpu, (toNumber(busiest.cpu) || 0).toFixed(1));
      setText(el.busiestMem, formatBytes(busiest.memory, 1));
      setText(el.busiestPid, busiest.pid ? `PID ${busiest.pid}` : '--');
    } else {
      setText(el.busiestName, '等待数据');
      setText(el.busiestCpu, '--');
      setText(el.busiestMem, '--');
      setText(el.busiestPid, '--');
    }
  }

  function renderGpuDetail(snapshot) {
    const gpu = snapshot.gpu;
    if (!gpu) {
      ['gpuPower', 'gpuPowerLimit', 'gpuFanDetail', 'gpuCoreClock', 'gpuMemClock', 'gpuVramDetail', 'gpuVramDetailTotal', 'gpuPcie'].forEach((id) => setText(el[id], '--'));
      setUsageWidth(el.gpuPowerBar, 0);
      setUsageWidth(el.gpuVramBar, 0);
      return;
    }

    setText(el.gpuPower, gpu.powerW === null || gpu.powerW === undefined ? '--' : String(Math.round(gpu.powerW)));
    setText(el.gpuPowerLimit, gpu.powerLimitW === null || gpu.powerLimitW === undefined ? '--' : String(Math.round(gpu.powerLimitW)));
    setText(el.gpuFanDetail, gpu.fanPercent === null || gpu.fanPercent === undefined ? '--' : String(Math.round(gpu.fanPercent)));
    setText(el.gpuCoreClock, gpu.coreClockMhz === null || gpu.coreClockMhz === undefined ? '--' : String(Math.round(gpu.coreClockMhz)));
    setText(el.gpuMemClock, gpu.memoryClockMhz === null || gpu.memoryClockMhz === undefined ? '--' : String(Math.round(gpu.memoryClockMhz)));
    const vramUsed = (toNumber(gpu.memoryUsedMiB) || 0) / 1024;
    const vramTotal = (toNumber(gpu.memoryTotalMiB) || 0) / 1024;
    setText(el.gpuVramDetail, vramUsed ? trimNumber(vramUsed, 1) : '--');
    setText(el.gpuVramDetailTotal, vramTotal ? trimNumber(vramTotal, 1) : '--');
    setText(el.gpuPcie, gpu.pcieGeneration || gpu.pcieWidth ? `${gpu.pcieGeneration ?? '--'}.0 ×${gpu.pcieWidth ?? '--'}` : '--');
    setUsageWidth(el.gpuPowerBar, gpu.powerLimitW ? ((toNumber(gpu.powerW) || 0) / gpu.powerLimitW) * 100 : 0);
    setUsageWidth(el.gpuVramBar, gpu.memoryTotalMiB ? ((toNumber(gpu.memoryUsedMiB) || 0) / gpu.memoryTotalMiB) * 100 : 0);

    setText(el.sysGpu, cleanGpuName(gpu.name));
  }

  function renderMemoryDetail(snapshot) {
    const memory = snapshot.memory || {};
    const systemMemory = snapshot.system?.memory || state.system?.memory || {};
    const modules = Array.isArray(systemMemory.modules) ? systemMemory.modules : [];

    setText(el.memAvailableLong, `${formatGiB(memory.availableBytes, 1)} GB`);
    setText(el.memModules, modules.length ? `${modules.length} × ${Math.round((toNumber(modules[0].capacity) || 0) / 1024 ** 3)} GB` : '--');
    setText(el.memSpeed, systemMemory.speed ? `${systemMemory.speed} MT/s` : '--');

    const used = toNumber(memory.committedBytes);
    const limit = toNumber(memory.commitLimitBytes);
    if (used !== null && limit) {
      setText(el.memCommit, `${formatGiB(used, 1)} / ${formatGiB(limit, 1)} GB`);
      const commitPct = pct((used / limit) * 100);
      setText(el.memCommitPct, `${Math.round(commitPct)}%`);
      setUsageWidth(el.memCommitBar, commitPct);
    } else {
      setText(el.memCommit, '--');
      setText(el.memCommitPct, '--%');
      setUsageWidth(el.memCommitBar, 0);
    }

    const fillCount = Math.round((pct(memory.usagePercent) / 100) * state.memoryMap.length);
    state.memoryMap.forEach((node, index) => node.classList.toggle('is-used', index < fillCount));
  }

  function renderNetwork(snapshot) {
    const network = snapshot.network || {};
    const down = formatRateParts(network.rxBytesPerSec);
    const up = formatRateParts(network.txBytesPerSec);
    setText(el.netDown, down.value);
    setText(el.netDownUnit, down.unit);
    setText(el.netUp, up.value);
    setText(el.netUpUnit, up.unit);
    setText(el.netDownTotal, formatBytes(network.sessionRxBytes, 1));
    setText(el.netUpTotal, formatBytes(network.sessionTxBytes, 1));
    setText(el.netAdapter, cleanAdapterName(network.adapterName || 'NETWORK ADAPTER').toUpperCase());
    setText(el.netLink, formatLink(network.linkSpeed || network.bandwidth));
    const adapters = Array.isArray(network.adapters) ? network.adapters : [];
    const activeCount = adapters.filter((adapter) => (toNumber(adapter.bandwidth) || 0) > 0).length || adapters.length || 1;
    setText(el.netInterfaceText, `${activeCount} 个活动接口 · ${formatBandwidth(network.bandwidth)} · 数据每 8 秒刷新`);
    setText(el.summaryNet, `↓ ${down.value}${down.unit.replace('/s', '')}/s · ↑ ${up.value}${up.unit.replace('/s', '')}/s`);
  }

  function volumeCapacity(volume) {
    const used = Math.max(0, (toNumber(volume.totalBytes) || 0) - (toNumber(volume.freeBytes) || 0));
    return `${formatGiB(used, 1)} / ${formatGiB(volume.totalBytes, 0)} GB`;
  }

  function ensureVolumeRows(volumes) {
    if (!el.volumeList) return;
    const list = Array.isArray(volumes)
      ? [...volumes].sort((a, b) => String(a.letter).localeCompare(String(b.letter)))
      : [];
    const signature = list.map((volume) => volume.letter).join('|');
    if (signature === state.volumeSignature) return;
    state.volumeSignature = signature;
    state.volumeRefs.clear();
    const fragment = document.createDocumentFragment();
    for (const volume of list) {
      const row = document.createElement('div');
      row.className = 'volume-row';
      const letter = document.createElement('span');
      letter.className = 'volume-letter';
      letter.textContent = volume.letter;
      const mid = document.createElement('div');
      mid.className = 'volume-mid';
      const line = document.createElement('div');
      line.className = 'volume-name-line';
      const name = document.createElement('span');
      name.textContent = volume.label || 'LOCAL VOLUME';
      const capacity = document.createElement('span');
      line.append(name, capacity);
      const bar = document.createElement('div');
      bar.className = 'volume-bar';
      const fill = document.createElement('i');
      bar.appendChild(fill);
      mid.append(line, bar);
      const percent = document.createElement('span');
      percent.className = 'volume-percent';
      row.append(letter, mid, percent);
      fragment.appendChild(row);
      state.volumeRefs.set(volume.letter, { row, name, capacity, fill, percent });
    }
    el.volumeList.replaceChildren(fragment);
  }

  function renderStorage(snapshot) {
    const disk = snapshot.disk || {};
    const read = formatRateParts(disk.readBytesPerSec);
    const write = formatRateParts(disk.writeBytesPerSec);
    setText(el.diskRead, `${read.value} ${read.unit}`);
    setText(el.diskWrite, `${write.value} ${write.unit}`);
    setText(el.diskBusy, String(Math.round(pct(disk.busyPercent))));

    const volumes = Array.isArray(snapshot.volumes) ? snapshot.volumes : [];
    ensureVolumeRows(volumes);
    for (const volume of volumes) {
      const ref = state.volumeRefs.get(volume.letter);
      if (!ref) continue;
      const usage = pct(volume.usedPercent);
      setText(ref.name, volume.label || 'LOCAL VOLUME');
      setText(ref.capacity, volumeCapacity(volume));
      setText(ref.percent, `${Math.round(usage)}%`);
      ref.fill.style.width = `${usage.toFixed(1)}%`;
      ref.row.classList.toggle('is-tight', usage >= 85);
      ref.row.title = `${volume.letter} ${volume.label || ''} · ${formatGiB(volume.freeBytes, 1)} GB 可用 / ${formatGiB(volume.totalBytes, 1)} GB`;
    }
    const cVolume = volumes.find((volume) => volume.letter === 'C:');
    setText(el.summaryStorage, volumes.length
      ? `${volumes.length} 个卷${cVolume ? ` · C: ${Math.round(pct(cVolume.usedPercent))}%` : ''}`
      : '无卷数据');
  }

  function renderProcesses(processes) {
    const list = Array.isArray(processes) ? processes.slice(0, 8) : [];
    setText(el.summaryProc, list[0] ? `${list[0].name} ${Number(list[0].cpu || 0).toFixed(1)}%` : '--');
    setText(el.processCount, `${list.length} 个进程`);

    const signature = JSON.stringify(list.map((item) => [item.name, item.cpu, item.memory, item.pid]));
    if (signature === state.processSignature) return;
    state.processSignature = signature;

    if (!el.processList) return;
    const fragment = document.createDocumentFragment();
    const maxCpu = Math.max(1, ...list.map((item) => toNumber(item.cpu) || 0));
    list.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'process-row';
      const rank = document.createElement('span');
      rank.className = 'proc-rank';
      rank.textContent = String(index + 1).padStart(2, '0');
      const main = document.createElement('div');
      main.className = 'proc-main';
      const line = document.createElement('div');
      line.className = 'proc-line';
      const name = document.createElement('span');
      name.className = 'proc-name';
      name.textContent = item.name || 'Unknown';
      name.title = `${item.name || 'Unknown'} · PID ${item.pid || '--'}`;
      const mem = document.createElement('span');
      mem.className = 'proc-mem';
      mem.textContent = formatBytes(item.memory, 1);
      line.append(name, mem);
      const meter = document.createElement('div');
      meter.className = 'proc-meter';
      const meterFill = document.createElement('i');
      const value = toNumber(item.cpu) || 0;
      meterFill.style.width = `${Math.max(value > 0 ? 4 : 0, (value / maxCpu) * 100)}%`;
      meter.appendChild(meterFill);
      main.append(line, meter);
      const cpu = document.createElement('span');
      cpu.className = 'proc-cpu';
      cpu.textContent = `${value.toFixed(1)}%`;
      row.append(rank, main, cpu);
      fragment.appendChild(row);
    });
    el.processList.replaceChildren(fragment);
  }

  function renderHistoryLabels(snapshot) {
    setText(el.legendCpu, snapshot.cpu ? String(Math.round(pct(snapshot.cpu.usage))) : '--');
    setText(el.legendGpu, snapshot.gpu ? String(Math.round(pct(snapshot.gpu.utilization))) : '--');
    setText(el.legendMem, snapshot.memory ? String(Math.round(pct(snapshot.memory.usagePercent))) : '--');
    setText(el.summaryHistory, `${state.activeWindow} 秒`);
  }

  function renderSystemInfo(snapshot) {
    setText(el.sysInterval, `实时 1 秒 · 详情 ${(snapshot.collection?.slowIntervalMs || 8000) / 1000} 秒`);
    const gpuName = snapshot.gpu ? cleanGpuName(snapshot.gpu.name) : '--';
    setText(el.sysGpu, gpuName);
  }

  // ───────────────────────── charts ─────────────────────────

  function setupCanvas(canvas) {
    if (!canvas) return null;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 10 || height < 10) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
  }

  function niceMax(value) {
    const n = Math.max(1, value);
    const power = 10 ** Math.floor(Math.log10(n));
    const unit = n / power;
    const step = unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10;
    return step * power * 1.15;
  }

  function drawLineChart(canvas, options) {
    const prepared = setupCanvas(canvas);
    if (!prepared) return;
    const { ctx, width, height } = prepared;
    const axes = Boolean(options.axes);
    const pad = axes
      ? { left: 38, right: 8, top: 10, bottom: 23 }
      : { left: 1, right: 1, top: 3, bottom: 2 };
    const plotWidth = Math.max(1, width - pad.left - pad.right);
    const plotHeight = Math.max(1, height - pad.top - pad.bottom);
    const seconds = options.windowSec || 60;
    const data = windowData(seconds);
    const yMin = options.yMin ?? 0;
    let yMax = options.yMax ?? 100;

    if (typeof yMax === 'function') yMax = yMax(data);
    yMax = Math.max(yMax, yMin + 1);
    const now = data.length ? data[data.length - 1].t : Date.now();
    const start = now - seconds * 1000;

    if (options.grid || axes) {
      const tickValues = axes
        ? (options.yTicks || [0, 50, 100])
        : [0.25, 0.5, 0.75].map((fraction) => yMin + fraction * (yMax - yMin));
      ctx.save();
      ctx.font = '11px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const tick of tickValues) {
        const y = pad.top + (1 - (tick - yMin) / (yMax - yMin)) * plotHeight;
        ctx.beginPath();
        ctx.strokeStyle = COLORS.grid;
        ctx.lineWidth = 1;
        ctx.moveTo(pad.left, Math.round(y) + 0.5);
        ctx.lineTo(width - pad.right, Math.round(y) + 0.5);
        ctx.stroke();
        if (axes) {
          ctx.fillStyle = COLORS.dim;
          ctx.fillText(String(tick), pad.left - 5, y);
        }
      }
      ctx.restore();
    }

    if (axes) {
      ctx.save();
      ctx.font = '11px "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = COLORS.dim;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const fractions = options.xTicks || [0, 0.33, 0.66, 1];
      for (const fraction of fractions) {
        const x = pad.left + fraction * plotWidth;
        const t = now - seconds * 1000 + fraction * seconds * 1000;
        const age = Math.max(0, Math.round((now - t) / 1000));
        const text = age === 0 ? 'NOW' : `-${age}S`;
        ctx.fillText(text, x, height - pad.bottom + 5);
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(219, 255, 201, 0.04)';
        ctx.moveTo(Math.round(x) + 0.5, pad.top);
        ctx.lineTo(Math.round(x) + 0.5, height - pad.bottom);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (data.length === 0) {
      if (axes) {
        ctx.save();
        ctx.font = '12px "Cascadia Mono", Consolas, monospace';
        ctx.fillStyle = COLORS.dim;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('等待遥测数据', pad.left + plotWidth / 2, pad.top + plotHeight / 2);
        ctx.restore();
      }
      return;
    }

    const xFor = (t) => pad.left + ((t - start) / (seconds * 1000)) * plotWidth;
    const yFor = (value) => pad.top + (1 - clamp((value - yMin) / (yMax - yMin), 0, 1)) * plotHeight;

    for (const series of options.series) {
      const valid = data.filter((point) => toNumber(point[series.field]) !== null);
      if (valid.length === 0) continue;

      if (series.fill) {
        const gradient = ctx.createLinearGradient(0, pad.top, 0, height - pad.bottom);
        gradient.addColorStop(0, series.fill);
        gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.beginPath();
        ctx.moveTo(xFor(valid[0].t), height - pad.bottom);
        for (const point of valid) ctx.lineTo(xFor(point.t), yFor(toNumber(point[series.field])));
        ctx.lineTo(xFor(valid[valid.length - 1].t), height - pad.bottom);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();
      }

      ctx.save();
      ctx.beginPath();
      valid.forEach((point, index) => {
        const x = xFor(point.t);
        const y = yFor(toNumber(point[series.field]));
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = series.color;
      ctx.lineWidth = series.width || 1.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (series.dash) ctx.setLineDash(series.dash);
      ctx.stroke();
      ctx.restore();

      if (valid.length === 1) {
        ctx.beginPath();
        ctx.arc(xFor(valid[0].t), yFor(toNumber(valid[0][series.field])), 2, 0, Math.PI * 2);
        ctx.fillStyle = series.color;
        ctx.fill();
      }
    }

    if (!axes && options.baseline) {
      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(219, 255, 201, 0.06)';
      ctx.moveTo(0, height - 0.5);
      ctx.lineTo(width, height - 0.5);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawCpuSpark() {
    const data = windowData(60).map((point) => point.cpu).filter((value) => value !== null);
    const max = data.length ? Math.max(...data) : 30;
    drawLineChart(el.cpuSpark, {
      windowSec: 60,
      yMin: 0,
      yMax: Math.max(30, niceMax(max)),
      series: [{ field: 'cpu', color: COLORS.lime, fill: COLORS.limeSoft, width: 1.3 }],
      baseline: true,
    });
  }

  function drawThermalChart() {
    drawLineChart(el.thermalSpark, {
      windowSec: 60,
      yMin: 20,
      yMax: 100,
      grid: true,
      yTicks: [20, 60, 100],
      series: [
        { field: 'cpuTemp', color: COLORS.warm, fill: COLORS.warmSoft, width: 1.9 },
        { field: 'gpuTemp', color: COLORS.sky, width: 1.7 },
      ],
      baseline: true,
    });
  }

  function drawGpuDetailChart() {
    drawLineChart(el.gpuDetailSpark, {
      windowSec: 60,
      yMin: 0,
      yMax: 100,
      grid: true,
      yTicks: [0, 50, 100],
      series: [{ field: 'gpu', color: COLORS.sky, fill: 'rgba(128, 223, 255, 0.16)', width: 2 }],
      baseline: true,
    });
  }

  function drawMemoryChart() {
    drawLineChart(el.memSpark, {
      windowSec: 60,
      yMin: 0,
      yMax: 100,
      grid: true,
      yTicks: [0, 50, 100],
      series: [{ field: 'mem', color: COLORS.lime, fill: 'rgba(216, 255, 101, 0.15)', width: 1.9 }],
      baseline: true,
    });
  }

  function drawNetworkChart() {
    const data = windowData(60);
    const maxRate = data.reduce((max, point) => Math.max(max, point.netRx || 0, point.netTx || 0), 0);
    drawLineChart(el.netSpark, {
      windowSec: 60,
      yMin: 0,
      yMax: niceMax(Math.max(maxRate, 1024)),
      grid: true,
      yTicks: [0, 50, 100],
      series: [
        { field: 'netRx', color: COLORS.lime, fill: COLORS.limeSoft, width: 1.8 },
        { field: 'netTx', color: COLORS.sky, width: 1.6 },
      ],
      baseline: true,
    });
  }

  function drawHistoryChart() {
    drawLineChart(el.historyChart, {
      windowSec: state.activeWindow,
      axes: true,
      yMin: 0,
      yMax: 100,
      yTicks: [0, 50, 100],
      xTicks: [0, 0.33, 0.66, 1],
      series: [
        { field: 'cpu', color: COLORS.lime, fill: 'rgba(216, 255, 101, 0.14)', width: 1.8 },
        { field: 'gpu', color: COLORS.sky, width: 1.6 },
        { field: 'mem', color: COLORS.muted, width: 1.4, dash: [4, 4] },
      ],
    });
  }

  function drawAllCharts() {
    state.chartRaf = 0;
    drawCpuSpark();
    drawThermalChart();
    drawGpuDetailChart();
    drawMemoryChart();
    drawNetworkChart();
    drawHistoryChart();
  }

  function queueCharts() {
    if (state.chartRaf) return;
    state.chartRaf = requestAnimationFrame(drawAllCharts);
  }

  // ───────────────────────── stream & boot ─────────────────────────

  async function fetchJson(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return response.json();
  }

  async function fetchSnapshot() {
    try {
      const snapshot = await fetchJson('/api/snapshot');
      adoptSnapshot(snapshot);
    } catch {
      // The SSE stream remains the primary transport.
    }
  }

  async function loadInitialHistory() {
    try {
      const payload = await fetchJson('/api/history?limit=180');
      if (Array.isArray(payload.points)) {
        mergeHistory(payload.points);
        queueCharts();
      }
    } catch {
      // The stream will fill the history.
    }
  }

  function connectStream() {
    if (!('EventSource' in window)) {
      setConnection('reconnecting');
      window.setInterval(fetchSnapshot, 2000);
      return;
    }

    setConnection('connecting');
    let source;
    try {
      source = new EventSource('/api/stream');
    } catch {
      setConnection('reconnecting');
      window.setInterval(fetchSnapshot, 2000);
      return;
    }
    state.stream = source;

    source.addEventListener('telemetry', (event) => {
      try {
        adoptSnapshot(JSON.parse(event.data));
      } catch (error) {
        console.warn('Invalid telemetry payload', error);
      }
    });

    source.addEventListener('error', () => {
      if (state.connection !== 'offline') setConnection(state.latest ? 'reconnecting' : 'connecting');
    });

    source.addEventListener('shutdown', () => {
      source.close();
      setConnection('offline');
    });
  }

  function bindInteractions() {
    document.querySelectorAll('.fold').forEach((fold) => {
      fold.addEventListener('toggle', () => {
        if (!fold.open) return;
        requestAnimationFrame(() => {
          queueCharts();
          updateFreshness();
        });
      });
    });

    document.querySelectorAll('.range-toggle button').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll('.range-toggle button').forEach((node) => {
          node.classList.toggle('is-active', node === button);
        });
        state.activeWindow = Number(button.dataset.window) || 60;
        setText(el.summaryHistory, `${state.activeWindow} 秒`);
        queueCharts();
      });
    });

    window.addEventListener('resize', queueCharts, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        updateClock();
        fetchSnapshot();
        queueCharts();
      }
    });

    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(() => queueCharts());
      document.querySelectorAll('canvas').forEach((canvas) => observer.observe(canvas));
    }
  }

  function boot() {
    initMemorySegments();
    initMemoryMap();
    initCoreGrid();
    bindInteractions();
    updateClock();
    setConnection('connecting');
    updateFreshness();

    window.setInterval(() => {
      updateClock();
      updateFreshness();
    }, 1000);

    loadInitialHistory();
    fetchSnapshot();
    connectStream();

    document.fonts?.ready.then(() => queueCharts()).catch(() => {});
    window.setTimeout(queueCharts, 250);
  }

  boot();
})();
