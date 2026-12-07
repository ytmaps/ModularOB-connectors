# Installation troubleshooting / 安装排查

Use the npm commands in [English README](../README.md#install) or [中文 README](../README.zh.md#安装) for both first installation and updates.

- **Requirements / 环境**: install DSH and pnpm 12.23.0 or newer. If `--minimum-release-age-exclude` is unknown, update pnpm with `npm install -g pnpm@latest --registry=https://registry.npmjs.org/`, then retry.
- **Old version / 旧版本**: pnpm's default release-age policy can select an older release even for `@latest`. Keep the connector-specific exception in the README command. No global release-age setting needs to change.
- **Registry / 安装源**: use `https://registry.npmjs.org/`. If it is unreachable, resolve the network problem and retry; an old mirror response is not proof that you have the latest version.
- **Profile / 配置隔离**: `web` and `desktop` install independently. Update the profile used by the UI you are viewing, and restart that DSH app.
- **Version check / 版本检查**: `npm view modularob-connectors@latest version --prefer-online --registry=https://registry.npmjs.org/` reads the official latest release. Check the current profile's plugin list for the installed version.
- **Update button / 更新按钮**: an incompatible, deprecated or unreachable latest release is reported as an error. A newer installed version is preserved. Local development links do not use the npm update button.

CLI Commander starts Web on `127.0.0.1:30890`, independent of Desktop. See [integration details](PUBLISHING.md#cli-commander-integration).

## Web recovery / Web 服务恢复

Uninstalling the global DSH CLI does not stop an already running Web process or remove its profile. That old process can keep the previous connector loaded after a reinstall. A restart can resolve “package moved / 请重启 DSH” and “bundle in use / 其他配置仍在使用这个组合包” caused by that old process. If another active configuration really uses the bundle, disable it before retrying the update.

In Obsidian's command palette, use:

- **CLI Commander: 重启DSH Web**: stop and restart the managed service on port 30890 using the current installation, then reload the Web view. Use this first for plugin update or enable/disable errors; retry the original action after restarting.
- **CLI Commander: 修复DSH Web**: stop the managed old service before repairing the CLI and connector from npm official latest, then start and reload Web. Use this after uninstalling DSH or when installation files are missing.

The same actions are available by right-clicking the DSH ribbon icon or in **CLI Commander settings → DSH Web 服务**. A normal ribbon click opens a healthy service immediately; if everything is installed but the service is stopped, it starts the installed CLI without reinstalling packages. A missing installation enters repair automatically. If installation files changed since launch, the existing page opens with a restart suggestion.

只卸载 npm 中的 DSH CLI，不会停止已有 Web 后台进程，也不会删除连接器 profile。遇到插件开关不生效、提示重启、更新时无法移除旧包，先执行 **重启DSH Web**，再重试插件操作；CLI 被卸载或安装文件缺失时执行 **修复DSH Web**。无需查找 PID 或手动结束进程。

Both actions preserve conversations and personal connector settings. Restarting interrupts any response currently being generated. Ownership must match the saved PID (or its child), DSH Web startup command and authenticated launch URL; an unverified listener is left running with an explanation. Desktop port 3080 is unaffected. Cancelling a repair closes its modal immediately and rolls back changed files in the background; a service stopped before repair remains stopped until the next launch.
