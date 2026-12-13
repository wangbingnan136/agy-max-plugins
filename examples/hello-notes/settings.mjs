// Every setting the plugin uses is defined here. The core registers it while the plugin is loaded,
// keeps the saved values when the plugin is uninstalled, and removes them on "purge".
export const HELLO_NOTES_DEFAULTS = Object.freeze({
  helloNotesTab: true,
  helloNotesShortAnswers: false
});

export const HELLO_NOTES_KEYS = Object.freeze(Object.keys(HELLO_NOTES_DEFAULTS));

export const PLUGIN_SETTINGS = Object.freeze({
  defaults: HELLO_NOTES_DEFAULTS,
  validate: (key, value) => typeof value === typeof HELLO_NOTES_DEFAULTS[key],
  // Travels with a settings export and to SSH windows.
  portable: ['helloNotesTab', 'helloNotesShortAnswers']
});
