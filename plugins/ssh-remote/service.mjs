import { lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSshTabsStore, createWindowRelay, listLocalSshConfigHosts, readRecentAppSshHosts } from './window-relay.mjs';
import { createCpuMeter, createServerStore, parseServerProbe, probeFailure } from './servers.mjs';
import { createSkillSync } from './skills.mjs';
import { createEgressTunnels, startEgressProxy } from './remote-egress.mjs';
import { createServerCache } from './server-cache.mjs';
import { createNodeCache } from './node-cache.mjs';
import { createServerDiagnoser } from './diagnose.mjs';
import { createSshMux } from './ssh-mux.mjs';
import { installSshKey, markSshConfig, probeHostKey } from './ssh-key.mjs';
import { createColab, findColabCli, renderColabSshConfig } from './colab.mjs';
import { createWslHosts, renderWslSshConfig } from './wsl-hosts.mjs';

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(`@agy-max/core/${name}`);
  const [
    { saveHostToSshConfig, isValidProxyJump },
    sshLib,
    { antigravityUserDataDir },
    { collectPackage, encodePackage },
    { checkForUpdates, compareVersions },
    { fetchVerifiedUpdatePackage },
    { createRemoteMaxInstaller },
    { portableSettingKeys },
    { createCredentialVault }
  ] = await Promise.all([
    import('./lib/ssh-config.mjs'),
    import('./lib/ssh-remote.mjs'),
    importCoreLib('paths.mjs'),
    importCoreLib('package.mjs'),
    importCoreLib('updates.mjs'),
    importCoreLib('update-manager.mjs'),
    import('./remote-max.mjs'),
    importCoreLib('settings.mjs'),
    importCoreLib('credential-vault.mjs')
  ]);
  const {
    parseSshTarget,
    parseSshWindowTitle,
    resolveSshWindowConfig,
    resolveRemotePosixPath,
    validateSshDestination,
    createRemoteTelemetryBridge
  } = sshLib;

  // The remote bridge (remote stats/files over ssh) and the window classifier are this plugin's contribution.
  const remoteBridge = createRemoteTelemetryBridge({
    coreLibDir: ctx.coreLibDir,
    extraWorkerFiles: () => ctx.use?.('remote.workerFiles') || {},
    onStatus: message => ctx.log?.(message)
  });
  ctx.provide?.('remote', remoteBridge);
  ctx.provide?.('remote-host', {
    resolvePath: resolveRemotePosixPath,
    parseTarget: parseSshTarget,
    validateDestination: validateSshDestination,
    resolveWindowConfig: resolveSshWindowConfig
  });
  bus.onUnload('ssh-remote', () => { void remoteBridge.close(); });
  // A window is remote when its own SSH bootstrap says so; the core never parses SSH titles itself.
  bus.on('window.purge', 'ssh-remote', (keys = []) => [...keys, 'agy-ssh-servers-collapsed']);
  bus.on('window.classify', 'ssh-remote', async (current, { probe, evaluate }) => {
    const value = await evaluate(`(async()=>{let host='';const ssh=globalThis.sshRemote;if(ssh?.kind==='ssh'&&typeof ssh.getState==='function'){try{const st=await ssh.getState();if(typeof st?.currentHost==='string')host=st.currentHost.trim();}catch{}}return{kind:ssh?.kind||'',host};})()`).catch(() => null);
    const host = String(value?.host || '').trim() || parseSshWindowTitle(probe?.title || '');
    const kind = value?.kind === 'ssh' || host ? 'ssh' : '';
    return kind ? { kind, host, remote: true } : current;
  });

  // Settings that change what Max does on the server (prompt rules, hooks) on top of the exportable UI ones.
  const localRemoteSettings = () => {
    // The set changes as other plugins load and unload.
    const remoteSettingKeys = [...portableSettingKeys(), 'enabled', 'stageUpdates', 'efficientIO', 'pragmaticCoding'];
    const current = ctx.settings?.get?.() || {};
    return Object.fromEntries(remoteSettingKeys.filter(key => Object.hasOwn(current, key)).map(key => [key, current[key]]));
  };

  const userDataDir = ctx.userDataDir || antigravityUserDataDir();
  const colab = createColab({ home: ctx.home, dataDir: ctx.dataDir, vault: createCredentialVault({ home: ctx.home }) });
  const wslHosts = ctx.wslHosts || createWslHosts({ home: ctx.home, dataDir: ctx.dataDir, platform: ctx.platform ?? process.platform });
  const isUserConfigHost = host => listLocalSshConfigHosts({ home: ctx.home }).some(c => c.alias === host);
  // Colab and discovered Windows WSL hosts live in their own ssh configs, which Antigravity only records once a window has used them.
  const configOf = host => {
    const customConfig = colab.configFor(host) || (!isUserConfigHost(host) ? wslHosts.configFor(host) : '');
    return customConfig ? { configFile: customConfig } : resolveSshWindowConfig(host, { userDataDir });
  };
  let installedBundle;
  const lifecycle = new AbortController();
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, lifecycle.signal]) : lifecycle.signal;
  const sshMux = createSshMux({ platform: ctx.platform ?? process.platform });
  const isMuxDisabled = host => colab.isHost(host);
  bus.onUnload('ssh-remote', () => { lifecycle.abort(); sshMux.closeAll(); });
  const installRemoteMax = createRemoteMaxInstaller({
    signal,
    execute: ctx.sshExecute,
    targetOf: parseSshTarget,
    configOf,
    sshMux,
    isMuxDisabled,
    installedBundle: () => {
      if (!installedBundle) {
        const bundle = collectPackage(ctx.pluginRoot);
        installedBundle = { version: bundle.version, bytes: encodePackage(bundle) };
      }
      return installedBundle;
    },
    latestBundle: async currentVersion => {
      const release = await checkForUpdates({ currentVersion });
      if (release.status === 'current') return null;
      if (release.status !== 'available' || !release.canInstall) throw Error('无法获取可校验的 Antigravity Max 最新发行包');
      const { bytes } = await fetchVerifiedUpdatePackage(release.asset, release.version);
      return { version: release.version, bytes };
    },
    compareVersions,
    // Signed packages of the plugins active on this desktop, so the remote core gets the same plugins without network.
    localPlugins: () => (typeof ctx.pluginBundles === 'function' ? ctx.pluginBundles() : [])
  });
  // shortcut: settings are pushed when a server window opens, not on every local change; push on settings change if users ask.
  const syncRemote = async (host, options = {}) => {
    const status = await installRemoteMax(host, { ...options, settings: localRemoteSettings() });
    for (const issue of status.settingsErrors || []) ctx.log?.(`已跳过远端插件 ${issue.id} 的设置。 ${issue.error}`);
    return status;
  };

  // Hosts that cannot reach Google directly borrow this desktop's network: the local Antigravity can, by definition.
  const sshTargetArgs = host => {
    const { host: destination, port } = parseSshTarget(host);
    const { configFile } = configOf(host);
    return [...(port ? ['-p', port] : []), ...(configFile ? ['-F', configFile] : []), '--', destination];
  };
  let egress = null;
  let relayRef = null;
  const recoveringHosts = new Set();
  let lastRecoveryAt = 0;
  const tunnels = createEgressTunnels({
    sshArgsFor: sshTargetArgs,
    localPort: () => egress.port,
    ssh: process.env.ANTIGRAVITY_SSH_BIN || (process.platform === 'win32' ? 'ssh.exe' : 'ssh'),
    onChange: () => {
      if (!signal.aborted) relayRef?.broadcastRefresh();
    }
  });
  const stopTunnels = () => tunnels.stopAll();
  process.once('exit', stopTunnels);
  bus.onUnload('ssh-remote', () => {
    process.off('exit', stopTunnels);
    stopTunnels();
    egress?.close();
  });
  let openingEgress;
  const ensureEgressReady = async () => {
    signal.throwIfAborted();
    openingEgress ||= startEgressProxy({ home: ctx.home, dataDir: ctx.dataDir })
      .catch(error => { openingEgress = null; throw error; });
    egress = await openingEgress;
    if (signal.aborted) { egress.close(); signal.throwIfAborted(); }
    return egress;
  };
  const cacheDir = join(ctx.dataDir, 'ssh-server-cache');
  const serverCache = createServerCache({
    cacheDir,
    dataDir: ctx.dataDir,
    home: ctx.home,
    platform: ctx.platform ?? process.platform,
    sshArgsFor: sshTargetArgs,
    configOf,
    sshMux,
    isMuxDisabled,
    onLog: message => ctx.log?.(message)
  });
  const nodeCache = createNodeCache({
    cacheDir,
    dataDir: ctx.dataDir,
    home: ctx.home,
    platform: ctx.platform ?? process.platform,
    sshArgsFor: sshTargetArgs,
    configOf,
    sshMux,
    isMuxDisabled,
    onLog: message => ctx.log?.(message)
  });
  const diagnoser = createServerDiagnoser({
    signal,
    targetOf: parseSshTarget,
    configOf,
    sshMux,
    isMuxDisabled,
    localVersion: () => serverCache.localVersion(),
    tunnelStateOf: host => tunnels.state(host),
    execute: ctx.sshExecute,
    platform: ctx.platform ?? process.platform
  });
  const prepareRemote = async host => {
    const prep = await installRemoteMax.prepare(host, 'prepare', serverCache.localVersion());
    signal.throwIfAborted();
    if (prep.google === 0) {
      await ensureEgressReady();
      signal.throwIfAborted();
      const fresh = !tunnels.active(host);
      tunnels.ensure(host);
      // ExitOnForwardFailure ends the tunnel at once if the port is taken; give it a moment to come up.
      if (fresh) await new Promise(resolve => setTimeout(resolve, 2500));
    }
    return prep;
  };
  const formatMbProgress = (done, total) => {
    const mb = n => (n / 1048576).toFixed(n >= 100 * 1048576 ? 0 : 1);
    return total > 0 ? `${mb(done)}/${mb(total)} MB` : done > 0 ? `${mb(done)} MB` : '';
  };
  const ensureRemoteServer = async (host, prep) => {
    const version = serverCache.localVersion();
    const arch = prep?.arch;
    if (!version || prep?.hasServer !== 0 || (arch !== 'x64' && arch !== 'arm64')) return;
    // Overseas hosts with direct Google access pull fast from GCS unless we already have a local cache ready.
    if (prep.google !== 0 && !serverCache.isCached(version, arch)) return;
    try {
      await serverCache.pushToHost(host, version, arch, {
        signal,
        onProgress: ev => {
          if (ev.phase === 'downloading') reportProgress(host, 'serverDownload', formatMbProgress(ev.bytes, ev.totalBytes));
          else if (ev.phase === 'uploading') reportProgress(host, 'serverUpload', `${ev.delta ? '增量 ' : ''}${formatMbProgress(ev.uploadedBytes, ev.totalBytes)}`);
        }
      });
    } catch (error) {
      signal.throwIfAborted();
      ctx.log?.(`远端服务预推送未完成，将交由原生连接处理 (${host}): ${String(error?.message || error).split('\n')[0]}`);
    }
  };
  const ensureRemoteNode = async (host, prep) => {
    const arch = prep?.arch;
    if (prep?.hasNode !== 0 || (arch !== 'x64' && arch !== 'arm64')) return;
    try {
      await nodeCache.pushToHost(host, arch, {
        signal,
        onProgress: ev => {
          if (ev.phase === 'downloading') reportProgress(host, 'nodeDownload', formatMbProgress(ev.bytes, ev.totalBytes));
          else if (ev.phase === 'uploading') reportProgress(host, 'nodeUpload', formatMbProgress(ev.uploadedBytes, ev.totalBytes));
        }
      });
    } catch (error) {
      signal.throwIfAborted();
      ctx.log?.(`远端 Node 22 预推送未完成，将交由远端安装处理 (${host}): ${String(error?.message || error).split('\n')[0]}`);
    }
  };
  // Pre-stages a newer Antigravity server binary (using rsync delta when available) while the old server stays running.
  const prestageRemoteServer = async (host, version, { background = true } = {}) => {
    const targetVer = version || serverCache.localVersion();
    if (!targetVer || signal.aborted) return null;
    const prep = await installRemoteMax.prepare(host, 'prepare', targetVer).catch(() => null);
    signal.throwIfAborted();
    const arch = prep?.arch;
    if (!prep || (arch !== 'x64' && arch !== 'arm64')) return null;
    if (prep.hasServer === 1) return { installed: true, already: true };
    return serverCache.pushToHost(host, targetVer, arch, {
      signal,
      preferDelta: true,
      onProgress: background ? undefined : ev => {
        if (ev.phase === 'downloading') reportProgress(host, 'serverDownload', formatMbProgress(ev.bytes, ev.totalBytes));
        else if (ev.phase === 'uploading') reportProgress(host, 'serverUpload', `${ev.delta ? '增量 ' : ''}${formatMbProgress(ev.uploadedBytes, ev.totalBytes)}`);
      }
    });
  };
  // Verifies Google OAuth reachability (direct or via 37845 egress tunnel), auto-healing the tunnel once when needed.
  const verifySignInTunnel = async (host, { repair = true } = {}) => {
    let check = await installRemoteMax.checkEgress(host).catch(() => null);
    signal.throwIfAborted();
    if (!check) {
      return { ok: false, reason: `无法连上 ${host} 检查 Google 登录网络，请先确认 SSH 连接正常。`, autoHealed: false };
    }
    let autoHealed = false;
    if (check.directGoogle === 0 && check.tunnelGoogle === 0 && repair) {
      await ensureEgressReady();
      signal.throwIfAborted();
      tunnels.restart(host);
      await new Promise(resolve => setTimeout(resolve, 2200));
      const retried = await installRemoteMax.checkEgress(host).catch(() => null);
      signal.throwIfAborted();
      if (retried) {
        check = retried;
        autoHealed = retried.tunnelGoogle === 1;
      }
    }
    const reachable = check.directGoogle === 1 || check.tunnelGoogle === 1;
    const staleProxy = check.directGoogle === 0 && check.running > 0 && (check.staleProxy ?? check.stale) > 0;
    const reason = !reachable
      ? '37845 出口隧道无法连通 Google（oauth2.googleapis.com），请确认本机可以访问 Google 后点「重建 37845 隧道」再试。'
      : staleProxy
        ? '37845 出口隧道已通，但当前远端服务启动时没有加载代理环境，建议先重新连接一次再登录。'
        : '';
    return {
      ok: reachable && !staleProxy,
      directGoogle: check.directGoogle === 1,
      tunnelListening: check.tunnelListening === 1,
      tunnelGoogle: check.tunnelGoogle === 1,
      tunnelHttp: check.tunnelHttp || '',
      staleProxy,
      credImport: check.credImport === 1,
      autoHealed,
      reason
    };
  };
  const repairHostTunnel = async host => {
    await ensureEgressReady();
    signal.throwIfAborted();
    sshMux.drop(host, { configFile: configOf(host)?.configFile || '' });
    tunnels.restart(host);
    await new Promise(resolve => setTimeout(resolve, 2200));
    const check = await verifySignInTunnel(host, { repair: false });
    relayRef?.broadcastRefresh();
    return { ok: true, host, ...check };
  };
  // The local host owns global recovery. A renderer becoming visible is not a wake event.
  const recoveries = new Map();
  const eligibleRows = () => listServers().filter(row => row.open && !row.hidden && !row.manualOnly);
  const recoverConnections = async (reason, { force = false, onlyHost = '' } = {}) => {
    signal.throwIfAborted();
    if (recoveries.has(onlyHost)) return recoveries.get(onlyHost);
    if (!force && Date.now() - lastRecoveryAt < 12000) return { ok: true, skipped: true, lastRecoveryAt };
    // A deliberate diagnostic may target a manual-only host. Reapply the same scope
    // after waiting for the tunnel, in case a window closed or its host changed.
    const selectedHosts = () => (onlyHost
      ? listServers().filter(row => row.host === onlyHost && row.open)
      : eligibleRows()).map(row => row.host);
    const targets = selectedHosts().filter(host => !recoveringHosts.has(host));
    if (!targets.length) return { ok: true, skipped: true };
    if (!onlyHost) lastRecoveryAt = Date.now();
    const wanted = new Set(tunnels.wantedHosts());
    const restarted = targets.filter(host => wanted.has(host));
    for (const host of targets) recoveringHosts.add(host);
    const recovery = Promise.resolve().then(async () => {
      signal.throwIfAborted();
      for (const host of targets) {
        sshMux.drop(host, { configFile: configOf(host)?.configFile || '' });
      }
      for (const host of restarted) tunnels.restart(host);
      relayRef?.broadcastRefresh();
      if (restarted.length) await new Promise(resolve => setTimeout(resolve, 1200));
      signal.throwIfAborted();
      const current = new Set(selectedHosts());
      await Promise.all(targets.filter(h => current.has(h)).map(h => checkServer(h)));
      return { ok: true, reason, recovered: targets, tunnelsRestarted: restarted, lastRecoveryAt };
    }).finally(() => {
      for (const host of targets) recoveringHosts.delete(host);
      recoveries.delete(onlyHost);
      relayRef?.broadcastRefresh();
    });
    recoveries.set(onlyHost, recovery);
    return recovery;
  };
  const refreshOwnConnection = async host => {
    signal.throwIfAborted();
    const row = eligibleRows().find(row => row.host === host);
    if (!row || recoveringHosts.has(host) || checkFresh(row.check)) return { ok: true, skipped: true };
    const check = await checkServer(host);
    signal.throwIfAborted();
    if (check.status === 'off' && eligibleRows().some(row => row.host === host)) {
      sshMux.drop(host, { configFile: configOf(host)?.configFile || '' });
      if (tunnels.wantedHosts().includes(host)) tunnels.restart(host);
    }
    // Do not expose other hosts or raw probe output to a remote window.
    return { ok: true, status: check.status };
  };
  const netFingerprint = () => {
    try {
      const ifaces = networkInterfaces();
      const parts = [];
      for (const [name, addrs] of Object.entries(ifaces)) {
        for (const item of addrs || []) {
          if (item.internal) continue;
          parts.push(`${name}:${item.family}:${item.address}`);
        }
      }
      return parts.sort().join('|');
    } catch {
      return '';
    }
  };
  let lastWakeTick = Date.now();
  let lastNetFp = netFingerprint();
  const wakeTimer = setInterval(() => {
    if (signal.aborted) return;
    const now = Date.now();
    const gap = now - lastWakeTick;
    lastWakeTick = now;
    const fp = netFingerprint();
    const netChanged = Boolean(fp && lastNetFp && fp !== lastNetFp);
    lastNetFp = fp || lastNetFp;
    if (gap > 25000) {
      void recoverConnections('wake').catch(() => {});
    } else if (netChanged) {
      void recoverConnections('network-change').catch(() => {});
    }
  }, 10000);
  wakeTimer.unref?.();
  bus.onUnload('ssh-remote', () => clearInterval(wakeTimer));
  const tabsStore = createSshTabsStore({ filePath: join(ctx.dataDir, 'ssh-tabs.json') });
  // The window the user is looking at changes mid-connection (source, then the new server window), so tell all of them.
  let currentProgress = null;
  const reportProgress = (host, stage, detail = '') => {
    if (signal.aborted) return;
    const cleanDetail = typeof detail === 'string' ? detail.trim().slice(0, 64) : '';
    const payload = cleanDetail ? { host, stage, detail: cleanDetail } : { host, stage };
    if (stage !== 'done') currentProgress = payload;
    else if (currentProgress?.host === host) currentProgress = null;
    const call = `globalThis.__agySshTabsProgress?.(${JSON.stringify(payload)})`;
    for (const { targetId } of ctx.hubWindows?.list() || []) void ctx.hubWindows.evalIn(targetId, call, { awaitPromise: false }).catch(() => {});
  };
  const servers = createServerStore({ filePath: join(ctx.dataDir, 'ssh-servers.json') });
  const relay = createWindowRelay({
    signal,
    hubWindows: ctx.hubWindows,
    tabsStore,
    hiddenHosts: () => servers.get().hidden,
    validateDestination: validateSshDestination,
    home: ctx.home,
    userDataDir,
    syncRemote,
    checkRemoteStatus: host => installRemoteMax.status(host),
    prepareRemote,
    ensureRemoteServer,
    ensureRemoteNode,
    prestageRemoteServer,
    canPrestage: host => eligibleRows().some(row => row.host === host),
    localServerVersion: () => serverCache.localVersion(),
    verifySignInTunnel,
    recoveringHosts: () => [...recoveringHosts],
    tunnelStateOf: host => tunnels.state(host),
    lastRecoveryAt: () => lastRecoveryAt,
    restartStaleServer: host => installRemoteMax.prepare(host, 'restart'),
    colab,
    wslHosts,
    onProgress: reportProgress
  });
  relayRef = relay;

  // Compute-unit balance for the Colab tabs, refreshed while a Colab window is open.
  let colabUsage = null;
  const refreshColabUsage = async () => {
    const status = await colab.status();
    colabUsage = status.signedIn ? { balance: status.balance, ratePerHour: status.ratePerHour, checkedAt: Date.now() } : null;
    return status;
  };
  const usageTimer = setInterval(() => {
    const open = (ctx.hubWindows?.list() || []).some(win => colab.isHost(win.sshHost || ''));
    if (open) void refreshColabUsage().then(() => relay.broadcastRefresh()).catch(() => {});
  }, 300000);
  usageTimer.unref?.();
  bus.onUnload('ssh-remote', () => clearInterval(usageTimer));

  // Closing a window leaves training running. Unknown activity blocks idle release.
  let colabSweepRunning = false;
  const colabTimer = setInterval(async () => {
    if (colabSweepRunning) return;
    colabSweepRunning = true;
    try {
      const previous = colab.describe().filter(host => host.running);
      if (previous.length && !previous.some(host => host.mounting)) {
        const active = await colab.syncSessions().catch(() => null);
        if (!active || signal.aborted) return;
        if (active) {
          const known = new Set(colab.describe().filter(host => host.running).map(host => host.alias));
          const lost = previous.filter(host => !known.has(host.alias));
          for (const { alias } of lost) tunnels.stop(alias);
          const local = (ctx.hubWindows?.list() || []).find(win => !win.sshHost && win.sshKind !== 'ssh');
          if (lost.length && local) {
            const items = lost.map(({ alias, driveFolder }) => ({ alias, driveFolder }));
            void ctx.hubWindows.evalIn(local.targetId, `globalThis.__agyColabExpired?.(${JSON.stringify(items)})`, { awaitPromise: false }).catch(() => {});
          }
          if (lost.length) relay.broadcastRefresh();
        }
      }
      for (const host of colab.describe()) {
        if (host.running) colab.ensureKeepAlive(host.alias);
        else colab.dropKeepAlive(host.alias);
      }
      const released = await colab.sweep(relay.isInUse);
      for (const alias of released) tunnels.stop(alias);
      if (released.length) relay.broadcastRefresh();
    } catch { /* A failed check must not stop a runtime. */ }
    finally { colabSweepRunning = false; }
  }, 60000);
  colabTimer.unref?.();
  bus.onUnload('ssh-remote', () => {
    clearInterval(colabTimer);
    for (const host of colab.describe()) colab.dropKeepAlive(host.alias);
  });

  // Keyed by window and server address: native Reconnect reuses the window, while a new server
  // (a fresh Colab runtime, a restarted service) listens on another port and needs Max again.
  const provisioned = new Map();
  signal.addEventListener('abort', () => provisioned.clear(), { once: true });
  const provisionWindows = (onlyTarget = '') => {
    if (signal.aborted) return;
    const windows = ctx.hubWindows?.list() || [];
    const live = new Set(windows.filter(w => w.sshHost).map(w => w.targetId));
    for (const id of provisioned.keys()) if (!live.has(id)) provisioned.delete(id);
    for (const { sshHost, targetId, origin } of windows) {
      const key = JSON.stringify([sshHost, origin || '']);
      if (!sshHost || (onlyTarget && targetId !== onlyTarget) || provisioned.get(targetId) === key) continue;
      provisioned.set(targetId, key);
      void relay.provision(sshHost, targetId).then(started => {
        // A window that was still loading is tried again on the next window change or list request.
        if (provisioned.get(targetId) !== key) return;
        if (started === false) provisioned.delete(targetId);
        else return offerSkills(sshHost, targetId);
      }, error => {
        if (provisioned.get(targetId) !== key) return;
        const message = String(error?.message || error).split('\n')[0];
        void ctx.hubWindows.evalIn(targetId, `globalThis.__agySshTabsUpgradeResult?.(${JSON.stringify({ scope: 'max', error: message })})`).catch(() => {});
        return offerSkills(sshHost, targetId);
      }).catch(() => {});
    }
  };
  bus.on('hubWindows.changed', 'ssh-remote', () => {
    relay.broadcastRefresh();
    provisionWindows();
  });

  bus.registerRpc('ssh-remote', 'sshTabs.', async (request, rpcCtx) => {
    const callerHost = (await rpcCtx.resolveHost()) || '';
    const sourceTargetId = rpcCtx.clientId || '';
    signal.throwIfAborted();

    if (request.method === 'sshTabs.list') {
      if (rpcCtx.sshKind !== 'ssh') provisionWindows();
      else if (sourceTargetId) provisionWindows(sourceTargetId);
      const snapshot = relay.snapshot(callerHost);
      if (rpcCtx.sshKind !== 'ssh') refreshOpenChecks();
      return { ...snapshot, progress: currentProgress, skillSyncs: [...activeSkillSyncs.values()], colabUsage, checks: checkSummaries(snapshot), localCpu: localCpu() };
    }
    if (request.method === 'sshTabs.switch') {
      return relay.switchTo({
        sourceTargetId,
        callerHost,
        targetHost: request.host || '',
        gpu: request.gpu,
        openManager: request.openManager === 'hidden' ? 'hidden' : request.openManager ? 'list' : ''
      });
    }
    if (request.method === 'sshTabs.close') {
      return relay.closeTab({
        sourceTargetId,
        callerHost,
        host: request.host || '',
        mode: request.mode || 'window',
        keepPinnedTab: request.keepPinnedTab === true
      });
    }
    if (request.method === 'sshTabs.pin') {
      return relay.pinTab(request.host || '', request.pinned !== false);
    }
    if (request.method === 'sshTabs.upgrade' || request.method === 'sshTabs.relogin' || request.method === 'sshTabs.checkVersion' || request.method === 'sshTabs.checkSignIn') {
      if (rpcCtx.sshKind === 'ssh' && (!callerHost || callerHost !== request.host)) throw Error('只能从本机窗口或该服务器自己的窗口操作');
      if (request.method === 'sshTabs.upgrade') return relay.upgrade(request.host, sourceTargetId, { scope: request.scope });
      if (request.method === 'sshTabs.checkVersion') {
        const force = rpcCtx.sshKind !== 'ssh' && request.force === true;
        return relay.checkVersion(request.host, { force });
      }
      if (request.method === 'sshTabs.checkSignIn') return relay.checkSignIn(request.host);
      return relay.relogin(request.host);
    }
    if (request.method === 'sshTabs.recover') {
      if (rpcCtx.sshKind === 'ssh') return refreshOwnConnection(callerHost);
      if (request.reason === 'visibility') {
        refreshOpenChecks();
        return { ok: true };
      }
      const onlyHost = request.reason === 'diagnose' ? knownServer(request.host) : '';
      return recoverConnections(onlyHost ? 'diagnose' : 'online', { onlyHost, force: request.force === true });
    }
    if (request.method === 'sshTabs.ignoreAccount') {
      return relay.ignoreAccount(request.host || '', request.ignore !== false);
    }
    if (request.method === 'sshTabs.installWslSshd') {
      if (rpcCtx.sshKind === 'ssh') throw Error('请在本机窗口为 WSL 安装 openssh-server');
      const host = validateSshDestination(request.host || '');
      if (isUserConfigHost(host) || !wslHosts.isHost(host)) throw Error('该主机不是可自动配置的本地 WSL 发行版');
      reportProgress(host, 'wslInstall');
      try {
        const result = await wslHosts.installSshd(host);
        relay.broadcastRefresh();
        return result;
      } finally {
        reportProgress(host, 'done');
      }
    }
    throw new Error('不支持的顶栏服务器标签操作');
  });

  bus.registerRpc('ssh-remote', 'colab.', async (request, rpcCtx) => {
    const callerHost = rpcCtx.sshKind === 'ssh' ? (await rpcCtx.resolveHost()) || '' : '';
    // A Colab window may stop its own runtime; everything else is managed from the local window.
    const ownStop = request.method === 'colab.stop' && callerHost && callerHost === request.host;
    if (rpcCtx.sshKind === 'ssh' && request.method !== 'colab.status' && !ownStop) throw Error('只能在本机窗口管理 Colab');
    if (request.method === 'colab.status') return refreshColabUsage();
    if (request.method === 'colab.installCli') return colab.installCli();
    if (request.method === 'colab.loginStart') return colab.startLogin();
    if (request.method === 'colab.loginFinish') {
      const status = await colab.finishLogin(request.code);
      colabUsage = { balance: status.balance, ratePerHour: status.ratePerHour, checkedAt: Date.now() };
      return status;
    }
    if (request.method === 'colab.save') {
      const alias = String(request.alias || '').trim();
      if (!colab.isHost(alias) && listServers().some(row => row.host === alias)) throw Error('这个名称已被另一台 SSH 主机使用。');
      const saved = await colab.saveHost(request);
      relay.broadcastRefresh();
      return saved;
    }
    if (request.method === 'colab.mountContinue') {
      const host = validateSshDestination(request.host || '');
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      const result = await colab.mountContinue(host);
      relay.broadcastRefresh();
      return result;
    }
    if (request.method === 'colab.stop') {
      const host = validateSshDestination(request.host || '');
      if (!colab.isHost(host)) throw Error('不是 Colab 服务器');
      // Reconnects are refused while stopping. The window closes only after Drive is confirmed written,
      // so a failed flush is reported in a window that is still open and the runtime is left as it was.
      const result = await colab.stop(host, {
        beforeRelease: () => relay.closeTab({ sourceTargetId: rpcCtx.clientId || '', callerHost, host, mode: 'window', keepPinnedTab: true })
      });
      tunnels.stop(host);
      sshMux.drop(host, { configFile: colab.configFor(host) });
      void refreshColabUsage().catch(() => {});
      relay.broadcastRefresh();
      return result;
    }
    throw new Error('不支持的 Colab 操作');
  });

  // Every server this desktop knows: ~/.ssh/config, Antigravity's recent connections, plus local WSL distros on Windows.
  const listServers = ({ refreshWsl = false } = {}) => {
    const { hidden, notes, checks } = servers.get();
    const open = new Set((ctx.hubWindows?.list() || []).map(win => win.sshHost).filter(Boolean));
    const rows = new Map(listLocalSshConfigHosts({ home: ctx.home }).map(c => [c.alias, {
      host: c.alias,
      detail: `${c.user ? `${c.user}@` : ''}${c.host}${c.port !== 22 ? `:${c.port}` : ''}`,
      hostName: c.host,
      user: c.user,
      port: c.port,
      inConfig: true,
      // A ProxyCommand may start paid machines (Colab), so such servers are only checked when asked one by one.
      manualOnly: c.proxyCommand
    }]));
    for (const recent of readRecentAppSshHosts(userDataDir)) {
      const row = rows.get(recent.host);
      if (row) row.manualOnly ||= Boolean(recent.configFile);
      // Recent aliases absent from the parsed config can come from Include or wildcard blocks.
      else rows.set(recent.host, { host: recent.host, detail: '', inConfig: false, manualOnly: true });
    }
    for (const { alias, gpu } of colab.describe()) {
      const row = rows.get(alias) || { host: alias, detail: `Colab ${gpu}`, inConfig: false };
      rows.set(alias, { ...row, manualOnly: true });
    }
    for (const item of wslHosts.describe({ force: refreshWsl })) {
      if (rows.get(item.alias)?.inConfig) continue;
      rows.set(item.alias, {
        host: item.alias,
        detail: `WSL ${item.version} (${item.distro})`,
        inConfig: false,
        manualOnly: true,
        wsl: { distro: item.distro, version: item.version, running: item.running, isDefault: item.isDefault, prepared: item.prepared }
      });
    }
    return [...rows.values()].map(row => ({
      ...row, hidden: hidden.includes(row.host), note: notes[row.host] || '', open: open.has(row.host), check: checks[row.host] || null
    }));
  };
  const pendingChecks = new Map();
  const checkFresh = check => Date.now() - (check?.at || 0) < 300000;
  const checkServer = host => {
    if (pendingChecks.has(host)) return pendingChecks.get(host);
    signal.throwIfAborted();
    const task = installRemoteMax.probe(host).then(parseServerProbe, probeFailure).then(result => {
      const check = { ...result, at: Date.now() };
      if (!signal.aborted) {
        servers.saveCheck(host, check);
        relay.broadcastRefresh();
      }
      return check;
    }).finally(() => pendingChecks.delete(host));
    pendingChecks.set(host, task);
    return task;
  };
  // Sidebar rows show these numbers. Titles and messages stay out: server windows read this list too.
  const checkSummaries = ({ tabs, availableHosts }) => {
    const visible = new Set([...tabs, ...availableHosts].map(row => row.host));
    const out = Object.create(null);
    for (const [host, check] of Object.entries(servers.get().checks || {})) {
      if (!visible.has(host) || !check || !['online', 'off', 'auth', 'hostkey', 'error'].includes(check.status)) continue;
      const gpu = (Array.isArray(check.gpus) ? check.gpus : []).filter(item => Number.isFinite(item?.util)).reduce((top, item) => (!top || item.util > top.util ? item : top), null);
      out[host] = {
        status: check.status,
        at: Number(check.at) || 0,
        ...(gpu ? { gpuUtil: gpu.util } : {}),
        ...(check.mem?.totalMb ? { memPct: Math.round(100 * (1 - check.mem.availMb / check.mem.totalMb)) } : {}),
        running: (Array.isArray(check.convs) ? check.convs : []).filter(conv => conv?.state === 'running').length
      };
    }
    return out;
  };
  // Connected servers are reachable, so their numbers are refreshed every 5 minutes while any window asks for the list.
  const localCpu = createCpuMeter();
  localCpu(); // baseline now, so the first list call already has a number
  const refreshOpenChecks = () => {
    if (!ctx.hubWindows?.list?.()?.some(win => win.sshHost)) return;
    for (const row of eligibleRows()) {
      if (checkFresh(row.check)) continue;
      void checkServer(row.host).catch(() => {});
    }
  };
  const knownServer = host => {
    const clean = validateSshDestination(host);
    if (!listServers().some(row => row.host === clean)) throw Error('不认识这台服务器');
    return clean;
  };

  const skillSync = ctx.skillSync || createSkillSync({
    sshArgsFor: sshTargetArgs,
    home: ctx.home,
    platform: ctx.platform ?? process.platform,
    sshMux,
    configOf,
    isMuxDisabled
  });
  const activeSkillSyncs = new Map(); // host -> { host, phase, uploadedBytes, totalBytes, totalCount, names, startedAt }
  const broadcastSkillSync = payload => {
    const wins = ctx.hubWindows?.list() || [];
    const notifyTarget = (payload.phase === 'done' || payload.phase === 'error')
      ? (wins.find(w => !w.sshHost && w.sshKind !== 'ssh') || wins.find(w => w.sshHost === payload.host) || wins[0])?.targetId || ''
      : '';
    for (const { targetId } of wins) {
      const msg = notifyTarget ? { ...payload, notify: targetId === notifyTarget } : payload;
      void ctx.hubWindows.evalIn(targetId, `globalThis.__agySkillSyncProgress?.(${JSON.stringify(msg)})`, { awaitPromise: false }).catch(() => {});
    }
  };
  const offeredSkills = new Set(); // hosts already offered this session
  // After a server window opens: if it lacks some of this computer's skills, its strip offers to sync them.
  const offerSkills = async (host, targetId) => {
    if (offeredSkills.has(host) || servers.get().skillPromptOff.includes(host)) return;
    offeredSkills.add(host);
    const { skills } = await skillSync.status(host);
    const missing = skills.filter(skill => skill.state === 'missing').length;
    if (missing && !signal.aborted) await ctx.hubWindows.evalIn(targetId, `globalThis.__agySkillPrompt?.(${JSON.stringify({ host, missing, total: skills.length })})`, { awaitPromise: false });
  };

  bus.registerRpc('ssh-remote', 'sshSkills.', async (request, rpcCtx) => {
    const callerHost = (await rpcCtx.resolveHost()) || '';
    const host = knownServer(request.host);
    // A server window may only ask about itself; listing and copying this computer's skills happen in the local window.
    if (rpcCtx.sshKind === 'ssh' && callerHost !== host) throw Error('只能在本机窗口或该服务器自己的窗口操作');
    if (request.method === 'sshSkills.mute') {
      servers.muteSkillPrompt(host);
      return { ok: true };
    }
    if (request.method === 'sshSkills.openInLocal') {
      await relay.switchTo({ sourceTargetId: rpcCtx.clientId || '', callerHost, targetHost: '' });
      const local = (ctx.hubWindows?.list() || []).find(win => !win.sshHost && win.sshKind !== 'ssh');
      if (!local) throw Error('未找到本机窗口');
      await ctx.hubWindows.evalIn(local.targetId, `globalThis.__agyOpenSkillSync?.(${JSON.stringify(host)})`, { awaitPromise: false });
      return { ok: true };
    }
    if (rpcCtx.sshKind === 'ssh') throw Error('请在本机窗口同步 skill');
    if (request.method === 'sshSkills.status') return { ok: true, ...(await skillSync.status(host)), syncing: activeSkillSyncs.get(host) || null };
    if (request.method === 'sshSkills.sync') {
      if (activeSkillSyncs.has(host)) {
        return { ok: true, background: true, alreadyRunning: true, job: activeSkillSyncs.get(host) };
      }
      const names = Array.isArray(request.names) ? request.names.filter(name => typeof name === 'string').slice(0, 1000) : [];
      const startedAt = Date.now();
      const { chosen, totalBytes, totalCount, promise } = skillSync.start(host, names, {
        onProgress: ({ phase, uploadedBytes }) => {
          const cur = activeSkillSyncs.get(host);
          if (!cur) return;
          const next = { ...cur, phase, uploadedBytes };
          activeSkillSyncs.set(host, next);
          broadcastSkillSync(next);
        }
      });
      const initialJob = { host, phase: 'connecting', uploadedBytes: 0, totalBytes, totalCount, names: chosen, startedAt };
      activeSkillSyncs.set(host, initialJob);
      broadcastSkillSync(initialJob);
      if (request.background === false) {
        try {
          const { synced } = await promise;
          activeSkillSyncs.delete(host);
          broadcastSkillSync({ host, phase: 'done', synced, totalBytes, totalCount });
          return { ok: true, synced, ...(await skillSync.status(host)) };
        } catch (err) {
          activeSkillSyncs.delete(host);
          const message = String(err?.message || err).split('\n')[0];
          broadcastSkillSync({ host, phase: 'error', error: message, totalCount });
          throw err;
        }
      }
      void promise.then(({ synced }) => {
        activeSkillSyncs.delete(host);
        broadcastSkillSync({ host, phase: 'done', synced, totalBytes, totalCount });
      }, err => {
        activeSkillSyncs.delete(host);
        const message = String(err?.message || err).split('\n')[0];
        broadcastSkillSync({ host, phase: 'error', error: message, totalCount });
      });
      return { ok: true, background: true, job: initialJob };
    }
    throw Error('不支持的 skill 同步操作');
  });

  bus.registerRpc('ssh-remote', 'sshServers.', async (request, rpcCtx) => {
    const callerHost = rpcCtx.sshKind === 'ssh' ? (await rpcCtx.resolveHost()) || '' : '';
    if (request.method === 'sshServers.diagnose' || request.method === 'sshServers.repairTunnel') {
      const host = knownServer(request.host);
      if (rpcCtx.sshKind === 'ssh' && callerHost !== host) throw Error('只能在本机窗口或该服务器自己的窗口操作');
      if (request.method === 'sshServers.repairTunnel') return repairHostTunnel(host);
      return diagnoser.diagnose(host);
    }
    if (rpcCtx.sshKind === 'ssh') throw Error('请在本机窗口管理服务器');
    if (request.method === 'sshServers.list') return { ok: true, servers: listServers({ refreshWsl: true }) };
    if (request.method === 'sshServers.check') {
      const host = validateSshDestination(request.host);
      const row = listServers().find(item => item.host === host);
      if (!row) throw Error('不认识这台服务器');
      if ((request.automatic || request.batchCheck) && (row.manualOnly || row.hidden)) return { ok: true, check: row.check };
      if (request.automatic && checkFresh(row.check)) return { ok: true, check: row.check };
      if (!isUserConfigHost(host) && wslHosts.isHost(host)) {
        try {
          const prepared = await wslHosts.prepareHost(host, { allowMissingSshd: true });
          if (prepared?.needsSshdInstall) {
            return {
              ok: true,
              check: {
                status: 'error',
                message: `WSL 发行版 ${prepared.needsSshdInstall.distro} 未安装 openssh-server`,
                wslSshdMissing: prepared.needsSshdInstall,
                at: Date.now()
              }
            };
          }
        } catch (err) {
          return {
            ok: true,
            check: {
              status: 'error',
              message: err?.message || String(err),
              ...(err?.wslSshd ? { wslSshdMissing: err.wslSshd } : {}),
              at: Date.now()
            }
          };
        }
      }
      return { ok: true, check: await checkServer(host) };
    }
    if (request.method === 'sshServers.hide') {
      const hosts = (Array.isArray(request.hosts) ? request.hosts : []).filter(host => typeof host === 'string' && host.length <= 255).slice(0, 1000);
      servers.hide(hosts, request.hidden !== false);
      relay.broadcastRefresh();
      return { ok: true };
    }
    if (request.method === 'sshServers.note') {
      servers.note(knownServer(request.host), request.note);
      return { ok: true };
    }
    if (request.method === 'sshServers.edit') {
      const alias = knownServer(request.host);
      if (!listLocalSshConfigHosts({ home: ctx.home }).some(c => c.alias === alias)) throw Error('只有 ~/.ssh/config 里的服务器能改地址');
      const saved = saveHostToSshConfig({ alias, host: request.hostName, user: request.user, port: Number(request.port) || 0 });
      relay.broadcastRefresh();
      return saved;
    }
    throw Error('不支持的服务器管理操作');
  });

  // ssh.hostKey shows a new server's fingerprint first; ssh.installKey then sends the password only to that key.
  bus.registerRpc('ssh-remote', new Set(['ssh.hostKey', 'ssh.installKey']), async (request, rpcCtx) => {
    if (rpcCtx.sshKind === 'ssh') throw Error('只能在本机窗口配置免密登录');
    // The setting switches off recognising pasted commands; the add-server form is an explicit request.
    if (request.source !== 'form' && !ctx.settings.get().sshCommandPaste) throw new Error('SSH 命令识别已关闭');
    const user = String(request.user || '').trim();
    const host = String(request.host || '').trim();
    const port = Number(request.port) || 0;
    const destination = validateSshDestination(`${user ? `${user}@` : ''}${host}`);
    if (port && (!Number.isInteger(port) || port < 1 || port > 65535)) throw Error('无效的 SSH 端口');
    const proxyJump = String(request.proxyJump || '').trim();
    if (proxyJump && !isValidProxyJump(proxyJump)) throw Error('无效的 ProxyJump 参数');
    const targetArgs = [...(port ? ['-p', String(port)] : []), ...(proxyJump ? ['-J', proxyJump] : []), '--', destination];
    if (request.method === 'ssh.hostKey') return probeHostKey({ targetArgs });
    const hostKeyFingerprint = typeof request.hostKeyFingerprint === 'string' ? request.hostKeyFingerprint : '';
    const { identityFile } = await installSshKey({ targetArgs, password: request.password, hostKeyFingerprint, home: ctx.home });
    const saved = saveHostToSshConfig({ alias: request.alias, host, user, port, identityFile, proxyJump });
    relay.broadcastRefresh();
    return saved;
  });

  bus.registerRpc('ssh-remote', 'ssh.saveConfigHost', async (request, rpcCtx = {}) => {
    // ~/.ssh/config decides where every later connection goes, so only the local window may change it.
    if (rpcCtx.sshKind === 'ssh') throw Error('只能在本机窗口添加服务器');
    if (request.source !== 'form' && !ctx.settings.get().sshCommandPaste) throw new Error('SSH 命令识别已关闭');
    const saved = saveHostToSshConfig({
      alias: request.alias,
      host: request.host,
      user: request.user,
      port: request.port,
      identityFile: request.identityFile,
      proxyJump: request.proxyJump,
      forwardAgent: request.forwardAgent
    });
    relay.broadcastRefresh();
    return saved;
  });
}

function removeGeneratedConfig(ctx, kind, legacy, warnings) {
  if (!ctx.home) return;
  const dir = join(ctx.home, '.ssh');
  const file = join(dir, 'agy-max-' + kind + '.conf');
  try {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) return;
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isFile()) {
      const content = readFileSync(file, 'utf8');
      const header = kind === 'wsl' ? '# Managed by Antigravity Max for local Windows WSL hosts.' : '# Written by Antigravity Max for Google Colab runtimes; edits are overwritten.';
      const unsigned = content.replace(/# agy-max sha256 [a-f0-9]{64}\n$/, '');
      if (content.startsWith(header + '\n') && (markSshConfig(unsigned) === content ||
        (content === unsigned && legacy(file, join(dir, 'agy-max_ed25519')) === markSshConfig(content)))) {
        unlinkSync(file);
        return;
      }
    }
    warnings.push('已保留无法确认归属或已修改的文件 ' + file);
  } catch (error) {
    warnings.push('未能撤销 SSH 配置 ' + file + ' ' + error.message);
  }
}

const removeSucceeded = (res, kind) => res?.ok === true || res?.status === 'missing'
  || (kind === 'secret' && res?.reason === 'missing' && res.available !== false);

// On purge, delete exactly the secrets whose ids live in the SSH indexes this plugin owns.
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
      keep.add(name.split('/')[0]);
      warnings.push(error);
      if (purgeData && (name === 'colab-hosts.json' || name === 'ssh-projects/hosts.json')) {
        failures.push({ kind: 'credential-index', id: name, error });
      }
      return fallback;
    }
  };
  const colab = readIndex('colab-hosts.json', value => Array.isArray(value?.hosts)
    && value.hosts.every(item => typeof item?.alias === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(item.alias)), { hosts: [] });
  const sessions = readIndex('colab-sessions.json', object, {});
  const wslHosts = readIndex('wsl-hosts.json', value => object(value?.hosts), { hosts: {} }).hosts;
  const active = Object.values(sessions).some(Boolean) || keep.has('colab-sessions.json') || colab.hosts.some(item => item.allocationPending);
  if (active) {
    for (const name of ['colab-hosts.json', 'colab-sessions.json', 'colab-ssh.log']) keep.add(name);
    warnings.push('Colab 尚未确认关机，可能继续消耗配额。已保留会话和主机记录，请在 Colab 管理会话中确认或重装插件后安全关机。');
  } else {
    removeGeneratedConfig(ctx, 'colab', (configPath, keyPath) => renderColabSshConfig({
      hosts: colab.hosts, configPath, keyPath, endpoints: sessions, colabPath: findColabCli({ home: ctx.home }),
      storePath: join(ctx.dataDir, 'colab-sessions.json'), logPath: join(ctx.dataDir, 'colab-ssh.log')
    }), warnings);
  }
  removeGeneratedConfig(ctx, 'wsl', (file, keyPath) => {
    const hosts = Object.entries(wslHosts).map(([alias, value]) => ({ ...value, alias }));
    const systemExe = (process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows') + '\\System32\\wsl.exe';
    return renderWslSshConfig({ hosts, keyPath, dataDir: ctx.dataDir, wslExe: lstatSync(systemExe, { throwIfNoEntry: false }) ? systemExe : 'wsl.exe' });
  }, warnings);
  const report = async () => {
    if (failures.length) {
      keep.add('ssh-projects');
      keep.add('colab-hosts.json');
    }
    const result = purgeData ? { credentialFailures: failures, keepDataFiles: [...keep], credentialRemoved: removed } : {};
    if (warnings.length) {
      result.warnings = warnings;
      const message = warnings.join('\n');
      ctx.log?.(message);
      try {
        const target = ctx.hubWindows?.list?.().find(win => !win.sshHost);
        if (target) await ctx.hubWindows.evalIn(target.targetId, `globalThis.__agySshCleanupWarning?.(${JSON.stringify(message)})`, { timeout: 1500 });
      } catch {}
    }
    return result;
  };
  if (!purgeData) return report();
  const hosts = readIndex('ssh-projects/hosts.json', value => object(value?.hosts), { hosts: {} }).hosts;
  const hostIds = Object.keys(hosts);
  if (hostIds.length) {
    try {
      const { createSshCredentialVault } = await import('./lib/ssh-vault.mjs');
      const vault = ctx.sshVault || createSshCredentialVault({ home: ctx.home });
      for (const id of hostIds) {
        try {
          const res = await vault.removePassword(id);
          if (removeSucceeded(res, 'ssh')) removed++;
          else failures.push({ kind: 'ssh-host', id, error: res?.error || '凭据删除失败' });
        } catch (error) {
          failures.push({ kind: 'ssh-host', id, error: String(error?.message || error) });
        }
      }
    } catch (error) {
      failures.push(...hostIds.map(id => ({ kind: 'ssh-host', id, error: String(error?.message || error) })));
    }
  }
  const aliases = colab.hosts.map(host => host.alias);
  // Only remove per-host files for aliases this plugin actually recorded.
  for (const [kind, names] of [['wsl', Object.keys(wslHosts)], ['colab', active ? [] : aliases]]) {
    for (const name of names) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) continue;
      try { unlinkSync(join(ctx.dataDir, kind + '-known-' + name)); }
      catch (err) {
        if (err.code === 'ENOENT') continue;
        keep.add(kind + '-hosts.json');
        warnings.push('无法清理 ' + kind + '-known-' + name + '，已保留对应索引');
      }
    }
  }
  if (aliases.length) {
    try {
      const vault = ctx.vault || (await import('@agy-max/core/credential-vault.mjs')).createCredentialVault({ home: ctx.home });
      for (const alias of aliases) {
        try {
          const res = await vault.deleteSecret(`colab-signin:${alias}`);
          if (removeSucceeded(res, 'secret')) removed++;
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
