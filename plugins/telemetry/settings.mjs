export const TELEMETRY_DEFAULTS = Object.freeze({
  overviewRange: 'weeklyQuota',
  contextRing: true,
  // Model key -> context window cap in tokens, overriding the server-reported cap for display.
  contextWindowOverrides: Object.freeze({}),
  speedStats: true,
  composerIndicatorTone: 'semantic',
  composerIndicatorCompact: false,
  composerQuota: true,
  quotaResetNotices: false,
  composerQuotaWindow: 'auto',
  composerCachePill: true,
  cacheKeepAlive: false,
  cacheKeepAliveMinQuotaPercent: 15,
  cacheKeepAliveMinTokens: 150000,
  cacheKeepAliveMaxPings: 3,
  cacheKeepAliveMaxSessions: 5,
  cacheHotCompactMinTokens: 280000,
  cacheHotCompactMaxSessions: 5,
  imageCompact: true,
  imageCompactMaxEdge: 1568,
  imageCompactDedupRead: true,
  payloadWarnMb: 6,
  autoCompactTokens: 0,
  tokenUnit: 'compact',
  currency: 'USD',
  progress: true,
  overviewQuota: false,
  subagentTelemetry: true,
  timing: true,
  toolDetails: true,
  stallHintMinutes: 5,
  lowQuotaAlertPercent: 20,
  errorExplain: true
});

export const TELEMETRY_KEYS = Object.freeze(Object.keys(TELEMETRY_DEFAULTS));

const ENUMS = Object.freeze({
  overviewRange: ['weeklyQuota', 'today', '24h', 'yesterday', 'week', 'month', '30d', 'all'],
  imageCompactMaxEdge: [1280, 1568, 2048],
  composerIndicatorTone: ['semantic', 'muted'],
  composerQuotaWindow: ['auto', '5h', 'weekly', 'both'],
  tokenUnit: ['compact', 'zh'],
  currency: ['USD', 'CNY'],
  stallHintMinutes: [0, 3, 5, 10, 20],
  lowQuotaAlertPercent: [0, 10, 20, 30]
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: TELEMETRY_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    if (key === 'payloadWarnMb') return Number.isInteger(value) && value >= 3 && value <= 20;
    if (key === 'autoCompactTokens') return value === 0 || (Number.isInteger(value) && value >= 1000 && value <= 2000000);
    if (key === 'cacheKeepAliveMinQuotaPercent') return Number.isInteger(value) && value >= 0 && value <= 100;
    if (key === 'cacheKeepAliveMinTokens') return Number.isInteger(value) && value >= 10000 && value <= 1000000;
    if (key === 'cacheKeepAliveMaxPings') return Number.isInteger(value) && value >= 1 && value <= 10;
    if (key === 'cacheKeepAliveMaxSessions') return Number.isInteger(value) && value >= 1 && value <= 20;
    if (key === 'cacheHotCompactMinTokens') return value === 0 || (Number.isInteger(value) && value >= 50000 && value <= 1000000);
    if (key === 'cacheHotCompactMaxSessions') return Number.isSafeInteger(value) && value >= 0;
    if (key === 'contextWindowOverrides') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const entries = Object.entries(value);
      return entries.length <= 128 && entries.every(([model, cap]) => model.trim() && model.length <= 120 && !['__proto__', 'prototype', 'constructor'].includes(model) && Number.isInteger(cap) && cap >= 1000 && cap <= 10000000);
    }
    return typeof value === typeof TELEMETRY_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: ['overviewRange', 'contextRing', 'contextWindowOverrides', 'speedStats', 'tokenUnit', 'currency', 'composerIndicatorTone', 'composerIndicatorCompact', 'composerQuota', 'composerQuotaWindow', 'composerCachePill', 'cacheKeepAlive', 'cacheKeepAliveMinQuotaPercent', 'imageCompact', 'imageCompactMaxEdge', 'imageCompactDedupRead', 'payloadWarnMb', 'autoCompactTokens', 'progress', 'overviewQuota', 'subagentTelemetry', 'timing', 'toolDetails', 'stallHintMinutes', 'lowQuotaAlertPercent', 'errorExplain']
});
