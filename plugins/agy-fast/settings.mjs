export const AGY_FAST_DEFAULTS = Object.freeze({
  agyFast: true
});

export const AGY_FAST_KEYS = Object.freeze(Object.keys(AGY_FAST_DEFAULTS));

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: AGY_FAST_DEFAULTS,
  validate(key, value) {
    return typeof value === typeof AGY_FAST_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: []
});
