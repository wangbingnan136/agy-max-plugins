import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { REMOTE_EGRESS_PORT } from './remote-egress.mjs';
import { SERVER_PROBE_SCRIPT } from './servers.mjs';
import { isMuxOnlyError, isTransientSshError } from './ssh-mux.mjs';

// Runs on the SSH host via `node -e`, so it must stay self-contained.
async function remoteRuntime(mode, expectedVersion, payloadB64) {
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const { pathToFileURL } = require('node:url');
  const { execFileSync } = require('node:child_process');
  const home = os.homedir();
  const installedDir = path.join(home, '.gemini', 'config', 'plugins', 'agy-max');
  const dataDir = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-max');
  const manifest = path.join(installedDir, 'plugin.json');
  const payload = payloadB64 ? JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8')) : {};
  const read = (file, fallback) => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
    catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
  };
  const pluginLib = rel => import(pathToFileURL(path.join(installedDir, rel)).href);
  // Versions of the Antigravity hub servers this user is running (the SSH window's page comes from one of them).
  const serverVersions = () => {
    try {
      const out = execFileSync('ps', ['xww', '-o', 'args='], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] });
      return [...new Set(out.split('\n')
        .filter(line => /language_server/.test(line) && /--subclient_type hub\b/.test(line))
        .map(line => line.match(/--override_ide_version (\d+(?:\.\d+)+)/)?.[1])
        .filter(Boolean))];
    } catch { return []; }
  };
  // Cores from 1.5.2 on take signed plugin packages; older ones still carry their own modules.
  const openRegistry = async plugin => {
    const store = (await pluginLib('lib/settings.mjs')).createSettingsStore(dataDir);
    const registry = (await pluginLib('packages/core/module-registry.mjs')).createModuleRegistry({
      home, pluginRoot: installedDir, installedPluginDir: installedDir, dataDir, settingsStore: store, defaultSettings: store.get(),
      version: plugin.version, fetcher: null, syncIntegrations: false
    });
    return typeof registry.importOffline === 'function' ? registry : null;
  };
  // Each SSH command runs in its own Node process. Load settings schemas just as the host
  // does, without starting background services or rewriting hooks during status probes.
  let remoteStore;
  const settingsErrors = [];
  const settingsFor = async registry => {
    if (remoteStore) return remoteStore;
    const api = await pluginLib('lib/settings.mjs');
    if (registry && typeof api.registerPluginSettings === 'function') {
      (await pluginLib('packages/core/plugin-resolver.mjs')).registerPluginResolver();
      for (const id of registry.activeIds()) {
        try {
          const schema = registry.moduleManifest(id)?.settingsSchema;
          if (typeof schema !== 'string') continue;
          const dir = registry.moduleDir(id);
          const file = path.resolve(dir, schema);
          if (!dir || !file.startsWith(path.resolve(dir) + path.sep)) throw Error('无效的插件设置路径 ' + id);
          const { PLUGIN_SETTINGS } = await import(pathToFileURL(file).href);
          if (!PLUGIN_SETTINGS) throw Error('无法加载插件设置 ' + id);
          api.registerPluginSettings(PLUGIN_SETTINGS);
        } catch (error) {
          settingsErrors.push({ id, error: String(error?.message || error).split('\n')[0] });
        }
      }
    }
    remoteStore = api.createSettingsStore(dataDir);
    return remoteStore;
  };
  const syncIntegrations = async (plugin, store) => {
    (await pluginLib('packages/core/module-registry.mjs')).createModuleRegistry({
      home, pluginRoot: installedDir, installedPluginDir: installedDir, dataDir, settingsStore: store,
      defaultSettings: store.get(), version: plugin.version, syncIntegrations: true
    }).ensureInitialized();
  };
  const readStatus = async () => {
    const plugin = read(manifest, {});
    const config = read(path.join(home, '.gemini', 'config', 'config.json'), {});
    const version = plugin.name === 'agy-max' ? plugin.version : '';
    const status = { version, enabled: config.plugins?.['agy-max']?.enabled === true, serverVersions: serverVersions() };
    let registry;
    if (version) {
      try {
        registry = await openRegistry(plugin);
        if (registry) {
          status.pluginApi = 2;
          status.plugins = Object.fromEntries(registry.listModules().filter(m => m.installed || m.active).map(m => [m.id, m.installedVersion]));
        }
      } catch {}
    }
    if (version && Array.isArray(payload.keys)) {
      const current = (await settingsFor(registry)).get();
      status.settings = Object.fromEntries(payload.keys.filter(key => Object.hasOwn(current, key)).map(key => [key, current[key]]));
    }
    if (settingsErrors.length) status.settingsErrors = settingsErrors;
    return status;
  };
  const report = async () => console.log('AGY_MAX_REMOTE=' + JSON.stringify(await readStatus()));
  if (mode === 'status') return report();
  if (mode === 'settings') {
    const plugin = read(manifest, {});
    if (plugin.name !== 'agy-max') throw Error('Antigravity Max is not installed');
    const store = await settingsFor(await openRegistry(plugin));
    const current = store.get();
    const patch = Object.fromEntries(Object.entries(payload.settings || {}).filter(([key]) => Object.hasOwn(current, key)));
    store.set(patch);
    const saved = store.get();
    const failed = Object.keys(patch).filter(key => JSON.stringify(saved[key]) !== JSON.stringify(patch[key]));
    if (failed.length) throw Error('远端设置未保存 ' + failed.join(', '));
    await syncIntegrations(plugin, store);
    return report();
  }
  const { gunzipSync } = require('node:zlib');
  if (mode === 'plugins') {
    const plugin = read(manifest, {});
    if (plugin.name !== 'agy-max') throw Error('Antigravity Max is not installed');
    const registry = await openRegistry(plugin);
    if (!registry) throw Error('远端 Antigravity Max 版本过旧，插件安装失败');
    const input = JSON.parse(gunzipSync(fs.readFileSync(0), { maxOutputLength: 160 * 1024 * 1024 }));
    const failed = [];
    const { compareVersions } = await pluginLib('lib/updates.mjs');
    for (const item of Array.isArray(input.bundles) ? input.bundles : []) {
      // The remote core verifies each package's signature itself before installing it.
      try {
        const installed = registry.moduleManifest(item.id)?.version;
        if (installed && !(compareVersions(item.version, installed) > 0)) continue;
        await registry.importOffline(Buffer.from(item.data, 'base64'));
      }
      catch (error) { failed.push(String(error?.message || error)); }
    }
    await syncIntegrations(plugin, await settingsFor(registry));
    if (failed.length) throw Error('远端插件安装失败: ' + failed[0]);
    return report();
  }
  const { createHash } = require('node:crypto');
  const bundle = JSON.parse(gunzipSync(fs.readFileSync(0), { maxOutputLength: 72 * 1024 * 1024 }));
  if (bundle.id !== 'agy-max' || bundle.version !== expectedVersion || !Array.isArray(bundle.files)) throw Error('Invalid Antigravity Max package');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-max-ssh-'));
  try {
    for (const file of bundle.files) {
      const parts = file.path.split('/');
      if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) throw Error('Invalid Antigravity Max package path');
      const out = path.join(stage, ...parts);
      const bytes = Buffer.from(file.data, 'base64');
      if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw Error('Antigravity Max file checksum did not match');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, bytes, { flag: 'wx', mode: 0o600 });
    }
    try {
      execFileSync(process.execPath, [path.join(stage, 'scripts/install.mjs'), '--json'], { timeout: 75000, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      const stderr = String(error?.stderr || '').trim();
      throw Error(stderr || String(error?.message || error));
    }
    const result = await readStatus();
    if (result.version !== expectedVersion || !result.enabled) throw Error('Could not verify the installed Antigravity Max version');
    console.log('AGY_MAX_REMOTE=' + JSON.stringify(result));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// Runs with plain `sh` before Node is guaranteed on the host. Args: <egress port> <prepare|restart|node|check_egress> [serverVersion].
export const REMOTE_PREP_SCRIPT = String.raw`set -u
port=$1; action=$2; ver=${'${'}3:-}
dir="$HOME/.gemini/antigravity"; mkdir -p "$dir"
envf="$dir/agy-max-remote-env.sh"; nodedir="$dir/agy-max-node"
proxy="http://127.0.0.1:$port"
ls_pids() { ps -eo pid=,args= 2>/dev/null | awk '/[.]antigravity-hub-server\/bin\/[^ ]*\/language_server/ {print $1}'; }
listening() { awk -v port="$(printf '%04X' "$1" 2>/dev/null)" '$2 ~ ":"port"$" && $4 == "0A"' /proc/net/tcp /proc/net/tcp6 2>/dev/null | grep -q .; }
# Our proxy, or the user's own one while its port is still up: leave the server alone. A dead proxy port means a stale server.
proxied() {
  _pv=$(tr '\0' '\n' < "/proc/$1/environ" 2>/dev/null | sed -n 's/^[Hh][Tt][Tt][Pp][Ss]_[Pp][Rr][Oo][Xx][Yy]=//p' | head -1)
  [ -n "$_pv" ] || return 1; [ "$_pv" = "$proxy" ] && return 0
  _pp=${'${'}_pv##*:}; _pp=${'${'}_pp%%/*}; case $_pp in ''|*[!0-9]*) return 0 ;; esac; listening "$_pp"
}
needs_proxy() { grep -q https_proxy "$envf" 2>/dev/null; }
# The Antigravity server finds plugin sidecars' "node" on its own PATH, read from the login shell.
path_has_node() { tr '\0' '\n' < "/proc/$1/environ" 2>/dev/null | grep '^PATH=' | grep -q 'agy-max-node/bin'; }
stale() { { needs_proxy && ! proxied "$1"; } || { [ -x "$nodedir/bin/node" ] && ! path_has_node "$1"; }; }
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=13?0:1)' 2>/dev/null; }
# Only for the Antigravity server's environment (it sets ANTIGRAVITY_RESOLVING_ENVIRONMENT); plain logins are untouched.
write_env() {
  umask 077
  { echo '# Written by Antigravity Max for the Antigravity server on this host.'
    echo 'if [ -n "${'${'}ANTIGRAVITY_RESOLVING_ENVIRONMENT:-}" ]; then'
    if [ "$1" = 1 ]; then
      # Pre-export the private Node bin dir before first launch so installing Node afterwards never forces a server restart.
      echo '  export PATH="$HOME/.gemini/antigravity/agy-max-node/bin:$PATH"'
      echo "  export http_proxy=$proxy https_proxy=$proxy HTTP_PROXY=$proxy HTTPS_PROXY=$proxy"
      echo '  export no_proxy=localhost,127.0.0.1,::1 NO_PROXY=localhost,127.0.0.1,::1'
    else
      echo '  [ -x "$HOME/.gemini/antigravity/agy-max-node/bin/node" ] && export PATH="$HOME/.gemini/antigravity/agy-max-node/bin:$PATH"'
    fi
    echo 'fi'; } > "$envf"
  shell=$(basename "$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f7)" 2>/dev/null); [ -n "$shell" ] || shell=$(basename "${'${'}SHELL:-sh}")
  case $shell in
    zsh) rc="$HOME/.zshenv" ;;
    bash) rc="$HOME/.profile"; for _rcf in "$HOME/.bash_profile" "$HOME/.bash_login"; do [ -f "$_rcf" ] && { rc=$_rcf; break; }; done ;;
    *) rc="$HOME/.profile" ;;
  esac
  _src='[ -f "$HOME/.gemini/antigravity/agy-max-remote-env.sh" ] && . "$HOME/.gemini/antigravity/agy-max-remote-env.sh"  # Antigravity Max'
  # Kept last: a proxy another tool exports after it, often to a tunnel that no longer exists, would replace ours.
  if [ "$(grep -v '^[[:space:]]*$' "$rc" 2>/dev/null | tail -n 1)" != "$_src" ]; then
    if grep -qF agy-max-remote-env.sh "$rc" 2>/dev/null; then
      grep -vF agy-max-remote-env.sh "$rc" > "$rc.agy-max.$$"; cat "$rc.agy-max.$$" > "$rc"; rm -f "$rc.agy-max.$$"
    fi
    printf '\n%s\n' "$_src" >> "$rc"
  fi
}
if [ "$action" = restart ]; then
  for p in $(ls_pids); do stale "$p" && kill -TERM "$p" 2>/dev/null; done
  i=0; while [ $i -lt 20 ]; do left=0; for p in $(ls_pids); do stale "$p" && left=1; done; [ $left = 0 ] && break; sleep 0.5; i=$((i+1)); done
  echo "AGY_MAX_PREP={\"restarted\":true}"; exit 0
fi
if [ "$action" = check_egress ]; then
  np=0; needs_proxy && np=1
  tl=0; listening "$port" && tl=1
  dg=0; tg=0; th=""
  if command -v curl >/dev/null 2>&1; then
    curl -s -o /dev/null -m 4 --noproxy '*' https://oauth2.googleapis.com/ && dg=1
    if [ $tl = 1 ]; then
      th=$(curl -s -o /dev/null -m 6 -x "$proxy" -w '%{http_code}' https://oauth2.googleapis.com/ 2>/dev/null || true)
      case "$th" in [1-5][0-9][0-9]) tg=1 ;; *) th="" ;; esac
    fi
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 4 --no-proxy -O /dev/null https://oauth2.googleapis.com/ 2>/dev/null; rc=$?; { [ $rc -eq 0 ] || [ $rc -eq 8 ]; } && dg=1
    if [ $tl = 1 ]; then
      https_proxy=$proxy wget -q -T 6 -O /dev/null https://oauth2.googleapis.com/ 2>/dev/null; rc=$?; { [ $rc -eq 0 ] || [ $rc -eq 8 ]; } && tg=1
    fi
  fi
  running=0; stale_count=0; stale_proxy=0; cred_import=0
  for p in $(ls_pids); do
    running=$((running+1))
    stale "$p" && stale_count=$((stale_count+1))
    proxied "$p" || stale_proxy=$((stale_proxy+1))
    tr '\0' '\n' < "/proc/$p/environ" 2>/dev/null | grep -q '^ANTIGRAVITY_ENABLE_CREDENTIAL_IMPORT=1$' && cred_import=1
  done
  echo "AGY_MAX_PREP={\"directGoogle\":$dg,\"tunnelListening\":$tl,\"tunnelGoogle\":$tg,\"tunnelHttp\":\"$th\",\"needsProxy\":$np,\"running\":$running,\"stale\":$stale_count,\"staleProxy\":$stale_proxy,\"credImport\":$cred_import}"
  exit 0
fi
if [ "$action" = node ]; then
  done_node() { if [ -x "$nodedir/bin/node" ]; then needs_proxy && write_env 1 || write_env 0; fi; echo "AGY_MAX_PREP={\"node\":\"$1\"${'${'}2:-}}"; exit 0; }
  if command -v node >/dev/null 2>&1 && node_ok node; then done_node system; fi
  if [ -x "$nodedir/bin/node" ] && node_ok "$nodedir/bin/node"; then done_node private; fi
  case "$(uname -s)-$(uname -m)" in Linux-x86_64) arch=linux-x64 ;; Linux-aarch64|Linux-arm64) arch=linux-arm64 ;; *) echo "AGY_MAX_PREP={\"node\":\"unsupported\"}"; exit 0 ;; esac
  command -v curl >/dev/null 2>&1 || { echo "AGY_MAX_PREP={\"node\":\"no-curl\"}"; exit 0; }
  # Hosts that needed our egress proxy try the tunnel first so official checksum fetches do not stall 30 s on direct nodejs.org.
  if needs_proxy && listening "$port"; then vias="$proxy direct"; else vias="direct $proxy"; fi
  for _v in $vias; do
    via=$_v; [ "$via" = direct ] && via=""
    for base in https://npmmirror.com/mirrors/node https://nodejs.org/dist; do
      v=$(https_proxy=$via curl -fsSL -m 20 "$base/index.json" 2>/dev/null | grep -o '"version":"v22\.[0-9]*\.[0-9]*"' | head -1 | cut -d'"' -f4)
      [ -n "$v" ] || continue
      f="node-$v-$arch.tar.gz"; t=$(mktemp -d)
      # The checksum always comes from nodejs.org, so a mirror cannot swap both the archive and its hash.
      if https_proxy=$via curl -fsSL -m 30 -o "$t/sums" "https://nodejs.org/dist/$v/SHASUMS256.txt" && grep -q "  $f\$" "$t/sums" \
        && https_proxy=$via curl -fsSL -m 600 -o "$t/$f" "$base/$v/$f" \
        && (cd "$t" && grep "  $f\$" sums | sha256sum -c - >/dev/null 2>&1) && mkdir -p "$t/x" && tar -xzf "$t/$f" -C "$t/x" --strip-components=1 \
        && node_ok "$t/x/bin/node"; then
        rm -rf "$t/x/include" "$t/x/share" "$t/x/lib" "$t/x/bin/npm" "$t/x/bin/npx" "$t/x/bin/corepack" 2>/dev/null
        rm -rf "$nodedir" && mv "$t/x" "$nodedir"; rm -rf "$t"; done_node installed ",\"version\":\"$v\""
      fi
      rm -rf "$t"
    done
  done
  echo "AGY_MAX_PREP={\"node\":\"failed\"}"; exit 0
fi
google=0
if command -v curl >/dev/null 2>&1; then
  curl -s -o /dev/null -m 6 --noproxy '*' https://oauth2.googleapis.com/ && google=1
elif command -v wget >/dev/null 2>&1; then
  wget -q -T 6 --no-proxy -O /dev/null https://oauth2.googleapis.com/ 2>/dev/null; rc=$?; { [ $rc -eq 0 ] || [ $rc -eq 8 ]; } && google=1
else google=1; fi
if [ $google = 0 ]; then write_env 1; elif [ -x "$nodedir/bin/node" ]; then write_env 0; else rm -f "$envf"; fi
running=0; stale_count=0
for p in $(ls_pids); do running=$((running+1)); stale "$p" && stale_count=$((stale_count+1)); done
if [ -n "$ver" ]; then
  case "$(uname -s)-$(uname -m)" in Linux-x86_64) arch=x64 ;; Linux-aarch64|Linux-arm64) arch=arm64 ;; *) arch="" ;; esac
  has_server=0
  if [ -n "$arch" ]; then
    sb="$HOME/.antigravity-hub-server/bin/$ver-$arch/language_server"
    if [ -x "$sb" ] && [ "$(wc -c < "$sb")" -ge 64 ] && [ "$(dd if="$sb" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "7f454c46" ]; then has_server=1; fi
  fi
  has_node=0
  if (command -v node >/dev/null 2>&1 && node_ok node) || ([ -x "$nodedir/bin/node" ] && node_ok "$nodedir/bin/node"); then has_node=1; fi
  echo "AGY_MAX_PREP={\"google\":$google,\"running\":$running,\"stale\":$stale_count,\"arch\":\"$arch\",\"hasServer\":$has_server,\"hasNode\":$has_node}"
else
  echo "AGY_MAX_PREP={\"google\":$google,\"running\":$running,\"stale\":$stale_count}"
fi
`;

const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
// ssh's own lines when it never reached a shell: the host is off, unreachable, or the address is wrong ("open failed": the jump host could not reach it).
const UNREACHABLE = /^ssh: connect to host|^ssh: Could not resolve hostname|kex_exchange_identification|banner exchange|^Connection (closed|reset) by|^channel \d+: open failed|Connection timed out|Operation timed out|No route to host|Network is unreachable/i;
export function unreachableError(host, stderr) {
  const line = String(stderr || '').split('\n').map(item => item.trim()).find(item => UNREACHABLE.test(item));
  return line ? Object.assign(Error(`连不上 ${host}：服务器可能已关机、网络不通，或地址、端口有误。\n${line}`), { unreachable: true }) : null;
}
const execFileAsync = promisify(execFile);
const settingsDiffer = (remote, local) => Boolean(remote) && Object.entries(local)
  .some(([key, value]) => Object.hasOwn(remote, key) && JSON.stringify(remote[key]) !== JSON.stringify(value));

export function createRemoteMaxInstaller({
  signal, targetOf, configOf, installedBundle, latestBundle, compareVersions, execute = execFileAsync, env = process.env, egressPort = REMOTE_EGRESS_PORT, localPlugins = null,
  // Colab hosts pin no host key (the generated config sends known_hosts to /dev/null).
  hostKeyArgs = () => ['-o', 'StrictHostKeyChecking=yes'],
  sshMux = null,
  isMuxDisabled = () => false,
  retryDelayMs = 400
}) {
  const pending = new Map();
  const ssh = env.ANTIGRAVITY_SSH_BIN || (process.platform === 'win32' ? 'ssh.exe' : 'ssh');

  async function run(host, mode, pkg, payload = {}, script = null, { attempt = 0, noMux = false } = {}) {
    signal?.throwIfAborted();
    const { host: destination, port } = targetOf(host);
    const { configFile } = configOf(host);
    const muxArgs = sshMux ? sshMux.argsFor(host, { configFile, disabled: noMux || isMuxDisabled(host) }) : [];
    // Same ConnectTimeout as Antigravity's own ssh, so a slow host is never reported as off.
    const args = ['-T', '-o', 'BatchMode=yes', ...hostKeyArgs(host), '-o', 'ConnectTimeout=15',
      '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'PermitLocalCommand=no', '-o', 'RemoteCommand=none', '-o', 'ClearAllForwardings=yes',
      ...muxArgs,
      ...(port ? ['-p', port] : []), ...(configFile ? ['-F', configFile] : []), '--', destination];
    const command = 'n="$HOME/.gemini/antigravity/agy-max-node/bin/node"; [ -x "$n" ] || n=node; exec "$n" -e ' + quote('(' + remoteRuntime.toString() + ')(...process.argv.slice(1)).catch(e=>{console.error(String(e?.message||e));process.exitCode=1})')
      + ' ' + mode + ' ' + quote(pkg?.version || '') + ' ' + quote(Buffer.from(JSON.stringify(payload)).toString('base64'));
    const safeVersion = typeof payload.serverVersion === 'string' && /^\d+(?:\.\d+)+$/.test(payload.serverVersion) ? payload.serverVersion : '';
    const remoteCommand = script ? `sh -s -- ${Number(payload.port)} ${mode}${safeVersion ? ` ${safeVersion}` : ''}` : command;
    const timeout = mode === 'install' || mode === 'node' ? 900000 : mode === 'plugins' ? 300000 : mode === 'settings' || mode === 'restart' ? 60000 : script ? 30000 : 12000;
    const query = execute(ssh, [...args, remoteCommand], { signal, timeout, maxBuffer: 96 * 1024, windowsHide: true });
    if (query.child?.stdin) {
      query.child.stdin.on('error', () => {});
      query.child.stdin.end(script ?? pkg?.bytes);
    }
    let stdout;
    try { ({ stdout } = await query); }
    catch (error) {
      // 255 is ssh's own transport failure: recover once from a dead ControlMaster socket or a one-off gateway drop.
      if (error.code === 255 && attempt === 0 && !signal?.aborted) {
        const muxFailed = isMuxOnlyError(error.stderr);
        const transient = mode !== 'probe' && isTransientSshError(error.stderr);
        if (muxFailed || transient) {
          sshMux?.drop(host, { configFile });
          if (!muxFailed && retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, retryDelayMs));
          return run(host, mode, pkg, payload, script, { attempt: 1, noMux: muxFailed });
        }
      }
      // 255 is ssh's own failure; a remote command's exit code is passed through instead.
      if (error.code === 255) {
        const down = unreachableError(host, error.stderr);
        if (down) throw down;
      }
      const lines = String(error.stderr || '').trim().split('\n');
      const stderr = lines.find(line => /permission denied|host key|node: not found|安装失败|远端设置|插件设置|设置选项无效|插件暂时无法停止|checksum|校验/i.test(line));
      throw Object.assign(Error(stderr || (error.killed ? '等待远端 Antigravity Max 安装结果超时' : '无法通过 SSH 同步 Antigravity Max，请检查免交互登录及远端 Node.js 22.13+')),
        { detail: error.killed ? 'SSH 超时' : lines.at(-1) || '' });
    }
    const marker = script ? 'AGY_MAX_PREP=' : 'AGY_MAX_REMOTE=';
    const result = String(stdout).split('\n').find(line => line.startsWith(marker));
    if (!result) throw Error(script ? '无法在远端完成网络与 Node.js 检查' : '无法核对远端 Antigravity Max 的安装状态');
    return JSON.parse(result.slice(marker.length));
  }

  const prepare = (host, action = 'prepare', serverVersion = '') => run(host, action, null, { port: egressPort, ...(serverVersion ? { serverVersion } : {}) }, REMOTE_PREP_SCRIPT);
  const NODE_ERRORS = {
    unsupported: '远端系统不支持自动安装 Node.js（仅支持 Linux x64 / arm64），请手动安装 Node.js 22.13+',
    'no-curl': '远端缺少 curl，无法自动安装 Node.js 22.13+',
    failed: '远端下载 Node.js 22 失败，请检查服务器网络'
  };

  async function syncRemoteMax(host, { upgrade = false, settings = null } = {}) {
    const active = pending.get(host);
    if (active) {
      if (!upgrade) return active;
      await active.catch(() => {});
      return syncRemoteMax(host, { upgrade, settings });
    }
    const payload = settings ? { keys: Object.keys(settings) } : {};
    const ensureInstalled = async () => {
      const { node } = await prepare(host, 'node');
      if (NODE_ERRORS[node]) throw Error(NODE_ERRORS[node]);
      const current = await run(host, 'status', null, payload);
      if (!upgrade && current.version) return current;
      const local = installedBundle();
      let published = null;
      if (upgrade) {
        try { published = await latestBundle(local.version); }
        catch (error) {
          // If GitHub is slow/unreachable while this desktop already has a newer (or missing/disabled) copy, push local.
          const localCovers = !current.version || !current.enabled || compareVersions(local.version, current.version) > 0;
          if (!localCovers) throw error;
        }
      }
      const selected = published || local;
      if (current.version && compareVersions(current.version, selected.version) > 0) {
        if (current.enabled) return current;
        throw Error('远端已有更新版本的 Antigravity Max，请在远端启用该版本');
      }
      if (current.enabled && current.version === selected.version) return current;
      try { return await run(host, 'install', selected, payload); }
      catch (error) {
        const after = await run(host, 'status', null, payload).catch(() => null);
        if (after?.version === selected.version && after?.enabled) return after;
        throw error;
      }
    };
    const syncPlugins = async status => {
      if (status.pluginApi !== 2 || !status.plugins || typeof localPlugins !== 'function') return status;
      const missing = localPlugins().filter(plugin => plugin?.bytes && (!Object.hasOwn(status.plugins, plugin.id)
        || compareVersions(plugin.version, status.plugins[plugin.id]) > 0));
      if (!missing.length) return status;
      const bytes = gzipSync(JSON.stringify({ bundles: missing.map(({ id, version, bytes }) => ({
        id, version, data: Buffer.from(bytes).toString('base64')
      })) }));
      return run(host, 'plugins', { version: status.version, bytes }, payload);
    };
    const task = (async () => {
      const status = await syncPlugins(await ensureInstalled());
      if (!settings || !settingsDiffer(status.settings, settings)) return status;
      return run(host, 'settings', null, { ...payload, settings });
    })();
    pending.set(host, task);
    try { return await task; }
    finally { if (pending.get(host) === task) pending.delete(host); }
  }
  syncRemoteMax.prepare = prepare;
  syncRemoteMax.checkEgress = host => prepare(host, 'check_egress');
  syncRemoteMax.status = host => run(host, 'status');
  syncRemoteMax.probe = host => run(host, 'probe', null, { port: 0 }, SERVER_PROBE_SCRIPT);
  return syncRemoteMax;
}
