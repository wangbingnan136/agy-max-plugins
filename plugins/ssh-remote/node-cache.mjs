import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { createProxyFetcher } from '@agy-max/core/proxy.mjs';
import { unreachableError } from './remote-max.mjs';
import { isValidLinuxElfHeader } from './server-cache.mjs';
import { isMuxOnlyError } from './ssh-mux.mjs';

export const NODE_OFFICIAL_BASE = 'https://nodejs.org/dist';
// Use the direct CDN origin to avoid 302 redirects while keeping redirect:'error' SSRF protection.
export const NODE_MIRROR_BASE = 'https://cdn.npmmirror.com/binaries/node';

const NODE_VER_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
const VALID_ARCH = new Set(['x64', 'arm64']);
const MAX_CACHED_NODES = 2;

export function isSupportedNode22(version) {
  const m = NODE_VER_RE.exec(String(version || '').trim());
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major === 22 && minor >= 13;
}

function compareNodeVersions(a, b) {
  const pa = NODE_VER_RE.exec(a);
  const pb = NODE_VER_RE.exec(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return d;
  }
  return 0;
}

function parseTarOctal(buf) {
  // Supports POSIX octal ASCII and GNU base-256 big-endian sizes.
  if (buf[0] & 0x80) {
    let val = 0;
    for (let i = 1; i < buf.length; i++) val = val * 256 + buf[i];
    return val;
  }
  const text = buf.toString('ascii').replace(/\0.*$/, '').trim();
  return text ? parseInt(text, 8) : 0;
}

function readCString(buf) {
  const end = buf.indexOf(0);
  return (end >= 0 ? buf.subarray(0, end) : buf).toString('utf8');
}

// Streams a .tar.gz archive and extracts ONLY the single matching entry (e.g. "node-v22.x.x-linux-x64/bin/node")
// directly into a gzipped file on disk while checking its Linux ELF64 header and computing its raw SHA-256.
export async function extractNodeBinaryFromTarGz(tarGzPath, outGzPath, { arch, signal } = {}) {
  if (!VALID_ARCH.has(arch)) throw Error(`不支持的 Node 架构: ${arch}`);
  const hash = createHash('sha256');
  const gzOut = createGzip({ level: 6 });
  const fileOut = createWriteStream(outGzPath, { mode: 0o600 });
  const writeDone = pipeline(gzOut, fileOut);

  let found = false;
  let rawSize = 0;
  let header20 = Buffer.alloc(0);
  let elfChecked = false;

  // Minimal streaming POSIX ustar/PAX/GNU-LongName parser (512-byte blocks).
  let state = 'header'; // 'header' | 'skip' | 'capture' | 'meta' | 'done'
  let pending = Buffer.alloc(0);
  let remaining = 0;
  let padBytes = 0;
  let metaKind = '';
  let metaBufs = [];
  let nextPathOverride = '';

  const gunzip = createGunzip();
  const src = createReadStream(tarGzPath);

  const parser = new Writable({
    write(chunk, _enc, cb) {
      try {
        if (state === 'done') { cb(); return; }
        let buf = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        pending = Buffer.alloc(0);
        let offset = 0;

        const finishData = () => {
          if (state === 'capture') {
            if (!elfChecked) throw Error('提取的 Node 文件不完整');
            gzOut.end();
            state = 'done';
            return;
          }
          if (state === 'meta') {
            const raw = Buffer.concat(metaBufs).toString('utf8');
            metaBufs = [];
            if (metaKind === 'L') {
              nextPathOverride = raw.replace(/\0+$/, '');
            } else if (metaKind === 'x') {
              // Parse PAX key=value records for path=...
              let pos = 0;
              while (pos < raw.length) {
                const sp = raw.indexOf(' ', pos);
                if (sp < 0) break;
                const len = Number(raw.slice(pos, sp));
                if (!Number.isFinite(len) || len <= 0) break;
                const rec = raw.slice(sp + 1, pos + len).replace(/\n$/, '');
                if (rec.startsWith('path=')) nextPathOverride = rec.slice(5);
                pos += len;
              }
            }
          }
          state = padBytes > 0 ? 'pad' : 'header';
        };

        while (offset < buf.length && state !== 'done') {
          if (state === 'header') {
            if (buf.length - offset < 512) {
              pending = Buffer.from(buf.subarray(offset));
              break;
            }
            const blk = buf.subarray(offset, offset + 512);
            offset += 512;
            // Two consecutive zero blocks mark EOF.
            let allZero = true;
            for (let i = 0; i < 512; i++) { if (blk[i] !== 0) { allZero = false; break; } }
            if (allZero) {
              if (found) state = 'done';
              continue;
            }
            const namePart = readCString(blk.subarray(0, 100));
            const prefix = readCString(blk.subarray(345, 500));
            const fullName = nextPathOverride || (prefix ? `${prefix}/${namePart}` : namePart);
            nextPathOverride = '';
            const typeflag = String.fromCharCode(blk[156]);
            const size = parseTarOctal(blk.subarray(124, 136));
            padBytes = (512 - (size % 512)) % 512;
            remaining = size;

            if (typeflag === 'L' || typeflag === 'x') {
              metaKind = typeflag;
              metaBufs = [];
              state = size > 0 ? 'meta' : 'header';
            } else if ((typeflag === '0' || typeflag === '\0') && /^[^/]+\/bin\/node$/.test(fullName) && size > 0) {
              found = true;
              state = 'capture';
            } else {
              state = size > 0 ? 'skip' : (padBytes > 0 ? 'pad' : 'header');
            }
            continue;
          }
          if (state === 'pad') {
            const take = Math.min(padBytes, buf.length - offset);
            padBytes -= take;
            offset += take;
            if (padBytes === 0) state = 'header';
            continue;
          }
          const take = Math.min(remaining, buf.length - offset);
          const slice = buf.subarray(offset, offset + take);
          offset += take;
          remaining -= take;

          if (state === 'capture') {
            if (!elfChecked) {
              header20 = Buffer.concat([header20, slice.subarray(0, Math.max(0, 20 - header20.length))]);
              if (header20.length >= 20) {
                elfChecked = true;
                if (!isValidLinuxElfHeader(header20, arch)) {
                  throw Error(`提取的 bin/node 不是有效的 linux-${arch} ELF 程序`);
                }
              }
            }
            rawSize += slice.length;
            hash.update(slice);
            if (remaining === 0) {
              gzOut.write(slice);
              finishData();
              continue;
            }
            if (!gzOut.write(slice)) {
              // Apply backpressure when gzip output buffer fills.
              pending = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
              const onReady = () => {
                gzOut.off('drain', onReady);
                gzOut.off('close', onReady);
                gzOut.off('error', onReady);
                cb();
              };
              gzOut.once('drain', onReady);
              gzOut.once('close', onReady);
              gzOut.once('error', onReady);
              return;
            }
          } else if (state === 'meta') {
            metaBufs.push(Buffer.from(slice));
          }

          if (remaining === 0) finishData();
        }
        cb();
      } catch (err) {
        cb(err);
      }
    }
  });

  try {
    await pipeline(src, gunzip, parser, { signal });
    if (!found) {
      gzOut.destroy(Error('Node 压缩包中未找到 bin/node'));
      throw Error('Node 压缩包中未找到 bin/node');
    }
    await writeDone;
    return { sha256: hash.digest('hex'), rawSize, gzSize: statSync(outGzPath).size };
  } catch (err) {
    gzOut.destroy();
    fileOut.destroy();
    await writeDone.catch(() => {});
    try { unlinkSync(outGzPath); } catch {}
    throw err;
  }
}

export const REMOTE_NODE_INSTALL_SCRIPT = String.raw`set -u
expected_sha="$1"
dir="$HOME/.gemini/antigravity"
envf="$dir/agy-max-remote-env.sh"
nodedir="$dir/agy-max-node"
nodebin="$nodedir/bin/node"
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=13?0:1)' 2>/dev/null; }
ensure_path_env() {
  mkdir -p "$dir"
  if [ ! -f "$envf" ] || ! grep -q 'agy-max-node/bin' "$envf" 2>/dev/null; then
    umask 077
    if [ -f "$envf" ] && grep -q 'https_proxy' "$envf" 2>/dev/null; then
      _p=$(grep -m1 'export http_proxy=' "$envf" 2>/dev/null || true)
      _n=$(grep -m1 'export no_proxy=' "$envf" 2>/dev/null || true)
      { echo '# Written by Antigravity Max for the Antigravity server on this host.'
        echo 'if [ -n "${'${'}ANTIGRAVITY_RESOLVING_ENVIRONMENT:-}" ]; then'
        echo '  export PATH="$HOME/.gemini/antigravity/agy-max-node/bin:$PATH"'
        [ -n "$_p" ] && echo "$_p"
        [ -n "$_n" ] && echo "$_n"
        echo 'fi'; } > "$envf"
    else
      { echo '# Written by Antigravity Max for the Antigravity server on this host.'
        echo 'if [ -n "${'${'}ANTIGRAVITY_RESOLVING_ENVIRONMENT:-}" ]; then'
        echo '  [ -x "$HOME/.gemini/antigravity/agy-max-node/bin/node" ] && export PATH="$HOME/.gemini/antigravity/agy-max-node/bin:$PATH"'
        echo 'fi'; } > "$envf"
    fi
    shell=$(basename "$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f7)" 2>/dev/null); [ -n "$shell" ] || shell=$(basename "${'${'}SHELL:-sh}")
    case $shell in
      zsh) rc="$HOME/.zshenv" ;;
      bash) rc="$HOME/.profile"; for _rcf in "$HOME/.bash_profile" "$HOME/.bash_login"; do [ -f "$_rcf" ] && { rc=$_rcf; break; }; done ;;
      *) rc="$HOME/.profile" ;;
    esac
    _src='[ -f "$HOME/.gemini/antigravity/agy-max-remote-env.sh" ] && . "$HOME/.gemini/antigravity/agy-max-remote-env.sh"  # Antigravity Max'
    if [ "$(grep -v '^[[:space:]]*$' "$rc" 2>/dev/null | tail -n 1)" != "$_src" ]; then
      if grep -qF agy-max-remote-env.sh "$rc" 2>/dev/null; then
        grep -vF agy-max-remote-env.sh "$rc" > "$rc.agy-max.$$"; cat "$rc.agy-max.$$" > "$rc"; rm -f "$rc.agy-max.$$"
      fi
      printf '\n%s\n' "$_src" >> "$rc"
    fi
  fi
}
if command -v node >/dev/null 2>&1 && node_ok node; then
  printf 'ALREADY_INSTALLED\n'
  exit 0
fi
if [ -x "$nodebin" ] && node_ok "$nodebin"; then
  ensure_path_env
  printf 'ALREADY_INSTALLED\n'
  exit 0
fi
command -v gzip >/dev/null 2>&1 || { printf 'NO_GZIP\n' >&2; exit 2; }
umask 077
mkdir -p "$nodedir/bin" || exit 1
tmp="$nodedir/bin/.node-partial.$$"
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
chmod 755 "$tmp" || exit 7
node_ok "$tmp" || { printf 'NODE_UNUSABLE\n' >&2; exit 8; }
mv -f "$tmp" "$nodebin" || exit 9
trap - EXIT
ensure_path_env
printf 'INSTALLED\n'
`;

export function createNodeCache({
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
  spawnProcess = spawn,
  fetchImpl = null,
  officialBase = NODE_OFFICIAL_BASE,
  mirrorBase = NODE_MIRROR_BASE,
  onLog = () => {}
} = {}) {
  const fetcher = fetchImpl || createProxyFetcher({ home, env, dataDir });
  const inFlight = new Map(); // arch -> Promise<entry>
  const baseSshArgs = [
    '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ClearAllForwardings=yes',
    '-o', 'RemoteCommand=none', '-o', 'PermitLocalCommand=no', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no'
  ];

  const pathsFor = (version, arch) => {
    const stem = `node-${version}-linux-${arch}`;
    return { gzPath: join(cacheDir, `${stem}.gz`), metaPath: join(cacheDir, `${stem}.json`) };
  };

  function listCached(arch = '') {
    if (!cacheDir || !existsSync(cacheDir)) return [];
    const out = [];
    for (const name of readdirSync(cacheDir)) {
      if (!name.startsWith('node-v') || !name.endsWith('.json')) continue;
      const metaPath = join(cacheDir, name);
      const gzPath = metaPath.slice(0, -5) + '.gz';
      try {
        if (!existsSync(gzPath)) continue;
        const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        const stat = statSync(gzPath);
        if (!isSupportedNode22(meta?.version) || !VALID_ARCH.has(meta?.arch)) continue;
        if (arch && meta.arch !== arch) continue;
        if (!/^[0-9a-f]{64}$/.test(meta?.sha256 || '') || stat.size < 16) continue;
        if (meta.gzSize && stat.size !== meta.gzSize) continue;
        out.push({ ...meta, gzPath, metaPath, gzSize: stat.size });
      } catch {}
    }
    return out.sort((a, b) => compareNodeVersions(b.version, a.version) || ((Number(b.cachedAt) || 0) - (Number(a.cachedAt) || 0)));
  }

  function readCached(arch) {
    if (!VALID_ARCH.has(arch)) return null;
    return listCached(arch)[0] || null;
  }

  function pruneCache(keepKey) {
    try {
      const entries = listCached().sort((a, b) => (Number(b.cachedAt) || 0) - (Number(a.cachedAt) || 0));
      let kept = 0;
      for (const item of entries) {
        const key = `${item.version}-${item.arch}`;
        if (key === keepKey || kept < MAX_CACHED_NODES) { kept++; continue; }
        try { unlinkSync(item.gzPath); } catch {}
        try { unlinkSync(item.metaPath); } catch {}
      }
    } catch {}
  }

  async function resolveLatestNode22(signal) {
    const bases = [officialBase, mirrorBase].filter(Boolean);
    let lastError = null;
    for (const base of bases) {
      try {
        const res = await fetcher(`${base}/index.json`, { signal, redirect: 'error', timeoutMs: 20000 });
        if (!res?.ok) throw Error(`HTTP ${res?.status || 'error'}`);
        const list = await res.json();
        const match = Array.isArray(list) ? list.find(item => isSupportedNode22(item?.version)) : null;
        if (match?.version) return match.version;
      } catch (err) {
        lastError = err;
      }
    }
    throw Error(`无法获取 Node.js 22 版本列表: ${lastError?.message || '未知错误'}`);
  }

  async function fetchOfficialTarSha256(version, fileName, signal) {
    // Always fetch SHASUMS256.txt from official nodejs.org so a mirror can never forge both tarball and checksum.
    const res = await fetcher(`${officialBase}/${version}/SHASUMS256.txt`, { signal, redirect: 'error', timeoutMs: 25000 });
    if (!res?.ok) throw Error(`无法获取官方 Node.js 校验文件 (HTTP ${res?.status || 'error'})`);
    const text = await res.text();
    for (const line of text.split(/\r?\n/)) {
      const m = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line.trim());
      if (m && m[2] === fileName) return m[1];
    }
    throw Error(`官方校验文件中未找到 ${fileName}`);
  }

  async function ensureCached(arch, { onProgress, signal } = {}) {
    if (!VALID_ARCH.has(arch)) throw Error(`不支持的 Node 架构: ${arch}`);
    const existing = readCached(arch);
    if (existing) return existing;
    if (inFlight.has(arch)) return inFlight.get(arch);
    const task = (async () => {
      mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
      const version = await resolveLatestNode22(signal);
      const fileName = `node-${version}-linux-${arch}.tar.gz`;
      const expectedTarSha = await fetchOfficialTarSha256(version, fileName, signal);
      const { gzPath, metaPath } = pathsFor(version, arch);
      const tmpTar = join(cacheDir, `.${fileName}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
      const tmpGz = `${gzPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;

      try {
        // Download full official tarball (with mirror fallback) and verify its official SHA-256.
        const bases = [officialBase, mirrorBase].filter(Boolean);
        let downloaded = false;
        let lastErr = null;
        for (const base of bases) {
          try {
            const res = await fetcher(`${base}/${version}/${fileName}`, { signal, redirect: 'error', timeoutMs: 600000 });
            if (!res?.ok || !res.body) throw Error(`HTTP ${res?.status || 'error'}`);
            const totalBytes = Number(res.headers?.get?.('content-length')) || 0;
            const tarHash = createHash('sha256');
            let bytes = 0;
            let lastReportAt = 0;
            const report = () => { try { onProgress?.({ phase: 'downloading', bytes, totalBytes, version }); } catch {} };
            report();
            const meter = new Transform({
              transform(chunk, _enc, cb) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                bytes += buf.length;
                tarHash.update(buf);
                const now = Date.now();
                if (now - lastReportAt >= 200) { lastReportAt = now; report(); }
                cb(null, buf);
              },
              flush(cb) { report(); cb(); }
            });
            const source = typeof res.body.pipe === 'function' ? res.body : Readable.fromWeb(res.body);
            await pipeline(source, meter, createWriteStream(tmpTar, { mode: 0o600 }), { signal });
            if (totalBytes > 0 && bytes !== totalBytes) throw Error(`Node 压缩包大小不匹配 (${bytes}/${totalBytes})`);
            const gotSha = tarHash.digest('hex');
            if (gotSha !== expectedTarSha) throw Error('Node 压缩包 SHA-256 校验失败');
            downloaded = true;
            break;
          } catch (err) {
            try { unlinkSync(tmpTar); } catch {}
            lastErr = err;
            if (signal?.aborted) throw err;
          }
        }
        if (!downloaded) throw Error(`下载 Node.js ${version} 失败: ${lastErr?.message || '未知错误'}`);

        // Trim to the single bin/node ELF binary (~30 MB gzipped vs ~50 MB full tarball / ~199 MB unpacked).
        const extracted = await extractNodeBinaryFromTarGz(tmpTar, tmpGz, { arch, signal });
        renameSync(tmpGz, gzPath);
        const meta = {
          version,
          arch,
          sha256: extracted.sha256,
          rawSize: extracted.rawSize,
          gzSize: extracted.gzSize,
          cachedAt: Date.now()
        };
        const tmpMeta = `${metaPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
        writeFileSync(tmpMeta, JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 });
        renameSync(tmpMeta, metaPath);
        pruneCache(`${version}-${arch}`);
        onLog(`已缓存裁剪版 Node.js ${version} (${arch}, ${(extracted.gzSize / 1048576).toFixed(1)} MB)`);
        return { ...meta, gzPath, metaPath };
      } finally {
        try { unlinkSync(tmpTar); } catch {}
        try { unlinkSync(tmpGz); } catch {}
      }
    })();
    inFlight.set(arch, task);
    try { return await task; }
    finally { if (inFlight.get(arch) === task) inFlight.delete(arch); }
  }

  async function pushToHost(host, arch, { onProgress, signal, noMux = false } = {}) {
    signal?.throwIfAborted();
    const cached = await ensureCached(arch, { onProgress, signal });
    signal?.throwIfAborted();
    const configFile = configOf(host)?.configFile || '';
    const muxArgs = sshMux ? sshMux.argsFor(host, { configFile, disabled: noMux || isMuxDisabled(host) }) : [];
    const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
    const remoteCmd = `sh -c ${quote(REMOTE_NODE_INSTALL_SCRIPT)} _ ${quote(cached.sha256)}`;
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
        return { installed: true, already: true, version: cached.version, gzSize: cached.gzSize };
      }
      if (handshake !== 'ready') {
        const code = await exited;
        if (!noMux && code === 255 && isMuxOnlyError(stderr)) {
          sshMux?.drop(host, { configFile });
          return pushToHost(host, arch, { onProgress, signal, noMux: true });
        }
        throw unreachableError(host, stderr) || Error(`远端 Node.js 预推送握手失败 (exit ${code}): ${stderr.trim().split('\n').at(-1) || ''}`);
      }

      let uploadedBytes = 0;
      let lastReportAt = 0;
      const reportUpload = () => {
        try { onProgress?.({ phase: 'uploading', uploadedBytes, totalBytes: cached.gzSize, version: cached.version }); } catch {}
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
        throw unreachableError(host, stderr) || Error(`远端 Node.js 安装失败 (exit ${exitCode}): ${stderr.trim().split('\n').at(-1) || ''}`);
      }
      if (pipeResult) throw pipeResult;
      onLog(`已从本机缓存预推送裁剪版 Node.js ${cached.version} (${arch}, ${(cached.gzSize / 1048576).toFixed(1)} MB) 到 ${host}`);
      return { installed: true, already: false, version: cached.version, gzSize: cached.gzSize, rawSize: cached.rawSize };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return {
    isCached: arch => Boolean(readCached(arch)),
    readCached,
    resolveLatestNode22,
    ensureCached,
    pushToHost
  };
}
