export const CHAT_FLOW_DEFAULTS = Object.freeze({
  compact: true,
  keepTurnOutline: true,
  keepOverviewOpen: true,
  pinOverview: false,
  responseBranch: true,
  conversationMove: true,
  btwSubtree: true,
  copySessionMarkdown: true,
  messageEdit: true,
  inlineImages: true,
  goalBar: true,
  prefixLock: true,
  stageUpdates: true,
  efficientIO: false,
  pragmaticCoding: false,
  effortSlider: true,
  effortMemory: true,
  codeBlockFold: true,
  railHoverOutline: true,
  inlineStepDiff: true,
  omniViewer: false,
  linkTarget: 'builtin',
  quickContextMenu: false,
  contextLimit: 0,
  longPasteMode: 'chip',
  longPasteThreshold: 1000,
  docCompact: true,
  docCompactInlineChars: 16000,
  hdImagePaste: false,
  queueReorder: true,
  chatModeBeta: false,
  homeStudio: false
});

export const CHAT_FLOW_KEYS = Object.freeze(Object.keys(CHAT_FLOW_DEFAULTS));

const ENUMS = Object.freeze({
  contextLimit: [0, 256000, 500000, 524288, 1000000],
  linkTarget: ['builtin', 'external'],
  longPasteMode: ['chip', 'attachment', 'off'],
  longPasteThreshold: [500, 1000, 2000, 4000],
  docCompactInlineChars: [8000, 16000, 32000]
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: CHAT_FLOW_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    return typeof value === typeof CHAT_FLOW_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  // v1.3 stored a boolean longPasteAttach and allowed an 8000-character threshold.
  migrate(raw) {
    const legacyMode = Object.hasOwn(raw, 'longPasteAttach') && typeof raw.longPasteAttach === 'boolean' && !['chip', 'attachment', 'off'].includes(raw.longPasteMode);
    if (!legacyMode && raw.longPasteThreshold !== 8000 && !Object.hasOwn(raw, 'longPasteAttach')) return raw;
    const { longPasteAttach, ...next } = raw;
    if (legacyMode) next.longPasteMode = longPasteAttach ? 'attachment' : 'off';
    if (next.longPasteThreshold === 8000) next.longPasteThreshold = 4000;
    return next;
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: ['compact', 'keepTurnOutline', 'keepOverviewOpen', 'pinOverview', 'responseBranch', 'conversationMove', 'btwSubtree', 'copySessionMarkdown', 'messageEdit', 'goalBar', 'prefixLock', 'effortSlider', 'effortMemory', 'codeBlockFold', 'railHoverOutline', 'inlineStepDiff', 'omniViewer', 'linkTarget', 'quickContextMenu', 'longPasteMode', 'longPasteThreshold', 'docCompact', 'docCompactInlineChars', 'hdImagePaste', 'queueReorder', 'chatModeBeta', 'homeStudio']
});
