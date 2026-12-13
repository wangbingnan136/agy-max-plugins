(() => {
  const LANGUAGE_ITEMS = Object.freeze([
    ['zh-CN', '简体中文'],
    ['zh-TW', '繁體中文'],
    ['yue', '粵語（香港）'],
    ['en', 'English'],
    ['ja', '日本語'],
    ['ko', '한국어']
  ]);

  const isCustomizationsRoute = () => {
    const p = String(globalThis.location?.pathname || '');
    return p === '/customizations' || p.startsWith('/customizations/');
  };

  function createI18nController(env) {
    const h = env.h;
    function MarketplaceTranslateToggle() {
      const options = env.options();
      const isZhUi = !['en', 'ja'].includes(options.language);
      const active = Boolean(options.enabled && options.marketplaceTranslate && isZhUi);
      const label = active ? env.uiText('译 中文', '中文') : (isZhUi ? env.uiText('译 原文', 'EN') : '中文');
      const tip = active
        ? env.uiText('已开启市场动态汉化，点击切换显示英文原文', 'Click to show original English descriptions')
        : env.uiText('点击将市场与详情中的英文介绍自动翻译为中文', 'Translate Marketplace descriptions into Chinese');
      return h('button', {
        type: 'button',
        'data-testid': 'agy-marketplace-translate-toggle',
        'aria-pressed': active,
        title: tip,
        onClick: () => {
          if (active) void env.change({ marketplaceTranslate: false });
          else if (!isZhUi) void env.change({ language: 'zh-CN', marketplaceTranslate: true });
          else void env.change({ marketplaceTranslate: true });
        },
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '28px',
          padding: '0 10px',
          borderRadius: '8px',
          fontSize: '12px',
          fontWeight: 500,
          lineHeight: 1,
          cursor: 'pointer',
          userSelect: 'none',
          whiteSpace: 'nowrap',
          transition: 'background-color 140ms ease, color 140ms ease, border-color 140ms ease',
          border: active ? '1px solid color-mix(in srgb, var(--primary) 38%, var(--border))' : '1px solid var(--border)',
          background: active ? 'color-mix(in srgb, var(--primary) 12%, var(--card))' : 'var(--card)',
          color: active ? 'var(--foreground)' : 'var(--muted-foreground)'
        }
      },
        h('span', {
          'aria-hidden': 'true',
          style: {
            width: '6px',
            height: '6px',
            borderRadius: '999px',
            background: active ? 'var(--primary)' : 'var(--muted-foreground)',
            opacity: active ? 1 : 0.45
          }
        }),
        h('span', null, label)
      );
    }

    const applyLocalization = () => {
      const options = env.options();
      const localizer = globalThis.__agyLocalization || (globalThis.__agyLocalization = globalThis.__agyI18n?.localizer?.());
      localizer?.configureMarketplace?.({
        enabled: Boolean(options.enabled && options.marketplaceTranslate),
        translateBatch: texts => env.request('marketplace.translate', { texts })
      });
      localizer?.apply(options.enabled ? options.language : 'en', options.enabled);
    };

    return {
      syncOptions: applyLocalization,
      syncDom() {
        // The old core re-applied localization on every mount; keep that so route changes take effect.
        applyLocalization();
        const options = env.options();
        if (!options.enabled || !isCustomizationsRoute()) {
          env.dropRoot('marketplace-i18n-toggle');
          return;
        }
        const mpBrowseTab = env.document.querySelector('[data-testid="plugins-tab-browse"],[data-testid="plugins-tab-installed"]');
        const mpTabBar = mpBrowseTab?.parentElement;
        const mpHeaderRight = mpTabBar?.parentElement;
        if (mpBrowseTab && mpTabBar && mpHeaderRight) {
          env.renderRoot('marketplace-i18n-toggle', mpHeaderRight, mpTabBar, mpBrowseTab, h(MarketplaceTranslateToggle), 'marketplace-toggle', `${options.language}|${options.marketplaceTranslate}`);
          return;
        }
        const detailH1 = env.document.querySelector('.agy-sheet h1');
        const detailHeader = detailH1?.closest?.('.justify-between');
        const detailActions = detailHeader?.lastElementChild;
        if (detailH1 && detailActions && detailActions !== detailH1 && !detailActions.contains?.(detailH1)) {
          env.renderRoot('marketplace-i18n-toggle', detailActions, detailActions.firstChild, detailH1, h(MarketplaceTranslateToggle), 'marketplace-toggle', `${options.language}|${options.marketplaceTranslate}|detail`);
        }
      },
      dispose() {
        env.dropRoot('marketplace-i18n-toggle');
        try { globalThis.__agyLocalization?.dispose(); } catch {}
        delete globalThis.__agyLocalization;
      }
    };
  }

  const bus = globalThis.__agyModuleBus;
  if (!bus) return;
  bus.registerController('i18n', { id: 'main', create: createI18nController });
  bus.registerSettingsGroup('i18n', {
    id: 'i18n',
    order: 40,
    groups: [{
      id: 'main',
      label: '',
      render: (kit, ctx) => ctx.settingsSection(ctx.text('界面语言与市场汉化', 'Language & Marketplace i18n'), ctx.h(ctx.TP, null,
        ctx.h(ctx.UP, {
          label: ctx.t('语言'),
          description: ctx.text('切换插件面板与客户端常用菜单的显示语言。', 'Switch display language for panels and common menus.'),
          'data-testid': 'agy-setting-row-language',
          rightElement: ctx.h(ctx.Select, {
            value: ctx.options.language,
            onChange: language => { void ctx.env.change({ language }); },
            label: '语言',
            testId: 'agy-language-select',
            items: LANGUAGE_ITEMS
          })
        }),
        ctx.toggle('marketplaceTranslate', ctx.text('翻译插件市场内容', 'Translate Marketplace catalog'), ctx.text('自动将市场中的英文插件描述译为中文，保留原名。', 'Auto-translate English Marketplace descriptions into Chinese.'))))
    }]
  });
})();
