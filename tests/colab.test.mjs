import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import vm from 'node:vm';
import { corePath } from '../scripts/core-path.mjs';
import {
  COLAB_LINK_PREFIX,
  colabErrorMessage,
  createColab,
  findColabCli,
  findUv,
  normalizeColabHosts,
  parseColabAuthUrl,
  parseColabSessions,
  parseColabUsage,
  parseColabWhoamiEmail,
  renderColabSshConfig
} from '../plugins/colab/colab.mjs';
import {
  COLAB_GATEWAY_SSHD_SETUP,
  DEFAULT_LOCAL_PORT_START,
  REMOTE_GATEWAY_SSHD_PORT,
  allocateLocalPort,
  assertLocalPortFree,
  clearSavedAuthorizedKeys,
  createLocalForwardTransport,
  ensureHostKey,
  formatSshCommand,
  generateGatewayPassword,
  readSavedAuthorizedKeys,
  sanitizeAuthorizedKeys,
  saveAuthorizedKeys
} from '../plugins/colab/colab-gateway.mjs';
import { createColabNetBridge, extractValidPublicIpv4, isAllowedColabHost } from '../plugins/colab/colab-net.mjs';
import { createColabDiagnoser } from '../plugins/colab/colab-diagnose.mjs';
import { colabRcloneConfig, summarizeRcloneDriveRemotes } from '../plugins/colab/colab-rclone.mjs';
import { COLAB_IDLE_PROBE } from '../plugins/colab/colab-idle.mjs';

const USAGE = 'Current balance: 723.54 compute units\nUsage rate: 1.76/hr\nActive assignments: 1\n';
const AUTH_PROMPT = '\nTo authorize colab-cli, visit this URL in any browser:\n\n  https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x\n\n';
const MOUNT_PROMPT = '\n[colab] REQUIRED: Google Drive Authorization needed.\nPlease visit:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?access_type=offline&state=x\n\nPress Enter after you have granted access... ';
const SESSIONS = '[colab] Pruned 1 stale local session(s).\n[colab-a100] gpu-a100-s-usw1b2-abc123 | Hardware: A100 | Shape: Standard | Variant: GPU\n[?] gpu-t4-s-usw1b2-orphan | Hardware: T4 | Shape: Standard | Variant: GPU\n';
const FAKE_HOST_KEY = {
  privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nfixture-private\n-----END OPENSSH PRIVATE KEY-----\n',
  publicKey: `ssh-ed25519 ${'B'.repeat(68)} agy-colab-fixture`
};
const hasSsh = spawnSync('ssh', ['-V']).status === 0;
const hasSshKeygen = spawnSync('ssh-keygen', ['-?']).status !== null;
const posixOnly = process.platform === 'win32' && 'Colab SSH config requires POSIX paths';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'agy-colab-'));
  const home = join(root, 'home');
  const dataDir = join(root, 'data');
  const bin = join(root, 'bin');
  for (const dir of [join(home, '.ssh'), dataDir, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, '.ssh', 'agy-max_ed25519'), 'private');
  writeFileSync(join(home, '.ssh', 'agy-max_ed25519.pub'), 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyOnlyForTests antigravity-max\n');
  const colabBin = join(bin, 'colab');
  writeFileSync(colabBin, '#!/bin/sh\necho "$@"\n');
  chmodSync(colabBin, 0o755);
  const uvBin = join(bin, 'uv');
  writeFileSync(uvBin, '#!/bin/sh\necho "installed $@"\n');
  chmodSync(uvBin, 0o755);
  return {
    root, home, dataDir, bin, colabBin, uvBin,
    conf: join(home, '.ssh', 'agy-max-colab.conf'),
    store: join(dataDir, 'colab-sessions.json'),
    log: join(dataDir, 'colab-ssh.log'),
    clean: () => rmSync(root, { recursive: true, force: true })
  };
}

function fakeTransport() {
  const active = new Map();
  const events = [];
  return {
    type: 'local-forward',
    events,
    async open(alias, opts) {
      events.push({ op: 'open', alias, ...opts });
      const ep = {
        type: 'local-forward',
        host: '127.0.0.1',
        port: opts.localPort,
        user: 'root',
        command: formatSshCommand(opts.localPort),
        connected: true
      };
      active.set(alias, ep);
      return ep;
    },
    close(alias) {
      events.push({ op: 'close', alias });
      active.delete(alias);
    },
    closeAll() {
      for (const alias of [...active.keys()]) this.close(alias);
    },
    get: alias => active.get(alias) || null,
    isOpen: alias => active.has(alias)
  };
}

const writeStore = (file, names) => writeFileSync(file, JSON.stringify(Object.fromEntries(names.map(name => [name, { name, endpoint: `runtime-${name}`, accelerator: 'A100' }])), null, 2));

const noSessions = '[colab] No active sessions found on server.\n';
function cloudFixture(f, args, state) {
  if (args.includes('usage')) return { stdout: USAGE.replace('assignments: 1', 'assignments: ' + (state.remaining || 0)) };
  if (args.includes('whoami')) return { stdout: 'Email: ' + (state.email || 'compute@example.test') + '\n' };
  if (args.includes('sessions')) {
    if (state.sessionsError) throw Error('network down');
    const records = existsSync(f.store) ? JSON.parse(readFileSync(f.store)) : {};
    const lines = Object.values(records).filter(s => !state.stopped?.includes(s.endpoint))
      .map(s => '[?] ' + s.endpoint + ' | Hardware: T4 | Shape: Standard | Variant: GPU');
    return { stdout: state.sessions ?? (lines.join('\n') || noSessions) };
  }
  if (args.includes('stop')) {
    if (!state.stopIgnored) (state.stopped ||= []).push(args.at(-1));
    return { stdout: '[colab] Session terminated.' };
  }
}

function fakeExecute(f, calls, state) {
  return (file, args) => {
    const line = [file, ...args].join(' ');
    calls.push(line);
    const stdinCapture = { value: '' };
    let result;
    if (file.endsWith('uv')) {
      result = Promise.resolve({ stdout: 'installed google-colab-cli' });
    } else if (args.includes('usage')) {
      result = state.signedIn !== false ? Promise.resolve(state.statusOnly ? { stdout: USAGE } : cloudFixture(f, args, state)) : Promise.reject(Object.assign(Error('exit 1'), { stderr: AUTH_PROMPT }));
    } else if (args.some(arg => ['sessions', 'whoami', 'stop'].includes(arg))) {
      result = Promise.resolve().then(() => cloudFixture(f, args, state));
    } else if (args.includes('new')) {
      state.stopped = [];
      if (state.newError) {
        if (state.sessionsAfterError) state.sessions = state.sessionsAfterError;
        result = Promise.reject(Object.assign(Error('exit 1'), { stderr: state.newError }));
      } else {
        writeStore(f.store, [args[args.indexOf('-s') + 1]]);
        result = Promise.resolve({ stdout: '' });
      }
    } else if (args.includes('exec')) {
      const key = `AGY_HOST_KEY ssh-ed25519 ${'A'.repeat(68)} fixture\n`;
      result = args.includes('125')
        ? (state.flushError ? Promise.reject(Error('Drive upload did not finish')) : Promise.resolve({ stdout: state.flushUnconfirmed ? '' : 'AGY_DRIVE_FLUSHED\n' }))
        : Promise.resolve({ stdout: key });
    } else if (args.at(-1) === 'true' && state.linkError) {
      writeFileSync(f.log, state.linkError);
      result = Promise.reject(Object.assign(Error('exit 255'), { stderr: '' }));
    } else {
      const command = String(args.at(-1));
      const encoded = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      const decoded = encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : command;
      if (decoded.includes('AGY_GATEWAY_SSHD_READY')) {
        result = Promise.resolve().then(() => {
          (state.gatewayPayloads ||= []).push(stdinCapture.value ? JSON.parse(stdinCapture.value) : null);
          return { stdout: 'AGY_GATEWAY_SSHD_READY 1\n' };
        });
      } else if (decoded.includes('fusermount3 -u')) {
        result = Promise.resolve({ stdout: state.rcloneFlushed ? 'AGY_DRIVE_FLUSHED\n' : '' });
      } else if (decoded.includes('/root/.ssh/authorized_keys')) {
        result = Promise.resolve({ stdout: state.remoteAuthorizedKeys === undefined ? '' : 'AGY_AUTHORIZED_KEYS\n' + state.remoteAuthorizedKeys });
      } else if (decoded.includes('/proc')) {
        result = state.probeError ? Promise.reject(Error('probe failed')) : Promise.resolve({ stdout: command.endsWith(" 'baseline'") ? '["1:234:docker-init"]' : state.idle ? 'idle\n' : 'busy\n' });
      } else if (decoded.includes('AGY_WORKSPACE_READY')) {
        result = Promise.resolve({ stdout: 'AGY_WORKSPACE_READY\n' });
      } else if (decoded.includes('official-dropped')) {
        const mode = state.driveState || (state.mounted ? 'official' : 'none');
        result = Promise.resolve({ stdout: `${mode}\n` });
      } else {
        result = Promise.resolve({ stdout: '' });
      }
    }
    result.child = {
      stdin: {
        on() {},
        end(v) { if (typeof v === 'string') stdinCapture.value = v; }
      }
    };
    return result;
  };
}

function fakeMount(state) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.emit('close', null);
    child.stdin = {
      write: () => {
        state.continued = true;
        setImmediate(() => {
          state.driveState = 'official';
          child.stdout.write('[colab] Credentials propagated. Resuming mount...\nMounted at /content/drive\n');
          child.emit('close', 0);
        });
      }
    };
    state.mounts = (state.mounts || 0) + 1;
    setImmediate(() => child.stderr.write(MOUNT_PROMPT));
    return child;
  };
}

function makeColabOpts(f, calls, state, extra = {}) {
  const transport = extra.transport || fakeTransport();
  return {
    home: f.home,
    dataDir: f.dataDir,
    platform: 'darwin',
    env: { PATH: f.bin },
    execute: fakeExecute(f, calls, state),
    ssh: 'ssh',
    transport,
    checkPortFree: async () => true,
    ensureHostKeyFn: async () => FAKE_HOST_KEY,
    ...extra
  };
}

test('Colab CLI output: balance, sign-in link, sessions and the reasons it gives', () => {
  assert.deepEqual(parseColabUsage(USAGE), { balance: 723.54, ratePerHour: 1.76, assignments: 1 });
  assert.equal(parseColabUsage('Traceback ...'), null);
  assert.equal(parseColabAuthUrl(AUTH_PROMPT), 'https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x');
  assert.equal(parseColabAuthUrl('no link'), '');
  assert.deepEqual(parseColabSessions(SESSIONS), [
    { name: 'colab-a100', endpoint: 'gpu-a100-s-usw1b2-abc123' },
    { name: '?', endpoint: 'gpu-t4-s-usw1b2-orphan' }
  ]);
  assert.match(colabErrorMessage('[colab] Forbidden (HTTP 403): the server refused this request'), /issues\/320/);
  assert.match(colabErrorMessage("[colab] Backend rejected accelerator 'H100'."), /没有这种 GPU 的额度/);
  // T4 High-RAM 503 never recommends switching to T4; L4 never claims High-RAM is unavailable.
  const t4Hm = colabErrorMessage('[colab] Backend returned HTTP 503 while allocating T4.', 'fallback', { gpu: 'T4', highMem: true });
  assert.match(t4Hm, /T4 大内存机器（HTTP 503）/);
  assert.match(t4Hm, /改选 L4 后重试/);
  assert.doesNotMatch(t4Hm, /改选 T4/);
  const l4Hm = colabErrorMessage('[colab] --high-mem ignored\n[colab] Backend returned HTTP 503 while allocating L4.', 'fallback', { gpu: 'L4', highMem: true });
  assert.doesNotMatch(l4Hm, /L4 大内存/);
  assert.match(colabErrorMessage('WebSocketConnectionClosedException: Connection to remote host was lost.'), /WebSocket 通道意外断开/);
  assert.equal(colabErrorMessage("[colab] Creating session 'x'...\n[colab] Unexpected thing", 'fallback'), 'Unexpected thing');
  assert.equal(colabErrorMessage('', 'fallback'), 'fallback');
});

test('the Colab CLI and uv are found where uv, pipx and Homebrew put them, even on a short app PATH', () => {
  const f = fixture();
  try {
    assert.equal(findColabCli({ env: { PATH: f.bin }, home: f.home }), f.colabBin);
    assert.equal(findUv({ env: { PATH: f.bin }, home: f.home }), f.uvBin);
    const uvPath = join(f.home, '.local', 'bin', 'colab');
    assert.equal(findColabCli({ env: { PATH: '/usr/bin:/bin' }, home: f.home, exists: file => file === uvPath }), uvPath);
    assert.equal(findColabCli({ env: { PATH: '' }, home: f.home, exists: () => false }), '');
    assert.equal(findUv({ env: { PATH: '' }, home: f.home, exists: () => false }), '');
  } finally {
    f.clean();
  }
});

test('colab-gateway primitives: port allocation, real loopback collision check, password entropy, host key persistence, and authorized_keys sanitization', async () => {
  const f = fixture();
  let blocker;
  try {
    assert.equal(allocateLocalPort([]), DEFAULT_LOCAL_PORT_START);
    assert.equal(allocateLocalPort([24101, 24102]), 24103);
    assert.equal(allocateLocalPort([24101], 25000), 25000);
    assert.throws(() => allocateLocalPort([24101], 24101), /已被另一台/);
    assert.throws(() => allocateLocalPort([], 80), /1024 到 65535/);
    assert.equal(formatSshCommand(24101), 'ssh -p 24101 root@127.0.0.1');

    const p1 = generateGatewayPassword();
    const p2 = generateGatewayPassword();
    assert.equal(p1.length, 14);
    assert.notEqual(p1, p2);
    assert.match(p1, /^[A-Za-z0-9]+$/);

    // Real loopback TCP occupancy check refuses busy ports without silently switching ports.
    blocker = createServer();
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const busyPort = blocker.address().port;
    await assert.rejects(assertLocalPortFree(busyPort), /已被其他程序占用/);

    // Sanitizer keeps valid OpenSSH public keys, deduplicates by key blob, and rejects command-prefixed or malformed lines.
    const validKeyA = `ssh-ed25519 ${'A'.repeat(68)} codex@mac`;
    const validKeyB = `ssh-rsa ${'B'.repeat(80)} diocode@mac`;
    const sanitized = sanitizeAuthorizedKeys([
      '# comment',
      validKeyA,
      `${validKeyA.split(' ').slice(0, 2).join(' ')} duplicate-comment`,
      `command="rm -rf /" ${validKeyA}`,
      'not-a-key abc',
      validKeyB
    ].join('\n'));
    assert.deepEqual(sanitized, [validKeyA, validKeyB]);

    assert.equal(saveAuthorizedKeys(f.dataDir, 'gpu-a', `${validKeyA}\n${validKeyB}`).count, 2);
    assert.deepEqual(readSavedAuthorizedKeys(f.dataDir, 'gpu-a'), [validKeyA, validKeyB]);
    clearSavedAuthorizedKeys(f.dataDir, 'gpu-a');
    assert.deepEqual(readSavedAuthorizedKeys(f.dataDir, 'gpu-a'), []);

    // Real ssh-keygen generates a persistent Ed25519 host key once and reuses the exact same key across boots.
    if (hasSshKeygen && process.platform !== 'win32') {
      const k1 = await ensureHostKey('gpu-a', { dataDir: f.dataDir });
      const k2 = await ensureHostKey('gpu-a', { dataDir: f.dataDir });
      assert.equal(k1.publicKey, k2.publicKey);
      assert.equal(k1.privateKey, k2.privateKey);
      assert.match(k1.publicKey, /^ssh-ed25519 /);
      rmSync(k1.publicPath);
      const restored = await ensureHostKey('gpu-a', { dataDir: f.dataDir });
      assert.equal(restored.privateKey, k1.privateKey);
      assert.equal(restored.publicKey.split(' ')[1], k1.publicKey.split(' ')[1]);
    }

    // Real POSIX sh + base64 wrapper must pass stdin JSON intact to python3 -c (never shadowed by a heredoc on fd 0).
    if (process.platform !== 'win32') {
      const stubBin = join(f.root, 'py-stub');
      mkdirSync(stubBin, { recursive: true });
      const realPy = spawnSync('which', ['python3'], { encoding: 'utf8' }).stdout.trim();
      writeFileSync(join(stubBin, 'python3'), [
        '#!/bin/sh',
        'if [ "$1" != "-c" ]; then echo "expected -c" >&2; exit 2; fi',
        realPy ? `"${realPy}" -c 'import ast, sys; ast.parse(sys.argv[1])' "$2" || exit 3` : ':',
        'cat'
      ].join('\n') + '\n');
      chmodSync(join(stubBin, 'python3'), 0o755);
      const encoded = Buffer.from(COLAB_GATEWAY_SSHD_SETUP, 'utf8').toString('base64');
      const samplePayload = JSON.stringify({ port: REMOTE_GATEWAY_SSHD_PORT, password: 'Secret12345678' });
      const res = spawnSync('sh', ['-c', `sh -c "$(echo ${encoded} | base64 -d)" sh`], {
        input: samplePayload,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${stubBin}:${process.env.PATH || '/usr/bin:/bin'}` }
      });
      assert.equal(res.status, 0, res.stderr);
      assert.deepEqual(JSON.parse(res.stdout), JSON.parse(samplePayload));
    }
  } finally {
    blocker?.close?.();
    f.clean();
  }
});

test('legacy colab-hosts.json smoothly migrates fixed ports, Drive modes, and strips removed AGY fields', () => {
  const migrated = normalizeColabHosts([
    { alias: 'legacy-a', gpu: 'A100', keepSignIn: true, installRequirements: true, driveFolder: 'lab/a' },
    { alias: 'legacy-rclone', gpu: 'T4', rcloneRemote: 'gdrive', localPort: 24102 },
    { alias: 'fresh-none', gpu: 'L4', driveMode: 'none' }
  ]);
  assert.deepEqual(migrated.map(h => ({ alias: h.alias, localPort: h.localPort, driveMode: h.driveMode })), [
    { alias: 'legacy-a', localPort: 24101, driveMode: 'official' },
    { alias: 'legacy-rclone', localPort: 24102, driveMode: 'rclone' },
    { alias: 'fresh-none', localPort: 24103, driveMode: 'none' }
  ]);
  assert.equal('keepSignIn' in migrated[0], false);
  assert.equal('installRequirements' in migrated[0], false);
});

test('generated internal ssh config holds one verified ControlMaster slot that never starts a runtime itself', { skip: posixOnly || (!hasSsh && 'needs ssh') }, () => {
  const f = fixture();
  try {
    const keyPath = join(f.home, '.ssh', 'agy-max_ed25519');
    const text = renderColabSshConfig({
      hosts: [{ alias: 'colab-a100' }, { alias: 'colab-t4' }],
      configPath: f.conf, storePath: f.store, colabPath: f.colabBin, keyPath, logPath: f.log
    });
    writeFileSync(f.conf, text);
    const resolved = host => Object.fromEntries(execFileSync('ssh', ['-G', '-F', f.conf, host], { encoding: 'utf8' })
      .trim().split('\n').map(line => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]));

    const link = resolved(`${COLAB_LINK_PREFIX}colab-a100`);
    assert.equal(link.controlmaster, 'auto');
    assert.equal(link.stricthostkeychecking, 'true');
    assert.equal(link.userknownhostsfile, join(f.dataDir, 'colab-known-colab-a100'));
    assert.notEqual(link.controlpath, resolved(`${COLAB_LINK_PREFIX}colab-t4`).controlpath);
    assert.match(link.controlpath, /agy-colab-v2-/);

    writeFileSync(f.conf, renderColabSshConfig({
      hosts: [{ alias: 'colab-a100' }], configPath: f.conf, storePath: f.store, colabPath: f.colabBin, keyPath, logPath: f.log,
      endpoints: { 'colab-a100': { endpoint: 'new-runtime' } }
    }));
    assert.notEqual(link.controlpath, resolved(`${COLAB_LINK_PREFIX}colab-a100`).controlpath, 'a replacement runtime cannot reuse the old master');
    assert.equal(link.controlpersist, '600');
    assert.doesNotMatch(link.proxycommand, /--rm/);

    const proxy = text.split('\n').find(line => line.includes('sh colab-a100 ')).trim().replace(/^ProxyCommand /, '');
    const runProxy = () => spawnSync('/bin/sh', ['-c', `exec ${proxy}`], { encoding: 'utf8' });
    assert.equal(runProxy().status, 1, 'no store yet: refused instead of letting the CLI create a runtime');
    assert.match(readFileSync(f.log, 'utf8'), /colab-a100 is not running/);
    writeStore(f.store, ['colab-a100']);
    const run = runProxy();
    assert.equal(run.status, 0);
    assert.equal(run.stdout.trim(), `--config ${f.store} ssh --proxy-mode --colab-internal-mode cmd -s colab-a100 -i ${keyPath}.pub`);

    assert.throws(() => renderColabSshConfig({ hosts: [], configPath: '/tmp/a"b', storePath: '/s', colabPath: '/c', keyPath: '/k', logPath: '/l' }), /不支持的字符/);
  } finally {
    f.clean();
  }
});

test('local forward transport uses -O forward/-O cancel/-O check, watches mux PID with caffeinate, reconnects when mux dies, and closes cleanly', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const wakeCalls = [];
    const wakeChildren = [];
    const pending = new Map();
    const timers = {
      setTimeout: (fn, ms) => (pending.set(fn, ms), fn),
      clearTimeout: fn => pending.delete(fn),
      setInterval: () => ({ unref() {} }),
      clearInterval: () => {}
    };
    const spawnProcess = (file, args) => {
      const child = new EventEmitter();
      child.killed = false;
      child.kill = () => { child.killed = true; };
      wakeCalls.push([file, ...args]);
      wakeChildren.push(child);
      return child;
    };
    let reconciles = 0;
    let staleHeld = true;
    let muxPid = 4242;
    let muxAlive = true;
    const execCalls = [];
    writeFileSync(f.conf, '# test config\n');
    const execute = async (file, args) => {
      execCalls.push([file, ...args]);
      if (args.includes('cancel') && args.includes('127.0.0.1:24101:127.0.0.1:2223')) staleHeld = false;
      if (args.includes('check')) return { stdout: '', stderr: `Master running (pid=${muxPid})\n` };
      return { stdout: '' };
    };
    const transport = createLocalForwardTransport({
      ssh: 'ssh',
      configPath: f.conf,
      platform: 'darwin',
      execute,
      spawnProcess,
      timers,
      checkPortFree: async () => { if (staleHeld) throw Error('EADDRINUSE'); return true; },
      waitListening: async () => true,
      isPidAlive: pid => pid === muxPid && muxAlive,
      reconcileRuntime: async () => { reconciles++; muxPid = 5353; muxAlive = true; return true; }
    });
    const ep = await transport.open('colab-a100', { localPort: 24101, remotePort: REMOTE_GATEWAY_SSHD_PORT, endpoint: 'rt-1' });
    assert.equal(ep.command, 'ssh -p 24101 root@127.0.0.1');
    assert.equal(transport.isOpen('colab-a100'), true);
    assert.equal(staleHeld, false, 'stale ControlMaster forward is cancelled before port occupancy check');
    assert.deepEqual(execCalls[0], ['ssh', '-F', f.conf, '-O', 'cancel', '-L', '127.0.0.1:24101:127.0.0.1:2223', 'agy-colab-link-colab-a100']);
    assert.deepEqual(execCalls[1], ['ssh', '-F', f.conf, '-O', 'forward', '-L', '127.0.0.1:24101:127.0.0.1:2223', 'agy-colab-link-colab-a100']);
    assert.deepEqual(execCalls[2], ['ssh', '-F', f.conf, '-O', 'check', 'agy-colab-link-colab-a100']);
    assert.deepEqual(wakeCalls[0], ['/usr/bin/caffeinate', '-i', '-w', '4242']);

    // Idempotent reuse when port, endpoint, and mux PID remain alive (no new -O forward or caffeinate).
    const execCountBeforeReuse = execCalls.length;
    await transport.open('colab-a100', { localPort: 24101, remotePort: REMOTE_GATEWAY_SSHD_PORT, endpoint: 'rt-1' });
    assert.equal(execCalls.length, execCountBeforeReuse);
    assert.equal(wakeCalls.length, 1);

    // When the real [mux] PID dies, liveness monitor marks disconnected, stops old caffeinate, and schedules backoff reconnect.
    muxAlive = false;
    await transport.checkActiveLiveness();
    assert.equal(transport.isOpen('colab-a100'), false);
    assert.equal(wakeChildren[0].killed, true);
    const [[retry, delay]] = pending;
    assert.equal(delay, 5000);
    pending.delete(retry);
    await retry();
    assert.equal(reconciles, 1);
    assert.equal(transport.isOpen('colab-a100'), true);
    assert.deepEqual(wakeCalls[1], ['/usr/bin/caffeinate', '-i', '-w', '5353']);

    const cancelsBeforeClose = execCalls.length;
    transport.close('colab-a100');
    assert.equal(transport.isOpen('colab-a100'), false);
    assert.equal(wakeChildren[1].killed, true);
    assert.equal(pending.size, 0);
    assert.equal(execCalls.length, cancelsBeforeClose + 1, 'close() sends -O cancel to release [mux] listener');
    assert.ok(execCalls.at(-1).includes('cancel'));
  } finally {
    f.clean();
  }
});

test('generic SSH gateway lifecycle: no-Drive boot, stdin-only password/host-key, authorized_keys backup & restore, password reset, reattach, and flush-free stop', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    const transport = fakeTransport();
    let pwdSeq = 0;
    const colab = createColab(makeColabOpts(f, calls, state, {
      transport,
      generatePassword: () => `PwdToken00000${++pwdSeq}`
    }));

    // New host defaults to driveMode: 'none' and gets fixed port 24101.
    const saved = await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });
    assert.equal(saved.localPort, 24101);
    assert.equal(saved.command, 'ssh -p 24101 root@127.0.0.1');
    assert.equal(colab.describe()[0].driveMode, 'none');

    // Pre-seed a previously saved authorized_key from Codex.
    const codexKey = `ssh-ed25519 ${'C'.repeat(68)} codex@mac`;
    saveAuthorizedKeys(f.dataDir, 'colab-a100', codexKey);

    const open = transport.open;
    transport.open = function (...args) {
      assert.ok(calls.some(cmd => cmd.endsWith(" 'baseline'")), 'capture idle baseline before exposing the port');
      return open.apply(this, args);
    };
    // Start: allocates GPU, pins host key, provisions isolated sshd via stdin JSON, opens local forward 24101, skips Drive consent!
    const started = await colab.start('colab-a100');
    assert.equal(started.ok, true);
    assert.equal(started.driveMounted, false);
    assert.equal(started.gateway.command, 'ssh -p 24101 root@127.0.0.1');
    assert.equal(started.gateway.password, 'PwdToken000001');
    assert.equal(state.gatewayPayloads.length, 1);
    assert.equal(state.gatewayPayloads[0].port, REMOTE_GATEWAY_SSHD_PORT);
    assert.equal(state.gatewayPayloads[0].hostPub, FAKE_HOST_KEY.publicKey);
    assert.equal(state.gatewayPayloads[0].password, 'PwdToken000001');
    assert.deepEqual(state.gatewayPayloads[0].authorizedKeys, [codexKey]);
    assert.equal(calls.some(line => line.includes('PwdToken000001')), false, 'password must never appear in argv');

    assert.equal(colab.describe()[0].gateway.password, undefined, 'background list never includes a password');
    assert.throws(() => colab.clearAuthorizedKeys(started.alias), /关机/);

    // Manual password reset refreshes remote password without changing fixed port.
    const reset = await colab.resetPassword('colab-a100');
    assert.equal(reset.gateway.password, 'PwdToken000002');
    assert.equal(reset.gateway.port, 24101);
    assert.equal(colab.describe({ includePassword: true })[0].gateway.password, 'PwdToken000002');

    // Simulate Antigravity closing (local forward closes, cloud runtime stays alive) then reopening -> reattachRunning reconnects fixed port & refreshes password!
    transport.closeAll();
    assert.equal(colab.describe()[0].gateway.connected, false);
    const reattached = await colab.reattachRunning();
    assert.deepEqual(reattached, ['colab-a100']);
    assert.equal(colab.describe()[0].gateway.connected, true);
    assert.equal(colab.describe({ includePassword: true })[0].gateway.password, 'PwdToken000003');

    // Simulate DioCode installing a second public key -> periodic sync & stop back it up locally.
    const dioKey = `ssh-ed25519 ${'D'.repeat(68)} diocode@mac`;
    state.remoteAuthorizedKeys = `${codexKey}\n${dioKey}\n`;
    await colab.syncAuthorizedKeys('colab-a100');
    assert.deepEqual(readSavedAuthorizedKeys(f.dataDir, 'colab-a100'), [codexKey, dioKey]);
    assert.equal(colab.describe()[0].savedKeyCount, 2);

    // An unreadable file must not erase a backup. A verified empty file must revoke it.
    delete state.remoteAuthorizedKeys;
    await colab.syncAuthorizedKeys(started.alias);
    assert.equal(colab.describe()[0].savedKeyCount, 2);
    state.remoteAuthorizedKeys = '';
    await colab.syncAuthorizedKeys(started.alias);
    assert.equal(colab.describe()[0].savedKeyCount, 0);

    // Stopping a no-Drive runtime skips Drive flush, closes local forward, clears password, and terminates runtime.
    calls.length = 0;
    const stopped = await colab.stop('colab-a100');
    assert.deepEqual(stopped, { ok: true, driveFlushed: false });
    assert.equal(calls.some(line => line.includes('--timeout 125')), false, 'no Drive flush when Drive was never mounted');
    assert.equal(transport.isOpen('colab-a100'), false);
    assert.equal(colab.describe()[0].running, false);
    assert.equal(colab.describe({ includePassword: true })[0].gateway.password, undefined);

    // Clear saved authorized keys.
    colab.clearAuthorizedKeys('colab-a100');
    assert.equal(colab.describe()[0].savedKeyCount, 0);

    // Delete host removes host record and cleans up per-host local key & known-host files.
    const hostKeyDir = join(f.dataDir, 'colab-host-keys');
    mkdirSync(hostKeyDir, { recursive: true });
    writeFileSync(join(hostKeyDir, 'colab-a100_ed25519'), 'priv');
    writeFileSync(join(hostKeyDir, 'colab-a100_ed25519.pub'), 'pub');
    saveAuthorizedKeys(f.dataDir, 'colab-a100', codexKey);
    const deleted = await colab.deleteHost('colab-a100');
    assert.deepEqual(deleted, { ok: true, alias: 'colab-a100' });
    assert.equal(colab.describe().length, 0);
    assert.equal(existsSync(join(hostKeyDir, 'colab-a100_ed25519')), false);
    assert.equal(existsSync(join(f.dataDir, 'colab-known-colab-a100')), false);
    assert.deepEqual(readSavedAuthorizedKeys(f.dataDir, 'colab-a100'), []);
  } finally {
    f.clean();
  }
});

test('deleteHost refuses running hosts and verifies cloud before deleting allocationPending hosts', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    const colab = createColab(makeColabOpts(f, calls, state));
    await colab.saveHost({ alias: 'locked-box', gpu: 'T4', driveMode: 'none' });
    await colab.start('locked-box');
    await assert.rejects(colab.deleteHost('locked-box'), /先释放关机后再删除/);
    await colab.stop('locked-box');

    // Simulate an allocationPending host: refuses deletion while cloud has an untracked machine, succeeds once cloud is clean.
    state.newError = '[colab] Allocation request for T4 timed out.';
    await assert.rejects(colab.start('locked-box'), /本次开机结果尚未确认/);
    state.sessions = '[?] gpu-t4-s-ghost | Hardware: T4 | Shape: Standard | Variant: GPU';
    await assert.rejects(colab.deleteHost('locked-box'), /未识别的运行中机器/);
    assert.equal(colab.describe().length, 1);

    delete state.sessions;
    assert.deepEqual(await colab.deleteHost('locked-box'), { ok: true, alias: 'locked-box' });
    assert.equal(colab.describe().length, 0);
  } finally {
    f.clean();
  }
});

test('mid-session on-demand Drive mount works on a no-Drive host and enforces Drive flush before shutdown', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    const colab = createColab(makeColabOpts(f, calls, state, { spawnProcess: fakeMount(state) }));
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100', driveMode: 'none' });
    const started = await colab.start('colab-a100');
    assert.equal(started.driveMounted, false);
    assert.equal(started.gateway.connected, true);

    // Mount official Drive mid-session: returns consent URL, Enter completes mount & links ~/workspace.
    const [mount, dup] = await Promise.all([
      colab.mountDrive('colab-a100', { driveMode: 'official', driveFolder: 'datasets/exp1' }),
      colab.mountDrive('colab-a100', { driveMode: 'official', driveFolder: 'datasets/exp1' })
    ]);
    assert.equal(mount.needsConsent, 'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&state=x');
    assert.deepEqual(dup, mount);
    assert.equal(state.mounts, 1);

    const finished = await colab.mountContinue('colab-a100');
    assert.deepEqual(finished, { mounted: true, driveRoot: '/content/drive/MyDrive/datasets/exp1' });
    assert.equal(colab.describe()[0].driveMounted, true);

    // Now shutdown MUST flush Drive before stopping!
    state.flushError = true;
    await assert.rejects(colab.stop('colab-a100'), /已取消关机/);
    assert.equal(colab.describe()[0].running, true);
    state.flushError = false;
    const res = await colab.stop('colab-a100');
    assert.deepEqual(res, { ok: true, driveFlushed: true });
    assert.equal(colab.describe()[0].running, false);
  } finally {
    f.clean();
  }
});

test('host with configured official Drive returns SSH gateway + consent URL on start, and refuses port change while running', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    const colab = createColab(makeColabOpts(f, calls, state, { spawnProcess: fakeMount(state) }));
    await colab.saveHost({ alias: 'gpu-drive', gpu: 'T4', localPort: 24500, driveMode: 'official', driveFolder: 'labs/t4' });
    const started = await colab.start('gpu-drive');
    assert.equal(started.gateway.command, 'ssh -p 24500 root@127.0.0.1');
    assert.ok(started.needsDriveConsent, 'consent URL returned while SSH gateway is already live');

    await assert.rejects(colab.saveHost({ alias: 'gpu-drive', gpu: 'T4', localPort: 24501 }), /请先关机释放后再修改固定端口/);
    assert.deepEqual(await colab.mountContinue('gpu-drive'), { mounted: true, driveRoot: '/content/drive/MyDrive/labs/t4' });
    await assert.rejects(colab.saveHost({ alias: 'gpu-drive', gpu: 'T4', driveMode: 'none', allowChangeDrive: true }), /已挂载 Drive/);
    await colab.stop('gpu-drive');
  } finally {
    f.clean();
  }
});

test('rclone config redacts secrets, mounts over pinned SSH, and enforces flush before stop', { skip: posixOnly }, async () => {
  const text = '[other]\ntype = drive\nrefresh = DO_NOT_COPY\n[work]\ntype = drive\nclient_id = test.apps.googleusercontent.com\nclient_secret = fixture-only\ntoken = {"refresh_token":"fixture-token"}\n';
  assert.match(colabRcloneConfig(text, 'work'), /^\[agy-drive\]\ntype = drive\n/m);
  assert.doesNotMatch(colabRcloneConfig(text, 'work'), /DO_NOT_COPY/);
  assert.throws(() => colabRcloneConfig(text, 'other'), /自有 OAuth/);
  assert.throws(() => colabRcloneConfig(text.replace('"refresh_token"', '"access_token"'), 'work'), /授权/);

  const remotes = summarizeRcloneDriveRemotes(JSON.stringify({
    gdrive: { type: 'drive', client_id: '123.apps.googleusercontent.com', client_secret: 'TOP_SECRET', token: '{"refresh_token":"SECRET_RT"}', scope: 'drive' },
    public_drive: { type: 'drive', token: '{"refresh_token":"SECRET_RT"}' },
    seeta: { type: 'sftp', host: '1.2.3.4' }
  }));
  assert.deepEqual(remotes, [
    { name: 'gdrive', customOauth: true, authorized: true, ready: true, scope: 'drive' },
    { name: 'public_drive', customOauth: false, authorized: true, ready: false, scope: '' }
  ]);
  assert.equal(JSON.stringify(remotes).includes('SECRET'), false);

  const f = fixture();
  try {
    const alias = 'rclone-test';
    const rclone = join(f.bin, 'rclone');
    writeFileSync(rclone, 'fixture');
    const config = '[work]\ntype = drive\nclient_id = test.apps.googleusercontent.com\nclient_secret = fixture\ntoken = {"refresh_token":"fixture-refresh"}\n';
    const calls = [];
    const state = { signedIn: true, rcloneFlushed: false };
    const baseExec = fakeExecute(f, calls, state);
    const execute = (file, args) => {
      if (file === rclone) return Object.assign(Promise.resolve({ stdout: config }), { child: { stdin: { on() {}, end() {} } } });
      const res = baseExec(file, args);
      const command = String(args.at(-1));
      const encoded = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      const decoded = encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : command;
      if (decoded.includes('rclone mount')) state.driveState = 'rclone';
      return res;
    };
    const colab = createColab(makeColabOpts(f, calls, state, { execute }));
    await colab.saveHost({ alias, gpu: 'T4', driveMode: 'rclone', rcloneRemote: 'work' });
    const started = await colab.start(alias);
    assert.equal(started.driveMounted, true);
    await assert.rejects(colab.stop(alias), /已取消关机/);
    state.rcloneFlushed = true;
    const stopped = await colab.stop(alias);
    assert.deepEqual(stopped, { ok: true, driveFlushed: true });
  } finally {
    f.clean();
  }
});

test('universal idle probe checks gateway TCP sockets and opt-in autoStop releases after 30 idle minutes', { skip: posixOnly }, async () => {
  assert.match(COLAB_IDLE_PROBE, /\/proc\/net\/tcp/);
  assert.match(COLAB_IDLE_PROBE, /has_gateway_ssh_clients/);
  const f = fixture();
  try {
    const state = { idle: true };
    const colab = createColab(makeColabOpts(f, [], state));
    const alias = 'gpu';
    await colab.saveHost({ alias, gpu: 'T4', driveMode: 'none' });
    await colab.start(alias);
    const m = n => n * 60000;
    for (let n = 0; n <= 60; n++) assert.deepEqual(await colab.sweep(m(n)), [], 'manual shutdown is default');
    assert.equal(colab.describe()[0].running, true);
    await colab.saveHost({ alias, gpu: 'T4', autoStop: true });
    for (let n = 0; n <= 25; n++) assert.deepEqual(await colab.sweep(m(n)), []);
    state.idle = false;
    assert.deepEqual(await colab.sweep(m(26)), [], 'active SSH client or process blocks release');
    state.idle = true;
    assert.deepEqual(await colab.sweep(m(27)), []);
    state.probeError = true;
    assert.deepEqual(await colab.sweep(m(58)), [], 'probe error resets idle clock');
    state.probeError = false;
    for (let n = 59; n < 89; n++) assert.deepEqual(await colab.sweep(m(n)), []);
    assert.deepEqual(await colab.sweep(m(89)), [alias]);
    assert.equal(colab.describe()[0].running, false);
  } finally {
    f.clean();
  }
});

test('Colab sign-in flow and status platform checks', async () => {
  const f = fixture();
  try {
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'win32' }).status(), { supported: false });
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'linux' }).status(), { supported: false });
    assert.equal(parseColabWhoamiEmail('Auth provider: oauth2\nEmail: compute@gmail.com\n'), 'compute@gmail.com');

    let pasted = '';
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => child.emit('close', null);
      child.stdin = { end: text => { pasted = text; child.stdout.write(USAGE); setImmediate(() => child.emit('close', 0)); } };
      setImmediate(() => child.stderr.write(AUTH_PROMPT));
      return child;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, spawnProcess });
    await assert.rejects(colab.finishLogin('4/0AeaYSHB_abcdefghij'), /过期/);
    assert.deepEqual(await colab.startLogin(), { url: 'https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x' });
    await assert.rejects(colab.finishLogin('not a code!'), /授权码格式不对/);
    const status = await colab.finishLogin(' 4/0AeaYSHB_abcdefghij ');
    assert.equal(pasted, '4/0AeaYSHB_abcdefghij\n');
    assert.equal(status.signedIn, true);
    assert.equal(status.balance, 723.54);
  } finally {
    f.clean();
  }
});

test('verified HTTP 503 avoids false lock, ambiguous 503/timeout keeps allocationPending with accurate errors, and port occupancy fails before billing', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    let portBusy = true;
    const colab = createColab(makeColabOpts(f, calls, state, {
      checkPortFree: async port => { if (portBusy) throw Error(`本机端口 ${port} 已被其他程序占用`); return true; }
    }));
    await colab.saveHost({ alias: 'colabtest', gpu: 'A100', highMem: true, driveMode: 'none' });

    // Busy local port fails BEFORE any paid `colab new` call!
    await assert.rejects(colab.start('colabtest'), /已被其他程序占用/);
    assert.equal(calls.filter(c => c.includes(' new ')).length, 0);
    portBusy = false;

    // HTTP 503 when cloud confirms 0 new runtimes reports the 503 directly without locking the host.
    state.newError = '[colab] Backend returned HTTP 503 while allocating A100. capacity may be temporarily unavailable; try another accelerator or omit --high-mem.';
    await assert.rejects(colab.start('colabtest'), err => /大内存机器（HTTP 503）/.test(err.message) && !/阻止重复开机/.test(err.message));
    assert.equal(colab.describe()[0].allocationPending, undefined);
    assert.match(colab.lastError('colabtest').message, /大内存机器（HTTP 503）/);

    // HTTP 503 when cloud verification fails after `colab new` STILL keeps the safety lock.
    const origExec = makeColabOpts(f, calls, state).execute;
    let seenNew = false;
    const colabUnverified503 = createColab(makeColabOpts(f, calls, state, {
      execute: (file, args, opts) => {
        if (args.includes('new')) seenNew = true;
        if (seenNew && args.includes('sessions')) {
          seenNew = false;
          return Promise.reject(Object.assign(Error('offline'), { stderr: 'Connection timed out' }));
        }
        return origExec(file, args, opts);
      }
    }));
    await assert.rejects(colabUnverified503.start('colabtest'), /本次开机结果尚未确认[\s\S]*失败原因：.*大内存机器（HTTP 503）/);
    assert.ok(colabUnverified503.describe()[0].allocationPending);
    assert.equal(colabUnverified503.describe()[0].allocationLockActive, true);
    assert.match(colabUnverified503.lastError('colabtest').message, /大内存机器（HTTP 503）/);
    assert.doesNotMatch(colabUnverified503.lastError('colabtest').message, /阻止重复开机/);
    // Second start attempt while locked reports repeat-block without overwriting lastError with boilerplate.
    await assert.rejects(colabUnverified503.start('colabtest'), /上次开机结果尚未确认[\s\S]*已阻止重复开机/);
    assert.match(colabUnverified503.lastError('colabtest').message, /大内存机器（HTTP 503）/);
    assert.deepEqual(await colabUnverified503.clearAllocationPending('colabtest'), { ok: true, cleared: true });
    colabUnverified503.close();

    // Boot override can disable highMem without mutating saved default.
    state.newError = '';
    calls.length = 0;
    await colab.start('colabtest', { gpu: 'T4', highMem: false });
    const newCall = calls.find(c => c.includes(' new '));
    assert.match(newCall, /--gpu T4/);
    assert.doesNotMatch(newCall, /--high-mem/);
    assert.equal(colab.describe()[0].highMem, true);
    await colab.stop('colabtest');

    // ReadTimeout keeps lock (first-failure message), preserves real reason in lastError, and clearAllocationPending refuses when untracked runtime exists.
    state.newError = '[colab] Allocation request for A100 timed out. Run `colab sessions` to check.';
    await assert.rejects(colab.start('colabtest'), /本次开机结果尚未确认[\s\S]*失败原因：.*超时/);
    assert.match(colab.lastError('colabtest').message, /超时/);
    assert.doesNotMatch(colab.lastError('colabtest').message, /阻止重复开机/);
    state.sessions = '[?] gpu-a100-s-ghost | Hardware: A100 | Shape: Standard | Variant: GPU';
    await assert.rejects(colab.clearAllocationPending('colabtest'), /未识别的运行中机器/);
    delete state.sessions;
    assert.deepEqual(await colab.clearAllocationPending('colabtest'), { ok: true, cleared: true });
    assert.equal(colab.describe()[0].allocationPending, undefined);
  } finally {
    f.clean();
  }
});

test('openShared auto-retries on Fake-IP SSL EOF and stale local HTTP 429', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    let sshAttempts = 0;
    let exitCalls = 0;
    const failures = [];
    const netBridge = {
      proxyFile: join(f.dataDir, 'colab-proxy.url'),
      ensureStarted: async () => ({ port: 19999, url: 'http://127.0.0.1:19999', proxyFile: join(f.dataDir, 'colab-proxy.url') }),
      proxyEnv: async base => ({ ...base, HTTPS_PROXY: 'http://127.0.0.1:19999' }),
      reportFailure: reason => { failures.push(reason); return 'upstream'; },
      close() {}
    };
    const execute = (file, args) => {
      if (args.includes('usage')) return Promise.resolve({ stdout: USAGE });
      if (args.includes('whoami')) return Promise.resolve({ stdout: 'Email: test@example.test\n' });
      if (args.includes('sessions')) return Object.assign(Promise.resolve({ stdout: '[c1] runtime-c1 | Hardware: T4 | Shape: Standard | Variant: GPU\n' }), { child: { stdin: { on() {}, end() {} } } });
      if (args.includes('exec')) return Object.assign(Promise.resolve({ stdout: `AGY_HOST_KEY ssh-ed25519 ${'A'.repeat(68)} x\n` }), { child: { stdin: { on() {}, end() {} } } });
      if (args.includes('-O') && args.includes('exit')) { exitCalls++; return Promise.resolve({ stdout: '' }); }
      if (args.at(-1) === 'true') {
        sshAttempts++;
        if (sshAttempts === 1) {
          writeFileSync(f.log, '[colab] WebSocket connection failed: [SSL: UNEXPECTED_EOF_WHILE_READING]\n');
          return Promise.reject(Object.assign(Error('exit 255'), { stderr: '' }));
        }
        return Promise.resolve({ stdout: '' });
      }
      const command = String(args.at(-1));
      const encoded = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      const decoded = encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : command;
      const out = decoded.includes('AGY_GATEWAY_SSHD_READY') ? 'AGY_GATEWAY_SSHD_READY 0\n' : 'none\n';
      return Object.assign(Promise.resolve({ stdout: out }), { child: { stdin: { on() {}, end() {} } } });
    };
    const colab = createColab(makeColabOpts(f, [], {}, { execute, netBridge }));
    await colab.saveHost({ alias: 'c1', gpu: 'T4', driveMode: 'none' });
    writeStore(f.store, ['c1']);
    const gw = await colab.ensureRunning('c1');
    assert.equal(gw.connected, true);
    assert.equal(sshAttempts, 2);
    assert.equal(failures.length, 1);
    assert.equal(exitCalls, 1);
    assert.match(readFileSync(f.conf, 'utf8'), /unset NODE_USE_ENV_PROXY/);

    // Also retries via netBridge failover on WebSocketConnectionClosedException.
    let wsAttempts = 0;
    const wsColab = createColab(makeColabOpts(f, [], {}, {
      netBridge,
      execute: (file, args, opts) => {
        if (args.at(-1) === 'true') {
          wsAttempts++;
          if (wsAttempts === 1) {
            writeFileSync(f.log, 'WebSocketConnectionClosedException: Connection to remote host was lost.\n');
            return Promise.reject(Object.assign(Error('exit 255'), { stderr: '' }));
          }
          return Promise.resolve({ stdout: '' });
        }
        return execute(file, args, opts);
      }
    }));
    const gw2 = await wsColab.ensureRunning('c1');
    assert.equal(gw2.connected, true);
    assert.equal(wsAttempts, 2);
    assert.equal(failures.length, 2);
    wsColab.close();
  } finally {
    f.clean();
  }
});

test('createColabNetBridge enforces host allowlist, strips NODE_USE_ENV_PROXY, and fails over from broken upstream to DoH', async () => {
  const f = fixture();
  let echoServer;
  let bridge;
  try {
    assert.equal(isAllowedColabHost('colab.research.google.com'), true);
    assert.equal(isAllowedColabHost('8080-gpu-t4.asia-southeast1.prod.r.colab.dev'), true);
    assert.equal(isAllowedColabHost('oauth2.googleapis.com'), true);
    assert.equal(isAllowedColabHost('example.com'), false);
    assert.equal(isAllowedColabHost('127.0.0.1'), false);
    assert.deepEqual(extractValidPublicIpv4({ Answer: [{ type: 1, data: '198.18.0.5' }, { type: 1, data: '127.0.0.1' }, { type: 1, data: '34.50.156.23' }] }), ['34.50.156.23']);

    echoServer = createServer(sock => sock.on('data', d => sock.write(d)));
    await new Promise(r => echoServer.listen(0, '127.0.0.1', r));
    const echoPort = echoServer.address().port;

    let tunnelCalls = 0;
    let dohCalls = 0;
    const dialed = [];
    bridge = createColabNetBridge({
      home: f.home,
      dataDir: f.dataDir,
      env: { PATH: '/usr/bin', NODE_USE_ENV_PROXY: '0' },
      resolveProxy: () => ({ proxyUrl: 'http://127.0.0.1:1082', bypass: 'localhost' }),
      dnsLookup: async () => [{ address: '198.18.0.213' }],
      resolveDoh: async () => { dohCalls++; return ['34.50.156.23']; },
      dialTcp: async (ip, port) => {
        dialed.push(`${ip}:${port}`);
        return new Promise((resolve, reject) => {
          const s = connect(echoPort, '127.0.0.1', () => resolve(s));
          s.once('error', reject);
        });
      },
      openTunnel: async () => {
        tunnelCalls++;
        if (tunnelCalls === 1) throw Error('代理拒绝连接 (HTTP 503)');
        return new Promise((resolve, reject) => {
          const s = connect(echoPort, '127.0.0.1', () => resolve(s));
          s.once('error', reject);
        });
      }
    });

    const env = await bridge.proxyEnv({ PATH: '/usr/bin', NODE_USE_ENV_PROXY: '0' });
    assert.equal(Object.hasOwn(env, 'NODE_USE_ENV_PROXY'), false);
    assert.match(env.HTTPS_PROXY, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(existsSync(bridge.proxyFile), true);

    const { port } = await bridge.ensureStarted();
    const sendConnect = target => new Promise((resolve, reject) => {
      const sock = connect(port, '127.0.0.1', () => sock.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
      sock.once('data', chunk => {
        const line = chunk.toString('latin1').split('\r\n')[0];
        if (!line.includes('200')) { sock.destroy(); return resolve({ line }); }
        sock.write('ping');
        sock.once('data', echoed => { sock.destroy(); resolve({ line, echoed: echoed.toString('utf8') }); });
      });
      sock.once('error', reject);
    });

    assert.match((await sendConnect('evil.example.com:443')).line, /403 Forbidden/);
    const r1 = await sendConnect('8080-test.asia-southeast1.prod.r.colab.dev:443');
    assert.equal(tunnelCalls, 1);
    assert.equal(dohCalls, 1);
    assert.deepEqual(dialed, ['34.50.156.23:443']);
    assert.match(r1.line, /200 Connection Established/);
    assert.equal(r1.echoed, 'ping');

    const info = await bridge.inspect();
    assert.equal(info.isFakeIp, true);
    assert.equal(info.activeRoute, 'doh');
    bridge.close();
    assert.equal(existsSync(bridge.proxyFile), false);
  } finally {
    bridge?.close?.();
    echoServer?.close?.();
    f.clean();
  }
});

test('colab-diagnose checks gateway port, optional Drive, lock unlock, and never certifies unverified cloud sessions as stopped', async () => {
  const f = fixture();
  try {
    let sshInvoked = false;
    const colab = {
      isHost: h => h === 'colabtest',
      logPath: f.log,
      status: async () => ({ supported: true, installed: true, signedIn: true, balance: 612.9, ratePerHour: 0, assignments: 0 }),
      syncSessions: async () => [],
      describe: () => [{
        alias: 'colabtest', gpu: 'A100', highMem: true, localPort: 24101, driveMode: 'none', running: false, savedKeyCount: 2,
        gateway: { host: '127.0.0.1', port: 24101, command: 'ssh -p 24101 root@127.0.0.1', connected: false },
        allocationPending: { at: Date.now() - 30000, endpoints: [], reason: 'HTTP 503 无货' }
      }],
      lastError: () => ({ message: 'Colab 暂时没有可用的 A100 大内存机器（HTTP 503）', at: Date.now() })
    };
    const colabNet = {
      inspect: async () => ({ upstreamProxy: 'http://127.0.0.1:1082', osIps: ['198.18.0.213'], isFakeIp: true, colabDevIps: ['198.18.0.218'], colabDevFakeIp: true, activeRoute: 'doh', lastError: '' })
    };
    const diagnoser = createColabDiagnoser({
      colab, colabNet, home: f.home,
      execute: async () => { sshInvoked = true; throw Error('must not run ssh when stopped'); },
      checkPortFree: async () => true
    });
    const report = await diagnoser.diagnose('colabtest');
    assert.equal(sshInvoked, false);
    assert.ok(report.actions.includes('clearColabLock'));
    assert.match(report.items.find(i => i.id === 'colab-auth').value, /613 CU/);
    assert.match(report.items.find(i => i.id === 'colab-lock').value, /0 台新增机器/);
    assert.match(report.items.find(i => i.id === 'colab-gateway').value, /24101 空闲可用/);
    assert.match(report.items.find(i => i.id === 'colab-drive').value, /未启用/);

    for (const mode of ['offline', 'orphan', 'mismatch']) {
      const r = await createColabDiagnoser({
        home: f.home, dnsLookup: async () => [], checkPortFree: async () => true,
        colab: {
          describe: () => [{ alias: 'gpu', gpu: 'T4', localPort: 24101, driveMode: 'none', running: false }],
          status: async () => ({ signedIn: true, installed: true, balance: 150, assignments: 1 }),
          syncSessions: async () => { if (mode === 'offline') throw Error('offline'); return mode === 'orphan' ? [{ name: '?', endpoint: 'demo' }] : []; }
        }
      }).diagnose('gpu');
      assert.notEqual(r.overall, 'healthy');
      assert.match(r.items.find(item => item.id === 'colab-runtime').value, /未确认/);
    }
  } finally {
    f.clean();
  }
});

test('UI: standalone Colab GPU console renders SeetaCloud-style SSH command + masked password + reveal/reset + optional mid-session Drive mount (zero Antigravity coupling)', async () => {
  const busSource = readFileSync(corePath('packages/core/client-bus.js'), 'utf8');
  const colabSource = readFileSync(new URL('../plugins/colab/native-colab.js', import.meta.url), 'utf8');
  const hookState = new Map();
  const requests = [];
  const copied = [];
  const notifications = [];
  const R = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat() }; },
    useState(init) {
      const key = hookState.get('__cur__') + ':' + hookState.get('__idx__');
      hookState.set('__idx__', hookState.get('__idx__') + 1);
      if (!hookState.has(key)) hookState.set(key, typeof init === 'function' ? init() : init);
      return [hookState.get(key), next => hookState.set(key, typeof next === 'function' ? next(hookState.get(key)) : next)];
    },
    useEffect(fn) {
      const key = 'eff:' + hookState.get('__cur__') + ':' + hookState.get('__idx__');
      hookState.set('__idx__', hookState.get('__idx__') + 1);
      if (!hookState.has(key)) { hookState.set(key, true); fn(); }
    },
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

  const ctx = vm.createContext({
    React: R,
    ReactDOM: { createPortal: el => el },
    document: { head: { appendChild() {} }, body: {}, getElementById: () => null, createElement: () => ({}) },
    window: { open() {} },
    navigator: { clipboard: { writeText: async t => { copied.push(t); } } },
    __agyInstalledModules: ['colab'],
    setTimeout, clearTimeout, setInterval, clearInterval, Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON, RegExp
  });
  vm.runInContext(busSource, ctx);
  vm.runInContext(colabSource, ctx);

  let currentPassword = 'rbrRJnTeu2lD';
  let holdStatus = false;
  let releaseStatus = null;
  let mockHosts = [{
    alias: 'colab-a100', gpu: 'A100', highMem: false, localPort: 24101,
    driveMode: 'none', driveMounted: false, running: true, savedKeyCount: 2,
    gateway: { host: '127.0.0.1', port: 24101, command: 'ssh -p 24101 root@127.0.0.1', password: currentPassword, connected: true }
  }];
  const request = async (method, params) => {
    requests.push({ method, params });
    if (method === 'colab.list') {
      return {
        ok: true,
        supported: true,
        hosts: mockHosts.map(item => item.alias === 'colab-a100' && item.gateway
          ? { ...item, gateway: { ...item.gateway, password: currentPassword } }
          : item)
      };
    }
    if (method === 'colab.status') {
      const reply = { ok: true, supported: true, installed: true, signedIn: true, email: 'gpu@example.com', balance: 500, ratePerHour: 1.5 };
      if (holdStatus) return new Promise(resolve => { releaseStatus = () => resolve(reply); });
      return reply;
    }
    if (method === 'colab.driveInfo') return { ok: true, supported: true, installed: false, remotes: [] };
    if (method === 'colab.resetPassword') {
      currentPassword = 'NewSecret99999';
      return { ok: true, alias: 'colab-a100', gateway: { command: 'ssh -p 24101 root@127.0.0.1', password: currentPassword, connected: true } };
    }
    return { ok: true };
  };

  const tabSpec = ctx.__agyModuleBus.listTabs().find(t => t.id === 'colab');
  const kit = { request, notify: n => notifications.push(n), uiText: zh => zh };
  const render = () => renderNode(tabSpec.render(kit), 'page');

  render();
  await new Promise(r => setTimeout(r, 10));
  let tree = render();
  const pageText = textOf(tree);

  // Zero Antigravity remote account card; shows SSH command & masked password.
  assert.doesNotMatch(pageText, /Antigravity 账号|记住远端登录/);
  assert.equal(textOf(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-ssh-cmd')[0]), 'ssh -p 24101 root@127.0.0.1');
  assert.doesNotMatch(textOf(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-ssh-pwd')[0]), /rbrRJnTeu2lD/);

  // Reveal password -> visible; copy cmd+password -> copies SeetaCloud-style pair.
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-toggle-pwd')[0].props.onClick();
  tree = render();
  assert.equal(textOf(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-ssh-pwd')[0]), 'rbrRJnTeu2lD');
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-copy-both')[0].props.onClick();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(copied.at(-1), 'ssh -p 24101 root@127.0.0.1 rbrRJnTeu2lD');

  // Reset password calls colab.resetPassword and hides the new password.
  await findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-reset-pwd')[0].props.onClick();
  await new Promise(r => setTimeout(r, 10));
  tree = render();
  assert.notEqual(textOf(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-ssh-pwd')[0]), 'NewSecret99999');

  // Running no-Drive host offers on-demand "挂载 Drive" modal!
  assert.equal(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-mount-drive').length, 1);
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-mount-drive')[0].props.onClick();
  tree = render();
  assert.equal(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-mount-modal').length, 1);

  // Opening 管理/切换 reuses already-loaded status & driveInfo immediately (no gray-out, no disabled switch/save, no extra drive probe).
  holdStatus = true;
  const driveCallsBefore = requests.filter(r => r.method === 'colab.driveInfo').length;
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-account-manage')[0].props.onClick();
  tree = render();
  const dialog = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-dialog')[0];
  assert.ok(dialog, 'ColabDialog renders immediately');
  assert.equal(findAll(dialog, n => n.props?.style?.pointerEvents === 'none').length, 0, 'dialog sections are never grayed out when already signed in');
  assert.equal(findAll(dialog, n => n.props?.['data-testid'] === 'agy-colab-switch-account')[0].props.disabled, false);
  assert.equal(findAll(dialog, n => n.props?.['data-testid'] === 'agy-colab-save')[0].props.disabled, false);
  assert.equal(requests.filter(r => r.method === 'colab.driveInfo').length, driveCallsBefore, 'reuses loaded driveInfo instead of re-probing rclone');
  releaseStatus?.();
  await new Promise(r => setTimeout(r, 10));
  tree = render();
  holdStatus = false;
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-dialog-refresh')[0].props.onClick();
  assert.equal(requests.filter(r => r.method === 'colab.status').at(-1).params?.force, true, 'manual dialog refresh forces fresh status');

  // Active allocation lock disables Start, promotes Unlock as primary, shows real failure reason; expired lock re-enables Start.
  mockHosts = [{
    alias: 'locked-t4', gpu: 'T4', highMem: false, localPort: 24102,
    driveMode: 'none', driveMounted: false, running: false, uncertain: true, savedKeyCount: 0,
    allocationLockActive: true,
    allocationPending: { at: Date.now() - 10000, endpoints: [], reason: '连接或申请 Colab 超时，请检查网络或代理后重试。' },
    gateway: { host: '127.0.0.1', port: 24102, command: 'ssh -p 24102 root@127.0.0.1', connected: false }
  }];
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-refresh')[0].props.onClick();
  await new Promise(r => setTimeout(r, 10));
  tree = render();
  const unlockBtn = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-unlock')[0];
  const bootBtn = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-boot')[0];
  assert.equal(unlockBtn.props['data-primary'], '');
  assert.equal(bootBtn.props.disabled, true);
  assert.match(textOf(findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-card-err')[0]), /连接或申请 Colab 超时/);

  mockHosts = [{
    ...mockHosts[0],
    allocationLockActive: false,
    allocationPending: { at: Date.now() - 400000, endpoints: [], reason: '连接或申请 Colab 超时，请检查网络或代理后重试。' }
  }];
  findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-refresh')[0].props.onClick();
  await new Promise(r => setTimeout(r, 10));
  tree = render();
  const bootBtnExpired = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-boot')[0];
  assert.equal(bootBtnExpired.props.disabled, false);
  assert.equal(bootBtnExpired.props['data-primary'], '');
});

test('safety invariants: double-allocation lock, account mismatch, corrupt store, false empty sessions, and runtime replacement during auto-stop', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { newError: 'ConnectionError: socket closed after sending request' };
    const opts = makeColabOpts(f, calls, state);
    const c = createColab(opts);
    await c.saveHost({ alias: 'gpu', gpu: 'T4', driveMode: 'none' });
    const attempt = c.start('gpu');
    await assert.rejects(createColab(opts).start('gpu'), /稍后重试/);
    await assert.rejects(attempt, /阻止重复开机/);
    await assert.rejects(c.logout(), /核对/);
    await assert.rejects(c.stop('gpu'), /未能确认/);
    for (const bad of ['', 'unexpected format', '[?] vm-A | Hardware: T4\ntruncated']) {
      state.sessions = bad;
      await assert.rejects(c.clearAllocationPending('gpu'), /无法核对/);
    }
    state.sessions = noSessions;
    await c.clearAllocationPending('gpu');
    state.sessions = '[?] vm-A | Hardware: T4';
    await assert.rejects(c.start('gpu'), /阻止重复开机/);
    assert.equal(calls.filter(line => line.includes(' new ')).length, 1);

    // Shutdown & account verification + corrupt store protection.
    delete state.sessions;
    state.newError = '';
    await c.start('gpu');
    const before = readFileSync(f.store, 'utf8');
    state.email = 'other@example.test';
    await assert.rejects(c.syncSessions(), /原账号/);
    await assert.rejects(c.stop('gpu'), /原账号/);
    delete state.email;
    writeFileSync(f.store, '{broken');
    await assert.rejects(c.stop('gpu'), /损坏/);
    await assert.rejects(c.start('gpu'), /损坏/);
    writeFileSync(f.store, before);

    // False empty sessions response never clears a running endpoint.
    state.sessions = noSessions;
    state.remaining = 1;
    await assert.rejects(c.syncSessions(), /不一致/);
    assert.equal(c.describe()[0].running, true);
    delete state.sessions;
    state.remaining = 0;

    // Stop ignored on cloud keeps local record.
    state.stopIgnored = true;
    state.remaining = 1;
    await assert.rejects(c.stop('gpu'), /仍在云端/);
    assert.equal(c.describe()[0].running, true);
    state.stopIgnored = false;
    state.remaining = 0;
    assert.equal((await c.stop('gpu')).ok, true);
    c.close();
  } finally {
    f.clean();
  }
});

test('bridge closed during startup cannot publish a stale proxy address', async () => {
  const f = fixture();
  try {
    const bridge = createColabNetBridge({ home: f.home, dataDir: f.dataDir });
    const opening = bridge.ensureStarted();
    bridge.close();
    await assert.rejects(opening, /关闭/);
    assert.equal(existsSync(bridge.proxyFile), false);
  } finally {
    f.clean();
  }
});

test('on-demand Drive rejects invalid paths and a folder claimed by another host before browser consent', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  const state = {};
  const colab = createColab(makeColabOpts(f, [], state, { spawnProcess: fakeMount(state) }));
  t.after(() => colab.close());
  await colab.saveHost({ alias: 'existing', gpu: 'T4', driveMode: 'official', driveFolder: 'team/exp' });
  await colab.saveHost({ alias: 'temporary', gpu: 'L4' });
  await colab.start('temporary');
  for (const driveFolder of ['../outside', 'foo//bar', 'x/../exp', 'team/exp']) {
    await assert.rejects(colab.mountDrive('temporary', { driveFolder }), /Drive/);
  }
  assert.equal(state.mounts, undefined);
});

test('uncertain Drive status after restart and dropped rclone cache must prevent shutdown', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  const state = {};
  const opts = makeColabOpts(f, [], state);
  const colab = createColab(opts);
  await colab.saveHost({ alias: 'temp', gpu: 'L4' });
  await colab.start('temp');
  colab.close();
  const resumed = createColab(opts);
  for (const driveState of ['unknown', 'rclone-dropped']) {
    state.driveState = driveState;
    await assert.rejects(resumed.stop('temp'), /Drive/);
    assert.equal(resumed.describe()[0].running, true);
    assert.deepEqual(state.stopped, []);
  }
  resumed.close();
});

test('reattach and password reset require a verified compute account before provisioning a gateway', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  const state = {};
  const colab = createColab(makeColabOpts(f, [], state));
  await colab.saveHost({ alias: 'temp', gpu: 'L4' });
  await colab.start('temp');
  colab.close();
  const resumed = createColab(makeColabOpts(f, [], state));
  state.email = 'other@example.test';
  assert.deepEqual(await resumed.reattachRunning(), []);
  await assert.rejects(resumed.resetPassword('temp'), /账号/);
  assert.equal(state.gatewayPayloads.length, 1);
  resumed.close();
});

test('host aliases differing only in case cannot share OpenSSH config or local keys', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  const colab = createColab(makeColabOpts(f, [], {}));
  await colab.saveHost({ alias: 'MyGpu', gpu: 'T4' });
  await assert.rejects(colab.saveHost({ alias: 'mygpu', gpu: 'L4' }), /名称/);
  assert.equal(colab.describe().length, 1);
});

test('a gateway open finishing after closeAll cancels its forward instead of reviving it', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  writeFileSync(f.conf, '# fixture');
  let release, ready;
  const waiting = new Promise(resolve => { ready = resolve; });
  const calls = [];
  const tr = createLocalForwardTransport({
    configPath: f.conf, platform: 'linux', monitorIntervalMs: 0,
    checkPortFree: async () => true,
    execute: async (_,args) => { calls.push(args[3]); return { stdout: 'Master running (pid=4242)' }; },
    waitListening: () => new Promise(resolve => { release = resolve; ready(); })
  });
  const open = tr.open('temp', { localPort: 24101, endpoint: 'runtime-temp' });
  await waiting;
  tr.closeAll();
  release(true);
  await assert.rejects(open, /取消|关闭/);
  assert.equal(tr.isOpen('temp'), false);
  assert.equal(calls.at(-1), 'cancel');
});

test('auto-stop abandons a stale idle observation when the endpoint changes during the probe', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  const calls = [], state = { idle: true };
  const execute = fakeExecute(f, calls, state);
  let replace = false;
  const colab = createColab(makeColabOpts(f, calls, state, {
    execute(file, args) {
      if (replace && file === 'ssh') writeFileSync(f.store, JSON.stringify({ gpu: { endpoint: 'replacement' } }));
      return execute(file, args);
    }
  }));
  t.after(() => colab.close());
  await colab.saveHost({ alias: 'gpu', gpu: 'T4', autoStop: true });
  await colab.start('gpu');
  for (let n = 0; n < 30; n++) await colab.sweep(n * 60000);
  replace = true;
  assert.deepEqual(await colab.sweep(30 * 60000), []);
  assert.equal(calls.some(line => line.includes(' stop ') || line.includes('--timeout 125')), false);
  assert.equal(JSON.parse(readFileSync(f.store)).gpu.endpoint, 'replacement');
});

test('shutdown never stops a replacement runtime after the original Drive was flushed', { skip: posixOnly }, async t => {
  const f = fixture();
  t.after(f.clean);
  const calls = [], state = { driveState: 'official' };
  const execute = fakeExecute(f, calls, state);
  const colab = createColab(makeColabOpts(f, calls, state, {
    execute(file, args) {
      if (args.includes('125')) writeFileSync(f.store, JSON.stringify({ gpu: { endpoint: 'replacement' } }));
      return execute(file, args);
    }
  }));
  t.after(() => colab.close());
  await colab.saveHost({ alias: 'gpu', gpu: 'T4', driveMode: 'official' });
  await colab.start('gpu');
  await assert.rejects(colab.stop('gpu'), /已变更/);
  assert.equal(calls.some(line => line.includes(' stop ')), false);
  assert.equal(JSON.parse(readFileSync(f.store)).gpu.endpoint, 'replacement');
});
