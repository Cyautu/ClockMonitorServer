'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { URL } = require('node:url');
const { Monitor, FAST_INTERVAL, SLOW_INTERVAL, HISTORY_LIMIT } = require('./lib/sampler');

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

const monitor = new Monitor();
const sseClients = new Set();
let server;

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendEvent(res, event, payload) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function handleStream(req, res) {
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1500\n\n');
  res.write(': connected\n\n');

  const client = { res, alive: true };
  sseClients.add(client);

  const current = monitor.getSnapshot();
  if (current) sendEvent(res, 'telemetry', current);
  if (monitor.system) sendEvent(res, 'system', monitor.system);

  const heartbeat = setInterval(() => {
    if (!client.alive) return;
    res.write(': pulse\n\n');
  }, 20000);

  req.on('close', () => {
    client.alive = false;
    clearInterval(heartbeat);
    sseClients.delete(client);
  });
}

function serveStatic(req, res, pathname) {
  let relativePath = pathname === '/' ? '/index.html' : pathname;
  relativePath = decodeURIComponent(relativePath);

  // Resolve and confirm the target stays inside the public directory.
  const target = path.resolve(PUBLIC_DIR, `.${relativePath}`);
  if (!target.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    json(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.stat(target, (statError, stat) => {
    if (statError || !stat.isFile()) {
      if (pathname === '/') {
        json(res, 500, { error: 'Dashboard asset is missing.' });
        return;
      }
      json(res, 404, { error: 'Not found' });
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = CONTENT_TYPES[ext] || 'application/octet-stream';
    const cacheControl = ext === '.html' ? 'no-store' : 'public, max-age=120, must-revalidate';

    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
      'Last-Modified': stat.mtime.toUTCString(),
    });

    const stream = fs.createReadStream(target);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
}

function handleRequest(req, res) {
  const base = `http://${req.headers.host || '127.0.0.1'}`;
  let url;
  try {
    url = new URL(req.url, base);
  } catch {
    json(res, 400, { error: 'Bad request' });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...SECURITY_HEADERS, Allow: 'GET, HEAD', 'Content-Length': 0 });
    res.end();
    return;
  }

  if (url.pathname === '/api/stream') {
    handleStream(req, res);
    return;
  }

  if (url.pathname === '/api/health') {
    json(res, 200, {
      ok: true,
      service: 'pulse-monitor',
      uptimeSec: Math.round(process.uptime()),
      connectedClients: sseClients.size,
      sampleIntervalMs: FAST_INTERVAL,
      sensorIntervalMs: SLOW_INTERVAL,
      latestSampleAt: monitor.latest?.timestamp || null,
      historyPoints: monitor.history.length,
      error: monitor.slowError || monitor.gpuError || null,
    });
    return;
  }

  if (url.pathname === '/api/snapshot') {
    const snapshot = monitor.getSnapshot();
    if (!snapshot) {
      json(res, 503, { error: 'Telemetry is warming up.' });
      return;
    }
    json(res, 200, snapshot);
    return;
  }

  if (url.pathname === '/api/history') {
    const limitParam = Number(url.searchParams.get('limit'));
    const limit = Number.isFinite(limitParam) ? Math.min(Math.max(Math.trunc(limitParam), 1), HISTORY_LIMIT) : HISTORY_LIMIT;
    const points = monitor.getHistory().slice(-limit);
    json(res, 200, {
      intervalMs: FAST_INTERVAL,
      generatedAt: Date.now(),
      points,
    });
    return;
  }

  if (url.pathname === '/api/system') {
    json(res, 200, monitor.system);
    return;
  }

  serveStatic(req, res, url.pathname);
}

function broadcast(snapshot) {
  const data = `event: telemetry\ndata: ${JSON.stringify(snapshot)}\n\n`;
  for (const client of sseClients) {
    if (!client.alive) continue;
    try {
      client.res.write(data);
    } catch {
      client.alive = false;
      sseClients.delete(client);
    }
  }
}

function getLanAddresses() {
  const addresses = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      addresses.push({ name, address: entry.address });
    }
  }
  // Prefer private LAN ranges, then everything else (VPN / virtual adapters).
  const score = (address) => {
    if (/^192\.168\./.test(address)) return 0;
    if (/^10\./.test(address)) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
    return 3;
  };
  return addresses.sort((a, b) => score(a.address) - score(b.address));
}

function shutdown(signal) {
  console.log(`\n[monitor] ${signal} received, shutting down...`);
  monitor.stop();
  for (const client of sseClients) {
    try {
      client.res.write('event: shutdown\ndata: {}\n\n');
      client.res.end();
    } catch {
      // Client already disconnected.
    }
  }
  sseClients.clear();
  if (server) {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  } else {
    process.exit(0);
  }
}

async function main() {
  monitor.on('sample', broadcast);
  monitor.on('system', (system) => {
    for (const client of sseClients) {
      if (client.alive) sendEvent(client.res, 'system', system);
    }
  });

  server = http.createServer(handleRequest);
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 70000;
  server.requestTimeout = 15000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });

  monitor.start().catch((error) => {
    console.error('[monitor] telemetry loop failed:', error);
  });

  const displayHost = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
  console.log('');
  console.log('  PULSE / SYSTEM TELEMETRY');
  console.log(`  Local       http://${displayHost}:${PORT}`);
  if (HOST === '0.0.0.0' || HOST === '::') {
    const lanAddresses = getLanAddresses();
    if (lanAddresses.length === 0) {
      console.log('  LAN         no active IPv4 interface detected');
    } else {
      for (const entry of lanAddresses) {
        console.log(`  LAN         http://${entry.address}:${PORT}  (${entry.name})`);
      }
    }
  } else {
    console.log(`  Bound       http://${HOST}:${PORT}`);
  }
  console.log(`  API         http://${displayHost}:${PORT}/api/snapshot`);
  console.log('  Layout      2310 x 1080 landscape, single screen');
  console.log(`  Collector   1s fast loop / ${SLOW_INTERVAL / 1000}s sensor loop`);
  console.log('');
  console.log('  Press Ctrl+C to stop.');
  console.log('');
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (error) => {
  console.error('[monitor] Uncaught exception:', error);
});

main().catch((error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[monitor] Port ${PORT} is already in use. Set PORT to another value.`);
  } else {
    console.error('[monitor] Failed to start:', error);
  }
  process.exit(1);
});
