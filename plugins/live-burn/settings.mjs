export const LIVE_BURN_DEFAULTS = Object.freeze({
  liveBurnEnabled: true,
  liveBurnMode: 'rolling',
  liveBurnMicroDecimals: true,
  liveBurnBackgroundSync: true
});

export const LIVE_BURN_KEYS = Object.freeze(Object.keys(LIVE_BURN_DEFAULTS));

const ENUMS = Object.freeze({
  liveBurnMode: ['rolling', 'settled']
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: LIVE_BURN_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    return typeof value === typeof LIVE_BURN_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: ['liveBurnEnabled', 'liveBurnMode', 'liveBurnMicroDecimals', 'liveBurnBackgroundSync']
});
