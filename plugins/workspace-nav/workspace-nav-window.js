(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus?.registerController) return;
  let current = null;

  bus.registerController('workspace-nav', {
    id: 'workspace-nav',
    create(env) {
      const menus = globalThis.__agyCreateWorkspaceMenus?.(env) || null;
      const priority = globalThis.__agyCreateWorkspacePriority?.(env, { showContextMenu: menus?.showContextMenu }) || null;
      const git = globalThis.__agyCreateWorkspaceGit?.(env) || null;
      globalThis.__agyWorkspaceMenus = menus;
      globalThis.__agyWorkspacePriority = priority;
      globalThis.__agyWorkspaceGit = git;

      const auxFileTree = globalThis.__agyCreateAuxFileTree?.({
        adapter: env.adapter,
        request: env.request,
        options: env.options,
        currentId: env.currentId,
        subscribe: env.subscribe,
        notify: payload => env.notify?.(payload),
        uiText: env.uiText,
        showFileContextMenu: args => { if ((env.options() || {}).fileContextMenu) menus?.showFileContextMenu?.(args); },
        isSsh: () => Boolean(menus?.isSshWindow?.()),
        downloadFile: (uri, isDirectory) => menus?.downloadRemoteFile?.(uri, isDirectory, 'file-tree')
      }) || null;
      const sidebarDrawers = globalThis.__agyCreateSidebarDrawers?.({
        adapter: env.adapter,
        options: env.options,
        currentId: env.currentId,
        chatTree: () => env.getService?.('chat-tree')
      }) || null;
      const sidebarUniform = globalThis.__agyCreateSidebarUniform?.({}) || null;

      const syncWorkspace = () => {
        const opts = env.options() || {};
        const drawersEnabled = Boolean(opts.enabled && opts.sidebarDrawerCards !== false);
        auxFileTree?.sync?.({ enabled: Boolean(opts.enabled && opts.auxFileTree) });
        sidebarDrawers?.sync?.({ enabled: drawersEnabled });
        sidebarUniform?.sync?.({ enabled: Boolean(opts.enabled && !drawersEnabled) });
        // The plugin is active here, so the sidebar project options are in their module-on state.
        env.adapter.setSidebarProjectLimit?.(opts.sidebarProjectLimit);
        env.adapter.setSidebarProjectPin?.(Boolean(opts.sidebarProjectPin));
        env.adapter.setSidebarEmptyProjects?.(true);
        if (opts.enabled === false || !opts.fileContextMenu) menus?.closeContextMenu?.();
      };
      syncWorkspace();

      const api = {
        syncOptions() {
          try { priority?.syncOptions?.(); } catch {}
          syncWorkspace();
        },
        syncDom() {
          try { priority?.syncDom?.(); } catch {}
          syncWorkspace();
        },
        syncExecution(execution) {
          try { priority?.syncExecution?.(execution); } catch {}
        },
        dispose() {
          try { priority?.dispose?.(); } catch {}
          try { git?.dispose?.(); } catch {}
          try { menus?.dispose?.(); } catch {}
          try { auxFileTree?.dispose?.(); } catch {}
          try { sidebarDrawers?.dispose?.(); } catch {}
          try { sidebarUniform?.dispose?.(); } catch {}
          if (globalThis.__agyWorkspacePriority === priority) globalThis.__agyWorkspacePriority = null;
          if (globalThis.__agyWorkspaceGit === git) globalThis.__agyWorkspaceGit = null;
          if (globalThis.__agyWorkspaceMenus === menus) globalThis.__agyWorkspaceMenus = null;
          if (current === api) current = null;
        }
      };
      current = api;
      return api;
    }
  });
})();
