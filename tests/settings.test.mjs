import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { nativeSource } from '@agy-max/core-src/lib/native-host.mjs';
import { createPriorityStore } from '../plugins/workspace-nav/lib/priority.mjs';
import { createSettingsStore, currentDefaults, exportSanitizedSettings, importSanitizedSettings, registerPluginSettings } from '@agy-max/core-src/lib/settings.mjs';

// The host registers each loaded plugin's settings; these tests run with every plugin of this repository loaded.
for (const name of readdirSync(new URL('../plugins/', import.meta.url))) {
  const manifest = JSON.parse(readFileSync(new URL(`../plugins/${name}/module.json`, import.meta.url), 'utf8'));
  if (!manifest.settingsSchema) continue;
  const { PLUGIN_SETTINGS } = await import(new URL(`../plugins/${name}/${manifest.settingsSchema}`, import.meta.url).href);
  registerPluginSettings(PLUGIN_SETTINGS);
}
const DEFAULT_SETTINGS = currentDefaults();

test('legacy theme choices survive upgrades, settings imports and module snapshot restores', t => {
  const directory = mkdtempSync(join(tmpdir(), 'agy-settings-theme-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'settings.json');
  const store = createSettingsStore(directory);
  for (const [legacy, current] of Object.entries({ codex: 'warm', claude: 'warm', vesper: 'warm', aurora: 'obsidian', kanagawa: 'deepnight', everforest: 'porcelain', snowfall: 'obsidian', frostmist: 'porcelain', alpinesnow: 'deepnight', winternight: 'deepnight' })) {
    writeFileSync(file, JSON.stringify({ themePalette: legacy }));
    assert.equal(store.get().themePalette, current);
    assert.equal(importSanitizedSettings({ themePalette: legacy }).themePalette, current);
    assert.equal(store.set({ themePalette: legacy }).themePalette, current);
    assert.equal(JSON.parse(readFileSync(file)).themePalette, current);
  }
});

test('settings.json is readable only by its owner because plugin settings may hold a sign-in', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-settings-mode-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  createSettingsStore(dir).set({ enabled: true });
  assert.equal(statSync(join(dir, 'settings.json')).mode & 0o777, 0o600);
});

test('settings persist, merge safely, and reject unknown options without changing saved data', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agy-settings-'));
  try {
    const store = createSettingsStore(directory);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);
    store.set({ compact: false, timing: false });
    assert.equal(createSettingsStore(directory).get().compact, false);
    assert.equal(store.get().userBubbleTint, false);
    assert.equal(store.get().userBubblePreset, 'accent');
    assert.equal(store.get().userBubbleColor, '#2F75C3');
    store.set({ userBubbleTint: true, userBubblePreset: 'sage', userBubbleColor: '#3d7a64' });
    assert.equal(store.get().userBubbleTint, true);
    assert.equal(store.get().userBubblePreset, 'sage');
    assert.equal(store.get().userBubbleColor, '#3D7A64');
    store.set({ userBubbleTint: false, userBubblePreset: 'accent', userBubbleColor: '#2F75C3' });
    assert.equal(store.get().overviewQuota, false);
    store.set({ overviewQuota: true });
    assert.equal(store.get().overviewQuota, true);
    store.set({ overviewQuota: false });
    assert.equal(store.get().messageEdit, true);
    assert.equal(store.get().copySessionMarkdown, true);
    store.set({ copySessionMarkdown: false }); assert.equal(store.get().copySessionMarkdown, false);
    store.set({ copySessionMarkdown: true }); assert.equal(store.get().copySessionMarkdown, true);
    assert.equal(store.get().goalBar, true);
    store.set({ goalBar: false }); assert.equal(store.get().goalBar, false);
    store.set({ goalBar: true }); assert.equal(store.get().goalBar, true);
    assert.equal(store.get().fileContextMenu, true);
    assert.equal(store.get().externalEditor, 'auto');
    store.set({ externalEditor: 'cursor' }); assert.equal(store.get().externalEditor, 'cursor');
    store.set({ externalEditor: 'zed' }); assert.equal(store.get().externalEditor, 'zed');
    store.set({ externalEditor: 'auto' }); assert.equal(store.get().externalEditor, 'auto');
    assert.equal(store.get().sessionSearch, true);
    assert.equal(store.get().sessionSearchShortcut, true);
    assert.equal(store.get().sidebarFocusBell, true);
    store.set({ sidebarFocusBell: false }); assert.equal(store.get().sidebarFocusBell, false);
    store.set({ sidebarFocusBell: true }); assert.equal(store.get().sidebarFocusBell, true);
    assert.equal(store.get().gitStatusPill, true);
    store.set({ gitStatusPill: false }); assert.equal(store.get().gitStatusPill, false);
    store.set({ gitStatusPill: true }); assert.equal(store.get().gitStatusPill, true);
    store.set({ sessionSearch: false, sessionSearchShortcut: false });
    assert.equal(store.get().sessionSearch, false);
    assert.equal(store.get().sessionSearchShortcut, false);
    store.set({ sessionSearch: true, sessionSearchShortcut: true });
    assert.equal(store.get().pragmaticCoding, false);
    store.set({ pragmaticCoding: true }); assert.equal(store.get().pragmaticCoding, true);
    store.set({ pragmaticCoding: false }); assert.equal(store.get().pragmaticCoding, false);
    assert.equal(store.get().subagentTelemetry, true);
    store.set({ subagentTelemetry: false }); assert.equal(store.get().subagentTelemetry, false);
    store.set({ subagentTelemetry: true }); assert.equal(store.get().subagentTelemetry, true);
    assert.equal(store.get().multiAccount, false);
    assert.equal(store.get().accountSwitcher, true);
    assert.equal(store.get().accountViewMode, 'list');
    assert.equal(store.get().accountQuotaWindow, '5h');
    assert.equal('autoSwitchAccount' in store.get(), false);
    assert.throws(() => store.set({ autoSwitchAccount: true }), /设置选项无效/);
    store.set({ multiAccount: true, accountSwitcher: false, accountViewMode: 'card', accountQuotaWindow: 'weekly' });
    assert.equal(store.get().multiAccount, true);
    assert.equal(store.get().accountSwitcher, false);
    assert.equal(store.get().accountViewMode, 'card');
    assert.equal(store.get().accountQuotaWindow, 'weekly');
    store.set({ multiAccount: false, accountSwitcher: true, accountViewMode: 'list', accountQuotaWindow: '5h' });
    assert.equal(store.get().sidebarProjectLimit, 0);
    store.set({ sidebarProjectLimit: 3 }); assert.equal(store.get().sidebarProjectLimit, 3);
    store.set({ sidebarProjectLimit: -1 }); assert.equal(store.get().sidebarProjectLimit, -1);
    store.set({ sidebarProjectLimit: 0 });
    assert.equal(store.get().priorityVisibleRows, 5);
    assert.equal(store.get().priorityWindow, '24h');
    assert.equal(store.get().priorityMaxItems, 5);
    assert.equal(store.get().sidebarProjectPin, true);
    assert.equal(store.get().auxFileTree, true);
    store.set({ auxFileTree: false }); assert.equal(store.get().auxFileTree, false);
    store.set({ auxFileTree: true }); assert.equal(store.get().auxFileTree, true);
    for (const rows of [3, 4, 5]) {
      store.set({ priorityVisibleRows: rows });
      assert.equal(createSettingsStore(directory).get().priorityVisibleRows, rows);
    }
    for (const win of ['15m', '1h', '6h', '24h', '3d', '7d', 'all']) {
      store.set({ priorityWindow: win });
      assert.equal(createSettingsStore(directory).get().priorityWindow, win);
    }
    for (const max of [3, 5, 10, 20]) {
      store.set({ priorityMaxItems: max });
      assert.equal(createSettingsStore(directory).get().priorityMaxItems, max);
    }
    store.set({ sidebarProjectPin: false });
    assert.equal(store.get().sidebarProjectPin, false);
    store.set({ sidebarProjectPin: true });
    assert.throws(() => store.set({ priorityVisibleRows: 6 }), /设置/);
    assert.throws(() => store.set({ priorityWindow: '2h' }), /设置/);
    assert.throws(() => store.set({ priorityMaxItems: 7 }), /设置/);
    assert.equal(store.get().priorityVisibleRows, 5);
    assert.equal(DEFAULT_SETTINGS.overviewRange, 'weeklyQuota');
    assert.equal(store.get().overviewRange, 'weeklyQuota');
    store.set({ overviewRange: '24h' }); assert.equal(store.get().overviewRange, '24h');
    store.set({ overviewRange: 'today' }); assert.equal(store.get().overviewRange, 'today');
    store.set({ overviewRange: 'weeklyQuota' }); assert.equal(store.get().overviewRange, 'weeklyQuota');
    store.set({ enabled: false }); assert.equal(store.get().enabled, false);
    assert.equal(Object.hasOwn(DEFAULT_SETTINGS, 'contextLimit'), false);
    store.set({ language: 'en' }); assert.equal(store.get().language, 'en');
    assert.equal(DEFAULT_SETTINGS.autoCompactTokens, 0);
    store.set({ autoCompactTokens: 200000 }); assert.equal(store.get().autoCompactTokens, 200000);
    store.set({ autoCompactTokens: 1000 }); assert.equal(store.get().autoCompactTokens, 1000);
    store.set({ autoCompactTokens: 0 }); assert.equal(store.get().autoCompactTokens, 0);
    store.set({ modelAutoCompactMap: { 'gemini-4-neon': 256000, 'gemini-4-hydrogen': 0 } });
    assert.deepEqual(store.get().modelAutoCompactMap, { 'gemini-4-neon': 256000, 'gemini-4-hydrogen': 0 });
    store.set({ modelAutoCompactMap: {} });
    assert.equal(store.get().pinOverview, false);
    assert.equal(store.get().composerIndicatorTone, 'semantic');
    assert.equal(store.get().composerIndicatorCompact, false);
    assert.equal(store.get().composerQuota, true);
    assert.equal(store.get().composerQuotaWindow, 'auto');
    assert.equal(Object.hasOwn(store.get(), 'betaComposerPredict'), false);
    store.set({
      pinOverview: true,
      composerIndicatorTone: 'muted',
      composerIndicatorCompact: true,
      composerQuota: false,
      composerQuotaWindow: 'weekly'
    });
    assert.equal(store.get().pinOverview, true);
    assert.equal(store.get().composerIndicatorTone, 'muted');
    assert.equal(store.get().composerIndicatorCompact, true);
    assert.equal(store.get().composerQuota, false);
    assert.equal(store.get().composerQuotaWindow, 'weekly');
    store.set(DEFAULT_SETTINGS);
    const before = readFileSync(join(directory, 'settings.json'), 'utf8');
    for (const value of [{ compact: 'false' }, { userBubbleTint: 'yes' }, { userBubblePreset: 'neon' }, { userBubbleColor: 'red' }, { userBubbleColor: '#123;color:red' }, { composerIndicatorTone: 'rainbow' }, { composerQuotaWindow: '1d' }, { betaComposerPredict: true }, { betaAiModel: 'prov_1::gpt-4o-mini' }, { composerQuotaHalo: true }, { composerQuotaHaloWindow: 'auto' }, { unknown: true }, { toString: false }, {language:'invalid'}, {overviewRange:'custom'}, {overviewRange:'invalid'}, {accountViewMode:'grid'}, {accountQuotaWindow:'1h'}, {contextLimit:999999}, {autoCompactTokens:-1}, {autoCompactTokens:999}, {autoCompactTokens:2000001}, {autoCompactTokens:'200k'}, []]) assert.throws(() => store.set(value), /设置/);
    assert.equal(readFileSync(join(directory, 'settings.json'), 'utf8'), before);
    store.set(DEFAULT_SETTINGS); assert.deepEqual(store.get(), DEFAULT_SETTINGS);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('retired translation and prediction settings are ignored without losing marketplace localization', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-retired-translation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const legacy = { contextLimit: 500000, thoughtTranslate: 'ai', thoughtCustomPrompt: 'old', betaThinkingTranslate: true, betaActivityTranslate: true, betaAiTranslateModel: 'old::model', betaComposerPredict: true, betaAiModel: 'p::m', betaAiPredictModel: 'keep::fast' };
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ ...legacy, marketplaceTranslate: true }));
  const store = createSettingsStore(dir);
  const current = store.get();
  for (const key of Object.keys(legacy)) assert.ok(!Object.hasOwn(current, key), key);
  assert.equal(current.marketplaceTranslate, true);
  assert.throws(() => store.set({ betaThinkingTranslate: true }), /设置/);
});

test('settings and priority read UTF-8 BOM and atomically replace legacy JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-windows-json-'));
  try {
    writeFileSync(join(dir, 'settings.json'), '\uFEFF{"language":"ja"}');
    writeFileSync(join(dir, 'priority.json'), '\uFEFF{"scopes":{"local":{"open":true}}}');
    const settings = createSettingsStore(dir);
    const priority = createPriorityStore(dir);
    assert.equal(settings.get().language, 'ja');
    assert.equal(priority.get().open, true);
    settings.set({ enabled: false });
    priority.save('local', { open: false });
    assert.equal(settings.get().language, 'ja');
    assert.equal(settings.get().enabled, false);
    assert.equal(priority.get().open, false);
    assert.deepEqual(readdirSync(dir).sort(), ['priority.json', 'settings.json']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed priority read cannot replace other workspaces with a single scope', context => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-priority-locked-'));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createPriorityStore(dir);
  store.save('local', { open: true });
  const path = join(dir, 'priority.json');
  const before = readFileSync(path);
  const read = fs.readFileSync;
  try {
    fs.readFileSync = (file, ...args) => {
      if (file === path) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return read(file, ...args);
    };
    syncBuiltinESMExports();
    assert.throws(() => store.save('ssh:other', { open: true }), /busy/);
  } finally {
    fs.readFileSync = read;
    syncBuiltinESMExports();
  }
  assert.deepEqual(readFileSync(path), before);
  store.save('ssh:other', { open: true });
  assert.equal(store.get('local').open, true);
  for (const damaged of ['{', '{"scopes":[]}']) {
    writeFileSync(path, damaged);
    assert.throws(() => store.save('local', { open: false }));
    assert.equal(readFileSync(path, 'utf8'), damaged);
  }
});

test('priority persistence keeps local and every remote scope regardless of insertion order', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-priority-scopes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createPriorityStore(dir);
  for (let index = 0; index < 30; index++) {
    const scope = index === 0 ? 'local' : `ssh:host-${index}`;
    store.save(scope, { open: true, entries: [[`conversation-${index}`, { attentionState: 'unread', updatedAtMs: index + 1 }]] });
  }
  store.save('local', { entries: [['latest-local', { attentionState: 'waiting', updatedAtMs: 100 }]] });
  store.save('ssh:new-host', { open: true, entries: [['remote-new', { attentionState: 'active', updatedAtMs: 101 }]] });
  const scopes = JSON.parse(readFileSync(join(dir, 'priority.json'), 'utf8')).scopes;
  assert.equal(Object.keys(scopes).length, 31);
  assert.equal(Object.hasOwn(scopes, 'local'), true);
  assert.equal(store.get('local').open, true);
  assert.equal(store.get('local').entries[0][0], 'latest-local');
  for (let index = 1; index < 30; index++) assert.equal(store.get(`ssh:host-${index}`).entries[0][0], `conversation-${index}`);
  assert.equal(store.get('ssh:new-host').entries[0][0], 'remote-new');
});

test('the native renderer source receives the canonical DEFAULT_SETTINGS', () => {
  const source = nativeSource('https://127.0.0.1', [], { activeModules: [] });
  const match = source.match(/^globalThis\.__agyNativeDefaults=(.+);$/m);
  assert.ok(match);
  assert.deepEqual(JSON.parse(match[1]), DEFAULT_SETTINGS);
});

// Moved from the core: these keys belong to the optics, i18n and chat-flow plugins.
test('new settings keys validate enums and booleans and reject invalid inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-prism-settings-'));
  try {
    const store = createSettingsStore(dir);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);

    // 5 locales
    for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
      assert.equal(store.set({ language: lang }).language, lang);
    }

    // Valid enums and discrete numeric options
    const validEnumSamples = {
      themePalette: ['native', 'obsidian', 'warm', 'terracotta', 'porcelain', 'lilac', 'deepnight', 'custom'],
      wallpaperSwatch: [0, 1, 2],
      wallpaperFit: ['auto', 'contain', 'cover'],
      lightThemePreset: ['crystal', 'alabaster'],
      accentTone: ['follow', 'cobalt', 'iris', 'amber', 'mono'],
      cornerStyle: ['sharp', 'balanced', 'soft'],
      codeFont: ['default', 'jetbrains', 'sfmono', 'fira'],
      ambientIntensity: [0, 35, 70, 100],
      placeholderStyle: ['native', 'studio'],
      logoInk: ['accent', 'foreground'],
      motionLevel: ['off', 'subtle', 'standard', 'ultra'],
      targetFps: [60, 120, 180, 0],
      contextStyle: ['ring', 'vial'],
      scrollBottomMotion: ['native', 'smooth'],
      mascotMode: ['off', 'crab', 'cat', 'pack'],
      linkTarget: ['builtin', 'external']
    };
    for (const [key, values] of Object.entries(validEnumSamples)) {
      for (const v of values) {
        assert.equal(store.set({ [key]: v })[key], v);
      }
    }

    // Valid booleans
    const booleanKeys = [
      'marketplaceTranslate',
      'codeLigatures', 'sidebarCompact', 'sidebarNavFold', 'composerRestyle',
      'smoothCaret', 'streamInk', 'convAura', 'prismRim', 'homeRipple',
      'effortSlider', 'effortMemory', 'codeBlockFold', 'railHoverOutline',
      'inlineStepDiff', 'omniViewer', 'quickContextMenu',
      'translateSessionTitles', 'homeStudio', 'chatModeBeta'
    ];
    for (const key of booleanKeys) {
      assert.equal(store.set({ [key]: true })[key], true);
      assert.equal(store.set({ [key]: false })[key], false);
    }

    // Invalid types and out-of-range rejections without mutating persisted settings
    const before = readFileSync(join(dir, 'settings.json'), 'utf8');
    const badPayloads = [
      { language: 'fr' },
      { themePalette: 'neon' },
      { themePalette: 'dracula' },
      { wallpaperOpacity: 5 },
      { wallpaperOpacity: 105 },
      { wallpaperBlur: -1 },
      { wallpaperBlur: 50 },
      { wallpaperSwatch: 5 },
      { wallpaperFit: 'stretch' },
      { wallpaperPosY: 120 },
      { lightThemePreset: 'paper' },
      { accentTone: 'crimson' },
      { cornerStyle: 'pill' },
      { codeFont: 'comic-sans' },
      { ambientIntensity: 50 },
      { ambientIntensity: '70' },
      { placeholderStyle: 'minimal' },
      { logoInk: 'primary' },
      { motionLevel: 'extreme' },
      { targetFps: 30 },
      { targetFps: '120' },
      { contextStyle: 'tube' },
      { scrollBottomMotion: 'elastic' },
      { mascotMode: 'dog' },
      { linkTarget: 'new-window' },
      { smoothCaret: 'true' },
      { homeStudio: 1 }
    ];
    for (const bad of badPayloads) {
      assert.throws(() => store.set(bad), /设置选项无效/);
    }
    assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8'), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('exportSanitizedSettings and importSanitizedSettings strip secrets cleanly', () => {
  const current = {
    ...DEFAULT_SETTINGS,
    themePalette: 'obsidian'
  };
  const bundle = exportSanitizedSettings(current, {
    apiKey: 'sk-top-secret',
    thoughtProfiles: [
      { id: 'p1', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-hidden-key', model: 'deepseek-chat' }
    ],
    nested: { api_key: 'sk-snake', accessToken: 'tok-abc', proxyUrl: 'socks5://bob:pw@[::1]:1080', note: 'keep-me' }
  });

  assert.equal(bundle.format, 'agy-powertools-settings-v1');
  assert.ok(Date.parse(bundle.exportedAt) > 0);
  assert.equal('apiKey' in bundle, false);
  assert.equal('apiKey' in bundle.thoughtProfiles[0], false);
  assert.equal('api_key' in bundle.nested, false);
  assert.equal('accessToken' in bundle.nested, false);
  assert.equal(bundle.nested.proxyUrl, 'socks5://[::1]:1080');
  assert.equal(bundle.nested.note, 'keep-me');
  assert.equal(JSON.stringify(bundle).includes('secret123'), false);
  assert.equal(JSON.stringify(bundle).includes('sk-hidden-key'), false);

  const patch1 = importSanitizedSettings({
    format: 'agy-powertools-settings-v1',
    settings: {
      ...bundle.settings,
      motionLevel: 'ultra',
      unknownField: 'ignore',
      __proto__: { polluted: true }
    }
  }, current);
  assert.equal(patch1.motionLevel, 'ultra');
  assert.equal('unknownField' in patch1, false);


  // Invalid bundles throw clear Chinese error
  for (const invalid of [null, [], '{}', 'not-json', { format: 'wrong', settings: { compact: false } }, { settings: { unknownOnly: 1 } }, { settings: 'bad' }]) {
    assert.throws(() => importSanitizedSettings(invalid, current), /配置 JSON 格式无效/);
  }
});
