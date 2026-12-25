import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGINS_DIR = join(REPO_ROOT, 'plugins');
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const MAX_FILES = 200;
const MAX_UNPACKED_BYTES = 12 * 1024 * 1024;
// What the plugin center shows before a plugin is installed comes from its own module.json.
const catalogFields = manifest => ({
  displayName: manifest.displayName,
  description: manifest.description,
  category: manifest.category,
  order: manifest.order,
  defaultInstalled: manifest.defaultInstalled === true,
  recommended: manifest.defaultInstalled === true,
  settingsKeys: Array.isArray(manifest.settingsKeys) ? manifest.settingsKeys : [],
  dataFiles: Array.isArray(manifest.dataFiles) ? manifest.dataFiles : []
});

function parseArgs(argv) {
  let outDir = 'dist';
  let tag = '';
  const carry = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tag') tag = argv[++i] || '';
    else if (argv[i] === '--carry') carry.push(resolve(process.cwd(), argv[++i] || ''));
    else if (!argv[i].startsWith('--')) outDir = argv[i];
  }
  return { outDir: resolve(process.cwd(), outDir), carry, tag: tag || `plugins-${new Date().toISOString().slice(0, 10).replaceAll('-', '.')}` };
}

// Mirrors packages/core/module-bundle.mjs safeModuleRelPath so a bundle accepted here is accepted by the core.
function safeModuleRelPath(name) {
  return typeof name === 'string'
    && name.length > 0
    && name.length < 200
    && !name.includes('\\')
    && !name.includes(':')
    && name.split('/').every(part =>
      part
      && part !== '.'
      && part !== '..'
      && !/[ .]$/.test(part)
      && !/[\x00-\x1f<>"|?*]/.test(part)
      && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    );
}

const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex');

function collectFiles(pluginDir) {
  const files = [];
  const seen = new Set();
  let totalBytes = 0;
  const visit = dir => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const st = lstatSync(path);
      if (st.isSymbolicLink()) throw new Error(`Plugin files cannot be symlinks: ${path}`);
      if (st.isDirectory()) { visit(path); continue; }
      if (!st.isFile()) continue;
      const rel = path.slice(pluginDir.length + 1).replaceAll('\\', '/');
      if (rel.endsWith('.test.mjs') || rel.startsWith('tests/')) continue;
      if (seen.has(rel.toLowerCase())) throw new Error(`Duplicate plugin path: ${rel}`);
      if (!safeModuleRelPath(rel)) throw new Error(`Unsafe plugin file path: ${rel}`);
      seen.add(rel.toLowerCase());
      const bytes = readFileSync(path);
      totalBytes += bytes.length;
      files.push({ path: rel, sha256: sha256Hex(bytes), size: bytes.length, data: bytes.toString('base64') });
    }
  };
  visit(pluginDir);
  if (!files.length || files.length > MAX_FILES) throw new Error(`Plugin ${pluginDir} must contain 1-${MAX_FILES} files`);
  if (totalBytes > MAX_UNPACKED_BYTES) throw new Error(`Plugin ${pluginDir} exceeds ${MAX_UNPACKED_BYTES} bytes`);
  if (!seen.has('module.json')) throw new Error(`Plugin ${pluginDir} is missing module.json`);
  return { files: files.sort((a, b) => a.path.localeCompare(b.path, 'en')), totalBytes };
}

// The core signs files in plain code-unit order, which is not the same as localeCompare.
const signingPayload = bundle => {
  const files = [...bundle.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return Buffer.from(`agy-max-module-v1\n${bundle.id}\n${bundle.version}\n${files.map(f => `${f.path}\t${f.sha256}\n`).join('')}`, 'utf8');
};

const gzipJson = value => {
  const gz = gzipSync(JSON.stringify(value), { level: 9 });
  gz[9] = 255;
  return gz;
};

function loadSigningKey() {
  const keyPath = process.env.AGY_PLUGINS_SIGNING_KEY || join(homedir(), '.config', 'agy-max-plugins', 'signing-key.pem');
  if (!existsSync(keyPath)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
    writeFileSync(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
    chmodSync(keyPath, 0o600);
    console.error(`[agy-max-plugins] generated a new signing key at ${keyPath}`);
  }
  const privateKey = createPrivateKey(readFileSync(keyPath, 'utf8'));
  const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  return { privateKey, keyId: sha256Hex(spki).slice(0, 16) };
}

const signBytes = (privateKey, keyId, payload) => ({
  alg: 'ed25519',
  keyId,
  value: sign(null, payload, privateKey).toString('base64')
});

function pluginIds() {
  return readdirSync(PLUGINS_DIR).filter(name => {
    const st = statSync(join(PLUGINS_DIR, name), { throwIfNoEntry: false });
    return st?.isDirectory() && existsSync(join(PLUGINS_DIR, name, 'module.json'));
  }).sort();
}

function main() {
  const { outDir, tag, carry } = parseArgs(process.argv.slice(2));
  const { privateKey, keyId } = loadSigningKey();
  mkdirSync(outDir, { recursive: true });

  const assets = [];
  const catalogPlugins = [];
  for (const id of pluginIds()) {
    const pluginDir = join(PLUGINS_DIR, id);
    const manifest = JSON.parse(readFileSync(join(pluginDir, 'module.json'), 'utf8'));
    if (manifest.id !== id) throw new Error(`module.json id mismatch in ${pluginDir}`);
    if (!VERSION_RE.test(manifest.version || '')) throw new Error(`Invalid version for ${id}: ${manifest.version}`);
    const { files } = collectFiles(pluginDir);
    // Older API-4 cores cannot install a split plugin during update. Keep a
    // signed, shutdown-only adapter for their existing runtimes, built from
    // the same sources. No extra sidecar, credentials, or runtime dependency.
    if (id === 'ssh-remote') {
      const runtime = collectFiles(join(PLUGINS_DIR, 'colab')).files
        .filter(file => file.path.endsWith('.mjs') && !['service.mjs', 'settings.mjs', 'colab-diagnose.mjs'].includes(file.path));
      files.push(...runtime.map(file => ({ ...file, path: 'legacy-colab/' + file.path })));
      files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
      if (files.length > MAX_FILES || files.reduce((n, f) => n + f.size, 0) > MAX_UNPACKED_BYTES) throw Error('SSH compatibility bundle is too large');
    }
    const bundle = { format: 1, kind: 'agy-max-module', id, version: manifest.version, files };
    bundle.signature = signBytes(privateKey, keyId, signingPayload(bundle));
    const bundleBytes = gzipJson(bundle);
    const asset = `agy-plugin-${id}-v${manifest.version}.bundle.gz`;
    writeFileSync(join(outDir, asset), bundleBytes);
    assets.push({ asset, bytes: bundleBytes });
    catalogPlugins.push({
      id,
      version: manifest.version,
      coreApi: manifest.coreApi,
      asset,
      sha256: sha256Hex(bundleBytes),
      bytes: bundleBytes.length,
      ...catalogFields(manifest)
    });
  }

  // --carry keeps an already released build listed next to the new one, e.g. the build older cores still need.
  for (const file of carry) {
    const bytes = readFileSync(file);
    const bundle = JSON.parse(gunzipSync(bytes).toString('utf8'));
    const manifestFile = bundle?.kind === 'agy-max-module' ? bundle.files?.find(f => f.path === 'module.json') : null;
    const manifest = manifestFile ? JSON.parse(Buffer.from(manifestFile.data, 'base64').toString('utf8')) : null;
    if (!manifest || manifest.id !== bundle.id || manifest.version !== bundle.version) throw new Error(`--carry ${file}: not a plugin package`);
    const signed = bundle.signature?.keyId === keyId
      && verify(null, signingPayload(bundle), createPublicKey(privateKey), Buffer.from(bundle.signature.value || '', 'base64'));
    if (!signed) throw new Error(`--carry ${file}: not signed with the current release key`);
    const asset = `agy-plugin-${bundle.id}-v${bundle.version}.bundle.gz`;
    if (assets.some(a => a.asset === asset)) throw new Error(`--carry ${file}: ${asset} is already built from source`);
    writeFileSync(join(outDir, asset), bytes);
    assets.push({ asset, bytes });
    catalogPlugins.push({ id: bundle.id, version: bundle.version, coreApi: manifest.coreApi, asset, sha256: sha256Hex(bytes), bytes: bytes.length, ...catalogFields(manifest) });
  }

  const catalog = { format: 1, kind: 'agy-max-plugin-catalog', tag, publishedAt: new Date().toISOString(), plugins: catalogPlugins };
  const catalogText = JSON.stringify(catalog, null, 2) + '\n';
  const catalogBytes = Buffer.from(catalogText, 'utf8');
  const signature = signBytes(privateKey, keyId, catalogBytes);
  writeFileSync(join(outDir, 'catalog.json'), catalogBytes);
  writeFileSync(join(outDir, 'catalog.json.sig'), JSON.stringify(signature));

  const bundles = {};
  for (const { asset, bytes } of assets) bundles[asset] = bytes.toString('base64');
  const collectionBytes = gzipJson({ format: 1, kind: 'agy-max-plugin-collection', catalog: catalogText, signature, bundles });
  const collection = `agy-max-plugins-offline-${tag}.collection.gz`;
  writeFileSync(join(outDir, collection), collectionBytes);

  const rows = assets.map(({ asset, bytes }) => `${asset}\t${bytes.length}`);
  const compatRulesSrc = join(REPO_ROOT, 'compat-rules.json');
  if (existsSync(compatRulesSrc)) {
    const compatBytes = readFileSync(compatRulesSrc);
    const parsedCompat = JSON.parse(compatBytes.toString('utf8'));
    if (parsedCompat?.format !== 1 || parsedCompat?.kind !== 'agy-max-compat-rules' || !parsedCompat?.version) {
      throw new Error('Invalid compat-rules.json format');
    }
    const compatSig = signBytes(privateKey, keyId, compatBytes);
    writeFileSync(join(outDir, 'compat-rules.json'), compatBytes);
    writeFileSync(join(outDir, 'compat-rules.json.sig'), JSON.stringify(compatSig));
    rows.push(`compat-rules.json\t${compatBytes.length}`, `compat-rules.json.sig\t${Buffer.byteLength(JSON.stringify(compatSig))}`);
  }
  rows.push(`catalog.json\t${catalogBytes.length}`, `catalog.json.sig\t${Buffer.byteLength(JSON.stringify(signature))}`, `${collection}\t${collectionBytes.length}`);
  console.log(`[agy-max-plugins] tag ${tag}, key ${keyId}, output ${outDir}`);
  console.log(rows.join('\n'));
}

main();
