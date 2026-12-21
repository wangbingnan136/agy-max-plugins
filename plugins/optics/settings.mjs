export const OPTICS_DEFAULTS = Object.freeze({
  userBubbleTint: false,
  userBubblePreset: 'accent',
  userBubbleColor: '#2F75C3',
  themePalette: 'native',
  wallpaperOpacity: 78,
  wallpaperBlur: 0,
  wallpaperSwatch: 0,
  wallpaperFit: 'auto',
  wallpaperPosY: 50,
  lightThemePreset: 'crystal',
  accentTone: 'follow',
  cornerStyle: 'balanced',
  codeFont: 'default',
  codeLigatures: false,
  fontSmoothing: true,
  ambientIntensity: 70,
  sidebarCompact: false,
  sidebarNavFold: false,
  sidebarTitleMarquee: false,
  composerRestyle: false,
  placeholderStyle: 'native',
  logoInk: 'accent',
  motionLevel: 'off',
  targetFps: 120,
  contextStyle: 'ring',
  smoothCaret: false,
  scrollBottomMotion: 'native',
  streamInk: false,
  convAura: false,
  prismRim: false,
  composerBeamGlow: false,
  homeRipple: false,
  mascotMode: 'off'
});

export const OPTICS_KEYS = Object.freeze(Object.keys(OPTICS_DEFAULTS));

const LEGACY_THEME_PALETTES = Object.freeze({
  codex: 'warm',
  claude: 'warm',
  vesper: 'warm',
  aurora: 'obsidian',
  kanagawa: 'deepnight',
  everforest: 'porcelain',
  snowfall: 'obsidian',
  frostmist: 'porcelain',
  alpinesnow: 'deepnight',
  winternight: 'deepnight'
});

const ENUMS = Object.freeze({
  userBubblePreset: ['accent', 'slate', 'ocean', 'sage', 'sand', 'plum', 'custom'],
  themePalette: ['native', 'obsidian', 'warm', 'terracotta', 'porcelain', 'lilac', 'deepnight', 'custom'],
  wallpaperSwatch: [0, 1, 2],
  wallpaperFit: ['auto', 'contain', 'cover'],
  lightThemePreset: ['crystal', 'alabaster'],
  accentTone: ['follow', 'cobalt', 'iris', 'amber', 'mono'],
  cornerStyle: ['sharp', 'balanced', 'soft'],
  codeFont: ['default', 'jetbrains', 'sfmono', 'fira'],
  ambientIntensity: [0, 35, 70, 100],
  placeholderStyle: ['native', 'studio'],
  logoInk: ['accent', 'foreground'],
  motionLevel: ['off', 'subtle', 'standard', 'ultra'],
  targetFps: [60, 120, 180, 0],
  contextStyle: ['ring', 'vial'],
  scrollBottomMotion: ['native', 'smooth'],
  mascotMode: ['off', 'crab', 'cat', 'pack']
});

// Registered with the core settings store while the plugin is loaded (module.json settingsSchema).
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: OPTICS_DEFAULTS,
  validate(key, value) {
    if (Object.hasOwn(ENUMS, key)) return ENUMS[key].includes(value);
    if (key === 'userBubbleColor') return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
    if (key === 'wallpaperOpacity') return Number.isInteger(value) && value >= 15 && value <= 100;
    if (key === 'wallpaperBlur') return Number.isInteger(value) && value >= 0 && value <= 32;
    if (key === 'wallpaperPosY') return Number.isInteger(value) && value >= 0 && value <= 100;
    return typeof value === typeof OPTICS_DEFAULTS[key] && (typeof value !== 'number' || Number.isFinite(value));
  },
  coerce: (key, value) => (key === 'userBubbleColor' ? value.trim().toUpperCase() : value),
  // Theme names renamed in v1.4.
  migrate(raw) {
    const palette = raw.themePalette;
    return typeof palette === 'string' && Object.hasOwn(LEGACY_THEME_PALETTES, palette) ? { ...raw, themePalette: LEGACY_THEME_PALETTES[palette] } : raw;
  },
  // Keys that travel with a settings export and to SSH windows.
  portable: ['userBubbleTint', 'userBubblePreset', 'userBubbleColor', 'themePalette', 'wallpaperOpacity', 'wallpaperBlur', 'wallpaperSwatch', 'wallpaperFit', 'wallpaperPosY', 'lightThemePreset', 'accentTone', 'cornerStyle', 'codeFont', 'codeLigatures', 'fontSmoothing', 'ambientIntensity', 'sidebarCompact', 'sidebarNavFold', 'sidebarTitleMarquee', 'composerRestyle', 'placeholderStyle', 'logoInk', 'motionLevel', 'targetFps', 'contextStyle', 'smoothCaret', 'scrollBottomMotion', 'streamInk', 'convAura', 'prismRim', 'composerBeamGlow', 'homeRipple', 'mascotMode']
});
