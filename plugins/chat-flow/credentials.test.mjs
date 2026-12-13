import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uninstallModule } from './service.mjs';

function makeData() {
  const dataDir = mkdtempSync(join(tmpdir(), 'agy-chat-creds-'));
  writeFileSync(join(dataDir, 'ai-providers.json'), JSON.stringify({
    version: 1,
    providers: [
      { id: 'prov_1', keyInVault: true },
      { id: 'prov_2', keyInVault: true },
      { id: 'prov_local', keyInVault: false }
    ]
  }));
  return dataDir;
}

test('uninstall deletes only the AI provider keys whose index says they are in the vault', async () => {
  const dataDir = makeData();
  const deleted = [];
  try {
    const report = await uninstallModule({ home: dataDir, dataDir, vault: { deleteSecret: scope => { deleted.push(scope); return { ok: true }; } } }, { purgeData: true });
    assert.deepEqual(deleted, ['ai-provider:prov_1', 'ai-provider:prov_2']);
    assert.equal(report.credentialRemoved, 2);
    assert.deepEqual(report.credentialFailures, []);
    assert.deepEqual(report.keepDataFiles, []);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('uninstall keeps the provider index when a key cannot be deleted and does nothing without purge', async () => {
  const dataDir = makeData();
  try {
    const locked = await uninstallModule({
      home: dataDir,
      dataDir,
      vault: { deleteSecret: scope => (scope === 'ai-provider:prov_2' ? { ok: false, error: 'vault busy' } : { ok: true }) }
    }, { purgeData: true });
    assert.deepEqual(locked.credentialFailures.map(f => `${f.kind}:${f.id}:${f.error}`), ['ai-provider:prov_2:vault busy']);
    assert.deepEqual(locked.keepDataFiles, ['ai-providers.json']);

    let calls = 0;
    const kept = await uninstallModule({ home: dataDir, dataDir, vault: { deleteSecret: () => { calls++; return { ok: true }; } } }, { purgeData: false });
    assert.deepEqual(kept, {});
    assert.equal(calls, 0);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
