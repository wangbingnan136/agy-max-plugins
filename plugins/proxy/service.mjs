import { chromiumProxyArgs, checkProxyPortOpen, inspectProxyRuntime, probeProxyConnectivity, proxySpecFromSettings } from './lib/runtime.mjs';

function launchContribution(settings, env) {
  const spec = proxySpecFromSettings(settings);
  const unsetIf = [{ name: 'GODEBUG', equals: 'http2client=0' }];
  if (spec.enabled) {
    const parsed = new URL(spec.url);
    const variables = {
      HTTP_PROXY: spec.url,
      HTTPS_PROXY: spec.url,
      ALL_PROXY: spec.url,
      http_proxy: spec.url,
      https_proxy: spec.url,
      all_proxy: spec.url,
      NO_PROXY: spec.bypass,
      no_proxy: spec.bypass,
      AGY_POWERTOOLS_PROXY_SPEC: spec.specKey
    };
    if (spec.forceHttp1) variables.GODEBUG = 'http2client=0';
    return {
      env: variables,
      args: chromiumProxyArgs(spec),
      // Credentials must not reach `/usr/bin/open --env` argv.
      ...(parsed.username || parsed.password ? { secretEnv: ['HTTP_PROXY'] } : {}),
      ...(spec.forceHttp1 ? {} : { unsetIf }),
      proxyActive: true
    };
  }
  // The running app still carries the managed proxy env from the previous launch; clear it and do not inherit it.
  if (String(env?.AGY_POWERTOOLS_PROXY_SPEC || '').trim()) {
    return {
      unset: ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy', 'AGY_POWERTOOLS_PROXY_SPEC'],
      unsetIf
    };
  }
  return null;
}

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(`@agy-max/core/${name}`);
  const [{ writeLaunchContribution }, { isRemoteSshEnvironment }] = await Promise.all([
    importCoreLib('launch-env.mjs'),
    importCoreLib('launcher.mjs')
  ]);
  const moduleId = ctx.moduleId || 'proxy';
  // What the next relaunch should add; the launcher ignores it once this plugin is no longer installed.
  const syncLaunch = () => {
    try {
      writeLaunchContribution({ dataDir: ctx.dataDir, id: moduleId, contribution: launchContribution(ctx.settings.get(), process.env) });
    } catch (error) {
      console.error('[agy-max] proxy launch contribution failed', error);
    }
  };
  syncLaunch();
  bus.on('settings.changed', moduleId, (value, { patch } = {}) => {
    if (!patch || ['proxyEnabled', 'proxyUrl', 'proxyBypass', 'proxyForceHttp1'].some(key => Object.hasOwn(patch, key))) syncLaunch();
  });

  bus.registerRpc('proxy', 'proxy.status', () => ({
    ...inspectProxyRuntime(ctx.settings.get(), process.env),
    canRelaunch: !isRemoteSshEnvironment(),
    relaunching: ctx.isRelaunchPending()
  }));

  bus.registerRpc('proxy', 'proxy.test', async request => {
    const targetUrl = typeof request.proxyUrl === 'string' ? request.proxyUrl : ctx.settings.get().proxyUrl;
    const probed = await probeProxyConnectivity(targetUrl);
    return {
      ok: probed.ok,
      reachable: probed.reachable,
      tunnelOk: probed.tunnelOk,
      latencyMs: probed.latencyMs,
      statusCode: probed.statusCode,
      url: probed.url,
      message: probed.error || ''
    };
  });

  bus.registerRpc('proxy', 'proxy.relaunch', async request => {
    if (isRemoteSshEnvironment()) throw new Error('SSH 远端模式不支持重启本地客户端');
    const current = ctx.settings.get();
    if (current.proxyEnabled && current.proxyUrl && request.force !== true) {
      const portCheck = await checkProxyPortOpen(current.proxyUrl, 900);
      if (!portCheck.ok) {
        return { ok: false, portUnreachable: true, message: portCheck.error, host: portCheck.host, port: portCheck.port };
      }
    }
    const launched = ctx.triggerRelaunch();
    return { ok: true, relaunching: Boolean(launched.scheduled), proxyActive: Boolean(launched.proxyActive) };
  });
}
