import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../plugins/chat-flow/native-chat-tree.js', import.meta.url), 'utf8');

function matchPart(el, part) {
  part = part.trim();
  if (!part) return false;
  if (part === '*') return true;
  let rest = part;
  const tag = rest.match(/^([a-zA-Z][\w-]*)/);
  if (tag) {
    if (el.tagName.toLowerCase() !== tag[1].toLowerCase()) return false;
    rest = rest.slice(tag[0].length);
  }
  for (const cls of rest.matchAll(/\.([\w-]+)/g)) {
    if (!el.className.split(/\s+/).includes(cls[1])) return false;
  }
  for (const attr of rest.matchAll(/\[([\w-]+)(?:(\^?=|\*=)"([^"]*)")?\]/g)) {
    const value = el.getAttribute(attr[1]);
    if (attr[2] === undefined) {
      if (value === null) return false;
    } else if (attr[2] === '^=') {
      if (value === null || !value.startsWith(attr[3])) return false;
    } else if (attr[2] === '*=') {
      if (value === null || !value.includes(attr[3])) return false;
    } else if (value !== attr[3]) {
      return false;
    }
  }
  return true;
}

function matches(el, selector) {
  return selector.split(',').some(part => matchPart(el, part));
}

class El {
  constructor(tagName, attrs = {}) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this.listeners = new Map();
    this.rect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'class') this.className = value;
      else this.attrs[key] = String(value);
    }
  }
  get className() { return this.attrs.class || ''; }
  set className(value) { this.attrs.class = String(value); }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return key in this.attrs ? this.attrs[key] : null; }
  removeAttribute(key) { delete this.attrs[key]; }
  hasAttribute(key) { return key in this.attrs; }
  appendChild(node) {
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    this.children.push(node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }
  insertBefore(node, before) {
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    const index = this.children.indexOf(before);
    if (index >= 0) this.children.splice(index, 0, node);
    else this.children.push(node);
    return node;
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    node.parentElement = null;
  }
  remove() {
    if (this.parentElement) this.parentElement.removeChild(this);
  }
  matches(selector) { return matches(this, selector); }
  closest(selector) {
    for (let cur = this; cur; cur = cur.parentElement) {
      if (matches(cur, selector)) return cur;
    }
    return null;
  }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > ')) {
      const childSelector = selector.slice(':scope > '.length);
      return this.children.filter(child => matches(child, childSelector));
    }
    const out = [];
    const visit = node => {
      for (const child of node.children) {
        if (matches(child, selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  removeEventListener(type) { this.listeners.delete(type); }
  getBoundingClientRect() { return this.rect; }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentElement) if (cur === this) return true;
    return false;
  }
}

function makeHarness({ adapterDom, currentId = () => 'sq-1', snapshot = {} } = {}) {
  const html = new El('html');
  const head = new El('head');
  const body = new El('body');
  html.append(head, body);
  const documentListeners = new Map();
  const windowListeners = new Map();
  const document = {
    head,
    body,
    hidden: false,
    createElement: tag => new El(tag),
    createElementNS: (_ns, tag) => new El(tag),
    querySelector: selector => html.querySelector(selector),
    querySelectorAll: selector => html.querySelectorAll(selector),
    addEventListener: (type, fn) => documentListeners.set(type, fn),
    removeEventListener: type => documentListeners.delete(type)
  };
  const window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: (type, fn) => windowListeners.set(type, fn),
    removeEventListener: type => windowListeners.delete(type),
    dispatchEvent() {}
  };
  const context = vm.createContext({
    document,
    window,
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    setTimeout,
    clearTimeout,
    MutationObserver: class { observe() {} disconnect() {} },
    console
  });
  vm.runInContext(source, context);

  const adapter = {
    dom: adapterDom,
    store: () => ({
      getState: () => ({}),
      subscribe: () => () => {}
    }),
    btwTreeSnapshot: () => snapshot,
    setBtwSubtree() {},
    setBtwPersistenceHooks() {},
    setBtwTreeState() {},
    hydrateBtwSummaries() {},
    applyProjectOverrides() {}
  };
  const ctrl = context.__agyCreateChatTree({
    adapter,
    dom: { query: () => null },
    currentId,
    uiText: zh => zh,
    notify() {}
  });
  return { html, head, body, document, window, documentListeners, windowListeners, adapter, ctrl };
}

test('native-chat-tree uses env.adapter.dom for conversationView instead of env.dom', () => {
  const targetView = new El('div', { 'data-custom-view': '1' });
  const decoyView = new El('div', { 'data-testid': 'conversation-view' });
  const h = makeHarness({
    adapterDom: {
      query: key => key === 'conversationView' ? targetView : null
    },
    snapshot: { parentByChild: { 'sq-1': 'main-1' }, childrenByParent: {} }
  });
  h.body.append(targetView, decoyView);

  h.ctrl.sync({ enabled: true, moveEnabled: false, btwEnabled: false });

  assert.ok(targetView.querySelector('[data-agy-sq-merge-btn="1"]'));
  assert.equal(decoyView.querySelector('[data-agy-sq-merge-btn="1"]'), null);
  h.ctrl.dispose();
});
