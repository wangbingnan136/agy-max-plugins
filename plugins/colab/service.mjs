import { lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createColab, findColabCli, renderColabSshConfig } from './colab.mjs';
import { createColabDiagnoser } from './colab-diagnose.mjs';
import { createColabNetBridge } from './colab-net.mjs';
import { markSshConfig } from './colab-ssh-key.mjs';

const ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/;

function validateAlias(raw) {
  const host = String(raw || '').trim();
  if (!ALIAS_RE.test(host)) throw Error('Colab 服务器名称无效');
  return host;
}

export async function confirmColabWindow(windows, host, result, signal, timeoutMs = 15000) {
  if (result?.ok === false || result?.cancelled) throw Error(result.message || 'Colab 连接失败或已取消');
  const deadline = Date.now() + timeoutMs;
  do {
    signal?.throwIfAborted();
    await windows.pollNow?.();
    const target = windows.list().find(win => win.sshHost === host && win.sshKind === 'ssh');
    if (target) {
      await windows.cdpSend(target.targetId, 'Page.bringToFront');
      return { ok: true, host, reused: false };
    }
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  throw Error('未确认 Colab 远端窗口已打开。运行时可能仍在计费，请重连或核对管理会话。');
}

export async function registerModule(bus, ctx) {
  const { createCredentialVault } = await import('@agy-max/core/credential-vault.mjs');
  const colabNet = createColabNetBridge({ home: ctx.home, dataDir: ctx.dataDir });
  const colab = createColab({
    home: ctx.home,
    dataDir: ctx.dataDir,
    platform: ctx.platform ?? process.platform,
    vault: ctx.vault || createCredentialVault({ home: ctx.home }),
    signal: bus.signal,
    netBridge: colabNet
  });
  const diagnoser = createColabDiagnoser({ colab, colabNet, home: ctx.home });

  const closeColabNet = () => colabNet.close();
  process.once('exit', closeColabNet);
  bus.onUnload('colab', () => {
    process.off('exit', closeColabNet);
    colab.close();
  });

  // Fallback window classifier when ssh-remote is not installed so standalone Colab windows are still tracked.
  bus.on('window.classify', 'colab', async (current, { probe, evaluate }) => {
    if (current) return current;
    const value = await evaluate(`(async()=>{let host='';const ssh=globalThis.sshRemote;if(ssh?.kind==='ssh'&&typeof ssh.getState==='function'){try{const st=await ssh.getState();if(typeof st?.currentHost==='string')host=st.currentHost.trim();}catch{}}return{kind:ssh?.kind||'',host};})()`).catch(() => null);
    const titleHost = String(probe?.title || '').match(/\((?:SSH|ssh):\s*([^)]+)\)\s*$/)?.[1]?.trim() || '';
    const host = String(value?.host || '').trim() || titleHost;
    if (host && colab.isHost(host)) return { kind: 'ssh', host, remote: true };
    return current;
  }, { priority: 120 });

  let colabUsage = null;
  let currentProgress = null;
  const connectingHosts = new Set();

  const sshTabs = () => ctx.use?.('ssh-tabs') || null;
  const broadcastRefresh = () => {
    sshTabs()?.broadcastRefresh?.();
    for (const { targetId } of ctx.hubWindows?.list() || []) {
      void ctx.hubWindows.evalIn(targetId, 'globalThis.__agyColabRefresh?.()', { awaitPromise: false }).catch(() => {});
    }
  };
  const reportProgress = (host, stage, detail = '') => {
    const cleanDetail = typeof detail === 'string' ? detail.trim().slice(0, 64) : '';
    const payload = cleanDetail ? { host, stage, detail: cleanDetail } : { host, stage };
    if (stage !== 'done') currentProgress = payload;
    else if (currentProgress?.host === host) currentProgress = null;
    const call = `globalThis.__agyColabProgress?.(${JSON.stringify(payload)})`;
    for (const { targetId } of ctx.hubWindows?.list() || []) {
      void ctx.hubWindows.evalIn(targetId, call, { awaitPromise: false }).catch(() => {});
    }
  };

  const refreshColabUsage = async ({ includeEmail = true } = {}) => {
    const status = await colab.status({ includeEmail });
    colabUsage = status.signedIn
      ? { balance: status.balance, ratePerHour: status.ratePerHour, ...(status.email ? { email: status.email } : {}), checkedAt: Date.now() }
      : null;
    return status;
  };

  // Compute-unit balance for open Colab windows (refreshed every 5 minutes).
  const usageTimer = bus.setInterval(() => {
    let open = false;
    try { open = (ctx.hubWindows?.list() || []).some(win => colab.isHost(win.sshHost || '')); }
    catch { return; }
    if (open) void refreshColabUsage().then(() => broadcastRefresh()).catch(() => {});
  }, 300000);
  usageTimer?.unref?.();

  const isHostInUse = alias => {
    if (connectingHosts.has(alias)) return true;
    const fromTabs = sshTabs()?.isInUse?.(alias);
    if (typeof fromTabs === 'boolean') return fromTabs;
    return (ctx.hubWindows?.list() || []).some(win => win.sshHost === alias);
  };

  // Closing a window leaves training running. Unknown activity blocks idle release.
  let sweepRunning = false;
  const sweepTimer = bus.setInterval(async () => {
    if (sweepRunning) return;
    sweepRunning = true;
    try {
      const previous = colab.describe().filter(host => host.running);
      if (previous.length && !previous.some(host => host.mounting)) {
        const active = await colab.syncSessions().catch(() => null);
        if (!active || bus.signal?.aborted) return;
        const known = new Set(colab.describe().filter(host => host.running).map(host => host.alias));
        const lost = previous.filter(host => !known.has(host.alias));
        const local = (ctx.hubWindows?.list() || []).find(win => !win.sshHost && win.sshKind !== 'ssh');
        if (lost.length && local) {
          const items = lost.map(({ alias, driveFolder }) => ({ alias, driveFolder }));
          void ctx.hubWindows.evalIn(local.targetId, `globalThis.__agyColabExpired?.(${JSON.stringify(items)})`, { awaitPromise: false }).catch(() => {});
        }
        for (const { alias } of lost) sshTabs()?.dropMux?.(alias, { configFile: colab.configFor(alias) });
        if (lost.length) broadcastRefresh();
      }
      for (const host of colab.describe()) {
        if (host.running) colab.ensureKeepAlive(host.alias);
        else colab.dropKeepAlive(host.alias);
      }
      const released = await colab.sweep(isHostInUse);
      if (bus.signal?.aborted) return;
      for (const alias of released) sshTabs()?.dropMux?.(alias, { configFile: colab.configFor(alias) });
      if (released.length) broadcastRefresh();
    } catch { /* A failed check must not stop a runtime. */ }
    finally { sweepRunning = false; }
  }, 60000);
  sweepTimer?.unref?.();

  // Standalone connect path used when ssh-remote is not installed.
  async function standaloneConnect({ host, gpu, highMem, callerHost, sourceTargetId }) {
    if (callerHost) throw Error('请在本机窗口开机或重新连接 Colab。');
    if (connectingHosts.has(host)) throw Error('这台 Colab 主机正在连接，请稍等。');
    const windows = ctx.hubWindows?.list() || [];
    const existing = windows.find(win => win.sshKind === 'ssh' && win.sshHost === host);
    const localWin = windows.find(win => !win.sshHost && win.sshKind !== 'ssh');
    if (existing) {
      await ctx.hubWindows.cdpSend(existing.targetId, 'Page.bringToFront');
      return { ok: true, host, reused: true };
    }
    if (!localWin) throw Error('未找到本机主窗口，无法发起 Colab SSH 连接');
    connectingHosts.add(host);
    broadcastRefresh();
    try {
      const ready = await ctx.hubWindows.evalIn(localWin.targetId, "typeof globalThis.sshRemote?.connect === 'function'");
      if (ready !== true) throw Error('当前客户端的 SSH 连接接口不可用，未申请新机器。');
      bus.signal?.throwIfAborted();
      await colab.ensureRunning(host, () => reportProgress(host, 'colab'), gpu, {
        allowCreate: Boolean(gpu),
        ...(typeof highMem === 'boolean' ? { highMem } : {}),
        onDetail: (stage, detail) => reportProgress(host, stage || 'colab', detail || '')
      });
      bus.signal?.throwIfAborted();
      const mount = await colab.ensureMounted(host);
      if (mount.needsConsent) return { ok: true, host, needsDriveConsent: mount.needsConsent };
      if (!mount.mounted) throw Error(mount.failed || 'Google Drive 尚未挂载');
      reportProgress(host, 'prepare', '准备 ~/workspace 与 Python 环境');
      await colab.prepareHost(host);
      bus.signal?.throwIfAborted();
      reportProgress(host, 'connect', '打开 Antigravity 远端窗口');
      const configFile = colab.configFor(host);
      const expr = `typeof globalThis.sshRemote?.connect === 'function' ? globalThis.sshRemote.connect(${JSON.stringify(host)},${JSON.stringify(configFile ? { configFile } : {})}) : {ok:false,message:"当前客户端的 SSH 连接接口不可用"}`;
      const res = await ctx.hubWindows.evalIn(localWin.targetId, expr, { timeout: 180000 });
      return await confirmColabWindow(ctx.hubWindows, host, res, bus.signal);
    } finally {
      connectingHosts.delete(host);
      reportProgress(host, 'done');
      broadcastRefresh();
    }
  }

  // Publish neutral service consumed by ssh-remote (when installed) and other plugins.
  ctx.provide?.('colab', {
    supported: colab.supported,
    configPath: colab.configPath,
    logPath: colab.logPath,
    driveRoot: colab.driveRoot,
    isHost: colab.isHost,
    configFor: colab.configFor,
    describe: colab.describe,
    status: colab.status,
    ensureRunning: colab.ensureRunning,
    ensureMounted: colab.ensureMounted,
    mountContinue: colab.mountContinue,
    prepareHost: colab.prepareHost,
    stop: colab.stop,
    clearAllocationPending: colab.clearAllocationPending,
    syncSessions: colab.syncSessions,
    lastError: colab.lastError,
    getUsage: () => colabUsage,
    refreshUsage: refreshColabUsage,
    diagnose: (host, opts) => diagnoser.diagnose(host, opts)
  });

  // A pre-split SSH plugin may have registered the entire colab.* prefix
  // before this plugin was hot-installed. Its dispatcher uses first match.
  const handleRequest = async (request, rpcCtx) => {
    const callerHost = rpcCtx.sshKind === 'ssh' ? (await rpcCtx.resolveHost()) || '' : '';
    const ownAction = (request.method === 'colab.stop' || request.method === 'colab.diagnose')
      && callerHost && callerHost === request.host;
    if (rpcCtx.sshKind === 'ssh' && request.method !== 'colab.status' && request.method !== 'colab.list' && !ownAction) {
      throw Error('只能在本机窗口管理 Colab');
    }
    if (request.method === 'colab.status') {
      const status = await refreshColabUsage({ includeEmail: rpcCtx.sshKind !== 'ssh' && request.includeEmail !== false });
      return status;
    }
    if (request.method === 'colab.logout') {
      if (connectingHosts.size) throw Error('请等待连接结束后再切换账号。');
      const res = await colab.logout();
      colabUsage = null;
      broadcastRefresh();
      return res;
    }
    if (request.method === 'colab.driveInfo') {
      return colab.driveInfo({ probeQuota: request.probeQuota !== false });
    }
    if (request.method === 'colab.clearSignIn') {
      const host = validateAlias(request.host);
      return colab.clearSavedSignIn(host);
    }
    if (request.method === 'colab.list') {
      const openHosts = new Set((ctx.hubWindows?.list() || []).map(win => win.sshHost).filter(Boolean));
      return {
        ok: true,
        supported: colab.supported,
        currentHost: callerHost,
        usage: rpcCtx.sshKind === 'ssh' && colabUsage ? { balance:colabUsage.balance,ratePerHour:colabUsage.ratePerHour } : colabUsage,
        progress: rpcCtx.sshKind === 'ssh' && currentProgress?.host !== callerHost ? null : currentProgress,
        hosts: colab.describe().filter(item => rpcCtx.sshKind !== 'ssh' || item.alias === callerHost).map(item => ({
          ...item,
          host: item.alias,
          configFile: colab.configFor(item.alias),
          open: openHosts.has(item.alias),
          connecting: connectingHosts.has(item.alias)
        }))
      };
    }
    if (request.method === 'colab.installCli') return colab.installCli();
    if (request.method === 'colab.loginStart') return colab.startLogin();
    if (request.method === 'colab.loginFinish') {
      const status = await colab.finishLogin(request.code);
      colabUsage = { balance: status.balance, ratePerHour: status.ratePerHour, ...(status.email ? { email: status.email } : {}), checkedAt: Date.now() };
      broadcastRefresh();
      return status;
    }
    if (request.method === 'colab.save') {
      const alias = String(request.alias || '').trim();
      const existingNames = sshTabs()?.listHostNames?.() || [];
      if (!colab.isHost(alias) && existingNames.includes(alias)) throw Error('这个名称已被另一台 SSH 主机使用。');
      const saved = await colab.saveHost(request);
      broadcastRefresh();
      return saved;
    }
    if (request.method === 'colab.mountContinue') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      const result = await colab.mountContinue(host);
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.clearPending') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      const result = await colab.clearAllocationPending(host);
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.diagnose') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      return diagnoser.diagnose(host);
    }
    if (request.method === 'colab.connect') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      const tabsSvc = sshTabs();
      if (tabsSvc?.switchTo) {
        return tabsSvc.switchTo({
          sourceTargetId: rpcCtx.clientId || '',
          callerHost,
          targetHost: host,
          gpu: request.gpu,
          ...(typeof request.highMem === 'boolean' ? { highMem: request.highMem } : {})
        });
      }
      return standaloneConnect({
        host,
        gpu: request.gpu,
        highMem: typeof request.highMem === 'boolean' ? request.highMem : undefined,
        callerHost,
        sourceTargetId: rpcCtx.clientId || ''
      });
    }
    if (request.method === 'colab.stop') {
      const host = validateAlias(request.host);
      if (connectingHosts.has(host) || sshTabs()?.isConnecting?.(host)) throw Error('主机正在连接，请等连接结束后再关机。');
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      const tabsSvc = sshTabs();
      const result = await colab.stop(host, {
        beforeRelease: async () => {
          if (tabsSvc?.closeTab) {
            await tabsSvc.closeTab({ sourceTargetId: rpcCtx.clientId || '', callerHost, host, mode: 'window', keepPinnedTab: true });
          } else {
            const win = (ctx.hubWindows?.list() || []).find(w => w.sshHost === host);
            if (win) await ctx.hubWindows.evalIn(win.targetId, 'globalThis.electronNative?.close?.()', { awaitPromise: false }).catch(() => {});
          }
        }
      });
      if (bus.signal?.aborted) return result;
      tabsSvc?.dropMux?.(host, { configFile: colab.configFor(host) });
      void refreshColabUsage().catch(() => {});
      broadcastRefresh();
      return result;
    }
    throw new Error('不支持的 Colab 操作');
  };
  bus.registerRpc('colab', 'colab.', handleRequest);
  bus.registerRpc('colab', 'colabGpu.', (request, rpcCtx) =>
    handleRequest({ ...request, method: request.method.replace(/^colabGpu\./, 'colab.') }, rpcCtx));
}

function removeGeneratedColabConfig(ctx, legacy, warnings) {
  if (!ctx.home) return;
  const dir = join(ctx.home, '.ssh');
  const file = join(dir, 'agy-max-colab.conf');
  try {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) return;
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isFile()) {
      const content = readFileSync(file, 'utf8');
      const header = '# Written by Antigravity Max for Google Colab runtimes; edits are overwritten.';
      const unsigned = content.replace(/# agy-max sha256 [a-f0-9]{64}\n$/, '');
      if (content.startsWith(header + '\n') && (markSshConfig(unsigned) === content
        || (content === unsigned && legacy(file, join(dir, 'agy-max_ed25519')) === markSshConfig(content)))) {
        unlinkSync(file);
        return;
      }
    }
    warnings.push('已保留无法确认归属或已修改的文件 ' + file);
  } catch (error) {
    warnings.push('未能撤销 Colab SSH 配置 ' + file + ' ' + error.message);
  }
}

const removeSucceeded = res => res?.ok === true || res?.status === 'missing'
  || (res?.reason === 'missing' && res.available !== false);

// On purge, delete Colab sign-in secrets and known-host files owned by this plugin, while protecting running sessions.
export async function uninstallModule(ctx, { purgeData } = {}) {
  const failures = [];
  const warnings = [];
  const keep = new Set();
  let removed = 0;
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const readIndex = (name, valid, fallback) => {
    try {
      const file = join(ctx.dataDir, name);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) return fallback;
      if (!stat.isFile()) throw Error('文件类型异常');
      const value = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!valid(value)) throw Error('数据格式异常');
      return value;
    } catch {
      const error = '无法读取 ' + name + '，已保留文件，请修复后重试';
      keep.add(name);
      warnings.push(error);
      if (purgeData && name === 'colab-hosts.json') {
        failures.push({ kind: 'credential-index', id: name, error });
      }
      return fallback;
    }
  };
  const colab = readIndex('colab-hosts.json', value => Array.isArray(value?.hosts)
    && value.hosts.every(item => typeof item?.alias === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(item.alias)), { hosts: [] });
  const sessions = readIndex('colab-sessions.json', object, {});
  const active = Object.values(sessions).some(Boolean) || keep.has('colab-sessions.json') || colab.hosts.some(item => item.allocationPending);
  try { unlinkSync(join(ctx.dataDir, 'colab-proxy.url')); } catch {}
  if (active) {
    for (const name of ['colab-hosts.json', 'colab-sessions.json', 'colab-ssh.log']) keep.add(name);
    warnings.push('Colab 尚未确认关机，可能继续消耗配额。已保留会话和主机记录，请在 Colab 管理会话中确认或重装插件后安全关机。');
  } else {
    removeGeneratedColabConfig(ctx, (configPath, keyPath) => renderColabSshConfig({
      hosts: colab.hosts, configPath, keyPath, endpoints: sessions, colabPath: findColabCli({ home: ctx.home }),
      storePath: join(ctx.dataDir, 'colab-sessions.json'), logPath: join(ctx.dataDir, 'colab-ssh.log')
    }), warnings);
  }
  const report = async () => {
    if (failures.length) keep.add('colab-hosts.json');
    const result = purgeData ? { credentialFailures: failures, keepDataFiles: [...keep], credentialRemoved: removed } : {};
    if (warnings.length) {
      result.warnings = warnings;
      const message = warnings.join('\n');
      ctx.log?.(message);
      try {
        const target = ctx.hubWindows?.list?.().find(win => !win.sshHost);
        if (target) await ctx.hubWindows.evalIn(target.targetId, `globalThis.__agyColabCleanupWarning?.(${JSON.stringify(message)})`, { timeout: 1500 });
      } catch {}
    }
    return result;
  };
  if (!purgeData) return report();
  const aliases = colab.hosts.map(host => host.alias);
  if (!active) {
    for (const name of aliases) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) continue;
      try { unlinkSync(join(ctx.dataDir, 'colab-known-' + name)); }
      catch (err) {
        if (err.code === 'ENOENT') continue;
        keep.add('colab-hosts.json');
        warnings.push('无法清理 colab-known-' + name + '，已保留对应索引');
      }
    }
  }
  if (aliases.length) {
    try {
      const vault = ctx.vault || (await import('@agy-max/core/credential-vault.mjs')).createCredentialVault({ home: ctx.home });
      for (const alias of aliases) {
        try {
          const res = await vault.deleteSecret(`colab-signin:${alias}`);
          if (removeSucceeded(res)) removed++;
          else failures.push({ kind: 'colab-signin', id: alias, error: res?.error || '凭据删除失败' });
        } catch (error) {
          failures.push({ kind: 'colab-signin', id: alias, error: String(error?.message || error) });
        }
      }
    } catch (error) {
      failures.push(...aliases.map(alias => ({ kind: 'colab-signin', id: alias, error: String(error?.message || error) })));
    }
  }
  return report();
}
