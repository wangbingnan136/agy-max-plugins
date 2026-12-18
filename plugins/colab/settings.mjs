const DEFAULTS = Object.freeze({
  colabSidebar: true
});

export const PLUGIN_SETTINGS = Object.freeze({
  defaults: DEFAULTS,
  validate: (key, value) => key === 'colabSidebar' && typeof value === 'boolean',
  portable: ['colabSidebar']
});
