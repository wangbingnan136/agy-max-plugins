(() => {
  const bus = globalThis.__agyModuleBus;
  const R = globalThis.React;
  if (!R || typeof R.createElement !== 'function') return;
  const h = R.createElement;

  // The Colab account and host names follow Antigravity's Hide name and email switch (core kit.privacy); older cores never hide.
  const hideIdentity = value => globalThis.__agyNativeAdapter?.kit?.privacy?.mask?.(value) ?? value;
  const hideHost = (text, host) => (text && host ? String(text).replaceAll(host, () => hideIdentity(host)) : text);
  const formatCu = value => Math.max(0, Math.round(Number(value) || 0)).toLocaleString();
  const formatBytes = bytes => {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1024 ** 4) return `${(n / (1024 ** 4)).toFixed(1)} TB`;
    if (n >= 1024 ** 3) return `${(n / (1024 ** 3)).toFixed(1)} GB`;
    if (n >= 1024 ** 2) return `${Math.round(n / (1024 ** 2))} MB`;
    return `${Math.round(n / 1024)} KB`;
  };
  const openExternal = url => { try { globalThis.window?.open?.(url, '_blank', 'noopener,noreferrer'); } catch {} };
  const copyText = (text, notify, title, message) => {
    void Promise.resolve(globalThis.navigator?.clipboard?.writeText?.(text))
      .then(() => notify?.({ title, message }))
      .catch(() => {});
  };
  const renderOverlay = node => {
    const body = globalThis.document?.body;
    const createPortal = globalThis.ReactDOM?.createPortal;
    return body && typeof createPortal === 'function' ? createPortal(node, body) : node;
  };
  const refreshListeners = new Set();
  const notifyColabRefresh = () => { for (const fn of [...refreshListeners]) { try { fn(); } catch {} } };

  // Two interlocking rings, drawn only from circles so it needs no path data of its own.
  const colabMark = (size = 14) => h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', className: 'agy-colab-mark', 'aria-hidden': true
  },
    h('circle', { cx: 8.5, cy: 12, r: 5, fill: 'none', stroke: '#f9ab00', strokeWidth: 3 }),
    h('circle', { cx: 15.5, cy: 12, r: 5, fill: 'none', stroke: '#e8710a', strokeWidth: 3 })
  );

  const COLAB_CSS = `
    .agy-colab-mark { display: inline-flex; flex: none; }
    .agy-colab-page { display: flex; flex-direction: column; gap: 14px; padding: 4px 2px 18px; color: var(--foreground); font-size: 12.5px; }
    .agy-colab-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .agy-colab-duo { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 8px; }
    .agy-colab-tri-card { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: color-mix(in srgb, var(--foreground) 3%, var(--background)); }
    .agy-colab-tri-kicker { font-size: 11px; color: var(--muted-foreground); display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .agy-colab-tri-val { font-size: 12.5px; font-weight: 600; word-break: break-all; }
    .agy-colab-banner { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: color-mix(in srgb, var(--foreground) 3%, var(--background)); }
    .agy-colab-cards { display: flex; flex-direction: column; gap: 10px; }
    .agy-colab-card { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--background); }
    .agy-colab-card-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .agy-colab-card-title { font-weight: 600; font-size: 13px; }
    .agy-colab-pill { font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted-foreground); }
    .agy-colab-pill[data-on] { color: #15803d; border-color: color-mix(in srgb, #16a34a 35%, transparent); background: color-mix(in srgb, #16a34a 10%, transparent); }
    .agy-colab-pill[data-warn] { color: #b4570a; border-color: color-mix(in srgb, #f59e0b 40%, transparent); background: color-mix(in srgb, #f59e0b 12%, transparent); }
    .agy-colab-pill[data-drive] { color: #0369a1; border-color: color-mix(in srgb, #0284c7 35%, transparent); background: color-mix(in srgb, #0284c7 10%, transparent); }
    .agy-colab-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-left: auto; }
    .agy-colab-btn { height: 27px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--border); background: transparent; color: var(--foreground); font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px; }
    .agy-colab-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--foreground) 6%, transparent); }
    .agy-colab-btn:disabled { opacity: 0.5; cursor: default; }
    .agy-colab-btn[data-primary] { background: #e8710a; border-color: #e8710a; color: #fff; font-weight: 500; }
    .agy-colab-btn[data-danger] { color: var(--error, #ef4444); border-color: color-mix(in srgb, var(--error, #ef4444) 40%, var(--border)); }
    .agy-colab-btn-xs { height: 22px; padding: 0 7px; font-size: 11px; }
    .agy-colab-sub { font-size: 11.5px; color: var(--muted-foreground); line-height: 1.45; }
    .agy-colab-err { font-size: 11.5px; color: var(--error, #ef4444); line-height: 1.45; white-space: pre-wrap; }
    .agy-colab-gw-box { display: flex; flex-direction: column; gap: 6px; padding: 9px 11px; border-radius: 8px; border: 1px solid color-mix(in srgb, #16a34a 30%, var(--border)); background: color-mix(in srgb, #16a34a 5%, var(--background)); }
    .agy-colab-gw-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .agy-colab-gw-label { font-size: 11px; color: var(--muted-foreground); min-width: 56px; flex: none; }
    .agy-colab-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; padding: 2px 7px; border-radius: 5px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); user-select: all; }
    .agy-colab-mask { position: fixed; inset: 0; z-index: 2147483000; background: rgba(0,0,0,0.34); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .agy-colab-modal { position: relative; z-index: 1; width: min(590px, 94vw); max-height: 88vh; overflow: auto; border-radius: 12px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); box-shadow: 0 20px 50px rgba(0,0,0,0.28); display: flex; flex-direction: column; }
    .agy-colab-modal-sm { width: min(390px, 92vw); padding: 16px; gap: 10px; }
    .agy-colab-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 14px 16px 10px; border-bottom: 1px solid var(--border); }
    .agy-colab-modal-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
    .agy-colab-modal-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 16px 14px; border-top: 1px solid var(--border); }
    .agy-colab-input { width: 100%; box-sizing: border-box; height: 30px; padding: 0 9px; border-radius: 6px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); font-size: 12px; }
    .agy-colab-gpus { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
    .agy-colab-modes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .agy-colab-gpu { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: var(--foreground); cursor: pointer; text-align: left; font-size: 11.5px; }
    .agy-colab-gpu[aria-checked="true"] { border-color: #e8710a; background: color-mix(in srgb, #f9ab00 12%, transparent); }
    .agy-colab-gpu:disabled { opacity: 0.55; cursor: default; }
    .agy-colab-check { display: flex; align-items: center; gap: 6px; font-size: 12px; flex-wrap: wrap; cursor: pointer; }
    .agy-colab-diag-item { display: flex; gap: 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); }
    .agy-colab-diag-ico { width: 18px; height: 18px; border-radius: 50%; flex: none; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; color: #fff; background: #16a34a; }
    .agy-colab-diag-ico[data-status="warn"] { background: #d97706; }
    .agy-colab-diag-ico[data-status="error"] { background: var(--error, #ef4444); }
    .agy-colab-note-box { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: color-mix(in srgb, var(--foreground) 3%, var(--background)); font-size: 11.5px; line-height: 1.5; color: var(--muted-foreground); }
  `;

  function ensureStyles(doc) {
    if (!doc?.head || doc.getElementById('agy-colab-plugin-style')) return null;
    const el = doc.createElement('style');
    el.id = 'agy-colab-plugin-style';
    el.textContent = COLAB_CSS;
    doc.head.appendChild(el);
    return el;
  }

  // Add / Edit Google Colab host dialog (generic SSH server console, optional Drive, fixed local port).
  function ColabDialog({ env, onClose, knownHosts = [], initialHost = '', initialStatus = null, initialDriveInfo = null, onStatusChange = null, onDriveInfoChange = null, onSaved = null, onStart = null }) {
    const uiText = env.uiText;
    const initialExisting = initialHost ? knownHosts.find(item => (item.host || item.alias) === initialHost) : null;
    const isRunningExisting = Boolean(initialExisting?.running);
    const isDriveLocked = Boolean(initialExisting?.running && initialExisting?.driveMounted);

    const [status, setStatus] = R.useState(initialStatus);
    const [driveInfo, setDriveInfo] = R.useState(initialDriveInfo);
    const [loginUrl, setLoginUrl] = R.useState('');
    const [code, setCode] = R.useState('');
    const [gpu, setGpu] = R.useState(initialExisting?.gpu || 'A100');
    const [highMem, setHighMem] = R.useState(initialExisting?.highMem === true);
    const [localPort, setLocalPort] = R.useState(initialExisting?.localPort ? String(initialExisting.localPort) : '');
    const [driveMode, setDriveMode] = R.useState(initialExisting?.driveMode || 'none');
    const [driveFolder, setDriveFolder] = R.useState(initialExisting?.driveFolder || '');
    const [rcloneRemote, setRcloneRemote] = R.useState(initialExisting?.rcloneRemote || '');
    const [autoStop, setAutoStop] = R.useState(initialExisting?.autoStop === true);
    const [savedKeyCount, setSavedKeyCount] = R.useState(Number(initialExisting?.savedKeyCount || 0));
    const [name, setName] = R.useState(initialHost || '');
    const [busy, setBusy] = R.useState('');
    const [refreshing, setRefreshing] = R.useState(false);
    const [scanningDrive, setScanningDrive] = R.useState(false);
    const [errMsg, setErrMsg] = R.useState('');

    const alias = name.trim() || `colab-${gpu.toLowerCase()}`;
    const signedIn = Boolean(status?.signedIn);

    const run = async (step, work) => {
      setBusy(step);
      setErrMsg('');
      try { await work(); } catch (err) { setErrMsg(err?.message || String(err)); } finally { setBusy(''); }
    };
    const check = async ({ force = false, silent = false } = {}) => {
      setRefreshing(true);
      if (!silent) setErrMsg('');
      try {
        const next = await env.request('colab.status', { includeEmail: true, ...(force ? { force: true } : {}) }, 40000);
        setStatus(next);
        onStatusChange?.(next);
      } catch (err) {
        if (!silent) setErrMsg(err?.message || String(err));
        setStatus(prev => prev || { supported: true, installed: true, signedIn: false });
      } finally {
        setRefreshing(false);
      }
    };
    const loadDrive = async () => {
      setScanningDrive(true);
      try {
        const res = await env.request('colab.driveInfo', { probeQuota: true }, 20000);
        setDriveInfo(res);
        onDriveInfoChange?.(res);
      } catch (err) {
        setDriveInfo({ supported: true, installed: false, remotes: [], error: String(err?.message || err || '') });
      } finally {
        setScanningDrive(false);
      }
    };
    R.useEffect(() => {
      void check({ force: false, silent: Boolean(initialStatus?.signedIn) });
      if (!initialDriveInfo) void loadDrive();
    }, []);

    const install = () => run('install', async () => {
      const res = await env.request('colab.installCli', {}, 600000);
      if (res?.needsUv) return;
      setStatus(res);
      onStatusChange?.(res);
    });
    const startLogin = () => run('login', async () => {
      const res = await env.request('colab.loginStart', {}, 45000);
      if (!res?.url) {
        setStatus(res);
        onStatusChange?.(res);
        return;
      }
      setLoginUrl(res.url);
      openExternal(res.url);
    });
    const switchAccount = () => run('login', async () => {
      await env.request('colab.logout', {}, 180000);
      const signedOut = { supported: true, installed: true, signedIn: false };
      setStatus(signedOut);
      onStatusChange?.(signedOut);
      const res = await env.request('colab.loginStart', {}, 45000);
      if (res?.url) {
        setLoginUrl(res.url);
        openExternal(res.url);
      }
    });
    const finishLogin = () => run('code', async () => {
      const next = await env.request('colab.loginFinish', { code }, 60000);
      setStatus(next);
      onStatusChange?.(next);
      setLoginUrl('');
      setCode('');
    });
    const clearKeys = () => run('clearKeys', async () => {
      await env.request('colab.clearAuthorizedKeys', { host: alias }, 15000);
      setSavedKeyCount(0);
      await onSaved?.();
      env.notify?.({ title: uiText('已清空保存的免密公钥', 'Cleared saved SSH public keys'), message: hideIdentity(alias) });
    });

    const selectedRemote = driveMode === 'rclone' ? rcloneRemote.trim() : '';
    const effectiveFolder = driveFolder.trim() || `agy-max/${alias}`;
    const driveChanged = Boolean(initialExisting && (
      driveMode !== (initialExisting.driveMode || 'none')
      || (driveMode !== 'none' && (selectedRemote !== (initialExisting.rcloneRemote || '') || effectiveFolder !== (initialExisting.driveFolder || `agy-max/${alias}`)))
    ));

    const submit = async startNow => {
      if (busy || !signedIn) return;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/.test(alias)) {
        return setErrMsg(uiText('名称只能用字母、数字、点、横线和下划线', 'Use letters, digits, dots, hyphens and underscores in the name'));
      }
      if (localPort.trim()) {
        const n = Number(localPort.trim());
        if (!Number.isInteger(n) || n < 1024 || n > 65535) {
          return setErrMsg(uiText('固定端口必须是 1024 到 65535 之间的整数', 'Port must be an integer between 1024 and 65535'));
        }
      }
      if (driveMode === 'rclone' && !selectedRemote) {
        return setErrMsg(uiText('请选择或填写本机 rclone 中的 Google Drive remote 名称，或切换其他存储方式。', 'Pick a local rclone Google Drive remote or choose another storage mode.'));
      }
      setBusy(startNow ? 'start' : 'save');
      setErrMsg('');
      try {
        const saved = await env.request('colab.save', {
          alias,
          gpu,
          highMem,
          ...(localPort.trim() ? { localPort: Number(localPort.trim()) } : {}),
          driveMode,
          driveFolder: effectiveFolder,
          rcloneRemote: selectedRemote,
          autoStop,
          allowChangeDrive: driveChanged
        }, 30000);
        await onSaved?.();
        onClose();
        if (startNow && typeof onStart === 'function') {
          void onStart(saved.alias, gpu, highMem);
        } else {
          env.notify?.({
            title: uiText(`已保存 Colab 主机 ${hideIdentity(saved.alias)}`, `Saved Colab host ${hideIdentity(saved.alias)}`),
            message: uiText(`固定入口：ssh -p ${saved.localPort} root@127.0.0.1`, `Fixed gateway: ssh -p ${saved.localPort} root@127.0.0.1`)
          });
        }
      } catch (err) {
        setErrMsg(err?.message || uiText('保存失败', 'Could not save the host'));
        setBusy('');
      }
    };

    const warn = (text, action) => h('div', { className: 'agy-colab-note-box', role: 'status', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } }, h('span', null, `⚠ ${text}`), action);
    const smallBtn = (label, onClick, testid, extraDisabled = false) => h('button', { type: 'button', className: 'agy-colab-btn', 'data-testid': testid, disabled: Boolean(busy) || extraDisabled, onClick }, label);

    let account;
    if (!status) account = h('span', { className: 'agy-colab-sub' }, uiText('正在检查 Colab 算力账号…', 'Checking Colab compute account…'));
    else if (status.supported === false) account = warn(uiText('Colab 网关暂只在 macOS 完成验证。', 'Colab gateway is currently validated on macOS.'));
    else if (!status.installed) {
      account = h(R.Fragment, null,
        warn(uiText('没有找到 Colab 命令行工具。', 'The Colab command-line tool is missing.'),
          status.uv
            ? smallBtn(busy === 'install' ? uiText('安装中…', 'Installing…') : uiText('一键安装', 'Install'), () => void install(), 'agy-colab-install')
            : smallBtn(refreshing ? uiText('检查中…', 'Checking…') : uiText('装好了，重新检查', 'Check again'), () => void check({ force: true }), undefined, refreshing)),
        status.uv
          ? h('span', { className: 'agy-colab-sub' }, uiText('会用 uv 装好 google-colab-cli，需要一两分钟。', 'Installs google-colab-cli with uv; takes a minute or two.'))
          : h('code', { className: 'agy-colab-code' }, 'uv tool install google-colab-cli'));
    } else if (signedIn) {
      account = h('div', { className: 'agy-colab-banner', 'data-testid': 'agy-colab-account' },
        colabMark(22),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('b', null, status.email ? uiText(`Colab 算力账号：${hideIdentity(status.email)}`, `Colab compute: ${hideIdentity(status.email)}`) : uiText('已登录 Colab 算力账号', 'Signed in to Colab')),
          h('div', { className: 'agy-colab-sub', style: { marginTop: 3 } }, uiText(
            `剩 ${formatCu(status.balance)} CU，当前消耗 ${Number(status.ratePerHour || 0).toFixed(2)} CU/小时`,
            `${formatCu(status.balance)} CU left, ${Number(status.ratePerHour || 0).toFixed(2)} CU/h`
          ))),
        smallBtn(uiText('切换账号', 'Switch'), () => void switchAccount(), 'agy-colab-switch-account'),
        smallBtn(refreshing ? uiText('刷新中…', 'Refreshing…') : uiText('刷新', 'Refresh'), () => void check({ force: true }), 'agy-colab-dialog-refresh', refreshing));
    } else if (loginUrl) {
      account = h(R.Fragment, null,
        h('span', { className: 'agy-colab-sub' }, uiText(
          '浏览器里选好要扣算力的 Google 账号并同意授权，把授权码粘贴到这里：',
          'Approve with the Google account holding your Colab compute units, then paste the code here:'
        )),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('input', {
            className: 'agy-colab-input',
            autoFocus: true,
            value: code,
            spellCheck: false,
            autoComplete: 'off',
            'aria-label': uiText('授权码', 'Authorization code'),
            'data-testid': 'agy-colab-code',
            placeholder: '4/0A…',
            onChange: ev => { setCode(ev.target.value); setErrMsg(''); },
            onKeyDown: ev => { if (ev.key === 'Enter') { ev.preventDefault(); if (code.trim()) void finishLogin(); } }
          }),
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', disabled: Boolean(busy) || !code.trim(), onClick: () => void finishLogin() },
            busy === 'code' ? uiText('验证中…', 'Checking…') : uiText('完成登录', 'Sign in'))),
        h('div', { style: { display: 'flex', gap: 6 } },
          smallBtn(uiText('重新打开授权页', 'Open page again'), () => openExternal(loginUrl)),
          smallBtn(uiText('复制链接', 'Copy link'), () => copyText(loginUrl, env.notify, uiText('已复制授权链接', 'Link copied'), uiText('可粘贴到任意浏览器打开', 'Paste into any browser')))));
    } else {
      account = warn(uiText('需要登录 Google 账号才能分配 Colab GPU。', 'Sign in with Google to allocate Colab GPUs.'),
        h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', 'data-testid': 'agy-colab-login', disabled: Boolean(busy), onClick: () => void startLogin() },
          busy === 'login' ? uiText('打开中…', 'Opening…') : uiText('用 Google 登录', 'Sign in with Google')));
    }

    const remotes = driveInfo?.remotes || [];
    const readyRemotes = remotes.filter(r => r.ready);
    const gpus = [
      ['T4', uiText('16 GB，入门调试', '16 GB, trying things'), 1],
      ['L4', uiText('24 GB，小模型', '24 GB, small models'), 2],
      ['A100', uiText('40 GB，正式训练', '40 GB, real training'), 3],
      ['H100', uiText('80 GB，最快', '80 GB, fastest'), 4]
    ];
    const option = (checked, onChange, label, hint, testid) => h('label', { className: 'agy-colab-check' },
      h('input', { type: 'checkbox', checked, 'data-testid': testid, onChange: ev => onChange(ev.target.checked) }),
      h('span', null, label),
      h('span', { className: 'agy-colab-sub' }, hint));

    const modalNode = h('div', {
      className: 'agy-colab-mask',
      'data-testid': 'agy-colab-dialog-mask',
      onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) onClose(); },
      onKeyDown: ev => { if (ev.key === 'Escape' && !busy) onClose(); }
    },
      h('form', {
        className: 'agy-colab-modal',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'agy-colab-dialog-title',
        'data-testid': 'agy-colab-dialog',
        onSubmit: ev => { ev.preventDefault(); void submit(Boolean(onStart && !isRunningExisting)); }
      },
        h('div', { className: 'agy-colab-modal-head' },
          h('div', null,
            h('h2', { id: 'agy-colab-dialog-title', style: { margin: 0, fontSize: 14 } },
              initialHost ? uiText(`编辑 Colab 主机：${hideIdentity(initialHost)}`, `Edit Colab host: ${hideIdentity(initialHost)}`) : uiText('新增 Google Colab GPU 主机', 'Add Google Colab GPU host')),
            h('p', { className: 'agy-colab-sub', style: { margin: '4px 0 0' } },
              uiText('开机后暴露标准 SSH（固定本地端口 + 临时密码 + 公钥免密），Antigravity、Codex、DioCode 和终端都能直接连。',
                'Exposes standard SSH (fixed local port, random password, auto-restored public keys) for Antigravity, Codex, DioCode, and terminals.'))
          ),
          h('button', { type: 'button', className: 'agy-colab-btn', style: { border: 0, fontSize: 16 }, 'aria-label': uiText('关闭', 'Close'), disabled: Boolean(busy), onClick: onClose }, '×')
        ),
        h('div', { className: 'agy-colab-modal-body' },
          // Step 1: Colab compute account
          h('div', null,
            h('div', { style: { fontWeight: 600, marginBottom: 6 } }, uiText('1. Colab 算力账号（出 GPU / 扣 CU）', '1. Colab compute account (GPU & CU)')),
            account),
          // Step 2: GPU, name, and fixed local port
          h('div', { style: signedIn ? { display: 'flex', flexDirection: 'column', gap: 8 } : { opacity: 0.5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontWeight: 600 } }, uiText('2. GPU 规格、名称与固定 SSH 端口', '2. GPU, name & fixed SSH port')),
            h('div', { className: 'agy-colab-gpus', role: 'radiogroup', 'aria-label': uiText('GPU 类型', 'GPU type') },
              gpus.map(([id, detail, cost]) => h('button', {
                key: id,
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu',
                'aria-checked': String(gpu === id),
                'data-testid': `agy-colab-gpu-${id}`,
                onClick: () => setGpu(id)
              },
                h('b', null, id),
                h('span', null, detail),
                h('span', { style: { color: '#e8710a', letterSpacing: 1 } }, `${uiText('耗额度', 'Cost')} ${'●'.repeat(cost)}${'○'.repeat(4 - cost)}`)
              ))),
            option(highMem, setHighMem, uiText('大内存机器（High-RAM）', 'High-RAM machine'), uiText('A100/H100 大内存常无货（HTTP 503），需要大内存时再开', 'A100/H100 High-RAM is often out of stock (HTTP 503)'), 'agy-colab-highmem'),
            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 160px', gap: 10 } },
              h('div', null,
                h('label', { htmlFor: 'agy-colab-name', style: { display: 'block', marginBottom: 3 } }, uiText('主机名称', 'Host name')),
                h('input', {
                  id: 'agy-colab-name',
                  className: 'agy-colab-input',
                  value: name,
                  disabled: Boolean(initialHost),
                  spellCheck: false,
                  autoComplete: 'off',
                  placeholder: alias,
                  onChange: ev => { setName(ev.target.value); setErrMsg(''); }
                })),
              h('div', null,
                h('label', { htmlFor: 'agy-colab-port', style: { display: 'block', marginBottom: 3 } }, uiText('固定本地端口', 'Fixed local port')),
                h('input', {
                  id: 'agy-colab-port',
                  className: 'agy-colab-input',
                  'data-testid': 'agy-colab-port',
                  value: localPort,
                  disabled: isRunningExisting,
                  spellCheck: false,
                  autoComplete: 'off',
                  placeholder: uiText('自动（24101 起）', 'Auto (24101+)'),
                  onChange: ev => { setLocalPort(ev.target.value.replace(/[^0-9]/g, '')); setErrMsg(''); }
                }))
            ),
            h('div', { className: 'agy-colab-sub' }, isRunningExisting
              ? uiText('运行中锁定固定端口，释放关机后可修改。', 'Fixed port is locked while running; stop the runtime to change it.')
              : uiText('换卡重开机后端口与主机指纹都保持不变，外部工具不用改配置也不会弹指纹冲突。', 'Port and SSH host key persist across GPU reboots so clients reconnect without host-key warnings.'))
          ),
          // Step 3: Optional Google Drive storage
          h('div', { style: signedIn ? { display: 'flex', flexDirection: 'column', gap: 8 } : { opacity: 0.5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
              h('span', { style: { fontWeight: 600 } }, uiText('3. Google Drive 存储（可选）', '3. Google Drive storage (optional)')),
              smallBtn(scanningDrive ? uiText('扫描中…', 'Scanning…') : uiText('扫描 rclone', 'Scan rclone'), () => void loadDrive(), undefined, scanningDrive)),
            isDriveLocked && h('div', { className: 'agy-colab-note-box', role: 'status', style: { color: '#b4570a' } },
              uiText('⚠ 这台机器已挂载 Drive，请先关机释放后再修改 Drive 配置。', '⚠ Drive is already mounted on this runtime; stop it first to change Drive settings.')),
            h('div', { className: 'agy-colab-modes', role: 'radiogroup', 'aria-label': uiText('Google Drive 挂载方式', 'Google Drive mount mode') },
              h('button', {
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu',
                'aria-checked': String(driveMode === 'none'),
                'data-testid': 'agy-colab-drive-mode-none',
                disabled: isDriveLocked,
                onClick: () => { setDriveMode('none'); setErrMsg(''); }
              },
                h('b', null, uiText('不挂载（默认）', 'None (default)')),
                h('span', { className: 'agy-colab-sub' }, uiText('秒开机拿 SSH，无浏览器授权弹窗；运行中可随时补挂', 'Fast boot without browser consent; mount anytime while running'))),
              h('button', {
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu',
                'aria-checked': String(driveMode === 'official'),
                'data-testid': 'agy-colab-drive-mode-official',
                disabled: isDriveLocked,
                onClick: () => { setDriveMode('official'); setErrMsg(''); }
              },
                h('b', null, uiText('Colab 官方 Drive', 'Official Drive')),
                h('span', { className: 'agy-colab-sub' }, uiText('挂当前 Colab 账号的 Drive；每次换机需在浏览器点允许', 'Mounts Colab account Drive with per-boot browser consent'))),
              h('button', {
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu',
                'aria-checked': String(driveMode === 'rclone'),
                'data-testid': 'agy-colab-drive-mode-rclone',
                disabled: isDriveLocked,
                onClick: () => {
                  setDriveMode('rclone');
                  if (!rcloneRemote && readyRemotes[0]) setRcloneRemote(readyRemotes[0].name);
                  setErrMsg('');
                }
              },
                h('b', null, uiText('独立 Drive（rclone）', 'Independent (rclone)')),
                h('span', { className: 'agy-colab-sub' }, uiText('可挂独立 Drive 账号且免点授权', 'Mount any separate Drive account without consent')),
                h('span', { className: 'agy-colab-pill', 'data-on': readyRemotes.length ? '' : undefined, style: { marginTop: 2 } },
                  readyRemotes.length ? uiText(`就绪 ${readyRemotes.length} 个`, `${readyRemotes.length} ready`) : uiText('需配 rclone', 'Needs rclone')))
            ),
            driveMode === 'rclone' && h('div', { className: 'agy-colab-note-box', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              remotes.length > 0 && h('div', null,
                h('label', { htmlFor: 'agy-colab-rclone-select', style: { display: 'block', marginBottom: 3, color: 'var(--foreground)' } },
                  uiText('选择本机 Google Drive remote', 'Select local Google Drive remote')),
                h('select', {
                  id: 'agy-colab-rclone-select',
                  className: 'agy-colab-input',
                  'data-testid': 'agy-colab-rclone-select',
                  disabled: isDriveLocked,
                  value: remotes.some(r => r.name === rcloneRemote) ? rcloneRemote : '',
                  onChange: ev => { setRcloneRemote(ev.target.value); setErrMsg(''); }
                },
                  h('option', { value: '' }, uiText('— 请选择 Drive remote —', '— Pick a Drive remote —')),
                  remotes.map(item => {
                    const free = item.quota?.free ? formatBytes(item.quota.free) : '';
                    const total = item.quota?.total ? formatBytes(item.quota.total) : '';
                    const q = free && total ? `，剩 ${free}/${total}` : '';
                    const st = item.ready ? uiText('已就绪', 'ready') : !item.customOauth ? uiText('缺自有 OAuth', 'needs custom OAuth') : uiText('未授权', 'unauthorized');
                    return h('option', { key: item.name, value: item.name }, `${item.name}（${st}${q}）`);
                  }))),
              h('div', null,
                h('label', { htmlFor: 'agy-colab-rclone', style: { display: 'block', marginBottom: 3, color: 'var(--foreground)' } },
                  uiText('或手动输入 rclone remote 名称（不带冒号）', 'Or enter rclone remote name (without colon)')),
                h('input', {
                  id: 'agy-colab-rclone',
                  className: 'agy-colab-input',
                  style: { maxWidth: 260 },
                  disabled: isDriveLocked,
                  value: rcloneRemote,
                  placeholder: 'gdrive',
                  autoComplete: 'off',
                  onChange: ev => { setRcloneRemote(ev.target.value); setErrMsg(''); }
                }))
            ),
            driveMode !== 'none' && h('div', null,
              h('label', { htmlFor: 'agy-colab-drive', style: { display: 'block', marginBottom: 3 } }, uiText('Drive 工作目录（挂载后自动链接为 ~/workspace）', 'Drive folder (linked to ~/workspace after mount)')),
              h('input', {
                id: 'agy-colab-drive',
                className: 'agy-colab-input',
                style: { maxWidth: 340 },
                value: driveFolder,
                disabled: isDriveLocked,
                spellCheck: false,
                autoComplete: 'off',
                placeholder: `agy-max/${alias}`,
                'data-testid': 'agy-colab-drive',
                onChange: ev => { setDriveFolder(ev.target.value); setErrMsg(''); }
              }),
              h('span', { className: 'agy-colab-sub' }, uiText('关机释放前会先确认 Drive 刷盘并卸载，避免数据丢失。', 'Drive is flushed and unmounted before shutdown to protect your data.'))
            )
          ),
          // Step 4: Auto-stop & saved public keys
          h('div', { style: signedIn ? { display: 'flex', flexDirection: 'column', gap: 8 } : { opacity: 0.5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontWeight: 600 } }, uiText('4. 自动释放与免密公钥', '4. Auto-stop & saved SSH keys')),
            option(autoStop, setAutoStop, uiText('空闲 30 分钟后自动释放', 'Release after 30 idle minutes'),
              uiText('所有 SSH 客户端（AGY / Codex / DioCode / 终端）均断开、无新增后台进程且 GPU 空闲满 30 分钟后自动关机；默认关闭。', 'Stops after 30 min with zero SSH clients, no background jobs, and idle GPU. Off by default.'),
              'agy-colab-auto-stop'),
            Boolean(initialHost) && h('div', { className: 'agy-colab-note-box', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
              h('span', null, savedKeyCount > 0
                ? uiText(`已自动记住 ${savedKeyCount} 把免密公钥（重开机时自动恢复到 /root/.ssh/authorized_keys）`, `${savedKeyCount} SSH public keys saved (auto-restored on every boot)`)
                : uiText('尚未记住免密公钥（任意客户端用密码装好公钥后会自动备份）', 'No SSH public keys saved yet (auto-backed up once a client installs its key)')),
              savedKeyCount > 0 && smallBtn(busy === 'clearKeys' ? uiText('清空中…', 'Clearing…') : isRunningExisting ? uiText('关机后可清空', 'Stop to clear keys') : uiText('清空已保存公钥', 'Clear keys'), () => void clearKeys(), 'agy-colab-clear-keys', isRunningExisting))
          ),
          errMsg && h('div', { role: 'alert', className: 'agy-colab-err' }, errMsg)
        ),
        h('div', { className: 'agy-colab-modal-foot' },
          h('button', { type: 'button', className: 'agy-colab-btn', disabled: Boolean(busy), onClick: onClose }, uiText('取消', 'Cancel')),
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-testid': 'agy-colab-save', disabled: Boolean(busy) || !signedIn, onClick: () => void submit(false) },
            busy === 'save' ? uiText('保存中…', 'Saving…') : uiText('只保存', 'Save')),
          onStart && !isRunningExisting && h('button', { type: 'submit', className: 'agy-colab-btn', 'data-primary': '', 'data-testid': 'agy-colab-start', disabled: Boolean(busy) || !signedIn },
            busy === 'start' ? uiText('保存中…', 'Saving…') : uiText('保存并开机', 'Save and start'))
        )
      )
    );
    return renderOverlay(modalNode);
  }

  function ColabBootCard({ env, info, onClose, onStart }) {
    const uiText = env.uiText;
    const [gpu, setGpu] = R.useState(info.gpu || 'T4');
    const [highMem, setHighMem] = R.useState(Boolean(info.highMem));
    const title = uiText(`开机 ${hideIdentity(info.host)}`, `Start ${hideIdentity(info.host)}`);
    const scarceHighMem = highMem && gpu !== 'L4';
    const altGpus = ['L4', 'T4'].filter(id => id !== gpu).join(' / ');
    const driveLabel = info.driveMode === 'none'
      ? uiText('不挂载 Drive（运行中可随时补挂）', 'No Drive (mount anytime while running)')
      : info.driveMode === 'rclone'
        ? uiText(`独立 Drive (rclone: ${info.rcloneRemote})`, `Independent Drive (rclone: ${info.rcloneRemote})`)
        : uiText('Colab 官方 Drive 挂载', 'Official Colab Drive mount');
    return renderOverlay(h('div', {
      className: 'agy-colab-mask',
      onMouseDown: ev => { if (ev.target === ev.currentTarget) onClose(); }
    },
      h('form', {
        className: 'agy-colab-modal agy-colab-modal-sm',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        'data-testid': 'agy-colab-boot-card',
        onSubmit: ev => { ev.preventDefault(); onStart(info.host, gpu, highMem); },
        onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('strong', null, title),
          h('button', { type: 'button', className: 'agy-colab-btn', style: { border: 0, height: 22, padding: '0 6px' }, 'aria-label': uiText('关闭', 'Close'), onClick: onClose }, '×')),
        h('select', { className: 'agy-colab-input', 'aria-label': 'GPU', autoFocus: true, value: gpu, onChange: ev => setGpu(ev.target.value) },
          ['T4', 'L4', 'A100', 'H100', 'G4'].map(id => h('option', { value: id, key: id }, id))),
        h('label', { className: 'agy-colab-check', style: { marginTop: 2 } },
          h('input', { type: 'checkbox', checked: highMem, 'data-testid': 'agy-colab-boot-highmem', onChange: ev => setHighMem(ev.target.checked) }),
          h('span', null, uiText('大内存机器（High-RAM）', 'High-RAM machine'))),
        scarceHighMem && h('div', { className: 'agy-colab-sub', style: { color: '#b4570a' } }, uiText(
          `${gpu} 大内存经常无货（HTTP 503），连不上时可取消勾选使用标准内存${altGpus ? `或改选 ${altGpus}` : ''}。`,
          `${gpu} High-RAM is frequently out of stock (HTTP 503); uncheck it${altGpus ? ` or try ${altGpus}` : ''} if it fails.`
        )),
        h('div', { className: 'agy-colab-sub' }, `${uiText('SSH 入口：', 'SSH gateway: ')}ssh -p ${info.localPort} root@127.0.0.1`),
        h('div', { className: 'agy-colab-sub' }, `${uiText('存储方式：', 'Storage: ')}${driveLabel}${info.driveMode !== 'none' && info.driveFolder ? ` (${hideHost(info.driveFolder, info.host)})` : ''}`),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 2 } },
          h('button', { className: 'agy-colab-btn', type: 'button', onClick: onClose }, uiText('取消', 'Cancel')),
          h('button', { className: 'agy-colab-btn', 'data-primary': '', type: 'submit' }, uiText('开机并启动 SSH 网关', 'Start SSH gateway')))
      )
    ));
  }

  // On-demand Drive mount modal for a running host that started without Drive.
  function ColabMountDriveModal({ env, item, driveInfo, onClose, onMount }) {
    const uiText = env.uiText;
    const readyRemotes = (driveInfo?.remotes || []).filter(r => r.ready);
    const [mode, setMode] = R.useState(item.rcloneRemote ? 'rclone' : (readyRemotes[0] ? 'rclone' : 'official'));
    const [rcloneRemote, setRcloneRemote] = R.useState(item.rcloneRemote || readyRemotes[0]?.name || '');
    const [driveFolder, setDriveFolder] = R.useState(item.driveFolder || `agy-max/${item.alias}`);
    const [errMsg, setErrMsg] = R.useState('');

    const submit = ev => {
      ev.preventDefault();
      if (mode === 'rclone' && !rcloneRemote.trim()) {
        setErrMsg(uiText('请填写或选择本机 rclone remote 名称', 'Select or enter a local rclone remote name'));
        return;
      }
      onMount(item.alias, { driveMode: mode, driveFolder: driveFolder.trim() || `agy-max/${item.alias}`, rcloneRemote: mode === 'rclone' ? rcloneRemote.trim() : '' });
    };

    return renderOverlay(h('div', {
      className: 'agy-colab-mask',
      onMouseDown: ev => { if (ev.target === ev.currentTarget) onClose(); }
    },
      h('form', {
        className: 'agy-colab-modal agy-colab-modal-sm',
        role: 'dialog',
        'aria-modal': 'true',
        'data-testid': 'agy-colab-mount-modal',
        onSubmit: submit,
        onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('strong', null, uiText(`挂载 Google Drive：${hideIdentity(item.alias)}`, `Mount Drive: ${hideIdentity(item.alias)}`)),
          h('button', { type: 'button', className: 'agy-colab-btn', style: { border: 0, height: 22, padding: '0 6px' }, onClick: onClose }, '×')),
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 } },
          h('button', { type: 'button', className: 'agy-colab-gpu', 'aria-checked': String(mode === 'official'), onClick: () => setMode('official') },
            h('b', null, uiText('官方 Drive', 'Official Drive')),
            h('span', { className: 'agy-colab-sub' }, uiText('需浏览器点允许', 'Browser consent'))),
          h('button', { type: 'button', className: 'agy-colab-gpu', 'aria-checked': String(mode === 'rclone'), onClick: () => setMode('rclone') },
            h('b', null, uiText('独立 rclone', 'rclone Drive')),
            h('span', { className: 'agy-colab-sub' }, readyRemotes.length ? uiText(`就绪 ${readyRemotes.length} 个`, `${readyRemotes.length} ready`) : uiText('手动填 remote', 'Enter remote')))),
        mode === 'rclone' && h('div', null,
          h('label', { style: { display: 'block', marginBottom: 3 } }, uiText('rclone remote 名称', 'rclone remote name')),
          readyRemotes.length > 0
            ? h('select', { className: 'agy-colab-input', value: rcloneRemote, onChange: ev => setRcloneRemote(ev.target.value) },
                readyRemotes.map(r => h('option', { key: r.name, value: r.name }, r.name)))
            : h('input', { className: 'agy-colab-input', value: rcloneRemote, placeholder: 'gdrive', onChange: ev => setRcloneRemote(ev.target.value) })),
        h('div', null,
          h('label', { style: { display: 'block', marginBottom: 3 } }, uiText('Drive 目录（链接至 ~/workspace）', 'Drive folder (linked to ~/workspace)')),
          h('input', { className: 'agy-colab-input', value: driveFolder, onChange: ev => setDriveFolder(ev.target.value) })),
        errMsg && h('div', { className: 'agy-colab-err', role: 'alert' }, errMsg),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6 } },
          h('button', { type: 'button', className: 'agy-colab-btn', onClick: onClose }, uiText('取消', 'Cancel')),
          h('button', { type: 'submit', className: 'agy-colab-btn', 'data-primary': '' }, uiText('立即挂载', 'Mount now')))
      )
    ));
  }

  function ColabDriveCard({ env, info, onClose, onContinue }) {
    const uiText = env.uiText;
    return renderOverlay(h('div', { className: 'agy-colab-mask' },
      h('div', {
        className: 'agy-colab-modal agy-colab-modal-sm',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': uiText('连接 Google Drive', 'Connect Google Drive'),
        'data-testid': 'agy-colab-drive-card',
        onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
      },
        h('strong', { style: { fontSize: 13 } }, uiText('这台 Colab 机器正在等待 Google Drive 授权', 'Approve Google Drive access for this runtime')),
        h('div', { className: 'agy-colab-sub' }, uiText(
          'SSH 网关已经就绪，可先直接使用；在浏览器里允许 Google Drive 访问后，回到这里点「已允许，继续」即可完成挂载。点「稍后」不会关机。',
          'The SSH gateway is already ready. Approve Google Drive access in the browser, then click "Allowed, continue" to finish mounting.'
        )),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', className: 'agy-colab-btn', onClick: () => { if (info.url) openExternal(info.url); } }, uiText('再打开授权页', 'Open page again')),
          h('button', { type: 'button', className: 'agy-colab-btn', onClick: onClose }, uiText('稍后', 'Later')),
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', autoFocus: true, onClick: () => onContinue(info.host) }, uiText('已允许，继续', 'Allowed, continue'))
        )
      )
    ));
  }

  function ColabDiagnoseDialog({ env, host, onClose, onRefresh }) {
    const uiText = env.uiText;
    const [report, setReport] = R.useState(null);
    const [loading, setLoading] = R.useState(true);
    const [busy, setBusy] = R.useState('');
    const [errMsg, setErrMsg] = R.useState('');
    const load = async () => {
      setLoading(true);
      setErrMsg('');
      try { setReport(await env.request('colab.diagnose', { host }, 300000)); }
      catch (err) { setErrMsg(err?.message || String(err)); }
      finally { setLoading(false); }
    };
    R.useEffect(() => { void load(); }, [host]);
    const clearLock = async () => {
      setBusy('clearColabLock');
      setErrMsg('');
      try {
        await env.request('colab.clearPending', { host }, 180000);
        await onRefresh?.();
        await load();
      } catch (err) {
        setErrMsg(err?.message || String(err));
      } finally {
        setBusy('');
      }
    };
    const ico = s => (s === 'ok' ? '✓' : s === 'warn' ? '!' : '✕');
    return renderOverlay(h('div', {
      className: 'agy-colab-mask',
      'data-testid': 'agy-colab-diagnose-dialog',
      onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) onClose(); },
      onKeyDown: ev => { if (ev.key === 'Escape' && !busy) onClose(); }
    },
      h('div', { className: 'agy-colab-modal', role: 'dialog', 'aria-modal': 'true' },
        h('div', { className: 'agy-colab-modal-head' },
          h('div', null,
            h('strong', { style: { fontSize: 14 } }, uiText(`${hideIdentity(host)} 一键体检`, `Diagnose ${hideIdentity(host)}`)),
            h('div', { className: 'agy-colab-sub' }, loading ? uiText('只读体检中，不会自动开机扣费…', 'Running read-only checks…') : hideHost(report?.summary, host) || '')),
          h('button', { type: 'button', className: 'agy-colab-btn', style: { border: 0 }, disabled: Boolean(busy), onClick: onClose }, '×')),
        h('div', { className: 'agy-colab-modal-body' },
          errMsg && h('div', { className: 'agy-colab-err', role: 'alert' }, hideHost(errMsg, host)),
          !loading && (report?.items || []).map(item => h('div', { key: item.id, className: 'agy-colab-diag-item' },
            h('span', { className: 'agy-colab-diag-ico', 'data-status': item.status }, ico(item.status)),
            h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8 } },
                h('b', null, item.label), h('span', null, hideHost(item.value, host))),
              item.detail && h('div', { className: 'agy-colab-sub' }, hideHost(item.detail, host)),
              item.fix && h('div', { className: 'agy-colab-sub', style: { color: 'var(--foreground)' } },
                `${uiText('建议：', 'Fix: ')}${hideHost(item.fix, host)} `,
                item.copyText && h('button', {
                  type: 'button', className: 'agy-colab-btn agy-colab-btn-xs',
                  onClick: () => copyText(item.copyText, env.notify, uiText('已复制规则', 'Copied'), item.copyText)
                }, uiText('复制规则', 'Copy rule'))))))
        ),
        h('div', { className: 'agy-colab-modal-foot' },
          report?.actions?.includes('clearColabLock') && h('button', {
            type: 'button', className: 'agy-colab-btn', 'data-testid': 'agy-diag-clear-colab-lock',
            disabled: loading || Boolean(busy), onClick: () => void clearLock()
          }, busy ? uiText('核对解锁中…', 'Unlocking…') : uiText('核对并解除开机锁', 'Verify & unlock')),
          h('button', { type: 'button', className: 'agy-colab-btn', disabled: loading || Boolean(busy), onClick: () => void load() }, uiText('重新体检', 'Re-run')),
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', disabled: Boolean(busy), onClick: onClose }, uiText('完成', 'Done'))
        )
      )
    ));
  }

  // Dedicated standalone "Colab GPU" SSH Gateway console tab.
  function ColabTabPage({ kit }) {
    const uiText = kit.uiText || kit.text || (zh => zh);
    const request = kit.env?.request || kit.request;
    const notify = kit.env?.notify || kit.notify;
    const env = { request, notify, uiText };
    const [list, setList] = R.useState(null);
    const [status, setStatus] = R.useState(null);
    const [driveInfo, setDriveInfo] = R.useState(null);
    const [busyHost, setBusyHost] = R.useState('');
    const [errMsg, setErrMsg] = R.useState('');
    const [dialogHost, setDialogHost] = R.useState(null); // null | '' (new) | alias (edit)
    const [bootTarget, setBootTarget] = R.useState(null);
    const [mountTarget, setMountTarget] = R.useState(null);
    const [driveCard, setDriveCard] = R.useState(null);
    const [diagHost, setDiagHost] = R.useState('');
    const [deleteTarget, setDeleteTarget] = R.useState(null);
    const [revealedPwd, setRevealedPwd] = R.useState({});

    const loadAll = async ({ force = false } = {}) => {
      try {
        const res = await request('colab.list', { includePassword: true }, 15000);
        setList(res);
      } catch (err) {
        setErrMsg(err?.message || String(err));
      }
      void request('colab.status', { includeEmail: true, ...(force ? { force: true } : {}) }, 30000).then(st => setStatus(st)).catch(() => {});
      void request('colab.driveInfo', { probeQuota: true }, 20000).then(d => setDriveInfo(d)).catch(() => {});
    };
    R.useEffect(() => {
      ensureStyles(globalThis.document);
      void loadAll();
      const fn = () => { void loadAll(); };
      refreshListeners.add(fn);
      return () => refreshListeners.delete(fn);
    }, []);

    const startHost = async (host, gpu, highMem) => {
      setBootTarget(null);
      setBusyHost(host);
      setErrMsg('');
      try {
        const res = await request('colab.start', { host, ...(gpu ? { gpu } : {}), ...(typeof highMem === 'boolean' ? { highMem } : {}) }, 960000);
        if (!res?.ok) throw Error(res?.message || uiText('启动失败', 'Start failed'));
        if (res?.needsDriveConsent) {
          openExternal(res.needsDriveConsent);
          setDriveCard({ host, url: res.needsDriveConsent });
        } else {
          notify?.({
            title: uiText(`${hideIdentity(host)} SSH 网关已就绪`, `${hideIdentity(host)} SSH gateway ready`),
            message: res.gateway?.command || ''
          });
        }
        await loadAll();
      } catch (err) {
        const msg = err?.message || String(err);
        setErrMsg(hideHost(`${host}: ${msg}`, host));
        notify?.({ title: uiText(`启动 ${hideIdentity(host)} 失败`, `Couldn't start ${hideIdentity(host)}`), message: hideHost(msg.split('\n')[0], host).slice(0, 160) });
        await loadAll();
      } finally {
        setBusyHost('');
      }
    };

    const resetPassword = async host => {
      setBusyHost(host);
      setErrMsg('');
      try {
        const res = await request('colab.resetPassword', { host }, 120000);
        if (!res?.ok) throw Error(uiText('重置密码失败', 'Could not reset password'));
        notify?.({ title: uiText(`已重置 ${hideIdentity(host)} 临时密码`, `Password reset for ${hideIdentity(host)}`), message: uiText('已装公钥的客户端继续免密，不受影响', 'Existing SSH key clients stay connected') });
        await loadAll();
      } catch (err) {
        setErrMsg(hideHost(`${host}: ${err?.message || String(err)}`, host));
      } finally {
        setBusyHost('');
      }
    };

    const mountDriveNow = async (host, opts) => {
      setMountTarget(null);
      setBusyHost(host);
      setErrMsg('');
      try {
        const res = await request('colab.mountDrive', { host, ...opts }, 200000);
        if (res?.needsConsent) {
          openExternal(res.needsConsent);
          setDriveCard({ host, url: res.needsConsent });
        } else if (res?.mounted) {
          notify?.({ title: uiText(`${hideIdentity(host)} 已挂载 Google Drive`, `Drive mounted on ${hideIdentity(host)}`), message: uiText('已链接到远端 ~/workspace', 'Linked to ~/workspace') });
        } else {
          throw Error(res?.failed || uiText('挂载 Drive 失败', 'Drive mount failed'));
        }
        await loadAll();
      } catch (err) {
        setErrMsg(hideHost(`${host}: ${err?.message || String(err)}`, host));
      } finally {
        setBusyHost('');
      }
    };

    const continueMount = async host => {
      setDriveCard(null);
      setBusyHost(host);
      try {
        const res = await request('colab.mountContinue', { host }, 200000);
        if (res?.needsConsent) { openExternal(res.needsConsent); setDriveCard({ host, url: res.needsConsent }); return; }
        if (res?.mounted) {
          notify?.({ title: uiText(`${hideIdentity(host)} 已挂载 Google Drive`, `Drive mounted on ${hideIdentity(host)}`), message: uiText('已链接到远端 ~/workspace', 'Linked to ~/workspace') });
          await loadAll();
          return;
        }
        throw Error(res?.failed || uiText('挂载 Drive 未完成', 'Drive mount did not finish'));
      } catch (err) {
        setErrMsg(hideHost(`${host}: ${err?.message || String(err)}`, host));
      } finally {
        setBusyHost('');
      }
    };

    const stopHost = async host => {
      setBusyHost(host);
      setErrMsg('');
      try {
        const result = await request('colab.stop', { host }, 600000);
        if (!result?.ok) throw Error(uiText('未确认关机结果', 'Shutdown not confirmed'));
        setRevealedPwd(prev => { const next = { ...prev }; delete next[host]; return next; });
        notify?.({
          title: uiText(`已释放 ${hideIdentity(host)}`, `Released ${hideIdentity(host)}`),
          message: result.driveFlushed ? uiText('Drive 已刷盘卸载并关机', 'Drive flushed and runtime stopped') : uiText('运行时已释放并关闭本地转发', 'Runtime stopped and local forward closed')
        });
        await loadAll();
      } catch (err) {
        setErrMsg(hideHost(`${host}: ${err?.message || String(err)}`, host));
      } finally {
        setBusyHost('');
      }
    };

    const clearLock = async host => {
      setBusyHost(host);
      setErrMsg('');
      try {
        await request('colab.clearPending', { host }, 180000);
        notify?.({ title: uiText(`已解除 ${hideIdentity(host)} 锁定`, `Unlocked ${hideIdentity(host)}`), message: uiText('云端确认 0 台新增机器', 'Verified no untracked runtime') });
        await loadAll();
      } catch (err) {
        setErrMsg(hideHost(`${host}: ${err?.message || String(err)}`, host));
      } finally {
        setBusyHost('');
      }
    };

    const deleteHost = async host => {
      setDeleteTarget(null);
      setBusyHost(host);
      setErrMsg('');
      try {
        const res = await request('colab.delete', { host }, 180000);
        if (!res?.ok) throw Error(uiText('删除未完成', 'Delete did not finish'));
        setRevealedPwd(prev => { const next = { ...prev }; delete next[host]; return next; });
        notify?.({
          title: uiText(`已删除 Colab 主机 ${hideIdentity(host)}`, `Deleted Colab host ${hideIdentity(host)}`),
          message: uiText('仅清除本机配置，Google Drive 文件未受影响', 'Local config removed; Google Drive files untouched')
        });
        await loadAll();
      } catch (err) {
        setErrMsg(hideHost(`${host}: ${err?.message || String(err)}`, host));
      } finally {
        setBusyHost('');
      }
    };

    const hosts = list?.hosts || [];
    const usage = status?.signedIn ? status : list?.usage;
    const dialogSeedStatus = status || (usage && Number.isFinite(usage.balance)
      ? { supported: list?.supported !== false, installed: true, signedIn: true, ...usage }
      : null);
    const readyRemotes = (driveInfo?.remotes || []).filter(r => r.ready);
    const firstRemote = readyRemotes[0];
    const remoteQuota = firstRemote?.quota?.free ? uiText(`剩 ${formatBytes(firstRemote.quota.free)}`, `${formatBytes(firstRemote.quota.free)} free`) : '';

    return h('div', { className: 'agy-colab-page', 'data-testid': 'agy-colab-tab-page' },
      h('div', { className: 'agy-colab-head' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          colabMark(20),
          h('strong', { style: { fontSize: 15 } }, 'Google Colab GPU')),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-testid': 'agy-colab-refresh', onClick: () => { setErrMsg(''); void loadAll({ force: true }); } }, uiText('刷新', 'Refresh')),
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', 'data-testid': 'agy-colab-tab-add', onClick: () => setDialogHost('') }, uiText('+ 新增 Colab 主机', '+ Add Colab host'))
        )
      ),
      // 2-card overview: Compute Account + Generic SSH Gateway & Optional Drive
      h('div', { className: 'agy-colab-duo', 'data-testid': 'agy-colab-overview' },
        h('div', { className: 'agy-colab-tri-card' },
          h('div', { className: 'agy-colab-tri-kicker' },
            h('span', null, uiText('① Colab 算力账号', '① Colab compute')),
            h('button', { type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-testid': 'agy-colab-account-manage', onClick: () => setDialogHost('') },
              usage && Number.isFinite(usage.balance) ? uiText('管理 / 切换', 'Switch') : uiText('登录', 'Sign in'))),
          h('div', { className: 'agy-colab-tri-val' },
            status?.supported === false ? uiText('暂仅支持 macOS', 'macOS only')
              : usage && Number.isFinite(usage.balance)
                ? (hideIdentity(usage.email) || uiText('已登录 Colab', 'Signed in'))
                : status && !status.signedIn ? uiText('未登录', 'Not signed in') : uiText('检查中…', 'Checking…')),
          h('div', { className: 'agy-colab-sub' },
            usage && Number.isFinite(usage.balance)
              ? uiText(`余 ${formatCu(usage.balance)} CU，当前 ${Number(usage.ratePerHour || 0).toFixed(2)} CU/小时`, `${formatCu(usage.balance)} CU left, ${Number(usage.ratePerHour || 0).toFixed(2)} CU/h`)
              : uiText('负责分配云端 GPU 与计算单元', 'Allocates cloud GPUs & bills CU'))),
        h('div', { className: 'agy-colab-tri-card' },
          h('div', { className: 'agy-colab-tri-kicker' },
            h('span', null, uiText('② 通用 SSH 网关与可选 Drive', '② Generic SSH gateway & Drive')),
            h('span', { className: 'agy-colab-pill', 'data-on': '' }, uiText('任意客户端通用', 'Any SSH client'))),
          h('div', { className: 'agy-colab-tri-val' },
            firstRemote
              ? uiText(`固定本地端口，rclone 就绪（${firstRemote.name}${remoteQuota ? `，${remoteQuota}` : ''}）`, `Fixed local port, rclone ready (${firstRemote.name})`)
              : uiText('固定本地端口 + 临时密码 + 自动恢复公钥', 'Fixed local port, random password & key restore')),
          h('div', { className: 'agy-colab-sub' }, uiText(
            '开机后复制 SSH 命令和密码，即可在 Antigravity「服务器」、Codex、DioCode 或终端直连；Drive 可选且支持中途补挂。',
            'Copy the SSH command and password into Antigravity Servers, Codex, DioCode, or any terminal; Google Drive is optional.'
          )))
      ),
      errMsg && h('div', { className: 'agy-colab-err', role: 'alert' }, errMsg),
      hosts.length === 0
        ? h('div', { className: 'agy-colab-sub', style: { padding: '12px 4px' } }, uiText('还没有保存 Colab 主机，点击右上角「+ 新增 Colab 主机」添加一台。', 'No Colab hosts yet. Click "+ Add Colab host" to create one.'))
        : h('div', { className: 'agy-colab-cards' }, hosts.map(item => {
          const busy = Boolean(busyHost) || item.starting;
          const isThisBusy = busyHost === item.alias || item.starting;
          const gw = item.gateway || { host: '127.0.0.1', port: item.localPort, command: `ssh -p ${item.localPort} root@127.0.0.1`, connected: false };
          const pwd = gw.password || '';
          const showPwd = Boolean(pwd && revealedPwd[item.alias] === pwd);
          const progressText = list?.progress?.host === item.alias ? (list.progress.detail || uiText('启动中…', 'Starting…')) : '';
          const driveBadge = item.driveMounted
            ? uiText('Drive 已挂载', 'Drive mounted')
            : item.driveMode === 'none'
              ? uiText('无 Drive（临时盘）', 'No Drive')
              : item.driveMode === 'rclone'
                ? uiText(`独立 Drive: ${item.rcloneRemote}`, `Drive: ${item.rcloneRemote}`)
                : uiText('官方 Drive', 'Official Drive');

          const lockActive = Boolean(item.allocationPending) && (
            typeof item.allocationLockActive === 'boolean'
              ? item.allocationLockActive
              : (!Number.isFinite(item.allocationPending.at) || Date.now() - item.allocationPending.at < 300000)
          );
          const cardError = item.lastError?.message || item.allocationPending?.reason || '';

          return h('div', { key: item.alias, className: 'agy-colab-card', 'data-testid': 'agy-colab-tab-row', 'data-host': item.alias },
            h('div', { className: 'agy-colab-card-head' },
              colabMark(15),
              h('span', { className: 'agy-colab-card-title' }, hideIdentity(item.alias)),
              h('span', { className: 'agy-colab-pill' }, `${item.activeGpu || item.gpu}${item.highMem ? uiText(' / 大内存', ' / High-RAM') : ''}`),
              h('span', { className: 'agy-colab-pill', 'data-on': item.running ? '' : undefined },
                isThisBusy ? (progressText || uiText('处理中…', 'Working…')) : item.uncertain ? uiText('待核对', 'Unconfirmed') : item.running ? uiText('运行中', 'Running') : uiText('未开机', 'Stopped')),
              h('span', { className: 'agy-colab-pill' }, `127.0.0.1:${gw.port}`),
              h('span', { className: 'agy-colab-pill', 'data-on': item.driveMounted ? '' : undefined, 'data-drive': !item.driveMounted && item.driveMode !== 'none' ? '' : undefined }, driveBadge),
              item.allocationPending && h('span', { className: 'agy-colab-pill', 'data-warn': '' },
                lockActive ? uiText('防重锁定中', 'Lock pending') : uiText('待核对旧锁', 'Expired lock')),
              h('div', { className: 'agy-colab-actions' },
                item.allocationPending && h('button', {
                  type: 'button',
                  className: 'agy-colab-btn',
                  ...(lockActive ? { 'data-primary': '' } : {}),
                  'data-testid': 'agy-colab-unlock',
                  disabled: busy,
                  onClick: () => void clearLock(item.alias)
                }, uiText('核对解锁', 'Unlock')),
                item.running && !item.driveMounted && h('button', { type: 'button', className: 'agy-colab-btn', 'data-testid': 'agy-colab-mount-drive', disabled: busy || !gw.connected, onClick: () => setMountTarget(item) }, uiText('挂载 Drive', 'Mount Drive')),
                h('button', { type: 'button', className: 'agy-colab-btn', disabled: busy, onClick: () => setDiagHost(item.alias) }, uiText('一键体检', 'Diagnose')),
                h('button', { type: 'button', className: 'agy-colab-btn', disabled: busy, onClick: () => setDialogHost(item.alias) }, uiText('编辑', 'Edit')),
                !item.running && h('button', { type: 'button', className: 'agy-colab-btn', 'data-danger': '', 'data-testid': 'agy-colab-delete', disabled: busy, onClick: () => setDeleteTarget(item) }, uiText('删除', 'Delete')),
                item.running
                  ? h('button', { type: 'button', className: 'agy-colab-btn', 'data-danger': '', 'data-testid': 'agy-colab-stop', disabled: busy, onClick: () => void stopHost(item.alias) }, uiText('关机释放', 'Stop'))
                  : h('button', {
                    type: 'button',
                    className: 'agy-colab-btn',
                    ...(!lockActive ? { 'data-primary': '' } : {}),
                    'data-testid': 'agy-colab-boot',
                    disabled: busy || lockActive,
                    title: lockActive ? uiText('当前处于防重锁定，请先点「核对解锁」核对云端或 5 分钟后再试', 'Locked to prevent duplicate billing; click Unlock to verify first') : undefined,
                    onClick: () => setBootTarget({
                      host: item.alias,
                      gpu: item.gpu,
                      highMem: Boolean(item.highMem),
                      localPort: gw.port,
                      driveMode: item.driveMode || 'none',
                      rcloneRemote: item.rcloneRemote || '',
                      driveFolder: item.driveFolder || ''
                    })
                  }, uiText('开机', 'Start'))
              )
            ),
            // Generic SSH connection box (SeetaCloud-style) when runtime is running.
            item.running && h('div', { className: 'agy-colab-gw-box', 'data-testid': 'agy-colab-gateway-box' },
              gw.connected
                ? h(R.Fragment, null,
                  h('div', { className: 'agy-colab-gw-row' },
                    h('span', { className: 'agy-colab-gw-label' }, uiText('SSH 命令', 'SSH cmd')),
                    h('code', { className: 'agy-colab-code', 'data-testid': 'agy-colab-ssh-cmd' }, gw.command),
                    h('button', {
                      type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-testid': 'agy-colab-copy-cmd',
                      onClick: () => copyText(gw.command, notify, uiText('已复制 SSH 命令', 'SSH command copied'), gw.command)
                    }, uiText('复制命令', 'Copy command')),
                    pwd && h('button', {
                      type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-primary': '', 'data-testid': 'agy-colab-copy-both',
                      onClick: () => copyText(`${gw.command} ${pwd}`, notify, uiText('已复制 SSH 命令和密码', 'Command & password copied'), uiText('可直接粘贴到 Antigravity、Codex 或 DioCode', 'Ready to paste into Antigravity, Codex, or DioCode'))
                    }, uiText('复制命令+密码', 'Copy cmd + password'))
                  ),
                  h('div', { className: 'agy-colab-gw-row' },
                    h('span', { className: 'agy-colab-gw-label' }, uiText('临时密码', 'Password')),
                    h('code', { className: 'agy-colab-code', 'data-testid': 'agy-colab-ssh-pwd' }, pwd ? (showPwd ? pwd : '••••••••••••••') : uiText('已生效（点重置生成新密码）', 'Active (click Reset for a new one)')),
                    pwd && h('button', {
                      type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-testid': 'agy-colab-toggle-pwd',
                      onClick: () => setRevealedPwd(prev => ({ ...prev, [item.alias]: showPwd ? '' : pwd }))
                    }, showPwd ? uiText('隐藏', 'Hide') : uiText('显示', 'Show')),
                    pwd && h('button', {
                      type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-testid': 'agy-colab-copy-pwd',
                      onClick: () => copyText(pwd, notify, uiText('已复制临时密码', 'Password copied'), uiText('仅本次运行时有效', 'Valid for this runtime only'))
                    }, uiText('复制密码', 'Copy password')),
                    h('button', {
                      type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-testid': 'agy-colab-reset-pwd', disabled: busy,
                      onClick: () => void resetPassword(item.alias)
                    }, uiText('重置密码', 'Reset password'))
                  )
                )
                : h('div', { className: 'agy-colab-gw-row' },
                  h('span', { className: 'agy-colab-sub' }, uiText('云端机器运行中，但本机转发端口尚未接通。', 'Cloud runtime is active, local forward is not connected yet.')),
                  h('button', { type: 'button', className: 'agy-colab-btn agy-colab-btn-xs', 'data-primary': '', disabled: busy, onClick: () => void resetPassword(item.alias) }, uiText('重新接通并生成密码', 'Reconnect & refresh password')))
            ),
            h('div', { className: 'agy-colab-sub' }, [
              item.driveMode !== 'none' || item.driveMounted
                ? `Drive: /content/drive/MyDrive/${hideHost(item.driveFolder || `agy-max/${item.alias}`, item.alias)}${item.driveMounted ? uiText('（已挂载至 ~/workspace）', ' (mounted at ~/workspace)') : ''}`
                : uiText('纯临时盘模式（运行中可点「挂载 Drive」随时补挂）', 'Scratch disk mode (click Mount Drive anytime while running)'),
              item.savedKeyCount > 0 ? uiText(`已记住 ${item.savedKeyCount} 把免密公钥`, `${item.savedKeyCount} saved SSH keys`) : ''
            ].filter(Boolean).join(' ｜ ')),
            cardError && h('div', { className: 'agy-colab-err', 'data-testid': 'agy-colab-card-err' }, `${uiText('最近报错：', 'Last error: ')}${hideHost(cardError.split('\n')[0], item.alias)}`)
          );
        })),
      dialogHost !== null && h(ColabDialog, {
        env,
        initialHost: dialogHost,
        knownHosts: hosts,
        initialStatus: dialogSeedStatus,
        initialDriveInfo: driveInfo,
        onStatusChange: setStatus,
        onDriveInfoChange: setDriveInfo,
        onClose: () => setDialogHost(null),
        onSaved: loadAll,
        onStart: (alias, gpu, hm) => void startHost(alias, gpu, hm)
      }),
      bootTarget && h(ColabBootCard, { env, info: bootTarget, onClose: () => setBootTarget(null), onStart: (host, gpu, hm) => void startHost(host, gpu, hm) }),
      mountTarget && h(ColabMountDriveModal, { env, item: mountTarget, driveInfo, onClose: () => setMountTarget(null), onMount: (host, opts) => void mountDriveNow(host, opts) }),
      driveCard && h(ColabDriveCard, { env, info: driveCard, onClose: () => setDriveCard(null), onContinue: host => void continueMount(host) }),
      diagHost && h(ColabDiagnoseDialog, { env, host: diagHost, onClose: () => setDiagHost(''), onRefresh: loadAll }),
      deleteTarget && renderOverlay(h('div', {
        className: 'agy-colab-mask',
        'data-testid': 'agy-colab-delete-modal',
        onMouseDown: ev => { if (ev.target === ev.currentTarget) setDeleteTarget(null); }
      },
        h('div', {
          className: 'agy-colab-modal agy-colab-modal-sm',
          role: 'alertdialog',
          'aria-modal': 'true',
          onKeyDown: ev => { if (ev.key === 'Escape') setDeleteTarget(null); }
        },
          h('strong', { style: { fontSize: 13.5 } }, uiText(`删除 Colab 主机 ${hideIdentity(deleteTarget.alias)}？`, `Delete Colab host ${hideIdentity(deleteTarget.alias)}?`)),
          h('div', { className: 'agy-colab-sub' }, uiText(
            '仅删除本机主机配置、固定端口绑定、主机密钥与已保存的免密公钥，不会删除 Google Drive 中的任何文件。',
            'Removes only local host settings, fixed port, host key, and saved SSH public keys. Files in Google Drive are never touched.'
          )),
          deleteTarget.allocationPending && h('div', { className: 'agy-colab-sub', style: { color: '#b4570a' } }, uiText(
            '这台主机当前处于防重锁定中：确认后会自动核对云端确认 0 台新增计费机器，确认安全才会删除。',
            'This host has an allocation lock: deletion will verify zero untracked cloud runtimes first.'
          )),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 4 } },
            h('button', { type: 'button', className: 'agy-colab-btn', onClick: () => setDeleteTarget(null) }, uiText('取消', 'Cancel')),
            h('button', { type: 'button', className: 'agy-colab-btn', 'data-danger': '', 'data-testid': 'agy-colab-delete-confirm', autoFocus: true, onClick: () => void deleteHost(deleteTarget.alias) }, uiText('确认删除', 'Delete'))
          )
        )
      ))
    );
  }

  // Background notification & refresh controller; Colab lives purely in its management tab and never injects into the left sidebar.
  function createColabController(env) {
    const doc = globalThis.document;
    const uiText = env.uiText || (zh => zh);
    let disposed = false;
    let enabled = true;
    let lowBalanceNotified = false;

    const styleEl = ensureStyles(doc);
    const refresh = async () => {
      if (disposed || !enabled) return;
      try {
        const res = await env.request('colab.list', {}, 10000);
        if (res?.ok) {
          const u = res.usage;
          if (u && u.balance < 50 && !lowBalanceNotified && (res.hosts || []).some(item => item.running)) {
            lowBalanceNotified = true;
            const hours = u.ratePerHour > 0 ? Math.floor(u.balance / u.ratePerHour) : 0;
            env.notify?.({
              title: uiText(`Colab 额度只剩 ${formatCu(u.balance)} CU`, `Colab has ${formatCu(u.balance)} compute units left`),
              message: uiText(`${hours ? `按当前速度约可跑 ${hours} 小时，` : ''}用完后运行中的机器会中断。`, `${hours ? `About ${hours} h left. ` : ''}Running runtimes stop when units run out.`)
            });
          }
        }
      } catch {}
    };

    globalThis.__agyColabExpired = items => {
      if (!Array.isArray(items) || !items.length) return;
      env.notify?.({
        title: uiText('Colab 运行时已结束', 'Colab runtime ended'),
        message: items.map(({ alias, driveMode, driveFolder }) => hideHost(
          driveMode && driveMode !== 'none' ? `${alias}: Drive / ${driveFolder}` : `${alias}: 运行时已释放`,
          alias
        )).join('\n')
      });
      void refresh();
      notifyColabRefresh();
    };
    globalThis.__agyColabCleanupWarning = message => env.notify?.({
      title: uiText('Colab 卸载保留了部分数据', 'Some Colab data was kept during uninstall'),
      message
    });
    globalThis.__agyColabRefresh = () => { void refresh(); notifyColabRefresh(); };
    globalThis.__agyColabProgress = () => { void refresh(); notifyColabRefresh(); };

    const timer = setInterval(() => { if (enabled && doc?.visibilityState !== 'hidden') void refresh(); }, 30000);

    function sync(opts = {}) {
      if (disposed) return;
      enabled = typeof opts.enabled === 'boolean' ? opts.enabled : Boolean(env.options?.()?.enabled !== false);
      // Clean up any stale sidebar root left by earlier versions.
      env.dropRoot?.('colab-sidebar');
      if (enabled) void refresh();
    }

    return {
      syncOptions: () => sync(),
      syncDom: () => env.dropRoot?.('colab-sidebar'),
      dispose() {
        disposed = true;
        enabled = false;
        clearInterval(timer);
        delete globalThis.__agyColabExpired;
        delete globalThis.__agyColabCleanupWarning;
        delete globalThis.__agyColabRefresh;
        delete globalThis.__agyColabProgress;
        env.dropRoot?.('colab-sidebar');
        styleEl?.remove?.();
      }
    };
  }

  if (bus) {
    const offTab = bus.registerTab('colab', {
      id: 'colab',
      label: 'Colab GPU',
      order: 85,
      render: kit => h(ColabTabPage, { kit })
    });
    bus.track('colab', offTab);

    const offCtrl = bus.registerController('colab', {
      id: 'main',
      create: createColabController
    });
    bus.track('colab', offCtrl);
  }
})();
