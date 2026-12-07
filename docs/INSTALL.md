# Installation troubleshooting / 安装排查

Use the npm commands in [English README](../README.md#install) or [中文 README](../README.zh.md#安装) for both first installation and updates.

- **Requirements / 环境**: install DSH and pnpm 12.23.0 or newer. If `--minimum-release-age-exclude` is unknown, update pnpm with `npm install -g pnpm@latest --registry=https://registry.npmjs.org/`, then retry.
- **Old version / 旧版本**: pnpm's default release-age policy can select an older release even for `@latest`. Keep the connector-specific exception in the README command. No global release-age setting needs to change.
- **Registry / 安装源**: use `https://registry.npmjs.org/`. If it is unreachable, resolve the network problem and retry; an old mirror response is not proof that you have the latest version.
- **Profile / 配置隔离**: `web` and `desktop` install independently. Update the profile used by the UI you are viewing, and restart that DSH app.
- **Version check / 版本检查**: `npm view modularob-connectors@latest version --prefer-online --registry=https://registry.npmjs.org/` reads the official latest release. Check the current profile's plugin list for the installed version.
- **Update button / 更新按钮**: an incompatible, deprecated or unreachable latest release is reported as an error. A newer installed version is preserved. Local development links do not use the npm update button.

CLI Commander starts Web on `127.0.0.1:30890`, independent of Desktop. See [integration details](PUBLISHING.md#cli-commander-integration).
