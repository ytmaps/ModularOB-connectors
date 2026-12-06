English | [简体中文](README.zh.md)

# ModularOB Connectors for DeepSeek Harness

Current release: **0.6.12**.

Three things, nothing else:

1. **A vault picker in the native model menu.** The list comes from Obsidian's own registry (`obsidian.json`). The choice is stored per conversation.
2. **A DSH-native vault profile.** `profile/VAULT.md` ships the author's vault map and workflow. It is sent as part of the system prompt only in conversations that selected a vault. Edit it with the tabbed settings form; it is not FlowText's file and has no FlowText-only fields.
3. **The official Obsidian connector skills.** Markdown, Bases, Canvas, CLI, Headless, Defuddle, and Knap are registered as DSH skills, and the **SKILLS** tab lets you enable or disable each one. Changes apply immediately and persist across restarts.

One small tool, `obsidian_file`, gives the agent vault-relative read/list/search/write access to the selected vault. It exists because a sandboxed shell cannot write files outside the conversation workspace; the skills do the rest.

## Install

Pick the profile that matches the DSH UI you use. The desktop app uses `desktop`; `dsh web` uses `web`.

### Install method by network

A `github:owner/repo` shorthand **without a commit** makes pnpm resolve the branch using `git ls-remote` over HTTPS, which stalls for about 75 seconds and then fails with
`ERR_PNPM_GIT_RESOLVE_FAILED` where GitHub is unreachable. Pick a method below.

**1. npm registry (recommended; mirrors work)**

```sh
dsh plugin --profile desktop add modularob-connectors --registry=https://registry.npmmirror.com/
dsh plugin --profile web     add modularob-connectors --registry=https://registry.npmmirror.com/
```

If the mirror has not synced yet, retry with `--registry=https://registry.npmjs.org/`. The npm method requires the package to have been published first.

CLI Commander installers shipped with this release use a bundled, checksum-verified connector tarball, so this step needs no network. Without that bundle, the installer tries npmmirror then npm official. DSH CLI / pnpm still require network on first installation. Installer sources are in `installers/`; `scripts/patch-cli-commander.mjs` updates both embedded platform scripts and copies the release tarball. No blanket build approval is needed for this connector.

**2. Offline tarball (requires DSH and pnpm already installed)**

```sh
dsh plugin --profile web add /absolute/path/modularob-connectors-<version>.tgz
```

**3. Source archive (no Git)**

```sh
dsh plugin --profile web add https://codeload.github.com/ytmaps/ModularOB-connectors/tar.gz/<40-char-commit>
```

You can also ask a DSH conversation to install it:

> Install the Obsidian connector from `modularob-connectors`.

Then open **Plugins**, enable **Obsidian connector**, and reload once if the vault row does not appear.

### Use with `dsh web`

`dsh web` uses a separate `web` profile. CLI Commander starts it with `--host 127.0.0.1 --port 30890 --no-open`: the Obsidian Web address stays fixed on port 30890, so Desktop can stay open on its own port. It records the actual token URL under `~/.dsh/obsidian-web/url` and verifies authentication before reusing it. Legacy port 3080 URLs are ignored; no process is terminated.

[Official CLI flags](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cli-help.md) also support a chosen port, for example `dsh web --port 3081`. For manual setup:

```sh
dsh web --host 127.0.0.1 --port 30890 --no-open

dsh plugin --profile web add modularob-connectors

dsh web --host 127.0.0.1 --port 30890 --no-open
```

The host runs on the same machine as Obsidian, so vault discovery, `obsidian_file`, the Obsidian CLI, and the active note work as they do in the desktop app. `dsh web` listens on `127.0.0.1` only.

The connector's sidebar entry and settings page are part of the web client. 0.6.4 and later export `./package.json`, which the DSH web client-module graph needs to resolve the plugin; older installs can load the host half but silently miss the sidebar/settings client half. Use 0.6.5 or later.

### From a release tarball (no Git needed)

Download the `.tgz` from the latest release, then install it for the same profile:

```sh
dsh plugin --profile <profile> add /absolute/path/to/modularob-connectors-0.6.12.tgz
```

For `dsh web`:

```sh
dsh plugin --profile web add /absolute/path/to/modularob-connectors-0.6.12.tgz
```

You can also choose the tarball in the Plugins page.

### From the GitHub source archive (no Git needed)

```sh
dsh plugin --profile <profile> add https://github.com/ytmaps/ModularOB-connectors/archive/refs/heads/main.tar.gz
```

For `dsh web`:

```sh
dsh plugin --profile web add https://github.com/ytmaps/ModularOB-connectors/archive/refs/heads/main.tar.gz
```

The archive path works without Git and without a GitHub Release. After installing, restart `dsh web` so the profile is composed again.

## Sidebar entry and master switch

The left sidebar shows an **Obsidian Connector** row next to Plugins and Automation. The row label follows the UI language: English shows **Obsidian Connector**, Chinese shows **Obsidian 连接器**. It opens this connector's tabbed settings page in the main column, so you do not have to go through Settings → Plugins.

The settings page starts with an **Enabled** switch:

- On: the `obsidian_file` tool, connector skills, vault menu/logo, and prompt context are active.
- Off: those features stop, but this settings page stays available so you can switch it back on.

This is a functional switch, not an uninstall. To unload the DSH bundle itself, use Settings → Plugins and disable the bundle there.

## One-click update

The settings toolbar has an **Update** button. It does not require the current install to be Git:

- npm installs check and update through the configured package registry without GitHub. Other installs read the latest GitHub release and prefer its `.tgz` asset. This works for Git, tarball, registry, local-path, and linked installs.
- If the latest release has no tarball asset, it falls back to GitHub's source archive at the latest commit. pnpm handles that archive, so **no Git binary or Git install is required**.
- The update may switch the install source to the release tarball, but it never changes personal settings.
- A release `.tgz` is preferred when present, but it is optional: the source archive is always available.
- Personal settings are preserved. The updater copies `profile.md`, `state.json`, and `skills.json` to `$DSH_HOME/obsidian-connector/backups/update-<timestamp>/` first, and only replaces plugin code.
- A profile customized in the settings page is stored as `profile.md` and is never replaced by the bundled default.
- The universal updater landed in 0.6.2; the current release is 0.6.12. Users on 0.6.1 or earlier must update once manually, preferably with the archive or tarball command above; after that the button handles future releases without Git.

## Use

1. Install the bundle and open a conversation.
2. Open the model menu in the composer (the row showing the model and reasoning level) and pick **Obsidian vault**.
3. Ask the agent to work with your notes. It receives the vault name, path, and the bundled vault profile, and can load the relevant Obsidian skill.

Edit the vault profile from the left-sidebar **Obsidian Connector** row, or from the sidebar **Plugins** page: open **Obsidian connector**, then click the **Obsidian connector** row (the row title with a chevron). Saving takes effect on the next message; no restart is needed.

The skills use the Obsidian CLI through `bash` (Obsidian must be open with its CLI enabled), and Obsidian Headless (`ob`) for Sync/Publish. Defuddle and Knap are installed by the agent from npm only when the user agrees.

## Skills

The connector ships seven official skills. Open the **SKILLS** tab to see each skill's name and description and switch it on or off. Toggles take effect immediately for the next model step and are stored in `$DSH_HOME/obsidian-connector/skills.json`; this version does not add or delete skills.

## Vault profile and settings editor

Open the **Obsidian Connector** row in the left sidebar to edit this page. The same page remains reachable from Settings → Plugins.

- `profile/VAULT.md` is the bundled default. This repository ships the author's complete profile; replace the file or edit it in settings before using the plugin with a different vault.
- It is injected as a system-prompt section **only when the conversation's selected vault is present**; sessions without a vault pay nothing.
- Edits are saved to `$DSH_HOME/obsidian-connector/profile.md` (0600), replacing the bundled text. **Restore default** deletes that override.
- The profile is one global text: it applies to whichever vault the conversation selects. If you switch primary vaults, edit it for the new one.
- The limit is 64,000 characters. The text is sent with `interpolate: false`, so `{{...}}` is not treated as a prompt variable.

The settings page is a tabbed editor, not a raw text box:

| Tab | What it edits |
|---|---|
| Collections | title, ID, folders, aliases, date rule |
| Path rules | path globs and one multi-line rules block |
| Templates | template title, ID, file path, aliases |
| Creation | default new-note folder, image/attachment folder, default template, and a live summary of the bound folder/template |
| Body & workflow | free-Markdown sections such as vault overview and the Luhmann workflow |
| SKILLS | enable or disable each of the 7 bundled connector skills; changes apply immediately |
| Advanced | raw source mode, parser warnings, active-note toggle |

- Each card and list has `+` / `−` controls; deleting asks for confirmation.
- Path fields have a **Choose** button that lists folders from a selected validation vault.
- **Source** mode shows the exact saved profile; switching back to the form reparses it.
- The header has **Read the active note** (on by default). When the selected vault is active in Obsidian, the next turn's prompt context includes the current note path, so path rules can apply.

The profile is DSH-native: FlowText-only fields such as `search-mode`, `search`, and `imports` are not part of the schema.

## Vault discovery

Obsidian stores its vault list at:

- macOS: `~/Library/Application Support/obsidian/obsidian.json`
- Windows: `%APPDATA%/obsidian/obsidian.json`
- Linux: `${XDG_CONFIG_HOME:-~/.config}/obsidian/obsidian.json`

Set `obsidianConfigFile` or `OBSIDIAN_CONFIG_PATH` to use another file. Vaults from the config are added to the discovered list.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `vaults` | `[]` | Extra vaults: paths or `{ name, path }` objects. |
| `obsidianConfigFile` | platform path | Obsidian registry file override. |
| `allowWrite` | `true` | Set `false` to make `obsidian_file` read-only. |
| `maxReadBytes` | `400000` | Text returned by one read before truncation. |
| `maxWriteBytes` | `1048576` | Largest `obsidian_file` write (capped at 5 MiB). |
| `stateFile` | `$DSH_HOME/obsidian-connector/state.json` | Per-conversation vault choices. |

## The `obsidian_file` tool

| Action | Behavior |
|---|---|
| `read` | Return one `.md`, `.canvas`, `.base`, or `.txt` file. |
| `write` | Create, overwrite, or append one of those files. |
| `list` | List document paths, optionally under a folder. |
| `search` | Find literal text in notes and return `path:line: text`. |

Paths are vault-relative. `..`, hidden paths, and symlinks out of the vault are refused. Writes are atomic and gated by `allowWrite`. Other text files (for example a `.md` note) can be read through DSH's normal read tool as well; writes outside the workspace go through `obsidian_file`.

## Skill sources

The `skills/` directory is the official [obsidianmd/obsidian-skills](https://github.com/obsidianmd/obsidian-skills) plugin content (MIT), including the reference files its links point to. Each skill is registered with its directory as the resource base, so `references/...` links resolve.

## Limits

- A conversation has no vault until the user picks one; `obsidian_file` reports that instead of guessing.
- The picker sits in the model menu, which the harness renders once a conversation has a session. In a brand-new conversation, send the first message, then pick the vault; the choice then applies to the rest of that conversation.
- The vault profile is injected only after a vault is selected. It is one text for all vaults, not a per-vault profile.
- The choice is stored beside the plugin (`stateFile`), not in the session log. A forked conversation starts without a vault until the picker is used, and replay does not reconstruct the choice.
- The CLI skill needs the Obsidian desktop app running and its CLI enabled. The Headless skill needs Node.js 22+ and its own sign-in; Sync and Publish need a subscription.
- Defuddle and Knap are not bundled; the skills explain their installation.
- The composer picker needs the harness Web GUI served over `http://`. If its API is unreachable, the control stays hidden.

## Development

```sh
npm test
npm run pack:check
```

See [docs/PUBLISHING.md](docs/PUBLISHING.md) for packaging and publishing.

## Style settings

The Style tab configures light/dark backgrounds through DSH's native theme.overrideTokens API: page, composer, user bubble, sidebar, dialogs/elevated surfaces, menus and settings cards. Empty page/sidebar fields use #f6f5f2 in light mode and #303030 in dark mode; other empty fields follow DSH. Colors are enabled by default. Edits apply immediately and autosave per field, synchronizing other pages without manual Save/Cancel controls. Pending edits coalesce and stale requests cannot overwrite newer values. Warm paper, Graphite and five floral presets (Ranunculus, Hydrangea, Freesia, Campanula, Rose), plus per-field resets, are available. The Default preset clears custom colors; Obsidian workspace images take priority over the default solid surfaces. Fixed UI styles live in styles.css; JavaScript handles interaction and dynamic theme values.

Settings live in the running profile's modularob-connectors/appearance.json; Desktop and Web stay separate. Basic appearance works in Desktop and Web. The CLI Commander bridge adds Obsidian workspace-image transparency and automatic current-vault selection; explicit cancellation is remembered. First-paint injection restores saved colors. Invalid files are preserved. HEX RGB and RGBA colors are accepted; per-color opacity is adjustable from 0 to 100%. Existing six-digit colors remain fully opaque. Shared elevation tokens affect multiple components. Text, masks and interaction states retain DSH defaults.

The CLI Commander patch also adds “打开 Deepseek Harness” beneath Obsidian’s native empty-tab actions and reuses its DSH ribbon icon. It embeds the runtime in main.js. The Web launcher uses fixed port 30890. The settings toolbar stays visible on the Style tab; the vault selector is hidden only inside Obsidian, where path pickers use the current vault. See [automatic vault behavior](docs/AUTO-VAULT.zh.md).

Version 0.6.12 supports dragging files, folders and multiple selected items from Obsidian's file explorer into a DSH conversation. Drops insert native file references into the existing draft; the user sends the message. Update both the connector and the CLI Commander patch. The bridge is embedded in main.js and forwards vault paths only to the local DSH page managed by CLI Commander. Native filesystem and plain text drops keep their existing behavior.

CLI Commander settings include “ModularOB 连接器”, enabled by default. Turning it off hides the DSH ribbon icon and empty-tab action immediately, including after a restart; existing DSH pages stay usable. Turning it back on restores both entries.
