import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_LOCAL_PORT_START = 24101;
export const REMOTE_GATEWAY_SSHD_PORT = 2223;
export const GATEWAY_HOST = '127.0.0.1';
export const GATEWAY_USER = 'root';

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const SAFE_ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/;
// Only accept standard OpenSSH public key lines without command/option prefixes.
const AUTH_KEY_RE = /^(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)\s+[A-Za-z0-9+/=]{16,}(?:\s+[^\r\n\x00-\x1f\x7f]*)?$/;

export function isValidPort(port) {
  const n = Number(port);
  return Number.isInteger(n) && n >= 1024 && n <= 65535;
}

export function formatSshCommand(port, { host = GATEWAY_HOST, user = GATEWAY_USER } = {}) {
  return `ssh -p ${Number(port)} ${user}@${host}`;
}

export function allocateLocalPort(usedPorts = [], preferred = null) {
  const used = new Set([...usedPorts].map(Number).filter(isValidPort));
  if (preferred !== null && preferred !== undefined && String(preferred).trim() !== '') {
    const port = Number(preferred);
    if (!isValidPort(port)) throw Error('固定端口必须是 1024 到 65535 之间的整数。');
    if (used.has(port)) throw Error(`固定端口 ${port} 已被另一台 Colab 主机使用，请换一个端口。`);
    return port;
  }
  for (let port = DEFAULT_LOCAL_PORT_START; port <= 65535; port++) {
    if (!used.has(port)) return port;
  }
  throw Error('没有可用的本地转发端口。');
}

export function generateGatewayPassword(length = 14) {
  const size = Math.max(12, Number(length) || 14);
  const max = Math.floor(256 / PASSWORD_ALPHABET.length) * PASSWORD_ALPHABET.length;
  let out = '';
  while (out.length < size) {
    const buf = randomBytes(size * 2);
    for (const byte of buf) {
      if (byte < max) {
        out += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
        if (out.length === size) break;
      }
    }
  }
  return out;
}

export function sanitizeAuthorizedKeys(raw) {
  const seen = new Set();
  const keys = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#') || !AUTH_KEY_RE.test(clean)) continue;
    const parts = clean.split(/\s+/);
    const dedupeKey = `${parts[0]} ${parts[1]}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    keys.push(clean);
  }
  return keys;
}

function writePrivateAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

export function hostKeyPaths(dataDir, alias) {
  if (!SAFE_ALIAS_RE.test(String(alias || ''))) throw Error('Colab 主机名称无效');
  const dir = join(dataDir, 'colab-host-keys');
  const privatePath = join(dir, `${alias}_ed25519`);
  return { dir, privatePath, publicPath: `${privatePath}.pub` };
}

export function authorizedKeysPath(dataDir, alias) {
  if (!SAFE_ALIAS_RE.test(String(alias || ''))) throw Error('Colab 主机名称无效');
  return join(dataDir, 'colab-authorized-keys', `${alias}.pub`);
}

export async function ensureHostKey(alias, {
  dataDir,
  platform = process.platform,
  execute = execFileAsync,
  keygen = platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen'
} = {}) {
  const paths = hostKeyPaths(dataDir, alias);
  if (!existsSync(paths.privatePath) || !existsSync(paths.publicPath)) {
    mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
    if (existsSync(paths.publicPath)) throw Error('Colab 主机私钥丢失，已保留原公钥，请先核对主机身份。');
    if (existsSync(paths.privatePath)) {
      const { stdout } = await execute(keygen, ['-y', '-P', '', '-f', paths.privatePath], { timeout: 15000, windowsHide: true });
      if (!stdout?.startsWith('ssh-ed25519 ')) throw Error('无法从原主机密钥恢复公钥。');
      writePrivateAtomic(paths.publicPath, stdout.trim() + '\n');
    } else await execute(keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', `agy-colab-${alias}`, '-f', paths.privatePath], {
      timeout: 15000,
      windowsHide: true
    });
    try { chmodSync(paths.privatePath, 0o600); } catch {}
  }
  const privateKey = readFileSync(paths.privatePath, 'utf8');
  const publicKey = readFileSync(paths.publicPath, 'utf8').trim();
  if (!privateKey.includes('OPENSSH PRIVATE KEY') || !publicKey.startsWith('ssh-ed25519 ')) {
    throw Error(`Colab 主机 ${alias} 的持久化主机密钥异常，请修复后重试。`);
  }
  return { ...paths, privateKey, publicKey };
}

export function readSavedAuthorizedKeys(dataDir, alias) {
  try {
    return sanitizeAuthorizedKeys(readFileSync(authorizedKeysPath(dataDir, alias), 'utf8'));
  } catch {
    return [];
  }
}

export function saveAuthorizedKeys(dataDir, alias, raw) {
  const keys = sanitizeAuthorizedKeys(raw);
  const file = authorizedKeysPath(dataDir, alias);
  if (!keys.length) {
    rmSync(file, { force: true });
    return { count: 0, keys: [] };
  }
  writePrivateAtomic(file, `${keys.join('\n')}\n`);
  return { count: keys.length, keys };
}

export function clearSavedAuthorizedKeys(dataDir, alias) {
  rmSync(authorizedKeysPath(dataDir, alias), { force: true });
  return { ok: true };
}

export function assertLocalPortFree(port, { host = GATEWAY_HOST, netMod = net } = {}) {
  if (!isValidPort(port)) return Promise.reject(Error('固定端口必须是 1024 到 65535 之间的整数。'));
  return new Promise((resolve, reject) => {
    const server = netMod.createServer();
    server.unref?.();
    server.once('error', error => {
      if (error?.code === 'EADDRINUSE') {
        reject(Error(`本机端口 ${port} 已被其他程序占用，请关闭占用该端口的程序或在「编辑」中更换固定端口。`));
      } else {
        reject(Error(`无法监听本机端口 ${port}：${error?.message || error}`));
      }
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

export function probeLocalPortListening(port, { host = GATEWAY_HOST, timeoutMs = 400, netMod = net } = {}) {
  return new Promise(resolve => {
    const socket = netMod.connect({ host, port });
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch {}
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

// Provisions an isolated sshd on 127.0.0.1:<port> inside Colab without touching Colab's own port 2222 sshd.
// All secrets (persistent host private key, random root password, saved authorized_keys) arrive via stdin JSON only.
// Note: use `python3 -c "$(cat <<'PY' ...)"` instead of `python3 - <<'PY'` so python3's stdin stays attached to the JSON pipe.
export const COLAB_GATEWAY_SSHD_SETUP = String.raw`python3 -c "$(cat <<'PY'
import json, os, shutil, socket, subprocess, sys, time
from pathlib import Path

payload = json.loads(sys.stdin.read())
port = int(payload['port'])
host_key = payload['hostKey']
host_pub = payload['hostPub']
password = payload['password']
saved_keys = payload.get('authorizedKeys') or []

sshd = shutil.which('sshd') or ('/usr/sbin/sshd' if Path('/usr/sbin/sshd').exists() else '')
if not sshd:
    raise RuntimeError('sshd binary not found in Colab runtime')
chpasswd = shutil.which('chpasswd') or ('/usr/sbin/chpasswd' if Path('/usr/sbin/chpasswd').exists() else '')
if not chpasswd:
    raise RuntimeError('chpasswd binary not found in Colab runtime')

run_dir = Path('/run/agy-colab-sshd')
run_dir.mkdir(parents=True, exist_ok=True)
os.chmod(run_dir, 0o700)
priv_sep = Path('/run/sshd')
priv_sep.mkdir(parents=True, exist_ok=True)
os.chmod(priv_sep, 0o755)

key_file = run_dir / 'ssh_host_ed25519_key'
pub_file = run_dir / 'ssh_host_ed25519_key.pub'
key_file.write_text(host_key.rstrip('\n') + '\n', encoding='utf-8')
os.chmod(key_file, 0o600)
pub_file.write_text(host_pub.rstrip('\n') + '\n', encoding='utf-8')
os.chmod(pub_file, 0o644)

# Set root password via chpasswd stdin so it never appears in argv or ps.
cp = subprocess.run([chpasswd], input=f'root:{password}\n', text=True, capture_output=True)
if cp.returncode != 0:
    raise RuntimeError((cp.stderr or cp.stdout or f'chpasswd failed ({cp.returncode})').strip())

ssh_dir = Path('/root/.ssh')
ssh_dir.mkdir(parents=True, exist_ok=True)
os.chmod(ssh_dir, 0o700)
auth_file = ssh_dir / 'authorized_keys'
# Restore once per runtime. A reconnect or password reset must not re-add a revoked key.
restored = run_dir / 'keys-restored'
if auth_file.is_symlink() or (auth_file.exists() and not auth_file.is_file()):
    raise RuntimeError('authorized_keys must be a regular file')
existing = auth_file.read_text(encoding='utf-8') if auth_file.exists() else ''
if not restored.exists():
    seen = {tuple(line.split()[:2]) for line in existing.splitlines()}
    additions = [key for key in saved_keys if tuple(key.split()[:2]) not in seen]
    if additions:
        with auth_file.open('a', encoding='utf-8') as out:
            os.fchmod(out.fileno(), 0o600)
            if existing and not existing.endswith('\n'):
                out.write('\n')
            out.write('\n'.join(additions) + '\n')
    restored.touch()

pid_file = run_dir / 'sshd.pid'
cfg_file = run_dir / 'sshd_config'
cfg_file.write_text('\n'.join([
    f'Port {port}',
    'ListenAddress 127.0.0.1',
    f'HostKey {key_file}',
    f'PidFile {pid_file}',
    'PermitRootLogin yes',
    'PasswordAuthentication yes',
    'KbdInteractiveAuthentication no',
    'PubkeyAuthentication yes',
    'AuthorizedKeysFile .ssh/authorized_keys',
    'UsePAM no',
    'StrictModes yes',
    'AllowTcpForwarding yes',
    'GatewayPorts no',
    'X11Forwarding no',
    'ClientAliveInterval 30',
    'ClientAliveCountMax 4',
    'Subsystem sftp internal-sftp',
    ''
]), encoding='utf-8')
os.chmod(cfg_file, 0o600)

def alive(pid):
    try:
        os.kill(pid, 0)
        cmd = Path(f'/proc/{pid}/cmdline').read_bytes().decode('utf-8', 'ignore')
        return str(cfg_file) in cmd
    except OSError:
        return False

def listening():
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=1):
            return True
    except OSError:
        return False

running_pid = None
if pid_file.is_file():
    try:
        candidate = int(pid_file.read_text().strip())
        if alive(candidate):
            running_pid = candidate
    except Exception:
        pass

if not running_pid:
    test = subprocess.run([sshd, '-t', '-f', str(cfg_file)], stdin=subprocess.DEVNULL, capture_output=True, text=True)
    if test.returncode != 0:
        raise RuntimeError((test.stderr or test.stdout or f'sshd -t failed ({test.returncode})').strip())
    subprocess.run([sshd, '-f', str(cfg_file)], check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if listening():
            break
        time.sleep(0.1)
    if not listening():
        raise RuntimeError(f'isolated sshd did not listen on 127.0.0.1:{port}')

print('AGY_GATEWAY_SSHD_READY')
PY
)"`;

// Reads /root/.ssh/authorized_keys (regular file only, capped at 128 KiB) for local backup.
export const COLAB_READ_AUTHORIZED_KEYS = String.raw`python3 - <<'PY'
from pathlib import Path
p = Path('/root/.ssh/authorized_keys')
if not p.is_symlink() and p.is_file() and p.stat().st_size <= 131072:
    print('AGY_AUTHORIZED_KEYS')
    print(p.read_text(encoding='utf-8', errors='ignore'), end='')
elif not p.is_symlink() and not p.exists() and Path('/run/agy-colab-sshd/keys-restored').is_file():
    print('AGY_AUTHORIZED_KEYS')
PY`;

// Default transport provider: exposes Colab's isolated sshd through a fixed loopback port over the shared ControlMaster.
// Uses OpenSSH's explicit -O forward / -O cancel / -O check control RPCs because `ssh -N -T -L` exits 0 immediately
// once it hands off the listener to an existing ControlMaster [mux] process.
// Future public-tunnel providers (e.g. frp / cloudflared / ngrok) can implement the same { type, open, close, closeAll, get, isOpen } contract.
export function createLocalForwardTransport({
  ssh = process.env.ANTIGRAVITY_SSH_BIN || 'ssh',
  configPath,
  linkPrefix = 'agy-colab-link-',
  platform = process.platform,
  execute = execFileAsync,
  spawnProcess = spawn,
  timers = { setTimeout, clearTimeout, setInterval, clearInterval },
  checkPortFree = port => assertLocalPortFree(port),
  waitListening = null,
  reconcileRuntime = null,
  isPidAlive = pid => {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; }
    catch (err) { return err?.code === 'EPERM'; }
  },
  monitorIntervalMs = 15000
} = {}) {
  const active = new Map(); // alias -> { localPort, remotePort, endpoint, since, failures, muxPid, wake }
  const reconnects = new Map(); // alias -> timer
  const opening = new Map();
  let monitorTimer = null;

  const forwardSpec = (localPort, remotePort = REMOTE_GATEWAY_SSHD_PORT) =>
    `${GATEWAY_HOST}:${localPort}:127.0.0.1:${remotePort}`;

  const ctlArgs = (alias, cmd, extra = []) => [
    '-F', configPath,
    '-O', cmd,
    ...extra,
    `${linkPrefix}${alias}`
  ];

  // Releases any stale -L listener still held by our own ControlMaster [mux] after a restart or crash.
  // Unrelated processes occupying localPort are untouched and still fail checkPortFree() fast.
  async function cancelStale(alias, localPort, remotePort = REMOTE_GATEWAY_SSHD_PORT) {
    if (!configPath || !existsSync(configPath) || !isValidPort(localPort)) return;
    await execute(ssh, ctlArgs(alias, 'cancel', ['-L', forwardSpec(localPort, remotePort)]), {
      timeout: 5000,
      windowsHide: true
    }).catch(() => {});
  }

  async function readMuxState(alias) {
    if (!configPath || !existsSync(configPath)) return { alive: false, pid: null };
    try {
      const res = await execute(ssh, ctlArgs(alias, 'check'), { timeout: 5000, windowsHide: true });
      const text = `${res?.stdout || ''}\n${res?.stderr || ''}`;
      const match = text.match(/pid=(\d+)/);
      return { alive: true, pid: match ? Number(match[1]) : null };
    } catch {
      return { alive: false, pid: null };
    }
  }

  async function checkMasterAlive(alias, entry) {
    if (entry.muxPid) return isPidAlive(entry.muxPid);
    return (await readMuxState(alias)).alive;
  }

  const defaultWaitListening = async (localPort, deadlineMs = 5000) => {
    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline) {
      if (await probeLocalPortListening(localPort)) return true;
      await new Promise(resolve => timers.setTimeout(resolve, 100));
    }
    throw Error(`本机端口转发超时（127.0.0.1:${localPort} 未就绪）。`);
  };

  function clearReconnect(alias) {
    const timer = reconnects.get(alias);
    if (timer) timers.clearTimeout(timer);
    reconnects.delete(alias);
  }

  function stopWake(entry) {
    try { entry?.wake?.kill?.(); } catch {}
  }

  function stopMonitorIfIdle() {
    if (active.size === 0 && monitorTimer) {
      (timers.clearInterval || clearInterval)(monitorTimer);
      monitorTimer = null;
    }
  }

  function scheduleReconnect(alias, entry, failures = 0) {
    if (typeof reconcileRuntime !== 'function') return;
    clearReconnect(alias);
    const attempts = Date.now() - entry.since > 60000 ? 0 : failures;
    const delay = Math.min(60000, 5000 * (2 ** attempts));
    const timer = timers.setTimeout(async () => {
      if (reconnects.get(alias) !== timer) return;
      try {
        const alive = await reconcileRuntime(alias, entry.endpoint);
        if (!alive || reconnects.get(alias) !== timer) return;
        await open(alias, {
          localPort: entry.localPort,
          remotePort: entry.remotePort,
          endpoint: entry.endpoint,
          failures: Math.min(attempts + 1, 4)
        });
      } catch { /* Next periodic sweep retries when network recovers. */ }
      finally { if (reconnects.get(alias) === timer) reconnects.delete(alias); }
    }, delay);
    timer?.unref?.();
    reconnects.set(alias, timer);
  }

  async function checkActiveLiveness() {
    for (const [alias, entry] of [...active.entries()]) {
      if (active.get(alias) !== entry) continue;
      const alive = await checkMasterAlive(alias, entry);
      if (!alive && active.get(alias) === entry) {
        active.delete(alias);
        stopWake(entry);
        stopMonitorIfIdle();
        scheduleReconnect(alias, entry, entry.failures || 0);
      }
    }
  }

  function ensureMonitor() {
    if (monitorTimer || monitorIntervalMs <= 0) return;
    const setInt = timers.setInterval || setInterval;
    monitorTimer = setInt(() => { void checkActiveLiveness(); }, monitorIntervalMs);
    monitorTimer?.unref?.();
  }

  function endpointOf(entry) {
    if (!entry) return null;
    return {
      type: 'local-forward',
      host: GATEWAY_HOST,
      port: entry.localPort,
      user: GATEWAY_USER,
      command: formatSshCommand(entry.localPort),
      connected: true
    };
  }

  function close(alias) {
    clearReconnect(alias);
    const pending = opening.get(alias);
    if (pending) pending.cancelled = true;
    closeActive(alias);
  }

  function closeActive(alias) {
    const entry = active.get(alias);
    active.delete(alias);
    stopWake(entry);
    stopMonitorIfIdle();
    if (entry && configPath && existsSync(configPath)) {
      void execute(ssh, ctlArgs(alias, 'cancel', ['-L', forwardSpec(entry.localPort, entry.remotePort)]), {
        timeout: 5000,
        windowsHide: true
      }).catch(() => {});
    }
  }

  function closeAll() {
    for (const alias of new Set([...active.keys(), ...reconnects.keys(), ...opening.keys()])) close(alias);
    stopMonitorIfIdle();
  }

  async function open(alias, options = {}) {
    clearReconnect(alias);
    if (opening.has(alias)) throw Error('本机端口转发正在启动，请稍后重试。');
    const pending = { cancelled: false };
    opening.set(alias, pending);
    const check = () => { if (pending.cancelled) throw Error('本机端口转发已取消。'); };
    try { return await openForward(alias, options, check); }
    finally { opening.delete(alias); }
  }

  async function openForward(alias, { localPort, remotePort = REMOTE_GATEWAY_SSHD_PORT, endpoint = '', failures = 0 }, check) {
    const prev = active.get(alias);
    if (prev && prev.localPort === localPort && prev.remotePort === remotePort && prev.endpoint === endpoint) {
      const alive = await checkMasterAlive(alias, prev);
      check();
      if (alive) return endpointOf(prev);
      active.delete(alias);
      stopWake(prev);
      stopMonitorIfIdle();
    } else if (prev) {
      closeActive(alias);
    }
    await cancelStale(alias, localPort, remotePort);
    await checkPortFree(localPort);
    check();

    try {
      await execute(ssh, ctlArgs(alias, 'forward', ['-L', forwardSpec(localPort, remotePort)]), {
        timeout: 15000,
        windowsHide: true
      });
    } catch (error) {
      const stderr = String(error?.stderr || error?.message || '');
      if (/Address already in use|Could not request local forwarding|Port forwarding failed/i.test(stderr)) {
        throw Error(`本机端口 ${localPort} 已被其他程序占用，请关闭占用该端口的程序或在「编辑」中更换固定端口。`);
      }
      const reason = stderr.trim().split('\n').at(-1) || '控制连接不可用';
      throw Error(`本机端口转发启动失败（127.0.0.1:${localPort}）：${reason}`);
    }

    const waitFn = waitListening || defaultWaitListening;
    let mux;
    try {
      check();
      await waitFn(localPort);
      check();
      mux = await readMuxState(alias);
      check();
      if (!mux.alive) throw Error('控制连接已断开，请重新连接。');
    } catch (error) {
      await cancelStale(alias, localPort, remotePort);
      throw error;
    }

    let wake = null;
    // Prevent macOS idle sleep while the ControlMaster tunnel lives (does not override lid sleep).
    if (platform === 'darwin' && mux.pid) {
      wake = spawnProcess('/usr/bin/caffeinate', ['-i', '-w', String(mux.pid)], { stdio: 'ignore' });
      wake.on?.('error', () => {});
      wake.unref?.();
    }

    const entry = { localPort, remotePort, endpoint, since: Date.now(), failures, muxPid: mux.pid, wake };
    active.set(alias, entry);
    ensureMonitor();
    return endpointOf(entry);
  }

  return {
    type: 'local-forward',
    open,
    cancelStale,
    checkActiveLiveness,
    close,
    closeAll,
    get: alias => endpointOf(active.get(alias)),
    isOpen: alias => active.has(alias)
  };
}
