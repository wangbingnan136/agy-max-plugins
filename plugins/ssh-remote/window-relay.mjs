import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// Antigravity's connect() error codes (English text follows as the detail line).
const NATIVE_ERRORS = {
  CONNECTION_FAILED: '连不上服务器：可能已关机、网络不通，或地址、端口、跳板机有误。',
  CONNECTION_CLOSED: 'SSH 连接被断开了，检查网络后重试。',
  AUTH_FAILED: '登录被拒绝：密码或密钥不对，或服务器不接受这把密钥。',
  HOSTKEY_REJECTED: '服务器指纹和上次记下的不同（重装过系统或换了机器？），先在终端里 ssh 一次确认。',
  INSTALL_FAILED: '没能在服务器上安装 Antigravity 服务：检查服务器磁盘空间和网络。',
  LS_START_FAILED: 'Antigravity 服务在服务器上没能启动。',
  UNSUPPORTED_HOST: '目前只支持 Linux 服务器。',
  FORWARDING_PROHIBITED: '服务器禁止了端口转发（sshd 的 AllowTcpForwarding）。',
  SSH_CONFIG_INVALID: '~/.ssh/config 有错误，ssh 读不了。'
};

export function readJsonSafe(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  try {
    renameSync(tmp, filePath);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

export function parseSshConfigHosts(content = '') {
  const lines = String(content || '').split(/\r?\n/);
  const hosts = [];
  // Includes, conditional blocks and wildcard proxies can affect more than one alias.
  // Leave ambiguous configurations to explicit checks instead of starting a paid proxy.
  let indirectProxy = false;
  const conditionalHosts = new Set();
  let current = null;
  const flush = () => {
    if (current && !current.conditional && current.aliases.length) {
      for (const alias of current.aliases) {
        if (!alias || /[*?!]/.test(alias)) continue;
        hosts.push({
          alias,
          hostName: current.hostName,
          user: current.user,
          port: current.port,
          proxyCommand: current.proxyCommand
        });
      }
    }
    current = null;
  };
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim().replace(/^"(.*)"$/, '$1');
    const isProxy = (key === 'proxycommand' || key === 'proxyjump') && !/^none$/i.test(val);
    if (key === 'include' || (isProxy && (!current || current.aliases.some(alias => /[*?!]/.test(alias))))) {
      indirectProxy = true;
    }
    if (key === 'host') {
      flush();
      current = { aliases: val.split(/\s+/).filter(Boolean), hostName: '', user: '', port: 0, proxyCommand: false };
      continue;
    }
    if (key === 'match') {
      flush();
      // Match starts a new block, independent of the preceding Host. Only an exact
      // originalhost list can be scoped safely without evaluating SSH directives.
      const exact = /^originalhost\s+([a-z0-9_.-]+(?:,[a-z0-9_.-]+)*)$/i.exec(val);
      if (exact) {
        current = { aliases: exact[1].split(','), conditional: true, proxyCommand: true };
        for (const alias of current.aliases) conditionalHosts.add(alias.toLowerCase());
      } else indirectProxy = true;
      continue;
    }
    if (!current) continue;
    if (key === 'hostname' && !current.hostName) current.hostName = val;
    else if (key === 'user' && !current.user) current.user = val;
    else if (isProxy) current.proxyCommand = true;
    else if (key === 'port' && !current.port) {
      const p = Number(val);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) current.port = p;
    }
  }
  flush();
  // ssh reads every block that names the alias and keeps the first value of each option.
  const merged = new Map();
  for (const item of hosts) {
    const prev = merged.get(item.alias);
    merged.set(item.alias, prev ? {
      alias: item.alias,
      hostName: prev.hostName || item.hostName,
      user: prev.user || item.user,
      port: prev.port || item.port,
      proxyCommand: prev.proxyCommand || item.proxyCommand
    } : item);
  }
  return [...merged.values()].map(({ hostName, port, ...item }) => ({ ...item, host: hostName || item.alias, port: port || 22, proxyCommand: indirectProxy || conditionalHosts.has(item.alias.toLowerCase()) || item.proxyCommand }));
}

export function listLocalSshConfigHosts({ home = homedir() } = {}) {
  const cfgPath = join(home, '.ssh', 'config');
  try {
    // Read directly (no lstat pre-check): avoids a check-then-read race and allows dotfile-symlinked configs.
    return parseSshConfigHosts(readFileSync(cfgPath, 'utf8'));
  } catch {
    return [];
  }
}

export function readRecentAppSshHosts(userDataDir) {
  if (!userDataDir) return [];
  const out = [];
  const seen = new Set();
  const pushHost = (host, configFile = '') => {
    const h = typeof host === 'string' ? host.trim() : '';
    if (!h || h.length > 255) return;
    if (seen.has(h)) {
      if (typeof configFile === 'string' && configFile.trim()) out.find(row => row.host === h).configFile ||= configFile.trim();
      return;
    }
    seen.add(h);
    out.push({
      host: h,
      configFile: typeof configFile === 'string' ? configFile.trim() : ''
    });
  };

  const winState = readJsonSafe(join(userDataDir, 'ssh_windows.json'), null);
  for (const w of Array.isArray(winState?.windows) ? winState.windows : []) {
    pushHost(w?.host, w?.configFile);
  }

  const storage = readJsonSafe(join(userDataDir, 'app_storage.json'), null);
  if (storage && typeof storage === 'object') {
    let recent = storage['ssh.recentConnections'];
    if (typeof recent === 'string') {
      try { recent = JSON.parse(recent); } catch { recent = null; }
    }
    for (const item of Array.isArray(recent) ? recent : []) {
      pushHost(item?.host, item?.configFile);
    }
    let legacyHosts = storage['ssh.recentHosts'];
    if (typeof legacyHosts === 'string') {
      try { legacyHosts = JSON.parse(legacyHosts); } catch { legacyHosts = null; }
    }
    for (const h of Array.isArray(legacyHosts) ? legacyHosts : []) {
      pushHost(h, '');
    }
  }
  return out;
}

export function createSshTabsStore({ filePath }) {
  function loadRaw() {
    const parsed = readJsonSafe(filePath, { format: 1, tabs: [] });
    return Array.isArray(parsed?.tabs) ? parsed.tabs : [];
  }

  function sanitizeTabs(list) {
    const seen = new Set();
    const clean = [];
    for (const item of Array.isArray(list) ? list : []) {
      const host = typeof item?.host === 'string' ? item.host.trim() : '';
      if (!host || host.length > 255 || seen.has(host)) continue;
      seen.add(host);
      clean.push({
        host,
        configFile: typeof item?.configFile === 'string' ? item.configFile.trim() : '',
        pinned: Boolean(item?.pinned),
        ...(item?.ignoreAccount ? { ignoreAccount: true } : {}),
        updatedAtMs: Number(item?.updatedAtMs) || Date.now()
      });
    }
    return clean;
  }

  function list() {
    return sanitizeTabs(loadRaw());
  }

  function save(tabs) {
    const clean = sanitizeTabs(tabs);
    writeJsonAtomic(filePath, { format: 1, tabs: clean });
    return clean;
  }

  function upsert(host, { configFile, pinned, ignoreAccount } = {}) {
    const cleanHost = String(host || '').trim();
    if (!cleanHost) return list();
    const cur = list();
    const idx = cur.findIndex(t => t.host === cleanHost);
    if (idx >= 0) {
      cur[idx] = {
        ...cur[idx],
        ...(typeof configFile === 'string' && configFile ? { configFile: configFile.trim() } : {}),
        ...(typeof pinned === 'boolean' ? { pinned } : {}),
        ...(typeof ignoreAccount === 'boolean' ? { ignoreAccount } : {}),
        updatedAtMs: Date.now()
      };
    } else {
      cur.push({
        host: cleanHost,
        configFile: typeof configFile === 'string' ? configFile.trim() : '',
        pinned: Boolean(pinned),
        ...(ignoreAccount ? { ignoreAccount: true } : {}),
        updatedAtMs: Date.now()
      });
    }
    return save(cur);
  }

  function setPinned(host, pinned) {
    return upsert(host, { pinned: Boolean(pinned) });
  }

  function remove(host, { forceUnpin = false } = {}) {
    const cleanHost = String(host || '').trim();
    const cur = list();
    const next = cur.filter(t => {
      if (t.host !== cleanHost) return true;
      return !forceUnpin && t.pinned;
    });
    return save(next);
  }

  return { list, save, upsert, setPinned, remove };
}

const NATIVE_CONNECT_IDLE_TIMEOUT_MS = 90000;
const NATIVE_CONNECT_INSTALL_TIMEOUT_MS = 900000;
const NATIVE_CONNECT_EVAL_TIMEOUT_MS = 930000;

// Builds a renderer expression that calls Antigravity's native sshRemote.connect with onProgress,
// relays download/upload stages to the sidebar progress bar, and extends the deadline during server install.
export function buildNativeConnectExpr(host, configFile = '', {
  optional = true,
  idleTimeoutMs = NATIVE_CONNECT_IDLE_TIMEOUT_MS,
  installTimeoutMs = NATIVE_CONNECT_INSTALL_TIMEOUT_MS
} = {}) {
  const hostJson = JSON.stringify(host);
  const optsJson = JSON.stringify(configFile ? { configFile } : {});
  const call = optional ? 'globalThis.sshRemote?.connect?.(' : 'globalThis.sshRemote.connect(';
  return `(()=>{const _h=${hostJson},_o=${optsJson};let _st='connect',_t,_r;`
    + `const _p=m=>{const s=String(m||'');`
    + `const k=/Uploading/i.test(s)?'serverUpload':/Downloading|Waiting for another window|Replacing an invalid/i.test(s)?'serverDownload':/Starting|Connecting to the running|Connecting to the Antigravity|Installed/i.test(s)?'connect':_st;`
    + `_st=k;globalThis.__agySshTabsProgress?.({host:_h,stage:k,detail:''});_arm();};`
    + `const _arm=()=>{clearTimeout(_t);const ms=_st==='serverDownload'||_st==='serverUpload'?${Number(installTimeoutMs)}:${Number(idleTimeoutMs)};`
    + `_t=setTimeout(()=>_r?.(new Error('AGY_SSH_TIMEOUT:'+_st+':'+Math.round(ms/1000))),ms);};`
    + `_o.onProgress=_p;const _c=${call}_h,_o);`
    + `if(!_c||typeof _c.then!=='function')return _c;`
    + `_arm();return Promise.race([Promise.resolve(_c).finally(()=>clearTimeout(_t)),new Promise((_,rej)=>{_r=rej;})]);})()`;
}

function formatNativeConnectTimeout(host, error) {
  const msg = String(error?.message || '');
  const match = msg.match(/AGY_SSH_TIMEOUT:([A-Za-z]+):(\d+)/);
  if (match) {
    const [, stage, sec] = match;
    if (stage === 'serverDownload' || stage === 'serverUpload') {
      return Error(`${host} 远端服务安装超时（已等待 ${sec} 秒）：请检查服务器磁盘空间和网络后重试。`);
    }
    return Error(`${host} ${sec} 秒内没有连上：服务器可能已关机或网络很慢。如果还开着密码框，输完后窗口会自己出现。`);
  }
  if (/超时|timeout/i.test(msg)) {
    return Error(`${host} 连接超时：服务器可能已关机或网络很慢。如果还开着密码框，输完后窗口会自己出现。`);
  }
  return error;
}

export function createWindowRelay({
  signal,
  hubWindows,
  tabsStore,
  validateDestination,
  home = homedir(),
  userDataDir = '',
  syncRemote,
  checkRemoteStatus,
  prepareRemote,
  ensureRemoteServer = null,
  ensureRemoteNode = null,
  prestageRemoteServer = null,
  canPrestage = () => true,
  localServerVersion = () => '',
  verifySignInTunnel = null,
  recoveringHosts = () => [],
  tunnelStateOf = () => 'off',
  lastRecoveryAt = () => 0,
  restartStaleServer,
  // Optional external Colab runtime provider (supplied by the independent `colab` plugin via ctx.use('colab')).
  colab = null,
  // Local Windows WSL distributions (wsl-hosts.mjs): discovered on Windows only.
  wslHosts = null,
  // (host, stage, detail): 'colab' | 'prepare' | 'serverDownload' | 'serverUpload' | 'nodeDownload' | 'nodeUpload' | 'connect' | 'window' | 'sync' | 'restart' | 'done'.
  onProgress = () => {},
  hiddenHosts = () => [], // servers the user hid in the server manager; left out of the + SSH list
  sleep = ms => new Promise(r => setTimeout(r, ms))
}) {
  const getColab = () => (typeof colab === 'function' ? colab() : colab) || null;
  const connectingHosts = new Set();
  const pendingConnections = new Map();
  const closedUnpinnedHosts = new Set();
  const upgradingHosts = new Set();
  const serverVersions = new Map(); // host -> newest running remote hub server version
  const maxVersions = new Map(); // host -> Antigravity Max version installed on the server
  const maxDisabled = new Set(); // hosts where remote Antigravity Max is installed but disabled
  const checkingStatus = new Map(); // host -> in-flight read-only version probe
  const statusCheckedAt = new Map(); // host -> timestamp of last status probe
  const restartedHosts = new Set(); // at most one automatic server restart per host per session
  const prestagedVersions = new Map(); // host -> version already pre-staged on disk for instant restart
  const staging = new Map(); // runtime + version -> the one in-flight upload
  const signInErrors = new Map(); // host -> { message, at }
  const runtimes = new Map();
  function runtimeFor(host, win = findHostWindow(host)) {
    const key = win ? JSON.stringify([host, win.targetId, win.origin || '']) : '';
    if (runtimes.get(host) !== key) {
      if (runtimes.has(host)) {
        for (const cache of [checkingStatus, statusCheckedAt, prestagedVersions, signInErrors, serverVersions, maxVersions, maxDisabled]) {
          cache.delete(host);
        }
      }
      if (key) runtimes.set(host, key);
      else runtimes.delete(host);
    }
    return key;
  }
  const emails = new Map(); // targetId -> signed-in Google account shown by that window ('' if checked and unsigned)
  let emailsCheckedAt = 0;

  const isOlderVersion = (a, b) => {
    const x = String(a || '').split('.').map(Number);
    const y = String(b || '').split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d < 0;
    }
    return false;
  };

  function stageServer(host, version, background) {
    signal?.throwIfAborted();
    const runtime = runtimeFor(host);
    if (!runtime) return Promise.resolve(null);
    const key = JSON.stringify([runtime, version]);
    if (staging.has(key)) return staging.get(key);
    const job = Promise.resolve().then(() => {
      signal?.throwIfAborted();
      if (runtimeFor(host) !== runtime) return null;
      return prestageRemoteServer(host, version, { background });
    }).then(result => {
      signal?.throwIfAborted();
      if (result?.installed && runtimeFor(host) === runtime) {
        prestagedVersions.set(host, version);
      }
      return result;
    }).finally(() => {
      staging.delete(key);
      broadcastRefresh();
    });
    staging.set(key, job);
    return job;
  }

  function schedulePrestage(host) {
    if (!prestageRemoteServer || signal?.aborted || upgradingHosts.has(host) || !canPrestage(host)) return;
    const target = localServerVersion();
    const remote = serverVersions.get(host);
    if (!remote || !target || !isOlderVersion(remote, target) || prestagedVersions.get(host) === target) return;
    void stageServer(host, target, true).catch(() => {});
  }

  // An ordinary staging failure can fall back to native installation. Unloading cancels the entire operation.
  async function bestEffort(work) {
    signal?.throwIfAborted();
    try { await work(); }
    catch (error) {
      if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') throw error;
    }
    signal?.throwIfAborted();
  }

  function getHubList() {
    return typeof hubWindows?.list === 'function' ? hubWindows.list() : [];
  }

  // Each window's page reports the account its own language server is signed in to.
  async function refreshAccounts() {
    if (Date.now() - emailsCheckedAt < 4000) return;
    emailsCheckedAt = Date.now();
    let changed = false;
    const windows = getHubList();
    await Promise.all(windows.map(async win => {
      const email = await hubWindows.evalIn(win.targetId, 'globalThis.__agyNativeAdapter?.capabilities?.()?.email||""', { timeout: 1500 }).catch(() => null);
      if (email === null) return;
      const next = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!emails.has(win.targetId) || emails.get(win.targetId) !== next) changed = true;
      emails.set(win.targetId, next);
      if (next && win.sshHost && signInErrors.delete(win.sshHost)) changed = true;
    }));
    for (const id of emails.keys()) if (!windows.some(win => win.targetId === id)) emails.delete(id);
    if (changed) broadcastRefresh();
  }

  function findLocalWindow(list = getHubList()) {
    return list.find(w => !w.sshHost && w.sshKind !== 'ssh') || null;
  }

  function findHostWindow(host, list = getHubList()) {
    return list.find(w => w.sshHost === host) || null;
  }

  // A restored window can keep its targetId while changing servers. Snapshot the
  // origin before awaiting transfers or OAuth checks and recheck before acting.
  function guardWindow(target) {
    const { targetId, sshHost, origin } = target;
    const current = () => !signal?.aborted && getHubList().some(win =>
      win.targetId === targetId && win.sshHost === sshHost && win.origin === origin);
    const check = () => {
      signal?.throwIfAborted();
      if (!current()) throw Error('SSH 窗口已切换或关闭，请在当前窗口重试。');
    };
    return { current, check };
  }

  function broadcastRefresh() {
    if (signal?.aborted) return;
    const list = getHubList();
    for (const win of list) {
      void hubWindows.evalIn?.(win.targetId, 'globalThis.__agySshTabsRefresh?.()', { awaitPromise: false }).catch(() => {});
    }
  }

  async function readWindowBounds(targetId) {
    if (!targetId) return null;
    try {
      const info = await hubWindows.cdpSend(targetId, 'Browser.getWindowForTarget', { targetId });
      if (info?.bounds && typeof info.bounds === 'object') {
        return {
          left: info.bounds.left,
          top: info.bounds.top,
          width: info.bounds.width,
          height: info.bounds.height,
          windowState: info.bounds.windowState || 'normal'
        };
      }
    } catch { /* BaseWindow or older target: fall back to DOM metrics. */ }
    try {
      const dom = await hubWindows.evalIn(targetId, `(async()=>{const max=Boolean(await globalThis.electronNative?.isMaximized?.().catch(()=>false));return{left:Math.round(window.screenX||0),top:Math.round(window.screenY||0),width:Math.round(window.outerWidth||0),height:Math.round(window.outerHeight||0),windowState:max?'maximized':'normal'};})()`);
      if (dom && typeof dom === 'object' && dom.width >= 320 && dom.height >= 240) return dom;
    } catch {}
    return null;
  }

  async function applyWindowBounds(targetId, bounds) {
    if (!targetId || !bounds || bounds.windowState === 'fullscreen') return false;
    try {
      const info = await hubWindows.cdpSend(targetId, 'Browser.getWindowForTarget', { targetId });
      const windowId = info?.windowId;
      if (Number.isInteger(windowId)) {
        if (info.bounds?.windowState === 'minimized') {
          await hubWindows.cdpSend(targetId, 'Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
        }
        if (bounds.windowState === 'maximized') {
          await hubWindows.cdpSend(targetId, 'Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
        } else if (bounds.width >= 320 && bounds.height >= 240) {
          await hubWindows.cdpSend(targetId, 'Browser.setWindowBounds', {
            windowId,
            bounds: {
              left: Math.round(bounds.left),
              top: Math.round(bounds.top),
              width: Math.round(bounds.width),
              height: Math.round(bounds.height),
              windowState: 'normal'
            }
          });
        }
        return true;
      }
    } catch { /* BaseWindow fallback below. */ }
    try {
      if (bounds.windowState === 'maximized') {
        await hubWindows.evalIn(targetId, 'globalThis.electronNative?.maximize?.()');
      } else {
        const isMax = await hubWindows.evalIn(targetId, 'globalThis.electronNative?.isMaximized?.()').catch(() => false);
        if (isMax) await hubWindows.evalIn(targetId, 'globalThis.electronNative?.unmaximize?.()');
        // Electron has no Browser.setWindowBounds, but lets a page move its own window; size first so the move is not clamped.
        if (bounds.width >= 320 && bounds.height >= 240) {
          const [left, top, width, height] = [bounds.left, bounds.top, bounds.width, bounds.height].map(Math.round);
          await hubWindows.evalIn(targetId, `resizeTo(${width},${height});moveTo(${left},${top})`);
          return true;
        }
      }
    } catch {}
    return false;
  }

  function buildTabsSnapshot(callerHost = '') {
    const windows = getHubList();
    const openHosts = new Set(windows.map(w => w.sshHost).filter(Boolean));
    for (const host of runtimes.keys()) if (!openHosts.has(host)) runtimeFor(host, null);
    for (const h of openHosts) {
      if (!closedUnpinnedHosts.has(h)) {
        tabsStore.upsert(h);
      } else {
        // User reopened this host natively; welcome it back to the tab strip.
        closedUnpinnedHosts.delete(h);
        tabsStore.upsert(h);
      }
    }

    const saved = tabsStore.list();
    const configHosts = listLocalSshConfigHosts({ home });
    const configAliases = new Set(configHosts.map(c => c.alias));
    const colabSvc = getColab();
    const colabHosts = new Map((colabSvc?.describe?.() || []).map(item => [item.alias, item]));
    const wslHostMap = new Map((wslHosts?.describe() || []).filter(item => !configAliases.has(item.alias)).map(item => [item.alias, item]));
    const runningHosts = [...colabHosts.values()].filter(host => host.running).map(host => host.alias);
    // A running Colab host needs a shutdown button even after its window closes.
    const hidden = new Set(hiddenHosts());
    const visibleSaved = saved.filter(t => (t.pinned && !hidden.has(t.host)) || openHosts.has(t.host) || connectingHosts.has(t.host) || colabHosts.get(t.host)?.running);
    const seen = new Set(visibleSaved.map(t => t.host));
    for (const h of [...connectingHosts, ...runningHosts]) {
      if (!seen.has(h)) {
        visibleSaved.push({ host: h, configFile: '', pinned: false });
        seen.add(h);
      }
    }

    const recovering = new Set(recoveringHosts() || []);
    const localVer = localServerVersion();
    const tabs = visibleSaved.map(t => {
      const win = findHostWindow(t.host, windows);
      const runtimeKey = runtimeFor(t.host, win);
      const runtime = colabHosts.get(t.host);
      const wslInfo = wslHostMap.get(t.host);
      const tState = tunnelStateOf(t.host);
      const signInErr = signInErrors.get(t.host) || null;
      return {
        host: t.host,
        configFile: t.configFile || '',
        pinned: Boolean(t.pinned),
        open: openHosts.has(t.host),
        connecting: connectingHosts.has(t.host),
        reconnecting: recovering.has(t.host) || tState === 'reconnecting',
        tunnelState: tState,
        ignoreAccount: Boolean(t.ignoreAccount),
        authChecked: Boolean(win && emails.has(win.targetId)),
        email: (win && emails.get(win.targetId)) || '',
        ...(signInErr ? { signInError: signInErr.message } : {}),
        serverVersion: serverVersions.get(t.host) || '',
        serverPrestaged: Boolean(localVer && prestagedVersions.get(t.host) === localVer),
        serverPrestaging: staging.has(JSON.stringify([runtimeKey, localVer])),
        maxVersion: maxVersions.get(t.host) || '',
        maxEnabled: !maxDisabled.has(t.host),
        ...(wslInfo ? { wsl: { distro: wslInfo.distro, version: wslInfo.version, running: wslInfo.running, isDefault: wslInfo.isDefault, prepared: wslInfo.prepared } } : {}),
        ...(runtime ? { colab: { gpu: runtime.gpu, ...(runtime.activeGpu ? { activeGpu: runtime.activeGpu } : {}), ...(runtime.highMem ? { highMem: true } : {}), running: runtime.running, ...(runtime.uncertain ? { uncertain: true } : {}), mounting: runtime.mounting, autoStop: runtime.autoStop === true, driveFolder: runtime.driveFolder, startedAt: runtime.startedAt, ...(runtime.rcloneRemote ? { rcloneRemote: runtime.rcloneRemote } : {}), ...(runtime.keepSignIn ? { keepSignIn: true } : {}), ...(runtime.installRequirements ? { installRequirements: true } : {}), ...(runtime.allocationPending ? { allocationPending: runtime.allocationPending } : {}), ...(runtime.lastError ? { lastError: runtime.lastError } : {}) } } : {})
      };
    });

    const recentHosts = readRecentAppSshHosts(userDataDir);
    const candidateMap = new Map();
    for (const r of recentHosts) {
      candidateMap.set(r.host, {
        host: r.host,
        detail: '',
        configFile: r.configFile || '',
        source: 'recent',
        open: openHosts.has(r.host)
      });
    }
    for (const c of configHosts) {
      const detail = `${c.user ? `${c.user}@` : ''}${c.host}${c.port && c.port !== 22 ? `:${c.port}` : ''}`;
      const existing = candidateMap.get(c.alias);
      candidateMap.set(c.alias, {
        host: c.alias,
        detail: detail !== c.alias ? detail : (existing?.detail || ''),
        configFile: existing?.configFile || '',
        source: existing ? 'recent' : 'config',
        open: openHosts.has(c.alias)
      });
    }
    for (const item of wslHostMap.values()) {
      const existing = candidateMap.get(item.alias);
      candidateMap.set(item.alias, {
        host: item.alias,
        detail: `WSL ${item.version} (${item.distro})`,
        configFile: wslHosts.configFor(item.alias) || existing?.configFile || '',
        source: 'wsl',
        wsl: { distro: item.distro, version: item.version, running: item.running, isDefault: item.isDefault, prepared: item.prepared },
        open: openHosts.has(item.alias)
      });
    }
    for (const runtime of colabHosts.values()) {
      candidateMap.set(runtime.alias, {
        host: runtime.alias,
        detail: `Colab ${runtime.gpu}`,
        configFile: colabSvc?.configFor?.(runtime.alias) || '',
        source: 'colab',
        colab: { gpu: runtime.gpu, ...(runtime.activeGpu ? { activeGpu: runtime.activeGpu } : {}), ...(runtime.highMem ? { highMem: true } : {}), running: runtime.running, ...(runtime.uncertain ? { uncertain: true } : {}), mounting: runtime.mounting, autoStop: runtime.autoStop === true, driveFolder: runtime.driveFolder, startedAt: runtime.startedAt, ...(runtime.rcloneRemote ? { rcloneRemote: runtime.rcloneRemote } : {}), ...(runtime.keepSignIn ? { keepSignIn: true } : {}), ...(runtime.installRequirements ? { installRequirements: true } : {}), ...(runtime.allocationPending ? { allocationPending: runtime.allocationPending } : {}), ...(runtime.lastError ? { lastError: runtime.lastError } : {}) },
        open: openHosts.has(runtime.alias)
      });
    }

    void refreshAccounts().catch(() => {});
    const localWin = findLocalWindow(windows);
    return {
      ok: true,
      currentHost: callerHost || '',
      localOpen: Boolean(localWin),
      localEmail: (localWin && emails.get(localWin.targetId)) || '',
      lastRecoveryAt: Number(lastRecoveryAt()) || 0,
      tabs,
      availableHosts: [...candidateMap.values()].filter(item => item.open || !hidden.has(item.host)),
      hiddenCount: [...hidden].filter(host => candidateMap.has(host)).length
    };
  }

  async function waitForHostWindow(host, timeoutMs = 4500, previousTargetId = '') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      await hubWindows.pollNow?.().catch(() => {});
      signal?.throwIfAborted();
      const found = getHubList().find(window => window.sshHost === host && window.targetId !== previousTargetId);
      if (found) return found;
      await sleep(80);
    }
    return null;
  }

  async function waitForLocalWindow(timeoutMs = 3500) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      await hubWindows.pollNow?.().catch(() => {});
      signal?.throwIfAborted();
      const found = findLocalWindow();
      if (found) return found;
      await sleep(80);
    }
    return null;
  }

  async function switchTo({ sourceTargetId, callerHost = '', targetHost = '', gpu, highMem, openManager = '' }) {
    signal?.throwIfAborted();
    const wantLocal = !targetHost || targetHost === 'local';
    const destHost = wantLocal ? '' : validateDestination(targetHost);
    if (callerHost === destHost && sourceTargetId) {
      return { ok: true, noop: true, host: destHost };
    }

    const sourceBounds = await readWindowBounds(sourceTargetId);
    signal?.throwIfAborted();

    if (wantLocal) {
      let localWin = findLocalWindow();
      if (localWin) {
        await applyWindowBounds(localWin.targetId, sourceBounds);
      }
      if (sourceTargetId && callerHost) {
        await hubWindows.evalIn(sourceTargetId, 'globalThis.sshRemote?.openLocalWindow?.()').catch(() => {});
      }
      if (!localWin) {
        localWin = await waitForLocalWindow(3000);
        if (localWin) await applyWindowBounds(localWin.targetId, sourceBounds);
      }
      if (localWin) {
        await hubWindows.cdpSend(localWin.targetId, 'Page.bringToFront').catch(() => {});
        // A server window asked for the server manager, which only the local window may run.
        if (openManager) {
          const mode = openManager === 'hidden' ? 'hidden' : 'list';
          const opened = await hubWindows.evalIn(localWin.targetId, `globalThis.__agyOpenServerManager?.(${JSON.stringify(mode)})`);
          if (!opened) throw Error('本机服务器管理页尚未就绪，请稍后重试');
        }
      }
      if (!localWin) throw Error('未找到本机窗口');
      broadcastRefresh();
      return { ok: true, host: '' };
    }

    const pending = pendingConnections.get(destHost);
    if (pending) {
      // Never share a paid startup/consent result with another window.
      if (getColab()?.isHost?.(destHost)) throw Error('这台 Colab 主机正在连接，请稍等。');
      return pending;
    }
    const job = connectHost({ destHost, sourceTargetId, sourceBounds, callerHost, gpu, highMem });
    pendingConnections.set(destHost, job);
    try { return await job; }
    finally { pendingConnections.delete(destHost); }
  }

  async function connectHost({ destHost, sourceTargetId, sourceBounds, callerHost, gpu, highMem }) {
    const colabSvc = getColab();
    closedUnpinnedHosts.delete(destHost);
    const savedEntry = tabsStore.list().find(t => t.host === destHost);
    const isUserConfigHost = listLocalSshConfigHosts({ home }).some(c => c.alias === destHost);
    // The config file is looked up here, never taken from the caller: ssh -F runs whatever that file says.
    let resolvedConfigFile = colabSvc?.configFor?.(destHost) || (!isUserConfigHost ? wslHosts?.configFor(destHost) : '') || savedEntry?.configFile
      || readRecentAppSshHosts(userDataDir).find(entry => entry.host === destHost)?.configFile || '';
    tabsStore.upsert(destHost, { configFile: resolvedConfigFile });

    let destWin = findHostWindow(destHost);
    let localWin = findLocalWindow();

    if (destWin) {
      await applyWindowBounds(destWin.targetId, sourceBounds);
      signal?.throwIfAborted();
      if (localWin) {
        void hubWindows.evalIn(
          localWin.targetId,
          `globalThis.sshRemote?.connect?.(${JSON.stringify(destHost)},${JSON.stringify(resolvedConfigFile ? { configFile: resolvedConfigFile } : {})})`
        ).catch(() => {});
      }
      await hubWindows.cdpSend(destWin.targetId, 'Page.bringToFront').catch(() => {});
      broadcastRefresh();
      return { ok: true, host: destHost, reused: true };
    }

    connectingHosts.add(destHost);
    broadcastRefresh();
    try {
      if (!localWin && sourceTargetId && callerHost) {
        await hubWindows.evalIn(sourceTargetId, 'globalThis.sshRemote?.openLocalWindow?.()').catch(() => {});
        localWin = await waitForLocalWindow(3000);
      }
      if (!localWin) {
        throw new Error('未找到本地主窗口以发起原生 SSH 连接，请先点击「本机」打开主窗口');
      }

      // The local window owns the paid start and handles the Drive consent URL.
      if (colabSvc?.isHost?.(destHost)) {
        if (callerHost) throw Error('请在本机窗口开机或重新连接 Colab。');
        const canConnect = await hubWindows.evalIn(localWin.targetId, "typeof globalThis.sshRemote?.connect === 'function'");
        if (canConnect !== true) throw Error('SSH 连接接口不可用，未申请新机器。');
        signal?.throwIfAborted();
        await colabSvc.ensureRunning(destHost, () => onProgress(destHost, 'colab'), gpu, {
          ...(typeof highMem === 'boolean' ? { highMem } : {}),
          allowCreate: Boolean(gpu),
          onDetail: (stage, detail) => onProgress(destHost, stage || 'colab', detail || '')
        });
        signal?.throwIfAborted();
        if (getColab() !== colabSvc) throw Error('Colab 插件已切换，请重新连接。');
        const mount = await colabSvc.ensureMounted(destHost);
        signal?.throwIfAborted();
        if (mount.needsConsent) return { ok: true, host: destHost, needsDriveConsent: mount.needsConsent };
        if (!mount.mounted) throw Error(mount.failed || 'Google Drive 尚未挂载');
        signal?.throwIfAborted();
        await colabSvc.prepareHost(destHost);
        signal?.throwIfAborted();
      }

      if (!isUserConfigHost && wslHosts?.isHost(destHost)) {
        onProgress(destHost, 'prepare');
        const prepared = await wslHosts.prepareHost(destHost, { allowMissingSshd: true });
        signal?.throwIfAborted();
        if (prepared?.needsSshdInstall) {
          if (callerHost) throw Error('请切回本机窗口安装 WSL 的 openssh-server');
          if (!savedEntry?.pinned && !findHostWindow(destHost)) tabsStore.remove(destHost, { forceUnpin: false });
          return { ok: true, host: destHost, needsWslSshd: prepared.needsSshdInstall };
        }
        resolvedConfigFile = prepared?.configFile || wslHosts.configFor(destHost) || resolvedConfigFile;
        if (resolvedConfigFile) tabsStore.upsert(destHost, { configFile: resolvedConfigFile });
      }

      // Network setup first, so the server starts with the proxy when the host cannot reach Google itself.
      onProgress(destHost, 'prepare');
      let prep = null;
      if (prepareRemote) {
        prep = await Promise.race([prepareRemote(destHost).catch(error => error), sleep(20000)]);
        // An off or unreachable host fails this probe in seconds; the native connect would wait up to a minute and say little.
        signal?.throwIfAborted();
        if (prep?.unreachable || prep?.name === 'AbortError' || prep?.code === 'ABORT_ERR') throw prep;
      }
      // Pre-push cached Linux server binary and trimmed Node 22 before opening the window (best-effort fallback).
      if (prep && !(prep instanceof Error) && !prep.unreachable) {
        if (ensureRemoteServer) await bestEffort(() => ensureRemoteServer(destHost, prep));
        if (ensureRemoteNode) await bestEffort(() => ensureRemoteNode(destHost, prep));
      }
      signal?.throwIfAborted();
      if (colabSvc && getColab() !== colabSvc) throw Error('Colab 插件已切换，请重新连接。');
      onProgress(destHost, 'connect');
      const connectRes = await hubWindows.evalIn(
        localWin.targetId,
        buildNativeConnectExpr(destHost, resolvedConfigFile, { optional: true }),
        { timeout: NATIVE_CONNECT_EVAL_TIMEOUT_MS }
      ).catch(error => {
        throw formatNativeConnectTimeout(destHost, error);
      });
      signal?.throwIfAborted();
      if (connectRes?.ok === false && connectRes.code === 'CANCELLED') throw Object.assign(Error('已取消'), { cancelled: true });
      if (connectRes && connectRes.ok === false) {
        const native = String(connectRes.message || '').trim();
        throw Error(`${NATIVE_ERRORS[connectRes.code] ? `${NATIVE_ERRORS[connectRes.code]}\n` : ''}${native || `无法连接到 ${destHost}`}`);
      }

      onProgress(destHost, 'window');
      destWin = await waitForHostWindow(destHost, 4500);
      if (!destWin) throw Error('远端窗口仍在加载，请从顶栏再次选择该服务器');
      await applyWindowBounds(destWin.targetId, sourceBounds);
      await hubWindows.cdpSend(destWin.targetId, 'Page.bringToFront').catch(() => {});
      return { ok: true, host: destHost, reused: false };
    } catch (error) {
      signal?.throwIfAborted();
      // A server that never opened leaves no tab behind unless the user pinned it.
      if (!savedEntry?.pinned && !findHostWindow(destHost)) tabsStore.remove(destHost, { forceUnpin: false });
      if (error?.cancelled) return { ok: false, cancelled: true };
      throw error;
    } finally {
      connectingHosts.delete(destHost);
      onProgress(destHost, 'done');
      broadcastRefresh();
    }
  }

  async function closeTab({ sourceTargetId, callerHost = '', host, mode = 'window', keepPinnedTab = false }) {
    const targetHost = validateDestination(host);
    signal?.throwIfAborted();
    const targetWin = findHostWindow(targetHost);
    const guard = targetWin && guardWindow(targetWin);

    if (mode === 'stopServer') {
      if (!targetWin) {
        tabsStore.remove(targetHost, { forceUnpin: true });
        closedUnpinnedHosts.add(targetHost);
        broadcastRefresh();
        return { ok: true, stopped: false, closed: true };
      }
      // stopServer opens Antigravity's native confirmation sheet on that SSH window, so bring it forward first.
      if (sourceTargetId && sourceTargetId !== targetWin.targetId) {
        await switchTo({ sourceTargetId, callerHost, targetHost });
      }
      guard.check();
      await hubWindows.evalIn(targetWin.targetId, 'globalThis.sshRemote?.stopServer?.()', { awaitPromise: false }).catch(() => {});
      return { ok: true, stoppingPrompted: true };
    }

    // Default mode === 'window': close local window ONLY, leaving remote language_server & agents running!
    const wasActive = callerHost === targetHost;
    const savedBefore = tabsStore.list();
    if (!keepPinnedTab) {
      tabsStore.remove(targetHost, { forceUnpin: true });
      closedUnpinnedHosts.add(targetHost);
    }

    if (wasActive && targetWin) {
      const remainingOpen = savedBefore
        .filter(t => t.host !== targetHost && Boolean(findHostWindow(t.host)))
        .map(t => t.host);
      const fallbackHost = remainingOpen[remainingOpen.length - 1] || '';
      await switchTo({ sourceTargetId: targetWin.targetId, callerHost: targetHost, targetHost: fallbackHost }).catch(() => {});
    }

    if (targetWin) {
      guard.check();
      await hubWindows.evalIn(targetWin.targetId, 'globalThis.electronNative?.close?.()', { awaitPromise: false }).catch(() => {});
      await sleep(120);
      await hubWindows.pollNow?.().catch(() => {});
    }

    broadcastRefresh();
    return { ok: true, closedWindow: Boolean(targetWin), remoteKeptRunning: true };
  }

  function pinTab(host, pinned = true) {
    const targetHost = validateDestination(host);
    closedUnpinnedHosts.delete(targetHost);
    tabsStore.setPinned(targetHost, Boolean(pinned));
    broadcastRefresh();
    return { ok: true, host: targetHost, pinned: Boolean(pinned) };
  }

  // false: the window is not ready (still loading, or not yet on this host), so the caller may try again later.
  async function provision(host, targetId) {
    const target = findHostWindow(validateDestination(host));
    if (!target || target.sshKind !== 'ssh' || target.targetId !== targetId || !syncRemote) return false;
    runtimeFor(target.sshHost, target);
    const guard = guardWindow(target);
    const nativeHost = await hubWindows.evalIn(targetId, 'globalThis.sshRemote?.getState?.().then(state => state.currentHost)').catch(() => null);
    if (!guard.current() || nativeHost !== host) return false;
    onProgress(host, 'sync');
    try {
      await setUpServer(host, targetId, guard);
    } finally {
      onProgress(host, 'done');
    }
    return true;
  }

  function applyRemoteStatus(host, status, { clearMissing = false } = {}) {
    let changed = false;
    if (Array.isArray(status?.serverVersions)) {
      const newest = status.serverVersions
        .filter(v => typeof v === 'string' && /^\d+(\.\d+)+$/.test(v))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
      const prev = serverVersions.get(host) || '';
      if (newest) {
        serverVersions.set(host, newest);
        if (prestagedVersions.get(host) === newest) prestagedVersions.delete(host);
      }
      else if (clearMissing) serverVersions.delete(host);
      if ((serverVersions.get(host) || '') !== prev) changed = true;
      if (newest) schedulePrestage(host);
    } else if (clearMissing) {
      if (serverVersions.delete(host)) changed = true;
    }
    if (typeof status?.version === 'string' && status.version) {
      if (maxVersions.get(host) !== status.version) {
        maxVersions.set(host, status.version);
        changed = true;
      }
    } else if (clearMissing && maxVersions.delete(host)) {
      changed = true;
    }
    if (typeof status?.enabled === 'boolean') {
      const wasDisabled = maxDisabled.has(host);
      if (status.enabled) maxDisabled.delete(host);
      else maxDisabled.add(host);
      if (wasDisabled !== maxDisabled.has(host)) changed = true;
    } else if (clearMissing && maxDisabled.delete(host)) {
      changed = true;
    }
    return changed;
  }

  async function checkVersion(host, { force = false } = {}) {
    signal?.throwIfAborted();
    const targetHost = validateDestination(host);
    const read = () => ({
      ok: true,
      host: targetHost,
      serverVersion: serverVersions.get(targetHost) || '',
      maxVersion: maxVersions.get(targetHost) || '',
      maxEnabled: !maxDisabled.has(targetHost)
    });
    const runtime = runtimeFor(targetHost);
    if (!checkRemoteStatus || !runtime || upgradingHosts.has(targetHost) || (!force && !canPrestage(targetHost))) return read();
    const existing = checkingStatus.get(targetHost);
    if (existing) return existing;
    const last = statusCheckedAt.get(targetHost) || 0;
    if (!force && Date.now() - last < 30000) return read();
    statusCheckedAt.set(targetHost, Date.now());
    const task = (async () => {
      try {
        const status = await checkRemoteStatus(targetHost);
        signal?.throwIfAborted();
        if (runtimeFor(targetHost) !== runtime) return read();
        if (applyRemoteStatus(targetHost, status, { clearMissing: true })) broadcastRefresh();
        return read();
      } finally {
        if (checkingStatus.get(targetHost) === task) checkingStatus.delete(targetHost);
      }
    })();
    checkingStatus.set(targetHost, task);
    return task;
  }

  async function setUpServer(host, targetId, guard) {
    if (prepareRemote) await prepareRemote(host);
    guard.check();
    // A failed Max install must not keep a server without proxy or Node from being restarted below.
    let syncError = null;
    const status = await syncRemote(host).catch(error => { syncError = error; return null; });
    guard.check();
    applyRemoteStatus(host, status, { clearMissing: true });
    if (status) statusCheckedAt.set(host, Date.now());
    broadcastRefresh();
    // A server started before the proxy or Node was set up (first connect, restored window) lacks them: restart it once.
    if (prepareRemote && restartStaleServer && !restartedHosts.has(host) && (await prepareRemote(host))?.stale > 0) {
      guard.check();
      restartedHosts.add(host);
      onProgress(host, 'restart');
      // Close the window first: a window left on a stopped server only shows an error, and native connect reuses it.
      await hubWindows.evalIn(targetId, 'globalThis.electronNative?.close?.()', { awaitPromise: false }).catch(() => {});
      await sleep(300);
      await hubWindows.pollNow?.().catch(() => {});
      signal?.throwIfAborted();
      await restartStaleServer(host);
      signal?.throwIfAborted();
      const local = findLocalWindow();
      if (local) {
        const restartConfigFile = getColab()?.configFor?.(host) || (!listLocalSshConfigHosts({ home }).some(c => c.alias === host) ? wslHosts?.configFor(host) : '') || tabsStore.list().find(tab => tab.host === host)?.configFile
          || readRecentAppSshHosts(userDataDir).find(entry => entry.host === host)?.configFile || '';
        await hubWindows.evalIn(local.targetId, buildNativeConnectExpr(host, restartConfigFile, { optional: true }), { timeout: NATIVE_CONNECT_EVAL_TIMEOUT_MS }).catch(() => {});
        const reopened = await waitForHostWindow(host, 20000, targetId);
        if (reopened) await hubWindows.cdpSend(reopened.targetId, 'Page.bringToFront').catch(() => {});
      }
    }
    if (syncError) throw syncError;
  }

  async function checkSignIn(host) {
    const targetHost = validateDestination(host);
    const target = findHostWindow(targetHost);
    if (!target) throw Error('请先连接此 SSH 服务器');
    const tunnel = verifySignInTunnel ? await verifySignInTunnel(targetHost, { repair: true }) : { ok: true, directGoogle: true };
    return {
      ok: true,
      host: targetHost,
      email: emails.get(target.targetId) || '',
      signInError: signInErrors.get(targetHost)?.message || '',
      tunnel
    };
  }

  async function relogin(host) {
    const targetHost = validateDestination(host);
    const target = findHostWindow(targetHost);
    if (!target) throw Error('请先连接此 SSH 服务器');
    signal?.throwIfAborted();
    runtimeFor(target.sshHost, target);
    const guard = guardWindow(target);
    signInErrors.delete(targetHost);
    let tunnel = null;
    if (verifySignInTunnel) {
      tunnel = await verifySignInTunnel(targetHost, { repair: true });
      guard.check();
      if (!tunnel?.ok || tunnel.staleProxy) {
        const msg = tunnel?.reason || '远端无法连通 Google 登录服务（oauth2.googleapis.com），请先检查 37845 出口隧道或本机代理。';
        signInErrors.set(targetHost, { message: msg, at: Date.now() });
        broadcastRefresh();
        throw Error(msg);
      }
    }
    await hubWindows.cdpSend(target.targetId, 'Page.bringToFront').catch(() => {});
    guard.check();
    // Trigger native OAuth login and keep watching for callback failures without blocking the RPC for the whole browser flow.
    const loginPromise = hubWindows.evalIn(
      target.targetId,
      'globalThis.__agyNativeAdapter?.startAccountLogin?.()',
      { awaitPromise: true, timeout: 180000 }
    );
    const outcome = await Promise.race([
      loginPromise.then(value => ({ settled: true, value }), error => ({ settled: true, error })),
      sleep(1200).then(() => ({ settled: false }))
    ]);
    guard.check();
    if (outcome.settled && outcome.error) {
      const msg = formatSignInError(targetHost, outcome.error);
      signInErrors.set(targetHost, { message: msg, at: Date.now() });
      broadcastRefresh();
      throw Error(msg);
    }
    if (!outcome.settled) {
      void loginPromise.then(() => {
        if (!guard.current()) return;
        signInErrors.delete(targetHost);
        emailsCheckedAt = 0;
        void refreshAccounts().catch(() => {});
      }, error => {
        if (!guard.current()) return;
        const msg = formatSignInError(targetHost, error);
        signInErrors.set(targetHost, { message: msg, at: Date.now() });
        broadcastRefresh();
      });
    }
    emailsCheckedAt = 0;
    return { ok: true, ...(tunnel ? { tunnel } : {}) };
  }

  function formatSignInError(host, error) {
    const raw = String(error?.message || error || '').split('\n')[0].trim();
    if (/port .* in use/i.test(raw)) return `本机登录回调端口被其他程序占用，关闭占用端口的程序后点击「重发登录」即可。(${raw})`;
    if (/timeout|超时/i.test(raw)) return `${host} 等待 Google 登录回调超时：常见原因是浏览器没点完授权或 37845 隧道中断，可点「重发登录」再试。`;
    if (/callback|unreachable|502|ECONNREFUSED|ECONNRESET/i.test(raw)) return `登录回调未能传回 ${host}：通常是远端服务刚重启或出口隧道闪断，可点「重发登录」一键重试。`;
    return raw || `${host} 的 Google 登录未完成，请点击「重发登录」重试。`;
  }

  function ignoreAccount(host, ignore = true) {
    const targetHost = validateDestination(host);
    tabsStore.upsert(targetHost, { ignoreAccount: Boolean(ignore) });
    broadcastRefresh();
    return { ok: true };
  }

  // callerTargetId: the window that asked; it reports a failure itself while it is still open.
  // scope: 'max' updates Antigravity Max only (no remote server restart), 'server' restarts & reconnects the Antigravity hub server only, 'all' does both.
  async function upgrade(host, callerTargetId = '', { scope = 'all' } = {}) {
    signal?.throwIfAborted();
    const upgradeScope = scope === 'max' || scope === 'server' || scope === 'all' ? scope : 'all';
    const targetHost = validateDestination(host);
    const target = findHostWindow(targetHost);
    if (!target) throw Error('请先连接此 SSH 服务器');
    if ((upgradeScope === 'max' || upgradeScope === 'all') && !syncRemote) throw Error('请先连接此 SSH 服务器');
    if (upgradingHosts.has(targetHost)) throw Error('此服务器正在升级');
    runtimeFor(target.sshHost, target);
    const guard = guardWindow(target);
    upgradingHosts.add(targetHost);
    let local;
    try {
      if (upgradeScope === 'max') {
        onProgress(targetHost, 'sync');
        const status = await syncRemote(targetHost, { upgrade: true });
        guard.check();
        statusCheckedAt.set(targetHost, Date.now());
        applyRemoteStatus(targetHost, status);
        broadcastRefresh();
        return { ok: true, scope: 'max', version: status?.version || maxVersions.get(targetHost) || '' };
      }
      const bounds = await readWindowBounds(target.targetId);
      guard.check();
      local = findLocalWindow();
      if (!local) {
        await hubWindows.evalIn(target.targetId, 'globalThis.sshRemote?.openLocalWindow?.()');
        local = await waitForLocalWindow();
      }
      if (!local) throw Error('未找到本机窗口，无法在重启后重新连接');
      const state = () => hubWindows.evalIn(local.targetId, 'globalThis.sshRemote?.getState?.()');
      if (!(await state())?.connectedHosts?.includes(targetHost)) throw Error('SSH 连接已断开，请重新连接后再升级');
      guard.check();
      let version = maxVersions.get(targetHost) || '';
      if (upgradeScope === 'all') {
        // The bar in the strip, not a modal card: syncing takes minutes and the windows stay usable meanwhile.
        onProgress(targetHost, 'sync');
        const status = await syncRemote(targetHost, { upgrade: true });
        guard.check();
        version = status?.version || version;
        statusCheckedAt.set(targetHost, Date.now());
        applyRemoteStatus(targetHost, status);
        broadcastRefresh();
      }
      const configFile = getColab()?.configFor?.(targetHost) || (!listLocalSshConfigHosts({ home }).some(c => c.alias === targetHost) ? wslHosts?.configFor(targetHost) : '') || tabsStore.list().find(tab => tab.host === targetHost)?.configFile
        || readRecentAppSshHosts(userDataDir).find(entry => entry.host === targetHost)?.configFile || '';
      // Pre-stage the new server binary (using rsync delta when possible) BEFORE stopping the running server,
      // keeping downtime down to the ~2-second process switch.
      const targetVer = localServerVersion();
      if (prestageRemoteServer && targetVer && prestagedVersions.get(targetHost) !== targetVer) {
        await bestEffort(() => stageServer(targetHost, targetVer, false));
      }
      // stopServer asks with a native sheet on the server window. CDP bringToFront does not raise that window from the
      // local one, so the sheet stayed hidden until the 90 s timeout; switchTo raises it through the native connect.
      guard.check();
      await switchTo({ sourceTargetId: callerTargetId || local.targetId, targetHost });
      guard.check();
      onProgress(targetHost, 'restart');
      let stopError;
      try { await hubWindows.evalIn(target.targetId, 'globalThis.sshRemote.stopServer()', { timeout: 90000 }); }
      catch (error) { stopError = error; }
      signal?.throwIfAborted();
      const winState = await state();
      signal?.throwIfAborted();
      if (!Array.isArray(winState?.connectedHosts)) throw Error('无法确认远端服务已停止');
      if (winState.connectedHosts.includes(targetHost)) {
        if (stopError) throw stopError;
        return { ok: true, cancelled: true };
      }
      serverVersions.delete(targetHost);
      prestagedVersions.delete(targetHost);
      if (bounds) await applyWindowBounds(local.targetId, bounds);
      signal?.throwIfAborted();
      const connected = await hubWindows.evalIn(local.targetId,
        buildNativeConnectExpr(targetHost, configFile, { optional: false }),
        { timeout: NATIVE_CONNECT_EVAL_TIMEOUT_MS });
      if (!connected?.ok) throw Error(connected?.message || '无法重新连接到远端服务');
      const reopened = await waitForHostWindow(targetHost, 15000, target.targetId);
      if (!reopened) throw Error('远端服务未重新连接，请从本机再次打开该服务器');
      if (bounds) await applyWindowBounds(reopened.targetId, bounds);
      try { await hubWindows.cdpSend(reopened.targetId, 'Page.bringToFront'); } catch {}
      const notice = { ok: true, scope: upgradeScope, version };
      void hubWindows.evalIn(reopened.targetId, `globalThis.__agySshTabsUpgradeResult?.(${JSON.stringify(notice)})`).catch(() => {});
      return upgradeScope === 'all' ? { ok: true, version } : { ok: true, scope: upgradeScope, version };
    } catch (error) {
      signal?.throwIfAborted();
      if (local && !findHostWindow(targetHost) && local.targetId !== callerTargetId) {
        const result = { scope: upgradeScope, error: String(error?.message || error).split('\n')[0] };
        void hubWindows.evalIn(local.targetId, `globalThis.__agySshTabsUpgradeResult?.(${JSON.stringify(result)})`).catch(() => {});
      }
      throw error;
    } finally {
      upgradingHosts.delete(targetHost);
      onProgress(targetHost, 'done');
    }
  }

  return {
    snapshot: buildTabsSnapshot,
    switchTo,
    closeTab,
    pinTab,
    provision,
    checkVersion,
    checkSignIn,
    relogin,
    ignoreAccount,
    upgrade,
    isConnecting: host => connectingHosts.has(host),
    isInUse: host => connectingHosts.has(host) || Boolean(findHostWindow(host)),
    broadcastRefresh
  };
}
