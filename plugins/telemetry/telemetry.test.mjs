import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TELEMETRY_DEFAULTS, TELEMETRY_KEYS } from './settings.mjs';
import { registerModule } from './service.mjs';

test('telemetry package owns calendar-vendor.js and single-account quota/speed settings', () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, 'module.json'), 'utf8'));
  assert.equal(manifest.id, 'telemetry');
  assert.equal(manifest.defaultInstalled, true);
  assert.equal(existsSync(join(import.meta.dirname, 'calendar-vendor.js')), true);
  assert.equal(existsSync(join(import.meta.dirname, 'native-telemetry-core.js')), true);
  assert.equal(TELEMETRY_DEFAULTS.contextRing, true);
  assert.equal(TELEMETRY_DEFAULTS.speedStats, true);
  assert.ok(TELEMETRY_KEYS.includes('overviewQuota'));
});

test('telemetry state RPC strips trailing reverted keep-alive turns and updates turnCount', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-telemetry-state-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { createHookBus } = await import('@agy-max/core-src/packages/core/hook-bus.mjs');
  const bus = createHookBus();
  t.after(() => bus.clear());
  const ctx = {
    settings: { get: () => ({}) },
    dataDir: dir,
    appDir: dir,
    parseSessionData: cid => ({
      conversationId: cid,
      turns: [
        { turnNumber: 1, stepIndexStart: 0, stepIndexEnd: 2, prompt: '实际问题', promptTitle: '实际问题', assistantPreview: '已经全部搞定啦', toolCalls: [] },
        { turnNumber: 2, stepIndexStart: 3, stepIndexEnd: 4, prompt: 'Reply OK only. Do not call any tools.', promptTitle: 'Reply OK only. Do not call any tools.', assistantPreview: 'OK', toolCalls: [] },
        { turnNumber: 3, stepIndexStart: 3, stepIndexEnd: 3, prompt: 'Reply OK only. Do not call any tools.', promptTitle: 'Reply OK only. Do not call any tools.', assistantPreview: '', toolCalls: [] }
      ],
      telemetry: { turnCount: 3, stepCount: 5 },
      requests: [],
      errors: []
    })
  };
  await registerModule(bus.scope('telemetry'), ctx);
  for (const compactWire of [false, true]) {
    const { handled, reply: res } = await bus.dispatchRpc('state', { conversationId: 'conv-ka', compactWire }, { resolveHost: () => '' });
    assert.equal(handled, true);
    assert.equal(res.turns.length, 1);
    assert.equal(res.turns[0].assistantPreview, '已经全部搞定啦');
    assert.equal(res.telemetry.turnCount, 1);
  }
});
