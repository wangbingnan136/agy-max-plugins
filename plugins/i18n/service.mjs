import { readFileSync } from 'node:fs';
import { PLUGIN_SETTINGS } from './settings.mjs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function registerModule(bus, ctx) {
  const importCoreLib = name => import(`@agy-max/core/${name}`);
  const { createThoughtTranslator } = await import('./lib/thought-translator.mjs');

  const mpTranslator = ctx.marketplaceTranslator ?? createThoughtTranslator(ctx.dataDir, {
    cacheFile: 'marketplace-i18n-cache.json',
    maxCacheEntries: 4000,
    timeoutMs: 12000,
    getSettings: () => ctx.settings.get()
  });

  // Antigravity's Swarm board is a separate iframe that no window script reaches: translate its DOM too.
  const i18nScript = ['ja-locale.js', 'ko-locale.js', 'native-i18n.js']
    .map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
  const swarmLanguage = settings => settings?.enabled !== false && PLUGIN_SETTINGS.validate('language', settings?.language)
    ? settings.language : 'en';
  const zhTw = (ctx.coreClientHelper?.('zh-tw.mjs') || '').replaceAll('export function', 'function');
  const swarmSource = current => {
    const settings = current && typeof current === 'object' ? current : {};
    const initial = {
      enabled: settings.enabled !== false,
      language: swarmLanguage(settings)
    };
    const language = initial.enabled ? initial.language : 'en';
    const helper = zhTw ? `(()=>{${zhTw}\nglobalThis.__agyToZhTw=toZhTw;})();\n` : '';
    return `globalThis.__agyInitialSettings=${JSON.stringify(initial)};\n${helper}${i18nScript}\nglobalThis.__agyLocalization?.apply(${JSON.stringify(language)},false);`;
  };
  // Storage the plugin owns; a purge removes exactly these keys instead of the core knowing them.
  bus.on('window.purge', 'i18n', (keys = []) => {
    keys.push('agy-powertools-language', 'agy-marketplace-i18n-v1', 'agy-marketplace-i18n-v2');
    return keys;
  });
  bus.on('window.extraTargets', 'i18n', (targets = []) => {
    targets.push({
      match: target => target?.type === 'iframe' && /^plugin:\/\/swarm--swarm_board-/i.test(target?.url || ''),
      attach: async client => {
        const source = swarmSource(ctx.settings.get());
        let scriptId = '';
        try {
          await client.send('Page.enable');
          const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source });
          scriptId = installed?.identifier || '';
        } catch { /* Some iframe targets do not support Page.addScriptToEvaluateOnNewDocument. */ }
        const result = await client.send('Runtime.evaluate', { expression: source });
        if (result?.exceptionDetails) throw new Error(result.exceptionDetails.text);
        return {
          sync: current => {
            const language = swarmLanguage(current);
            return client.send('Runtime.evaluate', {
              expression: `globalThis.__agyLocalization?.apply(${JSON.stringify(language)},false)`
            }).catch(() => {});
          },
          dispose: async () => {
            try { if (scriptId) await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId }); } catch {}
            try { await client.send('Runtime.evaluate', { expression: 'globalThis.__agyLocalization?.dispose()' }); } catch {}
          }
        };
      }
    });
    return targets;
  });

  bus.registerRpc('i18n', 'marketplace.translate', async request => {
    const cur = ctx.settings.get();
    if (!cur.marketplaceTranslate) return { ok: true, translations: {} };
    return mpTranslator.translateBatch({
      texts: Array.isArray(request.texts) ? request.texts : [],
      targetLang: 'zh-CN'
    });
  });
}
