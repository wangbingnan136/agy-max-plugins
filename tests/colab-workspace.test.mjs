import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COLAB_WORKSPACE_PREP } from '../plugins/colab/colab-workspace.mjs';

test('workspace links ~/workspace cleanly to Drive without touching .bashrc, venv, or ~/.gemini/antigravity/brain', { skip: process.platform === 'win32' }, () => {
  const base = mkdtempSync(join(tmpdir(), 'agy-workspace-'));
  const root = join(base, 'drive', '实验 一');
  const home = join(base, 'home');
  const script = join(base, 'prepare.sh');
  const env = { ...process.env, HOME: home };
  const run = () => execFileSync('sh', [script, root], { env, encoding: 'utf8', stdio: 'pipe' });
  try {
    mkdirSync(home);
    writeFileSync(join(home, '.bashrc'), '# untouched user bashrc\n');
    writeFileSync(script, COLAB_WORKSPACE_PREP);

    assert.match(run(), /AGY_WORKSPACE_READY/);
    assert.equal(readlinkSync(join(home, 'workspace')), root);
    assert.equal(readFileSync(join(home, '.bashrc'), 'utf8'), '# untouched user bashrc\n', '.bashrc is never modified');
    assert.equal(existsSync(join(home, '.gemini')), false, 'no Antigravity-specific brain symlink');

    // Re-running is idempotent and preserves Drive files across runtime replacement.
    writeFileSync(join(root, 'checkpoint.pt'), 'weights');
    assert.match(run(), /AGY_WORKSPACE_READY/);
    assert.equal(readFileSync(join(home, 'workspace', 'checkpoint.pt'), 'utf8'), 'weights');

    // Non-empty local ~/workspace is never overwritten.
    rmSync(join(home, 'workspace'));
    mkdirSync(join(home, 'workspace'));
    writeFileSync(join(home, 'workspace', 'keep.txt'), 'user file');
    const blocked = spawnSync('sh', [script, root], { env, encoding: 'utf8' });
    assert.notEqual(blocked.status, 0);
    assert.equal(readFileSync(join(home, 'workspace', 'keep.txt'), 'utf8'), 'user file');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
