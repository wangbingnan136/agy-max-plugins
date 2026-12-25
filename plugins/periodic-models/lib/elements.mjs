// Shared pure helpers for the periodic-models plugin.
// Inlined before periodic-models-client.js via module.json `inlineModuleScripts` (export keywords stripped)
// and imported directly by Node unit tests.

export const PERIODIC_EFFORT_ORDER = Object.freeze(['xlow', 'low', 'medium', 'high', 'xhigh']);

// Complete IUPAC 1–118 periodic table coordinates (period, group, symbol, English, Simplified Chinese).
// Periods 1–4 (1 H to 36 Kr) are always shown; Periods 5–7 auto-reveal if a model names a heavier element.
export const IUPAC_ELEMENTS = Object.freeze([
  // Period 1
  { z: 1, sym: 'H', en: 'Hydrogen', zh: '氢', p: 1, g: 1 },
  { z: 2, sym: 'He', en: 'Helium', zh: '氦', p: 1, g: 18 },
  // Period 2
  { z: 3, sym: 'Li', en: 'Lithium', zh: '锂', p: 2, g: 1 },
  { z: 4, sym: 'Be', en: 'Beryllium', zh: '铍', p: 2, g: 2 },
  { z: 5, sym: 'B', en: 'Boron', zh: '硼', p: 2, g: 13 },
  { z: 6, sym: 'C', en: 'Carbon', zh: '碳', p: 2, g: 14 },
  { z: 7, sym: 'N', en: 'Nitrogen', zh: '氮', p: 2, g: 15 },
  { z: 8, sym: 'O', en: 'Oxygen', zh: '氧', p: 2, g: 16 },
  { z: 9, sym: 'F', en: 'Fluorine', zh: '氟', p: 2, g: 17 },
  { z: 10, sym: 'Ne', en: 'Neon', zh: '氖', p: 2, g: 18 },
  // Period 3
  { z: 11, sym: 'Na', en: 'Sodium', zh: '钠', p: 3, g: 1 },
  { z: 12, sym: 'Mg', en: 'Magnesium', zh: '镁', p: 3, g: 2 },
  { z: 13, sym: 'Al', en: 'Aluminium', zh: '铝', p: 3, g: 13, aliases: ['Aluminum'] },
  { z: 14, sym: 'Si', en: 'Silicon', zh: '硅', p: 3, g: 14 },
  { z: 15, sym: 'P', en: 'Phosphorus', zh: '磷', p: 3, g: 15 },
  { z: 16, sym: 'S', en: 'Sulfur', zh: '硫', p: 3, g: 16, aliases: ['Sulphur'] },
  { z: 17, sym: 'Cl', en: 'Chlorine', zh: '氯', p: 3, g: 17 },
  { z: 18, sym: 'Ar', en: 'Argon', zh: '氩', p: 3, g: 18 },
  // Period 4
  { z: 19, sym: 'K', en: 'Potassium', zh: '钾', p: 4, g: 1 },
  { z: 20, sym: 'Ca', en: 'Calcium', zh: '钙', p: 4, g: 2 },
  { z: 21, sym: 'Sc', en: 'Scandium', zh: '钪', p: 4, g: 3 },
  { z: 22, sym: 'Ti', en: 'Titanium', zh: '钛', p: 4, g: 4 },
  { z: 23, sym: 'V', en: 'Vanadium', zh: '钒', p: 4, g: 5 },
  { z: 24, sym: 'Cr', en: 'Chromium', zh: '铬', p: 4, g: 6 },
  { z: 25, sym: 'Mn', en: 'Manganese', zh: '锰', p: 4, g: 7 },
  { z: 26, sym: 'Fe', en: 'Iron', zh: '铁', p: 4, g: 8 },
  { z: 27, sym: 'Co', en: 'Cobalt', zh: '钴', p: 4, g: 9 },
  { z: 28, sym: 'Ni', en: 'Nickel', zh: '镍', p: 4, g: 10 },
  { z: 29, sym: 'Cu', en: 'Copper', zh: '铜', p: 4, g: 11 },
  { z: 30, sym: 'Zn', en: 'Zinc', zh: '锌', p: 4, g: 12 },
  { z: 31, sym: 'Ga', en: 'Gallium', zh: '镓', p: 4, g: 13 },
  { z: 32, sym: 'Ge', en: 'Germanium', zh: '锗', p: 4, g: 14 },
  { z: 33, sym: 'As', en: 'Arsenic', zh: '砷', p: 4, g: 15 },
  { z: 34, sym: 'Se', en: 'Selenium', zh: '硒', p: 4, g: 16 },
  { z: 35, sym: 'Br', en: 'Bromine', zh: '溴', p: 4, g: 17 },
  { z: 36, sym: 'Kr', en: 'Krypton', zh: '氪', p: 4, g: 18 },
  // Period 5
  { z: 37, sym: 'Rb', en: 'Rubidium', zh: '铷', p: 5, g: 1 },
  { z: 38, sym: 'Sr', en: 'Strontium', zh: '锶', p: 5, g: 2 },
  { z: 39, sym: 'Y', en: 'Yttrium', zh: '钇', p: 5, g: 3 },
  { z: 40, sym: 'Zr', en: 'Zirconium', zh: '锆', p: 5, g: 4 },
  { z: 41, sym: 'Nb', en: 'Niobium', zh: '铌', p: 5, g: 5 },
  { z: 42, sym: 'Mo', en: 'Molybdenum', zh: '钼', p: 5, g: 6 },
  { z: 43, sym: 'Tc', en: 'Technetium', zh: '锝', p: 5, g: 7 },
  { z: 44, sym: 'Ru', en: 'Ruthenium', zh: '钌', p: 5, g: 8 },
  { z: 45, sym: 'Rh', en: 'Rhodium', zh: '铑', p: 5, g: 9 },
  { z: 46, sym: 'Pd', en: 'Palladium', zh: '钯', p: 5, g: 10 },
  { z: 47, sym: 'Ag', en: 'Silver', zh: '银', p: 5, g: 11 },
  { z: 48, sym: 'Cd', en: 'Cadmium', zh: '镉', p: 5, g: 12 },
  { z: 49, sym: 'In', en: 'Indium', zh: '铟', p: 5, g: 13 },
  { z: 50, sym: 'Sn', en: 'Tin', zh: '锡', p: 5, g: 14 },
  { z: 51, sym: 'Sb', en: 'Antimony', zh: '锑', p: 5, g: 15 },
  { z: 52, sym: 'Te', en: 'Tellurium', zh: '碲', p: 5, g: 16 },
  { z: 53, sym: 'I', en: 'Iodine', zh: '碘', p: 5, g: 17 },
  { z: 54, sym: 'Xe', en: 'Xenon', zh: '氙', p: 5, g: 18 },
  // Period 6 (main + lanthanides mapped into period 6 rows if matched)
  { z: 55, sym: 'Cs', en: 'Cesium', zh: '铯', p: 6, g: 1, aliases: ['Caesium'] },
  { z: 56, sym: 'Ba', en: 'Barium', zh: '钡', p: 6, g: 2 },
  { z: 57, sym: 'La', en: 'Lanthanum', zh: '镧', p: 6, g: 3 },
  { z: 58, sym: 'Ce', en: 'Cerium', zh: '铈', p: 6, g: 3 },
  { z: 59, sym: 'Pr', en: 'Praseodymium', zh: '镨', p: 6, g: 3 },
  { z: 60, sym: 'Nd', en: 'Neodymium', zh: '钕', p: 6, g: 3 },
  { z: 61, sym: 'Pm', en: 'Promethium', zh: '钷', p: 6, g: 3 },
  { z: 62, sym: 'Sm', en: 'Samarium', zh: '钐', p: 6, g: 3 },
  { z: 63, sym: 'Eu', en: 'Europium', zh: '铕', p: 6, g: 3 },
  { z: 64, sym: 'Gd', en: 'Gadolinium', zh: '钆', p: 6, g: 3 },
  { z: 65, sym: 'Tb', en: 'Terbium', zh: '铽', p: 6, g: 3 },
  { z: 66, sym: 'Dy', en: 'Dysprosium', zh: '镝', p: 6, g: 3 },
  { z: 67, sym: 'Ho', en: 'Holmium', zh: '钬', p: 6, g: 3 },
  { z: 68, sym: 'Er', en: 'Erbium', zh: '铒', p: 6, g: 3 },
  { z: 69, sym: 'Tm', en: 'Thulium', zh: '铥', p: 6, g: 3 },
  { z: 70, sym: 'Yb', en: 'Ytterbium', zh: '镱', p: 6, g: 3 },
  { z: 71, sym: 'Lu', en: 'Lutetium', zh: '镥', p: 6, g: 3 },
  { z: 72, sym: 'Hf', en: 'Hafnium', zh: '铪', p: 6, g: 4 },
  { z: 73, sym: 'Ta', en: 'Tantalum', zh: '钽', p: 6, g: 5 },
  { z: 74, sym: 'W', en: 'Tungsten', zh: '钨', p: 6, g: 6 },
  { z: 75, sym: 'Re', en: 'Rhenium', zh: '铼', p: 6, g: 7 },
  { z: 76, sym: 'Os', en: 'Osmium', zh: '锇', p: 6, g: 8 },
  { z: 77, sym: 'Ir', en: 'Iridium', zh: '铱', p: 6, g: 9 },
  { z: 78, sym: 'Pt', en: 'Platinum', zh: '铂', p: 6, g: 10 },
  { z: 79, sym: 'Au', en: 'Gold', zh: '金', p: 6, g: 11 },
  { z: 80, sym: 'Hg', en: 'Mercury', zh: '汞', p: 6, g: 12 },
  { z: 81, sym: 'Tl', en: 'Thallium', zh: '铊', p: 6, g: 13 },
  { z: 82, sym: 'Pb', en: 'Lead', zh: '铅', p: 6, g: 14 },
  { z: 83, sym: 'Bi', en: 'Bismuth', zh: '铋', p: 6, g: 15 },
  { z: 84, sym: 'Po', en: 'Polonium', zh: '钋', p: 6, g: 16 },
  { z: 85, sym: 'At', en: 'Astatine', zh: '砹', p: 6, g: 17 },
  { z: 86, sym: 'Rn', en: 'Radon', zh: '氡', p: 6, g: 18 },
  // Period 7
  { z: 87, sym: 'Fr', en: 'Francium', zh: '钫', p: 7, g: 1 },
  { z: 88, sym: 'Ra', en: 'Radium', zh: '镭', p: 7, g: 2 },
  { z: 89, sym: 'Ac', en: 'Actinium', zh: '锕', p: 7, g: 3 },
  { z: 90, sym: 'Th', en: 'Thorium', zh: '钍', p: 7, g: 3 },
  { z: 91, sym: 'Pa', en: 'Protactinium', zh: '镤', p: 7, g: 3 },
  { z: 92, sym: 'U', en: 'Uranium', zh: '铀', p: 7, g: 3 },
  { z: 93, sym: 'Np', en: 'Neptunium', zh: '镎', p: 7, g: 3 },
  { z: 94, sym: 'Pu', en: 'Plutonium', zh: '钚', p: 7, g: 3 },
  { z: 95, sym: 'Am', en: 'Americium', zh: '镅', p: 7, g: 3 },
  { z: 96, sym: 'Cm', en: 'Curium', zh: '锔', p: 7, g: 3 },
  { z: 97, sym: 'Bk', en: 'Berkelium', zh: '锫', p: 7, g: 3 },
  { z: 98, sym: 'Cf', en: 'Californium', zh: '锎', p: 7, g: 3 },
  { z: 99, sym: 'Es', en: 'Einsteinium', zh: '锿', p: 7, g: 3 },
  { z: 100, sym: 'Fm', en: 'Fermium', zh: '镄', p: 7, g: 3 },
  { z: 101, sym: 'Md', en: 'Mendelevium', zh: '钔', p: 7, g: 3 },
  { z: 102, sym: 'No', en: 'Nobelium', zh: '锘', p: 7, g: 3 },
  { z: 103, sym: 'Lr', en: 'Lawrencium', zh: '铹', p: 7, g: 3 },
  { z: 104, sym: 'Rf', en: 'Rutherfordium', zh: '𬬻', p: 7, g: 4 },
  { z: 105, sym: 'Db', en: 'Dubnium', zh: '𬭊', p: 7, g: 5 },
  { z: 106, sym: 'Sg', en: 'Seaborgium', zh: '𬭳', p: 7, g: 6 },
  { z: 107, sym: 'Bh', en: 'Bohrium', zh: '𬭛', p: 7, g: 7 },
  { z: 108, sym: 'Hs', en: 'Hassium', zh: '𬭶', p: 7, g: 8 },
  { z: 109, sym: 'Mt', en: 'Meitnerium', zh: '鿏', p: 7, g: 9 },
  { z: 110, sym: 'Ds', en: 'Darmstadtium', zh: '𫟼', p: 7, g: 10 },
  { z: 111, sym: 'Rg', en: 'Roentgenium', zh: '𬬭', p: 7, g: 11 },
  { z: 112, sym: 'Cn', en: 'Copernicium', zh: '鿔', p: 7, g: 12 },
  { z: 113, sym: 'Nh', en: 'Nihonium', zh: '鿭', p: 7, g: 13 },
  { z: 114, sym: 'Fl', en: 'Flerovium', zh: '𫓧', p: 7, g: 14 },
  { z: 115, sym: 'Mc', en: 'Moscovium', zh: '镆', p: 7, g: 15 },
  { z: 116, sym: 'Lv', en: 'Livermorium', zh: '𫟷', p: 7, g: 16 },
  { z: 117, sym: 'Ts', en: 'Tennessine', zh: '鿬', p: 7, g: 17 },
  { z: 118, sym: 'Og', en: 'Oganesson', zh: '鿫', p: 7, g: 18 }
]);

// Authentic element spectral emission colors (dark + light pair), with group-based fallback for new elements.
const ELEMENT_PALETTE_BY_SYM = Object.freeze({
  H: { dark: '#60A5FA', light: '#2563EB' },
  He: { dark: '#FACC15', light: '#CA8A04' },
  Li: { dark: '#FB7185', light: '#E11D48' },
  C: { dark: '#F5B85B', light: '#B45309' },
  N: { dark: '#818CF8', light: '#4F46E5' },
  O: { dark: '#38BDF8', light: '#0284C7' },
  F: { dark: '#34D399', light: '#059669' },
  Ne: { dark: '#FF6B47', light: '#E5482E' },
  Si: { dark: '#2DD4BF', light: '#0D9488' },
  Ar: { dark: '#8B7CFF', light: '#6366F1' },
  Kr: { dark: '#F472B6', light: '#DB2777' },
  Xe: { dark: '#38BDF8', light: '#0284C7' },
  Au: { dark: '#FBBF24', light: '#D97706' }
});

const GROUP_FALLBACK_PALETTE = Object.freeze({
  1: { dark: '#60A5FA', light: '#2563EB' },
  2: { dark: '#FB923C', light: '#EA580C' },
  13: { dark: '#34D399', light: '#059669' },
  14: { dark: '#F5B85B', light: '#B45309' },
  15: { dark: '#2DD4BF', light: '#0D9488' },
  16: { dark: '#38BDF8', light: '#0284C7' },
  17: { dark: '#A3E635', light: '#65A30D' },
  18: { dark: '#A78BFA', light: '#7C3AED' }
});

const ELEMENT_LOOKUP = (() => {
  const byName = new Map();
  const bySym = new Map();
  for (const el of IUPAC_ELEMENTS) {
    byName.set(el.en.toLowerCase(), el);
    bySym.set(el.sym.toLowerCase(), el);
    if (Array.isArray(el.aliases)) {
      for (const alias of el.aliases) byName.set(alias.toLowerCase(), el);
    }
  }
  return { byName, bySym };
})();

export function elementPaletteFor(el, theme = 'dark') {
  if (!el) return theme === 'light' ? '#C2653A' : '#E5986E';
  const pair = ELEMENT_PALETTE_BY_SYM[el.sym] || GROUP_FALLBACK_PALETTE[el.g] || { dark: '#38BDF8', light: '#0284C7' };
  return theme === 'light' ? pair.light : pair.dark;
}

export function normalizePeriodicEffortKey(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(?:xlow|extra[ _-]?low|极低|極低|最低)$/.test(s)) return 'xlow';
  if (s === '最高' || s === 'xhigh' || s === 'extra high' || s === 'extra-high' || s === 'extra_high' || s === 'extra' || s === 'max' || s === '极高' || s === '極高') return 'xhigh';
  if (s === 'high' || s === '高') return 'high';
  if (s === 'medium' || s === 'med' || s === '中') return 'medium';
  if (s === 'low' || s === 'minimal' || s === '低') return 'low';
  return '';
}

export function isOrchestratorLabel(label) {
  return /\borchestrator\b/i.test(String(label || ''));
}

export function parsePeriodicModelLabel(label) {
  const raw = String(label || '').trim();
  if (!raw) return { base: '', effort: '' };
  const paren = raw.match(/^(.*?)\s*[（(]([^)）]+)[)）]\s*$/);
  if (paren) {
    const eff = normalizePeriodicEffortKey(paren[2]);
    if (eff) return { base: paren[1].trim(), effort: eff };
    if (/^thinking$/i.test(paren[2].trim())) return { base: paren[1].trim(), effort: '' };
  }
  const suffix = raw.match(/^(.*?)(?:[\s_-]+)(xlow|xhigh|extra[\s_-]?(?:high|low)|high|medium|med|low|minimal|max|极低|極低|最低|极高|極高|最高|高|中|低)$/i);
  if (suffix) {
    const eff = normalizePeriodicEffortKey(suffix[2]);
    if (eff) return { base: suffix[1].trim(), effort: eff };
  }
  return { base: raw, effort: '' };
}

export function normalizeModelFamilyKey(label) {
  const raw = String(label || '').trim();
  if (!raw) return '';
  const stripped = raw.replace(/^[a-z0-9_.-]+\//i, '').trim();
  if (isOrchestratorLabel(stripped)) {
    const inner = stripped.match(/\(([^)]+)\)/);
    const planEl = inner ? matchPeriodicElement(inner[1]) : matchPeriodicElement(stripped);
    if (planEl) return 'orchestrator-' + planEl.en.toLowerCase();
    const planner = parsePeriodicModelLabel(stripped).base.replace(/\borchestrator\b/ig, '')
      .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    return planner ? ('orchestrator-' + planner).slice(0, 96) : 'orchestrator';
  }
  const { base } = parsePeriodicModelLabel(stripped);
  // Unversioned Gemini element names refer to the same models as their 4-series labels.
  const alias = (base || stripped).match(/^gemini[\s-]+(carbon|argon|neon|hydrogen|helix|helium)$/i);
  if (alias) return 'gemini-4-' + alias[1].toLowerCase();
  const clean = (base || stripped)
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9.+_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean.slice(0, 96);
}

// Matches Google/Gemini models naming a chemical element (e.g. "Gemini 4 Neon", "Gemini 5 Silicon").
// Avoids false positives on non-element words like "Lead" inside unrelated phrases by matching full
// element names on Gemini/Google models (or standalone element-named Antigravity entries).
export function matchPeriodicElement(label) {
  const raw = String(label || '').trim();
  if (!raw) return null;
  if (/\b(?:claude|gpt|openai|deepseek|qwen|llama|mistral|kimi|glm|minimax)\b/i.test(raw)) return null;
  const words = raw
    .replace(/[()/_-]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  for (let i = words.length - 1; i >= 0; i--) {
    const hit = ELEMENT_LOOKUP.byName.get(words[i]);
    if (hit) return hit;
  }
  return null;
}

export function elementBySymbol(sym) {
  return ELEMENT_LOOKUP.bySym.get(String(sym || '').trim().toLowerCase()) || null;
}

// The client reports each model's auto-compaction ceiling, not its raw capacity. The picker uses that
// same number as the composer ring, so both show one percentage and no preset sits above the ceiling.
export function knownPeriodicContextWindowTokens(reportedMaxTokens = 0) {
  const reported = Number.isFinite(reportedMaxTokens) && reportedMaxTokens > 0 ? Math.round(reportedMaxTokens) : 0;
  return reported || 1000000;
}

// groupedModels['gemini-4-neon'].defaultThinkingSuffix; the longest matching key wins, so "x-lite" is not read as "x".
export function serverDefaultEffort(groupedModels, modelId) {
  const id = String(modelId || '');
  const key = Object.keys(groupedModels || {}).filter(k => id === k || id.startsWith(`${k}-`)).sort((a, b) => b.length - a.length)[0];
  return String(groupedModels?.[key]?.defaultThinkingSuffix || '').toLowerCase();
}

// The effort a family opens with: the one in use if the family has it, else the server's default for that family, else High.
export function resolvePeriodicDefaultEffort(orderedEfforts = [], currentEffort = '', serverDefault = '') {
  for (const effort of [currentEffort, serverDefault, 'high']) if (effort && orderedEfforts.includes(effort)) return effort;
  return orderedEfforts[0] || '';
}

export function formatAutoCompactK(tok) {
  const n = Number(tok) || 0;
  if (n <= 0) return '';
  return n % 1000 === 0 ? String(n / 1000) : String(Number((n / 1000).toFixed(1)));
}

export function parseAutoCompactInput(raw, maxTokens = 0) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/,/g, '');
  if (!s || s === '0' || s === '0k' || s === 'off' || s === '关' || s === '关闭' || s === '關' || s === '關閉') return 0;
  let tok;
  if (s.endsWith('%')) {
    const pct = Number(s.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    if (pct <= 0) return 0;
    const cap = Number(maxTokens) > 0 ? Number(maxTokens) : 1000000;
    tok = Math.round((pct / 100) * cap);
  } else if (s.endsWith('m')) {
    const num = Number(s.slice(0, -1));
    if (!Number.isFinite(num)) return null;
    if (num <= 0) return 0;
    tok = Math.round(num * 1000000);
  } else if (s.endsWith('w') || s.endsWith('万') || s.endsWith('萬')) {
    const num = Number(s.slice(0, -1));
    if (!Number.isFinite(num)) return null;
    if (num <= 0) return 0;
    tok = Math.round(num * 10000);
  } else {
    const hasK = s.endsWith('k');
    const num = Number(hasK ? s.slice(0, -1) : s);
    if (!Number.isFinite(num)) return null;
    if (num <= 0) return 0;
    tok = !hasK && num > 2000 ? Math.round(num) : Math.round(num * 1000);
  }
  return Math.max(1000, Math.min(2000000, tok));
}

export function resolveModelAutoCompactThreshold(modelLabel, options = {}) {
  const map = options?.modelAutoCompactMap;
  const familyKey = normalizeModelFamilyKey(modelLabel);
  if (familyKey && map && typeof map === 'object') {
    const legacy = familyKey.startsWith('orchestrator-') && !matchPeriodicElement(modelLabel)
      ? 'orchestrator' : familyKey.replace(/^gemini-4-/, 'gemini-');
    const key = Object.hasOwn(map, familyKey) ? familyKey : legacy;
    const custom = Object.hasOwn(map, key) ? Number(map[key]) : NaN;
    if (Number.isFinite(custom) && custom >= 0) return custom;
  }
  // When the user switches back to the shared default, retain the independent value for
  // the next opt-in. Removing telemetry must not silently reactivate it.
  const fallback = Number(options?.periodicDefaultTokensCustomized === true
    ? options.periodicDefaultTokens : options?.autoCompactTokens) || 0;
  return fallback > 0 ? fallback : 0;
}

export function buildPeriodicModelCatalog(modelOptions = [], orchPlanners = [], executorLabel = '') {
  // Keep the original planner label for selection, thresholds and quota lookup.
  const executor = parsePeriodicModelLabel(executorLabel).base;
  const executorEl = matchPeriodicElement(executor);
  const compound = (label, planner) => {
    const plan = planner?.en || label.replace(/^Orchestrator\s*\((.+)\)$/i, '$1');
    const pair = planner && executorEl && planner.sym !== executorEl.sym;
    const named = !/^orchestrator$/i.test(plan);
    const display = (p, e) => 'Orchestrator (' + (named ? p + ' + ' : '') + e + ')';
    return {
      label,
      displayLabel: executor ? display(plan, executorEl?.en || executor) : label,
      shortLabel: executor ? 'Orchestrator (' + (named ? (planner?.sym || plan) + '+' : '') + (executorEl?.sym || executor) + ')' : label,
      atoms: pair ? [planner.sym, executorEl.sym] : null
    };
  };
  const byFamily = new Map();
  const ensure = (familyKey, seed) => {
    let entry = byFamily.get(familyKey);
    if (!entry) {
      entry = {
        familyKey,
        kind: seed.kind,
        element: seed.element || null,
        label: seed.label,
        displayLabel: seed.displayLabel || seed.label,
        shortLabel: seed.shortLabel || seed.label,
        efforts: new Map(),
        defaultOption: seed.defaultOption || null,
        isNew: Boolean(seed.isNew),
        atoms: seed.atoms || null
      };
      byFamily.set(familyKey, entry);
    }
    return entry;
  };

  for (const opt of Array.isArray(modelOptions) ? modelOptions : []) {
    if (!opt || typeof opt !== 'object') continue;
    const rawLabel = String(opt.label || opt.displayName || opt.modelId || '').trim();
    if (!rawLabel) continue;
    const isOrch = isOrchestratorLabel(rawLabel) || isOrchestratorLabel(opt.modelId);
    if (isOrch) {
      const planEl = matchPeriodicElement(rawLabel);
      const key = normalizeModelFamilyKey(rawLabel);
      const entry = ensure(key, {
        kind: 'compound',
        ...compound(rawLabel, planEl),
        defaultOption: opt,
        isNew: Boolean(opt.isNew || opt.badge)
      });
      const parsed = parsePeriodicModelLabel(rawLabel);
      if (parsed.effort && !entry.efforts.has(parsed.effort)) entry.efforts.set(parsed.effort, opt);
      if (!entry.defaultOption) entry.defaultOption = opt;
      continue;
    }

    const parsed = parsePeriodicModelLabel(rawLabel);
    const baseName = parsed.base || rawLabel;
    const key = normalizeModelFamilyKey(baseName);
    if (!key) continue;
    const el = matchPeriodicElement(baseName);
    const entry = ensure(key, {
      kind: el ? 'element' : 'external',
      element: el,
      label: baseName,
      shortLabel: el ? el.en : baseName.replace(/^Claude\s+/i, ''),
      defaultOption: opt,
      isNew: Boolean(opt.isNew || opt.badge)
    });
    if (parsed.effort && !entry.efforts.has(parsed.effort)) {
      entry.efforts.set(parsed.effort, opt);
    }
    if (opt.isNew || opt.badge) entry.isNew = true;
    if (!entry.defaultOption) entry.defaultOption = opt;
  }

  // Expose additional Orchestrator planner choices when Antigravity provides orchestratorPlanners.
  if (Array.isArray(orchPlanners) && orchPlanners.length) {
    for (const planner of orchPlanners) {
      const pLabel = String(planner?.label || '').trim();
      const planEl = matchPeriodicElement(pLabel);
      if (!planEl) continue;
      const key = `orchestrator-${planEl.en.toLowerCase()}`;
      const entry = ensure(key, {
        kind: 'compound',
        ...compound('Orchestrator (' + planEl.en + ')', planEl),
        defaultOption: planner,
        isNew: true
      });
      // A native option and a planner can describe the same model. Never
      // pass an ordinary model option to the planner selector.
      if (entry.defaultOption !== planner && !entry.isOrchPlanner) continue;
      entry.isOrchPlanner = true;
      const parsed = parsePeriodicModelLabel(pLabel);
      if (parsed.effort && !entry.efforts.has(parsed.effort)) entry.efforts.set(parsed.effort, planner);
    }
  }

  const elements = [];
  const compounds = [];
  const externals = [];
  for (const entry of byFamily.values()) {
    const orderedEfforts = PERIODIC_EFFORT_ORDER.filter(k => entry.efforts.has(k));
    const item = {
      ...entry,
      orderedEfforts,
      maxTokens: knownPeriodicContextWindowTokens()
    };
    byFamily.set(entry.familyKey, item);
    if (entry.kind === 'element') elements.push(item);
    else if (entry.kind === 'compound') compounds.push(item);
    else externals.push(item);
  }
  elements.sort((a, b) => (a.element?.z || 999) - (b.element?.z || 999));
  const maxPeriod = Math.max(4, ...elements.map(e => e.element?.p || 4));
  return { elements, compounds, externals, byFamily, maxPeriod };
}

export const __periodicModelsHelpers = Object.freeze({
  PERIODIC_EFFORT_ORDER,
  IUPAC_ELEMENTS,
  elementPaletteFor,
  normalizePeriodicEffortKey,
  isOrchestratorLabel,
  parsePeriodicModelLabel,
  normalizeModelFamilyKey,
  matchPeriodicElement,
  elementBySymbol,
  knownPeriodicContextWindowTokens,
  serverDefaultEffort,
  resolvePeriodicDefaultEffort,
  formatAutoCompactK,
  parseAutoCompactInput,
  resolveModelAutoCompactThreshold,
  buildPeriodicModelCatalog
});
