import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createSettingsStore, registerPluginSettings } from '@agy-max/core-src/lib/settings.mjs';
import { PLUGIN_SETTINGS as OPTICS_SETTINGS } from './settings.mjs';
import { PLUGIN_SETTINGS as CHAT_FLOW_SETTINGS } from '../chat-flow/settings.mjs';
import { PLUGIN_SETTINGS as I18N_SETTINGS } from '../i18n/settings.mjs';

const source = readFileSync(new URL('./optics-panels.js', import.meta.url), 'utf8');

function createHarness(initialOptions = {}) {
  let opts = {
    enabled: true,
    language: 'zh-CN',
    themePalette: 'native',
    userBubbleTint: false,
    userBubblePreset: 'accent',
    userBubbleColor: '#2F75C3',
    wallpaperSwatch: 0,
    wallpaperOpacity: 78,
    wallpaperBlur: 0,
    wallpaperFit: 'auto',
    wallpaperPosY: 50,
    motionLevel: 'off',
    ...initialOptions
  };
  const changes = [];
  const registrations = {};
  let hookIdx = 0, refIdx = 0;
  const stateSlots = [], refSlots = [], effects = [];
  const R = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const flat = [];
      for (const child of children) Array.isArray(child) ? flat.push(...child) : flat.push(child);
      return { type, props: props || {}, children: flat };
    },
    useState(init) {
      const i = hookIdx++;
      if (!(i in stateSlots)) stateSlots[i] = typeof init === 'function' ? init() : init;
      return [stateSlots[i], next => { stateSlots[i] = typeof next === 'function' ? next(stateSlots[i]) : next; }];
    },
    useRef(init) {
      const i = refIdx++;
      if (!(i in refSlots)) refSlots[i] = { current: init };
      return refSlots[i];
    },
    useEffect(fn) { effects.push(fn); }
  };
  const h = R.createElement;
  const env = {
    options: () => opts,
    async change(patch) { changes.push(patch); opts = { ...opts, ...patch }; return opts; },
    async request() { return {}; }
  };
  const documentElement = {
    attrs: new Map(),
    style: {
      values: new Map(),
      setProperty(k, v) { this.values.set(k, v); },
      removeProperty(k) { this.values.delete(k); }
    },
    setAttribute(k, v) { this.attrs.set(k, v); },
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    removeAttribute(k) { this.attrs.delete(k); },
    toggleAttribute(k, on) { if (on) this.attrs.set(k, ''); else this.attrs.delete(k); }
  };
  const doc = {
    head: { append() {} },
    body: { append() {} },
    documentElement,
    createElement() { return { dataset: {}, style: {}, setAttribute() {}, appendChild() {}, remove() {} }; },
    querySelector() { return null; }
  };
  const context = vm.createContext({
    React: R,
    document: doc,
    __agyToZhTw: s => s,
    __agyOpticsScenePresets: Object.freeze({
      native: Object.freeze({ themePalette: 'native', motionLevel: 'off' }),
      ultra: Object.freeze({ themePalette: 'obsidian', motionLevel: 'ultra', contextStyle: 'vial' }),
      focus: Object.freeze({ themePalette: 'warm', motionLevel: 'subtle' }),
      eco: Object.freeze({ motionLevel: 'off', ambientIntensity: 0 })
    }),
    __agyModuleBus: {
      registerSettingsGroup(id, spec) { registrations.settings = { id, spec }; },
      registerController(id, spec) { registrations.controller = { id, spec }; },
      registerService(id, name, api) { registrations.service = { id, name, api }; }
    }
  });
  vm.runInContext(source, context);
  const panels = context.__agyCreateOpticsPanels;

  const settingsCtx = {
    R, h, env, t: v => v, text: (zh, en) => (opts.language === 'en' ? en : zh),
    options: opts,
    settingsSection: (title, children) => h('section', { 'data-title': title }, children),
    Select: ({ value, onChange, label, items = [], testId }) => h('div', { 'data-testid': testId, 'data-value': value },
      ...items.map(([k, name]) => h('button', { key: k, type: 'button', 'data-testid': testId ? `${testId}-${k}` : undefined, onClick: () => onChange(k) }, name))),
    TP: ({ children, ...rest }) => h('div', rest, children),
    UP: ({ label, description, rightElement, ...rest }) => h('div', rest, label, description, rightElement),
    toggle: (key, label, description) => h('div', { 'data-testid': `agy-setting-row-${key}` }, label, description,
      h('input', { 'data-testid': `agy-setting-${key}`, checked: Boolean(opts[key]), onCheckedChange: value => { void env.change({ [key]: value }); } }))
  };
  const expand = node => {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
    return { ...node, children: (node.children || []).map(expand) };
  };
  const render = fn => { hookIdx = 0; refIdx = 0; effects.length = 0; return expand(fn()); };
  const findByTestId = (node, id) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const hit = findByTestId(c, id); if (hit) return hit; } return null; }
    if (node.props?.['data-testid'] === id) return node;
    return findByTestId(node.children || [], id);
  };
  const makePanels = () => panels({
    R, h, env, t: settingsCtx.t, text: settingsCtx.text, section: settingsCtx.settingsSection,
    Select: settingsCtx.Select, TP: settingsCtx.TP, UP: settingsCtx.UP, toggle: settingsCtx.toggle,
    presets: context.__agyOpticsScenePresets
  });
  return { R, h, env, doc, documentElement, context, registrations, settingsCtx, panels, makePanels, render, findByTestId, changes, getOptions: () => opts };
}

test('optics plugin registers the settings drawer and renders theme and optics controls', () => {
  const harness = createHarness();
  assert.equal(harness.registrations.settings?.id, 'optics');
  const settings = harness.registrations.settings.spec;
  assert.equal(settings.groups[0].id, 'main');
  const tree = harness.render(() => settings.groups[0].render({}, harness.settingsCtx));
  for (const key of ['native', 'obsidian', 'warm', 'terracotta', 'porcelain', 'lilac', 'deepnight', 'custom']) {
    assert.ok(harness.findByTestId(tree, `agy-theme-${key}`), `Missing theme card ${key}`);
  }
  for (const removed of ['aurora', 'kanagawa', 'everforest', 'vesper', 'snowfall', 'frostmist', 'alpinesnow', 'winternight']) {
    assert.equal(harness.findByTestId(tree, `agy-theme-${removed}`), null, `Removed theme card ${removed} must not render`);
  }
  harness.findByTestId(tree, 'agy-theme-obsidian').props.onClick();
  assert.equal(harness.getOptions().themePalette, 'obsidian');
  assert.equal(harness.getOptions().lightThemePreset, 'crystal');
  assert.equal(harness.getOptions().composerRestyle, true);
  harness.findByTestId(tree, 'agy-theme-warm').props.onClick();
  assert.equal(harness.getOptions().themePalette, 'warm');
  assert.equal(harness.getOptions().lightThemePreset, 'alabaster');
  assert.equal(harness.getOptions().composerRestyle, true);
  harness.findByTestId(tree, 'agy-theme-terracotta').props.onClick();
  assert.equal(harness.getOptions().themePalette, 'terracotta');
  assert.equal(harness.getOptions().composerRestyle, true);
  assert.ok(harness.findByTestId(tree, 'agy-custom-wallpaper-panel'));

  const panels = harness.makePanels();
  const opticsTree = harness.render(() => panels.OpticsSettingsSection());
  for (const key of ['lightThemePreset', 'accentTone', 'cornerStyle', 'codeFont', 'codeLigatures', 'fontSmoothing',
    'ambientIntensity', 'composerRestyle', 'placeholderStyle', 'logoInk', 'sidebarCompact', 'sidebarNavFold',
    'sidebarTitleMarquee', 'contextStyle', 'motionLevel', 'targetFps', 'smoothCaret', 'scrollBottomMotion',
    'streamInk', 'convAura', 'prismRim', 'composerBeamGlow', 'homeRipple', 'mascotMode']) {
    assert.ok(harness.findByTestId(opticsTree, `agy-setting-row-${key}`), `Missing optics row ${key}`);
  }
  harness.findByTestId(opticsTree, 'agy-setting-targetFps-180').props.onClick();
  assert.equal(harness.getOptions().targetFps, 180);
});

test('scene presets are plugin-owned and apply their patch', () => {
  const harness = createHarness();
  const presets = harness.context.__agyOpticsScenePresets;
  assert.equal(Object.isFrozen(presets), true);
  assert.equal(Object.isFrozen(presets.ultra), true);
  const panels = harness.makePanels();
  const tree = harness.render(() => panels.ScenePresetBar());
  harness.findByTestId(tree, 'agy-scene-preset-ultra').props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(harness.changes.at(-1))), JSON.parse(JSON.stringify(presets.ultra)));
});

test('optics controller owns optics lifecycle, bubble tint and the context-vial service', () => {
  const harness = createHarness();
  const events = [];
  harness.context.__agyCreateOptics = env => ({
    sync: (opts, exec) => events.push(['sync', opts.contextStyle, exec?.status]),
    dispose: () => events.push(['dispose']),
    mountPopoverVial: () => ({ unmount() {} })
  });
  const controller = harness.registrations.controller.spec.create({
    document: harness.doc,
    options: harness.env.options,
    change: harness.env.change,
    request: async () => ({ ok: true }),
    adapter: { getComposerText: () => 'draft', setComposerText() {} },
    notify() {},
    uiText: (zh, en) => en
  });
  harness.env.change({ userBubbleTint: true, userBubblePreset: 'ocean' });
  controller.syncOptions();
  assert.equal(harness.documentElement.getAttribute('data-agy-user-bubble'), '');
  assert.equal(harness.documentElement.style.values.get('--agy-bubble-tint'), '#2F6FB8');
  assert.equal(events[0][1], 'ring'); // React owns the trigger; the engine keeps ring internals.
  controller.syncExecution({ conversationId: 'c1', status: 2 });
  assert.equal(events.at(-1)[2], 2);

  const service = harness.registrations.service;
  assert.equal(service.name, 'context-vial');
  const props = service.api.props({
    conversationId: 'c1',
    contextWindow: {
      usedTokens: 65000, maxTokens: 200000, usedPercent: 32.5,
      categories: [
        { key: 'group-0', label: 'System Prompt', tokens: 5000 },
        { key: 'group-1', label: 'Rules', tokens: 800 },
        { key: 'group-3', label: 'Chat Messages', tokens: 40000 },
        { key: 'group-5', label: 'MCP Tools', tokens: 3000 },
        { key: 'free', label: '剩余空间', tokens: 135000, tone: 'free' }
      ]
    },
    telemetry: { latestTps: 45, avgTtftMs: 320 }
  }, { closest: () => null });
  assert.equal(props.systemTokens, 5800);
  assert.equal(props.messageTokens, 40000);
  assert.equal(props.toolTokens, 3000);
  assert.equal(props.streaming, true);

  controller.dispose();
  assert.equal(harness.documentElement.getAttribute('data-agy-user-bubble'), null);
  assert.equal(harness.documentElement.style.values.has('--agy-bubble-tint'), false);
  assert.equal(events.at(-1)[0], 'dispose');
});

test('real scene presets ship frozen with prism-optics.js and apply through the settings store', () => {
  const prismSource = readFileSync(new URL('./prism-optics.js', import.meta.url), 'utf8');
  const ctx = vm.createContext({ document: { createElement() { return {}; } } });
  vm.runInContext(prismSource, ctx);
  const presets = ctx.__agyOpticsScenePresets;
  assert.equal(Object.isFrozen(presets), true);
  for (const key of ['native', 'ultra', 'focus', 'eco']) assert.equal(Object.isFrozen(presets[key]), true);

  const dir = mkdtempSync(join(tmpdir(), 'agy-optics-presets-'));
  const unregister = [registerPluginSettings(OPTICS_SETTINGS), registerPluginSettings(CHAT_FLOW_SETTINGS), registerPluginSettings(I18N_SETTINGS)];
  try {
    const store = createSettingsStore(dir);
    store.set({ language: 'ja', multiAccount: true });
    const ultra = store.set({ ...presets.ultra });
    assert.equal(ultra.themePalette, 'obsidian');
    assert.equal(ultra.motionLevel, 'ultra');
    assert.equal(ultra.contextStyle, 'vial');
    assert.equal(ultra.mascotMode, 'pack');
    const focus = store.set({ ...presets.focus });
    assert.equal(focus.themePalette, 'warm');
    assert.equal(focus.codeBlockFold, true);
    assert.equal(focus.inlineStepDiff, true);
    const native = store.set({ ...presets.native });
    assert.equal(native.themePalette, 'native');
    assert.equal(native.motionLevel, 'off');
    assert.equal(native.language, 'ja');
    assert.equal(native.multiAccount, true);
    for (const key of ['obsidian', 'warm', 'terracotta', 'porcelain', 'lilac', 'deepnight']) {
      assert.equal(store.set({ themePalette: key }).themePalette, key);
      assert.ok(ctx.__agyOpticsHelpers.themeSwatches[key], `themeSwatches metadata for ${key}`);
    }
    assert.equal(ctx.__agyOpticsHelpers.themeSwatches.obsidian['--background'][0], '#F4F7FB');
    assert.equal(ctx.__agyOpticsHelpers.themeSwatches.obsidian['--background'][1], '#0E0E11');
    assert.equal(ctx.__agyOpticsHelpers.themeSwatches.terracotta['--background'][1], '#1C1816');
    assert.equal(ctx.__agyOpticsHelpers.themeSwatches.lilac['--primary'][1], '#A98EF5');
  } finally {
    for (const off of unregister) off();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('prism-optics emits Scheme A light/dark 3-pane inset CSS, unified sidebar headers, and Obsidian Prism / Borealis polish', () => {
  const prismSource = readFileSync(new URL('./prism-optics.js', import.meta.url), 'utf8');
  const makeEnv = isDark => {
    const styles = [];
    const attrs = new Map();
    const doc = {
      documentElement: {
        className: isDark ? 'dark' : 'light',
        classList: { contains: cls => cls === (isDark ? 'dark' : 'light') },
        style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
        setAttribute(k, v) { attrs.set(k, v); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        removeAttribute(k) { attrs.delete(k); }
      },
      body: { className: '', classList: { contains: () => false }, appendChild() {}, prepend() {} },
      head: { appendChild(el) { styles.push(el); }, append(el) { styles.push(el); } },
      createElement(tag) { return { tagName: tag.toUpperCase(), dataset: {}, style: {}, textContent: '', setAttribute() {}, getAttribute() { return null; }, appendChild() {}, remove() {} }; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {}
    };
    const ctx = vm.createContext({
      document: doc,
      window: { addEventListener() {}, removeEventListener() {} },
      setTimeout,
      clearTimeout
    });
    vm.runInContext(prismSource, ctx);
    return { ctx, doc, styles };
  };

  for (const [isDark, expectedShell, expectedCanvas] of [[false, '#E9EDF3', '#FFFFFF'], [true, '#0C0E13', '#151821']]) {
    const { ctx, doc, styles } = makeEnv(isDark);
    const inst = ctx.__agyCreateOptics({ document: doc, window: {}, options: () => ({ enabled: true, themePalette: 'native' }) });
    const css = styles.map(s => s.textContent).join('\n');
    assert.ok(css.includes(`--shell-canvas:${expectedShell}`), `native ${isDark ? 'dark' : 'light'} shell tone`);
    assert.ok(css.includes(`[data-testid="conversation-view"]{background-color:${expectedCanvas}`), `native ${isDark ? 'dark' : 'light'} floating sheet`);
    assert.ok(css.includes('.agy-priority-head') && css.includes('.agy-ssh-sec-head') && css.includes('[data-testid="pinned-section-header"]'), 'unified 4-section sidebar header rules');
    assert.ok(css.includes('font-size:14px!important;font-weight:400!important'), 'sidebar headers match native nav 14px/400 typography');
    assert.ok(css.includes('[data-testid="pinned-section-header"]{margin:0!important;height:36px!important;min-height:36px!important;padding:0 10px 0 8px!important;border-top:0!important'), 'pinned header matches 36px native nav rhythm and x=8 icon column');
    assert.ok(css.includes('[data-testid="section-header"]{margin:0!important;height:36px!important;min-height:36px!important;padding:0 10px 0 2px!important;border-top:0!important'), 'projects header matches 36px native nav rhythm and x=8 icon column');
    assert.ok(css.includes('.agy-priority-head-label::before') && css.includes('.agy-ssh-sec-title>span:first-child::before') && css.includes('[data-agy-sec-icon="pinned"]::before') && css.includes('[data-agy-sec-icon="projects"]::before'), 'all 4 sidebar section headers render matching 16px leading icons');
    assert.ok(css.includes('.agy-priority-list{padding-left:18px!important') && css.includes(':is([data-agy-proj-indent="1"],[data-agy-pinned-indent="1"]):not(:is(') && css.includes('[data-agy-btw-gutter="1"] .agy-sidebar-row){padding-left:33px!important}') && css.includes('.agy-btw-fold-btn{left:12px!important}') && css.includes('[data-agy-btw-pinned="1"] .agy-btw-fold-btn{left:32px!important}') && !css.includes('btw-folder-child'), 'Priority items, Pinned items (with or without /btw parents), and Projects rows align under header first character');
    assert.ok(css.includes('[data-agy-btw-parent="1"]:not([data-agy-btw-project-parent="1"]):not([data-agy-btw-pinned="1"]),') && css.includes('[data-agy-btw-child="1"]:not(.pl-5):not([data-agy-btw-project-row="1"]):not([data-agy-btw-pinned="1"]) .agy-sidebar-row{margin-left:45px'), 'Pinned /btw rows take the plain +25px inset like their siblings');
    assert.ok(css.includes('.agy-ssh-sec .agy-ssh-row{margin-left:17px!important') && css.includes('.agy-ssh-sec .agy-ssh-row-ico{width:16px!important;height:16px!important') && css.includes('.agy-ssh-sec .agy-ssh-row-name{font-size:14px!important') && css.includes('.agy-ssh-sec>.agy-ssh-foot-link{margin-left:39px!important}'), 'server rows sit on the Pinned / Projects icon and name lines');
    inst.sync({ enabled: true, themePalette: 'obsidian', ambientIntensity: 70 });
    assert.equal(doc.documentElement.getAttribute('data-agy-optics-family'), 'classic');
    const obsidianCss = styles.at(-1).textContent;
    assert.ok(obsidianCss.includes('--onyx-frame:var(--sidebar)'), 'bridges Antigravity native surface tokens');
    assert.ok(obsidianCss.includes('--syntax-keyword:'), 'injects calibrated code syntax palette');
    inst.sync({ enabled: true, themePalette: 'terracotta', ambientIntensity: 70 });
    assert.equal(doc.documentElement.getAttribute('data-agy-optics-family'), 'ceramic');
    const ceramicCss = styles.at(-1).textContent;
    assert.ok(ceramicCss.includes('border:1px solid transparent!important;border-radius:14px!important'), 'Borealis ceramic themes use matte borderless inset sheets');
    assert.equal(ceramicCss.includes('background-image:radial-gradient(88% 36%'), false, 'Borealis ceramic themes stay calm without canvas radial wash');
    inst.dispose();
  }

  // Verify uniform header DOM tagging (Pinned/Projects leaf icons + nav/list seam collapse + clean dispose)
  const makeNode = (tag, initAttrs = {}, text = '') => {
    const map = new Map(Object.entries(initAttrs));
    const node = {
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
      }
    };
    return node;
  };
  const link = (parent, child) => { child.parentElement = parent; parent.children.push(child); return child; };
  const aside = makeNode('aside');
  const navHost = link(aside, makeNode('div'));
  const navItems = link(navHost, makeNode('div', { 'data-testid': 'sidebar-navigation-items' }));
  const emptyDivider = link(aside, makeNode('div', {}, ''));
  const listHost = link(aside, makeNode('div'));
  const convList = link(listHost, makeNode('div', { 'data-testid': 'conversation-list-sidebar' }));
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
  const { ctx, doc } = makeEnv(false);
  doc.querySelector = sel => sel === '[data-testid="sidebar-navigation-items"]' ? navItems : sel === '[data-testid="conversation-list-sidebar"]' ? convList : null;
  doc.querySelectorAll = sel => sel.includes('pinned-section-header') ? [pinHdr, projHdr, statusHdr] : [];
  const domInst = ctx.__agyCreateOptics({ document: doc, window: {}, options: () => ({ enabled: true, themePalette: 'obsidian' }) });
  assert.equal(pinSpan.getAttribute('data-agy-sec-icon'), 'pinned');
  assert.equal(projBtn.getAttribute('data-agy-sec-icon'), 'projects');
  assert.equal(projBtn.getAttribute('data-agy-sec-icon-btn'), '1');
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
  domInst.dispose();
  assert.equal(pinSpan.getAttribute('data-agy-sec-icon'), null);
  assert.equal(projBtn.getAttribute('data-agy-sec-icon'), null);
  assert.equal(projBtn.getAttribute('data-agy-sec-icon-btn'), null);
  assert.equal(pinnedRow.getAttribute('data-agy-pinned-indent'), null);
  assert.equal(projFolderRow.getAttribute('data-agy-proj-indent'), null);
  assert.equal(projChatRow.getAttribute('data-agy-proj-indent'), null);
  assert.equal(navHost.getAttribute('data-agy-uniform-nav-host'), null);
  assert.equal(emptyDivider.getAttribute('data-agy-uniform-sep'), null);
});
