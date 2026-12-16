(() => {
  globalThis.__agyQueueReorder?.dispose?.();
  const CARD = '[data-testid="queued-messages-card"]';
  const ROW = '[data-queued-msg-id]';
  const INTERACTIVE = 'button,a,input,textarea,select,[contenteditable="true"],[role="button"]';
  const STYLE_ID = 'agy-queue-reorder-style';
  const ROOT_ATTR = 'data-agy-queue-reorder';
  const DRAG_ATTR = 'data-agy-queue-dragging';
  const ROW_ATTR = 'data-agy-queue-dragged';
  const GRIP_ZONE = 18;
  const MOVE_THRESHOLD = 4;
  const SCOPE = `html[${ROOT_ATTR}] ${CARD} ${ROW}:not(:only-child)`;
  const CSS = `
${SCOPE}{position:relative;padding-left:14px}
${SCOPE}::before{content:"";position:absolute;left:1px;top:50%;width:10px;height:15px;transform:translateY(-50%);opacity:0;cursor:grab;transition:opacity .12s ease;background:radial-gradient(circle at 50% 50%,currentColor 1.1px,transparent 1.5px) 0 0/5px 5px;color:var(--muted-foreground,currentColor)}
${SCOPE}:hover::before,${SCOPE}:focus-within::before{opacity:.55}
${SCOPE}[${ROW_ATTR}]{opacity:.45}
html[${DRAG_ATTR}],html[${DRAG_ATTR}] *{cursor:grabbing!important;user-select:none!important;-webkit-user-select:none!important}
.agy-queue-drop{position:fixed;height:2px;border-radius:1px;background:var(--primary,#3b82f6);pointer-events:none;z-index:2147483000}
.agy-queue-recovery{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:flex-start;gap:12px;box-sizing:border-box;width:min(440px,calc(100vw - 32px));padding:12px 14px;border:1px solid var(--border,rgba(128,128,128,.35));border-radius:12px;background:var(--popover,var(--background,Canvas));color:var(--popover-foreground,var(--foreground,CanvasText));box-shadow:0 12px 36px rgba(0,0,0,.2);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.agy-queue-recovery-body{min-width:0;flex:1}
.agy-queue-recovery-title{font-weight:600}
.agy-queue-recovery-preview{margin-top:4px;max-height:25vh;overflow:auto;color:var(--muted-foreground,GrayText);overflow-wrap:anywhere;white-space:pre-wrap}
.agy-queue-recovery-status{margin-top:6px;color:var(--muted-foreground,GrayText)}
.agy-queue-recovery-button{flex-shrink:0;align-self:center;padding:6px 10px;border:1px solid var(--border,rgba(128,128,128,.35));border-radius:8px;background:var(--secondary,transparent);color:inherit;font:inherit;cursor:pointer}
`;
  let options = {};
  let disposed = false;
  let attached = false;
  let busy = false;
  let drag = null;
  let styleEl = null;
  let indicator = null;
  let focusTimer = 0;
  let recoveryEl = null;
  let recovery = null;
  const waitingRecoveries = [];

  const text = (zh, en) => (typeof options.uiText === 'function' ? options.uiText(zh, en) : en);

  // Pure: returns a copy of list with the item at index from moved to index to.
  function moveItem(list, from, to) {
    const next = Array.from(list || []);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
    next.splice(to, 0, next.splice(from, 1)[0]);
    return next;
  }

  // Pure: gap index (0..count) for a pointer y given row midpoints, and the index the dragged row ends up at.
  function slotFor(y, mids) {
    let slot = 0;
    for (const mid of mids) if (y > mid) slot++;
    return slot;
  }
  const targetIndex = (from, slot) => (slot > from ? slot - 1 : slot);

  function hideRecovery() {
    try { recoveryEl?.remove?.(); } catch {}
    recoveryEl = null;
  }

  function finishRecovery() {
    hideRecovery();
    recovery = waitingRecoveries.shift() || null;
    if (recovery) renderRecovery();
  }

  function renderRecovery() {
    if (!recovery || disposed || options.enabled !== true) { hideRecovery(); return; }
    if (!document.body?.append) return;
    const adapter = globalThis.__agyNativeAdapter;
    const remaining = adapter?.queueRecoveryCount?.(recovery.result.recoveryId);
    if (remaining === 0) { finishRecovery(); return; }
    if (!recoveryEl) {
      recoveryEl = document.createElement('div');
      recoveryEl.className = 'agy-queue-recovery';
      recoveryEl.dataset.testid = 'agy-queue-recovery';
      recoveryEl.setAttribute('role', 'alert');
      const body = document.createElement('div');
      body.className = 'agy-queue-recovery-body';
      const title = document.createElement('div');
      title.className = 'agy-queue-recovery-title';
      const preview = document.createElement('div');
      preview.className = 'agy-queue-recovery-preview';
      const status = document.createElement('div');
      status.className = 'agy-queue-recovery-status';
      body.append(title, preview, status);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'agy-queue-recovery-button';
      button.dataset.testid = 'agy-queue-recover';
      button.addEventListener('click', () => {
        if (!recovery) return;
        const recovered = recover(recovery.result);
        if (recovered?.ok && recovered.remaining === 0) finishRecovery();
        else renderRecovery();
      });
      recoveryEl.append(body, button);
      document.body.append(recoveryEl);
      recoveryEl._title = title;
      recoveryEl._preview = preview;
      recoveryEl._status = status;
      recoveryEl._button = button;
    }
    recoveryEl._title.textContent = text('有消息未能重新入队', 'Some messages could not be queued again');
    const index = Math.max(0, recovery.result.lost - (remaining || recovery.result.lost));
    recoveryEl._preview.textContent = String(recovery.result.lostText?.[index] || text('[附件或评论]', '[attachment or comment]')).slice(0, 500);
    recoveryEl._status.textContent = recovery.status;
    recoveryEl._button.textContent = text('恢复到输入框', 'Restore to composer');
    recoveryEl._button.setAttribute('aria-label', recoveryEl._button.textContent);
  }

  function showRecovery(result) {
    const item = {
      result: { recoveryId: result.recoveryId, lost: result.lost, lostText: result.lostText },
      status: text('完整原文、附件和评论已保留。恢复后请确认并手动发送。', 'The complete text, attachments and comments are available. Review and send manually after restoring.')
    };
    if (recovery) waitingRecoveries.push(item);
    else recovery = item;
    renderRecovery();
  }

  function recover(result) {
    const adapter = globalThis.__agyNativeAdapter;
    const recovered = adapter?.recoverQueuedMessage?.(result.recoveryId, 0);
    if (!recovered) {
      if (recovery) recovery.status = text('当前版本无法恢复，请保留告警内容。', 'This version cannot restore the message. Keep the warning content.');
      return recovered;
    }
    if (recovered.ok) {
      if (recovery) recovery.status = recovered.remaining
        ? text(`已恢复 1 条，还剩 ${recovered.remaining} 条。请先处理当前输入框，再恢复下一条。`, `Restored 1 message, with ${recovered.remaining} remaining. Handle the current composer before restoring the next one.`)
        : text('已恢复，请确认后手动发送。', 'Restored. Review and send manually.');
      try { options.notify?.({ title: text('已恢复到输入框', 'Restored to the composer'), message: text('原消息、附件和评论已保留，请确认后手动发送。', 'The original message, attachments and comments are ready for you to review and send.'), tag: 'agy-queue-reorder-recovered' }); } catch {}
    } else {
      const message = recovered.reason === 'draft'
        ? text('输入框已有未发送文字或附件，请先发送、保存或清空，再点击恢复。原失败消息仍保留。', 'The composer already has unsent text or attachments. Send, save or clear it before restoring. The failed message is still available.')
        : recovered.reason === 'editing'
          ? text('请先完成或取消当前编辑，再恢复消息。', 'Finish or cancel the current edit before restoring the message.')
          : text('暂时无法恢复，原失败消息仍保留。请切换到原会话后重试。', 'The message could not be restored yet and remains available. Open the original conversation and try again.');
      if (recovery) recovery.status = message;
      try { options.notify?.({ title: text('恢复消息失败', 'Could not restore message'), message, tag: 'agy-queue-reorder-recovery-error' }); } catch {}
    }
    return recovered;
  }

  function notifyFailure(result) {
    const lostText = Array.isArray(result?.lostText) ? result.lostText : [];
    let message;
    switch (result?.reason) {
      case 'stale': message = text('队列已变化，请重试。', 'The queue changed. Try again.'); break;
      case 'busy': message = text('正在处理上一次排序，请稍后重试。', 'A previous reorder is still running. Try again shortly.'); break;
      case 'unsupported': message = text('当前版本无法重新排序队列。', 'This version cannot reorder the queue.'); break;
      case 'delete_failed':
        message = result.restored
          ? text('有消息已发出或暂时无法移出队列，已还原原顺序。', 'A message was already sent or could not leave the queue. The original order was restored.')
          : text('有消息已发出或无法移出队列，且部分消息未能还原。', 'A message was already sent or could not leave the queue, and some messages could not be restored.');
        break;
      case 'send_failed': message = text('部分消息重新入队失败。', 'Some messages could not be queued again.'); break;
      default: message = text('排序失败。', 'Reorder failed.');
    }
    const preview = lostText.map(value => String(value || text('[附件或评论]', '[attachment or comment]')).slice(0, 500)).join(' | ');
    if (preview) message += ` ${text('未入队内容预览：', 'Preview of messages not queued: ')}${preview}`;
    if (result?.recoveryId && result.lost) message += ` ${text('完整原文、附件和评论已保留，可恢复到输入框后手动发送。', 'The complete text, attachments and comments are available to restore to the composer for manual sending.')}`;
    const details = { title: text('队列排序失败', 'Queue reorder failed'), message, tag: 'agy-queue-reorder-failed' };
    try { options.notify?.(details); } catch {}
    if (result?.recoveryId && result.lost) showRecovery(result);
  }

  async function commit(card, from, to, ids, focusAction) {
    const adapter = globalThis.__agyNativeAdapter;
    if (disposed || busy || typeof adapter?.reorderQueuedMessages !== 'function') return null;
    busy = true;
    let result = null;
    try {
      result = await adapter.reorderQueuedMessages(card, { from, to, ids });
    } catch (error) {
      result = { ok: false, reason: 'error', error: String(error?.message || error) };
    } finally {
      busy = false;
    }
    if (result && result.ok === false) notifyFailure(result);
    else if (result?.ok && focusAction && !disposed) {
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        try {
          const rows = card.isConnected ? Array.from(card.querySelectorAll(ROW)) : [];
          const row = rows[to];
          (row?.querySelector(`button[data-queued-action="${focusAction}"]`) || row?.querySelector('button'))?.focus?.();
        } catch {}
      }, 250);
    }
    return result;
  }

  function ensureIndicator() {
    if (indicator) return indicator;
    indicator = document.createElement('div');
    indicator.className = 'agy-queue-drop';
    document.body.append(indicator);
    return indicator;
  }

  function endDrag() {
    const current = drag;
    drag = null;
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', onPointerUp, true);
    document.removeEventListener('pointercancel', onPointerCancel, true);
    document.documentElement?.removeAttribute?.(DRAG_ATTR);
    current?.row?.removeAttribute?.(ROW_ATTR);
    if (indicator) { try { indicator.remove(); } catch {} indicator = null; }
    return current;
  }

  function onPointerDown(event) {
    if (disposed || !options.enabled || busy || drag || event.button !== 0 || event.isTrusted === false) return;
    const raw = event.target;
    const target = raw && raw.nodeType === 3 ? raw.parentElement : raw;
    if (!target || typeof target.closest !== 'function' || target.closest(INTERACTIVE)) return;
    const row = target.closest(ROW);
    const card = row?.closest?.(CARD);
    if (!row || !card) return;
    const rect = row.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX - rect.left > GRIP_ZONE) return;
    const rows = Array.from(card.querySelectorAll(ROW));
    const from = rows.indexOf(row);
    if (rows.length < 2 || from < 0) return;
    drag = {
      card, row, rows, from, slot: from, active: false, outside: false, startX: event.clientX, startY: event.clientY,
      ids: rows.map(item => item.dataset?.queuedMsgId ?? item.getAttribute?.('data-queued-msg-id') ?? '')
    };
    event.preventDefault();
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerCancel, true);
  }

  function onPointerMove(event) {
    if (!drag) return;
    if (event.buttons === 0) { endDrag(); return; }
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < MOVE_THRESHOLD) return;
      drag.active = true;
      drag.row.setAttribute?.(ROW_ATTR, '');
      document.documentElement?.setAttribute?.(DRAG_ATTR, '');
    }
    event.preventDefault();
    if (!drag.row.isConnected || !drag.card.isConnected) { endDrag(); return; }
    const cardRect = drag.card.getBoundingClientRect();
    drag.outside = event.clientX < cardRect.left - 24 || event.clientX > cardRect.right + 24
      || event.clientY < cardRect.top - 32 || event.clientY > cardRect.bottom + 32;
    const line = ensureIndicator();
    if (drag.outside) { line.style.display = 'none'; drag.slot = null; return; }
    const rects = drag.rows.map(item => item.getBoundingClientRect());
    drag.slot = slotFor(event.clientY, rects.map(r => r.top + r.height / 2));
    const y = drag.slot < rects.length ? rects[drag.slot].top : rects[rects.length - 1].bottom;
    line.style.display = '';
    line.style.left = `${rects[0].left}px`;
    line.style.width = `${rects[0].width}px`;
    line.style.top = `${y - 1}px`;
  }

  function onPointerUp(event) {
    const current = endDrag();
    if (!current?.active || current.outside || current.slot == null) return;
    event.preventDefault?.();
    const to = targetIndex(current.from, current.slot);
    if (to === current.from || !current.card.isConnected) return;
    void commit(current.card, current.from, to, current.ids, '');
  }

  function onPointerCancel() { endDrag(); }

  function onKeyDown(event) {
    if (disposed || !options.enabled) return;
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      endDrag();
      return;
    }
    if (drag || busy || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const raw = event.target;
    const target = raw && raw.nodeType === 3 ? raw.parentElement : raw;
    const row = target?.closest?.(ROW);
    const card = row?.closest?.(CARD);
    if (!row || !card) return;
    const rows = Array.from(card.querySelectorAll(ROW));
    const from = rows.indexOf(row);
    const to = from + (event.key === 'ArrowUp' ? -1 : 1);
    event.preventDefault();
    event.stopPropagation();
    if (from < 0 || to < 0 || to >= rows.length) return;
    const ids = rows.map(item => item.dataset?.queuedMsgId ?? item.getAttribute?.('data-queued-msg-id') ?? '');
    const focusAction = target.closest?.('button[data-queued-action]')?.dataset?.queuedAction || '';
    void commit(card, from, to, ids, focusAction || 'send-now');
  }

  function attach() {
    if (attached) return;
    attached = true;
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ID;
    styleEl.textContent = CSS;
    document.head.append(styleEl);
    document.documentElement.setAttribute(ROOT_ATTR, '');
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
  }

  function detach() {
    endDrag();
    clearTimeout(focusTimer);
    hideRecovery();
    if (!attached) return;
    attached = false;
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.documentElement?.removeAttribute?.(ROOT_ATTR);
    try { styleEl?.remove(); } catch {}
    styleEl = null;
  }

  globalThis.__agyQueueReorder = {
    moveItem,
    slotFor,
    targetIndex,
    recover,
    setOptions(opts = {}) {
      options = opts;
      if (disposed) return;
      if (options.enabled === true) { attach(); if (recovery) renderRecovery(); } else detach();
    },
    get enabled() { return options.enabled === true && !disposed && attached; },
    dispose() {
      disposed = true;
      recovery = null;
      waitingRecoveries.length = 0;
      detach();
    }
  };
})();
