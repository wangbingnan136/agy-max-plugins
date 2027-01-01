import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { resolveCompanionCliDir } from '@agy-max/core/analytics.mjs';
import { modelAliasSignature } from '@agy-max/core/dashboard.mjs';
import { databaseStamp, readDatabase } from '@agy-max/core/database.mjs';

const INDEX_VERSION = 1;
const INDEX_FILE_NAME = 'response-models-index-v1.json.gz';
const CLI_INDEX_FILE_NAME = 'response-models-index-v1-cli.json.gz';
const ACTIVE_DB_AGE_MS = 24 * 60 * 60 * 1000;
const SAFE_CONV_ID_RE = /^[\w~-]+$/;
const SAFE_DB_FILE_RE = /^[\w~-]+\.db$/;

function isCliUsageEnabled(includeCli) {
  if (typeof includeCli === 'boolean') return includeCli;
  const raw = String(process.env.AGY_MAX_INCLUDE_CLI || '').trim().toLowerCase();
  return raw !== '0' && raw !== 'false' && raw !== 'no' && raw !== 'off';
}

const modelsHash = models => createHash('sha256').update(JSON.stringify(models)).digest('hex').slice(0, 16);

function sameModels(prev, next) {
  if (!prev || typeof prev !== 'object' || !next || typeof next !== 'object') return false;
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return false;
  for (const key of nextKeys) {
    if (prev[key] !== next[key]) return false;
  }
  return true;
}

function isActiveDatabase(stamp, dbPath, activeCutoff) {
  const mainMtime = Number.parseFloat(stamp);
  const walPart = stamp.split('|')[1] || '';
  const [walMtimeStr = '', walSizeStr = ''] = walPart ? walPart.split(':') : [];
  const walMtime = Number.parseFloat(walMtimeStr);
  const walSize = Number.parseInt(walSizeStr, 10);
  const hasActiveWal = Boolean(
    (Number.isFinite(walSize) && walSize > 0)
    || (Number.isFinite(walMtime) && walMtime >= activeCutoff)
    || (!walPart && existsSync(`${dbPath}-wal`))
  );
  return Boolean(hasActiveWal || (Number.isFinite(mainMtime) && mainMtime >= activeCutoff));
}

export function extractResponseModels(database, conversationId, { source = 'desktop' } = {}) {
  const localId = source === 'cli' ? `cli:${conversationId}` : conversationId;
  const stepFloor = Number.isInteger(database?.ownMinStepIndex) && database.ownMinStepIndex > 0
    ? database.ownMinStepIndex
    : 0;
  const rawGens = stepFloor > 0
    ? (database?.generations || []).filter(g => Array.isArray(g.stepIndices) && g.stepIndices.length > 0 && Math.max(...g.stepIndices) >= stepFloor)
    : (database?.generations || []);
  const out = {};
  for (const g of rawGens) {
    if (!(g.modelName || g.error || g.outputTokens)) continue;
    const responseModel = typeof g.responseModel === 'string' ? g.responseModel.trim() : '';
    if (!responseModel) continue;
    const times = (g.stepIndices || []).map(index => database?.times?.get?.(index)).filter(Boolean);
    const created = times.map(t => t.createdMs).filter(Number.isFinite);
    const timestampMs = created.length ? Math.min(...created) : null;
    const id = g.requestId || `${localId}:${g.executionId}:${g.index}:${timestampMs}:${g.modelName}`;
    if (!Object.hasOwn(out, id)) out[id] = responseModel;
  }
  return out;
}

export function lookupResponseModel(item, byId) {
  const existing = typeof item?.responseModel === 'string' ? item.responseModel.trim() : '';
  if (existing) return existing;
  if (!byId || typeof byId.get !== 'function') return '';
  const id = typeof item?.id === 'string' ? item.id : '';
  if (!id) return '';
  const direct = byId.get(id);
  if (direct) return direct;
  const retryAt = id.lastIndexOf(':retry:');
  return retryAt > 0 ? (byId.get(id.slice(0, retryAt)) || '') : '';
}

export function createResponseModelIndex({ dataDir = '' } = {}) {
  const cacheByDir = new Map();
  const diskLoadedDirs = new Set();
  let lastAliasSignature = modelAliasSignature();

  function hydrateDir(targetDir, convDir, dirCache, indexPath) {
    if (!indexPath || diskLoadedDirs.has(targetDir)) return;
    diskLoadedDirs.add(targetDir);
    if (!existsSync(indexPath)) return;
    try {
      const parsed = JSON.parse(gunzipSync(readFileSync(indexPath)).toString('utf8'));
      if (parsed?.version !== INDEX_VERSION || !parsed.entries || typeof parsed.entries !== 'object') return;
      for (const [file, entry] of Object.entries(parsed.entries)) {
        if (!SAFE_DB_FILE_RE.test(file) || !entry || typeof entry.stamp !== 'string' || !entry.models || typeof entry.models !== 'object' || Array.isArray(entry.models)) continue;
        const clean = {};
        for (const [id, model] of Object.entries(entry.models)) {
          if (typeof id === 'string' && id && typeof model === 'string' && model.trim()) clean[id] = model.trim();
        }
        dirCache.set(join(convDir, file), { stamp: entry.stamp, models: clean, hash: modelsHash(clean) });
      }
    } catch { /* Ignore corrupted cache and rebuild incrementally. */ }
  }

  function persistDir(indexPath, convDir, dirCache) {
    if (!indexPath) return;
    let tmpPath = '';
    try {
      mkdirSync(join(indexPath, '..'), { recursive: true });
      const entries = {};
      const prefix = convDir.endsWith('\\') || convDir.endsWith('/') ? convDir : `${convDir}${process.platform === 'win32' ? '\\' : '/'}`;
      for (const [dbPath, entry] of dirCache.entries()) {
        const file = dbPath.startsWith(prefix) ? dbPath.slice(prefix.length) : dbPath.split(/[\\/]/).pop();
        if (file && SAFE_DB_FILE_RE.test(file) && entry && typeof entry.stamp === 'string' && entry.models) {
          entries[file] = { stamp: entry.stamp, models: entry.models };
        }
      }
      const payload = gzipSync(Buffer.from(JSON.stringify({ version: INDEX_VERSION, entries }), 'utf8'), { level: 1 });
      tmpPath = `${indexPath}.tmp-${process.pid}-${Date.now().toString(36)}`;
      writeFileSync(tmpPath, payload);
      renameSync(tmpPath, indexPath);
      tmpPath = '';
    } catch {
      if (tmpPath) { try { unlinkSync(tmpPath); } catch {} }
    }
  }

  function scanIds(targetDir, conversationIds, { force = false, indexPath = '', label = 'desktop', byId, stampTuples }) {
    const convDir = join(targetDir, 'conversations');
    let dirCache = cacheByDir.get(targetDir);
    if (!dirCache) {
      dirCache = new Map();
      cacheByDir.set(targetDir, dirCache);
    }
    hydrateDir(targetDir, convDir, dirCache, indexPath);
    const activeCutoff = Date.now() - ACTIVE_DB_AGE_MS;
    const source = basename(targetDir).toLowerCase() === 'antigravity-cli' ? 'cli' : label;
    let dirty = false;

    for (const id of conversationIds) {
      const file = `${id}.db`;
      const dbPath = join(convDir, file);
      const cached = dirCache.get(dbPath);
      if (!existsSync(dbPath)) {
        if (cached) {
          dirCache.delete(dbPath);
          dirty = true;
        }
        continue;
      }
      const stamp = databaseStamp(dbPath);
      const refreshActiveDb = Boolean(force && isActiveDatabase(stamp, dbPath, activeCutoff));
      let models;
      let effectiveStamp = stamp;
      let entryHash = '';
      if (!refreshActiveDb && cached && cached.stamp === stamp) {
        models = cached.models;
        entryHash = cached.hash;
      } else {
        const db = readDatabase(targetDir, id, { force: refreshActiveDb });
        if (db === null && cached) {
          models = cached.models;
          effectiveStamp = cached.stamp;
          entryHash = cached.hash;
        } else if (db !== null) {
          models = extractResponseModels(db, id, { source });
          const unchanged = sameModels(cached?.models, models);
          if (unchanged) {
            models = cached.models;
            entryHash = cached.hash;
            if (cached.stamp !== stamp) dirCache.set(dbPath, { ...cached, stamp });
          } else {
            entryHash = modelsHash(models);
            dirCache.set(dbPath, { stamp, models, hash: entryHash });
            dirty = true;
          }
        } else {
          models = null;
          effectiveStamp = 'unavailable';
        }
      }
      if (models) {
        for (const [eventId, model] of Object.entries(models)) {
          if (!byId.has(eventId)) byId.set(eventId, model);
        }
      }
      if (entryHash) stampTuples.push([label, file, effectiveStamp, entryHash]);
    }

    if (dirty && indexPath) persistDir(indexPath, convDir, dirCache);
  }

  function resolve(appDir, items, { force = false, includeCli } = {}) {
    if (!appDir || !Array.isArray(items) || !items.length) return { byId: new Map(), stamp: '' };
    const neededIds = new Set();
    for (const item of items) {
      if (!item || (typeof item.responseModel === 'string' && item.responseModel.trim())) continue;
      const cid = typeof item.conversationId === 'string' ? item.conversationId : '';
      if (cid && SAFE_CONV_ID_RE.test(cid)) neededIds.add(cid);
    }
    if (!neededIds.size) return { byId: new Map(), stamp: '' };

    const aliases = modelAliasSignature();
    if (aliases !== lastAliasSignature) {
      cacheByDir.clear();
      lastAliasSignature = aliases;
    }

    const sortedIds = [...neededIds].sort();
    const byId = new Map();
    const stampTuples = [];
    const primaryIndexPath = dataDir ? join(dataDir, INDEX_FILE_NAME) : '';
    scanIds(appDir, sortedIds, { force, indexPath: primaryIndexPath, label: 'desktop', byId, stampTuples });

    const cliDir = isCliUsageEnabled(includeCli) ? resolveCompanionCliDir(appDir) : '';
    if (cliDir && existsSync(join(cliDir, 'conversations'))) {
      const cliIndexPath = dataDir ? join(dataDir, CLI_INDEX_FILE_NAME) : '';
      scanIds(cliDir, sortedIds, { force, indexPath: cliIndexPath, label: 'cli', byId, stampTuples });
    }

    const stamp = stampTuples.length
      ? createHash('sha256').update(JSON.stringify(stampTuples)).digest('hex').slice(0, 16)
      : '';
    return { byId, stamp };
  }

  function clear() {
    cacheByDir.clear();
    diskLoadedDirs.clear();
  }

  return { resolve, clear };
}
