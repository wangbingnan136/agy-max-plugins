import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function markSshConfig(content) {
  return content + '# agy-max sha256 ' + createHash('sha256').update(content).digest('hex') + '\n';
}

// Antigravity Max's own key, created on first use and shared by SSH servers and Colab runtimes.
export async function ensureMaxKey({
  home = homedir(),
  platform = process.platform,
  execute = execFileAsync,
  keygen = platform === 'win32' ? 'ssh-keygen.exe' : 'ssh-keygen'
} = {}) {
  const keyPath = join(home, '.ssh', 'agy-max_ed25519');
  if (!existsSync(keyPath)) {
    mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 });
    await execute(keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'antigravity-max', '-f', keyPath], { windowsHide: true });
  }
  const publicKey = readFileSync(`${keyPath}.pub`, 'utf8').trim();
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+ [\w.@-]+$/.test(publicKey)) throw Error('密钥文件异常');
  return { keyPath, publicKey };
}
