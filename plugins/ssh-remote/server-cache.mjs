import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { createProxyFetcher } from '@agy-max/core/proxy.mjs';
import { unreachableError } from './remote-max.mjs';
import { isMuxOnlyError } from './ssh-mux.mjs';

export const RELEASES_URL = 'https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/releases';
export const ARTIFACT_BASE_URL = 'https://storage.googleapis.com/antigravity-public/antigravity-hub';

const VERSION_RE = /^\d+(?:\.\d+)+$/;
const EXEC_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ELF_MACHINE = { x64: 62, arm64: 183 };
const MAX_CACHED_BINARIES = 2;

export function localAntigravityVersion({ dataDir = '', env = process.env } = {}) {
  const override = String(env?.ANTIGRAVITY_SSH_LS_VERSION || '').trim();
  if (VERSION_RE.test(override)) return override;
  if (!dataDir) return '';
  try {
    const raw = JSON.parse(readFileSync(join(dataDir, 'client-version.json'), 'utf8').replace(/^\uFEFF/, ''));
    const version = String(raw?.version || '').trim();
    return VERSION_RE.test(version) ? version : '';
  } catch {
    return '';
  }
}

export function isValidLinuxElfHeader(buf, arch) {
  const machine = ELF_MACHINE[arch];
  if (!machine || !Buffer.isBuffer(buf) || buf.length < 20) return false;
  return buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46
    && buf[4] === 2 && buf[5] === 1 && buf.readUInt16LE(18) === machine;
}

export const REMOTE_SERVER_INSTALL_SCRIPT = String.raw`set -u
ver="$1"; arch="$2"; expected_sha="$3"
bindir="$HOME/.antigravity-hub-server/bin/$ver-$arch"
bin="$bindir/language_server"
umask 077
mkdir -p "$bindir" || exit 1
if [ -f "$bin" ] && [ "$(dd if="$bin" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "7f454c46" ]; then
  [ -x "$bin" ] || chmod 755 "$bin" 2>/dev/null
  printf 'ALREADY_INSTALLED\n'
  exit 0
fi
command -v gzip >/dev/null 2>&1 || { printf 'NO_GZIP\n' >&2; exit 2; }
tmp="$bindir/.agy-max-partial.$$"
cleanup() { rm -f "$tmp" 2>/dev/null; }
trap cleanup EXIT HUP INT TERM
printf 'READY\n'
gzip -dc > "$tmp" || exit 3
[ -s "$tmp" ] || exit 4
if [ "$(dd if="$tmp" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" != "7f454c46" ]; then exit 5; fi
if [ -n "$expected_sha" ] && command -v sha256sum >/dev/null 2>&1; then
  got=$(sha256sum "$tmp" 2>/dev/null | awk '{print $1}')
  [ "$got" = "$expected_sha" ] || { printf 'SHA_MISMATCH\n' >&2; exit 6; }
fi
chmod 755 "$tmp" && mv -f "$tmp" "$bin" || exit 7
trap - EXIT
printf 'INSTALLED\n'
`;

export const REMOTE_RSYNC_PREP_SCRIPT = String.raw`set -u
ver="$1"; arch="$2"
root="$HOME/.antigravity-hub-server/bin"
bindir="$root/$ver-$arch"
bin="$bindir/language_server"
umask 077
mkdir -p "$bindir" || exit 1
if [ -f "$bin" ] && [ "$(dd if="$bin" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "7f454c46" ]; then
  [ -x "$bin" ] || chmod 755 "$bin" 2>/dev/null
  printf 'ALREADY_INSTALLED\n'
  exit 0
fi
command -v rsync >/dev/null 2>&1 || { printf 'NO_RSYNC\n'; exit 0; }
prev=""
prev_ver=""
# Pick the newest installed ELF binary of the same architecture as rolling-checksum basis.
for cand in "$root"/*-"$arch"/language_server; do
  [ -f "$cand" ] || continue
  dir_base=$(basename "$(dirname "$cand")")
  cand_ver=${'${'}dir_base%-"$arch"}
  [ "$cand_ver" = "$ver" ] && continue
  if [ "$(dd if="$cand" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "7f454c46" ]; then
    if [ -z "$prev" ] || [ "$cand" -nt "$prev" ]; then
      prev="$cand"
      prev_ver="$cand_ver"
    fi
  fi
done
[ -n "$prev" ] || { printf 'NO_BASIS\n'; exit 0; }
rel=".antigravity-hub-server/bin/$ver-$arch/.agy-max-rsync-$$"
cp -f "$prev" "$HOME/$rel" && chmod 700 "$HOME/$rel" || { rm -f "$HOME/$rel" 2>/dev/null; printf 'NO_BASIS\n'; exit 0; }
printf 'BASIS %s %s\n' "$prev_ver" "$rel"
`;

export const REMOTE_RSYNC_FINALIZE_SCRIPT = String.raw`set -u
ver="$1"; arch="$2"; expected_sha="$3"; rel="$4"
bindir="$HOME/.antigravity-hub-server/bin/$ver-$arch"
bin="$bindir/language_server"
tmp="$HOME/$rel"
cleanup() { rm -f "$tmp" 2>/dev/null; }
case "$rel" in
  ".antigravity-hub-server/bin/$ver-$arch/.agy-max-rsync-"*) ;;
  *) exit 1 ;;
esac
case "$rel" in *..*) exit 1 ;; esac
[ -s "$tmp" ] || { cleanup; exit 4; }
if [ "$(dd if="$tmp" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" != "7f454c46" ]; then cleanup; exit 5; fi
if [ -n "$expected_sha" ] && command -v sha256sum >/dev/null 2>&1; then
  got=$(sha256sum "$tmp" 2>/dev/null | awk '{print $1}')
  [ "$got" = "$expected_sha" ] || { cleanup; printf 'SHA_MISMATCH\n' >&2; exit 6; }
fi
chmod 755 "$tmp" && mv -f "$tmp" "$bin" || { cleanup; exit 7; }
printf 'INSTALLED\n'
`;

const SAFE_RSYNC_REL_RE = /^\.antigravity-hub-server\/bin\/\d+(?:\.\d+)+-(?:x64|arm64)\/\.agy-max-rsync-\d+$/;
const SAFE_RSH_TOKEN_RE = /^[A-Za-z0-9_./:@=,+%-]+$/;

export function parseRsyncSentBytes(output) {
  const text = String(output || '');
  const gnu = /Total bytes sent:\s*([\d,]+)/i.exec(text);
  if (gnu) return Number(gnu[1].replaceAll(',', ''));
  const summary = /\bsent\s+([\d,]+)\s+bytes\b/i.exec(text);
  if (summary) return Number(summary[1].replaceAll(',', ''));
  const open = /Total sent:\s*([\d.,]+)\s*(B|KB|MB|GB|KiB|MiB|GiB)?/i.exec(text);
  if (open) {
    const val = Number(open[1].replaceAll(',', ''));
    const unit = (open[2] || 'B').toUpperCase();
    const mult = unit.startsWith('G') ? 1073741824 : unit.startsWith('M') ? 1048576 : unit.startsWith('K') ? 1024 : 1;
    return Math.round(val * mult);
  }
  return 0;
}

export function createServerCache({
  cacheDir,
  dataDir = '',
  home = homedir(),
  env = process.env,
  platform = process.platform,
  sshArgsFor,
  configOf = () => ({ configFile: '' }),
  sshMux = null,
  isMuxDisabled = () => false,
  ssh = env.ANTIGRAVITY_SSH_BIN || (platform === 'win32' ? 'ssh.exe' : 'ssh'),
  rsync = env.ANTIGRAVITY_RSYNC_BIN || 'rsync',
  spawnProcess = spawn,
  hasRsyncLocal = null,
  fetchImpl = null,
  releasesUrl = RELEASES_URL,
  artifactBaseUrl = ARTIFACT_BASE_URL,
  onLog = () => {}
} = {}) {
  const fetcher = fetchImpl || createProxyFetcher({ home, env, dataDir });
  const inFlight = new Map(); // `${version}-${arch}` -> Promise<entry>
  let rsyncAvailable = typeof hasRsyncLocal === 'boolean' ? hasRsyncLocal : null;
  const checkLocalRsync = () => {
    if (rsyncAvailable !== null) return rsyncAvailable;
    if (platform === 'win32') { rsyncAvailable = false; return false; }
    try {
      rsyncAvailable = spawnSync(rsync, ['--version'], { stdio: 'ignore', timeout: 2000, windowsHide: true }).status === 0;
    } catch {
      rsyncAvailable = false;
    }
    return rsyncAvailable;
  };
  const baseSshArgs = [
    '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ClearAllForwardings=yes',
    '-o', 'RemoteCommand=none', '-o', 'PermitLocalCommand=no', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no'
  ];

  const pathsFor = (version, arch) => {
    const stem = `language_server-${version}-linux-${arch}`;
    return { gzPath: join(cacheDir, `${stem}.gz`), metaPath: join(cacheDir, `${stem}.json`) };
  };

  function readCached(version, arch) {
    if (!cacheDir || !VERSION_RE.test(version) || !ELF_MACHINE[arch]) return null;
    const { gzPath, metaPath } = pathsFor(version, arch);
    try {
      if (!existsSync(gzPath) || !existsSync(metaPath)) return null;
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
      const stat = statSync(gzPath);
      if (meta?.version !== version || meta?.arch !== arch || !/^[0-9a-f]{64}$/.test(meta?.sha256 || '') || stat.size < 16) return null;
      if (meta.gzSize && stat.size !== meta.gzSize) return null;
      return { ...meta, gzPath, gzSize: stat.size };
    } catch {
      return null;
    }
  }

  function pruneCache(keepKey) {
    try {
      const entries = readdirSync(cacheDir)
        .filter(name => name.startsWith('language_server-') && name.endsWith('.json'))
        .map(name => {
          const metaPath = join(cacheDir, name);
          const gzPath = metaPath.slice(0, -5) + '.gz';
          try {
            const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
            return { key: `${meta.version}-${meta.arch}`, at: Number(meta.cachedAt) || 0, metaPath, gzPath };
          } catch {
            return { key: '', at: 0, metaPath, gzPath };
          }
        })
        .sort((a, b) => b.at - a.at);
      let kept = 0;
      for (const item of entries) {
        if (item.key === keepKey || kept < MAX_CACHED_BINARIES) { kept++; continue; }
        try { unlinkSync(item.gzPath); } catch {}
        try { unlinkSync(item.metaPath); } catch {}
      }
    } catch {}
  }

  async function resolveDownloadUrl(version, arch, signal) {
    if (!VERSION_RE.test(version) || !ELF_MACHINE[arch]) throw Error(`不支持的远端服务端版本或架构: ${version}/${arch}`);
    const res = await fetcher(releasesUrl, { signal, redirect: 'error', timeoutMs: 20000 });
    if (!res?.ok) throw Error(`无法获取 Antigravity 发行列表 (HTTP ${res?.status || 'error'})`);
    const list = await res.json();
    const match = Array.isArray(list) ? list.find(item => item?.version === version) : null;
    const execId = String(match?.execution_id || '').trim();
    if (!EXEC_ID_RE.test(execId)) throw Error(`发行列表中未找到版本 ${version}`);
    const url = `${artifactBaseUrl}/${version}-${execId}/unsigned/language_server-linux-${arch}`;
    if (!url.startsWith(`${artifactBaseUrl}/`)) throw Error('服务端下载地址无效');
    return url;
  }

  async function ensureCached(version, arch, { onProgress, signal } = {}) {
    const existing = readCached(version, arch);
    if (existing) return existing;
    const key = `${version}-${arch}`;
    if (inFlight.has(key)) return inFlight.get(key);
    const task = (async () => {
      mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
      const url = await resolveDownloadUrl(version, arch, signal);
      const res = await fetcher(url, { signal, redirect: 'error', timeoutMs: 600000 });
      if (!res?.ok || !res.body) throw Error(`下载 Antigravity 服务端失败 (HTTP ${res?.status || 'error'})`);
      const totalBytes = Number(res.headers?.get?.('content-length')) || 0;
      const { gzPath, metaPath } = pathsFor(version, arch);
      const tmpGz = `${gzPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
      const hash = createHash('sha256');
      let rawSize = 0;
      let header = Buffer.alloc(0);
      let elfChecked = false;
      let lastReportAt = 0;
      const report = () => {
        try { onProgress?.({ phase: 'downloading', bytes: rawSize, totalBytes }); } catch {}
      };
      report();
      const inspector = new Transform({
        transform(chunk, _enc, cb) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (!elfChecked) {
            header = Buffer.concat([header, buf.subarray(0, Math.max(0, 20 - header.length))]);
            if (header.length >= 20) {
              elfChecked = true;
              if (!isValidLinuxElfHeader(header, arch)) {
                cb(Error(`下载的文件不是有效的 linux-${arch} ELF 程序`));
                return;
              }
            }
          }
          rawSize += buf.length;
          hash.update(buf);
          const now = Date.now();
          if (now - lastReportAt >= 200) { lastReportAt = now; report(); }
          cb(null, buf);
        },
        flush(cb) {
          if (!elfChecked) { cb(Error(`下载的服务端文件不完整 (${rawSize} B)`)); return; }
          if (totalBytes > 0 && rawSize !== totalBytes) { cb(Error(`下载的服务端大小不匹配 (${rawSize} / ${totalBytes})`)); return; }
          report();
          cb();
        }
      });
      const source = typeof res.body.pipe === 'function' ? res.body : Readable.fromWeb(res.body);
      try {
        await pipeline(source, inspector, createGzip({ level: 6 }), createWriteStream(tmpGz, { mode: 0o600 }), { signal });
        const gzSize = statSync(tmpGz).size;
        const sha256 = hash.digest('hex');
        renameSync(tmpGz, gzPath);
        const meta = { version, arch, sha256, rawSize, gzSize, cachedAt: Date.now() };
        const tmpMeta = `${metaPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
        writeFileSync(tmpMeta, JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 });
        renameSync(tmpMeta, metaPath);
        pruneCache(key);
        return { ...meta, gzPath };
      } catch (err) {
        try { unlinkSync(tmpGz); } catch {}
        throw err;
      }
    })();
    inFlight.set(key, task);
    try { return await task; }
    finally { if (inFlight.get(key) === task) inFlight.delete(key); }
  }

  async function runSshText(host, remoteCmd, { signal, noMux = false } = {}) {
    signal?.throwIfAborted();
    const configFile = configOf(host)?.configFile || '';
    const muxArgs = sshMux ? sshMux.argsFor(host, { configFile, disabled: noMux || isMuxDisabled(host) }) : [];
    const child = spawnProcess(ssh, [...baseSshArgs, ...muxArgs, ...sshArgsFor(host), remoteCmd], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env
    });
    const onAbort = () => { try { child.kill(); } catch {} };
    signal?.addEventListener('abort', onAbort, { once: true });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', chunk => { if (stdout.length < 8192) stdout += chunk; });
    child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += chunk; });
    try {
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
      });
      if (!noMux && code === 255 && isMuxOnlyError(stderr)) {
        sshMux?.drop(host, { configFile });
        return runSshText(host, remoteCmd, { signal, noMux: true });
      }
      return { code, stdout, stderr };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  // Attempts a rolling-checksum rsync delta transfer against an older version already on the remote host.
  // Returns null if rsync or a basis file is unavailable or fails so pushToHost seamlessly falls back to gzip.
  async function tryRsyncDelta(host, version, arch, cached, { onProgress, signal, noMux = false } = {}) {
    if (!checkLocalRsync()) return null;
    const rawTarget = sshArgsFor(host);
    const sepIdx = rawTarget.indexOf('--');
    const targetOpts = sepIdx >= 0 ? rawTarget.slice(0, sepIdx) : rawTarget.slice(0, -1);
    const destination = sepIdx >= 0 ? rawTarget[sepIdx + 1] : rawTarget.at(-1);
    if (!destination || destination.startsWith('-') || destination.includes(':') || !SAFE_RSH_TOKEN_RE.test(destination)) return null;

    const configFile = configOf(host)?.configFile || '';
    const muxArgs = sshMux ? sshMux.argsFor(host, { configFile, disabled: noMux || isMuxDisabled(host) }) : [];
    const rshTokens = [ssh, ...baseSshArgs, ...muxArgs, ...targetOpts];
    if (!rshTokens.every(tok => SAFE_RSH_TOKEN_RE.test(tok))) return null;

    const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
    const prepCmd = `sh -c ${quote(REMOTE_RSYNC_PREP_SCRIPT)} _ ${quote(version)} ${quote(arch)}`;
    const prep = await runSshText(host, prepCmd, { signal, noMux });
    if (prep.code !== 0) return null;
    if (prep.stdout.includes('ALREADY_INSTALLED')) {
      return { installed: true, already: true, gzSize: cached.gzSize, method: 'already' };
    }
    const basisMatch = /BASIS\s+(\d+(?:\.\d+)+)\s+(\S+)/.exec(prep.stdout);
    if (!basisMatch) return null;
    const [, prevVersion, relTmp] = basisMatch;
    if (!SAFE_RSYNC_REL_RE.test(relTmp)) return null;

    const localRaw = join(cacheDir, `.rsync-src-${version}-${arch}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
    let finalized = false;
    try {
      await pipeline(createReadStream(cached.gzPath), createGunzip(), createWriteStream(localRaw, { mode: 0o600 }), { signal });
      const rawSize = statSync(localRaw).size;
      try { onProgress?.({ phase: 'uploading', uploadedBytes: 0, totalBytes: rawSize, delta: true, prevVersion }); } catch {}

      const rsyncArgs = ['-I', '--inplace', '--no-whole-file', '-z', '--stats', '--progress', '-e', rshTokens.join(' '), '--', localRaw, `${destination}:${relTmp}`];
      const child = spawnProcess(rsync, rsyncArgs, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env });
      const onAbort = () => { try { child.kill(); } catch {} };
      signal?.addEventListener('abort', onAbort, { once: true });
      let stdout = '';
      let stderr = '';
      let lastReportAt = 0;
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', chunk => {
        // Keep the trailing window so --stats at the end is never dropped by --progress output.
        stdout = (stdout + chunk).slice(-16384);
        const pctMatch = /(\d{1,3})%/.exec(chunk);
        if (pctMatch) {
          const now = Date.now();
          if (now - lastReportAt >= 180) {
            lastReportAt = now;
            const pct = Math.min(100, Number(pctMatch[1]) || 0);
            try { onProgress?.({ phase: 'uploading', uploadedBytes: Math.round((rawSize * pct) / 100), totalBytes: rawSize, delta: true, prevVersion }); } catch {}
          }
        }
      });
      child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += chunk; });
      let rsyncCode;
      try {
        rsyncCode = await new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', resolve);
        });
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
      if (rsyncCode !== 0) return null;

      const finCmd = `sh -c ${quote(REMOTE_RSYNC_FINALIZE_SCRIPT)} _ ${quote(version)} ${quote(arch)} ${quote(cached.sha256)} ${quote(relTmp)}`;
      const fin = await runSshText(host, finCmd, { signal, noMux });
      if (fin.code !== 0 || !fin.stdout.includes('INSTALLED')) return null;
      finalized = true;
      const sentBytes = parseRsyncSentBytes(stdout);
      const savedPct = sentBytes > 0 && cached.gzSize > 0 ? Math.max(0, Math.round((1 - sentBytes / cached.gzSize) * 100)) : 0;
      onLog(`已通过 rsync 增量同步 Antigravity ${version} (${arch}，基于 ${prevVersion}，发送 ${(sentBytes / 1048576).toFixed(1)} MB${savedPct ? `，比整包省 ${savedPct}%` : ''}) 到 ${host}`);
      return { installed: true, already: false, method: 'rsync', prevVersion, sentBytes, gzSize: cached.gzSize, rawSize: cached.rawSize };
    } catch {
      return null;
    } finally {
      try { unlinkSync(localRaw); } catch {}
      if (!finalized && !signal?.aborted) {
        const cleanCmd = `rm -f "$HOME/${relTmp}" 2>/dev/null`;
        void runSshText(host, cleanCmd, { noMux, signal }).catch(() => {});
      }
    }
  }

  async function pushToHost(host, version, arch, { onProgress, signal, noMux = false, preferDelta = true } = {}) {
    signal?.throwIfAborted();
    const cached = await ensureCached(version, arch, { onProgress, signal });
    signal?.throwIfAborted();
    if (preferDelta) {
      const deltaRes = await tryRsyncDelta(host, version, arch, cached, { onProgress, signal, noMux });
      if (deltaRes) return deltaRes;
      signal?.throwIfAborted();
    }
    const configFile = configOf(host)?.configFile || '';
    const muxArgs = sshMux ? sshMux.argsFor(host, { configFile, disabled: noMux || isMuxDisabled(host) }) : [];
    const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
    // Pass the install script via sh -c so stdin stays dedicated to the gzip binary stream after READY.
    const remoteCmd = `sh -c ${quote(REMOTE_SERVER_INSTALL_SCRIPT)} _ ${quote(version)} ${quote(arch)} ${quote(cached.sha256)}`;
    const child = spawnProcess(ssh, [...baseSshArgs, ...muxArgs, ...sshArgsFor(host), remoteCmd], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env
    });
    const onAbort = () => { try { child.kill(); } catch {} };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdin?.on('error', () => {});
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += chunk; });

    const exited = new Promise((resolve, reject) => {
      child.once('error', err => reject(err));
      child.once('close', code => resolve(code));
    });

    // Wait for READY (send stream) or ALREADY_INSTALLED (skip transfer).
    const handshake = await new Promise(resolve => {
      let buf = '';
      let settled = false;
      const done = state => {
        if (settled) return;
        settled = true;
        child.stdout?.off('data', onData);
        child.off('close', onClose);
        child.off('error', onClose);
        resolve(state);
      };
      const onClose = () => done('closed');
      const onData = chunk => {
        buf += String(chunk);
        if (buf.includes('ALREADY_INSTALLED')) done('already');
        else if (buf.includes('READY')) done('ready');
      };
      child.stdout?.on('data', onData);
      child.once('close', onClose);
      child.once('error', onClose);
    });

    try {
      if (handshake === 'already') {
        child.stdin?.end();
        await exited;
        return { installed: true, already: true, gzSize: cached.gzSize };
      }
      if (handshake !== 'ready') {
        const code = await exited;
        if (!noMux && code === 255 && isMuxOnlyError(stderr)) {
          sshMux?.drop(host, { configFile });
          return pushToHost(host, version, arch, { onProgress, signal, noMux: true });
        }
        throw unreachableError(host, stderr) || Error(`远端服务端预推送握手失败 (exit ${code}): ${stderr.trim().split('\n').at(-1) || ''}`);
      }

      let uploadedBytes = 0;
      let lastReportAt = 0;
      const reportUpload = () => {
        try { onProgress?.({ phase: 'uploading', uploadedBytes, totalBytes: cached.gzSize }); } catch {}
      };
      reportUpload();
      const meter = new Transform({
        transform(chunk, _enc, cb) {
          uploadedBytes += chunk.length;
          const now = Date.now();
          if (now - lastReportAt >= 180) { lastReportAt = now; reportUpload(); }
          cb(null, chunk);
        },
        flush(cb) { reportUpload(); cb(); }
      });

      const [pipeResult, exitCode] = await Promise.all([
        pipeline(createReadStream(cached.gzPath), meter, child.stdin, { signal }).then(() => null, err => err),
        exited
      ]);
      if (exitCode !== 0) {
        throw unreachableError(host, stderr) || Error(`远端服务端安装失败 (exit ${exitCode}): ${stderr.trim().split('\n').at(-1) || ''}`);
      }
      if (pipeResult) throw pipeResult;
      onLog(`已从本机缓存预推送 Antigravity ${version} (${arch}, ${(cached.gzSize / 1048576).toFixed(1)} MB) 到 ${host}`);
      return { installed: true, already: false, gzSize: cached.gzSize, rawSize: cached.rawSize };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return {
    localVersion: () => localAntigravityVersion({ dataDir, env }),
    isCached: (version, arch) => Boolean(readCached(version, arch)),
    readCached,
    resolveDownloadUrl,
    ensureCached,
    pushToHost
  };
}
