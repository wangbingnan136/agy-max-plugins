(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus || typeof bus.registerSettingsGroup !== 'function') return;

  function tr5(kit, ctx, zh, en, ja, yue) {
    const lang = ctx.env?.options?.()?.language || ctx.options?.language || 'zh-CN';
    const svc = bus.getService('ui-text');
    if (svc?.tr5) return svc.tr5(zh, en, ja, yue, lang);
    if (lang === 'en') return en ?? zh;
    if (lang === 'ja') return ja ?? en ?? zh;
    if (lang === 'ko') return en ?? zh;
    if (lang === 'yue') return yue ?? (typeof kit.toTw === 'function' ? kit.toTw(zh) : zh);
    if (lang === 'zh-TW') return typeof kit.toTw === 'function' ? kit.toTw(zh) : zh;
    return zh;
  }

  let PickedMediaPreview = null;
  function ensurePickedMediaPreview(ctx) {
    if (PickedMediaPreview) return PickedMediaPreview;
    const R = ctx.R, h = ctx.h, UP = ctx.UP;
    PickedMediaPreview = function PickedMediaPreviewComponent() {
      const [error, setError] = R.useState('');
      const label = ctx.text('预览本地媒体或字体', 'Preview local media or fonts');
      return h(UP, {
        label,
        description: error || ctx.text('只读取你选中的文件，不启动文件服务器。', 'Only reads the selected file; no file server is started.'),
        rightElement: h('input', {
          type: 'file',
          accept: '.png,.jpeg,.jpg,.gif,.webp,.avif,.mp4,.webm,.mp3,.wav,.ogg,.m4a,.flac,.woff,.woff2,.ttf,.otf',
          'aria-label': label,
          'data-testid': 'agy-local-media-preview',
          onChange: async e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              setError('');
              const service = bus.getService('workbench');
              if (!service?.openPickedMedia) throw new Error(ctx.text('工作台尚未就绪', 'Workbench is not ready'));
              await service.openPickedMedia(file);
            } catch (err) {
              setError(err.message);
            }
          }
        })
      });
    };
    return PickedMediaPreview;
  }

  function workbenchReadingRows(kit, ctx) {
    const { toggle } = ctx;
    return [
      toggle('effortSlider', tr5(kit, ctx, '模型推理深度滑杆', 'Reasoning effort slider', '推論深度スライダー', '模型推理深度滑桿'), ctx.text('在模型选择器内嵌星标滑杆或棱镜指示条，直观调节 Low 至 XHigh。', 'Embed an interactive effort slider inside the model selector menu.')),
      toggle('effortMemory', tr5(kit, ctx, '按模型记忆推理深度', 'Per-model effort memory', 'モデル別推論深度の記憶', '按模型記憶推理深度'), ctx.text('自动记住每个模型上次选择的推理深度，切换模型时无感恢复。', 'Remember and restore the last chosen effort level per model.')),
      toggle('codeBlockFold', tr5(kit, ctx, '长代码块吸顶与折叠', 'Code block sticky header & fold', 'コードブロック固定ヘッダーと折りたたみ', '長程式碼區塊吸頂同折疊'), ctx.text('为超过 48 行的已完成代码块提供手动折叠按钮并保持滚动锚点稳定。', 'Add sticky headers and manual fold controls for 48+ line code blocks.')),
      toggle('inlineStepDiff', tr5(kit, ctx, '步骤内联 Diff 预览', 'Inline step diff preview', 'ステップ内インライン Diff', '步驟內聯 Diff 預覽'), ctx.text('点击步骤中的文件变更计数条即可展开语法着色的内联差异预览。', 'Expand syntax-tinted diff drawers directly on step file-change chips.')),
      toggle('quickContextMenu', tr5(kit, ctx, '对话选区快捷菜单', 'Quick conversation context menu', '会話クイックメニュー', '對話選區快捷選單'), ctx.text('右键对话文本一键触发复制、/btw 侧边对话或斜杠命令（按住 Shift 右键保留系统菜单）。', 'Right-click prose for Copy, /btw side chat, and slash actions (Shift+Right-Click for OS menu).'))
    ];
  }

  function workbenchRailRow(kit, ctx) {
    return ctx.toggle(
      'railHoverOutline',
      tr5(kit, ctx, '目录悬停过滤与快捷键', 'Rail hover outline & Alt+Up/Down', 'ホバー目次と Alt+上下ジャンプ', '目錄懸停過濾同快捷鍵'),
      ctx.text('悬停会话目录可关键词过滤全部提问，支持 Alt+方向键快速跳转轮次。', 'Enhance turn outline with hover prompt filter, step collapse, and Alt+Up/Down.')
    );
  }

  function composerGroup(kit, ctx) {
    const { h, R, toggle, UP, TP, Select, options, isFilteringAll, settingsSection, text } = ctx;
    const Preview = ensurePickedMediaPreview(ctx);
    const reading = workbenchReadingRows(kit, ctx);
    return h(R.Fragment, null,
      settingsSection(text('输入、粘贴与排版', 'Composer, paste & layout'), h(TP, null,
        toggle('compact', '紧凑排版', text('收紧聊天行高、段落留白与工具行间距。', 'Tighten chat line height and block spacing.')),
        h(UP, { label: text('长文本粘贴', 'Long paste'), description: text('长文本自动折叠为行内胶囊、附件或原样粘贴。', 'Collapse long text into inline chips, attachments, or paste as-is.'), 'data-testid': 'agy-setting-row-longPasteMode', rightElement: h(Select, { value: options.longPasteMode ?? 'chip', onChange: mode => { void ctx.env.change({ longPasteMode: mode }); }, label: text('长文本粘贴', 'Long paste'), testId: 'agy-long-paste-mode', items: [['chip', text('行内胶囊', 'Inline chip')], ['attachment', text('原生附件', 'Native attachment')], ['off', text('原样粘贴', 'Paste as-is')]] }) }),
        (options.longPasteMode !== 'off' || isFilteringAll) && h(UP, { label: text('长文本触发阈值', 'Long paste threshold'), description: text('达到该字符数或超过 20 行时触发折叠。', 'Triggers at this character count or above 20 lines.'), 'data-testid': 'agy-setting-row-longPasteThreshold', rightElement: h(Select, { value: options.longPasteThreshold, onChange: threshold => { void ctx.env.change({ longPasteThreshold: Number(threshold) }); }, label: text('长文本触发阈值', 'Long paste threshold'), testId: 'agy-long-paste-threshold', items: [[500, '500'], [1000, '1,000'], [2000, '2,000'], [4000, '4,000']] }) }),
        toggle('inlineImages', text('输入框行内图片胶囊', 'Inline image chips'), text('粘贴图片时插入编号胶囊，支持悬停预览与点击放大。', 'Insert numbered image chips at cursor with hover preview and lightbox.')),
        toggle('hdImagePaste', text('高清大图无损粘贴 (>1024px)', 'Lossless HD image paste (>1024px)'), text('单独粘贴长边超 1024px 大图时以原生文件引用无损插入。', 'Save solo pasted images >1024px (up to 20 MiB) intact as file mentions.'), text('原图在插件数据目录保留 14 天；图文混贴、小图、超 20 MiB 或 SSH 窗口自动回退原生粘贴流程。', 'Originals kept for 14 days; mixed paste, small/oversized images, or SSH windows use native paste.')),
        toggle('queueReorder', text('排队消息拖拽排序', 'Drag to reorder queued messages'), text('在「排队消息」卡片中拖动左侧抓手或按 Alt+上下键调整发送顺序。', 'Drag the left grip or press Alt+Up/Down in Queued Messages to reorder.'), text('通过将受影响队列尾部移出后按新顺序重新入队实现；若消息已发出或入队失败会自动还原并提示。', 'Re-queues affected tail items in new order and restores original order on conflict.')),
        toggle('goalBar', text('目标常驻栏与目标编辑', 'Persistent Goal bar & editor'), text('运行 /goal 时在输入框上方悬浮显示目标进度与完成清单。', 'Float an active /goal pill above the composer with inline checklist editor.')))),
      settingsSection(text('阅读与消息操作', 'Reading & message actions'), h(TP, null,
        reading[0], reading[1], reading[2],
        workbenchRailRow(kit, ctx),
        reading[3],
        bus.getService('workbench') && h(Preview),
        reading[4],
        toggle('responseBranch', text('分支会话功能', 'Conversation branching'), text('从任意历史回复处一键分叉出完整上下文的新会话。', 'Fork a new conversation with full history from any turn.')),
        toggle('messageEdit', text('消息编辑功能', 'Message editing'), text('在原消息位置直接修改已发送内容并重新生成。', 'Edit sent messages in place and regenerate.')),
        toggle('copySessionMarkdown', text('复制会话为 Markdown', 'Copy conversation as Markdown'), text('一键导出整段本机或 SSH 会话为完整 Markdown。', 'Copy full local or SSH transcripts as Markdown without truncation.')))));
  }

  function efficiencyGroup(kit, ctx) {
    const { h, R, toggle, UP, TP, Select, options, isFilteringAll, settingsSection, text } = ctx;
    return h(R.Fragment, null,
      settingsSection(text('会话树与右侧面板', 'Chat tree & right panels'), h(TP, null,
        toggle('conversationMove', text('拖拽跨项目移动会话', 'Drag conversations across projects'), text('按住侧栏会话即可跨项目拖动或移入独立会话区。', 'Drag conversations across projects or into Standalone Conversations.')),
        toggle('btwSubtree', text('侧边对话子会话树 (/btw)', 'Nested /btw side-chat tree'), text('将 /btw 侧边对话缩进挂载在主对话下方并同步标题。', 'Nest /btw side chats indented under their parent conversation.')),
        toggle('keepTurnOutline', text('始终显示会话目录', 'Always show conversation outline'), text('在多轮对话左侧常驻显示轮次跳转目录。', 'Keep the turn navigation rail visible in multi-turn chats.')),
        workbenchRailRow(kit, ctx),
        toggle('keepOverviewOpen', text('切换会话时保持概览', 'Keep Overview open when switching chats'), text('切换已有会话时保留右侧概览面板的展开状态。', 'Preserve right Overview panel state when switching existing chats.')),
        toggle('pinOverview', text('窄窗口固定概览面板', 'Pin Overview in narrow windows'), text('窄窗口下保持右侧概览面板固定展开不自动收起。', 'Keep right Overview docked open in narrow windows.')))),
      settingsSection(text('前缀保护、文档瘦身与 Agent 效率', 'Prefix lock, docs & agent efficiency'), h(TP, null,
        toggle('prefixLock', text('锁定首轮提示词前缀', 'Freeze Page-1 prompt prefix'), text('首轮锁定顶部系统提示词，后续动态变化追加在消息队尾以防缓存全失效。', 'Freeze Turn-1 system prompt and append dynamic changes at tail to protect cache.'), text('云端隐式缓存从第 1 个字起逐字比对；若勾选 /goal 清单或贴图改动了顶部系统提示词，整段几十万字缓存会瞬间作废重读。零额外 Token 开销。', 'Implicit cache matches strictly left-to-right from token 1; mutating top system prompt invalidates the entire cache.')),
        toggle('docCompact', text('超大文档无损转写与落盘索引', 'Lossless document compaction & index cards'), text('将拖入的 Word/Excel/PPT/大 PDF 转为本地 Markdown 索引卡防断流。', 'Convert large Office/PDF/CSV files locally into Markdown index cards.'), text('超出直出字数或含内嵌图片/大表时全量落盘原件、Markdown 与分表 CSV，零静默截断；小体积或扫描件 PDF 保留原生上传。', 'Oversized docs or sheets spill intact to local scratch with an index card.')),
        (options.docCompact !== false || isFilteringAll) && h(UP, { label: text('文档直出全文上限', 'Inline document full-text limit'), description: text('未超字数直接发送全文，超出则落盘发目录卡。', 'Send full Markdown inline up to this limit; larger files send an index card.'), 'data-testid': 'agy-setting-row-docCompactInlineChars', rightElement: h(Select, { value: options.docCompactInlineChars ?? 16000, onChange: limit => { void ctx.env.change({ docCompactInlineChars: Number(limit) }); }, label: text('文档直出全文上限', 'Inline document full-text limit'), testId: 'agy-doc-compact-inline-chars', items: [[8000, '8,000'], [16000, text('16,000（推荐）', '16,000 (recommended)')], [32000, '32,000']] }) }),
        toggle('stageUpdates', text('阶段汇报', 'Stage updates'), text('引导 Agent 在执行多步任务时简短同步关键进展。', 'Guide the agent to share concise progress updates during work.')),
        toggle('efficientIO', text('并行检索与读取', 'Parallel search & read'), text('引导 Agent 同轮合并搜索与文件读取，减少往返轮次。', 'Guide the agent to batch independent searches and file reads.')),
        toggle('pragmaticCoding', text('务实编码模式', 'Pragmatic coding mode'), text('引导 Agent 直奔根因做最小必要改动，不顺手重构无关代码。', 'Guide the agent to make surgical root-cause edits with focused checks.')),
        h(UP, { label: ctx.labelWithTip(text('自动压缩触发上限（实验性）', 'Auto-compaction target (Experimental)'), text('客户端默认约 786K 才自动触发压缩（Gemini 4 Neon 官方窗口为 512K）；调低至 256K / 500K / 512K 可提前浓缩超长会话以提速省额度，最终硬上限仍受服务端配额约束。', 'Native default is ~786K (Gemini 4 Neon is 512K); lower to 256K/500K/512K to compact long chats earlier. Server hard caps still apply.')), description: text('覆盖客户端自动触发压缩的上下文阈值。', 'Override client auto-compaction context threshold.'), 'data-testid': 'agy-setting-row-contextLimit', rightElement: h(Select, { value: options.contextLimit, onChange: limit => { void ctx.env.change({ contextLimit: Number(limit) }); }, label: text('自动压缩触发上限（实验性）', 'Auto-compaction target (Experimental)'), testId: 'agy-context-limit', items: [[0, text('默认', 'Default')], [256000, '256K'], [500000, '500K'], [524288, '512K (Neon)'], [1000000, '1M']] }) }),
        h(UP, { label: text('当前会话服务端回报上限', 'Reported server window cap'), description: text('最近一次请求由云端回报的上下文窗口上限。', 'Actual context window cap reported by server on latest request.'), 'data-testid': 'agy-setting-row-actualMaxTokens', rightElement: h('span', { className: 'tabular-nums' }, kit.n(ctx.env.state()?.contextWindow.maxTokens)) }))));
  }

  bus.registerSettingsGroup('chat-flow', {
    id: 'chat-flow-settings',
    order: 20,
    // Legacy drawer keys that used to open the chat-flow groups.
    aliases: { context: 'efficiency', workbench: 'composer' },
    groups: [
      { id: 'composer', label: ctx => ctx.text('输入与阅读', 'Input & Reading'), render: composerGroup },
      { id: 'efficiency', label: ctx => ctx.text('导航、缓存锁与效率', 'Nav, Cache & Efficiency'), render: efficiencyGroup }
    ]
  });

  // Archived chats used to live in the system tab; keep them there while the plugin is active.
  let archiveComponents = null;
  function getArchiveComponents(kit, ctx) {
    if (archiveComponents) return archiveComponents;
    const R = ctx.R;
    const h = ctx.h;
    const useState = R.useState || (init => [typeof init === 'function' ? init() : init, () => {}]);
    const useEffect = R.useEffect || (() => {});
    const env = ctx.env;
    const Select = ctx.Select;
    const Uy = ctx.Uy;
    const icon = kit.icon;
    const section = ctx.settingsSection;
    const card = kit.card;
    const text = ctx.text;
    const supported = name => name !== 'archive';
    const formatMb = value => {
      const val = Number(value);
      return Number.isFinite(val) && val > 0 ? `${val.toFixed(1)} MB` : '0.0 MB';
    };
    const bytesToMb = bytes => {
      const num = Number(bytes);
      return Number.isFinite(num) && num > 0 ? num / (1024 * 1024) : 0;
    };
    const local = (zh, en, ja, yue) => tr5(kit, ctx, zh, en, ja, yue);
    const resolveLanguage = () => {
      const lang = env?.options?.()?.language || 'zh-CN';
      return ['zh-CN', 'zh-TW', 'yue', 'en', 'ja', 'ko'].includes(lang) ? lang : 'zh-CN';
    };
    const lang = resolveLanguage();
    const formatArchivedTimestamp = (ms, language) => {
      if (!Number.isFinite(ms) || ms <= 0) return '-';
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return '-';
      const pad = n => String(n).padStart(2, '0');
      const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      if (language === 'en') return `${d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}, ${hhmm}`;
      if (language === 'ja') return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
      return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日，${hhmm}`;
    };

    function ArchivedChatsSection() {
      const [query, setQuery] = useState('');
      const [timeFilter, setTimeFilter] = useState('all');
      const [projectFilter, setProjectFilter] = useState('all');
      const [confirmBatch, setConfirmBatch] = useState(false);
      const [confirmRowId, setConfirmRowId] = useState('');
      const [busyText, setBusyText] = useState('');
      const [feedback, setFeedback] = useState(null);
      const [, setRev] = useState(0);

      useEffect(() => {
        const unsubs = [];
        if (typeof env?.subscribe === 'function') {
          const u = env.subscribe(() => setRev(v => v + 1));
          if (typeof u === 'function') unsubs.push(u);
        }
        const st = env?.adapter?.store?.();
        if (typeof st?.subscribe === 'function') {
          const u = st.subscribe(() => setRev(v => v + 1));
          if (typeof u === 'function') unsubs.push(u);
        }
        return () => { for (const u of unsubs) { try { u(); } catch {} } };
      }, []);

      const lang = resolveLanguage();
      const dir = env?.adapter?.conversationDirectory?.() || { byId: {} };
      const noProjectLabel = local('未关联项目', 'No project', 'プロジェクトなし', '未關聯項目');
      const untitledLabel = local('未命名对话', 'Untitled chat', '無題のチャット', '未命名對話');
      const allArchived = Object.values(dir.byId || {})
        .filter(rec => rec && rec.archived)
        .map(rec => {
          const cleanProjId = rec.projectId && rec.projectId !== 'outside-of-project' ? rec.projectId : '';
          const projLabel = String(rec.projectName || '').trim() || noProjectLabel;
          const projKey = cleanProjId || (rec.projectName ? `name:${rec.projectName}` : '__none__');
          return {
            id: rec.id,
            title: String(rec.title || '').trim() || untitledLabel,
            projectId: cleanProjId,
            projectKey: projKey,
            projectLabel: projLabel,
            updatedAtMs: Number(rec.updatedAtMs || 0)
          };
        })
        .sort((a, b) => (b.updatedAtMs - a.updatedAtMs) || a.id.localeCompare(b.id));

      const projectBucketsAll = new Map();
      for (const item of allArchived) {
        if (!projectBucketsAll.has(item.projectKey)) {
          projectBucketsAll.set(item.projectKey, { key: item.projectKey, label: item.projectLabel, count: 0, latestMs: item.updatedAtMs });
        }
        const b = projectBucketsAll.get(item.projectKey);
        b.count += 1;
        if (item.updatedAtMs > b.latestMs) b.latestMs = item.updatedAtMs;
      }
      const projectOptions = [
        ['all', local('所有项目', 'All projects', 'すべてのプロジェクト', '所有項目')],
        ...[...projectBucketsAll.values()]
          .sort((a, b) => (b.latestMs - a.latestMs) || a.label.localeCompare(b.label))
          .map(p => [p.key, `${p.label} (${p.count})`])
      ];
      const activeProjFilter = projectOptions.some(([k]) => k === projectFilter) ? projectFilter : 'all';

      const timeOptions = [
        ['all', local('全部聊天', 'All chats', 'すべてのチャット', '全部聊天')],
        ['7d', local('最近 7 天', 'Last 7 days', '過去 7 日間', '最近 7 日')],
        ['30d', local('最近 30 天', 'Last 30 days', '過去 30 日間', '最近 30 日')],
        ['older30d', local('30 天以前', 'Older than 30 days', '30 日以上前', '30 日以前')]
      ];

      const now = Date.now();
      const qLower = String(query || '').trim().toLowerCase();
      const filtered = allArchived.filter(item => {
        if (activeProjFilter !== 'all' && item.projectKey !== activeProjFilter) return false;
        if (timeFilter === '7d' && !(item.updatedAtMs > 0 && now - item.updatedAtMs <= 7 * 86400000)) return false;
        if (timeFilter === '30d' && !(item.updatedAtMs > 0 && now - item.updatedAtMs <= 30 * 86400000)) return false;
        if (timeFilter === 'older30d' && !(item.updatedAtMs > 0 && now - item.updatedAtMs > 30 * 86400000)) return false;
        if (qLower && !item.title.toLowerCase().includes(qLower) && !item.projectLabel.toLowerCase().includes(qLower) && !item.id.toLowerCase().includes(qLower)) {
          return false;
        }
        return true;
      });

      const groupMap = new Map();
      for (const item of filtered) {
        let g = groupMap.get(item.projectKey);
        if (!g) {
          g = { key: item.projectKey, label: item.projectLabel, latestMs: item.updatedAtMs, items: [] };
          groupMap.set(item.projectKey, g);
        }
        g.items.push(item);
        if (item.updatedAtMs > g.latestMs) g.latestMs = item.updatedAtMs;
      }
      const groups = [...groupMap.values()].sort((a, b) => (b.latestMs - a.latestMs) || a.label.localeCompare(b.label));

      const isFilteredSubset = Boolean(qLower || timeFilter !== 'all' || activeProjFilter !== 'all');
      const busy = Boolean(busyText);

      const handleRestore = async item => {
        if (busy || typeof env?.adapter?.unarchiveConversations !== 'function') return;
        setConfirmBatch(false);
        setConfirmRowId('');
        setFeedback(null);
        setBusyText(local('正在取消归档…', 'Restoring…', 'アーカイブ解除中…', '正在取消歸檔…'));
        try {
          await env.adapter.unarchiveConversations([item.id]);
          setRev(v => v + 1);
          setFeedback({
            tone: 'ok',
            text: local(`已取消归档「${item.title}」`, `Restored "${item.title}"`, `「${item.title}」を復元しました`, `已取消歸檔「${item.title}」`)
          });
        } catch (err) {
          setFeedback({
            tone: 'error',
            text: err?.message || local('取消归档失败', 'Failed to restore chat', '復元に失敗しました', '取消歸檔失敗')
          });
        } finally {
          setBusyText('');
        }
      };

      const handleDeleteSingle = async item => {
        if (busy || typeof env?.adapter?.deleteConversations !== 'function') return;
        setConfirmBatch(false);
        setConfirmRowId('');
        setFeedback(null);
        setBusyText(local('正在删除…', 'Deleting…', '削除中…', '正在刪除…'));
        try {
          await env.adapter.deleteConversations([item.id]);
          setRev(v => v + 1);
          setFeedback({
            tone: 'ok',
            text: local(`已永久删除「${item.title}」`, `Deleted "${item.title}"`, `「${item.title}」を完全削除しました`, `已永久刪除「${item.title}」`)
          });
        } catch (err) {
          setFeedback({
            tone: 'error',
            text: err?.message || local('删除对话失败', 'Failed to delete chat', '削除に失敗しました', '刪除對話失敗')
          });
        } finally {
          setBusyText('');
        }
      };

      const handleDeleteBatch = async () => {
        const ids = filtered.map(item => item.id);
        if (busy || !ids.length || typeof env?.adapter?.deleteConversations !== 'function') return;
        setConfirmBatch(false);
        setConfirmRowId('');
        setFeedback(null);
        setBusyText(local(`正在删除 0 / ${ids.length}…`, `Deleting 0 / ${ids.length}…`, `削除中 0 / ${ids.length}…`, `正在刪除 0 / ${ids.length}…`));
        try {
          const res = await env.adapter.deleteConversations(ids, {
            onProgress: ({ completed, total }) => {
              setBusyText(local(`正在删除 ${completed} / ${total}…`, `Deleting ${completed} / ${total}…`, `削除中 ${completed} / ${total}…`, `正在刪除 ${completed} / ${total}…`));
            }
          });
          setRev(v => v + 1);
          const count = res?.deletedCount ?? ids.length;
          const failCount = Array.isArray(res?.failed) ? res.failed.length : 0;
          setFeedback({
            tone: failCount > 0 ? 'error' : 'ok',
            text: failCount > 0
              ? local(`已删除 ${count} 条归档聊天，${failCount} 条删除失败`, `Deleted ${count} chats (${failCount} failed)`, `${count} 件を削除、${failCount} 件が失敗`, `已刪除 ${count} 條歸檔聊天，${failCount} 條刪除失敗`)
              : local(`已永久删除 ${count} 条归档聊天`, `Permanently deleted ${count} archived chats`, `${count} 件のアーカイブ済みチャットを完全削除しました`, `已永久刪除 ${count} 條歸檔聊天`)
          });
        } catch (err) {
          setFeedback({
            tone: 'error',
            text: err?.message || local('批量删除归档对话失败', 'Failed to delete archived chats', '一括削除に失敗しました', '批量刪除歸檔對話失敗')
          });
        } finally {
          setBusyText('');
        }
      };

      const batchDeleteLabel = filtered.length > 0
        ? (isFilteredSubset
          ? local(`一键删除筛选结果 (${filtered.length})`, `Delete filtered (${filtered.length})`, `絞り込み分を一括削除 (${filtered.length})`, `一鍵刪除篩選結果 (${filtered.length})`)
          : local(`一键删除全部 (${filtered.length})`, `Delete all (${filtered.length})`, `すべて削除 (${filtered.length})`, `一鍵刪除全部 (${filtered.length})`))
        : local('一键删除归档对话', 'Delete archived chats', 'アーカイブを一括削除', '一鍵刪除歸檔對話');

      return section(
        local('已归档的聊天', 'Archived chats', 'アーカイブされたチャット', '已歸檔的聊天'),
        h('div', { className: 'pt-card', 'data-testid': 'agy-archived-chats-card' },
          h('div', { className: 'pt-arch-head' },
            h('div', { className: 'pt-arch-sub' },
              local(
                '查找你归档过的对话，可随时取消归档恢复到原项目，或一键永久删除。',
                'Find chats you have archived, restore the ones you want to keep, or delete them permanently.',
                'アーカイブした会話を検索し、元のプロジェクトに復元するか完全に削除できます。',
                '查找你歸檔過嘅對話，可隨時取消歸檔恢復到原項目，或一鍵永久刪除。'
              )
            ),
            h('button', {
              type: 'button',
              className: 'pt-arch-btn pt-arch-btn-danger',
              disabled: busy || filtered.length === 0,
              'data-testid': 'agy-archived-delete-all-btn',
              onClick: () => {
                setConfirmRowId('');
                setConfirmBatch(prev => !prev);
              }
            }, busyText || batchDeleteLabel)
          ),
          h('div', { className: 'pt-arch-toolbar' },
            h('label', { className: 'pt-search' },
              icon && icon('search', 15),
              h('input', {
                type: 'search',
                value: query,
                placeholder: local('搜索已归档的聊天', 'Search archived chats', 'アーカイブされたチャットを検索', '搜尋已歸檔的聊天'),
                'aria-label': local('搜索已归档的聊天', 'Search archived chats', 'アーカイブされたチャットを検索', '搜尋已歸檔的聊天'),
                'data-testid': 'agy-archived-search-input',
                onChange: e => {
                  setQuery(e?.target?.value ?? '');
                  setConfirmBatch(false);
                }
              })
            ),
            Select && h(Select, {
              value: timeFilter,
              onChange: next => { setTimeFilter(next); setConfirmBatch(false); },
              label: local('时间范围', 'Time range', '期間', '時間範圍'),
              testId: 'agy-archived-time-select',
              items: timeOptions
            }),
            Select && h(Select, {
              value: activeProjFilter,
              onChange: next => { setProjectFilter(next); setConfirmBatch(false); },
              label: local('项目筛选', 'Project filter', 'プロジェクト', '項目篩選'),
              testId: 'agy-archived-project-select',
              items: projectOptions
            })
          ),
          confirmBatch && filtered.length > 0 && h('div', {
            className: 'pt-arch-confirm',
            role: 'alert',
            'data-testid': 'agy-archived-confirm-banner'
          },
            h('span', null,
              isFilteredSubset
                ? local(
                  `确定永久删除当前筛选出的 ${filtered.length} 条已归档聊天吗？此操作无法撤销。`,
                  `Permanently delete ${filtered.length} filtered archived chats? This cannot be undone.`,
                  `絞り込まれた ${filtered.length} 件のアーカイブ済みチャットを完全削除しますか？元に戻せません。`,
                  `確定永久刪除目前篩選出嘅 ${filtered.length} 條已歸檔聊天嗎？此操作無法撤銷。`
                )
                : local(
                  `确定永久删除全部 ${filtered.length} 条已归档聊天吗？此操作无法撤销。`,
                  `Permanently delete all ${filtered.length} archived chats? This cannot be undone.`,
                  `全 ${filtered.length} 件のアーカイブ済みチャットを完全削除しますか？元に戻せません。`,
                  `確定永久刪除全部 ${filtered.length} 條已歸檔聊天嗎？此操作無法撤銷。`
                )
            ),
            h('div', { className: 'pt-arch-actions' },
              h('button', {
                type: 'button',
                className: 'pt-arch-btn',
                disabled: busy,
                'data-testid': 'agy-archived-confirm-cancel',
                onClick: () => setConfirmBatch(false)
              }, local('取消', 'Cancel', 'キャンセル', '取消')),
              h('button', {
                type: 'button',
                className: 'pt-arch-btn pt-arch-btn-danger-solid',
                disabled: busy,
                'data-testid': 'agy-archived-confirm-ok',
                onClick: () => { void handleDeleteBatch(); }
              }, local('确认永久删除', 'Delete permanently', '完全削除する', '確認永久刪除'))
            )
          ),
          feedback && h('div', { style: { padding: '0 16px 12px' } },
            h('div', {
              className: 'pt-proxy-feedback',
              role: feedback.tone === 'error' ? 'alert' : 'status',
              'data-tone': feedback.tone,
              'data-testid': 'agy-archived-feedback'
            }, h('span', null, feedback.text))
          ),
          allArchived.length === 0
            ? h('div', { className: 'pt-arch-empty', 'data-testid': 'agy-archived-empty' },
              local('暂无已归档的聊天', 'No archived chats', 'アーカイブされたチャットはありません', '暫無已歸檔的聊天'))
            : filtered.length === 0
              ? h('div', { className: 'pt-arch-empty', 'data-testid': 'agy-archived-no-match' },
                local('未找到匹配的已归档聊天', 'No matching archived chats', '一致するアーカイブ済みチャットはありません', '未找到匹配的已歸檔聊天'))
              : h('div', { className: 'pt-arch-groups', 'data-testid': 'agy-archived-groups' },
                ...groups.map(group => h('div', {
                  key: group.key,
                  className: 'pt-arch-group',
                  'data-testid': 'agy-archived-group',
                  'data-project-key': group.key
                },
                  h('div', { className: 'pt-arch-group-head' },
                    h('span', { className: 'pt-arch-group-title' },
                      icon && icon('folder', 15),
                      h('span', null, group.label)
                    ),
                    h('span', { className: 'pt-muted tabular-nums' },
                      local(`${group.items.length} 个聊天`, `${group.items.length} chats`, `${group.items.length} 件のチャット`, `${group.items.length} 個聊天`))
                  ),
                  ...group.items.map(item => h('div', {
                    key: item.id,
                    className: 'pt-arch-row',
                    'data-testid': 'agy-archived-row',
                    'data-conversation-id': item.id
                  },
                    h('div', { className: 'pt-arch-main' },
                      h('button', {
                        type: 'button',
                        className: 'pt-arch-title',
                        title: item.title,
                        'data-testid': 'agy-archived-open-btn',
                        onClick: () => env?.jumpToSearchHit?.({ conversationId: item.id, projectId: item.projectId || '' })
                      }, item.title),
                      h('span', { className: 'pt-arch-time' }, formatArchivedTimestamp(item.updatedAtMs, lang))
                    ),
                    confirmRowId === item.id
                      ? h('div', { className: 'pt-arch-actions' },
                        h('button', {
                          type: 'button',
                          className: 'pt-arch-btn',
                          disabled: busy,
                          'data-testid': 'agy-archived-row-cancel',
                          onClick: () => setConfirmRowId('')
                        }, local('取消', 'Cancel', 'キャンセル', '取消')),
                        h('button', {
                          type: 'button',
                          className: 'pt-arch-btn pt-arch-btn-danger-solid',
                          disabled: busy,
                          'data-testid': 'agy-archived-row-confirm',
                          onClick: () => { void handleDeleteSingle(item); }
                        }, local('确认删除', 'Confirm delete', '削除を確定', '確認刪除'))
                      )
                      : h('div', { className: 'pt-arch-actions' },
                        h('button', {
                          type: 'button',
                          className: 'pt-arch-btn',
                          disabled: busy,
                          'data-testid': 'agy-archived-restore-btn',
                          onClick: () => { void handleRestore(item); }
                        }, local('取消归档', 'Unarchive', 'アーカイブ解除', '取消歸檔')),
                        h('button', {
                          type: 'button',
                          className: 'pt-arch-btn pt-arch-btn-danger',
                          disabled: busy,
                          'data-testid': 'agy-archived-delete-btn',
                          onClick: () => {
                            setConfirmBatch(false);
                            setConfirmRowId(item.id);
                          }
                        }, local('删除', 'Delete', '削除', '刪除'))
                      )
                  ))
                ))
              )
        )
      );
    }

    function BetaAndArchiveSection() {
      const [archiveBusy, setArchiveBusy] = useState(false);
      const [archiveInfo, setArchiveInfo] = useState(null);
      const [archiveError, setArchiveError] = useState('');

      const runArchiveAction = async method => {
        if (archiveBusy || typeof env?.request !== 'function') return;
        setArchiveBusy(true);
        setArchiveError('');
        try {
          const res = await env.request(method);
          setArchiveInfo({ action: method, ...(res || {}) });
        } catch (err) {
          setArchiveError(err?.message || local('归档操作失败', 'Archive action failed', 'アーカイブ処理に失敗しました', '歸檔操作失敗'));
        } finally {
          setArchiveBusy(false);
        }
      };

      const archiveCount = archiveInfo
        ? (archiveInfo.eligibleCount ?? archiveInfo.archivedCount ?? archiveInfo.restoredCount ?? archiveInfo.count ?? 0)
        : 0;
      const archiveMb = archiveInfo
        ? (archiveInfo.mbFreed ?? archiveInfo.totalMb ?? bytesToMb(archiveInfo.freedBytes ?? archiveInfo.totalBytes ?? 0))
        : 0;

      return h('div', { className: 'pt-stack', 'data-testid': 'agy-beta-archive-section' },
        h(ArchivedChatsSection),
        supported('archive') && card(
          local('历史子代理会话归档', 'Subagent conversation archive', '履歴サブエージェント会話アーカイブ', '歷史子代理會話歸檔'),
          h('div', { className: 'pt-prism-block', 'data-testid': 'agy-archive-card' },
            h('div', { className: 'pt-prism-row' },
              h('div', { className: 'pt-toolbar' },
                h(Uy, {
                  variant: 'secondary',
                  size: 'sm',
                  type: 'button',
                  disabled: archiveBusy,
                  'data-testid': 'agy-archive-scan-btn',
                  onClick: () => { void runArchiveAction('archive.scan'); }
                }, local('扫描体积', 'Scan size', '容量スキャン', '掃描體積')),
                h(Uy, {
                  variant: 'primary',
                  size: 'sm',
                  type: 'button',
                  disabled: archiveBusy,
                  'data-testid': 'agy-archive-run-btn',
                  onClick: () => { void runArchiveAction('archive.run'); }
                }, local('一键安全归档', 'Archive safely', '安全アーカイブ実行', '一鍵安全歸檔')),
                h(Uy, {
                  variant: 'secondary',
                  size: 'sm',
                  type: 'button',
                  disabled: archiveBusy,
                  'data-testid': 'agy-archive-restore-btn',
                  onClick: () => { void runArchiveAction('archive.restore'); }
                }, local('无损还原归档', 'Restore archive', 'アーカイブを復元', '無損還原歸檔'))
              )
            ),
            archiveInfo && h('div', {
              className: 'pt-proxy-feedback',
              role: 'status',
              'data-tone': 'ok',
              'data-testid': 'agy-archive-status'
            }, h('span', null,
              archiveInfo.action === 'archive.restore'
                ? local(
                  `已无损还原 ${archiveCount} 个会话，占用 ${formatMb(archiveMb)}`,
                  `Restored ${archiveCount} conversations (${formatMb(archiveMb)})`,
                  `${archiveCount} 件の会話を復元しました (${formatMb(archiveMb)})`,
                  `已無損還原 ${archiveCount} 個會話，佔用 ${formatMb(archiveMb)}`
                )
                : archiveInfo.action === 'archive.run'
                  ? local(
                    `已安全归档 ${archiveCount} 个会话，释放 ${formatMb(archiveMb)}`,
                    `Archived ${archiveCount} conversations, freed ${formatMb(archiveMb)}`,
                    `${archiveCount} 件をアーカイブし ${formatMb(archiveMb)} 解放しました`,
                    `已安全歸檔 ${archiveCount} 個會話，釋放 ${formatMb(archiveMb)}`
                  )
                  : local(
                    `可归档 ${archiveCount} 个子代理会话，约 ${formatMb(archiveMb)}`,
                    `Found ${archiveCount} archivable conversations (${formatMb(archiveMb)})`,
                    `${archiveCount} 件の対象会話が見つかりました (${formatMb(archiveMb)})`,
                    `可歸檔 ${archiveCount} 個子代理會話，約 ${formatMb(archiveMb)}`
                  )
            )),
            archiveError && h('div', { className: 'pt-proxy-feedback', role: 'alert', 'data-tone': 'error' }, archiveError)
          )
        )
      );
    }

    archiveComponents = { ArchivedChatsSection, BetaAndArchiveSection };
    return archiveComponents;
  }

  bus.onHook('settings.systemSections', 'chat-flow', (sections, { kit, settingsCtx } = {}) => {
    if (!kit || !settingsCtx) return sections;
    try {
      const C = getArchiveComponents(kit, settingsCtx);
      return [...(Array.isArray(sections) ? sections : []), C.BetaAndArchiveSection ? kit.h(C.BetaAndArchiveSection) : null].filter(Boolean);
    } catch (error) {
      console.error('[agy-max] chat-flow archive section failed', error);
      return sections;
    }
  });
})();
