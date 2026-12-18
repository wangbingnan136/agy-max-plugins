import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createEgressTunnels, startEgressProxy } from '../plugins/ssh-remote/remote-egress.mjs';
import { createRemoteMaxInstaller, REMOTE_PREP_SCRIPT } from '../plugins/ssh-remote/remote-max.mjs';
import { createServerCache, isValidLinuxElfHeader, localAntigravityVersion } from '../plugins/ssh-remote/server-cache.mjs';
import { createSshMux, isMuxOnlyError, isTransientSshError } from '../plugins/ssh-remote/ssh-mux.mjs';
import { buildNativeConnectExpr, createSshTabsStore, createWindowRelay } from '../plugins/ssh-remote/window-relay.mjs';
import { validateSshDestination } from '../plugins/ssh-remote/lib/ssh-remote.mjs';

function makeFakeElf(arch = 'x64', size = 256) {
  const buf = Buffer.alloc(size, 0x90);
  buf[0] = 0x7f; buf[1] = 0x45; buf[2] = 0x4c; buf[3] = 0x46; // \x7fELF
  buf[4] = 2; // ELFCLASS64
  buf[5] = 1; // ELFDATA2LSB
  buf.writeUInt16LE(arch === 'arm64' ? 183 : 62, 18);
  return buf;
}

test('buildNativeConnectExpr relays onProgress stages and extends deadline during server download/upload', async () => {
  const expr = buildNativeConnectExpr('gpu', '/tmp/ssh.conf', { optional: true, idleTimeoutMs: 40, installTimeoutMs: 250 });
  const progress = [];
  const runInVm = connectImpl => {
    const sandbox = {
      setTimeout, clearTimeout, Promise, Error, Object, String, Math, RegExp,
      globalThis: null
    };
    sandbox.globalThis = sandbox;
    sandbox.__agySshTabsProgress = ev => progress.push(ev);
    sandbox.sshRemote = { connect: connectImpl };
    return vm.runInNewContext(expr, sandbox);
  };

  // 1. Download/upload progress extends past idleTimeoutMs and succeeds.
  const ok = await runInVm((host, opts) => new Promise(resolve => {
    assert.equal(host, 'gpu');
    assert.equal(opts.configFile, '/tmp/ssh.conf');
    opts.onProgress('Checking gpu…');
    setTimeout(() => opts.onProgress('Downloading the Antigravity server on gpu…'), 15);
    setTimeout(() => opts.onProgress('Uploading the Antigravity server to gpu…'), 60);
    setTimeout(() => opts.onProgress('Starting the Antigravity server on gpu…'), 90);
    setTimeout(() => resolve({ ok: true }), 105);
  }));
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(progress.map(p => p.stage), ['connect', 'serverDownload', 'serverUpload', 'connect']);

  // 2. A silently hung non-install handshake still times out at idleTimeoutMs.
  await assert.rejects(
    runInVm(() => new Promise(() => {})),
    /AGY_SSH_TIMEOUT:connect:0/
  );
});

test('window relay pre-pushes cached remote server after prepare and falls back cleanly on pre-push failure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-relay-prepush-'));
  try {
    const order = [];
    let windows = [{ targetId: 'local', sshHost: '', sshKind: 'local' }];
    const hubWindows = {
      list: () => windows,
      cdpSend: async () => ({}),
      pollNow: async () => {},
      evalIn: async (_id, expr) => {
        if (expr.includes('sshRemote?.connect')) {
          order.push('connect');
          windows.push({ targetId: 'remote-1', sshHost: 'gpu', sshKind: 'ssh' });
          return { ok: true };
        }
        return null;
      }
    };
    let failPrepush = false;
    const relay = createWindowRelay({
      hubWindows,
      tabsStore: createSshTabsStore({ filePath: join(root, 'tabs.json') }),
      validateDestination: validateSshDestination,
      home: root, userDataDir: root, sleep: ms => (ms >= 20000 ? new Promise(() => {}) : Promise.resolve()),
      prepareRemote: async () => { order.push('prepare'); return { google: 0, arch: 'x64', hasServer: 0 }; },
      ensureRemoteServer: async (_host, prep) => {
        order.push(`prepush:${prep.arch}`);
        if (failPrepush) throw Error('cache unavailable');
      }
    });
    await relay.switchTo({ sourceTargetId: 'local', targetHost: 'gpu' });
    assert.deepEqual(order, ['prepare', 'prepush:x64', 'connect']);

    // Even if pre-push throws, native connect still proceeds as fallback.
    order.length = 0;
    windows = [{ targetId: 'local', sshHost: '', sshKind: 'local' }];
    failPrepush = true;
    await relay.switchTo({ sourceTargetId: 'local', targetHost: 'gpu' });
    assert.deepEqual(order, ['prepare', 'prepush:x64', 'connect']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('server cache validates ELF, deduplicates downloads, prunes old entries, and atomically pre-pushes over SSH', {
  skip: process.platform === 'win32' || spawnSync('sh', ['-c', 'command -v gzip && command -v sha256sum']).status !== 0
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-server-cache-'));
  const cacheDir = join(root, 'cache');
  const dataDir = join(root, 'data');
  const remoteHome = join(root, 'remote-home');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(remoteHome, { recursive: true });
  writeFileSync(join(dataDir, 'client-version.json'), JSON.stringify({ version: '2.41.1' }));

  try {
    assert.equal(localAntigravityVersion({ dataDir, env: {} }), '2.41.1');
    assert.equal(localAntigravityVersion({ dataDir, env: { ANTIGRAVITY_SSH_LS_VERSION: '2.42.0' } }), '2.42.0');
    assert.equal(isValidLinuxElfHeader(makeFakeElf('x64'), 'x64'), true);
    assert.equal(isValidLinuxElfHeader(makeFakeElf('x64'), 'arm64'), false);
    assert.equal(isValidLinuxElfHeader(Buffer.from('not-an-elf-binary-at-all'), 'x64'), false);

    const payload = makeFakeElf('x64', 4096);
    const expectedSha = createHash('sha256').update(payload).digest('hex');
    let binaryFetches = 0;
    const fetchImpl = async url => {
      if (url.endsWith('/releases')) {
        return {
          ok: true, status: 200,
          json: async () => [
            { version: '2.41.1', execution_id: 'exec123' },
            { version: '2.41.2', execution_id: 'exec124' },
            { version: '2.41.3', execution_id: 'exec125' }
          ]
        };
      }
      binaryFetches++;
      return {
        ok: true, status: 200,
        headers: { get: name => (name.toLowerCase() === 'content-length' ? String(payload.length) : null) },
        body: Readable.toWeb(Readable.from([payload.subarray(0, 1024), payload.subarray(1024)]))
      };
    };

    const cache = createServerCache({
      cacheDir, dataDir, fetchImpl,
      sshArgsFor: () => ['--', 'gpu'],
      // Run the remote sh -c install command locally against remoteHome.
      spawnProcess: (_ssh, args) => {
        const remoteCmd = args.at(-1);
        return spawn('sh', ['-c', remoteCmd], { env: { ...process.env, HOME: remoteHome }, stdio: ['pipe', 'pipe', 'pipe'] });
      }
    });

    // Deduplicate concurrent cache downloads.
    const [a, b] = await Promise.all([cache.ensureCached('2.41.1', 'x64'), cache.ensureCached('2.41.1', 'x64')]);
    assert.equal(binaryFetches, 1);
    assert.equal(a.sha256, expectedSha);
    assert.equal(b.gzPath, a.gzPath);
    assert.equal(cache.isCached('2.41.1', 'x64'), true);

    // Push to remote host: installs executable binary matching SHA-256.
    const events = [];
    const firstPush = await cache.pushToHost('gpu', '2.41.1', 'x64', { onProgress: ev => events.push(ev) });
    assert.equal(firstPush.installed, true);
    assert.equal(firstPush.already, false);
    assert.ok(events.some(e => e.phase === 'uploading' && e.uploadedBytes === firstPush.gzSize));
    const installedPath = join(remoteHome, '.antigravity-hub-server', 'bin', '2.41.1-x64', 'language_server');
    assert.equal(existsSync(installedPath), true);
    assert.equal(createHash('sha256').update(readFileSync(installedPath)).digest('hex'), expectedSha);
    assert.equal(lstatSync(installedPath).mode & 0o111, 0o111);

    // Second push short-circuits with ALREADY_INSTALLED.
    const secondPush = await cache.pushToHost('gpu', '2.41.1', 'x64');
    assert.equal(secondPush.already, true);

    // A partial transfer can leave a valid ELF magic but no executable.
    writeFileSync(installedPath,payload.subarray(0,4));
    const repaired = await cache.pushToHost('gpu', '2.41.1', 'x64');
    assert.equal(repaired.already, false);
    assert.deepEqual(readFileSync(installedPath),payload);

    // Cache prunes older versions once more than 2 exist.
    await cache.ensureCached('2.41.2', 'x64');
    await new Promise(r => setTimeout(r, 10));
    await cache.ensureCached('2.41.3', 'x64');
    assert.equal(cache.isCached('2.41.3', 'x64'), true);
    assert.equal(cache.isCached('2.41.1', 'x64'), false, 'oldest cached binary pruned');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('egress proxy supports SOCKS5/authenticated upstreams via openTunnel while keeping private IP blocking', async () => {
  const tunnelCalls = [];
  const { Transform } = await import('node:stream');
  const proxy = await startEgressProxy({
    env: { HTTPS_PROXY: 'socks5h://user:pass@127.0.0.1:1080' },
    resolve: async host => (host === 'private.local' ? '192.168.1.5' : '142.250.72.10'),
    openTunnel: async (upstream, opts) => {
      tunnelCalls.push({ protocol: upstream.url.protocol, socks: upstream.socks, targetHost: opts.targetHost, targetPort: opts.targetPort });
      return new Transform({
        transform(chunk, _encoding, done) {
          if (String(chunk) !== 'ping') return done(Error('unexpected tunnel payload'));
          done(null, 'pong');
        }
      });
    }
  });
  const send = text => new Promise((resolve, reject) => {
    const socket = connect(proxy.port, '127.0.0.1', () => socket.write(text));
    let got = '', pingSent = false;
    socket.setTimeout(3000, () => socket.destroy(Error('proxy test timed out')));
    socket.once('error', reject);
    socket.on('data', chunk => {
      got += chunk;
      if (!got.includes('\r\n\r\n')) return;
      if (!got.startsWith('HTTP/1.1 200') || got.includes('pong')) socket.end();
      else if (!pingSent) { pingSent = true; socket.write('ping'); }
    });
    socket.once('close', () => resolve(got));
  });
  try {
    assert.match(await send('CONNECT private.local:443 HTTP/1.1\r\n\r\n'), /^HTTP\/1\.1 403/);
    assert.equal(tunnelCalls.length, 0);
    const ok = await send('CONNECT googleapis.com:443 HTTP/1.1\r\n\r\n');
    assert.match(ok, /^HTTP\/1\.1 200[\s\S]*pong$/);
    assert.deepEqual(tunnelCalls, [{ protocol: 'socks5h:', socks: true, targetHost: '142.250.72.10', targetPort: 443 }]);
  } finally {
    proxy.close();
  }

  // Dedicated egress tunnels explicitly disable ControlMaster so user ~/.ssh/config cannot hijack them.
  const spawned = [];
  const tunnels = createEgressTunnels({
    sshArgsFor: () => ['--', 'gpu'],
    localPort: () => 5555,
    spawn: (_bin, args) => { spawned.push(args); return { once() {}, kill() {} }; }
  });
  tunnels.ensure('gpu');
  assert.ok(spawned[0].includes('ControlMaster=no') && spawned[0].includes('ControlPath=none'));
  tunnels.stopAll();
});

test('remote prep script reports server/arch presence when version is given and pre-exports Node PATH on proxied hosts', { skip: process.platform === 'win32' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-prep-ver-'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const script = join(home, 'prep.sh');
  writeFileSync(script, REMOTE_PREP_SCRIPT);
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 7\n', { mode: 0o755 });
  writeFileSync(join(bin, 'uname'), '#!/bin/sh\n[ "$1" = -s ] && echo Linux || echo x86_64\n', { mode: 0o755 });
  const runPrep = () => JSON.parse(
    execFileSync('sh', [script, '37845', 'prepare', '2.41.1'], { env: { HOME: home, SHELL: '/bin/sh', PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' })
      .trim().split('\n').at(-1).replace('AGY_MAX_PREP=', '')
  );
  try {
    writeFileSync(join(home, '.profile'), '');
    const before = runPrep();
    assert.deepEqual(before, { google: 0, running: 0, stale: 0, arch: 'x64', hasServer: 0, hasNode: 0 });
    // Even before agy-max-node/bin/node exists, proxied env pre-exports agy-max-node/bin on PATH to prevent a first-connect restart.
    const envFile = join(home, '.gemini', 'antigravity', 'agy-max-remote-env.sh');
    const resolvedPath = execFileSync('sh', ['-c', `ANTIGRAVITY_RESOLVING_ENVIRONMENT=1; PATH=/usr/bin . "${envFile}"; printf %s "$PATH"`], { encoding: 'utf8', env: { HOME: home } });
    assert.ok(resolvedPath.startsWith(`${home}/.gemini/antigravity/agy-max-node/bin:`));

    // Once a valid ELF binary is placed, hasServer flips to 1.
    const serverDir = join(home, '.antigravity-hub-server', 'bin', '2.41.1-x64');
    mkdirSync(serverDir, { recursive: true });
    writeFileSync(join(serverDir, 'language_server'), makeFakeElf('x64'));
    chmodSync(join(serverDir, 'language_server'), 0o755);
    assert.equal(runPrep().hasServer, 1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('sshMux reuses short ControlPath on POSIX, stays disabled on Windows, and remote-max retries transient/mux 255 failures once', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-mux-'));
  try {
    const winMux = createSshMux({ platform: 'win32' });
    assert.equal(winMux.supported, false);
    assert.deepEqual(winMux.argsFor('gpu'), []);

    const exits = [];
    const mux = createSshMux({
      platform: 'darwin',
      tmpDir: '/tmp',
      execFile: (_bin, args, _opts, cb) => { exits.push(args); cb?.(); }
    });
    const args = mux.argsFor('diziyuanmedical', { configFile: '' });
    assert.ok(args.includes('ControlMaster=auto'));
    assert.ok(args.includes('ControlPersist=5m'));
    const cp = args.find(a => a.startsWith('ControlPath=')).slice('ControlPath='.length);
    assert.ok(cp.length <= 84, `ControlPath must fit SUN_LEN: ${cp}`);
    assert.deepEqual(mux.argsFor('colab-a', { disabled: true }), ['-o', 'ControlMaster=no', '-o', 'ControlPath=none']);
    mux.closeAll();
    assert.equal(exits.some(a => a.includes('-O') && a.includes('exit')), true);

    assert.equal(isMuxOnlyError('Control socket connect(/tmp/x): Connection refused'), true);
    assert.equal(isTransientSshError('Connection closed by 198.18.0.117 port 34215'), true);

    // remote-max retries once on stale mux socket (disabling mux on retry) and on transient Connection closed (except batch probe).
    const calls = [];
    const install = createRemoteMaxInstaller({
      targetOf: () => ({ host: 'gpu', port: '' }),
      configOf: () => ({ configFile: '' }),
      sshMux: mux,
      retryDelayMs: 0,
      execute: (_ssh, sshArgs) => {
        calls.push(sshArgs);
        if (calls.length === 1) {
          return Promise.reject(Object.assign(Error('exit 255'), { code: 255, stderr: 'Control socket connect(/tmp/x): Connection refused' }));
        }
        return Promise.resolve({ stdout: 'AGY_MAX_PREP={"google":1,"running":0,"stale":0}\n' });
      }
    });
    const prep = await install.prepare('gpu');
    assert.equal(prep.google, 1);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].includes('ControlMaster=auto'));
    assert.ok(calls[1].includes('ControlMaster=no'), 'retry after mux failure bypasses dead socket');

    // Batch probe must NOT retry Connection closed on stopped hosts.
    let probeAttempts = 0;
    const probeInstall = createRemoteMaxInstaller({
      targetOf: () => ({ host: 'stopped', port: '' }),
      configOf: () => ({ configFile: '' }),
      sshMux: mux,
      retryDelayMs: 0,
      execute: () => {
        probeAttempts++;
        return Promise.reject(Object.assign(Error('exit 255'), { code: 255, stderr: 'Connection closed by 198.18.0.20 port 34215' }));
      }
    });
    await assert.rejects(probeInstall.probe('stopped'), /连不上 stopped/);
    assert.equal(probeAttempts, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('upload handshake bounds silent sessions and distinguishes split ALREADY_INSTALLED', async () => {
  const { EventEmitter } = await import('node:events');
  const { waitForUploadReady } = await import('../plugins/ssh-remote/ssh-mux.mjs');
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  let kills = 0;
  child.kill = () => { kills++; child.emit('close', 1); };
  const ready = waitForUploadReady(child, 1000);
  child.stdout.emit('data', 'not READY\nALREADY');
  child.stdout.emit('data', '_INSTALLED\r\n');
  assert.equal(await ready, 'already');
  assert.equal(kills, 0);
  assert.equal(await waitForUploadReady(child, 10), 'timeout');
  assert.equal(kills, 1);
  assert.equal(child.stdout.listenerCount('data'),0);
});
