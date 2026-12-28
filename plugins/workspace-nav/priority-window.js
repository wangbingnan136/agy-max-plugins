(() => {
  const ACTIVE_KEY = Symbol.for('agy.workspacePriority.active');
  const PRIORITY_STORAGE_KEY = 'agy-powertools:priority-state-v1';
  const PRIORITY_COLLAPSED_KEY = 'agy-priority-collapsed';
  const PRIORITY_WINDOW_MS = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '3d': 3 * 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    'all': Number.POSITIVE_INFINITY
  };

  const SIDEBAR_SELECTOR = [
    '[role="navigation"][aria-label="Sidebar"]', '[role="navigation"][data-agy-original-aria-label="Sidebar"]',
    '[role="navigation"][aria-label="侧边栏"]', '[role="navigation"][aria-label="側邊欄"]',
    '[role="navigation"][aria-label="边栏"]', '[role="navigation"][aria-label="邊欄"]'
  ].join(',');
  const PICKER_LABELS = [
    'button[data-agy-original-aria-label="Open Conversation Picker"]',
    'button[aria-label="Open Conversation Picker"]',
    'button[aria-label="打开会话选择器"]',
    'button[aria-label="打开对话选择器"]',
    'button[aria-label="開啟會話選擇器"]',
    'button[aria-label="開啟對話選擇器"]',
    'button[aria-label="開啟對話挑選器"]',
    'button[data-agy-original-aria-label="Search conversations"]',
    'button[aria-label="Search conversations"]',
    'button[aria-label="搜索会话"]',
    'button[aria-label="搜索对话"]',
    'button[aria-label="搜尋會話"]',
    'button[aria-label="搜尋對話"]'
  ].join(',');

  // The full Priority/Bell/taskbar/upgrade experience; the host only supplies generic roots and hooks.
  globalThis.__agyCreateWorkspacePriority = function createWorkspacePriority(env, host = {}) {
    document[ACTIVE_KEY]?.dispose();
    const R = env.R, h = env.h;
    const adapter = env.adapter, request = env.request;
    const uiText = env.uiText, t = env.t;
    const bus = globalThis.__agyModuleBus;
    const options = () => env.options() || {};
    const pendingPrefs = {};
    const opts = () => ({ ...options(), ...pendingPrefs });

    let disposed = false;
    let sidebarFocusOpen = false;
    let priorityCollapsed = (() => {
      try { return globalThis.localStorage?.getItem(PRIORITY_COLLAPSED_KEY) === '1'; } catch { return false; }
    })();
    let priorityMenuOpen = false;
    let priorityMenuTargetId = '';
    let lastActiveId = env.currentId?.() || '';
    let priorityHostHydrated = Boolean(globalThis.__agyInitialPriorityState && typeof globalThis.__agyInitialPriorityState === 'object');
    const priorityLedger = new Map();
    let prioritySnapshot = { items: [], running: [], unread: [] };
    const signalController = new AbortController();
    const offHooks = [];
    const styleEl = document.createElement?.('style');
    if (styleEl) {
      styleEl.dataset.agyWorkspaceStyle = '1';
      styleEl.textContent = `
      @keyframes agy-spin{to{transform:rotate(360deg)}}
      [data-testid="agy-new-chat-aux-toggle"]{-webkit-app-region:no-drag;app-region:no-drag}
      .agy-bell-btn{-webkit-app-region:no-drag;app-region:no-drag;position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--secondary-foreground);cursor:pointer;transition:background 120ms ease,color 120ms ease;flex-shrink:0}
      .agy-bell-btn:hover,.agy-bell-btn:focus-visible{background:var(--sidebar-muted,var(--secondary));color:var(--foreground);outline:none}
      .agy-bell-btn[data-active=true]{background:color-mix(in srgb,var(--primary) 15%,transparent);color:var(--primary)}
      .agy-bell-dot{position:absolute;top:4px;right:4px;width:6px;height:6px;border-radius:9999px;background:var(--primary);box-shadow:0 0 0 1.5px var(--background)}
      .agy-priority-panel{margin:0;padding:0 8px;border-top:0;border-bottom:0;display:flex;flex-direction:column;gap:0}
      .agy-priority-panel:not([data-collapsed="true"]){padding-bottom:6px;gap:4px}
      .agy-priority-head{position:relative;display:flex;align-items:center;justify-content:space-between;gap:6px;height:36px;min-height:36px;padding:0 4px 0 2px;box-sizing:border-box;font-family:inherit;font-size:14px;font-weight:400;line-height:20px;letter-spacing:0;color:var(--foreground);user-select:none}
      .agy-priority-toggle{display:inline-flex;align-items:center;gap:6px;min-width:0;margin:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;letter-spacing:inherit;line-height:inherit;cursor:pointer;text-align:left}
      .agy-priority-heading{display:inline-flex;align-items:center;gap:9px}
      .agy-priority-head-ico{flex:none;width:16px;height:16px;opacity:.88}
      .agy-priority-toggle:focus-visible{outline:2px solid var(--primary);outline-offset:2px;border-radius:6px}
      .agy-priority-count{display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:999px;font-size:11.5px;font-weight:500;line-height:1.25;font-variant-numeric:tabular-nums;background:color-mix(in srgb,var(--foreground) 7%,transparent);color:var(--muted-foreground)}
      .agy-priority-chev{flex-shrink:0;color:var(--muted-foreground);opacity:.78;transition:transform 150ms cubic-bezier(.22,1,.36,1),opacity 120ms ease;transform:rotate(90deg)}
      .agy-priority-chev[data-collapsed="1"]{transform:rotate(0deg)}
      .agy-priority-toggle:hover .agy-priority-chev{opacity:1;color:var(--foreground)}
      .agy-priority-opt-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);cursor:pointer;transition:background 120ms ease,color 120ms ease;flex-shrink:0;overflow:hidden}
      .agy-priority-opt-btn:hover,.agy-priority-opt-btn:focus-visible,.agy-priority-opt-btn[data-open=true]{background:var(--sidebar-muted,var(--secondary));color:var(--foreground);outline:none}
      .agy-priority-menu{position:absolute;top:calc(100% + 4px);right:2px;min-width:236px;padding:8px;border-radius:16px;border:0.5px solid var(--border);background:color-mix(in srgb,var(--popover,var(--card)) 88%,transparent);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);color:var(--foreground);box-shadow:0 16px 40px rgba(0,0,0,.2);z-index:90;display:flex;flex-direction:column;gap:5px;animation:agy-soft-in 120ms ease-out both}
      .agy-priority-menu-sec{display:flex;flex-direction:column;gap:5px;padding:2px 4px}
      .agy-priority-menu-label{font-size:11.5px;font-weight:600;color:var(--muted-foreground)}
      .agy-priority-pills{display:flex;flex-wrap:wrap;gap:4px}
      .agy-priority-pill{padding:4px 9px;border-radius:999px;border:0;background:color-mix(in srgb,var(--secondary) 72%,transparent);color:var(--muted-foreground);font:inherit;font-size:11.5px;font-weight:500;line-height:1.3;cursor:pointer;transition:background 120ms ease,color 120ms ease}
      .agy-priority-pill:hover,.agy-priority-pill:focus-visible{background:var(--secondary);color:var(--foreground);outline:none}
      .agy-priority-pill[aria-pressed="true"]{background:color-mix(in srgb,var(--primary) 15%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary) 42%,transparent);color:var(--foreground);font-weight:600}
      .agy-priority-pill:focus-visible{outline:2px solid var(--primary);outline-offset:1px}
      .agy-priority-sep{height:0.5px;margin:3px 4px;background:var(--border)}
      .agy-priority-menu-item{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:7px 9px;border:0;border-radius:8px;background:transparent;color:var(--foreground);font:inherit;font-size:12.5px;text-align:left;cursor:pointer;transition:background 110ms ease}
      .agy-priority-menu-item:hover:not(:disabled),.agy-priority-menu-item:focus-visible:not(:disabled){background:color-mix(in srgb,var(--foreground) 7%,transparent);outline:none}
      .agy-priority-menu-item:disabled{opacity:.42;cursor:default}
      .agy-ctx-submenu{position:fixed;z-index:10000;min-width:196px;max-width:260px;max-height:288px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:5px;border-radius:14px;border:0.5px solid var(--border);background:color-mix(in srgb,var(--popover,var(--card)) 88%,transparent);color:var(--foreground);box-shadow:0 16px 40px rgba(0,0,0,.22);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);display:flex;flex-direction:column;gap:1px;animation:agy-soft-in 100ms ease-out both}
      @media(prefers-reduced-transparency:reduce){.agy-priority-menu,.agy-ctx-submenu{-webkit-backdrop-filter:none;backdrop-filter:none;background:var(--popover,var(--card));background:rgb(from var(--popover,var(--card)) r g b / 1)}}
      .agy-ctx-submenu-item{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:6px 8px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer;white-space:nowrap;transition:background 90ms ease}
      .agy-ctx-submenu-item:hover,.agy-ctx-submenu-item:focus-visible{background:var(--sidebar-muted,var(--secondary));outline:none}
      .agy-ctx-rename{display:flex;flex-direction:column;gap:8px;padding:6px}
      .agy-ctx-rename-input{width:100%;box-sizing:border-box;padding:5px 8px;border-radius:6px;border:1px solid var(--border);background:var(--background,transparent);color:var(--foreground);font:inherit;font-size:12.5px;line-height:18px;outline:none}
      .agy-ctx-rename-input:focus{border-color:var(--primary)}
      .agy-ctx-rename-actions{display:flex;justify-content:flex-end;gap:6px}
      .agy-ctx-rename-btn{padding:4px 10px;border-radius:6px;border:1px solid var(--border);background:transparent;color:var(--foreground);font:inherit;font-size:12px;cursor:pointer}
      .agy-ctx-rename-btn[data-primary="true"]{background:var(--primary);border-color:var(--primary);color:var(--primary-foreground,#fff);font-weight:500}
      .agy-priority-list{--agy-priority-row-height:67px;padding-left:18px;box-sizing:border-box;max-block-size:min(calc(var(--agy-priority-visible-rows,5) * var(--agy-priority-row-height)),36vh);overflow-y:auto;overscroll-behavior-y:contain;scrollbar-width:thin}
      [data-testid="agy-sidebar-focus-empty"]{padding-left:27px}
      .agy-priority-list:focus-visible{outline:1px solid var(--primary);outline-offset:-1px;border-radius:9px}
      .agy-priority-item{box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;gap:3px;width:100%;height:var(--agy-priority-row-height);padding:7px 9px;border:0;border-radius:9px;background:transparent;color:var(--foreground);text-align:left;cursor:pointer;font:inherit;transition:background 120ms ease}
      .agy-priority-item:hover,.agy-priority-item:focus-visible{background:var(--sidebar-muted,var(--secondary));outline:none}
      .agy-priority-item[data-current=true]{background:var(--sidebar-muted,var(--secondary))}
      .agy-priority-row{display:flex;align-items:center;gap:6px;min-width:0;width:100%;line-height:18px}
      .agy-priority-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:500;color:var(--foreground)}
      .agy-priority-proj{max-width:86px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--muted-foreground);flex-shrink:0}
      .agy-priority-preview{font-size:11.5px;line-height:1.38;color:var(--muted-foreground);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
      .agy-priority-spinner{width:12px;height:12px;flex-shrink:0;animation:agy-spin 1.1s linear infinite;color:var(--muted-foreground)}
      @media(prefers-reduced-motion:reduce){.agy-priority-spinner{animation:none}}
      `;
      document.head?.appendChild?.(styleEl);
    }

    function hydratePriorityPayload(payload, { allowOpen = true } = {}) {
      if (!payload || typeof payload !== 'object') return false;
      let changed = false;
      if (allowOpen && typeof payload.open === 'boolean' && sidebarFocusOpen !== payload.open) {
        sidebarFocusOpen = payload.open;
        changed = true;
      }
      if (Array.isArray(payload.entries)) {
        for (const pair of payload.entries.slice(-100)) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const [id, entry] = pair;
          if (typeof id === 'string' && ['waiting', 'active', 'unread', 'idle'].includes(entry?.attentionState) && !priorityLedger.has(id)) {
            priorityLedger.set(id, entry);
            changed = true;
          }
        }
      }
      return changed;
    }
    hydratePriorityPayload(globalThis.__agyInitialPriorityState, { allowOpen: true });
    try {
      const localSaved = JSON.parse(globalThis.localStorage?.getItem(PRIORITY_STORAGE_KEY) || '{}');
      hydratePriorityPayload(localSaved, { allowOpen: !priorityHostHydrated });
    } catch {}
    if (!priorityHostHydrated) {
      void request('priority.get').then(loadedPriority => {
        if (disposed || !loadedPriority) return;
        if (hydratePriorityPayload(loadedPriority, { allowOpen: !sidebarFocusOpen })) {
          syncPriorityItems();
          env.mount?.(); env.emit?.();
        }
      }).catch(() => {});
    }

    function persistPriorityState() {
      if (disposed) return;
      const serialized = { open: Boolean(sidebarFocusOpen), entries: [...priorityLedger].slice(-100) };
      // Re-enabling Max in this window reuses the host's initial snapshot.
      if (priorityHostHydrated) globalThis.__agyInitialPriorityState = serialized;
      try {
        globalThis.localStorage?.setItem(PRIORITY_STORAGE_KEY, JSON.stringify(serialized));
      } catch {}
      if (typeof globalThis.__agyPowertoolsHost === 'function') {
        void request('priority.save', serialized).catch(() => {});
      }
    }

    function pickNextRunningSession(running, activeId) {
      if (!Array.isArray(running) || !running.length) return null;
      const idx = running.findIndex(item => item.id === activeId);
      if (idx < 0) return running[0];
      return running.length > 1 ? running[(idx + 1) % running.length] : running[0];
    }

    const PRIORITY_ATTENTION_RANK = { waiting: 0, unread: 1, active: 2, idle: 3 };
    const priorityWindowMs = () => Object.hasOwn(PRIORITY_WINDOW_MS, opts().priorityWindow) ? PRIORITY_WINDOW_MS[opts().priorityWindow] : PRIORITY_WINDOW_MS['24h'];
    const priorityMaxItemsCount = () => [3, 5, 10, 20].includes(opts().priorityMaxItems) ? opts().priorityMaxItems : 5;

    function syncPriorityItems({ now = Date.now(), activeId = env.currentId?.() || '', focused = document.hasFocus?.() ?? true } = {}) {
      if (disposed) return prioritySnapshot;
      const windowMs = priorityWindowMs();
      const maxItems = priorityMaxItemsCount();
      const dir = adapter.conversationDirectory?.(activeId, focused);
      const records = Object.values(dir?.byId || {});
      const sourceList = records.length ? records : [...(dir?.running || []), ...(dir?.unread || [])];
      const activeExecution = activeId ? adapter.executionState?.(activeId) : null;
      const candidates = [];
      const seenIds = new Set();
      let dirty = false;
      for (const rec of sourceList) {
        seenIds.add(rec.id);
        const prev = priorityLedger.get(rec.id);
        const updatedAtMs = rec.updatedAtMs || prev?.updatedAtMs || 0;
        const sameUpdate = Boolean(prev && prev.updatedAtMs === updatedAtMs);
        const viewing = focused && (rec.id === activeId || Boolean(rec.viewing));
        const running = Boolean(rec.running || (rec.id === activeId && env.isExecActive(activeExecution)));
        if (rec.archived) {
          dirty = priorityLedger.delete(rec.id) || dirty;
          continue;
        }
        const isDismissed = Boolean(
          prev?.dismissedAtUpdateMs &&
          (sameUpdate || (typeof prev.dismissedAtUpdateMs === 'number' && updatedAtMs > 0 && updatedAtMs <= prev.dismissedAtUpdateMs))
        );
        if (!running && isDismissed) continue;
        const inWindow = updatedAtMs > 0 && (now - updatedAtMs < windowMs);
        let attentionState, retainedSinceMs = 0;
        if (running) {
          const execution = rec.id === activeId ? activeExecution : adapter.executionState?.(rec.id);
          attentionState = execution?.live?.waiting ? 'waiting' : 'active';
          retainedSinceMs = now;
        } else if (!viewing && ((rec.unread && !(sameUpdate && prev?.attentionState === 'idle'))
            || (prev?.attentionState === 'unread' && !prev.nativeUnread)
            || prev?.attentionState === 'active' || prev?.attentionState === 'waiting')) {
          attentionState = 'unread';
          retainedSinceMs = prev?.retainedSinceMs || updatedAtMs || now;
        } else if (inWindow || rec.unread || (prev && !prev.dismissedAtUpdateMs)) {
          attentionState = 'idle';
          retainedSinceMs = prev?.attentionState === 'idle'
            ? (prev.retainedSinceMs || updatedAtMs || now)
            : (prev || rec.unread ? now : (updatedAtMs || now));
        } else {
          if (prev) dirty = priorityLedger.delete(rec.id) || dirty;
          continue;
        }
        const effectiveAnchorMs = Math.max(updatedAtMs, retainedSinceMs);
        const effectiveProjectId = rec.projectId || prev?.projectId || '';
        const effectiveProjectName = effectiveProjectId === 'outside-of-project' ? '' : (rec.projectName || prev?.projectName || '');
        const entry = {
          attentionState,
          updatedAtMs,
          retainedSinceMs,
          nativeUnread: Boolean(rec.unread),
          ...(rec.title || prev?.title ? { title: rec.title || prev?.title } : {}),
          ...(effectiveProjectId ? { projectId: effectiveProjectId } : {}),
          ...(effectiveProjectName ? { projectName: effectiveProjectName } : {})
        };
        if (attentionState === 'idle' && effectiveAnchorMs > 0 && now - effectiveAnchorMs >= windowMs) {
          // A stale native unread flag must not bring an expired priority item back.
          if (rec.unread) priorityLedger.set(rec.id, { ...entry, dismissedAtUpdateMs: updatedAtMs || true });
          else if (prev) priorityLedger.delete(rec.id);
          if (prev || rec.unread) dirty = true;
          continue;
        }
        if (!prev || !sameUpdate || prev.attentionState !== attentionState || prev.nativeUnread !== entry.nativeUnread
            || prev.dismissedAtUpdateMs || prev.title !== entry.title || prev.projectName !== entry.projectName || prev.projectId !== entry.projectId) {
          priorityLedger.set(rec.id, entry);
          dirty = true;
        }
        candidates.push({
          ...rec,
          title: entry.title || rec.title || '',
          projectId: entry.projectId || rec.projectId || '',
          projectName: entry.projectName || rec.projectName || '',
          updatedAtMs,
          attentionState,
          running,
          unread: attentionState === 'unread',
          waiting: attentionState === 'waiting'
        });
      }
      if (records.length <= 1) {
        // Preserve persisted Priority entries while Antigravity's summary store is still hydrating on reopen.
        for (const [id, prev] of priorityLedger) {
          if (seenIds.has(id) || prev?.dismissedAtUpdateMs) continue;
          const viewing = focused && id === activeId;
          const wasRunning = prev.attentionState === 'active' || prev.attentionState === 'waiting';
          const attentionState = wasRunning
            ? (viewing ? 'idle' : 'unread')
            : (viewing && prev.attentionState === 'unread' ? 'idle' : prev.attentionState);
          if (attentionState !== prev.attentionState) {
            priorityLedger.set(id, { ...prev, attentionState, retainedSinceMs: prev.retainedSinceMs || now });
            dirty = true;
          }
          const anchorMs = Math.max(prev.updatedAtMs || 0, prev.retainedSinceMs || 0, wasRunning ? now : 0);
          if (attentionState === 'idle' && anchorMs > 0 && now - anchorMs >= windowMs) continue;
          candidates.push({
            id,
            title: prev.title || '',
            projectId: prev.projectId || '',
            projectName: prev.projectName || '',
            updatedAtMs: prev.updatedAtMs || 0,
            attentionState,
            running: false,
            unread: attentionState === 'unread',
            waiting: false
          });
        }
      } else {
        for (const id of priorityLedger.keys()) {
          if (!Object.hasOwn(dir.byId, id)) {
            priorityLedger.delete(id);
            dirty = true;
          }
        }
      }
      if (dirty) persistPriorityState();
      const byRecency = (a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0) || a.id.localeCompare(b.id);
      candidates.sort((a, b) => PRIORITY_ATTENTION_RANK[a.attentionState] - PRIORITY_ATTENTION_RANK[b.attentionState] || byRecency(a, b));
      const running = candidates.filter(i => i.running).sort(byRecency);
      const unread = candidates.filter(i => i.unread);
      const items = candidates.slice(0, maxItems);
      const changed = items.length !== prioritySnapshot.items.length
        || running.length !== prioritySnapshot.running.length
        || unread.length !== prioritySnapshot.unread.length
        || items.some((item, i) => {
          const last = prioritySnapshot.items[i];
          return item.id !== last.id || item.attentionState !== last.attentionState || item.title !== last.title
            || item.projectName !== last.projectName || item.projectId !== last.projectId || item.updatedAtMs !== last.updatedAtMs;
        });
      prioritySnapshot = { items, running, unread };
      if (changed) env.emit?.();
      return prioritySnapshot;
    }

    function clearReadPriorityChats(now = Date.now()) {
      for (const [id, entry] of priorityLedger) {
        if (entry.attentionState === 'idle') {
          priorityLedger.set(id, { ...entry, dismissedAtUpdateMs: entry.updatedAtMs || now || true });
        }
      }
      persistPriorityState();
      priorityMenuOpen = false;
      syncPriorityItems({ now });
      env.emit?.();
    }

    function dismissPriorityConversation(id) {
      const entry = priorityLedger.get(id);
      if (!entry) return;
      priorityLedger.set(id, { ...entry, dismissedAtUpdateMs: entry.updatedAtMs || true });
      persistPriorityState();
      syncPriorityItems();
      env.emit?.();
    }

    function goToConversation(id, projectId = '') {
      if (!id) return;
      syncPriorityItems({ activeId: id, focused: true });
      void env.navigateToConversation?.(id, projectId);
    }

    function handleSidebarBellClick(event) {
      if (disposed || !options().enabled || !options().sidebarFocusBell) return;
      event?.preventDefault?.();
      event?.stopPropagation?.();
      if (sidebarFocusOpen && priorityCollapsed) {
        setPriorityCollapsed(false);
        return;
      }
      const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
      const activeId = env.currentId?.() || '';
      const snap = syncPriorityItems({ activeId, focused });
      const running = snap.running;
      const nextOpen = !sidebarFocusOpen;
      sidebarFocusOpen = nextOpen;
      if (nextOpen && priorityCollapsed) setPriorityCollapsed(false, { refresh: false });
      if (!nextOpen) priorityMenuOpen = false;
      persistPriorityState();
      if (nextOpen && !event?.altKey && !event?.shiftKey) {
        if (running.length > 0) {
          const target = pickNextRunningSession(running, activeId);
          if (target && target.id !== activeId) goToConversation(target.id, target.projectId || '');
        } else if (snap.unread.length > 0) {
          const latestUnread = snap.unread[0];
          if (latestUnread && latestUnread.id !== activeId) goToConversation(latestUnread.id, latestUnread.projectId || '');
        }
      }
      env.mount?.(); env.emit?.();
    }

    function BellSvgIcon({ size = 16, className = 'shrink-0', strokeWidth = 1.9 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', className, 'aria-hidden': true },
        h('path', { d: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9' }),
        h('path', { d: 'M10.3 21a1.94 1.94 0 0 0 3.4 0' }));
    }

    function RunningSpinnerIcon({ waiting = false } = {}) {
      return h('svg', {
        viewBox: '0 0 16 16',
        fill: 'none',
        className: 'agy-priority-spinner',
        style: waiting ? { color: 'var(--warning)', animationDuration: '1.8s' } : undefined,
        'aria-hidden': true
      },
        h('circle', { cx: 8, cy: 8, r: 5.8, stroke: 'currentColor', strokeOpacity: 0.25, strokeWidth: 1.8 }),
        h('path', { d: 'M13.8 8a5.8 5.8 0 0 0-5.8-5.8', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }));
    }

    function PrioritySlidersIcon({ size = 14 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', className: 'shrink-0', 'aria-hidden': true },
        h('path', { d: 'M2.2 5h5.8M11.6 5h2.2' }),
        h('circle', { cx: 9.8, cy: 5, r: 1.7 }),
        h('path', { d: 'M2.2 11h2.2M8 11h5.8' }),
        h('circle', { cx: 6.2, cy: 11, r: 1.7 }));
    }

    const isHomeDraftRoute = () => !(env.currentId?.() || '') && (location.pathname === '/' || location.pathname === '');

    function NewChatAuxToggle() {
      env.useRevision();
      if (!options().enabled || !isHomeDraftRoute() || document.querySelector('[data-testid="toggle-aux-sidebar"]')) return null;
      const label = uiText('切换辅助侧栏', 'Toggle Side Panel');
      const iconEl = typeof dq === 'function'
        ? h(dq, { name: 'dock_to_left', size: 18 })
        : h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.85, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
            h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }),
            h('path', { d: 'M15 4v16' }));
      return h('button', {
        type: 'button',
        'aria-label': label,
        'aria-expanded': 'false',
        title: label,
        'data-testid': 'agy-new-chat-aux-toggle',
        onClick: e => {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          adapter.toggleAuxPane?.();
        },
        className: 'group cursor-pointer inline-flex items-center justify-center w-7 h-7 rounded-lg border-none bg-transparent text-secondary-foreground hover:text-foreground hover:bg-secondary transition-colors shrink-0'
      }, iconEl);
    }

    function SidebarActiveBell() {
      env.useRevision();
      if (!options().enabled || !options().sidebarFocusBell) return null;
      const snap = prioritySnapshot;
      const runningCount = snap.running.length;
      const unreadCountVal = snap.unread.length;
      const count = runningCount > 0 ? uiText(`（${runningCount} 个运行中）`, ` (${runningCount} running)`) : '';
      const tip = (sidebarFocusOpen
        ? (priorityCollapsed ? uiText('展开优先事项', 'Expand Priority') : uiText('关闭优先事项', 'Close Priority'))
        : (runningCount > 0 ? uiText('切换到最近运行中的会话', 'Switch to latest running session') : uiText('打开优先事项', 'Open Priority'))) + count;
      return h('button', {
        type: 'button',
        className: 'agy-bell-btn',
        'data-testid': 'agy-sidebar-bell-btn',
        'data-active': sidebarFocusOpen ? 'true' : undefined,
        'aria-pressed': sidebarFocusOpen,
        'aria-label': tip,
        title: tip,
        onClick: handleSidebarBellClick
      },
        h(BellSvgIcon, { size: 16 }),
        // The dot means "a finished reply you have not read"; running sessions show their own spinner.
        unreadCountVal > 0 && h('span', {
          className: 'agy-bell-dot',
          'data-testid': 'agy-sidebar-bell-dot'
        }));
    }

    function setPriorityCollapsed(next, { refresh = true } = {}) {
      priorityCollapsed = Boolean(next);
      if (priorityCollapsed) priorityMenuOpen = false;
      try { globalThis.localStorage?.setItem(PRIORITY_COLLAPSED_KEY, priorityCollapsed ? '1' : '0'); } catch {}
      if (refresh) { env.mount?.(); env.emit?.(); }
    }

    function setPriorityPref(key, value) {
      pendingPrefs[key] = value;
      syncPriorityItems();
      env.mount?.(); env.emit?.();
      Promise.resolve(env.change?.({ [key]: value })).finally(() => {
        delete pendingPrefs[key];
        if (!disposed) { syncPriorityItems(); env.mount?.(); env.emit?.(); }
      });
    }

    const KEEP_ALIVE_PROMPT = 'Reply OK only. Do not call any tools.';
    const lastVisibleTurn = turns => {
      if (!Array.isArray(turns)) return null;
      for (let i = turns.length - 1; i >= 0; i--) {
        const turn = turns[i];
        if (String(turn?.prompt || turn?.promptTitle || '').trim() !== KEEP_ALIVE_PROMPT) return turn;
      }
      return null;
    };

    function SidebarFocusPanel() {
      env.useRevision();
      const visible = Boolean(options().enabled && options().sidebarFocusBell && sidebarFocusOpen);
      const snap = prioritySnapshot;
      const items = snap.items;
      const prefetchKey = visible ? items.map(i => `${i.id}:${i.attentionState}`).join(',') : '';
      R.useEffect?.(() => {
        if (!visible) return;
        for (const it of items.slice(0, 8)) {
          if (it.running || !env.stateForConversation(it.id)) env.prefetch?.(it.id);
        }
      }, [visible, prefetchKey]);
      if (!visible) return null;
      const activeId = env.currentId?.() || '';
      const nextTarget = pickNextRunningSession(snap.running, activeId);
      const windowChoices = [
        ['15m', uiText('15分', '15m')],
        ['1h', uiText('1小时', '1h')],
        ['6h', uiText('6小时', '6h')],
        ['24h', uiText('24小时', '24h')],
        ['3d', uiText('3天', '3d')],
        ['7d', uiText('7天', '7d')],
        ['all', uiText('不限', 'All')]
      ];
      const maxChoices = [3, 5, 10, 20];
      return h('section', {
        className: 'agy-priority-panel',
        'data-testid': 'agy-sidebar-focus-panel',
        'data-collapsed': priorityCollapsed ? 'true' : 'false',
        'aria-label': uiText('优先事项', 'Priority')
      },
        h('div', { className: 'agy-priority-head' },
          h('button', {
            type: 'button',
            className: 'agy-priority-toggle',
            'data-testid': 'agy-priority-collapse-btn',
            'aria-expanded': String(!priorityCollapsed),
            title: priorityCollapsed ? uiText('展开优先事项', 'Expand Priority') : uiText('收起优先事项', 'Collapse Priority'),
            onClick: event => {
              event.preventDefault();
              event.stopPropagation();
              setPriorityCollapsed(!priorityCollapsed);
            }
          },
            h('span', { className: 'agy-priority-heading' },
              h(BellSvgIcon, { size: 16, className: 'agy-priority-head-ico', strokeWidth: 1.85 }),
              uiText('优先事项', 'Priority')),
            items.length > 0 && h('span', { className: 'agy-priority-count', 'data-testid': 'agy-priority-count' }, String(items.length)),
            h('svg', {
              className: 'agy-priority-chev',
              'data-collapsed': priorityCollapsed ? '1' : '0',
              width: 12,
              height: 12,
              viewBox: '0 0 16 16',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.7,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              'aria-hidden': true
            }, h('path', { d: 'M6 4l4 4-4 4' }))),
          h('button', {
            type: 'button',
            className: 'agy-priority-opt-btn',
            'data-open': priorityMenuOpen ? 'true' : undefined,
            'aria-expanded': priorityMenuOpen,
            title: uiText('优先事项视图选项', 'Activity view options'),
            'aria-label': uiText('优先事项视图选项', 'Activity view options'),
            'data-testid': 'agy-priority-options-btn',
            onClick: event => {
              event.preventDefault();
              event.stopPropagation();
              priorityMenuOpen = !priorityMenuOpen;
              env.mount?.(); env.emit?.();
            }
          }, h(PrioritySlidersIcon, { size: 14 })),
          priorityMenuOpen && h('div', {
            className: 'agy-priority-menu',
            'data-testid': 'agy-priority-options-menu',
            onKeyDown: event => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              priorityMenuOpen = false;
              event.currentTarget.previousElementSibling?.focus();
              env.emit?.();
            },
            onClick: event => event.stopPropagation()
          },
            h('div', { className: 'agy-priority-menu-sec', 'data-testid': 'agy-priority-window-group' },
              h('div', { className: 'agy-priority-menu-label' }, uiText('过去对话时间范围', 'Recent time window')),
              h('div', { className: 'agy-priority-pills', role: 'group', 'aria-label': uiText('过去对话时间范围', 'Recent time window') },
                ...windowChoices.map(([val, label]) => h('button', {
                  key: val,
                  type: 'button',
                  className: 'agy-priority-pill',
                  'aria-pressed': opts().priorityWindow === val,
                  'data-testid': `agy-priority-window-${val}`,
                  onClick: () => setPriorityPref('priorityWindow', val)
                }, label)))),
            h('div', { className: 'agy-priority-menu-sec', 'data-testid': 'agy-priority-max-group' },
              h('div', { className: 'agy-priority-menu-label' }, uiText('最多展示条数', 'Max conversations')),
              h('div', { className: 'agy-priority-pills', role: 'group', 'aria-label': uiText('最多展示条数', 'Max conversations') },
                ...maxChoices.map(n => h('button', {
                  key: n,
                  type: 'button',
                  className: 'agy-priority-pill',
                  'aria-pressed': opts().priorityMaxItems === n,
                  'data-testid': `agy-priority-max-${n}`,
                  onClick: () => setPriorityPref('priorityMaxItems', n)
                }, uiText(`${n} 条`, String(n)))))),
            h('div', { className: 'agy-priority-sep', role: 'separator' }),
            snap.running.length > 1 && nextTarget && h('button', {
              type: 'button',
              className: 'agy-priority-menu-item',
              'data-testid': 'agy-sidebar-next-running-btn',
              onClick: () => {
                priorityMenuOpen = false;
                goToConversation(nextTarget.id, nextTarget.projectId || '');
                env.emit?.();
              }
            }, uiText('切换到下一个运行中会话', 'Switch to next running session')),
            h('button', {
              type: 'button',
              className: 'agy-priority-menu-item',
              disabled: !snap.items.some(item => item.attentionState === 'idle'),
              'data-testid': 'agy-priority-clear-read',
              onClick: event => {
                event.currentTarget.parentElement?.previousElementSibling?.focus();
                clearReadPriorityChats();
              }
            }, uiText('清除已读会话', 'Clear read chats')))),
        !priorityCollapsed && (items.length === 0
          ? h('div', { className: 'px-2 py-2 text-xs text-muted-foreground', 'data-testid': 'agy-sidebar-focus-empty' }, uiText('所选时间范围内暂无对话', 'No conversations in selected time window'))
          : h('div', { className: 'agy-priority-list', 'data-testid': 'agy-priority-list', role: 'region', 'aria-label': uiText('优先事项会话列表', 'Priority conversations'), tabIndex: 0, style: { '--agy-priority-visible-rows': options().priorityVisibleRows } }, items.map(item => {
              const cached = env.stateForConversation(item.id);
              const lastTurn = lastVisibleTurn(cached?.turns);
              const rawPreview = String(lastTurn?.assistantPreview || lastTurn?.promptTitle || '')
                .replace(/<!--[\s\S]*?-->/g, '')
                .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
                .replace(/(?:^|\s)>+\s*/g, ' ')
                .replace(/(\*\*|__|\*|_|`)/g, '')
                .replace(/\s+/g, ' ')
                .trim();
              const fallbackSub = item.waiting
                ? uiText('等待确认或输入…', 'Waiting for approval or input…')
                : item.running
                  ? uiText('正在后台运行…', 'Running in background…')
                  : item.unread
                    ? uiText('已完成，待查看', 'Completed, unread')
                    : uiText('已完成', 'Completed');
              const convTitle = item.title || lastTurn?.promptTitle || uiText('新会话', 'Conversation');
              return h('button', {
                key: item.id,
                type: 'button',
                className: 'agy-priority-item',
                'data-testid': 'agy-sidebar-focus-item',
                'data-conversation-id': item.id,
                'data-attention-state': item.attentionState,
                'data-current': (item.id === activeId || item.viewing) ? 'true' : undefined,
                onPointerEnter: () => env.prefetch?.(item.id),
                onFocus: () => env.prefetch?.(item.id),
                onClick: () => goToConversation(item.id, item.projectId || '')
              },
                h('div', { className: 'agy-priority-row' },
                  h('span', { className: 'agy-priority-title', title: convTitle }, convTitle),
                  item.projectName && h('span', { className: 'agy-priority-proj', title: item.projectName }, item.projectName),
                  item.running
                    ? h(RunningSpinnerIcon, { waiting: item.waiting })
                    : item.unread
                      ? h('span', { 'data-testid': 'agy-priority-unread-dot', style: { width: 7, height: 7, borderRadius: 9999, background: 'var(--primary)', flexShrink: 0 } })
                      : null),
                h('div', { className: 'agy-priority-preview' }, rawPreview || fallbackSub));
            }))));
    }

    const sidebarNav = root => adapter.dom?.query?.('sidebarNavItems', root) || root.querySelector('[data-testid="sidebar-navigation-items"]');
    const sidebarList = root => adapter.dom?.query?.('sidebarList', root) || root.querySelector('[data-testid="conversation-list-sidebar"]');

    function findSidebar() {
      const container = '[role="navigation"],nav,aside';
      return adapter.dom?.query?.('sidebar') || document.querySelector('[data-testid="sidebar"]')
        || sidebarNav(document)?.closest?.(container)
        || sidebarList(document)?.closest?.(container)
        || document.querySelector(SIDEBAR_SELECTOR);
    }

    function priorityAnchor(sidebar) {
      const nav = sidebarNav(sidebar);
      if (nav) return { source: nav, before: nav.nextSibling };
      // A page can have its own Customizations link outside the sidebar.
      const link = sidebar.querySelector('a[href="/customizations"]');
      if (link) {
        const block = link.parentElement === sidebar ? link : link.parentElement;
        return { source: block, before: block.nextSibling };
      }
      const list = sidebarList(sidebar);
      return list && { source: list, before: list };
    }

    function toolbarAnchor(button) {
      let anchor = button;
      for (let d = 0; d < 3 && anchor?.parentElement; d++) {
        if (typeof getComputedStyle !== 'function' || getComputedStyle(anchor.parentElement)?.display?.includes('flex')) break;
        anchor = anchor.parentElement;
      }
      return anchor;
    }

    function renderSidebarUi() {
      const current = options();
      const sidebarFocusVisible = current.enabled && current.sidebarFocusBell;
      if (!sidebarFocusVisible) {
        env.dropRoot?.('sidebar-bell');
        env.dropRoot?.('sidebar-focus');
      } else {
        let searchBtn = adapter.dom?.query?.('sidebarSearch')
          || document.querySelector('[data-testid="sidebar-search-button"],[data-testid="conversation-picker-trigger"]')
          || document.querySelector(PICKER_LABELS);
        const sidebar = (sidebarFocusOpen || !searchBtn) && findSidebar();
        if (!searchBtn) searchBtn = sidebar?.querySelector?.('button[aria-label*="Search"],button[data-agy-original-aria-label*="Search"],button[aria-label*="搜索"],button[aria-label*="搜尋"]');
        if (!searchBtn) {
          const forwardBtn = document.querySelector('button[data-agy-original-aria-label="Go Forward"],button[aria-label="Go Forward"],button[aria-label="前进"],button[aria-label="前進"]');
          const nextEl = toolbarAnchor(forwardBtn)?.nextElementSibling;
          const candidateBtn = nextEl?.matches?.('button,[role="button"]') ? nextEl : nextEl?.querySelector?.('button,[role="button"]');
          if (candidateBtn && !candidateBtn.closest?.('[data-agy-powertools-root]')) searchBtn = candidateBtn;
        }
        const bellAnchor = toolbarAnchor(searchBtn);
        if (bellAnchor?.parentElement) {
          env.renderRoot?.('sidebar-bell', bellAnchor.parentElement, bellAnchor.nextSibling, searchBtn, h(SidebarActiveBell), 'sidebar-bell');
        } else {
          env.dropRoot?.('sidebar-bell');
        }
        const anchor = sidebarFocusOpen && sidebar && priorityAnchor(sidebar);
        if (anchor?.source?.parentElement) {
          env.renderRoot?.('sidebar-focus', anchor.source.parentElement, anchor.before, anchor.source, h(SidebarFocusPanel), 'sidebar-focus');
        } else {
          env.dropRoot?.('sidebar-focus');
        }
      }
      const auxToggleWanted = Boolean(current.enabled && isHomeDraftRoute() && !document.querySelector('[data-testid="toggle-aux-sidebar"]') && adapter.canToggleAuxPane?.());
      if (auxToggleWanted) {
        const toolbarEl = document.querySelector('[data-testid="pane-titlebar-toolbar"]');
        const toolbarRow = toolbarEl?.lastElementChild?.matches?.('div:not([aria-hidden="true"])') ? toolbarEl.lastElementChild : toolbarEl;
        if (toolbarRow) env.renderRoot?.('new-chat-aux-toggle', toolbarRow, null, toolbarRow, h(NewChatAuxToggle), 'new-chat-aux-toggle');
        else env.dropRoot?.('new-chat-aux-toggle');
      } else {
        env.dropRoot?.('new-chat-aux-toggle');
      }
    }

    // Taskbar unread badge: the count lives in the window title and its own unread state.
    const unfocusedFinishedIds = new Set();
    let activeRunningId = '', titleSyncing = false;
    const stripTitleBadge = value => String(value || '').replace(/^\(\d+\)\s+/, '');
    function syncTaskbarBadge(execution = null) {
      if (disposed) return;
      const id = env.currentId?.() || '';
      const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
      if (focused && id) unfocusedFinishedIds.delete(id);
      const exec = execution || (id ? adapter.executionState?.(id) : null);
      if (exec?.conversationId === id) {
        if (env.isExecActive(exec)) activeRunningId = id;
        else if (exec.status === 1 && activeRunningId === id) {
          activeRunningId = '';
          if (!focused) unfocusedFinishedIds.add(id);
        }
      }
      const badgeActive = options().enabled && options().taskbarBadge;
      const count = badgeActive ? Math.max(adapter.unreadCount?.(id, focused) || 0, unfocusedFinishedIds.size) : 0;
      if (typeof document.title === 'string' && document.title) {
        const clean = stripTitleBadge(document.title);
        const nextTitle = count > 0 ? `(${count}) ${clean}` : clean;
        if (document.title !== nextTitle) {
          titleSyncing = true;
          try { document.title = nextTitle; } finally { titleSyncing = false; }
        }
      }
    }
    const titleElement = document.querySelector?.('title');
    const titleObserver = titleElement ? new MutationObserver(() => { if (!titleSyncing) syncTaskbarBadge(); }) : null;
    if (titleObserver && titleElement) titleObserver.observe(titleElement, { childList: true, characterData: true, subtree: true });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', () => {
        if (disposed || !options().enabled) return;
        const id = env.currentId?.() || '';
        if (id) unfocusedFinishedIds.delete(id);
        if (options().enabled && options().sidebarFocusBell) syncPriorityItems({ activeId: id, focused: true });
        syncTaskbarBadge();
      }, { signal: signalController.signal });
      window.addEventListener('blur', () => { if (!disposed && options().enabled) syncTaskbarBadge(); }, { signal: signalController.signal });
    }

    // Client update guard.
    const clientVersionCheck = { tries: 0, atMs: 0, pending: false, result: null, shown: false };
    function checkClientVersionOnce() {
      if (!options().upgradeGuard) return;
      const st = clientVersionCheck;
      if (st.result) {
        if (!st.shown) { st.shown = true; if (st.result.upgraded) showUpgradeToast(st.result.upgraded); }
        return;
      }
      if (st.pending || st.tries >= 3 || (st.tries && Date.now() - st.atMs < 60000)) return;
      st.pending = true; st.tries++; st.atMs = Date.now();
      const version = navigator.userAgent.match(/Antigravity\/([0-9.]+)/)?.[1] || '';
      void request('diagnostics.clientVersion', { version, auto: true }, 30000)
        .then(res => { if (res && !res.error) st.result = res; })
        .catch(() => {})
        .finally(() => { st.pending = false; });
    }
    function showUpgradeToast(up) {
      const lost = up.missingCount > 0;
      const counts = up.before
        ? uiText(`会话文件 ${up.before.files} → ${up.after.files}，会话目录 ${up.before.summaries ?? '-'} → ${up.after.summaries ?? '-'}。`, `Conversation files ${up.before.files} → ${up.after.files}, index ${up.before.summaries ?? '-'} → ${up.after.summaries ?? '-'}.`)
        : uiText('没有升级前的快照可比（守护刚装上），已为新版本拍下快照。', 'No pre-update snapshot to compare yet; a snapshot of the new version was taken.');
      const tail = lost
        ? uiText(`有 ${up.missingCount} 个会话文件不见了，到 Max →「诊断」页查看。`, `${up.missingCount} conversation files are gone; see Max → Diagnostics.`)
        : globalThis.__agyCompatibilityError ? uiText('插件有部分功能不兼容新版本，到「诊断」页查看。', 'Some plugin features are not compatible; see Diagnostics.') : '';
      env.notify?.({ title: uiText(`Antigravity 已从 ${up.from} 升级到 ${up.to}`, `Antigravity updated ${up.from} → ${up.to}`), message: `${counts}${tail}`, tag: 'agy-upgrade-guard' });
    }

    // Session search shortcut.
    document.addEventListener('keydown', event => {
      if (disposed || !options().enabled || !options().sessionSearch || !options().sessionSearchShortcut || event.defaultPrevented || event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.altKey && !event.shiftKey && (event.code === 'KeyF' || String(event.key || '').toLowerCase() === 'f')) {
        if (event.target?.closest?.('.xterm, [data-testid="terminal"]')) return;
        event.preventDefault();
        event.stopPropagation();
        env.openManagementTab?.('search');
      }
    }, { capture: true, signal: signalController.signal });

    let restoreMenuAnchor;
    function openMenuAtPointer(button, event, priorityId = '') {
      event.preventDefault(); event.stopPropagation();
      if (button.getAttribute('aria-expanded') === 'true') return;
      restoreMenuAnchor?.();
      priorityMenuTargetId = priorityId;
      const { clientX: x, clientY: y } = event;
      const original = Object.getOwnPropertyDescriptor(button, 'getBoundingClientRect');
      const atPointer = () => new DOMRect(x, y);
      let timer;
      const restore = () => {
        if (restoreMenuAnchor !== restore) return;
        restoreMenuAnchor = null;
        clearTimeout(timer);
        watch.disconnect();
        if (button.getBoundingClientRect === atPointer) {
          if (original) Object.defineProperty(button, 'getBoundingClientRect', original);
          else delete button.getBoundingClientRect;
        }
        if (priorityId && priorityMenuTargetId === priorityId) priorityMenuTargetId = '';
      };
      const watch = new MutationObserver(() => { if (button.getAttribute('aria-expanded') !== 'true') restore(); });
      watch.observe(button, { attributes: true, attributeFilter: ['aria-expanded'] });
      restoreMenuAnchor = restore;
      button.getBoundingClientRect = atPointer;
      timer = setTimeout(() => { if (button.getAttribute('aria-expanded') !== 'true') restore(); }, 300);
      try { button.click(); } catch (error) { restore(); throw error; }
    }

    function PriorityConversationContextMenu({ x, y, id, onClose }) {
      const [open, setOpen] = R.useState(false);
      const [page, setPage] = R.useState('main');
      const [renameDraft, setRenameDraft] = R.useState('');
      const [activeSub, setActiveSub] = R.useState(null);
      const subTimerRef = R.useRef?.(null) || { current: null };
      const subHoverRef = R.useRef?.(false) || { current: false };
      const rowRefs = R.useRef?.(null) || { current: null };
      if (!rowRefs.current) rowRefs.current = new Map();
      R.useLayoutEffect(() => { setOpen(true); }, []);
      R.useEffect(() => () => clearTimeout(subTimerRef.current), []);
      const projectPin = adapter.useConversationProjectPin?.(id);
      const summary = adapter.store?.()?.getState?.()?.trajectorySummaries?.summaries?.[id];
      const entry = priorityLedger.get(id);
      const convTitle = String(summary?.annotations?.title || summary?.summary || entry?.title || '').trim();
      const chatTree = env.getService?.('chat-tree');
      const sideChat = Boolean(adapter.btwTreeSnapshot?.()?.parentByChild?.[id]);
      const running = prioritySnapshot.running.some(item => item.id === id);
      const refresh = () => { syncPriorityItems(); env.emit?.(); };
      const update = async patch => { await adapter.updateConversationAnnotations([id], patch); refresh(); };
      const run = action => async () => {
        subHoverRef.current = false;
        clearTimeout(subTimerRef.current);
        onClose();
        try { await action(); } catch (error) {
          env.notify?.({ title: uiText('会话操作失败', 'Conversation action failed'), message: error?.message || '', tag: 'agy-priority-action-error' });
        }
      };
      const closeSubImmediate = () => {
        subHoverRef.current = false;
        clearTimeout(subTimerRef.current);
        if (activeSub) setActiveSub(null);
      };
      const scheduleCloseSub = () => {
        subHoverRef.current = false;
        clearTimeout(subTimerRef.current);
        subTimerRef.current = setTimeout(() => setActiveSub(null), 150);
      };
      const keepSub = () => {
        subHoverRef.current = true;
        clearTimeout(subTimerRef.current);
      };
      const openSub = subItem => {
        clearTimeout(subTimerRef.current);
        const list = Array.isArray(subItem?.items) ? subItem.items : [];
        if (!list.length) return;
        const rect = rowRefs.current.get(subItem.id)?.getBoundingClientRect?.();
        let left = x + 220, top = y;
        if (rect) {
          const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1280;
          const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800;
          const subW = 216;
          const estH = Math.min(288, (list.length * 32) + 12);
          left = rect.right + 4 + subW <= vw ? rect.right + 4 : Math.max(8, rect.left - subW - 4);
          top = Math.max(8, Math.min(rect.top - 4, vh - estH - 8));
        }
        setActiveSub({ id: subItem.id, items: list, left, top });
      };
      const backArrowSvg = h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round',
        className: 'shrink-0 text-secondary-foreground', 'aria-hidden': 'true'
      }, h('path', { d: 'M19 12H5' }), h('path', { d: 'M12 19l-7-7 7-7' }));
      const testIdFor = item => ({
        'rename': 'agy-priority-action-rename',
        'pin': 'agy-priority-action-pin',
        'agy-pin-project': 'agy-priority-action-pin-project',
        'agy-remove-from-project': 'agy-priority-action-remove-project',
        'agy-move-to-project': 'agy-priority-action-move',
        'agy-native-fork': 'agy-priority-action-fork',
        'copy': 'agy-priority-action-copy',
        'agy-priority-dismiss': 'agy-priority-action-dismiss',
        'archive': 'agy-priority-action-archive',
        'delete': 'agy-priority-action-delete'
      })[item.id] || item.testId || `agy-priority-action-${item.id}`;
      const renderMenuRows = (rows, inSubmenu = false) => {
        const cleaned = [];
        for (const raw of rows) {
          if (!raw) continue;
          if (raw.type === 'separator') {
            if (!cleaned.length || cleaned.at(-1)?.type === 'separator') continue;
          }
          cleaned.push(raw);
        }
        if (cleaned.at(-1)?.type === 'separator') cleaned.pop();
        return cleaned.map((it, idx) => {
          if (it.type === 'separator') {
            return h('div', { key: `sep-${idx}`, role: 'separator', className: 'my-1 h-px bg-border' });
          }
          const tid = testIdFor(it);
          if (!inSubmenu && it.type === 'submenu' && Array.isArray(it.items) && it.items.length) {
            return h('div', {
              key: it.id || idx,
              ref: el => { if (el) rowRefs.current.set(it.id, el); else rowRefs.current.delete(it.id); },
              'data-testid': tid,
              onMouseEnter: () => openSub(it),
              onMouseLeave: scheduleCloseSub
            }, h(GC, {
              icon: it.icon,
              onClick: event => { event?.preventDefault?.(); event?.stopPropagation?.(); openSub(it); }
            }, h('span', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8 } },
              h('span', { className: 'truncate' }, it.label),
              h(dq, { name: 'chevron_right', size: 15, className: 'shrink-0 text-muted-foreground' }))));
          }
          const keepOpen = Boolean(it.keepOpen);
          if (inSubmenu) {
            return h('button', {
              key: it.id || idx,
              type: 'button',
              role: 'menuitem',
              className: 'agy-ctx-submenu-item',
              'data-testid': tid,
              onClick: event => {
                event?.preventDefault?.();
                event?.stopPropagation?.();
                void (keepOpen ? it.onClick?.() : run(() => it.onClick?.())());
              }
            }, it.icon, h('span', { className: 'truncate', title: typeof it.label === 'string' ? it.label : undefined }, it.label));
          }
          return h(GC, {
            key: it.id || idx,
            icon: it.icon,
            className: it.destructive ? 'text-destructive' : undefined,
            'data-testid': tid,
            onMouseEnter: closeSubImmediate,
            onClick: event => {
              event?.preventDefault?.();
              event?.stopPropagation?.();
              void (keepOpen ? it.onClick?.() : run(() => it.onClick?.())());
            }
          }, h('span', { className: 'truncate', title: typeof it.label === 'string' ? it.label : undefined }, it.label));
        });
      };
      const baseItems = [
        summary && {
          id: 'rename',
          label: t('Rename'),
          icon: h(dq, { name: 'edit', size: 16, className: 'shrink-0 text-secondary-foreground' }),
          keepOpen: true,
          onClick: () => { closeSubImmediate(); setRenameDraft(convTitle); setPage('rename'); }
        },
        !sideChat && summary && {
          id: 'pin',
          label: summary.annotations?.pinned ? t('Unpin') : t('Pin'),
          icon: h(dq, { name: summary.annotations?.pinned ? 'keep_off' : 'keep', size: 16, className: 'shrink-0 text-secondary-foreground' }),
          onClick: () => update({ pinned: !summary.annotations?.pinned })
        },
        {
          id: 'copy',
          type: 'submenu',
          label: t('Copy'),
          icon: h(dq, { name: 'content_copy', size: 16, className: 'shrink-0 text-secondary-foreground' }),
          items: [
            ...(convTitle ? [{
              id: 'copy-0',
              label: t('Conversation Name'),
              icon: h(dq, { name: 'edit', size: 15, className: 'shrink-0 text-secondary-foreground' }),
              testId: 'agy-priority-action-copy-name',
              onClick: () => env.writeClipboardText?.(convTitle)
            }] : []),
            {
              id: 'copy-1',
              label: t('Conversation ID'),
              icon: h(dq, { name: 'content_copy', size: 15, className: 'shrink-0 text-secondary-foreground' }),
              testId: 'agy-priority-action-copy-id',
              onClick: () => env.writeClipboardText?.(id)
            }
          ]
        },
        ...((summary || sideChat) && !running ? [
          { type: 'separator' },
          {
            id: 'archive',
            label: t('Archive'),
            icon: h(dq, { name: 'archive', size: 16, className: 'shrink-0 text-secondary-foreground' }),
            onClick: sideChat ? async () => { if (await chatTree?.archiveSideConversation?.(id)) refresh(); } : () => update({ archived: true })
          },
          {
            id: 'delete',
            label: t('Delete'),
            icon: h(dq, { name: 'delete', size: 16, className: 'shrink-0 text-destructive' }),
            destructive: true,
            keepOpen: true,
            onClick: () => { closeSubImmediate(); setPage('delete'); }
          }
        ] : [])
      ].filter(Boolean);
      const mainItems = bus?.runHookSync?.('menu.conversation', baseItems, { kit: env, id, menuOptions: { fromPriority: true }, projPin: projectPin }) ?? baseItems;
      const submitRename = () => {
        const trimmed = String(renameDraft || '').trim();
        if (!trimmed || trimmed === convTitle) { onClose(); return; }
        void run(async () => {
          await adapter.updateConversationAnnotations([id], { title: trimmed });
          const cur = priorityLedger.get(id);
          if (cur) { priorityLedger.set(id, { ...cur, title: trimmed }); persistPriorityState(); }
          refresh();
        })();
      };
      const children = page === 'rename' ? [
        h('div', { key: 'rename-box', className: 'agy-ctx-rename', onKeyDown: e => e.stopPropagation() },
          h('div', { className: 'agy-priority-menu-label' }, uiText('重命名会话', 'Rename Conversation')),
          h('input', {
            type: 'text',
            className: 'agy-ctx-rename-input',
            'data-testid': 'agy-priority-rename-input',
            autoFocus: true,
            value: renameDraft,
            onChange: e => setRenameDraft(e.target.value),
            onKeyDown: e => {
              e.stopPropagation();
              if (e.key === 'Enter') { e.preventDefault(); submitRename(); }
              else if (e.key === 'Escape') { e.preventDefault(); setPage('main'); }
            }
          }),
          h('div', { className: 'agy-ctx-rename-actions' },
            h('button', { type: 'button', className: 'agy-ctx-rename-btn', 'data-testid': 'agy-priority-action-back', onClick: e => { e.preventDefault(); e.stopPropagation(); setPage('main'); } }, t('Cancel')),
            h('button', { type: 'button', className: 'agy-ctx-rename-btn', 'data-primary': 'true', 'data-testid': 'agy-priority-action-confirm-rename', onClick: e => { e.preventDefault(); e.stopPropagation(); submitRename(); } }, t('Save'))))
      ] : page === 'delete' ? renderMenuRows([
        { id: 'back', label: t('Back'), icon: backArrowSvg, testId: 'agy-priority-action-back', keepOpen: true, onClick: () => setPage('main') },
        { type: 'separator' },
        {
          id: 'confirm-delete',
          label: uiText('确认永久删除会话', 'Confirm permanent deletion'),
          icon: h(dq, { name: 'delete', size: 16, className: 'shrink-0 text-destructive' }),
          destructive: true,
          testId: 'agy-priority-action-confirm-delete',
          onClick: async () => {
            const result = await adapter.deleteConversations([id]);
            if (result && result.ok === false) throw new Error(result?.failed?.[0]?.message || uiText('删除会话失败', 'Could not delete conversation'));
            priorityLedger.delete(id);
            persistPriorityState();
            refresh();
          }
        }
      ], false) : renderMenuRows(mainItems, false);
      const mainMenu = h(HC, { open, onOpenChange: next => { if (!next && !subHoverRef.current) onClose(); }, placement: 'bottom-start', disableMobileSheet: true },
        h(IC, { asChild: true }, h('span', { 'aria-hidden': true, style: { position: 'fixed', left: x, top: y, width: 1, height: 1, pointerEvents: 'none' } })),
        h(JC, { className: '!w-56', arrowNavigable: page !== 'rename', 'data-testid': 'agy-priority-context-menu', role: 'menu' }, ...children));
      if (!activeSub || page !== 'main') return mainMenu;
      return h(R.Fragment || 'div', null,
        mainMenu,
        h('div', {
          role: 'menu',
          className: 'agy-ctx-submenu',
          'data-testid': 'context-menu-submenu-popup',
          'data-submenu-for': activeSub.id,
          style: { left: activeSub.left, top: activeSub.top },
          onMouseEnter: keepSub,
          onPointerEnter: keepSub,
          onPointerDown: keepSub,
          onMouseLeave: scheduleCloseSub,
          onMouseDown: e => { keepSub(); e.stopPropagation(); }
        }, ...renderMenuRows(activeSub.items, true)));
    }

    function extendConversationMenu(items, ctx = {}) {
      const current = options();
      if (!current.enabled || !ctx.id || !Array.isArray(items)) return items;
      const menuOptions = ctx.menuOptions || {};
      let result = items;
      if (current.sidebarProjectPin && ctx.projPin && !menuOptions.isArchived && !result.some(item => item?.id === 'pin-workspace' || item?.id === 'agy-pin-project')) {
        const pinItem = {
          id: 'agy-pin-project',
          label: ctx.projPin.pinned ? uiText('取消置顶项目', 'Unpin Project') : uiText('置顶所属项目', 'Pin Entire Project'),
          icon: h(dq, { name: ctx.projPin.pinned ? 'keep_off' : 'keep', size: 16, className: 'shrink-0 text-secondary-foreground' }),
          testId: 'agy-pin-project-menu-item',
          onClick: () => { ctx.projPin.toggle(); }
        };
        const convPinIdx = result.findIndex(item => item?.id === 'pin');
        const insertAt = convPinIdx >= 0 ? convPinIdx + 1 : 1;
        result = [...result.slice(0, insertAt), pinItem, ...result.slice(insertAt)];
      }
      const fromPriority = Boolean(menuOptions.fromPriority || (priorityMenuTargetId && priorityMenuTargetId === ctx.id));
      if (fromPriority && !menuOptions.isArchived) {
        const entry = priorityLedger.get(ctx.id);
        const running = prioritySnapshot.running.some(item => item.id === ctx.id);
        if (entry && !running && !result.some(item => item?.id === 'agy-priority-dismiss')) {
          const dismissItem = {
            id: 'agy-priority-dismiss',
            label: uiText('从优先事项清除', 'Remove from Priority'),
            icon: h(dq, { name: 'close', size: 16, className: 'shrink-0 text-secondary-foreground' }),
            testId: 'agy-priority-action-dismiss',
            onClick: () => { dismissPriorityConversation(ctx.id); }
          };
          const tailIdx = result.findIndex(item => item?.id === 'archive' || item?.id === 'delete');
          const insertBefore = tailIdx > 0 && result[tailIdx - 1]?.type === 'separator' ? tailIdx - 1 : tailIdx;
          if (insertBefore >= 0) {
            const needLeadingSep = insertBefore > 0 && result[insertBefore - 1]?.type !== 'separator';
            result = [
              ...result.slice(0, insertBefore),
              ...(needLeadingSep ? [{ type: 'separator' }] : []),
              dismissItem,
              { type: 'separator' },
              ...result.slice(tailIdx)
            ];
          } else {
            result = [...result, ...(result.length && result.at(-1)?.type !== 'separator' ? [{ type: 'separator' }] : []), dismissItem];
          }
        }
      }
      return result;
    }

    document.addEventListener('contextmenu', event => {
      if (disposed || !options().enabled) return;
      // Priority items reuse the menu of their native row when mounted, injecting Remove from Priority via priorityMenuTargetId.
      const focusId = event.target.closest?.('[data-testid="agy-sidebar-focus-item"]')?.dataset.conversationId;
      if (!focusId) priorityMenuTargetId = '';
      let row = null;
      if (focusId) {
        const escId = CSS.escape(focusId);
        const rowAnchor = document.querySelector(`.agy-sidebar-row a[href^="/c/${escId}"]`)
          || document.querySelector(`[data-testid="conversation-row-sidebar"] a[href^="/c/${escId}"]`)
          || document.querySelector(`[data-sidebar-row-id="${escId}"]`)
          || document.querySelector(`[data-sidebar-row-id="${escId}__pinned"]`);
        row = rowAnchor?.closest?.('.agy-sidebar-row, [data-testid="conversation-row-sidebar"], [data-sidebar-row-id]') || rowAnchor;
      } else {
        row = event.target.closest?.('.agy-sidebar-row, [data-testid="conversation-row-sidebar"]');
      }
      const hasConvTarget = Boolean(
        row?.querySelector?.('a[href^="/c/"]')
        || row?.matches?.('[data-sidebar-row-id], [data-testid="conversation-row-sidebar"]')
        || row?.closest?.('[data-sidebar-row-id]')
      );
      const button = row?.querySelector('button[aria-label="More options"],button[data-agy-original-aria-label="More options"],button[data-testid="conversation-more-options-button"]')
        || row?.querySelector('button[aria-label="更多操作"],button[aria-label="更多选项"],button[aria-label="更多選項"]');
      if (hasConvTarget && button) {
        openMenuAtPointer(button, event, focusId || '');
        return;
      }
      if (focusId) {
        event.preventDefault(); event.stopPropagation();
        host.showContextMenu?.(onClose => h(PriorityConversationContextMenu, { x: event.clientX, y: event.clientY, id: focusId, onClose }), event.target.closest?.('[data-testid="agy-sidebar-focus-item"]'), 'agy-priority-context-menu');
        return;
      }
      const projHeader = event.target.closest?.('[data-testid="project-header"]');
      const projWrap = projHeader?.closest?.('.group\\/header') || projHeader?.parentElement?.parentElement || projHeader?.parentElement;
      const projMenuBtn = projWrap?.querySelector?.('button[aria-label="Project options"],button[data-agy-original-aria-label="Project options"],button[aria-label="项目选项"]');
      if (projHeader && projMenuBtn) {
        openMenuAtPointer(projMenuBtn, event);
      }
    }, { capture: true, signal: signalController.signal });

    document.addEventListener('mousedown', event => {
      if (disposed || !options().enabled || !priorityMenuOpen) return;
      if (event.target?.closest?.('[data-testid="agy-priority-options-menu"],[data-testid="agy-priority-options-btn"]')) return;
      priorityMenuOpen = false;
      env.mount?.(); env.emit?.();
    }, { capture: true, signal: signalController.signal });

    offHooks.push(bus?.onHook?.('conversation.refreshed', 'workspace-nav', (_value, ctx) => {
      if (options().enabled && options().sidebarFocusBell) syncPriorityItems({ activeId: ctx?.id || env.currentId?.() || '' });
      syncTaskbarBadge(ctx?.execution || null);
      checkClientVersionOnce();
      return _value;
    }));
    offHooks.push(bus?.onHook?.('conversation.moved', 'workspace-nav', (_value) => {
      if (options().enabled && options().sidebarFocusBell) syncPriorityItems();
      return _value;
    }));

    function syncDom() {
      if (disposed) return;
      const activeId = env.currentId?.() || '';
      if (activeId !== lastActiveId) {
        lastActiveId = activeId;
        if (options().enabled && options().sidebarFocusBell) syncPriorityItems({ activeId });
      }
      renderSidebarUi();
    }
    function syncOptions() {
      if (disposed) return;
      if (options().enabled && options().sidebarFocusBell) syncPriorityItems();
      else { sidebarFocusOpen = false; priorityMenuOpen = false; }
      renderSidebarUi();
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (document[ACTIVE_KEY] === api) delete document[ACTIVE_KEY];
      signalController.abort();
      restoreMenuAnchor?.();
      for (const off of offHooks.splice(0)) { try { off?.(); } catch {} }
      titleObserver?.disconnect();
      styleEl?.remove?.();
      if (typeof document.title === 'string') document.title = stripTitleBadge(document.title);
      env.dropRoot?.('sidebar-bell');
      env.dropRoot?.('sidebar-focus');
      env.dropRoot?.('new-chat-aux-toggle');
      priorityLedger.clear();
    }
    syncTaskbarBadge();
    const api = {
      syncOptions,
      syncDom,
      syncExecution: execution => syncTaskbarBadge(execution),
      extendConversationMenu,
      syncPriorityItems,
      clearReadPriorityChats,
      dispose
    };
    document[ACTIVE_KEY] = api;
    return api;
  };

  // The conversation menu is shared by all plugins; workspace-nav adds its project pin and Priority dismiss entries.
  const bus = globalThis.__agyModuleBus;
  if (bus?.onHook) {
    bus.onHook('menu.conversation', 'workspace-nav', (items, ctx = {}) => {
      const current = globalThis.__agyWorkspacePriority;
      return current?.extendConversationMenu ? current.extendConversationMenu(items, ctx) : items;
    }, 900);
  }
})();
