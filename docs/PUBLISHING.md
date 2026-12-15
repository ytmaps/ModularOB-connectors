# Packaging and distribution

Release **0.6.16** uses owner authentication for the JSON API and appearance events. Verify both the legacy two-argument route and the authenticated peer contract before publishing. Run the compatibility check with each new DSH release.

The DSH compatibility workflow tests the packaged connector against fixed 0.2.2 and 0.3 hosts and the npm latest tag on pushes to main, release tags and pull requests. Run it manually after a DSH upgrade, or use an isolated local DSH installation.

```sh
DSH_TEST_BIN=/path/to/dsh/lib/bin.js DSH_TEST_PACKAGE=/path/to/connector.tgz node --test test/host-compat.test.mjs
```

GitHub hosts source code and Git tags. npm official is the only connector distribution and update channel; GitHub Release assets and source archives are not installation inputs.

## Validate and publish

Run from the repository root:

```sh
npm test
npm run pack:check
node scripts/build-release.mjs /tmp/modularob-release
```

Set the intended version in `package.json` before building. Inspect the generated tarball and publish that exact artifact to `https://registry.npmjs.org/` with `npm publish <generated-tarball> --access public --tag latest --registry=https://registry.npmjs.org/`. Publishing requires an npm account authorized for this package. Prereleases must use a separate tag, such as `dev`, never `latest`.

After publishing, verify:

```sh
npm view modularob-connectors@latest name version dist.integrity --json --prefer-online --registry=https://registry.npmjs.org/
```

The published manifest, packed manifest and release Git tag must have the same version. Commit the tested files and tag that exact commit. GitHub Releases and uploaded connector tarballs are optional and are not required for installation.

Keep skills/LICENSE and the MIT license. The npm package must contain vendored YAML, client.js, styles.css, index.js, lib, skills and references, locale, icon, cordis.patch.yml and profile/VAULT.md. Review the bundled default profile before release.

## CLI Commander integration

`lib/install-lock.cjs` must be included in patch distributions and embedded before the transaction, preflight and service modules. Use callback replacements when embedding source so PowerShell dollar-quote sequences stay literal. Locks use owner/start/boot identity and track the installer process, never directory age alone. Recovery and release archive the old nonempty lock directory under a token-specific path; retain that archive as a concurrency fence. Test dead owners, PID reuse, live orphan installers, legacy reboot locks, simultaneous claims, old-owner release, and failed transaction cleanup on macOS and Windows.

Maintain installer source here instead of editing Base64 by hand:

```sh
node scripts/patch-cli-commander.mjs /path/to/vault/.obsidian/plugins/cli-commander
```

The patcher backs up main.js, embeds both platform installers and the Web runtime, and preserves data.json. Reload CLI Commander after applying. The generated patch ZIP contains patch sources, not a connector tarball. `lib/install-preflight.cjs` is also required in this ZIP. Its installer revision is shown in the dialog; bump that revision when changing the setup protocol so the installed Obsidian launcher can be identified separately from the connector's npm version.

Every installation/repair entry runs the shared preflight before the stop hook. Resolve and pin official DSH, connector and pnpm targets; verify their Node engines against the selected external Node. Use the same environment for npm and DSH. Verify the actual Obsidian installer version and perform a read-only current-vault CLI request; do not cache a failed probe across retries. A healthy open does not run network preflight. The obsolete independent preflight dialog is removed by the patcher.

Windows production uses a complete UTF-8 BOM script file with a terminating-error wrapper and explicit failure exits. Never replace it with `-Command -`. The transaction issues a unique run ID, requires a matching completion receipt, and runs final file/version/authenticated-service checks **before** committing or deleting rollback snapshots. Installer output alone, process exit zero and a historical URL are not postconditions. Capture stdout/stderr independently with UTF-8 decoders into token-redacted diagnostic logs outside rollback targets. Test the same production transaction and complete script on Windows; the fixture suite includes native `.cmd` tools, an `npm.ps1` trap, Chinese/space/half- and full-width parentheses paths, real loopback authentication, empty-success execution, parser errors and invalid authentication. A separate Windows job uses the reported npm 11.21.3 to download and install real DSH CLI and pnpm packages through the production bootstrap into a disposable prefix, then verifies both executable versions.

Always invoke the exact `npm.cmd` selected by preflight. npm's PowerShell shim reparses caller text; use a named argument array and quote comma-containing options. Preserve valid npm/pnpm store and cache configuration instead of replacing it with temporary paths. Only diagnostic logs use transaction-local `npm_config_logs_dir`; remove obsolete `npm_config_cache_dir` / `npm_config_store_dir` without forwarding pnpm settings through `npm_config_*`. Before rollback restores `.plugin-manager`, retain bounded, redacted npm and reported pnpm operation logs under `~/.dsh/logs/web-install/<runId>-npm/` and `<runId>-pnpm/`.

Repair resolves installed compatible DSH/pnpm manifests by their exact versions and resolves only the connector from official latest. Explicit DSH update still resolves the latest CLI. Compare the Web profile's `.modules.yaml` store record (JSON or legacy YAML) with `pnpm store path` in that profile. If they differ, back up then rebuild only the profile's derived dependencies; never rewrite the user's global store setting. First installation must leave a store usable by later ordinary plugin commands. The read-only-tool plan prevents an unplanned global install if tools change after preflight, and skips the global-prefix backup when no tool change is needed. Snapshot before stopping the verified service; after rollback, restart it if it was previously running.

`test/profile-repair-integration.test.mjs` uses real pnpm and isolated local fixture tarballs: existing-store installation, two remove/repair cycles, rebuilding dependencies from a retired temporary store, failure/cancellation rollback, and subsequent add/remove of another fixture plugin. It verifies the companion dependency, user settings and stable store remain usable. Run with `RUN_PROFILE_REPAIR_INTEGRATION=1`; CI covers macOS/Windows and the Linux package job. These are separate from the large real DSH/bootstrap download test.

Both installers query npm official latest with fresh metadata, install the resolved exact version with `--save-exact`, and verify the installed package name/version before starting Web. They exclude only this connector from pnpm's release-age policy, and ensure pnpm 12.23.0 or newer. Network access to npm official is required. They do not use GitHub, mirrors, or bundled connector packages.

The CLI exclusion is temporary. `lib/pnpm-policy.cjs` merges a persistent connector-only exception into the current profile's `pnpm-workspace.yaml`, preserving its YAML document and other policy entries. The Web installers run the same editor after verification and before further package operations; CLI Commander repairs existing Web profiles on load/open. The connector also applies it on activation and before its own updater calls the host, scoped by `profileContext.dir`. No global pnpm policy is relaxed. After editing the shared helper, run `node scripts/sync-pnpm-policy.mjs` to refresh both embedded installer copies; tests reject stale copies. Existing installation rollback snapshots include the workspace policy file.

CI runs a real-pnpm regression against a temporary loopback registry: a fresh connector initially blocks adding an unrelated fixture plugin; persisting the exception allows it without CLI flags, while a different fresh fixture package remains blocked. It never installs a user's requested real plugin.

## Verify a clean installation

Follow the version-free commands in [README](../README.md#install), using the matching Web or Desktop profile. For isolated validation, set HOME/DSH_HOME to a temporary directory rather than modifying a real profile. Restart DSH and confirm the connector row and vault picker load.

The update button reads npm official latest, checks compatibility through the host, and hands the confirmed exact version to the host updater. The host validates expected name/version and owns rollback; the connector checks the host outcome and installed version. A changed latest requires confirmation again. A failed metadata request must never be reported as already current.

## Desktop / Obsidian coexistence

The connector uses the current DSH origin for its API and client module; the Obsidian Web launcher uses fixed loopback port 30890, separate from Desktop port 3080. `lib/web-runtime.cjs` supplies CLI Commander launch-state parsing and authenticated liveness checks. The patcher embeds that helper directly in main.js; no external runtime .cjs is needed in the Obsidian plugin directory. The lib/web-runtime.cjs source remains available in the connector package and patch distribution. Both platform installers pass the official `--port 30890` flag, leave other listeners running and store Web-only state under `$DSH_HOME/obsidian-web` (default `~/.dsh/obsidian-web`). The old shared 3080 URL is intentionally not reused.

The patcher also embeds `lib/workspace-background.cjs` in main.js and registers its lifecycle. Include this source in patch ZIP distributions. On Obsidian's trusted local DSH Web views, it enables workspace-background transparency only when the connector reports its current palette is at defaults; unloading or navigation restores the original WebView style.

The fixed-port installer reuses an authenticated saved 30890 service. A foreign listener is never terminated and does not trigger a random-port fallback. DSH retains browser-session credentials in the Web profile; its launch token may rotate on restart. Already authenticated pages use the clean `http://127.0.0.1:30890/` address. CLI Commander reveals a matching loaded WebView instead of opening a duplicate, and renews an error page with the current launch URL.

## Install/open entry

The CLI Commander command is named “安装/打开DSH Web”; its `install-dsh-web` ID is unchanged. Before reusing a running service, it quickly checks that the CLI executable and intact npm connector exist on disk. A healthy service opens without spawning a CLI version check. When the service is stopped, version probing preserves the caller PATH and retries available nvm runtimes to avoid mistaking an incompatible Node environment for an uninstalled CLI, then starts the installed CLI without reinstalling packages. Missing or broken installs enter npm repair even when port 30890 is still serving an old process. Saved URLs and `dshWebInstalled` are historical hints, not installation evidence. Reload CLI Commander after patching its main.js to activate the new entry.

## Web lifecycle and recovery

`lib/web-service.cjs` is embedded by `scripts/patch-cli-web-service.mjs`. Include both in patch ZIPs. Commands `restart-dsh-web` and `repair-dsh-web`, the ribbon context menu and settings buttons expose the same lifecycle. Restart checks the CLI can run before stopping the service. Repair can stop an orphaned running service even after the CLI was uninstalled. All installer entry points stop a verified existing service before modifying package files, preventing an old runtime from retaining removed bundle fibers. Startup and installation completion reload an existing WebView with the new launch token.

Before sending a stop signal, verify the saved launch PID (including Windows launcher ancestry), authenticated loopback URL, listener command (`dsh web --port 30890`), process start time and unchanged command. Reject foreign or unverifiable listeners and an active installation lock. Send a normal termination request only to the verified listener, wait for the port to close, and report a timeout without force-killing it. Startup cleanup is restricted to the child it spawned. Desktop processes are outside this lifecycle.

Record an installation fingerprint in `obsidian-web/service.json` after a managed launch. A changed or unknown fingerprint offers a restart action once per plugin session while preserving immediate opening. The fingerprint uses resolved executable/package locations and file metadata, not conversation data or authentication tokens. Native DSH plugin manager safeguards remain in place; these entries resolve stale-runtime problems, not genuinely shared bundle dependencies.

## Cancellation and progress

The installation modal offers Cancel installation while running; Escape and backdrop dismissal follow the same cancellation path. The modal closes immediately on cancellation; process-tree termination and rollback continue in the background. Another installation is blocked until cleanup settles, and a notice reports completion or a recoverable error. Existing global programs and Web installation files are snapshotted, while user conversation data and connector preferences are excluded from rollback. npm/pnpm download caches are isolated in the transaction directory. A cleanup failure preserves its recovery journal and reports the path rather than claiming success. The lifecycle hook stops a verified old service before the transaction starts; cancellation does not restart that old process. Only the transaction's process group and explicitly announced server PID are stopped during rollback. Installer scripts no longer append to shell startup files.

Four labeled milestones use native theme colors, accessible status text and a restrained responsive layout. The patcher embeds both the transaction runner and modal into main.js; include `lib/install-transaction.cjs` and `scripts/install-modal.cjs` in patch ZIPs. No separate Obsidian CSS update is required.

CLI Commander Windows npm operations must use the preflight-selected system Node executable and the validated npm package JS entry. Embed `lib/install-npm.cjs` before transaction/preflight and include it in patch archives. Pass `DSH_NODE_EXECUTABLE`, `DSH_NPM_CLI_JS`, and `DSH_NPM_PREFIX` through the installation plan; never resolve the backup prefix again via PATH or treat shell output as a command. Keep the connector package version unchanged for installer-only repairs.
