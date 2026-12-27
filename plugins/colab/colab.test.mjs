import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createHookBus } from '@agy-max/core-src/packages/core/hook-bus.mjs';
import { corePath } from '../../scripts/core-path.mjs';
import { renderColabSshConfig } from './colab.mjs';
import { registerModule, uninstallModule } from './service.mjs';

function makeColabData() {
  const dataDir = mkdtempSync(join(tmpdir(), 'agy-colab-plugin-'));
  writeFileSync(join(dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a', gpu: 'A100' }, { alias: 'gpu-b', gpu: 'T4' }] }));
  return dataDir;
}

test('colab plugin uninstall deletes host keys, authorized_keys, known-host files, legacy sign-ins, and preserves active sessions', async t => {
  const dataDir = makeColabData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));

  const gone = [];
  const vault = { deleteSecret: scope => (gone.push(scope), { ok: true }) };
  const ctx = { home: dataDir, dataDir, vault };
  const session = join(dataDir, 'colab-sessions.json');
  const pinnedA = join(dataDir, 'colab-known-gpu-a');
  const pinnedOther = join(dataDir, 'colab-known-other');
  const proxyFile = join(dataDir, 'colab-proxy.url');
  const hostKeyFile = join(dataDir, 'colab-host-keys', 'gpu-a_ed25519');
  const authKeyFile = join(dataDir, 'colab-authorized-keys', 'gpu-a.pub');
  mkdirSync(join(dataDir, 'colab-host-keys'), { recursive: true });
  mkdirSync(join(dataDir, 'colab-authorized-keys'), { recursive: true });
  writeFileSync(pinnedA, 'host');
  writeFileSync(pinnedOther, 'other');
  writeFileSync(proxyFile, 'http://127.0.0.1:12345\n');
  writeFileSync(hostKeyFile, 'private-key');
  writeFileSync(authKeyFile, 'ssh-ed25519 AAAA test\n');

  // Active, unreadable, or allocationPending sessions must be preserved on purge.
  for (const raw of ['{"gpu-a":{"endpoint":"running"}}', '{broken', '{}']) {
    writeFileSync(session, raw);
    if (raw === '{}') writeFileSync(join(dataDir, 'colab-hosts.json'), '{"hosts":[{"alias":"gpu-a","gpu":"A100","allocationPending":{"at":1}}]}');
    const result = await uninstallModule(ctx, { purgeData: true });
    for (const file of ['colab-hosts.json', 'colab-sessions.json', 'colab-ssh.log', 'colab-host-keys', 'colab-authorized-keys']) {
      assert.ok(result.keepDataFiles.includes(file));
    }
    assert.match(result.warnings.join(' '), /尚未确认关机/);
    assert.ok(existsSync(pinnedA));
    assert.ok(existsSync(hostKeyFile));
  }

  // Non-purge leaves host keys and known-host files untouched, while cleaning proxy url file.
  writeFileSync(join(dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a', gpu: 'A100' }, { alias: 'gpu-b', gpu: 'T4' }] }));
  writeFileSync(session, '{}');
  writeFileSync(proxyFile, 'http://127.0.0.1:12345\n');
  assert.deepEqual(await uninstallModule(ctx, { purgeData: false }), {});
  assert.equal(existsSync(proxyFile), false);
  assert.equal(existsSync(pinnedA), true);
  assert.equal(existsSync(hostKeyFile), true);

  // Clean purge removes recorded known-hosts, host keys, authorized keys, and legacy sign-ins, leaving unrelated files intact.
  gone.length = 0;
  const clean = await uninstallModule(ctx, { purgeData: true });
  assert.deepEqual(clean.keepDataFiles, []);
  assert.deepEqual(gone, ['colab-signin:gpu-a', 'colab-signin:gpu-b']);
  assert.equal(clean.credentialRemoved, 2);
  assert.equal(existsSync(pinnedA), false);
  assert.equal(existsSync(hostKeyFile), false);
  assert.equal(existsSync(authKeyFile), false);
  assert.equal(existsSync(pinnedOther), true);
});

test('colab plugin uninstall removes unmodified generated SSH config and preserves user edits', { skip: process.platform === 'win32' }, async t => {
  const home = makeColabData();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.ssh');
  mkdirSync(dir);
  const ctx = { home, dataDir: home, vault: { deleteSecret: () => ({ ok: true }) } };
  const keyPath = join(dir, 'agy-max_ed25519');
  const configPath = join(dir, 'agy-max-colab.conf');
  const colab = renderColabSshConfig({
    hosts: [{ alias: 'gpu-a' }], configPath, storePath: join(home, 'colab-sessions.json'),
    colabPath: '/usr/local/bin/colab', keyPath, logPath: join(home, 'colab-ssh.log')
  });
  for (const purgeData of [false, true]) {
    writeFileSync(configPath, colab);
    await uninstallModule(ctx, { purgeData });
    assert.equal(existsSync(configPath), false);
    writeFileSync(configPath, colab + '# user');
    const result = await uninstallModule(ctx, { purgeData });
    assert.equal(result.warnings.length, 1);
    assert.equal(readFileSync(configPath, 'utf8'), colab + '# user');
  }
});

test('colab plugin loads completely standalone (zero cross-plugin services), serves generic gateway RPCs, and unloads cleanly', async t => {
  const dataDir = makeColabData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const bus = createHookBus();
  const services = new Map();
  const scope = bus.scope('colab');
  await registerModule(scope, {
    home: dataDir,
    dataDir,
    platform: 'darwin',
    hubWindows: { list: () => [], evalIn: async () => null, cdpSend: async () => ({}) },
    provide: (name, api) => { services.set(name, api); scope.onUnload('colab', () => services.delete(name)); },
    use: name => services.get(name) || null
  });

  assert.equal(services.has('colab'), false, 'zero cross-plugin coupling with ssh-remote');
  assert.equal(bus.canHandleRpc('colab.list'), true);
  assert.equal(bus.canHandleRpc('colab.start'), true);
  assert.equal(bus.canHandleRpc('colab.delete'), true);
  assert.equal(bus.canHandleRpc('colab.resetPassword'), true);
  assert.equal(bus.canHandleRpc('colab.mountDrive'), true);
  assert.equal(bus.canHandleRpc('colab.clearAuthorizedKeys'), true);
  assert.equal(bus.canHandleRpc('colab.clearPending'), true);
  assert.equal(bus.canHandleRpc('colab.diagnose'), true);
  assert.equal(bus.canHandleRpc('colab.stop'), true);

  const listReply = await bus.dispatchRpc('colab.list', { method: 'colab.list' }, { sshKind: 'local', resolveHost: async () => '' });
  assert.equal(listReply.handled, true);
  assert.equal(listReply.reply.ok, true);
  assert.deepEqual(listReply.reply.hosts.map(h => h.alias), ['gpu-a', 'gpu-b']);
  // Legacy colab-hosts.json without localPort automatically receives sequential fixed ports starting at 24101.
  assert.deepEqual(listReply.reply.hosts.map(h => h.localPort), [24101, 24102]);
  assert.equal(listReply.reply.hosts[0].gateway.command, 'ssh -p 24101 root@127.0.0.1');

  const remote = await bus.dispatchRpc('colab.list', { method: 'colab.list', includePassword: true }, { sshKind: 'ssh' });
  assert.deepEqual(remote.reply.hosts, [], 'remote windows cannot enumerate local gateways or receive credentials');
  assert.equal(remote.reply.progress, null);

  const other = await bus.dispatchRpc('colab.list', { method: 'colab.list', includePassword: true }, { remote: true });
  assert.deepEqual(other.reply.hosts, []);
  await assert.rejects(bus.dispatchRpc('colab.resetPassword', { method: 'colab.resetPassword', host: 'gpu-a' }, { remote: true }), /本机窗口/);

  const delReply = await bus.dispatchRpc('colab.delete', { method: 'colab.delete', host: 'gpu-b' }, { sshKind: 'local', resolveHost: async () => '' });
  assert.equal(delReply.handled, true);
  assert.equal(delReply.reply.ok, true);
  const afterDel = await bus.dispatchRpc('colab.list', { method: 'colab.list' }, { sshKind: 'local', resolveHost: async () => '' });
  assert.deepEqual(afterDel.reply.hosts.map(h => h.alias), ['gpu-a']);

  const unloaded = await bus.unload('colab');
  assert.equal(unloaded.ok, true);
  assert.equal(bus.canHandleRpc('colab.list'), false, 'RPC routes removed on unload');
});

test('UI isolation: colab and ssh-remote are completely decoupled and neither leaks into the other', async () => {
  const busSource = readFileSync(corePath('packages/core/client-bus.js'), 'utf8');
  const colabUiSource = readFileSync(new URL('./native-colab.js', import.meta.url), 'utf8');
  const sshUiSource = readFileSync(new URL('../ssh-remote/native-ssh-tabs.js', import.meta.url), 'utf8');

  const roots = new Map();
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
    useEffect() {},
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
  const doc = {
    title: 'Antigravity',
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById: () => null,
    documentElement: { hasAttribute: () => false, setAttribute() {}, removeAttribute() {} },
    createElement: () => ({ isConnected: true, setAttribute() {}, remove() {} }),
    querySelector: sel => (sel.includes('role="navigation"') ? { querySelector: () => ({ parentElement: {} }) } : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
  };
  let sshRootEl = null;
  const ctx = vm.createContext({
    React: R,
    ReactDOM: { createRoot: () => ({ render(el) { sshRootEl = el; }, unmount() {} }), createPortal: el => el },
    document: doc,
    window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    navigator: { userAgent: 'Antigravity/2.43.1' },
    __agyNativeAdapter: { version: '1.7.0' },
    __agyInstalledModules: ['colab', 'ssh-remote'],
    setTimeout, clearTimeout, setInterval, clearInterval, Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON, RegExp
  });

  vm.runInContext(busSource, ctx);
  vm.runInContext(colabUiSource, ctx);
  vm.runInContext(sshUiSource, ctx);

  // Neither plugin registers cross-plugin UI bridges.
  assert.equal(ctx.__agyModuleBus.getService('colab-ui'), null);
  assert.equal(ctx.__agyModuleBus.getService('ssh-sidebar'), null);
  const colabTabSpec = ctx.__agyModuleBus.listTabs().find(t => t.id === 'colab');
  assert.ok(colabTabSpec, 'colab registers standalone Colab GPU tab');
  const colabCtrl = ctx.__agyModuleBus.listControllers().find(c => c.moduleId === 'colab').create({
    isMac: true,
    uiText: zh => zh,
    options: () => ({ enabled: true }),
    notify() {},
    renderRoot: (key, _p, _b, _s, el) => roots.set(key, el),
    dropRoot: key => roots.delete(key),
    request: async () => ({ ok: true, supported: true, hosts: [{ alias: 'gpu-a', gpu: 'T4', localPort: 24101, running: false }] })
  });
  const sshCtrl = ctx.__agyModuleBus.listControllers().find(c => c.moduleId === 'ssh-remote').create({
    isMac: true,
    uiText: zh => zh,
    options: () => ({ enabled: true, sshServerTabs: true }),
    notify() {},
    renderRoot: (key, _p, _b, _s, el) => roots.set(key, el),
    dropRoot: key => roots.delete(key),
    request: async () => ({ ok: true, currentHost: '', localOpen: true, tabs: [], availableHosts: [], checks: {} })
  });
  try {
    colabCtrl.syncOptions();
    sshCtrl.syncOptions();
    await new Promise(r => setTimeout(r, 0));
    // Colab lives only in its management tab and never injects a section into the left sidebar.
    assert.equal(roots.has('colab-sidebar'), false, 'colab never injects into the left sidebar');
    assert.ok(roots.has('ssh-servers'), 'ssh-remote sidebar mounts independently');

    // ssh-remote AddServerDialog has ZERO Google Colab option even while colab is installed!
    const sshTree = renderNode(roots.get('ssh-servers'), 's');
    const addBtn = findAll(sshTree, n => n.props?.['data-testid'] === 'agy-ssh-tab-add')[0];
    addBtn.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 20, bottom: 40 }) } });
    const overlayTree = renderNode(sshRootEl, 'o');
    const addServerBtn = findAll(overlayTree, n => n.props?.['data-testid'] === 'agy-ssh-add-server')[0];
    addServerBtn.props.onClick();
    const dialogTree = renderNode(sshRootEl, 'd');
    assert.equal(findAll(dialogTree, n => n.props?.['data-testid'] === 'agy-ssh-add-kind-colab').length, 0, 'ssh-remote never shows Colab server type');
  } finally {
    sshCtrl.dispose();
    colabCtrl.dispose();
  }
});
