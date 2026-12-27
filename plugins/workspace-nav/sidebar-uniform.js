(() => {
  const ROOT_ATTR = 'data-agy-sidebar-uniform';
  const ACTIVE_KEY = Symbol.for('agy.sidebarUniform.active');
  const UNIFORM_ATTRS = [
    'data-agy-sec-icon',
    'data-agy-sec-icon-btn',
    'data-agy-proj-indent',
    'data-agy-pinned-indent',
    'data-agy-uniform-nav-host',
    'data-agy-uniform-list-host',
    'data-agy-uniform-sep'
  ];

  const svgMask = body => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}")`;
  const ICO_PINNED = svgMask('<path d="M12 15.5v5"/><path d="M7.5 4.5h9"/><path d="M9.5 4.5v5l-4.5 4v2h14v-2l-4.5-4v-5"/>');
  const ICO_PROJECTS = svgMask('<path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l1.8 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10Z"/>');
  const MASK_BASE = 'content:""!important;display:inline-block!important;width:16px!important;height:16px!important;flex:none!important;background-color:currentColor!important;opacity:0.88!important;-webkit-mask-repeat:no-repeat!important;-webkit-mask-position:center!important;-webkit-mask-size:16px 16px!important;mask-repeat:no-repeat!important;mask-position:center!important;mask-size:16px 16px!important';

  const SCOPE = `html[${ROOT_ATTR}="1"]`;
  const LIST = '[data-testid="conversation-list-sidebar"]';
  const LIST_SCOPE = `${SCOPE} ${LIST}`;
  const STYLE_CSS = ''
    + `${SCOPE} [data-agy-uniform-nav-host="1"]{padding-bottom:0!important;margin-bottom:0!important;border-bottom:0!important}`
    + `${SCOPE} [data-agy-uniform-nav-host="1"]>[data-agy-powertools-root="sidebar-focus"]{margin:0!important;padding:0!important}`
    + `${SCOPE} [data-agy-uniform-sep="1"]{display:none!important}`
    + `${SCOPE} [data-agy-uniform-list-host="1"]{padding-top:0!important;margin-top:0!important;border-top:0!important}`
    // Expose --agy-sb-row-inset so sibling plugins (e.g. chat-flow /btw trees) can adjust their own rows without cross-plugin selectors.
    + `${LIST_SCOPE} :is([data-agy-proj-indent="1"],[data-agy-pinned-indent="1"]):not(.pl-5){padding-left:var(--agy-sb-row-inset,25px)!important;box-sizing:border-box!important}`
    + `${LIST_SCOPE} :is([data-agy-proj-indent="1"],[data-agy-pinned-indent="1"]).pl-5{padding-left:calc(20px + var(--agy-sb-row-inset,25px))!important;box-sizing:border-box!important}`
    + `${LIST_SCOPE} [data-testid="pinned-section-header"]{margin-block:0!important;height:36px!important;min-height:36px!important;padding:0 10px 0 8px!important;border-top:0!important;display:flex!important;align-items:center!important;box-sizing:border-box!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:20px!important;letter-spacing:0!important;color:var(--foreground)!important}`
    + `${LIST_SCOPE} [data-testid="section-header"]{margin:0!important;height:36px!important;min-height:36px!important;padding:0 10px 0 2px!important;border-top:0!important;display:flex!important;align-items:center!important;box-sizing:border-box!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:20px!important;letter-spacing:0!important;color:var(--foreground)!important}`
    // Pinned supplies its own inset, even inside another section's wrapper.
    + `${LIST_SCOPE} [data-testid="section-header"]:has([data-testid="pinned-section-header"]){padding:0!important}`
    + `${LIST_SCOPE} [data-testid="pinned-section-header"]>button:first-child{padding-left:0!important}`
    + `${LIST_SCOPE} :is([data-testid="pinned-section-header"],[data-testid="section-header"]) :is(span,h2,[data-testid="section-header-title"]){font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:20px!important;letter-spacing:0!important;color:var(--foreground)!important}`
    + `${LIST_SCOPE} [data-agy-sec-icon]:not([data-testid="section-header"]):not([data-testid="pinned-section-header"]){display:inline-flex!important;align-items:center!important;gap:9px!important}`
    + `${LIST_SCOPE} :is([data-testid="section-header"],[data-testid="pinned-section-header"])[data-agy-sec-icon]{gap:9px!important}`
    + `${LIST_SCOPE} [data-agy-sec-icon-btn="1"]>svg:first-of-type{margin-left:4px!important}`
    + `${LIST_SCOPE} [data-agy-sec-icon="pinned"]::before{${MASK_BASE};-webkit-mask-image:${ICO_PINNED}!important;mask-image:${ICO_PINNED}!important}`
    + `${LIST_SCOPE} [data-agy-sec-icon="projects"]::before{${MASK_BASE};-webkit-mask-image:${ICO_PROJECTS}!important;mask-image:${ICO_PROJECTS}!important}`;

  function parseRowTranslateY(el) {
    const t = String(el?.style?.transform || el?.getAttribute?.('style') || '');
    const m = t.match(/translateY\(\s*(-?\d+(?:\.\d+)?)px\s*\)/i);
    return m ? Number(m[1]) : null;
  }

  function isPinnedSectionHeader(secEl) {
    if (!secEl) return false;
    if (secEl.getAttribute?.('data-testid') === 'pinned-section-header') return true;
    const secId = String(secEl.getAttribute?.('data-section-id') || '').trim().toLowerCase();
    if (secId === 'pinned' || secId === 'section-pinned') return true;
    const titleAttr = String(secEl.getAttribute?.('data-title') || '').trim().toLowerCase();
    const rawText = String(secEl.textContent || '').trim().toLowerCase();
    return /^(pinned|置顶|置頂|ピン留め)/.test(titleAttr || rawText);
  }

  function isProjectsSectionHeader(secEl) {
    if (!secEl) return false;
    const secId = String(secEl.getAttribute?.('data-section-id') || '').trim().toLowerCase();
    const titleAttr = String(secEl.getAttribute?.('data-title') || '').trim().toLowerCase();
    const rawText = String(secEl.textContent || '').trim().toLowerCase();
    const isProjectsId = !secId || secId === 'projects' || secId === 'section-projects' || secId === 'main-section-header' || secId === 'all' || secId.includes('project') || secId.includes('workspace');
    const isProjectsText = /^(projects?|workspaces?|项目|專案|項目|プロジェクト)/.test(titleAttr) || /^(projects?|workspaces?|项目|專案|項目|プロジェクト)/.test(rawText);
    return (isProjectsId && (!titleAttr || isProjectsText)) || isProjectsText;
  }

  function findLeafSectionLabel(secEl) {
    if (!secEl) return null;
    const direct = secEl.querySelector?.('h2,[data-testid="section-header-title"]');
    if (direct) return direct;
    const allSpans = [...(secEl.querySelectorAll?.('span') || [])].filter(el => !el.closest?.('[data-agy-powertools-root]') && el.getAttribute?.('aria-hidden') !== 'true');
    const leafSpan = allSpans.find(el => !el.querySelector?.('svg,span') && Boolean(String(el.textContent || '').trim()));
    if (leafSpan) return leafSpan;
    const textBtn = [...(secEl.querySelectorAll?.('button') || [])].find(el => !el.closest?.('[data-agy-powertools-root]') && el.getAttribute?.('aria-hidden') !== 'true' && Boolean(String(el.textContent || '').trim()));
    if (textBtn) return textBtn;
    const anySpan = allSpans.find(el => Boolean(String(el.textContent || '').trim()));
    if (anySpan) return anySpan;
    return Boolean(String(secEl.textContent || '').trim()) ? secEl : null;
  }

  // Uniform flat sidebar section headers (native Pinned / Projects icons, 14px/36px rhythm, +25px row plumb line).
  globalThis.__agyCreateSidebarUniform = function createSidebarUniform(env = {}) {
    const doc = env.document || (typeof document !== 'undefined' ? document : null);
    if (doc && doc[ACTIVE_KEY]) {
      try { doc[ACTIVE_KEY]?.dispose?.(); } catch {}
    }
    let enabled = false;
    let disposed = false;
    let styleEl = null;
    let observer = null;
    let scrollAc = null;
    let rescanTimer = null;
    const taggedNodes = new Set();

    function clearTags() {
      for (const el of taggedNodes) {
        for (const attr of UNIFORM_ATTRS) el?.removeAttribute?.(attr);
      }
      taggedNodes.clear();
    }

    function decorate() {
      if (disposed || !enabled || !doc) return;
      if (doc.documentElement?.getAttribute?.('data-agy-sidebar-drawers') === '1') {
        doc.documentElement?.removeAttribute?.(ROOT_ATTR);
        clearTags();
        return;
      }
      if (doc.documentElement?.getAttribute?.(ROOT_ATTR) !== '1') doc.documentElement?.setAttribute?.(ROOT_ATTR, '1');

      const nextTags = new Map();
      const mark = (el, attr, val) => {
        if (!el?.setAttribute) return;
        let map = nextTags.get(el);
        if (!map) { map = new Map(); nextTags.set(el, map); }
        map.set(attr, val);
      };

      // Tag leaf labels for native Pinned & Projects headers so CSS ::before icons stay strictly left of text.
      const list = doc.querySelector?.(LIST);
      for (const secEl of list?.querySelectorAll?.('[data-testid="pinned-section-header"],[data-testid="section-header"]') || []) {
        // Some client versions wrap Pinned in a second section header.
        if (secEl.querySelector?.('[data-testid="pinned-section-header"]')) continue;
        const labelEl = findLeafSectionLabel(secEl);
        const iconKind = isPinnedSectionHeader(secEl) ? 'pinned' : isProjectsSectionHeader(secEl) ? 'projects' : '';
        if (!iconKind || !labelEl) continue;
        mark(labelEl, 'data-agy-sec-icon', iconKind);
        if (labelEl.querySelector?.('svg')) mark(labelEl, 'data-agy-sec-icon-btn', '1');
      }

      // Indent Pinned and Projects child rows onto the same +25px plumb line under header text.
      if (list) {
        const firstChild = list.firstElementChild;
        const vContainer = firstChild && firstChild.children?.length > 0
          && !firstChild.hasAttribute?.('data-testid')
          && !firstChild.hasAttribute?.('data-sidebar-row-id')
          ? firstChild
          : list;
        const vRows = [...(vContainer?.children || [])]
          .map((node, idx) => ({ node, idx, y: parseRowTranslateY(node) }))
          .sort((a, b) => (a.y !== null && b.y !== null && a.y !== b.y ? a.y - b.y : a.idx - b.idx))
          .map(entry => entry.node);
        const matchSel = (el, sel) => Boolean(el?.matches?.(sel) || el?.querySelector?.(sel));
        const hasPinHdr = vRows.some(r => matchSel(r, '[data-testid="pinned-section-header"]'));
        const hasSecHdr = vRows.some(r => matchSel(r, '[data-testid="section-header"]'));
        const hasAnyHeader = hasPinHdr || hasSecHdr;
        const hasPinnedRow = vRows.some(r => {
          const rw = r.hasAttribute?.('data-sidebar-row-id') ? r : r.querySelector?.('[data-sidebar-row-id]');
          if (!rw) return false;
          const rid = String(rw.getAttribute?.('data-sidebar-row-id') || '');
          const sid = String(rw.getAttribute?.('data-sidebar-section-id') || '');
          const fid = String(rw.getAttribute?.('data-sidebar-row-folder-id') || '');
          return sid === 'pinned' || rid.endsWith('__pinned') || Boolean(fid);
        });
        let section = !hasAnyHeader ? (hasPinnedRow ? 'pinned' : 'projects') : (!hasPinHdr && hasSecHdr ? 'pinned' : '');
        for (const vRow of vRows) {
          const pinEl = vRow.getAttribute?.('data-testid') === 'pinned-section-header'
            ? vRow
            : vRow.querySelector?.('[data-testid="pinned-section-header"]');
          if (pinEl) {
            section = 'pinned';
            continue;
          }
          const secEl = vRow.getAttribute?.('data-testid') === 'section-header'
            ? vRow
            : vRow.querySelector?.('[data-testid="section-header"]');
          if (secEl) {
            section = isPinnedSectionHeader(secEl) ? 'pinned' : (isProjectsSectionHeader(secEl) ? 'projects' : '');
            continue;
          }
          if (section === 'projects') mark(vRow, 'data-agy-proj-indent', '1');
          else if (section === 'pinned') mark(vRow, 'data-agy-pinned-indent', '1');
        }
      }

      // Collapse the empty divider/padding seam strictly between the nav container and conversation-list-sidebar.
      const nav = doc.querySelector?.('[data-testid="sidebar-navigation-items"]');
      if (nav?.parentElement && list) {
        const navChain = [];
        for (let cur = nav.parentElement; cur && cur !== doc.body; cur = cur.parentElement) {
          navChain.push(cur);
        }
        let lca = null;
        const listChain = [];
        for (let cur = list; cur && cur !== doc.body; cur = cur.parentElement) {
          if (navChain.includes(cur)) { lca = cur; break; }
          listChain.push(cur);
        }
        if (lca) {
          const navBranch = navChain[navChain.indexOf(lca) - 1] || null;
          const listBranch = listChain[listChain.length - 1] || null;
          for (const el of navChain) {
            if (el === lca) break;
            mark(el, 'data-agy-uniform-nav-host', '1');
          }
          for (const el of listChain) {
            mark(el, 'data-agy-uniform-list-host', '1');
          }
          if (navBranch && listBranch && lca.children) {
            let between = false;
            for (const sib of [...lca.children]) {
              if (sib === navBranch) { between = true; continue; }
              if (sib === listBranch) break;
              if (!between) continue;
              const hasText = Boolean(String(sib.textContent || '').trim());
              const interactive = 'button,a,input,textarea,select,[role="button"],[tabindex],[contenteditable="true"]';
              const hasInteractive = sib.matches?.(interactive) || sib.querySelector?.(interactive);
              if (!hasText && !hasInteractive) mark(sib, 'data-agy-uniform-sep', '1');
            }
          }
        }
      }

      for (const el of [...taggedNodes]) {
        const desired = nextTags.get(el);
        for (const attr of UNIFORM_ATTRS) {
          if (!desired || !desired.has(attr)) el.removeAttribute?.(attr);
        }
        if (!desired) taggedNodes.delete(el);
      }
      for (const [el, map] of nextTags) {
        for (const [attr, val] of map) {
          if (el.getAttribute?.(attr) !== val) el.setAttribute(attr, val);
        }
        taggedNodes.add(el);
      }
    }

    function scheduleDecorate() {
      if (disposed || !enabled || rescanTimer != null) return;
      rescanTimer = setTimeout(() => {
        rescanTimer = null;
        if (!disposed && enabled) decorate();
      }, 24);
    }

    function ensureMounted() {
      if (!doc) return;
      if (!styleEl && doc.head) {
        for (const s of doc.querySelectorAll?.('style[data-agy-sidebar-uniform-style]') || []) s.remove?.();
        styleEl = doc.createElement('style');
        styleEl.setAttribute('data-agy-sidebar-uniform-style', '1');
        styleEl.textContent = STYLE_CSS;
        doc.head.appendChild(styleEl);
      }
      if (!observer && typeof MutationObserver === 'function' && doc.body) {
        // Streamed replies also change the document body. Only sidebar mutations
        // and replacement of the navigation or list require a new scan.
        const anchors = LIST + ',[data-testid="sidebar-navigation-items"]';
        const hasAnchor = el => el?.matches?.(anchors) || el?.querySelector?.(anchors);
        observer = new MutationObserver(records => {
          if (records.some(({ target, addedNodes, removedNodes }) =>
            target?.closest?.(anchors + ',[data-agy-uniform-nav-host],[data-agy-uniform-list-host],[data-agy-uniform-sep]')
            || [...addedNodes, ...removedNodes].some(hasAnchor)
          )) scheduleDecorate();
        });
        observer.observe(doc.body, { childList: true, subtree: true });
      }
      if (!scrollAc && typeof doc.addEventListener === 'function') {
        scrollAc = typeof AbortController === 'function' ? new AbortController() : null;
        const onScroll = event => {
          if (event?.target?.closest?.(LIST)) scheduleDecorate();
        };
        if (scrollAc) {
          doc.addEventListener('scroll', onScroll, { capture: true, passive: true, signal: scrollAc.signal });
        } else {
          doc.addEventListener('scroll', onScroll, true);
          scrollAc = { abort: () => doc.removeEventListener?.('scroll', onScroll, true) };
        }
      }
    }

    function teardownDom() {
      if (rescanTimer != null) {
        clearTimeout(rescanTimer);
        rescanTimer = null;
      }
      observer?.disconnect?.();
      observer = null;
      scrollAc?.abort?.();
      scrollAc = null;
      styleEl?.remove?.();
      styleEl = null;
      for (const s of doc?.querySelectorAll?.('style[data-agy-sidebar-uniform-style]') || []) s.remove?.();
      doc?.documentElement?.removeAttribute?.(ROOT_ATTR);
      clearTags();
    }

    function sync({ enabled: nextEnabled } = {}) {
      if (disposed) return;
      const boolNext = Boolean(nextEnabled);
      const changed = enabled !== boolNext;
      enabled = boolNext;
      if (enabled) {
        ensureMounted();
        if (changed) decorate();
        else scheduleDecorate();
      } else if (changed || styleEl || taggedNodes.size || doc?.documentElement?.getAttribute?.(ROOT_ATTR) === '1'
        || doc?.querySelector?.('style[data-agy-sidebar-uniform-style]')) {
        teardownDom();
      }
    }

    const api = {
      sync,
      decorate,
      dispose() {
        if (disposed) return;
        disposed = true;
        enabled = false;
        if (doc && doc[ACTIVE_KEY] === api) delete doc[ACTIVE_KEY];
        teardownDom();
      }
    };
    if (doc) doc[ACTIVE_KEY] = api;
    return api;
  };
})();
