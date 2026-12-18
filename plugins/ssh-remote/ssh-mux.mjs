import { execFile as execFileProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, rmdirSync, unlinkSync } from 'node:fs';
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
  const instance = randomUUID().slice(0, 8);
  const sockets = new Map(); // each instance owns its paths; retired paths are never reused
  let closing = 0;
  let resolvedDir = null;

  function muxDir() {
    if (!supported) return '';
    if (resolvedDir !== null) return resolvedDir;
    const tag = `agy-ssh-${uid ?? 'u'}-${instance}`;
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
    const key = JSON.stringify([host, configFile || '']);
    if (!sockets.has(key)) sockets.set(key, join(dir, randomUUID().replaceAll('-', '').slice(0, 16)));
    return sockets.get(key);
  }

  function argsFor(host, { configFile = '', disabled = false } = {}) {
    if (disabled || !supported) return disabled ? ['-o', 'ControlMaster=no', '-o', 'ControlPath=none'] : [];
    const sock = socketFor(host, configFile);
    if (!sock) return ['-o', 'ControlMaster=no', '-o', 'ControlPath=none'];
    return ['-o', 'ControlMaster=auto', '-o', `ControlPath=${sock}`, '-o', `ControlPersist=${persist}`];
  }

  function exitSocket(key, sock) {
    sockets.delete(key);
    closing++;
    const finish = () => {
      // Give ssh -O exit a chance to open the original socket before removing stale entries.
      try { if (lstatSync(sock).isSocket()) unlinkSync(sock); } catch {}
      if (--closing === 0 && !sockets.size && resolvedDir) {
        try { rmdirSync(resolvedDir); } catch {}
        resolvedDir = null;
      }
    };
    try {
      execFile(ssh, ['-O', 'exit', '-S', sock, '--', '_'], { timeout: 2000, windowsHide: true }, finish);
    } catch { finish(); }
  }

  function drop(host, { configFile = '' } = {}) {
    const key = JSON.stringify([host, configFile || '']);
    const sock = sockets.get(key);
    if (sock) exitSocket(key, sock);
  }

  function closeAll() {
    for (const [key, sock] of sockets) exitSocket(key, sock);
  }

  return { supported, argsFor, socketFor, drop, closeAll };
}

// A connected SSH process can remain silent forever after the TCP handshake.
// Match whole protocol lines: READY is also a substring of ALREADY_INSTALLED.
export function waitForUploadReady(child, timeoutMs) {
  return new Promise(resolve => {
    let buffer = '';
    const done = state => {
      clearTimeout(timer);
      child.stdout?.off('data', onData);
      child.off('close', onClose);
      child.off('error', onClose);
      resolve(state);
    };
    const onClose = () => done('closed');
    const timer = setTimeout(() => {
      done('timeout');
      try { child.kill(); } catch {}
    }, timeoutMs);
    const onData = chunk => {
      const lines = (buffer + String(chunk)).split(/\r?\n/);
      buffer = lines.pop().slice(-256);
      for (const line of lines) {
        if (line === 'ALREADY_INSTALLED') return done('already');
        if (line === 'READY') return done('ready');
      }
    };
    child.stdout?.on('data', onData);
    child.once('close', onClose);
    child.once('error', onClose);
  });
}
