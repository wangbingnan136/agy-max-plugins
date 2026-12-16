import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { createEgressTunnels } from '../plugins/ssh-remote/remote-egress.mjs';
import { REMOTE_PREP_SCRIPT } from '../plugins/ssh-remote/remote-max.mjs';
import { createServerCache, parseRsyncSentBytes } from '../plugins/ssh-remote/server-cache.mjs';
import { createNodeCache, extractNodeBinaryFromTarGz, isSupportedNode22 } from '../plugins/ssh-remote/node-cache.mjs';
import { createServerDiagnoser, isFakeIpAddress, parseDiagnoseOutput, parseSshGConfig, suggestDirectRule } from '../plugins/ssh-remote/diagnose.mjs';
import { createSshTabsStore, createWindowRelay } from '../plugins/ssh-remote/window-relay.mjs';
import { validateSshDestination } from '../plugins/ssh-remote/lib/ssh-remote.mjs';

function makeFakeElf(arch = 'x64', size = 256, fill = 0x90) {
  const buf = Buffer.alloc(size, fill);
  buf[0] = 0x7f; buf[1] = 0x45; buf[2] = 0x4c; buf[3] = 0x46; // \x7fELF
  buf[4] = 2; // ELFCLASS64
  buf[5] = 1; // ELFDATA2LSB
  buf.writeUInt16LE(arch === 'arm64' ? 183 : 62, 18);
  return buf;
}

// Builds a minimal valid POSIX ustar .tar.gz buffer containing the given { name, data } entries.
function makeTarGz(entries) {
  const blocks = [];
  for (const { name, data } of entries) {
    const content = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const hdr = Buffer.alloc(512, 0);
    hdr.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8');
    hdr.write('0000755\0', 100, 'ascii');
    hdr.write('0000000\0', 108, 'ascii');
    hdr.write('0000000\0', 116, 'ascii');
    hdr.write(content.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
    hdr.write('00000000000\0', 136, 'ascii');
    hdr.fill(0x20, 148, 156); // checksum field spaces before computing
    hdr.write('0', 156, 'ascii');
    hdr.write('ustar\0', 257, 'ascii');
    hdr.write('00', 263, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i];
    hdr.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
    blocks.push(hdr);
    blocks.push(content);
    const rem = content.length % 512;
    if (rem) blocks.push(Buffer.alloc(512 - rem, 0));
  }
  blocks.push(Buffer.alloc(1024, 0)); // two zero EOF blocks
  return gzipSync(Buffer.concat(blocks));
}

test('Opt 1: node-cache verifies official SHASUMS256, extracts ONLY bin/node ELF from tar.gz, caches and pre-pushes', {
  skip: process.platform === 'win32'
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-node-cache-'));
  const cacheDir = join(root, 'cache');
  try {
    assert.equal(isSupportedNode22('v22.15.0'), true);
    assert.equal(isSupportedNode22('v22.13.0'), true);
    assert.equal(isSupportedNode22('v22.12.0'), false);
    assert.equal(isSupportedNode22('v20.18.0'), false);

    const nodeBin = makeFakeElf('x64', 8192, 0x41);
    const expectedNodeSha = createHash('sha256').update(nodeBin).digest('hex');
    const tarGz = makeTarGz([
      { name: 'node-v22.15.0-linux-x64/include/node/node.h', data: '/* huge headers trimmed */'.repeat(100) },
      { name: 'node-v22.15.0-linux-x64/lib/node_modules/npm/index.js', data: 'console.log("npm trimmed");'.repeat(100) },
      { name: 'node-v22.15.0-linux-x64/bin/node', data: nodeBin },
      { name: 'node-v22.15.0-linux-x64/share/doc/README', data: 'docs' }
    ]);
    const tarSha = createHash('sha256').update(tarGz).digest('hex');

    // Direct extractor test: trims everything except bin/node and returns exact raw SHA-256.
    const tarPath = join(root, 'sample.tar.gz');
    const outGz = join(root, 'out.gz');
    writeFileSync(tarPath, tarGz);
    const extracted = await extractNodeBinaryFromTarGz(tarPath, outGz, { arch: 'x64' });
    assert.equal(extracted.sha256, expectedNodeSha);
    assert.equal(extracted.rawSize, nodeBin.length);
    assert.equal(existsSync(outGz), true);

    // Full cache workflow: downloads once, verifies official SHASUMS256, deduplicates concurrent calls.
    let tarFetches = 0;
    const fetchImpl = async url => {
      if (url.endsWith('/index.json')) {
        return { ok: true, status: 200, json: async () => [{ version: 'v23.1.0' }, { version: 'v22.15.0' }, { version: 'v20.18.0' }] };
      }
      if (url.endsWith('/SHASUMS256.txt')) {
        return { ok: true, status: 200, text: async () => `${tarSha}  node-v22.15.0-linux-x64.tar.gz\n` };
      }
      tarFetches++;
      return {
        ok: true, status: 200,
        headers: { get: k => (k.toLowerCase() === 'content-length' ? String(tarGz.length) : null) },
        body: Readable.toWeb(Readable.from([tarGz.subarray(0, 512), tarGz.subarray(512)]))
      };
    };

    let receivedSha = '';
    const nodeCache = createNodeCache({
      cacheDir, fetchImpl,
      sshArgsFor: () => ['--', 'gpu'],
      // Simulate remote sh receiving gzipped node binary after READY and verifying SHA-256.
      spawnProcess: (_ssh, args) => {
        const remoteCmd = args.at(-1);
        assert.match(remoteCmd, new RegExp(expectedNodeSha));
        const helper = `printf 'READY\\n'; got=$(gzip -dc | shasum -a 256 | awk '{print $1}'); printf 'GOT=%s\\n' "$got" >&2; [ "$got" = "${expectedNodeSha}" ] && printf 'INSTALLED\\n' || exit 6`;
        const child = spawn('sh', ['-c', helper], { stdio: ['pipe', 'pipe', 'pipe'] });
        child.stderr.on('data', chunk => {
          const m = /GOT=([0-9a-f]{64})/.exec(String(chunk));
          if (m) receivedSha = m[1];
        });
        return child;
      }
    });

    const [c1, c2] = await Promise.all([nodeCache.ensureCached('x64'), nodeCache.ensureCached('x64')]);
    assert.equal(tarFetches, 1);
    assert.equal(c1.version, 'v22.15.0');
    assert.equal(c1.sha256, expectedNodeSha);
    assert.equal(c2.gzPath, c1.gzPath);
    assert.equal(nodeCache.isCached('x64'), true);

    const events = [];
    const pushed = await nodeCache.pushToHost('gpu', 'x64', { onProgress: ev => events.push(ev) });
    assert.equal(pushed.installed, true);
    assert.equal(pushed.already, false);
    assert.equal(pushed.version, 'v22.15.0');
    assert.equal(receivedSha, expectedNodeSha);
    assert.ok(events.some(e => e.phase === 'uploading' && e.uploadedBytes === pushed.gzSize));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Opt 4: server-cache uses rsync delta against previous remote version and falls back cleanly to gzip on failure', {
  skip: process.platform === 'win32' || spawnSync('sh', ['-c', 'command -v gzip && command -v sha256sum']).status !== 0
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-rsync-delta-'));
  const cacheDir = join(root, 'cache');
  const remoteHome = join(root, 'remote-home');
  mkdirSync(remoteHome, { recursive: true });

  try {
    assert.equal(parseRsyncSentBytes('Total bytes sent: 12,345,678\nTotal bytes received: 42'), 12345678);
    assert.equal(parseRsyncSentBytes('Total sent: 1.50 MB\nsent 1572864 bytes  received 42 bytes'), 1572864);
    assert.equal(parseRsyncSentBytes('Total sent: 2.50 MB\n'), 2621440);

    const oldBin = makeFakeElf('x64', 4096, 0x33);
    const newBin = Buffer.from(oldBin);
    newBin.fill(0x77, 2000, 2200); // small delta patch
    const expectedSha = createHash('sha256').update(newBin).digest('hex');

    // Seed older 2.41.1 binary on remote host.
    const oldDir = join(remoteHome, '.antigravity-hub-server', 'bin', '2.41.1-x64');
    mkdirSync(oldDir, { recursive: true });
    writeFileSync(join(oldDir, 'language_server'), oldBin, { mode: 0o755 });

    const fetchImpl = async url => {
      if (url.endsWith('/releases')) {
        return { ok: true, status: 200, json: async () => [{ version: '2.41.2', execution_id: 'exec2' }] };
      }
      return {
        ok: true, status: 200,
        headers: { get: k => (k.toLowerCase() === 'content-length' ? String(newBin.length) : null) },
        body: Readable.toWeb(Readable.from([newBin]))
      };
    };

    const rsyncCalls = [];
    let failRsync = false;
    const cache = createServerCache({
      cacheDir, fetchImpl, hasRsyncLocal: true,
      sshArgsFor: () => ['--', 'gpu'],
      spawnProcess: (bin, args) => {
        if (bin === 'rsync') {
          rsyncCalls.push(args);
          if (failRsync) {
            return spawn('sh', ['-c', 'echo "rsync failed" >&2; exit 23'], { stdio: ['ignore', 'pipe', 'pipe'] });
          }
          const localSrc = args.at(-2);
          const remoteSpec = args.at(-1);
          const relTarget = remoteSpec.split(':')[1];
          const destPath = join(remoteHome, relTarget);
          return spawn('sh', ['-c', `cp -f "$1" "$2" && printf '  100%%  1.23MB/s\\nTotal bytes sent: 512\\n'`, '_', localSrc, destPath], { stdio: ['ignore', 'pipe', 'pipe'] });
        }
        const remoteCmd = args.at(-1);
        return spawn('sh', ['-c', remoteCmd], { env: { ...process.env, HOME: remoteHome }, stdio: ['pipe', 'pipe', 'pipe'] });
      }
    });

    // 1. Delta path succeeds against 2.41.1 basis.
    const res = await cache.pushToHost('gpu', '2.41.2', 'x64');
    assert.equal(res.installed, true);
    assert.equal(res.method, 'rsync');
    assert.equal(res.prevVersion, '2.41.1');
    assert.equal(res.sentBytes, 512);
    assert.equal(rsyncCalls.length, 1);
    assert.ok(rsyncCalls[0].includes('--inplace') && rsyncCalls[0].includes('--no-whole-file') && rsyncCalls[0].includes('-I'));
    const installed2412 = join(remoteHome, '.antigravity-hub-server', 'bin', '2.41.2-x64', 'language_server');
    assert.equal(createHash('sha256').update(readFileSync(installed2412)).digest('hex'), expectedSha);

    // 2. Remove 2.41.2 and force rsync failure -> seamlessly falls back to gzip stream and installs identical binary!
    rmSync(installed2412);
    failRsync = true;
    const fallback = await cache.pushToHost('gpu', '2.41.2', 'x64');
    assert.equal(fallback.installed, true);
    assert.equal(fallback.already, false);
    assert.equal(fallback.method, undefined);
    assert.equal(createHash('sha256').update(readFileSync(installed2412)).digest('hex'), expectedSha);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Opt 2 & 4: window-relay verifies 37845 tunnel before relogin, records callback errors, and pre-stages server before stopServer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-relay-opt24-'));
  try {
    const events = [];
    let windows = [
      { targetId: 'local', sshHost: '', sshKind: 'local' },
      { targetId: 'win-gpu', sshHost: 'gpu', sshKind: 'ssh' }
    ];
    let loginOutcome = 'ok';
    const hubWindows = {
      list: () => windows,
      cdpSend: async () => ({}),
      pollNow: async () => {},
      evalIn: async (_id, expr) => {
        if (expr.includes('startAccountLogin')) {
          events.push('startAccountLogin');
          if (loginOutcome === 'callback-fail') throw Error('Could not pass the sign-in callback on (Error)');
          return { ok: true };
        }
        if (expr.includes('sshRemote?.getState')) {
          return { connectedHosts: events.includes('stopServer') ? [] : ['gpu'], currentHost: 'gpu' };
        }
        if (expr.includes('sshRemote.stopServer')) {
          events.push('stopServer');
          windows = [{ targetId: 'local', sshHost: '', sshKind: 'local' }];
          return { ok: true };
        }
        if (expr.includes('sshRemote.connect')) {
          events.push('reconnect');
          windows.push({ targetId: 'win-gpu-2', sshHost: 'gpu', sshKind: 'ssh' });
          return { ok: true };
        }
        return '';
      }
    };

    let tunnelOk = false;
    const prestagedCalls = [];
    const relay = createWindowRelay({
      hubWindows,
      tabsStore: createSshTabsStore({ filePath: join(root, 'tabs.json') }),
      validateDestination: validateSshDestination,
      home: root, userDataDir: root,
      sleep: () => Promise.resolve(),
      localServerVersion: () => '2.41.2',
      checkRemoteStatus: async () => ({ version: '1.5.2', enabled: true, serverVersions: ['2.41.1'] }),
      verifySignInTunnel: async () => (tunnelOk
        ? { ok: true, directGoogle: false, tunnelGoogle: true, autoHealed: true }
        : { ok: false, directGoogle: false, tunnelGoogle: false, reason: '37845 隧道不通' }),
      prestageRemoteServer: async (host, ver, opts) => {
        prestagedCalls.push({ host, ver, background: opts.background });
        events.push(`prestage:${ver}:${opts.background ? 'bg' : 'fg'}`);
        return { installed: true };
      }
    });

    // 1. relogin aborts early when 37845 tunnel cannot reach Google.
    await assert.rejects(relay.relogin('gpu'), /37845 隧道不通/);
    assert.equal(events.includes('startAccountLogin'), false);
    assert.match(relay.snapshot('').tabs.find(t => t.host === 'gpu').signInError, /37845 隧道不通/);

    // 2. Once tunnel is healthy, relogin opens sign-in; callback error surfaces actionable retry prompt.
    tunnelOk = true;
    loginOutcome = 'callback-fail';
    await assert.rejects(relay.relogin('gpu'), /登录回调未能传回 gpu/);
    assert.match(relay.snapshot('').tabs.find(t => t.host === 'gpu').signInError, /一键重试/);

    // 3. Successful relogin clears signInError.
    loginOutcome = 'ok';
    const okRes = await relay.relogin('gpu');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.tunnel.autoHealed, true);
    assert.equal(relay.snapshot('').tabs.find(t => t.host === 'gpu').signInError, undefined);

    // 4. checkVersion detects outdated server 2.41.1 -> schedules background prestage for 2.41.2!
    await relay.checkVersion('gpu', { force: true });
    await new Promise(r => setImmediate(r));
    assert.equal(prestagedCalls.some(c => c.host === 'gpu' && c.ver === '2.41.2' && c.background === true), true);
    assert.equal(relay.snapshot('').tabs.find(t => t.host === 'gpu').serverPrestaged, true);

    // 5. Upgrade on a host that wasn't prestaged yet runs prestage BEFORE stopServer!
    windows = [
      { targetId: 'local', sshHost: '', sshKind: 'local' },
      { targetId: 'win-fresh', sshHost: 'fresh', sshKind: 'ssh' }
    ];
    events.length = 0;
    const hub2 = {
      ...hubWindows,
      evalIn: async (_id, expr) => {
        if (expr.includes('sshRemote?.getState')) return { connectedHosts: events.includes('stopServer') ? [] : ['fresh'] };
        if (expr.includes('sshRemote.stopServer')) { events.push('stopServer'); windows = [{ targetId: 'local', sshHost: '', sshKind: 'local' }]; return { ok: true }; }
        if (expr.includes('sshRemote.connect')) { events.push('reconnect'); windows.push({ targetId: 'win-fresh-2', sshHost: 'fresh', sshKind: 'ssh' }); return { ok: true }; }
        return '';
      }
    };
    const relay2 = createWindowRelay({
      hubWindows: hub2,
      tabsStore: createSshTabsStore({ filePath: join(root, 'tabs2.json') }),
      validateDestination: validateSshDestination,
      home: root, userDataDir: root,
      sleep: () => Promise.resolve(),
      localServerVersion: () => '2.41.2',
      prestageRemoteServer: async (_h, ver) => { events.push(`prestage:${ver}`); return { installed: true }; }
    });
    await relay2.upgrade('fresh', 'local', { scope: 'server' });
    assert.ok(events.indexOf('prestage:2.41.2') >= 0 && events.indexOf('prestage:2.41.2') < events.indexOf('stopServer'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Opt 3: createEgressTunnels tracks up/reconnecting state, cancels backoff on restart, and restartAll revives zombies', () => {
  const children = [];
  const changes = [];
  let timers = [];
  const tunnels = createEgressTunnels({
    sshArgsFor: h => ['--', h],
    localPort: () => 5555,
    onChange: (host, state) => changes.push([host, state]),
    setTimer: (fn, delay) => { const t = { fn, delay, cleared: false }; timers.push(t); return t; },
    clearTimer: t => { if (t) t.cleared = true; },
    spawn: () => {
      const listeners = {};
      const child = {
        killed: false,
        once(ev, fn) { listeners[ev] = fn; },
        kill() { this.killed = true; },
        emitExit() { listeners.exit?.(); }
      };
      children.push(child);
      return child;
    }
  });

  tunnels.ensure('gpu-a');
  tunnels.ensure('gpu-b');
  assert.equal(tunnels.state('gpu-a'), 'up');
  assert.deepEqual(tunnels.wantedHosts().sort(), ['gpu-a', 'gpu-b']);

  // Simulate gpu-a dropping -> enters reconnecting with backoff timer.
  children[0].emitExit();
  assert.equal(tunnels.state('gpu-a'), 'reconnecting');
  assert.equal(timers.length, 1);

  // Wake self-healing restartAll() kills zombie gpu-b, cancels gpu-a backoff, immediately spawns 2 fresh tunnels!
  const restarted = tunnels.restartAll();
  assert.deepEqual(restarted.sort(), ['gpu-a', 'gpu-b']);
  assert.equal(timers[0].cleared, true);
  assert.equal(children[1].killed, true);
  assert.equal(children.length, 4);
  assert.equal(tunnels.state('gpu-a'), 'up');
  assert.equal(tunnels.state('gpu-b'), 'up');

  // Stale exit event from the killed old child must NOT clobber the fresh tunnel!
  children[1].emitExit();
  assert.equal(tunnels.state('gpu-b'), 'up');

  tunnels.stopAll();
  assert.equal(tunnels.state('gpu-a'), 'off');
  assert.ok(changes.some(([h, s]) => h === 'gpu-a' && s === 'reconnecting'));
});

test('Opt 5: server diagnoser detects Fake-IP 198.18.x.x even when SSH fails, checks disk/egress/server/Node, and parses check_egress', {
  skip: process.platform === 'win32'
}, async () => {
  assert.equal(isFakeIpAddress('198.18.0.117'), true);
  assert.equal(isFakeIpAddress('198.19.255.1'), true);
  assert.equal(isFakeIpAddress('198.20.0.1'), false);
  assert.equal(isFakeIpAddress('127.0.0.1'), false);
  assert.equal(suggestDirectRule('connect.westd.seetacloud.com'), 'DOMAIN-SUFFIX,seetacloud.com,DIRECT');
  assert.equal(suggestDirectRule('gpu.example.com.cn'), 'DOMAIN-SUFFIX,example.com.cn,DIRECT');
  assert.deepEqual(parseSshGConfig('hostname connect.westd.seetacloud.com\nuser root\nport 34215\nproxyjump none\n'), {
    hostName: 'connect.westd.seetacloud.com', user: 'root', port: 34215, proxyJump: '', proxyCommand: ''
  });

  // Verify REMOTE_PREP_SCRIPT check_egress runs cleanly in real sh.
  const home = mkdtempSync(join(tmpdir(), 'agy-egress-check-'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const script = join(home, 'prep.sh');
  writeFileSync(script, REMOTE_PREP_SCRIPT);
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 7\n', { mode: 0o755 });
  try {
    const out = execFileSync('sh', [script, '37845', 'check_egress'], { env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    const parsed = JSON.parse(out.trim().split('\n').at(-1).replace('AGY_MAX_PREP=', ''));
    assert.equal(parsed.directGoogle, 0);
    assert.equal(parsed.tunnelListening, 0);
    assert.equal(parsed.tunnelGoogle, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }

  // Case A: Fake-IP hijack causing Connection closed on SSH.
  const diagFail = createServerDiagnoser({
    targetOf: h => ({ host: h, port: '' }),
    configOf: () => ({ configFile: '' }),
    localVersion: () => '2.41.1',
    dnsLookup: async () => [{ address: '198.18.0.117' }],
    execute: async (_bin, args) => {
      if (args.includes('-G')) return { stdout: 'hostname connect.westd.seetacloud.com\nuser root\nport 34215\n' };
      throw Object.assign(Error('exit 255'), { code: 255, stderr: 'Connection closed by 198.18.0.117 port 34215' });
    }
  });
  const repA = await diagFail.diagnose('diziyuanmedical');
  assert.equal(repA.overall, 'error');
  assert.equal(repA.target.isFakeIp, true);
  assert.equal(repA.target.directRule, 'DOMAIN-SUFFIX,seetacloud.com,DIRECT');
  const fakeItem = repA.items.find(i => i.id === 'fakeip');
  assert.equal(fakeItem.status, 'warn');
  assert.equal(fakeItem.copyText, 'DOMAIN-SUFFIX,seetacloud.com,DIRECT');
  assert.match(repA.items.find(i => i.id === 'ssh').value, /Fake-IP/);
  assert.ok(repA.actions.includes('recover'));

  // Case B: Online domestic host with low disk & down 37845 tunnel -> suggests repairTunnel.
  const sampleRemote = [
    'AGY_DIAG_BEGIN',
    'arch=x64', 'os=Ubuntu 22.04', 'disk_home=400', 'disk_root=20000',
    'has_rsync=1', 'has_gzip=1', 'needs_proxy=1', 'tunnel_listen=0',
    'direct_google=0', 'tunnel_google=0', 'tunnel_http=',
    'srv_installed=1', 'srv_running=2.41.1', 'srv_has_proxy=1', 'srv_cred_import=1',
    'node_kind=private', 'node_ver=v22.15.0', 'max_ver=1.5.2',
    'AGY_DIAG_END'
  ].join('\n');
  assert.equal(parseDiagnoseOutput(sampleRemote).serverCredImport, true);
  const diagDegraded = createServerDiagnoser({
    targetOf: h => ({ host: h, port: '' }),
    configOf: () => ({ configFile: '' }),
    localVersion: () => '2.41.1',
    dnsLookup: async () => [{ address: '43.136.10.2' }],
    execute: async (_bin, args) => {
      if (args.includes('-G')) return { stdout: 'hostname gpu.example.com\nuser root\nport 22\n' };
      return { stdout: sampleRemote };
    }
  });
  const repB = await diagDegraded.diagnose('gpu');
  assert.equal(repB.overall, 'error');
  assert.equal(repB.items.find(i => i.id === 'disk').status, 'error');
  assert.equal(repB.items.find(i => i.id === 'egress').status, 'warn');
  assert.equal(repB.items.find(i => i.id === 'server').status, 'ok');
  assert.match(repB.items.find(i => i.id === 'server').detail, /rsync 增量升级/);
  assert.match(repB.items.find(i => i.id === 'server').detail, /原生凭证导入标志/);
  assert.ok(repB.actions.includes('repairTunnel'));
});

test('UI: native-ssh-tabs renders reconnecting, stale-off calm text, sign-in retry card, prestaged hint, and diagnose dialog', async () => {
  const source = readFileSync(new URL('../plugins/ssh-remote/native-ssh-tabs.js', import.meta.url), 'utf8');
  const roots = new Map();
  const requests = [];
  const effects = [];
  const hookState = new Map();
  const R = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat() }; },
    useState(init) {
      const key = hookState.get('__cur__') + ':' + hookState.get('__idx__');
      hookState.set('__idx__', hookState.get('__idx__') + 1);
      if (!hookState.has(key)) hookState.set(key, typeof init === 'function' ? init() : init);
      return [hookState.get(key), next => hookState.set(key, typeof next === 'function' ? next(hookState.get(key)) : next)];
    },
    useEffect(fn) { effects.push(fn); },
    useRef: v => ({ current: v }),
    useMemo: fn => fn(),
    useCallback: fn => fn
  };
  const renderNode = (node, path = 'r') => {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map((c, i) => renderNode(c, `${path}.${i}`)).filter(x => x !== null);
    if (typeof node.type === 'function') {
      hookState.set('__cur__', `${path}:${node.type.name}`);
      hookState.set('__idx__', 0);
      return renderNode(node.type({ ...(node.props || {}), children: node.children }), `${path}>${node.type.name}`);
    }
    return { tag: node.type, props: node.props || {}, children: renderNode(node.children, path) };
  };
  const findAll = (tree, pred, out = []) => {
    if (!tree || typeof tree === 'string') return out;
    if (Array.isArray(tree)) { for (const c of tree) findAll(c, pred, out); return out; }
    if (pred(tree)) out.push(tree);
    findAll(tree.children, pred, out);
    return out;
  };
  const textOf = t => (!t ? '' : typeof t === 'string' ? t : Array.isArray(t) ? t.map(textOf).join('') : textOf(t.children));

  let rootElement = null;
  const doc = {
    title: 'Antigravity',
    head: { appendChild() {} },
    body: { appendChild() {} },
    documentElement: { hasAttribute: () => false, setAttribute() {}, removeAttribute() {} },
    createElement: () => ({ isConnected: true, setAttribute() {}, remove() {} }),
    querySelector: sel => (sel.includes('role="navigation"') ? { querySelector: () => ({ parentElement: {} }) } : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
  };
  const ctx = vm.createContext({
    React: R,
    ReactDOM: { createRoot: () => ({ render(el) { rootElement = el; }, unmount() {} }), createPortal: el => el },
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    navigator: { userAgent: 'Antigravity/2.41.2' },
    __agyNativeAdapter: { version: '1.5.2' },
    setTimeout, clearTimeout, setInterval, clearInterval, Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON, RegExp
  });
  vm.runInContext(source, ctx);

  const now = Date.now();
  const mod = ctx.__agyCreateSshProjects({
    isMac: true,
    uiText: zh => zh,
    options: () => ({ sshServerTabs: true }),
    notify() {},
    renderRoot: (key, _p, _b, _s, el) => roots.set(key, el),
    dropRoot: key => roots.delete(key),
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === 'sshTabs.list') {
        return {
          ok: true, currentHost: '', localOpen: true, localEmail: 'me@gmail.com', lastRecoveryAt: now - 1000,
          tabs: [
            { host: 'reconn-box', open: true, reconnecting: true, tunnelState: 'reconnecting', authChecked: true, email: 'me@gmail.com' },
            { host: 'signin-box', open: true, authChecked: true, email: '', signInError: '登录回调未能传回 signin-box' },
            { host: 'upgrade-box', open: true, authChecked: true, email: 'me@gmail.com', serverVersion: '2.41.1', serverPrestaged: true, maxVersion: '1.5.2', maxEnabled: true }
          ],
          availableHosts: [
            { host: 'stale-box', detail: 'root@1.2.3.4', open: false }
          ],
          checks: {
            'stale-box': { status: 'off', at: now - 7200000 } // 2 hours ago (stale!)
          }
        };
      }
      if (method === 'sshTabs.checkSignIn') {
        return { ok: true, host: params.host, tunnel: { ok: false, directGoogle: false, tunnelGoogle: false, reason: '37845 隧道断开' }, signInError: '登录回调未能传回 signin-box' };
      }
      if (method === 'sshServers.diagnose') {
        return {
          ok: true, host: params.host, durationMs: 1400, overall: 'warn', summary: '发现 1 项隐患',
          items: [
            { id: 'fakeip', label: '本机代理 / Fake-IP 检查', status: 'warn', value: '命中虚拟 IP（198.18.0.117）', detail: '代理劫持', fix: '添加直连规则', copyText: 'DOMAIN-SUFFIX,seetacloud.com,DIRECT' }
          ],
          actions: ['repairTunnel']
        };
      }
      return { ok: true };
    }
  });
  const rerender = () => [renderNode(rootElement, 'r'), ...[...roots].map(([k, el]) => renderNode(el, k))];

  mod.sync({ enabled: true });
  await mod.refresh();
  let tree = rerender();

  // 1. Sidebar status clarity: reconnecting vs stale-off calm text!
  const rows = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-row');
  assert.match(textOf(rows.find(r => r.props['data-host'] === 'reconn-box')), /37845 出口隧道重连中/);
  assert.match(textOf(rows.find(r => r.props['data-host'] === 'stale-box')), /未连接（上次离线于 2 小时前）/);

  // 2. Sign-in failed badge opens Sign-in card with 一键重发登录 & 重建 37845 隧道!
  const signinRow = rows.find(r => r.props['data-host'] === 'signin-box');
  const signinBadge = findAll(signinRow, n => n.props?.['data-testid'] === 'agy-ssh-tab-badge')[0];
  assert.equal(textOf(signinBadge), '登录失败');
  signinBadge.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 100, bottom: 40 }) } });
  rerender();
  for (const fn of effects.splice(0)) fn();
  await new Promise(r => setTimeout(r, 0));
  tree = rerender();
  const signinCard = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-host-card')[0];
  assert.match(textOf(signinCard), /一键重发登录/);
  assert.match(textOf(signinCard), /重建 37845 隧道/);

  // 3. Prestaged server shows ~2s instant cutover banner in Upgrade card!
  const upRow = rows.find(r => r.props['data-host'] === 'upgrade-box');
  const upBadge = findAll(upRow, n => n.props?.['data-testid'] === 'agy-ssh-tab-badge')[0];
  upBadge.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 100, bottom: 40 }) } });
  tree = rerender();
  const preHint = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-prestaged-hint')[0];
  assert.ok(preHint);
  assert.match(textOf(preHint), /约 2 秒/);

  // 4. Context menu -> 一键体检 opens DiagnoseDialog with Fake-IP rule & repair button!
  upRow.props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 80, clientY: 120 });
  tree = rerender();
  const diagBtn = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-ctx-diagnose')[0];
  assert.ok(diagBtn);
  diagBtn.props.onClick();
  rerender();
  for (const fn of effects.splice(0)) fn();
  await new Promise(r => setTimeout(r, 0));
  tree = rerender();
  const diagDialog = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-diagnose-dialog')[0];
  assert.ok(diagDialog);
  assert.match(textOf(diagDialog), /198\.18\.0\.117/);
  assert.match(textOf(diagDialog), /复制规则/);
  assert.ok(findAll(diagDialog, n => n.props?.['data-testid'] === 'agy-diag-repair-tunnel').length === 1);

  mod.dispose();
});
