# agy-max-plugins

Antigravity Max 的功能插件仓库。核心仓库 [agy-max](https://github.com/wangbingnan136/agy-max) 只负责宿主：接入 Antigravity、通用界面框架、设置存储、插件装卸与更新。核心里**没有任何插件的名单、设置或功能代码**，所以新增或修改插件只改这个仓库，不用动核心。

```
plugins/<id>/        正式发布的插件，每个目录一个插件
examples/hello-notes 最小完整示例插件（不发布），照着它起步
tests/               跨插件测试
scripts/build.mjs    打包、签名、生成 catalog.json 与离线合集
scripts/dev.mjs      把插件目录挂到本机 Max 上调试
```

## 从 2026.12.28 升级

- 在插件中心选择「全部更新」，完成后退出并重新打开 Antigravity。使用 Colab 的用户请确认已安装「Google Colab GPU」。旧版 SSH 侧栏里的 Colab 入口已移到独立的「Colab GPU」页签。
- **Colab 2.0.0 与 SSH 服务器 3.3.0** 现在可以分别使用。macOS 上开机后可复制固定的本机 SSH 命令，在终端执行并按提示输入临时密码。退出 Antigravity 会断开本机转发，云端机器可能继续计费。要停止计费，请在 Colab GPU 页签点击「关机释放」并确认结果。
- 新主机默认使用临时磁盘，释放后临时数据会丢失。需要持久保存的文件请先挂载 Google Drive，保存到 `~/workspace`。旧主机保留原挂载方式。旧版自动安装依赖和代管远端登录的功能已移除。
- **统计与额度 3.0.12、工作区与会话导航 3.0.7** 改进后台保活，避免内部保活回复占用优先事项预览。检测到用户新消息后停止回滚。

## 从 2026.12.23.1 升级

- 聊天大纲会让位给可见的原生导航，切换会话时会清理旧大纲。回复建议和全屏侧面提问支持更新后的页面定位规则。
- 统计面板可以再次查看模型价格。远程统计按大小分批请求，超限快照只按会话编号查询已有统计。
- 模型台按当前执行模型展示 Orchestrator 组合。统计和实时消耗优先读取本次实际执行模型。旧记录没有执行模型信息时沿用旧计价规则。
- 可在「底栏与概览」打开「额度重置公告」。默认关闭。启用后，打开额度浮窗时最多每小时向第三方 [Gemini Resets](https://gemini-resets.com/zh-CN?ref=gh-agy-max) 查询一次，不附带账号或会话数据。点击公告可查看来源，点击关闭按钮可停用查询。公告不更改实际额度或刷新时间。
- 插件继续支持 API 4 核心。开发命令 `npm run check:compat` 需要包含 `scripts/check-compat.mjs` 的核心检出，正式版 v1.6.7 中没有该脚本。

## 从 2026.12.20 升级

- 更新主题外观、工作区导航、聊天增强和统计与额度后，请完全退出并重新打开 Antigravity。主题外观仍是可选插件。
- 点击「优先事项」标题可折叠列表。折叠时点击铃铛会原地展开，保留当前会话。展开后再点铃铛可关闭面板。
- 主题外观提供 6 套深浅色主题。原 Aurora、Vesper、Kanagawa、Everforest 配色分别迁移到 Obsidian、Warm、Deepnight、Porcelain。原生配色和自定义壁纸继续可用。
- 侧边对话和缓存保活会自动使用核心提供的共享查询。核心 v1.6.3 及更早版本继续逐项查询。

## 从 2026.12.16 升级

- 「Google Colab GPU」已从 SSH 拆分。要新建或连接运行时，请在插件中心安装「Google Colab GPU」。它支持独立使用，装有「SSH 服务器」时还可从侧栏访问。升级后先检查已有运行时，旧版核心可通过 SSH 保留的兼容入口关停已有运行时。
- 更新后请完全退出并重新打开 Antigravity，让宿主加载新的设置项。在输入框的上下文圆环中可按模型设置显示上限。输入 780 表示 780k，输入 1m 表示 100 万，清空可恢复服务端值。这只影响用量显示，自动压缩阈值需单独设置。
- Gemini 旧名和新名共用计价规则。Helium 的内置单价为估算值，来自 agy-powertools。刷新获取到对应的官方价格时优先使用新数据。
- 更新「统计与额度」后，原有自动压缩阈值继续生效，可在「底栏与概览」里调整。旧版聊天插件的实验性 `contextLimit` 已停用。
- 「元素周期模型台」是可选插件。安装后，默认阈值在模型台设置里调整，默认跟随统计插件。开启独立默认值后，可以单独设置模型台的阈值。某个模型设为 0 时，该模型关闭轮末自动压缩。
- 模型台单独使用时，可在设置里填写独立阈值。没有可用的原生切换接口时，点击模型按钮仍会打开原生菜单。按住 Alt 点击也可直接打开原生菜单。
- SSH 只自动检查已打开、可见且配置明确的服务器。跳板机、代理命令以及无法判断适用范围的条件配置，请在服务器管理页逐台检查。

## 插件开发标准

下面每一条都有测试把关（`tests/plugin-contract.test.mjs`、`examples/hello-notes/hello-notes.test.mjs`，核心里的 `tests/plugin-agnostic-core.test.mjs`、`tests/new-plugin.test.mjs`）。

### 1. 归属原则

- **插件自己描述自己。** 名字、说明、分类、是否推荐、设置项、数据文件全写在 `module.json`，核心照单读取。
- **插件拥有自己的一切。** 设置的默认值和校验、界面、后台服务、给 Agent 的规则和钩子、卸载清理都在插件目录里。
- **核心只给通用能力。** 插件通过公开扩展点（窗口总线、服务端作用域、`@agy-max/core/<文件>`）使用核心，不读核心私有文件、不改核心全局状态。
- **两个插件之间不互相导入。** 一个插件要用另一个插件的能力时，由提供方在总线上 `registerService(名字, 接口)`，使用方 `getService(名字)` 并处理拿不到的情况。
- **只有核心缺少通用能力时才改核心**，见第 10 节。

### 2. 起步

```sh
cp -R examples/hello-notes plugins/my-plugin
# 改 plugins/my-plugin/module.json 里的 id（与目录同名）、名字、说明、设置项
npm run dev -- mount plugins/my-plugin   # 挂到本机 Max；改窗口脚本后重新加载窗口
AGY_MAX_CORE_DIR=/path/to/agy-max npm test
```

插件 id：小写字母、数字和连字符，2～64 个字符，开头结尾不能是连字符，例如 `my-plugin`。id 一经发布不再改，因为它决定数据目录、设置快照和 RPC 归属。

### 3. module.json

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 与目录同名 |
| `version` | 是 | `X.Y.Z`；每次发布都要递增 |
| `coreApi` | 是 | 插件接口代号，当前为 `4`；核心只加载自己支持的代号 |
| `coreRange` | 否 | 需要某个核心版本以上时写 `>=1.6.0` |
| `displayName` / `description` | 是 | 多语言对象，至少有 `zh-CN` 和 `en` |
| `category` | 是 | `core-pack`（基础功能）或 `optional-pack`（可选扩展） |
| `defaultInstalled` | 是 | 是否进入“一键安装推荐组合” |
| `order` | 是 | 插件中心与窗口脚本的排序，越小越靠前 |
| `settingsKeys` | 有设置时 | 与 `PLUGIN_SETTINGS.defaults` 的键完全一致 |
| `settingsSchema` | 有设置时 | 一般是 `./settings.mjs` |
| `serverEntry` | 否 | 后台服务入口，一般是 `./service.mjs` |
| `clientScripts` | 否 | 窗口脚本，按 `clientStage`（`early` / `panels` / `late`）和 `clientOrder` 插入 |
| `clientStages` | 否 | 单个脚本覆盖阶段，如 `{ "a.js": "early" }` |
| `clientHelpers` / `inlineModuleScripts` | 否 | 先于所有窗口脚本内联的辅助代码（`export` 会被去掉） |
| `coreClientHelpers` | 否 | 核心公开的窗口辅助文件 |
| `dataFiles` | 否 | 插件在 Max 数据目录里写的文件或目录；“彻底清除”时删除 |
| `sharedDataFiles` | 否 | 与其他插件共用的文件；只要还有别的插件声明它，就不会被删除 |
| `rules` | 否 | 给 Agent 的规则文件，见第 7 节 |
| `agentHooks` | 否 | Agent 工具调用钩子，见第 7 节 |

### 4. 设置

所有设置在 `settings.mjs` 里定义，核心在插件加载时登记、卸载时注销。卸载时值仍保存在设置文件里，重装时恢复；“彻底清除”时删除。

```js
export const PLUGIN_SETTINGS = Object.freeze({
  defaults: { myFeature: true, myLimit: 20 },                  // 必填，键不能和核心或其他插件重复
  validate: (key, value) => key === 'myLimit' ? Number.isInteger(value) && value >= 1 && value <= 99 : typeof value === 'boolean',
  coerce: (key, value) => value,                               // 可选，保存前规范化
  migrate: raw => raw,                                         // 可选，把旧版本的写法改成新写法
  exportValue: (key, value) => value,                          // 可选，导出设置时脱敏，返回 undefined 表示不导出
  importValue: (key, incoming, current) => incoming,           // 可选，导入设置时合并（例如保留本机密码）
  portable: ['myFeature']                                      // 可选，随设置导出、同步到 SSH 窗口的键；默认全部
});
```

- 每个默认值都必须通过自己的 `validate`。
- 窗口里用 `kit.options().myFeature` 读，用 `kit.changeSettings({ myFeature: false })` 写。
- 设置界面用总线的 `registerSettingsGroup`，见第 5 节。
- 不要把密码、令牌存进设置。凭据放系统钥匙串（`@agy-max/core/credential-vault.mjs`），并在 `exportValue` 里脱敏。

### 5. 窗口端

窗口脚本只在插件启用时注入，和核心脚本在同一个作用域里运行，可以直接用核心自建 UI 零件库提供的组件别名（`Uy` 按钮、`UP` 设置行、`TP` 设置组、`XP` 开关、`HC/IC/JC` 浮层、`KC/GC` 菜单、`dq` 图标等，基于 Antigravity CSS 变量自动适配主题且不依赖 Antigravity 混淆 UI 源码）。每个脚本、页签、设置组和底栏小部件都独立包在 `try` 与 `ErrorBoundary` 里，单个插件出错不会拖垮宿主或别的插件。

所有接入都走 `globalThis.__agyModuleBus`，每次注册都要用 `bus.track(id, 撤销函数)` 登记，插件停用时核心会统一撤掉：

| 接口 | 用途 |
| --- | --- |
| `registerTab(id, { id, label, order, render(kit, ctx), toolbar?, hidden?(kit), default?, aliases?, wide?, needsDashboard? })` | Max 页面里的页签 |
| `registerSettingsGroup(id, { id, order, groups: [{ id, label, render(kit, ctx) }], aliases? })` | 设置抽屉里的分组；`ctx` 提供 `toggle`、`settingsSection`、`Select`、`UP`、`TP`、`renderNumBox`、`labelWithTip`、`options`、`text` |
| `registerComposerItem(id, { id, order, render(kit, ctx), hidden?(kit, ctx) })` | 输入框底栏上的小部件 |
| `registerConversationPanel(id, { id, order, sync(kit, ctx), health?(kit) })` | 跟随当前会话刷新的面板 |
| `registerController(id, { id, create(env) })` | 插件的窗口对象，返回 `{ syncOptions?, renderSettingsSection?, dispose? }`，插件启用时创建、停用时销毁 |
| `registerService(id, 名字, 接口)` / `getService(名字)` | 给其他插件或核心提供能力 |
| `onHook(钩子, id, handler, priority?)` | 在核心的生命周期点执行，见第 11 节 |
| `track(id, fn)` | 登记清理函数 |

`kit`（`host.ready` 等钩子的 `ctx.kit`，以及页签、设置组的第一个参数）提供 `R`、`h`、`t`、`text`/`uiText`、`adapter`、`request`、`options()`、`changeSettings`、`currentId()`、`renderRoot`/`dropRoot`、`notify()`、`writeClipboardText`、`openManagementTab`、`env`（页面层的数据与操作）等，完整清单见第 11 节。

**React Hooks 规则：** `render` 回调是被核心当普通函数调用的，里面不能直接用 `R.useState` 等 Hooks。需要状态时返回自己的组件，例如 `render: kit => kit.h(MyPanel, { kit })`，在 `MyPanel` 里用 Hooks。示例插件就是这样写的。

### 6. 后台服务

```js
export function registerModule(scope, ctx) {
  scope.registerRpc(ctx.moduleId, 'my-plugin.', async request => { /* request.method、request 里的参数 */ });
  scope.on('settings.changed', ctx.moduleId, (value, { prev, patch }) => value);
  scope.setInterval(() => {}, 60000);          // 用 scope 的计时器，卸载时自动清掉
}

// 可选：撤掉插件在 Max 之外做的改动；purgeData 时删除自己的凭据
export async function uninstallModule(ctx, { purgeData }) {
  return { credentialFailures: [], keepDataFiles: [] };   // 删不掉的凭据，以及为它们保留的索引文件
}
```

- RPC 名字用自己的 id 作前缀，窗口里用 `kit.request('my-plugin.xxx', 参数)` 调用。
- 来自窗口的参数一律当不可信输入，先校验再读写磁盘。
- 文件只写在 `ctx.dataDir` 里，并在 `dataFiles` 里声明。
- `ctx` 的完整字段见第 11 节。

### 7. 给 Agent 的规则和钩子

```json
"rules": [{ "file": "rules/short-answers.md", "setting": "myRuleOn" }],
"agentHooks": {
  "guard": { "setting": "myGuardOn", "events": { "PreToolUse": [{ "matcher": "run_command", "script": "hooks/guard.mjs", "timeout": 5 }] } }
}
```

- **规则文件**：插件启用且对应设置为 `true` 时（不写 `setting` 就是一直开），核心把它复制成 Antigravity 规则 `agy-max-plugin-<id>-<文件名>.md`；关闭、停用或卸载时删除。
- **规则互斥**（核心 1.6.6 起）：可选的 `unlessSetting` 指向另一个开关。只有已启用的插件在 `settingsKeys` 声明了该键且值为 `true` 时，核心才暂停这条规则。例如 `efficientIO` 声明 `"unlessSetting": "agyFast"`，关闭或卸载托管版 agy-fast 后按原开关恢复。旧核心忽略该字段，规则正文仍应兼容同时启用的情况。
- **钩子**：核心把它写进 Antigravity 的 `hooks.json`，开关同样跟随设置。钩子脚本从标准输入读事件，`process.argv[2]` 是事件名，往标准输出写 JSON 结果。插件的设置在钩子进程里可以直接读到（`createSettingsStore().get()`）。插件不在或出错时，核心一律回“放行”，钩子不会卡住对话。

### 8. 访问核心

运行时只能导入两类模块：

1. 插件自己目录里的相对路径；
2. `@agy-max/core/<文件>`，而且文件必须在核心的公开清单里：

<!-- public-core-modules:start -->
| 文件 | 用途 |
| --- | --- |
| `settings.mjs` | 设置存储、`registerPluginSettings`、原子写文件 |
| `paths.mjs` | Antigravity / Max 数据目录 |
| `database.mjs`、`protobuf.mjs`、`session-parser.mjs`、`analytics.mjs`、`dashboard.mjs`、`goals.mjs` | 读取 Antigravity 本地会话、请求与用量数据 |
| `credential-vault.mjs`、`mac-keychain.mjs` | 把凭据存进系统钥匙串 |
| `launcher.mjs`、`launch-env.mjs` | 启动器与“下次启动带上的环境变量和参数” |
| `proxy.mjs` | 代理地址校验、走代理的 `fetch` |
| `package.mjs`、`updates.mjs`、`update-manager.mjs` | 安装包与核心更新 |

窗口辅助文件（`coreClientHelpers`）：`dashboard.mjs`、`account-helpers.mjs`、`zh-tw.mjs`。
<!-- public-core-modules:end -->

`@agy-max/core-src/<路径>` 只给测试用，运行时禁止使用。

### 9. 数据、卸载与安全

- **卸载**：撤掉界面和服务，删除程序文件，保留设置和数据。
- **彻底清除**：在卸载的基础上，再删除 `settingsKeys`、`dataFiles` 和插件自己的凭据。别的插件也声明了的 `sharedDataFiles` 不删。
- **能撤销**：插件对 Max 以外做的改动（写别的程序的配置、装附属程序）必须在 `uninstallModule` 里撤回，只撤自己做过的，不动用户的东西。
- **安全**：
  - 不执行来自窗口的任意命令；
  - 不把凭据写进设置或日志；
  - 网络请求只连声明过用途的地址；
  - 发布包里不能有符号链接，路径不能跳出插件目录（打包时会检查）。

### 10. 什么时候需要改核心

只有现有扩展点做不到、而且这种需求以后别的插件也会用到时，才在核心里加一个**通用**扩展点：

- 按位置或时机命名（如 `menu.conversation`），不用插件名；
- 没有插件响应时保持原来的行为；
- 在核心的 `tests/plugin-agnostic-core.test.mjs` 保持通过的前提下合并；
- 改动了插件可见的接口时，升级核心的 `CORE_API_VERSION`，并在本仓库同步更新示例和本文。

业务规则仍然写在插件里。

### 11. 扩展点一览

<!-- extension-points:start -->
**服务端（`registerModule(scope, ctx)`）**

| 扩展点 | 插件得到 / 返回 |
| --- | --- |
| `scope.registerRpc(id, '前缀.', handler)` | 处理窗口发来的 `kit.request('前缀.xxx', 参数)` |
| `scope.on('settings.changed', id, fn)` | 设置变化后执行 |
| `scope.setTimeout / setInterval / onUnload` | 随插件卸载自动清理 |
| `ctx.dataDir`、`ctx.home`、`ctx.settings`、`ctx.vault`、`ctx.parseSessionData`、`ctx.hubWindows`、`ctx.triggerRelaunch` | 数据目录、设置、钥匙串、会话解析、已连接窗口、重启客户端 |
| `ctx.provide(名字, 接口)` / `ctx.use(名字)` | 后台插件之间共享能力（例如 `pricing`、`remote`） |
| `ctx.coreClientHelper(名字)`、`ctx.log(文字)` | 读核心公开的窗口辅助源码；写宿主日志 |
| 钩子 `window.initialState` | 返回 `{全局变量名: 值}`，在窗口脚本之前注入 |
| 钩子 `window.classify` | 识别特殊窗口（如 SSH 窗口），返回 `{ kind, host, remote }` |
| 钩子 `window.extraTargets` | 匹配并接管额外页面（如 iframe），返回 `[{ match, attach }]` |
| 钩子 `window.purge` | 返回插件拥有的 localStorage 键，彻底清除 Max 时删除 |
| `module.json` `clientGlobals` / `clientTeardown` | 插件拥有的窗口全局变量，卸载后重新注入时会被清理 |
| `launch-env.mjs` 的 `writeLaunchContribution` | 下次启动 Antigravity 时加的环境变量和参数；插件卸载即撤销 |
| `uninstallModule(ctx, { purgeData, skipExternal })` | 撤回 Max 之外的改动、删除凭据，返回 `{ credentialFailures, keepDataFiles }` |

**窗口端（`__agyModuleBus`）**

| 扩展点 | 插件得到 / 返回 |
| --- | --- |
| `registerTab` / `registerSettingsGroup` / `registerComposerItem` / `registerConversationPanel` | 见第 5 节；底栏小部件可设 `placement: 'left'`；设置组的 `label` 可以是函数 |
| `registerController(id, { id, create(env) })` | `env` 含 `R`、`h`、`adapter`、`request`、`options()`、`change`、`state()`、`currentId`、`getService`、`renderRoot`/`dropRoot`、`subscribe`、`navigateToConversation`、`openManagementTab` 等；返回 `{ syncOptions?, syncExecution?, syncDom?, renderSettingsSection?, dispose? }` |
| 钩子 `host.ready` / `host.dispose` | 拿到或释放 `kit` |
| 钩子 `options.applied` / `settings.changed` | 设置生效后同步自己的界面 |
| 钩子 `state.ingested` / `conversation.refreshed` / `conversation.afterRefresh` / `conversation.backgroundIds` | 跟随当前会话的数据刷新 |
| 钩子 `dashboard.updated` / `conversation.moved` | 用量快照更新、会话被移动后 |
| 钩子 `menu.conversation` | `(items, { kit, id }) => items`，往会话右键菜单加项 |
| 钩子 `settings.systemSections` | 往“系统”设置页加区块 |
| 服务 `ui-text` | 界面翻译，提供 `{ t, uiText, tr5 }`；没有提供者时核心用内置中英文 |
| 服务 `window-kind` | 窗口类型 `{ isSsh(), kind, host }`；默认本机窗口 |
| 其他服务名 | 插件之间自由约定，例如 `dashboard`、`context-vial`、`chat-tree`、`live-overview` |

**Antigravity 适配层（`globalThis.__agyNativeAdapter`）**

核心封装了 Antigravity 的原生对象，插件通过它操作客户端，而不是自己去找 React 内部结构：

- **原语**：`store`、`router`、`service()`、`providers`、`dom`（统一语义化 DOM 与 Fiber 查询，自动叠加签名热更 `compat-rules.json` 选择器）、会话目录与 `conversations`、输入框读写与附件、执行状态、子 Agent、导航、侧面板等。
- **`adapter.extend(id, 方法, dispose?)`**：把插件自己的方法装到适配器上，插件停用时自动移除。
- **`adapter.kit`**：
  - `hasCapability` / `nativeCapabilities` / `safeInvokeNative`：检查分层原生能力并安全降级；
  - `onRequest`：有序的发送 / 解析请求管道，可以改写或接管请求；
  - `onSidebarItems` / `onSidebarData` / `onProjectHeader`：侧栏列表变换；
  - `addMediaCompactor`：粘贴、附件文件的处理；
  - `addTailNoteProvider`：给隐藏尾注追加内容；
  - `beginInternalRequest`：内部请求不触发其他插件的处理；
  - `onEnabledChange`：Max 总开关变化。

每个扩展点的完整字段和实现位置见 [docs/extension-points.md](docs/extension-points.md)；这些接口随 `coreApi` 一起演进。
<!-- extension-points:end -->

### 12. 测试

```sh
npm test                                     # 用同级的 agy-max 检出
npm run check:compat                         # 3 秒体检本机 Antigravity 兼容性（支持 -- --bundle <main.js>）
AGY_MAX_CORE_DIR=/path/to/agy-max npm test   # 指定核心检出
npm i -D github:wangbingnan136/agy-max#v<版本> && npm test   # 只检出本仓库时，把核心装成开发依赖
```

测试按这个顺序找核心：`AGY_MAX_CORE_DIR`、同级目录、`node_modules/agy-max`。

- 每个插件在自己目录里放 `*.test.mjs`。
- 测试用 `@agy-max/core-src/...` 读核心的测试辅助，例如 `tests/helpers/plugin-fixtures.mjs` 里有签名、离线包、假 GitHub 等工具，示例插件的测试演示了完整用法。
- 本机若设置了 `http://127.0.0.1:1082` 之类的代理环境变量，`ssh-remote-egress` 里“普通登录保留自己的网络”一条会失败。这是环境导致的已知问题，跑测试前先去掉代理变量。

### 13. 打包、签名与发布

```sh
npm run build                                     # 输出到 dist/
node scripts/build.mjs /tmp/out --tag plugins-2026.12.13
node scripts/build.mjs /tmp/out --tag plugins-2026.12.20 --carry /path/agy-plugin-x-v2.0.0.bundle.gz
```

- **私钥**：从 `AGY_PLUGINS_SIGNING_KEY` 读取，默认 `~/.config/agy-max-plugins/signing-key.pem`；缺失时自动生成，绝不会写进仓库或打印出来。核心只接受用它信任的公钥签过的包和目录。
- **产物**：
  - `agy-plugin-<id>-v<version>.bundle.gz`：签名覆盖 id、版本和每个文件的 sha256；
  - `catalog.json` / `catalog.json.sig`：插件中心显示的名字、说明、分类、是否推荐都来自这里，由各插件的 `module.json` 生成；
  - `agy-max-plugins-offline-<tag>.collection.gz`：离线合集。
  - `compat-rules.json` 和 `compat-rules.json.sig` 随发布单独上传，支持该能力的核心验签后才会应用。
- **兼容旧核心**：插件需要更高的 `coreApi` 时，用 `--carry` 把旧核心还在用的已发布版本原样带进新目录（要求同一把密钥签名），旧核心会挑自己支持的最新一版。
- **发布**：把产物上传到 `wangbingnan136/agy-max-plugins` 的 GitHub Release，并标为 latest。核心从 `releases/latest/download/catalog.json` 读取目录，新插件发布后用户就能在插件中心看到并安装，不需要更新核心。

### 14. 提交前检查

- [ ] `module.json` 字段齐全，`version` 已递增，`coreApi` 为当前代号
- [ ] 设置全在 `PLUGIN_SETTINGS`，默认值能通过校验，`settingsKeys` 一致
- [ ] 每个总线注册都 `track` 了；`render` 回调里没有直接调用 Hooks
- [ ] 窗口参数在服务端校验；文件只写 `ctx.dataDir` 并已列进 `dataFiles`
- [ ] Max 以外的改动在 `uninstallModule` 里能撤回
- [ ] 只导入了公开的 `@agy-max/core/<文件>` 和自己的文件
- [ ] `npm test` 全部通过
