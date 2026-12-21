# Plugin API 4: extension points reference

Every extension point the core offers to plugins, with the core file that implements it. The README "插件开发标准" explains how to use them; this page is the detailed reference. "Added for" names the plugin whose move created the point; any plugin may use it.

name | file | plugins get / return | added for
--- | --- | --- | ---
module.json rules | packages/core/module-registry.mjs pluginRuleFiles | [{file, setting?}] copied to Antigravity rules/ as agy-max-plugin-<id>-<name>.md while active and setting on | chat-flow prompt rules
module.json agentHooks | packages/core/module-registry.mjs pluginHookEntries + scripts/plugin-hook.mjs | {name:{setting?, events:{Event:[{matcher?, script, timeout?}]}}} written to hooks.json; script runs with argv[2]=event, plugin settings registered | telemetry hooks Events: SessionStart, PreInvocation, PostInvocation, PreToolUse, PostToolUse, Stop (SessionStart and Stop need a core newer than 1.6.4, older cores skip them; matcher applies to the two ToolUse events only).
PLUGIN_SETTINGS migrate/exportValue/importValue/portable | lib/settings.mjs registerPluginSettings | see comment there | all plugins
uninstallModule result | lib/native-host.mjs stopModule | return {credentialFailures, keepDataFiles} | ssh-remote, chat-flow purge
settingsStore.restore | lib/settings.mjs | registry writes saved plugin values back unvalidated | registry
adapter.extend | lib/native-client.js | plugins install methods/getters onto the adapter; removed on adapter dispose or plugin unload | chat-flow/workspace-nav/telemetry adapter move
adapter.kit.onRequest | lib/native-client.js | ordered send/resolve handlers receive {type,payload|config,cascadeId,internal,postSuccess,postError,abort,captureTemplate,callNative}; may change ctx.payload/ctx.config or return {handled}; failures logged and skipped | chat-flow request/goal/prefix-lock move
adapter.kit.onBeforeBackgroundSend | lib/native-client.js | return false to stop a background message (edit cancellation policy) | chat-flow
adapter.kit.beginInternalRequest / isInternalRequest / hasInternalRequests | lib/native-client.js | mark a request as internal (keep-alive/compaction) so other request handlers skip it; returns release() | telemetry keep-alive
adapter.kit.lastRequestTemplate / latestRequestTemplate | lib/native-client.js | read the payload template captured from the last outgoing request | telemetry keep-alive
adapter.kit.beforeDirectory | lib/native-client.js | run a refresh hook before conversationDirectory reads native summaries | chat-flow btw tree
adapter.kit.sharedLookups / adapter.sharedLookups | lib/native-client.js | sharedLookups(fn) runs fn and returns its result; fn must only read the page, and identical DOM/fiber lookups inside it are answered once (executionState, resolveAgentProvider, findChatContextForCascade, providers, pageSource). Absent in core 1.6.3 and earlier, so call it as (kit.sharedLookups\|\|(run=>run()))(fn) | chat-flow btw hydration, telemetry keep-alive pools
adapter.kit.privacy | lib/native-client.js | follows Antigravity's Hide name and email switch: hidden() reads it, mask(text) returns w•••@g••• while it is on and the text unchanged otherwise, onChange(fn) fires when it flips; absent on core 1.6.4 and older, so call it as kit.privacy?.mask?.(text) ?? text | telemetry accounts, ssh-remote server list, colab account
adapter.kit.projectOverride / setProjectOverride | lib/native-client.js | optimistic project move visible to core conversationDirectory/workspaceUri readers | workspace-nav project move
adapter.kit.onSidebarItems / onSidebarData / onProjectHeader | lib/native-client.js | ordered transforms of the native sidebar/list hooks; each accepts {order,id,enabled} and the native hook returns when no transform is enabled | workspace-nav sidebar + chat-flow btw rows
adapter.kit.addMediaCompactor | lib/native-client.js | register a sequence (docs, no slot) or slotted (images) file transformer on the native attach/paste path | telemetry image compact + chat-flow doc compact
adapter.kit.addTailNoteProvider / collectTailNotes | lib/native-client.js | contribute prompt notes to chat-flow prefix-locked tail context | telemetry cache keep-alive hint
adapter.kit.setConversationBusy / isConversationBusy | lib/native-client.js | mark plugin-owned conversation activity (edit, queue reorder) for idle checks | chat-flow edit + queue reorder
adapter.kit.setLongOperation / isLongOperation | lib/native-client.js | mark a long internal operation so languageServerBusy reports it | telemetry keep-alive
adapter.kit.setSideChatOps / getSideChatOps | lib/native-client.js | register side-chat tree ops (snapshot/archive/delete/detached/subtree) used by conversation archive/delete/move | chat-flow -> workspace-nav
adapter.kit.onEnabledChange / isEnabled | lib/native-client.js | react to the core master switch (temporarily restore plugin-native hooks) | all moved window features
adapter.kit.sendService / sendPlainUserMessage + native helpers | lib/native-client.js | closure helpers (service/store/providers/execution state/composer/status/timeline) for moved plugin code | chat-flow/telemetry/workspace-nav
launch.contribution | lib/launch-env.mjs | plugin writes {env, unset, unsetIf, args, secretEnv, proxyActive} for the next Antigravity launch, keyed by its module id; launcher applies only contributions of installed plugins, and registry uninstall removes it | proxy launch-env move
uninstallModule full-uninstall report | lib/lifecycle.mjs runPluginUninstalls | plugin receives {purgeData, skipExternal} during full Max uninstall and may return {credentialFailures, keepDataFiles, credentialRemoved}; named keepDataFiles survive the data purge | credential purge + agy-fast move
retained plugin package | packages/core/module-registry.mjs doUninstall + lib/lifecycle.mjs runPluginUninstalls | a plain uninstall keeps modules/.retained/<id>.bundle.gz; a full Max uninstall with purge verifies its signature and runs its uninstallModule(ctx,{purgeData:true}) | ssh-remote/chat-flow secrets after plain uninstall
ui-text service | lib/native-ui.js t/uiText, lib/native-panels.js text(), lib/prism-panels.js tr5() via __agyModuleBus.getService('ui-text') | provider returns {t(text,lang), uiText(zh,en,lang), tr5(zh,en,ja,yue,lang)}; core keeps built-in zh/en fallback when no provider | i18n window move
context-vial service | plugins/optics/optics-panels.js controller, consumed by plugins/telemetry/telemetry-client.js via kit.getService | provider returns {props(data,source), mount(element,props)} only while optics is active; consumers render a ring when null | optics window move
window controller syncDom | lib/native-ui.js controller env + mount() | create(env) may return {syncOptions?, syncExecution?(exec), syncDom?, renderSettingsSection?, dispose?}; syncDom runs after every host repaint, syncExecution on every execution-state change | i18n marketplace toggle, optics engine
window controller DOM kit | lib/native-ui.js controller env | env gets R, h, state(), currentId, getService, renderRoot(key,parent,before,source,element,kind,sig), rootsGet, dropRoot, dropRoots, useRevision; use it instead of private core globals | i18n/optics move
settings groups (registry-driven drawer) | packages/core/client-bus.js registerSettingsGroup + lib/native-panels.js Settings/moduleDrawerGroups | spec {id, order, groups:[{id,label,render(kit,settingsCtx)}], aliases}; drawer/category key is moduleId or moduleId:groupId; render gets pluginKit (h, t, Select, TP, UP, icon, ...) and settingsCtx (R,h,t,text,env,options,toggle,settingsSection,Select,UP,TP); module cards come only from env.modules() | optics/i18n settings moved
module cards/page tabs from registry | lib/native-panels.js moduleIds()/PageContent | no hard-coded plugin table: env.modules() supplies id/displayName/description/category/order; page tabs come from bus registerTab (id/label/default/aliases) plus core tabs | duplicate metadata removal
window.initialState | lib/native-host.mjs buildClientSource | hook receives ({window: {kind,host,remote}|null}) and returns {globalName: value} pairs injected before the window scripts; only plain identifiers are injected | workspace-nav (__agyInitialPriorityState)
window.classify | lib/native-host.mjs classifyWindow | async hook receives ({target, probe, evaluate}); return {kind:'ssh',host,remote:true} or the current value; the core stores it as client.windowClass and passes kind/host to RPC contexts | ssh-remote window detection
window.extraTargets | lib/native-host.mjs syncExtraTargets | hook returns [{match(target), attach(client,{target,settings,status}) => {sync?(settings), dispose?()}}]; the core connects/disposes the CDP client of extra targets (e.g. iframes) | i18n Swarm board injection
module.json clientGlobals/clientTeardown | lib/native-host.mjs clientGlobalHygiene | clientGlobals: global names the plugin owns; clientTeardown: expressions run before deleting them on every window boot (names stay known after hot uninstall) | i18n, live-burn stale window globals
ctx.provide(name, api)/ctx.use(name) | lib/native-host.mjs pluginContext + coreCtx | a loaded plugin publishes an in-process API under a neutral name (released on unload); other plugins read it; coreCtx.use is also visible to server helpers | remote bridge ('remote'), remote path/classification ('remote-host'), memory booster ('memory-booster'), model prices ('pricing'), SSH worker files ('remote.workerFiles')
ctx.coreClientHelper(name) | lib/native-host.mjs coreCtx | source text of a PUBLIC_CORE_CLIENT_HELPERS file, for plugins that inject it into their own targets | i18n Swarm injection (zh-tw.mjs)
ctx.log(message) | lib/native-host.mjs coreCtx | writes through the host status logger | ssh-remote bridge status
window.purge | lib/native-host.mjs stop({purge}) | hook returns localStorage key names the plugin owns; the core removes exactly those when Max is purged | i18n language/marketplace cache keys
remote worker files | plugins/ssh-remote/lib/ssh-remote.mjs buildRemoteWorkerCode({coreLibDir, extraWorkerFiles}) | the SSH worker bundles core worker files from coreLibDir and plugin-contributed files ({'./name.mjs': absolutePath}) published by the 'remote.workerFiles' service | workspace tree/search on SSH hosts
adapter.kit.onEnsureRequestHook | lib/native-client.js | run after a plugin asks the core to (re)install request wrappers (long-paste chips) | chat-flow
adapter.kit.onRequestActive | lib/native-client.js | keep the request wrapper installed while the master switch is off (draft paste chips) | chat-flow
dashboard.updated | lib/native-ui.js moduleKit.afterDashboard | hook (kit, data) runs after a dashboard snapshot is ingested; same-origin plugins (live-burn) take the data without core naming them | live-burn window move
controller env isSwitchingAccount/openManagementTab | lib/native-ui.js ensurePluginControllers | controllers get host account-switch state and the management-tab opener (proxy banner, memory pill) | proxy/memory-guard window move
window-kind service | plugin-provided via __agyModuleBus.registerService(name,"window-kind") | returns {isSsh(), kind, host}; core isSshWindow() consults it and defaults to a local window | ssh-remote window move
live-overview service | plugin-provided via __agyModuleBus.registerService(moduleId,"live-overview") | returns {render(api)}; telemetry renders it in place of the stock Overview KPI cards | live-burn window move
menu.conversation | lib/native-ui.js enrichConversationMenuItems | hook gets (items, {kit,id,menuOptions,projPin}) and returns the menu item array; plugins add/reorder items | chat-flow conversation menu (fork, copy Markdown, btw tree)
settings.systemSections | lib/native-panels.js __system__ group | hook gets ([], {kit,settingsCtx}) and returns extra system-tab sections; rendered only when not filtering to modified settings | chat-flow archived chats
settings group label function | lib/native-panels.js moduleDrawerGroups | registerSettingsGroup entries may set label to a function receiving settingsCtx and returning a localized label (string or node) | chat-flow composer/efficiency groups
window controller env additions | lib/native-ui.js controller create env | adds getPanels(), rootsEntries(), turnFor, findResponseActionRow, navigateToConversation, copyConversationMarkdown, branchAndNavigate, refresh(), prefetch(id), mount(), emit, onConversationMoved, stateForConversation, isTurnRunning, isMac, so moved window features reuse the host without new globals | chat-flow UI move
chat-tree service | lib/native-ui.js moduleService + plugin registerService | core reads the plugin-owned conversation tree as the neutral service "chat-tree" (sidebar drawers + __agyPowertools.chatTree) | chat-flow chat tree
composer item placement | lib/native-ui.js NativeEntry | a registerComposerItem spec may set placement:'left' to render in the composer strip's left group (Git pill); default is the right group | workspace-nav Git pill move
window controller env subscribe | lib/native-ui.js ensurePluginControllers | controller create(env) also gets subscribe(listener) so a plugin-owned widget can re-render on host revision without owning its own store | workspace-nav aux file tree move
conversation.moved | lib/native-ui.js plugin controller env onConversationMoved | when a plugin-driven conversation move finishes the host runs this bus hook; other plugins refresh their own views | workspace-nav priority refresh

## Sidebar CSS conventions

In flat mode, `workspace-nav` sets `html[data-agy-sidebar-uniform="1"]` and marks the outer rows of the conversation list with `data-agy-pinned-indent="1"` or `data-agy-proj-indent="1"`. Their default inset is 25px. A row that renders its own gutter can set `--agy-sb-row-inset: 0px` on that outer row. The markers disappear on teardown or when `html[data-agy-sidebar-drawers="1"]` takes over. Each plugin owns the styling of its own mount and falls back to its standalone layout when both markers are absent.

## Public core modules (`@agy-max/core/<file>`) (packages/core/plugin-resolver.mjs)

analytics.mjs, credential-vault.mjs, dashboard.mjs, database.mjs, goals.mjs, launch-env.mjs, launcher.mjs,
mac-keychain.mjs, package.mjs, paths.mjs, protobuf.mjs, proxy.mjs, session-parser.mjs, settings.mjs,
update-manager.mjs, updates.mjs

Moved out of the public list in this change: memory-booster.mjs (memory-guard), workspace-explorer.mjs and
transcript-search.mjs (workspace-nav), pricing.mjs (telemetry), prism-service.mjs and omni-gateway.mjs (chat-flow),
ssh-remote.mjs (ssh-remote). ssh-vault.mjs / ssh-uninstall-credentials.mjs were removed from the core by the
credential-purge move (ssh-vault now lives in plugins/ssh-remote/lib, purge runs in uninstallModule).
