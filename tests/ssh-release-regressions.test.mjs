import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSshTabsStore, createWindowRelay, parseSshConfigHosts } from '../plugins/ssh-remote/window-relay.mjs';
import { createEgressTunnels } from '../plugins/ssh-remote/remote-egress.mjs';
import { createSshMux } from '../plugins/ssh-remote/ssh-mux.mjs';
import { registerModule } from '../plugins/ssh-remote/service.mjs';
import { CORE_DIR } from '../scripts/core-path.mjs';

function fixture(t, open, setup) {
  const home = mkdtempSync(join(tmpdir(), 'agy-relay-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const controller = new AbortController();
  const events = [];
  const windows = [{ targetId: 'local', sshHost: '', sshKind: 'local' }];
  if (open) windows.push({ targetId: 'remote', sshHost: 'gpu', sshKind: 'ssh', origin: 'http://127.0.0.1:3333' });
  const relay = createWindowRelay({
    signal: controller.signal, home, userDataDir: home,
    tabsStore: createSshTabsStore({ filePath: join(home, 'tabs.json') }),
    validateDestination: host => host, sleep: () => new Promise(() => {}),
    localServerVersion: () => '2.41.2',
    hubWindows: {
      list: () => windows, cdpSend: async () => ({}),
      async evalIn(_, expr) {
        if (expr.includes('getState')) return { connectedHosts: ['gpu'] };
        if (expr.includes('sshRemote?.connect')) { events.push('connect'); return { ok: false, code: 'CANCELLED' }; }
        if (expr.includes('startAccountLogin')) events.push('login');
        if (expr.includes('stopServer')) events.push('stop');
        return '';
      }
    },
    ...setup(controller, events, windows)
  });
  return { relay, events };
}

test('unload during SSH pre-push, login or staging prevents every subsequent native action', async t => {
  for (const action of ['connect', 'login', 'upgrade']) {
    const { relay, events } = fixture(t, action !== 'connect', (ac, calls) => {
      const cancel = async () => { ac.abort(); ac.signal.throwIfAborted(); };
      return {
        prepareRemote: async () => ({ arch: 'x64' }),
        ensureRemoteServer: cancel, ensureRemoteNode: async () => calls.push('node'),
        verifySignInTunnel: async () => { ac.abort(); return { ok: true }; },
        prestageRemoteServer: cancel
      };
    });
    const task = action === 'connect' ? relay.switchTo({ sourceTargetId: 'local', targetHost: 'gpu' })
      : action === 'login' ? relay.relogin('gpu') : relay.upgrade('gpu', 'local', { scope: 'server' });
    await assert.rejects(task, { name: 'AbortError' });
    assert.deepEqual(events, [], action);
  }
});

test('ordinary cache failures still allow native SSH fallback', async t => {
  const { relay, events } = fixture(t, false, () => ({
    prepareRemote: async () => ({ arch: 'x64' }),
    ensureRemoteServer: async () => { throw Error('not cached'); },
    ensureRemoteNode: async () => { throw Error('unavailable'); }
  }));
  await relay.switchTo({ sourceTargetId: 'local', targetHost: 'gpu' });
  assert.deepEqual(events, ['connect']);
});

test('upgrade awaits the existing background upload of that same host and version', async t => {
  const pending = Promise.withResolvers();
  const { relay, events } = fixture(t, true, (_, calls) => ({
    checkRemoteStatus: async () => ({ serverVersions: ['2.41.1'] }),
    prestageRemoteServer: async (host, version, { background }) => {
      calls.push([host, version, background]);
      return pending.promise;
    }
  }));
  await relay.checkVersion('gpu', { force: true });
  const work = relay.upgrade('gpu', 'local', { scope: 'server' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [['gpu', '2.41.2', true]]);
  pending.resolve({ installed: true });
  await work;
  assert.deepEqual(events, [['gpu', '2.41.2', true], 'connect', 'stop']);
});

test('a failed tunnel spawn retries once even if error and exit both fire', () => {
  const children = [], timers = [];
  const tunnels = createEgressTunnels({
    localPort: () => 1111, sshArgsFor: h => ['--', h],
    spawn() { const child = new EventEmitter(); children.push(child); return child; },
    setTimer(fn) { timers.push(fn); return {}; }, clearTimer() {}
  });
  tunnels.ensure('gpu');
  children[0].emit('error', Error('ENOENT'));
  assert.equal(tunnels.active('gpu'), false);
  assert.equal(tunnels.state('gpu'), 'reconnecting');
  children[0].emit('exit', 1);
  assert.equal(timers.length, 1);
  timers[0]();
  assert.equal(children.length, 2);
  tunnels.stopAll();
});

test('retiring a ControlMaster keeps its path until exit and cannot remove a replacement', { skip: process.platform === 'win32' }, t => {
  const tmpDir = mkdtempSync('/tmp/agy-mux-');
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const exits = [];
  const mux = createSshMux({ tmpDir, execFile: (_cmd, _args, _opts, cb) => exits.push(cb) });
  mux.argsFor('gpu');
  const previous = mux.socketFor('gpu');
  writeFileSync(previous, 'old');
  mux.drop('gpu');
  assert.ok(existsSync(previous));
  mux.argsFor('gpu');
  const current = mux.socketFor('gpu');
  assert.notEqual(previous, current);
  writeFileSync(current, 'new');
  exits.shift()();
  assert.ok(existsSync(current));
  mux.closeAll();
  exits.shift()();
});

test('recovery is scoped to eligible hosts and a stale proxy blocks login', async t => {
  const home = mkdtempSync(join(tmpdir(), 'agy-wake-'));
  const unload = [], probes = [], actions = [], handlers = new Map();
  t.after(() => { unload.forEach(fn => fn()); rmSync(home, { recursive: true, force: true }); });
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh/config'), 'Host visible\nHost second\nHost hidden\nHost manual\n ProxyCommand dummy\nHost jump\n ProxyJump hop\n');
  writeFileSync(join(home, 'ssh-servers.json'), JSON.stringify({ hidden: ['hidden'] }));
  const windows = ['visible', 'hidden', 'manual', 'unknown', 'second', 'jump'].map(sshHost => ({ sshHost, targetId: sshHost, sshKind: 'ssh' }));
  await registerModule({
    registerRpc: (_, prefix, fn) => handlers.set(prefix, fn), on() {}, onUnload: (_, fn) => unload.push(fn)
  }, {
    home, dataDir: home, userDataDir: home, pluginRoot: CORE_DIR, platform: 'win32',
    wslHosts: { describe: () => [], configFor: () => '', isHost: () => false },
    settings: { get: () => ({}) }, hubWindows: { list: () => windows,
      cdpSend: async () => ({}), evalIn: async (_, expr) => { if (expr.includes('startAccountLogin')) actions.push('login'); } },
    sshExecute: async (_, args) => {
      if (args.at(-1).includes('check_egress')) return { stdout: 'AGY_MAX_PREP=' + JSON.stringify({
        directGoogle: 0, tunnelListening: 1, tunnelGoogle: 1, needsProxy: 1, running: 1, stale: 1
      }) };
      probes.push(args.at(-2));
      return { stdout: 'AGY_MAX_PREP=' + JSON.stringify(Buffer.from('OK\nMEM,2000,500\n').toString('base64')) };
    }
  });
  const rpc = handlers.get('sshTabs.');
  const remote = { sshKind: 'ssh', resolveHost: async () => 'visible', clientId: 'visible' };
  const local = { sshKind: 'local', resolveHost: async () => '' };
  await rpc({ method: 'sshTabs.recover', reason: 'visibility' }, remote);
  assert.deepEqual(probes, ['visible']);
  await rpc({ method: 'sshTabs.recover', reason: 'visibility' }, remote);
  assert.deepEqual(probes, ['visible'], 'fresh check is reusable');
  await rpc({ method: 'sshTabs.recover', reason: 'online', force: true }, local);
  assert.deepEqual(probes.slice(1).sort(), ['second', 'visible']);
  const manual = host => rpc({ method: 'sshTabs.recover', host, reason: 'diagnose', force: true }, local);
  await Promise.all([manual('manual'), manual('jump'), manual('manual')]);
  assert.deepEqual(probes.slice(3).sort(), ['jump', 'manual'], 'manual checks of different targets stay independent');
  await rpc({ method: 'sshTabs.recover', host: 'jump', reason: 'diagnose', force: true }, remote);
  assert.equal(probes.length, 5, 'a remote window cannot request recovery of another host');
  await assert.rejects(rpc({ method: 'sshTabs.relogin', host: 'visible' }, local), /代理环境/);
  assert.deepEqual(actions, []);
});

test('ProxyJump and conditional SSH config blocks are excluded from automatic probe lists', () => {
  const rows = parseSshConfigHosts('Host direct\n HostName 1.2.3.4\nHost jump\n ProxyJump gateway\nHost conditional\nMatch originalhost conditional\n ProxyCommand paid-start\n');
  assert.deepEqual(rows.map(row => [row.alias, row.proxyCommand]), [
    ['direct', false], ['jump', true], ['conditional', true]
  ]);
  // An unqualified Match exec is evaluated for any alias, even for a Host listed before it.
  const ambiguous = parseSshConfigHosts('Host direct\nHost conditional\nMatch exec test\n ProxyCommand paid-start\n');
  assert.deepEqual(ambiguous.map(row => row.proxyCommand), [true, true]);
  assert.equal(parseSshConfigHosts('Host *\n ProxyJump gateway\nHost direct')[0].proxyCommand, true);
  assert.equal(parseSshConfigHosts('Host direct\n ProxyJump none')[0].proxyCommand, false);
});

test('a replaced SSH runtime is never signed in or stopped by an earlier request', async t => {
  for (const action of ['login', 'upgrade']) {
    const { relay, events } = fixture(t, true, (_, calls, windows) => {
      const replace = async () => {
        windows[1].origin = 'http://127.0.0.1:4444';
        return { ok: true, installed: true };
      };
      return { verifySignInTunnel: replace, prestageRemoteServer: replace };
    });
    const task = action === 'login' ? relay.relogin('gpu') : relay.upgrade('gpu', 'local', { scope: 'server' });
    await assert.rejects(task, /窗口已切换/);
    assert.deepEqual(events, []);
  }
});

test('concurrent SSH clicks share one preparation and one native connect', async t => {
  const pending = Promise.withResolvers();
  const { relay, events } = fixture(t, false, (_, calls) => ({
    prepareRemote: async () => { calls.push('prepare'); return pending.promise; }
  }));
  const connect = () => relay.switchTo({ sourceTargetId: 'local', targetHost: 'gpu' });
  const a = connect(), b = connect();
  await new Promise(resolve => setImmediate(resolve));
  pending.resolve({});
  const results = await Promise.all([a, b]);
  assert.deepEqual(events, ['prepare', 'connect']);
  assert.deepEqual(results[0], results[1]);
});

test('old staging results cannot mark a replacement runtime ready, even on the same alias', async t => {
  const first = Promise.withResolvers();
  let replace;
  const { relay, events } = fixture(t, true, (_, calls, windows) => {
    replace = () => { windows[1].origin = 'http://127.0.0.1:5555'; };
    return {
      checkRemoteStatus: async () => ({ serverVersions: ['2.41.1'] }),
      prestageRemoteServer: async () => {
        calls.push('stage');
        return calls.length === 1 ? first.promise : { installed: true };
      }
    };
  });
  await relay.checkVersion('gpu');
  replace();
  first.resolve({ installed: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(relay.snapshot('').tabs.find(t => t.host === 'gpu').serverPrestaged, false);
  await relay.checkVersion('gpu');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['stage', 'stage']);
  assert.equal(relay.snapshot('').tabs.find(t => t.host === 'gpu').serverPrestaged, true);
});
