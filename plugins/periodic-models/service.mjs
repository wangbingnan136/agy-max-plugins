import { isValidModelAutoCompactMap } from './settings.mjs';

export function registerModule(bus, { settings }) {
  // All windows share the host store. Only an explicit reset can remove other rules.
  bus.registerRpc('periodic-models', 'periodicModels.thresholds', ({ edits, reset }) => {
    if (typeof reset !== 'boolean' || !isValidModelAutoCompactMap(edits)) throw new Error('压缩规则无效');
    const previous = reset ? {} : settings.get().modelAutoCompactMap;
    const modelAutoCompactMap = { ...previous, ...edits };
    if (!isValidModelAutoCompactMap(modelAutoCompactMap)) throw new Error('最多支持 128 条压缩规则');
    settings.set({ modelAutoCompactMap });
    return { ok: true };
  });
}
