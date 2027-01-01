import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHookBus } from '@agy-max/core-src/packages/core/hook-bus.mjs';
import { CORE_DIR } from '../scripts/core-path.mjs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { assertSignedBundle, bundleSigningPayload, parseSignedCatalog, verifySignature } from '@agy-max/core-src/packages/core/plugin-trust.mjs';
import { createModuleRegistry } from '@agy-max/core-src/packages/core/module-registry.mjs';
import { decodeModuleBundle } from '@agy-max/core-src/packages/core/module-bundle.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILD_SCRIPT = fileURLToPath(new URL('../scripts/build.mjs', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('build signs bundles the core installs offline and purges only on request', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-plugins-build-'));
  try {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'der', type: 'spki' }
    });
    const keyPath = join(dir, 'signing-key.pem');
    writeFileSync(keyPath, privateKey, { mode: 0o600 });
    const keyId = sha256(publicKey).slice(0, 16);
    const keys = { [keyId]: publicKey.toString('base64') };

    const outDir = join(dir, 'dist');
    const tag = 'plugins-test';
    const result = spawnSync(process.execPath, [BUILD_SCRIPT, outDir, '--tag', tag], {
      cwd: REPO_ROOT,
      env: { ...process.env, AGY_PLUGINS_SIGNING_KEY: keyPath },
      encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);

    const catalogBytes = readFileSync(join(outDir, 'catalog.json'));
    const catalog = parseSignedCatalog(catalogBytes, readFileSync(join(outDir, 'catalog.json.sig'), 'utf8'), keys);
    assert.equal(catalog.tag, tag);
    const compatBytes = readFileSync(join(outDir, 'compat-rules.json'));
    const compatSig = JSON.parse(readFileSync(join(outDir, 'compat-rules.json.sig'), 'utf8'));
    assert.equal(verifySignature(compatBytes, compatSig, keys), true);
    const compatRules = JSON.parse(compatBytes.toString('utf8'));
    assert.equal(compatRules.kind, 'agy-max-compat-rules');
    assert.ok(compatRules.version);
    assert.deepEqual(compatBytes, readFileSync(join(REPO_ROOT, 'compat-rules.json')));
    for (const key of [
      'composerTrigger',
      'conversationView',
      'agentResponse',
      'responseToolbar',
      'userInputStep',
      'settingsSidebar',
      'agentInputBox',
      'subagentConversation',
      'conversationNavigator'
    ]) {
      assert.ok(Array.isArray(compatRules.selectors[key]) && compatRules.selectors[key].length > 0, key);
    }
    assert.ok(compatRules.selectors.agentInputBox.includes('[data-testid="agent-input-box"]'));
    assert.ok(compatRules.selectors.subagentConversation.includes('[data-testid="subagent-tab-conversation"]'));
    assert.ok(compatRules.selectors.conversationNavigator.includes('[data-testid="conversation-navigator"]'));
    assert.equal(catalog.plugins.length, readdirSync(join(REPO_ROOT, 'plugins')).length);
    assert.equal(catalogBytes.includes(Buffer.from(tag)), true);

    for (const entry of catalog.plugins) {
      const bytes = readFileSync(join(outDir, entry.asset));
      assert.equal(sha256(bytes), entry.sha256, `${entry.asset} sha256`);
      assert.equal(bytes.length, entry.bytes, `${entry.asset} size`);
      assert.equal(bytes[9], 255, `${entry.asset} gzip OS byte`);
      const bundle = assertSignedBundle(decodeModuleBundle(bytes, { expectedId: entry.id, expectedVersion: entry.version }), keys);
      assert.deepEqual([...bundle.files].map(f => f.path), [...bundle.files].map(f => f.path).sort((a, b) => a.localeCompare(b, 'en')));
      assert.equal(bundle.files.some(f => f.path.endsWith('.test.mjs') || f.path.startsWith('tests/')), false);
    }
    assert.equal(catalog.plugins.filter(p => p.recommended).map(p => p.id).sort().join(','), 'chat-flow,i18n,memory-guard,telemetry,workspace-nav');

    const collectionName = `agy-max-plugins-offline-${tag}.collection.gz`;
    const collectionBytes = readFileSync(join(outDir, collectionName));
    assert.equal(collectionBytes[9], 255);
    const collection = JSON.parse(gunzipSync(collectionBytes).toString('utf8'));
    assert.equal(collection.format, 1);
    assert.equal(collection.kind, 'agy-max-plugin-collection');
    assert.equal(collection.catalog, catalogBytes.toString('utf8'));
    assert.deepEqual(collection.signature, JSON.parse(readFileSync(join(outDir, 'catalog.json.sig'), 'utf8')));
    for (const entry of catalog.plugins) {
      assert.deepEqual(Buffer.from(collection.bundles[entry.asset], 'base64'), readFileSync(join(outDir, entry.asset)));
    }

    const dataDir = join(dir, 'data');
    const registry = createModuleRegistry({ home: dir, dataDir, trustedKeys: keys, fetcher: null });
    // ssh-remote and colab are completely decoupled: ssh-remote never registers colab.* RPCs, while colab owns colab.*.
    const home = join(dir, 'decoupled');
    const decoupledData = join(home, 'data');
    mkdirSync(decoupledData, { recursive: true });
    writeFileSync(join(decoupledData, 'colab-hosts.json'), JSON.stringify({ hosts: [{ alias: 'test', gpu: 'T4' }] }));
    writeFileSync(join(decoupledData, 'colab-sessions.json'), JSON.stringify({ test: { endpoint: 'fixture' } }));
    const decoupled = createModuleRegistry({ home, dataDir: decoupledData, trustedKeys: keys, fetcher: null });
    const bus = createHookBus(), services = new Map();
    const ctx = {
      home, dataDir: decoupledData, platform: 'darwin', pluginRoot: CORE_DIR, coreLibDir: join(CORE_DIR, 'lib'),
      userDataDir: home, settings: { get: () => ({}) }, vault: {}, hubWindows: { list: () => [] },
      use: name => services.get(name), provide: (name, api) => services.set(name, api)
    };
    try {
      const sshEntry = catalog.plugins.find(item => item.id === 'ssh-remote');
      await decoupled.importOffline(readFileSync(join(outDir, sshEntry.asset)));
      const sshService = await import(pathToFileURL(join(decoupled.moduleDir('ssh-remote'), 'service.mjs')).href);
      await sshService.registerModule(bus.scope('ssh-remote'), ctx);
      assert.equal(bus.canHandleRpc('colab.list'), false, 'ssh-remote no longer handles colab.* RPCs');
      assert.equal(bus.canHandleRpc('colab.stop'), false, 'ssh-remote no longer bundles legacy-colab');

      const colabEntry = catalog.plugins.find(item => item.id === 'colab');
      await decoupled.importOffline(readFileSync(join(outDir, colabEntry.asset)));
      const colabService = await import(pathToFileURL(join(decoupled.moduleDir('colab'), 'service.mjs')).href);
      await colabService.registerModule(bus.scope('colab'), ctx);
      const result = await bus.dispatchRpc('colab.list', { method: 'colab.list' }, { sshKind: 'local' });
      assert.equal(result.moduleId, 'colab');
      assert.equal(result.reply.hosts[0].running, true);
      assert.equal(result.reply.hosts[0].localPort, 24101);
      assert.equal(bus.canHandleRpc('colab.start'), true);
      assert.equal(bus.canHandleRpc('colab.stop'), true);
    } finally { await bus.clear(); }

    const owned = {
      'chat-flow': ['pasted-text/conv-test/original.txt'],
      'workspace-nav': ['client-version.json', 'index-snapshots/test/conversation_summaries.db'],
      'memory-guard': ['memory-guard-ls-restart.txt'],
      telemetry: ['quota-prior-caps.json', 'remote-quota/test/quota-samples.json', 'safety-usage.json', 'usage-events-index-v2.json.gz', 'response-models-index-v1.json.gz', 'response-models-index-v1-cli.json.gz']
    };
    const imported = await registry.importOffline(collectionBytes, { install: catalog.plugins.map(p => p.id) });
    assert.deepEqual(imported.failed, []);
    assert.equal(imported.installed.length, catalog.plugins.length);
    for (const [id, names] of Object.entries(owned)) {
      const files = names.map(name => join(dataDir, name));
      for (const file of files) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, 'example');
      }
      await registry.uninstallModule(id);
      for (const file of files) assert.equal(readFileSync(file, 'utf8'), 'example');
      await registry.installModule(id);
      const result = await registry.uninstallModule(id, { purgeData: true });
      assert.equal(result.purged, true);
      for (const file of files) assert.equal(existsSync(file), false, file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--carry lists an already released build next to the new one, and refuses packages signed with another key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-plugins-carry-'));
  try {
    const keyPair = () => generateKeyPairSync('ed25519', { privateKeyEncoding: { format: 'pem', type: 'pkcs8' }, publicKeyEncoding: { format: 'der', type: 'spki' } });
    const { privateKey, publicKey } = keyPair();
    const keyPath = join(dir, 'signing-key.pem');
    writeFileSync(keyPath, privateKey, { mode: 0o600 });
    const keyId = sha256(publicKey).slice(0, 16);
    const keys = { [keyId]: publicKey.toString('base64') };
    const build = (out, extra = []) => spawnSync(process.execPath, [BUILD_SCRIPT, out, '--tag', 'plugins-carry', ...extra], {
      cwd: REPO_ROOT, env: { ...process.env, AGY_PLUGINS_SIGNING_KEY: keyPath }, encoding: 'utf8'
    });
    assert.equal(build(join(dir, 'first')).status, 0);
    const current = JSON.parse(readFileSync(join(REPO_ROOT, 'plugins', 'telemetry', 'module.json'), 'utf8'));
    const builtTelemetry = JSON.parse(gunzipSync(readFileSync(join(dir, 'first', `agy-plugin-telemetry-v${current.version}.bundle.gz`))).toString('utf8'));
    // Stand-in for the build an older core still needs: same plugin, older version and API, signed with the same key.
    const older = (signKey, sigKeyId) => {
      const bundle = structuredClone(builtTelemetry);
      const mj = bundle.files.find(f => f.path === 'module.json');
      const bytes = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(mj.data, 'base64').toString('utf8')), version: '2.0.1', coreApi: 2 }));
      Object.assign(mj, { data: bytes.toString('base64'), sha256: sha256(bytes), size: bytes.length });
      bundle.version = '2.0.1';
      bundle.signature = { alg: 'ed25519', keyId: sigKeyId, value: sign(null, bundleSigningPayload(bundle), signKey).toString('base64') };
      const file = join(dir, `old-${sigKeyId}.bundle.gz`);
      writeFileSync(file, gzipSync(JSON.stringify(bundle)));
      return file;
    };
    const out = join(dir, 'second');
    const result = build(out, ['--carry', older(privateKey, keyId)]);
    assert.equal(result.status, 0, result.stderr);
    const catalog = parseSignedCatalog(readFileSync(join(out, 'catalog.json')), readFileSync(join(out, 'catalog.json.sig'), 'utf8'), keys);
    const telemetry = catalog.plugins.filter(p => p.id === 'telemetry').map(p => [p.version, p.coreApi]);
    assert.deepEqual(telemetry, [[current.version, current.coreApi], ['2.0.1', 2]]);
    const carried = readFileSync(join(out, 'agy-plugin-telemetry-v2.0.1.bundle.gz'));
    assert.equal(sha256(carried), catalog.plugins.find(p => p.id === 'telemetry' && p.version === '2.0.1').sha256);
    assertSignedBundle(decodeModuleBundle(carried), keys);
    const collection = JSON.parse(gunzipSync(readFileSync(join(out, 'agy-max-plugins-offline-plugins-carry.collection.gz'))).toString('utf8'));
    assert.ok(collection.bundles['agy-plugin-telemetry-v2.0.1.bundle.gz']);

    const stranger = keyPair();
    const rejected = build(join(dir, 'third'), ['--carry', older(stranger.privateKey, 'stranger0000000')]);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /not signed with the current release key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
