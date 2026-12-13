import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const panelsSource = readFileSync(new URL('./i18n-panels.js', import.meta.url), 'utf8');
const nativeSource = readFileSync(new URL('./native-i18n.js', import.meta.url), 'utf8');

function makeReact() {
  const stateSlots = [], refSlots = [];
  let hookIdx = 0, refIdx = 0;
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
    useRef(init) { const i = refIdx++; if (!(i in refSlots)) refSlots[i] = { current: init }; return refSlots[i]; },
    useEffect() {}
  };
  return { R, h: R.createElement, reset: () => { hookIdx = 0; refIdx = 0; } };
}

function expand(node) {
  if (node == null || typeof node === 'boolean') return null;
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(expand);
  if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
  return { ...node, children: (node.children || []).map(expand) };
}

function findByTestId(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const c of node) { const hit = findByTestId(c, id); if (hit) return hit; } return null; }
  if (node.props?.['data-testid'] === id) return node;
  return findByTestId(node.children || [], id);
}

function createHarness(initialOptions = {}) {
  let opts = { enabled: true, language: 'zh-CN', marketplaceTranslate: false, ...initialOptions };
  const changes = [];
  const registrations = {};
  const { R, h } = makeReact();
  const env = {
    options: () => opts,
    async change(patch) { changes.push(patch); opts = { ...opts, ...patch }; return opts; },
    async request() { return { ok: true }; },
    uiText: (zh, en) => (opts.language === 'en' ? en : zh),
    dropRoot() {},
    renderRoot() {}
  };
  const context = vm.createContext({
    React: R,
    location: { pathname: '/customizations' },
    document: { nodeType: 9, querySelector: () => null, querySelectorAll: () => [], createTreeWalker: () => ({ nextNode: () => null }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    __agyToZhTw: s => s,
    __agyModuleBus: {
      registerService(id, name, api) { registrations.service = { id, name, api }; },
      registerController(id, spec) { registrations.controller = { id, spec }; },
      registerSettingsGroup(id, spec) { registrations.settings = { id, spec }; }
    }
  });
  vm.runInContext(nativeSource, context);
  vm.runInContext(panelsSource, context);
  const settingsCtx = {
    R, h, env, options: opts, t: v => v, text: (zh, en) => (opts.language === 'en' ? en : zh),
    settingsSection: (title, children) => h('section', { 'data-title': title }, children),
    Select: ({ value, onChange, label, items = [], testId }) => h('div', { 'data-testid': testId, 'data-value': value },
      ...items.map(([k, name]) => h('button', { key: k, type: 'button', 'data-testid': testId ? `${testId}-${k}` : undefined, onClick: () => onChange(k) }, name))),
    TP: ({ children, ...rest }) => h('div', rest, children),
    UP: ({ label, rightElement, ...rest }) => h('div', rest, label, rightElement),
    toggle: (key, label, description) => h('div', { 'data-testid': `agy-setting-row-${key}` }, label, description,
      h('input', { 'data-testid': `agy-setting-${key}`, onCheckedChange: value => { void env.change({ [key]: value }); } }))
  };
  return { R, h, env, context, registrations, settingsCtx, changes, getOptions: () => opts };
}

test('i18n plugin publishes ui-text translations with a five-language helper', () => {
  const harness = createHarness();
  const service = harness.registrations.service;
  assert.equal(service.name, 'ui-text');
  assert.equal(service.api.t('Settings', 'zh-CN'), '设置');
  assert.equal(service.api.uiText('设置', 'Settings', 'en'), 'Settings');
  assert.equal(service.api.tr5('设置', 'Settings', '設定', '設定', 'en'), 'Settings');
  assert.equal(service.api.tr5('设置', 'Settings', '設定', '設定', 'ja'), '設定');
  assert.equal(service.api.tr5('设置', 'Settings', '設定', '設定', 'zh-CN'), '设置');
});

test('i18n settings group renders the language selector and marketplace toggle', () => {
  const harness = createHarness();
  assert.equal(harness.registrations.settings?.id, 'i18n');
  const group = harness.registrations.settings.spec.groups[0];
  const tree = expand(group.render({}, harness.settingsCtx));
  const lang = findByTestId(tree, 'agy-language-select');
  assert.ok(lang);
  findByTestId(tree, 'agy-language-select-ja').props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(harness.changes.at(-1))), { language: 'ja' });
  assert.ok(findByTestId(tree, 'agy-setting-row-marketplaceTranslate'));
});

test('i18n controller applies localization and mounts the marketplace toggle', () => {
  const harness = createHarness();
  const applied = [];
  harness.context.__agyLocalization = {
    configureMarketplace(config) { applied.push(['configure', config.enabled]); },
    apply(language, persist) { applied.push(['apply', language, persist]); },
    dispose() { applied.push(['dispose']); }
  };
  const header = {};
  const tabBar = { parentElement: header };
  const browseTab = { parentElement: tabBar };
  harness.env.document = { querySelector: selector => (selector.includes('plugins-tab') ? browseTab : null) };
  const rendered = [];
  harness.env.renderRoot = (...args) => { rendered.push(args); };
  const dropped = [];
  harness.env.dropRoot = key => { dropped.push(key); };

  const controller = harness.registrations.controller.spec.create({
    h: harness.h,
    document: harness.env.document,
    options: harness.env.options,
    change: harness.env.change,
    request: harness.env.request,
    uiText: harness.env.uiText,
    renderRoot: harness.env.renderRoot,
    dropRoot: harness.env.dropRoot
  });
  controller.syncOptions();
  assert.deepEqual(applied[0], ['configure', false]);
  assert.deepEqual(applied[1], ['apply', 'zh-CN', true]);

  harness.env.change({ marketplaceTranslate: true });
  controller.syncOptions();
  assert.deepEqual(applied[2], ['configure', true]);

  controller.syncDom();
  assert.equal(rendered.length, 1);
  const [key, parent, before, source, element] = rendered[0];
  assert.equal(key, 'marketplace-i18n-toggle');
  assert.equal(parent, header);
  assert.equal(before, tabBar);
  assert.equal(source, browseTab);
  const tree = expand(element);
  const toggle = findByTestId(tree, 'agy-marketplace-translate-toggle');
  assert.equal(toggle.props['aria-pressed'], true);
  assert.equal(toggle.props.title.includes('已开启市场动态汉化'), true);
  toggle.props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(harness.changes.at(-1))), { marketplaceTranslate: false });

  // On a non-Chinese UI the toggle switches back to Chinese and turns translation on.
  harness.env.change({ language: 'en', marketplaceTranslate: false });
  controller.syncDom();
  const englishTree = expand(rendered.at(-1)[4]);
  findByTestId(englishTree, 'agy-marketplace-translate-toggle').props.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(harness.changes.at(-1))), { language: 'zh-CN', marketplaceTranslate: true });

  controller.dispose();
  assert.ok(dropped.includes('marketplace-i18n-toggle'));
  assert.equal(applied.at(-1)[0], 'dispose');
});
