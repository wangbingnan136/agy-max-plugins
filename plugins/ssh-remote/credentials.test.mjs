import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSshCredentialVault } from './lib/ssh-vault.mjs';
import { uninstallModule } from './service.mjs';
import { renderColabSshConfig } from './colab.mjs';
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

test('only purge removes known-host files recorded by this plugin', async t => {
  const dataDir = makeData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  writeFileSync(join(dataDir, 'wsl-hosts.json'), JSON.stringify({ hosts: { 'wsl-box': {} } }));
  const ctx = { home: dataDir, dataDir, vault: { deleteSecret: () => ({ ok: true }) }, sshVault: { removePassword: () => ({ ok: true }) } };
  const files = ['colab-known-gpu-a', 'wsl-known-wsl-box', 'colab-known-other'].map(name => join(dataDir, name));
  for (const file of files) writeFileSync(file, 'host');
  await uninstallModule(ctx, { purgeData: false });
  for (const file of files) assert.equal(readFileSync(file, 'utf8'), 'host');
  await uninstallModule(ctx, { purgeData: true });
  for (const file of files.slice(0, 2)) assert.throws(() => readFileSync(file), { code: 'ENOENT' });
  assert.equal(readFileSync(files[2], 'utf8'), 'host');
});

test('bad indexes and known-host cleanup failures do not strand unrelated secrets', async t => {
  const dataDir = makeData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const deleted = [];
  const ctx = { home: dataDir, dataDir, vault: { deleteSecret: id => { deleted.push(id); return { ok: true }; } },
    sshVault: { removePassword: () => ({ ok: true }) } };
  writeFileSync(join(dataDir, 'wsl-hosts.json'), '{broken');
  mkdirSync(join(dataDir, 'colab-known-gpu-b'));
  const report = await uninstallModule(ctx, { purgeData: true });
  assert.deepEqual(deleted, ['colab-signin:gpu-a', 'colab-signin:gpu-b']);
  assert.equal(report.credentialRemoved, 4);
  assert.ok(report.keepDataFiles.includes('wsl-hosts.json'));
  assert.ok(report.keepDataFiles.includes('colab-hosts.json'));
  assert.equal(report.warnings.length, 2);
  writeFileSync(join(dataDir, 'ssh-projects', 'hosts.json'), '{"hosts":[]}');
  writeFileSync(join(dataDir, 'colab-hosts.json'), '{broken');
  const damaged = await uninstallModule(ctx, { purgeData: true });
  assert.equal(damaged.credentialFailures.length, 2);
  assert.ok(damaged.keepDataFiles.includes('ssh-projects'));
  assert.ok(damaged.keepDataFiles.includes('colab-hosts.json'));
});

test('purge preserves running, pending or unreadable Colab sessions until safe shutdown', async t => {
  const dataDir = makeData();
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const ctx = { home: dataDir, dataDir, vault: { deleteSecret: () => ({ ok: true }) }, sshVault: { removePassword: () => ({ ok: true }) } };
  const session = join(dataDir, 'colab-sessions.json');
  const pinned = join(dataDir, 'colab-known-gpu-a');
  writeFileSync(pinned, 'host');
  for (const raw of ['{"gpu-a":{"endpoint":"running"}}', '{broken', '{}']) {
    writeFileSync(session, raw);
    if (raw === '{}') writeFileSync(join(dataDir, 'colab-hosts.json'), '{"hosts":[{"alias":"gpu-a","allocationPending":{"at":1}}]}');
    const result = await uninstallModule(ctx, { purgeData: true });
    for (const file of ['colab-hosts.json', 'colab-sessions.json', 'colab-ssh.log']) assert.ok(result.keepDataFiles.includes(file));
    assert.match(result.warnings.join(' '), /尚未确认关机/);
    assert.ok(existsSync(pinned));
  }
  writeFileSync(join(dataDir, 'colab-hosts.json'), '{"hosts":[{"alias":"gpu-a"}]}');
  assert.deepEqual((await uninstallModule(ctx, { purgeData: true })).keepDataFiles, []);
  assert.equal(existsSync(pinned), false);
});

test('both uninstall modes remove generated SSH configs and preserve user changes', { skip: process.platform === 'win32' }, async t => {
  const home = makeData();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.ssh');
  mkdirSync(dir);
  const ctx = { home, dataDir: home, vault: { deleteSecret: () => ({ ok: true }) }, sshVault: { removePassword: () => ({ ok: true }) } };
  const keyPath = join(dir, 'agy-max_ed25519');
  const configPath = join(dir, 'agy-max-colab.conf');
  const wslPath = join(dir, 'agy-max-wsl.conf');
  const colab = renderColabSshConfig({ hosts: [{ alias: 'gpu-a' }], configPath, storePath: join(home, 'colab-sessions.json'),
    colabPath: '/usr/local/bin/colab', keyPath, logPath: join(home, 'colab-ssh.log') });
  const wsl = renderWslSshConfig({ hosts: [{ alias: 'wsl-a', distro: 'Ubuntu', user: 'demo' }], keyPath, dataDir: home });
  writeFileSync(join(home, 'wsl-hosts.json'), '{"hosts":{"wsl-a":{"distro":"Ubuntu","user":"demo"}}}');
  for (const purgeData of [false, true]) {
    writeFileSync(configPath, colab);
    writeFileSync(wslPath, purgeData ? wsl : wsl.replace(/# agy-max sha256 .*\n$/, ''));
    await uninstallModule(ctx, { purgeData });
    assert.equal(existsSync(configPath), false);
    assert.equal(existsSync(wslPath), false);
    writeFileSync(configPath, colab + '# user');
    writeFileSync(wslPath, wsl.replace('demo', 'user'));
    const result = await uninstallModule(ctx, { purgeData });
    assert.equal(result.warnings.length, 2);
    assert.equal(readFileSync(configPath, 'utf8'), colab + '# user');
    assert.equal(readFileSync(wslPath, 'utf8'), wsl.replace('demo', 'user'));
  }
});
