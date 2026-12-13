export const SSH_REMOTE_DEFAULTS = Object.freeze({
  sshServerTabs: true,
  sshCommandPaste: true
});

export const SSH_REMOTE_KEYS = Object.freeze(Object.keys(SSH_REMOTE_DEFAULTS));

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: SSH_REMOTE_DEFAULTS,
  validate(key, value) {
    return typeof value === typeof SSH_REMOTE_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: []
});
