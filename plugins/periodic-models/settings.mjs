export const PERIODIC_MODELS_DEFAULTS = Object.freeze({
  periodicModelPicker: true,
  periodicMatrixTheme: 'auto',
  periodicMatrixSpotlight: false,
  autoCompactTokens: 0,
  modelAutoCompactMap: Object.freeze({})
});

export const PERIODIC_MODELS_KEYS = Object.freeze(Object.keys(PERIODIC_MODELS_DEFAULTS));

const VALID_THEMES = new Set(['auto', 'dark', 'light']);
const MODEL_KEY_RE = /^[a-z0-9][a-z0-9._:/ -]{0,95}$/;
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
    if (key === 'periodicModelPicker' || key === 'periodicMatrixSpotlight') return typeof value === 'boolean';
    if (key === 'periodicMatrixTheme') return typeof value === 'string' && VALID_THEMES.has(value);
    if (key === 'autoCompactTokens') return isValidAutoCompactTokens(value);
    if (key === 'modelAutoCompactMap') return isValidModelAutoCompactMap(value);
    return false;
  },
  coerce(key, value) {
    if (key === 'modelAutoCompactMap') return coerceModelAutoCompactMap(value);
    return value;
  },
  portable: ['periodicModelPicker', 'periodicMatrixTheme', 'periodicMatrixSpotlight', 'autoCompactTokens', 'modelAutoCompactMap']
});
