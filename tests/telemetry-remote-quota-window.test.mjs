import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHookBus } from '@agy-max/core-src/packages/core/hook-bus.mjs';
import { createSettingsStore } from '@agy-max/core-src/lib/settings.mjs';
import { registerModule as registerTelemetryModule } from '../plugins/telemetry/service.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

test('remote quota.observe uses windowed quotaRequests, falls back for old remotes, and keeps the same ledger', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-remote-quota-window-'));
  try {
    const appDir = join(root, 'app');
    const dataDir = join(root, 'data');
    mkdirSync(appDir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    const now = Date.now();
    const groups = [
      { displayName: 'Gemini', buckets: [
        { bucketId: 'gemini-pro', remainingFraction: 0.62, resetTimeMs: now + 1 * HOUR },
        { bucketId: 'gemini-pro-weekly', window: 'weekly', remainingFraction: 0.71, resetTimeMs: now + 2 * DAY }
      ] }
    ];
    const models = ['gemini-4-argon', 'gemini-4-hydrogen', 'gemini-4-carbon'];
    const fullRequests = [];
    for (let i = 0; i < 200; i++) {
      const ageMs = i < 40 ? (i % 20) * 10 * 60_000 + 60_000 : i * 12 * HOUR;
      fullRequests.push({
        id: `req-${i}`,
        conversationId: `conv-${i % 4}`,
        timestampMs: now - ageMs,
        model: models[i % models.length],
        role: i % 3 === 0 ? 'execution' : i % 3 === 1 ? 'planner' : '',
        inputTokens: 500 + i,
        cacheReadTokens: 1000 + i * 7,
        outputTokens: 100 + i,
        tps: 42,
        status: 'success',
        error: '',
        retryErrors: []
      });
    }
    const latest = fullRequests.slice().sort((a, b) => b.timestampMs - a.timestampMs);
    const fullDashboard = {
      requests: latest,
      totalRequests: latest.length,
      errors: [],
      totalErrors: 0,
      days: [],
      updatedAtMs: now,
      dataStamp: 'ds-full'
    };
    // reset(weekly) - 7d is the earliest cycle start; the 5h start is later.
    const expectedSinceMs = (now + 2 * DAY) - 7 * DAY;
    const compact = r => ({
      id: r.id,
      model: r.model,
      ...(r.role ? { role: r.role } : {}),
      timestampMs: r.timestampMs,
      ...(r.durationMs > 0 ? { durationMs: r.durationMs } : {}),
      inputTokens: r.inputTokens,
      cacheReadTokens: r.cacheReadTokens,
      outputTokens: r.outputTokens
    });
    const windowed = latest
      .filter(r => r.timestampMs + (r.durationMs || 0) >= expectedSinceMs)
      .map(compact);

    const calls = [];
    const handlers = new Map();
    const remote = {
      dashboard: async (sshHost, params) => {
        calls.push({ sshHost, method: 'dashboard', params: { ...params } });
        const fn = handlers.get(sshHost);
        if (!fn) throw new Error(`unexpected host ${sshHost}`);
        return fn.dashboard(params);
      },
      quotaRequests: async (sshHost, params) => {
        calls.push({ sshHost, method: 'quotaRequests', params: { ...params } });
        const fn = handlers.get(sshHost);
        if (!fn) throw new Error(`unexpected host ${sshHost}`);
        return fn.quotaRequests(params);
      }
    };
    const bus = createHookBus();
    const settings = createSettingsStore(dataDir);
    await registerTelemetryModule(bus, {
      pluginRoot: REPO_ROOT,
      appDir,
      dataDir,
      settings,
      remote,
      parseSessionData: id => ({ conversationId: id, requests: [], turns: [] })
    });
    const hostCtx = sshHost => ({ sshKind: 'ssh', resolveHost: async () => sshHost });

    // New remote: windowed request path, cache reuse via ifStamp, no full dashboard call.
    handlers.set('host-new', {
      quotaRequests: params => {
        assert.equal(params.sinceMs, expectedSinceMs);
        if (params.ifStamp === 'ds-full') return { unchanged: true, dataStamp: 'ds-full', updatedAtMs: now + 1 };
        return { requests: windowed, dataStamp: 'ds-full', updatedAtMs: now };
      },
      dashboard: () => ({ ...fullDashboard })
    });
    const newObs1 = await bus.dispatchRpc('quota.observe', { groups, accountKey: 'a@example.com', planKey: 'pro' }, hostCtx('host-new'));
    assert.equal(calls.filter(c => c.sshHost === 'host-new' && c.method === 'dashboard').length, 0);
    assert.equal(calls.filter(c => c.sshHost === 'host-new' && c.method === 'quotaRequests').length, 1);
    assert.ok(newObs1.reply.estimates.every(e => e.observedRequests > 0));
    const newObs2 = await bus.dispatchRpc('quota.observe', { groups, accountKey: 'a@example.com', planKey: 'pro' }, hostCtx('host-new'));
    const newQuotaCalls = calls.filter(c => c.sshHost === 'host-new' && c.method === 'quotaRequests');
    assert.equal(newQuotaCalls.length, 2);
    assert.equal(newQuotaCalls[1].params.ifStamp, 'ds-full');
    assert.deepEqual(newObs2.reply.estimates, newObs1.reply.estimates);

    // Old remote without the new method: falls back to the full dashboard path, same ledger.
    handlers.set('host-old-missing', {
      dashboard: () => ({ ...fullDashboard })
    });
    remote.quotaRequests = async (sshHost, params) => {
      const fn = handlers.get(sshHost);
      if (!fn?.quotaRequests) throw new Error('不支持的远端操作: quotaRequests');
      calls.push({ sshHost, method: 'quotaRequests', params: { ...params } });
      return fn.quotaRequests(params);
    };
    const missingCallsBefore = calls.length;
    // Simulate a remote object from an older host build that has no quotaRequests method at all.
    const oldRemote = { dashboard: remote.dashboard };
    const oldBus = createHookBus();
    await registerTelemetryModule(oldBus, {
      pluginRoot: REPO_ROOT,
      appDir,
      dataDir: join(root, 'data-old-missing'),
      settings: createSettingsStore(join(root, 'data-old-missing')),
      remote: oldRemote,
      parseSessionData: id => ({ conversationId: id, requests: [], turns: [] })
    });
    const missingObs = await oldBus.dispatchRpc('quota.observe', { groups, accountKey: 'a@example.com', planKey: 'pro' }, hostCtx('host-old-missing'));
    assert.equal(calls.length, missingCallsBefore + 1);
    assert.equal(calls.at(-1).method, 'dashboard');
    assert.ok(missingObs.reply.estimates.every(e => e.observedRequests > 0));

    // Old remote that rejects the new method: falls back to dashboard and keeps the same ledger.
    handlers.set('host-old-error', {
      quotaRequests: () => { throw new Error('不支持的远端操作: quotaRequests'); },
      dashboard: () => ({ ...fullDashboard })
    });
    const errorObs = await bus.dispatchRpc('quota.observe', { groups, accountKey: 'a@example.com', planKey: 'pro' }, hostCtx('host-old-error'));
    const errorCalls = calls.filter(c => c.sshHost === 'host-old-error');
    assert.deepEqual(errorCalls.map(c => c.method), ['quotaRequests', 'dashboard']);
    assert.ok(errorObs.reply.estimates.every(e => e.observedRequests > 0));

    assert.deepEqual(missingObs.reply.estimates, newObs1.reply.estimates);
    assert.deepEqual(errorObs.reply.estimates, newObs1.reply.estimates);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
