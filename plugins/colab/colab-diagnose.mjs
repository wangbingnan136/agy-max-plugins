import { execFile as execFileProcess } from 'node:child_process';
import { lookup as dnsLookupDefault } from 'node:dns/promises';
import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isFakeIp } from './colab-net.mjs';
import { COLAB_LINK_PREFIX } from './colab.mjs';
import { assertLocalPortFree, probeLocalPortListening } from './colab-gateway.mjs';

const execFileAsync = promisify(execFileProcess);
const fmtDisk = mb => (mb == null ? '未知' : mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`);

function readTailSafe(file, maxBytes = 16384) {
  if (!file || !existsSync(file)) return '';
  let fd;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, maxBytes);
    if (!len) return '';
    const buf = Buffer.allocUnsafe(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
  }
}

// Extracts only safe, non-secret summaries (HTTP status / [colab] lines) from local Colab logs.
export function readRecentColabFailure({ home, sshLogPath }) {
  const sshLog = readTailSafe(sshLogPath, 8192);
  const sshLine = sshLog.split(/\r?\n/).map(l => l.trim())
    .filter(l => l && !/is not running$/.test(l) && (/^\[colab\]/.test(l) || /(?:Error|Exception):/.test(l)))
    .at(-1) || '';
  const cliLog = home ? readTailSafe(join(home, '.config', 'colab-cli', 'colab.log'), 24576) : '';
  let assignLine = '';
  for (const line of cliLog.split(/\r?\n/)) {
    const m = line.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}).*"POST \/tun\/m\/assign\?([^"]+)" (\d{3})/);
    if (m && m[3] !== '200') {
      const acc = m[2].match(/accelerator=([^&]+)/)?.[1] || 'CPU';
      const shp = /shape=hm/.test(m[2]) ? '高内存' : '标准内存';
      assignLine = `${m[1]} 申请 ${acc}（${shp}）返回 HTTP ${m[3]}`;
    }
  }
  return { sshLine, assignLine };
}

export function createColabDiagnoser({
  colab,
  colabNet = null,
  home = homedir(),
  dnsLookup = host => dnsLookupDefault(host, { all: true }),
  execute = execFileAsync,
  env = process.env,
  checkPortFree = port => assertLocalPortFree(port),
  probeGatewayPort = port => probeLocalPortListening(port)
} = {}) {
  const ssh = env.ANTIGRAVITY_SSH_BIN || 'ssh';

  async function probeRunningSsh(host) {
    const configFile = colab.configFor(host);
    const started = Date.now();
    try {
      const cmd = 'os=$(. /etc/os-release 2>/dev/null && printf %s "${PRETTY_NAME:-Linux}" || uname -s); disk=$(df -Pm "$HOME" 2>/dev/null | awk "NR==2{print \\$4}"); printf "os=%s\\ndisk=%s\\n" "$os" "$disk"';
      const { stdout } = await execute(ssh, [
        '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=10',
        ...(configFile ? ['-F', configFile] : []), '--', `${COLAB_LINK_PREFIX}${host}`, cmd
      ], { timeout: 15000, windowsHide: true });
      const map = Object.fromEntries(String(stdout || '').split(/\r?\n/).filter(l => l.includes('=')).map(l => {
        const idx = l.indexOf('=');
        return [l.slice(0, idx), l.slice(idx + 1)];
      }));
      const diskHomeMb = map.disk && Number.isFinite(Number(map.disk)) ? Number(map.disk) : null;
      return { ok: true, latencyMs: Date.now() - started, data: { os: map.os || 'Linux', arch: '', diskHomeMb } };
    } catch (error) {
      return { ok: false, latencyMs: Date.now() - started, error };
    }
  }

  // Strictly read-only diagnostic for a Colab host; never allocates a paid runtime.
  async function diagnose(host, { runRemoteScript = null } = {}) {
    const startedAt = Date.now();
    const items = [];
    const actions = [];
    const runtime = (colab.describe?.() || []).find(item => item.alias === host) || { alias: host, gpu: '', running: false };

    // 1. CLI & Google sign-in / balance (read-only).
    let cliOk = false, reportedCount = null;
    try {
      const st = await colab.status({ includeEmail: true });
      if (st?.supported === false) {
        items.push({ id: 'colab-auth', label: 'Colab 算力账号与工具', status: 'error', value: '当前系统不支持 Colab', detail: 'Colab 网关目前仅在 macOS 完成验证。', fix: '' });
      } else if (!st?.installed) {
        items.push({ id: 'colab-auth', label: 'Colab 算力账号与工具', status: 'error', value: '未安装 google-colab-cli', detail: '找不到 colab 命令行工具。', fix: '在 Colab 控制台点一键安装，或在终端运行 uv tool install google-colab-cli。' });
      } else if (!st?.signedIn) {
        items.push({ id: 'colab-auth', label: 'Colab 算力账号与工具', status: 'error', value: 'Google 登录已失效', detail: 'colab CLI 需要重新授权才能查询额度或开机。', fix: '打开「Colab GPU」或编辑主机重新完成 Google 登录。' });
      } else {
        cliOk = true;
        reportedCount = Number.isInteger(st.assignments) ? st.assignments : null;
        const low = Number(st.balance) < 20;
        items.push({
          id: 'colab-auth',
          label: 'Colab 算力账号与工具',
          status: low ? 'warn' : 'ok',
          value: `已登录（余 ${Math.max(0, Math.round(st.balance))} CU，运行中 ${st.assignments || 0} 台）`,
          detail: `${st.email ? `算力账号：${st.email}；` : ''}当前消耗 ${Number(st.ratePerHour || 0).toFixed(2)} CU/小时`,
          fix: low ? '剩余计算单元偏低，可能无法申请高配 GPU（A100/H100），建议改选 T4 或补充额度。' : ''
        });
      }
    } catch (error) {
      items.push({
        id: 'colab-auth',
        label: 'Colab 算力账号与工具',
        status: 'error',
        value: '无法连接 Colab API',
        detail: String(error?.message || error).split('\n')[0],
        fix: '检查本机网络与代理能否访问 colab.research.google.com，再重新体检。'
      });
    }

    // 2. Cloud runtime & allocation lock check (read-only).
    let activeSessions = null;
    if (cliOk) activeSessions = await colab.syncSessions({ readOnly: true }).catch(() => null);
    if (reportedCount != null && activeSessions?.length !== reportedCount) activeSessions = null;
    const refreshed = (colab.describe?.() || []).find(item => item.alias === host) || runtime;
    const pending = refreshed.allocationPending || null;
    if (pending) {
      const unexpected = Array.isArray(activeSessions)
        ? activeSessions.filter(row => row.name === '?' || !(pending.endpoints || []).includes(row.endpoint))
        : null;
      const ageSec = Math.max(0, Math.round((Date.now() - (pending.at || 0)) / 1000));
      if (unexpected && unexpected.length === 0) {
        items.push({
          id: 'colab-lock',
          label: '开机防重锁状态',
          status: 'warn',
          value: ageSec >= 300
            ? `残留旧锁（${Math.floor(ageSec / 60)} 分钟前），云端确认 0 台新增机器`
            : `已锁定（${Math.floor(ageSec / 60)} 分 ${ageSec % 60} 秒前），但云端确认 0 台新增机器`,
          detail: pending.reason ? `上次失败原因：${pending.reason}` : '核对云端会话后未发现新增计费机器，可以安全解除锁定。',
          fix: '点击下方「核对并解除开机锁」即可立刻恢复重试，不用干等 5 分钟。'
        });
        actions.push('clearColabLock');
      } else if (unexpected && unexpected.length > 0) {
        items.push({
          id: 'colab-lock',
          label: '开机防重锁状态',
          status: 'error',
          value: `云端发现 ${unexpected.length} 台未识别机器`,
          detail: `端点：${unexpected.map(r => r.endpoint).join(', ')}`,
          fix: '请打开 Colab「管理会话」确认是否在计费并手动释放，避免重复扣费。'
        });
      } else {
        items.push({
          id: 'colab-lock',
          label: '开机防重锁状态',
          status: 'warn',
          value: '上次开机结果未确认，且暂时无法核对云端会话',
          detail: pending.reason ? `上次失败原因：${pending.reason}` : '请先恢复网络连通性后再核对。',
          fix: '先排查网络，再点「重新体检」或去 Colab 网页确认。'
        });
      }
    } else {
      const count = Array.isArray(activeSessions) ? activeSessions.length : null;
      const confirmed = activeSessions && !activeSessions.some(row => row.name === '?')
        && Boolean(activeSessions.some(row => row.name === host)) === Boolean(refreshed.running)
        && !refreshed.uncertain;
      items.push({
        id: 'colab-runtime',
        label: '云端运行时状态',
        status: confirmed ? 'ok' : 'warn',
        value: !confirmed ? '状态未确认，可能仍在计费' : refreshed.running ? `运行中（${refreshed.activeGpu || refreshed.gpu}）` : '云端未发现此运行时',
        detail: count !== null ? `当前账号云端共 ${count} 台运行中机器；固定入口：127.0.0.1:${refreshed.localPort || '-'}` : `固定入口：127.0.0.1:${refreshed.localPort || '-'}`,
        fix: confirmed ? '' : '请核对当前算力账号及 Colab 管理会话。'
      });
    }

    // 3. Host configuration & recent failure clue.
    const recent = readRecentColabFailure({ home, sshLogPath: colab.logPath });
    const lastErr = colab.lastError?.(host);
    const highMemA100 = (refreshed.gpu === 'A100' || refreshed.gpu === 'H100') && refreshed.highMem;
    items.push({
      id: 'colab-config',
      label: '机器规格与最近报错',
      status: highMemA100 ? 'warn' : (lastErr || recent.assignLine ? 'warn' : 'ok'),
      value: `${refreshed.gpu || '未设置'} / ${refreshed.highMem ? '大内存（High-RAM）' : '标准内存'}`,
      detail: [
        lastErr?.message ? `最近报错：${lastErr.message.split('\n')[0]}` : '',
        recent.assignLine ? `CLI 日志：${recent.assignLine}` : '',
        recent.sshLine ? `SSH 日志：${recent.sshLine}` : ''
      ].filter(Boolean).join(' ｜ ') || '近期无失败记录',
      fix: highMemA100
        ? 'A100/H100 + 大内存经常被 Google 返回 HTTP 503（无货）。开机弹窗里取消勾选「大内存机器」，或在「编辑」里关闭大内存或换选 L4 / T4。'
        : ''
    });

    // 3b. Fixed SSH gateway port check (read-only).
    const port = refreshed.gateway?.port || refreshed.localPort;
    if (port) {
      if (refreshed.running && refreshed.gateway?.connected) {
        const listening = await probeGatewayPort(port).catch(() => false);
        items.push({
          id: 'colab-gateway',
          label: '本机 SSH 网关端口',
          status: listening ? 'ok' : 'error',
          value: listening ? `127.0.0.1:${port} 正在转发` : `127.0.0.1:${port} 未监听`,
          detail: `可供 Antigravity、Codex、DioCode 或终端直接执行 ssh -p ${port} root@127.0.0.1（已记住 ${refreshed.savedKeyCount || 0} 把免密公钥）`,
          fix: listening ? '' : '点卡片上的「重置密码」或刷新页面重新接通本地转发端口。'
        });
      } else if (refreshed.running) {
        items.push({
          id: 'colab-gateway', label: '本机 SSH 网关端口', status: 'warn',
          value: `127.0.0.1:${port} 未接通`, detail: '本地转发已断开，云端机器可能仍在计费。',
          fix: '在主机卡片上重新接通网关，或确认任务完成后释放机器。'
        });
      } else {
        let portErr = '';
        try { await checkPortFree(port); } catch (e) { portErr = e?.message || String(e); }
        items.push({
          id: 'colab-gateway',
          label: '本机 SSH 网关端口',
          status: portErr ? 'error' : 'ok',
          value: portErr ? `127.0.0.1:${port} 已被占用` : `127.0.0.1:${port} 空闲可用`,
          detail: portErr || `开机后将在此固定端口暴露标准 SSH 入口（已记住 ${refreshed.savedKeyCount || 0} 把免密公钥）`,
          fix: portErr ? '请关闭占用该端口的程序，或在「编辑」中更换固定端口。' : ''
        });
      }
    }

    // 3c. Optional Google Drive mount check.
    const driveInfo = colab.driveInfo ? await colab.driveInfo({ probeQuota: false }).catch(() => null) : null;
    if (refreshed.driveMode === 'none') {
      items.push({
        id: 'colab-drive',
        label: 'Google Drive 存储（可选）',
        status: 'ok',
        value: '未启用（纯临时盘模式）',
        detail: '开机直接暴露 SSH，不弹 Drive 授权页；运行中如需要存大文件，可在卡片上随时点「挂载 Drive」。',
        fix: ''
      });
    } else if (refreshed.driveMode === 'rclone' && refreshed.rcloneRemote) {
      const matched = (driveInfo?.remotes || []).find(r => r.name === refreshed.rcloneRemote);
      const ready = Boolean(matched?.ready);
      items.push({
        id: 'colab-drive',
        label: 'Google Drive 存储（独立账号）',
        status: ready ? 'ok' : 'error',
        value: ready ? `rclone: ${refreshed.rcloneRemote}（已就绪，免浏览器授权）` : `rclone: ${refreshed.rcloneRemote}（配置异常）`,
        detail: `工作目录：/content/drive/MyDrive/${refreshed.driveFolder || `agy-max/${host}`}`,
        fix: ready ? '' : (!driveInfo?.installed
          ? '本机未找到 rclone，请先安装 rclone 或在「编辑」里改用官方挂载 / 关闭 Drive。'
          : !matched
            ? `本机 rclone 中找不到名为 ${refreshed.rcloneRemote} 的 Google Drive remote，请在「编辑」里重新选择。`
            : !matched.customOauth
              ? '该 rclone remote 未使用自有 OAuth 客户端，请在 rclone 中配置自有 client_id / client_secret。'
              : '该 rclone remote 尚未完成 Google 授权，请运行 rclone config reconnect 刷新授权。')
      });
    } else {
      const readyRemotes = (driveInfo?.remotes || []).filter(r => r.ready);
      items.push({
        id: 'colab-drive',
        label: 'Google Drive 存储',
        status: 'ok',
        value: '官方挂载（跟随 Colab 算力账号）',
        detail: `工作目录：/content/drive/MyDrive/${refreshed.driveFolder || `agy-max/${host}`}${readyRemotes.length ? `；本机已检测到独立 Drive remote：${readyRemotes.map(r => r.name).join(', ')}` : ''}`,
        fix: readyRemotes.length ? `如需挂独立 Drive 账号免每次点授权，点「编辑」即可切到本机 rclone（${readyRemotes[0].name}）。` : ''
      });
    }

    // 4. Local proxy & Fake-IP check specifically for colab.research.google.com and *.r.colab.dev.
    const netInfo = colabNet?.inspect ? await colabNet.inspect('colab.research.google.com').catch(() => null) : null;
    const osIps = netInfo?.osIps || await dnsLookup('colab.research.google.com')
      .then(list => [...new Set((Array.isArray(list) ? list : [list]).map(item => (typeof item === 'string' ? item : item?.address)).filter(Boolean))])
      .catch(() => []);
    const fakeIp = netInfo ? (netInfo.isFakeIp || netInfo.colabDevFakeIp) : osIps.some(isFakeIp);
    const bypassVerified = ['doh', 'upstream'].includes(netInfo?.activeRoute) && !netInfo?.lastError;
    const routeLabel = netInfo?.activeRoute === 'doh' ? 'DoH 真实 IP 直连'
      : netInfo?.activeRoute === 'upstream' ? '本机代理通道'
        : netInfo?.activeRoute === 'direct' ? '系统直连' : '自动（代理 / DoH / 直连）';
    items.push({
      id: 'fakeip',
      label: '本机代理与 Fake-IP 自愈',
      status: netInfo?.lastError || (fakeIp && !bypassVerified) ? 'warn' : 'ok',
      value: fakeIp
        ? `检测到 Fake-IP（${(netInfo?.colabDevIps?.[0] || osIps.find(isFakeIp) || '198.18.x.x')}），${bypassVerified ? '已由本地桥自动绕过' : '尚未确认连接'}`
        : (netInfo?.upstreamProxy ? `经由代理 ${netInfo.upstreamProxy}` : `正常（${osIps[0] || '直连'}）`),
      detail: [
        netInfo?.upstreamProxy ? `上游代理：${netInfo.upstreamProxy}` : '未检测到系统/环境代理',
        `Colab 桥接路由：${routeLabel}`,
        netInfo?.lastError ? `上次自动切换原因：${netInfo.lastError}` : ''
      ].filter(Boolean).join('；'),
      fix: fakeIp
        ? 'Colab 插件已内置本地代理桥（遇代理 503 或 Fake-IP TLS 中断会自动切 DoH 真实 IP 重试）。若仍频繁断线，可在代理软件把 r.colab.dev 加入稳定海外节点规则。'
        : '',
      ...(fakeIp ? { copyText: 'DOMAIN-SUFFIX,colab.dev,PROXY' } : {})
    });

    // 5. Only probe SSH & remote environment when the Colab runtime is actually running (never triggers a paid boot).
    if (refreshed.running && activeSessions?.some(row => row.name === host)) {
      const remote = typeof runRemoteScript === 'function' ? await runRemoteScript(host) : await probeRunningSsh(host);
      if (remote.ok && remote.data) {
        items.push({
          id: 'ssh',
          label: 'Colab 控制通道连通性',
          status: remote.latencyMs > 5000 ? 'warn' : 'ok',
          value: `通畅（${remote.latencyMs} ms）`,
          detail: `系统 ${remote.data.os}${remote.data.arch ? ` (${remote.data.arch})` : ''}，磁盘余 ${fmtDisk(remote.data.diskHomeMb)}`,
          fix: remote.latencyMs > 5000 ? '延迟较高，建议检查代理节点延迟。' : ''
        });
      } else {
        const stderr = String(remote.error?.stderr || remote.error?.message || '').trim();
        items.push({
          id: 'ssh',
          label: 'Colab 控制通道连通性',
          status: 'error',
          value: '运行时在线但控制通道不通',
          detail: recent.sshLine || stderr.split('\n').at(-1) || 'SSH 无响应',
          fix: '点击「开机」或刷新后会先清理本机僵死连接并自动切换代理/DoH 链路重接。'
        });
        actions.push('recover');
      }
    }

    const hasError = items.some(i => i.status === 'error');
    const warnCount = items.filter(i => i.status === 'warn').length;
    const errCount = items.filter(i => i.status === 'error').length;
    const overall = hasError ? 'error' : warnCount > 0 ? 'warn' : 'healthy';
    const summary = overall === 'healthy'
      ? (refreshed.running ? 'Colab 运行时与 SSH 网关健康，可直接连接' : 'Colab 账号、端口与网络正常（机器未开机，点开机即可获取 SSH）')
      : hasError
        ? `发现 ${errCount} 项阻塞问题${warnCount ? `、${warnCount} 项提醒` : ''}，按下方建议处理即可`
        : `发现 ${warnCount} 项提醒，按下方建议调整后连接更顺畅`;

    return {
      ok: true,
      host,
      colab: true,
      checkedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      overall,
      summary,
      target: { hostName: 'colab.research.google.com', isFakeIp: fakeIp, resolvedIps: osIps },
      items,
      actions: [...new Set(actions)]
    };
  }

  return { diagnose };
}
