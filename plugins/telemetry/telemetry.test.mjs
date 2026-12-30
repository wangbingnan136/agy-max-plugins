import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TELEMETRY_DEFAULTS, TELEMETRY_KEYS } from './settings.mjs';
import { registerModule } from './service.mjs';
import { createResponseModelIndex, lookupResponseModel } from './lib/response-models.mjs';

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

const pbVarint = value => { const out = []; let n = BigInt(value); do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; out.push(b); } while (n); return Buffer.from(out); };
const pbInt = (field, value) => Buffer.concat([pbVarint(field * 8), pbVarint(value)]);
const pbBytes = (field, value) => { const buf = Buffer.from(value); return Buffer.concat([pbVarint(field * 8 + 2), pbVarint(buf.length), buf]); };

function writeModelDb(convDir, convId, rows) {
  const dbPath = join(convDir, `${convId}.db`);
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE IF NOT EXISTS gen_metadata(idx INTEGER PRIMARY KEY,data BLOB); CREATE TABLE IF NOT EXISTS steps(idx INTEGER PRIMARY KEY,metadata BLOB);');
  for (const row of rows) {
    const chatParts = [
      pbBytes(4, Buffer.concat([pbInt(2, 100), pbInt(3, 50)])),
      ...(row.responseModel ? [pbBytes(19, row.responseModel)] : []),
      ...(row.requestId ? [pbBytes(20, Buffer.concat([pbBytes(1, 'request_id'), pbBytes(2, row.requestId)]))] : []),
      ...(row.displayName ? [pbBytes(21, row.displayName)] : []),
      ...(row.retryErrors?.length ? [pbBytes(17, Buffer.concat(row.retryErrors.map(err => pbBytes(3, err))))] : [])
    ];
    const gen = Buffer.concat([pbBytes(1, Buffer.concat(chatParts)), pbInt(2, row.stepIndex)]);
    db.prepare('INSERT OR REPLACE INTO gen_metadata VALUES (?,?)').run(row.idx, gen);
    db.prepare('INSERT OR REPLACE INTO steps VALUES (?,?)').run(row.stepIndex, pbBytes(1, pbInt(1, row.tsSec)));
  }
  db.close();
  return dbPath;
}

test('telemetry dashboard RPC enriches desktop, CLI, no-id and retry rows with chat.19 responseModel and persists index', async t => {
  const root = mkdtempSync(join(tmpdir(), 'agy-telemetry-respmodel-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const desktopDir = join(root, 'antigravity');
  const cliDir = join(root, 'antigravity-cli');
  const dataDir = join(root, 'data');
  mkdirSync(join(desktopDir, 'conversations'), { recursive: true });
  mkdirSync(join(cliDir, 'conversations'), { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  const deskPath = writeModelDb(join(desktopDir, 'conversations'), 'conv-desk', [
    { idx: 0, stepIndex: 1, tsSec: 1735689600, requestId: 'req-neon', displayName: 'Gemini Neon (XHigh)', responseModel: 'gemini-4-neon', retryErrors: ['503 busy'] },
    { idx: 1, stepIndex: 2, tsSec: 1735689610, requestId: '', displayName: 'Gemini Hydrogen (High)', responseModel: 'gemini-4-hydrogen-tiered-high' },
    { idx: 2, stepIndex: 3, tsSec: 1735689620, requestId: 'req-no-resp', displayName: 'Gemini Helium (High)', responseModel: '' }
  ]);
  writeModelDb(join(cliDir, 'conversations'), 'conv-cli', [
    { idx: 0, stepIndex: 1, tsSec: 1735689630, requestId: '', displayName: 'Gemini 3.8 Flash (High)', responseModel: 'gemini-3.8-flash-n' }
  ]);

  const { createHookBus } = await import('@agy-max/core-src/packages/core/hook-bus.mjs');
  const bus = createHookBus();
  t.after(() => bus.clear());
  const ctx = {
    settings: { get: () => ({}) },
    dataDir,
    appDir: desktopDir,
    parseSessionData: () => ({ conversationId: 'conv-desk', turns: [], requests: [], errors: [] })
  };
  await registerModule(bus.scope('telemetry'), ctx);

  const { handled, reply } = await bus.dispatchRpc('dashboard', { force: true }, { resolveHost: () => '' });
  assert.equal(handled, true);

  const byModel = new Map(reply.requests.map(r => [r.model, r]));
  assert.equal(byModel.get('Gemini Neon (XHigh)')?.responseModel, 'gemini-4-neon');
  assert.equal(byModel.get('Gemini Hydrogen (High)')?.responseModel, 'gemini-4-hydrogen-tiered-high');
  assert.equal(byModel.get('Gemini 3.8 Flash (High)')?.responseModel, 'gemini-3.8-flash-n');
  assert.equal('responseModel' in byModel.get('Gemini Helium (High)'), false);

  const retryErr = reply.errors.find(e => e.id === 'req-neon:retry:0');
  assert.equal(retryErr?.responseModel, 'gemini-4-neon');

  assert.equal(existsSync(join(dataDir, 'response-models-index-v1.json.gz')), true);
  assert.equal(existsSync(join(dataDir, 'response-models-index-v1-cli.json.gz')), true);

  // Hydrated index survives a transient unreadable .db without losing cached responseModel.
  const secondIndex = createResponseModelIndex({ dataDir });
  const warm = secondIndex.resolve(desktopDir, reply.requests, { force: false });
  assert.equal(lookupResponseModel({ id: 'req-neon' }, warm.byId), 'gemini-4-neon');
  assert.equal(lookupResponseModel({ id: 'req-neon:retry:0' }, warm.byId), 'gemini-4-neon');
  assert.equal(lookupResponseModel({ id: 'req-neon', responseModel: 'override-model' }, warm.byId), 'override-model');

  writeFileSync(deskPath, 'corrupt-sqlite');
  const future = new Date(Date.now() + 5000);
  utimesSync(deskPath, future, future);
  const afterCorrupt = secondIndex.resolve(desktopDir, reply.requests, { force: true });
  assert.equal(lookupResponseModel({ id: 'req-neon' }, afterCorrupt.byId), 'gemini-4-neon');
  secondIndex.clear();
});
