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

test('colab plugin uninstall deletes Colab sign-ins, known-host files, proxy file, and preserves active sessions', async t => {
  const dataDir = makeColabData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));

  const gone = [];
  const vault = { deleteSecret: scope => (gone.push(scope), { ok: true }) };
  const ctx = { home: dataDir, dataDir, vault };
  const session = join(dataDir, 'colab-sessions.json');
  const pinnedA = join(dataDir, 'colab-known-gpu-a');
  const pinnedOther = join(dataDir, 'colab-known-other');
  const proxyFile = join(dataDir, 'colab-proxy.url');
  writeFileSync(pinnedA, 'host');
  writeFileSync(pinnedOther, 'other');
  writeFileSync(proxyFile, 'http://127.0.0.1:12345\n');

  // Active, unreadable, or allocationPending sessions must be preserved on purge.
  for (const raw of ['{"gpu-a":{"endpoint":"running"}}', '{broken', '{}']) {
    writeFileSync(session, raw);
    if (raw === '{}') writeFileSync(join(dataDir, 'colab-hosts.json'), '{"hosts":[{"alias":"gpu-a","gpu":"A100","allocationPending":{"at":1}}]}');
    const result = await uninstallModule(ctx, { purgeData: true });
    for (const file of ['colab-hosts.json', 'colab-sessions.json', 'colab-ssh.log']) assert.ok(result.keepDataFiles.includes(file));
    assert.match(result.warnings.join(' '), /尚未确认关机/);
    assert.ok(existsSync(pinnedA));
  }

  // Non-purge leaves known-host files untouched, while cleaning proxy url file.
  writeFileSync(join(dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a', gpu: 'A100' }, { alias: 'gpu-b', gpu: 'T4' }] }));
  writeFileSync(session, '{}');
  writeFileSync(proxyFile, 'http://127.0.0.1:12345\n');
  assert.deepEqual(await uninstallModule(ctx, { purgeData: false }), {});
  assert.equal(existsSync(proxyFile), false);
  assert.equal(existsSync(pinnedA), true);

  // Clean purge removes recorded known-hosts and Colab sign-ins, leaving unrelated files intact.
  gone.length = 0;
  const clean = await uninstallModule(ctx, { purgeData: true });
  assert.deepEqual(clean.keepDataFiles, []);
  assert.deepEqual(gone, ['colab-signin:gpu-a', 'colab-signin:gpu-b']);
  assert.equal(clean.credentialRemoved, 2);
  assert.equal(existsSync(pinnedA), false);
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

test('colab plugin loads, serves colab.list/colab.* RPCs, and unloads cleanly without ssh-remote', async t => {
  const dataDir = makeColabData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const bus = createHookBus();
  const services = new Map();
  const scope = bus.scope('colab');
  await registerModule(scope, {
    home: dataDir,
    dataDir,
    platform: 'darwin',
    vault: { deleteSecret: () => ({ ok: true }), readSecret: () => ({ ok: true, exists: false }), writeSecret: () => ({ ok: true }) },
    hubWindows: { list: () => [], evalIn: async () => null, cdpSend: async () => ({}) },
    provide: (name, api) => { services.set(name, api); scope.onUnload('colab', () => services.delete(name)); },
    use: name => services.get(name) || null
  });

  assert.ok(services.has('colab'), 'publishes neutral colab service');
  assert.equal(bus.canHandleRpc('colab.list'), true);
  assert.equal(bus.canHandleRpc('colab.clearPending'), true);
  assert.equal(bus.canHandleRpc('colab.diagnose'), true);
  assert.equal(bus.canHandleRpc('colab.connect'), true);

  const listReply = await bus.dispatchRpc('colab.list', { method: 'colab.list' }, { sshKind: 'local', resolveHost: async () => '' });
  assert.equal(listReply.handled, true);
  assert.equal(listReply.reply.ok, true);
  assert.deepEqual(listReply.reply.hosts.map(h => h.alias), ['gpu-a', 'gpu-b']);

  await assert.rejects(bus.dispatchRpc('colab.connect', { method:'colab.connect', host:'gpu-a', gpu:'T4' },
    { sshKind:'local', clientId:'local' }), /本机主窗口/);
  const unloaded = await bus.unload('colab');
  assert.equal(unloaded.ok, true);
  assert.equal(services.has('colab'), false, 'service removed on unload');
  assert.equal(bus.canHandleRpc('colab.list'), false, 'RPC routes removed on unload');
});

test('UI isolation: colab works standalone without ssh-remote, and unplugging colab leaves zero Colab UI in ssh-remote', async () => {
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
    navigator: { userAgent: 'Antigravity/2.41.2' },
    __agyNativeAdapter: { version: '1.5.2' },
    __agyInstalledModules: ['colab', 'ssh-remote'],
    setTimeout, clearTimeout, setInterval, clearInterval, Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON, RegExp
  });

  vm.runInContext(busSource, ctx);
  vm.runInContext(colabUiSource, ctx);

  // 1. Standalone: colab registers its own tab, settings group, controller, and colab-ui service without ssh-remote.
  assert.ok(ctx.__agyModuleBus.getService('colab-ui'), 'colab registers colab-ui service');
  const colabTabSpec = ctx.__agyModuleBus.listTabs().find(t => t.id === 'colab');
  assert.ok(colabTabSpec, 'colab registers standalone Colab GPU tab');
  const tabLabel = typeof colabTabSpec.label === 'function' ? colabTabSpec.label() : colabTabSpec.label;
  assert.equal(tabLabel, 'Colab GPU', 'tab label resolves cleanly with zero arguments');
  const colabCtrl = ctx.__agyModuleBus.listControllers().find(c => c.moduleId === 'colab').create({
    isMac: true,
    uiText: zh => zh,
    options: () => ({ enabled: true, colabSidebar: true }),
    notify() {},
    renderRoot: (key, _p, _b, _s, el) => roots.set(key, el),
    dropRoot: key => roots.delete(key),
    request: async () => ({ ok: true, supported: true, hosts: [{ alias: 'gpu-a', gpu: 'T4', running: false }] })
  });
  try {
    colabCtrl.syncOptions();
    await new Promise(r => setTimeout(r, 0));
    assert.ok(roots.has('colab-sidebar'), 'standalone sidebar mounts when ssh-remote is absent');

    // 2. Now load ssh-remote: ssh-remote registers ssh-sidebar, so colab hides duplicate standalone sidebar.
    vm.runInContext(sshUiSource, ctx);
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
      sshCtrl.syncOptions();
      colabCtrl.syncDom();
      assert.equal(roots.has('colab-sidebar'), false, 'standalone colab sidebar steps aside once ssh-remote sidebar is active');

      // 3. Unplug colab plugin: colab-ui & Colab tab disappear; ssh-remote AddServerDialog has NO Google Colab option!
      ctx.__agyModuleBus.unload('colab');
      assert.equal(ctx.__agyModuleBus.getService('colab-ui'), null);
      assert.equal(ctx.__agyModuleBus.listTabs().some(t => t.id === 'colab'), false);
      const sshTree = renderNode(roots.get('ssh-servers'), 's');
      const addBtn = findAll(sshTree, n => n.props?.['data-testid'] === 'agy-ssh-tab-add')[0];
      addBtn.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 20, bottom: 40 }) } });
      const overlayTree = renderNode(sshRootEl, 'o');
      const addServerBtn = findAll(overlayTree, n => n.props?.['data-testid'] === 'agy-ssh-add-server')[0];
      addServerBtn.props.onClick();
      const dialogTree = renderNode(sshRootEl, 'd');
      assert.equal(findAll(dialogTree, n => n.props?.['data-testid'] === 'agy-ssh-add-kind-colab').length, 0, 'no Colab toggle in ssh-remote once colab is unplugged');
    } finally {
      sshCtrl.dispose();
    }
  } finally {
    colabCtrl.dispose();
  }
});
