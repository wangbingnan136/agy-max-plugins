export const I18N_DEFAULTS = Object.freeze({
  language: 'zh-CN',
  marketplaceTranslate: true
});

export const I18N_KEYS = Object.freeze(Object.keys(I18N_DEFAULTS));

const ENUMS = Object.freeze({
  language: ['zh-CN', 'zh-TW', 'yue', 'en', 'ja', 'ko']
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: I18N_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    return typeof value === typeof I18N_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: ['language', 'marketplaceTranslate']
});
