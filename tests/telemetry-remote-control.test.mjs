// Remote Control live telemetry in the telemetry service: the core state API serves the page's snapshot when no local files exist.
// Ported from agy-powertools 80393b9 #777 (MIT).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHookBus } from '@agy-max/core-src/packages/core/hook-bus.mjs';
import { registerModule as registerTelemetryModule } from '../plugins/telemetry/service.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RC_ID = 'rc~inst123~550e8400-e29b-41d4-a716-446655440000';
const RC_SUB_ID = 'rc~inst123~660e8400-e29b-41d4-a716-446655440000';
const RC_LOCAL_ID = 'rc~inst123~770e8400-e29b-41d4-a716-446655440000';

const t0 = 1797155800000;
const rcData = (conversationId = RC_ID) => ({
  conversationId,
  steps: [
    { stepIndex: 0, type: 'USER_INPUT', content: 'Check remote status', createdMs: t0 },
    {
      stepIndex: 1,
      type: 'PLANNER_RESPONSE',
      content: 'Checking remote files.',
      generatorModel: 1532,
      createdMs: t0 + 100,
      viewableMs: t0 + 600,
      finishedMs: t0 + 1600,
      completedMs: t0 + 1600,
      toolCalls: [{ id: 'tc-1', name: 'read_file', argumentsJson: JSON.stringify({ Path: '/srv/remote-app/README.md' }) }]
    },
    { stepIndex: 2, type: 'GENERIC', status: 3, toolCallId: 'tc-1', toolName: 'read_file', content: 'Read README.md', startedMs: t0 + 1610, completedMs: t0 + 1710 }
  ],
  generatorMetadata: [{
    executionId: 'e1',
    stepIndices: [1, 2],
    modelEnum: 1532,
    modelDisplayName: 'Gemini Neon (High)',
    responseModel: 'gemini-4-neon-high',
    inputTokens: 8000,
    cacheReadTokens: 4000,
    outputTokens: 350,
    thinkingTokens: 50,
    responseTokens: 300,
    ttftMs: 500,
    streamingMs: 1000,
    context: { usedTokens: 12000, maxTokens: 1000000, categories: [] }
  }]
});

// The parser is core-internal: plugins reach it through the public state API in session-parser.mjs.
const coreHasRemoteParser = await import('@agy-max/core-src/lib/remote-trajectory.mjs').then(() => true, () => false);

test('telemetry service uses remote trajectory snapshots when no local files exist', { skip: !coreHasRemoteParser && 'core has no Remote Control parser' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-rc-telemetry-'));
  try {
    const appDir = join(root, 'app');
    const dataDir = join(root, 'data');
    mkdirSync(join(appDir, 'conversations'), { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    const localLogs = join(appDir, 'brain', RC_LOCAL_ID, '.system_generated', 'logs');
    mkdirSync(localLogs, { recursive: true });
    writeFileSync(join(localLogs, 'transcript.jsonl'), JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'local' }) + '\n');

    const parsedCalls = [];
    const bus = createHookBus();
    await registerTelemetryModule(bus, {
      pluginRoot: REPO_ROOT,
      appDir,
      dataDir,
      settings: { get: () => ({ enabled: true }) },
      remote: null,
      parseSessionData: (id, options) => {
        parsedCalls.push({ id, options });
        return { conversationId: id, modelName: 'Local Model', turns: [], requests: [], telemetry: { stepCount: 0, requestCount: 0 }, contextWindow: { usedTokens: 0 }, progress: { tasks: [] }, _inputStamp: `local:${id}` };
      }
    });
    const localCtx = { sshKind: 'local', resolveHost: async () => '' };

    // 1. First state RPC ingests remoteTrajectory and returns full telemetry
    const st1 = await bus.dispatchRpc('state', { conversationId: RC_ID, remoteTrajectory: { rev: 1, data: rcData() } }, localCtx);
    assert.equal(st1.reply.conversationId, RC_ID);
    assert.equal(st1.reply.modelName, 'Gemini Neon (High)');
    assert.equal(st1.reply.contextWindow.usedTokens, 12000);
    assert.equal(st1.reply.contextWindow.maxTokens, 1000000);
    assert.equal(st1.reply.telemetry.outputTokens, 350);
    assert.equal(st1.reply.telemetry.requestCount, 1);
    assert.equal(st1.reply.turns.length, 1);
    assert.equal(st1.reply.turns[0].toolCalls.length, 1);
    assert.equal(parsedCalls.some(call => call.id === RC_ID), false);

    // 2. A later state RPC without remoteTrajectory reuses the snapshot the core kept
    const st2 = await bus.dispatchRpc('state', { conversationId: RC_ID }, localCtx);
    assert.equal(st2.reply.contextWindow.usedTokens, 12000);

    // 3. turn.details serves from the cached remote trajectory snapshot
    const td = await bus.dispatchRpc('turn.details', { conversationId: RC_ID, turnNumber: 1 }, localCtx);
    assert.equal(td.reply.found, true);
    assert.equal(td.reply.toolCalls.length, 1);
    assert.ok(td.reply.toolGroups.length >= 1);

    // 4. subagents.stats parses rc~ child trajectories passed via remoteTrajectories
    const subStats = await bus.dispatchRpc('subagents.stats', {
      conversationIds: [RC_SUB_ID],
      remoteTrajectories: { [RC_SUB_ID]: { rev: 1, data: rcData(RC_SUB_ID) } }
    }, localCtx);
    assert.ok(subStats.reply.items[RC_SUB_ID], 'expected subagent stats for rc~ subagent');
    assert.equal(subStats.reply.items[RC_SUB_ID].contextWindow.usedTokens, 12000);
    assert.equal(subStats.reply.items[RC_SUB_ID].telemetry.outputTokens, 350);

    // 5. A conversation with local files keeps using the local parser, ignoring the remote snapshot
    const localState = await bus.dispatchRpc('state', {
      conversationId: RC_LOCAL_ID,
      remoteTrajectory: { rev: 1, data: rcData(RC_LOCAL_ID) }
    }, localCtx);
    assert.equal(localState.reply.modelName, 'Local Model');
    assert.equal(parsedCalls.some(call => call.id === RC_LOCAL_ID), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
