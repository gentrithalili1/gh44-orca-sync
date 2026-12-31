# gh44 Orca Sync

An unofficial plugin for [Orca](https://orca.dev) that keeps settings, shortcuts, plugins and bots the same on every computer, through a private GitHub repo you own. It is not made or supported by the Orca team.

On a new computer: install the plugin, press **Connect**, then **Sync** and **Apply**.

<p>
  <img src="docs/overview.png" width="320" alt="Overview tab with a switch for settings, shortcuts, plugins, bots, bot skills and bot memory">
  <img src="docs/changes.png" width="320" alt="Changes tab with the font size change opened to show the old and new value, and one change unticked">
</p>

## What it needs

- Orca 1.4.329 or newer
- [Git](https://git-scm.com)
- The [GitHub CLI](https://cli.github.com), signed in with `gh auth login`

The plugin uses that sign-in and stores no token of its own. macOS is tested. Windows and Linux are not tested yet.

## How a sync works

1. It asks GitHub whether the repo is private. If the repo is public, internal, has a GitHub Pages site, was moved or can't be checked, the sync stops.
2. It compares this computer with the repo and lists every change. Opening the panel only does this part.
3. You open a change to read its lines, untick what you don't want and press **Apply**.
4. It copies the files it is about to change into a backup folder, uploads, then writes the changes on this computer.

When something changed on both computers, it is skipped on both sides and shown under **Skipped**. The rest still syncs. On the first sync of a computer, the version in the repo wins.

## What syncs

| Part | On by default | What is included |
|---|---|---|
| Settings | Yes | The settings Orca marks as portable |
| Shortcuts | Yes | Custom keyboard shortcuts |
| Plugins | Yes | The list of plugins and where each one is installed from |
| Bots | Yes | Instructions (`SOUL.md`), the picture, and tool names and addresses |
| Bot skills | No | Files in each bot's `skills` folder |
| Bot memory | No | `MEMORY.md` and the topic notes in `memory`, never the journals |

Every part, and every bot and plugin inside a part, can be turned off per computer.

Some steps stay with you, listed under **Left for you**: approve a plugin that runs code, create a bot, upload a bot's picture, and sign in to a bot's tools.

### What never syncs

- Logins, tokens and the credentials of bot tools
- Chats, items and bot journals
- `AGENTS.md`, `CLAUDE.md` and `bot.json`, which Orca writes itself
- `.env` and key files inside skills
- Files or settings that look like they hold a secret. The panel shows the file and line, never the value. The scan finds common formats and can miss others, so check the list before you apply.

Deleting a bot file, a skill or a memory line on one computer does not delete it on the others, and it can come back. A bot picture that changes later is not carried over. Plugins are never uninstalled.

## Every file it touches

`~` is your home folder.

| Path | Reads | Writes |
|---|---|---|
| `~/.orca/settings.json` | Yes | Yes |
| `~/.orca/keybindings.json` | Yes | Yes |
| `~/.orca/bots/<bot>/SOUL.md` | Yes | Yes, for a bot that exists |
| `~/.orca/bots/<bot>/skills/` | Yes | Only with **Bot skills** on |
| `~/.orca/bots/<bot>/MEMORY.md` and `memory/*.md` | Yes | Only with **Bot memory** on |
| `~/.orca/bots/<bot>/bot.json` and `avatar.png` | Yes | No |
| `~/.orca/bots/<bot>/.orca/bot-tools.json` | Yes, credentials are dropped | No |
| `plugins/plugins.lock.json` in Orca's data folder | Yes | No |
| `~/.gh44-orca-sync/` | Yes | Yes: a copy of the repo, the state of the last sync and the last 10 backups |
| `~/Library/LaunchAgents/io.github.gentrithalili1.gh44-orca-sync.settings-file.plist` (macOS) | Yes | Only when you turn on Orca's settings file |
| Other files in `~/Library/LaunchAgents` (macOS) | Only when you turn it off | No |

It also keeps your choices in the plugin's own Orca storage, and installs plugins with the `orca plugin install` command. It never writes to Orca's databases.

To find out whether Orca uses `settings.json`, the plugin renames one setting in it to its old name. Orca renames it back at once. If it doesn't, the plugin puts the file back as it was. Values never change. This only happens when you press **Check** in the **Settings** tab, or **Apply** while Settings is on.

## Orca's settings file

Settings can only be uploaded while Orca keeps them in `~/.orca/settings.json`. Press **Check** in the **Settings** tab to find out. If it is off, turn it on there:

- **macOS:** after you confirm, it adds a small login file that sets `ORCA_SETTINGS_FILE=1`. Then quit and reopen Orca. **Turn off** removes only that file and what it set.
- **Windows and Linux:** the panel shows the steps to do it by hand.

New shortcuts can also need a restart of Orca before they work.

## Backups

Before each Apply that changes this computer, the files are copied to `~/.gh44-orca-sync/backups/<date>`. To go back, copy a file from there to its old place.

## Remove it

1. If you turned on the settings file from the panel, press **Turn off** in the **Settings** tab.
2. Uninstall the plugin in Orca.
3. Delete `~/.gh44-orca-sync`, and the repo on GitHub if you no longer need it.

## Development

```sh
pnpm install
pnpm types      # Orca's types, needed once
pnpm typecheck
pnpm lint
pnpm test       # uses temporary folders and stand-ins for gh and orca
pnpm validate
```

The scripts need the `orca` command on your PATH. There is no build step: Orca loads the TypeScript files as they are.

## License

[MIT](LICENSE)
