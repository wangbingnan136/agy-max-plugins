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

test('Priority mounts sidebar panel across native localized sidebar aria-labels (e.g. zh-CN 边栏 and unknown locales)', () => {
  const source = readFileSync(new URL('./priority-window.js', import.meta.url), 'utf8');
  const runCase = (sidebarLabel, allowAriaMatch) => {
    const makeEl = (tag, attrs = {}) => {
      const map = new Map(Object.entries(attrs));
      const el = {
        tagName: tag.toUpperCase(),
        parentElement: null,
        children: [],
        nextSibling: null,
        dataset: {},
        getAttribute: k => map.get(k) ?? null,
        setAttribute: (k, v) => map.set(k, String(v)),
        matches: sel => sel.split(',').some(part => {
          const s = part.trim();
          if (s === '[role="navigation"]') return map.get('role') === 'navigation';
          if (s === 'aside') return el.tagName === 'ASIDE';
          if (s === '[data-testid="sidebar-navigation-items"]') return map.get('data-testid') === 'sidebar-navigation-items';
          if (s === '[data-testid="sidebar-search-button"]') return map.get('data-testid') === 'sidebar-search-button';
          return false;
        }),
        closest(sel) {
          let cur = el;
          while (cur) {
            if (cur.matches(sel)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        querySelector: sel => (sel.includes('sidebar-navigation-items') ? navItems : null),
        appendChild() {},
        remove() {}
      };
      return el;
    };
    const sidebar = makeEl('div', { role: 'navigation', 'aria-label': sidebarLabel });
    const navWrap = makeEl('div');
    navWrap.parentElement = sidebar;
    const navItems = makeEl('div', { 'data-testid': 'sidebar-navigation-items' });
    navItems.parentElement = navWrap;
    const headerBar = makeEl('div');
    const searchBtn = makeEl('button', { 'data-testid': 'sidebar-search-button', 'aria-label': '搜索对话' });
    searchBtn.parentElement = headerBar;
    const roots = new Map();
    const doc = {
      head: { appendChild() {} },
      createElement: tag => makeEl(tag),
      addEventListener() {},
      hasFocus: () => true,
      title: 'Antigravity',
      querySelector(sel) {
        if (allowAriaMatch && sel.includes(`[aria-label="${sidebarLabel}"]`)) return sidebar;
        if (sel.includes('sidebar-navigation-items')) return navItems;
        if (sel.includes('sidebar-search-button')) return searchBtn;
        return null;
      }
    };
    const ctx = vm.createContext({
      document: doc,
      window: { addEventListener() {} },
      location: { pathname: '/c/test' },
      getComputedStyle: () => ({ display: 'flex' }),
      AbortController,
      MutationObserver: class { observe() {} disconnect() {} },
      __agyInitialPriorityState: { open: true, entries: [] },
      __agyModuleBus: { onHook: () => () => {} }
    });
    vm.runInContext(source, ctx);
    const inst = ctx.__agyCreateWorkspacePriority({
      R: { useEffect() {} },
      h: (t, p, ...c) => ({ t, p, c }),
      adapter: { conversationDirectory: () => ({ byId: {}, running: [], unread: [] }), executionState: () => null },
      request: () => Promise.resolve(null),
      uiText: zh => zh,
      t: zh => zh,
      options: () => ({ enabled: true, sidebarFocusBell: true, priorityWindow: '24h', priorityMaxItems: 10, priorityVisibleRows: 5, taskbarBadge: false, upgradeGuard: false }),
      currentId: () => '',
      isExecActive: () => false,
      useRevision() {},
      renderRoot: (key, parent) => roots.set(key, parent),
      dropRoot: key => roots.delete(key),
      emit() {},
      mount() {}
    });
    inst.syncDom();
    assert.equal(roots.has('sidebar-bell'), true, `expected sidebar-bell for ${sidebarLabel}`);
    assert.equal(roots.has('sidebar-focus'), true, `expected sidebar-focus for ${sidebarLabel}`);
    assert.equal(roots.get('sidebar-focus'), navWrap);
    inst.dispose();
  };
  runCase('边栏', true);
  runCase('サイドバー', false);
});
