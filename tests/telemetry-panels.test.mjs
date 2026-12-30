import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { nativeSource } from '@agy-max/core-src/lib/native-host.mjs';
import { coreUrl } from '../scripts/core-path.mjs';

const busSource = readFileSync(coreUrl('packages/core/client-bus.js'), 'utf8');
const panelsSource = readFileSync(coreUrl('lib/native-panels.js'), 'utf8');
const telemetrySource = readFileSync(new URL('../plugins/telemetry/telemetry-panels.js', import.meta.url), 'utf8');

function createHarness(dashboard) {
  const storage = new Map();
  const states = [];
  let cursor = 0;
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(c => c != null && c !== false) });
  const R = {
    Fragment: Symbol('Fragment'),
    createElement: h,
    useState(init) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useEffect() {},
    useRef: value => ({ current: value }),
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useId: () => 'id-1',
    useSyncExternalStore: (_sub, get) => get()
  };
  const Simple = ({ children, ...rest }) => h('div', rest, ...(Array.isArray(children) ? children : [children]));
  const ctx = vm.createContext({
    __agyInstalledModules: ['telemetry'],
    React: R,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    document: { head: { append() {} }, createElement: () => ({ dataset: {}, style: {}, setAttribute() {}, remove() {} }) },
    Intl,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    HC: Simple, IC: Simple, JC: Simple, KC: Simple, GC: Simple,
    Uy: ({ children, ...p }) => h('button', p, ...(Array.isArray(children) ? children : [children])),
    XP: p => h('input', { type: 'checkbox', ...p }),
    UP: ({ label, description, rightElement, ...p }) => h('div', p, label, description, rightElement),
    TP: Simple, VP: Simple,
    dq: ({ name }) => h('span', null, name),
    k0: Simple, Sy: Simple, kT: Simple, lT: Simple, mT: Simple, nT: Simple
  });
  ctx.__agyDashboard = dashboard ?? {
    modelIdentity: value => value,
    timestampToMs: value => value,
    resolveWeeklyQuotaWindow: () => null,
    dateRange: () => ({ start: 0, end: 1 }),
    summarizeRequests: () => ({ requests: [], models: [], points: [] }),
    subscriptionIdentity: () => ({ family: 'pro', style: 'pro', label: 'Pro' }),
    distributionModels: () => [],
    annotateCacheAnomalies: () => new Map(),
    annotateCacheDrops: () => new Map()
  };
  vm.runInContext(busSource, ctx);
  vm.runInContext(panelsSource, ctx);
  vm.runInContext(telemetrySource, ctx);
  const options = { enabled: true, language: 'en', overviewRange: 'weeklyQuota', liveBurnEnabled: false };
  const panels = ctx.__agyPanels({
    t: value => value,
    version: '2.1.0',
    defaults: options,
    options: () => options,
    settingsError: () => '',
    state: () => null,
    dashboard: () => null,
    account: () => null,
    estimates: () => [],
    capabilities: () => ({ models: [] }),
    subscribe: () => () => {},
    revision: () => 0,
    loadDashboard: async () => {},
    modules: () => [{ id: 'telemetry', active: true, displayName: { 'zh-CN': '统计与额度', en: 'Telemetry & Quota' }, description: { 'zh-CN': '统计' }, bytes: 0 }],
    hasModule: () => true,
    hasModuleCenter: true,
    consumeRequestedTab: () => ''
  });
  return { ctx, panels, storage, resetCursor: () => { cursor = 0; } };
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
  if (Array.isArray(node)) {
    for (const child of node) { const hit = find(child, testId); if (hit) return hit; }
    return null;
  }
  if (node.props?.['data-testid'] === testId) return node;
  for (const child of node.children || []) { const hit = find(child, testId); if (hit) return hit; }
  return null;
}

test('telemetry panel registers its overview tab and settings group, and unload removes both without throwing', () => {
  const { ctx, panels, storage } = createHarness();

  const tabs = ctx.__agyModuleBus.listTabs();
  assert.ok(tabs.some(spec => spec.id === 'overview' && spec.moduleId === 'telemetry'));
  const groups = ctx.__agyModuleBus.listSettingsGroups();
  assert.ok(groups.some(spec => spec.moduleId === 'telemetry' && spec.groups.length === 2));

  const page = expand(panels.Page({}));
  assert.ok(find(page, 'agy-tab-overview'));
  assert.ok(find(page, 'agy-refresh-dashboard'));

  storage.set('agy-max:settings-cat', 'telemetry');
  const settings = expand(panels.Settings({}));
  assert.ok(find(settings, 'agy-setting-row-contextRing'));
  assert.equal(find(settings, 'agy-module-drawer')?.props?.['data-module-id'], 'telemetry');

  const unload = ctx.__agyModuleBus.unload('telemetry');
  assert.equal(unload.ok, true);
  assert.equal(ctx.__agyModuleBus.listTabs().length, 0);
  assert.equal(ctx.__agyModuleBus.listSettingsGroups().length, 0);

  const pageAfter = expand(panels.Page({}));
  assert.equal(find(pageAfter, 'agy-tab-overview'), null);
  const settingsAfter = expand(panels.Settings({}));
  assert.equal(find(settingsAfter, 'agy-setting-row-contextRing'), null);
  assert.equal(find(settingsAfter, 'agy-module-drawer'), null);
});

function injectedDashboard() {
  // Let the real host install clientHelpers, then pause before the app DOM is ready.
  const origin = 'https://127.0.0.1:5000';
  const host = vm.createContext({ location: { origin }, document: {}, setTimeout() {} });
  host.window = host.top = host;
  vm.runInContext(nativeSource(origin, [], {
    activeModules: ['telemetry'],
    resolveModuleDir: () => fileURLToPath(new URL('../plugins/telemetry/', import.meta.url))
  }), host);
  assert.equal(host.findTelemetryRate, undefined);
  assert.equal(host.activeTelemetryRate, undefined);
  return host.__agyDashboard;
}

const neonDashboard = {
  requests: [{ model: 'Gemini 4 Neon' }],
  pricing: { rates: [
    { model: 'gemini-neon', input: 2, cache: 0.2, output: 6, until: '2000-01-01', next: { input: 3, cache: 0.3, output: 9 } }
  ] }
};

function modelPrices(dashboardHelpers) {
  const { ctx, panels } = createHarness(dashboardHelpers);
  const ui = ctx.__agyTelemetryPanelsApi(panels.pluginKit);
  const section = expand(ui.ModelsAndPricingSection({
    activeModels: [{ id: 'gemini-4-neon', requests: 1, tokens: 10, cost: 0.01 }],
    distEntries: [], dashboard: neonDashboard, mode: 'merged', onModeChange() {}
  }));
  const table = find(section, 'agy-model-statistics');
  return table.children.find(node => node.type === 'tbody').children[0].children.at(-1).children.join('');
}

function priceCells(dashboardHelpers) {
  const { ctx, panels } = createHarness(dashboardHelpers);
  const ui = ctx.__agyTelemetryPanelsApi(panels.pluginKit);
  const table = find(expand(ui.Pricing({ dashboard: neonDashboard })), 'agy-price-table');
  const row = table.children.find(node => node.type === 'tbody').children[0];
  return Array.from(row.children[1].children.slice(0, 4), cell => cell.children[0]);
}

test('combined model statistics resolve the active price through the host helper boundary', () => {
  assert.equal(modelPrices(injectedDashboard()), '$3 / $0.3 / $9');
});

test('model pricing resolves the Gemini alias and shows the new rate after expiry', () => {
  assert.deepEqual(priceCells(injectedDashboard()), ['$3', '$9', '$0.3', '-']);
});

test('panels respect direct host lookups and display missing prices without crashing', () => {
  const dashboard = injectedDashboard();
  const direct = () => ({ input: 8, output: 12, cache: 1, cacheWrite: 2 });
  assert.equal(modelPrices({ ...dashboard, activeTelemetryRate: direct }), '$8 / $1 / $12');
  assert.deepEqual(priceCells({ ...dashboard, findTelemetryRate: direct }), ['$8', '$12', '$1', '$2']);
  const partial = { modelIdentity: dashboard.modelIdentity };
  assert.equal(modelPrices(partial), '-');
  assert.deepEqual(priceCells(partial), ['-', '-', '-', '-']);
});

function findAll(node, testId, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, testId, out);
    return out;
  }
  if (node.props?.['data-testid'] === testId) out.push(node);
  for (const child of node.children || []) findAll(child, testId, out);
  return out;
}

test('EventTable always renders chat.19 responseModel as a subtitle when present and allows searching by it', () => {
  const { ctx, panels, resetCursor } = createHarness();
  const ui = ctx.__agyTelemetryPanelsApi(panels.pluginKit);
  const requests = [
    { id: 'r1', conversationId: 'c1', timestampMs: 1_700_000_000_000, model: 'Gemini Neon (XHigh)', responseModel: 'gemini-4-neon', status: 'success', inputTokens: 100, cacheReadTokens: 0, outputTokens: 50 },
    { id: 'r2', conversationId: 'c1', timestampMs: 1_700_000_010_000, model: 'gemini-3.8-flash', responseModel: 'gemini-3.8-flash', status: 'success', inputTokens: 100, cacheReadTokens: 0, outputTokens: 50 },
    { id: 'r3', conversationId: 'c1', timestampMs: 1_700_000_020_000, model: 'Gemini Hydrogen (High)', responseModel: 'gemini-4-hydrogen-tiered-high', status: 'success', inputTokens: 100, cacheReadTokens: 0, outputTokens: 50 },
    { id: 'r4', conversationId: 'c1', timestampMs: 1_700_000_030_000, model: 'Gemini Helium (High)', status: 'success', inputTokens: 100, cacheReadTokens: 0, outputTokens: 50 }
  ];
  const tree = expand(ui.EventTable({ dashboard: { requests, errors: [] }, unified: true }));
  const subtitles = findAll(tree, 'agy-request-response-model').map(node => node.children.join(''));
  assert.deepEqual(subtitles, ['gemini-4-neon', 'gemini-3.8-flash', 'gemini-4-hydrogen-tiered-high']);

  // Search box filters rows by chat.19 responseModel ID as well as display name.
  const findInput = node => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const hit = findInput(c); if (hit) return hit; } return null; }
    if (node.type === 'input' && node.props?.type === 'search') return node;
    for (const c of node.children || []) { const hit = findInput(c); if (hit) return hit; }
    return null;
  };
  const input = findInput(tree);
  assert.ok(input);
  input.props.onChange({ target: { value: 'tiered-high' } });
  resetCursor();
  const filteredTree = expand(ui.EventTable({ dashboard: { requests, errors: [] }, unified: true }));
  assert.deepEqual(findAll(filteredTree, 'agy-request-response-model').map(node => node.children.join('')), ['gemini-4-hydrogen-tiered-high']);

  const { ctx: ctx2, panels: panels2 } = createHarness();
  const ui2 = ctx2.__agyTelemetryPanelsApi(panels2.pluginKit);
  const errTree = expand(ui2.EventTable({
    dashboard: { requests: [], errors: [{ id: 'e1', conversationId: 'c1', timestampMs: 1_700_000_040_000, model: 'Claude Opus 5.5 (High)', responseModel: 'claude-opus-5-5-high', error: '503 busy', status: 'error' }] },
    errors: true
  }));
  assert.deepEqual(findAll(errTree, 'agy-request-response-model').map(node => node.children.join('')), ['claude-opus-5-5-high']);
});
