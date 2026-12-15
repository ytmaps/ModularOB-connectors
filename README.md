English | [简体中文](README.zh.md)

# ModularOB Connectors for DeepSeek Harness

[![npm version](https://img.shields.io/npm/v/modularob-connectors)](https://www.npmjs.com/package/modularob-connectors)

Release **0.6.16** supports DSH 0.2.2 and 0.3. The connector detects the host authentication interface at runtime. If an upgrade interrupted access, restart DSH after updating the connector and reopen the session.

Three things, nothing else:

1. **A vault picker in the native model menu.** The list comes from Obsidian's own registry (`obsidian.json`). The choice is stored per conversation.
2. **A DSH-native vault profile.** `profile/VAULT.md` ships the author's vault map and workflow. It is sent as part of the system prompt only in conversations that selected a vault. Edit it with the tabbed settings form; it is not FlowText's file and has no FlowText-only fields.
3. **The official Obsidian connector skills.** Markdown, Bases, Canvas, CLI, Headless, Defuddle, and Knap are registered as DSH skills, and the **SKILLS** tab lets you enable or disable each one. Changes apply immediately and persist across restarts.

One small tool, `obsidian_file`, gives the agent vault-relative read/list/search/write access to the selected vault. It exists because a sandboxed shell cannot write files outside the conversation workspace; the skills do the rest.

## Install

Use the command for the DSH app you are updating.

**Desktop**

Open Desktop once, quit it fully, then use the CLI supplied by Desktop. If you see `managed exclusively by the Electron application`, switch to that CLI. On a default macOS installation, replace the initial `dsh` below with `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`.

```sh
dsh plugin --profile desktop add modularob-connectors@latest --config.minimum-release-age-exclude=modularob-connectors --registry=https://registry.npmjs.org/
```

**Web**

Stop the Web service first. Use DSH with pnpm 12.23.0 or newer.

```sh
dsh plugin --profile web add modularob-connectors@latest --minimum-release-age-exclude=modularob-connectors --registry=https://registry.npmjs.org/
```

The same commands install or update to the official npm `latest` release. The release-age exception applies only to this connector, so newly published releases are available immediately. CLI Commander saves this exception in the Web profile; the connector also saves it in its current profile when loaded, so later plugin installations do not get blocked by the connector's recent release.

Restart the matching DSH app and enable **Obsidian Connector** in **Plugins**. Desktop and Web have separate installations and settings.

To start Web manually:

```sh
dsh web --host 127.0.0.1 --port 30890 --no-open
```

CLI Commander also installs from npm official latest. For plugin update or toggle errors, run **CLI Commander: 重启DSH Web** in Obsidian; for a missing CLI or damaged installation, run **CLI Commander: 修复DSH Web**. Both actions are also on the DSH icon's right-click menu. See [installation troubleshooting](docs/INSTALL.md#web-recovery--web-服务恢复) and [CLI Commander integration](docs/PUBLISHING.md#cli-commander-integration).

## Sidebar entry and master switch

The left sidebar shows an **Obsidian Connector** row next to Plugins and Automation. The row label follows the UI language: English shows **Obsidian Connector**, Chinese shows **Obsidian 连接器**. It opens this connector's tabbed settings page in the main column, so you do not have to go through Settings → Plugins.

The settings page starts with an **Enabled** switch:

- On: the `obsidian_file` tool, connector skills, vault menu/logo, and prompt context are active.
- Off: those features stop, but this settings page stays available so you can switch it back on.

This is a functional switch, not an uninstall. To unload the DSH bundle itself, use Settings → Plugins and disable the bundle there.

## One-click update

The settings toolbar's **Update** button checks npm official `latest`, verifies DSH compatibility, and installs the confirmed exact version for the current profile. It does not downgrade a newer installed version. Restart DSH if prompted.

Personal settings are preserved. Before updating, `profile.md`, `state.json`, `skills.json`, and this profile's appearance settings are backed up under `$DSH_HOME/obsidian-connector/backups/update-<timestamp>/`. A custom `profile.md` is never replaced by the bundled default.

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

The connector supports dragging files, folders and multiple selected items from Obsidian's file explorer into a DSH conversation. Drops insert native file references into the existing draft; the user sends the message. Update both the connector and the CLI Commander patch. The bridge is embedded in main.js and forwards vault paths only to the local DSH page managed by CLI Commander. Native filesystem and plain text drops keep their existing behavior.

CLI Commander settings include “ModularOB 连接器”, enabled by default. Turning it off hides the DSH ribbon icon and empty-tab action immediately, including after a restart; existing DSH pages stay usable. Turning it back on restores both entries.
