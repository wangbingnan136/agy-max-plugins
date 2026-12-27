import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { ensureMaxKey, markSshConfig } from './colab-ssh-key.mjs';
import { COLAB_IDLE_PROBE, createColabIdleClock } from './colab-idle.mjs';
import { COLAB_RCLONE_CHECK, COLAB_RCLONE_FLUSH, COLAB_RCLONE_MOUNT, RCLONE_REMOTE, colabRcloneConfig, findRclone, inspectLocalRclone } from './colab-rclone.mjs';
import { COLAB_WORKSPACE_PREP } from './colab-workspace.mjs';
import { COLAB_DRIVE_FLUSH } from './colab-drive.mjs';
import {
  COLAB_GATEWAY_SSHD_SETUP,
  COLAB_READ_AUTHORIZED_KEYS,
  GATEWAY_HOST,
  GATEWAY_USER,
  REMOTE_GATEWAY_SSHD_PORT,
  allocateLocalPort,
  assertLocalPortFree,
  clearSavedAuthorizedKeys,
  createLocalForwardTransport,
  ensureHostKey,
  formatSshCommand,
  generateGatewayPassword,
  hostKeyPaths,
  isValidPort,
  readSavedAuthorizedKeys,
  saveAuthorizedKeys
} from './colab-gateway.mjs';

const execFileAsync = promisify(execFile);

// Colab allows one WebSocket SSH slot per runtime. We hold that single slot with a verified ControlMaster
// and expose an isolated in-runtime sshd through a pluggable transport (default: local loopback port forward).
export const COLAB_GPUS = Object.freeze(['T4', 'L4', 'A100', 'H100', 'G4']);
export const COLAB_DRIVE_MODES = Object.freeze(['none', 'official', 'rclone']);
export const COLAB_LINK_PREFIX = 'agy-colab-link-';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/;
// Each path segment becomes a quoted positional argument, not shell source.
const FOLDER_RE = /^[\p{L}\p{N}._ /-]{1,200}$/u;
// Paths are written into ProxyCommand lines that a shell runs.
const SAFE_PATH_RE = /^\/[^"'`$\\\r\n\0]*$/;
const AUTH_CODE_RE = /^[A-Za-z0-9/_.~-]{10,512}$/;
const ALLOCATION_LOCK_MS = 300000;
const ALLOCATION_FIRST_UNKNOWN = '本次开机结果尚未确认，可能正在计费；已暂时锁定以阻止重复开机。请在 Colab「管理会话」核对未识别的运行时；若没有机器，点「核对解锁」或在 5 分钟后重试。';
const ALLOCATION_UNKNOWN = '上次开机结果尚未确认，可能正在计费；已阻止重复开机。请在 Colab「管理会话」核对未识别的运行时；若没有机器，点「核对解锁」或在 5 分钟后重试。';
const NETWORK_ERROR_RE = /UNEXPECTED_EOF_WHILE_READING|SSLEOFError|EOF occurred in violation of protocol|failed CONNECT via proxy|WebSocketProxyException|WebSocketConnectionClosedException|Connection to remote host was lost|ProxyError|WebSocketTimeoutException|Connection timed out|ECONNRESET|NameResolutionError/i;
// Cloud-verified HTTP 503 out-of-stock (checked alongside syncSessions) and explicit rejects do not need a duplicate-billing lock.
const DEFINITE_REJECT_RE = /Backend rejected accelerator|Allocation refused|No such option|Invalid value|Backend returned HTTP 503/i;
const UNCERTAIN_TIMEOUT_RE = /ReadTimeout|timed out|ETIMEDOUT|ECONNRESET/i;
const isAllocationLockActive = (pending, now = Date.now()) =>
  Boolean(pending) && (!Number.isFinite(pending.at) || now - pending.at < ALLOCATION_LOCK_MS);

export function parseColabUsage(text) {
  const out = String(text || '');
  const balance = out.match(/Current balance:\s*(-?[\d.]+)/);
  if (!balance) return null;
  return {
    balance: Number(balance[1]),
    ratePerHour: Number(out.match(/Usage rate:\s*([\d.]+)/)?.[1] || 0),
    assignments: Number(out.match(/Active assignments:\s*(\d+)/)?.[1] || 0)
  };
}

export const parseColabWhoamiEmail = text => String(text || '').match(/^\s*Email:\s*([^\s@]+@[^\s@]+)\s*$/m)?.[1]?.trim() || '';

export const parseColabAuthUrl = text => String(text || '').match(/https:\/\/accounts\.google\.com\/\S+/)?.[0] || '';

// Column one of `colab sessions`: "[name] endpoint | Hardware: ..."; orphaned server assignments are "[?]".
export function parseColabSessions(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^\[([^\]]+)\]\s+(\S+)\s+\|/);
    if (match) rows.push({ name: match[1], endpoint: match[2] });
  }
  const lines = String(text || '').trim().split(/\r?\n/).filter(line =>
    line && !/^\[colab\] Pruned \d+ stale local session\(s\)\.$/.test(line));
  if (lines.length === 1 && lines[0] === '[colab] No active sessions found on server.') return [];
  if (!rows.length || rows.length !== lines.length || new Set(rows.map(r => r.endpoint)).size !== rows.length) {
    throw Error('无法识别 Colab 会话列表，未更改本地记录。');
  }
  return rows;
}

function lastMeaningfulLine(stderr) {
  const lines = String(stderr || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  const colabLine = lines.filter(item => item.startsWith('[colab]')).at(-1);
  if (colabLine) return colabLine.replace(/^\[colab\]\s*/, '');
  const excLine = lines.filter(item => /(?:Error|Exception):/.test(item) && !item.startsWith('│') && !item.startsWith('╭') && !item.startsWith('╰')).at(-1);
  return excLine || '';
}

// The CLI's own explanation, e.g. "[colab] Backend rejected accelerator 'A100'. ...".
export function colabErrorMessage(stderr, fallback, { gpu = '', highMem = false } = {}) {
  const text = String(stderr || '');
  const detail = lastMeaningfulLine(text);
  if (/Forbidden \(HTTP 403\)/.test(text)) {
    return 'Colab 拒绝了 SSH 握手（HTTP 403）。旧版 CLI 有已知问题（github.com/googlecolab/google-colab-cli/issues/320），可用 uv tool upgrade google-colab-cli 更新；若已是新版，请核对登录与运行时权限后重试。';
  }
  if (/Backend rejected accelerator/.test(text)) return '当前账号没有这种 GPU 的额度，换一种 GPU 再试。';
  if (/Allocation refused/.test(text)) return 'Colab 暂时分配不出这台机器（同时开的机器太多或这种 GPU 正紧张），稍后再试或换一种 GPU。';
  const http5xx = text.match(/Backend returned HTTP (502|503|504)/);
  if (http5xx) {
    const code = http5xx[1];
    const label = gpu || 'GPU';
    const ignoredHm = /--high-mem ignored/i.test(text) || label === 'L4';
    const wantsHm = !ignoredHm && (highMem || /--high-mem/.test(text));
    const altGpus = ['T4', 'L4'].filter(id => id !== label).join(' / ');
    const summary = wantsHm
      ? `Colab 暂时没有可用的 ${label} 大内存机器（HTTP ${code}），建议关闭「大内存机器」${altGpus ? `或改选 ${altGpus} ` : ''}后重试。`
      : `Colab 暂时分配不出 ${label} 机器（HTTP ${code}，常见于当前无货，或新账号需先在浏览器打开 colab.research.google.com 同意条款）。请稍后再试或换一种 GPU。`;
    return detail ? `${summary}\n${detail}` : summary;
  }
  if (/SSH session limit|Already-active SSH session/.test(text)) {
    return '这台 Colab 机器的 SSH 名额已被别的程序占用（HTTP 429）。关掉其他连到它的 colab ssh 后再试；若上次连接异常中断，可稍等重试或释放重开。';
  }
  if (/UNEXPECTED_EOF_WHILE_READING|SSLEOFError|EOF occurred in violation of protocol/.test(text)) {
    const summary = '连接 Colab 节点时 TLS 握手中断（常见于本机代理/TUN Fake-IP 拦截了 *.r.colab.dev）。请点「一键体检」排查代理或重试。';
    return detail ? `${summary}\n${detail}` : summary;
  }
  if (/WebSocketConnectionClosedException|Connection to remote host was lost/.test(text)) {
    const summary = '连接 Colab 节点时 WebSocket 通道意外断开（常见于代理抖动或运行时刚重置）。请重试或点「一键体检」排查网络。';
    return detail ? `${summary}\n${detail}` : summary;
  }
  const proxyMatch = text.match(/failed CONNECT via proxy status:\s*(\d+)/);
  if (proxyMatch || /WebSocketProxyException|ProxyError/.test(text)) {
    const summary = `本机代理转发 Colab 连接失败${proxyMatch ? `（HTTP ${proxyMatch[1]}）` : ''}。请检查代理节点是否能连通 *.r.colab.dev，或点「一键体检」排查。`;
    return detail ? `${summary}\n${detail}` : summary;
  }
  if (/WebSocketTimeoutException|ReadTimeout|timed out/i.test(text)) {
    const summary = '连接或申请 Colab 超时，请检查网络或代理后重试。';
    return detail ? `${summary}\n${detail}` : summary;
  }
  if (/accounts\.google\.com|RefreshError|invalid_grant|not authenticated/i.test(text)) {
    return 'Colab 的 Google 登录已失效，请在「Colab GPU」面板里重新登录账号。';
  }
  if (/mount failed/.test(text)) return 'Drive 授权后挂载失败，请重试挂载；运行时仍然保留。';
  // Progress lines ("Creating session…") come first; the reason is the last one.
  return detail || fallback;
}

export function findColabCli({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  const dirs = [...String(env.PATH || '').split(delimiter), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  if (env.AGY_COLAB_BIN && exists(env.AGY_COLAB_BIN)) return env.AGY_COLAB_BIN;
  return dirs.filter(Boolean).map(dir => join(dir, 'colab')).find(file => exists(file)) || '';
}

export function findUv({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  const dirs = [...String(env.PATH || '').split(delimiter), join(home, '.local', 'bin'), join(home, '.cargo', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return dirs.filter(Boolean).map(dir => join(dir, 'uv')).find(file => exists(file)) || '';
}

// Internal SSH config used solely by the Colab plugin to hold the single verified ControlMaster slot per runtime.
// External SSH clients (Antigravity, Codex, DioCode, Terminal) never use this file; they connect to 127.0.0.1:<localPort>.
export function renderColabSshConfig({ hosts, configPath, storePath, colabPath, keyPath, logPath, endpoints = {}, proxyUrlFile = '' }) {
  const dataDir = dirname(storePath);
  const checkedPaths = [configPath, storePath, colabPath, keyPath, logPath, dataDir, ...(proxyUrlFile ? [proxyUrlFile] : [])];
  for (const value of checkedPaths) {
    if (!SAFE_PATH_RE.test(String(value || '')) || value.includes('%')) throw Error('Colab 相关文件的路径里有不支持的字符');
  }
  const lines = ['# Written by Antigravity Max for Google Colab runtimes; edits are overwritten.', ''];
  for (const { alias } of hosts) {
    if (!NAME_RE.test(alias)) continue;
    const link = `${COLAB_LINK_PREFIX}${alias}`;
    const auth = [`  IdentityFile "${keyPath}"`, '  IdentitiesOnly yes', '  StrictHostKeyChecking yes',
      `  UserKnownHostsFile "${join(dataDir, `colab-known-${alias}`)}"`, '  GlobalKnownHostsFile /dev/null', `  HostKeyAlias ${alias}`, '  LogLevel ERROR'];
    // Never reuse an unverified master from an old version or from a previous runtime.
    const socketId = createHash('sha256').update(JSON.stringify([configPath, alias, endpoints[alias]?.endpoint || ''])).digest('hex').slice(0, 32);
    const proxySnippet = proxyUrlFile
      ? `unset NODE_USE_ENV_PROXY; if [ -s "$6" ]; then p=$(cat "$6"); export HTTPS_PROXY="$p" https_proxy="$p" HTTP_PROXY="$p" http_proxy="$p" NO_PROXY=localhost,127.0.0.1,::1 no_proxy=localhost,127.0.0.1,::1; fi; `
      : '';
    const proxyArg = proxyUrlFile ? ` "${proxyUrlFile}"` : '';
    lines.push(
      `Host ${link}`,
      '  User root',
      // The CLI's command mode refuses missing sessions even if the store changes after the local check.
      // shortcut: 0.8.1 exposes this as an internal option; switch to a public no-create flag when available.
      `  ProxyCommand /bin/sh -c 'exec 2>>"$5"; grep -qF "\\"$1\\": {" "$2" 2>/dev/null || { echo "[colab] $1 is not running" >&2; exit 1; }; ${proxySnippet}exec "$3" --config "$2" ssh --proxy-mode --colab-internal-mode cmd -s "$1" -i "$4"' sh ${alias} "${storePath}" "${colabPath}" "${keyPath}.pub" "${logPath}"${proxyArg}`,
      ...auth,
      '  ControlMaster auto',
      `  ControlPath ~/.ssh/agy-colab-v2-${socketId}`,
      '  ControlPersist 10m',
      '  ServerAliveInterval 30',
      '  ServerAliveCountMax 4',
      ''
    );
  }
  return markSshConfig(lines.join('\n'));
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function readFileSafe(file) {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

function writePrivate(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

// Smoothly migrates legacy colab-hosts.json entries: assigns deterministic fixed local ports starting at 24101,
// preserves legacy Drive mount choices, and strips removed Antigravity-coupled fields (keepSignIn, installRequirements).
export function normalizeColabHosts(rawList) {
  if (!Array.isArray(rawList) || rawList.some(item => typeof item?.alias !== 'string' || !NAME_RE.test(item.alias) || !COLAB_GPUS.includes(item.gpu))) {
    throw Error('Colab 主机记录异常，已保留原文件，请先核对。');
  }
  if (new Set(rawList.map(h => h.alias.toLowerCase())).size !== rawList.length) {
    throw Error('Colab 主机名称重复（不区分大小写），请先核对原文件。');
  }
  const claimedPorts = [];
  for (const item of rawList) {
    if (isValidPort(item.localPort) && !claimedPorts.includes(Number(item.localPort))) {
      claimedPorts.push(Number(item.localPort));
    }
  }
  const used = new Set();
  return rawList.map(item => {
    let localPort;
    if (isValidPort(item.localPort) && !used.has(Number(item.localPort))) {
      localPort = Number(item.localPort);
    } else {
      localPort = allocateLocalPort([...used, ...claimedPorts]);
    }
    used.add(localPort);
    const remote = typeof item.rcloneRemote === 'string' ? item.rcloneRemote.trim() : '';
    let driveMode;
    if (COLAB_DRIVE_MODES.includes(item.driveMode)) {
      driveMode = item.driveMode === 'rclone' && !remote ? 'none' : item.driveMode;
    } else {
      // Legacy hosts always mounted Drive (rclone if configured, else official).
      driveMode = remote ? 'rclone' : 'official';
    }
    const driveFolder = typeof item.driveFolder === 'string' && item.driveFolder.trim()
      ? item.driveFolder.trim().replace(/^\/+|\/+$/g, '')
      : `agy-max/${item.alias}`;
    return {
      alias: item.alias,
      gpu: item.gpu,
      highMem: Boolean(item.highMem),
      localPort,
      transport: item.transport || 'local-forward',
      driveMode,
      driveFolder,
      ...(driveMode === 'rclone' && remote ? { rcloneRemote: remote } : {}),
      autoStop: item.autoStop === true,
      ...(item.computeOwner ? { computeOwner: item.computeOwner } : {}),
      ...(item.allocationPending ? { allocationPending: item.allocationPending } : {}),
      ...(item.startedAt ? { startedAt: item.startedAt } : {})
    };
  });
}

export function createColab({
  home = homedir(), dataDir, platform = process.platform, env = process.env,
  execute = execFileAsync, spawnProcess = spawn, exists = existsSync,
  netBridge = null, signal,
  timers = { setTimeout, clearTimeout }, ssh = env.ANTIGRAVITY_SSH_BIN || 'ssh',
  transport = null,
  checkPortFree = port => assertLocalPortFree(port),
  waitPortListening = null,
  ensureHostKeyFn = null,
  generatePassword = generateGatewayPassword
}) {
  const configPath = join(home, '.ssh', 'agy-max-colab.conf');
  const storePath = join(dataDir, 'colab-sessions.json');
  const registryPath = join(dataDir, 'colab-hosts.json');
  const knownHostPath = alias => join(dataDir, `colab-known-${alias}`);
  const logPath = join(dataDir, 'colab-ssh.log');
  // shortcut: validated on macOS first; transport and gateway scripts avoid macOS-only assumptions for future platforms.
  const supported = platform === 'darwin';
  const cli = () => findColabCli({ env, home, exists });
  let login = null; // { child, done } while the CLI waits for the pasted authorization code
  const mounts = new Map(); // alias -> { child, output, url, done, mode, driveFolder, rcloneRemote }
  const runtimeDrives = new Map(); // alias -> { mode, driveFolder, rcloneRemote, mounted }
  const activePasswords = new Map(); // alias -> ephemeral random root password (memory only, never written to disk)
  const idleBaselines = new Map();
  const lastErrors = new Map(); // alias -> { message, raw, at }
  const observeIdle = createColabIdleClock();
  const stopping = new Set();

  // The CLI treats truncated JSON as an empty store. Never authorize a paid
  // operation or a successful stop on the strength of that fallback.
  function readSessions() {
    let raw;
    try { raw = readFileSync(storePath, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return Object.create(null); throw error; }
    let sessions;
    try { sessions = JSON.parse(raw); } catch {}
    if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions) ||
        Object.values(sessions).some(s => typeof s?.endpoint !== 'string' || !s.endpoint.trim())) {
      throw Error('Colab 会话记录损坏，无法确认运行状态，请先在管理会话中核对。');
    }
    if (new Set(Object.values(sessions).map(s => s.endpoint)).size !== Object.keys(sessions).length) {
      throw Error('同一 Colab 运行时对应多个主机，请先核对会话。');
    }
    return Object.assign(Object.create(null), sessions);
  }

  // Shared by overlapping windows, plugin instances and sidecar restarts.
  // A crash leaves the persistent allocationPending record in the registry.
  async function withRuntimeLock(fn, { waitMs = 0 } = {}) {
    signal?.throwIfAborted();
    mkdirSync(dataDir, { recursive: true });
    const lock = join(dataDir, 'colab-operation.lock');
    const owner = process.pid + ':' + randomUUID();
    const temp = lock + '.' + randomUUID();
    const busy = () => Error('正在开机、核对或释放 Colab，请稍后重试。');
    const publish = path => {
      try { linkSync(temp, path); return true; }
      catch (error) { if (error.code === 'EEXIST') return false; throw error; }
    };
    const release = path => {
      if (readFileSafe(path) === owner) rmSync(path, { force: true });
    };
    writeFileSync(temp, owner, { flag: 'wx', mode: 0o600 });
    try {
      const deadline = Date.now() + Math.max(0, Number(waitMs) || 0);
      while (true) {
        signal?.throwIfAborted();
        const previous = readFileSafe(lock);
        if (previous) {
          const pid = Number(previous.split(':')[0]);
          let dead = false;
          if (Number.isSafeInteger(pid) && pid > 0) {
            try { process.kill(pid, 0); }
            catch (error) { if (error.code === 'ESRCH') dead = true; }
          }
          if (dead) {
            // Only one contender may reap this exact dead owner's lock.
            const guard = lock + '.reap-' + createHash('sha256').update(previous).digest('hex');
            if (publish(guard)) {
              try {
                if (readFileSafe(lock) === previous) {
                  rmSync(lock, { force: true });
                  if (publish(lock)) break;
                }
              } finally { release(guard); }
            }
          }
        } else if (publish(lock)) {
          break;
        }
        if (Date.now() >= deadline) throw busy();
        await new Promise(resolve => timers.setTimeout(resolve, 120));
      }
      try { return await fn(); } finally { release(lock); }
    } finally { rmSync(temp, { force: true }); }
  }

  const hosts = () => {
    if (!supported || !existsSync(registryPath)) return [];
    const list = readJson(registryPath, null)?.hosts;
    return normalizeColabHosts(list);
  };
  const find = alias => hosts().find(item => item.alias === alias) || null;
  const running = alias => Boolean(readSessions()[alias]);
  const configFor = alias => (find(alias) ? configPath : '');

  const gatewayTransport = transport || createLocalForwardTransport({
    ssh,
    configPath,
    linkPrefix: COLAB_LINK_PREFIX,
    platform,
    execute,
    spawnProcess,
    timers,
    checkPortFree,
    waitListening: waitPortListening,
    reconcileRuntime: async (alias, expectedEndpoint) => {
      if (signal?.aborted || stopping.has(alias)) return false;
      try {
        await withRuntimeLock(() => syncSessions());
      } catch {
        return false;
      }
      if (stopping.has(alias) || readJson(storePath, {})?.[alias]?.endpoint !== expectedEndpoint) return false;
      try {
        await prepareTransport(alias);
        await openShared(alias);
        return true;
      } catch {
        return false;
      }
    }
  });

  function gatewaySnapshot(item, isRunning, includePassword) {
    const live = isRunning ? gatewayTransport.get(item.alias) : null;
    const password = includePassword && isRunning && live ? (activePasswords.get(item.alias) || '') : '';
    return {
      type: live?.type || item.transport || 'local-forward',
      host: live?.host || GATEWAY_HOST,
      port: live?.port || item.localPort,
      user: live?.user || GATEWAY_USER,
      command: live?.command || formatSshCommand(item.localPort),
      connected: Boolean(isRunning && live),
      ...(password ? { password } : {})
    };
  }

  const describe = ({ includePassword = false } = {}) => {
    let sessions;
    try { sessions = readSessions(); } catch { sessions = null; }
    return hosts().map(({ computeOwner, ...item }) => {
      const isRunning = Boolean(sessions?.[item.alias]);
      const rtDrive = isRunning ? runtimeDrives.get(item.alias) : null;
      const savedKeyCount = readSavedAuthorizedKeys(dataDir, item.alias).length;
      return {
        ...item,
        highMem: Boolean(item.highMem),
        driveMode: rtDrive?.mode || item.driveMode,
        driveFolder: rtDrive?.driveFolder || item.driveFolder,
        ...(rtDrive?.rcloneRemote ? { rcloneRemote: rtDrive.rcloneRemote } : item.rcloneRemote ? { rcloneRemote: item.rcloneRemote } : {}),
        driveMounted: Boolean(rtDrive?.mounted),
        running: isRunning,
        uncertain: !sessions || Boolean(item.allocationPending),
        allocationLockActive: isAllocationLockActive(item.allocationPending),
        mounting: mounts.has(item.alias),
        activeGpu: sessions?.[item.alias]?.accelerator || '',
        savedKeyCount,
        gateway: gatewaySnapshot(item, isRunning, includePassword),
        ...(lastErrors.has(item.alias) ? { lastError: { message: lastErrors.get(item.alias).message, at: lastErrors.get(item.alias).at } } : {})
      };
    });
  };

  async function colabExecEnv(extra = {}) {
    if (netBridge) {
      const bridged = await netBridge.proxyEnv(env);
      return { ...bridged, ...extra };
    }
    if (!Object.keys(extra).length && !Object.hasOwn(env || {}, 'NODE_USE_ENV_PROXY')) return undefined;
    const next = { ...env, ...extra };
    delete next.NODE_USE_ENV_PROXY;
    return next;
  }

  async function execColab(args, { timeout = 30000, stdin, extraEnv = {}, retryNetwork = true } = {}) {
    const colab = requireCli();
    const runOnce = async () => {
      const cmdEnv = await colabExecEnv(extraEnv);
      const opts = { timeout, windowsHide: true, ...(cmdEnv ? { env: cmdEnv } : {}) };
      signal?.throwIfAborted();
      const query = execute(colab, args, { ...opts, signal });
      query.child?.stdin?.on?.('error', () => {});
      if (stdin !== undefined) query.child?.stdin?.end(stdin);
      return query;
    };
    try {
      return await runOnce();
    } catch (error) {
      const detail = `${error?.stderr || ''}\n${error?.message || ''}`;
      if (retryNetwork && netBridge && NETWORK_ERROR_RE.test(detail)) {
        netBridge.reportFailure(detail);
        return runOnce();
      }
      throw error;
    }
  }

  function recordError(alias, message, raw = '') {
    if (!alias) return;
    lastErrors.set(alias, {
      message: String(message || '').slice(0, 500),
      raw: String(raw || '').slice(0, 500),
      at: Date.now()
    });
  }

  function clearError(alias) {
    lastErrors.delete(alias);
  }

  function requireCli() {
    if (!supported) throw Error('Colab 连接暂只支持 macOS');
    const colab = cli();
    if (!colab) throw Error('没有找到 Colab 命令行工具，请先在终端运行 uv tool install google-colab-cli');
    return colab;
  }

  function writeConfig(list, keyPath, colab) {
    mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 });
    writePrivate(configPath, renderColabSshConfig({
      hosts: list, configPath, storePath, colabPath: colab, keyPath, logPath,
      endpoints: readJson(storePath, {}),
      proxyUrlFile: netBridge?.proxyFile || ''
    }));
  }

  function saveHosts(list) {
    mkdirSync(dataDir, { recursive: true });
    writePrivate(registryPath, `${JSON.stringify({ hosts: list }, null, 2)}\n`);
  }

  // Runs a script through the one verified shared ControlMaster SSH connection.
  async function remoteScript(alias, script, { timeout = 120000, args = [], input } = {}) {
    signal?.throwIfAborted();
    const encoded = Buffer.from(script, 'utf8').toString('base64');
    const command = [`sh -c "$(echo ${encoded} | base64 -d)" sh`, ...args.map(arg => `'${String(arg).replace(/'/g, `'\\''`)}'`)].join(' ');
    const result = execute(ssh, ['-F', configPath, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', `${COLAB_LINK_PREFIX}${alias}`, command],
      { timeout, windowsHide: true, signal });
    result.child?.stdin?.on?.('error', () => {});
    result.child?.stdin?.end(input);
    return result;
  }

  async function kernelExec(alias, code, seconds) {
    return (await execColab(['--config', storePath, 'exec', '-s', alias, '--timeout', String(seconds)], {
      timeout: (seconds + 15) * 1000,
      stdin: code,
      retryNetwork: true
    })).stdout;
  }

  const pins = new Map();
  async function pinHostKey(alias) {
    const endpoint = readJson(storePath, {})?.[alias]?.endpoint;
    if (!endpoint) throw Error('找不到要验证的 Colab 运行时');
    const pinned = knownHostPath(alias);
    if (pins.get(alias) === endpoint && existsSync(pinned)) return;
    const stdout = await kernelExec(alias, `from pathlib import Path\nprint('AGY_HOST_KEY', Path('/etc/ssh/ssh_host_ed25519_key.pub').read_text().strip())\n`, 20);
    const key = String(stdout).match(/^AGY_HOST_KEY ([A-Za-z0-9-]+ [A-Za-z0-9+/]{68})(?: [^\r\n]*)?$/m)?.[1];
    if (!key || key.split(' ')[0] !== 'ssh-ed25519' || readJson(storePath, {})?.[alias]?.endpoint !== endpoint) throw Error('无法验证 Colab 的 SSH 主机密钥');
    writePrivate(pinned, `${alias} ${key}\n`);
    pins.set(alias, endpoint);
  }

  async function prepareTransport(alias) {
    const colab = requireCli();
    const { keyPath } = await ensureMaxKey({ home, platform, execute });
    await pinHostKey(alias);
    writeConfig(hosts(), keyPath, colab);
  }

  async function trustedScript(alias, script, options) {
    await prepareTransport(alias);
    return remoteScript(alias, script, options);
  }

  const driveFolderOf = (host, overrideFolder = '') => (overrideFolder || host.driveFolder || `agy-max/${host.alias}`).replace(/^\/+|\/+$/g, '');
  const driveRoot = (host, overrideFolder = '') => `/content/drive/MyDrive/${driveFolderOf(host, overrideFolder)}`;

  // Opens the single ControlMaster session so subsequent control calls and the gateway port forward ride it at once.
  async function openShared(alias) {
    if (netBridge) await netBridge.ensureStarted();
    const attempt = () => execute(ssh, ['-F', configPath, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=60', `${COLAB_LINK_PREFIX}${alias}`, 'true'],
      { timeout: 120000, windowsHide: true });
    try {
      return await attempt();
    } catch (error) {
      const reason = `${readFileSafe(logPath)}\n${error.stderr || ''}`;
      if (netBridge && NETWORK_ERROR_RE.test(reason)) {
        netBridge.reportFailure(reason);
        await execute(ssh, ['-F', configPath, '-O', 'exit', `${COLAB_LINK_PREFIX}${alias}`], { timeout: 5000, windowsHide: true }).catch(() => {});
        writePrivate(logPath, '');
        try { return await attempt(); }
        catch (retryErr) {
          const retryReason = `${readFileSafe(logPath)}\n${retryErr.stderr || ''}`;
          const msg = colabErrorMessage(retryReason, `没能连上 Colab 机器 ${alias}`);
          recordError(alias, msg, retryReason);
          throw Error(msg);
        }
      }
      if (/Already-active SSH session|SSH session limit/.test(reason)) {
        await execute(ssh, ['-F', configPath, '-O', 'exit', `${COLAB_LINK_PREFIX}${alias}`], { timeout: 5000, windowsHide: true }).catch(() => {});
        writePrivate(logPath, '');
        try { return await attempt(); }
        catch (retryErr) {
          const retryReason = `${readFileSafe(logPath)}\n${retryErr.stderr || ''}`;
          const msg = colabErrorMessage(retryReason, `没能连上 Colab 机器 ${alias}`);
          recordError(alias, msg, retryReason);
          throw Error(msg);
        }
      }
      const msg = colabErrorMessage(reason, `没能连上 Colab 机器 ${alias}`);
      recordError(alias, msg, reason);
      throw Error(msg);
    }
  }

  async function readAccountEmail() {
    try {
      const { stdout } = await execColab(['whoami'], { timeout: 10000, stdin: '', retryNetwork: false });
      return parseColabWhoamiEmail(stdout);
    } catch {
      return '';
    }
  }

  async function status({ includeEmail = false } = {}) {
    if (!supported) return { supported: false };
    const colab = cli();
    const uv = findUv({ env, home, exists });
    if (!colab) return { supported: true, installed: false, uv: Boolean(uv) };
    try {
      const usageP = execColab(['usage'], { timeout: 30000, stdin: '' });
      const emailP = includeEmail ? readAccountEmail() : Promise.resolve('');
      const [usageRes, email] = await Promise.all([usageP, emailP]);
      const usage = parseColabUsage(usageRes.stdout);
      if (!usage) throw Error('无法读取 Colab 额度');
      return { supported: true, installed: true, signedIn: true, uv: Boolean(uv), ...(email ? { email } : {}), ...usage };
    } catch (error) {
      if (parseColabAuthUrl(error.stderr)) return { supported: true, installed: true, signedIn: false, uv: Boolean(uv) };
      throw Error(colabErrorMessage(error.stderr, error.message || '无法读取 Colab 额度'));
    }
  }

  function assertAccountCanChange() {
    if (mounts.size || Object.keys(readSessions()).length || hosts().some(h => h.allocationPending)) {
      throw Error('仍有运行时或开机结果待确认，请先核对并释放机器，再切换算力账号。');
    }
  }

  async function logout() {
    requireCli();
    assertAccountCanChange();
    const owner = await accountId();
    const active = await syncSessions({ readOnly: true, owner });
    if (active.length) throw Error('Colab 账号仍有运行时，已保留登录和本地会话。请先核对并释放所有运行时。');
    login?.child.kill();
    login = null;
    await execColab(['logout'], { timeout: 15000, stdin: '', retryNetwork: false })
      .catch(error => { throw Error(colabErrorMessage(error.stderr, '退出 Colab 账号失败')); });
    saveHosts(hosts().map(item => {
      const { computeOwner, ...rest } = item;
      return rest;
    }));
    return { ok: true, supported: true, installed: true, signedIn: false, uv: Boolean(findUv({ env, home, exists })) };
  }

  async function driveInfo({ probeQuota = true } = {}) {
    if (!supported) return { supported: false, installed: false, remotes: [] };
    const info = await inspectLocalRclone({ env, home, exists, execute, probeQuota });
    return { supported: true, ...info };
  }

  async function installCli() {
    if (!supported) throw Error('Colab 连接暂只支持 macOS');
    const uv = findUv({ env, home, exists });
    if (!uv) return { installed: false, needsUv: true };
    await execute(uv, ['tool', 'install', 'google-colab-cli'], { timeout: 600000, windowsHide: true })
      .catch(error => { throw Error(colabErrorMessage(error.stderr || error.message, '安装 Colab 命令行工具失败')); });
    return status();
  }

  async function startLogin() {
    const colab = requireCli();
    assertAccountCanChange();
    login?.child.kill();
    const cmdEnv = await colabExecEnv();
    signal?.throwIfAborted();
    const child = spawnProcess(colab, ['usage'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(cmdEnv ? { env: cmdEnv } : {}) });
    child.once('error', () => { stderr = 'Colab 命令行工具启动失败'; });
    child.stdin?.on?.('error', () => {});
    let stdout = '';
    let stderr = '';
    const current = { child };
    login = current;
    current.done = new Promise(resolve => child.on('close', code => {
      if (login === current) login = null;
      resolve({ code, stdout, stderr });
    }));
    const killTimer = setTimeout(() => child.kill(), 600000);
    killTimer.unref?.();
    child.on('close', () => clearTimeout(killTimer));
    child.stdout.on('data', chunk => { stdout += chunk; });
    const url = await new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => reject(Error('Colab 命令行工具没有给出登录链接')), 30000);
      child.stderr.on('data', chunk => {
        stderr += chunk;
        const found = parseColabAuthUrl(stderr);
        if (found) { clearUp(found); }
      });
      const clearUp = found => { clearTimeout(giveUp); resolve(found); };
      current.done.then(({ code }) => {
        clearTimeout(giveUp);
        const usage = parseColabUsage(stdout);
        if (usage) resolve('');
        else reject(Error(colabErrorMessage(stderr, `Colab 命令行工具意外退出（${code}）`)));
      });
    });
    return url ? { url } : { signedIn: true, ...parseColabUsage(stdout) };
  }

  async function finishLogin(code) {
    assertAccountCanChange();
    const clean = String(code || '').trim();
    if (!AUTH_CODE_RE.test(clean)) throw Error('授权码格式不对，请从 Google 页面完整复制');
    if (!login) throw Error('登录已过期，请重新点「用 Google 登录」');
    const { done, child } = login;
    child.stdin.end(`${clean}\n`);
    const result = await done;
    const usage = parseColabUsage(result.stdout);
    if (result.code !== 0 || !usage) throw Error(colabErrorMessage(result.stderr, '授权码无效或已过期，请重新登录'));
    const email = await readAccountEmail();
    return { supported: true, installed: true, signedIn: true, ...(email ? { email } : {}), ...usage };
  }

  function checkedDriveFolder(value) {
    const folder = String(value || '').trim().replace(/^\/+|\/+$/g, '');
    if (folder && (!FOLDER_RE.test(folder) || folder.split('/').some(part => !part.trim() || part === '.' || part === '..'))) {
      throw Error('Drive 文件夹必须是相对于「我的云端硬盘」的路径，例如 训练/实验一');
    }
    return folder;
  }

  function assertDriveAvailable(alias, folder, remote) {
    for (const other of hosts()) {
      if (other.alias === alias) continue;
      const reserved = [other, runtimeDrives.get(other.alias), mounts.get(other.alias)];
      if (reserved.some(item => item && (item.driveMode ?? item.mode) !== 'none'
          && (item.rcloneRemote || '') === remote && driveFolderOf(item) === folder)) {
        throw Error('这个 Drive 工作目录已被另一台 Colab 主机使用。');
      }
    }
  }

  async function saveHost({
    alias, gpu, highMem = false, localPort,
    driveMode, driveFolder = '', rcloneRemote, autoStop, allowChangeDrive = false
  }) {
    const name = String(alias || '').trim();
    if (!NAME_RE.test(name) || name.startsWith(COLAB_LINK_PREFIX)) throw Error('名称只能用字母、数字、点、横线和下划线');
    if (!COLAB_GPUS.includes(gpu)) throw Error('不支持的 GPU 类型');

    const currentList = hosts();
    const prev = currentList.find(item => item.alias === name) || null;
    const otherHosts = currentList.filter(item => item.alias !== name);
    if (otherHosts.some(item => item.alias.toLowerCase() === name.toLowerCase())) {
      throw Error('Colab 主机名称已存在，名称不区分大小写。');
    }
    const otherPorts = otherHosts.map(item => item.localPort);

    const resolvedPort = localPort !== undefined && localPort !== null && String(localPort).trim() !== ''
      ? allocateLocalPort(otherPorts, localPort)
      : (prev ? prev.localPort : allocateLocalPort(otherPorts));
    if (prev && running(name) && resolvedPort !== prev.localPort) {
      throw Error('这台 Colab 机器正在运行中，请先关机释放后再修改固定端口。');
    }

    const remoteRaw = rcloneRemote === undefined ? (prev?.rcloneRemote || '') : String(rcloneRemote).trim();
    let mode;
    if (driveMode !== undefined && driveMode !== '') {
      if (!COLAB_DRIVE_MODES.includes(driveMode)) throw Error('不支持的 Google Drive 挂载方式');
      mode = driveMode;
    } else if (prev) {
      mode = prev.driveMode;
    } else {
      mode = remoteRaw ? 'rclone' : 'none';
    }
    const remote = mode === 'rclone' ? remoteRaw : '';
    if (mode === 'rclone') {
      if (!remote || !RCLONE_REMOTE.test(remote)) throw Error('rclone remote 名称无效，只填本机配置的 remote 名，不带冒号。');
    }

    const selected = checkedDriveFolder(driveFolder) || prev?.driveFolder || `agy-max/${name}`;
    const driveChanged = Boolean(prev && (
      mode !== prev.driveMode
      || (mode !== 'none' && (selected !== driveFolderOf(prev) || remote !== (prev.rcloneRemote || '')))
    ));
    if (driveChanged) {
      if (prev.allocationPending) throw Error('上次开机尚未确认，暂不能更换 Drive。');
      if (mounts.has(name)) throw Error('Drive 正在挂载，暂不能更换 Drive 配置。');
      if (running(name) && runtimeDrives.get(name)?.mounted) {
        throw Error('这台 Colab 机器正在运行并已挂载 Drive，请先关机释放后再更换 Drive 配置。');
      }
      if (!allowChangeDrive) throw Error('更换 Drive 或工作目录请确认保存变更，或新建一个 Colab 主机。');
    }
    if (mode !== 'none') assertDriveAvailable(name, selected, remote);

    const colab = requireCli();
    const { keyPath } = await ensureMaxKey({ home, platform, execute });
    const entry = {
      alias: name,
      gpu,
      highMem: Boolean(highMem),
      localPort: resolvedPort,
      transport: prev?.transport || 'local-forward',
      driveMode: mode,
      driveFolder: selected,
      ...(mode === 'rclone' && remote ? { rcloneRemote: remote } : {}),
      autoStop: autoStop === undefined ? prev?.autoStop === true : autoStop === true,
      ...(prev?.computeOwner ? { computeOwner: prev.computeOwner } : {}),
      ...(prev?.allocationPending ? { allocationPending: prev.allocationPending } : {}),
      ...(prev?.startedAt ? { startedAt: prev.startedAt } : {})
    };
    const list = [...otherHosts, entry];
    writeConfig(list, keyPath, colab);
    saveHosts(list);
    return { ok: true, alias: name, localPort: resolvedPort, command: formatSshCommand(resolvedPort), configFile: configPath };
  }

  async function deleteHost(alias) {
    const name = String(alias || '').trim();
    const currentList = hosts();
    const host = currentList.find(item => item.alias === name);
    if (!host) throw Error('不是 Colab 主机');
    if (running(name) || stopping.has(name) || mounts.has(name)) {
      throw Error('这台 Colab 机器正在运行或操作中，请先释放关机后再删除。');
    }
    // Never silently delete a host with an unconfirmed allocation lock until cloud confirms zero untracked machines.
    if (host.allocationPending) {
      const active = await syncSessions({ readOnly: true }).catch(error => {
        throw new Error('无法核对云端 Colab 运行时，暂不能删除防重锁定中的主机。请检查网络后重试或先点「核对解锁」。', { cause: error });
      });
      const unexpected = active.filter(row => row.name === '?' || !(host.allocationPending.endpoints || []).includes(row.endpoint));
      if (unexpected.length) {
        throw Error(`云端检测到未识别的运行中机器（${unexpected.map(r => r.endpoint).join(', ')}），请先到 Colab「管理会话」确认是否正在计费并释放后再删除。`);
      }
    }
    const remaining = currentList.filter(item => item.alias !== name);
    saveHosts(remaining);
    const colabBin = cli();
    if (colabBin) {
      try {
        const { keyPath } = await ensureMaxKey({ home, platform, execute });
        writeConfig(remaining, keyPath, colabBin);
      } catch {}
    }
    try { rmSync(knownHostPath(name), { force: true }); } catch {}
    try {
      const kp = hostKeyPaths(dataDir, name);
      rmSync(kp.privatePath, { force: true });
      rmSync(kp.publicPath, { force: true });
    } catch {}
    try { clearSavedAuthorizedKeys(dataDir, name); } catch {}
    gatewayTransport.close(name);
    activePasswords.delete(name);
    runtimeDrives.delete(name);
    idleBaselines.delete(name);
    pins.delete(name);
    observeIdle(name, false);
    clearError(name);
    return { ok: true, alias: name };
  }

  // Provisions the isolated sshd (persistent host key, fresh random password, restored authorized_keys)
  // and opens the configured transport (default: local loopback port forward).
  async function provisionGateway(alias, { onDetail = () => {} } = {}) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    const endpoint = readSessions()[alias]?.endpoint;
    if (!endpoint) throw Error('Colab 运行时未启动');

    onDetail('gateway', '准备稳定主机密钥与隔离 SSH 服务');
    const keyLoader = ensureHostKeyFn || (name => ensureHostKey(name, { dataDir, platform, execute }));
    const hostKey = await keyLoader(alias);
    const savedKeys = readSavedAuthorizedKeys(dataDir, alias);
    const password = generatePassword();

    const payload = JSON.stringify({
      port: REMOTE_GATEWAY_SSHD_PORT,
      hostKey: hostKey.privateKey,
      hostPub: hostKey.publicKey,
      password,
      authorizedKeys: savedKeys
    });
    const { stdout } = await remoteScript(alias, COLAB_GATEWAY_SSHD_SETUP, { timeout: 60000, input: payload })
      .catch(error => {
        const detail = String(error?.stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ');
        throw Error(detail ? `隔离 SSH 服务启动失败：${detail}` : `隔离 SSH 服务启动失败：${error?.message || error}`);
      });
    if (!String(stdout).includes('AGY_GATEWAY_SSHD_READY')) {
      throw Error('未能在 Colab 运行时内启动隔离 SSH 服务。');
    }

    // Snapshot before clients can connect and start jobs that must not enter the idle baseline.
    await captureIdleBaseline(alias);
    signal?.throwIfAborted();
    if (readSessions()[alias]?.endpoint !== endpoint) throw Error('运行时已变化，未建立转发。');
    onDetail('gateway', `打开本机端口转发 127.0.0.1:${host.localPort}`);
    const gw = await gatewayTransport.open(alias, {
      localPort: host.localPort,
      remotePort: REMOTE_GATEWAY_SSHD_PORT,
      endpoint
    });
    activePasswords.set(alias, password);
    return { ...gw, password };
  }

  function storeAuthorizedKeySnapshot(alias, stdout) {
    // Distinguish a verified empty file (all keys revoked) from a failed or truncated read.
    const match = /^AGY_AUTHORIZED_KEYS\r?\n([\s\S]*)$/m.exec(String(stdout || ''));
    return match ? saveAuthorizedKeys(dataDir, alias, match[1]) : null;
  }

  async function syncAuthorizedKeys(alias) {
    if (signal?.aborted || stopping.has(alias) || !find(alias) || !running(alias)) return null;
    try {
      const endpoint = readSessions()[alias].endpoint;
      const { stdout } = await trustedScript(alias, COLAB_READ_AUTHORIZED_KEYS, { timeout: 15000 });
      if (stopping.has(alias) || readSessions()[alias]?.endpoint !== endpoint || signal?.aborted) return null;
      return storeAuthorizedKeySnapshot(alias, stdout);
    } catch {
      return null;
    }
  }

  function clearAuthorizedKeys(alias) {
    if (!find(alias)) throw Error('不是 Colab 服务器');
    if (running(alias)) throw Error('运行时会自动备份免密公钥，请先关机释放后再清空。');
    return clearSavedAuthorizedKeys(dataDir, alias);
  }

  async function captureIdleBaseline(alias) {
    const baseline = idleBaselines.get(alias);
    if (!baseline || baseline.processes !== null) return;
    // Snapshot once after isolated sshd starts and before external clients connect.
    baseline.processes = '';
    try {
      const { stdout } = await remoteScript(alias, COLAB_IDLE_PROBE, { timeout: 20000, args: ['baseline'] });
      const rows = JSON.parse(stdout);
      if (Array.isArray(rows) && rows.length && rows.every(row => typeof row === 'string')) {
        baseline.processes = JSON.stringify(rows);
      }
    } catch { /* Without a clean baseline this runtime is only released manually. */ }
  }

  async function probeDriveState(alias) {
    const script = `set -eu
if mountpoint -q /content/drive/MyDrive 2>/dev/null && [ "$(findmnt -rn -M /content/drive/MyDrive -o FSTYPE 2>/dev/null || true)" = fuse.rclone ]; then
  ${COLAB_RCLONE_CHECK}
  echo rclone
elif [ -d /root/.agy-colab-rclone/cache ] && [ ! -f /root/.agy-colab-rclone/flushed ]; then
  echo rclone-dropped
elif mountpoint -q /content/drive 2>/dev/null && [ -d /content/drive/MyDrive ]; then
  echo official
elif [ -f /content/.agy-drive-active ]; then
  echo official-dropped
else
  echo none
fi`;
    const { stdout } = await remoteScript(alias, script, { timeout: 30000 });
    const state = String(stdout || '').trim().split(/\r?\n/).at(-1)?.trim() || '';
    if (!['rclone', 'official', 'official-dropped', 'rclone-dropped', 'none'].includes(state)) {
      throw Error('Unknown mount status');
    }
    return state;
  }

  async function isMounted(alias) {
    try {
      const state = await probeDriveState(alias);
      return state === 'official' || state === 'rclone';
    } catch (error) {
      throw new Error('无法确认 Drive 挂载状态，已保留现有挂载和缓存；请恢复连接后重试。', { cause: error });
    }
  }

  async function prepareDriveWorkspace(alias, { mode, driveFolder, rcloneRemote }) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    signal?.throwIfAborted();
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    const folder = checkedDriveFolder(driveFolder) || checkedDriveFolder(host.driveFolder) || `agy-max/${alias}`;
    const root = `/content/drive/MyDrive/${folder}`;
    const isRclone = mode === 'rclone';
    const script = `set -eu
${isRclone ? '[ "$(findmnt -rn -M /content/drive/MyDrive -o FSTYPE)" = fuse.rclone ]' : 'mountpoint -q /content/drive'}
[ -d /content/drive/MyDrive ]
${isRclone ? '' : ': > /content/.agy-drive-active\nrm -f /content/.agy-drive-flushed'}
${COLAB_WORKSPACE_PREP}`;
    await remoteScript(alias, script, { timeout: 60000, args: [root] })
      .catch(error => { throw new Error('Colab Drive 工作目录（~/workspace）准备失败，运行时仍保留，可重试挂载。', { cause: error }); });
    runtimeDrives.set(alias, { mode, driveFolder: folder, rcloneRemote: isRclone ? rcloneRemote : '', mounted: true });
    return { ok: true, driveRoot: root };
  }

  function startOfficialMount(alias, { driveFolder }) {
    const colab = requireCli();
    const state = { child: null, output: '', url: '', done: null, ready: null, mode: 'official', driveFolder, rcloneRemote: '' };
    mounts.set(alias, state);
    state.ready = (async () => {
      let mountEnv;
      try {
        mountEnv = (await colabExecEnv({ BROWSER: '/usr/bin/true' })) || { ...env, BROWSER: '/usr/bin/true' };
      } catch (err) {
        if (mounts.get(alias) === state) mounts.delete(alias);
        return { failed: err?.message || '无法准备挂载环境' };
      }
      signal?.throwIfAborted();
      const child = spawnProcess(colab, ['--config', storePath, 'drivemount', '-s', alias, '/content/drive'],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: true, env: mountEnv });
      state.child = child;
      state.done = new Promise(resolve => {
        const finish = code => {
          if (mounts.get(alias) === state) mounts.delete(alias);
          resolve({ code });
        };
        child.once('error', () => finish('无法启动'));
        child.once('close', finish);
      });
      child.stdin.on?.('error', () => {});
      const scan = chunk => {
        state.output += String(chunk);
        const found = parseColabAuthUrl(state.output.slice(0, state.output.lastIndexOf('\n') + 1));
        if (found) state.url = found;
      };
      child.stdout.on('data', scan);
      child.stderr.on('data', scan);
      const waitTimer = setTimeout(() => { if (mounts.get(alias) === state) child.kill(); }, 900000);
      waitTimer.unref?.();
      return new Promise(resolve => {
        const poll = setInterval(() => {
          if (state.url) { clearInterval(poll); resolve({ needsConsent: state.url }); }
        }, 400);
        state.done.then(async ({ code }) => {
          clearInterval(poll); clearTimeout(waitTimer);
          if (code === 0 && /Mounted at/.test(state.output)) {
            try {
              const ws = await prepareDriveWorkspace(alias, { mode: 'official', driveFolder });
              resolve({ mounted: true, driveRoot: ws.driveRoot });
            } catch (err) {
              resolve({ failed: err.message });
            }
          } else {
            resolve({ failed: colabErrorMessage(state.output, `挂载 Google Drive 失败（退出码 ${code}）`) });
          }
        });
      });
    })();
    return state.ready;
  }

  // Mounts Google Drive either during start (when host.driveMode !== 'none') or on-demand while running.
  async function mountDrive(alias, { driveMode, driveFolder, rcloneRemote } = {}) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    signal?.throwIfAborted();
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    if (!running(alias)) throw Error('请先开机后再挂载 Google Drive。');
    if (!gatewayTransport.isOpen(alias)) throw Error('请先重新接通 SSH 网关，再挂载 Google Drive。');

    const mode = driveMode && driveMode !== 'none'
      ? driveMode
      : (host.driveMode !== 'none' ? host.driveMode : (rcloneRemote ? 'rclone' : 'official'));
    if (mode !== 'official' && mode !== 'rclone') throw Error('请选择官方 Google Drive 或独立 rclone Drive。');
    const folder = checkedDriveFolder(driveFolder) || checkedDriveFolder(host.driveFolder) || `agy-max/${alias}`;
    const remote = mode === 'rclone' ? String(rcloneRemote || host.rcloneRemote || '').trim() : '';
    if (mode === 'rclone' && (!remote || !RCLONE_REMOTE.test(remote))) {
      throw Error('rclone remote 名称无效，只填本机配置的 remote 名，不带冒号。');
    }

    assertDriveAvailable(alias, folder, remote);
    const stateNow = await probeDriveState(alias).catch(error => {
      throw new Error('无法确认 Drive 挂载状态，已保留现有挂载和缓存；请恢复连接后重试。', { cause: error });
    });
    signal?.throwIfAborted();
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    assertDriveAvailable(alias, folder, remote);
    if (stateNow === 'rclone-dropped' || stateNow === 'official-dropped') {
      throw Error('Drive 挂载意外断开，请先核对缓存和云端文件，已保留运行时。');
    }
    if (stateNow === 'official' || stateNow === 'rclone') {
      if (stateNow !== mode) throw Error('已有其他类型的 Drive 挂载，请先核对。');
      const ws = await prepareDriveWorkspace(alias, { mode: stateNow, driveFolder: folder, rcloneRemote: remote });
      return { mounted: true, driveRoot: ws.driveRoot };
    }
    const pending = mounts.get(alias);
    if (pending) return pending.url ? { needsConsent: pending.url } : pending.ready;
    if (mode === 'official') return startOfficialMount(alias, { driveFolder: folder });

    const entry = { url: '', mode: 'rclone', driveFolder: folder, rcloneRemote: remote };
    mounts.set(alias, entry);
    entry.ready = (async () => {
      const rclone = findRclone({ env, home, exists });
      if (!rclone) return { failed: '请先在 Mac 上安装 rclone，并配置好使用自有 OAuth 客户端的 Drive remote。' };
      let config;
      try {
        const { stdout } = await execute(rclone, ['config', 'show', remote], { timeout: 15000 });
        config = colabRcloneConfig(stdout, remote);
      } catch {
        return { failed: '本机 rclone remote 不可用；请检查名称、自有 OAuth 客户端和 Google 授权。' };
      }
      try {
        await trustedScript(alias, COLAB_RCLONE_MOUNT, { timeout: 180000, input: config });
        const ws = await prepareDriveWorkspace(alias, { mode: 'rclone', driveFolder: folder, rcloneRemote: remote });
        return { mounted: true, driveRoot: ws.driveRoot };
      } catch (err) {
        return { failed: err?.message || 'rclone 未能安全挂载；请检查 Colab 网络与 Drive 授权，或改用官方挂载。' };
      }
    })().finally(() => { if (mounts.get(alias) === entry) mounts.delete(alias); });
    return entry.ready;
  }

  // The user has allowed Drive access in the browser; release the CLI's Enter so the mount finishes.
  async function mountContinue(alias) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    signal?.throwIfAborted();
    const state = mounts.get(alias);
    const mounted = await isMounted(alias);
    signal?.throwIfAborted();
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    if (mounted) {
      const ws = await prepareDriveWorkspace(alias, { mode: state?.mode || 'official', driveFolder: state?.driveFolder || '' });
      return { mounted: true, driveRoot: ws.driveRoot };
    }
    if (!state) return { failed: '没有等待中的挂载，请重新点「挂载 Drive」' };
    if (!state.url) return state.ready;
    state.output = '';
    state.url = '';
    state.child.stdin.write('\n');
    state.ready = new Promise(resolve => {
      const poll = setInterval(() => {
        if (state.url) { clearInterval(poll); clearTimeout(timer); resolve({ needsConsent: state.url }); }
      }, 400);
      const timer = setTimeout(() => {
        clearInterval(poll);
        state.child.kill();
        resolve({ failed: '长时间没有完成挂载，请重试挂载' });
      }, 180000);
      state.done.then(async ({ code }) => {
        clearInterval(poll); clearTimeout(timer);
        if (code === 0 && /Mounted at/.test(state.output)) {
          try {
            const ws = await prepareDriveWorkspace(alias, { mode: 'official', driveFolder: state.driveFolder });
            resolve({ mounted: true, driveRoot: ws.driveRoot });
          } catch (err) {
            resolve({ failed: err.message });
          }
        } else if (/Credentials propagated/.test(state.output) && /mount failed/.test(state.output)) {
          // DriveFS can time out while the user is on Google's consent page. Reuse the granted credentials once.
          try { resolve(await mountDrive(alias, { driveMode: 'official', driveFolder: state.driveFolder })); }
          catch (error) { resolve({ failed: error.message }); }
        } else {
          resolve({ failed: colabErrorMessage(state.output, `挂载 Google Drive 失败（退出码 ${code}）`) });
        }
      });
    });
    return state.ready;
  }

  async function stop(alias, { expectedEndpoint, stillIdle } = {}) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    stopping.add(alias);
    try { return await withRuntimeLock(() => stopRuntime(alias, expectedEndpoint, stillIdle)); }
    finally { stopping.delete(alias); }
  }

  async function stopRuntime(alias, expectedEndpoint, stillIdle) {
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    requireCli();
    const endpoint = readSessions()[alias]?.endpoint;
    if (expectedEndpoint && endpoint !== expectedEndpoint) throw Error('原运行时已更换，已取消自动关机。');
    if (!endpoint || host.allocationPending) throw Error('未能确认要释放的运行时，请先核对 Colab 管理会话。');
    const assertCurrent = () => {
      signal?.throwIfAborted();
      if (readSessions()[alias]?.endpoint !== endpoint) throw Error('Colab 运行时已变更，已取消关机。');
    };
    const owner = await accountId();
    const active = await syncSessions({ readOnly: true, owner });
    assertCurrent();
    if (!active.some(row => row.endpoint === endpoint)) throw Error('当前算力账号下无法核对原运行时，已取消关机。');
    const pending = mounts.get(alias);
    if (pending) {
      if (!pending.url || !pending.child) throw Error('Google Drive 正在挂载，请等挂载结束再关机。');
      pending.child.kill();
      await pending.done;
    }
    assertCurrent();
    if (stillIdle && !await stillIdle()) throw Error('运行时已恢复活动，已取消自动关机。');

    // Best-effort backup of client public keys before releasing the runtime.
    try {
      const { stdout } = await trustedScript(alias, COLAB_READ_AUTHORIZED_KEYS, { timeout: 15000 });
      assertCurrent();
      storeAuthorizedKeySnapshot(alias, stdout);
    } catch { /* Never block a shutdown if key backup fails. */ }
    assertCurrent();

    // Enforce ADR-0001 Drive flush whenever Drive was mounted (or configured & active) on this runtime.
    const rtDrive = runtimeDrives.get(alias);
    let driveState = 'none';
    // A no-Drive host may have mounted Drive on demand before a restart.
    try {
      driveState = await probeDriveState(alias);
    } catch (error) {
      throw new Error('未能确认 Google Drive 状态，已取消关机。请稍后重试。', { cause: error });
    }
    if (driveState === 'rclone-dropped') throw Error('独立 Drive 挂载意外断开，无法确认缓存已写完，已取消关机。');
    const flushMode = driveState === 'rclone' ? 'rclone'
      : (driveState === 'official' || driveState === 'official-dropped') ? 'official'
        : (rtDrive?.mounted ? rtDrive.mode : 'none');

    if (flushMode !== 'none') {
      try {
        const stdout = flushMode === 'rclone'
          ? (await trustedScript(alias, COLAB_RCLONE_FLUSH, { timeout: 140000 })).stdout
          : await kernelExec(alias, COLAB_DRIVE_FLUSH, 125);
        if (!String(stdout).split(/\r?\n/).some(line => line.trim() === 'AGY_DRIVE_FLUSHED')) throw Error('Drive flush was not confirmed');
      } catch (error) {
        throw new Error('未能确认 Google Drive 已写完，已取消关机。请稍后重试。', { cause: error });
      }
    }
    assertCurrent();
    if (stillIdle && !await stillIdle()) throw Error('运行时已恢复活动，已取消自动关机。');
    if (await accountId() !== owner) throw Error('算力账号已变化，已取消关机。');
    assertCurrent();

    gatewayTransport.close(alias);
    activePasswords.delete(alias);

    // CLI accepts an endpoint. An empty config prevents a same-named alias
    // from redirecting the command after the final check.
    await withIsolatedStore(async file => {
      await execColab(['--config', file, 'stop', '-s', endpoint], { timeout: 60000, stdin: '', retryNetwork: false })
        .catch(error => { throw Error(colabErrorMessage(error.stderr, `${flushMode !== 'none' ? 'Drive 已卸载，' : ''}关机结果未确认，请核对管理会话。`)); });
    });
    if (await accountId() !== owner) throw Error('账号已变化，无法核对关机结果。');
    const after = await syncSessions({ readOnly: true, owner, stoppingEndpoint: endpoint });
    if (after.some(row => row.endpoint === endpoint)) throw Error('原运行时仍在云端，请稍后核对关机结果。');
    const sessions = readSessions();
    if (sessions[alias]?.endpoint && sessions[alias].endpoint !== endpoint) throw Error('运行时已更换，新机器未关闭。');
    if (sessions[alias]) {
      delete sessions[alias];
      writePrivate(storePath, JSON.stringify(sessions, null, 2));
    }
    saveHosts(hosts().map(item => {
      if (item.alias !== alias) return item;
      const { computeOwner, startedAt, ...saved } = item;
      return saved;
    }));
    runtimeDrives.delete(alias);
    idleBaselines.delete(alias);
    pins.delete(alias);
    observeIdle(alias, false);
    await execute(ssh, ['-F', configPath, '-O', 'exit', `${COLAB_LINK_PREFIX}${alias}`], { timeout: 10000, windowsHide: true }).catch(() => {});
    return { ok: true, driveFlushed: flushMode !== 'none' };
  }

  async function withIsolatedStore(run) {
    mkdirSync(dataDir, { recursive: true });
    const root = mkdtempSync(join(dataDir, '.colab-query-'));
    try { return await run(join(root, 'sessions.json')); }
    finally { rmSync(root, { recursive: true, force: true }); }
  }

  async function accountId() {
    const email = ((await readAccountEmail()) || (await readAccountEmail())).toLowerCase();
    if (!email) throw Error('无法确认 Colab 算力账号，请先核对登录。');
    return createHash('sha256').update(email).digest('hex');
  }

  async function syncSessions({ readOnly = false, owner, stoppingEndpoint } = {}) {
    const sessions = readSessions();
    const identity = owner || await accountId();
    for (const item of hosts()) {
      if ((sessions[item.alias] || item.allocationPending) && item.computeOwner && item.computeOwner !== identity) {
        throw Error('算力账号已变化，请切回原账号核对运行时。本地会话已保留。');
      }
    }
    const rows = await withIsolatedStore(async file => {
      const result = await execColab(['--config', file, 'sessions'], { timeout: 30000, stdin: '', retryNetwork: true });
      return parseColabSessions(result.stdout);
    });
    if (!rows.length || Object.values(sessions).some(s => !rows.some(row => row.endpoint === s.endpoint))) {
      const usage = await execColab(['usage'], { timeout: 30000, stdin: '' });
      const count = /^Active assignments:\s*(\d+)\s*$/m.exec(usage.stdout);
      if (!count || Number(count[1]) !== rows.length || !parseColabUsage(usage.stdout)) {
        throw Error('Colab 额度与会话状态不一致，暂时无法确认关机或开机结果。');
      }
    }
    if (await accountId() !== identity) throw Error('核对期间算力账号已变化');
    const names = new Map(Object.entries(sessions).map(([name, s]) => [s.endpoint, name]));
    for (const row of rows) row.name = names.get(row.endpoint) || '?';
    const missing = Object.keys(sessions).filter(alias => !rows.some(r => r.endpoint === sessions[alias].endpoint));
    if (missing.some(alias => sessions[alias].endpoint !== stoppingEndpoint && find(alias)?.computeOwner !== identity)) {
      throw Error('无法确认旧会话所属账号，请核对原账号和云端运行时。已保留本地记录。');
    }
    if (missing.length && !readOnly) {
      const latest = readSessions();
      const removedAliases = new Set();
      for (const alias of missing) {
        if (latest[alias]?.endpoint === sessions[alias].endpoint) {
          delete latest[alias];
          removedAliases.add(alias);
          gatewayTransport.close(alias);
          activePasswords.delete(alias);
          runtimeDrives.delete(alias);
          idleBaselines.delete(alias);
        }
      }
      writePrivate(storePath, JSON.stringify(latest, null, 2));
      if (removedAliases.size) {
        saveHosts(hosts().map(item => {
          if (!removedAliases.has(item.alias)) return item;
          const { startedAt, computeOwner, ...rest } = item;
          return item.allocationPending && computeOwner ? { ...rest, computeOwner } : rest;
        }));
      }
    }
    return rows;
  }

  async function clearAllocationPending(alias) {
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    if (!host.allocationPending) return { ok: true, cleared: false };
    if (running(alias)) throw Error('已经发现运行时，请先重新连接核对，不能直接解除锁定。');
    const active = await syncSessions({ readOnly: true }).catch(error => {
      throw new Error('无法核对云端 Colab 运行时，暂不能解除锁定。请检查网络后重试。', { cause: error });
    });
    const unexpected = active.filter(row => row.name === '?' || !(host.allocationPending.endpoints || []).includes(row.endpoint));
    if (unexpected.length) {
      throw Error(`云端检测到未识别的运行中机器（${unexpected.map(r => r.endpoint).join(', ')}），请先到 Colab「管理会话」确认是否正在计费，或手动释放后再试。`);
    }
    saveHosts(hosts().map(item => {
      if (item.alias !== alias) return item;
      const { allocationPending: _, computeOwner, ...rest } = item;
      return rest;
    }));
    clearError(alias);
    return { ok: true, cleared: true };
  }

  function formatAllocationUnknown(pending, { firstFailure = false } = {}) {
    const reason = String(pending?.reason || '').trim();
    const head = firstFailure ? ALLOCATION_FIRST_UNKNOWN : ALLOCATION_UNKNOWN;
    const prefix = firstFailure ? '失败原因：' : '上次失败原因：';
    return reason ? `${head}\n${prefix}${reason}` : head;
  }

  // Starts the runtime if needed, opens the single ControlMaster, provisions the isolated sshd,
  // and exposes the fixed local SSH gateway.
  async function ensureRunning(alias, onStage = () => {}, gpu, { highMem, allowCreate = true, onDetail = () => {} } = {}) {
    const host = find(alias);
    if (!host) return false;
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    observeIdle(alias, false);
    if (gpu !== undefined && !COLAB_GPUS.includes(gpu)) throw Error('不支持的 GPU 类型');
    requireCli();
    if (login) throw Error('请先完成或取消正在进行的算力账号登录。');
    const targetGpu = gpu || host.gpu;
    const targetHighMem = typeof highMem === 'boolean' ? highMem : Boolean(host.highMem);
    // Fail fast if the fixed local port is occupied by an unrelated app before allocating a paid GPU!
    // First release any stale -L listener still held by our own ControlMaster [mux] after a restart.
    if (!gatewayTransport.isOpen(alias)) {
      await gatewayTransport.cancelStale?.(alias, host.localPort, REMOTE_GATEWAY_SSHD_PORT);
      await checkPortFree(host.localPort);
    }
    const owner = await accountId();
    const originalEndpoint = readSessions()[alias]?.endpoint;
    const before = await syncSessions({ owner }).catch(error => {
      const msg = colabErrorMessage(error?.stderr || error?.message, '无法核对 Colab 运行时，没有开新机器。请检查网络后重试。');
      recordError(alias, msg, error?.stderr || error?.message);
      throw new Error(`无法核对 Colab 运行时，没有开新机器。${msg.includes('无法核对') ? '' : `\n${msg}`}`, { cause: error });
    });
    if (running(alias) && readSessions()[alias].endpoint !== originalEndpoint) {
      throw Error('核对期间运行时已变化，请重新连接。');
    }
    if (!running(alias)) {
      if (!allowCreate || originalEndpoint) throw Error('原运行时已不可用，未自动申请新机器。请核对后再开机。');
      if (before.some(row => row.name === '?')) throw Error(ALLOCATION_UNKNOWN);
      if (host.allocationPending) {
        const pending = host.allocationPending;
        const hasUnexpected = before.some(row => !(pending.endpoints || []).includes(row.endpoint));
        if (isAllocationLockActive(pending) || hasUnexpected) {
          const msg = formatAllocationUnknown(pending);
          if (!lastErrors.has(alias)) recordError(alias, pending.reason || msg, pending.reason || '');
          throw Error(msg);
        }
        saveHosts(hosts().map(item => { if (item.alias !== alias) return item; const { allocationPending: _, ...rest } = item; return rest; }));
      }
      onStage('colab');
      onDetail('colab', `申请 ${targetGpu}${targetHighMem ? '（大内存）' : ''}`);
      const allocationPending = { at: Date.now(), endpoints: before.map(row => row.endpoint) };
      saveHosts(hosts().map(item => item.alias === alias ? { ...item, computeOwner: owner, allocationPending } : item));
      const newExtraEnv = { COLAB_CLI_ASSIGN_RETRIES: '0' };
      try {
        await execColab(
          ['--config', storePath, 'new', '-s', alias, '--gpu', targetGpu, ...(targetHighMem ? ['--high-mem'] : [])],
          { timeout: 300000, extraEnv: newExtraEnv, retryNetwork: false }
        );
      } catch (error) {
        const rawErr = String(error?.stderr || error?.message || '');
        const after = await syncSessions({ readOnly: true, owner }).catch(() => null);
        if (running(alias) && (!after || !after.some(row => row.endpoint === readSessions()[alias].endpoint))) {
          throw new Error(ALLOCATION_FIRST_UNKNOWN, { cause: error });
        }
        if (!running(alias)) {
          const hasUnexpected = !after || after.some(row => !allocationPending.endpoints.includes(row.endpoint));
          const uncertainTimeout = Boolean(error?.killed || error?.signal) || UNCERTAIN_TIMEOUT_RE.test(rawErr);
          if (netBridge && NETWORK_ERROR_RE.test(rawErr)) netBridge.reportFailure(rawErr);
          const definiteReject = !uncertainTimeout && DEFINITE_REJECT_RE.test(rawErr);
          const friendly = colabErrorMessage(rawErr, '没能开出 Colab 机器', { gpu: targetGpu, highMem: targetHighMem });
          if (hasUnexpected || !definiteReject) {
            const reason = friendly.split('\n')[0];
            const locked = { ...allocationPending, reason };
            saveHosts(hosts().map(item => item.alias === alias ? { ...item, allocationPending: locked } : item));
            const msg = formatAllocationUnknown(locked, { firstFailure: true });
            recordError(alias, reason || msg, rawErr);
            throw new Error(msg, { cause: error });
          }
          saveHosts(hosts().map(item => { if (item.alias !== alias) return item; const { allocationPending: _, computeOwner: _owner, ...rest } = item; return rest; }));
          recordError(alias, friendly, rawErr);
          throw Error(friendly);
        }
      }
      if (!running(alias) || await accountId() !== owner) throw Error(ALLOCATION_UNKNOWN);
      const list = hosts().map(item => { if (item.alias !== alias) return item; const { allocationPending: _, ...rest } = item; return { ...rest, startedAt: Date.now() }; });
      saveHosts(list);
      const endpoint = readSessions()[alias]?.endpoint;
      if (endpoint) idleBaselines.set(alias, { endpoint, processes: null });
    }
    if ((host.allocationPending || !host.computeOwner) && running(alias)) {
      saveHosts(hosts().map(item => {
        if (item.alias !== alias) return item;
        const { allocationPending, ...rest } = item;
        return { ...rest, computeOwner: owner };
      }));
    }
    signal?.throwIfAborted();
    onDetail('colab', '校验主机密钥');
    await prepareTransport(alias);
    writePrivate(logPath, '');
    onDetail('colab', '建立控制通道');
    await openShared(alias);
    const gateway = await provisionGateway(alias, { onDetail });
    clearError(alias);
    return gateway;
  }

  // Full start flow: allocate/reattach runtime, expose SSH gateway, and mount Drive only when configured.
  async function start(alias, { gpu, highMem, allowCreate = true, onStage = () => {}, onDetail = () => {} } = {}) {
    const gateway = await withRuntimeLock(() => ensureRunning(alias, onStage, gpu, { highMem, allowCreate, onDetail }));
    if (!gateway) throw Error('不是 Colab 服务器');
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    if (host.driveMode !== 'none') {
      onDetail('drive', host.driveMode === 'rclone' ? `挂载独立 Drive (${host.rcloneRemote})` : '挂载 Google Drive');
      const mount = await mountDrive(alias);
      if (mount.needsConsent) {
        return { ok: true, alias, gateway, driveMounted: false, needsDriveConsent: mount.needsConsent };
      }
      if (!mount.mounted) throw Error(mount.failed || 'Google Drive 尚未挂载');
      return { ok: true, alias, gateway, driveMounted: true, driveRoot: mount.driveRoot };
    }
    const stateNow = await probeDriveState(alias).catch(() => 'none');
    const driveMounted = stateNow === 'official' || stateNow === 'rclone';
    if (driveMounted && !runtimeDrives.has(alias)) {
      runtimeDrives.set(alias, { mode: stateNow, driveFolder: host.driveFolder, rcloneRemote: host.rcloneRemote || '', mounted: true });
    }
    return { ok: true, alias, gateway, driveMounted };
  }

  async function resetPassword(alias) {
    if (stopping.has(alias)) throw Error('这台 Colab 运行时正在释放。');
    const host = find(alias);
    if (!host) throw Error('不是 Colab 服务器');
    if (!running(alias)) throw Error('这台 Colab 主机尚未开机。');
    return withRuntimeLock(async () => {
      await verifyExistingRuntime(alias);
      await prepareTransport(alias);
      await openShared(alias);
      const gateway = await provisionGateway(alias);
      return { ok: true, alias, gateway };
    });
  }

  async function verifyExistingRuntime(alias) {
    const endpoint = readSessions()[alias]?.endpoint;
    if (!endpoint) throw Error('原运行时不可用，请先核对。');
    const active = await syncSessions({ readOnly: true });
    if (readSessions()[alias]?.endpoint !== endpoint || !active.some(row => row.endpoint === endpoint)) {
      throw Error('云端无法确认原运行时，未重新连接。');
    }
  }

  // Reattaches local port forwards & refreshes ephemeral passwords for runtimes still alive after an Antigravity restart.
  async function reattachRunning() {
    if (!supported || signal?.aborted || !cli()) return [];
    let sessions;
    try { sessions = readSessions(); } catch { return []; }
    const aliases = Object.keys(sessions).filter(alias => find(alias) && !gatewayTransport.isOpen(alias) && !stopping.has(alias));
    if (!aliases.length) return [];
    const reattached = [];
    for (const alias of aliases) {
      if (signal?.aborted || stopping.has(alias)) break;
      try {
        await withRuntimeLock(async () => {
          if (!running(alias) || gatewayTransport.isOpen(alias) || stopping.has(alias)) return;
          await verifyExistingRuntime(alias);
          await prepareTransport(alias);
          await openShared(alias);
          await provisionGateway(alias);
          const stateNow = await probeDriveState(alias).catch(() => 'none');
          if (stateNow === 'official' || stateNow === 'rclone') {
            const host = find(alias);
            runtimeDrives.set(alias, { mode: stateNow, driveFolder: host?.driveFolder || `agy-max/${alias}`, rcloneRemote: host?.rcloneRemote || '', mounted: true });
          }
          clearError(alias);
          reattached.push(alias);
        });
      } catch (error) {
        recordError(alias, error?.message || String(error));
      }
    }
    return reattached;
  }

  // Universal idle check: counts ANY active SSH client on the isolated gateway sshd, any new background process, or GPU activity.
  async function sweep(now = Date.now()) {
    const released = [];
    for (const [alias, baseline] of idleBaselines) {
      if (find(alias)?.autoStop !== true) { observeIdle(alias, false); continue; }
      if (readJson(storePath, {})?.[alias]?.endpoint !== baseline.endpoint) {
        idleBaselines.delete(alias);
        observeIdle(alias, false);
        continue;
      }
      const inUse = () => mounts.has(alias) || stopping.has(alias);
      let idle = false;
      if (baseline.processes && !inUse()) {
        try {
          const { stdout } = await remoteScript(alias, COLAB_IDLE_PROBE, { timeout: 20000, args: [baseline.processes] });
          idle = stdout.trim() === 'idle' && !inUse();
        } catch { /* A failed probe is not proof of idleness. */ }
      }
      if (!observeIdle(alias, idle, now)) continue;
      observeIdle(alias, false);
      const stillIdle = async () => {
        if (mounts.has(alias) || find(alias)?.autoStop !== true) return false;
        const { stdout } = await remoteScript(alias, COLAB_IDLE_PROBE, { timeout: 20000, args: [baseline.processes] });
        return stdout.trim() === 'idle' && !mounts.has(alias);
      };
      if (await stop(alias, { expectedEndpoint: baseline.endpoint, stillIdle }).then(() => true, () => false)) released.push(alias);
    }
    return released;
  }

  return {
    supported, configPath, logPath, driveRoot,
    isHost: alias => Boolean(find(alias)),
    configFor, describe, status, logout: () => withRuntimeLock(logout), driveInfo, installCli,
    startLogin: () => withRuntimeLock(startLogin), finishLogin: code => withRuntimeLock(() => finishLogin(code)),
    saveHost: opts => withRuntimeLock(() => saveHost(opts), { waitMs: 8000 }),
    deleteHost: alias => withRuntimeLock(() => deleteHost(alias), { waitMs: 8000 }),
    start,
    ensureRunning: (alias, ...args) => stopping.has(alias) ? Promise.reject(Error('这台 Colab 运行时正在释放。'))
      : withRuntimeLock(() => ensureRunning(alias, ...args)),
    resetPassword,
    reattachRunning,
    mountDrive,
    mountContinue,
    syncAuthorizedKeys,
    clearAuthorizedKeys,
    clearAllocationPending: alias => withRuntimeLock(() => clearAllocationPending(alias), { waitMs: 8000 }),
    stop,
    sweep,
    syncSessions: ({ readOnly = false } = {}) => withRuntimeLock(() => syncSessions({ readOnly })),
    lastError: alias => lastErrors.get(alias) || null,
    close: () => {
      login?.child.kill();
      for (const state of mounts.values()) state.child?.kill();
      gatewayTransport.closeAll();
      activePasswords.clear();
      netBridge?.close?.();
    }
  };
}
