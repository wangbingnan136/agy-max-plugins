import { spawn as spawnProcess } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { BlockList, createServer, connect, isIP } from 'node:net';
import { openProxyTunnel, parseProxyUrl, resolveEffectiveProxyConfig, shouldBypassProxy } from '@agy-max/core/proxy.mjs';

// Port the Antigravity server on an SSH host uses as its HTTPS proxy; the tunnel forwards it here.
export const REMOTE_EGRESS_PORT = 37845;

// Loopback, private, link-local, CGNAT and unique-local ranges: remote users must not reach this desktop's network.
const blocked = new BlockList();
for (const [ip, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) {
  blocked.addSubnet(ip, prefix, 'ipv4');
}
for (const [ip, prefix] of [['::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  blocked.addSubnet(ip, prefix, 'ipv6');
}
export function isPrivateAddress(address) {
  const family = isIP(address);
  return !family || blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

function parseEnvUpstream(env) {
  for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    const raw = env?.[key];
    if (!raw) continue;
    try { return { proxy: parseProxyUrl(raw), bypass: env?.NO_PROXY || env?.no_proxy || '' }; } catch {}
  }
  return { proxy: null, bypass: '' };
}

function defaultUpstreamResolver({ env, home, dataDir, useSystemProxy }) {
  if (!useSystemProxy) return () => parseEnvUpstream(env);
  return () => {
    const cfg = resolveEffectiveProxyConfig({ home, env, dataDir });
    if (!cfg?.proxyUrl) return { proxy: null, bypass: cfg?.bypass || '' };
    try { return { proxy: parseProxyUrl(cfg.proxyUrl), bypass: cfg.bypass || '' }; }
    catch { return { proxy: null, bypass: '' }; }
  };
}

// HTTPS-only (CONNECT) proxy for the SSH tunnel. It leaves this desktop the way the local language
// server does: through Max/env/system proxy (HTTP, HTTPS or SOCKS5), or directly (TUN/system routing).
export function startEgressProxy({
  env,
  home,
  dataDir,
  resolve = host => lookup(host).then(r => r.address),
  resolveUpstream,
  openTunnel = openProxyTunnel
} = {}) {
  const hasExplicitEnv = env !== undefined;
  const effectiveEnv = hasExplicitEnv ? env : process.env;
  const getUpstream = resolveUpstream || defaultUpstreamResolver({
    env: effectiveEnv,
    home,
    dataDir,
    useSystemProxy: !hasExplicitEnv || Boolean(home || dataDir)
  });
  let closed = false;
  const clients = new Set();
  const server = createServer(client => {
    if (closed) { client.destroy(); return; }
    clients.add(client);
    let outbound;
    client.once('close', () => {
      clients.delete(client);
      outbound?.destroy();
    });
    client.setTimeout(30000, () => client.destroy());
    let head = Buffer.alloc(0);
    const onData = async chunk => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) { if (head.length > 8192) client.destroy(); return; }
      client.off('data', onData);
      const [method, target] = head.subarray(0, end).toString('latin1').split(/\s+/);
      const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target || '');
      if (method !== 'CONNECT' || !m || Number(m[2]) !== 443) return client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      try {
        const address = isIP(m[1]) ? m[1] : await resolve(m[1]);
        if (closed || client.destroyed) return;
        if (isPrivateAddress(address)) return client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        const resolved = getUpstream() || {};
        const upstream = resolved.proxy && !(resolved.bypass && shouldBypassProxy(`https://${m[1]}:443`, resolved.bypass))
          ? resolved.proxy
          : null;
        const leftover = head.length > end + 4 ? head.subarray(end + 4) : null;
        if (upstream && (upstream.socks || upstream.url.protocol !== 'http:' || upstream.authentication)) {
          // Pin the checked IP address so the upstream proxy cannot re-resolve the hostname to a private address.
          const targetHost = upstream.socks ? address : (isIP(address) === 6 ? `[${address}]` : address);
          const out = await openTunnel(upstream, { targetHost, targetPort: 443, timeoutMs: 30000 });
          if (closed || client.destroyed) { out.destroy(); return; }
          outbound = out;
          out.once('error', () => client.destroy());
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (leftover) out.write(leftover);
          client.setTimeout(0);
          client.pipe(out).pipe(client);
          return;
        }
        const plainHttp = upstream ? { host: upstream.url.hostname.replace(/^\[|\]$/g, ''), port: Number(upstream.url.port) || 80 } : null;
        const out = plainHttp ? connect(plainHttp.port, plainHttp.host) : connect(443, address);
        outbound = out;
        out.once('error', () => client.destroy());
        out.once('connect', () => {
          if (plainHttp) {
            // Pin the checked address; the upstream must not resolve the hostname a second time.
            const pinned = isIP(address) === 6 ? `[${address}]:443` : `${address}:443`;
            out.write(`CONNECT ${pinned} HTTP/1.1\r\nHost: ${pinned}\r\n\r\n`);
          } else client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (leftover) out.write(leftover);
          client.setTimeout(0);
          // With an unauthenticated plain HTTP upstream its own "200" reply reaches the client unchanged.
          client.pipe(out).pipe(client);
        });
      } catch { client.destroy(); }
    };
    client.on('data', onData);
    client.on('error', () => {});
  });
  return new Promise((resolveStart, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveStart({
      port: server.address().port,
      close() {
        if (closed) return;
        closed = true;
        server.close();
        for (const client of clients) client.destroy();
      }
    }));
  });
}

// One `ssh -R` per host, kept alive while wanted; the Antigravity server on the host reaches Google through it.
export function createEgressTunnels({
  sshArgsFor,
  localPort,
  remotePort = REMOTE_EGRESS_PORT,
  ssh = 'ssh',
  spawn = spawnProcess,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onChange = () => {}
}) {
  const tunnels = new Map(); // host -> { child, wanted, delay, timer, startedAt, gen }
  const notify = (host, state) => { try { onChange(host, state); } catch {} };

  function clearPendingTimer(entry) {
    if (entry?.timer) {
      try { clearTimer(entry.timer); } catch {}
      entry.timer = null;
    }
  }

  function start(host) {
    const entry = tunnels.get(host);
    if (!entry?.wanted || entry.child) return;
    clearPendingTimer(entry);
    const gen = (entry.gen || 0) + 1;
    entry.gen = gen;
    // Dedicated -N -R process: never ride a shared ControlMaster socket that exits independently.
    const args = ['-N', '-T', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15',
      '-o', 'ServerAliveCountMax=3', '-o', 'StrictHostKeyChecking=yes', '-o', 'ControlMaster=no', '-o', 'ControlPath=none',
      '-R', `127.0.0.1:${remotePort}:127.0.0.1:${localPort()}`, ...sshArgsFor(host)];
    let child;
    const failed = () => {
      // Node may emit error and exit for one process, or only error if spawn failed.
      if (entry.gen !== gen) return;
      entry.gen++;
      entry.child = null;
      if (!entry.wanted) { notify(host, 'off'); return; }
      notify(host, 'reconnecting');
      entry.delay = Date.now() - entry.startedAt > 60000 ? 2000 : Math.min((entry.delay || 1000) * 2, 60000);
      entry.timer = setTimer(() => {
        entry.timer = null;
        start(host);
      }, entry.delay);
      entry.timer?.unref?.();
    };
    entry.startedAt = Date.now();
    try {
      child = spawn(ssh, args, { stdio: 'ignore', windowsHide: true });
    } catch { failed(); return; }
    entry.child = child;
    child.once('error', failed);
    child.once('exit', failed);
    notify(host, 'up');
  }

  function restart(host) {
    let entry = tunnels.get(host);
    if (!entry) {
      entry = { child: null, wanted: true, delay: 0, timer: null, startedAt: 0, gen: 0 };
      tunnels.set(host, entry);
    }
    entry.wanted = true;
    entry.delay = 0;
    clearPendingTimer(entry);
    entry.gen = (entry.gen || 0) + 1;
    const old = entry.child;
    entry.child = null;
    try { old?.kill?.(); } catch {}
    start(host);
  }

  return {
    ensure(host) {
      if (!tunnels.has(host)) tunnels.set(host, { child: null, wanted: true, delay: 0, timer: null, startedAt: 0, gen: 0 });
      const entry = tunnels.get(host);
      entry.wanted = true;
      start(host);
    },
    restart,
    restartAll() {
      const restarted = [];
      for (const [host, entry] of tunnels.entries()) {
        if (!entry.wanted) continue;
        restart(host);
        restarted.push(host);
      }
      return restarted;
    },
    wantedHosts: () => [...tunnels.entries()].filter(([, entry]) => entry.wanted).map(([host]) => host),
    active: host => Boolean(tunnels.get(host)?.child),
    state: host => {
      const entry = tunnels.get(host);
      if (!entry?.wanted) return 'off';
      return entry.child ? 'up' : 'reconnecting';
    },
    stop(host) {
      const entry = tunnels.get(host);
      if (!entry) return;
      entry.wanted = false;
      clearPendingTimer(entry);
      entry.gen = (entry.gen || 0) + 1;
      try { entry.child?.kill?.(); } catch {}
      entry.child = null;
      tunnels.delete(host);
      notify(host, 'off');
    },
    stopAll() {
      for (const [host, entry] of tunnels.entries()) {
        entry.wanted = false;
        clearPendingTimer(entry);
        entry.gen = (entry.gen || 0) + 1;
        try { entry.child?.kill?.(); } catch {}
        entry.child = null;
        notify(host, 'off');
      }
      tunnels.clear();
    }
  };
}
