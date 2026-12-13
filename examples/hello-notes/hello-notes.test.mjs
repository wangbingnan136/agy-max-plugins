// The example plugin is the reference for the plugin standard in README.md. This test runs it against the real core
// (AGY_MAX_CORE_DIR or the sibling checkout) the way the host does, with no change to the core.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHookBus } from '@agy-max/core-src/packages/core/hook-bus.mjs';
import { createModuleRegistry } from '@agy-max/core-src/packages/core/module-registry.mjs';
import { createSettingsStore, registerPluginSettings } from '@agy-max/core-src/lib/settings.mjs';
import { fakeGithub, makeSigner, pluginBundle, release } from '@agy-max/core-src/tests/helpers/plugin-fixtures.mjs';
import { PLUGIN_SETTINGS } from './settings.mjs';
import { registerModule } from './service.mjs';

const DIR = fileURLToPath(new URL('.', import.meta.url));
const MANIFEST = JSON.parse(readFileSync(join(DIR, 'module.json'), 'utf8'));

test('settings are defined by the plugin and registered with the core store', t => {
  const data = mkdtempSync(join(tmpdir(), 'hello-notes-settings-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const release = registerPluginSettings(PLUGIN_SETTINGS);
  t.after(release);
  const store = createSettingsStore(data);
  assert.equal(store.get().helloNotesTab, true);
  assert.throws(() => store.set({ helloNotesTab: 'yes' }), /设置选项无效/);
  assert.equal(store.set({ helloNotesShortAnswers: true }).helloNotesShortAnswers, true);
});

test('the service stores one note per chat and rejects bad input', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hello-notes-service-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const bus = createHookBus();
  registerModule(bus.scope('hello-notes'), { moduleId: 'hello-notes', dataDir });
  const call = async (method, payload) => (await bus.dispatchRpc(method, { method, ...payload })).reply;
  assert.deepEqual(await call('hello-notes.get', { conversationId: 'c1' }), { note: '' });
  assert.deepEqual(await call('hello-notes.save', { conversationId: 'c1', note: 'remember the flag' }), { ok: true });
  assert.deepEqual(await call('hello-notes.get', { conversationId: 'c1' }), { note: 'remember the flag' });
  await assert.rejects(call('hello-notes.get', { conversationId: '../x' }), /会话标识无效/);
  await bus.unload('hello-notes');
  assert.equal(bus.canHandleRpc('hello-notes.get'), false, 'unloading releases its routes');
});

test('the window script registers its tab and settings and renders without calling Hooks in a render callback', () => {
  const registered = { tabs: [], groups: [], tracked: 0 };
  const bus = {
    registerTab: (id, spec) => { registered.tabs.push({ id, spec }); return () => {}; },
    registerSettingsGroup: (id, spec) => { registered.groups.push({ id, spec }); return () => {}; },
    track: () => { registered.tracked++; }
  };
  vm.runInNewContext(readFileSync(join(DIR, 'hello-notes.js'), 'utf8'), { globalThis: { __agyModuleBus: bus }, Uy: 'Button' });
  assert.deepEqual(registered.tabs.map(x => [x.id, x.spec.id]), [['hello-notes', 'notes']]);
  assert.deepEqual(registered.groups.map(x => [x.id, x.spec.groups[0].id]), [['hello-notes', 'main']]);
  assert.equal(registered.tracked, 2, 'every registration is tracked for unload');

  const h = (type, props, ...children) => ({ type, props: props || {}, children });
  let hooks = 0;
  const R = { useState: init => { hooks++; return [init, () => {}]; }, useEffect: () => { hooks++; } };
  const kit = { R, h, text: (zh, en) => en, env: { options: () => ({ helloNotesTab: true }), currentState: () => null, state: () => null, request: async () => ({}) } };
  const element = registered.tabs[0].spec.render(kit, {});
  assert.equal(hooks, 0, 'the render callback itself uses no Hooks');
  assert.equal(typeof element.type, 'function');
  const tree = element.type(element.props);
  assert.equal(tree.props['data-testid'], 'hello-notes-empty');
  assert.equal(registered.tabs[0].spec.hidden(kit), false);
});

test('the example installs from a signed release, writes its rule only when its setting is on, and purges cleanly', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hello-notes-life-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const installed = join(root, 'installed');
  const dataDir = join(root, 'data');
  mkdirSync(join(installed, 'rules'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(installed, 'plugin.json'), '{}');
  const files = {};
  const visit = dir => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) visit(path);
      else if (name !== 'module.json' && !name.endsWith('.test.mjs')) files[relative(DIR, path).replaceAll('\\', '/')] = readFileSync(path, 'utf8');
    }
  };
  visit(DIR);
  const signer = makeSigner();
  const { id, version, coreApi, ...manifest } = MANIFEST;
  const bytes = pluginBundle(signer, id, version, files, { coreApi, manifest });
  const { fetcher } = fakeGithub({ release: release(signer, [{ id, version, bytes, meta: { displayName: MANIFEST.displayName, category: MANIFEST.category } }]) });
  const settings = createSettingsStore(dataDir);
  const registry = createModuleRegistry({ home: join(root, 'home'), pluginRoot: installed, installedPluginDir: installed, dataDir, settingsStore: settings, pluginsUrl: 'https://github.com/owner/agy-max-plugins', fetcher, trustedKeys: signer.keys, syncIntegrations: true });

  await registry.installModule(id);
  assert.equal(registry.isActive(id), true);
  const unregister = registerPluginSettings((await import(pathToFileURL(join(registry.moduleDir(id), 'settings.mjs')).href)).PLUGIN_SETTINGS);
  t.after(unregister);
  const rule = join(installed, 'rules', 'agy-max-plugin-hello-notes-short-answers.md');
  registry.syncIntegrations();
  assert.equal(existsSync(rule), false, 'the rule follows helloNotesShortAnswers, off by default');
  settings.set({ helloNotesShortAnswers: true });
  registry.syncIntegrations();
  assert.match(readFileSync(rule, 'utf8'), /Lead with the answer/);

  writeFileSync(join(dataDir, 'hello-notes.json'), '{"c1":"x"}');
  await registry.uninstallModule(id, { purgeData: true });
  assert.equal(existsSync(join(dataDir, 'hello-notes.json')), false);
  assert.equal(existsSync(rule), false);
});
