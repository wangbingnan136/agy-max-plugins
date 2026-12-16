import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CORE_API_VERSION } from '@agy-max/core-src/packages/core/catalog.mjs';
import { PUBLIC_CORE_MODULES } from '@agy-max/core-src/packages/core/plugin-resolver.mjs';
import { DEFAULT_SETTINGS } from '@agy-max/core-src/lib/settings.mjs';

const PLUGINS_DIR = fileURLToPath(new URL('../plugins/', import.meta.url));
const PUBLIC = new Set(PUBLIC_CORE_MODULES);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      if (name === 'tests') continue;
      walk(path, out);
    } else if (/\.(?:mjs|js)$/.test(name) && !name.endsWith('.test.mjs')) {
      out.push(path);
    }
  }
  return out;
}

// Only the leading ESM import block and `import(\`@agy-max/core/...\`)` templates count: client scripts are
// minified bundles whose string contents can contain anything that looks like an import.
function importSpecifiers(source) {
  const specs = [];
  const lines = source.split('\n');
  let inImport = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inImport && /^(?:import|export)\b/.test(trimmed)) inImport = true;
    else if (!inImport) {
      if (trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('/*') && !trimmed.startsWith('*')) break;
      continue;
    }
    for (const match of line.matchAll(/\bfrom\s*(['"])([^'"]+)\1|\bimport\s*(['"])([^'"]+)\3/g)) specs.push(match[2] || match[4]);
    if (/;\s*$/.test(line)) inImport = false;
  }
  for (const match of source.matchAll(/import\s*\(\s*`([^`]+)`\s*\)/g)) specs.push(match[1]);
  return specs;
}

// Every plugin describes itself; the core keeps no list of plugins. These are the rules of the README "Plugin standard".
const PLUGIN_ROOTS = [PLUGINS_DIR, fileURLToPath(new URL('../examples/', import.meta.url))];
const pluginDirs = () => PLUGIN_ROOTS.flatMap(base => (existsSync(base) ? readdirSync(base) : [])
  .map(name => join(base, name))
  .filter(dir => existsSync(join(dir, 'module.json'))));
const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

test('each plugin module.json describes the plugin completely and owns its settings', async () => {
  const seenKeys = new Map();
  const dirs = pluginDirs();
  assert.ok(dirs.length >= 11, 'all plugins and the example are checked');
  for (const dir of dirs) {
    const manifest = JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8'));
    const id = manifest.id;
    assert.match(id, ID_RE, `${dir}: id`);
    assert.equal(dir.split(/[\\/]/).pop(), id, `${id}: folder name equals id`);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.coreApi, CORE_API_VERSION, `${id}: built for the current plugin API`);
    assert.equal(typeof manifest.displayName?.['zh-CN'], 'string', `${id}: displayName.zh-CN`);
    assert.equal(typeof manifest.displayName?.en, 'string', `${id}: displayName.en`);
    assert.equal(typeof manifest.description?.en, 'string', `${id}: description.en`);
    assert.ok(['core-pack', 'optional-pack'].includes(manifest.category), `${id}: category`);
    assert.equal(typeof manifest.defaultInstalled, 'boolean', `${id}: defaultInstalled`);
    assert.ok(Number.isFinite(manifest.order), `${id}: order`);
    for (const name of [...(manifest.clientScripts || []), ...(manifest.clientHelpers || []), ...(manifest.inlineModuleScripts || [])]) {
      assert.ok(existsSync(join(dir, name)), `${id}: ${name} exists`);
    }
    for (const rule of manifest.rules || []) assert.ok(existsSync(join(dir, rule.file || rule)), `${id}: rule ${rule.file || rule}`);
    for (const spec of Object.values(manifest.agentHooks || {})) {
      for (const list of Object.values(spec.events || {})) for (const hook of list) assert.ok(existsSync(join(dir, hook.script)), `${id}: hook ${hook.script}`);
    }
    const keys = manifest.settingsKeys || [];
    if (!keys.length) { assert.equal(manifest.settingsSchema, undefined, `${id}: a settings schema without keys`); continue; }
    const settings = await import(pathToFileURL(join(dir, manifest.settingsSchema)).href);
    const schema = settings.PLUGIN_SETTINGS;
    assert.ok(schema?.defaults, `${id}: settings.mjs exports PLUGIN_SETTINGS`);
    assert.deepEqual(Object.keys(schema.defaults).sort(), [...keys].sort(), `${id}: module.json settingsKeys equal PLUGIN_SETTINGS.defaults`);
    for (const [key, value] of Object.entries(schema.defaults)) {
      assert.equal(Object.hasOwn(DEFAULT_SETTINGS, key), false, `${id}.${key} collides with a core setting`);
      assert.equal(seenKeys.has(key), false, `${id}.${key} is also defined by ${seenKeys.get(key)}`);
      seenKeys.set(key, id);
      assert.equal(schema.validate(key, value), true, `${id}.${key} default passes its own validation`);
    }
    for (const key of schema.portable || []) assert.ok(keys.includes(key), `${id}: portable key ${key} is its own`);
  }
});

test('runtime plugin files import only @agy-max/core public files and their own relative files', () => {
  for (const pluginDir of pluginDirs()) {
    for (const file of walk(pluginDir)) {
      const source = readFileSync(file, 'utf8');
      for (const spec of importSpecifiers(source)) {
        const where = `${relative(dirname(pluginDir), file)} imports ${spec}`;
        if (spec.startsWith('@agy-max/core-src/')) assert.fail(`${where}: tests-only core-src prefix in runtime code`);
        if (spec.startsWith('@agy-max/core/')) {
          const name = spec.slice('@agy-max/core/'.length);
          // Services build `import(\`@agy-max/core/${name}\`)`; the names come from their destructuring lists.
          if (name.includes('${')) continue;
          assert.ok(PUBLIC.has(name), `${where}: not a public core module`);
          continue;
        }
        if (spec.startsWith('.')) {
          const target = resolve(dirname(file), spec);
          const rel = relative(pluginDir, target);
          assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), `${where}: resolves outside the plugin`);
          continue;
        }
        assert.ok(spec.startsWith('node:'), `${where}: unexpected bare import`);
      }
    }
  }
});

test('every plugin file is tracked by git, so a clean checkout builds the same packages', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const ignored = spawnSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'plugins'], { cwd: root, encoding: 'utf8' });
  assert.equal(ignored.status, 0, ignored.stderr);
  assert.deepEqual(ignored.stdout.split('\n').filter(Boolean), []);
  // The managed agy-fast must ship the programs its MCP config starts.
  const vendor = join(root, 'plugins', 'agy-fast', 'vendor', 'agy-fast');
  const mcp = readFileSync(join(vendor, 'mcp_config.json'), 'utf8');
  const referenced = [...mcp.matchAll(/\$\{PLUGIN_ROOT\}\/([^"\s]+)/g)].map(m => m[1]);
  assert.ok(referenced.length > 0);
  for (const rel of referenced) assert.ok(existsSync(join(vendor, rel)), `agy-fast is missing ${rel}`);
});

test('the README lists exactly the core files plugins may import, so the standard never drifts from the core', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const section = readme.slice(readme.indexOf('<!-- public-core-modules:start -->'), readme.indexOf('<!-- public-core-modules:end -->'));
  const table = section.slice(0, section.indexOf('窗口辅助文件'));
  const listed = [...table.matchAll(/`([a-z0-9-]+\.mjs)`/g)].map(m => m[1]).sort();
  assert.deepEqual(listed, [...PUBLIC].sort());
});

test('plugins changed since the latest release have a higher version', t => {
  const git = (...args) => spawnSync('git', args, { cwd: dirname(PLUGINS_DIR), encoding: 'utf8' });
  const base = git('describe', '--tags', '--abbrev=0', '--match', 'plugins-*', 'HEAD').stdout?.trim();
  if (!base) return t.skip('No release tag in this checkout');
  const changed = git('diff', '--name-only', base, '--', 'plugins');
  const added = git('ls-files', '--others', '--exclude-standard', '--', 'plugins');
  assert.equal(changed.status, 0, changed.stderr);
  assert.equal(added.status, 0, added.stderr);
  const files = (changed.stdout + added.stdout).split('\n').filter(file => file && !file.endsWith('.test.mjs') && !/^plugins\/[^/]+\/tests\//.test(file));
  const ids = new Set(files.map(file => file.split('/')[1]));
  for (const id of ids) {
    const path = join(PLUGINS_DIR, id, 'module.json');
    if (!existsSync(path)) continue;
    const old = git('show', base + ':plugins/' + id + '/module.json');
    if (old.status !== 0) continue; // New plugin.
    const prior = JSON.parse(old.stdout).version;
    const next = JSON.parse(readFileSync(path, 'utf8')).version;
    const current = next.split('.').map(Number);
    const previous = prior.split('.').map(Number);
    const index = current.findIndex((n, i) => n !== previous[i]);
    assert.ok(index >= 0 && current[index] > previous[index], id + ' must advance past ' + prior + ' from ' + base);
  }
});
