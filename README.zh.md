[English](README.md) | 简体中文

# DeepSeek Harness 的 ModularOB 连接器

当前版本：**0.6.12**。

只做三件事：

1. **原生模型菜单里的仓库选择器。** 列表来自 Obsidian 自己的仓库注册表（`obsidian.json`），选择按对话保存。
2. **DSH 原生的仓库说明。** `profile/VAULT.md` 内置了作者自己的仓库结构和工作流，只会在“已选择仓库”的对话中作为系统提示词的一部分发送。用分页表单编辑；它不是 FlowText 的文件，也不包含 FlowText 专用字段。
3. **官方 Obsidian 连接器技能。** Markdown、Bases、Canvas、CLI、Headless、Defuddle、Knap 注册为 DSH 技能；**SKILLS** 页签可以逐个开启或关闭，立即生效并在重启后保留。

还有一个 `obsidian_file` 工具，让代理用仓库相对路径读取、列出、搜索、创建或更新文件。它存在的原因是：受沙箱限制的 shell 不能写会话工作区之外的文件；其余工作交给技能。

## 安装

先选择与 DSH 界面一致的 profile：桌面版用 `desktop`，`dsh web` 用 `web`。

### 安装方式（按网络环境选择）

`github:owner/repo` 这种简写**不带提交号**时，pnpm 需要通过 HTTPS 执行 `git ls-remote` 解析分支引用，
GitHub 访问受限时会卡约 75 秒再报 `ERR_PNPM_GIT_RESOLVE_FAILED`。请按下面的顺序选择：

**1. npm registry（推荐，可用国内镜像）**

```sh
dsh plugin --profile desktop add modularob-connectors --registry=https://registry.npmmirror.com/
dsh plugin --profile web     add modularob-connectors --registry=https://registry.npmmirror.com/
```

镜像未同步时使用 `--registry=https://registry.npmjs.org/` 重试。npm 方式需先完成发布。

本次发布配套的 CLI Commander 安装器优先使用内附且校验 SHA256 的连接器安装包，这一步无需联网；没有内附包时依次尝试 npmmirror 和 npm 官方源。首次安装 DSH CLI / pnpm 仍需联网。安装器源码在 `installers/`，`scripts/patch-cli-commander.mjs` 可同步两个平台的嵌入脚本和安装包。连接器不需要全量批准构建脚本。

**2. 离线 tarball（已安装 DSH 和 pnpm 时无需联网）**

```sh
dsh plugin --profile web add /绝对路径/modularob-connectors-<版本>.tgz
```

**3. 源码归档（无 git）**

```sh
dsh plugin --profile web add https://codeload.github.com/ytmaps/ModularOB-connectors/tar.gz/<40位提交号>
```

也可以在 DSH 对话里让代理安装：

> 安装 Obsidian 连接器，来源 `modularob-connectors`。

安装后打开 **插件**，启用 **Obsidian connector**；如果仓库行没有出现，重新加载一次。

### 配合 `dsh web` 使用

`dsh web` 使用独立的 `web` profile。CLI Commander 以 `--host 127.0.0.1 --port 30890 --no-open` 启动，固定使用 30890 端口，与桌面端 3080 分开，插件更新或服务重启后地址保持不变。实际 token URL 保存在 `~/.dsh/obsidian-web/url`，重用前验证认证结果；旧的 3080 地址会被忽略，不再停止其他进程。

[官方 CLI 参数](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cli-help.md)也支持指定端口，如 `dsh web --port 3081`。手动安装示例：

```sh
dsh web --host 127.0.0.1 --port 30890 --no-open

dsh plugin --profile web add modularob-connectors

dsh web --host 127.0.0.1 --port 30890 --no-open
```

Host 与 Obsidian 在同一台电脑上运行，因此仓库发现、`obsidian_file`、Obsidian CLI 和活动笔记与桌面版一致。`dsh web` 只监听 `127.0.0.1`。

连接器的左侧栏入口和设置页属于 Web 客户端。0.6.4 及之后导出了 `./package.json`，Web 的 client-module 图才能解析插件；更早的安装可能只加载 Host 半边，而静默缺少左侧栏/设置页。请使用 0.6.5 或更新版本。

### 从 release 压缩包安装（不需要 Git）

下载最新 release 的 `.tgz`，为对应 profile 安装：

```sh
dsh plugin --profile <profile> add /绝对路径/modularob-connectors-0.6.12.tgz
```

`dsh web` 使用：

```sh
dsh plugin --profile web add /绝对路径/modularob-connectors-0.6.12.tgz
```

也可以在“插件”页直接选择压缩包。

### 从 GitHub 源码归档安装（不需要 Git）

```sh
dsh plugin --profile <profile> add https://github.com/ytmaps/ModularOB-connectors/archive/refs/heads/main.tar.gz
```

`dsh web` 使用：

```sh
dsh plugin --profile web add https://github.com/ytmaps/ModularOB-connectors/archive/refs/heads/main.tar.gz
```

源码归档不需要 Git，也不需要 GitHub Release。安装后重启 `dsh web`，让 profile 重新组合。

## 左侧栏入口与总开关

左侧栏现在会在“插件”“自动化任务”旁边显示 **Obsidian 连接器** 行（英文界面为 **Obsidian Connector**）。点击后会在主区域打开连接器的分页设置页，不必再绕到“设置 → 插件”。

设置页顶部有 **启用** 开关：

- 开启：`obsidian_file` 工具、连接器技能、仓库菜单/logo、提示词上下文都生效。
- 关闭：这些功能停止，但设置页仍然保留，可以随时重新开启。

这是功能开关，不是卸载。若要真正卸载 DSH bundle，请到“设置 → 插件”里关闭对应 bundle。

## 一键更新

设置页工具栏有 **更新** 按钮，不要求当前安装是 Git：

- npm 安装通过配置的 registry 检查和更新，不再访问 GitHub；其他安装读取 GitHub 最新 release，优先使用其中的 `.tgz` 资产。Git、压缩包、registry、本地路径、链接安装都可以用。
- 如果最新 release 没有压缩包资产，会回退到 GitHub 最新提交的源码归档；pnpm 可以直接处理该归档，**不需要 Git 二进制，也不要求当前是 Git 安装**。
- 更新可能把安装源切换为 release 压缩包，但不会修改个人设置。
- 有 release `.tgz` 时优先使用，但不是必需；源码归档始终可用。
- 个人设置会保留。更新前会把 `profile.md`、`state.json`、`skills.json` 复制到 `$DSH_HOME/obsidian-connector/backups/update-<时间戳>/`，更新只替换插件代码。
- 在设置页自定义过的 profile 保存为 `profile.md`，不会被新版内置默认值覆盖。
- 通用更新器从 0.6.2 开始；当前版本是 0.6.12。0.6.1 及更早用户需要先手动更新一次，建议直接用上面的源码归档或压缩包命令；之后即可不依赖 Git 一键更新。

## 使用

1. 安装 bundle 并打开一个对话。
2. 打开输入框的模型菜单（显示模型和推理等级的那一行），选择 **Obsidian 仓库**。
3. 让代理处理笔记。它会收到仓库名称、路径和内置仓库说明，并按需加载相应的 Obsidian 技能。

也可以在左侧栏 **Obsidian 连接器** 行编辑仓库说明；或从 **插件** 页进入 **Obsidian connector**，点击带箭头的行标题。保存后下一条消息生效，不需要重启。

技能通过 `bash` 调用 Obsidian CLI（需要 Obsidian 桌面版打开并启用 CLI），Sync/Publish 使用 Obsidian Headless（`ob`）。Defuddle 和 Knap 只在用户同意时由代理从 npm 安装。

## 技能

连接器内置 7 个官方技能。打开 **SKILLS** 页签可以查看每个技能的名称、描述并开关。开关对下一条模型请求生效，状态保存在 `$DSH_HOME/obsidian-connector/skills.json`。当前版本不提供新增或删除技能。

## 仓库说明与设置编辑器

左侧栏的 **Obsidian 连接器** 行打开的就是设置页；也可以从“设置 → 插件”进入。

- `profile/VAULT.md` 是内置默认值。仓库里带的是作者自己的完整说明；换仓库使用前请替换文件或在设置页编辑。
- 只有在当前对话**已选择仓库**时，它才会作为系统提示词 section 注入；未选择仓库的会话不产生额外 token。
- 编辑后保存到 `$DSH_HOME/obsidian-connector/profile.md`（0600），覆盖内置文本。**恢复默认**会删除这份覆盖。
- 仓库说明是一份全局文本，应用到当前对话所选的任意仓库。切换主仓库时请按新仓库修改。
- 上限 64,000 字符。发送时使用 `interpolate: false`，所以 `{{...}}` 不会被当作提示词变量。

设置页是分页表单，不是原始文本框：

| 页签 | 编辑内容 |
|---|---|
| 资料类型 | 标题、ID、目录、别名、日期规则 |
| 路径规则 | 路径 glob 和一段多行规则 |
| 模板 | 模板标题、ID、文件路径、别名 |
| 创建默认 | 默认新建目录、图片/附件目录、默认模板，以及目录/模板绑定摘要 |
| 正文 / 工作流 | 自由 Markdown 章节，例如仓库概览和卢曼工作流 |
| SKILLS | 开启/关闭 7 个内置连接器技能，立即生效 |
| 高级 | 源码模式、解析警告、活动笔记开关 |

- 每张卡片和列表都有 `+` / `−`，删除会二次确认。
- 路径字段有 **选择** 按钮，从选定的校验仓库中列出文件夹。
- **源码** 模式显示精确的已保存 profile；切回表单会重新解析。
- 顶部有 **读取当前活动笔记**（默认开启）。当选中的仓库在 Obsidian 中处于活动状态时，下一轮提示词上下文会包含当前笔记路径，路径规则才能生效。

仓库说明是 DSH 原生格式：`search-mode`、`search`、`imports` 等 FlowText 专用字段不属于该 schema。

## 仓库发现

Obsidian 的仓库列表位于：

- macOS：`~/Library/Application Support/obsidian/obsidian.json`
- Windows：`%APPDATA%/obsidian/obsidian.json`
- Linux：`${XDG_CONFIG_HOME:-~/.config}/obsidian/obsidian.json`

可以用 `obsidianConfigFile` 或 `OBSIDIAN_CONFIG_PATH` 指定其他文件。配置中的仓库会加入发现列表。

## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `vaults` | `[]` | 额外仓库：路径或 `{ name, path }` 对象。 |
| `obsidianConfigFile` | 平台路径 | 覆盖 Obsidian 注册表文件。 |
| `allowWrite` | `true` | 设为 `false` 时 `obsidian_file` 只读。 |
| `maxReadBytes` | `400000` | 单次读取返回的最大文本，超出会截断。 |
| `maxWriteBytes` | `1048576` | 单次写入上限（最高 5 MiB）。 |
| `stateFile` | `$DSH_HOME/obsidian-connector/state.json` | 按对话保存的仓库选择。 |

## `obsidian_file` 工具

| 动作 | 行为 |
|---|---|
| `read` | 读取一个 `.md`、`.canvas`、`.base` 或 `.txt` 文件。 |
| `write` | 创建、覆盖或追加这些类型的文件。 |
| `list` | 列出文档路径，可限定文件夹。 |
| `search` | 在笔记中查找字面文本，返回 `path:line: text`。 |

路径都是仓库相对路径。拒绝 `..`、隐藏路径和指向仓库外部的符号链接。写入是原子的，并受 `allowWrite` 控制。其他文本文件（例如 `.md` 笔记）也可以用 DSH 的普通 read 工具读取；工作区外的写入通过 `obsidian_file`。

## 技能来源

`skills/` 目录是官方 [obsidianmd/obsidian-skills](https://github.com/obsidianmd/obsidian-skills) 插件内容（MIT），包含其链接指向的参考文件。每个技能以所在目录作为 resource base，所以 `references/...` 链接可以解析。

## 限制

- 对话在用户选择之前没有仓库；`obsidian_file` 会明确报告，而不是猜测。
- 选择器位于模型菜单，harness 只有在对话已有 session 时才渲染它。全新对话请先发一条消息，再选择仓库；选择对本次对话剩余部分生效。
- 仓库说明只有选择仓库后才会注入。它是一份全局文本，不是按仓库区分。
- 选择保存在插件旁边（`stateFile`），不在会话日志里。fork 的对话在再次选择前没有仓库，replay 也不会重建选择。
- CLI 技能需要 Obsidian 桌面版运行并启用 CLI。Headless 技能需要 Node.js 22+ 和单独登录；Sync/Publish 需要订阅。
- Defuddle 和 Knap 不内置；技能里说明了安装方式。
- 输入框选择器需要 harness Web GUI 通过 `http://` 提供。API 不可达时控件保持隐藏。

## 开发

```sh
npm test
npm run pack:check
```

打包和发布见 [docs/PUBLISHING.md](docs/PUBLISHING.md)。


[连接器样式设置说明](docs/APPEARANCE.zh.md)

0.6.12 支持工作区背景图片透明适配、自动关联当前仓库并记住明确取消、固定 30890 端口，以及空白页「打开 Deepseek Harness」入口。样式页保留工具栏；Obsidian 内路径选择默认使用当前仓库，桌面端保留仓库下拉框。配套 CLI Commander 补丁将运行时内嵌进 main.js。详见[自动关联仓库说明](docs/AUTO-VAULT.zh.md)。

0.6.12 支持从 Obsidian 文件列表把文件、文件夹或多选项目拖入 DSH 对话页面，松开后添加原生文件引用，保留草稿并由用户决定何时发送。需要同时更新连接器和配套 CLI Commander 补丁；桥接内嵌在 main.js 中。只有当前 CLI Commander 管理的本地 DSH 网页接收仓库路径，系统文件和普通文本拖拽沿用原有行为。

CLI Commander 设置新增“ModularOB 连接器”开关，默认开启。关闭后立即隐藏 DSH Ribbon 图标和新标签页入口，重启后保留关闭状态；已有 DSH 网页仍可使用。重新开启即可恢复入口。
