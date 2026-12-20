import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { coreUrl } from '../scripts/core-path.mjs';
import { createSettingsStore, importSanitizedSettings, registerPluginSettings } from '@agy-max/core-src/lib/settings.mjs';
import { PLUGIN_SETTINGS as telemetry } from '../plugins/telemetry/settings.mjs';
import { resolveModelAutoCompactThreshold } from '../plugins/periodic-models/lib/elements.mjs';
import { PLUGIN_SETTINGS as picker } from '../plugins/periodic-models/settings.mjs';

const read = path => readFileSync(new URL('../plugins/' + path, import.meta.url), 'utf8');
const busSource = readFileSync(coreUrl('packages/core/client-bus.js'), 'utf8');
const pickerSource = read('periodic-models/lib/elements.mjs').replace(/^export /gm, '') + '\n' + read('periodic-models/periodic-models-client.js');
const telemetrySource = read('telemetry/telemetry-client.js');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('picker and telemetry own distinct keys across install, hot update and removal', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-compact-order-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createSettingsStore(dir);
  const threshold = () => resolveModelAutoCompactThreshold('Gemini 4 Neon', store.get());
  const old = registerPluginSettings({ defaults: { autoCompactTokens: 0 } });
  store.set({ autoCompactTokens: 256000 });
  const removePicker = registerPluginSettings(picker);
  assert.equal(threshold(), 256000);
  assert.equal(store.get().periodicDefaultTokens, 0, 'the shared threshold is not copied into the standalone preference');
  assert.equal(store.get().periodicDefaultTokensCustomized, false);
  old();
  const removeTelemetry = registerPluginSettings(telemetry);

  assert.equal(store.get().autoCompactTokens, 256000);
  store.set({ autoCompactTokens: 512000 });
  assert.equal(threshold(), 512000);
  removePicker();
  assert.equal(store.get().autoCompactTokens, 512000);
  store.set({ autoCompactTokens: 0 });
  removeTelemetry();
  const standalone = registerPluginSettings(picker);
  t.after(standalone);
  assert.equal(store.get().periodicDefaultTokens, 0, 'turning off before reinstall must not resurrect an old threshold');
  store.set(importSanitizedSettings({ autoCompactTokens: 640000 }, store.get()));
  assert.equal(threshold(), 640000, 'settings imports retain the shared default');
  store.set({ periodicDefaultTokens: 384000, periodicDefaultTokensCustomized: true });
  assert.equal(store.get().periodicDefaultTokens, 384000);
  const restore = registerPluginSettings(telemetry);
  t.after(restore);
  assert.equal(store.get().periodicDefaultTokens, 384000);
  assert.equal(threshold(), 384000, 'the explicitly independent default survives telemetry returning');
  store.set({ periodicDefaultTokensCustomized: false, autoCompactTokens: 0 });
  assert.equal(threshold(), 0, 'an uncustomized default follows a shared explicit zero');
  restore();
  assert.equal(threshold(), 0, 'turning off independent mode must not restore the old override on uninstall');
});

function windowFixture({ withPicker = true, version = 'current', override, fallback = 256000 } = {}) {
  const ids = [...(withPicker ? ['periodic-models'] : []), ...(version ? ['telemetry'] : [])];
  const calls = [];
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout, location: { pathname: '/c/active' }, window: {},
    document: { addEventListener() {}, removeEventListener() {}, getElementById() {}, querySelectorAll: () => [], querySelector: () => null },
    __agyInstalledModules: ids
  });
  vm.runInContext(busSource, ctx);
  const bus = ctx.__agyModuleBus;
  if (version === 'current') vm.runInContext(telemetrySource, ctx);
  if (version === 'legacy') {
    // The released 3.0.2 client reads the global key through kit.options on every state.ingested.
    bus.registerService('telemetry', 'dashboard', {});
    bus.onHook('state.ingested', 'telemetry', (_, { kit, cid, data }) => {
      const threshold = kit.options().autoCompactTokens;
      if (threshold > 0 && data.contextWindow.usedTokens >= threshold) void kit.adapter.sendBackgroundCompact(cid);
    });
  }
  const installPicker = () => vm.runInContext('(() => {\n' + pickerSource + '\n})();', ctx);
  if (withPicker) installPicker();
  const settings = {
    enabled: true, ...(version
      ? { autoCompactTokens: fallback, periodicDefaultTokens: fallback, periodicDefaultTokensCustomized: false }
      : { periodicDefaultTokens: fallback, periodicDefaultTokensCustomized: true }),
    modelAutoCompactMap: override === undefined ? {} : { 'gemini-4-neon': override }
  };
  const readOptions = () => settings;
  let step = 1;
  const kit = {
    adapter: {
      mountedAgentProviders: () => [{ conversationId: 'active', selectedModel: { label: 'Gemini 4 Neon (High)' } }],
      executionState: () => ({ turnStartStepIndex: step }),
      liveContextUsage: () => ({ estimatedTokensUsed: 300000, maxContextTokens: 524288 }),
      isConversationIdleForKeepAlive: () => true,
      ...(version ? { async sendBackgroundCompact(cid) { calls.push(cid); return { ok: true }; } } : {}),
      service: () => ({ async compactConversation({ cascadeId }) { calls.push(cascadeId); } })
    },
    currentId: () => 'active', options: readOptions, hasMod: id => bus.isInstalled(id),
    emit() {}, isExecActive: () => false, uiText: s => s
  };
  const ready = () => bus.runHookSync('host.ready', null, { kit });
  ready();
  const ingest = (cid = 'active', end = 4) => {
    const data = { conversationId: cid, contextWindow: { usedTokens: 300000 }, turns: [{ stepIndexEnd: end }] };
    bus.runHookSync('state.ingested', null, { kit, cid, data });
  };
  const refresh = () => bus.runHookSync('conversation.refreshed', null, { kit, id: 'active' });
  return { calls, ctx, bus, ingest, refresh, ready, kit, readOptions, installPicker, next: () => step++ };
}

test('telemetry alone keeps the old global rule and ignores prefetched conversations', async () => {
  const f = windowFixture({ withPicker: false });
  f.ingest('not-visible');
  f.ingest();
  await tick();
  f.ingest();
  assert.deepEqual(f.calls, ['active']);
  f.ingest('active', 9);
  assert.deepEqual(f.calls, ['active', 'active']);
});

test('mixed installations dispatch once, respect explicit zero, and release legacy compatibility on unload', async () => {
  for (const version of ['legacy', 'current']) {
    for (const override of [undefined, 0, 512000, 128000]) {
      const f = windowFixture({ version, override });
      f.ingest();
      await tick();
      f.ingest();
      await tick();
      assert.deepEqual(f.calls, override === 0 || override === 512000 ? [] : ['active'], version + ' ' + override);
      assert.equal(f.bus.unload('periodic-models').ok, true);
      assert.equal(f.ctx.__agyPeriodicModels, undefined);
      assert.equal(f.ctx.__agyPeriodicModelsHelpers, undefined);
      assert.equal(f.kit.options, f.readOptions);
      f.ingest('active', 8);
      assert.equal(f.calls.at(-1), 'active');
      f.bus.setActiveIds(['periodic-models', 'telemetry']);
      f.installPicker();
      f.ready();
      assert.ok(f.ctx.__agyPeriodicModels);
      assert.equal(f.bus.listSettingsGroups().filter(g => g.moduleId === 'periodic-models').length, 1);
    }
  }
});

test('standalone picker uses live context without a transcript provider, deduplicating per turn', async () => {
  const f = windowFixture({ version: null });
  f.refresh();
  await tick();
  f.refresh();
  assert.deepEqual(f.calls, ['active']);
  f.next();
  f.refresh();
  assert.deepEqual(f.calls, ['active', 'active']);
});

test('independent windows patch individual caps and thresholds without replacing other models', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-model-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { createHookBus } = await import('@agy-max/core-src/packages/core/hook-bus.mjs');
  const { registerModule: registerTelemetry } = await import('../plugins/telemetry/service.mjs');
  const { registerModule: registerPicker } = await import('../plugins/periodic-models/service.mjs');
  t.after(registerPluginSettings(telemetry));
  t.after(registerPluginSettings(picker));
  const store = createSettingsStore(dir);
  const bus = createHookBus();
  t.after(() => bus.clear());
  const ctx = { settings: store, dataDir: dir, appDir: dir };
  await registerTelemetry(bus.scope('telemetry'), ctx);
  registerPicker(bus.scope('periodic-models'), ctx);
  const cap = (modelKey, tokens) => bus.dispatchRpc('telemetry.contextCap', { modelKey, tokens });
  const rule = (edits, reset = false) => bus.dispatchRpc('periodicModels.thresholds', { edits, reset });
  await Promise.all([cap('minimax', 780000), cap('gemini 4 carbon', 400000),
    rule({ 'gemini-4-neon': 768000 }), rule({ 'claude-opus-5.5': 0 })]);
  assert.deepEqual(store.get().contextWindowOverrides, { minimax: 780000, 'gemini 4 carbon': 400000 });
  assert.deepEqual(store.get().modelAutoCompactMap, { 'gemini-4-neon': 768000, 'claude-opus-5.5': 0 });
  await cap('minimax', null);
  await rule({ 'gemini-4-carbon': 100000 }, true);
  assert.deepEqual(store.get().modelAutoCompactMap, { 'gemini-4-carbon': 100000 });
  await assert.rejects(cap('constructor', 200000));
  await assert.rejects(cap('minimax', 999));
  await assert.rejects(rule({ test: -1 }, true));
  assert.deepEqual(store.get().contextWindowOverrides, { 'gemini 4 carbon': 400000 });
  assert.deepEqual(store.get().modelAutoCompactMap, { 'gemini-4-carbon': 100000 });
  const full = Object.fromEntries(Array.from({ length: 128 }, (_, i) => ['model-' + i, 1000]));
  store.set({ contextWindowOverrides: full, modelAutoCompactMap: full });
  await assert.rejects(cap('extra', 1000));
  await assert.rejects(rule({ extra: 1000 }));
  await cap('model-0', null);
  await cap('extra', 1000);
  assert.equal(Object.keys(store.get().contextWindowOverrides).length, 128);
});
