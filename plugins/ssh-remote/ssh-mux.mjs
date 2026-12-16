import { execFile as execFileProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// OpenSSH appends a ~17-byte suffix while binding ControlPath; macOS SUN_LEN is 104 bytes.
const MAX_SOCKET_PATH = 84;
const MUX_ONLY_RE = /Control socket connect|mux_client_request_session|muxserver_listen|ControlPath/i;
const TRANSIENT_SSH_RE = /Control socket connect|mux_client_request_session|muxserver_listen|ControlPath|kex_exchange_identification|banner exchange|Connection (closed|reset) by/i;

export const isMuxOnlyError = stderr => MUX_ONLY_RE.test(String(stderr || ''));
export const isTransientSshError = stderr => TRANSIENT_SSH_RE.test(String(stderr || ''));

function ensurePrivateDir(dir, uid) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const stat = lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    if (typeof uid === 'number' && stat.uid !== uid) return false;
    if ((stat.mode & 0o077) !== 0) return false;
    return true;
  } catch {
    return false;
  }
}

// Reuses one OpenSSH ControlMaster connection per (host, configFile) across short helper commands on macOS/Linux.
export function createSshMux({
  platform = process.platform,
  tmpDir = '',
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  ssh = process.env.ANTIGRAVITY_SSH_BIN || (platform === 'win32' ? 'ssh.exe' : 'ssh'),
  execFile = execFileProcess,
  persist = '5m'
} = {}) {
  const supported = platform !== 'win32';
  const active = new Set(); // socket paths created in this process
  let resolvedDir = null;

  function muxDir() {
    if (!supported) return '';
    if (resolvedDir !== null) return resolvedDir;
    const tag = `agy-ssh-${uid ?? 'u'}`;
    // Prefer /tmp on macOS/Linux so ControlPath stays well below the 104-byte Unix socket limit.
    const candidates = tmpDir ? [join(tmpDir, tag)] : ['/tmp/' + tag, join(tmpdir(), tag)];
    for (const dir of candidates) {
      if (join(dir, '0'.repeat(16)).length <= MAX_SOCKET_PATH && ensurePrivateDir(dir, uid)) {
        resolvedDir = dir;
        return resolvedDir;
      }
    }
    resolvedDir = '';
    return '';
  }

  function socketFor(host, configFile = '') {
    const dir = muxDir();
    if (!dir || !host) return '';
    const key = createHash('sha256').update(`${host}\0${configFile || ''}`).digest('hex').slice(0, 16);
    return join(dir, key);
  }

  function argsFor(host, { configFile = '', disabled = false } = {}) {
    if (disabled || !supported) return disabled ? ['-o', 'ControlMaster=no', '-o', 'ControlPath=none'] : [];
    const sock = socketFor(host, configFile);
    if (!sock) return ['-o', 'ControlMaster=no', '-o', 'ControlPath=none'];
    active.add(sock);
    return ['-o', 'ControlMaster=auto', '-o', `ControlPath=${sock}`, '-o', `ControlPersist=${persist}`];
  }

  function exitSocket(sock) {
    if (!sock) return;
    active.delete(sock);
    try {
      execFile(ssh, ['-O', 'exit', '-S', sock, '--', '_'], { timeout: 2000, windowsHide: true }, () => {
        try { unlinkSync(sock); } catch {}
      });
    } catch {
      try { unlinkSync(sock); } catch {}
    }
  }

  function drop(host, { configFile = '' } = {}) {
    if (!supported) return;
    const sock = socketFor(host, configFile);
    if (!sock) return;
    exitSocket(sock);
    try { unlinkSync(sock); } catch {}
  }

  function closeAll() {
    for (const sock of [...active]) exitSocket(sock);
    active.clear();
  }

  return { supported, argsFor, socketFor, drop, closeAll };
}
