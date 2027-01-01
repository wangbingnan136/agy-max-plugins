import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { coreUrl } from '../scripts/core-path.mjs';

const busSource = readFileSync(coreUrl('packages/core/client-bus.js'), 'utf8');
const nativeUiSource = readFileSync(coreUrl('lib/native-ui.js'), 'utf8');
const telemetryClientSource = readFileSync(new URL('../plugins/telemetry/telemetry-client.js', import.meta.url), 'utf8');

// A tiny host: one composer card, one model selector, and RPC replies the client understands.
function harness({ requests = [], cacheDropRates } = {}) {
  const calls = [];
  const hookMarks = [];
  let observerCb = null;
  let intervalFn = null;
  let mountTimer = null;
  const rendered = [];
  const rootEl = () => ({ dataset: {}, isConnected: false, append() {}, setAttribute() {}, remove() {}, addEventListener() {} });
  const card = { isConnected: true, nextSibling: null, querySelector: () => null, querySelectorAll: () => [], closest: sel => sel === '.surface-composer-card' ? card : null };
  const model = { isConnected: true, nextSibling: null, textContent: 'Gemini 4 Carbon', closest: sel => sel === '.surface-composer-card' ? card : null };
  const stripHost = {
    isConnected: true,
    insertBefore(node) { node.isConnected = true; node.parentElement = stripHost; },
    append(node) { node.isConnected = true; }
  };
  card.parentElement = stripHost;
  const document = {
    title: 'Test - Antigravity',
    readyState: 'complete',
    head: rootEl(), body: rootEl(),
    documentElement: { toggleAttribute() {}, setAttribute() {}, removeAttribute() {}, style: { removeProperty() {} } },
    createElement: rootEl,
    querySelector: sel => sel === '.surface-composer-card' ? card : null,
    querySelectorAll: sel => sel === '[data-testid="model-selector-trigger"]' ? [model] : [],
    addEventListener() {}, removeEventListener() {}
  };
  const h = (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children }, children });
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: h,
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect() {}, useLayoutEffect() {}, useRef: value => ({ current: value }), useId: () => 'id-1',
    useSyncExternalStore: (_sub, get) => get()
  };
  const Simple = ({ children }) => h('div', null, children);
  const settings = { enabled: true, language: 'en', contextRing: true, composerCachePill: Boolean(cacheDropRates), speedStats: false, composerQuota: false, stallHintMinutes: 0, timing: false, progress: false, overviewQuota: false, subagentTelemetry: false };
  const context = vm.createContext({
    document, location: { pathname: '/c/conv-1', search: '' }, navigator: { userAgent: 'Antigravity/2.40.0' },
    MutationObserver: class { constructor(cb) { observerCb = cb; } observe() {} disconnect() {} },
    setInterval: fn => { intervalFn = fn; return 1; }, clearInterval() {},
    setTimeout: (fn, ms) => { if (ms === 24) mountTimer = fn; return 1; }, clearTimeout() {},
    AbortController, URL, URLSearchParams, queueMicrotask, console,
    React,
    ReactDOM: {
      createRoot(mount) {
        const entry = { mount, tree: null };
        rendered.push(entry);
        return { render(tree) { entry.tree = tree; }, unmount() {} };
      }
    },
    HC: Simple, IC: Simple, JC: Simple, KC: Simple, GC: Simple,
    Uy: ({ children, ...p }) => h('button', p, children),
    XP: p => h('input', { type: 'checkbox', ...p }),
    UP: ({ label, description, rightElement, ...p }) => h('div', p, label, description, rightElement),
    TP: Simple, VP: Simple,
    dq: ({ name }) => h('span', null, name),
    k0: Simple, Sy: Simple,
    __agyDashboard: { trackStall: () => { hookMarks.push(1); return { next: null, changed: false }; } },
    __agyNativeDefaults: settings,
    __agyInitialSettings: settings,
    __agyInstalledModules: ['telemetry', 'memory-guard', 'chat-flow', 'i18n'],
    __agyNativeAdapter: {
      wrap: el => el, installPage: () => true, composerCascadeId: () => 'conv-1', executionState: () => null,
      capabilities: () => ({ email: 'alpha@example.com' }),
      service: () => ({ retrieveUserQuotaSummary: async () => ({ response: { groups: [] } }) }),
      subagents: () => [], isConversationIdleForKeepAlive: () => true, overview: () => ({}), router: () => null
    },
    __agyPanels: env => ({ Page: () => null, Sidebar: () => null, pluginKit: { env, R: React, h, t: v => v, text: v => v, icon: () => null, useData: () => 0, resolveHealthyState: st => ({ state: st }), resolveHealthyDashboard: d => ({ dash: d }), env }, dispose() {} }),
    __agyPowertoolsHost(raw) {
      const req = JSON.parse(raw);
      calls.push(req.method);
      let reply = {};
      if (req.method === 'settings.get') reply = { ...settings };
      else if (req.method === 'state') reply = { conversationId: 'conv-1', contextWindow: { usedPercent: 42, usedTokens: 84000, maxTokens: 200000, categories: [] }, telemetry: {}, turns: [], requests, cacheDropRates };
      else if (req.method === 'quota.observe') reply = { estimates: [] };
      queueMicrotask(() => context.__agyPowertoolsReceive?.(req.id, reply));
    }
  });
  return { context, calls, hookMarks, rendered, get observerCb() { return observerCb; }, get intervalFn() { return intervalFn; }, get mountTimer() { return mountTimer; }, model };
}

function expand(node) {
  if (node == null || typeof node === 'boolean') return node;
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(expand);
  if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
  return { ...node, children: (node.children || []).map(expand) };
}

function find(node, testId) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const item of node) { const hit = find(item, testId); if (hit) return hit; } return null; }
  if (node.props?.['data-testid'] === testId) return node;
  for (const child of node.children || []) { const hit = find(child, testId); if (hit) return hit; }
  return null;
}

function latestStrip(rendered) {
  for (let i = rendered.length - 1; i >= 0; i--) {
    const tree = rendered[i].tree;
    if (tree == null) continue;
    const strip = find(expand(tree), 'agy-composer-under-strip');
    if (strip) return strip;
  }
  return null;
}

test('composer strip renders module items and runs refresh hooks only while telemetry is active', async () => {
  const h = harness();
  vm.runInContext(busSource, h.context);
  // memory-guard keeps the strip mounted through its own composer anchor, independent of telemetry.
  h.context.__agyModuleBus.registerComposerItem('memory-guard', {
    id: 'memory-pill',
    order: 40,
    render: kit => kit.h('span', { 'data-agy-memory-strip-anchor': '' }),
    hidden: () => false
  });
  vm.runInContext(telemetryClientSource, h.context);
  vm.runInContext(nativeUiSource, h.context);
  await new Promise(resolve => setImmediate(resolve));

  // Active: the plugin contributes a composer item and the context ring is on the strip.
  assert.ok(h.context.__agyModuleBus.listComposerItems().some(spec => spec.moduleId === 'telemetry'));
  const activeStrip = latestStrip(h.rendered);
  assert.ok(activeStrip, 'strip renders while telemetry is active');
  assert.ok(find(activeStrip, 'agy-context-ring-trigger'), 'context ring item rendered');

  // The conversation.refreshed hook runs the quota refresh path.
  const beforeHooks = h.hookMarks.length;
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(h.hookMarks.length > beforeHooks, 'conversation.refreshed hook ran');

  // Inactive: no composer item, no hook, but the host strip and memory slot stay.
  h.context.__agyModuleBus.unload('telemetry');
  assert.equal(h.context.__agyModuleBus.listComposerItems().some(spec => spec.moduleId === 'telemetry'), false);
  assert.doesNotThrow(() => h.observerCb([{ target: { closest: () => null } }]));
  assert.doesNotThrow(() => h.mountTimer());
  const inactiveStrip = latestStrip(h.rendered);
  assert.ok(inactiveStrip, 'strip still renders for the memory pill slot');
  assert.equal(find(inactiveStrip, 'agy-context-ring-trigger'), null);
  assert.equal(inactiveStrip.children[1]?.props?.className, 'agy-composer-under-right');

  const afterUnload = h.hookMarks.length;
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(h.hookMarks.length, afterUnload, 'no hook runs after unload');

  h.context.__agyPowertools.dispose();
});

test('ContextDetails separates subagents and /btw side chats into collapsible Plan C summary bars', async () => {
  const h = harness();
  const openedSubs = [], openedPanes = [];
  const stateSlots = [];
  let hookIdx = 0;
  h.context.React.useState = init => {
    const idx = hookIdx++;
    if (!(idx in stateSlots)) stateSlots[idx] = typeof init === 'function' ? init() : init;
    return [stateSlots[idx], next => {
      stateSlots[idx] = typeof next === 'function' ? next(stateSlots[idx]) : next;
    }];
  };
  h.context.__agyNativeDefaults = { ...h.context.__agyNativeDefaults, language: 'zh-CN', subagentTelemetry: true };
  h.context.__agyInitialSettings = { ...h.context.__agyInitialSettings, language: 'zh-CN', subagentTelemetry: true };
  h.context.__agyNativeAdapter.subagents = cid => cid === 'conv-1' ? [
    { id: 'sub-run', parentId: 'conv-1', depth: 1, title: 'UI Verification', status: 'running', stepCount: 5 },
    { id: 'sub-done', parentId: 'conv-1', depth: 1, title: 'Codebase Researcher', status: 'done', stepCount: 12 }
  ] : [];
  h.context.__agyNativeAdapter.btwTreeSnapshot = () => ({
    parentByChild: { 'btw-1': 'conv-1' },
    childrenByParent: { 'conv-1': ['btw-1'] },
    titlesByChild: { 'btw-1': 'LLM Function Calling' }
  });
  h.context.__agyNativeAdapter.openSubagent = id => { openedSubs.push(id); return true; };
  h.context.__agyNativeAdapter.activateConversationPane = id => { openedPanes.push(id); return true; };
  h.context.__agyPowertoolsHost = raw => {
    const req = JSON.parse(raw);
    h.calls.push(req.method);
    let reply = {};
    if (req.method === 'settings.get') reply = { ...h.context.__agyInitialSettings };
    else if (req.method === 'state') {
      reply = {
        conversationId: 'conv-1',
        contextWindow: {
          usedPercent: 39.1, usedTokens: 307700, maxTokens: 786432, compactions: 3,
          categories: [
            { key: 'messages', label: 'Chat Messages', tokens: 259200, percent: 33.0 },
            { key: 'subagents', label: 'Subagents', tokens: 1600, percent: 0.2 },
            { key: 'free', label: '剩余空间', tokens: 478732, percent: 60.9 }
          ]
        },
        telemetry: { totalTokens: 500000 }, turns: [], requests: []
      };
    } else if (req.method === 'subagents.stats') {
      reply = {
        items: {
          'sub-run': { conversationId: 'sub-run', modelName: 'Gemini 4 Neon', shortModel: 'Neon', contextWindow: { usedPercent: 18.4, usedTokens: 144700, maxTokens: 786432, compactions: 0 }, telemetry: { totalTokens: 620000, cacheHitPercent: 81.2, tps: 134.5 }, costUsd: 0.48 },
          'sub-done': { conversationId: 'sub-done', modelName: 'Gemini 4 Neon', shortModel: 'Neon', contextWindow: { usedPercent: 24.1, usedTokens: 189500, maxTokens: 786432, compactions: 1 }, telemetry: { totalTokens: 1200000, cacheHitPercent: 76.4, tps: 121.0 }, costUsd: 1.15 },
          'btw-1': { conversationId: 'btw-1', modelName: 'Gemini 4 Neon', shortModel: 'Neon', contextWindow: { usedPercent: 28.9, usedTokens: 227500, maxTokens: 786432, compactions: 2 }, telemetry: { totalTokens: 1400000, cacheHitPercent: 67.5, tps: 112.7 }, costUsd: 1.71 }
        }
      };
    } else if (req.method === 'quota.observe') reply = { estimates: [] };
    queueMicrotask(() => h.context.__agyPowertoolsReceive?.(req.id, reply));
  };

  vm.runInContext(busSource, h.context);
  vm.runInContext(telemetryClientSource, h.context);
  vm.runInContext(nativeUiSource, h.context);
  await new Promise(resolve => setTimeout(resolve, 20));

  const renderTree = () => {
    hookIdx = 0;
    for (let i = h.rendered.length - 1; i >= 0; i--) {
      const t = h.rendered[i].tree;
      if (t == null) continue;
      const expanded = expand(t);
      if (find(expanded, 'agy-context-breakdown')) return expanded;
    }
    return null;
  };
  const collectText = node => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    return collectText(node.children);
  };

  // Service subagents() stays strictly real subagents (never leaks /btw)
  const svcSubs = h.context.__agyModuleBus.getService('dashboard').subagents();
  assert.deepEqual(Array.from(svcSubs, s => s.id), ['sub-run', 'sub-done']);

  // Default collapsed state: running subagent auto-surfaces, idle subagent & /btw stay collapsed
  let tree = renderTree();
  assert.ok(tree, 'context breakdown rendered');
  const breakdownText = collectText(find(tree, 'agy-context-breakdown'));
  assert.ok(breakdownText.includes('子智能体说明'), 'main category clarifies static subagent defs');
  const related = find(tree, 'agy-related-contexts');
  assert.ok(related, 'related independent sessions container rendered');
  assert.equal(collectText(related).includes('\u00b7'), false, 'no middle-dot separator in telemetry UI');
  assert.ok(find(tree, 'agy-subagent-running-preview'), 'running subagent auto-surfaces while collapsed');
  assert.ok(find(tree, 'agy-subagent-ctx-sub-run'), 'running subagent row visible');
  assert.equal(find(tree, 'agy-subagent-ctx-sub-done'), null, 'idle subagent stays folded by default');
  assert.ok(find(tree, 'agy-btw-contexts'), '/btw summary bar rendered separately');
  assert.equal(find(tree, 'agy-btw-ctx-btw-1'), null, 'idle /btw stays folded by default');

  // Clicking running subagent jumps via openSubagent
  find(tree, 'agy-subagent-ctx-sub-run').props.onClick();
  assert.deepEqual(openedSubs, ['sub-run']);

  // Toggle both accordions open -> idle subagent and /btw details appear
  find(tree, 'agy-subagent-summary-toggle').props.onClick();
  find(tree, 'agy-btw-summary-toggle').props.onClick();
  tree = renderTree();
  assert.ok(find(tree, 'agy-subagent-expanded-list'));
  assert.ok(find(tree, 'agy-subagent-ctx-sub-done'), 'idle subagent visible after expand');
  assert.ok(find(tree, 'agy-btw-expanded-list'));
  const btwRow = find(tree, 'agy-btw-ctx-btw-1');
  assert.ok(btwRow, '/btw item visible after expand');
  btwRow.props.onClick();
  assert.deepEqual(openedPanes, ['btw-1']);

  h.context.__agyPowertools.dispose();
});

test('custom per-model context window cap replaces the server cap in the ring and popover', async () => {
  const h = harness();
  h.model.textContent = 'Gemini 4 Carbon (High)';
  const settings = { ...h.context.__agyInitialSettings, contextWindowOverrides: { 'gemini 4 carbon': 400000 } };
  h.context.__agyNativeDefaults = settings;
  h.context.__agyInitialSettings = settings;
  const saved = [];
  const host = h.context.__agyPowertoolsHost;
  h.context.__agyPowertoolsHost = raw => {
    const req = JSON.parse(raw);
    if (req.method === 'settings.get') return queueMicrotask(() => h.context.__agyPowertoolsReceive?.(req.id, { ...settings }));
    if (req.method === 'telemetry.contextCap') {
      const { modelKey, tokens } = req.payload;
      if (tokens == null) delete settings.contextWindowOverrides[modelKey];
      else settings.contextWindowOverrides[modelKey] = tokens;
      saved.push({ contextWindowOverrides: { ...settings.contextWindowOverrides } });
      return queueMicrotask(() => h.context.__agyPowertoolsReceive?.(req.id, { ok: true }));
    }
    if (req.method !== 'settings.set') return host(raw);
    assert.deepEqual(req.payload.settings, {});
    queueMicrotask(() => h.context.__agyPowertoolsReceive?.(req.id, { ...settings, ...req.payload?.settings }));
  };
  vm.runInContext(busSource, h.context);
  vm.runInContext(telemetryClientSource, h.context);
  vm.runInContext(nativeUiSource, h.context);
  await new Promise(resolve => setTimeout(resolve, 20));
  const effects = [];
  h.context.React.useEffect = fn => effects.push(fn);

  const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : text(node.children);
  const strip = latestStrip(h.rendered);
  // Server says 84k / 200k = 42%; the 400k cap for this model (any effort) makes it 21%.
  assert.match(text(find(strip, 'agy-context-ring-trigger')), /21%/);
  assert.match(text(find(strip, 'agy-context-breakdown')), /400\.0k/);
  const input = find(strip, 'agy-context-cap-input');
  assert.equal(input.props.defaultValue, '400');
  assert.equal(input.props.placeholder, '200');

  const type = value => { const target = { value }; input.props.onChange({ currentTarget: target }); return target; };
  const blur = value => { const target = type(value); input.props.onBlur({ currentTarget: target }); return target.value; };
  // Typing and then closing the popover (unmount, no blur) still saves.
  type('780');
  effects.map(fn => fn()).forEach(cleanup => typeof cleanup === 'function' && cleanup());
  assert.equal(blur('abc'), '400', 'bad input snaps back');
  blur('1m');
  blur('');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), [
    { contextWindowOverrides: { 'gemini 4 carbon': 780000 } },
    { contextWindowOverrides: { 'gemini 4 carbon': 1000000 } },
    { contextWindowOverrides: {} }
  ]);

  h.context.__agyPowertools.dispose();
});

async function verifyPassiveQuotaSync(legacyCore) {
  const h = harness();
  let quotaCalls = 0;
  let nowMs = 1_700_000_000_000;
  const toasts = [];
  const dashMod = await import('../scripts/core-path.mjs').then(({ coreUrl: cu }) => import(cu('lib/dashboard.mjs')));
  const acctMod = await import('../scripts/core-path.mjs').then(({ coreUrl: cu }) => import(cu('lib/account-helpers.mjs')));

  h.context.Date = class extends Date {
    static now() { return nowMs; }
  };
  h.context.document.visibilityState = 'visible';
  h.context.__agyDashboard = {
    ...dashMod,
    trackStall: () => ({ next: null, changed: false })
  };
  h.context.__agyAccounts = { ...acctMod };
  if (legacyCore) {
    delete h.context.__agyAccounts.mergeQuotaGroupsByWindow;
    delete h.context.__agyAccounts.shouldSyncQuotaSummary;
  }
  h.context.__agyNativeAdapter.store = () => ({
    getState: () => ({
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.77 } }
          ]
        }
      },
      trajectorySummaries: { summaries: { 'conv-1': { stepCount: 3, lastModifiedTime: { seconds: 100 } } } }
    })
  });
  h.context.__agyNativeAdapter.service = () => ({
    retrieveUserQuotaSummary: async () => {
      quotaCalls++;
      return {
        response: {
          groups: [{
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.92 }, remainingFraction: 0.92, resetTimeMs: nowMs + 3600_000 },
              { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.6, resetTimeMs: nowMs + 5 * 86400_000 },
              { bucketId: 'gemini-extra-5h', window: '5h', disabled: true, remainingFraction: 0.1 }
            ]
          }]
        }
      };
    }
  });
  let liveExec = { lastStepIndex: 1, live: { lastCase: 'plannerResponse' } };
  h.context.__agyNativeAdapter.executionState = () => liveExec;

  vm.runInContext(busSource, h.context);
  vm.runInContext(telemetryClientSource, h.context);
  vm.runInContext(nativeUiSource, h.context);
  h.context.__agyModuleBus.registerNotificationSink?.('test-sink', p => toasts.push(p));
  await new Promise(resolve => setTimeout(resolve, 20));

  // First refresh triggers cold-start quota sync and overlays live 5h (0.77) while keeping weekly (0.6)
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(quotaCalls, 1, 'cold start fetches once');
  const acct = h.context.__agyModuleBus.getService('dashboard').account();
  assert.equal(acct.groups[0].buckets[0].remainingFraction, 0.77, 'live 5h score wins over stale 0.92');
  assert.equal(acct.groups[0].buckets[0].remaining.value, 0.77, 'protobuf-style bucket agrees with the flattened quota');
  assert.equal(acct.groups[0].buckets[1].remainingFraction, 0.6, 'weekly bucket stays preserved');
  assert.equal(acct.groups[0].buckets[2].remainingFraction, 0.1, 'disabled bucket stays preserved');

  // Idle 10 minutes later with zero consumption/activity change -> strictly 0 additional quota calls
  nowMs += 600_000;
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(quotaCalls, 1, 'idle window triggers 0 background quota requests');

  // Transient Eligibility Check flash that clears within 3s produces 0 error toasts
  const origNotify = h.context.__agyModuleBus;
  assert.ok(origNotify);
  const announced = [];
  const origClassify = h.context.__agyDashboard.classifyRetryReason;
  h.context.__agyDashboard.classifyRetryReason = raw => {
    const res = origClassify(raw);
    announced.push(res?.code);
    return res;
  };
  liveExec = { lastStepIndex: 2, live: { lastCase: 'errorMessage', errorText: 'Eligibility Check: not currently available in your location' } };
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(announced, [], 'transient Eligibility Check held during 8s grace window');

  nowMs += 3000;
  liveExec = { lastStepIndex: 3, live: { lastCase: 'plannerResponse' } };
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(announced, [], 'cleared Eligibility Check never announces');

  // Persistent Eligibility Check lasting >= 8s announces normally
  liveExec = { lastStepIndex: 4, live: { lastCase: 'errorMessage', errorText: 'Eligibility Check: not currently available in your location' } };
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(announced, [], 'first tick starts 8s timer');
  nowMs += 8500;
  h.intervalFn();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(announced, ['region'], 'persistent Eligibility Check notifies after 8s');

  h.context.__agyPowertools.dispose();
}

test('telemetry merges live quota, stays idle-quiet, and holds transient Eligibility Check errors', () => verifyPassiveQuotaSync(false));
test('telemetry retains the same behavior when the core lacks the new quota helpers', () => verifyPassiveQuotaSync(true));

async function verifyQuotaOverlayWithReleasedHelper() {
  const h = harness();
  const now = 1_700_000_000_000;
  const dashMod = await import('../scripts/core-path.mjs').then(({ coreUrl }) => import(coreUrl('lib/dashboard.mjs')));
  const acctMod = await import('../scripts/core-path.mjs').then(({ coreUrl }) => import(coreUrl('lib/account-helpers.mjs')));
  h.context.Date = class extends Date { static now() { return now; } };
  h.context.document.visibilityState = 'visible';
  h.context.__agyDashboard = { ...dashMod, trackStall: () => ({ next: null, changed: false }) };
  h.context.__agyAccounts = { ...acctMod };
  h.context.__agyNativeAdapter.store = () => ({
    getState: () => ({
      userStatus: { cascadeModelConfigData: { clientModelConfigs: [
        { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.1, resetTimeMs: now - 3600_000 } },
        { label: 'Gemini 4 Argon', quotaInfo: { remainingFraction: 0.85, resetTimeMs: now + 3600_000 } }
      ] } }
    })
  });
  h.context.__agyNativeAdapter.service = () => ({
    retrieveUserQuotaSummary: async () => ({
      fetchedAtMs: now + 1000,
      response: { groups: [{
        displayName: 'Gemini Models',
        buckets: [
          { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.8 }, remainingFraction: 0.8, resetTimeMs: now + 3600_000 },
          { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.6, resetTimeMs: now + 86400_000 },
          { bucketId: 'gemini-extra-5h', window: '5h', disabled: true, remainingFraction: 0.1 }
        ]
      }] }
    })
  });
  vm.runInContext(busSource, h.context);
  vm.runInContext(telemetryClientSource, h.context);
  vm.runInContext(nativeUiSource, h.context);
  await new Promise(resolve => setTimeout(resolve, 20));
  await h.context.__agyModuleBus.getService('dashboard').refreshAccount(true);
  const groups = h.context.__agyModuleBus.getService('dashboard').account().groups;
  assert.equal(groups[0].buckets[0].remainingFraction, 0.85, 'plugin uses the valid live cycle even with the released buggy core helper');
  assert.equal(groups[0].buckets[0].remaining.value, 0.85, 'protobuf-style bucket agrees with the flattened quota');
  assert.equal(groups[0].buckets[0].remainingFraction > 0.1, true, 'the expired 10 percent value cannot mask valid live data');
  assert.equal(groups[0].buckets[0].resetTimeMs, now + 3600_000, 'a valid live cycle still updates the reset timestamp');
  assert.equal(groups[0].buckets[1].remainingFraction, 0.6, 'weekly bucket remains preserved');
  assert.equal(groups[0].buckets[2].remainingFraction, 0.1, 'disabled bucket remains preserved');
  h.context.__agyPowertools.dispose();
}

test('telemetry rejects expired live quota when the installed core still has the released merge helper', () => verifyQuotaOverlayWithReleasedHelper());

async function verifyQuotaResponseRace(legacyCore) {
  const h = harness();
  let now = 1_700_000_000_000;
  let quotaCalls = 0;
  let resolveEarlier;
  const dashMod = await import('../scripts/core-path.mjs').then(({ coreUrl }) => import(coreUrl('lib/dashboard.mjs')));
  const acctMod = await import('../scripts/core-path.mjs').then(({ coreUrl }) => import(coreUrl('lib/account-helpers.mjs')));
  h.context.Date = class extends Date { static now() { return now; } };
  h.context.document.visibilityState = 'visible';
  h.context.__agyDashboard = { ...dashMod, trackStall: () => ({ next: null, changed: false }) };
  h.context.__agyAccounts = { ...acctMod };
  if (legacyCore) {
    delete h.context.__agyAccounts.mergeQuotaGroupsByWindow;
    delete h.context.__agyAccounts.shouldSyncQuotaSummary;
  }
  h.context.__agyNativeAdapter.store = () => ({ getState: () => ({ userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } }) });
  const response = fraction => ({
    response: { groups: [{ displayName: 'Gemini Models', buckets: [
      { bucketId: 'gemini-5h', window: '5h', remainingFraction: fraction, resetTimeMs: now + 3600_000 },
      { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.6, resetTimeMs: now + 86400_000 }
    ] }] }
  });
  h.context.__agyNativeAdapter.service = () => ({
    retrieveUserQuotaSummary: async () => {
      quotaCalls++;
      if (quotaCalls === 1) return new Promise(resolve => { resolveEarlier = resolve; });
      return { ...response(0.8), fetchedAtMs: now + 1000 };
    }
  });
  vm.runInContext(busSource, h.context);
  vm.runInContext(telemetryClientSource, h.context);
  vm.runInContext(nativeUiSource, h.context);
  await new Promise(resolve => setTimeout(resolve, 20));
  const service = h.context.__agyModuleBus.getService('dashboard');
  await service.refreshAccount(true);
  assert.equal(service.account().groups[0].buckets[0].remainingFraction, 0.8, 'newer response renders first');
  assert.equal(service.accountFetchedAt(), now + 1000, 'fetch timestamp remains the rendered snapshot timestamp');
  resolveEarlier({ ...response(0.3), fetchedAtMs: now - 1000 });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(service.account().groups[0].buckets[0].remainingFraction, 0.8, 'earlier fetch arriving last cannot overwrite the newer response');
  assert.equal(service.account().groups[0].buckets[1].remainingFraction, 0.6, 'weekly quota remains intact after the race');
  await service.refreshAccount(true);
  assert.equal(service.account().groups[0].buckets[0].remainingFraction, 0.8, 'cooldown timing stays unchanged after the stale reply is ignored');
  h.context.__agyPowertools.dispose();
}

test('an account change invalidates the previous quota cache, live signals and in-flight requests', async context => {
  const fixture = harness();
  const client = fixture.context;
  const now = 1_700_000_000_000;
  client.Date = class extends Date { static now() { return now; } };
  client.document.visibilityState = 'visible';
  client.__agyAccounts = { ...await import(coreUrl('lib/account-helpers.mjs')) };
  const summary = fraction => ({ groups: [{ displayName: 'Gemini Models', buckets: [
    { bucketId: 'gemini-5h', remainingFraction: fraction, resetTimeMs: now + 3600_000 }
  ] }] });
  let email = 'first@example.test';
  let live = 0.25;
  const pending = Promise.withResolvers();
  const previous = Promise.withResolvers();
  const observed = [];
  client.__agyNativeAdapter.capabilities = () => ({ email });
  client.__agyNativeAdapter.store = () => ({ getState: () => ({
    modelQuotaApi: { queries: { cached: { data: summary(0.25), fulfilledTimeStamp: now - 5000 } } },
    userStatus: { cascadeModelConfigData: { clientModelConfigs: [
      { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: live, resetTimeMs: now + 3600_000 } }
    ] } }
  }) });
  client.__agyNativeAdapter.service = () => ({
    retrieveUserQuotaSummary: async options => {
      observed.push([email, options.forceRefresh]);
      return email === 'first@example.test' ? previous.promise : pending.promise;
    }
  });
  for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, client);
  context.after(() => client.__agyPowertools.dispose());
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick();
  const service = client.__agyModuleBus.getService('dashboard');
  const reading = () => service.account()?.groups[0].buckets[0].remainingFraction;
  assert.equal(reading(), 0.25);
  const inFlight = service.refreshAccount(true);
  await tick();
  email = 'second@example.test';
  fixture.intervalFn();
  await tick();
  assert.equal(service.account(), null);
  assert.deepEqual(observed.at(-1), [email, true]);
  pending.resolve({ response: summary(0.90), fetchedAtMs: now });
  await tick();
  previous.resolve({ response: summary(0.25), fetchedAtMs: now + 1 });
  await inFlight;
  fixture.intervalFn();
  await tick();
  assert.equal(reading(), 0.90);
  live = 0.83;
  fixture.intervalFn();
  await tick();
  assert.equal(reading(), 0.83);
});

test('quota refresh keeps matching estimates, not skipped, expired or late replacements', async t => {
  const h = harness(), client = h.context;
  const now = 1_700_000_000_000;
  client.Date = class extends Date { static now() { return now; } };
  const bucketId = 'gemini-weekly', resetTimeMs = now + 86400_000;
  const estimate = { bucketId, resetTimeMs, cycleStartMs: now - 3600_000, estimateUsd: 80 };
  const summary = reset => ({ groups: [{ buckets: [{ bucketId, remainingFraction: 0.7, ...reset }] }] });
  let response = summary({ resetTime: { seconds: resetTimeMs / 1000 } });
  let cached = { data: response, fulfilledTimeStamp: now - 1 };
  client.__agyNativeAdapter.store = () => ({ getState: () => ({ modelQuotaApi: { queries: { cached } } }) });
  client.__agyNativeAdapter.retrieveUserQuotaSummary = async () => ({ response, fetchedAtMs: now });
  const host = client.__agyPowertoolsHost;
  let reply;
  client.__agyPowertoolsHost = raw => {
    const req = JSON.parse(raw);
    if (req.method !== 'quota.observe') return host(raw);
    reply = data => client.__agyPowertoolsReceive(req.id, data);
  };
  for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, client);
  t.after(() => client.__agyPowertools.dispose());
  const dash = client.__agyModuleBus.getService('dashboard');
  async function refresh(expected, result) {
    const pending = dash.refreshAccount(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dash.estimates()[0]?.cycleStartMs, expected, 'while quota.observe is pending');
    reply(result);
    await pending;
  }
  await refresh(undefined, { estimates: [estimate] });
  response = summary({ resetTimeMs });
  await refresh(estimate.cycleStartMs, { skipped: true, estimates: [] });
  await refresh(estimate.cycleStartMs, { estimates: 'invalid' });
  assert.equal(dash.estimates()[0].estimateUsd, 80);
  response = summary({ resetTimeMs: resetTimeMs + 86400_000 });
  const next = { ...estimate, resetTimeMs: resetTimeMs + 86400_000, cycleStartMs: now - 1000 };
  await refresh(undefined, { estimates: [next] });
  const late = dash.refreshAccount(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(dash.estimates()[0].cycleStartMs, next.cycleStartMs);
  cached = { data: summary({ resetTimeMs: resetTimeMs + 2 * 86400_000 }), fulfilledTimeStamp: now + 1 };
  h.intervalFn();
  assert.equal(dash.estimates().length, 0, 'new passive window drops the old estimate');
  reply({ estimates: [next] });
  await late;
  assert.equal(dash.estimates().length, 0, 'late observation cannot restore an old window');
  response = summary({ resetTimeMs: now - 1 });
  client.__agyNativeAdapter.retrieveUserQuotaSummary = async () => ({ response, fetchedAtMs: now + 2 });
  await refresh(undefined, { estimates: [{ ...estimate, resetTimeMs: now - 1 }] });
  assert.equal(dash.estimates().length, 0, 'even a fresh response cannot revive expired quota');
});

test('telemetry ignores an earlier quota response that arrives after a newer fetch', () => verifyQuotaResponseRace(false));
test('telemetry keeps response race protection without the new core helpers', () => verifyQuotaResponseRace(true));

test('opening a conversation directly shows cache costs before loading the dashboard', async t => {
  const now = Date.now();
  const requests = [0, 1].map(i => ({
    id: String(i), conversationId: 'conv-1', model: 'Gemini 4 Carbon', timestampMs: now - (i ? 3000 : 33000),
    inputTokens: i ? 100000 : 5000, cacheReadTokens: i ? 0 : 95000
  }));
  const h = harness({ requests, cacheDropRates: [{ model: 'gemini-4-carbon', input: 4, cache: 0.2 }] });
  Object.assign(h.context.__agyDashboard, await import('../plugins/telemetry/lib/cache.mjs'));
  for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, h.context);
  t.after(() => h.context.__agyPowertools.dispose());
  await new Promise(resolve => setImmediate(resolve));
  const card = find(latestStrip(h.rendered), 'agy-cache-drop-attribution');
  assert.ok(card);
  assert.match(JSON.stringify(card), /0\.38/);
  assert.equal(h.calls.includes('dashboard'), false);
});

test('telemetry hot update with the older chat route supplements zero-cost replies once per input stamp', async t => {
  const h = harness();
  Object.assign(h.context.__agyDashboard, await import('../plugins/telemetry/lib/cache.mjs'));
  const settings = { ...h.context.__agyInitialSettings, speedStats: true };
  const turn = { id: 'one', model: 'Gemini 4 Carbon', timestampMs: Date.now() - 1000, inputTokens: 100000 };
  const data = { conversationId: 'conv-1', _inputStamp: 'one', contextWindow: { categories: [] }, telemetry: {}, requests: [turn], turns: [], costUsd: 0 };
  h.context.__agyPowertoolsHost = raw => {
    const req = JSON.parse(raw);
    h.calls.push(req.method);
    let reply = {};
    if (req.method === 'settings.get') reply = settings;
    if (req.method === 'state') reply = { ...data };
    if (req.method === 'telemetry.state') {
      assert.equal(req.payload.metricsOnly, true);
      reply = { conversationId: 'conv-1', costUsd: 0.40, modelCacheTtls: {}, cacheDropRates: [], _stamp: 'new' };
    }
    queueMicrotask(() => h.context.__agyPowertoolsReceive?.(req.id, reply));
  };
  for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, h.context);
  t.after(() => h.context.__agyPowertools.dispose());
  await new Promise(resolve => setImmediate(resolve));
  h.intervalFn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls.filter(c => c === 'telemetry.state').length, 1);
  const stats = find(latestStrip(h.rendered), 'agy-session-stats');
  assert.match(JSON.stringify(stats), /0\.40/);
});

test('a Remote Control snapshot is sent again until the core has answered for it', async t => {
  const h = harness();
  Object.assign(h.context.__agyDashboard, await import('../plugins/telemetry/lib/cache.mjs'));
  const cid = 'rc~inst123~550e8400';
  const settings = { ...h.context.__agyInitialSettings, speedStats: true };
  const turn = { id: 'one', model: 'Gemini 4 Carbon', timestampMs: Date.now() - 1000, inputTokens: 100000 };
  h.context.location.pathname = `/c/${cid}`;
  const sent = [];
  const marked = { oversized: true, steps: [] };
  const oversized = { steps: [{ content: '"'.repeat(1100000) }] };
  Object.assign(h.context.__agyNativeAdapter, {
    composerCascadeId: () => cid,
    fetchRemoteTrajectory: async () => ({
      rev: sent.length < 5 ? 7 : 8,
      data: sent.length === 0 ? oversized : sent.length === 1 ? marked : { conversationId: cid, steps: [] }
    })
  });
  h.context.__agyPowertoolsHost = raw => {
    const req = JSON.parse(raw);
    let reply = {};
    if (req.method === 'settings.get') reply = settings;
    // Earlier cores also request the path prefix "rc". Only the full ID has a transcript.
    if (req.method === 'state' && req.payload.conversationId === cid) reply = { conversationId: cid, contextWindow: { categories: [] }, telemetry: {}, requests: [turn], turns: [], costUsd: 0 };
    if (req.method === 'telemetry.state') {
      sent.push(req.payload.remoteTrajectory?.rev ?? null);
      if (sent.length === 1) reply = { _degraded: true };
      else if (sent.length === 2) reply = { error: 'timeout' };
      else if (sent.length === 3) reply = { conversationId: 'other', modelCacheTtls: {} };
      else if (sent.length === 4) reply = { _degraded: true };
      else if (sent.length === 6) reply = { unchanged: true, conversationId: 'other', _stamp: 'old' };
      else reply = { conversationId: cid, costUsd: 0.40, modelCacheTtls: {}, cacheDropRates: [] };
    }
    queueMicrotask(() => h.context.__agyPowertoolsReceive?.(req.id, reply));
  };
  for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, h.context);
  t.after(() => h.context.__agyPowertools.dispose());
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 9; i++) { h.intervalFn(); await new Promise(resolve => setImmediate(resolve)); }
  assert.deepEqual(sent.slice(0, 5), [null, null, 7, 7, 7], 'exclude marked data and retry invalid replies');
  assert.deepEqual(sent.slice(5, 7), [8, 8], 'an unrelated unchanged reply cannot acknowledge revision 8');
  assert.ok(sent.length > 7 && sent.slice(7).every(rev => rev === null), 'omit that revision only after a valid reply');
});

for (const switchAccount of [false, true]) {
  test('late quota replies cannot overwrite a newer refresh' + (switchAccount ? ' after switching accounts' : ''), async t => {
    const { context } = harness();
    context.Date = class extends Date { static now() { return 2000; } };
    const pending = [], observed = [];
    let email = 'a@example.test';
    context.__agyNativeAdapter.capabilities = () => ({ email });
    context.__agyNativeAdapter.retrieveUserQuotaSummary = () => new Promise(resolve => {
      pending.push((fraction, fetchedAtMs) => resolve({ fetchedAtMs, response: { groups: [{
        displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: fraction }]
      }] } }));
    });
    const host = context.__agyPowertoolsHost;
    context.__agyPowertoolsHost = raw => {
      const { method, payload } = JSON.parse(raw);
      if (method === 'quota.observe') observed.push([payload.accountKey, payload.groups[0].buckets[0].remainingFraction]);
      host(raw);
    };
    for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, context);
    t.after(() => context.__agyPowertools.dispose());
    const dashboard = context.__agyModuleBus.getService('dashboard');
    const older = dashboard.refreshAccount(false);
    await new Promise(resolve => setImmediate(resolve));
    if (switchAccount) email = 'b@example.test';
    const newer = dashboard.refreshAccount(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending.length, 2);
    pending[1](0.35, 2000);
    await newer;
    pending[0](0.9, 1000);
    await older;
    assert.equal(dashboard.account().groups[0].buckets[0].remainingFraction, 0.35);
    assert.equal(dashboard.accountFetchedAt(), 2000);
    assert.deepEqual(observed, [[email, 0.35]]);
  });
}

function timingHarness(language = 'zh-CN') {
  const settings = { enabled: true, language, timing: true };
  let responses = [];
  const document = {
    querySelector: () => null,
    querySelectorAll: sel => (sel === '[data-testid="agent-response"]' ? responses : [])
  };
  const kit = {
    R: { Fragment: Symbol('Fragment'), createElement: () => null },
    h: (type, props, ...children) => ({ type, props: props || {}, children }),
    t: s => s,
    uiText: (zh, en) => language === 'en' ? en : language === 'zh-TW' && zh === '用时' ? '用時' : zh,
    toTw: s => s, hasMod: () => true, adapter: {}, request: async () => ({}), emit() {},
    useRevision: () => 0, currentId: () => 'conv-1',
    stateForConversation: () => ({ conversationId: 'conv-1' }),
    isExecActive: () => false, changeSettings: async () => {}, openManagementTab() {},
    writeClipboardText() {}, renderRoot() {}, dropRoots() {}, dropRoot: () => false,
    prism: null, getService: () => null, turnFor: response => response.turn,
    options: () => settings
  };
  const context = vm.createContext({ document, console, __agyInstalledModules: ['telemetry'], clearTimeout() {}, setTimeout() { return 1; } });
  vm.runInContext(busSource, context);
  vm.runInContext(telemetryClientSource, context);
  context.__agyModuleBus.runHookSync('host.ready', null, { kit });
  const panel = context.__agyModuleBus.listConversationPanels().find(p => p.moduleId === 'telemetry');
  assert.ok(panel, 'telemetry registers a conversation panel');
  const setResponse = spans => {
    const attrs = new Map([['data-tooltip-id', 'native-tip']]);
    const nativeWorked = {
      isConnected: true,
      spans,
      getAttribute: key => (attrs.has(key) ? attrs.get(key) : null),
      setAttribute: (key, value) => { attrs.set(key, String(value)); },
      removeAttribute: key => { attrs.delete(key); },
      querySelector: sel => sel.includes('text-muted-foreground')
        ? spans.find(span => typeof span.className === 'string' && span.className.split(/\s+/).includes('truncate') && span.className.split(/\s+/).includes('min-w-0'))
        : null,
      querySelectorAll: sel => (sel === 'span' ? spans : [])
    };
    const response = {
      isConnected: true,
      turn: { turnNumber: 1, status: 'completed', completedAtIso: '2026-12-20T00:00:00Z', durationMs: 4200 },
      querySelector: sel => (sel === '[data-testid="worked-for-collapsible"]' ? nativeWorked : null)
    };
    responses = [response];
    return { nativeWorked, attrs };
  };
  return {
    context, panel, kit, setResponse,
    sync: () => panel.sync(kit, { activeId: 'conv-1' }),
    dispose: () => context.__agyModuleBus.unload('telemetry')
  };
}

test('turn timing labels official simplified/traditional wording, prefers the node and restores on unload', () => {
  // A known label node is updated even when its text is not in the fallback list.
  const nodeFirst = timingHarness();
  const first = nodeFirst.setResponse([{ textContent: 'schedule', isConnected: true }, { textContent: '耗时统计 12 秒', className: 'text-muted-foreground truncate min-w-0', isConnected: true }]);
  nodeFirst.sync();
  assert.equal(first.nativeWorked.spans[1].textContent, '用时 4秒');
  assert.equal(first.nativeWorked.getAttribute('data-tooltip-id'), 'agy-completed-conv-1-1');
  nodeFirst.dispose();
  assert.equal(first.nativeWorked.spans[1].textContent, '耗时统计 12 秒');
  assert.equal(first.nativeWorked.getAttribute('data-tooltip-id'), 'native-tip');

  for (const [label, language, expected] of [
    ['处理用时 12 秒', 'zh-CN', '用时 4秒'],
    ['處理用時 12 秒', 'zh-TW', '用時 4秒'],
    ['已工作 12 秒', 'zh-CN', '用时 4秒'],
    ['已處理 12 秒', 'zh-TW', '用時 4秒'],
    ['已執行 12 秒', 'zh-TW', '用時 4秒'],
    ['用时 12 秒', 'zh-CN', '用时 4秒'],
    ['用時 12 秒', 'zh-TW', '用時 4秒'],
    ['Worked for 12s', 'en', 'Worked for 4s']
  ]) {
    const h = timingHarness(language);
    const span = { textContent: label, isConnected: true };
    const { nativeWorked, attrs } = h.setResponse([span]);
    h.sync();
    assert.equal(span.textContent, expected, label);
    assert.equal(nativeWorked.getAttribute('data-tooltip-id'), 'agy-completed-conv-1-1', label);
    h.dispose();
    assert.equal(span.textContent, label, `${label} restored`);
    assert.equal(attrs.get('data-tooltip-id'), 'native-tip', `${label} tooltip restored`);
  }

  // Unknown text without the label node is left alone.
  const unknown = timingHarness();
  const span = { textContent: '随便文本 12 秒', isConnected: true };
  unknown.setResponse([span]);
  unknown.sync();
  assert.equal(span.textContent, '随便文本 12 秒');
  unknown.dispose();
});

test('context caps remove only complete effort labels, including localized and Extra Low variants', async () => {
  for (const [label, key] of [
    ['MiniMax', 'minimax'], ['Mini', 'mini'], ['Gemini 3.5 Flash (Extra Low)', 'gemini 3.5 flash'],
    ['Gemini 3.5 Flash (High)', 'gemini 3.5 flash'], ['GPT-6.3 Astra · OpenAI 极高', 'gpt-6.3 astra · openai'],
    ['GPT-6.3 Astra · OpenAI（高）', 'gpt-6.3 astra · openai']
  ]) {
    const h = harness();
    h.model.textContent = label;
    const host = h.context.__agyPowertoolsHost;
    const writes = [];
    h.context.__agyPowertoolsHost = raw => {
      const req = JSON.parse(raw);
      if (req.method !== 'telemetry.contextCap') return host(raw);
      writes.push(req.payload);
      queueMicrotask(() => h.context.__agyPowertoolsReceive(req.id, { ok: true }));
    };
    for (const src of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(src, h.context);
    await new Promise(resolve => setTimeout(resolve, 15));
    const input = find(latestStrip(h.rendered), 'agy-context-cap-input');
    const currentTarget = { value: '780' };
    input.props.onChange({ currentTarget });
    input.props.onBlur({ currentTarget });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes, [{ modelKey: key, tokens: 780000 }], label);
    h.context.__agyPowertools.dispose();
  }
});

test('keep-alive selects the same eligible sessions with shared lookups and on older cores', async () => {
  const { selectActiveCacheSessionPools } = await import('../plugins/telemetry/lib/cache.mjs');
  const now = Date.now();
  const lookups = [];
  let passes = 0, sharing = false;
  const adapter = {
    sharedLookups(run) {
      passes++;
      sharing = true;
      try { return run(); } finally { sharing = false; }
    },
    canKeepAliveBackground(cid) {
      lookups.push([cid, sharing]);
      return cid !== 'blocked';
    }
  };
  const kit = {
    adapter, currentId: () => 'current', hasMod: () => true, isExecActive: () => false,
    options: () => ({ enabled: true, cacheKeepAlive: true, cacheKeepAliveMinTokens: 1000 })
  };
  const pools = [];
  const evaluateCacheKeepAliveState = () => null;
  evaluateCacheKeepAliveState.selectPools = (items, options) => {
    const result = selectActiveCacheSessionPools(items, options);
    pools.push([...result.keepAlivePool]);
    return result;
  };
  const context = vm.createContext({
    console, __agyInstalledModules: ['telemetry'],
    __agyDashboard: {
      cacheObservation: () => ({ assumedWindowMs: 300000, lastRequestAtMs: now, totalInputTokens: 84000 }),
      evaluateCacheKeepAliveState
    }
  });
  for (const source of [busSource, telemetryClientSource]) vm.runInContext(source, context);
  const bus = context.__agyModuleBus;
  for (const cid of ['current', 'allowed', 'blocked']) {
    bus.runHookSync('state.ingested', null, { kit, cid, data: { conversationId: cid, modelCacheTtls: {} } });
  }
  bus.runHookSync('conversation.afterRefresh', null, { kit });
  delete adapter.sharedLookups;
  bus.runHookSync('conversation.afterRefresh', null, { kit });
  assert.equal(passes, 1);
  assert.deepEqual(lookups, [['allowed', true], ['blocked', true], ['allowed', false], ['blocked', false]]);
  assert.deepEqual(pools, [['current', 'allowed'], ['current', 'allowed']]);
});

function remoteSubagents(ids, fetchRemoteTrajectory) {
  const { context } = harness();
  context.__agyInitialSettings.subagentTelemetry = true;
  Object.assign(context.__agyNativeAdapter, {
    subagents: () => ids.map(id => ({ id, status: 'done', stepCount: 1 })),
    fetchRemoteTrajectory
  });
  const requests = [];
  const host = context.__agyPowertoolsHost;
  context.__agyPowertoolsHost = raw => {
    const { method, id, payload } = JSON.parse(raw);
    if (method !== 'subagents.stats') return host(raw);
    requests.push({ ...payload, length: raw.length });
    if (raw.length > 2 * 1024 * 1024) return; // Same early return as native-host.
    const items = Object.fromEntries(payload.conversationIds.map(cid => [cid, { conversationId: cid }]));
    queueMicrotask(() => context.__agyPowertoolsReceive?.(id, { items }));
  };
  for (const source of [busSource, telemetryClientSource, nativeUiSource]) vm.runInContext(source, context);
  return { context, requests };
}

test('remote child snapshots share a request only when their escaped JSON fits the host limit', async t => {
  const ids = ['local', 'rc~host~a', 'rc~host~b', 'rc~host~huge', 'rc~host~small'];
  const escaped = '"'.repeat(550000);
  const { context, requests } = remoteSubagents(ids, async id => ({
    rev: 7, data: { conversationId: id, steps: [{ content: id.endsWith('huge') ? escaped.repeat(2) : id.endsWith('small') ? 'ok' : escaped }] }
  }));
  t.after(() => context.__agyPowertools.dispose());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => r.length <= 2 * 1024 * 1024));
  assert.deepEqual(requests.flatMap(r => r.conversationIds).sort(), [...ids].sort());
  const snapshots = Object.assign({}, ...requests.map(r => r.remoteTrajectories));
  assert.equal(snapshots[ids[1]].data.steps[0].content, escaped);
  assert.equal(snapshots[ids[2]].data.steps[0].content, escaped);
  assert.equal(snapshots[ids[3]], undefined, 'request cached stats by ID when one snapshot cannot fit');
  assert.equal(snapshots[ids[4]].data.steps[0].content, 'ok');
  const stats = context.__agyModuleBus.getService('dashboard').subagents();
  assert.deepEqual(Array.from(stats, s => s.stats?.conversationId), ids);
});

test('unloading telemetry during remote snapshot collection cancels the pending stats request', async () => {
  let finish;
  const { context, requests } = remoteSubagents(['rc~host~a'], () => new Promise(resolve => { finish = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  context.__agyPowertools.dispose();
  finish({ rev: 3, data: { steps: [] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 0);
});

test('a trimmed remote snapshot asks for cached child stats without sending truncated content', async t => {
  const id = 'rc~host~trimmed';
  const {context, requests} = remoteSubagents([id], async () => ({
    rev: 1, data: { conversationId: id, oversized: true, steps: [{ content: 'partial' }] }
  }));
  t.after(() => context.__agyPowertools.dispose());
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests[0].conversationIds, [id]);
  assert.equal(requests[0].remoteTrajectories, undefined);
});

test('quota reset notice is opt-in, bounded, shared and only links to a post', async () => {
  const { createResetReader } = await import('../plugins/telemetry/lib/quota.mjs');
  const { TELEMETRY_DEFAULTS } = await import('../plugins/telemetry/settings.mjs');
  let enabled = TELEMETRY_DEFAULTS.quotaResetNotices;
  let now = Date.parse('2026-12-25T10:00:00Z');
  let calls = 0;
  const source = 'https://x.com/fixture/status/1234';
  let url = source;
  const reader = createResetReader({ enabled: () => enabled, now: () => now, fetcher: async (target, opts) => {
    calls++;
    assert.equal(target, 'https://gemini-resets.com/api/v1/status?ref=gh-agy-max');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.body, undefined);
    return new Response(JSON.stringify({data:{latest_reset:{announced_at:new Date(now).toISOString(),scope:'all',source:{url}}}}));
  } });
  assert.equal(await reader(), null);
  assert.equal(calls, 0);
  enabled = true;
  const a = await Promise.all([reader(),reader()]);
  assert.deepEqual(a[0], { announcedAt:now,source,scope:'all' });
  assert.deepEqual(a[1],await reader());
  assert.equal(calls, 1);
  now += 3600001;
  url = 'https://example.org/elsewhere';
  assert.equal(await reader(), null);
  assert.equal(calls, 2);
  for (const fetcher of [async()=>new Response('x'.repeat(150000)), async()=>{throw Error('offline')}, async()=>new Response('{}')]) {
    assert.equal(await createResetReader({enabled:()=>true,fetcher})(), null);
  }
});

test('quota notices distinguish provisional reports and omit unannounced events', async () => {
  const { createResetReader } = await import('../plugins/telemetry/lib/quota.mjs');
  const source = 'https://x.com/fixture/status/1234';
  const item = { kind: 'reset', announced: true, announced_at: '2026-12-20T08:00:00Z', verification: 'provisional', scope: 'all', source: {url: source} };
  const read = patch => createResetReader({
    enabled: () => true, now: () => Date.parse('2026-12-21T09:00:00Z'),
    fetcher: async () => new Response(JSON.stringify({ data: { latest_reset: { ...item, ...patch } } }))
  })();
  assert.equal((await read({})).provisional, true);
  assert.equal(await read({ announced: false }), null);
  assert.equal(await read({ kind: 'maintenance' }), null);
});

test('sidebar/secondary composer stall tracking stays in sync, prunes hidden chats, and clears on disable/dispose', async () => {
  const dashMod = await import('../scripts/core-path.mjs').then(({ coreUrl }) => import(coreUrl('lib/dashboard.mjs')));
  let now = 1_700_000_000_000;
  let activeId = 'side-1';
  let mountedModels = [];
  let enabled = true;
  let emits = 0;

  const makeComposer = cid => {
    const card = { isConnected: true, cid, closest: sel => sel === '.surface-composer-card' ? card : null };
    const model = { isConnected: true, cid, closest: sel => sel === '.surface-composer-card' ? card : null };
    return { card, model };
  };
  const mainComposer = makeComposer('main-1');
  const sideComposer = makeComposer('side-1');

  const execByCid = new Map([
    ['main-1', { conversationId: 'main-1', status: 1, lastStepIndex: 1, live: { progressSig: '1:3:0:10:0' } }],
    ['side-1', { conversationId: 'side-1', status: 2, lastStepIndex: 1, live: { progressSig: '1:2:0:10:0', inFlightStep: true } }]
  ]);

  const h = (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children }, children });
  const Simple = ({ children }) => h('div', null, children);
  const context = vm.createContext({
    console,
    clearTimeout() {},
    Date: class extends Date { static now() { return now; } },
    document: {
      querySelectorAll: sel => sel === '[data-testid="model-selector-trigger"]' ? mountedModels : []
    },
    HC: Simple,
    IC: Simple,
    JC: Simple,
    Uy: ({ children, ...p }) => h('button', p, children),
    __agyInstalledModules: ['telemetry'],
    __agyDashboard: {
      trackStall: (prev, ex, active) => dashMod.trackStall(prev, ex, active, now)
    }
  });
  for (const source of [busSource, telemetryClientSource]) vm.runInContext(source, context);
  const bus = context.__agyModuleBus;
  const kit = {
    R: {
      Fragment: Symbol('Fragment'),
      createElement: h,
      useState: init => [typeof init === 'function' ? init() : init, () => {}],
      useEffect() {}
    },
    h,
    uiText: (zh, en) => en,
    t: v => v,
    emit: () => { emits++; },
    currentId: () => activeId,
    options: () => ({ enabled, language: 'en', stallHintMinutes: 5, contextRing: false, composerCachePill: false, speedStats: false, composerQuota: false }),
    isExecActive: ex => Boolean(ex && (ex.status === 2 || ex.status === 4 || ex.live?.inFlightStep)),
    adapter: {
      composerCascadeId: el => el?.cid || '',
      executionState: cid => execByCid.get(cid) || null
    }
  };
  bus.runHookSync('host.ready', null, { kit });
  const item = bus.listComposerItems().find(spec => spec.moduleId === 'telemetry');
  const renderFor = cid => expand(item.render(kit, { conversationId: cid, data: { conversationId: cid, telemetry: {}, requests: [] } }));
  const refresh = () => bus.runHookSync('conversation.refreshed', null, { kit, id: activeId, execution: execByCid.get(activeId) || null });

  // 1. side-1 starts as main route while running -> recorded in stallTrack at t0.
  mountedModels = [sideComposer.model];
  refresh();
  assert.equal(find(renderFor('side-1'), 'agy-stall-trigger'), null);

  // 2. User switches main route to main-1 while side-1 stays visible in sidebar/split pane.
  //    Over the next 10 minutes side-1 keeps making progress and finishes; it must NEVER show a stale 10m stall alert.
  activeId = 'main-1';
  mountedModels = [mainComposer.model, sideComposer.model];
  now += 4 * 60e3;
  execByCid.set('side-1', { conversationId: 'side-1', status: 2, lastStepIndex: 2, live: { progressSig: '2:2:0:40:0', inFlightStep: true } });
  refresh();
  now += 6 * 60e3; // 10 minutes after t0!
  execByCid.set('side-1', { conversationId: 'side-1', status: 1, lastStepIndex: 3, live: { progressSig: '3:3:0:200:0', inFlightStep: false } });
  refresh();
  assert.equal(find(renderFor('side-1'), 'agy-stall-trigger'), null, 'active then finished sidebar chat must not show stale 10m stall');

  // 3. If side-1 genuinely stalls in the sidebar for 6 minutes, the stall hint appears and clears once it advances or finishes.
  execByCid.set('side-1', { conversationId: 'side-1', status: 2, lastStepIndex: 4, live: { progressSig: '4:2:0:0:0', inFlightStep: true } });
  refresh();
  now += 6 * 60e3;
  refresh();
  const stalledBtn = find(renderFor('side-1'), 'agy-stall-trigger');
  assert.ok(stalledBtn, 'genuine sidebar stall surfaces after threshold');
  assert.match(stalledBtn.props['aria-label'], /6 min/);

  const running = execByCid.get('side-1');
  execByCid.set('side-1', { ...running, waitingStepsCount: 1 });
  refresh();
  now += 6 * 60e3;
  refresh();
  assert.equal(find(renderFor('side-1'), 'agy-stall-trigger'), null, 'waiting for approval is not a stall');
  execByCid.set('side-1', running);
  refresh();
  now += 6 * 60e3;
  refresh();
  assert.ok(find(renderFor('side-1'), 'agy-stall-trigger'));

  // 4. Unmounting side-1 from visible composers prunes its stall entry so revisiting later does not show stale time.
  mountedModels = [mainComposer.model];
  refresh();
  now += 10 * 60e3;
  assert.equal(find(renderFor('side-1'), 'agy-stall-trigger'), null, 'unobserved chat is pruned and cannot drift upward');

  // 5. Re-stall side-1, then disable telemetry -> clears stall state immediately.
  mountedModels = [mainComposer.model, sideComposer.model];
  refresh();
  now += 6 * 60e3;
  refresh();
  assert.ok(find(renderFor('side-1'), 'agy-stall-trigger'));
  enabled = false;
  bus.runHookSync('options.applied', null, { kit });
  refresh();
  now += 6 * 60e3;
  refresh();
  enabled = true;
  assert.equal(find(renderFor('side-1'), 'agy-stall-trigger'), null, 'disabling clears stall state');

  // 6. Re-stall side-1, then dispose -> clears stall state with zero residual.
  refresh();
  now += 6 * 60e3;
  refresh();
  assert.ok(find(renderFor('side-1'), 'agy-stall-trigger'));
  bus.runHookSync('host.dispose', null, { kit });
  assert.equal(find(renderFor('side-1'), 'agy-stall-trigger'), null, 'dispose clears stall state');
  assert.ok(emits > 0);
});
