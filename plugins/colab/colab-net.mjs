import { lookup as dnsLookupDefault } from 'node:dns/promises';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { BlockList, createServer, connect, isIP } from 'node:net';
import { dirname, join } from 'node:path';
import tls from 'node:tls';
import { maskProxyUrl, openProxyTunnel, parseProxyUrl, resolveEffectiveProxyConfig, shouldBypassProxy } from '@agy-max/core/proxy.mjs';

const blockedPrivate = new BlockList();
for (const [ip, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) {
  blockedPrivate.addSubnet(ip, prefix, 'ipv4');
}
for (const [ip, prefix] of [['::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  blockedPrivate.addSubnet(ip, prefix, 'ipv6');
}
export function isPrivateAddress(address) {
  const family = isIP(address);
  return !family || blockedPrivate.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

const FAKE_IP_RE = /^198\.(1[89])\.\d{1,3}\.\d{1,3}$/;
const LOOPBACK_NO_PROXY = 'localhost,127.0.0.1,::1,[::1]';
const DOH_TTL_MS = 5 * 60_000;
const DEMOTE_MS = 5 * 60_000;
const DOH_ENDPOINTS = [
  { host: 'dns.google', path: host => `/resolve?name=${encodeURIComponent(host)}&type=A`, headers: { Accept: 'application/json' } },
  { host: 'cloudflare-dns.com', path: host => `/dns-query?name=${encodeURIComponent(host)}&type=A`, headers: { Accept: 'application/dns-json' } }
];

export function isFakeIp(ip) {
  return FAKE_IP_RE.test(String(ip || '').trim());
}

// Strict allowlist: this loopback bridge only tunnels Google Colab & Google Auth TLS traffic.
export function isAllowedColabHost(host) {
  const clean = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  if (!clean || isIP(clean)) return false;
  return clean === 'colab.research.google.com'
    || clean === 'r.colab.dev'
    || clean.endsWith('.r.colab.dev')
    || clean === 'oauth2.googleapis.com'
    || clean === 'accounts.google.com'
    || clean.endsWith('.googleapis.com');
}

function writePrivateAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

function connectTcp(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    let done = false;
    const finish = (err, sock) => {
      if (done) return;
      done = true;
      socket.setTimeout(0);
      if (err) { try { socket.destroy(); } catch {} reject(err); }
      else resolve(sock);
    };
    socket.setTimeout(timeoutMs, () => finish(Error(`连接 ${host}:${port} 超时`)));
    socket.once('error', err => finish(err));
    socket.once('connect', () => finish(null, socket));
  });
}

function fetchHttpsJsonOverSocket(socket, host, path, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({ socket, servername: host });
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      tlsSock.setTimeout(0);
      try { tlsSock.destroy(); } catch {}
      if (err) reject(err);
      else resolve(value);
    };
    tlsSock.setTimeout(timeoutMs, () => finish(Error('DoH 请求超时')));
    tlsSock.once('error', err => finish(err));
    tlsSock.once('secureConnect', () => {
      const hdrs = Object.entries({ 'Accept-Encoding': 'identity', ...(headers || {}) }).map(([k, v]) => `${k}: ${v}`).join('\r\n');
      tlsSock.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n${hdrs ? `${hdrs}\r\n` : ''}\r\n`);
    });
    const chunks = [];
    tlsSock.on('data', chunk => {
      chunks.push(chunk);
      if (chunks.reduce((n, b) => n + b.length, 0) > 65536) finish(Error('DoH 响应过大'));
    });
    tlsSock.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const split = raw.indexOf('\r\n\r\n');
        if (split < 0) return finish(Error('DoH 响应无效'));
        const statusLine = raw.slice(0, raw.indexOf('\r\n'));
        if (!/\s200\b/.test(statusLine)) return finish(Error(`DoH HTTP 错误: ${statusLine}`));
        let body = raw.slice(split + 4);
        if (/transfer-encoding:\s*chunked/i.test(raw.slice(0, split))) {
          // Decode simple HTTP/1.1 chunked framing.
          let decoded = '';
          let rest = body;
          while (rest.length) {
            const idx = rest.indexOf('\r\n');
            if (idx < 0) break;
            const size = parseInt(rest.slice(0, idx).trim(), 16);
            if (!Number.isFinite(size) || size <= 0) break;
            decoded += rest.slice(idx + 2, idx + 2 + size);
            rest = rest.slice(idx + 2 + size + 2);
          }
          body = decoded;
        }
        finish(null, JSON.parse(body));
      } catch (err) { finish(err); }
    });
  });
}

async function queryDohJson(endpoint, targetHost, { upstream, openTunnel = openProxyTunnel, timeoutMs = 6000 } = {}) {
  const path = endpoint.path(targetHost);
  if (upstream) {
    try {
      const sock = await openTunnel(upstream, { targetHost: endpoint.host, targetPort: 443, timeoutMs });
      return await fetchHttpsJsonOverSocket(sock, endpoint.host, path, endpoint.headers, timeoutMs);
    } catch { /* Fall through to direct HTTPS DoH. */ }
  }
  return new Promise((resolve, reject) => {
    const req = https.get({
      hostname: endpoint.host,
      port: 443,
      path,
      headers: endpoint.headers,
      timeout: timeoutMs
    }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(Error(`DoH HTTP ${res.statusCode}`)); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (err) { reject(err); }
      });
    });
    req.once('timeout', () => req.destroy(Error('DoH 请求超时')));
    req.once('error', reject);
  });
}

export function extractValidPublicIpv4(dohJson) {
  const answers = Array.isArray(dohJson?.Answer) ? dohJson.Answer : [];
  return answers
    .filter(item => item?.type === 1 && typeof item.data === 'string')
    .map(item => item.data.trim())
    .filter(ip => isIP(ip) === 4 && !isPrivateAddress(ip) && !isFakeIp(ip));
}

// Local loopback HTTP CONNECT bridge for google-colab-cli:
// 1. Bridges system / Max proxy (including SOCKS5 and macOS System Proxy) to Python requests & websocket-client.
// 2. Strips NODE_USE_ENV_PROXY so Python stops ignoring macOS proxies.
// 3. When local proxy returns 503 or TUN Fake-IP (198.18.x.x) breaks TLS, automatically fails over across
//    upstream proxy / DoH real IPv4 / direct IPv4 without weakening TLS verification or touching system DNS.
export function createColabNetBridge({
  home,
  dataDir,
  env = process.env,
  resolveProxy = () => resolveEffectiveProxyConfig({ home, env, dataDir }),
  dnsLookup = host => dnsLookupDefault(host, { family: 4, all: true }),
  resolveDoh = null,
  openTunnel = openProxyTunnel,
  dialTcp = connectTcp,
  connectTimeoutMs = 8000,
  now = () => Date.now()
} = {}) {
  const proxyFile = dataDir ? join(dataDir, 'colab-proxy.url') : '';
  const dohCache = new Map(); // host -> { ips, expiresAt }
  const demoted = new Map(); // route -> untilMs
  let server = null;
  let starting = null;
  let listenPort = 0;
  let lastRoute = '';
  let lastError = '';
  let closed = false;

  const getUpstreamFor = host => {
    try {
      const cfg = resolveProxy?.();
      if (!cfg?.proxyUrl) return { proxy: null, raw: '' };
      if (cfg.bypass && shouldBypassProxy(`https://${host}:443`, cfg.bypass)) return { proxy: null, raw: '' };
      return { proxy: parseProxyUrl(cfg.proxyUrl), raw: cfg.proxyUrl };
    } catch {
      return { proxy: null, raw: '' };
    }
  };

  async function lookupOsIpv4(host) {
    try {
      const list = await dnsLookup(host);
      return [...new Set((Array.isArray(list) ? list : [list])
        .map(item => (typeof item === 'string' ? item : item?.address))
        .filter(ip => isIP(ip) === 4))];
    } catch {
      return [];
    }
  }

  async function lookupDohIpv4(host, upstream) {
    const cached = dohCache.get(host);
    if (cached && cached.expiresAt > now()) return cached.ips;
    let ips = [];
    if (typeof resolveDoh === 'function') {
      ips = (await resolveDoh(host, { upstream }).catch(() => []))
        .filter(ip => isIP(ip) === 4 && !isPrivateAddress(ip) && !isFakeIp(ip));
    } else {
      for (const endpoint of DOH_ENDPOINTS) {
        try {
          const json = await queryDohJson(endpoint, host, { upstream, openTunnel, timeoutMs: Math.min(connectTimeoutMs, 6000) });
          ips = extractValidPublicIpv4(json);
          if (ips.length) break;
        } catch {}
      }
    }
    if (ips.length) {
      if (dohCache.size >= 64) dohCache.delete(dohCache.keys().next().value);
      dohCache.set(host, { ips, expiresAt: now() + DOH_TTL_MS });
    }
    return ips;
  }

  function orderRoutes(candidates) {
    const t = now();
    const healthy = [];
    const fallen = [];
    for (const route of candidates) {
      const until = demoted.get(route) || 0;
      if (until > t) fallen.push([until, route]);
      else healthy.push(route);
    }
    fallen.sort((a, b) => a[0] - b[0]);
    return [...healthy, ...fallen.map(([, r]) => r)];
  }

  async function openBestTunnel(host) {
    const { proxy: upstream } = getUpstreamFor(host);
    const osIps = await lookupOsIpv4(host);
    const fakeIp = osIps.some(isFakeIp);
    const base = upstream
      ? (fakeIp ? ['upstream', 'doh', 'direct'] : ['upstream', 'direct'])
      : (fakeIp ? ['doh', 'direct'] : ['direct']);
    const order = orderRoutes(base);
    let err = null;

    for (const route of order) {
      try {
        if (route === 'upstream' && upstream) {
          // Pass hostname to upstream proxy so remote proxy resolves it without hitting local Fake-IP.
          const sock = await openTunnel(upstream, { targetHost: host, targetPort: 443, timeoutMs: connectTimeoutMs });
          lastRoute = 'upstream';
          lastError = '';
          return sock;
        }
        if (route === 'doh') {
          const dohUpstream = (demoted.get('upstream') || 0) > now() ? null : upstream;
          const realIps = await lookupDohIpv4(host, dohUpstream);
          if (!realIps.length) throw Error(`DoH 无法解析 ${host}`);
          const sock = await dialTcp(realIps[0], 443, connectTimeoutMs);
          lastRoute = 'doh';
          lastError = '';
          return sock;
        }
        if (route === 'direct') {
          const ip = osIps.find(addr => !isPrivateAddress(addr));
          if (!ip) throw Error(`无法解析 ${host}`);
          const sock = await dialTcp(ip, 443, connectTimeoutMs);
          lastRoute = 'direct';
          lastError = '';
          return sock;
        }
      } catch (e) {
        err = e;
        lastError = `${route}: ${String(e?.message || e)}`;
        demoted.set(route, now() + DEMOTE_MS);
      }
    }
    throw err || Error(`无法连接到 ${host}:443`);
  }

  function handleClient(client) {
    client.setTimeout(30000, () => client.destroy());
    let head = Buffer.alloc(0);
    const onData = async chunk => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) { if (head.length > 8192) client.destroy(); return; }
      client.off('data', onData);
      const [method, target] = head.subarray(0, end).toString('latin1').split(/\s+/);
      const match = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target || '');
      if (method !== 'CONNECT' || !match || Number(match[2]) !== 443 || !isAllowedColabHost(match[1])) {
        return client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      }
      const leftover = head.length > end + 4 ? head.subarray(end + 4) : null;
      try {
        const out = await openBestTunnel(match[1]);
        out.once('error', () => client.destroy());
        client.once('error', () => out.destroy());
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (leftover?.length) out.write(leftover);
        client.setTimeout(0);
        client.pipe(out).pipe(client);
      } catch {
        client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      }
    };
    client.on('data', onData);
    client.on('error', () => {});
  }

  async function ensureStarted() {
    if (closed) throw Error('Colab 网络桥接已关闭');
    if (server && listenPort) return { port: listenPort, url: `http://127.0.0.1:${listenPort}`, proxyFile };
    if (starting) return starting;
    starting = new Promise((resolve, reject) => {
      const srv = createServer(handleClient);
      srv.once('error', err => { starting = null; reject(err); });
      srv.listen(0, '127.0.0.1', () => {
        if (closed) {
          srv.close();
          starting = null;
          reject(Error('Colab 网络桥接已关闭'));
          return;
        }
        server = srv;
        listenPort = srv.address().port;
        const url = `http://127.0.0.1:${listenPort}`;
        if (proxyFile) {
          try { writePrivateAtomic(proxyFile, `${url}\n`); } catch {}
        }
        starting = null;
        resolve({ port: listenPort, url, proxyFile });
      });
      srv.unref?.();
    });
    return starting;
  }

  async function proxyEnv(baseEnv = env) {
    const { url } = await ensureStarted();
    const next = { ...baseEnv };
    // Electron/Node sets NODE_USE_ENV_PROXY=0, which tricks Python urllib.request.getproxies() into skipping OS proxies.
    delete next.NODE_USE_ENV_PROXY;
    delete next.ALL_PROXY;
    delete next.all_proxy;
    next.HTTPS_PROXY = url;
    next.https_proxy = url;
    next.HTTP_PROXY = url;
    next.http_proxy = url;
    next.NO_PROXY = LOOPBACK_NO_PROXY;
    next.no_proxy = LOOPBACK_NO_PROXY;
    return next;
  }

  // Called by colab.mjs when TLS or WebSocket fails after TCP CONNECT (e.g. Fake-IP SSL EOF).
  function reportFailure(reason = '') {
    if (lastRoute) demoted.set(lastRoute, now() + DEMOTE_MS);
    if (reason) lastError = String(reason).slice(0, 200);
    return lastRoute;
  }

  async function inspect(probeHost = 'colab.research.google.com') {
    const { raw } = getUpstreamFor(probeHost);
    const osIps = await lookupOsIpv4(probeHost);
    const fakeIp = osIps.some(isFakeIp);
    const colabDevIps = await lookupOsIpv4('asia-southeast1.prod.r.colab.dev');
    const colabDevFakeIp = colabDevIps.some(isFakeIp);
    return {
      upstreamProxy: raw ? maskProxyUrl(raw) : '',
      osIps,
      isFakeIp: fakeIp,
      colabDevIps,
      colabDevFakeIp,
      activeRoute: lastRoute,
      proxyUrl: listenPort ? `http://127.0.0.1:${listenPort}` : '',
      lastError
    };
  }

  function close() {
    closed = true;
    const srv = server;
    server = null;
    const ownUrl = 'http://127.0.0.1:' + listenPort;
    listenPort = 0;
    if (proxyFile && srv) {
      try { if (readFileSync(proxyFile,'utf8').trim() === ownUrl) unlinkSync(proxyFile); } catch {}
    }
    try { srv?.close?.(); } catch {}
  }

  return {
    proxyFile,
    ensureStarted,
    proxyEnv,
    reportFailure,
    inspect,
    close
  };
}
