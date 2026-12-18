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
import { validateSshDestination } from '../plugins/ssh-remote/lib/ssh-remote.mjs';
import {
  COLAB_LINK_PREFIX,
  colabErrorMessage,
  createColab,
  findColabCli,
  findUv,
  parseColabAuthUrl,
  parseColabSessions,
  parseColabUsage,
  parseColabWhoamiEmail,
  renderColabSshConfig
} from '../plugins/colab/colab.mjs';
import { createColabNetBridge, extractValidPublicIpv4, isAllowedColabHost } from '../plugins/colab/colab-net.mjs';
import { createColabDiagnoser } from '../plugins/colab/colab-diagnose.mjs';
import { createServerDiagnoser } from '../plugins/ssh-remote/diagnose.mjs';
import { colabRcloneConfig, summarizeRcloneDriveRemotes } from '../plugins/colab/colab-rclone.mjs';
import { createRemoteMaxInstaller } from '../plugins/ssh-remote/remote-max.mjs';
import { createSshTabsStore, createWindowRelay } from '../plugins/ssh-remote/window-relay.mjs';

const USAGE = 'Current balance: 723.54 compute units\nUsage rate: 1.76/hr\nActive assignments: 1\n';
const AUTH_PROMPT = '\nTo authorize colab-cli, visit this URL in any browser:\n\n  https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x\n\n';
const MOUNT_PROMPT = '\n[colab] REQUIRED: Google Drive Authorization needed.\nPlease visit:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?access_type=offline&state=x\n\nPress Enter after you have granted access... ';
const SESSIONS = '[colab] Pruned 1 stale local session(s).\n[colab-a100] gpu-a100-s-usw1b2-abc123 | Hardware: A100 | Shape: Standard | Variant: GPU\n[?] gpu-t4-s-usw1b2-orphan | Hardware: T4 | Shape: Standard | Variant: GPU\n';
const hasSsh = spawnSync('ssh', ['-V']).status === 0;
const posixOnly = process.platform === 'win32' && 'Colab SSH config requires POSIX paths';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'agy-colab-'));
  const home = join(root, 'home');
  const dataDir = join(root, 'data');
  const bin = join(root, 'bin');
  for (const dir of [join(home, '.ssh'), dataDir, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, '.ssh', 'agy-max_ed25519'), 'private');
  writeFileSync(join(home, '.ssh', 'agy-max_ed25519.pub'), 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyOnlyForTests antigravity-max\n');
  // Stands in for Google's CLI: prints the arguments it was started with.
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

// The CLI's own store layout: json.dumps(..., indent=2), one top-level key per session.
const writeStore = (file, names) => writeFileSync(file, JSON.stringify(Object.fromEntries(names.map(name => [name, { name, endpoint: `runtime-${name}`, accelerator: 'A100' }])), null, 2));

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

test('generated ssh config: Antigravity hops through one shared connection that never starts a runtime itself', { skip: posixOnly || (!hasSsh && 'needs ssh') }, () => {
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

    const outer = resolved('colab-a100');
    assert.equal(outer.hostname, '127.0.0.1');
    assert.equal(outer.port, '2222');
    assert.equal(outer.stricthostkeychecking, 'true');
    assert.equal(outer.userknownhostsfile, join(f.dataDir, 'colab-known-colab-a100'));
    assert.equal(outer.proxycommand, `ssh -F "${f.conf}" -W %h:%p ${COLAB_LINK_PREFIX}colab-a100`);
    const link = resolved(`${COLAB_LINK_PREFIX}colab-a100`);
    assert.equal(link.controlmaster, 'auto');
    assert.equal(link.stricthostkeychecking, 'true');
    assert.equal(link.hostkeyalias, outer.hostkeyalias);
    assert.equal(link.userknownhostsfile, outer.userknownhostsfile);
    assert.notEqual(link.controlpath, resolved(`${COLAB_LINK_PREFIX}colab-t4`).controlpath);
    assert.match(link.controlpath, /agy-colab-v2-/);
    writeFileSync(f.conf, renderColabSshConfig({
      hosts: [{ alias: 'colab-a100' }], configPath: f.conf, storePath: f.store, colabPath: f.colabBin, keyPath, logPath: f.log,
      endpoints: { 'colab-a100': { endpoint: 'new-runtime' } }
    }));
    assert.notEqual(link.controlpath, resolved(`${COLAB_LINK_PREFIX}colab-a100`).controlpath, 'a replacement runtime cannot reuse the old master');
    assert.equal(link.controlpersist, '600', 'Max holds the runtime open and releases it itself');
    assert.doesNotMatch(link.proxycommand, /--rm/, 'stopping is Max\'s decision, not ssh\'s');

    // Run the link's ProxyCommand the way ssh does.
    const proxy = text.split('\n').find(line => line.includes('sh colab-a100 ')).trim().replace(/^ProxyCommand /, '');
    const connect = () => spawnSync('/bin/sh', ['-c', `exec ${proxy}`], { encoding: 'utf8' });
    let run = connect();
    assert.equal(run.status, 1, 'no store yet: refused instead of letting the CLI create a runtime');
    // ssh discards a ControlPersist ProxyCommand's stderr, so the reason is in the log.
    assert.match(readFileSync(f.log, 'utf8'), /colab-a100 is not running/);
    assert.equal(run.stdout, '');
    writeStore(f.store, ['colab-a100-old']);
    assert.equal(connect().status, 1, 'only the exact name counts');
    writeStore(f.store, ['colab-a100']);
    run = connect();
    assert.equal(run.status, 0);
    assert.equal(run.stdout.trim(), `--config ${f.store} ssh --proxy-mode --colab-internal-mode cmd -s colab-a100 -i ${keyPath}.pub`);

    assert.throws(() => renderColabSshConfig({ hosts: [], configPath: '/tmp/a"b', storePath: '/s', colabPath: '/c', keyPath: '/k', logPath: '/l' }), /不支持的字符/);
  } finally {
    f.clean();
  }
});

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

// Answers `execute` from a tiny script: sessions, new, stop, ssh open, ssh remote scripts and uv.
function fakeExecute(f, calls, state) {
  return (file, args) => {
    const line = [file, ...args].join(' ');
    calls.push(line);
    let result;
    if (file.endsWith('uv')) {
      result = Promise.resolve({ stdout: 'installed google-colab-cli' });
    } else if (args.includes('usage')) {
      result = state.signedIn !== false ? Promise.resolve(state.statusOnly ? { stdout: USAGE } : cloudFixture(f,args,state)) : Promise.reject(Object.assign(Error('exit 1'), { stderr: AUTH_PROMPT }));
    } else if (args.some(arg => ['sessions','whoami','stop'].includes(arg))) {
      result = Promise.resolve().then(() => cloudFixture(f, args, state));
    } else if (args.includes('new')) {
      state.stopped = [];
      if (state.newError) {
        if (state.sessionsAfterError) state.sessions = state.sessionsAfterError;
        result = Promise.reject(Object.assign(Error('exit 1'), { stderr: state.newError }));
      } else { writeStore(f.store, [args[args.indexOf('-s') + 1]]); result = Promise.resolve({ stdout: '' }); }
    } else if (args.includes('exec')) {
      const key = `AGY_HOST_KEY ${'ssh-' + 'ed25519'} ${'A'.repeat(68)} fixture\n`;
      result = args.includes('125')
        ? (state.flushError ? Promise.reject(Error('Drive upload did not finish')) : Promise.resolve({ stdout: state.flushUnconfirmed ? '' : 'AGY_DRIVE_FLUSHED\n' }))
        : Promise.resolve({ stdout: key });
    } else if (args.at(-1) === 'true' && state.linkError) {
      writeFileSync(f.log, state.linkError);
      result = Promise.reject(Object.assign(Error('exit 255'), { stderr: '' }));
    } else {
      // Remote scripts travel as base64, so the text to look for is inside the encoded part.
      const command = String(args.at(-1));
      const encoded = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      const decoded = encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : command;
      if (decoded.includes('/proc')) {
        result = state.probeError ? Promise.reject(Error('probe failed')) : Promise.resolve({ stdout: command.endsWith(" 'baseline'") ? '["1:234:docker-init"]' : state.idle ? 'idle\n' : 'busy\n' });
      } else {
        result = Promise.resolve({ stdout: decoded.includes('mountpoint') && state.mounted ? 'yes\n' : 'no\n' });
      }
    }
    result.child = { stdin: { end() {} } };
    return result;
  };
}

// Stands in for `colab drivemount`: prints the consent link, waits for Enter, then finishes.
function fakeMount(f, state) {
  return (file, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.emit('close', null);
    child.stdin = { write: () => { state.continued = true; setImmediate(() => { child.stdout.write('[colab] Credentials propagated. Resuming mount...\nMounted at /content/drive\n'); child.emit('close', 0); }); } };
    state.mounts = (state.mounts || 0) + 1;
    setImmediate(() => child.stderr.write(MOUNT_PROMPT));
    return child;
  };
}

test('Colab status reports unsupported on Windows and Linux', async () => {
  const f = fixture();
  try {
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'win32' }).status(), { supported: false });
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'linux' }).status(), { supported: false });
  } finally {
    f.clean();
  }
});

test('Colab hosts: sign-in, saving with a Drive folder, starting once, mounting, preparing and stopping', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: false };
    const colab = createColab({
      home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin },
      execute: fakeExecute(f, calls, state), ssh: 'ssh',
      // The keep-alive connection is a long-running child; nothing to start in a test.
      spawnProcess: () => ({ on() {}, kill() {} })
    });
    assert.equal((await colab.status()).signedIn, false);
    state.signedIn = true;
    state.statusOnly = true;
    assert.equal((await colab.status()).balance, 723.54);
    assert.equal((await colab.status()).uv, true, 'the dialog may offer one-click install');
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: '' }, exists: () => false }).status(), { supported: true, installed: false, uv: false });
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'win32' }).status(), { supported: false });
    assert.deepEqual(await colab.installCli(), { supported: true, installed: true, signedIn: true, uv: true, balance: 723.54, ratePerHour: 1.76, assignments: 1 });
    assert.ok(calls.some(call => call.endsWith('tool install google-colab-cli')));
    assert.deepEqual(await createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: '' }, exists: file => file === f.colabBin }).installCli(), { installed: false, needsUv: true });

    await assert.rejects(colab.saveHost({ alias: 'bad name', gpu: 'A100' }), /名称/);
    await assert.rejects(colab.saveHost({ alias: `${COLAB_LINK_PREFIX}x`, gpu: 'A100' }), /名称/);
    await assert.rejects(colab.saveHost({ alias: 'gpu-box', gpu: 'V100' }), /GPU/);
    await assert.rejects(colab.saveHost({ alias: 'gpu-box', gpu: 'A100', driveFolder: '../escape' }), /Drive 文件夹/);
    await assert.rejects(colab.saveHost({ alias: 'gpu-box', gpu: 'A100', driveFolder: '/absolute/path' }), /Drive 文件夹/);
    const saved = await colab.saveHost({ alias: 'colab-a100', gpu: 'A100', driveFolder: 'labs/a100' });
    assert.deepEqual(saved, { ok: true, alias: 'colab-a100', configFile: f.conf });
    assert.match(readFileSync(f.conf, 'utf8'), /^Host colab-a100$/m);
    assert.equal(colab.configFor('colab-a100'), f.conf);
    assert.equal(colab.configFor('autodl-4090'), '');
    assert.equal(colab.driveRoot({ alias: 'colab-a100', driveFolder: 'labs/a100' }), '/content/drive/MyDrive/labs/a100');
    assert.equal(colab.describe()[0].running, false);
    assert.equal(colab.describe()[0].driveFolder, 'labs/a100');
    await assert.rejects(colab.saveHost({ alias: 'another', gpu: 'A100', driveFolder: 'labs/a100' }), /另一台/);
    await assert.rejects(colab.saveHost({ alias: 'colab-a100', gpu: 'T4', driveFolder: 'labs/other' }), /新建/);

    calls.length = 0;
    let started = 0;
    state.statusOnly = false;
    state.sessionsError = true;
    await assert.rejects(colab.ensureRunning('colab-a100', () => started++), /没有开新机器/);
    assert.equal(calls.filter(c => c.includes(' new ')).length, 0, 'no allocation when the existing sessions could not be checked');
    state.sessionsError = false;
    calls.length = 0;
    assert.equal(await colab.ensureRunning('colab-a100', () => started++), true);
    const link = `ssh -F ${f.conf} -o BatchMode=yes -o ConnectTimeout=60 ${COLAB_LINK_PREFIX}colab-a100 true`;
    assert.equal(calls.filter(c => c.endsWith(' sessions')).length, 1);
    assert.deepEqual(calls.filter(c => !/ (sessions|whoami|usage)$/.test(c)), [
      `${f.colabBin} --config ${f.store} new -s colab-a100 --gpu A100`,
      `${f.colabBin} --config ${f.store} exec -s colab-a100 --timeout 20`,
      link
    ], 'verify the runtime key before opening the single shared SSH connection');
    assert.equal(started, 1);
    assert.equal(colab.describe()[0].running, true);
    calls.length = 0;
    await colab.ensureRunning('colab-a100', () => started++);
    assert.deepEqual(calls.filter(c => !/ (sessions|whoami|usage)$/.test(c)), [link], 'a running runtime is reused');
    assert.equal(started, 1);
    assert.equal(await colab.ensureRunning('autodl-4090'), false);

    calls.length = 0;
    state.flushError = true;
    let windowClosed = 0;
    const closeWindow = { beforeRelease: async () => { windowClosed++; calls.push('close window'); } };
    await assert.rejects(colab.stop('colab-a100', closeWindow), /已取消关机/);
    assert.equal(calls.some(c => c.includes(' stop ') || c.includes(' -O exit ')), false);
    assert.equal(windowClosed, 0, 'the window stays open to show why the shutdown was cancelled');
    assert.equal(colab.describe()[0].running, true);
    calls.length = 0;
    state.flushError = false;
    state.flushUnconfirmed = true;
    await assert.rejects(colab.stop('colab-a100'), /已取消关机/);
    assert.equal(calls.some(c => c.includes(' stop ')), false);
    calls.length = 0;
    state.flushUnconfirmed = false;
    const stopping = colab.stop('colab-a100', closeWindow);
    await assert.rejects(colab.ensureRunning('colab-a100'), /正在释放/, 'no reconnect while the runtime is stopping');
    await stopping;
    const actions = calls.filter(c => !/ (sessions|whoami|usage)$/.test(c));
    assert.equal(actions[0], `${f.colabBin} --config ${f.store} exec -s colab-a100 --timeout 125`);
    assert.equal(actions[1], 'close window');
    assert.match(actions[2], / stop -s runtime-colab-a100$/);
    assert.equal(actions[3], `ssh -F ${f.conf} -O exit ${COLAB_LINK_PREFIX}colab-a100`);
    assert.equal(colab.describe()[0].running, false);

    state.newError = "[colab] Creating session 'colab-a100'...\n[colab] Backend rejected accelerator 'A100'. You may not have quota";
    await assert.rejects(colab.ensureRunning('colab-a100'), /没有这种 GPU 的额度/);
    state.sessionsAfterError = '[?] untracked-runtime | Hardware: T4 | Shape: Standard | Variant: GPU';
    calls.length = 0;
    await assert.rejects(colab.ensureRunning('colab-a100'), /可能正在计费/);
    assert.equal(calls.filter(call => call.includes(' new ')).length, 1);
    assert.equal(calls.some(call => call.includes(' stop ')), false);
    const reopened = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, calls, state) });
    await assert.rejects(reopened.ensureRunning('colab-a100'), /已阻止重复开机/);
    assert.equal(calls.filter(call => call.includes(' new ')).length, 1, 'uncertain allocations survive an app restart');
    delete state.sessions;
    const registry = join(f.dataDir, 'colab-hosts.json');
    const records = JSON.parse(readFileSync(registry, 'utf8'));
    records.hosts[0].allocationPending.at -= 300001;
    writeFileSync(registry, JSON.stringify(records));
    state.newError = '';
    state.linkError = '[colab] Forbidden (HTTP 403): the server refused this request\n';
    calls.length = 0;
    await assert.rejects(colab.ensureRunning('colab-a100', undefined, 'invalid'), /GPU/);
    assert.equal(calls.length, 0);
    await assert.rejects(colab.ensureRunning('colab-a100', undefined, 'L4'), /issues\/320/, 'the reason is read back from the log');
    assert.ok(calls.some(call => call.endsWith('new -s colab-a100 --gpu L4')));
    assert.equal(colab.describe()[0].gpu, 'A100', 'a one-time GPU does not replace the default');
    await colab.saveHost({ alias: 'gpu-box', gpu: 'A100', driveFolder: '训练数据/实验 一' });
    assert.equal(colab.describe().find(item => item.alias === 'gpu-box').driveFolder, '训练数据/实验 一');
  } finally {
    f.clean();
  }
});

test('Drive mount: the consent link reaches the dialog, Enter releases it, and nothing connects unmounted', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const state = { signedIn: true };
    const colab = createColab({
      home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin },
      execute: fakeExecute(f, [], state), spawnProcess: fakeMount(f, state), ssh: 'ssh'
    });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });

    const [mount, again] = await Promise.all([colab.ensureMounted('colab-a100'), colab.ensureMounted('colab-a100')]);
    assert.equal(mount.needsConsent, 'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&state=x');
    assert.deepEqual(again, mount, 'both callers get the same waiting mount');
    assert.equal(state.mounts, 1);
    assert.equal(state.continued, undefined);
    assert.deepEqual(await colab.mountContinue('colab-a100'), { mounted: true });
    assert.equal(state.continued, true);
    assert.deepEqual(await colab.mountContinue('colab-a100'), { failed: '没有等待中的挂载，请重新连接' });
  } finally {
    f.clean();
  }
});

test('drive mount is skipped when the runtime already has it', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const state = { signedIn: true, mounted: true };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, [], state), ssh: 'ssh' });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });
    assert.deepEqual(await colab.ensureMounted('colab-a100'), { mounted: true }, 'already mounted, nothing to ask');
    assert.deepEqual(await colab.mountContinue('colab-a100'), { mounted: true });
  } finally {
    f.clean();
  }
});

test('late Drive consent retries only the mount on the same runtime', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const state = {};
    const calls = [];
    let mounts = 0;
    const spawnProcess = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough(); child.stderr = new PassThrough();
      child.kill = () => child.emit('close', null);
      child.stdin = { write: () => setImmediate(() => { child.stdout.write('[colab] Credentials propagated. Resuming mount...\nValueError: mount failed\n'); child.emit('close', 1); }) };
      if (++mounts === 1) setImmediate(() => child.stderr.write(MOUNT_PROMPT));
      else setImmediate(() => { child.stdout.write('Mounted at /content/drive\n'); child.emit('close', 0); });
      return child;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, calls, state), spawnProcess });
    await colab.saveHost({ alias: 'gpu', gpu: 'T4' });
    assert.ok((await colab.ensureMounted('gpu')).needsConsent);
    assert.deepEqual(await colab.mountContinue('gpu'), { mounted: true });
    assert.equal(mounts, 2);
    assert.equal(calls.some(call => call.includes(' new ')), false);
  } finally { f.clean(); }
});

test('preparing a host links conversations without copying credentials or executable files', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const scripts = [];
    const execute = (file, args) => {
      const command = String(args.at(-1));
      const match = command.match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/);
      if (match) scripts.push(Buffer.from(match[1], 'base64').toString('utf8'));
      const out = Promise.resolve({ stdout: '' });
      out.child = { stdin: { end() {} } };
      return out;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute, ssh: 'ssh' });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100', driveFolder: 'labs/a100' });
    await colab.prepareHost('colab-a100');
    assert.equal(scripts.length, 1);
    const script = scripts[0];
    assert.match(script, /mountpoint -q \/content\/drive/);
    assert.match(script, /link\(root, home \/ 'workspace'\)/);
    assert.match(script, /link\(root \/ 'brain', home \/ '.gemini\/antigravity\/brain'\)/);
    assert.doesNotMatch(script, /rm -rf|jetski-standalone-oauth-token|antigravity-hub-server/);
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100', installRequirements: true });
    await colab.prepareHost('colab-a100');
    assert.equal(scripts.length, 2);
    assert.match(scripts[1], /\/content\/\.agy-colab-venv/);
    assert.match(scripts[1], /'pip', 'install', '-r', 'requirements\.txt'/);
    await assert.rejects(colab.prepareHost('not-a-colab-host'), /不是 Colab 服务器/);
  } finally {
    f.clean();
  }
});

test('rclone copies only the selected Drive remote and requires a custom OAuth client', () => {
  const text = '[other]\ntype = drive\nrefresh = DO_NOT_COPY\n[work]\ntype = drive\nclient_id = test.apps.googleusercontent.com\nclient_secret = fixture-only\ntoken = {"refresh_token":"fixture-token"}\n';
  assert.match(colabRcloneConfig(text, 'work'), /^\[agy-drive\]\ntype = drive\n/m);
  assert.doesNotMatch(colabRcloneConfig(text, 'work'), /DO_NOT_COPY/);
  assert.throws(() => colabRcloneConfig(text, 'other'), /自有 OAuth/);
  assert.throws(() => colabRcloneConfig(text.replace('"refresh_token"', '"access_token"'), 'work'), /授权/);
});

test('rclone mounts the selected remote over pinned SSH and refuses to release without confirmed flush', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const alias = 'rclone-test';
    const rclone = join(f.bin, 'rclone');
    writeFileSync(rclone, 'fixture');
    const config = '[work]\ntype = drive\nclient_id = test.apps.googleusercontent.com\nclient_secret = fixture\ntoken = {"refresh_token":"fixture-refresh"}\n';
    const calls = [];
    let flushed = false;
    const cloud = {};
    const execute = (file, args) => {
      const call = { file, args };
      calls.push(call);
      if (args.some(arg => ['whoami','sessions','stop','usage'].includes(arg))) return Promise.resolve(cloudFixture(f,args,cloud));
      const code = Buffer.from(String(args.at(-1)).match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/)?.[1] || '', 'base64').toString();
      const run = Promise.resolve({ stdout: file === rclone ? config
        : args.includes('exec') ? `AGY_HOST_KEY ssh-ed25519 ${'A'.repeat(68)} fixture\n`
          : code.includes('fusermount3 -u') && flushed ? 'AGY_DRIVE_FLUSHED\n' : 'no\n' });
      run.child = { stdin: { end: input => { call.input = input; } } };
      return run;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute });
    await colab.saveHost({ alias, gpu: 'T4', rcloneRemote: 'work' });
    writeStore(f.store, [alias]);
    assert.deepEqual(await colab.ensureMounted(alias), { mounted: true });
    const mount = calls.find(call => call.input?.includes('[agy-drive]'));
    assert.equal(mount.args.at(-2), `${COLAB_LINK_PREFIX}${alias}`);
    assert.match(readFileSync(f.conf, 'utf8'), /StrictHostKeyChecking yes/);
    assert.ok(mount.input.includes('fixture-refresh'));
    assert.equal(calls.some(call => call.args.join(' ').includes('fixture-refresh')), false);
    await assert.rejects(colab.stop(alias), /已取消关机/);
    assert.equal(calls.some(call => call.args.includes('stop')), false);
    flushed = true;
    await colab.stop(alias);
    assert.ok(calls.some(call => call.args.includes('stop')));
  } finally { f.clean(); }
});

test('remembered sign-in is sent only over a host-verified SSH session, via stdin', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const alias = 'remember';
    const secret = Buffer.from('synthetic sign in').toString('base64');
    const publicKey = `ssh-ed25519 ${'A'.repeat(68)}`;
    const calls = [];
    let stored = '';
    const vault = {
      readSecret: scope => { assert.equal(scope, 'colab-signin:remember'); return { ok: true, exists: true, value: secret }; },
      writeSecret: (scope, value) => { assert.equal(scope, 'colab-signin:remember'); stored = value; return { ok: true }; }
    };
    const cloud = {};
    const execute = (file, args) => {
      const call = { file, args };
      calls.push(call);
      if (args.some(arg => ['whoami','sessions','stop','usage'].includes(arg))) return Promise.resolve(cloudFixture(f,args,cloud));
      const run = Promise.resolve().then(() => ({ stdout: call.input?.includes('AGY_HOST_KEY') ? `AGY_HOST_KEY ${publicKey} fixture\n`
        : call.input?.includes('AGY_DRIVE_FLUSHED') ? 'AGY_DRIVE_FLUSHED\n'
          : Buffer.from(String(args.at(-1)).match(/echo ([A-Za-z0-9+/=]+) \| base64 -d/)?.[1] || '', 'base64').toString().includes('base64 -w 0') ? secret : '' }));
      run.child = { stdin: { end: input => { call.input = input; } } };
      return run;
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute, vault });
    await colab.saveHost({ alias, gpu: 'T4', keepSignIn: true });
    writeStore(f.store, [alias]);
    await colab.prepareHost(alias);
    const verified = calls.find(call => call.input === secret);
    assert.match(readFileSync(f.conf, 'utf8'), /StrictHostKeyChecking yes/);
    assert.equal(verified.args.at(-2), `${COLAB_LINK_PREFIX}${alias}`);
    assert.equal(verified.input, secret);
    assert.equal(calls.some(call => call.args.join(' ').includes(secret)), false);
    assert.equal(readFileSync(join(f.dataDir, 'colab-known-remember'), 'utf8'), `remember ${publicKey}\n`);
    await colab.stop(alias);
    assert.equal(stored, secret, 'orderly shutdown saves only to the local vault');
    assert.ok(calls.some(call => call.args.includes('stop')));
  } finally { f.clean(); }
});

test('idle release is opt-in and requires 30 observed minutes without activity or probe failure', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const state = { idle: true };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, [], state), spawnProcess: () => ({ on() {}, kill() {} }) });
    const alias = 'gpu';
    await colab.saveHost({ alias, gpu: 'T4' });
    await colab.ensureRunning(alias);
    await colab.prepareHost(alias);
    const m = n => n * 60000;
    const sweep = (n, open = false) => colab.sweep(() => open, m(n));
    for (let n = 0; n <= 60; n++) assert.deepEqual(await sweep(n), [], 'manual shutdown is the default, including old hosts');
    assert.equal(colab.describe()[0].running, true);
    await colab.saveHost({ alias, gpu: 'T4', autoStop: true });
    await colab.prepareHost(alias);
    for (let n = 0; n <= 25; n++) assert.deepEqual(await sweep(n), []);
    state.idle = false;
    assert.deepEqual(await sweep(26), [], 'a new process blocks release');
    state.idle = true;
    assert.deepEqual(await sweep(27), []);
    assert.deepEqual(await sweep(28, true), [], 'reopening the window resets the clock');
    assert.deepEqual(await sweep(29), []);
    state.probeError = true;
    assert.deepEqual(await sweep(58), [], 'a failed probe after waking cannot release');
    state.probeError = false;
    for (let n = 59; n < 89; n++) assert.deepEqual(await sweep(n), []);
    assert.deepEqual(await sweep(89), [alias]);
    assert.equal(colab.describe()[0].running, false);
  } finally { f.clean(); }
});

test('a running host holds one SSH child and prevents idle sleep only for its lifetime', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const children = [];
    const pending = new Map();
    const timers = { setTimeout: (fn, ms) => (pending.set(fn, ms), fn), clearTimeout: fn => pending.delete(fn) };
    const spawnProcess = (file, args) => {
      const child = new EventEmitter();
      child.pid = 42;
      child.kill = () => child.emit('close', 0);
      calls.push([file, ...args]);
      children.push(child);
      return child;
    };
    const queries = [];
    const state = {};
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, spawnProcess, timers, execute: fakeExecute(f, queries, state) });
    await colab.saveHost({ alias: 'colab-a100', gpu: 'A100' });
    colab.ensureKeepAlive('colab-a100');
    assert.deepEqual(calls, [], 'a stopped runtime must not get a keep-alive connection');
    writeStore(f.store, ['colab-a100']);
    colab.ensureKeepAlive('colab-a100');
    colab.ensureKeepAlive('colab-a100');
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], ['/usr/bin/caffeinate', '-i', '-w', '42']);
    children[0].emit('close', 255);
    const [[retry, delay]] = pending;
    assert.equal(delay, 5000);
    pending.delete(retry);
    await retry();
    assert.ok(queries.some(call => call.endsWith(' sessions')), 'a reconnect first reconciles the original runtime');
    assert.equal(calls.length, 4, 'retrying replaces the failed connection without allocating a runtime');
    children[2].emit('close', 255);
    assert.deepEqual([...pending.values()], [10000]);
    colab.dropKeepAlive('colab-a100');
    assert.equal(pending.size, 0, 'manual release cancels the queued reconnect');
  } finally {
    f.clean();
  }
});

test('Colab sign-in: the link comes from the CLI and the pasted code goes back to it', async () => {
  const f = fixture();
  try {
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
    writeFileSync(join(f.dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a', gpu: 'A100', keepSignIn: true }] }));
    const dropped = [];
    const vault = { deleteSecret: scope => (dropped.push(scope), { ok: true }) };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, spawnProcess, vault });
    await assert.rejects(colab.finishLogin('4/0AeaYSHB_abcdefghij'), /过期/, 'no sign-in waiting yet');
    assert.deepEqual(await colab.startLogin(), { url: 'https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x' });
    await assert.rejects(colab.finishLogin('not a code!'), /授权码格式不对/);
    const status = await colab.finishLogin(' 4/0AeaYSHB_abcdefghij ');
    assert.equal(pasted, '4/0AeaYSHB_abcdefghij\n');
    assert.equal(status.signedIn, true);
    assert.equal(status.balance, 723.54);
    assert.deepEqual(dropped, [], 'Colab compute account is decoupled from saved remote Antigravity sign-in');
    colab.clearSavedSignIn('gpu-a');
    assert.deepEqual(dropped, ['colab-signin:gpu-a'], 'explicit clearSavedSignIn removes the host key from Keychain');
  } finally {
    f.clean();
  }
});

test('connecting a Colab server starts it, mounts Drive and prepares it before anything connects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-colab-relay-'));
  try {
    const events = [];
    const windows = [{ targetId: 'win-local', sshHost: '', sshKind: 'local' }];
    const conf = '/home/u/.ssh/agy-max-colab.conf';
    const colab = {
      describe: () => [{ alias: 'colab-a100', gpu: 'A100', running: Boolean(colab.running), mounting: false, driveFolder: 'labs/a100', startedAt: 123 }],
      isHost: host => host === 'colab-a100',
      configFor: host => (host === 'colab-a100' ? conf : ''),
      ensureRunning: async (host, onStart) => {
        events.push(`start:${host}`);
        if (colab.fail) throw Error('没能开出 Colab 机器');
        onStart();
      },
      ensureMounted: async () => {
        events.push('mount');
        return colab.consent ? { needsConsent: 'https://accounts.google.com/x' } : { mounted: true };
      },
      prepareHost: async host => { events.push(`prepare-host:${host}`); }
    };
    const relay = createWindowRelay({
      hubWindows: {
        list: () => windows,
        cdpSend: async () => ({}),
        evalIn: async (_targetId, expr) => {
          if (expr.startsWith('typeof globalThis.sshRemote?.connect')) return !colab.missingApi;
          if (expr.includes('sshRemote?.connect')) {
            const host = expr.match(/_h=("[^"]*")/)?.[1] || '';
            const opts = expr.match(/_o=(\{[^}]*\})/)?.[1] || '{}';
            events.push(`connect:(${host},${opts})`);
            windows.push({ targetId: 'win-colab', sshHost: 'colab-a100', sshKind: 'ssh' });
            return { ok: true };
          }
          return null;
        },
        pollNow: async () => {}
      },
      tabsStore: createSshTabsStore({ filePath: join(root, 'tabs.json') }),
      validateDestination: validateSshDestination,
      home: root,
      userDataDir: root,
      prepareRemote: async host => { events.push(`prepare:${host}`); },
      colab,
      onProgress: (host, stage) => events.push(`progress:${stage}`),
      sleep: async () => {}
    });

    const listed = relay.snapshot('').availableHosts.find(item => item.host === 'colab-a100');
    assert.deepEqual(listed, { host: 'colab-a100', detail: 'Colab A100', configFile: conf, source: 'colab', colab: { gpu: 'A100', running: false, mounting: false, autoStop: false, driveFolder: 'labs/a100', startedAt: 123 }, open: false });

    colab.missingApi = true;
    await assert.rejects(relay.switchTo({sourceTargetId:'win-local',targetHost:'colab-a100',gpu:'T4'}),/未申请新机器/);
    assert.equal(events.some(e=>e.startsWith('start:')),false);
    colab.missingApi = false;
    colab.fail = true;
    await assert.rejects(relay.switchTo({ sourceTargetId: 'win-local', targetHost: 'colab-a100' }), /没能开出/);
    assert.equal(events.some(event => event.startsWith('connect:')), false, 'nothing connects to a runtime that did not start');
    colab.fail = false;
    events.length = 0;
    await relay.switchTo({ sourceTargetId: 'win-local', targetHost: 'colab-a100' });
    assert.deepEqual(events, [
      'start:colab-a100', 'progress:colab', 'mount', 'prepare-host:colab-a100', 'progress:prepare', 'prepare:colab-a100', 'progress:connect',
      `connect:("colab-a100",{"configFile":"${conf}"})`, 'progress:window', 'progress:done'
    ]);
    assert.deepEqual(relay.snapshot('').tabs.find(tab => tab.host === 'colab-a100').colab, { gpu: 'A100', running: false, mounting: false, autoStop: false, driveFolder: 'labs/a100', startedAt: 123 });

    // Without an allowed Drive, no window is opened and the caller is told to ask the user.
    colab.consent = true;
    events.length = 0;
    windows.splice(1); // forget the window opened above, so this call goes through the full path again
    const consent = await relay.switchTo({ sourceTargetId: 'win-local', targetHost: 'colab-a100' });
    assert.deepEqual(consent, { ok: true, host: 'colab-a100', needsDriveConsent: 'https://accounts.google.com/x' });
    assert.equal(events.some(event => event.startsWith('connect:')), false);
    assert.equal(events.includes('prepare-host:colab-a100'), false, 'the host is prepared after the mount');
    colab.running = true;
    const closed = relay.snapshot('').tabs.find(tab => tab.host === 'colab-a100');
    assert.equal(closed.open, false);
    assert.equal(closed.colab.running, true, 'a closed window still leaves access to shutdown');
    await assert.rejects(relay.switchTo({ sourceTargetId: 'win-other', callerHost: 'other', targetHost: 'colab-a100' }), /请在本机窗口/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('remote Max install leaves host-key checking to the config for Colab runtimes only', async () => {
  const seen = [];
  const install = createRemoteMaxInstaller({
    targetOf: host => ({ host, port: '' }),
    configOf: () => ({ configFile: '' }),
    installedBundle: () => null,
    latestBundle: async () => null,
    compareVersions: () => 0,
    hostKeyArgs: host => (host === 'colab-a100' ? ['-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null'] : ['-o', 'StrictHostKeyChecking=yes']),
    execute(_exe, args) {
      seen.push(args);
      const out = Promise.resolve({ stdout: 'AGY_MAX_PREP={"google":1}\n' });
      out.child = { stdin: { on() {}, end() {} } };
      return out;
    }
  });
  await install.prepare('colab-a100');
  await install.prepare('autodl-4090');
  assert.equal(seen[0].includes('StrictHostKeyChecking=yes'), false);
  assert.equal(seen[1].includes('StrictHostKeyChecking=yes'), true);
});

test('ambiguous HTTP and timeout outcomes keep the lock until a verified explicit unlock', { skip: posixOnly }, async () => {
  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    const colab = createColab({
      home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin },
      execute: fakeExecute(f, calls, state), ssh: 'ssh',
      spawnProcess: () => ({ on() {}, kill() {} })
    });
    await colab.saveHost({ alias: 'colabtest', gpu: 'A100', highMem: true });

    // A gateway error is not proof that the assignment failed.
    state.newError = '[colab] Backend returned HTTP 503 while allocating A100. capacity may be temporarily unavailable; try another accelerator or omit --high-mem.';
    await assert.rejects(colab.ensureRunning('colabtest'), /大内存机器（HTTP 503）/);
    assert.ok(colab.describe()[0].allocationPending);
    await assert.rejects(colab.ensureRunning('colabtest'), /已阻止重复开机/);
    assert.equal(calls.filter(c => c.includes(' new ')).length, 1);
    assert.deepEqual(await colab.clearAllocationPending('colabtest'), { ok: true, cleared: true });
    assert.equal(colab.lastError('colabtest'), null);

    // Immediately retrying with highMem: false succeeds without waiting 5 minutes.
    state.newError = '';
    calls.length = 0;
    await colab.ensureRunning('colabtest', () => {}, 'T4', { highMem: false });
    const newCall = calls.find(c => c.includes(' new '));
    assert.match(newCall, /--gpu T4/);
    assert.doesNotMatch(newCall, /--high-mem/, 'boot override can disable highMem without mutating default');
    assert.equal(colab.describe()[0].highMem, true, 'default highMem remains until edited');
    await colab.stop('colabtest');

    // 2. Genuine ReadTimeout keeps the 5-minute safety lock, records the reason, and clearAllocationPending verifies cloud first.
    state.newError = '[colab] Allocation request for A100 timed out. Run `colab sessions` to check.';
    await assert.rejects(colab.ensureRunning('colabtest'), /上次开机结果尚未确认[\s\S]*上次失败原因：.*超时/);
    assert.ok(colab.describe()[0].allocationPending?.reason, 'lock records why the previous attempt failed');

    // If an untracked runtime exists on the server, clearAllocationPending refuses to unlock.
    state.sessions = '[?] gpu-a100-s-ghost | Hardware: A100 | Shape: Standard | Variant: GPU';
    await assert.rejects(colab.clearAllocationPending('colabtest'), /未识别的运行中机器/);

    // Once cloud confirms empty, clearAllocationPending unlocks cleanly.
    delete state.sessions;
    assert.deepEqual(await colab.clearAllocationPending('colabtest'), { ok: true, cleared: true });
    assert.equal(colab.describe()[0].allocationPending, undefined);

    // 3. Error translations cover TLS EOF, proxy 503, and expired auth.
    assert.match(colabErrorMessage('[colab] WebSocket connection failed: [SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol'), /Fake-IP/);
    assert.match(colabErrorMessage('WebSocketProxyException: failed CONNECT via proxy status: 503'), /HTTP 503/);
    assert.match(colabErrorMessage('google.auth.exceptions.RefreshError: invalid_grant'), /登录已失效/);
  } finally {
    f.clean();
  }
});

test('Colab openShared auto-retries on Fake-IP SSL EOF (switching bridge route) and stale local HTTP 429', { skip: posixOnly }, async () => {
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
      if (args.includes('usage')) return { stdout: USAGE.replace('assignments: 1', 'assignments: ' + (state.remaining || 0)) };
  if (args.includes('whoami')) return Promise.resolve({stdout:'Email: test@example.test'});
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
      return Promise.resolve({ stdout: '' });
    };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute, netBridge, spawnProcess: () => ({ on() {}, kill() {} }) });
    await colab.saveHost({ alias: 'c1', gpu: 'T4' });
    writeStore(f.store, ['c1']);
    assert.equal(await colab.ensureRunning('c1'), true);
    assert.equal(sshAttempts, 2, 'openShared retried once after SSL EOF');
    assert.equal(failures.length, 1, 'netBridge was notified to switch routes');
    assert.equal(exitCalls, 1, 'stale local ControlMaster was cleared before retry');
    assert.match(readFileSync(f.conf, 'utf8'), /unset NODE_USE_ENV_PROXY/, 'ProxyCommand injects bridge proxy and strips NODE_USE_ENV_PROXY');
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
    assert.equal(Object.hasOwn(env, 'NODE_USE_ENV_PROXY'), false, 'NODE_USE_ENV_PROXY is stripped for Python');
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

    // Non-Colab host is strictly blocked with 403.
    assert.match((await sendConnect('evil.example.com:443')).line, /403 Forbidden/);

    // First call hits upstream 503 -> automatically fails over to DoH real IPv4 (bypassing Fake-IP 198.18.0.213) and pipes bytes!
    const r1 = await sendConnect('8080-test.asia-southeast1.prod.r.colab.dev:443');
    assert.equal(tunnelCalls, 1);
    assert.equal(dohCalls, 1, 'upstream 503 triggered DoH fallback for Fake-IP');
    assert.deepEqual(dialed, ['34.50.156.23:443'], 'dialed real DoH public IP instead of Fake-IP');
    assert.match(r1.line, /200 Connection Established/);
    assert.equal(r1.echoed, 'ping');

    // Inspect reports Fake-IP, active DoH route & masked proxy cleanly.
    const info = await bridge.inspect();
    assert.equal(info.isFakeIp, true);
    assert.equal(info.activeRoute, 'doh');
    assert.equal(info.upstreamProxy, 'http://127.0.0.1:1082');

    bridge.close();
    assert.equal(existsSync(bridge.proxyFile), false, 'proxy file is cleaned up on close');
  } finally {
    bridge?.close?.();
    echoServer?.close?.();
    f.clean();
  }
});

test('diagnose.mjs runs read-only Colab diagnostics without starting SSH and surfaces lock unlock + high-mem A100 warning', async () => {
  const f = fixture();
  try {
    let sshInvoked = false;
    const colab = {
      isHost: h => h === 'colabtest',
      logPath: f.log,
      status: async () => ({ supported: true, installed: true, signedIn: true, balance: 612.9, ratePerHour: 0, assignments: 0 }),
      syncSessions: async () => [],
      describe: () => [{
        alias: 'colabtest', gpu: 'A100', highMem: true, running: false, driveFolder: 'agy-max/colabtest',
        allocationPending: { at: Date.now() - 30000, endpoints: [], reason: 'HTTP 503 无货' }
      }],
      lastError: () => ({ message: 'Colab 暂时没有可用的 A100 大内存机器（HTTP 503）', at: Date.now() })
    };
    const colabNet = {
      inspect: async () => ({ upstreamProxy: 'http://127.0.0.1:1082', osIps: ['198.18.0.213'], isFakeIp: true, colabDevIps: ['198.18.0.218'], colabDevFakeIp: true, activeRoute: 'doh', lastError: '' })
    };
    const colabDiag = createColabDiagnoser({ colab, colabNet, home: f.home });
    const diagnoser = createServerDiagnoser({
      targetOf: h => ({ host: h, port: '' }),
      configOf: () => ({ configFile: f.conf }),
      execute: async () => { sshInvoked = true; throw Error('must not run ssh when stopped'); },
      hostProvider: { isHost: colab.isHost, diagnose: colabDiag.diagnose }
    });
    const report = await diagnoser.diagnose('colabtest');
    assert.equal(sshInvoked, false, 'diagnose never runs SSH on a stopped Colab runtime');
    assert.equal(report.colab, true);
    assert.ok(report.actions.includes('clearColabLock'), 'offers one-click lock verification & unlock');
    assert.match(report.items.find(i => i.id === 'colab-auth').value, /613 CU/);
    assert.match(report.items.find(i => i.id === 'colab-lock').value, /0 台新增机器/);
    assert.match(report.items.find(i => i.id === 'colab-config').fix, /A100\/H100/);
    assert.match(report.items.find(i => i.id === 'fakeip').value, /本地桥自动绕过/);
  } finally {
    f.clean();
  }
});

test('UI: Colab boot card toggles highMem, failure notifies + offers GPU switch / lock unlock, and context menu edits config', async () => {
  const busSource = readFileSync(corePath('packages/core/client-bus.js'), 'utf8');
  const colabSource = readFileSync(new URL('../plugins/colab/native-colab.js', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../plugins/ssh-remote/native-ssh-tabs.js', import.meta.url), 'utf8');
  const roots = new Map();
  const requests = [];
  const notifications = [];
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
  let switchMode = '503';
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
    __agyInstalledModules: ['colab', 'ssh-remote'],
    setTimeout, clearTimeout, setInterval, clearInterval, Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON, RegExp
  });
  vm.runInContext(busSource, ctx);
  vm.runInContext(colabSource, ctx);
  vm.runInContext(source, ctx);

  const mod = ctx.__agyCreateSshProjects({
    isMac: true,
    uiText: zh => zh,
    options: () => ({ sshServerTabs: true }),
    notify: n => notifications.push(n),
    renderRoot: (key, _p, _b, _s, el) => roots.set(key, el),
    dropRoot: key => roots.delete(key),
    request: async (method, params) => {
      requests.push({ method, params });
      if (method === 'sshTabs.list') {
        return {
          ok: true, currentHost: '', localOpen: true, localEmail: 'me@gmail.com', tabs: [], checks: {},
          availableHosts: [{
            host: 'colabtest', detail: 'Colab A100', configFile: '/tmp/c.conf', source: 'colab', open: false,
            colab: { gpu: 'A100', highMem: true, running: false, mounting: false, autoStop: false, driveFolder: 'agy-max/colabtest' }
          }]
        };
      }
      if (method === 'sshTabs.switch') {
        if (switchMode === '503') throw Error('Colab 暂时没有可用的 A100 大内存机器（HTTP 503）\nBackend returned HTTP 503');
        if (switchMode === 'lock') throw Error('上次开机结果尚未确认，可能正在计费；已阻止重复开机。');
        return { ok: true };
      }
      if (method === 'colab.status') return { supported: true, installed: true, signedIn: true, balance: 612, ratePerHour: 0 };
      return { ok: true };
    }
  });
  const rerender = () => [renderNode(rootElement, 'r'), ...[...roots].map(([k, el]) => renderNode(el, k))];

  try {
    mod.sync({ enabled: true });
    await mod.refresh();
    let tree = rerender();

    // 1. Clicking stopped Colab host opens boot card with High-RAM toggle and A100 warning.
    const row = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-row' && n.props['data-host'] === 'colabtest')[0];
    assert.match(textOf(row), /Colab A100 大内存 未连接/);
    row.props.onClick();
    tree = rerender();
    const bootCard = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-boot-card')[0];
    assert.ok(bootCard);
    assert.match(textOf(bootCard), /HTTP 503/);
    const hmCheckbox = findAll(bootCard, n => n.props?.['data-testid'] === 'agy-colab-boot-highmem')[0];
    assert.equal(hmCheckbox.props.checked, true);
    // Uncheck highMem and submit -> fails with 503 -> triggers notify + shows error card with "换卡 / 关大内存" + sidebar failure reason!
    hmCheckbox.props.onChange({ target: { checked: false } });
    tree = rerender();
    const bootForm = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-boot-card')[0];
    bootForm.props.onSubmit({ preventDefault() {} });
    await new Promise(r => setTimeout(r, 0));
    tree = rerender();
    const switchReq = requests.find(r => r.method === 'sshTabs.switch');
    assert.equal(switchReq.params.highMem, false);
    assert.equal(notifications.length, 1, 'failure fires a visible notification');
    assert.match(notifications[0].message, /HTTP 503/);
    const errCard = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-error-card')[0];
    assert.ok(findAll(errCard, n => n.props?.['data-testid'] === 'agy-colab-switch-gpu').length === 1);
    const failedRow = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-row' && n.props['data-host'] === 'colabtest')[0];
    assert.match(textOf(failedRow), /失败：.*A100 大内存/);

    // 2. Lock error shows "核对无机器并解锁" button which calls colab.clearPending.
    switchMode = 'lock';
    const retryBtn = findAll(errCard, n => n.tag === 'button' && textOf(n) === '重试')[0];
    retryBtn.props.onClick();
    await new Promise(r => setTimeout(r, 0));
    tree = rerender();
    const lockCard = findAll(tree, n => n.props?.['data-testid'] === 'agy-ssh-error-card')[0];
    const unlockBtn = findAll(lockCard, n => n.props?.['data-testid'] === 'agy-colab-clear-lock')[0];
    assert.ok(unlockBtn, 'lock error card offers one-click verify & unlock');
    switchMode = 'ok';
    const previousStarts = requests.filter(r => r.method === 'sshTabs.switch').length;
    unlockBtn.props.onClick();
    await new Promise(r => setTimeout(r, 0));
    assert.ok(requests.some(r => r.method === 'colab.clearPending' && r.params.host === 'colabtest'));

    assert.equal(requests.filter(r => r.method === 'sshTabs.switch').length, previousStarts, 'verify and unlock must not start a paid machine');

    // 3. Context menu has "编辑 Colab 配置…" which opens ColabDialog pre-filled with colabtest.
    row.props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 50, clientY: 80 });
    tree = rerender();
    const editItem = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-menu-edit')[0];
    assert.ok(editItem);
    editItem.props.onClick();
    tree = rerender();
    const colabDialog = findAll(tree, n => n.props?.['data-testid'] === 'agy-colab-dialog')[0];
    assert.ok(colabDialog);
    assert.match(textOf(colabDialog), /编辑 Colab 配置：colabtest/);
  } finally {
    mod.dispose();
  }
});

test('3-account decoupling: rclone Drive summary redacts secrets, whoami parses email, and stopped hosts can switch Drive', { skip: posixOnly }, async () => {
  assert.equal(parseColabWhoamiEmail('Auth provider: oauth2\nEmail: compute@gmail.com\n'), 'compute@gmail.com');
  const remotes = summarizeRcloneDriveRemotes(JSON.stringify({
    gdrive: { type: 'drive', client_id: '123.apps.googleusercontent.com', client_secret: 'TOP_SECRET', token: '{"refresh_token":"SECRET_RT"}', scope: 'drive' },
    public_drive: { type: 'drive', token: '{"refresh_token":"SECRET_RT"}' },
    seeta: { type: 'sftp', host: '1.2.3.4' }
  }));
  assert.deepEqual(remotes, [
    { name: 'gdrive', customOauth: true, authorized: true, ready: true, scope: 'drive' },
    { name: 'public_drive', customOauth: false, authorized: true, ready: false, scope: '' }
  ]);
  assert.equal(JSON.stringify(remotes).includes('SECRET'), false, 'no token or client_secret leaks into summary');

  const f = fixture();
  try {
    const calls = [];
    const state = { signedIn: true };
    const colab = createColab({ home: f.home, dataDir: f.dataDir, platform: 'darwin', env: { PATH: f.bin }, execute: fakeExecute(f, calls, state) });
    await colab.saveHost({ alias: 'box', gpu: 'T4', driveFolder: 'agy-max/box' });
    // Explicit allowChangeDrive succeeds while stopped, switching to an independent rclone Drive.
    await colab.saveHost({ alias: 'box', gpu: 'T4', driveFolder: 'lab/box', rcloneRemote: 'gdrive', allowChangeDrive: true });
    assert.equal(colab.describe()[0].rcloneRemote, 'gdrive');
    assert.equal(colab.describe()[0].driveMode, 'rclone');
    assert.equal(colab.describe()[0].driveFolder, 'lab/box');
    // Refuses changing Drive while the runtime is actively running.
    writeStore(f.store, ['box']);
    await assert.rejects(colab.saveHost({ alias: 'box', gpu: 'T4', driveFolder: 'lab/other', rcloneRemote: '', allowChangeDrive: true }), /正在运行中/);
  } finally {
    f.clean();
  }
});

test('unknown responses, unmapped runtimes and parallel starts cannot double allocate', async t => {
  const f = fixture();
  t.after(f.clean);
  const calls = [], state = { newError: 'ConnectionError: socket closed after sending request' };
  const options = { home:f.home, dataDir:f.dataDir, platform:'darwin', env:{PATH:f.bin},
    execute:fakeExecute(f,calls,state), spawnProcess:()=>new EventEmitter() };
  const c = createColab(options);
  await c.saveHost({alias:'gpu',gpu:'T4'});
  const attempt = c.ensureRunning('gpu');
  await assert.rejects(createColab(options).ensureRunning('gpu'), /稍后重试/);
  await assert.rejects(attempt, /阻止重复开机/);
  await assert.rejects(c.ensureRunning('gpu'), /阻止重复开机/);
  await assert.rejects(c.logout(), /核对/);
  await assert.rejects(c.stop('gpu'), /未能确认/);
  await assert.rejects(c.saveHost({alias:'gpu',gpu:'T4',driveFolder:'other',allowChangeDrive:true}),/尚未确认/);
  for (const bad of ['', 'unexpected format', '[?] vm-A | Hardware: T4\ntruncated']) {
    state.sessions = bad;
    await assert.rejects(c.clearAllocationPending('gpu'), /无法核对/);
    assert.ok(c.describe()[0].allocationPending);
  }
  state.sessions = noSessions;
  await c.clearAllocationPending('gpu');
  state.sessions = '[?] vm-A | Hardware: T4';
  await assert.rejects(c.ensureRunning('gpu'), /阻止重复开机/);
  assert.equal(calls.filter(line => line.includes(' new ')).length, 1);
});

test('shutdown is tied to the flushed endpoint and requires verified absence on the original account', async t => {
  const f = fixture();
  t.after(f.clean);
  const calls = [], state = {};
  const c = createColab({ home:f.home, dataDir:f.dataDir, platform:'darwin', env:{PATH:f.bin},
    execute:fakeExecute(f,calls,state),spawnProcess:()=>new EventEmitter() });
  await c.saveHost({alias:'gpu',gpu:'T4'});
  await c.ensureRunning('gpu');
  const before = readFileSync(f.store,'utf8');
  await assert.rejects(c.logout(),/释放机器/);
  state.email = 'other@example.test';
  await assert.rejects(c.syncSessions(), /原账号/);
  await assert.rejects(c.stop('gpu'), /原账号/);
  assert.equal(readFileSync(f.store,'utf8'),before);
  delete state.email;
  await assert.rejects(c.stop('gpu',{beforeRelease:async()=>writeFileSync(f.store,'{"gpu":{"endpoint":"vm-B"}}')}),/已变更/);
  assert.equal(calls.some(line=>line.includes(' stop ')),false);
  writeFileSync(f.store,'{broken');
  await assert.rejects(c.stop('gpu'), /损坏/);
  await assert.rejects(c.ensureRunning('gpu'), /损坏/);
  assert.equal(readFileSync(f.store,'utf8'),'{broken');
  writeFileSync(f.store,before);
  state.stopIgnored = true;
  state.remaining = 1;
  await assert.rejects(c.stop('gpu'), /仍在云端/);
  assert.equal(c.describe()[0].running,true);
  state.stopIgnored = false;
  state.remaining = 0;
  assert.equal((await c.stop('gpu')).ok,true);
  assert.equal(c.describe()[0].running,false);
  assert.deepEqual(state.stopped,['runtime-gpu']);
  assert.equal(calls.some(line=>line.includes(' logout')),false);
});

test('diagnostics never certify an unverified or unmatched cloud session as stopped', async t => {
  const f = fixture();
  t.after(f.clean);
  for (const mode of ['offline','orphan','mismatch']) {
    const report = await createColabDiagnoser({ home:f.home,dnsLookup:async()=>[],colab:{
      describe:()=>[{alias:'gpu',gpu:'T4',running:false}],
      status:async()=>({signedIn:true,installed:true,balance:150,assignments:1}),
      syncSessions:async()=>{if(mode==='offline')throw Error('offline');return mode==='orphan'?[{name:'?',endpoint:'demo'}]:[];}
    }}).diagnose('gpu');
    assert.notEqual(report.overall,'healthy');
    assert.match(report.items.find(item=>item.id==='colab-runtime').value,/未确认/);
  }
});

test('standalone Colab requires a confirmed window for the requested host', async () => {
  const {confirmColabWindow}=await import('../plugins/colab/service.mjs');
  const windows = [{targetId:'other',sshKind:'ssh',sshHost:'different'}];
  const focused = [];
  const api = {list:()=>windows,cdpSend:async id=>focused.push(id)};
  for(const result of [undefined,{ok:false},{ok:true}])await assert.rejects(confirmColabWindow(api,'gpu',result,undefined,0));
  windows.push({targetId:'right',sshKind:'ssh',sshHost:'gpu'});
  assert.equal((await confirmColabWindow(api,'gpu',{ok:true},undefined,0)).ok,true);
  assert.deepEqual(focused,['right']);
});

test('bridge closed during startup cannot publish a stale proxy address', async t => {
  const f=fixture();
  t.after(f.clean);
  const bridge=createColabNetBridge({home:f.home,dataDir:f.dataDir});
  const opening=bridge.ensureStarted();
  bridge.close();
  await assert.rejects(opening,/关闭/);
  assert.equal(existsSync(bridge.proxyFile),false);
});

test('a false empty session response never clears a running endpoint or unlocks billing', async t => {
  const f=fixture();
  t.after(f.clean);
  const calls=[],state={};
  const c=createColab({home:f.home,dataDir:f.dataDir,platform:'darwin',env:{PATH:f.bin},execute:fakeExecute(f,calls,state),spawnProcess:()=>new EventEmitter()});
  await c.saveHost({alias:'gpu',gpu:'T4'});
  await c.ensureRunning('gpu');
  state.sessions=noSessions;
  state.remaining=1;
  await assert.rejects(c.syncSessions(),/不一致/);
  assert.equal(c.describe()[0].running,true);
  state.remaining=0;
  await assert.rejects(c.ensureRunning('gpu'),/未自动申请/);
  await assert.rejects(c.ensureRunning('gpu',undefined,undefined,{allowCreate:false}),/未自动申请/);
  assert.equal(calls.filter(line=>line.includes(' new ')).length,1);
  c.close();
});

test('a failed identity check never becomes a successful shutdown', async t => {
  const f=fixture();
  t.after(f.clean);
  const calls=[],state={};
  const fake = fakeExecute(f,calls,state);
  let accountReads = 0;
  const c=createColab({home:f.home,dataDir:f.dataDir,platform:'darwin',env:{PATH:f.bin},
    execute:(file,args)=>args.includes('whoami') && ++accountReads>1 ? Promise.resolve({stdout:'unknown'}) : fake(file,args),
    spawnProcess:()=>new EventEmitter()});
  await c.saveHost({alias:'gpu',gpu:'T4'});
  writeStore(f.store,['gpu']);
  await assert.rejects(c.stop('gpu'),/算力账号/);
  assert.equal(calls.some(line=>line.includes(' stop ')),false);
  assert.equal(c.describe()[0].running,true);
});

test('auto-stop cancels when another runtime replaces the host during an idle probe', async t => {
  const f=fixture();
  t.after(f.clean);
  const calls=[],state={idle:true};
  const mock=fakeExecute(f,calls,state);
  let replace=false;
  const c=createColab({home:f.home,dataDir:f.dataDir,platform:'darwin',env:{PATH:f.bin},
    spawnProcess:()=>new EventEmitter(),execute:(file,args)=>{
      if (replace && file==='ssh') writeFileSync(f.store,'{"gpu":{"endpoint":"replacement"}}');
      return mock(file,args);
    }});
  await c.saveHost({alias:'gpu',gpu:'T4',autoStop:true});
  await c.ensureRunning('gpu');
  await c.prepareHost('gpu');
  for (let n=0;n<30;n++)await c.sweep(()=>false,n*60000);
  replace=true;
  assert.deepEqual(await c.sweep(()=>false,30*60000),[]);
  assert.equal(calls.some(s=>s.includes(' stop ')||s.includes('--timeout 125')),false);
  c.close();
});
