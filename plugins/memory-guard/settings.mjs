export const MEMORY_GUARD_DEFAULTS = Object.freeze({
  memoryOrb: true,
  memoryOrbUnit: 'gb',
  memoryEcoCss: false,
  memoryAutoCleanConsole: true
});

export const MEMORY_GUARD_KEYS = Object.freeze(Object.keys(MEMORY_GUARD_DEFAULTS));

const ENUMS = Object.freeze({
  memoryOrbUnit: ['gb', 'pct']
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: MEMORY_GUARD_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    return typeof value === typeof MEMORY_GUARD_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: []
});
