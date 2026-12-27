// With Antigravity's "Hide name and email" on, no server name, address or account may be readable anywhere in the SSH and Colab views.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { coreUrl } from '../scripts/core-path.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const busSource = readFileSync(coreUrl('packages/core/client-bus.js'), 'utf8');
const sshSource = read('../plugins/ssh-remote/native-ssh-tabs.js');
const colabSource = read('../plugins/colab/native-colab.js');

const SECRETS = ['gpu-lab', 'idle-farm', 'colab-zeta', 'fresh-node', '10.0.0.7', 'secret.example.org', 'wang@corp.example', 'li@corp.example', 'cu@corp.example', 'wan•••', 'corp.example'];
const mask = text => String(text).split('@').map(part => (part ? `${[...part][0]}•••` : '')).join('@');

// A small React: state survives re-renders by position, effects run when the test asks for them.
function mount({ hidden, currentHost = '' }) {
  const state = new Map(), roots = new Map(), notices = [];
  let cursor = '', index = 0, effects = [], overlay = null;
  const R = {
    Fragment: Symbol.for('react.fragment'),
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useState(init) {
      const key = `${cursor}:${index++}`;
      if (!state.has(key)) state.set(key, typeof init === 'function' ? init() : init);
      return [state.get(key), next => state.set(key, typeof next === 'function' ? next(state.get(key)) : next)];
    },
    useRef(value) { const key = `${cursor}:${index++}`; if (!state.has(key)) state.set(key, { current: value }); return state.get(key); },
    useEffect: fn => { effects.push(fn); }, useMemo: fn => fn(), useCallback: fn => fn
  };
  const render = (node, path) => {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node !== 'object') return String(node);
    if (Array.isArray(node)) return node.map((child, i) => render(child, `${path}.${i}`));
    if (typeof node.type !== 'function') return { tag: node.type, props: node.props, children: render(node.children, path) };
    cursor = `${path}>${node.type.name}`; index = 0;
    return render(node.type({ ...node.props, children: node.children }), cursor);
  };
  const all = (tree, pred, out = []) => {
    if (Array.isArray(tree)) for (const child of tree) all(child, pred, out);
    else if (tree && typeof tree === 'object') { if (pred(tree)) out.push(tree); all(tree.children, pred, out); }
    return out;
  };
  // Everything a person can read, hover or hear; data-* attributes and form values are not shown.
  const visible = tree => (Array.isArray(tree) ? tree.map(visible).join('\n')
    : tree && typeof tree === 'object' ? [tree.props?.title, tree.props?.['aria-label'], tree.props?.['aria-valuetext'], visible(tree.children)].filter(Boolean).join('\n')
      : tree || '');
  const doc = {
    title: currentHost ? `Antigravity (SSH: ${currentHost})` : 'Antigravity',
    head: { appendChild() {} }, body: { appendChild() {} }, getElementById: () => null,
    documentElement: { hasAttribute: () => false, setAttribute() {}, removeAttribute() {} },
    createElement: () => ({ isConnected: true, setAttribute() {}, remove() {} }),
    querySelector: sel => (sel.includes('role="navigation"') ? { querySelector: () => ({ parentElement: {} }) } : { parentElement: {} }),
    querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}
  };
  const ctx = vm.createContext({
    React: R, document: doc,
    ReactDOM: { createRoot: () => ({ render(el) { overlay = el; }, unmount() {} }), createPortal: el => el },
    window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
    navigator: { userAgent: 'Antigravity/2.42.0' }, getComputedStyle: () => ({ display: 'flex' }),
    __agyNativeAdapter: { version: '1.6.5', kit: { privacy: { hidden: () => hidden, mask: text => (hidden && text ? mask(text) : text) } } },
    __agyInstalledModules: ['colab', 'ssh-remote'],
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console,
    Promise, Map, Set, Object, Array, Number, String, Boolean, Math, Date, Error, JSON, RegExp
  });
  const tree = () => { effects = []; return [render(overlay, 'overlay'), ...[...roots].map(([key, el]) => render(el, key))]; };
  return {
    ctx, notices, all, visible, tree, roots,
    byId: id => all(tree(), n => n.props?.['data-testid'] === id),
    async settle() { tree(); for (const fn of effects) fn(); await new Promise(resolve => setImmediate(resolve)); },
    env: request => ({
      isMac: true, uiText: zh => zh, notify: note => notices.push(`${note.title}\n${note.message}`),
      options: () => ({ enabled: true, sshServerTabs: true }),
      renderRoot: (key, _p, _b, _s, el) => roots.set(key, el), dropRoot: key => roots.delete(key), request
    })
  };
}
const click = { preventDefault() {}, stopPropagation() {}, currentTarget: { closest: () => null, getBoundingClientRect: () => ({ left: 100, bottom: 36 }) } };
const check = (hidden, name, shown, ...expected) => {
  if (hidden) assert.deepEqual(SECRETS.filter(secret => shown.includes(secret)), [], `${name} leaks`);
  else for (const text of expected) assert.ok(shown.includes(text), `${name} shows ${text} while the switch is off`);
};

for (const hidden of [true, false]) {
  test(`SSH views ${hidden ? 'hide' : 'show'} server names, addresses and accounts`, async () => {
    const sshError = 'ssh: connect to host secret.example.org port 22: refused\nroot@10.0.0.7: Permission denied (gpu-lab)';
    const open = async currentHost => {
      const m = mount({ hidden, currentHost });
      vm.runInContext(sshSource, m.ctx);
      const mod = m.ctx.__agyCreateSshProjects(m.env(async method => {
        if (method === 'sshTabs.list') return {
          ok: true, currentHost, localOpen: true, localEmail: 'wang@corp.example', checks: {},
          tabs: [{ host: 'gpu-lab', open: true, email: 'li@corp.example', serverVersion: '2.42.0', maxVersion: '1.6.5', maxEnabled: true }],
          availableHosts: [{ host: 'gpu-lab', detail: 'root@10.0.0.7:2222' }, { host: 'idle-farm', detail: 'secret.example.org' }, { host: 'colab-zeta', detail: 'Colab T4' }]
        };
        if (method === 'sshServers.list') return { ok: true, servers: [
          { host: 'gpu-lab', hidden: false, detail: 'root@10.0.0.7:2222', check: { status: 'online', at: Date.now(), convs: [] } },
          { host: 'fresh-node', hidden: false, detail: 'secret.example.org', check: { status: 'off', at: Date.now(), message: sshError } }] };
        if (method === 'sshServers.diagnose') return { ok: true, overall: 'error', durationMs: 1, summary: 'gpu-lab 连不上', items: [{ id: 'ssh', status: 'error', label: 'SSH', value: 'gpu-lab', detail: 'root@10.0.0.7:2222，系统 Linux', fix: '检查 secret.example.org' }] };
        if (method === 'sshTabs.switch') throw new Error(`连不上 idle-farm：${sshError}`);
        return { ok: true };
      }));
      mod.sync({ enabled: true });
      await mod.refresh();
      return { ...m, mod };
    };

    const remote = await open('gpu-lab');
    check(hidden, 'title bar', remote.visible(remote.byId('agy-ssh-current')), 'gpu-lab');
    const sidebar = remote.visible(remote.tree());
    check(hidden, 'sidebar', sidebar, 'gpu-lab', 'root@10.0.0.7:2222', 'idle-farm', 'secret.example.org');
    assert.ok(sidebar.includes('Colab T4'), 'a GPU type is not an address');
    remote.byId('agy-ssh-tab-badge')[0].props.onClick(click);
    check(hidden, 'account card', remote.visible(remote.byId('agy-ssh-host-card')), 'gpu-lab 登录的是另一个账号', '@corp.example');
    remote.mod.dispose();

    const local = await open('');
    assert.equal(local.ctx.__agyOpenServerManager('list'), true);
    await local.settle();
    check(hidden, 'management page', local.visible(local.byId('agy-srv-panel')), 'gpu-lab', 'fresh-node', 'root@10.0.0.7:2222', 'root@10.0.0.7: Permission denied');
    local.byId('agy-srv-diagnose')[0].props.onClick();
    await local.settle();
    check(hidden, 'diagnosis', local.visible(local.all(local.tree(), n => n.props?.role === 'dialog' && String(n.props.className).includes('agy-diag-dialog'))), 'gpu-lab 一键体检', 'gpu-lab 连不上', 'root@10.0.0.7:2222', '检查 secret.example.org');

    local.all(local.byId('agy-ssh-row'), n => n.props?.['data-host'] === 'idle-farm')[0].props.onClick(click);
    await new Promise(resolve => setImmediate(resolve));
    const errorCard = local.visible(local.byId('agy-ssh-error-card'));
    check(hidden, 'error card', errorCard, '连不上 idle-farm', 'secret.example.org', 'root@10.0.0.7');
    assert.ok(errorCard.includes('Permission denied'), 'the reason itself stays readable');
    local.ctx.__agySkillSyncProgress({ host: 'fresh-node', phase: 'done', synced: ['a'], notify: true });
    local.ctx.__agySshTabsUpgradeResult({ error: sshError });
    assert.equal(local.notices.length, 3);
    check(hidden, 'notices', local.notices.join('\n'), '连不上 idle-farm', 'fresh-node', 'root@10.0.0.7');
    local.mod.dispose();
  });

  test(`Colab page ${hidden ? 'hides' : 'shows'} server names and the compute account`, async () => {
    const m = mount({ hidden });
    vm.runInContext(busSource, m.ctx);
    vm.runInContext(colabSource, m.ctx);
    const env = m.env(async method => {
      if (method.endsWith('.status')) return { ok: true, supported: true, signedIn: true, email: 'cu@corp.example', balance: 10 };
      if (method.endsWith('.stop')) throw new Error('colab-zeta is locked');
      return { ok: true, supported: true, hosts: [{ alias: 'colab-zeta', gpu: 'T4', running: true, lastError: { message: 'colab-zeta timed out' } }], usage: null };
    });
    const ctrl = m.ctx.__agyModuleBus.listControllers().find(c => c.moduleId === 'colab').create(env);
    ctrl.syncOptions();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(m.roots.has('colab-sidebar'), false, 'colab does not mount into the left sidebar');

    const spec = m.ctx.__agyModuleBus.listTabs().find(t => t.id === 'colab');
    m.roots.set('page', spec.render({ env, request: env.request, notify: env.notify, uiText: env.uiText }));
    await m.settle();
    check(hidden, 'management page', m.visible(m.tree()), 'colab-zeta', 'agy-max/colab-zeta', 'cu@corp.example');
    m.all(m.tree(), n => n.tag === 'button' && m.visible(n.children).includes('关机释放'))[0].props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    check(hidden, 'page error', m.visible(m.tree()), 'colab-zeta is locked');
    ctrl.dispose();
  });
}
