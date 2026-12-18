import { execFile as execFileProcess } from 'node:child_process';
import { lookup as dnsLookupDefault } from 'node:dns/promises';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { REMOTE_EGRESS_PORT } from './remote-egress.mjs';
import { unreachableError } from './remote-max.mjs';
import { isMuxOnlyError, isTransientSshError } from './ssh-mux.mjs';

const execFileAsync = promisify(execFileProcess);

// RFC 2544 benchmark range (198.18.0.0/15), universally used by Clash / Mihomo / Shadowrocket / Surge TUN Fake-IP.
export function isFakeIpAddress(ip) {
  const m = /^198\.(1[89])\.\d{1,3}\.\d{1,3}$/.exec(String(ip || '').trim());
  return Boolean(m);
}

// Suggests a clean proxy bypass rule for domestic compute platforms and custom domains.
export function suggestDirectRule(hostName) {
  const host = String(hostName || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host || isIP(host)) return '';
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return `DOMAIN-SUFFIX,${host},DIRECT`;
  const last2 = parts.slice(-2).join('.');
  const suffix = /^(com|net|org|edu|gov)\.[a-z]{2}$/.test(last2) && parts.length >= 3
    ? parts.slice(-3).join('.')
    : last2;
  return `DOMAIN-SUFFIX,${suffix},DIRECT`;
}

export function parseSshGConfig(stdout) {
  const out = { hostName: '', user: '', port: 22, proxyJump: '', proxyCommand: '' };
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const idx = raw.indexOf(' ');
    if (idx <= 0) continue;
    const key = raw.slice(0, idx).trim().toLowerCase();
    const val = raw.slice(idx + 1).trim();
    if (!val || val === 'none') continue;
    if (key === 'hostname' && !out.hostName) out.hostName = val;
    else if (key === 'user' && !out.user) out.user = val;
    else if (key === 'port') {
      const p = Number(val);
      if (Number.isInteger(p) && p >= 1 && p <= 65535) out.port = p;
    } else if (key === 'proxyjump' && !out.proxyJump) out.proxyJump = val;
    else if (key === 'proxycommand' && !out.proxyCommand) out.proxyCommand = val;
  }
  return out;
}

// Strictly read-only remote health check run in a single SSH round-trip.
// Args: <egressPort> [localServerVersion]
export const REMOTE_DIAGNOSE_SCRIPT = String.raw`set -u
port=$1; ver=${'${'}2:-}
dir="$HOME/.gemini/antigravity"
envf="$dir/agy-max-remote-env.sh"
nodedir="$dir/agy-max-node"
proxy="http://127.0.0.1:$port"
listening() { awk -v p="$(printf '%04X' "$1" 2>/dev/null)" '$2 ~ ":"p"$" && $4 == "0A"' /proc/net/tcp /proc/net/tcp6 2>/dev/null | grep -q .; }
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=13?0:1)' 2>/dev/null; }
case "$(uname -s)-$(uname -m)" in Linux-x86_64) arch=x64 ;; Linux-aarch64|Linux-arm64) arch=arm64 ;; *) arch="" ;; esac
os_name=$(. /etc/os-release 2>/dev/null && printf %s "${'${'}PRETTY_NAME:-Linux}" || uname -s)
disk_home=$(df -Pm "$HOME" 2>/dev/null | awk 'NR==2{print $4}')
disk_root=$(df -Pm / 2>/dev/null | awk 'NR==2{print $4}')
has_rsync=0; command -v rsync >/dev/null 2>&1 && has_rsync=1
has_gzip=0; command -v gzip >/dev/null 2>&1 && has_gzip=1
needs_proxy=0; grep -q https_proxy "$envf" 2>/dev/null && needs_proxy=1
tunnel_listen=0; listening "$port" && tunnel_listen=1
direct_google=0; tunnel_google=0; tunnel_http=""
if command -v curl >/dev/null 2>&1; then
  curl -s -o /dev/null -m 4 --noproxy '*' https://oauth2.googleapis.com/ && direct_google=1
  if [ $tunnel_listen = 1 ]; then
    tunnel_http=$(curl -s -o /dev/null -m 5 -x "$proxy" -w '%{http_code}' https://oauth2.googleapis.com/ 2>/dev/null || true)
    case "$tunnel_http" in [1-5][0-9][0-9]) tunnel_google=1 ;; *) tunnel_http="" ;; esac
  fi
elif command -v wget >/dev/null 2>&1; then
  wget -q -T 4 --no-proxy -O /dev/null https://oauth2.googleapis.com/ 2>/dev/null; rc=$?; { [ $rc -eq 0 ] || [ $rc -eq 8 ]; } && direct_google=1
  if [ $tunnel_listen = 1 ]; then
    https_proxy=$proxy wget -q -T 5 -O /dev/null https://oauth2.googleapis.com/ 2>/dev/null; rc=$?; { [ $rc -eq 0 ] || [ $rc -eq 8 ]; } && tunnel_google=1
  fi
fi
srv_installed=0
if [ -n "$ver" ] && [ -n "$arch" ]; then
  sb="$HOME/.antigravity-hub-server/bin/$ver-$arch/language_server"
  if [ -f "$sb" ] && [ "$(dd if="$sb" bs=4 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "7f454c46" ]; then srv_installed=1; fi
fi
srv_running=""
srv_has_proxy=0
srv_cred_import=0
for p in $(ps -eo pid=,args= 2>/dev/null | awk '/[.]antigravity-hub-server\/bin\/[^ ]*\/language_server/ {print $1}'); do
  v=$(ps -p "$p" -o args= 2>/dev/null | sed -n 's/.*--override_ide_version \([0-9][0-9.]*\).*/\1/p' | head -1)
  [ -n "$v" ] && srv_running="$v"
  tr '\0' '\n' < "/proc/$p/environ" 2>/dev/null | grep -qi '^https_proxy=' && srv_has_proxy=1
  tr '\0' '\n' < "/proc/$p/environ" 2>/dev/null | grep -q '^ANTIGRAVITY_ENABLE_CREDENTIAL_IMPORT=1$' && srv_cred_import=1
done
node_kind="missing"; node_ver=""
if command -v node >/dev/null 2>&1 && node_ok node; then
  node_kind="system"; node_ver=$(node -v 2>/dev/null || true)
elif [ -x "$nodedir/bin/node" ] && node_ok "$nodedir/bin/node"; then
  node_kind="private"; node_ver=$("$nodedir/bin/node" -v 2>/dev/null || true)
elif command -v node >/dev/null 2>&1; then
  node_kind="old"; node_ver=$(node -v 2>/dev/null || true)
fi
max_ver=""
max_manifest="$HOME/.gemini/config/plugins/agy-max/plugin.json"
if [ -f "$max_manifest" ]; then
  max_ver=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$max_manifest" | head -1)
fi
printf 'AGY_DIAG_BEGIN\n'
printf 'arch=%s\n' "$arch"
printf 'os=%s\n' "$os_name"
printf 'disk_home=%s\n' "${'${'}disk_home:-}"
printf 'disk_root=%s\n' "${'${'}disk_root:-}"
printf 'has_rsync=%s\n' "$has_rsync"
printf 'has_gzip=%s\n' "$has_gzip"
printf 'needs_proxy=%s\n' "$needs_proxy"
printf 'tunnel_listen=%s\n' "$tunnel_listen"
printf 'direct_google=%s\n' "$direct_google"
printf 'tunnel_google=%s\n' "$tunnel_google"
printf 'tunnel_http=%s\n' "$tunnel_http"
printf 'srv_installed=%s\n' "$srv_installed"
printf 'srv_running=%s\n' "$srv_running"
printf 'srv_has_proxy=%s\n' "$srv_has_proxy"
printf 'srv_cred_import=%s\n' "$srv_cred_import"
printf 'node_kind=%s\n' "$node_kind"
printf 'node_ver=%s\n' "$node_ver"
printf 'max_ver=%s\n' "$max_ver"
printf 'AGY_DIAG_END\n'
`;

export function parseDiagnoseOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  const start = lines.indexOf('AGY_DIAG_BEGIN');
  if (start < 0) return null;
  const map = {};
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] === 'AGY_DIAG_END') break;
    const eq = lines[i].indexOf('=');
    if (eq > 0) map[lines[i].slice(0, eq)] = lines[i].slice(eq + 1);
  }
  const num = k => (map[k] !== '' && map[k] !== undefined && Number.isFinite(Number(map[k])) ? Number(map[k]) : null);
  return {
    arch: map.arch || '',
    os: map.os || 'Linux',
    diskHomeMb: num('disk_home'),
    diskRootMb: num('disk_root'),
    hasRsync: map.has_rsync === '1',
    hasGzip: map.has_gzip === '1',
    needsProxy: map.needs_proxy === '1',
    tunnelListening: map.tunnel_listen === '1',
    directGoogle: map.direct_google === '1',
    tunnelGoogle: map.tunnel_google === '1',
    tunnelHttp: map.tunnel_http || '',
    serverInstalled: map.srv_installed === '1',
    serverRunning: map.srv_running || '',
    serverHasProxy: map.srv_has_proxy === '1',
    serverCredImport: map.srv_cred_import === '1',
    nodeKind: map.node_kind || 'missing',
    nodeVersion: map.node_ver || '',
    maxVersion: map.max_ver || ''
  };
}

const fmtDisk = mb => (mb == null ? '未知' : mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`);

export function createServerDiagnoser({
  signal,
  targetOf,
  configOf,
  sshMux = null,
  isMuxDisabled = () => false,
  localVersion = () => '',
  egressPort = REMOTE_EGRESS_PORT,
  tunnelStateOf = () => 'off',
  execute = execFileAsync,
  dnsLookup = (host) => dnsLookupDefault(host, { all: true }),
  env = process.env,
  platform = process.platform,
  hostProvider = null
} = {}) {
  const ssh = env.ANTIGRAVITY_SSH_BIN || (platform === 'win32' ? 'ssh.exe' : 'ssh');

  async function resolveSshTarget(host) {
    signal?.throwIfAborted();
    const { host: destination, port } = targetOf(host);
    const { configFile } = configOf(host);
    const args = ['-G', ...(port ? ['-p', String(port)] : []), ...(configFile ? ['-F', configFile] : []), '--', destination];
    let parsed = { hostName: destination, user: '', port: Number(port) || 22, proxyJump: '', proxyCommand: '' };
    try {
      const { stdout } = await execute(ssh, args, { signal, timeout: 4000, maxBuffer: 64 * 1024, windowsHide: true });
      parsed = { ...parsed, ...parseSshGConfig(stdout) };
    } catch {}
    signal?.throwIfAborted();
    const hostName = parsed.hostName || destination;
    let resolvedIps = [];
    if (isIP(hostName)) {
      resolvedIps = [hostName];
    } else if (hostName && !parsed.proxyCommand) {
      try {
        const list = await dnsLookup(hostName);
        resolvedIps = [...new Set((Array.isArray(list) ? list : [list]).map(item => (typeof item === 'string' ? item : item?.address)).filter(Boolean))];
      } catch {}
    }
    const fakeIps = resolvedIps.filter(isFakeIpAddress);
    return {
      ...parsed,
      hostName,
      resolvedIps,
      fakeIps,
      isFakeIp: fakeIps.length > 0,
      directRule: fakeIps.length > 0 ? suggestDirectRule(hostName) : ''
    };
  }

  async function runRemoteScript(host, { attempt = 0, noMux = false } = {}) {
    signal?.throwIfAborted();
    const { host: destination, port } = targetOf(host);
    const { configFile } = configOf(host);
    const muxArgs = sshMux ? sshMux.argsFor(host, { configFile, disabled: noMux || isMuxDisabled(host) }) : [];
    const args = [
      '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=10',
      '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'PermitLocalCommand=no', '-o', 'RemoteCommand=none', '-o', 'ClearAllForwardings=yes',
      ...muxArgs,
      ...(port ? ['-p', String(port)] : []), ...(configFile ? ['-F', configFile] : []),
      '--', destination
    ];
    const ver = localVersion();
    const safeVer = /^\d+(?:\.\d+)+$/.test(ver) ? ver : '';
    const cmd = `sh -s -- ${Number(egressPort)}${safeVer ? ` ${safeVer}` : ''}`;
    const started = Date.now();
    const query = execute(ssh, [...args, cmd], { signal, timeout: 18000, maxBuffer: 64 * 1024, windowsHide: true });
    if (query.child?.stdin) {
      query.child.stdin.on('error', () => {});
      query.child.stdin.end(REMOTE_DIAGNOSE_SCRIPT);
    }
    try {
      const { stdout } = await query;
      return { ok: true, latencyMs: Date.now() - started, retried: attempt > 0, data: parseDiagnoseOutput(stdout) };
    } catch (error) {
      signal?.throwIfAborted();
      if (error.code === 255 && attempt === 0) {
        const muxFailed = isMuxOnlyError(error.stderr);
        const transient = isTransientSshError(error.stderr);
        if (muxFailed || transient) {
          sshMux?.drop(host, { configFile });
          if (!muxFailed) await new Promise(resolve => setTimeout(resolve, 400));
          return runRemoteScript(host, { attempt: 1, noMux: muxFailed });
        }
      }
      return { ok: false, latencyMs: Date.now() - started, error };
    }
  }

  async function diagnose(host) {
    const provider = typeof hostProvider === 'function' ? hostProvider() : hostProvider;
    if (provider?.isHost?.(host) && typeof provider.diagnose === 'function') {
      return provider.diagnose(host, { runRemoteScript });
    }
    const startedAt = Date.now();
    const expectedVer = localVersion();
    const target = await resolveSshTarget(host);
    const remote = await runRemoteScript(host);
    signal?.throwIfAborted();
    const items = [];
    const actions = [];

    // 1. SSH connectivity
    if (remote.ok && remote.data) {
      const unstable = remote.retried;
      items.push({
        id: 'ssh',
        label: 'SSH 连通性',
        status: unstable || remote.latencyMs > 4000 ? 'warn' : 'ok',
        value: unstable
          ? `存在闪断（重试后通畅，${remote.latencyMs} ms）`
          : `通畅（${remote.latencyMs} ms）`,
        detail: `${target.user ? `${target.user}@` : ''}${target.hostName}:${target.port}，系统 ${remote.data.os}${remote.data.arch ? ` (${remote.data.arch})` : ''}`,
        fix: unstable
          ? (target.isFakeIp
            ? `首次握手出现断流，极可能是代理 Fake-IP（${target.fakeIps[0]}）导致，按下方规则加直连即可根治。`
            : '首次 SSH 握手出现闪断，重试后恢复；如频繁出现建议检查网络稳定性或跳板机。')
          : remote.latencyMs > 4000 ? 'SSH 握手偏慢，建议在代理软件里对服务器域名走直连，或检查网络波动。' : ''
      });
    } else {
      const stderr = String(remote.error?.stderr || remote.error?.message || '').trim();
      const down = unreachableError(host, stderr);
      let value = '连接失败';
      let fix = '检查服务器是否开机、端口是否放行，或在终端运行 ssh 测试。';
      if (/permission denied/i.test(stderr)) {
        value = '密钥或密码被拒';
        fix = '检查 ~/.ssh/config 的私钥配置，或在「新增服务器」里重新配置免密登录。';
      } else if (/host key/i.test(stderr)) {
        value = '主机指纹变更';
        fix = '服务器可能重装或换了卡：在终端执行 ssh-keygen -R 清除旧指纹后再连接。';
      } else if (target.isFakeIp && /Connection (closed|reset)|timed out/i.test(stderr)) {
        value = '连接中断（疑似代理 Fake-IP 劫持）';
        fix = `你的代理软件把 ${target.hostName} 解析成了虚拟 IP（${target.fakeIps[0]}），导致 SSH 断流。把下方直连规则加进代理分流后即可恢复。`;
      } else if (down) {
        value = '连不上服务器（可能关机或断网）';
      }
      items.push({
        id: 'ssh',
        label: 'SSH 连通性',
        status: 'error',
        value,
        detail: stderr.split('\n').at(-1) || 'SSH 无响应',
        fix
      });
      actions.push('recover');
    }

    // 2. Local Proxy / Fake-IP check (always runs even if SSH failed!)
    if (target.isFakeIp) {
      items.push({
        id: 'fakeip',
        label: '本机代理 / Fake-IP 检查',
        status: 'warn',
        value: `命中虚拟 IP（${target.fakeIps[0]}）`,
        detail: `域名 ${target.hostName} 被本机 TUN / 代理软件劫持到 198.18.x.x 段，国内算力平台（如 SeetaCloud / AutoDL）走虚拟代理极易偶发 Connection closed 或假死。`,
        fix: target.directRule
          ? `在代理软件的分流规则中添加直连规则：${target.directRule}`
          : `在代理软件中把 ${target.hostName} 加入 DIRECT 直连白名单。`,
        copyText: target.directRule || target.hostName
      });
    } else if (target.proxyCommand) {
      items.push({
        id: 'fakeip',
        label: '本机代理 / 跳板配置',
        status: 'ok',
        value: '使用自定义 ProxyCommand',
        detail: target.proxyCommand.slice(0, 120),
        fix: ''
      });
    } else {
      items.push({
        id: 'fakeip',
        label: '本机代理 / Fake-IP 检查',
        status: 'ok',
        value: target.resolvedIps.length ? `正常（${target.resolvedIps[0]}）` : '未检测到虚拟代理劫持',
        detail: target.proxyJump ? `通过跳板机 ${target.proxyJump} 连接` : `目标 ${target.hostName} 未落入 198.18.0.0/15 Fake-IP 网段`,
        fix: ''
      });
    }

    if (remote.ok && remote.data) {
      const d = remote.data;

      // 3. Remote disk space
      const minDisk = [d.diskHomeMb, d.diskRootMb].filter(v => v != null).reduce((a, b) => Math.min(a, b), Infinity);
      const diskStatus = !Number.isFinite(minDisk) ? 'warn' : minDisk < 600 ? 'error' : minDisk < 1536 ? 'warn' : 'ok';
      items.push({
        id: 'disk',
        label: '远端磁盘空间',
        status: diskStatus,
        value: `$HOME 余 ${fmtDisk(d.diskHomeMb)}${d.diskRootMb != null && d.diskRootMb !== d.diskHomeMb ? ` / 根分区余 ${fmtDisk(d.diskRootMb)}` : ''}`,
        detail: diskStatus === 'ok'
          ? '空间充足，可以顺畅安装 Antigravity 服务端（约 256 MB）与私有 Node 22（约 100 MB）。'
          : '剩余空间偏紧，安装 256 MB 服务端或升级时容易写盘失败。',
        fix: diskStatus === 'ok' ? '' : '清理旧的 ~/.antigravity-hub-server/bin 历史版本、conda/pip 缓存或大日志文件后重试。'
      });

      // 4. Google access & 37845 egress tunnel
      const localTunnelState = tunnelStateOf(host);
      if (d.directGoogle) {
        items.push({
          id: 'egress',
          label: 'Google 访问与 37845 隧道',
          status: 'ok',
          value: '服务器可直接连 Google',
          detail: '远端能够直连 oauth2.googleapis.com，无需依赖本机 37845 反向代理隧道。',
          fix: ''
        });
      } else if (d.tunnelListening && d.tunnelGoogle) {
        items.push({
          id: 'egress',
          label: 'Google 访问与 37845 隧道',
          status: d.serverRunning && !d.serverHasProxy ? 'warn' : 'ok',
          value: `37845 隧道通畅（Google HTTP ${d.tunnelHttp || 'OK'}）`,
          detail: d.serverRunning && !d.serverHasProxy
            ? '37845 隧道已通，但当前运行中的 Antigravity 服务进程没有带上代理环境变量。'
            : '远端无法直连 Google，已通过本机 37845 反代隧道稳定连通 oauth2.googleapis.com。',
          fix: d.serverRunning && !d.serverHasProxy ? '在侧栏重新连接或重启远端服务，让进程重新加载代理环境。' : ''
        });
      } else if (d.tunnelListening && !d.tunnelGoogle) {
        items.push({
          id: 'egress',
          label: 'Google 访问与 37845 隧道',
          status: 'error',
          value: '37845 端口已开，但连不通 Google',
          detail: '远端 127.0.0.1:37845 处于监听状态，但经它访问 oauth2.googleapis.com 超时或失败（可能是旧僵尸隧道或本机代理断了）。',
          fix: '先确认本机能打开 Google，然后点下方「重建 37845 隧道」一键刷新隧道。'
        });
        actions.push('repairTunnel');
      } else {
        items.push({
          id: 'egress',
          label: 'Google 访问与 37845 隧道',
          status: 'warn',
          value: localTunnelState === 'reconnecting' ? '37845 隧道重连中' : '远端不能直连 Google，且 37845 隧道未启动',
          detail: '这台服务器无法直连 Google；如果未拉起 37845 反代隧道，远端登录 Google 或调模型会卡住。',
          fix: '点击下方「重建 37845 隧道」立即打通，或点击服务器行发起连接时会自动拉起。'
        });
        actions.push('repairTunnel');
      }

      // 5. Antigravity server binary & delta upgrade readiness
      const verMatch = expectedVer && (d.serverRunning === expectedVer || d.serverInstalled);
      const serverStatus = !d.arch ? 'error' : verMatch ? 'ok' : 'warn';
      const rsyncNote = d.hasRsync ? '支持 rsync 增量升级' : '未装 rsync（升级走 gzip 整包）';
      const credNote = d.serverCredImport ? '，服务端已开启原生凭证导入标志' : '';
      items.push({
        id: 'server',
        label: 'Antigravity 服务端',
        status: serverStatus,
        value: !d.arch
          ? '不支持的架构（仅支持 Linux x64 / arm64）'
          : d.serverRunning
            ? `运行中 ${d.serverRunning}${expectedVer && d.serverRunning !== expectedVer ? `（本机 ${expectedVer}）` : '（与本机一致）'}`
            : d.serverInstalled
              ? `已就绪 ${expectedVer}（未启动）`
              : `未安装 ${expectedVer || '当前版本'}`,
        detail: `${rsyncNote}${credNote}`,
        fix: !d.arch
          ? 'Antigravity 远端服务仅支持 64 位 Linux（x86_64 / arm64）。'
          : !verMatch
            ? '点击连接时会自动从本机缓存预推送（已有旧版时自动走 rsync 增量）。'
            : ''
      });

      // 6. Node.js 22 & Antigravity Max plugin
      const nodeOk = d.nodeKind === 'system' || d.nodeKind === 'private';
      items.push({
        id: 'node',
        label: 'Node.js 22 与 Max 插件',
        status: nodeOk && d.maxVersion ? 'ok' : 'warn',
        value: nodeOk
          ? `Node ${d.nodeVersion}（${d.nodeKind === 'private' ? '私有精简版' : '系统自带'}） / Max ${d.maxVersion || '未安装'}`
          : `${d.nodeKind === 'old' ? `系统 Node 过旧（${d.nodeVersion}）` : '未安装 Node 22'} / Max ${d.maxVersion || '未安装'}`,
        detail: nodeOk
          ? '远端 Node.js 满足 22.13+ 要求，Antigravity Max 侧栏和工具可直接使用。'
          : '首次连接时会自动从本机缓存推送约 30 MB 裁剪版单文件 Node 22，无需远端现下。',
        fix: nodeOk ? '' : '下次点连接会自动补齐私有 Node 22，实现开窗即满血。'
      });
    }

    const hasError = items.some(i => i.status === 'error');
    const warnCount = items.filter(i => i.status === 'warn').length;
    const errCount = items.filter(i => i.status === 'error').length;
    const overall = hasError ? 'error' : warnCount > 0 ? 'warn' : 'healthy';
    const summary = overall === 'healthy'
      ? '各项指标健康，可直接流畅连接使用'
      : hasError
        ? `发现 ${errCount} 项阻塞问题${warnCount ? `、${warnCount} 项隐患` : ''}，按下方建议处理即可`
        : `可正常连接，但发现 ${warnCount} 项建议优化的隐患`;

    return {
      ok: true,
      host,
      checkedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      overall,
      summary,
      target,
      items,
      actions: [...new Set(actions)]
    };
  }

  return { diagnose, resolveSshTarget };
}
