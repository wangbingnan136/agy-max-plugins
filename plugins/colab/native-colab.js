(() => {
  const bus = globalThis.__agyModuleBus;
  const R = globalThis.React;
  if (!R || typeof R.createElement !== 'function') return;
  const h = R.createElement;
  function providerRequest(request) {
    const legacy = globalThis.__agyInitialModulesCatalog?.some(m =>
      m.id === 'ssh-remote' && m.active && /^3\.(?:0|1)\.|^3\.2\.0$/.test(m.installedVersion));
    return legacy ? (method, ...args) => request(method.replace(/^colab\./, 'colabGpu.'), ...args) : request;
  }

  // The Colab account and server names follow Antigravity's Hide name and email switch (core kit.privacy); older cores never hide.
  const hideIdentity = value => globalThis.__agyNativeAdapter?.kit?.privacy?.mask?.(value) ?? value;
  // The server name inside a sentence, an error or the Drive folder named after it.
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
  const formatDuration = (ms, uiText) => {
    const minutes = Math.max(0, Math.floor(Number(ms) / 60000));
    const hours = Math.floor(minutes / 60);
    return uiText(hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分钟`, hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`);
  };
  const openExternal = url => { try { globalThis.window?.open?.(url, '_blank', 'noopener,noreferrer'); } catch {} };
  const renderOverlay = node => {
    const body = globalThis.document?.body;
    const createPortal = globalThis.ReactDOM?.createPortal;
    return body && typeof createPortal === 'function' ? createPortal(node, body) : node;
  };
  const refreshListeners = new Set();
  const notifyColabRefresh = () => { for (const fn of [...refreshListeners]) { try { fn(); } catch {} } };

  // Two interlocking rings, drawn only from circles so it needs no path data of its own.
  const colabMark = (size = 14) => h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', className: 'agy-ssh-colab-mark', 'aria-hidden': true
  },
    h('circle', { cx: 8.5, cy: 12, r: 5, fill: 'none', stroke: '#f9ab00', strokeWidth: 3 }),
    h('circle', { cx: 15.5, cy: 12, r: 5, fill: 'none', stroke: '#e8710a', strokeWidth: 3 })
  );

  const COLAB_CSS = `
    .agy-ssh-colab-mark { display: inline-flex; flex: none; }
    .agy-ssh-badge[data-kind="colab"] { color: #b4570a; background: color-mix(in srgb, #f9ab00 18%, transparent); }
    .agy-colab-page { display: flex; flex-direction: column; gap: 14px; padding: 4px 2px 18px; color: var(--foreground); font-size: 12.5px; }
    .agy-colab-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .agy-colab-tri { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 8px; }
    .agy-colab-tri-card { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: color-mix(in srgb, var(--foreground) 3%, var(--background)); }
    .agy-colab-tri-kicker { font-size: 11px; color: var(--muted-foreground); display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .agy-colab-tri-val { font-size: 12.5px; font-weight: 600; word-break: break-all; }
    .agy-colab-banner { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: color-mix(in srgb, var(--foreground) 3%, var(--background)); }
    .agy-colab-cards { display: flex; flex-direction: column; gap: 8px; }
    .agy-colab-card { display: flex; flex-direction: column; gap: 6px; padding: 11px 13px; border-radius: 10px; border: 1px solid var(--border); background: var(--background); }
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
    .agy-colab-sub { font-size: 11.5px; color: var(--muted-foreground); line-height: 1.45; }
    .agy-colab-err { font-size: 11.5px; color: var(--error, #ef4444); line-height: 1.45; white-space: pre-wrap; }
    .agy-colab-mask { position: fixed; inset: 0; z-index: 2147483000; background: rgba(0,0,0,0.34); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .agy-colab-modal { position: relative; z-index: 1; width: min(580px, 94vw); max-height: 88vh; overflow: auto; border-radius: 12px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); box-shadow: 0 20px 50px rgba(0,0,0,0.28); display: flex; flex-direction: column; }
    .agy-colab-modal-sm { width: min(370px, 92vw); padding: 16px; gap: 10px; }
    .agy-colab-modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 14px 16px 10px; border-bottom: 1px solid var(--border); }
    .agy-colab-modal-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
    .agy-colab-modal-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 16px 14px; border-top: 1px solid var(--border); }
    .agy-colab-input { width: 100%; box-sizing: border-box; height: 30px; padding: 0 9px; border-radius: 6px; border: 1px solid var(--border); background: var(--background); color: var(--foreground); font-size: 12px; }
    .agy-colab-gpus { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
    .agy-colab-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .agy-colab-gpu { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: var(--foreground); cursor: pointer; text-align: left; font-size: 11.5px; }
    .agy-colab-gpu[aria-checked="true"] { border-color: #e8710a; background: color-mix(in srgb, #f9ab00 12%, transparent); }
    .agy-colab-gpu:disabled { opacity: 0.55; cursor: default; }
    .agy-colab-check { display: flex; align-items: center; gap: 6px; font-size: 12px; flex-wrap: wrap; cursor: pointer; }
    .agy-colab-sec { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; margin-bottom: 4px; }
    .agy-colab-sec-head { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px 4px; font-size: 11px; font-weight: 600; color: var(--muted-foreground); }
    .agy-colab-row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border-radius: 7px; border: 0; background: transparent; color: var(--foreground); text-align: left; cursor: pointer; font-size: 12px; }
    .agy-colab-row:hover { background: color-mix(in srgb, var(--foreground) 6%, transparent); }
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

  // Renders either as a sidebar-anchored popover (when popoverPosition is supplied) or a centered top-level modal inside its mask.
  function renderCardContainer({ popoverPosition, anchor, onBackdropClick, children }) {
    if (popoverPosition) {
      return h(R.Fragment, null,
        h('div', { className: 'agy-ssh-popover-mask', onClick: onBackdropClick }),
        children({ isPopover: true, style: popoverPosition(anchor?.left || 12, (anchor?.bottom || 40) + 8) })
      );
    }
    return renderOverlay(
      h('div', {
        className: 'agy-colab-mask',
        onMouseDown: ev => { if (ev.target === ev.currentTarget) onBackdropClick?.(); }
      }, children({ isPopover: false, style: undefined }))
    );
  }

  // Add / Edit Google Colab host dialog with explicit 3-account decoupling (Colab compute, Google Drive storage, Antigravity remote login).
  function ColabDialog({ env, onClose, kindSeg = null, knownHosts = [], initialHost = '', onSaved = null, onConnect = null }) {
    const uiText = env.uiText;
    const initialExisting = initialHost ? knownHosts.find(item => (item.host || item.alias) === initialHost && (item.colab || item.gpu)) : null;
    const metaOf = item => (item?.colab ? item.colab : item || null);
    const initMeta = metaOf(initialExisting);
    const isRunningExisting = Boolean(initMeta?.running);

    const [status, setStatus] = R.useState(null);
    const [driveInfo, setDriveInfo] = R.useState(null);
    const [loginUrl, setLoginUrl] = R.useState('');
    const [code, setCode] = R.useState('');
    const [gpu, setGpu] = R.useState(initMeta?.gpu || 'A100');
    const [highMem, setHighMem] = R.useState(initMeta?.highMem === true);
    const [driveMode, setDriveMode] = R.useState(initMeta?.rcloneRemote ? 'rclone' : 'official');
    const [driveFolder, setDriveFolder] = R.useState(initMeta?.driveFolder || '');
    const [rcloneRemote, setRcloneRemote] = R.useState(initMeta?.rcloneRemote || '');
    const [keepSignIn, setKeepSignIn] = R.useState(initMeta ? initMeta.keepSignIn === true : true);
    const [installRequirements, setInstallRequirements] = R.useState(initMeta?.installRequirements === true);
    const [autoStop, setAutoStop] = R.useState(initMeta?.autoStop === true);
    const [name, setName] = R.useState(initialHost || '');
    const [busy, setBusy] = R.useState('');
    const [errMsg, setErrMsg] = R.useState('');

    const alias = name.trim() || `colab-${gpu.toLowerCase()}`;
    const signedIn = Boolean(status?.signedIn);
    const existing = knownHosts.find(item => (item.host || item.alias) === alias && (item.colab || item.gpu));
    const existingMeta = metaOf(existing);

    R.useEffect(() => {
      if (!existingMeta) return;
      if (existingMeta.gpu) setGpu(existingMeta.gpu);
      setHighMem(existingMeta.highMem === true);
      setDriveMode(existingMeta.rcloneRemote ? 'rclone' : 'official');
      if (existingMeta.driveFolder) setDriveFolder(existingMeta.driveFolder);
      setRcloneRemote(existingMeta.rcloneRemote || '');
      setKeepSignIn(existingMeta.keepSignIn === true);
      setInstallRequirements(existingMeta.installRequirements === true);
      setAutoStop(existingMeta.autoStop === true);
    }, [existing?.host || existing?.alias]);

    const run = async (step, work) => {
      setBusy(step);
      setErrMsg('');
      try { await work(); } catch (err) { setErrMsg(err?.message || String(err)); } finally { setBusy(''); }
    };
    const check = () => run('check', async () => {
      try { setStatus(await env.request('colab.status', { includeEmail: true }, 40000)); }
      catch (err) { setStatus({ supported: true, installed: true, signedIn: false }); throw err; }
    });
    const loadDrive = async () => {
      try {
        const res = await env.request('colab.driveInfo', { probeQuota: true }, 20000);
        setDriveInfo(res);
        // On a brand-new host, if the user already has a ready independent rclone Drive remote, prefill its name for 1-click selection.
        const firstReady = (res?.remotes || []).find(r => r.ready);
        if (!initialHost && firstReady && !rcloneRemote) setRcloneRemote(firstReady.name);
      } catch (err) {
        const msg = String(err?.message || err || '');
        const staleBackend = /不支持的 Colab 操作|Unknown|not found/i.test(msg);
        setDriveInfo({
          supported: true,
          installed: false,
          remotes: [],
          staleBackend,
          error: staleBackend
            ? uiText('后台插件服务尚未加载新版 Colab 接口，重启 Antigravity 后刷新即可自动扫描本机 rclone Drive。', 'Restart Antigravity once so the background plugin loads the new Drive scanner.')
            : msg
        });
      }
    };
    R.useEffect(() => { void check(); void loadDrive(); }, []);

    const install = () => run('install', async () => {
      const res = await env.request('colab.installCli', {}, 600000);
      if (res?.needsUv) return;
      setStatus(res);
    });
    const startLogin = () => run('login', async () => {
      const res = await env.request('colab.loginStart', {}, 45000);
      if (!res?.url) return setStatus(res);
      setLoginUrl(res.url);
      openExternal(res.url);
    });
    const switchAccount = () => run('login', async () => {
      await env.request('colab.logout', {}, 180000);
      setStatus({ supported: true, installed: true, signedIn: false });
      const res = await env.request('colab.loginStart', {}, 45000);
      if (res?.url) {
        setLoginUrl(res.url);
        openExternal(res.url);
      }
    });
    const finishLogin = () => run('code', async () => {
      setStatus(await env.request('colab.loginFinish', { code }, 60000));
      setLoginUrl('');
      setCode('');
    });
    const clearRemoteSignIn = () => run('clearSignIn', async () => {
      await env.request('colab.clearSignIn', { host: alias }, 15000);
      env.notify?.({ title: uiText('已清除记住的远端 Antigravity 登录', 'Cleared saved remote Antigravity sign-in'), message: alias });
    });

    const selectedRemote = driveMode === 'rclone' ? rcloneRemote.trim() : '';
    const effectiveFolder = driveFolder.trim() || `agy-max/${alias}`;
    const driveChanged = Boolean(existingMeta && (
      selectedRemote !== (existingMeta.rcloneRemote || '')
      || effectiveFolder !== (existingMeta.driveFolder || `agy-max/${alias}`)
    ));

    const submit = async connectNow => {
      if (busy || !signedIn) return;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/.test(alias)) {
        return setErrMsg(uiText('名称只能用字母、数字、点、横线和下划线', 'Use letters, digits, dots, hyphens and underscores in the name'));
      }
      if (knownHosts.some(item => item.host === alias && !item.colab && !item.gpu)) {
        return setErrMsg(uiText(`已有名为 ${alias} 的服务器，请换一个名称`, `A server named ${alias} already exists; choose another name`));
      }
      if (driveMode === 'rclone' && !selectedRemote) {
        return setErrMsg(uiText('请选择或填写本机 rclone 中的 Google Drive remote 名称，或切换为「Colab 账号自带 Drive」。', 'Pick a local rclone Google Drive remote or switch to the official Colab Drive mount.'));
      }
      setBusy(connectNow ? 'connect' : 'save');
      setErrMsg('');
      try {
        const saved = await env.request('colab.save', {
          alias,
          gpu,
          highMem,
          driveFolder: effectiveFolder,
          rcloneRemote: selectedRemote,
          keepSignIn,
          installRequirements,
          autoStop,
          allowChangeDrive: driveChanged
        }, 30000);
        await onSaved?.();
        onClose();
        if (connectNow && typeof onConnect === 'function') {
          void onConnect(saved.alias, saved.configFile, gpu, highMem);
        } else {
          env.notify?.({
            title: uiText(`已保存 Colab 服务器 ${saved.alias}`, `Saved Colab server ${saved.alias}`),
            message: uiText('点一下即可开机并连接', 'Click it to start and connect')
          });
        }
      } catch (err) {
        setErrMsg(err?.message || uiText('保存失败', 'Could not save the server'));
        setBusy('');
      }
    };

    const warn = (text, action) => h('div', { className: 'agy-ssh-warn', role: 'status', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } }, h('span', null, `⚠ ${text}`), action);
    const smallBtn = (label, onClick, testid) => h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-btn-ghost', 'data-testid': testid, disabled: Boolean(busy), onClick }, label);

    let account;
    if (!status) account = h('span', { className: 'agy-colab-sub agy-ssh-hint' }, uiText('正在检查 Colab 算力账号…', 'Checking Colab compute account…'));
    else if (status.supported === false) account = warn(uiText('Colab 连接暂只支持 macOS。', 'Colab connections currently support macOS only.'));
    else if (!status.installed) {
      account = h(R.Fragment, null,
        warn(uiText('没有找到 Colab 命令行工具。', 'The Colab command-line tool is missing.'),
          status.uv
            ? smallBtn(busy === 'install' ? uiText('安装中…', 'Installing…') : uiText('一键安装', 'Install'), () => void install(), 'agy-colab-install')
            : smallBtn(busy === 'check' ? uiText('检查中…', 'Checking…') : uiText('装好了，重新检查', 'Check again'), () => void check())),
        status.uv
          ? h('span', { className: 'agy-colab-sub agy-ssh-hint' }, uiText('会用 uv 装好 google-colab-cli，需要一两分钟。', 'Installs google-colab-cli with uv; takes a minute or two.'))
          : h('code', { className: 'agy-ssh-code' }, 'uv tool install google-colab-cli'));
    } else if (signedIn) {
      account = h('div', { className: 'agy-colab-banner agy-ssh-acct', 'data-testid': 'agy-colab-account' },
        colabMark(22),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('b', null, status.email ? uiText(`Colab 算力账号：${hideIdentity(status.email)}`, `Colab compute: ${hideIdentity(status.email)}`) : uiText('已登录 Colab 算力账号', 'Signed in to Colab')),
          h('div', { className: 'agy-colab-sub agy-ssh-hint', style: { marginTop: 3 } }, uiText(
            `剩 ${formatCu(status.balance)} CU，当前消耗 ${Number(status.ratePerHour || 0).toFixed(2)} CU/小时（仅用于开 GPU，独立于 Antigravity / Drive）`,
            `${formatCu(status.balance)} CU left, ${Number(status.ratePerHour || 0).toFixed(2)}/h (compute only; decoupled from Antigravity & Drive)`
          ))),
        smallBtn(uiText('切换账号', 'Switch'), () => void switchAccount(), 'agy-colab-switch-account'),
        smallBtn(busy === 'check' ? uiText('刷新中…', 'Refreshing…') : uiText('刷新', 'Refresh'), () => void check()));
    } else if (loginUrl) {
      account = h(R.Fragment, null,
        h('span', { className: 'agy-colab-sub agy-ssh-hint' }, uiText(
          '浏览器里选好要扣算力的 Colab Google 账号并同意授权，把授权码粘贴到这里：',
          'Approve with the Google account that holds your Colab compute units, then paste the code here:'
        )),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('input', {
            className: 'agy-colab-input agy-ssh-pop-input',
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
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', disabled: Boolean(busy) || !code.trim(), onClick: () => void finishLogin() },
            busy === 'code' ? uiText('验证中…', 'Checking…') : uiText('完成登录', 'Sign in'))),
        h('div', { style: { display: 'flex', gap: 6 } },
          smallBtn(uiText('重新打开授权页', 'Open page again'), () => openExternal(loginUrl)),
          smallBtn(uiText('复制链接', 'Copy link'), () => void Promise.resolve(globalThis.navigator?.clipboard?.writeText?.(loginUrl))
            .then(() => env.notify?.({ title: uiText('已复制授权链接', 'Link copied'), message: uiText('可粘贴到任意浏览器打开', 'Paste into any browser') }))
            .catch(() => {}))));
    } else {
      account = warn(uiText('需要登录 Google 账号才能分配 Colab GPU。', 'Sign in with Google to allocate Colab GPUs.'),
        h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', 'data-testid': 'agy-colab-login', disabled: Boolean(busy), onClick: () => void startLogin() },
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
    const option = (checked, onChange, label, hint, testid) => h('label', { className: 'agy-colab-check agy-ssh-check' },
      h('input', { type: 'checkbox', checked, 'data-testid': testid, onChange: ev => onChange(ev.target.checked) }),
      h('span', null, label),
      h('span', { className: 'agy-colab-sub agy-ssh-hint' }, hint));

    const modalNode = h('div', {
      className: 'agy-colab-mask agy-ssh-dialog-mask',
      'data-testid': 'agy-ssh-add-dialog',
      onMouseDown: ev => { if (ev.target === ev.currentTarget && !busy) onClose(); },
      onKeyDown: ev => { if (ev.key === 'Escape' && !busy) onClose(); }
    },
      h('form', {
        className: 'agy-colab-modal agy-ssh-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'agy-colab-dialog-title',
        'data-testid': 'agy-colab-dialog',
        onSubmit: ev => { ev.preventDefault(); void submit(Boolean(onConnect)); }
      },
        h('div', { className: 'agy-colab-modal-head agy-ssh-dialog-head' },
          h('div', null,
            h('h2', { id: 'agy-colab-dialog-title', className: 'agy-ssh-dialog-title', style: { margin: 0, fontSize: 14 } },
              initialHost ? uiText(`编辑 Colab 配置：${initialHost}`, `Edit Colab: ${initialHost}`) : uiText('新增 Google Colab GPU 主机', 'Add Google Colab GPU host')),
            h('p', { className: 'agy-colab-sub agy-ssh-dialog-sub', style: { margin: '4px 0 0' } },
              uiText('Colab 算力、Google Drive 存储、Antigravity 工作账号三者完全解耦，可分别使用不同 Google 账号。',
                'Colab compute, Google Drive storage, and Antigravity sign-in are decoupled and can use separate Google accounts.'))
          ),
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-link-btn', style: { border: 0, fontSize: 16 }, 'aria-label': uiText('关闭', 'Close'), disabled: Boolean(busy), onClick: onClose }, '×')
        ),
        kindSeg && h('div', { style: { padding: '8px 16px 0' } }, kindSeg),
        h('div', { className: 'agy-colab-modal-body agy-ssh-steps' },
          // Step 1: Colab compute account
          h('div', null,
            h('div', { style: { fontWeight: 600, marginBottom: 6 } }, uiText('1. Colab 算力账号（出 GPU / 扣 CU）', '1. Colab compute account (GPU & CU)')),
            account),
          // Step 2: Required Google Drive mount (decoupled rclone vs official)
          h('div', { style: signedIn ? { display: 'flex', flexDirection: 'column', gap: 8 } : { opacity: 0.5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
              h('span', { style: { fontWeight: 600 } }, uiText('2. Google Drive 持久化挂载（必配，可与 Colab / Antigravity 解耦）', '2. Google Drive mount (required; decoupled account supported)')),
              smallBtn(uiText('重新扫描 Drive', 'Rescan'), () => void loadDrive())),
            isRunningExisting && h('div', { className: 'agy-colab-note-box', role: 'status', style: { color: '#b4570a', borderColor: 'color-mix(in srgb, #f59e0b 45%, var(--border))', background: 'color-mix(in srgb, #f59e0b 10%, var(--background))' } },
              uiText('⚠ 这台 Colab 机器正在运行中，为防止挂载错位已锁定 Drive 选项；如需切换独立 Drive（rclone）或工作目录，请先「关机释放」后再点「编辑」。',
                '⚠ This runtime is running, so Drive settings are locked. Stop and release it first to change the Drive mount or folder.')),
            driveInfo?.staleBackend && h('div', { className: 'agy-colab-note-box', role: 'status', style: { color: '#b4570a' } }, driveInfo.error),
            h('div', { className: 'agy-colab-modes', role: 'radiogroup', 'aria-label': uiText('Google Drive 挂载方式', 'Google Drive mount mode') },
              h('button', {
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu',
                'aria-checked': String(driveMode === 'rclone'),
                'data-testid': 'agy-colab-drive-mode-rclone',
                disabled: isRunningExisting,
                onClick: () => {
                  setDriveMode('rclone');
                  if (!rcloneRemote && readyRemotes[0]) setRcloneRemote(readyRemotes[0].name);
                  setErrMsg('');
                }
              },
                h('b', null, uiText('独立 Google Drive（rclone）', 'Independent Google Drive (rclone)')),
                h('span', { className: 'agy-colab-sub' }, uiText('可绑定与 Colab 不同的大空间 Drive 账号，且换机免点授权', 'Mount any separate Google Drive account without per-boot consent')),
                h('span', { className: 'agy-colab-pill', 'data-on': readyRemotes.length ? '' : undefined, 'data-warn': driveInfo?.staleBackend ? '' : undefined, style: { marginTop: 2 } },
                  driveInfo?.staleBackend
                    ? uiText('待重启加载扫描', 'Restart to scan')
                    : readyRemotes.length
                      ? uiText(`本机已就绪 ${readyRemotes.length} 个`, `${readyRemotes.length} ready locally`)
                      : uiText('需本机配置 rclone', 'Needs local rclone'))),
              h('button', {
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu',
                'aria-checked': String(driveMode === 'official'),
                'data-testid': 'agy-colab-drive-mode-official',
                disabled: isRunningExisting,
                onClick: () => { setDriveMode('official'); setErrMsg(''); }
              },
                h('b', null, uiText('Colab 算力账号自带 Drive（官方）', 'Colab account Drive (official)')),
                h('span', { className: 'agy-colab-sub' }, uiText('零配置，挂当前 Colab 算力账号的 Drive；每次换新机需点一次允许', 'Zero setup; mounts the Colab account Drive with per-boot consent')),
                h('span', { className: 'agy-colab-pill', style: { marginTop: 2 } }, uiText('免装 rclone', 'No rclone needed')))
            ),
            driveMode === 'rclone' && h('div', { className: 'agy-colab-note-box', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              remotes.length > 0 && h('div', null,
                h('label', { htmlFor: 'agy-colab-rclone-select', style: { display: 'block', marginBottom: 3, color: 'var(--foreground)' } },
                  uiText('选择本机已配置的 Google Drive remote', 'Select local rclone Google Drive remote')),
                h('select', {
                  id: 'agy-colab-rclone-select',
                  className: 'agy-colab-input',
                  'data-testid': 'agy-colab-rclone-select',
                  disabled: isRunningExisting,
                  value: remotes.some(r => r.name === rcloneRemote) ? rcloneRemote : '',
                  onChange: ev => { setRcloneRemote(ev.target.value); setErrMsg(''); }
                },
                  h('option', { value: '' }, uiText('— 请选择 Drive remote —', '— Pick a Drive remote —')),
                  remotes.map(item => {
                    const free = item.quota?.free ? formatBytes(item.quota.free) : '';
                    const total = item.quota?.total ? formatBytes(item.quota.total) : '';
                    const q = free && total ? ` · 剩 ${free}/${total}` : '';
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
                  disabled: isRunningExisting,
                  value: rcloneRemote,
                  placeholder: 'gdrive',
                  autoComplete: 'off',
                  onChange: ev => { setRcloneRemote(ev.target.value); setErrMsg(''); }
                })),
              !readyRemotes.length && h('div', null, uiText(
                '提示：在终端运行 `brew install rclone && rclone config` 新建一个 `drive` 类型 remote（填自有 Google OAuth client_id/secret 并登录目标 Drive 账号），点上方「重新扫描 Drive」即可选中。',
                'Tip: run `brew install rclone && rclone config` to add a Google Drive remote with your own OAuth client, then click Rescan.'
              ))
            ),
            h('div', { className: 'agy-ssh-field' },
              h('label', { htmlFor: 'agy-colab-drive', style: { display: 'block', marginBottom: 3 } }, uiText('Drive 工作目录（必填，映射为远端 ~/workspace）', 'Drive folder (required; linked to ~/workspace)')),
              h('input', {
                id: 'agy-colab-drive',
                className: 'agy-colab-input agy-ssh-pop-input',
                style: { maxWidth: 340 },
                value: driveFolder,
                disabled: isRunningExisting,
                spellCheck: false,
                autoComplete: 'off',
                placeholder: `agy-max/${alias}`,
                'data-testid': 'agy-colab-drive',
                onChange: ev => { setDriveFolder(ev.target.value); setErrMsg(''); }
              }),
              h('span', { className: 'agy-colab-sub agy-ssh-hint' }, isRunningExisting
                ? uiText('机器正在运行中，请先关机释放后再修改 Drive 挂载方式或目录。', 'Stop the running runtime before changing Drive mount or folder.')
                : driveChanged
                  ? uiText('注意：更换 Drive 账号或目录不会搬运旧文件，下次开机将挂载到新位置。', 'Note: changing Drive account or folder does not move old files; next boot mounts the new location.')
                  : uiText('代码、数据集、检查点与对话记录存放在此目录，机器释放后依然保留。', 'Code, datasets, checkpoints and chat files live here and survive runtime shutdown.'))
            )
          ),
          // Step 3: GPU & host name
          h('div', { style: signedIn ? { display: 'flex', flexDirection: 'column', gap: 8 } : { opacity: 0.5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontWeight: 600 } }, uiText('3. GPU 规格与名称', '3. GPU & name')),
            h('div', { className: 'agy-colab-gpus agy-ssh-gpus', role: 'radiogroup', 'aria-label': uiText('GPU 类型', 'GPU type') },
              gpus.map(([id, detail, cost]) => h('button', {
                key: id,
                type: 'button',
                role: 'radio',
                className: 'agy-colab-gpu agy-ssh-gpu',
                'aria-checked': String(gpu === id),
                'data-testid': `agy-colab-gpu-${id}`,
                onClick: () => setGpu(id)
              },
                h('b', null, id),
                h('span', null, detail),
                h('span', { style: { color: '#e8710a', letterSpacing: 1 } }, `${uiText('耗额度', 'Cost')} ${'●'.repeat(cost)}${'○'.repeat(4 - cost)}`)
              ))),
            option(highMem, setHighMem, uiText('大内存机器（High-RAM）', 'High-RAM machine'), uiText('A100/H100 大内存常无货（HTTP 503），数据集很大时再开', 'A100/H100 High-RAM is often out of stock (HTTP 503)'), 'agy-colab-highmem'),
            h('div', null,
              h('label', { htmlFor: 'agy-colab-name', style: { display: 'block', marginBottom: 3 } }, uiText('在列表里叫什么', 'Name in the list')),
              h('input', {
                id: 'agy-colab-name',
                className: 'agy-colab-input agy-ssh-pop-input',
                style: { maxWidth: 260 },
                value: name,
                disabled: Boolean(initialHost),
                spellCheck: false,
                autoComplete: 'off',
                placeholder: alias,
                onChange: ev => { setName(ev.target.value); setErrMsg(''); }
              }))
          ),
          // Step 4: Decoupled Antigravity remote account & advanced options
          h('div', { style: signedIn ? { display: 'flex', flexDirection: 'column', gap: 8 } : { opacity: 0.5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontWeight: 600 } }, uiText('4. Antigravity 远端账号（与 Colab / Drive 完全解耦）', '4. Remote Antigravity account (decoupled)')),
            h('div', { className: 'agy-colab-note-box', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              h('div', null, uiText('远端窗口可登录任意 Antigravity 账号，无需与本机、Colab 算力账号或 Google Drive 账号一致。', 'Sign in to any Antigravity account in the remote window, independent of local, Colab, and Drive accounts.')),
              option(keepSignIn === true, setKeepSignIn, uiText('记住这台主机的远端 Antigravity 登录', 'Remember remote Antigravity sign-in for this host'),
                uiText('正常关机时存到本机钥匙串，换新机器自动恢复，绝不写入 Drive。', 'Saves to macOS Keychain on shutdown and restores on next boot; never written to Drive.'), 'agy-colab-keep-signin'),
              Boolean(initialHost && keepSignIn) && h('div', null,
                smallBtn(busy === 'clearSignIn' ? uiText('清除中…', 'Clearing…') : uiText('清除已记住的远端登录', 'Clear saved remote sign-in'), () => void clearRemoteSignIn(), 'agy-colab-clear-signin'))
            ),
            h('details', null,
              h('summary', { style: { cursor: 'pointer', fontSize: 12 } }, uiText('更多运行选项', 'More runtime options')),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 } },
                option(installRequirements === true, setInstallRequirements, uiText('启动时安装 requirements.txt', 'Install requirements.txt at startup'), uiText('仅对可信项目启用。', 'For trusted projects only.'), 'agy-colab-install-requirements'),
                option(autoStop, setAutoStop, uiText('空闲 30 分钟后自动释放', 'Release after 30 idle minutes'), uiText('默认关闭，手动释放。', 'Off by default.'), 'agy-colab-auto-stop')))
          ),
          errMsg && h('div', { role: 'alert', className: 'agy-colab-err' }, errMsg)
        ),
        h('div', { className: 'agy-colab-modal-foot agy-ssh-dialog-foot' },
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-btn-ghost', disabled: Boolean(busy), onClick: onClose }, uiText('取消', 'Cancel')),
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-btn-ghost', 'data-testid': 'agy-colab-save', disabled: Boolean(busy) || !signedIn, onClick: () => void submit(false) },
            busy === 'save' ? uiText('保存中…', 'Saving…') : uiText('只保存', 'Save')),
          onConnect && h('button', { type: 'submit', className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', 'data-testid': 'agy-colab-connect', disabled: Boolean(busy) || !signedIn },
            busy === 'connect' ? uiText('保存中…', 'Saving…') : uiText('开机并连接', 'Start and connect'))
        )
      )
    );
    return renderOverlay(modalNode);
  }

  function ColabBootCard({ env, info, popoverPosition, onClose, onStart }) {
    const uiText = env.uiText;
    const [gpu, setGpu] = R.useState(info.gpu || 'T4');
    const [highMem, setHighMem] = R.useState(Boolean(info.highMem));
    const title = uiText(`启动 ${hideIdentity(info.host)}`, `Start ${hideIdentity(info.host)}`);
    const scarceHighMem = (gpu === 'A100' || gpu === 'H100') && highMem;
    const driveLabel = info.rcloneRemote
      ? uiText(`独立 Drive (rclone: ${info.rcloneRemote})`, `Independent Drive (rclone: ${info.rcloneRemote})`)
      : uiText('Colab 官方 Drive 挂载', 'Official Colab Drive mount');
    return renderCardContainer({
      popoverPosition,
      anchor: info.rect,
      onBackdropClick: onClose,
      children: ({ isPopover, style }) => h('form', {
        className: isPopover ? 'agy-ssh-popover' : 'agy-colab-modal agy-colab-modal-sm',
        role: 'dialog',
        'aria-modal': !isPopover ? 'true' : undefined,
        'aria-label': title,
        'data-testid': 'agy-colab-boot-card',
        style,
        onSubmit: ev => { ev.preventDefault(); onStart(info.host, info.configFile || '', gpu, highMem); },
        onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h('strong', null, title),
          !isPopover && h('button', { type: 'button', className: 'agy-colab-btn', style: { border: 0, height: 22, padding: '0 6px' }, 'aria-label': uiText('关闭', 'Close'), onClick: onClose }, '×')),
        h('select', { className: 'agy-colab-input agy-ssh-pop-input', 'aria-label': 'GPU', autoFocus: true, value: gpu, onChange: ev => setGpu(ev.target.value) },
          ['T4', 'L4', 'A100', 'H100', 'G4'].map(id => h('option', { value: id, key: id }, id))),
        h('label', { className: 'agy-colab-check agy-ssh-check', style: { marginTop: 2 } },
          h('input', { type: 'checkbox', checked: highMem, 'data-testid': 'agy-colab-boot-highmem', onChange: ev => setHighMem(ev.target.checked) }),
          h('span', null, uiText('大内存机器（High-RAM）', 'High-RAM machine'))),
        scarceHighMem && h('div', { className: 'agy-colab-sub agy-ssh-card-note', style: { color: '#b4570a' } }, uiText(
          `${gpu} 大内存经常无货（HTTP 503），连不上时可取消勾选或改选 L4 / T4。`,
          `${gpu} High-RAM is frequently out of stock (HTTP 503); uncheck it or try L4 / T4 if it fails.`
        )),
        h('div', { className: 'agy-colab-sub agy-ssh-card-note' }, `${uiText('挂载方式：', 'Drive: ')}${driveLabel}${info.driveFolder ? ` · ${info.driveFolder}` : ''}`),
        h('div', { className: 'agy-colab-sub agy-ssh-card-note' }, uiText('这次选择不改变默认配置，也不改变 Drive 工作目录。', 'This selection does not change your defaults or Drive folder.')),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 2 } },
          !isPopover && h('button', { className: 'agy-colab-btn', type: 'button', onClick: onClose }, uiText('取消', 'Cancel')),
          h('button', { className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', style: isPopover ? { width: '100%' } : undefined, type: 'submit' }, uiText('开机并连接', 'Start and connect')))
      )
    });
  }

  function ColabDriveCard({ env, info, popoverPosition, onClose, onContinue }) {
    const uiText = env.uiText;
    return renderCardContainer({
      popoverPosition,
      anchor: { left: (info.rect?.left || 12) - 8, bottom: info.rect?.bottom || 40 },
      onBackdropClick: undefined,
      children: ({ isPopover, style }) => h('div', {
        className: isPopover ? 'agy-ssh-popover' : 'agy-colab-modal agy-colab-modal-sm',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': uiText('连接 Google Drive', 'Connect Google Drive'),
        'data-testid': 'agy-colab-drive-card',
        style,
        onKeyDown: ev => { if (ev.key === 'Escape') onClose(); }
      },
        h('strong', { style: { fontSize: 13 } }, uiText('这台 Colab 机器要接上你的 Google Drive', 'This Colab runtime needs your Google Drive')),
        h('div', { className: 'agy-colab-sub agy-ssh-card-note' }, uiText(
          '在浏览器里允许 Google Drive 访问，再回这里点「已允许，继续」。如需挂独立 Drive 账号免每次点授权，可在「编辑」里切换为 rclone 独立挂载。点「稍后」不会关机，仍可能扣额度。',
          'Approve Google Drive access in the browser, then click "Allowed, continue". Use rclone in Edit to mount a separate Drive account without per-boot consent.'
        )),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-tab', onClick: () => { if (info.url) openExternal(info.url); } }, uiText('再打开授权页', 'Open page again')),
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-tab', onClick: onClose }, uiText('稍后', 'Later')),
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', autoFocus: true, onClick: () => onContinue(info.host) }, uiText('已允许，继续', 'Allowed, continue'))
        )
      )
    });
  }

  function ColabDetailCard({ env, info, runtime = {}, usage = null, canAct = true, popoverPosition, onClose, onSwitch, onAfterStop }) {
    const uiText = env.uiText;
    const [working, setWorking] = R.useState(false);
    const [error, setError] = R.useState('');
    const title = uiText(`Colab 机器 ${hideIdentity(info.host)}`, `Colab runtime ${hideIdentity(info.host)}`);
    // The default folder is named after the server.
    const driveFolder = hideHost(runtime.driveFolder || `agy-max/${info.host}`, info.host);
    const driveDesc = runtime.rcloneRemote
      ? `${uiText('独立 Drive', 'Independent')} (rclone: ${runtime.rcloneRemote}) · /content/drive/MyDrive/${driveFolder}`
      : `${uiText('官方挂载', 'Official')} · /content/drive/MyDrive/${driveFolder}`;
    const rows = [
      ['GPU', `${runtime.activeGpu || runtime.gpu || '—'}${runtime.highMem ? uiText(' · 大内存', ' · High-RAM') : ''}`],
      [uiText('状态', 'State'), runtime.uncertain ? uiText('待核对', 'Unconfirmed') : runtime.running ? uiText('运行中', 'Running') : uiText('未连接', 'Not connected')],
      [uiText('已运行', 'Uptime'), runtime.running && runtime.startedAt ? formatDuration(Date.now() - runtime.startedAt, uiText) : '—'],
      ['Drive', driveDesc],
      [uiText('Colab 算力', 'Colab compute'), usage
        ? uiText(`${usage.email ? `${hideIdentity(usage.email)} · ` : ''}剩 ${formatCu(usage.balance)} CU`, `${usage.email ? `${hideIdentity(usage.email)} · ` : ''}${formatCu(usage.balance)} CU left`)
        : '—'],
      [uiText('Antigravity', 'Antigravity'), runtime.keepSignIn ? uiText('独立账号（关机存钥匙串）', 'Decoupled (saved in Keychain)') : uiText('独立账号（手动登录）', 'Decoupled (manual sign-in)')]
    ];
    const stopHost = async () => {
      setWorking(true);
      setError('');
      try {
        const res = await env.request('colab.stop', { host: info.host }, 600000);
        if (!res?.ok) throw Error(res?.error || uiText('关机未完成', 'Stop did not finish'));
        await onAfterStop?.();
        onClose();
      } catch (err) {
        setError(err?.message || String(err));
      } finally {
        setWorking(false);
      }
    };
    return renderCardContainer({
      popoverPosition,
      anchor: { left: (info.rect?.left || 12) - 8, bottom: Math.min((globalThis.window?.innerHeight || 800) - 260, info.rect?.bottom || 40) },
      onBackdropClick: working ? undefined : onClose,
      children: ({ isPopover, style }) => h('div', {
        className: isPopover ? 'agy-ssh-popover' : 'agy-colab-modal agy-colab-modal-sm',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': title,
        'data-testid': 'agy-ssh-host-card',
        style,
        onKeyDown: ev => { if (ev.key === 'Escape' && !working) onClose(); }
      },
        h('strong', { style: { fontSize: 13 } }, title),
        h('div', { className: 'agy-ssh-card-kv', style: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 10px', fontSize: 12 } },
          rows.flatMap(([k, v]) => [h('span', { key: `${k}k`, style: { color: 'var(--muted-foreground)' } }, k), h('b', { key: `${k}v`, style: { wordBreak: 'break-all' } }, v)])),
        h('div', { className: 'agy-colab-sub agy-ssh-card-note' }, uiText(
          '关窗口不会立即关机。手动关机会先确认 Drive 写完再释放机器，避免丢数据或继续扣费。',
          'Closing the window does not stop the runtime. Manual stop flushes Drive before releasing.'
        )),
        error && h('div', { role: 'alert', className: 'agy-colab-err' }, error),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' } },
          h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-tab', disabled: working, onClick: onClose }, uiText('关闭', 'Close')),
          !canAct
            ? h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', onClick: () => { onClose(); onSwitch?.(info.host); } }, uiText('切换过去', 'Switch there'))
            : runtime.running
              ? h('button', {
                type: 'button',
                className: 'agy-colab-btn agy-ssh-pop-btn',
                autoFocus: true,
                disabled: working,
                style: { background: 'var(--error, #ef4444)', borderColor: 'var(--error, #ef4444)', color: '#fff' },
                onClick: () => void stopHost()
              }, working ? uiText('正在写完 Drive 并关机…', 'Flushing Drive and stopping…') : uiText('关机并释放', 'Stop and release'))
              : h('button', { type: 'button', className: 'agy-colab-btn agy-ssh-pop-btn', 'data-primary': '', autoFocus: true, onClick: () => { onClose(); onSwitch?.(info.host); } }, uiText('开机并连接', 'Start and connect'))
        )
      )
    });
  }

  function ColabErrorActions({ env, info, colabRow, curHost, working, setWorking, setError, onClose, onRefresh, onOpenBoot }) {
    const uiText = env.uiText;
    if (!colabRow || curHost) return null;
    const msg = String(info.message || '');
    const isLockError = /上次开机结果尚未确认|已阻止重复开机/.test(msg);
    const canSwitchGpu = !colabRow.colab?.running && /HTTP 50[234]|大内存|无货|没有这种 GPU|Allocation refused|暂时分配不出/.test(msg);
    const clearLock = async () => {
      setWorking(true);
      setError('');
      try {
        await env.request('colab.clearPending', { host: info.host }, 180000);
        await onRefresh?.();
        onClose();
        env.notify?.({ title: uiText('开机锁已解除', 'Allocation unlocked'), message: uiText('未申请机器。需要时再点开机。', 'No runtime requested. Start one when ready.') });
      } catch (err) {
        setError(err?.message || String(err));
      } finally {
        setWorking(false);
      }
    };
    return h(R.Fragment, null,
      canSwitchGpu && h('button', {
        type: 'button',
        className: 'agy-ssh-btn-ghost',
        'data-testid': 'agy-colab-switch-gpu',
        disabled: working,
        onClick: onOpenBoot
      }, uiText('换卡 / 关大内存', 'Change GPU / RAM')),
      isLockError && h('button', {
        type: 'button',
        className: 'agy-ssh-btn-ghost',
        'data-testid': 'agy-colab-clear-lock',
        disabled: working,
        onClick: () => void clearLock()
      }, working ? uiText('核对云端中…', 'Checking cloud…') : uiText('核对无机器并解锁', 'Verify & unlock'))
    );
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
                  type: 'button', className: 'agy-colab-btn', style: { height: 22, padding: '0 6px', fontSize: 11 },
                  onClick: () => void Promise.resolve(globalThis.navigator?.clipboard?.writeText?.(item.copyText))
                    .then(() => env.notify?.({ title: uiText('已复制规则', 'Copied'), message: item.copyText })).catch(() => {})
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

  // Dedicated "Colab GPU" tab in Antigravity Max (works standalone with or without ssh-remote).
  function ColabTabPage({ kit }) {
    const uiText = kit.uiText || kit.text || (zh => zh);
    const request = providerRequest(kit.env?.request || kit.request);
    const notify = kit.env?.notify || kit.notify;
    const env = { request, notify, uiText };
    const [list, setList] = R.useState(null);
    const [status, setStatus] = R.useState(null);
    const [driveInfo, setDriveInfo] = R.useState(null);
    const [busyHost, setBusyHost] = R.useState('');
    const [errMsg, setErrMsg] = R.useState('');
    const [dialogHost, setDialogHost] = R.useState(null); // null | '' (new) | alias (edit)
    const [bootTarget, setBootTarget] = R.useState(null);
    const [driveCard, setDriveCard] = R.useState(null);
    const [diagHost, setDiagHost] = R.useState('');

    const loadAll = async () => {
      try {
        const res = await request('colab.list', {}, 15000);
        setList(res);
      } catch (err) {
        setErrMsg(err?.message || String(err));
      }
      void request('colab.status', { includeEmail: true }, 30000).then(st => setStatus(st)).catch(() => {});
      void request('colab.driveInfo', { probeQuota: true }, 20000).then(d => setDriveInfo(d)).catch(() => {});
    };
    R.useEffect(() => {
      ensureStyles(globalThis.document);
      void loadAll();
      const fn = () => { void loadAll(); };
      refreshListeners.add(fn);
      return () => refreshListeners.delete(fn);
    }, []);

    const connectHost = async (host, _cfg, gpu, highMem) => {
      setBootTarget(null);
      setBusyHost(host);
      setErrMsg('');
      try {
        const res = await request('colab.connect', { host, ...(gpu ? { gpu } : {}), ...(typeof highMem === 'boolean' ? { highMem } : {}) }, 960000);
        if (!res?.ok) throw Error(res?.message || uiText('连接失败或已取消', 'Connection failed or cancelled'));
        if (res?.needsDriveConsent) {
          openExternal(res.needsDriveConsent);
          setDriveCard({ host, url: res.needsDriveConsent });
        }
        await loadAll();
      } catch (err) {
        const msg = err?.message || String(err);
        setErrMsg(hideHost(`${host}: ${msg}`, host));
        notify?.({ title: uiText(`连不上 ${hideIdentity(host)}`, `Couldn't connect to ${hideIdentity(host)}`), message: hideHost(msg.split('\n')[0], host).slice(0, 160) });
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
        if (res?.mounted) { await connectHost(host); return; }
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
        notify?.({ title: uiText(`已释放 ${hideIdentity(host)}`, `Released ${hideIdentity(host)}`), message: uiText('Drive 已刷盘卸载并关机', 'Drive flushed and runtime stopped') });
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

    const hosts = list?.hosts || [];
    const usage = status?.signedIn ? status : list?.usage;
    const readyRemotes = (driveInfo?.remotes || []).filter(r => r.ready);
    const firstRemote = readyRemotes[0];
    const remoteQuota = firstRemote?.quota?.free ? uiText(`剩 ${formatBytes(firstRemote.quota.free)}`, `${formatBytes(firstRemote.quota.free)} free`) : '';

    return h('div', { className: 'agy-colab-page', 'data-testid': 'agy-colab-tab-page' },
      h('div', { className: 'agy-colab-head' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          colabMark(20),
          h('strong', { style: { fontSize: 15 } }, 'Google Colab GPU')),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('button', { type: 'button', className: 'agy-colab-btn', onClick: () => void loadAll() }, uiText('刷新', 'Refresh')),
          h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', 'data-testid': 'agy-colab-tab-add', onClick: () => setDialogHost('') }, uiText('+ 新增 Colab 主机', '+ Add Colab host'))
        )
      ),
      // 3-account decoupled architecture overview
      h('div', { className: 'agy-colab-tri', 'data-testid': 'agy-colab-account-tri' },
        h('div', { className: 'agy-colab-tri-card' },
          h('div', { className: 'agy-colab-tri-kicker' },
            h('span', null, uiText('① Colab 算力账号', '① Colab compute')),
            h('button', { type: 'button', className: 'agy-colab-btn', style: { height: 20, padding: '0 6px', fontSize: 11 }, onClick: () => setDialogHost('') },
              usage && Number.isFinite(usage.balance) ? uiText('管理/切换', 'Switch') : uiText('登录', 'Sign in'))),
          h('div', { className: 'agy-colab-tri-val' },
            status?.supported === false ? uiText('仅支持 macOS', 'macOS only')
              : usage && Number.isFinite(usage.balance)
                ? (hideIdentity(usage.email) || uiText('已登录 Colab', 'Signed in'))
                : status && !status.signedIn ? uiText('未登录', 'Not signed in') : uiText('检查中…', 'Checking…')),
          h('div', { className: 'agy-colab-sub' },
            usage && Number.isFinite(usage.balance)
              ? uiText(`余 ${formatCu(usage.balance)} CU · ${Number(usage.ratePerHour || 0).toFixed(2)} CU/小时`, `${formatCu(usage.balance)} CU left · ${Number(usage.ratePerHour || 0).toFixed(2)}/h`)
              : uiText('负责分配 GPU 与计算单元', 'Allocates GPUs & bills CU'))),
        h('div', { className: 'agy-colab-tri-card' },
          h('div', { className: 'agy-colab-tri-kicker' },
            h('span', null, uiText('② Google Drive 存储', '② Google Drive')),
            h('span', { className: 'agy-colab-pill', 'data-drive': readyRemotes.length ? '' : undefined },
              readyRemotes.length ? uiText('支持独立账号', 'Decoupled ready') : uiText('官方挂载', 'Official'))),
          h('div', { className: 'agy-colab-tri-val' },
            firstRemote ? `rclone: ${firstRemote.name}${remoteQuota ? ` (${remoteQuota})` : ''}` : uiText('Colab 官方挂载', 'Official mount')),
          h('div', { className: 'agy-colab-sub' },
            readyRemotes.length
              ? uiText('可在主机「编辑」中选用独立 Drive，与 Colab / Antigravity 解耦', 'Pick an independent rclone Drive per host in Edit')
              : uiText('每台主机必配 Drive 工作目录；装 rclone 可挂独立 Drive 账号', 'Every host mounts Drive; install rclone for a separate Drive account'))),
        h('div', { className: 'agy-colab-tri-card' },
          h('div', { className: 'agy-colab-tri-kicker' },
            h('span', null, uiText('③ Antigravity 账号', '③ Antigravity')),
            h('span', { className: 'agy-colab-pill', 'data-on': '' }, uiText('完全解耦', 'Decoupled'))),
          h('div', { className: 'agy-colab-tri-val' }, uiText('按主机独立登录', 'Independent per host')),
          h('div', { className: 'agy-colab-sub' }, uiText('远端窗口可登任意账号，关机可存入本机钥匙串不进 Drive', 'Sign in to any account remotely; optional Keychain save')))
      ),
      errMsg && h('div', { className: 'agy-colab-err', role: 'alert' }, errMsg),
      hosts.length === 0
        ? h('div', { className: 'agy-colab-sub', style: { padding: '12px 4px' } }, uiText('还没有保存 Colab 主机，点击右上角「+ 新增 Colab 主机」添加一台。', 'No Colab hosts yet. Click "+ Add Colab host" to create one.'))
        : h('div', { className: 'agy-colab-cards' }, hosts.map(item => {
          const busy = busyHost === item.alias || item.connecting;
          return h('div', { key: item.alias, className: 'agy-colab-card', 'data-testid': 'agy-colab-tab-row', 'data-host': item.alias },
            h('div', { className: 'agy-colab-card-head' },
              colabMark(15),
              h('span', { className: 'agy-colab-card-title' }, hideIdentity(item.alias)),
              h('span', { className: 'agy-colab-pill' }, `${item.activeGpu || item.gpu}${item.highMem ? uiText(' · 大内存', ' · High-RAM') : ''}`),
              h('span', { className: 'agy-colab-pill', 'data-on': item.running ? '' : undefined },
                busy ? uiText('连接中…', 'Connecting…') : item.uncertain ? uiText('待核对', 'Unconfirmed') : item.running ? uiText('运行中', 'Running') : uiText('未连接', 'Not connected')),
              h('span', { className: 'agy-colab-pill', 'data-drive': item.rcloneRemote ? '' : undefined },
                item.rcloneRemote ? uiText(`独立 Drive: ${item.rcloneRemote}`, `Drive: ${item.rcloneRemote}`) : uiText('Colab 官方 Drive', 'Official Drive')),
              item.keepSignIn && h('span', { className: 'agy-colab-pill' }, uiText('记住远端登录', 'Saved sign-in')),
              item.allocationPending && h('span', { className: 'agy-colab-pill', 'data-warn': '' }, uiText('防重锁定中', 'Lock pending')),
              h('div', { className: 'agy-colab-actions' },
                item.allocationPending && h('button', { type: 'button', className: 'agy-colab-btn', disabled: busy, onClick: () => void clearLock(item.alias) }, uiText('核对解锁', 'Unlock')),
                h('button', { type: 'button', className: 'agy-colab-btn', disabled: busy, onClick: () => setDiagHost(item.alias) }, uiText('一键体检', 'Diagnose')),
                h('button', { type: 'button', className: 'agy-colab-btn', disabled: busy, onClick: () => setDialogHost(item.alias) }, uiText('编辑', 'Edit')),
                item.running
                  ? h(R.Fragment, null,
                    h('button', { type: 'button', className: 'agy-colab-btn', 'data-primary': '', disabled: busy, onClick: () => void connectHost(item.alias) }, item.open ? uiText('切换窗口', 'Focus') : uiText('连接窗口', 'Connect')),
                    h('button', { type: 'button', className: 'agy-colab-btn', 'data-danger': '', disabled: busy, onClick: () => void stopHost(item.alias) }, uiText('关机释放', 'Stop')))
                  : h('button', {
                    type: 'button',
                    className: 'agy-colab-btn',
                    'data-primary': '',
                    disabled: busy,
                    onClick: () => setBootTarget({
                      host: item.alias,
                      configFile: item.configFile,
                      gpu: item.gpu,
                      highMem: Boolean(item.highMem),
                      rcloneRemote: item.rcloneRemote || '',
                      driveFolder: item.driveFolder || ''
                    })
                  }, uiText('开机并连接', 'Start'))
              )
            ),
            h('div', { className: 'agy-colab-sub' }, `Drive: /content/drive/MyDrive/${hideHost(item.driveFolder || `agy-max/${item.alias}`, item.alias)}`),
            item.lastError?.message && h('div', { className: 'agy-colab-err' }, `${uiText('最近报错：', 'Last error: ')}${hideHost(item.lastError.message.split('\n')[0], item.alias)}`)
          );
        })),
      dialogHost !== null && h(ColabDialog, {
        env,
        initialHost: dialogHost,
        knownHosts: hosts,
        onClose: () => setDialogHost(null),
        onSaved: loadAll,
        onConnect: (alias, cfg, gpu, hm) => void connectHost(alias, cfg, gpu, hm)
      }),
      bootTarget && h(ColabBootCard, { env, info: bootTarget, onClose: () => setBootTarget(null), onStart: (host, cfg, gpu, hm) => void connectHost(host, cfg, gpu, hm) }),
      driveCard && h(ColabDriveCard, { env, info: driveCard, onClose: () => setDriveCard(null), onContinue: host => void continueMount(host) }),
      diagHost && h(ColabDiagnoseDialog, { env, host: diagHost, onClose: () => setDiagHost(''), onRefresh: loadAll })
    );
  }

  // Standalone sidebar controller: only mounts its own sidebar section when ssh-remote is NOT installed.
  function createColabController(env) {
    env = { ...env, request:providerRequest(env.request) };
    const doc = globalThis.document;
    const uiText = env.uiText || (zh => zh);
    const SIDEBAR_SEL = '[role="navigation"][aria-label="Sidebar"],[role="navigation"][data-agy-original-aria-label="Sidebar"],[role="navigation"][aria-label="侧边栏"],[role="navigation"][aria-label="側邊欄"]';
    let disposed = false;
    let enabled = true;
    let state = { hosts: [], usage: null, currentHost: '' };
    let lowBalanceNotified = false;
    const listeners = new Set();
    const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch {} } };

    const styleEl = ensureStyles(doc);
    const refresh = async () => {
      if (disposed || !enabled) return;
      try {
        const res = await env.request('colab.list', {}, 10000);
        if (res?.ok) {
          state = res;
          const u = res.usage;
          if (u && u.balance < 50 && !res.currentHost && !lowBalanceNotified && (res.hosts || []).some(item => item.open)) {
            lowBalanceNotified = true;
            const hours = u.ratePerHour > 0 ? Math.floor(u.balance / u.ratePerHour) : 0;
            env.notify?.({
              title: uiText(`Colab 额度只剩 ${formatCu(u.balance)} CU`, `Colab has ${formatCu(u.balance)} compute units left`),
              message: uiText(`${hours ? `按当前速度约可跑 ${hours} 小时，` : ''}用完后训练会中断。`, `${hours ? `About ${hours} h left. ` : ''}Running training stops when units run out.`)
            });
          }
          emit();
        }
      } catch {}
    };

    globalThis.__agyColabExpired = items => {
      if (!Array.isArray(items) || !items.length) return;
      env.notify?.({
        title: uiText('Colab 运行时已结束', 'Colab runtime ended'),
        message: items.map(({ alias, driveFolder }) => hideHost(`${alias}: Drive / ${driveFolder}`, alias)).join('\n')
      });
      void refresh();
    };
    globalThis.__agyColabCleanupWarning = message => env.notify?.({
      title: uiText('Colab 卸载保留了部分数据', 'Some Colab data was kept during uninstall'),
      message
    });
    globalThis.__agyColabRefresh = () => { void refresh(); notifyColabRefresh(); };
    globalThis.__agyColabProgress = () => { void refresh(); notifyColabRefresh(); };

    function StandaloneSection() {
      const [, force] = R.useState(0);
      R.useEffect(() => {
        const fn = () => force(n => n + 1);
        listeners.add(fn);
        return () => listeners.delete(fn);
      }, []);
      // Defer to ssh-remote's unified sidebar list whenever ssh-remote's sidebar is active.
      if (!enabled || bus?.getService?.('ssh-sidebar')?.isActive?.() || env.options?.()?.colabSidebar === false) return null;
      if (!state.hosts?.length && !state.supported) return null;
      return h('section', { className: 'agy-colab-sec', 'data-testid': 'agy-colab-standalone-sidebar', 'aria-label': 'Google Colab' },
        h('div', { className: 'agy-colab-sec-head' },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5 } }, colabMark(12), 'Colab GPU'),
          h('button', {
            type: 'button', className: 'agy-colab-btn', style: { height: 20, padding: '0 6px', fontSize: 11 },
            onClick: () => env.openManagementTab?.('colab')
          }, uiText('管理', 'Manage'))),
        (state.hosts || []).map(item => h('button', {
          key: item.alias,
          type: 'button',
          className: 'agy-colab-row',
          'data-host': item.alias,
          onClick: () => env.openManagementTab?.('colab')
        },
          colabMark(13),
          h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, hideIdentity(item.alias)),
          h('span', { className: 'agy-colab-sub' }, item.running ? uiText('运行中', 'On') : item.gpu)
        ))
      );
    }

    function mountSidebar() {
      if (!env.renderRoot || !doc?.querySelector) return;
      const show = enabled && !bus?.getService?.('ssh-sidebar')?.isActive?.() && env.options?.()?.colabSidebar !== false;
      const navBlock = show ? doc.querySelector(SIDEBAR_SEL)?.querySelector?.('[data-testid="sidebar-navigation-items"]') : null;
      if (navBlock?.parentElement) env.renderRoot('colab-sidebar', navBlock.parentElement, null, navBlock, h(StandaloneSection), 'colab-sidebar');
      else env.dropRoot?.('colab-sidebar');
    }

    const offBus = bus?.subscribe?.(() => { mountSidebar(); emit(); }) || (() => {});
    const timer = setInterval(() => { if (enabled && doc?.visibilityState !== 'hidden') void refresh(); }, 30000);

    function sync(opts = {}) {
      if (disposed) return;
      enabled = typeof opts.enabled === 'boolean' ? opts.enabled : Boolean(env.options?.()?.enabled !== false);
      mountSidebar();
      if (enabled) void refresh();
      emit();
    }

    return {
      syncOptions: () => sync(),
      syncDom: () => mountSidebar(),
      dispose() {
        disposed = true;
        enabled = false;
        offBus();
        clearInterval(timer);
        delete globalThis.__agyColabExpired;
        delete globalThis.__agyColabCleanupWarning;
        delete globalThis.__agyColabRefresh;
        delete globalThis.__agyColabProgress;
        env.dropRoot?.('colab-sidebar');
        styleEl?.remove?.();
        listeners.clear();
      }
    };
  }

  if (bus) {
    const colabUiApi = {
      mark: colabMark,
      formatCu,
      Dialog: ColabDialog,
      BootCard: ColabBootCard,
      DriveCard: ColabDriveCard,
      DetailCard: ColabDetailCard,
      ErrorActions: ColabErrorActions,
      diagnoseAction: {
        id: 'clearColabLock',
        testId: 'agy-diag-clear-colab-lock',
        label: uiText => uiText('核对并解除开机锁', 'Verify & unlock'),
        busyLabel: uiText => uiText('核对解锁中…', 'Unlocking…'),
        run: (request, host) => request('colab.clearPending', { host }, 180000)
      }
    };
    const offService = bus.registerService('colab', 'colab-ui', colabUiApi);
    bus.track('colab', offService);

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

    const offSettings = bus.registerSettingsGroup('colab', {
      id: 'colab',
      order: 85,
      groups: [{
        id: 'main',
        label: '',
        render: (kit, ctx) => ctx.settingsSection('Google Colab', kit.h(ctx.TP, null,
          ctx.toggle('colabSidebar', kit.text('未装 SSH 插件时显示独立侧栏', 'Standalone sidebar when SSH plugin is absent'),
            kit.text('装有 SSH 服务器插件时会自动融入统一服务器列表；未安装时在侧栏单独显示 Colab GPU。', 'Automatically integrates into the SSH Servers list when installed; shows its own sidebar section otherwise.'))
        ))
      }]
    });
    bus.track('colab', offSettings);
  }
})();
