import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../plugins/chat-flow/native-reply-chips.js', import.meta.url), 'utf8');

class TextNode {
  constructor(data) {
    this.nodeType = 3;
    this.data = data;
    this.parentElement = null;
  }
}

function assertValidSelector(selector) {
  let depth = 0, quote = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === '\\') { i++; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') {
      if (--depth < 0) throw new SyntaxError(`Invalid selector: ${selector}`);
    }
  }
  if (depth !== 0 || quote) throw new SyntaxError(`Invalid selector: ${selector}`);
}

function matchPart(el, part) {
  part = part.trim();
  if (!part) return false;
  let rest = part;
  const tag = rest.match(/^([a-zA-Z][\w-]*)/);
  if (tag) {
    if (el.tagName.toLowerCase() !== tag[1].toLowerCase()) return false;
    rest = rest.slice(tag[0].length);
  }
  for (const cls of rest.matchAll(/\.([\w-]+)/g)) {
    if (!String(el.className || '').split(/\s+/).includes(cls[1])) return false;
  }
  for (const attr of rest.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    const value = el.getAttribute(attr[1]);
    if (attr[2] === undefined ? value === null : value !== attr[2]) return false;
  }
  return true;
}

function matches(el, selector) {
  assertValidSelector(selector);
  return selector.split(',').some(part => matchPart(el, part));
}

function allNodes(root, out = []) {
  for (const child of root.childNodes) {
    out.push(child);
    if (child.nodeType === 1) allNodes(child, out);
  }
  return out;
}

function textNodes(root, out = []) {
  for (const child of root.childNodes) {
    if (child.nodeType === 3) out.push(child);
    else if (child.nodeType === 1) textNodes(child, out);
  }
  return out;
}

class El {
  constructor(tagName, attrs = {}) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attrs = {};
    this.childNodes = [];
    this.parentElement = null;
    this.className = '';
    this.dataset = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'class') this.className = value;
      else this.attrs[key] = String(value);
    }
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get textContent() {
    return this.childNodes.map(node => node.nodeType === 3 ? node.data : node.textContent).join('');
  }
  set textContent(value) {
    this.childNodes = [];
    if (value !== '' && value != null) this.appendChild(new TextNode(String(value)));
  }
  get previousElementSibling() {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children;
    const index = siblings.indexOf(this);
    return index > 0 ? siblings[index - 1] : null;
  }
  appendChild(node) {
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentElement = null;
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(typeof node === 'string' ? new TextNode(node) : node);
  }
  insertBefore(node, before) {
    if (node.parentElement) node.parentElement.removeChild(node);
    const index = before ? this.childNodes.indexOf(before) : -1;
    node.parentElement = this;
    if (index >= 0) this.childNodes.splice(index, 0, node);
    else this.childNodes.push(node);
    return node;
  }
  replaceChildren(...nodes) {
    for (const node of this.childNodes) node.parentElement = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parentElement) this.parentElement.removeChild(this);
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return key in this.attrs ? this.attrs[key] : null; }
  removeAttribute(key) { delete this.attrs[key]; }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentElement) if (cur === this) return true;
    return false;
  }
  compareDocumentPosition(other) {
    let root = this;
    while (root.parentElement) root = root.parentElement;
    const order = allNodes(root);
    return order.indexOf(this) < order.indexOf(other) ? 4 : 2;
  }
  matches(selector) { return matches(this, selector); }
  closest(selector) {
    for (let cur = this; cur; cur = cur.parentElement) if (matches(cur, selector)) return cur;
    return null;
  }
  querySelectorAll(selector) {
    assertValidSelector(selector);
    return allNodes(this).filter(node => node.nodeType === 1 && matches(node, selector));
  }
  querySelector(selector) {
    assertValidSelector(selector);
    return this.querySelectorAll(selector)[0] || null;
  }
}

function p(text) {
  const el = new El('p');
  el.appendChild(new TextNode(text));
  return el;
}

function codeBlock(text) {
  const pre = new El('pre');
  const code = new El('code');
  code.appendChild(new TextNode(text));
  pre.appendChild(code);
  return pre;
}

function makeHarness({ adapterDom = null } = {}) {
  const head = new El('head');
  const body = new El('body');
  const view = new El('div', { 'data-testid': 'conversation-view' });
  body.appendChild(view);
  const cardParent = new El('div');
  body.appendChild(cardParent);
  const card = new El('div', { class: 'surface-composer-card' });
  cardParent.appendChild(card);
  const document = {
    head, body,
    createElement: tag => new El(tag),
    createTreeWalker: root => {
      const list = textNodes(root);
      let index = 0;
      return { nextNode: () => list[index++] || null };
    },
    querySelectorAll: selector => body.querySelectorAll(selector),
    querySelector: selector => body.querySelector(selector)
  };
  const context = vm.createContext({
    document,
    NodeFilter: { SHOW_TEXT: 4 },
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout, clearTimeout, console,
    ...(adapterDom ? { __agyNativeAdapter: { dom: adapterDom } } : {})
  });
  vm.runInContext(source, context);
  const sync = () => context.__agyReplyChips.sync();
  const bar = () => cardParent.children.find(child => child.className === 'agy-reply-chips') || null;
  const chips = () => bar()?.children.map(button => button.textContent) || [];
  const start = () => {
    context.__agyReplyChips.setOptions({ enabled: true, isTurnRunning: () => false });
    sync();
  };
  return { context, document, head, body, view, card, cardParent, sync, bar, chips, start };
}

function setup(blocks) {
  const h = makeHarness();
  const reply = new El('div', { 'data-testid': 'agent-response' });
  h.view.appendChild(reply);
  for (const block of blocks) reply.appendChild(block);
  h.start();
  return { ...h, reply };
}

function setupCustom(adapterDom, build) {
  const h = makeHarness({ adapterDom });
  const extra = build(h.view, h.document);
  h.start();
  return { ...h, ...extra };
}

test('nested brackets stay whole in reply chips and stripped text, including half-streamed markers and code blocks', () => {
  const h = setup([
    p('已回复'),
    p('[next-button:查看 [SSH] 设置] [next-button:继续]')
  ]);
  const marks = h.reply.children[1];
  assert.deepEqual(h.chips(), ['查看 [SSH] 设置', '继续']);
  assert.equal(marks.getAttribute('data-agy-reply-marks'), '');
  assert.equal(h.reply.children[0].textContent, '已回复');
  assert.equal(h.reply.children[0].getAttribute('data-agy-reply-marks'), null);

  // Deeper nesting and an inline marker in prose.
  const nested = setup([
    p('说明'),
    p('[next-button:打开 [A [B]] 面板] [next-button:下一步]')
  ]);
  assert.deepEqual(nested.chips(), ['打开 [A [B]] 面板', '下一步']);
  assert.equal(nested.reply.children[0].textContent, '说明');
  assert.equal(nested.reply.children[1].getAttribute('data-agy-reply-marks'), '');

  const inline = setup([p('说明 [next-button:查看 [SSH] 设置] 结束')]);
  assert.deepEqual(inline.chips(), ['查看 [SSH] 设置']);
  assert.equal(inline.reply.children[0].textContent, '说明 结束');
  assert.equal(inline.reply.children[0].getAttribute('data-agy-reply-marks'), null);

  // Markers inside code blocks are left alone and never become chips.
  const code = setup([p('正文'), codeBlock('[next-button:查看 [SSH] 设置]')]);
  assert.deepEqual(code.chips(), []);
  assert.equal(code.bar(), null);
  assert.equal(code.reply.children[1].textContent, '[next-button:查看 [SSH] 设置]');
  assert.equal(code.reply.querySelectorAll('[data-agy-reply-marks]').length, 0);

  // Half-streamed markers are hidden until the outer bracket closes.
  const partial = p('[next-button:查看 [SSH');
  const streaming = setup([p('答案'), partial]);
  assert.deepEqual(streaming.chips(), []);
  assert.equal(partial.getAttribute('data-agy-reply-marks'), '');
  assert.equal(streaming.reply.children[0].textContent, '答案');
  partial.childNodes[0].data = '[next-button:查看 [SSH]';
  streaming.sync();
  assert.deepEqual(streaming.chips(), []);
  assert.equal(partial.getAttribute('data-agy-reply-marks'), '');
  partial.childNodes[0].data = '[next-button:查看 [SSH] 设置]';
  streaming.sync();
  assert.deepEqual(streaming.chips(), ['查看 [SSH] 设置']);
  assert.equal(partial.getAttribute('data-agy-reply-marks'), '');

  streaming.context.__agyReplyChips.dispose();
  assert.equal(streaming.reply.querySelectorAll('[data-agy-reply-marks]').length, 0);
  assert.equal(streaming.bar(), null);
});

test('invalid hotfix selectors are skipped per selector and message DOM order is preserved', () => {
  const broken = '[broken';
  const dom = {
    selectors(key) {
      return ({
        conversationView: [broken, '[data-testid="conversation-view"]'],
        composerTrigger: [broken, '[data-testid="model-selector-trigger"]'],
        userInputStep: [broken, '[data-testid="user-input-step"]'],
        agentResponse: [broken, '[data-kind="new"]', '[data-testid="agent-response"]'],
        subagentConversation: [broken, '[data-testid="subagent-tab-conversation"]']
      })[key] || [];
    },
    query() { throw new SyntaxError('combined selector'); },
    queryAll() { throw new SyntaxError('combined selector'); },
    closest() { throw new SyntaxError('combined selector'); },
    matches() { throw new SyntaxError('combined selector'); }
  };
  const h = setupCustom(dom, view => {
    const oldReply = new El('div', { 'data-testid': 'agent-response' });
    oldReply.appendChild(p('[next-button:旧选项]'));
    view.appendChild(oldReply);

    const user = new El('div', { 'data-testid': 'user-input-step' });
    view.appendChild(user);

    const newReply = new El('div', { 'data-testid': 'agent-response', 'data-kind': 'new' });
    newReply.appendChild(p('[next-button:新选项]'));
    view.appendChild(newReply);

    const subagent = new El('div', { 'data-testid': 'subagent-tab-conversation' });
    const subReply = new El('div', { 'data-testid': 'agent-response' });
    subReply.appendChild(p('[next-button:子代理选项]'));
    subagent.appendChild(subReply);
    view.appendChild(subagent);
    return { oldReply, user, newReply, subagent, subReply };
  });

  assert.deepEqual(h.chips(), ['新选项']);
  assert.equal(h.newReply.children[0].getAttribute('data-agy-reply-marks'), '');
  assert.equal(h.oldReply.children[0].getAttribute('data-agy-reply-marks'), '');
});

test('selector arrays skip invalid entries and hide chips when the latest step is a user turn', () => {
  const dom = {
    selectors(key) {
      return ({
        conversationView: ['[broken', '[data-testid="conversation-view"]'],
        composerTrigger: ['[data-testid="model-selector-trigger"]'],
        userInputStep: ['[broken', '[data-testid="user-input-step"]'],
        agentResponse: ['[broken', '[data-testid="agent-response"]'],
        subagentConversation: ['[data-testid="subagent-tab-conversation"]']
      })[key] || [];
    }
  };
  const h = setupCustom(dom, view => {
    const reply = new El('div', { 'data-testid': 'agent-response' });
    reply.appendChild(p('[next-button:旧选项]'));
    view.appendChild(reply);
    const user = new El('div', { 'data-testid': 'user-input-step' });
    view.appendChild(user);
    return { reply, user };
  });

  assert.equal(h.bar(), null);
  assert.deepEqual(h.chips(), []);
  assert.equal(h.reply.children[0].getAttribute('data-agy-reply-marks'), '');
});
