# Packaging and distribution

`modularob-connectors` is a public ESM DSH bundle with vendored YAML, no runtime dependencies and no install/prepare scripts. Keep its name consistent in package.json, cordis.patch.yml, the client module factory and plugin row key.

## Validate and publish

Run from the repository root:

```sh
npm test
npm pack --cache /tmp/modularob-npm-cache --pack-destination /tmp
npm publish /tmp/modularob-connectors-0.6.9.tgz --access public --registry=https://registry.npmjs.org/
```

Publishing requires an npm account authorized for this package (`npm login --registry=https://registry.npmjs.org/`). Never publish to a mirror. Confirm the official registry serves the intended version before announcing npm installation; mirrors may sync later.

Commit the tested files, then create the tag on that exact commit. Verify both the tag manifest and packed manifest have the same name/version before pushing:

```sh
git show HEAD:package.json
git tag -a v0.6.9 -m 'Release 0.6.9'
git show v0.6.9:package.json
git push origin main refs/tags/v0.6.9
gh release create v0.6.9 /tmp/modularob-connectors-0.6.9.tgz --verify-tag --title v0.6.9 --notes-file /tmp/modularob-release-notes.md
```

Historical tags v0.6.5 and v0.6.6 were one commit behind their corresponding package versions. `sh fix-tags.sh --check` checks the known local manifests and remote commit targets; `--apply` repairs only those two tags using leases against their observed remote objects, then re-reads the remote. It never deletes releases. Historical assets should be verified separately.

## CLI Commander integration

Maintain installer source here instead of editing Base64 by hand:

```sh
node scripts/patch-cli-commander.mjs /path/to/vault/.obsidian/plugins/cli-commander /tmp/modularob-connectors-0.6.9.tgz
```

This backs up main.js, embeds both platform scripts, copies the tarball and embeds its SHA256 validation. Ship main.js and the tarball together. It does not alter data.json. Reload CLI Commander after applying.

The scripts install the bundled connector with no network. Without the tarball environment variable they try the exact npm version on npmmirror, then npm official. Registry settings and retry timeouts are process-local. They install the replacement before removing the legacy package; failed installation stops before starting DSH Web. No blanket `pnpm approve --all` is needed.

## Verify a clean installation

```sh
dsh plugin --profile web add modularob-connectors@0.6.9 --registry=https://registry.npmmirror.com/
# If the mirror is stale:
dsh plugin --profile web add modularob-connectors@0.6.9 --registry=https://registry.npmjs.org/
# Offline connector install, with DSH and pnpm already available:
dsh plugin --profile web add /absolute/path/modularob-connectors-0.6.9.tgz
```

Restart DSH Web, confirm the connector row and vault picker load. For isolated validation, set HOME/DSH_HOME to a temporary directory rather than modifying a real profile.

Keep skills/LICENSE and the MIT license. The package must contain the vendored YAML distribution, client.js, styles.css, index.js, lib, skills and references, locale, icon, cordis.patch.yml and profile/VAULT.md. Review the bundled default profile before release.

## Desktop / Obsidian coexistence

The connector uses the current DSH origin for its API and client module; it has no fixed port. `lib/web-runtime.cjs` supplies CLI Commander launch-state parsing and authenticated liveness checks. The patcher embeds that helper directly in main.js; no external runtime .cjs is needed in the Obsidian plugin directory. The lib/web-runtime.cjs source remains available in the connector package and patch distribution. Both platform installers pass the official `--port 0` flag, leave other listeners running and store Web-only state under `$DSH_HOME/obsidian-web` (default `~/.dsh/obsidian-web`). The old shared 3080 URL is intentionally not reused.
