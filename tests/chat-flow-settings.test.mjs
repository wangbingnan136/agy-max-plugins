import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { pluginRuleFiles, syncRuntimeModuleIntegrations } from '@agy-max/core-src/packages/core/module-registry.mjs';
import { CHAT_FLOW_DEFAULTS } from '../plugins/chat-flow/settings.mjs';

const settingsSource = readFileSync(new URL('../plugins/chat-flow/native-chat-flow-settings.js', import.meta.url), 'utf8');

function makeHarness({ options = {}, adapter = {}, services = {} } = {}) {
  const registrations = {};
  const hooks = {};
  const bus = {
    registerSettingsGroup: (moduleId, spec) => { registrations.settings = { moduleId, spec }; },
    onHook: (slot, moduleId, fn) => { hooks[slot] = { moduleId, fn }; return () => {}; },
    getService: name => services[name] || null
  };
  const context = vm.createContext({ __agyModuleBus: bus, console });
  vm.runInContext(settingsSource, context);

  let hookIdx = 0;
  let stateSlots = [];
  const effects = [];
  const R = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      const flat = [];
      for (const child of children) Array.isArray(child) ? flat.push(...child) : flat.push(child);
      return { type, props: props || {}, children: flat };
    },
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in stateSlots)) stateSlots[idx] = typeof init === 'function' ? init() : init;
      return [stateSlots[idx], next => { stateSlots[idx] = typeof next === 'function' ? next(stateSlots[idx]) : next; }];
    },
    useEffect(fn) { effects.push(fn); },
    useRef: init => ({ current: init })
  };
  const h = R.createElement;
  const opts = { enabled: true, language: 'zh-CN', ...options };
  const changes = [];
  const env = {
    options: () => opts,
    state: () => ({ contextWindow: { maxTokens: 200000 } }),
    change: async patch => { changes.push(patch); Object.assign(opts, patch); },
    adapter,
    subscribe: () => () => {},
    jumpToSearchHit: hit => adapter.jumpToSearchHit?.(hit)
  };
  const text = (zh, en) => (opts.language === 'en' ? en : zh);
  const section = (title, children) => h('section', { 'data-agy-settings-section': title }, children);
  const UP = ({ label, description, rightElement, ...rest }) => h('div', { label, description, ...rest }, rightElement);
  const TP = ({ children, ...rest }) => h('div', { className: 'tp', ...rest }, children);
  const Select = ({ testId, items, value, onChange, ...rest }) => h('select', { 'data-testid': testId, value, ...rest }, ...(items || []).map(([k, label]) => h('option', { key: k, value: k }, label)), { onChange });
  const Uy = ({ children, ...props }) => h('button', props, children);
  const toggle = (key, label, description) => h('div', { 'data-testid': `agy-setting-row-${key}`, label, description });
  const kit = {
    R, h, t: v => v, toTw: s => s, icon: () => null, n: v => String(v), card: (title, children) => h('div', { className: 'card' }, title, children),
    settingsSection: section, Select
  };
  const ctx = {
    R, h, t: v => v, text, env, options: opts, isFilteringAll: true, toggle,
    labelWithTip: label => label, renderNumBox: () => null, settingsSection: section, Select, UP, TP, Uy
  };

  const expand = node => {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type({ ...(node.props || {}), children: node.children }));
    return { ...node, children: (node.children || []).map(expand) };
  };
  const render = (component, props = {}, { reset = true } = {}) => {
    hookIdx = 0;
    effects.length = 0;
    if (reset) stateSlots = [];
    const raw = typeof component === 'function' ? component(props) : component;
    return expand(raw);
  };
  const findAll = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const c of node) findAll(c, pred, out); return out; }
    if (pred(node)) out.push(node);
    for (const c of node.children || []) findAll(c, pred, out);
    return out;
  };
  const byTestId = (node, id) => findAll(node, n => n.props?.['data-testid'] === id)[0] || null;
  const flush = () => new Promise(r => setTimeout(r, 0));

  return { registrations, hooks, kit, ctx, opts, changes, env, render, findAll, byTestId, flush };
}

test('chat-flow registers its composer/efficiency settings groups with the moved rows', () => {
  const h = makeHarness();
  const spec = h.registrations.settings?.spec;
  assert.ok(spec, 'settings group registered');
  assert.equal(h.registrations.settings.moduleId, 'chat-flow');
  assert.deepEqual(Array.from(spec.groups, g => g.id), ['composer', 'efficiency']);
  assert.equal(spec.aliases.context, 'efficiency');
  assert.equal(spec.groups[0].label(h.ctx), '输入与阅读');

  const composer = h.render(spec.groups[0].render(h.kit, h.ctx));
  for (const key of ['compact', 'longPasteMode', 'longPasteThreshold', 'inlineImages', 'hdImagePaste', 'queueReorder', 'goalBar', 'effortSlider', 'effortMemory', 'codeBlockFold', 'inlineStepDiff', 'quickContextMenu', 'railHoverOutline', 'responseBranch', 'messageEdit', 'copySessionMarkdown']) {
    assert.ok(h.byTestId(composer, `agy-setting-row-${key}`), `composer missing ${key}`);
  }

  const efficiency = h.render(spec.groups[1].render(h.kit, h.ctx));
  for (const key of ['conversationMove', 'btwSubtree', 'keepTurnOutline', 'keepOverviewOpen', 'pinOverview', 'prefixLock', 'docCompact', 'docCompactInlineChars', 'stageUpdates', 'efficientIO', 'pragmaticCoding', 'actualMaxTokens']) {
    assert.ok(h.byTestId(efficiency, `agy-setting-row-${key}`), `efficiency missing ${key}`);
  }
  assert.equal(h.byTestId(efficiency, 'agy-setting-row-contextLimit'), null);
  assert.equal(settingsSource.includes('·'), false, 'settings UI text must not contain middle dots');
  h.opts.language = 'en';
  assert.equal(spec.groups[0].label(h.ctx), 'Input & Reading');
  assert.equal(spec.groups[1].label(h.ctx), 'Nav, Cache & Efficiency');
});

test('parallel search explains managed agy-fast on old and new cores without changing preferences', () => {
  for (const [language, hint] of [['zh-CN', /agy-fast.*自动暂停.*旧版.*关闭/], ['en', /agy-fast.*pauses.*older cores.*off/]]) {
    const h = makeHarness({ options: { language, agyFast: true, efficientIO: true } });
    const tree = h.render(h.registrations.settings.spec.groups[1].render(h.kit, h.ctx));
    assert.match(h.byTestId(tree, 'agy-setting-row-efficientIO').props.description, hint);
    assert.deepEqual(h.changes, []);
  }
});

test('parallel search yields to active managed agy-fast and resumes with the original preference', t => {
  const installedPluginDir = mkdtempSync(join(tmpdir(), 'chat-rules-'));
  t.after(() => rmSync(installedPluginDir, { recursive: true, force: true }));
  writeFileSync(join(installedPluginDir, 'plugin.json'), '{}');
  const rules = join(installedPluginDir, 'rules');
  mkdirSync(rules);
  const [chat, fast] = ['chat-flow', 'agy-fast'].map(id => {
    const dir = join(import.meta.dirname, '../plugins', id);
    return { id, dir, manifest: JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')) };
  });
  assert.equal(CHAT_FLOW_DEFAULTS.efficientIO, false);
  assert.equal(chat.manifest.rules.find(r => r.setting === 'efficientIO').unlessSetting, 'agyFast');
  const rule = pluginRuleFiles(chat.id, chat.manifest, chat.dir).find(r => r.setting === 'efficientIO');
  const target = join(rules, rule.target);
  const settings = { ...CHAT_FLOW_DEFAULTS, agyFast: true };
  const sync = (...plugins) => syncRuntimeModuleIntegrations({ installedPluginDir, plugins, settings });
  sync(chat);
  assert.equal(existsSync(target), false);
  settings.efficientIO = true;
  sync(chat);
  assert.match(readFileSync(target, 'utf8'), /Follow .*agy-fast/);
  sync(chat, fast);
  assert.equal(existsSync(target), !('unlessSetting' in rule), 'only older cores keep both rules');
  assert.equal(existsSync(join(rules, 'agy-max-plugin-chat-flow-stage-updates.md')), true);
  settings.agyFast = false;
  sync(chat, fast);
  assert.ok(existsSync(target));
  settings.agyFast = true;
  sync(chat, fast);
  sync(chat);
  assert.ok(existsSync(target), 'an uninstalled provider cannot block the rule');
  assert.equal(settings.efficientIO, true);
});

test('chat-flow system section keeps archived-chat grouping, restore, and batch delete', async () => {
  const now = Date.now();
  const unarchived = [];
  const deleted = [];
  const adapter = {
    conversationDirectory: () => ({
      byId: {
        a: { id: 'a', title: 'Alpha', archived: true, projectId: 'p1', projectName: 'Project One', updatedAtMs: now },
        b: { id: 'b', title: 'Beta', archived: true, projectName: '', updatedAtMs: now - 1000 }
      }
    }),
    unarchiveConversations: async ids => { unarchived.push(...ids); },
    deleteConversations: async ids => { deleted.push(...ids); return { deletedCount: ids.length, failed: [] }; },
    store: () => null
  };
  const h = makeHarness({ adapter });
  const hook = h.hooks['settings.systemSections']?.fn;
  assert.ok(hook, 'system section hook registered');
  const sections = hook([], { kit: h.kit, settingsCtx: h.ctx });
  assert.equal(sections.length, 1);
  let tree = h.render(sections[0]);
  assert.ok(h.byTestId(tree, 'agy-archived-chats-card'));
  assert.equal(h.findAll(tree, n => n.props?.['data-testid'] === 'agy-archived-row').length, 2);
  assert.ok(h.findAll(tree, n => n.props?.['data-testid'] === 'agy-archived-group').length >= 2);

  const restore = h.findAll(tree, n => n.props?.['data-testid'] === 'agy-archived-restore-btn')[0];
  await restore.props.onClick();
  await h.flush();
  assert.equal(unarchived[0], 'a');
  assert.ok(h.byTestId(h.render(sections[0], {}, { reset: false }), 'agy-archived-feedback'));

  // Batch delete asks for confirmation first, then sends every filtered id.
  let refreshed = h.render(sections[0], {}, { reset: false });
  h.byTestId(refreshed, 'agy-archived-delete-all-btn').props.onClick();
  refreshed = h.render(sections[0], {}, { reset: false });
  const confirm = h.byTestId(refreshed, 'agy-archived-confirm-ok');
  assert.ok(confirm, 'batch delete confirmation is shown');
  await confirm.props.onClick();
  await h.flush();
  assert.deepEqual([...deleted].sort(), ['a', 'b']);
});
