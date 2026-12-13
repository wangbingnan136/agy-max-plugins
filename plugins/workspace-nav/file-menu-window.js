(() => {
  // File/image context menus, file-tree actions and remote download cards for the workspace plugin.
  globalThis.__agyCreateWorkspaceMenus = function createWorkspaceMenus(env) {
    const R = env.R, h = env.h;
    const adapter = env.adapter, request = env.request;
    const uiText = env.uiText, t = env.t;
    const options = () => env.options() || {};
    const signalController = new AbortController();
    let disposed = false;

    // Window kind is a plugin-provided capability; a window without that service is local.
    const isSshWindow = () => Boolean(globalThis.__agyModuleBus?.getService?.('window-kind')?.isSsh?.());

    let activeMenuCleanup = null;
    function showContextMenu(render, source, testId) {
      activeMenuCleanup?.();
      const host = document.createElement('div');
      host.dataset.agyPowertoolsRoot = 'file-menu';
      document.body.appendChild(host);
      const root = ReactDOM.createRoot(host);
      const menuController = new AbortController();
      let closed = false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        menuController.abort();
        if (activeMenuCleanup === cleanup) activeMenuCleanup = null;
        setTimeout(() => { root.unmount(); host.remove(); }, 0);
      };
      activeMenuCleanup = cleanup;
      document.addEventListener('keydown', e => { if (e.key === 'Escape') cleanup(); }, { capture: true, signal: menuController.signal });
      document.addEventListener('scroll', e => { if (!e.target?.closest?.(`[data-testid="${testId}"],[data-testid="context-menu-submenu-popup"]`)) cleanup(); }, { capture: true, signal: menuController.signal });
      window.addEventListener('resize', cleanup, { signal: menuController.signal });
      window.addEventListener('blur', cleanup, { signal: menuController.signal });
      const menu = render(cleanup);
      const sourceEl = source || document.querySelector('[data-testid="conversation-view"],a[href="/customizations"]') || document.body.firstElementChild;
      const tree = sourceEl ? adapter.wrap(menu, sourceEl) : menu;
      root.render(tree);
    }
    function closeContextMenu() {
      activeMenuCleanup?.();
      activeMenuCleanup = null;
    }

    // Download progress: one card per download in the bottom-right corner, fed by the host through __agyDownloadProgress.
    const downloads = new Map();
    let downloadBox = null;
    const fmtBytes = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${Math.round(n)} B`;
    const fmtSeconds = s => s < 60 ? uiText(`${Math.ceil(s)} 秒`, `${Math.ceil(s)}s`) : uiText(`${Math.ceil(s / 60)} 分钟`, `${Math.ceil(s / 60)} min`);
    globalThis.__agyDownloadProgress = ({ id, received = 0, total = 0 } = {}) => {
      const entry = downloads.get(id);
      if (!entry) return;
      const rate = received / Math.max(0.5, (Date.now() - entry.startedAt) / 1000);
      const pct = total > 0 ? Math.min(99, Math.floor(received / total * 100)) : null;
      entry.bar.style.width = pct == null ? '100%' : `${pct}%`;
      entry.bar.style.opacity = pct == null ? '0.35' : '1';
      entry.text.textContent = pct == null
        ? uiText(`已收到 ${fmtBytes(received)}，${fmtBytes(rate)}/s`, `${fmtBytes(received)} received, ${fmtBytes(rate)}/s`)
        : `${pct}%，${fmtBytes(received)} / ${fmtBytes(total)}，${fmtBytes(rate)}/s` + (rate > 0 ? uiText(`，剩余约 ${fmtSeconds((total - received) / rate)}`, `, about ${fmtSeconds((total - received) / rate)} left`) : '');
    };
    function startDownloadCard(id, name) {
      if (!downloadBox?.isConnected) {
        downloadBox = document.createElement('div');
        downloadBox.setAttribute('data-agy-powertools-root', 'download-progress');
        downloadBox.setAttribute('role', 'status');
        Object.assign(downloadBox.style, { position: 'fixed', right: '16px', bottom: '16px', zIndex: '2147482500', display: 'flex', flexDirection: 'column', gap: '8px', width: '320px', pointerEvents: 'none' });
        document.body.appendChild(downloadBox);
      }
      const row = document.createElement('div');
      row.setAttribute('data-testid', 'agy-download-progress');
      Object.assign(row.style, { pointerEvents: 'auto', padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--popover, var(--card, var(--background)))', backdropFilter: 'blur(18px)', color: 'var(--foreground)', fontSize: '12px', lineHeight: '1.45', boxShadow: '0 10px 30px rgba(0,0,0,0.25)' });
      const title = document.createElement('div');
      Object.assign(title.style, { fontWeight: '600', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
      title.textContent = uiText(`正在下载 ${name}`, `Downloading ${name}`);
      const track = document.createElement('div');
      Object.assign(track.style, { height: '4px', margin: '7px 0 5px', borderRadius: '99px', background: 'var(--secondary)', overflow: 'hidden' });
      const bar = document.createElement('div');
      Object.assign(bar.style, { height: '100%', width: '0%', background: 'var(--primary)', transition: 'width 0.4s ease' });
      const text = document.createElement('div');
      Object.assign(text.style, { color: 'var(--muted-foreground)', fontSize: '11.5px' });
      text.textContent = uiText('正在连接服务器…', 'Connecting to the server…');
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = uiText('取消', 'Cancel');
      cancel.setAttribute('data-testid', 'agy-download-cancel');
      cancel.setAttribute('aria-label', uiText(`取消下载 ${name}`, `Cancel downloading ${name}`));
      Object.assign(cancel.style, { float: 'right', marginLeft: '8px', padding: '1px 8px', border: '1px solid var(--border)', borderRadius: '6px', background: 'transparent', color: 'var(--foreground)', font: 'inherit', fontSize: '11.5px', cursor: 'pointer' });
      cancel.addEventListener('click', () => {
        cancel.disabled = true;
        text.textContent = uiText('正在取消…', 'Cancelling…');
        void request('file.downloadCancel', { progressId: id }).catch(() => {});
      });
      track.appendChild(bar);
      row.append(cancel, title, track, text);
      downloadBox.appendChild(row);
      downloads.set(id, { bar, text, startedAt: Date.now() });
      // The outcome stays on the card for a while: the app's own toast is not shown in every window.
      return (outcome, detail) => {
        downloads.delete(id);
        cancel.remove();
        title.textContent = outcome === 'done' ? uiText('下载完成', 'Downloaded') : outcome === 'cancelled' ? uiText(`已取消下载 ${name}`, `Cancelled ${name}`) : uiText(`下载失败 ${name}`, `Download failed: ${name}`);
        text.textContent = detail || '';
        text.style.userSelect = 'text';
        text.style.overflowWrap = 'anywhere';
        if (outcome !== 'done') text.style.color = outcome === 'failed' ? 'var(--error, #ef4444)' : 'var(--muted-foreground)';
        bar.style.width = '100%';
        bar.style.opacity = '1';
        bar.style.background = outcome === 'done' ? 'var(--success, #16a34a)' : outcome === 'failed' ? 'var(--error, #ef4444)' : 'var(--muted-foreground)';
        setTimeout(() => { row.remove(); if (!downloadBox?.childElementCount) downloadBox?.remove(); }, outcome === 'done' ? 8000 : outcome === 'cancelled' ? 3000 : 15000);
      };
    }
    async function downloadRemoteFile(uri, isDirectory = false, source) {
      const name = (() => { try { return decodeURIComponent(String(uri).split('/').filter(Boolean).pop() || ''); } catch { return ''; } })() + (isDirectory ? '.zip' : '');
      const progressId = `dl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const finish = startDownloadCard(progressId, name);
      try {
        // The 6 h ceiling covers multi-GB files on slow links; the card's Cancel stops it sooner.
        const res = await request('file.download', { uri, isDirectory: Boolean(isDirectory), source, progressId }, { timeoutMs: 6 * 3600 * 1000 });
        finish('done', uiText(`已保存到 ${res?.path || '下载文件夹'}`, `Saved to ${res?.path || 'Downloads'}`));
        env.notify?.({ title: uiText('已下载到本机', 'Downloaded'), message: res?.path || '', tag: 'agy-file-download' });
      } catch (error) {
        const cancelled = /已取消下载/.test(error.message);
        finish(cancelled ? 'cancelled' : 'failed', cancelled ? '' : error.message);
        if (!cancelled) env.notify?.({ title: uiText('下载失败', 'Download failed'), message: error.message, tag: 'agy-file-download' });
      }
    }

    function FileContextMenu({ x, y, uri, isDirectory = false, source: sourceEl, onClose }) {
      const [open, setOpen] = R.useState(false);
      R.useLayoutEffect(() => { setOpen(true); }, []);
      const attachToChat = async () => {
        onClose();
        try {
          const res = await request('file.attach', { uri, isDirectory: Boolean(isDirectory) });
          await adapter.attachFileToComposer?.(res, sourceEl);
        } catch (error) {
          env.notify?.({ title: t('引用到输入框失败'), message: error.message, tag: 'agy-file-action-error' });
        }
      };
      const runAction = async (method, errorKey, successKey) => {
        onClose();
        try {
          const res = await request(method, { uri });
          if (successKey) env.notify?.({ title: t(successKey), message: res?.path || '', tag: 'agy-file-action-ok' });
        } catch (error) {
          env.notify?.({ title: t(errorKey), message: error.message, tag: 'agy-file-action-error' });
        }
      };
      const copyPath = async () => {
        onClose();
        try {
          const res = await request('file.path', { uri });
          await env.writeClipboardText?.(res.path);
          env.notify?.({ title: t('已复制文件路径'), message: res.path, tag: 'agy-file-action-ok' });
        } catch (error) {
          env.notify?.({ title: t('复制路径失败'), message: error.message, tag: 'agy-file-action-error' });
        }
      };
      const item = (testId, icon, label, onClick) => h(KC, { asChild: true }, h(GC, {
        icon: h(dq, { name: icon, size: 16, className: 'shrink-0 text-secondary-foreground' }),
        'data-testid': testId,
        onClick: () => { void onClick(); }
      }, label));
      return h(HC, {
        open,
        onOpenChange: next => { if (!next) onClose(); },
        placement: 'bottom-start',
        disableMobileSheet: true
      },
        h(IC, { asChild: true }, h('span', {
          'aria-hidden': true,
          style: { position: 'fixed', left: x, top: y, width: 1, height: 1, pointerEvents: 'none' }
        })),
        h(JC, { className: '!w-52', arrowNavigable: true, 'data-testid': 'agy-file-context-menu', role: 'menu' },
          item('agy-file-attach-chat', 'attach_file', t('引用到输入框'), attachToChat),
          ...(isSshWindow() ? [
            item('agy-file-download', 'download', isDirectory ? uiText('下载为 ZIP', 'Download as ZIP') : uiText('下载', 'Download'), () => { onClose(); return downloadRemoteFile(uri, isDirectory); })
          ] : [
            item('agy-file-open-editor', 'code', uiText('在编辑器中打开', 'Open in editor'), () => runAction('file.openEditor', '在编辑器中打开失败')),
            item('agy-file-open-default', 'open_in_new', t('用默认应用打开'), () => runAction('file.open', '打开文件失败')),
            item('agy-file-open-folder', 'folder_open', t('打开所在文件夹'), () => runAction('file.reveal', '打开文件夹失败')),
            item('agy-file-copy-file', 'file_copy', t('复制文件'), () => runAction('file.copy', '复制文件失败', '已复制文件'))
          ]),
          item('agy-file-copy-path', 'link', t('复制路径'), copyPath)));
    }
    // Images the user sent or the agent showed; icons and file links keep their own menus.
    function chatImage(target) {
      if (!target?.closest?.('[data-testid="user-input-step"],[data-testid="agent-response"]') || target.closest('[data-uri^="file://"],a[href^="file://"]')) return null;
      const img = target.closest('img') || target.closest('[data-testid="user-message-media-scroll"] button, [data-testid="agy-inline-image-chip"]')?.querySelector?.('img');
      const src = String(img?.currentSrc || img?.getAttribute?.('src') || '').trim();
      return src && !src.includes('/symbols-icons/') ? img : null;
    }
    const imagePng = img => new Promise((resolve, reject) => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width || 0; canvas.height = img.naturalHeight || img.height || 0;
      if (!canvas.width || !canvas.height) { reject(new Error(uiText('图片尚未加载完成', 'The image has not loaded yet'))); return; }
      try { canvas.getContext('2d').drawImage(img, 0, 0); canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(uiText('图片导出失败', 'Could not export the image'))), 'image/png'); } catch (error) { reject(error); }
    });
    async function imageFile(img) {
      let blob = null;
      try { const res = await fetch(img.currentSrc || img.src); if (res.ok) blob = await res.blob(); } catch {}
      // A revoked blob: URL still paints on screen, so fall back to what is drawn.
      if (!/^image\//.test(blob?.type || '')) blob = await imagePng(img);
      const ext = ({ 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' })[blob.type] || blob.type.split('/')[1] || 'png';
      return new File([blob], `image-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, { type: blob.type });
    }
    function ImageContextMenu({ x, y, img, onClose }) {
      const [open, setOpen] = R.useState(false);
      R.useLayoutEffect(() => { setOpen(true); }, []);
      const run = (action, failTitle) => async () => {
        onClose();
        try { await action(await imageFile(img)); } catch (error) { env.notify?.({ title: failTitle, message: error?.message || '', tag: 'agy-file-action-error' }); }
      };
      const attach = run(file => adapter.attachFileToComposer?.({ mode: 'media', file, name: file.name, mimeType: file.type }, img), t('引用到输入框失败'));
      const copy = run(async file => {
        if (typeof navigator?.clipboard?.write !== 'function' || typeof ClipboardItem !== 'function') throw new Error(uiText('当前环境不支持复制图片', 'Copying images is not supported here'));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': file.type === 'image/png' ? file : await imagePng(img) })]);
        env.notify?.({ title: uiText('已复制图片', 'Image copied'), message: '', tag: 'agy-file-action-ok' });
      }, uiText('复制图片失败', 'Could not copy image'));
      const save = run(file => {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url; link.download = file.name; link.style.display = 'none';
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }, uiText('保存图片失败', 'Could not save image'));
      const item = (testId, icon, label, onClick) => h(KC, { asChild: true }, h(GC, { icon: h(dq, { name: icon, size: 16, className: 'shrink-0 text-secondary-foreground' }), 'data-testid': testId, onClick: () => { void onClick(); } }, label));
      return h(HC, { open, onOpenChange: next => { if (!next) onClose(); }, placement: 'bottom-start', disableMobileSheet: true },
        h(IC, { asChild: true }, h('span', { 'aria-hidden': true, style: { position: 'fixed', left: x, top: y, width: 1, height: 1, pointerEvents: 'none' } })),
        h(JC, { className: '!w-52', arrowNavigable: true, 'data-testid': 'agy-image-context-menu', role: 'menu' },
          item('agy-image-attach-chat', 'attach_file', t('引用到输入框'), attach),
          item('agy-image-copy', 'content_copy', uiText('复制图片', 'Copy image'), copy),
          item('agy-image-save', 'download', uiText('保存图片', 'Save image'), save)));
    }

    function showFileContextMenu({ x, y, uri, isDirectory = false, source }) {
      showContextMenu(onClose => h(FileContextMenu, { x, y, uri, isDirectory, source, onClose }), source, 'agy-file-context-menu');
    }

    document.addEventListener('contextmenu', event => {
      if (!options().enabled || !options().fileContextMenu) return;
      const fileTarget = event.target.closest?.('[data-testid="agent-response"] [data-uri^="file://"], [data-testid="agent-response"] a[href^="file://"], [data-testid="user-input-step"] [data-uri^="file://"], [data-testid="user-input-step"] a[href^="file://"]');
      const fileUri = fileTarget?.getAttribute('data-uri') || fileTarget?.getAttribute('href') || '';
      if (fileUri.startsWith('file://')) {
        event.preventDefault(); event.stopPropagation();
        showFileContextMenu({ x: event.clientX, y: event.clientY, uri: fileUri, source: fileTarget });
        return;
      }
      const img = chatImage(event.target);
      if (img) {
        event.preventDefault(); event.stopPropagation();
        showContextMenu(onClose => h(ImageContextMenu, { x: event.clientX, y: event.clientY, img, onClose }), img, 'agy-image-context-menu');
        return;
      }
      const treeEntry = adapter.fileTreeEntry?.(event.target);
      if (treeEntry?.uri) {
        event.preventDefault(); event.stopPropagation();
        showFileContextMenu({ x: event.clientX, y: event.clientY, uri: treeEntry.uri, isDirectory: treeEntry.isDirectory, source: event.target });
      }
    }, { capture: true, signal: signalController.signal });

    function dispose() {
      if (disposed) return;
      disposed = true;
      signalController.abort();
      closeContextMenu();
      for (const entry of downloads.values()) { try { entry.bar?.parentElement?.parentElement?.remove?.(); } catch {} }
      downloads.clear();
      try { downloadBox?.remove?.(); } catch {}
      downloadBox = null;
      if (globalThis.__agyDownloadProgress && typeof globalThis.__agyDownloadProgress === 'function') delete globalThis.__agyDownloadProgress;
    }
    return { showContextMenu, showFileContextMenu, closeContextMenu, downloadRemoteFile, isSshWindow, dispose };
  };
})();
