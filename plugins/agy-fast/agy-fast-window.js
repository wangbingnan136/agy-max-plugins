(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus) return;
  let host;
  bus.onHook('host.ready', 'agy-fast', (_, { kit }) => { host = kit; });
  bus.onHook('host.dispose', 'agy-fast', () => { host = null; });
  bus.onHook('agy-fast.cleanup', 'agy-fast', (_, { message }) => {
    host?.notify?.()?.({ title: host.uiText('agy-fast 卸载提示', 'Managed agy-fast cleanup'), message });
  });
  bus.registerSettingsGroup('agy-fast', {
    id: 'agy-fast',
    order: 90,
    groups: [{
      id: 'main',
      label: '',
      render: (kit, ctx) => ctx.settingsSection(
        kit.text('agy-fast 加速引擎', 'agy-fast accelerator'),
        kit.h(ctx.TP, null,
          ctx.toggle(
            'agyFast',
            kit.text('托管的 agy-fast 加速引擎', 'Managed agy-fast accelerator'),
            kit.text('启用批量检索、大纲提取与多文件原子修改加速（由 agy-fast 托管版插件提供）。', 'Deploy the managed agy-fast batched search, outlines, and atomic multi-edits (from the Managed agy-fast plugin).'),
            kit.text('显著减少工具往返延迟与额度开销；关闭后新会话立即停用。', 'Cuts tool round-trip latency and quota usage; takes effect on new sessions when toggled off.')
          ))
      )
    }]
  });
})();
