import { existsSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { syncBundledAgyFast, cleanupBundledAgyFast } from './lib/agy-fast-bundle.mjs';

const vendorDir = join(import.meta.dirname, 'vendor', 'agy-fast');
const wanted = settings => settings.enabled !== false && settings.agyFast !== false;

// Installs or refreshes the managed agy-fast copy while this plugin is installed and the agyFast switch is on.
// A user's own agy-fast install is detected and left as the user set it up.
export async function registerModule(bus, ctx) {
  const sync = () => {
    try {
      syncBundledAgyFast({ home: ctx.home, enabled: wanted(ctx.settings.get()), vendorDir });
    } catch (error) {
      console.error('[agy-max] agy-fast sync failed', error);
    }
  };
  sync();
  bus.on('settings.changed', 'agy-fast', (value, { patch } = {}) => {
    if (patch && (Object.hasOwn(patch, 'agyFast') || Object.hasOwn(patch, 'enabled'))) sync();
  });
}

// Uninstalling the plugin removes only the managed copy and brings back a parked user install.
export async function uninstallModule(ctx, { skipExternal } = {}) {
  // --skip-agy-fast means leave everything alone, but a full uninstall still deletes data unless told otherwise.
  if (skipExternal) {
    const keep = ['parked-plugins', 'agy-fast-local-rules', 'agy-fast-managed.json', 'agy-fast-recovery'].filter(name => existsSync(join(ctx.dataDir, name)));
    return keep.length ? { keepDataFiles: keep } : {};
  }
  const result = cleanupBundledAgyFast({ home: ctx.home });
  const keepDataFiles = [];
  if (existsSync(join(ctx.dataDir, 'agy-fast-recovery'))) keepDataFiles.push('agy-fast-recovery');
  const warn = async message => {
    ctx.log?.(message);
    try {
      const target = ctx.hubWindows?.list?.().find(win => !win.sshHost);
      if (target) await ctx.hubWindows.evalIn(target.targetId,
        `globalThis.__agyModuleBus?.runHookSync?.('agy-fast.cleanup', null, ${JSON.stringify({ message })})`, { timeout: 1500 });
    } catch {}
  };
  if (result.recovery) await warn('agy-fast 个人规则无法单独备份，完整原目录已保留在 ' + result.recovery);
  for (const path of result?.retained || []) {
    const name = relative(ctx.dataDir, path);
    if (name && !name.startsWith('..') && !isAbsolute(name)) keepDataFiles.push(name);
  }
  if (!result.ok) {
    const error = 'agy-fast 清理未完成，请检查保留的文件后重试。' + (result.error || '');
    await warn(error);
    if (!keepDataFiles.length) throw Error(error);
    return { ok: false, failures: [{ error }], keepDataFiles };
  }
  return keepDataFiles.length ? { keepDataFiles } : {};
}
