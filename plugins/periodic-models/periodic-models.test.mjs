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
  resolvePeriodicDefaultEffort,
  serverDefaultEffort,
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
  assert.equal(knownPeriodicContextWindowTokens(), 1000000);
  assert.equal(knownPeriodicContextWindowTokens(0), 1000000);
  assert.equal(knownPeriodicContextWindowTokens(786432), 786432);
  assert.equal(knownPeriodicContextWindowTokens(2000000), 2000000);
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

function createClientHarness({ withTelemetryCompact = true, options = {}, save } = {}) {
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
  const modelProvider = {
    conversationId: 'conv-1',
    modelOptions: ['Gemini 4 Hydrogen (High)', 'Gemini 4 Carbon (High)', 'Gemini 4 Neon (High)',
      'Gemini 4 Neon (XHigh)', 'Claude Opus 5.5 (High)'].map(label => ({ label })),
    get selectedModel() { return { label: activeModel }; },
    setModelConfigByLabelForConversation(label, cid) { committed.push(['global', label, cid]); activeModel = label; },
    setIsOpen() {}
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
    providers: trigger => trigger === triggerEl ? [{ value: modelProvider }] : [],
    composerCascadeId: trigger => trigger === triggerEl ? 'conv-1' : '',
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
    request: async (method, { edits, reset }) => {
      assert.equal(method, 'periodicModels.thresholds');
      const modelAutoCompactMap = { ...(reset ? {} : opts.modelAutoCompactMap), ...edits };
      if (save && !await save({ modelAutoCompactMap })) return { ok: false };
      opts = { ...opts, modelAutoCompactMap };
      return { ok: true };
    },
    changeSettings: async patch => {
      opts = { ...opts, ...patch };
      ctx.__agyPeriodicModels?.syncOptions();
      return true;
    },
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
    ctx, kit, adapter,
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

test('periodic-models intercepts trigger click, renders 18-column matrix, supports Alt+Click bypass, and commits via adapter providers', () => {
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
  // Neon reports a 786,432 ceiling here: readout, slider and presets all follow it instead of a built-in 1M.
  assert.match(hostEl.innerHTML, /256K \/ 786K \(33%\)/);
  assert.match(hostEl.innerHTML, /max="786"/);
  assert.match(hostEl.innerHTML, /data-pm-preset="384000"/);
  assert.doesNotMatch(hostEl.innerHTML, /data-pm-preset="768000"/);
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

const flush = () => new Promise(resolve => setImmediate(resolve));
const turn = (stepIndexEnd = 4, usedTokens = 300000) => ({
  contextWindow: { usedTokens }, turns: [{ turnNumber: 1, stepIndexEnd }]
});

test('every model uses the ceiling the client reports, Neon included', () => {
  assert.equal(parseAutoCompactInput('50%', knownPeriodicContextWindowTokens(200000)), 100000);
  assert.equal(knownPeriodicContextWindowTokens(524288), 524288);
  // Neon reports a 512,000 ceiling: the picker must not swap in 1M, or it disagrees with the ring.
  assert.equal(knownPeriodicContextWindowTokens(512000), 512000);
});

test('prefetch never compacts another conversation, visible split panes still work', async () => {
  for (const withTelemetryCompact of [true, false]) {
    const h = createClientHarness({ withTelemetryCompact, options: { autoCompactTokens: 256000 } });
    h.fireHook('state.ingested', { cid: 'other', data: turn() });
    assert.deepEqual(h.compactCalls, []);
    h.adapter.store = () => ({ getState: () => ({ multiConvoLayout: {
      rootNode: { type: 'split', children: ['conv-1', 'other'].map(cascadeId => ({ type: 'pane', cascadeId })) }
    } }) });
    h.fireHook('state.ingested', { cid: 'other', data: turn() });
    h.fireHook('state.ingested', { cid: 'other', data: turn() });
    await flush();
    assert.deepEqual(h.compactCalls, [[withTelemetryCompact ? 'telemetry' : 'rpc', 'other']]);
  }
});

test('standalone protects drafts, pending input and unfinished work, then compacts once', async () => {
  const h = createClientHarness({ withTelemetryCompact: false, options: { autoCompactTokens: 256000 } });
  delete h.adapter.isConversationIdleForKeepAlive;
  const kit = h.adapter.kit = {};
  const ingest = () => h.fireHook('state.ingested', { cid: 'conv-1', data: turn() });
  kit.hasComposerDraftOrMedia = () => true;
  ingest();
  kit.hasComposerDraftOrMedia = () => false;
  kit.resolveAgentProvider = () => ({ getState: () => ({ conversationId: 'conv-1', pendingUserInputs: ['queued'] }) });
  ingest();
  delete kit.resolveAgentProvider;
  kit.hasVisibleStopButtonForCascade = () => true;
  ingest();
  assert.deepEqual(h.compactCalls, []);
  kit.hasVisibleStopButtonForCascade = () => false;
  ingest();
  await flush();
  assert.deepEqual(h.compactCalls, [['rpc', 'conv-1']]);
});

test('switching model between completed turns does not defer the new turn', async () => {
  const h = createClientHarness({ options: { autoCompactTokens: 256000 } });
  h.fireHook('state.ingested', { cid: 'conv-1', data: turn(1, 50000) });
  h.setActiveModel('Gemini 4 Carbon (High)');
  h.fireHook('state.ingested', { cid: 'conv-1', data: turn(6) });
  await flush();
  assert.deepEqual(h.compactCalls, [['telemetry', 'conv-1']]);
});

test('quick edits are serialized and survive closing and reopening, including an explicit zero', async () => {
  const writes = [];
  const h = createClientHarness({ options: { autoCompactTokens: 128000 }, save: patch => {
    const wait = Promise.withResolvers();
    writes.push({ patch, ...wait });
    return wait.promise;
  } });
  const ctrl = h.ctx.__agyPeriodicModels;
  ctrl.open(h.triggerEl);
  const host = h.elementsById.get('agy-periodic-models-host');
  const click = (key, value) => {
    for (const fn of host.listeners.get('click')) fn({ target: { closest: sel =>
      sel.includes(key) ? { getAttribute: k => k === key ? value : null } : null } });
  };
  click('data-pm-preset', '256000');
  click('data-pm-select', 'gemini-4-carbon');
  click('data-pm-preset', '0');
  ctrl.close();
  await flush();
  assert.equal(writes.length, 1);
  writes[0].resolve(true);
  await flush();
  assert.equal(writes.length, 2);
  writes[1].resolve(true);
  await flush();
  ctrl.open(h.triggerEl);
  assert.equal(ctrl.resolveThreshold('Gemini 4 Neon'), 256000);
  assert.equal(ctrl.resolveThreshold('Gemini 4 Carbon'), 0);
  assert.deepEqual({ ...h.kit.options().modelAutoCompactMap }, { 'gemini-4-neon': 256000, 'gemini-4-carbon': 0 });
});

test('without a model setter native click stays untouched and helper never leaks', () => {
  const h = createClientHarness();
  h.adapter.providers = () => [];
  let stopped = false;
  for (const fn of h.docListeners.get('click')) fn({ target: h.triggerEl, preventDefault() { stopped = true; }, stopPropagation() {} });
  assert.equal(stopped, false);
  h.ctx.__agyPeriodicModels.dispose();
  assert.equal(h.ctx.__agyPeriodicModelsHelpers, undefined);
});

test('standalone native slash fallback supports nested schemas, never resends after ambiguous RPC errors', async () => {
  for (const mode of ['nested', 'unsupported', 'timeout']) {
    const h = createClientHarness({ withTelemetryCompact: false, options: { autoCompactTokens: 256000 } });
    delete h.adapter.isConversationIdleForKeepAlive;
    h.ctx.Wb = (_, value) => value;
    h.ctx.__agyNativeBindings = { commonSchemas: { TextOrScopeItemSchema: {}, ContextScopeItemSchema: {
      field: { slashCommand: { message: { fields: [{ localName: 'info', message: {} }] } } }
    } } };
    const calls = [];
    h.adapter.service = () => ({
      ...(mode === 'nested' ? {} : { compactConversation: async () => { throw Error(mode === 'timeout' ? 'timeout' : 'UNIMPLEMENTED'); } }),
      getSlashCommands: async () => ({ commands: [{ info: { name: 'compact', displayName: 'Compact' } }] }),
      sendUserCascadeMessage: async req => calls.push(req.items[0].chunk.value.scopeItem.value.info.displayName)
    });
    h.fireHook('state.ingested', { cid: 'conv-1', data: turn() });
    await flush();
    assert.deepEqual(calls, mode === 'timeout' ? [] : ['Compact']);
  }
});

test('closing the matrix delivers a finished turn once, without waiting for a subsequent poll', async () => {
  const h = createClientHarness({ options: { autoCompactTokens: 256000 } });
  const ctrl = h.ctx.__agyPeriodicModels;
  ctrl.open(h.triggerEl);
  h.setConvState(turn());
  h.fireHook('state.ingested', { cid: 'conv-1', data: turn() });
  assert.deepEqual(h.compactCalls, []);
  ctrl.close();
  await flush();
  assert.deepEqual(h.compactCalls, [['telemetry', 'conv-1']]);
  h.fireHook('conversation.afterRefresh', {});
  assert.equal(h.compactCalls.length, 1);
});

test('hidden windows and stale split layouts cannot start compaction', async () => {
  const h = createClientHarness({ options: { autoCompactTokens: 256000 } });
  h.doc.visibilityState = 'hidden';
  h.fireHook('state.ingested', { cid: 'conv-1', data: turn() });
  h.doc.visibilityState = 'visible';
  h.adapter.store = () => ({ getState: () => ({ multiConvoLayout: {
    rootNode: { type: 'split', children: [{ type: 'pane', cascadeId: 'previous' }] }
  } }) });
  h.fireHook('state.ingested', { cid: 'previous', data: turn() });
  await flush();
  assert.deepEqual(h.compactCalls, []);
});

test('clear all is serialized behind a pending rule save and wins after it returns', async () => {
  const writes = [];
  const h = createClientHarness({
    options: { modelAutoCompactMap: { 'gemini-4-carbon': 320000 } },
    save: patch => {
      const gate = Promise.withResolvers();
      writes.push({ patch, ...gate });
      return gate.promise;
    }
  });
  const ctrl = h.ctx.__agyPeriodicModels;
  ctrl.open(h.triggerEl);
  const host = h.elementsById.get('agy-periodic-models-host');
  for (const fn of host.listeners.get('click')) {
    fn({ target: { closest: sel => sel.includes('data-pm-preset') ? { getAttribute: () => '256000' } : null } });
  }
  ctrl.close();
  const buttons = [];
  const make = (type, props) => {
    if (props?.['data-testid'] === 'agy-periodic-clear-rules') buttons.push(props);
    if (typeof type === 'function') return type(props);
    return null;
  };
  h.settingsGroups[0].spec.groups[0].render({ h: make }, {
    h: make, R: {}, text: s => s, settingsSection() {}, toggle() {}, labelWithTip() {}, renderNumBox() {},
    options: h.kit.options(), env: { change: h.kit.changeSettings }
  });
  buttons[0].onClick();
  await flush();
  assert.equal(writes.length, 1, 'do not race the pending write');
  writes[0].resolve(true);
  await flush();
  assert.equal(writes.length, 2);
  assert.deepEqual(Object.keys(writes[1].patch.modelAutoCompactMap), []);
  writes[1].resolve(true);
  await flush();
  assert.equal(ctrl.resolveThreshold('Gemini 4 Neon'), 0);
  assert.deepEqual(Object.keys(h.kit.options().modelAutoCompactMap), []);
});

test('changing theme does not defer an eligible completed turn', async () => {
  const h = createClientHarness({ options: { autoCompactTokens: 256000 } });
  h.setConvState(turn());
  h.setOptions({ periodicMatrixTheme: 'light' });
  h.fireHook('conversation.afterRefresh', {});
  await flush();
  assert.deepEqual(h.compactCalls, [['telemetry', 'conv-1']]);
});

test('model aliases share thresholds without losing effort choices, model versions or planner identities', () => {
  assert.equal(normalizeModelFamilyKey('MiniMax'), 'minimax');
  assert.equal(normalizeModelFamilyKey('Gemini Neon（极高）'), 'gemini-4-neon');
  assert.equal(normalizeModelFamilyKey('Gemini Neon 低'), 'gemini-4-neon');
  assert.equal(resolveModelAutoCompactThreshold('Gemini 4 Neon', { modelAutoCompactMap: { 'gemini-neon': 500000 } }), 500000);
  assert.notEqual(normalizeModelFamilyKey('Orchestrator (Claude Opus 5.5)'), normalizeModelFamilyKey('Orchestrator (Claude Sonnet 5.5)'));
  const catalog = buildPeriodicModelCatalog(['Gemini 3.5 Flash (Extra Low)', 'Gemini 3.5 Flash (Low)', 'Gemini 3.5 Flash (High)'].map(label => ({ label })));
  assert.deepEqual(catalog.externals[0].orderedEfforts, ['xlow', 'low', 'high']);
  const h = createClientHarness();
  h.adapter.capabilities = () => ({ models: [{ label: 'Gemini 5 Neon' }, { label: 'Gemini 5 Cerium' }, { label: 'Gemini 5 Europium' }] });
  const ctrl = h.ctx.__agyPeriodicModels;
  ctrl.open(h.triggerEl);
  const output = h.elementsById.get('agy-periodic-models-host').innerHTML;
  for (const key of ['gemini-4-neon', 'gemini-5-neon', 'gemini-5-cerium', 'gemini-5-europium']) {
    assert.ok(output.includes('data-pm-select="' + key + '"'), key);
  }
  h.setOptions({ periodicModelPicker: false });
  assert.equal(ctrl.isOpen(), false);
  ctrl.dispose();
});

test('model matrix reads the enabled short-window bucket, separates Helium from Carbon and rejects stale account replies', async () => {
  const h = createClientHarness();
  const selector = h.adapter.providers(h.triggerEl)[0].value;
  selector.modelOptions.push({ label: 'Orchestrator (Helium)' });
  h.setActiveModel('Orchestrator (Helium)');
  const pending = [];
  h.adapter.retrieveUserQuotaSummary = () => new Promise(resolve => pending.push(resolve));
  const ctrl = h.ctx.__agyPeriodicModels;
  ctrl.open(h.triggerEl);
  ctrl.close();
  ctrl.open(h.triggerEl);
  const reply = fraction => ({ groups: [
    { displayName: 'Carbon', buckets: [{ bucketId: 'carbon', remainingFraction: 0.18 }] },
    { displayName: 'Gemini', buckets: [{ bucketId: 'gemini-weekly', remainingFraction: 0.42 },
      { bucketId: 'gemini-disabled', disabled: true, remainingFraction: 0.09 },
      { bucketId: 'gemini', remaining: { case: 'remainingFraction', value: fraction } }] }
  ] });
  pending[1](reply(0.73));
  await flush();
  pending[0](reply(0.27));
  await flush();
  const output = h.elementsById.get('agy-periodic-models-host').innerHTML;
  assert.ok(output.includes('<strong>73%</strong>'));
  assert.ok(!output.includes('<strong>27%</strong>'));
  ctrl.dispose();
});

test('model search highlights external and orchestrator choices as well as element cells', () => {
  const h = createClientHarness();
  const ctrl = h.ctx.__agyPeriodicModels;
  ctrl.open(h.triggerEl);
  const host = h.elementsById.get('agy-periodic-models-host');
  const pills = ['claude opus 5.5','orchestrator (carbon)'].map(name => ({ dataset: {}, getAttribute: () => name }));
  host.querySelectorAll = sel => sel === '.agy-pm-fpill' ? pills : [];
  for (const value of ['Opus','Carbon','']) {
    for (const fn of host.listeners.get('input')) {
      fn({ target: { getAttribute: key => key === 'data-pm-search' ? 'true' : null, value } });
    }
    assert.deepEqual(pills.map(p => p.dataset.dim), [String(value === 'Carbon'),String(value === 'Opus')]);
  }
  ctrl.dispose();
});

test('a family opens with the effort in use, then the server default, then High', () => {
  const all = ['low', 'medium', 'high', 'xhigh'];
  assert.equal(resolvePeriodicDefaultEffort(all, 'xhigh', 'medium'), 'xhigh', 'the effort in use carries over');
  assert.equal(resolvePeriodicDefaultEffort(['low', 'medium', 'high'], 'xhigh', 'medium'), 'medium', 'the server default replaces an effort the family lacks');
  assert.equal(resolvePeriodicDefaultEffort(['low', 'medium', 'high'], 'xhigh', ''), 'high');
  assert.equal(resolvePeriodicDefaultEffort(['low', 'medium'], '', 'xhigh'), 'low', 'an unsupported default falls through');
  assert.equal(resolvePeriodicDefaultEffort([], 'high', 'high'), '');
});

test('the server default comes from the longest matching group', () => {
  const groups = { 'gemini-3-flash': { defaultThinkingSuffix: 'HIGH' }, 'gemini-3-flash-lite': { defaultThinkingSuffix: 'low' } };
  assert.equal(serverDefaultEffort(groups, 'gemini-3-flash-lite-medium'), 'low');
  assert.equal(serverDefaultEffort(groups, 'gemini-3-flash-medium'), 'high');
  assert.equal(serverDefaultEffort(groups, 'gemini-3-flashy'), '');
  assert.equal(serverDefaultEffort(undefined, undefined), '');
});

test('orchestrator keeps planner selection independent from the executor and only links known elements', () => {
  const option = {label:'Orchestrator (Neon)'};
  const planner = {label:'Gemini 4 Carbon', value:1427};
  const unknown = buildPeriodicModelCatalog([option], [planner]);
  assert.ok(unknown.compounds.every(m => !m.atoms && !m.shortLabel.includes('+H')));
  const carbon = buildPeriodicModelCatalog([option], [planner], 'Gemini 4 Carbon (High)');
  assert.deepEqual(carbon.byFamily.get('orchestrator-neon').atoms, ['Ne','C']);
  assert.equal(carbon.byFamily.get('orchestrator-neon').defaultOption, option);
  assert.equal(carbon.byFamily.get('orchestrator-carbon').defaultOption, planner);
  const claude = buildPeriodicModelCatalog([option], [planner], 'Claude Opus 5.5');
  assert.ok(claude.compounds.every(m => !m.atoms && m.shortLabel.includes('Claude Opus 5.5')));
});

test('picker reads Antigravity executor preference on every open and respects server defaults', () => {
  const h = createClientHarness();
  const selector = h.adapter.providers(h.triggerEl)[0].value;
  selector.modelOptions.push({ label:'Orchestrator (Neon)' });
  selector.orchestratorExecutors = [{value:1525,label:'Gemini 4 Hydrogen'}, {value:1427,label:'Gemini 4 Carbon'}];
  let selected = 1427;
  h.adapter.providers = () => [{value:selector},{value:{getState:()=>({getPrefValue:key=>key==='orchestratorExecutorModel'?selected:null})}}];
  h.setActiveModel('Orchestrator (Neon)');
  const ctrl = h.ctx.__agyPeriodicModels;
  const read = () => {
    ctrl.open(h.triggerEl);
    const output = h.elementsById.get('agy-periodic-models-host').innerHTML;
    ctrl.close();
    return output;
  };
  try {
    assert.ok(read().includes('Ne+C'));
    selected = 1525;
    assert.ok(read().includes('Ne+H'));
    selected = 9999;
    assert.ok(!read().includes('Ne+H'));
    selected = 1427;
    selector.orchestratorPick = {model:'default'};
    assert.ok(!read().includes('Ne+C'));
  } finally { ctrl.dispose(); }
});
