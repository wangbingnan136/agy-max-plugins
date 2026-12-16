import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHookBus } from '@agy-max/core-src/packages/core/hook-bus.mjs';
import { registerModule as chat } from '../plugins/chat-flow/service.mjs';
import { registerModule as stats } from '../plugins/telemetry/service.mjs';
import { cacheObservation } from '../plugins/telemetry/lib/cache.mjs';

test('state retains prices and stamps across hot updates, with chat-flow as a standalone fallback', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'state-hot-'));
  const bus = createHookBus();
  t.after(async () => {
    await bus.clear();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const timestampMs = Date.parse('2026-12-15T00:00Z');
  const requests = [0, 1].map(i => ({
    id: String(i), model: 'Gemini 4 Carbon', conversationId: 'c1', timestampMs: timestampMs + i * 30000,
    inputTokens: i ? 100000 : 5000, cacheReadTokens: i ? 0 : 95000
  }));
  const ctx = {
    dataDir, appDir: dataDir, settings: { get: () => ({ goalBar: false }) },
    parseSessionData: () => ({ conversationId: 'c1', _inputStamp: 'one', turns: [], requests })
  };
  const read = async ifStamp => (await bus.dispatchRpc('state', { conversationId: 'c1', compactWire: true, ifStamp }, { resolveHost: () => '' })).reply;
  const check = async () => {
    const result = await read();
    assert.ok(Math.abs(result.costUsd - 0.439) < 1e-8);
    assert.ok(result._stamp && result.modelCacheTtls);
    assert.equal((await read(result._stamp)).unchanged, true);
    const obs = cacheObservation(result.requests, timestampMs + 40000, 'c1', result.modelCacheTtls, result.cacheDropRates);
    assert.equal(obs.dropAttribution.extraCostUsd, 0.38);
  };
  await stats(bus.scope('telemetry'), ctx);
  await chat(bus.scope('chat-flow'), ctx);
  await check();
  await bus.unload('telemetry');
  assert.equal((await read()).conversationId, 'c1');
  await stats(bus.scope('telemetry'), ctx);
  await check();
  await bus.unload('chat-flow');
  await check();
});

test('a linked core directory shares one settings registry with relative imports', async t => {
  const { symlinkSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { CORE_DIR } = await import('../scripts/core-path.mjs');
  const root = mkdtempSync(join(tmpdir(), 'linked-core-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const linked = join(root, 'core');
  symlinkSync(CORE_DIR, linked, process.platform === 'win32' ? 'junction' : 'dir');
  const probe = spawnSync(process.execPath, ['--import', './scripts/register-core.mjs', '--input-type=module', '-e', `
    import { pathToFileURL } from 'node:url';
    import { join } from 'node:path';
    import * as registered from '@agy-max/core-src/lib/settings.mjs';
    const relative = await import(pathToFileURL(join(process.env.AGY_MAX_CORE_DIR, 'lib/settings.mjs')));
    if (registered !== relative) throw Error('duplicate core settings module');
  `], { env: { ...process.env, AGY_MAX_CORE_DIR: linked }, encoding: 'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
});
