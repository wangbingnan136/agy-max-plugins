(() => {
  const bus = globalThis.__agyModuleBus;
  // inlineModuleScripts and clientScripts share the host's per-injection closure.
  const H = typeof __periodicModelsHelpers === 'object' ? __periodicModelsHelpers : null;
  if (!bus || !H) return;

  const STYLE_ID = 'agy-periodic-models-style';
  const HOST_ID = 'agy-periodic-models-host';
  const EFFORT_LABELS_ZH = { xlow: '极低', low: '低', medium: '中', high: '高', xhigh: '极高' };
  const EFFORT_LABELS_EN = { xlow: 'XLow', low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHigh' };

  const CSS_TEXT = `
#${HOST_ID}{position:fixed;inset:0;z-index:9420;display:flex;align-items:center;justify-content:center;padding:24px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","SF Pro Text","PingFang SC","Hiragino Sans GB",sans-serif;-webkit-font-smoothing:antialiased;background:rgba(10,11,15,.44);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
#${HOST_ID}.agy-pm-opening{animation:agy-pm-fade 140ms ease both}
#${HOST_ID}.agy-pm-opening .agy-pm-modal{animation:agy-pm-pop 170ms cubic-bezier(.22,1,.36,1) both}
#${HOST_ID}[data-pm-theme="light"]{background:rgba(28,25,23,.22)}
#${HOST_ID}[hidden]{display:none!important}
@keyframes agy-pm-fade{from{opacity:0}to{opacity:1}}
@keyframes agy-pm-pop{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes agy-pm-cw{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes agy-pm-ccw{from{transform:rotate(0deg)}to{transform:rotate(-360deg)}}

.agy-pm-modal{--pm-bg:rgba(24,25,31,.92);--pm-border:rgba(255,255,255,.14);--pm-text:#F5F6FA;--pm-sub:rgba(235,238,248,.68);--pm-faint:rgba(226,232,240,.36);--pm-cell:rgba(255,255,255,.038);--pm-cell-hover:rgba(255,255,255,.08);--pm-cell-border:rgba(255,255,255,.09);--pm-panel:rgba(255,255,255,.05);--pm-chip:rgba(255,255,255,.07);--pm-chip-hover:rgba(255,255,255,.13);--pm-active-bg:#FFFFFF;--pm-active-text:#14151A;--pm-div:rgba(255,255,255,.09);--pm-track:rgba(255,255,255,.11);--pm-orch:#B794F4;--pm-claude:#E5986E;position:relative;width:min(1120px,calc(100vw - 32px));max-height:calc(100vh - 44px);background:var(--pm-bg);color:var(--pm-text);border:1px solid var(--pm-border);border-radius:22px;box-shadow:0 36px 100px rgba(0,0,0,.62),0 0 0 1px rgba(255,255,255,.06) inset;display:flex;flex-direction:column;overflow:hidden}
#${HOST_ID}[data-pm-theme="light"] .agy-pm-modal{--pm-bg:rgba(252,250,246,.95);--pm-border:rgba(28,25,23,.12);--pm-text:#1C1917;--pm-sub:rgba(28,25,23,.64);--pm-faint:rgba(28,25,23,.38);--pm-cell:rgba(255,255,255,.62);--pm-cell-hover:rgba(255,255,255,.92);--pm-cell-border:rgba(28,25,23,.09);--pm-panel:rgba(255,255,255,.78);--pm-chip:rgba(28,25,23,.055);--pm-chip-hover:rgba(28,25,23,.10);--pm-active-bg:#1C1917;--pm-active-text:#FAF8F5;--pm-div:rgba(28,25,23,.09);--pm-track:rgba(28,25,23,.09);--pm-orch:#7C3AED;--pm-claude:#C2653A;box-shadow:0 30px 84px rgba(28,25,23,.18),0 0 0 1px rgba(255,255,255,.8) inset}
.agy-pm-modal *{box-sizing:border-box}
:where(.agy-pm-modal button,.agy-pm-modal input){font-family:inherit;color:inherit}

.agy-pm-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 18px 11px;border-bottom:1px solid var(--pm-div);flex-wrap:wrap}
.agy-pm-head-left{display:flex;align-items:center;gap:11px}
.agy-pm-kbd{width:32px;height:32px;border-radius:9px;border:1px solid var(--pm-border);background:var(--pm-chip);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:650;flex-shrink:0}
.agy-pm-title{font-size:15px;font-weight:680;letter-spacing:-.02em;line-height:1.2}
.agy-pm-sub{font-size:11.5px;color:var(--pm-sub);margin-top:2px}
.agy-pm-head-right{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.agy-pm-btn{height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--pm-border);background:var(--pm-chip);font-size:11.5px;font-weight:520;color:var(--pm-sub);cursor:pointer;display:inline-flex;align-items:center;gap:5px;transition:background-color 140ms ease,color 140ms ease,border-color 140ms ease}
.agy-pm-btn:hover{background:var(--pm-chip-hover);color:var(--pm-text)}
.agy-pm-btn[data-active="true"]{border-color:var(--pm-accent,#FF6B47);color:var(--pm-accent,#FF6B47);background:color-mix(in srgb,var(--pm-accent,#FF6B47) 14%,transparent)}

.agy-pm-body{position:relative;padding:12px 18px 14px;overflow:auto}
.agy-pm-grid{position:relative;display:grid;grid-template-columns:repeat(18,minmax(48px,1fr));grid-auto-rows:66px;gap:5px;min-width:940px}
.agy-pm-col-head{height:18px;display:flex;align-items:center;justify-content:center;font-size:10px;font-family:ui-monospace,"SF Mono",Menlo,monospace;color:var(--pm-faint);border-radius:4px;align-self:end}
.agy-pm-col-head[data-lit="true"]{background:var(--pm-chip);color:var(--pm-text);font-weight:700}

.agy-pm-cell{position:relative;border-radius:9px;border:1px solid var(--pm-cell-border);background:var(--pm-cell);padding:5px 6px;display:flex;flex-direction:column;justify-content:space-between;text-align:left;color:var(--pm-sub);user-select:none;transition:opacity 160ms ease,transform 150ms cubic-bezier(.22,1,.36,1),border-color 150ms ease,box-shadow 170ms ease,background-color 150ms ease}
.agy-pm-cell[data-col-lit="true"]{background:var(--pm-cell-hover)}
.agy-pm-cell[data-dim="true"],.agy-pm-fpill[data-dim="true"]{opacity:.20}
.agy-pm-num{font-size:9px;font-family:ui-monospace,"SF Mono",Menlo,monospace;color:var(--pm-faint);line-height:1}
.agy-pm-sym{font-size:16px;font-weight:680;letter-spacing:-.025em;line-height:1.05;text-align:center}
.agy-pm-zh{font-size:8.5px;color:var(--pm-faint);text-align:center;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.agy-pm-cell[data-model="true"]{cursor:pointer;background:linear-gradient(155deg,color-mix(in srgb,var(--el-c) 22%,var(--pm-bg)),color-mix(in srgb,var(--el-c) 8%,var(--pm-bg)));border:1.5px solid color-mix(in srgb,var(--el-c) 65%,transparent);color:var(--pm-text);box-shadow:0 0 18px color-mix(in srgb,var(--el-c) 26%,transparent),0 1px 0 rgba(255,255,255,.22) inset;z-index:4}
.agy-pm-cell[data-model="true"]:hover{transform:translateY(-3px) scale(1.045);border-color:var(--el-c);box-shadow:0 8px 24px color-mix(in srgb,var(--el-c) 40%,transparent);z-index:12}
.agy-pm-cell[data-model="true"][data-selected="true"]{border-color:var(--el-c);background:linear-gradient(155deg,color-mix(in srgb,var(--el-c) 32%,var(--pm-bg)),color-mix(in srgb,var(--el-c) 14%,var(--pm-bg)));box-shadow:0 0 0 2px color-mix(in srgb,var(--el-c) 34%,transparent),0 10px 28px color-mix(in srgb,var(--el-c) 38%,transparent);z-index:9}
.agy-pm-cell[data-model="true"] .agy-pm-num{color:var(--el-c);font-weight:700}
.agy-pm-cell[data-model="true"] .agy-pm-sym{font-size:17.5px;font-weight:800;color:var(--pm-text)}
.agy-pm-cell-top{display:flex;align-items:center;justify-content:space-between;line-height:1}
.agy-pm-tag{font-size:8px;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-weight:680;padding:1.5px 4px;border-radius:4px;text-align:center;line-height:1.1;background:color-mix(in srgb,var(--el-c) 20%,transparent);color:var(--pm-text);border:1px solid color-mix(in srgb,var(--el-c) 38%,transparent);white-space:nowrap}
.agy-pm-tag[data-off="true"]{background:var(--pm-chip);color:var(--pm-faint);border-color:transparent}

.agy-pm-valley{grid-column:3 / span 10;grid-row:3 / span 2;align-self:stretch;display:grid;grid-template-columns:1fr 1.18fr;gap:14px;padding:4px 6px;align-items:center;z-index:6}
.agy-pm-atom-side{display:flex;align-items:center;gap:12px;min-width:0}
.agy-pm-atom-box{position:relative;width:92px;height:92px;flex-shrink:0;display:flex;align-items:center;justify-content:center}
.agy-pm-atom-aura{position:absolute;inset:12px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--el-c) 45%,transparent) 0%,transparent 72%)}
.agy-pm-atom-svg{position:relative;width:92px;height:92px;z-index:2;overflow:visible}
.agy-pm-orb-1{transform-origin:46px 46px;animation:agy-pm-cw 14s linear infinite}
.agy-pm-orb-2{transform-origin:46px 46px;animation:agy-pm-ccw 19s linear infinite}
.agy-pm-specs{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.agy-pm-model-name{font-size:15.5px;font-weight:720;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.agy-pm-model-sub{font-size:11px;color:var(--pm-sub);line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.agy-pm-kpis{display:flex;align-items:center;gap:12px;margin-top:3px;font-variant-numeric:tabular-nums}
.agy-pm-kpi{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;white-space:nowrap}
.agy-pm-kpi strong{font-size:13px;font-weight:700}

.agy-pm-compact-card{display:flex;flex-direction:column;justify-content:space-between;gap:6px;min-width:0;padding:10px 12px;border-radius:14px;border:1px solid var(--pm-border);background:var(--pm-panel);box-shadow:0 8px 24px rgba(0,0,0,.09)}
.agy-pm-compact-head{display:flex;align-items:center;justify-content:space-between;gap:6px;white-space:nowrap}
.agy-pm-compact-title{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:660}
.agy-pm-readout{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;padding:2px 7px;border-radius:999px;background:color-mix(in srgb,var(--el-c) 18%,transparent);color:var(--el-c);white-space:nowrap}
.agy-pm-readout[data-off="true"]{background:var(--pm-chip);color:var(--pm-sub)}
.agy-pm-runway{position:relative;height:22px;display:flex;align-items:center}
.agy-pm-rail{position:relative;width:100%;height:7px;border-radius:999px;background:var(--pm-track);overflow:hidden}
.agy-pm-used{position:absolute;left:0;top:0;bottom:0;border-radius:999px;background:color-mix(in srgb,var(--el-c) 44%,transparent)}
.agy-pm-zone{position:absolute;top:0;bottom:0;right:0;background:repeating-linear-gradient(-45deg,color-mix(in srgb,var(--el-c) 16%,transparent),color-mix(in srgb,var(--el-c) 16%,transparent) 4px,transparent 4px,transparent 8px);border-left:2px solid var(--el-c)}
.agy-pm-range{position:absolute;inset:0;width:100%;margin:0;background:transparent;-webkit-appearance:none;appearance:none;cursor:pointer;z-index:4}
.agy-pm-range::-webkit-slider-thumb{-webkit-appearance:none;width:15px;height:15px;border-radius:50%;background:#FFFFFF;border:2.5px solid var(--el-c);box-shadow:0 2px 10px color-mix(in srgb,var(--el-c) 50%,transparent),0 1px 4px rgba(0,0,0,.3);cursor:grab}
.agy-pm-ticks{display:flex;justify-content:space-between;font-size:9.5px;font-family:ui-monospace,"SF Mono",Menlo,monospace;color:var(--pm-faint);font-variant-numeric:tabular-nums}
.agy-pm-presets{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.agy-pm-preset{height:23px;padding:0 7px;border-radius:6px;border:1px solid var(--pm-border);background:var(--pm-chip);font-size:10.5px;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-weight:560;color:var(--pm-sub);cursor:pointer}
.agy-pm-preset:hover{background:var(--pm-chip-hover);color:var(--pm-text)}
.agy-pm-preset[data-active="true"]{background:color-mix(in srgb,var(--el-c) 22%,transparent);border-color:var(--el-c);color:var(--pm-text);font-weight:700}
.agy-pm-custom{width:64px;height:23px;padding:0 6px;border-radius:6px;border:1px solid var(--pm-border);background:transparent;font-size:10.5px;font-family:ui-monospace,"SF Mono",Menlo,monospace;outline:none;margin-left:auto}
.agy-pm-custom:focus{border-color:var(--el-c)}
.agy-pm-note{font-size:10px;color:var(--pm-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.agy-pm-arc{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:8;overflow:visible}

.agy-pm-fblock{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 18px;border-top:1px solid var(--pm-div);background:color-mix(in srgb,var(--pm-panel) 55%,transparent);flex-wrap:wrap}
.agy-pm-fgroup{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.agy-pm-fpill{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 11px;border-radius:9px;border:1px solid var(--pm-border);background:var(--pm-chip);font-size:12px;font-weight:550;cursor:pointer;transition:border-color 140ms ease,background-color 140ms ease}
.agy-pm-fpill:hover{background:var(--pm-chip-hover);border-color:color-mix(in srgb,var(--el-c) 55%,transparent)}
.agy-pm-fpill[data-selected="true"]{border-color:var(--el-c);background:color-mix(in srgb,var(--el-c) 18%,transparent);box-shadow:0 0 14px color-mix(in srgb,var(--el-c) 32%,transparent)}
.agy-pm-fpill-k{font-size:10px;font-family:ui-monospace,"SF Mono",Menlo,monospace;padding:1px 5px;border-radius:5px;background:color-mix(in srgb,var(--el-c) 20%,transparent);color:var(--el-c);font-weight:700}

.agy-pm-dock{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 18px;border-top:1px solid var(--pm-div);flex-wrap:wrap}
.agy-pm-search{width:248px;height:32px;padding:0 11px;border-radius:9px;border:1px solid var(--pm-border);background:var(--pm-chip);font-size:12px;outline:none}
.agy-pm-search:focus{border-color:color-mix(in srgb,var(--pm-text) 32%,transparent)}
.agy-pm-efforts{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:10px;background:var(--pm-chip);border:1px solid var(--pm-border)}
.agy-pm-eff{height:26px;padding:0 12px;border:0;border-radius:7px;background:transparent;font-size:12px;font-weight:550;color:var(--pm-sub);cursor:pointer}
.agy-pm-eff:hover:not(:disabled){color:var(--pm-text)}
.agy-pm-eff[data-active="true"]{background:var(--pm-active-bg);color:var(--pm-active-text);font-weight:680}
.agy-pm-eff:disabled{opacity:.28;cursor:not-allowed}
.agy-pm-dock-right{display:flex;align-items:center;gap:10px}
.agy-pm-link{background:transparent;border:0;font-size:12px;color:var(--pm-sub);cursor:pointer;padding:4px 6px;border-radius:6px}
.agy-pm-link:hover{color:var(--pm-text);background:var(--pm-chip)}
.agy-pm-modal .agy-pm-confirm{height:32px;padding:0 15px;border-radius:9px;border:0;background:var(--pm-active-bg);color:var(--pm-active-text);font-size:12.5px;font-weight:660;cursor:pointer}
.agy-pm-confirm:hover{opacity:.92}

@media (max-width:1050px){
  #${HOST_ID}{padding:12px}
  .agy-pm-body{padding:10px}
  .agy-pm-grid{grid-template-columns:repeat(18,minmax(0,1fr));min-width:700px;gap:3px}
  .agy-pm-cell{min-width:0;padding:5px 3px}
  .agy-pm-tag{padding:1px 2px;font-size:8px}
  .agy-pm-valley{grid-template-columns:minmax(0,1fr) minmax(238px,1.35fr);gap:8px;padding:3px}
  .agy-pm-atom-box{display:none}
  .agy-pm-compact-card{padding:10px 8px}
  .agy-pm-preset{padding:0 5px}
  .agy-pm-kpis{flex-wrap:wrap;gap:5px}
  .agy-pm-search{width:190px}
}
@media (max-width:760px),(max-height:520px){
  .agy-pm-modal{overflow:auto}
  .agy-pm-body{flex:none}
  .agy-pm-head,.agy-pm-fblock,.agy-pm-dock{padding:8px 10px}
  .agy-pm-dock{position:sticky;bottom:0;background:var(--pm-bg);z-index:10}
  .agy-pm-search{max-width:100%}
}
@media (prefers-reduced-motion:reduce){.agy-pm-orb-1,.agy-pm-orb-2,#${HOST_ID},.agy-pm-modal{animation:none!important;transition:none!important}}
`;

  function isMapLike(val) {
    return Boolean(val && typeof val === 'object' && typeof val.forEach === 'function' && typeof val.size === 'number');
  }

  function readExecutorLabel(selector, providers) {
    if (selector?.orchestratorPick?.model === 'default') return '';
    const list = Array.isArray(selector?.orchestratorExecutors) ? selector.orchestratorExecutors : [];
    let selected = selector?.orchestratorExecutorModel ?? selector?.orchestratorPick?.executorModel;
    // The Antigravity settings context is itself a store. Read its current snapshot,
    // never call setters or infer the active model from the order of the choices.
    for (const provider of providers) {
      if (selected != null) break;
      try {
        const prefs = typeof provider?.getPrefValue === 'function' ? provider : provider?.getState?.();
        selected = prefs?.getPrefValue?.('orchestratorExecutorModel') ?? prefs?.userSettings?.orchestratorExecutorModel;
      } catch { /* a provider may be between mounts */ }
    }
    const value = selected?.value ?? selected?.modelId ?? selected;
    if (!value || value === 'default' || value === '0') return '';
    const match = list.find(row => [row?.value, row?.modelId, row?.label].some(v => v != null && String(v) === String(value)));
    if (list.length && (!match || match.disabled)) return '';
    const name = match?.label || match?.displayName || selected?.label || selected?.displayName;
    if (name) return String(name);
    const dashboard = globalThis.__agyDashboard;
    if (/^\d+$/.test(String(value))) return dashboard?.knownModelName?.(value) || '';
    if (typeof value !== 'string') return '';
    if (/^MODEL_PLACEHOLDER_/i.test(value)) return dashboard?.resolveModelAlias?.(value) || '';
    return value;
  }

  // The core adapter owns React traversal. A changed provider shape must leave the native menu usable.
  function readModelSelector(adapter, triggerEl) {
    if (!triggerEl) return null;
    const values = (adapter?.providers?.(triggerEl) || []).map(entry => entry?.value).filter(Boolean);
    const selectorCtx = values.find(v => isMapLike(v.effortIndex) || Array.isArray(v.modelOptions));
    const globalModelCtx = values.find(v => typeof v.setModelConfigByLabelForConversation === 'function')
      || values.find(v => typeof v.setCurrentModelConfigByLabel === 'function');
    const local = values.find(v => typeof v.setSelectedModel === 'function');
    const convId = adapter?.composerCascadeId?.(triggerEl) || selectorCtx?.conversationId || undefined;
    if (!local && !globalModelCtx) return null;
    const rawOptions = [
      ...(Array.isArray(selectorCtx?.modelOptions) ? selectorCtx.modelOptions : []),
      ...(Array.isArray(globalModelCtx?.visibleModelConfigs) ? globalModelCtx.visibleModelConfigs : [])
    ];
    if (isMapLike(selectorCtx?.effortIndex)) {
      selectorCtx.effortIndex.forEach(inner => {
        if (isMapLike(inner)) inner.forEach(opt => { if (opt && typeof opt === 'object') rawOptions.push(opt); });
      });
    }
    const seenLabels = new Set();
    const modelOptions = [];
    for (const opt of rawOptions) {
      const label = String(opt?.label || opt?.displayName || opt?.modelId || '').trim();
      if (!label || seenLabels.has(label)) continue;
      seenLabels.add(label);
      modelOptions.push(opt);
    }
    const selectedModel = selectorCtx?.selectedModel || local?.selectedModel
      || (convId && typeof globalModelCtx?.getModelConfigForConversation === 'function'
        ? globalModelCtx.getModelConfigForConversation(convId)
        : globalModelCtx?.currentModelConfig);
    const orchPlanners = Array.isArray(selectorCtx?.orchestratorPlanners) ? selectorCtx.orchestratorPlanners : [];
    return {
      modelOptions,
      selectedModel,
      orchPlanners,
      executorLabel: readExecutorLabel(selectorCtx, values),
      orchDefault: selectorCtx?.orchestratorDefaultPlanner || null,
      orchPick: selectorCtx?.orchestratorPick && typeof selectorCtx.orchestratorPick === 'object' ? selectorCtx.orchestratorPick : null,
      conversationId: convId,
      setModelConfigByLabelForConversation: globalModelCtx?.setModelConfigByLabelForConversation?.bind(globalModelCtx),
      setCurrentModelConfigByLabel: globalModelCtx?.setCurrentModelConfigByLabel?.bind(globalModelCtx),
      setSelectedModel: local?.setSelectedModel?.bind(local),
      setIsOpen: selectorCtx?.setIsOpen?.bind(selectorCtx)
    };
  }

  function commitModelSelection(ctx, targetOption, { isOrchPlanner = false, orchOption = null } = {}) {
    if (!ctx || !targetOption) return false;
    try {
      if (isOrchPlanner) {
        if (!orchOption || targetOption.value == null || typeof ctx.orchPick?.select !== 'function') return false;
        if (!commitModelSelection(ctx, orchOption)) return false;
        const defVal = ctx.orchDefault?.value;
        ctx.orchPick.select(defVal != null && defVal === targetOption.value ? 0 : targetOption.value);
        try { ctx.setIsOpen?.(false); } catch {}
        return true;
      }
      const label = String(targetOption.label || targetOption.displayName || '').trim();
      if (label && typeof ctx.setModelConfigByLabelForConversation === 'function') {
        ctx.setModelConfigByLabelForConversation(label, ctx.conversationId, false);
        try { ctx.setIsOpen?.(false); } catch {}
        return true;
      }
      if (typeof ctx.setSelectedModel === 'function') {
        ctx.setSelectedModel(targetOption);
        try { ctx.setIsOpen?.(false); } catch {}
        return true;
      }
      if (label && typeof ctx.setCurrentModelConfigByLabel === 'function') {
        ctx.setCurrentModelConfigByLabel(label);
        try { ctx.setIsOpen?.(false); } catch {}
        return true;
      }
    } catch {}
    return false;
  }

  // Standalone /compact dispatcher so auto-compaction keeps working even when telemetry is disabled.
  function nestedSchema(parent, ...names) {
    for (const name of names) {
      const field = parent?.field?.[name] || parent?.fields?.find?.(f => f?.localName === name || f?.name === name);
      if (field?.message) return field.message;
    }
    return null;
  }

  async function dispatchStandaloneCompact(adapter, cid, stillIdle) {
    if (!adapter || !cid) return { ok: false, reason: 'missing_adapter' };
    if (typeof adapter.sendBackgroundCompact === 'function') {
      const shared = bus.getService?.('compact-dispatch')?.send(cid, stillIdle);
      return shared ?? adapter.sendBackgroundCompact(cid);
    }
    let svc = null;
    try { svc = adapter.service?.(); } catch {}
    if (typeof svc?.compactConversation === 'function') {
      try {
        await svc.compactConversation({ cascadeId: cid });
        return { ok: true, method: 'rpc' };
      } catch (err) {
        // A timeout can mean the server accepted the request. Only retry an unsupported RPC.
        if (err?.code !== 12 && !/\b(?:unimplemented|method not found|unknown method)\b/i.test(String(err?.code || '') + ' ' + err?.message)) {
          return { ok: false, reason: 'error', error: String(err?.message || err || 'rpc_failed') };
        }
        if (!stillIdle()) return { ok: false, reason: 'busy' };
      }
    }
    const kit = adapter.kit;
    const chatCtx = kit?.findChatContextForCascade?.(cid);
    if (typeof chatCtx?.sendMessage !== 'function' && typeof svc?.sendUserCascadeMessage !== 'function') {
      return { ok: false, reason: 'no_send' };
    }
    const schemas = globalThis.__agyNativeBindings?.commonSchemas || (typeof I === 'object' ? I : null);
    const itemSchema = (typeof I === 'object' && I?.TextOrScopeItemSchema) || schemas?.TextOrScopeItemSchema || null;
    const csiSchema = schemas?.ContextScopeItemSchema || (typeof I === 'object' && I?.ContextScopeItemSchema) || null;
    const slashScopeSchema = schemas?.SlashCommandScopeItemSchema || (typeof I === 'object' && I?.SlashCommandScopeItemSchema)
      || nestedSchema(csiSchema, 'slashCommand', 'slash_command');
    const slashInfoSchema = schemas?.SlashCommandInfoSchema || (typeof I === 'object' && I?.SlashCommandInfoSchema)
      || nestedSchema(slashScopeSchema, 'info');
    if (!itemSchema || !csiSchema || !slashScopeSchema || typeof Wb !== 'function') {
      return { ok: false, reason: 'no_compact_schema' };
    }
    const infoInit = { name: 'compact', type: 1, icon: 'collapse_all' };
    let liveInfo;
    if (typeof svc?.getSlashCommands === 'function') {
      try {
        const result = await svc.getSlashCommands({ cascadeId: cid });
        const commands = Array.isArray(result) ? result : result?.commands;
        liveInfo = commands?.find?.(cmd => cmd?.info?.name?.toLowerCase() === 'compact')?.info;
      } catch {}
    }
    if (!stillIdle()) return { ok: false, reason: 'busy' };
    const infoVal = liveInfo || (slashInfoSchema ? Wb(slashInfoSchema, infoInit) : infoInit);
    const slashScope = Wb(slashScopeSchema, { info: infoVal });
    const csi = Wb(csiSchema, { scopeItem: { case: 'slashCommand', value: slashScope } });
    const item = Wb(itemSchema, { chunk: { case: 'item', value: csi } });
    const releaseInternal = kit?.beginInternalRequest?.(cid) || (() => {});
    try {
      if (typeof chatCtx?.sendMessage === 'function') {
        await chatCtx.sendMessage({ type: 1, cascadeId: cid, items: [item], media: [], commentOverrides: { artifactComments: [], fileDiffComments: [], fileComments: [] } });
      } else {
        const tmpl = kit?.lastRequestTemplate?.(cid) || {};
        await svc.sendUserCascadeMessage({ ...tmpl, cascadeId: cid, items: [item] });
      }
      return { ok: true, method: 'slashCommand' };
    } catch (err) {
      return { ok: false, reason: 'error', error: String(err?.message || err || 'compact_failed') };
    } finally {
      releaseInternal();
    }
  }

  function detectResolvedTheme(pref) {
    if (pref === 'dark' || pref === 'light') return pref;
    const html = document.documentElement;
    if (!html) return 'dark';
    const dt = html.getAttribute?.('data-theme');
    if (dt === 'dark' || dt === 'light') return dt;
    if (html.classList?.contains('dark') || document.body?.classList?.contains('dark')) return 'dark';
    try {
      const bg = getComputedStyle(document.body || html).backgroundColor || '';
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
        return lum < 0.45 ? 'dark' : 'light';
      }
    } catch {}
    return 'light';
  }

  function autoCompactTurnSig(dataObj) {
    const turns = Array.isArray(dataObj?.turns) ? dataObj.turns : [];
    if (turns.length > 0) {
      const last = turns.at(-1);
      return `t:${turns.length}:${last?.stepIndexEnd ?? last?.turnNumber ?? ''}`;
    }
    const reqLen = Array.isArray(dataObj?.requests) ? dataObj.requests.length : 0;
    const used = Number(dataObj?.contextWindow?.usedTokens) || 0;
    return `r:${reqLen}:${used}`;
  }

  function resolveQuotaPercentForLabel(label, accountData) {
    const groups = accountData?.groups || accountData?.response?.groups || [];
    if (!Array.isArray(groups) || !groups.length) return null;
    const el = H.matchPeriodicElement(label);
    const helper = globalThis.__agyAccounts;
    const keyFor = group => {
      const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
      const name = [group?.displayName, group?.name, group?.label, group?.groupId, group?.key,
        ...buckets.map(b => b?.bucketId), ...(Array.isArray(group?.modelIds) ? group.modelIds : [])].join(' ');
      if (group?.displayName && helper?.quotaGroupMeta) return helper.quotaGroupMeta(group).key;
      if (/carbon/i.test(name)) return 'carbon';
      if (/argon/i.test(name)) return 'argon';
      if (/claude|anthropic|gpt|openai/i.test(name)) return 'claude';
      return /gemini/i.test(name) ? 'gemini' : '';
    };
    const key = /\bhelium\b/i.test(label) ? 'gemini'
      : helper?.resolveModelQuotaGroup?.(label, groups)
      || (/claude|anthropic|gpt|openai/i.test(label) ? 'claude'
        : el && ['C', 'Ar'].includes(el.sym) && groups.some(g => keyFor(g) === el.en.toLowerCase())
          ? el.en.toLowerCase() : el || /gemini|orchestrator/i.test(label) ? 'gemini' : '');
    const group = key && groups.find(g => keyFor(g) === key);
    if (!group) return null;
    const available = (Array.isArray(group.buckets) ? group.buckets : []).filter(b => b && !b.disabled);
    const bucket = available.find(b => b.window !== 'weekly' && !/weekly/i.test(b.bucketId || '')) || available[0];
    const fraction = bucket?.remaining?.case === 'remainingFraction' ? bucket.remaining.value
      : bucket?.remainingFraction ?? group.remainingFraction ?? group.quotaInfo?.remainingFraction ?? group.fiveHour?.remainingFraction;
    return Number.isFinite(fraction) ? Math.round(Math.max(0, Math.min(1, fraction)) * 100) : null;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderQuotaRingSvg(pct, color, size = 14) {
    if (pct == null) return '';
    const r = (size - 3.6) / 2;
    const c = 2 * Math.PI * r;
    const dash = c * (1 - Math.max(0, Math.min(100, pct)) / 100);
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="2"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${dash.toFixed(1)}" stroke-linecap="round" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
  }

  function renderAtomSvg(sym, color) {
    return `<div class="agy-pm-atom-box" style="--el-c:${color}"><div class="agy-pm-atom-aura"></div><svg class="agy-pm-atom-svg" viewBox="0 0 92 92" aria-hidden="true"><g class="agy-pm-orb-1"><ellipse cx="46" cy="46" rx="39" ry="15" fill="none" stroke="${color}" stroke-opacity="0.72" stroke-width="1.35" transform="rotate(-32 46 46)"/><circle cx="80" cy="26" r="3.2" fill="#FFFFFF" stroke="${color}" stroke-width="1.5"/><circle cx="12" cy="66" r="2.6" fill="${color}"/></g><g class="agy-pm-orb-2"><ellipse cx="46" cy="46" rx="39" ry="15" fill="none" stroke="${color}" stroke-opacity="0.58" stroke-width="1.35" transform="rotate(32 46 46)"/><ellipse cx="46" cy="46" rx="39" ry="14" fill="none" stroke="${color}" stroke-opacity="0.35" stroke-width="1.05" transform="rotate(90 46 46)"/><circle cx="79" cy="66" r="3" fill="${color}"/><circle cx="46" cy="7" r="2.6" fill="#FFFFFF" stroke="${color}" stroke-width="1.4"/></g><circle cx="46" cy="46" r="13" fill="${color}"/><text x="46" y="50" text-anchor="middle" font-size="11" font-weight="800" fill="#FFFFFF">${escapeHtml(sym)}</text></svg></div>`;
  }

  function makeController(kit) {
    const { adapter, currentId, stateForConversation, isExecActive, changeSettings, openManagementTab, getService } = kit;
    const readOptions = kit.options;
    const options = new Proxy({}, { get: (_t, key) => readOptions?.call(kit)?.[key] });
    // telemetry <=3.0.2 reads its trigger from the window kit. Mask just that legacy read
    // while this controller owns turn-end compaction. The settings store and drawer stay intact.
    let legacyView;
    if (bus.isInstalled?.('telemetry') && bus.getService?.('dashboard') && !bus.getService('compact-dispatch') && readOptions) {
      legacyView = () => {
        const current = readOptions.call(kit);
        return current?.autoCompactTokens && bus.isInstalled('periodic-models')
          ? { ...current, autoCompactTokens: 0 } : current;
      };
      kit.options = legacyView;
    }
    const uiText = (zh, en) => kit.uiText ? kit.uiText(zh, en) : (options.language === 'en' ? en : zh);
    const notify = payload => { try { kit.notify?.()?.(payload); } catch {} };

    let disposed = false;
    let isOpen = false;
    let activeTrigger = null;
    let activeSelector = null;
    let cachedAccountQuota = null, quotaEpoch = 0;
    let selectedFamilyKey = '';
    let selectedEffort = '';
    let searchQuery = '';
    let spotlightOnly = false;
    let themeOverride = null;
    let bypassNativeUntil = 0;
    let isDraggingSlider = false;
    let openingTimer = null;
    let resizeRaf = null;
    let lastLitCol = null;
    let lastRenderedCatalog = null;
    let lastRenderedItem = null;
    let lastRenderedMaxTokens = 1000000;
    let renderCount = 0;
    const optimisticThresholds = new Map();
    const autoCompactLedger = new Map();
    let pendingReset = null;

    function effectiveOptionsSnapshot() {
      const saved = pendingReset ? {} : options.modelAutoCompactMap || {};
      return {
        autoCompactTokens: H.resolveModelAutoCompactThreshold('', options),
        modelAutoCompactMap: optimisticThresholds.size ? { ...saved, ...Object.fromEntries(optimisticThresholds) } : saved
      };
    }

    function effectiveOptionsSignature(rules) {
      const map = rules.modelAutoCompactMap;
      return [
        options.enabled !== false, options.language || '', options.periodicModelPicker !== false,
        options.periodicMatrixTheme || 'auto', Boolean(options.periodicMatrixSpotlight),
        rules.autoCompactTokens, Object.keys(map).sort().map(key => key + '=' + map[key]).join(',')
      ].join('|');
    }

    let lastRules = effectiveOptionsSnapshot();
    let lastOptionsSig = effectiveOptionsSignature(lastRules);

    function ensureStyle() {
      if (typeof document === 'undefined' || !document.head) return;
      if (!document.getElementById(STYLE_ID)) {
        const st = document.createElement('style');
        st.id = STYLE_ID;
        st.textContent = CSS_TEXT;
        document.head.appendChild(st);
      }
    }

    function ensureHost() {
      if (typeof document === 'undefined' || !document.body) return null;
      let host = document.getElementById(HOST_ID);
      if (!host) {
        host = document.createElement('div');
        host.id = HOST_ID;
        host.hidden = true;
        host.setAttribute('data-agy-powertools-root', 'periodic-models');
        document.body.appendChild(host);
        wireHostEvents(host);
      }
      return host;
    }

    function activeConversationModelLabel(cid, dataObj = null) {
      try {
        const providers = adapter?.mountedAgentProviders?.() || [];
        const hit = providers.find(p => p?.conversationId === cid && p?.selectedModel?.label);
        if (hit?.selectedModel?.label) return String(hit.selectedModel.label).trim();
      } catch {}
      const reqs = Array.isArray(dataObj?.requests) ? dataObj.requests : [];
      for (let i = reqs.length - 1; i >= 0; i--) {
        const name = String(reqs[i]?.modelName || reqs[i]?.model || '').trim();
        if (name) return name;
      }
      const fromData = String(dataObj?.modelName || '').trim();
      if (fromData) return fromData;
      if (cid !== currentId?.()) return '';
      try {
        const capModel = String(adapter?.capabilities?.()?.model || '').trim();
        if (capModel) return capModel;
      } catch {}
      const triggerEl = adapter?.dom?.query ? adapter.dom.query('composerTrigger') : document.querySelector?.('[data-testid="model-selector-trigger"]');
      const triggerText = String(triggerEl?.textContent || '').trim();
      return triggerText;
    }

    function visibleConversationIds() {
      const ids = new Set();
      const cur = currentId?.();
      try {
        const root = adapter?.store?.()?.getState?.()?.multiConvoLayout?.rootNode;
        const walk = node => {
          if (node?.type === 'pane' && node.cascadeId) ids.add(node.cascadeId);
          else if (Array.isArray(node?.children)) node.children.forEach(walk);
        };
        if (root?.type === 'split') {
          walk(root);
          if (!cur || !ids.has(cur)) ids.clear();
        }
      } catch {}
      if (cur) ids.add(cur);
      return ids;
    }

    function conversationData(cid) {
      const data = stateForConversation?.(cid);
      if (data) return data;
      // With neither state provider installed, native-ui still emits conversation.refreshed.
      // Use the adapter snapshot directly; do not start a second transcript poll.
      if (bus.isInstalled?.('chat-flow') || bus.isInstalled?.('telemetry')) return null;
      const exec = adapter?.executionState?.(cid);
      const usage = exec?.contextUsage || adapter?.liveContextUsage?.(cid);
      if (!usage || exec?.isSystemTurn || /checkpoint|compaction/i.test(exec?.live?.lastCase || '')) return null;
      const step = exec?.userTurnStartStepIndex ?? exec?.turnStartStepIndex ?? exec?.lastStepIndex;
      return {
        conversationId: cid,
        contextWindow: { usedTokens: usage.estimatedTokensUsed, maxTokens: usage.maxContextTokens },
        turns: [{ stepIndexEnd: step ?? 'live' }]
      };
    }

    function isConversationIdle(cid) {
      const exec = adapter?.executionState?.(cid);
      if (!cid || isExecActive?.(exec) || exec?.activeSubagents?.length) return false;
      if (typeof adapter?.isConversationIdleForKeepAlive === 'function') {
        return Boolean(adapter.isConversationIdleForKeepAlive(cid));
      }
      const native = adapter?.kit;
      if (native?.isConversationBusy?.(cid) || native?.hasComposerDraftOrMedia?.(cid)
          || native?.hasVisibleStopButtonForCascade?.(cid)) return false;
      const provider = native?.resolveAgentProvider?.(cid)?.getState?.();
      if (provider?.pendingUserInputs?.length) return false;
      for (const card of document.querySelectorAll?.('.surface-composer-card,[data-testid="agent-input-box"]') || []) {
        if (adapter?.isNestedComposer?.(card)) continue;
        const id = adapter?.composerCascadeId?.(card);
        if ((!id || id === cid) && card.querySelector?.('[data-queued-msg-id]')) return false;
      }
      const summary = adapter?.store?.()?.getState?.()?.trajectorySummaries?.summaries?.[cid];
      if (summary?.notFullyIdle || summary?.hasRunningSubagents || summary?.backgroundTaskCount > 0
          || summary?.waitingSteps?.length || native?.isRunningCascadeStatus?.(summary?.status)) return false;
      return !exec?.live || native?.isTurnTailTrulySettled?.({
        tailCase: exec.live.lastCase, tailStatus: exec.live.lastStatus,
        toolCallCount: exec.live.toolCallCount, terminationReason: exec.terminationReason
      }) !== false;
    }

    function deferIdleAutoCompacts(previous, next) {
      for (const cid of visibleConversationIds()) {
        const d = conversationData(cid);
        if (!d || !isConversationIdle(cid)) continue;
        const sig = autoCompactTurnSig(d);
        const modelLabel = activeConversationModelLabel(cid, d);
        const threshold = H.resolveModelAutoCompactThreshold(modelLabel, next);
        if (!threshold || threshold === H.resolveModelAutoCompactThreshold(modelLabel, previous)) continue;
        let entry = autoCompactLedger.get(cid);
        if (!entry) {
          entry = { inFlight: false, compactedSig: '', failedSig: '', deferredSig: sig, lastThreshold: threshold, lastModel: modelLabel };
          autoCompactLedger.set(cid, entry);
          if (autoCompactLedger.size > 128) autoCompactLedger.delete(autoCompactLedger.keys().next().value);
        } else {
          entry.deferredSig = sig;
          entry.lastThreshold = threshold;
          entry.lastModel = modelLabel;
        }
      }
    }

    function maybeTriggerAutoCompact(cid, dataObj, source = null) {
      if (disposed || isOpen || saving || !cid || !dataObj || dataObj._degraded || options.enabled === false) return false;
      if (document.visibilityState === 'hidden' || !visibleConversationIds().has(cid)
          || (dataObj.conversationId && dataObj.conversationId !== cid)
          || (source && adapter?.isNestedComposer?.(source))) return false;
      if (!H.resolveModelAutoCompactThreshold('', options) && !Object.keys(options.modelAutoCompactMap || {}).length && !optimisticThresholds.size) return false;
      const modelLabel = activeConversationModelLabel(cid, dataObj);
      const threshold = H.resolveModelAutoCompactThreshold(modelLabel, effectiveOptionsSnapshot());
      const cw = dataObj.contextWindow || {};
      const liveCw = adapter?.liveContextUsage?.(cid);
      const usedTokens = Number(cw.usedTokens ?? liveCw?.estimatedTokensUsed) || 0;
      const sig = autoCompactTurnSig(dataObj);
      const idleNow = isConversationIdle(cid);
      let entry = autoCompactLedger.get(cid);
      if (!entry) {
        entry = { inFlight: false, compactedSig: '', failedSig: '', deferredSig: '', lastThreshold: threshold, lastModel: modelLabel };
        autoCompactLedger.set(cid, entry);
        if (autoCompactLedger.size > 128) autoCompactLedger.delete(autoCompactLedger.keys().next().value);
      }
      if (entry.lastThreshold !== threshold || entry.lastModel !== modelLabel) {
        if (idleNow && entry.lastSig === sig && threshold > 0 && usedTokens >= threshold) entry.deferredSig = sig;
        entry.lastThreshold = threshold;
        entry.lastModel = modelLabel;
        entry.failedSig = '';
      }
      entry.lastSig = sig;
      if (entry.deferredSig && entry.deferredSig !== sig) entry.deferredSig = '';
      if (threshold <= 0) return false;
      const rawCompacted = Boolean(cw.compacted || dataObj.compacted);
      if (rawCompacted) {
        entry.compactedSig = sig;
        return false;
      }
      if (usedTokens < threshold || entry.inFlight || entry.compactedSig === sig || entry.failedSig === sig || entry.deferredSig === sig) {
        return false;
      }
      if (!idleNow) return false;
      entry.inFlight = true;
      const stillIdle = () => !disposed && !isOpen && options.enabled !== false && document.visibilityState !== 'hidden'
        && visibleConversationIds().has(cid) && isConversationIdle(cid) && entry.lastSig === sig
        && H.resolveModelAutoCompactThreshold(activeConversationModelLabel(cid, dataObj), effectiveOptionsSnapshot()) === threshold;
      void dispatchStandaloneCompact(adapter, cid, stillIdle).then(res => {
        if (disposed) return;
        if (res?.ok || res?.reason === 'already_compacted') {
          entry.compactedSig = sig;
          if (!res.ok) return;
          const kLabel = `${H.formatAutoCompactK(threshold)}K`;
          notify({
            title: uiText('自动压缩已触发', 'Auto-compact triggered'),
            message: uiText(`${modelLabel || '当前模型'} 上下文已达 ${kLabel}，已自动执行 /compact`, `${modelLabel || 'Active model'} reached ${kLabel}; ran /compact automatically`),
            tag: 'agy-periodic-auto-compact'
          });
        } else if (res?.reason && res.reason !== 'busy' && res.reason !== 'not_idle') {
          entry.failedSig = sig;
        }
      }).catch(() => {
        entry.failedSig = sig;
      }).finally(() => {
        entry.inFlight = false;
      });
      return true;
    }

    function checkAllAutoCompacts() {
      if (disposed || isOpen || saving || options.enabled === false || document.visibilityState === 'hidden') return;
      if (!H.resolveModelAutoCompactThreshold('', options) && !Object.keys(options.modelAutoCompactMap || {}).length && !optimisticThresholds.size) return;
      for (const cid of visibleConversationIds()) {
        const d = conversationData(cid);
        if (d) maybeTriggerAutoCompact(cid, d, null);
      }
    }

    function collectLiveCatalog(triggerEl) {
      let selector = null;
      try { selector = readModelSelector(adapter, triggerEl); } catch {}
      activeSelector = selector;
      const merged = [...(selector?.modelOptions || [])];
      const seen = new Set(merged.map(m => String(m?.label || m?.displayName || m?.modelId || '').trim()).filter(Boolean));
      const appendList = list => {
        for (const item of Array.isArray(list) ? list : []) {
          const label = String(item?.label || item?.displayName || item?.modelId || '').trim();
          if (!label || seen.has(label)) continue;
          seen.add(label);
          merged.push({ ...item, label });
        }
      };
      try { appendList(adapter?.capabilities?.()?.models); } catch {}
      try { appendList(adapter?.store?.()?.getState?.()?.userStatus?.cascadeModelConfigData?.clientModelConfigs); } catch {}
      const catalog = H.buildPeriodicModelCatalog(merged, selector?.orchPlanners || [], selector?.executorLabel || '');
      let activeLabel = '';
      try { activeLabel = adapter?.capabilities?.()?.model; } catch {}
      const currentLabel = String(
        selector?.selectedModel?.label
        || activeLabel
        || triggerEl?.textContent
        || ''
      ).trim();
      return { selector, catalog, currentLabel };
    }

    function loadQuotaSnapshot() {
      const epoch = ++quotaEpoch;
      cachedAccountQuota = null;
      const dashSvc = getService?.('dashboard');
      const liveAcc = dashSvc?.account?.();
      if (liveAcc) {
        cachedAccountQuota = liveAcc;
        return;
      }
      if (!cachedAccountQuota && typeof adapter?.retrieveUserQuotaSummary === 'function') {
        void Promise.resolve(adapter.retrieveUserQuotaSummary(false)).then(res => {
          if (res && !disposed && epoch === quotaEpoch && isOpen) {
            cachedAccountQuota = res;
            if (isOpen && !isDraggingSlider) renderModal();
          }
        }).catch(() => {});
      }
    }

    function resolvedPresetsFor(maxTokens) {
      const maxK = Math.round(maxTokens / 1000);
      if (maxK >= 900) return [0, 256000, 512000, 768000];
      if (maxK >= 480) return [0, 128000, 256000, 384000];
      if (maxK >= 220) return [0, 120000, 180000, 220000];
      return [0, ...[0.5, 0.7, 0.85].map(ratio => Math.round(maxK * ratio) * 1000)];
    }

    const formatWindowCap = k => (k === 1024 ? '1M' : (k >= 1000 && k % 1000 === 0 ? `${k / 1000}M` : `${k}K`));

    function patchThresholdUi(host, familyKey, tokensVal) {
      if (!host || !familyKey) return;
      const maxTokens = lastRenderedMaxTokens || 1000000;
      const maxK = Math.max(1, Math.round(maxTokens / 1000));
      const valK = Math.round(tokensVal / 1000);
      const pct = tokensVal > 0 ? Math.min(100, Math.round((tokensVal / Math.max(1, maxTokens)) * 100)) : 0;
      const tShort = tokensVal > 0 ? `${H.formatAutoCompactK(tokensVal)}K` : uiText('关', 'Off');
      const readout = host.querySelector?.('[data-pm-readout]');
      if (readout) {
        readout.dataset.off = String(tokensVal === 0);
        readout.textContent = tokensVal > 0 ? `${H.formatAutoCompactK(tokensVal)}K / ${formatWindowCap(maxK)} (${pct}%)` : uiText('已关闭', 'Off');
      }
      const slider = host.querySelector?.('[data-pm-slider]');
      if (slider && !isDraggingSlider) slider.value = String(Math.min(maxK, valK));
      const customInput = host.querySelector?.('[data-pm-custom]');
      if (customInput) customInput.value = tokensVal > 0 ? `${H.formatAutoCompactK(tokensVal)}K` : '';
      const zone = host.querySelector?.('[data-pm-zone]');
      if (zone) {
        zone.style.display = tokensVal > 0 ? '' : 'none';
        zone.style.left = `${pct}%`;
      }
      for (const btn of host.querySelectorAll?.('[data-pm-preset]') || []) {
        const pk = Number(btn.getAttribute('data-pm-preset')) || 0;
        btn.dataset.active = String(Math.abs(tokensVal - pk) < 2000);
      }
      for (const card of host.querySelectorAll?.('[data-pm-select]') || []) {
        if (card.getAttribute('data-pm-select') !== familyKey) continue;
        const badge = card.querySelector?.('.agy-pm-tag,.agy-pm-fpill-k');
        if (badge) {
          badge.textContent = tShort;
          if (badge.classList?.contains?.('agy-pm-tag')) badge.dataset.off = String(tokensVal === 0);
        }
      }
    }

    function patchFilterUi(host) {
      if (!host) return;
      const q = searchQuery.trim().toLowerCase();
      for (const cell of host.querySelectorAll?.('.agy-pm-cell') || []) {
        const hay = cell.getAttribute('data-hay') || '';
        const isModel = cell.getAttribute('data-model') === 'true';
        const matchQ = !q || hay.includes(q);
        cell.dataset.dim = String(!matchQ || (spotlightOnly && !isModel));
      }
      for (const pill of host.querySelectorAll?.('.agy-pm-fpill') || []) {
        const name = pill.getAttribute('data-hay') || '';
        pill.dataset.dim = String(Boolean(q) && !name.includes(q));
      }
      const spotBtn = host.querySelector?.('[data-pm-act="spotlight"]');
      if (spotBtn) spotBtn.dataset.active = String(spotlightOnly);
    }

    function patchEffortUi(host) {
      if (!host) return;
      for (const btn of host.querySelectorAll?.('[data-pm-effort]') || []) {
        const eff = btn.getAttribute('data-pm-effort') || '';
        btn.dataset.active = String(!btn.disabled && eff === selectedEffort);
      }
    }

    // Serialize edits in this window. The host merges them with rules from other windows.
    let saving = false;
    async function saveThresholds() {
      if (saving) return;
      saving = true;
      try {
        while (!disposed && (pendingReset || optimisticThresholds.size)) {
          const edits = new Map(optimisticThresholds);
          const reset = pendingReset;
          let saved = false;
          try {
            const result = await kit.request('periodicModels.thresholds', { reset: Boolean(reset), edits: Object.fromEntries(edits) });
            if (result?.ok && !disposed) saved = await changeSettings({}) !== false;
          } catch {}
          if (disposed) return;
          if (pendingReset !== reset) continue; // a newer Reset supersedes all of these edits
          pendingReset = null;
          for (const [key, value] of edits) {
            if (optimisticThresholds.get(key) === value) optimisticThresholds.delete(key);
          }
          if (!saved) {
            notify({ title: uiText('压缩规则保存失败', 'Could not save compact rules'), tag: 'agy-periodic-save' });
            syncOptions();
          }
        }
      } finally {
        saving = false;
        if (!disposed && !isOpen) checkAllAutoCompacts();
      }
    }

    function resetThresholds() {
      if (disposed) return;
      pendingReset = Symbol('reset');
      optimisticThresholds.clear();
      syncOptions();
      void saveThresholds();
    }

    function updateModelThreshold(familyKey, tokensVal) {
      if (!familyKey) return;
      optimisticThresholds.set(familyKey, tokensVal);
      const next = effectiveOptionsSnapshot();
      deferIdleAutoCompacts(lastRules, next);
      lastRules = next;
      lastOptionsSig = effectiveOptionsSignature(next);
      patchThresholdUi(document.getElementById(HOST_ID), familyKey, tokensVal);
      void saveThresholds();
    }

    function drawCometArc(host, catalog, selectedItem) {
      const grid = host?.querySelector?.('[data-pm-grid]');
      const svg = host?.querySelector?.('[data-pm-arc]');
      if (!grid || !svg) return true;
      const pair = selectedItem?.kind === 'compound' ? selectedItem.atoms : ['H', 'C'];
      if (!Array.isArray(pair) || pair.length !== 2) { svg.innerHTML = ''; return true; }
      const aEl = grid.querySelector(`[data-atom-sym="${pair[0]}"]`);
      const bEl = grid.querySelector(`[data-atom-sym="${pair[1]}"]`);
      if (!aEl || !bEl) { svg.innerHTML = ''; return true; }
      const gr = grid.getBoundingClientRect();
      const ar = aEl.getBoundingClientRect();
      const br = bEl.getBoundingClientRect();
      if (!gr.width || !ar.width || !br.width) return false;
      const aLeft = ar.left < br.left;
      const x1 = (aLeft ? ar.right : ar.left) - gr.left;
      const y1 = ar.top - gr.top + ar.height * 0.42;
      const x2 = (aLeft ? br.left : br.right) - gr.left;
      const y2 = br.top - gr.top + 6;
      const cx = (x1 + x2) / 2;
      const cy = Math.min(y1, y2) - 24;
      const theme = host.dataset.pmTheme || 'dark';
      const cA = H.elementPaletteFor(H.elementBySymbol(pair[0]), theme);
      const cB = H.elementPaletteFor(H.elementBySymbol(pair[1]), theme);
      const strong = selectedItem?.kind === 'compound';
      svg.innerHTML = `<defs><linearGradient id="agyPmComet" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="${cA}" stop-opacity="${strong ? 0.95 : 0.7}"/><stop offset="50%" stop-color="#FFFFFF" stop-opacity="${strong ? 0.9 : 0.6}"/><stop offset="100%" stop-color="${cB}" stop-opacity="${strong ? 0.95 : 0.78}"/></linearGradient></defs><path d="M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}" fill="none" stroke="url(#agyPmComet)" stroke-width="${strong ? 2.5 : 1.7}" stroke-linecap="round"/><path d="M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}" fill="none" stroke="url(#agyPmComet)" stroke-width="${strong ? 7 : 4.5}" stroke-opacity="0.22" stroke-linecap="round"/><circle cx="${x1}" cy="${y1}" r="${strong ? 4 : 3}" fill="${cA}"/><circle cx="${x2}" cy="${y2}" r="${strong ? 4 : 3}" fill="${cB}"/>`;
      return true;
    }

    function ensureModalShell(host) {
      let modal = host.firstElementChild;
      if (!modal || modal.getAttribute?.('data-testid') !== 'agy-periodic-matrix-modal') {
        modal = document.createElement('div');
        modal.className = 'agy-pm-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('data-testid', 'agy-periodic-matrix-modal');
        host.innerHTML = '';
        host.appendChild(modal);
      }
      return modal;
    }

    function renderModal(snapshot) {
      const host = ensureHost();
      if (!host) return;
      if (!isOpen) {
        host.hidden = true;
        return;
      }
      ensureStyle();
      renderCount += 1;
      lastLitCol = null;
      const theme = detectResolvedTheme(themeOverride || options.periodicMatrixTheme || 'auto');
      host.dataset.pmTheme = theme;
      host.hidden = false;

      const effOpts = effectiveOptionsSnapshot();
      const { catalog, currentLabel } = snapshot || collectLiveCatalog(activeTrigger);
      const allItems = [...catalog.elements, ...catalog.compounds, ...catalog.externals];
      const curKey = selectedFamilyKey && catalog.byFamily.has(selectedFamilyKey)
        ? selectedFamilyKey
        : (H.normalizeModelFamilyKey(currentLabel) && catalog.byFamily.has(H.normalizeModelFamilyKey(currentLabel))
          ? H.normalizeModelFamilyKey(currentLabel)
          : (allItems[0]?.familyKey || ''));
      selectedFamilyKey = curKey;

      const selectedItem = catalog.byFamily.get(curKey) || allItems[0] || {
        familyKey: 'gemini-4-neon',
        kind: 'element',
        element: H.elementBySymbol('Ne'),
        label: currentLabel || 'Gemini 4 Neon',
        shortLabel: 'Neon',
        orderedEfforts: [],
        efforts: new Map(),
        maxTokens: 1000000
      };

      if (!selectedEffort || (selectedItem.orderedEfforts.length && !selectedItem.orderedEfforts.includes(selectedEffort))) {
        let serverDefault = '';
        try {
          serverDefault = H.serverDefaultEffort(adapter?.store?.()?.getState?.()?.userStatus?.cascadeModelConfigData?.groupedModels, selectedItem.defaultOption?.modelId);
        } catch {}
        selectedEffort = H.resolvePeriodicDefaultEffort(selectedItem.orderedEfforts, H.parsePeriodicModelLabel(currentLabel).effort, serverDefault);
      }

      const cid = activeSelector?.conversationId || currentId?.() || '';
      const convState = cid ? stateForConversation?.(cid) : null;
      const liveCw = cid ? adapter?.liveContextUsage?.(cid) : null;
      const reportedMax = Number(convState?.contextWindow?.maxTokens || liveCw?.maxContextTokens) || 0;
      const maxTokens = H.knownPeriodicContextWindowTokens(
        selectedItem.familyKey === H.normalizeModelFamilyKey(currentLabel) ? reportedMax
          : Number(selectedItem.defaultOption?.maxContextTokens || selectedItem.defaultOption?.maxTokens)
      );
      lastRenderedCatalog = catalog;
      lastRenderedItem = selectedItem;
      lastRenderedMaxTokens = maxTokens;

      const usedTokens = selectedItem.familyKey === H.normalizeModelFamilyKey(currentLabel)
        ? (Number(convState?.contextWindow?.usedTokens ?? liveCw?.estimatedTokensUsed) || 0)
        : 0;
      const maxK = Math.max(1, Math.round(maxTokens / 1000));
      const usedK = Math.round(usedTokens / 1000);
      const usedPct = Math.min(100, Math.round((usedTokens / Math.max(1, maxTokens)) * 100));

      const thresholdTok = H.resolveModelAutoCompactThreshold(selectedItem.label, effOpts);
      const thresholdK = Math.round(thresholdTok / 1000);
      const thresholdPct = thresholdTok > 0 ? Math.min(100, Math.round((thresholdTok / Math.max(1, maxTokens)) * 100)) : 0;
      const accent = selectedItem.kind === 'element'
        ? H.elementPaletteFor(selectedItem.element, theme)
        : (selectedItem.kind === 'compound' ? (theme === 'light' ? '#7C3AED' : '#B794F4') : (theme === 'light' ? '#C2653A' : '#E5986E'));
      const symDisplay = selectedItem.element?.sym || (selectedItem.atoms ? selectedItem.atoms.join('+') : selectedItem.shortLabel.slice(0, 2));
      const quotaPct = resolveQuotaPercentForLabel(selectedItem.label, cachedAccountQuota);
      const effortLabels = options.language === 'en' ? EFFORT_LABELS_EN : EFFORT_LABELS_ZH;

      const elementBySym = new Map();
      const additionalModels = [];
      for (const item of catalog.elements) {
        if (!item.element) continue;
        const { sym, p, g } = item.element;
        // A cell can fit only one model. Keep other versions and f-block
        // models selectable in the list instead of covering a previous button.
        if ((p >= 6 && g === 3) || elementBySym.has(sym)) additionalModels.push(item);
        else elementBySym.set(sym, item);
      }

      const q = searchQuery.trim().toLowerCase();
      const visibleElements = H.IUPAC_ELEMENTS.filter(el => el.p <= catalog.maxPeriod && (el.p <= 5 || el.g !== 3 || elementBySym.has(el.sym)));
      const colHeaders = Array.from({ length: 18 }, (_, idx) => `<div class="agy-pm-col-head" style="grid-column:${idx + 1};grid-row:1">${idx + 1}</div>`).join('');

      const cellsHtml = visibleElements.map(el => {
        const modelItem = elementBySym.get(el.sym);
        const hay = [el.sym, el.zh, el.en, String(el.z), modelItem?.label || ''].join(' ').toLowerCase();
        const matchQ = !q || hay.includes(q);
        const dim = !matchQ || (spotlightOnly && !modelItem);
        if (!modelItem) {
          return `<div class="agy-pm-cell" data-hay="${escapeHtml(hay)}" data-dim="${dim}" style="grid-column:${el.g};grid-row:${el.p + 1}" title="${el.z} ${el.sym} ${el.zh} (${el.en})"><span class="agy-pm-num">${el.z}</span><span class="agy-pm-sym">${el.sym}</span><span class="agy-pm-zh">${el.zh}</span></div>`;
        }
        const c = H.elementPaletteFor(el, theme);
        const tTok = H.resolveModelAutoCompactThreshold(modelItem.label, effOpts);
        const tShort = tTok > 0 ? `${H.formatAutoCompactK(tTok)}K` : uiText('关', 'Off');
        const qPct = resolveQuotaPercentForLabel(modelItem.label, cachedAccountQuota);
        const isSel = modelItem.familyKey === selectedItem.familyKey;
        return `<button type="button" class="agy-pm-cell" data-model="true" data-hay="${escapeHtml(hay)}" data-selected="${isSel}" data-dim="${dim}" data-pm-select="${escapeHtml(modelItem.familyKey)}" data-atom-sym="${el.sym}" data-group-col="${el.g}" style="grid-column:${el.g};grid-row:${el.p + 1};--el-c:${c}" title="${escapeHtml(modelItem.label)}"><div class="agy-pm-cell-top"><span class="agy-pm-num">${el.z}</span>${renderQuotaRingSvg(qPct, c, 13)}</div><span class="agy-pm-sym">${el.sym}</span><span class="agy-pm-tag" data-off="${tTok === 0}">${escapeHtml(tShort)}</span></button>`;
      }).join('');

      const presets = resolvedPresetsFor(maxTokens);
      const hadSearch = document.activeElement?.getAttribute?.('data-pm-search') === 'true';
      const searchCaret = hadSearch ? document.activeElement.selectionStart : null;

      const modal = ensureModalShell(host);
      modal.setAttribute('aria-label', uiText('元素周期模型台', 'Periodic Model Matrix'));
      if (typeof modal.style?.setProperty === 'function') modal.style.setProperty('--pm-accent', accent);
      else if (modal.style) modal.style['--pm-accent'] = accent;
      modal.innerHTML = `<header class="agy-pm-head">
          <div class="agy-pm-head-left">
            <div class="agy-pm-kbd">⌥M</div>
            <div>
              <div class="agy-pm-title">${escapeHtml(uiText('元素周期模型台', 'Periodic Model Matrix'))}</div>
              <div class="agy-pm-sub">${escapeHtml(uiText('Google 元素模型自动落位 + 分模型独立自动压缩阈值', 'Auto-mapped IUPAC element matrix with per-model auto-compact thresholds'))}</div>
            </div>
          </div>
          <div class="agy-pm-head-right">
            <button type="button" class="agy-pm-btn" data-active="${spotlightOnly}" data-pm-act="spotlight">${escapeHtml(uiText('仅亮可用元素', 'Active only'))}</button>
            <button type="button" class="agy-pm-btn" data-pm-act="theme">${escapeHtml(theme === 'dark' ? uiText('切浅色玻璃', 'Light glass') : uiText('切暗黑全息', 'Dark glass'))}</button>
            <button type="button" class="agy-pm-btn" data-pm-act="native">${escapeHtml(uiText('原生菜单', 'Native menu'))}</button>
            <button type="button" class="agy-pm-btn" data-pm-act="close">ESC</button>
          </div>
        </header>
        <div class="agy-pm-body">
          <div class="agy-pm-grid" data-pm-grid="true" style="grid-template-rows:18px repeat(${catalog.maxPeriod},66px)">
            ${colHeaders}
            <div class="agy-pm-valley" style="--el-c:${accent}">
              <div class="agy-pm-atom-side">
                ${renderAtomSvg(symDisplay, accent)}
                <div class="agy-pm-specs">
                  <div class="agy-pm-model-name">${escapeHtml(selectedItem.displayLabel || selectedItem.label)}</div>
                  <div class="agy-pm-model-sub">${escapeHtml(selectedItem.element ? `No.${selectedItem.element.z} ${selectedItem.element.zh} (${selectedItem.element.en})` : (selectedItem.kind === 'compound' ? uiText('编排模型', 'Orchestrator') : uiText('非元素周期外域模型', 'External model')))}</div>
                  <div class="agy-pm-kpis">
                    <span class="agy-pm-kpi"><span style="color:var(--pm-faint)">${escapeHtml(uiText('原生压缩线', 'Native ceiling'))}</span><strong>${formatWindowCap(maxK)}</strong></span>
                    ${quotaPct != null ? `<span class="agy-pm-kpi">${renderQuotaRingSvg(quotaPct, accent, 17)}<strong>${quotaPct}%</strong><span style="color:var(--pm-faint)">${escapeHtml(uiText('额度', 'Quota'))}</span></span>` : ''}
                  </div>
                </div>
              </div>
              <div class="agy-pm-compact-card">
                <div class="agy-pm-compact-head">
                  <span class="agy-pm-compact-title">${escapeHtml(uiText('自动压缩阈值', 'Auto-compact at'))}</span>
                  <span class="agy-pm-readout" data-pm-readout="true" data-off="${thresholdTok === 0}">${escapeHtml(thresholdTok > 0 ? `${H.formatAutoCompactK(thresholdTok)}K / ${formatWindowCap(maxK)} (${thresholdPct}%)` : uiText('已关闭', 'Off'))}</span>
                </div>
                <div class="agy-pm-runway">
                  <div class="agy-pm-rail">
                    <div class="agy-pm-used" style="width:${usedPct}%"></div>
                    <div class="agy-pm-zone" data-pm-zone="true" style="left:${thresholdPct}%;${thresholdTok > 0 ? '' : 'display:none'}"></div>
                  </div>
                  <input class="agy-pm-range" data-pm-slider="true" type="range" min="0" max="${maxK}" step="8" value="${Math.min(maxK, thresholdK)}" aria-label="${escapeHtml(uiText('拖动设置自动压缩阈值', 'Auto-compact threshold slider'))}" />
                </div>
                <div class="agy-pm-ticks">
                  <span>0 (${escapeHtml(uiText('关', 'Off'))})</span>
                  <span>${escapeHtml(usedK > 0 ? uiText(`当前已用 ${usedK}K`, `Used ${usedK}K`) : uiText('独立按模型保存', 'Saved per model'))}</span>
                  <span>${formatWindowCap(maxK)}</span>
                </div>
                <div class="agy-pm-presets">
                  ${presets.map(pk => `<button type="button" class="agy-pm-preset" data-active="${Math.abs(thresholdTok - pk) < 2000}" data-pm-preset="${pk}">${pk === 0 ? escapeHtml(uiText('关', 'Off')) : `${H.formatAutoCompactK(pk)}K`}</button>`).join('')}
                  <input class="agy-pm-custom" data-pm-custom="true" type="text" placeholder="200k/50%" value="${thresholdTok > 0 ? `${H.formatAutoCompactK(thresholdTok)}K` : ''}" aria-label="${escapeHtml(uiText('自定义自动压缩阈值', 'Custom auto-compact threshold'))}" />
                </div>
                <div class="agy-pm-note">${escapeHtml(uiText('轮次结束达到阈值时自动执行 /compact', 'Auto-runs /compact at turn end once reached'))}</div>
              </div>
            </div>
            ${cellsHtml}
            <svg class="agy-pm-arc" data-pm-arc="true"></svg>
          </div>
        </div>
        <div class="agy-pm-fblock">
          <div class="agy-pm-fgroup">
            ${catalog.compounds.map(m => {
              const tTok = H.resolveModelAutoCompactThreshold(m.label, effOpts);
              return `<button type="button" class="agy-pm-fpill" data-hay="${escapeHtml((m.label + ' ' + m.shortLabel).toLowerCase())}" data-selected="${m.familyKey === selectedItem.familyKey}" data-pm-select="${escapeHtml(m.familyKey)}" style="--el-c:var(--pm-orch)"><span>✦</span><span>${escapeHtml(m.shortLabel)}</span><span class="agy-pm-fpill-k">${escapeHtml(tTok > 0 ? `${H.formatAutoCompactK(tTok)}K` : uiText('关', 'Off'))}</span></button>`;
            }).join('')}
          </div>
          <div class="agy-pm-fgroup">
            ${[...additionalModels, ...catalog.externals].map(m => {
              const tTok = H.resolveModelAutoCompactThreshold(m.label, effOpts);
              return `<button type="button" class="agy-pm-fpill" data-hay="${escapeHtml((m.label + ' ' + m.shortLabel).toLowerCase())}" data-selected="${m.familyKey === selectedItem.familyKey}" data-pm-select="${escapeHtml(m.familyKey)}" style="--el-c:var(--pm-claude)"><span>${escapeHtml(m.label)}</span><span class="agy-pm-fpill-k">${escapeHtml(tTok > 0 ? `${H.formatAutoCompactK(tTok)}K` : uiText('关', 'Off'))}</span></button>`;
            }).join('')}
          </div>
        </div>
        <footer class="agy-pm-dock">
          <input class="agy-pm-search" data-pm-search="true" type="search" aria-label="${escapeHtml(uiText('搜索元素或模型', 'Find element or model'))}" placeholder="${escapeHtml(uiText('搜索元素或模型', 'Find element or model'))}" value="${escapeHtml(searchQuery)}" />
          <div class="agy-pm-efforts" role="radiogroup" aria-label="${escapeHtml(uiText('推理强度', 'Reasoning effort'))}">
            ${H.PERIODIC_EFFORT_ORDER.filter(eff => eff !== 'xlow' || selectedItem.efforts.has(eff)).map(eff => {
              const ok = selectedItem.orderedEfforts.includes(eff);
              const act = ok && selectedEffort === eff;
              return `<button type="button" class="agy-pm-eff" data-active="${act}" data-pm-effort="${eff}" ${ok ? '' : 'disabled'}>${escapeHtml(effortLabels[eff])}</button>`;
            }).join('')}
          </div>
          <div class="agy-pm-dock-right">
            <button type="button" class="agy-pm-link" data-pm-act="usage">${escapeHtml(uiText('查看用量 ›', 'View usage ›'))}</button>
            <button type="button" class="agy-pm-confirm" data-pm-act="apply" data-testid="agy-periodic-apply">${escapeHtml(uiText(`使用 ${selectedItem.label}`, `Use ${selectedItem.label}`))}</button>
          </div>
        </footer>`;

      if (searchQuery) patchFilterUi(host);
      if (hadSearch) {
        const sb = host.querySelector('[data-pm-search]');
        if (sb) {
          sb.focus();
          if (searchCaret != null) sb.setSelectionRange(searchCaret, searchCaret);
        }
      }
      if (!drawCometArc(host, catalog, selectedItem) && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { if (isOpen) drawCometArc(host, catalog, selectedItem); });
      }
    }

    function applySelectedModel() {
      const { selector, catalog } = collectLiveCatalog(activeTrigger);
      const item = catalog.byFamily.get(selectedFamilyKey);
      if (!item) { openNativeMenu(); return false; }
      const targetOpt = (selectedEffort && item.efforts.get(selectedEffort)) || item.defaultOption;
      const orchOpt = catalog.compounds.find(c => !c.isOrchPlanner)?.defaultOption || null;
      const ok = commitModelSelection(selector, targetOpt, { isOrchPlanner: Boolean(item.isOrchPlanner), orchOption: orchOpt });
      if (ok) closeModal();
      else if (activeTrigger) {
        openNativeMenu();
        notify({ title: uiText('提示', 'Notice'), message: uiText('当前版本未能直接切换，已保留原生菜单入口（点「原生菜单」或按住 Alt 点击切换）。', 'Direct switch unavailable; use Native menu or Alt+Click.'), tag: 'agy-periodic-fallback' });
      }
      return ok;
    }

    function openModal(triggerEl = null) {
      if (disposed) return false;
      const wasOpen = isOpen;
      activeTrigger = triggerEl || (adapter?.dom?.query ? adapter.dom.query('composerTrigger') : document.querySelector?.('[data-testid="model-selector-trigger"]')) || null;
      let snapshot;
      try { snapshot = collectLiveCatalog(activeTrigger); } catch { return false; }
      if (!snapshot.selector || !snapshot.catalog.byFamily.size) return false;
      spotlightOnly = Boolean(options.periodicMatrixSpotlight);
      themeOverride = null;
      searchQuery = '';
      selectedFamilyKey = '';
      selectedEffort = '';
      isDraggingSlider = false;
      lastRules = effectiveOptionsSnapshot();
      lastOptionsSig = effectiveOptionsSignature(lastRules);
      isOpen = true;
      loadQuotaSnapshot();
      const host = ensureHost();
      if (host && !wasOpen) {
        host.classList?.add?.('agy-pm-opening');
        clearTimeout(openingTimer);
        openingTimer = setTimeout(() => { host.classList?.remove?.('agy-pm-opening'); }, 220);
      }
      renderModal(snapshot);
      try { activeSelector?.setIsOpen?.(false); } catch {}
      return true;
    }

    function closeModal() {
      isOpen = false;
      isDraggingSlider = false;
      lastLitCol = null;
      clearTimeout(openingTimer);
      openingTimer = null;
      const host = document.getElementById(HOST_ID);
      if (host) {
        host.classList?.remove?.('agy-pm-opening');
        host.hidden = true;
      }
      checkAllAutoCompacts();
    }

    function openNativeMenu() {
      const target = activeTrigger || document.querySelector?.('[data-testid="model-selector-trigger"]');
      closeModal();
      if (!target) return;
      bypassNativeUntil = Date.now() + 500;
      try { target.click(); } catch {}
    }

    function wireHostEvents(host) {
      host.addEventListener('pointerdown', ev => {
        if (ev.target?.getAttribute?.('data-pm-slider') === 'true') isDraggingSlider = true;
      });
      host.addEventListener('mousedown', ev => {
        if (ev.target?.getAttribute?.('data-pm-slider') === 'true') isDraggingSlider = true;
      });

      host.addEventListener('click', ev => {
        if (ev.target === host) { closeModal(); return; }
        const selBtn = ev.target.closest?.('[data-pm-select]');
        if (selBtn) {
          const nextKey = selBtn.getAttribute('data-pm-select') || '';
          if (nextKey && nextKey !== selectedFamilyKey) {
            selectedFamilyKey = nextKey;
            selectedEffort = '';
            renderModal();
          }
          return;
        }
        const effBtn = ev.target.closest?.('[data-pm-effort]');
        if (effBtn && !effBtn.disabled) {
          selectedEffort = effBtn.getAttribute('data-pm-effort') || '';
          patchEffortUi(host);
          return;
        }
        const presetBtn = ev.target.closest?.('[data-pm-preset]');
        if (presetBtn) {
          const val = Number(presetBtn.getAttribute('data-pm-preset')) || 0;
          updateModelThreshold(selectedFamilyKey, val);
          return;
        }
        const actBtn = ev.target.closest?.('[data-pm-act]');
        if (!actBtn) return;
        const act = actBtn.getAttribute('data-pm-act');
        if (act === 'close') closeModal();
        else if (act === 'apply') applySelectedModel();
        else if (act === 'native') openNativeMenu();
        else if (act === 'spotlight') { spotlightOnly = !spotlightOnly; patchFilterUi(host); }
        else if (act === 'theme') {
          const cur = detectResolvedTheme(themeOverride || options.periodicMatrixTheme || 'auto');
          themeOverride = cur === 'dark' ? 'light' : 'dark';
          renderModal();
        } else if (act === 'usage') {
          closeModal();
          openManagementTab?.('overview');
        }
      });

      host.addEventListener('input', ev => {
        const t = ev.target;
        if (t?.getAttribute?.('data-pm-search') === 'true') {
          searchQuery = t.value;
          patchFilterUi(host);
          return;
        }
        if (t?.getAttribute?.('data-pm-slider') === 'true') {
          const valK = Number(t.value) || 0;
          const valTok = valK > 0 ? Math.max(1000, Math.min(2000000, valK * 1000)) : 0;
          patchThresholdUi(host, selectedFamilyKey, valTok);
        }
      });

      host.addEventListener('change', ev => {
        const t = ev.target;
        if (t?.getAttribute?.('data-pm-slider') === 'true') {
          isDraggingSlider = false;
          const valK = Number(t.value) || 0;
          const valTok = valK > 0 ? Math.max(1000, Math.min(2000000, valK * 1000)) : 0;
          updateModelThreshold(selectedFamilyKey, valTok);
          return;
        }
        if (t?.getAttribute?.('data-pm-custom') === 'true') {
          const maxTokens = lastRenderedMaxTokens || 1000000;
          const parsed = H.parseAutoCompactInput(t.value, maxTokens);
          if (parsed != null) updateModelThreshold(selectedFamilyKey, parsed);
          else patchThresholdUi(host, selectedFamilyKey, H.resolveModelAutoCompactThreshold(lastRenderedItem?.label || '', effectiveOptionsSnapshot()));
        }
      });

      host.addEventListener('mouseover', ev => {
        const btn = ev.target.closest?.('[data-group-col]');
        const col = btn ? Number(btn.getAttribute('data-group-col')) : null;
        if (col === lastLitCol) return;
        lastLitCol = col;
        host.querySelectorAll('.agy-pm-col-head').forEach((el, idx) => { el.dataset.lit = String(col === idx + 1); });
        host.querySelectorAll('.agy-pm-cell:not([data-model="true"])').forEach(el => {
          el.dataset.colLit = String(col != null && Number(el.style.gridColumn) === col);
        });
      });

      host.addEventListener('mouseleave', () => {
        if (lastLitCol === null) return;
        lastLitCol = null;
        host.querySelectorAll('.agy-pm-col-head').forEach(el => { el.dataset.lit = 'false'; });
        host.querySelectorAll('.agy-pm-cell:not([data-model="true"])').forEach(el => { el.dataset.colLit = 'false'; });
      });
    }

    function onDocumentClick(ev) {
      if (disposed || options.enabled === false || options.periodicModelPicker === false) return;
      if (Date.now() < bypassNativeUntil || ev.altKey) return;
      const trigger = ev.target?.closest?.('[data-testid="model-selector-trigger"]');
      if (!trigger) return;
      if (isOpen) closeModal();
      else if (!openModal(trigger)) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
    }

    function onDocumentKeydown(ev) {
      if (disposed || options.enabled === false) return;
      if (isOpen && ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        closeModal();
        return;
      }
      if (options.periodicModelPicker === false) return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const editing = tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable;
      if (!editing && ev.altKey && !ev.ctrlKey && !ev.metaKey && String(ev.key || '').toLowerCase() === 'm') {
        ev.preventDefault();
        if (isOpen) closeModal();
        else if (!openModal(null)) openNativeMenu();
      }
    }

    const onPointerUp = () => {
      if (!isDraggingSlider) return;
      isDraggingSlider = false;
    };
    const onResize = () => {
      if (!isOpen || resizeRaf) return;
      if (typeof requestAnimationFrame === 'function') {
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = null;
          if (isOpen) drawCometArc(document.getElementById(HOST_ID), lastRenderedCatalog, lastRenderedItem);
        });
      } else {
        drawCometArc(document.getElementById(HOST_ID), lastRenderedCatalog, lastRenderedItem);
      }
    };
    if (typeof document?.addEventListener === 'function') {
      document.addEventListener('click', onDocumentClick, true);
      document.addEventListener('keydown', onDocumentKeydown, true);
    }
    if (typeof window?.addEventListener === 'function') {
      window.addEventListener('resize', onResize);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('mouseup', onPointerUp);
    }
    // The core already refreshes the transcript after an agent change. Only a standalone
    // picker needs to sample live usage before that refresh.
    const stopAgentWatch = adapter?.onAgentStateChange?.(() => {
      if (!disposed && !bus.isInstalled?.('chat-flow') && !bus.isInstalled?.('telemetry')) checkAllAutoCompacts();
    });

    function syncOptions() {
      if (disposed) return;
      const next = effectiveOptionsSnapshot();
      const nextSig = effectiveOptionsSignature(next);
      if (nextSig === lastOptionsSig) return;
      const previous = lastRules;
      lastRules = next;
      lastOptionsSig = nextSig;
      if (isOpen && options.periodicModelPicker === false) closeModal();
      if (options.enabled === false) {
        if (isOpen) closeModal();
        return;
      }
      deferIdleAutoCompacts(previous, next);
      if (isOpen && !isDraggingSlider) renderModal();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      if (legacyView && kit.options === legacyView) kit.options = readOptions;
      controllers.delete(kit);
      if (activeController?.dispose === dispose) activeController = null;
      isOpen = false;
      isDraggingSlider = false;
      lastLitCol = null;
      clearTimeout(openingTimer);
      openingTimer = null;
      if (resizeRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(resizeRaf);
      resizeRaf = null;
      pendingReset = null;
      optimisticThresholds.clear();
      autoCompactLedger.clear();
      if (typeof document?.removeEventListener === 'function') {
        document.removeEventListener('click', onDocumentClick, true);
        document.removeEventListener('keydown', onDocumentKeydown, true);
      }
      if (typeof window?.removeEventListener === 'function') {
        window.removeEventListener('resize', onResize);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('mouseup', onPointerUp);
      }
      try { stopAgentWatch?.(); } catch {}
      document.getElementById?.(HOST_ID)?.remove?.();
      document.getElementById?.(STYLE_ID)?.remove?.();
      if (globalThis.__agyPeriodicModels?.dispose === dispose) delete globalThis.__agyPeriodicModels;
    }

    const api = {
      open: openModal,
      close: closeModal,
      isOpen: () => isOpen,
      renderCount: () => renderCount,
      maybeTriggerAutoCompact,
      checkAllAutoCompacts,
      resetThresholds,
      resolveThreshold: label => H.resolveModelAutoCompactThreshold(label, effectiveOptionsSnapshot()),
      syncOptions,
      dispose
    };
    globalThis.__agyPeriodicModels = api;
    return api;
  }

  // Dedicated React component for the Settings Drawer (keeps Hooks off host callbacks).
  function PeriodicSettingsView({ kit, ctx }) {
    const { R, h, text, settingsSection, toggle, labelWithTip, renderNumBox, options, env, UP, TP, Select } = ctx;
    const curDefault = H.resolveModelAutoCompactThreshold('', options);
    const independent = options.autoCompactTokens == null || options.periodicDefaultTokensCustomized === true;
    const modelMap = options.modelAutoCompactMap && typeof options.modelAutoCompactMap === 'object' ? options.modelAutoCompactMap : {};
    const entries = Object.entries(modelMap);
    const fmtK = tok => (tok > 0 ? H.formatAutoCompactK(tok) : '');

    return h(R.Fragment, null,
      settingsSection(text('元素周期模型台', 'Periodic Model Matrix'), h(TP, null,
        toggle('periodicModelPicker', text('启用 18 列元素周期表模型选择器', 'Enable 18-column Periodic Table picker'), text('点击输入框模型胶囊或按 Alt+M 弹出周期表；按住 Alt 点击仍可打开原生菜单。', 'Click composer model pill or press Alt+M to open the matrix; Alt+Click opens native menu.')),
        h(UP, {
          label: text('周期表外观主题', 'Matrix theme'),
          description: text('跟随 Antigravity 深浅色，或固定暗黑全息 / 浅色液态玻璃。', 'Follow Antigravity theme or lock dark obsidian / light liquid glass.'),
          'data-testid': 'agy-setting-row-periodicMatrixTheme',
          rightElement: h(Select, {
            value: options.periodicMatrixTheme || 'auto',
            onChange: periodicMatrixTheme => { void env.change({ periodicMatrixTheme }); },
            label: text('周期表外观主题', 'Matrix theme'),
            testId: 'agy-periodic-matrix-theme',
            items: [
              ['auto', text('跟随界面', 'Follow theme')],
              ['dark', text('暗黑全息', 'Dark obsidian')],
              ['light', text('浅色液态玻璃', 'Light liquid glass')]
            ]
          })
        }),
        toggle('periodicMatrixSpotlight', text('默认聚光灯聚焦可用元素', 'Spotlight active elements by default'), text('打开周期表时自动柔化暂未发布模型的空白元素。', 'Dim unreleased periodic slots when opening the matrix.'))
      )),
      settingsSection(text('分模型自动压缩阈值', 'Per-model auto-compact'), h(TP, null,
        options.autoCompactTokens != null && toggle('periodicDefaultTokensCustomized',
          text('使用模型台的独立默认值', 'Use a separate matrix default'),
          text('关闭后跟随「统计与额度」的阈值。单独配置的模型规则始终优先。', 'Turn off to follow Telemetry. Per-model rules always take priority.')),
        h(UP, {
          label: labelWithTip(text('默认自动压缩阈值', 'Default auto-compact at'), text('未在周期表里单独配置阈值的模型使用此默认值（1 至 2000k，支持 200 / 200k / 50%；填 0 关闭）。', 'Fallback threshold for models without a custom rule (1–2000k or 50%; 0 disables).')),
          description: independent
            ? text('使用模型台的独立默认值。可在周期表里为每个模型单独设置。', 'Uses the picker default. Set per-model rules in the matrix.')
            : text('沿用「统计与额度」的全局阈值。周期表中为模型单独设置的规则优先。', 'Uses the Telemetry threshold unless a model has its own rule.'),
          'data-testid': independent ? 'agy-setting-row-periodicDefaultTokens' : 'agy-setting-row-autoCompactTokens',
          rightElement: renderNumBox({
            keyId: independent ? 'periodicAutoCompactDefault' : 'autoCompactTok',
            displayVal: fmtK(curDefault),
            placeholder: '0',
            unit: curDefault === 0 ? text('k (已关)', 'k (Off)') : 'k',
            ariaLabel: text('默认自动压缩阈值 (k Tokens，填 0 关闭)', 'Default auto-compact threshold (k tokens, 0 for off)'),
            testId: 'agy-auto-compact-tokens-setting',
            onCommit: raw => {
              const state = env.state?.();
              const parsed = H.parseAutoCompactInput(raw, H.knownPeriodicContextWindowTokens(state?.contextWindow?.maxTokens));
              const v = parsed == null ? curDefault : parsed;
              if (v !== curDefault) {
                void env.change(independent
                  ? { periodicDefaultTokens: v, periodicDefaultTokensCustomized: true }
                  : { autoCompactTokens: v });
              }
              return fmtK(v);
            }
          })
        }),
        entries.length > 0 && h(UP, {
          label: text('已单独配置的模型规则', 'Custom per-model rules'),
          description: entries.map(([k, v]) => `${k}: ${v > 0 ? `${H.formatAutoCompactK(v)}K` : text('关', 'Off')}`).join(' / '),
          'data-testid': 'agy-setting-row-modelAutoCompactMap',
          rightElement: h('button', {
            type: 'button',
            className: 'agy-btn-secondary px-2 py-1 rounded text-xs',
            'data-testid': 'agy-periodic-clear-rules',
            onClick: () => activeController?.resetThresholds()
          }, text('清空全部', 'Reset all'))
        })
      ))
    );
  }

  let activeController = null;
  const controllers = new WeakMap();
  const controllerFor = kit => {
    if (!kit) return null;
    let ctrl = controllers.get(kit);
    if (!ctrl) { ctrl = makeController(kit); controllers.set(kit, ctrl); }
    activeController = ctrl;
    return ctrl;
  };

  bus.registerService?.('periodic-models', 'model-auto-compact', { active: () => Boolean(activeController) });
  bus.registerSettingsGroup('periodic-models', {
    id: 'periodic-models',
    order: 45,
    groups: [{
      id: 'periodic-models',
      label: ctx => ctx.text('元素周期模型台', 'Periodic Matrix'),
      render: (kit, ctx) => kit.h(PeriodicSettingsView, { kit, ctx })
    }],
    aliases: ['periodic', 'autoCompact']
  });

  bus.onHook('host.ready', 'periodic-models', (_v, ctx = {}) => { if (ctx.kit) controllerFor(ctx.kit); });
  bus.onHook('options.applied', 'periodic-models', (_v, ctx = {}) => { controllerFor(ctx.kit)?.syncOptions(); });
  bus.onHook('settings.changed', 'periodic-models', (_v, ctx = {}) => { controllerFor(ctx.kit)?.syncOptions(); });
  bus.onHook('state.ingested', 'periodic-models', (_v, ctx = {}) => {
    const ctrl = controllerFor(ctx.kit);
    if (ctrl && ctx.cid && ctx.data) ctrl.maybeTriggerAutoCompact(ctx.cid, ctx.data, null);
  });
  bus.onHook('conversation.refreshed', 'periodic-models', (_v, ctx = {}) => {
    const ctrl = controllerFor(ctx.kit);
    if (!ctrl || !ctx.id) return;
    if (!bus.isInstalled?.('chat-flow') && !bus.isInstalled?.('telemetry')) ctrl.checkAllAutoCompacts();
  });
  bus.onHook('conversation.afterRefresh', 'periodic-models', (_v, ctx = {}) => { controllerFor(ctx.kit)?.checkAllAutoCompacts(); });
  bus.onHook('host.dispose', 'periodic-models', () => { try { activeController?.dispose(); } catch {} activeController = null; });
  bus.track('periodic-models', () => { try { activeController?.dispose(); } catch {} activeController = null; });
})();
