(() => {
  const BUBBLE_PRESETS = { accent: 'var(--primary)', slate: '#52647A', ocean: '#2F6FB8', sage: '#3D7A64', sand: '#9A6B3C', plum: '#6F5A8E' };

  function createOpticsPanels(deps = {}) {
    const R = deps.R || globalThis.React || {};
    const h = deps.h || R.createElement;
    const env = deps.env || {};
    const t = typeof deps.t === 'function' ? deps.t : v => v;
    const Frag = R.Fragment || Symbol.for('react.fragment');
    const useState = R.useState || (init => [typeof init === 'function' ? init() : init, () => {}]);
    const useEffect = R.useEffect || (() => {});
    const useRef = R.useRef || (init => ({ current: init }));
    const optsOf = () => env?.options?.() || {};
    const PRESETS = deps.presets || globalThis.__agyOpticsScenePresets || {};

    const translate = (zhCN, en, ja, yue) => {
      const lang = optsOf().language || 'zh-CN';
      const localization = globalThis.__agyModuleBus?.getService?.('ui-text');
      if (localization?.tr5) return localization.tr5(zhCN, en, ja, yue, lang);
      const tw = str => (typeof globalThis.__agyToZhTw === 'function' ? globalThis.__agyToZhTw(str) : str);
      if (lang === 'en') return en ?? zhCN;
      if (lang === 'ja') return ja ?? en ?? zhCN;
      if (lang === 'ko') return en ?? zhCN;
      if (lang === 'yue') return yue ?? tw(zhCN);
      if (lang === 'zh-TW') return tw(zhCN);
      return zhCN;
    };

    const Uy = deps.Uy || ((props, ...children) => h('button', { type: 'button', ...props }, ...children));
    const TP = deps.TP || (({ children, ...rest }) => h('div', { className: 'agy-card rounded-xl border border-border overflow-hidden divide-y divide-border', ...rest }, children));
    const UP = deps.UP || (({ label, description, rightElement, extraContent, ...rest }) => h('div', { className: 'pt-row p-3', ...rest },
      h('div', null, h('div', null, label), description && h('div', { className: 'pt-muted' }, description), extraContent),
      rightElement));
    const XP = deps.XP || (({ checked, onCheckedChange, ...rest }) => h('input', {
      type: 'checkbox',
      role: 'switch',
      checked: Boolean(checked),
      onChange: e => onCheckedChange?.(Boolean(e?.target?.checked)),
      ...rest
    }));
    const Select = deps.Select || (({ value, onChange, label, items, testId }) => h('select', {
      value: String(value ?? ''),
      'aria-label': t(label),
      'data-testid': testId,
      onChange: e => onChange?.(e?.target?.value)
    }, ...items.map(([k, name]) => h('option', { key: k, value: String(k), 'data-testid': testId ? `${testId}-${k}` : undefined }, t(name)))));
    const section = typeof deps.section === 'function'
      ? deps.section
      : (title, children) => h('section', { className: 'pt-stack' }, h('h3', { className: 'pt-section-title' }, t(title)), children);

    const defaultToggle = (key, label, description) => {
      const opts = optsOf();
      const resolvedLabel = t(label);
      return h(UP, {
        key,
        label: resolvedLabel,
        description,
        descriptionId: description ? `agy-setting-description-${key}` : undefined,
        'data-testid': `agy-setting-row-${key}`,
        rightElement: h(XP, {
          checked: Boolean(opts[key]),
          onCheckedChange: value => { void env?.change?.({ [key]: value }); },
          'aria-label': resolvedLabel,
          'aria-describedby': description ? `agy-setting-description-${key}` : undefined,
          'data-testid': `agy-setting-${key}`
        })
      });
    };
    const toggleRow = (key, label, description) => (
      typeof deps.toggle === 'function' ? deps.toggle(key, label, description) : defaultToggle(key, label, description)
    );
    const selectRow = (key, label, description, items, coerce = v => v) => {
      const opts = optsOf();
      return h(UP, {
        key,
        label: t(label),
        description,
        descriptionId: description ? `agy-setting-description-${key}` : undefined,
        'data-testid': `agy-setting-row-${key}`,
        rightElement: h(Select, {
          value: opts[key],
          onChange: next => { void env?.change?.({ [key]: coerce(next) }); },
          label,
          testId: `agy-setting-${key}`,
          items
        })
      });
    };

    function hslToHex(hDeg, sPct, lPct) {
      const hNorm = ((hDeg % 360) + 360) % 360;
      const s = Math.max(0, Math.min(1, sPct / 100));
      const l = Math.max(0, Math.min(1, lPct / 100));
      const c = (1 - Math.abs(2 * l - 1)) * s;
      const x = c * (1 - Math.abs(((hNorm / 60) % 2) - 1));
      const m = l - c / 2;
      let r = 0, g = 0, b = 0;
      if (hNorm < 60) { r = c; g = x; }
      else if (hNorm < 120) { r = x; g = c; }
      else if (hNorm < 180) { g = c; b = x; }
      else if (hNorm < 240) { g = x; b = c; }
      else if (hNorm < 300) { r = x; b = c; }
      else { r = c; b = x; }
      const toHex = v => Math.round((v + m) * 255).toString(16).padStart(2, '0').toUpperCase();
      return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    }

    function hueNameFor(deg) {
      const d = ((deg % 360) + 360) % 360;
      if (d < 22 || d >= 340) return translate('暮色绯樱', 'Crimson Rose', 'クリムゾン', '暮色緋櫻');
      if (d < 55) return translate('散景流金', 'Amber Bokeh', 'アンバー金', '散景流金');
      if (d < 90) return translate('琥珀暖金', 'Warm Gold', 'ウォームゴールド', '琥珀暖金');
      if (d < 165) return translate('冷翠青岚', 'Jade Mist', 'ジェイドミスト', '冷翠青嵐');
      if (d < 215) return translate('月光冰银', 'Moonlight Ice', 'ムーンライト氷銀', '月光冰銀');
      if (d < 260) return translate('深海雾蓝', 'Ocean Slate', 'オーシャン青灰', '深海霧藍');
      return translate('星云鸢紫', 'Nebula Iris', 'ネビュラ紫', '星雲鳶紫');
    }

    function extractSwatchesFromRgba(data, defaultList) {
      const buckets = Array.from({ length: 12 }, (_, i) => ({ idx: i, weight: 0, hSum: 0, sSum: 0 }));
      for (let i = 0; i + 3 < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const l = (max + min) / 2;
        const d = max - min;
        if (d < 0.05 || l < 0.08 || l > 0.94) continue;
        const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (s < 0.08) continue;
        let hue = 0;
        if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) * 60;
        else if (max === g) hue = ((b - r) / d + 2) * 60;
        else hue = ((r - g) / d + 4) * 60;
        const bIdx = Math.floor(hue / 30) % 12;
        const w = (0.35 + s * 0.65) * (1 - Math.min(0.85, Math.abs(l - 0.56) * 1.4));
        buckets[bIdx].weight += w;
        buckets[bIdx].hSum += hue * w;
        buckets[bIdx].sSum += s * 100 * w;
      }
      const ranked = buckets.filter(b => b.weight > 0.25).sort((a, b) => b.weight - a.weight);
      if (!ranked.length) return defaultList;
      const chosen = [];
      for (const cand of ranked) {
        const hue = cand.hSum / cand.weight;
        if (chosen.every(prev => {
          const diff = Math.abs(prev.hue - hue);
          return Math.min(diff, 360 - diff) >= 28;
        })) {
          chosen.push({ hue, sat: Math.max(44, Math.min(78, cand.sSum / cand.weight)) });
        }
        if (chosen.length >= 3) break;
      }
      while (chosen.length < 3) {
        const base = chosen[0] || { hue: 205, sat: 48 };
        chosen.push({ hue: (base.hue + (chosen.length === 1 ? 145 : 230)) % 360, sat: Math.max(42, base.sat * 0.9) });
      }
      return chosen.map((item, idx) => {
        const partner = chosen[(idx + 1) % chosen.length];
        return {
          label: hueNameFor(item.hue),
          primary: hslToHex(item.hue, item.sat, 72),
          lightPrimary: hslToHex(item.hue, Math.min(82, item.sat + 8), 36),
          aura2: hslToHex(partner.hue, partner.sat, 70),
          lightAura2: hslToHex(partner.hue, Math.min(80, partner.sat + 6), 40)
        };
      });
    }

    async function encodeWallpaperFile(file, fallbackSwatches) {
      if (!file || typeof document === 'undefined') throw new Error('未选择图片');
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('无法读取该图片文件'));
          el.src = url;
        });
        const srcW = Math.max(1, img.naturalWidth || img.width || 1);
        const srcH = Math.max(1, img.naturalHeight || img.height || 1);
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = 48;
        sampleCanvas.height = 48;
        const sCtx = sampleCanvas.getContext('2d');
        sCtx.drawImage(img, 0, 0, 48, 48);
        const sampleBytes = sCtx.getImageData(0, 0, 48, 48).data;
        let lumTotal = 0, lumCount = 0;
        for (let i = 0; i + 3 < sampleBytes.length; i += 4) {
          if (sampleBytes[i + 3] < 64) continue;
          lumTotal += (0.2126 * sampleBytes[i] + 0.7152 * sampleBytes[i + 1] + 0.0722 * sampleBytes[i + 2]) / 255;
          lumCount++;
        }
        const tone = lumCount > 0 && lumTotal / lumCount >= 0.52 ? 'light' : 'dark';
        const swatches = extractSwatchesFromRgba(sampleBytes, fallbackSwatches);

        const encodeAt = (maxEdge, quality) => {
          const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
          const w = Math.max(1, Math.round(srcW * scale));
          const hPx = Math.max(1, Math.round(srcH * scale));
          const cv = document.createElement('canvas');
          cv.width = w;
          cv.height = hPx;
          cv.getContext('2d').drawImage(img, 0, 0, w, hPx);
          let out = cv.toDataURL('image/webp', quality);
          if (!out.startsWith('data:image/webp')) out = cv.toDataURL('image/jpeg', quality);
          return out;
        };

        const portrait = srcH > srcW * 1.05;
        let dataUrl = encodeAt(2560, 0.86);
        if (dataUrl.length > 1_450_000) dataUrl = encodeAt(1920, 0.78);
        if (dataUrl.length > 1_650_000) dataUrl = encodeAt(1600, 0.70);
        return { dataUrl, name: String(file.name || '').replace(/\.[^.]+$/, '').slice(0, 48), tone, portrait, swatches };
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    const themeCatalog = () => [
      ['native', translate('原生跟随', 'Native', 'ネイティブ', '原生跟隨'), translate('恢复客户端系统默认外观', 'Follow client default appearance', 'クライアント標準の外観', '恢復用戶端系統預設外觀')],
      ['obsidian', translate('黑曜冷晶', 'Obsidian Prism', 'オブシディアン', '黑曜冷晶'), translate('深空黑曜与白昼冷晶双模经典', 'Deep obsidian dark and cool crystal daylight', '深空オブシディアンと白昼クリスタル', '深空黑曜與白晝冷晶雙模經典')],
      ['warm', translate('暖炭画册', 'Warm Alabaster', 'ウォーム画集', '暖炭畫冊'), translate('低蓝光暖炭玄岩与暖白宣纸', 'Low-blue warm charcoal and alabaster paper', '低ブルーライト暖炭と暖白紙', '低藍光暖炭玄岩與暖白宣紙')],
      ['terracotta', translate('素烧陶土', 'Borealis Terracotta', 'テラコッタ陶', '素燒陶土'), translate('暖陶米瓷与暗釉暖红陶瓷画室', 'Warm bisque terracotta ceramic studio', '素焼きテラコッタの陶器スタジオ', '暖陶米瓷與暗釉暖紅陶瓷畫室')],
      ['porcelain', translate('素白青瓷', 'Borealis Porcelain', '白磁セラドン', '素白青瓷'), translate('淡雾青瓷与墨玉温润低疲劳配色', 'Calm celadon porcelain and jade slate', '淡霧の青磁と墨玉の穏やかな配色', '淡霧青瓷與墨玉溫潤低疲勞配色')],
      ['lilac', translate('丁香薄荷', 'Borealis Lilac Mint', 'ライラックミント', '丁香薄荷'), translate('浅紫丁香与薄荷清翠双色碰撞', 'Soft lilac ceramic paired with fresh mint', '淡いライラックと爽やかなミント', '淺紫丁香與薄荷清翠雙色碰撞')],
      ['deepnight', translate('深海静夜', 'Borealis Deep Night', 'ディープナイト', '深海靜夜'), translate('晴海微蓝与深海石墨澄净视野', 'Crisp marine daylight and deep graphite night', '澄んだ海色と深海グラファイト', '晴海微藍與深海石墨澄淨視野')]
    ];

    const STAGE_COVERS = {
      obsidian: { light: ['#F1F5FB', '#E2ECF8', '#2563EB', '#7C3AED'], dark: ['#0B0D13', '#151B28', '#669DF6', '#9B72CB'] },
      warm: { light: ['#F5F1E8', '#E9E1D3', '#C25934', '#D97706'], dark: ['#121110', '#1E1B18', '#D97757', '#F0A37E'] },
      terracotta: { light: ['#F5EAE0', '#EBD5C2', '#C25E28', '#E6915C'], dark: ['#1A1412', '#281E1A', '#E6915C', '#F5B88F'] },
      porcelain: { light: ['#EAF4F0', '#D7EBE4', '#1D836B', '#5EC4A6'], dark: ['#101816', '#1B2824', '#5EC4A6', '#9BE2CD'] },
      lilac: { light: ['#F1ECF9', '#E3DAF5', '#7350C4', '#1DA9A0'], dark: ['#161220', '#241D33', '#A98EF5', '#4ECDC4'] },
      deepnight: { light: ['#EAF1F8', '#D8E6F4', '#2B76A8', '#4FC3E8'], dark: ['#0E141E', '#192334', '#4FC3E8', '#9EE0F8'] }
    };

    function renderThemeSceneSvg(key, darkMode = true) {
      const svgProps = { className: 'pt-theme-art', viewBox: '0 0 220 96', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': true };
      if (key === 'native') {
        return h('svg', svgProps,
          h('defs', null, h('linearGradient', { id: 'pt-tg-native', x1: '0', y1: '0', x2: '1', y2: '1' },
            h('stop', { offset: '0%', stopColor: '#E0ECFF' }),
            h('stop', { offset: '48%', stopColor: '#DBEAFE' }),
            h('stop', { offset: '52%', stopColor: '#172033' }),
            h('stop', { offset: '100%', stopColor: '#0B1120' }))),
          h('rect', { width: 220, height: 96, fill: 'url(#pt-tg-native)' }),
          h('circle', { cx: 48, cy: 24, r: 28, fill: '#3B82F6', opacity: 0.22 }));
      }
      const cover = STAGE_COVERS[key];
      if (cover) {
        const [bg0, bg1, orb1, orb2] = darkMode ? cover.dark : cover.light;
        const gradId = `pt-tg-${key}-${darkMode ? 'd' : 'l'}`;
        return h('svg', svgProps,
          h('defs', null, h('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '1', y2: '1' },
            h('stop', { offset: '0%', stopColor: bg0 }),
            h('stop', { offset: '100%', stopColor: bg1 }))),
          h('rect', { width: 220, height: 96, fill: `url(#${gradId})` }),
          h('circle', { cx: 52, cy: 18, r: 46, fill: orb1, opacity: darkMode ? 0.24 : 0.18 }),
          h('circle', { cx: 178, cy: 22, r: 38, fill: orb2, opacity: darkMode ? 0.18 : 0.14 }));
      }
      return h('svg', svgProps,
        h('defs', null, h('linearGradient', { id: 'pt-tg-custom', x1: '0', y1: '0', x2: '1', y2: '1' },
          h('stop', { offset: '0%', stopColor: '#0F172A' }),
          h('stop', { offset: '55%', stopColor: '#1E293B' }),
          h('stop', { offset: '100%', stopColor: '#172554' }))),
        h('rect', { width: 220, height: 96, fill: 'url(#pt-tg-custom)' }),
        h('circle', { cx: 158, cy: 24, r: 16, fill: '#96BCD8', opacity: 0.32 }),
        h('circle', { cx: 52, cy: 34, r: 22, fill: '#E6B580', opacity: 0.22 }));
    }

    function ThemeGallery({ inDrawer = false } = {}) {
      const opts = optsOf();
      const current = opts.themePalette || 'native';
      const helpers = globalThis.__agyOpticsHelpers || {};
      const swatches = helpers.themeSwatches || {};
      const atmospheres = helpers.themeAtmospheres || {};
      const defaultWpSwatches = helpers.defaultWallpaperSwatches || [
        { label: translate('月光冰银', 'Moonlight Ice', 'ムーンライト氷銀', '月光冰銀'), primary: '#96BCD8', lightPrimary: '#1D4ED8', aura2: '#E6B580', lightAura2: '#D97706' },
        { label: translate('散景流金', 'Amber Bokeh', 'アンバー金', '散景流金'), primary: '#E8B77D', lightPrimary: '#B45309', aura2: '#8EB4D0', lightAura2: '#0284C7' },
        { label: translate('深海雾蓝', 'Ocean Slate', 'オーシャン青灰', '深海霧藍'), primary: '#6BA3CC', lightPrimary: '#0369A1', aura2: '#C8A882', lightAura2: '#92400E' }
      ];
      const [wpState, setWpState] = useState(() => helpers.getLiveWallpaper?.() || { hasWallpaper: false, dataUrl: '', name: '', swatches: [] });
      const [busy, setBusy] = useState(false);
      const [uploadErr, setUploadErr] = useState('');
      const fileRef = useRef(null);

      useEffect(() => {
        const unsub = helpers.subscribeWallpaper?.(next => setWpState(next));
        if (!helpers.getLiveWallpaper?.()?.hasWallpaper && typeof env?.request === 'function') {
          Promise.resolve(env.request('optics.wallpaperGet', {}))
            .then(res => {
              if (res?.hasWallpaper && res.dataUrl) {
                helpers.setLiveWallpaper?.(res);
                setWpState(res);
              }
            })
            .catch(() => {});
        }
        return () => { unsub?.(); };
      }, []);

      const applyThemeKey = key => {
        const lightPresetPatch = key === 'obsidian'
          ? { lightThemePreset: 'crystal' }
          : (key === 'warm' ? { lightThemePreset: 'alabaster' } : {});
        void env?.change?.({
          ...PRESETS.native,
          userBubbleTint: false,
          themePalette: key,
          ...lightPresetPatch,
          composerRestyle: key !== 'native'
        });
      };

      const handlePickFile = async e => {
        const file = e?.target?.files?.[0];
        if (e?.target) e.target.value = '';
        if (!file) return;
        setBusy(true);
        setUploadErr('');
        try {
          const encoded = await encodeWallpaperFile(file, defaultWpSwatches);
          const saved = typeof env?.request === 'function'
            ? await env.request('optics.wallpaperSet', encoded)
            : { hasWallpaper: true, ...encoded, updatedAt: Date.now() };
          helpers.setLiveWallpaper?.(saved);
          setWpState(saved);
          void env?.change?.({
            ...PRESETS.native,
            userBubbleTint: false,
            themePalette: 'custom',
            wallpaperSwatch: 0,
            wallpaperFit: 'auto',
            wallpaperPosY: 50,
            wallpaperOpacity: Math.max(78, Number(opts.wallpaperOpacity) || 78),
            composerRestyle: true
          });
        } catch (err) {
          setUploadErr(err?.message || translate('图片上传失败', 'Failed to load image', '画像の読み込みに失敗しました', '圖片上傳失敗'));
        } finally {
          setBusy(false);
        }
      };

      const handleClearWallpaper = async () => {
        if (busy) return;
        setBusy(true);
        setUploadErr('');
        try {
          if (typeof env?.request === 'function') await env.request('optics.wallpaperClear', {});
          const empty = { hasWallpaper: false, dataUrl: '', name: '', swatches: [], updatedAt: 0 };
          helpers.setLiveWallpaper?.(empty);
          setWpState(empty);
          if (current === 'custom') applyThemeKey('native');
        } catch (err) {
          setUploadErr(err?.message || translate('清除壁纸失败', 'Failed to clear wallpaper', '壁紙の削除に失敗しました', '清除壁紙失敗'));
        } finally {
          setBusy(false);
        }
      };

      const wpSwatches = wpState.swatches?.length ? wpState.swatches : defaultWpSwatches;
      const activeSwatchIdx = Math.min(wpSwatches.length - 1, Math.max(0, Number(opts.wallpaperSwatch) || 0));
      const activeWpSwatch = wpSwatches[activeSwatchIdx] || defaultWpSwatches[0];
      const wpOpacity = Math.min(100, Math.max(15, Number(opts.wallpaperOpacity ?? 78)));
      const wpBlur = Math.min(32, Math.max(0, Number(opts.wallpaperBlur ?? 0)));
      const wpFit = opts.wallpaperFit || 'auto';
      const wpPosY = Math.min(100, Math.max(0, Number(opts.wallpaperPosY ?? 50)));
      const effectiveContain = wpFit !== 'cover';

      const hostIsDark = typeof document === 'undefined'
        ? true
        : (Boolean(document.documentElement?.classList?.contains?.('dark'))
          || (!document.documentElement?.classList?.contains?.('light')
            && !document.documentElement?.classList?.contains?.('theme-light')
            && !document.body?.classList?.contains?.('light')
            && !document.body?.classList?.contains?.('theme-light')));

      const cards = [
        ...themeCatalog().map(([key, name, sub]) => {
          const pal = swatches[key] || {};
          const [lightBg, darkBg] = pal['--background'] || ['#F8FAFC', '#13161C'];
          const [lightSb, darkSb] = pal['--sidebar'] || ['#F1F5F9', '#0D1015'];
          const [lightCard, darkCard] = pal['--card'] || ['#FFFFFF', '#1B1F27'];
          const [lightFg, darkFg] = pal['--foreground'] || ['#0F172A', '#F1F5F9'];
          const [lightAccent, darkAccent] = pal['--primary'] || ['#2563EB', '#3B82F6'];
          const [lightAura, darkAura] = atmospheres[key] || [lightAccent, darkAccent];
          const useLightMini = !hostIsDark;
          const miniBg = useLightMini ? lightBg : darkBg;
          const miniSb = useLightMini ? lightSb : darkSb;
          const miniCard = useLightMini ? lightCard : darkCard;
          const miniFg = useLightMini ? lightFg : darkFg;
          const miniAccent = useLightMini ? lightAccent : darkAccent;
          const miniMain = `color-mix(in srgb,${miniBg} 90%,transparent)`;
          const dot1 = useLightMini ? lightSb : darkBg;
          const dot2 = useLightMini ? lightAccent : darkAccent;
          const dot3 = useLightMini ? lightAura : darkAura;
          const isAct = current === key;
          return h('button', {
            key,
            type: 'button',
            className: 'pt-prism-preset pt-theme-card',
            'aria-pressed': isAct,
            'data-testid': `agy-theme-${key}`,
            onClick: () => applyThemeKey(key)
          },
          h('span', { className: 'pt-theme-stage', 'aria-hidden': true },
            renderThemeSceneSvg(key, !useLightMini),
            h('span', { className: 'pt-theme-mode-pill' },
              h('span', { className: 'pt-theme-mode-dot', style: { background: lightBg } }),
              h('span', { className: 'pt-theme-mode-dot', style: { background: darkBg } })),
            h('span', { className: 'pt-theme-mini-win', style: { '--mc-accent': miniAccent, '--mc-card': miniCard, '--mc-fg': miniFg } },
              h('span', { className: 'pt-theme-mini-sb', style: { background: miniSb, color: miniFg } },
                h('span', { className: 'pt-theme-mini-dots' }, h('i'), h('i'), h('i')),
                h('span', { className: 'pt-theme-mini-sbar', 'data-sel': 'true' }),
                h('span', { className: 'pt-theme-mini-sbar' })),
              h('span', { className: 'pt-theme-mini-main', style: { background: miniMain } },
                h('span', { className: 'pt-theme-mini-bubble' }),
                h('span', { className: 'pt-theme-mini-lines' }, h('i'), h('i')),
                h('span', { className: 'pt-theme-mini-comp' }, h('i', { className: 'pt-theme-mini-send' }))))),
          h('span', { className: 'pt-theme-meta' },
            h('span', { className: 'pt-theme-meta-row' },
              h('span', { className: 'pt-prism-preset-title' }, name),
              isAct
                ? h('span', { className: 'pt-theme-check', 'aria-hidden': true }, '✓')
                : h('span', { className: 'pt-theme-dots', 'aria-hidden': true },
                    h('i', { style: { background: dot1 } }),
                    h('i', { style: { background: dot2 } }),
                    h('i', { style: { background: dot3 } }))),
            h('span', { className: 'pt-theme-sub' }, sub)));
        }),
        (() => {
          const isAct = current === 'custom';
          const hasImg = Boolean(wpState.hasWallpaper && wpState.dataUrl);
          const customTitle = hasImg
            ? translate('我的壁纸', 'My Wallpaper', 'マイ壁紙', '我的壁紙')
            : translate('自定义壁纸', 'Custom Wallpaper', 'カスタム壁紙', '自訂壁紙');
          const customSub = hasImg
            ? translate('已自动吸取画面光影配色', 'Auto-extracted palette active', '画像から配色を自動抽出済み', '已自動吸取畫面光影配色')
            : translate('点击上传高清图片生成专属主题', 'Upload an HD image to generate theme', '高画質画像をアップロードしてテーマ作成', '點擊上傳高清圖片產生專屬主題');
          return h('button', {
            key: 'custom',
            type: 'button',
            className: 'pt-prism-preset pt-theme-card',
            'aria-pressed': isAct,
            'data-testid': 'agy-theme-custom',
            onClick: () => {
              applyThemeKey('custom');
              if (!hasImg) fileRef.current?.click?.();
            }
          },
          h('span', {
            className: 'pt-theme-stage',
            'aria-hidden': true,
            style: hasImg ? {
              backgroundImage: `url("${wpState.dataUrl}")`,
              backgroundSize: effectiveContain ? 'contain' : 'cover',
              backgroundPosition: `center ${effectiveContain ? 50 : wpPosY}%`,
              backgroundRepeat: 'no-repeat'
            } : undefined
          },
            !hasImg && renderThemeSceneSvg('custom'),
            h('span', { className: 'pt-theme-mode-pill' }, hasImg ? 'HD' : translate('上传图片', 'Upload', '画像追加', '上傳圖片')),
            h('span', { className: 'pt-theme-mini-win', style: { '--mc-accent': activeWpSwatch.primary, '--mc-card': '#131C26', '--mc-fg': '#EFF5FA' } },
              h('span', { className: 'pt-theme-mini-sb', style: { background: 'rgba(8,12,18,.74)', color: '#EFF5FA' } },
                h('span', { className: 'pt-theme-mini-dots' }, h('i'), h('i'), h('i')),
                h('span', { className: 'pt-theme-mini-sbar', 'data-sel': 'true' }),
                h('span', { className: 'pt-theme-mini-sbar' })),
              h('span', { className: 'pt-theme-mini-main', style: { background: 'rgba(12,17,24,.56)' } },
                h('span', { className: 'pt-theme-mini-bubble' }),
                h('span', { className: 'pt-theme-mini-lines' }, h('i'), h('i')),
                h('span', { className: 'pt-theme-mini-comp' }, h('i', { className: 'pt-theme-mini-send' }))))),
          h('span', { className: 'pt-theme-meta' },
            h('span', { className: 'pt-theme-meta-row' },
              h('span', { className: 'pt-prism-preset-title' }, customTitle),
              isAct
                ? h('span', { className: 'pt-theme-check', 'aria-hidden': true }, '✓')
                : h('span', { className: 'pt-theme-dots', 'aria-hidden': true },
                    h('i', { style: { background: '#0C1219' } }),
                    h('i', { style: { background: activeWpSwatch.primary } }),
                    h('i', { style: { background: activeWpSwatch.aura2 } }))),
            h('span', { className: 'pt-theme-sub' }, customSub)));
        })()
      ];

      const studioBox = h('div', {
        className: 'pt-wp-studio',
        'data-inside-card': inDrawer ? undefined : 'true',
        'data-testid': 'agy-custom-wallpaper-panel'
      },
      h('div', { className: 'pt-wp-top' },
        h('div', { style: { minWidth: 0, flex: 1 } },
          h('div', { style: { fontSize: '12.5px', fontWeight: 600, color: 'var(--foreground)' } },
            translate('自定义高清图片主题', 'Custom HD Image Theme', 'カスタム高画質壁紙テーマ', '自訂高清圖片主題')),
          h('div', { className: 'pt-muted', style: { marginTop: 2 } },
            translate('支持 PNG / JPG / WebP，本地离线保存并自动吸取画面光影主色', 'PNG / JPG / WebP saved locally with automatic palette extraction', 'PNG / JPG / WebP をローカル保存し配色を自動抽出', '支援 PNG / JPG / WebP，本機離線儲存並自動吸取畫面光影主色'))),
        h('div', { className: 'pt-wp-actions' },
          h('input', {
            ref: fileRef,
            type: 'file',
            accept: 'image/png,image/jpeg,image/webp,image/gif',
            style: { display: 'none' },
            'data-testid': 'agy-wallpaper-file-input',
            onChange: handlePickFile
          }),
          h('button', {
            type: 'button',
            className: 'pt-wp-btn',
            disabled: busy,
            'data-testid': 'agy-wallpaper-upload-btn',
            onClick: () => fileRef.current?.click?.()
          }, busy
            ? translate('处理中…', 'Processing…', '処理中…', '處理中…')
            : (wpState.hasWallpaper
                ? translate('＋ 上传新图', '+ Replace Image', '+ 画像変更', '＋ 上傳新圖')
                : translate('＋ 上传图片', '+ Upload Image', '+ 画像を選択', '＋ 上傳圖片'))),
          wpState.hasWallpaper && h('button', {
            type: 'button',
            className: 'pt-wp-btn pt-wp-btn-ghost',
            disabled: busy,
            'data-testid': 'agy-wallpaper-clear-btn',
            onClick: handleClearWallpaper
          }, translate('清除', 'Clear', 'クリア', '清除')))),
      uploadErr && h('div', { className: 'pt-wp-err', role: 'alert' }, uploadErr),
      (wpState.hasWallpaper || current === 'custom') && h(Frag, null,
        h('div', { className: 'pt-wp-swatches' },
          h('span', { style: { fontSize: '11.5px', color: 'var(--secondary-foreground)' } },
            translate('智能吸色', 'Extracted accents', '自動抽出カラー', '智慧吸色')),
          h('div', { className: 'pt-wp-pills', role: 'group', 'aria-label': translate('智能吸色', 'Extracted accents', '自動抽出カラー', '智慧吸色') },
            ...wpSwatches.slice(0, 3).map((sw, idx) => h('button', {
              key: idx,
              type: 'button',
              className: 'pt-wp-pill',
              'aria-pressed': activeSwatchIdx === idx && current === 'custom',
              'data-testid': `agy-wallpaper-swatch-${idx}`,
              onClick: () => {
                void env?.change?.({
                  ...(current === 'custom' ? {} : { ...PRESETS.native, userBubbleTint: false, themePalette: 'custom', composerRestyle: true }),
                  wallpaperSwatch: idx
                });
              }
            },
            h('i', { style: { background: sw.primary } }),
            sw.label || `#${idx + 1}`)))),
        h('div', { className: 'pt-wp-swatches' },
          h('span', { style: { fontSize: '11.5px', color: 'var(--secondary-foreground)' } },
            translate('画幅铺放', 'Image fit', '表示モード', '畫幅鋪放')),
          h('div', { className: 'pt-wp-pills', role: 'group', 'aria-label': translate('画幅铺放', 'Image fit', '表示モード', '畫幅鋪放') },
            ...[
              ['auto', translate('智能居中', 'Auto fit', '自動中央', '智慧置中')],
              ['contain', translate('完整显示', 'Full photo', '全体表示', '完整顯示')],
              ['cover', translate('铺满屏幕', 'Fill screen', '画面いっぱい', '鋪滿螢幕')]
            ].map(([fitKey, fitLabel]) => h('button', {
              key: fitKey,
              type: 'button',
              className: 'pt-wp-pill',
              'aria-pressed': wpFit === fitKey,
              'data-testid': `agy-wallpaper-fit-${fitKey}`,
              onClick: () => { void env?.change?.({ wallpaperFit: fitKey }); }
            }, fitLabel)))),
        h('label', { className: 'pt-wp-slider-row' },
          h('span', null, translate('壁纸显影度', 'Vividness', '壁紙の鮮明さ', '壁紙顯影度')),
          h('input', {
            type: 'range',
            min: 15,
            max: 100,
            step: 1,
            value: wpOpacity,
            className: 'pt-wp-range',
            'data-testid': 'agy-wallpaper-opacity',
            onChange: e => { void env?.change?.({ wallpaperOpacity: Number(e?.target?.value) || 78 }); }
          }),
          h('span', { className: 'pt-wp-val' }, `${wpOpacity}%`)),
        !effectiveContain && h('label', { className: 'pt-wp-slider-row' },
          h('span', null, translate('上下位置', 'Vertical align', '上下位置', '上下位置')),
          h('input', {
            type: 'range',
            min: 0,
            max: 100,
            step: 1,
            value: wpPosY,
            className: 'pt-wp-range',
            'data-testid': 'agy-wallpaper-pos-y',
            onChange: e => { void env?.change?.({ wallpaperPosY: Number(e?.target?.value ?? 50) }); }
          }),
          h('span', { className: 'pt-wp-val' }, `${wpPosY}%`)),
        h('label', { className: 'pt-wp-slider-row' },
          h('span', null, translate('背景柔焦度', 'Backdrop blur', '背景ぼかし', '背景柔焦度')),
          h('input', {
            type: 'range',
            min: 0,
            max: 32,
            step: 1,
            value: wpBlur,
            className: 'pt-wp-range',
            'data-testid': 'agy-wallpaper-blur',
            onChange: e => { void env?.change?.({ wallpaperBlur: Number(e?.target?.value) || 0 }); }
          }),
          h('span', { className: 'pt-wp-val' }, `${wpBlur} px`))));

      const gridEl = h('div', {
        className: 'pt-theme-grid',
        'data-in-drawer': inDrawer ? 'true' : undefined,
        'data-testid': 'agy-setting-row-themePalette'
      }, ...cards);

      if (inDrawer) {
        return h('div', { className: 'pt-theme-wrap' }, gridEl, studioBox);
      }
      return section(
        translate('主题', 'Themes', 'テーマ', '主題'),
        h(TP, null, gridEl, studioBox)
      );
    }

    function ScenePresetBar() {
      const opts = optsOf();
      const presets = [
        ['native', translate('原生清爽', 'Native Clean', 'ネイティブ', '原生清爽'), translate('恢复默认视觉与动效，保留账号与代理', 'Reset visuals and motion while keeping accounts and proxy', 'アカウントとプロキシを残して外観を初期化', '還原預設視覺同動效，保留帳號同代理')],
        ['ultra', translate('完整光效', 'Ultra Optics', 'フル光学', '完整光效'), translate('深空黑曜、水波试管、流式墨迹与像素伙伴', 'Obsidian, water vial, stream ink, and pixel companions', 'オブシディアン、バイアル、インク演出を有効化', '深空黑曜、水波試管、流式墨跡同像素夥伴')],
        ['focus', translate('专注编码', 'Focus Coding', '集中コーディング', '專注寫碼'), translate('深色护眼、顺滑光标与代码折叠 diff 预览', 'Dark low-distraction palette, smooth caret, and inline diff', '低刺激ダーク配色と滑らかカーソル、折りたたみ', '深色護眼、順滑游標同程式碼折疊差異預覽')],
        ['eco', translate('静默省电', 'Silent Eco', '省電力エコ', '靜默省電'), translate('关闭高耗能动画，保持 0fps 静默', 'Disable animations for 0fps idle power', 'アニメーションを停止し 0fps 省電力化', '關閉高耗能動畫，保持 0fps 靜默')]
      ];
      const matchesPreset = patch => Object.entries(patch).every(([k, v]) => opts[k] === v);
      return section(
        translate('场景预设', 'Scene presets', 'シーンプリセット', '場景預設'),
        h(TP, { 'data-testid': 'agy-scene-preset-bar' },
          h('div', { className: 'pt-prism-presets' }, ...presets.map(([key, title, desc]) => {
            const patch = PRESETS[key] || {};
            const isActive = Object.keys(patch).length > 0 && matchesPreset(patch);
            return h('button', {
              key,
              type: 'button',
              className: 'pt-prism-preset',
              'aria-pressed': isActive,
              'data-testid': `agy-scene-preset-${key}`,
              onClick: () => { void env?.change?.({ ...patch }); }
            },
            h('span', { className: 'pt-prism-preset-title' }, title),
            h('span', { className: 'pt-prism-preset-desc' }, desc));
          }))
        )
      );
    }

    function opticsThemeRows() {
      return [
        selectRow('lightThemePreset',
          translate('浅色画布预设', 'Light theme preset', 'ライトテーマプリセット', '淺色畫布預設'),
          translate('浅色模式下切换冷晶或暖白画册底色。', 'Choose Crystal Day or Alabaster Paper when in light mode.', 'ライトモード時の背景色を選択します。', '淺色模式底下切換白晝冷晶或者暖白畫冊底色。'),
          [['crystal', translate('白昼冷晶', 'Crystal Day', 'クリスタル', '白晝冷晶')], ['alabaster', translate('暖白画册', 'Alabaster Paper', 'アラバスター', '暖白畫冊')]]),
        selectRow('accentTone',
          translate('强调色调', 'Accent tone', 'アクセントカラー', '強調色調'),
          translate('自定义全局焦点与高亮主色。', 'Customize primary accent hue for focus and highlights.', 'フォーカスと強調表示のメインカラーを設定します。', '自訂全域焦點同高亮主色。'),
          [['follow', translate('跟随主题', 'Follow theme', 'テーマ準拠', '跟隨主題')], ['cobalt', translate('钴蓝', 'Cobalt', 'コバルト', '鈷藍')], ['iris', translate('鸢尾紫', 'Iris', 'アイリス', '鳶尾紫')], ['amber', translate('琥珀金', 'Amber', 'アンバー', '琥珀金')], ['mono', translate('极简黑白', 'Monochrome', 'モノクロ', '極簡黑白')]]),
        selectRow('cornerStyle',
          translate('圆角风格', 'Corner style', '角丸スタイル', '圓角風格'),
          translate('调整卡片与输入框的几何圆角曲率。', 'Adjust corner radius across cards and composer.', 'カードや入力欄の角丸を調整します。', '調整卡片同輸入框嘅幾何圓角曲率。'),
          [['sharp', translate('锐利方角', 'Sharp (4px)', 'シャープ', '銳利方角')], ['balanced', translate('均衡圆角', 'Balanced', 'バランス', '均衡圓角')], ['soft', translate('柔和圆润', 'Soft (16px)', 'ソフト', '柔和圓潤')]]),
        selectRow('codeFont',
          translate('代码字体', 'Code font', 'コードフォント', '程式碼字體'),
          translate('指定代码块与内联代码的等宽字体。', 'Choose monospace font family for code blocks and inline code.', 'コード表示用の等幅フォントを選択します。', '指定程式碼區塊同行內程式碼嘅等寬字體。'),
          [['default', translate('系统默认', 'Default', 'デフォルト', '系統預設')], ['jetbrains', 'JetBrains Mono'], ['sfmono', 'SF Mono'], ['fira', 'Fira Code']]),
        toggleRow('codeLigatures',
          translate('启用代码连字', 'Code ligatures', 'コードリガチャ', '啟用程式碼連字'),
          translate('开启等宽字体的编程符号连字渲染。', 'Enable programming ligatures in code blocks.', 'コードブロックで合字表示を有効にします。', '開啟等寬字體嘅編程符號連字渲染。')),
        toggleRow('fontSmoothing',
          translate('字体抗锯齿平滑', 'Font smoothing', 'フォントスムージング', '字體抗鋸齒平滑'),
          translate('在 macOS 上启用灰阶抗锯齿渲染（外接低分屏可关闭还原系统默认锐度）。', 'Use grayscale font antialiasing on macOS; turn off for sharper strokes on non-Retina displays.', 'macOS でフォントのグレースケールアンチエイリアスを有効にします。', '喺 macOS 啟用灰階抗鋸齒渲染（外接低分屏可關閉）。')),
        selectRow('ambientIntensity',
          translate('环境光效强度', 'Ambient intensity', 'アンビエント光強度', '環境光效強度'),
          translate('控制面板与边缘光学层的环境光浓度。', 'Control ambient optical glow opacity across surfaces.', '環境光エフェクトの強さを調整します。', '控制面板同邊緣光學層嘅環境光濃度。'),
          [[0, translate('0% (关闭)', '0% (Off)', '0% (オフ)', '0% (關閉)')], [35, translate('35% (轻柔)', '35% (Subtle)', '35% (控えめ)', '35% (輕柔)')], [70, translate('70% (均衡)', '70% (Balanced)', '70% (標準)', '70% (均衡)')], [100, translate('100% (饱满)', '100% (Full)', '100% (最大)', '100% (飽滿)')]],
          Number),
        toggleRow('composerRestyle',
          translate('重塑输入框玻璃质感', 'Restyle composer card', '入力欄の光学リスタイル', '重塑輸入框玻璃質感'),
          translate('为对话输入框添加细腻层次边框与透光阴影。', 'Apply refined surface elevation and subtle border polish to composer.', '入力カードに立体的な境界線と陰影を適用します。', '為對話輸入框加上細膩層次邊框同透光陰影。')),
        selectRow('placeholderStyle',
          translate('输入框占位提示风格', 'Placeholder style', 'プレースホルダー表示', '輸入框佔位提示風格'),
          translate('切换原生提示词或简洁工作台提示语。', 'Switch between native composer placeholder or clean Studio copy.', '入力欄のガイド文言を切り替えます。', '切換原生提示語或者簡潔工作台提示語。'),
          [['native', translate('原生提示', 'Native', 'ネイティブ', '原生提示')], ['studio', translate('工作台风格', 'Studio', 'スタジオ', '工作台風格')]]),
        selectRow('logoInk',
          translate('首页标志着色', 'Home greeting logo ink', 'ホームロゴ配色', '首頁標誌著色'),
          translate('调整首页欢迎图标使用强调色或前景色。', 'Choose accent color or foreground ink for the home greeting mark.', 'ホーム画面のロゴにアクセント色または前景色を使用します。', '調整首頁歡迎圖示用強調色定前景色。'),
          [['accent', translate('强调色', 'Accent', 'アクセント', '強調色')], ['foreground', translate('前景色', 'Foreground', '前景色', '前景色')]])
      ];
    }

    function opticsSidebarRows() {
      return [
        toggleRow('sidebarCompact',
          translate('紧凑侧栏会话行', 'Compact sidebar rows', 'サイドバー行をコンパクト化', '緊湊側欄會話行'),
          translate('收紧左侧栏会话列表行高至 26px，容纳更多历史对话。', 'Tighten sidebar conversation row height to 26px.', 'サイドバーの会話行の高さを 26px に詰めます。', '收緊左側欄會話清單行高至 26px，容納更多對話。')),
        toggleRow('sidebarNavFold',
          translate('折叠次要侧栏导航', 'Fold secondary nav items', '補助ナビを折りたたむ', '折疊次要側欄導航'),
          translate('将自动化与自定义等低频入口收纳为可展开开关。', 'Fold secondary nav items while keeping New Chat and Antigravity Max visible.', '新規チャットと Antigravity Max 以外の項目を折りたたみます。', '將自動化同自訂等入口收納為可展開開關。')),
        toggleRow('sidebarTitleMarquee',
          translate('侧栏超长标题悬停滚动与丝滑折叠', 'Sidebar title marquee & project fold', 'サイドバー長文スクロールと折りたたみ演出', '側欄超長標題懸停滾動同絲滑折疊'),
          translate('仅在指针悬停溢出标题时平滑滚动展示全文，并为虚拟列表项目收放补充剪裁过渡。', 'Smoothly scroll truncated sidebar titles on hover and animate virtualized project expand/collapse.', 'ホバー時に長いタイトルをスクロールし、プロジェクト開閉を滑らかにします。', '滑鼠指住超長標題時平滑滾動顯示全文，並為項目收放補上過渡動畫。'))
      ];
    }

    function opticsContextStyleRow() {
      return selectRow('contextStyle',
        translate('上下文指示器样式', 'Context indicator style', 'コンテキスト表示形式', '上下文指示器樣式'),
        translate('在经典上下文圆环与物理水波试管之间切换。', 'Switch between classic context ring and shallow-water physics vial.', 'クラシックリングと物理ウォーターバイアルを切り替えます。', '喺經典上下文圓環同物理水波試管之間切換。'),
        [['ring', translate('圆环', 'Ring', 'リング', '圓環')], ['vial', translate('水波试管', 'Water Vial', '水波バイアル', '水波試管')]]);
    }

    function opticsMotionRows() {
      return [
        selectRow('motionLevel',
          translate('动效物理等级', 'Motion choreography level', 'モーションレベル', '動效物理等級'),
          translate('控制动画平滑度与物理粒子响应强度；静止后自动回归 0fps。', 'Control motion richness; all engines automatically sleep at 0fps when idle.', '動きの強度を設定します。待機時は自動で 0fps になります。', '控制動畫平滑度同物理粒子響應強度；靜止後自動回歸 0fps。'),
          [['off', translate('关闭', 'Off', 'オフ', '關閉')], ['subtle', translate('轻微缓动', 'Subtle', '控えめ', '輕微緩動')], ['standard', translate('标准动效', 'Standard', '標準', '標準動效')], ['ultra', translate('极致流光', 'Ultra', 'ウルトラ', '極致流光')]]),
        selectRow('targetFps',
          translate('目标帧率上限', 'Target FPS cap', '目標フレームレート上限', '目標幀率上限'),
          translate('限制物理动画最高帧率；设为 0 时跟随系统原生调度。', 'Cap animation loop FPS; set 0 for native scheduling.', 'アニメーションの上限 FPS を制限します（0 でネイティブ）。', '限制動畫最高幀率；設為 0 時跟隨系統調度。'),
          [[60, '60 FPS'], [120, '120 FPS'], [180, '180 FPS'], [0, translate('跟随系统', 'Native', 'ネイティブ', '跟隨系統')]],
          Number),
        toggleRow('smoothCaret',
          translate('丝滑光标跟随', 'Smooth gliding caret', 'スムースキャレット', '絲滑游標跟隨'),
          translate('为输入框光标增加轻量平滑插值跟随，停顿 600ms 后自动休眠。', 'Render a soft gliding caret overlay in the composer that sleeps after 600ms idle.', '入力欄のカーソル移動を滑らかに補間します。', '為輸入框游標加上輕量平滑跟隨，停頓后自動休眠。')),
        selectRow('scrollBottomMotion',
          translate('回到底部滚动动效', 'Scroll-to-bottom motion', '最下部スクロール演出', '回到底部捲動動效'),
          translate('拦截回底按钮，提供约 260ms 惯性顺滑滚动，手动滚轮立即让步。', 'Use fast inertial glide when jumping to bottom, yielding immediately on wheel.', '最下部移動を滑らかな慣性スクロールにします。', '攔截回底按鈕，提供慣性順滑捲動，手動滾輪即時讓步。'),
          [['native', translate('原生跳底', 'Native', 'ネイティブ', '原生跳底')], ['smooth', translate('顺滑惯性', 'Smooth', 'スムーズ', '順滑慣性')]]),
        toggleRow('streamInk',
          translate('流式墨迹渐现', 'Streaming ink fade', 'ストリーミングインク演出', '流式墨跡漸現'),
          translate('基于 CSS Highlights 实现零 DOM 拆分的流式生成文字 5 阶渐现。', 'Use CSS Highlights for 5-stage fade-in during streaming without splitting DOM nodes.', 'DOM を分割せず CSS Highlights で生成文字を段階表示します。', '透過 CSS Highlights 實現零 DOM 拆分流式漸現。')),
        toggleRow('convAura',
          translate('会话状态边缘光晕', 'Conversation edge aura', '会話ステータス光輪', '會話狀態邊緣光暈'),
          translate('在等待审批、异常报错或后台完成时呈现柔和三态边缘光晕。', 'Show subtle semantic edge glow for waiting, error, and background-done states.', '承認待ちやエラー、完了を画面端の光で通知します。', '喺等待審批、錯誤或背景完成時顯示柔和邊緣光暈。')),
        toggleRow('prismRim',
          translate('棱镜指针边缘高光', 'Prism rim highlight', 'プリズムリムハイライト', '稜鏡指標邊緣高光'),
          translate('指针靠近输入框边缘时呈现细腻径向光斑，移开后归零休眠。', 'Subtle radial border sheen tracking pointer proximity on composer card.', 'ポインタに反応する微細な境界ハイライトを表示します。', '滑鼠靠近輸入框邊緣時呈現微細光斑，移開即休眠。')),
        toggleRow('composerBeamGlow',
          translate('执行中输入框呼吸流光', 'Composer processing glow', '実行中の入力欄ビーム演出', '執行中輸入框呼吸流光'),
          translate('将「动效物理等级」设为轻微缓动或更高，智能体运行时输入框就会显示流光。', 'Set the motion level to Subtle or higher to show a glow in the composer while the agent is active.', 'モーションレベルを「控えめ」以上にすると、エージェント実行中に入力欄が光ります。', '將「動效物理等級」設為輕微緩動或以上，智能體運行嗰陣輸入框就會顯示流光。')),
        toggleRow('homeRipple',
          translate('首页字符波纹矩阵', 'Home dot-matrix ripple', 'ホームドット波紋', '首頁字元波紋矩陣'),
          translate('在首页空白区域点击可激发字符点阵扩散波纹，1.2s 后自动静默。', 'Interactive character ripple canvas on Home that settles to 0fps after 1.2s.', 'ホーム画面のクリックで広がるドット波紋を描画します。', '喺首頁空白位點擊可激發字元點陣波紋，完畢後自動靜默。')),
        selectRow('mascotMode',
          translate('像素桌宠伙伴', 'Pixel companions', 'ピクセルコンパニオン', '像素桌寵夥伴'),
          translate('在主输入框上沿停驻可拖拽叠叠乐的像素小蟹或小紫猫，弹窗出现时自动避让。', 'Anchor draggable pixel companions atop composer; auto-peeks behind open menus.', '入力欄上部にドラッグ可能なドット絵マスコットを配置します。', '喺主輸入框邊緣放置可拖曳疊疊樂像素夥伴，選單彈出時自動讓位。'),
          [['off', translate('关闭', 'Off', 'オフ', '關閉')], ['crab', translate('像素蟹 Clawd', 'Pixel Crab Clawd', 'ピクセルカニ Clawd', '像素蟹 Clawd')], ['cat', translate('小紫猫', 'Purple Cat', 'パープルキャット', '小紫貓')], ['pack', translate('全家福叠叠乐', 'Companion Pack', 'コンパニオンパック', '全家福疊疊樂')]])
      ];
    }

    function OpticsSettingsSection() {
      return h('div', { className: 'pt-stack', 'data-testid': 'agy-optics-settings-section' },
        h(ThemeGallery),
        section(
          translate('外观与光学主题', 'Appearance & Optical Theme', '外観と光学テーマ', '外觀與光學主題'),
          h(TP, null, ...opticsThemeRows(), ...opticsSidebarRows())
        ),
        section(
          translate('动效、水波与像素伙伴', 'Motion, Optics & Companions', 'モーション・光学・コンパニオン', '動效、水波同像素夥伴'),
          h(TP, null, opticsContextStyleRow(), ...opticsMotionRows())
        )
      );
    }

    return {
      SCENE_PRESETS: PRESETS,
      ThemeGallery,
      ScenePresetBar,
      OpticsSettingsSection,
      opticsThemeRows,
      opticsSidebarRows,
      opticsContextStyleRow,
      opticsMotionRows
    };
  }

  // Context vial breakdown, exposed to other plugins as the generic "context-vial" service.
  function vialProps(env, lastExecution, data, source) {
    const cw = data?.contextWindow || {}, stats = data?.telemetry || {};
    const compact = () => {
      const composer = source?.closest?.('.surface-composer-card');
      if (!composer || !env.adapter.getComposerText || !env.adapter.setComposerText) return;
      if (env.adapter.getComposerText(composer)?.trim()) {
        env.notify({ title: env.uiText('请先处理输入框草稿', 'Keep or clear your current draft first'), tag: 'agy-vial-draft' });
        return;
      }
      env.adapter.setComposerText(composer, '/compact');
    };
    const norm = value => String(value || '').trim().toLowerCase();
    const systemNames = new Set(['system', 'system prompt', 'rules', 'skills', 'memory', 'memories', 'memory files', '系统提示', '规则', '技能', '记忆文件']);
    const messageNames = new Set(['messages', 'chat messages', 'conversation', 'user', 'assistant', 'input', 'input context', '输入上下文', '消息']);
    const toolNames = new Set(['tools', 'tool', 'system tools', 'mcp', 'mcp tools', 'plugins', 'subagents', '工具', '系统工具', 'mcp 工具', '插件', '子智能体']);
    let systemTokens = 0, messageTokens = 0, toolTokens = 0;
    for (const row of cw.categories || []) {
      if (!row) continue;
      const key = norm(row.key), label = norm(row.label);
      if (key === 'free' || row.tone === 'free') continue;
      const count = Number(row.tokens) || 0;
      if (systemNames.has(key) || systemNames.has(label)) systemTokens += count;
      else if (messageNames.has(key) || messageNames.has(label)) messageTokens += count;
      else if (toolNames.has(key) || toolNames.has(label)) toolTokens += count;
    }
    return {
      usedTokens: cw.usedTokens, maxTokens: cw.maxTokens, percent: cw.usedPercent,
      streaming: lastExecution?.conversationId === data?.conversationId && [2, 4].includes(lastExecution?.status),
      systemTokens, messageTokens, toolTokens,
      tps: stats.latestTps ?? stats.tps, ttftMs: stats.avgTtftMs, onCompact: compact
    };
  }

  function createOpticsController(env) {
    let optics = null, lastExecution = null, lastExecutionKey;
    const opticsOptions = () => ({ ...env.options(), contextStyle: 'ring' });
    const ensureOptics = () => {
      if (!optics && typeof globalThis.__agyCreateOptics === 'function') {
        optics = globalThis.__agyCreateOptics({ ...env, options: opticsOptions });
      }
      return optics;
    };
    const syncBubbleTint = opts => {
      const active = Boolean(opts.enabled && opts.userBubbleTint);
      env.document.documentElement.toggleAttribute('data-agy-user-bubble', active);
      if (active) {
        const tint = opts.userBubblePreset === 'custom'
          ? (/^#[0-9a-fA-F]{6}$/.test(opts.userBubbleColor || '') ? opts.userBubbleColor : '#2F75C3')
          : (BUBBLE_PRESETS[opts.userBubblePreset] || 'var(--primary)');
        env.document.documentElement.style?.setProperty?.('--agy-bubble-tint', tint);
      } else {
        env.document.documentElement.style?.removeProperty?.('--agy-bubble-tint');
      }
    };
    const service = {
      props: (data, source) => vialProps(env, lastExecution, data, source),
      mount: (element, props) => ensureOptics()?.mountPopoverVial(element, props)
    };
    const offService = globalThis.__agyModuleBus?.registerService?.('optics', 'context-vial', service);
    return {
      syncOptions() {
        const opts = env.options() || {};
        ensureOptics();
        optics?.sync(opticsOptions(), lastExecution);
        syncBubbleTint(opts);
      },
      syncExecution(execution) {
        lastExecution = execution;
        const key = JSON.stringify([execution?.conversationId, execution?.status, execution?.live?.waiting, Boolean(execution?.live?.errorText || execution?.live?.genError), execution?.live?.lastCase]);
        if (key === lastExecutionKey) return;
        lastExecutionKey = key;
        optics?.sync(opticsOptions(), execution);
      },
      dispose() {
        try { offService?.(); } catch {}
        try { optics?.dispose(); } catch {}
        optics = null;
        env.document.documentElement.removeAttribute?.('data-agy-user-bubble');
        env.document.documentElement.style?.removeProperty?.('--agy-bubble-tint');
      }
    };
  }

  globalThis.__agyCreateOpticsPanels = createOpticsPanels;

  const bus = globalThis.__agyModuleBus;
  if (bus) {
    bus.registerSettingsGroup('optics', {
      id: 'optics',
      order: 50,
      groups: [{
        id: 'main',
        label: '',
        render: (kit, ctx) => {
          const panels = createOpticsPanels({
            R: ctx.R, h: ctx.h, env: ctx.env, t: ctx.t,
            section: ctx.settingsSection, Select: ctx.Select, TP: ctx.TP, UP: ctx.UP,
            toggle: ctx.toggle, presets: globalThis.__agyOpticsScenePresets
          });
          return panels.ThemeGallery({ inDrawer: true });
        }
      }]
    });
    bus.registerController('optics', { id: 'main', create: createOpticsController });
  }
})();
