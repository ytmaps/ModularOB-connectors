[English](README.md) | 简体中文

# DeepSeek Harness 的 ModularOB 连接器

[![npm 版本](https://img.shields.io/npm/v/modularob-connectors)](https://www.npmjs.com/package/modularob-connectors)

**0.6.16** 支持 DSH 0.2.2 和 0.3，按宿主提供的认证接口自动适配。若升级后无法读取仓库，请更新连接器，重启 DSH 并重新打开会话。

只做三件事：

1. **原生模型菜单里的仓库选择器。** 列表来自 Obsidian 自己的仓库注册表（`obsidian.json`），选择按对话保存。
2. **DSH 原生的仓库说明。** `profile/VAULT.md` 内置了作者自己的仓库结构和工作流，只会在“已选择仓库”的对话中作为系统提示词的一部分发送。用分页表单编辑；它不是 FlowText 的文件，也不包含 FlowText 专用字段。
3. **官方 Obsidian 连接器技能。** Markdown、Bases、Canvas、CLI、Headless、Defuddle、Knap 注册为 DSH 技能；**SKILLS** 页签可以逐个开启或关闭，立即生效并在重启后保留。

还有一个 `obsidian_file` 工具，让代理用仓库相对路径读取、列出、搜索、创建或更新文件。它存在的原因是：受沙箱限制的 shell 不能写会话工作区之外的文件；其余工作交给技能。

## 安装

根据使用的 DSH 应用选择安装或更新命令。

**桌面版**

先打开一次桌面应用并完全退出。使用桌面应用提供的 `dsh`。若提示 `managed exclusively by the Electron application`，请切换到桌面应用自带的命令。macOS 默认安装时，可将下方开头的 `dsh` 替换为 `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`。

```sh
dsh plugin --profile desktop add modularob-connectors@latest --config.minimum-release-age-exclude=modularob-connectors --registry=https://registry.npmjs.org/
```

**Web 版**

先停止 Web 服务。需要已安装 DSH 和 pnpm 12.23.0 或更新版本。

```sh
dsh plugin --profile web add modularob-connectors@latest --minimum-release-age-exclude=modularob-connectors --registry=https://registry.npmjs.org/
```

同一条命令可用于首次安装和更新，目标始终是 npm 官方源的 `latest` 正式版。发布等待期仅对本连接器排除。CLI Commander 会将该例外保存到 Web profile；连接器加载时也会保存当前 profile 的例外，避免后续安装其他插件时被连接器的新版本拦截。

安装后重新启动对应的 DSH，在 **插件** 页启用 **Obsidian 连接器**。桌面版和 Web 版的安装及设置相互独立。

手动启动 Web：

```sh
dsh web --host 127.0.0.1 --port 30890 --no-open
```

CLI Commander 同样从 npm 官方源安装最新版。插件更新或启停异常时，在 Obsidian 命令面板执行 **CLI Commander: 重启DSH Web**；CLI 被卸载或安装损坏时执行 **CLI Commander: 修复DSH Web**。也可右键 DSH 图标操作。详细说明见[安装排查](docs/INSTALL.md#web-recovery--web-服务恢复)和 [CLI Commander 集成](docs/PUBLISHING.md#cli-commander-integration)。

## 左侧栏入口与总开关

左侧栏现在会在“插件”“自动化任务”旁边显示 **Obsidian 连接器** 行（英文界面为 **Obsidian Connector**）。点击后会在主区域打开连接器的分页设置页，不必再绕到“设置 → 插件”。

设置页顶部有 **启用** 开关：

- 开启：`obsidian_file` 工具、连接器技能、仓库菜单/logo、提示词上下文都生效。
- 关闭：这些功能停止，但设置页仍然保留，可以随时重新开启。

这是功能开关，不是卸载。若要真正卸载 DSH bundle，请到“设置 → 插件”里关闭对应 bundle。

## 一键更新

设置页工具栏的 **更新** 按钮从 npm 官方源检查 `latest`，验证 DSH 兼容性后，为当前 profile 安装已确认的精确版本。当前版本较新时不会降级；如提示需要重启，请重新启动 DSH。

个人设置会保留。更新前会把 `profile.md`、`state.json`、`skills.json` 和当前 profile 的配色设置备份到 `$DSH_HOME/obsidian-connector/backups/update-<时间戳>/`。自定义的 `profile.md` 不会被新版内置默认值覆盖。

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

连接器支持工作区背景图片透明适配、自动关联当前仓库并记住明确取消、固定 30890 端口，以及空白页「打开 Deepseek Harness」入口。样式页保留工具栏；Obsidian 内路径选择默认使用当前仓库，桌面端保留仓库下拉框。配套 CLI Commander 补丁将运行时内嵌进 main.js。详见[自动关联仓库说明](docs/AUTO-VAULT.zh.md)。

连接器支持从 Obsidian 文件列表把文件、文件夹或多选项目拖入 DSH 对话页面，松开后添加原生文件引用，保留草稿并由用户决定何时发送。需要同时更新连接器和配套 CLI Commander 补丁；桥接内嵌在 main.js 中。只有当前 CLI Commander 管理的本地 DSH 网页接收仓库路径，系统文件和普通文本拖拽沿用原有行为。

CLI Commander 设置新增“ModularOB 连接器”开关，默认开启。关闭后立即隐藏 DSH Ribbon 图标和新标签页入口，重启后保留关闭状态；已有 DSH 网页仍可使用。重新开启即可恢复入口。
