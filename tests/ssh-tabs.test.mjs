import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createModuleRegistry } from '@agy-max/core-src/packages/core/module-registry.mjs';
import { CORE_DIR } from '../scripts/core-path.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSshDestination } from '../plugins/ssh-remote/lib/ssh-remote.mjs';
import { createRemoteMaxInstaller } from '../plugins/ssh-remote/remote-max.mjs';
import { compareVersions } from '@agy-max/core-src/lib/updates.mjs';
import {
  createSshTabsStore,
  createWindowRelay,
  parseSshConfigHosts,
  readRecentAppSshHosts
} from '../plugins/ssh-remote/window-relay.mjs';

function makeTempFixture() {
  const root = mkdtempSync(join(tmpdir(), 'agy-ssh-tabs-'));
  const home = join(root, 'home');
  const userDataDir = join(root, 'userData');
  mkdirSync(join(home, '.ssh'), { recursive: true });
  mkdirSync(userDataDir, { recursive: true });
  return {
    root,
    home,
    userDataDir,
    tabsFile: join(root, 'ssh-tabs.json'),
    clean: () => rmSync(root, { recursive: true, force: true })
  };
}

test('parseSshConfigHosts and readRecentAppSshHosts extract concrete SSH hosts cleanly', () => {
  const parsed = parseSshConfigHosts(`
    Host *
      ServerAliveInterval 15
    Host autodl-4090
      HostName connect.westb.seetacloud.com
      User root
      Port 11430
    Host dev-* !prod
      User ubuntu
    Host seeta-a100
      HostName 10.20.30.40
    Host colab
      ServerAliveInterval 15
    Host colab
      HostName colab.runtime
      ProxyCommand colab ssh --proxy-mode
  `);
  assert.deepEqual(parsed, [
    { alias: 'autodl-4090', host: 'connect.westb.seetacloud.com', user: 'root', port: 11430, proxyCommand: false },
    { alias: 'seeta-a100', host: '10.20.30.40', user: '', port: 22, proxyCommand: false },
    { alias: 'colab', host: 'colab.runtime', user: '', port: 22, proxyCommand: true }
  ]);

  const f = makeTempFixture();
  try {
    writeFileSync(join(f.userDataDir, 'ssh_windows.json'), JSON.stringify({
      windows: [{ host: 'autodl-4090', configFile: '' }]
    }));
    writeFileSync(join(f.userDataDir, 'app_storage.json'), JSON.stringify({
      'ssh.recentConnections': JSON.stringify([
        { host: 'autodl-4090' },
        { host: 'gpu-lab', configFile: '/custom/ssh_config' }
      ])
    }));
    const recent = readRecentAppSshHosts(f.userDataDir);
    assert.deepEqual(recent, [
      { host: 'autodl-4090', configFile: '' },
      { host: 'gpu-lab', configFile: '/custom/ssh_config' }
    ]);
  } finally {
    f.clean();
  }
});

test('window relay aligns target window bounds, switches in place without minimizing any window, and keeps remote running on close', async () => {
  const f = makeTempFixture();
  try {
    writeFileSync(join(f.home, '.ssh', 'config'), 'Host autodl-4090\n  HostName 1.2.3.4\n  User root\n  Port 2222\n');
    const windows = new Map([
      ['win-local', { targetId: 'win-local', sshHost: '', sshKind: 'local', bounds: { left: 120, top: 70, width: 1440, height: 900, windowState: 'normal' }, windowId: 1 }],
      ['win-autodl', { targetId: 'win-autodl', sshHost: 'autodl-4090', sshKind: 'ssh', bounds: { left: 400, top: 300, width: 1000, height: 700, windowState: 'minimized' }, windowId: 2 }]
    ]);
    const events = [];

    const hubWindows = {
      list: () => [...windows.values()].map(w => ({ targetId: w.targetId, sshHost: w.sshHost, sshKind: w.sshKind })),
      cdpSend: async (targetId, method, params) => {
        const w = windows.get(targetId);
        events.push({ kind: 'cdp', targetId, method, params });
        if (method === 'Browser.getWindowForTarget') {
          return { windowId: w.windowId, bounds: { ...w.bounds } };
        }
        if (method === 'Browser.setWindowBounds') {
          w.bounds = { ...w.bounds, ...params.bounds };
          return {};
        }
        return {};
      },
      evalIn: async (targetId, expr) => {
        events.push({ kind: 'eval', targetId, expr });
        if (expr.includes('sshRemote?.connect')) {
          if (expr.includes('seeta-a100')) {
            windows.set('win-seeta', {
              targetId: 'win-seeta',
              sshHost: 'seeta-a100',
              sshKind: 'ssh',
              bounds: { left: 0, top: 0, width: 1280, height: 800, windowState: 'normal' },
              windowId: 3
            });
          }
          return { ok: true };
        }
        if (expr.includes('electronNative?.close')) {
          windows.delete(targetId);
          return;
        }
        return null;
      },
      pollNow: async () => {}
    };

    const tabsStore = createSshTabsStore({ filePath: f.tabsFile });
    const relay = createWindowRelay({
      hubWindows,
      tabsStore,
      validateDestination: validateSshDestination,
      home: f.home,
      userDataDir: f.userDataDir,
      onProgress: (host, stage) => events.push({ kind: 'progress', host, stage }),
      sleep: async () => {}
    });

    // 1. Auto-discovers open SSH window into tabs
    const snap1 = relay.snapshot('');
    assert.equal(snap1.localOpen, true);
    assert.equal(snap1.tabs.length, 1);
    assert.equal(snap1.tabs[0].host, 'autodl-4090');
    assert.equal(snap1.tabs[0].open, true);

    // 2. Switching from Local -> existing autodl-4090 snaps bounds to {120, 70, 1440, 900}, restores autodl, and leaves Local as is
    const sw1 = await relay.switchTo({ sourceTargetId: 'win-local', callerHost: '', targetHost: 'autodl-4090' });
    assert.equal(sw1.reused, true);
    assert.deepEqual(windows.get('win-autodl').bounds, { left: 120, top: 70, width: 1440, height: 900, windowState: 'normal' });
    assert.equal(windows.get('win-local').bounds.windowState, 'normal');

    // 3. Switching from autodl-4090 -> brand-new seeta-a100 connects via Local window and aligns bounds; autodl-4090 stays put
    windows.get('win-autodl').bounds = { left: 180, top: 90, width: 1500, height: 920, windowState: 'normal' };
    const sw2 = await relay.switchTo({ sourceTargetId: 'win-autodl', callerHost: 'autodl-4090', targetHost: 'seeta-a100' });
    assert.equal(sw2.reused, false);
    // Only a new connection reports steps for the strip's progress bar; raising an open window is instant.
    assert.deepEqual(events.filter(e => e.kind === 'progress').map(e => `${e.host}:${e.stage}`),
      ['prepare', 'connect', 'window', 'done'].map(stage => `seeta-a100:${stage}`));
    assert.deepEqual(windows.get('win-seeta').bounds, { left: 180, top: 90, width: 1500, height: 920, windowState: 'normal' });
    assert.equal(windows.get('win-autodl').bounds.windowState, 'normal');
    // Switching only raises the target: no window is ever minimized, so tiled side-by-side windows stay tiled.
    assert.equal(events.some(e => e.params?.bounds?.windowState === 'minimized' || e.expr?.includes('minimize')), false);

    // 4. Pin seeta-a100, then close only its local window (keepPinnedTab=true): window closes, remote never receives stopServer, tab stays pinned!
    relay.pinTab('seeta-a100', true);
    const closeRes = await relay.closeTab({
      sourceTargetId: 'win-seeta',
      callerHost: 'seeta-a100',
      host: 'seeta-a100',
      mode: 'window',
      keepPinnedTab: true
    });
    assert.equal(closeRes.closedWindow, true);
    assert.equal(closeRes.remoteKeptRunning, true);
    assert.equal(windows.has('win-seeta'), false);
    assert.equal(events.some(e => e.kind === 'eval' && e.expr.includes('stopServer')), false);

    const snapAfterClose = relay.snapshot('autodl-4090');
    const seetaTab = snapAfterClose.tabs.find(t => t.host === 'seeta-a100');
    assert.ok(seetaTab, 'pinned tab remains visible after closing local window');
    assert.equal(seetaTab.open, false);
    assert.equal(seetaTab.pinned, true);
  } finally {
    f.clean();
  }
});

test('switching moves the target window from the page when Electron lacks Browser.setWindowBounds', async () => {
  const f = makeTempFixture();
  try {
    const evals = [];
    const hubWindows = {
      list: () => [
        { targetId: 'win-local', sshHost: '', sshKind: 'local' },
        { targetId: 'win-gpu', sshHost: 'gpu-box', sshKind: 'ssh' }
      ],
      cdpSend: async (targetId, method) => {
        if (method.startsWith('Browser.')) throw Error(`'${method}' wasn't found`);
        return {};
      },
      evalIn: async (targetId, expr) => {
        evals.push({ targetId, expr });
        if (expr.includes('outerWidth')) return { left: 165.4, top: 364, width: 2603, height: 988, windowState: 'normal' };
        return null;
      },
      pollNow: async () => {}
    };
    const relay = createWindowRelay({
      hubWindows,
      tabsStore: createSshTabsStore({ filePath: f.tabsFile }),
      validateDestination: validateSshDestination,
      home: f.home,
      userDataDir: f.userDataDir,
      sleep: async () => {}
    });
    const res = await relay.switchTo({ sourceTargetId: 'win-local', callerHost: '', targetHost: 'gpu-box' });
    assert.equal(res.reused, true);
    assert.ok(evals.some(e => e.targetId === 'win-gpu' && e.expr === 'resizeTo(2603,988);moveTo(165,364)'));
  } finally {
    f.clean();
  }
});

test('server tabs report each window\'s signed-in account, the running server version, and remembered account ignores', async () => {
  const f = makeTempFixture();
  try {
    const accounts = { local: 'Me@Example.com', remote: 'other@example.com' };
    const hubWindows = {
      list: () => [
        { targetId: 'local', sshHost: '', sshKind: 'local' },
        { targetId: 'remote', sshHost: 'gpu-box', sshKind: 'ssh' }
      ],
      evalIn: async (targetId, expr) => {
        if (expr.includes('capabilities')) return accounts[targetId];
        if (expr.includes('getState')) return 'gpu-box';
        return null;
      },
      cdpSend: async () => ({})
    };
    const tabsStore = createSshTabsStore({ filePath: f.tabsFile });
    const relay = createWindowRelay({
      hubWindows, tabsStore, validateDestination: validateSshDestination, home: f.home, userDataDir: f.userDataDir,
      syncRemote: async () => ({ version: '1.4.6', enabled: true, serverVersions: ['2.35.1', '2.36.0', 'bogus'] })
    });
    relay.snapshot('');
    await new Promise(resolve => setTimeout(resolve, 0));
    await relay.provision('gpu-box', 'remote');
    const snap = relay.snapshot('');
    assert.equal(snap.localEmail, 'me@example.com');
    const tab = snap.tabs.find(t => t.host === 'gpu-box');
    assert.equal(tab.email, 'other@example.com');
    assert.equal(tab.serverVersion, '2.36.0');
    assert.equal(tab.maxVersion, '1.4.6');
    assert.equal(tab.ignoreAccount, false);

    relay.ignoreAccount('gpu-box', true);
    assert.equal(relay.snapshot('').tabs.find(t => t.host === 'gpu-box').ignoreAccount, true);
    relay.ignoreAccount('gpu-box', false);
    assert.equal(relay.snapshot('').tabs.find(t => t.host === 'gpu-box').ignoreAccount, false);
  } finally {
    f.clean();
  }
});

test('remote Max sync pushes local settings only when the server differs, and reports server versions', async () => {
  const calls = [];
  let remoteSettings = { language: 'en', efficientIO: false };
  const install = createRemoteMaxInstaller({
    targetOf: () => ({ host: 'user@host', port: '' }),
    configOf: () => ({ configFile: '' }),
    installedBundle: () => ({ version: '1.4.6', bytes: Buffer.from('x') }),
    latestBundle: async () => null,
    compareVersions,
    execute(_exe, args) {
      if (args.at(-1).startsWith('sh -s --')) { const out = Promise.resolve({ stdout: 'AGY_MAX_PREP={"node":"system"}\n' }); out.child = { stdin: { on() {}, end() {} } }; return out; }
      const parts = args.at(-1).split(' ');
      const mode = parts[parts.length - 3];
      const payload = JSON.parse(Buffer.from(parts.at(-1).slice(1, -1), 'base64').toString('utf8'));
      calls.push({ mode, payload });
      if (mode === 'settings') remoteSettings = { ...remoteSettings, ...payload.settings };
      const settings = Object.fromEntries((payload.keys || []).filter(k => k in remoteSettings).map(k => [k, remoteSettings[k]]));
      const out = Promise.resolve({ stdout: 'AGY_MAX_REMOTE=' + JSON.stringify({ version: '1.4.6', enabled: true, serverVersions: ['2.35.1'], settings }) + '\n' });
      out.child = { stdin: { on() {}, end() {} } };
      return out;
    }
  });
  const local = { language: 'zh-CN', efficientIO: true, newerKeyUnknownRemotely: 1 };
  const first = await install('h', { settings: local });
  assert.deepEqual(calls.map(c => c.mode), ['status', 'settings']);
  assert.deepEqual(calls[1].payload.settings, local);
  assert.deepEqual(first.serverVersions, ['2.35.1']);
  calls.length = 0;
  await install('h', { settings: local });
  assert.deepEqual(calls.map(c => c.mode), ['status'], 'no push when the server already matches; unknown keys are ignored');
});

test('SSH Max install uses the connected SSH config, fills missing installs once, and upgrades without downgrading', async () => {
  let version = '';
  let enabled = false;
  const writes = [];
  const local = { version: '1.4.6', bytes: Buffer.from('local') };
  const latest = { version: '1.4.7', bytes: Buffer.from('verified') };
  const install = createRemoteMaxInstaller({
    targetOf: () => ({ host: 'user@host', port: '2222' }),
    configOf: () => ({ configFile: '/path/with spaces/config' }),
    installedBundle: () => local,
    latestBundle: async () => latest,
    compareVersions,
    execute(_exe, args) {
      if (args.at(-1).startsWith('sh -s --')) { const out = Promise.resolve({ stdout: 'AGY_MAX_PREP={"node":"system"}\n' }); out.child = { stdin: { on() {}, end() {} } }; return out; }
      assert.ok(args.includes('StrictHostKeyChecking=yes'));
      assert.ok(args.includes('ClearAllForwardings=yes'), 'helper ssh never takes the tunnel ports from ssh config');
      assert.deepEqual(args.slice(args.indexOf('-F'), -1), ['-F', '/path/with spaces/config', '--', 'user@host']);
      const command = args.at(-1);
      const input = Promise.withResolvers();
      const process = input.promise.then(() => ({ stdout: 'AGY_MAX_REMOTE=' + JSON.stringify({ version, enabled }) + '\n' }));
      process.child = { stdin: {
        on() {},
        end(bytes) {
          if (bytes) {
            writes.push(bytes);
            version = /'1\.4\.7' '[^']*'$/.test(command) ? '1.4.7' : '1.4.6';
            enabled = true;
          }
          input.resolve();
        }
      } };
      return process;
    }
  });
  await Promise.all([install('test'), install('test')]);
  assert.deepEqual(writes, [local.bytes]);
  await install('test', { upgrade: true });
  assert.deepEqual(writes, [local.bytes, latest.bytes]);
  enabled = false;
  await install('test');
  assert.equal(writes.length, 2);
  enabled = true;
  version = '1.4.8';
  assert.equal((await install('test', { upgrade: true })).version, '1.4.8');
  assert.equal(writes.length, 2);
});

test('SSH upgrade syncs Max, respects native cancellation, and reconnects after a confirmed stop', async () => {
  const f = makeTempFixture();
  try {
    const events = [];
    const local = { targetId: 'local-win', sshKind: 'local', sshHost: '' };
    const remote = { targetId: 'remote-win', sshKind: 'ssh', sshHost: 'test-host' };
    const tabsStore = createSshTabsStore({ filePath: f.tabsFile });
    tabsStore.upsert('test-host', { configFile: '/test/ssh.config' });
    let attached = remote;
    let approved = false;
    let connectResult = { ok: true };
    const hubWindows = {
      list: () => [local, ...(attached ? [attached] : [])],
      async cdpSend(_id, method) {
        if (method === 'Browser.getWindowForTarget') return { windowId: 1, bounds: { left: 20, top: 20, width: 900, height: 700 } };
      },
      async evalIn(id, call) {
        if (call.includes('__agySshTabsUpgradeResult')) events.push(`notice:${id}`);
        if (call.includes('getState')) return { connectedHosts: attached ? [attached.sshHost] : [] };
        if (call.includes('stopServer')) {
          events.push('stop');
          if (approved) attached = null;
        } else if (call.includes('sshRemote?.connect?.(')) {
          // Native connect on an open host only raises its window; that is what brings the stop sheet into view.
          events.push(`raise:${id}`);
          assert.match(call, /\/test\/ssh\.config/);
        } else if (call.includes('sshRemote.connect(')) {
          events.push('connect');
          assert.match(call, /\/test\/ssh\.config/);
          if (!connectResult.ok) return connectResult;
          attached = { ...remote, targetId: 'reopened-win' };
          return connectResult;
        }
      }
    };
    const relay = createWindowRelay({
      hubWindows, tabsStore, validateDestination: validateSshDestination,
      onProgress: (host, stage) => events.push(`${stage}:${host}`),
      syncRemote: async (host, options) => {
        assert.equal(host, 'test-host');
        assert.equal(options.upgrade, true);
        events.push('sync-max');
        return { version: '1.4.7' };
      }
    });
    assert.deepEqual(await relay.upgrade('test-host'), { ok: true, cancelled: true });
    assert.deepEqual(events, ['sync:test-host', 'sync-max', 'raise:local-win', 'restart:test-host', 'stop', 'done:test-host'], 'steps go to the strip, and the server window is raised so its stop sheet is visible');
    approved = true;
    events.length = 0;
    assert.deepEqual(await relay.upgrade('test-host'), { ok: true, version: '1.4.7' });
    assert.deepEqual(events, ['sync:test-host', 'sync-max', 'raise:local-win', 'restart:test-host', 'stop', 'connect', 'notice:reopened-win', 'done:test-host']);

    // A failed reconnect is reported once: by the local window when it asked, by the host when the asking window closed.
    connectResult = { ok: false, message: 'reconnect failed' };
    for (const [caller, notices] of [['local-win', []], ['remote-win', ['notice:local-win']]]) {
      attached = remote;
      events.length = 0;
      await assert.rejects(relay.upgrade('test-host', caller), /reconnect failed/);
      assert.deepEqual(events.filter(e => e.startsWith('notice:')), notices);
      assert.equal(events.at(-1), 'done:test-host');
    }
  } finally {
    f.clean();
  }
});

test('SSH upgrade supports max-only and server-only scopes, refreshes versions after cancel, and checkVersion probes live state', async () => {
  const f = makeTempFixture();
  try {
    const events = [];
    const local = { targetId: 'local-win', sshKind: 'local', sshHost: '' };
    const remote = { targetId: 'remote-win', sshKind: 'ssh', sshHost: 'test-host' };
    const tabsStore = createSshTabsStore({ filePath: f.tabsFile });
    tabsStore.upsert('test-host', { configFile: '/test/ssh.config' });
    let attached = remote;
    let approved = false;
    let remoteStatus = { version: '1.4.7', enabled: true, serverVersions: ['2.39.0'] };
    let statusCalls = 0;
    const hubWindows = {
      list: () => [local, ...(attached ? [attached] : [])],
      async cdpSend(_id, method) {
        if (method === 'Browser.getWindowForTarget') return { windowId: 1, bounds: { left: 20, top: 20, width: 900, height: 700 } };
      },
      async evalIn(id, call) {
        if (call.includes('__agySshTabsRefresh')) events.push(`refresh:${id}`);
        if (call.includes('__agySshTabsUpgradeResult')) events.push(`notice:${id}:${call}`);
        if (call.includes('state.currentHost')) return 'test-host';
        if (call.includes('getState')) return { connectedHosts: attached ? [attached.sshHost] : [] };
        if (call.includes('stopServer')) {
          events.push('stop');
          if (approved) attached = null;
        } else if (call.includes('sshRemote.connect(')) {
          events.push('connect');
          attached = { ...remote, targetId: 'reopened-win' };
          return { ok: true };
        }
      }
    };
    const relay = createWindowRelay({
      hubWindows,
      tabsStore,
      validateDestination: validateSshDestination,
      onProgress: (host, stage) => events.push(`${stage}:${host}`),
      checkRemoteStatus: async () => {
        statusCalls++;
        return remoteStatus;
      },
      syncRemote: async (_host, options = {}) => {
        events.push(options.upgrade ? 'sync-upgrade' : 'sync-init');
        if (options.upgrade) remoteStatus = { ...remoteStatus, version: '1.4.10', enabled: true };
        return remoteStatus;
      }
    });

    await relay.provision('test-host', 'remote-win');
    assert.equal(relay.snapshot('').tabs[0].maxVersion, '1.4.7');
    assert.equal(relay.snapshot('').tabs[0].serverVersion, '2.39.0');

    // 1. max-only upgrade syncs Max, updates cached version immediately, broadcasts refresh, and NEVER stops the remote server.
    events.length = 0;
    const maxRes = await relay.upgrade('test-host', 'local-win', { scope: 'max' });
    assert.deepEqual(maxRes, { ok: true, scope: 'max', version: '1.4.10' });
    assert.equal(relay.snapshot('').tabs[0].maxVersion, '1.4.10');
    assert.equal(events.includes('stop'), false);
    assert.equal(events.includes('connect'), false);
    assert.ok(events.includes('sync-upgrade'));
    assert.ok(events.some(e => e.startsWith('refresh:')));

    // 2. server-only upgrade skips syncRemote and only stops + reconnects the remote server.
    approved = true;
    events.length = 0;
    const srvRes = await relay.upgrade('test-host', 'local-win', { scope: 'server' });
    assert.deepEqual(srvRes, { ok: true, scope: 'server', version: '1.4.10' });
    assert.equal(events.includes('sync-upgrade'), false);
    assert.ok(events.includes('stop'));
    assert.ok(events.includes('connect'));
    assert.ok(events.some(e => e.includes('"scope":"server"')));

    // 3. all upgrade still updates maxVersion & broadcasts refresh even if the user cancels the server restart dialog.
    approved = false;
    remoteStatus = { version: '1.4.7', enabled: true, serverVersions: ['2.38.0'] };
    await relay.checkVersion('test-host', { force: true });
    assert.equal(relay.snapshot('').tabs[0].maxVersion, '1.4.7');
    assert.equal(relay.snapshot('').tabs[0].serverVersion, '2.38.0');
    events.length = 0;
    assert.deepEqual(await relay.upgrade('test-host', 'local-win', { scope: 'all' }), { ok: true, cancelled: true });
    assert.equal(relay.snapshot('').tabs[0].maxVersion, '1.4.10');
    assert.ok(events.some(e => e.startsWith('refresh:')));

    // 4. checkVersion detects external updates on the remote server and respects cooldown unless forced.
    remoteStatus = { version: '1.4.11', enabled: true, serverVersions: ['2.39.0'] };
    const beforeCalls = statusCalls;
    await relay.checkVersion('test-host', { force: false });
    assert.equal(statusCalls, beforeCalls, 'non-forced check within 30s cooldown does not re-probe SSH');
    const forced = await relay.checkVersion('test-host', { force: true });
    assert.equal(statusCalls, beforeCalls + 1);
    assert.equal(forced.maxVersion, '1.4.11');
    assert.equal(forced.serverVersion, '2.39.0');
    assert.equal(relay.snapshot('').tabs[0].maxVersion, '1.4.11');
    assert.equal(relay.snapshot('').tabs[0].serverVersion, '2.39.0');
  } finally {
    f.clean();
  }
});

test('remote Max upgrade falls back to local bundle when GitHub check fails and exposes read-only status()', async () => {
  let version = '1.4.7';
  let enabled = true;
  const writes = [];
  const modes = [];
  const local = { version: '1.4.10', bytes: Buffer.from('local-1.4.10') };
  const install = createRemoteMaxInstaller({
    targetOf: () => ({ host: 'user@host', port: '' }),
    configOf: () => ({ configFile: '' }),
    installedBundle: () => local,
    latestBundle: async () => { throw Error('更新服务暂时不可用'); },
    compareVersions,
    execute(_exe, args) {
      if (args.at(-1).startsWith('sh -s --')) {
        const out = Promise.resolve({ stdout: 'AGY_MAX_PREP={"node":"system"}\n' });
        out.child = { stdin: { on() {}, end() {} } };
        return out;
      }
      const parts = args.at(-1).split(' ');
      const mode = parts[parts.length - 3];
      modes.push(mode);
      const input = Promise.withResolvers();
      const proc = input.promise.then(() => ({ stdout: 'AGY_MAX_REMOTE=' + JSON.stringify({ version, enabled, serverVersions: ['2.39.0'] }) + '\n' }));
      proc.child = {
        stdin: {
          on() {},
          end(bytes) {
            if (bytes) { writes.push(bytes); version = '1.4.10'; enabled = true; }
            input.resolve();
          }
        }
      };
      return proc;
    }
  });

  // Read-only status() skips prepare/install completely.
  const st = await install.status('tencent-vps');
  assert.deepEqual(st, { version: '1.4.7', enabled: true, serverVersions: ['2.39.0'] });
  assert.deepEqual(modes, ['status']);

  // GitHub check fails, but local 1.4.10 > remote 1.4.7, so upgrade falls back to pushing local bundle.
  const upgraded = await install('tencent-vps', { upgrade: true });
  assert.equal(upgraded.version, '1.4.10');
  assert.deepEqual(writes, [local.bytes]);

  // Once remote already matches local 1.4.10 and is enabled, a failing GitHub check surfaces its error.
  await assert.rejects(() => install('tencent-vps', { upgrade: true }), /更新服务暂时不可用/);
});

test('remote settings use active plugin schemas in a fresh process and persist without a core change', { skip: process.platform === 'win32' }, async t => {
  const s = makeTempFixture();
  t.after(s.clean);
  const config = join(s.home, '.gemini', 'config');
  const installed = join(config, 'plugins', 'agy-max');
  const dataDir = join(s.home, '.gemini', 'antigravity', 'plugin_data', 'agy-max');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(installed, { recursive: true });
  for (const name of ['lib', 'packages', 'plugin.json', 'package.json']) {
    cpSync(join(CORE_DIR, name), join(installed, name), { recursive: true });
  }
  writeFileSync(join(config, 'config.json'), JSON.stringify({ plugins: { 'agy-max': { enabled: true } } }));
  const registry = createModuleRegistry({ home: s.home, pluginRoot: installed, installedPluginDir: installed, dataDir });
  const localI18n = join(s.root, 'i18n');
  cpSync(fileURLToPath(new URL('../plugins/i18n', import.meta.url)), localI18n, { recursive: true });
  await registry.mountDev('i18n', localI18n);
  await registry.mountDev('telemetry', fileURLToPath(new URL('../plugins/telemetry', import.meta.url)));
  const file = join(dataDir, 'settings.json');
  writeFileSync(file, JSON.stringify({ language: 'en', cacheKeepAlive: false, unrelated: 42 }));
  const calls = [];
  const sync = createRemoteMaxInstaller({
    targetOf: () => ({ host: 'mock' }), configOf: () => ({}),
    async execute(_, args) {
      const command = args.at(-1);
      if (command.startsWith('sh -s --')) return { stdout: 'AGY_MAX_PREP={"node":"system"}' };
      const mode = command.split(' ').at(-3);
      assert.ok(['status', 'settings'].includes(mode));
      calls.push(mode);
      return { stdout: execFileSync('/bin/sh', ['-c', command], {
        encoding: 'utf8', env: { HOME: s.home, PATH: process.env.PATH }
      }) };
    }
  });
  const settings = { language: 'zh-CN', cacheKeepAlive: true };
  assert.deepEqual((await sync('mock', { settings })).settings, settings);
  assert.deepEqual(calls, ['status', 'settings']);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.unrelated, 42);
  assert.equal(saved.language, 'zh-CN');
  assert.equal(saved.cacheKeepAlive, true);
  calls.length = 0;
  await sync('mock', { settings });
  assert.deepEqual(calls, ['status']);
  rmSync(join(localI18n, 'settings.mjs'));
  calls.length = 0;
  const partial = await sync('mock', { settings: { cacheKeepAlive: false } });
  assert.equal(partial.settingsErrors[0].id, 'i18n');
  assert.match(partial.settingsErrors[0].error, /settings.mjs/);
  assert.equal(partial.settings.cacheKeepAlive, false);
  assert.deepEqual(calls, ['status', 'settings']);
});

test('SSH plugin sync uploads only missing or strictly older plugins', async () => {
  const sent = [];
  const plugins = { old: '3.0.1', same: '3.0.2', ahead: '3.0.10', unknown: 'unknown' };
  const sync = createRemoteMaxInstaller({
    targetOf: () => ({ host: 'mock' }), configOf: () => ({}), compareVersions,
    localPlugins: () => [...Object.keys(plugins), 'missing'].map(id => ({ id, version: '3.0.2', bytes: Buffer.from(id) })),
    execute(_exe, args) {
      if (args.at(-1).startsWith('sh -s --')) return Promise.resolve({ stdout: 'AGY_MAX_PREP={"node":"system"}' });
      const result = Promise.resolve({ stdout: 'AGY_MAX_REMOTE=' + JSON.stringify({ version: '1.6.1', pluginApi: 2, plugins }) });
      result.child = { stdin: { on() {}, end(bytes) {
        if (bytes) sent.push(...JSON.parse(gunzipSync(bytes)).bundles.map(item => item.id));
      } } };
      return result;
    }
  });
  await sync('mock');
  assert.deepEqual(sent, ['old', 'missing']);
});

test('provision installs Max only once the window is on its host, and says when it did not start', async () => {
  const f = makeTempFixture();
  try {
    let nativeHost = new Error('Execution context was destroyed');
    const synced = [];
    const hubWindows = {
      list: () => [{ targetId: 'w1', sshHost: 'colab-a', sshKind: 'ssh' }],
      evalIn: async (_targetId, expr) => {
        if (!expr.includes('getState')) return null;
        if (nativeHost instanceof Error) throw nativeHost;
        return nativeHost;
      },
      cdpSend: async () => ({}),
      pollNow: async () => {}
    };
    const relay = createWindowRelay({
      hubWindows,
      tabsStore: createSshTabsStore({ filePath: f.tabsFile }),
      validateDestination: validateSshDestination,
      home: f.home,
      userDataDir: f.userDataDir,
      syncRemote: async host => { synced.push(host); return { version: '1.6.1', enabled: true }; },
      sleep: async () => {}
    });
    // Still loading (a fresh Colab runtime reconnecting in the same window): the caller retries later.
    assert.equal(await relay.provision('colab-a', 'w1'), false);
    nativeHost = 'other-host';
    assert.equal(await relay.provision('colab-a', 'w1'), false);
    assert.deepEqual(synced, []);
    nativeHost = 'colab-a';
    assert.equal(await relay.provision('colab-a', 'w1'), true);
    assert.deepEqual(synced, ['colab-a']);
  } finally {
    f.clean();
  }
});

test('server manager opens on the local window and reports a missing or disabled handler', async t => {
  const f = makeTempFixture();
  t.after(f.clean);
  let opened = false;
  const calls = [];
  const relay = createWindowRelay({
    hubWindows: {
      list: () => [{ targetId: 'local', sshKind: 'local' }, { targetId: 'remote', sshHost: 'gpu' }],
      cdpSend: async () => ({}),
      evalIn: async (id, expr) => {
        if (expr.includes('__agyOpenServerManager')) { calls.push([id, expr]); return opened; }
      }
    },
    tabsStore: createSshTabsStore({ filePath: f.tabsFile }),
    validateDestination: validateSshDestination, home: f.home, userDataDir: f.userDataDir
  });
  const open = () => relay.switchTo({ sourceTargetId: 'remote', callerHost: 'gpu', openManager: 'hidden' });
  await assert.rejects(open(), /尚未就绪/);
  opened = true;
  assert.equal((await open()).ok, true);
  assert.deepEqual(calls.at(-1), ['local', 'globalThis.__agyOpenServerManager?.("hidden")']);
});

test('sidebar shares one probe with the manager, skips paid or ambiguous hosts, and limits status to visible rows', async t => {
  const { registerModule } = await import('../plugins/ssh-remote/service.mjs');
  const f = makeTempFixture();
  t.after(f.clean);
  const handlers = new Map(), hooks = new Map(), unload = [];
  const calls = [], broadcasts = [];
  const aliases = ['gpu', 'paid', 'custom', 'recent', 'secret'];
  writeFileSync(join(f.home, '.ssh/config'), 'Host gpu\nHost paid\n ProxyCommand paid-machine\nHost custom\nHost secret\n');
  writeFileSync(join(f.userDataDir, 'ssh_windows.json'), JSON.stringify({ windows: [{ host: 'custom' }, { host: 'recent' }] }));
  writeFileSync(join(f.userDataDir, 'app_storage.json'), JSON.stringify({ 'ssh.recentConnections': [{ host: 'custom', configFile: '/custom' }] }));
  writeFileSync(join(f.root, 'ssh-servers.json'), JSON.stringify({
    hidden: ['secret', 'deleted'], checks: { deleted: { status: 'online' }, paid: { status: 'off', message: 'private' } }
  }));
  const windows = aliases.map(host => ({ targetId: host, sshKind: 'ssh', sshHost: host })).filter(w => w.sshHost !== 'secret');
  let finish, probeSignal;
  const pending = new Promise(resolve => { finish = resolve; });
  await registerModule({
    registerRpc: (_, prefix, fn) => handlers.set(prefix, fn),
    on: (event, _, fn) => hooks.set(event, fn),
    onUnload: (_, fn) => unload.push(fn)
  }, {
    home: f.home, userDataDir: f.userDataDir, dataDir: f.root, pluginRoot: CORE_DIR,
    settings: { get: () => ({}) },
    hubWindows: {
      list: () => windows,
      evalIn: async (_, expr) => { if (expr.includes('__agySshTabsRefresh')) broadcasts.push(expr); }
    },
    sshExecute: async (_, args, { signal }) => {
      probeSignal = signal;
      calls.push(args.at(-2));
      await pending;
      const encoded = Buffer.from('OK\nGPU,A100,70,100,1000\nMEM,2000,500\n').toString('base64');
      return { stdout: 'AGY_MAX_PREP=' + JSON.stringify(encoded) };
    }
  });
  t.after(() => unload.forEach(fn => fn()));
  const local = { sshKind: 'local', resolveHost: async () => '' };
  const list = () => handlers.get('sshTabs.')({ method: 'sshTabs.list' }, local);
  const check = (host, automatic) => handlers.get('sshServers.')({ method: 'sshServers.check', host, automatic }, local);
  assert.deepEqual(hooks.get('window.purge')(['other']), ['other', 'agy-ssh-servers-collapsed']);
  await handlers.get('sshTabs.')({ method: 'sshTabs.list' }, { sshKind: 'ssh', clientId: 'paid', resolveHost: async () => 'paid' });
  assert.deepEqual(calls, []);
  await Promise.all([list(), list()]);
  const manual = check('gpu', false);
  finish();
  await manual;
  await Promise.all(aliases.map(host => check(host, true)));
  const snapshot = await list();
  assert.deepEqual(calls, ['gpu']);
  assert.ok(broadcasts.length);
  assert.equal(snapshot.hiddenCount, 1);
  assert.equal(snapshot.checks.gpu.gpuUtil, 70);
  assert.equal(snapshot.checks.gpu.memPct, 75);
  assert.equal(snapshot.checks.paid.message, undefined);
  assert.equal(snapshot.checks.deleted, undefined);
  const beforeUnload = readFileSync(join(f.root, 'ssh-servers.json'), 'utf8');
  const inflight = check('gpu', false);
  unload.splice(0).forEach(fn => fn());
  await inflight;
  assert.equal(probeSignal.aborted, true);
  assert.equal(readFileSync(join(f.root, 'ssh-servers.json'), 'utf8'), beforeUnload);
  assert.equal(parseSshConfigHosts('Host *\n ProxyCommand paid\nHost gpu')[0].proxyCommand, true);
  assert.equal(parseSshConfigHosts('Include hosts/*.conf\nHost gpu')[0].proxyCommand, true);
});

test('provision retries loading windows and runs again after a server change or a reused port', async t => {
  const { registerModule } = await import('../plugins/ssh-remote/service.mjs');
  const f = makeTempFixture();
  t.after(f.clean);
  const hooks = new Map(), unload = [];
  const win = { targetId: 'one', sshHost: 'training', sshKind: 'ssh', origin: 'http://localhost:4000' };
  let ready = false, installs = 0;
  await registerModule({
    registerRpc() {}, on: (event, _, fn) => hooks.set(event, fn), onUnload: (_, fn) => unload.push(fn)
  }, {
    home: f.home, userDataDir: f.userDataDir, dataDir: f.root, pluginRoot: CORE_DIR,
    settings: { get: () => ({}) }, skillSync: { status: async () => ({ skills: [] }) },
    hubWindows: {
      list: () => [win],
      evalIn: async (_, expr) => ready && expr.includes('getState') ? win.sshHost : null
    },
    sshExecute: async (_, args) => {
      if (args.at(-1).startsWith('sh -s --')) return { stdout: 'AGY_MAX_PREP={"node":"system","google":1}' };
      installs++;
      return { stdout: 'AGY_MAX_REMOTE={"version":"1.6.1","enabled":true}' };
    }
  });
  t.after(() => unload.forEach(fn => fn()));
  const changed = async () => { hooks.get('hubWindows.changed')(); await new Promise(resolve => setImmediate(resolve)); };
  await changed();
  assert.equal(installs, 0);
  ready = true;
  await changed();
  await changed();
  assert.equal(installs, 1);
  win.origin = 'http://localhost:5000';
  await changed();
  win.origin = 'http://localhost:4000';
  await changed();
  win.sshHost = 'another';
  await changed();
  assert.equal(installs, 4);
});
