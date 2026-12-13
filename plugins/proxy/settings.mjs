import { DEFAULT_PROXY_BYPASS, isValidProxyBypass, isValidProxyUrl, normalizeProxyBypass, normalizeProxyUrl } from '@agy-max/core/proxy.mjs';

export const PROXY_DEFAULTS = Object.freeze({
  proxyEnabled: false,
  proxyUrl: '',
  proxyBypass: 'localhost,127.0.0.1,::1,[::1]',
  proxyForceHttp1: false
});

export const PROXY_KEYS = Object.freeze(Object.keys(PROXY_DEFAULTS));

// A proxy URL may carry a user name and password; exports keep only scheme, host and port.
export function stripProxyCredentials(rawUrl = '') {
  const normalized = normalizeProxyUrl(rawUrl);
  if (!normalized) return '';
  try {
    const parsed = new URL(normalized);
    if (!parsed.username && !parsed.password) return normalized;
    const host = parsed.hostname.includes(':') && !parsed.hostname.startsWith('[') ? `[${parsed.hostname}]` : parsed.hostname;
    return `${parsed.protocol}//${host}${parsed.port ? `:${parsed.port}` : ''}`;
  } catch {
    return '';
  }
}

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: PROXY_DEFAULTS,
  validate(key, value) {
    if (key === 'proxyUrl') return isValidProxyUrl(value);
    if (key === 'proxyBypass') return isValidProxyBypass(value);
    return typeof value === typeof PROXY_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  coerce(key, value) {
    if (key === 'proxyUrl') return normalizeProxyUrl(value) || '';
    if (key === 'proxyBypass') return normalizeProxyBypass(value) || DEFAULT_PROXY_BYPASS;
    return value;
  },
  exportValue: (key, value) => (key === 'proxyUrl' ? stripProxyCredentials(value) : value),
  // Importing an export of the same proxy keeps the credentials stored here.
  importValue(key, value, current) {
    if (key !== 'proxyUrl' || typeof current !== 'string' || !current) return value;
    const existing = normalizeProxyUrl(current);
    const incoming = normalizeProxyUrl(value);
    if (!existing || !incoming) return value;
    try {
      const cur = new URL(existing);
      const inc = new URL(incoming);
      const curHasAuth = Boolean(cur.username || cur.password);
      const incNoAuth = (!inc.username && !inc.password) || (inc.username === '***' && !inc.password);
      return curHasAuth && incNoAuth && cur.protocol === inc.protocol && cur.hostname === inc.hostname && cur.port === inc.port ? existing : value;
    } catch {
      return value;
    }
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: []
});
