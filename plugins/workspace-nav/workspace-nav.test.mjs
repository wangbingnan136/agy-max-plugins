import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { WORKSPACE_NAV_DEFAULTS, WORKSPACE_NAV_KEYS } from './settings.mjs';

test('workspace-nav package owns aux-file-tree.js, sidebar-uniform.js, and search/git/priority settings', () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, 'module.json'), 'utf8'));
  assert.equal(manifest.id, 'workspace-nav');
  assert.equal(manifest.defaultInstalled, true);
  assert.equal(existsSync(join(import.meta.dirname, 'aux-file-tree.js')), true);
  assert.equal(existsSync(join(import.meta.dirname, 'sidebar-drawers.js')), true);
  assert.equal(existsSync(join(import.meta.dirname, 'sidebar-uniform.js')), true);
  assert.equal(existsSync(join(import.meta.dirname, 'native-sidebar-core.js')), true);
  assert.ok(manifest.clientScripts.includes('sidebar-uniform.js'));
  assert.ok(manifest.clientGlobals.includes('__agyCreateSidebarUniform'));
  assert.equal(WORKSPACE_NAV_DEFAULTS.gitStatusPill, true);
  assert.equal(WORKSPACE_NAV_DEFAULTS.sidebarDrawerCards, true);
  assert.ok(WORKSPACE_NAV_KEYS.includes('sessionSearch'));
  assert.ok(WORKSPACE_NAV_KEYS.includes('sidebarDrawerCards'));
});

test('sidebar-uniform owns native Pinned/Projects icons, 14px/36px headers, +25px row indent, seam collapse, and yields to drawer cards', () => {
  const uniformSource = readFileSync(new URL('./sidebar-uniform.js', import.meta.url), 'utf8');
  const prioritySource = readFileSync(new URL('./priority-window.js', import.meta.url), 'utf8');
  assert.ok(prioritySource.includes('.agy-priority-head-ico'), 'priority-window styles its own leading bell icon');
  assert.ok(prioritySource.includes('className: \'agy-priority-head-ico\''), 'priority-window renders its own leading bell icon without optics');
  assert.ok(prioritySource.includes('height:36px;min-height:36px;padding:0 4px 0 2px'), 'priority-window owns 36px native-matched header rhythm');
  assert.ok(prioritySource.includes('padding-left:18px'), 'priority-window owns list alignment inset');

  const makeNode = (tag, initAttrs = {}, text = '') => {
    const map = new Map(Object.entries(initAttrs));
    return {
      tagName: tag.toUpperCase(),
      textContent: text,
      isConnected: true,
      parentElement: null,
      children: [],
      setAttribute(k, v) { map.set(k, String(v)); },
      getAttribute(k) { return map.has(k) ? map.get(k) : null; },
      hasAttribute(k) { return map.has(k); },
      removeAttribute(k) { map.delete(k); },
      matches(sel) {
        const tid = map.get('data-testid');
        return Boolean(tid && sel.includes(`[data-testid="${tid}"]`));
      },
      closest() { return null; },
      querySelector(sel) {
        if (sel.includes('h2')) return this.children.find(c => c.tagName === 'H2') || null;
        if (sel === 'svg') return this.children.find(c => c.tagName === 'SVG') || null;
        if (sel === '[data-testid="pinned-section-header"]') return this.children.find(c => c.getAttribute('data-testid') === 'pinned-section-header') || this.children.map(c => c.querySelector?.(sel)).find(Boolean) || null;
        if (sel === '[data-testid="section-header"]') return this.children.find(c => c.getAttribute('data-testid') === 'section-header') || null;
        if (sel.includes('pinned-section-header')) return this.children.find(c => ['pinned-section-header', 'section-header'].includes(c.getAttribute('data-testid'))) || null;
        if (sel === '[data-sidebar-row-id]') return this.children.find(c => c.hasAttribute('data-sidebar-row-id')) || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'span') return this.children.filter(c => c.tagName === 'SPAN');
        if (sel === 'button') return this.children.filter(c => c.tagName === 'BUTTON');
        return [];
      },
      remove() { this.removed = true; }
    };
  };
  const link = (parent, child) => { child.parentElement = parent; parent.children.push(child); return child; };
  const aside = makeNode('aside');
  const navHost = link(aside, makeNode('div'));
  const navItems = link(navHost, makeNode('div', { 'data-testid': 'sidebar-navigation-items' }));
  const emptyDivider = link(aside, makeNode('div', {}, ''));
  const action = link(aside, makeNode('button'));
  action.matches = sel => sel.includes('button');
  const listHost = link(aside, makeNode('div'));
  const convList = link(listHost, makeNode('div', { 'data-testid': 'conversation-list-sidebar' }));
  const otherSection = makeNode('div', { 'data-testid': 'section-header', 'data-section-id': 'projects' }, 'Projects');
  const pinWrapRow = link(convList, makeNode('div', { 'data-testid': 'section-header' }));
  const pinHdr = link(pinWrapRow, makeNode('div', { 'data-testid': 'pinned-section-header' }));
  const pinSpan = link(pinHdr, makeNode('span', {}, '置顶'));
  const pinnedRow = link(convList, makeNode('div', { 'data-sidebar-row-id': 'p1__pinned', 'data-sidebar-section-id': 'pinned' }));
  const projHdr = link(convList, makeNode('div', { 'data-testid': 'section-header', 'data-section-id': 'main-section-header' }));
  const projBtn = link(projHdr, makeNode('button', {}, '项目'));
  link(projBtn, makeNode('svg'));
  const projFolderRow = link(convList, makeNode('div', { style: 'transform: translateY(72px)' }));
  const projChatRow = link(convList, makeNode('div', { 'data-sidebar-row-id': 'c1', 'data-sidebar-section-id': 'proj-1', style: 'transform: translateY(108px)' }));
  const statusHdr = link(convList, makeNode('div', { 'data-testid': 'section-header', 'data-section-id': 'status-running', 'data-title': 'Running', style: 'transform: translateY(144px)' }));
  const statusSpan = link(statusHdr, makeNode('span', {}, 'Running'));

  convList.querySelectorAll = sel => sel.includes('pinned-section-header') ? [pinHdr, projHdr, statusHdr] : [];
  const styles = [];
  const docEl = makeNode('html');
  const doc = {
    documentElement: docEl,
    body: makeNode('body'),
    head: { appendChild(el) { styles.push(el); } },
    createElement: tag => makeNode(tag),
    querySelector: sel => sel === '[data-testid="sidebar-navigation-items"]' ? navItems : sel === '[data-testid="conversation-list-sidebar"]' ? convList : null,
    querySelectorAll: sel => sel.includes('pinned-section-header') ? [pinHdr, projHdr, statusHdr, otherSection] : [],
    addEventListener() {},
    removeEventListener() {}
  };
  let onMutation, pending, disconnected = false;
  class MutationObserver {
    constructor(cb) { onMutation = cb; }
    observe() {}
    disconnect() { disconnected = true; }
  }
  const ctx = vm.createContext({
    document: doc, MutationObserver,
    setTimeout(cb) { assert.equal(pending, undefined); pending = cb; return 1; },
    clearTimeout() { pending = undefined; }
  });
  vm.runInContext(uniformSource, ctx);

  const inst = ctx.__agyCreateSidebarUniform({ document: doc });
  inst.sync({ enabled: true });
  const css = styles.map(s => s.textContent).join('\n');
  assert.equal(docEl.getAttribute('data-agy-sidebar-uniform'), '1');
  assert.ok(css.includes('[data-testid="pinned-section-header"]{margin-block:0!important;height:36px!important'));
  assert.ok(css.includes('[data-testid="section-header"]{margin:0!important;height:36px!important'));
  assert.ok(css.includes('font-size:14px!important;font-weight:400!important'));
  assert.ok(css.includes('[data-testid="section-header"]:has([data-testid="pinned-section-header"]){padding:0!important}'));
  assert.ok(css.includes('[data-agy-sec-icon="pinned"]::before') && css.includes('[data-agy-sec-icon="projects"]::before'));
  assert.ok(css.includes('var(--agy-sb-row-inset,25px)'), 'exposes --agy-sb-row-inset so sibling plugins do not couple privately');
  assert.equal(css.includes('data-agy-btw-'), false, 'workspace-nav does not hardcode chat-flow /btw attributes');
  assert.equal(css.includes('.agy-ssh-'), false, 'workspace-nav does not hardcode ssh-remote classes');
  assert.equal(pinSpan.getAttribute('data-agy-sec-icon'), 'pinned');
  assert.equal(projBtn.getAttribute('data-agy-sec-icon'), 'projects');
  assert.equal(projBtn.getAttribute('data-agy-sec-icon-btn'), '1');
  assert.equal(otherSection.getAttribute('data-agy-sec-icon'), null, 'non-sidebar headers must not get an icon');
  assert.ok(css.includes('[data-testid="conversation-list-sidebar"] [data-testid="section-header"]{'), 'scope native header styles to the sidebar');
  assert.equal(statusSpan.getAttribute('data-agy-sec-icon'), null);
  assert.equal(pinnedRow.getAttribute('data-agy-proj-indent'), null);
  assert.equal(pinnedRow.getAttribute('data-agy-pinned-indent'), '1');
  assert.equal(projHdr.getAttribute('data-agy-proj-indent'), null);
  assert.equal(projFolderRow.getAttribute('data-agy-proj-indent'), '1');
  assert.equal(projChatRow.getAttribute('data-agy-proj-indent'), '1');
  assert.equal(navHost.getAttribute('data-agy-uniform-nav-host'), '1');
  assert.equal(listHost.getAttribute('data-agy-uniform-list-host'), '1');
  assert.equal(convList.getAttribute('data-agy-uniform-list-host'), '1');
  assert.equal(emptyDivider.getAttribute('data-agy-uniform-sep'), '1');
  assert.equal(action.getAttribute('data-agy-uniform-sep'), null, 'preserve icon-only controls');
  assert.ok(!css.includes('>[data-agy-powertools-root]{'), 'do not reset sibling plugin roots');

  onMutation([{ target: makeNode('main'), addedNodes: [makeNode('span')], removedNodes: [] }]);
  assert.equal(pending, undefined, 'streaming outside of the sidebar does not rescan the list');
  onMutation([{ target: listHost, addedNodes: [convList], removedNodes: [] }]);
  inst.sync({ enabled: true });
  assert.equal(typeof pending, 'function', 'coalesce sidebar refreshes');
  // A recycled virtual row must not keep its old tag when reattached elsewhere.
  projFolderRow.isConnected = false;
  convList.children.splice(convList.children.indexOf(projFolderRow), 1);
  inst.decorate();
  assert.equal(projFolderRow.getAttribute('data-agy-proj-indent'), null);
  // Turning drawer cards on yields cleanly without leaking tags.
  docEl.setAttribute('data-agy-sidebar-drawers', '1');
  inst.decorate();
  assert.equal(docEl.getAttribute('data-agy-sidebar-uniform'), null);
  assert.equal(pinSpan.getAttribute('data-agy-sec-icon'), null);

  docEl.removeAttribute('data-agy-sidebar-drawers');
  inst.decorate();
  assert.equal(docEl.getAttribute('data-agy-sidebar-uniform'), '1');
  assert.equal(pinSpan.getAttribute('data-agy-sec-icon'), 'pinned');

  inst.dispose();
  assert.equal(docEl.getAttribute('data-agy-sidebar-uniform'), null);
  assert.equal(pinSpan.getAttribute('data-agy-sec-icon'), null);
  assert.equal(projBtn.getAttribute('data-agy-sec-icon'), null);
  assert.equal(projBtn.getAttribute('data-agy-sec-icon-btn'), null);
  assert.equal(pinnedRow.getAttribute('data-agy-pinned-indent'), null);
  assert.equal(projFolderRow.getAttribute('data-agy-proj-indent'), null);
  assert.equal(projChatRow.getAttribute('data-agy-proj-indent'), null);
  assert.equal(navHost.getAttribute('data-agy-uniform-nav-host'), null);
  assert.equal(emptyDivider.getAttribute('data-agy-uniform-sep'), null);
  assert.equal(styles[0].removed, true);
  assert.equal(disconnected, true);
  assert.equal(pending, undefined, 'dispose cancels the pending sidebar refresh');
});

test('Priority avoids the legacy optics 3.0.3 pseudo-icon selector during a partial update', () => {
  const source = readFileSync(new URL('./priority-window.js', import.meta.url), 'utf8');
  assert.equal(source.includes('agy-priority-head-label'), false);
});

const prioritySource = readFileSync(new URL('./priority-window.js', import.meta.url), 'utf8');

function priorityFixture({ label, picker, anchor, dom, open = true } = {}) {
  const roots = new Map();
  const header = {}, host = {}, after = {};
  const button = { parentElement: header };
  const closest = sel => sel.split(',').includes('nav') ? sidebar : null;
  const nav = { parentElement: host, nextSibling: after, closest };
  const link = { parentElement: nav };
  const list = { parentElement: host, closest };
  const outside = { parentElement: { parentElement: {} } };
  const sidebar = {
    querySelector(sel) {
      if (anchor === 'nav' && sel.includes('sidebar-navigation-items')) return nav;
      if (anchor === 'link' && sel.includes('/customizations')) return link;
      if (anchor === 'list' && sel.includes('conversation-list-sidebar')) return list;
      return null;
    }
  };
  const document = {
    addEventListener() {},
    querySelector(sel) {
      if (picker && sel.includes(picker)) return button;
      if (label && sel.includes('[aria-label="' + label + '"]')) return sidebar;
      if (sel.includes('/customizations')) return outside;
      if (sel.includes('sidebar-navigation-items') || sel.includes('conversation-list-sidebar')) return sidebar.querySelector(sel);
      return null;
    }
  };
  const ctx = vm.createContext({ document, AbortController, location: { pathname: '/c/test' }, __agyInitialPriorityState: { open } });
  vm.runInContext(prioritySource, ctx);
  const options = { enabled: true, sidebarFocusBell: true };
  const create = () => ctx.__agyCreateWorkspacePriority({
    adapter: { dom }, h: (type, props) => typeof type === 'function' ? type : props, options: () => options,
    useRevision() {}, uiText: zh => zh,
    renderRoot: (key, parent, before, source, element) => roots.set(key, { parent, before, source, element }),
    dropRoot: key => roots.delete(key)
  });
  return { instance: create(), create, options, roots, header, host, nav, list, after, sidebar, document };
}

test('Priority keeps the latest bell selection when the controller is recreated', () => {
  const f = priorityFixture({ picker: 'sidebar-search-button', anchor: 'nav', open: false });
  let current = f.instance;
  for (const open of [true, false]) {
    current.syncDom();
    f.roots.get('sidebar-bell').element().onClick();
    current.dispose();
    current = f.create();
    current.syncDom();
    assert.equal(f.roots.has('sidebar-focus'), open);
  }
  current.dispose();
});

test('Priority prefers adapter anchors over stale labels, retires old controllers and clears disabled mounts', () => {
  const dom = {};
  const current = priorityFixture({ label: 'Sidebar', picker: '搜索对话', dom });
  const header = {}, host = {};
  const targets = { sidebarSearch: { parentElement: header }, sidebarNavItems: { parentElement: host, closest: () => current.sidebar } };
  dom.query = key => targets[key];
  current.instance.syncDom();
  assert.equal(current.roots.get('sidebar-bell')?.parent, header);
  assert.equal(current.roots.get('sidebar-focus')?.parent, host);
  const replacement = current.create();
  assert.equal(current.roots.size, 0);
  current.instance.syncOptions();
  assert.equal(current.roots.size, 0);
  replacement.syncDom();
  assert.equal(current.roots.size, 2);
  current.options.sidebarFocusBell = false;
  replacement.syncOptions();
  assert.equal(current.roots.size, 0);
  current.roots.set('sidebar-bell', {});
  current.roots.set('sidebar-focus', {});
  replacement.syncDom();
  assert.equal(current.roots.size, 0);
  replacement.dispose();
  current.options.sidebarFocusBell = true;
  replacement.syncOptions();
  assert.equal(current.roots.size, 0);
});

for (const [label, picker] of [['边栏', '搜索对话'], ['邊欄', '搜尋對話'], ['側邊欄', '開啟對話挑選器'], ['侧边栏', '打开对话选择器']]) {
  test('Priority uses localized labels without test IDs: ' + picker, () => {
    const f = priorityFixture({ label, picker: 'button[aria-label="' + picker + '"]', anchor: 'link' });
    f.instance.syncDom();
    assert.equal(f.roots.get('sidebar-bell')?.parent, f.header);
    assert.equal(f.roots.get('sidebar-focus')?.parent, f.host, 'ignore links outside the sidebar');
    f.instance.dispose();
    assert.equal(f.roots.size, 0);
  });
}

for (const anchor of ['nav', 'list']) {
  test('Priority handles an unknown locale with only the ' + anchor + ' anchor', () => {
    const f = priorityFixture({ picker: 'sidebar-search-button', anchor });
    f.instance.syncDom();
    assert.equal(f.roots.get('sidebar-bell')?.parent, f.header);
    assert.equal(f.roots.get('sidebar-focus')?.parent, f.host);
    assert.equal(f.roots.get('sidebar-focus')?.before, anchor === 'nav' ? f.after : f.list);
    f.instance.dispose();
  });
}

test('Priority uses compatibility selectors and removes obsolete mounts during navigation', () => {
  const dom = {};
  const f = priorityFixture({ picker: 'conversation-picker-trigger', dom });
  dom.query = key => key === 'sidebarNavItems' ? f.nav : null;
  f.instance.syncDom();
  assert.equal(f.roots.get('sidebar-focus')?.source, f.nav);
  assert.equal(f.roots.get('sidebar-bell')?.parent, f.header);
  dom.query = () => null;
  f.document.querySelector = sel => sel.includes('Sidebar') ? f.sidebar : null;
  f.instance.syncDom();
  assert.equal(f.roots.size, 0);
  f.instance.dispose();
});

test('Priority honors updated sidebar and search anchors from the core', () => {
  const header = {}, dom = {};
  const f = priorityFixture({ anchor: 'link', dom });
  const targets = { sidebar: f.sidebar, sidebarSearch: { parentElement: header } };
  dom.query = key => targets[key];
  f.instance.syncDom();
  assert.equal(f.roots.get('sidebar-bell')?.parent, header);
  assert.equal(f.roots.get('sidebar-focus')?.parent, f.host);
  f.instance.dispose();
});

test('Priority prefers the native search button and skips sidebar lookups when closed', () => {
  const f = priorityFixture({ picker: 'sidebar-search-button', open: false });
  const query = f.document.querySelector;
  f.document.querySelector = sel => {
    assert.ok(sel.includes('sidebar-search-button'), 'unexpected lookup: ' + sel);
    return sel.includes('搜索对话') ? { parentElement: {} } : query(sel);
  };
  f.instance.syncDom();
  assert.equal(f.roots.get('sidebar-bell')?.parent, f.header);
  assert.equal(f.roots.has('sidebar-focus'), false);
  f.instance.dispose();
});

test('Drawer canvas covers localized and test-ID-only sidebar layouts', () => {
  const drawers = readFileSync(new URL('./sidebar-drawers.js', import.meta.url), 'utf8');
  const canvas = drawers.match(/[^{}]+\{\s*background-color: var\(--agy-sb-canvas\) !important;/)?.[0] || '';
  for (const label of ['边栏', '邊欄']) assert.ok(canvas.includes('[aria-label="' + label + '"]'));
  for (const id of ['sidebar', 'sidebar-navigation-items', 'conversation-list-sidebar']) {
    assert.ok(canvas.includes('[data-testid="' + id + '"]'), id);
  }
});
