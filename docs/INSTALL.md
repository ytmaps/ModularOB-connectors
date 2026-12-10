# Installation troubleshooting / 安装排查

Use the npm commands in [English README](../README.md#install) or [中文 README](../README.zh.md#安装) for both first installation and updates.

- **Requirements / 环境**: install DSH and pnpm 12.23.0 or newer. If `--minimum-release-age-exclude` is unknown, update pnpm with `npm install -g pnpm@latest --registry=https://registry.npmjs.org/`, then retry.
- **Old version / 旧版本**: pnpm's default release-age policy can select an older release even for `@latest`. Keep the connector-specific exception in the README command. The CLI flag applies only to that command; CLI Commander and the connector save a persistent exception in the current profile's `pnpm-workspace.yaml`. No global release-age setting needs to change.
- **Registry / 安装源**: use `https://registry.npmjs.org/`. If it is unreachable, resolve the network problem and retry; an old mirror response is not proof that you have the latest version.
- **Profile / 配置隔离**: `web` and `desktop` install independently. Update the profile used by the UI you are viewing, and restart that DSH app.
- **Version check / 版本检查**: `npm view modularob-connectors@latest version --prefer-online --registry=https://registry.npmjs.org/` reads the official latest release. Check the current profile's plugin list for the installed version.
- **Update button / 更新按钮**: an incompatible, deprecated or unreachable latest release is reported as an error. A newer installed version is preserved. Local development links do not use the npm update button.

CLI Commander starts Web on `127.0.0.1:30890`, independent of Desktop. See [integration details](PUBLISHING.md#cli-commander-integration).

## First installation checks / 首次安装检测

First installation and repair use the same mandatory checks before stopping an existing service or changing installation files. The dialog checks an external system Node.js (at least 24.9.0 and satisfying the target npm manifests), npm, the Obsidian **installer** version (at least 1.12.7), a real CLI connection to the current vault, npm official metadata and port 30890. The app version never substitutes for an unknown installer version. Enable and register Obsidian CLI in Settings → General. After fixing a prerequisite, select **重新检测**; every check runs again.

A healthy existing service still opens directly. A first installation is labelled installation, while an incomplete previous installation is labelled repair; neither path emits duplicate repair notices. The dialog shows its installer revision. Updating the connector's npm package alone does not update the embedded CLI Commander installer; apply the current CLI Commander patch and reload the Obsidian plugin.

Windows executes a UTF-8 BOM `.ps1` file with `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File`, not interactive standard-input parsing. Installation requires a fresh execution receipt, the expected installed package versions, a runnable DSH CLI and an authenticated service on 30890. Missing or failed verification rolls back installation-owned files even if the script exits zero. Service readiness and opening the Obsidian page are separate results; a page-opening failure does not trigger a browser fallback or pretend the page opened.

Installer revision `web-setup-20261210.1` uses the checked system `node.exe` plus a validated npm JavaScript entry on Windows and preserves normal npm/pnpm cache and store configuration. npm paths never pass through `npm.cmd` / `cmd.exe` in CLI Commander. Preflight checks a single absolute global prefix and its write access, then passes it unchanged to backup and installation; Chinese characters, spaces and half/full-width parentheses are supported. Invalid npm output fails before service shutdown or package mutation, with separate exit-code/stdout/stderr diagnostics. A pnpm store is persistent installation state: it must never point into the transaction's temporary directory. Repair reuses compatible installed DSH CLI and pnpm versions; the connector target is resolved from npm official latest. If the current Web profile records a different store, its dependencies are backed up and rebuilt using the effective stable store, retaining its other dependency declarations and user settings. A routine connector-only repair does not back up or modify the global tool prefix.

Rollback backups are prepared before stopping the verified existing service. Cancellation and failure restore owned files and attempt to restart that service when it was previously running. Failed operations retain redacted npm and pnpm diagnostic files beside the main installation log in `~/.dsh/logs/web-install/<runId>-npm/` and `<runId>-pnpm/` (`%USERPROFILE%\.dsh\logs\web-install` on Windows), before restoring `.plugin-manager`. The dialog preserves pnpm error codes and reports a failed service restoration separately. Updating the npm connector alone does not update the installer embedded in CLI Commander; apply the current installer patch and reload CLI Commander.

Installation locks record an owner PID, process start identity, system boot identity and tracked installer child. Before repair or restart, abandoned locks are recovered only after confirming the recorded task ended. Legacy empty locks are recovered after a system reboot or a verified full Obsidian restart; unverified or live tasks stay protected. Completed and abandoned lock records are archived under `$DSH_HOME/.web-install-lock-history`, so concurrent recovery cannot delete a new task’s lock. Temporary-directory cleanup errors cannot skip lock release.

Installation diagnostics remain under `$DSH_HOME/logs/web-install` (default `~/.dsh/logs/web-install`), separate from the server's `web.log`. The error dialog offers **复制诊断** and the log path. Launch tokens are redacted. Cancelling still closes the dialog immediately while process cleanup and rollback finish in the background.

## Later plugin installations / 后续安装其他插件

pnpm verifies existing lockfile dependencies when adding another plugin. A recently published `modularob-connectors` installed with a temporary CLI exception can therefore block an unrelated plugin's installation. The shared policy editor merges the package-name exception `modularob-connectors` into `minimumReleaseAgeExclude` in the current profile, preserving comments, other exceptions, permissions and release-age rules. It reports malformed configuration instead of replacing it. Local development links and archive installs are left alone.

Web installers save this policy after verifying the connector and before any further pnpm command. CLI Commander repairs it on load and when opening an existing installation, including an already installed 0.6.13. The connector saves it on activation in both Web and Desktop, and its updater saves it before invoking a package update. For a manual npm installation, start the matching DSH profile and enable the connector before installing another plugin. Merely passing the README's CLI exception does not persist it; older published connector packages need the updated CLI Commander or the manual remedy below.

For an older installation, keep existing YAML settings and add `modularob-connectors` to the current profile's `minimumReleaseAgeExclude` list. This avoids repeating CLI exceptions for unrelated package operations. It does not exempt the newly added plugin or its dependencies, which may independently need to satisfy pnpm's release-age policy. Do not delete the lockfile to work around an age-policy error.

## Web recovery / Web 服务恢复

Uninstalling the global DSH CLI does not stop an already running Web process or remove its profile. That old process can keep the previous connector loaded after a reinstall. A restart can resolve “package moved / 请重启 DSH” and “bundle in use / 其他配置仍在使用这个组合包” caused by that old process. If another active configuration really uses the bundle, disable it before retrying the update.

In Obsidian's command palette, use:

- **CLI Commander: 重启DSH Web**: stop and restart the managed service on port 30890 using the current installation, then reload the Web view. Use this first for plugin update or enable/disable errors; retry the original action after restarting.
- **CLI Commander: 修复DSH Web**: stop the managed old service before repairing the CLI and connector from npm official latest, then start and reload Web. Use this after uninstalling DSH or when installation files are missing.

The same actions are available by right-clicking the DSH ribbon icon or in **CLI Commander settings → DSH Web 服务**. A normal ribbon click opens a healthy service immediately; if everything is installed but the service is stopped, it starts the installed CLI without reinstalling packages. A missing installation enters repair automatically. If installation files changed since launch, the existing page opens with a restart suggestion.

只卸载 npm 中的 DSH CLI，不会停止已有 Web 后台进程，也不会删除连接器 profile。遇到插件开关不生效、提示重启、更新时无法移除旧包，先执行 **重启DSH Web**，再重试插件操作；CLI 被卸载或安装文件缺失时执行 **修复DSH Web**。无需查找 PID 或手动结束进程。

Both actions preserve conversations and personal connector settings. Restarting interrupts any response currently being generated. Ownership must match the saved PID (or its child), DSH Web startup command and authenticated launch URL; an unverified listener is left running with an explanation. Desktop port 3080 is unaffected. Cancelling a repair closes its modal immediately and rolls back changed files in the background; a service stopped before repair remains stopped until the next launch.
