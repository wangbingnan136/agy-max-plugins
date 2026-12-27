import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, lstatSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { installationPaths, atomicJson } from '@agy-max/core-src/lib/lifecycle.mjs';
import { syncBundledAgyFast, cleanupBundledAgyFast, removePathSafe, MANAGED_MARKER, PARKED_MARKER } from './lib/agy-fast-bundle.mjs';
import { uninstallModule } from './service.mjs';

function dirLinkType() {
  return process.platform === 'win32' ? 'junction' : 'dir';
}

function tryFileSymlink(target, path) {
  try {
    symlinkSync(target, path, 'file');
    return true;
  } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') return false;
    throw err;
  }
}

// A small stand-in for the vendor payload is enough for these tests.
const VENDOR = (() => {
  const dir = join(mkdtempSync(join(tmpdir(), 'agy-fast-vendor-')), 'agy-fast');
  mkdirSync(join(dir, 'dist'), { recursive: true });
  mkdirSync(join(dir, 'rules'), { recursive: true });
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ name: 'agy-fast', version: '0.4.1' }));
  writeFileSync(join(dir, 'mcp_config.json'), JSON.stringify({ mcpServers: { fast: { command: 'node', args: ['${PLUGIN_ROOT}/dist/mcp-server.mjs'] } } }));
  writeFileSync(join(dir, 'hooks.json'), '{}');
  writeFileSync(join(dir, 'dist', 'mcp-server.mjs'), '');
  writeFileSync(join(dir, 'rules', 'AGENTS.md'), '# agy-fast\n');
  return dir;
})();
test.after(() => rmSync(dirname(VENDOR), { recursive: true, force: true }));
const sync = (opts = {}) => syncBundledAgyFast({ vendorDir: VENDOR, ...opts });
const uninstall = (s, opts = {}) => uninstallModule({ home: s.home, dataDir: s.paths.data }, opts);

function createSandbox() {
  const root = mkdtempSync(join(tmpdir(), 'agy-fast-bundle-'));
  const home = join(root, 'home');
  const paths = installationPaths(home);
  mkdirSync(join(paths.root, 'config'), { recursive: true });
  atomicJson(paths.config, { plugins: { other: { enabled: true } } });
  return { root, home, paths, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test('syncing deploys the managed agy-fast, toggle disables/restores it while preserving local rules, and the uninstall step cleans up', async () => {
  const s = createSandbox();
  try {
    sync({ home: s.home });
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    assert.equal(existsSync(join(fastDir, 'plugin.json')), true);
    assert.equal(existsSync(join(fastDir, 'dist', 'mcp-server.mjs')), true);
    assert.equal(existsSync(join(fastDir, MANAGED_MARKER)), true);
    assert.equal(JSON.parse(readFileSync(join(fastDir, 'plugin.json'), 'utf8')).version, '0.4.1');
    assert.equal(JSON.parse(readFileSync(join(fastDir, MANAGED_MARKER), 'utf8')).version, '0.4.1');
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, true);

    // User adds a personal rules/AGENTS.local.md and then turns agyFast OFF
    writeFileSync(join(fastDir, 'rules', 'AGENTS.local.md'), '# custom override\n', 'utf8');
    const cliCalls = [];
    sync({ home: s.home, enabled: false, runCli: en => { cliCalls.push(en); return true; } });
    assert.deepEqual(cliCalls, [false]);
    assert.equal(existsSync(fastDir), false);
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, false);

    // Turning agyFast back ON restores both runtime files and AGENTS.local.md
    sync({ home: s.home, enabled: true, runCli: en => { cliCalls.push(en); return true; } });
    assert.deepEqual(cliCalls, [false, true]);
    assert.equal(existsSync(join(fastDir, 'dist', 'mcp-server.mjs')), true);
    assert.equal(readFileSync(join(fastDir, 'rules', 'AGENTS.local.md'), 'utf8'), '# custom override\n');
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, true);

    // Uninstalling the plugin cleans up the managed copy
    await uninstall(s);
    assert.equal(existsSync(fastDir), false);
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'], undefined);
  } finally {
    s.clean();
  }
});

test('managed install disables agy-fast self-updater and defaults swarmRules off without overriding user opt-in', async () => {
  const s = createSandbox();
  try {
    const cacheDir = join(s.paths.root, 'cache', 'agy-fast');
    mkdirSync(cacheDir, { recursive: true });
    const cacheConfig = join(cacheDir, 'config.json');
    atomicJson(cacheConfig, { toolLoading: 'lazy', channel: 'main' });
    sync({ home: s.home });
    // The 0.4.1+ workspace GEMINI.md swarm-rules writer defaults on upstream, so managed installs pin false unless opted in.
    assert.deepEqual(JSON.parse(readFileSync(cacheConfig, 'utf8')), {
      toolLoading: 'lazy',
      channel: 'main',
      autoUpdate: 'off',
      swarmRules: false
    });
    await uninstall(s);
    assert.deepEqual(JSON.parse(readFileSync(cacheConfig, 'utf8')), { toolLoading: 'lazy', channel: 'main' });

    // Explicit user opt-in (e.g. swarmRules: 'on') is preserved across sync and uninstall.
    atomicJson(cacheConfig, { toolLoading: 'lazy', swarmRules: 'on' });
    sync({ home: s.home });
    assert.deepEqual(JSON.parse(readFileSync(cacheConfig, 'utf8')), {
      toolLoading: 'lazy',
      swarmRules: 'on',
      autoUpdate: 'off'
    });
    await uninstall(s);
    assert.deepEqual(JSON.parse(readFileSync(cacheConfig, 'utf8')), { toolLoading: 'lazy', swarmRules: 'on' });

    // An unreadable cache config is left as is and does not block the sync.
    writeFileSync(cacheConfig, '{not json');
    sync({ home: s.home });
    assert.equal(readFileSync(cacheConfig, 'utf8'), '{not json');
  } finally {
    s.clean();
  }
});

test('pre-existing standalone agy-fast can be toggled off/on and is restored when the plugin is uninstalled', async () => {
  const s = createSandbox();
  try {
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    mkdirSync(fastDir, { recursive: true });
    writeFileSync(join(fastDir, 'plugin.json'), JSON.stringify({ name: 'agy-fast', version: '0.9.9' }));
    writeFileSync(join(fastDir, 'USER_CUSTOM.txt'), 'keep-me');
    const cacheConfig = join(s.paths.root, 'cache', 'agy-fast', 'config.json');
    mkdirSync(dirname(cacheConfig), { recursive: true });
    atomicJson(cacheConfig, { autoUpdate: 'notify' });
    sync({ home: s.home });
    assert.equal(existsSync(join(fastDir, MANAGED_MARKER)), false);
    // The user's own agy-fast keeps its own update setting.
    assert.equal(JSON.parse(readFileSync(cacheConfig, 'utf8')).autoUpdate, 'notify');
    assert.equal(readFileSync(join(fastDir, 'USER_CUSTOM.txt'), 'utf8'), 'keep-me');

    // User toggles agyFast OFF -> parked safely with previousEnabled recorded
    sync({ home: s.home, enabled: false });
    assert.equal(existsSync(fastDir), false);
    const parkedDir = join(s.paths.data, 'parked-plugins', 'agy-fast');
    assert.deepEqual(JSON.parse(readFileSync(join(parkedDir, PARKED_MARKER), 'utf8')), { userOwned: true, previousEnabled: true });

    // Uninstalling the plugin while standalone agy-fast was parked -> restored intact and re-enabled!
    await uninstall(s);
    assert.equal(existsSync(fastDir), true);
    assert.equal(existsSync(join(fastDir, PARKED_MARKER)), false);
    assert.equal(readFileSync(join(fastDir, 'USER_CUSTOM.txt'), 'utf8'), 'keep-me');
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, true);
  } finally {
    s.clean();
  }
});

test('cleanupBundledAgyFast restores previousEnabled state and CLI toggle for parked user-owned agy-fast', () => {
  const s = createSandbox();
  try {
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    mkdirSync(fastDir, { recursive: true });
    writeFileSync(join(fastDir, 'plugin.json'), JSON.stringify({ name: 'agy-fast', version: '0.9.9' }));
    writeFileSync(join(fastDir, 'USER_CUSTOM.txt'), 'keep-me');

    // Case 1: standalone was enabled -> restored with enabled=true and CLI enabled
    atomicJson(s.paths.config, { plugins: { other: { enabled: true }, 'agy-fast': { enabled: true } } });
    sync({ home: s.home, enabled: false, runCli: false });
    const cliCalls1 = [];
    const res1 = cleanupBundledAgyFast({ home: s.home, runCli: en => { cliCalls1.push(en); return true; } });
    assert.deepEqual(res1, { ok: true, restored: true, retained: [] });
    assert.deepEqual(cliCalls1, [true]);
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, true);

    // Case 2: standalone was originally disabled -> restored with enabled=false and CLI NOT enabled
    atomicJson(s.paths.config, { plugins: { other: { enabled: true }, 'agy-fast': { enabled: false } } });
    sync({ home: s.home, enabled: false, runCli: false });
    const cliCalls2 = [];
    const res2 = cleanupBundledAgyFast({ home: s.home, runCli: en => { cliCalls2.push(en); return true; } });
    assert.deepEqual(res2, { ok: true, restored: true, retained: [] });
    assert.deepEqual(cliCalls2, []);
    assert.equal(existsSync(join(fastDir, 'USER_CUSTOM.txt')), true);
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, false);
  } finally {
    s.clean();
  }
});

test('uninstall asks the host to keep a parked user-owned agy-fast when restore fails', async () => {
  const s = createSandbox();
  try {
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    mkdirSync(fastDir, { recursive: true });
    writeFileSync(join(fastDir, 'plugin.json'), JSON.stringify({ name: 'agy-fast', version: '0.9.9' }));
    writeFileSync(join(fastDir, 'USER_CUSTOM.txt'), 'precious-data');

    sync({ home: s.home });
    sync({ home: s.home, enabled: false });

    const parkedDir = join(s.paths.data, 'parked-plugins', 'agy-fast');
    assert.equal(existsSync(parkedDir), true);

    // Inject a symlink inside parkedDir so assertCleanTree fails during restore
    const externalDir = join(s.root, 'external-target');
    mkdirSync(externalDir, { recursive: true });
    symlinkSync(externalDir, join(parkedDir, 'linked-dir'), dirLinkType());

    const result = await uninstall(s);
    assert.equal(result.ok, false);
    assert.match(result.failures[0].error, /清理未完成/);
    assert.ok(result.keepDataFiles.includes('parked-plugins/agy-fast'));
    assert.equal(existsSync(parkedDir), true);
    assert.equal(readFileSync(join(parkedDir, 'USER_CUSTOM.txt'), 'utf8'), 'precious-data');
  } finally {
    s.clean();
  }
});

test('uninstalling after disabling managed agy-fast cleans up dangling config.json entry', async () => {
  const s = createSandbox();
  try {
    sync({ home: s.home });
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    assert.equal(existsSync(fastDir), true);

    // Disable managed agy-fast (removes targetDir, leaves enabled: false in config.json)
    sync({ home: s.home, enabled: false });
    assert.equal(existsSync(fastDir), false);
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'].enabled, false);

    // Uninstall -> dangling agy-fast entry must be removed from config.json
    await uninstall(s);
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'], undefined);
    assert.deepEqual(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins.other, { enabled: true });

    // Also handles legacy v1.1.0 dangling { enabled: false } without managed marker file
    atomicJson(s.paths.config, { plugins: { other: { enabled: true }, 'agy-fast': { enabled: false } } });
    const res = cleanupBundledAgyFast({ home: s.home });
    assert.deepEqual(res, { ok: true, restored: false, retained: [] });
    assert.equal(JSON.parse(readFileSync(s.paths.config, 'utf8')).plugins['agy-fast'], undefined);
  } finally {
    s.clean();
  }
});

test('deleted .local.md rules do not resurrect after toggle and backup restore enforces symlink/size checks', () => {
  const s = createSandbox();
  try {
    sync({ home: s.home });
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    const rulesDir = join(fastDir, 'rules');
    const backupDir = join(s.paths.data, 'agy-fast-local-rules');

    writeFileSync(join(rulesDir, 'A.local.md'), '# rule A\n', 'utf8');
    writeFileSync(join(rulesDir, 'B.local.md'), '# rule B\n', 'utf8');

    // Toggle OFF then ON -> restores both and clears backupDir
    sync({ home: s.home, enabled: false });
    assert.equal(existsSync(join(backupDir, 'A.local.md')), true);
    assert.equal(existsSync(join(backupDir, 'B.local.md')), true);
    sync({ home: s.home, enabled: true });
    assert.equal(existsSync(join(rulesDir, 'A.local.md')), true);
    assert.equal(existsSync(join(rulesDir, 'B.local.md')), true);
    assert.equal(existsSync(backupDir), false);

    // Delete B.local.md, plant a stale backup file, toggle OFF then ON -> only A survives
    rmSync(join(rulesDir, 'B.local.md'));
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(join(backupDir, 'STALE.local.md'), '# zombie\n', 'utf8');
    sync({ home: s.home, enabled: false });
    assert.equal(existsSync(join(backupDir, 'A.local.md')), true);
    assert.equal(existsSync(join(backupDir, 'B.local.md')), false);
    assert.equal(existsSync(join(backupDir, 'STALE.local.md')), false);
    sync({ home: s.home, enabled: true });
    assert.equal(existsSync(join(rulesDir, 'A.local.md')), true);
    assert.equal(existsSync(join(rulesDir, 'B.local.md')), false);
    assert.equal(existsSync(join(rulesDir, 'STALE.local.md')), false);

    // Delete all local rules, plant stale backup, toggle OFF -> backupDir is removed; toggle ON -> none resurrect
    rmSync(join(rulesDir, 'A.local.md'));
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(join(backupDir, 'A.local.md'), '# zombie A\n', 'utf8');
    sync({ home: s.home, enabled: false });
    assert.equal(existsSync(backupDir), false);

    // Prepare backupDir with valid rule, oversized rule (>256KB), and symlinked rule before re-enabling
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(join(backupDir, 'GOOD.local.md'), '# valid\n', 'utf8');
    writeFileSync(join(backupDir, 'OVERSIZED.local.md'), 'x'.repeat(256 * 1024 + 1), 'utf8');
    const secretFile = join(s.root, 'secret.txt');
    writeFileSync(secretFile, 'top-secret', 'utf8');
    const createdFileSymlink = tryFileSymlink(secretFile, join(backupDir, 'EVIL.local.md'));
    symlinkSync(join(s.root, 'missing-dir'), join(backupDir, 'DANGLING.local.md'), dirLinkType());

    sync({ home: s.home, enabled: true });
    assert.equal(readFileSync(join(rulesDir, 'GOOD.local.md'), 'utf8'), '# valid\n');
    assert.equal(existsSync(join(rulesDir, 'OVERSIZED.local.md')), false);
    if (createdFileSymlink) assert.equal(existsSync(join(rulesDir, 'EVIL.local.md')), false);
    assert.equal(existsSync(join(rulesDir, 'DANGLING.local.md')), false);
    assert.equal(existsSync(backupDir), false);
    assert.equal(readFileSync(secretFile, 'utf8'), 'top-secret');
  } finally {
    s.clean();
  }
});

test('dangling symlinks cannot bypass assertSafeOwned or assertCleanTree in agy-fast-bundle', () => {
  const s = createSandbox();
  try {
    const pluginsDir = join(s.paths.root, 'config', 'plugins');
    mkdirSync(pluginsDir, { recursive: true });
    const fastDir = join(pluginsDir, 'agy-fast');
    const externalNonExistent = join(s.root, 'outside-nonexistent');

    // Dangling symlink at targetDir must be rejected by assertSafeOwned
    symlinkSync(externalNonExistent, fastDir, dirLinkType());
    assert.throws(() => sync({ home: s.home, enabled: true }), /符号链接/);
    assert.equal(existsSync(externalNonExistent), false);
    removePathSafe(fastDir);
    assert.equal(lstatSync(fastDir, { throwIfNoEntry: false }), undefined);

    // Dangling symlink inside targetDir must be rejected by assertCleanTree
    mkdirSync(fastDir, { recursive: true });
    writeFileSync(join(fastDir, 'plugin.json'), JSON.stringify({ name: 'agy-fast', version: '0.9.9' }));
    symlinkSync(externalNonExistent, join(fastDir, 'broken-link'), dirLinkType());
    assert.throws(() => sync({ home: s.home, enabled: false }), /符号链接/);
    removePathSafe(join(fastDir, 'broken-link'));
  } finally {
    s.clean();
  }
});

test('managed replacement preserves Chinese local rules and the current plugin if staging fails', () => {
  const s = createSandbox();
  try {
    const target = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    const rule = join(target, 'rules', '团队规则.local.md');
    sync({ home: s.home });
    writeFileSync(rule, '# 用户规则\n');
    const mcpPath = join(target, 'mcp_config.json');
    const mcpJson = JSON.parse(readFileSync(mcpPath, 'utf8'));
    mcpJson.mcpServers.fast.disabled = true;
    writeFileSync(mcpPath, JSON.stringify(mcpJson, null, 2));
    sync({ home: s.home });
    assert.equal(readFileSync(rule, 'utf8'), '# 用户规则\n');
    assert.equal(JSON.parse(readFileSync(mcpPath, 'utf8')).mcpServers.fast.disabled, true);
    // Turning agy-fast off, restarting while it stays off, then on again keeps the MCP server disabled.
    sync({ home: s.home, enabled: false });
    sync({ home: s.home, enabled: false });
    sync({ home: s.home, enabled: true });
    assert.equal(JSON.parse(readFileSync(mcpPath, 'utf8')).mcpServers.fast.disabled, true);
    assert.equal(readFileSync(rule, 'utf8'), '# 用户规则\n');
    const broken = join(s.root, 'broken-vendor');
    mkdirSync(broken);
    atomicJson(join(broken, 'plugin.json'), { name: 'agy-fast', version: '8.8.8' });
    writeFileSync(join(broken, 'rules'), 'file instead of directory');
    assert.throws(() => sync({ home: s.home, vendorDir: broken }));
    assert.equal(readFileSync(rule, 'utf8'), '# 用户规则\n');
    assert.notEqual(JSON.parse(readFileSync(join(target, MANAGED_MARKER))).version, '8.8.8');
  } finally { s.clean(); }
});

test('a second standalone directory cannot overwrite a parked user-owned copy', () => {
  const s = createSandbox();
  try {
    const target = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    const parked = join(s.paths.data, 'parked-plugins', 'agy-fast');
    mkdirSync(target, { recursive: true });
    atomicJson(join(target, 'plugin.json'), { name: 'agy-fast', version: '1.0.0' });
    assert.equal(sync({ home: s.home, enabled: false }).ok, true);
    mkdirSync(target);
    atomicJson(join(target, 'plugin.json'), { name: 'agy-fast', version: '2.0.0' });
    assert.equal(sync({ home: s.home, enabled: false }).reason, 'parked-exists');
    assert.equal(JSON.parse(readFileSync(join(parked, 'plugin.json'))).version, '1.0.0');
    assert.equal(JSON.parse(readFileSync(join(target, 'plugin.json'))).version, '2.0.0');
  } finally { s.clean(); }
});

test('skipExternal leaves the managed state alone and tells the host to keep it', async () => {
  const s = createSandbox();
  try {
    sync({ home: s.home });
    sync({ home: s.home, enabled: false });
    const fastDir = join(s.paths.root, 'config', 'plugins', 'agy-fast');
    const result = await uninstall(s, { skipExternal: true });
    assert.deepEqual(result.keepDataFiles, ['agy-fast-managed.json']);
    assert.equal(existsSync(join(s.paths.data, 'agy-fast-managed.json')), true);
    assert.equal(existsSync(fastDir), false);
  } finally { s.clean(); }
});

test('uninstall preserves personal rules and restores only managed updater changes', async t => {
  const s = createSandbox();
  t.after(s.clean);
  const config = join(s.paths.root, 'cache', 'agy-fast', 'config.json');
  const rule = join(s.paths.root, 'config', 'plugins', 'agy-fast', 'rules', 'AGENTS.local.md');
  mkdirSync(dirname(config), { recursive: true });
  atomicJson(config, { autoUpdate: 'notify', channel: 'main' });
  sync({ home: s.home });
  writeFileSync(rule, 'personal note');
  sync({ home: s.home });
  await uninstall(s, { purgeData: false });
  assert.deepEqual(JSON.parse(readFileSync(config)), { autoUpdate: 'notify', channel: 'main' });
  sync({ home: s.home });
  assert.equal(readFileSync(rule, 'utf8'), 'personal note');
  atomicJson(config, { autoUpdate: 'manual', channel: 'user' });
  await uninstall(s);
  assert.deepEqual(JSON.parse(readFileSync(config)), { autoUpdate: 'manual', channel: 'user' });
  sync({ home: s.home });
  sync({ home: s.home, enabled: false });
  await uninstall(s);
  assert.equal(JSON.parse(readFileSync(config)).autoUpdate, 'manual');
  sync({ home: s.home });
  assert.equal(readFileSync(rule, 'utf8'), 'personal note');
});

test('uninstall restores an absent update preference without resetting other options', async t => {
  const s = createSandbox();
  t.after(s.clean);
  const config = join(s.paths.root, 'cache', 'agy-fast', 'config.json');
  sync({ home: s.home });
  atomicJson(config, { autoUpdate: 'off', later: true });
  await uninstall(s);
  assert.deepEqual(JSON.parse(readFileSync(config)), { later: true });
});

test('oversized personal rules are retained outside the active plugins directory on uninstall', async t => {
  const sandbox = createSandbox();
  t.after(sandbox.clean);
  const target = join(sandbox.paths.root, 'config', 'plugins', 'agy-fast');
  sync({ home: sandbox.home });
  const original = 'x'.repeat(256 * 1024 + 1);
  writeFileSync(join(target, 'rules', 'team.local.md'), original);
  const result = await uninstall(sandbox, { purgeData: true });
  assert.ok(result.keepDataFiles.includes('agy-fast-recovery'));
  assert.equal(existsSync(target), false);
  assert.equal(JSON.parse(readFileSync(sandbox.paths.config)).plugins['agy-fast'], undefined);
  const recovery = join(sandbox.paths.data, 'agy-fast-recovery');
  assert.equal(readFileSync(join(recovery, readdirSync(recovery)[0], 'rules', 'team.local.md'), 'utf8'), original);
});

test('damaged state survives repair while the managed marker restores the updater on disable and uninstall', async t => {
  const sandbox = createSandbox();
  t.after(sandbox.clean);
  const { home, paths } = sandbox;
  const config = join(paths.root, 'cache', 'agy-fast', 'config.json');
  mkdirSync(dirname(config), { recursive: true });
  atomicJson(config, { autoUpdate: 'notify' });
  sync({ home });
  for (const enabled of [true, false, true]) {
    writeFileSync(join(paths.data, 'agy-fast-managed.json'), '{broken');
    assert.equal(sync({ home, enabled }).enabled, enabled);
    assert.equal(JSON.parse(readFileSync(config)).autoUpdate, enabled ? 'off' : 'notify');
  }
  writeFileSync(join(paths.data, 'agy-fast-managed.json'), '{broken');
  await uninstall(sandbox);
  assert.equal(JSON.parse(readFileSync(config)).autoUpdate, 'notify');
  assert.equal(readdirSync(join(paths.data, 'agy-fast-recovery')).length, 4);
});

test('a damaged installation marker is recovered from independent state, but ambiguous ownership is reported', async t => {
  const sandbox = createSandbox();
  t.after(sandbox.clean);
  const { home, paths } = sandbox;
  const target = join(paths.root, 'config', 'plugins', 'agy-fast');
  sync({ home });
  writeFileSync(join(target, MANAGED_MARKER), '{broken');
  await uninstall(sandbox);
  assert.equal(existsSync(target), false);
  sync({ home });
  writeFileSync(join(target, MANAGED_MARKER), '{broken');
  writeFileSync(join(paths.data, 'agy-fast-managed.json'), '{broken');
  const notices = [];
  const report = await uninstallModule({ home, dataDir: paths.data, hubWindows: {
    list: () => [{ targetId: 'window' }], evalIn: (id, expression) => notices.push([id, expression])
  } });
  assert.equal(report.ok, false);
  assert.match(notices[0][1], /无法确认 agy-fast 目录归属/);
  assert.ok(existsSync(join(target, 'plugin.json')));
});

test('the installed session hook writes workspace rules only after explicit opt-in, even with an unusable cache', t => {
  const s = createSandbox();
  t.after(s.clean);
  const workspace = join(s.root, 'project');
  const config = join(s.paths.root, 'cache', 'agy-fast', 'config.json');
  const hook = join(s.paths.root, 'config', 'plugins', 'agy-fast', 'dist', 'session-start.mjs');
  const rules = join(workspace, 'GEMINI.md');
  const exclude = join(workspace, '.git', 'info', 'exclude');
  mkdirSync(workspace);
  const env = { PATH: process.env.PATH, HOME: s.home, USERPROFILE: s.home, AGY_FAST_AUTO_UPDATE: 'off' };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  execFileSync('git', ['init', '-q'], { cwd: workspace, env });
  writeFileSync(join(workspace, 'README.md'), '# example');
  const originalExclude = existsSync(exclude) ? readFileSync(exclude, 'utf8') : null;
  const start = () => {
    const output = execFileSync(process.execPath, [hook], {
      cwd: workspace, env, input: JSON.stringify({ cwd: workspace }), encoding: 'utf8', timeout: 10000
    });
    assert.match(output, /agy-fast startup snapshot/);
  };
  syncBundledAgyFast({ home: s.home, runCli: false });
  for (const value of [null, '{broken', '{"swarmRules":null}', JSON.stringify({ padding: 'x'.repeat(65537) })]) {
    if (value === null) rmSync(config);
    else writeFileSync(config, value);
    start();
    assert.equal(existsSync(rules), false);
    assert.equal(existsSync(exclude) ? readFileSync(exclude, 'utf8') : null, originalExclude);
  }
  atomicJson(config, { swarmRules: true });
  start();
  assert.match(readFileSync(rules, 'utf8'), /agy-fast:swarm-cli:start/);
});
