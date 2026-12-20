// Outside the host, the standalone schema tests have no core resolver.
const { currentDefaults } = await import('@agy-max/core/settings.mjs').catch(error => {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes("'@agy-max/core'")) throw error;
  return { currentDefaults: () => ({}) };
});

export const PERIODIC_MODELS_DEFAULTS = Object.freeze({
  periodicModelPicker: true,
  periodicMatrixTheme: 'auto',
  periodicMatrixSpotlight: false,
  // Only a user-selected independent default overrides an installed telemetry plugin.
  periodicDefaultTokens: 0,
  periodicDefaultTokensCustomized: false,
  modelAutoCompactMap: Object.freeze({})
});

export const PERIODIC_MODELS_KEYS = Object.freeze(Object.keys(PERIODIC_MODELS_DEFAULTS));

const VALID_THEMES = new Set(['auto', 'dark', 'light']);
const MODEL_KEY_RE = /^[a-z0-9][a-z0-9._:+/ -]{0,95}$/;
const MAX_MODEL_COMPACT_ENTRIES = 128;

export function isValidAutoCompactTokens(value) {
  return value === 0 || (Number.isInteger(value) && value >= 1000 && value <= 2000000);
}

export function isValidModelAutoCompactMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const entries = Object.entries(value);
  if (entries.length > MAX_MODEL_COMPACT_ENTRIES) return false;
  for (const [key, tokens] of entries) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
    if (!MODEL_KEY_RE.test(key)) return false;
    if (!isValidAutoCompactTokens(tokens)) return false;
  }
  return true;
}

export function coerceModelAutoCompactMap(value) {
  if (!isValidModelAutoCompactMap(value)) return {};
  const out = {};
  for (const [key, tokens] of Object.entries(value)) {
    out[key] = tokens;
  }
  return out;
}

export const PLUGIN_SETTINGS = Object.freeze({
  defaults: PERIODIC_MODELS_DEFAULTS,
  validate(key, value) {
    if (key === 'periodicModelPicker' || key === 'periodicMatrixSpotlight' || key === 'periodicDefaultTokensCustomized') return typeof value === 'boolean';
    if (key === 'periodicMatrixTheme') return typeof value === 'string' && VALID_THEMES.has(value);
    if (key === 'periodicDefaultTokens') return isValidAutoCompactTokens(value);
    if (key === 'modelAutoCompactMap') return isValidModelAutoCompactMap(value);
    return false;
  },
  // An old settings export may contain only the telemetry key. Leave that key and its
  // lifetime to telemetry whenever loaded. Never replace an explicit standalone value.
  migrate(raw) {
    if (!isValidAutoCompactTokens(raw.autoCompactTokens) || Object.hasOwn(raw, 'periodicDefaultTokens')
        || Object.hasOwn(currentDefaults(), 'autoCompactTokens')) return raw;
    return { ...raw, periodicDefaultTokens: raw.autoCompactTokens, periodicDefaultTokensCustomized: true };
  },
  coerce(key, value) {
    if (key === 'modelAutoCompactMap') return coerceModelAutoCompactMap(value);
    return value;
  },
  portable: ['periodicModelPicker', 'periodicMatrixTheme', 'periodicMatrixSpotlight', 'periodicDefaultTokens', 'periodicDefaultTokensCustomized', 'modelAutoCompactMap']
});
