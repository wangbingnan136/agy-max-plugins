// A local observation window, never a server expiry or a cache-validity claim.
export const CACHE_WINDOW_MS = 300_000;
export const CARBON_CACHE_WINDOW_MS = 120_000;
export const CACHE_TTL_TIERS_MS = [300_000, 480_000, 900_000, 1_800_000, 3_600_000];
export const CACHE_EXPIRING_MS = 90_000;
export const KEEPALIVE_INTERVAL_MS = 255_000;
export const KEEPALIVE_DEADLINE_MS = 290_000;
export const KEEPALIVE_TYPING_GUARD_MS = 15_000;
export const KEEPALIVE_MAX_PINGS = 3;
export const KEEPALIVE_MAX_SESSIONS = 5;
export const HOT_COMPACT_MAX_SESSIONS = 5;
export const HOT_COMPACT_TOTAL_MS = 1_020_000;
export const KEEPALIVE_MIN_CONTEXT_TOKENS = 150_000;
export const HOT_COMPACT_MIN_CONTEXT_TOKENS = 280_000;
export const LARGE_INLINE_LOG_TOKENS = 8_000;
export const KEEPALIVE_MIN_HIT_PERCENT = 50;
export const KEEPALIVE_MIN_QUOTA_FRACTION = 0.15;

const CACHE_SAFE_TIERS_MS = [90_000, 120_000, 180_000, 240_000, 300_000, 480_000, 900_000, 1_800_000, 3_600_000];
const CACHE_SURVIVAL_BANDS_MS = [
  [60_000, 120_000],
  [120_000, 180_000],
  [180_000, 240_000],
  [240_000, 300_000],
  [300_000, 480_000],
  [480_000, 900_000],
  [900_000, 1_800_000],
  [1_800_000, 3_600_000]
];
const CALIBRATION_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const SAFE_HIT_RATE_TARGET = 0.88;
const MIN_BAND_SAMPLES = 5;
const GEMINI_MAX_SAFE_WINDOW_MS = 300_000;
const CLAUDE_MAX_SAFE_WINDOW_MS = 3_600_000;
const CACHE_TTL_POOL_MEMO = typeof WeakMap === 'function' ? new WeakMap() : null;

export function normalizeCacheModelKey(label = '') {
  const raw = String(label || '').trim();
  if (!raw) return '';
  let id = raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-(?:low|medium|high|xhigh|extra-high|max|minimal|thinking|fast)$/i, '');
  id = id.replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, '$1-$2');
  id = id.replace(/^orchestrator-/, '');
  return id;
}

function isCacheCompactionEvent(r) {
  return Boolean(r && (r.kind === 'compaction' || r.role === 'compaction'));
}

const CACHE_AUXILIARY_KINDS = new Set([
  'checkpoint', 'title', 'summary', 'side', 'keepalive', 'auxiliary',
  'web_search', 'web_fetch', 'passthrough', 'one_shot', 'oneshot', 'tool_helper'
]);

function isCacheAuxiliaryEvent(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.auxiliary === true || r.sideDispatch === true || r.oneShot === true || r.passthrough === true) return true;
  const kind = typeof r.kind === 'string' ? r.kind.trim().toLowerCase() : '';
  const role = typeof r.role === 'string' ? r.role.trim().toLowerCase() : '';
  return CACHE_AUXILIARY_KINDS.has(kind) || CACHE_AUXILIARY_KINDS.has(role);
}

const CJK_CHAR_RE = /[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g;

// Compare token budgets token-vs-token instead of raw chars so ASCII/code is not cut prematurely.
export function estimateCjkAwareTokens(text = '') {
  const str = typeof text === 'string' ? text : String(text ?? '');
  if (!str) return 0;
  const cjkMatches = str.match(CJK_CHAR_RE);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const nonCjkChars = Math.max(0, str.length - cjkChars);
  return Math.ceil(cjkChars + nonCjkChars / 4);
}

function isUsableCacheRequest(r) {
  if (!r || typeof r !== 'object' || r.error || r.status === 'error') return false;
  if (!Number.isFinite(r.timestampMs) || r.timestampMs <= 0) return false;
  return (Number(r.inputTokens) || 0) + (Number(r.cacheReadTokens) || 0) > 0;
}

function cacheRequestAccount(r) {
  return String(r?.accountEmail || r?.accountKey || '').trim().toLowerCase();
}

function cacheConversationId(r) {
  return String(r?.conversationId || r?.cascadeId || '').trim();
}

function compareCacheOrder(left, right) {
  return left.timestampMs - right.timestampMs || String(left.id || '').localeCompare(String(right.id || ''));
}

export function defaultModelCacheWindowMs(model = '') {
  const key = normalizeCacheModelKey(model);
  if (!key || !/gemini|claude/i.test(key)) return null;
  if (key.includes('carbon')) return CARBON_CACHE_WINDOW_MS;
  return CACHE_WINDOW_MS;
}

function maxModelSafeWindowMs(modelKey = '') {
  return /gemini/i.test(modelKey) ? GEMINI_MAX_SAFE_WINDOW_MS : CLAUDE_MAX_SAFE_WINDOW_MS;
}

function snapDownToSafeTier(limitMs) {
  const snapped = CACHE_SAFE_TIERS_MS.filter(t => t <= limitMs);
  return snapped.length ? snapped[snapped.length - 1] : CACHE_SAFE_TIERS_MS[0];
}

function collectModelCacheGaps(requests = [], targetKey = '') {
  const buckets = new Map();
  if (!Array.isArray(requests) || requests.length < 2) return buckets;
  let latestTs = 0;
  for (const r of requests) {
    if (r && Number.isFinite(r.timestampMs) && r.timestampMs > latestTs) latestTs = r.timestampMs;
  }
  if (latestTs <= 0) return buckets;
  const cutoffTs = latestTs - CALIBRATION_LOOKBACK_MS;
  const ordered = requests
    .filter(r => r && Number.isFinite(r.timestampMs) && r.timestampMs > 0 && r.timestampMs >= cutoffTs)
    .slice()
    .sort(compareCacheOrder);

  const lastByConv = new Map();
  const seenPairs = new Set();
  for (const r of ordered) {
    const convKey = cacheConversationId(r) || '__single__';
    if (isCacheAuxiliaryEvent(r)) continue;
    // Never bridge across compactions, errors, canceled 0-token turns, or retried turns.
    if (isCacheCompactionEvent(r) || !isUsableCacheRequest(r) || (Number(r.retries) || 0) > 0) {
      lastByConv.delete(convKey);
      continue;
    }
    const modelKey = normalizeCacheModelKey(r.model);
    const account = cacheRequestAccount(r);
    const inTok = Number(r.inputTokens) || 0;
    const cacheTok = Number(r.cacheReadTokens) || 0;
    const totalIn = inTok + cacheTok;
    const hitPercent = (cacheTok / totalIn) * 100;
    const prev = lastByConv.get(convKey);
    if (
      prev
      && modelKey
      && (!targetKey || modelKey === targetKey)
      && prev.modelKey === modelKey
      && /gemini|claude/i.test(modelKey)
    ) {
      const gapMs = r.timestampMs - prev.timestampMs;
      const sameAccount = !prev.account || !account || prev.account === account;
      const intactPrefix = prev.totalIn >= 4_000 && totalIn >= 4_000 && totalIn >= prev.totalIn * 0.85;
      // Reverted keep-alive pings warm prev's assistant reply too (cacheTok > prev.totalIn); skip to prevent self-poisoning.
      const notPingPoisoned = cacheTok <= prev.totalIn + 16;
      if (sameAccount && intactPrefix && notPingPoisoned && gapMs >= 10_000 && gapMs <= 7_200_000) {
        const pairSig = `${Math.round(prev.timestampMs)}:${Math.round(r.timestampMs)}:${modelKey}:${inTok}:${cacheTok}`;
        if (!seenPairs.has(pairSig)) {
          seenPairs.add(pairSig);
          const retention = cacheTok / prev.totalIn;
          let b = buckets.get(modelKey);
          if (!b) {
            b = { warmGaps: [], coldGaps: [] };
            buckets.set(modelKey, b);
          }
          if ((retention >= 0.7 || hitPercent >= 70) && cacheTok >= 2_000) {
            b.warmGaps.push(gapMs);
          } else if (retention < 0.35 && hitPercent < 35 && gapMs >= 60_000 && (prev.totalIn >= 8_000 || prev.cacheRead >= 2_000)) {
            b.coldGaps.push(gapMs);
          }
        }
      }
    }
    lastByConv.set(convKey, { timestampMs: r.timestampMs, modelKey, account, totalIn, cacheRead: cacheTok, hitPercent });
  }
  return buckets;
}

function resolveEffectiveCacheTtlWindow(resolvedBase, modelKey, warmGaps, coldGaps, prior = null) {
  const maxCapMs = maxModelSafeWindowMs(modelKey);
  const cappedBase = Math.min(resolvedBase, maxCapMs);
  const priorSamples = (Number(prior?.warmSamples) || 0) + (Number(prior?.coldSamples) || 0);
  const localSamples = warmGaps.length + coldGaps.length;
  const maxWarm = Math.max(Number(prior?.maxWarmGapMs) || 0, ...(warmGaps.length ? warmGaps : [0]));
  const allColds = [...(Number(prior?.minColdGapMs) > 0 ? [Number(prior.minColdGapMs)] : []), ...coldGaps];
  const minCold = allColds.length ? Math.min(...allColds) : 0;

  if (prior && Number.isFinite(prior.windowMs) && prior.windowMs > 0 && priorSamples >= Math.max(1, localSamples)) {
    let effectiveMs = Math.min(prior.windowMs, maxCapMs);
    let source = prior.source || (effectiveMs !== cappedBase ? 'learned' : 'default');
    const earlyLocalColds = coldGaps.filter(g => g < effectiveMs * 0.92);
    if (earlyLocalColds.length >= 2) {
      const localMinCold = Math.min(...earlyLocalColds);
      const localWarmAbove = warmGaps.filter(g => g >= localMinCold * 0.85 && g <= effectiveMs).length;
      if (localWarmAbove / (localWarmAbove + earlyLocalColds.length) < SAFE_HIT_RATE_TARGET) {
        effectiveMs = Math.min(effectiveMs, snapDownToSafeTier(localMinCold * 0.92));
        source = 'tightened';
      }
    }
    return {
      windowMs: effectiveMs,
      baseWindowMs: cappedBase,
      source,
      warmSamples: Number(prior.warmSamples) || warmGaps.length,
      coldSamples: Number(prior.coldSamples) || coldGaps.length,
      maxWarmGapMs: Math.round(maxWarm),
      minColdGapMs: Math.round(minCold)
    };
  }

  let effectiveMs = cappedBase;
  let source = 'default';

  let bandChecked = false;
  let lastSafeHi = null;
  let hitCliff = false;
  for (const [lo, hi] of CACHE_SURVIVAL_BANDS_MS) {
    if (hi > maxCapMs) break;
    let w = 0;
    let c = 0;
    for (const g of warmGaps) if (g >= lo && g < hi) w++;
    for (const g of coldGaps) if (g >= lo && g < hi) c++;
    const n = w + c;
    if (n >= MIN_BAND_SAMPLES) {
      bandChecked = true;
      if (w / n >= SAFE_HIT_RATE_TARGET) {
        lastSafeHi = hi;
      } else {
        hitCliff = true;
        effectiveMs = lastSafeHi ?? snapDownToSafeTier(lo);
        source = effectiveMs < cappedBase ? 'tightened' : 'learned';
        break;
      }
    }
  }

  if (!hitCliff && bandChecked && lastSafeHi != null) {
    if (lastSafeHi > effectiveMs) {
      effectiveMs = Math.min(maxCapMs, lastSafeHi);
    }
    source = 'learned';
  }

  if (!hitCliff) {
    const warmsAbove = warmGaps.filter(g => g > effectiveMs * 1.05).sort((a, b) => a - b);
    if (warmsAbove.length >= 2 && effectiveMs < maxCapMs) {
      const coldsAbove = coldGaps.filter(g => g > effectiveMs * 0.92 && g <= warmsAbove[warmsAbove.length - 1]).length;
      if (warmsAbove.length / (warmsAbove.length + coldsAbove) >= SAFE_HIT_RATE_TARGET) {
        const conservativeWarm = warmsAbove[warmsAbove.length - 2];
        const promoted = CACHE_SAFE_TIERS_MS.find(t => t >= conservativeWarm && t <= maxCapMs) ?? maxCapMs;
        if (promoted > effectiveMs) {
          effectiveMs = promoted;
          source = 'learned';
        }
      }
    }

    const earlyColds = coldGaps.filter(g => g < effectiveMs * 0.92 && (lastSafeHi == null || g >= lastSafeHi));
    if (earlyColds.length > 0) {
      const earliestCold = Math.min(...earlyColds);
      const warmsNear = warmGaps.filter(g => g >= earliestCold * 0.85 && g <= effectiveMs).length;
      if (warmsNear / (warmsNear + earlyColds.length) < SAFE_HIT_RATE_TARGET) {
        const floorMs = lastSafeHi ?? CACHE_SAFE_TIERS_MS[0];
        const tightened = Math.max(floorMs, snapDownToSafeTier(earliestCold * 0.92));
        if (tightened < effectiveMs) {
          effectiveMs = tightened;
          source = 'tightened';
        }
      }
    }
  }

  return {
    windowMs: effectiveMs,
    baseWindowMs: cappedBase,
    source,
    warmSamples: warmGaps.length,
    coldSamples: coldGaps.length,
    maxWarmGapMs: Math.round(maxWarm),
    minColdGapMs: Math.round(minCold)
  };
}

export function buildModelCacheTtlMap(requests = []) {
  if (!Array.isArray(requests) || !requests.length) return {};
  const memo = CACHE_TTL_POOL_MEMO?.get(requests);
  if (memo?.rows.length === requests.length && requests.every((row, index) => {
    const saved = memo.rows[index];
    return saved.timestampMs === row?.timestampMs && saved.id === row?.id && saved.model === row?.model
      && saved.input === row?.inputTokens && saved.read === row?.cacheReadTokens && saved.retries === row?.retries
      && saved.conversation === (row?.conversationId || row?.cascadeId) && saved.account === (row?.accountEmail || row?.accountKey)
      && saved.kind === row?.kind && saved.role === row?.role && saved.auxiliary === row?.auxiliary
      && saved.side === row?.sideDispatch && saved.error === Boolean(row?.error) && saved.status === row?.status;
  })) return memo.map;
  const buckets = collectModelCacheGaps(requests);
  const out = {};
  for (const [modelKey, b] of buckets.entries()) {
    const baseMs = defaultModelCacheWindowMs(modelKey) ?? CACHE_WINDOW_MS;
    out[modelKey] = resolveEffectiveCacheTtlWindow(baseMs, modelKey, b.warmGaps, b.coldGaps);
  }
  const hits = firstCacheHits(requests);
  if (hits.size) out.$firstHits = Object.fromEntries(hits);
  const rows = requests.map(row => ({
    timestampMs: row?.timestampMs, id: row?.id, model: row?.model, input: row?.inputTokens, read: row?.cacheReadTokens,
    retries: row?.retries, conversation: row?.conversationId || row?.cascadeId, account: row?.accountEmail || row?.accountKey,
    kind: row?.kind, role: row?.role, auxiliary: row?.auxiliary, side: row?.sideDispatch, error: Boolean(row?.error), status: row?.status
  }));
  CACHE_TTL_POOL_MEMO?.set(requests, { rows, map: out });
  return out;
}

export function calibrateModelCacheTtl(requests = [], model = '', { baseWindowMs = null, prior = null } = {}) {
  const targetKey = normalizeCacheModelKey(model);
  const resolvedBase = Number.isFinite(baseWindowMs) && baseWindowMs > 0
    ? baseWindowMs
    : defaultModelCacheWindowMs(model);
  if (resolvedBase == null) {
    return { windowMs: null, baseWindowMs: null, source: 'unknown', warmSamples: 0, coldSamples: 0, maxWarmGapMs: 0, minColdGapMs: 0 };
  }
  if (!targetKey) {
    return { windowMs: resolvedBase, baseWindowMs: resolvedBase, source: 'default', warmSamples: 0, coldSamples: 0, maxWarmGapMs: 0, minColdGapMs: 0 };
  }
  if (!Array.isArray(requests) || requests.length < 2) {
    return prior
      ? resolveEffectiveCacheTtlWindow(resolvedBase, targetKey, [], [], prior)
      : { windowMs: resolvedBase, baseWindowMs: resolvedBase, source: 'default', warmSamples: 0, coldSamples: 0, maxWarmGapMs: 0, minColdGapMs: 0 };
  }
  const b = collectModelCacheGaps(requests, targetKey).get(targetKey) || { warmGaps: [], coldGaps: [] };
  return resolveEffectiveCacheTtlWindow(resolvedBase, targetKey, b.warmGaps, b.coldGaps, prior);
}

// This module is also inlined into the window. Keep model aliases and rate selection
// here so the browser and the server use the same pure functions without filesystem imports.
export function modelKey(label) { return String(label||'').toLowerCase().replace(/\([^)]*\)/g,'').trim().replace(/\s+/g,'-').replace(/(claude-(?:opus|sonnet|haiku|fable)-\d+)\.(\d+)/,'$1-$2'); }
// Standalone API 4 installs may not have the host resolver yet. Use the
// executor attached to this generation, never the current picker selection.
export function executorLabel(request) {
  const raw = String(request?.model || '').trim();
  if (request?.role !== 'execution' || (raw && !/^(?:gemini[ -]pro[ -])?orchestrator\b/i.test(raw))) return raw;
  const resolve = globalThis.__agyDashboard?.resolveRequestModel;
  if (typeof resolve === 'function') return resolve(request);
  for (const value of [request.executionModelName, request.responseModel, request.responseModelFull]) {
    if (typeof value === 'string' && value.trim() && !/^(?:orchestrator\b|gemini[ -]pro[ -]orchestrator\b|MODEL_PLACEHOLDER_)/i.test(value.trim())) return value.trim();
  }
  const id = Number(request.executionModelEnum || request.modelEnum);
  if (!id) return raw;
  if ([1400, 1401, 1402].includes(id)) return 'Claude Opus 5.5';
  if ([1403, 1404, 1405].includes(id)) return 'Claude Sonnet 5.5';
  if ([1417, 1418, 1419].includes(id)) return 'Gemini Argon';
  if ([1427, 1437, 1438].includes(id)) return 'Gemini Carbon';
  if ([1525, 1526, 1527, 1528, 1530, 1669].includes(id)) return 'Gemini Hydrogen';
  if ([1532, 1533, 1534, 1535].includes(id)) return 'Gemini Neon';
  if ([1556, 1557, 1558, 1559].includes(id)) return 'Gemini Helium';
  return id === 1026 ? 'Claude Opus 4.6' : id === 1035 ? 'Claude Sonnet 4.6' : 'model-' + id;
}

export function pricingKey(request) {
  const raw = executorLabel(request);
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*3(?:\b|[-_])/i.test(raw)) return 'gemini-nano-banana-3';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2[.-]1(?:\b|[-_])/i.test(raw)) return 'gemini-nano-banana-2.1';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2[\s-]*lite(?:\b|[-_])/i.test(raw)) return 'gemini-3.1-flash-lite-image';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*2(?:\b|[-_])/i.test(raw)) return 'gemini-3.1-flash-image';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana[\s-]*pro(?:\b|[-_])/i.test(raw)) return 'gemini-3-pro-image';
  if (/^(?:gemini[\s-]*)?nano[\s-]*banana(?:\b|[-_])/i.test(raw)) return 'gemini-2.5-flash-image';
  if (/^gemini-flash-worker-agy$/i.test(raw)) return 'gemini-4-hydrogen';
  if (/^gemini-(?:4-)?neon-worker-agy$/i.test(raw)) return 'gemini-4-neon';
  if (/^gemini-pro-(?:default|agent|b)$/i.test(raw)) return 'gemini-3.1-pro';
  if (/^gemini-3-flash-(?:[abd]|agent)$/i.test(raw)) return 'gemini-3.5-flash';
  if (/^gemini-3-flash-c$/i.test(raw)) return 'gemini-3-flash';
  if (/^gemini-3\.8-flash-n$/i.test(raw)) return 'gemini-3.8-flash';
  if (/^gemini-3\.7-flash-safety-le$/i.test(raw)) return 'gemini-3.7-flash';
  if (/orchestrator/i.test(raw)) {
    if (request?.role === 'execution' && /^orchestrator\b/i.test(raw)) return 'gemini-4-hydrogen';
    const claude = raw.match(/(?:claude[\s-]*)?(opus|sonnet|haiku|fable)[\s-]*(\d+)(?:[.-](\d+))?/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}${claude[3] ? `-${claude[3]}` : ''}`;
    const gFlash = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*flash/i);
    if (gFlash) return `gemini-${gFlash[1]}-flash`;
    if (/helium/i.test(raw)) return 'gemini-helium';
    if (/helix/i.test(raw)) return 'gemini-4-helix';
    if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
    if (/neon/i.test(raw)) return 'gemini-4-neon';
    if (/argon/i.test(raw)) return 'gemini-4-argon';
    if (/carbon/i.test(raw)) return 'gemini-4-carbon';
    const leftover = raw.replace(/^orchestrator\b/i, '').replace(/\((?:low|medium|high|xhigh|extra\s+high|max|minimal|thinking)\)/gi, ' ').replace(/\b(?:low|medium|high|xhigh|max|minimal|thinking)\b/gi, ' ').replace(/[\s()_-]+/g, ' ').trim();
    if (leftover) return modelKey(raw);
    if (request?.role === 'execution') return 'gemini-4-hydrogen';
    return 'gemini-4-carbon';
  }
  const flashLow = raw.match(/^gemini[\s-]*(3\.[678])[\s-]*flash[\s-]*(?:\(\s*low\s*\)|-low)$/i);
  if (flashLow) return `gemini-${flashLow[1]}-flash-low`;
  if (/^gemini[\s-]*3\.5[\s-]*flash[\s-]*(?:\(\s*extra[\s-]*low\s*\)|-extra-low)$/i.test(raw)) return 'gemini-3.5-flash-extra-low';
  const bareClaude = raw.match(/^(opus|sonnet|haiku|fable)[\s-]+(\d+)(?:[.-](\d+))?(?:\b|\s|\()/i);
  if (bareClaude) return `claude-${bareClaude[1].toLowerCase()}-${bareClaude[2]}${bareClaude[3] ? `-${bareClaude[3]}` : ''}`;
  const codename = raw.match(/^gemini-(hydrogen|neon|helix)(?=-|$)/i);
  if (codename) return `gemini-4-${codename[1].toLowerCase()}`;
  return modelKey(raw);
}

export function geminiPriceAlias(key) {
  const hit = /^gemini-(4-)?(carbon|argon|neon|hydrogen|helix|helium)(?=-|$)/.exec(key);
  if (!hit) return '';
  return hit[1] ? key.replace('gemini-4-', 'gemini-') : key.replace('gemini-', 'gemini-4-');
}

export function findTelemetryRate(request, rates) {
  if (!request || !Array.isArray(rates) || !rates.length) return null;
  const key = pricingKey(request);
  if (!key) return null;
  const findRate = target => {
    let rate = rates.find(r => r && target === r.model);
    if (!rate) {
      let bestLen = -1;
      for (const r of rates) {
        if (r && typeof r.model === 'string' && target.startsWith(r.model + '-') && r.model.length > bestLen) {
          rate = r;
          bestLen = r.model.length;
        }
      }
    }
    return rate || null;
  };
  const rate = findRate(key) || findRate(geminiPriceAlias(key));
  return rate || null;
}

export function activeTelemetryRate(request, rates) {
  const rate = findTelemetryRate(request, rates);
  if (!rate) return null;
  const date = Number.isFinite(request.timestampMs) ? new Date(request.timestampMs).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  return rate.until && date >= rate.until ? rate.next : rate;
}

export function cacheRatesForLatest(requests, rates) {
  const latest = Array.isArray(requests) ? latestCacheRequest(requests) : null;
  const rate = findTelemetryRate(latest, rates);
  return rate ? [rate] : [];
}

function estimateDropExtraCost(request, missedTokens, rates) {
  if (!(missedTokens > 0)) return null;
  const active = activeTelemetryRate(request, rates);
  if (!active || !Number.isFinite(active.input) || !Number.isFinite(active.cache) || active.input <= active.cache) return null;
  const extra = (missedTokens * (active.input - active.cache)) / 1e6;
  return Number.isFinite(extra) && extra > 0 ? extra : null;
}

function firstCacheHits(requests, calibration = null) {
  const hits = new Map(Object.entries(calibration?.$firstHits || {}));
  for (const row of requests) {
    if (!(Number(row?.cacheReadTokens) > 0) || !isUsableCacheRequest(row) || isCacheAuxiliaryEvent(row) || isCacheCompactionEvent(row)) continue;
    const key = normalizeCacheModelKey(row.model);
    if (!key || (hits.has(key) && compareCacheOrder(hits.get(key), row) <= 0)) continue;
    hits.set(key, { timestampMs: row.timestampMs, id: String(row.id || '') });
  }
  return hits;
}

export function attributeCacheDrop(requests = [], { conversationId = '', windowMs = CACHE_WINDOW_MS, rates = null, calibrationRequests = null } = {}) {
  if (!Array.isArray(requests) || requests.length < 2) return null;
  const cid = typeof conversationId === 'string' ? conversationId.trim() : '';
  const scoped = cid ? requests.filter(r => cacheConversationId(r) === cid) : requests;
  if (scoped.length < 2) return null;

  const ordered = scoped
    .filter(r => r && Number.isFinite(r.timestampMs) && r.timestampMs > 0 && (isCacheCompactionEvent(r) || (isUsableCacheRequest(r) && !isCacheAuxiliaryEvent(r))))
    .slice()
    .sort(compareCacheOrder);

  let cur = null;
  let prev = null;
  let sawCompaction = false;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const item = ordered[i];
    if (isCacheCompactionEvent(item)) {
      if (cur && !prev) sawCompaction = true;
      continue;
    }
    if (!cur) cur = item;
    else {
      prev = item;
      break;
    }
  }
  if (!cur || !prev) return null;
  const calibration = Array.isArray(calibrationRequests) ? buildModelCacheTtlMap(calibrationRequests) : calibrationRequests;
  return compareCachePair(prev, cur, sawCompaction, windowMs, rates, firstCacheHits(requests, calibration));
}

function compareCachePair(prev, cur, sawCompaction, windowMs, rates, cachedModels) {

  const curIn = Number(cur.inputTokens) || 0;
  const curCache = Number(cur.cacheReadTokens) || 0;
  const curTotal = curIn + curCache;
  const curHit = Math.round((curCache / curTotal) * 1000) / 10;

  const prevIn = Number(prev.inputTokens) || 0;
  const prevCache = Number(prev.cacheReadTokens) || 0;
  const prevTotal = prevIn + prevCache;
  const prevHit = Math.round((prevCache / prevTotal) * 1000) / 10;
  const gapMs = Math.max(0, cur.timestampMs - prev.timestampMs);

  if (curHit >= 50) return null;
  if (!sawCompaction && curTotal < 4_000) return null;
  if (!sawCompaction && prevCache >= 4_000 && curCache >= prevCache * 0.5) return null;

  const isDrop = Boolean(
    (sawCompaction && curHit < 50)
    || (prevTotal >= 8_000 && prevHit >= 50 && curHit < 35 && curCache < prevCache * 0.5)
    || (prevCache >= 4_000 && curCache === 0)
    || (prevTotal >= 16_000 && curCache === 0 && curTotal >= 4_000)
  );
  if (!isDrop) return null;

  const prevModelKey = normalizeCacheModelKey(prev.model);
  const curModelKey = normalizeCacheModelKey(cur.model);
  const firstHit = cachedModels.get(curModelKey);
  if (!prevCache && (!firstHit || compareCacheOrder(firstHit, cur) > 0)) return null;
  const prevAccount = cacheRequestAccount(prev);
  const curAccount = cacheRequestAccount(cur);
  const effWindow = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : CACHE_WINDOW_MS;
  const ttlThresholdMs = Math.max(90_000, Math.round(effWindow * 0.85));

  let cause = 'prefix_changed';
  if (sawCompaction || (prevTotal >= 8_000 && curTotal < prevTotal * 0.65)) {
    cause = 'compacted';
  } else if (prevAccount && curAccount && prevAccount !== curAccount) {
    cause = 'account_switch';
  } else if (prevModelKey && curModelKey && prevModelKey !== curModelKey) {
    cause = 'model_switch';
  } else if (gapMs >= ttlThresholdMs) {
    cause = 'ttl_expired';
  } else if (!prevCache && !curCache) {
    cause = 'missed';
  }

  const missedTokens = cause === 'compacted' ? 0 : Math.max(0, Math.min(curTotal, prevTotal) - curCache);
  const extraCostUsd = cause === 'compacted' ? null : estimateDropExtraCost(cur, missedTokens, rates);

  return {
    cause,
    kind: cause,
    ...(cause === 'prefix_changed' && cur.foldedWithMerge === true ? { detail: 'post_fold_merge' } : {}),
    effWindowMs: effWindow,
    gapMs,
    prevHit,
    curHit,
    prevCache,
    curCache,
    prevTotalIn: prevTotal,
    curTotalIn: curTotal,
    missedTokens,
    extraCostUsd,
    prevModel: prev.model || '',
    curModel: cur.model || '',
    prevAccount,
    curAccount,
    timestampMs: cur.timestampMs
  };
}

export function annotateCacheDrops(requests = [], calibrationRequests = null, rates = null) {
  const drops = new Map();
  if (!Array.isArray(requests) || requests.length < 2) return drops;
  const ttlMap = calibrationRequests && !Array.isArray(calibrationRequests)
    ? calibrationRequests : buildModelCacheTtlMap(calibrationRequests?.length ? calibrationRequests : requests);
  const cachedModels = firstCacheHits(requests, ttlMap);
  const byConv = new Map();
  for (const r of requests) {
    if (!r || !Number.isFinite(r.timestampMs) || r.timestampMs <= 0) continue;
    const cid = cacheConversationId(r);
    if (!cid) continue;
    if (!isCacheCompactionEvent(r) && (!isUsableCacheRequest(r) || isCacheAuxiliaryEvent(r))) continue;
    let list = byConv.get(cid);
    if (!list) { list = []; byConv.set(cid, list); }
    list.push(r);
  }
  for (const list of byConv.values()) {
    if (list.length < 2) continue;
    list.sort(compareCacheOrder);
    let prev = null;
    let sawCompaction = false;
    for (const cur of list) {
      if (isCacheCompactionEvent(cur)) {
        if (prev) sawCompaction = true;
        continue;
      }
      if (!prev) {
        prev = cur;
        sawCompaction = false;
        continue;
      }
      const key = normalizeCacheModelKey(cur.model);
      const windowMs = ttlMap[key]?.windowMs ?? defaultModelCacheWindowMs(cur.model) ?? CACHE_WINDOW_MS;
      const drop = compareCachePair(prev, cur, sawCompaction, windowMs, rates, cachedModels);
      if (drop && cur.id) drops.set(cur.id, drop);
      prev = cur;
      sawCompaction = false;
    }
  }
  return drops;
}

function latestCacheRequest(pool) {
  return pool
    .filter(r => isUsableCacheRequest(r) && !isCacheCompactionEvent(r) && !isCacheAuxiliaryEvent(r))
    .reduce((last, row) => !last || compareCacheOrder(row, last) >= 0 ? row : last, null);
}

export function cacheObservation(requests = [], now = Date.now(), conversationId = '', calibrationRequests = null, rates = null) {
  const cid = typeof conversationId === 'string' ? conversationId.trim() : '';
  const scoped = cid
    ? requests.filter(r => cacheConversationId(r) === cid)
    : requests;
  const pool = cid && !scoped.length ? [] : (cid ? scoped : requests);
  const latest = latestCacheRequest(pool);
  if (!latest) return null;
  const ageMs = now - latest.timestampMs;
  if (ageMs < 0) return null;
  const total = (Number(latest.inputTokens) || 0) + (Number(latest.cacheReadTokens) || 0);
  const calibration = Array.isArray(calibrationRequests) ? buildModelCacheTtlMap(calibrationRequests) : calibrationRequests;
  const prior = calibration?.[normalizeCacheModelKey(latest.model)] || null;
  const ttl = calibrateModelCacheTtl(pool, latest.model, { prior });
  const windowMs = ttl.windowMs;
  const dropAttribution = windowMs == null ? null : attributeCacheDrop(requests, { conversationId: cid, windowMs, rates, calibrationRequests: calibration });
  return {
    model: latest.model,
    lastRequestAtMs: latest.timestampMs,
    ageMs,
    totalInputTokens: total,
    hitPercent: Math.round((Number(latest.cacheReadTokens) || 0) / total * 1000) / 10,
    assumedWindowMs: windowMs,
    remainingMs: windowMs == null ? null : Math.max(0, windowMs - ageMs),
    ttlSource: ttl.source,
    ttlSamples: ttl.warmSamples + ttl.coldSamples,
    maxWarmGapMs: ttl.maxWarmGapMs,
    minColdGapMs: ttl.minColdGapMs,
    dropAttribution,
    serverExpiresAtMs: null,
    estimated: true
  };
}

export function isLowQuotaForKeepAlive(quotaInfo, minQuotaPercent = KEEPALIVE_MIN_QUOTA_FRACTION * 100) {
  if (!quotaInfo || !minQuotaPercent) return false;
  return [quotaInfo.fraction, quotaInfo.fiveH, quotaInfo.weekly].some(v => Number.isFinite(v) && v < minQuotaPercent / 100);
}

export function verifyKeepAlivePingResult({ pingRequest = null, quotaInfo = null, minQuotaPercent } = {}) {
  if (isLowQuotaForKeepAlive(quotaInfo, minQuotaPercent)) return { ok: false, tripReason: 'low_quota', hitPercent: null };
  if (!pingRequest || typeof pingRequest !== 'object') return { ok: true, tripReason: '', hitPercent: null };
  if (pingRequest.error) return { ok: false, tripReason: 'error', hitPercent: null };
  const input = Number(pingRequest.inputTokens) || 0;
  const cached = Number(pingRequest.cacheReadTokens) || 0;
  const total = input + cached;
  if (total <= 0) return { ok: true, tripReason: '', hitPercent: null };
  const hitPercent = Math.round((cached / total) * 1000) / 10;
  if (total >= 4096 && hitPercent < KEEPALIVE_MIN_HIT_PERCENT) {
    return { ok: false, tripReason: 'low_hit', hitPercent };
  }
  return { ok: true, tripReason: '', hitPercent };
}

export function selectActiveCacheSessionPools(candidates = [], {
  minContextTokens = KEEPALIVE_MIN_CONTEXT_TOKENS,
  hotCompactMinTokens = HOT_COMPACT_MIN_CONTEXT_TOKENS,
  maxPings = KEEPALIVE_MAX_PINGS,
  maxKeepAliveSessions = KEEPALIVE_MAX_SESSIONS,
  maxCompactSessions = HOT_COMPACT_MAX_SESSIONS,
  now = Date.now()
} = {}) {
  const resolvedMinTokens = Number.isFinite(Number(minContextTokens)) && Number(minContextTokens) > 0
    ? Math.round(Number(minContextTokens))
    : KEEPALIVE_MIN_CONTEXT_TOKENS;
  const resolvedCompactMinTokens = Number.isFinite(Number(hotCompactMinTokens)) && Number(hotCompactMinTokens) >= 0
    ? Math.round(Number(hotCompactMinTokens))
    : HOT_COMPACT_MIN_CONTEXT_TOKENS;
  const resolvedMaxPings = Number.isInteger(Number(maxPings)) && Number(maxPings) >= 1
    ? Number(maxPings)
    : KEEPALIVE_MAX_PINGS;
  const keepAliveLimit = Number.isInteger(Number(maxKeepAliveSessions)) && Number(maxKeepAliveSessions) >= 1
    ? Math.min(20, Number(maxKeepAliveSessions))
    : KEEPALIVE_MAX_SESSIONS;
  const compactLimit = Number.isSafeInteger(Number(maxCompactSessions)) && Number(maxCompactSessions) >= 0
    ? Number(maxCompactSessions)
    : HOT_COMPACT_MAX_SESSIONS;

  const byPriority = (a, b) => {
    if (Boolean(a.isForeground) !== Boolean(b.isForeground)) return a.isForeground ? -1 : 1;
    if (Boolean(a.isVisible) !== Boolean(b.isVisible)) return a.isVisible ? -1 : 1;
    const actDiff = (Number(b.lastActiveAtMs) || Number(b.lastTouchAtMs) || 0) - (Number(a.lastActiveAtMs) || Number(a.lastTouchAtMs) || 0);
    if (actDiff !== 0) return actDiff;
    return String(a.cid || '').localeCompare(String(b.cid || ''));
  };

  const activeWarm = (Array.isArray(candidates) ? candidates : []).filter(item => {
    if (!item || !item.cid || item.pausedForTurn || item.quotaPaused || item.tripReason || item.compacted || item.isCompactedTail) return false;
    if (!item.isForeground && !item.isVisible && item.canSendBackground === false) return false;
    const win = Number(item.assumedWindowMs) || 0;
    const touch = Number(item.lastTouchAtMs) || 0;
    return win > 0 && touch > 0 && Math.max(0, now - touch) < win;
  });

  const keepAlivePool = new Set(
    activeWarm
      .filter(item => (keepAliveLimit > 1 || item.isForeground) && (Number(item.contextTokens) || 0) >= resolvedMinTokens && (Math.max(0, Number(item.pingCount) || 0) < resolvedMaxPings))
      .slice()
      .sort(byPriority)
      .slice(0, keepAliveLimit)
      .map(item => item.cid)
  );

  const compactPool = new Set(
    compactLimit > 0 && resolvedCompactMinTokens > 0
      ? activeWarm
        .filter(item => {
          if (compactLimit === 1 && !item.isForeground) return false;
          const ctx = Number(item.contextTokens) || 0;
          const overPayload = Boolean(item.payloadOverLimit);
          if (!overPayload && ctx < resolvedCompactMinTokens) return false;
          return ctx >= resolvedMinTokens
            ? ((Math.max(0, Number(item.pingCount) || 0) >= resolvedMaxPings) || keepAlivePool.has(item.cid))
            : overPayload;
        })
        .slice()
        .sort(byPriority)
        .slice(0, compactLimit)
        .map(item => item.cid)
      : []
  );

  return { keepAlivePool, compactPool, keepAliveLimit, compactLimit };
}

function parseFiniteIndex(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.floor(value) : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? Math.floor(n) : null;
  }
  return null;
}

function computeFoldableSegments(totalTurns, coveredRanges = [], recentProtectedTurns = 1) {
  const count = Math.max(0, Math.floor(Number(totalTurns) || 0));
  const tailProtected = Math.max(1, Math.floor(Number(recentProtectedTurns) || 1));
  const firstFoldable = 1; // Pin turn 0 (first user message) as the prefix-cache anchor.
  const lastFoldable = count - 1 - tailProtected;
  if (lastFoldable < firstFoldable) return { segments: [], hasFoldedHoles: false };

  // O(K log K) interval subtraction so arbitrarily large turnCounts never allocate O(N) memory.
  const clampedHoles = [];
  if (Array.isArray(coveredRanges)) {
    for (const span of coveredRanges) {
      const start = parseFiniteIndex(Array.isArray(span) ? span[0] : span?.start);
      const end = parseFiniteIndex(Array.isArray(span) ? span[1] : span?.end);
      if (start === null || end === null) continue;
      const lo = Math.max(firstFoldable, Math.min(start, end));
      const hi = Math.min(lastFoldable, Math.max(start, end));
      if (lo <= hi) clampedHoles.push([lo, hi]);
    }
  }
  if (!clampedHoles.length) {
    return { segments: [{ start: firstFoldable, end: lastFoldable }], hasFoldedHoles: false };
  }

  clampedHoles.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [lo, hi] of clampedHoles) {
    const prev = merged[merged.length - 1];
    if (prev && lo <= prev[1] + 1) prev[1] = Math.max(prev[1], hi);
    else merged.push([lo, hi]);
  }

  const segments = [];
  let cursor = firstFoldable;
  for (const [lo, hi] of merged) {
    if (cursor < lo) segments.push({ start: cursor, end: lo - 1 });
    cursor = Math.max(cursor, hi + 1);
  }
  if (cursor <= lastFoldable) segments.push({ start: cursor, end: lastFoldable });
  return { segments, hasFoldedHoles: true };
}

export function evaluateTurnAlignedCompaction({
  turnSettled = true,
  hasPendingUserSteer = false,
  contextTokens = 0,
  payloadBytes = 0,
  largestUserMessageTokens = 0,
  largestUserMessageText = '',
  model = '',
  turnCount = 0,
  turns = null,
  coveredRanges = null,
  recentProtectedTurns = 1,
  hotCompactMinTokens = HOT_COMPACT_MIN_CONTEXT_TOKENS,
  largeLogTokenThreshold = LARGE_INLINE_LOG_TOKENS,
  recentProtectedTokens = 0,
  continuityOverheadTokens = 0,
  minFoldableTokens = 0
} = {}) {
  const threshold = Number.isFinite(Number(largeLogTokenThreshold)) && Number(largeLogTokenThreshold) > 0
    ? Math.round(Number(largeLogTokenThreshold))
    : LARGE_INLINE_LOG_TOKENS;
  const compactMin = Number.isFinite(Number(hotCompactMinTokens)) && Number(hotCompactMinTokens) >= 0
    ? Math.round(Number(hotCompactMinTokens))
    : HOT_COMPACT_MIN_CONTEXT_TOKENS;
  const turnAligned = Boolean(turnSettled && !hasPendingUserSteer);
  const explicitUserTok = Number(largestUserMessageTokens);
  const maxUserTok = Number.isFinite(explicitUserTok) && explicitUserTok > 0
    ? Math.round(explicitUserTok)
    : (largestUserMessageText ? estimateCjkAwareTokens(largestUserMessageText) : 0);
  const oversizedUserLog = maxUserTok > threshold;
  const bytes = Math.max(0, Number(payloadBytes) || 0);
  const hardPayloadLimit = bytes >= 6 * 1024 * 1024;
  const recommendFileReference = oversizedUserLog || bytes >= 512 * 1024;
  const protectedTokens = Math.max(0, Math.round(Number(recentProtectedTokens) || 0));
  const overheadTokens = Math.max(0, Math.round(Number(continuityOverheadTokens) || 0));
  const minFoldFloor = Math.max(0, Math.round(Number(minFoldableTokens) || 0));
  const foldableTokens = Math.max(0, Math.round((Number(contextTokens) || 0) - protectedTokens - overheadTokens));
  const foldSpanSufficient = minFoldFloor <= 0 || foldableTokens >= minFoldFloor || hardPayloadLimit;
  const overContextTarget = (compactMin > 0 && Number(contextTokens) >= compactMin) || hardPayloadLimit;

  const normalizedTurns = Array.isArray(turns) ? turns : null;
  const resolvedTurnCount = normalizedTurns ? normalizedTurns.length : Math.max(0, Math.floor(Number(turnCount) || 0));
  const resolvedCovered = Array.isArray(coveredRanges) ? coveredRanges.slice() : [];
  if (normalizedTurns) {
    normalizedTurns.forEach((turn, idx) => {
      if (turn && turn.covered === true) resolvedCovered.push([idx, idx]);
    });
  }
  const { segments: foldableSegments, hasFoldedHoles } = resolvedTurnCount > 0
    ? computeFoldableSegments(resolvedTurnCount, resolvedCovered, recentProtectedTurns)
    : { segments: [], hasFoldedHoles: false };
  const hasFoldableTurns = resolvedTurnCount <= 0 || foldableSegments.length > 0 || hardPayloadLimit;
  const modelKey = normalizeCacheModelKey(model);
  const requiresAlternatingRoles = /(?:gemini|\bneon\b|\bcarbon\b|\bhydrogen\b|\bhelium\b)/i.test(modelKey);

  return {
    turnAligned,
    oversizedUserLog,
    largestUserMessageTokens: maxUserTok,
    largeLogTokenThreshold: threshold,
    foldableTokens,
    recommendFileReference,
    canCompactAtTurnBoundary: Boolean(turnAligned && foldSpanSufficient && hasFoldableTurns && (overContextTarget || oversizedUserLog)),
    preserveUserAnchor: true,
    anchorPolicy: 'first-and-latest',
    pinFirstUserTurn: true,
    pinLatestUserTurn: true,
    foldIntermediateUserTurns: true,
    coalesceAdjacentSameRole: requiresAlternatingRoles,
    hasFoldedHoles,
    foldableSegments,
    preserveRecentWindow: true,
    preserveStaticPrefix: true
  };
}

export function evaluateCacheKeepAliveState({
  observation = null,
  contextTokens = 0,
  minContextTokens = KEEPALIVE_MIN_CONTEXT_TOKENS,
  hotCompactMinTokens = HOT_COMPACT_MIN_CONTEXT_TOKENS,
  payloadOverLimit = false,
  maxPings = KEEPALIVE_MAX_PINGS,
  isForeground = false,
  inKeepAlivePool = null,
  inCompactPool = null,
  isIdle = false,
  turnAligned = true,
  isCompactedTail = false,
  keepAliveEnabled = false,
  pausedForTurn = false,
  inFlight = false,
  sessionState = null,
  quotaInfo = null,
  minQuotaPercent,
  lastTypingAtMs = 0,
  now = Date.now()
} = {}) {
  const resolvedMinTokens = Number.isFinite(Number(minContextTokens)) && Number(minContextTokens) > 0
    ? Math.round(Number(minContextTokens))
    : KEEPALIVE_MIN_CONTEXT_TOKENS;
  const resolvedCompactMinTokens = Number.isFinite(Number(hotCompactMinTokens)) && Number(hotCompactMinTokens) >= 0
    ? Math.round(Number(hotCompactMinTokens))
    : HOT_COMPACT_MIN_CONTEXT_TOKENS;
  const resolvedMaxPings = Number.isInteger(Number(maxPings)) && Number(maxPings) >= 1
    ? Number(maxPings)
    : KEEPALIVE_MAX_PINGS;
  const windowMs = Number.isFinite(observation?.assumedWindowMs) && observation.assumedWindowMs > 0
    ? observation.assumedWindowMs
    : CACHE_WINDOW_MS;
  const leadMs = windowMs === CACHE_WINDOW_MS
    ? CACHE_WINDOW_MS - KEEPALIVE_INTERVAL_MS
    : Math.min(180_000, Math.max(30_000, Math.round(windowMs * 0.15)));
  const intervalMs = windowMs === CACHE_WINDOW_MS
    ? KEEPALIVE_INTERVAL_MS
    : Math.max(60_000, windowMs - leadMs);
  const expiringMs = windowMs === CACHE_WINDOW_MS
    ? CACHE_EXPIRING_MS
    : Math.min(300_000, Math.max(leadMs + 10_000, Math.round(windowMs * 0.25)));
  const deadlineMs = windowMs === CACHE_WINDOW_MS
    ? KEEPALIVE_DEADLINE_MS
    : Math.max(intervalMs + 10_000, windowMs - 10_000);
  const remainingMs = observation?.remainingMs ?? null;
  const percent = observation?.assumedWindowMs > 0 && remainingMs != null
    ? Math.max(0, Math.min(100, Math.round((remainingMs / observation.assumedWindowMs) * 1000) / 10))
    : 0;
  const pingCount = Math.max(0, Number(sessionState?.pingCount) || 0);
  const anchorAtMs = Number.isFinite(sessionState?.anchorAtMs) && sessionState.anchorAtMs > 0
    ? sessionState.anchorAtMs
    : (observation?.lastRequestAtMs || 0);
  const lastTouchAtMs = Number.isFinite(sessionState?.lastTouchAtMs) && sessionState.lastTouchAtMs > 0
    ? sessionState.lastTouchAtMs
    : (observation?.lastRequestAtMs || 0);
  const totalIdleMs = anchorAtMs > 0 ? Math.max(0, now - anchorAtMs) : 0;
  const sinceLastTouchMs = lastTouchAtMs > 0 ? Math.max(0, now - lastTouchAtMs) : 0;

  const quotaPaused = keepAliveEnabled && isLowQuotaForKeepAlive(quotaInfo, minQuotaPercent);
  let tripReason = typeof sessionState?.tripReason === 'string' ? sessionState.tripReason : '';
  // Only a missed ping (pings left but window gone) is a fuse; cooling after the last ping is the normal end.
  if (!tripReason && !quotaPaused && keepAliveEnabled && pingCount > 0 && pingCount < resolvedMaxPings && sinceLastTouchMs >= windowMs) {
    tripReason = 'expired_sleep';
  }

  let stage = 'cold';
  if (inFlight) stage = 'warming';
  else if (tripReason) stage = 'tripped';
  else if (remainingMs != null && remainingMs > expiringMs) stage = 'warm';
  else if (remainingMs != null && remainingMs > 0) stage = 'expiring';

  const compactedDone = Boolean(sessionState?.compacted || isCompactedTail);
  const hasMinContext = Number(contextTokens) >= resolvedMinTokens;
  const canAutoCompact = resolvedCompactMinTokens > 0 && (payloadOverLimit || Number(contextTokens) >= resolvedCompactMinTokens);
  const hasPingSlot = typeof inKeepAlivePool === 'boolean' ? inKeepAlivePool : Boolean(isForeground);
  const hasCompactSlot = typeof inCompactPool === 'boolean' ? inCompactPool : Boolean(isForeground);
  const canPing = hasMinContext && hasPingSlot && pingCount < resolvedMaxPings;
  // Only compact at clean turn boundaries so active turn user instructions are never split into mid-turn summaries.
  const canCompact = Boolean(turnAligned) && canAutoCompact && hasCompactSlot && (hasMinContext ? pingCount >= resolvedMaxPings : payloadOverLimit);
  const eligible = Boolean(
    keepAliveEnabled
    && !pausedForTurn
    && !quotaPaused
    && !tripReason
    && !compactedDone
    && (canPing || canCompact)
    && isIdle
    && !inFlight
    && observation?.assumedWindowMs > 0
    && lastTouchAtMs > 0
    && sinceLastTouchMs < windowMs
  );

  let action = 'none';
  if (eligible) {
    const typingActive = Boolean(isForeground) && Number.isFinite(lastTypingAtMs) && lastTypingAtMs > 0 && (now - lastTypingAtMs) < KEEPALIVE_TYPING_GUARD_MS;
    const compactReady = sinceLastTouchMs >= intervalMs
      || totalIdleMs >= (resolvedMaxPings * intervalMs + 180_000);
    if (canCompact && compactReady) {
      action = typingActive && sinceLastTouchMs < deadlineMs ? 'defer_typing' : 'compact';
    } else if (canPing && sinceLastTouchMs >= intervalMs) {
      action = typingActive && sinceLastTouchMs < deadlineMs ? 'defer_typing' : 'ping';
    }
  }

  return {
    stage,
    windowMs,
    ttlSource: observation?.ttlSource || 'default',
    dropAttribution: observation?.dropAttribution || null,
    remainingMs,
    percent,
    hitPercent: observation?.hitPercent ?? null,
    pingCount,
    maxPings: resolvedMaxPings,
    minContextTokens: resolvedMinTokens,
    hotCompactMinTokens: resolvedCompactMinTokens,
    canAutoCompact,
    inKeepAlivePool: hasPingSlot,
    inCompactPool: hasCompactSlot,
    compactedDone,
    pausedForTurn: Boolean(pausedForTurn),
    quotaPaused,
    tripReason,
    eligible,
    action,
    totalIdleMs,
    sinceLastTouchMs
  };
}

// API 4 cores expose cacheObservation from the private helper scope. Carry the
// same price lookups to the panels without installing new window globals.
cacheObservation.pricing = Object.freeze({ findTelemetryRate, activeTelemetryRate });
evaluateCacheKeepAliveState.selectPools = selectActiveCacheSessionPools;
