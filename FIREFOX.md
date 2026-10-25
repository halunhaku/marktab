# MarkTab for Firefox

MarkTab 的 Firefox 版与 Chrome 版是**同一份源码、同一个界面**，只在构建期派生出一份 Firefox 能接受的
manifest。它是一个可以本地载入的未签名扩展：不上架 AMO，不需要 Mozilla 账号，也不做任何发布流程。

## 最低版本

**Firefox 112 或更高。**

后台在 Firefox 中不是 service worker（`background.service_worker` 至今未实现，bug 1573659），而是一个
事件页：`background.scripts` 加载 `background.js`，并声明 `"type": "module"`。模块化后台脚本从 Firefox
112 开始支持，manifest 的 `browser_specific_settings.gecko.strict_min_version` 就写这个下限。

## 构建

```bash
npm install
npm run check:firefox
```

每个 GitHub Release 都附带 `marktab-firefox-<version>.zip`（与 Chrome 包、`SHA256SUMS` 并列），
不想本地构建时直接从 Releases 页下载即可；`release.yml` 在打 tag 时执行的就是 `check:firefox`
这三步（`build:firefox` → `validate:firefox` → `package:firefox`）。

`check:firefox` 依次做三件事：

| 命令 | 作用 |
| --- | --- |
| `npm run build:firefox` | 以 Firefox 目标构建到 `dist/firefox`（ES 目标 `firefox112`），并把派生出的 Firefox `manifest.json` 写进产物。 |
| `npm run validate:firefox` | 校验 `dist/firefox`：无 `service_worker`、`background.scripts` 为事件页、gecko id 与最低版本、权限仅三项，以及和 Chrome 门禁共享的隐私与体积规则。 |
| `npm run package:firefox` | 把 `dist/firefox` 打成 `dist/marktab-firefox-<version>.zip`（确定性打包）。 |

Chrome 的构建、校验和商店发布链路（`npm run build`、`npm run release:check`、`dist/extension`）完全不受
影响，两个产物目录互不覆盖。

## 安装（临时载入）

未签名扩展只能临时载入；**Firefox 重启后会失效**，需要重新载入一次。

1. 打开 `about:debugging#/runtime/this-firefox`。
2. 点 **临时载入附加组件…**（Load Temporary Add-on…）。
3. 选择 `dist/firefox/manifest.json`，或直接选择 `dist/marktab-firefox-<version>.zip`。
4. 打开一个新标签页——它应该就是 MarkTab。

载入后可以随时在新标签页地址栏里输入 `about:debugging` 回来 **重新载入**，改了代码重新构建后按一下即可。

## 与 Chrome 版的差异

| 项目 | Chrome 版 | Firefox 版 |
| --- | --- | --- |
| 后台 | `background.service_worker`（模块） | `background.scripts`（模块事件页） |
| 权限 | `bookmarks`、`favicon`、`search`、`storage`、`activeTab` | `bookmarks`、`storage`、`activeTab` |
| 书签图标 | 浏览器本地 `/_favicon/` 缓存，不发请求 | 向书签所属站点请求 `https://<host>/favicon.ico`，失败回退首字母块 |
| 打开书签管理器 | `chrome://bookmarks/` | 无对应页面，相关入口隐藏 |
| 最低版本 | Chrome 114 | Firefox 112 |

书签、文件夹、搜索、固定、最近访问、外观、导入导出、弹窗「收藏当前页面」等行为完全一致。

### 图标与网络请求

Firefox 没有 `favicon` 权限，也没有 Chrome 的 `/_favicon/` 端点，所以 Firefox 版会由扩展页面向书签所属
站点请求一次 `https://<host>/favicon.ico`：

- 只对 `http`/`https` 书签发起，`http` 站点按 `https` 请求；其它协议的书签直接显示首字母块。
- 请求由页面的 `<img>` 元素发出，不带 MarkTab 的任何数据，只暴露「本机正在打开该站点」这一常规事实。
- 请求失败的站点在当前页面内不再重试；跨标签页的重复请求交给浏览器自身的 HTTP 缓存。
- 设置里关闭「显示图标」后不再有任何图标请求。

这是 Firefox 版**唯一**的额外网络行为；Chrome 版仍然不发任何自己的请求。

## 验证

```bash
npx --yes web-ext lint --source-dir dist/firefox --self-hosted
npx --yes web-ext run --source-dir dist/firefox --firefox=/Applications/Firefox.app/Contents/MacOS/firefox
```

`web-ext lint` 用 Mozilla 自己的校验器检查 manifest 与打包结构；`web-ext run` 会启动一个真实 Firefox 并
临时载入该目录，便于确认后台脚本与图标行为。两条命令只用于本地验证，不进入 `npm run release:check`。

当前 `web-ext lint` 报两条 **warning**，都不影响本地载入：

- `MISSING_DATA_COLLECTION_PERMISSIONS`：Mozilla 为 AMO 新提交要求的 `gecko.data_collection_permissions`
  字段。MarkTab 不上架 AMO，而该字段是一份对 Mozilla 的声明；在站点图标请求的行为确定下来之前不写一个
  不准确的声明。将来要上架时再补。
- `UNSAFE_VAR_ASSIGNMENT`（`innerHTML`）：来自打包后的框架代码，Chrome 构建同样存在，不是本版新增。

人工确认清单：

- 新标签页被 MarkTab 替换；
- 书签行显示站点图标；断网或站点没有 `favicon.ico` 时显示首字母块；
- `⌘K` / `Ctrl+K` 调色板可以检索书签；
- 工具栏弹窗显示数量统计，「收藏当前页面」能建书签；
- 界面上没有「打开书签管理器」按钮或菜单项；
- 在设置里改主题后按「重新载入」，设置仍在（扩展存储按固定 gecko id 保存在该 Firefox 配置里）。

## 为什么不上架 AMO

本轮范围只到「能在 Firefox 里装起来并用」。上架需要 Mozilla 账号、签名与 AMO 的元数据审核，并且会引入
一条与 Chrome 商店并行的发布链路——在此之前，Firefox 版只以本地载入的方式分发。
