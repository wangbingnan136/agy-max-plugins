import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSshCredentialVault } from './lib/ssh-vault.mjs';
import { uninstallModule } from './service.mjs';
import { renderWslSshConfig } from './wsl-hosts.mjs';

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
  return dataDir;
}

test('uninstall deletes SSH host passwords by their index ids without touching Colab files', async () => {
  const dataDir = makeData();
  const gone = [];
  const failures = [];
  const sshVault = { removePassword: id => (id === 'host-2' ? (failures.push(id), { ok: false, error: 'denied' }) : (gone.push(`ssh:${id}`), { ok: true })) };
  try {
    const report = await uninstallModule({ home: dataDir, dataDir, sshVault }, { purgeData: true });
    assert.deepEqual(gone, ['ssh:host-1']);
    assert.equal(report.credentialRemoved, 1);
    assert.deepEqual(report.credentialFailures.map(f => `${f.kind}:${f.id}`), ['ssh-host:host-2']);
    assert.deepEqual(report.keepDataFiles, ['ssh-projects']);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('uninstall keeps ssh-projects index only when a secret could not be deleted, and does nothing without purge', async () => {
  const dataDir = makeData();
  try {
    let calls = 0;
    const sshVault = { removePassword: () => { calls++; return { ok: true }; } };
    const clean = await uninstallModule({ home: dataDir, dataDir, sshVault }, { purgeData: true });
    assert.deepEqual(clean.keepDataFiles, []);
    assert.equal(clean.credentialRemoved, 2);
    assert.equal(calls, 2);

    const kept = await uninstallModule({ home: dataDir, dataDir, sshVault }, { purgeData: false });
    assert.deepEqual(kept, {});
    assert.equal(calls, 2);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('only purge removes WSL known-host files recorded by ssh-remote', async t => {
  const dataDir = makeData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  writeFileSync(join(dataDir, 'wsl-hosts.json'), JSON.stringify({ hosts: { 'wsl-box': {} } }));
  const ctx = { home: dataDir, dataDir, sshVault: { removePassword: () => ({ ok: true }) } };
  const files = ['wsl-known-wsl-box', 'wsl-known-other'].map(name => join(dataDir, name));
  for (const file of files) writeFileSync(file, 'host');
  await uninstallModule(ctx, { purgeData: false });
  for (const file of files) assert.equal(readFileSync(file, 'utf8'), 'host');
  await uninstallModule(ctx, { purgeData: true });
  assert.throws(() => readFileSync(files[0]), { code: 'ENOENT' });
  assert.equal(readFileSync(files[1], 'utf8'), 'host');
});

test('bad WSL index does not strand SSH password cleanup', async t => {
  const dataDir = makeData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const ctx = { home: dataDir, dataDir, sshVault: { removePassword: () => ({ ok: true }) } };
  writeFileSync(join(dataDir, 'wsl-hosts.json'), '{broken');
  const report = await uninstallModule(ctx, { purgeData: true });
  assert.equal(report.credentialRemoved, 2);
  assert.ok(report.keepDataFiles.includes('wsl-hosts.json'));
  assert.equal(report.warnings.length, 1);
  writeFileSync(join(dataDir, 'ssh-projects', 'hosts.json'), '{"hosts":[]}');
  const damaged = await uninstallModule(ctx, { purgeData: true });
  assert.equal(damaged.credentialFailures.length, 1);
  assert.ok(damaged.keepDataFiles.includes('ssh-projects'));
});

test('both uninstall modes remove generated WSL SSH config and preserve user changes', { skip: process.platform === 'win32' }, async t => {
  const home = makeData();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.ssh');
  mkdirSync(dir);
  const ctx = { home, dataDir: home, sshVault: { removePassword: () => ({ ok: true }) } };
  const keyPath = join(dir, 'agy-max_ed25519');
  const wslPath = join(dir, 'agy-max-wsl.conf');
  const wsl = renderWslSshConfig({ hosts: [{ alias: 'wsl-a', distro: 'Ubuntu', user: 'demo' }], keyPath, dataDir: home });
  writeFileSync(join(home, 'wsl-hosts.json'), '{"hosts":{"wsl-a":{"distro":"Ubuntu","user":"demo"}}}');
  for (const purgeData of [false, true]) {
    writeFileSync(wslPath, purgeData ? wsl : wsl.replace(/# agy-max sha256 .*\n$/, ''));
    await uninstallModule(ctx, { purgeData });
    assert.equal(existsSync(wslPath), false);
    writeFileSync(wslPath, wsl.replace('demo', 'user'));
    const result = await uninstallModule(ctx, { purgeData });
    assert.equal(result.warnings.length, 1);
    assert.equal(readFileSync(wslPath, 'utf8'), wsl.replace('demo', 'user'));
  }
});
