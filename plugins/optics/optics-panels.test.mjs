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
      ultra: Object.freeze({ themePalette: 'aurora', motionLevel: 'ultra', contextStyle: 'vial' }),
      focus: Object.freeze({ themePalette: 'everforest', motionLevel: 'subtle' }),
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
  for (const key of ['native', 'aurora', 'vesper', 'kanagawa', 'everforest', 'custom']) {
    assert.ok(harness.findByTestId(tree, `agy-theme-${key}`), `Missing theme card ${key}`);
  }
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
    assert.equal(ultra.themePalette, 'aurora');
    assert.equal(ultra.motionLevel, 'ultra');
    assert.equal(ultra.contextStyle, 'vial');
    assert.equal(ultra.mascotMode, 'pack');
    const focus = store.set({ ...presets.focus });
    assert.equal(focus.themePalette, 'everforest');
    assert.equal(focus.codeBlockFold, true);
    assert.equal(focus.inlineStepDiff, true);
    const native = store.set({ ...presets.native });
    assert.equal(native.themePalette, 'native');
    assert.equal(native.motionLevel, 'off');
    assert.equal(native.language, 'ja');
    assert.equal(native.multiAccount, true);
  } finally {
    for (const off of unregister) off();
    rmSync(dir, { recursive: true, force: true });
  }
});
