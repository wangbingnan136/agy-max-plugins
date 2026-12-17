import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  IUPAC_ELEMENTS,
  matchPeriodicElement,
  normalizeModelFamilyKey,
  parsePeriodicModelLabel,
  parseAutoCompactInput,
  formatAutoCompactK,
  knownPeriodicContextWindowTokens,
  resolveModelAutoCompactThreshold,
  buildPeriodicModelCatalog
} from './lib/elements.mjs';
import { PLUGIN_SETTINGS } from './settings.mjs';

const CLIENT_SRC = readFileSync(new URL('./periodic-models-client.js', import.meta.url), 'utf8');
const ELEMENTS_SRC = readFileSync(new URL('./lib/elements.mjs', import.meta.url), 'utf8').replace(/^export\s+/gm, '');

test('IUPAC 118 table matches existing and future Google elements without misclassifying external models', () => {
  assert.equal(IUPAC_ELEMENTS.length, 118);
  assert.equal(matchPeriodicElement('Gemini 4 Neon (XHigh)')?.sym, 'Ne');
  assert.equal(matchPeriodicElement('Gemini 4 Carbon (High)')?.sym, 'C');
  assert.equal(matchPeriodicElement('Gemini 4 Hydrogen (Medium)')?.sym, 'H');
  assert.equal(matchPeriodicElement('Gemini 4 Argon (Low)')?.sym, 'Ar');
  assert.equal(matchPeriodicElement('Gemini 5 Silicon (High)')?.sym, 'Si');
  assert.equal(matchPeriodicElement('Gemini 5 Xenon (XHigh)')?.sym, 'Xe');
  assert.equal(matchPeriodicElement('Gemini 6 Gold')?.sym, 'Au');
  assert.equal(matchPeriodicElement('Claude Opus 5.5 (High)'), null);
  assert.equal(matchPeriodicElement('Claude Sonnet 5.5'), null);
  assert.equal(matchPeriodicElement('GPT-5 Lead Coder'), null);
});

test('model family normalization and catalog grouping support dynamic period expansion', () => {
  assert.equal(normalizeModelFamilyKey('Gemini 4 Neon (XHigh)'), 'gemini-4-neon');
  assert.equal(normalizeModelFamilyKey('Gemini 4 Neon (High)'), 'gemini-4-neon');
  assert.equal(normalizeModelFamilyKey('Claude Opus 5.5 (High)'), 'claude-opus-5.5');
  assert.equal(normalizeModelFamilyKey('Orchestrator (Carbon)'), 'orchestrator-carbon');
  assert.deepEqual(parsePeriodicModelLabel('Gemini 4 Neon (XHigh)'), { base: 'Gemini 4 Neon', effort: 'xhigh' });

  const catalog = buildPeriodicModelCatalog([
    { label: 'Gemini 4 Hydrogen (Medium)' },
    { label: 'Gemini 4 Hydrogen (High)' },
    { label: 'Gemini 4 Carbon (High)' },
    { label: 'Gemini 4 Neon (High)' },
    { label: 'Gemini 4 Neon (XHigh)', isNew: true },
    { label: 'Gemini 5 Xenon (High)' },
    { label: 'Orchestrator (Carbon)', isNew: true },
    { label: 'Claude Opus 5.5 (High)' },
    { label: 'Claude Sonnet 5.5 (Medium)' }
  ]);

  assert.equal(catalog.elements.length, 4);
  assert.deepEqual(catalog.elements.map(e => e.element.sym), ['H', 'C', 'Ne', 'Xe']);
  assert.equal(catalog.maxPeriod, 5, 'Period 5 reveals automatically when Xenon appears');
  assert.equal(catalog.compounds.length, 1);
  assert.equal(catalog.externals.length, 2);
  assert.deepEqual(catalog.byFamily.get('gemini-4-neon').orderedEfforts, ['high', 'xhigh']);
  assert.equal(knownPeriodicContextWindowTokens('Gemini 4 Carbon (High)'), 1000000);
  assert.equal(knownPeriodicContextWindowTokens('Gemini 4 Hydrogen (Medium)'), 1000000);
  assert.equal(knownPeriodicContextWindowTokens('Gemini 4 Neon (XHigh)'), 1000000);
  assert.equal(knownPeriodicContextWindowTokens('Claude Opus 5.5 (High)'), 1000000);
  assert.equal(knownPeriodicContextWindowTokens('Gemini 4 Neon (XHigh)', 786432), 1000000);
  assert.equal(knownPeriodicContextWindowTokens('Gemini 6 Gold (High)', 2000000), 2000000);
});

test('per-model auto-compact threshold resolution and input parsing handle all formats and explicit 0 override', () => {
  assert.equal(parseAutoCompactInput('200', 512000), 200000);
  assert.equal(parseAutoCompactInput('200k', 512000), 200000);
  assert.equal(parseAutoCompactInput('50%', 512000), 256000);
  assert.equal(parseAutoCompactInput('20w', 512000), 200000);
  assert.equal(parseAutoCompactInput('0.5m', 512000), 500000);
  assert.equal(parseAutoCompactInput('128000', 512000), 128000);
  assert.equal(parseAutoCompactInput('9999', 512000), 9999);
  assert.equal(parseAutoCompactInput('0', 512000), 0);
  assert.equal(parseAutoCompactInput('关', 512000), 0);
  assert.equal(formatAutoCompactK(256000), '256');

  const opts = {
    autoCompactTokens: 200000,
    modelAutoCompactMap: {
      'gemini-4-neon': 300000,
      'gemini-4-argon': 0,
      'claude-opus-5.5': 140000
    }
  };
  assert.equal(resolveModelAutoCompactThreshold('Gemini 4 Neon (XHigh)', opts), 300000);
  assert.equal(resolveModelAutoCompactThreshold('Gemini 4 Neon (Medium)', opts), 300000);
  assert.equal(resolveModelAutoCompactThreshold('Gemini 4 Argon (High)', opts), 0, 'explicit 0 disables even when default > 0');
  assert.equal(resolveModelAutoCompactThreshold('Claude Opus 5.5 (High)', opts), 140000);
  assert.equal(resolveModelAutoCompactThreshold('Gemini 4 Hydrogen (High)', opts), 200000, 'unconfigured model inherits global fallback');
});

test('PLUGIN_SETTINGS validates defaults and rejects malformed modelAutoCompactMap entries', () => {
  for (const [k, v] of Object.entries(PLUGIN_SETTINGS.defaults)) {
    assert.equal(PLUGIN_SETTINGS.validate(k, v), true, k);
  }
  assert.equal(PLUGIN_SETTINGS.validate('modelAutoCompactMap', { 'gemini-4-neon': 256000, 'claude-opus-5.5': 0 }), true);
  assert.equal(PLUGIN_SETTINGS.validate('modelAutoCompactMap', []), false);
  assert.equal(PLUGIN_SETTINGS.validate('modelAutoCompactMap', { 'gemini-4-neon': 500 }), false);
  assert.equal(PLUGIN_SETTINGS.validate('modelAutoCompactMap', { 'gemini-4-neon': 3000000 }), false);
  assert.equal(PLUGIN_SETTINGS.validate('modelAutoCompactMap', JSON.parse('{"__proto__":200000}')), false);
});

function createClientHarness({ withTelemetryCompact = true, options = {} } = {}) {
  const hooks = new Map();
  const settingsGroups = [];
  const trackFns = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const committed = [];
  const compactCalls = [];
  const notifications = [];
  let idle = true;
  let activeModel = 'Gemini 4 Neon (XHigh)';
  let opts = {
    enabled: true,
    periodicModelPicker: true,
    periodicMatrixTheme: 'dark',
    periodicMatrixSpotlight: false,
    autoCompactTokens: 0,
    modelAutoCompactMap: {},
    ...options
  };

  const makeEl = (tag = 'div') => {
    const classes = new Set();
    let rawHtml = '';
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      textContent: '',
      dataset: {},
      style: { setProperty(k, v) { this[k] = v; } },
      attrs: new Map(),
      listeners: new Map(),
      children: [],
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); }
      },
      get firstElementChild() { return this.children[0] || null; },
      get innerHTML() {
        if (this.children.length) {
          return this.children.map(c => `<${c.tagName.toLowerCase()} data-testid="${c.getAttribute('data-testid') || ''}">${c.innerHTML}</${c.tagName.toLowerCase()}>`).join('');
        }
        return rawHtml;
      },
      set innerHTML(v) {
        rawHtml = String(v ?? '');
        if (!rawHtml) this.children = [];
      },
      setAttribute(k, v) { this.attrs.set(k, String(v)); if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v); },
      getAttribute(k) { return this.attrs.get(k) ?? null; },
      addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); },
      removeEventListener(type, fn) { const list = this.listeners.get(type); if (list) this.listeners.set(type, list.filter(x => x !== fn)); },
      appendChild(child) { this.children.push(child); return child; },
      remove() { el.removed = true; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      closest(sel) { return sel === '[data-testid="model-selector-trigger"]' && el.isTrigger ? el : null; },
      click() { el.nativeClicked = (el.nativeClicked || 0) + 1; }
    };
    return el;
  };

  const triggerEl = makeEl('button');
  triggerEl.isTrigger = true;
  triggerEl.textContent = 'Gemini 4 Neon 极高';
  triggerEl['__reactFiber$mock'] = {
    memoizedProps: {
      conversationId: 'conv-1',
      placement: 'composer',
      modelOptions: [
        { label: 'Gemini 4 Hydrogen (High)' },
        { label: 'Gemini 4 Carbon (High)' },
        { label: 'Gemini 4 Neon (High)' },
        { label: 'Gemini 4 Neon (XHigh)' },
        { label: 'Claude Opus 5.5 (High)' }
      ],
      selectedModel: { label: 'Gemini 4 Neon (XHigh)' },
      setSelectedModel(opt) { committed.push(['setSelectedModel', opt.label]); },
      setIsOpen() {}
    },
    return: {
      memoizedProps: {
        value: {
          setModelConfigByLabelForConversation(label, cid) { committed.push(['global', label, cid]); activeModel = label; }
        }
      },
      return: null
    }
  };

  const elementsById = new Map();
  const doc = {
    documentElement: { getAttribute: () => 'dark', classList: { contains: () => true } },
    head: { appendChild(el) { if (el.id) elementsById.set(el.id, el); } },
    body: { appendChild(el) { if (el.id) elementsById.set(el.id, el); }, classList: { contains: () => true } },
    activeElement: null,
    createElement: makeEl,
    getElementById: id => elementsById.get(id) || null,
    querySelector: sel => (sel === '[data-testid="model-selector-trigger"]' ? triggerEl : null),
    querySelectorAll: sel => (sel === '[data-testid="model-selector-trigger"]' ? [triggerEl] : []),
    addEventListener(type, fn) { if (!docListeners.has(type)) docListeners.set(type, []); docListeners.get(type).push(fn); },
    removeEventListener(type, fn) { const list = docListeners.get(type); if (list) docListeners.set(type, list.filter(x => x !== fn)); }
  };

  const adapter = {
    mountedAgentProviders: () => [{ conversationId: 'conv-1', selectedModel: { label: activeModel } }],
    capabilities: () => ({ model: activeModel, models: [] }),
    executionState: () => ({ running: !idle }),
    isConversationIdleForKeepAlive: () => idle,
    onAgentStateChange: () => () => {},
    service: () => ({
      async compactConversation({ cascadeId }) { compactCalls.push(['rpc', cascadeId]); }
    }),
    ...(withTelemetryCompact ? {
      async sendBackgroundCompact(cid) { compactCalls.push(['telemetry', cid]); return { ok: true }; }
    } : {})
  };

  const bus = {
    registerSettingsGroup(id, spec) { settingsGroups.push({ id, spec }); },
    onHook(name, _id, fn) { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); },
    track(_id, fn) { trackFns.push(fn); }
  };

  let convState = null;

  const kit = {
    adapter,
    options: () => opts,
    currentId: () => 'conv-1',
    stateForConversation: () => convState,
    isExecActive: st => Boolean(st?.running),
    changeSettings: async patch => { opts = { ...opts, ...patch }; },
    openManagementTab: () => {},
    getService: () => null,
    notify: () => payload => notifications.push(payload)
  };

  const ctx = vm.createContext({
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Proxy,
    Promise,
    setTimeout,
    clearTimeout,
    document: doc,
    window: {
      addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); },
      removeEventListener(type, fn) { const list = winListeners.get(type); if (list) winListeners.set(type, list.filter(x => x !== fn)); }
    },
    __agyModuleBus: bus
  });
  ctx.globalThis = ctx;
  vm.runInContext(ELEMENTS_SRC, ctx);
  vm.runInContext(CLIENT_SRC, ctx);
  for (const fn of hooks.get('host.ready') || []) fn(undefined, { kit });

  return {
    ctx,
    doc,
    docListeners,
    triggerEl,
    elementsById,
    committed,
    compactCalls,
    notifications,
    settingsGroups,
    setIdle(v) { idle = v; },
    setConvState(next) { convState = next; },
    setActiveModel(label) { activeModel = label; },
    setOptions(patch) { opts = { ...opts, ...patch }; ctx.__agyPeriodicModels.syncOptions(); },
    fireHook(name, payload) { for (const fn of hooks.get(name) || []) fn(undefined, { kit, ...payload }); }
  };
}

test('periodic-models intercepts trigger click, renders 18-column matrix, supports Alt+Click bypass, and commits via Fiber', () => {
  const h = createClientHarness({ options: { modelAutoCompactMap: { 'gemini-4-neon': 256000 } } });
  h.setConvState({ contextWindow: { usedTokens: 320000, maxTokens: 786432 }, turns: [{ turnNumber: 1, stepIndexEnd: 2 }] });
  assert.equal(h.settingsGroups.length, 1);

  // Regular click opens modal and prevents native dropdown
  let prevented = false;
  const clickEv = {
    target: h.triggerEl,
    altKey: false,
    preventDefault() { prevented = true; },
    stopPropagation() {},
    stopImmediatePropagation() {}
  };
  for (const fn of h.docListeners.get('click') || []) fn(clickEv);
  assert.equal(prevented, true);
  assert.equal(h.ctx.__agyPeriodicModels.isOpen(), true);

  const hostEl = h.elementsById.get('agy-periodic-models-host');
  assert.ok(hostEl && hostEl.hidden === false);
  assert.match(hostEl.innerHTML, /agy-periodic-matrix-modal/);
  assert.match(hostEl.innerHTML, /256K \/ 1M \(26%\)/);
  assert.match(hostEl.innerHTML, /max="1000"/);
  assert.match(hostEl.innerHTML, /data-pm-preset="768000"/);
  assert.match(hostEl.innerHTML, /Claude Opus 5\.5/);

  // Selecting Carbon + clicking apply commits to Antigravity Fiber
  const hostClicks = hostEl.listeners.get('click') || [];
  const fakeBtn = attrs => ({ closest: sel => (sel.includes(Object.keys(attrs)[0]) ? { getAttribute: k => attrs[k] ?? null, disabled: false } : null) });
  for (const fn of hostClicks) fn({ target: fakeBtn({ 'data-pm-select': 'gemini-4-carbon' }) });
  for (const fn of hostClicks) fn({ target: fakeBtn({ 'data-pm-act': 'apply' }) });
  assert.deepEqual(h.committed, [['global', 'Gemini 4 Carbon (High)', 'conv-1']]);
  assert.equal(h.ctx.__agyPeriodicModels.isOpen(), false);

  // Alt+Click bypasses modal so native menu remains accessible
  let altPrevented = false;
  for (const fn of h.docListeners.get('click') || []) {
    fn({ target: h.triggerEl, altKey: true, preventDefault() { altPrevented = true; }, stopPropagation() {} });
  }
  assert.equal(altPrevented, false);

  h.ctx.__agyPeriodicModels.dispose();
  assert.equal(h.ctx.__agyPeriodicModels, undefined);
});

test('per-model auto-compact triggers independently per model and works standalone without telemetry', async () => {
  const h = createClientHarness({
    withTelemetryCompact: false,
    options: {
      modelAutoCompactMap: {
        'gemini-4-neon': 256000,
        'claude-opus-5.5': 140000
      }
    }
  });

  // Neon at 180K (< 256K): must NOT compact
  h.setActiveModel('Gemini 4 Neon (XHigh)');
  h.fireHook('state.ingested', { cid: 'conv-1', data: { contextWindow: { usedTokens: 180000, maxTokens: 524288 }, turns: [{ turnNumber: 1, stepIndexEnd: 3 }] } });
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 0);

  // Switch to Claude Opus 5.5 at 150K (>= 140K) while busy: wait until idle
  h.setActiveModel('Claude Opus 5.5 (High)');
  h.setIdle(false);
  h.fireHook('state.ingested', { cid: 'conv-1', data: { contextWindow: { usedTokens: 150000, maxTokens: 200000 }, turns: [{ turnNumber: 2, stepIndexEnd: 6 }] } });
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 0);

  // Turn becomes idle: fires standalone RPC /compact once, never duplicates on same turn
  h.setIdle(true);
  h.fireHook('state.ingested', { cid: 'conv-1', data: { contextWindow: { usedTokens: 150000, maxTokens: 200000 }, turns: [{ turnNumber: 2, stepIndexEnd: 6 }] } });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(h.compactCalls, [['rpc', 'conv-1']]);

  h.fireHook('state.ingested', { cid: 'conv-1', data: { contextWindow: { usedTokens: 150000, maxTokens: 200000 }, turns: [{ turnNumber: 2, stepIndexEnd: 6 }] } });
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 1);

  // Next turn grows again -> fires second /compact
  h.fireHook('state.ingested', { cid: 'conv-1', data: { contextWindow: { usedTokens: 160000, maxTokens: 200000 }, turns: [{ turnNumber: 2, stepIndexEnd: 6 }, { turnNumber: 3, stepIndexEnd: 11 }] } });
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 2);

  h.ctx.__agyPeriodicModels.dispose();
});

test('regression anti-flicker: unchanged syncOptions(), presets, search, and effort never rebuild modal shell', async () => {
  const h = createClientHarness({ options: { modelAutoCompactMap: { 'gemini-4-neon': 256000 } } });
  h.ctx.__agyPeriodicModels.open(h.triggerEl);
  const hostEl = h.elementsById.get('agy-periodic-models-host');
  const modalNode = hostEl.firstElementChild;
  assert.ok(modalNode, 'modal shell should mount as persistent child');
  assert.equal(h.ctx.__agyPeriodicModels.renderCount(), 1);

  // High-frequency background polling -> options.applied with identical settings must NOT re-render
  for (let i = 0; i < 15; i += 1) {
    h.fireHook('options.applied', {});
    h.fireHook('settings.changed', {});
  }
  assert.equal(h.ctx.__agyPeriodicModels.renderCount(), 1, 'unchanged options.applied must not rebuild modal');
  assert.equal(hostEl.firstElementChild, modalNode, 'modal DOM shell identity must stay unchanged');

  // Clicking a preset updates optimistically and persisting it back via options.applied must not double-render
  const hostClicks = hostEl.listeners.get('click') || [];
  const fakeBtn = attrs => ({ closest: sel => (sel.includes(Object.keys(attrs)[0]) ? { getAttribute: k => attrs[k] ?? null, disabled: false } : null) });
  for (const fn of hostClicks) fn({ target: fakeBtn({ 'data-pm-preset': '384000' }) });
  await new Promise(r => setImmediate(r));
  h.fireHook('options.applied', {});
  h.fireHook('settings.changed', {});
  assert.equal(h.ctx.__agyPeriodicModels.renderCount(), 1, 'preset update + async settings sync must patch in place without full re-render');

  // Switching effort, toggling spotlight, and typing search must patch in place
  for (const fn of hostClicks) fn({ target: fakeBtn({ 'data-pm-effort': 'high' }) });
  for (const fn of hostClicks) fn({ target: fakeBtn({ 'data-pm-act': 'spotlight' }) });
  for (const fn of hostEl.listeners.get('input') || []) {
    fn({ target: { getAttribute: k => (k === 'data-pm-search' ? 'true' : null), value: 'carbon' } });
  }
  assert.equal(h.ctx.__agyPeriodicModels.renderCount(), 1, 'effort/spotlight/search must not rebuild modal DOM');
  assert.equal(hostEl.firstElementChild, modalNode);

  // Switching to another element updates modal content inside the SAME persistent shell (no pop-in replay)
  for (const fn of hostClicks) fn({ target: fakeBtn({ 'data-pm-select': 'gemini-4-carbon' }) });
  assert.equal(h.ctx.__agyPeriodicModels.renderCount(), 2);
  assert.equal(hostEl.firstElementChild, modalNode);

  h.ctx.__agyPeriodicModels.dispose();
});

test('lowering threshold on an idle session while adjusting the modal defers until the next completed turn', async () => {
  const h = createClientHarness({
    withTelemetryCompact: false,
    options: { modelAutoCompactMap: { 'gemini-4-neon': 608000 } }
  });
  const idleTurn1 = { contextWindow: { usedTokens: 376000, maxTokens: 1000000 }, turns: [{ turnNumber: 1, stepIndexEnd: 380 }] };
  h.setConvState(idleTurn1);
  h.fireHook('state.ingested', { cid: 'conv-1', data: idleTurn1 });
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 0);

  // Open modal and drag/commit Neon threshold down to 336K (< 376K already used on idle turn 1)
  h.ctx.__agyPeriodicModels.open(h.triggerEl);
  const hostEl = h.elementsById.get('agy-periodic-models-host');
  for (const fn of hostEl.listeners.get('change') || []) {
    fn({ target: { getAttribute: k => (k === 'data-pm-slider' ? 'true' : null), value: '336' } });
  }
  await new Promise(r => setImmediate(r));
  h.fireHook('options.applied', {});
  h.fireHook('settings.changed', {});
  h.fireHook('conversation.afterRefresh', {});
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 0, 'adjusting slider while modal is open must not ambush idle conversations');

  // Closing the modal and polling again on the SAME idle turn still must not ambush
  h.ctx.__agyPeriodicModels.close();
  h.fireHook('conversation.afterRefresh', {});
  h.fireHook('state.ingested', { cid: 'conv-1', data: idleTurn1 });
  await new Promise(r => setImmediate(r));
  assert.equal(h.compactCalls.length, 0, 'closing modal must not retroactively compact an unchanged idle turn');

  // Once a NEW turn completes above 336K, auto-compact triggers cleanly at turn end
  const idleTurn2 = { contextWindow: { usedTokens: 382000, maxTokens: 1000000 }, turns: [{ turnNumber: 1, stepIndexEnd: 380 }, { turnNumber: 2, stepIndexEnd: 386 }] };
  h.setConvState(idleTurn2);
  h.fireHook('state.ingested', { cid: 'conv-1', data: idleTurn2 });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(h.compactCalls, [['rpc', 'conv-1']]);

  h.ctx.__agyPeriodicModels.dispose();
});
