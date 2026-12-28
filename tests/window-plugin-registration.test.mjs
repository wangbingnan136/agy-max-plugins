// The window halves of proxy, memory-guard, live-burn, ssh-remote and agy-fast register on the core bus
// themselves; the core no longer constructs them. This checks those registrations and the generic services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { coreUrl } from '../scripts/core-path.mjs';

const busSource = readFileSync(coreUrl('packages/core/client-bus.js'), 'utf8');
const pluginSource = path => readFileSync(new URL(`../plugins/${path}`, import.meta.url), 'utf8');

const makeEl = () => ({
  dataset: {}, style: { setProperty() {}, removeProperty() {} },
  children: [], textContent: '', isConnected: false,
  append() {}, appendChild() {}, setAttribute() {}, removeAttribute() {},
  addEventListener() {}, removeEventListener() {}, remove() {},
  querySelector() { return null; }, querySelectorAll() { return []; }
});

function load(moduleId, source) {
  const ctx = vm.createContext({
    __agyInstalledModules: [moduleId],
    AbortController,
    setTimeout, clearTimeout, setInterval, clearInterval,
    console: { error() {}, warn() {}, log() {} },
    navigator: { userAgent: '', platform: '' },
    document: { head: makeEl(), body: makeEl(), documentElement: makeEl(), createElement: makeEl, querySelector: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    window: { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {}
  });
  ctx.globalThis = ctx;
  vm.runInContext(busSource, ctx);
  vm.runInContext(source, ctx);
  return ctx;
}

test('memory-guard registers the pill composer item, Memory tab, controller and settings group', () => {
  const ctx = load('memory-guard', pluginSource('memory-guard/memory-orb.js'));
  const bus = ctx.__agyModuleBus;
  assert.ok(bus.listControllers().some(spec => spec.moduleId === 'memory-guard'));
  assert.ok(bus.listComposerItems().some(spec => spec.moduleId === 'memory-guard' && spec.id === 'memory-pill'));
  const tab = bus.listTabs().find(spec => spec.moduleId === 'memory-guard' && spec.id === 'memory');
  assert.ok(tab);
  assert.ok(bus.listSettingsGroups().some(spec => spec.moduleId === 'memory-guard'));
  // The panel must be its own component element so its hooks stay out of the host Page fiber.
  const tree = tab.render({ R: { createElement: () => ({}) }, h: (type, props) => ({ type, props }), options: () => ({}), hasMod: () => true, text: value => value, t: value => value }, { active: true });
  assert.equal(typeof tree.type, 'function');
});

test('live-burn registers a controller, the live-overview service, data hooks and settings group', () => {
  const ctx = load('live-burn', pluginSource('live-burn/live-burn.js'));
  const bus = ctx.__agyModuleBus;
  assert.ok(bus.listControllers().some(spec => spec.moduleId === 'live-burn'));
  assert.ok(bus.getService('live-overview'), 'service is visible while the module is active');
  assert.equal(bus.getService('live-overview').render({}), null, 'no engine before the host creates the controller');
  assert.ok(bus.listSettingsGroups().some(spec => spec.moduleId === 'live-burn'));
  // The core invokes these hooks; they must be tolerated without an engine.
  bus.runHookSync('state.ingested', null, { cid: 'c1', data: { conversationId: 'c1' } });
  bus.runHookSync('dashboard.updated', null, { data: { updatedAtMs: 1 } });
});

test('ssh-remote registers the window-kind service, controller and settings group', () => {
  const ctx = load('ssh-remote', pluginSource('ssh-remote/native-ssh-tabs.js'));
  const bus = ctx.__agyModuleBus;
  const kind = bus.getService('window-kind');
  assert.ok(kind);
  assert.equal(kind.isSsh(), false, 'a window without the SSH global is local');
  assert.equal(kind.kind(), 'local');
  assert.ok(bus.listControllers().some(spec => spec.moduleId === 'ssh-remote'));
  const group = bus.listSettingsGroups().find(spec => spec.moduleId === 'ssh-remote');
  assert.ok(group);
  assert.equal(group.aliases.accounts, '');
});

test('workspace-nav registers its controller, tabs, settings group, Git composer item and conversation menu hook', () => {
  const ctx = load('workspace-nav', pluginSource('workspace-nav/workspace-nav-window.js'));
  for (const name of ['aux-file-tree.js', 'sidebar-drawers.js', 'sidebar-uniform.js', 'file-menu-window.js', 'git-window.js', 'priority-window.js', 'workspace-nav-panels.js']) {
    vm.runInContext(pluginSource(`workspace-nav/${name}`), ctx);
  }
  const bus = ctx.__agyModuleBus;
  assert.ok(bus.listControllers().some(spec => spec.moduleId === 'workspace-nav'));
  assert.equal(bus.listTabs().filter(spec => spec.moduleId === 'workspace-nav').map(spec => spec.id).sort().join(','), 'diagnostics,search');
  const group = bus.listSettingsGroups().find(spec => spec.moduleId === 'workspace-nav');
  assert.ok(group);
  assert.equal(group.groups.map(g => g.id).join(','), 'sidebar,files');
  assert.equal(group.aliases.workbench, 'files');
  const gitItem = bus.listComposerItems().find(spec => spec.moduleId === 'workspace-nav' && spec.id === 'git-pill');
  assert.ok(gitItem);
  assert.equal(gitItem.placement, 'left');
  // Without a live controller the menu hook leaves the native items untouched.
  assert.deepEqual(bus.runHookSync('menu.conversation', [{ id: 'copy' }], { id: 'c1', menuOptions: {}, projPin: null }), [{ id: 'copy' }]);
});

test('workspace-nav releases Priority listeners and styles while disabled and recreates them once', () => {
  const ctx = load('workspace-nav', pluginSource('workspace-nav/workspace-nav-window.js'));
  vm.runInContext(pluginSource('workspace-nav/priority-window.js'), ctx);
  ctx.__agyInitialPriorityState = { open: false };
  ctx.location = { pathname: '/c/one' };
  const styles = new Set(), signals = new Set();
  ctx.document.head.appendChild = node => { styles.add(node); node.remove = () => styles.delete(node); };
  ctx.document.addEventListener = (_, fn, { signal }) => signals.add(signal);
  const options = { enabled: true, sidebarFocusBell: true };
  const create = () => ctx.__agyModuleBus.listControllers()[0].create({ adapter: {}, options: () => options });
  const old = create(), current = create();
  old.dispose();
  assert.equal(styles.size, 1);
  options.enabled = false;
  current.syncOptions();
  assert.equal(styles.size, 0);
  assert.ok([...signals].every(signal => signal.aborted));
  options.enabled = true;
  current.syncOptions();
  current.syncDom();
  assert.equal(styles.size, 1);
  assert.equal([...signals].filter(signal => !signal.aborted).length, 1);
  current.dispose();
  current.syncOptions();
  assert.equal(styles.size, 0);
  assert.ok([...signals].every(signal => signal.aborted));
});

test('agy-fast renders its own settings group with the moved toggle', () => {
  const ctx = load('agy-fast', pluginSource('agy-fast/agy-fast-window.js'));
  const bus = ctx.__agyModuleBus;
  const group = bus.listSettingsGroups().find(spec => spec.moduleId === 'agy-fast');
  assert.ok(group);
  const warnings = [];
  bus.runHookSync('host.ready', null, { kit: { notify: () => message => warnings.push(message), uiText: title => title } });
  bus.runHookSync('agy-fast.cleanup', null, { message: 'original preserved' });
  assert.equal(warnings[0].message, 'original preserved');
  bus.runHookSync('host.dispose');
  bus.runHookSync('agy-fast.cleanup', null, { message: 'obsolete' });
  assert.equal(warnings.length, 1);
  const h = (type, props, ...children) => ({ type, props: props || {}, children });
  const kit = { h, text: value => value, env: { options: () => ({}) } };
  const ctxSettings = {
    TP: props => ({ type: 'group', props, children: props.children }),
    toggle: (key, label) => ({ type: 'row', props: { key, label } }),
    settingsSection: (title, body) => ({ type: 'section', props: { title }, children: [body] })
  };
  const tree = group.groups[0].render(kit, ctxSettings);
  const found = node => node && (node.props?.key === 'agyFast' || (node.children || []).some(found));
  assert.ok(found(tree));
});
