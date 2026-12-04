# Packaging and distribution

The connector is a bundle package with no runtime dependencies.

## Name consistency

The package name appears in four places and must match:

1. `package.json` → `name`
2. `cordis.patch.yml` → the inserted row's `name`
3. `client.js` → `window.__ModuleLoader__.load({ id: ... })`
4. `client.js` → the `plugins.row.config` key, `<package>#<row id>`

## Local install

```sh
plugin_manager install_bundle /absolute/path/to/dsh-obsidian-connector
```

A linked directory is read in place; restart the plugin row (or the harness) after changing the Host half. The composer picker is a client module and appears after the page reloads.

## Publish to GitHub

The repository root must be this package directory (the directory containing `package.json`), not its parent.

```sh
cd /Users/ytmaps/Documents/未命名文件夹/dsh-obsidian-connector
git init
git add .
git commit -m "Obsidian connector for DeepSeek Harness"
git branch -M main
git remote add origin https://github.com/ytmaps/ModularOB-connectors.git
git push -u origin main
```

If the GitHub repository already has commits, clone it, copy these files into the clone, then commit and push instead of `git init`.

Install from the published repository:

```sh
dsh plugin --profile desktop add github:ytmaps/ModularOB-connectors
```

In a DSH conversation, the same install runs through the plugin manager:

> Install the Obsidian connector from `github:ytmaps/ModularOB-connectors`.

Then enable the bundle in **Plugins** and open the model menu to choose a vault.

### Release asset (optional)

```sh
npm pack --cache /tmp/dsh-npm-cache --pack-destination /tmp
git tag v0.6.3
git push origin v0.6.3
gh release create v0.6.3 /tmp/local-dsh-obsidian-connector-0.6.3.tgz --title v0.6.3
```

The tarball name follows the package name. The one-click updater reads `releases/latest` and picks the first `.tgz` asset, so attach the tarball to the latest release and keep the tag's version equal to `package.json`. Without an asset the updater falls back to the GitHub source archive at the latest commit.

### Before making the repository public

- `profile/VAULT.md` is shipped to every user. It contains your vault map and workflow; replace it with a generic example if you do not want that public. Users can edit it in the plugin settings after install.
- The package name is `@local/dsh-obsidian-connector`. Git installation uses the repository URL, so this name is internal. Rename it before an npm release and update `package.json`, `cordis.patch.yml`, the `client.js` factory id, and the `plugins.row.config` key (`<package>#obsidian-connector`).
- `.gitignore` excludes `node_modules/`, npm caches, tarballs, `dist/`, and `.DS_Store`. Do not commit the local `.npm-cache`.

## Pack

```sh
npm test
npm run pack:check     # prints the exact tarball contents
npm pack               # writes local-dsh-obsidian-connector-<version>.tgz for this scoped name
```

The packed list must include `index.js`, `client.js`, `lib/`, `skills/` (all `SKILL.md` and `references/` files plus `skills/LICENSE`), `profile/VAULT.md`, `cordis.patch.yml`, `locale/*.json`, `icon.svg`, `README.md`, and `docs/`. Replace `profile/VAULT.md` before packing when the published default should describe a different vault.

## Publish

1. Rename to a package you own, for example `@your-scope/dsh-obsidian-connector`, and update the three places above.
2. Set `"private": false`, add `repository`, and bump `version`.
3. Re-run the tests and pack check.
4. `npm publish --access public`.
5. Install by spec and verify: the bundle row is enabled, the composer dropdown lists the machine's Obsidian vaults, selecting one persists per conversation, and the agent can load `obsidian-markdown` with the `skill` tool.

## Attribution

`skills/` contains the MIT-licensed [obsidianmd/obsidian-skills](https://github.com/obsidianmd/obsidian-skills) content. Keep `skills/LICENSE` in the package and mention the source in the README.
