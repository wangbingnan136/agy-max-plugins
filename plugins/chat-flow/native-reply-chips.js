// Reply suggestion chips: the replySuggestions rule makes the model end its final message with
// [next-button:…] markers; hide that line in the reply and show up to 5 chips above the composer.
(() => {
  globalThis.__agyReplyChips?.dispose?.();
  const MAX = 5;
  const TOKEN = '[next-button:';
  const CODE = 'pre,code,.monaco-editor,.monaco-diff-editor,.xterm';
  const HIDE = 'data-agy-reply-marks';
  const REPLY = '[data-testid="agent-response"]'; // the whole reply: 2.38 no longer tags the answer text itself
  const CSS = `[${HIDE}]{display:none!important}
.agy-reply-chips{display:flex;flex-wrap:wrap;gap:7px;margin:0 2px 8px}
.agy-reply-chips>button{max-width:100%;padding:5px 13px;border-radius:999px;border:0.5px solid var(--border);background:var(--card,var(--background));color:var(--foreground);font:inherit;font-size:12.5px;font-weight:500;line-height:18px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background 140ms ease,transform 120ms ease}
.agy-reply-chips>button:hover{background:color-mix(in srgb,var(--primary) 10%,var(--card,var(--background)))}
.agy-reply-chips>button:active{transform:scale(.97)}
.agy-reply-chips>button:focus-visible{outline:2px solid var(--primary);outline-offset:1px}`;
  const parsed = new WeakMap(); // reply element -> its last marker line and what it suggested
  let opts = { enabled: false }, bar = null, style = null, observer = null, timer = 0, recheck = 0;

  // One bracket-aware boundary rule for both chip extraction and marker stripping, so nested
  // brackets in a label ("查看 [SSH] 设置") stay whole. Unclosed markers are half-streamed text.
  function scanMarkers(text) {
    const tokens = [];
    let from = 0;
    while (from < text.length) {
      const start = text.indexOf(TOKEN, from);
      if (start < 0) break;
      let depth = 1, i = start + TOKEN.length;
      for (; i < text.length; i++) {
        const ch = text[i];
        if (ch === '\n' || ch === '\r') break;
        if (ch === '[') depth++;
        else if (ch === ']' && --depth === 0) { i++; break; }
      }
      const closed = depth === 0;
      tokens.push({ start, end: i, closed, value: closed ? text.slice(start + TOKEN.length, i - 1) : '' });
      from = Math.max(i, start + TOKEN.length);
    }
    return tokens;
  }

  function markersIn(text) {
    return scanMarkers(text).filter(token => token.closed && token.value.trim()).map(token => token.value.trim());
  }

  function stripMarkers(text) {
    const tokens = scanMarkers(text);
    if (!tokens.length) return text;
    let out = '', pos = 0;
    for (const token of tokens) {
      let start = token.start;
      while (start > pos && (text[start - 1] === ' ' || text[start - 1] === '\t')) start--;
      out += text.slice(pos, start);
      pos = token.end;
    }
    return out + text.slice(pos);
  }

  // Hide the marker line of one reply and remember what it suggested.
  function harvest(el) {
    if (!el.textContent.includes(TOKEN)) return;
    let best = parsed.get(el);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const blocks = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.includes(TOKEN) || n.parentElement?.closest(CODE)) continue;
      const block = n.parentElement?.closest('p,li') || n.parentElement;
      if (block && el.contains(block)) blocks.add(block);
    }
    for (const block of blocks) {
      const marks = [...new Set(markersIn(block.textContent))].slice(0, MAX);
      // The last marker line wins over any quoted earlier (e.g. in expanded thinking), even after its text was cut.
      if (marks.length && (!best || best.block === block || !el.contains(best.block) || best.block.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        best = { block, marks };
      }
      if (!stripMarkers(block.textContent).trim()) { block.setAttribute(HIDE, ''); continue; }
      // shortcut: markers sharing a paragraph with prose are cut from the text node itself; a marker split across nodes stays visible.
      const inner = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let n = inner.nextNode(); n; n = inner.nextNode()) if (n.data.includes(TOKEN)) n.data = stripMarkers(n.data);
    }
    if (best) parsed.set(el, best);
  }

  const domOf = () => globalThis.__agyNativeAdapter?.dom || null;
  // The adapter handles individual queries, but a combined selector must
  // preserve message order even if a rule in the signed overlay is invalid.
  function safeSelector(dom, key, fallback) {
    const rules = dom?.selectors?.(key);
    if (!Array.isArray(rules) || !rules.length) return fallback;
    const valid = rules.filter(rule => {
      if (rule === fallback) return true;
      if (typeof rule !== 'string' || !rule.trim()) return false;
      try { document.createElement('div').querySelector(rule); return true; } catch { return false; }
    });
    return [...new Set([...valid, fallback])].join(',');
  }

  function mainComposer() {
    const selector = safeSelector(domOf(), 'composerTrigger', '[data-testid="model-selector-trigger"]');
    const cards = [...document.querySelectorAll('.surface-composer-card')];
    return cards.find(c => c.querySelector(selector)) || cards[0] || null;
  }

  // Chips stay after a pick: users read them as drafting notes and splice several into one message.
  function pick(card, text) {
    const editor = card.querySelector('[contenteditable="true"]');
    if (editor) {
      const sel = getSelection();
      const atCaret = sel?.rangeCount && editor.contains(sel.anchorNode); // land where the user left the caret
      editor.focus();
      if (!atCaret) { sel?.selectAllChildren(editor); sel?.collapseToEnd(); }
      const typed = editor.textContent.replace(/\u200b/g, '').trim();
      const before = sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      before?.collapse(true);
      before?.setStart(editor, 0);
      const pad = /\S$/.test(before ? before.toString().replace(/\u200b/g, '') : '') ? ' ' : '';
      let ok = false;
      try { ok = document.execCommand('insertText', false, pad + text); } catch {}
      if (!ok && !typed) globalThis.__agyNativeAdapter?.setComposerText?.(card, text);
    }
    sync();
  }

  function render(card, items) {
    if (!card?.parentElement || !items.length) { bar?.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'agy-reply-chips';
      bar.dataset.agyPowertoolsRoot = 'reply-chips';
    }
    const sig = items.join('\0');
    if (bar.dataset.sig !== sig || bar.card !== card) {
      bar.dataset.sig = sig;
      bar.card = card;
      bar.replaceChildren(...items.map(text => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = b.title = text;
        b.onmousedown = e => e.preventDefault(); // keep the composer's focus and caret
        b.onclick = () => pick(card, text);
        return b;
      }));
    }
    // Sit above the goal bar: native-ui keeps that one glued to the card, so never fight it for the slot.
    if (bar.parentElement !== card.parentElement || !(bar.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      const prev = card.previousElementSibling;
      card.parentElement.insertBefore(bar, prev?.matches('[data-agy-powertools-root="goal-bar"]') ? prev : card);
    }
  }

  function sync() {
    if (!opts.enabled) return;
    const dom = domOf();
    const replySel = safeSelector(dom, 'agentResponse', REPLY);
    const userSel = safeSelector(dom, 'userInputStep', '[data-testid="user-input-step"]');
    const replies = document.querySelectorAll(replySel);
    for (const el of replies) harvest(el);
    clearTimeout(recheck);
    if (opts.isTurnRunning?.()) {
      bar?.remove();
      recheck = setTimeout(sync, 800); // the running flag can flip after the last DOM change of the turn
      return;
    }
    const view = document.querySelector(safeSelector(dom, 'conversationView', '[data-testid="conversation-view"]')) || document;
    const subAgent = safeSelector(dom, 'subagentConversation', '[data-testid="subagent-tab-conversation"]');
    const steps = [...view.querySelectorAll(`${userSel}, ${replySel}`)].filter(el => !el.closest(subAgent));
    const last = steps.at(-1);
    const reply = last?.matches(replySel) ? parsed.get(last) : null;
    render(mainComposer(), reply?.marks || []);
  }

  function schedule() {
    if (!timer) timer = setTimeout(() => { timer = 0; sync(); }, 100);
  }

  function teardown() {
    observer?.disconnect();
    observer = null;
    style?.remove();
    style = null;
    bar?.remove();
    bar = null;
    clearTimeout(timer);
    clearTimeout(recheck);
    timer = 0;
    for (const el of document.querySelectorAll(`[${HIDE}]`)) el.removeAttribute(HIDE);
  }

  function setOptions(next = {}) {
    opts = next;
    if (!opts.enabled) { teardown(); return; }
    if (!observer) {
      style = document.createElement('style');
      style.textContent = CSS;
      document.head.append(style);
      observer = new MutationObserver(records => {
        if (!records.every(r => bar?.contains(r.target))) schedule();
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    sync();
  }

  globalThis.__agyReplyChips = { setOptions, sync, dispose: teardown };
})();
