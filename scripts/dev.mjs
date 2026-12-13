// Develop a plugin against the Max installed on this machine, without packaging or signing it:
//   npm run dev -- mount plugins/<id>     load the plugin from this folder
//   npm run dev -- unmount <id>           go back to the installed copy
//   npm run dev -- list                   where each plugin loads from
// AGY_MAX_INSTALLED_DIR points at another installed core (default ~/.gemini/config/plugins/agy-max).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const installed = process.env.AGY_MAX_INSTALLED_DIR || join(homedir(), '.gemini', 'config', 'plugins', 'agy-max');
const script = join(installed, 'scripts', 'plugin-dev.mjs');
if (!existsSync(script)) {
  console.error(`No Max with plugin API 4 found at ${installed} (scripts/plugin-dev.mjs is missing). Install or update Antigravity Max first.`);
  process.exit(1);
}
const args = process.argv.slice(2).map((arg, i) => (i === 1 && process.argv[2] === 'mount' ? resolve(arg) : arg));
process.exit(spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' }).status ?? 1);
