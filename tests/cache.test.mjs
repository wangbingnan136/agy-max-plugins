import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  cacheObservation,
  cacheRatesForLatest,
  buildModelCacheTtlMap,
  calibrateModelCacheTtl,
  attributeCacheDrop,
  annotateCacheDrops,
  normalizeCacheModelKey,
  estimateCjkAwareTokens,
  evaluateCacheKeepAliveState,
  evaluateTurnAlignedCompaction,
  selectActiveCacheSessionPools,
  verifyKeepAlivePingResult,
  KEEPALIVE_INTERVAL_MS,
  KEEPALIVE_DEADLINE_MS,
  KEEPALIVE_MAX_SESSIONS,
  HOT_COMPACT_MAX_SESSIONS,
  HOT_COMPACT_TOTAL_MS,
  LARGE_INLINE_LOG_TOKENS
} from '../plugins/telemetry/lib/cache.mjs';
import { evaluateCacheKeepAliveHook, inspectTranscriptTurnBoundary, readTranscriptLatestTokens } from '../plugins/telemetry/lib/cache-keepalive-hook.mjs';
import { buildLargeLogReferenceHint } from '../plugins/chat-flow/doc-compactor.mjs';
import { runKeepAliveHook } from '../plugins/telemetry/hooks/cache-keepalive.mjs';
import { normalizeSettings, registerPluginSettings } from '@agy-max/core-src/lib/settings.mjs';
import { PLUGIN_SETTINGS as TELEMETRY_SETTINGS } from '../plugins/telemetry/settings.mjs';

// The telemetry plugin defines these settings; the host registers them while it is loaded.
registerPluginSettings(TELEMETRY_SETTINGS);
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { coreUrl } from '../scripts/core-path.mjs';
test('cache observation countdown is explicitly estimated and never invents server expiration', () => {
  const request = { timestampMs: 1000, model: 'Gemini 4 Neon', inputTokens: 10, cacheReadTokens: 90, conversationId: 'c-1' };
  const first = cacheObservation([request], 61000);
  assert.equal(first.remainingMs, 240000);
  assert.equal(first.hitPercent, 90);
  assert.equal(first.estimated, true);
  assert.equal(first.serverExpiresAtMs, null);
  assert.equal(cacheObservation([request], 61000, 'c-1').remainingMs, 240000);
  assert.equal(cacheObservation([{ ...request, model: 'Gemini 4 Carbon' }], 31000).remainingMs, 90000);
  assert.equal(cacheObservation([request], 61000, 'c-other'), null);
  const elapsed = cacheObservation([request], 401000);
  assert.equal(elapsed.remainingMs, 0);
  assert.equal(elapsed.serverExpiresAtMs, null);
  assert.equal(cacheObservation([request], 500), null);
  assert.equal(cacheObservation([], 61000), null);
  assert.equal(cacheObservation([{ ...request, error: 'failed' }], 61000), null);
  assert.equal(cacheObservation([{ ...request, model: 'Unknown' }], 61000).remainingMs, null);
  assert.equal(cacheObservation([request, { ...request, timestampMs: 2000, cacheReadTokens: 0 }], 61000).hitPercent, 0);
});

test('keep-alive state machine enforces configurable minContextTokens, maxPings, hotCompactMinTokens, typing deferral, and fuses', () => {
  const baseReq = { timestampMs: 10_000, model: 'Gemini 4 Neon', inputTokens: 5_000, cacheReadTokens: 195_000 };

  // Warm -> Expiring -> Ping at 4m15s
  const warmObs = cacheObservation([baseReq], 10_000 + 60_000);
  const sWarm = evaluateCacheKeepAliveState({
    observation: warmObs, contextTokens: 200_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, now: 10_000 + 60_000
  });
  assert.equal(sWarm.stage, 'warm');
  assert.equal(sWarm.action, 'none');

  // Below default 150K (e.g. 87K) never fires ping unless custom minContextTokens is lowered
  const atPingTime = 10_000 + KEEPALIVE_INTERVAL_MS;
  const expObs = cacheObservation([baseReq], atPingTime);
  const sSmall = evaluateCacheKeepAliveState({
    observation: expObs, contextTokens: 87_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, now: atPingTime
  });
  assert.equal(sSmall.stage, 'expiring');
  assert.equal(sSmall.eligible, false);
  assert.equal(sSmall.action, 'none');

  const sCustomMin = evaluateCacheKeepAliveState({
    observation: expObs, contextTokens: 87_000, minContextTokens: 50_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, now: atPingTime
  });
  assert.equal(sCustomMin.eligible, true);
  assert.equal(sCustomMin.action, 'ping');

  // Typing within last 15s defers before 4m50s deadline, then fires at deadline
  const sDefer = evaluateCacheKeepAliveState({
    observation: expObs, contextTokens: 180_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, lastTypingAtMs: atPingTime - 5_000, now: atPingTime
  });
  assert.equal(sDefer.action, 'defer_typing');

  const atDeadline = 10_000 + KEEPALIVE_DEADLINE_MS;
  const sForce = evaluateCacheKeepAliveState({
    observation: cacheObservation([baseReq], atDeadline), contextTokens: 180_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, lastTypingAtMs: atDeadline - 3_000, now: atDeadline
  });
  assert.equal(sForce.action, 'ping');

  // Mid-band (180K >= 150K keep-alive, but < 280K hot-compact): stops after 3 pings without auto-compacting
  const after3At = 10_000 + HOT_COMPACT_TOTAL_MS;
  const lastTouch = after3At - KEEPALIVE_INTERVAL_MS;
  const obs3 = cacheObservation([{ ...baseReq, timestampMs: lastTouch }], after3At);
  const sMidNoCompact = evaluateCacheKeepAliveState({
    observation: obs3, contextTokens: 180_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true,
    sessionState: { anchorAtMs: 10_000, lastTouchAtMs: lastTouch, pingCount: 3 },
    now: after3At
  });
  assert.equal(sMidNoCompact.eligible, false);
  assert.equal(sMidNoCompact.action, 'none');

  // Large context (>= 280K) after 3 pings triggers hot compact (unless hotCompactMinTokens === 0)
  const sCompact = evaluateCacheKeepAliveState({
    observation: obs3, contextTokens: 320_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true,
    sessionState: { anchorAtMs: 10_000, lastTouchAtMs: lastTouch, pingCount: 3 },
    now: after3At
  });
  assert.equal(sCompact.action, 'compact');

  const sCompactOff = evaluateCacheKeepAliveState({
    observation: obs3, contextTokens: 320_000, hotCompactMinTokens: 0, isForeground: true, isIdle: true,
    keepAliveEnabled: true,
    sessionState: { anchorAtMs: 10_000, lastTouchAtMs: lastTouch, pingCount: 3 },
    now: after3At
  });
  assert.equal(sCompactOff.action, 'none');

  // Window expiring after the last allowed ping is a normal cool-down; only a missed ping (pings left) trips the sleep fuse.
  const cooledAt = lastTouch + 310_000;
  const cooledObs = cacheObservation([{ ...baseReq, timestampMs: lastTouch }], cooledAt);
  const sCooled = evaluateCacheKeepAliveState({
    observation: cooledObs, contextTokens: 180_000, isForeground: true, isIdle: true, keepAliveEnabled: true,
    sessionState: { anchorAtMs: 10_000, lastTouchAtMs: lastTouch, pingCount: 3 }, now: cooledAt
  });
  assert.equal(sCooled.stage, 'cold');
  assert.equal(sCooled.tripReason, '');
  const sMissed = evaluateCacheKeepAliveState({
    observation: cooledObs, contextTokens: 180_000, isForeground: true, isIdle: true, keepAliveEnabled: true,
    sessionState: { anchorAtMs: 10_000, lastTouchAtMs: lastTouch, pingCount: 1 }, now: cooledAt
  });
  assert.equal(sMissed.tripReason, 'expired_sleep');

  // Fuse checks: <50% hit rate and <15% quota
  assert.deepEqual(
    verifyKeepAlivePingResult({ pingRequest: { inputTokens: 80_000, cacheReadTokens: 20_000 } }),
    { ok: false, tripReason: 'low_hit', hitPercent: 20 }
  );
  assert.deepEqual(
    verifyKeepAlivePingResult({ pingRequest: { inputTokens: 2_000, cacheReadTokens: 98_000 }, quotaInfo: { fiveH: 0.12, weekly: 0.8 } }),
    { ok: false, tripReason: 'low_quota', hitPercent: null }
  );
  assert.deepEqual(
    verifyKeepAlivePingResult({ pingRequest: { inputTokens: 2_000, cacheReadTokens: 98_000 }, quotaInfo: { fiveH: 0.6, weekly: 0.5 } }),
    { ok: true, tripReason: '', hitPercent: 98 }
  );
});

test('low quota pauses automatic actions without changing cache warmth, and lowering the threshold resumes them', () => {
  const base = { observation: { lastRequestAtMs: 10_000, assumedWindowMs: 300_000, remainingMs: 186_000 }, now: 124_000, contextTokens: 200_000, isForeground: true, isIdle: true, keepAliveEnabled: true, quotaInfo: { fiveH: 0.8, weekly: 0.14 } };
  const paused = evaluateCacheKeepAliveState(base);
  assert.equal(paused.stage, 'warm');
  assert.equal(paused.quotaPaused, true);
  assert.equal(paused.tripReason, '');
  assert.equal(paused.eligible, false);
  const due = { ...base, now: 265_000, observation: { ...base.observation, remainingMs: 45_000 } };
  assert.equal(evaluateCacheKeepAliveState(due).action, 'none');
  const candidate = { contextTokens: 200_000, lastTouchAtMs: 10_000, assumedWindowMs: 300_000, isVisible: true };
  const { keepAlivePool } = selectActiveCacheSessionPools([{ ...candidate, cid: 'paused', isForeground: true, quotaPaused: true }, { ...candidate, cid: 'other' }], { now: 265_000, maxKeepAliveSessions: 2 });
  assert.deepEqual([...keepAlivePool], ['other']);
  assert.equal(evaluateCacheKeepAliveState({ ...due, minQuotaPercent: 14 }).action, 'ping');
  assert.equal(evaluateCacheKeepAliveState({ ...due, minQuotaPercent: 100, quotaInfo: { fraction: 1 } }).action, 'ping');
  assert.equal(evaluateCacheKeepAliveState({ ...due, minQuotaPercent: 0, quotaInfo: { fraction: 0 } }).action, 'ping');
  assert.equal(evaluateCacheKeepAliveState({ ...due, minQuotaPercent: 0, sessionState: { tripReason: 'error' } }).action, 'none');
  assert.equal(normalizeSettings({cacheKeepAliveMinQuotaPercent: 0}).cacheKeepAliveMinQuotaPercent, 0);
  assert.equal(normalizeSettings({cacheKeepAliveMinQuotaPercent: 101}).cacheKeepAliveMinQuotaPercent, 15);
});

test('byte pressure can trigger hot compaction without lowering the ping threshold or bypassing safety gates', () => {
  const lastTouchAtMs = 10_000;
  const observation = { lastRequestAtMs: lastTouchAtMs, assumedWindowMs: 300_000, remainingMs: 45_000 };
  const now = lastTouchAtMs + KEEPALIVE_INTERVAL_MS;
  const opts = { observation, now, contextTokens: 80_000, payloadOverLimit: true, isForeground: true, isIdle: true, keepAliveEnabled: true };
  const action = overrides => evaluateCacheKeepAliveState({ ...opts, ...overrides }).action;
  assert.equal(action(), 'compact');
  assert.equal(action({ now: now - 1 }), 'none');
  assert.equal(action({ lastTypingAtMs: now - 5_000 }), 'defer_typing');
  assert.equal(action({ now: lastTouchAtMs + KEEPALIVE_DEADLINE_MS, lastTypingAtMs: now + 30_000 }), 'compact');
  assert.equal(action({ contextTokens: 180_000 }), 'ping');
  assert.equal(action({ contextTokens: 180_000, sessionState: { pingCount: 3 } }), 'compact');
  for (const gate of [
    { payloadOverLimit: false }, { observation: null }, { now: lastTouchAtMs + 300_000 },
    { hotCompactMinTokens: 0 }, { keepAliveEnabled: false }, { isIdle: false }, { isForeground: false },
    { isCompactedTail: true }, { pausedForTurn: true }, { inFlight: true }, { quotaInfo: { fraction: .14 } },
    { sessionState: { tripReason: 'low_hit' } }
  ]) assert.equal(action(gate), 'none', JSON.stringify(gate));
});

test('PreToolUse cache keep-alive hook honors configurable cacheKeepAliveMinTokens and post-compact transcript token counts', () => {
  const payload = {
    hookEventName: 'PreToolUse',
    transcriptPath: '/tmp/fake-transcript.jsonl',
    toolCall: { name: 'run_command', args: { CommandLine: 'pytest -q', WaitMsBeforeAsync: 5000 } }
  };
  assert.deepEqual(
    evaluateCacheKeepAliveHook(payload, {
      settings: { enabled: true, cacheKeepAlive: true, cacheKeepAliveMinTokens: 150_000 },
      readLatestTokens: () => 185_000
    }),
    { decision: 'allow', overwrite: { NotificationTimeoutSeconds: 210 } }
  );
  // Post-compact short context (e.g. 62K < 150K) is skipped even if old transcript file is huge on disk
  assert.deepEqual(
    evaluateCacheKeepAliveHook(payload, {
      settings: { enabled: true, cacheKeepAlive: true, cacheKeepAliveMinTokens: 150_000 },
      statSize: () => 950_000,
      readLatestTokens: () => 62_000
    }),
    { decision: 'allow' }
  );
  // Custom lowered threshold (50K) activates for 62K
  assert.deepEqual(
    evaluateCacheKeepAliveHook(payload, {
      settings: { enabled: true, cacheKeepAlive: true, cacheKeepAliveMinTokens: 50_000 },
      readLatestTokens: () => 62_000
    }),
    { decision: 'allow', overwrite: { NotificationTimeoutSeconds: 210 } }
  );
  // Daemon process is untouched
  assert.deepEqual(
    evaluateCacheKeepAliveHook(
      { ...payload, toolCall: { name: 'run_command', args: { CommandLine: 'npm run dev', IsDaemon: true } } },
      { settings: { enabled: true, cacheKeepAlive: true }, readLatestTokens: () => 250_000 }
    ),
    { decision: 'allow' }
  );
  assert.deepEqual(
    runKeepAliveHook(JSON.stringify(payload), 'PreToolUse', { settings: { enabled: true, cacheKeepAlive: false }, readLatestTokens: () => 250_000 }),
    { decision: 'allow' }
  );
});

test('prefixLock freezes Turn-1 plannerConfig and moves dynamic /goal + mid-session toggles to hidden tail item, and sendKeepAlivePing reverts cleanly', async () => {
  const sentPayloads = [];
  const reverted = [];
  let trajSteps = [
    { metadata: { index: 0 }, step: { case: 'userInput' } },
    { metadata: { index: 1 }, step: { case: 'plannerResponse' } }
  ];
  let genMetas = [];
  let beforeTrajectoryReturns;
  const service = {
    forkConversation() {},
    async getCascadeTrajectory() {
      await beforeTrajectoryReturns?.();
      return { trajectory: { steps: trajSteps, generatorMetadata: genMetas } };
    },
    async sendUserCascadeMessage(p) {
      sentPayloads.push(structuredClone(p));
      if (p.items?.[0]?.chunk?.value === 'Reply OK only. Do not call any tools.') {
        trajSteps = [
          ...trajSteps,
          { metadata: { index: 2 }, step: { case: 'userInput', value: { items: p.items } } },
          { metadata: { index: 3 }, step: { case: 'plannerResponse' } }
        ];
        // Shape captured from the live client's getCascadeTrajectory (usage counts are BigInt).
        genMetas = [{ metadata: { case: 'chatModel', value: { usage: { inputTokens: 1500n, cacheReadTokens: 88500n } } }, error: '' }];
      }
      return p;
    }
  };
  const chatCtx = {
    cascadeContext: { state: { conversationId: 'conv-lock' } },
    stepHandler: {
      async revertToIndex(cid, idx, opts) {
        reverted.push({ cid, idx, opts });
        trajSteps = trajSteps.slice(0, idx + 1);
      }
    }
  };
  const pillOriginal = props => ({ renderedPill: props });
  const element = {
    '__reactFiber$fixture': {
      tag: 10, type: {}, memoizedProps: { value: chatCtx },
      return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null }
    }
  };
  const context = vm.createContext({
    setTimeout,
    clearTimeout,
    document: { querySelector: () => element, querySelectorAll: () => [element] },
    sjc: () => ({ plannerConfig: {}, checkpointConfig: {} }),
    pillSym: pillOriginal,
    __agyNativeBindings: {
      names: { resolve: 'sjc', segment: 'Yyc', menu: 'lHc', contextScopePill: 'pillSym' },
      commonSchemas: {
        DynamicContextScopeItemSchema: {},
        SlashCommandInfoSchema: {},
        SlashCommandScopeItemSchema: { field: { info: { message: { $kind: 'info-nested' } } } },
        ContextScopeItemSchema: {
          field: {
            slashCommand: {
              message: {
                $kind: 'slash-nested',
                field: { info: { message: { $kind: 'info-nested' } } }
              }
            }
          }
        },
        TextOrScopeItemSchema: {}
      }
    },
    HU: m => m.index,
    I: {
      CascadeConfigSchema: {},
      CascadePlannerConfigSchema: {},
      PromptSectionCustomizationConfigSchema: {},
      PromptSectionSchema: {},
      TextOrScopeItemSchema: {}
    },
    tc: (_, v) => structuredClone(v || {}),
    Wb: (_, v) => v
  });
  vm.runInContext(readFileSync(coreUrl('lib/native-client.js'), 'utf8'), context);
  // Injection order: the core adapter, then the plugins' early scripts that add their adapter methods.
  for (const script of ['../plugins/chat-flow/native-chat-flow-core.js', '../plugins/telemetry/native-telemetry-core.js']) {
    vm.runInContext(readFileSync(new URL(script, import.meta.url), 'utf8'), context);
  }
  const adapter = context.__agyNativeAdapter;
  adapter.setStageUpdates(true);
  adapter.setGoalBar(true);
  adapter.setPrefixLock(true);

  // Turn 1: snapshots [stageUpdates] only; /goal goes to tail dynamicContext
  adapter.setConversationGoal('conv-lock', {
    text: 'Keep prefix frozen',
    status: 'active',
    checklist: [{ id: '1', text: 'Step A', done: false }],
    guardrails: []
  });
  await service.sendUserCascadeMessage({
    cascadeId: 'conv-lock',
    items: [{ chunk: { case: 'text', value: 'hello turn 1' } }]
  });
  const turn1Planner = sentPayloads[0].cascadeConfig.plannerConfig;
  assert.equal(turn1Planner.noToolExplanation, false);
  assert.equal(turn1Planner.promptSectionCustomizationConfig, undefined, 'stage/IO/coding rules ship as plugin rule files');
  assert.equal(sentPayloads[0].items.length, 2);
  assert.equal(sentPayloads[0].items[1].chunk.value.scopeItem.value.providerLabel, '__agy_tail_ctx__');
  assert.ok(sentPayloads[0].items[1].chunk.value.scopeItem.value.itemValue.includes('- [ ] Step A'));

  // Hidden tail scope pill renders null in UI while normal pills render through Original
  assert.equal(context.pillSym({ item: sentPayloads[0].items[1].chunk.value }), null);
  assert.ok(context.pillSym({ item: { scopeItem: { case: 'dynamicContext', value: { providerLabel: 'other' } } } }).renderedPill);

  // Turn 2: toggle stageUpdates OFF + check off [x] Step A -> frozen Page-1 planner config stays 100% identical!
  adapter.setStageUpdates(false);
  adapter.setConversationGoal('conv-lock', {
    text: 'Keep prefix frozen',
    status: 'active',
    checklist: [{ id: '1', text: 'Step A', done: true }],
    guardrails: []
  });
  await service.sendUserCascadeMessage({
    cascadeId: 'conv-lock',
    items: [{ chunk: { case: 'text', value: 'hello turn 2' } }]
  });
  assert.deepEqual(sentPayloads[1].cascadeConfig.plannerConfig, turn1Planner);
  const turn2Tail = sentPayloads[1].items[1].chunk.value.scopeItem.value.itemValue;
  assert.ok(turn2Tail.includes('- [x] Step A'));

  // Keep-alive ping sends minimal message, reads usage, and reverts conversationOnly to step 1
  const pingRes = await adapter.sendKeepAlivePing('conv-lock', { pollMs: 10, timeoutMs: 1000 });
  assert.equal(pingRes.ok, true);
  assert.equal(pingRes.revertedTo, 1);
  assert.equal(pingRes.cacheReadTokens, 88500);
  assert.deepEqual(JSON.parse(JSON.stringify(reverted)), [{ cid: 'conv-lock', idx: 1, opts: { conversationOnly: true } }]);

  // Background hot compact sends native ContextScopeItem(slashCommand -> SlashCommandScopeItem) without touching composer
  const compactRes = await adapter.sendBackgroundCompact('conv-lock');
  assert.equal(compactRes.ok, true);
  assert.equal(compactRes.method, 'slashCommand');
  const compactItem = sentPayloads.at(-1).items[0];
  assert.equal(compactItem.chunk.case, 'item');
  assert.equal(compactItem.chunk.value.scopeItem.case, 'slashCommand');
  assert.equal(compactItem.chunk.value.scopeItem.value.info.name, 'compact');
  assert.equal(compactItem.chunk.value.scopeItem.value.info.type, 1);
  assert.equal(compactItem.chunk.value.scopeItem.value.info.icon, 'collapse_all');

  // Prefer live SlashCommandInfo from getSlashCommands when available, and work even if top-level schema exports are absent
  const savedTopSlash = context.__agyNativeBindings.commonSchemas.SlashCommandScopeItemSchema;
  const savedTopInfo = context.__agyNativeBindings.commonSchemas.SlashCommandInfoSchema;
  delete context.__agyNativeBindings.commonSchemas.SlashCommandScopeItemSchema;
  delete context.__agyNativeBindings.commonSchemas.SlashCommandInfoSchema;
  service.getSlashCommands = async () => ({
    commands: [{ info: { name: 'compact', type: 1, icon: 'collapse_all', displayName: 'Compact' } }]
  });
  const liveCompactRes = await adapter.sendBackgroundCompact('conv-lock');
  assert.equal(liveCompactRes.ok, true);
  assert.equal(sentPayloads.at(-1).items[0].chunk.value.scopeItem.value.info.displayName, 'Compact');
  delete service.getSlashCommands;
  context.__agyNativeBindings.commonSchemas.SlashCommandScopeItemSchema = savedTopSlash;
  context.__agyNativeBindings.commonSchemas.SlashCommandInfoSchema = savedTopInfo;

  // Manual native /compact slash command must not receive __agy_tail_ctx__
  await service.sendUserCascadeMessage({
    cascadeId: 'conv-lock',
    items: [
      { chunk: { case: 'item', value: { scopeItem: { case: 'slashCommand', value: { info: { name: 'compact', type: 1, icon: 'collapse_all' } } } } } },
      { chunk: { case: 'text', value: ' ' } }
    ]
  });
  assert.equal(sentPayloads.at(-1).items.length, 2, 'native /compact slash command must not append hidden tail context');

  // Missing slashCommand schema must abort safely instead of sending plain text "/compact" to the LLM
  const savedCsi = context.__agyNativeBindings.commonSchemas.ContextScopeItemSchema;
  delete context.__agyNativeBindings.commonSchemas.ContextScopeItemSchema;
  delete context.__agyNativeBindings.commonSchemas.SlashCommandScopeItemSchema;
  const beforeMissingSchema = sentPayloads.length;
  const missingSchemaRes = await adapter.sendBackgroundCompact('conv-lock');
  assert.equal(missingSchemaRes.ok, false);
  assert.equal(missingSchemaRes.reason, 'no_compact_schema');
  assert.equal(sentPayloads.length, beforeMissingSchema, 'must never fall back to sending plain text /compact');
  context.__agyNativeBindings.commonSchemas.ContextScopeItemSchema = savedCsi;
  context.__agyNativeBindings.commonSchemas.SlashCommandScopeItemSchema = savedTopSlash;

  // Direct RPC path MUST be used even when chatCtx.sendMessage is mounted and tmpl has no metadata (Antigravity 2.43.1+)
  let nativeCtxSendCalls = 0;
  chatCtx.sendMessage = async () => {
    nativeCtxSendCalls++;
    throw new Error('keep-alive must never invoke chatCtx.sendMessage');
  };
  const pingDirect = await adapter.sendKeepAlivePing('conv-lock', { pollMs: 10, timeoutMs: 1000 });
  assert.equal(pingDirect.ok, true);
  assert.equal(nativeCtxSendCalls, 0, 'keep-alive ping must bypass chatCtx.sendMessage to avoid optimistic UI deadlocks');
  assert.deepEqual(sentPayloads.at(-1).cascadeConfig.plannerConfig, turn1Planner);
  assert.equal(sentPayloads.at(-1).metadata, undefined);

  // Regression guards: ALL non-idle mid-execution states MUST block keep-alive and NEVER call revertToIndex!
  const prevRevertCount = reverted.length;
  const busyTrajectories = [
    // 1. Model streaming / generating (GENERATING=8 or RUNNING=2)
    [
      { metadata: { index: 0 }, status: 3, step: { case: 'userInput' } },
      { metadata: { index: 1 }, status: 8, step: { case: 'plannerResponse' } }
    ],
    // 2. User sent message, waiting on slow cold-start TTFT (tail is userInput)
    [
      { metadata: { index: 0 }, status: 3, step: { case: 'userInput' } }
    ],
    // 3. Model emitted tool call (status=3 DONE), waiting 5+ minutes for slow command/MCP tool to finish
    [
      { metadata: { index: 0 }, status: 3, step: { case: 'userInput' } },
      { metadata: { index: 1 }, status: 3, step: { case: 'plannerResponse', value: { toolCalls: [{ name: 'run_command' }] } } }
    ],
    // 4. Tool result step ('generic') just landed, waiting for next LLM turn (exact Image #1 bug!)
    [
      { metadata: { index: 0 }, status: 3, step: { case: 'userInput' } },
      { metadata: { index: 1 }, status: 3, step: { case: 'plannerResponse', value: { toolCalls: [{ name: 'apply_edits' }] } } },
      { metadata: { index: 2 }, status: 3, step: { case: 'generic' } }
    ],
    // 5. Step waiting on user permission/approval (WAITING=9) or PENDING=1
    [
      { metadata: { index: 0 }, status: 3, step: { case: 'userInput' } },
      { metadata: { index: 1 }, status: 9, step: { case: 'runCommand' } }
    ]
  ];
  for (const stepsCase of busyTrajectories) {
    trajSteps = stepsCase;
    const blocked = await adapter.sendKeepAlivePing('conv-lock', { pollMs: 10, timeoutMs: 200 });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'busy');
    assert.equal(reverted.length, prevRevertCount, 'must NEVER call revertToIndex while any step or tool loop is in progress');
  }

  // Live client snapshot: an idle conversation keeps executorMetadata at its proto default (terminationReason 0)
  // and a user-stopped turn ends on a CANCELED (6) plannerResponse. Both must count as idle.
  let liveStatus = 1;
  chatCtx.cascadeContext.state.agentStateProvider = {
    getState: () => ({
      conversationId: 'conv-lock', status: liveStatus, turns: [{ startStepIndex: 0 }],
      executorMetadata: { terminationReason: 0 },
      trajectorySlice: { stepsInSlice: [
        { status: 3, step: { case: 'userInput' } },
        { status: 6, step: { case: 'plannerResponse', value: { response: 'partial' } } }
      ] }
    })
  };
  assert.equal(adapter.isConversationIdleForKeepAlive('conv-lock'), true);
  liveStatus = 2;
  assert.equal(adapter.isConversationIdleForKeepAlive('conv-lock'), false);

  const sentBeforeCompactRace = sentPayloads.length;
  let compactRpcCalls = 0;
  service.compactConversation = async () => { compactRpcCalls++; };
  liveStatus = 1;
  trajSteps = busyTrajectories[1];
  assert.equal((await adapter.sendBackgroundCompact('conv-lock')).reason, 'busy');
  assert.equal(compactRpcCalls, 0, 'trajectory tail alone must block the RPC');

  trajSteps = [{ metadata: { index: 1 }, step: { case: 'plannerResponse' } }];
  let releaseTrajectory;
  beforeTrajectoryReturns = () => new Promise(resolve => { releaseTrajectory = resolve; });
  const pendingCompact = adapter.sendBackgroundCompact('conv-lock');
  liveStatus = 2;
  releaseTrajectory();
  assert.equal((await pendingCompact).reason, 'busy');
  assert.equal(compactRpcCalls, 0, 'live state changed while the trajectory was loading');
  assert.equal(sentPayloads.length, sentBeforeCompactRace);

  liveStatus = 1;
  beforeTrajectoryReturns = undefined;
  service.compactConversation = async () => {
    liveStatus = 2;
    throw new Error('compact RPC failed');
  };
  assert.equal((await adapter.sendBackgroundCompact('conv-lock')).reason, 'busy');
  assert.equal(sentPayloads.length, sentBeforeCompactRace, 'a failed RPC must not fall back to /compact mid-turn');
});

test('sendKeepAlivePing uses trajectory userConfig on cold start, cancels on mid-stream timeout, and surfaces revert failures', async () => {
  const sentPayloads = [];
  const canceled = [];
  const svcReverted = [];
  const coldUserConfig = { plannerConfig: { requestedModel: { choice: { case: 'model', value: 1041 } } } };
  const coldAgentSpec = { config: { case: 'builtinAgent' } };
  const otherUserConfig = { plannerConfig: { requestedModel: { choice: { case: 'model', value: 999 } } } };
  let trajSteps = [
    { metadata: { index: 0 }, status: 3, step: { case: 'userInput', value: { userConfig: coldUserConfig, userAgentSpec: coldAgentSpec } } },
    { metadata: { index: 1 }, status: 3, step: { case: 'plannerResponse' } }
  ];
  let genMetas = [{ metadata: { case: 'chatModel', value: { usage: { inputTokens: 100n, cacheReadTokens: 50000n } } }, error: '' }];
  let pingMode = 'ok';
  let revertMode = 'ok';
  const service = {
    forkConversation() {},
    async getCascadeTrajectory() {
      return { trajectory: { steps: trajSteps, generatorMetadata: genMetas } };
    },
    async sendUserCascadeMessage(p) {
      sentPayloads.push(structuredClone(p));
      if (p.items?.[0]?.chunk?.value === 'Reply OK only. Do not call any tools.') {
        if (pingMode === 'rejected') throw Error('send rejected');
        if (pingMode === 'timeout_after_advance') {
          trajSteps = [
            ...trajSteps,
            { metadata: { index: 2 }, status: 3, step: { case: 'userInput', value: { items: p.items } } },
            { metadata: { index: 3 }, status: 8, step: { case: 'plannerResponse' } }
          ];
        } else {
          trajSteps = [
            ...trajSteps,
            { metadata: { index: 2 }, status: 3, step: { case: 'userInput', value: { items: p.items } } },
            { metadata: { index: 3 }, status: 3, step: { case: 'plannerResponse' } }
          ];
          if (pingMode === 'user_interleaved') {
            trajSteps.push({ metadata: { index: 4 }, status: 3, step: { case: 'userInput', value: { items: [{chunk: {case:'text', value:'my next question'}}] } } },
              { metadata: { index: 5 }, status: 3, step: { case: 'plannerResponse' } });
          }
          genMetas = [...genMetas, { metadata: { case: 'chatModel', value: { usage: { inputTokens: 1200n, cacheReadTokens: 91000n } } }, error: '' }];
        }
      }
      return p;
    },
    async cancelCascadeInvocation(req) {
      canceled.push(structuredClone(req));
    },
    async revertToCascadeStep(cid, idx, overrideCfg, conversationOnly) {
      svcReverted.push({ cid, idx, overrideCfg, conversationOnly });
      if (revertMode === 'throw') throw new Error('revert_boom');
      if (revertMode === 'sent_as_prompt') return { sentAsPrompt: true };
      trajSteps = trajSteps.slice(0, idx + 1);
      return { sentAsPrompt: false };
    }
  };
  let ctxSendCalls = 0;
  const chatCtx = {
    cascadeContext: { state: { conversationId: 'conv-other' } },
    sendMessage: async () => { ctxSendCalls++; }
  };
  const element = {
    '__reactFiber$fixture': {
      tag: 10, type: {}, memoizedProps: { value: chatCtx },
      return: { tag: 10, type: {}, memoizedProps: { value: service }, return: null }
    }
  };
  const context = vm.createContext({
    setTimeout,
    clearTimeout,
    document: { querySelector: () => element, querySelectorAll: () => [element] },
    __agyNativeBindings: { names: { resolve: 'sjc', segment: 'Yyc', menu: 'lHc' }, commonSchemas: { TextOrScopeItemSchema: {} } },
    HU: m => m.index,
    I: { CascadeConfigSchema: {}, TextOrScopeItemSchema: {} },
    tc: (_, v) => structuredClone(v || {}),
    Wb: (_, v) => v
  });
  vm.runInContext(readFileSync(coreUrl('lib/native-client.js'), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../plugins/telemetry/native-telemetry-core.js', import.meta.url), 'utf8'), context);
  const adapter = context.__agyNativeAdapter;
  adapter.ensureRequestHook();

  // Populate latestRequestTemplate from a different conversation (with metadata + different model)
  await service.sendUserCascadeMessage({
    cascadeId: 'conv-other',
    metadata: { apiKey: 'legacy-key' },
    cascadeConfig: otherUserConfig,
    items: [{ chunk: { case: 'text', value: 'other session message' } }]
  });

  // 1. Cold-start background session without chatCtx: canKeepAliveBackground works via svc.revertToCascadeStep,
  // sends own userConfig + userAgentSpec (never borrowing conv-other's model), and reverts via svc RPC
  assert.equal(adapter.canKeepAliveBackground('conv-cold'), true);
  const coldRes = await adapter.sendKeepAlivePing('conv-cold', { pollMs: 10, timeoutMs: 500 });
  assert.equal(coldRes.ok, true);
  assert.equal(coldRes.cacheReadTokens, 91000);
  assert.equal(ctxSendCalls, 0);
  assert.deepEqual(sentPayloads.at(-1).cascadeConfig, coldUserConfig);
  assert.deepEqual(sentPayloads.at(-1).customAgentSpec, coldAgentSpec);
  assert.equal(sentPayloads.at(-1).metadata?.apiKey, 'legacy-key');
  assert.deepEqual(svcReverted.at(-1), { cid: 'conv-cold', idx: 1, overrideCfg: undefined, conversationOnly: true });

  // 2. Timeout after advanced=true (step appended, still GENERATING) MUST cancel invocation, revert, and report timeout
  pingMode = 'timeout_after_advance';
  const timeoutRes = await adapter.sendKeepAlivePing('conv-cold', { pollMs: 10, timeoutMs: 500 });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.reason, 'error');
  assert.equal(timeoutRes.error, 'timeout');
  assert.deepEqual(canceled, [{ cascadeId: 'conv-cold' }]);
  assert.equal(trajSteps.length, 2, 'must revert even after mid-stream timeout');

  // 3. Revert returning { sentAsPrompt: true } MUST fail instead of claiming ok
  pingMode = 'ok';
  revertMode = 'sent_as_prompt';
  const promptRevertRes = await adapter.sendKeepAlivePing('conv-cold', { pollMs: 10, timeoutMs: 500 });
  assert.equal(promptRevertRes.ok, false);
  assert.equal(promptRevertRes.reason, 'error');
  assert.equal(promptRevertRes.error, 'revert_sent_as_prompt');
  trajSteps = trajSteps.slice(0, 2);

  // 4. Revert throwing MUST surface the error instead of swallowing it
  revertMode = 'throw';
  const throwRevertRes = await adapter.sendKeepAlivePing('conv-cold', { pollMs: 10, timeoutMs: 500 });
  assert.equal(throwRevertRes.ok, false);
  assert.equal(throwRevertRes.reason, 'error');
  assert.equal(throwRevertRes.error, 'revert_boom');
  trajSteps = trajSteps.slice(0, 2);

  revertMode = 'ok';
  const countBefore = svcReverted.length;
  for (pingMode of ['rejected', 'user_interleaved']) {
    const res = await adapter.sendKeepAlivePing('conv-cold', { pollMs: 10, timeoutMs: 500 });
    assert.equal(res.ok, false);
    assert.equal(svcReverted.length, countBefore, 'must not undo a user turn after a rejected or interleaved ping');
    assert.equal(canceled.length, 1, 'must not cancel an unrelated user invocation');
  }
  assert.equal(trajSteps.length, 6);

  // 5. Missing svc.sendUserCascadeMessage disables keep-alive even when chatCtx.sendMessage exists
  const savedSend = service.sendUserCascadeMessage;
  delete service.sendUserCascadeMessage;
  assert.equal(adapter.canKeepAliveBackground('conv-other'), false);
  const noSendRes = await adapter.sendKeepAlivePing('conv-other', { pollMs: 10, timeoutMs: 500 });
  assert.equal(noSendRes.ok, false);
  assert.equal(noSendRes.reason, 'no_send');
  assert.equal(ctxSendCalls, 0);
  service.sendUserCascadeMessage = savedSend;
});

test('normalizeSettings and readTranscriptLatestTokens validate configurable thresholds and post-compact transcripts', () => {
  const defaults = normalizeSettings({});
  assert.equal(defaults.cacheKeepAliveMinTokens, 150_000);
  assert.equal(defaults.cacheKeepAliveMaxPings, 3);
  assert.equal(defaults.cacheKeepAliveMaxSessions, 5);
  assert.equal(defaults.cacheHotCompactMinTokens, 280_000);
  assert.equal(defaults.cacheHotCompactMaxSessions, 5);

  const custom = normalizeSettings({
    cacheKeepAliveMinTokens: 200_000,
    cacheKeepAliveMaxPings: 5,
    cacheKeepAliveMaxSessions: 8,
    cacheHotCompactMinTokens: 0,
    cacheHotCompactMaxSessions: 120
  });
  assert.equal(custom.cacheKeepAliveMinTokens, 200_000);
  assert.equal(custom.cacheKeepAliveMaxPings, 5);
  assert.equal(custom.cacheKeepAliveMaxSessions, 8);
  assert.equal(custom.cacheHotCompactMinTokens, 0);
  assert.equal(custom.cacheHotCompactMaxSessions, 120);

  const customZeroCompact = normalizeSettings({ cacheHotCompactMaxSessions: 0 });
  assert.equal(customZeroCompact.cacheHotCompactMaxSessions, 0);

  const invalid = normalizeSettings({
    cacheKeepAliveMinTokens: 500,
    cacheKeepAliveMaxPings: 99,
    cacheKeepAliveMaxSessions: 0,
    cacheHotCompactMinTokens: -10,
    cacheHotCompactMaxSessions: -1
  });
  assert.equal(invalid.cacheKeepAliveMinTokens, 150_000);
  assert.equal(invalid.cacheKeepAliveMaxPings, 3);
  assert.equal(invalid.cacheKeepAliveMaxSessions, 5);
  assert.equal(invalid.cacheHotCompactMinTokens, 280_000);
  assert.equal(invalid.cacheHotCompactMaxSessions, 5);

  const dir = mkdtempSync(join(tmpdir(), 'agy-tx-'));
  try {
    const tx = join(dir, 'transcript.jsonl');
    writeFileSync(tx, [
      JSON.stringify({ step_index: 10, type: 'PLANNER_RESPONSE', input_tokens: 4000, cache_read_tokens: 210000 }),
      JSON.stringify({ step_index: 11, type: 'GENERIC', content: 'ok' })
    ].join('\n') + '\n');
    assert.equal(readTranscriptLatestTokens(tx), 214_000);

    writeFileSync(tx, [
      JSON.stringify({ step_index: 10, type: 'PLANNER_RESPONSE', input_tokens: 4000, cache_read_tokens: 210000 }),
      JSON.stringify({ step_index: 12, type: 'CHECKPOINT', status: 'DONE' })
    ].join('\n') + '\n');
    assert.equal(readTranscriptLatestTokens(tx), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('calibrateModelCacheTtl learns per-model TTL bidirectionally, caps probabilistic Gemini LRU tails, and filters poisoned/error chains', () => {
  assert.equal(normalizeCacheModelKey('Gemini 4 Neon (XHigh)'), 'gemini-4-neon');
  assert.equal(normalizeCacheModelKey('Orchestrator Gemini 4 Neon Extra High'), 'gemini-4-neon');
  assert.equal(normalizeCacheModelKey('Claude Sonnet 4.6 (Thinking)'), 'claude-sonnet-4-6');

  const base = 1_700_000_000_000;
  // Carbon defaults to 2m (120s) and triggers keep-alive ping at 90s
  const carbonReq = { id: 'cb1', conversationId: 'cb', model: 'Gemini 4 Carbon (High)', timestampMs: base, inputTokens: 5_000, cacheReadTokens: 195_000 };
  const carbonObsAt90s = cacheObservation([carbonReq], base + 90_000, 'cb');
  assert.equal(carbonObsAt90s.assumedWindowMs, 120_000);
  const carbonEvalAt90s = evaluateCacheKeepAliveState({
    observation: carbonObsAt90s, contextTokens: 200_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, now: base + 90_000
  });
  assert.equal(carbonEvalAt90s.stage, 'expiring');
  assert.equal(carbonEvalAt90s.action, 'ping');

  // Consistent 12m warm hits on Claude 1h tier promote to 15m (900_000ms), ignoring non-TTL drops
  const crossHistory = [
    { id: 'h1', conversationId: 'old-1', model: 'Claude Sonnet 4.6', timestampMs: base, inputTokens: 20_000, cacheReadTokens: 0 },
    { id: 'h2', conversationId: 'old-1', model: 'Claude Sonnet 4.6 (Thinking)', timestampMs: base + 720_000, inputTokens: 2_000, cacheReadTokens: 19_000 },
    { id: 'h2b', conversationId: 'old-1b', model: 'Claude Sonnet 4.6', timestampMs: base + 800_000, inputTokens: 20_000, cacheReadTokens: 0 },
    { id: 'h2c', conversationId: 'old-1b', model: 'Claude Sonnet 4.6', timestampMs: base + 1_530_000, inputTokens: 2_000, cacheReadTokens: 19_000 },
    // Compaction + short drop + account switch must NOT tighten TTL
    { id: 'h3', conversationId: 'old-2', model: 'Claude Sonnet 4.6', timestampMs: base + 1_600_000, inputTokens: 2_000, cacheReadTokens: 50_000, accountEmail: 'a@test.com' },
    { id: 'h4', conversationId: 'old-2', model: 'Claude Sonnet 4.6', timestampMs: base + 1_800_000, inputTokens: 55_000, cacheReadTokens: 0, accountEmail: 'b@test.com' },
    { id: 'h5', conversationId: 'old-3', model: 'Claude Sonnet 4.6', timestampMs: base + 2_000_000, inputTokens: 2_000, cacheReadTokens: 50_000 },
    { id: 'h5c', conversationId: 'old-3', model: 'Claude Sonnet 4.6', kind: 'compaction', timestampMs: base + 2_100_000, inputTokens: 50_000, cacheReadTokens: 0 },
    { id: 'h6', conversationId: 'old-3', model: 'Claude Sonnet 4.6', timestampMs: base + 2_200_000, inputTokens: 20_000, cacheReadTokens: 0 },
    // Short 45s prefix drop (<60s) must NOT tighten TTL
    { id: 'h7', conversationId: 'old-4', model: 'Claude Sonnet 4.6', timestampMs: base + 3_000_000, inputTokens: 2_000, cacheReadTokens: 50_000 },
    { id: 'h8', conversationId: 'old-4', model: 'Claude Sonnet 4.6', timestampMs: base + 3_045_000, inputTokens: 52_000, cacheReadTokens: 0 }
  ];
  const learned = calibrateModelCacheTtl(crossHistory, 'Claude Sonnet 4.6');
  assert.equal(learned.windowMs, 900_000);
  assert.equal(learned.source, 'learned');
  assert.equal(learned.warmSamples, 2);
  assert.equal(learned.coldSamples, 0);

  // Current session leverages cross-session calibration and scales keep-alive timing to 15m window
  const activeReq = { id: 'c1', conversationId: 'live-1', model: 'Claude Sonnet 4.6', timestampMs: base + 5_000_000, inputTokens: 5_000, cacheReadTokens: 195_000 };
  const obsAt6m = cacheObservation([activeReq], activeReq.timestampMs + 360_000, 'live-1', crossHistory);
  assert.equal(obsAt6m.assumedWindowMs, 900_000);
  assert.equal(obsAt6m.ttlSource, 'learned');
  assert.equal(obsAt6m.remainingMs, 540_000);

  const ttlMap1 = buildModelCacheTtlMap(crossHistory);
  const ttlMap2 = buildModelCacheTtlMap(crossHistory);
  assert.strictEqual(ttlMap1, ttlMap2);
  const obsFromMap = cacheObservation([activeReq], activeReq.timestampMs + 360_000, 'live-1', ttlMap1);
  assert.equal(obsFromMap.assumedWindowMs, 900_000);
  assert.equal(obsFromMap.ttlSource, 'learned');
  assert.equal(obsFromMap.remainingMs, 540_000);

  const stateAt6m = evaluateCacheKeepAliveState({
    observation: obsAt6m, contextTokens: 200_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, now: activeReq.timestampMs + 360_000
  });
  assert.equal(stateAt6m.stage, 'warm', '6m idle inside a 15m learned window stays warm and does not prematurely ping');
  assert.equal(stateAt6m.action, 'none');

  const at13m20s = activeReq.timestampMs + 800_000;
  const obsAt13m20s = cacheObservation([activeReq], at13m20s, 'live-1', crossHistory);
  const stateAt13m20s = evaluateCacheKeepAliveState({
    observation: obsAt13m20s, contextTokens: 200_000, isForeground: true, isIdle: true,
    keepAliveEnabled: true, now: at13m20s
  });
  assert.equal(stateAt13m20s.stage, 'expiring');
  assert.equal(stateAt13m20s.action, 'ping');

  // Probabilistic Gemini LRU: lucky 40m tail hits, reverted-ping artifacts (cacheRead > prevTotal),
  // and intervening errors never inflate Neon/Carbon past safe survival cliff (4m / 2m)
  const lruHistory = [
    // Old >7d stale outage event ignored by 7-day sliding window
    { id: 'old0', conversationId: 'stale', model: 'Gemini 4 Neon (XHigh)', timestampMs: base - 9 * 86_400_000, inputTokens: 30_000, cacheReadTokens: 0 },
    { id: 'old1', conversationId: 'stale', model: 'Gemini 4 Neon (XHigh)', timestampMs: base - 9 * 86_400_000 + 70_000, inputTokens: 32_000, cacheReadTokens: 0 },
    // Intervening error breaks chain (must not treat e1->e3 as 50m warm hit)
    { id: 'e1', conversationId: 'err-c', model: 'Claude Opus 4.6', timestampMs: base, inputTokens: 40_000, cacheReadTokens: 0 },
    { id: 'e2', conversationId: 'err-c', model: 'Claude Opus 4.6', timestampMs: base + 2_980_000, inputTokens: 42_000, cacheReadTokens: 0, error: 'stream broken', status: 'error' },
    { id: 'e3', conversationId: 'err-c', model: 'Claude Opus 4.6', timestampMs: base + 3_000_000, inputTokens: 2_000, cacheReadTokens: 40_000 },
    // Reverted keep-alive ping artifact (cacheRead > prev.totalIn + 16) ignored
    { id: 'p1', conversationId: 'ping-c', model: 'Claude Opus 4.6', timestampMs: base + 4_000_000, inputTokens: 40_000, cacheReadTokens: 0 },
    { id: 'p2', conversationId: 'ping-c', model: 'Claude Opus 4.6', timestampMs: base + 6_400_000, inputTokens: 2_000, cacheReadTokens: 40_800 },
    // Neon: 5 hits in 3-4m (100%), 3/5 (60% < 88%) in 4-5m, plus lucky 40m tail hits -> stops at 4m (240_000ms)
    ...Array.from({ length: 5 }, (_, i) => ([
      { id: `nw3a-${i}`, conversationId: `nw3-${i}`, model: 'Gemini 4 Neon (XHigh)', timestampMs: base + i * 10_000, inputTokens: 30_000, cacheReadTokens: 0 },
      { id: `nw3b-${i}`, conversationId: `nw3-${i}`, model: 'Gemini 4 Neon (XHigh)', timestampMs: base + i * 10_000 + 200_000, inputTokens: 2_000, cacheReadTokens: 29_000 }
    ])).flat(),
    ...Array.from({ length: 5 }, (_, i) => ([
      { id: `nw4a-${i}`, conversationId: `nw4-${i}`, model: 'Gemini 4 Neon (XHigh)', timestampMs: base + 500_000 + i * 10_000, inputTokens: 30_000, cacheReadTokens: 0 },
      { id: `nw4b-${i}`, conversationId: `nw4-${i}`, model: 'Gemini 4 Neon (XHigh)', timestampMs: base + 500_000 + i * 10_000 + 260_000, inputTokens: i < 3 ? 2_000 : 32_000, cacheReadTokens: i < 3 ? 29_000 : 0 }
    ])).flat(),
    { id: 'tail1', conversationId: 'tail-1', model: 'Gemini 4 Neon (XHigh)', timestampMs: base + 1_000_000, inputTokens: 30_000, cacheReadTokens: 0 },
    { id: 'tail2', conversationId: 'tail-1', model: 'Gemini 4 Neon (XHigh)', timestampMs: base + 3_400_000, inputTokens: 2_000, cacheReadTokens: 29_000 }
  ];
  const lruMap = buildModelCacheTtlMap(lruHistory);
  assert.equal(lruMap['gemini-4-neon'].windowMs, 240_000);
  assert.equal(lruMap['gemini-4-neon'].source, 'tightened');
  assert.equal(lruMap['claude-opus-4-6'], undefined);

  // Downward tightening: cold idle expiry at 3m30s (210s) tightens default 5m down to 3m (180_000ms)
  const coldReqs = [
    { id: 't1', conversationId: 'c-tight', model: 'Claude Sonnet 4.6', timestampMs: base, inputTokens: 5_000, cacheReadTokens: 45_000 },
    { id: 't2', conversationId: 'c-tight', model: 'Claude Sonnet 4.6', timestampMs: base + 210_000, inputTokens: 52_000, cacheReadTokens: 0 }
  ];
  const tightened = calibrateModelCacheTtl(coldReqs, 'Claude Sonnet 4.6');
  assert.equal(tightened.windowMs, 180_000);
  assert.equal(tightened.source, 'tightened');
  assert.equal(tightened.coldSamples, 1);
});

test('attributeCacheDrop accurately classifies all five drop causes and ignores dilution/healthy turns', () => {
  const base = 1_700_000_000_000;
  const warmPrev = { id: 'p1', conversationId: 'c1', model: 'Gemini 4 Carbon', accountEmail: 'u1@test.com', timestampMs: base, inputTokens: 5_000, cacheReadTokens: 95_000 };

  // 1. Healthy hit -> null
  assert.equal(attributeCacheDrop([
    warmPrev,
    { id: 'p2', conversationId: 'c1', model: 'Gemini 4 Carbon', accountEmail: 'u1@test.com', timestampMs: base + 30_000, inputTokens: 4_000, cacheReadTokens: 98_000 }
  ]), null);

  // 2. Large new file dilution (old cache still hit >= 50%) -> null
  assert.equal(attributeCacheDrop([
    warmPrev,
    { id: 'p2', conversationId: 'c1', model: 'Gemini 4 Carbon', accountEmail: 'u1@test.com', timestampMs: base + 30_000, inputTokens: 250_000, cacheReadTokens: 90_000 }
  ]), null);

  // 3. Explicit compaction event -> compacted
  assert.equal(attributeCacheDrop([
    warmPrev,
    { id: 'cp', conversationId: 'c1', model: 'Gemini 4 Carbon', kind: 'compaction', timestampMs: base + 20_000, inputTokens: 100_000, cacheReadTokens: 0 },
    { id: 'p2', conversationId: 'c1', model: 'Gemini 4 Carbon', timestampMs: base + 40_000, inputTokens: 25_000, cacheReadTokens: 0 }
  ])?.cause, 'compacted');

  // 4. Account switch -> account_switch
  assert.equal(attributeCacheDrop([
    warmPrev,
    { id: 'p2', conversationId: 'c1', model: 'Gemini 4 Carbon', accountEmail: 'u2@test.com', timestampMs: base + 30_000, inputTokens: 102_000, cacheReadTokens: 0 }
  ])?.cause, 'account_switch');

  // 5. Model switch -> model_switch
  assert.equal(attributeCacheDrop([
    warmPrev,
    { id: 'p2', conversationId: 'c1', model: 'Claude Sonnet 4.6', accountEmail: 'u1@test.com', timestampMs: base + 30_000, inputTokens: 102_000, cacheReadTokens: 0 }
  ])?.cause, 'model_switch');

  // 6. Idle TTL expiry -> ttl_expired
  assert.equal(attributeCacheDrop([
    warmPrev,
    { id: 'p2', conversationId: 'c1', model: 'Gemini 4 Carbon', accountEmail: 'u1@test.com', timestampMs: base + 320_000, inputTokens: 102_000, cacheReadTokens: 0 }
  ], { windowMs: 300_000 })?.cause, 'ttl_expired');

  // 7. Short gap same model/account without shrink -> prefix_changed
  const prefixDrop = attributeCacheDrop([
    warmPrev,
    { id: 'p2', conversationId: 'c1', model: 'Gemini 4 Carbon', accountEmail: 'u1@test.com', timestampMs: base + 45_000, inputTokens: 102_000, cacheReadTokens: 0 }
  ], { windowMs: 300_000 });
  assert.equal(prefixDrop?.cause, 'prefix_changed');
  assert.equal(prefixDrop?.prevHit, 95);
  assert.equal(prefixDrop?.curHit, 0);

  // Unknown non-caching model never produces dropAttribution via cacheObservation
  const unknownObs = cacheObservation([
    { id: 'u1', conversationId: 'c-u', model: 'Unknown', timestampMs: base, inputTokens: 5_000, cacheReadTokens: 50_000 },
    { id: 'u2', conversationId: 'c-u', model: 'Unknown', timestampMs: base + 30_000, inputTokens: 55_000, cacheReadTokens: 0 }
  ], base + 40_000, 'c-u');
  assert.equal(unknownObs.dropAttribution, null);

  // Hygiene guard: cache.mjs never contains the middle-dot separator (U+00B7)
  assert.equal(readFileSync(new URL('../plugins/telemetry/lib/cache.mjs', import.meta.url), 'utf8').includes('\u00B7'), false);

  // annotateCacheDrops classifies every drop turn across conversations including Carbon 172s ttl_expired & model_switch
  const batchDrops = annotateCacheDrops([
    { id: 'd1', conversationId: 'conv-a', model: 'Gemini 4 Carbon (High)', accountEmail: 'u1@test.com', timestampMs: base, inputTokens: 3_000, cacheReadTokens: 159_490 },
    { id: 'd2', conversationId: 'conv-a', model: 'Gemini 4 Carbon (High)', accountEmail: 'u1@test.com', timestampMs: base + 172_000, inputTokens: 163_000, cacheReadTokens: 0 },
    { id: 'd3', conversationId: 'conv-a', model: 'Gemini 4 Carbon (High)', accountEmail: 'u1@test.com', timestampMs: base + 195_000, inputTokens: 2_500, cacheReadTokens: 162_000 },
    { id: 'd4', conversationId: 'conv-a', model: 'Gemini 4 Neon (High)', accountEmail: 'u1@test.com', timestampMs: base + 215_000, inputTokens: 165_000, cacheReadTokens: 0 },
    { id: 'd5', conversationId: 'conv-a', model: 'Gemini 4 Neon (High)', accountEmail: 'u1@test.com', timestampMs: base + 235_000, inputTokens: 2_000, cacheReadTokens: 164_000 },
    { id: 'd6', conversationId: 'conv-a', model: 'Gemini 4 Neon (High)', accountEmail: 'u1@test.com', timestampMs: base + 260_000, inputTokens: 166_000, cacheReadTokens: 0 }
  ]);
  assert.equal(batchDrops.get('d2')?.cause, 'ttl_expired', 'Carbon 172s gap exceeds 120s Carbon window -> ttl_expired');
  assert.equal(batchDrops.get('d4')?.cause, 'model_switch');
  assert.equal(batchDrops.get('d6')?.cause, 'prefix_changed');
  assert.equal(batchDrops.has('d3'), false);
  assert.equal(batchDrops.has('d5'), false);
});

test('selectActiveCacheSessionPools prioritizes foreground + LRU warm chats and enforces separate keep-alive & compact session caps', () => {
  assert.equal(KEEPALIVE_MAX_SESSIONS, 5);
  assert.equal(HOT_COMPACT_MAX_SESSIONS, 5);
  const now = 1_000_000;
  const items = [
    // Cold chat (> window) never steals a slot even with newest timestamp
    { cid: 'cold-new', contextTokens: 350_000, pingCount: 0, lastTouchAtMs: now - 400_000, assumedWindowMs: 300_000, lastActiveAtMs: now - 1_000 },
    // Exhausted pings (3/3) frees its keep-alive slot, while staying eligible for compactPool (>=280k)
    { cid: 'exhausted-big', contextTokens: 320_000, pingCount: 3, lastTouchAtMs: now - 260_000, assumedWindowMs: 300_000, lastActiveAtMs: now - 2_000 },
    // Warm background chats ordered by lastActiveAtMs (LRU)
    { cid: 'bg-1', contextTokens: 200_000, pingCount: 1, lastTouchAtMs: now - 100_000, assumedWindowMs: 300_000, lastActiveAtMs: now - 10_000 },
    { cid: 'bg-2', contextTokens: 300_000, pingCount: 0, lastTouchAtMs: now - 100_000, assumedWindowMs: 300_000, lastActiveAtMs: now - 20_000 },
    { cid: 'bg-3', contextTokens: 310_000, pingCount: 0, lastTouchAtMs: now - 100_000, assumedWindowMs: 300_000, lastActiveAtMs: now - 30_000 },
    // Foreground chat always wins slot #1 even if older lastActiveAtMs
    { cid: 'fg-main', contextTokens: 180_000, pingCount: 0, lastTouchAtMs: now - 260_000, assumedWindowMs: 300_000, lastActiveAtMs: now - 90_000, isForeground: true }
  ];

  const capped2 = selectActiveCacheSessionPools(items, { maxKeepAliveSessions: 2, maxCompactSessions: 2, now });
  assert.deepEqual([...capped2.keepAlivePool], ['fg-main', 'bg-1']);
  assert.deepEqual([...capped2.compactPool], ['exhausted-big']);

  const fgOnly = selectActiveCacheSessionPools(items, { maxKeepAliveSessions: 1, maxCompactSessions: 1, now });
  assert.deepEqual([...fgOnly.keepAlivePool], ['fg-main']);
  assert.deepEqual([...fgOnly.compactPool], []);

  const compactOff = selectActiveCacheSessionPools(items, { maxKeepAliveSessions: 5, maxCompactSessions: 0, now });
  assert.equal(compactOff.keepAlivePool.size, 4);
  assert.equal(compactOff.compactPool.size, 0);

  const uncappedCompact = selectActiveCacheSessionPools(items, { maxKeepAliveSessions: 5, maxCompactSessions: 100, now });
  assert.equal(uncappedCompact.compactLimit, 100);
  assert.equal(uncappedCompact.compactPool.size, 3);

  // Background session in pool triggers ping even when isForeground === false
  const bgObs = { lastRequestAtMs: now - 260_000, assumedWindowMs: 300_000, remainingMs: 40_000 };
  const bgState = evaluateCacheKeepAliveState({
    observation: bgObs, contextTokens: 200_000, isForeground: false,
    inKeepAlivePool: true, inCompactPool: false, isIdle: true, keepAliveEnabled: true, now
  });
  assert.equal(bgState.action, 'ping');

  const outOfPoolState = evaluateCacheKeepAliveState({
    observation: bgObs, contextTokens: 200_000, isForeground: false,
    inKeepAlivePool: false, inCompactPool: false, isIdle: true, keepAliveEnabled: true, now
  });
  assert.equal(outOfPoolState.action, 'none');
});

test('turn-aligned compaction blocks mid-turn or queued-steer compaction, flags >8000-token inline logs, and preserves static prefixes', () => {
  assert.equal(LARGE_INLINE_LOG_TOKENS, 8_000);
  const midTurn = evaluateTurnAlignedCompaction({ turnSettled: false, contextTokens: 320_000 });
  assert.equal(midTurn.turnAligned, false);
  assert.equal(midTurn.canCompactAtTurnBoundary, false);
  assert.equal(midTurn.preserveStaticPrefix, true);

  const withQueuedSteer = evaluateTurnAlignedCompaction({ turnSettled: true, hasPendingUserSteer: true, contextTokens: 320_000 });
  assert.equal(withQueuedSteer.turnAligned, false);
  assert.equal(withQueuedSteer.canCompactAtTurnBoundary, false);

  const oversizedLog = evaluateTurnAlignedCompaction({ turnSettled: true, contextTokens: 90_000, largestUserMessageTokens: 12_500 });
  assert.equal(oversizedLog.oversizedUserLog, true);
  assert.equal(oversizedLog.recommendFileReference, true);
  assert.equal(oversizedLog.canCompactAtTurnBoundary, true);

  const now = 1_000_000;
  const obs = { lastRequestAtMs: now - 260_000, assumedWindowMs: 300_000, remainingMs: 40_000 };
  const blockedCompact = evaluateCacheKeepAliveState({
    observation: obs, contextTokens: 310_000, isForeground: true, inKeepAlivePool: true, inCompactPool: true,
    isIdle: true, turnAligned: false, keepAliveEnabled: true, sessionState: { pingCount: 3 }, now
  });
  assert.equal(blockedCompact.action, 'none');

  const dir = mkdtempSync(join(tmpdir(), 'agy-turn-boundary-'));
  try {
    const txPath = join(dir, 'transcript.jsonl');
    const bigLog = 'E'.repeat(40_000); // ~10,000 tokens > 8,000 threshold
    writeFileSync(txPath, [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: `Please diagnose:\n${bigLog}` }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', input_tokens: 12000, tool_calls: [{ name: 'run_command' }] })
    ].join('\n') + '\n');
    const mid = inspectTranscriptTurnBoundary(txPath);
    assert.equal(mid.turnAligned, false);
    assert.equal(mid.anchorStepIndex, 1);
    assert.equal(mid.oversizedUserLog, true);

    writeFileSync(txPath, [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: `Please diagnose:\n${bigLog}` }),
      JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', input_tokens: 12500, tool_calls: [] })
    ].join('\n') + '\n');
    const settled = inspectTranscriptTurnBoundary(txPath);
    assert.equal(settled.turnAligned, true);
    assert.equal(settled.anchorStepIndex, 1);
    assert.equal(settled.oversizedUserLog, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  assert.equal(buildLargeLogReferenceHint({ estimatedTokens: 4_000 }), null);
  const hint = buildLargeLogReferenceHint({ estimatedTokens: 12_000, filePath: 'logs/build.log' });
  assert.equal(hint?.oversized, true);
  assert.equal(hint?.preserveStaticPrefix, true);
  assert.match(hint?.message || '', /@logs\/build\.log/);

  // Side/title auxiliary calls do not corrupt cache drop attribution
  const withAux = [
    { id: 'u1', conversationId: 'c-aux', model: 'Gemini 4 Neon', timestampMs: 1_000_000, inputTokens: 1000, cacheReadTokens: 30_000, outputTokens: 200, status: 'success' },
    { id: 'aux-title', conversationId: 'c-aux', model: 'Gemini 4 Neon', kind: 'title', timestampMs: 1_005_000, inputTokens: 5000, cacheReadTokens: 0, outputTokens: 15, status: 'success' },
    { id: 'u2', conversationId: 'c-aux', model: 'Gemini 4 Neon', timestampMs: 1_010_000, inputTokens: 1200, cacheReadTokens: 31_000, outputTokens: 200, status: 'success' }
  ];
  assert.equal(attributeCacheDrop(withAux, { conversationId: 'c-aux' }), null);

  // Fold window floor prevents premature compaction when foldable span above recent protected zone is too small
  const tooNarrow = evaluateTurnAlignedCompaction({
    turnSettled: true,
    contextTokens: 290_000,
    hotCompactMinTokens: 280_000,
    recentProtectedTokens: 285_000,
    continuityOverheadTokens: 200,
    minFoldableTokens: 10_000
  });
  assert.equal(tooNarrow.canCompactAtTurnBoundary, false);
  assert.equal(tooNarrow.preserveRecentWindow, true);
  const wideEnough = evaluateTurnAlignedCompaction({
    turnSettled: true,
    contextTokens: 290_000,
    hotCompactMinTokens: 280_000,
    recentProtectedTokens: 200_000,
    continuityOverheadTokens: 200,
    minFoldableTokens: 10_000
  });
  assert.equal(wideEnough.canCompactAtTurnBoundary, true);
  assert.equal(wideEnough.foldableTokens, 89_800);

  // Clean-room compaction strategy: CJK-aware token estimation, first+latest user anchoring,
  // non-Gemini no-coalesce preservation, covered-range hole splitting, and one-shot passthrough exemption.
  assert.equal(estimateCjkAwareTokens('E'.repeat(16_000)), 4_000);
  assert.equal(estimateCjkAwareTokens('中'.repeat(9_000)), 9_000);
  assert.equal(
    evaluateTurnAlignedCompaction({ turnSettled: true, contextTokens: 40_000, largestUserMessageText: 'E'.repeat(16_000) }).oversizedUserLog,
    false,
    '16k ASCII chars (~4k tokens) must not trip the 8k token threshold prematurely'
  );
  assert.equal(
    evaluateTurnAlignedCompaction({ turnSettled: true, contextTokens: 40_000, largestUserMessageText: '中'.repeat(9_000) }).oversizedUserLog,
    true,
    '9k CJK chars (~9k tokens) must trip the 8k token threshold'
  );

  const claudePlan = evaluateTurnAlignedCompaction({
    turnSettled: true,
    contextTokens: 320_000,
    model: 'Claude Opus 4.6',
    turnCount: 8,
    coveredRanges: [[2, 3]]
  });
  assert.equal(claudePlan.anchorPolicy, 'first-and-latest');
  assert.equal(claudePlan.pinFirstUserTurn, true);
  assert.equal(claudePlan.pinLatestUserTurn, true);
  assert.equal(claudePlan.foldIntermediateUserTurns, true);
  assert.equal(claudePlan.coalesceAdjacentSameRole, false);
  assert.equal(claudePlan.hasFoldedHoles, true);
  assert.deepEqual(claudePlan.foldableSegments, [{ start: 1, end: 1 }, { start: 4, end: 6 }]);

  const geminiPlan = evaluateTurnAlignedCompaction({
    turnSettled: true,
    contextTokens: 320_000,
    model: 'Gemini 4 Neon',
    turns: [{ covered: false }, { covered: false }, { covered: true }, { covered: false }, { covered: false }]
  });
  assert.equal(geminiPlan.coalesceAdjacentSameRole, true);
  assert.deepEqual(geminiPlan.foldableSegments, [{ start: 1, end: 1 }, { start: 3, end: 3 }]);
  assert.equal(evaluateTurnAlignedCompaction({ model: 'Neon', turnCount: 5 }).coalesceAdjacentSameRole, true);
  assert.equal(evaluateTurnAlignedCompaction({ model: 'Carbon', turnCount: 5 }).coalesceAdjacentSameRole, true);
  assert.equal(evaluateTurnAlignedCompaction({ model: 'Hydrogen', turnCount: 5 }).coalesceAdjacentSameRole, true);

  // Edge cases: null/NaN/out-of-range coveredRanges must not punch bogus holes or fake hasFoldedHoles,
  // and zero foldable segments must block compaction (while O(K log K) handles huge turnCount instantly).
  const nullRange = evaluateTurnAlignedCompaction({ turnSettled: true, contextTokens: 320_000, turnCount: 8, coveredRanges: [[null, 3], [NaN, NaN], [0, 0]] });
  assert.equal(nullRange.hasFoldedHoles, false);
  assert.deepEqual(nullRange.foldableSegments, [{ start: 1, end: 6 }]);

  const twoTurns = evaluateTurnAlignedCompaction({ turnSettled: true, contextTokens: 320_000, turnCount: 2 });
  assert.deepEqual(twoTurns.foldableSegments, []);
  assert.equal(twoTurns.canCompactAtTurnBoundary, false);

  const allCovered = evaluateTurnAlignedCompaction({
    turnSettled: true,
    contextTokens: 320_000,
    turns: [{ covered: false }, { covered: true }, { covered: true }, { covered: false }]
  });
  assert.deepEqual(allCovered.foldableSegments, []);
  assert.equal(allCovered.hasFoldedHoles, true);
  assert.equal(allCovered.canCompactAtTurnBoundary, false);

  const hugeTurns = evaluateTurnAlignedCompaction({ turnSettled: true, contextTokens: 320_000, turnCount: 5_000_000, coveredRanges: [[10, 20]] });
  assert.deepEqual(hugeTurns.foldableSegments, [{ start: 1, end: 9 }, { start: 21, end: 4_999_998 }]);

  // inspectTranscriptTurnBoundary uses CJK-aware token estimation
  const cjkDir = mkdtempSync(join(tmpdir(), 'agy-cjk-turn-'));
  try {
    const cjkTx = join(cjkDir, 'transcript.jsonl');
    writeFileSync(cjkTx, [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: '中'.repeat(9_000) }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', input_tokens: 10_000, tool_calls: [] })
    ].join('\n') + '\n');
    const cjkInsp = inspectTranscriptTurnBoundary(cjkTx);
    assert.equal(cjkInsp.oversizedUserLog, true);
    assert.equal(cjkInsp.maxUserTokens, 9_000);
  } finally {
    rmSync(cjkDir, { recursive: true, force: true });
  }

  // One-shot utility/passthrough requests do not distort cache drop attribution
  const withOneShot = [
    { id: 'os1', conversationId: 'c-os', model: 'Claude Opus 4.6', timestampMs: 2_000_000, inputTokens: 1000, cacheReadTokens: 40_000, outputTokens: 200, status: 'success' },
    { id: 'os-search', conversationId: 'c-os', model: 'Claude Opus 4.6', kind: 'web_search', timestampMs: 2_005_000, inputTokens: 9000, cacheReadTokens: 0, outputTokens: 100, status: 'success' },
    { id: 'os-fetch', conversationId: 'c-os', model: 'Claude Opus 4.6', oneShot: true, timestampMs: 2_007_000, inputTokens: 7000, cacheReadTokens: 0, outputTokens: 50, status: 'success' },
    { id: 'os2', conversationId: 'c-os', model: 'Claude Opus 4.6', timestampMs: 2_010_000, inputTokens: 1200, cacheReadTokens: 41_000, outputTokens: 200, status: 'success' }
  ];
  assert.equal(attributeCacheDrop(withOneShot, { conversationId: 'c-os' }), null);
  assert.equal(annotateCacheDrops(withOneShot).size, 0);

  // Post-fold merge prefix rewrite carries a specific detail tag on prefix_changed
  const mergeDrop = attributeCacheDrop([
    { id: 'm1', conversationId: 'c-merge', model: 'Claude Opus 4.6', timestampMs: 3_000_000, inputTokens: 2000, cacheReadTokens: 50_000, outputTokens: 200, status: 'success' },
    { id: 'm2', conversationId: 'c-merge', model: 'Claude Opus 4.6', timestampMs: 3_020_000, inputTokens: 46_000, cacheReadTokens: 0, outputTokens: 200, status: 'success', foldedWithMerge: true }
  ], { conversationId: 'c-merge' });
  assert.equal(mergeDrop?.cause, 'prefix_changed');
  assert.equal(mergeDrop?.detail, 'post_fold_merge');
});

test('attributeCacheDrop, annotateCacheDrops, and cacheObservation estimate missedTokens and extraCostUsd while skipping compacted rebuilds', () => {
  const rates = [
    { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 } },
    { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 }
  ];
  const decBase = Date.parse('2026-12-15T04:00:00Z');
  const reqs = [
    { id: 'c1', conversationId: 'conv-cost', model: 'Gemini 4 Carbon (High)', timestampMs: decBase, inputTokens: 5_000, cacheReadTokens: 95_000 },
    // Partial drop: prevTotal=100k, curTotal=105k, curCache=20k -> missedTokens=80k; Carbon Dec rate diff = 4 - 0.2 = 3.8/1M -> $0.304
    { id: 'c2', conversationId: 'conv-cost', model: 'Gemini 4 Carbon (High)', timestampMs: decBase + 45_000, inputTokens: 85_000, cacheReadTokens: 20_000 },
    // Compaction rebuild must not charge missedTokens or extraCostUsd
    { id: 'cp', conversationId: 'conv-cost', model: 'Gemini 4 Carbon (High)', kind: 'compaction', timestampMs: decBase + 55_000, inputTokens: 1_000, cacheReadTokens: 0 },
    { id: 'c3', conversationId: 'conv-cost', model: 'Gemini 4 Carbon (High)', timestampMs: decBase + 60_000, inputTokens: 30_000, cacheReadTokens: 0 },
    // Model switch after warm Neon: prevTotal=50k, curTotal=55k, curCache=0 -> missedTokens=50k; Neon diff = 3 - 0.15 = 2.85/1M -> $0.1425
    { id: 'c4', conversationId: 'conv-cost', model: 'Gemini 4 Carbon (High)', timestampMs: decBase + 70_000, inputTokens: 2_000, cacheReadTokens: 48_000 },
    { id: 'c5', conversationId: 'conv-cost', model: 'Gemini 4 Neon (High)', timestampMs: decBase + 85_000, inputTokens: 55_000, cacheReadTokens: 0 }
  ];
  const drops = annotateCacheDrops(reqs, reqs, rates);
  assert.equal(drops.get('c2')?.missedTokens, 80_000);
  assert.ok(Math.abs((drops.get('c2')?.extraCostUsd ?? 0) - 0.304) < 1e-9);
  assert.equal(drops.get('c3')?.cause, 'compacted');
  assert.equal(drops.get('c3')?.missedTokens, 0);
  assert.equal(drops.get('c3')?.extraCostUsd, null);
  assert.equal(drops.get('c5')?.cause, 'model_switch');
  assert.equal(drops.get('c5')?.missedTokens, 50_000);
  assert.ok(Math.abs((drops.get('c5')?.extraCostUsd ?? 0) - 0.1425) < 1e-9);

  const obs = cacheObservation(reqs, decBase + 90_000, 'conv-cost', reqs, rates);
  assert.equal(obs?.dropAttribution?.missedTokens, 50_000);
  assert.ok(Math.abs((obs?.dropAttribution?.extraCostUsd ?? 0) - 0.1425) < 1e-9);

  const unpriced = attributeCacheDrop(reqs.slice(0, 2), { conversationId: 'conv-cost', windowMs: 120_000, rates: [] });
  assert.equal(unpriced?.missedTokens, 80_000);
  assert.equal(unpriced?.extraCostUsd, null);
});

test('cache drops use the same alias, role and dated rates as request pricing', async t => {
  const { createPricingStore, estimateCost } = await import('../plugins/telemetry/lib/pricing.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'cache-prices-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rates = createPricingStore(dir, { fetcher: null }).get().rates;
  for (const [model, role, expected] of [
    ['gemini-3-flash-agent', '', 0.135], ['Orchestrator Gemini 3.8 Flash', 'planner', 0.0675],
    ['Orchestrator Gemini 3.8 Flash', 'execution', 0.1425], ['Claude Fable 5.2 (High)', '', 0.78],
    ['gemini-flash-worker-agy', '', 0.1425], ['GPT-6.3 Astra', '', 0.76], ['Gemini 4 Carbon', '', 0.38]
  ]) {
    const prev = { id: 'a', conversationId: 'c', model, role, timestampMs: Date.parse('2026-12-15T00:00Z'), inputTokens: 0, cacheReadTokens: 100_000 };
    const cur = { ...prev, id: 'b', timestampMs: prev.timestampMs + 30_000, inputTokens: 100_000, cacheReadTokens: 0 };
    const drop = annotateCacheDrops([prev, cur], null, rates).get('b');
    assert.ok(Math.abs(estimateCost(cur, rates) - estimateCost(prev, rates) - expected) < 1e-8, model);
    assert.ok(Math.abs(drop.extraCostUsd - expected) < 1e-8, model);
  }
});

test('the composer and dashboard require cache evidence and agree on repeated misses', () => {
  const pair = [1, 2].map(i => ({ id: String(i), conversationId: 'a', model: 'Gemini 4 Carbon', timestampMs: i * 30000, inputTokens: 100000, cacheReadTokens: 0 }));
  assert.equal(cacheObservation(pair, 70000, 'a').dropAttribution, null);
  assert.equal(annotateCacheDrops(pair).size, 0);
  const history = [{ ...pair[0], id: 'hit', conversationId: 'b', cacheReadTokens: 90000 }, ...pair];
  assert.equal(cacheObservation(pair, 70000, 'a', history).dropAttribution.cause, 'missed');
  assert.equal(annotateCacheDrops(pair, history).get('2').cause, 'missed');
});

test('cache evidence follows the observation time, survives serialization and invalidates on edits', () => {
  const pair = [1, 2].map(index => ({ id: String(index), conversationId: 'main', model: 'Gemini 4 Carbon',
    timestampMs: index * 30000, inputTokens: 100000, cacheReadTokens: 0 }));
  const history = [...pair];
  const hit = { ...pair[0], id: 'hit', conversationId: 'other', cacheReadTokens: 90000, timestampMs: 10000 };
  const verify = expected => {
    const compact = JSON.parse(JSON.stringify(buildModelCacheTtlMap(history)));
    for (const calibration of [history, [...history], compact]) {
      assert.equal(cacheObservation(pair, 70000, 'main', calibration).dropAttribution?.cause, expected);
      assert.equal(annotateCacheDrops(pair, calibration).get('2')?.cause, expected);
    }
  };
  verify(undefined);
  history.push(hit);
  verify('missed');
  for (const invalid of [{ timestampMs: 62000 }, { auxiliary: true }, { kind: 'title' }, { status: 'error' }, { error: 'failed' }]) {
    history[2] = { ...hit, ...invalid };
    verify(undefined);
  }
  history[2].error = '';
  verify('missed');
});

test('composer, rate selection and dashboard consistently break cache timestamp ties by request id', () => {
  const first = { id: '1', conversationId: 'c', model: 'Gemini 4 Carbon', timestampMs: 10000, inputTokens: 5000, cacheReadTokens: 95000 };
  const last = { ...first, id: '2', model: 'Gemini 4 Neon', inputTokens: 100000, cacheReadTokens: 0 };
  const rates = [{ model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 }];
  for (const history of [[first, last], [last, first]]) {
    const obs = cacheObservation(history, 11000, 'c', history, cacheRatesForLatest(history, rates));
    assert.equal(obs.model, last.model);
    assert.equal(obs.hitPercent, 0);
    assert.equal(obs.dropAttribution.extraCostUsd, 0.285);
    assert.deepEqual(obs.dropAttribution, annotateCacheDrops(history, history, rates).get('2'));
  }
});
