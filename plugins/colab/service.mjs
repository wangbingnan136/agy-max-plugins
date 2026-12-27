import { lstatSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createColab, findColabCli, renderColabSshConfig } from './colab.mjs';
import { createColabDiagnoser } from './colab-diagnose.mjs';
import { createColabNetBridge } from './colab-net.mjs';
import { markSshConfig } from './colab-ssh-key.mjs';

const ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/;

function validateAlias(raw) {
  const host = String(raw || '').trim();
  if (!ALIAS_RE.test(host)) throw Error('Colab 主机名称无效');
  return host;
}

export async function registerModule(bus, ctx) {
  const colabNet = createColabNetBridge({ home: ctx.home, dataDir: ctx.dataDir });
  const colab = createColab({
    home: ctx.home,
    dataDir: ctx.dataDir,
    platform: ctx.platform ?? process.platform,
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

  let colabUsage = null;
  let cachedStatus = null; // { value, at, hasEmail }
  let statusInflight = null; // { promise, hasEmail, gen }
  let statusGen = 0;
  let currentProgress = null;
  const startingHosts = new Set();
  const STATUS_CACHE_TTL_MS = 30000;

  const invalidateStatusCache = () => {
    cachedStatus = null;
    statusInflight = null;
    statusGen += 1;
  };
  const stripRemoteEmail = (st, remote) => {
    if (!remote || !st || !Object.hasOwn(st, 'email')) return st;
    const { email: _ignored, ...rest } = st;
    return rest;
  };

  const broadcastRefresh = () => {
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
    for (const { targetId, sshKind, sshHost } of ctx.hubWindows?.list() || []) {
      if (sshKind === 'ssh' || sshHost) continue;
      void ctx.hubWindows.evalIn(targetId, call, { awaitPromise: false }).catch(() => {});
    }
  };

  const refreshColabUsage = async ({ includeEmail = true, force = false } = {}) => {
    const wantEmail = Boolean(includeEmail);
    if (!force && cachedStatus && (Date.now() - cachedStatus.at < STATUS_CACHE_TTL_MS) && (!wantEmail || cachedStatus.hasEmail)) {
      return cachedStatus.value;
    }
    if (!force && statusInflight && (!wantEmail || statusInflight.hasEmail)) {
      return statusInflight.promise;
    }
    const gen = statusGen;
    const promise = (async () => {
      const status = await colab.status({ includeEmail: wantEmail });
      if (gen === statusGen) {
        colabUsage = status.signedIn
          ? { balance: status.balance, ratePerHour: status.ratePerHour, ...(status.email ? { email: status.email } : {}), checkedAt: Date.now() }
          : null;
        cachedStatus = { value: status, at: Date.now(), hasEmail: !status.signedIn || Boolean(wantEmail && status.email) };
      }
      return status;
    })();
    const entry = { promise, hasEmail: wantEmail, gen };
    statusInflight = entry;
    try {
      return await promise;
    } finally {
      if (statusInflight === entry) statusInflight = null;
    }
  };

  // Non-blocking startup reattach for runtimes still alive after Antigravity reopened.
  const startupTimer = bus.setTimeout(() => {
    void colab.reattachRunning().then(reattached => {
      if (reattached.length) broadcastRefresh();
    }).catch(() => {});
  }, 1500);
  startupTimer?.unref?.();

  // Compute-unit balance refresh every 5 minutes when any Colab runtime is running.
  const usageTimer = bus.setInterval(() => {
    let anyRunning = false;
    try { anyRunning = colab.describe().some(h => h.running); }
    catch { return; }
    if (anyRunning) void refreshColabUsage({ force: true }).then(() => broadcastRefresh()).catch(() => {});
  }, 300000);
  usageTimer?.unref?.();

  // Periodic sweep: reconcile cloud runtimes, reattach dropped local forwards, back up authorized_keys,
  // and release truly idle runtimes when the user opted into autoStop.
  let sweepRunning = false;
  const sweepTimer = bus.setInterval(async () => {
    if (sweepRunning) return;
    sweepRunning = true;
    try {
      const allHosts = colab.describe();
      const previous = allHosts.filter(host => host.running);
      if (previous.length && !previous.some(host => host.mounting)) {
        const active = await colab.syncSessions().catch(() => null);
        if (!active || bus.signal?.aborted) return;
        const known = new Set(colab.describe().filter(host => host.running).map(host => host.alias));
        const lost = previous.filter(host => !known.has(host.alias));
        const local = (ctx.hubWindows?.list() || []).find(win => !win.sshHost && win.sshKind !== 'ssh');
        if (lost.length && local) {
          const items = lost.map(({ alias, driveMode, driveFolder }) => ({ alias, driveMode, driveFolder }));
          void ctx.hubWindows.evalIn(local.targetId, `globalThis.__agyColabExpired?.(${JSON.stringify(items)})`, { awaitPromise: false }).catch(() => {});
        }
        if (lost.length) broadcastRefresh();
      }
      // Auto-verify and clear expired (>5 min) allocation locks when cloud confirms zero untracked machines.
      let unlocked = false;
      for (const host of allHosts) {
        if (host.allocationPending && !host.running && !startingHosts.has(host.alias) && !host.allocationLockActive) {
          const res = await colab.clearAllocationPending(host.alias).catch(() => null);
          if (res?.cleared) unlocked = true;
          if (bus.signal?.aborted) return;
        }
      }
      const reattached = await colab.reattachRunning().catch(() => []);
      if (bus.signal?.aborted) return;
      for (const host of colab.describe()) {
        if (host.running && !startingHosts.has(host.alias)) {
          await colab.syncAuthorizedKeys(host.alias).catch(() => {});
        }
      }
      const released = await colab.sweep();
      if (bus.signal?.aborted) return;
      if (unlocked || reattached.length || released.length) broadcastRefresh();
    } catch { /* A failed check must not stop a runtime. */ }
    finally { sweepRunning = false; }
  }, 60000);
  sweepTimer?.unref?.();

  // Pure standalone Colab RPC surface (completely decoupled from ssh-remote and Antigravity SSH windows).
  const handleRequest = async (request, rpcCtx) => {
    const remote = rpcCtx.remote === true || rpcCtx.sshKind === 'ssh' || rpcCtx.sshKind === 'wsl';
    if (remote && request.method !== 'colab.status' && request.method !== 'colab.list') {
      throw Error('只能在本机窗口管理 Colab');
    }
    if (request.method === 'colab.status') {
      const includeEmail = !remote && request.includeEmail !== false;
      const st = await refreshColabUsage({ includeEmail, force: request.force === true });
      return stripRemoteEmail(st, remote);
    }
    if (request.method === 'colab.logout') {
      if (startingHosts.size) throw Error('请等待开机结束后再切换账号。');
      const res = await colab.logout();
      colabUsage = null;
      invalidateStatusCache();
      broadcastRefresh();
      return res;
    }
    if (request.method === 'colab.driveInfo') {
      return colab.driveInfo({ probeQuota: request.probeQuota !== false });
    }
    if (request.method === 'colab.list') {
      // Never send local gateway credentials or progress to an SSH renderer.
      if (remote) return { ok: true, supported: false, hosts: [], progress: null, usage: null };
      return {
        ok: true,
        supported: colab.supported,
        usage: colabUsage,
        progress: currentProgress,
        hosts: colab.describe({ includePassword: request.includePassword === true }).map(item => ({
          ...item,
          host: item.alias,
          starting: startingHosts.has(item.alias)
        }))
      };
    }
    if (request.method === 'colab.installCli') {
      invalidateStatusCache();
      return colab.installCli();
    }
    if (request.method === 'colab.loginStart') return colab.startLogin();
    if (request.method === 'colab.loginFinish') {
      const status = await colab.finishLogin(request.code);
      invalidateStatusCache();
      colabUsage = { balance: status.balance, ratePerHour: status.ratePerHour, ...(status.email ? { email: status.email } : {}), checkedAt: Date.now() };
      cachedStatus = { value: status, at: Date.now(), hasEmail: Boolean(status.email) };
      broadcastRefresh();
      return status;
    }
    if (request.method === 'colab.save') {
      const saved = await colab.saveHost(request);
      broadcastRefresh();
      return saved;
    }
    if (request.method === 'colab.delete') {
      const host = validateAlias(request.host);
      if (startingHosts.has(host)) throw Error('主机正在启动，请等启动结束后再删除。');
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      const result = await colab.deleteHost(host);
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.start') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      if (startingHosts.has(host)) throw Error('这台 Colab 主机正在启动，请稍等。');
      startingHosts.add(host);
      broadcastRefresh();
      try {
        const res = await colab.start(host, {
          gpu: request.gpu,
          ...(typeof request.highMem === 'boolean' ? { highMem: request.highMem } : {}),
          onStage: stage => reportProgress(host, stage),
          onDetail: (stage, detail) => reportProgress(host, stage || 'colab', detail || '')
        });
        return res;
      } finally {
        startingHosts.delete(host);
        invalidateStatusCache();
        reportProgress(host, 'done');
        broadcastRefresh();
      }
    }
    if (request.method === 'colab.resetPassword') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      if (startingHosts.has(host)) throw Error('主机正在启动，请稍等。');
      const res = await colab.resetPassword(host);
      broadcastRefresh();
      return res;
    }
    if (request.method === 'colab.mountDrive') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      const result = await colab.mountDrive(host, {
        driveMode: request.driveMode,
        driveFolder: request.driveFolder,
        rcloneRemote: request.rcloneRemote
      });
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.mountContinue') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      const result = await colab.mountContinue(host);
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.clearAuthorizedKeys') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      const result = colab.clearAuthorizedKeys(host);
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.clearPending') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      const result = await colab.clearAllocationPending(host);
      broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.diagnose') {
      const host = validateAlias(request.host);
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      return diagnoser.diagnose(host);
    }
    if (request.method === 'colab.stop') {
      const host = validateAlias(request.host);
      if (startingHosts.has(host)) throw Error('主机正在启动，请等启动结束后再关机。');
      if (!colab.isHost(host)) throw Error('不是 Colab 主机');
      const result = await colab.stop(host);
      invalidateStatusCache();
      if (bus.signal?.aborted) return result;
      void refreshColabUsage({ force: true }).catch(() => {});
      broadcastRefresh();
      return result;
    }
    throw new Error('不支持的 Colab 操作');
  };
  bus.registerRpc('colab', 'colab.', handleRequest);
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

// On purge, delete Colab host keys, saved authorized_keys, known-host files, and any legacy sign-in secrets,
// while strictly protecting running or unconfirmed sessions.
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
  const sessions = readIndex('colab-sessions.json', value => object(value) && Object.values(value).every(s => typeof s?.endpoint === 'string' && s.endpoint.trim()), {});
  const active = keep.has('colab-hosts.json') || Object.values(sessions).some(Boolean) || keep.has('colab-sessions.json') || colab.hosts.some(item => item.allocationPending);
  try { unlinkSync(join(ctx.dataDir, 'colab-proxy.url')); } catch {}
  if (active) {
    for (const name of ['colab-hosts.json', 'colab-sessions.json', 'colab-ssh.log', 'colab-host-keys', 'colab-authorized-keys']) keep.add(name);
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
    for (const dirName of ['colab-host-keys', 'colab-authorized-keys']) {
      try { rmSync(join(ctx.dataDir, dirName), { recursive: true, force: true }); }
      catch {
        keep.add(dirName);
        warnings.push('无法清理 ' + dirName);
      }
    }
  }
  // Best-effort cleanup of legacy v1 keychain sign-in entries if any exist.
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
