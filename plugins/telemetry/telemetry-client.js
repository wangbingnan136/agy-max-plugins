(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus) return;

  const SAFE_CONVERSATION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/;
  const REMOTE_CONTROL_ID_RE = /^rc~[a-zA-Z0-9_-]{1,64}~[a-zA-Z0-9_-]{1,120}$/;
  const isRemoteControlConversationId = id => typeof id === 'string' && REMOTE_CONTROL_ID_RE.test(id);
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

  // Client state owned by the telemetry module. The host only reaches it through the module bus.
  let account = null, accountFetchedAt = 0, estimates = [], lastAccountAt = 0, loadingAccount = null, loadingAccountForced = false;
  let accountEmailKey = null, lastQuota5hSig = '', lastQuotaActivitySig = '';
  let quotaChangedAt = 0, needsFreshQuota = false, previousLiveSig = '', ignoredLiveSig = '';
  const QUOTA_PASSIVE_COOLDOWN_MS = 300000;
  let dashboard = null, loadingDashboard = null, loadingDashboardForced = false;
  let fxRate = null, fxLoading = false;
  const cnyRate = () => fxRate ?? 6.7;
  const stallTrack = new Map(), errorSeen = new Map(), eligibilityPending = new Map(), lowQuotaAlerted = new Set();
  const ELIGIBILITY_GRACE_MS = 8000;
  let subagentList = [], btwList = [], subagentStats = new Map(), lastSubagentKey = '', loadingSubagents = null;
  const cacheKeepAliveSessions = new Map();
  let lastComposerTypingAtMs = 0, keepAliveQueueBusy = false, keepAliveRetryTimer = null;
  const quotaRingKeys = new WeakMap();
  const changedLabels = new Map();
  const WORKED_LABEL_SELECTOR = '.text-muted-foreground.truncate.min-w-0';
  const WORKED_LABEL_RE = /^(?:Worked for\b|用时(?:\s|$)|用時(?:\s|$)|处理用时(?:\s|$)|處理用時(?:\s|$)|已工作(?:\s|$)|已處理(?:\s|$)|已執行(?:\s|$))/;
  const fullTurnDetailsCache = new Map();
  let disposed = false;
  let activeKit = null;

  function makeClient(kit) {
    const {
      R, h, t, uiText, toTw, hasMod, adapter, request, emit, useRevision,
      currentId, stateForConversation, isExecActive, changeSettings, openManagementTab,
      writeClipboardText, renderRoot, dropRoots, prism, turnFor, getService
    } = kit;
    // The optics plugin provides the vial widget through the generic "context-vial" service.
    const vialApi = () => getService?.('context-vial') || (typeof prism?.vialProps === 'function' ? prism : null);
    // Settings are replaced wholesale by the host; read them through a live view.
    const options = new Proxy({}, { get: (_target, key) => (kit.options() || {})[key] });
    const toast = () => kit.notify?.();
    const notify = payload => { try { toast()?.(payload); } catch {} };

    const isSshWindow = () => { try { return Boolean(getService?.('window-kind')?.isSsh?.()); } catch { return false; } };
    const lastSentRcRev = new Map();
    const rememberSentRcRev = (cid, rev) => {
      if (!cid || !(rev > 0)) return;
      lastSentRcRev.delete(cid);
      lastSentRcRev.set(cid, rev);
      if (lastSentRcRev.size > 64) lastSentRcRev.delete(lastSentRcRev.keys().next().value);
    };
    // native-host checks the serialized string's length. Leave space for the
    // envelope and up to 32 IDs in both conversationIds and remoteTrajectories.
    const snapshotBudget = 2 * 1024 * 1024 - 16 * 1024;
    const snapshotSizes = new WeakMap();
    const measureSnapshot = snap => {
      if (!snap?.data || snap.data.oversized || typeof snap.data !== 'object') return null;
      const trajectory = { rev: snap.rev, data: snap.data };
      // The adapter reuses a snapshot across polls until its revision changes.
      const cached = snapshotSizes.get(snap.data);
      let chars = cached?.chars;
      if (!cached || cached.rev !== snap.rev) {
        try { chars = JSON.stringify(trajectory).length; } catch { return null; }
        snapshotSizes.set(snap.data, { rev: snap.rev, chars });
      }
      return chars <= snapshotBudget ? { trajectory, chars } : null;
    };
    const attachRemoteTrajectoryIfChanged = (cid, snap) => {
      if (!cid || !snap?.data || lastSentRcRev.get(cid) === snap.rev) return {};
      const snapshot = measureSnapshot(snap);
      return snapshot ? { remoteTrajectory: snapshot.trajectory } : {};
    };
    const fetchRemoteTrajectory = cid => {
      if (isSshWindow() || !isRemoteControlConversationId(cid) || typeof adapter.fetchRemoteTrajectory !== 'function') return Promise.resolve(null);
      return adapter.fetchRemoteTrajectory(cid, { timeoutMs: 2500 }).catch(() => null);
    };

    function clientComposerConversationId(model, card) {
      return adapter.composerCascadeId?.(model) || adapter.composerCascadeId?.(card) || currentId();
    }

    const zhCount = (v, lang = options.language) => {
      const a = Math.abs(v), tw = lang === 'zh-TW' || lang === 'yue';
      return a >= 1e8 ? `${+(v / 1e8).toFixed(2)}${tw ? '億' : '亿'}` : a >= 1e4 ? `${+(v / 1e4).toFixed(1)}${tw ? '萬' : '万'}` : String(v);
    };
    const tokens = n => n == null ? '-' : options.tokenUnit === 'zh' ? zhCount(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
    const duration = ms => ms == null ? '-' : options.language==='en' ? ms>=60000?`${Math.floor(ms/60000)}m ${Math.floor(ms%60000/1000)}s`:`${Math.max(0,Math.round(ms/1000))}s` : ms >= 60000 ? `${Math.floor(ms / 60000)}分${Math.floor(ms % 60000 / 1000)}秒` : `${Math.max(0, Math.round(ms / 1000))}秒`;
    const completed = iso => `${uiText('完成于','Completed at')} ${new Date(iso).toLocaleString(options.language, { hour12: false })}`;
    const row = (label, value, key) => h('div', { key, className: 'flex items-center justify-between gap-3 px-2 py-1 text-compact tabular-nums' },
      h('span', { className: 'text-muted-foreground' }, t(label)), h('span', { className: 'text-foreground whitespace-nowrap' }, value));
    const formatCacheWindowLabel = ms => {
      const mins = Math.max(1, Math.round((Number(ms) || 300000) / 60000));
      return uiText(`${mins} 分钟`, `${mins}m`);
    };
    function CacheObservation({data}){
      const [now,setNow]=R.useState(Date.now);
      R.useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
      const calReqs=dashboard?.requests||data?.modelCacheTtls||null;
      const cache=globalThis.__agyDashboard.cacheObservation(data.requests,now,data?.conversationId||'',calReqs)
        ||globalThis.__agyDashboard.cacheObservation(data.requests,now,'',calReqs);
      if(!cache)return null;
      const seconds=Math.ceil((cache.remainingMs||0)/1000),value=cache.remainingMs>0?`≈ ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`:uiText('待确认','Unconfirmed');
      const winLabel=formatCacheWindowLabel(cache.assumedWindowMs);
      const srcLabel=cache.ttlSource==='learned'?uiText('实测校准','empirical'):cache.ttlSource==='tightened'?uiText('实测收紧','tightened'):uiText('默认估算','default');
      const tip=uiText(`按最近请求开始时间计算的 ${winLabel} 观察窗口（${srcLabel}），不代表服务端实际到期。最近请求缓存命中 ${cache.hitPercent}%。`,`${winLabel} observation window (${srcLabel}) from the last request start, not a server expiry. Last request cache hits: ${cache.hitPercent}%.`);
      return h('div',{title:tip,'data-testid':'agy-cache-observation','data-estimated':'true'},row(uiText('缓存观察','Cache window'),value,'cache-window'));
    }
    const separator = key => h('div', { key, className: 'h-px bg-border my-2 -mx-1' });
    const contextPalette = {
      'Chat Messages': '#2563eb',
      'System Prompt': '#ea580c',
      'Tools': '#0d9488',
      'MCP Tools': '#64748b',
      'MCP tools': '#64748b',
      'Skills': '#78716c',
      'Subagents': '#6366f1',
      'Plugins': '#8b5cf6',
      'Rules': '#94a3b8',
      'Memories': '#a1a1aa',
      'Memory files': '#a1a1aa',
      'Unspecified': '#9ca3af',
      '输入上下文': '#2563eb'
    };
    const fallbackSwatches = ['#64748b', '#78716c', '#94a3b8', '#a1a1aa'];
    const contextCategoryName = (raw, en) => {
      const map = en
        ? { 'Chat Messages': 'Messages', 'System Prompt': 'System prompt', 'Tools': 'System tools', 'MCP Tools': 'MCP tools', 'MCP tools': 'MCP tools', 'Skills': 'Skills', 'Subagents': 'Subagent defs', 'Plugins': 'Plugins', 'Rules': 'Rules', 'Memories': 'Memory files', 'Memory files': 'Memory files', 'Unspecified': 'Other', '输入上下文': 'Input context', '剩余空间': 'Free space' }
        : { 'Chat Messages': '消息', 'System Prompt': '系统提示', 'Tools': '系统工具', 'MCP Tools': 'MCP 工具', 'MCP tools': 'MCP 工具', 'Skills': '技能', 'Subagents': '子智能体说明', 'Plugins': '插件', 'Rules': '规则', 'Memories': '记忆文件', 'Memory files': '记忆文件', 'Unspecified': '其他开销', '输入上下文': '输入上下文', '剩余空间': '剩余空间' };
      const label = map[raw] || (en ? raw : t(raw));
      return en ? label : toTw(label);
    };
    const categoryRank = label => {
      if (label === 'Chat Messages' || label === '输入上下文') return 0;
      if (label === 'System Prompt') return 1;
      if (label === 'Tools') return 2;
      if (label === '剩余空间') return 99;
      return 10;
    };

    function Ring({ percent, size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 18 18', className: 'shrink-0 -rotate-90', 'aria-hidden': true },
        h('circle', { cx: 9, cy: 9, r: 6.5, fill: 'none', stroke: 'currentColor', strokeOpacity: 0.2, strokeWidth: 2 }),
        h('circle', { cx: 9, cy: 9, r: 6.5, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeDasharray: 40.84,
          strokeDashoffset: 40.84 * (1 - Math.min(100, Math.max(0, percent || 0)) / 100) }));
    }

    const moneyText = value => {
      if (value == null) return '-';
      const v = options.currency === 'CNY' ? Number(value) * cnyRate() : Number(value);
      return `${options.currency === 'CNY' ? '¥' : '$'}${v.toFixed(v !== 0 && v < 0.01 ? 4 : 2)}`;
    };
    function SubagentSectionHeader({ label, count, testId }) {
      return h('div', { className: 'flex items-center gap-1.5 text-compact text-muted-foreground leading-none', style: { height: 18 }, 'data-testid': testId },
        typeof dq === 'function' ? h('span', { className: 'inline-flex items-center justify-center shrink-0 opacity-85 leading-none', style: { transform: 'translateY(-1px)' } }, h(dq, { name: 'smart_toy', size: 14 })) : null,
        h('span', { className: 'font-medium leading-none' }, label),
        count > 0 && h('span', {
          className: 'inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-secondary text-secondary-foreground tabular-nums leading-none',
          style: { fontSize: 10.5 }
        }, String(count)));
    }
    function openBtwConversation(id = '') {
      if (!id) return false;
      if (adapter.activateConversationPane?.(id)) return true;
      return Boolean(adapter.openSubagent?.(id));
    }
    function collectBtwSideChats(conversationId) {
      if (!conversationId) return [];
      const snap = adapter.btwTreeSnapshot?.() || null;
      const storeState = adapter.store?.()?.getState?.();
      const summaries = storeState?.trajectorySummaries?.summaries || {};
      const extSummaries = storeState?.trajectorySummaries?.externalSummaries || {};
      const ids = [];
      const pushId = id => {
        if (typeof id !== 'string' || !id || id === conversationId || ids.includes(id)) return;
        if (summaries[id]?.annotations?.archived) return;
        ids.push(id);
      };
      if (snap && Array.isArray(snap.childrenByParent?.[conversationId])) {
        for (const id of snap.childrenByParent[conversationId]) pushId(id);
      } else {
        const parentAnn = summaries[conversationId]?.annotations;
        if (Array.isArray(parentAnn?.sideQuestionCascadeIds)) {
          for (const id of parentAnn.sideQuestionCascadeIds) pushId(id);
        }
        const pane = storeState?.sidePanelV2?.conversationPanes?.[conversationId]
          || storeState?.sidePanelV2?.viewsByTreeKey?.[`cascadeId:${conversationId}`];
        for (const tab of Array.isArray(pane?.tabs) ? pane.tabs : []) {
          const sq = tab?.content?.type === 'sideQuestionView' ? tab.content.sideQuestionView : null;
          if (sq?.cascadeId && (!sq.parentCascadeId || sq.parentCascadeId === conversationId)) pushId(sq.cascadeId);
        }
      }
      const parentTitles = summaries[conversationId]?.annotations?.sideQuestionTitles || {};
      return ids.map(id => {
        const sum = extSummaries[id] || summaries[id] || null;
        const exec = adapter.executionState?.(id);
        const running = exec ? [2, 4].includes(exec.status) : Boolean(!sum?.killed && [2, 4].includes(sum?.status));
        const title = String(
          snap?.titlesByChild?.[id]
          || summaries[id]?.annotations?.title
          || parentTitles[id]
          || extSummaries[id]?.annotations?.title
          || sum?.summary
          || '/btw'
        ).replace(/\s+/g, ' ').trim() || '/btw';
        return {
          id,
          parentId: conversationId,
          title,
          status: running ? 'running' : 'done',
          stepCount: Number(sum?.stepCount || 0)
        };
      });
    }
    function syncSubagents(conversationId) {
      if (disposed || !options.enabled || !options.subagentTelemetry) {
        if (subagentList.length || btwList.length) { subagentList = []; btwList = []; lastSubagentKey = ''; emit(); }
        return;
      }
      const fromStore = conversationId ? (adapter.subagents?.(conversationId) || []) : [];
      const seen = new Map(fromStore.map(item => [item.id, item]));
      const extraFetchIds = new Set();
      for (const node of document.querySelectorAll('[data-testid="subagent-node"][data-cascade-id]')) {
        const subId = node.dataset?.cascadeId;
        if (subId && subId !== conversationId && !seen.has(subId)) {
          seen.set(subId, { id: subId, parentId: conversationId, depth: 1, typeName: '', role: '', title: (node.textContent || '').trim().slice(0, 48) || 'Subagent', status: 'done', stepCount: 0, createdAtMs: null, lastModifiedAtMs: null });
        }
      }
      const dom = adapter?.dom || null;
      for (const card of document.querySelectorAll('.surface-composer-card')) {
        if (dom?.query ? dom.query('composerTrigger', card) : card.querySelector('[data-testid="model-selector-trigger"]')) continue;
        const subId = adapter.composerCascadeId?.(card);
        if (subId) extraFetchIds.add(subId);
      }
      const list = [...seen.values()];
      const btws = collectBtwSideChats(conversationId);
      const listChanged = list.length !== subagentList.length || list.some((s, i) => s.id !== subagentList[i]?.id || s.status !== subagentList[i]?.status || s.stepCount !== subagentList[i]?.stepCount);
      const btwChanged = btws.length !== btwList.length || btws.some((b, i) => b.id !== btwList[i]?.id || b.status !== btwList[i]?.status || b.stepCount !== btwList[i]?.stepCount || b.title !== btwList[i]?.title);
      subagentList = list;
      btwList = btws;
      if (listChanged || btwChanged) emit();
      const allIds = [...new Set([...list.map(s => s.id), ...extraFetchIds, ...btws.map(b => b.id)])].slice(0, 32);
      if (!allIds.length) { lastSubagentKey = ''; return; }
      const key = `${conversationId}|${list.map(s => `${s.id}:${s.status}:${s.stepCount}`).join(',')}|${btws.map(b => `${b.id}:${b.status}:${b.stepCount}`).join(',')}|${[...extraFetchIds].sort().join(',')}`;
      const hasRunning = list.some(s => s.status === 'running') || btws.some(b => b.status === 'running') || extraFetchIds.size > 0;
      const missingAny = allIds.some(id => !subagentStats.has(id));
      if (loadingSubagents || (!hasRunning && !missingAny && key === lastSubagentKey)) return;
      lastSubagentKey = key;
      const rcSubIds = (!isSshWindow() && typeof adapter.fetchRemoteTrajectory === 'function')
        ? allIds.filter(subId => isRemoteControlConversationId(subId))
        : [];
      const active = () => !disposed && options.enabled && options.subagentTelemetry;
      const sendStats = async (ids, snapshots) => {
        if (!active()) return;
        const res = await request('subagents.stats', {
          conversationIds: ids,
          ...(snapshots ? { remoteTrajectories: snapshots } : {})
        }).catch(() => null);
        if (!active()) return;
        if (!res?.items) { lastSubagentKey = ''; return; }
        const entries = Object.entries(res.items);
        for (const [id, item] of entries) subagentStats.set(id, item);
        if (entries.length) emit();
      };
      const loadStats = async () => {
        if (!rcSubIds.length) return sendStats(allIds);
        let ids = allIds.filter(id => !isRemoteControlConversationId(id));
        let snapshots = {}, chars = 0;
        for (let i = 0; i < rcSubIds.length; i += 4) {
          if (!active()) return;
          const chunk = rcSubIds.slice(i, i + 4);
          const results = await Promise.all(chunk.map(fetchRemoteTrajectory));
          for (const [j, id] of chunk.entries()) {
            if (!active()) return;
            const snapshot = measureSnapshot(results[j]);
            if (snapshot && chars + snapshot.chars > snapshotBudget) {
              await sendStats(ids, snapshots);
              ids = [];
              snapshots = {};
              chars = 0;
            }
            // An ID alone asks for cached stats. Never replace the host's shared
            // transcript with a truncated copy of an oversized snapshot.
            ids.push(id);
            if (snapshot) {
              snapshots[id] = snapshot.trajectory;
              chars += snapshot.chars;
            }
          }
        }
        return sendStats(ids, chars ? snapshots : null);
      };
      loadingSubagents = loadStats().catch(() => { lastSubagentKey = ''; })
        .finally(() => { loadingSubagents = null; });
    }

    function SubagentStatsBody({ stats }) {
      const en = options.language === 'en';
      const tel = stats?.telemetry || {};
      return h(R.Fragment, null,
        row('累计 Token', tokens(tel.totalTokens), 'sub-tokens'),
        stats.costUsd != null && row('API 参考费用', moneyText(stats.costUsd), 'sub-cost'),
        row('输入', tokens(tel.inputTokens), 'sub-in'),
        row('缓存读取', tokens(tel.cacheReadTokens), 'sub-cache-read'),
        row('输出', tokens(tel.outputTokens), 'sub-out'),
        row('缓存命中', tel.cacheHitPercent == null ? tokens(null) : `${tel.cacheHitPercent}%`, 'sub-cache-hit'),
        tel.thinkingTokens > 0 && row('思考 Token', tokens(tel.thinkingTokens), 'sub-think'),
        row('请求次数', `${tel.requestCount || 0}${tel.errorCount > 0 ? ` (${tel.errorCount} ${t('错误')})` : ''}`, 'sub-reqs'),
        row('工具调用', String(tel.toolCount || 0), 'sub-tools'),
        row('平均速度', tel.tps == null ? tokens(null) : `${tel.tps} tok/s`, 'sub-tps'),
        tel.peakTps != null && row('峰值速度', `${tel.peakTps} tok/s`, 'sub-peak'),
        row('首 Token 延迟', duration(tel.avgTtftMs), 'sub-ttft'),
        row('模型用时', duration(tel.modelTimeMs), 'sub-model-time'),
        tel.toolTimeMs != null && row('工具用时', duration(tel.toolTimeMs), 'sub-tool-time'));
    }

    function SubagentPopoverDetails({ meta, stats, showOpenButton = true }) {
      const statusText = meta?.status === 'running' ? uiText('运行中', 'Running') : meta?.status === 'killed' ? uiText('已中止', 'Stopped') : uiText('已完成', 'Done');
      return h('div', { className: 'flex flex-col pb-0.5', 'data-testid': 'agy-subagent-details' },
        h('div', { className: 'px-2 pt-1.5 pb-1 flex items-center justify-between gap-2' },
          h('div', { className: 'min-w-0 flex-1' },
            h('div', { className: 'text-sm font-medium text-foreground truncate', title: meta?.title || stats.conversationId }, meta?.title || stats.conversationId),
            h('div', { className: 'text-compact text-muted-foreground truncate', title: stats.modelName }, `${meta?.typeName ? `${meta.typeName} / ` : ''}${stats.modelName || t('未知模型')}`)),
          h('span', {
            style: { fontSize: 11, padding: '1px 7px', borderRadius: 9999, flexShrink: 0, background: meta?.status === 'running' ? 'color-mix(in srgb, var(--primary) 14%, transparent)' : 'var(--secondary)', color: meta?.status === 'running' ? 'var(--primary)' : 'var(--muted-foreground)' }
          }, statusText)),
        separator('sub-ctx-sep'),
        h(ContextDetails, { data: stats, isSubagent: true }),
        separator('sub-stats-sep'),
        h('div', { className: 'px-2 pt-1 pb-0.5 text-compact font-medium text-muted-foreground' }, uiText('子智能体统计', 'Subagent telemetry')),
        h(SubagentStatsBody, { stats }),
        showOpenButton && h('div', { className: 'px-2 pt-2 pb-1 flex justify-end' },
          h(Uy, { variant: 'secondary', size: 'sm', type: 'button', 'data-testid': 'agy-subagent-open-btn', onClick: () => { adapter.openSubagent?.(stats.conversationId); } }, uiText('查看子智能体', 'Open subagent'))));
    }

    function SubagentNodeBadge({ subId }) {
      useRevision();
      if (!options.enabled || !options.subagentTelemetry) return null;
      const stats = subagentStats.get(subId);
      if (!stats) return null;
      const meta = subagentList.find(s => s.id === subId) || { id: subId, title: 'Subagent', status: 'done' };
      const cw = stats.contextWindow || {};
      const pctText = cw.usedPercent != null ? `${cw.usedPercent}%` : (cw.usedTokens > 0 ? tokens(cw.usedTokens) : '');
      const ringColor = cw.usedPercent >= 95 ? 'var(--error)' : cw.usedPercent >= 80 ? 'var(--warning)' : 'var(--primary)';
      const tip = `${stats.modelName || ''}${cw.maxTokens ? ` (${tokens(cw.usedTokens)} / ${tokens(cw.maxTokens)})` : ''}`;
      return h('div', {
        className: 'inline-flex items-center shrink-0',
        onClick: e => e.stopPropagation(),
        onMouseDown: e => e.stopPropagation()
      },
        h(HC, { placement: 'left-start', disableMobileSheet: false },
          h(IC, { asChild: true },
            h('button', {
              type: 'button',
              'data-testid': 'agy-subagent-badge',
              'data-subagent-id': subId,
              title: tip || uiText('查看子智能体上下文与统计', 'View subagent context & telemetry'),
              className: 'inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors cursor-pointer tabular-nums whitespace-nowrap'
            },
              h('span', { className: 'inline-flex items-center gap-1 font-medium', style: { color: ringColor } },
                h(Ring, { percent: cw.usedPercent, size: 13 }),
                pctText && h('span', null, pctText)),
              stats.shortModel && h('span', { className: 'px-1 rounded bg-secondary text-secondary-foreground' }, stats.shortModel))),
          h(JC, { className: '!w-80 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-subagent-popover', 'aria-label': uiText('子智能体详情', 'Subagent details'), role: 'dialog' },
            h(SubagentPopoverDetails, { meta, stats }))));
    }

    function SubagentComposerEntry({ subId }) {
      useRevision();
      if (!options.enabled || !options.subagentTelemetry || (!options.contextRing && !options.speedStats)) return null;
      const stats = subagentStats.get(subId);
      if (!stats) return null;
      const mutedIndicators = options.composerIndicatorTone === 'muted';
      const compactIndicators = Boolean(options.composerIndicatorCompact);
      const cw = stats.contextWindow || {}, tel = stats.telemetry || {};
      const ringText = cw.usedPercent == null
        ? ((cw.usedTokens || 0) > 0 ? tokens(cw.usedTokens) : '')
        : (cw.usedPercent > 0 ? `${cw.usedPercent}%` : '');
      const showRingLabel = Boolean(ringText && !compactIndicators);
      const ringColor = mutedIndicators ? undefined : (cw.usedPercent >= 95 ? 'var(--error)' : cw.usedPercent >= 80 ? 'var(--warning)' : undefined);
      const liveSpeed = tel.tps ?? tel.latestTps ?? null;
      const showSpeedLabel = Boolean(liveSpeed != null && !compactIndicators);
      const speedColor = (mutedIndicators || liveSpeed == null) ? undefined : liveSpeed >= 60 ? 'var(--success)' : liveSpeed < 25 ? 'var(--warning)' : undefined;
      return h('span', { className: 'inline-flex items-center gap-0.5 ml-0.5' },
        stats.shortModel && h('span', {
          'data-testid': 'agy-subagent-model-chip',
          title: stats.modelName || stats.shortModel,
          className: 'text-xs px-1.5 py-0.5 rounded-md bg-secondary text-secondary-foreground whitespace-nowrap shrink-0'
        }, stats.shortModel),
        options.contextRing && h(HC, { placement: 'top-end', disableMobileSheet: false },
          h(IC, { asChild: true }, h(Uy, {
            variant: 'ghost', size: showRingLabel ? 'sm' : 'icon', type: 'button',
            'aria-label': t('上下文窗口'), 'data-testid': 'agy-subagent-context-ring-trigger',
            'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
            'data-indicator-compact': compactIndicators ? 'true' : undefined,
            title: ringText ? `${t('上下文窗口')} ${ringText}` : t('上下文窗口'),
            className: `${showRingLabel ? 'gap-1.5 ' : ''}text-muted-foreground${mutedIndicators ? ' hover:text-foreground' : ''}`,
            style: { color: ringColor }
          }, h(Ring, { percent: cw.usedPercent }), showRingLabel ? h('span', { className: 'text-sm tabular-nums agy-composer-label' }, ringText) : null)),
          h(JC, { className: '!w-80 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-subagent-popover', 'aria-label': t('上下文窗口'), role: 'dialog' },
            h(ContextDetails, { data: stats, isSubagent: true }))),
        options.speedStats && h(HC, { placement: 'top-end', disableMobileSheet: false },
          h(IC, { asChild: true }, h(Uy, {
            variant: 'ghost', size: showSpeedLabel ? 'sm' : 'icon', type: 'button',
            'aria-label': uiText('子智能体统计', 'Subagent telemetry'), 'data-testid': 'agy-subagent-speed-stats-trigger',
            'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
            'data-indicator-compact': compactIndicators ? 'true' : undefined,
            title: liveSpeed == null ? uiText('子智能体统计', 'Subagent telemetry') : `${uiText('子智能体统计', 'Subagent telemetry')} ${liveSpeed} tok/s`,
            className: `${showSpeedLabel ? 'gap-1.5 ' : ''}text-muted-foreground${mutedIndicators ? ' hover:text-foreground' : ''}`
          }, h('span', { style: { color: speedColor, display: 'inline-flex', alignItems: 'center' } }, h(SpeedIcon, { tps: liveSpeed })),
            showSpeedLabel && h('span', { className: 'text-sm tabular-nums agy-composer-label', style: { color: speedColor } }, `${liveSpeed} tok/s`))),
          h(JC, { className: '!w-72 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-subagent-popover', 'aria-label': uiText('子智能体统计', 'Subagent telemetry'), role: 'dialog' },
            h('div', { className: 'flex flex-col pb-0.5' },
              h('div', { className: 'px-2 pt-1.5 pb-1 text-compact font-medium text-muted-foreground truncate', title: stats.modelName }, `${uiText('子智能体统计', 'Subagent telemetry')}${stats.shortModel ? ` (${stats.shortModel})` : ''}`),
              h(SubagentStatsBody, { stats })))));
    }

    // Send just the changed model to the host. An empty patch reloads the host's
    // merged settings via the regular changeSettings path without replacing the map.
    let capWrite = Promise.resolve();
    function ContextCapRow({ modelKey, serverCap }) {
      const typed = R.useRef(null);
      const input = R.useRef(null);
      const saved = options.contextWindowOverrides?.[modelKey];
      const shown = Number.isInteger(saved) ? String(saved / 1000) : '';
      R.useEffect(() => {
        if (typed.current == null && input.current) input.current.value = shown;
      }, [shown]);
      const commit = () => {
        const s = String(typed.current ?? '').trim().toLowerCase();
        typed.current = null;
        const m = s.match(/^(\d+(?:\.\d+)?)\s*([km]?)$/);
        const tokens = s && m ? Math.round(Number(m[1]) * (m[2] === 'm' ? 1e6 : 1e3)) : null;
        if (s && !(tokens >= 1000 && tokens <= 1e7)) return false;
        capWrite = capWrite.then(async () => {
          const result = await request('telemetry.contextCap', { modelKey, tokens });
          if (!result?.ok || (!disposed && !await changeSettings({}))) throw new Error();
          if (input.current && typed.current == null) input.current.value = tokens == null ? '' : String(tokens / 1000);
        }).catch(() => {
          if (disposed) return;
          const current = options.contextWindowOverrides?.[modelKey];
          if (input.current && typed.current == null) input.current.value = Number.isInteger(current) ? String(current / 1000) : '';
          notify({ title: uiText('窗口上限未保存', 'Window cap not saved'), message: uiText('最多支持 128 个模型。刚更新过插件时，请完全退出并重开 Antigravity 后重试。', 'Up to 128 models are supported. After a plugin update, quit and reopen Antigravity, then retry.'), tag: 'agy-context-cap-save' });
        });
        return true;
      };
      R.useEffect(() => () => { if (typed.current != null) commit(); }, []);
      return h('div', {
        className: 'flex items-center gap-2.5 mt-1.5 pt-1.5 border-t border-border text-compact tabular-nums', 'data-testid': 'agy-context-cap-row',
        title: uiText('为当前模型自定义上下文窗口上限，只改变这里的百分比显示；留空恢复服务端回报值。', 'Set this model\'s context window cap. Only changes the percentage shown here; leave empty to use the server value.')
      },
        h('span', { className: 'flex-1 min-w-0 truncate text-secondary-foreground' }, uiText('窗口上限（自定义）', 'Window cap (custom)')),
        h('input', {
          ref: input, type: 'text', inputMode: 'decimal', defaultValue: shown,
          placeholder: serverCap ? String(Math.round(serverCap / 1000)) : uiText('自动', 'auto'),
          'aria-label': uiText('上下文窗口上限（k Tokens）', 'Context window cap (k tokens)'), 'data-testid': 'agy-context-cap-input',
          className: 'w-16 rounded-md border border-border bg-transparent px-1.5 py-0.5 text-right text-compact text-foreground',
          onChange: e => { typed.current = e.currentTarget.value; },
          onBlur: e => { if (typed.current != null && !commit()) e.currentTarget.value = shown; },
          onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur(); }
        }),
        h('span', { className: 'text-muted-foreground' }, 'k'));
    }

    function ContextDetails({ data, isSubagent = false, modelKey = '' }) {
      useRevision();
      const [subExpanded, setSubExpanded] = R.useState(false);
      const [btwExpanded, setBtwExpanded] = R.useState(false);
      R.useEffect(() => { setSubExpanded(false); setBtwExpanded(false); }, [data?.conversationId]);
      const cw = data.contextWindow, stats = data.telemetry, en = options.language === 'en';
      const categories = [...cw.categories].sort((a, b) => {
        const ra = categoryRank(a.label), rb = categoryRank(b.label);
        if (ra !== rb) return ra - rb;
        return (b.tokens || 0) - (a.tokens || 0);
      });
      const colorFor = (c, idx) => c.key === 'free' ? 'var(--secondary)' : (contextPalette[c.label] || fallbackSwatches[idx % fallbackSwatches.length]);
      const usedHeadline = cw.usedPercent == null
        ? tokens(cw.usedTokens)
        : uiText(`已使用 ${cw.usedPercent}%`, `${cw.usedPercent}% used`);
      const capacityRight = cw.maxTokens == null
        ? tokens(cw.usedTokens)
        : `${tokens(cw.usedTokens)} / ${tokens(cw.maxTokens)}`;
      const sectionTip = uiText('总用量来自最近一次模型请求，各分类占比按客户端估算折算。', 'Total usage comes from the latest model request; category shares follow client-side estimation.');
      const stepTotalIn = (cw.cacheReadTokens || 0) + (cw.inputTokens || 0);
      const stepCachePct = stepTotalIn > 0 ? `${(cw.cacheReadTokens / stepTotalIn * 100).toFixed(1)}%` : null;
      const stepNewPct = stepTotalIn > 0 ? `${(cw.inputTokens / stepTotalIn * 100).toFixed(1)}%` : null;
      const multiModels = Array.isArray(cw.models) ? cw.models : [];
      const showOrchestrator = Boolean(cw.hasOrchestrator) && multiModels.length > 1;
      const showRelated = !isSubagent && options.subagentTelemetry && data?.conversationId === currentId();
      const subEntries = showRelated
        ? subagentList.map(meta => ({ meta, stats: subagentStats.get(meta.id) })).filter(item => item.stats)
        : [];
      const btwEntries = showRelated
        ? btwList.map(meta => ({ meta, stats: subagentStats.get(meta.id) })).filter(item => item.stats)
        : [];
      const runningSubEntries = subEntries.filter(({ meta }) => meta.status === 'running' || meta.status === 'stopping');
      const runningBtwEntries = btwEntries.filter(({ meta }) => meta.status === 'running');
      const renderRelatedItem = ({ meta, stats: s }, kind) => {
        const isBtw = kind === 'btw';
        const scw = s.contextWindow || {}, stel = s.telemetry || {};
        const pct = Math.min(100, Math.max(0, scw.usedPercent ?? 0));
        const barColor = scw.usedPercent >= 95 ? 'var(--error)' : scw.usedPercent >= 80 ? 'var(--warning)' : (isBtw ? '#8b5cf6' : '#2563eb');
        const isRunning = meta.status === 'running' || meta.status === 'stopping';
        const isKilled = meta.status === 'killed';
        const dotStyle = isRunning
          ? { width: 6, height: 6, borderRadius: 9999, flexShrink: 0, background: '#2563eb' }
          : isKilled
            ? { width: 6, height: 6, borderRadius: 9999, flexShrink: 0, background: 'transparent', border: '1.5px solid var(--muted-foreground)', opacity: 0.55 }
            : { width: 6, height: 6, borderRadius: 9999, flexShrink: 0, background: 'var(--muted-foreground)', opacity: 0.45 };
        const statusTitle = isRunning
          ? uiText('运行中', 'Running')
          : isKilled
            ? uiText('已中止（不占主对话）', 'Stopped (not in main context)')
            : uiText('已完成（静默，不占主对话）', 'Idle (not in main context)');
        return h('button', {
          key: meta.id, type: 'button',
          'data-testid': isBtw ? `agy-btw-ctx-${meta.id}` : `agy-subagent-ctx-${meta.id}`,
          onClick: () => { if (isBtw) openBtwConversation(meta.id); else adapter.openSubagent?.(meta.id); },
          title: `${meta.title}${s.modelName ? ` (${s.modelName})` : ''} ${statusTitle}`,
          className: 'flex flex-col gap-1 w-full text-left rounded-md px-1.5 py-1 hover:bg-secondary/70 transition-colors cursor-pointer'
        },
          h('div', { className: 'flex items-center justify-between gap-2 text-compact tabular-nums' },
            h('div', { className: 'flex items-center gap-1.5 min-w-0' },
              h('span', { style: dotStyle, title: statusTitle }),
              h('span', { className: 'truncate font-medium text-foreground' }, meta.title),
              s.shortModel && h('span', { style: { fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'var(--secondary)', color: 'var(--muted-foreground)', flexShrink: 0 } }, s.shortModel),
              scw.compactions > 0 && h('span', {
                style: { fontSize: 10, padding: '0 4px', borderRadius: 9999, background: 'var(--secondary)', color: 'var(--muted-foreground)', flexShrink: 0 },
                title: isBtw
                  ? uiText(`已压缩 ${scw.compactions} 次（含继承自主对话的历史压缩）`, `Compacted ${scw.compactions}x (includes parent history)`)
                  : uiText(`已压缩 ${scw.compactions} 次`, `Compacted ${scw.compactions}x`)
              }, `${scw.compactions}`)),
            scw.usedPercent != null && h('span', { className: 'font-medium text-foreground whitespace-nowrap shrink-0' }, `${scw.usedPercent}%`)),
          h('div', { className: 'flex items-center gap-2 tabular-nums' },
            h('div', { style: { flex: 1, height: 4, borderRadius: 9999, overflow: 'hidden', background: 'var(--secondary)' } },
              h('div', { style: { width: `${pct}%`, height: '100%', background: barColor, borderRadius: 9999 } })),
            h('span', { style: { fontSize: 11 }, className: 'text-muted-foreground whitespace-nowrap shrink-0' }, scw.maxTokens ? `${tokens(scw.usedTokens)} / ${tokens(scw.maxTokens)}` : tokens(scw.usedTokens))),
          h('div', { className: 'flex items-center flex-wrap gap-x-2.5 gap-y-0.5 tabular-nums text-muted-foreground', style: { fontSize: 11 } },
            stel.totalTokens > 0 && h('span', null, `${uiText('总 ', 'Total ')}${tokens(stel.totalTokens)}`),
            stel.cacheHitPercent != null && h('span', null, `${uiText('缓存 ', 'Cache ')}${stel.cacheHitPercent}%`),
            stel.tps != null && h('span', null, `${stel.tps} tok/s`),
            s.costUsd != null && s.costUsd > 0 && h('span', null, moneyText(s.costUsd))));
      };
      return h(R.Fragment, null,
        h('div', { className: 'flex flex-col px-2 pt-1.5 pb-1', 'data-testid': 'agy-context-breakdown' },
          h('div', { className: 'flex items-center justify-between gap-2 mb-1.5', title: sectionTip },
            h('span', { className: 'text-compact text-muted-foreground' }, uiText('上下文窗口', 'Context')),
            cw.compactions > 0 && h('span', {
              style: { fontSize: 11, padding: '1px 6px', borderRadius: 9999, background: 'var(--secondary)', color: 'var(--muted-foreground)' }
            }, uiText(`已压缩 ${cw.compactions} 次`, `Compacted ${cw.compactions}x`))),
          h('div', { className: 'flex items-baseline justify-between gap-3 mb-2 tabular-nums', title: sectionTip },
            h('span', { className: 'text-sm font-semibold text-foreground' }, usedHeadline),
            h('span', { className: 'text-compact text-muted-foreground whitespace-nowrap' }, capacityRight)),
          h('div', {
            style: { display: 'flex', height: 6, gap: 1, borderRadius: 9999, overflow: 'hidden', background: 'var(--secondary)', marginBottom: 10 },
            role: cw.usedPercent == null ? 'img' : 'meter',
            'aria-label': t('上下文用量'),
            'aria-valuenow': cw.usedPercent == null ? undefined : Math.min(100, cw.usedPercent),
            'aria-valuemin': 0,
            'aria-valuemax': 100
          },
            categories.filter(c => c.key !== 'free' && (c.percent || 0) > 0).map((c, i) => h('span', {
              key: c.key,
              style: { width: `${Math.max(0.4, c.percent || 0)}%`, background: colorFor(c, i), height: '100%' }
            }))),
          h('div', { className: 'flex flex-col gap-0.5' },
            ...categories.map((c, i) => h('div', {
              key: c.key,
              title: c.label === 'Subagents'
                ? uiText('系统提示词里固定的子智能体定义说明，不会随子智能体调用次数增长。', 'Static subagent definitions in the system prompt; does not grow with subagent calls.')
                : undefined,
              className: 'flex items-center gap-2.5 py-1 text-compact tabular-nums'
            },
              h('span', {
                style: {
                  width: 10,
                  height: 10,
                  borderRadius: 2.5,
                  flexShrink: 0,
                  background: colorFor(c, i),
                  boxShadow: c.key === 'free' ? 'inset 0 0 0 1px var(--border)' : 'none'
                }
              }),
              h('span', { className: 'flex-1 min-w-0 truncate text-secondary-foreground' }, contextCategoryName(c.label, en)),
              h('span', { className: 'text-muted-foreground text-right whitespace-nowrap' }, tokens(c.tokens)),
              h('span', { className: 'text-foreground font-medium text-right whitespace-nowrap', style: { minWidth: '3.4em' } }, c.percent == null ? '-' : `${Number(c.percent).toFixed(1)}%`)))),
          modelKey && !isSubagent && h(ContextCapRow, { key: modelKey, modelKey, serverCap: cw.serverMaxTokens !== undefined ? cw.serverMaxTokens : cw.maxTokens }),
          (stepTotalIn > 0 || cw.compacted) && h('div', { className: 'flex flex-col gap-0.5 mt-2 pt-2 border-t border-border', 'data-testid': 'agy-step-cache-breakdown' },
            stepTotalIn > 0
              ? h(R.Fragment, null,
                h('div', { className: 'flex items-center justify-between gap-2 pb-0.5 text-[11px] text-muted-foreground' },
                  h('span', null, uiText('最近一步输入构成', 'Latest step input')),
                  h('span', null, uiText('占本步输入', 'Share of step'))),
                h('div', { className: 'flex items-center gap-2.5 py-0.5 text-compact tabular-nums', title: uiText('最近一次成功请求中命中服务端缓存直接复用的上下文 Token（分母为本步总输入）', 'Prompt tokens served from server cache in the latest non-error request (share of step input)') },
                  h('span', { style: { width: 8, height: 8, borderRadius: 9999, flexShrink: 0, background: '#2563eb' } }),
                  h('span', { className: 'flex-1 min-w-0 truncate text-secondary-foreground' }, uiText('缓存复用上下文', 'Cached context')),
                  h('span', { className: 'text-muted-foreground text-right whitespace-nowrap' }, tokens(cw.cacheReadTokens)),
                  h('span', { className: 'text-foreground font-medium text-right whitespace-nowrap', style: { minWidth: '3.4em' } }, stepCachePct)),
                h('div', { className: 'flex items-center gap-2.5 py-0.5 text-compact tabular-nums', title: uiText('最近一次成功请求中新发送或未命中缓存的输入 Token（分母为本步总输入）', 'Fresh non-cached input tokens sent in the latest non-error request (share of step input)') },
                  h('span', { style: { width: 8, height: 8, borderRadius: 9999, flexShrink: 0, background: '#38bdf8' } }),
                  h('span', { className: 'flex-1 min-w-0 truncate text-secondary-foreground' }, uiText('本步新增输入', 'New input')),
                  h('span', { className: 'text-muted-foreground text-right whitespace-nowrap' }, tokens(cw.inputTokens)),
                  h('span', { className: 'text-foreground font-medium text-right whitespace-nowrap', style: { minWidth: '3.4em' } }, stepNewPct)))
              : h('div', { className: 'py-0.5 text-[11px] text-muted-foreground', 'data-testid': 'agy-post-compact-cache-note' },
                uiText('已完成上下文压缩，发送下一条消息后刷新本步缓存构成。', 'Context compacted; step cache share updates after your next message.')))) ,
        showOrchestrator && h(R.Fragment, null,
          separator('models-separator'),
          h('div', { className: 'flex flex-col px-2 pt-1 pb-1.5 gap-2', 'data-testid': 'agy-model-contexts' },
            h('div', { className: 'text-compact text-muted-foreground' }, uiText('Orchestrator 上下文', 'Orchestrator context')),
            ...multiModels.map(entry => {
              const roleText = entry.role === 'execution' ? uiText('执行', 'Exec') : entry.role === 'planner' ? uiText('规划', 'Plan') : '';
              const barPct = Math.min(100, Math.max(0, entry.usedPercent ?? 0));
              const barColor = entry.usedPercent >= 95 ? 'var(--error)' : entry.usedPercent >= 80 ? 'var(--warning)' : entry.isCurrent ? '#2563eb' : '#60a5fa';
              return h('div', { key: entry.key, className: 'flex flex-col gap-1', title: entry.fullName },
                h('div', { className: 'flex items-center justify-between gap-2 text-compact tabular-nums' },
                  h('div', { className: 'flex items-center gap-1.5 min-w-0' },
                    h('span', {
                      style: {
                        width: 7,
                        height: 7,
                        borderRadius: 9999,
                        flexShrink: 0,
                        background: entry.isCurrent ? '#2563eb' : 'transparent',
                        border: entry.isCurrent ? 'none' : '1.5px solid var(--muted-foreground)'
                      }
                    }),
                    roleText && h('span', {
                      style: { fontSize: 11, padding: '0 4px', borderRadius: 4, background: 'var(--secondary)', color: 'var(--muted-foreground)', flexShrink: 0 }
                    }, roleText),
                    h('span', { className: `truncate ${entry.isCurrent ? 'font-medium text-foreground' : 'text-secondary-foreground'}` }, entry.shortName),
                    entry.isCurrent && h('span', {
                      style: { fontSize: 10, padding: '0 5px', borderRadius: 4, background: 'color-mix(in srgb, var(--primary) 14%, transparent)', color: 'var(--primary)', flexShrink: 0 }
                    }, uiText('当前', 'Active')),
                    entry.compactions > 0 && h('span', {
                      style: { fontSize: 10, padding: '0 4px', borderRadius: 9999, background: 'var(--secondary)', color: 'var(--muted-foreground)', flexShrink: 0 },
                      title: uiText(`已压缩 ${entry.compactions} 次`, `Compacted ${entry.compactions} time(s)`)
                    }, `${entry.compactions}`)),
                  h('div', { className: 'flex items-center gap-1.5 whitespace-nowrap shrink-0' },
                    entry.usedPercent != null && h('span', { className: 'font-medium text-foreground' }, `${entry.usedPercent.toFixed(1)}%`))),
                h('div', { className: 'flex items-center gap-2 tabular-nums' },
                  h('div', { style: { flex: 1, height: 4, borderRadius: 9999, overflow: 'hidden', background: 'var(--secondary)' } },
                    h('div', { style: { width: `${barPct}%`, height: '100%', background: barColor, borderRadius: 9999 } })),
                  h('span', { style: { fontSize: 11 }, className: 'text-muted-foreground whitespace-nowrap shrink-0' }, entry.maxTokens ? `${tokens(entry.usedTokens)} / ${tokens(entry.maxTokens)}` : tokens(entry.usedTokens))));
            }))),
        (subEntries.length > 0 || btwEntries.length > 0) && h(R.Fragment, null,
          separator('subagents-separator'),
          h('div', { className: 'flex flex-col px-2 pt-1 pb-1.5 gap-1.5', 'data-testid': 'agy-related-contexts' },
            h('div', { className: 'text-[11px] text-muted-foreground px-0.5' },
              uiText('关联独立会话（不计入主对话上下文）', 'Independent sessions (not in main context)')),
            subEntries.length > 0 && h('div', {
              className: 'rounded-lg border border-border overflow-hidden',
              'data-testid': 'agy-subagent-contexts'
            },
              h('button', {
                type: 'button',
                'data-testid': 'agy-subagent-summary-toggle',
                'aria-expanded': subExpanded,
                onClick: () => setSubExpanded(v => !v),
                title: uiText('子智能体在各自独立窗口运行，不占用主对话上下文；点击展开或收起明细', 'Subagents run in isolated context windows and do not consume main context; click to toggle details'),
                className: 'w-full flex items-center justify-between gap-2 px-2 py-1.5 text-compact hover:bg-secondary/70 transition-colors cursor-pointer'
              },
                h('div', { className: 'flex items-center gap-1.5 min-w-0' },
                  h('span', { className: 'text-muted-foreground shrink-0', style: { fontSize: 11 } }, subExpanded ? '▾' : '▸'),
                  typeof dq === 'function' ? h('span', { className: 'inline-flex items-center justify-center shrink-0 opacity-85 leading-none' }, h(dq, { name: 'smart_toy', size: 13 })) : null,
                  h('span', { className: 'font-medium text-foreground truncate' }, uiText('子智能体', 'Subagents')),
                  h('span', {
                    className: 'inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-secondary text-secondary-foreground tabular-nums leading-none shrink-0',
                    style: { fontSize: 10.5 }
                  }, String(subEntries.length)),
                  runningSubEntries.length > 0
                    ? h('span', {
                      className: 'inline-flex items-center gap-1 px-1.5 rounded-full tabular-nums shrink-0',
                      style: { fontSize: 10.5, background: 'color-mix(in srgb, var(--primary) 14%, transparent)', color: 'var(--primary)' }
                    },
                      h('span', { style: { width: 5, height: 5, borderRadius: 9999, background: '#2563eb' } }),
                      uiText(`${runningSubEntries.length} 运行中`, `${runningSubEntries.length} running`))
                    : h('span', { className: 'text-muted-foreground truncate', style: { fontSize: 11 } }, uiText('已全部静默', 'All idle'))),
                h('span', { className: 'text-muted-foreground whitespace-nowrap shrink-0', style: { fontSize: 11 } }, uiText('不占主窗口', 'Isolated'))),
              !subExpanded && runningSubEntries.length > 0 && h('div', {
                className: 'flex flex-col gap-1 px-1 py-1 border-t border-border',
                'data-testid': 'agy-subagent-running-preview'
              }, ...runningSubEntries.map(item => renderRelatedItem(item, 'sub'))),
              subExpanded && h('div', {
                className: 'flex flex-col gap-1 px-1 py-1 border-t border-border max-h-48 overflow-y-auto',
                'data-testid': 'agy-subagent-expanded-list'
              }, ...subEntries.map(item => renderRelatedItem(item, 'sub')))),
            btwEntries.length > 0 && h('div', {
              className: 'rounded-lg border border-border overflow-hidden',
              'data-testid': 'agy-btw-contexts'
            },
              h('button', {
                type: 'button',
                'data-testid': 'agy-btw-summary-toggle',
                'aria-expanded': btwExpanded,
                onClick: () => setBtwExpanded(v => !v),
                title: uiText('/btw 是从主对话派生出的独立副本，聊天内容不会回写主对话；点击展开或收起明细', '/btw side chats are forked copies that never write back to main context; click to toggle details'),
                className: 'w-full flex items-center justify-between gap-2 px-2 py-1.5 text-compact hover:bg-secondary/70 transition-colors cursor-pointer'
              },
                h('div', { className: 'flex items-center gap-1.5 min-w-0' },
                  h('span', { className: 'text-muted-foreground shrink-0', style: { fontSize: 11 } }, btwExpanded ? '▾' : '▸'),
                  typeof dq === 'function' ? h('span', { className: 'inline-flex items-center justify-center shrink-0 opacity-85 leading-none' }, h(dq, { name: 'fork_left', size: 13 })) : null,
                  h('span', { className: 'font-medium text-foreground truncate' }, uiText('/btw 临时对话', '/btw side chats')),
                  h('span', {
                    className: 'inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full tabular-nums leading-none shrink-0',
                    style: { fontSize: 10.5, background: 'color-mix(in srgb, #8b5cf6 14%, transparent)', color: '#8b5cf6' }
                  }, String(btwEntries.length)),
                  runningBtwEntries.length > 0 && h('span', {
                    className: 'inline-flex items-center gap-1 px-1.5 rounded-full tabular-nums shrink-0',
                    style: { fontSize: 10.5, background: 'color-mix(in srgb, var(--primary) 14%, transparent)', color: 'var(--primary)' }
                  },
                    h('span', { style: { width: 5, height: 5, borderRadius: 9999, background: '#2563eb' } }),
                    uiText(`${runningBtwEntries.length} 运行中`, `${runningBtwEntries.length} running`))),
                h('span', { className: 'text-muted-foreground whitespace-nowrap shrink-0', style: { fontSize: 11 } }, uiText('独立副本不回写', 'No write-back'))),
              !btwExpanded && runningBtwEntries.length > 0 && h('div', {
                className: 'flex flex-col gap-1 px-1 py-1 border-t border-border',
                'data-testid': 'agy-btw-running-preview'
              }, ...runningBtwEntries.map(item => renderRelatedItem(item, 'btw'))),
              btwExpanded && h('div', {
                className: 'flex flex-col gap-1 px-1 py-1 border-t border-border max-h-48 overflow-y-auto',
                'data-testid': 'agy-btw-expanded-list'
              }, ...btwEntries.map(item => renderRelatedItem(item, 'btw')))))));
    }

    // Last 14 request speeds with an average line and hover readout (ported from agy-powertools PR #149, MIT).
    let sparkSeq = 0;
    function TpsSparkline({ requests, avg }) {
      const [hover, setHover] = R.useState ? R.useState(null) : [null, () => {}];
      const idRef = R.useRef ? R.useRef('') : { current: '' };
      if (!idRef.current) idRef.current = `agy-spark-${++sparkSeq}`;
      const series = (Array.isArray(requests) ? requests : [])
        .map((r, i) => ({ v: Number(r?.tps), idx: i + 1, model: typeof r?.model === 'string' ? r.model : '', ts: Number(r?.timestampMs) }))
        .filter(p => Number.isFinite(p.v) && p.v > 0).slice(-14);
      if (series.length < 2) return null;
      const W = 244, H = 52, padX = 5, padTop = 7, padBot = 5;
      const vals = series.map(p => p.v), base = Number.isFinite(avg) ? avg : vals[0];
      const max = Math.max(...vals, base, 1) * 1.08, min = Math.max(0, Math.min(...vals, base) * 0.72), span = Math.max(max - min, 1);
      const toY = v => H - padBot - ((v - min) / span) * (H - padTop - padBot);
      const pts = series.map((p, i) => ({ ...p, x: padX + (i / (series.length - 1)) * (W - padX * 2), y: toY(p.v) }));
      let line = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], cx = ((a.x + b.x) / 2).toFixed(1);
        line += ` C${cx},${a.y.toFixed(1)} ${cx},${b.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
      }
      const last = pts[pts.length - 1], hp = hover != null ? pts.find(p => p.idx === hover) : null;
      const area = `${line} L${last.x.toFixed(1)},${H - 2} L${pts[0].x.toFixed(1)},${H - 2} Z`;
      const time = ms => { if (!Number.isFinite(ms)) return ''; try { return new Date(ms).toLocaleTimeString(options.language || 'zh-CN', { hour12: false }); } catch { return ''; } };
      return h('div', { className: 'px-2 py-1', 'data-testid': 'agy-throughput-sparkline' },
        h('div', { className: 'flex items-center justify-between gap-2 text-compact tabular-nums' },
          hp ? h('span', { className: 'text-foreground whitespace-nowrap shrink-0', 'data-testid': 'agy-spark-readout' }, `#${hp.idx} ${hp.v} tok/s`)
            : h('span', { className: 'text-muted-foreground' }, uiText('近期速度趋势', 'Recent speed')),
          h('span', { className: 'text-muted-foreground truncate min-w-0' }, hp
            ? [hp.model, time(hp.ts)].filter(Boolean).join(' ')
            : (Number.isFinite(avg) ? uiText(`近 ${series.length} 次 · 均值 ${avg} tok/s`, `Last ${series.length} · avg ${avg} tok/s`) : uiText(`近 ${series.length} 次`, `Last ${series.length}`)))),
        h('svg', {
          viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': uiText('近期请求速度曲线', 'Recent request speed chart'),
          style: { width: '100%', height: H, display: 'block', overflow: 'visible', cursor: 'crosshair' },
          onMouseMove: ev => {
            const rect = ev.currentTarget?.getBoundingClientRect?.(), width = rect?.width > 0 ? rect.width : W;
            const x = ((ev.clientX - (rect?.left || 0)) / width) * W;
            setHover(pts.reduce((best, p) => Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best, pts[0]).idx);
          },
          onMouseLeave: () => setHover(null)
        },
          h('defs', null, h('linearGradient', { id: idRef.current, x1: '0', y1: '0', x2: '0', y2: '1' },
            h('stop', { offset: '0%', stopColor: 'var(--primary)', stopOpacity: '0.24' }),
            h('stop', { offset: '100%', stopColor: 'var(--primary)', stopOpacity: '0' }))),
          Number.isFinite(avg) && h('line', { 'data-testid': 'agy-spark-avg-line', x1: padX, x2: W - padX, y1: toY(avg).toFixed(1), y2: toY(avg).toFixed(1), stroke: 'var(--muted-foreground)', strokeWidth: 1, strokeDasharray: '3 3', opacity: 0.55 }),
          h('path', { d: area, fill: `url(#${idRef.current})` }),
          h('path', { d: line, fill: 'none', stroke: 'var(--primary)', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
          hp
            ? h(R.Fragment, null,
              h('line', { x1: hp.x.toFixed(1), x2: hp.x.toFixed(1), y1: 2, y2: H - 2, stroke: 'var(--foreground)', strokeWidth: 1, strokeDasharray: '2 2', opacity: 0.35 }),
              h('circle', { cx: hp.x.toFixed(1), cy: hp.y.toFixed(1), r: 3.5, fill: 'var(--card, var(--background))', stroke: 'var(--primary)', strokeWidth: 2 }))
            : h('circle', { cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: 2.5, fill: 'var(--primary)' })));
    }

    function SessionStatsDetails({ data }) {
      useRevision();
      const stats = data.telemetry;
      const subItems = options.subagentTelemetry && data?.conversationId === currentId()
        ? subagentList.map(meta => subagentStats.get(meta.id)).filter(Boolean)
        : [];
      let subTokens = 0, subIn = 0, subCache = 0, subReqs = 0, subTools = 0, subCost = 0, subPriced = 0;
      for (const s of subItems) {
        const st = s.telemetry || {};
        subTokens += st.totalTokens || 0;
        subIn += st.inputTokens || 0;
        subCache += st.cacheReadTokens || 0;
        subReqs += st.requestCount || 0;
        subTools += st.toolCount || 0;
        if (typeof s.costUsd === 'number' && Number.isFinite(s.costUsd)) { subCost += s.costUsd; subPriced++; }
      }
      const subCachePct = subIn + subCache > 0 ? Number((subCache / (subIn + subCache) * 100).toFixed(1)) : null;
      return h('div', { className: 'flex flex-col pb-0.5', 'data-testid': 'agy-session-stats' },
        h('div', { className: 'px-2 pt-1.5 pb-1 text-compact font-medium text-muted-foreground' }, t('会话统计')),
        data?.sqlite === false && h('p', { className: 'px-2 py-1 text-xs text-muted-foreground', 'data-testid': 'agy-remote-sqlite-hint' },
          uiText('部分统计无法显示。请在远端服务器上安装 Node.js 22.13 或更高版本。',
            'Some statistics are unavailable. Install Node.js 22.13 or later on the remote server.')),
        row('轮次 / 步数', `${stats.turnCount} / ${stats.stepCount}`, 'turns'),
        row('累计 Token', tokens(stats.totalTokens), 'tokens'),
        data.costUsd != null && row('API 参考费用', moneyText(data.costUsd), 'cost'),
        row('平均速度', stats.tps == null ? tokens(null) : `${stats.tps} tok/s`, 'speed'),
        h('div',{title:t('峰值为单次请求的最高平均速度。')},row('峰值速度', stats.peakTps == null ? tokens(null) : `${stats.peakTps} tok/s`, 'peak')),
        row('最近速度', stats.latestTps == null ? tokens(null) : `${stats.latestTps} tok/s`, 'latest'),
        h(TpsSparkline, { requests: data.requests, avg: stats.tps }),
        stats.latestCacheHitPercent != null && h('div', { title: uiText('最近一次成功请求的瞬时缓存复用占比，与左侧上下文浮窗口径一致。', 'Single-step cache share of the latest non-error request, matching the Context popover.') },
          row(uiText('本步缓存命中', 'Latest cache hit'), `${stats.latestCacheHitPercent}%`, 'cache-latest')),
        h('div', { title: uiText('本会话所有历史请求（含首轮冷启动）累计计算的总体缓存命中率。', 'Cumulative cache hit rate across every request in this session, including cold starts.') },
          row(uiText('累计缓存命中', 'Session avg cache'), stats.cacheHitPercent == null ? tokens(null) : `${stats.cacheHitPercent}%`, 'cache')),
        h(CacheObservation,{data}),
        h(k0,{trigger:uiText('更多统计','More statistics'),defaultExpanded:false},
          row('输入',tokens(stats.inputTokens),'input'),row('缓存读取',tokens(stats.cacheReadTokens),'cache-tokens'),row('输出',tokens(stats.outputTokens),'output'),
          row('思考 Token',tokens(stats.thinkingTokens),'thinking'),row('请求次数',String(stats.requestCount),'requests'),row('错误次数',String(stats.errorCount),'errors'),row('工具调用',String(stats.toolCount),'tool-count')),
        separator('time-separator'),
        row('模型用时', duration(stats.modelTimeMs), 'model'), row('工具用时', duration(stats.toolTimeMs), 'tools'),
        row('首 Token 延迟', duration(stats.avgTtftMs), 'ttft'),
        subItems.length > 0 && h(R.Fragment, null,
          separator('subagent-stats-separator'),
          h('div', { className: 'px-2 pt-1 pb-0.5' }, h(SubagentSectionHeader, { label: uiText('子智能体汇总', 'Subagents'), count: subItems.length, testId: 'agy-subagent-stats-summary' })),
          row(uiText('子智能体 Token', 'Subagent tokens'), tokens(subTokens), 'sub-total-tokens'),
          row(uiText('含子智能体总计', 'Combined total'), tokens((stats.totalTokens || 0) + subTokens), 'combined-tokens'),
          row(uiText('请求 / 工具调用', 'Requests / tools'), `${subReqs} / ${subTools}`, 'sub-reqs-tools'),
          subCachePct != null && row(uiText('子智能体缓存命中', 'Subagent cache'), `${subCachePct}%`, 'sub-cache-pct'),
          subPriced > 0 && row(uiText('子智能体参考费用', 'Subagent est. cost'), moneyText(subCost), 'sub-cost-total'),
          subPriced > 0 && data.costUsd != null && row(uiText('含子智能体总费用', 'Combined est. cost'), moneyText(data.costUsd + subCost), 'combined-cost')));
    }

    function SpeedIcon({ tps, size = 16 }) {
      // Circular dashboard dial inspired by Remix Icon dashboard-2-line, matched 1:1 to Ring (16x16 circle).
      const deg = tps == null ? -80 : Math.round(Math.max(-105, Math.min(105, (tps - 45) * 2.2)));
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', className: 'shrink-0', 'aria-hidden': true },
        h('circle', { cx: 12, cy: 12, r: 9.1, strokeWidth: 2.15 }),
        h('path', { d: 'M7.7 16.3a6.1 6.1 0 1 1 8.6 0', strokeWidth: 1.55, strokeOpacity: 0.35 }),
        h('line', { x1: 12, y1: 12.2, x2: 12, y2: 6.4, strokeWidth: 2, style: { transformOrigin: '12px 12.2px', transform: `rotate(${deg}deg)`, transition: 'transform 220ms ease-out' } }),
        h('circle', { cx: 12, cy: 12.2, r: 1.5, fill: 'currentColor', stroke: 'none' }));
    }
    function ContextVial({ data, source }) {
      const host = R.useRef(null), widget = R.useRef(null);
      const api = vialApi();
      const props = api?.props(data, source);
      R.useLayoutEffect(() => {
        widget.current = api?.mount(host.current, props);
        return () => { widget.current?.unmount(); widget.current = null; };
      }, []);
      R.useLayoutEffect(() => { widget.current?.update(props); });
      return h('div', { ref: host });
    }

    function QuotaRing({ percent, inner = null, outerColor, innerColor, size = 14, strokeWidth = 2 }) {
      const clamped = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
      const half = size / 2;
      if (inner != null) {
        // Outer ring = 5-hour window, inner ring = weekly window.
        const sw = Math.max(1.4, strokeWidth * 0.8), rOuter = half - sw / 2, rInner = rOuter - sw - 1;
        const arc = (r, pct, color) => {
          const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
          return [h('circle', { cx: half, cy: half, r, fill: 'none', stroke: color || 'currentColor', strokeOpacity: 0.16, strokeWidth: sw }),
            h('circle', { cx: half, cy: half, r, fill: 'none', stroke: color || 'currentColor', strokeWidth: sw, strokeLinecap: 'round',
              pathLength: 100, strokeDasharray: 100, strokeDashoffset: 100 - p, opacity: p > 0 ? 1 : 0, transform: `rotate(-90 ${half} ${half})` })];
        };
        return h('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, className: 'shrink-0 agy-codex-quota-ring', 'aria-hidden': true, 'data-testid': 'agy-dual-quota-ring' },
          ...arc(rOuter, clamped, outerColor), ...arc(rInner, inner, innerColor));
      }
      const r = (size - strokeWidth) / 2;
      return h('svg', {
        width: size,
        height: size,
        viewBox: `0 0 ${size} ${size}`,
        className: 'shrink-0 agy-codex-quota-ring',
        'aria-hidden': true
      },
        h('circle', {
          cx: half, cy: half, r,
          fill: 'none', stroke: 'currentColor', strokeOpacity: 0.16, strokeWidth
        }),
        h('circle', {
          cx: half, cy: half, r,
          fill: 'none', stroke: 'currentColor', strokeWidth,
          strokeLinecap: 'round',
          pathLength: 100,
          strokeDasharray: 100,
          strokeDashoffset: 100 - clamped,
          opacity: clamped > 0 ? 1 : 0,
          transform: `rotate(-90 ${half} ${half})`,
          style: { transition: 'stroke-dashoffset 140ms ease-out, opacity 140ms ease-out' }
        }));
    }

    function readQuotaResetMs(b, frac) {
      if (frac != null && frac >= 1 && b?.description === '') return null;
      const ts = b?.resetTime;
      const D = globalThis.__agyDashboard;
      if (D?.timestampToMs) return D.timestampToMs(ts) ?? D.timestampToMs(b?.resetTimeMs);
      if (Number.isFinite(ts)) return ts;
      if (ts?.seconds != null) {
        const ms = Number(ts.seconds) * 1000 + Math.floor((Number(ts.nanos) || 0) / 1e6);
        if (Number.isFinite(ms)) return ms;
      }
      return Number.isFinite(b?.resetTimeMs) ? b.resetTimeMs : null;
    }

    function formatCompactQuotaReset(ms, now = Date.now()) {
      if (!Number.isFinite(ms)) return '';
      const diffMs = ms - now;
      if (diffMs <= 0) return '';
      const lang = options.language || 'zh-CN';
      const totalMin = Math.max(1, Math.ceil(diffMs / 60000));
      const days = Math.floor(totalMin / 1440);
      const hours = Math.floor((totalMin % 1440) / 60);
      const mins = totalMin % 60;
      if (lang.startsWith('zh-') || lang === 'yue') {
        const textVal = days > 0
          ? (hours > 0 ? `${days}天${hours}小时后` : `${days}天后`)
          : hours > 0
            ? (mins > 0 ? `${hours}小时${mins}分后` : `${hours}小时后`)
            : `${mins}分后`;
        return uiText(textVal, textVal);
      }
      if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
      if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
      return `${mins}m`;
    }

    function quotaGroupShortName(group) {
      const m = globalThis.__agyAccounts?.quotaGroupMeta?.(group);
      if (m?.compactName) return m.compactName;
      const name = String(group?.displayName || '').trim();
      const bIds = (group?.buckets || []).map(b => b?.bucketId || '').join(' ');
      if (/carbon/i.test(bIds) || (/carbon/i.test(name) && !/^gemini models$/i.test(name))) return 'Carbon';
      if (/argon/i.test(bIds) || (/argon/i.test(name) && !/^gemini models$/i.test(name))) return 'Argon';
      return /claude|anthropic|opus|sonnet|haiku|fable|gpt|openai|\bo[134]\b|\b3p\b/i.test(`${name} ${bIds}`) ? 'Claude/GPT' : /gemini/i.test(`${name} ${bIds}`) ? 'Gemini' : name || '-';
    }

    function resolveComposerQuota(modelLabel, winMode) {
      const groups = account?.groups;
      if (!Array.isArray(groups) || !groups.length) return null;
      const label = String(modelLabel || adapter.capabilities?.()?.model || '');
      const helperKey = /\bhelium\b/i.test(label) ? 'gemini' : globalThis.__agyAccounts?.resolveModelQuotaGroup?.(label, groups);
      const hasCarbon = groups.some(g => (/carbon/i.test(g?.displayName || '') && !/^gemini models$/i.test(String(g?.displayName || '').trim())) || (g?.buckets || []).some(b => /carbon/i.test(b?.bucketId || '')));
      const hasArgon = groups.some(g => (/argon/i.test(g?.displayName || '') && !/^gemini models$/i.test(String(g?.displayName || '').trim())) || (g?.buckets || []).some(b => /argon/i.test(b?.bucketId || '')));
      const wantKey = helperKey
        || (/claude|anthropic|opus|sonnet|haiku|fable|gpt|openai|\bo[134](?:[-_\s]|$)|\b3p\b/i.test(label) ? 'claude'
          : (hasCarbon && /carbon/i.test(label)) ? 'carbon'
          : (hasArgon && /argon/i.test(label)) ? 'argon'
          : 'gemini');
      const groupMeta = globalThis.__agyAccounts?.quotaGroupMeta;
      const matchGroup = groups.find((g, i) => {
        if (typeof groupMeta === 'function') return groupMeta(g, i).key === wantKey;
        const name = String(g?.displayName || '').trim();
        const bIds = (g?.buckets || []).map(b => b?.bucketId || '').join(' ');
        const text = `${name} ${bIds}`;
        const carbon = /carbon/i.test(bIds) || (/carbon/i.test(name) && !/^gemini models$/i.test(name));
        const argon = /argon/i.test(bIds) || (/argon/i.test(name) && !/^gemini models$/i.test(name));
        if (wantKey === 'carbon') return carbon;
        if (wantKey === 'argon') return argon;
        if (carbon || argon) return false;
        if (wantKey === 'claude') return /claude|anthropic|opus|sonnet|haiku|fable|gpt|openai|\bo[134]\b|\b3p\b/i.test(text);
        return /gemini/i.test(text);
      }) || groups[0];
      if (!matchGroup) return null;
      const readFrac = b => {
        const raw = b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
        return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
      };
      const buckets = (Array.isArray(matchGroup.buckets) ? matchGroup.buckets : []).filter(b => b && b.disabled !== true).map(b => {
        const fraction = readFrac(b);
        return {
          window: b?.window === 'weekly' || /weekly/i.test(b?.bucketId || '') ? 'weekly' : '5h',
          fraction,
          resetMs: fraction != null ? readQuotaResetMs(b, fraction) : null
        };
      }).filter(b => b.fraction != null);
      if (!buckets.length) return null;
      const fiveH = buckets.find(b => b.window === '5h') || null;
      const weekly = buckets.find(b => b.window === 'weekly') || null;
      const mode = winMode || options.composerQuotaWindow || 'auto';
      if (mode === 'both' && fiveH && weekly) {
        const lower = weekly.fraction < fiveH.fraction ? weekly : fiveH;
        return { fraction: lower.fraction, window: 'both', resetMs: lower.resetMs, fiveH: fiveH.fraction, weekly: weekly.fraction,
          fiveHResetMs: fiveH.resetMs, weeklyResetMs: weekly.resetMs, groupName: matchGroup.displayName || '', shortName: quotaGroupShortName(matchGroup) };
      }
      const active = mode === 'weekly'
        ? (weekly || fiveH)
        : mode === '5h'
          ? (fiveH || weekly)
          : (fiveH && weekly) ? (weekly.fraction < fiveH.fraction ? weekly : fiveH) : (fiveH || weekly);
      return active ? {
        fraction: active.fraction,
        fiveH: fiveH?.fraction, weekly: weekly?.fraction,
        window: active.window,
        resetMs: active.resetMs,
        groupName: matchGroup.displayName || '',
        shortName: quotaGroupShortName(matchGroup)
      } : null;
    }

    const WAVY_PERIOD = 18;
    const WAVY_SVG_WIDTH = WAVY_PERIOD * 20;
    function buildWavyPath(amp, cy = 5) {
      const half = WAVY_PERIOD / 2;
      const ctrlY = (cy - amp * 2).toFixed(2);
      const parts = [`M 0 ${cy} Q ${half / 2} ${ctrlY} ${half} ${cy}`];
      for (let x = WAVY_PERIOD; x <= WAVY_SVG_WIDTH; x += half) parts.push(`T ${x} ${cy}`);
      return parts.join(' ');
    }
    const WAVY_PATH_ACTIVE = buildWavyPath(1.65);
    const WAVY_PATH_CALM = buildWavyPath(1.2);

    function Md3WavyBar({ pct, color, active = true, animated = true, tracked = false }) {
      const clamped = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
      const roundedPct = Math.round(clamped);
      const showFill = clamped > 0;
      const showRest = clamped < 100;
      const fillWidth = clamped >= 100 ? '100%' : clamped >= 97 ? 'calc(100% - 9px)' : `${clamped}%`;
      const strokeWidth = active ? (tracked ? 2.65 : 2.35) : 2.2;
      return h('div', {
        className: 'agy-wavy-bar',
        'aria-hidden': true,
        'data-testid': 'agy-md3-wavy-bar',
        'data-percent': String(roundedPct),
        'data-active': active ? 'true' : 'false',
        'data-animated': animated && showFill ? 'true' : 'false',
        'data-tracked': tracked ? 'true' : undefined
      },
        showFill && h('div', {
          className: 'agy-wavy-fill',
          style: { width: fillWidth, minWidth: clamped < 100 ? 6 : undefined }
        },
          h('svg', {
            className: 'agy-wavy-svg',
            viewBox: `0 0 ${WAVY_SVG_WIDTH} 10`,
            width: WAVY_SVG_WIDTH,
            height: 10,
            preserveAspectRatio: 'xMinYMid meet',
            'aria-hidden': true
          },
            h('path', {
              d: active ? WAVY_PATH_ACTIVE : WAVY_PATH_CALM,
              fill: 'none',
              stroke: color,
              strokeWidth,
              strokeLinecap: 'round',
              strokeLinejoin: 'round'
            }))),
        showRest && h('span', { className: 'agy-wavy-rest' }));
    }

    function QuotaResetNotice() {
      const [notice, setNotice] = R.useState(null);
      R.useEffect(() => {
        let active = true;
        request('quota.latestReset', {}).then(reply => {
          if (active && reply?.notice) setNotice(reply.notice);
        }).catch(() => {});
        return () => { active = false; };
      }, []);
      if (!notice || !Number.isFinite(notice.announcedAt)) return null;
      const time = new Date(notice.announcedAt).toLocaleString(options.language || 'zh-CN', { dateStyle: 'short', timeStyle: 'short' });
      const label = notice.provisional ? uiText('重置公告（待确认）', 'Reset notice (unconfirmed)')
        : notice.scope === 'all' ? uiText('最近全员重置', 'Latest reset for all users') : uiText('最近重置公告', 'Recent reset');
      const link = { target: '_blank', rel: 'noopener noreferrer', style: { textDecoration: 'underline' } };
      return h('div', { className: 'flex flex-wrap items-center gap-2 px-3 py-2 border-t border-border/60 text-xs', 'data-testid': 'agy-quota-reset-notice' },
        h('a', { ...link, href: notice.source }, label + ' ' + time),
        h('a', { ...link, href: 'https://gemini-resets.com/zh-CN?ref=gh-agy-max' }, 'Gemini Resets'),
        h('button', { type: 'button', 'aria-label': uiText('关闭重置公告', 'Disable reset notices'),
          onClick: () => { setNotice(null); void changeSettings({ quotaResetNotices: false }); } }, '×'));
    }

    function ComposerQuotaDetails({ modelLabel, refreshing: controlledRefreshing, onRefresh, onClose, open }) {
      useRevision();
      const [localRefreshing, setLocalRefreshing] = R.useState ? R.useState(false) : [false, () => {}];
      const refreshing = controlledRefreshing !== undefined ? Boolean(controlledRefreshing) : localRefreshing;
      const groups = Array.isArray(account?.groups) ? account.groups : [];
      const curWin = options.composerQuotaWindow || 'auto';
      const activeQuota = resolveComposerQuota(modelLabel, curWin);
      const H = globalThis.__agyAccounts || null;
      const lang = options.language || 'zh-CN';
      const now = Date.now();
      const shortLabel = quotaGroupShortName;
      const fmtCompactReset = ms => formatCompactQuotaReset(ms, now);
      const fmtResetTip = ms => {
        if (!Number.isFinite(ms) || ms <= now) return '';
        if (H?.formatResetCountdown) return H.formatResetCountdown(ms, now, lang);
        return '';
      };
      const rows = groups.map((group, idx) => {
        const buckets = (Array.isArray(group?.buckets) ? group.buckets : [])
          .filter(b => b && b.disabled !== true)
          .map(b => {
            const raw = b?.remaining?.case === 'remainingFraction' ? b.remaining.value : b?.remainingFraction;
            const frac = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : null;
            if (frac == null) return null;
            const win = b?.window === 'weekly' || /weekly/i.test(b?.bucketId || '') ? 'weekly' : '5h';
            const pct = Math.round(frac * 100);
            const resetMs = readQuotaResetMs(b, frac);
            const est = Array.isArray(estimates) ? estimates.find(e => e && e.bucketId === b?.bucketId) : null;
            const liveFull = typeof est?.estimateUsd === 'number' && Number.isFinite(est.estimateUsd) ? est.estimateUsd : null;
            const priorFull = liveFull == null && typeof est?.priorEstimateUsd === 'number' && Number.isFinite(est.priorEstimateUsd) ? est.priorEstimateUsd : null;
            const estFullUsd = liveFull ?? priorFull;
            const isPrior = liveFull == null && priorFull != null;
            const estRemUsd = estFullUsd != null
              ? (liveFull != null && typeof est?.remainingUsd === 'number' && Number.isFinite(est.remainingUsd)
                  ? est.remainingUsd
                  : (isPrior && typeof est?.priorRemainingUsd === 'number' && Number.isFinite(est.priorRemainingUsd) ? est.priorRemainingUsd : estFullUsd * frac))
              : null;
            return { id: b?.bucketId || `${idx}-${win}`, win, pct, resetMs, estFullUsd, estRemUsd, isPrior };
          })
          .filter(Boolean);
        const ordered = [...buckets.filter(b => b.win === '5h'), ...buckets.filter(b => b.win === 'weekly')];
        if (!ordered.length) return null;
        const isCurrent = Boolean(activeQuota?.groupName && group?.displayName === activeQuota.groupName);
        return { group, idx, ordered, isCurrent };
      }).filter(Boolean);
      const hairlineStyle = { borderTop: '1px solid color-mix(in srgb, var(--border) 60%, transparent)' };
      const winItems = [
        ['auto', uiText('自动', 'Auto')],
        ['5h', '5h'],
        ['weekly', uiText('周', 'Wk')],
        ['both', uiText('双', 'Both')]
      ];
      const openBtn = h('button', {
        type: 'button',
        className: 'agy-qpop-footer-btn no-underline',
        style: { textDecoration: 'none' },
        'data-testid': 'agy-composer-quota-open-tab',
        onClick: () => { onClose?.(); openManagementTab('quota'); }
      },
        h('span', { style: { textDecoration: 'none' } }, uiText('查看用量与额度', 'View usage & quota')),
        h('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'shrink-0 opacity-65 agy-qpop-chevron', 'aria-hidden': true },
          h('path', { d: 'M9 6l6 6-6 6' })));
      return h('div', { className: 'flex flex-col agy-qpop-details', 'data-testid': 'agy-composer-quota-details' },
        h('div', {
          className: 'px-3 pt-2.5 pb-2 flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground',
          style: { fontSize: 12, lineHeight: 1.3 }
        },
          h('span', { className: 'truncate' }, uiText('账号额度', 'Account quota')),
          h('div', { className: 'flex items-center gap-1.5 shrink-0' },
            h('div', { className: 'agy-qpop-win-group', role: 'group', 'aria-label': uiText('额度周期', 'Quota window'), 'data-testid': 'agy-composer-quota-win-picker' },
              ...winItems.map(([wKey, wLabel]) => h('button', {
                key: wKey,
                type: 'button',
                className: 'agy-qpop-win-btn',
                'aria-pressed': curWin === wKey,
                'data-testid': `agy-composer-quota-win-${wKey}`,
                onClick: () => { if (curWin !== wKey) void changeSettings({ composerQuotaWindow: wKey }); }
              }, wLabel))),
            typeof dq === 'function' && h(Uy, {
              variant: 'ghost', size: 'icon', type: 'button',
              className: 'h-[22px] w-[22px] rounded-md text-muted-foreground hover:text-foreground',
              style: { width: 22, height: 22, padding: 0, border: 0 },
              disabled: refreshing,
              'aria-label': uiText('刷新当前账号额度', 'Refresh current account quota'),
              'data-testid': 'agy-composer-quota-refresh',
              onClick: () => {
                if (refreshing) return;
                if (typeof onRefresh === 'function') { onRefresh(); return; }
                setLocalRefreshing(true);
                void Promise.resolve(refreshAccount(true)).catch(() => {}).finally(() => { if (!disposed) setLocalRefreshing(false); });
              }
            }, h(dq, { name: 'refresh', size: 13, className: refreshing ? 'animate-spin' : '' })))),
        rows.length > 0
          ? rows.map(({ group, idx, ordered, isCurrent }) => h('div', {
              key: group.displayName || idx,
              className: 'border-t border-border/60 px-3 py-2.5 flex flex-col gap-2.5 agy-qpop-group',
              style: hairlineStyle,
              'data-testid': `agy-composer-quota-group-${idx}`,
              'data-active': isCurrent ? 'true' : 'false'
            },
              h('div', { className: 'flex items-center gap-2 min-w-0' },
                h('span', {
                  className: `w-1.5 h-1.5 rounded-full shrink-0${isCurrent ? ' agy-qpop-dot-active' : ''}`,
                  style: {
                    width: 6,
                    height: 6,
                    borderRadius: 9999,
                    flexShrink: 0,
                    background: isCurrent ? 'var(--primary)' : 'color-mix(in srgb, var(--muted-foreground) 42%, transparent)'
                  },
                  'aria-hidden': true
                }),
                h('span', {
                  className: 'truncate',
                  'data-testid': `agy-composer-quota-group-title-${idx}`,
                  style: {
                    fontSize: 13,
                    fontWeight: 600,
                    lineHeight: 1.3,
                    color: isCurrent ? 'var(--foreground)' : 'color-mix(in srgb, var(--foreground) 76%, transparent)'
                  }
                }, shortLabel(group))),
              ...ordered.map(b => {
                const winLabel = b.win === 'weekly' ? uiText('周', 'Weekly') : '5h';
                const resetText = fmtCompactReset(b.resetMs);
                const resetTip = fmtResetTip(b.resetMs);
                const isTracked = Boolean(isCurrent && activeQuota?.window === b.win);
                const pctColor = b.pct < 10
                  ? 'var(--error)'
                  : b.pct < 25
                    ? 'var(--warning)'
                    : isTracked
                      ? 'var(--foreground)'
                      : isCurrent
                        ? 'color-mix(in srgb, var(--foreground) 86%, transparent)'
                        : 'color-mix(in srgb, var(--foreground) 72%, transparent)';
                const barColor = b.pct < 10
                  ? 'var(--error)'
                  : b.pct < 25
                    ? 'var(--warning)'
                    : isTracked
                      ? 'var(--primary)'
                      : isCurrent
                        ? 'color-mix(in srgb, var(--primary) 78%, transparent)'
                        : 'color-mix(in srgb, var(--primary) 54%, transparent)';
                const fmtShortUsd = v => v >= 10 ? `$${Math.round(v)}` : `$${v.toFixed(1)}`;
                const wkUsdHint = b.win === 'weekly' && b.estFullUsd != null && b.estRemUsd != null
                  ? `~${fmtShortUsd(b.estRemUsd)}/${fmtShortUsd(b.estFullUsd)}`
                  : '';
                const wkUsdTip = b.win === 'weekly' && b.estFullUsd != null && b.estRemUsd != null
                  ? uiText(
                      `周限额预估${b.isPrior ? '（上轮参考）' : ''}：剩余 $${b.estRemUsd.toFixed(2)} / 满额 $${b.estFullUsd.toFixed(2)}`,
                      `Est. weekly${b.isPrior ? ' (prior cycle ref)' : ''}: $${b.estRemUsd.toFixed(2)} left / $${b.estFullUsd.toFixed(2)} cap`
                    )
                  : '';
                return h('div', {
                  key: b.id,
                  className: 'flex flex-col gap-1.5 tabular-nums',
                  'data-testid': `agy-composer-quota-bucket-${idx}-${b.win}`,
                  'data-tracked': isTracked ? 'true' : undefined
                },
                  h('div', { className: 'flex items-center justify-between gap-2' },
                    h('span', {
                      className: 'shrink-0 agy-qpop-win-label',
                      'data-tracked': isTracked ? 'true' : undefined,
                      style: isTracked ? { '--agy-track-accent': barColor } : undefined
                    }, winLabel),
                    h('span', { className: 'flex items-center gap-2 min-w-0' },
                      wkUsdHint && h('span', {
                        className: 'tabular-nums shrink-0',
                        'data-testid': `agy-composer-quota-usd-${idx}-${b.win}`,
                        style: { fontSize: 11, lineHeight: 1.3, color: 'var(--primary)', fontWeight: 500 },
                        title: wkUsdTip || undefined
                      }, wkUsdHint),
                      resetText && h('span', {
                        className: 'tabular-nums truncate',
                        style: { fontSize: 11, lineHeight: 1.3, color: 'color-mix(in srgb, var(--muted-foreground) 84%, transparent)' },
                        title: resetTip || undefined
                      }, resetText),
                      h('span', {
                        className: 'tabular-nums shrink-0',
                        style: { fontSize: 12, fontWeight: 600, lineHeight: 1.3, color: pctColor, minWidth: '2.6em', textAlign: 'right' }
                      }, `${b.pct}%`))),
                  h(Md3WavyBar, { pct: b.pct, color: barColor, active: isCurrent, animated: isCurrent, tracked: isTracked }));
              })))
          : h('div', { className: 'border-t border-border/60 px-3 py-2.5 text-muted-foreground', style: { ...hairlineStyle, fontSize: 12 } }, uiText('暂无可用额度数据', 'No quota data available')),
        open && options.quotaResetNotices === true && h(QuotaResetNotice),
        h('div', { className: 'border-t border-border/60 p-1.5', style: hairlineStyle },
          typeof KC === 'function' ? h(KC, { asChild: true }, openBtn) : openBtn));
    }

    function QuotaPopover({ placement = 'top-start', trigger, modelLabel = '' }) {
      const [open, setOpen] = R.useState ? R.useState(false) : [false, () => {}];
      const [refreshing, setRefreshing] = R.useState ? R.useState(false) : [false, () => {}];
      const mountedRef = R.useRef ? R.useRef(true) : { current: true };
      const inFlightRef = R.useRef ? R.useRef(false) : { current: false };
      if (R.useEffect) {
        R.useEffect(() => {
          mountedRef.current = true;
          return () => { mountedRef.current = false; };
        }, []);
      }
      const triggerRefresh = () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        setRefreshing(true);
        void Promise.resolve(refreshAccount(true)).catch(() => {}).finally(() => {
          inFlightRef.current = false;
          if (!disposed && mountedRef.current) setRefreshing(false);
        });
      };
      const handleOpenChange = next => {
        const willOpen = Boolean(next);
        setOpen(willOpen);
        if (willOpen) triggerRefresh();
      };
      return h(HC, { open, onOpenChange: handleOpenChange, placement, disableMobileSheet: false },
        h(IC, { asChild: true }, trigger),
        h(JC, {
          className: '!w-[272px] max-h-[80vh] overflow-y-auto',
          'data-testid': 'agy-composer-quota-popover',
          'aria-label': uiText('账号额度', 'Account quota'),
          role: 'dialog'
        }, h(ComposerQuotaDetails, {
          open, modelLabel,
          refreshing,
          onRefresh: triggerRefresh,
          onClose: () => setOpen(false)
        })));
    }

    function OverviewPinButton() {
      useRevision();
      if (!options.enabled || !hasMod('chat-flow')) return null;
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

    function InlineComposerQuota({ modelEl = null, modelLabel = '', quotaInfo = null }) {
      useRevision();
      const rawTipId = R.useId ? R.useId() : 'default';
      if (!options.enabled || !hasMod('telemetry') || !options.composerQuota) return null;
      const liveModelLabel = String((modelEl?.isConnected ? modelEl.textContent : '') || modelLabel || '').trim();
      const liveQuotaInfo = resolveComposerQuota(liveModelLabel, options.composerQuotaWindow) || quotaInfo;
      if (!liveQuotaInfo) return null;
      const mutedIndicators = options.composerIndicatorTone === 'muted';
      const quotaPct = Math.round(Math.max(0, Math.min(1, liveQuotaInfo.fraction)) * 100);
      const toneLevel = mutedIndicators ? 'normal' : quotaPct < 10 ? 'critical' : quotaPct < 25 ? 'warning' : 'normal';
      const quotaColor = toneLevel === 'critical' ? 'var(--error)' : toneLevel === 'warning' ? 'var(--warning)' : undefined;
      const dual = liveQuotaInfo.window === 'both';
      const fiveHPct = dual ? Math.round(liveQuotaInfo.fiveH * 100) : null, weeklyPct = dual ? Math.round(liveQuotaInfo.weekly * 100) : null;
      const toneFor = pct => mutedIndicators ? undefined : pct < 10 ? 'var(--error)' : pct < 25 ? 'var(--warning)' : undefined;
      const winText = liveQuotaInfo.window === 'weekly' ? uiText('周限额', 'Weekly') : '5h';
      const resetText = formatCompactQuotaReset(liveQuotaInfo.resetMs);
      const poolPrefix = liveQuotaInfo.shortName ? `${liveQuotaInfo.shortName} ` : '';
      const detailTail = dual
        ? `5h ${fiveHPct}% · ${uiText('周', 'Weekly')} ${weeklyPct}%`
        : (resetText ? `${winText} / ${resetText}` : winText);
      const tipText = dual
        ? uiText(`${poolPrefix}剩余 ${detailTail}`, `${poolPrefix}left: ${detailTail}`)
        : uiText(`${poolPrefix}剩余 ${quotaPct}% (${detailTail})`, `${poolPrefix}${quotaPct}% left (${detailTail})`);
      const tipId = `agy-quota-tip-${rawTipId}`;
      const hasPortalTip = typeof Sy === 'function';
      return h(R.Fragment, null,
        h(QuotaPopover, {
          placement: 'top-start',
          modelLabel: liveModelLabel,
          trigger: h(Uy, {
            variant: 'ghost', size: 'icon', type: 'button',
            'aria-label': tipText,
            'data-testid': 'agy-composer-quota-trigger',
            'data-placement': 'composer-inline',
            'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
            'data-tone-level': toneLevel,
            'data-window': liveQuotaInfo.window,
            'data-percent': String(quotaPct),
            'data-tip': tipText,
            'data-tooltip-id': hasPortalTip ? tipId : undefined,
            title: hasPortalTip ? undefined : tipText,
            className: 'agy-codex-quota-btn',
            style: quotaColor && !dual ? { color: quotaColor } : undefined
          }, dual
            ? h(QuotaRing, { percent: fiveHPct, inner: weeklyPct, outerColor: toneFor(fiveHPct), innerColor: toneFor(weeklyPct), size: 15, strokeWidth: 2 })
            : h(QuotaRing, { percent: quotaPct, size: 14, strokeWidth: 2 }))
        }),
        hasPortalTip && h(Sy, { id: tipId, place: 'top' },
          h('div', { className: 'flex flex-col items-center gap-0.5 text-center tabular-nums', 'data-testid': 'agy-composer-quota-tooltip' },
            h('span', { className: 'font-medium' }, dual ? `${poolPrefix}${uiText('剩余额度', 'Remaining')}` : `${poolPrefix}${uiText(`剩余 ${quotaPct}%`, `${quotaPct}% left`)}`),
            h('span', { className: 'opacity-75 text-[11px]' }, detailTail))));
    }
    function isForegroundMainConversation(cid, sourceEl = null) {
      if (!cid) return false;
      if (sourceEl && adapter.isNestedComposer?.(sourceEl)) return false;
      try {
        const mcl = adapter.store?.()?.getState?.()?.multiConvoLayout;
        if (mcl?.rootNode?.type === 'split' && Array.isArray(mcl.rootNode.children) && mcl.focusedPaneId) {
          const leaves = [], walk = n => { if (!n) return; if (n.type === 'pane') leaves.push(n); else if (Array.isArray(n.children)) n.children.forEach(walk); };
          walk(mcl.rootNode);
          const focused = leaves.find(p => p.id === mcl.focusedPaneId);
          if (focused?.cascadeId) return focused.cascadeId === cid;
        }
      } catch {}
      try {
        const routeCid = typeof location !== 'undefined' ? extractConversationIdFromPath(location.pathname) : '';
        if (routeCid) return routeCid === cid;
      } catch {}
      const cur = currentId();
      if (cur) return cur === cid;
      return true;
    }

    function visiblePaneConversationIds() {
      const ids = new Set();
      try {
        const mcl = adapter.store?.()?.getState?.()?.multiConvoLayout;
        if (mcl?.rootNode) {
          const walk = n => {
            if (!n) return;
            if (n.type === 'pane' && n.cascadeId) ids.add(n.cascadeId);
            else if (Array.isArray(n.children)) n.children.forEach(walk);
          };
          walk(mcl.rootNode);
        }
      } catch {}
      const cur = currentId();
      if (cur) ids.add(cur);
      return ids;
    }

    function visibleComposerConversationIds(primaryId = '') {
      const ids = visiblePaneConversationIds();
      if (primaryId) ids.add(primaryId);
      const dom = kit.dom || adapter?.dom || null;
      const triggers = dom?.queryAll
        ? dom.queryAll('composerTrigger')
        : (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function'
          ? document.querySelectorAll('[data-testid="model-selector-trigger"]')
          : []);
      for (const el of triggers) {
        const card = el?.closest?.('.surface-composer-card');
        if (!card) continue;
        const cid = clientComposerConversationId(el, card);
        if (cid) ids.add(cid);
      }
      return ids;
    }

    function syncKeepAliveSession(cid, rawObs, isActiveTurn = false, now = Date.now(), meta = null) {
      if (!cid) return null;
      if (meta?.source && adapter.isNestedComposer?.(meta.source)) return null;
      const latestReqMs = rawObs?.lastRequestAtMs || 0;
      let sess = cacheKeepAliveSessions.get(cid);
      if (!sess) {
        sess = {
          baselineLastReqMs: latestReqMs,
          anchorAtMs: latestReqMs,
          lastTouchAtMs: latestReqMs,
          lastActiveAtMs: meta?.touchActive ? now : (latestReqMs || now),
          wasActiveTurn: Boolean(isActiveTurn),
          pingCount: 0,
          lastHitPercent: rawObs?.hitPercent ?? null,
          tripReason: '',
          pausedForTurn: false,
          compacted: false,
          inFlight: false,
          lastRawObs: rawObs || null,
          cwTokens: Number(meta?.cwTokens) || Number(rawObs?.totalInputTokens) || 0,
          payloadWarning: Boolean(meta?.payloadWarning),
          isCompactedTail: Boolean(meta?.isCompactedTail),
          modelLabel: meta?.modelLabel || rawObs?.model || '',
          source: meta?.source || null,
          quotaInfo: meta?.quotaInfo || null,
          notifyUi: meta?.notifyUi || null
        };
        cacheKeepAliveSessions.set(cid, sess);
        const mapCap = Math.min(512, Math.max(64, (options.cacheKeepAliveMaxSessions || 5) + (options.cacheHotCompactMaxSessions || 5) + 16));
        if (cacheKeepAliveSessions.size > mapCap) {
          for (const [oldCid, oldSess] of cacheKeepAliveSessions.entries()) {
            if (oldCid !== cid && !oldSess.inFlight && !isForegroundMainConversation(oldCid, oldSess.source)) {
              cacheKeepAliveSessions.delete(oldCid);
              if (cacheKeepAliveSessions.size <= mapCap) break;
            }
          }
        }
        return sess;
      }
      if (rawObs) sess.lastRawObs = rawObs;
      if (meta) {
        if (Number(meta.cwTokens) > 0 || sess.cwTokens === 0) sess.cwTokens = Number(meta.cwTokens) || Number(rawObs?.totalInputTokens) || sess.cwTokens || 0;
        if (typeof meta.payloadWarning === 'boolean') sess.payloadWarning = meta.payloadWarning;
        if (typeof meta.isCompactedTail === 'boolean') sess.isCompactedTail = meta.isCompactedTail;
        if (meta.modelLabel || rawObs?.model) sess.modelLabel = meta.modelLabel || rawObs?.model || sess.modelLabel;
        if (meta.source !== undefined) sess.source = meta.source;
        if (meta.quotaInfo !== undefined) sess.quotaInfo = meta.quotaInfo;
        if (meta.notifyUi !== undefined) sess.notifyUi = meta.notifyUi;
        if (meta.touchActive) sess.lastActiveAtMs = Math.max(sess.lastActiveAtMs || 0, now);
      }
      if (isActiveTurn && !sess.inFlight) {
        sess.wasActiveTurn = true;
        if (latestReqMs > (sess.baselineLastReqMs || 0)) {
          sess.baselineLastReqMs = latestReqMs;
          sess.lastTouchAtMs = Math.max(sess.lastTouchAtMs || 0, latestReqMs);
        }
        sess.anchorAtMs = now;
        sess.lastActiveAtMs = now;
        sess.pingCount = 0;
        if (rawObs?.hitPercent != null) sess.lastHitPercent = rawObs.hitPercent;
        sess.tripReason = '';
        sess.pausedForTurn = false;
        sess.compacted = false;
        return sess;
      }
      if (sess.wasActiveTurn && !sess.inFlight) {
        // Turn just transitioned from running -> truly idle: start counting totalIdleMs fresh from turn completion!
        sess.wasActiveTurn = false;
        sess.anchorAtMs = now;
        sess.lastActiveAtMs = now;
        if (latestReqMs > (sess.baselineLastReqMs || 0)) {
          sess.baselineLastReqMs = latestReqMs;
          sess.lastTouchAtMs = Math.max(sess.lastTouchAtMs || 0, latestReqMs);
        } else {
          sess.lastTouchAtMs = Math.max(sess.lastTouchAtMs || 0, now);
        }
        sess.pingCount = 0;
      } else if (latestReqMs > (sess.baselineLastReqMs || 0) && !sess.inFlight) {
        sess.baselineLastReqMs = latestReqMs;
        sess.anchorAtMs = latestReqMs;
        sess.lastTouchAtMs = Math.max(sess.lastTouchAtMs || 0, latestReqMs);
        sess.lastActiveAtMs = Math.max(sess.lastActiveAtMs || 0, latestReqMs);
        sess.pingCount = 0;
        sess.lastHitPercent = rawObs?.hitPercent ?? sess.lastHitPercent;
        sess.tripReason = '';
        sess.pausedForTurn = false;
        sess.compacted = false;
      }
      return sess;
    }

    const payloadMb = 1024 * 1024;
    const payloadOverLimit = cw => Number.isFinite(cw?.activePayloadBytes)
      && cw.activePayloadBytes >= (options.payloadWarnMb ?? 6) * payloadMb;

    function ingestStateForKeepAlive(cid, dataObj, now = Date.now()) {
      if (!cid || !dataObj || dataObj._degraded) return;
      const calReqs = dashboard?.requests || dataObj?.modelCacheTtls || null;
      const rawObs = globalThis.__agyDashboard?.cacheObservation
        ? (globalThis.__agyDashboard.cacheObservation(dataObj?.requests || [], now, cid, calReqs, dataObj?.cacheDropRates ?? dashboard?.pricing?.rates)
          || globalThis.__agyDashboard.cacheObservation(dataObj?.requests || [], now, '', calReqs, dataObj?.cacheDropRates ?? dashboard?.pricing?.rates))
        : null;
      const overPayload = payloadOverLimit(dataObj?.contextWindow);
      if (!rawObs && !overPayload && !cacheKeepAliveSessions.has(cid)) return;
      const isActive = Boolean(isExecActive(adapter.executionState?.(cid)));
      const isFg = isForegroundMainConversation(cid, null);
      syncKeepAliveSession(cid, rawObs, isActive, now, {
        cwTokens: Number(dataObj?.contextWindow?.usedTokens) || Number(rawObs?.totalInputTokens) || 0,
        payloadWarning: overPayload,
        isCompactedTail: Boolean(dataObj?.contextWindow?.compacted || dataObj?.compacted),
        modelLabel: rawObs?.model || '',
        touchActive: isFg
      });
    }

    function canCompactIdleConversation(cid, source, { allowBackground = false } = {}) {
      const allowedTarget = allowBackground ? Boolean(cid) : isForegroundMainConversation(cid, source);
      return allowedTarget && !cacheKeepAliveSessions.get(cid)?.inFlight
        && typeof adapter.sendBackgroundCompact === 'function' && !isExecActive(adapter.executionState?.(cid))
        && Boolean(adapter.isConversationIdleForKeepAlive?.(cid));
    }

    function compactIdleConversation(cid, source, refresh, { allowBackground = false, onSettled = null, stillIdle } = {}) {
      if (!canCompactIdleConversation(cid, source, { allowBackground })) {
        onSettled?.({ ok: false, reason: 'not_idle' });
        return false;
      }
      const sess = syncKeepAliveSession(cid, null);
      sess.inFlight = true;
      refresh?.();
      let outcome = { ok: false, reason: 'error' };
      void adapter.sendBackgroundCompact(cid, stillIdle).then(result => {
        outcome = result || { ok: false, reason: 'error' };
        if (result?.ok || result?.reason === 'already_compacted') sess.compacted = true;
        else if (result?.reason !== 'busy') sess.tripReason = 'error';
      }).catch(() => {
        sess.tripReason = 'error';
      }).finally(() => {
        sess.inFlight = false;
        refresh?.();
        onSettled?.(outcome);
      });
      return true;
    }

    // Keep the existing threshold working on desktops without the optional picker.
    // Reuse the keep-alive lock for the picker, manual compact and automatic compact.
    const compactTurns = new Map();
    function dispatchCompact(cid, stillIdle) {
      return new Promise(resolve => {
        compactIdleConversation(cid, null, emit, { allowBackground: true, stillIdle, onSettled: resolve });
      });
    }
    function checkGlobalThreshold(cid, data) {
      const threshold = options.autoCompactTokens;
      if (!threshold || disposed || !options.enabled || !cid || !data || data._degraded
          || (data.conversationId && data.conversationId !== cid) || bus.getService?.('model-auto-compact')?.active()) return;
      const cw = data.contextWindow;
      if (!(cw?.usedTokens >= threshold) || cw.compacted || data.compacted) return;
      const stillIdle = () => {
        if (disposed || !options.enabled || options.autoCompactTokens !== threshold || document.visibilityState === 'hidden'
            || bus.getService?.('model-auto-compact')?.active()) return false;
        const current = currentId();
        if (!current) return false;
        if (current === cid) return true;
        const root = adapter.store?.()?.getState?.()?.multiConvoLayout?.rootNode;
        if (root?.type !== 'split') return false;
        const contains = (node, id) => node?.type === 'pane' ? node.cascadeId === id
          : Array.isArray(node?.children) && node.children.some(child => contains(child, id));
        return contains(root, current) && contains(root, cid);
      };
      if (!stillIdle()) return;
      const tail = data.turns?.at(-1);
      const sig = tail ? `turn:${data.turns.length}:${tail.stepIndexEnd ?? tail.turnNumber}`
        : `request:${data.requests?.length || 0}:${cw.usedTokens}`;
      if (compactTurns.get(cid) === sig || !canCompactIdleConversation(cid, null, { allowBackground: true })) return;
      compactTurns.set(cid, sig);
      if (compactTurns.size > 128) compactTurns.delete(compactTurns.keys().next().value);
      void dispatchCompact(cid, stillIdle).then(result => {
        if (['busy', 'not_idle'].includes(result?.reason) && compactTurns.get(cid) === sig) compactTurns.delete(cid);
      });
    }

    function keepAliveQuota(model, fallback) {
      return resolveComposerQuota(model || '', 'auto') || fallback;
    }

    function computeKeepAlivePools(now = Date.now()) {
      // One page lookup answers every session in this pass; older cores have no sharedLookups.
      return (adapter.sharedLookups || (run => run()))(() => readKeepAlivePools(now));
    }

    function readKeepAlivePools(now) {
      const visibleIds = visiblePaneConversationIds();
      const maxKeepAliveSessions = Number.isInteger(options.cacheKeepAliveMaxSessions) ? options.cacheKeepAliveMaxSessions : 5;
      const maxCompactSessions = Number.isInteger(options.cacheHotCompactMaxSessions) ? options.cacheHotCompactMaxSessions : 5;
      const candidates = [];
      for (const [itemCid, itemSess] of cacheKeepAliveSessions.entries()) {
        const effObs = buildEffectiveCacheObservation(itemSess.lastRawObs, itemSess, now);
        if (!effObs) continue;
        const isFg = isForegroundMainConversation(itemCid, itemSess.source || null);
        const isVis = isFg || visibleIds.has(itemCid);
        const canBg = isVis || (adapter.canKeepAliveBackground ? adapter.canKeepAliveBackground(itemCid) : true);
        candidates.push({
          cid: itemCid,
          contextTokens: itemSess.cwTokens || Number(effObs.totalInputTokens) || 0,
          payloadOverLimit: Boolean(itemSess.payloadWarning),
          pingCount: itemSess.pingCount || 0,
          lastTouchAtMs: itemSess.lastTouchAtMs || effObs.lastRequestAtMs || 0,
          assumedWindowMs: effObs.assumedWindowMs || 0,
          lastActiveAtMs: itemSess.lastActiveAtMs || itemSess.lastTouchAtMs || 0,
          isForeground: isFg,
          isVisible: isVis,
          pausedForTurn: Boolean(itemSess.pausedForTurn),
          quotaPaused: globalThis.__agyDashboard?.isLowQuotaForKeepAlive?.(keepAliveQuota(itemSess.modelLabel || effObs.model, itemSess.quotaInfo), options.cacheKeepAliveMinQuotaPercent),
          tripReason: itemSess.tripReason || '',
          compacted: Boolean(itemSess.compacted),
          isCompactedTail: Boolean(itemSess.isCompactedTail),
          canSendBackground: canBg
        });
      }
      const selectFn = globalThis.__agyDashboard?.evaluateCacheKeepAliveState?.selectPools;
      if (typeof selectFn === 'function') {
        return selectFn(candidates, {
          minContextTokens: options.cacheKeepAliveMinTokens,
          hotCompactMinTokens: options.cacheHotCompactMinTokens,
          maxPings: options.cacheKeepAliveMaxPings,
          maxKeepAliveSessions,
          maxCompactSessions,
          now
        });
      }
      const fgOnly = candidates.filter(c => c.isForeground).map(c => c.cid);
      return {
        keepAlivePool: new Set(fgOnly.slice(0, maxKeepAliveSessions)),
        compactPool: new Set(maxCompactSessions > 0 ? fgOnly.slice(0, maxCompactSessions) : []),
        keepAliveLimit: maxKeepAliveSessions,
        compactLimit: maxCompactSessions
      };
    }

    function drainNextKeepAliveInQueue(excludeCid = '') {
      clearTimeout(keepAliveRetryTimer);
      if (disposed || !options.enabled || !options.cacheKeepAlive) return;
      Promise.resolve().then(() => {
        if (!disposed) dispatchDueKeepAlive(Date.now(), excludeCid);
      });
    }

    function dispatchDueKeepAlive(now = Date.now(), excludeCid = '') {
      if (disposed || !options.enabled || !hasMod('telemetry') || !options.cacheKeepAlive || keepAliveQueueBusy) return;
      const evalFn = globalThis.__agyDashboard?.evaluateCacheKeepAliveState;
      if (typeof evalFn !== 'function' || !cacheKeepAliveSessions.size) return;
      const { keepAlivePool, compactPool } = computeKeepAlivePools(now);
      const due = [];
      for (const [itemCid, itemSess] of cacheKeepAliveSessions.entries()) {
        if (!itemCid || itemCid === excludeCid || !itemSess || itemSess.inFlight) continue;
        const isTurnActive = Boolean(isExecActive(adapter.executionState?.(itemCid)));
        syncKeepAliveSession(itemCid, itemSess.lastRawObs, isTurnActive, now);
        const effObs = buildEffectiveCacheObservation(itemSess.lastRawObs, itemSess, now);
        if (!effObs || effObs.assumedWindowMs == null) continue;
        const isFg = isForegroundMainConversation(itemCid, itemSess.source || null);
        const isIdle = Boolean(!isTurnActive && (adapter.isConversationIdleForKeepAlive ? adapter.isConversationIdleForKeepAlive(itemCid) : true));
        const qInfo = keepAliveQuota(itemSess.modelLabel || effObs.model, itemSess.quotaInfo);
        const st = evalFn({
          observation: effObs,
          contextTokens: itemSess.cwTokens || Number(effObs.totalInputTokens) || 0,
          minContextTokens: options.cacheKeepAliveMinTokens,
          hotCompactMinTokens: options.cacheHotCompactMinTokens,
          payloadOverLimit: Boolean(itemSess.payloadWarning),
          maxPings: options.cacheKeepAliveMaxPings,
          isForeground: isFg,
          inKeepAlivePool: keepAlivePool.has(itemCid),
          inCompactPool: compactPool.has(itemCid),
          isIdle,
          isCompactedTail: Boolean(itemSess.isCompactedTail),
          keepAliveEnabled: true,
          pausedForTurn: Boolean(itemSess.pausedForTurn),
          inFlight: Boolean(itemSess.inFlight || adapter.keepAliveInFlight === itemCid),
          sessionState: itemSess,
          quotaInfo: qInfo,
          minQuotaPercent: options.cacheKeepAliveMinQuotaPercent,
          lastTypingAtMs: lastComposerTypingAtMs,
          now
        });
        if (st?.action === 'ping' && typeof adapter.sendKeepAlivePing === 'function') {
          due.push({ cid: itemCid, sess: itemSess, action: 'ping', remainingMs: st.remainingMs ?? Number.POSITIVE_INFINITY, isFg });
        } else if (st?.action === 'compact' && canCompactIdleConversation(itemCid, itemSess.source || null, { allowBackground: true })) {
          due.push({ cid: itemCid, sess: itemSess, action: 'compact', remainingMs: st.remainingMs ?? Number.POSITIVE_INFINITY, isFg });
        }
      }
      if (!due.length) return;
      due.sort((a, b) => (a.remainingMs - b.remainingMs) || (a.isFg === b.isFg ? 0 : (a.isFg ? -1 : 1)));
      const target = due[0];
      keepAliveQueueBusy = true;
      if (target.action === 'ping') {
        target.sess.inFlight = true;
        target.sess.notifyUi?.();
        void Promise.resolve(adapter.sendKeepAlivePing(target.cid)).then(res => {
          target.sess.inFlight = false;
          if (!res || !res.ok) {
            if (res?.reason === 'error') target.sess.tripReason = 'error';
            return;
          }
          const verifyFn = globalThis.__agyDashboard?.verifyKeepAlivePingResult;
          const check = typeof verifyFn === 'function'
            ? verifyFn({ pingRequest: { inputTokens: res.inputTokens, cacheReadTokens: res.cacheReadTokens, error: res.error } })
            : { ok: true, hitPercent: null };
          if (!check.ok) {
            target.sess.tripReason = check.tripReason || 'low_hit';
          } else {
            target.sess.pingCount = (target.sess.pingCount || 0) + 1;
            target.sess.lastTouchAtMs = res.timestampMs || Date.now();
            if (check.hitPercent != null) target.sess.lastHitPercent = check.hitPercent;
          }
        }).catch(() => {
          target.sess.inFlight = false;
          target.sess.tripReason = 'error';
        }).finally(() => {
          target.sess.inFlight = false;
          keepAliveQueueBusy = false;
          target.sess.notifyUi?.();
          emit();
          if (due.length > 1) drainNextKeepAliveInQueue(target.cid);
        });
      } else {
        compactIdleConversation(target.cid, target.sess.source || null, () => target.sess.notifyUi?.(), {
          allowBackground: true,
          onSettled: () => {
            keepAliveQueueBusy = false;
            emit();
            if (due.length > 1) drainNextKeepAliveInQueue(target.cid);
          }
        });
      }
    }

    function buildEffectiveCacheObservation(rawObs, sess, now) {
      if (!rawObs) return null;
      if (!sess || !sess.lastTouchAtMs || sess.lastTouchAtMs <= (rawObs.lastRequestAtMs || 0)) return rawObs;
      const windowMs = rawObs.assumedWindowMs || 300000;
      const ageMs = Math.max(0, now - sess.lastTouchAtMs);
      return {
        ...rawObs,
        lastRequestAtMs: sess.lastTouchAtMs,
        ageMs,
        hitPercent: sess.lastHitPercent ?? rawObs.hitPercent,
        dropAttribution: (sess.lastHitPercent != null && sess.lastHitPercent >= 50) ? null : rawObs.dropAttribution,
        remainingMs: Math.max(0, windowMs - ageMs)
      };
    }

    function ThermalCacheIcon({ percent = 0, stage = 'cold', keepAliveOn = false, size = 14 }) {
      const r = 6.2, c = 2 * Math.PI * r;
      const clamped = stage === 'warming' ? 72 : Math.max(0, Math.min(100, Number(percent) || 0));
      const dashOffset = c * (1 - clamped / 100);
      const cls = stage === 'warming'
        ? 'shrink-0 agy-cache-arc-spin'
        : (stage === 'expiring' && clamped < 33 ? 'shrink-0 -rotate-90 agy-cache-arc-expiring' : 'shrink-0 -rotate-90');
      return h('svg', { width: size, height: size, viewBox: '0 0 18 18', className: cls, 'aria-hidden': true },
        h('circle', { cx: 9, cy: 9, r, fill: 'none', stroke: 'currentColor', strokeOpacity: 0.16, strokeWidth: 2 }),
        clamped > 0 && h('circle', {
          cx: 9, cy: 9, r, fill: 'none', stroke: 'currentColor', strokeWidth: 2,
          strokeLinecap: 'round', strokeDasharray: c.toFixed(2), strokeDashoffset: dashOffset.toFixed(2)
        }),
        stage === 'tripped'
          ? h('circle', { cx: 9, cy: 9, r: 2.3, fill: 'currentColor' })
          : keepAliveOn
            ? h('circle', { cx: 9, cy: 9, r: 2.1, fill: 'currentColor', fillOpacity: stage === 'cold' ? 0.45 : 0.92 })
            : h('circle', { cx: 9, cy: 9, r: 1.5, fill: 'currentColor', fillOpacity: 0.42 }));
    }

    function tripReasonLabel(reason, windowMs = 300000) {
      if (reason === 'low_hit') return uiText('缓存命中率低于 50%（疑似跨节点派单），已自动熔断防空烧额度', 'Cache hit fell below 50%; auto-paused to prevent uncached quota burn');
      if (reason === 'expired_sleep') return uiText(`设备休眠或间隔已超过 ${formatCacheWindowLabel(windowMs)}，本轮缓存已自然冷却`, `Device slept or idle exceeded ${formatCacheWindowLabel(windowMs)}; cache cooled down`);
      if (reason === 'error') return uiText('续命请求遇到网络或限流异常，本轮已自动停手', 'Keep-alive hit a network or rate-limit error and stopped');
      return '';
    }

    function dropAttributionInfo(attr, prefixLockOn = true) {
      if (!attr || !attr.cause) return null;
      const gapText = duration(attr.gapMs);
      const extraSuffix = attr.cause !== 'compacted' && Number(attr.missedTokens) > 0
        ? (Number.isFinite(attr.extraCostUsd) && attr.extraCostUsd > 0
          ? uiText(`（约 ${tokens(attr.missedTokens)} 未命中，预计多花 ${moneyText(attr.extraCostUsd)}）`, ` (~${tokens(attr.missedTokens)} missed, est. +${moneyText(attr.extraCostUsd)})`)
          : uiText(`（约 ${tokens(attr.missedTokens)} 未命中）`, ` (~${tokens(attr.missedTokens)} missed)`))
        : '';
      if (attr.cause === 'compacted') {
        return {
          title: uiText('压缩或回退后重建缓存', 'Rebuilding after compact'),
          detail: uiText('上次压缩或回退改写了上下文，本轮重新预热属于正常现象。', 'Context was compacted or rewound; rebuilding cache on this turn is expected.'),
          tone: 'muted'
        };
      }
      if (attr.cause === 'model_switch') {
        return {
          title: uiText('切换模型导致缓存重置', 'Reset by model switch'),
          detail: uiText(
            `模型由 ${attr.prevModel || '?'} 切换为 ${attr.curModel || '?'}，云端前缀缓存不跨模型复用。`,
            `Switched from ${attr.prevModel || '?'} to ${attr.curModel || '?'}; prefix cache does not carry across models.`
          ) + extraSuffix,
          tone: 'warning'
        };
      }
      if (attr.cause === 'account_switch') {
        return {
          title: uiText('切换账号导致缓存重置', 'Reset by account switch'),
          detail: uiText('会话中途切换了账号，云端前缀缓存不跨账号共享。', 'Switched accounts mid-session; cloud prefix cache is not shared across accounts.') + extraSuffix,
          tone: 'warning'
        };
      }
      if (attr.cause === 'missed') {
        return {
          title: uiText('连续未命中缓存', 'Repeated cache miss'),
          detail: uiText('连续两轮都没有读取缓存。', 'Both requests read zero cached tokens.') + extraSuffix,
          tone: 'warning'
        };
      }
      if (attr.cause === 'ttl_expired') {
        return {
          title: uiText('闲置超时自然冷却', 'Expired after idle gap'),
          detail: uiText(
            `距上次请求间隔 ${gapText}，命中率由 ${attr.prevHit}% 降至 ${attr.curHit}%，云端缓存已自然过期。`,
            `Hit rate fell from ${attr.prevHit}% to ${attr.curHit}% after ${gapText} idle; cloud prefix expired.`
          ) + extraSuffix,
          tone: 'muted'
        };
      }
      return {
        title: uiText('短间隔缓存骤降', 'Unexpected cache drop'),
        detail: uiText(
          `同模型仅隔 ${gapText} 命中率由 ${attr.prevHit}% 降至 ${attr.curHit}%，疑似头部提示词/工具变动、侧路辅助请求或工具续写重建前缀，或云端换节点${prefixLockOn ? '' : '（建议开启「焊死第 1 页前缀」）'}。`,
          `Hit rate fell from ${attr.prevHit}% to ${attr.curHit}% after ${gapText} on the same model; likely prompt/tool change, side-request or tool-turn prefix rebuild, or server reroute${prefixLockOn ? '' : ' (enable Freeze Page-1 prefix)'}.`
        ) + extraSuffix,
        tone: 'warning'
      };
    }

    function ComposerCachePill({ data, cid, source, quotaInfo, mutedIndicators, compactIndicators, visible }) {
      const [now, setNow] = R.useState(Date.now);
      const [, bumpLocal] = R.useState(0);
      const forceRender = () => bumpLocal(v => v + 1);

      const execNow = cid ? adapter.executionState?.(cid) : null;
      const isTurnActiveNow = Boolean(isExecActive(execNow));
      const calReqs = dashboard?.requests || data?.modelCacheTtls || null;
      const rawObs = globalThis.__agyDashboard?.cacheObservation
        ? (globalThis.__agyDashboard.cacheObservation(data?.requests || [], now, cid, calReqs, data?.cacheDropRates ?? dashboard?.pricing?.rates)
          || globalThis.__agyDashboard.cacheObservation(data?.requests || [], now, '', calReqs, data?.cacheDropRates ?? dashboard?.pricing?.rates))
        : null;
      const cwTokens = Number(data?.contextWindow?.usedTokens) || Number(rawObs?.totalInputTokens) || 0;
      const payloadWarning = payloadOverLimit(data?.contextWindow);
      const isForeground = isForegroundMainConversation(cid, source);
      const isIdle = Boolean(cid && !isTurnActiveNow && (adapter.isConversationIdleForKeepAlive ? adapter.isConversationIdleForKeepAlive(cid) : true));
      const isCompactedTail = Boolean(data?.contextWindow?.compacted || data?.compacted);
      const sess = data ? syncKeepAliveSession(cid, rawObs, isTurnActiveNow, now, {
        cwTokens,
        payloadWarning,
        isCompactedTail,
        modelLabel: rawObs?.model || '',
        source,
        quotaInfo,
        notifyUi: () => { setNow(Date.now()); forceRender(); },
        touchActive: isForeground
      }) : cacheKeepAliveSessions.get(cid) || null;
      const obs = buildEffectiveCacheObservation(rawObs, sess, now);
      const pools = options.cacheKeepAlive ? computeKeepAlivePools(now) : null;
      const evalFn = globalThis.__agyDashboard?.evaluateCacheKeepAliveState;
      const evalState = typeof evalFn === 'function'
        ? evalFn({
          observation: obs,
          contextTokens: cwTokens,
          minContextTokens: options.cacheKeepAliveMinTokens,
          hotCompactMinTokens: options.cacheHotCompactMinTokens,
          payloadOverLimit: payloadWarning,
          maxPings: options.cacheKeepAliveMaxPings,
          isForeground,
          inKeepAlivePool: pools ? pools.keepAlivePool.has(cid) : isForeground,
          inCompactPool: pools ? pools.compactPool.has(cid) : isForeground,
          isIdle,
          isCompactedTail,
          keepAliveEnabled: Boolean(options.cacheKeepAlive),
          pausedForTurn: Boolean(sess?.pausedForTurn),
          inFlight: Boolean(sess?.inFlight || adapter.keepAliveInFlight === cid),
          sessionState: sess,
          quotaInfo: keepAliveQuota(rawObs?.model, quotaInfo),
          minQuotaPercent: options.cacheKeepAliveMinQuotaPercent,
          lastTypingAtMs: lastComposerTypingAtMs,
          now
        })
        : null;

      R.useEffect(() => {
        const onInputActivity = ev => {
          const tEl = ev?.target;
          if (!tEl || tEl.closest?.('.surface-composer-card,[data-testid="agent-input-box"],[contenteditable="true"],textarea,input')) {
            lastComposerTypingAtMs = Date.now();
          }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('keydown', onInputActivity, true);
          document.addEventListener('input', onInputActivity, true);
        }
        const timer = setInterval(() => {
          const tickNow = Date.now();
          setNow(tickNow);
          dispatchDueKeepAlive(tickNow);
        }, 1000);
        return () => {
          clearInterval(timer);
          if (sess && sess.notifyUi) sess.notifyUi = null;
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('keydown', onInputActivity, true);
            document.removeEventListener('input', onInputActivity, true);
          }
        };
      }, []);

      R.useEffect(() => {
        if (!evalState || !sess || !cid || sess.inFlight) return;
        if (evalState.action === 'ping' || evalState.action === 'compact') {
          dispatchDueKeepAlive(now);
        }
      }, [evalState?.action, cid, isForeground, isIdle, cwTokens, isCompactedTail]);

      if (!visible || !obs || obs.assumedWindowMs == null || !evalState) return null;

      const stage = evalState.stage;
      const secs = Math.max(0, Math.ceil((evalState.remainingMs || 0) / 1000));
      const mins = Math.floor(secs / 60);
      const remSecs = String(secs % 60).padStart(2, '0');
      const mmss = `${mins}:${remSecs}`;
      const paddedMmss = `${String(mins).padStart(2, '0')}:${remSecs}`;
      const pillColor = mutedIndicators
        ? undefined
        : stage === 'warm'
          ? 'var(--success, #10b981)'
          : stage === 'expiring'
            ? 'var(--warning, #f59e0b)'
            : stage === 'warming'
              ? 'var(--primary)'
              : stage === 'tripped'
                ? 'var(--error, #ef4444)'
                : undefined;

      const shortLabel = stage === 'warming'
        ? uiText('保温中', 'Warming')
        : stage === 'tripped'
          ? uiText('已熔断', 'Paused')
          : secs > 0
            ? mmss
            : uiText('已冷却', 'Cold');
      const showStepBadge = Boolean(options.cacheKeepAlive && evalState.pingCount > 0 && secs > 0 && stage !== 'tripped');
      const hitStr = evalState.hitPercent != null ? `${evalState.hitPercent}%` : '-';
      const statusBadgeText = stage === 'warming'
        ? uiText('正在无痕续命…', 'Refreshing cache…')
        : stage === 'tripped'
          ? uiText('熔断保护', 'Fuse tripped')
          : stage === 'warm'
            ? `${uiText('热缓存', 'Warm')} (${hitStr})`
            : stage === 'expiring'
              ? `${uiText('即将过期', 'Expiring')} (${hitStr})`
              : uiText('已冷却', 'Cold');

      const fillBg = stage === 'tripped'
        ? 'var(--error, #ef4444)'
        : stage === 'expiring'
          ? 'var(--warning, #f59e0b)'
          : 'var(--success, #10b981)';

      const windowMs = evalState.windowMs || obs.assumedWindowMs || 300000;
      const winLabel = formatCacheWindowLabel(windowMs);
      const ttlSource = evalState.ttlSource || obs.ttlSource || 'default';
      const ttlSourceLabel = ttlSource === 'learned'
        ? uiText('实测校准', 'Empirical')
        : ttlSource === 'tightened'
          ? uiText('实测收紧', 'Tightened')
          : uiText('默认估算', 'Default');
      const ttlSamples = Number(obs.ttlSamples) || 0;
      const dropAttr = evalState.dropAttribution || obs.dropAttribution || null;
      const dropInfo = dropAttributionInfo(dropAttr, options.prefixLock !== false);
      const minQuota = options.cacheKeepAliveMinQuotaPercent ?? 15;
      const tripText = tripReasonLabel(evalState.tripReason, windowMs) || (evalState.quotaPaused && uiText(`当前模型组剩余额度低于 ${minQuota}%，已自动暂停保温`, `Remaining quota is below ${minQuota}%; keep-alive paused automatically`));
      const minThreshold = evalState.minContextTokens || 150000;
      const compactThreshold = evalState.hotCompactMinTokens ?? 280000;
      const maxPingSlots = evalState.maxPings || 3;
      const belowThreshold = Boolean(options.cacheKeepAlive && cwTokens < minThreshold);

      const handleTogglePauseTurn = () => {
        if (!sess) return;
        if (evalState.tripReason) {
          sess.tripReason = '';
          sess.pausedForTurn = false;
        } else {
          sess.pausedForTurn = !evalState.pausedForTurn;
        }
        forceRender();
      };

      return h(HC, { placement: 'top-end', disableMobileSheet: false },
        h(IC, { asChild: true }, h(Uy, {
          variant: 'ghost', size: 'sm', type: 'button',
          'aria-label': `${uiText('缓存热度', 'Cache warmth')} ${shortLabel}`,
          'data-testid': 'agy-cache-pill-trigger',
          'data-cache-stage': stage,
          'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
          'data-indicator-compact': compactIndicators ? 'true' : undefined,
          title: `${uiText('隐式缓存观察窗口', 'Implicit cache window')} ${shortLabel} (${uiText('最近命中', 'Last hit')} ${hitStr})`,
          className: `agy-under-trigger ${!compactIndicators ? 'gap-1 ' : ''}text-muted-foreground${mutedIndicators ? ' hover:text-foreground' : ''}`,
          style: { color: pillColor }
        },
          h(ThermalCacheIcon, { percent: evalState.percent, stage, keepAliveOn: Boolean(options.cacheKeepAlive), size: 14 }),
          !compactIndicators && h('span', { className: 'text-xs tabular-nums agy-composer-label inline-flex items-center' },
            shortLabel,
            showStepBadge && h('span', { className: 'agy-cache-step-badge' }, `${evalState.pingCount}/${maxPingSlots}`)))),
        h(JC, { className: '!w-[292px] max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-cache-popover', 'aria-label': uiText('隐式缓存热度', 'Implicit cache warmth'), role: 'dialog' },
          h('div', { className: 'agy-cache-pop-card px-1 py-0.5' },
            h('div', { className: 'flex items-center justify-between gap-2' },
              h('div', { className: 'flex flex-col gap-0.5 min-w-0' },
                h('span', { className: 'text-xs font-medium text-foreground' }, uiText('隐式缓存热度', 'Implicit Cache')),
                h('span', { className: 'text-[11px] text-muted-foreground truncate', style: { color: pillColor } }, statusBadgeText)),
              h('span', { className: 'text-base font-semibold tabular-nums text-foreground shrink-0' }, secs > 0 ? paddedMmss : '00:00')),
            h('div', { className: 'flex flex-col gap-1.5' },
              h('div', { className: 'agy-cache-thermal-track' },
                h('div', { className: 'agy-cache-thermal-fill', style: { width: `${Math.max(0, Math.min(100, evalState.percent || 0))}%`, backgroundColor: fillBg } })),
              h('div', {
                className: 'flex items-center justify-between text-[11px] text-muted-foreground tabular-nums',
                'data-testid': 'agy-cache-ttl-meta',
                'data-ttl-source': ttlSource
              },
                h('span', null, uiText(`观察窗口 ${winLabel}（${ttlSourceLabel}）`, `Window ${winLabel} (${ttlSourceLabel})`)),
                ttlSamples > 0 && h('span', null, uiText(`已校准 ${ttlSamples} 次`, `${ttlSamples} samples`))),
              options.cacheKeepAlive && h('div', { className: 'flex flex-col gap-1 pt-0.5' },
                h('div', {
                  className: 'agy-cache-slots',
                  'data-testid': 'agy-cache-keepalive-slots',
                  style: { gridTemplateColumns: `repeat(${maxPingSlots}, minmax(0, 1fr))` }
                },
                  ...Array.from({ length: maxPingSlots }, (_, idx) => h('span', {
                    key: idx,
                    className: 'agy-cache-slot',
                    'data-active': idx < evalState.pingCount ? 'true' : undefined,
                    'data-expiring': idx === evalState.pingCount && stage === 'expiring' && evalState.eligible ? 'true' : undefined
                  }))),
                h('div', { className: 'flex items-center justify-between text-[11px] text-muted-foreground tabular-nums' },
                  h('span', { 'data-testid': 'agy-cache-keepalive-status' }, evalState.compactedDone
                    ? uiText('已完成本轮趁热压缩', 'Hot compaction completed')
                    : evalState.quotaPaused ? uiText('额度保护：保温已暂停', 'Keep-alive paused: low quota')
                    : belowThreshold
                      ? (payloadWarning && evalState.canAutoCompact
                        ? uiText('负载过高，跳过续命', 'Large payload; skipping pings')
                        : uiText(`当前 ${tokens(cwTokens)}（满 ${tokens(minThreshold)} 启动）`, `Current ${tokens(cwTokens)} (starts at ${tokens(minThreshold)})`))
                      : evalState.inKeepAlivePool === false && evalState.pingCount < maxPingSlots
                        ? uiText(`保温名额已满（上限 ${options.cacheKeepAliveMaxSessions ?? 5} 个）`, `Pool full (max ${options.cacheKeepAliveMaxSessions ?? 5})`)
                        : uiText(`自动续命 ${evalState.pingCount}/${maxPingSlots} 次`, `Keep-alive ${evalState.pingCount}/${maxPingSlots}`)),
                  h('span', null, (compactThreshold === 0 || (options.cacheHotCompactMaxSessions ?? 5) === 0)
                    ? uiText('仅续命不压缩', 'Keep-alive only')
                    : uiText(`满 ${tokens(compactThreshold)} 或 ${options.payloadWarnMb ?? 6} MB 超时压缩`, `Compact at ${tokens(compactThreshold)} or ${options.payloadWarnMb ?? 6} MB`))))),
            dropInfo && h('div', {
              className: 'rounded-md px-2.5 py-1.5 text-[11px] leading-snug flex flex-col gap-0.5',
              'data-testid': 'agy-cache-drop-attribution',
              'data-drop-cause': dropAttr.cause,
              style: {
                background: dropInfo.tone === 'warning'
                  ? 'color-mix(in srgb, var(--warning, #f59e0b) 12%, transparent)'
                  : 'color-mix(in srgb, var(--muted-foreground, #71717a) 10%, transparent)',
                color: 'var(--foreground)'
              }
            },
              h('span', { className: 'font-medium' }, dropInfo.title),
              h('span', { className: 'text-muted-foreground' }, dropInfo.detail)),
            h('div', { className: 'text-[11px] text-muted-foreground leading-relaxed', 'data-testid': 'agy-cache-pop-desc' },
              uiText(
                `云端会自动缓存最近约 ${winLabel} 发过的对话前缀（命中可省 95% 输入开销并加速响应）；倒计时归零后下次发话将重新全价读取。`,
                `Cloud servers cache your recent ~${winLabel} prompt prefix (95% input discount & faster reply); after 00:00 the next message re-reads full context.`
              )),
            (payloadWarning || (compactThreshold > 0 && cwTokens >= compactThreshold)) && h('div', {
              className: 'rounded-md px-2.5 py-1.5 text-[11px] leading-snug text-muted-foreground',
              'data-testid': 'agy-cache-compact-guide',
              style: { background: 'color-mix(in srgb, var(--muted-foreground, #71717a) 10%, transparent)' }
            }, uiText(
              '提示：压缩仅在轮次结束后执行以保留你的原话指令；超长报错日志建议用 @文件 引用代替整段粘贴。',
              'Tip: Compact only between turns to preserve your exact instructions; use @file references instead of pasting huge logs.'
            )),
            (tripText || evalState.pausedForTurn) && h('div', {
              className: 'rounded-md px-2.5 py-1.5 text-[11px] leading-snug',
              'data-testid': 'agy-cache-status-banner',
              style: {
                background: 'color-mix(in srgb, var(--warning, #f59e0b) 12%, transparent)',
                color: 'var(--foreground)'
              }
            }, tripText || uiText('本轮自动保温已手动暂停，发新消息后自动恢复。', 'Paused for this turn; resumes automatically after your next message.')),
            h('div', { className: 'flex items-center justify-between gap-2 pt-0.5' },
              options.cacheKeepAlive && h(Uy, {
                variant: 'secondary', size: 'sm', type: 'button',
                className: 'flex-1 justify-center text-xs',
                'data-testid': 'agy-cache-pause-turn-btn',
                onClick: handleTogglePauseTurn
              }, evalState.tripReason
                ? uiText('重置熔断', 'Reset fuse')
                : evalState.pausedForTurn
                  ? uiText('恢复本轮', 'Resume turn')
                  : uiText('暂停本轮', 'Pause turn')),
              h(Uy, {
                variant: 'secondary', size: 'sm', type: 'button',
                className: 'flex-1 justify-center text-xs',
                'data-testid': 'agy-cache-compact-now-btn',
                disabled: !canCompactIdleConversation(cid, source),
                onClick: () => compactIdleConversation(cid, source, forceRender)
              }, uiText('立即趁热压缩', 'Compact now'))))));
    }
    function findInlineQuotaAnchor(model, card) {
      if (!model?.parentElement || !card) return null;
      let anchor = model;
      while (anchor.parentElement && anchor.parentElement !== card) {
        const parent = anchor.parentElement;
        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
        const disp = cs?.display || '';
        const dir = cs?.flexDirection || 'row';
        if ((disp === 'flex' || disp === 'inline-flex') && !dir.startsWith('column')) {
          return { parent, before: anchor.nextSibling || null };
        }
        anchor = parent;
      }
      const leftRow = card.querySelector?.('.agy-composer-footer > div:first-child') || null;
      if (leftRow && leftRow !== card && leftRow.contains?.(model)) {
        let child = model;
        while (child.parentElement && child.parentElement !== leftRow) child = child.parentElement;
        if (child.parentElement === leftRow) return { parent: leftRow, before: child.nextSibling || null };
      }
      return null;
    }
    function StallIcon({ size = 14 }) {
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M4 2h8M4 14h8M5 2c0 3 6 3.5 6 6s-6 3-6 6M11 2c0 3-6 3.5-6 6s6 3 6 6' }));
    }

    const STEP_LABELS = { plannerResponse: ['模型在思考或回复', 'Model thinking or replying'], runCommand: ['运行命令', 'Running a command'], errorMessage: ['报错', 'Error'], userInput: ['你的消息', 'Your message'] };
    function StallDetails({ stall, minutes }) {
      const live = stall.ex?.live || {};
      const label = live.toolName ? uiText(`调用工具 ${live.toolName}`, `Tool call ${live.toolName}`) : (STEP_LABELS[live.lastCase] ? uiText(...STEP_LABELS[live.lastCase]) : (live.lastCase || uiText('未知', 'Unknown')));
      const rawError = String(live.errorText || live.genError || '').trim();
      const kind = rawError ? globalThis.__agyDashboard?.classifyRetryReason?.(rawError) : null;
      const report = uiText(`任务已 ${minutes} 分钟没有新步骤；最后一步：${label}；最近报错：${rawError || '无'}`, `No new step for ${minutes} min; last step: ${label}; last error: ${rawError || 'none'}`);
      const row = (k, v) => h('div', { className: 'flex gap-2 text-xs' }, h('span', { className: 'text-muted-foreground shrink-0' }, k), h('span', { className: 'min-w-0 break-words' }, v));
      return h('div', { className: 'p-3 flex flex-col gap-2', 'data-testid': 'agy-stall-details' },
        h('div', { className: 'text-sm font-medium' }, uiText('任务可能卡住了', 'The task may be stuck')),
        row(uiText('最后一步', 'Last step'), label),
        row(uiText('没动静', 'Quiet for'), uiText(`${minutes} 分钟`, `${minutes} min`)),
        row(uiText('最近报错', 'Last error'), rawError ? `${kind ? `${uiText(kind.zh, kind.en)} · ` : ''}${rawError}` : uiText('暂无', 'None')),
        kind && h('div', { className: 'text-xs text-muted-foreground' }, uiText(kind.tipZh, kind.tipEn)),
        h('div', { className: 'flex items-center gap-2 pt-1' },
          h(Uy, { type: 'button', variant: 'secondary', size: 'sm', 'data-testid': 'agy-stall-copy', onClick: () => { void writeClipboardText(report).then(() => notify?.({ title: uiText('已复制诊断信息', 'Copied diagnostics'), tag: 'agy-stall-copy' })).catch(() => {}); } }, uiText('复制诊断信息', 'Copy diagnostics')),
          h('span', { className: 'text-xs text-muted-foreground' }, uiText('只提醒，不会自动重发', 'Hint only; nothing is re-sent'))));
    }
    function buildTurnZeroContextWindow(live) {
      if (!live || !Number.isSafeInteger(live.maxContextTokens) || live.maxContextTokens <= 0) return null;
      const usedTokens = Math.max(0, Number(live.estimatedTokensUsed) || 0);
      const maxTokens = live.maxContextTokens;
      if (usedTokens > maxTokens) return null;
      const pct = n => Number((n / maxTokens * 100).toFixed(1));
      const rawGroups = Array.isArray(live.tokenGroups) ? live.tokenGroups : [];
      const categories = [];
      let accounted = 0;
      for (let i = 0; i < rawGroups.length; i++) {
        const g = rawGroups[i];
        if (!g?.name || !Number.isSafeInteger(g.numTokens) || g.numTokens <= 0) continue;
        accounted += g.numTokens;
        categories.push({ key: `live-${i}`, label: g.name, tokens: g.numTokens, estimated: true, percent: pct(g.numTokens), tone: 'active' });
      }
      if (categories.length && accounted < usedTokens) {
        const rem = usedTokens - accounted;
        categories.push({ key: 'live-unspecified', label: 'Unspecified', tokens: rem, estimated: true, percent: pct(rem), tone: 'active' });
      } else if (!categories.length && usedTokens > 0) {
        categories.push({ key: 'input', label: '输入上下文', tokens: usedTokens, estimated: true, percent: pct(usedTokens), tone: 'active' });
      }
      const freeTokens = maxTokens - usedTokens;
      categories.push({ key: 'free', label: '剩余空间', tokens: freeTokens, percent: pct(freeTokens), tone: 'free' });
      return { usedTokens, maxTokens, reportedMaxTokens: maxTokens, estimatedUsedTokens: usedTokens, usedPercent: pct(usedTokens), freePercent: pct(freeTokens), categories, source: 'client-estimate', compactions: 0 };
    }
    // One cap per model: drop a trailing reasoning-effort word so "X 极高" and "X (High)" share it.
    function contextModelKey(label) {
      const raw = String(label || '').trim().toLowerCase();
      const match = raw.match(/^(.*?)(?:[\s_-]+|[（(]\s*)(extra[\s_-]*(?:high|low)|xlow|xhigh|high|medium|med|low|minimal|max|thinking|极高|極高|最高|最低|极低|極低|高|中|低)\s*[)）]?$/);
      return match?.[1]?.trim() || raw;
    }
    function withContextCap(data, modelLabel) {
      const cw = data?.contextWindow;
      const cap = options.contextWindowOverrides?.[contextModelKey(modelLabel)];
      if (!cw || !Number.isInteger(cap) || cap <= 0) return data;
      const pct = n => Number((n / cap * 100).toFixed(1));
      const used = Math.max(0, Number(cw.usedTokens) || 0), free = Math.max(0, cap - used);
      const categories = (cw.categories || []).filter(c => c.key !== 'free').map(c => ({ ...c, percent: pct(c.tokens || 0) }));
      categories.push({ key: 'free', label: '剩余空间', tokens: free, percent: pct(free), tone: 'free' });
      return { ...data, contextWindow: { ...cw, serverMaxTokens: cw.maxTokens, maxTokens: cap, usedPercent: pct(used), freePercent: pct(free), categories } };
    }
    function updateStall(cid, ex, { emitChange = true } = {}) {
      const track = globalThis.__agyDashboard?.trackStall;
      if (!cid || !track) return false;
      const { next, changed } = track(stallTrack.get(cid) || null, ex, isExecActive(ex));
      if (next) stallTrack.set(cid, next); else stallTrack.delete(cid);
      if (changed && emitChange) emit();
      return Boolean(changed);
    }
    function announceError(cid, ex, now = Date.now()) {
      const D = globalThis.__agyDashboard;
      if (!cid || !D?.newErrorSince) return;
      const liveText = ex?.live?.lastCase === 'errorMessage' ? String(ex.live.errorText || '').trim() : '';
      const isTransientElig = Boolean(
        liveText && (typeof D.isTransientEligibilityError === 'function'
          ? D.isTransientEligibilityError(liveText)
          : /\beligibility\s*check\b/i.test(liveText))
      );
      if (isTransientElig && errorSeen.has(cid)) {
        // Hold brief cold-start Eligibility Check flashes for 8s before notifying (magpie-plugins #2483, MIT).
        const sig = `${ex?.lastStepIndex ?? ''}:${liveText}`;
        const prev = eligibilityPending.get(cid);
        if (!prev || prev.sig !== sig) {
          eligibilityPending.set(cid, { sig, firstSeenAt: now });
          return;
        }
        if (now - prev.firstSeenAt < ELIGIBILITY_GRACE_MS) return;
        eligibilityPending.delete(cid);
      } else {
        eligibilityPending.delete(cid);
      }
      const text = D.newErrorSince(errorSeen, cid, ex);
      const c = text && notify ? D.classifyRetryReason?.(text) : null;
      if (c) notify({ title: uiText(`报错：${c.zh}`, `Error: ${c.en}`), message: uiText(c.tipZh, c.tipEn), tag: `agy-error-explain-${cid}` });
    }
    function alertLowQuota(groups) {
      if (!toast() || !hasMod('telemetry') || !(options.lowQuotaAlertPercent > 0)) return;
      for (const a of globalThis.__agyAccounts?.lowQuotaAlerts?.(groups, options.lowQuotaAlertPercent, lowQuotaAlerted) || []) {
        const win = a.window === 'weekly' ? uiText('周限额', 'Weekly limit') : uiText('5 小时限额', '5-hour limit');
        const reset = formatCompactQuotaReset(a.resetTimeMs);
        notify({
          title: uiText(`${a.name} 额度只剩 ${a.percent}%`, `${a.name} quota at ${a.percent}%`),
          message: uiText(`${win}${reset ? `，${reset}重置` : ''}。可以先换别的模型，或把大任务放到重置之后。`, `${win}${reset ? `, resets in ${reset}` : ''}. Switch models or hold big tasks until the reset.`),
          tag: `agy-low-quota-${a.key}`
        });
      }
    }
    function ToolDetails({ turn, conversationId }) {
      const needsFull = Boolean(conversationId && (turn._hasTruncatedDetails || (turn.toolCalls || []).some(c => c?._truncated)));
      const cacheKey = needsFull ? `${conversationId}:${turn.turnNumber}:${turn.toolCalls?.length || 0}` : '';
      const [fullGroups, setFullGroups] = R.useState(() => (cacheKey ? fullTurnDetailsCache.get(cacheKey) || null : null));
      R.useEffect(() => {
        if (!needsFull || !cacheKey) return;
        const cached = fullTurnDetailsCache.get(cacheKey);
        if (cached) { setFullGroups(cached); return; }
        let active = true;
        void request('turn.details', { conversationId, turnNumber: turn.turnNumber }).then(res => {
          if (!active || res?.found !== true || !Array.isArray(res?.toolGroups) || !res.toolGroups.length) return;
          fullTurnDetailsCache.delete(cacheKey);
          fullTurnDetailsCache.set(cacheKey, res.toolGroups);
          if (fullTurnDetailsCache.size > 32) fullTurnDetailsCache.delete(fullTurnDetailsCache.keys().next().value);
          setFullGroups(res.toolGroups);
        }).catch(() => {});
        return () => { active = false; };
      }, [needsFull, cacheKey, conversationId, turn.turnNumber]);
      const groups = fullGroups || turn.toolGroups || [];
      return h('div', { className: 'flex flex-col pl-3', 'data-testid': 'agy-tool-details' }, ...groups.map(group =>
        h(k0, { key: group.groupKey, trigger: `${group.groupLabel} (${group.items.length})`, defaultExpanded: true },
          ...group.items.map(item => h(k0, { key: item.id, trigger: h('span', { className: 'truncate text-sm' }, item.itemLabel) },
            h('div', { className: 'px-2 py-1 text-sm text-muted-foreground' },
              h('pre', { className: 'whitespace-pre-wrap break-words rounded-md bg-secondary p-2 overflow-auto max-h-52' }, item.detailTitle),
              item.outputPreview && h('pre', { className: 'whitespace-pre-wrap break-words rounded-md bg-secondary p-2 overflow-auto max-h-52' }, item.outputPreview)))))));
    }

    function Completion({ turn, conversationId, tooltipOnly, tooltipId }) {
      return h(R.Fragment, null,
        !tooltipOnly && (options.toolDetails && turn.toolCalls.length ? h(k0, {
          trigger: h('span', { className: 'text-sm text-muted-foreground', 'data-tooltip-id': tooltipId }, `${uiText('用时','Worked for')} ${duration(turn.durationMs)}`),
          defaultExpanded: false, dataTestId: 'agy-completion-tools-toggle'
        }, h(ToolDetails, { turn, conversationId })) : h('span', { className: 'inline-flex items-center gap-1 text-sm text-muted-foreground tabular-nums px-2 py-1', tabIndex: 0, 'data-tooltip-id': tooltipId, 'data-testid': 'agy-completion-time' }, `${uiText('用时','Worked for')} ${duration(turn.durationMs)}`)),
        h(Sy, { id: tooltipId, place: 'right' }, completed(turn.completedAtIso)));
    }

    function canRetrieveQuota() {
      return typeof adapter.retrieveUserQuotaSummary === 'function'
        || typeof adapter.service === 'function'
        || typeof adapter.cloudCodeService === 'function';
    }
    function fetchUserQuotaSummary(force = false) {
      if (typeof adapter.retrieveUserQuotaSummary === 'function') {
        return adapter.retrieveUserQuotaSummary(Boolean(force));
      }
      let svc = null;
      if (typeof adapter.service === 'function') {
        try { svc = adapter.service(); } catch {}
      }
      if (typeof svc?.retrieveUserQuotaSummary === 'function') {
        return svc.retrieveUserQuotaSummary(force ? { forceRefresh: true } : {});
      }
      const cloudCode = typeof adapter.cloudCodeService === 'function' ? adapter.cloudCodeService() : null;
      if (typeof cloudCode?.retrieveUserQuotaSummary === 'function') {
        return cloudCode.retrieveUserQuotaSummary(Boolean(force));
      }
      throw new Error('Antigravity quota service is unavailable');
    }
    function readLiveQuotaSignals() {
      const state = adapter.store?.()?.getState?.() || null;
      const rawConfigs = state?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
      const byPool = new Map();
      const liveNow = Date.now();
      if (Array.isArray(rawConfigs)) {
        const resolver = globalThis.__agyAccounts?.resolveModelQuotaGroup;
        for (const cfg of rawConfigs) {
          const rawFrac = cfg?.quotaInfo?.remainingFraction;
          const frac = typeof rawFrac === 'number' && Number.isFinite(rawFrac) ? Math.max(0, Math.min(1, rawFrac)) : null;
          if (frac == null) continue;
          const label = String(cfg?.label || cfg?.displayName || cfg?.modelId || cfg?.modelOrAlias?.value || '').trim();
          const poolKey = typeof resolver === 'function'
            ? (resolver(label, account?.groups || []) || 'gemini')
            : (/claude|anthropic|opus|sonnet|haiku|fable|gpt|openai|\bo[134](?:[-_\s]|$)|\b3p\b/i.test(label) ? 'claude'
              : /carbon/i.test(label) ? 'carbon'
              : /argon/i.test(label) ? 'argon' : 'gemini');
          const resetMs = readQuotaResetMs(cfg.quotaInfo);
          if (resetMs != null && liveNow >= resetMs) continue;
          const prev = byPool.get(poolKey);
          const newerWindow = resetMs != null && (prev?.resetTimeMs == null || resetMs > prev.resetTimeMs);
          if (!prev || newerWindow || (resetMs === prev.resetTimeMs && frac < prev.remainingFraction)) {
            byPool.set(poolKey, { remainingFraction: frac, resetTimeMs: resetMs, resetTime: cfg?.quotaInfo?.resetTime ?? null });
          }
        }
      }
      const liveSig = [...byPool].map(([key, item]) => `${key}:${item.remainingFraction}:${item.resetTimeMs}`).sort().join('|');
      if (liveSig) {
        previousLiveSig = liveSig;
        if (liveSig === ignoredLiveSig) byPool.clear();
        else ignoredLiveSig = '';
      }
      const liveGroups = [...byPool.entries()].map(([key, item]) => ({
        key,
        displayName: key,
        buckets: [{ bucketId: `${key}-5h-live`, window: '5h', remainingFraction: item.remainingFraction, resetTimeMs: item.resetTimeMs, resetTime: item.resetTime }]
      }));
      const sig5h = [...byPool.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, v]) => `${k}:${Math.round(v.remainingFraction * 1000)}`)
        .join('|');
      let reduxSnap = null;
      const queries = state?.modelQuotaApi?.queries;
      if (queries && typeof queries === 'object') {
        for (const q of Object.values(queries)) {
          if (!Array.isArray(q?.data?.groups)) continue;
          const at = Number(q?.fulfilledTimeStamp) || 0;
          if (needsFreshQuota || at <= quotaChangedAt || (q.startedTimeStamp && q.startedTimeStamp < quotaChangedAt)) continue;
          if (!reduxSnap || at > reduxSnap.at) reduxSnap = { data: q.data, at };
        }
      }
      const summaries = state?.trajectorySummaries?.summaries;
      let totalSteps = 0, maxModSec = 0;
      if (summaries && typeof summaries === 'object') {
        for (const s of Object.values(summaries)) {
          totalSteps += Number(s?.stepCount) || 0;
          const mod = Number(s?.lastModifiedTime?.seconds) || 0;
          if (mod > maxModSec) maxModSec = mod;
        }
      }
      const activitySig = (totalSteps > 0 || maxModSec > 0 || Number.isFinite(dashboard?.totalRequests))
        ? `${totalSteps}:${maxModSec}:${Number(dashboard?.totalRequests) || 0}`
        : '';
      return { liveGroups, sig5h, reduxSnap, activitySig };
    }
    function earliestQuotaResetMs(resp) {
      let earliest = null;
      for (const g of Array.isArray(resp?.groups) ? resp.groups : []) {
        for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
          if (!b || b.disabled === true) continue;
          const ms = readQuotaResetMs(b);
          if (Number.isFinite(ms) && ms > 0 && (earliest == null || ms < earliest)) earliest = ms;
        }
      }
      return earliest;
    }
    function applyLive5hOverlay(resp, liveGroups) {
      if (!resp || !Array.isArray(resp.groups) || !liveGroups?.length) return resp;
      const accounts = globalThis.__agyAccounts;
      const now = Date.now();
      const fractionOf = bucket => {
        const value = bucket?.remaining?.case === 'remainingFraction' ? bucket.remaining.value : bucket?.remainingFraction;
        return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null;
      };
      const weekly = bucket => bucket?.window === 'weekly' || /weekly/i.test(String(bucket?.bucketId || ''));
      const expired = bucket => {
        const resetMs = readQuotaResetMs(bucket);
        return resetMs != null && now >= resetMs;
      };
      // The registry can supply an empty summary on the first poll. The
      // live groups have already been filtered by readLiveQuotaSignals.
      if (!resp.groups.length) return { ...resp, groups: liveGroups };
      const liveByPool = new Map();
      for (const [index, group] of liveGroups.entries()) {
        const pool = (typeof group?.key === 'string' && group.key) ? group.key : accounts?.quotaGroupMeta?.(group, index)?.key;
        for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
          if (!bucket || bucket.disabled === true || weekly(bucket) || expired(bucket)) continue;
          const fraction = fractionOf(bucket);
          if (fraction == null) continue;
          const resetMs = readQuotaResetMs(bucket), prev = liveByPool.get(pool);
          const newerWindow = resetMs != null && (prev?.resetTimeMs == null || resetMs > prev.resetTimeMs);
          if (!prev || newerWindow || (resetMs === prev.resetTimeMs && fraction < prev.fraction)) {
            liveByPool.set(pool, { fraction, resetTimeMs: resetMs, resetTime: bucket.resetTime ?? null });
          }
        }
      }
      let changed = false;
      const mergedGroups = resp.groups.map((group, index) => {
        if (!group || !Array.isArray(group.buckets)) return group;
        const pool = (typeof group.key === 'string' && group.key) ? group.key : accounts?.quotaGroupMeta?.(group, index)?.key;
        const live = liveByPool.get(pool);
        if (!live) return group;
        let groupChanged = false;
        const buckets = group.buckets.map(bucket => {
          if (!bucket || bucket.disabled === true || weekly(bucket)) return bucket;
          const current = fractionOf(bucket), resetMs = readQuotaResetMs(bucket);
          if (resetMs != null && (resetMs <= now ? live.resetTimeMs == null
            : live.resetTimeMs != null && resetMs !== live.resetTimeMs)) return bucket;
          const updateFraction = current == null || Math.abs(current - live.fraction) > 1e-6;
          const updateReset = live.resetTimeMs != null && live.resetTimeMs !== resetMs;
          if (!updateFraction && !updateReset) return bucket;
          groupChanged = true;
          const next = { ...bucket };
          if (updateFraction) {
            next.remainingFraction = live.fraction;
            if (bucket.remaining && typeof bucket.remaining === 'object') next.remaining = { ...bucket.remaining, case: 'remainingFraction', value: live.fraction };
          }
          if (updateReset) {
            next.resetTimeMs = live.resetTimeMs;
            if (live.resetTime) next.resetTime = live.resetTime;
            else delete next.resetTime;
          }
          return next;
        });
        if (!groupChanged) return group;
        changed = true;
        return { ...group, buckets };
      });
      if (!changed) return resp;
      return { ...resp, groups: mergedGroups };
    }
    function matchingEstimates(items, fresh = false) {
      if (!items.length) return items;
      const now = Date.now();
      const resets = new Map();
      for (const group of account?.groups || []) {
        for (const bucket of group?.buckets || []) {
          if (!bucket?.bucketId || bucket.disabled === true) continue;
          const reset = readQuotaResetMs(bucket);
          // A missing reset can be used for this observation, never across snapshots.
          if (reset > now || (fresh && reset == null)) resets.set(bucket.bucketId, reset);
        }
      }
      return items.filter(e => resets.has(e?.bucketId) && resets.get(e.bucketId) === e.resetTimeMs);
    }
    const quotaEmail = () => String(adapter.capabilities?.()?.email || '').trim().toLowerCase();
    function syncQuotaIdentity() {
      const curEmail = quotaEmail();
      const changed = accountEmailKey !== null && curEmail !== accountEmailKey;
      accountEmailKey = curEmail;
      if (changed) {
        account = null;
        estimates = [];
        accountFetchedAt = 0;
        lastAccountAt = 0;
        loadingAccount = null;
        loadingAccountForced = false;
        lowQuotaAlerted.clear();
        quotaChangedAt = Date.now();
        needsFreshQuota = true;
        ignoredLiveSig = previousLiveSig;
        lastQuota5hSig = '';
        lastQuotaActivitySig = '';
        emit(); kit.remount?.();
      }
      return curEmail;
    }
    function syncPassiveQuotaState(now = Date.now()) {
      const curEmail = syncQuotaIdentity();
      const signals = readLiveQuotaSignals();
      let changed = false;
      if (signals.reduxSnap && signals.reduxSnap.at > accountFetchedAt) {
        account = applyLive5hOverlay(signals.reduxSnap.data, signals.liveGroups);
        accountFetchedAt = signals.reduxSnap.at;
        changed = true;
      } else if (account && signals.liveGroups.length) {
        const overlaid = applyLive5hOverlay(account, signals.liveGroups);
        if (overlaid !== account) {
          account = overlaid;
          changed = true;
        }
      }
      if (changed) {
        estimates = matchingEstimates(estimates);
        emit(); kit.remount?.();
      }
      return { curEmail, signals, now };
    }
    function shouldPassiveSyncQuota(now = Date.now()) {
      const { curEmail, signals } = syncPassiveQuotaState(now);
      const pageVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
      const gateFn = globalThis.__agyAccounts?.shouldSyncQuotaSummary;
      if (typeof gateFn === 'function') {
        const decision = gateFn({
          hasSummary: Boolean(account),
          lastSyncAtMs: lastAccountAt,
          accountEmail: curEmail,
          prevAccountEmail: accountEmailKey,
          prev5hSig: lastQuota5hSig,
          next5hSig: signals.sig5h,
          prevActivitySig: lastQuotaActivitySig,
          nextActivitySig: signals.activitySig,
          minResetMs: earliestQuotaResetMs(account),
          pageVisible,
          cooldownMs: QUOTA_PASSIVE_COOLDOWN_MS,
          now
        });
        return Boolean(decision?.sync);
      }
      if (!pageVisible) return false;
      if (!account) return true;
      if (lastAccountAt > 0 && now - lastAccountAt < QUOTA_PASSIVE_COOLDOWN_MS) return false;
      const minReset = earliestQuotaResetMs(account);
      return Boolean(
        (lastQuota5hSig && signals.sig5h && lastQuota5hSig !== signals.sig5h)
        || (lastQuotaActivitySig && signals.activitySig && lastQuotaActivitySig !== signals.activitySig)
        || (minReset != null && now >= minReset && lastAccountAt < minReset)
      );
    }
    function refreshAccount(force = false) {
      if (disposed) return Promise.resolve();
      const email = syncQuotaIdentity();
      if (kit.isSwitchingAccount?.() === true) return Promise.resolve();
      if (!canRetrieveQuota()) {
        return force ? Promise.reject(new Error('Antigravity quota service is unavailable')) : Promise.resolve();
      }
      force = force || needsFreshQuota;
      if (loadingAccount && (!force || loadingAccountForced)) return loadingAccount;
      const nowTs = Date.now();
      lastAccountAt = nowTs;
      loadingAccountForced = Boolean(force);
      const current = () => !disposed && loadingAccount === pending && kit.isSwitchingAccount?.() !== true && quotaEmail() === email;
      const pending = Promise.resolve().then(() => current() ? fetchUserQuotaSummary(force) : null).then(async reply => {
        if (!current()) return;
        const response = reply?.response ?? (Array.isArray(reply?.groups) ? reply : null);
        if (!response) throw new Error('Antigravity quota response is unavailable');
        const signals = readLiveQuotaSignals();
        const cap = adapter.capabilities?.() || {};
        const replyAt = Number.isFinite(reply?.fetchedAtMs) && reply.fetchedAtMs > 0 ? reply.fetchedAtMs : Date.now();
        if (replyAt < Math.max(accountFetchedAt, quotaChangedAt)) return;
        needsFreshQuota = false;
        if (signals.sig5h) lastQuota5hSig = signals.sig5h;
        if (signals.activitySig) lastQuotaActivitySig = signals.activitySig;
        const snapshot = applyLive5hOverlay(response, signals.liveGroups);
        account = snapshot;
        accountFetchedAt = replyAt;
        estimates = matchingEstimates(estimates);
        emit(); kit.remount?.();
        if (!current() || account !== snapshot) return;
        const groups = (account?.groups || []).map(g => ({ displayName: g.displayName, buckets: (g.buckets || []).map(b => ({ bucketId: b.bucketId, window: b.window, disabled: b.disabled === true, remainingFraction: b.remaining?.case === 'remainingFraction' ? b.remaining.value : (typeof b.remainingFraction === 'number' ? b.remainingFraction : null), resetTimeMs: readQuotaResetMs(b) })) }));
        alertLowQuota(groups);
        const observed = await request('quota.observe', { groups, accountKey: cap.email || '', planKey: cap.planId || cap.plan || '' });
        if (current() && account === snapshot && observed?.skipped !== true && Array.isArray(observed?.estimates)) {
          estimates = matchingEstimates(observed.estimates, true);
          emit();
        }
      }).catch(error => {
        if (current()) throw error;
      }).finally(() => {
        if (loadingAccount === pending) { loadingAccount = null; loadingAccountForced = false; }
      });
      loadingAccount = pending;
      return pending;
    }
    function loadDashboard(force) {
      if (disposed) return Promise.resolve(null);
      const wantForce = Boolean(force);
      if (loadingDashboard) {
        if (wantForce && !loadingDashboardForced) {
          return loadingDashboard.catch(() => null).then(() => loadDashboard(true));
        }
        return loadingDashboard;
      }
      const cap = adapter.capabilities?.() || {};
      const shouldRefreshQuota = Boolean(wantForce || shouldPassiveSyncQuota(Date.now()));
      const quotaPromise = shouldRefreshQuota && canRetrieveQuota()
        ? Promise.resolve().then(() => refreshAccount(wantForce)).catch(() => null)
        : null;
      const ifStamp = (wantForce || dashboard?._degraded) ? '' : (dashboard?._stamp || '');
      loadingDashboardForced = wantForce;
      const dashPromise = request('dashboard', { force: wantForce, accountKey: cap.email || '', ifStamp }).then(data => {
        if (data && !data.unchanged) {
          dashboard = (data._degraded && dashboard && !dashboard._degraded)
            ? { ...dashboard, _degraded: true }
            : data;
          try { kit.afterDashboard?.(dashboard); } catch {}
          emit(); kit.remount?.();
        }
        return dashboard;
      });
      loadingDashboard = Promise.all([dashPromise, quotaPromise]).then(() => dashboard).finally(() => { loadingDashboard = null; loadingDashboardForced = false; });
      return loadingDashboard;
    }
    function ensureFxRate() {
      if (fxRate != null || fxLoading || options.currency !== 'CNY') return;
      fxLoading = true;
      void Promise.resolve().then(() => request('pricing.fxRate')).then(r => {
        const v = Number(r?.rate);
        if (v >= 3 && v <= 15) { fxRate = v; emit(); }
      }).catch(() => {}).finally(() => { fxLoading = false; });
    }
    function onOptions() {
      if (!options.enabled) {
        restoreLabels();
        if (stallTrack.size) stallTrack.clear();
      }
      ensureFxRate();
      try { adapter.setCacheKeepAlive?.(Boolean(options.enabled && options.cacheKeepAlive)); } catch {}
      try { adapter.setImageCompact?.(Boolean(options.enabled && hasMod('chat-flow') && options.imageCompact !== false)); } catch {}
    }
    function onSettingsChanged(patch) {
      if (patch?.composerQuota && !account) void refreshAccount(true).catch(() => {});
    }
    // During a rolling update, chat-flow <= 3.0.1 may still own the host's state route.
    // Request only missing telemetry, never a second transcript. New hosts need no extra RPC.
    const legacyMetrics = new Map();
    function needsMetrics(data) {
      return data?.costUsd === 0 && !data.modelCacheTtls && data.requests?.length > 0;
    }
    function requestMissingMetrics(cid, data) {
      if (!needsMetrics(data)) { legacyMetrics.delete(cid); return; }
      const prev = legacyMetrics.get(cid);
      const sameInput = prev && prev.input === data._inputStamp;
      if (sameInput && (prev.pending || data._inputStamp)) return;
      const entry = { pending: true, input: data._inputStamp, value: sameInput ? prev.value : null };
      legacyMetrics.set(cid, entry);
      if (legacyMetrics.size > 8) legacyMetrics.delete(legacyMetrics.keys().next().value);
      const sendMetrics = rcExtra => request('telemetry.state', { conversationId: cid, compactWire: true, metricsOnly: true, ifStamp: prev?.value?._stamp, ...rcExtra })
        .then(reply => {
          if (disposed || legacyMetrics.get(cid) !== entry) return;
          const value = reply?.unchanged ? prev?.value : reply;
          if (reply?.conversationId !== cid || reply._degraded || value?.conversationId !== cid || !value.modelCacheTtls || value._degraded) { legacyMetrics.delete(cid); return; }
          // Only a valid reply for this conversation acknowledges its snapshot.
          rememberSentRcRev(cid, rcExtra.remoteTrajectory?.rev);
          entry.pending = false;
          entry.value = value;
          if (!reply.unchanged) { emit(); kit.remount?.(); }
        });
      const isRemoteRc = !isSshWindow() && isRemoteControlConversationId(cid) && typeof adapter.fetchRemoteTrajectory === 'function';
      if (isRemoteRc) {
        fetchRemoteTrajectory(cid).then(rcSnap => {
          if (disposed || legacyMetrics.get(cid) !== entry) return;
          return sendMetrics(attachRemoteTrajectoryIfChanged(cid, rcSnap));
        }).catch(() => { if (legacyMetrics.get(cid) === entry) legacyMetrics.delete(cid); });
      } else {
        sendMetrics({}).catch(() => { if (legacyMetrics.get(cid) === entry) legacyMetrics.delete(cid); });
      }
    }
    function withMetrics(data) {
      if (!needsMetrics(data)) return data;
      const entry = legacyMetrics.get(data.conversationId);
      const value = entry?.input === data._inputStamp && entry?.value;
      return value ? { ...data, ...value } : { ...data, costUsd: null };
    }
    function onStateIngested(cid, data) {
      if (disposed || !cid || !data) return;
      requestMissingMetrics(cid, data);
      ingestStateForKeepAlive(cid, withMetrics(data));
      checkGlobalThreshold(cid, data);
    }
    function onConversationRefreshed(id, execution) {
      if (disposed) return;
      if (shouldPassiveSyncQuota(Date.now())) void refreshAccount(false).catch(() => {});
      const observedIds = visibleComposerConversationIds(id);
      let stallChanged = false;
      for (const cid of observedIds) {
        const ex = (cid === id && execution !== undefined) ? execution : (adapter.executionState?.(cid) ?? null);
        if (updateStall(cid, ex, { emitChange: false })) stallChanged = true;
      }
      for (const trackedCid of [...stallTrack.keys()]) {
        if (!observedIds.has(trackedCid)) {
          stallTrack.delete(trackedCid);
          stallChanged = true;
        }
      }
      if (stallChanged) emit();
      if (options.errorExplain !== false) announceError(id, execution);
      syncSubagents(id);
    }
    function backgroundIds(id) {
      if (!options.cacheKeepAlive) return [];
      return [...cacheKeepAliveSessions.entries()]
        .filter(([bgCid, bgSess]) => bgCid && bgCid !== id && bgSess?.wasActiveTurn && !isExecActive(adapter.executionState?.(bgCid)) && (!adapter.isConversationIdleForKeepAlive || adapter.isConversationIdleForKeepAlive(bgCid)))
        .map(([bgCid]) => bgCid)
        .slice(0, 2);
    }
    function afterRefresh() {
      if (options.autoCompactTokens && !bus.getService?.('model-auto-compact')?.active()) {
        for (const cid of visiblePaneConversationIds()) checkGlobalThreshold(cid, stateForConversation?.(cid));
      }
      dispatchDueKeepAlive(Date.now());
    }
    function restoreLabels() {
      for (const [label, original] of changedLabels) {
        if (label.isConnected) label.textContent = original.text;
        if (original.target.isConnected) original.tooltip == null ? original.target.removeAttribute('data-tooltip-id') : original.target.setAttribute('data-tooltip-id', original.tooltip);
      }
      changedLabels.clear();
    }

    function composerVisibility(ctx = {}) {
      const { data, conversationId = '', source = null, modelLabel = '', quotaInfo = null, inlineQuotaMounted = false, modelEl = null } = ctx;
      const cid = data?.conversationId || conversationId || '';
      const hasConversation = Boolean(data?.conversationId);
      const turnZeroCw = (!hasConversation && cid && options.contextRing)
        ? buildTurnZeroContextWindow(adapter.liveContextUsage?.(cid))
        : null;
      const effectiveData = withContextCap((!hasConversation && turnZeroCw)
        ? { conversationId: cid, contextWindow: turnZeroCw, telemetry: {}, requests: [] }
        : data, modelLabel);
      // The inline quota indicator replaces the under-strip one for this composer.
      const inlineAnchor = (modelEl && source && options.composerQuota) ? findInlineQuotaAnchor(modelEl, source) : null;
      const inlineMounted = Boolean(inlineQuotaMounted || inlineAnchor);
      const showContext = Boolean((hasConversation || turnZeroCw) && options.contextRing);
      const showCachePill = Boolean(hasConversation && options.composerCachePill !== false);
      const showSpeed = Boolean(hasConversation && options.speedStats);
      const liveQuotaInfo = (options.composerQuota && !inlineMounted)
        ? (resolveComposerQuota(modelLabel, options.composerQuotaWindow) || quotaInfo)
        : null;
      const showQuota = Boolean(options.composerQuota && !inlineMounted && liveQuotaInfo);
      const stallLimit = options.stallHintMinutes ?? 5;
      const stall = stallLimit > 0 && cid ? stallTrack.get(cid) : null;
      // Only trust minutes confirmed by trackStall so an unobserved entry can never drift upward.
      const stallMinutes = stall && Number.isFinite(stall.minutes) ? Math.max(0, Math.floor(stall.minutes)) : 0;
      const showStall = Boolean(stall && stallMinutes >= stallLimit);
      return { cid, hasConversation, effectiveData, showContext, showCachePill, showSpeed, showQuota, liveQuotaInfo, stallLimit, stall, stallMinutes, showStall, hasTelemetry: showContext || showCachePill || showSpeed || showQuota || showStall };
    }

    function renderComposer(ctx = {}) {
      // No hooks here: the strip's NativeEntry already subscribes to the host revision.
      const { source = null, modelLabel = '', quotaInfo = null } = ctx;
      const data = withMetrics(ctx.data);
      const v = composerVisibility({ ...ctx, data });
      const { cid, hasConversation, effectiveData, showContext, showCachePill, showSpeed, showQuota, liveQuotaInfo, stallLimit, stall, stallMinutes, showStall, hasTelemetry } = v;
      if (!hasTelemetry) return hasConversation
        ? h(ComposerCachePill, { data, cid, source, quotaInfo, mutedIndicators: false, compactIndicators: false, visible: false })
        : null;
      const mutedIndicators = options.composerIndicatorTone === 'muted';
      const compactIndicators = Boolean(options.composerIndicatorCompact);
      const cw = effectiveData?.contextWindow || {}, stats = effectiveData?.telemetry || {};
      const ringText = !showContext ? '' : cw.usedPercent == null
        ? ((cw.usedTokens || 0) > 0 ? tokens(cw.usedTokens) : '')
        : (cw.usedPercent > 0 ? `${cw.usedPercent}%` : '');
      const showRingLabel = Boolean(ringText && !compactIndicators);
      const payloadWarning = showContext && payloadOverLimit(cw);
      const ringColor = mutedIndicators ? undefined : (payloadWarning ? 'var(--warning, #f59e0b)' : cw.usedPercent >= 95 ? 'var(--error)' : cw.usedPercent >= 80 ? 'var(--warning)' : undefined);
      const payloadSize = payloadWarning ? (cw.activePayloadBytes / payloadMb).toFixed(1) : '';
      const imageSteps = Number.isFinite(cw?.activeImageSteps)
        ? uiText(`（已识别 ${cw.activeImageSteps} 个读图步骤）`, ` (${cw.activeImageSteps} detected image-read steps)`)
        : '';
      const payloadMessage = payloadWarning ? uiText(
        `当前未压缩负载 ${payloadSize} MiB${imageSteps}，建议压缩以防代理断流`,
        `Uncompacted payload: ${payloadSize} MiB${imageSteps}. Compact to help prevent proxy disconnects.`
      ) : '';
      const liveSpeed = stats?.latestTps ?? stats?.tps ?? null;
      const showSpeedLabel = Boolean(liveSpeed != null && !compactIndicators);
      const speedColor = (mutedIndicators || liveSpeed == null) ? undefined : liveSpeed >= 60 ? 'var(--success)' : liveSpeed < 25 ? 'var(--warning)' : undefined;
      const quotaPct = showQuota ? Math.round(Math.max(0, Math.min(1, liveQuotaInfo.fraction)) * 100) : null;
      const showQuotaLabel = Boolean(quotaPct != null && !compactIndicators);
      const toneFor = pct => (mutedIndicators || pct == null) ? undefined : pct < 10 ? 'var(--error)' : pct < 25 ? 'var(--warning)' : undefined;
      const quotaColor = toneFor(quotaPct);
      const dualQuota = showQuota && liveQuotaInfo.window === 'both';
      const fiveHPct = dualQuota ? Math.round(liveQuotaInfo.fiveH * 100) : null;
      const weeklyPct = dualQuota ? Math.round(liveQuotaInfo.weekly * 100) : null;
      const quotaText = dualQuota ? `${fiveHPct}% / ${weeklyPct}%` : `${quotaPct}%`;
      return h(R.Fragment, null,
        showStall && h(HC, { placement: 'top-end', disableMobileSheet: false },
          h(IC, { asChild: true }, h(Uy, {
            variant: 'ghost', size: 'sm', type: 'button', 'data-testid': 'agy-stall-trigger',
            'aria-label': uiText(`任务已 ${stallMinutes} 分钟没有新步骤`, `No new step for ${stallMinutes} min`),
            title: uiText(`任务已 ${stallMinutes} 分钟没有新步骤`, `No new step for ${stallMinutes} min`),
            className: 'agy-under-trigger gap-1 text-muted-foreground',
            style: { color: stallMinutes >= stallLimit * 2 ? 'var(--error)' : 'var(--warning, #f59e0b)' }
          }, h(StallIcon, { size: 14 }), !compactIndicators && h('span', { className: 'text-xs tabular-nums agy-composer-label' }, uiText(`${stallMinutes} 分钟无进展`, `${stallMinutes}m stalled`)))),
          h(JC, { className: '!w-80 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-stall-popup', 'aria-label': uiText('任务卡住提示', 'Stall hint'), role: 'dialog' }, h(StallDetails, { stall, minutes: stallMinutes }))),
        showContext && h(HC, { placement: 'top-end', disableMobileSheet: false },
          h(IC, { asChild: true }, h(Uy, {
            variant: 'ghost', size: 'sm', type: 'button',
            'aria-label': payloadWarning ? `${t('上下文窗口')}：${payloadMessage}` : t('上下文窗口'), 'data-testid': 'agy-context-ring-trigger',
            'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
            'data-indicator-compact': compactIndicators ? 'true' : undefined,
            title: payloadMessage || (ringText ? `${t('上下文窗口')} ${ringText}` : t('上下文窗口')),
            className: `agy-under-trigger ${showRingLabel ? 'gap-1.5 ' : ''}text-muted-foreground${mutedIndicators ? ' hover:text-foreground' : ''}`,
            style: { color: ringColor }
          }, options.contextStyle === 'vial' && vialApi()
            ? h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true },
              h('rect', { x: 6, y: 13 - Math.min(7, Math.max(0, (cw.usedPercent || 0) * .07)), width: 4, height: Math.min(7, Math.max(0, (cw.usedPercent || 0) * .07)), rx: 1, fill: 'currentColor' }),
              h('path', { d: 'M5.5 2h5M6 2v1.8a2.5 2.5 0 0 0-1 2v5.7a3 3 0 0 0 6 0V5.8a2.5 2.5 0 0 0-1-2V2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
            : h(Ring, { percent: cw.usedPercent, size: 14 }),
            payloadWarning && h('span', { className: 'text-xs font-semibold shrink-0', 'aria-hidden': true }, '!'),
            showRingLabel ? h('span', { className: 'text-xs tabular-nums agy-composer-label' },
              h('span', { className: 'agy-under-ctx-prefix' }, uiText('上下文 ', 'Context ')),
              ringText) : null)),
          h(JC, { className: '!w-80 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-context-popup', 'aria-label': t('上下文窗口'), role: 'dialog' },
            payloadWarning && h('div', { className: 'px-2 pt-2 flex flex-col items-start gap-1 text-xs text-foreground', 'data-testid': 'agy-context-payload-warning' },
              h('span', null, payloadMessage),
              h(Uy, {
                type: 'button', variant: 'secondary', size: 'sm', 'data-testid': 'agy-context-payload-compact',
                disabled: cw.compacted || !canCompactIdleConversation(cid, source),
                onClick: () => { if (!cw.compacted) compactIdleConversation(cid, source, emit); }
              }, uiText('立即压缩', 'Compact now'))),
            options.contextStyle === 'vial' && vialApi() && h(ContextVial, { data: effectiveData, source }), h(ContextDetails, { data: effectiveData, modelKey: contextModelKey(modelLabel) }))),
        hasConversation && h(ComposerCachePill, {
          visible: showCachePill,
          data,
          cid,
          source,
          quotaInfo: resolveComposerQuota(modelLabel, options.composerQuotaWindow) || quotaInfo,
          mutedIndicators,
          compactIndicators
        }),
        showSpeed && h(HC, { placement: 'top-end', disableMobileSheet: false },
          h(IC, { asChild: true }, h(Uy, {
            variant: 'ghost', size: 'sm', type: 'button',
            'aria-label': t('会话统计'), 'data-testid': 'agy-speed-stats-trigger',
            'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
            'data-indicator-compact': compactIndicators ? 'true' : undefined,
            title: liveSpeed != null ? `${t('会话统计')} ${liveSpeed} tok/s` : t('会话统计'),
            className: `agy-under-trigger ${showSpeedLabel ? 'gap-1 ' : ''}text-muted-foreground${mutedIndicators ? ' hover:text-foreground' : ''}`,
            style: { color: speedColor }
          }, h(SpeedIcon, { tps: liveSpeed, size: 14 }), showSpeedLabel ? h('span', { className: 'text-xs tabular-nums agy-composer-label' }, `${liveSpeed} tok/s`) : null)),
          h(JC, { className: '!w-72 max-h-[80vh] overflow-y-auto', 'data-testid': 'agy-stats-popup', 'aria-label': t('会话统计'), role: 'dialog' }, h(SessionStatsDetails, { data }))),
        showQuota && h(QuotaPopover, {
          placement: 'top-end',
          modelLabel,
          trigger: h(Uy, {
            variant: 'ghost', size: 'sm', type: 'button',
            'aria-label': `${uiText('剩余额度', 'Remaining quota')} ${quotaText}`,
            'data-testid': 'agy-composer-quota-trigger',
            'data-indicator-tone': mutedIndicators ? 'muted' : 'semantic',
            'data-indicator-compact': compactIndicators ? 'true' : undefined,
            'data-window': liveQuotaInfo.window,
            'data-percent': String(quotaPct),
            title: dualQuota
              ? `${uiText('剩余额度', 'Remaining quota')} 5h ${fiveHPct}% · ${uiText('周', 'Weekly')} ${weeklyPct}%`
              : `${uiText('剩余额度', 'Remaining quota')} ${quotaPct}% (${liveQuotaInfo.window === 'weekly' ? uiText('周限额', 'Weekly') : '5h'})`,
            className: `agy-under-trigger ${showQuotaLabel ? 'gap-1 ' : ''}text-muted-foreground${mutedIndicators ? ' hover:text-foreground' : ''}`,
            style: { color: dualQuota ? undefined : quotaColor }
          }, dualQuota
            ? h(QuotaRing, { percent: fiveHPct, inner: weeklyPct, outerColor: toneFor(fiveHPct), innerColor: toneFor(weeklyPct), size: 15 })
            : h(QuotaRing, { percent: quotaPct, size: 14 }),
          showQuotaLabel ? h('span', { className: 'text-xs tabular-nums agy-composer-label' }, quotaText) : null)
        }));
    }

    function composerHidden(ctx = {}) {
      const v = composerVisibility(ctx);
      return !v.hasTelemetry && v.hasConversation;
    }

    const hiddenIndicators = new Set();
    function setIndicatorHidden(el, hide) {
      if (hide === hiddenIndicators.has(el)) return;
      if (hide) hiddenIndicators.add(el); else hiddenIndicators.delete(el);
      el.style.display = hide ? 'none' : '';
    }
    function restoreIndicators() {
      for (const el of [...hiddenIndicators]) setIndicatorHidden(el, false);
    }

    const overviewCard = { preserveSiblings: true, fullWidth: true };
    function syncConversation(ctx = {}) {
      if (disposed) return;
      const activeId = ctx.activeId || currentId();
      if (!options.enabled) {
        restoreLabels();
        restoreIndicators();
        dropRoots(['progress', 'overview-quota', 'composer-quota', 'subagent-badge', 'subagent-composer', 'completion']);
        return;
      }
      for (const [label, original] of changedLabels) {
        if (label.isConnected === false || original?.target?.isConnected === false) changedLabels.delete(label);
      }
      // Reuse the management page's helper kit when the host exposes it so cached degraded state is shared.
      const panelsApi = globalThis.__agyTelemetryPanelsApi?.(kit.panelsKit || panelsKit) || {};

      const dom = kit.dom || adapter?.dom || null;
      for (const el of hiddenIndicators) if (!el.isConnected) hiddenIndicators.delete(el);
      for (const model of (dom?.queryAll ? dom.queryAll('composerTrigger') : document.querySelectorAll('[data-testid="model-selector-trigger"]'))) {
        const card = model.closest('.surface-composer-card');
        if (!card) continue;
        const composerQuotaInfo = options.composerQuota ? resolveComposerQuota((model.textContent || '').trim(), options.composerQuotaWindow) : null;
        const inlineQuotaAnchor = (options.composerQuota && composerQuotaInfo) ? findInlineQuotaAnchor(model, card) : null;
        let qKey = quotaRingKeys.get(model);
        if (inlineQuotaAnchor) {
          if (!qKey) { qKey = Symbol('composer-quota'); quotaRingKeys.set(model, qKey); }
          renderRoot(qKey, inlineQuotaAnchor.parent, inlineQuotaAnchor.before, model, h(InlineComposerQuota, { modelEl: model, modelLabel: (model.textContent || '').trim(), quotaInfo: composerQuotaInfo }), 'composer-quota');
        } else if (qKey) {
          if (kit.dropRoot?.(qKey)) quotaRingKeys.delete(model);
        }
        // The native "Context and quota indicator" is redundant only while both of ours are on screen.
        const nativeIndicator = card.querySelector('[data-testid="context-usage-indicator"]');
        if (nativeIndicator) setIndicatorHidden(nativeIndicator, Boolean(inlineQuotaAnchor && options.contextRing
          && (dom?.closest ? dom.closest(card, 'agentInputBox') : card.closest?.('[data-testid="agent-input-box"]'))?.querySelector?.('[data-testid="agy-context-ring-trigger"]')));
      }
      if (!options.composerQuota) dropRoots(['composer-quota']);

      if (options.subagentTelemetry) {
        for (const card of document.querySelectorAll('.surface-composer-card')) {
          if (dom?.query ? dom.query('composerTrigger', card) : card.querySelector('[data-testid="model-selector-trigger"]')) {
            kit.dropRoot?.(card);
            continue;
          }
          const subId = adapter.composerCascadeId?.(card);
          const leftRow = card.querySelector('.agy-composer-footer > div:first-child > div:last-child') || card.querySelector('.agy-composer-footer > div:first-child');
          if (subId && leftRow) {
            renderRoot(card, leftRow, null, card, h(SubagentComposerEntry, { subId }), 'subagent-composer');
            const mounted = kit.rootsGet?.(card);
            if (mounted) mounted.subId = subId;
          }
        }
        for (const node of document.querySelectorAll('[data-testid="subagent-node"][data-cascade-id]')) {
          const subId = node.dataset?.cascadeId;
          if (subId) renderRoot(node, node, null, node, h(SubagentNodeBadge, { subId }), 'subagent-badge');
        }
        syncSubagents(activeId);
      } else {
        dropRoots(['subagent-badge', 'subagent-composer']);
        if (subagentList.length || btwList.length) { subagentList = []; btwList = []; lastSubagentKey = ''; emit(); }
      }

      const data = stateForConversation(activeId) || null;
      if (!data) { dropRoots(['progress', 'overview-quota']); restoreLabels(); return; }
      const overview = dom?.query?.('overviewPanel') || document.querySelector('[data-testid="overview-panel"]');
      // Older cores keep a mount in place when it is its own insertion anchor.
      const mounted = key => {
        const node = kit.rootsGet?.(key)?.mount;
        return node?.isConnected && node.parentElement === overview ? node : null;
      };
      if (overview && panelsApi.OverviewQuota && options.overviewQuota) renderRoot('overview-quota', overview, mounted('overview-quota'), overview, h(panelsApi.OverviewQuota), 'overview-quota', undefined, overviewCard);
      else dropRoots(['overview-quota']);
      if (overview && panelsApi.Progress && options.progress) {
        const quota = mounted('overview-quota');
        const progress = mounted('progress');
        const progressBefore = !progress || (quota?.compareDocumentPosition?.(progress) & 4) ? quota : progress;
        renderRoot('progress', overview, progressBefore, overview, h(panelsApi.Progress), 'progress', undefined, overviewCard);
      } else dropRoots(['progress']);

      if (!options.timing) restoreLabels();
      for (const response of (dom?.queryAll ? dom.queryAll('agentResponse') : document.querySelectorAll('[data-testid="agent-response"]'))) {
        const turn = turnFor ? turnFor(response) : null;
        if (!turn) continue;
        if (!options.timing || !turn.completedAtIso || turn.durationMs == null || turn.status === 'running') continue;
        const tooltipId = `agy-completed-${data.conversationId}-${turn.turnNumber}`;
        const completionSig = `${tooltipId}|${turn.durationMs}|${turn.completedAtIso}|${turn.toolCalls?.length || 0}|${turn._hasTruncatedDetails ? 'c' : 'f'}|${options.toolDetails}|${options.language}`;
        const nativeWorked = response.querySelector('[data-testid="worked-for-collapsible"]');
        if (nativeWorked) {
          // Prefer the label node itself so official wording changes still update the turn; keep a text fallback.
          const label = (typeof nativeWorked.querySelector === 'function' ? nativeWorked.querySelector(WORKED_LABEL_SELECTOR) : null)
            || [...nativeWorked.querySelectorAll('span')].find(el => WORKED_LABEL_RE.test(String(el.textContent || '').trimStart()));
          if (label) {
            if (!changedLabels.has(label)) changedLabels.set(label, { text: label.textContent, target: nativeWorked, tooltip: nativeWorked.getAttribute('data-tooltip-id') });
            const labelText = `${uiText('用时', 'Worked for')} ${duration(turn.durationMs)}`;
            if (label.textContent !== labelText) label.textContent = labelText;
            nativeWorked.setAttribute('data-tooltip-id', tooltipId);
            renderRoot(response, response, response.firstChild, response, h(Completion, { turn, conversationId: data.conversationId, tooltipOnly: true, tooltipId }), 'completion', `${completionSig}|tip`);
          }
        } else renderRoot(response, response, response.querySelector('[data-testid="planner-response-text"]')?.closest('[data-quotable]') === response ? response.children[1] : response.firstChild, response, h(Completion, { turn, conversationId: data.conversationId, tooltipId }), 'completion', completionSig);
      }
    }

    function health() {
      const expectedRings = (options.enabled && options.contextRing)
        ? [...document.querySelectorAll('[data-testid="model-selector-trigger"]')].filter(el => {
            const card = el.closest('.surface-composer-card');
            if (!card) return false;
            const cid = clientComposerConversationId(el, card);
            return Boolean(stateForConversation(cid)?.conversationId || adapter.liveContextUsage?.(cid));
          }).length
        : 0;
      return { expected: expectedRings, actual: document.querySelectorAll('[data-testid="agy-context-ring-trigger"]').length };
    }

    function cleanup() {
      disposed = true;
      restoreLabels();
      restoreIndicators();
      clearTimeout(keepAliveRetryTimer);
      keepAliveQueueBusy = false;
      cacheKeepAliveSessions.clear();
      compactTurns.clear();
      legacyMetrics.clear();
      lastSentRcRev.clear();
      subagentStats.clear();
      subagentList = [];
      btwList = [];
      changedLabels.clear();
      fullTurnDetailsCache.clear();
      stallTrack.clear();
      errorSeen.clear();
      eligibilityPending.clear();
      accountEmailKey = null;
      account = null;
      accountFetchedAt = lastAccountAt = quotaChangedAt = 0;
      estimates = [];
      needsFreshQuota = false;
      previousLiveSig = ignoredLiveSig = '';
      loadingAccount = null;
      loadingAccountForced = false;
      lastQuota5hSig = '';
      lastQuotaActivitySig = '';
    }

    // Panels expect the management page's helper kit; provide the subset its overview widgets use.
    const panelsKit = {
      ...kit,
      D: globalThis.__agyDashboard,
      helpers: () => globalThis.__agyAccounts || null,
      n: value => value == null ? '-' : (options.tokenUnit === 'zh' && kit.zhCount ? kit.zhCount(value) : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value)),
      money: value => moneyText(value),
      time: value => value ? new Date(value).toLocaleString(options.language, { hour12: false }) : '-',
      toTw,
      text: uiText,
      icon: (name, size = 16, extra = {}) => h(dq, { name: ({ token: 'stacks', payments: 'receipt_long', swap_horiz: 'compare_arrows', expand_more: 'keyboard_arrow_down' })[name] || name, size, ...extra }),
      useData: () => useRevision(),
      useDataWhen: () => useRevision(),
      resolveHealthyDashboard: dash => ({ dash, degraded: Boolean(dash?._degraded) }),
      resolveHealthyState: st => ({ state: st, degraded: Boolean(st?._degraded) }),
      Spark: ({ values }) => {
        const max = Math.max(1, ...values);
        const line = values.map((value, i) => `${i / (values.length - 1) * 300},${34 - value / max * 30}`).join(' ');
        return h('svg', { viewBox: '0 0 300 36', className: 'pt-spark', preserveAspectRatio: 'none', 'aria-hidden': true },
          h('polyline', { points: `0,36 ${line} 300,36`, fill: 'currentColor', opacity: .08 }),
          h('polyline', { points: line, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' }));
      },
      env: {
        currentState: () => kit.currentState?.() ?? null,
        state: () => kit.latestState?.() ?? null,
        options: () => kit.options(),
        account: () => account,
        estimates: () => estimates,
        openManagementTab
      }
    };

    return { dispatchCompact, renderComposer, composerHidden, syncConversation, health, cleanup, onOptions, onSettingsChanged, onStateIngested, onConversationRefreshed, backgroundIds, afterRefresh, refreshAccount, loadDashboard, ensureFxRate };
  }

  const clients = new WeakMap();
  function clientFor(kit) {
    if (!kit) return null;
    let client = clients.get(kit);
    if (!client) { client = makeClient(kit); clients.set(kit, client); }
    return client;
  }
  const clientNow = () => clientFor(activeKit);
  const withClient = (kit, fn) => { try { const client = clientFor(kit); if (client) fn(client); } catch (error) { console.error('[agy-max] module "telemetry" client hook failed', error); } };

  bus.registerService('telemetry', 'compact-dispatch', {
    send: (cid, stillIdle) => clientNow()?.dispatchCompact(cid, stillIdle)
  });
  bus.registerService('telemetry', 'dashboard', {
    read: () => dashboard,
    account: () => account,
    accountFetchedAt: () => accountFetchedAt || null,
    estimates: () => estimates,
    cnyRate,
    subagents: () => subagentList.map(meta => ({ ...meta, stats: subagentStats.get(meta.id) || null })),
    load: force => clientNow()?.loadDashboard(force) ?? Promise.resolve(null),
    refreshAccount: force => clientNow()?.refreshAccount(force) ?? Promise.resolve(null)
  });

  bus.registerComposerItem('telemetry', { id: 'telemetry', order: 100, render: (kit, ctx) => clientFor(kit).renderComposer(ctx), hidden: (kit, ctx) => clientFor(kit).composerHidden(ctx) });
  bus.registerConversationPanel('telemetry', {
    id: 'telemetry',
    order: 100,
    sync: (kit, ctx) => clientFor(kit).syncConversation(ctx),
    health: kit => clientFor(kit).health()
  });

  bus.onHook('host.ready', 'telemetry', (_value, ctx = {}) => { activeKit = ctx.kit || null; });
  bus.onHook('options.applied', 'telemetry', (_value, ctx = {}) => withClient(ctx.kit, c => c.onOptions()));
  bus.onHook('settings.changed', 'telemetry', (_value, ctx = {}) => withClient(ctx.kit, c => c.onSettingsChanged(ctx.patch)));
  bus.onHook('state.ingested', 'telemetry', (_value, ctx = {}) => withClient(ctx.kit, c => c.onStateIngested(ctx.cid, ctx.data)));
  bus.onHook('conversation.refreshed', 'telemetry', (_value, ctx = {}) => withClient(ctx.kit, c => c.onConversationRefreshed(ctx.id, ctx.execution)));
  bus.onHook('conversation.backgroundIds', 'telemetry', (ids, ctx = {}) => {
    try { return clientFor(ctx.kit)?.backgroundIds(ctx.id) || ids; } catch { return ids; }
  });
  bus.onHook('conversation.afterRefresh', 'telemetry', (_value, ctx = {}) => withClient(ctx.kit, c => c.afterRefresh()));
  bus.onHook('host.dispose', 'telemetry', () => { try { clientNow()?.cleanup(); } catch {} });

  bus.track('telemetry', () => {
    disposed = true;
    clearTimeout(keepAliveRetryTimer);
    try { clientNow()?.cleanup(); } catch {}
  });
})();
