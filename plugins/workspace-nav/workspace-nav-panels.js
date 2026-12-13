(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus) return;

  const labelText = (zh, en) => {
    const lang = globalThis.__agyPowertools?.settings?.language || 'zh-CN';
    const svc = globalThis.__agyModuleBus?.getService?.('ui-text');
    if (svc?.uiText) return svc.uiText(zh, en, lang);
    return lang === 'en' || lang === 'ja' ? en : zh;
  };

  let savedSearchState = { query: '', project: 'all', scope: 'all', includeArchived: false, results: [], scanned: 0, truncated: false };

  function SessionSearch(api) {
    const { R, h, text, t, Select, Uy, time, icon, card, env } = api;
    api.useData();
    const opts = env.options() || {};
    const inputRef = R.useRef(null);
    const seqRef = R.useRef(0);
    const [query, setQuery] = R.useState(() => savedSearchState.query);
    const [project, setProject] = R.useState(() => savedSearchState.project);
    const [scope, setScope] = R.useState(() => savedSearchState.scope);
    const [includeArchived, setIncludeArchived] = R.useState(() => savedSearchState.includeArchived);
    const [results, setResults] = R.useState(() => savedSearchState.results);
    const [scanned, setScanned] = R.useState(() => savedSearchState.scanned);
    const [truncated, setTruncated] = R.useState(() => savedSearchState.truncated);
    const [searching, setSearching] = R.useState(false);
    const [err, setErr] = R.useState('');
    const [copyResult, setCopyResult] = R.useState(null);
    const dir = env.adapter?.conversationDirectory?.() || { projects: [], byId: {}, subagentIds: [] };
    const focusTrigger = env.searchFocusSeq?.() || 0;
    R.useEffect(() => { inputRef.current?.focus?.(); inputRef.current?.select?.(); }, [focusTrigger]);
    R.useEffect(() => {
      savedSearchState = { query, project, scope, includeArchived, results, scanned, truncated };
    }, [query, project, scope, includeArchived, results, scanned, truncated]);
    R.useEffect(() => {
      const q = query.trim();
      const validLen = Boolean(q && (/[^\x00-\x7f]/.test(q) || q.length >= 2));
      if (!validLen) {
        seqRef.current++;
        setSearching(false);
        setErr('');
        setResults([]);
        setScanned(0);
        setTruncated(false);
        return;
      }
      const seq = ++seqRef.current;
      setSearching(true);
      const timer = setTimeout(async () => {
        try {
          const freshDir = env.adapter?.conversationDirectory?.() || { projects: [], byId: {}, subagentIds: [] };
          let conversationIds;
          const excludeSet = new Set(freshDir.subagentIds || []);
          if (!includeArchived) {
            for (const [cid, meta] of Object.entries(freshDir.byId || {})) {
              if (meta?.archived) excludeSet.add(cid);
            }
          }
          if (project !== 'all') {
            const bucket = (freshDir.projects || []).find(p => p.id === project);
            conversationIds = (bucket?.conversationIds || []).filter(cid => !excludeSet.has(cid));
            if (!conversationIds.length) {
              if (seq === seqRef.current) { setResults([]); setScanned(0); setTruncated(false); setErr(''); setSearching(false); }
              return;
            }
          }
          const res = await env.request('sessions.search', {
            query: q,
            scope,
            ...(conversationIds ? { conversationIds } : { excludeIds: [...excludeSet].slice(0, 500) })
          });
          if (seq !== seqRef.current) return;
          setResults(Array.isArray(res?.results) ? res.results : []);
          setScanned(Number(res?.scannedConversations || 0));
          setTruncated(Boolean(res?.truncated));
          setErr('');
        } catch (e) {
          if (seq === seqRef.current) setErr(e?.message || text('搜索失败', 'Search failed'));
        } finally {
          if (seq === seqRef.current) setSearching(false);
        }
      }, 180);
      return () => clearTimeout(timer);
    }, [query, project, scope, includeArchived]);

    const kindLabel = kind => kind === 'prompt' ? text('提问', 'Prompt')
      : kind === 'response' ? text('回复', 'Reply')
      : kind === 'code' ? text('代码', 'Code')
      : kind === 'command' ? text('命令', 'Command')
      : text('输出', 'Output');
    const renderSnippet = hit => {
      const s = String(hit.snippet || '');
      const idx = Number(hit.matchIndex);
      const len = Number(hit.matchLength);
      if (!Number.isInteger(idx) || idx < 0 || !Number.isInteger(len) || len <= 0 || idx + len > s.length) return s;
      return h(R.Fragment, null, s.slice(0, idx), h('mark', { className: 'pt-search-mark' }, s.slice(idx, idx + len)), s.slice(idx + len));
    };
    const isMac = env.isMac ?? (typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || ''));
    const shortcutHint = isMac ? '⌘⌥F' : 'Ctrl+Alt+F';
    const projectItems = [['all', text('全部项目', 'All projects')], ...(dir.projects || []).map(p => [p.id, p.label])];
    const scopeItems = [['all', text('全部内容', 'All content')], ['text', text('对话正文', 'Messages')], ['code', text('代码与命令', 'Code & commands')]];
    const qTrim = query.trim();
    const readyQuery = Boolean(qTrim && (/[^\x00-\x7f]/.test(qTrim) || qTrim.length >= 2));

    return h('div', { className: 'pt-stack', 'data-testid': 'agy-session-search-panel' },
      h('div', { className: 'pt-row' },
        h('label', { className: 'pt-search' },
          icon('search', 16),
          h('input', {
            ref: inputRef,
            type: 'search',
            value: query,
            onChange: e => setQuery(e.target.value),
            placeholder: text('搜索历史会话的提问、回复、代码块与终端命令…', 'Search prompts, replies, code blocks, and terminal commands…'),
            'aria-label': text('搜索历史会话', 'Search session history'),
            'data-testid': 'agy-session-search-input'
          }),
          opts.sessionSearchShortcut && h('span', { className: 'pt-search-kbd' }, shortcutHint)),
        h('div', { className: 'pt-toolbar' },
          projectItems.length > 1 && h(Select, { value: projectItems.some(([k]) => k === project) ? project : 'all', onChange: setProject, label: text('项目范围', 'Project'), testId: 'agy-session-search-project', items: projectItems }),
          h(Select, { value: scope, onChange: setScope, label: text('匹配范围', 'Scope'), testId: 'agy-session-search-scope', items: scopeItems }),
          h('label', { className: 'pt-acct-autoswitch', style: { cursor: 'pointer', userSelect: 'none' } },
            h('input', { type: 'checkbox', checked: includeArchived, onChange: e => setIncludeArchived(e.target.checked), 'data-testid': 'agy-session-search-archived' }),
            h('span', null, text('含已归档', 'Include archived'))))),
      err && h('div', { role: 'alert', className: 'pt-proxy-feedback', 'data-tone': 'error' }, err),
      card(
        readyQuery
          ? (searching ? text('正在检索历史会话…', 'Searching transcripts…') : text(`找到 ${results.length} 条匹配${truncated ? '（已达单次显示上限）' : ''}`, `${results.length} matches${truncated ? ' (limit reached)' : ''}`))
          : text('会话全文检索', 'Full-text session search'),
        !readyQuery
          ? h('div', { className: 'p-6 text-center pt-muted', 'data-testid': 'agy-session-search-empty' }, text('输入至少 2 个英文字符或 1 个中文字符，即可秒搜全部历史对话、代码片段与执行过的终端命令。', 'Enter at least 2 ASCII characters or 1 CJK character to search across historical messages, code blocks, and terminal commands.'))
          : (!searching && !results.length)
            ? h('div', { className: 'p-6 text-center pt-muted', 'data-testid': 'agy-session-search-no-results' }, text(`在已扫描的 ${scanned} 个会话中未找到匹配内容`, `No matches found across ${scanned} scanned conversations`))
            : h('div', { className: 'pt-search-list', 'data-testid': 'agy-session-search-results' },
                ...results.map((hit, idx) => {
                  const meta = dir.byId?.[hit.conversationId];
                  const convTitle = meta?.title || hit.fallbackTitle || hit.conversationId;
                  const projLabel = meta?.projectName || '';
                  const key = `${hit.conversationId}:${hit.stepIndex}:${idx}`;
                  const mono = hit.kind === 'code' || hit.kind === 'command' || hit.kind === 'output';
                  return h('div', {
                    key,
                    role: 'button',
                    tabIndex: 0,
                    className: 'pt-search-item',
                    'data-testid': 'agy-session-search-hit',
                    'data-conversation-id': hit.conversationId,
                    'data-turn': hit.turnNumber != null ? String(hit.turnNumber) : '',
                    onClick: () => env.jumpToSearchHit?.({ ...hit, projectId: meta?.projectId || '' }),
                    onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); env.jumpToSearchHit?.({ ...hit, projectId: meta?.projectId || '' }); } }
                  },
                    h('div', { className: 'pt-search-main' },
                      h('div', { className: 'pt-search-meta' },
                        projLabel && h('span', { className: 'pt-search-badge' }, projLabel),
                        h('span', { className: 'pt-search-title', title: convTitle }, convTitle),
                        h('span', { className: 'pt-search-badge', 'data-kind': hit.kind }, hit.turnNumber != null ? `#${hit.turnNumber} ${kindLabel(hit.kind)}` : kindLabel(hit.kind)),
                        meta?.archived && h('span', { className: 'pt-search-badge' }, text('已归档', 'Archived')),
                        h('span', { className: 'pt-muted tabular-nums', style: { marginLeft: 'auto' } }, time(hit.timestampMs))),
                      h('div', { className: 'pt-search-snippet', 'data-mono': mono ? 'true' : undefined }, renderSnippet(hit))),
                    hit.copyText && h(Uy, {
                      variant: 'secondary',
                      size: 'sm',
                      type: 'button',
                      className: 'shrink-0',
                      'data-testid': 'agy-session-search-copy',
                      'aria-live': 'polite',
                      onClick: async e => {
                        e.stopPropagation();
                        const result = { key, ok: false };
                        try {
                          await navigator.clipboard.writeText(hit.copyText);
                          result.ok = true;
                        } catch {}
                        setCopyResult(result);
                        setTimeout(() => setCopyResult(cur => cur === result ? null : cur), 1600);
                      }
                    }, copyResult?.key === key
                      ? (copyResult.ok ? t('已复制') : text('复制失败', 'Copy failed'))
                      : (hit.kind === 'command' ? text('复制命令', 'Copy cmd') : text('复制代码', 'Copy code'))));
                })),
        readyQuery && scanned > 0 ? h('span', { className: 'pt-muted tabular-nums' }, text(`已扫描 ${scanned} 个会话`, `Scanned ${scanned} chats`)) : null));
  }

  function Diagnostics(props) {
    const api = props;
    const active = props.active;
    const { R, h, text, t, Uy, XP, Refresh, time, card, icon, env } = api;
    const [hidden, setHidden] = R.useState(null), [mcp, setMcp] = R.useState(null), [guard, setGuard] = R.useState(null), [busy, setBusy] = R.useState(false);
    const [errors, setErrors] = R.useState({}), [copiedPath, setCopiedPath] = R.useState(''), [togglingMcp, setTogglingMcp] = R.useState({});
    const dir = env.adapter?.conversationDirectory?.() || { byId: {}, subagentIds: [] };
    const MCP_STATUS = {
      loaded: ['ok', text('已加载', 'Loaded')],
      'no-tools': ['warning', text('已加载但没有工具', 'Loaded, no tools')],
      stale: ['warning', text('这次启动没加载上', 'Not loaded this start')],
      'never-loaded': ['error', text('从没加载成功过', 'Never loaded')],
      'command-missing': ['error', text('找不到命令', 'Command not found')],
      'bad-config': ['error', text('配置不完整', 'Incomplete config')],
      disabled: ['muted', text('已禁用', 'Disabled')],
      'disabled-running': ['warning', text('已禁用但进程还在跑', 'Disabled but still running')]
    };
    const mcpReason = s => ({
      loaded: text(`${s.toolCount} 个工具，${time(s.loadedAtMs)} 加载`, `${s.toolCount} tools, loaded ${time(s.loadedAtMs)}`),
      'no-tools': text('服务启动了，但没有报告任何工具。', 'The server started but reported no tools.'),
      stale: text(`上次成功加载在 ${time(s.loadedAtMs)}，这次启动没有加载上。检查命令、网络或 Antigravity 的 MCP 设置。`, `Last loaded ${time(s.loadedAtMs)}; not loaded this start. Check the command, network or Antigravity's MCP settings.`),
      'never-loaded': text('Antigravity 从没记录过它的工具。检查命令和参数，或在 Antigravity 的 MCP 设置里看报错。', 'Antigravity never recorded its tools. Check command and args, or see errors in Antigravity MCP settings.'),
      'command-missing': text(`系统里找不到「${s.command}」。常见原因：Node / Python 装在 nvm、conda 里，Antigravity 从程序坞启动时读不到。把 command 改成完整路径就行。`, `"${s.command}" is not on PATH. Often Node/Python live in nvm or conda, which apps launched from the Dock cannot see. Use the full path.`),
      'bad-config': text('缺少 command 或 serverUrl。', 'Missing command or serverUrl.'),
      disabled: '',
      'disabled-running': text(`进程 ${s.pids.join(', ')} 还在跑。重启 Antigravity 可以清掉。`, `Process ${s.pids.join(', ')} is still running; restarting Antigravity clears it.`)
    }[s.status] || '');
    const Tone = ({ tone, children }) => {
      const color = tone === 'ok' ? 'var(--success)' : tone === 'error' ? 'var(--error)' : tone === 'warning' ? 'var(--warning)' : 'var(--muted-foreground)';
      return h('span', { style: { color, fontWeight: 500, whiteSpace: 'nowrap' } }, children);
    };
    const load = async () => {
      setBusy(true);
      const knownIds = [...Object.keys(dir.byId || {}), ...(dir.subagentIds || [])];
      const version = navigator.userAgent.match(/Antigravity\/([0-9.]+)/)?.[1] || '';
      // An empty sidebar list means it has not loaded yet; comparing against it would call every conversation hidden.
      const [h1, m1, g1] = await Promise.allSettled([
        knownIds.length ? env.request('diagnostics.hiddenSessions', { knownIds }, 30000) : Promise.resolve({ notReady: true, sessions: [] }),
        env.request('diagnostics.mcp', {}, 30000),
        env.request('diagnostics.clientVersion', { version }, 30000)
      ]);
      const msg = r => r.status === 'rejected' ? String(r.reason?.message || r.reason) : '';
      setHidden(h1.value || null); setMcp(m1.value || null); setGuard(g1.value || null);
      setErrors({ hidden: msg(h1), mcp: msg(m1), guard: msg(g1) });
      setBusy(false);
    };
    R.useEffect(() => { if (active) void load(); }, [active]);
    const remote = hidden?.remote || mcp?.remote || guard?.remote;
    const mcpRowKey = sv => `${sv.scope || ''}/${sv.plugin || ''}/${sv.name}`;
    const toggleMcp = async (sv, enabled) => {
      const key = mcpRowKey(sv);
      // Per row: each switch refreshes only its own server, so the others stay usable meanwhile.
      if (remote || busy || key in togglingMcp) return;
      setTogglingMcp(prev => ({ ...prev, [key]: enabled }));
      setErrors(prev => ({ ...prev, mcp: '' }));
      try {
        const next = await env.request('diagnostics.toggleMcp', { plugin: sv.plugin || '', name: sv.name, scope: sv.scope || '', enabled }, 30000);
        setMcp(next);
      } catch (e) {
        setErrors(prev => ({ ...prev, mcp: String(e?.message || e) }));
      } finally {
        setTogglingMcp(prev => { const rest = { ...prev }; delete rest[key]; return rest; });
      }
    };
    const anyToggling = Object.keys(togglingMcp).length > 0;
    const errBox = e => e && h('div', { role: 'alert', className: 'pt-alert text-error text-sm' }, e);
    const copyPath = async path => { try { await env.writeClipboardText(path); setCopiedPath(path); } catch {} };
    const inConversation = /^\/c\//.test(location.pathname);
    const probes = [
      [text('插件主界面', 'Plugin UI'), !globalThis.__agyCompatibilityError, globalThis.__agyCompatibilityError || ''],
      [text('侧栏会话列表', 'Sidebar conversation list'), Object.keys(dir.byId || {}).length > 0, ''],
      [text('输入框', 'Composer'), Boolean(document.querySelector('.surface-composer-card')), ''],
      [text('模型选择器', 'Model selector'), Boolean(document.querySelector('[data-testid="model-selector-trigger"]')), ''],
      ...(inConversation ? [[text('对话内容区', 'Conversation view'), Boolean(document.querySelector('[data-testid="conversation-view"]')), '']] : [])
    ];
return h('div',{className:'pt-stack','data-testid':'agy-diagnostics'},
        h('div',{className:'pt-row'},h('span',{className:'pt-muted'},text('检查这台电脑上的 Antigravity 会话、MCP 服务与客户端快照，可直接开启或关闭 MCP 服务。','Check Antigravity conversations, MCP servers, and index snapshots on this computer, and toggle MCP servers.')),
          h(Refresh,{onClick:()=>{if(!anyToggling)void load();},busy:busy||anyToggling,label:text('重新检查','Check again'),testId:'agy-diagnostics-refresh'})),
        remote&&h('div',{className:'pt-acct-warn-box'},text('这是 SSH 远端窗口。诊断只检查本机，请在本机窗口打开。','This is an SSH window. Diagnostics only check this computer; open them from a local window.')),
        card(text('会话找回','Conversation recovery'),h('div',{className:'p-4 pt-stack','data-testid':'agy-hidden-sessions'},
          h('div',{className:'pt-muted text-sm'},text('硬盘上还在、但侧栏看不到的会话（子智能体会话本来就不在侧栏，已排除）。','Conversations still on disk that the sidebar does not show (subagent chats are excluded; they never appear there).')),
          errBox(errors.hidden),
          hidden?.notReady?h('div',{className:'pt-muted'},text('侧栏会话列表还没加载好，稍后点「重新检查」。','The sidebar list has not loaded yet; check again shortly.'))
          :!hidden?h('div',{className:'pt-muted'},busy?text('检查中…','Checking…'):'-')
          :!hidden.sessions.length?h(Tone,{tone:'ok'},text(`没有发现丢失的会话（侧栏认识 ${Object.keys(dir.byId||{}).length} 个会话）。`,`No missing conversations (${Object.keys(dir.byId||{}).length} in the sidebar).`))
          :h(R.Fragment,null,
            h('div',null,text(`找到 ${hidden.sessions.length} 个侧栏外的会话。打不开的话，用「复制 Markdown」把内容拿出来。`,`${hidden.sessions.length} conversations are not in the sidebar. If one will not open, copy it as Markdown.`)),
            h('div',{className:'pt-table-wrap'},h('table',{className:'pt-table'},h('tbody',null,...hidden.sessions.map(sess=>h('tr',{key:sess.id},
              h('td',null,h('div',{className:'pt-label',title:sess.id},sess.title||sess.id),h('div',{className:'pt-muted',style:{fontSize:12}},`${time(sess.updatedAtMs)} · ${(sess.bytes/1048576).toFixed(1)} MB`)),
              h('td',{className:'numeric',style:{whiteSpace:'nowrap'}},
                h(Uy,{variant:'secondary',size:'sm',type:'button','data-testid':'agy-hidden-open',onClick:()=>{void env.navigateToConversation?.(sess.id);}},text('打开','Open')),' ',
                h(Uy,{variant:'ghost',size:'sm',type:'button','data-testid':'agy-hidden-copy',onClick:()=>{void env.copyConversationMarkdown?.(sess.id);}},text('复制 Markdown','Copy Markdown')))))))))) ),
        card(text('MCP 状态','MCP status'),h('div',{className:'p-4 pt-stack','data-testid':'agy-mcp-status'},
          errBox(errors.mcp),
          ...(mcp?.configs||[]).filter(c=>c.error).map(c=>h('div',{key:c.path,className:'pt-acct-warn-box'},
            text(`配置文件写错了，整个文件被跳过：${c.path}${c.error.line?`（第 ${c.error.line} 行附近）`:''}`,`Config file is invalid and skipped: ${c.path}${c.error.line?` (near line ${c.error.line})`:''}`),h('br'),h('code',null,c.error.message))),
          !mcp?h('div',{className:'pt-muted'},busy?text('检查中…','Checking…'):'-')
          :!mcp.servers?.length?h('div',{className:'pt-muted'},text('没有配置任何 MCP 服务。','No MCP servers configured.'))
          :h('div',{className:'pt-table-wrap'},h('table',{className:'pt-table'},
            h('thead',null,h('tr',null,
              ...[text('服务','Server'),text('状态','Status'),text('说明','Details')].map((label,idx)=>h('th',{key:idx},label)),
              h('th',{key:'toggle',className:'numeric'},text('启用','Enabled')))),
            h('tbody',null,...mcp.servers.map(sv=>{
              const rowKey=mcpRowKey(sv);
              const isToggling=rowKey in togglingMcp;
              const [tone,label]=isToggling
                ?['muted',togglingMcp[rowKey]?text('开启中…','Enabling…'):text('关闭中…','Disabling…')]
                :(MCP_STATUS[sv.status]||['muted',sv.status]);
              const reason=mcpReason(sv);
              const extraErr=sv.error&&(sv.status==='never-loaded'||sv.status==='stale')?sv.error:'';
              return h('tr',{key:rowKey,'data-mcp-status':sv.status},
                h('td',null,h('div',{className:'pt-label'},sv.name),h('div',{className:'pt-muted',style:{fontSize:12}},sv.plugin?text(`插件 ${sv.plugin}`,`Plugin ${sv.plugin}`):text('全局配置','Global config'))),
                h('td',null,h(Tone,{tone},label)),
                h('td',{style:{fontSize:12}},reason,extraErr&&h('div',{className:'pt-muted',style:{fontSize:11,marginTop:reason?2:0}},extraErr)),
                h('td',{className:'numeric',style:{whiteSpace:'nowrap'}},
                  h(XP,{
                    checked:isToggling?togglingMcp[rowKey]:!sv.disabled,
                    disabled:Boolean(remote||busy||isToggling),
                    onCheckedChange:next=>{void toggleMcp(sv,Boolean(next));},
                    'aria-label':text(`${sv.disabled?'开启':'关闭'} MCP 服务 ${sv.name}`,`${sv.disabled?'Enable':'Disable'} MCP server ${sv.name}`),
                    'data-testid':`agy-mcp-toggle-${sv.plugin?`${sv.plugin}_`:''}${sv.name}`
                  })));
            }))))) ),
        card(text('客户端升级守护','Client update guard'),h('div',{className:'p-4 pt-stack','data-testid':'agy-upgrade-guard'},
          errBox(errors.guard||guard?.snapshotError),
          h('div',null,text(`当前 Antigravity ${guard?.version||navigator.userAgent.match(/Antigravity\/([0-9.]+)/)?.[1]||'-'}`,`Antigravity ${guard?.version||'-'}`)),
          guard?.lastUpgrade?h('div',{className:'pt-stack'},
            h('div',null,text(`上次升级：${guard.lastUpgrade.from} → ${guard.lastUpgrade.to}（${time(guard.lastUpgrade.atMs)}）`,`Last update: ${guard.lastUpgrade.from} → ${guard.lastUpgrade.to} (${time(guard.lastUpgrade.atMs)})`)),
            guard.lastUpgrade.before
              ?h('div',null,text(`会话文件 ${guard.lastUpgrade.before.files} → ${guard.lastUpgrade.after.files}，会话目录 ${guard.lastUpgrade.before.summaries??'-'} → ${guard.lastUpgrade.after.summaries??'-'}`,`Files ${guard.lastUpgrade.before.files} → ${guard.lastUpgrade.after.files}, index ${guard.lastUpgrade.before.summaries??'-'} → ${guard.lastUpgrade.after.summaries??'-'}`))
              :h('div',{className:'pt-muted'},text('那次升级前还没有快照可比。','No snapshot from before that update.')),
            guard.lastUpgrade.missingCount>0
              ?h('div',{className:'pt-acct-warn-box'},text(`升级前快照里有、现在硬盘上没了的会话 ${guard.lastUpgrade.missingCount} 个：`,`${guard.lastUpgrade.missingCount} conversations in the pre-update snapshot are gone from disk:`),h('br'),guard.lastUpgrade.missing.map(m=>m.title||m.id).join('、'))
              :guard.lastUpgrade.before&&h(Tone,{tone:'ok'},text('会话文件一个没少。','No conversation files are missing.')))
          :h('div',{className:'pt-muted'},text('装上守护后还没遇到过升级。','No update seen since the guard was installed.')),
          h('div',{className:'pt-stack'},h('div',{className:'text-sm font-medium'},text('界面挂载检查（当前页面）','Mount check (this page)')),
            ...probes.map(([label,ok,detail])=>h('div',{key:label,style:{fontSize:13}},h(Tone,{tone:ok?'ok':'warning'},ok?'✓':'⚠'),' ',label,!ok&&h('span',{className:'pt-muted'},` — ${detail||text('当前页面没找到。如果你正开着它，说明新版本改了页面结构。','Not found on this page. If it is open, the new version changed the page structure.')}`)))),
          h('div',{className:'pt-stack'},h('div',{className:'text-sm font-medium'},text('会话目录快照（每天一份，保留 3 份；插件不会自动写回 Antigravity）','Index snapshots (daily, keeps 3; never written back automatically)')),
            !(guard?.snapshots||[]).length?h('div',{className:'pt-muted'},text('还没有快照。','No snapshots yet.'))
            :guard.snapshots.map(sn=>h('div',{key:sn.path,style:{fontSize:13,display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}},
              h('span',null,`${time(sn.atMs)} · ${sn.version} · ${text(`${sn.files} 个会话文件 / 目录 ${sn.summaries??'-'} 条`,`${sn.files} files / ${sn.summaries??'-'} index rows`)}`),
              h(Uy,{variant:'ghost',size:'sm',type:'button','data-testid':'agy-snapshot-copy-path',onClick:()=>{void copyPath(sn.path);}},copiedPath===sn.path?text('已复制路径','Path copied'):text('复制路径','Copy path'))))))));
  }

  // Test seam: the components are plain render functions over an api object.
  globalThis.__agyWorkspacePanels = { SessionSearch, Diagnostics };

  const panelApi = kit => ({
    R: kit.R, h: kit.h, text: kit.text, t: kit.t, Select: kit.Select, Uy: kit.Uy, XP: kit.XP, Refresh: kit.Refresh,
    time: kit.time, icon: kit.icon, card: kit.card, env: kit.env, useData: kit.useData, isMac: kit.env?.isMac
  });

  bus.registerTab('workspace-nav', {
    id: 'search',
    order: 900,
    wide: 'search',
    label: () => labelText('会话搜索', 'Search'),
    hidden: kit => !(kit.env?.options?.() || {}).sessionSearch,
    render: kit => kit.h(SessionSearch, panelApi(kit))
  });
  bus.registerTab('workspace-nav', {
    id: 'diagnostics',
    order: 910,
    label: () => labelText('诊断', 'Diagnostics'),
    render: (kit, ctx) => kit.h(Diagnostics, { ...panelApi(kit), active: ctx?.active !== false })
  });

  const drawerCardsToggle = (kit, ctx, options) => {
    const lg = options.language || 'zh-CN';
    const lbl = lg === 'en' ? 'Sidebar project drawers & expand/collapse all' : lg === 'ja' ? 'サイドバーのプロジェクトドロワーと一括開閉' : lg === 'yue' ? '側欄項目抽屜卡片同一鍵收放' : kit.text('侧栏项目抽屉卡片与一键收放', 'Sidebar project drawers & expand/collapse all');
    const desc = lg === 'en' ? 'Group pinned items and projects into rounded drawer cards with one-click expand/collapse.' : lg === 'ja' ? 'ピン留めとプロジェクトを角丸カードに整理し一括開閉スイッチを追加します。' : lg === 'yue' ? '將置頂同項目收納為圓角抽屜卡片並提供一鍵展開收合。' : kit.text('将左侧置顶与项目收纳为圆角抽屉卡，支持一键展开或折叠。', 'Group pinned items and projects into rounded drawer cards with one-click expand/collapse.');
    return ctx.toggle('sidebarDrawerCards', lbl, desc);
  };

  bus.registerSettingsGroup('workspace-nav', {
    id: 'workspace-nav',
    order: 30,
    aliases: { sidebar: 'sidebar', workbench: 'files' },
    groups: [
      {
        id: 'sidebar',
        label: ctx => ctx.text('项目、置顶与铃铛', 'Projects & Bell'),
        render: (kit, ctx) => {
          const options = kit.env.options() || {};
          const filtering = ctx.isFilteringAll;
          const h = kit.h;
          return ctx.settingsSection(ctx.text('侧栏项目与运行提醒', 'Sidebar projects & active alerts'), h(ctx.TP, null,
            ctx.toggle('sidebarProjectPin', ctx.text('侧栏项目置顶', 'Sidebar project pinning'), ctx.text('支持将常用项目置顶到顶部「置顶」区域统一展示。', 'Pin frequently used projects into the top Pinned section.')),
            drawerCardsToggle(kit, ctx, options),
            h(ctx.UP, {
              label: ctx.text('项目默认显示会话数', 'Conversations per project'),
              description: ctx.text('超出条数自动收起至「查看全部」。', 'Collapse older chats beyond this count into "See all".'),
              'data-testid': 'agy-setting-row-sidebarProjectLimit',
              rightElement: h(ctx.Select, {
                value: options.sidebarProjectLimit,
                onChange: limit => { void kit.env.change({ sidebarProjectLimit: Number(limit) }); },
                label: ctx.text('项目默认显示会话数', 'Conversations per project'),
                testId: 'agy-sidebar-project-limit',
                items: [[0, ctx.text('默认 (6)', 'Default (6)')], [1, ctx.text('1 条', '1')], [2, ctx.text('2 条', '2')], [3, ctx.text('3 条', '3')], [4, ctx.text('4 条', '4')], [5, ctx.text('5 条', '5')], [10, ctx.text('10 条', '10')], [-1, ctx.text('全部展开', 'Show all')]]
              })
            }),
            ctx.toggle('sidebarFocusBell', ctx.text('侧栏运行中会话铃铛', 'Sidebar active-sessions bell'), ctx.text('在侧栏顶部显示运行中铃铛，一键展开「优先事项」列表。', 'Add an active-sessions bell in the sidebar header for Priority chats.')),
            (options.sidebarFocusBell || filtering) && h(ctx.UP, {
              label: ctx.text('优先事项时间范围', 'Priority time window'),
              description: ctx.text('记录该时间窗内活跃过的会话。', 'Record active conversations within this recent window.'),
              'data-testid': 'agy-setting-row-priorityWindow',
              rightElement: h(ctx.Select, {
                value: options.priorityWindow || '24h',
                onChange: priorityWindow => { void kit.env.change({ priorityWindow }); },
                label: ctx.text('优先事项时间范围', 'Priority time window'),
                testId: 'agy-priority-window-select',
                items: [['15m', ctx.text('过去 15 分钟', 'Last 15 minutes')], ['1h', ctx.text('过去 1 小时', 'Last 1 hour')], ['6h', ctx.text('过去 6 小时', 'Last 6 hours')], ['24h', ctx.text('过去 24 小时', 'Last 24 hours')], ['3d', ctx.text('过去 3 天', 'Last 3 days')], ['7d', ctx.text('过去 7 天', 'Last 7 days')], ['all', ctx.text('不限时间', 'All recent')]]
              })
            }),
            (options.sidebarFocusBell || filtering) && h(ctx.UP, {
              label: ctx.text('优先事项最多展示条数', 'Max priority conversations'),
              description: ctx.text('列表最多保留的会话条数（默认 5 条）。', 'Maximum conversations kept in Priority (default 5).'),
              'data-testid': 'agy-setting-row-priorityMaxItems',
              rightElement: h(ctx.Select, { value: options.priorityMaxItems || 5, onChange: rows => { void kit.env.change({ priorityMaxItems: Number(rows) }); }, label: ctx.text('优先事项最多展示条数', 'Max priority conversations'), testId: 'agy-priority-max-items', items: [3, 5, 10, 20].map(rows => [rows, ctx.text(`${rows} 条`, String(rows))]) })
            }),
            (options.sidebarFocusBell || filtering) && h(ctx.UP, {
              label: ctx.text('优先事项可见条数', 'Visible priority conversations'),
              description: ctx.text('列表单屏最大可见高度，超出滚动查看。', 'Visible row height before scrolling inside Priority.'),
              'data-testid': 'agy-setting-row-priorityVisibleRows',
              rightElement: h(ctx.Select, { value: options.priorityVisibleRows, onChange: rows => { void kit.env.change({ priorityVisibleRows: Number(rows) }); }, label: ctx.text('优先事项可见条数', 'Visible priority conversations'), testId: 'agy-priority-visible-rows', items: [3, 4, 5].map(rows => [rows, ctx.text(`${rows} 条`, String(rows))]) })
            }),
            ctx.toggle('taskbarBadge', ctx.text('任务栏未读提醒', 'Taskbar unread badge'), ctx.text('后台对话完成时在窗口标题前显示未读数字。', 'Show unread count in window title when background chats finish.')),
            ctx.toggle('upgradeGuard', ctx.text('客户端升级守护', 'Client update guard'), ctx.text('每天给会话目录拍一份快照（保留 3 份）；Antigravity 升级后对比会话有没有少，并弹出结果。', 'Snapshot the conversation index daily (keeps 3); after an Antigravity update, compare and report missing conversations.')))
          );
        }
      },
      {
        id: 'files',
        label: ctx => ctx.text('搜索、文件树与 Git', 'Search, Files & Git'),
        render: (kit, ctx) => {
          const options = kit.env.options() || {};
          const filtering = ctx.isFilteringAll;
          const h = kit.h;
          return ctx.settingsSection(ctx.text('会话全文检索与工作区文件', 'Session search & workspace files'), h(ctx.TP, null,
            ctx.toggle('sessionSearch', ctx.text('会话全文搜索', 'Session full-text search'), ctx.text('在面板顶栏显示「会话搜索」，毫秒级检索本地与远端对话。', 'Show the Search tab to search across local and SSH transcripts.')),
            (options.sessionSearch || filtering) && ctx.toggle('sessionSearchShortcut', ctx.text('会话搜索快捷键', 'Session search shortcut'), ctx.text('按 ⌘⌥F (macOS) 或 Ctrl+Alt+F 一键呼出会话搜索。', 'Open Session Search with Cmd+Opt+F or Ctrl+Alt+F.')),
            ctx.toggle('auxFileTree', ctx.text('辅助侧栏文件结构', 'Side panel file tree'), ctx.text('在右侧栏新增项目文件树浏览、过滤与快速挂载。', 'Add a File Tree tab in the right Side Panel to browse project files.')),
            ctx.toggle('gitStatusPill', ctx.text('输入框 Git 状态胶囊', 'Composer Git status pill'), ctx.text('底栏实时显示当前分支与未提交行数，点击预览只读 Diff。', 'Show Git branch and uncommitted line stats below composer with diff preview.')),
            ctx.toggle('fileContextMenu', ctx.text('文件右键菜单', 'File context menu'), ctx.text('右键文件链接或文件树可引用到对话、跳行打开编辑器或复制路径。', 'Right-click file links or tree items to mention, open at line in editor, or copy path.')),
            h(ctx.UP, {
              label: ctx.text('首选外部编辑器', 'Preferred external editor'),
              description: ctx.text('用于右键菜单与 Git 胶囊的「在编辑器中打开」。', 'Editor launched by "Open in editor" actions.'),
              'data-testid': 'agy-setting-row-externalEditor',
              rightElement: h(ctx.Select, { value: options.externalEditor || 'auto', onChange: externalEditor => { void kit.env.change({ externalEditor }); }, label: ctx.text('首选外部编辑器', 'Preferred external editor'), testId: 'agy-external-editor-select', items: [['auto', ctx.text('自动探测', 'Auto-detect')], ['cursor', 'Cursor'], ['vscode', 'VS Code'], ['windsurf', 'Windsurf'], ['zed', 'Zed'], ['kiro', 'Kiro'], ['system', ctx.text('系统文本编辑器', 'System text editor')]] })
            }))
          );
        }
      }
    ]
  });
})();
