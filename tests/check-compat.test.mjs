import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../scripts/check-compat.mjs', import.meta.url));

function run(args, coreDir, extraEnv = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, AGY_MAX_CORE_DIR: coreDir, ...extraEnv },
    encoding: 'utf8'
  });
}

test('check:compat diagnoses an old core without scripts/check-compat.mjs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-old-core-'));
  try {
    const result = run(['--bundle', 'fixture.js'], dir);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /缺少 scripts\/check-compat\.mjs/);
    assert.match(result.stderr, /v1\.6\.7 未提供/);
    assert.match(result.stderr, new RegExp(basename(dir)));
    assert.equal(result.stdout, '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('check:compat forwards arguments, JSON output, and exit status to the core probe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-new-core-'));
  try {
    const scripts = join(dir, 'scripts');
    mkdirSync(scripts, { recursive: true });
    writeFileSync(join(scripts, 'check-compat.mjs'), [
      "import { writeFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      "if (process.env.CHECK_COMPAT_ARGS) writeFileSync(process.env.CHECK_COMPAT_ARGS, JSON.stringify(args));",
      "console.log(JSON.stringify({ ok: true, args }));",
      "process.exit(args.includes('--fail') ? 7 : 0);"
    ].join('\n'));
    const argsFile = join(dir, 'args.json');

    const ok = run(['--bundle', 'fixture/main.js', '--json'], dir, { CHECK_COMPAT_ARGS: argsFile });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(JSON.parse(ok.stdout), { ok: true, args: ['--bundle', 'fixture/main.js', '--json'] });
    assert.deepEqual(JSON.parse(readFileSync(argsFile, 'utf8')), ['--bundle', 'fixture/main.js', '--json']);

    const failed = run(['--bundle', 'fixture/main.js', '--fail'], dir);
    assert.equal(failed.status, 7);
    assert.match(failed.stderr, /检查范围/);
    assert.match(failed.stderr, /DOM 选择器/);
    assert.match(failed.stderr, /不会验证/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
