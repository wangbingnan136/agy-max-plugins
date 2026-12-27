import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { coreUrl } from '../scripts/core-path.mjs';
const clientSource = readFileSync(coreUrl('lib/native-client.js'), 'utf8');
const drawersSource = readFileSync(new URL('../plugins/workspace-nav/sidebar-drawers.js', import.meta.url), 'utf8');

function makeMiniDom() {
  const listenersByNode = new WeakMap();

  const matchesSingle = (el, rawSel) => {
    const s = rawSel.trim();
    if (!s) return false;
    let rest = s;
    const tagMatch = rest.match(/^[a-zA-Z0-9-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!el.className.split(/\s+/).includes(m[1])) return false;
    }
    for (const m of rest.matchAll(/\[([^\]=*^]+)(?:="([^"]*)")?\]/g)) {
      if (!el.hasAttribute(m[1])) return false;
      if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false;
    }
    return true;
  };

  const matches = (el, selList) =>
    String(selList || '')
      .split(',')
      .some(part => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length || !matchesSingle(el, tokens[tokens.length - 1])) return false;
        let cur = el.parentElement;
        for (let i = tokens.length - 2; i >= 0; i--) {
          let found = false;
          while (cur) {
            if (matchesSingle(cur, tokens[i])) {
              found = true;
              cur = cur.parentElement;
              break;
            }
            cur = cur.parentElement;
          }
          if (!found) return false;
        }
        return true;
      });

  const walk = (root, out = []) => {
    for (const ch of root.children || []) {
      out.push(ch);
      walk(ch, out);
    }
    return out;
  };

  const makeEl = (tag, doc) => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      className: '',
      _text: '',
      title: '',
      type: '',
      style: {},
      ownerDocument: doc,
      parentElement: null,
      parentNode: null,
      children: [],
      get firstChild() { return el.children[0] || null; },
      get firstElementChild() { return el.children[0] || null; },
      get textContent() {
        return el.children.length ? el._text + el.children.map(c => c.textContent).join('') : el._text;
      },
      set textContent(v) {
        el._text = String(v ?? '');
        el.children.length = 0;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'class') el.className = String(v);
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); if (k === 'class') el.className = ''; },
      appendChild(c) {
        if (c.parentElement) c.parentElement.removeChild(c);
        c.parentElement = c.parentNode = el;
        el.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (!ref) return el.appendChild(c);
        if (c.parentElement) c.parentElement.removeChild(c);
        const idx = el.children.indexOf(ref);
        c.parentElement = c.parentNode = el;
        if (idx < 0) el.children.push(c);
        else el.children.splice(idx, 0, c);
        return c;
      },
      removeChild(c) {
        const idx = el.children.indexOf(c);
        if (idx >= 0) el.children.splice(idx, 1);
        c.parentElement = c.parentNode = null;
        return c;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      matches(sel) { return matches(el, sel); },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) {
        for (const n of walk(el)) if (matches(n, sel)) return n;
        return null;
      },
      querySelectorAll(sel) {
        return walk(el).filter(n => matches(n, sel));
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      click() {
        const ev = {
          type: 'click',
          target: el,
          defaultPrevented: false,
          _stopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this._stopped = true; }
        };
        let cur = el;
        while (cur) {
          const set = listenersByNode.get(cur)?.get('click');
          if (set) for (const fn of [...set]) fn(ev);
          if (ev._stopped) break;
          cur = cur.parentElement;
        }
      }
    };
    listenersByNode.set(el, listeners);
    return el;
  };

  const doc = {
    documentElement: null,
    head: null,
    body: null,
    createElement(tag) { return makeEl(tag, doc); },
    createElementNS(_ns, tag) { return makeEl(tag, doc); },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); }
  };
  doc.documentElement = makeEl('html', doc);
  doc.head = makeEl('head', doc);
  doc.body = makeEl('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  return { doc, makeEl };
}

test('native-client setSidebarFoldState collapses and expands all projects including pinned workspaces and /btw children', () => {
  const nativeSidebarItems = args => {
    const out = [];
    out.push({ type: 'section-header', id: 'section-pinned', title: 'Pinned' });
    for (const cid of args.sortedPinnedIds || []) {
      out.push({ type: 'row', id: cid, cascadeId: cid, isIndented: false, groupId: 'pinned' });
    }
    for (const w of args.pinnedWorkspaces || []) {
      out.push({ type: 'header', id: `header-${w.id}`, label: w.label, isCollapsed: false });
      for (const it of w.items.slice(0, 5)) {
        out.push({ type: 'row', id: it.cascadeId, cascadeId: it.cascadeId, isIndented: true, groupId: w.id, folderId: w.id });
      }
      if (w.items.length > 5) {
        out.push({ type: 'show-more', id: `show-more-${w.id}`, label: `Show ${w.items.length - 5} More`, groupId: w.id, isIndented: true });
      }
    }
    out.push({ type: 'section-header', id: 'section-projects', title: 'Projects' });
    for (const g of args.groups || []) {
      if (g.nativeCollapsed) {
        out.push({ type: 'header', id: `header-${g.id}`, label: g.label, isCollapsed: true });
        continue;
      }
      out.push({ type: 'header', id: `header-${g.id}`, label: g.label });
      const trunc = args.onlyShowFirstFewConvos?.[g.id] ?? true;
      const slice = trunc ? g.items.slice(0, 6) : g.items;
      for (const it of slice) {
        out.push({ type: 'row', id: it.cascadeId, cascadeId: it.cascadeId, isIndented: true, groupId: g.id });
      }
      if (g.items.length > 6) {
        out.push({ type: 'show-more', id: `show-more-${g.id}`, label: trunc ? `See all (${g.items.length})` : 'See less', groupId: g.id, isIndented: true });
      }
    }
    return out;
  };

  const summaries = {
    a0: { annotations: { sideQuestionCascadeIds: ['sq-a0'] } },
    'sq-a0': { trajectoryType: 'SIDE_QUESTION', annotations: {} }
  };
  const rootEl = {
    __reactFiber$test: {
      tag: 10,
      memoizedProps: { value: { store: { getState: () => ({ trajectorySummaries: { summaries } }), dispatch: () => {} } } },
      return: null
    }
  };

  const context = vm.createContext({
    document: { querySelector: sel => (sel === '#root' ? { firstElementChild: rootEl } : null) },
    __agyNativeBindings: { names: { resolve: 'sjc', segment: 'Yyc', menu: 'lHc', sidebarItems: 'VWc' } },
    VWc: nativeSidebarItems
  });
  vm.runInContext(clientSource, context);
  vm.runInContext(readFileSync(new URL('../plugins/chat-flow/native-chat-flow-core.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../plugins/workspace-nav/native-sidebar-core.js', import.meta.url), 'utf8'), context);
  const adapter = context.__agyNativeAdapter;
  adapter.setBtwSubtree(true);
  adapter.setBtwTreeState({ btwMeta: { 'sq-a0': { parentId: 'a0', title: 'Child Chat' } } });
  adapter.setSidebarDrawers(true);

  const pinnedWorkspaces = [{ id: 'proj-pin', label: 'ccsandbox-dsh', items: Array.from({ length: 7 }, (_, i) => ({ cascadeId: `p${i}` })) }];
  const groups = [
    { id: 'proj-main', label: 'agy-max', items: Array.from({ length: 8 }, (_, i) => ({ cascadeId: `a${i}` })) },
    { id: 'proj-closed', label: 'nanfeng', nativeCollapsed: true, items: [{ cascadeId: 'nf0' }, { cascadeId: 'nf1' }] }
  ];
  const runItems = (extra = {}) => context.VWc({
    groups,
    pinnedWorkspaces,
    sortedPinnedIds: ['loose-1', 'loose-2'],
    groupBy: 'project',
    onlyShowFirstFewConvos: {},
    ...extra
  });

  // 1. Expand all shows all 7 pinnedWorkspace rows + all 8 group rows + 1 /btw child, with no show-more rows
  adapter.setSidebarFoldState({ collapsedProjectIds: [], expandAll: true });
  const expanded = runItems();
  assert.equal(expanded.some(x => x.type === 'show-more'), false);
  assert.equal(expanded.filter(x => x.type === 'row' && x.groupId === 'proj-pin').length, 7);
  assert.equal(expanded.filter(x => x.type === 'row' && x.groupId === 'proj-main').length, 9);
  assert.equal(expanded.filter(x => x.type === 'row' && x.groupId === 'proj-closed').length, 2);
  assert.equal(expanded.find(x => x.id === 'header-proj-closed').isCollapsed, false);

  const snap = adapter.sidebarDrawerSnapshot();
  assert.equal(snap.countsByProject['proj-pin'], 7);
  assert.equal(snap.countsByProject['proj-main'], 9);
  assert.equal(snap.loosePinnedCount, 2);

  // 2. Collapse all hides project rows and show-more rows while keeping loose pinned chats and marking headers collapsed
  adapter.setSidebarFoldState({ collapsedProjectIds: ['proj-pin', 'proj-main', 'proj-closed'], expandedProjectIds: [], expandAll: false });
  const collapsed = runItems();
  assert.deepEqual(
    Array.from(collapsed, x => x.id),
    ['section-pinned', 'loose-1', 'loose-2', 'header-proj-pin', 'section-projects', 'header-proj-main', 'header-proj-closed']
  );
  assert.equal(collapsed.find(x => x.id === 'header-proj-pin').isCollapsed, true);
  assert.equal(collapsed.find(x => x.id === 'header-proj-main').isCollapsed, true);

  // 3. archivedOnly view is never suppressed by collapsed project IDs
  const archivedView = runItems({ archivedOnly: true });
  assert.ok(archivedView.filter(x => x.type === 'row').length > 2);

  adapter.setBtwSubtree(false);
  adapter.setSidebarDrawers(false);
  assert.equal(context.VWc, nativeSidebarItems);
});

test('sidebar-drawers renders Scheme B cards, supports all 5 i18n languages, toggles global/single fold, and preserves virtualizer positioning', () => {
  // Regression guard: never override @tanstack/react-virtual inline position:absolute
  assert.equal(/\[data-agy-drawer-vrow\][^{]*\{\s*position:\s*relative\s*!important/.test(drawersSource), false);
  // Windows 2.37: both root and nested dark markers must override the light drawer palette.
  assert.ok(drawersSource.includes('html:is(.dark,.theme-dark,[data-theme="dark"],[data-agy-optics-mode="dark"])[${ROOT_ATTR}="1"]'));
  assert.ok(drawersSource.includes('html[${ROOT_ATTR}="1"] :is(.dark,.theme-dark,[data-theme="dark"]) {'));

  const { doc } = makeMiniDom();
  const prioPanel = doc.createElement('section');
  prioPanel.className = 'agy-priority-panel';
  const prioHead = doc.createElement('div');
  prioHead.className = 'agy-priority-head';
  const prioSpan = doc.createElement('span');
  prioSpan.textContent = '优先事项';
  prioHead.appendChild(prioSpan);
  prioPanel.appendChild(prioHead);
  doc.body.appendChild(prioPanel);

  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  doc.body.appendChild(sidebar);
  const virtualInner = doc.createElement('div');
  sidebar.appendChild(virtualInner);

  const addVRow = (y, inner) => {
    const wrap = doc.createElement('div');
    wrap.setAttribute('style', `position: absolute; top: 0px; transform: translateY(${y}px);`);
    wrap.style.transform = `translateY(${y}px)`;
    wrap.appendChild(inner);
    virtualInner.appendChild(wrap);
    return wrap;
  };

  // Section: Pinned
  const pinSec = doc.createElement('div');
  pinSec.setAttribute('data-testid', 'pinned-section-header');
  const pinH2 = doc.createElement('h2');
  pinH2.textContent = 'Pinned';
  pinSec.appendChild(pinH2);
  addVRow(0, pinSec);

  // 2 loose pinned chats
  const makeConvRow = (cid, secId, extraAttrs = {}) => {
    const r = doc.createElement('div');
    r.setAttribute('data-sidebar-row-id', cid);
    r.setAttribute('data-sidebar-section-id', secId);
    for (const [k, v] of Object.entries(extraAttrs)) r.setAttribute(k, v);
    const inner = doc.createElement('div');
    inner.setAttribute('data-testid', 'conversation-row-sidebar');
    inner.textContent = cid;
    r.appendChild(inner);
    return r;
  };
  const vPin1 = addVRow(28, makeConvRow('pin-1', 'pinned'));
  const vPin2 = addVRow(58, makeConvRow('pin-2', 'pinned'));

  // Section: Projects
  const projSec = doc.createElement('div');
  projSec.setAttribute('data-testid', 'section-header');
  projSec.setAttribute('data-title', 'Projects');
  const projH2 = doc.createElement('h2');
  projH2.textContent = 'Projects';
  const newProjBtn = doc.createElement('button');
  newProjBtn.setAttribute('aria-label', 'New Project');
  projSec.appendChild(projH2);
  projSec.appendChild(newProjBtn);
  addVRow(96, projSec);

  // Project 1: agy-max (open with parent + /btw child + real Antigravity [⋮, +] action bar)
  const hdrWrap1 = doc.createElement('div');
  hdrWrap1.setAttribute('data-sidebar-section-drop-id', 'proj-1');
  hdrWrap1.style.transform = 'translateY(126px)';
  const groupHdr1 = doc.createElement('div');
  groupHdr1.className = 'group/header';
  groupHdr1.setAttribute('data-testid', 'project-header-container');
  const hdrInner1 = doc.createElement('div');
  const hdrBtn1 = doc.createElement('button');
  hdrBtn1.setAttribute('data-testid', 'project-header');
  hdrBtn1.textContent = 'agy-max';
  hdrInner1.appendChild(hdrBtn1);
  const actBar1 = doc.createElement('div');
  actBar1.className = 'absolute right-1 flex items-center gap-1';
  const moreSlot1 = doc.createElement('span');
  const moreBtn1 = doc.createElement('button');
  moreBtn1.setAttribute('aria-label', '项目选项');
  moreBtn1.setAttribute('data-agy-original-aria-label', 'Project options');
  moreSlot1.appendChild(moreBtn1);
  const newSlot1 = doc.createElement('span');
  const newBtn1 = doc.createElement('button');
  newBtn1.setAttribute('aria-label', '在项目中新建会话');
  newBtn1.setAttribute('data-agy-original-aria-label', 'New Conversation in Project');
  newSlot1.appendChild(newBtn1);
  // Native Antigravity renders [⋮, +] in DOM order; sidebar-drawers must normalize slots to [new, more]
  actBar1.appendChild(moreSlot1);
  actBar1.appendChild(newSlot1);
  groupHdr1.appendChild(hdrInner1);
  groupHdr1.appendChild(actBar1);
  hdrWrap1.appendChild(groupHdr1);
  virtualInner.appendChild(hdrWrap1);

  const rParent = makeConvRow('c-parent', 'proj-1', { 'data-agy-btw-parent': '1', 'data-agy-btw-folded': '0' });
  const vParent = addVRow(158, rParent);
  const rChild = makeConvRow('c-child', 'proj-1', { 'data-agy-btw-child': '1' });
  const vChild = addVRow(188, rChild);

  // Project 2: remote-gpu-train (empty / closed)
  const hdrWrap2 = doc.createElement('div');
  hdrWrap2.setAttribute('data-sidebar-section-drop-id', 'proj-2');
  hdrWrap2.style.transform = 'translateY(224px)';
  const hdrBtn2 = doc.createElement('button');
  hdrBtn2.setAttribute('data-testid', 'project-header');
  hdrBtn2.textContent = 'remote-gpu-train';
  hdrWrap2.appendChild(hdrBtn2);
  virtualInner.appendChild(hdrWrap2);

  let curLang = 'zh-CN';
  let foldCalls = [];
  let btwFoldCalls = [];
  let adapterCollapsed = [];
  const storageMap = new Map();

  const adapter = {
    sidebarDrawerSnapshot: () => ({
      projectIds: ['proj-1', 'proj-2'],
      countsByProject: { 'proj-1': 8, 'proj-2': 2 },
      loosePinnedCount: 2,
      collapsedProjectIds: adapterCollapsed,
      forceExpandAll: false
    }),
    sidebarProjects: () => [
      { id: 'proj-1', projectId: 'proj-1', label: 'agy-max', conversationIds: ['c-parent'] },
      { id: 'proj-2', projectId: 'proj-2', label: 'remote-gpu-train', conversationIds: [] }
    ],
    conversationProjectId: cid => (cid === 'c-parent' ? 'proj-1' : ''),
    btwTreeSnapshot: () => ({ childrenByParent: { 'c-parent': ['c-child'] }, parentByChild: { 'c-child': 'c-parent' } }),
    setSidebarDrawers: () => {},
    setSidebarFoldState: state => {
      foldCalls.push(state);
      adapterCollapsed = state.collapsedProjectIds || [];
    }
  };

  const ctx = vm.createContext({ globalThis: {} });
  ctx.globalThis = ctx;
  vm.runInContext(drawersSource, ctx);

  const ctrl = ctx.__agyCreateSidebarDrawers({
    doc,
    win: { requestAnimationFrame: fn => { fn(); return 1; }, cancelAnimationFrame: () => {} },
    storage: {
      getItem: k => storageMap.get(k) || null,
      setItem: (k, v) => storageMap.set(k, String(v))
    },
    adapter,
    options: () => ({ language: curLang }),
    currentId: () => 'c-parent',
    chatTree: () => ({
      toggleParentFolded: (pid, folded) => { btwFoldCalls.push([pid, folded]); }
    })
  });

  ctrl.sync({ enabled: true });

  // Verify card & pocket framing roles
  assert.equal(doc.documentElement.getAttribute('data-agy-sidebar-drawers'), '1');
  assert.equal(vPin1.getAttribute('data-agy-drawer-vrow'), 'pin-head');
  assert.equal(vPin2.getAttribute('data-agy-drawer-vrow'), 'pin-tail');
  assert.equal(hdrWrap1.getAttribute('data-agy-drawer-vrow'), 'head');
  assert.equal(vParent.getAttribute('data-agy-drawer-vrow'), 'mid');
  assert.equal(vChild.getAttribute('data-agy-drawer-vrow'), 'tail');
  assert.equal(rParent.getAttribute('data-agy-pocket'), 'head');
  assert.equal(rChild.getAttribute('data-agy-pocket'), 'tail');
  assert.equal(hdrWrap2.getAttribute('data-agy-drawer-vrow'), 'closed');

  // Verify native [⋮, +] action bar is anchored inside card and reordered to [+ (new), ⋮ (more)]
  assert.equal(groupHdr1.getAttribute('data-agy-drawer-proj-wrap'), '1');
  assert.equal(actBar1.getAttribute('data-agy-drawer-action-bar'), '1');
  assert.equal(newBtn1.getAttribute('data-agy-drawer-act'), 'new');
  assert.equal(moreBtn1.getAttribute('data-agy-drawer-act'), 'more');
  assert.equal(newSlot1.getAttribute('data-agy-drawer-act-slot'), 'new');
  assert.equal(moreSlot1.getAttribute('data-agy-drawer-act-slot'), 'more');

  // Verify all 5 i18n languages and confirm project count badge is omitted so native action buttons never collide
  const expectedByLocale = [
    ['zh-CN', '优先事项', '置顶', '项目', '展开', '收起'],
    ['zh-TW', '優先事項', '置頂', '專案', '展開', '收起'],
    ['yue', '優先事項', '置頂', '項目', '展開', '收埋'],
    ['en', 'Priority', 'Pinned', 'Projects', 'Expand', 'Collapse'],
    ['ja', '優先事項', 'ピン留め', 'プロジェクト', '展開', '収納']
  ];

  for (const [lang, prioLbl, pinLbl, projLbl, expLbl, colLbl] of expectedByLocale) {
    curLang = lang;
    ctrl.decorate();
    assert.equal(prioSpan.getAttribute('data-agy-drawer-sec-title'), prioLbl, `priority title for ${lang}`);
    assert.equal(pinH2.getAttribute('data-agy-drawer-sec-title'), pinLbl, `pinned title for ${lang}`);
    assert.equal(projH2.getAttribute('data-agy-drawer-sec-title'), projLbl, `projects title for ${lang}`);
    assert.equal(projSec.querySelector('[data-testid="agy-sidebar-expand-all"]').textContent, expLbl, `expand btn for ${lang}`);
    assert.equal(projSec.querySelector('[data-testid="agy-sidebar-collapse-all"]').textContent, colLbl, `collapse btn for ${lang}`);
    assert.equal(hdrBtn1.querySelector('[data-testid="agy-project-drawer-count"]'), null);
    assert.equal(hdrBtn2.querySelector('[data-testid="agy-project-drawer-count"]'), null);
  }

  // Test global Collapse All button click
  curLang = 'zh-CN';
  ctrl.decorate();
  projSec.querySelector('[data-testid="agy-sidebar-collapse-all"]').click();
  assert.deepEqual(Array.from(adapterCollapsed).sort(), ['proj-1', 'proj-2']);
  assert.deepEqual(btwFoldCalls.at(-1), ['c-parent', true]);
  assert.equal(hdrWrap1.getAttribute('data-agy-drawer-vrow'), 'closed');
  // Active conversation's collapsed project gets active highlight
  assert.equal(hdrWrap1.getAttribute('data-agy-drawer-active-proj'), '1');

  // Test clicking single closed drawer header opens just proj-1
  hdrBtn1.click();
  assert.deepEqual(Array.from(adapterCollapsed), ['proj-2']);
  assert.equal(hdrWrap1.getAttribute('data-agy-drawer-vrow'), 'head');

  // Test global Expand All button click
  projSec.querySelector('[data-testid="agy-sidebar-expand-all"]').click();
  assert.deepEqual(Array.from(adapterCollapsed), []);
  assert.equal(foldCalls.at(-1).expandAll, true);
  assert.deepEqual(btwFoldCalls.at(-1), ['c-parent', false]);

  // Verify light mode derives from host native theme CSS variables (Issue #120 warm beige light theme compatibility)
  const lightBlock = drawersSource.match(/html\[\$\{ROOT_ATTR\}="1"\]\s*\{([\s\S]*?)\}/)?.[1] || '';
  assert.match(lightBlock, /--agy-sb-canvas:\s*var\(--sidebar,/);
  assert.match(lightBlock, /--agy-drawer-bg:\s*color-mix\(in srgb,\s*var\(--card,/);
  assert.match(lightBlock, /--agy-drawer-border:\s*var\(--border,/);
  assert.match(lightBlock, /--agy-proj-fg:\s*var\(--foreground,/);
  assert.match(lightBlock, /--agy-folder-open:\s*var\(--primary,/);
  assert.match(lightBlock, /--agy-row-sel-fg:\s*var\(--primary,/);

  // Clean teardown
  ctrl.dispose();
  assert.equal(doc.documentElement.getAttribute('data-agy-sidebar-drawers'), null);
  assert.equal(actBar1.getAttribute('data-agy-drawer-action-bar'), null);
  assert.equal(newBtn1.getAttribute('data-agy-drawer-act'), null);
  assert.equal(moreBtn1.getAttribute('data-agy-drawer-act'), null);
  assert.equal(newSlot1.getAttribute('data-agy-drawer-act-slot'), null);
  assert.equal(moreSlot1.getAttribute('data-agy-drawer-act-slot'), null);
  assert.equal(projSec.querySelector('[data-testid="agy-sidebar-fold-toggle"]'), null);
  assert.equal(pinH2.getAttribute('data-agy-drawer-sec-title'), null);
});

test('sidebar-drawers never disguises status-idle section as Projects even when it hosts Create New Project button', () => {
  const { doc } = makeMiniDom();
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  doc.body.appendChild(sidebar);
  const virtualInner = doc.createElement('div');
  sidebar.appendChild(virtualInner);

  const statusWrap = doc.createElement('div');
  statusWrap.setAttribute('data-index', '0');
  statusWrap.setAttribute('data-sidebar-section-drop-id', 'status-idle');
  statusWrap.style.transform = 'translateY(0px)';
  const statusSec = doc.createElement('div');
  statusSec.setAttribute('data-testid', 'section-header');
  statusSec.setAttribute('data-section-id', 'status-idle');
  statusSec.setAttribute('data-title', 'Idle');
  const statusH2 = doc.createElement('h2');
  statusH2.textContent = '空闲';
  const addProjBtn = doc.createElement('button');
  addProjBtn.setAttribute('aria-label', 'Create New Project');
  statusSec.appendChild(statusH2);
  statusSec.appendChild(addProjBtn);
  statusWrap.appendChild(statusSec);
  virtualInner.appendChild(statusWrap);

  const ctx = vm.createContext({ globalThis: {} });
  ctx.globalThis = ctx;
  vm.runInContext(drawersSource, ctx);
  const ctrl = ctx.__agyCreateSidebarDrawers({
    doc,
    win: { requestAnimationFrame: fn => { fn(); return 1; }, cancelAnimationFrame: () => {} },
    storage: { getItem: () => null, setItem: () => {} },
    options: () => ({ language: 'zh-CN' }),
    currentId: () => '',
    chatTree: () => null,
    adapter: {
      sidebarDrawerSnapshot: () => ({ projectIds: ['status-idle'], countsByProject: { 'status-idle': 1 }, collapsedProjectIds: [], expandedProjectIds: [], forceExpandAll: false }),
      setSidebarDrawers() {},
      setSidebarFoldState() {}
    }
  });
  ctrl.sync({ enabled: true });
  assert.equal(statusH2.getAttribute('data-agy-drawer-sec-title'), null, 'status-idle section must NOT be renamed to 项目');
  assert.equal(statusSec.querySelector('[data-testid="agy-sidebar-fold-toggle"]'), null);
  ctrl.dispose();
});

test('sidebar-drawers never turns the entire unwrapped list into a horizontal section header', () => {
  const { doc } = makeMiniDom();
  const list = doc.createElement('div');
  list.setAttribute('data-testid', 'conversation-list-sidebar');
  doc.body.appendChild(list);
  const pinned = doc.createElement('div');
  pinned.setAttribute('data-testid', 'pinned-section-header');
  const title = doc.createElement('h2');
  title.textContent = 'Pinned';
  pinned.appendChild(title);
  list.appendChild(pinned);
  const row = doc.createElement('div');
  row.setAttribute('data-sidebar-row-id', 'test__pinned');
  list.appendChild(row);

  const ctx = vm.createContext({});
  vm.runInContext(drawersSource, ctx);
  const ctrl = ctx.__agyCreateSidebarDrawers({ doc, options: () => ({}), adapter: {} });
  ctrl.sync({ enabled: true });
  assert.equal(list.getAttribute('data-agy-drawer-sec-row'), null);
  assert.equal(pinned.getAttribute('data-agy-drawer-sec-row'), '1');
  ctrl.dispose();
  assert.equal(pinned.getAttribute('data-agy-drawer-sec-row'), null);
});

test('sidebar-drawers + native-sidebar-core use Antigravity native sidebar_collapsed_sections as single source of truth', () => {
  const persisted = new Map([
    ['sidebar_collapsed_sections', JSON.stringify(['proj-closed', 'convgroup:custom'])]
  ]);
  const storageService = {
    get: k => persisted.get(k),
    store: (k, v) => { persisted.set(k, v); },
    onDidChange: () => () => {}
  };
  const nativeSidebarItems = args => {
    const collapsed = new Set(JSON.parse(persisted.get('sidebar_collapsed_sections') || '[]'));
    const out = [{ type: 'section-header', id: 'section-projects', title: 'Projects' }];
    for (const g of args.groups || []) {
      const isCollapsed = collapsed.has(g.id);
      out.push({ type: 'header', id: `header-${g.id}`, label: g.label, isCollapsed });
      if (isCollapsed) continue;
      const trunc = args.onlyShowFirstFewConvos?.[g.id] ?? true;
      const slice = trunc ? g.items.slice(0, 5) : g.items;
      for (const it of slice) out.push({ type: 'row', id: it.cascadeId, cascadeId: it.cascadeId, isIndented: true, groupId: g.id });
      if (g.items.length > 5) out.push({ type: 'show-more', id: `show-more-${g.id}`, groupId: g.id, isIndented: true });
    }
    return out;
  };
  const rootEl = {
    __reactFiber$native: {
      tag: 10,
      memoizedProps: { value: { core: { storageService } } },
      return: null
    }
  };
  const { doc } = makeMiniDom();
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  doc.body.appendChild(sidebar);
  const vInner = doc.createElement('div');
  sidebar.appendChild(vInner);

  const projSec = doc.createElement('div');
  projSec.setAttribute('data-testid', 'section-header');
  projSec.setAttribute('data-title', 'Projects');
  const h2 = doc.createElement('h2');
  h2.textContent = 'Projects';
  projSec.appendChild(h2);
  vInner.appendChild(projSec);

  const vOpen = doc.createElement('div');
  vOpen.setAttribute('data-sidebar-section-drop-id', 'proj-open');
  const btnOpen = doc.createElement('button');
  btnOpen.setAttribute('data-testid', 'project-header');
  btnOpen.setAttribute('aria-expanded', 'true');
  btnOpen.textContent = 'OpenProj';
  vOpen.appendChild(btnOpen);
  vInner.appendChild(vOpen);

  const vClosed = doc.createElement('div');
  vClosed.setAttribute('data-sidebar-section-drop-id', 'proj-closed');
  vClosed.setAttribute('data-sidebar-section-collapsed', 'true');
  const btnClosed = doc.createElement('button');
  btnClosed.setAttribute('data-testid', 'project-header');
  btnClosed.setAttribute('aria-expanded', 'false');
  btnClosed.textContent = 'ClosedProj';
  vClosed.appendChild(btnClosed);
  vInner.appendChild(vClosed);

  const ctx = vm.createContext({
    document: {
      ...doc,
      querySelector: sel => (sel === '#root' ? { firstElementChild: rootEl } : doc.querySelector(sel)),
      querySelectorAll: sel => doc.querySelectorAll(sel)
    },
    __agyNativeBindings: { names: { resolve: 'sjc', segment: 'Yyc', menu: 'lHc', sidebarItems: 'VWc' } },
    VWc: nativeSidebarItems
  });
  ctx.globalThis = ctx;
  vm.runInContext(clientSource, ctx);
  vm.runInContext(readFileSync(new URL('../plugins/workspace-nav/native-sidebar-core.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(drawersSource, ctx);
  const adapter = ctx.__agyNativeAdapter;
  assert.equal(adapter.hasNativeSidebarCollapse(), true);

  const groups = [
    { id: 'proj-open', label: 'OpenProj', items: Array.from({ length: 7 }, (_, i) => ({ cascadeId: `o${i}` })) },
    { id: 'proj-closed', label: 'ClosedProj', items: [{ cascadeId: 'c0' }] }
  ];
  const runItems = () => ctx.VWc({ groups, groupBy: 'project', onlyShowFirstFewConvos: {} });

  const ctrl = ctx.__agyCreateSidebarDrawers({
    doc,
    win: { requestAnimationFrame: fn => { fn(); return 1; }, cancelAnimationFrame: () => {} },
    storage: { getItem: () => null, setItem: () => {} },
    adapter,
    options: () => ({ language: 'zh-CN' }),
    currentId: () => ''
  });
  ctrl.sync({ enabled: true });

  // 1. Clicking project-header button itself must pass through untouched to Antigravity native onClick
  let nativeClicks = 0;
  btnClosed.addEventListener('click', ev => {
    if (!ev.defaultPrevented) nativeClicks += 1;
  });
  btnClosed.click();
  assert.equal(nativeClicks, 1, 'native project-header click is never hijacked');

  // 2. Clicking chevron toggles sidebar_collapsed_sections natively
  const chevClosed = btnClosed.querySelector('[data-testid="agy-project-drawer-chevron"]');
  chevClosed.click();
  assert.deepEqual(JSON.parse(persisted.get('sidebar_collapsed_sections')), ['convgroup:custom']);

  // Custom conversation groups can also appear in the sidebar snapshot.
  ctx.VWc({ groups: [...groups, { id: 'convgroup:custom', items: [] }, { id: 'convgroup:other', items: [] }], groupBy: 'project' });
  // 3. Collapse All writes all project IDs while preserving non-project convgroup IDs
  projSec.querySelector('[data-testid="agy-sidebar-collapse-all"]').click();
  assert.deepEqual(JSON.parse(persisted.get('sidebar_collapsed_sections')).sort(), ['convgroup:custom', 'proj-closed', 'proj-open']);

  // 4. Expand All clears project IDs, preserves convgroup:custom, and removes show-more on open projects
  projSec.querySelector('[data-testid="agy-sidebar-expand-all"]').click();
  assert.deepEqual(JSON.parse(persisted.get('sidebar_collapsed_sections')), ['convgroup:custom']);
  const expanded = runItems();
  assert.equal(expanded.filter(x => x.type === 'row' && x.groupId === 'proj-open').length, 7);
  assert.equal(expanded.some(x => x.type === 'show-more'), false);

  // Rows outside the virtual viewport must not make an open project look closed.
  ctrl.decorate();
  assert.equal(btnOpen.getAttribute('data-agy-drawer-closed'), '0');
  const chevOpen = btnOpen.querySelector('[data-testid="agy-project-drawer-chevron"]');
  chevOpen.click();
  assert.deepEqual(JSON.parse(persisted.get('sidebar_collapsed_sections')), ['convgroup:custom', 'proj-open']);
  chevOpen.click();
  assert.deepEqual(JSON.parse(persisted.get('sidebar_collapsed_sections')), ['convgroup:custom']);
  ctrl.expandAllProjects();

  // 5. Even while expandAll is active, natively collapsing one project is never overridden back open
  adapter.toggleNativeProjectCollapsed('proj-open', true);
  const afterSingleCollapse = runItems();
  assert.equal(afterSingleCollapse.find(x => x.id === 'header-proj-open').isCollapsed, true);
  assert.equal(afterSingleCollapse.filter(x => x.type === 'row' && x.groupId === 'proj-open').length, 0);

  // A failed read must never discard other collapsed groups.
  const originalGet = storageService.get;
  const before = persisted.get('sidebar_collapsed_sections');
  storageService.get = () => { throw new Error('temporarily unavailable'); };
  assert.equal(adapter.toggleNativeProjectCollapsed('another', true), false);
  assert.equal(persisted.get('sidebar_collapsed_sections'), before);
  storageService.get = originalGet;
  persisted.set('sidebar_collapsed_sections', '{invalid');
  assert.equal(adapter.setNativeCollapsedProjects(['proj-open']), false);
  assert.equal(persisted.get('sidebar_collapsed_sections'), '{invalid');
  persisted.set('sidebar_collapsed_sections', before);
  storageService.store = () => { throw new Error('failed write'); };
  ctrl.collapseAllProjects();
  assert.equal(adapter.sidebarDrawerSnapshot().forceExpandAll, true);
  assert.equal(persisted.get('sidebar_collapsed_sections'), before);

  ctrl.dispose();
  adapter.dispose();
});

test('sidebar-drawers enforces single active instance per document, removes listeners cleanly, and heals stale DOM when disabled', () => {
  const { doc } = makeMiniDom();
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  doc.body.appendChild(sidebar);
  const vInner = doc.createElement('div');
  sidebar.appendChild(vInner);

  const pinSec = doc.createElement('div');
  pinSec.setAttribute('data-testid', 'pinned-section-header');
  const pinH2 = doc.createElement('h2');
  pinH2.textContent = 'Pinned';
  pinSec.appendChild(pinH2);
  vInner.appendChild(pinSec);

  const vProj = doc.createElement('div');
  vProj.setAttribute('data-sidebar-section-drop-id', 'proj-1');
  const hdrBtn = doc.createElement('button');
  hdrBtn.setAttribute('data-testid', 'project-header');
  hdrBtn.textContent = 'agy-max';
  let removedClicks = 0;
  hdrBtn.removeEventListener = type => { if (type === 'click') removedClicks += 1; };
  vProj.appendChild(hdrBtn);
  vInner.appendChild(vProj);

  const ctx = vm.createContext({ globalThis: {} });
  ctx.globalThis = ctx;
  vm.runInContext(drawersSource, ctx);

  const adapter = {
    sidebarDrawerSnapshot: () => ({ projectIds: ['proj-1'], countsByProject: { 'proj-1': 2 }, loosePinnedCount: 4 }),
    setSidebarDrawers() {},
    setSidebarFoldState() {}
  };
  const makeCtrl = () => ctx.__agyCreateSidebarDrawers({
    doc,
    win: { requestAnimationFrame: fn => { fn(); return 1; }, cancelAnimationFrame: () => {} },
    storage: { getItem: () => null, setItem: () => {} },
    adapter,
    options: () => ({ language: 'zh-CN' }),
    currentId: () => ''
  });

  // 1. Rogue/duplicate instance automatically disposes the previous one on the same document
  const c1 = makeCtrl();
  c1.sync({ enabled: true });
  assert.equal(doc.querySelectorAll('style[data-agy-sidebar-drawers-style]').length, 1);
  assert.equal(doc.querySelector('[data-testid="agy-pinned-drawer-count"]')?.textContent, '4 项');

  const c2 = makeCtrl();
  assert.equal(doc.querySelectorAll('style[data-agy-sidebar-drawers-style]').length, 0, 'new instance disposes old instance style');
  assert.equal(doc.querySelector('[data-testid="agy-pinned-drawer-count"]'), null, 'old 4 项 badge removed');
  assert.equal(removedClicks, 1, 'old header click listener explicitly removed');

  // 2. Calling sync({ enabled: false }) on a never-enabled controller still heals orphaned drawer DOM/styles
  const strayStyle = doc.createElement('style');
  strayStyle.setAttribute('data-agy-sidebar-drawers-style', '1');
  doc.head.appendChild(strayStyle);
  const strayBadge = doc.createElement('span');
  strayBadge.setAttribute('data-agy-powertools-root', 'sidebar-drawers');
  strayBadge.setAttribute('data-testid', 'agy-pinned-drawer-count');
  strayBadge.textContent = '4 项';
  pinSec.appendChild(strayBadge);

  c2.sync({ enabled: false });
  assert.equal(doc.querySelectorAll('style[data-agy-sidebar-drawers-style]').length, 0);
  assert.equal(doc.querySelector('[data-testid="agy-pinned-drawer-count"]'), null);
  c2.sync({ enabled: true });
  c1.dispose();
  assert.equal(doc.querySelectorAll('style[data-agy-sidebar-drawers-style]').length, 1, 'late teardown preserves the replacement');
  assert.equal(doc.querySelector('[data-testid="agy-pinned-drawer-count"]')?.textContent, '4 项');
  vProj.remove();
  c2.decorate();
  assert.equal(removedClicks, 2, 'virtualized headers are released on removal');
  c2.dispose();
});

test('sidebar-uniform keeps the replacement active through late cleanup and removes orphan styles', () => {
  const { doc } = makeMiniDom();
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../plugins/workspace-nav/sidebar-uniform.js', import.meta.url), 'utf8'), ctx);
  const first = ctx.__agyCreateSidebarUniform({ document: doc });
  first.sync({ enabled: true });
  const next = ctx.__agyCreateSidebarUniform({ document: doc });
  next.sync({ enabled: true });
  first.dispose();
  assert.equal(doc.querySelectorAll('style[data-agy-sidebar-uniform-style]').length, 1);
  assert.equal(doc.documentElement.getAttribute('data-agy-sidebar-uniform'), '1');
  next.dispose();
  const stale = doc.createElement('style');
  stale.setAttribute('data-agy-sidebar-uniform-style', '1');
  doc.head.appendChild(stale);
  const disabled = ctx.__agyCreateSidebarUniform({ document: doc });
  disabled.sync({ enabled: false });
  assert.equal(doc.querySelector('style[data-agy-sidebar-uniform-style]'), null);
  disabled.dispose();
});
