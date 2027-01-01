import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const shortHash = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
const KEEP_ALIVE_PROMPT = 'Reply OK only. Do not call any tools.';

// Reverted keep-alive pings linger at the tail of append-only transcript.jsonl until overwritten by a new turn.
function stripTrailingKeepAliveTurns(turns) {
  if (!Array.isArray(turns) || !turns.length) return turns;
  let end = turns.length;
  while (end > 0 && String(turns[end - 1]?.prompt || turns[end - 1]?.promptTitle || '').trim() === KEEP_ALIVE_PROMPT) end--;
  return end === turns.length ? turns : turns.slice(0, end);
}

function compactTurnsForWire(turns) {
  if (!Array.isArray(turns)) return turns;
  const trimOld = turns.length > 8;
  const keepFullFrom = turns.length - 3;
  return turns.map((turn, idx) => {
    const isOld = trimOld && idx < keepFullFrom;
    const rawCalls = Array.isArray(turn.toolCalls) ? turn.toolCalls : [];
    let hasTruncated = false;
    const toolCalls = isOld
      ? rawCalls.map(call => {
          const titleCut = typeof call.detailTitle === 'string' && call.detailTitle.length > 300;
          const outCut = typeof call.outputPreview === 'string' && call.outputPreview.length > 400;
          if (!titleCut && !outCut) return call;
          hasTruncated = true;
          return {
            ...call,
            detailTitle: titleCut ? call.detailTitle.slice(0, 300) + '…' : call.detailTitle,
            outputPreview: outCut ? call.outputPreview.slice(0, 400) + '…' : call.outputPreview,
            _truncated: true
          };
        })
      : rawCalls;
    const { toolGroups: _omitGroups, ...rest } = turn;
    return { ...rest, toolCalls, ...(hasTruncated ? { _hasTruncatedDetails: true } : {}) };
  });
}

function stableProgressForHash(progress) {
  if (!progress || typeof progress !== 'object') return null;
  if (Number.isFinite(progress.phaseStartedAtMs) || Number.isFinite(progress.startedAtMs)) {
    const { elapsedMs: _e, phaseElapsedMs: _pe, ...stable } = progress;
    return stable;
  }
  return progress;
}

function computeRemoteStateStamp(parsed, goal, rates, curSettings, compactWire, pricingDateKey) {
  if (!parsed || typeof parsed !== 'object' || parsed._degraded) return '';
  try {
    return shortHash(JSON.stringify([
      'ssh',
      parsed.conversationId || '',
      parsed.modelName || '',
      parsed.sqlite === false ? 0 : 1,
      parsed.hookEventsCount || 0,
      parsed.contextWindow || null,
      parsed.telemetry || null,
      parsed.turns || [],
      parsed.executions || [],
      parsed.requests || [],
      parsed.errors || [],
      parsed.transcriptGoal ?? null,
      stableProgressForHash(parsed.progress),
      goal ?? null,
      rates,
      curSettings,
      Boolean(compactWire),
      pricingDateKey
    ]));
  } catch {
    return '';
  }
}

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(`@agy-max/core/${name}`);
  const [
    { usageDashboard },
    { buildModelCacheTtlMap, cacheRatesForLatest },
    pricingApi,
    { createQuotaTracker, createResetReader },
    { createSafetyLogScanner },
    { createResponseModelIndex, lookupResponseModel },
    { estimateRequestsCost, summarizeSubagentSession },
    { computeSessionInputStamp, readConversationState }
  ] = await Promise.all([
    importCoreLib('analytics.mjs'),
    import('./lib/cache.mjs'),
    import('./lib/pricing.mjs'),
    import('./lib/quota.mjs'),
    import('./lib/safety-log.mjs'),
    import('./lib/response-models.mjs'),
    import('./lib/subagents.mjs'),
    importCoreLib('session-parser.mjs')
  ]);

  // Remote Control conversations have no local files; the core state API keeps the page's snapshot and parses it.
  const SESSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/;
  const readRemoteControlSession = (conversationId, remoteTrajectory) => readConversationState(bus, ctx, {
    conversationId, ...(remoteTrajectory && typeof remoteTrajectory === 'object' ? { remoteTrajectory } : {})
  }, '');

  const { createPricingStore, estimateCost } = pricingApi;
  // The live-burn meter prices the same requests; it gets the same tables through the bus service.
  ctx.provide?.('pricing', pricingApi);
  const pricing = createPricingStore(ctx.dataDir);
  const quota = createQuotaTracker(ctx.dataDir);
  const safetyLogs = createSafetyLogScanner(ctx.dataDir);
  const responseModels = createResponseModelIndex({ dataDir: ctx.dataDir });
  const remoteQuotas = new Map();
  const getRemoteQuota = sshHost => {
    const key = shortHash(sshHost);
    let tracker = remoteQuotas.get(key);
    if (!tracker) {
      tracker = createQuotaTracker(join(ctx.dataDir, 'remote-quota', key));
      remoteQuotas.set(key, tracker);
    }
    return tracker;
  };
  const knownAccountCount = () => bus.runSync('accounts.knownCount', 0);
  const SUBAGENT_CACHE_LIMIT = 64;
  const subagentSummaryCache = new Map();
  const REMOTE_DASHBOARD_CACHE_LIMIT = 32;
  const remoteDashboardCache = new Map();
  const remoteDashboardInflight = new Map();
  const REMOTE_QUOTA_CACHE_LIMIT = 32;
  const remoteQuotaCache = new Map();
  const remoteQuotaInflight = new Map();
  const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  let lastDashboardCache = null;
  let lastTtlMapCache = { stamp: '', map: {} };

  const storeRemoteDashboardCache = (sshHost, value) => {
    remoteDashboardCache.delete(sshHost);
    remoteDashboardCache.set(sshHost, value);
    if (remoteDashboardCache.size > REMOTE_DASHBOARD_CACHE_LIMIT) {
      remoteDashboardCache.delete(remoteDashboardCache.keys().next().value);
    }
  };

  const isHealthyRemoteDashboard = value => Boolean(
    value
    && !value._degraded
    && typeof value.dataStamp === 'string'
    && value.dataStamp
    && Array.isArray(value.requests)
  );

  const storeRemoteQuotaCache = (sshHost, value) => {
    remoteQuotaCache.delete(sshHost);
    remoteQuotaCache.set(sshHost, value);
    if (remoteQuotaCache.size > REMOTE_QUOTA_CACHE_LIMIT) {
      remoteQuotaCache.delete(remoteQuotaCache.keys().next().value);
    }
  };

  // Earliest cycle start across the sent buckets, matching what quota.observe filters by.
  const remoteQuotaSinceMs = (groups, now) => {
    let sinceMs = null;
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const bucket of group?.buckets || []) {
        const isWeekly = bucket?.window === 'weekly' || /weekly/i.test(String(bucket?.bucketId || ''));
        const windowMs = isWeekly ? SEVEN_DAYS_MS : FIVE_HOURS_MS;
        const start = Number.isFinite(bucket?.resetTimeMs) ? bucket.resetTimeMs - windowMs : now - windowMs;
        if (sinceMs == null || start < sinceMs) sinceMs = start;
      }
    }
    return sinceMs == null ? now - SEVEN_DAYS_MS : sinceMs;
  };

  const readRemoteQuotaRequests = (sshHost, sinceMs) => {
    const existing = remoteQuotaInflight.get(sshHost);
    if (existing && existing.sinceMs === sinceMs) {
      return existing.promise;
    }
    const run = async () => {
      try {
        if (existing) {
          await existing.promise.catch(() => null);
        }
        const cached = remoteQuotaCache.get(sshHost);
        const usable = isHealthyRemoteDashboard(cached) && cached.sinceMs === sinceMs;
        let remoteRes = usable
          ? await ctx.remote.quotaRequests(sshHost, { sinceMs, ifStamp: cached.dataStamp })
          : await ctx.remote.quotaRequests(sshHost, { sinceMs });
        if (remoteRes?.unchanged) {
          if (usable) {
            const merged = {
              ...cached,
              dataStamp: remoteRes.dataStamp || cached.dataStamp,
              updatedAtMs: Number.isFinite(remoteRes.updatedAtMs) ? remoteRes.updatedAtMs : cached.updatedAtMs
            };
            storeRemoteQuotaCache(sshHost, merged);
            return merged;
          }
          remoteRes = await ctx.remote.quotaRequests(sshHost, { sinceMs });
        }
        if (isHealthyRemoteDashboard(remoteRes)) {
          storeRemoteQuotaCache(sshHost, { ...remoteRes, sinceMs });
        }
        return remoteRes;
      } finally {
        if (remoteQuotaInflight.get(sshHost) === entry) {
          remoteQuotaInflight.delete(sshHost);
        }
      }
    };
    let start;
    const entry = {
      sinceMs,
      promise: new Promise((resolve, reject) => {
        start = () => run().then(resolve, reject);
      })
    };
    remoteQuotaInflight.set(sshHost, entry);
    start();
    return entry.promise;
  };

  const readRemoteDashboard = (sshHost, { force = false } = {}) => {
    const isForced = Boolean(force);
    const existing = remoteDashboardInflight.get(sshHost);
    if (existing && (!isForced || existing.force)) {
      return existing.promise;
    }
    const run = async () => {
      try {
        if (existing) {
          await existing.promise.catch(() => null);
        }
        const cached = remoteDashboardCache.get(sshHost);
        const hasStamp = Boolean(cached && !cached._degraded && typeof cached.dataStamp === 'string' && cached.dataStamp);
        let remoteRes = hasStamp
          ? await ctx.remote.dashboard(sshHost, { force: isForced, ifStamp: cached.dataStamp })
          : await ctx.remote.dashboard(sshHost, { force: isForced });
        if (remoteRes?.unchanged) {
          if (cached && Array.isArray(cached.requests)) {
            const merged = {
              ...cached,
              dataStamp: remoteRes.dataStamp || cached.dataStamp,
              updatedAtMs: Number.isFinite(remoteRes.updatedAtMs) ? remoteRes.updatedAtMs : cached.updatedAtMs
            };
            storeRemoteDashboardCache(sshHost, merged);
            return merged;
          }
          remoteRes = await ctx.remote.dashboard(sshHost, { force: isForced });
        }
        if (isHealthyRemoteDashboard(remoteRes)) {
          storeRemoteDashboardCache(sshHost, remoteRes);
        }
        return remoteRes;
      } finally {
        if (remoteDashboardInflight.get(sshHost) === entry) {
          remoteDashboardInflight.delete(sshHost);
        }
      }
    };
    let start;
    const entry = {
      force: isForced,
      promise: new Promise((resolve, reject) => {
        start = () => run().then(resolve, reject);
      })
    };
    remoteDashboardInflight.set(sshHost, entry);
    start();
    return entry.promise;
  };

  const resolveLocalModelCacheTtls = () => {
    try {
      const dash = usageDashboard(ctx.appDir, { force: false, cacheDir: ctx.dataDir });
      if (!dash || dash._degraded || !Array.isArray(dash.requests)) {
        return lastTtlMapCache.map;
      }
      if (!dash.requests.length) {
        lastTtlMapCache = { stamp: '', map: {} };
        return lastTtlMapCache.map;
      }
      const timeline = quota.timeline();
      const stamp = shortHash(JSON.stringify([dash.dataStamp || dash.totalRequests || 0, timeline]));
      if (stamp && lastTtlMapCache.stamp === stamp) return lastTtlMapCache.map;
      const annotated = timeline?.length
        ? dash.requests.map(r => ({ ...r, accountEmail: quota.emailAt(r.timestampMs) }))
        : dash.requests;
      const map = buildModelCacheTtlMap(annotated);
      lastTtlMapCache = { stamp, map };
      return map;
    } catch {
      return lastTtlMapCache.map;
    }
  };

  const ensureResolvedHost = async rpcCtx => {
    const sshHost = await rpcCtx.resolveHost();
    if (rpcCtx.sshKind === 'ssh' && !sshHost) {
      throw new Error('SSH 远端主机解析中，请稍候重试');
    }
    return sshHost;
  };

  bus.on('quota.recordAccount', 'telemetry', (_val, { email, atMs, count }) => {
    if (email) {
      quota.recordAccount(email, atMs || Date.now(), { knownAccountCount: count || knownAccountCount() });
    }
    return true;
  });

  bus.registerRpc('telemetry', ['state', 'telemetry.state'], async (request, rpcCtx) => {
    const sshHost = await ensureResolvedHost(rpcCtx);
    const parsed = await readConversationState(bus, ctx, request, sshHost);
    const { goal, settings: curSettings } = parsed;
    const rates = pricing.get().rates;
    const hasUndatedReq = Array.isArray(parsed?.requests) && parsed.requests.some(r => !Number.isFinite(r?.timestampMs));
    const hasScheduledRate = Array.isArray(rates) && rates.some(r => Boolean(r?.until));
    const pricingDateKey = hasUndatedReq && hasScheduledRate ? new Date().toISOString().slice(0, 10) : '';
    const accountTimeline = sshHost ? [] : quota.timeline();
    const modelCacheTtls = sshHost ? {} : resolveLocalModelCacheTtls();
    const stateModels = !sshHost && Array.isArray(parsed?.requests) && parsed.requests.length
      ? responseModels.resolve(ctx.appDir, parsed.requests, { force: false })
      : { byId: null, stamp: '' };
    const stateStamp = parsed?._degraded
      ? ''
      : !sshHost && parsed?._inputStamp
        ? shortHash(JSON.stringify([parsed._inputStamp, parsed.conversationId || '', goal, rates, curSettings, Boolean(request.compactWire), pricingDateKey, accountTimeline, lastTtlMapCache.stamp, stateModels.stamp]))
        : sshHost
          ? computeRemoteStateStamp(parsed, goal, rates, curSettings, request.compactWire, pricingDateKey)
          : '';
    if (stateStamp && request.ifStamp && request.ifStamp === stateStamp) {
      return { unchanged: true, conversationId: parsed.conversationId, _stamp: stateStamp };
    }
    const { _inputStamp: _dropInputStamp, _degraded: _dropDegraded, ...cleanParsed } = parsed;
    const annotatedRequests = !sshHost && Array.isArray(cleanParsed.requests)
      ? cleanParsed.requests.map(r => {
          const responseModel = lookupResponseModel(r, stateModels.byId);
          const accountEmail = r?.accountEmail || (accountTimeline?.length ? quota.emailAt(r.timestampMs) : '');
          if (!responseModel && (!accountEmail || r?.accountEmail)) return r;
          return {
            ...r,
            ...(accountEmail ? { accountEmail } : {}),
            ...(responseModel ? { responseModel } : {})
          };
        })
      : cleanParsed.requests;
    const metrics = {
      // The composer can be the first view opened. Send only the applicable rate.
      cacheDropRates: cacheRatesForLatest(annotatedRequests, rates),
      modelCacheTtls,
      costUsd: estimateRequestsCost(parsed.requests, rates),
      ...(parsed?._degraded ? { _degraded: true } : {}),
      ...(stateStamp ? { _stamp: stateStamp } : {})
    };
    if (request.method === 'telemetry.state' && request.metricsOnly) {
      return { conversationId: parsed.conversationId, ...metrics };
    }
    const visibleTurns = stripTrailingKeepAliveTurns(cleanParsed.turns);
    const telemetry = visibleTurns !== cleanParsed.turns && cleanParsed.telemetry
      ? { ...cleanParsed.telemetry, turnCount: visibleTurns.length }
      : cleanParsed.telemetry;
    return {
      ...cleanParsed,
      ...(telemetry ? { telemetry } : {}),
      ...(Array.isArray(visibleTurns)
        ? { turns: request.compactWire ? compactTurnsForWire(visibleTurns) : visibleTurns }
        : {}),
      ...(request.compactWire ? { _wireCompact: true } : {}),
      requests: annotatedRequests,
      ...metrics
    };
  });

  bus.registerRpc('telemetry', 'turn.details', async (request, rpcCtx) => {
    const cid = typeof request.conversationId === 'string' && SESSION_ID_RE.test(request.conversationId) ? request.conversationId : '';
    const turnNumber = Number(request.turnNumber);
    if (!cid || !Number.isInteger(turnNumber) || turnNumber < 1) throw new Error('无效的轮次参数');
    const sshHost = await ensureResolvedHost(rpcCtx);
    const parsed = sshHost
      ? await ctx.remote.state(sshHost, { conversationId: cid })
      : cid.startsWith('rc~')
        ? await readRemoteControlSession(cid)
        : ctx.parseSessionData(cid, { includeSessions: false, strict: true });
    const turn = (parsed?.turns || []).find(t => t.turnNumber === turnNumber);
    if (parsed?._degraded || !turn) {
      return { found: false, degraded: Boolean(parsed?._degraded), conversationId: cid, turnNumber, toolCalls: [], toolGroups: [] };
    }
    return {
      found: true,
      conversationId: cid,
      turnNumber,
      toolCalls: Array.isArray(turn.toolCalls) ? turn.toolCalls : [],
      toolGroups: Array.isArray(turn.toolGroups) ? turn.toolGroups : []
    };
  });

  bus.registerRpc('telemetry', 'subagents.stats', async (request, rpcCtx) => {
    const ids = Array.isArray(request.conversationIds)
      ? [...new Set(request.conversationIds.filter(id => typeof id === 'string' && SESSION_ID_RE.test(id)))].slice(0, 32)
      : [];
    const rates = pricing.get().rates;
    const ratesStamp = shortHash(JSON.stringify(rates));
    const items = {};
    const sshHost = await ensureResolvedHost(rpcCtx);
    const remoteSessions = sshHost && ids.length ? (await ctx.remote.subagents(sshHost, { conversationIds: ids }))?.sessions || {} : null;
    for (const id of ids) {
      try {
        let summary = null;
        if (remoteSessions) {
          summary = summarizeSubagentSession(remoteSessions[id], rates);
        } else if (id.startsWith('rc~')) {
          summary = summarizeSubagentSession(await readRemoteControlSession(id, request.remoteTrajectories?.[id]), rates);
        } else {
          const inputStamp = computeSessionInputStamp(ctx.appDir, id, null);
          const cacheKey = `${ctx.appDir}\0${id}`;
          const fullStamp = `${inputStamp}|${ratesStamp}`;
          const cached = inputStamp ? subagentSummaryCache.get(cacheKey) : null;
          if (cached && cached.stamp === fullStamp) {
            subagentSummaryCache.delete(cacheKey);
            subagentSummaryCache.set(cacheKey, cached);
            summary = cached.summary;
          } else {
            const parsed = ctx.parseSessionData(id, { includeSessions: false, strict: true, cache: false });
            summary = summarizeSubagentSession(parsed, rates);
            if (!parsed?._degraded && inputStamp) {
              subagentSummaryCache.delete(cacheKey);
              subagentSummaryCache.set(cacheKey, { stamp: fullStamp, summary });
              if (subagentSummaryCache.size > SUBAGENT_CACHE_LIMIT) {
                subagentSummaryCache.delete(subagentSummaryCache.keys().next().value);
              }
            }
          }
        }
        if (summary && (summary.telemetry?.stepCount > 0 || summary.telemetry?.requestCount > 0 || summary.contextWindow?.usedTokens > 0)) {
          items[id] = summary;
        }
      } catch { /* Skip unreadable or uninitialized subagent. */ }
    }
    return { items };
  });

  bus.registerRpc('telemetry', 'dashboard', async (request, rpcCtx) => {
    const sshHost = await ensureResolvedHost(rpcCtx);
    const activeEmail = typeof request.accountKey === 'string' ? request.accountKey.trim().toLowerCase() : '';
    if (!sshHost && activeEmail) {
      quota.recordAccount(activeEmail, Date.now(), { knownAccountCount: knownAccountCount() });
    }
    const force = request.force === true;
    const data = sshHost
      ? await readRemoteDashboard(sshHost, { force })
      : usageDashboard(ctx.appDir, { force, cacheDir: ctx.dataDir });
    const prices = pricing.get();
    const quotaSamples = sshHost ? getRemoteQuota(sshHost).samples(activeEmail) : quota.samples(activeEmail);
    const accountEmails = sshHost ? [] : quota.accounts();
    const accountTimeline = sshHost ? [] : quota.timeline();
    const rawRequests = Array.isArray(data?.requests) ? data.requests : [];
    const rawErrors = Array.isArray(data?.errors) ? data.errors : [];
    const resolvedModels = !sshHost
      ? responseModels.resolve(ctx.appDir, rawRequests.concat(rawErrors), { force })
      : { byId: null, stamp: '' };
    const hasUndatedReq = rawRequests.some(r => !Number.isFinite(r?.timestampMs));
    const hasScheduledRate = Array.isArray(prices?.rates) && prices.rates.some(r => Boolean(r?.until));
    const pricingDateKey = hasUndatedReq && hasScheduledRate ? new Date().toISOString().slice(0, 10) : '';
    const dashStamp = data?._degraded
      ? ''
      : shortHash(JSON.stringify([
          sshHost || 'local',
          data.dataStamp || data.updatedAtMs || 0,
          data.totalRequests || 0,
          data.totalErrors || 0,
          activeEmail,
          prices,
          quotaSamples,
          accountTimeline,
          accountEmails,
          pricingDateKey,
          resolvedModels.stamp
        ]));
    if (!force && dashStamp && request.ifStamp && request.ifStamp === dashStamp) {
      return { unchanged: true, _stamp: dashStamp, updatedAtMs: data.updatedAtMs };
    }
    if (!force && dashStamp && lastDashboardCache && lastDashboardCache.stamp === dashStamp) {
      return { ...lastDashboardCache.reply, updatedAtMs: data.updatedAtMs };
    }
    const { _degraded: _dropDegraded, ...cleanData } = data || {};
    const annotate = item => {
      if (sshHost) return item;
      const responseModel = lookupResponseModel(item, resolvedModels.byId);
      const accountEmail = quota.emailAt(item.timestampMs);
      return responseModel ? { ...item, accountEmail, responseModel } : { ...item, accountEmail };
    };
    const reply = {
      ...cleanData,
      pricing: prices,
      quotaSamples,
      accountEmails,
      activeAccountEmail: activeEmail,
      requests: (cleanData.requests || []).map(r => ({ ...annotate(r), costUsd: estimateCost(r, prices.rates) })),
      errors: (cleanData.errors || []).map(annotate),
      ...(data?._degraded ? { _degraded: true } : {}),
      ...(dashStamp ? { _stamp: dashStamp } : {})
    };
    if (dashStamp) lastDashboardCache = { stamp: dashStamp, reply };
    return reply;
  });

  // A window may still hold yesterday's settings. Merge only its one edit, without
  // yielding between get and set, so another composer's map is never replayed.
  bus.registerRpc('telemetry', 'telemetry.contextCap', ({ modelKey, tokens }) => {
    if (typeof modelKey !== 'string' || !modelKey.trim() || modelKey.length > 120
        || ['__proto__', 'prototype', 'constructor'].includes(modelKey)
        || (tokens !== null && (!Number.isInteger(tokens) || tokens < 1000 || tokens > 10000000))) {
      throw new Error('上下文窗口设置无效');
    }
    const next = { ...ctx.settings.get().contextWindowOverrides };
    if (tokens === null) delete next[modelKey];
    else next[modelKey] = tokens;
    if (Object.keys(next).length > 128) throw new Error('最多可为 128 个模型设置窗口上限');
    ctx.settings.set({ contextWindowOverrides: next });
    return { ok: true };
  });

  bus.registerRpc('telemetry', 'pricing.refresh', () => pricing.refresh());
  bus.registerRpc('telemetry', 'pricing.fxRate', () => pricing.fxRate());

  const latestReset = createResetReader({
    directory: ctx.dataDir,
    enabled: () => ctx.settings.get().quotaResetNotices === true
  });
  bus.registerRpc('telemetry', 'quota.latestReset', async () => ({ notice: await latestReset() }));

  bus.registerRpc('telemetry', 'quota.observe', async (request, rpcCtx) => {
    const sshHost = await ensureResolvedHost(rpcCtx);
    const rates = pricing.get().rates;
    const planKey = typeof request.planKey === 'string' ? request.planKey : '';
    if (sshHost) {
      const now = Date.now();
      let remoteReqs = null;
      if (typeof ctx.remote?.quotaRequests === 'function') {
        const windowed = await readRemoteQuotaRequests(sshHost, remoteQuotaSinceMs(request.groups, now)).catch(() => null);
        if (windowed && !windowed._degraded && Array.isArray(windowed.requests)) {
          remoteReqs = windowed.requests;
        }
      }
      if (!remoteReqs) {
        const remoteData = await readRemoteDashboard(sshHost, { force: false }).catch(() => null);
        remoteReqs = !remoteData || remoteData._degraded
          ? (remoteDashboardCache.get(sshHost)?.requests || [])
          : (Array.isArray(remoteData?.requests) ? remoteData.requests : []);
      }
      return getRemoteQuota(sshHost).observe(
        request.groups,
        remoteReqs,
        rates,
        now,
        request.accountKey,
        { knownAccountCount: 1, planKey, recordTimeline: false }
      );
    }
    const now = Date.now();
    const safetyEvents = safetyLogs.eventsSince(now - 7 * 24 * 60 * 60 * 1000, now);
    return quota.observe(
      request.groups,
      usageDashboard(ctx.appDir, { force: true, cacheDir: ctx.dataDir }).requests,
      rates,
      now,
      request.accountKey,
      { knownAccountCount: knownAccountCount(), planKey, safetyEvents }
    );
  });

  bus.onUnload('telemetry', () => {
    try { quota.flush?.(); } catch {}
    try { responseModels.clear(); } catch {}
    for (const tracker of remoteQuotas.values()) {
      try { tracker.flush?.(); } catch {}
    }
  });
}
