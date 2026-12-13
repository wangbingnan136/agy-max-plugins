export const WORKSPACE_NAV_DEFAULTS = Object.freeze({
  auxFileTree: true,
  gitStatusPill: true,
  fileContextMenu: true,
  externalEditor: 'auto',
  sessionSearch: true,
  sessionSearchShortcut: true,
  sidebarProjectPin: true,
  sidebarDrawerCards: true,
  sidebarProjectLimit: 0,
  sidebarFocusBell: true,
  priorityWindow: '24h',
  priorityMaxItems: 5,
  priorityVisibleRows: 5,
  taskbarBadge: true,
  upgradeGuard: true
});

export const WORKSPACE_NAV_KEYS = Object.freeze(Object.keys(WORKSPACE_NAV_DEFAULTS));

const ENUMS = Object.freeze({
  externalEditor: ['auto', 'cursor', 'vscode', 'windsurf', 'zed', 'kiro', 'system'],
  sidebarProjectLimit: [0, 1, 2, 3, 4, 5, 10, -1],
  priorityVisibleRows: [3, 4, 5],
  priorityWindow: ['15m', '1h', '6h', '24h', '3d', '7d', 'all'],
  priorityMaxItems: [3, 5, 10, 20]
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: WORKSPACE_NAV_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    return typeof value === typeof WORKSPACE_NAV_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: ['auxFileTree', 'gitStatusPill', 'sessionSearch', 'sessionSearchShortcut', 'sidebarProjectPin', 'sidebarDrawerCards', 'sidebarProjectLimit', 'sidebarFocusBell', 'priorityWindow', 'priorityMaxItems', 'priorityVisibleRows', 'taskbarBadge', 'upgradeGuard']
});
