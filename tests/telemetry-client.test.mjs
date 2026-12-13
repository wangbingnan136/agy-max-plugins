import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { coreUrl } from '../scripts/core-path.mjs';

const busSource = readFileSync(coreUrl('packages/core/client-bus.js'), 'utf8');
const nativeUiSource = readFileSync(coreUrl('lib/native-ui.js'), 'utf8');
const telemetryClientSource = readFileSync(new URL('../plugins/telemetry/telemetry-client.js', import.meta.url), 'utf8');

// A tiny host: one composer card, one model selector, and RPC replies the client understands.
function harness() {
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
  const settings = { enabled: true, language: 'en', contextRing: true, composerCachePill: false, speedStats: false, composerQuota: false, stallHintMinutes: 0, timing: false, progress: false, overviewQuota: false, subagentTelemetry: false };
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
      else if (req.method === 'state') reply = { conversationId: 'conv-1', contextWindow: { usedPercent: 42, usedTokens: 84000, maxTokens: 200000, categories: [] }, telemetry: {}, turns: [], requests: [] };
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
