import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSshCredentialVault } from './lib/ssh-vault.mjs';
import { uninstallModule } from './service.mjs';

test('keychain deletes report failure; exit 44 / secret-tool 1 mean already absent', () => {
  const statusSpawn = status => () => ({ status, stdout: '', stderr: '' });
  const macSsh = code => createSshCredentialVault({ platform: 'darwin', runSpawn: statusSpawn(code) });
  assert.equal(macSsh(44).removePassword('host-1').ok, true);
  assert.equal(macSsh(51).removePassword('host-1').ok, false);
  const linuxSsh = code => createSshCredentialVault({ platform: 'linux', runSpawn: statusSpawn(code) });
  assert.equal(linuxSsh(1).removePassword('host-1').ok, true);
  assert.equal(linuxSsh(2).removePassword('host-1').ok, false);
});

test('ssh vault stores a 5 KB secret on macOS via the JXA tier instead of failing', () => {
  const calls = [];
  const vault = createSshCredentialVault({ platform: 'darwin', runSpawn: (cmd, args, opts) => { calls.push({ cmd, args, input: String(opts?.input || '') }); return { status: 0, stdout: '', stderr: '' }; } });
  const secret = 'p'.repeat(5000);
  assert.deepEqual(vault.savePassword('host-1', secret), { ok: true });
  const write = calls.find(c => c.cmd === '/usr/bin/osascript');
  assert.ok(write, 'expected a JXA write');
  assert.ok(!write.args.join(' ').includes(secret));
  assert.ok(write.input.includes(Buffer.from(secret).toString('base64')));
});

function makeData() {
  const dataDir = mkdtempSync(join(tmpdir(), 'agy-ssh-creds-'));
  mkdirSync(join(dataDir, 'ssh-projects'), { recursive: true });
  writeFileSync(join(dataDir, 'ssh-projects', 'hosts.json'), JSON.stringify({ format: 1, hosts: { 'host-1': {}, 'host-2': {} } }));
  writeFileSync(join(dataDir, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'gpu-a' }, { alias: 'gpu-b' }] }));
  return dataDir;
}

test('uninstall deletes SSH host passwords and Colab sign-ins by their index ids', async () => {
  const dataDir = makeData();
  const gone = [];
  const failures = [];
  const sshVault = { removePassword: id => (id === 'host-2' ? (failures.push(id), { ok: false, error: 'denied' }) : (gone.push(`ssh:${id}`), { ok: true })) };
  const vault = { deleteSecret: scope => (gone.push(scope), { ok: true }) };
  try {
    const report = await uninstallModule({ home: dataDir, dataDir, sshVault, vault }, { purgeData: true });
    assert.deepEqual(gone, ['ssh:host-1', 'colab-signin:gpu-a', 'colab-signin:gpu-b']);
    assert.equal(report.credentialRemoved, 3);
    assert.deepEqual(report.credentialFailures.map(f => `${f.kind}:${f.id}`), ['ssh-host:host-2']);
    assert.deepEqual(report.keepDataFiles, ['ssh-projects', 'colab-hosts.json']);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('uninstall keeps both index files only when a secret could not be deleted, and does nothing without purge', async () => {
  const dataDir = makeData();
  try {
    let calls = 0;
    const sshVault = { removePassword: () => { calls++; return { ok: true }; } };
    const vault = { deleteSecret: () => { calls++; return { ok: true }; } };
    const clean = await uninstallModule({ home: dataDir, dataDir, sshVault, vault }, { purgeData: true });
    assert.deepEqual(clean.keepDataFiles, []);
    assert.equal(clean.credentialRemoved, 4);
    assert.equal(calls, 4);

    const kept = await uninstallModule({ home: dataDir, dataDir, sshVault, vault }, { purgeData: false });
    assert.deepEqual(kept, {});
    assert.equal(calls, 4);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
