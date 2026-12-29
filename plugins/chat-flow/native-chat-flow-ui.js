(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus || typeof bus.registerController !== 'function') return;

  const SAFE_CONVERSATION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/;
  const extractConversationIdFromPath = (raw, { allowComposite = true } = {}) => {
    if (typeof raw !== 'string' || !raw) return '';
    const match = raw.match(/^\/c\/([^/?#]+)(?:[/?#]|$)/);
    if (!match) return '';
    const parts = allowComposite ? match[1].split('+') : [match[1]];
    let first = '';
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) return '';
      let decoded;
      try { decoded = decodeURIComponent(parts[i]); } catch { return ''; }
      if (!SAFE_CONVERSATION_ID_RE.test(decoded)) return '';
      if (i === 0) first = decoded;
    }
    return first;
  };

  // Styles the chat-flow UI used to add from the core density sheet.
  const STYLE_TEXT = "      html[data-agy-keep-outline] [data-testid=\"overview-panel-host\"][style*=\"--overview-panel-reserve: 336px\"],\n      html[data-agy-keep-outline] [data-testid=\"overview-panel-host\"][style*=\"--overview-panel-reserve:336px\"],\n      html[data-agy-keep-outline][data-agy-pin-overview] [data-testid=\"overview-panel-host\"][style*=\"--overview-panel-reserve\"]:not([style*=\"--overview-panel-reserve: 0\"]):not([style*=\"--overview-panel-reserve:0\"]){--conversation-nav-reserve:3.5rem}\n      @media (max-width: 1120px){\n        html[data-agy-pin-overview] [data-testid=\"overview-panel-host\"][style*=\"--overview-panel-reserve\"]:not([style*=\"--overview-panel-reserve: 0\"]):not([style*=\"--overview-panel-reserve:0\"]){--overview-panel-reserve:clamp(220px,28vw,320px)!important}\n        html[data-agy-pin-overview] [data-testid=\"overview-panel-host-sibling\"]{width:clamp(220px,28vw,320px)!important;max-width:clamp(220px,28vw,320px)!important}\n      }\n      .agy-overview-pin-btn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;margin-right:2px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);opacity:.55;cursor:pointer;transition:background-color 140ms ease,color 140ms ease,opacity 140ms ease;outline:none}\n      .agy-overview-pin-btn:hover{background:color-mix(in srgb,var(--foreground) 8%,transparent);color:var(--foreground)!important;opacity:1!important}\n      .agy-overview-pin-btn:focus-visible{box-shadow:0 0 0 1.5px var(--border);opacity:1!important}\n      .agy-overview-pin-btn[aria-pressed=\"true\"]{color:var(--foreground);background:transparent;opacity:.85}\n      .agy-overview-pin-btn[aria-pressed=\"true\"]:hover{background:color-mix(in srgb,var(--foreground) 8%,transparent);color:var(--foreground)!important;opacity:1!important}\n      .agy-overview-pin-btn svg{width:13px;height:13px;display:block;flex-shrink:0;transition:transform 140ms ease}\n      @media(prefers-reduced-motion:reduce){.agy-overview-pin-btn,.agy-overview-pin-btn svg{transition:none}}\n      html[data-agy-compact] [data-testid=\"agent-response\"]{line-height:1.4}\n      html[data-agy-compact] [data-testid=\"agent-response\"] :is([data-markdown-root],p,li,pre,code,button,.text-base){line-height:1.4}\n      html[data-agy-compact] [data-testid=\"agent-response\"] :is(.text-sm,.text-compact){line-height:1.4}\n      html[data-agy-compact] [data-testid=\"agent-response\"] :is([data-testid=\"worked-for-collapsible\"],[data-testid=\"agy-completion-tools-toggle\"],[data-testid=\"tool-group-collapsible\"],div.group.min-h-8){min-height:24px;padding-block:2px}\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-testid=\"cascade-system-message-toolbar\"]{gap:4px}\n      html[data-agy-compact] [data-testid=\"cascade-system-message-toolbar\"]{line-height:1.4;gap:4px}\n      html[data-agy-compact] [data-testid=\"cascade-system-message-toolbar\"] :is([data-markdown-root],p,pre,code,button,.text-base){line-height:1.4}\n      html[data-agy-compact] [data-testid=\"cascade-system-message-toolbar\"] :is(p,ul,ol){margin-block:.35em}\n      html[data-agy-compact] [data-testid=\"user-input-step\"],html[data-agy-compact] [data-testid=\"user-input-step\"] .text-base{line-height:1.4}\n      /* Native markdown is a flex column. Keep one source of block spacing,\n         including the host's important heading and divider margins. */\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root]{line-height:1.4;gap:0}\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] :is(p,ul,ol,blockquote){margin-block:0}\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] > :not(style) + :not(style){margin-block-start:8px}\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] :is(h1,h2,h3,h4,h5,h6){line-height:1.4}\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] li{margin-block:2px}\n      html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] :is(li,blockquote) > :not(style) + :not(style){margin-block-start:6px}\n      /* Important native utilities live in a cascade layer. An earlier host\n         layer is required to override them, regardless of specificity. */\n      @layer theme {\n        html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] :is(h1,h2,h3,h4,h5,h6){margin-block:12px 0!important}\n        html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] blockquote > :first-child{margin-block-start:0!important}\n        html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] hr{margin-block:12px!important}\n        html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] hr + :not(style){margin-block-start:0!important}\n        html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] > :first-child,html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] > style + :not(style){margin-block-start:0!important}\n        html[data-agy-compact] [data-testid=\"agent-response\"] [data-markdown-root] > :last-child{margin-block-end:0!important}\n      }\n      html[data-agy-compact] [data-testid=\"user-input-step\"]{padding-top:.75rem}\n      html[data-agy-compact] [data-agy-powertools-root=\"completion\"]{margin-block:.125rem}\n      [data-markdown-root] del[data-agy-single-tilde=\"1\"]{text-decoration:none!important}\n      [data-markdown-root] del[data-agy-single-tilde=\"1\"]::before,[data-markdown-root] del[data-agy-single-tilde=\"1\"]::after{content:\"~\"}\n      [data-testid=\"user-input-step\"][data-agy-editing-target]{align-items:stretch!important}\n      [data-testid=\"user-input-step\"][data-agy-editing-target] > :not([data-agy-editor-slot]){display:none!important}\n      [data-agy-editor-slot]{width:100%}\n      [data-testid=\"user-message-content\"][data-agy-expanded]{max-height:none!important;-webkit-mask-image:none!important;mask-image:none!important}\n      [data-agy-powertools-root=\"user-fold\"]:empty{display:none}\n      .agy-goal-bar{margin:0 2px 7px;padding:7px 10px 7px 14px;border-radius:14px;border:0.5px solid var(--border);background:var(--card,var(--background));box-shadow:0 1px 2px rgba(0,0,0,.04);display:flex;align-items:center;gap:8px;font-size:12.5px;line-height:1.35;color:var(--foreground);min-width:0;overflow:hidden;transition:border-color 140ms ease,background-color 140ms ease;animation:agy-soft-in 140ms ease-out both}\n      .agy-goal-bar:not(.agy-goal-deck):hover{border-color:color-mix(in srgb,var(--foreground) 18%,var(--border));background:color-mix(in srgb,var(--secondary) 32%,var(--card,var(--background)))}\n      .agy-goal-bar:not(.agy-goal-deck) > *{white-space:nowrap}\n      .agy-goal-bar[data-paused=true]:not(.agy-goal-deck){border-color:color-mix(in srgb,var(--warning,#f59e0b) 34%,var(--border))}\n      .agy-goal-status-pill{display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;font-size:11.5px;font-weight:600;color:var(--muted-foreground);flex-shrink:0}\n      .agy-goal-status-pill[data-paused=true]{color:color-mix(in srgb,var(--warning,#f59e0b) 88%,var(--foreground))}\n      .agy-goal-sep{width:1px;height:12px;background:var(--border);opacity:.85;flex-shrink:0}\n      .agy-goal-pulse-dot{width:6px;height:6px;border-radius:9999px;background:var(--success,#34c759);box-shadow:0 0 0 3px color-mix(in srgb,var(--success,#34c759) 16%,transparent);flex-shrink:0}\n      .agy-goal-pulse-dot[data-paused=true]{background:var(--warning,#ff9500);box-shadow:none}\n      .agy-goal-meta-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;font-size:11px;background:color-mix(in srgb,var(--secondary) 64%,transparent);border:0;color:var(--muted-foreground);min-width:0;overflow:hidden;white-space:nowrap}\n      .agy-goal-timer{font-size:11.5px;color:var(--muted-foreground);flex-shrink:99;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}\n      .agy-goal-btn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);cursor:pointer;transition:background 120ms ease,color 120ms ease;flex-shrink:0}\n      .agy-goal-btn:hover,.agy-goal-btn:focus-visible{background:var(--secondary);color:var(--foreground);outline:none}\n      .agy-goal-resume-btn{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 10px;border-radius:999px;border:0;background:color-mix(in srgb,var(--warning,#ff9500) 14%,transparent);color:color-mix(in srgb,var(--warning,#ff9500) 88%,var(--foreground));font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;transition:background 120ms ease;flex-shrink:0}\n      .agy-goal-resume-btn:hover,.agy-goal-resume-btn:focus-visible{background:color-mix(in srgb,var(--warning,#ff9500) 22%,transparent);outline:none}\n      .agy-goal-bar.agy-goal-deck{margin:0 2px 8px;padding:0;border-radius:20px;border:0.5px solid var(--border);background:var(--card,var(--background));box-shadow:0 14px 36px rgba(0,0,0,.14);display:flex;flex-direction:column;align-items:stretch;gap:0;max-height:min(500px,64vh);overflow:hidden}\n      .agy-goal-deck-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid color-mix(in srgb,var(--border) 68%,transparent);background:transparent;flex-shrink:0;white-space:nowrap}\n      .agy-goal-deck-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:12px 14px;display:flex;flex-direction:column;gap:12px;scrollbar-width:thin}\n      .agy-goal-deck-body > *{flex-shrink:0}\n      .agy-goal-field-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;font-weight:500;color:var(--muted-foreground);margin-bottom:6px;white-space:nowrap}\n      .agy-goal-textarea-wrap{border-radius:10px;border:1px solid var(--border);background:color-mix(in srgb,var(--secondary) 32%,var(--background));overflow:hidden;transition:border-color 140ms ease,background-color 140ms ease,box-shadow 140ms ease}\n      .agy-goal-textarea-wrap:focus-within{border-color:color-mix(in srgb,var(--foreground) 32%,var(--border));background:var(--background);box-shadow:0 0 0 2px color-mix(in srgb,var(--foreground) 6%,transparent)}\n      .agy-goal-textarea,.agy-goal-textarea:focus,.agy-goal-textarea:focus-visible{display:block;width:100%;min-height:76px;max-height:150px;padding:10px 12px;border:0!important;outline:none!important;box-shadow:none!important;-webkit-appearance:none;resize:none;background:transparent;color:var(--foreground);font:inherit;font-size:12.5px;line-height:1.55;box-sizing:border-box}\n      .agy-goal-checklist-box{border-radius:10px;border:1px solid var(--border);background:color-mix(in srgb,var(--secondary) 28%,var(--background));padding:8px 11px;display:flex;flex-direction:column;gap:5px}\n      .agy-goal-check-row{display:flex;align-items:center;gap:7px;min-width:0;padding:2px 0;font-size:12px;color:var(--foreground)}\n      .agy-goal-check-row[data-done=true] .agy-goal-check-text{color:var(--muted-foreground);text-decoration:line-through}\n      .agy-goal-checkbox{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;padding:0;border-radius:4px;border:1px solid color-mix(in srgb,var(--muted-foreground) 48%,var(--border));background:var(--background);color:transparent;cursor:pointer;font-size:10px;font-weight:700;line-height:1;flex-shrink:0;transition:all 110ms ease}\n      .agy-goal-checkbox[data-checked=true]{background:color-mix(in srgb,var(--success,#10b981) 16%,var(--background));border-color:var(--success,#10b981);color:var(--success,#10b981)}\n      .agy-goal-check-del{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--muted-foreground);opacity:.6;cursor:pointer;flex-shrink:0}\n      .agy-goal-check-del:hover{opacity:1;background:var(--secondary);color:var(--error,#ef4444)}\n      .agy-goal-check-add{display:flex;align-items:center;gap:6px}\n      .agy-goal-check-row + .agy-goal-check-add{padding-top:5px;margin-top:2px;border-top:1px dashed color-mix(in srgb,var(--border) 75%,transparent)}\n      .agy-goal-check-input,.agy-goal-check-input:focus,.agy-goal-check-input:focus-visible{flex:1;min-width:0;border:0!important;outline:none!important;box-shadow:none!important;background:transparent;color:var(--foreground);font:inherit;font-size:12px;padding:3px 2px}\n      .agy-goal-check-input:focus-visible{outline:2px solid var(--primary,currentColor)!important;outline-offset:1px;border-radius:3px}\n      .agy-goal-chips{display:flex;flex-wrap:wrap;gap:6px}\n      .agy-goal-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 10px;border-radius:8px;border:1px solid var(--border);background:transparent;color:var(--muted-foreground);font:inherit;font-size:11.5px;line-height:1.3;white-space:nowrap;flex-shrink:0;cursor:pointer;transition:background-color 110ms ease,border-color 110ms ease,color 110ms ease}\n      .agy-goal-chip:hover,.agy-goal-chip:focus-visible{background:var(--secondary);color:var(--foreground);outline:none}\n      .agy-goal-chip[aria-pressed=\"true\"]{background:color-mix(in srgb,var(--foreground) 8%,var(--background));border-color:color-mix(in srgb,var(--foreground) 24%,var(--border));color:var(--foreground);font-weight:500}\n      .agy-goal-deck-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:9px 14px;border-top:1px solid color-mix(in srgb,var(--border) 68%,transparent);background:transparent;flex-shrink:0}\n      .agy-goal-danger-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:var(--muted-foreground);font:inherit;font-size:12px;font-weight:500;white-space:nowrap;flex-shrink:0;cursor:pointer;transition:background-color 110ms ease,color 110ms ease}\n      .agy-goal-danger-btn:hover,.agy-goal-danger-btn:focus-visible{background:color-mix(in srgb,var(--error,#ef4444) 10%,transparent);color:var(--error,#ef4444);outline:none}\n      .agy-goal-action-btn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--border);background:transparent;color:var(--foreground);font:inherit;font-size:12px;font-weight:500;white-space:nowrap;flex-shrink:0;cursor:pointer;transition:background-color 110ms ease}\n      .agy-goal-action-btn:hover:not(:disabled),.agy-goal-action-btn:focus-visible:not(:disabled){background:var(--secondary);outline:none}\n      .agy-goal-action-btn:disabled{opacity:.42;cursor:default}\n      .agy-goal-save-btn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 12px;border-radius:8px;border:0;background:var(--foreground);color:var(--background);font:inherit;font-size:12px;font-weight:500;white-space:nowrap;flex-shrink:0;cursor:pointer;transition:opacity 110ms ease}\n      .agy-goal-save-btn:hover:not(:disabled),.agy-goal-save-btn:focus-visible:not(:disabled){opacity:.88;outline:none}\n      .agy-goal-save-btn:disabled{background:var(--secondary);color:var(--muted-foreground);opacity:.72;cursor:default}\n      html[data-agy-inline-images] .surface-composer-card .border-b.border-border:has(> [data-agy-inline-media-anchor=\"empty\"]):not(:has(> :not([data-agy-inline-media-anchor]))){display:none!important}\n      html[data-agy-inline-images] [data-testid=\"user-message-media-scroll\"]:has([data-agy-inline-media-empty]){display:none!important}\n      .agy-inline-img-chip{display:inline-flex;align-items:center;gap:4px;vertical-align:-0.2em;margin:0 2px;padding:1px 6px 1px 2px;height:21px;border-radius:5px;border:1px solid color-mix(in srgb,var(--border) 92%,transparent);background:var(--card,var(--secondary));color:var(--foreground);font-size:12px;font-weight:450;line-height:1.25;cursor:pointer;user-select:none;transition:border-color 120ms ease,background 120ms ease}\n      .agy-inline-img-chip:hover{border-color:color-mix(in srgb,var(--foreground) 32%,var(--border));background:var(--secondary,var(--muted))}\n      .agy-inline-img-thumb{width:15px;height:15px;border-radius:3px;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;background:var(--muted);color:var(--muted-foreground)}\n      .agy-inline-img-thumb-img{width:100%;height:100%;object-fit:cover;display:block}\n      .agy-inline-img-label{white-space:nowrap;font-variant-numeric:tabular-nums}\n      .agy-inline-img-hover{position:fixed;z-index:2147483000;pointer-events:none;padding:4px;border-radius:8px;border:1px solid var(--border);background:var(--popover,var(--card));box-shadow:0 10px 28px rgba(0,0,0,.22);max-width:256px}\n      .agy-inline-img-hover-img{display:block;max-width:240px;max-height:180px;width:auto;height:auto;object-fit:contain;border-radius:5px;background:var(--muted)}\n      .agy-inline-img-hover-caption{display:flex;align-items:center;gap:6px;padding:4px 2px 1px;font-size:11px;line-height:1.3;color:var(--muted-foreground);max-width:240px}\n      .agy-inline-img-hover-num{font-weight:600;color:var(--foreground);flex-shrink:0}\n      .agy-inline-img-hover-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n      .agy-inline-img-lightbox{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:24px}\n      .agy-inline-img-lightbox-inner{display:flex;flex-direction:column;align-items:center;gap:10px;max-width:92vw;max-height:92vh}\n      .agy-inline-img-lightbox-bar{display:flex;align-items:center;justify-content:space-between;gap:16px;width:100%;color:#fff;font-size:13px}\n      .agy-inline-img-lightbox-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.92}\n      .agy-inline-img-lightbox-close{border:0;background:rgba(255,255,255,.14);color:#fff;width:28px;height:28px;border-radius:999px;font-size:18px;line-height:1;cursor:pointer}\n      .agy-inline-img-lightbox-close:hover{background:rgba(255,255,255,.26)}\n      .agy-inline-img-lightbox-img{max-width:88vw;max-height:78vh;object-fit:contain;border-radius:8px;box-shadow:0 16px 48px rgba(0,0,0,.45)}\n      .agy-inline-img-lightbox-nav{display:flex;align-items:center;gap:12px;color:#fff;font-size:12px}\n      .agy-inline-img-lightbox-btn{border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;padding:4px 10px;border-radius:6px;cursor:pointer}\n      .agy-inline-img-lightbox-btn:hover{background:rgba(255,255,255,.24)}\n";
  const viewSelector = '[data-testid="conversation-view"]';
  const navigatorSelector = '[data-testid="conversation-navigator"]';
  const hiddenSelector = '.hidden, .invisible, [hidden], [aria-hidden="true"]';
  // Only simple, validated anchors enter the stylesheet. More complex rules
  // still participate in the adapter's fault-isolated DOM queries on sync.
  function outlineSelector(dom, key, fallback) {
    const selectors = (dom?.selectors?.(key) || []).filter(s =>
      typeof s === 'string' && /^(?:[.#][A-Za-z_][\w-]*|\[data-[\w-]+="[\w-]+"\])$/.test(s));
    return ':is(' + [...new Set([fallback, ...selectors])].join(',') + ')';
  }

  let current = null;

  function createUi(env) {
    const R = env.R;
    const h = env.h;
    const document = env.document;
    const adapter = env.adapter;
    const request = env.request;
    const t = env.t;
    const uiText = env.uiText;
    const isMac = env.isMac;
    const notify = env.notify;
    const mount = env.mount;
    const emit = env.emit;
    const useRevision = env.useRevision;
    const currentId = env.currentId;
    const stateForConversation = env.stateForConversation;
    const isExecActive = env.isExecActive;
    const changeSettings = env.change;
    const branchAndNavigate = env.branchAndNavigate;
    const copyConversationMarkdown = env.copyConversationMarkdown;
    const renderRoot = env.renderRoot;
    // Property reads always see the latest settings, like the core options object did.
    const options = new Proxy({}, { get: (_target, key) => env.options()?.[key] });

    let disposed = false;
    let editingGoalConversationId = '';
    const goalOverrides = new Map();
    const goalKeys = new WeakMap();
    const ac = new AbortController();
    const offHooks = [];

    const viewAnchor = outlineSelector(adapter.dom, 'conversationView', viewSelector);
    const navAnchor = outlineSelector(adapter.dom, 'conversationNavigator', navigatorSelector);
    const visibleNavigator = navAnchor + ':not(.invisible, .invisible *, .hidden, .hidden *, [hidden], [hidden] *, [aria-hidden="true"], [aria-hidden="true"] *)';
    const outlineStyle = `
      html[data-agy-keep-outline] ${viewAnchor}:has(${visibleNavigator})
        > [data-agy-powertools-root="outline"] { display: none !important; }
    `;
    const styleEl = document.createElement('style');
    styleEl.dataset.agyChatFlowUiStyle = '';
    styleEl.textContent = STYLE_TEXT + outlineStyle;
    document.head?.append?.(styleEl);

    const prefetch = id => { try { env.prefetch?.(id); } catch {} };
    // Routed to the core conversation panel sync, so the host fetches conversation state for this plugin.

    let overviewSnapshot=null, overviewNavigation=null, pendingAuxCarryTimer=null, mountedConversationId='';
    const auxRouteKey = (pathname = location.pathname, search = location.search) => {
      const id = extractConversationIdFromPath(pathname);
      if (id) return id;
      if (pathname === '/' || pathname === '') {
        let proj = '';
        try {
          if (typeof search === 'string') proj = new URLSearchParams(search).get('project') || '';
          else if (search && typeof search === 'object' && typeof search.project === 'string') proj = search.project;
        } catch {}
        return `__home__:${proj}`;
      }
      return '';
    };
    const isHomeRouteKey = key => typeof key === 'string' && key.startsWith('__home__:');
    const isAuxPaneOpenNow = () => Boolean(
      document.querySelector('[data-side-panel-open="true"],[data-aux-pane-open="true"],[data-testid="toggle-aux-sidebar"][aria-expanded="true"]')
      || adapter.overview?.()?.isPanelVisible
    );
    const isMaxSidecarVisibleOnly = () => Boolean(
      document.querySelector('[data-agy-max-aux-host][data-visible="true"],[data-testid="sidecar-iframe-slot"][data-sidecar-id="agy-max/inspector"][data-visible="true"],[data-testid="sidecar-iframe-slot"][data-sidecar-id="inspector"][data-visible="true"]')
      && !document.querySelector('[data-testid="overview-panel"]')
      && !adapter.overview?.()?.isPanelVisible
    );
    const isOverviewCarryOpenNow = () => isAuxPaneOpenNow() && !isMaxSidecarVisibleOnly();
    const rememberOverview = event => {
      if(!options.enabled)return;
      const link=event.target.closest?.('a[href^="/c/"]');
      const nextId=extractConversationIdFromPath(link?.getAttribute?.('href'));
      if(nextId&&event.type==='pointerdown')prefetch(nextId);
      if(!options.keepOverviewOpen)return;
      const curKey=auxRouteKey();
      if(!curKey)return;
      const newChatTrigger=link?null:event.target.closest?.('[data-testid*="new-conversation"],a[href="/"],a[href^="/?"]');
      if(newChatTrigger){
        overviewNavigation=null;
        clearTimeout(pendingAuxCarryTimer);
        pendingAuxCarryTimer=null;
        return;
      }
      if(!link)return;
      if(nextId&&nextId!==curKey&&overviewNavigation?.id!==nextId){
        overviewNavigation={id:nextId,open:isOverviewCarryOpenNow(),at:Date.now()};
      }
    };
    document.addEventListener('pointerdown',rememberOverview,{capture:true,signal:ac.signal});
    document.addEventListener('click',rememberOverview,{capture:true,signal:ac.signal});
    let resumeEditTimer = null, resumeEditTargetId = '';
    const clearResumeEditTimer = () => { if (resumeEditTimer) { clearTimeout(resumeEditTimer); resumeEditTimer = null; } resumeEditTargetId = ''; };
    const stopOverviewNavigation=adapter.router?.()?.subscribe?.('onBeforeNavigate',event=>{
      clearResumeEditTimer();
      if(adapter.pendingEdit)adapter.suspendEdit?.();
      const nextLoc=event.toLocation;
      const id=extractConversationIdFromPath(nextLoc?.pathname);
      if(id)prefetch(id);
      if(!options.enabled||!options.keepOverviewOpen)return;
      const nextKey=auxRouteKey(nextLoc?.pathname??'',typeof nextLoc?.searchStr==='string'?nextLoc.searchStr:nextLoc?.search);
      if(isHomeRouteKey(nextKey)){
        overviewNavigation=null;
        clearTimeout(pendingAuxCarryTimer);
        pendingAuxCarryTimer=null;
        return;
      }
      const curKey=auxRouteKey();
      if(nextKey&&curKey&&nextKey!==curKey&&!(overviewNavigation?.id===nextKey&&Date.now()-overviewNavigation.at<5000)){
        overviewNavigation={id:nextKey,open:isOverviewCarryOpenNow(),at:Date.now()};
      }
    });
    let lastOverviewPinKey = '', lastOverviewPinAt = 0, overviewPinResizeTimer = null, lastOverviewPinResizeAt = 0, userClosedOverviewId = '';
    const clearOverviewPinResizeTimer = () => {
      if (overviewPinResizeTimer) { clearTimeout(overviewPinResizeTimer); overviewPinResizeTimer = null; }
    };
    document.addEventListener?.('click', e => {
      const toggleBtn = e?.target?.closest?.('[data-testid="toggle-overview-panel"],[data-testid="toggle-aux-sidebar"]');
      if (!toggleBtn) return;
      const ov = adapter.overview?.();
      const cid = ov?.cascadeId || currentId() || '';
      if (!cid) return;
      if (ov?.isPanelVisible || isAuxPaneOpenNow()) userClosedOverviewId = cid;
      else if (userClosedOverviewId === cid) userClosedOverviewId = '';
    }, { capture: true, signal: ac.signal });
    function syncOverviewPin(ovArg) {
      if (disposed || !options.enabled || !options.pinOverview) {
        lastOverviewPinKey = '';
        lastOverviewPinAt = 0;
        userClosedOverviewId = '';
        clearOverviewPinResizeTimer();
        return false;
      }
      const ov = ovArg || adapter.overview?.();
      if (!ov || !ov.cascadeId || ov.hostMounted === false || ov.presentation === 'dropdown' || ov.breakpoint !== 'small' || typeof ov.setBreakpoint !== 'function') {
        return false;
      }
      if (userClosedOverviewId && userClosedOverviewId === ov.cascadeId) return false;
      const now = Date.now();
      const pinKey = `${ov.cascadeId || ''}|${ov.breakpoint}`;
      if (pinKey === lastOverviewPinKey && now - lastOverviewPinAt < 60) return false;
      lastOverviewPinKey = pinKey;
      lastOverviewPinAt = now;
      try {
        ov.setBreakpoint('medium', ov.cascadeId);
        if (ov.overlayOpen === true && typeof ov.setOverlayOpen === 'function') {
          ov.setOverlayOpen(false);
        }
        return true;
      } catch {
        return false;
      }
    }
    const onOverviewPinResize = () => {
      if (disposed || !options.enabled || !options.pinOverview) return;
      const now = Date.now();
      if (now - lastOverviewPinResizeAt >= 80) {
        lastOverviewPinResizeAt = now;
        syncOverviewPin();
      }
      clearOverviewPinResizeTimer();
      overviewPinResizeTimer = setTimeout(() => {
        overviewPinResizeTimer = null;
        if (disposed || !options.enabled || !options.pinOverview) return;
        lastOverviewPinResizeAt = Date.now();
        syncOverviewPin();
      }, 140);
    };
    const overviewPinResizeTarget = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
      ? window
      : (typeof globalThis.addEventListener === 'function' ? globalThis : null);
    if (overviewPinResizeTarget) {
      overviewPinResizeTarget.addEventListener('resize', onOverviewPinResize, { passive: true, signal: ac.signal });
    }
    function followOverview(){
      const key=auxRouteKey();
      const id=currentId(),panel=adapter.overview?.();
      if(!key){syncOverviewPin(panel);return;}
      const legacyReady=Boolean(id&&panel?.cascadeId===id);
      const openNow=legacyReady?Boolean(panel.isPanelVisible):isAuxPaneOpenNow();
      const carryableOpen=legacyReady?Boolean(panel.isPanelVisible):isOverviewCarryOpenNow();
      if(isHomeRouteKey(key)){
        clearTimeout(pendingAuxCarryTimer);
        pendingAuxCarryTimer=null;
        overviewNavigation=null;
        overviewSnapshot={id:key,open:carryableOpen};
        syncOverviewPin(panel);
        return;
      }
      if(!options.enabled||!options.keepOverviewOpen){overviewNavigation=null;overviewSnapshot={id:key,open:carryableOpen};syncOverviewPin(panel);return;}
      let carriedOpen=false;
      if((overviewNavigation?.id===key||overviewSnapshot&&overviewSnapshot.id!==key)&&options.keepOverviewOpen){
        const carry=overviewNavigation?.id===key&&Date.now()-overviewNavigation.at<5000?overviewNavigation.open:overviewSnapshot?.open;
        overviewNavigation=null;
        if(carry&&!openNow){
          carriedOpen=true;
          if(legacyReady){
            if(panel.presentation==='dropdown')panel.setDropdownOpen(true);
            else if(panel.breakpoint==='small'){
              if(options.pinOverview&&typeof panel.setBreakpoint==='function'){
                if(panel.isOpen===false){
                  panel.setBreakpoint('medium',panel.cascadeId);
                  panel.togglePanel?.();
                }else{
                  syncOverviewPin(panel);
                }
              }else{
                panel.setOverlayOpen(true);
              }
            }
            else panel.togglePanel();
          }else{
            clearTimeout(pendingAuxCarryTimer);
            pendingAuxCarryTimer=setTimeout(()=>{
              pendingAuxCarryTimer=null;
              if(disposed||!options.enabled||!options.keepOverviewOpen)return;
              if(!isHomeRouteKey(key)&&auxRouteKey()===key&&!isAuxPaneOpenNow()){
                adapter.toggleAuxPane?.();
              }
            },0);
          }
        }
      }
      syncOverviewPin(panel);
      overviewSnapshot={id:key,open:carriedOpen?true:carryableOpen||Boolean(legacyReady&&options.pinOverview&&panel.isOpen!==false&&panel.hasContent!==false&&panel.presentation!=='dropdown')};
    }

    function OverviewPinButton() {
      useRevision();
      if (!options.enabled) return null;
      const pinned = Boolean(options.pinOverview);
      const label = pinned
        ? uiText('取消固定概览面板', 'Unpin Overview panel')
        : uiText('固定概览面板（窄窗口不自动隐藏）', 'Pin Overview in narrow windows');
      return h('button', {
        type: 'button',
        className: 'agy-overview-pin-btn',
        'data-testid': 'agy-overview-pin-btn',
        'aria-pressed': pinned,
        'aria-label': label,
        title: label,
        style: pinned
          ? { color: 'var(--foreground)', background: 'transparent', opacity: 0.85 }
          : { color: 'var(--muted-foreground)', background: 'transparent', opacity: 0.55 },
        onClick: e => {
          e?.stopPropagation?.();
          void changeSettings({ pinOverview: !options.pinOverview });
        }
      }, h('svg', {
        viewBox: '0 0 24 24',
        fill: pinned ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: pinned ? 1.2 : 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        style: { transform: pinned ? 'rotate(0deg)' : 'rotate(35deg)' },
        'aria-hidden': true
      },
      h('path', { d: 'M12 17v5' }),
      h('path', { d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' })));
    }

    function GoalTargetIcon({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'shrink-0', 'aria-hidden': true },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('circle', { cx: 12, cy: 12, r: 5 }),
        h('circle', { cx: 12, cy: 12, r: 1.5, fill: 'currentColor', stroke: 'none' }));
    }

    // Goals keep the "[Pasted text #N +L lines]" refs the model sees in the sent message; people see them as words.
    const goalDisplayText = text => String(text || '').replace(/\[Pasted text #(\d+)(?: \+(\d+) lines)?\]/g, (ref, n, lines) => uiText(`【粘贴的文本 #${n}${lines ? ` · ${lines} 行` : ''}】`, ref));
    const goalStoredText = text => text.replace(new RegExp(`【${uiText('粘贴的文本', 'Pasted text')} #(\\d+)(?: · (\\d+) 行)?】`, 'g'), (_, n, lines) => `[Pasted text #${n}${lines ? ` +${lines} lines` : ''}]`);

    function effectiveGoalFor(conversationId) {
      if (!conversationId || !options.enabled || !options.goalBar) return null;
      const local = goalOverrides.get(conversationId);
      const fromState = stateForConversation(conversationId)?.goal || null;
      const resolved = local || fromState;
      if (!resolved || resolved.status === 'cleared') return null;
      return resolved;
    }

    function syncGoalToAdapter(conversationId, goal) {
      if (!conversationId) return;
      adapter.setConversationGoal?.(conversationId, goal || null);
    }

    async function saveConversationGoal(conversationId, text, { checklist, guardrails, sourceStepIndex = -1, sourceStartedAtMs = null, startedAtMs = null, replace = false } = {}) {
      if (!conversationId) return null;
      const currentData = stateForConversation(conversationId);
      const execution = adapter.executionState?.(conversationId);
      const lastStepIdx = Math.max(currentData?.turns?.at(-1)?.stepIndexEnd ?? -1, execution?.lastStepIndex ?? -1, execution?.turnStartStepIndex ?? -1);
      const res = await request('goal.save', {
        conversationId,
        text,
        ...(checklist !== undefined ? { checklist } : {}),
        ...(guardrails !== undefined ? { guardrails } : {}),
        sourceStepIndex,
        ...(Number.isFinite(sourceStartedAtMs) && sourceStartedAtMs > 0 ? { sourceStartedAtMs } : {}),
        currentStepIndex: lastStepIdx,
        startedAtMs,
        ...(replace ? { replace: true } : {})
      });
      if (res?.goal) {
        goalOverrides.set(conversationId, res.goal);
        syncGoalToAdapter(conversationId, res.goal);
        mount(); emit();
      }
      return res?.goal || null;
    }

    const goalAutoPausing = new Set();
    const goalResuming = new Set();
    let lastAutoPauseRefreshKey = '';
    async function updateConversationGoalStatus(conversationId, nextStatus) {
      const current = effectiveGoalFor(conversationId);
      if (!conversationId) return null;
      if (nextStatus === 'active' && goalResuming.has(conversationId)) return current;
      const wasPaused = current?.status === 'paused';
      const currentData = stateForConversation(conversationId);
      const exec = adapter.executionState?.(conversationId);
      const txGoal = currentData?.transcriptGoal;
      const hadNative = Boolean(txGoal && !txGoal.markerOnly && txGoal.status === 'active');
      if ((nextStatus === 'paused' || nextStatus === 'cleared') && conversationId === currentId() && isExecActive(exec)) {
        await adapter.cancelInvocation?.(conversationId);
      }
      const lastTurn = currentData?.turns?.at(-1);
      // Trust live execution status when known (e.g. IDLE=1) so stale polled turn status='running' doesn't block Resume.
      const execKnown = Boolean(exec && Number.isInteger(exec.status) && exec.status > 0);
      const turnActive = isExecActive(exec) || (!execKnown && (lastTurn?.status === 'running' || lastTurn?.status === 'canceling'));
      const activeTurnStart = exec?.userTurnStartStepIndex ?? exec?.turnStartStepIndex ?? lastTurn?.stepIndexStart ?? -1;
      const currentStepIndex = turnActive
        ? (activeTurnStart >= 0 ? activeTurnStart - 1 : -1)
        : Math.max(lastTurn?.stepIndexEnd ?? -1, exec?.lastStepIndex ?? -1, exec?.turnStartStepIndex ?? -1, current?.stepIndex ?? -1);
      const sourceStepIndex = current?.stepIndex ?? (!txGoal?.markerOnly ? txGoal?.stepIndex : -1) ?? -1;
      const sourceStartedAtMs = Number.isFinite(current?.sourceStartedAtMs)
        ? current.sourceStartedAtMs
        : (!txGoal?.markerOnly && Number.isFinite(txGoal?.startedAtMs) ? txGoal.startedAtMs : null);
      const fromNative = current ? (!current.custom && hadNative) : hadNative;
      const res = await request('goal.setStatus', {
        conversationId,
        status: nextStatus,
        text: current?.text || '',
        sourceStepIndex,
        ...(Number.isFinite(sourceStartedAtMs) && sourceStartedAtMs > 0 ? { sourceStartedAtMs } : {}),
        fromNative,
        currentStepIndex,
        startedAtMs: current?.startedAtMs || Date.now(),
        hadNativeGoal: hadNative
      });
      if (nextStatus === 'cleared') {
        goalOverrides.set(conversationId, res?.goal || { status: 'cleared', clearedNative: hadNative, text: '' });
        if (editingGoalConversationId === conversationId) editingGoalConversationId = '';
      } else if (res?.goal) {
        goalOverrides.set(conversationId, res.goal);
        if (nextStatus === 'active' && wasPaused && editingGoalConversationId === conversationId) {
          editingGoalConversationId = '';
        }
      }
      syncGoalToAdapter(conversationId, res?.goal || null);
      mount(); emit();
      if (nextStatus === 'active' && wasPaused && conversationId === currentId() && !turnActive && typeof adapter.resumeGoalInvocation === 'function') {
        goalResuming.add(conversationId);
        try {
          const sent = await adapter.resumeGoalInvocation(conversationId, uiText('继续推进当前目标', 'Continue working on the active goal'));
          if (sent === false) {
            throw new Error(uiText('未能发送续跑消息，请手动发送消息继续', 'Could not dispatch continuation message'));
          }
        } catch (error) {
          const pausedBack = await request('goal.setStatus', {
            conversationId,
            status: 'paused',
            text: res?.goal?.text || current?.text || '',
            sourceStepIndex,
            ...(Number.isFinite(sourceStartedAtMs) && sourceStartedAtMs > 0 ? { sourceStartedAtMs } : {}),
            fromNative,
            currentStepIndex,
            startedAtMs: res?.goal?.startedAtMs || current?.startedAtMs || Date.now(),
            hadNativeGoal: hadNative
          }).catch(() => null);
          if (pausedBack?.goal) {
            goalOverrides.set(conversationId, pausedBack.goal);
            syncGoalToAdapter(conversationId, pausedBack.goal);
            mount(); emit();
          }
          notify?.({ title: uiText('恢复目标执行失败', 'Failed to resume goal'), message: error?.message || String(error), tag: 'agy-goal-error' });
        } finally {
          goalResuming.delete(conversationId);
        }
      }
      return res?.goal || null;
    }

    function formatGoalElapsed(goal, nowMs) {
      if (!goal) return '0s';
      const rawMs = goal.status === 'paused' && Number.isFinite(goal.pausedElapsedMs)
        ? goal.pausedElapsedMs
        : Math.max(0, nowMs - (Number(goal.startedAtMs) || nowMs));
      const sec = Math.max(0, Math.floor(rawMs / 1000));
      if (sec < 60) return `${sec}s`;
      const min = Math.floor(sec / 60), rem = sec % 60;
      if (min < 60) return `${min}m ${rem}s`;
      const hr = Math.floor(min / 60), remMin = min % 60;
      return `${hr}h ${remMin}m`;
    }

    const GOAL_GUARDRAIL_OPTIONS = [
      { id: 'run_tests', zh: '完成前跑通测试', en: 'Pass tests before done' },
      { id: 'minimal_diff', zh: '最小必要改动', en: 'Minimal surgical diff' },
      { id: 'no_new_deps', zh: '严禁新增外部依赖', en: 'No new dependencies' },
      { id: 'final_summary', zh: '完成后附变更摘要', en: 'Summarize changes' }
    ];

    function GoalUndoSvg() {
      return h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.1, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M9 14L4 9l5-5' }),
        h('path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11' }));
    }

    function GoalCollapseSvg() {
      return h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('polyline', { points: '6 9 12 15 18 9' }));
    }

    function GoalPauseSvg() {
      return h('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true },
        h('rect', { x: 6, y: 5, width: 4, height: 14, rx: 1.2 }),
        h('rect', { x: 14, y: 5, width: 4, height: 14, rx: 1.2 }));
    }

    function GoalPlaySvg() {
      return h('svg', { width: 11, height: 11, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true },
        h('path', { d: 'M7 5.5v13l11-6.5-11-6.5Z' }));
    }

    function GoalEditSvg() {
      return h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.1, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M12 20h9' }),
        h('path', { d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' }));
    }

    function GoalInlineDeck({ conversationId, goal, now, onClose }) {
      const areaRef = R.useRef(null);
      const isPaused = goal?.status === 'paused';
      const baseChecklist = Array.isArray(goal?.checklist) ? goal.checklist : [];
      const baseGuardrails = Array.isArray(goal?.guardrails) ? goal.guardrails : [];
      const [draft, setDraft] = R.useState(() => goalDisplayText(goal?.text));
      const [checklist, setChecklist] = R.useState(() => baseChecklist.map(it => ({ ...it })));
      const [guardrails, setGuardrails] = R.useState(() => [...baseGuardrails]);
      const [newCheckText, setNewCheckText] = R.useState('');
      const [saving, setSaving] = R.useState(false);

      R.useEffect(() => {
        setDraft(goalDisplayText(goal?.text));
        setChecklist((Array.isArray(goal?.checklist) ? goal.checklist : []).map(it => ({ ...it })));
        setGuardrails([...(Array.isArray(goal?.guardrails) ? goal.guardrails : [])]);
        setNewCheckText('');
      }, [conversationId, goal?.updatedAtMs]);

      R.useEffect(() => {
        areaRef.current?.focus?.();
      }, [conversationId]);

      const pendingItemText = newCheckText.replace(/\s+/g, ' ').trim();
      const effectiveChecklist = pendingItemText
        ? [...checklist, { id: `chk-${Date.now()}`, text: pendingItemText, done: false }]
        : checklist;
      const sameChecks = effectiveChecklist.length === baseChecklist.length
        && effectiveChecklist.every((it, idx) => it.text === baseChecklist[idx]?.text && Boolean(it.done) === Boolean(baseChecklist[idx]?.done));
      const sameRails = guardrails.length === baseGuardrails.length && guardrails.every((id, idx) => id === baseGuardrails[idx]);
      const dirty = draft.trim() !== goalDisplayText(goal?.text).trim() || !sameChecks || !sameRails;
      const canSave = dirty && Boolean(draft.trim()) && !saving;

      const addCheckItem = () => {
        const clean = newCheckText.replace(/\s+/g, ' ').trim();
        if (!clean || checklist.length >= 20) return;
        setChecklist(prev => [...prev, { id: `chk-${Date.now()}-${prev.length + 1}`, text: clean.slice(0, 300), done: false }]);
        setNewCheckText('');
      };

      const toggleGuardrail = id => {
        setGuardrails(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
      };

      const revertDraft = () => {
        setDraft(goalDisplayText(goal?.text));
        setChecklist(baseChecklist.map(it => ({ ...it })));
        setGuardrails([...baseGuardrails]);
        setNewCheckText('');
      };

      const doSave = async () => {
        if (!canSave) return;
        setSaving(true);
        try {
          await saveConversationGoal(conversationId, goalStoredText(draft), {
            checklist: effectiveChecklist,
            guardrails,
            sourceStepIndex: goal.stepIndex ?? -1,
            sourceStartedAtMs: goal.sourceStartedAtMs ?? null,
            startedAtMs: goal.startedAtMs
          });
          setNewCheckText('');
          notify?.({ title: uiText('目标已更新', 'Goal updated'), message: draft.trim().slice(0, 80), tag: 'agy-goal-saved' });
          onClose();
        } catch (error) {
          notify?.({ title: uiText('保存目标失败', 'Failed to save goal'), message: error.message, tag: 'agy-goal-error' });
        } finally {
          setSaving(false);
        }
      };

      const doneCount = checklist.filter(it => it.done).length;
      const updatedDiffSec = goal.updatedAtMs ? Math.max(0, Math.floor((Date.now() - goal.updatedAtMs) / 1000)) : 0;
      const updatedText = updatedDiffSec < 60
        ? uiText('刚刚更新', 'Updated just now')
        : updatedDiffSec < 3600
          ? uiText(`${Math.floor(updatedDiffSec / 60)} 分钟前更新`, `Updated ${Math.floor(updatedDiffSec / 60)}m ago`)
          : `${uiText('更新于 ', 'Updated ')}${new Date(goal.updatedAtMs).toLocaleTimeString(options.language, { hour12: false })}`;

      return h('div', {
        className: 'agy-goal-bar agy-goal-deck',
        'data-testid': 'agy-goal-editor',
        'data-paused': isPaused ? 'true' : undefined,
        role: 'dialog',
        'aria-label': uiText('编辑目标', 'Edit goal'),
        onKeyDown: e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if ((e.metaKey || e.ctrlKey) && (e.code === 'KeyS' || String(e.key || '').toLowerCase() === 's' || e.key === 'Enter')) {
            e.preventDefault(); e.stopPropagation(); void doSave();
          }
        }
      },
        h('div', { className: 'agy-goal-deck-head' },
          h('div', { className: 'inline-flex items-center gap-2 min-w-0' },
            h('span', { className: 'agy-goal-pulse-dot', 'data-paused': isPaused ? 'true' : undefined }),
            h('span', { className: 'font-semibold text-foreground', style: { fontSize: 13 } }, uiText('编辑当前会话目标', 'Edit active goal')),
            h('span', { className: 'agy-goal-timer tabular-nums' }, `${isPaused ? uiText('已暂停 ', 'Paused ') : ''}${formatGoalElapsed(goal, now)}`)),
          h('div', { className: 'inline-flex items-center gap-1.5 shrink-0' },
            h('span', { className: 'text-muted-foreground hidden sm:inline', style: { fontSize: 11 } }, updatedText),
            dirty && h('button', {
              type: 'button',
              className: 'agy-goal-btn',
              disabled: saving,
              title: uiText('撤销未保存修改', 'Revert unsaved changes'),
              'aria-label': uiText('撤销未保存修改', 'Revert unsaved changes'),
              'data-testid': 'agy-goal-undo-btn',
              onClick: revertDraft
            }, h(GoalUndoSvg)),
            h('button', {
              type: 'button',
              className: 'agy-goal-btn',
              title: uiText('收起面板', 'Collapse editor'),
              'aria-label': uiText('收起面板', 'Collapse editor'),
              'data-testid': 'agy-goal-editor-close',
              onClick: onClose
            }, h(GoalCollapseSvg)))),

        h('div', { className: 'agy-goal-deck-body' },
          h('div', null,
            h('div', { className: 'agy-goal-field-head' },
              h('span', null, uiText('核心目标指令', 'Core objective')),
              h('span', { className: 'tabular-nums font-normal' }, `${draft.trim().length} / 8000`)),
            h('div', { className: 'agy-goal-textarea-wrap', 'data-paused': isPaused ? 'true' : undefined },
              h('textarea', {
                ref: areaRef,
                rows: 3,
                value: draft,
                onChange: e => setDraft(e.target.value),
                placeholder: uiText('输入当前会话需要持续达成的目标…', 'Describe the ongoing goal for this conversation…'),
                'aria-label': uiText('目标内容', 'Goal content'),
                'data-testid': 'agy-goal-textarea',
                className: 'agy-goal-textarea'
              }))),

          h('div', null,
            h('div', { className: 'agy-goal-field-head' },
              h('span', null, uiText('完成判据 Checklist（全部满足后结束目标）', 'Acceptance checklist (all required before done)')),
              checklist.length > 0 && h('span', { className: 'tabular-nums', style: { color: doneCount === checklist.length ? 'var(--success,#10b981)' : 'var(--muted-foreground)' } },
                uiText(`已完成 ${doneCount} / ${checklist.length}`, `${doneCount} / ${checklist.length} done`))),
            h('div', { className: 'agy-goal-checklist-box', 'data-testid': 'agy-goal-checklist' },
              checklist.map((item, idx) => h('div', { key: item.id || idx, className: 'agy-goal-check-row', 'data-done': item.done ? 'true' : undefined },
                h('button', {
                  type: 'button',
                  className: 'agy-goal-checkbox',
                  'data-checked': item.done ? 'true' : undefined,
                  'aria-label': item.text,
                  onClick: () => setChecklist(prev => prev.map((entry, i) => i === idx ? { ...entry, done: !entry.done } : entry))
                }, '✓'),
                h('span', {
                  className: 'agy-goal-check-text flex-1 min-w-0 truncate cursor-pointer',
                  title: item.text,
                  onClick: () => setChecklist(prev => prev.map((entry, i) => i === idx ? { ...entry, done: !entry.done } : entry))
                }, item.text),
                h('button', {
                  type: 'button',
                  className: 'agy-goal-check-del',
                  title: uiText('移除此项', 'Remove item'),
                  'aria-label': uiText('移除此项', 'Remove item'),
                  onClick: () => setChecklist(prev => prev.filter((_, i) => i !== idx))
                }, '×'))),
              h('div', { className: 'agy-goal-check-add' },
                h('span', { className: 'text-muted-foreground font-semibold', style: { fontSize: 13 } }, '+'),
                h('input', {
                  type: 'text',
                  value: newCheckText,
                  onChange: e => setNewCheckText(e.target.value),
                  onKeyDown: e => {
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault(); e.stopPropagation(); addCheckItem();
                    }
                  },
                  placeholder: uiText('添加一条完成验收条件，按回车加入…', 'Add an acceptance criterion and press Enter…'),
                  'data-testid': 'agy-goal-checklist-input',
                  className: 'agy-goal-check-input'
                }),
                newCheckText.trim() && h('button', {
                  type: 'button',
                  className: 'agy-goal-action-btn',
                  style: { padding: '2px 8px', fontSize: 11 },
                  onClick: addCheckItem
                }, uiText('添加', 'Add'))))),

          h('div', null,
            h('div', { className: 'agy-goal-field-head' },
              h('span', null, uiText('快捷执行护栏（点亮后自动写入 Goal 约束）', 'Execution guardrails (injected into Goal prompt)'))),
            h('div', { className: 'agy-goal-chips', 'data-testid': 'agy-goal-guardrails' },
              GOAL_GUARDRAIL_OPTIONS.map(opt => {
                const active = guardrails.includes(opt.id);
                return h('button', {
                  key: opt.id,
                  type: 'button',
                  className: 'agy-goal-chip',
                  'aria-pressed': active ? 'true' : 'false',
                  'data-guardrail-id': opt.id,
                  onClick: () => toggleGuardrail(opt.id)
                }, `${active ? '✓ ' : '+ '}${uiText(opt.zh, opt.en)}`);
              })))),

        h('div', { className: 'agy-goal-deck-foot' },
          h('button', {
            type: 'button',
            className: 'agy-goal-danger-btn',
            title: uiText('结束并移除目标', 'End and clear goal'),
            'aria-label': uiText('结束并移除目标', 'End and clear goal'),
            'data-testid': 'agy-goal-clear-btn',
            onClick: () => { void updateConversationGoalStatus(conversationId, 'cleared'); }
          }, uiText('结束目标', 'Clear goal')),
          h('div', { className: 'inline-flex items-center gap-1.5 shrink-0' },
            h('button', {
              type: 'button',
              className: 'agy-goal-action-btn',
              'data-testid': 'agy-goal-pause-btn',
              onClick: () => { void updateConversationGoalStatus(conversationId, isPaused ? 'active' : 'paused'); }
            }, isPaused ? h(GoalPlaySvg) : h(GoalPauseSvg), h('span', null, isPaused ? uiText('继续', 'Resume') : uiText('暂停', 'Pause'))),
            h('button', {
              type: 'button',
              className: 'agy-goal-action-btn',
              onClick: onClose
            }, uiText('收起', 'Close')),
            h('button', {
              type: 'button',
              className: 'agy-goal-save-btn',
              disabled: !canSave,
              'data-testid': 'agy-goal-save-btn',
              onClick: () => { void doSave(); }
            }, saving ? uiText('保存中…', 'Saving…') : isMac ? uiText('保存 ⌘S', 'Save ⌘S') : uiText('保存 Ctrl+S', 'Save Ctrl+S')))));
    }

    function ComposerGoalBar({ conversationId }) {
      useRevision();
      const goal = effectiveGoalFor(conversationId);
      const [now, setNow] = R.useState(Date.now);
      const isPaused = goal?.status === 'paused';
      const isEditing = editingGoalConversationId === conversationId;
      R.useEffect(() => {
        if (!goal || isPaused) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [Boolean(goal), isPaused]);
      if (!goal) return null;
      const toggleEditor = () => {
        editingGoalConversationId = isEditing ? '' : conversationId;
        mount(); emit();
      };
      if (isEditing) {
        return h(GoalInlineDeck, {
          conversationId,
          goal,
          now,
          onClose: () => { editingGoalConversationId = ''; mount(); emit(); }
        });
      }
      const checks = Array.isArray(goal.checklist) ? goal.checklist : [];
      const rails = Array.isArray(goal.guardrails) ? goal.guardrails : [];
      const doneChecks = checks.filter(it => it.done).length;
      const statusLabel = isPaused ? uiText('已暂停', 'Paused') : uiText('进行中', 'Active');
      return h('div', {
        className: 'agy-goal-bar',
        'data-testid': 'agy-goal-bar',
        'data-paused': isPaused ? 'true' : undefined
      },
        h('span', { className: 'agy-goal-status-pill', 'data-paused': isPaused ? 'true' : undefined },
          h('span', { className: 'agy-goal-pulse-dot', 'data-paused': isPaused ? 'true' : undefined }),
          h('span', null, statusLabel)),
        h('span', { className: 'agy-goal-sep', 'aria-hidden': true }),
        h('button', {
          type: 'button',
          onClick: toggleEditor,
          title: goalDisplayText(goal.text),
          'data-testid': 'agy-goal-bar-text',
          className: 'flex-1 min-w-0 truncate text-left text-foreground/90 hover:text-foreground bg-transparent border-0 p-0 cursor-pointer font-medium'
        }, goalDisplayText(goal.text)),
        checks.length > 0 && h('span', {
          className: 'agy-goal-meta-pill tabular-nums',
          'data-testid': 'agy-goal-checklist-chip',
          title: uiText(`已完成 ${doneChecks}/${checks.length} 项验收条件`, `${doneChecks}/${checks.length} checklist items done`)
        }, `✓ ${doneChecks}/${checks.length}`),
        !checks.length && rails.length > 0 && h('span', {
          className: 'agy-goal-meta-pill tabular-nums',
          'data-testid': 'agy-goal-guardrails-chip',
          title: uiText(`已启用 ${rails.length} 项执行护栏`, `${rails.length} guardrails active`)
        }, `✓ ${rails.length}`),
        // In STYLE_TEXT the timer (flex-shrink:99) and then the checklist pill give way first, so a narrow composer never clips the action buttons.
        h('span', { className: 'agy-goal-timer tabular-nums' }, formatGoalElapsed(goal, now)),
        h('div', { className: 'inline-flex items-center gap-0.5 shrink-0' },
          isPaused
            ? h('button', {
                type: 'button',
                className: 'agy-goal-resume-btn',
                title: uiText('继续目标', 'Resume goal'),
                'aria-label': uiText('继续目标', 'Resume goal'),
                'data-testid': 'agy-goal-pause-btn',
                onClick: () => { void updateConversationGoalStatus(conversationId, 'active'); }
              }, h(GoalPlaySvg), h('span', null, uiText('继续', 'Resume')))
            : h('button', {
                type: 'button',
                className: 'agy-goal-btn',
                title: uiText('暂停目标', 'Pause goal'),
                'aria-label': uiText('暂停目标', 'Pause goal'),
                'data-testid': 'agy-goal-pause-btn',
                onClick: () => { void updateConversationGoalStatus(conversationId, 'paused'); }
              }, h(GoalPauseSvg)),
          h('button', {
            type: 'button',
            className: 'agy-goal-btn',
            title: uiText('编辑目标与验收条件', 'Edit goal & checklist'),
            'aria-label': uiText('编辑目标', 'Edit goal'),
            'data-testid': 'agy-goal-edit-btn',
            onClick: toggleEditor
          }, h(GoalEditSvg))));
    }

    function ResponseActions({ turn, conversationId }) {
      return h(HC, { placement: 'top-end' },
        h(IC, { asChild: true }, h(Uy, { variant: 'ghost', size: 'icon', 'aria-label': t('回答操作'), 'data-testid': 'agy-response-actions' }, h(dq, { name: 'more_horiz', size: 16 }))),
        h(JC, { className: '!w-56', arrowNavigable: true },
          options.responseBranch && h(KC, { asChild: true }, h(GC, { icon: h(dq, { name: 'fork_left', size: 16 }), 'data-testid': 'agy-fork-response', onClick: () => { void branchAndNavigate(conversationId, turn.stepIndexEnd); } }, t('分支到新聊天'))),
          options.copySessionMarkdown && h(KC, { asChild: true }, h(GC, { icon: h(dq, { name: 'content_copy', size: 16 }), 'data-testid': 'agy-copy-upto-turn-markdown', onClick: () => { void copyConversationMarkdown(conversationId, { upToTurn: turn.turnNumber }); } }, uiText('复制截至此轮 Markdown', 'Copy Markdown up to turn'))),
          options.copySessionMarkdown && h(KC, { asChild: true }, h(GC, { icon: h(dq, { name: 'description', size: 16 }), 'data-testid': 'agy-copy-session-markdown', onClick: () => { void copyConversationMarkdown(conversationId); } }, uiText('复制会话为 Markdown', 'Copy conversation as Markdown')))));
    }

    // Native clamps long user messages to 9em and only expands on an unmarked click; give them a visible toggle.
    function UserMessageFold({ content }) {
      const [, bump] = R.useReducer(n => n + 1, 0);
      R.useEffect(() => {
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => bump()) : null;
        const attrs = new MutationObserver(() => bump());
        resize?.observe(content);
        attrs.observe(content, { attributes: true, attributeFilter: ['class', 'data-agy-expanded'] });
        return () => { resize?.disconnect(); attrs.disconnect(); content.removeAttribute('data-agy-expanded'); };
      }, [content]);
      const expanded = content.hasAttribute('data-agy-expanded');
      if (!expanded && content.scrollHeight <= content.clientHeight + 1) return null;
      return h('button', {
        type: 'button',
        'data-testid': 'agy-user-message-fold',
        'aria-expanded': expanded,
        className: 'ms-auto inline-flex items-center gap-0.5 px-1 text-xs text-muted-foreground hover:text-foreground cursor-pointer',
        onClick: event => {
          event.stopPropagation();
          content.toggleAttribute('data-agy-expanded', !expanded);
          if (expanded) content.parentElement?.scrollIntoView?.({ block: 'nearest' });
        }
      }, expanded ? uiText('收起', 'Show less') : uiText('展开全文', 'Show more'),
        h('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', className: expanded ? 'rotate-180' : '', 'aria-hidden': true }, h('path', { d: 'm6 9 6 6 6-6' })));
    }

    function MessageEdit({ user }) {
      const message = adapter.userMessage(user);
      R.useEffect(() => () => { if (adapter.pendingEdit?.element === user) adapter.suspendEdit?.(); }, [user]);
      if (!message) return null;
      const viewOnly = adapter.providers(user).find(p => p.value?.stepHandler)?.value?.stepHandler?.isViewOnlyMode?.();
      if (viewOnly || message.status === I.CortexStepStatus.CLEARED) return null;
      const msgText = options.goalBar ? (adapter.userMessageText?.(user) || '') : '';
      return h('span', { className: 'inline-flex items-center gap-0.5' },
        options.goalBar && msgText && h(Uy, {
          variant: 'ghost', size: 'icon',
          tooltip: uiText('设为目标', 'Set as goal'),
          'aria-label': uiText('设为目标', 'Set as goal'),
          'data-testid': 'agy-set-goal-message',
          onClick: async event => {
            event.stopPropagation();
            try {
              const stepIdx = typeof HU === 'function' ? HU(message.metadata) : -1;
              const curTx = stateForConversation(message.cascadeId)?.transcriptGoal;
              const nativeFloor = curTx && !curTx.markerOnly && Number.isInteger(curTx.stepIndex) ? curTx.stepIndex : -1;
              const effectiveSourceStep = Math.max(stepIdx, nativeFloor);
              const sourceStartedAtMs = effectiveSourceStep === nativeFloor && Number.isFinite(curTx?.startedAtMs) ? curTx.startedAtMs : null;
              await saveConversationGoal(message.cascadeId, msgText, { sourceStepIndex: effectiveSourceStep, sourceStartedAtMs, startedAtMs: Date.now(), replace: true });
              notify?.({ title: uiText('已设为当前目标', 'Goal set'), message: goalDisplayText(msgText).slice(0, 80), tag: 'agy-goal-set' });
            } catch (failure) {
              notify?.({ title: uiText('设置目标失败', 'Failed to set goal'), message: failure.message, tag: 'agy-goal-error' });
            }
          }
        }, h(GoalTargetIcon, { size: 15 })),
        options.messageEdit && h(Uy, {
          variant: 'ghost', size: 'icon',
          tooltip: t('编辑消息'),
          'aria-label': t('编辑消息'),
          'data-testid': 'agy-edit-message',
          onClick: async event => {
            event.stopPropagation();
            try {
              await adapter.beginEdit(user, {
                label: uiText('正在编辑此条消息（发送后将从此处重新生成）', 'Editing message (sending will regenerate from this turn)'),
                cancelLabel: t('取消')
              });
            } catch (failure) { notify?.({ title: t('消息发送失败'), message: failure.message, tag: 'agy-edit-error' }); }
          }
        }, h(dq, { name: 'edit', size: 16 })));
    }

    const chatTree = globalThis.__agyCreateChatTree?.({
      adapter, request, options: () => env.options(),
      currentId,
      navigateToConversation: env.navigateToConversation,
      onConversationMoved: () => env.onConversationMoved?.(),
      notify: details => notify?.(details), t, uiText
    });
    const unregisterTree = chatTree ? bus.registerService('chat-flow', 'chat-tree', chatTree) : () => {};

    let workbench = null, workbenchKey = '', attemptedHomeLoad = false;
    const workbenchOptions = opts => ({ ...opts, translateSessionTitles: false, omniViewer: false });
    function syncWorkbench(refresh = false) {
      const opts = env.options() || {};
      const available = typeof globalThis.__agyCreateWorkbench === 'function';
      if (!available) {
        if (workbench) { try { workbench.dispose?.(); } catch {} workbench = null; workbenchKey = ''; }
        return null;
      }
      let created = false;
      if (!workbench) {
        workbench = globalThis.__agyCreateWorkbench({
          document,
          window: env.window,
          adapter, request, uiText, notify: details => notify?.(details),
          options: () => workbenchOptions(env.options() || {}),
          state: () => env.state(),
          dashboard: () => env.getService?.('dashboard')?.read?.() ?? null
        }) || null;
        created = Boolean(workbench);
        workbenchKey = '';
      }
      const key = JSON.stringify(opts);
      if (workbench && (created || refresh || key !== workbenchKey)) {
        workbenchKey = key;
        try { workbench.sync?.(workbenchOptions(opts)); } catch {}
      }
      const home = opts.enabled && opts.homeStudio && location.pathname === '/';
      if (!home) attemptedHomeLoad = false;
      else if (!attemptedHomeLoad && !env.getService?.('dashboard')?.read?.()) {
        attemptedHomeLoad = true;
        void env.getService?.('dashboard')?.load?.(false)?.catch?.(() => {});
      }
      return workbench;
    }
    const unregisterWorkbench = bus.registerService('chat-flow', 'workbench', {
      openPickedMedia: file => {
        const wb = syncWorkbench(false);
        if (!wb) throw new Error('workbench unavailable');
        return wb.openPickedMedia?.(file);
      }
    });

    function applyStateGoal(data) {
      const cid = data?.conversationId;
      if (!cid || !('goal' in data)) return;
      const prev = goalOverrides.get(cid);
      if (prev?.optimistic && prev.status === 'active') {
        const ageMs = Date.now() - (prev.startedAtMs || 0);
        const execActive = isExecActive(adapter.executionState?.(cid));
        const maxDataStep = Math.max(
          ...(Array.isArray(data.turns) ? data.turns.map(t => t?.stepIndexEnd ?? t?.stepIndexStart ?? -1) : []),
          data.transcriptGoal && !data.transcriptGoal.markerOnly ? (data.transcriptGoal.stepIndex ?? -1) : -1
        );
        const awaitingNewStep = Number.isInteger(prev.activeAfterStepIndex) && maxDataStep <= prev.activeAfterStepIndex;
        const awaitingEditFlush = Number.isInteger(prev.editedStepIndex) && prev.editedStepIndex >= 0
          && ageMs < 5000
          && (!data.goal || (Number.isFinite(data.goal.startedAtMs) && data.goal.startedAtMs < prev.startedAtMs - 1000));
        if ((awaitingNewStep && ageMs < 30000 && (data._degraded || execActive))
          || (awaitingEditFlush && execActive)
          || (!data.goal && ageMs < 5000 && execActive)) {
          return;
        }
      }
      if (data.goal) goalOverrides.set(cid, data.goal);
      else goalOverrides.delete(cid);
      syncGoalToAdapter(cid, data.goal);
    }

    offHooks.push(bus.onHook('state.ingested', 'chat-flow', (value, ctx) => { applyStateGoal(ctx?.data); return value; }));
    offHooks.push(bus.onHook('dashboard.updated', 'chat-flow', value => { syncWorkbench(true); return value; }));
    offHooks.push(bus.onHook('menu.conversation', 'chat-flow', (items, ctx) => extendConversationMenu(items, ctx)));

    const stopGoalDetect = adapter.onGoalDetected?.((cid, detected) => {
      if (!cid) return;
      if (!detected) {
        if (goalOverrides.get(cid)?.optimistic) goalOverrides.delete(cid);
        mount(); emit();
        return;
      }
      goalOverrides.set(cid, detected);
      if (detected.status === 'paused' && detected.optimistic) {
        void updateConversationGoalStatus(cid, 'paused');
        return;
      }
      mount(); emit();
    });

    const stopEditRevert = adapter.onEditReverted?.((cid, stepIndex, hasNewGoal) => {
      if (!cid || !Number.isInteger(stepIndex) || stepIndex < 0) return;
      void request('goal.dropFromStep', { conversationId: cid, stepIndex }).catch(() => {});
      if (!hasNewGoal) {
        const cur = effectiveGoalFor(cid);
        const curStep = Number.isInteger(cur?.stepIndex) ? cur.stepIndex : -1;
        if (!cur || curStep >= stepIndex || (curStep < 0 && (cur.activeAfterStepIndex ?? -1) >= stepIndex)) {
          // Use a cleared tombstone so effectiveGoalFor doesn't fall back to stale cached state.goal before the next poll.
          goalOverrides.set(cid, { status: 'cleared', text: '' });
          syncGoalToAdapter(cid, null);
          if (editingGoalConversationId === cid) editingGoalConversationId = '';
          mount(); emit();
        }
      }
    });

    function extendConversationMenu(items, ctx) {
      if (!Array.isArray(items)) return items;
      const id = ctx?.id;
      const menuOptions = ctx?.menuOptions || {};
      if (!id) return items;
      let result = chatTree?.extendConversationMenu?.(id, menuOptions, items) || items;
      const extra = [];
      // Antigravity 2.39+ has its own Fork entry (id "fork") in this menu, with more targets than ours; ours stays for older clients.
      if (options.responseBranch && !menuOptions.isArchived && !result.some(item => item?.id === 'agy-native-fork' || item?.id === 'fork')) {
        extra.push({ id: 'agy-native-fork', label: t('分支会话'), icon: h(dq, { name: 'fork_left', size: 16, className: 'shrink-0 text-secondary-foreground' }), testId: 'agy-fork-session-menu-item', onClick: () => { void branchAndNavigate(id); } });
      }
      if (options.copySessionMarkdown && !result.some(item => item?.id === 'agy-copy-session-md')) {
        const mdItem = { id: 'agy-copy-session-md', label: uiText('复制会话为 Markdown', 'Copy conversation as Markdown'), icon: h(dq, { name: 'description', size: 16, className: 'shrink-0 text-secondary-foreground' }), testId: 'agy-copy-session-md-menu-item', onClick: () => { void copyConversationMarkdown(id); } };
        const copyIdx = result.findIndex(item => item?.id === 'copy' && Array.isArray(item.items));
        if (copyIdx >= 0) {
          const copySub = result[copyIdx];
          if (!copySub.items.some(sub => sub?.id === 'agy-copy-session-md')) {
            result = [
              ...result.slice(0, copyIdx),
              { ...copySub, items: [...copySub.items, ...(copySub.items.length ? [{ type: 'separator' }] : []), mdItem] },
              ...result.slice(copyIdx + 1)
            ];
          }
        } else {
          extra.push({ ...mdItem, icon: h(dq, { name: 'content_copy', size: 16, className: 'shrink-0 text-secondary-foreground' }) });
        }
      }
      if (extra.length) {
        const splitIdx = result.findIndex(item => item?.id === 'split');
        const copyIdx = result.findIndex(item => item?.id === 'copy');
        const bottomIdx = result.findIndex(item => item?.type === 'separator' || item?.id === 'archive' || item?.id === 'delete');
        const pos = splitIdx >= 0 ? splitIdx : (copyIdx >= 0 ? copyIdx : (bottomIdx >= 0 ? bottomIdx : Math.min(3, result.length)));
        result = [...result.slice(0, pos), ...extra, ...result.slice(pos)];
      }
      return result;
    }

    // Single-tilde strikethrough guard (adapted from WhiteBr1ck/agy-powertools #618, MIT).
    const singleTildeCache = new WeakMap();
    const pendingSingleTildeRoots = new Set();
    let singleTildeTimer = null;
    function normalizeSingleTildeText(raw) {
      return String(raw || '')
        .replace(/\\([\\`*_{}[\]()#+\-.!~<>])/g, '$1')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/(\*\*|__|\*|_)([\s\S]*?)\1/g, '$2')
        .replace(/\s+/g, ' ')
        .trim();
    }
    function scanMarkdownDelSpans(markdown) {
      const src = String(markdown || '');
      if (!src.includes('~') && !/<del\b/i.test(src)) return [];
      const spans = [];
      const stack = [];
      const n = src.length;
      const isSpace = ch => !ch || /\s/.test(ch);
      const isPunct = ch => Boolean(ch && /[\p{P}\p{S}]/u.test(ch));
      const isCjk = ch => Boolean(ch && /[\u3000-\u9fff\uf900-\ufaff\uac00-\ud7af]/u.test(ch));
      const isTableDelimLine = line => /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(line);
      let i = 0, atLineStart = true, fenceChar = '', fenceLen = 0, quoteDepth = 0, lineIsHeading = false, inTableRow = false;
      while (i < n) {
        const ch = src[i];
        if (atLineStart) {
          let j = i, qDepth = 0;
          while (j < n && (src[j] === ' ' || src[j] === '\t' || src[j] === '>')) {
            if (src[j] === '>') qDepth++;
            j++;
          }
          if (fenceChar) {
            let k = j;
            while (k < n && src[k] === fenceChar) k++;
            let rest = k;
            while (rest < n && (src[rest] === ' ' || src[rest] === '\t')) rest++;
            if (k - j >= fenceLen && (rest === n || src[rest] === '\n' || src[rest] === '\r')) { fenceChar = ''; fenceLen = 0; }
            const nl = src.indexOf('\n', i);
            i = nl === -1 ? n : nl + 1;
            continue;
          }
          if (src[j] === '`' || src[j] === '~') {
            let k = j;
            while (k < n && src[k] === src[j]) k++;
            if (k - j >= 3) {
              const nl = src.indexOf('\n', k);
              const info = src.slice(k, nl === -1 ? n : nl);
              if (src[j] === '~' || !info.includes('`')) {
                fenceChar = src[j]; fenceLen = k - j; stack.length = 0; lineIsHeading = false; inTableRow = false;
                i = nl === -1 ? n : nl + 1;
                continue;
              }
            }
          }
          const nl = src.indexOf('\n', j);
          const lineRest = src.slice(j, nl === -1 ? n : nl).replace(/\r$/, '');
          if (qDepth !== quoteDepth) { stack.length = 0; quoteDepth = qDepth; }
          if (!lineRest.trim() || /^([-*_])(?:\s*\1){2,}\s*$/.test(lineRest) || /^(?:[-*+]\s|\d{1,9}[.)]\s)/.test(lineRest)) {
            stack.length = 0; lineIsHeading = false; inTableRow = false;
          } else if (/^#{1,6}(?:\s|$)/.test(lineRest)) {
            stack.length = 0; lineIsHeading = true; inTableRow = false;
          } else if (lineRest.startsWith('|') || (inTableRow && lineRest.includes('|'))) {
            stack.length = 0; lineIsHeading = false; inTableRow = true;
          } else if (lineRest.includes('|') && nl !== -1) {
            const nextNl = src.indexOf('\n', nl + 1);
            const nextLine = src.slice(nl + 1, nextNl === -1 ? n : nextNl).replace(/\r$/, '').replace(/^[\s>]+/, '');
            if (isTableDelimLine(nextLine)) { stack.length = 0; lineIsHeading = false; inTableRow = true; }
            else if (lineIsHeading || inTableRow) { stack.length = 0; lineIsHeading = false; inTableRow = false; }
          } else if (lineIsHeading || inTableRow) {
            stack.length = 0; lineIsHeading = false; inTableRow = false;
          }
          atLineStart = false;
        }
        if (fenceChar) {
          const nl = src.indexOf('\n', i);
          i = nl === -1 ? n : nl + 1;
          atLineStart = true;
          continue;
        }
        if (ch === '\n') {
          if (lineIsHeading || inTableRow) stack.length = 0;
          let k = i + 1;
          while (k < n && (src[k] === ' ' || src[k] === '\t' || src[k] === '\r')) k++;
          if (k < n && src[k] === '\n') stack.length = 0;
          atLineStart = true;
          i++;
          continue;
        }
        if (ch === '\\' && i + 1 < n) { i += 2; continue; }
        if (inTableRow && ch === '|') { stack.length = 0; i++; continue; }
        if (ch === '`') {
          let k = i;
          while (k < n && src[k] === '`') k++;
          const tickLen = k - i;
          let close = k, found = -1;
          while (close < n) {
            if (src[close] === '`') {
              let end = close;
              while (end < n && src[end] === '`') end++;
              if (end - close === tickLen) { found = end; break; }
              close = end;
            } else close++;
          }
          i = found !== -1 ? found : k;
          continue;
        }
        if (ch === '$') {
          let k = i;
          while (k < n && src[k] === '$') k++;
          const dollarLen = k - i;
          if (dollarLen === 1 || dollarLen === 2) {
            let close = k, found = -1;
            while (close < n) {
              if (src[close] === '\\' && close + 1 < n) { close += 2; continue; }
              if (dollarLen === 1 && src[close] === '\n') {
                let bn = close + 1;
                while (bn < n && (src[bn] === ' ' || src[bn] === '\t' || src[bn] === '\r')) bn++;
                if (bn < n && src[bn] === '\n') break;
              }
              if (src[close] === '$') {
                let end = close;
                while (end < n && src[end] === '$') end++;
                if (end - close === dollarLen) { found = end; break; }
                close = end;
              } else close++;
            }
            i = found !== -1 ? found : k;
            continue;
          }
          i = k;
          continue;
        }
        if (ch === ']' && src[i + 1] === '(') {
          let p = i + 2, depth = 1;
          while (p < n && depth > 0) {
            if (src[p] === '\\' && p + 1 < n) { p += 2; continue; }
            if (src[p] === '\n') {
              let bn = p + 1;
              while (bn < n && (src[bn] === ' ' || src[bn] === '\t' || src[bn] === '\r')) bn++;
              if (bn < n && src[bn] === '\n') break;
            }
            if (src[p] === '(') depth++;
            else if (src[p] === ')') depth--;
            p++;
          }
          if (depth === 0) { i = p; continue; }
        }
        if (ch === '<') {
          if (/^<del(?:\s[^>]*)?>/i.test(src.slice(i, i + 64))) {
            const openMatch = /^<del(?:\s[^>]*)?>/i.exec(src.slice(i));
            const closeIdx = openMatch ? src.slice(i + openMatch[0].length).search(/<\/del\s*>/i) : -1;
            if (openMatch && closeIdx !== -1) {
              const inner = src.slice(i + openMatch[0].length, i + openMatch[0].length + closeIdx);
              const closeEnd = src.indexOf('>', i + openMatch[0].length + closeIdx) + 1;
              spans.push({ kind: 'html', text: normalizeSingleTildeText(inner) });
              i = closeEnd > i ? closeEnd : i + openMatch[0].length;
              continue;
            }
          } else {
            const autoMatch = /^<[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*>/.exec(src.slice(i, i + 512));
            if (autoMatch) { i += autoMatch[0].length; continue; }
          }
        }
        if (ch === '~') {
          let k = i;
          while (k < n && src[k] === '~') k++;
          const runLen = k - i;
          if (runLen === 1 || runLen === 2) {
            const prev = i > 0 ? src[i - 1] : '';
            const next = k < n ? src[k] : '';
            const allowCjk = runLen === 2;
            const canOpen = !isSpace(next) && (!isPunct(next) || isSpace(prev) || isPunct(prev) || (allowCjk && isCjk(prev)));
            const canClose = !isSpace(prev) && (!isPunct(prev) || isSpace(next) || isPunct(next) || (allowCjk && isCjk(next)));
            let matchedIdx = -1;
            if (canClose) {
              for (let s = stack.length - 1; s >= 0; s--) {
                if (stack[s].len === runLen && i > stack[s].bodyStart) { matchedIdx = s; break; }
              }
            }
            if (matchedIdx !== -1) {
              const opener = stack[matchedIdx];
              stack.length = matchedIdx;
              spans.push({ kind: runLen === 1 ? 'single' : 'double', text: normalizeSingleTildeText(src.slice(opener.bodyStart, i)) });
            } else if (canOpen) {
              stack.push({ len: runLen, bodyStart: k });
            }
          }
          i = k;
          continue;
        }
        i++;
      }
      return spans;
    }
    function readMarkdownSourceForRoot(root) {
      if (!root) return null;
      try {
        const hit = adapter.dom?.walkFiber
          ? adapter.dom.walkFiber(root, f => typeof f.memoizedProps?.markdown === 'string', 8)
          : (() => {
              let f = adapter.fiber?.(root) || null;
              if (!f) {
                const key = Object.keys(root).find(k => k.startsWith('__reactFiber'));
                f = key ? root[key] : null;
              }
              for (let depth = 0; f && depth < 8; depth++, f = f.return) {
                if (typeof f.memoizedProps?.markdown === 'string') return f;
              }
              return null;
            })();
        if (typeof hit?.memoizedProps?.markdown === 'string') return hit.memoizedProps.markdown;
      } catch {}
      return null;
    }
    function fixSingleTildeInRoot(root) {
      if (!root || typeof root.querySelectorAll !== 'function') return;
      const dels = [...root.querySelectorAll('del')].filter(el => !el.closest?.('code, pre'));
      if (!dels.length) {
        const prev = singleTildeCache.get(root);
        if (prev) prev.applied = false;
        return;
      }
      if (!options.enabled || disposed) {
        for (const del of dels) del.removeAttribute?.('data-agy-single-tilde');
        const prev = singleTildeCache.get(root);
        if (prev) prev.applied = false;
        return;
      }
      const markdown = readMarkdownSourceForRoot(root);
      if (typeof markdown !== 'string') return;
      let cached = singleTildeCache.get(root);
      if (cached && cached.markdown === markdown && cached.applied && cached.dels?.length === dels.length && dels.every((el, idx) => el === cached.dels[idx])) {
        return;
      }
      if (!cached || cached.markdown !== markdown) {
        cached = { markdown, spans: scanMarkdownDelSpans(markdown), dels: [], applied: false };
        singleTildeCache.set(root, cached);
      }
      const spans = cached.spans;
      if (!spans.length) {
        for (const del of dels) del.removeAttribute?.('data-agy-single-tilde');
        cached.dels = dels;
        cached.applied = true;
        return;
      }
      let cursor = 0;
      const exactCount = spans.length === dels.length;
      for (let idx = 0; idx < dels.length; idx++) {
        const del = dels[idx];
        const domText = normalizeSingleTildeText(del.textContent);
        let matched = null;
        for (let s = cursor; s < spans.length; s++) {
          if (spans[s].text === domText) {
            matched = spans[s];
            cursor = s + 1;
            break;
          }
        }
        if (!matched && exactCount && cursor === idx) {
          matched = spans[idx];
          cursor = idx + 1;
        }
        if (matched?.kind === 'single') del.setAttribute?.('data-agy-single-tilde', '1');
        else del.removeAttribute?.('data-agy-single-tilde');
      }
      cached.dels = dels;
      cached.applied = true;
    }
    function fixSingleTildeInScope(scope = document) {
      if (!scope || typeof scope.querySelectorAll !== 'function') return;
      if (!options.enabled || disposed) {
        for (const del of scope.querySelectorAll('[data-agy-single-tilde]') || []) {
          del.removeAttribute?.('data-agy-single-tilde');
          const mdRoot = del.closest?.('[data-markdown-root]');
          const prev = mdRoot && singleTildeCache.get(mdRoot);
          if (prev) prev.applied = false;
        }
        return;
      }
      const roots = new Set();
      if (scope.matches?.('[data-markdown-root]')) roots.add(scope);
      for (const mdRoot of scope.querySelectorAll('[data-markdown-root]') || []) roots.add(mdRoot);
      for (const mdRoot of roots) fixSingleTildeInRoot(mdRoot);
    }
    function queueSingleTildeRoot(target) {
      if (!target || disposed) return;
      pendingSingleTildeRoots.add(target);
      if (singleTildeTimer !== null) return;
      singleTildeTimer = setTimeout(() => {
        singleTildeTimer = null;
        const targets = [...pendingSingleTildeRoots];
        pendingSingleTildeRoots.clear();
        if (disposed || !options.enabled) return;
        for (const tRoot of targets) {
          if (tRoot === document) fixSingleTildeInScope(document);
          else if (tRoot.isConnected !== false) fixSingleTildeInRoot(tRoot);
        }
      }, 0);
    }
    let singleTildeObserver = null;
    if (typeof MutationObserver === 'function' && document.body) {
      singleTildeObserver = new MutationObserver(records => {
        if (disposed || !options.enabled) return;
        for (const record of records) {
          if (record.type !== 'childList') continue;
          const mdRoot = record.target?.closest?.('[data-markdown-root]');
          if (mdRoot) {
            const hasDel = singleTildeCache.has(mdRoot) || [...(record.addedNodes || [])].some(n =>
              n?.nodeType === 1 && (n.tagName === 'DEL' || n.tag?.toLowerCase?.() === 'del' || Boolean(n.querySelector?.('del')))
            );
            if (hasDel) queueSingleTildeRoot(mdRoot);
          } else if (record.addedNodes?.length) {
            for (const n of record.addedNodes) {
              if (n?.nodeType !== 1) continue;
              if (n.matches?.('[data-markdown-root]') || n.querySelector?.('[data-markdown-root]')) {
                queueSingleTildeRoot(n.matches?.('[data-markdown-root]') ? n : document);
                break;
              }
            }
          }
        }
      });
      try { singleTildeObserver.observe(document.body, { childList: true, subtree: true }); } catch {}
    }
    globalThis.__agySingleTilde = { scanMarkdownDelSpans, fixSingleTildeInRoot, fixSingleTildeInScope };

    function syncOptions() {
      const o = env.options() || {};
      const active = Boolean(o.enabled);
      if (!active || !o.messageEdit) {
        if (adapter.pendingEdit) adapter.cancelEdit?.();
        adapter.clearSuspendedEdits?.();
      }
      if (!active || !o.goalBar) editingGoalConversationId = '';
      chatTree?.sync?.({ enabled: active, moveEnabled: Boolean(active && o.conversationMove), btwEnabled: Boolean(active && o.btwSubtree) });
      adapter.setStageUpdates?.(Boolean(active && o.stageUpdates));
      adapter.setGoalBar?.(Boolean(active && o.goalBar));
      adapter.setPrefixLock?.(Boolean(active && o.prefixLock !== false));
      adapter.setInlineImages?.(Boolean(active && o.inlineImages));
      adapter.setDocCompact?.(Boolean(active && o.docCompact !== false));
      adapter.setInlineImagesLanguage?.(o.language);
      globalThis.__agyLongPaste?.setOptions?.({ mode: active ? (o.longPasteMode ?? 'chip') : 'off', threshold: o.longPasteThreshold, language: o.language, active, messageEdit: Boolean(o.messageEdit), docCompact: Boolean(active && o.docCompact !== false), request, notify });
      globalThis.__agyHdImagePaste?.setOptions?.({ enabled: Boolean(active && o.hdImagePaste === true), request, notify: details => notify?.(details), uiText });
      globalThis.__agyQueueReorder?.setOptions?.({ enabled: Boolean(active && o.queueReorder !== false), notify: details => notify?.(details), uiText });
      globalThis.__agyReplyChips?.setOptions?.({ enabled: active, isTurnRunning: () => env.isTurnRunning() });
      document.documentElement.toggleAttribute('data-agy-compact', Boolean(active && o.compact));
      document.documentElement.toggleAttribute('data-agy-keep-outline', Boolean(active && o.keepTurnOutline));
      document.documentElement.toggleAttribute('data-agy-pin-overview', Boolean(active && o.pinOverview));
      document.documentElement.toggleAttribute('data-agy-inline-images', Boolean(active && o.inlineImages));
      fixSingleTildeInScope(document);
      syncWorkbench(false);
    }

    function activeOutlineView(activeId) {
      const views = adapter.dom?.queryAll?.('conversationView') ?? document.querySelectorAll(viewSelector);
      let fallback = null;
      for (const view of views) {
        if (view.isConnected === false || view.hidden || view.closest?.(hiddenSelector)) continue;
        const id = view.dataset?.cascadeId || view.closest?.('[data-cascade-id]')?.dataset?.cascadeId
          || (views.length > 1 ? adapter.composerCascadeId?.(view) : '');
        if (id && id === activeId) return view;
        if (!id && !fallback) fallback = view;
      }
      return fallback;
    }

    function dropStaleRoots(outlineView) {
      const ours = new Set(['overview-pin', 'goal-bar', 'goal-editor', 'outline', 'message-edit', 'response-actions', 'user-fold']);
      for (const [key, entry] of env.rootsEntries()) {
        if (!ours.has(entry.kind)) continue;
        const stale = !entry.mount.isConnected || !entry.source.isConnected
          || (entry.kind === 'response-actions' && !options.responseBranch && !options.copySessionMarkdown)
          || (entry.kind === 'message-edit' && !options.messageEdit && !options.goalBar)
          || (entry.kind === 'goal-bar' && !options.goalBar)
          || (entry.kind === 'goal-editor' && (!options.goalBar || !editingGoalConversationId || editingGoalConversationId !== currentId() || !effectiveGoalFor(currentId())))
          || (entry.kind === 'outline' && key !== outlineView);
        if (stale) env.dropRoot(key);
      }
    }

    function mountUi(activeId = currentId()) {
      if (disposed) return;
      const o = env.options() || {};
      if (adapter.pendingEdit?.element && adapter.pendingEdit.element.isConnected === false) adapter.suspendEdit?.();
      fixSingleTildeInScope(document);
      if (mountedConversationId !== activeId) {
        clearResumeEditTimer();
        if (adapter.pendingEdit && adapter.pendingEdit.cascadeId !== activeId) adapter.suspendEdit?.();
        mountedConversationId = activeId;
      }
      if (o.enabled && o.messageEdit && activeId && !adapter.pendingEdit && adapter.getSuspendedEdit?.(activeId) && resumeEditTargetId !== activeId) {
        const suspended = adapter.getSuspendedEdit(activeId);
        const userSteps = adapter.dom?.queryAll ? adapter.dom.queryAll('userInputStep') : [...document.querySelectorAll('[data-testid="user-input-step"]')];
        const matchEl = userSteps.find(el => {
          const msg = adapter.userMessage?.(el);
          return msg && msg.cascadeId === activeId && typeof HU === 'function' && HU(msg.metadata) === suspended.stepIndex;
        });
        const matchView = matchEl && (adapter.dom?.closest ? adapter.dom.closest(matchEl, 'conversationView') : matchEl.closest?.('[data-testid="conversation-view"]'));
        if (matchView && (adapter.dom?.query ? adapter.dom.query('agentInputBox', matchView) : matchView.querySelector?.('[data-testid="agent-input-box"]'))) {
          resumeEditTargetId = activeId;
          resumeEditTimer = setTimeout(() => {
            resumeEditTimer = null;
            resumeEditTargetId = '';
            if (disposed || !options.enabled || !options.messageEdit || currentId() !== activeId || adapter.pendingEdit || !matchEl.isConnected) return;
            adapter.resumeEdit?.(matchEl);
          }, 40);
        }
      }
      const data = o.enabled ? env.state() : null;
      const panels = o.keepTurnOutline && data?.turns?.length > 1 ? env.getPanels?.() : null;
      const view = panels?.Outline && (!data.conversationId || data.conversationId === activeId)
        ? activeOutlineView(activeId) : null;
      const nativeVisible = view && (view.querySelector(visibleNavigator) ||
        adapter.dom?.queryAll?.('conversationNavigator', view)?.some(el => !el.hidden && !el.closest?.(hiddenSelector)));
      const outlineView = view && !nativeVisible ? view : null;
      dropStaleRoots(outlineView);
      if (!o.enabled) return;
      syncWorkbench(false);
      followOverview();
      syncOverviewPin();
      const overviewHost = document.querySelector('[data-testid="overview-panel"]');
      const overviewTrigger = overviewHost?.querySelector?.('[data-testid="overview-panel-customize-trigger"]') || null;
      if (overviewTrigger?.parentElement) {
        const pinSig = `${o.pinOverview ? 1 : 0}|${o.language || ''}`;
        renderRoot('overview-pin', overviewTrigger.parentElement, overviewTrigger, overviewTrigger, h(OverviewPinButton), 'overview-pin', pinSig);
      }
      for (const model of (adapter.dom?.queryAll ? adapter.dom.queryAll('composerTrigger') : document.querySelectorAll('[data-testid="model-selector-trigger"]'))) {
        const card = model.closest('.surface-composer-card');
        if (!card) continue;
        const cid = composerConversationId(model, card);
        if (cid && cid !== activeId && !stateForConversation(cid)) prefetch(cid);
        if (o.goalBar && cid && card.parentElement) {
          let gKey = goalKeys.get(card);
          if (!gKey) { gKey = Symbol('goal-bar'); goalKeys.set(card, gKey); }
          renderRoot(gKey, card.parentElement, card, card, h(ComposerGoalBar, { conversationId: cid }), 'goal-bar');
        }
      }
      for (const content of document.querySelectorAll('[data-testid="user-message-content"]')) {
        renderRoot(content, content.parentElement, null, content, h(UserMessageFold, { content }), 'user-fold', o.language);
      }
      if (o.goalBar && activeId && !goalAutoPausing.has(activeId) && !adapter.isEditSubmitting?.(activeId)) {
        const curGoal = effectiveGoalFor(activeId);
        if (curGoal?.status === 'active') {
          const liveExec = adapter.executionState?.(activeId);
          if (liveExec?.status === 1 && [1, 2, 3, 6, 11].includes(liveExec.terminationReason)) {
            const threshold = Number.isInteger(curGoal.activeAfterStepIndex)
              ? curGoal.activeAfterStepIndex
              : (Number.isInteger(curGoal.stepIndex) ? curGoal.stepIndex - 1 : -1);
            const execStep = liveExec.lastStepIndex ?? liveExec.turnStartStepIndex ?? -1;
            if (execStep > threshold) {
              if (curGoal.optimistic) {
                goalAutoPausing.add(activeId);
                void updateConversationGoalStatus(activeId, 'paused').finally(() => goalAutoPausing.delete(activeId));
              } else {
                const refreshKey = `${activeId}:${execStep}:${liveExec.terminationReason}`;
                if (lastAutoPauseRefreshKey !== refreshKey) {
                  lastAutoPauseRefreshKey = refreshKey;
                  void env.refresh();
                }
              }
            }
          }
        }
      }
      if (!data) return;
      if (outlineView) renderRoot(outlineView, outlineView, null, outlineView, h(panels.Outline), 'outline');
      if (o.messageEdit || o.goalBar) for (const user of (adapter.dom?.queryAll ? adapter.dom.queryAll('userInputStep') : document.querySelectorAll('[data-testid="user-input-step"]'))) {
        const actions = user.querySelector('[data-testid="user-message-actions"]');
        if (actions) renderRoot(actions, actions, null, user, h(MessageEdit, { user }), 'message-edit');
      }
      if (o.responseBranch || o.copySessionMarkdown) for (const response of (adapter.dom?.queryAll ? adapter.dom.queryAll('agentResponse') : document.querySelectorAll('[data-testid="agent-response"]'))) {
        const turn = env.turnFor(response);
        if (!turn || turn.status === 'running') continue;
        const actionRow = env.findResponseActionRow(response);
        if (actionRow) renderRoot(actionRow, actionRow, null, response, h(ResponseActions, { turn, conversationId: data.conversationId }), 'response-actions', `${data.conversationId}|${turn.turnNumber}|${turn.stepIndexEnd}|${o.responseBranch}|${o.copySessionMarkdown}|${o.language}`);
      }
    }

    function composerConversationId(model, card) {
      return adapter.composerCascadeId?.(model) || adapter.composerCascadeId?.(card) || currentId();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      ac.abort();
      try { stopOverviewNavigation?.(); } catch {}
      for (const off of offHooks) { try { off(); } catch {} }
      try { stopGoalDetect?.(); } catch {}
      try { stopEditRevert?.(); } catch {}
      clearResumeEditTimer();
      clearTimeout(pendingAuxCarryTimer);
      clearTimeout(overviewPinResizeTimer);
      clearTimeout(singleTildeTimer);
      singleTildeTimer = null;
      pendingSingleTildeRoots.clear();
      try { singleTildeObserver?.disconnect?.(); } catch {}
      singleTildeObserver = null;
      fixSingleTildeInScope(document);
      if (globalThis.__agySingleTilde?.fixSingleTildeInScope === fixSingleTildeInScope) delete globalThis.__agySingleTilde;
      try { chatTree?.dispose?.(); } catch {}
      try { workbench?.dispose?.(); } catch {}
      workbench = null;
      try { unregisterTree(); } catch {}
      try { unregisterWorkbench(); } catch {}
      try { globalThis.__agyHdImagePaste?.dispose?.(); } catch {}
      try { globalThis.__agyQueueReorder?.dispose?.(); } catch {}
      try { globalThis.__agyReplyChips?.dispose?.(); } catch {}
      env.dropRoots(['overview-pin', 'goal-bar', 'goal-editor', 'outline', 'message-edit', 'response-actions', 'user-fold']);
      document.documentElement.removeAttribute('data-agy-compact');
      document.documentElement.removeAttribute('data-agy-keep-outline');
      document.documentElement.removeAttribute('data-agy-pin-overview');
      document.documentElement.removeAttribute('data-agy-inline-images');
      styleEl.remove();
    }

    syncOptions();

    return { syncOptions, mountUi, dispose };
  }

  bus.registerController('chat-flow', {
    id: 'chat-flow-ui',
    order: 10,
    create(env) {
      const ui = createUi(env);
      current = ui;
      return ui;
    }
  });

  // The host calls this after every repaint; it also makes the host fetch conversation state for the plugin.
  bus.registerConversationPanel('chat-flow', {
    id: 'ui',
    order: 10,
    sync(_kit, { activeId } = {}) {
      try { current?.mountUi(activeId); }
      catch (error) { console.error('[agy-max] chat-flow window sync failed', error); }
    }
  });
})();
