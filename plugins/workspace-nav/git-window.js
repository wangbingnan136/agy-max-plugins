(() => {
  // Composer Git pill and its read-only status/diff popover.
  globalThis.__agyCreateWorkspaceGit = function createWorkspaceGit(env) {
    const R = env.R, h = env.h;
    const adapter = env.adapter, request = env.request;
    const uiText = env.uiText, t = env.t;
    const options = () => env.options() || {};
    let disposed = false;
    const gitSnapshots = new Map();
    let lastGitPollAt = 0, loadingGitKey = '';
    const offHooks = [];
    const styleEl = document.createElement?.('style');
    if (styleEl) {
      styleEl.dataset.agyWorkspaceGitStyle = '1';
      styleEl.textContent = `
      @container agy-under-strip (max-width: 380px){
        .agy-composer-under-strip [data-testid="agy-git-status-trigger"] .agy-git-branch-label{display:none}
      }
      @container agy-under-strip (max-width: 220px){
        .agy-composer-under-strip [data-testid="agy-git-status-trigger"] .agy-git-stats-label{display:none}
      }
      .agy-git-diff-box{margin:6px 0 8px;border-radius:12px;border:0.5px solid var(--border);background:color-mix(in srgb,var(--secondary) 55%,var(--background));overflow:auto;max-height:240px;font-family:var(--font-mono,ui-monospace,"SF Mono",Menlo,monospace);font-size:11.5px;line-height:1.5}
      .agy-git-diff-line{padding:0 10px;white-space:pre;min-width:max-content}
      .agy-git-diff-line[data-kind=add]{background:color-mix(in srgb,var(--success) 14%,transparent);color:color-mix(in srgb,var(--success) 82%,var(--foreground))}
      .agy-git-diff-line[data-kind=del]{background:color-mix(in srgb,var(--error) 14%,transparent);color:color-mix(in srgb,var(--error) 82%,var(--foreground))}
      .agy-git-diff-line[data-kind=hunk]{background:color-mix(in srgb,var(--primary) 10%,transparent);color:var(--muted-foreground)}
      `;
      document.head?.appendChild?.(styleEl);
    }

    function GitBranchIcon({ size = 15 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'shrink-0', 'aria-hidden': true },
        h('line', { x1: 6, y1: 3, x2: 6, y2: 15 }),
        h('circle', { cx: 18, cy: 6, r: 3 }),
        h('circle', { cx: 6, cy: 18, r: 3 }),
        h('path', { d: 'M18 9a9 9 0 0 1-9 9' }));
    }

    function gitKeyFor(conversationId, source, wsUri = adapter.workspaceUri?.(conversationId, source) || '') {
      return wsUri.replace(/^file:\/\/\/[A-Z]:/i, drive => drive.toLowerCase()) || (conversationId ? `cid:${conversationId}` : '');
    }

    async function refreshGitStatus(conversationId = env.currentId?.() || '', source = null, { force = false } = {}) {
      if (disposed || !options().enabled || !options().gitStatusPill) return null;
      const wsUri = adapter.workspaceUri?.(conversationId, source) || '';
      const key = gitKeyFor(conversationId, source, wsUri);
      if (!key) return null;
      if (!force && loadingGitKey === key) return gitSnapshots.get(key) || null;
      loadingGitKey = key;
      lastGitPollAt = Date.now();
      try {
        const res = await request('git.status', { conversationId, workspaceUri: wsUri, force });
        if (res && typeof res === 'object') {
          if (res.ok !== false || !gitSnapshots.has(key)) {
            gitSnapshots.set(key, res);
            if (gitSnapshots.size > 20) gitSnapshots.delete(gitSnapshots.keys().next().value);
          }
          env.emit?.();
        }
        return res;
      } catch {
        return null;
      } finally {
        if (loadingGitKey === key) loadingGitKey = '';
      }
    }

    function GitStatusPopover({ info, conversationId, source }) {
      const [expandedPath, setExpandedPath] = R.useState('');
      const [diffMap, setDiffMap] = R.useState({});
      const [loadingPath, setLoadingPath] = R.useState('');
      const [refreshing, setRefreshing] = R.useState(false);
      const wsUri = adapter.workspaceUri?.(conversationId, source) || info.repoUri || '';
      const toggleDiff = async item => {
        if (expandedPath === item.path) { setExpandedPath(''); return; }
        setExpandedPath(item.path);
        if (diffMap[item.path]) return;
        setLoadingPath(item.path);
        try {
          const res = await request('git.diff', { conversationId, workspaceUri: wsUri, path: item.path, status: item.status });
          setDiffMap(prev => ({ ...prev, [item.path]: res }));
        } catch (error) {
          setDiffMap(prev => ({ ...prev, [item.path]: { error: error.message } }));
        } finally {
          setLoadingPath(cur => cur === item.path ? '' : cur);
        }
      };
      const attachItem = async (e, item) => {
        e.stopPropagation();
        try {
          const res = await request('file.attach', { uri: item.uri, isDirectory: false, source: 'git' });
          await adapter.attachFileToComposer?.(res, source);
        } catch (error) {
          env.notify?.({ title: t('引用到输入框失败'), message: error.message, tag: 'agy-file-action-error' });
        }
      };
      const openItemEditor = async (e, item) => {
        e.stopPropagation();
        try {
          await request('file.openEditor', { uri: item.uri, source: 'git' });
        } catch (error) {
          env.notify?.({ title: uiText('在编辑器中打开失败', 'Failed to open in editor'), message: error.message, tag: 'agy-file-action-error' });
        }
      };
      const doRefresh = async () => {
        setRefreshing(true);
        setDiffMap({});
        try { await refreshGitStatus(conversationId, source, { force: true }); } finally { setRefreshing(false); }
      };
      const statusTone = st => st === 'A' || st === '?' ? 'var(--success)' : st === 'D' || st === 'U' ? 'var(--error)' : 'var(--warning)';
      const renderPatch = diffEntry => {
        if (!diffEntry) return h('div', { className: 'px-2 py-2 text-xs text-muted-foreground' }, uiText('正在读取差异…', 'Loading diff…'));
        if (diffEntry.error) return h('div', { className: 'px-2 py-2 text-xs text-error' }, diffEntry.error);
        if (diffEntry.binary) return h('div', { className: 'px-2 py-2 text-xs text-muted-foreground' }, uiText('二进制文件，不支持文本差异预览', 'Binary file'));
        if (!diffEntry.patch) return h('div', { className: 'px-2 py-2 text-xs text-muted-foreground' }, uiText('无文本行差异', 'No line changes'));
        const lines = String(diffEntry.patch).split('\n').filter((_, i, arr) => !(i === arr.length - 1 && !arr[i]));
        return h('div', { className: 'agy-git-diff-box', 'data-testid': 'agy-git-diff-preview' },
          ...lines.map((line, i) => {
            const kind = (line.startsWith('+') && !line.startsWith('+++')) ? 'add'
              : (line.startsWith('-') && !line.startsWith('---')) ? 'del'
              : line.startsWith('@@') ? 'hunk' : 'ctx';
            return h('div', { key: i, className: 'agy-git-diff-line', 'data-kind': kind }, line || ' ');
          }), diffEntry.truncated && h('div', { className: 'px-2 py-1 text-[11px] text-muted-foreground border-t border-border' }, uiText('差异较长，仅展示前段预览', 'Diff truncated for preview')));
      };

      return h('div', { className: 'flex flex-col pb-1', 'data-testid': 'agy-git-details' },
        h('div', { className: 'flex items-center justify-between gap-2 px-2 pt-1.5 pb-1.5 border-b border-border' },
          h('div', { className: 'flex items-center gap-1.5 min-w-0' },
            h(GitBranchIcon),
            h('span', { className: 'text-sm font-semibold text-foreground truncate', title: info.branch }, info.branch),
            (info.ahead > 0 || info.behind > 0) && h('span', { className: 'text-[11px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground tabular-nums shrink-0' }, `${info.ahead > 0 ? `↑${info.ahead}` : ''}${info.ahead > 0 && info.behind > 0 ? ' ' : ''}${info.behind > 0 ? `↓${info.behind}` : ''}`)),
          h('div', { className: 'flex items-center gap-2 shrink-0 tabular-nums text-xs' },
            info.changedCount > 0 && h('span', { className: 'text-muted-foreground' }, uiText(`${info.changedCount} 个文件`, `${info.changedCount} files`)),
            (info.additions > 0 || info.deletions > 0) && h('span', { className: 'inline-flex items-center gap-1 font-medium' },
              h('span', { style: { color: 'var(--success)' } }, `+${info.additions}`),
              h('span', { style: { color: 'var(--error)' } }, `-${info.deletions}`)),
            h('button', {
              type: 'button',
              title: uiText('刷新 Git 状态', 'Refresh Git status'),
              'aria-label': uiText('刷新 Git 状态', 'Refresh Git status'),
              'data-testid': 'agy-git-refresh-btn',
              disabled: refreshing,
              onClick: () => { void doRefresh(); },
              className: 'inline-flex items-center justify-center w-6 h-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer'
            }, h(dq, { name: 'refresh', size: 15 })))),
        info.changedCount === 0
          ? h('div', { className: 'px-3 py-4 text-center text-xs text-muted-foreground', 'data-testid': 'agy-git-clean' }, uiText('工作区干净，暂无未提交改动', 'Working tree clean'))
          : h('div', { className: 'flex flex-col max-h-80 overflow-y-auto pt-1', 'data-testid': 'agy-git-file-list' },
              ...(info.files || []).map(item => {
                const isOpen = expandedPath === item.path;
                return h('div', { key: item.path, className: 'flex flex-col px-1' },
                  h('div', {
                    role: 'button',
                    tabIndex: 0,
                    'data-testid': 'agy-git-file-row',
                    'data-path': item.path,
                    onClick: () => { void toggleDiff(item); },
                    onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void toggleDiff(item); } },
                    title: uiText('点击展开或收起只读 Diff 预览', 'Click to toggle read-only diff preview'),
                    className: 'flex items-center gap-1.5 px-1.5 py-1 rounded-md hover:bg-secondary/75 cursor-pointer text-xs min-w-0'
                  },
                    h('span', { className: 'font-mono font-semibold w-3.5 text-center shrink-0', style: { color: statusTone(item.status), fontSize: 11 } }, item.status),
                    h('span', { className: 'flex-1 min-w-0 truncate text-foreground', title: item.path }, item.path),
                    (item.additions > 0 || item.deletions > 0) && h('span', { className: 'inline-flex items-center gap-1 tabular-nums shrink-0 text-[11px]' },
                      item.additions > 0 && h('span', { style: { color: 'var(--success)' } }, `+${item.additions}`),
                      item.deletions > 0 && h('span', { style: { color: 'var(--error)' } }, `-${item.deletions}`)),
                    h('button', {
                      type: 'button',
                      title: t('引用到输入框'),
                      'aria-label': t('引用到输入框'),
                      'data-testid': 'agy-git-attach-btn',
                      onClick: e => { void attachItem(e, item); },
                      className: 'inline-flex items-center justify-center w-5 h-5 rounded text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0 cursor-pointer'
                    }, h(dq, { name: 'attach_file', size: 14 })),
                    !env.isSsh?.() && h('button', {
                      type: 'button',
                      title: uiText('在编辑器中打开', 'Open in editor'),
                      'aria-label': uiText('在编辑器中打开', 'Open in editor'),
                      'data-testid': 'agy-git-open-editor-btn',
                      onClick: e => { void openItemEditor(e, item); },
                      className: 'inline-flex items-center justify-center w-5 h-5 rounded text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0 cursor-pointer'
                    }, h(dq, { name: 'code', size: 14 }))),
                  isOpen && renderPatch(loadingPath === item.path ? null : diffMap[item.path]));
              }),
              info.truncatedFiles && h('div', { className: 'px-2 py-1 text-[11px] text-muted-foreground text-center' }, uiText('仅展示前 120 个变更文件', 'Showing first 120 changed files'))));
    }

    function GitStatusPill({ conversationId, source }) {
      env.useRevision();
      if (!options().enabled || !options().gitStatusPill) return null;
      const key = gitKeyFor(conversationId, source);
      const info = key ? gitSnapshots.get(key) : null;
      if (!info?.isRepo || info.ok === false) return null;
      const dirty = info.changedCount > 0;
      const hasLineStats = info.additions > 0 || info.deletions > 0;
      const tip = dirty
        ? uiText(`分支 ${info.branch} / ${info.changedCount} 个未提交改动 (+${info.additions} -${info.deletions})`, `Branch ${info.branch} / ${info.changedCount} uncommitted changes (+${info.additions} -${info.deletions})`)
        : uiText(`分支 ${info.branch}（工作区干净）`, `Branch ${info.branch} (clean)`);
      return h(HC, { placement: 'top-start', disableMobileSheet: false },
        h(IC, { asChild: true }, h(Uy, {
          variant: 'ghost', size: 'sm', type: 'button',
          'aria-label': uiText('Git 仓库状态', 'Git status'),
          'data-testid': 'agy-git-status-trigger',
          title: tip,
          onClick: () => { void refreshGitStatus(conversationId, source, { force: true }); },
          className: 'agy-under-trigger gap-1.5 text-muted-foreground max-w-[320px] whitespace-nowrap overflow-hidden shrink min-w-0'
        },
          h(GitBranchIcon, { size: 13.5 }),
          h('span', { className: 'text-xs truncate max-w-[180px] agy-git-branch-label' }, info.branch),
          dirty && h('span', { className: 'inline-flex items-center gap-1 text-xs tabular-nums font-medium shrink-0 agy-git-stats-label' },
            hasLineStats
              ? h(R.Fragment, null,
                  h('span', { style: { color: 'var(--success)' } }, `+${info.additions}`),
                  h('span', { style: { color: 'var(--error)' } }, `-${info.deletions}`))
              : h('span', { className: 'text-foreground' }, `${info.changedCount}`)))),
        h(JC, { className: '!w-96 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-git-popover', 'aria-label': uiText('Git 仓库状态', 'Git status'), role: 'dialog' },
          h(GitStatusPopover, { info, conversationId, source })));
    }

    offHooks.push(globalThis.__agyModuleBus?.onHook?.('conversation.refreshed', 'workspace-nav', (_value, ctx) => {
      const current = options();
      if (disposed || !current.enabled || !current.gitStatusPill) return _value;
      const id = ctx?.id || env.currentId?.() || '';
      const activeCard = document.querySelector('.surface-composer-card');
      const key = gitKeyFor(id, activeCard);
      if (key && (!gitSnapshots.has(key) || Date.now() - lastGitPollAt >= 8000)) void refreshGitStatus(id, activeCard);
      return _value;
    }));

    function renderPill(kit, ctx = {}) {
      const conversationId = ctx.conversationId || '';
      const key = gitKeyFor(conversationId, ctx.source || null);
      const info = key ? gitSnapshots.get(key) : null;
      if (!info?.isRepo || info.ok === false) return null;
      return h(GitStatusPill, { conversationId, source: ctx.source || null });
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      styleEl?.remove?.();
      for (const off of offHooks.splice(0)) { try { off?.(); } catch {} }
      gitSnapshots.clear();
    }
    return { renderPill, refreshGitStatus, dispose };
  };

  // The Git pill is a composer item docked to the strip's left group.
  const bus = globalThis.__agyModuleBus;
  if (bus?.registerComposerItem) {
    bus.registerComposerItem('workspace-nav', {
      id: 'git-pill',
      order: 10,
      placement: 'left',
      render: (kit, ctx) => {
        const current = kit.options?.() || {};
        if (!current.enabled || !current.gitStatusPill) return null;
        return globalThis.__agyWorkspaceGit?.renderPill?.(kit, ctx) || null;
      }
    });
  }
})();
