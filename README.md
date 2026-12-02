# Obsidian connector for DeepSeek Harness

Three things, nothing else:

1. **A vault picker in the native model menu.** The list comes from Obsidian's own registry (`obsidian.json`). The choice is stored per conversation.
2. **A bundled vault profile.** The repository ships a complete `FLOWTEXT.md` (the author's vault map and workflow). It is sent as part of the system prompt only in conversations that selected a vault. Edit it in the plugin settings for your own vault; no parsing, imports, or per-vault lookup.
3. **The official Obsidian connector skills.** Markdown, Bases, Canvas, CLI, Headless, Defuddle, and Knap are registered as DSH skills, so the agent loads the same instructions the official connector installs.

One small tool, `obsidian_file`, gives the agent vault-relative read/list/search/write access to the selected vault. It exists because a sandboxed shell cannot write files outside the conversation workspace; the skills do the rest.

## Install from GitHub

```sh
dsh plugin --profile desktop add github:ytmaps/ModularOB-connectors
```

Replace `desktop` with your DSH profile name. You can also ask a DSH conversation to install it:

> Install the Obsidian connector from `github:ytmaps/ModularOB-connectors`.

Then open **Plugins**, enable **Obsidian connector**, and reload once if the vault row does not appear.

## Use

1. Install the bundle and open a conversation.
2. Open the model menu in the composer (the row showing the model and reasoning level) and pick **Obsidian vault**.
3. Ask the agent to work with your notes. It receives the vault name, path, and the bundled vault profile, and can load the relevant Obsidian skill.

Edit the vault profile from the sidebar **Plugins** page: open **Obsidian connector**, then click the **Obsidian connector** row (the row title with a chevron). The row page contains the profile editor. Saving takes effect on the next message; no restart is needed.

The skills use the Obsidian CLI through `bash` (Obsidian must be open with its CLI enabled), and Obsidian Headless (`ob`) for Sync/Publish. Defuddle and Knap are installed by the agent from npm only when the user agrees.

## Vault profile

- `profile/FLOWTEXT.md` is the bundled default. This repository ships the author's complete profile; replace the file or edit it in settings before using the plugin with a different vault.
- The text is one global profile, not a per-vault or live mirror of FlowText's file.
- It is injected as a system-prompt section **only when the conversation's selected vault is present**; sessions without a vault pay nothing.
- Edits in the settings page are saved to `$DSH_HOME/obsidian-connector/profile.md` (0600) and replace the bundled text. **Restore bundled default** deletes that override.
- The profile is one global text: it applies to whichever vault the conversation selects. If you switch primary vaults, edit it for the new one.
- The profile is a snapshot. It does not read `FLOWTEXT.md` at runtime, so edits made in FlowText/Obsidian do not propagate automatically; update the text here or restore the bundled file after repackaging.
- The limit is 64,000 characters. The text is sent verbatim with `interpolate: false`, so `{{...}}` is not treated as a prompt variable.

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

## Skills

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
