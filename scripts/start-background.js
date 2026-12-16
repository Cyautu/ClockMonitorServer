#!/usr/bin/env node
'use strict';

/**
 * Starts server.js as a detached, windowless background process.
 * This intentionally uses only Node built-ins so the project has no runtime
 * dependencies and can be launched from a shortcut or a login task.
 */

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const CHECK_HOST = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
const LOG_DIR = path.join(ROOT, 'logs');
const OUT_LOG = path.join(LOG_DIR, 'server.log');
const ERR_LOG = path.join(LOG_DIR, 'server.err.log');
const PID_FILE = path.join(ROOT, '.pulse-monitor.pid');
const BASE_URL = `http://${CHECK_HOST}:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPortOpen(timeout = 450) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: CHECK_HOST, port: PORT });
    const finish = (open) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function readHealth() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const response = await fetch(`${BASE_URL}/api/health`, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timeout);
    if (!response.ok) return null;
    const data = await response.json();
    return data?.service === 'pulse-monitor' ? data : null;
  } catch {
    return null;
  }
}

function getLanEndpoints() {
  const endpoints = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      endpoints.push({ name, address: entry.address });
    }
  }
  const score = (address) => {
    if (/^192\.168\./.test(address)) return 0;
    if (/^10\./.test(address)) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
    return 3;
  };
  return endpoints.sort((a, b) => score(a.address) - score(b.address));
}

function printEndpoints(prefix = 'Dashboard') {
  console.log(`${prefix}: ${BASE_URL}`);
  if (HOST === '0.0.0.0' || HOST === '::') {
    for (const endpoint of getLanEndpoints()) {
      console.log(`LAN:       http://${endpoint.address}:${PORT}  (${endpoint.name})`);
    }
  }
}

function tailFile(file, lines = 16) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return '';
  }
}

async function main() {
  if (await isPortOpen()) {
    const health = await readHealth();
    if (health) {
      console.log('PULSE is already running.');
      printEndpoints();
      return;
    }
    throw new Error(`Port ${PORT} is in use by another process. Set PORT to another value or use npm run stop.`);
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const stdoutFd = fs.openSync(OUT_LOG, 'w');
  const stderrFd = fs.openSync(ERR_LOG, 'w');

  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', stdoutFd, stderrFd],
    env: { ...process.env, PORT: String(PORT), HOST },
  });

  // The child owns duplicate handles after spawn; the launcher can let go.
  fs.closeSync(stdoutFd);
  fs.closeSync(stderrFd);
  child.unref();
  fs.writeFileSync(PID_FILE, `${child.pid}\n`, 'ascii');

  await sleep(1400);
  const health = await readHealth();
  if (!health) {
    const errorTail = tailFile(ERR_LOG);
    const outputTail = tailFile(OUT_LOG);
    console.error(`PULSE was launched (PID ${child.pid}) but did not answer at ${BASE_URL}.`);
    if (errorTail) console.error(errorTail);
    if (outputTail) console.error(outputTail);
    process.exitCode = 1;
    return;
  }

  console.log(`PULSE is running in the background (PID ${child.pid}).`);
  printEndpoints();
  console.log(`Logs:      ${OUT_LOG}`);
  console.log(`Sampling:  ${health.sampleIntervalMs} ms / sensors ${health.sensorIntervalMs} ms`);
  console.log('Stop with: npm run stop');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
