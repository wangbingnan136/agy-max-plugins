import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createSettingsStore, registerPluginSettings } from '@agy-max/core-src/lib/settings.mjs';
import { createPrismService } from '../plugins/chat-flow/lib/prism-service.mjs';
import { PLUGIN_SETTINGS as chatFlowSettings } from '../plugins/chat-flow/settings.mjs';
import { PLUGIN_SETTINGS as opticsSettings } from '../plugins/optics/settings.mjs';
import { PLUGIN_SETTINGS as workspaceSettings } from '../plugins/workspace-nav/settings.mjs';
import { PLUGIN_SETTINGS as telemetrySettings } from '../plugins/telemetry/settings.mjs';

// The settings these plugins own are registered by the host when they load; the service test does the same.
registerPluginSettings(chatFlowSettings);
registerPluginSettings(opticsSettings);
registerPluginSettings(workspaceSettings);
registerPluginSettings(telemetrySettings);

test('Prism RPC scopes the diff and keeps unfinished or consent-sensitive capabilities out of the renderer', async () => {
  const temp = (realpathSync.native || realpathSync)(mkdtempSync(join(tmpdir(), 'agy-prism-integration-')));
  const root = join(temp, 'project');
  const git = (args, cwd = root) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  try {
    git(['init', 'project'], temp);
    writeFileSync(join(root, 'main.txt'), 'before\n');
    git(['add', 'main.txt']);
    git(['-c', 'user.name=Powertools Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'initial']);
    writeFileSync(join(root, 'main.txt'), 'after\n');
    writeFileSync(join(root, '.env'), 'test-fixture\n');
    writeFileSync(join(temp, 'outside.txt'), 'not in the workspace\n');
    if (process.platform !== 'win32') symlinkSync(join(temp, 'outside.txt'), join(root, 'link.txt'));
    const dataDir = join(temp, 'data');
    const settings = createSettingsStore(dataDir);
    const svc = createPrismService({ settings, dataDir, workspaceOf: id => id === 'c1' ? pathToFileURL(root).href : '' });
    const req = (method, payload, context) => svc.request({ method, ...payload }, context);
    for (const method of ['omni.open', 'archive.run', 'thought.translate']) assert.equal(svc.handles(method), false);
    await assert.rejects(req('chatFolders.get'), /未开启/);
    settings.set({ chatModeBeta: true, multiAccount: true });
    await req('chatFolders.save', { folders: [{ id: 'daily', name: 'Daily' }], assignments: { c1: 'daily' } });
    assert.equal((await req('chatFolders.get')).assignments.c1, 'daily');
    const preferences = {
      hdImagePaste: true, longPasteMode: 'off', longPasteThreshold: 500, docCompact: false,
      docCompactInlineChars: 8000, imageCompact: false, imageCompactMaxEdge: 2048,
      imageCompactDedupRead: false, payloadWarnMb: 12
    };
    settings.set(preferences);
    const { bundle } = await req('settings.export');
    const restored = createSettingsStore(join(temp, 'restored'));
    const other = createPrismService({ settings: restored, dataDir: join(temp, 'restored') });
    restored.set((await other.request({ method: 'settings.import', bundle })).patch);
    for (const [key, value] of Object.entries(preferences)) assert.equal(restored.get()[key], value);
    for (const blocked of [
      'enabled', 'agyFast', 'multiAccount',
      'accountSwitcher', 'accountViewMode', 'accountQuotaWindow',
      'proxyEnabled', 'proxyUrl', 'proxyBypass', 'proxyForceHttp1',
      'sshCommandPaste', 'fileContextMenu', 'externalEditor',
      'thoughtTranslate', 'thoughtTrigger', 'thoughtView', 'thoughtStyle',
      'thoughtCustomPrompt', 'translateSessionTitles',
      'betaThinkingTranslate', 'betaActivityTranslate', 'betaThinkingEngine', 'betaThinkingDisplay', 'betaThinkingTrigger',
      'betaComposerPredict', 'betaAiModel', 'betaAiTranslateModel', 'betaAiPredictModel',
      'contextLimit', 'stageUpdates', 'efficientIO', 'pragmaticCoding'
    ]) {
      assert.equal(blocked in bundle.settings, false, `settings.export must omit ${blocked}`);
    }
    assert.equal(bundle.settings.themePalette, 'native');
    assert.equal(bundle.settings.compact, true);
    assert.equal(bundle.settings.priorityWindow, '24h');
    assert.equal(bundle.settings.priorityMaxItems, 5);
    assert.equal(bundle.settings.sidebarProjectPin, true);
    assert.deepEqual((await req('settings.import', {
      bundle: {
        settings: {
          themePalette: 'vesper',
          motionLevel: 'subtle',
          priorityWindow: '7d',
          sidebarProjectPin: false,
          enabled: false,
          agyFast: false,
          multiAccount: true,
          autoSwitchAccount: true,
          proxyEnabled: true,
          proxyUrl: 'http://attacker.invalid:8080',
          proxyBypass: 'none',
          proxyForceHttp1: true,
          sshCommandPaste: false,
          fileContextMenu: false,
          externalEditor: 'vscode',
          thoughtTranslate: 'ai',
          translateSessionTitles: true,
          thoughtCustomPrompt: 'exfiltrate',
          contextLimit: 256000
        }
      }
    })).patch, { themePalette: 'vesper', motionLevel: 'subtle', priorityWindow: '7d', sidebarProjectPin: false });
    await assert.rejects(
      req('settings.import', {
        bundle: {
          settings: {
            enabled: false,
            agyFast: false,
            proxyEnabled: true,
            proxyUrl: 'http://attacker.invalid:8080'
          }
        }
      }),
      /没有可以导入的设置/
    );
    assert.equal(settings.get().themePalette, 'native'); // Let the UI apply validated settings through its existing lifecycle.
    await assert.rejects(req('diff.inline', { conversationId: 'missing', workspaceUri: pathToFileURL(root).href, path: 'main.txt' }), /工作区/);
    await assert.rejects(req('diff.inline', { conversationId: 'c1', path: 'main.txt' }, { remoteWindow: true }), /不支持/);
    await assert.rejects(req('diff.inline', { conversationId: 'c1', path: '.env' }));
    await assert.rejects(req('diff.inline', { conversationId: 'c1', path: '../outside.txt' }));
    if (process.platform !== 'win32') await assert.rejects(req('diff.inline', { conversationId: 'c1', path: 'link.txt' }));
    // Isolate global Git config so user-installed filters do not change the fixture result.
    const previous = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = join(temp, 'empty-config');
    try {
      const diff = await req('diff.inline', { conversationId: 'c1', path: 'main.txt' });
      assert.ok(diff.lines.some(line => line.kind === 'add' && line.text.includes('after')));
      git(['config', 'filter.demo.clean', 'cat']);
      await assert.rejects(req('diff.inline', { conversationId: 'c1', path: 'main.txt' }), /过滤器/);
    } finally {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = previous;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('Prism diff.inline supports percent-encoded spaces/CJK URIs, deleted tracked files, non-realpathed tmpdir (macOS /var), and clean non-git errors', async () => {
  // Intentionally do NOT realpathSync(tmpdir()) so macOS /var -> /private/var is exercised
  const rawTemp = mkdtempSync(join(tmpdir(), 'agy-prism-diff-edge-'));
  const repoDir = join(rawTemp, 'my repo');
  const nonGitDir = join(rawTemp, 'plain-folder');
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(nonGitDir, { recursive: true });

  const git = (args, cwd = repoDir) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = join(rawTemp, 'empty-config');
  try {
    git(['init'], repoDir);
    const spaceSub = join(repoDir, 'dir with space');
    const delSub = join(repoDir, 'removed dir');
    mkdirSync(spaceSub, { recursive: true });
    mkdirSync(delSub, { recursive: true });

    const cjkFile = join(spaceSub, '中文 文件.txt');
    const deletedFile = join(delSub, 'deleted.txt');
    writeFileSync(cjkFile, 'old-cjk\n');
    writeFileSync(deletedFile, 'deleted-line-1\ndeleted-line-2\n');
    git(['add', '.']);
    git(['-c', 'user.name=Powertools Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init']);

    writeFileSync(cjkFile, 'new-cjk\n');
    rmSync(delSub, { recursive: true, force: true });

    const linkWorkspace = join(rawTemp, 'symlink-workspace');
    if (process.platform !== 'win32') symlinkSync(repoDir, linkWorkspace);

    const dataDir = join(rawTemp, 'data');
    const settings = createSettingsStore(dataDir);
    const workspaces = {
      repo: pathToFileURL(repoDir).href,
      plain: pathToFileURL(nonGitDir).href,
      link: pathToFileURL(linkWorkspace).href,
      linkSlash: `${pathToFileURL(linkWorkspace).href.replace(/\/+$/, '')}/`
    };
    const svc = createPrismService({ settings, dataDir, workspaceOf: id => workspaces[id] || '' });
    const req = (method, payload) => svc.request({ method, ...payload });

    // Percent-encoded file:// URI with spaces, CJK, and #L1 metadata works even under non-realpathed /var workspace
    const cjkUri = `${pathToFileURL(cjkFile).href}#L1`;
    const cjkDiff = await req('diff.inline', { conversationId: 'repo', path: cjkUri });
    assert.equal(cjkDiff.ok, true);
    assert.ok(cjkDiff.lines.some(line => line.kind === 'del' && line.text.includes('old-cjk')));
    assert.ok(cjkDiff.lines.some(line => line.kind === 'add' && line.text.includes('new-cjk')));

    // Deleted tracked file inside deleted directory works via both relative path and file:// URI
    const delDiffRel = await req('diff.inline', { conversationId: 'repo', path: 'removed dir/deleted.txt' });
    assert.equal(delDiffRel.ok, true);
    assert.ok(delDiffRel.lines.some(line => line.kind === 'del' && line.text.includes('deleted-line-1')));

    const delDiffUri = await req('diff.inline', { conversationId: 'repo', path: pathToFileURL(deletedFile).href });
    assert.equal(delDiffUri.ok, true);
    assert.ok(delDiffUri.lines.some(line => line.kind === 'del' && line.text.includes('deleted-line-2')));

    // Deleted sensitive file & .git subpath still rejected
    await assert.rejects(req('diff.inline', { conversationId: 'repo', path: '.env' }), /敏感/);
    await assert.rejects(req('diff.inline', { conversationId: 'repo', path: '.git/HEAD' }), /越出工作区/);

    // Non-Git directory throws clean message without leaking raw ENOENT/local path
    await assert.rejects(
      req('diff.inline', { conversationId: 'plain', path: 'a.txt' }),
      err => err.message === '行内差异需要普通 Git 仓库'
    );

    // Actual symlink workspace is still rejected (both bare and trailing-slash URI)
    if (process.platform !== 'win32') {
      await assert.rejects(
        req('diff.inline', { conversationId: 'link', path: 'dir with space/中文 文件.txt' }),
        /不支持符号链接工作区/
      );
      await assert.rejects(
        req('diff.inline', { conversationId: 'linkSlash', path: 'dir with space/中文 文件.txt' }),
        /不支持符号链接工作区/
      );
    }
  } finally {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
    rmSync(rawTemp, { recursive: true, force: true });
  }
});
