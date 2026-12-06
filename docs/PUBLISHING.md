# Packaging and distribution

`modularob-connectors` is a public ESM DSH bundle with vendored YAML, no runtime dependencies and no install/prepare scripts. Keep its name consistent in package.json, cordis.patch.yml, the client module factory and plugin row key.

## Validate and publish

Run from the repository root:

```sh
npm test
npm pack --cache /tmp/modularob-npm-cache --pack-destination /tmp
npm publish /tmp/modularob-connectors-0.6.12.tgz --access public --registry=https://registry.npmjs.org/
```

Publishing requires an npm account authorized for this package (`npm login --registry=https://registry.npmjs.org/`). Never publish to a mirror. Confirm the official registry serves the intended version before announcing npm installation; mirrors may sync later.

Commit the tested files, then create the tag on that exact commit. Verify both the tag manifest and packed manifest have the same name/version before pushing:

```sh
git show HEAD:package.json
git tag -a v0.6.12 -m 'Release 0.6.12'
git show v0.6.12:package.json
git push origin main refs/tags/v0.6.12
gh release create v0.6.12 /tmp/modularob-connectors-0.6.12.tgz --verify-tag --title v0.6.12 --notes-file /tmp/modularob-release-notes.md
```

Historical tags v0.6.5 and v0.6.6 were one commit behind their corresponding package versions. `sh fix-tags.sh --check` checks the known local manifests and remote commit targets; `--apply` repairs only those two tags using leases against their observed remote objects, then re-reads the remote. It never deletes releases. Historical assets should be verified separately.

## CLI Commander integration

Maintain installer source here instead of editing Base64 by hand:

```sh
node scripts/patch-cli-commander.mjs /path/to/vault/.obsidian/plugins/cli-commander /tmp/modularob-connectors-0.6.12.tgz
```

This backs up main.js, embeds both platform scripts, copies the tarball and embeds its SHA256 validation. Ship main.js and the tarball together. It does not alter data.json. Reload CLI Commander after applying.

The scripts install the bundled connector with no network. Without the tarball environment variable they try the exact npm version on npmmirror, then npm official. Registry settings and retry timeouts are process-local. They install the replacement before removing the legacy package; failed installation stops before starting DSH Web. No blanket `pnpm approve --all` is needed.

## Verify a clean installation

```sh
dsh plugin --profile web add modularob-connectors@0.6.12 --registry=https://registry.npmmirror.com/
# If the mirror is stale:
dsh plugin --profile web add modularob-connectors@0.6.12 --registry=https://registry.npmjs.org/
# Offline connector install, with DSH and pnpm already available:
dsh plugin --profile web add /absolute/path/modularob-connectors-0.6.12.tgz
```

Restart DSH Web, confirm the connector row and vault picker load. For isolated validation, set HOME/DSH_HOME to a temporary directory rather than modifying a real profile.

Keep skills/LICENSE and the MIT license. The package must contain the vendored YAML distribution, client.js, styles.css, index.js, lib, skills and references, locale, icon, cordis.patch.yml and profile/VAULT.md. Review the bundled default profile before release.

## Desktop / Obsidian coexistence

The connector uses the current DSH origin for its API and client module; the Obsidian Web launcher uses fixed loopback port 30890, separate from Desktop port 3080. `lib/web-runtime.cjs` supplies CLI Commander launch-state parsing and authenticated liveness checks. The patcher embeds that helper directly in main.js; no external runtime .cjs is needed in the Obsidian plugin directory. The lib/web-runtime.cjs source remains available in the connector package and patch distribution. Both platform installers pass the official `--port 30890` flag, leave other listeners running and store Web-only state under `$DSH_HOME/obsidian-web` (default `~/.dsh/obsidian-web`). The old shared 3080 URL is intentionally not reused.

The patcher also embeds `lib/workspace-background.cjs` in main.js and registers its lifecycle. Include this source in patch ZIP distributions. On Obsidian's trusted local DSH Web views, it enables workspace-background transparency only when the connector reports its current palette is at defaults; unloading or navigation restores the original WebView style.

The fixed-port installer reuses an authenticated saved 30890 service. A foreign listener is never terminated and does not trigger a random-port fallback. DSH retains browser-session credentials in the Web profile; its launch token may rotate on restart. Already authenticated pages use the clean `http://127.0.0.1:30890/` address. CLI Commander reveals a matching loaded WebView instead of opening a duplicate, and renews an error page with the current launch URL.

The full CLI patch now includes the native empty-tab “打开 Deepseek Harness” action and its existing ribbon icon. Patch ZIPs must contain scripts/patch-cli-empty-state.mjs and scripts/cli-empty-state.cjs alongside the full patcher. Neither file is required as an external runtime in the Obsidian plugin directory.

The full patch also includes scripts/patch-cli-connector-settings.mjs. It adds the default-on modularobConnectorEnabled preference to CLI Commander data.json through its existing settings store. The shared entry controller updates the ribbon and all native empty-tab actions after settings load/save. Include this patcher in the ZIP; no extra runtime file is loaded by Obsidian.

The Obsidian drag bridge is embedded from lib/obsidian-drag.cjs. It prepares WebView hit testing before the native drag starts, captures the parent renderer drop across the full trusted view, and uses DSH’s native overlay and atomic file-reference insertion. Do not replace this with synthetic guest drop events alone.
