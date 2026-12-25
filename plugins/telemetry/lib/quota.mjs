import { createProxyFetcher } from '@agy-max/core/proxy.mjs';
import { readJsonFile, writeAtomicFile } from '@agy-max/core/settings.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { executorLabel } from './cache.mjs';
import { estimateCost } from './pricing.mjs';
import { quotaPoolIdentity, requestQuotaPoolKey } from '@agy-max/core/dashboard.mjs';
import { calibrateModelCaps, clampSafetyCost, healRefundedCheckpoints, sumSafetyEvents, trimActiveLeaseSpikes } from './quota-calibration.mjs';

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TIMELINE_ENTRIES = 2048;
const MAX_CHECKPOINTS = 64;
const PING_PONG_MAX_STEP_MS = 120_000;
const PING_PONG_MIN_RUN = 6;
const LONG_IDLE_GAP_MS = 20 * 60_000;
const SETTLEMENT_LAG_MAX_MS = 15 * 60_000;
const RESET_TIME_JITTER_MS = 60_000;
const WEEKLY_DRIFT_MS = 6 * 3600_000;
const RESET_REBOUND_THRESHOLD = 0.01;
const CYCLE_START_OVERLAP_MS = 15 * 60_000;
const QUOTA_HEARTBEAT_FLUSH_MS = 30 * 60_000;

function matchesReset(record, resetTimeMs, fraction, weekly) {
  const drift = Math.abs(record.resetTimeMs - resetTimeMs);
  if (drift <= RESET_TIME_JITTER_MS) return true;
  if (!weekly || drift >= WEEKLY_DRIFT_MS) return false;
  const last = Array.isArray(record.checkpoints) ? record.checkpoints.at(-1)?.fraction : null;
  return Number.isFinite(last) && fraction <= last + RESET_REBOUND_THRESHOLD;
}

function sameQuotaRecordMaterial(prev, next) {
  if (!prev || !next) return false;
  if (
    prev.id !== next.id
    || prev.resetTimeMs !== next.resetTimeMs
    || Boolean(prev.active) !== Boolean(next.active)
  ) return false;
  if (JSON.stringify(prev.evictedClean || null) !== JSON.stringify(next.evictedClean || null)) return false;
  if (JSON.stringify(prev.checkpoints || []) !== JSON.stringify(next.checkpoints || [])) return false;
  return true;
}

function normalizeEmail(value) {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : '';
}

function normalizePlanKey(value) {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : '';
}

function shortQuotaModelLabel(request) {
  const raw = executorLabel(request);
  if (!raw) return 'Other';
  if (/orchestrator/i.test(raw) && request?.role === 'execution' && /^orchestrator\b/i.test(raw)) return 'Hydrogen';
  if (/\bhelium\b/i.test(raw)) return 'Helium';
  if (/helix/i.test(raw)) return 'Helix';
  if (/hydrogen/i.test(raw)) return 'Hydrogen';
  if (/neon/i.test(raw)) return 'Neon';
  if (/argon/i.test(raw)) return 'Argon';
  if (/carbon/i.test(raw)) return 'Carbon';
  const claude = raw.match(/(opus|sonnet|haiku|fable)(?:[\s-]*(\d+(?:[.-]\d+)?))?/i);
  if (claude) {
    const fam = claude[1][0].toUpperCase() + claude[1].slice(1).toLowerCase();
    return claude[2] ? `${fam} ${claude[2].replace(/-/g, '.')}` : fam;
  }
  if (/^gpt/i.test(raw)) return raw.replace(/\s*\([^)]*\)\s*/g, '').trim();
  return raw.replace(/\s*\([^)]*\)\s*/g, '').replace(/^gemini[\s-]*\d+(?:\.\d+)?[\s-]*/i, '').trim() || raw;
}

function computeModelMix(entries, minAfterMs = -Infinity, maxAtMs = Infinity) {
  if (!Array.isArray(entries) || !entries.length) return [];
  let scoped = entries.filter(e => e.billedAt > minAfterMs && e.billedAt <= maxAtMs && e.cost > 0);
  if (!scoped.length) scoped = entries.filter(e => e.cost > 0);
  if (!scoped.length) return [];
  const sums = new Map();
  let total = 0;
  for (const item of scoped) {
    sums.set(item.label, (sums.get(item.label) || 0) + item.cost);
    total += item.cost;
  }
  if (!(total > 0)) return [];
  const sorted = [...sums.entries()].sort((a, b) => b[1] - a[1]);
  const kept = sorted.filter(([, c], idx) => idx === 0 || c / total >= 0.005);
  const keptTotal = kept.reduce((acc, [, c]) => acc + c, 0) || total;
  const out = kept.map(([model, c]) => ({ model, pct: Math.max(1, Math.round((c / keptTotal) * 100)) }));
  const sumPct = out.reduce((acc, item) => acc + item.pct, 0);
  if (out.length && sumPct !== 100) out[0].pct = Math.max(1, out[0].pct + (100 - sumPct));
  return out;
}

function sanitizeEvictedClean(raw) {
  if (!raw || typeof raw !== 'object') return { hadGap: false, delta: 0, cost: 0, tokens: 0, reqs: 0 };
  return {
    hadGap: Boolean(raw.hadGap),
    delta: Number.isFinite(raw.delta) && raw.delta > 0 ? raw.delta : 0,
    cost: Number.isFinite(raw.cost) && raw.cost > 0 ? raw.cost : 0,
    tokens: Number.isFinite(raw.tokens) && raw.tokens > 0 ? raw.tokens : 0,
    reqs: Number.isFinite(raw.reqs) && raw.reqs > 0 ? raw.reqs : 0
  };
}

function evaluateCheckpointSegments(points, priorClean = null, nowMs = null, safetyEvents = null) {
  const base = sanitizeEvictedClean(priorClean);
  let gapDetected = base.hadGap && (base.reqs > 0 || !points.length || points[0].fraction <= 0.98 || points[0].observedRequests > 2);
  if (points.length && points[0].fraction <= 0.95 && points[0].observedRequests === 0 && base.reqs === 0) {
    gapDetected = true;
  }
  if (points.length && (Number(points[0].unpricedRequests) || 0) > 0) {
    gapDetected = true;
  }
  const candidates = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1], cur = points[i];
    const dFrac = prev.fraction - cur.fraction;
    const dCost = cur.observedCost - prev.observedCost;
    const dTok = cur.observedTokens - prev.observedTokens;
    const dReqs = cur.observedRequests - prev.observedRequests;
    const dUnpriced = (Number(cur.unpricedRequests) || 0) - (Number(prev.unpricedRequests) || 0);
    const dtMs = cur.atMs - prev.atMs;
    if (dCost < -0.01 || dUnpriced > 0) {
      gapDetected = true;
      continue;
    }
    const rawSafety = safetyEvents ? sumSafetyEvents(safetyEvents, prev.atMs, cur.atMs) : 0;
    if (dFrac > 0 && dReqs <= 0) {
      const prevCand = candidates.length ? candidates[candidates.length - 1] : null;
      const lagMs = prevCand ? cur.atMs - prevCand.lastActiveAtMs : Infinity;
      const addSafety = clampSafetyCost(rawSafety, dFrac);
      const mergedRate = prevCand ? (prevCand.dCost + addSafety) / (prevCand.dFrac + dFrac) : 0;
      if (prevCand && lagMs >= 0 && lagMs <= SETTLEMENT_LAG_MAX_MS && mergedRate >= 20) {
        prevCand.dFrac += dFrac;
        prevCand.dCost += addSafety;
        prevCand.safetyCost = (prevCand.safetyCost || 0) + addSafety;
        prevCand.dtMs += Math.max(0, dtMs);
        prevCand.endAtMs = cur.atMs;
        prevCand.rate = mergedRate;
        continue;
      }
      if (dFrac >= 0.005 && dtMs >= 30_000) {
        gapDetected = true;
      }
      continue;
    }
    if (dFrac > 0 && dReqs > 0 && dCost > 0) {
      const safetyCost = clampSafetyCost(rawSafety, dFrac);
      const effCost = dCost + safetyCost;
      candidates.push({
        startMs: prev.atMs,
        dFrac,
        dCost: effCost,
        chatCost: dCost,
        safetyCost,
        dTok: Math.max(0, dTok),
        dReqs,
        dtMs,
        endAtMs: cur.atMs,
        lastActiveAtMs: cur.atMs,
        rate: effCost / dFrac
      });
    }
  }
  const shortActive = candidates.filter(c => c.dtMs < LONG_IDLE_GAP_MS);
  let refRate = 0;
  if (base.delta >= 0.005 && base.cost > 0) {
    refRate = base.cost / base.delta;
  } else if (shortActive.length >= 2) {
    const sDelta = shortActive.reduce((a, c) => a + c.dFrac, 0);
    const sCost = shortActive.reduce((a, c) => a + c.dCost, 0);
    if (sDelta >= 0.002 && sCost > 0) refRate = sCost / sDelta;
  }
  const kept = [];
  for (const seg of candidates) {
    if (refRate > 0 && seg.dtMs >= LONG_IDLE_GAP_MS && seg.dFrac >= 0.005 && seg.rate < refRate * 0.25) {
      gapDetected = true;
      continue;
    }
    kept.push(seg);
  }
  // Defer a fresh trailing burst whose local SQLite spend has not yet settled in Google's quota fraction.
  let deferredTail = false;
  if (kept.length >= 1) {
    const tail = kept[kept.length - 1];
    const priorSegs = kept.slice(0, -1);
    const hasCleanP0 = !gapDetected && base.reqs === 0 && points.length >= 2 && points[0].observedRequests > 0 && points[0].observedCost > 0 && points[0].fraction < 1;
    const settledDelta = base.delta + (hasCleanP0 ? 1 - points[0].fraction : 0) + priorSegs.reduce((a, c) => a + c.dFrac, 0);
    const settledCost = base.cost + (hasCleanP0 ? points[0].observedCost : 0) + priorSegs.reduce((a, c) => a + c.dCost, 0);
    const settledReqs = base.reqs + (hasCleanP0 ? points[0].observedRequests : 0) + priorSegs.reduce((a, c) => a + c.dReqs, 0);
    const effectiveNow = Number.isFinite(nowMs) ? nowMs : tail.endAtMs;
    if (
      settledDelta >= 0.01 &&
      settledReqs >= 5 &&
      settledCost > 0 &&
      effectiveNow - tail.lastActiveAtMs <= SETTLEMENT_LAG_MAX_MS &&
      tail.rate > (settledCost / settledDelta) * 2.2
    ) {
      kept.pop();
      deferredTail = true;
    }
  }
  const hasCleanPrefix = !gapDetected && base.reqs === 0 && points.length >= 1 && points[0].observedRequests > 0 && points[0].observedCost > 0 && points[0].fraction < 1;
  const leaseTrim = trimActiveLeaseSpikes(kept, {
    base,
    prefix: hasCleanPrefix ? { delta: 1 - points[0].fraction, cost: points[0].observedCost } : null,
    nowMs,
    maxIdleGapMs: LONG_IDLE_GAP_MS
  });
  let winDelta = 0, winCost = 0, winChatCost = 0, winSafety = 0, winTokens = 0, winReqs = 0;
  const cleanIntervals = [];
  for (const seg of leaseTrim.segments) {
    winDelta += seg.dFrac;
    winCost += seg.dCost;
    winChatCost += seg.chatCost ?? seg.dCost;
    winSafety += seg.safetyCost || 0;
    winTokens += seg.dTok;
    winReqs += seg.dReqs;
    cleanIntervals.push({ startMs: seg.startMs, endMs: seg.endAtMs, dFrac: seg.dFrac, safetyCost: seg.safetyCost || 0 });
  }
  const totalDelta = base.delta + winDelta;
  const totalCost = base.cost + winCost;
  const totalChatCost = base.cost + winChatCost;
  const totalTokens = base.tokens + winTokens;
  const totalReqs = base.reqs + winReqs;
  const enoughClean = (totalDelta >= 0.01 && totalReqs >= 5 && totalCost > 0)
    || (totalDelta >= 0.005 && totalReqs >= 20 && totalCost >= 2);
  if (!gapDetected && base.reqs === 0 && points.length >= 2 && points[0].fraction <= 0.95 && enoughClean) {
    const prefixUsed = 1 - points[0].fraction;
    const prefixRate = prefixUsed > 0 ? points[0].observedCost / prefixUsed : 0;
    const cleanRate = totalCost / totalDelta;
    if (prefixRate < cleanRate * 0.65) gapDetected = true;
  }
  return {
    hadGap: gapDetected,
    deferredTail,
    delta: totalDelta,
    cost: totalCost,
    chatCost: totalChatCost,
    safetyCost: winSafety,
    reservedFraction: leaseTrim.reservedFraction,
    cleanIntervals,
    tokens: totalTokens,
    reqs: totalReqs
  };
}

function stripPingPongBursts(entries) {
  if (entries.length < PING_PONG_MIN_RUN + 1) return entries;
  const keep = new Array(entries.length).fill(true);
  let i = 0;
  while (i < entries.length - 1) {
    if (entries[i + 1].sinceMs - entries[i].sinceMs > PING_PONG_MAX_STEP_MS) {
      i++;
      continue;
    }
    let j = i;
    const emails = new Set([entries[i].email]);
    while (j < entries.length - 1 && entries[j + 1].sinceMs - entries[j].sinceMs <= PING_PONG_MAX_STEP_MS) {
      emails.add(entries[j + 1].email);
      j++;
    }
    const runLen = j - i;
    if (runLen >= PING_PONG_MIN_RUN && emails.size <= 3) {
      for (let k = i; k < j; k++) keep[k] = false;
      // j is the last rapid flip right before a stable (>120s) or final entry; drop j if j+1 exists within 120s (already false), keep j as the settled owner
    }
    i = j + 1;
  }
  return entries.filter((_, idx) => keep[idx]);
}

export function createQuotaTracker(directory) {
  const path = join(directory, 'quota-samples.json');
  const timelinePath = join(directory, 'account-timeline.json');
  const priorCapsPath = join(directory, 'quota-prior-caps.json');
  let history = [];
  let timeline = [];
  let priorCaps = {};
  let lastSavedHistoryJson = '';
  let lastHistoryWriteAt = 0;
  let historyDirty = false;
  try {
    const parsed = readJsonFile(path);
    if (Array.isArray(parsed)) {
      history = parsed.filter(s => s && typeof s.id === 'string' && Number.isFinite(s.resetTimeMs));
      if (history.length === parsed.length) lastSavedHistoryJson = JSON.stringify(history, null, 2);
    }
  } catch {}
  try {
    const parsed = readJsonFile(priorCapsPath);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) priorCaps = { ...parsed };
  } catch {}
  try {
    const parsed = readJsonFile(timelinePath);
    if (Array.isArray(parsed)) {
      const sorted = parsed
        .map(entry => ({ email: normalizeEmail(entry?.email), sinceMs: Number(entry?.sinceMs) }))
        .filter(entry => entry.email && Number.isFinite(entry.sinceMs) && entry.sinceMs >= 0)
        .sort((a, b) => a.sinceMs - b.sinceMs);
      for (const entry of sorted) {
        if (!timeline.length || timeline[timeline.length - 1].email !== entry.email) timeline.push(entry);
      }
      timeline = timeline.slice(-MAX_TIMELINE_ENTRIES);
    }
  } catch {}

  const saveTimeline = () => {
    mkdirSync(directory, { recursive: true });
    writeAtomicFile(timelinePath, JSON.stringify(timeline, null, 2));
  };

  const savePriorCaps = () => {
    mkdirSync(directory, { recursive: true });
    writeAtomicFile(priorCapsPath, JSON.stringify(priorCaps, null, 2));
  };

  const persistHistory = (nowTs = Date.now()) => {
    const serialized = JSON.stringify(history, null, 2);
    if (serialized === lastSavedHistoryJson) {
      historyDirty = false;
      return false;
    }
    mkdirSync(directory, { recursive: true });
    writeAtomicFile(path, serialized);
    lastSavedHistoryJson = serialized;
    lastHistoryWriteAt = nowTs;
    historyDirty = false;
    return true;
  };

  function collapseTimeline(entries) {
    const out = [];
    for (const entry of entries) {
      if (!entry?.email || !Number.isFinite(entry.sinceMs) || entry.sinceMs < 0) continue;
      if (!out.length || out[out.length - 1].email !== entry.email) {
        out.push({ email: entry.email, sinceMs: entry.sinceMs });
      }
    }
    return out.slice(-MAX_TIMELINE_ENTRIES);
  }

  function healAndBackfillTimeline() {
    let working = collapseTimeline(stripPingPongBursts(timeline));
    const obs = [];
    const activeSpans = [];
    let savedAccountCount = 0;
    for (const entry of history) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.includes('::')) continue;
      const email = normalizeEmail(entry.id.slice(0, entry.id.indexOf('::')));
      const bucketPart = entry.id.slice(entry.id.indexOf('::') + 2);
      if (!email) continue;
      const cps = Array.isArray(entry.checkpoints)
        ? entry.checkpoints.filter(cp => cp && Number.isFinite(cp.atMs) && cp.atMs > 0)
        : [];
      const hasLocalReqs = cps.some(cp => Number(cp.observedRequests) > 0);
      if (!cps.length || hasLocalReqs) {
        const atMs = Number(entry.lastAt);
        if (Number.isFinite(atMs) && atMs > 0) obs.push({ email, atMs });
      }
      for (const cp of cps) {
        if (Number(cp.observedRequests) > 0) obs.push({ email, atMs: cp.atMs });
      }
      if (cps.length >= 2) {
        const is5h = !/weekly/i.test(bucketPart);
        const nominalStart = is5h && Number.isFinite(entry.resetTimeMs) ? entry.resetTimeMs - FIVE_HOURS_MS : null;
        let spanStart = null, spanEnd = null;
        for (let i = 1; i < cps.length; i++) {
          const prev = cps[i - 1], cur = cps[i];
          const dReqs = (Number(cur.observedRequests) || 0) - (Number(prev.observedRequests) || 0);
          const dCost = (Number(cur.observedCost) || 0) - (Number(prev.observedCost) || 0);
          if (dReqs > 0 && dCost > 0) {
            let startCandidate = prev.atMs;
            if (i === 1 && (Number(prev.observedRequests) || 0) === 0 && nominalStart != null && prev.atMs - nominalStart >= 0 && prev.atMs - nominalStart <= CYCLE_START_OVERLAP_MS) {
              startCandidate = nominalStart;
            }
            if (spanStart == null) spanStart = startCandidate;
            spanEnd = cur.atMs;
          }
        }
        if (spanStart != null && spanEnd != null) {
          activeSpans.push({ email, startMs: spanStart, endMs: spanEnd });
          obs.push({ email, atMs: spanStart });
        }
      }
    }
    try {
      const parsed = readJsonFile(join(directory, 'accounts.json'));
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) {
        const real = parsed.accounts.filter(a => a && a.source !== 'preview' && !String(a.id || '').startsWith('preview-') && normalizeEmail(a.email));
        savedAccountCount = real.length;
        for (const acct of real) {
          const email = normalizeEmail(acct.email);
          for (const ts of [acct.lastUsedAtMs, acct.syncedAtMs]) {
            if (Number.isFinite(ts) && ts > 0) obs.push({ email, atMs: ts });
          }
        }
      }
    } catch {}

    const distinctEmails = new Set(obs.map(o => o.email));
    for (const entry of working) distinctEmails.add(entry.email);
    if (distinctEmails.size > 1 || savedAccountCount > 1) {
      if (!(working.length > 0 && working[0].sinceMs === 0) && obs.length) {
        const cutoff = working.length ? working[0].sinceMs : Infinity;
        const earlier = obs.filter(o => o.atMs < cutoff).sort((a, b) => a.atMs - b.atMs);
        if (earlier.length) {
          working = collapseTimeline([
            ...earlier.map(o => ({ email: o.email, sinceMs: o.atMs })),
            ...working
          ]);
        }
      }
      if (working.length >= 2 && activeSpans.length) {
        const repaired = [];
        for (let i = 0; i < working.length; i++) {
          const cur = working[i];
          repaired.push(cur);
          const next = working[i + 1];
          if (!next || next.sinceMs - cur.sinceMs < 2 * 3600_000) continue;
          let ownerLastMs = cur.sinceMs;
          for (const sp of activeSpans) {
            if (sp.email === cur.email && sp.startMs < next.sinceMs && sp.endMs > ownerLastMs && sp.endMs < next.sinceMs) {
              ownerLastMs = sp.endMs;
            }
          }
          const gapSpans = activeSpans
            .filter(sp => sp.email !== cur.email && sp.startMs > ownerLastMs && sp.endMs <= next.sinceMs)
            .sort((a, b) => a.startMs - b.startMs);
          for (const sp of gapSpans) {
            repaired.push({ email: sp.email, sinceMs: sp.startMs });
          }
        }
        working = collapseTimeline(repaired);
      }
    }

    const changed = working.length !== timeline.length
      || working.some((entry, idx) => entry.email !== timeline[idx]?.email || entry.sinceMs !== timeline[idx]?.sinceMs);
    if (changed && working.length) {
      timeline = working;
      saveTimeline();
    }
  }
  healAndBackfillTimeline();

  function recordAccount(email, now = Date.now(), { knownAccountCount = 0 } = {}) {
    const normalized = normalizeEmail(email);
    if (!normalized) return timeline.slice();
    const ts = Number.isFinite(now) ? now : Date.now();
    if (!timeline.length) {
      timeline.push({ email: normalized, sinceMs: knownAccountCount > 1 ? ts : 0 });
      saveTimeline();
      return timeline.slice();
    }
    const last = timeline[timeline.length - 1];
    if (last.email === normalized) return timeline.slice();
    const sinceMs = ts > last.sinceMs ? ts : last.sinceMs + 1;
    timeline.push({ email: normalized, sinceMs });
    if (timeline.length > MAX_TIMELINE_ENTRIES) timeline = timeline.slice(-MAX_TIMELINE_ENTRIES);
    saveTimeline();
    return timeline.slice();
  }

  function emailAt(timestampMs) {
    if (!Number.isFinite(timestampMs) || !timeline.length) return '';
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timestampMs >= timeline[i].sinceMs) return timeline[i].email;
    }
    return '';
  }

  function accounts() {
    const seen = new Set();
    const out = [];
    for (let i = timeline.length - 1; i >= 0; i--) {
      const email = timeline[i].email;
      if (email && !seen.has(email)) {
        seen.add(email);
        out.push(email);
      }
    }
    return out;
  }

  return {
    recordAccount,
    emailAt,
    accounts,
    timeline() {
      return timeline.map(entry => ({ ...entry }));
    },
    observe(groups, requests, rates, now = Date.now(), accountKey = '', options = {}) {
      if (!Array.isArray(groups) || groups.length > 10) throw Error('额度数据无效');
      const scope = normalizeEmail(accountKey);
      const curPlanKey = normalizePlanKey(options?.planKey);
      if (scope && options?.recordTimeline !== false) {
        recordAccount(scope, now, { knownAccountCount: Number(options?.knownAccountCount) || 0 });
      }
      const distinctEmails = new Set(timeline.map(entry => entry.email));
      const hasExplicitEmails = Array.isArray(requests) && requests.some(req => Boolean(normalizeEmail(req?.accountEmail)));
      const isolateByAccount = Boolean(scope && (distinctEmails.size > 1 || hasExplicitEmails || (timeline.length > 0 && timeline[0].sinceMs > 0)));
      // Safety checks are logged for the whole machine; only those made while this account was signed in count toward it.
      const ownSafetyEvents = !Array.isArray(options?.safetyEvents) ? null
        : isolateByAccount ? options.safetyEvents.filter(ev => emailAt(ev?.tsMs) === scope) : options.safetyEvents;
      const hasArgonPool = groups.some(g =>
        (g?.buckets || []).some(b => quotaPoolIdentity(g?.displayName || '', b?.bucketId || '').key === 'argon')
      );
      const hasCarbonPool = groups.some(g =>
        (g?.buckets || []).some(b => quotaPoolIdentity(g?.displayName || '', b?.bucketId || '').key === 'carbon')
      );
      let priorCapsDirty = false;
      let historyMaterialChanged = false;
      let heartbeatAdvanced = false;
      const result = [];
      for (const group of groups) {
        for (const bucket of group.buckets || []) {
          const fraction = bucket.remainingFraction;
          if (typeof fraction !== 'number' || fraction < 0 || fraction > 1 || typeof bucket.bucketId !== 'string') continue;
          const id = bucket.bucketId, historyId = scope ? `${scope}::${id}` : id, resetTimeMs = bucket.resetTimeMs;
          const bucketPoolKey = quotaPoolIdentity(group?.displayName || '', id).key;
          const isWeekly = bucket.window === 'weekly' || /weekly/i.test(id);
          const windowMs = isWeekly ? SEVEN_DAYS_MS : FIVE_HOURS_MS;
          let cycleStartMs = Number.isFinite(resetTimeMs) ? resetTimeMs - windowMs : now - windowMs;

          let existing;
          if (Number.isFinite(resetTimeMs) && fraction < 1) {
            const records = history.filter(s => s.id === historyId && (s.active || s.resetTimeMs === resetTimeMs))
              .sort((a, b) => b.lastAt - a.lastAt);
            // Forward drift split old histories. Rebuild from the original prefix, stopping at a refill or an already repaired cycle.
            let reference = fraction;
            const sameCycle = [];
            for (const s of records) {
              if (!matchesReset(s, resetTimeMs, reference, isWeekly)) break;
              sameCycle.push(s);
              if (Number.isFinite(s.calibrationStartMs)) break;
              const first = s.checkpoints?.[0]?.fraction;
              if (Number.isFinite(first)) reference = first;
            }
            existing = sameCycle.at(-1) ?? records.find(s => s.resetTimeMs === resetTimeMs);
            if (sameCycle.length > 1) {
              history = history.filter(s => s === existing || !sameCycle.includes(s));
              historyMaterialChanged = true;
              historyDirty = true;
            }
            const previous = records.slice(sameCycle.length)
              .filter(s => s.active && s !== existing &&
                s.resetTimeMs > cycleStartMs + CYCLE_START_OVERLAP_MS &&
                s.resetTimeMs < resetTimeMs - RESET_TIME_JITTER_MS &&
                Number.isFinite(s.lastAt) && s.lastAt > cycleStartMs &&
                s.lastAt < s.resetTimeMs && s.lastAt <= now)
              .sort((a, b) => b.resetTimeMs - a.resetTimeMs)[0];
            if (previous) cycleStartMs = previous.lastAt;
          }

          // Keep one calibration baseline while the displayed window follows the server clock.
          const calibrationStartMs = isWeekly && Number.isFinite(existing?.calibrationStartMs) ? existing.calibrationStartMs : cycleStartMs;
          let currentRecord = null;
          let baseEvicted = sanitizeEvictedClean(existing?.evictedClean);
          const rawPrevCheckpoints = Array.isArray(existing?.checkpoints)
            ? existing.checkpoints.filter(cp => cp && Number.isFinite(cp.atMs) && Number.isFinite(cp.fraction) && Number.isFinite(cp.observedCost) && Number.isFinite(cp.observedTokens) && Number.isFinite(cp.observedRequests))
            : [];
          const prevCheckpoints = rawPrevCheckpoints.length && fraction > rawPrevCheckpoints[rawPrevCheckpoints.length - 1].fraction + 0.0004
            ? healRefundedCheckpoints(rawPrevCheckpoints, fraction, { hadPriorGap: baseEvicted.hadGap, priorReqs: baseEvicted.reqs })
            : rawPrevCheckpoints;
          const refundHealed = prevCheckpoints.length !== rawPrevCheckpoints.length;
          const lastSavedCp = prevCheckpoints[prevCheckpoints.length - 1] || null;
          const poolSafetyEvents = bucketPoolKey === 'gemini' ? ownSafetyEvents : null;

          const delta = 1 - fraction;
          let estimateUsd = null, estimateTokens = null, observedCost = 0, observedTokens = 0, count = 0, unpricedCount = 0;
          let windowCostSinceLastCp = 0;
          const matchedReqs = [];
          if (delta > 0) {
            for (const request of requests) {
              const reqTokens = (Number(request?.inputTokens) || 0) + (Number(request?.cacheReadTokens) || 0) + (Number(request?.outputTokens) || 0);
              if (reqTokens <= 0) continue;
              // Cores through v1.6.2 treat unknown orchestrators as Carbon.
              const label = executorLabel(request);
              const quotaModel = /\bhelium\b/i.test(label) ? 'Gemini Helium' : label;
              const reqPoolKey = requestQuotaPoolKey(quotaModel, hasArgonPool, hasCarbonPool, request.role);
              if (!reqPoolKey || reqPoolKey !== bucketPoolKey) continue;
              const billedAt = Number.isFinite(request.timestampMs)
                ? request.timestampMs + (Number.isFinite(request.durationMs) && request.durationMs > 0 ? request.durationMs : 0)
                : null;
              if (billedAt == null || billedAt <= cycleStartMs || billedAt > now) continue;
              if (isolateByAccount) {
                const reqEmail = normalizeEmail(request.accountEmail) || emailAt(billedAt);
                if (reqEmail !== scope) continue;
              }
              const cost = estimateCost(request, rates);
              if (typeof cost !== 'number' || !Number.isFinite(cost)) {
                unpricedCount++;
                continue;
              }
              observedCost += cost;
              observedTokens += reqTokens;
              count++;
              if (cost > 0) matchedReqs.push({ billedAt, cost, label: shortQuotaModelLabel(request) });
              if (lastSavedCp && billedAt > lastSavedCp.atMs) {
                windowCostSinceLastCp += cost;
              }
            }
          }

          let activeCheckpoints = [];
          if (Number.isFinite(resetTimeMs) && fraction < 1) {
            let nextCheckpoints = prevCheckpoints.slice();
            const currentCp = {
              atMs: now,
              fraction,
              observedCost,
              observedTokens,
              observedRequests: count,
              ...(unpricedCount > 0 ? { unpricedRequests: unpricedCount } : {})
            };
            if (!lastSavedCp) {
              nextCheckpoints.push(currentCp);
            } else {
              const baselineShifted = count < lastSavedCp.observedRequests
                || observedTokens < lastSavedCp.observedTokens
                || unpricedCount < (Number(lastSavedCp.unpricedRequests) || 0)
                || (now >= lastSavedCp.atMs && Math.abs((observedCost - lastSavedCp.observedCost) - windowCostSinceLastCp) > 0.05);
              if (baselineShifted) {
                baseEvicted = evaluateCheckpointSegments(prevCheckpoints, baseEvicted, now, poolSafetyEvents);
                baseEvicted.hadGap = true;
                nextCheckpoints = [currentCp];
              } else if (
                refundHealed
                || lastSavedCp.fraction - fraction >= 0.005
                || (fraction < lastSavedCp.fraction && (count > lastSavedCp.observedRequests || unpricedCount > (Number(lastSavedCp.unpricedRequests) || 0)))
              ) {
                nextCheckpoints.push(currentCp);
              }
            }
            if (nextCheckpoints.length > MAX_CHECKPOINTS) {
              const trimCount = nextCheckpoints.length - MAX_CHECKPOINTS;
              const overflow = nextCheckpoints.slice(0, trimCount + 1);
              baseEvicted = evaluateCheckpointSegments(overflow, baseEvicted, now, poolSafetyEvents);
              nextCheckpoints = nextCheckpoints.slice(trimCount);
            }
            activeCheckpoints = nextCheckpoints;
            currentRecord = { id: historyId, resetTimeMs, active: true, lastAt: now, evictedClean: baseEvicted, checkpoints: activeCheckpoints };
            if (isWeekly) currentRecord.calibrationStartMs = calibrationStartMs;
            if (!sameQuotaRecordMaterial(existing, currentRecord)) {
              historyMaterialChanged = true;
              historyDirty = true;
            } else if (existing.lastAt !== now) {
              heartbeatAdvanced = true;
              historyDirty = true;
            }
            if (existing) history[history.indexOf(existing)] = currentRecord;
            else history.push(currentRecord);
          }

          let effectiveObservedRequests = count;
          let effectiveObservedCost = observedCost;
          let effectiveSafetyCost = 0;
          let effectiveDelta = delta;
          let seg = null;
          let intervalsForModels = [];
          if (delta > 0) {
            const points = activeCheckpoints.slice();
            const lastPoint = points[points.length - 1];
            if (!lastPoint || lastPoint.atMs < now || lastPoint.fraction !== fraction || lastPoint.observedRequests !== count || (Number(lastPoint.unpricedRequests) || 0) !== unpricedCount) {
              points.push({ atMs: now, fraction, observedCost, observedTokens, observedRequests: count, ...(unpricedCount > 0 ? { unpricedRequests: unpricedCount } : {}) });
            }
            seg = evaluateCheckpointSegments(points, baseEvicted, now, poolSafetyEvents);
            if (seg.hadGap) {
              if (currentRecord && !currentRecord.evictedClean.hadGap) {
                currentRecord.evictedClean = { ...baseEvicted, hadGap: true };
                historyMaterialChanged = true;
                historyDirty = true;
              }
              effectiveObservedRequests = seg.reqs;
              effectiveObservedCost = seg.chatCost ?? seg.cost;
              effectiveSafetyCost = seg.safetyCost || 0;
              effectiveDelta = seg.delta;
              intervalsForModels = seg.cleanIntervals || [];
              const validSeg = (seg.delta >= 0.01 && seg.reqs >= 3 && seg.cost > 0)
                || (seg.delta >= 0.005 && seg.reqs >= 20 && seg.cost >= 2);
              if (validSeg) {
                estimateUsd = seg.cost / seg.delta;
                estimateTokens = seg.tokens / seg.delta;
              }
            } else {
              // If the user just finished local turns whose quota deduction hasn't settled on Google's backend yet,
              // evaluate against the last settled checkpoint rather than spiking up and dropping 5 minutes later.
              let settledCost = observedCost, settledTokens = observedTokens, settledReqs = count, settledDelta = delta, settledUntilMs = now;
              if (points.length >= 2) {
                const prevPt = points[points.length - 2], lastPt = points[points.length - 1];
                const tailZeroFrac = lastPt.fraction === prevPt.fraction && lastPt.observedCost > prevPt.observedCost && (now - prevPt.atMs) <= SETTLEMENT_LAG_MAX_MS;
                if ((tailZeroFrac || seg.deferredTail) && (1 - prevPt.fraction) >= 0.01 && prevPt.observedRequests >= 5 && prevPt.observedCost > 0) {
                  settledCost = prevPt.observedCost;
                  settledTokens = prevPt.observedTokens;
                  settledReqs = prevPt.observedRequests;
                  settledDelta = 1 - prevPt.fraction;
                  settledUntilMs = prevPt.atMs;
                }
              }
              const netDelta = seg.reservedFraction > 0 && settledUntilMs === now
                ? Math.max(0.001, settledDelta - seg.reservedFraction)
                : settledDelta;
              const cycleSafety = poolSafetyEvents ? clampSafetyCost(sumSafetyEvents(poolSafetyEvents, cycleStartMs, settledUntilMs), netDelta) : 0;
              effectiveObservedRequests = settledReqs;
              effectiveObservedCost = settledCost;
              effectiveSafetyCost = cycleSafety;
              effectiveDelta = netDelta;
              if (points.length >= 1 && points[0].fraction < 1 && points[0].observedCost > 0) {
                const p0Frac = 1 - points[0].fraction;
                const p0Safety = poolSafetyEvents ? clampSafetyCost(sumSafetyEvents(poolSafetyEvents, cycleStartMs, points[0].atMs), p0Frac) : 0;
                intervalsForModels = [{ startMs: cycleStartMs, endMs: points[0].atMs, dFrac: p0Frac, safetyCost: p0Safety }, ...(seg.cleanIntervals || []).filter(iv => iv.endMs <= settledUntilMs)];
              } else {
                intervalsForModels = (seg.cleanIntervals || []).filter(iv => iv.endMs <= settledUntilMs);
              }
              if (settledDelta >= 0.01 && settledReqs >= 3 && settledCost > 0) {
                estimateUsd = (settledCost + cycleSafety) / netDelta;
                estimateTokens = settledTokens / netDelta;
              }
            }
          }

          let mixMinAfterMs = cycleStartMs;
          let mixMaxAtMs = now;
          if (seg?.hadGap && baseEvicted.reqs === 0 && activeCheckpoints.length >= 1) {
            mixMinAfterMs = activeCheckpoints[0].atMs;
          }
          if (!seg?.hadGap && effectiveObservedRequests < count && activeCheckpoints.length >= 1) {
            mixMaxAtMs = activeCheckpoints[activeCheckpoints.length - 1].atMs;
          }
          const modelMix = estimateUsd != null ? computeModelMix(matchedReqs, mixMinAfterMs, mixMaxAtMs) : [];

          const savedPrior = priorCaps[historyId];
          const tierMismatch = Boolean(curPlanKey && savedPrior?.planKey && curPlanKey !== savedPrior.planKey);
          const modelCapsRes = calibrateModelCaps(
            estimateUsd != null ? intervalsForModels : [],
            matchedReqs,
            tierMismatch ? null : savedPrior?.modelCaps,
            calibrationStartMs
          );

          let priorEstimateUsd = null;
          let priorRemainingUsd = null;
          let priorModelMix = [];
          if (estimateUsd != null && Number.isFinite(estimateUsd) && estimateUsd > 0) {
            const nextPlan = curPlanKey || savedPrior?.planKey || '';
            const prevMixJson = JSON.stringify(savedPrior?.modelMix || []);
            const nextMixJson = JSON.stringify(modelMix);
            const prevCapsJson = JSON.stringify(savedPrior?.modelCaps || {});
            const nextCapsJson = JSON.stringify(modelCapsRes.state || {});
            if (!savedPrior || Math.abs((savedPrior.estimateUsd || 0) - estimateUsd) > 1e-6 || savedPrior.planKey !== nextPlan || prevMixJson !== nextMixJson || prevCapsJson !== nextCapsJson) {
              priorCaps[historyId] = { estimateUsd, planKey: nextPlan, modelMix, modelCaps: modelCapsRes.state, updatedAtMs: now };
              priorCapsDirty = true;
            }
          } else if (!tierMismatch && savedPrior && Number.isFinite(savedPrior.estimateUsd) && savedPrior.estimateUsd > 0) {
            priorEstimateUsd = savedPrior.estimateUsd;
            priorRemainingUsd = savedPrior.estimateUsd * fraction;
            if (Array.isArray(savedPrior.modelMix)) priorModelMix = savedPrior.modelMix;
          }

          const confidence = estimateUsd == null
            ? (priorEstimateUsd != null ? 'prior' : 'unknown')
            : (effectiveDelta >= 0.05 && effectiveObservedRequests >= 8 ? 'medium' : 'low');
          result.push({
            bucketId: id,
            cycleStartMs,
            resetTimeMs: Number.isFinite(resetTimeMs) ? resetTimeMs : null,
            estimateUsd,
            estimateTokens,
            remainingTokens: estimateTokens == null ? null : estimateTokens * fraction,
            remainingUsd: estimateUsd == null ? null : estimateUsd * fraction,
            priorEstimateUsd,
            priorRemainingUsd,
            modelMix,
            priorModelMix,
            modelCaps: modelCapsRes.list,
            reservedFraction: seg?.reservedFraction || 0,
            safetyCostUsd: effectiveSafetyCost,
            unpricedRequests: unpricedCount,
            confidence,
            hadGap: Boolean(seg?.hadGap || (estimateUsd == null && baseEvicted.hadGap)),
            effectiveDelta,
            observedRequests: effectiveObservedRequests,
            observedCostUsd: effectiveObservedCost,
            totalObservedCostUsd: observedCost
          });
        }
      }
      const nextHistory = history.filter(s => s.resetTimeMs > now - SEVEN_DAYS_MS).slice(-96);
      if (nextHistory.length !== history.length) {
        history = nextHistory;
        historyMaterialChanged = true;
        historyDirty = true;
      }
      const shouldFlushHeartbeat = heartbeatAdvanced && (!lastHistoryWriteAt || now - lastHistoryWriteAt >= QUOTA_HEARTBEAT_FLUSH_MS);
      if (historyMaterialChanged || shouldFlushHeartbeat || (!lastSavedHistoryJson && history.length > 0)) {
        persistHistory(now);
      }
      if (priorCapsDirty) savePriorCaps();
      return { estimates: result };
    },
    flush(now = Date.now()) {
      return historyDirty ? persistHistory(now) : false;
    },
    samples(accountKey = '', now = Date.now()) {
      const scope = normalizeEmail(accountKey);
      const active = history.filter(s => s && s.active && Number.isFinite(s.resetTimeMs) && s.resetTimeMs > now - SEVEN_DAYS_MS);
      const hasScopedEntries = active.some(s => s.id.includes('::'));
      const scoped = scope ? active.filter(s => s.id.startsWith(`${scope}::`)) : [];
      const chosen = scoped.length ? scoped : (!scope || !hasScopedEntries ? active.filter(s => !s.id.includes('::')) : []);
      const latestByBucket = new Map();
      for (const entry of chosen) {
        const bucketId = entry.id.includes('::') ? entry.id.slice(entry.id.indexOf('::') + 2) : entry.id;
        if (!bucketId) continue;
        const prev = latestByBucket.get(bucketId);
        const curLastAt = Number.isFinite(entry.lastAt) ? entry.lastAt : 0;
        const prevLastAt = Number.isFinite(prev?.lastAt) ? prev.lastAt : 0;
        if (!prev || curLastAt > prevLastAt || (curLastAt === prevLastAt && entry.resetTimeMs > prev.resetTimeMs)) {
          latestByBucket.set(bucketId, {
            bucketId,
            resetTimeMs: entry.resetTimeMs,
            lastAt: Number.isFinite(entry.lastAt) ? entry.lastAt : null
          });
        }
      }
      return [...latestByBucket.values()];
    }
  };
}

// One cache per service, shared by windows. Neither the URL nor request headers depend on the account.
export function createResetReader({ directory, enabled, now = Date.now, fetcher = createProxyFetcher({ dataDir: directory }) }) {
  let nextCheck = 0, current = null, pending = null;
  return async function latestReset() {
    if (!enabled()) return null;
    if (pending) return pending;
    if (now() < nextCheck) return current;
    nextCheck = now() + 3600000;
    pending = (async () => {
      const res = await fetcher('https://gemini-resets.com/api/v1/status?ref=gh-agy-max', {
        method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(6000),
        timeoutMs: 6000, strictProxy: true
      });
      if (!res.ok || Number(res.headers?.get?.('content-length')) > 128 * 1024) {
        await res.body?.cancel?.();
        return null;
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of res.body) {
        bytes += chunk.byteLength;
        if (bytes > 128 * 1024) return null;
        chunks.push(chunk);
      }
      const item = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.data?.latest_reset;
      if (item?.announced === false || (item?.kind && item.kind !== 'reset')) return null;
      const announcedAt = Date.parse(item?.announced_at);
      const source = item?.source?.url;
      if (!Number.isFinite(announcedAt) || announcedAt > now() + 300000 || typeof source !== 'string'
          || !/^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{1,32}\/status\/\d{1,25}\/?$/.test(source)) return null;
      return { announcedAt, source, scope: item.scope === 'all' ? 'all' : 'limited',
        ...(item.verification === 'provisional' ? { provisional: true } : {}) };
    })().catch(() => null).then(item => {
      current = enabled() ? item : null;
      return current;
    }).finally(() => { pending = null; });
    return pending;
  };
}
