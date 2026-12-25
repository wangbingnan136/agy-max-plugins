import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { CORE_DIR } from '../scripts/core-path.mjs';

const nativeUiSource = readFileSync(CORE_DIR + '/lib/native-ui.js', 'utf8');
const busSource = readFileSync(CORE_DIR + '/packages/core/client-bus.js', 'utf8');
const chatTreeSource = readFileSync(new URL('../plugins/chat-flow/native-chat-tree.js', import.meta.url), 'utf8');
const chatFlowUiSource = readFileSync(new URL('../plugins/chat-flow/native-chat-flow-ui.js', import.meta.url), 'utf8');

test('native-ui gates sidebar copy-markdown on chat-flow, wires ToastBridge without telemetry, falls back to host clipboard.write when unfocused, and mounts ResponseActions on multi-response turns', async () => {
  class FakeEl {
    constructor(tag, attrs = {}, children = []) {
      this.tag = tag;
      this.attrs = { ...attrs };
      this.dataset = {};
      this.style = {};
      this.children = [];
      this.parentElement = null;
      this.isConnected = false;
      this.value = '';
      for (const c of children) this.appendChild(c);
    }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children[0] || null; }
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    append(child) { return this.appendChild(child); }
    appendChild(child) {
      if (child.parentElement) {
        const prev = child.parentElement.children.indexOf(child);
        if (prev >= 0) child.parentElement.children.splice(prev, 1);
      }
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    }
    insertBefore(child, before) {
      if (child.parentElement) {
        const prev = child.parentElement.children.indexOf(child);
        if (prev >= 0) child.parentElement.children.splice(prev, 1);
      }
      child.parentElement = this;
      child.isConnected = true;
      const idx = before ? this.children.indexOf(before) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
      this.isConnected = false;
    }
    addEventListener() {}
    focus() {}
    select() {}
    setSelectionRange() {}
    matches(sel) {
      return sel.split(',').some(part => {
        part = part.trim();
        let rest = part;
        const tagM = rest.match(/^([a-z]+)/i);
        if (tagM) {
          if (this.tag.toLowerCase() !== tagM[1].toLowerCase()) return false;
          rest = rest.slice(tagM[1].length);
        }
        const attrRe = /\[([^=\]]+)(?:="([^"]*)")?\]/g;
        let am;
        let anyAttr = false;
        while ((am = attrRe.exec(rest))) {
          anyAttr = true;
          const val = this.attrs[am[1]];
          if (am[2] !== undefined ? val !== am[2] : val === undefined) return false;
        }
        return Boolean(tagM || anyAttr);
      });
    }
    closest(sel) {
      for (let el = this; el; el = el.parentElement) if (el.matches(sel)) return el;
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const c of node.children) {
          if (c.matches(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  function createHarness({ modules, focused = false, hostClipboardReply = { ok: true }, webClipboardImpl = null, execCopyResult = false, nativeFork = false }) {
    const head = new FakeEl('head');
    const body = new FakeEl('body');
    head.isConnected = true;
    body.isConnected = true;
    const rootDiv = body.appendChild(new FakeEl('div', { id: 'root' }));
    const appShell = rootDiv.appendChild(new FakeEl('div', { class: 'app-shell' }));
    appShell.appendChild(new FakeEl('a', { href: '/customizations' }));

    // Historical multi-response conversation DOM without data-turn-content
    const convView = appShell.appendChild(new FakeEl('div', { 'data-testid': 'conversation-view' }));
    const turn1Wrap = convView.appendChild(new FakeEl('div'));
    turn1Wrap.appendChild(new FakeEl('div', { 'data-testid': 'user-input-step' }));
    const resp1a = turn1Wrap.appendChild(new FakeEl('div', { 'data-testid': 'agent-response' }, [
      new FakeEl('div', { 'data-markdown-root': '' }, [new FakeEl('button', { 'aria-label': 'Copy' })])
    ]));
    const resp1b = turn1Wrap.appendChild(new FakeEl('div', { 'data-testid': 'agent-response' }));
    const toolbar1 = turn1Wrap.appendChild(new FakeEl('div', { 'data-testid': 'cascade-system-message-toolbar' }));
    const btnRow1 = toolbar1.appendChild(new FakeEl('div'));
    btnRow1.appendChild(new FakeEl('button', { 'aria-label': '差评', 'data-agy-original-aria-label': 'Bad response' }));

    const turn2Wrap = convView.appendChild(new FakeEl('div'));
    turn2Wrap.appendChild(new FakeEl('div', { 'data-testid': 'user-input-step' }));
    const resp2 = turn2Wrap.appendChild(new FakeEl('div', { 'data-testid': 'agent-response' }, [
      new FakeEl('div', { 'data-markdown-root': '' }, [new FakeEl('button', { 'aria-label': 'Copy' })])
    ]));

    const attrs = new Set();
    const document = {
      readyState: 'complete',
      head,
      body,
      activeElement: null,
      documentElement: {
        style: { setProperty() {}, removeProperty() {} },
        toggleAttribute(name, force) { if (force === undefined ? !attrs.has(name) : force) attrs.add(name); else attrs.delete(name); },
        removeAttribute(name) { attrs.delete(name); },
        hasAttribute(name) { return attrs.has(name); }
      },
      hasFocus: () => focused,
      execCommand: () => execCopyResult,
      createElement: tag => new FakeEl(tag),
      addEventListener() {},
      querySelector: sel => body.querySelector(sel),
      querySelectorAll: sel => body.querySelectorAll(sel)
    };

    const toasts = [];
    const rpcCalls = [];
    const mountedKinds = [];
    const reactEffects = [];
    const baseMenu = () => [{ id: 'copy', label: 'Copy', items: [{ id: 'copy-id', label: 'Copy ID' }] }, ...(nativeFork ? [{ id: 'fork', label: 'Fork', items: [] }] : [])];

    const context = vm.createContext({
      document,
      location: { pathname: '/c/conv-hist' },
      navigator: {
        clipboard: {
          writeText: webClipboardImpl || (async () => { throw new Error('NotAllowedError: Document is not focused.'); })
        }
      },
      AbortController,
      React: {
        Fragment: Symbol('Fragment'),
        createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
        useEffect: fn => { reactEffects.push(fn); },
        useState: init => [typeof init === 'function' ? init() : init, () => {}],
        useLayoutEffect: () => {}
      },
      ReactDOM: {
        createRoot(mount) {
          mountedKinds.push(mount.dataset.agyPowertoolsRoot);
          return {
            render(tree) {
              if (typeof tree?.type === 'function') {
                tree.type(tree.props || {});
                while (reactEffects.length) reactEffects.shift()();
              }
            },
            unmount() {}
          };
        }
      },
      HC() {},
      dq() { return null; },
      um: () => payload => { toasts.push(payload); },
      HU: meta => meta?.stepIndex,
      lHc: baseMenu,
      __agyInstalledModules: modules,
      __agyInitialSettings: { enabled: true, copySessionMarkdown: true, responseBranch: true },
      __agyNativeAdapter: {
        wrap: el => el,
        fiber: el => {
          if (el === resp1a || el === resp1b) return { memoizedProps: { container: { steps: [{ step: { case: 'userInput' }, metadata: { stepIndex: 0 } }] } }, return: null };
          if (el === resp2) return { memoizedProps: { container: { steps: [{ step: { case: 'userInput' }, metadata: { stepIndex: 3 } }] } }, return: null };
          return null;
        },
        conversationDirectory: () => ({ byId: { 'conv-hist': { title: 'Hist Chat' } } })
      },
      __agyPowertoolsHost: raw => {
        const req = JSON.parse(raw);
        rpcCalls.push(req);
        if (req.method === 'settings.get') {
          queueMicrotask(() => context.__agyPowertoolsReceive?.(req.id, { enabled: true, copySessionMarkdown: true, responseBranch: true }));
        } else if (req.method === 'state') {
          queueMicrotask(() => context.__agyPowertoolsReceive?.(req.id, {
            conversationId: 'conv-hist',
            turns: [
              { turnNumber: 1, stepIndexStart: 0, stepIndexEnd: 2, status: 'complete' },
              { turnNumber: 2, stepIndexStart: 3, stepIndexEnd: 4, status: 'complete' }
            ]
          }));
        } else if (req.method === 'sessions.markdown') {
          queueMicrotask(() => context.__agyPowertoolsReceive?.(req.id, {
            ok: true,
            conversationId: req.payload.conversationId,
            turnCount: 2,
            markdown: '# Hist Chat\n\nBody\n'
          }));
        } else if (req.method === 'clipboard.write') {
          queueMicrotask(() => context.__agyPowertoolsReceive?.(req.id, hostClipboardReply));
        } else {
          queueMicrotask(() => context.__agyPowertoolsReceive?.(req.id, {}));
        }
      },
      MutationObserver: class { observe() {} disconnect() {} },
      setInterval: () => 1,
      clearInterval() {},
      setTimeout,
      clearTimeout
    });

    vm.runInContext(busSource, context);
    vm.runInContext(chatTreeSource, context);
    vm.runInContext(chatFlowUiSource, context);
    vm.runInContext(nativeUiSource, context);
    return { context, toasts, rpcCalls, mountedKinds, btnRow1, turn2Wrap };
  }

  // 1. chat-flow disabled -> extendedMenu must NOT inject agy-copy-session-md or agy-native-fork
  {
    const h = createHarness({ modules: ['telemetry', 'workspace-nav', 'i18n'] });
    const items = h.context.lHc('conv-hist', {});
    const copySub = items.find(i => i.id === 'copy');
    assert.ok(!copySub.items.some(sub => sub.id === 'agy-copy-session-md'), 'copy-session-md must be gated on chat-flow');
    assert.ok(!items.some(i => i.id === 'agy-native-fork'), 'native-fork must be gated on chat-flow');
    h.context.__agyPowertools.dispose();
  }

  // 2. chat-flow enabled WITHOUT telemetry/workspace-nav + unfocused -> ToastBridge wires notify, host clipboard.write succeeds
  {
    const h = createHarness({ modules: ['chat-flow'], focused: false, hostClipboardReply: { ok: true } });
    assert.ok(h.mountedKinds.includes('toast-bridge'), 'ToastBridge must mount even without telemetry/workspace-nav');
    const items = h.context.lHc('conv-hist', {});
    const copySub = items.find(i => i.id === 'copy');
    const mdItem = copySub.items.find(sub => sub.id === 'agy-copy-session-md');
    assert.ok(mdItem, 'copy-session-md should appear when chat-flow is active');
    assert.ok(items.some(i => i.id === 'agy-native-fork'), 'a client without its own Fork entry gets ours');
    // Antigravity 2.39+ lists its own Fork entry: ours must not appear next to it.
    const withNative = createHarness({ modules: ['chat-flow'], nativeFork: true });
    const forkIds = withNative.context.lHc('conv-hist', {}).map(i => i.id).filter(id => /fork/.test(id));
    assert.equal(forkIds.join(','), 'fork');
    withNative.context.__agyPowertools.dispose();
    mdItem.onClick();
    await new Promise(r => setTimeout(r, 30));
    const clipReq = h.rpcCalls.find(c => c.method === 'clipboard.write');
    assert.ok(clipReq, 'unfocused copy must invoke clipboard.write RPC');
    assert.equal(clipReq.payload.text, '# Hist Chat\n\nBody\n');
    assert.ok(h.toasts.some(t => t.tag === 'agy-copy-md-ok'), 'ToastBridge must deliver success toast');
    h.context.__agyPowertools.dispose();
  }

  // 3. Unfocused + mock host returns {} (not { ok: true }) -> falls back to navigator.clipboard.writeText
  {
    const written = [];
    const h = createHarness({
      modules: ['chat-flow'],
      focused: false,
      hostClipboardReply: {},
      webClipboardImpl: async text => { written.push(text); }
    });
    const mdItem = h.context.lHc('conv-hist', {}).find(i => i.id === 'copy').items.find(s => s.id === 'agy-copy-session-md');
    mdItem.onClick();
    await new Promise(r => setTimeout(r, 30));
    assert.deepEqual(written, ['# Hist Chat\n\nBody\n']);
    assert.ok(h.toasts.some(t => t.tag === 'agy-copy-md-ok'));
    h.context.__agyPowertools.dispose();
  }

  // 4. Historical multi-response turn mounts ResponseActions once on toolbar1 and does NOT mount on turn2 (no toolbar)
  {
    const h = createHarness({ modules: ['telemetry', 'chat-flow'], focused: true });
    await new Promise(r => setTimeout(r, 40));
    const mountedInRow1 = h.btnRow1.children.filter(c => c.dataset?.agyPowertoolsRoot === 'response-actions');
    const mountedInTurn2 = h.turn2Wrap.querySelectorAll('[data-agy-powertools-root="response-actions"]');
    assert.equal(mountedInRow1.length, 1, 'multi-response turn must mount exactly one ResponseActions in toolbar');
    assert.equal(mountedInTurn2.length, 0, 'turn without toolbar must not match markdown Copy or steal turn 1 toolbar');
    h.context.__agyPowertools.dispose();
  }
});

test('chat-flow window controller drives the workbench factory and disposes it', () => {
  const calls = [];
  let opts = { enabled: true, homeStudio: false, effortSlider: true };
  const doc = {
    head: { append() {}, appendChild() {} },
    body: {},
    documentElement: { toggleAttribute() {}, removeAttribute() {} },
    createElement() { return { dataset: {}, textContent: '', setAttribute() {}, remove() {} }; },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null
  };
  const context = vm.createContext({
    document: doc,
    location: { pathname: '/c/c1' },
    AbortController,
    setTimeout, clearTimeout,
    __agyInstalledModules: ['chat-flow'],
    __agyCreateWorkbench: () => {
      calls.push('create');
      return { sync: value => calls.push(['sync', value.enabled]), dispose: () => calls.push('dispose') };
    }
  });
  vm.runInContext(busSource, context);
  vm.runInContext(chatFlowUiSource, context);
  const env = {
    R: { createElement: () => ({}) }, h: () => ({}), document: doc, window: {},
    adapter: {}, request: async () => ({}),
    options: () => opts, change: async () => {},
    hasModule: id => id === 'chat-flow', getService: () => null, getPanels: () => null,
    isSsh: () => false, isMac: false, currentId: () => '',
    state: () => null, stateForConversation: () => null, isExecActive: () => false, isTurnRunning: () => false,
    turnFor: () => null, findResponseActionRow: () => null,
    refresh: () => {}, mount: () => {}, emit: () => {}, useRevision: () => 0,
    t: value => value, uiText: (_zh, en) => en,
    navigateToConversation: () => {}, copyConversationMarkdown: () => {}, branchAndNavigate: () => {},
    renderRoot: () => {}, rootsGet: () => null, rootsEntries: () => [], dropRoot: () => {}, dropRoots: () => {},
    writeClipboardText: async () => {}, notify: () => {}, onConversationMoved: () => {}
  };
  const spec = context.__agyModuleBus.listControllers()[0];
  const controller = spec.create(env);
  assert.deepEqual(calls.slice(0, 2), ['create', ['sync', true]]);
  opts = { ...opts, enabled: false };
  controller.syncOptions();
  assert.deepEqual(calls.at(-1), ['sync', false]);
  controller.dispose();
  assert.equal(calls.at(-1), 'dispose');
});

test('chat-flow keeps one outline across native navigation, view changes and missing state', t => {
  let nativeVisible = false;
  const newView = () => ({
    isConnected: true,
    querySelector: selector => nativeVisible && selector.includes('conversation-navigator') ? { closest: () => null } : null
  });
  let view = newView();
  const views = [view];
  let state = { conversationId: 'c1', turns: [{}, {}] };
  const doc = {
    head: { append() {} }, body: {},
    documentElement: { toggleAttribute() {}, removeAttribute() {} },
    createElement: () => ({ dataset: {}, textContent: '', setAttribute() {}, remove() {} }),
    addEventListener() {}, removeEventListener() {},
    querySelector: selector => selector === '[data-testid="conversation-view"]' ? views[0] : null,
    querySelectorAll: selector => selector === '[data-testid="conversation-view"]' ? views : []
  };
  const roots = new Map();
  const other = { kind: 'user-fold', mount: { isConnected: true }, source: view };
  roots.set('other', other);
  const options = { enabled: true, keepTurnOutline: true };
  const context = vm.createContext({
    document: doc, location: { pathname: '/c/c1', search: '' }, AbortController, setTimeout, clearTimeout,
    __agyInstalledModules: ['chat-flow']
  });
  vm.runInContext(busSource, context);
  vm.runInContext(chatFlowUiSource, context);
  const controller = context.__agyModuleBus.listControllers()[0].create({
    R: { createElement: () => ({}) }, h: () => ({}), document: doc, window: {}, adapter: {}, request: async () => ({}),
    options: () => options, change: async () => {}, hasModule: id => id === 'chat-flow', getService: () => null,
    getPanels: () => ({ Outline: () => ({}) }), isSsh: () => false, isMac: false, currentId: () => 'c1',
    state: () => state, stateForConversation: () => null,
    isExecActive: () => false, isTurnRunning: () => false, turnFor: () => null, findResponseActionRow: () => null,
    refresh() {}, mount() {}, emit() {}, useRevision: () => 0, t: value => value, uiText: (_zh, en) => en,
    navigateToConversation() {}, copyConversationMarkdown() {}, branchAndNavigate() {},
    renderRoot: (key, _parent, _before, source, _tree, kind) => roots.set(key, { kind, source, mount: { isConnected: true } }),
    rootsEntries: () => [...roots], dropRoot: key => roots.delete(key),
    dropRoots(kinds) { for (const [key, entry] of roots) if (kinds.includes(entry.kind)) roots.delete(key); },
    writeClipboardText: async () => {}, notify() {}, onConversationMoved() {}
  });

  t.after(() => controller.dispose());
  const check = (expected, message) => {
    controller.mountUi('c1');
    assert.deepEqual([...roots.keys()], expected ? ['other', view] : ['other'], message);
  };
  check(true, 'fallback mounts while native navigation is absent');
  check(true, 'a second repaint keeps exactly one root');
  nativeVisible = true;
  check(false, 'a late native navigator takes over');
  nativeVisible = false;
  check(true, 'the fallback returns when the navigator is hidden');
  const prior = view;
  prior.hidden = true;
  view = newView();
  views.push(view);
  check(true, 'a hidden connected prior view must not keep its outline');
  prior.hidden = false;
  prior.dataset = { cascadeId: 'c2' };
  view.dataset = { cascadeId: 'c1' };
  check(true, 'only the selected conversation gets an outline in a split view');
  view.hidden = true;
  check(false, 'a visible neighbour never receives the hidden conversation outline');
  view.hidden = false;
  state = null;
  check(false, 'no stale rail while loading a different conversation');
  state = { conversationId: 'c1', turns: [{}] };
  check(false, 'a single turn needs no outline');
  state.turns.push({});
  check(true, 'new turns restore the outline');
  options.keepTurnOutline = false;
  check(false, 'turning off the outline leaves other UI roots alone');
});

test('chat-flow single-tilde guard unstrikes ~ranges~ while preserving ~~strikethrough~~ and <del>, and cleans up on dispose', () => {
  const makeNode = (tag, attrs = {}, text = '') => {
    const node = {
      tag, attrs: { ...attrs }, textContent: text, children: [], parentElement: null, isConnected: true,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      removeAttribute(k) { delete this.attrs[k]; },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      matches(sel) {
        return sel.split(',').some(p => {
          p = p.trim();
          const m = p.match(/^([a-z]+)?(?:\[([^=\]]+)(?:="([^"]*)")?\])?$/i);
          if (!m) return false;
          if (m[1] && this.tag.toLowerCase() !== m[1].toLowerCase()) return false;
          if (m[2]) {
            const v = this.attrs[m[2]];
            if (m[3] !== undefined ? v !== m[3] : v === undefined) return false;
          }
          return Boolean(m[1] || m[2]);
        });
      },
      closest(sel) { for (let el = this; el; el = el.parentElement) if (el.matches(sel)) return el; return null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = n => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
        walk(this);
        return out;
      }
    };
    return node;
  };
  const body = makeNode('body');
  const mdRoot = body.appendChild(makeNode('div', { 'data-markdown-root': 'true' }));
  mdRoot.__reactFiber$1 = {
    memoizedProps: { markdown: 'Range ~10~20 and ~~real strike~~ plus <del>html del</del> and `~code~` and $~math~$' },
    return: null
  };
  const delSingle = mdRoot.appendChild(makeNode('del', {}, '10'));
  const delDouble = mdRoot.appendChild(makeNode('del', {}, 'real strike'));
  const delHtml = mdRoot.appendChild(makeNode('del', {}, 'html del'));
  const codeWrap = mdRoot.appendChild(makeNode('code'));
  const delInCode = codeWrap.appendChild(makeNode('del', {}, 'code'));

  const doc = {
    head: { append() {} },
    body,
    documentElement: { toggleAttribute() {}, removeAttribute() {} },
    createElement: () => ({ dataset: {}, textContent: '', setAttribute() {}, remove() {} }),
    addEventListener() {}, removeEventListener() {},
    querySelectorAll: sel => body.querySelectorAll(sel),
    querySelector: sel => body.querySelectorAll(sel)[0] || null
  };
  let opts = { enabled: true };
  const context = vm.createContext({
    document: doc, location: { pathname: '/c/c1' }, AbortController, setTimeout, clearTimeout,
    __agyInstalledModules: ['chat-flow']
  });
  vm.runInContext(busSource, context);
  vm.runInContext(chatFlowUiSource, context);
  const controller = context.__agyModuleBus.listControllers()[0].create({
    R: { createElement: () => ({}) }, h: () => ({}), document: doc, window: {},
    adapter: {}, request: async () => ({}),
    options: () => opts, change: async () => {},
    hasModule: id => id === 'chat-flow', getService: () => null, getPanels: () => null,
    isSsh: () => false, isMac: false, currentId: () => '',
    state: () => null, stateForConversation: () => null, isExecActive: () => false, isTurnRunning: () => false,
    turnFor: () => null, findResponseActionRow: () => null,
    refresh: () => {}, mount: () => {}, emit: () => {}, useRevision: () => 0,
    t: value => value, uiText: (_zh, en) => en,
    navigateToConversation: () => {}, copyConversationMarkdown: () => {}, branchAndNavigate: () => {},
    renderRoot: () => {}, rootsGet: () => null, rootsEntries: () => [], dropRoot: () => {}, dropRoots: () => {},
    writeClipboardText: async () => {}, notify: () => {}, onConversationMoved: () => {}
  });

  assert.equal(delSingle.getAttribute('data-agy-single-tilde'), '1', 'single-tilde range gets unstricken');
  assert.equal(delDouble.getAttribute('data-agy-single-tilde'), null, 'double-tilde stays struck');
  assert.equal(delHtml.getAttribute('data-agy-single-tilde'), null, 'explicit HTML <del> stays struck');
  assert.equal(delInCode.getAttribute('data-agy-single-tilde'), null, 'code block untouched');

  controller.dispose();
  assert.equal(delSingle.getAttribute('data-agy-single-tilde'), null, 'dispose removes attribute cleanly');
});
